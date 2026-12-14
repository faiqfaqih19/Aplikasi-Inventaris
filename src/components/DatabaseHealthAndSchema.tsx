import { useMemo, useState } from "react";
import {
  AlertTriangle, ArrowRight, CheckCircle2, Database, Download, Info, Layers, Lock, Search, ShieldCheck,
} from "lucide-react";
import type { DatabaseAnomaly, DatabaseOverviewPayload, TableMetaSummary } from "../lib/database-types";
import { formatBytes } from "../lib/image";

export type DatabaseHealthViewProps = {
  overview: DatabaseOverviewPayload;
  onInspectStudent: (santriId: string) => void;
  onFilterRoomInTable: (kamarId: string) => void;
};

export type DatabaseSchemaExplorerProps = {
  overview: DatabaseOverviewPayload;
  onInspectStudent: (santriId: string) => void;
};

type Severity = DatabaseAnomaly["severity"];
const priorities = [
  { key: "high", label: "Tinggi", icon: AlertTriangle, tone: "border-red-200 bg-red-50 text-red-700" },
  { key: "medium", label: "Sedang", icon: AlertTriangle, tone: "border-amber-200 bg-amber-50 text-amber-800" },
  { key: "info", label: "Info", icon: Info, tone: "border-teal-200 bg-teal-50 text-teal-800" },
] as const;

function percent(value: number) {
  return Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 0;
}

function Meter({ value, label }: { value: number; label: string }) {
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value}
      className="h-2 overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--inv-mist)_22%,var(--inv-cream))] ring-1 ring-inset ring-line">
      <div className="h-full rounded-full bg-[color:var(--inv-lagoon)]" style={{ width: `${value}%` }} />
    </div>
  );
}

export function DatabaseHealthView({ overview, onInspectStudent, onFilterRoomInTable }: DatabaseHealthViewProps) {
  const [priority, setPriority] = useState<Severity | "all">("all");
  const grouped: Record<Severity, DatabaseAnomaly[]> = { high: [], medium: [], info: [] };
  for (const anomaly of overview.anomalies) grouped[anomaly.severity].push(anomaly);
  const score = percent(100 - grouped.high.length * 10 - grouped.medium.length * 4);
  const visible = priority === "all" ? priorities.flatMap(({ key }) => grouped[key]) : grouped[priority];
  const rooms = [...overview.kamar].sort((a, b) => a.completion_pct - b.completion_pct);

  return (
    <div className="space-y-4 text-ink">
      <section className="card space-y-4 p-5">
        <h2 className="flex items-center gap-2 text-lg font-semibold"><ShieldCheck size={20} aria-hidden="true" /> Skor Kesehatan Basis Data</h2>
        <p className="text-4xl font-semibold tabular-nums">{score}%</p>
        <Meter value={score} label="Skor kesehatan database" />
        <p className="text-sm text-muted">Skor dimulai dari 100: −10 poin per temuan tinggi dan −4 per temuan sedang. Temuan info tidak mengurangi skor.</p>
        <div role="group" aria-label="Filter prioritas temuan" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <button type="button" aria-pressed={priority === "all"} onClick={() => setPriority("all")}
            className={`rounded-box border border-[color:var(--inv-mist)] bg-[color-mix(in_srgb,var(--inv-mist)_22%,var(--inv-cream))] p-3 text-left ${priority === "all" ? "ring-2 ring-[color:var(--inv-lagoon)]" : ""}`}>
            <span className="block text-sm">Semua</span><strong className="text-xl tabular-nums">{overview.anomalies.length}</strong>
          </button>
          {priorities.map(({ key, label, icon: Icon, tone }) => (
            <button key={key} type="button" aria-pressed={priority === key} onClick={() => setPriority(key)}
              className={`rounded-box border p-3 text-left ${tone} ${priority === key ? "ring-2 ring-current" : ""}`}>
              <span className="flex items-center gap-1.5 text-sm"><Icon size={15} aria-hidden="true" />{label}</span>
              <strong className="text-xl tabular-nums">{grouped[key].length}</strong>
            </button>
          ))}
        </div>
      </section>

      <section className="card space-y-3 p-5">
        <h2 className="text-lg font-semibold">Temuan Basis Data <span className="text-sm font-normal text-muted">({visible.length})</span></h2>
        {visible.length === 0 ? (
          <p className="flex items-center gap-2 text-sm text-muted"><CheckCircle2 size={16} aria-hidden="true" />Tidak ada temuan untuk filter ini.</p>
        ) : (
          <ul className="divide-y divide-[color:var(--inv-mist)]">
            {visible.map((anomaly) => {
              const { santri_id: studentId, kamar_id: roomId } = anomaly;
              const style = priorities.find(({ key }) => key === anomaly.severity)!;
              return (
                <li key={anomaly.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`rounded-full border px-2 py-0.5 text-[12px] ${style.tone}`}>{style.label}</span>
                      <h3 className="font-medium">{anomaly.title}</h3>
                    </div>
                    <p className="text-sm text-muted">{anomaly.detail}</p>
                  </div>
                  {studentId ? <button type="button" className="button secondary min-h-[44px]" onClick={() => onInspectStudent(studentId)}>Inspeksi Santri</button>
                    : roomId ? <button type="button" className="button secondary min-h-[44px]" onClick={() => onFilterRoomInTable(roomId)}>Buka Kamar di Tabel</button>
                    : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="card space-y-3 p-5">
        <h2 className="text-lg font-semibold">Perbandingan Kelengkapan Antar Kamar</h2>
        {rooms.length === 0 ? <p className="text-sm text-muted">Belum ada kamar dalam cakupan akses Anda.</p> : (
          <ul className="grid gap-3 md:grid-cols-2">
            {rooms.map((room) => {
              const completion = percent(Math.round(room.completion_pct));
              return (
                <li key={room.id} className="space-y-3 rounded-box border border-[color:var(--inv-mist)] bg-[color-mix(in_srgb,var(--inv-mist)_22%,var(--inv-cream))] p-4">
                  <div className="flex items-baseline justify-between gap-2">
                    <h3 className="font-semibold">{room.nama} <span className="text-[12px] font-normal text-muted">{room.kode}</span></h3>
                    <span className="text-sm font-medium tabular-nums">{completion}%</span>
                  </div>
                  <Meter value={completion} label={`Kelengkapan ${room.nama}`} />
                  <p className="text-sm text-muted">{room.total_santri} santri · {room.pakaian_aktif} pakaian aktif · {room.foto_ready} foto siap ({formatBytes(room.total_bytes)})</p>
                  <p className="text-sm"><span className="font-medium">Musyrifah:</span> {room.musyrifah_names.join(", ") || "Belum ditugaskan"}</p>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

const relationChains = [
  ["kamar", "santri", "pakaian", "foto_pakaian [R2]"],
  ["santri", "verifikasi"],
  ["kategori", "pakaian"],
  ["profiles", "penugasan_kamar", "kamar"],
  ["profiles", "audit_log"],
  ["foto_pakaian", "sync_jobs"],
] as const;

const roleScope: Record<DatabaseOverviewPayload["role"], string> = {
  admin: "Tampilan admin dapat memuat profil staf, penugasan kamar, dan audit terbaru jika tersedia dalam salinan data.",
  koordinator: "Tampilan koordinator memuat data inventaris sesuai akses yang diberikan server.",
  musyrifah: "Tampilan musyrifah mencakup seluruh kamar, tanpa data khusus admin.",
};

type Row = Record<string, unknown>;
type Dataset = {
  key: string;
  label: string;
  rows: readonly Row[];
  firstColumns?: readonly string[];
  meta?: TableMetaSummary;
  inspect?: "id" | "santri_id";
};

function buildDatasets(overview: DatabaseOverviewPayload): Dataset[] {
  const datasets: Dataset[] = [
    { key: "santri", label: "Santri", rows: overview.santri, firstColumns: ["nama", "kode", "kamar_nama", "status_pendataan"], inspect: "id" },
    { key: "kamar", label: "Kamar", rows: overview.kamar, firstColumns: ["nama", "kode", "total_santri", "completion_pct"] },
    { key: "kategori", label: "Kategori", rows: overview.kategori, firstColumns: ["nama", "aktif", "pakaian_aktif", "coverage_pct"] },
    { key: "anomalies", label: "Temuan", rows: overview.anomalies, firstColumns: ["title", "severity", "detail", "santri_nama"], inspect: "santri_id" },
  ];
  if (overview.admin_extra) {
    datasets.push(
      { key: "staff", label: "Staf", rows: overview.admin_extra.staff, firstColumns: ["nama", "email", "role", "aktif"] },
      { key: "assignments", label: "Penugasan", rows: overview.admin_extra.assignments, firstColumns: ["musyrifah_nama", "kamar_nama"] },
      { key: "recent_audits", label: "Audit Terbaru", rows: overview.admin_extra.recent_audits, firstColumns: ["aksi", "actor_nama", "entity_type", "created_at"] },
    );
  }
  return datasets;
}

const tableDatasetKeys: Partial<Record<string, string>> = {
  santri: "santri", kamar: "kamar", kategori: "kategori", kategori_pakaian: "kategori", anomalies: "anomalies",
  profiles: "staff", staff: "staff", penugasan_kamar: "assignments", assignments: "assignments",
  audit_log: "recent_audits", recent_audits: "recent_audits",
};

function cellText(value: unknown): string {
  if (value == null) return "—";
  if (typeof value === "boolean") return value ? "Ya" : "Tidak";
  if (Array.isArray(value) && value.every((item) => typeof item === "string")) return value.join(", ") || "—";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

function downloadSnapshot(overview: DatabaseOverviewPayload) {
  const blob = new Blob([JSON.stringify(overview, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `snapshot-database-${overview.generated_at.slice(0, 10).replace(/[^\d-]/g, "") || "inventaris"}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function DatabaseSchemaExplorer({ overview, onInspectStudent }: DatabaseSchemaExplorerProps) {
  const [selection, setSelection] = useState("dataset:santri");
  const [query, setQuery] = useState("");
  const { datasets, tables } = useMemo(() => {
    const datasets = buildDatasets(overview);
    const tables: Dataset[] = overview.tables_meta.map((meta) => {
      const dataset = datasets.find(({ key }) => key === tableDatasetKeys[meta.table]);
      return { ...dataset, key: `table:${meta.table}`, label: meta.label, rows: dataset?.rows ?? [], meta };
    });
    return { datasets, tables };
  }, [overview]);
  const active = tables.find(({ key }) => key === selection)
    ?? datasets.find(({ key }) => `dataset:${key}` === selection)
    ?? datasets[0]!;
  const activeKey = active.meta ? active.key : `dataset:${active.key}`;
  const columns = useMemo(() => Array.from(new Set([
    ...(active.firstColumns ?? []), ...active.rows.flatMap((row) => Object.keys(row)),
  ])), [active]);
  const tokens = query.trim().toLocaleLowerCase("id-ID").split(/\s+/).filter(Boolean);
  const rows = tokens.length ? active.rows.filter((row) => {
    const text = Object.values(row).map(cellText).join(" ").toLocaleLowerCase("id-ID");
    return tokens.every((token) => text.includes(token));
  }) : active.rows;
  const inspectColumn = active.inspect;

  function choose(key: string) {
    setSelection(key);
    setQuery("");
  }

  return (
    <div className="space-y-4 text-ink">
      <section className="card space-y-4 p-5">
        <h2 className="flex items-center gap-2 text-lg font-semibold"><Layers size={20} aria-hidden="true" /> Peta Relasi Basis Data</h2>
        <ul className="space-y-2" aria-label="Rantai relasi tabel">
          {relationChains.map((chain) => (
            <li key={chain.join("/")} className="flex flex-wrap items-center gap-2">
              {chain.map((table, index) => (
                <span key={table} className="inline-flex items-center gap-2">
                  {index > 0 && <ArrowRight size={14} className="text-muted" aria-label="terhubung ke" />}
                  <code className="rounded-box border border-[color:var(--inv-mist)] bg-[color-mix(in_srgb,var(--inv-mist)_22%,var(--inv-cream))] px-2 py-1 text-[12px] sm:text-sm">{table}</code>
                </span>
              ))}
            </li>
          ))}
        </ul>
        <p className="text-[12px] text-muted">R2 menyimpan berkas foto; <i lang="en">snapshot</i> memuat data dan ringkasannya, bukan berkas foto.</p>
        <div className="rounded-box border border-[color:var(--inv-mist)] bg-[color-mix(in_srgb,var(--inv-mist)_22%,var(--inv-cream))] p-3">
          <h3 className="flex items-center gap-2 text-[16px] font-semibold"><Lock size={15} aria-hidden="true" /> Cakupan RLS · {overview.role}</h3>
          <p className="mt-1 text-sm text-muted">{roleScope[overview.role]} Catatan cakupan tiap tabel tersedia pada pemilih tabel.</p>
        </div>
      </section>

      <section className="card space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-lg font-semibold"><Database size={20} aria-hidden="true" /> Penjelajah Data</h2>
          <button type="button" className="button secondary min-h-[44px]" onClick={() => downloadSnapshot(overview)}>
            <Download size={16} aria-hidden="true" /> <span>Unduh <i lang="en">Snapshot</i> JSON</span>
          </button>
        </div>
        {tables.length > 0 && (
          <label className="flex flex-wrap items-center gap-2 text-sm font-medium">
            Tabel basis data
            <select className="min-h-[44px] min-w-0 max-w-full rounded-box border border-[color:var(--inv-mist)] bg-[color-mix(in_srgb,var(--inv-mist)_22%,var(--inv-cream))] px-3 py-2 text-ink" value={active.meta ? active.key : ""} onChange={(event) => choose(event.currentTarget.value || "dataset:santri")}>
              <option value="">Pilih tabel…</option>
              {tables.map(({ key, label, meta }) => <option key={key} value={key}>{label} ({meta?.row_count})</option>)}
            </select>
          </label>
        )}
        <div role="group" aria-label="Kumpulan data salinan" className="flex flex-wrap gap-2">
          {datasets.map(({ key, label }) => (
            <button key={key} type="button" aria-pressed={activeKey === `dataset:${key}`}
              className={`button min-h-[44px] ${activeKey === `dataset:${key}` ? "primary" : "secondary"}`} onClick={() => choose(`dataset:${key}`)}>{label}</button>
          ))}
        </div>
        {active.meta && (
          <div className="rounded-box border border-[color:var(--inv-mist)] bg-[color-mix(in_srgb,var(--inv-mist)_22%,var(--inv-cream))] p-3 text-sm">
            <h3 className="font-semibold">{active.meta.label} · {active.meta.row_count} baris</h3>
            <p className="text-muted">{active.meta.description}</p>
            {active.meta.scope_note && <p className="mt-1 text-muted"><strong>Cakupan:</strong> {active.meta.scope_note}</p>}
          </div>
        )}
        {active.meta && !active.firstColumns ? (
          <p className="text-sm text-muted"><i lang="en">Snapshot</i> hanya menyediakan metadata untuk tabel ini.</p>
        ) : (
          <>
            <label className="flex items-center gap-2 rounded-box border border-[color:var(--inv-mist)] bg-[color-mix(in_srgb,var(--inv-mist)_22%,var(--inv-cream))] px-3 py-2">
              <Search size={16} className="shrink-0 text-muted" aria-hidden="true" />
              <input type="search" aria-label={`Cari data ${active.label} di semua kolom`} placeholder="Cari di semua kolom…"
                className="min-h-[44px] min-w-0 w-full bg-transparent text-sm text-ink" value={query} onChange={(event) => setQuery(event.currentTarget.value)} />
            </label>
            <p className="text-sm text-muted" aria-live="polite">{rows.length} dari {active.rows.length} baris <i lang="en">snapshot</i></p>
            {rows.length > 0 && <p className="text-[12px] text-subtle md:hidden">Geser untuk melihat kolom lain.</p>}
            {rows.length === 0 ? <p className="text-sm text-muted">{query.trim() ? "Tidak ada hasil yang cocok." : "Belum ada data."}</p> : (
              <div className="table-scroll max-h-96 max-w-full overflow-auto rounded-box border border-[color:var(--inv-mist)]" role="region" aria-label={`Data ${active.label}`} tabIndex={0}>
                <table className="w-full text-left text-sm">
                  <thead className="sticky top-0 bg-[color-mix(in_srgb,var(--inv-mist)_22%,var(--inv-cream))]">
                    <tr>{columns.map((column) => <th scope="col" key={column} className="whitespace-nowrap px-3 py-2 font-medium">{column.replace(/_/g, " ")}</th>)}</tr>
                  </thead>
                  <tbody className="divide-y divide-[color:var(--inv-mist)]">
                    {rows.map((row, index) => {
                      const studentId = inspectColumn ? row[inspectColumn] : undefined;
                      const nameColumn = inspectColumn === "id" ? "nama" : "santri_nama";
                      return (
                        <tr key={JSON.stringify([row.id ?? row.user_id, row.kamar_id, index])}>
                          {columns.map((column) => (
                            <td key={column} className="min-w-24 max-w-xs wrap-break-word px-3 py-2 align-top">
                              {column === nameColumn && typeof studentId === "string" && studentId ? (
                                <button type="button" className="min-h-[44px] min-w-[44px] wrap-anywhere text-left font-medium underline underline-offset-2" onClick={() => onInspectStudent(studentId)}>
                                  {row[column] ? cellText(row[column]) : "Inspeksi Santri"}
                                </button>
                              ) : cellText(row[column])}
                            </td>
                          ))}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
