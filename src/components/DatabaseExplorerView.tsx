import { useCallback, useEffect, useRef, useState } from "react";
import type { ApiFn, DatabaseOverviewPayload, ExportDatasetKind } from "../lib/database-types";
import { formatBytes } from "../lib/image";
import { DatabaseSmartTable } from "./DatabaseSmartTable";
import { DatabaseMatrixView } from "./DatabaseMatrixView";
import { DatabaseHealthView, DatabaseSchemaExplorer } from "./DatabaseHealthAndSchema";
import { StudentQuickInspector } from "./StudentQuickInspector";

export type DatabaseExplorerViewProps = {
  api: ApiFn;
  token: string | undefined;
  canRecord: boolean;
  canVerify: boolean;
  onOpenStudentGallery: (santriId: string) => void;
  onGlobalRefresh?: () => Promise<void>;
};

const TABS = [
  { id: "smart", label: "Tabel Pintar" },
  { id: "matrix", label: "Matriks Kategori" },
  { id: "health", label: "Kesehatan Data" },
  { id: "schema", label: "Penjelajah Tabel" },
] as const;

type ExplorerTab = (typeof TABS)[number]["id"];

const DATASETS: { id: ExportDatasetKind; label: string }[] = [
  { id: "santri", label: "Santri" },
  { id: "matriks", label: "Matriks" },
  { id: "pakaian", label: "Pakaian" },
  { id: "anomali", label: "Anomali" },
];

const ACCESS_SCOPE: Record<DatabaseOverviewPayload["role"], { label: string; detail: string }> = {
  admin: { label: "Admin", detail: "Semua kamar dan data khusus admin, termasuk staf, penugasan, sinkronisasi, dan audit." },
  koordinator: { label: "Koordinator", detail: "Semua kamar dan data inventaris, tanpa informasi khusus admin." },
  musyrifah: { label: "Musyrifah", detail: "Semua kamar dan data pendataan; tanpa data khusus admin." },
};

const number = new Intl.NumberFormat("id-ID");

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

export function DatabaseExplorerView({
  api,
  token,
  canRecord,
  canVerify,
  onOpenStudentGallery,
  onGlobalRefresh,
}: DatabaseExplorerViewProps) {
  const [loaded, setLoaded] = useState<{ token: string; data: DatabaseOverviewPayload } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportingDataset, setExportingDataset] = useState<ExportDatasetKind | null>(null);
  const [activeTab, setActiveTab] = useState<ExplorerTab>("smart");
  const [roomFilter, setRoomFilter] = useState<string | undefined>(undefined);
  const [inspected, setInspected] = useState<{ id: string; token: string } | null>(null);
  const overviewRequest = useRef<AbortController | null>(null);
  const tabButtons = useRef<(HTMLButtonElement | null)[]>([]);
  const overview = loaded?.token === token ? loaded?.data : undefined;
  const inspectedId = inspected?.token === token ? inspected?.id : undefined;

  const loadOverview = useCallback(async (refreshGlobal?: () => Promise<void>) => {
    overviewRequest.current?.abort();
    if (!token) return;

    const controller = new AbortController();
    overviewRequest.current = controller;
    setLoading(true);
    setError(null);
    try {
      const result = await api<DatabaseOverviewPayload | { data: DatabaseOverviewPayload }>(
        "/api/database/overview",
        { signal: controller.signal },
      );
      if (controller.signal.aborted) return;
      setLoaded({ token, data: "data" in result ? result.data : result });
      await refreshGlobal?.();
    } catch (cause) {
      if (!controller.signal.aborted) setError(errorMessage(cause, "Data database gagal dimuat."));
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [api, token]);

  useEffect(() => {
    void loadOverview();
    return () => overviewRequest.current?.abort();
  }, [loadOverview]);

  async function exportCsv(dataset: ExportDatasetKind, kamarId?: string, status?: string) {
    if (!token || exportingDataset) return;
    setExportingDataset(dataset);
    setExportError(null);
    try {
      const query = new URLSearchParams({ dataset });
      if (kamarId) query.set("kamar_id", kamarId);
      if (status) query.set("status", status);
      const response = await fetch(`/api/database/export?${query}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok) throw new Error(`Ekspor CSV gagal (${response.status}).`);
      const objectUrl = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = `inventaris-${dataset}.csv`;
      document.body.append(link);
      try {
        link.click();
      } finally {
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1_000);
      }
    } catch (cause) {
      setExportError(errorMessage(cause, "Ekspor CSV gagal."));
    } finally {
      setExportingDataset(null);
    }
  }

  function inspectStudent(santriId: string) {
    if (token) setInspected({ id: santriId, token });
  }

  function showRoomInTable(roomId: string) {
    setRoomFilter(roomId);
    setActiveTab("smart");
  }

  return (
    <section className="database-explorer min-w-0" aria-label="Penjelajah Database">
      <header className="card" style={{ padding: "1.25rem", marginBottom: "1rem" }}>
        <h2>Penjelajah Basis Data</h2>
        {overview && (
          <div className="badge" style={{ display: "block", marginBottom: "0.75rem", whiteSpace: "normal" }}>
            <strong>Cakupan akses: {ACCESS_SCOPE[overview.role].label}.</strong>{" "}
            {ACCESS_SCOPE[overview.role].detail}
          </div>
        )}
        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
          <button type="button" className="button primary min-h-[44px]" disabled={!token || loading} onClick={() => void loadOverview(onGlobalRefresh)}>
            {token && loading ? "Memperbarui…" : "Perbarui Data"}
          </button>
          {DATASETS.map(({ id, label }) => (
            <button key={id} type="button" className="button secondary min-h-[44px]" disabled={!overview || !!exportingDataset} onClick={() => void exportCsv(id)}>
              {exportingDataset === id ? `Mengunduh ${label}…` : `Unduh CSV ${label}`}
            </button>
          ))}
        </div>
      </header>

      {!token && <p role="status">Masuk untuk melihat data inventaris.</p>}
      {token && error && <p role="alert">{error}</p>}
      {token && exportError && <p role="alert">{exportError}</p>}
      {token && !overview && !error && <p role="status">Memuat basis data…</p>}

      {overview && (
        <>
          <div className="database-kpis" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 10rem), 1fr))", gap: "1rem", marginBottom: "1rem" }}>
            {[
              ["Total Santri", number.format(overview.summary.total_santri), `${number.format(overview.summary.total_kamar)} kamar`],
              ["Pakaian Aktif", number.format(overview.summary.total_pakaian_aktif), `${number.format(overview.summary.total_kategori_aktif)} kategori aktif`],
              ["Foto Siap", number.format(overview.summary.total_foto_ready), formatBytes(overview.summary.total_foto_bytes)],
              ["Santri Terverifikasi", number.format(overview.summary.status_breakdown.terverifikasi ?? 0), `${number.format(overview.summary.total_verifikasi)} catatan verifikasi`],
            ].map(([label, value, detail]) => (
              <article className="card" key={label} style={{ padding: "1rem" }}>
                <h3>{label}</h3>
                <strong style={{ display: "block", fontSize: "1.4rem" }}>{value}</strong>
                <small className="text-[12px]">{detail}</small>
              </article>
            ))}
          </div>

          <div className="queue-tabs mb-4" role="tablist" aria-label="Tampilan database">
            {TABS.map(({ id, label }, index) => {
              const tabCount =
                id === "smart" ? overview.santri.length
                : id === "matrix" ? overview.summary.total_kategori_aktif
                : id === "health" ? overview.anomalies.length
                : overview.tables_meta.length;
              return (
                <button
                  key={id}
                  ref={(button) => { tabButtons.current[index] = button; }}
                  id={`database-tab-${id}`}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === id}
                  aria-controls={`database-panel-${id}`}
                  tabIndex={activeTab === id ? 0 : -1}
                  className={activeTab === id ? "queue-tab active min-h-[44px]" : "queue-tab min-h-[44px]"}
                  onClick={() => setActiveTab(id)}
                  onKeyDown={(event) => {
                    const next = event.key === "Home" ? 0
                      : event.key === "End" ? TABS.length - 1
                      : event.key === "ArrowRight" ? (index + 1) % TABS.length
                      : event.key === "ArrowLeft" ? (index + TABS.length - 1) % TABS.length
                      : -1;
                    if (next < 0) return;
                    const nextTab = TABS[next];
                    if (!nextTab) return;
                    event.preventDefault();
                    setActiveTab(nextTab.id);
                    tabButtons.current[next]?.focus();
                  }}
                >
                  <span>{label}</span>
                  <span className="queue-tab-count">{tabCount}</span>
                </button>
              );
            })}
          </div>

          {TABS.map(({ id }) => (
            <div key={id} id={`database-panel-${id}`} role="tabpanel" aria-labelledby={`database-tab-${id}`} hidden={activeTab !== id}>
              {activeTab === id && id === "smart" && (
                <DatabaseSmartTable overview={overview} initialRoomId={roomFilter} onInspectStudent={inspectStudent} onOpenGallery={onOpenStudentGallery} onExportCsv={exportCsv} exportingDataset={exportingDataset} />
              )}
              {activeTab === id && id === "matrix" && (
                <DatabaseMatrixView overview={overview} onInspectStudent={inspectStudent} onExportMatrixCsv={(kamarId) => void exportCsv("matriks", kamarId)} exporting={exportingDataset === "matriks"} />
              )}
              {activeTab === id && id === "health" && (
                <DatabaseHealthView overview={overview} onInspectStudent={inspectStudent} onFilterRoomInTable={showRoomInTable} />
              )}
              {activeTab === id && id === "schema" && <DatabaseSchemaExplorer overview={overview} onInspectStudent={inspectStudent} />}
            </div>
          ))}
        </>
      )}

      {inspectedId && (
        <StudentQuickInspector
          key={inspectedId}
          santriId={inspectedId}
          token={token}
          canRecord={canRecord}
          canVerify={canVerify}
          api={api}
          onClose={() => setInspected(null)}
          onOpenFullGallery={(santriId: string = inspectedId) => {
            setInspected(null);
            onOpenStudentGallery(santriId);
          }}
          onDataChanged={() => loadOverview(onGlobalRefresh)}
        />
      )}
    </section>
  );
}
