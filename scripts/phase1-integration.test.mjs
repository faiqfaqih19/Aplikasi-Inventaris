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

const users = [
  { email: "admin@inventaris.test", role: "admin" },
  { email: "koordinator@inventaris.test", role: "koordinator" },
  { email: "musyrifah01@inventaris.test", role: "musyrifah" },
  { email: "musyrifah02@inventaris.test", role: "musyrifah" },
  { email: "musyrifah03@inventaris.test", role: "musyrifah" },
];
const tokens = new Map();
const clients = new Map();

test("Phase 1 authorization, scoped reads, and ordinary demo workflows", async (t) => {
  const anonymous = await request("GET", "/api/session");
  assert.equal(anonymous.status, 401, "private API rejects requests without a bearer token");

  for (const user of users) {
    const authClient = createClient(supabaseUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await authClient.auth.signInWithPassword({ email: user.email, password: fixtures.password });
    assert.ifError(error);
    assert.ok(data.session, `login succeeds for ${user.email}`);
    tokens.set(user.email, data.session.access_token);
    clients.set(user.email, createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${data.session.access_token}` } },
    }));
    const session = await request("GET", "/api/session", user.email);
    assert.equal(session.status, 200);
    assert.equal(session.body.data.role, user.role);
    assert.equal(session.body.data.aktif, true);
  }

  await t.test("logout revokes the API session", async () => {
    const disposable = createClient(supabaseUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const signedIn = await disposable.auth.signInWithPassword({ email: "koordinator@inventaris.test", password: fixtures.password });
    assert.ifError(signedIn.error);
    const revokedToken = signedIn.data.session.access_token;
    const signedOut = await disposable.auth.signOut({ scope: "local" });
    assert.ifError(signedOut.error);
    const afterLogout = await requestWithToken("GET", "/api/session", revokedToken);
    assert.ok([401, 403].includes(afterLogout.status), "revoked session is denied even while the access token has not expired");
  });

  const adminRoster = await request("GET", "/api/santri", "admin@inventaris.test");
  assert.equal(adminRoster.status, 200);
  const santri = listData(adminRoster.body.data);
  assert.ok(santri.length >= 12, "admin sees imported demo roster");
  const roomByCode = new Map((await listRoute("/api/kamar", "admin@inventaris.test")).map((room) => [room.kode, room]));
  const demoRows = santri.filter((row) => /^UJI-\d{3}$/.test(row.kode));
  assert.equal(demoRows.length, 12, "demo CSV rows are present once");
  const idByRoomCode = new Map();
  for (const room of roomByCode.values()) idByRoomCode.set(room.id, room.kode);
  const demoIdsByRoom = new Map([["K01", []], ["K02", []], ["K03", []]]);
  for (const row of demoRows) demoIdsByRoom.get(idByRoomCode.get(row.kamar_id))?.push(row.id);
  assert.deepEqual([...demoIdsByRoom].map(([code, ids]) => [code, ids.length]), [["K01", 4], ["K02", 4], ["K03", 4]]);

  await t.test("admin master data and import are idempotent", async () => {
    const categories = await listRoute("/api/kategori", "admin@inventaris.test");
    for (const name of ["seragam sekolah", "olahraga", "harian", "tidur", "ibadah", "kerudung/jilbab", "jaket/sweater", "lainnya"]) {
      assert.ok(categories.some((c) => c.nama.toLowerCase() === name), `category exists: ${name}`);
    }
    const repeatedImport = await request("POST", "/api/santri/import", "admin@inventaris.test", { csv: await readFile(path.join(root, "samples", "santri.csv"), "utf8") });
    assert.equal(repeatedImport.status, 200);
    assert.equal(repeatedImport.body.data.inserted, 0);
    assert.equal(repeatedImport.body.data.skipped, 12);
  });

  await t.test("mixed CSV repeat reports duplicate, wrong-room, and malformed rows", async () => {
    const csv = [
      "kode,nama,kelas,kamar",
      "UJI-001,Duplikat Integrasi,X,Kamar 01",
      "INT-BAD-ROOM,Santri Kamar Tidak Ada,X,Kamar 99",
      "INT-MALFORMED,Santri Tidak Valid,X,Kamar 01,Kolom Tambahan",
    ].join("\n");
    const result = await request("POST", "/api/santri/import", "admin@inventaris.test", { csv });
    assert.equal(result.status, 200);
    assert.equal(result.body.data.inserted, 0);
    assert.equal(result.body.data.skipped, 3);
    assert.deepEqual(result.body.data.errors.map((error) => error.line).sort(), [2, 3, 4]);
  });

  await t.test("admin can edit and restore a category through the normal API", async () => {
    const existing = (await listRoute("/api/kategori", "admin@inventaris.test")).find((category) => category.nama === "lainnya");
    assert.ok(existing?.id);
    const original = existing.aktif;
    try {
      const disabled = await request("PATCH", `/api/kategori/${existing.id}`, "admin@inventaris.test", { aktif: false });
      assert.equal(disabled.status, 200);
      assert.equal(disabled.body.data.aktif, false);
    } finally {
      const restored = await request("PATCH", `/api/kategori/${existing.id}`, "admin@inventaris.test", { aktif: original });
      assert.equal(restored.status, 200);
      assert.equal(restored.body.data.aktif, original);
    }
  });

  await t.test("moving a santri updates the room, writes an audit entry, and stays visible to every musyrifah", async () => {
    const admin = "admin@inventaris.test";
    const student = demoRows.find((row) => row.kode === "UJI-001");
    assert.ok(student);
    const secondRoom = roomByCode.get("K02");
    assert.ok(secondRoom);
    const route = `/api/santri/${student.id}`;
    try {
      const moved = await request("PATCH", route, admin, { kamar_id: secondRoom.id });
      assert.equal(moved.status, 200);
      assert.equal(moved.body.data.kamar_id, secondRoom.id);
      assert.equal((await request("GET", route, "musyrifah01@inventaris.test")).status, 200, "musyrifah sees santri in any room");
      assert.equal((await request("GET", route, "musyrifah02@inventaris.test")).status, 200);

      const { data, error } = await clients.get(admin).from("audit_log")
        .select("aksi,ringkasan")
        .eq("entity_type", "santri").eq("entity_id", student.id)
        .order("id", { ascending: false }).limit(1).single();
      assert.ifError(error);
      assert.equal(data.aksi, "update");
      assert.equal(data.ringkasan.before.kamar_id, student.kamar_id);
      assert.equal(data.ringkasan.after.kamar_id, secondRoom.id);
    } finally {
      const restored = await request("PATCH", route, admin, { kamar_id: student.kamar_id });
      assert.equal(restored.status, 200);
      assert.equal(restored.body.data.kamar_id, student.kamar_id);
    }
  });

  await t.test("coordinator reads the roster across rooms without changing admin masters", async () => {
    const roster = await request("GET", "/api/santri", "koordinator@inventaris.test");
    assert.equal(roster.status, 200);
    const adminRoster = await request("GET", "/api/santri", "admin@inventaris.test");
    assert.deepEqual(roster.body.data, adminRoster.body.data);
    // Reuse an existing unique category so a broken authorization check cannot leave test data behind.
    const write = await request("POST", "/api/kategori", "koordinator@inventaris.test", { nama: "seragam sekolah", aktif: true });
    assert.equal(write.status, 403);
  });

  await t.test("musyrifah roster and direct relational reads cover every room", async () => {
    const staffAccounts = ["musyrifah01@inventaris.test", "musyrifah02@inventaris.test", "musyrifah03@inventaris.test"];
    const adminRows = await listRoute("/api/santri", "admin@inventaris.test");
    const adminRoomCodes = [...roomByCode.keys()].sort();
    const allDemoIds = demoRows.map((r) => r.id).sort();
    for (const email of staffAccounts) {
      const own = await listRoute("/api/santri", email);
      assert.equal(own.length, adminRows.length, "musyrifah sees as many santri as admin");
      assert.deepEqual(own.map((r) => r.id).sort(), adminRows.map((r) => r.id).sort());
      assert.deepEqual(own.filter((r) => /^UJI-\d{3}$/.test(r.kode)).map((r) => r.id).sort(), allDemoIds);
      for (const row of demoRows) {
        const detail = await request("GET", `/api/santri/${row.id}`, email);
        assert.equal(detail.status, 200, "detail in any room is readable");
      }
      const { data, error } = await clients.get(email).from("santri").select("id,kode,kamar_id").like("kode", "UJI-%");
      assert.ok(!error, `authenticated RLS query succeeds: ${error?.message ?? ""}`);
      assert.deepEqual(data.map((row) => row.id).sort(), allDemoIds, "direct authenticated Supabase query covers every room");
      const rooms = await listRoute("/api/kamar", email);
      assert.deepEqual(rooms.map((room) => room.kode).sort(), adminRoomCodes, "room list contains every room");
      const directRooms = await clients.get(email).from("kamar").select("id,kode");
      assert.ok(!directRooms.error);
      assert.deepEqual(directRooms.data.map((room) => room.kode).sort(), adminRoomCodes, "direct room query covers every room");
    }
    const anonClient = createClient(supabaseUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const anon = await anonClient.from("santri").select("id,kode").limit(1);
    assert.ok(anon.error || anon.data.length === 0, "anonymous domain query returns no santri data");
  });

  await t.test("assignment management does not change musyrifah access, and inactive profile is enforced and restored", async () => {
    // This test uses a demo assignment and always restores it in finally. Assignments are admin data only; they no longer gate musyrifah access.
    const adminEmail = "admin@inventaris.test";
    const staff = await listRoute("/api/staff", adminEmail);
    const rooms = await listRoute("/api/kamar", adminEmail);
    const assignments = await listRoute("/api/penugasan", adminEmail);
    const person = staff.find((item) => item.email === "musyrifah01@inventaris.test");
    const room = rooms.find((item) => item.kode === "K01");
    assert.ok(person?.user_id && room?.id);
    assert.ok(assignments.some((a) => a.user_id === person.user_id && a.kamar_id === room.id));
    const removal = await request("DELETE", `/api/penugasan/${person.user_id}/${room.id}`, adminEmail);
    assert.equal(removal.status, 200);
    assert.equal(removal.body.data, null);
    try {
      const stillAllowed = await listRoute("/api/santri", "musyrifah01@inventaris.test");
      assert.equal(stillAllowed.filter((r) => /^UJI-\d{3}$/.test(r.kode)).length, demoRows.length, "access remains after assignment removal");
    } finally {
      await request("POST", "/api/penugasan", adminEmail, { user_id: person.user_id, kamar_id: room.id });
    }

    const adminClient = clients.get(adminEmail);
    const profile = await adminClient.from("profiles").select("aktif").eq("user_id", person.user_id).single();
    assert.ifError(profile.error);
    const deactivated = await adminClient.from("profiles").update({ aktif: false }).eq("user_id", person.user_id);
    assert.ifError(deactivated.error);
    try {
      const blocked = await request("GET", "/api/santri", "musyrifah01@inventaris.test");
      assert.equal(blocked.status, 403);
      const { data, error } = await clients.get("musyrifah01@inventaris.test").from("santri").select("id").limit(1);
      assert.ok(error || data.length === 0, "inactive staff gets no direct domain rows");
    } finally {
      const restored = await adminClient.from("profiles").update({ aktif: profile.data.aktif }).eq("user_id", person.user_id);
      assert.ifError(restored.error);
    }
  });
});

async function listRoute(route, email) {
  const result = await request("GET", route, email);
  assert.equal(result.status, 200, `${route} for ${email}: ${result.body.error ?? ""}`);
  return listData(result.body.data);
}
async function request(method, route, email, body) {
  return requestWithToken(method, route, email ? tokens.get(email) : undefined, body);
}
async function requestWithToken(method, route, token, body) {
  const response = await fetch(new URL(route, workerUrl), {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: response.status, body: await response.json().catch(() => ({})) };
}
function listData(value) {
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.items)) return value.items;
  if (Array.isArray(value?.rows)) return value.rows;
  assert.fail("Expected a list in API response data.");
}
async function readEnv(file) {
  const contents = await readFile(file, "utf8");
  return Object.fromEntries(contents.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith("#") && line.includes("="))
    .map((line) => { const i = line.indexOf("="); return [line.slice(0, i).trim(), line.slice(i + 1).trim().replace(/^(["'])(.*)\1$/, "$2")]; }));
}
