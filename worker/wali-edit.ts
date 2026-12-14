import { authorize, createServiceDb, fail, fieldUuid, HttpError, readBody, respond, type PhaseOneEnv } from "./phase-one";
import { hashWaliToken, parseListBody } from "./wali";
import { formatCategoryLimitError } from "../src/lib/category-limit";

function optional(value: unknown, max: number, label: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new HttpError(400, `${label} harus berupa teks.`);
  const text = value.trim();
  if (text.length > max) throw new HttpError(400, `${label} maksimal ${max} karakter.`);
  return text || null;
}

function dbError(error: { code?: string; message: string } | null): void {
  if (!error) return;
  switch (error.code) {
    case "P0002": throw new HttpError(404, error.message);
    case "28000": throw new HttpError(403, "Pindai ulang QR santri untuk melanjutkan.");
    case "42501": throw new HttpError(403, error.message);
    case "PT409":
    case "P0001": throw new HttpError(409, formatCategoryLimitError(error.message));
    case "22023": throw new HttpError(400, error.message);
    case "23505": throw new HttpError(409, "Permintaan sedang diproses. Coba lagi.");
  }
  console.error("Inventaris wali edit request failed", { code: error.code });
  throw new HttpError(503, "Layanan data belum dapat digunakan. Silakan coba lagi.");
}

async function limit(db: ReturnType<typeof createServiceDb>, key: string) {
  const { data, error } = await db.rpc("wali_take_rate_slot", { p_key: key, p_limit: 60, p_window_seconds: 60 });
  if (error) {
    console.error("Inventaris wali edit rate limit failed", { code: error.code });
    throw new HttpError(503, "Layanan belum dapat digunakan. Silakan coba lagi.");
  }
  if (data !== true) throw new HttpError(429, "Terlalu banyak percobaan. Tunggu sebentar lalu coba lagi.");
}

export async function phaseWaliEdit(request: Request, pathname: string, env: PhaseOneEnv): Promise<Response | null> {
  const update = pathname === "/api/wali/pakaian/ubah";
  if (request.method !== "POST" || (!update && pathname !== "/api/wali/pakaian/hapus")) return null;
  try {
    const { profile } = await authorize(request, env);
    if (profile.role !== "wali") throw new HttpError(403, "Menu ini tidak tersedia untuk peran Anda.");
    const body = await readBody(request);
    const keys = update ? ["grant", "pakaian_id", "warna", "motif", "ciri_khusus"] : ["grant", "pakaian_id"];
    if (Object.keys(body).some(key => !keys.includes(key))) throw new HttpError(400, "Terdapat kolom yang tidak dapat dikirim.");
    const grant = parseListBody({ grant: body.grant });
    const pakaianId = fieldUuid(body.pakaian_id);
    const fields = update ? {
      p_warna: optional(body.warna, 80, "Warna"),
      p_motif: optional(body.motif, 120, "Motif"),
      p_ciri: optional(body.ciri_khusus, 240, "Ciri khusus"),
    } : null;

    const db = createServiceDb(env);
    await limit(db, `edit:${profile.user_id}`);
    const args = { p_wali_id: profile.user_id, p_grant_hash: await hashWaliToken(grant), p_pakaian_id: pakaianId };
    const { data, error } = fields
      ? await db.rpc("wali_update_pakaian", { ...args, ...fields })
      : await db.rpc("wali_delete_pakaian", args);
    dbError(error);
    return respond(data);
  } catch (error) {
    if (error instanceof HttpError) {
      return error.status === 429 ? Response.json({ error: error.message }, { status: 429, headers: { "Cache-Control": "no-store", "Retry-After": "60" } }) : fail(error.status, error.message);
    }
    console.error("Inventaris wali edit request failed", { type: error instanceof Error ? error.name : "unknown" });
    return fail(500, "Permintaan belum dapat diproses. Silakan coba lagi.");
  }
}
