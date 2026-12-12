import { useId } from "react";
import type { ChangeEvent, RefObject } from "react";
import "./WaliScannerView.css";

type Props = {
  videoRef: RefObject<HTMLVideoElement | null>;
  message: string;
  cameraActive: boolean;
  busy: boolean;
  onRetry: () => void;
  onFile: (file: File) => void;
};

export function WaliScannerView({ videoRef, message, cameraActive, busy, onRetry, onFile }: Props) {
  const id = useId();
  const pick = (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = ""; // pilih ulang file yang sama tetap memicu onChange
    if (file) onFile(file);
  };
  const status = busy ? "Memproses gambar…" : message;
  return (
    <section className="wali-scanner" aria-labelledby={`${id}-title`} aria-busy={busy}>
      <header className="wali-scanner-head">
        <h2 id={`${id}-title`}>Pindai QR wali</h2>
        <p>Arahkan kamera ke QR wali: kartu lama atau QR baru dari admin. Jaga QR tetap di dalam bingkai dan cukup terang.</p>
      </header>
      <div className="wali-scanner-stage" data-active={cameraActive}>
        <video muted playsInline ref={videoRef} aria-label="Pratinjau kamera" />
        <span className="wali-scanner-frame" aria-hidden="true">
          <i /><i /><i /><i />
          {cameraActive && <b className="wali-scanner-line" />}
        </span>
        {!cameraActive && (
          <div className="wali-scanner-off">
            <p>Kamera belum aktif.</p>
            <button type="button" onClick={onRetry} disabled={busy}>Coba kamera lagi</button>
          </div>
        )}
      </div>
      <p className="wali-scanner-status" role="status" aria-live="polite">{status}</p>
      <footer className="wali-scanner-foot">
        <input
          id={`${id}-file`}
          className="wali-scanner-file"
          type="file"
          accept="image/*"
          disabled={busy}
          onChange={pick}
        />
        <label htmlFor={`${id}-file`} className="wali-scanner-gallery" aria-disabled={busy}>Pilih dari galeri</label>
        <p>Gambar hanya dibaca di perangkat ini. Gunakan kartu QR wali lama atau QR baru dari admin.</p>
      </footer>
    </section>
  );
}
