import { Download, Search } from "lucide-react";
import { useMemo, useState } from "react";
import type { DatabaseOverviewPayload } from "../lib/database-types";

export type DatabaseMatrixViewProps = {
  overview: DatabaseOverviewPayload;
  onInspectStudent: (santriId: string) => void;
  onExportMatrixCsv: (kamarId?: string) => void;
  exporting: boolean;
};

const controlClass = "min-h-[44px] min-w-0 w-full rounded-box border border-[color:var(--inv-mist)] bg-[color:var(--inv-cream)] px-3 py-2 text-sm text-ink";
const countClass = "inline-flex min-w-9 items-center justify-center rounded-box px-2 py-1 text-sm tabular-nums";

export function DatabaseMatrixView({
  overview,
  onInspectStudent,
  onExportMatrixCsv,
  exporting,
}: DatabaseMatrixViewProps) {
  const [search, setSearch] = useState("");
  const [selectedRoomId, setRoomId] = useState("");
  const [selectedCategoryId, setCategoryId] = useState("");
  const [incompleteOnly, setIncompleteOnly] = useState(false);

  const categories = useMemo(() => overview.kategori.filter((category) => category.aktif), [overview.kategori]);
  const roomId = overview.kamar.some((room) => room.id === selectedRoomId) ? selectedRoomId : "";
  const emptyCategoryId = categories.some((category) => category.id === selectedCategoryId) ? selectedCategoryId : "";
  const query = search.trim().toLowerCase();

  const { rows, totals, totalClothing, totalPhotos } = useMemo(() => {
    const rows = [];
    const totals = categories.map(() => 0);
    let totalClothing = 0;
    let totalPhotos = 0;

    for (const student of overview.santri) {
      if (roomId && student.kamar_id !== roomId) continue;
      if (query && !student.nama.toLowerCase().includes(query) && !student.kode.toLowerCase().includes(query)) continue;
      if (emptyCategoryId && (student.kategori_counts[emptyCategoryId] ?? 0) > 0) continue;

      const counts = categories.map((category) => student.kategori_counts[category.id] ?? 0);
      const filled = counts.filter((count) => count > 0).length;
      if (incompleteOnly && filled === categories.length) continue;

      rows.push({ student, counts, filled });
      counts.forEach((count, index) => { totals[index] = (totals[index] ?? 0) + count; });
      totalClothing += student.pakaian_aktif;
      totalPhotos += student.foto_ready;
    }

    return { rows, totals, totalClothing, totalPhotos };
  }, [categories, emptyCategoryId, incompleteOnly, overview.santri, query, roomId]);

  return (
    <section className="card min-w-0 space-y-5 p-4 sm:p-6" aria-label="Matriks pakaian santri">
      <div className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="block min-w-0 space-y-1 text-sm font-semibold text-ink">
          <span>Cari santri</span>
          <span className="relative block">
            <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-subtle" />
            <input
              type="search"
              className={`${controlClass} pl-9 font-normal`}
              placeholder="Nama atau kode"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </span>
        </label>
        <label className="block min-w-0 space-y-1 text-sm font-semibold text-ink">
          <span>Kamar</span>
          <select className={controlClass} value={roomId} onChange={(event) => setRoomId(event.target.value)}>
            <option value="">Semua kamar</option>
            {overview.kamar.map((room) => <option key={room.id} value={room.id}>{room.nama} ({room.kode})</option>)}
          </select>
        </label>
        <label className="block min-w-0 space-y-1 text-sm font-semibold text-ink">
          <span>Fokus Kategori Kosong</span>
          <select className={controlClass} value={emptyCategoryId} onChange={(event) => setCategoryId(event.target.value)} disabled={!categories.length}>
            <option value="">Tanpa fokus</option>
            {categories.map((category) => <option key={category.id} value={category.id}>{category.nama}</option>)}
          </select>
        </label>
        <button type="button" className="button primary min-h-[44px] inline-flex items-center justify-center gap-2" disabled={exporting} onClick={() => onExportMatrixCsv(roomId || undefined)}>
          <Download aria-hidden="true" className="size-4 shrink-0" />
          {exporting ? "Mengekspor…" : "Ekspor Matriks CSV"}
        </button>
        <label className="flex w-fit items-center gap-2 text-sm text-ink sm:col-span-2 lg:col-span-4">
          <input type="checkbox" checked={incompleteOnly} onChange={(event) => setIncompleteOnly(event.target.checked)} />
          Hanya santri belum lengkap semua kategori
        </label>
      </div>

      <div>
        <h3 className="mb-2 text-[16px] font-semibold text-ink">Cakupan Kategori Aktif</h3>
        {categories.length ? (
          <div className="flex flex-wrap gap-2">
            {categories.map((category) => {
              const selected = emptyCategoryId === category.id;
              return (
                <button
                  key={category.id}
                  type="button"
                  aria-pressed={selected}
                  className={`min-h-[44px] rounded-box border px-3 py-2 text-left text-sm ${selected ? "border-[color:var(--inv-lagoon)] bg-[color-mix(in_srgb,var(--inv-sage)_32%,var(--inv-cream))]" : "border-[color:var(--inv-mist)] bg-[color-mix(in_srgb,var(--inv-mist)_22%,var(--inv-cream))] hover:border-[color:var(--inv-lagoon)]"}`}
                  onClick={() => setCategoryId(selected ? "" : category.id)}
                >
                  <span className="block font-semibold text-ink">{category.nama}</span>
                  <span className="text-muted">{category.pakaian_aktif} pakaian aktif · </span>
                  <span className="font-bold text-[color:var(--inv-lagoon)]">{category.coverage_pct}%</span>
                </button>
              );
            })}
          </div>
        ) : <p className="text-sm text-muted">Tidak ada kategori aktif.</p>}
      </div>

      <p className="text-[12px] text-subtle md:hidden">Geser untuk melihat kolom lain.</p>
      <div className="table-scroll relative w-full min-w-0 max-w-full overflow-x-auto [contain:inline-size] rounded-box border border-[color:var(--inv-mist)]" role="region" aria-label="Heatmap kategori pakaian" tabIndex={0}>
        <table className="w-full border-separate border-spacing-0 text-sm text-ink">
          <caption className="sr-only">Jumlah pakaian aktif per santri dan kategori</caption>
          <thead className="bg-[color-mix(in_srgb,var(--inv-mist)_22%,var(--inv-cream))]">
            <tr>
              <th scope="col" className="sticky left-0 z-10 bg-[color:var(--inv-cream)] w-36 min-w-36 border-b border-r border-[color:var(--inv-mist)] px-3 py-3 text-left">Santri &amp; Kamar</th>
              {categories.map((category) => <th key={category.id} scope="col" className="min-w-24 border-b border-[color:var(--inv-mist)] px-3 py-3 text-center">{category.nama}</th>)}
              <th scope="col" className="whitespace-nowrap border-b border-[color:var(--inv-mist)] px-3 py-3">Total Pakaian</th>
              <th scope="col" className="whitespace-nowrap border-b border-[color:var(--inv-mist)] px-3 py-3">Foto Siap</th>
              <th scope="col" className="border-b border-[color:var(--inv-mist)] px-3 py-3">Kelengkapan</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ student, counts, filled }) => (
              <tr key={student.id} className="cursor-pointer hover:bg-[color-mix(in_srgb,var(--inv-mist)_22%,var(--inv-cream))] focus-within:bg-[color-mix(in_srgb,var(--inv-mist)_22%,var(--inv-cream))]" onClick={() => onInspectStudent(student.id)}>
                <th scope="row" className="sticky left-0 z-10 bg-[color:var(--inv-cream)] border-b border-r border-[color:var(--inv-mist)] px-3 py-2 text-left">
                  <button type="button" className="min-h-[44px] min-w-[44px] w-full max-w-full whitespace-normal wrap-anywhere text-left font-semibold text-ink hover:underline" aria-label={`Lihat detail ${student.nama} (${student.kode})`}>
                    {student.nama}
                  </button>
                  <span className="block text-[12px] font-normal text-muted">{student.kode} · {student.kamar_nama}</span>
                </th>
                {categories.map((category, index) => {
                  const count = counts[index] ?? 0;
                  return (
                    <td key={category.id} className="border-b border-[color:var(--inv-mist)] px-3 py-2 text-center">
                      <span className={`${countClass} ${count === 0 ? "border border-dashed border-rose-300 bg-rose-50 text-rose-800" : count === 1 ? "bg-[color-mix(in_srgb,var(--inv-sage)_32%,var(--inv-cream))] text-[color:var(--inv-lagoon)] font-bold" : "bg-[color:var(--inv-lagoon)] text-[color:var(--inv-cream)] font-bold"}`}>{count}</span>
                    </td>
                  );
                })}
                <td className="border-b border-[color:var(--inv-mist)] px-3 py-2 text-center font-semibold tabular-nums">{student.pakaian_aktif}</td>
                <td className="border-b border-[color:var(--inv-mist)] px-3 py-2 text-center tabular-nums">{student.foto_ready}</td>
                <td className="border-b border-[color:var(--inv-mist)] px-3 py-2 text-center tabular-nums">
                  {categories.length ? (
                    <span className={filled === categories.length ? "status status-terverifikasi" : "font-semibold text-muted"}>
                      {filled}/{categories.length}<span className="sr-only"> kategori terisi</span>
                    </span>
                  ) : "—"}
                </td>
              </tr>
            ))}
            {!rows.length && (
              <tr><td colSpan={categories.length + 4} className="border-b border-[color:var(--inv-mist)] px-4 py-8 text-left text-muted">Tidak ada santri yang sesuai dengan filter.</td></tr>
            )}
          </tbody>
          <tfoot className="bg-[color-mix(in_srgb,var(--inv-mist)_22%,var(--inv-cream))] font-bold tabular-nums">
            <tr>
              <th scope="row" className="sticky left-0 z-10 bg-[color:var(--inv-cream)] border-r border-[color:var(--inv-mist)] px-3 py-3 text-left">Total ({rows.length} santri)</th>
              {categories.map((category, index) => <td key={category.id} className="px-3 py-3 text-center">{totals[index]}</td>)}
              <td className="px-3 py-3 text-center">{totalClothing}</td>
              <td className="px-3 py-3 text-center">{totalPhotos}</td>
              <td className="px-3 py-3 text-center">—</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}
