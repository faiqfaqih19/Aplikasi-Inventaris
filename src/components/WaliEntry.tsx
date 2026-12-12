import { useEffect, useEffectEvent, useRef, useState } from "react";
import { startStudentCodeScan } from "./StudentCodeScanner";

export type WaliApi = <T>(path: string, options?: RequestInit) => Promise<T>;

export type WaliKategori = { id: string; nama: string; batas_jumlah: number | null; terisi: number };
export type WaliGrant = {
  grant: string;
  santri: { nama: string; kelas: string };
  kategori: WaliKategori[];
};

type Phase = "idle" | "scanning" | "form" | "saved";

const json = (body: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(body) });

export function WaliEntry({ api }: { api: WaliApi }) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [grant, setGrant] = useState<WaliGrant | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [kategoriId, setKategoriId] = useState("");
  const [warna, setWarna] = useState("");
  const [motif, setMotif] = useState("");
  const [ciriKhusus, setCiriKhusus] = useState("");
  // Satu request_id per formulir: retry memakai id sama agar server tidak mencatat ganda.
  const requestId = useRef<string>("");
  const video = useRef<HTMLVideoElement>(null);

  const onScanned = useEffectEvent(async (qr: string) => {
    setBusy(true);
    setMessage("");
    try {
      const result = await api<WaliGrant>("/api/wali/scan", json({ qr }));
      const open = result.kategori.find((k) => k.batas_jumlah === null || k.terisi < k.batas_jumlah);
      setGrant(result);
      setKategoriId(open?.id ?? "");
      requestId.current = crypto.randomUUID();
      setPhase("form");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "QR tidak dapat diproses.");
      setPhase("idle");
    } finally {
      setBusy(false);
    }
  });

  const onScanError = useEffectEvent((text: string) => {
    setMessage(text);
    setPhase("idle");
  });

  useEffect(() => {
    if (phase !== "scanning" || !video.current) return;
    return startStudentCodeScan(video.current, {
      onReady: () => setMessage("Arahkan QR santri ke dalam bingkai."),
      onResult: (raw) => void onScanned(raw),
      onError: onScanError,
    });
  }, [phase]);

  function reset() {
    setGrant(null);
    setKategoriId("");
    setWarna("");
    setMotif("");
    setCiriKhusus("");
    setMessage("");
    setPhase("idle");
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!grant || busy) return;
    setBusy(true);
    setMessage("");
    try {
      await api("/api/wali/input", json({
        grant: grant.grant,
        request_id: requestId.current,
        kategori_id: kategoriId,
        warna,
        motif,
        ciri_khusus: ciriKhusus,
      }));
      setGrant(null);
      setPhase("saved");
      setMessage("Pakaian tercatat.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Data belum tersimpan. Coba lagi.");
    } finally {
      setBusy(false);
    }
  }

  if (phase === "scanning") {
    return (
      <section aria-labelledby="wali-title">
        <h2 id="wali-title">Pindai QR santri</h2>
        <div aria-hidden="true"><video ref={video} muted playsInline /></div>
        <p role="status">{message || "Menunggu akses kamera…"}</p>
        <button className="button" type="button" onClick={() => { setPhase("idle"); setMessage(""); }}>Batal</button>
      </section>
    );
  }

  if (phase === "form" && grant) {
    return (
      <section aria-labelledby="wali-title">
        <h2 id="wali-title">Catat pakaian</h2>
        <p>{grant.santri.nama} · {grant.santri.kelas}</p>
        <form onSubmit={save}>
          <label>Kategori
            <select required value={kategoriId} onChange={(e) => setKategoriId(e.target.value)}>
              {grant.kategori.map((k) => {
                const penuh = k.batas_jumlah !== null && k.terisi >= k.batas_jumlah;
                return <option key={k.id} value={k.id} disabled={penuh}>
                  {k.nama}{k.batas_jumlah !== null ? ` (${k.terisi}/${k.batas_jumlah})` : ""}{penuh ? " — penuh" : ""}
                </option>;
              })}
            </select>
          </label>
          <label>Warna <input value={warna} maxLength={80} onChange={(e) => setWarna(e.target.value)} /></label>
          <label>Motif <input value={motif} maxLength={120} onChange={(e) => setMotif(e.target.value)} /></label>
          <label>Ciri khusus <input value={ciriKhusus} maxLength={240} onChange={(e) => setCiriKhusus(e.target.value)} /></label>
          <button className="button primary" type="submit" disabled={busy || !kategoriId}>Simpan</button>
          <button className="button" type="button" disabled={busy} onClick={reset}>Batal</button>
        </form>
        <p role="status">{message}</p>
      </section>
    );
  }

  return (
    <section aria-labelledby="wali-title">
      <h2 id="wali-title">Pendataan pakaian santri</h2>
      <button className="button primary" type="button" disabled={busy} onClick={() => { setMessage(""); setPhase("scanning"); }}>Pindai QR santri</button>
      {phase === "saved" && <p role="status">{message}</p>}
      {phase !== "saved" && message && <p role="alert">{message}</p>}
    </section>
  );
}
