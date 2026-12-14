import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from "react";
import "./StudentCodeScanner.css";

type Decoder = (video: HTMLVideoElement) => string | undefined | Promise<string | undefined>;
type Detector = {
  new (options: { formats: string[] }): {
    detect(video: HTMLVideoElement): Promise<{ rawValue: string }[]>;
  };
  getSupportedFormats(): Promise<string[]>;
};
const formats = ["qr_code", "code_128", "code_39", "code_93", "ean_13", "ean_8", "upc_a", "upc_e", "itf", "codabar"];

async function localDecoder(): Promise<Decoder> {
  const { default: jsQR } = await import("jsqr");
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Kanvas kamera tidak tersedia.");

  return (video) => {
    const scale = Math.min(1, 960 / Math.max(video.videoWidth, video.videoHeight));
    const width = Math.max(1, Math.round(video.videoWidth * scale));
    const height = Math.max(1, Math.round(video.videoHeight * scale));
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    context.drawImage(video, 0, 0, width, height);
    return jsQR(context.getImageData(0, 0, width, height).data, width, height)?.data;
  };
}

async function getDecoder(): Promise<Decoder> {
  const Native = (globalThis as typeof globalThis & { BarcodeDetector?: Detector }).BarcodeDetector;
  if (Native) {
    try {
      const supported = await Native.getSupportedFormats();
      if (supported.includes("qr_code")) {
        const native = new Native({ formats: formats.filter((format) => supported.includes(format)) });
        let fallback: Promise<Decoder> | undefined;
        return async (video) => {
          if (!fallback) {
            try {
              return (await native.detect(video)).find(({ rawValue }) => rawValue.trim())?.rawValue;
            } catch {
              fallback = localDecoder();
            }
          }
          return (await fallback)(video);
        };
      }
    } catch {
      // API dapat tersedia meski pemindai bawaan tidak dapat dipakai.
    }
  }
  return localDecoder();
}

export function startStudentCodeScan(video: HTMLVideoElement, events: {
  onReady: () => void;
  onResult: (raw: string) => void;
  onError: (message: string) => void;
}): () => void {
  let stopped = false;
  let tracks: MediaStreamTrack[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;

  const stop = () => {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    for (const track of tracks) {
      track.removeEventListener("ended", ended);
      track.stop();
    }
    video.srcObject = null;
  };
  const fail = (message: string) => {
    if (stopped) return;
    stop();
    events.onError(message);
  };
  const ended = () => fail("Kamera terputus.");

  async function start() {
    if (!navigator.mediaDevices?.getUserMedia) {
      fail("Kamera tidak tersedia. Buka aplikasi lewat HTTPS dan gunakan peramban yang mendukung kamera.");
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
    } catch (error) {
      const name = error instanceof Error ? error.name : "";
      fail(name === "NotAllowedError" || name === "SecurityError"
        ? "Izin kamera ditolak atau diblokir. Periksa pengaturan peramban."
        : name === "NotFoundError" ? "Kamera tidak ditemukan." : "Kamera tidak dapat dibuka. Periksa apakah kamera sedang digunakan.");
      return;
    }
    tracks = stream.getTracks();
    if (stopped) {
      tracks.forEach((track) => track.stop());
      return;
    }

    let decode: Decoder;
    try {
      tracks.forEach((track) => track.addEventListener("ended", ended));
      video.srcObject = stream;
      await video.play();
      if (stopped) return;
      decode = await getDecoder();
    } catch {
      fail("Pemindai kamera tidak dapat dimulai.");
      return;
    }
    if (stopped) return;
    events.onReady();

    async function scan() {
      if (stopped) return;
      let raw: string | undefined;
      if (video.readyState >= 2 && video.videoWidth && video.videoHeight) {
        try {
          raw = await decode(video);
        } catch {
          fail("Kode tidak dapat dipindai dengan kamera ini.");
          return;
        }
      }
      if (stopped) return;
      if (raw?.trim()) {
        stop();
        events.onResult(raw);
      } else {
        timer = setTimeout(scan, 125);
      }
    }
    void scan();
  }
  void start();
  return stop;
}

export function StudentCodeScanner({ onResult, onClose }: {
  onResult: (raw: string) => void;
  onClose: () => void;
}) {
  const title = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const stop = useRef<() => void>(() => {});
  const settled = useRef(false);
  const [status, setStatus] = useState("Menunggu akses kamera…");
  const [manual, setManual] = useState("");
  const [done, setDone] = useState(false);

  function accept(raw: string) {
    if (settled.current || !raw.trim()) return;
    settled.current = true;
    stop.current();
    setDone(true);
    setStatus("Kode diterima.");
    onResult(raw);
  }
  const scanned = useEffectEvent(accept);

  function close() {
    settled.current = true;
    stop.current();
    dialog.current?.close();
    onClose();
  }

  useLayoutEffect(() => {
    const modal = dialog.current!;
    const previous = document.activeElement;
    modal.showModal();
    return () => {
      modal.close();
      if (document.activeElement === document.body && previous instanceof HTMLElement && previous.isConnected) {
        previous.focus();
      }
    };
  }, []);

  useEffect(() => {
    if (settled.current || !video.current) return;
    stop.current = startStudentCodeScan(video.current, {
      onReady: () => setStatus("Arahkan kode ke dalam bingkai."),
      onResult: scanned,
      onError: (message) => setStatus(`${message} Masukkan kode secara manual.`),
    });
    return stop.current;
  }, []);

  return (
    <dialog
      ref={dialog}
      className="student-code-scanner"
      aria-labelledby={title}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        close();
      }}
    >
      <header>
        <h2 id={title}>Pindai Kode Santri</h2>
        <button type="button" autoFocus onClick={close}>Tutup</button>
      </header>
      <div className="student-code-scanner-preview" aria-hidden="true">
        <video ref={video} muted playsInline />
        <span />
      </div>
      <p role="status">{status}</p>
      <form onSubmit={(event) => {
        event.preventDefault();
        accept(manual);
      }}>
        <label htmlFor={`${title}-manual`}>Masukkan kode secara manual</label>
        <div>
          <input id={`${title}-manual`} value={manual} onChange={(event) => setManual(event.target.value)} autoComplete="off" autoCapitalize="off" spellCheck={false} disabled={done} />
          <button type="submit" disabled={done || !manual.trim()}>Gunakan kode</button>
        </div>
      </form>
    </dialog>
  );
}
