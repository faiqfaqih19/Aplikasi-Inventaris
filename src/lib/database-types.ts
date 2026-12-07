export type InventoryRole = "admin" | "koordinator" | "musyrifah";

export type PendataanStatus =
  | "belum_dimulai"
  | "diproses"
  | "menunggu_verifikasi"
  | "perlu_perbaikan"
  | "terverifikasi";

export type ApiFn = <T>(path: string, options?: RequestInit) => Promise<T>;

export type LatestVerificationSummary = {
  id: string;
  status: "disetujui" | "perlu_perbaikan";
  catatan: string | null;
  created_at: string;
  verifier_nama: string | null;
};

export type EnrichedStudent = {
  id: string;
  kode: string;
  nama: string;
  kelas: string;
  kamar_id: string;
  kamar_kode: string;
  kamar_nama: string;
  status_pendataan: PendataanStatus;
  updated_at: string;
  pakaian_aktif: number;
  pakaian_arsip: number;
  pakaian_tanpa_foto: number;
  foto_ready: number;
  foto_pending: number;
  foto_failed: number;
  total_foto_bytes: number;
  kategori_counts: Record<string, number>;
  kategori_terisi: number;
  siap_diajukan: boolean;
  latest_verifikasi: LatestVerificationSummary | null;
};

export type EnrichedRoom = {
  id: string;
  kode: string;
  nama: string;
  total_santri: number;
  belum_dimulai: number;
  diproses: number;
  menunggu_verifikasi: number;
  perlu_perbaikan: number;
  terverifikasi: number;
  pakaian_aktif: number;
  foto_ready: number;
  total_bytes: number;
  musyrifah_names: string[];
  completion_pct: number;
};

export type EnrichedCategory = {
  id: string;
  nama: string;
  aktif: boolean;
  pakaian_aktif: number;
  pakaian_arsip: number;
  santri_covered: number;
  coverage_pct: number;
};

export type AnomalyType =
  | "perlu_perbaikan"
  | "pakaian_tanpa_foto"
  | "foto_bermasalah"
  | "siap_diajukan"
  | "belum_terdata"
  | "menunggu_verifikasi"
  | "kamar_tanpa_musyrifah"
  | "sync_gagal";

export type DatabaseAnomaly = {
  id: string;
  type: AnomalyType;
  severity: "high" | "medium" | "info";
  title: string;
  detail: string;
  santri_id?: string;
  santri_nama?: string;
  santri_kode?: string;
  kamar_id?: string;
  kamar_nama?: string;
};

export type TableMetaSummary = {
  table: string;
  label: string;
  row_count: number;
  description: string;
  scope_note: string;
};

export type AdminDatabaseExtra = {
  staff: Array<{
    user_id: string;
    nama: string;
    email: string;
    role: InventoryRole;
    aktif: boolean;
  }>;
  assignments: Array<{
    user_id: string;
    musyrifah_nama: string;
    kamar_id: string;
    kamar_nama: string;
  }>;
  sync_summary: {
    pending: number;
    processing: number;
    succeeded: number;
    failed: number;
  };
  recent_audits: Array<{
    id: number | string;
    actor_id: string | null;
    actor_nama: string | null;
    aksi: string;
    entity_type: string;
    entity_id: string;
    created_at: string;
    ringkasan: Record<string, unknown> | string | null;
  }>;
};

export type DatabaseOverviewPayload = {
  role: InventoryRole;
  generated_at: string;
  summary: {
    total_kamar: number;
    total_santri: number;
    total_kategori_aktif: number;
    total_pakaian_aktif: number;
    total_pakaian_arsip: number;
    total_foto_ready: number;
    total_foto_pending: number;
    total_foto_failed: number;
    total_foto_bytes: number;
    total_verifikasi: number;
    status_breakdown: Record<PendataanStatus, number>;
  };
  kamar: EnrichedRoom[];
  kategori: EnrichedCategory[];
  santri: EnrichedStudent[];
  anomalies: DatabaseAnomaly[];
  tables_meta: TableMetaSummary[];
  admin_extra?: AdminDatabaseExtra;
};

export type StudentDetailPhoto = {
  id: string;
  pakaian_id: string;
  mime_type: string;
  size_bytes: number;
  status_upload: "pending" | "ready" | "failed";
  sync_status: "pending" | "synced" | "failed";
  created_at: string;
};

export type StudentDetailClothing = {
  id: string;
  santri_id: string;
  kategori_id: string;
  kategori_nama: string;
  warna: string | null;
  motif: string | null;
  ciri_khusus: string | null;
  status: "aktif" | "diarsipkan";
  created_at: string;
  updated_at: string;
  foto_pakaian: StudentDetailPhoto[];
};

export type StudentDetailVerification = {
  id: string;
  santri_id: string;
  verifier_id: string | null;
  verifier_nama: string | null;
  status: "disetujui" | "perlu_perbaikan";
  catatan: string | null;
  created_at: string;
};

export type StudentDatabaseDetail = {
  santri: {
    id: string;
    kode: string;
    nama: string;
    kelas: string;
    kamar_id: string;
    kamar_kode: string;
    kamar_nama: string;
    status_pendataan: PendataanStatus;
    created_at: string;
    updated_at: string;
  };
  storage_bytes: number;
  pakaian: StudentDetailClothing[];
  verifikasi: StudentDetailVerification[];
  kategori_checklist: Array<{
    kategori_id: string;
    nama: string;
    count: number;
  }>;
};

export type ExportDatasetKind = "santri" | "matriks" | "pakaian" | "anomali";

export const PENDATAAN_STATUS_LABEL: Record<PendataanStatus, string> = {
  belum_dimulai: "Belum dimulai",
  diproses: "Diproses",
  menunggu_verifikasi: "Menunggu verifikasi",
  perlu_perbaikan: "Perlu perbaikan",
  terverifikasi: "Terverifikasi",
};
