import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from "react";
import { WaliScannerView } from "./WaliScannerView";
import { readCodeImage } from "../lib/read-code-image";
import { startStudentCodeScan } from "./StudentCodeScanner";

export type WaliApi = <T>(path: string, options?: RequestInit) => Promise<T>;

export type WaliKategori = { id: string; nama: string; batas_jumlah: number | null; terisi: number };
export type WaliGrant = {
  grant: string;
  expires_in: number;
  santri: { nama: string; kelas: string };
  kategori: WaliKategori[];
};

export type WaliItem = { warna: string | null; motif: string | null; ciri_khusus: string | null; status: "aktif" | "diarsipkan" };
export type WaliGroup = { kategori_id: string; nama: string; items: WaliItem[] };
export type WaliListView = { status: "idle" | "loading" | "ready" | "error" | "expired"; groups: WaliGroup[]; message: string };

type Phase = "idle" | "scanning" | "form" | "saved";

const json = (body: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(body) });
const rescan = "Pindai ulang QR santri untuk melanjutkan.";
// ponytail: periksa pencabutan tiap 30 dtk saat terlihat, tanpa kanal push.
const recheckMs = 30_000;
const idleView: WaliListView = { status: "idle", groups: [], message: "" };

// Satu daftar per grant. clear() (ganti santri/keluar) membatalkan jawaban yang masih di jalan.
export function createWaliList(api: (path: string, init: RequestInit) => Promise<unknown>) {
  let view = idleView;
  let seq = 0;
  const listeners = new Set<() => void>();
  const set = (next: WaliListView) => { view = next; listeners.forEach((fn) => fn()); };
  return {
    get: () => view,
    subscribe: (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    clear() { seq += 1; if (view !== idleView) set(idleView); },
    async load(grant: string) {
      const mine = ++seq;
      set({ ...view, status: "loading", message: "" });
      try {
        const result = await api("/api/wali/pakaian", json({ grant })) as { groups: WaliGroup[] };
        if (mine === seq) set({ status: "ready", groups: result.groups, message: "" });
      } catch (error) {
        if (mine !== seq) return;
        const message = error instanceof Error ? error.message : "Daftar pakaian belum dapat dimuat.";
        set(message === rescan ? { status: "expired", groups: [], message } : { status: "error", groups: view.groups, message });
      }
    },
  };
}

function ItemRow({ item }: { item: WaliItem }) {
  const archived = item.status === "diarsipkan";
  const rows: [string, string | null][] = [["Warna", item.warna], ["Motif", item.motif], ["Ciri khusus", item.ciri_khusus]];
  return (
    <li className={`rounded-lg border border-line p-3 text-sm ${archived ? "bg-slate-50 text-slate-700" : ""}`}>
      <span className={`mb-1 inline-block rounded-full px-2 py-0.5 text-xs font-medium ${archived ? "bg-slate-200" : "bg-emerald-100 text-emerald-800"}`}>
        {archived ? "Diarsipkan" : "Aktif"}
      </span>
      <dl className="space-y-0.5">
        {rows.map(([label, value]) => (
          <div key={label} className="flex gap-2"><dt className="shrink-0 font-medium">{label}</dt><dd className="min-w-0 break-words">{value || "-"}</dd></div>
        ))}
      </dl>
    </li>
  );
}

export function WaliCards({ view, onRetry }: { view: WaliListView; onRetry: () => void }) {
  if (view.status === "idle" || view.status === "expired") return null;
  const hasGroups = view.groups.length > 0;
  return (
    <section aria-labelledby="wali-list-title" className="mt-6 space-y-3">
      <h3 id="wali-list-title" className="text-base font-semibold">Pakaian tercatat</h3>
      {view.status === "loading" && <p role="status">Memuat pakaian…</p>}
      {view.status === "error" && (
        <div role="alert" className="space-y-2">
          <p>{view.message}</p>
          <button className="button" type="button" onClick={onRetry}>Coba lagi</button>
        </div>
      )}
      {view.status === "ready" && !hasGroups && <p>Belum ada pakaian tercatat.</p>}
      {hasGroups && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {view.groups.map((group) => (
            <article key={group.kategori_id} className="min-w-0 rounded-xl border border-line p-3">
              <h4 className="mb-2 font-semibold">{group.nama}</h4>
              <ul className="space-y-2">{group.items.map((item, index) => <ItemRow key={index} item={item} />)}</ul>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

export function WaliEntry({ api }: { api: WaliApi }) {
  const [phase, setPhase] = useState<Phase>("scanning");
  const [grant, setGrant] = useState<WaliGrant | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [kategoriId, setKategoriId] = useState("");
  const [warna, setWarna] = useState("");
  const [motif, setMotif] = useState("");
  const [ciriKhusus, setCiriKhusus] = useState("");
  // Satu request_id per formulir: retry memakai id sama agar server tidak mencatat ganda.
  const requestId = useRef<string>("");
  const stopCamera = useRef<() => void>(() => {});
  const [cameraActive, setCameraActive] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const deadline = useRef(0);
  const generation = useRef(0);
  const latestApi = useRef(api);
  latestApi.current = api;
  const [list] = useState(() => createWaliList((path, init) => latestApi.current(path, init)));
  const view = useSyncExternalStore(list.subscribe, list.get, list.get);

  // Hapus semua data santri dan kembali ke pindai.
  const backToScan = (text: string) => {
    generation.current += 1;
    list.clear();
    setGrant(null);
    setBusy(false);
    setKategoriId("");
    setWarna("");
    setMotif("");
    setCiriKhusus("");
    setMessage(text);
    setPhase(text ? "idle" : "scanning");
  };

  async function verifyCode(qr: string, requestGeneration: number) {
    if (requestGeneration !== generation.current) return;
    setPhase("idle");
    setCameraActive(false);
    const startedAt = Date.now();
    setBusy(true);
    setMessage("");
    try {
      const result = await api<WaliGrant>("/api/wali/scan", json({ qr }));
      if (requestGeneration !== generation.current) return;
      deadline.current = startedAt + result.expires_in * 1000;
      if (!Number.isFinite(deadline.current) || Date.now() >= deadline.current) {
        backToScan(rescan);
        return;
      }
      const open = result.kategori.find((k) => k.batas_jumlah === null || k.terisi < k.batas_jumlah);
      list.clear();
      setGrant(result);
      setKategoriId(open?.id ?? "");
      requestId.current = crypto.randomUUID();
      setPhase("form");
      void list.load(result.grant);
    } catch (error) {
      if (requestGeneration === generation.current) backToScan(error instanceof Error ? error.message : "QR tidak dapat diproses.");
    } finally {
      if (requestGeneration === generation.current) setBusy(false);
    }
  }

  const onCameraCode = useEffectEvent((raw: string) => void verifyCode(raw, ++generation.current));
  useEffect(() => {
    if (phase !== "scanning" || !video.current) return;
    const attempt = generation.current;
    const stop = startStudentCodeScan(video.current, {
      onReady: () => { if (attempt === generation.current) setCameraActive(true); },
      onResult: raw => { if (attempt === generation.current) onCameraCode(raw); },
      onError: text => {
        if (attempt !== generation.current) return;
        setCameraActive(false);
        setMessage(text);
        setPhase("idle");
      },
    });
    stopCamera.current = stop;
    return stop;
  }, [phase]);

  async function fromGallery(file: File) {
    const attempt = ++generation.current;
    stopCamera.current();
    setPhase("idle");
    setCameraActive(false);
    setBusy(true);
    setMessage("Membaca gambar…");
    try {
      await verifyCode(await readCodeImage(file), attempt);
    } catch (error) {
      if (attempt !== generation.current) return;
      setMessage(error instanceof Error ? error.message : "Gambar tidak dapat dibaca. Pilih gambar lain.");
      setBusy(false);
    }
  }

  // Grant kedaluwarsa atau dicabut: kosongkan data santri dan minta pindai ulang.
  useEffect(() => {
    if (view.status === "expired") backToScan(view.message);
  }, [view.status]);

  useEffect(() => {
    if (!grant) return;
    const check = () => {
      if (Date.now() >= deadline.current) backToScan(rescan);
      else if (!document.hidden && list.get().status !== "loading") void list.load(grant.grant);
    };
    const expiry = setTimeout(() => backToScan(rescan), Math.max(0, deadline.current - Date.now()));
    const recheck = setInterval(check, recheckMs);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearTimeout(expiry);
      clearInterval(recheck);
      document.removeEventListener("visibilitychange", check);
    };
  }, [grant]);

  useEffect(() => () => { generation.current += 1; list.clear(); }, [list]);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!grant || busy) return;
    if (Date.now() >= deadline.current) { backToScan(rescan); return; }
    const requestGeneration = generation.current;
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
      if (requestGeneration !== generation.current) return;
      setWarna("");
      setMotif("");
      setCiriKhusus("");
      setPhase("saved");
      setMessage("Pakaian tercatat.");
      void list.load(grant.grant);
    } catch (error) {
      if (requestGeneration !== generation.current) return;
      const text = error instanceof Error ? error.message : "Data belum tersimpan. Coba lagi.";
      if (text === rescan) backToScan(text);
      else setMessage(text);
    } finally {
      if (requestGeneration === generation.current) setBusy(false);
    }
  }

  if (grant && (phase === "form" || phase === "saved") && view.status !== "expired") {
    return (
      <section aria-labelledby="wali-title">
        <h2 id="wali-title">{phase === "form" ? "Catat pakaian" : "Pendataan pakaian santri"}</h2>
        <p>{grant.santri.nama} · {grant.santri.kelas}</p>
        {phase === "form" ? <form onSubmit={save}>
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
          <button className="button" type="button" disabled={busy} onClick={() => backToScan("")}>Batal</button>
        </form> : (
          <button className="button primary" type="button" onClick={() => backToScan("")}>Pindai QR santri lain</button>
        )}
        <p role="status">{message}</p>
        <WaliCards view={view} onRetry={() => void list.load(grant.grant)} />
      </section>
    );
  }

  return <WaliScannerView videoRef={video} cameraActive={cameraActive} busy={busy}
    message={message || (phase === "scanning" && !cameraActive ? "Menunggu izin kamera…" : "")}
    onFile={fromGallery} onRetry={() => { setMessage(""); setPhase("scanning"); }} />;
}
