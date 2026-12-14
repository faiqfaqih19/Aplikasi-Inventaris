import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CheckCircle2,
  Download,
  Eye,
  Filter,
  FolderOpen,
  Printer,
  Search,
} from "lucide-react";
import {
  PENDATAAN_STATUS_LABEL,
  type DatabaseOverviewPayload,
  type EnrichedStudent,
  type ExportDatasetKind,
  type PendataanStatus,
} from "../lib/database-types";
import { formatBytes } from "../lib/image";

export type DatabaseSmartTableProps = {
  overview: DatabaseOverviewPayload;
  initialRoomId?: string;
  onInspectStudent: (santriId: string) => void;
  onOpenGallery: (santriId: string) => void;
  onExportCsv: (dataset: ExportDatasetKind, kamarId?: string, status?: string) => void;
  exportingDataset: ExportDatasetKind | null;
};

type SortKey = "nama" | "kamar_kode" | "status_pendataan" | "pakaian_aktif" | "kategori_terisi" | "total_foto_bytes" | "updated_at";
type SortRule = { key: SortKey; direction: "asc" | "desc" };

const SORT_COLUMNS: { key: SortKey; label: string }[] = [
  { key: "nama", label: "Santri" },
  { key: "kamar_kode", label: "Kamar / Kelas" },
  { key: "status_pendataan", label: "Status" },
  { key: "pakaian_aktif", label: "Pakaian / Foto" },
  { key: "kategori_terisi", label: "Cakupan kategori" },
  { key: "total_foto_bytes", label: "Ukuran foto" },
  { key: "updated_at", label: "Pembaruan" },
];

const QUICK_FILTERS = {
  semua: { label: "Semua", matches: () => true },
  siap: { label: "Siap Diajukan", matches: (row: EnrichedStudent) => row.siap_diajukan },
  perbaikan: { label: "Perlu Perbaikan", matches: (row: EnrichedStudent) => row.status_pendataan === "perlu_perbaikan" },
  kosong: { label: "Tanpa Pakaian", matches: (row: EnrichedStudent) => row.pakaian_aktif === 0 },
  tanpaFoto: { label: "Pakaian Tanpa Foto", matches: (row: EnrichedStudent) => row.pakaian_tanpa_foto > 0 },
  menunggu: { label: "Menunggu Verifikasi", matches: (row: EnrichedStudent) => row.status_pendataan === "menunggu_verifikasi" },
};

type QuickFilter = keyof typeof QUICK_FILTERS;
const QUICK_KEYS = Object.keys(QUICK_FILTERS) as QuickFilter[];
const STATUS_KEYS = Object.keys(PENDATAAN_STATUS_LABEL) as PendataanStatus[];
const collator = new Intl.Collator("id-ID", { numeric: true, sensitivity: "base" });
const dateFormatter = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short" });
const fieldClass = "min-h-[44px] min-w-0 w-full rounded-box border border-[color:var(--inv-mist)] bg-[color-mix(in_srgb,var(--inv-mist)_22%,var(--inv-cream))] px-3 py-2 text-sm text-ink";
const printEscapes: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

function escapeHtml(value: string | number) {
  return String(value).replace(/[&<>"']/g, (character) => printEscapes[character] ?? character);
}

function formatDate(value: string) {
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? dateFormatter.format(timestamp) : "—";
}

function compareStudents(a: EnrichedStudent, b: EnrichedStudent, key: SortKey) {
  switch (key) {
    case "pakaian_aktif":
    case "kategori_terisi":
    case "total_foto_bytes":
      return a[key] - b[key];
    case "updated_at":
      return (Date.parse(a.updated_at) || 0) - (Date.parse(b.updated_at) || 0);
    case "status_pendataan":
      return collator.compare(PENDATAAN_STATUS_LABEL[a[key]], PENDATAAN_STATUS_LABEL[b[key]]);
    default:
      return collator.compare(a[key], b[key]);
  }
}

function getWarnings(row: EnrichedStudent) {
  return [
    ...(row.pakaian_tanpa_foto > 0 ? [`${row.pakaian_tanpa_foto} pakaian tanpa foto`] : []),
    ...(row.foto_failed > 0 ? [`${row.foto_failed} foto gagal`] : []),
  ];
}

function printRecap(rows: EnrichedStudent[], categoryTotal: number) {
  const popup = window.open("", "_blank");
  if (!popup) return false;

  popup.opener = null;
  const content = rows.map((row) => {
    const details = [
      PENDATAAN_STATUS_LABEL[row.status_pendataan],
      ...(row.siap_diajukan ? ["Siap diajukan"] : []),
    ].join(" · ");
    const counts = [`${row.pakaian_aktif} pakaian`, `${row.foto_ready} foto siap`, ...getWarnings(row)].join(" · ");
    return `<tr><td><strong>${escapeHtml(row.nama)}</strong><br>${escapeHtml(row.kode)}</td>
      <td>${escapeHtml(row.kamar_kode)} · ${escapeHtml(row.kamar_nama)}<br>${escapeHtml(row.kelas || "—")}</td>
      <td>${escapeHtml(details)}</td><td>${escapeHtml(counts)}</td>
      <td>${escapeHtml(row.kategori_terisi)} / ${escapeHtml(categoryTotal)}</td>
      <td>${escapeHtml(formatBytes(row.total_foto_bytes))}</td><td>${escapeHtml(formatDate(row.updated_at))}</td>
      <td class="note">${escapeHtml(row.latest_verifikasi?.catatan?.trim() || "—")}</td></tr>`;
  }).join("");

  popup.document.open();
  popup.document.write(`<!doctype html>
    <html lang="id"><head><meta charset="utf-8"><title>Rekap Pendataan Santri</title>
    <style>
      @page { size: A4 landscape; margin: 12mm; }
      body { font: 11px/1.45 system-ui, sans-serif; color: #17212b; }
      h1 { font-size: 22px; margin: 0 0 4px; }
      p { margin: 0 0 12px; }
      table { width: 100%; border-collapse: collapse; }
      thead { display: table-header-group; }
      tr { break-inside: avoid; }
      td, th { padding: 6px; border: 1px solid #ccd3d8; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
      th { background: #edf3f3; }
      .note { width: 22%; white-space: pre-wrap; }
    </style></head><body>
      <h1>Rekap Pendataan Santri</h1><p>${escapeHtml(rows.length)} santri · Dicetak ${escapeHtml(dateFormatter.format(new Date()))}</p>
      <table><thead><tr>${SORT_COLUMNS.map(({ label }) => `<th scope="col">${escapeHtml(label)}</th>`).join("")}<th scope="col">Catatan verifikasi</th></tr></thead>
      <tbody>${content || '<tr><td colspan="8">Tidak ada santri yang cocok dengan filter.</td></tr>'}</tbody></table>
    </body></html>`);
  popup.document.close();
  popup.focus();
  popup.print();
  return true;
}

export function DatabaseSmartTable({
  overview,
  initialRoomId,
  onInspectStudent,
  onOpenGallery,
  onExportCsv,
  exportingDataset,
}: DatabaseSmartTableProps) {
  const [query, setQuery] = useState("");
  const [roomId, setRoomId] = useState(initialRoomId ?? "");
  const [className, setClassName] = useState("");
  const [status, setStatus] = useState<PendataanStatus | "">("");
  const [quickFilter, setQuickFilter] = useState<QuickFilter>("semua");
  const [sortRules, setSortRules] = useState<SortRule[]>([{ key: "nama", direction: "asc" }]);
  const [printBlocked, setPrintBlocked] = useState(false);

  useEffect(() => {
    setRoomId(initialRoomId ?? "");
  }, [initialRoomId]);

  const classes = useMemo(
    () => [...new Set(overview.santri.map((row) => row.kelas).filter((value) => value.trim()))].sort(collator.compare),
    [overview.santri],
  );
  const rooms = useMemo(
    () => [...overview.kamar].sort((a, b) => collator.compare(a.kode, b.kode)),
    [overview.kamar],
  );
  const filteredStudents = useMemo(() => {
    const search = query.trim().toLocaleLowerCase("id-ID");
    return overview.santri.filter((row) => {
      if (roomId && row.kamar_id !== roomId) return false;
      if (className && row.kelas !== className) return false;
      if (status && row.status_pendataan !== status) return false;
      return !search || [row.nama, row.kode, row.kelas, row.kamar_nama, row.latest_verifikasi?.catatan]
        .some((value) => value?.toLocaleLowerCase("id-ID").includes(search));
    });
  }, [overview.santri, query, roomId, className, status]);

  const quickCounts = useMemo(() => {
    const counts: Record<QuickFilter, number> = { semua: 0, siap: 0, perbaikan: 0, kosong: 0, tanpaFoto: 0, menunggu: 0 };
    for (const row of filteredStudents) {
      for (const key of QUICK_KEYS) {
        if (QUICK_FILTERS[key].matches(row)) counts[key]++;
      }
    }
    return counts;
  }, [filteredStudents]);

  const rows = useMemo(() => filteredStudents.filter(QUICK_FILTERS[quickFilter].matches).sort((a, b) => {
    for (const { key, direction } of sortRules) {
      const difference = compareStudents(a, b, key);
      if (difference !== 0) return direction === "asc" ? difference : -difference;
    }
    return collator.compare(a.nama, b.nama) || collator.compare(a.kode, b.kode);
  }), [filteredStudents, quickFilter, sortRules]);

  function changeSort(key: SortKey, multi: boolean) {
    setSortRules((previous) => {
      const existing = previous.find((rule) => rule.key === key);
      const next: SortRule = { key, direction: existing?.direction === "asc" ? "desc" : "asc" };
      if (!multi) return [next];
      return existing ? previous.map((rule) => rule.key === key ? next : rule) : [...previous, next];
    });
  }

  const categoryTotal = overview.summary.total_kategori_aktif;
  const exporting = exportingDataset === "santri";

  return (
    <section aria-label="Tabel database santri" className="card overflow-hidden text-ink">
      <div className="space-y-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-[18px] font-semibold">
            <Filter aria-hidden="true" size={18} className="text-[color:var(--inv-lagoon)]" /> Data Santri
          </h2>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="button secondary min-h-[44px]" disabled={exportingDataset !== null}
              title="CSV mengikuti filter kamar dan status"
              onClick={() => onExportCsv("santri", roomId || undefined, status || undefined)}>
              <Download aria-hidden="true" size={16} /> {exporting ? "Mengunduh…" : "Unduh CSV"}
            </button>
            <button type="button" className="button secondary min-h-[44px]" onClick={() => setPrintBlocked(!printRecap(rows, categoryTotal))}>
              <Printer aria-hidden="true" size={16} /> Cetak Rekap
            </button>
          </div>
        </div>
        {printBlocked && <p role="alert" className="text-sm text-amber-700">Jendela cetak diblokir. Izinkan pop-up lalu coba lagi.</p>}

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr]">
          <label className="grid min-w-0 gap-1 text-sm font-medium">
            Cari santri
            <span className="relative">
              <Search aria-hidden="true" size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
              <input type="search" className={`${fieldClass} pl-9`} placeholder="Nama, kode, kelas, kamar, atau catatan"
                value={query} onChange={(event) => setQuery(event.target.value)} />
            </span>
          </label>
          <label className="grid min-w-0 gap-1 text-sm font-medium">
            Kamar
            <select className={fieldClass} value={roomId} onChange={(event) => setRoomId(event.target.value)}>
              <option value="">Semua kamar</option>
              {rooms.map((room) => <option key={room.id} value={room.id}>{room.kode} · {room.nama}</option>)}
            </select>
          </label>
          <label className="grid min-w-0 gap-1 text-sm font-medium">
            Kelas
            <select className={fieldClass} value={className} onChange={(event) => setClassName(event.target.value)}>
              <option value="">Semua kelas</option>
              {classes.map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
          <label className="grid min-w-0 gap-1 text-sm font-medium">
            Status pendataan
            <select className={fieldClass} value={status} onChange={(event) => setStatus(event.target.value as PendataanStatus | "")}>
              <option value="">Semua status</option>
              {STATUS_KEYS.map((value) => <option key={value} value={value}>{PENDATAAN_STATUS_LABEL[value]}</option>)}
            </select>
          </label>
        </div>

        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter cepat">
          {QUICK_KEYS.map((key) => (
            <button type="button" key={key} aria-pressed={quickFilter === key} onClick={() => setQuickFilter(key)}
              className={`min-h-[44px] rounded-full border px-3 py-1.5 text-sm ${quickFilter === key ? "border-[color:var(--inv-lagoon)] bg-[color-mix(in_srgb,var(--inv-sage)_32%,var(--inv-cream))] font-semibold text-ink" : "border-[color:var(--inv-mist)] text-muted hover:text-ink"}`}>
              {QUICK_FILTERS[key].label} <span className="ml-1 tabular-nums">{quickCounts[key]}</span>
            </button>
          ))}
        </div>
        <div className="flex flex-wrap justify-between gap-2 text-[12px] text-muted">
          <p aria-live="polite">{rows.length} dari {overview.santri.length} santri</p>
          <p>Gunakan Shift + klik untuk mengurutkan beberapa kolom.</p>
        </div>
      </div>

      <p className="px-4 py-2 text-[12px] text-subtle md:hidden">Geser untuk melihat kolom lain.</p>
      <div className="table-scroll max-w-full overflow-x-auto border-t border-[color:var(--inv-mist)]" role="region" aria-label="Tabel rekap santri" tabIndex={0}>
        <table className="w-full min-w-[68rem] text-left text-sm">
          <caption className="sr-only">Daftar santri dan rekap pendataan pakaian</caption>
          <thead className="bg-[color-mix(in_srgb,var(--inv-mist)_22%,var(--inv-cream))] text-muted">
            <tr>
              {SORT_COLUMNS.map(({ key, label }) => {
                const rank = sortRules.findIndex((rule) => rule.key === key);
                const direction = sortRules[rank]?.direction;
                const Icon = direction === "asc" ? ArrowUp : direction === "desc" ? ArrowDown : ArrowUpDown;
                return (
                  <th key={key} scope="col" className="whitespace-nowrap px-3 py-3 font-semibold"
                    aria-sort={rank === 0 ? (direction === "asc" ? "ascending" : "descending") : undefined}>
                    <button type="button" className="inline-flex min-h-[44px] min-w-[44px] items-center gap-1.5 rounded-sm hover:text-ink"
                      onClick={(event) => changeSort(key, event.shiftKey)}
                      title={direction ? `Prioritas ${rank + 1}, ${direction === "asc" ? "menaik" : "menurun"}` : `Urutkan: ${label}`}>
                      {label} <Icon aria-hidden="true" size={14} />
                      {rank >= 0 && sortRules.length > 1 && <sup className="text-[12px] tabular-nums">{rank + 1}</sup>}
                    </button>
                  </th>
                );
              })}
              <th scope="col" className="px-3 py-3 font-semibold">Catatan verifikasi</th>
              <th scope="col" className="px-3 py-3 font-semibold">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[color:var(--inv-mist)]">
            {rows.length === 0 && (
              <tr><td colSpan={SORT_COLUMNS.length + 2} className="px-4 py-10 text-center text-muted">
                Tidak ada santri yang cocok dengan filter.
              </td></tr>
            )}
            {rows.map((row) => {
              const initials = row.nama.trim().split(/\s+/).slice(0, 2).map((part) => part.charAt(0)).join("").toLocaleUpperCase("id-ID");
              const warnings = getWarnings(row);
              const coverage = categoryTotal > 0 ? Math.max(0, Math.min(100, Math.round(row.kategori_terisi / categoryTotal * 100))) : 0;
              const coverageLabel = `${row.kategori_terisi} / ${categoryTotal} kategori`;
              const note = row.latest_verifikasi?.catatan?.trim();
              return (
                <tr key={row.id} className="align-top hover:bg-[color-mix(in_srgb,var(--inv-mist)_22%,var(--inv-cream))]">
                  <th scope="row" className="px-3 py-3 font-normal">
                    <div className="flex items-center gap-2.5">
                      <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full bg-[color-mix(in_srgb,var(--inv-sage)_32%,var(--inv-cream))] text-[12px] font-semibold">{initials || "?"}</span>
                      <div><p className="font-semibold">{row.nama}</p><p className="text-[12px] text-muted">{row.kode}</p></div>
                    </div>
                  </th>
                  <td className="px-3 py-3">
                    <p className="font-medium" title={row.kamar_nama}>{row.kamar_kode ? `${row.kamar_kode} · ${row.kamar_nama}` : row.kamar_nama || "—"}</p>
                    <p className="text-[12px] text-muted">{row.kelas || "—"}</p>
                  </td>
                  <td className="px-3 py-3">
                    <div className="flex flex-col items-start gap-1.5">
                      <span className={`status status-${row.status_pendataan}`}>{PENDATAAN_STATUS_LABEL[row.status_pendataan]}</span>
                      {row.siap_diajukan && <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-1 text-[12px] font-medium text-emerald-800">
                        <CheckCircle2 aria-hidden="true" size={13} /> Siap diajukan
                      </span>}
                    </div>
                  </td>
                  <td className="px-3 py-3 tabular-nums">
                    <p>{row.pakaian_aktif} pakaian</p><p className="text-[12px] text-muted">{row.foto_ready} foto siap</p>
                    {warnings.map((warning) => <span key={warning} className="mt-1 flex w-fit items-center gap-1 rounded-full bg-amber-100 px-2 py-1 text-[12px] font-medium text-amber-900">
                      <AlertTriangle aria-hidden="true" size={13} className="shrink-0" /> {warning}
                    </span>)}
                  </td>
                  <td className="px-3 py-3">
                    <p className="whitespace-nowrap text-[12px] tabular-nums">{coverageLabel}</p>
                    <div role="progressbar" aria-label={`Cakupan kategori ${row.nama}`} aria-valuenow={coverage} aria-valuetext={coverageLabel}
                      className="mt-1.5 h-1.5 min-w-20 overflow-hidden rounded-full bg-[color:var(--inv-mist)]">
                      <div className="h-full rounded-full bg-[color:var(--inv-lagoon)]" style={{ width: `${coverage}%` }} />
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-3 py-3 tabular-nums">{formatBytes(row.total_foto_bytes)}</td>
                  <td className="px-3 py-3 text-[12px] text-muted">{formatDate(row.updated_at)}</td>
                  <td className="min-w-40 px-3 py-3 text-[12px] text-muted"><p title={note} className="line-clamp-2 wrap-anywhere">{note || "—"}</p></td>
                  <td className="px-3 py-3">
                    <div className="flex flex-wrap gap-1.5">
                      <button type="button" className="button secondary min-h-[44px]" aria-label={`Inspeksi ${row.nama}`} onClick={() => onInspectStudent(row.id)}>
                        <Eye aria-hidden="true" size={14} /> Inspeksi
                      </button>
                      <button type="button" className="button secondary min-h-[44px]" aria-label={`Galeri ${row.nama}`} onClick={() => onOpenGallery(row.id)}>
                        <FolderOpen aria-hidden="true" size={14} /> Galeri
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
