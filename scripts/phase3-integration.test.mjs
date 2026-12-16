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

test("Phase 3 verification workflow, dashboard, search, and audit log", async (t) => {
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
  const santriK01 = students.find((s) => s.kamar_id === k01.id);
  const category = categories.find((c) => c.aktif);
  assert.ok(k01 && santriK01 && category);

  // Ensure santriK01 has at least one active clothing item with a ready photo
  const itemRes = await request("POST", "/api/pakaian", "musyrifah01@inventaris.test", {
    santri_id: santriK01.id,
    kategori_id: category.id,
    warna: "Hijau Sage",
    motif: "Garis",
    ciri_khusus: "Tag Fase 3",
  });
  assert.equal(itemRes.status, 201);

  await t.test("dashboard returns totals and rooms; musyrifah sees all rooms like admin", async () => {
    const adminDash = await request("GET", "/api/dashboard", "admin@inventaris.test");
    assert.equal(adminDash.status, 200);
    assert.ok(adminDash.body.data.totals.santri >= 12);
    assert.ok(adminDash.body.data.totals.pakaian_aktif >= 1);

    const m1Dash = await request("GET", "/api/dashboard", "musyrifah01@inventaris.test");
    assert.equal(m1Dash.status, 200);
    assert.equal(m1Dash.body.data.rooms.length, adminDash.body.data.rooms.length);
    assert.ok(m1Dash.body.data.rooms.length > 1);
    assert.deepEqual(m1Dash.body.data.rooms.map((r) => r.kode).sort(), adminDash.body.data.rooms.map((r) => r.kode).sort());
    assert.equal(m1Dash.body.data.totals.santri, adminDash.body.data.totals.santri);
    assert.ok(Number.isInteger(m1Dash.body.data.rooms.find((r) => r.kode === "K01").santri_difoto));

    const koorDash = await request("GET", "/api/dashboard", "koordinator@inventaris.test");
    assert.equal(koorDash.status, 200);
    assert.deepEqual(Object.keys(koorDash.body.data).sort(), ["rooms", "totals"]);
    assert.deepEqual(Object.keys(koorDash.body.data.totals).sort(), ["belum_dimulai", "diproses", "foto_siap", "menunggu_verifikasi", "pakaian_aktif", "perlu_perbaikan", "santri", "terverifikasi"]);
    for (const room of koorDash.body.data.rooms) assert.ok(Number.isInteger(room.santri_difoto));
  });

  await t.test("room progress counts a student once until the last active item is archived", async () => {
    const admin = users[0], owner = users[2];
    const roomStat = async (email) => {
      const res = await request("GET", "/api/dashboard", email);
      assert.equal(res.status, 200);
      return res.body.data.rooms.find(room => room.id === k01.id);
    };
    const initial = await roomStat(owner);
    assert.ok(Number.isInteger(initial.santri_terdata));
    assert.deepEqual(await roomStat(users[1]), initial);
    assert.deepEqual(await roomStat(users[3]), initial, "musyrifah02 melihat kamar K01 sama seperti musyrifah01");
    const student = await request("POST", "/api/santri", admin, {
      kode: `DASH-${Date.now()}`, nama: "Uji Dashboard", kelas: "Uji", kamar_id: k01.id,
    });
    assert.equal(student.status, 201);
    const id = student.body.data.id;
    try {
      const check = async (count) => {
        const stat = await roomStat(owner);
        assert.equal(stat.total_santri, initial.total_santri + 1);
        assert.equal(stat.santri_terdata, initial.santri_terdata + count);
      };
      await check(0);
      const ids = [];
      for (let i = 0; i < 2; i++) {
        const item = await request("POST", "/api/pakaian", owner, { santri_id: id, kategori_id: category.id });
        assert.equal(item.status, 201);
        ids.push(item.body.data.id);
        await check(1);
      }
      for (const [i, item] of ids.entries()) {
        assert.equal((await request("PATCH", `/api/pakaian/${item}`, owner, { status: "diarsipkan", alasan_arsip: "Tidak dibawa santri" })).status, 200);
        await check(i === 0 ? 1 : 0);
      }
    } finally {
      assert.ok((await request("DELETE", `/api/santri/${id}`, admin)).status < 300);
    }
  });

  await t.test("hapus kartu aktif menyesuaikan status tanpa menghapus riwayat", async t => {
    const [admin, koordinator, musyrifah] = users;
    const api = async (method, route, email, body) => {
      const res = await request(method, route, email, body);
      assert.equal(res.status, method === 'POST' && ['/api/santri', '/api/pakaian'].includes(route) ? 201 : 200, route);
      return res.body.data;
    };
    const student = await api('POST', '/api/santri', admin, {
      kode: `DEL-${Date.now()}`, nama: 'Uji Hapus', kelas: 'Uji', kamar_id: k01.id,
    });
    const url = `/api/santri/${student.id}`;
    const add = async () => (await api('POST', '/api/pakaian', musyrifah, { santri_id: student.id, kategori_id: category.id })).id;
    const erase = id => api('DELETE', `/api/pakaian/${id}`, musyrifah);
    const check = async expected => assert.equal((await api('GET', url, admin)).status_pendataan, expected);
    const submit = () => api('POST', `${url}/submit`, musyrifah, {});
    const verify = status => api('POST', `${url}/verify`, koordinator, { status, catatan: 'Uji hapus' });
    const history = () => api('GET', `/api/verifikasi?santri_id=${student.id}`, musyrifah);
    try {
      const archived = await add();
      await api('PATCH', `/api/pakaian/${archived}`, musyrifah, {status: 'diarsipkan', alasan_arsip: 'Tidak dibawa'});
      const first = await add(), last = await add();
      await submit();
      await verify('disetujui');
      const before = await history();
      assert.ok(before.length);
      await erase(archived);
      await check('terverifikasi');
      for (const [id, expected, left] of [[first, 'menunggu_verifikasi', 1], [last, 'belum_dimulai', 0]]) {
        await t.test(`hapus kartu, sisa ${left}`, async () => {
          await erase(id);
          assert.equal((await api('GET', `/api/pakaian?santri_id=${student.id}`, musyrifah)).length, left);
          await check(expected);
          assert.deepEqual(await history(), before);
        });
      }
      for (const status of ['menunggu_verifikasi', 'perlu_perbaikan', 'terverifikasi', 'diproses']) {
        await t.test(`hapus kartu aktif terakhir dari ${status} meski ada arsip`, async () => {
          const archive = await add();
          await api('PATCH', `/api/pakaian/${archive}`, musyrifah, { status: 'diarsipkan', alasan_arsip: 'Tidak dibawa' });
          const active = await add();
          if (status !== 'diproses') await submit();
          if (status === 'perlu_perbaikan' || status === 'terverifikasi') await verify(status === 'terverifikasi' ? 'disetujui' : status);
          await check(status);
          try { await erase(active); await check('belum_dimulai'); }
          finally { await erase(archive); }
        });
      }
      await add(); // DELETE santri di bawah juga menguji cascade.
    } finally {
      await api('DELETE', url, admin);
    }
  });

  await t.test("clothing search: musyrifah dapat mencari pakaian kamar mana pun", async () => {
    const m1Search = await request("GET", "/api/pakaian/search?q=Hijau", "musyrifah01@inventaris.test");
    assert.equal(m1Search.status, 200);
    assert.ok(m1Search.body.data.some((row) => row.id === itemRes.body.data.id));

    const m2Search = await request("GET", "/api/pakaian/search?q=Hijau", "musyrifah02@inventaris.test");
    assert.equal(m2Search.status, 200);
    assert.equal(m2Search.body.data.some((row) => row.id === itemRes.body.data.id), true);
  });

  await t.test("submit -> request revision -> resubmit -> approve workflow", async () => {
    const koordinatorSubmit = await request("POST", `/api/santri/${santriK01.id}/submit`, "koordinator@inventaris.test", {});
    assert.equal(koordinatorSubmit.status, 403);

    // musyrifah02 bukan "pemilik" kamar lagi: akses semua kamar, jadi boleh mengajukan santri K01
    const m2Submit = await request("POST", `/api/santri/${santriK01.id}/submit`, "musyrifah02@inventaris.test", {});
    assert.equal(m2Submit.status, 200);
    assert.equal(m2Submit.body.data.status_pendataan, "menunggu_verifikasi");

    const musyrifahVerify = await request("POST", `/api/santri/${santriK01.id}/verify`, "musyrifah01@inventaris.test", {
      status: "disetujui",
    });
    assert.equal(musyrifahVerify.status, 403);

    const rejectWithoutNote = await request("POST", `/api/santri/${santriK01.id}/verify`, "koordinator@inventaris.test", {
      status: "perlu_perbaikan",
    });
    assert.equal(rejectWithoutNote.status, 400);

    const rejectWithNote = await request("POST", `/api/santri/${santriK01.id}/verify`, "koordinator@inventaris.test", {
      status: "perlu_perbaikan",
      catatan: "Tambahkan foto tampak belakang",
    });
    assert.equal(rejectWithNote.status, 200);
    assert.equal(rejectWithNote.body.data.santri.status_pendataan, "perlu_perbaikan");

    const resubmit = await request("POST", `/api/santri/${santriK01.id}/submit`, "musyrifah01@inventaris.test", {});
    assert.equal(resubmit.status, 200);
    assert.equal(resubmit.body.data.status_pendataan, "menunggu_verifikasi");

    const approve = await request("POST", `/api/santri/${santriK01.id}/verify`, "koordinator@inventaris.test", {
      status: "disetujui",
      catatan: "Sudah lengkap",
    });
    assert.equal(approve.status, 200);
    assert.equal(approve.body.data.santri.status_pendataan, "terverifikasi");

    const history = await request("GET", `/api/verifikasi?santri_id=${santriK01.id}`, "musyrifah01@inventaris.test");
    assert.equal(history.status, 200);
    assert.ok(history.body.data.length >= 2);
  });

  await t.test("audit log is admin-only", async () => {
    const denied = await request("GET", "/api/audit", "koordinator@inventaris.test");
    assert.equal(denied.status, 403);

    const adminAudit = await request("GET", "/api/audit", "admin@inventaris.test");
    assert.equal(adminAudit.status, 200);
    assert.ok(adminAudit.body.data.length > 0);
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
