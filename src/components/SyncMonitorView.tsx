import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  CloudCheck,
  CloudOff,
  RefreshCw,
  RotateCcw,
} from "lucide-react";
import { formatBytes } from "../lib/image";
import { MiniStat, fmt } from "./PurityDashboard";

type ApiFn = <T>(path: string, options?: RequestInit) => Promise<T>;

export type SyncJobState = "pending" | "processing" | "succeeded" | "failed";

export type SyncJobItem = {
  id: string;
  foto_id: string;
  state: SyncJobState;
  attempts: number;
  last_error: string | null;
  next_retry_at: string | null;
  updated_at: string;
  foto?: {
    id: string;
    pakaian_id: string;
    size_bytes: number;
    drive_file_id: string | null;
    sync_status: string;
  } | null;
  santri?: {
    id: string;
    kode: string;
    nama: string;
    kamar_id: string;
  } | null;
};

export type SyncJobsResponse = {
  drive_configured: boolean;
  summary: {
    pending: number;
    processing: number;
    succeeded: number;
    failed: number;
  };
  unqueued?: number;
  jobs: SyncJobItem[];
};

type FilterState = "all" | "failed" | "pending" | "succeeded";

const STATE_LABEL: Record<SyncJobState, string> = {
  pending: "Menunggu",
  processing: "Diproses",
  succeeded: "Tersinkron",
  failed: "Gagal",
};

const STATE_BADGE_CLASS: Record<SyncJobState, string> = {
  pending: "bg-amber-50 text-amber-700 border-amber-200",
  processing: "bg-sky-50 text-sky-700 border-sky-200",
  succeeded: "bg-emerald-50 text-emerald-700 border-emerald-200",
  failed: "bg-red-50 text-red-700 border-red-200",
};

function formatDateTime(value: string | null | undefined) {
  if (!value) return "—";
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

export function SyncMonitorView({ api }: { api: ApiFn }) {
  const [data, setData] = useState<SyncJobsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [retryingAll, setRetryingAll] = useState(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [filter, setFilter] = useState<FilterState>("all");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadJobs = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await api<SyncJobsResponse>("/api/sync-jobs");
      setData(res);
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Gagal memuat status antrean sinkronisasi Drive.",
      );
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void loadJobs();
  }, [loadJobs]);

  const handleRetryOne = async (jobId: string) => {
    setRetryingId(jobId);
    setError("");
    setNotice("");
    try {
      await api<unknown>(`/api/sync-jobs/${jobId}/retry`, { method: "POST" });
      setNotice("Job sinkronisasi dijadwalkan ulang untuk dicoba kembali.");
      await loadJobs();
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Gagal menjadwalkan ulang job sinkronisasi.",
      );
    } finally {
      setRetryingId(null);
    }
  };

  const handleRetryFailed = async () => {
    setRetryingAll(true);
    setError("");
    setNotice("");
    try {
      const res = await api<{ retried: number }>("/api/sync-jobs/retry-failed", {
        method: "POST",
      });
      setNotice(
        res.retried > 0
          ? `${fmt(res.retried)} job gagal dijadwalkan ulang untuk sinkronisasi.`
          : "Tidak ada job gagal yang perlu dijadwalkan ulang.",
      );
      await loadJobs();
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Gagal mencoba ulang semua job yang gagal.",
      );
    } finally {
      setRetryingAll(false);
    }
  };

  const handleBackfill = async () => {
    setRetryingAll(true);
    setError("");
    setNotice("");
    try {
      const res = await api<{ queued: number }>("/api/sync-jobs/backfill", { method: "POST" });
      setNotice(
        res.queued > 0
          ? `${fmt(res.queued)} foto lama dimasukkan ke antrean arsip Drive.`
          : "Semua foto sudah masuk antrean.",
      );
      await loadJobs();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal mengantrekan foto lama.");
    } finally {
      setRetryingAll(false);
    }
  };

  const summary = data?.summary ?? {
    pending: 0,
    processing: 0,
    succeeded: 0,
    failed: 0,
  };

  const jobs = data?.jobs ?? [];

  const filteredJobs = useMemo(() => {
    if (filter === "all") return jobs;
    return jobs.filter((job) => job.state === filter);
  }, [jobs, filter]);

  const filterOptions: { key: FilterState; label: string; count: number }[] = [
    { key: "all", label: "Semua", count: jobs.length },
    { key: "failed", label: "Gagal", count: summary.failed },
    { key: "pending", label: "Menunggu", count: summary.pending },
    { key: "succeeded", label: "Tersinkron", count: summary.succeeded },
  ];

  const retryAction = (job: SyncJobItem) =>
    (job.state === "failed" || job.state === "pending") && (
      <button
        type="button"
        className="text-button min-h-[44px] min-w-[44px] rounded-md max-md:bg-[var(--inv-cream)]!"
        disabled={retryingId === job.id || retryingAll}
        onClick={() => void handleRetryOne(job.id)}
      >
        {retryingId === job.id ? "Menjadwalkan…" : "Coba ulang"}
      </button>
    );

  return (
    <div className="space-y-6">
      {data && !data.drive_configured && (
        <div
          role="status"
          className="card flex items-start gap-3 border border-amber-200 bg-amber-50/90 !py-4 text-amber-950"
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-box bg-amber-200/70 text-amber-800">
            <CloudOff size={18} strokeWidth={2.2} />
          </span>
          <div className="min-w-0 text-[12px] leading-relaxed">
            <p className="text-sm font-bold text-amber-950">
              OAuth Google Drive Belum Dikonfigurasi
            </p>
            <p className="mt-1 text-amber-900">
              Foto pakaian tetap tersimpan aman di R2 privat dan pendataan dapat
              berjalan seperti biasa. Semua foto akan otomatis tersinkron ke
              Google Drive setelah kredensial OAuth diisi di server.
            </p>
          </div>
        </div>
      )}

      {data && data.drive_configured && (
        <div
          role="status"
          className="card flex items-start gap-3 border border-[color:var(--inv-sage)] bg-[color-mix(in_srgb,var(--inv-sage)_32%,var(--inv-cream))] !py-4 text-ink"
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-box bg-[color:var(--inv-lagoon)] text-[color:var(--inv-cream)]">
            <CloudCheck size={18} strokeWidth={2.2} />
          </span>
          <div className="min-w-0 text-[12px] leading-relaxed">
            <p className="text-sm font-bold text-ink">
              OAuth Google Drive Aktif
            </p>
            <p className="mt-1 text-subtle">
              Kredensial Google Drive terhubung. Foto pakaian baru akan
              diarsipkan secara otomatis ke folder santri di Drive.
              {(data.unqueued ?? 0) > 0 &&
                ` Ada ${fmt(data.unqueued ?? 0)} foto lama yang belum diarsipkan — klik "Arsipkan Foto Lama".`}
            </p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4 [&_.text-xs]:text-[12px] [&>.card]:min-w-0 [&>.card]:p-3 max-sm:[&_.icon-box]:size-8">
        <MiniStat
          title="Menunggu"
          amount={fmt(summary.pending)}
          icon={Clock}
          onClick={() => setFilter("pending")}
        />
        <MiniStat
          title="Diproses"
          amount={fmt(summary.processing)}
          icon={RefreshCw}
        />
        <MiniStat
          title="Tersinkron"
          amount={fmt(summary.succeeded)}
          icon={CheckCircle2}
          onClick={() => setFilter("succeeded")}
        />
        <MiniStat
          title="Gagal"
          amount={fmt(summary.failed)}
          delta={summary.failed > 0 ? "perlu cek" : undefined}
          positive={summary.failed === 0}
          icon={AlertTriangle}
          onClick={() => setFilter("failed")}
        />
      </div>

      {error && (
        <div className="alert error" role="alert">
          <span>{error}</span>
          <button type="button" className="min-h-[44px]" onClick={() => void loadJobs()}>
            Coba lagi
          </button>
        </div>
      )}

      {notice && (
        <div className="alert success" role="status">
          {notice}
        </div>
      )}

      <section className="panel table-panel">
        <div className="panel-head flex-wrap gap-3">
          <div>
            <h2>Antrean Sinkronisasi Drive</h2>
            <p>
              Menampilkan {fmt(filteredJobs.length)} dari {fmt(jobs.length)} job
              sinkronisasi foto ke Google Drive.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 max-md:[&>button]:grow">
            <button
              type="button"
              className="button secondary min-h-[44px] min-w-[44px]"
              disabled={loading || retryingAll}
              onClick={() => void loadJobs()}
            >
              <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
              <span>Muat ulang</span>
            </button>
            {(data?.unqueued ?? 0) > 0 && (
              <button
                type="button"
                className="button primary min-h-[44px] min-w-[44px]"
                disabled={loading || retryingAll}
                onClick={() => void handleBackfill()}
              >
                <CloudCheck size={14} />
                <span>Arsipkan {fmt(data?.unqueued ?? 0)} Foto Lama</span>
              </button>
            )}
            <button
              type="button"
              className="button primary min-h-[44px] min-w-[44px]"
              disabled={
                loading || retryingAll || summary.failed === 0
              }
              onClick={() => void handleRetryFailed()}
            >
              <RotateCcw size={14} />
              <span>
                {retryingAll
                  ? "Menjadwalkan…"
                  : "Coba ulang semua yang gagal"}
              </span>
            </button>
          </div>
        </div>

        <div className="mb-4 flex flex-wrap items-center gap-2 px-[22px]">
          {filterOptions.map((opt) => {
            const active = filter === opt.key;
            return (
              <button
                key={opt.key}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(opt.key)}
                className={[
                  "min-h-[44px] rounded-box border px-3 py-1.5 text-[12px] font-bold transition",
                  active
                    ? "border-[color:var(--inv-lagoon)] bg-[color:var(--inv-lagoon)] text-[color:var(--inv-cream)]"
                    : "border-[color:var(--inv-mist)] bg-[color:var(--inv-cream)] text-subtle hover:border-[color:var(--inv-lagoon)] hover:text-ink",
                ].join(" ")}
              >
                {opt.label} ({fmt(opt.count)})
              </button>
            );
          })}
        </div>

        {loading && !data ? (
          <div className="px-[22px] py-10 text-center text-sm text-muted">
            Memuat antrean sinkronisasi…
          </div>
        ) : filteredJobs.length === 0 ? (
          <div className="empty-state">
            <div className="empty-icon">—</div>
            <strong>Tidak ada job sinkronisasi</strong>
            <p>
              {filter === "all"
                ? "Belum ada foto yang masuk ke antrean sinkronisasi Drive."
                : "Tidak ada job dengan status filter yang dipilih."}
            </p>
          </div>
        ) : (
          <>
            <ul className="m-0 grid list-none gap-3 p-3 md:hidden" aria-label="Antrean sinkronisasi Drive">
              {filteredJobs.map((job) => (
                <li key={job.id} className="min-w-0 space-y-3 rounded-lg border border-[var(--inv-mist)] p-3 text-ink">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <strong className="min-w-0 break-words text-sm">{job.santri?.nama || "Santri tidak diketahui"}</strong>
                    <span className={`rounded-full border px-2.5 py-0.5 text-[12px] font-bold ${STATE_BADGE_CLASS[job.state]}`}>
                      {STATE_LABEL[job.state] || job.state}
                    </span>
                  </div>
                  <p className="break-words text-[12px] text-subtle">{job.santri?.kode || job.foto_id}</p>
                  <p className="text-[12px]">
                    Ukuran foto: {typeof job.foto?.size_bytes === "number" ? formatBytes(job.foto.size_bytes) : "—"} · Percobaan: {job.attempts}
                  </p>
                  {job.last_error ? (
                    <p className="break-words text-[12px] text-red-600">{job.last_error}</p>
                  ) : job.foto?.drive_file_id ? (
                    <p className="break-all text-[12px]">ID Drive: {job.foto.drive_file_id}</p>
                  ) : <p className="text-[12px] text-subtle">Diperbarui {formatDateTime(job.updated_at)}</p>}
                  {job.next_retry_at && job.state !== "succeeded" && (
                    <p className="text-[12px] text-subtle">Coba lagi: {formatDateTime(job.next_retry_at)}</p>
                  )}
                  {retryAction(job)}
                </li>
              ))}
            </ul>
            <div className="hidden md:block">
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>SANTRI</th>
                      <th>UKURAN FOTO</th>
                      <th>STATUS SINKRONISASI</th>
                      <th>PERCOBAAN</th>
                      <th>KETERANGAN</th>
                      <th aria-label="Tindakan" />
                    </tr>
                  </thead>
                  <tbody>
                    {filteredJobs.map((job) => {
                      return (
                        <tr key={job.id}>
                          <td>
                            <div className="min-w-[140px]">
                              <strong className="block text-sm text-ink">
                                {job.santri?.nama || "Santri tidak diketahui"}
                              </strong>
                              <small className="text-[12px] text-muted">
                                {job.santri?.kode || job.foto_id}
                              </small>
                            </div>
                          </td>
                          <td className="whitespace-nowrap text-[12px] font-medium text-ink">
                            {typeof job.foto?.size_bytes === "number"
                              ? formatBytes(job.foto.size_bytes)
                              : "—"}
                          </td>
                          <td>
                            <span
                              className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[12px] font-bold ${STATE_BADGE_CLASS[job.state]}`}
                            >
                              {STATE_LABEL[job.state] || job.state}
                            </span>
                          </td>
                          <td className="whitespace-nowrap text-[12px] font-bold text-ink">
                            {job.attempts}x
                          </td>
                          <td>
                            <div className="max-w-[320px] text-[12px]">
                              {job.last_error ? (
                                <p className="break-words text-red-600">
                                  {job.last_error}
                                </p>
                              ) : job.foto?.drive_file_id ? (
                                <p className="break-all text-subtle">
                                  Drive ID:{" "}
                                  <code className="rounded bg-[color-mix(in_srgb,var(--inv-mist)_22%,var(--inv-cream))] px-1 py-0.5 text-[12px] text-ink">
                                    {job.foto.drive_file_id}
                                  </code>
                                </p>
                              ) : (
                                <p className="text-muted">
                                  Diperbarui {formatDateTime(job.updated_at)}
                                </p>
                              )}
                              {job.next_retry_at && job.state !== "succeeded" && (
                                <p className="mt-0.5 text-[12px] text-muted">
                                  Coba lagi: {formatDateTime(job.next_retry_at)}
                                </p>
                              )}
                            </div>
                          </td>
                          <td className="text-right">{retryAction(job)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
