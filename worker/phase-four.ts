import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";
import {
  authorize,
  checkDb,
  fail,
  fieldUuid,
  HttpError,
  type PhaseOneEnv,
  type Profile,
} from "./phase-one";

const pageSize = 500;
const pendataanStatuses = [
  "belum_dimulai",
  "diproses",
  "menunggu_verifikasi",
  "perlu_perbaikan",
  "terverifikasi",
] as const;

type SantriExportRow = {
  id: string;
  kode: string;
  nama: string;
  kelas: string;
  kamar_id: string;
  status_pendataan: string;
};

type KamarRow = {
  id: string;
  kode: string;
  nama: string;
};

type PakaianExportRow = {
  id: string;
  santri_id: string;
  status: string;
  foto_pakaian: Array<{ id: string; status_upload: string }> | null;
};

function requireExporter(profile: Profile) {
  if (profile.role !== "admin" && profile.role !== "koordinator") {
    throw new HttpError(403, "Ekspor CSV hanya tersedia untuk admin atau koordinator.");
  }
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

function csvCell(value: string | number): string {
  const raw = String(value ?? "");
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

async function handleExportCsv(request: Request, db: SupabaseClient, profile: Profile): Promise<Response> {
  if (request.method !== "GET") return fail(405, "Metode tidak tersedia.");
  requireExporter(profile);

  const url = new URL(request.url);
  const kamarIdParam = url.searchParams.get("kamar_id");
  const statusParam = url.searchParams.get("status");

  const kamarId = kamarIdParam ? fieldUuid(kamarIdParam) : null;
  let statusFilter: string | null = null;
  if (statusParam) {
    if (!pendataanStatuses.some((s) => s === statusParam)) {
      throw new HttpError(400, "Status pendataan tidak valid.");
    }
    statusFilter = statusParam;
  }

  const [santriList, kamarList, pakaianList] = await Promise.all([
    listAll<SantriExportRow>((from, to) => {
      let query = db
        .from("santri")
        .select("id,kode,nama,kelas,kamar_id,status_pendataan")
        .order("kode")
        .order("id");
      if (kamarId) query = query.eq("kamar_id", kamarId);
      if (statusFilter) query = query.eq("status_pendataan", statusFilter);
      return query.range(from, to);
    }),
    listAll<KamarRow>((from, to) =>
      db.from("kamar").select("id,kode,nama").order("kode").order("id").range(from, to),
    ),
    listAll<PakaianExportRow>((from, to) =>
      db
        .from("pakaian")
        .select("id,santri_id,status,foto_pakaian(id,status_upload)")
        .order("id")
        .range(from, to),
    ),
  ]);

  const roomMap = new Map<string, KamarRow>();
  for (const room of kamarList) {
    roomMap.set(room.id, room);
  }

  const countsBySantri = new Map<string, { aktif: number; fotoSiap: number }>();
  for (const p of pakaianList) {
    let counts = countsBySantri.get(p.santri_id);
    if (!counts) {
      counts = { aktif: 0, fotoSiap: 0 };
      countsBySantri.set(p.santri_id, counts);
    }
    if (p.status === "aktif") {
      counts.aktif += 1;
    }
    if (Array.isArray(p.foto_pakaian)) {
      for (const f of p.foto_pakaian) {
        if (f.status_upload === "ready") {
          counts.fotoSiap += 1;
        }
      }
    }
  }

  const header = [
    "kode",
    "nama",
    "kelas",
    "kamar_kode",
    "kamar_nama",
    "status_pendataan",
    "jumlah_pakaian_aktif",
    "jumlah_foto_siap",
  ].join(",");

  const lines = [header];
  for (const s of santriList) {
    const room = roomMap.get(s.kamar_id);
    const counts = countsBySantri.get(s.id) ?? { aktif: 0, fotoSiap: 0 };
    lines.push(
      [
        csvCell(s.kode),
        csvCell(s.nama),
        csvCell(s.kelas),
        csvCell(room?.kode ?? ""),
        csvCell(room?.nama ?? ""),
        csvCell(s.status_pendataan),
        csvCell(counts.aktif),
        csvCell(counts.fotoSiap),
      ].join(","),
    );
  }

  const csvBody = "\uFEFF" + lines.join("\r\n");

  return new Response(csvBody, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="rekap-inventaris-santri.csv"',
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function phaseFour(request: Request, pathname: string, env: PhaseOneEnv): Promise<Response | null> {
  const path = pathname.slice("/api/".length).split("/");
  const isExportCsv = path[0] === "export" && path.length === 2 && path[1] === "csv";
  if (!isExportCsv) return null;

  try {
    const { db, profile } = await authorize(request, env);
    return await handleExportCsv(request, db, profile);
  } catch (error) {
    if (error instanceof HttpError) return fail(error.status, error.message);
    console.error("Inventaris phase-four request failed", {
      type: error instanceof Error ? error.name : "unknown",
    });
    return fail(500, "Permintaan belum dapat diproses. Silakan coba lagi.");
  }
}
