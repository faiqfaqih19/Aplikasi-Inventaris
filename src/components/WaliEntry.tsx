import { NameTagGuide } from "./NameTagGuide";
import { useEffect, useEffectEvent, useId, useRef, useState, useSyncExternalStore } from "react";
import { ScanLine, Shirt, UserRound } from "lucide-react";
import { ClothingRules } from "./ClothingRules";
import { WaliScannerView } from "./WaliScannerView";
import { formatCategoryLimit } from "../lib/category-limit";
import { readCodeImage } from "../lib/read-code-image";
import { startStudentCodeScan } from "./StudentCodeScanner";

export type WaliApi = <T>(path: string, options?: RequestInit) => Promise<T>;

export type WaliKategori = { id: string; nama: string; batas_jumlah: number | null; terisi: number };
export type WaliGrant = {
  grant: string;
  expires_in: number;
  santri: { nama: string; kelas: string; kode?: string; kamar?: string };
  kategori: WaliKategori[];
};

export type WaliItem = { warna: string | null; motif: string | null; ciri_khusus: string | null; status: "aktif" | "diarsipkan" };
export type WaliGroup = { kategori_id: string; nama: string; items: WaliItem[] };
export type WaliListView = { status: "idle" | "loading" | "ready" | "error" | "expired"; groups: WaliGroup[]; message: string };

type Phase = "idle" | "scanning" | "guide" | "form" | "profile";

const detailFields = [["warna", "Warna", 80], ["motif", "Motif", 120], ["ciri_khusus", "Ciri khusus", 240]] as const;
type DraftItem = Record<typeof detailFields[number][0], string>;
type Draft = { amount: string; rows: DraftItem[] };
const blankItem: DraftItem = { warna: "", motif: "", ciri_khusus: "" };
const blankDraft: Draft = { amount: "1", rows: [] };
const maxBatch = 30;
const categoryFull = (k: WaliKategori) => k.batas_jumlah !== null && k.terisi >= k.batas_jumlah;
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
    <li className={`rounded-lg border border-[var(--inv-mist)] p-3 text-sm ${archived ? "bg-[var(--inv-cream)] text-[var(--inv-lagoon)]" : ""}`}>
      <span className={`mb-1 inline-block rounded-full px-2 py-0.5 text-xs font-medium ${archived ? "bg-[var(--inv-mist)] text-[var(--inv-lagoon)]" : "bg-[var(--inv-sage)] text-[var(--inv-lagoon)]"}`}>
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
  const count = view.groups.reduce((total, group) => total + group.items.length, 0);
  return (
    <section aria-labelledby="wali-list-title" className="card space-y-3 text-[var(--inv-lagoon)]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="wali-list-title" className="text-base font-semibold">Pakaian tercatat</h3>
        {(view.status === "ready" || hasGroups) && <span className="rounded-full bg-[var(--inv-blush)] px-3 py-1 text-sm font-semibold text-[var(--inv-lagoon)]">{count} item</span>}
      </div>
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
            <article key={group.kategori_id} className="min-w-0 rounded-xl border border-[var(--inv-mist)] p-3">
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
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const attempts = useRef(new Map<string, { signature: string; items: (DraftItem & { request_id: string })[] }>());
  const saving = useRef(false);
  const stopCamera = useRef<() => void>(() => {});
  const [cameraActive, setCameraActive] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const deadline = useRef(0);
  const generation = useRef(0);
  const latestApi = useRef(api);
  latestApi.current = api;
  const [list] = useState(() => createWaliList((path, init) => latestApi.current(path, init)));
  const view = useSyncExternalStore(list.subscribe, list.get, list.get);
  const heading = useRef<HTMLHeadingElement>(null);
  const entryId = useId();
  const categories = grant?.kategori ?? [];
  const available = categories.filter((k) => !categoryFull(k));
  const selected = available.find((k) => k.id === kategoriId);
  const draft = drafts[kategoriId] ?? blankDraft;
  const limit = selected?.batas_jumlah;
  const maxAmount = !selected ? 0 : limit == null ? maxBatch : Math.min(maxBatch, limit - selected.terisi);
  const amount = Number(draft.amount);
  const validAmount = Number.isInteger(amount) && amount >= 1 && amount <= maxAmount;
  const rows = Array.from({ length: validAmount ? amount : 0 }, (_, index) => draft.rows[index] ?? blankItem);

  useEffect(() => { heading.current?.focus(); }, [phase]);

  function updateDraft(update: (current: Draft) => Draft) {
    setDrafts((current) => ({ ...current, [kategoriId]: update(current[kategoriId] ?? blankDraft) }));
  }

  function startForm() {
    setKategoriId(available.some((k) => k.id === kategoriId) ? kategoriId : available[0]?.id ?? "");
    setMessage("");
    setPhase("form");
  }

  // Hapus semua data santri dan kembali ke pindai.
  const backToScan = (text: string) => {
    generation.current += 1;
    list.clear();
    setGrant(null);
    setBusy(false);
    saving.current = false;
    attempts.current.clear();
    setKategoriId("");
    setDrafts({});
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
      list.clear();
      setGrant(result);
      setPhase("guide");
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

  const grantToken = grant?.grant;
  useEffect(() => {
    if (!grantToken) return;
    const check = () => {
      if (Date.now() >= deadline.current) backToScan(rescan);
      else if (!document.hidden && list.get().status !== "loading") void list.load(grantToken);
    };
    const expiry = setTimeout(() => backToScan(rescan), Math.max(0, deadline.current - Date.now()));
    const recheck = setInterval(check, recheckMs);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearTimeout(expiry);
      clearInterval(recheck);
      document.removeEventListener("visibilitychange", check);
    };
  }, [grantToken]);

  useEffect(() => () => { generation.current += 1; list.clear(); }, [list]);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!grant || saving.current || !selected || !validAmount) return;
    if (Date.now() >= deadline.current || list.get().status === "expired") { backToScan(rescan); return; }
    const requestGeneration = generation.current;
    saving.current = true;
    setBusy(true);
    setMessage("");
    try {
      const signature = JSON.stringify(rows);
      const previous = attempts.current.get(selected.id);
      // ponytail: simpan percobaan terakhir per kategori untuk retry selama grant aktif.
      const items = previous?.signature === signature ? previous.items : rows.map((row) => ({ request_id: crypto.randomUUID(), ...row }));
      attempts.current.set(selected.id, { signature, items });
      const { count } = await api<{ count: number }>("/api/wali/input", json({ grant: grant.grant, kategori_id: selected.id, items }));
      if (requestGeneration !== generation.current) return;
      if (Date.now() >= deadline.current || list.get().status === "expired") { backToScan(rescan); return; }
      if (count !== items.length) throw new Error("Jumlah pakaian belum dapat dikonfirmasi. Coba lagi.");
      attempts.current.delete(selected.id);
      setDrafts((current) => {
        const next = { ...current };
        delete next[selected.id];
        return next;
      });
      setGrant({ ...grant, kategori: categories.map((k) => k.id === selected.id ? { ...k, terisi: k.terisi + count } : k) });
      setPhase("profile");
      setMessage(`${count} pakaian tercatat.`);
      void list.load(grant.grant);
    } catch (error) {
      if (requestGeneration !== generation.current) return;
      const text = error instanceof Error ? error.message : "Data belum tersimpan. Coba lagi.";
      if (text === rescan) backToScan(text);
      else setMessage(text);
    } finally {
      if (requestGeneration === generation.current) {
        saving.current = false;
        setBusy(false);
      }
    }
  }

  if (grant && view.status !== "expired") {
    const { nama, kelas, kode, kamar } = grant.santri;
    const identity = [["Kelas", kelas], ["Kode santri", kode], ["Kamar", kamar]];
    const inputClass = "w-full rounded-lg border border-[var(--inv-mist)] bg-[var(--inv-cream)] px-3 py-2.5 text-[var(--inv-lagoon)]";
    const scanAgain = <button className="button secondary" type="button" onClick={() => backToScan("")}>
      <ScanLine aria-hidden="true" size={16} /> Pindai QR santri lain
    </button>;
    return (
      <section aria-labelledby="wali-title" className="space-y-4">
        <header className="card space-y-3">
          <h2 ref={heading} tabIndex={-1} id="wali-title" className="text-xl font-bold">
            {phase === "guide" ? "Pendataan pakaian santri" : phase === "form" ? "Input pakaian" : "Profil santri"}
          </h2>
          <div className="flex items-start gap-3 rounded-xl border border-[var(--inv-mist)] bg-[var(--inv-cream)] p-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-[var(--inv-blush)] text-[var(--inv-lagoon)]">
              <UserRound aria-hidden="true" size={20} />
            </span>
            <div className="min-w-0 break-words">
              <p className="text-sm opacity-80">Nama santri</p>
              <p className="font-semibold">{nama}</p>
              <dl className="mt-2 flex flex-wrap gap-x-5 gap-y-2 text-sm">
                {identity.map(([label, value]) => typeof value === "string" && value.trim() && (
                  <div key={label}><dt className="opacity-80">{label}</dt><dd className="font-medium">{value}</dd></div>
                ))}
              </dl>
            </div>
          </div>
        </header>
        {phase === "guide" && <>
          <ClothingRules paged categories={categories} reminderKey={kode ? `wali:${kode}` : `wali-scan:${entryId}:${generation.current}`} onContinue={startForm} />
          {scanAgain}
        </>}
        {phase === "form" && (
          <form className="card space-y-4" onSubmit={save} aria-busy={busy}>
            <p>Pilih satu kategori dan jumlah pakaian, lalu isi detail setiap item.</p>
            <fieldset disabled={busy} className="min-w-0 space-y-4">
              <label className="block space-y-1"><span className="font-medium">Kategori pakaian</span>
                <select className={inputClass} required value={kategoriId} onChange={(e) => { setKategoriId(e.target.value); setMessage(""); }}>
                  <option value="" disabled>Pilih kategori</option>
                  {available.map((k) => <option key={k.id} value={k.id}>
                    {k.nama} — {formatCategoryLimit(k.nama, k.batas_jumlah)}{k.batas_jumlah !== null ? ` (${k.terisi} tercatat)` : ""}
                  </option>)}
                </select>
              </label>
              <NameTagGuide nama={selected?.nama} />
              {!available.length && <p className="text-sm opacity-80">Tidak ada kategori yang tersedia untuk ditambah.</p>}
              {selected && <>
                <label className="block space-y-1"><span className="font-medium">Jumlah pakaian</span>
                  <input className={inputClass} type="number" inputMode="numeric" min={1} max={maxAmount} step={1} required
                    aria-describedby={`${entryId}-amount`} value={draft.amount}
                    onChange={(e) => { const amount = e.target.value; updateDraft((current) => ({ ...current, amount })); }} />
                </label>
                <p id={`${entryId}-amount`} className={`text-sm ${validAmount ? "opacity-80" : "font-semibold text-[color-mix(in_srgb,var(--inv-rose)_55%,var(--inv-lagoon))]"}`}>
                  {validAmount ? `Maksimal ${maxAmount} pakaian untuk sekali simpan.` : `Masukkan jumlah bulat antara 1 dan ${maxAmount}.`}
                </p>
                {rows.map((row, index) => (
                  <fieldset key={`${kategoriId}:${index}`} className="grid min-w-0 gap-3 rounded-xl border border-[var(--inv-mist)] px-3 pb-3 sm:grid-cols-3">
                    <legend className="px-1 text-sm font-semibold">Pakaian {index + 1}</legend>
                    {detailFields.map(([field, label, maxLength]) => (
                      <label key={field} className="block min-w-0 space-y-1"><span className="font-medium">{label}</span>
                        <input className={inputClass} value={row[field]} maxLength={maxLength} onChange={(e) => {
                          const value = e.target.value;
                          updateDraft((current) => {
                            const next = current.rows.slice();
                            next[index] = { ...next[index] ?? blankItem, [field]: value };
                            return { ...current, rows: next };
                          });
                        }} />
                      </label>
                    ))}
                  </fieldset>
                ))}
              </>}
            </fieldset>
            <p role="alert" className={message ? "text-sm font-semibold text-[color-mix(in_srgb,var(--inv-rose)_55%,var(--inv-lagoon))]" : "sr-only"}>{message}</p>
            <div className="flex flex-wrap gap-2">
              <button className="button primary" type="submit" disabled={busy || !selected}>{busy ? "Menyimpan…" : validAmount && selected ? `Simpan ${amount} ${selected.nama.toLocaleLowerCase("id")}` : "Simpan"}</button>
              <button className="button secondary" type="button" disabled={busy} onClick={() => { setPhase("profile"); setMessage(""); void list.load(grant.grant); }}>Kembali ke profil</button>
            </div>
          </form>
        )}
        {phase === "profile" && <>
          <p role="status" className={message ? "rounded-lg bg-[var(--inv-sage)] p-3 text-[var(--inv-lagoon)]" : "sr-only"}>{message}</p>
          <div className="flex flex-wrap gap-2">
            <button className="button primary" type="button" onClick={startForm}><Shirt aria-hidden="true" size={16} /> Tambah pakaian</button>
            {scanAgain}
          </div>
          <WaliCards view={view} onRetry={() => void list.load(grant.grant)} />
        </>}
      </section>
    );
  }

  return <WaliScannerView videoRef={video} cameraActive={cameraActive} busy={busy}
    message={message || (phase === "scanning" && !cameraActive ? "Menunggu izin kamera…" : "")}
    onFile={fromGallery} onRetry={() => { setMessage(""); setPhase("scanning"); }} />;
}
