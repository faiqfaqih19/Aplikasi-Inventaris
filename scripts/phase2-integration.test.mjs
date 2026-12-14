#!/usr/bin/env node
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const env = await readEnv(path.join(root, ".dev.vars"));
const fixtures = JSON.parse(await readFile(path.join(root, ".local", "demo-credentials.json"), "utf8"));
const supabaseUrl = env.SUPABASE_URL;
const anonKey = env.SUPABASE_PUBLISHABLE_KEY;
const workerUrl = process.env.INVENTARIS_WORKER_URL ?? "http://127.0.0.1:5173";

for (const url of [supabaseUrl, workerUrl]) {
  assert.ok(["127.0.0.1", "localhost", "::1"].includes(new URL(url).hostname), "Integration tests are restricted to loopback URLs.");
}

const users = ["admin@inventaris.test", "koordinator@inventaris.test", "musyrifah01@inventaris.test", "musyrifah02@inventaris.test"];
const tokens = new Map();

test("Phase 2 pakaian CRUD, R2 private photo upload, and all-room musyrifah gallery", async (t) => {
  for (const email of users) {
    const authClient = createClient(supabaseUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await authClient.auth.signInWithPassword({ email, password: fixtures.password });
    assert.ifError(error);
    tokens.set(email, data.session.access_token);
  }

  const rooms = (await request("GET", "/api/kamar", "admin@inventaris.test")).body.data;
  const students = (await request("GET", "/api/santri", "admin@inventaris.test")).body.data;
  const categories = (await request("GET", "/api/kategori", "admin@inventaris.test")).body.data;

  const k01 = rooms.find((r) => r.kode === "K01");
  const k02 = rooms.find((r) => r.kode === "K02");
  const santriK01 = students.find((s) => s.kamar_id === k01.id);
  const santriK02 = students.find((s) => s.kamar_id === k02.id);
  const category = categories.find((c) => c.aktif);
  assert.ok(k01 && k02 && santriK01 && santriK02 && category);

  let createdClothingId = "";
  let createdPhotoId = "";

  await t.test("musyrifah can add pakaian for any room (musyrifah01 for K01 and K02, musyrifah02 for K01)", async () => {
    const ok = await request("POST", "/api/pakaian", "musyrifah01@inventaris.test", {
      santri_id: santriK01.id,
      kategori_id: category.id,
      warna: "Biru Dongker",
      motif: "Polos",
      ciri_khusus: "Bordir nama di kerah",
    });
    assert.equal(ok.status, 201);
    createdClothingId = ok.body.data.id;
    assert.equal(ok.body.data.santri_id, santriK01.id);

    const otherRoom = await request("POST", "/api/pakaian", "musyrifah01@inventaris.test", {
      santri_id: santriK02.id,
      kategori_id: category.id,
      warna: "Merah",
    });
    assert.equal(otherRoom.status, 201);
    const crossRoom = await request("POST", "/api/pakaian", "musyrifah02@inventaris.test", {
      santri_id: santriK01.id,
      kategori_id: category.id,
      warna: "Kuning",
    });
    assert.equal(crossRoom.status, 201);
    // Bersihkan fixture tambahan lewat API biasa.
    assert.equal((await request("DELETE", `/api/pakaian/${otherRoom.body.data.id}`, "musyrifah01@inventaris.test")).status, 200);
    assert.equal((await request("DELETE", `/api/pakaian/${crossRoom.body.data.id}`, "musyrifah02@inventaris.test")).status, 200);
  });

  await t.test("koordinator cannot create pakaian or initiate uploads", async () => {
    const denied = await request("POST", "/api/pakaian", "koordinator@inventaris.test", {
      santri_id: santriK01.id,
      kategori_id: category.id,
    });
    assert.equal(denied.status, 403);
  });

  await t.test("upload rejects > 1 MB and accepts valid WebP into R2", async () => {
    const oversizedInit = await request("POST", "/api/uploads/init", "musyrifah01@inventaris.test", {
      pakaian_id: createdClothingId,
      mime_type: "image/webp",
      size_bytes: 1_000_001,
    });
    assert.equal(oversizedInit.status, 400);

    const sampleWebp = new Uint8Array([
      0x52, 0x49, 0x46, 0x46, 0x1a, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
      0x56, 0x50, 0x38, 0x20, 0x0e, 0x00, 0x00, 0x00, 0x10, 0x00, 0x00, 0x9d,
      0x01, 0x2a, 0x01, 0x00, 0x01, 0x00, 0x02, 0x00, 0x34, 0x25,
    ]);

    const init = await request("POST", "/api/uploads/init", "musyrifah01@inventaris.test", {
      pakaian_id: createdClothingId,
      mime_type: "image/webp",
      size_bytes: sampleWebp.byteLength,
    });
    assert.equal(init.status, 201);
    createdPhotoId = init.body.data.id;

    const oversizedPut = await fetch(`${workerUrl}/api/uploads/${createdPhotoId}/file`, {
      method: "PUT",
      headers: {
        "Content-Type": "image/webp",
        Authorization: `Bearer ${tokens.get("musyrifah01@inventaris.test")}`,
      },
      body: new Uint8Array(1_000_005),
    });
    assert.equal(oversizedPut.status, 413);

    const put = await fetch(`${workerUrl}/api/uploads/${createdPhotoId}/file`, {
      method: "PUT",
      headers: {
        "Content-Type": "image/webp",
        Authorization: `Bearer ${tokens.get("musyrifah01@inventaris.test")}`,
      },
      body: sampleWebp,
    });
    assert.equal(put.status, 200);

    const complete = await request("POST", `/api/uploads/${createdPhotoId}/complete`, "musyrifah01@inventaris.test", {});
    assert.equal(complete.status, 200);
    assert.equal(complete.body.data.status_upload, "ready");
    assert.equal(complete.body.data.size_bytes, sampleWebp.byteLength);
  });

  await t.test("complete rejects wrong checksum and stores server-computed SHA-256", async () => {
    const bytes = new Uint8Array(64).fill(7);
    const sha = createHash("sha256").update(bytes).digest("hex");
    const uploadAs = async (checksum) => {
      const init = await request("POST", "/api/uploads/init", "musyrifah01@inventaris.test", {
        pakaian_id: createdClothingId,
        mime_type: "image/webp",
        size_bytes: bytes.byteLength,
        checksum,
      });
      assert.equal(init.status, 201);
      const put = await fetch(`${workerUrl}/api/uploads/${init.body.data.id}/file`, {
        method: "PUT",
        headers: { "Content-Type": "image/webp", Authorization: `Bearer ${tokens.get("musyrifah01@inventaris.test")}` },
        body: bytes,
      });
      assert.equal(put.status, 200);
      return init.body.data.id;
    };

    const badId = await uploadAs("0".repeat(64));
    const bad = await request("POST", `/api/uploads/${badId}/complete`, "musyrifah01@inventaris.test", { checksum: "0".repeat(64) });
    assert.equal(bad.status, 400);
    assert.match(bad.body.error, /Checksum foto tidak cocok/);

    const goodId = await uploadAs(sha);
    const good = await request("POST", `/api/uploads/${goodId}/complete`, "musyrifah01@inventaris.test", { checksum: sha });
    assert.equal(good.status, 200);
    assert.equal(good.body.data.status_upload, "ready");
    assert.equal(good.body.data.checksum, sha);
  });

  await t.test("private photo read is allowed for every musyrifah and Koordinator", async () => {
    const okMusyrifah = await fetch(`${workerUrl}/api/foto/${createdPhotoId}/file`, {
      headers: { Authorization: `Bearer ${tokens.get("musyrifah01@inventaris.test")}` },
    });
    assert.equal(okMusyrifah.status, 200);
    assert.equal(okMusyrifah.headers.get("content-type"), "image/webp");

    const okCoordinator = await fetch(`${workerUrl}/api/foto/${createdPhotoId}/file`, {
      headers: { Authorization: `Bearer ${tokens.get("koordinator@inventaris.test")}` },
    });
    assert.equal(okCoordinator.status, 200);

    const okOtherMusyrifah = await fetch(`${workerUrl}/api/foto/${createdPhotoId}/file`, {
      headers: { Authorization: `Bearer ${tokens.get("musyrifah02@inventaris.test")}` },
    });
    assert.equal(okOtherMusyrifah.status, 200);
  });

  await t.test("a completed photo cannot be overwritten", async () => {
    const put = await fetch(`${workerUrl}/api/uploads/${createdPhotoId}/file`, {
      method: "PUT",
      headers: { "Content-Type": "image/webp", Authorization: `Bearer ${tokens.get("musyrifah01@inventaris.test")}` },
      body: new Uint8Array([0]),
    });
    assert.equal(put.status, 409);
  });

  await t.test("repeated complete on a ready photo is idempotent and never destroys it", async () => {
    const again = await request("POST", `/api/uploads/${createdPhotoId}/complete`, "musyrifah01@inventaris.test", { checksum: "0".repeat(64) });
    assert.equal(again.status, 200);
    assert.equal(again.body.data.status_upload, "ready");
    const read = await fetch(`${workerUrl}/api/foto/${createdPhotoId}/file`, {
      headers: { Authorization: `Bearer ${tokens.get("musyrifah01@inventaris.test")}` },
    });
    assert.equal(read.status, 200);
  });

  await t.test("any musyrifah can delete a room photo, and deleting an already-deleted photo is 404", async () => {
    // musyrifah02 menambah foto untuk santri K01, musyrifah01 menghapusnya.
    const init = await request("POST", "/api/uploads/init", "musyrifah02@inventaris.test", {
      pakaian_id: createdClothingId,
      mime_type: "image/webp",
      size_bytes: 1,
    });
    assert.equal(init.status, 201);
    const byOwner = await request("DELETE", `/api/foto/${init.body.data.id}`, "musyrifah01@inventaris.test");
    assert.equal(byOwner.status, 200);
    // musyrifah02 menghapus foto K01 yang diunggah musyrifah01.
    const byOther = await request("DELETE", `/api/foto/${createdPhotoId}`, "musyrifah02@inventaris.test");
    assert.equal(byOther.status, 200);
    const again = await request("DELETE", `/api/foto/${createdPhotoId}`, "musyrifah01@inventaris.test");
    assert.equal(again.status, 404);
  });

  await t.test("deleting the last photo clears the stored AI color", async () => {
    const created = await request("POST", "/api/pakaian", "musyrifah01@inventaris.test", {
      santri_id: santriK01.id,
      kategori_id: category.id,
      warna: "",
      motif: "",
    });
    assert.equal(created.status, 201);
    const pakaianId = created.body.data.id;
    const init = await request("POST", "/api/uploads/init", "musyrifah01@inventaris.test", {
      pakaian_id: pakaianId,
      mime_type: "image/webp",
      size_bytes: 1,
    });
    assert.equal(init.status, 201);
    const fotoId = init.body.data.id;

    // Simulasikan hasil analisis warna AI yang sudah tersimpan untuk pakaian ini.
    const secretKey = env.SUPABASE_SECRET_KEY;
    const seeded = await fetch(`${supabaseUrl}/rest/v1/pakaian?id=eq.${pakaianId}`, {
      method: "PATCH",
      headers: { apikey: secretKey, "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({ warna_ai: "Biru", warna_ai_status: "done" }),
    });
    assert.ok(seeded.ok, `seed warna_ai gagal: HTTP ${seeded.status}`);

    const deleted = await request("DELETE", `/api/foto/${fotoId}`, "musyrifah01@inventaris.test");
    assert.equal(deleted.status, 200);
    const clothing = await request("GET", `/api/pakaian/${pakaianId}`, "musyrifah01@inventaris.test");
    assert.equal(clothing.status, 200);
    assert.equal(clothing.body.data.warna_ai, null);
    assert.equal(clothing.body.data.warna_ai_status, null);
  });

  await t.test("koordinator can neither upload nor delete a room photo; admin can", async () => {
    const init = await request("POST", "/api/uploads/init", "musyrifah01@inventaris.test", {
      pakaian_id: createdClothingId,
      mime_type: "image/webp",
      size_bytes: 1,
    });
    assert.equal(init.status, 201);
    const fotoId = init.body.data.id;
    const put = await fetch(`${workerUrl}/api/uploads/${fotoId}/file`, {
      method: "PUT",
      headers: { "Content-Type": "image/webp", Authorization: `Bearer ${tokens.get("musyrifah01@inventaris.test")}` },
      body: new Uint8Array([0]),
    });
    assert.equal(put.status, 200);
    const complete = await request("POST", `/api/uploads/${fotoId}/complete`, "musyrifah01@inventaris.test", {});
    assert.equal(complete.status, 200);

    const denied = await request("POST", "/api/uploads/init", "koordinator@inventaris.test", {
      pakaian_id: createdClothingId,
      mime_type: "image/webp",
      size_bytes: 1,
    });
    assert.equal(denied.status, 403);

    const coordinatorDelete = await request("DELETE", `/api/foto/${fotoId}`, "koordinator@inventaris.test");
    assert.equal(coordinatorDelete.status, 403);
    const deleted = await request("DELETE", `/api/foto/${fotoId}`, "admin@inventaris.test");
    assert.equal(deleted.status, 200);
    const gone = await fetch(`${workerUrl}/api/foto/${fotoId}/file`, {
      headers: { Authorization: `Bearer ${tokens.get("admin@inventaris.test")}` },
    });
    assert.equal(gone.status, 404);
  });

  await t.test("musyrifah01 can edit and archive clothing item", async () => {
    const edited = await request("PATCH", `/api/pakaian/${createdClothingId}`, "musyrifah01@inventaris.test", {
      warna: "Biru Tua",
      status: "diarsipkan",
    });
    assert.equal(edited.status, 200);
    assert.equal(edited.body.data.warna, "Biru Tua");
    assert.equal(edited.body.data.status, "diarsipkan");
  });

  await t.test("pakaian per kategori dibatasi sesuai batas_jumlah, arsip tidak dihitung", async () => {
    // Setup tes: kategori lokal dengan batas 1 (dibuat di DB lokal, bukan produksi).
    const limited = (await request("GET", "/api/kategori", "admin@inventaris.test")).body.data.find((c) => c.aktif && c.batas_jumlah === 1);
    assert.ok(limited, "butuh kategori aktif dengan batas_jumlah = 1 di DB lokal");
    const katId = limited.id;

    const first = await request("POST", "/api/pakaian", "musyrifah01@inventaris.test", {
      santri_id: santriK01.id, kategori_id: katId, warna: "Biru", motif: "", ciri_khusus: "",
    });
    assert.equal(first.status, 201);
    const second = await request("POST", "/api/pakaian", "musyrifah01@inventaris.test", {
      santri_id: santriK01.id, kategori_id: katId, warna: "Merah", motif: "", ciri_khusus: "",
    });
    assert.equal(second.status, 409);

    await request("PATCH", `/api/pakaian/${first.body.data.id}`, "musyrifah01@inventaris.test", { status: "diarsipkan" });
    const third = await request("POST", "/api/pakaian", "musyrifah01@inventaris.test", {
      santri_id: santriK01.id, kategori_id: katId, warna: "Hijau", motif: "", ciri_khusus: "",
    });
    assert.equal(third.status, 201, "setelah diarsipkan slot harus kembali kosong");
    // Bersihkan slot agar tes lain di kategori yang sama tidak terkena batas.
    await request("PATCH", `/api/pakaian/${third.body.data.id}`, "musyrifah01@inventaris.test", { status: "diarsipkan" });
  });

  await t.test("koordinator cannot delete clothing item, but any musyrifah can", async () => {
    const denied = await request("DELETE", `/api/pakaian/${createdClothingId}`, "koordinator@inventaris.test");
    assert.equal(denied.status, 403);
    const still = await request("GET", `/api/pakaian/${createdClothingId}`, "musyrifah01@inventaris.test");
    assert.equal(still.status, 200);
    const fresh = await request("POST", "/api/pakaian", "musyrifah01@inventaris.test", {
      santri_id: santriK01.id,
      kategori_id: category.id,
      warna: "Abu",
    });
    assert.equal(fresh.status, 201);
    const byOther = await request("DELETE", `/api/pakaian/${fresh.body.data.id}`, "musyrifah02@inventaris.test");
    assert.equal(byOther.status, 200);
    assert.equal((await request("GET", `/api/pakaian/${fresh.body.data.id}`, "musyrifah01@inventaris.test")).status, 404);
  });

  await t.test("musyrifah01 deletes clothing item with its photo from R2 and DB", async () => {
    const created = await request("POST", "/api/pakaian", "musyrifah01@inventaris.test", {
      santri_id: santriK01.id,
      kategori_id: category.id,
      warna: "Hijau",
    });
    assert.equal(created.status, 201);
    const pakaianId = created.body.data.id;
    const init = await request("POST", "/api/uploads/init", "musyrifah01@inventaris.test", {
      pakaian_id: pakaianId,
      mime_type: "image/webp",
      size_bytes: 1,
    });
    assert.equal(init.status, 201);
    const fotoId = init.body.data.id;
    const put = await fetch(`${workerUrl}/api/uploads/${fotoId}/file`, {
      method: "PUT",
      headers: { "Content-Type": "image/webp", Authorization: `Bearer ${tokens.get("musyrifah01@inventaris.test")}` },
      body: new Uint8Array([0]),
    });
    assert.equal(put.status, 200);
    const complete = await request("POST", `/api/uploads/${fotoId}/complete`, "musyrifah01@inventaris.test", {});
    assert.equal(complete.status, 200);

    const deleted = await request("DELETE", `/api/pakaian/${pakaianId}`, "musyrifah01@inventaris.test");
    assert.equal(deleted.status, 200);
    assert.deepEqual(deleted.body.data, { id: pakaianId, deleted: true });

    const gone = await request("GET", `/api/pakaian/${pakaianId}`, "musyrifah01@inventaris.test");
    assert.equal(gone.status, 404);
    const file = await fetch(`${workerUrl}/api/foto/${fotoId}/file`, {
      headers: { Authorization: `Bearer ${tokens.get("musyrifah01@inventaris.test")}` },
    });
    assert.equal(file.status, 404);
  });
});

async function request(method, route, email, body) {
  const response = await fetch(`${workerUrl}${route}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${tokens.get(email)}`,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, body: await response.json() };
}

async function readEnv(filePath) {
  const out = {};
  for (const line of (await readFile(filePath, "utf8")).split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq > 0) out[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
  }
  return out;
}
