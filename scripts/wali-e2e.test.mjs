// E2E lokal: admin menerbitkan QR -> wali pindai -> input teks -> musyrifah unggah foto -> otomatis menempel.
// Hanya loopback. Data uji dibuat dan dibersihkan sendiri; tidak menyentuh produksi.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const env = Object.fromEntries((await readFile(path.join(root, ".dev.vars"), "utf8")).split(/\r?\n/).filter((l) => l.includes("=") && !l.startsWith("#")).map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]));
const { password } = JSON.parse(await readFile(path.join(root, ".local", "demo-credentials.json"), "utf8"));
const worker = process.env.INVENTARIS_WORKER_URL ?? "http://127.0.0.1:5173";
for (const url of [env.SUPABASE_URL, worker]) assert.ok(["127.0.0.1", "localhost"].includes(new URL(url).hostname), "hanya loopback");

const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const service = createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, opts);
const waliEmail = `wali-e2e-${Date.now()}@inventaris.test`;
// 1x1 WebP valid minimal.
const webp = Uint8Array.from(Buffer.from("UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==", "base64"));
const sha = createHash("sha256").update(webp).digest("hex");
const tokens = new Map();
const created = { santri: null, userId: null, pakaian: [] };

const call = async (method, route, email, body, headers = {}) => {
  const res = await fetch(`${worker}${route}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokens.get(email)}`, ...headers }, body: body === undefined ? undefined : (body instanceof Uint8Array ? body : JSON.stringify(body)) });
  let json = null; try { json = await res.json(); } catch { /* respons kosong */ }
  return { status: res.status, body: json };
};

async function login(email) {
  const client = createClient(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY, opts);
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  assert.ifError(error);
  tokens.set(email, data.session.access_token);
}

test("wali -> pindai -> input teks -> foto musyrifah menempel otomatis", async (t) => {
  try {
    for (const email of ["admin@inventaris.test", "musyrifah01@inventaris.test", "musyrifah02@inventaris.test", "koordinator@inventaris.test"]) await login(email);

    const rooms = (await call("GET", "/api/kamar", "admin@inventaris.test")).body.data;
    const k01 = rooms.find((r) => r.kode === "K01");
    const cats = (await call("GET", "/api/kategori", "admin@inventaris.test")).body.data.filter((c) => c.aktif);
    const category = cats.find((c) => c.batas_jumlah === null || c.batas_jumlah >= 2) ?? cats[0];

    const santriKode = `T-${String(9000 + Math.floor(Math.random() * 900)).padStart(4, "0")}`;
    const santri = await call("POST", "/api/santri", "admin@inventaris.test", { kode: santriKode, nama: "Uji Wali E2E", kelas: "Uji", kamar_id: k01.id });
    assert.equal(santri.status, 201);
    created.santri = santri.body.data.id;

    // Akun wali tunggal dibuat admin.
    const staff = await call("POST", "/api/staff", "admin@inventaris.test", { nama: "Wali Uji", email: waliEmail, password, role: "wali" });
    assert.equal(staff.status, 201, JSON.stringify(staff.body));
    created.userId = staff.body.data.user_id;
    await login(waliEmail);

    await t.test("wali tidak bisa membaca roster, kamar, foto, atau unggah", async () => {
      for (const route of ["/api/santri", "/api/kamar", "/api/kategori", "/api/dashboard", "/api/export/csv", "/api/database/overview"]) {
        assert.equal((await call("GET", route, waliEmail)).status, 403, route);
      }
      assert.equal((await call("POST", "/api/uploads/init", waliEmail, { pakaian_id: created.santri, mime_type: "image/webp", size_bytes: 1 })).status, 403);
      assert.equal((await call("POST", "/api/pakaian", waliEmail, { santri_id: created.santri, kategori_id: category.id })).status, 403);
    });

    let qr;
    await t.test("hanya admin menerbitkan QR; musyrifah dan koordinator ditolak", async () => {
      assert.equal((await call("POST", "/api/admin/wali-qr", "musyrifah01@inventaris.test", { santri_id: created.santri })).status, 403);
      assert.equal((await call("POST", "/api/admin/wali-qr", "koordinator@inventaris.test", { santri_id: created.santri })).status, 403);
      const issued = await call("POST", "/api/admin/wali-qr", "admin@inventaris.test", { santri_id: created.santri });
      assert.equal(issued.status, 201);
      qr = issued.body.data.qr;
      assert.match(qr, /^WQ1-[A-Za-z0-9_-]{43}$/);
    });

    await t.test("QR lama T-#### tanpa PIN diterima; ID santri dan kode bebas ditolak", async () => {
      const legacy = await call("POST", "/api/wali/scan", waliEmail, { qr: santriKode });
      assert.equal(legacy.status, 200, JSON.stringify(legacy.body));
      assert.equal(legacy.body.data.santri.nama, "Uji Wali E2E");
      assert.equal(legacy.body.data.santri.kode, santriKode);
      assert.equal(legacy.body.data.santri.kamar, k01.nama);
      assert.equal((await call("POST", "/api/wali/scan", waliEmail, { qr: "T-9999" })).status, 404);
      assert.equal((await call("POST", "/api/wali/scan", waliEmail, { qr: created.santri })).status, 400);
      assert.equal((await call("POST", "/api/wali/scan", waliEmail, { qr: "t-0001" })).status, 400);
    });

    let grant;
    await t.test("pindai memberi nama, kelas, kategori; tanpa ID santri", async () => {
      const scan = await call("POST", "/api/wali/scan", waliEmail, { qr });
      assert.equal(scan.status, 200, JSON.stringify(scan.body));
      grant = scan.body.data.grant;
      assert.equal(scan.body.data.santri.nama, "Uji Wali E2E");
      assert.equal(scan.body.data.santri.kode, santriKode);
      assert.equal(scan.body.data.santri.kamar, k01.nama);
      assert.ok(scan.body.data.kategori.length > 0);
      assert.equal(JSON.stringify(scan.body).includes(created.santri), false, "ID santri tidak boleh bocor ke wali");
    });

    const listCards = () => call("POST", "/api/wali/pakaian", waliEmail, { grant });
    const empty = await listCards();
    assert.equal(empty.status, 200);
    assert.deepEqual(empty.body.data.groups, []);
    const requestId = crypto.randomUUID();
    await t.test("input teks tanpa foto; retry request_id sama tidak menggandakan", async () => {
      const body = { grant, request_id: requestId, kategori_id: category.id, warna: "Biru", ciri_khusus: "Ada bordir nama" };
      const first = await call("POST", "/api/wali/input", waliEmail, body);
      assert.equal(first.status, 201, JSON.stringify(first.body));
      const retry = await call("POST", "/api/wali/input", waliEmail, body);
      assert.equal(retry.status, 200);
      assert.equal(retry.body.data.id, first.body.data.id);
      assert.equal((await call("POST", "/api/wali/input", waliEmail, { ...body, santri_id: created.santri, request_id: crypto.randomUUID() })).status, 400, "santri_id dari klien ditolak");
      created.pakaian.push(first.body.data.id);
      const refreshed = await listCards();
      assert.equal(refreshed.status, 200);
      assert.equal(refreshed.body.data.groups[0].nama, category.nama);
      assert.equal(refreshed.body.data.groups[0].items[0].warna, "Biru");
    });

    await t.test("entri wali bertanda sumber wali dan belum punya foto", async () => {
      const rows = (await service.from("pakaian").select("id,sumber,warna").eq("santri_id", created.santri)).data;
      assert.equal(rows.length, 1);
      assert.equal(rows[0].sumber, "wali");
      assert.equal((await service.from("foto_pakaian").select("id").eq("pakaian_id", rows[0].id)).data.length, 0);
    });

    await t.test("musyrifah kamar lain tidak bisa mencocokkan foto santri ini", async () => {
      const denied = await call("POST", "/api/clothing-match/analyze", "musyrifah02@inventaris.test", webp, { "Content-Type": "image/webp", "X-Santri-Id": created.santri, "X-Checksum": sha });
      assert.ok([403, 404].includes(denied.status), `status ${denied.status}`);
    });

    await t.test("wali dan koordinator tidak bisa memakai pencocokan foto", async () => {
      for (const email of [waliEmail, "koordinator@inventaris.test"]) {
        const res = await call("POST", "/api/clothing-match/analyze", email, webp, { "Content-Type": "image/webp", "X-Santri-Id": created.santri, "X-Checksum": sha });
        assert.equal(res.status, 403, email);
      }
    });

    await t.test("foto musyrifah: satu kandidat -> pilih/otomatis, tidak membuat pakaian ganda", async () => {
      const res = await call("POST", "/api/clothing-match/analyze", "musyrifah01@inventaris.test", webp, { "Content-Type": "image/webp", "X-Santri-Id": created.santri, "X-Checksum": sha });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      const { outcome, staging_id: staging } = res.body.data;
      // Tanpa AI lokal, warna tidak terbaca: harus meminta pilihan, bukan menebak.
      assert.ok(["attached", "choose"].includes(outcome), outcome);
      if (outcome === "choose") {
        assert.equal(res.body.data.candidates.length, 1);
        const commit = await call("POST", "/api/clothing-match/commit", "musyrifah01@inventaris.test", { staging_id: staging, mode: "attach", pakaian_id: created.pakaian[0] });
        assert.equal(commit.status, 201, JSON.stringify(commit.body));
        const again = await call("POST", "/api/clothing-match/commit", "musyrifah01@inventaris.test", { staging_id: staging, mode: "attach", pakaian_id: created.pakaian[0] });
        assert.equal(again.status, 200);
        assert.equal(again.body.data.replayed, true);
      }
      const rows = (await service.from("pakaian").select("id,sumber").eq("santri_id", created.santri)).data;
      assert.equal(rows.length, 1, "tidak boleh ada pakaian ganda");
      const photos = (await service.from("foto_pakaian").select("id,pakaian_id,checksum").eq("pakaian_id", created.pakaian[0])).data;
      assert.equal(photos.length, 1, "tepat satu foto menempel pada entri wali");
      assert.equal(photos[0].checksum, sha);
    });

    await t.test("QR dicabut: pindai ulang gagal dan grant lama tidak berlaku", async () => {
      assert.equal((await call("DELETE", "/api/admin/wali-qr", "admin@inventaris.test", { santri_id: created.santri })).status, 200);
      assert.ok((await call("POST", "/api/wali/scan", waliEmail, { qr })).status >= 400);
      const late = await call("POST", "/api/wali/input", waliEmail, { grant, request_id: crypto.randomUUID(), kategori_id: category.id, warna: "Hijau" });
      assert.ok(late.status >= 400, "grant lama harus gagal setelah QR dicabut");
      assert.equal((await listCards()).status, 403);
    });
  } finally {
    if (created.santri) await call("DELETE", `/api/santri/${created.santri}`, "admin@inventaris.test");
    if (created.userId) await service.auth.admin.deleteUser(created.userId);
  }
});
