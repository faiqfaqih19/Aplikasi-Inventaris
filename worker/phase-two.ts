import { enqueueWarnaAi } from "./warna-queue";
import type { SupabaseClient } from "@supabase/supabase-js";
import { deleteDriveFile, enqueuePhotoSync } from "./phase-five";
import {
  authorize,
  checkDb,
  createServiceDb,
  fail,
  fieldUuid,
  HttpError,
  jsonHeaders,
  readBody,
  respond,
  type PhaseOneEnv,
  type Profile,
  type R2BucketLike,
} from "./phase-one";

const maxPhotoBytes = 1_000_000;
const pageSize = 500;
const clothingStatuses = ["aktif", "diarsipkan"] as const;
const mimeExtensions: Record<string, string> = {
  "image/webp": "webp",
  "image/jpeg": "jpg",
  "image/png": "png",
};

const fotoSelect = "id,pakaian_id,mime_type,size_bytes,checksum,status_upload,sync_status,created_at";
const clothingSelect =
  "id,santri_id,kategori_id,warna,warna_ai,warna_ai_status,motif,ciri_khusus,status,name_tag_terpasang,alasan_arsip,created_by,created_at,updated_at,foto_pakaian(id,pakaian_id,mime_type,size_bytes,checksum,status_upload,sync_status,created_at)";

function requireRecorder(profile: Profile) {
  if (profile.role !== "admin" && profile.role !== "musyrifah") {
    throw new HttpError(403, "Hanya admin atau musyrifah yang dapat mengubah data pakaian.");
  }
}

function optionalText(value: unknown, max: number, label: string): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string" || value.includes("\0")) {
    throw new HttpError(400, `${label} tidak valid.`);
  }
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > max) {
    throw new HttpError(400, `${label} maksimal ${max} karakter.`);
  }
  return trimmed;
}

function optionalChecksum(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string" || !/^[a-f0-9]{16,128}$/i.test(value.trim())) {
    throw new HttpError(400, "Checksum foto tidak valid.");
  }
  return value.trim().toLowerCase();
}

function requireR2(env: PhaseOneEnv): R2BucketLike {
  if (!env.PHOTOS) throw new HttpError(503, "Penyimpanan foto belum dikonfigurasi.");
  return env.PHOTOS;
}

async function listClothing(request: Request, db: SupabaseClient) {
  const url = new URL(request.url);
  const santriIdParam = url.searchParams.get("santri_id");
  const statusParam = url.searchParams.get("status");

  const santriId = santriIdParam ? fieldUuid(santriIdParam) : null;
  let statusFilter: string | null = null;
  if (statusParam) {
    if (!clothingStatuses.some((s) => s === statusParam)) {
      throw new HttpError(400, "Status pakaian tidak valid.");
    }
    statusFilter = statusParam;
  }

  const rows: unknown[] = [];
  for (let offset = 0; ; offset += pageSize) {
    let query = db
      .from("pakaian")
      .select(clothingSelect)
      .order("created_at", { ascending: false })
      .order("id");
    if (santriId) query = query.eq("santri_id", santriId);
    if (statusFilter) query = query.eq("status", statusFilter);
    const { data, error } = await query.range(offset, offset + pageSize - 1);
    checkDb(error);
    if (!data?.length) return rows;
    rows.push(...data);
    if (data.length < pageSize) return rows;
  }
}

// Antrean "Belum difoto": jumlah pakaian aktif tanpa foto (yang belum gagal) per santri.
// Dibaca lewat JWT pengguna sehingga RLS menentukan santri yang terlihat.
export type PhotoQueueRow = { santri_id: string; belum_difoto: number; total: number };
// Foto pending lebih lama dari ini dianggap unggahan terputus, bukan foto.
export const stalePendingMs = 10 * 60 * 1000;
export function isStalePending(createdAt: string | undefined, now: number): boolean {
  return !!createdAt && now - Date.parse(createdAt) > stalePendingMs;
}
export function hasUsablePhoto(fotos: Array<{ status_upload: string; created_at?: string }> | null, now = Date.now()): boolean {
  return (fotos ?? []).some((foto) =>
    foto.status_upload === "ready" ||
    (foto.status_upload === "pending" && !isStalePending(foto.created_at, now)),
  );
}
export function summarizePhotoQueue(
  rows: Array<{ santri_id: string; foto_pakaian: Array<{ status_upload: string; created_at?: string }> | null }>,
  now = Date.now(),
): PhotoQueueRow[] {
  const bySantri = new Map<string, PhotoQueueRow>();
  for (const row of rows) {
    const entry = bySantri.get(row.santri_id) ?? { santri_id: row.santri_id, belum_difoto: 0, total: 0 };
    entry.total += 1;
    if (!hasUsablePhoto(row.foto_pakaian, now)) entry.belum_difoto += 1;
    bySantri.set(row.santri_id, entry);
  }
  return [...bySantri.values()].filter((entry) => entry.belum_difoto > 0);
}

async function photoQueue(db: SupabaseClient) {
  const rows: Array<{ santri_id: string; foto_pakaian: Array<{ status_upload: string; created_at?: string }> | null }> = [];
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await db
      .from("pakaian")
      .select("santri_id,foto_pakaian(status_upload,created_at)")
      .eq("status", "aktif")
      .order("id")
      .range(offset, offset + pageSize - 1);
    checkDb(error);
    if (!data?.length) break;
    rows.push(...(data as typeof rows));
    if (data.length < pageSize) break;
  }
  return summarizePhotoQueue(rows);
}

// Foto baru siap: percobaan lama pada pakaian yang sama (gagal, atau pending terputus) dihapus
// supaya tidak menahan pengajuan verifikasi. Pending yang masih baru dibiarkan (unggahan paralel).
async function removeSupersededAttempts(env: PhaseOneEnv, pakaianId: string, keepId: string) {
  try {
    const service = createServiceDb(env);
    const { data } = await service
      .from("foto_pakaian")
      .select("id,r2_key,status_upload,created_at")
      .eq("pakaian_id", pakaianId)
      .neq("id", keepId)
      .in("status_upload", ["pending", "failed"]);
    const stale = (data ?? []).filter((row) =>
      row.status_upload === "failed" || isStalePending(row.created_at, Date.now()),
    );
    // Hapus hanya bila baris MASIH pending/failed saat penghapusan (unggahan paralel bisa baru menjadi ready
    // setelah SELECT di atas). Objek R2 dihapus hanya bila baris benar-benar terhapus.
    const dropIfStillStale = (id: string) => service
      .from("foto_pakaian")
      .delete()
      .eq("id", id)
      .in("status_upload", ["pending", "failed"])
      .select("id");
    for (const row of stale) {
      let { data: gone, error } = await dropIfStillStale(row.id);
      if (error) {
        // sync_jobs menahan FK: hapus job hanya bila foto masih pending/failed, lalu coba sekali lagi.
        const { data: cur } = await service.from("foto_pakaian").select("status_upload").eq("id", row.id).maybeSingle();
        if (!cur || cur.status_upload === "ready") continue;
        await service.from("sync_jobs").delete().eq("foto_id", row.id);
        ({ data: gone, error } = await dropIfStillStale(row.id));
      }
      if (error || !gone?.length) continue;
      try { await env.PHOTOS?.delete(row.r2_key); } catch { console.error("Inventaris R2 cleanup failed"); }
    }
  } catch {
    console.error("Inventaris stale photo cleanup failed");
  }
}

async function deleteClothing(env: PhaseOneEnv, db: SupabaseClient, profile: Profile, id: string) {
  requireRecorder(profile);
  // Otorisasi lewat db user (RLS kamar). Penghapusan foto dan pakaian memakai service DB
  // agar foto di luar RLS tidak menahan FK restrict.
  const { data: item, error } = await db.from("pakaian").select("id").eq("id", id).maybeSingle();
  checkDb(error);
  if (!item) return fail(404, "Data pakaian tidak ditemukan atau di luar akses kamar Anda.");

  const service = createServiceDb(env);
  const { data: photos, error: photoError } = await service.from("foto_pakaian").select("id,r2_key").eq("pakaian_id", id);
  checkDb(photoError);
  const photoIds = (photos ?? []).map((p) => p.id);
  if (photoIds.length) {
    checkDb((await service.from("sync_jobs").delete().in("foto_id", photoIds)).error);
    checkDb((await service.from("foto_pakaian").delete().in("id", photoIds)).error);
  }
  checkDb((await service.from("pakaian").delete().eq("id", id)).error);

  // Best-effort R2 cleanup: baris database sudah terhapus.
  try {
    if (photos?.length) await env.PHOTOS?.delete(photos.map((p) => p.r2_key));
  } catch {
    console.error("Inventaris R2 cleanup failed");
  }
  return respond({ id, deleted: true });
}

async function handleClothing(request: Request, path: string[], env: PhaseOneEnv, db: SupabaseClient, profile: Profile) {
  const id = path[1];
  if (path.length > 2) return fail(404, "Rute tidak ditemukan.");
  if (request.method === "DELETE" && id) return await deleteClothing(env, db, profile, fieldUuid(id));

  if (request.method === "GET" && id === "antrean") return respond(await photoQueue(db));

  if (request.method === "GET") {
    if (!id) return respond(await listClothing(request, db));
    const { data, error } = await db
      .from("pakaian")
      .select(clothingSelect)
      .eq("id", fieldUuid(id))
      .maybeSingle();
    checkDb(error);
    return data ? respond(data) : fail(404, "Data pakaian tidak ditemukan.");
  }

  const create = request.method === "POST" && !id;
  const edit = request.method === "PATCH" && Boolean(id);
  if (!create && !edit) return fail(405, "Metode tidak tersedia.");

  requireRecorder(profile);
  const body = await readBody(request);
  const allowed = create
    ? new Set(["santri_id", "kategori_id", "warna", "motif", "ciri_khusus"])
    : new Set(["kategori_id", "warna", "motif", "ciri_khusus", "status", "alasan_arsip", "name_tag_terpasang"]);

  for (const key of Object.keys(body)) {
    if (!allowed.has(key)) throw new HttpError(400, "Terdapat kolom yang tidak dapat diubah.");
  }

  const values: Record<string, unknown> = {};
  if (create) {
    if (!Object.hasOwn(body, "santri_id") || !Object.hasOwn(body, "kategori_id")) {
      throw new HttpError(400, "Santri dan kategori pakaian wajib dipilih.");
    }
    values.santri_id = fieldUuid(body.santri_id);
    values.kategori_id = fieldUuid(body.kategori_id);
  } else if (Object.hasOwn(body, "kategori_id")) {
    values.kategori_id = fieldUuid(body.kategori_id);
  }

  if (Object.hasOwn(body, "warna")) values.warna = optionalText(body.warna, 80, "Warna");
  if (Object.hasOwn(body, "motif")) values.motif = optionalText(body.motif, 120, "Motif");
  if (Object.hasOwn(body, "ciri_khusus")) values.ciri_khusus = optionalText(body.ciri_khusus, 240, "Ciri khusus");

  if (!create && Object.hasOwn(body, "status")) {
    if (typeof body.status !== "string" || !clothingStatuses.some((s) => s === body.status)) {
      throw new HttpError(400, "Status pakaian harus aktif atau diarsipkan.");
    }
    values.status = body.status;
    if (body.status === "aktif") {
      values.alasan_arsip = null;
    } else {
      const reason = Object.hasOwn(body, "alasan_arsip") ? optionalText(body.alasan_arsip, 200, "Alasan pengarsipan") : null;
      if (!reason || reason.length < 3) throw new HttpError(400, "Alasan pengarsipan wajib diisi (minimal 3 karakter).");
      values.alasan_arsip = reason;
    }
  } else if (Object.hasOwn(body, "alasan_arsip")) {
    throw new HttpError(400, "Alasan pengarsipan hanya dapat dikirim bersama status.");
  }
  if (!create && Object.hasOwn(body, "name_tag_terpasang")) {
    if (typeof body.name_tag_terpasang !== "boolean") throw new HttpError(400, "Catatan name tag harus berupa ya atau tidak.");
    values.name_tag_terpasang = body.name_tag_terpasang;
  }

  if (!Object.keys(values).length) throw new HttpError(400, "Isi setidaknya satu kolom.");

  const table = db.from("pakaian");
  const query = create ? table.insert(values) : table.update(values).eq("id", fieldUuid(id));
  const { data, error } = await query.select(clothingSelect).maybeSingle();
  checkDb(error);
  return data ? respond(data, create ? 201 : 200) : fail(404, "Data pakaian tidak ditemukan.");
}

async function readBinaryBody(request: Request, maxBytes: number): Promise<Uint8Array> {
  if (!request.body) throw new HttpError(400, "Berkas foto belum dikirim.");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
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

async function handleUploads(
  request: Request,
  path: string[],
  env: PhaseOneEnv,
  db: SupabaseClient,
  profile: Profile,
) {
  requireRecorder(profile);

  if (request.method === "POST" && path.length === 2 && path[1] === "init") {
    const body = await readBody(request);
    const pakaianId = fieldUuid(body.pakaian_id);
    const mimeType = typeof body.mime_type === "string" ? body.mime_type.trim().toLowerCase() : "";
    const ext = mimeExtensions[mimeType];
    if (!ext) throw new HttpError(400, "Format foto harus WebP, JPEG, atau PNG.");

    const sizeBytes = body.size_bytes;
    if (typeof sizeBytes !== "number" || !Number.isInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > maxPhotoBytes) {
      throw new HttpError(400, "Ukuran foto harus antara 1 byte sampai 1.000.000 byte (1 MB).");
    }
    const checksum = optionalChecksum(body.checksum);

    const { data: item, error: itemError } = await db
      .from("pakaian")
      .select("id,santri_id")
      .eq("id", pakaianId)
      .maybeSingle();
    checkDb(itemError);
    if (!item) return fail(404, "Data pakaian tidak ditemukan atau di luar akses kamar Anda.");

    const fotoId = crypto.randomUUID();
    const r2Key = `santri/${item.santri_id}/pakaian/${item.id}/${fotoId}.${ext}`;
    const { data: inserted, error: insertError } = await db
      .from("foto_pakaian")
      .insert({
        id: fotoId,
        pakaian_id: item.id,
        r2_key: r2Key,
        mime_type: mimeType,
        size_bytes: sizeBytes,
        checksum,
        status_upload: "pending",
      })
      .select("id,pakaian_id,r2_key,mime_type,size_bytes,checksum,status_upload,sync_status,created_at")
      .single();
    checkDb(insertError);

    return respond(
      {
        ...inserted,
        upload_url: `/api/uploads/${fotoId}/file`,
      },
      201,
    );
  }

  if (path.length !== 3) return fail(404, "Rute tidak ditemukan.");
  const fotoId = fieldUuid(path[1]);
  const action = path[2];

  const { data: foto, error: fotoError } = await db
    .from("foto_pakaian")
    .select("id,pakaian_id,r2_key,mime_type,size_bytes,checksum,status_upload")
    .eq("id", fotoId)
    .maybeSingle();
  checkDb(fotoError);
  if (!foto) return fail(404, "Data unggahan foto tidak ditemukan.");

  const bucket = requireR2(env);

  if (request.method === "PUT" && action === "file") {
    if (foto.status_upload === "ready") {
      return fail(409, "Foto sudah selesai diunggah dan tidak dapat diganti.");
    }
    const contentType = request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() ?? "";
    if (contentType !== foto.mime_type) {
      return fail(415, `Tipe berkas harus ${foto.mime_type}.`);
    }
    try {
      const bytes = await readBinaryBody(request, maxPhotoBytes);
      await bucket.put(foto.r2_key, bytes, {
        httpMetadata: { contentType: foto.mime_type },
      });
      return respond({ id: foto.id, uploaded: true, size_bytes: bytes.byteLength });
    } catch (error) {
      await db.from("foto_pakaian").update({ status_upload: "failed" }).eq("id", foto.id);
      throw error;
    }
  }

  if (request.method === "POST" && action === "complete") {
    // Complete ulang pada foto yang sudah ready: kembalikan data tersimpan, jangan hapus objek atau enqueue ulang.
    if (foto.status_upload === "ready") {
      const { data: current, error: currentError } = await db
        .from("foto_pakaian")
        .select(fotoSelect)
        .eq("id", foto.id)
        .single();
      checkDb(currentError);
      return respond(current);
    }

    let checksum: string | null = foto.checksum;
    if (request.headers.get("content-type")?.includes("application/json")) {
      const body = await readBody(request);
      if (Object.hasOwn(body, "checksum")) checksum = optionalChecksum(body.checksum);
    }

    const obj = await bucket.get(foto.r2_key);
    if (!obj || obj.size < 1 || obj.size > maxPhotoBytes) {
      if (obj && obj.size > maxPhotoBytes) {
        await bucket.delete(foto.r2_key);
      }
      await db.from("foto_pakaian").update({ status_upload: "failed" }).eq("id", foto.id);
      return fail(400, "Foto di penyimpanan tidak ditemukan atau melebihi batas 1 MB.");
    }

    // SHA-256 dihitung dari byte R2 yang sebenarnya, bukan dari klaim klien.
    const digest = await crypto.subtle.digest("SHA-256", await new Response(obj.body).arrayBuffer());
    const actualChecksum = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
    if (checksum && checksum !== actualChecksum) {
      await bucket.delete(foto.r2_key);
      await db.from("foto_pakaian").update({ status_upload: "failed" }).eq("id", foto.id);
      return fail(400, "Checksum foto tidak cocok dengan berkas yang diunggah. Silakan ulangi unggah.");
    }

    const { data: updated, error: updateError } = await db
      .from("foto_pakaian")
      .update({
        status_upload: "ready",
        size_bytes: obj.size,
        checksum: actualChecksum,
      })
      .eq("id", foto.id)
      .select(fotoSelect)
      .single();
    checkDb(updateError);
    await removeSupersededAttempts(env, foto.pakaian_id, foto.id);
    await enqueuePhotoSync(env, foto.id);
    await enqueueWarnaAi(env, foto.id);
    return respond(updated);
  }

  return fail(405, "Metode tidak tersedia.");
}

async function handlePhotoRead(request: Request, path: string[], env: PhaseOneEnv, db: SupabaseClient, profile: Profile) {
  if (request.method === "DELETE") {
    if (path.length !== 2) return fail(404, "Rute tidak ditemukan.");
    requireRecorder(profile);
    const fotoId = fieldUuid(path[1]);
    const { data: foto, error: fotoError } = await db
      .from("foto_pakaian")
      .select("id,r2_key,pakaian_id,drive_file_id")
      .eq("id", fotoId)
      .maybeSingle();
    checkDb(fotoError);
    if (!foto) return fail(404, "Foto tidak ditemukan atau di luar akses kamar Anda.");

    const service = createServiceDb(env);
    checkDb((await service.from("sync_jobs").delete().eq("foto_id", fotoId)).error);
    checkDb((await service.from("foto_pakaian").delete().eq("id", fotoId)).error);
    // Hasil warna AI berasal dari foto; tanpa foto tersisa, hasil itu tidak lagi didukung.
    // ponytail: saat masih ada foto lain, hasil AI dibiarkan walau bisa berasal dari foto yang dihapus. Tambah kolom sumber foto bila perlu.
    const { count, error: countError } = await service
      .from("foto_pakaian")
      .select("id", { count: "exact", head: true })
      .eq("pakaian_id", foto.pakaian_id);
    checkDb(countError);
    if (count === 0) {
      checkDb((await service.from("pakaian").update({ warna_ai: null, warna_ai_status: null }).eq("id", foto.pakaian_id)).error);
    }
    try {
      await env.PHOTOS?.delete(foto.r2_key);
    } catch {
      console.error("Inventaris R2 cleanup failed");
    }
    // Salinan Drive tidak boleh tertinggal. Gagal dicatat, tidak membatalkan penghapusan DB.
    try {
      await deleteDriveFile(env, foto.drive_file_id);
    } catch {
      console.error("Inventaris Drive cleanup failed");
    }
    return respond({ id: fotoId, deleted: true });
  }
  if (request.method !== "GET") return fail(405, "Metode tidak tersedia.");
  if (path.length !== 3 || path[2] !== "file") return fail(404, "Rute tidak ditemukan.");
  const fotoId = fieldUuid(path[1]);

  const { data: foto, error } = await db
    .from("foto_pakaian")
    .select("id,r2_key,mime_type,status_upload")
    .eq("id", fotoId)
    .maybeSingle();
  checkDb(error);
  if (!foto || foto.status_upload !== "ready") {
    return fail(404, "Foto tidak ditemukan atau belum siap.");
  }

  const obj = await requireR2(env).get(foto.r2_key);
  if (!obj) return fail(404, "Berkas foto tidak ditemukan di penyimpanan.");

  return new Response(obj.body, {
    status: 200,
    headers: {
      "Content-Type": foto.mime_type,
      "Cache-Control": "private, max-age=300",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function phaseTwo(request: Request, pathname: string, env: PhaseOneEnv): Promise<Response | null> {
  const path = pathname.slice("/api/".length).split("/");
  const name = path[0];
  if (name !== "pakaian" && name !== "uploads" && name !== "foto") {
    return null;
  }

  try {
    const { db, profile } = await authorize(request, env);
    if (name === "pakaian") return await handleClothing(request, path, env, db, profile);
    if (name === "uploads") return await handleUploads(request, path, env, db, profile);
    if (name === "foto") return await handlePhotoRead(request, path, env, db, profile);
    return fail(404, "Rute tidak ditemukan.");
  } catch (error) {
    if (error instanceof HttpError) return fail(error.status, error.message);
    console.error("Inventaris phase-two request failed", {
      type: error instanceof Error ? error.name : "unknown",
    });
    return fail(500, "Permintaan belum dapat diproses. Silakan coba lagi.");
  }
}

export { jsonHeaders };
