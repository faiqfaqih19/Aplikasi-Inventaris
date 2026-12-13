import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";
import type {
  AdminDatabaseExtra, DatabaseAnomaly, DatabaseOverviewPayload, EnrichedCategory,
  EnrichedRoom, EnrichedStudent, ExportDatasetKind, InventoryRole, PendataanStatus,
  StudentDatabaseDetail, StudentDetailClothing, StudentDetailPhoto, StudentDetailVerification,
  TableMetaSummary,
} from "../src/lib/database-types";
import { authorize, checkDb, fail, fieldUuid, HttpError, respond, type PhaseOneEnv } from "./phase-one";

const pageSize = 500;
const roomFields = "id,kode,nama";
const studentFields = "id,kode,nama,kelas,kamar_id,status_pendataan,updated_at";
const categoryFields = "id,nama,aktif,batas_jumlah";
const clothingFields = "id,santri_id,kategori_id,warna,motif,ciri_khusus,status,created_at,updated_at,foto_pakaian(id,pakaian_id,mime_type,size_bytes,status_upload,sync_status,created_at)";
const verificationFields = "id,santri_id,verifier_id,status,catatan,created_at";

const emptyStatuses = (): Record<PendataanStatus, number> => ({
  belum_dimulai: 0, diproses: 0, menunggu_verifikasi: 0, perlu_perbaikan: 0, terverifikasi: 0,
});
const datasets = ["santri", "matriks", "pakaian", "anomali"] as const;

type Room = Pick<EnrichedRoom, "id" | "kode" | "nama">;
type Student = Pick<EnrichedStudent, "id" | "kode" | "nama" | "kelas" | "kamar_id" | "status_pendataan" | "updated_at">;
type Category = Pick<EnrichedCategory, "id" | "nama" | "aktif"> & { batas_jumlah: number | null };
type Clothing = Omit<StudentDetailClothing, "kategori_nama" | "foto_pakaian"> & { foto_pakaian: StudentDetailPhoto[] | null };
type Verification = Omit<StudentDetailVerification, "verifier_nama">;
type Staff = AdminDatabaseExtra["staff"][number];
type Assignment = { user_id: string; kamar_id: string };
type SyncJob = { id: string; foto_id: string; state: keyof AdminDatabaseExtra["sync_summary"] };
type Audit = Omit<AdminDatabaseExtra["recent_audits"][number], "actor_nama">;
type Profile = Awaited<ReturnType<typeof authorize>>["profile"];

async function listAll<T>(fetchPage: (from: number, to: number) => PromiseLike<{
  data: unknown[] | null; error: PostgrestError | null;
}>): Promise<T[]> {
  const rows: T[] = [];
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await fetchPage(offset, offset + pageSize - 1);
    checkDb(error);
    if (!data?.length) return rows;
    rows.push(...(data as T[]));
    if (data.length < pageSize) return rows;
  }
}

function groupBy<T>(rows: T[], key: (row: T) => string) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const id = key(row);
    const group = groups.get(id);
    if (group) group.push(row);
    else groups.set(id, [row]);
  }
  return groups;
}

function listClothing(db: SupabaseClient, studentId?: string) {
  return listAll<Clothing>((from, to) => {
    let query = db.from("pakaian").select(clothingFields).order("id");
    if (studentId) query = query.eq("santri_id", studentId);
    return query.range(from, to);
  });
}

function listCategories(db: SupabaseClient) {
  return listAll<Category>((from, to) => db.from("kategori_pakaian").select(categoryFields).order("nama").order("id").range(from, to));
}

function listVerifications(db: SupabaseClient, studentId?: string) {
  return listAll<Verification>((from, to) => {
    let query = db.from("verifikasi").select(verificationFields).order("created_at", { ascending: false }).order("id", { ascending: false });
    if (studentId) query = query.eq("santri_id", studentId);
    return query.range(from, to);
  });
}

const percentage = (n: number, total: number) => total ? Math.round(100 * n / total) : 0;
const photoBytes = (photos: StudentDetailPhoto[]) => photos.reduce((sum, photo) => sum + Number(photo.size_bytes ?? 0), 0);
const categoryCounts = (clothes: Clothing[]) => {
  const counts: Record<string, number> = Object.create(null);
  for (const item of clothes) if (item.status === "aktif") counts[item.kategori_id] = (counts[item.kategori_id] ?? 0) + 1;
  return counts;
};

function inventoryAccess(profile: Profile): InventoryRole {
  if (profile.role !== "admin" && profile.role !== "musyrifah" && profile.role !== "koordinator") throw new HttpError(403, "Akses rincian inventaris ditolak.");
  return profile.role;
}

async function readOverview(db: SupabaseClient, profile: Profile, forOverview: boolean, forAnomalies = false) {
  const role = inventoryAccess(profile);
  const admin = role === "admin";
  const needsAssignments = (forOverview || forAnomalies) && (admin || role === "musyrifah");
  const needsSync = admin && (forOverview || forAnomalies);
  const [rooms, students, categories, clothes, verifications, assignments, staffProfiles, jobs, auditResult] = await Promise.all([
    listAll<Room>((from, to) => db.from("kamar").select(roomFields).order("kode").order("id").range(from, to)),
    listAll<Student>((from, to) => db.from("santri").select(studentFields).order("kode").order("id").range(from, to)),
    listCategories(db),
    listClothing(db),
    forOverview ? listVerifications(db) : [],
    needsAssignments ? listAll<Assignment>((from, to) => db.from("penugasan_kamar").select("user_id,kamar_id").order("user_id").order("kamar_id").range(from, to)) : [],
    admin && forOverview ? listAll<Staff & { deleted_at: string | null }>((from, to) => db.from("profiles").select("user_id,nama,email,role,aktif,deleted_at").order("nama").order("user_id").range(from, to)) : [],
    needsSync ? listAll<SyncJob>((from, to) => db.from("sync_jobs").select("id,foto_id,state").order("id").range(from, to)) : [],
    admin && forOverview ? db.from("audit_log").select("id,actor_id,aksi,entity_type,entity_id,created_at,ringkasan", { count: "exact" })
      .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(50) : null,
  ]);
  if (auditResult) checkDb(auditResult.error);
  const audits = (auditResult?.data ?? []) as Audit[];
  const roomById = new Map(rooms.map((room) => [room.id, room]));
  const staffById = new Map(staffProfiles.map((person) => [person.user_id, person.nama]));
  const staff = staffProfiles.flatMap(({ deleted_at, ...person }) => deleted_at ? [] : [person]);
  const clothesByStudent = groupBy(clothes, (item) => item.santri_id);
  const clothesByCategory = groupBy(clothes, (item) => item.kategori_id);
  const assignmentsByRoom = groupBy(assignments, (item) => item.kamar_id);
  const latestByStudent = new Map<string, Verification>();
  for (const item of verifications) if (!latestByStudent.has(item.santri_id)) latestByStudent.set(item.santri_id, item);

  const santri: EnrichedStudent[] = students.map((student) => {
    const room = roomById.get(student.kamar_id);
    const items = clothesByStudent.get(student.id) ?? [];
    const active = items.filter((item) => item.status === "aktif");
    const photos = items.flatMap((item) => item.foto_pakaian ?? []);
    const counts = categoryCounts(active);
    const latest = latestByStudent.get(student.id);
    return {
      ...student, kamar_kode: room?.kode ?? "", kamar_nama: room?.nama ?? "",
      pakaian_aktif: active.length, pakaian_arsip: items.length - active.length,
      pakaian_tanpa_foto: active.filter((item) => !item.foto_pakaian?.some((photo) => photo.status_upload === "ready")).length,
      foto_ready: photos.filter((photo) => photo.status_upload === "ready").length,
      foto_pending: photos.filter((photo) => photo.status_upload === "pending").length,
      foto_failed: photos.filter((photo) => photo.status_upload === "failed").length,
      total_foto_bytes: photoBytes(photos), kategori_counts: counts, kategori_terisi: Object.keys(counts).length,
      siap_diajukan: (student.status_pendataan === "diproses" || student.status_pendataan === "perlu_perbaikan") &&
        active.length > 0 && active.every((item) => item.foto_pakaian?.some((photo) => photo.status_upload === "ready")),
      latest_verifikasi: latest ? {
        id: latest.id, status: latest.status, catatan: latest.catatan, created_at: latest.created_at,
        verifier_nama: latest.verifier_id ? staffById.get(latest.verifier_id) ?? null : null,
      } : null,
    };
  });
  const studentsByRoom = groupBy(santri, (student) => student.kamar_id);
  const studentById = new Map(santri.map((student) => [student.id, student]));
  const assignmentName = (userId: string) => staffById.get(userId) ?? (
    role === "musyrifah" && "user_id" in profile && profile.user_id === userId && "nama" in profile && typeof profile.nama === "string" ? profile.nama : ""
  );
  const kamar: EnrichedRoom[] = rooms.map((room) => {
    const residents = studentsByRoom.get(room.id) ?? [];
    const breakdown = emptyStatuses();
    let pakaian_aktif = 0, foto_ready = 0, total_bytes = 0;
    for (const student of residents) {
      breakdown[student.status_pendataan]++;
      pakaian_aktif += student.pakaian_aktif;
      foto_ready += student.foto_ready;
      total_bytes += student.total_foto_bytes;
    }
    return {
      ...room, ...breakdown, total_santri: residents.length, pakaian_aktif, foto_ready, total_bytes,
      musyrifah_names: [...new Set((assignmentsByRoom.get(room.id) ?? []).map((item) => assignmentName(item.user_id)).filter(Boolean))],
      completion_pct: percentage(breakdown.terverifikasi, residents.length),
    };
  });
  const kategori: EnrichedCategory[] = categories.map((category) => {
    const items = clothesByCategory.get(category.id) ?? [];
    const active = items.filter((item) => item.status === "aktif");
    const covered = new Set(active.map((item) => item.santri_id)).size;
    return { ...category, pakaian_aktif: active.length, pakaian_arsip: items.length - active.length, santri_covered: covered, coverage_pct: percentage(covered, santri.length) };
  });

  const anomalies: DatabaseAnomaly[] = [];
  const studentContext = (student: EnrichedStudent) => ({
    santri_id: student.id, santri_nama: student.nama, santri_kode: student.kode,
    kamar_id: student.kamar_id, kamar_nama: student.kamar_nama,
  });
  if (forOverview || forAnomalies) {
    for (const student of santri) {
      const add = (type: DatabaseAnomaly["type"], severity: DatabaseAnomaly["severity"], title: string, detail: string) => {
        anomalies.push({ id: `${type}:${student.id}`, type, severity, title, detail, ...studentContext(student) });
      };
      if (student.status_pendataan === "perlu_perbaikan") add("perlu_perbaikan", "high", "Perlu perbaikan", student.latest_verifikasi?.catatan ?? "Pendataan perlu diperbaiki.");
      if (student.pakaian_tanpa_foto) add("pakaian_tanpa_foto", "medium", "Pakaian tanpa foto", `${student.pakaian_tanpa_foto} pakaian aktif belum memiliki foto.`);
      if (student.foto_failed || student.foto_pending) add("foto_bermasalah", student.foto_failed ? "high" : "medium", "Foto bermasalah", `${student.foto_failed} unggahan gagal, ${student.foto_pending} menunggu unggahan.`);
      if (student.siap_diajukan) add("siap_diajukan", "info", "Siap diajukan", "Semua pakaian aktif sudah memiliki foto siap.");
      if (student.status_pendataan === "belum_dimulai") add("belum_terdata", "medium", "Belum terdata", "Pendataan belum dimulai.");
      if (student.status_pendataan === "menunggu_verifikasi") add("menunggu_verifikasi", "info", "Menunggu verifikasi", "Pendataan sudah diajukan untuk verifikasi.");
    }
    if (admin) {
      for (const room of rooms) if (!assignmentsByRoom.has(room.id)) anomalies.push({
        id: `kamar_tanpa_musyrifah:${room.id}`, type: "kamar_tanpa_musyrifah", severity: "medium",
        title: "Kamar tanpa musyrifah", detail: "Tidak ada penugasan untuk kamar ini.", kamar_id: room.id, kamar_nama: room.nama,
      });
    }
  }
  const photoOwners = new Map<string, string>();
  const photos = clothes.flatMap((item) => {
    const entries = item.foto_pakaian ?? [];
    for (const photo of entries) photoOwners.set(photo.id, item.santri_id);
    return entries;
  });
  const sync_summary: AdminDatabaseExtra["sync_summary"] = { pending: 0, processing: 0, succeeded: 0, failed: 0 };
  for (const job of jobs) {
    sync_summary[job.state]++;
  }
  if (sync_summary.failed > 0) {
    anomalies.push({
      id: "sync_gagal:summary",
      type: "sync_gagal",
      severity: "medium",
      title: "Sinkronisasi arsip Google Drive tertunda",
      detail: `${sync_summary.failed} foto menunggu sinkronisasi Drive (tetap tersimpan aman di R2 privat).`,
    });
  }

  const status_breakdown = emptyStatuses();
  for (const student of students) status_breakdown[student.status_pendataan]++;
  const tables_meta: TableMetaSummary[] = [];
  const roomScope = role === "musyrifah" ? "Kamar tugas Anda (RLS)." : "Seluruh kamar yang dapat diakses (RLS).";
  const meta = (table: string, label: string, row_count: number, description: string, scope_note = roomScope) => {
    tables_meta.push({ table, label, row_count, description, scope_note });
  };
  meta("kamar", "Kamar", rooms.length, "Daftar kamar santri.");
  meta("santri", "Santri", students.length, "Data santri dan status pendataan.");
  meta("kategori_pakaian", "Kategori pakaian", categories.length, "Referensi kategori pakaian.", "Kategori yang dapat dibaca (RLS).");
  meta("pakaian", "Pakaian", clothes.length, "Inventaris pakaian aktif dan arsip.");
  meta("foto_pakaian", "Foto pakaian", photos.length, "Metadata foto inventaris.");
  meta("verifikasi", "Verifikasi", verifications.length, "Riwayat hasil verifikasi pendataan.");
  if (needsAssignments) meta("penugasan_kamar", "Penugasan kamar", assignments.length, "Penugasan musyrifah ke kamar.");
  if (admin && forOverview) {
    meta("profiles", "Profil pengguna", staff.length, "Akun staf dan perannya.", "Khusus admin.");
    meta("sync_jobs", "Pekerjaan sinkronisasi", jobs.length, "Antrian sinkronisasi foto.", "Khusus admin.");
    meta("audit_log", "Log audit", auditResult?.count ?? audits.length, "Riwayat aktivitas; 50 terbaru ditampilkan.", "Khusus admin.");
  }
  const payload: DatabaseOverviewPayload = {
    role, generated_at: new Date().toISOString(), kamar, kategori, santri, anomalies, tables_meta,
    summary: {
      total_kamar: rooms.length, total_santri: students.length, total_kategori_aktif: categories.filter((c) => c.aktif).length,
      total_pakaian_aktif: clothes.filter((item) => item.status === "aktif").length,
      total_pakaian_arsip: clothes.filter((item) => item.status === "diarsipkan").length,
      total_foto_ready: photos.filter((photo) => photo.status_upload === "ready").length,
      total_foto_pending: photos.filter((photo) => photo.status_upload === "pending").length,
      total_foto_failed: photos.filter((photo) => photo.status_upload === "failed").length,
      total_foto_bytes: photoBytes(photos), total_verifikasi: verifications.length, status_breakdown,
    },
  };
  if (admin && forOverview) payload.admin_extra = {
    staff,
    assignments: assignments.map((item) => ({ ...item, musyrifah_nama: assignmentName(item.user_id), kamar_nama: roomById.get(item.kamar_id)?.nama ?? "" })),
    sync_summary,
    recent_audits: audits.map((item) => ({ ...item, actor_nama: item.actor_id ? staffById.get(item.actor_id) ?? null : null })),
  };
  return { payload, clothes };
}

async function readStudentDetail(db: SupabaseClient, role: InventoryRole, studentId: string): Promise<Response> {
  const { data, error } = await db.from("santri").select(`${studentFields},created_at`).eq("id", studentId).maybeSingle();
  checkDb(error);
  if (!data) return fail(404, "Data santri tidak ditemukan atau Anda tidak memiliki akses ke kamar tersebut.");
  const student = data as Student & { created_at: string };
  const [roomResult, clothes, categories, verifications] = await Promise.all([
    db.from("kamar").select(roomFields).eq("id", student.kamar_id).maybeSingle(),
    listClothing(db, studentId), listCategories(db), listVerifications(db, studentId),
  ]);
  checkDb(roomResult.error);
  const names = new Map<string, string>();
  if (role === "admin") {
    const ids = [...new Set(verifications.flatMap((item) => item.verifier_id ? [item.verifier_id] : []))];
    for (let offset = 0; offset < ids.length; offset += 100) {
      const { data: people, error: profileError } = await db.from("profiles").select("user_id,nama").in("user_id", ids.slice(offset, offset + 100));
      checkDb(profileError);
      for (const person of people ?? []) names.set(person.user_id, person.nama);
    }
  }
  const categoryById = new Map(categories.map((category) => [category.id, category.nama]));
  const counts = categoryCounts(clothes);
  const detail: StudentDatabaseDetail = {
    santri: { ...student, kamar_kode: roomResult.data?.kode ?? "", kamar_nama: roomResult.data?.nama ?? "" },
    storage_bytes: photoBytes(clothes.flatMap((item) => item.foto_pakaian ?? [])),
    pakaian: clothes.map((item) => ({ ...item, kategori_nama: categoryById.get(item.kategori_id) ?? "", foto_pakaian: item.foto_pakaian ?? [] })),
    verifikasi: verifications.map((item) => ({ ...item, verifier_nama: item.verifier_id ? names.get(item.verifier_id) ?? null : null })),
    kategori_checklist: categories.filter((category) => category.aktif).map((category) => ({ kategori_id: category.id, nama: category.nama, count: counts[category.id] ?? 0 })),
  };
  return respond(detail);
}

type CsvCell = string | number | boolean | null | undefined;
function csvCell(value: CsvCell): string {
  const raw = String(value ?? "");
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

async function exportDataset(request: Request, db: SupabaseClient, profile: Profile): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const kind = params.get("dataset") ?? "santri";
  const dataset: ExportDatasetKind | undefined = datasets.find((item) => item === kind);
  if (!dataset) throw new HttpError(400, "Jenis dataset ekspor tidak valid.");
  const roomParam = params.get("kamar_id");
  const roomId = roomParam === null ? null : fieldUuid(roomParam);
  const status = params.get("status");
  if (status !== null && !Object.prototype.hasOwnProperty.call(emptyStatuses(), status)) throw new HttpError(400, "Status pendataan tidak valid.");

  const { payload, clothes } = await readOverview(db, profile, false, dataset === "anomali");
  const students = payload.santri.filter((student) => (roomId === null || student.kamar_id === roomId) && (status === null || student.status_pendataan === status));
  const studentById = new Map(students.map((student) => [student.id, student]));
  const studentHeader = ["kode", "nama", "kelas", "kamar_kode", "kamar_nama", "status_pendataan"];
  const studentRow = (student: EnrichedStudent): CsvCell[] => [student.kode, student.nama, student.kelas, student.kamar_kode, student.kamar_nama, student.status_pendataan];
  let rows: CsvCell[][];
  switch (dataset) {
    case "santri":
      rows = [[...studentHeader, "pakaian_aktif", "pakaian_arsip", "pakaian_tanpa_foto", "foto_ready", "foto_pending", "foto_failed", "total_foto_bytes", "updated_at"],
        ...students.map((s) => [...studentRow(s), s.pakaian_aktif, s.pakaian_arsip, s.pakaian_tanpa_foto, s.foto_ready, s.foto_pending, s.foto_failed, s.total_foto_bytes, s.updated_at])];
      break;
    case "matriks": {
      const categories = payload.kategori.filter((category) => category.aktif);
      rows = [[...studentHeader, ...categories.map((category) => category.nama), "kategori_terisi", "pakaian_aktif"],
        ...students.map((s) => [...studentRow(s), ...categories.map((category) => s.kategori_counts[category.id] ?? 0),
          categories.filter((category) => (s.kategori_counts[category.id] ?? 0) > 0).length, s.pakaian_aktif])];
      break;
    }
    case "pakaian": {
      const names = new Map(payload.kategori.map((category) => [category.id, category.nama]));
      rows = [[...studentHeader, "pakaian_id", "kategori", "warna", "motif", "ciri_khusus", "status_pakaian", "jumlah_foto", "foto_ready", "total_foto_bytes", "created_at", "updated_at"]];
      for (const item of clothes) {
        const student = studentById.get(item.santri_id);
        if (!student) continue;
        const photos = item.foto_pakaian ?? [];
        rows.push([...studentRow(student), item.id, names.get(item.kategori_id), item.warna, item.motif, item.ciri_khusus,
          item.status, photos.length, photos.filter((photo) => photo.status_upload === "ready").length, photoBytes(photos), item.created_at, item.updated_at]);
      }
      break;
    }
    case "anomali":
      rows = [["id", "type", "severity", "title", "detail", "santri_id", "santri_kode", "santri_nama", "kamar_id", "kamar_nama", "status_pendataan"]];
      for (const item of payload.anomalies) {
        if (roomId !== null && item.kamar_id !== roomId) continue;
        const student = item.santri_id ? studentById.get(item.santri_id) : undefined;
        if (status !== null && !student) continue;
        rows.push([item.id, item.type, item.severity, item.title, item.detail, item.santri_id, item.santri_kode, item.santri_nama, item.kamar_id, item.kamar_nama, student?.status_pendataan]);
      }
      break;
  }
  return new Response("\uFEFF" + rows.map((row) => row.map(csvCell).join(",")).join("\r\n"), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="database-${dataset}.csv"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function phaseSeven(request: Request, pathname: string, env: PhaseOneEnv): Promise<Response | null> {
  if (!pathname.startsWith("/api/database/")) return null;
  if (request.method !== "GET") return fail(405, "Metode tidak tersedia.");
  const route = pathname.slice("/api/database/".length);
  const studentDetail = /^santri\/([^/]+)\/detail$/.exec(route);
  if (route !== "overview" && route !== "export" && !studentDetail) return null;
  try {
    const { db, profile } = await authorize(request, env);
    if (studentDetail) return await readStudentDetail(db, inventoryAccess(profile), fieldUuid(studentDetail[1]));
    if (route === "export") return await exportDataset(request, db, profile);
    const { payload } = await readOverview(db, profile, true);
    return respond(payload);
  } catch (error) {
    if (error instanceof HttpError) return fail(error.status, error.message);
    console.error("Inventaris phase-seven request failed", { type: error instanceof Error ? error.name : "unknown" });
    return fail(500, "Permintaan belum dapat diproses. Silakan coba lagi.");
  }
}
