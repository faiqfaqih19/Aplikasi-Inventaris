import { NameTagGuide } from "./NameTagGuide";
import { useState } from "react";
import { AlertCircle, CheckCircle2, Link2, Loader2 } from "lucide-react";
import { formatCategoryLimit } from "../lib/category-limit";
import type { CompressedPhoto } from "../lib/image";

// Pencocokan foto dengan catatan teks wali. Opsional: tombol Simpan Foto biasa tetap berfungsi
// bila analisis gagal. Hanya satu turunan kecil foto yang dikirim ke AI oleh server; tidak ada nama/ID santri.

export type MatchCandidate = { id: string; warna: string | null; kategori?: string | null; ciri_khusus?: string | null };
type Analyze = {
  staging_id: string;
  outcome: "attached" | "choose" | "create" | "already_attached";
  candidates?: MatchCandidate[];
  candidate?: MatchCandidate | null;
};
type Phase = "idle" | "busy" | "choose" | "create" | "error";
type Category = { id: string; nama: string; aktif: boolean; batas_jumlah?: number | null };

type Props = {
  studentId: string;
  photo: CompressedPhoto;
  categories: Category[];
  api: <T>(path: string, options?: RequestInit) => Promise<T>;
  disabled?: boolean;
  onBusy: (busy: boolean) => void;
  onDone: (categoryName: string, createdCategoryId?: string) => Promise<void> | void;
};

const box = "rounded-xl border border-[color:var(--inv-mist)] bg-[color-mix(in_srgb,var(--inv-mist)_22%,var(--inv-cream))] p-3.5 space-y-3";
const btn = "min-h-[44px] px-4 py-2.5 rounded-xl text-sm font-bold flex items-center justify-center gap-2 transition-colors disabled:opacity-60";

export function ClothingMatchPanel({ studentId, photo, categories, api, disabled, onBusy, onDone }: Props) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [stagingId, setStagingId] = useState("");
  const [candidates, setCandidates] = useState<MatchCandidate[]>([]);
  const [kategoriId, setKategoriId] = useState("");
  const [warna, setWarna] = useState("");
  const [ciri, setCiri] = useState("");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const active = categories.filter((c) => c.aktif);
  const selected = active.find(c => c.id === kategoriId);

  const run = async (next: Phase, job: () => Promise<void>) => {
    setError("");
    setPhase("busy");
    onBusy(true);
    try {
      await job();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Pencocokan foto gagal.");
      setPhase(next);
    } finally {
      onBusy(false);
    }
  };

  const analyze = () => run("error", async () => {
    // Retry aman: server mengembalikan staging yang sama untuk foto yang sama.
    const res = await api<Analyze>("/api/clothing-match/analyze", {
      method: "POST",
      headers: { "Content-Type": "image/webp", "X-Santri-Id": studentId, "X-Checksum": photo.checksum },
      body: photo.blob,
    });
    setStagingId(res.staging_id);
    setCandidates(res.candidates ?? []);
    if (res.outcome === "attached" || res.outcome === "already_attached") {
      setNote("");
      await onDone(res.candidate?.kategori || "Pakaian wali");
    } else {
      setNote(res.outcome === "choose" ? "Beberapa catatan wali mirip. Pilih satu atau buat pakaian baru." : "Tidak ada catatan wali yang cocok.");
      setPhase(res.outcome === "choose" ? "choose" : "create");
    }
  });

  const attach = (c: MatchCandidate) => run("choose", async () => {
    await api("/api/clothing-match/commit", { method: "POST", body: JSON.stringify({ staging_id: stagingId, mode: "attach", pakaian_id: c.id }) });
    await onDone(c.kategori || "Pakaian wali");
  });

  const create = () => run("create", async () => {
    if (!selected) throw new Error("Pilih kategori pakaian terlebih dahulu.");
    await api("/api/clothing-match/commit", {
      method: "POST",
      body: JSON.stringify({ staging_id: stagingId, mode: "create", kategori_id: kategoriId, warna: warna.trim() || null, ciri_khusus: ciri.trim() || null }),
    });
    await onDone(selected.nama, selected.id);
  });

  const busy = phase === "busy";
  return (
    <div className={box} aria-label="Cocokkan foto dengan catatan wali">
      <p className="text-xs font-bold uppercase tracking-wider text-[#465565]">Atau cocokkan dengan catatan wali</p>
      {error && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 flex items-start gap-2">
          <AlertCircle size={16} className="shrink-0 mt-0.5" />
          <span>{error} Anda tetap bisa memakai Simpan Foto biasa.</span>
        </div>
      )}
      {note && <p role="status" className="text-xs text-[color:var(--inv-lagoon)]">{note}</p>}

      {(phase === "idle" || phase === "error" || busy) && (
        <button type="button" disabled={disabled || busy} onClick={() => void analyze()}
          className={`${btn} w-full border-2 border-[color:var(--inv-lagoon)] bg-[color:var(--inv-cream)] text-[color:var(--inv-lagoon)] hover:bg-[color-mix(in_srgb,var(--inv-blush)_50%,var(--inv-cream))]`}>
          {busy ? <><Loader2 size={18} className="animate-spin" /><span>Memproses…</span></> : <><Link2 size={18} /><span>{phase === "error" ? "Coba Cocokkan Lagi" : "Cocokkan Foto"}</span></>}
        </button>
      )}

      {phase === "choose" && (
        <ul className="space-y-2">
          {candidates.map((c) => (
            <li key={c.id} className="rounded-lg border border-[color:var(--inv-mist)] bg-[color:var(--inv-cream)] p-2.5 flex items-center justify-between gap-2">
              <div className="min-w-0 text-xs text-[color:var(--inv-lagoon)]">
                <strong className="block truncate">{c.kategori || "Pakaian"}{c.warna ? ` · ${c.warna}` : ""}</strong>
                {c.ciri_khusus && <span className="block truncate text-[#465565]">{c.ciri_khusus}</span>}
              </div>
              <button type="button" disabled={disabled} onClick={() => void attach(c)} className={`${btn} bg-[color:var(--inv-lagoon)] text-white shrink-0`}>
                <CheckCircle2 size={16} /><span>Pasang</span>
              </button>
            </li>
          ))}
          <li>
            <button type="button" disabled={disabled} onClick={() => setPhase("create")} className={`${btn} w-full border border-[color:var(--inv-mist)] bg-[color:var(--inv-cream)] text-[color:var(--inv-lagoon)]`}>
              Bukan salah satunya, buat pakaian baru
            </button>
          </li>
        </ul>
      )}

      {phase === "create" && (
        <div className="space-y-2.5">
          <select aria-label="Kategori pakaian baru" value={selected?.id ?? ""} onChange={(e) => setKategoriId(e.target.value)}
            className="w-full min-h-[44px] rounded-xl border border-[color:var(--inv-mist)] bg-[color:var(--inv-cream)] px-3 py-2 text-sm">
            <option value="">{active.length ? "Pilih kategori pakaian" : "Tidak ada kategori tersedia"}</option>
            {active.map((c) => <option key={c.id} value={c.id}>{c.nama}{c.batas_jumlah !== undefined ? ` (${formatCategoryLimit(c.nama, c.batas_jumlah)})` : ""}</option>)}
          </select>
          <NameTagGuide nama={selected?.nama} />
          <input aria-label="Warna pakaian baru" maxLength={40} value={warna} onChange={(e) => setWarna(e.target.value)} placeholder="Warna (opsional)"
            className="w-full min-h-[42px] rounded-xl border border-[color:var(--inv-mist)] bg-[color:var(--inv-cream)] px-3 py-2 text-sm" />
          <input aria-label="Ciri khusus pakaian baru" maxLength={240} value={ciri} onChange={(e) => setCiri(e.target.value)} placeholder="Ciri khusus (opsional)"
            className="w-full min-h-[42px] rounded-xl border border-[color:var(--inv-mist)] bg-[color:var(--inv-cream)] px-3 py-2 text-sm" />
          <div className="flex gap-2">
            {candidates.length > 0 && <button type="button" onClick={() => setPhase("choose")} className={`${btn} border border-[color:var(--inv-mist)] bg-[color:var(--inv-cream)]`}>Kembali</button>}
            <button type="button" disabled={disabled || !selected} onClick={() => void create()} className={`${btn} flex-1 bg-[color:var(--inv-lagoon)] text-white`}>Buat Pakaian Baru &amp; Simpan Foto</button>
          </div>
        </div>
      )}
    </div>
  );
}
