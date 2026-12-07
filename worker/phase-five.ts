import {
  authorize,
  checkDb,
  createServiceDb,
  fail,
  fieldUuid,
  HttpError,
  respond,
  type PhaseOneEnv,
  type Profile,
} from "./phase-one";

export interface DriveQueueMessage {
  body: { fotoId?: string };
  ack(): void;
  retry?(): void;
}

export interface DriveQueueBatch {
  messages: readonly DriveQueueMessage[];
}

type KamarNode = {
  id: string;
  kode: string;
  nama: string;
  drive_folder_id: string | null;
};

type SantriNode = {
  id: string;
  kode: string;
  nama: string;
  drive_folder_id: string | null;
  kamar: KamarNode | KamarNode[] | null;
};

type PakaianNode = {
  id: string;
  santri: SantriNode | SantriNode[] | null;
};

type FotoSyncRow = {
  id: string;
  r2_key: string;
  mime_type: string;
  status_upload: string;
  drive_file_id: string | null;
  pakaian: PakaianNode | PakaianNode[] | null;
};

const syncJobSelect =
  "id,foto_id,state,attempts,last_error,next_retry_at,created_at,updated_at,foto_pakaian(id,r2_key,mime_type,size_bytes,status_upload,drive_file_id,sync_status,pakaian(id,santri(id,kode,nama,kelas,kamar(id,kode,nama))))";

function unwrapOne<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null;
  return Array.isArray(value) ? (value[0] ?? null) : value;
}

function escapeDriveQuery(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

function truncateError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error ?? "Gagal menyinkronkan ke Google Drive.");
  const trimmed = message.trim() || "Gagal menyinkronkan ke Google Drive.";
  return trimmed.length > 500 ? `${trimmed.slice(0, 497)}...` : trimmed;
}

function nextRetryIso(minutes = 15): string {
  return new Date(Date.now() + minutes * 60_000).toISOString();
}

export function isDriveConfigured(env: PhaseOneEnv): boolean {
  return Boolean(
    env.GOOGLE_DRIVE_CLIENT_ID?.trim() &&
      env.GOOGLE_DRIVE_CLIENT_SECRET?.trim() &&
      env.GOOGLE_DRIVE_REFRESH_TOKEN?.trim() &&
      env.GOOGLE_DRIVE_ROOT_FOLDER_ID?.trim(),
  );
}

async function getGoogleAccessToken(env: PhaseOneEnv): Promise<string> {
  const params = new URLSearchParams({
    client_id: env.GOOGLE_DRIVE_CLIENT_ID!.trim(),
    client_secret: env.GOOGLE_DRIVE_CLIENT_SECRET!.trim(),
    refresh_token: env.GOOGLE_DRIVE_REFRESH_TOKEN!.trim(),
    grant_type: "refresh_token",
  });

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params.toString(),
  });

  if (!response.ok) {
    throw new Error(`OAuth Google Drive gagal (HTTP ${response.status}).`);
  }

  const data = (await response.json()) as { access_token?: string };
  if (!data.access_token) {
    throw new Error("Token akses Google Drive tidak diterima.");
  }
  return data.access_token;
}

async function ensureDriveFolder(
  accessToken: string,
  name: string,
  parentId: string,
  existingFolderId?: string | null,
): Promise<string> {
  if (existingFolderId) {
    const checkRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(existingFolderId)}?fields=id,trashed&supportsAllDrives=true`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      },
    );
    if (checkRes.ok) {
      const info = (await checkRes.json()) as { id?: string; trashed?: boolean };
      if (info.id && !info.trashed) {
        return info.id;
      }
    }
  }

  const query = `mimeType = 'application/vnd.google-apps.folder' and name = '${escapeDriveQuery(name)}' and '${escapeDriveQuery(parentId)}' in parents and trashed = false`;
  const searchUrl = new URL("https://www.googleapis.com/drive/v3/files");
  searchUrl.searchParams.set("q", query);
  searchUrl.searchParams.set("fields", "files(id,name)");
  searchUrl.searchParams.set("pageSize", "1");
  searchUrl.searchParams.set("supportsAllDrives", "true");
  searchUrl.searchParams.set("includeItemsFromAllDrives", "true");

  const searchRes = await fetch(searchUrl.toString(), {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!searchRes.ok) {
    throw new Error(`Gagal mencari folder Google Drive (HTTP ${searchRes.status}).`);
  }
  const searchData = (await searchRes.json()) as { files?: Array<{ id?: string }> };
  if (searchData.files?.[0]?.id) {
    return searchData.files[0].id;
  }

  const createRes = await fetch("https://www.googleapis.com/drive/v3/files?fields=id&supportsAllDrives=true", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      name,
      mimeType: "application/vnd.google-apps.folder",
      parents: [parentId],
    }),
  });

  if (!createRes.ok) {
    throw new Error(`Gagal membuat folder Google Drive (HTTP ${createRes.status}).`);
  }
  const created = (await createRes.json()) as { id?: string };
  if (!created.id) {
    throw new Error("ID folder Google Drive tidak dikembalikan.");
  }
  return created.id;
}

function buildMultipartBody(
  metadata: Record<string, unknown>,
  mimeType: string,
  bytes: Uint8Array,
  boundary: string,
): ArrayBuffer {
  const encoder = new TextEncoder();
  const preamble = encoder.encode(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`,
  );
  const epilogue = encoder.encode(`\r\n--${boundary}--`);

  const body = new Uint8Array(preamble.byteLength + bytes.byteLength + epilogue.byteLength);
  body.set(preamble, 0);
  body.set(bytes, preamble.byteLength);
  body.set(epilogue, preamble.byteLength + bytes.byteLength);
  return body.buffer;
}

// Hapus file salinan di Drive. Ponytail: sekali coba tanpa antrean retry; gagal hanya dicatat.
export async function deleteDriveFile(env: PhaseOneEnv, driveFileId: string | null): Promise<void> {
  if (!driveFileId || !isDriveConfigured(env)) return;
  const accessToken = await getGoogleAccessToken(env);
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveFileId)}?supportsAllDrives=true`,
    { method: "DELETE", headers: { Authorization: `Bearer ${accessToken}` } },
  );
  // 404 berarti sudah tidak ada di Drive; itu hasil yang diinginkan.
  if (!res.ok && res.status !== 404) {
    throw new Error(`Hapus file Drive gagal (HTTP ${res.status}).`);
  }
}

async function uploadFileToDrive(
  accessToken: string,
  params: {
    name: string;
    mimeType: string;
    parentId: string;
    bytes: Uint8Array;
    existingFileId?: string | null;
  },
): Promise<string> {
  const boundary = `inv_${crypto.randomUUID().replace(/-/g, "")}`;

  if (params.existingFileId) {
    const updateBody = buildMultipartBody(
      { name: params.name, mimeType: params.mimeType },
      params.mimeType,
      params.bytes,
      boundary,
    );
    const updateRes = await fetch(
      `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(params.existingFileId)}?uploadType=multipart&fields=id&supportsAllDrives=true`,
      {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": `multipart/related; boundary=${boundary}`,
        },
        body: updateBody,
      },
    );
    if (updateRes.ok) {
      const updated = (await updateRes.json()) as { id?: string };
      if (updated.id) return updated.id;
    } else if (updateRes.status !== 404) {
      throw new Error(`Gagal memperbarui berkas Google Drive (HTTP ${updateRes.status}).`);
    }
  }

  const createBody = buildMultipartBody(
    { name: params.name, mimeType: params.mimeType, parents: [params.parentId] },
    params.mimeType,
    params.bytes,
    boundary,
  );
  const createRes = await fetch(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id&supportsAllDrives=true",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": `multipart/related; boundary=${boundary}`,
      },
      body: createBody,
    },
  );
  if (!createRes.ok) {
    throw new Error(`Gagal mengunggah berkas ke Google Drive (HTTP ${createRes.status}).`);
  }
  const created = (await createRes.json()) as { id?: string };
  if (!created.id) {
    throw new Error("ID berkas Google Drive tidak dikembalikan.");
  }
  return created.id;
}

export async function enqueuePhotoSync(env: PhaseOneEnv, fotoId: string): Promise<void> {
  try {
    const db = createServiceDb(env);
    const { error: upsertError } = await db.from("sync_jobs").upsert(
      {
        foto_id: fotoId,
        state: "pending",
        last_error: null,
        next_retry_at: null,
      },
      { onConflict: "foto_id" },
    );
    if (upsertError) {
      console.error("Inventaris sync_jobs upsert failed", { code: upsertError.code });
    }

    const { error: fotoError } = await db
      .from("foto_pakaian")
      .update({ sync_status: "pending" })
      .eq("id", fotoId);
    if (fotoError) {
      console.error("Inventaris foto_pakaian sync_status reset failed", { code: fotoError.code });
    }
  } catch (error) {
    console.error("Inventaris enqueuePhotoSync db error", {
      type: error instanceof Error ? error.name : "unknown",
    });
  }

  try {
    await env.DRIVE_SYNC?.send({ fotoId });
  } catch (error) {
    console.error("Inventaris DRIVE_SYNC queue send failed", {
      type: error instanceof Error ? error.name : "unknown",
    });
  }
}

async function markSyncFailed(env: PhaseOneEnv, fotoId: string, message: string): Promise<void> {
  const db = createServiceDb(env);
  await db
    .from("sync_jobs")
    .update({
      state: "failed",
      last_error: message,
      next_retry_at: nextRetryIso(15),
    })
    .eq("foto_id", fotoId);

  await db.from("foto_pakaian").update({ sync_status: "failed" }).eq("id", fotoId);
}

export async function processSyncJob(env: PhaseOneEnv, fotoId: string): Promise<void> {
  const db = createServiceDb(env);
  const { data, error } = await db
    .from("foto_pakaian")
    .select(
      "id,r2_key,mime_type,status_upload,drive_file_id,pakaian:pakaian_id(id,santri:santri_id(id,kode,nama,drive_folder_id,kamar:kamar_id(id,kode,nama,drive_folder_id)))",
    )
    .eq("id", fotoId)
    .maybeSingle();

  if (error) {
    console.error("Inventaris processSyncJob load failed", { code: error.code });
    return;
  }

  const foto = data as FotoSyncRow | null;
  if (!foto || foto.status_upload !== "ready") {
    return;
  }

  const pakaian = unwrapOne(foto.pakaian);
  const santri = unwrapOne(pakaian?.santri);
  const kamar = unwrapOne(santri?.kamar);
  if (!pakaian || !santri || !kamar) {
    await markSyncFailed(env, fotoId, "Relasi pakaian, santri, atau kamar tidak ditemukan.");
    return;
  }

  const { data: existingJob } = await db
    .from("sync_jobs")
    .select("id,attempts")
    .eq("foto_id", fotoId)
    .maybeSingle();

  const nextAttempts = ((existingJob as { attempts?: number } | null)?.attempts ?? 0) + 1;
  await db.from("sync_jobs").upsert(
    {
      foto_id: fotoId,
      state: "processing",
      attempts: nextAttempts,
      last_error: null,
      next_retry_at: null,
    },
    { onConflict: "foto_id" },
  );

  if (!isDriveConfigured(env)) {
    await markSyncFailed(env, fotoId, "Kredensial Google Drive belum dikonfigurasi di server.");
    return;
  }

  try {
    if (!env.PHOTOS) {
      throw new Error("Penyimpanan foto R2 belum dikonfigurasi.");
    }

    const accessToken = await getGoogleAccessToken(env);
    const rootFolderId = env.GOOGLE_DRIVE_ROOT_FOLDER_ID!.trim();

    const kamarFolderName = `${kamar.kode} - ${kamar.nama}`;
    const kamarFolderId = await ensureDriveFolder(accessToken, kamarFolderName, rootFolderId, kamar.drive_folder_id);
    if (kamarFolderId !== kamar.drive_folder_id) {
      await db.from("kamar").update({ drive_folder_id: kamarFolderId }).eq("id", kamar.id);
    }

    const santriFolderName = `${santri.kode} - ${santri.nama}`;
    const santriFolderId = await ensureDriveFolder(
      accessToken,
      santriFolderName,
      kamarFolderId,
      santri.drive_folder_id,
    );
    if (santriFolderId !== santri.drive_folder_id) {
      await db.from("santri").update({ drive_folder_id: santriFolderId }).eq("id", santri.id);
    }

    const r2Object = await env.PHOTOS.get(foto.r2_key);
    if (!r2Object) {
      throw new Error("Berkas foto tidak ditemukan di penyimpanan R2.");
    }
    const bytes = new Uint8Array(await new Response(r2Object.body).arrayBuffer());
    const fileName = foto.r2_key.split("/").pop() || `${foto.id}`;

    const driveFileId = await uploadFileToDrive(accessToken, {
      name: fileName,
      mimeType: foto.mime_type,
      parentId: santriFolderId,
      bytes,
      existingFileId: foto.drive_file_id,
    });

    await db
      .from("foto_pakaian")
      .update({ drive_file_id: driveFileId, sync_status: "synced" })
      .eq("id", foto.id);

    await db
      .from("sync_jobs")
      .update({
        state: "succeeded",
        last_error: null,
        next_retry_at: null,
      })
      .eq("foto_id", foto.id);
  } catch (err) {
    await markSyncFailed(env, foto.id, truncateError(err));
  }
}

export async function handleDriveQueue(batch: DriveQueueBatch, env: PhaseOneEnv): Promise<void> {
  for (const msg of batch.messages) {
    const fotoId = msg.body?.fotoId;
    if (typeof fotoId === "string" && fotoId) {
      await processSyncJob(env, fotoId);
    }
    msg.ack();
  }
}

function requireAdmin(profile: Profile) {
  if (profile.role !== "admin") {
    throw new HttpError(403, "Tindakan ini hanya tersedia untuk admin.");
  }
}

async function listSyncJobs(env: PhaseOneEnv) {
  const db = createServiceDb(env);
  const states = ["pending", "processing", "succeeded", "failed"] as const;

  const [counts, jobsResult] = await Promise.all([
    Promise.all(
      states.map(async (state) => {
        const { count, error } = await db
          .from("sync_jobs")
          .select("id", { count: "exact", head: true })
          .eq("state", state);
        checkDb(error);
        return [state, count ?? 0] as const;
      }),
    ),
    db
      .from("sync_jobs")
      .select(syncJobSelect)
      .order("updated_at", { ascending: false })
      .order("id")
      .limit(100),
  ]);

  checkDb(jobsResult.error);

  const summary = {
    pending: 0,
    processing: 0,
    succeeded: 0,
    failed: 0,
  };
  for (const [state, count] of counts) {
    summary[state] = count;
  }

  const unqueued = await findUnqueuedPhotoIds(env);

  return respond({
    drive_configured: isDriveConfigured(env),
    summary,
    unqueued: unqueued.length,
    jobs: jobsResult.data ?? [],
  });
}

/** Foto siap (ready) yang belum tersinkron dan belum pernah masuk antrean sync_jobs. */
async function findUnqueuedPhotoIds(env: PhaseOneEnv): Promise<string[]> {
  const db = createServiceDb(env);
  const pageSize = 500;
  const photoIds: string[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await db
      .from("foto_pakaian")
      .select("id,drive_file_id")
      .eq("status_upload", "ready")
      .order("id")
      .range(from, from + pageSize - 1);
    checkDb(error);
    const rows = (data ?? []) as Array<{ id: string; drive_file_id: string | null }>;
    for (const row of rows) if (!row.drive_file_id) photoIds.push(row.id);
    if (rows.length < pageSize) break;
  }
  if (photoIds.length === 0) return [];

  const queued = new Set<string>();
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await db
      .from("sync_jobs")
      .select("foto_id")
      .order("id")
      .range(from, from + pageSize - 1);
    checkDb(error);
    const rows = (data ?? []) as Array<{ foto_id: string }>;
    for (const row of rows) queued.add(row.foto_id);
    if (rows.length < pageSize) break;
  }
  return photoIds.filter((id) => !queued.has(id));
}

async function backfillUnqueued(env: PhaseOneEnv) {
  const ids = await findUnqueuedPhotoIds(env);
  for (const fotoId of ids) {
    await enqueuePhotoSync(env, fotoId);
    if (!env.DRIVE_SYNC) {
      await processSyncJob(env, fotoId);
    }
  }
  return respond({ queued: ids.length });
}

async function retrySingleJob(env: PhaseOneEnv, idParam: string) {
  const jobId = fieldUuid(idParam);
  const db = createServiceDb(env);

  const { data: job, error } = await db
    .from("sync_jobs")
    .select("id,foto_id")
    .eq("id", jobId)
    .maybeSingle();
  checkDb(error);
  if (!job) {
    return fail(404, "Job sinkronisasi tidak ditemukan.");
  }

  await enqueuePhotoSync(env, job.foto_id);
  if (!env.DRIVE_SYNC) {
    await processSyncJob(env, job.foto_id);
  }

  const { data: updatedJob, error: reloadError } = await db
    .from("sync_jobs")
    .select(syncJobSelect)
    .eq("id", jobId)
    .maybeSingle();
  checkDb(reloadError);

  return respond(updatedJob);
}

async function retryFailedJobs(env: PhaseOneEnv) {
  const db = createServiceDb(env);
  const { data: failedJobs, error } = await db
    .from("sync_jobs")
    .select("id,foto_id")
    .eq("state", "failed")
    .order("updated_at", { ascending: false })
    .limit(500);
  checkDb(error);

  const jobs = (failedJobs ?? []) as Array<{ id: string; foto_id: string }>;
  for (const job of jobs) {
    await enqueuePhotoSync(env, job.foto_id);
    if (!env.DRIVE_SYNC) {
      await processSyncJob(env, job.foto_id);
    }
  }

  return respond({ retried: jobs.length });
}

export async function phaseFive(request: Request, pathname: string, env: PhaseOneEnv): Promise<Response | null> {
  const path = pathname.slice("/api/".length).split("/");
  if (path[0] !== "sync-jobs") {
    return null;
  }

  try {
    const { profile } = await authorize(request, env);
    requireAdmin(profile);

    if (path.length === 1 && request.method === "GET") {
      return await listSyncJobs(env);
    }
    if (path.length === 2 && path[1] === "retry-failed" && request.method === "POST") {
      return await retryFailedJobs(env);
    }
    if (path.length === 2 && path[1] === "backfill" && request.method === "POST") {
      return await backfillUnqueued(env);
    }
    if (path.length === 3 && path[2] === "retry" && request.method === "POST") {
      return await retrySingleJob(env, path[1]);
    }
    if (path.length > 3 || (path.length === 2 && path[1] !== "retry-failed" && path[1] !== "backfill") || (path.length === 3 && path[2] !== "retry")) {
      return fail(404, "Rute tidak ditemukan.");
    }
    return fail(405, "Metode tidak tersedia.");
  } catch (error) {
    if (error instanceof HttpError) return fail(error.status, error.message);
    console.error("Inventaris phase-five request failed", {
      type: error instanceof Error ? error.name : "unknown",
    });
    return fail(500, "Permintaan belum dapat diproses. Silakan coba lagi.");
  }
}
