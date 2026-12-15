#!/usr/bin/env node
import assert from "node:assert/strict";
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

const sampleWebp = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x1a, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
  0x56, 0x50, 0x38, 0x20, 0x0e, 0x00, 0x00, 0x00, 0x10, 0x00, 0x00, 0x9d,
  0x01, 0x2a, 0x01, 0x00, 0x01, 0x00, 0x02, 0x00, 0x34, 0x25,
]);

test("Phase 4 UAT security, server upload validation, CSV export, and post-verification revision", async (t) => {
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

  await t.test("musyrifah dapat mengakses santri, pakaian, dan foto kamar mana pun (musyrifah01 berhasil di kamar 02)", async () => {
    const k02ItemRes = await request("POST", "/api/pakaian", "musyrifah02@inventaris.test", {
      santri_id: santriK02.id,
      kategori_id: category.id,
      warna: "Putih Tulang",
      motif: "Polos",
      ciri_khusus: "Uji lintas kamar Fase 4",
    });
    assert.equal(k02ItemRes.status, 201);
    const k02ClothingId = k02ItemRes.body.data.id;

    const initRes = await request("POST", "/api/uploads/init", "musyrifah02@inventaris.test", {
      pakaian_id: k02ClothingId,
      mime_type: "image/webp",
      size_bytes: sampleWebp.byteLength,
    });
    assert.equal(initRes.status, 201);
    const k02PhotoId = initRes.body.data.id;

    const putRes = await fetch(`${workerUrl}/api/uploads/${k02PhotoId}/file`, {
      method: "PUT",
      headers: {
        "Content-Type": "image/webp",
        Authorization: `Bearer ${tokens.get("musyrifah02@inventaris.test")}`,
      },
      body: sampleWebp,
    });
    assert.equal(putRes.status, 200);

    const completeRes = await request("POST", `/api/uploads/${k02PhotoId}/complete`, "musyrifah02@inventaris.test", {});
    assert.equal(completeRes.status, 200);
    assert.equal(completeRes.body.data.status_upload, "ready");

    // musyrifah01 dapat mengakses API santri kamar 02
    const santriRes = await request("GET", `/api/santri/${santriK02.id}`, "musyrifah01@inventaris.test");
    assert.equal(santriRes.status, 200);

    // musyrifah01 dapat mengakses detail pakaian kamar 02
    const clothingRes = await request("GET", `/api/pakaian/${k02ClothingId}`, "musyrifah01@inventaris.test");
    assert.equal(clothingRes.status, 200);

    // musyrifah01 dapat menambah pakaian untuk santri kamar 02 (lalu diarsipkan agar tidak memblokir uji lain)
    const createRes = await request("POST", "/api/pakaian", "musyrifah01@inventaris.test", {
      santri_id: santriK02.id,
      kategori_id: category.id,
      warna: "Hitam",
    });
    assert.equal(createRes.status, 201);
    const archiveCreated = await request("PATCH", `/api/pakaian/${createRes.body.data.id}`, "musyrifah01@inventaris.test", { status: "diarsipkan", alasan_arsip: "Tidak dibawa santri" });
    assert.equal(archiveCreated.status, 200);

    // tanpa token tetap 401
    const noToken = await fetch(`${workerUrl}/api/foto/${k02PhotoId}/file`);
    assert.equal(noToken.status, 401);

    // musyrifah01 dapat membaca berkas foto kamar 02
    const photoFile = await fetch(`${workerUrl}/api/foto/${k02PhotoId}/file`, {
      headers: { Authorization: `Bearer ${tokens.get("musyrifah01@inventaris.test")}` },
    });
    assert.equal(photoFile.status, 200);
  });

  await t.test("validasi server menolak unggah file > 1.000.000 byte ke /api/uploads/:id/file dan foto tidak menjadi ready", async () => {
    const itemRes = await request("POST", "/api/pakaian", "musyrifah01@inventaris.test", {
      santri_id: santriK01.id,
      kategori_id: category.id,
      warna: "Abu-abu",
      motif: "Polos",
      ciri_khusus: "Uji batas ukuran Fase 4",
    });
    assert.equal(itemRes.status, 201);
    const clothingId = itemRes.body.data.id;

    const initRes = await request("POST", "/api/uploads/init", "musyrifah01@inventaris.test", {
      pakaian_id: clothingId,
      mime_type: "image/webp",
      size_bytes: sampleWebp.byteLength,
    });
    assert.equal(initRes.status, 201);
    const photoId = initRes.body.data.id;

    const oversizedPut = await fetch(`${workerUrl}/api/uploads/${photoId}/file`, {
      method: "PUT",
      headers: {
        "Content-Type": "image/webp",
        Authorization: `Bearer ${tokens.get("musyrifah01@inventaris.test")}`,
      },
      body: new Uint8Array(1_000_005),
    });
    assert.ok(oversizedPut.status === 400 || oversizedPut.status === 413);

    const completeRes = await request("POST", `/api/uploads/${photoId}/complete`, "musyrifah01@inventaris.test", {});
    assert.ok(completeRes.status >= 400);

    const clothingDetail = await request("GET", `/api/pakaian/${clothingId}`, "musyrifah01@inventaris.test");
    assert.equal(clothingDetail.status, 200);
    const photoRecord = clothingDetail.body.data.foto_pakaian.find((f) => f.id === photoId);
    assert.ok(photoRecord);
    assert.notEqual(photoRecord.status_upload, "ready");

    const photoRead = await fetch(`${workerUrl}/api/foto/${photoId}/file`, {
      headers: { Authorization: `Bearer ${tokens.get("musyrifah01@inventaris.test")}` },
    });
    assert.ok([403, 404].includes(photoRead.status));

    // Arsipkan item uji agar tidak memblokir verifikasi santriK01 pada skenario berikutnya
    const archiveRes = await request("PATCH", `/api/pakaian/${clothingId}`, "musyrifah01@inventaris.test", {
      status: "diarsipkan",
      alasan_arsip: "Tidak dibawa santri",
    });
    assert.equal(archiveRes.status, 200);
  });

  await t.test("ekspor CSV (GET /api/export/csv) sesuai peran dan format text/csv", async () => {
    const unauth = await fetch(`${workerUrl}/api/export/csv`);
    assert.equal(unauth.status, 401);

    for (const email of ["admin@inventaris.test", "koordinator@inventaris.test", "musyrifah01@inventaris.test"]) {
      const res = await fetch(`${workerUrl}/api/export/csv`, {
        headers: { Authorization: `Bearer ${tokens.get(email)}` },
      });
      assert.equal(res.status, 200);
      const contentType = res.headers.get("content-type") ?? "";
      assert.ok(contentType.toLowerCase().includes("text/csv"));

      const csvText = await res.text();
      assert.ok(csvText.includes(santriK01.kode));
      assert.ok(csvText.includes(santriK02.kode), `${email} harus melihat santri semua kamar di CSV`);
      const lines = csvText.replace(/^\uFEFF/, "").trim().split(/\r?\n/);
      assert.ok(lines.length >= 2, "CSV harus memiliki header dan minimal 1 baris data");

      const headerCols = lines[0].split(",").map((col) => col.replace(/^"|"$/g, "").trim().toLowerCase());
      assert.ok(headerCols.length >= 4, "Header CSV harus memuat minimal 4 kolom");
      assert.ok(headerCols.some((c) => c.includes("kode")), "Header CSV harus memuat kolom kode");
      assert.ok(headerCols.some((c) => c.includes("nama")), "Header CSV harus memuat kolom nama");
      assert.ok(headerCols.some((c) => c.includes("kamar")), "Header CSV harus memuat kolom kamar");
      assert.ok(headerCols.some((c) => c.includes("status")), "Header CSV harus memuat kolom status");
    }
  });

  await t.test("revisi pakaian setelah terverifikasi mengembalikan status santri agar diperiksa ulang", async () => {
    // Pastikan santriK01 punya 1 pakaian aktif dengan foto ready
    const baseItem = await request("POST", "/api/pakaian", "musyrifah01@inventaris.test", {
      santri_id: santriK01.id,
      kategori_id: category.id,
      warna: "Cokelat Pramuka",
      motif: "Polos",
      ciri_khusus: "Uji revisi pasca verifikasi",
    });
    assert.equal(baseItem.status, 201);
    const baseClothingId = baseItem.body.data.id;

    const initPhoto = await request("POST", "/api/uploads/init", "musyrifah01@inventaris.test", {
      pakaian_id: baseClothingId,
      mime_type: "image/webp",
      size_bytes: sampleWebp.byteLength,
    });
    assert.equal(initPhoto.status, 201);
    const photoId = initPhoto.body.data.id;

    const putPhoto = await fetch(`${workerUrl}/api/uploads/${photoId}/file`, {
      method: "PUT",
      headers: {
        "Content-Type": "image/webp",
        Authorization: `Bearer ${tokens.get("musyrifah01@inventaris.test")}`,
      },
      body: sampleWebp,
    });
    assert.equal(putPhoto.status, 200);

    const completePhoto = await request("POST", `/api/uploads/${photoId}/complete`, "musyrifah01@inventaris.test", {});
    assert.equal(completePhoto.status, 200);

    // Ajukan dan setujui verifikasi
    const submitRes = await request("POST", `/api/santri/${santriK01.id}/submit`, "musyrifah01@inventaris.test", {});
    assert.equal(submitRes.status, 200);
    assert.equal(submitRes.body.data.status_pendataan, "menunggu_verifikasi");

    const verifyRes = await request("POST", `/api/santri/${santriK01.id}/verify`, "admin@inventaris.test", {
      status: "disetujui",
      catatan: "Terverifikasi sebelum uji revisi",
    });
    assert.equal(verifyRes.status, 200);
    assert.equal(verifyRes.body.data.santri.status_pendataan, "terverifikasi");

    // Ubah pakaian setelah santri berstatus terverifikasi
    const editAfterVerify = await request("PATCH", `/api/pakaian/${baseClothingId}`, "musyrifah01@inventaris.test", {
      warna: "Cokelat Tua",
    });
    assert.equal(editAfterVerify.status, 200);

    const santriAfterEdit = await request("GET", `/api/santri/${santriK01.id}`, "musyrifah01@inventaris.test");
    assert.equal(santriAfterEdit.status, 200);
    assert.notEqual(santriAfterEdit.body.data.status_pendataan, "terverifikasi");
    assert.ok(
      ["diproses", "menunggu_verifikasi", "perlu_perbaikan"].includes(santriAfterEdit.body.data.status_pendataan),
      `Status santri setelah revisi seharusnya kembali memerlukan pemeriksaan ulang, didapat: ${santriAfterEdit.body.data.status_pendataan}`,
    );

    // Uji juga penambahan pakaian baru setelah verifikasi ulang
    const resubmitRes = await request("POST", `/api/santri/${santriK01.id}/submit`, "musyrifah01@inventaris.test", {});
    assert.equal(resubmitRes.status, 200);
    const reverifyRes = await request("POST", `/api/santri/${santriK01.id}/verify`, "admin@inventaris.test", {
      status: "disetujui",
      catatan: "Terverifikasi ulang sebelum uji tambah pakaian",
    });
    assert.equal(reverifyRes.status, 200);
    assert.equal(reverifyRes.body.data.santri.status_pendataan, "terverifikasi");

    const addAfterVerify = await request("POST", "/api/pakaian", "musyrifah01@inventaris.test", {
      santri_id: santriK01.id,
      kategori_id: category.id,
      warna: "Krem",
      motif: "Kotak",
    });
    assert.equal(addAfterVerify.status, 201);

    const santriAfterAdd = await request("GET", `/api/santri/${santriK01.id}`, "musyrifah01@inventaris.test");
    assert.equal(santriAfterAdd.status, 200);
    assert.notEqual(santriAfterAdd.body.data.status_pendataan, "terverifikasi");
    assert.ok(
      ["diproses", "menunggu_verifikasi", "perlu_perbaikan"].includes(santriAfterAdd.body.data.status_pendataan),
      `Status santri setelah penambahan pakaian seharusnya kembali memerlukan pemeriksaan ulang, didapat: ${santriAfterAdd.body.data.status_pendataan}`,
    );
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
