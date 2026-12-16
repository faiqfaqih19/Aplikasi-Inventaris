import { authorize, checkDb, createServiceDb, fail, fieldUuid, HttpError, readBody, respond, type PhaseOneEnv } from "./phase-one";

import { formatCategoryLimitError } from "../src/lib/category-limit";

const qrPrefix = "WQ1-";
const grantPrefix = "WG1-";
const grantTtlSeconds = 600;
const body43 = "[A-Za-z0-9_-]{43}";
const qrPattern = new RegExp(`^${qrPrefix}${body43}$`);
// QR wali lama: kartu T-#### tanpa PIN, disetujui. Hanya 4 digit ASCII persis, tanpa spasi atau sufiks.
const legacyQrPattern = /^T-[0-9]{4}$/;
const grantPattern = new RegExp(`^${grantPrefix}${body43}$`);

// 256 bit acak, base64url (43 karakter). Hanya hash SHA-256 yang disimpan di DB.
export function newWaliToken(prefix: string): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return prefix + btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export async function hashWaliToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function onlyKeys(body: Record<string, unknown>, allowed: string[]) {
  if (Object.keys(body).some((key) => !allowed.includes(key))) throw new HttpError(400, "Terdapat kolom yang tidak dapat dikirim.");
}

// Hanya WQ1-* acak atau kartu lama T-#### persis. ID santri, URL, dan input manual ditolak.
export function parseScanBody(body: Record<string, unknown>): string {
  onlyKeys(body, ["qr"]);
  if (typeof body.qr !== "string" || !(qrPattern.test(body.qr) || legacyQrPattern.test(body.qr))) throw new HttpError(400, "QR tidak valid. Gunakan QR wali dari kartu lama atau QR baru dari admin.");
  return body.qr;
}

function optional(value: unknown, max: number, label: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new HttpError(400, `${label} harus berupa teks.`);
  const text = value.trim();
  if (text.length > max) throw new HttpError(400, `${label} maksimal ${max} karakter.`);
  return text || null;
}

function parseGrant(grant: unknown): string {
  if (typeof grant !== "string" || !grantPattern.test(grant)) throw new HttpError(400, "Pindai ulang QR santri untuk melanjutkan.");
  return grant;
}

export function parseListBody(body: Record<string, unknown>): string {
  onlyKeys(body, ["grant"]);
  return parseGrant(body.grant);
}

const itemKeys = ["request_id", "warna", "motif", "ciri_khusus"];

function parseItem(body: Record<string, unknown>) {
  return {
    request_id: fieldUuid(body.request_id),
    warna: optional(body.warna, 80, "Warna"),
    motif: optional(body.motif, 120, "Motif"),
    ciri_khusus: optional(body.ciri_khusus, 240, "Ciri khusus"),
  };
}

export function parseInputBody(body: Record<string, unknown>) {
  onlyKeys(body, ["grant", "kategori_id", ...itemKeys]);
  return { grant: parseGrant(body.grant), kategori_id: fieldUuid(body.kategori_id), ...parseItem(body) };
}

function parseBatchBody(body: Record<string, unknown>) {
  onlyKeys(body, ["grant", "kategori_id", "items"]);
  if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 30) {
    throw new HttpError(400, "Kirim 1 sampai 30 pakaian per permintaan.");
  }
  const items = body.items.map((item: unknown) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new HttpError(400, "Data pakaian tidak valid.");
    const fields = item as Record<string, unknown>;
    onlyKeys(fields, itemKeys);
    return parseItem(fields);
  });
  if (new Set(items.map(({ request_id }) => request_id)).size !== items.length) {
    throw new HttpError(400, "ID permintaan pakaian harus berbeda.");
  }
  return { grant: parseGrant(body.grant), kategori_id: fieldUuid(body.kategori_id), items };
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sessionLockedMessage = "Akun ini sudah terkunci untuk satu santri. Keluar lalu masuk lagi untuk memindai santri lain.";

// Klaim session_id dari JWT. Token sudah divalidasi authorize() (getUser), jadi cukup decode payload tanpa verifikasi ulang.
export function sessionIdFromRequest(request: Request): string {
  const unauthorized = new HttpError(401, "Sesi berakhir. Silakan masuk kembali.");
  const token = request.headers.get("Authorization")?.match(/^Bearer ([^\s,]+)$/i)?.[1];
  const payload = token?.split(".")[1];
  if (!payload) throw unauthorized;
  let sessionId: unknown;
  try {
    const base64 = payload.replaceAll("-", "+").replaceAll("_", "/").padEnd(Math.ceil(payload.length / 4) * 4, "=");
    sessionId = (JSON.parse(atob(base64)) as { session_id?: unknown }).session_id;
  } catch {
    throw unauthorized;
  }
  if (typeof sessionId !== "string" || !uuidPattern.test(sessionId)) throw unauthorized;
  return sessionId;
}

// Pesan P-series berasal dari fungsi SQL kita sendiri (kalimat Indonesia), bukan dari detail internal DB.
function dbError(error: { code?: string; message: string } | null): void {
  if (!error) return;
  switch (error.code) {
    case "P0002": throw new HttpError(404, error.message);
    case "28000":
    case "42501": throw new HttpError(403, error.message);
    case "PT409":
    case "P0001": throw new HttpError(409, formatCategoryLimitError(error.message));
    case "22023": throw new HttpError(400, error.message);
    case "23505": throw new HttpError(409, "Permintaan sedang diproses. Coba lagi.");
  }
  console.error("Inventaris wali request failed", { code: error.code });
  throw new HttpError(503, "Layanan data belum dapat digunakan. Silakan coba lagi.");
}

// Jendela tetap di Postgres: dipakai bersama semua isolate Worker. Gagal-tertutup bila DB bermasalah.
async function limit(db: ReturnType<typeof createServiceDb>, key: string, max: number) {
  const { data, error } = await db.rpc("wali_take_rate_slot", { p_key: key, p_limit: max, p_window_seconds: 60 });
  if (error) {
    console.error("Inventaris wali rate limit failed", { code: error.code });
    throw new HttpError(503, "Layanan belum dapat digunakan. Silakan coba lagi.");
  }
  if (data !== true) throw new HttpError(429, "Terlalu banyak percobaan. Tunggu sebentar lalu coba lagi.");
}

// Satu akun wali dipakai bersama oleh seluruh keluarga, jadi jatah dihitung per SESI login (tiap keluarga punya sesi
// sendiri) agar satu keluarga tidak menghabiskan jatah keluarga lain. Batas pengaman bersama (kind:all) tetap ada
// untuk melindungi database bila sesi dibuat berulang-ulang. Cek per sesi lebih dulu supaya penolakan
// per sesi tidak ikut menghabiskan jatah bersama.
export async function limitFamily(db: ReturnType<typeof createServiceDb>, kind: string, sessionId: string, perSession: number, shared: number) {
  await limit(db, `${kind}:${sessionId}`, perSession);
  await limit(db, `${kind}:all`, shared);
}

export async function phaseWali(request: Request, pathname: string, env: PhaseOneEnv): Promise<Response | null> {
  if (pathname !== "/api/wali/scan" && pathname !== "/api/wali/input" && pathname !== "/api/wali/pakaian" && pathname !== "/api/admin/wali-qr") return null;
  try {
    const { profile } = await authorize(request, env);
    if (pathname === "/api/admin/wali-qr") {
      if (profile.role !== "admin") throw new HttpError(403, "Tindakan ini hanya tersedia untuk admin.");
      if (request.method !== "POST" && request.method !== "DELETE") return fail(405, "Metode tidak tersedia.");
      const body = await readBody(request);
      onlyKeys(body, ["santri_id"]);
      const santriId = fieldUuid(body.santri_id);
      const db = createServiceDb(env);
      if (request.method === "DELETE") {
        dbError((await db.rpc("wali_revoke_qr", { p_actor_id: profile.user_id, p_santri_id: santriId })).error);
        return respond(null);
      }
      const qr = newWaliToken(qrPrefix);
      dbError((await db.rpc("wali_issue_qr", { p_actor_id: profile.user_id, p_santri_id: santriId, p_token_hash: await hashWaliToken(qr) })).error);
      return respond({ qr }, 201);
    }

    if (request.method !== "POST") return fail(405, "Metode tidak tersedia.");
    if (profile.role !== "wali") throw new HttpError(403, "Menu ini tidak tersedia untuk peran Anda.");
    const db = createServiceDb(env);
    const body = await readBody(request);

    if (pathname === "/api/wali/scan") {
      const qr = parseScanBody(body);
      const sessionId = sessionIdFromRequest(request);
      await limitFamily(db, "scan", sessionId, 20, 600);
      const grant = newWaliToken(grantPrefix);
      const grantHash = await hashWaliToken(grant);
      const legacy = legacyQrPattern.test(qr);
      const { data, error } = await db.rpc(legacy ? "wali_scan_code" : "wali_scan", {
        ...(legacy ? { p_kode: qr } : { p_token_hash: await hashWaliToken(qr) }),
        p_grant_hash: grantHash,
        p_ttl_seconds: grantTtlSeconds,
      });
      dbError(error);
      // Sesi hanya boleh terikat ke satu santri. Grant tidak dikembalikan bila bind gagal atau sesi terkunci.
      const bind = await db.rpc("wali_bind_session", { p_wali_id: profile.user_id, p_session_id: sessionId, p_grant_hash: grantHash });
      dbError(bind.error);
      if ((bind.data as { locked?: boolean } | null)?.locked) throw new HttpError(403, sessionLockedMessage);
      return respond({ ...(data as object), grant, expires_in: grantTtlSeconds });
    }

    if (pathname === "/api/wali/pakaian") {
      const grant = parseListBody(body);
      await limitFamily(db, "list", sessionIdFromRequest(request), 60, 1500);
      const { data, error } = await db.rpc("wali_list_pakaian", {
        p_wali_id: profile.user_id,
        p_grant_hash: await hashWaliToken(grant),
      });
      dbError(error);
      return respond(data);
    }

    const input = Object.hasOwn(body, "items") ? parseBatchBody(body) : parseInputBody(body);
    await limitFamily(db, "input", sessionIdFromRequest(request), 60, 600);
    const args = {
      p_wali_id: profile.user_id,
      p_grant_hash: await hashWaliToken(input.grant),
      p_kategori_id: input.kategori_id,
    };
    const { data, error } = "items" in input
      ? await db.rpc("wali_submit_pakaian_batch", { ...args, p_items: input.items })
      : await db.rpc("wali_submit_pakaian", {
        ...args,
        p_request_id: input.request_id,
        p_warna: input.warna,
        p_motif: input.motif,
        p_ciri: input.ciri_khusus,
      });
    dbError(error);
    const result = data as { replayed: boolean; count?: number };
    return respond("items" in input ? { count: result.count } : result, result.replayed ? 200 : 201);
  } catch (error) {
    if (error instanceof HttpError) {
      return error.status === 429 ? Response.json({ error: error.message }, { status: 429, headers: { "Cache-Control": "no-store", "Retry-After": "60" } }) : fail(error.status, error.message);
    }
    console.error("Inventaris wali request failed", { type: error instanceof Error ? error.name : "unknown" });
    return fail(500, "Permintaan belum dapat diproses. Silakan coba lagi.");
  }
}