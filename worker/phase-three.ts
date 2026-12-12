import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";
import {
  authorize,
  checkDb,
  fail,
  fieldUuid,
  HttpError,
  readBody,
  respond,
  type PhaseOneEnv,
  type Profile,
} from "./phase-one";

const pageSize = 500;
const searchLimit = 200;
const auditLimit = 100;
const clothingStatuses = ["aktif", "diarsipkan"] as const;
const verifyStatuses = ["disetujui", "perlu_perbaikan"] as const;

type SantriRow = {
  id: string;
  kamar_id: string;
  status_pendataan:
    | "belum_dimulai"
    | "diproses"
    | "menunggu_verifikasi"
    | "perlu_perbaikan"
    | "terverifikasi";
};

type KamarRow = {
  id: string;
  kode: string;
  nama: string;
};

type PakaianDashboardRow = {
  id: string;
  santri_id: string;
  status: string;
  foto_pakaian: Array<{ id: string; status_upload: string }> | null;
};

type SearchSantriRef = {
  id: string;
  kode: string;
  nama: string;
  kelas: string;
  kamar_id: string;
  status_pendataan: string;
};

type PakaianSearchRow = {
  id: string;
  santri_id: string;
  kategori_id: string;
  warna: string | null;
  warna_ai: string | null;
  motif: string | null;
  ciri_khusus: string | null;
  status: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  santri: SearchSantriRef | SearchSantriRef[];
  foto_pakaian: Array<{
    id: string;
    pakaian_id: string;
    mime_type: string;
    size_bytes: number;
    status_upload: string;
    sync_status: string;
    created_at: string;
  }> | null;
};

function checkRpcDb(error: PostgrestError | null): void {
  if (!error) return;
  if (error.code === "P0002") {
    throw new HttpError(404, error.message || "Data santri tidak ditemukan.");
  }
  if (error.code === "22023" && error.message) {
    throw new HttpError(400, error.message);
  }
  checkDb(error);
}

function requireSubmitter(profile: Profile) {
  if (profile.role !== "admin" && profile.role !== "musyrifah") {
    throw new HttpError(403, "Hanya admin atau musyrifah yang dapat mengajukan verifikasi.");
  }
}

function requireVerifier(profile: Profile) {
  if (profile.role !== "admin" && profile.role !== "koordinator") {
    throw new HttpError(403, "Hanya admin atau koordinator yang dapat memverifikasi santri.");
  }
}

function requireAdmin(profile: Profile) {
  if (profile.role !== "admin") {
    throw new HttpError(403, "Tindakan ini hanya tersedia untuk admin.");
  }
}

function optionalNote(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string" || value.includes("\0")) {
    throw new HttpError(400, "Catatan verifikasi tidak valid.");
  }
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > 1000) {
    throw new HttpError(400, "Catatan verifikasi maksimal 1000 karakter.");
  }
  return trimmed;
}

async function listAll<T>(
  fetchPage: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: PostgrestError | null }>,
): Promise<T[]> {
  const rows: T[] = [];
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await fetchPage(offset, offset + pageSize - 1);
    checkDb(error);
    if (!data?.length) return rows;
    rows.push(...(data as T[]));
    if (data.length < pageSize) return rows;
  }
}

async function handleDashboard(request: Request, path: string[], db: SupabaseClient, profile: Profile) {
  if (path.length !== 1) return fail(404, "Rute tidak ditemukan.");
  if (request.method !== "GET") return fail(405, "Metode tidak tersedia.");

  // Koordinator hanya menerima agregat per kamar dari RPC; tabel sensitif tidak dapat dibaca langsung.
  if (profile.role === "koordinator") {
    const { data, error } = await db.rpc("dashboard_progress");
    checkRpcDb(error);
    return respond(data);
  }

  const [santriList, kamarList, pakaianList] = await Promise.all([
    listAll<SantriRow>((from, to) =>
      db.from("santri").select("id,kamar_id,status_pendataan").order("id").range(from, to),
    ),
    listAll<KamarRow>((from, to) =>
      db.from("kamar").select("id,kode,nama").order("kode").order("id").range(from, to),
    ),
    listAll<PakaianDashboardRow>((from, to) =>
      db
        .from("pakaian")
        .select("id,santri_id,status,foto_pakaian(id,status_upload)")
        .order("id")
        .range(from, to),
    ),
  ]);

  const totals = {
    santri: santriList.length,
    belum_dimulai: 0,
    diproses: 0,
    menunggu_verifikasi: 0,
    perlu_perbaikan: 0,
    terverifikasi: 0,
    pakaian_aktif: 0,
    foto_siap: 0,
  };

  const roomMap = new Map<
    string,
    {
      id: string;
      kode: string;
      nama: string;
      total_santri: number;
      santri_terdata: number;
      santri_difoto: number;
      terverifikasi: number;
      menunggu_verifikasi: number;
      perlu_perbaikan: number;
      diproses: number;
      belum_dimulai: number;
    }
  >();

  for (const room of kamarList) {
    roomMap.set(room.id, {
      id: room.id,
      kode: room.kode,
      nama: room.nama,
      total_santri: 0,
      santri_terdata: 0,
      santri_difoto: 0,
      terverifikasi: 0,
      menunggu_verifikasi: 0,
      perlu_perbaikan: 0,
      diproses: 0,
      belum_dimulai: 0,
    });
  }

  const recorded = new Set(pakaianList.filter(p => p.status === "aktif").map(p => p.santri_id));
  const photographed = new Set(
    pakaianList
      .filter(p => p.status === "aktif" && Array.isArray(p.foto_pakaian) && p.foto_pakaian.some(f => f.status_upload === "ready"))
      .map(p => p.santri_id),
  );
  for (const s of santriList) {
    if (s.status_pendataan in totals) {
      totals[s.status_pendataan] += 1;
    }
    const roomStats = roomMap.get(s.kamar_id);
    if (roomStats) {
      roomStats.total_santri += 1;
      if (recorded.has(s.id)) roomStats.santri_terdata += 1;
      if (photographed.has(s.id)) roomStats.santri_difoto += 1;
      if (s.status_pendataan in roomStats) {
        roomStats[s.status_pendataan] += 1;
      }
    }
  }

  for (const p of pakaianList) {
    if (p.status === "aktif") {
      totals.pakaian_aktif += 1;
    }
    if (Array.isArray(p.foto_pakaian)) {
      for (const f of p.foto_pakaian) {
        if (f.status_upload === "ready") {
          totals.foto_siap += 1;
        }
      }
    }
  }

  return respond({
    totals,
    rooms: Array.from(roomMap.values()),
  });
}

async function handleSantriSubmit(request: Request, santriIdRaw: string, db: SupabaseClient, profile: Profile) {
  if (request.method !== "POST") return fail(405, "Metode tidak tersedia.");
  requireSubmitter(profile);
  const id = fieldUuid(santriIdRaw);

  const { data, error } = await db.rpc("submit_santri_verification", { p_santri_id: id });
  checkRpcDb(error);
  return respond(data);
}

async function handleSantriVerify(request: Request, santriIdRaw: string, db: SupabaseClient, profile: Profile) {
  if (request.method !== "POST") return fail(405, "Metode tidak tersedia.");
  requireVerifier(profile);
  const id = fieldUuid(santriIdRaw);

  const body = await readBody(request);
  const status = body.status;
  if (typeof status !== "string" || !verifyStatuses.some((s) => s === status)) {
    throw new HttpError(400, "Status verifikasi harus disetujui atau perlu_perbaikan.");
  }
  const catatan = optionalNote(body.catatan);
  if (status === "perlu_perbaikan" && !catatan) {
    throw new HttpError(400, "Catatan perbaikan wajib diisi.");
  }

  const { data, error } = await db.rpc("verify_santri", {
    p_santri_id: id,
    p_status: status,
    p_catatan: catatan ?? null,
  });
  checkRpcDb(error);
  return respond(data);
}

async function handleVerifikasi(request: Request, path: string[], db: SupabaseClient) {
  if (path.length !== 1) return fail(404, "Rute tidak ditemukan.");
  if (request.method !== "GET") return fail(405, "Metode tidak tersedia.");

  const url = new URL(request.url);
  const santriIdParam = url.searchParams.get("santri_id");
  const santriId = santriIdParam ? fieldUuid(santriIdParam) : null;

  const rows = await listAll((from, to) => {
    let query = db
      .from("verifikasi")
      .select("id,santri_id,verifier_id,status,catatan,created_at")
      .order("created_at", { ascending: false })
      .order("id");
    if (santriId) query = query.eq("santri_id", santriId);
    return query.range(from, to);
  });

  return respond(rows);
}

async function handlePakaianSearch(request: Request, db: SupabaseClient) {
  if (request.method !== "GET") return fail(405, "Metode tidak tersedia.");

  const url = new URL(request.url);
  const qRaw = url.searchParams.get("q");
  const q = qRaw ? qRaw.trim().toLowerCase() : "";
  const kamarIdParam = url.searchParams.get("kamar_id");
  const kategoriIdParam = url.searchParams.get("kategori_id");
  const statusParam = url.searchParams.get("status");

  const kamarId = kamarIdParam ? fieldUuid(kamarIdParam) : null;
  const kategoriId = kategoriIdParam ? fieldUuid(kategoriIdParam) : null;
  let statusFilter: string | null = null;
  if (statusParam) {
    if (!clothingStatuses.some((s) => s === statusParam)) {
      throw new HttpError(400, "Status pakaian tidak valid.");
    }
    statusFilter = statusParam;
  }

  const selectCols =
    "id,santri_id,kategori_id,warna,warna_ai,motif,ciri_khusus,status,created_by,created_at,updated_at,santri!inner(id,kode,nama,kelas,kamar_id,status_pendataan),foto_pakaian(id,pakaian_id,mime_type,size_bytes,status_upload,sync_status,created_at)";

  const rows = await listAll<PakaianSearchRow>((from, to) =>
    db
      .from("pakaian")
      .select(selectCols)
      .order("created_at", { ascending: false })
      .order("id")
      .range(from, to),
  );

  const matched: PakaianSearchRow[] = [];
  for (const row of rows) {
    if (statusFilter && row.status !== statusFilter) continue;
    if (kategoriId && row.kategori_id !== kategoriId) continue;

    const santriObj = Array.isArray(row.santri) ? row.santri[0] : row.santri;
    if (!santriObj) continue;
    if (kamarId && santriObj.kamar_id !== kamarId) continue;

    if (q) {
      const haystacks = [row.warna, row.warna_ai, row.motif, row.ciri_khusus, santriObj.nama, santriObj.kode];
      const hits = haystacks.some((val) => typeof val === "string" && val.toLowerCase().includes(q));
      if (!hits) continue;
    }

    matched.push(row);
    if (matched.length >= searchLimit) break;
  }

  return respond(matched);
}

async function handleAudit(request: Request, path: string[], db: SupabaseClient, profile: Profile) {
  if (path.length !== 1) return fail(404, "Rute tidak ditemukan.");
  if (request.method !== "GET") return fail(405, "Metode tidak tersedia.");
  requireAdmin(profile);

  const { data, error } = await db
    .from("audit_log")
    .select("id,actor_id,aksi,entity_type,entity_id,created_at,ringkasan")
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(auditLimit);
  checkDb(error);

  return respond(data ?? []);
}

export async function phaseThree(request: Request, pathname: string, env: PhaseOneEnv): Promise<Response | null> {
  const path = pathname.slice("/api/".length).split("/");
  const name = path[0];

  const isDashboard = name === "dashboard";
  const isSantriAction =
    name === "santri" && path.length === 3 && (path[2] === "submit" || path[2] === "verify");
  const isVerifikasi = name === "verifikasi";
  const isPakaianSearch = name === "pakaian" && path.length === 2 && path[1] === "search";
  const isAudit = name === "audit";

  if (!isDashboard && !isSantriAction && !isVerifikasi && !isPakaianSearch && !isAudit) {
    return null;
  }

  try {
    const { db, profile } = await authorize(request, env);
    if (isDashboard) return await handleDashboard(request, path, db, profile);
    if (isSantriAction && path[2] === "submit") return await handleSantriSubmit(request, path[1], db, profile);
    if (isSantriAction && path[2] === "verify") return await handleSantriVerify(request, path[1], db, profile);
    if (isVerifikasi) return await handleVerifikasi(request, path, db);
    if (isPakaianSearch) return await handlePakaianSearch(request, db);
    if (isAudit) return await handleAudit(request, path, db, profile);
    return fail(404, "Rute tidak ditemukan.");
  } catch (error) {
    if (error instanceof HttpError) return fail(error.status, error.message);
    console.error("Inventaris phase-three request failed", {
      type: error instanceof Error ? error.name : "unknown",
    });
    return fail(500, "Permintaan belum dapat diproses. Silakan coba lagi.");
  }
}
