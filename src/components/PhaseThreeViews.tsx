import { useCallback, useEffect, useMemo, useState } from "react";
import { formatBytes } from "../lib/image";
import type { PhotoItem } from "./StudentGallery";

type ApiFn = <T>(path: string, options?: RequestInit) => Promise<T>;

export type RoomSummary = {
  id: string;
  kode: string;
  nama: string;
};

export type CategorySummary = {
  id: string;
  nama: string;
  aktif: boolean;
};

export type StudentSummary = {
  id: string;
  kode: string;
  nama: string;
  kelas: string;
  kamar_id: string;
  status_pendataan: string;
};

export type ClothingSearchItem = {
  id: string;
  santri_id: string;
  kategori_id: string;
  warna: string | null;
  warna_ai?: string | null;
  motif: string | null;
  ciri_khusus: string | null;
  status: "aktif" | "diarsipkan";
  created_at: string;
  updated_at?: string;
  foto_pakaian?: PhotoItem[];
  santri?:
    | {
        id?: string;
        kode?: string;
        nama?: string;
        kelas?: string;
        kamar_id?: string;
      }
    | Array<{
        id?: string;
        kode?: string;
        nama?: string;
        kelas?: string;
        kamar_id?: string;
      }>
    | null;
  santri_nama?: string;
  santri_kode?: string;
  kamar_id?: string;
  kamar_nama?: string;
  kategori_nama?: string;
};

export type VerificationRecord = {
  id: string;
  santri_id: string;
  verifier_id: string | null;
  verifier_nama?: string | null;
  verifier?: { nama?: string | null; email?: string | null } | null;
  status: "disetujui" | "perlu_perbaikan";
  catatan: string | null;
  created_at: string;
};

export type AuditLogEntry = {
  id: number | string;
  actor_id?: string | null;
  actor_nama?: string | null;
  aksi: string;
  entity_type: string;
  entity_id: string;
  created_at: string;
  ringkasan: Record<string, unknown> | string | null;
};

const statusLabel: Record<string, string> = {
  belum_dimulai: "Belum dimulai",
  diproses: "Diproses",
  menunggu_verifikasi: "Menunggu verifikasi",
  perlu_perbaikan: "Perlu perbaikan",
  terverifikasi: "Terverifikasi",
};

function formatDateTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function PrivatePhoto({
  foto,
  token,
  alt,
}: {
  foto: PhotoItem | undefined;
  token: string | undefined;
  alt: string;
}) {
  const [src, setSrc] = useState<string>("");
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!foto || foto.status_upload !== "ready" || !token) {
      setSrc("");
      return;
    }
    let active = true;
    let objectUrl = "";
    setFailed(false);

    fetch(`/api/foto/${foto.id}/file`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((res) => {
        if (!res.ok) throw new Error("Gagal memuat foto.");
        return res.blob();
      })
      .then((blob) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      })
      .catch(() => {
        if (active) setFailed(true);
      });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [foto?.id, foto?.status_upload, token]);

  if (!foto) {
    return <div className="photo-placeholder">Belum ada foto</div>;
  }
  if (foto.status_upload === "pending") {
    return <div className="photo-placeholder pending">Menunggu unggah…</div>;
  }
  if (foto.status_upload === "failed" || failed) {
    return <div className="photo-placeholder failed">Foto gagal dimuat</div>;
  }
  if (!src) {
    return <div className="photo-placeholder">Memuat foto…</div>;
  }
  return <img className="clothing-photo" src={src} alt={alt} loading="lazy" />;
}

export function VerificationQueue({
  students,
  rooms,
  api,
  onOpenStudent,
  onRefresh,
  canVerify = false,
}: {
  students: StudentSummary[];
  rooms: RoomSummary[];
  api: ApiFn;
  onOpenStudent: (id: string) => void;
  onRefresh: () => Promise<void>;
  canVerify?: boolean;
}) {
  const [activeTab, setActiveTab] = useState<
    "menunggu_verifikasi" | "perlu_perbaikan" | "terverifikasi"
  >("menunggu_verifikasi");
  const [filterRoom, setFilterRoom] = useState("");
  const [query, setQuery] = useState("");
  const [actionTarget, setActionTarget] = useState<{
    student: StudentSummary;
    status: "disetujui" | "perlu_perbaikan";
  } | null>(null);
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const roomName = useCallback(
    (id: string) =>
      rooms.find((r) => r.id === id)?.nama ||
      rooms.find((r) => r.id === id)?.kode ||
      "Belum ditetapkan",
    [rooms],
  );

  const counts = useMemo(
    () => ({
      menunggu_verifikasi: students.filter(
        (s) => s.status_pendataan === "menunggu_verifikasi",
      ).length,
      perlu_perbaikan: students.filter(
        (s) => s.status_pendataan === "perlu_perbaikan",
      ).length,
      terverifikasi: students.filter(
        (s) => s.status_pendataan === "terverifikasi",
      ).length,
    }),
    [students],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return students.filter((s) => {
      if (s.status_pendataan !== activeTab) return false;
      if (filterRoom && s.kamar_id !== filterRoom) return false;
      if (
        q &&
        ![s.nama, s.kode, s.kelas, roomName(s.kamar_id)].some((v) =>
          v.toLowerCase().includes(q),
        )
      ) {
        return false;
      }
      return true;
    });
  }, [students, activeTab, filterRoom, query, roomName]);

  const openActionModal = (
    student: StudentSummary,
    status: "disetujui" | "perlu_perbaikan",
  ) => {
    setActionTarget({ student, status });
    setNote("");
    setError("");
  };

  const submitQuickDecision = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!actionTarget) return;
    const trimmed = note.trim();
    if (actionTarget.status === "perlu_perbaikan" && !trimmed) {
      setError("Catatan perbaikan wajib diisi agar musyrifah mengetahui hal yang perlu diperbaiki.");
      return;
    }

    setSubmitting(true);
    setError("");
    setNotice("");
    try {
      await api(`/api/santri/${actionTarget.student.id}/verify`, {
        method: "POST",
        body: JSON.stringify({
          status: actionTarget.status,
          catatan: trimmed || null,
        }),
      });
      setNotice(
        actionTarget.status === "disetujui"
          ? `${actionTarget.student.nama} berhasil diverifikasi.`
          : `Permintaan perbaikan untuk ${actionTarget.student.nama} telah dikirim.`,
      );
      setActionTarget(null);
      setNote("");
      await onRefresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal menyimpan verifikasi.");
    } finally {
      setSubmitting(false);
    }
  };

  const tabs: {
    id: "menunggu_verifikasi" | "perlu_perbaikan" | "terverifikasi";
    label: string;
  }[] = [
    { id: "menunggu_verifikasi", label: "Menunggu verifikasi" },
    { id: "perlu_perbaikan", label: "Perlu perbaikan" },
    { id: "terverifikasi", label: "Terverifikasi" },
  ];

  const actions = (s: StudentSummary) => (
    <div className="flex flex-wrap gap-2 max-md:[&>button]:grow md:justify-end">
      <button
        type="button"
        className="text-button min-h-[44px] min-w-[44px] rounded-md max-md:bg-[var(--inv-cream)]!"
        onClick={() => onOpenStudent(s.id)}
      >
        Buka galeri
      </button>
      {canVerify && s.status_pendataan !== "terverifikasi" && (
        <button
          type="button"
          className="text-button min-h-[44px] min-w-[44px] rounded-md max-md:bg-[var(--inv-cream)]!"
          onClick={() => openActionModal(s, "disetujui")}
        >
          Setujui
        </button>
      )}
      {canVerify && s.status_pendataan !== "perlu_perbaikan" && (
        <button
          type="button"
          className="text-button danger-text min-h-[44px] min-w-[44px] rounded-md max-md:bg-[var(--inv-cream)]!"
          onClick={() => openActionModal(s, "perlu_perbaikan")}
        >
          Minta perbaikan
        </button>
      )}
    </div>
  );

  return (
    <div className="phase3-stack">
      <div className="queue-tabs max-md:[&>button]:grow" role="tablist" aria-label="Filter status verifikasi">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            className={activeTab === tab.id ? "queue-tab active min-h-[44px]" : "queue-tab min-h-[44px]"}
            onClick={() => {
              setActiveTab(tab.id);
              setError("");
            }}
          >
            <span>{tab.label}</span>
            <span className="queue-tab-count">{counts[tab.id]}</span>
          </button>
        ))}
      </div>

      <div className="toolbar flex-wrap [&>select]:min-h-[44px] [&>select]:min-w-0">
        <div className="search-box min-h-[44px] min-w-0 max-md:w-full">
          <span>⌕</span>
          <input
            className="min-h-[44px] min-w-0"
            aria-label="Cari santri di antrean verifikasi"
            placeholder="Cari nama, kode, kelas…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <select
          aria-label="Filter kamar antrean"
          value={filterRoom}
          onChange={(e) => setFilterRoom(e.target.value)}
        >
          <option value="">Semua kamar</option>
          {rooms.map((r) => (
            <option key={r.id} value={r.id}>
              {r.nama || r.kode}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="button subtle min-h-[44px] min-w-[44px]"
          onClick={() => void onRefresh()}
        >
          ↻ <span>Perbarui</span>
        </button>
      </div>

      {error && !actionTarget && (
        <div className="alert error" role="alert">
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="alert success" role="status">
          <span>{notice}</span>
        </div>
      )}

      <section className="panel table-panel">
        <div className="panel-head flex-wrap gap-3">
          <div>
            <h2>Antrean Verifikasi</h2>
            <p>
              Menampilkan {filtered.length} santri berstatus{" "}
              {statusLabel[activeTab]?.toLowerCase() || activeTab}.
            </p>
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="empty-state">
            <div className="empty-icon">—</div>
            <strong>Tidak ada santri pada tab ini</strong>
            <p>
              {activeTab === "menunggu_verifikasi"
                ? "Belum ada pengajuan verifikasi baru dari musyrifah."
                : activeTab === "perlu_perbaikan"
                  ? "Tidak ada data santri yang sedang menunggu perbaikan."
                  : "Belum ada santri yang berstatus terverifikasi."}
            </p>
          </div>
        ) : (
          <>
            <ul className="m-0 grid list-none gap-3 p-3 md:hidden" aria-label="Antrean verifikasi">
              {filtered.map((s) => (
                <li key={s.id} className="min-w-0 rounded-lg border border-[var(--inv-mist)] p-3 text-ink">
                  <button type="button" className="flex min-h-[44px] w-full items-start gap-3 rounded-md text-left" onClick={() => onOpenStudent(s.id)}>
                    <span className="student-avatar shrink-0" aria-hidden="true">{s.nama.charAt(0)}</span>
                    <span className="min-w-0 break-words">
                      <strong className="block text-sm">{s.nama}</strong>
                      <span className="mt-1 block text-[12px]">{s.kode} · {s.kelas || "—"} · {roomName(s.kamar_id)}</span>
                    </span>
                  </button>
                  <span className={`status my-3 status-${s.status_pendataan}`}>
                    {statusLabel[s.status_pendataan] || s.status_pendataan}
                  </span>
                  {actions(s)}
                </li>
              ))}
            </ul>
            <div className="hidden md:block">
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>IDENTITAS SANTRI</th>
                      <th>KELAS</th>
                      <th>KAMAR</th>
                      <th>STATUS</th>
                      <th aria-label="Tindakan" />
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((s) => (
                      <tr key={s.id}>
                        <td>
                          <button
                            type="button"
                            className="table-person-button min-h-[44px] min-w-[44px]"
                            onClick={() => onOpenStudent(s.id)}
                          >
                            <span className="table-person">
                              <span className="student-avatar">{s.nama.charAt(0)}</span>
                              <span>
                                <strong>{s.nama}</strong>
                                <small>{s.kode}</small>
                              </span>
                            </span>
                          </button>
                        </td>
                        <td>{s.kelas || "—"}</td>
                        <td>{roomName(s.kamar_id)}</td>
                        <td>
                          <span className={`status status-${s.status_pendataan}`}>
                            {statusLabel[s.status_pendataan] || s.status_pendataan}
                          </span>
                        </td>
                        <td>
                          {actions(s)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </section>

      {actionTarget && (
        <div
          className="modal-backdrop"
          role="presentation"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !submitting) setActionTarget(null);
          }}
        >
          <section
            className="modal [&_input:not([type=checkbox])]:min-h-[44px] [&_select]:min-h-[44px]"
            role="dialog"
            aria-modal="true"
            aria-labelledby="quick-verify-title"
          >
            <div className="modal-head gap-3">
              <div className="min-w-0">
                <div className="eyebrow">VERIFIKASI SANTRI</div>
                <h2 id="quick-verify-title">
                  {actionTarget.status === "disetujui"
                    ? "Setujui Pendataan"
                    : "Minta Perbaikan Data"}
                </h2>
              </div>
              <button
                type="button"
                className="icon-button min-h-[44px] min-w-[44px] shrink-0"
                aria-label="Tutup"
                disabled={submitting}
                onClick={() => setActionTarget(null)}
              >
                ×
              </button>
            </div>
            <p className="muted modal-copy">
              Santri: <strong>{actionTarget.student.nama}</strong> (
              {actionTarget.student.kode} ·{" "}
              {roomName(actionTarget.student.kamar_id)})
            </p>
            {error && (
              <div className="alert error" role="alert">
                {error}
              </div>
            )}
            <form onSubmit={submitQuickDecision}>
              <label>
                {actionTarget.status === "perlu_perbaikan"
                  ? "Catatan perbaikan (wajib)"
                  : "Catatan verifikasi (opsional)"}
                <textarea
                  className="modal-textarea min-h-[44px]"
                  rows={3}
                  value={note}
                  placeholder={
                    actionTarget.status === "perlu_perbaikan"
                      ? "Jelaskan pakaian atau foto yang perlu diperbaiki…"
                      : "Tambahkan catatan jika diperlukan…"
                  }
                  onChange={(e) => setNote(e.target.value)}
                  required={actionTarget.status === "perlu_perbaikan"}
                />
              </label>
              <div className="modal-actions flex-wrap [&_button]:min-h-[44px]">
                <button
                  type="button"
                  className="button secondary min-h-[44px] min-w-[44px]"
                  disabled={submitting}
                  onClick={() => setActionTarget(null)}
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className={
                    actionTarget.status === "perlu_perbaikan"
                      ? "button danger"
                      : "button primary"
                  }
                  disabled={submitting}
                >
                  {submitting
                    ? "Menyimpan…"
                    : actionTarget.status === "disetujui"
                      ? "Setujui"
                      : "Kirim permintaan perbaikan"}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}

export function ClothingSearch({
  rooms,
  categories,
  token,
  api,
  onOpenStudent,
}: {
  rooms: RoomSummary[];
  categories: CategorySummary[];
  token: string | undefined;
  api: ApiFn;
  onOpenStudent: (id: string) => void;
}) {
  const [q, setQ] = useState("");
  const [roomId, setRoomId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [status, setStatus] = useState<"aktif" | "diarsipkan" | "">("aktif");
  const [results, setResults] = useState<ClothingSearchItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const roomName = useCallback(
    (id: string | undefined, fallback?: string) =>
      (id && (rooms.find((r) => r.id === id)?.nama || rooms.find((r) => r.id === id)?.kode)) ||
      fallback ||
      "Belum ditetapkan",
    [rooms],
  );

  const categoryName = useCallback(
    (id: string, fallback?: string) =>
      categories.find((c) => c.id === id)?.nama || fallback || "Kategori",
    [categories],
  );

  const runSearch = useCallback(
    async (params: {
      q: string;
      roomId: string;
      categoryId: string;
      status: string;
    }) => {
      setLoading(true);
      setError("");
      try {
        const search = new URLSearchParams();
        if (params.q.trim()) search.set("q", params.q.trim());
        if (params.roomId) search.set("kamar_id", params.roomId);
        if (params.categoryId) search.set("kategori_id", params.categoryId);
        if (params.status) search.set("status", params.status);
        const qs = search.toString();
        const data = await api<ClothingSearchItem[]>(
          qs ? `/api/pakaian/search?${qs}` : "/api/pakaian/search",
        );
        setResults(Array.isArray(data) ? data : []);
      } catch (e) {
        setError(
          e instanceof Error ? e.message : "Pencarian pakaian belum dapat dimuat.",
        );
      } finally {
        setLoading(false);
      }
    },
    [api],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void runSearch({ q, roomId, categoryId, status });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [q, roomId, categoryId, status, runSearch]);

  return (
    <div className="phase3-stack">
      <form
        className="toolbar search-toolbar flex-wrap [&>select]:min-h-[44px] [&>select]:min-w-0"
        onSubmit={(e) => {
          e.preventDefault();
          void runSearch({ q, roomId, categoryId, status });
        }}
      >
        <div className="search-box min-h-[44px] min-w-0 max-md:w-full">
          <span>⌕</span>
          <input
            className="min-h-[44px] min-w-0"
            aria-label="Cari pakaian"
            placeholder="Cari warna, motif, ciri khusus, atau nama santri…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <select
          aria-label="Filter kamar"
          value={roomId}
          onChange={(e) => setRoomId(e.target.value)}
        >
          <option value="">Semua kamar</option>
          {rooms.map((r) => (
            <option key={r.id} value={r.id}>
              {r.nama || r.kode}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter kategori"
          value={categoryId}
          onChange={(e) => setCategoryId(e.target.value)}
        >
          <option value="">Semua kategori</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.nama}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter status pakaian"
          value={status}
          onChange={(e) => setStatus(e.target.value as typeof status)}
        >
          <option value="aktif">Aktif</option>
          <option value="diarsipkan">Diarsipkan</option>
          <option value="">Semua status</option>
        </select>
        <button type="submit" className="button primary min-h-[44px] min-w-[44px]">
          Cari
        </button>
      </form>

      {error && (
        <div className="alert error" role="alert">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void runSearch({ q, roomId, categoryId, status })}
          >
            Coba lagi
          </button>
        </div>
      )}

      {loading ? (
        <div className="loading-line">
          <span className="spinner tiny" /> Mencari pakaian…
        </div>
      ) : results.length === 0 ? (
        <section className="panel">
          <div className="empty-state">
            <div className="empty-icon">—</div>
            <strong>Tidak ada pakaian yang cocok</strong>
            <p>
              Coba ubah kata kunci pencarian atau sesuaikan filter kamar, kategori,
              dan status.
            </p>
          </div>
        </section>
      ) : (
        <>
          <div className="search-summary">
            Menampilkan <strong>{results.length}</strong> pakaian
          </div>
          <div className="clothing-grid max-md:grid-cols-1!">
            {results.map((item) => {
              const latestPhoto =
                item.foto_pakaian?.find((f) => f.status_upload === "ready") ||
                item.foto_pakaian?.[0];
              const santriObj = Array.isArray(item.santri)
                ? item.santri[0]
                : item.santri;
              const studentId = santriObj?.id || item.santri_id;
              const studentName = santriObj?.nama || item.santri_nama || "Santri";
              const studentCode = santriObj?.kode || item.santri_kode || "—";
              const itemRoomId = santriObj?.kamar_id || item.kamar_id;

              return (
                <article
                  key={item.id}
                  className={`panel clothing-card ${
                    item.status === "diarsipkan" ? "archived" : ""
                  }`}
                >
                  <div className="clothing-media">
                    <PrivatePhoto
                      foto={latestPhoto}
                      token={token}
                      alt={`${categoryName(item.kategori_id, item.kategori_nama)} - ${studentName}`}
                    />
                    <span className="category-badge max-w-[calc(100%-20px)] break-words">
                      {categoryName(item.kategori_id, item.kategori_nama)}
                    </span>
                    {item.status === "diarsipkan" && (
                      <span className="archived-badge">Diarsipkan</span>
                    )}
                  </div>
                  <div className="clothing-body">
                    <div className="search-student-row">
                      <button
                        type="button"
                        className="table-person-button min-h-[44px] min-w-[44px]"
                        onClick={() => onOpenStudent(studentId)}
                      >
                        <strong className="search-student-name break-words">{studentName}</strong>
                        <small className="search-student-meta">
                          {studentCode} · {roomName(itemRoomId, item.kamar_nama)}
                        </small>
                      </button>
                    </div>
                    <div className="clothing-details break-words [&>div]:min-w-0">
                      <div>
                        <small>Warna</small>
                        <strong>{item.warna || item.warna_ai || "—"}</strong>
                      </div>
                      <div>
                        <small>Motif</small>
                        <strong>{item.motif || "—"}</strong>
                      </div>
                    </div>
                    {item.ciri_khusus && (
                      <p className="clothing-note break-words [&>small]:text-[12px]">
                        <small>Ciri khusus:</small> {item.ciri_khusus}
                      </p>
                    )}
                    <div className="clothing-foot flex-wrap">
                      <span className="photo-meta">
                        {latestPhoto
                          ? `${formatBytes(latestPhoto.size_bytes)} · ${
                              latestPhoto.status_upload === "ready"
                                ? "Siap"
                                : latestPhoto.status_upload === "pending"
                                  ? "Tertunda"
                                  : "Gagal"
                            }`
                          : "Tanpa foto"}
                      </span>
                      <button
                        type="button"
                        className="text-button min-h-[44px] min-w-[44px]"
                        onClick={() => onOpenStudent(studentId)}
                      >
                        Buka galeri →
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

function formatRingkasan(ringkasan: AuditLogEntry["ringkasan"]) {
  if (!ringkasan) return "—";
  if (typeof ringkasan === "string") return ringkasan;
  const entries = Object.entries(ringkasan).filter(
    ([, value]) => value !== null && value !== undefined && value !== "",
  );
  if (entries.length === 0) return "—";
  return entries
    .map(([key, value]) =>
      `${key}: ${typeof value === "object" ? JSON.stringify(value) : String(value)}`,
    )
    .join(" · ");
}

export function AuditLogView({ api }: { api: ApiFn }) {
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadLogs = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await api<AuditLogEntry[]>("/api/audit");
      setLogs(Array.isArray(data) ? data : []);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Log audit belum dapat dimuat.",
      );
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  return (
    <section className="panel table-panel">
      <div className="panel-head flex-wrap gap-3">
        <div>
          <h2>Log Audit Aktivitas</h2>
          <p>Catatan perubahan data penting dan aktivitas verifikasi terbaru.</p>
        </div>
        <button
          type="button"
          className="button subtle min-h-[44px] min-w-[44px]"
          onClick={() => void loadLogs()}
          disabled={loading}
        >
          ↻ <span>Perbarui</span>
        </button>
      </div>

      {error && (
        <div className="audit-alert-wrap">
          <div className="alert error" role="alert">
            <span>{error}</span>
            <button type="button" className="min-h-[44px]" onClick={() => void loadLogs()}>
              Coba lagi
            </button>
          </div>
        </div>
      )}

      {loading ? (
        <div className="audit-loading-wrap">
          <div className="loading-line">
            <span className="spinner tiny" /> Memuat catatan audit…
          </div>
        </div>
      ) : logs.length === 0 ? (
        <div className="empty-state">
          <div className="empty-icon">—</div>
          <strong>Belum ada aktivitas tercatat</strong>
          <p>Log audit akan muncul secara otomatis saat ada perubahan data.</p>
        </div>
      ) : (
        <div className="table-scroll max-w-full overflow-x-auto" role="region" aria-label="Tabel log audit" tabIndex={0}>
          <p className="sticky left-0 px-3 py-2 text-[12px] text-subtle md:hidden">Geser untuk melihat kolom lain.</p>
          <table>
            <thead>
              <tr>
                <th>WAKTU</th>
                <th>AKSI</th>
                <th>ENTITAS</th>
                <th>ID</th>
                <th>RINGKASAN</th>
              </tr>
            </thead>
            <tbody>
              {logs.map((entry) => (
                <tr key={String(entry.id)}>
                  <td className="audit-time">{formatDateTime(entry.created_at)}</td>
                  <td>
                    <span className="audit-action-chip">{entry.aksi}</span>
                  </td>
                  <td>{entry.entity_type}</td>
                  <td>
                    <code className="audit-id" title={entry.entity_id}>
                      {entry.entity_id.length > 12
                        ? `${entry.entity_id.slice(0, 8)}…`
                        : entry.entity_id}
                    </code>
                  </td>
                  <td className="audit-summary">
                    {entry.actor_nama ? `${entry.actor_nama} · ` : ""}
                    {formatRingkasan(entry.ringkasan)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function VerificationPanel({
  studentId,
  statusPendataan,
  canRecord,
  canVerify,
  api,
  onUpdated,
  unphotographed = 0,
}: {
  /** null = daftar pakaian belum dimuat, pengajuan ditahan. undefined = tidak relevan. */
  unphotographed?: number | null;
  studentId: string;
  statusPendataan: string;
  canRecord: boolean;
  canVerify: boolean;
  api: ApiFn;
  onUpdated: () => Promise<void>;
}) {
  const [history, setHistory] = useState<VerificationRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadHistory = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await api<VerificationRecord[]>(
        `/api/verifikasi?santri_id=${encodeURIComponent(studentId)}`,
      );
      setHistory(Array.isArray(data) ? data : []);
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Riwayat verifikasi belum dapat dimuat.",
      );
    } finally {
      setLoading(false);
    }
  }, [api, studentId]);

  useEffect(() => {
    setNote("");
    setNotice("");
    void loadHistory();
  }, [loadHistory]);

  const canSubmitForVerification =
    canRecord &&
    (statusPendataan === "diproses" || statusPendataan === "perlu_perbaikan");
  const photoStateUnknown = unphotographed === null;

  const handleSubmitVerification = async () => {
    if (
      unphotographed !== null && unphotographed > 0 &&
      !window.confirm(`Masih ada ${unphotographed} pakaian aktif yang belum difoto. Tetap ajukan verifikasi?`)
    ) return;
    setSubmitting(true);
    setError("");
    setNotice("");
    try {
      await api(`/api/santri/${studentId}/submit`, {
        method: "POST",
      });
      setNotice("Pendataan santri berhasil diajukan untuk verifikasi.");
      await Promise.all([loadHistory(), onUpdated()]);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Gagal mengajukan verifikasi.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleDecision = async (status: "disetujui" | "perlu_perbaikan") => {
    const trimmed = note.trim();
    if (status === "perlu_perbaikan" && !trimmed) {
      setError("Catatan perbaikan wajib diisi sebelum meminta perbaikan.");
      return;
    }

    setSubmitting(true);
    setError("");
    setNotice("");
    try {
      await api(`/api/santri/${studentId}/verify`, {
        method: "POST",
        body: JSON.stringify({
          status,
          catatan: trimmed || null,
        }),
      });
      setNote("");
      setNotice(
        status === "disetujui"
          ? "Pendataan santri telah disetujui."
          : "Permintaan perbaikan telah dicatat.",
      );
      await Promise.all([loadHistory(), onUpdated()]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal menyimpan verifikasi.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="panel verification-panel">
      <div className="panel-head flex-wrap gap-3">
        <div>
          <h2>Verifikasi Pendataan</h2>
          <p>Riwayat peninjauan dan status kelengkapan data pakaian santri.</p>
        </div>
        <div className="verification-head-actions">
          <span className={`status status-${statusPendataan}`}>
            {statusLabel[statusPendataan] || statusPendataan}
          </span>
          {canSubmitForVerification && (
            <button
              type="button"
              className="button primary min-h-[44px] min-w-[44px]"
              disabled={submitting || photoStateUnknown}
              title={photoStateUnknown ? "Menunggu daftar pakaian dimuat" : undefined}
              onClick={() => void handleSubmitVerification()}
            >
              {submitting ? "Mengajukan…" : "Ajukan Verifikasi"}
            </button>
          )}
        </div>
      </div>

      <div className="verification-body">
        {error && (
          <div className="alert error" role="alert">
            <span>{error}</span>
            <button type="button" className="min-h-[44px]" onClick={() => void loadHistory()}>
              Muat ulang
            </button>
          </div>
        )}
        {notice && (
          <div className="alert success" role="status">
            <span>{notice}</span>
          </div>
        )}

        {canVerify && (
          <form
            className="verification-form"
            onSubmit={(e) => {
              e.preventDefault();
              void handleDecision("disetujui");
            }}
          >
            <label>
              Catatan verifikasi
              <textarea
                className="modal-textarea min-h-[44px]"
                rows={3}
                value={note}
                placeholder="Tulis catatan verifikasi (wajib diisi jika meminta perbaikan)…"
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
            <div className="verification-form-actions flex-wrap">
              <button
                type="button"
                className="button danger min-h-[44px] min-w-[44px]"
                disabled={submitting}
                onClick={() => void handleDecision("perlu_perbaikan")}
              >
                Minta Perbaikan
              </button>
              <button
                type="submit"
                className="button primary min-h-[44px] min-w-[44px]"
                disabled={submitting}
              >
                {submitting ? "Menyimpan…" : "Setujui"}
              </button>
            </div>
          </form>
        )}

        <div className="verification-history">
          <h3>Riwayat Catatan Verifikasi</h3>
          {loading ? (
            <div className="loading-line">
              <span className="spinner tiny" /> Memuat riwayat verifikasi…
            </div>
          ) : history.length === 0 ? (
            <p className="muted">Belum ada catatan verifikasi untuk santri ini.</p>
          ) : (
            <ul className="verification-list">
              {history.map((item) => {
                const verifierName =
                  item.verifier?.nama || item.verifier_nama || "Petugas";
                return (
                  <li key={item.id} className="verification-item">
                    <div className="verification-item-head">
                      <span
                        className={`status ${
                          item.status === "disetujui"
                            ? "status-terverifikasi"
                            : "status-perlu_perbaikan"
                        }`}
                      >
                        {item.status === "disetujui"
                          ? "Disetujui"
                          : "Perlu perbaikan"}
                      </span>
                      <span className="verification-meta">
                        {verifierName} · {formatDateTime(item.created_at)}
                      </span>
                    </div>
                    <p className="verification-note">
                      {item.catatan || "Tidak ada catatan tambahan."}
                    </p>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}
