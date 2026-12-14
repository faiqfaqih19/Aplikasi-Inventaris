#!/usr/bin/env node
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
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

const ADMIN = "admin@inventaris.test";
const KOORD = "koordinator@inventaris.test";
const M1 = "musyrifah01@inventaris.test";
const M2 = "musyrifah02@inventaris.test";
const users = [ADMIN, KOORD, M1, M2];
const tokens = new Map();
const suffix = randomBytes(3).toString("hex").toUpperCase();

const sampleWebp = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x1a, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
  0x56, 0x50, 0x38, 0x20, 0x0e, 0x00, 0x00, 0x00, 0x10, 0x00, 0x00, 0x9d,
  0x01, 0x2a, 0x01, 0x00, 0x01, 0x00, 0x02, 0x00, 0x34, 0x25,
]);

test("Phase 6 delete: santri, kamar, kategori, dan foto pakaian", async (t) => {
  for (const email of users) {
    const authClient = createClient(supabaseUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await authClient.auth.signInWithPassword({ email, password: fixtures.password });
    assert.ifError(error);
    tokens.set(email, data.session.access_token);
  }

  const rooms = (await request("GET", "/api/kamar", ADMIN)).body.data;
  const students = (await request("GET", "/api/santri", ADMIN)).body.data;
  const categories = (await request("GET", "/api/kategori", ADMIN)).body.data;
  const k01 = rooms.find((r) => r.kode === "K01");
  const k02 = rooms.find((r) => r.kode === "K02");
  const santriK01 = students.find((s) => s.kamar_id === k01.id);
  const santriK02 = students.find((s) => s.kamar_id === k02.id);
  const category = categories.find((c) => c.aktif);
  assert.ok(k01 && k02 && santriK01 && santriK02 && category);

  await t.test("admin membuat & menghapus kamar; 409 jika masih memiliki santri", async () => {
    const created = await request("POST", "/api/kamar", ADMIN, { kode: `TDEL-${suffix}`, nama: `Kamar Hapus ${suffix}` });
    assert.equal(created.status, 201);
    const emptyId = created.body.data.id;

    const del = await request("DELETE", `/api/kamar/${emptyId}`, ADMIN);
    assert.equal(del.status, 200);
    const after = (await request("GET", "/api/kamar", ADMIN)).body.data;
    assert.equal(after.some((r) => r.id === emptyId), false);

    const room = await request("POST", "/api/kamar", ADMIN, { kode: `TOCC-${suffix}`, nama: `Kamar Berisi ${suffix}` });
    assert.equal(room.status, 201);
    const roomId = room.body.data.id;
    const student = await request("POST", "/api/santri", ADMIN, { kode: `TOCC-S-${suffix}`, nama: "Santri Uji Kamar", kelas: "7", kamar_id: roomId });
    assert.equal(student.status, 201);
    const studentId = student.body.data.id;

    const blocked = await request("DELETE", `/api/kamar/${roomId}`, ADMIN);
    assert.equal(blocked.status, 409);
    const still = (await request("GET", "/api/kamar", ADMIN)).body.data;
    assert.ok(still.some((r) => r.id === roomId), "kamar harus tetap ada setelah ditolak 409");

    // bersihkan: hapus santri lalu kamar
    assert.equal((await request("DELETE", `/api/santri/${studentId}`, ADMIN)).status, 200);
    assert.equal((await request("DELETE", `/api/kamar/${roomId}`, ADMIN)).status, 200);
  });

  await t.test("admin membuat & menghapus kategori", async () => {
    const created = await request("POST", "/api/kategori", ADMIN, { nama: `kategori hapus ${suffix.toLowerCase()}`, aktif: true });
    assert.equal(created.status, 201);
    const id = created.body.data.id;
    const del = await request("DELETE", `/api/kategori/${id}`, ADMIN);
    assert.equal(del.status, 200);
    const after = (await request("GET", "/api/kategori", ADMIN)).body.data;
    assert.equal(after.some((c) => c.id === id), false);
  });

  await t.test("admin membuat santri + pakaian + foto lalu menghapus santri beserta fotonya", async () => {
    const student = await request("POST", "/api/santri", ADMIN, { kode: `TSAN-${suffix}`, nama: "Santri Uji Hapus", kelas: "8", kamar_id: k01.id });
    assert.equal(student.status, 201);
    const studentId = student.body.data.id;

    const photoId = await createReadyPhoto(ADMIN, studentId, category.id);
    const before = await fetchFile(photoId, ADMIN);
    assert.equal(before.status, 200);

    const del = await request("DELETE", `/api/santri/${studentId}`, ADMIN);
    assert.equal(del.status, 200);

    const list = (await request("GET", "/api/santri", ADMIN)).body.data;
    assert.equal(list.some((s) => s.id === studentId), false, "santri harus terhapus");
    const after = await fetchFile(photoId, ADMIN);
    assert.equal(after.status, 404, "file foto santri terhapus harus 404");
    const delPhoto = await request("DELETE", `/api/foto/${photoId}`, ADMIN);
    assert.ok([404].includes(delPhoto.status), "foto sudah tidak ada");
  });

  await t.test("koordinator dan musyrifah01 ditolak 403 untuk hapus santri/kamar/kategori", async () => {
    for (const email of [KOORD, M1]) {
      for (const route of [`/api/santri/${santriK01.id}`, `/api/kamar/${k01.id}`, `/api/kategori/${category.id}`]) {
        const res = await request("DELETE", route, email);
        assert.equal(res.status, 403, `${email} DELETE ${route}`);
      }
    }
    // data tetap ada
    assert.ok((await request("GET", "/api/santri", ADMIN)).body.data.some((s) => s.id === santriK01.id));
    assert.ok((await request("GET", "/api/kamar", ADMIN)).body.data.some((r) => r.id === k01.id));
    assert.ok((await request("GET", "/api/kategori", ADMIN)).body.data.some((c) => c.id === category.id));
  });

  await t.test("koordinator ditolak 403 menghapus foto; musyrifah01 dan admin dapat menghapus foto santri Kamar 01", async () => {
    const protectedPhoto = await createReadyPhoto(M1, santriK01.id, category.id);
    assert.equal((await request("DELETE", `/api/foto/${protectedPhoto}`, KOORD)).status, 403);
    assert.equal((await fetchFile(protectedPhoto, ADMIN)).status, 200, "foto tetap ada setelah koordinator ditolak");
    assert.equal((await request("DELETE", `/api/foto/${protectedPhoto}`, ADMIN)).status, 200);
    for (const email of [M1, ADMIN]) {
      const photoId = await createReadyPhoto(M1, santriK01.id, category.id);
      assert.equal((await fetchFile(photoId, email)).status, 200);
      const del = await request("DELETE", `/api/foto/${photoId}`, email);
      assert.equal(del.status, 200, `${email} harus bisa menghapus foto`);
      const gone = await fetchFile(photoId, email);
      assert.equal(gone.status, 404, `${email}: file foto harus 404 setelah dihapus`);
      assert.equal((await fetchFile(photoId, ADMIN)).status, 404);
    }
  });

  await t.test("musyrifah01 dapat menghapus foto santri Kamar 02; koordinator tetap ditolak; foto tak ada 404", async () => {
    const photoId = await createReadyPhoto(M2, santriK02.id, category.id);
    try {
      assert.equal((await request("DELETE", `/api/foto/${photoId}`, KOORD)).status, 403);
      assert.equal((await fetchFile(photoId, M1)).status, 200, "musyrifah01 dapat membaca foto Kamar 02");
      const del = await request("DELETE", `/api/foto/${photoId}`, M1);
      assert.equal(del.status, 200, `status ${del.status} harus 200`);
      assert.equal((await fetchFile(photoId, ADMIN)).status, 404, "foto Kamar 02 harus terhapus");
      assert.equal((await request("DELETE", `/api/foto/${photoId}`, M1)).status, 404, "foto tak ada harus 404");
    } finally {
      await request("DELETE", `/api/foto/${photoId}`, ADMIN); // idempoten; abaikan 404
    }
  });
});

async function createReadyPhoto(email, santriId, kategoriId) {
  const item = await request("POST", "/api/pakaian", email, {
    santri_id: santriId,
    kategori_id: kategoriId,
    warna: "Abu-abu",
    motif: "Polos",
    ciri_khusus: "Uji hapus Fase 6",
  });
  assert.equal(item.status, 201);
  const init = await request("POST", "/api/uploads/init", email, {
    pakaian_id: item.body.data.id,
    mime_type: "image/webp",
    size_bytes: sampleWebp.byteLength,
  });
  assert.equal(init.status, 201);
  const photoId = init.body.data.id;
  const put = await fetch(`${workerUrl}/api/uploads/${photoId}/file`, {
    method: "PUT",
    headers: { "Content-Type": "image/webp", Authorization: `Bearer ${tokens.get(email)}` },
    body: sampleWebp,
  });
  assert.equal(put.status, 200);
  const complete = await request("POST", `/api/uploads/${photoId}/complete`, email, {});
  assert.equal(complete.status, 200);
  assert.equal(complete.body.data.status_upload, "ready");
  return photoId;
}

function fetchFile(photoId, email) {
  return fetch(`${workerUrl}/api/foto/${photoId}/file`, { headers: { Authorization: `Bearer ${tokens.get(email)}` } });
}

async function request(method, route, email, body) {
  const response = await fetch(`${workerUrl}${route}`, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokens.get(email)}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = { raw: text }; }
  return { status: response.status, body: parsed };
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
