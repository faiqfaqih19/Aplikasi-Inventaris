import { createClient, type PostgrestError, type SupabaseClient } from "@supabase/supabase-js";
import { readStudentCsv, type ImportIssue } from "./csv";

export interface R2ObjectLike {
  size: number;
  body: ReadableStream<Uint8Array>;
}

import type { AiRunner, ImageTransformer } from "./warna-ai";

export interface R2BucketLike {
  put(
    key: string,
    value: ArrayBuffer | ArrayBufferView | ReadableStream<Uint8Array> | string | null,
    options?: { httpMetadata?: { contentType?: string } },
  ): Promise<unknown>;
  head(key: string): Promise<{ size: number } | null>;
  get(key: string): Promise<R2ObjectLike | null>;
  delete(key: string | string[]): Promise<void>;
}

export type PhaseOneEnv = {
  SUPABASE_URL?: string;
  SUPABASE_PUBLISHABLE_KEY?: string;
  SUPABASE_SECRET_KEY?: string;
  PHOTOS?: R2BucketLike;
  DRIVE_SYNC?: { send(message: unknown): Promise<void> };
  GOOGLE_DRIVE_CLIENT_ID?: string;
  GOOGLE_DRIVE_CLIENT_SECRET?: string;
  GOOGLE_DRIVE_REFRESH_TOKEN?: string;
  GOOGLE_DRIVE_ROOT_FOLDER_ID?: string;
  WARNA_AI?: { send(message: unknown): Promise<void> };
  AI?: AiRunner;
  IMAGES?: ImageTransformer;
};

type Role = "admin" | "koordinator" | "musyrifah" | "wali";
export type Profile = { user_id: string; nama: string; email: string; role: Role; aktif: boolean };
type Payload = Record<string, unknown>;
type FieldRule = (value: unknown) => unknown;
type Rules = Record<string, FieldRule>;

const roles = ["admin", "koordinator", "musyrifah", "wali"] as const;
const staffColumns = "user_id,nama,email,role,aktif";
const pageSize = 500;
const maxRequestBytes = 1_048_576;

export class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export const jsonHeaders = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
};

const clientOptions = {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
};

export const respond = (data: unknown, status = 200) => Response.json({ data }, { status, headers: jsonHeaders });
export const fail = (status: number, error: string) => Response.json({ error }, { status, headers: jsonHeaders });

export const fieldText = (max: number) => (value: unknown) => {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max || value.includes("\0")) {
    throw new HttpError(400, `Wajib diisi, maksimal ${max} karakter.`);
  }
  return value.trim();
};

const fieldCode = (max: number): FieldRule => (value) => {
  const code = fieldText(max)(value).toUpperCase();
  return fieldText(max)(code);
};
const fieldBoolean: FieldRule = (value) => {
  if (typeof value !== "boolean") throw new HttpError(400, "Harus berupa status aktif atau nonaktif.");
  return value;
};
export const fieldUuid = (value: unknown) => {
  if (typeof value !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)) {
    throw new HttpError(400, "ID tidak valid.");
  }
  return value.toLowerCase();
};
const fieldRole = (value: unknown) => {
  if (typeof value !== "string" || !roles.some((role) => role === value)) {
    throw new HttpError(400, "Pilih peran yang valid.");
  }
  return value as Role;
};
const fieldPassword = (value: unknown) => {
  if (typeof value !== "string" || value.length < 8 || new TextEncoder().encode(value).byteLength > 72 || value.includes("\0")) {
    throw new HttpError(400, "Gunakan minimal 8 karakter dan maksimal 72 byte untuk kata sandi.");
  }
  return value;
};
const fieldEmail = (value: unknown) => {
  const email = fieldText(254)(value).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, "Alamat email tidak valid.");
  return email;
};

const roomRules = { kode: fieldCode(40), nama: fieldText(120) };
const studentRules = { kode: fieldCode(80), nama: fieldText(160), kelas: fieldText(80), kamar_id: fieldUuid };
const categoryRules = { nama: fieldText(120), aktif: fieldBoolean };
const profileRules = { nama: fieldText(120), role: fieldRole, aktif: fieldBoolean };

type Resource = {
  table: string;
  columns: string;
  sorting: string;
  id: string;
  rules: Rules;
  createRequired: string[];
};

function resource(table: string, columns: string, sorting: string, rules: Rules, required = Object.keys(rules)): Resource {
  return { table, columns, sorting, id: "id", rules, createRequired: required };
}

const resources = {
  kamar: resource("kamar", "id,kode,nama", "kode", roomRules),
  santri: resource("santri", "id,kode,nama,kelas,kamar_id,status_pendataan", "kode", studentRules),
  kategori: resource("kategori_pakaian", "id,nama,aktif,batas_jumlah", "nama", categoryRules, ["nama"]),
} satisfies Record<string, Resource>;

function useFields(body: Payload, rules: Rules, required: readonly string[] = []): Payload {
  for (const key of required) {
    if (!Object.hasOwn(body, key)) throw new HttpError(400, `${key} wajib diisi.`);
  }

  const values: Payload = {};
  for (const [key, value] of Object.entries(body)) {
    if (!Object.hasOwn(rules, key)) throw new HttpError(400, "Terdapat kolom yang tidak dapat diubah.");
    try {
      values[key] = rules[key](value);
    } catch (error) {
      if (error instanceof HttpError) throw new HttpError(error.status, `${key}: ${error.message}`);
      throw error;
    }
  }
  if (!Object.keys(values).length) throw new HttpError(400, "Isi setidaknya satu kolom.");
  return values;
}

export async function readBody(request: Request): Promise<Payload> {
  if (request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !== "application/json") {
    throw new HttpError(415, "Gunakan isi permintaan JSON.");
  }
  if (!request.body) throw new HttpError(400, "Isi permintaan belum tersedia.");

  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxRequestBytes) {
        await reader.cancel();
        throw new HttpError(413, "Isi permintaan melebihi 1 MiB.");
      }
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }

  try {
    const body: unknown = JSON.parse(text + decoder.decode());
    if (body && typeof body === "object" && !Array.isArray(body)) return body as Payload;
  } catch {
    throw new HttpError(400, "JSON tidak valid.");
  }
  throw new HttpError(400, "Isi permintaan harus berupa objek JSON.");
}

export function checkDb(error: PostgrestError | null): void {
  if (!error) return;

  switch (error.code) {
    case "PGRST301":
    case "PGRST303":
      throw new HttpError(401, "Sesi berakhir. Silakan masuk kembali.");
    case "42501":
      throw new HttpError(403, "Anda tidak memiliki akses untuk tindakan ini.");
    case "23505":
      throw new HttpError(409, "Data dengan kode, nama, atau penugasan yang sama sudah ada.");
    case "23503":
      throw new HttpError(409, "Data terkait tidak ditemukan atau sedang digunakan.");
    case "PT409":
      throw new HttpError(409, error.message);
    case "P0001":
      throw new HttpError(409, "Perubahan tidak dapat dilakukan karena aturan data terkait.");
    case "22001":
    case "22023":
    case "22P02":
      throw new HttpError(400, "Nilai pada formulir tidak valid.");
    case "23514":
      if (error.message === "Cannot deactivate or demote the last active admin") {
        throw new HttpError(409, "Sisakan setidaknya satu admin aktif.");
      }
      throw new HttpError(400, "Isi formulir tidak memenuhi aturan data.");
    case "23502":
      throw new HttpError(400, "Isi formulir tidak memenuhi aturan data.");
    default:
      console.error("Inventaris database request failed", { code: error.code });
      throw new HttpError(503, "Layanan data belum dapat digunakan. Silakan coba lagi.");
  }
}

function requireAdmin(profile: Profile) {
  if (profile.role !== "admin") throw new HttpError(403, "Tindakan ini hanya tersedia untuk admin.");
}

export function canUseRoute(role: Role, method: string, path: string): boolean {
  if (role === "admin") return true;
  if (path === "/api/session" && method === "GET") return true;
  if (role === "wali") return method === "POST" && (path === "/api/wali/scan" || path === "/api/wali/input" || path === "/api/wali/pakaian" || path === "/api/wali/pakaian/ubah" || path === "/api/wali/pakaian/hapus");
  const verify = /^\/api\/santri\/[^/]+\/verify$/.test(path);
  if (role === "koordinator") {
    if (method === "POST") return verify;
    return method === "GET" && (
      /^\/api\/(dashboard|verifikasi|export\/csv|database\/(overview|export))$/.test(path) ||
      /^\/api\/(santri|kamar|kategori|pakaian)(?:\/[^/]+)?$/.test(path) ||
      /^\/api\/(foto\/[^/]+\/file|database\/santri\/[^/]+\/detail)$/.test(path)
    );
  }
  return role === "musyrifah" && !verify && !path.startsWith("/api/admin/") && !path.startsWith("/api/wali/");
}

export async function authorize(request: Request, env: PhaseOneEnv) {
  const token = request.headers.get("Authorization")?.match(/^Bearer ([^\s,]+)$/i)?.[1];
  if (!token) throw new HttpError(401, "Silakan masuk untuk melanjutkan.");
  if (!env.SUPABASE_URL || !env.SUPABASE_PUBLISHABLE_KEY) {
    throw new HttpError(503, "Konfigurasi layanan belum tersedia.");
  }
  const db = createClient(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY, {
    ...clientOptions,
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const user = await db.auth.getUser(token);
  if (user.error || !user.data.user) {
    if (user.error?.status === 429) throw new HttpError(429, "Layanan login sedang membatasi permintaan. Tunggu beberapa saat lalu coba lagi.");
    if (user.error?.status && user.error.status >= 500) throw new HttpError(503, "Layanan login belum tersedia.");
    throw new HttpError(401, "Sesi berakhir. Silakan masuk kembali.");
  }
  const { data, error } = await db.from("profiles").select(staffColumns).eq("user_id", user.data.user.id).maybeSingle();
  checkDb(error);
  const profile = data as Profile | null;
  if (!profile?.aktif) throw new HttpError(403, "Akun tidak aktif atau sesi sudah dicabut. Hubungi admin jika perlu.");
  if (!canUseRoute(profile.role, request.method, new URL(request.url).pathname)) throw new HttpError(403, "Menu ini tidak tersedia untuk peran Anda.");
  return { db, profile };
}

export function createServiceDb(env: PhaseOneEnv): SupabaseClient {
  if (!env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY) {
    throw new HttpError(503, "Layanan database admin belum dikonfigurasi.");
  }
  return createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, clientOptions);
}

function serviceClient(env: PhaseOneEnv) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY) {
    throw new HttpError(503, "Pengelolaan akun belum dikonfigurasi.");
  }
  return createServiceDb(env);
}

async function list(db: SupabaseClient, table: string, columns: string, sorting: string[]) {
  const rows: unknown[] = [];
  for (let offset = 0; ; offset += pageSize) {
    let query = db.from(table).select(columns);
    if (table === "profiles") query = query.is("deleted_at", null);
    for (const key of sorting) query = query.order(key);
    const { data, error } = await query.range(offset, offset + pageSize - 1);
    checkDb(error);
    if (!data?.length) return rows;
    rows.push(...data);
    if (data.length < pageSize) return rows;
  }
}

async function deleteStudent(env: PhaseOneEnv, db: SupabaseClient, santriId: string) {
  const found = await db.from("santri").select("id").eq("id", santriId).maybeSingle();
  checkDb(found.error);
  if (!found.data) return fail(404, "Data tidak ditemukan.");

  const service = createServiceDb(env);
  const items = await service.from("pakaian").select("id,foto_pakaian(id,r2_key)").eq("santri_id", santriId);
  checkDb(items.error);
  const clothingIds: string[] = [];
  const photoIds: string[] = [];
  const r2Keys: string[] = [];
  for (const item of (items.data ?? []) as { id: string; foto_pakaian: { id: string; r2_key: string }[] | null }[]) {
    clothingIds.push(item.id);
    for (const foto of item.foto_pakaian ?? []) {
      photoIds.push(foto.id);
      r2Keys.push(foto.r2_key);
    }
  }

  if (photoIds.length) {
    checkDb((await service.from("sync_jobs").delete().in("foto_id", photoIds)).error);
    checkDb((await service.from("foto_pakaian").delete().in("id", photoIds)).error);
  }
  if (clothingIds.length) checkDb((await service.from("pakaian").delete().in("id", clothingIds)).error);
  checkDb((await service.from("verifikasi").delete().eq("santri_id", santriId)).error);
  checkDb((await service.from("santri").delete().eq("id", santriId)).error);

  // Best-effort R2 cleanup: database rows are already gone.
  for (let i = 0; i < r2Keys.length; i += 1000) {
    try {
      await env.PHOTOS?.delete(r2Keys.slice(i, i + 1000));
    } catch {
      console.error("Inventaris R2 cleanup failed");
    }
  }
  return respond({ id: santriId, deleted: true });
}

async function handleResource(
  request: Request,
  path: string[],
  info: Resource,
  env: PhaseOneEnv,
  db: SupabaseClient,
  profile: Profile,
) {
  const id = path[1];
  if (path.length > 2) return fail(404, "Rute tidak ditemukan.");

  if (request.method === "DELETE" && id) {
    requireAdmin(profile);
    const targetId = fieldUuid(id);
    if (info.table === "santri") return await deleteStudent(env, db, targetId);
    const { data, error } = await db.from(info.table).delete().eq(info.id, targetId).select(info.id).maybeSingle();
    if (error?.code === "23503") {
      throw new HttpError(409, info.table === "kamar"
        ? "Kamar masih memiliki santri. Pindahkan atau hapus santri terlebih dahulu."
        : "Kategori masih digunakan pada data pakaian. Nonaktifkan kategori jika tidak dipakai lagi.");
    }
    checkDb(error);
    return data ? respond({ id: targetId, deleted: true }) : fail(404, "Data tidak ditemukan.");
  }

  if (request.method === "GET") {
    if (!id) return respond(await list(db, info.table, info.columns, [info.sorting, info.id]));
    const { data, error } = await db.from(info.table).select(info.columns).eq(info.id, fieldUuid(id)).maybeSingle();
    checkDb(error);
    return data ? respond(data) : fail(404, "Data tidak ditemukan.");
  }

  const create = request.method === "POST" && !id;
  const edit = request.method === "PATCH" && id;
  if (!create && !edit) return fail(405, "Metode tidak tersedia.");

  requireAdmin(profile);
  const body = useFields(await readBody(request), info.rules, create ? info.createRequired : []);
  const table = db.from(info.table);
  const update = create ? table.insert(body) : table.update(body).eq(info.id, fieldUuid(id));
  const { data, error } = await update.select(info.columns).maybeSingle();
  checkDb(error);
  return data ? respond(data, create ? 201 : 200) : fail(404, "Data tidak ditemukan.");
}

async function importStudents(request: Request, db: SupabaseClient, profile: Profile) {
  if (request.method !== "POST") return fail(405, "Metode tidak tersedia.");
  requireAdmin(profile);
  const { csv } = await readBody(request);
  if (typeof csv !== "string" || csv.includes("\0")) throw new HttpError(400, "Pilih berkas CSV yang valid.");

  let parsed: ReturnType<typeof readStudentCsv>;
  try {
    parsed = readStudentCsv(csv);
  } catch (error) {
    throw new HttpError(400, error instanceof Error ? error.message : "CSV tidak dapat dibaca.");
  }
  let result: { inserted: number; skipped: number; errors: ImportIssue[] } = { inserted: 0, skipped: 0, errors: [] };
  if (parsed.rows.length) {
    const { data, error } = await db.rpc("import_santri", { p_rows: parsed.rows });
    checkDb(error);
    result = data;
  }
  return respond({
    inserted: result.inserted,
    skipped: result.skipped + parsed.errors.length,
    errors: [...result.errors, ...parsed.errors].sort((a, b) => a.line - b.line),
  });
}

async function handleStaff(request: Request, path: string[], env: PhaseOneEnv, db: SupabaseClient, profile: Profile) {
  requireAdmin(profile);
  const id = path[1];
  if (path.length > 3) return fail(404, "Rute tidak ditemukan.");

  if (request.method === "GET" && path.length === 1) return respond(await list(db, "profiles", staffColumns, ["nama", "user_id"]));

  if (request.method === "POST" && path.length === 1) {
    const { nama, email, password, role } = useFields(await readBody(request),
      { nama: profileRules.nama, email: fieldEmail, password: fieldPassword, role: fieldRole },
      ["nama", "email", "password", "role"]) as { nama: string; email: string; password: string; role: Role };
    const { data, error } = await serviceClient(env).auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      app_metadata: { inventory_profile: { nama, role, actor_id: profile.user_id } },
    });
    if (error) {
      if (error.code === "email_exists" || error.code === "user_already_exists") {
        throw new HttpError(409, "Email tersebut sudah terdaftar.");
      }
      if (error.code === "weak_password" || error.status === 422) {
        throw new HttpError(400, "Email atau kata sandi tidak memenuhi ketentuan Supabase.");
      }
      console.error("Inventaris staff creation failed", { code: error.code });
      throw new HttpError(503, "Akun petugas belum dapat dibuat. Silakan coba lagi.");
    }
    if (!data.user) throw new HttpError(503, "Pembuatan akun tidak dikonfirmasi.");
    return respond({ user_id: data.user.id, nama, email, role, aktif: true }, 201);
  }

  if (request.method === "DELETE" && path.length === 2) {
    const userId = fieldUuid(id);
    const { data, error } = await db.rpc("delete_staff", { p_user_id: userId });
    checkDb(error);
    return data ? respond({ id: userId, deleted: true }) : fail(404, "Akun petugas tidak ditemukan.");
  }

  if (request.method !== "PATCH" || !id) return fail(405, "Metode tidak tersedia.");
  const userId = fieldUuid(id);
  if (path.length === 3 && path[2] === "password") {
    const { password } = useFields(await readBody(request), { password: fieldPassword }, ["password"]) as { password: string };
    const target = await db.from("profiles").select("user_id").eq("user_id", userId).is("deleted_at", null).maybeSingle();
    checkDb(target.error);
    if (!target.data) return fail(404, "Akun petugas tidak ditemukan.");
    const { error } = await serviceClient(env).auth.admin.updateUserById(userId, { password });
    if (error?.code === "user_not_found") return fail(404, "Akun petugas tidak ditemukan.");
    if (error?.code === "weak_password" || error?.code === "same_password") {
      return fail(400, "Pilih kata sandi yang berbeda dan memenuhi ketentuan.");
    }
    if (error) {
      console.error("Inventaris staff password update failed", { code: error.code });
      return fail(503, "Kata sandi belum dapat diperbarui. Silakan coba lagi.");
    }
    return respond(null);
  }
  if (path.length !== 2) return fail(404, "Rute tidak ditemukan.");
  const body = useFields(await readBody(request), profileRules);
  const { data, error } = await db.from("profiles").update(body).eq("user_id", userId).select(staffColumns).maybeSingle();
  checkDb(error);
  return data ? respond(data) : fail(404, "Akun petugas tidak ditemukan.");
}

async function handleAssignments(request: Request, path: string[], db: SupabaseClient, profile: Profile) {
  if (request.method === "GET" && path.length === 1) {
    return respond(await list(db, "penugasan_kamar", "user_id,kamar_id", ["user_id", "kamar_id"]));
  }
  requireAdmin(profile);

  if (request.method === "POST" && path.length === 1) {
    const body = useFields(await readBody(request), { user_id: fieldUuid, kamar_id: fieldUuid }, ["user_id", "kamar_id"]);
    const { data, error } = await db.from("penugasan_kamar").insert(body).select("user_id,kamar_id").single();
    checkDb(error);
    return respond(data, 201);
  }
  if (request.method === "DELETE" && path.length === 3) {
    const { error } = await db.from("penugasan_kamar").delete()
      .eq("user_id", fieldUuid(path[1])).eq("kamar_id", fieldUuid(path[2]));
    checkDb(error);
    return respond(null);
  }
  return fail(405, "Metode tidak tersedia.");
}

export async function phaseOne(request: Request, pathname: string, env: PhaseOneEnv): Promise<Response> {
  try {
    const path = pathname.slice("/api/".length).split("/");
    const name = path[0];
    const { db, profile } = await authorize(request, env);
    if (name === "session" && path.length === 1) {
      return request.method === "GET" ? respond(profile) : fail(405, "Metode tidak tersedia.");
    }
    if (name === "santri" && path.length === 2 && path[1] === "import") return await importStudents(request, db, profile);
    if (name === "penugasan") return await handleAssignments(request, path, db, profile);
    if (name === "staff") return await handleStaff(request, path, env, db, profile);
    if (Object.hasOwn(resources, name)) {
      return await handleResource(request, path, resources[name as keyof typeof resources], env, db, profile);
    }
    return fail(404, "Rute tidak ditemukan.");
  } catch (error) {
    if (error instanceof HttpError) return fail(error.status, error.message);
    console.error("Inventaris request failed", { type: error instanceof Error ? error.name : "unknown" });
    return fail(500, "Permintaan belum dapat diproses. Silakan coba lagi.");
  }
}