// Kunci sesi wali: satu sesi login hanya boleh memindai satu santri. Login ulang = sesi baru = boleh santri lain.
// Hanya loopback. Data uji dibuat dan dibersihkan sendiri; tidak menyentuh produksi.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";
import { createServer } from "vite";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const env = Object.fromEntries((await readFile(path.join(root, ".dev.vars"), "utf8")).split(/\r?\n/).filter((l) => l.includes("=") && !l.startsWith("#")).map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]));
const worker = process.env.INVENTARIS_WORKER_URL ?? "http://127.0.0.1:5173";
for (const url of [env.SUPABASE_URL, worker]) assert.ok(["127.0.0.1", "localhost"].includes(new URL(url).hostname), "hanya loopback");

const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const service = createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, opts);
const lockedMessage = "Akun ini sudah terkunci untuk satu santri. Keluar lalu masuk lagi untuk memindai santri lain.";
const tag = randomUUID();
const email = `wali-lock-${tag}@inventaris.test`;
const password = randomBytes(24).toString("base64url");
const created = { users: [], room: null, students: [], admin: null };

async function data(promise) {
  const result = await promise;
  assert.ifError(result.error);
  return result.data;
}

async function account(role) {
  const acc = `${role}-lock-${tag}@inventaris.test`;
  const { user } = await data(service.auth.admin.createUser({ email: acc, password, email_confirm: true, app_metadata: { inventory_profile: { role, nama: "Kunci test" } } }));
  created.users.push(user.id);
  return acc;
}

async function login(as = email) {
  const client = createClient(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY, opts);
  const { session } = await data(client.auth.signInWithPassword({ email: as, password }));
  return session.access_token;
}

async function scan(token, qr) {
  const res = await fetch(`${worker}/api/wali/scan`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ qr }),
  });
  let json = null;
  try { json = await res.json(); } catch { /* respons kosong */ }
  return { status: res.status, body: json };
}

// Kartu lama T-#### persis; kode dipilih acak dan diulang bila bentrok.
async function newSantri(admin, roomId, label) {
  for (let i = 0; i < 30; i++) {
    const kode = `T-${String(7000 + Math.floor(Math.random() * 1000)).padStart(4, "0")}`;
    const { data: row, error } = await admin.from("santri").insert({ kode, nama: `Kunci ${label}`, kelas: "Test", kamar_id: roomId }).select("id,kode").single();
    if (!error) {
      created.students.push(row.id);
      return row;
    }
    assert.equal(error.code, "23505", error.message);
  }
  assert.fail("gagal membuat kode santri uji");
}

test("satu sesi login mengunci satu santri; login ulang boleh santri lain", async (t) => {
  try {
    await account("wali");
    const adminEmail = await account("admin");
    const admin = created.admin = createClient(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY, opts);
    await data(admin.auth.signInWithPassword({ email: adminEmail, password }));
    const room = await data(admin.from("kamar").insert({ kode: `L-${tag}`.toUpperCase(), nama: "Kunci test" }).select("id").single());
    created.room = room.id;
    const s1 = await newSantri(admin, room.id, "1");
    const s2 = await newSantri(admin, room.id, "2");
    const sessionA = await login();

    await t.test("santri kedua dalam sesi yang sama ditolak 403; grant-nya tidak tersisa", async () => {
      const first = await scan(sessionA, s1.kode);
      assert.equal(first.status, 200, first.body?.error);
      const second = await scan(sessionA, s2.kode);
      assert.equal(second.status, 403, second.body?.error);
      assert.equal(second.body.error, lockedMessage);
      assert.equal(second.body.grant, undefined, "grant tidak boleh dikembalikan saat sesi terkunci");
    });

    await t.test("grant santri kedua yang dikunci dihapus dan tidak bisa dipakai", async () => {
      const sessionId = JSON.parse(Buffer.from(sessionA.split(".")[1], "base64url")).session_id;
      const digest = (token) => createHash("sha256").update(token).digest("hex");
      const grant = `WG1-${randomBytes(32).toString("base64url")}`;
      const waliId = (await data(service.from("profiles").select("user_id").eq("email", email).single())).user_id;
      await data(service.rpc("wali_scan_code", { p_kode: s2.kode, p_grant_hash: digest(grant), p_ttl_seconds: 600 }));
      assert.deepEqual(await data(service.rpc("wali_bind_session", { p_wali_id: waliId, p_session_id: sessionId, p_grant_hash: digest(grant) })), { locked: true });
      const res = await fetch(`${worker}/api/wali/pakaian`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${sessionA}` }, body: JSON.stringify({ grant }) });
      assert.equal(res.status, 403);
    });

    await t.test("pindai ulang santri yang sama tetap boleh", async () => {
      assert.equal((await scan(sessionA, s1.kode)).status, 200);
      assert.equal((await scan(sessionA, s1.kode)).status, 200);
    });

    await t.test("login ulang = sesi baru yang boleh santri lain; sesi lama tetap terkunci", async () => {
      const sessionB = await login();
      assert.equal((await scan(sessionB, s2.kode)).status, 200);
      assert.equal((await scan(sessionB, s1.kode)).status, 403);
      assert.equal((await scan(sessionA, s2.kode)).status, 403);
    });

    await t.test("dua pindai paralel santri berbeda dalam satu sesi: tepat satu sukses", async () => {
      const sessionC = await login();
      const results = await Promise.all([scan(sessionC, s1.kode), scan(sessionC, s2.kode)]);
      assert.deepEqual(results.map((r) => r.status).sort(), [200, 403], String(results.map((r) => r.status)));
      assert.equal(results.find((r) => r.status === 403).body.error, lockedMessage);
    });

    await t.test("sesi tanpa session_id, atau session_id bukan UUID, ditolak 401", async () => {
      const vite = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, appType: "custom", logLevel: "silent" });
      try {
        const { sessionIdFromRequest } = await vite.ssrLoadModule("/worker/wali.ts");
        const b64 = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
        const requestWith = (claims) => new Request("http://127.0.0.1/api/wali/scan", { method: "POST", headers: { Authorization: `Bearer ${b64({ alg: "HS256" })}.${b64(claims)}.x` } });
        const unauthorized = { status: 401, message: "Sesi berakhir. Silakan masuk kembali." };
        for (const claims of [{ sub: randomUUID() }, { session_id: "bukan-uuid" }, { session_id: 42 }]) {
          assert.throws(() => sessionIdFromRequest(requestWith(claims)), unauthorized, JSON.stringify(claims));
        }
        assert.throws(() => sessionIdFromRequest(new Request("http://127.0.0.1/api/wali/scan", { method: "POST" })), unauthorized);
        const valid = randomUUID();
        assert.equal(sessionIdFromRequest(requestWith({ session_id: valid })), valid);
      } finally {
        await vite.close();
      }
    });
  } finally {
    if (created.students.length) await data(service.from("pakaian").delete().in("santri_id", created.students));
    if (created.students.length) await data(service.from("santri").delete().in("id", created.students));
    if (created.room) await data(created.admin.from("kamar").delete().eq("id", created.room));
    for (const id of created.users) await data(service.auth.admin.deleteUser(id));
  }
});
