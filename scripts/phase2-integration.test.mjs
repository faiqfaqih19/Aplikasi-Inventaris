#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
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

  await t.test("archive reason, stored name tag, and photo queue role access", async (t) => {
    const [admin, coordinator, owner] = users;
    const tag = randomUUID();
    const cleanup = [];
    t.after(async () => {
      const failures = [];
      for (const remove of cleanup.reverse()) {
        try { await remove(); } catch (error) { failures.push(error); }
      }
      assert.deepEqual(failures, [], "fixture cleanup failed");
    });
    const remove = (route, email) => cleanup.push(async () => {
      assert.equal((await request("DELETE", route, email)).status, 200, route);
    });
    const add = async (suffix) => {
      const student = await request("POST", "/api/santri", admin, {
        kode: `FOTO-${tag}-${suffix}`, nama: `Uji Foto ${suffix}`, kelas: "Uji", kamar_id: k01.id,
      });
      assert.equal(student.status, 201);
      const santri_id = student.body.data.id;
      remove(`/api/santri/${santri_id}`, admin);
      const item = await request("POST", "/api/pakaian", owner, { santri_id, kategori_id: category.id });
      assert.equal(item.status, 201);
      const id = item.body.data.id;
      remove(`/api/pakaian/${id}`, owner);
      return { santri_id, id };
    };
    const missing = await add("A");
    const photographed = await add("B");
    const route = `/api/pakaian/${missing.id}`;
    const patch = (body) => request("PATCH", route, owner, body);
    for (const fields of [{}, { alasan_arsip: "ab" }]) {
      const rejected = await patch({ status: "diarsipkan", ...fields });
      assert.equal(rejected.status, 400);
      assert.match(rejected.body.error, /Alasan pengarsipan wajib diisi/);
    }
    const reason = "Tidak dibawa santri";
    const archived = await patch({ status: "diarsipkan", alasan_arsip: reason });
    assert.equal(archived.status, 200);
    assert.equal(archived.body.data.alasan_arsip, reason);
    const active = await patch({ status: "aktif" });
    assert.equal(active.status, 200);
    assert.equal(active.body.data.alasan_arsip, null);
    const tagged = await patch({ name_tag_terpasang: true });
    assert.equal(tagged.status, 200);
    assert.equal(tagged.body.data.name_tag_terpasang, true);
    assert.equal((await patch({ name_tag_terpasang: "ya" })).status, 400);
    const stored = await request("GET", route, owner);
    assert.equal(stored.status, 200);
    assert.equal(stored.body.data.name_tag_terpasang, true);

    const init = await request("POST", "/api/uploads/init", owner, {
      pakaian_id: photographed.id, mime_type: "image/webp", size_bytes: 1,
    });
    assert.equal(init.status, 201);
    const photoId = init.body.data.id;
    remove(`/api/foto/${photoId}`, owner);
    const queue = (email) => request("GET", "/api/pakaian/antrean", email);
    const checkQueue = async (email) => {
      const res = await queue(email);
      assert.equal(res.status, 200);
      assert.deepEqual(res.body.data.find(row => row.santri_id === missing.santri_id), {
        santri_id: missing.santri_id, belum_difoto: 1, total: 1,
      });
      assert.ok(!res.body.data.some(row => row.santri_id === photographed.santri_id));
    };
    assert.equal(init.body.data.status_upload, "pending");
    await checkQueue(owner);
    const put = await fetch(`${workerUrl}/api/uploads/${photoId}/file`, {
      method: "PUT",
      headers: { "Content-Type": "image/webp", Authorization: `Bearer ${tokens.get(owner)}` },
      body: new Uint8Array([0]),
    });
    assert.equal(put.status, 200);
    const ready = await request("POST", `/api/uploads/${photoId}/complete`, owner, {});
    assert.equal(ready.status, 200);
    assert.equal(ready.body.data.status_upload, "ready");
    await checkQueue(owner);
    await checkQueue(coordinator);

    const wali = `wali-foto-${tag}@inventaris.test`;
    const password = randomUUID();
    const options = { auth: { persistSession: false, autoRefreshToken: false } };
    const service = createClient(supabaseUrl, env.SUPABASE_SECRET_KEY, options);
    const account = await service.auth.admin.createUser({
      email: wali, password, email_confirm: true, app_metadata: { inventory_profile: { role: "wali", nama: "Uji Foto" } },
    });
    assert.ifError(account.error);
    cleanup.push(async () => {
      tokens.delete(wali);
      assert.ifError((await service.auth.admin.deleteUser(account.data.user.id)).error);
    });
    const auth = await createClient(supabaseUrl, anonKey, options).auth.signInWithPassword({ email: wali, password });
    assert.ifError(auth.error);
    tokens.set(wali, auth.data.session.access_token);
    const session = await request("GET", "/api/session", wali);
    assert.equal(session.status, 200);
    assert.equal(session.body.data.role, "wali");
    assert.equal((await queue(wali)).status, 403);
  });

  await t.test("musyrifah01 can edit and archive clothing item", async () => {
    const edited = await request("PATCH", `/api/pakaian/${createdClothingId}`, "musyrifah01@inventaris.test", {
      warna: "Biru Tua",
      status: "diarsipkan",
      alasan_arsip: "Tidak dibawa santri",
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

    await request("PATCH", `/api/pakaian/${first.body.data.id}`, "musyrifah01@inventaris.test", { status: "diarsipkan", alasan_arsip: "Tidak dibawa santri" });
    const third = await request("POST", "/api/pakaian", "musyrifah01@inventaris.test", {
      santri_id: santriK01.id, kategori_id: katId, warna: "Hijau", motif: "", ciri_khusus: "",
    });
    assert.equal(third.status, 201, "setelah diarsipkan slot harus kembali kosong");
    // Bersihkan slot agar tes lain di kategori yang sama tidak terkena batas.
    await request("PATCH", `/api/pakaian/${third.body.data.id}`, "musyrifah01@inventaris.test", { status: "diarsipkan", alasan_arsip: "Tidak dibawa santri" });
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

  await t.test("photo flow regressions", async (t) => {
    const [admin, , owner] = users;
    const psql = (sql) => {
      const result = spawnSync("docker", [
        "exec", "-i", "supabase-APlikasi-INventaris-database-cbba2b84b521",
        "psql", "-U", "postgres", "-d", "postgres", "-qAt", "-v", "ON_ERROR_STOP=1",
      ], { input: `\\set VERBOSITY verbose\n${sql}\n`, encoding: "utf8" });
      assert.ifError(result.error);
      return result;
    };
    const db = (sql) => {
      const result = psql(sql);
      assert.equal(result.status, 0, result.stderr);
      return result.stdout.trim();
    };
    const uuid = (value) => {
      assert.match(value, /^[0-9a-f-]{36}$/i);
      return `'${value}'`;
    };
    const fixture = async (t) => {
      const cleanup = [];
      t.after(async () => {
        const failures = [];
        for (const remove of cleanup.reverse()) {
          try { await remove(); } catch (error) { failures.push(error); }
        }
        assert.deepEqual(failures, [], "fixture cleanup failed");
      });
      const remove = (route, email, expected = [200]) => async () => {
        const res = await request("DELETE", route, email);
        assert.ok(expected.includes(res.status), `${route}: HTTP ${res.status} ${res.body.error ?? ""}`);
      };
      const student = await request("POST", "/api/santri", admin, {
        kode: `FOTO-REG-${randomUUID()}`, nama: "Uji Regresi Foto", kelas: "Uji", kamar_id: k01.id,
      });
      assert.equal(student.status, 201, student.body.error);
      const santri_id = student.body.data.id;
      const santri = uuid(santri_id);
      cleanup.push(remove(`/api/santri/${santri_id}`, admin));
      cleanup.push(() => assert.equal(
        db(`select count(*) from public.pakaian where santri_id=${santri} and status='aktif';`),
        "0", `pakaian aktif tersisa untuk ${santri_id}`,
      ));
      cleanup.push(() => db(`update public.santri set status_pendataan='belum_dimulai' where id=${santri};`));
      const item = await request("POST", "/api/pakaian", owner, { santri_id, kategori_id: category.id });
      assert.equal(item.status, 201, item.body.error);
      const id = item.body.data.id;
      const route = `/api/pakaian/${id}`;
      cleanup.push(remove(route, owner));
      const patch = (body) => request("PATCH", route, owner, body);
      const init = async (size_bytes = 1, mime_type = "image/webp") => {
        const res = await request("POST", "/api/uploads/init", owner, { pakaian_id: id, size_bytes, mime_type });
        assert.equal(res.status, 201, res.body.error);
        const photoId = res.body.data.id;
        cleanup.push(remove(`/api/foto/${photoId}`, owner, [200, 404]));
        assert.equal(res.body.data.status_upload, "pending");
        return photoId;
      };
      return { id, santri_id, patch, init };
    };
    const agePending = (photoId) => db(`update public.foto_pakaian
      set created_at=now() - interval '30 minutes' where id=${uuid(photoId)};`);
    const failPhoto = (photoId) => db(`update public.foto_pakaian
      set status_upload='failed' where id=${uuid(photoId)};`);

    await t.test("legacy archives remain editable but new archive requests require a valid reason", async (t) => {
      const { id, patch } = await fixture(t);
      const archive = `update public.pakaian set status='diarsipkan', alasan_arsip=null where id=${uuid(id)};`;
      const rejected = psql(archive);
      assert.notEqual(rejected.status, 0);
      assert.match(rejected.stderr, /ERROR:\s+23514:/);

      try {
        // Transaction rolls back the trigger change if seeding fails.
        db(`begin;
          alter table public.pakaian disable trigger pakaian_require_archive_reason;
          ${archive}
          alter table public.pakaian enable trigger pakaian_require_archive_reason;
          commit;`);
      } finally {
        assert.equal(db(`select tgenabled from pg_trigger where tgrelid='public.pakaian'::regclass
          and tgname='pakaian_require_archive_reason';`), "O");
      }
      const edited = await patch({ warna: "Biru Tua" });
      assert.equal(edited.status, 200, edited.body.error);
      assert.equal(edited.body.data.warna, "Biru Tua");
      assert.equal(edited.body.data.status, "diarsipkan");
      assert.equal(edited.body.data.alasan_arsip, null);
      const repeated = await patch({ status: "diarsipkan" });
      assert.equal(repeated.status, 400, repeated.body.error);
      assert.match(repeated.body.error, /Alasan pengarsipan wajib diisi/);
      const active = await patch({ status: "aktif" });
      assert.equal(active.status, 200, active.body.error);
      assert.equal(active.body.data.status, "aktif");
      assert.equal(active.body.data.alasan_arsip, null);
      const tooLong = await patch({ status: "diarsipkan", alasan_arsip: "x".repeat(201) });
      assert.equal(tooLong.status, 400, tooLong.body.error);
      assert.match(tooLong.body.error, /Alasan pengarsipan.*200/);
    });

    await t.test("queue counts stale pending and failed photos as missing, but not fresh pending", async (t) => {
      const { santri_id, init } = await fixture(t);
      const queueEntry = async () => {
        const queue = await request("GET", "/api/pakaian/antrean", owner);
        assert.equal(queue.status, 200, queue.body.error);
        return queue.body.data.find((row) => row.santri_id === santri_id);
      };
      const missing = { santri_id, belum_difoto: 1, total: 1 };
      const stale = await init();
      agePending(stale);
      assert.deepEqual(await queueEntry(), missing);
      const fresh = await init();
      assert.equal(await queueEntry(), undefined);
      failPhoto(fresh);
      assert.deepEqual(await queueEntry(), missing);
    });

    await t.test("complete removes old attempts and their jobs, preserves parallel upload, and unblocks submit", async (t) => {
      const { id, santri_id, init } = await fixture(t);
      const failed = await init();
      failPhoto(failed);
      const stale = await init();
      agePending(stale);
      const old = `${uuid(failed)}, ${uuid(stale)}`;
      db(`insert into public.sync_jobs (foto_id, state) values (${uuid(failed)}, 'failed'), (${uuid(stale)}, 'failed');`);
      const parallel = await init();
      db(`update public.foto_pakaian set created_at=now() - interval '1 minute' where id=${uuid(parallel)};`);

      const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMQMgkDAAD4AJ3MaiF4AAAAAElFTkSuQmCC", "base64");
      const newId = await init(png.byteLength, "image/png");
      const put = await fetch(`${workerUrl}/api/uploads/${newId}/file`, {
        method: "PUT",
        headers: { "Content-Type": "image/png", Authorization: `Bearer ${tokens.get(owner)}` },
        body: png,
      });
      assert.equal(put.status, 200, await put.text());
      const complete = await request("POST", `/api/uploads/${newId}/complete`, owner, {});
      assert.equal(complete.status, 200, complete.body.error);
      assert.equal(complete.body.data.status_upload, "ready");
      assert.equal(db(`select count(*) from public.foto_pakaian where id in (${old});`), "0");
      assert.equal(db(`select count(*) from public.sync_jobs where foto_id in (${old});`), "0");
      assert.equal(db(`select status_upload from public.foto_pakaian where pakaian_id=${uuid(id)} and id=${uuid(newId)};`), "ready");
      assert.equal(db(`select status_upload from public.foto_pakaian where pakaian_id=${uuid(id)} and id=${uuid(parallel)};`), "pending");

      // A live parallel attempt still blocks submit until removed or completed.
      const canceled = await request("DELETE", `/api/foto/${parallel}`, owner);
      assert.equal(canceled.status, 200, canceled.body.error);
      const submitted = await request("POST", `/api/santri/${santri_id}/submit`, owner, {});
      assert.equal(submitted.status, 200, submitted.body.error);
    });

    const pendingOrFailed = "Masih ada foto pakaian aktif yang berstatus pending atau gagal.";
    const seedReady = (photoId) => db(`update public.foto_pakaian
      set status_upload='ready' where id=${uuid(photoId)};`);

    await t.test("submit ignores stale pending photos but rejects fresh pending and failed photos", async (t) => {
      const { santri_id, init } = await fixture(t);
      seedReady(await init());
      const attempt = await init();
      const submit = () => request("POST", `/api/santri/${santri_id}/submit`, owner, {});

      const fresh = await submit();
      assert.equal(fresh.status, 400, "fresh pending must block submit");
      assert.equal(fresh.body.error, pendingOrFailed);
      agePending(attempt);
      failPhoto(attempt);
      const failed = await submit();
      assert.equal(failed.status, 400, "even an old failed photo must block submit");
      assert.equal(failed.body.error, pendingOrFailed);

      db(`update public.foto_pakaian set status_upload='pending' where id=${uuid(attempt)};`);
      const stale = await submit();
      assert.equal(stale.status, 200, stale.body.error);
      assert.equal(stale.body.data.status_pendataan, "menunggu_verifikasi");
    });

    await t.test("admin approval ignores stale pending photos but rejects fresh pending and failed photos", async (t) => {
      const { santri_id, init } = await fixture(t);
      seedReady(await init());
      const attempt = await init();
      agePending(attempt);
      const submitted = await request("POST", `/api/santri/${santri_id}/submit`, owner, {});
      assert.equal(submitted.status, 200, submitted.body.error);
      const verify = () => request("POST", `/api/santri/${santri_id}/verify`, admin, { status: "disetujui" });

      db(`update public.foto_pakaian set created_at=now() where id=${uuid(attempt)};`);
      const fresh = await verify();
      assert.equal(fresh.status, 400, "fresh pending must block approval");
      assert.equal(fresh.body.error, pendingOrFailed);
      agePending(attempt);
      failPhoto(attempt);
      const failed = await verify();
      assert.equal(failed.status, 400, "even an old failed photo must block approval");
      assert.equal(failed.body.error, pendingOrFailed);

      db(`update public.foto_pakaian set status_upload='pending' where id=${uuid(attempt)};`);
      const approved = await verify();
      assert.equal(approved.status, 200, approved.body.error);
      assert.equal(approved.body.data.santri.status_pendataan, "terverifikasi");
    });

    await t.test("complete removes stale pending with a sync job but preserves old ready photo and fresh pending", async (t) => {
      const { init } = await fixture(t);
      const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMQMgkDAAD4AJ3MaiF4AAAAAElFTkSuQmCC", "base64");
      const headers = { Authorization: `Bearer ${tokens.get(owner)}` };
      const upload = async () => {
        const photoId = await init(png.byteLength, "image/png");
        const put = await fetch(`${workerUrl}/api/uploads/${photoId}/file`, {
          method: "PUT",
          headers: { ...headers, "Content-Type": "image/png" },
          body: png,
        });
        assert.equal(put.status, 200, await put.text());
        const complete = await request("POST", `/api/uploads/${photoId}/complete`, owner, {});
        assert.equal(complete.status, 200, complete.body.error);
        assert.equal(complete.body.data.status_upload, "ready");
        return photoId;
      };
      const oldReady = await upload();
      agePending(oldReady);
      const stale = await init();
      agePending(stale);
      db(`insert into public.sync_jobs (foto_id, state) values (${uuid(stale)}, 'failed');`);
      const fresh = await init();
      db(`update public.foto_pakaian set created_at=now() - interval '1 minute' where id=${uuid(fresh)};`);
      const completed = await upload();

      const status = (photoId) => db(`select status_upload from public.foto_pakaian where id=${uuid(photoId)};`);
      assert.equal(status(stale), "", "stale pending row must be deleted");
      assert.equal(db(`select count(*) from public.sync_jobs where foto_id=${uuid(stale)};`), "0");
      assert.equal(status(fresh), "pending");
      assert.equal(status(completed), "ready");
      assert.equal(status(oldReady), "ready", "old ready row must survive cleanup");
      const oldFile = await fetch(`${workerUrl}/api/foto/${oldReady}/file`, { headers });
      assert.equal(oldFile.status, 200, "old ready R2 object must survive cleanup");
      assert.deepEqual(Buffer.from(await oldFile.arrayBuffer()), png);
    });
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
