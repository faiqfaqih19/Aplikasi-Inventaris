import { ChevronDown, Download, Plus, Search, Upload } from "lucide-react";
import { createRoot } from "react-dom/client";
import { createClient, type Session } from "@supabase/supabase-js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { StudentGallery } from "./components/StudentGallery";
import { QuickPhotoCapture } from "./components/QuickPhotoCapture";
import {
  AuditLogView,
  ClothingSearch,
  VerificationQueue,
} from "./components/PhaseThreeViews";
import { WaliEntry } from "./components/WaliEntry";
import { RoomDashboard } from "./components/PurityDashboard";
import { AttentionPanel } from "./components/AttentionPanel";
import {
  PurityLayout,
  buildNavSections,
} from "./components/PurityLayout";
import { SyncMonitorView } from "./components/SyncMonitorView";
import { DatabaseExplorerView } from "./components/DatabaseExplorerView";
import { GlobalQuickJump } from "./components/GlobalQuickJump";
import { StudentQuickInspector } from "./components/StudentQuickInspector";
import "./styles.css";
import { initClickFeedback } from "./lib/click-feedback";

type Role = "admin" | "koordinator" | "musyrifah" | "wali";
type UserProfile = {
  user_id: string;
  nama: string;
  email: string;
  role: Role;
  aktif: boolean;
};
type Room = { id: string; kode: string; nama: string };
type Student = {
  id: string;
  kode: string;
  nama: string;
  kelas: string;
  kamar_id: string;
  status_pendataan: string;
};
type Category = { id: string; nama: string; aktif: boolean };
type Staff = {
  user_id: string;
  nama: string;
  email: string;
  role: Role;
  aktif: boolean;
};
type Assignment = { user_id: string; kamar_id: string };
type Page =
  | "dashboard"
  | "database"
  | "santri"
  | "pencarian"
  | "verifikasi"
  | "kamar"
  | "kategori"
  | "staff"
  | "penugasan"
  | "audit"
  | "sinkron";
type MenuView = { page: Page; studentId: string | null; photo: boolean };
type MenuEntry = { owner: string; depth: number; view: MenuView; bounded: true };
const dashboard: MenuView = { page: "dashboard", studentId: null, photo: false };
const staffPages: Page[] = ["dashboard", "database", "santri", "pencarian", "verifikasi"];
function menuEntry(owner: string | undefined, state = window.history.state): MenuEntry | undefined {
  const entry = state?.inventarisMenu as MenuEntry | undefined;
  return owner && entry?.owner === owner && entry.bounded ? entry : undefined;
}
function writeMenuEntry(owner: string, depth: number, view: MenuView, replace = false) {
  const entry: MenuEntry = { owner, depth, view, bounded: true };
  const state = { ...window.history.state, inventarisMenu: entry };
  if (replace) window.history.replaceState(state, "");
  else window.history.pushState(state, "");
}
function allowedView(view: MenuView, role: Role): MenuView {
  if (role !== "admin" && !staffPages.includes(view.page)) return dashboard;
  return role === "koordinator" && view.photo ? { ...view, photo: false } : view;
}

type DashboardStats = {
  totals: { menunggu_verifikasi: number; perlu_perbaikan: number };
  rooms: (Room & { total_santri: number; santri_terdata: number; santri_difoto: number })[];
};
const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const supabaseKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as
  | string
  | undefined;
const supabase =
  supabaseUrl && supabaseKey ? createClient(supabaseUrl, supabaseKey) : null;

function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [view, setView] = useState(dashboard);
  const { page, studentId: selectedStudentId, photo: quickPhotoOpen } = view;
  const activeView = useRef(view);
  const sessionRef = useRef<Session | null>(null);
  const menuRestored = useRef(false);
  const [photoQueue, setPhotoQueue] = useState<ReadonlyMap<string, number> | null>(null);
  const resetMenuOnLogin = useRef(false);
  const returningHome = useRef(false);
  const [waliEntryKey, setWaliEntryKey] = useState(0);
  const applyView = useCallback((next: MenuView) => {
    activeView.current = next;
    setView(next);
  }, []);
  const navigate = useCallback((nextPage: Page, studentId: string | null = null, photo = false, replace = false) => {
    const previous = activeView.current;
    if (previous.page === nextPage && previous.studentId === studentId && previous.photo === photo) return;
    const owner = sessionRef.current?.user.id;
    if (!owner) return;
    const current = menuEntry(owner);
    const depth = current?.depth ?? 0;
    const next = { page: nextPage, studentId, photo };
    writeMenuEntry(owner, depth + (replace ? 0 : 1), next, replace);
    applyView(next);
  }, [applyView]);
  const backFromDetail = () => {
    const entry = menuEntry(sessionRef.current?.user.id);
    if (entry && entry.depth > 0) window.history.back();
    else navigate(page, quickPhotoOpen ? selectedStudentId : null, false, true);
  };
  const [rooms, setRooms] = useState<Room[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [staff, setStaff] = useState<Staff[]>([]);
  const [deletingStaff, setDeletingStaff] = useState(false);
  const staffDeletePending = useRef(false);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [dashboardStats, setDashboardStats] = useState<DashboardStats | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [filterRoom, setFilterRoom] = useState("");
  const [filterClass, setFilterClass] = useState("");
  const [filterStatus, setFilterStatus] = useState("");
  const [pageSize, setPageSize] = useState(20); // 0 = semua
  const [studentPage, setStudentPage] = useState(1);
  const [csv, setCsv] = useState("");
  const [importResult, setImportResult] = useState<{
    inserted: number;
    skipped: number;
    errors: { line: number; message: string }[];
  } | null>(null);
  const [modal, setModal] = useState("");
  const [helpOpen, setHelpOpen] = useState(false);
  const [photoTick, setPhotoTick] = useState(0);
  const [quickJumpOpen, setQuickJumpOpen] = useState(false);
  const [quickInspectId, setQuickInspectId] = useState<string | null>(null);
  const [exportingCsv, setExportingCsv] = useState(false);
  const [editing, setEditing] = useState<Record<string, string | boolean>>({});
  const [form, setForm] = useState<Record<string, string | boolean>>({});
  const generation = useRef(0);
  const deepLinkHandledRef = useRef<string | null>(null);
  const isAdmin = profile?.role === "admin";
  const isCoordinator = profile?.role === "koordinator";

  const clearAccountData = useCallback((message = "") => {
    generation.current += 1;
    deepLinkHandledRef.current = null;
    if (sessionRef.current) resetMenuOnLogin.current = true;
    returningHome.current = false;
    setWaliEntryKey(0);
    sessionRef.current = null;
    setSession(null);
    setProfile(null);
    setRooms([]);
    setStudents([]);
    setPhotoQueue(null);
    setCategories([]);
    setStaff([]);
    setDeletingStaff(false);
    staffDeletePending.current = false;
    setAssignments([]);
    setDashboardStats(null);
    menuRestored.current = false;
    applyView(dashboard);
    setQuery("");
    setFilterRoom("");
    setModal("");
    setHelpOpen(false);
    setQuickJumpOpen(false);
    setQuickInspectId(null);
    setNotice("");
    setError(message);
    setBusy(false);
  }, [applyView]);

  const api = useCallback(
    async <T,>(path: string, options: RequestInit = {}): Promise<T> => {
      const requestGeneration = generation.current;
      const activeSession = sessionRef.current;
      const token = activeSession?.access_token;
      if (!token)
        throw new Error("Sesi telah berakhir. Silakan masuk kembali.");
      const response = await fetch(path, {
        ...options,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          ...options.headers,
        },
      });
      let body: { data?: T; error?: string };
      try {
        body = (await response.json()) as typeof body;
      } catch {
        throw new Error("Respons server tidak dapat dibaca.");
      }
      if (
        generation.current !== requestGeneration ||
        sessionRef.current?.user.id !== activeSession?.user.id
      )
        throw new Error("Permintaan dibatalkan karena akun berubah.");
      if (
        response.status === 401 ||
        (response.status === 403 &&
          (path === "/api/session" ||
            /sesi|session|tidak aktif|nonaktif|masuk kembali/i.test(
              body.error || "",
            )))
      ) {
        clearAccountData(
          body.error || "Sesi tidak aktif. Silakan masuk kembali.",
        );
        void supabase?.auth.signOut({ scope: "local" });
        throw new Error(
          body.error || "Sesi tidak aktif. Silakan masuk kembali.",
        );
      }
      if (response.status === 403)
        throw new Error(
          body.error || "Anda tidak memiliki akses untuk perubahan ini.",
        );
      if (!response.ok || body.error)
        throw new Error(
          body.error || "Permintaan gagal. Coba beberapa saat lagi.",
        );
      return body.data as T;
    },
    [clearAccountData],
  );

  const load = useCallback(async () => {
    const activeSession = sessionRef.current;
    if (!activeSession) return;
    const requestGeneration = generation.current;
    setBusy(true);
    setError("");
    try {
      const me = await api<UserProfile>("/api/session");
      if (generation.current !== requestGeneration) return;
      if (!me.aktif) {
        clearAccountData("Akun Anda sedang tidak aktif. Hubungi admin pondok.");
        await supabase?.auth.signOut({ scope: "local" });
        return;
      }
      const firstLoad = !menuRestored.current;
      const owner = activeSession.user.id;
      const restored = firstLoad && !resetMenuOnLogin.current && menuEntry(owner);
      if (firstLoad) {
        menuRestored.current = true;
        resetMenuOnLogin.current = false;
        if (!restored) {
          // One boundary entry. Back at the root returns to the existing root entry.
          writeMenuEntry(owner, -1, dashboard, true);
          writeMenuEntry(owner, 0, dashboard);
        }
      }
      setProfile(me);
      if (me.role === "wali") return;
      const [r, s, c, d, queue] = await Promise.all([
        api<Room[]>("/api/kamar"),
        api<Student[]>("/api/santri"),
        api<Category[]>("/api/kategori"),
        api<DashboardStats>("/api/dashboard"),
        // Antrean foto hanya pelengkap daftar: kegagalannya tidak boleh menahan data utama.
        api<Array<{ santri_id: string; belum_difoto: number }>>("/api/pakaian/antrean").catch(() => null),
      ]);
      if (generation.current !== requestGeneration) return;
      setPhotoQueue(queue ? new Map(queue.map((row) => [row.santri_id, row.belum_difoto])) : null);
      setRooms(r);
      setStudents(s);
      setCategories(c);
      setDashboardStats(d);
      if (restored) {
        const next = allowedView(restored.view, me.role);
        applyView(next.studentId && !s.some((student) => student.id === next.studentId) ? dashboard : next);
      }
      const santriParam = new URLSearchParams(window.location.search).get("santri")?.trim();
      if (restored && santriParam) deepLinkHandledRef.current = `${activeSession.user.id}:${santriParam}`;
      const deepLinkKey = santriParam
        ? `${activeSession.user.id}:${santriParam}`
        : null;
      if (
        santriParam &&
        deepLinkKey &&
        deepLinkHandledRef.current !== deepLinkKey
      ) {
        deepLinkHandledRef.current = deepLinkKey;
        const targetStudent = s.find((item) => item.id === santriParam);
        if (targetStudent) {
          // QR opens an entry point, not history created before a user gesture.
          const photo = (me.role === "musyrifah" || me.role === "admin") && new URLSearchParams(window.location.search).get("foto") === "1";
          navigate("santri", targetStudent.id, photo, true);
        } else {
          setError(
            "Data santri tidak ditemukan atau Anda tidak memiliki akses ke kamar santri tersebut.",
          );
        }
      }
      if (me.role === "admin") {
        const [u, a] = await Promise.all([
          api<Staff[]>("/api/staff"),
          api<Assignment[]>("/api/penugasan"),
        ]);
        if (generation.current !== requestGeneration) return;
        setStaff(u);
        setAssignments(a);
      } else {
        setStaff([]);
        setAssignments([]);
      }
    } catch (e) {
      if (generation.current === requestGeneration)
        setError(e instanceof Error ? e.message : "Data belum dapat dimuat.");
    } finally {
      if (generation.current === requestGeneration) setBusy(false);
    }
  }, [api, applyView, clearAccountData, navigate]);

  useEffect(() => {
    if (!supabase) {
      setAuthReady(true);
      return;
    }
    let authEventSeen = false;
    supabase.auth.getSession().then(({ data }) => {
      if (!authEventSeen) {
        sessionRef.current = data.session;
        generation.current += 1;
        setSession(data.session);
      }
      setAuthReady(true);
    });
    const { data: listener } = supabase.auth.onAuthStateChange(
      (_event, next) => {
        authEventSeen = true;
        const previousId = sessionRef.current?.user.id;
        const nextId = next?.user.id;
        if (previousId !== nextId) {
          clearAccountData();
          generation.current += 1;
          sessionRef.current = next;
          setSession(next);
        } else {
          sessionRef.current = next;
          setSession(next);
        }
      },
    );
    return () => listener.subscription.unsubscribe();
  }, [clearAccountData]);
  useEffect(() => {
    if (session) void load();
  }, [session, load]);
  const role = profile?.role;
  useEffect(() => {
    if (!role) return;
    const onPopState = (event: PopStateEvent) => {
      const owner = sessionRef.current?.user.id;
      if (!owner) return;
      const entry = menuEntry(owner, event.state);
      if (role === "wali" && !returningHome.current) setWaliEntryKey((key) => key + 1);
      if (entry?.depth === -1) {
        returningHome.current = true;
        window.history.forward();
      } else if (returningHome.current && entry?.depth === 0) {
        returningHome.current = false;
        writeMenuEntry(owner, 0, dashboard, true);
      } else {
        returningHome.current = false;
        applyView(role !== "wali" && entry ? allowedView(entry.view, role) : dashboard);
      }
      if (entry?.depth === -1 || role === "wali") applyView(dashboard);
      setModal("");
      setHelpOpen(false);
      setQuickJumpOpen(false);
      setQuickInspectId(null);
      setError("");
      setNotice("");
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [role, applyView]);
  useEffect(() => {
    if (!session || !profile || profile.role === "wali") return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setQuickJumpOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [session, profile]);

  const signIn = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    setNotice("");
    setBusy(true);
    if (!supabase) {
      setError(
        "Konfigurasi Supabase belum tersedia. Isi VITE_SUPABASE_URL dan VITE_SUPABASE_PUBLISHABLE_KEY.",
      );
      setBusy(false);
      return;
    }
    const data = new FormData(event.currentTarget);
    const { error: authError } = await supabase.auth.signInWithPassword({
      email: String(data.get("email")),
      password: String(data.get("password")),
    });
    if (authError)
      setError(
        "Email atau kata sandi tidak sesuai. Jika akun dinonaktifkan, hubungi admin.",
      );
    setBusy(false);
  };
  // Akun wali dipakai bersama. Cakupan bawaan signOut adalah "global" dan akan mengeluarkan semua perangkat.
  const signOut = async () => {
    clearAccountData();
    await supabase?.auth.signOut({ scope: "local" });
  };
  const handleExportCsv = async () => {
    const token = sessionRef.current?.access_token;
    if (!token) {
      setError("Sesi telah berakhir. Silakan masuk kembali.");
      return;
    }
    setExportingCsv(true);
    setError("");
    setNotice("");
    try {
      const params = new URLSearchParams();
      if (filterRoom) params.set("kamar_id", filterRoom);
      const qs = params.toString();
      const response = await fetch(
        qs ? `/api/export/csv?${qs}` : "/api/export/csv",
        {
          headers: { Authorization: `Bearer ${token}` },
        },
      );
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(body.error || "Gagal mengekspor data CSV.");
      }
      const blob = await response.blob();
      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = blobUrl;
      link.download = "rekap-inventaris-santri.csv";
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(blobUrl);
      setNotice("Rekap inventaris CSV berhasil diunduh.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal mengekspor data CSV.");
    } finally {
      setExportingCsv(false);
    }
  };
  const send = async (path: string, method: string, body: unknown) => {
    const requestGeneration = generation.current;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api(path, { method, body: JSON.stringify(body) });
      if (generation.current !== requestGeneration) return;
      setNotice("Perubahan berhasil disimpan.");
      setModal("");
      await load();
    } catch (e) {
      if (generation.current === requestGeneration)
        setError(e instanceof Error ? e.message : "Perubahan gagal disimpan.");
    } finally {
      if (generation.current === requestGeneration) setBusy(false);
    }
  };
  const deleteStaff = async ({ user_id, nama, email }: Staff) => {
    if (!isAdmin || !user_id || user_id === profile.user_id || busy || staffDeletePending.current) return;
    if (!window.confirm(`Hapus akun ${nama} (${email}) secara permanen? Tindakan ini tidak bisa dibatalkan.`)) return;

    const requestGeneration = generation.current;
    staffDeletePending.current = true;
    setDeletingStaff(true);
    setError("");
    setNotice("");
    try {
      await api(`/api/staff/${encodeURIComponent(user_id)}`, { method: "DELETE" });
      if (generation.current !== requestGeneration) return;
      setStaff((accounts) => accounts.filter((account) => account.user_id !== user_id));
      setAssignments((items) => items.filter((item) => item.user_id !== user_id));
      setNotice(`Akun ${nama} (${email}) berhasil dihapus.`);
      await load();
    } catch (e) {
      if (generation.current === requestGeneration)
        setError(e instanceof Error ? e.message : "Akun belum dapat dihapus. Silakan coba lagi.");
    } finally {
      if (generation.current === requestGeneration) {
        staffDeletePending.current = false;
        setDeletingStaff(false);
      }
    }
  };
  const roomName = (id: string) =>
    rooms.find((r) => r.id === id)?.nama ||
    rooms.find((r) => r.id === id)?.kode ||
    "Belum ditetapkan";
  const filteredStudents = useMemo(
    () =>
      students.filter(
        (s) =>
          (!filterRoom || s.kamar_id === filterRoom) &&
          (!filterClass || s.kelas === filterClass) &&
          (!filterStatus || (filterStatus === "belum_difoto" ? (photoQueue?.get(s.id) ?? 0) > 0 : s.status_pendataan === filterStatus)) &&
          [s.nama, s.kode, s.kelas, roomName(s.kamar_id)].some((v) =>
            v.toLowerCase().includes(query.toLowerCase()),
          ),
      ),
    [students, filterRoom, filterClass, filterStatus, query, rooms, photoQueue],
  );
  const queueByRoom = useMemo(() => {
    const byRoom = new Map<string, { santri: number; pakaian: number }>();
    if (filterStatus !== "belum_difoto") return byRoom;
    for (const s of filteredStudents) {
      const entry = byRoom.get(s.kamar_id) ?? { santri: 0, pakaian: 0 };
      entry.santri += 1;
      entry.pakaian += photoQueue?.get(s.id) ?? 0;
      byRoom.set(s.kamar_id, entry);
    }
    return byRoom;
  }, [filteredStudents, filterStatus, photoQueue]);
  const classOptions = useMemo(
    () => [...new Set(students.map((s) => s.kelas).filter(Boolean))].sort((a, b) => a.localeCompare(b, "id", { numeric: true })),
    [students],
  );
  const studentPages = pageSize ? Math.max(1, Math.ceil(filteredStudents.length / pageSize)) : 1;
  const currentStudentPage = Math.min(studentPage, studentPages);
  const visibleStudents = pageSize
    ? filteredStudents.slice((currentStudentPage - 1) * pageSize, currentStudentPage * pageSize)
    : filteredStudents;
  useEffect(() => setStudentPage(1), [query, filterRoom, filterClass, filterStatus, pageSize]);
  const statusLabel: Record<string, string> = {
    belum_dimulai: "Belum dimulai",
    diproses: "Diproses",
    menunggu_verifikasi: "Menunggu verifikasi",
    perlu_perbaikan: "Perlu perbaikan",
    terverifikasi: "Terverifikasi",
  };
  const activeCount = students.filter(
    (s) => s.status_pendataan !== "terverifikasi",
  ).length;
  const pageTitle: Record<Page, string> = {
    dashboard: "Dashboard",
    database: "Pusat Data & Matriks",
    santri: "Daftar Santri",
    pencarian: "Cari Pakaian",
    verifikasi: "Verifikasi",
    kamar: "Daftar Kamar",
    kategori: "Kategori Pakaian",
    staff: "Akun Petugas",
    penugasan: "Penugasan Kamar",
    audit: "Log Audit",
    sinkron: "Monitor Sinkron",
  };
  if (!authReady)
    return (
      <main className="center-state">
        <div className="spinner" aria-label="Memuat" />
        <p>Menyiapkan aplikasi…</p>
      </main>
    );
  if (session && !profile && !error)
    return (
      <main className="center-state">
        <div className="spinner" aria-label="Memuat" />
        <p>Memuat akses akun…</p>
      </main>
    );
  if (!session || !profile)
    return (
      <main className="login-page">
        <section className="login-card" aria-labelledby="login-title">
          <div className="brand-mark" aria-hidden="true">IP</div>
          <div className="eyebrow">PENGELOLAAN PONDOK</div>
          <h1 id="login-title">
            Inventaris
            <br />
            Pakaian Santri
          </h1>
          <p className="muted">Masuk dengan akun pondok untuk melanjutkan.</p>
          {error && (
            <div className="alert error" role="alert">
              {error}
            </div>
          )}
          <form onSubmit={signIn}>
            <label>
              Email
              <input
                name="email"
                type="email"
                autoComplete="username"
                required
                placeholder="nama@pondok.id"
              />
            </label>
            <label>
              Kata sandi
              <input
                name="password"
                type="password"
                autoComplete="current-password"
                required
                placeholder="Masukkan kata sandi"
              />
            </label>
            <button className="button primary full" disabled={busy}>
              {busy ? "Memeriksa akun…" : "Masuk"}
            </button>
          </form>
          <div className="login-foot">
            Kesulitan masuk? Hubungi admin pondok.
          </div>
        </section>
        <aside className="login-aside" aria-label="Ringkasan aplikasi">
          <div className="aside-content">
            <div className="eyebrow light">PENDATAAN TERPUSAT</div>
            <h2>
              Data yang tertata,
              <br />
              pengelolaan yang lebih mudah.
            </h2>
            <p>
              Kelola daftar santri, kamar, kategori, serta petugas dalam satu
              tempat.
            </p>
            <div className="aside-rule" />
            <small>Akses sesuai peran.</small>
          </div>
        </aside>
      </main>
    );

  if (profile.role === "wali") return (
    <main className="mx-auto max-w-6xl space-y-5 p-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] text-[var(--inv-lagoon)] sm:p-6">
      <header className="flex items-center justify-between gap-3 rounded-xl border border-[var(--inv-mist)] bg-[var(--inv-cream)] px-4 py-3"><h1 className="text-xl font-bold">{roleLabel(profile.role)}</h1>
        <button className="button secondary min-h-[44px]" onClick={signOut}>Keluar</button></header>
      <WaliEntry key={waliEntryKey} api={api} startPaused={waliEntryKey > 0} onScanComplete={() => {
        const owner = sessionRef.current?.user.id;
        if (!owner) return;
        if (menuEntry(owner)?.depth === 0) writeMenuEntry(owner, 1, dashboard);
      }} />
    </main>
  );

  const nav: { id: Page; label: string; group: string }[] = [
    { id: "dashboard", label: "Ringkasan", group: "UTAMA" },
    { id: "database", label: "Pusat Data & Matriks", group: "UTAMA" },
    { id: "santri", label: "Data Santri", group: "UTAMA" },
    { id: "pencarian", label: "Cari Pakaian", group: "UTAMA" },
    { id: "verifikasi", label: "Verifikasi", group: "UTAMA" },
    ...(isAdmin
      ? [
          { id: "kamar" as Page, label: "Data Kamar", group: "PENGELOLAAN" },
          {
            id: "kategori" as Page,
            label: "Kategori Pakaian",
            group: "PENGELOLAAN",
          },
          { id: "staff" as Page, label: "Akun Petugas", group: "PENGELOLAAN" },
          {
            id: "penugasan" as Page,
            label: "Penugasan Kamar",
            group: "PENGELOLAAN",
          },
          { id: "audit" as Page, label: "Log Audit", group: "PENGELOLAAN" },
          { id: "sinkron" as Page, label: "Monitor Sinkron", group: "PENGELOLAAN" },
        ]
      : []),
  ];
  const startEdit = (
    value: Record<string, string | boolean>,
    label: string,
  ) => {
    setEditing(value);
    setForm(value);
    setModal(label);
    setError("");
  };
  const activeFilters = [filterRoom, filterClass, filterStatus, pageSize !== 20].filter(Boolean).length;
  const studentFilters = (
    <>
      <select
        className="min-h-[44px] min-w-0 max-md:w-full"
        aria-label="Filter kamar"
        value={filterRoom}
        onChange={(e) => setFilterRoom(e.target.value)}
      >
        <option value="">Semua kamar</option>
        {rooms.map((r) => (
          <option key={r.id} value={r.id}>
            {r.nama || r.kode}
          </option>
        ))}
      </select>
      <select
        className="min-h-[44px] min-w-0 max-md:w-full"
        aria-label="Filter kelas"
        value={filterClass}
        onChange={(e) => setFilterClass(e.target.value)}
      >
        <option value="">Semua kelas</option>
        {classOptions.map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
      </select>
      <select
        className="min-h-[44px] min-w-0 max-md:w-full"
        aria-label="Filter status pendataan"
        value={filterStatus}
        onChange={(e) => setFilterStatus(e.target.value)}
      >
        <option value="">Semua status</option>
        {Object.entries(statusLabel).map(([k, v]) => (
          <option key={k} value={k}>
            {v}
          </option>
        ))}
        <option value="belum_difoto">Belum difoto</option>
      </select>
      <select
        className="min-h-[44px] min-w-0 max-md:w-full"
        aria-label="Jumlah baris per halaman"
        value={pageSize}
        onChange={(e) => setPageSize(Number(e.target.value))}
      >
        <option value={10}>10 per halaman</option>
        <option value={20}>20 per halaman</option>
        <option value={50}>50 per halaman</option>
        <option value={0}>Semua santri</option>
      </select>
    </>
  );
  const studentStatus = (s: Student) => (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span className={`status status-${s.status_pendataan}`}>
        {statusLabel[s.status_pendataan] || s.status_pendataan}
      </span>
      {(photoQueue?.get(s.id) ?? 0) > 0 && (
        <span className="status status-diproses">{photoQueue?.get(s.id)} belum difoto</span>
      )}
    </span>
  );
  const staffStatus = (u: Staff) => (
    <span className={u.aktif ? "status status-terverifikasi" : "status status-perlu_perbaikan"}>
      {u.aktif ? "Aktif" : "Nonaktif"}
    </span>
  );
  const studentActions = (s: Student) => (
    <div className="grid grid-cols-2 gap-2 md:flex md:justify-end">
      <button
        type="button"
        className="text-button min-h-[44px] min-w-[44px] rounded-md max-md:bg-[var(--inv-cream)]!"
        onClick={() => setQuickInspectId(s.id)}
      >
        Inspeksi
      </button>
      <button
        type="button"
        className="text-button min-h-[44px] min-w-[44px] rounded-md max-md:bg-[var(--inv-cream)]!"
        onClick={() => navigate("santri", s.id)}
      >
        Galeri
      </button>
      {isAdmin && (
        <button
          type="button"
          className="text-button min-h-[44px] min-w-[44px] rounded-md max-md:bg-[var(--inv-cream)]!"
          onClick={() =>
            startEdit(
              {
                id: s.id,
                kode: s.kode,
                nama: s.nama,
                kelas: s.kelas,
                kamar_id: s.kamar_id,
              },
              "Ubah Data Santri",
            )
          }
        >
          Ubah
        </button>
      )}
      {isAdmin && (
        <button
          type="button"
          className="text-button min-h-[44px] min-w-[44px] rounded-md max-md:bg-[var(--inv-cream)]! danger-text"
          onClick={() => {
            if (
              window.confirm(
                `Hapus santri ${s.nama} (${s.kode}) beserta seluruh data pakaian dan fotonya?`,
              )
            )
              void send(`/api/santri/${s.id}`, "DELETE", {});
          }}
        >
          Hapus
        </button>
      )}
    </div>
  );
  const staffActions = (u: Staff) => (
    <div className="flex flex-wrap gap-2 md:justify-end">
      <button
        className="text-button min-h-[44px] min-w-[44px] rounded-md max-md:bg-[var(--inv-cream)]!"
        onClick={() =>
          startEdit(
            {
              user_id: u.user_id,
              nama: u.nama,
              role: u.role,
              aktif: u.aktif,
            },
            "Ubah Akun Petugas",
          )
        }
      >
        Ubah
      </button>
      {u.user_id !== profile.user_id && (
        <button
          type="button"
          className="text-button min-h-[44px] min-w-[44px] rounded-md max-md:bg-[var(--inv-cream)]! danger-text"
          aria-label={`Hapus akun ${u.email}`}
          disabled={busy || deletingStaff}
          onClick={() => void deleteStaff(u)}
        >
          Hapus akun
        </button>
      )}
    </div>
  );
  const assignmentAction = (a: Assignment) => (
    <button
      className="text-button min-h-[44px] min-w-[44px] rounded-md max-md:bg-[var(--inv-cream)]! danger-text"
      onClick={() =>
        void send(
          `/api/penugasan/${a.user_id}/${a.kamar_id}`,
          "DELETE",
          {},
        )
      }
    >
      Hapus
    </button>
  );
  const field = (
    key: string,
    label: string,
    placeholder = "",
    type = "text",
  ) => (
    <label>
      {label}
      <input
        type={type}
        value={String(form[key] ?? "")}
        placeholder={placeholder}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })}
        required
      />
    </label>
  );

  const totals = dashboardStats?.totals ?? {
    menunggu_verifikasi: students.filter(s => s.status_pendataan === "menunggu_verifikasi").length,
    perlu_perbaikan: students.filter(s => s.status_pendataan === "perlu_perbaikan").length,
  };

  const navSections = buildNavSections({
    isAdmin,
    isCoordinator,
    pendingVerifyCount: totals.menunggu_verifikasi,
  });

  const hasAttention = totals.menunggu_verifikasi + totals.perlu_perbaikan > 0;

  return (
    <>
      <PurityLayout
        title={pageTitle[page]}
        userName={profile.nama}
        userRoleLabel={roleLabel(profile.role)}
        activePage={page}
        sections={navSections}
        isAdmin={isAdmin}
        canRecord={profile.role === "admin" || profile.role === "musyrifah"}
        searchQuery={query}
        hasAttention={hasAttention}
        busy={busy}
        onSearchChange={(value) => setQuery(value)}
        onSearchSubmit={() => {
          navigate("santri");
        }}
        onSelectPage={(nextPage) => {
          navigate(nextPage);
          setError("");
          setNotice("");
        }}
        onQuickPhoto={() => navigate(page, selectedStudentId, true)}
        onOpenQuickJump={() => setQuickJumpOpen(true)}
        onOpenImport={
          isAdmin ? () => startEdit({}, "Impor Santri") : undefined
        }
        onOpenHelp={() => setHelpOpen(true)}
        onRefresh={() => void load()}
        onOpenAttention={() => {
          navigate("verifikasi");
        }}
        onLogout={signOut}
      >
        <div className="space-y-6">
          {error && !modal && page !== "dashboard" && (
            <div className="alert error" role="alert">
              <span>{error}</span>
              <button className="min-h-[44px]" onClick={() => void load()}>Coba lagi</button>
            </div>
          )}
          {notice && (
            <div className="alert success" role="status">
              {notice}
            </div>
          )}
          {page === "dashboard" && (
            <AttentionPanel
              isAdmin={isAdmin}
              api={api}
              roomName={roomName}
              navigate={navigate}
              onFilter={(status) => {
                setFilterRoom("");
                setQuery("");
                setFilterClass("");
                setFilterStatus(status);
                setStudentPage(1);
                navigate("santri");
              }}
            />
          )}
          {page === "dashboard" && (
            <RoomDashboard
              rooms={dashboardStats?.rooms ?? null}
              busy={busy}
              error={error}
              onRetry={() => void load()}
              onOpenRoom={(id) => {
                setFilterRoom(id);
                setQuery("");
                setFilterClass("");
                setFilterStatus("");
                setStudentPage(1);
                navigate("santri");
              }}
            />
          )}
          {page === "database" && (
            <DatabaseExplorerView
              api={api}
              token={session?.access_token}
              canRecord={profile.role === "admin" || profile.role === "musyrifah"}
              canVerify={isAdmin || isCoordinator}
              onOpenStudentGallery={(id) => {
                navigate("santri", id);
              }}
              onGlobalRefresh={load}
            />
          )}
          {page === "santri" && selectedStudentId && students.some((s) => s.id === selectedStudentId) && (
            <StudentGallery
              student={students.find((s) => s.id === selectedStudentId)!}
              roomName={roomName(students.find((s) => s.id === selectedStudentId)!.kamar_id)}
              categories={categories}
              canRecord={profile.role === "admin" || profile.role === "musyrifah"}
              canVerify={isAdmin || isCoordinator}
              canIssueWaliQr={isAdmin}
              token={session?.access_token}
              api={api}
              onBack={backFromDetail}
              onStudentUpdated={load}
              onQuickPhoto={() => navigate(page, selectedStudentId, true)}
              refreshTick={photoTick}
            />
          )}
          {page === "santri" && !(selectedStudentId && students.some((s) => s.id === selectedStudentId)) && (
            <>
              <div className="toolbar flex-wrap">
                <div className="hidden min-w-0 flex-1 md:block">
                  <div className="search-box min-h-[44px] min-w-0">
                    <Search size={16} className="shrink-0" aria-hidden="true" />
                    <input
                      className="min-h-[44px] min-w-0"
                      aria-label="Cari santri"
                      placeholder="Cari nama, kode, kelas…"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                    />
                  </div>
                </div>
                <details className="w-full rounded-lg border border-[var(--inv-mist)] bg-[var(--inv-cream)] md:hidden [&:not([open])>div]:hidden">
                  <summary className="flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-2 px-3 text-sm font-semibold [&::-webkit-details-marker]:hidden">
                    <span>Filter <span className="ml-1 text-[12px] font-normal">({activeFilters} aktif)</span></span>
                    <ChevronDown size={16} aria-hidden="true" />
                  </summary>
                  <div className="grid grid-cols-2 gap-2 px-3 pb-3">{studentFilters}</div>
                </details>
                <div className="hidden flex-wrap gap-2 md:flex">{studentFilters}</div>
                <div className="grid w-full grid-cols-2 gap-2 md:flex md:w-auto md:flex-wrap">
                  {isAdmin && (
                    <button type="button" className="button primary col-span-2 min-h-[44px]" aria-label="Tambah santri" onClick={() => startEdit({}, "Tambah Santri")}>
                      <Plus size={16} aria-hidden="true" /> Tambah santri
                    </button>
                  )}
                  <button
                    type="button"
                    className="button secondary min-h-[44px]"
                    disabled={exportingCsv}
                    onClick={() => void handleExportCsv()}
                  >
                    <Download size={16} aria-hidden="true" /> <span>{exportingCsv ? "Mengekspor…" : "Ekspor CSV"}</span>
                  </button>
                  {isAdmin && (
                    <button
                      type="button"
                      className="button secondary min-h-[44px]"
                      onClick={() => startEdit({}, "Impor Santri")}
                    >
                      <Upload size={16} aria-hidden="true" /> <span>Impor CSV</span>
                    </button>
                  )}
                </div>
              </div>
              <section className="panel table-panel">
                <div className="panel-head">
                  <div>
                    <h2>Daftar Santri</h2>
                    <p>
                      Menampilkan {filteredStudents.length} dari{" "}
                      {students.length} santri
                    </p>
                  </div>
                </div>
                {students.length === 0 ? (
                  <Empty
                    title="Daftar santri masih kosong"
                    hint="Data santri belum ditambahkan. Impor daftar CSV atau tambahkan secara manual."
                    action={
                      isAdmin ? () => startEdit({}, "Impor Santri") : undefined
                    }
                    actionLabel="Impor daftar CSV"
                  />
                ) : filteredStudents.length === 0 ? (
                  <Empty
                    title="Santri tidak ditemukan"
                    hint="Ubah kata kunci atau filter kamar, lalu coba lagi."
                  />
                ) : (
                  <>
                    {filterStatus === "belum_difoto" && (
                      <section className="panel photo-queue-rooms" aria-label="Antrean belum difoto per kamar">
                        <h3>Antrean belum difoto</h3>
                        {photoQueue === null ? (
                          <p className="text-[12px]">Antrean foto belum dapat dimuat. Muat ulang halaman.</p>
                        ) : queueByRoom.size === 0 ? (
                          <p className="text-[12px]">Semua pakaian pada filter ini sudah difoto.</p>
                        ) : (
                          <ul className="flex flex-wrap gap-2 text-[12px]">
                            {[...queueByRoom].map(([roomId, c]) => (
                              <li key={roomId}>
                                <button type="button" className="button secondary min-h-[44px]" onClick={() => setFilterRoom(filterRoom === roomId ? "" : roomId)}>
                                  <strong>{roomName(roomId)}</strong> · {c.santri} santri · {c.pakaian} pakaian
                                </button>
                              </li>
                            ))}
                          </ul>
                        )}
                      </section>
                    )}
                    <ul className={mobileListClass} aria-label="Daftar santri">
                      {visibleStudents.map((s) => (
                        <li key={s.id} className={mobileCardClass}>
                          <button type="button" className="flex min-h-[44px] w-full min-w-0 items-start gap-3 rounded-md text-left" onClick={() => navigate("santri", s.id)}>
                            <span className="student-avatar shrink-0" aria-hidden="true">{s.nama.charAt(0)}</span>
                            <span className="min-w-0">
                              <strong className="block break-words text-sm leading-snug">{s.nama}</strong>
                              <span className="mt-1 block break-words text-[12px]">{s.kode}</span>
                            </span>
                          </button>
                          <dl className="my-3 grid grid-cols-2 gap-2 text-[12px]">
                            <div className="min-w-0"><dt className="text-subtle">Kelas</dt><dd className="break-words font-semibold">{s.kelas || "—"}</dd></div>
                            <div className="min-w-0"><dt className="text-subtle">Kamar</dt><dd className="break-words font-semibold">{roomName(s.kamar_id)}</dd></div>
                          </dl>
                          {studentStatus(s)}
                          <div className="mt-3 border-t border-[var(--inv-mist)] pt-3">{studentActions(s)}</div>
                        </li>
                      ))}
                    </ul>
                    <div className="hidden md:block">
                      <div className="table-scroll">
                        <table>
                          <thead>
                            <tr>
                              <th>IDENTITAS SANTRI</th>
                              <th>KELAS</th>
                              <th>KAMAR</th>
                              <th>STATUS PENDATAAN</th>
                              <th aria-label="Tindakan" />
                            </tr>
                          </thead>
                          <tbody>
                            {visibleStudents.map((s) => (
                              <tr key={s.id}>
                                <td>
                                  <button
                                    type="button"
                                    className="table-person-button"
                                    onClick={() => navigate("santri", s.id)}
                                  >
                                    <span className="table-person">
                                      <span className="student-avatar">
                                        {s.nama.charAt(0)}
                                      </span>
                                      <span>
                                        <strong>{s.nama}</strong>
                                        <small>{s.kode}</small>
                                      </span>
                                    </span>
                                  </button>
                                </td>
                                <td>{s.kelas || "—"}</td>
                                <td>{roomName(s.kamar_id)}</td>
                                <td>{studentStatus(s)}</td>
                                <td>{studentActions(s)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </>
                )}
                {pageSize > 0 && filteredStudents.length > pageSize && (
                  <div className="toolbar" style={{ justifyContent: "space-between", padding: "12px 16px" }}>
                    <span>
                      Halaman {currentStudentPage} dari {studentPages}
                    </span>
                    <span style={{ display: "flex", gap: 8 }}>
                      <button type="button" className="button secondary min-h-[44px]" disabled={currentStudentPage <= 1} onClick={() => setStudentPage(currentStudentPage - 1)}>
                        ‹ Sebelumnya
                      </button>
                      <button type="button" className="button secondary min-h-[44px]" disabled={currentStudentPage >= studentPages} onClick={() => setStudentPage(currentStudentPage + 1)}>
                        Berikutnya ›
                      </button>
                    </span>
                  </div>
                )}
              </section>
            </>
          )}
          {page === "pencarian" && (
            <ClothingSearch
              rooms={rooms}
              categories={categories}
              token={session?.access_token}
              api={api}
              onOpenStudent={(id) => {
                navigate("santri", id);
              }}
            />
          )}
          {page === "verifikasi" && (
            <VerificationQueue
              canVerify={isAdmin || isCoordinator}
              students={students}
              rooms={rooms}
              api={api}
              onOpenStudent={(id) => {
                navigate("santri", id);
              }}
              onRefresh={load}
            />
          )}
          {page === "audit" && isAdmin && <AuditLogView api={api} />}
          {page === "sinkron" && isAdmin && <SyncMonitorView api={api} />}
          {page === "kamar" && isAdmin && (
            <EntityList
              title="Daftar Kamar"
              description="Kamar tempat tinggal santri di pondok."
              headers={["KODE", "NAMA KAMAR"]}
              rows={rooms.map((r) => [r.kode, r.nama])}
              onAdd={() => startEdit({}, "Tambah Kamar")}
              addLabel="Tambah kamar"
              onEdit={(i) =>
                startEdit(
                  { id: rooms[i].id, kode: rooms[i].kode, nama: rooms[i].nama },
                  "Ubah Kamar",
                )
              }
              onDelete={(i) => {
                if (
                  window.confirm(
                    `Hapus kamar ${rooms[i].nama} (${rooms[i].kode})?`,
                  )
                )
                  void send(`/api/kamar/${rooms[i].id}`, "DELETE", {});
              }}
              empty="Belum ada kamar yang terdaftar."
            />
          )}
          {page === "kategori" && isAdmin && (
            <EntityList
              title="Kategori Pakaian"
              description="Kategori digunakan sebagai acuan pendataan pakaian."
              headers={["NAMA KATEGORI", "STATUS"]}
              rows={categories.map((c) => [
                c.nama,
                c.aktif ? "Aktif" : "Nonaktif",
              ])}
              onAdd={() => startEdit({}, "Tambah Kategori")}
              addLabel="Tambah kategori"
              onEdit={(i) =>
                startEdit(
                  {
                    id: categories[i].id,
                    nama: categories[i].nama,
                    aktif: categories[i].aktif,
                  },
                  "Ubah Kategori",
                )
              }
              onDelete={(i) => {
                if (window.confirm(`Hapus kategori ${categories[i].nama}?`))
                  void send(`/api/kategori/${categories[i].id}`, "DELETE", {});
              }}
              empty="Belum ada kategori pakaian."
            />
          )}
          {page === "staff" && isAdmin && (
            <>
              <div className="toolbar right">
                <button
                  className="button primary min-h-[44px] max-md:w-full"
                  onClick={() => startEdit({ role: "musyrifah" }, "Tambah Akun Petugas")}
                >
                  <Plus size={16} aria-hidden="true" /> Tambah petugas
                </button>
              </div>
              <section className="panel table-panel">
                <div className="panel-head">
                  <div>
                    <h2>Daftar Petugas</h2>
                    <p>Akun yang terdaftar pada sistem inventaris.</p>
                  </div>
                </div>
                {staff.length === 0 ? (
                  <Empty
                    title="Belum ada akun petugas"
                    hint="Tambahkan petugas agar dapat mengakses aplikasi."
                  />
                ) : (
                  <>
                    <ul className={mobileListClass} aria-label="Daftar petugas">
                      {staff.map((u) => (
                        <li key={u.user_id} className={mobileCardClass}>
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <strong className="min-w-0 break-words text-sm">{u.nama}</strong>
                            {staffStatus(u)}
                          </div>
                          <p className="mt-1 break-words text-[12px]">{u.email}</p>
                          <p className="mb-3 mt-1 text-[12px] text-subtle">{roleLabel(u.role)}</p>
                          {staffActions(u)}
                        </li>
                      ))}
                    </ul>
                    <div className="hidden md:block">
                      <div className="table-scroll">
                        <table>
                          <thead>
                            <tr>
                              <th>NAMA PETUGAS</th>
                              <th>EMAIL</th>
                              <th>PERAN</th>
                              <th>STATUS AKUN</th>
                              <th />
                            </tr>
                          </thead>
                          <tbody>
                            {staff.map((u) => (
                              <tr key={u.user_id}>
                                <td>
                                  <strong>{u.nama}</strong>
                                </td>
                                <td>{u.email}</td>
                                <td>{roleLabel(u.role)}</td>
                                <td>{staffStatus(u)}</td>
                                <td>{staffActions(u)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </>
                )}
              </section>
            </>
          )}
          {page === "penugasan" && isAdmin && (
            <section className="panel assignment-panel">
              <div className="panel-head flex-wrap gap-3">
                <div>
                  <h2>Penugasan Kamar</h2>
                  <p>Catatan kamar setiap musyrifah; tidak membatasi akses.</p>
                </div>
                <button
                  className="button primary min-h-[44px] max-md:w-full"
                  onClick={() => startEdit({}, "Tambah Penugasan")}
                >
                  <Plus size={16} aria-hidden="true" /> Tambah penugasan
                </button>
              </div>
              {assignments.length === 0 ? (
                <Empty
                  title="Belum ada penugasan"
                  hint="Musyrifah kini dapat mengakses seluruh kamar; penugasan hanya sebagai catatan."
                />
              ) : (
                <>
                  <ul className={mobileListClass} aria-label="Penugasan kamar">
                    {assignments.map((a) => (
                      <li key={a.user_id + a.kamar_id} className={mobileCardClass}>
                        <strong className="block break-words text-sm">{staff.find((u) => u.user_id === a.user_id)?.nama || a.user_id}</strong>
                        <p className="mb-3 mt-1 break-words text-[12px]">{roomName(a.kamar_id)}</p>
                        {assignmentAction(a)}
                      </li>
                    ))}
                  </ul>
                  <div className="hidden md:block">
                    <div className="table-scroll">
                      <table>
                        <thead>
                          <tr>
                            <th>MUSYRIFAH</th>
                            <th>KAMAR</th>
                            <th />
                          </tr>
                        </thead>
                        <tbody>
                          {assignments.map((a) => (
                            <tr key={a.user_id + a.kamar_id}>
                              <td>
                                {staff.find((u) => u.user_id === a.user_id)?.nama ||
                                  a.user_id}
                              </td>
                              <td>{roomName(a.kamar_id)}</td>
                              <td>{assignmentAction(a)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              )}
            </section>
          )}
        </div>
      </PurityLayout>
      {helpOpen && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setHelpOpen(false);
          }}
        >
          <section
            className="modal [&_input:not([type=checkbox])]:min-h-[44px] [&_select]:min-h-[44px]"
            role="dialog"
            aria-modal="true"
            aria-labelledby="help-modal-title"
          >
            <div className="modal-head">
              <div>
                <div className="eyebrow">PANDUAN PENGGUNA</div>
                <h2 id="help-modal-title">Alur Pendataan Inventaris</h2>
              </div>
              <button
                type="button"
                className="icon-button min-h-[44px] min-w-[44px] shrink-0"
                aria-label="Tutup"
                onClick={() => setHelpOpen(false)}
              >
                ×
              </button>
            </div>
            <div className="space-y-3 text-sm text-ink">
              <p>
                <strong>1. Daftar Santri & Galeri:</strong> Pilih santri lalu
                tambahkan pakaian beserta foto (otomatis dikompresi ke WebP
                maksimal 1 MB).
              </p>
              <p>
                <strong>2. Pengajuan Verifikasi:</strong> Musyrifah atau admin
                mengajukan santri yang sudah lengkap agar diperiksa admin.
              </p>
              <p>
                <strong>3. Verifikasi Koordinator:</strong> Koordinator atau
                admin menyetujui pendataan atau memberi catatan perbaikan.
              </p>
            </div>
            <div className="modal-actions flex-wrap [&_button]:min-h-[44px]">
              <button
                type="button"
                className="button primary"
                onClick={() => setHelpOpen(false)}
              >
                Mengerti
              </button>
            </div>
          </section>
        </div>
      )}
      {modal && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setModal("");
          }}
        >
          <section
            className="modal [&_input:not([type=checkbox])]:min-h-[44px] [&_select]:min-h-[44px]"
            role="dialog"
            aria-modal="true"
            aria-labelledby="modal-title"
          >
            <div className="modal-head">
              <div>
                <div className="eyebrow">PENGELOLAAN DATA</div>
                <h2 id="modal-title">{modal}</h2>
              </div>
              <button
                className="icon-button min-h-[44px] min-w-[44px] shrink-0"
                aria-label="Tutup"
                onClick={() => setModal("")}
              >
                ×
              </button>
            </div>
            {error && (
              <div className="alert error" role="alert">
                {error}
              </div>
            )}
            {modal.toLowerCase().includes("santri") && modal.includes("Impor") ? (
              <>
                <p className="muted modal-copy">
                  Unggah berkas CSV dengan kolom{" "}
                  <code>kode,nama,kelas,kamar</code>. Baris dengan kode duplikat
                  akan dilewati.
                </p>
                <label className="file-control">
                  Pilih file CSV
                  <input
                    type="file"
                    accept=".csv,text/csv"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (file) setCsv(await file.text());
                    }}
                  />
                </label>
                {csv && (
                  <div className="file-ready">
                    ✓ Berkas siap ·{" "}
                    {csv.split(/\r?\n/).filter(Boolean).length - 1} baris data
                  </div>
                )}
                {importResult && (
                  <div className="import-result">
                    <strong>
                      {importResult.inserted} berhasil ditambahkan
                    </strong>
                    <span>{importResult.skipped} dilewati</span>
                    {importResult.errors.map((x) => (
                      <p key={x.line}>
                        Baris {x.line}: {x.message}
                      </p>
                    ))}
                  </div>
                )}
                <div className="modal-actions flex-wrap [&_button]:min-h-[44px]">
                  <button
                    className="button secondary"
                    onClick={() => setModal("")}
                  >
                    Batal
                  </button>
                  <button
                    className="button primary"
                    disabled={!csv || busy}
                    onClick={async () => {
                      const requestGeneration = generation.current;
                      try {
                        setBusy(true);
                        const res = await api<typeof importResult>(
                          "/api/santri/import",
                          { method: "POST", body: JSON.stringify({ csv }) },
                        );
                        if (res) {
                          setImportResult(res);
                          setNotice(`${res.inserted} santri berhasil diimpor.`);
                          await load();
                          if (!res.errors.length) setModal("");
                        }
                      } catch (e) {
                        if (generation.current === requestGeneration)
                          setError(
                            e instanceof Error ? e.message : "Impor gagal.",
                          );
                      } finally {
                        if (generation.current === requestGeneration)
                          setBusy(false);
                      }
                    }}
                  >
                    Proses impor
                  </button>
                </div>
              </>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (modal.toLowerCase().includes("santri"))
                    void send(
                      editing.id ? `/api/santri/${editing.id}` : "/api/santri",
                      editing.id ? "PATCH" : "POST",
                      {
                        kode: form.kode,
                        nama: form.nama,
                        kelas: form.kelas,
                        kamar_id: form.kamar_id,
                      },
                    );
                  else if (modal.toLowerCase().includes("kamar"))
                    void send(
                      editing.id ? `/api/kamar/${editing.id}` : "/api/kamar",
                      editing.id ? "PATCH" : "POST",
                      { kode: form.kode, nama: form.nama },
                    );
                  else if (modal.toLowerCase().includes("kategori"))
                    void send(
                      editing.id
                        ? `/api/kategori/${editing.id}`
                        : "/api/kategori",
                      editing.id ? "PATCH" : "POST",
                      { nama: form.nama, aktif: form.aktif !== false },
                    );
                  else if (modal.toLowerCase().includes("petugas"))
                    void send(
                      editing.user_id
                        ? `/api/staff/${editing.user_id}`
                        : "/api/staff",
                      editing.user_id ? "PATCH" : "POST",
                      editing.user_id
                        ? {
                            nama: form.nama,
                            ...(editing.user_id !== profile.user_id && {
                              role: form.role,
                              aktif: form.aktif,
                            }),
                          }
                        : {
                            nama: form.nama,
                            email: form.email,
                            password: form.password,
                            role: form.role,
                          },
                    );
                  else if (modal.toLowerCase().includes("penugasan"))
                    void send("/api/penugasan", "POST", {
                      user_id: form.user_id,
                      kamar_id: form.kamar_id,
                    });
                }}
              >
                <div className="form-grid">
                  {modal.toLowerCase().includes("kamar") ? (
                    <>
                      {field("kode", "Kode kamar", "Contoh: A-01")}
                      {field("nama", "Nama kamar", "Contoh: Kamar A-01")}
                    </>
                  ) : modal.toLowerCase().includes("kategori") ? (
                    <>
                      {field(
                        "nama",
                        "Nama kategori",
                        "Contoh: Seragam sekolah",
                      )}
                      {editing.id && (
                        <label className="check-field">
                          <input
                            type="checkbox"
                            checked={Boolean(form.aktif)}
                            onChange={(e) =>
                              setForm({ ...form, aktif: e.target.checked })
                            }
                          />
                          Kategori aktif
                        </label>
                      )}
                    </>
                  ) : modal.toLowerCase().includes("petugas") ? (
                    <>
                      {field("nama", "Nama lengkap", "Nama petugas")}
                      {!editing.user_id && (
                        <>
                          {field(
                            "email",
                            "Email",
                            "petugas@pondok.id",
                            "email",
                          )}
                          {field("password", "Kata sandi awal", "", "password")}
                        </>
                      )}
                      {editing.user_id && (
                        <label>
                          Kata sandi baru
                          <input
                            type="password"
                            value={String(form.reset_password || "")}
                            minLength={8}
                            autoComplete="new-password"
                            placeholder="Minimal 8 karakter"
                            onChange={(e) =>
                              setForm({
                                ...form,
                                reset_password: e.target.value,
                              })
                            }
                          />
                        </label>
                      )}
                      <label>
                        Peran
                        <select
                          value={String(form.role || "musyrifah")}
                          disabled={editing.user_id === profile.user_id}
                          onChange={(e) =>
                            setForm({ ...form, role: e.target.value })
                          }
                        >
                          <option value="musyrifah">Musyrifah</option>
                          <option value="wali">Wali Santri (akun bersama)</option>
                          <option value="koordinator">Koordinator</option>
                          <option value="admin">Admin</option>
                        </select>
                      </label>
                      {editing.user_id && (
                        <label className="check-field">
                          <input
                            type="checkbox"
                            checked={Boolean(form.aktif)}
                            disabled={editing.user_id === profile.user_id}
                            onChange={(e) =>
                              setForm({ ...form, aktif: e.target.checked })
                            }
                          />
                          Akun aktif
                        </label>
                      )}
                    </>
                  ) : modal.toLowerCase().includes("penugasan") ? (
                    <>
                      <label>
                        Musyrifah
                        <select
                          value={String(form.user_id || "")}
                          onChange={(e) =>
                            setForm({ ...form, user_id: e.target.value })
                          }
                          required
                        >
                          <option value="">Pilih petugas</option>
                          {staff
                            .filter((u) => u.role === "musyrifah" && u.aktif)
                            .map((u) => (
                              <option key={u.user_id} value={u.user_id}>
                                {u.nama}
                              </option>
                            ))}
                        </select>
                      </label>
                      <label>
                        Kamar
                        <select
                          value={String(form.kamar_id || "")}
                          onChange={(e) =>
                            setForm({ ...form, kamar_id: e.target.value })
                          }
                          required
                        >
                          <option value="">Pilih kamar</option>
                          {rooms.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.nama || r.kode}
                            </option>
                          ))}
                        </select>
                      </label>
                    </>
                  ) : (
                    <>
                      {field("kode", "Kode santri", "Contoh: 2026-001")}
                      {field("nama", "Nama lengkap", "Nama santri")}
                      {field("kelas", "Kelas", "Contoh: X IPA 1")}
                      <label>
                        Kamar
                        <select
                          value={String(form.kamar_id || "")}
                          onChange={(e) =>
                            setForm({ ...form, kamar_id: e.target.value })
                          }
                          required
                        >
                          <option value="">Pilih kamar</option>
                          {rooms.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.nama || r.kode}
                            </option>
                          ))}
                        </select>
                      </label>
                    </>
                  )}
                </div>
                <div className="modal-actions flex-wrap [&_button]:min-h-[44px]">
                  {editing.user_id && Boolean(form.reset_password) && (
                    <button
                      type="button"
                      className="button secondary"
                      disabled={busy || String(form.reset_password).length < 8}
                      onClick={() =>
                        void send(
                          `/api/staff/${editing.user_id}/password`,
                          "PATCH",
                          { password: form.reset_password },
                        )
                      }
                    >
                      Atur ulang kata sandi
                    </button>
                  )}
                  <button
                    type="button"
                    className="button secondary"
                    onClick={() => setModal("")}
                  >
                    Batal
                  </button>
                  <button className="button primary" disabled={busy}>
                    {busy ? "Menyimpan…" : "Simpan perubahan"}
                  </button>
                </div>
              </form>
            )}
          </section>
        </div>
      )}
      {quickPhotoOpen && (isAdmin || profile.role === "musyrifah") && (
        <div
          className="fixed inset-0 z-[70] flex items-start justify-center overflow-y-auto bg-ink/50 p-3 pb-24 backdrop-blur-[2px] sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-label="Input foto pakaian"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) backFromDetail();
          }}
        >
          <QuickPhotoCapture
            students={students}
            rooms={rooms}
            categories={categories}
            token={session?.access_token}
            api={api}
            defaultStudentId={selectedStudentId}
            onClose={backFromDetail}
            onSaved={async (studentId: string, openGallery?: boolean) => {
              // Tidak ditunggu: spinner simpan selesai setelah foto ter-upload, bukan setelah reload seluruh data.
              void load();
              setPhotoTick((tick) => tick + 1);
              if (openGallery && activeView.current === view) {
                if (page === "santri" && selectedStudentId === studentId) backFromDetail();
                else navigate("santri", studentId, false, true);
              }
            }}
          />
        </div>
      )}
      <GlobalQuickJump
        open={quickJumpOpen}
        students={students}
        rooms={rooms}
        categories={categories}
        navItems={nav.map((item) => ({
          key: item.id,
          label: item.label,
          group: item.group,
        }))}
        onClose={() => setQuickJumpOpen(false)}
        onSelectStudent={(santriId) => {
          setQuickInspectId(santriId);
        }}
        onSelectRoom={(kamarId) => {
          setFilterRoom(kamarId);
          navigate("santri");
        }}
        onSelectPage={(pageKey) => {
          navigate(pageKey as Page);
        }}
      />
      {quickInspectId && page !== "database" && (
        <StudentQuickInspector
          key={quickInspectId}
          santriId={quickInspectId}
          token={session?.access_token}
          canRecord={profile.role === "admin" || profile.role === "musyrifah"}
          canVerify={isAdmin || isCoordinator}
          api={api}
          onClose={() => setQuickInspectId(null)}
          onOpenFullGallery={(santriId) => {
            setQuickInspectId(null);
            navigate("santri", santriId);
          }}
          onDataChanged={load}
        />
      )}
    </>
  );
}

function roleLabel(role: Role) {
  return role === "admin"
    ? "Admin"
    : role === "koordinator"
      ? "Koordinator"
      : role === "wali" ? "Wali Santri" : "Musyrifah";
}
const mobileListClass = "m-0 grid list-none gap-3 p-3 md:hidden";
const mobileCardClass = "min-w-0 rounded-lg border border-[var(--inv-mist)] p-3 text-ink";

function Empty({
  title,
  hint,
  action,
  actionLabel,
}: {
  title: string;
  hint: string;
  action?: () => void;
  actionLabel?: string;
}) {
  return (
    <div className="empty-state [&>p]:text-subtle! [&>p]:opacity-100!">
      <div className="empty-icon">—</div>
      <strong>{title}</strong>
      <p>{hint}</p>
      {action && (
        <button className="button secondary min-h-[44px]" onClick={action}>
          {actionLabel}
        </button>
      )}
    </div>
  );
}
function EntityList({
  title,
  description,
  headers,
  rows,
  onAdd,
  addLabel,
  onEdit,
  onDelete,
  empty,
}: {
  title: string;
  description: string;
  headers: string[];
  rows: string[][];
  onAdd: () => void;
  addLabel: string;
  onEdit: (index: number) => void;
  onDelete?: (index: number) => void;
  empty: string;
}) {
  const actions = (i: number) => (
    <div className="flex flex-wrap gap-2 md:justify-end">
      <button className="text-button min-h-[44px] min-w-[44px] rounded-md max-md:bg-[var(--inv-cream)]!" onClick={() => onEdit(i)}>
        Ubah
      </button>
      {onDelete && (
        <button
          className="text-button min-h-[44px] min-w-[44px] rounded-md max-md:bg-[var(--inv-cream)]! danger-text"
          onClick={() => onDelete(i)}
        >
          Hapus
        </button>
      )}
    </div>
  );
  return (
    <section className="panel table-panel">
      <div className="panel-head flex-wrap gap-3">
        <div>
          <h2>{title}</h2>
          <p>{description}</p>
        </div>
        <button className="button primary min-h-[44px] max-md:w-full" onClick={onAdd}>
          <Plus size={16} aria-hidden="true" /> {addLabel}
        </button>
      </div>
      {!rows.length ? (
        <Empty
          title={empty}
          hint="Tambahkan data baru untuk mulai mengelola informasi ini."
          action={onAdd}
          actionLabel={addLabel}
        />
      ) : (
        <>
          <ul className={mobileListClass} aria-label={title}>
            {rows.map((row, i) => (
              <li key={i} className={mobileCardClass}>
                <dl className="mb-3 grid grid-cols-2 gap-2 text-[12px]">
                  {row.map((value, column) => (
                    <div key={column} className="min-w-0">
                      <dt className="first-letter:uppercase text-subtle">{headers[column].toLowerCase()}</dt>
                      <dd className="break-words text-sm font-semibold">{value}</dd>
                    </div>
                  ))}
                </dl>
                {actions(i)}
              </li>
            ))}
          </ul>
          <div className="hidden md:block">
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    {headers.map((h) => (
                      <th key={h}>{h}</th>
                    ))}
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, i) => (
                    <tr key={i}>
                      {row.map((v, j) => (
                        <td key={j}>
                          {j === 1 && (v === "Aktif" || v === "Nonaktif") ? (
                            <span
                              className={
                                v === "Aktif"
                                  ? "status status-terverifikasi"
                                  : "status status-perlu_perbaikan"
                              }
                            >
                              {v}
                            </span>
                          ) : (
                            v
                          )}
                        </td>
                      ))}
                      <td>{actions(i)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
const root = document.getElementById("root");
if (root) {
  initClickFeedback(document, navigator, window);
  createRoot(root).render(<App />);
}