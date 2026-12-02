#!/usr/bin/env node
import { createClient } from "@supabase/supabase-js";
import { randomBytes } from "node:crypto";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const env = await readEnv(path.join(root, ".dev.vars"));
const supabaseUrl = env.SUPABASE_URL;
const publishableKey = env.SUPABASE_PUBLISHABLE_KEY;
const secretKey = env.SUPABASE_SECRET_KEY;
const workerUrl = process.env.INVENTARIS_WORKER_URL ?? "http://127.0.0.1:5173";
const credentialPath = path.join(root, ".local", "demo-credentials.json");
const localHosts = new Set(["127.0.0.1", "localhost", "::1"]);

if (!supabaseUrl || !publishableKey || !secretKey) {
  throw new Error("Isi SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, dan SUPABASE_SECRET_KEY di .dev.vars.");
}
const parsedSupabaseUrl = new URL(supabaseUrl);
const parsedWorkerUrl = new URL(workerUrl);
if (!localHosts.has(parsedSupabaseUrl.hostname) || !localHosts.has(parsedWorkerUrl.hostname)) {
  throw new Error("Bootstrap hanya diizinkan untuk URL Supabase dan Worker lokal (localhost/127.0.0.1/::1).");
}
if (!/^https?:$/.test(parsedSupabaseUrl.protocol) || !/^https?:$/.test(parsedWorkerUrl.protocol)) {
  throw new Error("URL lokal harus memakai HTTP atau HTTPS.");
}

const admin = createClient(supabaseUrl, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
const publicClient = createClient(supabaseUrl, publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
const roles = [
  { nama: "Admin Demo", email: "admin@inventaris.test", role: "admin" },
  { nama: "Koordinator Demo", email: "koordinator@inventaris.test", role: "koordinator" },
  { nama: "Musyrifah Demo 01", email: "musyrifah01@inventaris.test", role: "musyrifah" },
  { nama: "Musyrifah Demo 02", email: "musyrifah02@inventaris.test", role: "musyrifah" },
  { nama: "Musyrifah Demo 03", email: "musyrifah03@inventaris.test", role: "musyrifah" },
];
const categories = ["seragam sekolah", "olahraga", "harian", "tidur", "ibadah", "kerudung/jilbab", "jaket/sweater", "lainnya"];
const rooms = [
  { kode: "K01", nama: "Kamar 01" },
  { kode: "K02", nama: "Kamar 02" },
  { kode: "K03", nama: "Kamar 03" },
];

const credentials = await loadCredentials();
const password = credentials.password ?? randomBytes(28).toString("base64url");
await saveCredentials({ password, emails: roles.map(({ email }) => email), note: "Fictional local-only demo accounts. View locally with: cat .local/demo-credentials.json" });

await ensureDemoUsers();
const adminSession = await login(roles[0].email);
await ensureCategories(adminSession);
await ensureRooms(adminSession);
await importSampleCsv(adminSession);
await ensureAssignments(adminSession);
console.log("Demo fixtures are ready at the local Worker.");
console.log(`Accounts: ${roles.map(({ email }) => email).join(", ")}`);
console.log("The shared password is stored in .local/demo-credentials.json (gitignored, mode 600).");

async function ensureDemoUsers() {
  const existingUsers = await listAllUsers();
  for (const person of roles) {
    const found = existingUsers.find((user) => user.email?.toLowerCase() === person.email);
    if (found) {
      if (found.app_metadata?.inventory_demo !== true) {
        throw new Error(`Refusing to modify existing non-demo account ${person.email}.`);
      }
      const { error } = await admin.auth.admin.updateUserById(found.id, {
        password,
        app_metadata: { ...found.app_metadata, inventory_profile: { nama: person.nama, role: person.role } },
      });
      if (error) throw new Error(`Could not repair demo account ${person.email}: ${error.message}`);
      continue;
    }
    const { error } = await admin.auth.admin.createUser({
      email: person.email,
      password,
      email_confirm: true,
      app_metadata: { inventory_demo: true, inventory_profile: { nama: person.nama, role: person.role } },
    });
    if (error) throw new Error(`Could not create demo account ${person.email}: ${error.message}`);
  }
}

async function ensureCategories(session) {
  const current = asArray(await api(session, "GET", "/api/kategori"));
  const present = new Set(current.map((item) => normalize(item.nama)));
  for (const nama of categories) {
    if (present.has(normalize(nama))) continue;
    await api(session, "POST", "/api/kategori", { nama, aktif: true });
  }
}

async function ensureRooms(session) {
  const current = asArray(await api(session, "GET", "/api/kamar"));
  for (const room of rooms) {
    const existing = current.find((item) => item.kode === room.kode);
    if (existing) {
      if (existing.nama !== room.nama) throw new Error(`Kamar demo ${room.kode} sudah ada dengan nama berbeda; tidak diubah.`);
      continue;
    }
    await api(session, "POST", "/api/kamar", room);
  }
}

async function importSampleCsv(session) {
  const csv = await readFile(path.join(root, "samples", "santri.csv"), "utf8");
  await api(session, "POST", "/api/santri/import", { csv });
}

async function ensureAssignments(session) {
  const staff = asArray(await api(session, "GET", "/api/staff"));
  const assignmentList = asArray(await api(session, "GET", "/api/penugasan"));
  const roomList = asArray(await api(session, "GET", "/api/kamar"));
  for (let i = 0; i < 3; i++) {
    const user = staff.find((item) => item.email?.toLowerCase() === roles[i + 2].email);
    const room = roomList.find((item) => item.kode === rooms[i].kode);
    if (!user?.user_id || !room?.id) throw new Error(`Profil/kamar demo belum ditemukan untuk ${roles[i + 2].email}.`);
    if (assignmentList.some((item) => item.user_id === user.user_id && item.kamar_id === room.id)) continue;
    await api(session, "POST", "/api/penugasan", { user_id: user.user_id, kamar_id: room.id });
  }
}

async function login(email) {
  const { data, error } = await publicClient.auth.signInWithPassword({ email, password });
  if (error || !data.session) throw new Error(`Login demo admin gagal: ${error?.message ?? "session tidak tersedia"}`);
  return data.session.access_token;
}

async function api(token, method, route, body) {
  const response = await fetch(new URL(route, workerUrl), {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || typeof payload.error === "string") throw new Error(`${method} ${route} gagal (${response.status}): ${payload.error ?? "respons bukan JSON yang diharapkan"}`);
  if (!("data" in payload)) throw new Error(`${method} ${route}: kontrak respons harus berbentuk {data: ...}.`);
  return payload.data;
}

async function listAllUsers() {
  const all = [];
  for (let page = 1; ; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw new Error(`Tidak dapat memeriksa akun lokal: ${error.message}`);
    all.push(...data.users);
    if (data.users.length < 1000) return all;
  }
}

async function loadCredentials() {
  try {
    return JSON.parse(await readFile(credentialPath, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return {};
  }
}
async function saveCredentials(value) {
  await mkdir(path.dirname(credentialPath), { recursive: true, mode: 0o700 });
  await writeFile(credentialPath, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  await chmod(credentialPath, 0o600);
}
async function readEnv(file) {
  const contents = await readFile(file, "utf8");
  return Object.fromEntries(contents.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith("#") && line.includes("="))
    .map((line) => { const index = line.indexOf("="); return [line.slice(0, index).trim(), line.slice(index + 1).trim().replace(/^(["'])(.*)\1$/, "$2")]; }));
}
function asArray(value) {
  if (Array.isArray(value)) return value;
  if (value && Array.isArray(value.items)) return value.items;
  if (value && Array.isArray(value.rows)) return value.rows;
  throw new Error("API mengembalikan data yang bukan daftar; tidak ada fixture lanjutan yang ditulis.");
}
function normalize(value) { return String(value ?? "").trim().toLocaleLowerCase("id"); }
