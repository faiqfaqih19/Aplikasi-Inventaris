import type { SupabaseClient } from "@supabase/supabase-js";
import { authorize, checkDb, fail, HttpError, readBody, respond, type PhaseOneEnv, type Profile } from "./phase-one";
import { formatCategoryLimitError } from "../src/lib/category-limit";
import { enqueuePhotoSync } from "./phase-five";
import { analyzeWarna, shrinkForAi } from "./warna-ai";

// Pencocokan foto pakaian dengan entri teks wali (sumber='wali').
// Endpoint: POST /api/clothing-match/analyze (body WebP mentah) dan POST /api/clothing-match/commit (JSON).
// Semua tulis DB lewat JWT pengguna + RPC security definer di migrasi 20261213030000.

const matchPath = "/api/clothing-match";
const maxPhotoBytes = 1_000_000;

export type ClothingCandidate = { id: string; warna: string | null; kategori?: string | null; ciri_khusus?: string | null };
export type ClothingRow = {
  id: string;
  warna: string | null;
  ciri_khusus?: string | null;
  kategori_pakaian?: { nama: string } | { nama: string }[] | null;
  status: string;
  sumber: string;
  santri_id: string;
  foto_pakaian: { id: string }[] | null;
};
export type MatchDecision =
  | { outcome: "attached"; pakaian_id: string }
  | { outcome: "choose"; candidate_ids: string[] }
  | { outcome: "create" };

// Tanpa kandidat: buat baru. Tepat satu kandidat dengan warna AI sama: pasang otomatis.
// Selain itu (ambigu, warna tak cocok, AI gagal): musyrifah memilih atau membuat baru.
export function decideMatch(candidates: ClothingCandidate[], warnaAi: string | null): MatchDecision {
  if (candidates.length === 0) return { outcome: "create" };
  if (warnaAi) {
    const exact = candidates.filter((candidate) => candidate.warna === warnaAi);
    if (exact.length === 1) return { outcome: "attached", pakaian_id: exact[0].id };
  }
  return { outcome: "choose", candidate_ids: candidates.map((candidate) => candidate.id) };
}

// Hanya wali aktif milik santri yang dipilih dan belum punya foto.
export function selectCandidates(rows: ClothingRow[], santriId: string): ClothingCandidate[] {
  return rows
    .filter((row) => row.santri_id === santriId && row.sumber === "wali" && row.status === "aktif")
    .filter((row) => (row.foto_pakaian ?? []).length === 0)
    .map((row) => ({
      id: row.id,
      warna: row.warna,
      kategori: (Array.isArray(row.kategori_pakaian) ? row.kategori_pakaian[0] : row.kategori_pakaian)?.nama ?? null,
      ciri_khusus: row.ciri_khusus ?? null,
    }));
}

export function parseUuid(value: unknown): string | null {
  return typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)
    ? value.toLowerCase()
    : null;
}

export function requireMatchRole(profile: Pick<Profile, "role">): void {
  if (profile.role !== "admin" && profile.role !== "musyrifah") {
    throw new HttpError(403, "Pencocokan foto hanya tersedia untuk admin atau musyrifah.");
  }
}

// ponytail: teks opsional hanya dipangkas dan dibatasi panjang; render React menangani escaping.
export function optionalText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes.buffer as ArrayBuffer);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function readBinaryBody(request: Request): Promise<Uint8Array> {
  if (!request.body) throw new HttpError(400, "Berkas foto belum dikirim.");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxPhotoBytes) {
        await reader.cancel();
        throw new HttpError(413, "Ukuran foto melebihi batas maksimal 1.000.000 byte (1 MB).");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  if (total === 0) throw new HttpError(400, "Berkas foto kosong.");
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

// AI hanya menerima turunan kecil dari foto. Gagal apa pun -> null (musyrifah memilih manual).
export async function classifyWarnaSafely(env: PhaseOneEnv, bytes: Uint8Array): Promise<string | null> {
  if (!env.IMAGES || !env.AI) return null;
  try {
    const derivative = await shrinkForAi(env.IMAGES, bytes);
    return await analyzeWarna(env.AI, derivative);
  } catch (error) {
    console.error("Inventaris clothing-match warna failed", { type: error instanceof Error ? error.name : "unknown" });
    return null;
  }
}

// Pesan RPC sudah berbahasa Indonesia dan aman ditampilkan. Kode lain lewat checkDb.
function checkMatchDb(error: { code?: string; message: string } | null): void {
  if (!error) return;
  const status: Record<string, number> = { "42501": 403, P0001: 409, P0002: 404, "22023": 400 };
  const code = error.code ?? "";
  if (code in status) throw new HttpError(status[code], formatCategoryLimitError(error.message));
  checkDb(error as Parameters<typeof checkDb>[0]);
}

type ClothingSelectRow = ClothingRow;

async function loadCandidates(db: SupabaseClient, santriId: string): Promise<ClothingCandidate[]> {
  const { data, error } = await db
    .from("pakaian")
    .select("id,warna,ciri_khusus,status,sumber,santri_id,kategori_pakaian(nama),foto_pakaian(id)")
    .eq("santri_id", santriId)
    .eq("sumber", "wali")
    .eq("status", "aktif");
  checkDb(error);
  return selectCandidates((data ?? []) as ClothingSelectRow[], santriId);
}

async function attach(db: SupabaseClient, stagingId: string, pakaianId: string) {
  const { data, error } = await db.rpc("clothing_match_commit", {
    p_staging_id: stagingId,
    p_mode: "attach",
    p_pakaian_id: pakaianId,
    p_kategori_id: null,
    p_warna: null,
    p_ciri: null,
  });
  checkMatchDb(error);
  return data as { pakaian_id: string; foto_id: string; replayed: boolean };
}

export async function handleAnalyze(request: Request, env: PhaseOneEnv, db: SupabaseClient): Promise<Response> {
  const santriId = parseUuid(request.headers.get("X-Santri-Id"));
  if (!santriId) throw new HttpError(400, "ID santri tidak valid.");
  const checksum = (request.headers.get("X-Checksum") ?? "").toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(checksum)) throw new HttpError(400, "Checksum foto tidak valid.");
  if (request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !== "image/webp") {
    throw new HttpError(400, "Format foto harus WebP.");
  }

  // Scope kamar: santri harus terlihat lewat RLS pengguna sebelum foto disimpan.
  const { data: santri, error: santriError } = await db.from("santri").select("id").eq("id", santriId).maybeSingle();
  checkDb(santriError);
  if (!santri) throw new HttpError(404, "Data santri tidak ditemukan atau di luar akses kamar Anda.");

  const bytes = await readBinaryBody(request);
  if ((await sha256Hex(bytes)) !== checksum) throw new HttpError(400, "Checksum foto tidak cocok.");
  if (!env.PHOTOS) throw new HttpError(503, "Penyimpanan foto belum terpasang.");

  // Foto asli disimpan dulu, lalu AI membaca turunannya saja.
  const r2Key = `santri/${santriId}/clothing-match/${checksum}.webp`;
  await env.PHOTOS.put(r2Key, bytes, { httpMetadata: { contentType: "image/webp" } });
  const warnaAi = await classifyWarnaSafely(env, bytes);

  const { data: staged, error: stageError } = await db.rpc("clothing_match_stage", {
    p_santri_id: santriId,
    p_r2_key: r2Key,
    p_size_bytes: bytes.byteLength,
    p_checksum: checksum,
    p_warna_ai: warnaAi,
  });
  checkMatchDb(stageError);
  const stage = staged as { staging_id: string; status: "pending" | "used"; pakaian_id?: string; foto_id?: string };

  if (stage.status === "used") {
    return respond({ staging_id: stage.staging_id, outcome: "already_attached", pakaian_id: stage.pakaian_id, foto_id: stage.foto_id, warna_ai: warnaAi });
  }

  const all = await loadCandidates(db, santriId);
  const decision = decideMatch(all, warnaAi);
  if (decision.outcome === "attached") {
    try {
      const done = await attach(db, stage.staging_id, decision.pakaian_id);
      await enqueuePhotoSync(env, done.foto_id);
      const matched = all.find((c) => c.id === done.pakaian_id) ?? null;
      return respond({ staging_id: stage.staging_id, outcome: "attached", pakaian_id: done.pakaian_id, foto_id: done.foto_id, candidate: matched, warna_ai: warnaAi });
    } catch (error) {
      // Kalah balapan dengan pemasangan lain: kandidat berubah, minta musyrifah memilih ulang.
      if (!(error instanceof HttpError) || error.status !== 409) throw error;
      const remaining = await loadCandidates(db, santriId);
      return respond({ staging_id: stage.staging_id, outcome: "choose", candidates: remaining, warna_ai: warnaAi });
    }
  }

  if (decision.outcome === "create") return respond({ staging_id: stage.staging_id, outcome: "create", candidates: [], warna_ai: warnaAi });
  const candidates = all.filter((c) => decision.candidate_ids.includes(c.id));
  return respond({ staging_id: stage.staging_id, outcome: "choose", candidates, warna_ai: warnaAi });
}

export async function handleCommit(request: Request, env: PhaseOneEnv, db: SupabaseClient): Promise<Response> {
  const body = await readBody(request);
  const stagingId = parseUuid(body.staging_id);
  if (!stagingId) throw new HttpError(400, "ID foto tidak valid.");

  let result: { pakaian_id: string; foto_id: string; replayed: boolean };
  if (body.mode === "attach") {
    const pakaianId = parseUuid(body.pakaian_id);
    if (!pakaianId) throw new HttpError(400, "ID pakaian tidak valid.");
    result = await attach(db, stagingId, pakaianId);
  } else if (body.mode === "create") {
    const kategoriId = parseUuid(body.kategori_id);
    if (!kategoriId) throw new HttpError(400, "Pilih kategori pakaian terlebih dahulu.");
    const { data, error } = await db.rpc("clothing_match_commit", {
      p_staging_id: stagingId,
      p_mode: "create",
      p_pakaian_id: null,
      p_kategori_id: kategoriId,
      p_warna: optionalText(body.warna, 40),
      p_ciri: optionalText(body.ciri_khusus, 240),
    });
    checkMatchDb(error);
    result = data as typeof result;
  } else {
    throw new HttpError(400, "Pilih tindakan pencocokan yang valid.");
  }

  if (!result.replayed) await enqueuePhotoSync(env, result.foto_id);
  return respond(result, result.replayed ? 200 : 201);
}

// Dipanggil parent hanya untuk /api/clothing-match dan /api/clothing-match/*.
// Otorisasi (sesi + peran admin/musyrifah) berlaku sebelum rute apa pun; scope kamar dicek di DB.
export async function phaseClothingMatch(request: Request, pathname: string, env: PhaseOneEnv): Promise<Response | null> {
  if (pathname !== matchPath && !pathname.startsWith(`${matchPath}/`)) return null;
  try {
    const { db, profile } = await authorize(request, env);
    requireMatchRole(profile);
    const route = pathname.slice(matchPath.length);
    if (request.method !== "POST") return fail(405, "Metode tidak diizinkan.");
    if (route === "/analyze") return await handleAnalyze(request, env, db);
    if (route === "/commit") return await handleCommit(request, env, db);
    return fail(404, "Rute tidak ditemukan.");
  } catch (error) {
    if (error instanceof HttpError) return fail(error.status, error.message);
    console.error("Inventaris clothing-match request failed", { type: error instanceof Error ? error.name : "unknown" });
    return fail(500, "Permintaan belum dapat diproses. Silakan coba lagi.");
  }
}
