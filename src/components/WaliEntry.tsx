import { NameTagGuide } from "./NameTagGuide";
import { useEffect, useEffectEvent, useId, useRef, useState, useSyncExternalStore } from "react";
import { Shirt, UserRound } from "lucide-react";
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

export type WaliItem = { id?: string; punya_foto?: boolean; warna: string | null; motif: string | null; ciri_khusus: string | null; status: "aktif" | "diarsipkan" };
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
function apiError(error: unknown, fallback: string, retry = "Periksa koneksi internet, lalu coba lagi.") {
  if (error instanceof TypeError || (error instanceof Error && error.message === "Failed to fetch")) return `${fallback} ${retry}`;
  return error instanceof Error ? error.message : fallback;
}
const rescan = "Pindai ulang QR santri untuk melanjutkan.";
// ponytail: periksa pencabutan tiap 30 dtk saat terlihat, tanpa kanal push.
const recheckMs = 30_000;
// Izin diperbarui saat sisa waktunya di bawah ini, hanya bila wali masih aktif.
const renewBeforeMs = 300_000;

type Attempt = { signature: string; items: (DraftItem & { request_id: string })[] };
type SavedDraft = { kategoriId: string; drafts: Record<string, Draft>; attempts: Record<string, Attempt> };

// Isian yang belum disimpan, per kode santri, di tab ini saja. Baru dibuka lagi setelah QR santri yang sama dipindai.
// ID percobaan ikut disimpan agar mengirim ulang isian yang ternyata sudah tercatat tidak membuat data ganda.
const draftKey = (kode: string) => `inventaris:wali-draft:${kode}`;
function readSavedDraft(kode?: string): SavedDraft | null {
  if (!kode) return null;
  try {
    const saved = JSON.parse(sessionStorage.getItem(draftKey(kode)) ?? "null") as SavedDraft | null;
    return saved?.drafts && saved.attempts ? saved : null;
  } catch {
    return null;
  }
}
function writeSavedDraft(kode: string | undefined, saved: SavedDraft) {
  if (!kode) return;
  try {
    if (Object.keys(saved.drafts).length) sessionStorage.setItem(draftKey(kode), JSON.stringify(saved));
    else sessionStorage.removeItem(draftKey(kode));
  } catch {
    // Penyimpanan peramban penuh atau diblokir: isian tetap ada di layar.
  }
}
function forgetSavedDraft(kode: string | undefined, kategoriId: string) {
  const saved = readSavedDraft(kode);
  if (!saved) return;
  delete saved.drafts[kategoriId];
  delete saved.attempts[kategoriId];
  writeSavedDraft(kode, saved);
}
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
        const message = apiError(error, "Daftar pakaian belum dapat dimuat.");
        set(message === rescan ? { status: "expired", groups: [], message } : { status: "error", groups: view.groups, message });
      }
    },
  };
}

export type WaliItemActions = {
  // Mengembalikan pesan galat, atau null bila sukses (atau sesi berganti).
  onEdit: (item: WaliItem, kategoriId: string, values: DraftItem) => Promise<string | null>;
  onDelete: (item: WaliItem, kategoriId: string) => Promise<string | null>;
};

const rowInput = "min-h-[44px] w-full rounded-lg border border-[var(--inv-mist)] bg-[var(--inv-cream)] px-3 py-2 text-sm text-[var(--inv-lagoon)]";
const errorText = "text-sm font-semibold text-[color-mix(in_srgb,var(--inv-rose)_55%,var(--inv-lagoon))]";

function ItemRow({ item, kategoriId, nama, actions }: { item: WaliItem; kategoriId: string; nama: string; actions?: WaliItemActions }) {
  const archived = item.status === "diarsipkan";
  const rows: [string, string | null][] = [["Warna", item.warna], ["Motif", item.motif], ["Ciri khusus", item.ciri_khusus]];
  const id = useId();
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [values, setValues] = useState<DraftItem>(blankItem);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [gone, setGone] = useState(false);
  const pending = useRef(false);
  const editButton = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const manage = !archived && !!item.id && !!actions;
  const label = `${nama}${item.warna ? ` warna ${item.warna}` : ""}`;
  const locked = !!item.punya_foto;

  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    if (confirming && !node.open) node.showModal();
    if (!confirming && node.open) node.close();
  }, [confirming]);

  if (gone) return null;

  function startEdit() {
    setValues({ warna: item.warna ?? "", motif: item.motif ?? "", ciri_khusus: item.ciri_khusus ?? "" });
    setError("");
    setEditing(true);
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!actions || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const failure = await actions.onEdit(item, kategoriId, values);
      if (failure) setError(failure);
      else { setEditing(false); setTimeout(() => editButton.current?.focus()); }
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  async function remove() {
    if (!actions || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const failure = await actions.onDelete(item, kategoriId);
      if (failure) setError(failure);
      else setGone(true);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <li className={`rounded-lg border border-[var(--inv-mist)] p-3 text-sm ${archived ? "bg-[var(--inv-cream)] text-[var(--inv-lagoon)]" : ""}`}>
      <span className={`mb-1 inline-block rounded-full px-2 py-0.5 text-xs font-medium ${archived ? "bg-[var(--inv-mist)] text-[var(--inv-lagoon)]" : "bg-[var(--inv-sage)] text-[var(--inv-lagoon)]"}`}>
        {archived ? "Diarsipkan" : "Aktif"}
      </span>
      {editing ? (
        <form className="space-y-2" onSubmit={submit} aria-busy={busy}>
          <fieldset disabled={busy} className="min-w-0 space-y-2">
            {detailFields.map(([field, text, maxLength]) => (
              <label key={field} className="block min-w-0 space-y-1"><span className="font-medium">{text}</span>
                <input className={rowInput} value={values[field]} maxLength={maxLength}
                  onChange={(e) => { const value = e.target.value; setValues((current) => ({ ...current, [field]: value })); }} />
              </label>
            ))}
          </fieldset>
          {error && <p role="alert" className={errorText}>{error}</p>}
          <div className="flex flex-wrap gap-[8px]">
            <button className="button primary min-h-[44px] min-w-[44px]" type="submit" disabled={busy}>{busy ? "Menyimpan…" : "Simpan"}</button>
            <button className="button secondary min-h-[44px] min-w-[44px]" type="button" disabled={busy} onClick={() => { setEditing(false); setError(""); setTimeout(() => editButton.current?.focus()); }}>Batal</button>
          </div>
        </form>
      ) : (
        <dl className="space-y-0.5">
          {rows.map(([text, value]) => (
            <div key={text} className="flex gap-2"><dt className="shrink-0 font-medium">{text}</dt><dd className="min-w-0 break-words">{value || "-"}</dd></div>
          ))}
        </dl>
      )}
      {manage && !editing && (
        <div className="mt-2 space-y-1">
          <div className="flex flex-wrap gap-[8px]">
            <button ref={editButton} className="button secondary min-h-[44px] min-w-[44px]" type="button" aria-label={`Ubah ${label}`} onClick={startEdit}>Ubah</button>
            <button className="button secondary min-h-[44px] min-w-[44px]" type="button" aria-label={`Hapus ${label}`} disabled={locked || busy}
              aria-describedby={locked ? `${id}-lock` : undefined} onClick={() => { setError(""); setConfirming(true); }}>Hapus</button>
          </div>
          {locked && <p id={`${id}-lock`} className="text-sm">Sudah difoto musyrifah, tidak dapat dihapus wali.</p>}
          {error && !confirming && <p role="alert" className={errorText}>{error}</p>}
        </div>
      )}
      {manage && (
        <dialog ref={dialog} aria-labelledby={`${id}-title`} aria-describedby={`${id}-text`} onClose={() => setConfirming(false)}
          className="m-auto w-[min(92vw,24rem)] rounded-xl border border-[var(--inv-mist)] bg-[var(--inv-cream)] p-4 text-[var(--inv-lagoon)] backdrop:bg-[color-mix(in_srgb,var(--inv-lagoon)_62%,transparent)]">
          <h3 id={`${id}-title`} className="text-base font-semibold">Hapus Pakaian Ini?</h3>
          <p id={`${id}-text`} className="my-3 text-sm">Anda akan menghapus {label}. Pakaian yang dihapus tidak dapat dikembalikan.</p>
          {error && <p role="alert" className={`mb-3 ${errorText}`}>{error}</p>}
          <div className="flex flex-wrap gap-[8px]">
            <button className="button secondary min-h-[44px] min-w-[44px]" type="button" disabled={busy} onClick={() => setConfirming(false)}>Batal</button>
            <button className="button danger min-h-[44px] min-w-[44px]" type="button" disabled={busy} onClick={() => void remove()}>{busy ? "Menghapus…" : "Ya, Hapus"}</button>
          </div>
        </dialog>
      )}
    </li>
  );
}

export function WaliCards({ view, onRetry, actions }: { view: WaliListView; onRetry: () => void; actions?: WaliItemActions }) {
  if (view.status === "idle" || view.status === "expired") return null;
  const hasGroups = view.groups.length > 0;
  const count = view.groups.reduce((total, group) => total + group.items.length, 0);
  return (
    <section aria-labelledby="wali-list-title" className="card space-y-3 text-[var(--inv-lagoon)]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="wali-list-title" tabIndex={-1} className="text-base font-semibold">Pakaian Tercatat</h3>
        {(view.status === "ready" || hasGroups) && <span className="rounded-full bg-[var(--inv-blush)] px-3 py-1 text-sm font-semibold text-[var(--inv-lagoon)]">{count} pakaian</span>}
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
              <ul className="space-y-2">{group.items.map((item, index) => <ItemRow key={item.id ?? index} item={item} kategoriId={group.kategori_id} nama={group.nama} actions={actions} />)}</ul>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

export function WaliEntry({ api, onScanComplete, startPaused = false }: { api: WaliApi; onScanComplete?: () => void; startPaused?: boolean }) {
  const [phase, setPhase] = useState<Phase>(startPaused ? "idle" : "scanning");
  const [grant, setGrant] = useState<WaliGrant | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [kategoriId, setKategoriId] = useState("");
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const attempts = useRef(new Map<string, Attempt>());
  const [restored, setRestored] = useState(false);
  const scannedQr = useRef("");
  const lastActivity = useRef(0);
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
  useEffect(() => () => { generation.current += 1; }, []);

  function updateDraft(update: (current: Draft) => Draft) {
    setDrafts((current) => ({ ...current, [kategoriId]: update(current[kategoriId] ?? blankDraft) }));
  }

  const kodeSantri = grant?.santri.kode;
  const storeDrafts = () => writeSavedDraft(kodeSantri, { kategoriId, drafts, attempts: Object.fromEntries(attempts.current) });
  useEffect(() => { if (kodeSantri) storeDrafts(); }, [kodeSantri, kategoriId, drafts]);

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
    scannedQr.current = "";
    setRestored(false);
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
      const saved = readSavedDraft(result.santri.kode);
      attempts.current = new Map(Object.entries(saved?.attempts ?? {}));
      setDrafts(saved?.drafts ?? {});
      setKategoriId(saved?.kategoriId ?? "");
      setRestored(!!saved);
      scannedQr.current = qr;
      lastActivity.current = startedAt;
      setGrant(result);
      setPhase("guide");
      onScanComplete?.();
      void list.load(result.grant);
    } catch (error) {
      if (requestGeneration === generation.current) backToScan(apiError(error, "QR belum dapat diperiksa.", "Periksa koneksi internet, lalu pindai lagi."));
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
    let renewing = false;
    let stopped = false;
    const grantedAt = Date.now();
    // Pindai ulang di belakang layar dengan QR yang sama; server tetap memeriksa QR dan kunci sesi.
    const renew = async () => {
      if (renewing || lastActivity.current <= grantedAt || deadline.current - Date.now() > renewBeforeMs) return;
      renewing = true;
      const startedAt = Date.now();
      try {
        const next = await latestApi.current<WaliGrant>("/api/wali/scan", json({ qr: scannedQr.current }));
        if (stopped) return;
        deadline.current = startedAt + next.expires_in * 1000;
        setGrant((current) => current && { ...current, grant: next.grant });
      } catch {
        // Izin lama masih berlaku sampai habis; dicoba lagi pada pemeriksaan berikutnya.
      } finally {
        renewing = false;
      }
    };
    const check = () => {
      if (Date.now() >= deadline.current) { backToScan(rescan); return; }
      if (document.hidden) return;
      void renew();
      if (list.get().status !== "loading") void list.load(grantToken);
    };
    const active = () => { lastActivity.current = Date.now(); };
    const onVisible = () => { if (!document.hidden) active(); check(); };
    const expiry = setTimeout(() => backToScan(rescan), Math.max(0, deadline.current - Date.now()));
    const recheck = setInterval(check, recheckMs);
    document.addEventListener("visibilitychange", onVisible);
    for (const type of ["input", "pointerdown", "keydown"]) document.addEventListener(type, active);
    return () => {
      stopped = true;
      clearTimeout(expiry);
      clearInterval(recheck);
      document.removeEventListener("visibilitychange", onVisible);
      for (const type of ["input", "pointerdown", "keydown"]) document.removeEventListener(type, active);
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
      storeDrafts();
      const { count } = await api<{ count: number }>("/api/wali/input", json({ grant: grant.grant, kategori_id: selected.id, items }));
      if (count === items.length) forgetSavedDraft(kodeSantri, selected.id);
      if (requestGeneration !== generation.current) return;
      if (Date.now() >= deadline.current || list.get().status === "expired") { backToScan(rescan); return; }
      if (count !== items.length) throw new Error("Jumlah pakaian belum dapat dikonfirmasi. Coba lagi.");
      attempts.current.delete(selected.id);
      setDrafts((current) => {
        const next = { ...current };
        delete next[selected.id];
        return next;
      });
      setRestored(false);
      setGrant((current) => current && { ...current, kategori: current.kategori.map((k) => k.id === selected.id ? { ...k, terisi: k.terisi + count } : k) });
      setPhase("profile");
      setMessage(`${count} pakaian tercatat.`);
      void list.load(grant.grant);
    } catch (error) {
      if (requestGeneration !== generation.current) return;
      const text = apiError(error, "Data belum dapat dikonfirmasi.");
      if (text === rescan) backToScan(text);
      else setMessage(text);
    } finally {
      if (requestGeneration === generation.current) {
        saving.current = false;
        setBusy(false);
      }
    }
  }

  // Ubah/hapus pakaian aktif. Mengembalikan galat untuk ditampilkan, atau null bila sukses / sesi sudah berganti.
  async function mutate(action: "ubah" | "hapus", body: Record<string, string>): Promise<{ ok: true } | { ok: false; message: string } | null> {
    if (!grant) return null;
    if (Date.now() >= deadline.current || list.get().status === "expired") { backToScan(rescan); return null; }
    const requestGeneration = generation.current;
    try {
      await api(`/api/wali/pakaian/${action}`, json({ grant: grant.grant, ...body }));
      if (requestGeneration !== generation.current) return null;
      if (Date.now() >= deadline.current) { backToScan(rescan); return null; }
      return { ok: true };
    } catch (error) {
      if (requestGeneration !== generation.current) return null;
      const text = apiError(error, "Perubahan belum dapat dikonfirmasi.");
      if (text === rescan) { backToScan(text); return null; }
      return { ok: false, message: text };
    }
  }

  async function editItem(item: WaliItem, _kategoriId: string, values: DraftItem): Promise<string | null> {
    const result = await mutate("ubah", { pakaian_id: item.id ?? "", ...values });
    if (!result) return null;
    if (!result.ok) return result.message;
    if (grant) {
      setMessage("Perubahan tersimpan.");
      void list.load(grant.grant);
    }
    return null;
  }

  async function deleteItem(item: WaliItem, kategoriId: string): Promise<string | null> {
    const result = await mutate("hapus", { pakaian_id: item.id ?? "" });
    if (!result) return null;
    if (!result.ok) {
      // Galat dari server (mis. pakaian sudah berubah) membuat daftar basi; muat ulang agar kartu sesuai data.
      if (grant) void list.load(grant.grant);
      return result.message;
    }
    if (grant) {
      // Kuota ikut turun agar kategori yang tadinya penuh muncul lagi di pilihan.
      setGrant((current) => current && { ...current, kategori: current.kategori.map((k) => k.id === kategoriId ? { ...k, terisi: Math.max(0, k.terisi - 1) } : k) });
      setMessage("Pakaian dihapus.");
      void list.load(grant.grant);
    }
    document.getElementById("wali-list-title")?.focus();
    return null;
  }

  if (grant && view.status !== "expired") {
    const { nama, kelas, kode, kamar } = grant.santri;
    const identity = [["Kelas", kelas], ["Kode santri", kode], ["Kamar", kamar]];
    const inputClass = "w-full rounded-lg border border-[var(--inv-mist)] bg-[var(--inv-cream)] px-3 py-2.5 text-[var(--inv-lagoon)]";
    return (
      <section aria-labelledby="wali-title" className="wali-entry space-y-4">
        <header className="card space-y-3">
          <h2 ref={heading} tabIndex={-1} id="wali-title" className="text-[max(18px,1.25rem)] font-bold">
            {phase === "guide" ? "Pendataan Pakaian Santri" : phase === "form" ? "Input Pakaian" : "Profil Santri"}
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
        </>}
        {phase === "form" && (
          <form className="card space-y-4" onSubmit={save} aria-busy={busy}>
            {restored && <p role="status" className="rounded-lg bg-[var(--inv-sage)] p-3 text-[var(--inv-lagoon)]">Isian yang belum disimpan sudah dikembalikan. Periksa lagi, lalu tekan Simpan.</p>}
            <p>Pilih satu kategori dan jumlah pakaian, lalu isi detail setiap pakaian.</p>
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
            <div className="flex flex-wrap gap-[8px]">
              <button className="button primary" type="submit" disabled={busy || !selected}>{busy ? "Menyimpan…" : validAmount && selected ? `Simpan ${amount} ${selected.nama.toLocaleLowerCase("id")}` : "Simpan"}</button>
              <button className="button secondary" type="button" disabled={busy} onClick={() => { setPhase("profile"); setMessage(""); void list.load(grant.grant); }}>Kembali ke profil</button>
            </div>
          </form>
        )}
        {phase === "profile" && <>
          <p role="status" className={message ? "rounded-lg bg-[var(--inv-sage)] p-3 text-[var(--inv-lagoon)]" : "sr-only"}>{message}</p>
          <div className="flex flex-wrap gap-[8px]">
            <button className="button primary" type="button" onClick={startForm}><Shirt aria-hidden="true" size={16} /> Tambah pakaian</button>
          </div>
          <p className="text-sm">Untuk memindai santri lain, keluar lalu masuk lagi.</p>
          <WaliCards view={view} onRetry={() => void list.load(grant.grant)} actions={{ onEdit: editItem, onDelete: deleteItem }} />
        </>}
      </section>
    );
  }

  return <WaliScannerView videoRef={video} cameraActive={cameraActive} busy={busy}
    message={message || (phase === "scanning" && !cameraActive ? "Menunggu izin kamera…" : "")}
    onFile={fromGallery} onRetry={() => { setMessage(""); setPhase("scanning"); }} />;
}
