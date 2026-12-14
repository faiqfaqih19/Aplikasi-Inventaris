#!/usr/bin/env node
// Dashboard koordinator tetap agregat; akses review diuji lewat Worker dan PostgREST lokal.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const env = Object.fromEntries(
  (await readFile(path.join(root, ".dev.vars"), "utf8"))
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#") && l.includes("="))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]),
);
const fixtures = JSON.parse(await readFile(path.join(root, ".local", "demo-credentials.json"), "utf8"));
const workerUrl = process.env.INVENTARIS_WORKER_URL ?? "http://127.0.0.1:5173";

for (const url of [env.SUPABASE_URL, workerUrl]) {
  assert.ok(["127.0.0.1", "localhost", "::1"].includes(new URL(url).hostname), "Integration tests are restricted to loopback URLs.");
}

const emails = {
  admin: "admin@inventaris.test",
  koor: "koordinator@inventaris.test",
  m1: "musyrifah01@inventaris.test",
  m2: "musyrifah02@inventaris.test",
};
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const clients = {};
const tokens = {};
for (const [key, email] of Object.entries(emails)) {
  const client = createClient(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY, opts);
  const { data, error } = await client.auth.signInWithPassword({ email, password: fixtures.password });
  assert.ifError(error);
  clients[key] = client;
  tokens[key] = data.session.access_token;
}

async function worker(method, route, who, body) {
  const response = await fetch(`${workerUrl}${route}`, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokens[who]}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, body: await response.json() };
}

const ROOM_KEYS = [
  "belum_dimulai", "diproses", "id", "kode", "menunggu_verifikasi", "nama",
  "perlu_perbaikan", "santri_difoto", "santri_terdata", "terverifikasi", "total_santri",
];

test("koordinator dashboard hanya berisi agregat kamar", async (t) => {
  const dash = await worker("GET", "/api/dashboard", "koor");
  assert.equal(dash.status, 200);
  assert.ok(Array.isArray(dash.body.data.rooms));
  assert.ok(dash.body.data.rooms.length >= 1);

  await t.test("setiap kamar memiliki santri_difoto dan tidak ada data santri", async () => {
    for (const room of dash.body.data.rooms) {
      assert.deepEqual(Object.keys(room).sort(), ROOM_KEYS);
      assert.ok(Number.isInteger(room.santri_difoto));
      assert.ok(room.santri_difoto <= room.santri_terdata);
      assert.ok(room.santri_terdata <= room.total_santri);
    }
    const serialized = JSON.stringify(dash.body.data);
    assert.equal(/"(nama_santri|foto_path|storage_path|kode_santri|santri_id)"/.test(serialized), false);
  });

  await t.test("koordinator membaca santri, pakaian, foto, verifikasi semua kamar lewat PostgREST", async () => {
    for (const table of ["kamar", "santri", "pakaian", "foto_pakaian", "verifikasi"]) {
      const admin = await clients.admin.from(table).select("id", { count: "exact", head: true });
      const koor = await clients.koor.from(table).select("id", { count: "exact", head: true });
      assert.ifError(koor.error);
      assert.equal(koor.count, admin.count, `${table}: koordinator harus melihat semua baris`);
    }
  });

  await t.test("koordinator tidak bisa menulis data sensitif lewat PostgREST atau RPC", async () => {
    const { data: rows } = await clients.admin.from("santri").select("id,kamar_id").limit(1);
    const target = rows[0];
    const { data: upd, error: updErr } = await clients.koor.from("santri").update({ nama: "Diubah" }).eq("id", target.id).select("id");
    assert.ifError(updErr);
    assert.equal((upd ?? []).length, 0, "update santri oleh koordinator harus 0 baris");
    const { data: after } = await clients.admin.from("santri").select("nama").eq("id", target.id).single();
    assert.notEqual(after.nama, "Diubah", "nama santri tidak boleh berubah");

    const { error: ins } = await clients.koor.from("verifikasi").insert({
      santri_id: target.id, verifier_id: null, status: "disetujui", catatan: null,
    });
    assert.ok(ins, "insert verifikasi harus ditolak");

    const verify = await clients.koor.rpc("verify_santri", { p_santri_id: target.id, p_status: "bukan-status", p_catatan: null });
    assert.equal(verify.error?.code, "22023", "koordinator lolos gerbang peran RPC verifikasi dan ditolak validasi status");
    const musyrifahVerify = await clients.m1.rpc("verify_santri", { p_santri_id: target.id, p_status: "bukan-status", p_catatan: null });
    assert.equal(musyrifahVerify.error?.code, "42501", "musyrifah tidak boleh memverifikasi");

    const submit = await clients.koor.rpc("submit_santri_verification", { p_santri_id: target.id });
    assert.equal(submit.error?.code, "42501", "submit_santri_verification harus 42501");
  });

  await t.test("worker menolak koordinator di rute admin dan tulis, mengizinkan review", async () => {
    for (const route of ["/api/audit", "/api/staff", "/api/penugasan", "/api/sync-jobs"]) {
      assert.equal((await worker("GET", route, "koor")).status, 403, route);
    }
    for (const route of ["/api/verifikasi", "/api/santri", "/api/kamar", "/api/pakaian", "/api/kategori"]) {
      assert.equal((await worker("GET", route, "koor")).status, 200, route);
    }
    assert.equal((await worker("POST", "/api/kategori", "koor", { nama: "X" })).status, 403);
  });
});

test("admin dan musyrifah tetap melihat data lengkap sesuai scope", async (t) => {
  await t.test("admin melihat semua kamar dengan santri_difoto", async () => {
    const res = await worker("GET", "/api/dashboard", "admin");
    assert.equal(res.status, 200);
    assert.ok(res.body.data.totals.santri >= 12);
    for (const room of res.body.data.rooms) {
      assert.ok(Number.isInteger(room.santri_difoto));
    }
  });

  await t.test("musyrifah01 melihat seluruh kamar seperti admin", async () => {
    const [res, adminRes] = await Promise.all([worker("GET", "/api/dashboard", "m1"), worker("GET", "/api/dashboard", "admin")]);
    assert.equal(res.status, 200);
    const kode = res.body.data.rooms.map((r) => r.kode);
    assert.ok(kode.includes("K01") && kode.includes("K02"), `kamar terlihat: ${kode}`);
    assert.equal(res.body.data.rooms.length, adminRes.body.data.rooms.length);
  });
});

test("santri_difoto menghitung santri unik dengan >=1 foto ready pada pakaian aktif", async (t) => {
  const admin = clients.admin;
  const { data: kamar } = await admin.from("kamar").select("id,kode").eq("kode", "K01").single();
  const { data: kategori } = await admin.from("kategori_pakaian").select("id").eq("aktif", true).limit(1).single();
  const roomStat = async () => {
    const res = await worker("GET", "/api/dashboard", "koor");
    return res.body.data.rooms.find((r) => r.id === kamar.id);
  };

  await t.test("santri tanpa foto tidak dihitung difoto", async () => {
    const before = await roomStat();
    const kode = `DIFOTO-${Date.now()}`;
    const { data: santri, error } = await admin.from("santri").insert({
      kode, nama: "Uji Difoto", kelas: "Uji", kamar_id: kamar.id,
    }).select("id").single();
    assert.ifError(error);
    try {
      const { data: pakaian } = await admin.from("pakaian").insert({
        santri_id: santri.id, kategori_id: kategori.id, status: "aktif",
      }).select("id").single();
      const mid = await roomStat();
      assert.equal(mid.santri_terdata, before.santri_terdata + 1);
      assert.equal(mid.santri_difoto, before.santri_difoto);

      const { data: foto, error: fotoErr } = await admin.from("foto_pakaian").insert({
        pakaian_id: pakaian.id, status_upload: "ready", size_bytes: 1000, mime_type: "image/jpeg",
        r2_key: `uji/${kode}/1.jpg`,
        checksum: `uji-${kode}`,
      }).select("id").single();
      assert.ifError(fotoErr);
      assert.ok(foto.id);
      const after = await roomStat();
      assert.equal(after.santri_difoto, before.santri_difoto + 1);
    } finally {
      await worker("DELETE", `/api/santri/${santri.id}`, "admin");
    }
  });
});
