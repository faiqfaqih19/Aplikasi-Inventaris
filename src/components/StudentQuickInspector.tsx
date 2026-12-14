import { useEffect, useId, useRef, useState } from "react";
import { PENDATAAN_STATUS_LABEL } from "../lib/database-types";
import type { ApiFn, StudentDatabaseDetail, StudentDetailPhoto } from "../lib/database-types";
import { formatBytes } from "../lib/image";
import { QrBadge } from "./QrBadge";
import { usePanelViewport } from "./PurityLayout";

export type StudentQuickInspectorProps = {
  santriId: string | null;
  token: string | undefined;
  canRecord: boolean;
  canVerify: boolean;
  api: ApiFn;
  onClose: () => void;
  onOpenFullGallery: (santriId: string) => void;
  onDataChanged: () => Promise<void>;
};

const sectionClass = "space-y-3 border-t border-[color:var(--inv-mist)] pt-4";
const buttonClass = "min-h-[44px] min-w-[44px] rounded-lg border border-[color:var(--inv-mist)] px-3 py-2 text-sm font-medium hover:bg-[color-mix(in_srgb,var(--inv-blush)_50%,var(--inv-cream))] disabled:cursor-not-allowed disabled:opacity-50";
const reviewLabel = { disetujui: "Disetujui", perlu_perbaikan: "Perlu perbaikan" };

function PrivateThumbnail({ foto, token }: { foto: StudentDetailPhoto; token: string | undefined }) {
  const [result, setResult] = useState<{ fotoId: string; token: string; url: string | null } | null>(null);
  const { id, status_upload: status } = foto;

  useEffect(() => {
    if (!token || status !== "ready") return;
    const controller = new AbortController();
    let objectUrl: string | undefined;

    void (async () => {
      try {
        const response = await fetch(`/api/foto/${encodeURIComponent(id)}/file`, {
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("Foto tidak tersedia");
        const blob = await response.blob();
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setResult({ fotoId: id, token, url: objectUrl });
      } catch {
        if (!controller.signal.aborted) setResult({ fotoId: id, token, url: null });
      }
    })();

    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [id, status, token]);

  const current = result?.fotoId === id && result.token === token ? result : null;
  const url = status === "ready" ? current?.url : null;
  const placeholder = status === "pending" ? "Menunggu unggahan" : status === "failed" ? "Unggah gagal" : !token || current ? "Foto tidak tersedia" : "Memuat foto…";

  return (
    <figure className="w-24 shrink-0">
      {url ? (
        <img src={url} alt="Foto pakaian" className="h-24 w-24 rounded-lg object-cover" />
      ) : (
        <div className="grid h-24 place-items-center rounded-lg bg-[color-mix(in_srgb,var(--inv-mist)_22%,var(--inv-cream))] p-1 text-center text-[12px] text-subtle">{placeholder}</div>
      )}
      <figcaption className="mt-1 text-[12px] text-subtle">{formatBytes(foto.size_bytes)}</figcaption>
    </figure>
  );
}

export function StudentQuickInspector({ santriId, ...props }: StudentQuickInspectorProps) {
  if (!santriId) return null;
  return <InspectorDrawer key={santriId} santriId={santriId} {...props} />;
}

function InspectorDrawer({ santriId, token, canRecord, canVerify, api, onClose, onOpenFullGallery, onDataChanged }: Omit<StudentQuickInspectorProps, "santriId"> & { santriId: string }) {
  const viewportRef = usePanelViewport();
  const titleId = useId();
  const qrId = useId();
  const reviewFormId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const mutationPending = useRef(false);
  const [detail, setDetail] = useState<StudentDatabaseDetail | null>(null);
  const [loadError, setLoadError] = useState("");
  const [revision, setRevision] = useState(0);
  const [showQr, setShowQr] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ error: boolean; text: string } | null>(null);
  const studentPath = `/api/santri/${encodeURIComponent(santriId)}`;

  useEffect(() => {
    const previousFocus = document.activeElement;
    closeRef.current?.focus();
    return () => {
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, []);

  useEffect(() => {
    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape" && !event.defaultPrevented) onClose();
    }
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [onClose]);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const data = await api<StudentDatabaseDetail>(`/api/database/santri/${encodeURIComponent(santriId)}/detail`, {
          signal: controller.signal,
        });
        if (!controller.signal.aborted) {
          setDetail(data);
          setLoadError("");
        }
      } catch (error) {
        if (!controller.signal.aborted) setLoadError(error instanceof Error ? error.message : "Detail santri gagal dimuat.");
      }
    })();
    return () => controller.abort();
  }, [api, santriId, token, revision]);

  const status = detail?.santri.status_pendataan;
  const canSubmit = canRecord && (status === "diproses" || status === "perlu_perbaikan");
  const canReview = canVerify && status === "menunggu_verifikasi";

  async function runAction(action: "submit" | keyof typeof reviewLabel) {
    if (mutationPending.current || (action === "submit" ? !canSubmit : !canReview)) return;
    const catatan = note.trim();
    if (action === "perlu_perbaikan" && !catatan) {
      setFeedback({ error: true, text: "Isi catatan perbaikan terlebih dahulu." });
      return;
    }

    mutationPending.current = true;
    setBusy(true);
    setFeedback(null);
    try {
      await api<unknown>(`${studentPath}/${action === "submit" ? "submit" : "verify"}`, action === "submit"
        ? { method: "POST" }
        : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: action, catatan }) });
      setDetail(null);
      setLoadError("");
      setNote("");
      setRevision((value) => value + 1);
      try {
        await onDataChanged();
        setFeedback({ error: false, text: action === "submit" ? "Verifikasi berhasil diajukan." : "Hasil verifikasi disimpan." });
      } catch {
        setFeedback({ error: true, text: "Perubahan tersimpan, tetapi daftar utama gagal diperbarui." });
      }
    } catch (error) {
      setFeedback({ error: true, text: error instanceof Error ? error.message : "Aksi gagal. Silakan coba lagi.", });
    } finally {
      mutationPending.current = false;
      setBusy(false);
    }
  }

  return (
    <div ref={viewportRef} className="fixed inset-x-0 top-[var(--panel-top,0px)] z-[70] flex h-[var(--panel-height,100dvh)] justify-end bg-[color-mix(in_srgb,var(--inv-lagoon)_55%,transparent)]" onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <aside role="dialog" aria-modal="true" aria-labelledby={titleId} className="flex h-full w-full max-w-xl flex-col bg-[color:var(--inv-cream)] pb-[env(safe-area-inset-bottom)] text-[color:var(--inv-lagoon)] shadow-2xl">
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-[color:var(--inv-mist)] px-4 pt-[max(8px,env(safe-area-inset-top))] pb-2 sm:px-6">
          <h2 id={titleId} className="text-[18px] font-semibold">Detail Santri</h2>
          <button ref={closeRef} type="button" onClick={onClose} className={buttonClass}>Tutup</button>
        </header>
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain p-4 [overflow-wrap:anywhere] sm:p-6">
          {loadError && (
            <div className="space-y-2">
              <p role="alert" className="text-sm text-rose-700">{loadError}</p>
              <button type="button" className={buttonClass} onClick={() => { setLoadError(""); setRevision((value) => value + 1); }}>Coba lagi</button>
            </div>
          )}
          {feedback && <p role={feedback.error ? "alert" : "status"} className={`text-sm ${feedback.error ? "text-rose-700" : "text-teal-800"}`}>{feedback.text}</p>}
          {!detail && !loadError && <p role="status" className="text-sm text-[#465565]">Memuat detail santri…</p>}
          {detail && (
            <>
              <section className="space-y-3">
                <h3 className="text-[18px] font-semibold">{detail.santri.nama}</h3>
                <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
                  <div><dt className="text-[#465565]">Kode</dt><dd>{detail.santri.kode}</dd></div>
                  <div><dt className="text-[#465565]">Kelas</dt><dd>{detail.santri.kelas || "—"}</dd></div>
                  <div><dt className="text-[#465565]">Kamar</dt><dd>{[detail.santri.kamar_kode, detail.santri.kamar_nama].filter(Boolean).join(" · ") || "—"}</dd></div>
                  <div><dt className="text-[#465565]">Status pendataan</dt><dd>{PENDATAAN_STATUS_LABEL[detail.santri.status_pendataan]}</dd></div>
                  <div><dt className="text-[#465565]">Ukuran total foto</dt><dd>{formatBytes(detail.storage_bytes)}</dd></div>
                </dl>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => onOpenFullGallery(santriId)} className={buttonClass}>Buka Galeri Penuh</button>
                  <button type="button" aria-expanded={showQr} aria-controls={showQr ? qrId : undefined} onClick={() => setShowQr((value) => !value)} className={buttonClass}>{showQr ? "Sembunyikan QR" : "Tampilkan QR"}</button>
                </div>
                {showQr && (
                  <div id={qrId}>
                    <QrBadge value={window.location.origin + "/?santri=" + detail.santri.id} kode={detail.santri.kode} nama={detail.santri.nama} kelas={detail.santri.kelas} kamar={detail.santri.kamar_nama} />
                  </div>
                )}
              </section>
              {canReview && (
                <section className={sectionClass}>
                  <h3 className="text-[16px] font-semibold">Aksi Verifikasi</h3>
                  <form id={reviewFormId} onSubmit={(event) => { event.preventDefault(); void runAction("disetujui"); }}>
                    <label className="block text-sm font-medium">
                      Catatan (wajib jika meminta perbaikan)
                      <textarea rows={2} value={note} onChange={(event) => setNote(event.target.value)} disabled={busy} className="mt-1 block min-h-[44px] w-full rounded-lg border border-[color:var(--inv-mist)] px-3 py-2 text-[16px]" />
                    </label>
                  </form>
                </section>
              )}
              <section className={sectionClass}>
                <h3 className="text-[16px] font-semibold">Daftar Periksa Kategori Pakaian</h3>
                {detail.kategori_checklist.length === 0 ? <p className="text-sm text-[#465565]">Belum ada kategori.</p> : (
                  <ul className="grid gap-2 sm:grid-cols-2">
                    {detail.kategori_checklist.map(({ kategori_id, nama, count }) => (
                      <li key={kategori_id} className={`flex justify-between gap-2 rounded-lg px-3 py-2 text-sm ${count > 0 ? "bg-teal-50 text-teal-900" : "bg-rose-50 text-rose-800"}`}>
                        <span>{nama}</span><span className="shrink-0 font-semibold">{count}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
              <section className={sectionClass}>
                <h3 className="text-[16px] font-semibold">Daftar Pakaian</h3>
                {detail.pakaian.length === 0 ? <p className="text-sm text-[#465565]">Belum ada pakaian.</p> : (
                  <ul className="space-y-2">
                    {detail.pakaian.map((item) => (
                      <li key={item.id} className="space-y-2 rounded-lg border border-[color:var(--inv-mist)] p-3 text-sm">
                        <div className="flex items-start justify-between gap-2"><p className="font-medium">{item.kategori_nama}</p><span className="text-[12px] text-subtle">{item.status === "aktif" ? "Aktif" : "Diarsipkan"}</span></div>
                        <p className="text-[#465565]">{[item.warna, item.motif, item.ciri_khusus].filter(Boolean).join(" · ") || "Tidak ada ciri tambahan."}</p>
                        {item.foto_pakaian.length ? (
                          <div className="flex flex-wrap gap-2">
                            {item.foto_pakaian.map((foto) => <PrivateThumbnail key={`${foto.id}:${foto.status_upload}`} foto={foto} token={token} />)}
                          </div>
                        ) : <p className="text-[12px] text-subtle">Belum ada foto.</p>}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
              <section className={sectionClass}>
                <h3 className="text-[16px] font-semibold">Riwayat Verifikasi</h3>
                {detail.verifikasi.length === 0 ? <p className="text-sm text-[#465565]">Belum ada riwayat verifikasi.</p> : (
                  <ul className="space-y-2">
                    {detail.verifikasi.map((entry) => (
                      <li key={entry.id} className="rounded-lg border border-[color:var(--inv-mist)] p-3 text-sm">
                        <p className="font-medium">{reviewLabel[entry.status]}</p>
                        <p className="text-[12px] text-subtle">{entry.verifier_nama || "Verifikator tidak diketahui"} · <time dateTime={entry.created_at}>{new Date(entry.created_at).toLocaleString("id-ID")}</time></p>
                        {entry.catatan && <p className="mt-1 whitespace-pre-wrap">{entry.catatan}</p>}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </>
          )}
        </div>
        {(canSubmit || canReview) && (
          <footer className="sticky bottom-0 flex shrink-0 flex-wrap gap-2 border-t border-[color:var(--inv-mist)] bg-[color:var(--inv-cream)] px-4 py-2 sm:px-6">
            {canSubmit && <button type="button" disabled={busy} className={buttonClass} onClick={() => void runAction("submit")}>Ajukan Verifikasi</button>}
            {canReview && (
              <>
                <button type="submit" form={reviewFormId} disabled={busy} className={buttonClass}>Setujui</button>
                <button type="button" disabled={busy} className={`${buttonClass} text-rose-700`} onClick={() => void runAction("perlu_perbaikan")}>Minta Perbaikan</button>
              </>
            )}
          </footer>
        )}
      </aside>
    </div>
  );
}
