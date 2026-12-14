import { Tag } from "lucide-react";
import { nameTagPlacements } from "../lib/name-tag-rules";

/** Kartu letak name tag untuk kategori yang dipilih; kosong bila kategori belum punya aturan. */
export function NameTagGuide({ nama }: { nama?: string | null }) {
  const rows = nameTagPlacements(nama);
  if (!rows) return null;
  return (
    <aside aria-label={`Letak name tag ${nama}`} className="rounded-xl border border-[color:var(--inv-sage)] bg-[color:var(--inv-cream)] p-3 text-[color:var(--inv-lagoon)]">
      <p className="mb-1 flex items-center gap-2 text-sm font-bold"><Tag aria-hidden="true" size={16} /><span>Letak <i lang="en">name tag</i></span></p>
      <ul className="m-0 list-disc space-y-0.5 pl-5 text-sm">
        {rows.map((row) => <li key={row}>{row}</li>)}
      </ul>
    </aside>
  );
}
