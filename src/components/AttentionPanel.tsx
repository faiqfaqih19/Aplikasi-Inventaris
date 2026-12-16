import { Component, useEffect, useState, type ReactNode } from "react";

type Code = "wali_belum_mengisi" | "tanpa_qr_wali" | "foto_bermasalah" | "belum_difoto_lama" | "verifikasi_lama";
type Item = {
  kode: Code; judul: string; keterangan: string; tingkat: "tinggi" | "sedang" | "info"; jumlah: number;
  contoh: { santri_id: string; nama: string; kode: string; kamar_id: string; keterangan: string }[];
  per_kamar: { kamar_id: string; jumlah: number }[];
};
type Report = {
  tanggal_masuk: string; fase: "sebelum_masuk" | "setelah_masuk"; hari_ke_masuk: number;
  batas_belum_difoto_hari: number; dihitung_pada: string; items: Item[];
};
type Props = {
  api: (path: string, options?: RequestInit) => Promise<Report>;
  roomName: (id: string) => string;
  navigate: (page: "santri", id: string) => void;
  onFilter: (status: string) => void;
};
const priorities = {
  tinggi: { order: 0, label: "Segera", color: "bg-[var(--inv-blush)]" },
  sedang: { order: 1, label: "Perlu perhatian", color: "bg-[var(--inv-cream)]" },
  info: { order: 2, label: "Info", color: "bg-[var(--inv-mist)]" },
};
const filters: Partial<Record<Code, string>> = {
  wali_belum_mengisi: "belum_dimulai", belum_difoto_lama: "belum_difoto", verifikasi_lama: "menunggu_verifikasi",
};
const button = "button secondary min-h-[44px] min-w-[44px]";
const dateFormat = new Intl.DateTimeFormat("id-ID", { dateStyle: "long", timeZone: "UTC" });
function context(report: Report) {
  const days = report.hari_ke_masuk;
  if (days === 0) return "Hari ini santri masuk";
  if (days < 0) return `H+${-days} sejak santri masuk`;
  return `Santri masuk ${dateFormat.format(new Date(report.tanggal_masuk))} · H-${days}`;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
// Respons tak sesuai kontrak dianggap gagal muat. Tanpa ini render melempar galat dan seluruh aplikasi ikut tidak tampil.
function isReport(value: unknown): value is Report {
  if (!isObject(value) || !Array.isArray(value.items) || typeof value.hari_ke_masuk !== "number" || typeof value.tanggal_masuk !== "string") return false;
  return value.items.every((item) => isObject(item)
    && typeof item.kode === "string" && typeof item.judul === "string" && typeof item.keterangan === "string"
    && typeof item.jumlah === "number" && typeof item.tingkat === "string" && item.tingkat in priorities
    && Array.isArray(item.contoh) && Array.isArray(item.per_kamar));
}

// Galat render apa pun di panel tidak boleh menjatuhkan dashboard dan menu lain.
class PanelBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed
      ? <section className="card" role="alert"><h2 className="text-[22px] font-bold">Perlu tindakan</h2><p className="text-[14px]">Panel perlu tindakan belum dapat ditampilkan.</p></section>
      : this.props.children;
  }
}

export function AttentionPanel({ isAdmin, ...props }: Props & { isAdmin: boolean }) {
  return isAdmin ? <PanelBoundary><AdminPanel {...props} /></PanelBoundary> : null;
}

function AdminPanel({ api, roomName, navigate, onFilter }: Props) {
  const [version, refresh] = useState(0);
  const [report, setReport] = useState<Report | "loading" | "error">("loading");
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setReport("loading");
    api("/api/perhatian", { signal }).then(
      data => { if (!signal.aborted) setReport(isReport(data) ? data : "error"); },
      () => { if (!signal.aborted) setReport("error"); },
    );
    return () => controller.abort();
  }, [api, version]);
  const reload = () => refresh(v => v + 1);
  const items = typeof report === "object" ? report.items : [];
  const active = items.filter(i => i.jumlah > 0).sort((a, b) => priorities[a.tingkat].order - priorities[b.tingkat].order);
  const safe = items.filter(i => i.jumlah === 0);
  return <section aria-labelledby="attention-title" className="card space-y-4 text-[14px] text-ink [overflow-wrap:anywhere]">
    <header className="flex flex-wrap items-start justify-between gap-2">
      <div><h2 id="attention-title" className="text-[22px] font-bold">Perlu tindakan</h2>
        {typeof report === "object" && <p>{context(report)}</p>}
      </div>
      <button type="button" className={button} onClick={reload}>Segarkan</button>
    </header>
    {report === "loading" ? <div role="status">Memuat panel…<div aria-hidden="true" className="mt-2 h-3 w-2/3 rounded bg-line" /></div>
    : report === "error" ? <div role="alert"><p>Panel perlu tindakan belum dapat dimuat.</p>
      <button type="button" className={button} onClick={reload}>Coba lagi</button></div>
    : <>
      {active.length > 0 && <ul className="grid gap-3 md:grid-cols-2">{active.map(item => {
        const level = priorities[item.tingkat];
        const filter = filters[item.kode];
        return <li key={item.kode} className="min-w-0 space-y-2 rounded-xl border border-line p-4">
          <span className={`inline-block rounded-full px-3 py-1 text-[12px] font-bold ${level.color}`}>{level.label}</span>
          <div className="flex items-baseline justify-between gap-3"><h3 className="text-[18px] font-bold">{item.judul}</h3>
            <strong className="text-[26px]">{item.jumlah.toLocaleString("id-ID")}</strong></div>
          <p>{item.keterangan}</p>
          {item.per_kamar.length > 0 && <ul aria-label="Jumlah per kamar" className="flex flex-wrap gap-2">{item.per_kamar.map(k =>
            <li key={k.kamar_id} className="rounded-full bg-page px-3 py-1 text-[12px]">{roomName(k.kamar_id)}: {k.jumlah}</li>)}</ul>}
          {item.contoh.length > 0 && <ul aria-label="Contoh santri" className="divide-y divide-line">{item.contoh.map(s =>
            <li key={s.santri_id} className="flex items-center justify-between gap-2 py-2"><div className="min-w-0"><b>{s.nama}</b> · {s.kode}<p>{s.keterangan}</p></div>
              <button type="button" className={button} aria-label={`Buka ${s.nama}`} onClick={() => navigate("santri", s.santri_id)}>Buka</button></li>)}</ul>}
          {filter && <button type="button" className={button} onClick={() => onFilter(filter)}>Lihat semua</button>}
        </li>;
      })}</ul>}
      {safe.length > 0 && <div className="border-t border-line pt-3"><h3 className="text-[17px] font-bold">Aman</h3>
        <ul className="mt-2 flex flex-wrap gap-2">{safe.map(i => <li key={i.kode} className="rounded-full bg-[var(--inv-sage)] px-3 py-1"><span aria-hidden="true">✓ </span>{i.judul}</li>)}</ul></div>}
      {items.length === 0 && <p>Tidak ada kategori untuk ditampilkan.</p>}
    </>}
  </section>;
}
