import { useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";
import { AlertCircle, Camera, FolderOpen, Loader2, Trash2 } from "lucide-react";
import { compressPhotoToWebp, formatBytes, type CompressedPhoto } from "../lib/image";
import { NameTagGuide } from "./NameTagGuide";

export type CardPhotoTarget = {
  id: string;
  kategori: string;
  warna: string | null;
  motif: string | null;
  ciri_khusus: string | null;
  name_tag_terpasang: boolean;
};

type Props = {
  student: { nama: string; kode: string };
  target: CardPhotoTarget;
  position: { index: number; total: number };
  token: string | undefined;
  api: <T>(path: string, options?: RequestInit) => Promise<T>;
  onSaved: (pakaianId: string, warning?: string) => Promise<void> | void;
  onClose: () => void;
};

// Foto untuk satu kartu pakaian yang sudah diinput wali. Kategori dan deskripsi terkunci,
// jadi foto selalu menempel ke kartu yang dipilih tanpa pencocokan tebakan.
export function CardPhotoCapture({ student, target, position, token, api, onSaved, onClose }: Props) {
  const [photo, setPhoto] = useState<CompressedPhoto | null>(null);
  const [compressing, setCompressing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [step, setStep] = useState("");
  const [error, setError] = useState("");
  // Foto sudah tersimpan di server; mencegah unggah ulang bila pembaruan tampilan gagal.
  const [stored, setStored] = useState(false);
  const [nameTag, setNameTag] = useState(target.name_tag_terpasang);
  const request = useRef(0);
  const dialog = useRef<HTMLElement>(null);

  useEffect(() => { dialog.current?.focus({ preventScroll: true }); }, [target.id]);
  // Tombol yang sedang fokus ikut nonaktif saat menyimpan/selesai menyimpan; tanpa ini fokus jatuh ke body
  // dan Tab berikutnya keluar dari dialog.
  useEffect(() => { dialog.current?.focus({ preventScroll: true }); }, [saving, compressing]);
  useEffect(() => () => { request.current += 1; }, []);

  // Fokus keyboard tetap di dalam dialog (aria-modal tidak menahan fokus sendiri); Esc menutup bila tidak sedang menyimpan.
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "Escape") {
      if (!saving) { event.stopPropagation(); onClose(); }
      return;
    }
    if (event.key !== "Tab") return;
    const root = dialog.current;
    if (!root) return;
    const focusable = Array.from(root.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]):not(.sr-only), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
    )).filter((el) => el.offsetParent !== null || el === document.activeElement);
    // Input file disembunyikan (sr-only) diwakili label tombolnya; jangan dijadikan batas putaran.
    if (focusable.length === 0) { event.preventDefault(); root.focus(); return; }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    if (event.shiftKey && (active === first || active === root)) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && active === last) { event.preventDefault(); first.focus(); }
  };
  useEffect(() => () => { if (photo?.previewUrl) URL.revokeObjectURL(photo.previewUrl); }, [photo]);

  const select = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const mine = ++request.current;
    setError("");
    setCompressing(true);
    try {
      const result = await compressPhotoToWebp(file);
      if (request.current === mine) setPhoto(result);
      else URL.revokeObjectURL(result.previewUrl);
    } catch (e) {
      if (request.current !== mine) return;
      setPhoto(null);
      setError(e instanceof Error ? e.message : "Foto tidak dapat diproses.");
    } finally {
      if (request.current === mine) setCompressing(false);
    }
  };

  const save = async () => {
    if (!photo || saving) return;
    if (!token) { setError("Sesi berakhir. Silakan masuk kembali."); return; }
    setSaving(true);
    setError("");
    try {
      setStep("Menyiapkan unggahan…");
      const init = await api<{ id: string; upload_url: string }>("/api/uploads/init", {
        method: "POST",
        body: JSON.stringify({ pakaian_id: target.id, mime_type: photo.mimeType, size_bytes: photo.sizeBytes, checksum: photo.checksum }),
      });
      setStep("Mengunggah foto…");
      const put = await fetch(init.upload_url, {
        method: "PUT",
        headers: { "Content-Type": photo.mimeType, Authorization: `Bearer ${token}` },
        body: photo.blob,
      });
      if (!put.ok) {
        const body = (await put.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || "Gagal mengunggah foto ke penyimpanan.");
      }
      setStep("Memverifikasi unggahan…");
      await api(`/api/uploads/${init.id}/complete`, { method: "POST", body: JSON.stringify({ checksum: photo.checksum }) });
      setStored(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Foto gagal disimpan.");
      setSaving(false);
      setStep("");
      return;
    }
    // Foto sudah tersimpan. Catatan name tag bersifat opsional, jadi kegagalannya tidak membatalkan foto.
    let warning: string | undefined;
    if (nameTag !== target.name_tag_terpasang) {
      try {
        await api(`/api/pakaian/${target.id}`, { method: "PATCH", body: JSON.stringify({ name_tag_terpasang: nameTag }) });
      } catch {
        warning = "Foto tersimpan, tetapi catatan label nama belum tersimpan.";
      }
    }
    try {
      await onSaved(target.id, warning);
    } catch {
      setError("Foto sudah tersimpan, tetapi tampilan belum diperbarui. Tutup dialog ini lalu muat ulang daftar pakaian.");
    } finally {
      setSaving(false);
      setStep("");
    }
  };

  return (
    <div className="modal-backdrop" role="presentation" onClick={() => { if (!saving) onClose(); }}>
      <section
        ref={dialog}
        tabIndex={-1}
        className="modal [&_button]:min-h-[44px]"
        role="dialog"
        aria-modal="true"
        aria-label={`Foto ${target.kategori}`}
        onKeyDown={onKeyDown}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head gap-3 break-words">
          <div className="min-w-0">
            <h2>Foto {target.kategori}</h2>
            <p>
              <strong>{student.nama}</strong> ({student.kode}) · pakaian {position.index} dari {position.total}
            </p>
          </div>
          <button type="button" className="icon-button min-h-[44px] min-w-[44px] shrink-0" aria-label="Tutup" disabled={saving} onClick={onClose}>×</button>
        </div>
        <div className="modal-body">
          {error && (
            <div className="alert error" role="alert"><AlertCircle size={16} aria-hidden="true" /> <span>{error}</span></div>
          )}
          <dl className="grid grid-cols-2 gap-2 text-[12px]">
            <div className="min-w-0"><dt className="text-subtle">Kategori</dt><dd className="break-words font-semibold">{target.kategori}</dd></div>
            <div className="min-w-0"><dt className="text-subtle">Warna</dt><dd className="break-words font-semibold">{target.warna || "—"}</dd></div>
            <div className="min-w-0"><dt className="text-subtle">Motif</dt><dd className="break-words font-semibold">{target.motif || "—"}</dd></div>
            <div className="min-w-0"><dt className="text-subtle">Ciri khusus</dt><dd className="break-words font-semibold">{target.ciri_khusus || "—"}</dd></div>
          </dl>
          <NameTagGuide nama={target.kategori} />
          <label className="flex min-h-[44px] items-center gap-2 text-[13px]">
            <input type="checkbox" className="h-5 w-5 shrink-0" checked={nameTag} disabled={saving} onChange={(e) => setNameTag(e.target.checked)} />
            <span>
              <i lang="en">Name tag</i> sudah terpasang di tempat yang benar <span className="text-subtle">(opsional, hanya catatan)</span>
            </span>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className={`button primary flex min-h-[54px] cursor-pointer items-center justify-center gap-2 focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 ${compressing || saving ? "pointer-events-none opacity-60" : ""}`}>
              <Camera size={20} aria-hidden="true" />
              <span>Buka Kamera</span>
              <input type="file" accept="image/*" capture="environment" className="sr-only" disabled={compressing || saving || stored} onChange={(e) => void select(e)} />
            </label>
            <label className={`button secondary flex min-h-[54px] cursor-pointer items-center justify-center gap-2 focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 ${compressing || saving ? "pointer-events-none opacity-60" : ""}`}>
              <FolderOpen size={20} aria-hidden="true" />
              <span>Pilih Galeri</span>
              <input type="file" accept="image/*" className="sr-only" disabled={compressing || saving || stored} onChange={(e) => void select(e)} />
            </label>
          </div>
          {compressing && <p className="hint-text" role="status"><Loader2 size={14} className="inline animate-spin" aria-hidden="true" /> Menyiapkan foto…</p>}
          {photo && (
            <div className="photo-preview-box">
              <img src={photo.previewUrl} alt={`Pratinjau foto ${target.kategori}`} />
              <div className="photo-preview-info">
                <strong>Foto siap disimpan</strong>
                <span>{formatBytes(photo.sizeBytes)} · WebP</span>
                {photo.warnings.length > 0 && (
                  <span role="status" className="text-amber-700">
                    {photo.warnings.includes("gelap") && "Foto terlihat gelap. "}
                    {photo.warnings.includes("buram") && "Foto terlihat buram. "}
                    Anda tetap bisa menyimpan, tetapi pertimbangkan ambil ulang.
                  </span>
                )}
              </div>
              <button type="button" className="icon-button min-h-[44px] min-w-[44px]" aria-label="Hapus foto pratinjau" disabled={saving || compressing} onClick={() => { request.current += 1; setCompressing(false); setPhoto(null); }}>
                <Trash2 size={16} aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
        <div className="modal-actions flex-wrap">
          <button type="button" className="button secondary min-h-[44px] min-w-[44px]" disabled={saving} onClick={onClose}>Batal</button>
          <button type="button" className="button primary min-h-[44px] min-w-[44px]" disabled={!photo || saving || compressing || stored} onClick={() => void save()}>
            {saving ? step || "Menyimpan…" : position.index < position.total ? "Simpan dan lanjut" : "Simpan foto"}
          </button>
        </div>
      </section>
    </div>
  );
}
