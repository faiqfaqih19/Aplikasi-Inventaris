import { createRoot } from "react-dom/client";
import { createClient, type Session } from "@supabase/supabase-js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "./styles.css";

type Role = "admin" | "koordinator" | "musyrifah";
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
  | "santri"
  | "kamar"
  | "kategori"
  | "staff"
  | "penugasan";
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
  const [page, setPage] = useState<Page>("dashboard");
  const [rooms, setRooms] = useState<Room[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [staff, setStaff] = useState<Staff[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [filterRoom, setFilterRoom] = useState("");
  const [csv, setCsv] = useState("");
  const [importResult, setImportResult] = useState<{
    inserted: number;
    skipped: number;
    errors: { line: number; message: string }[];
  } | null>(null);
  const [modal, setModal] = useState("");
  const [editing, setEditing] = useState<Record<string, string | boolean>>({});
  const [form, setForm] = useState<Record<string, string | boolean>>({});
  const sessionRef = useRef<Session | null>(null);
  const generation = useRef(0);
  const isAdmin = profile?.role === "admin";
  const isCoordinator = profile?.role === "koordinator";

  const clearAccountData = useCallback((message = "") => {
    generation.current += 1;
    sessionRef.current = null;
    setSession(null);
    setProfile(null);
    setRooms([]);
    setStudents([]);
    setCategories([]);
    setStaff([]);
    setAssignments([]);
    setPage("dashboard");
    setQuery("");
    setFilterRoom("");
    setModal("");
    setNotice("");
    setError(message);
    setBusy(false);
  }, []);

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
        void supabase?.auth.signOut();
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
        await supabase?.auth.signOut();
        return;
      }
      setProfile(me);
      const [r, s, c] = await Promise.all([
        api<Room[]>("/api/kamar"),
        api<Student[]>("/api/santri"),
        api<Category[]>("/api/kategori"),
      ]);
      if (generation.current !== requestGeneration) return;
      setRooms(r);
      setStudents(s);
      setCategories(c);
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
  }, [api, clearAccountData]);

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
  const signOut = async () => {
    clearAccountData();
    await supabase?.auth.signOut();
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
  const roomName = (id: string) =>
    rooms.find((r) => r.id === id)?.nama ||
    rooms.find((r) => r.id === id)?.kode ||
    "Belum ditetapkan";
  const filteredStudents = useMemo(
    () =>
      students.filter(
        (s) =>
          (!filterRoom || s.kamar_id === filterRoom) &&
          [s.nama, s.kode, s.kelas, roomName(s.kamar_id)].some((v) =>
            v.toLowerCase().includes(query.toLowerCase()),
          ),
      ),
    [students, filterRoom, query, rooms],
  );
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
    dashboard: "Ringkasan",
    santri: "Data santri",
    kamar: "Data kamar",
    kategori: "Kategori pakaian",
    staff: "Akun petugas",
    penugasan: "Penugasan kamar",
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
        <section className="login-card">
          <div className="brand-mark">IP</div>
          <div className="eyebrow">PENGELOLAAN PONDOK</div>
          <h1>
            Inventaris
            <br />
            Pakaian Santri
          </h1>
          <p className="muted">Masuk dengan akun petugas untuk melanjutkan.</p>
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
        <div className="login-aside">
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
            <small>Akses sesuai peran dan penugasan.</small>
          </div>
        </div>
      </main>
    );

  const nav: { id: Page; label: string; group: string }[] = [
    { id: "dashboard", label: "Ringkasan", group: "UTAMA" },
    { id: "santri", label: "Data santri", group: "UTAMA" },
    ...(isAdmin
      ? [
          { id: "kamar" as Page, label: "Data kamar", group: "PENGELOLAAN" },
          {
            id: "kategori" as Page,
            label: "Kategori pakaian",
            group: "PENGELOLAAN",
          },
          { id: "staff" as Page, label: "Akun petugas", group: "PENGELOLAAN" },
          {
            id: "penugasan" as Page,
            label: "Penugasan kamar",
            group: "PENGELOLAAN",
          },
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

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a
          className="brand"
          href="#"
          onClick={(e) => {
            e.preventDefault();
            setPage("dashboard");
          }}
        >
          <span className="brand-mark small">IP</span>
          <span>
            <strong>Inventaris</strong>
            <small>Pakaian Santri</small>
          </span>
        </a>
        <div className="nav-scroll">
          {nav.map((item, i) => (
            <div key={item.id}>
              {(i === 0 || nav[i - 1]?.group !== item.group) && (
                <div className="nav-heading">{item.group}</div>
              )}
              <button
                className={page === item.id ? "nav-item selected" : "nav-item"}
                onClick={() => {
                  setPage(item.id);
                  setError("");
                  setNotice("");
                }}
              >
                <span className="nav-dot">{page === item.id ? "●" : "○"}</span>
                {item.label}
                {item.id === "santri" && (
                  <span className="nav-count">{students.length}</span>
                )}
              </button>
            </div>
          ))}
        </div>
        <div className="sidebar-bottom">
          <div className="user-avatar">
            {profile.nama.trim().charAt(0).toUpperCase()}
          </div>
          <div className="user-details">
            <strong>{profile.nama}</strong>
            <small>
              {profile.role === "admin"
                ? "Admin"
                : profile.role === "koordinator"
                  ? "Koordinator"
                  : "Musyrifah"}
            </small>
          </div>
          <button
            className="icon-button logout"
            title="Keluar"
            aria-label="Keluar"
            onClick={signOut}
          >
            ↗
          </button>
        </div>
      </aside>
      <main className="main-area">
        <header className="topbar">
          <div className="mobile-brand">
            <span className="brand-mark small">IP</span>
            <strong>Inventaris</strong>
          </div>
          <div className="breadcrumbs">
            Inventaris <span>/</span> <strong>{pageTitle[page]}</strong>
          </div>
          <div className="top-user">
            <span className="online-dot" /> {profile.nama}
          </div>
        </header>
        <div className="content">
          <div className="page-heading">
            <div>
              <h1>{pageTitle[page]}</h1>
              <p>
                {page === "dashboard"
                  ? "Pantau kesiapan data santri dan pengelolaan pondok."
                  : page === "santri"
                    ? "Kelola daftar santri dan status pendataan."
                    : "Kelola informasi pendukung pendataan pondok."}
              </p>
            </div>
            {page === "santri" && isAdmin && (
              <button
                className="button primary"
                aria-label="Tambah santri"
                onClick={() => startEdit({}, "Tambah santri")}
              >
                ＋ <span>Tambah santri</span>
              </button>
            )}
          </div>
          {error && !modal && (
            <div className="alert error" role="alert">
              <span>{error}</span>
              <button onClick={() => void load()}>Coba lagi</button>
            </div>
          )}
          {notice && (
            <div className="alert success" role="status">
              {notice}
            </div>
          )}
          {busy && (
            <div className="loading-line">
              <span className="spinner tiny" /> Memuat data…
            </div>
          )}
          {page === "dashboard" && (
            <>
              <div className="welcome-card">
                <div>
                  <h2>Assalamu’alaikum, {profile.nama.split(" ")[0]}.</h2>
                  <p>
                    Berikut gambaran data pondok yang dapat Anda akses saat ini.
                  </p>
                </div>
                <div className="welcome-date">
                  {new Intl.DateTimeFormat("id-ID", {
                    weekday: "long",
                    day: "numeric",
                    month: "long",
                    year: "numeric",
                  }).format(new Date())}
                </div>
              </div>
              <div className="section-title">
                <div>
                  <h2>Ikhtisar data</h2>
                  <p>Ringkasan daftar santri dan status pendataan awal.</p>
                </div>
                <button className="button subtle" onClick={() => void load()}>
                  ↻ <span>Perbarui</span>
                </button>
              </div>
              <div className="stats-grid">
                <article className="stat-card">
                  <div className="stat-label">TOTAL SANTRI</div>
                  <div className="stat-value">{students.length}</div>
                  <div className="stat-note">Santri dalam daftar</div>
                </article>
                <article className="stat-card">
                  <div className="stat-label">DATA BELUM SELESAI</div>
                  <div className="stat-value">{activeCount}</div>
                  <div className="stat-note">Perlu ditindaklanjuti</div>
                </article>
                <article className="stat-card">
                  <div className="stat-label">JUMLAH KAMAR</div>
                  <div className="stat-value">{rooms.length}</div>
                  <div className="stat-note">Kamar terdaftar</div>
                </article>
                <article className="stat-card">
                  <div className="stat-label">KATEGORI AKTIF</div>
                  <div className="stat-value">
                    {categories.filter((c) => c.aktif).length}
                  </div>
                  <div className="stat-note">Kategori pakaian</div>
                </article>
              </div>
              <div className="dashboard-grid">
                <section className="panel">
                  <div className="panel-head">
                    <div>
                      <h2>Daftar santri</h2>
                      <p>Cuplikan data santri dalam sistem</p>
                    </div>
                    <button
                      className="text-button"
                      onClick={() => setPage("santri")}
                    >
                      Lihat semua →
                    </button>
                  </div>
                  {students.length === 0 ? (
                    <Empty
                      title="Belum ada data santri"
                      hint={
                        isAdmin
                          ? "Tambahkan data atau impor daftar santri untuk memulai."
                          : "Data santri akan muncul setelah ditambahkan admin."
                      }
                      action={
                        isAdmin
                          ? () => startEdit({}, "Impor santri")
                          : undefined
                      }
                      actionLabel="Impor CSV"
                    />
                  ) : (
                    <div className="mini-list">
                      {students.slice(0, 5).map((s) => (
                        <div className="mini-row" key={s.id}>
                          <span className="student-avatar">
                            {s.nama.charAt(0)}
                          </span>
                          <span className="student-name">
                            <strong>{s.nama}</strong>
                            <small>
                              {s.kode} · Kelas {s.kelas || "—"}
                            </small>
                          </span>
                          <span className="room-chip">
                            {roomName(s.kamar_id)}
                          </span>
                          <span
                            className={`status status-${s.status_pendataan}`}
                          >
                            {statusLabel[s.status_pendataan] ||
                              s.status_pendataan}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
                <section className="panel">
                  <div className="panel-head">
                    <div>
                      <h2>Status pendataan</h2>
                      <p>Ringkasan berdasarkan status setiap santri</p>
                    </div>
                  </div>
                  <div className="status-list">
                    {Object.entries(statusLabel).map(([key, label]) => {
                      const n = students.filter(
                        (s) => s.status_pendataan === key,
                      ).length;
                      return (
                        <div className="status-summary" key={key}>
                          <span className={`status-marker marker-${key}`} />
                          <span>{label}</span>
                          <strong>{n}</strong>
                        </div>
                      );
                    })}
                  </div>
                  <div className="access-note">
                    <strong>Ruang akses Anda</strong>
                    <span>
                      {isAdmin
                        ? "Seluruh data pondok"
                        : isCoordinator
                          ? "Pemantauan seluruh pondok"
                          : "Data kamar yang ditugaskan"}
                    </span>
                  </div>
                </section>
              </div>
            </>
          )}
          {page === "santri" && (
            <>
              <div className="toolbar">
                <div className="search-box">
                  <span>⌕</span>
                  <input
                    aria-label="Cari santri"
                    placeholder="Cari nama, kode, kelas…"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </div>
                <select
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
                {isAdmin && (
                  <button
                    className="button secondary"
                    onClick={() => startEdit({}, "Impor santri")}
                  >
                    ↑ <span>Impor CSV</span>
                  </button>
                )}
              </div>
              <section className="panel table-panel">
                <div className="panel-head">
                  <div>
                    <h2>Daftar santri</h2>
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
                      isAdmin ? () => startEdit({}, "Impor santri") : undefined
                    }
                    actionLabel="Impor daftar CSV"
                  />
                ) : filteredStudents.length === 0 ? (
                  <Empty
                    title="Santri tidak ditemukan"
                    hint="Ubah kata kunci atau filter kamar, lalu coba lagi."
                  />
                ) : (
                  <div className="table-scroll">
                    <table>
                      <thead>
                        <tr>
                          <th>IDENTITAS SANTRI</th>
                          <th>KELAS</th>
                          <th>KAMAR</th>
                          <th>STATUS PENDATAAN</th>
                          {isAdmin && <th aria-label="Tindakan" />}
                        </tr>
                      </thead>
                      <tbody>
                        {filteredStudents.map((s) => (
                          <tr key={s.id}>
                            <td>
                              <div className="table-person">
                                <span className="student-avatar">
                                  {s.nama.charAt(0)}
                                </span>
                                <span>
                                  <strong>{s.nama}</strong>
                                  <small>{s.kode}</small>
                                </span>
                              </div>
                            </td>
                            <td>{s.kelas || "—"}</td>
                            <td>{roomName(s.kamar_id)}</td>
                            <td>
                              <span
                                className={`status status-${s.status_pendataan}`}
                              >
                                {statusLabel[s.status_pendataan] ||
                                  s.status_pendataan}
                              </span>
                            </td>
                            {isAdmin && (
                              <td>
                                <button
                                  className="text-button"
                                  onClick={() =>
                                    startEdit(
                                      {
                                        id: s.id,
                                        kode: s.kode,
                                        nama: s.nama,
                                        kelas: s.kelas,
                                        kamar_id: s.kamar_id,
                                      },
                                      "Ubah data santri",
                                    )
                                  }
                                >
                                  Ubah
                                </button>
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </>
          )}
          {page === "kamar" && isAdmin && (
            <EntityList
              title="Daftar kamar"
              description="Kamar tempat tinggal santri di pondok."
              headers={["KODE", "NAMA KAMAR"]}
              rows={rooms.map((r) => [r.kode, r.nama])}
              onAdd={() => startEdit({}, "Tambah kamar")}
              addLabel="Tambah kamar"
              onEdit={(i) =>
                startEdit(
                  { id: rooms[i].id, kode: rooms[i].kode, nama: rooms[i].nama },
                  "Ubah kamar",
                )
              }
              empty="Belum ada kamar yang terdaftar."
            />
          )}
          {page === "kategori" && isAdmin && (
            <EntityList
              title="Kategori pakaian"
              description="Kategori digunakan sebagai acuan pendataan pakaian."
              headers={["NAMA KATEGORI", "STATUS"]}
              rows={categories.map((c) => [
                c.nama,
                c.aktif ? "Aktif" : "Nonaktif",
              ])}
              onAdd={() => startEdit({}, "Tambah kategori")}
              addLabel="Tambah kategori"
              onEdit={(i) =>
                startEdit(
                  {
                    id: categories[i].id,
                    nama: categories[i].nama,
                    aktif: categories[i].aktif,
                  },
                  "Ubah kategori",
                )
              }
              empty="Belum ada kategori pakaian."
            />
          )}
          {page === "staff" && isAdmin && (
            <>
              <div className="toolbar right">
                <button
                  className="button primary"
                  onClick={() => startEdit({}, "Tambah akun petugas")}
                >
                  ＋ Tambah petugas
                </button>
              </div>
              <section className="panel table-panel">
                <div className="panel-head">
                  <div>
                    <h2>Daftar petugas</h2>
                    <p>Akun yang terdaftar pada sistem inventaris.</p>
                  </div>
                </div>
                {staff.length === 0 ? (
                  <Empty
                    title="Belum ada akun petugas"
                    hint="Tambahkan petugas agar dapat mengakses aplikasi."
                  />
                ) : (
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
                            <td>
                              <span
                                className={
                                  u.aktif
                                    ? "status status-terverifikasi"
                                    : "status status-perlu_perbaikan"
                                }
                              >
                                {u.aktif ? "Aktif" : "Nonaktif"}
                              </span>
                            </td>
                            <td>
                              <button
                                className="text-button"
                                onClick={() =>
                                  startEdit(
                                    {
                                      user_id: u.user_id,
                                      nama: u.nama,
                                      role: u.role,
                                      aktif: u.aktif,
                                    },
                                    "Ubah akun petugas",
                                  )
                                }
                              >
                                Ubah
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </>
          )}
          {page === "penugasan" && isAdmin && (
            <section className="panel assignment-panel">
              <div className="panel-head">
                <div>
                  <h2>Penugasan kamar</h2>
                  <p>Tentukan kamar yang dapat dikelola setiap musyrifah.</p>
                </div>
                <button
                  className="button primary"
                  onClick={() => startEdit({}, "Tambah penugasan")}
                >
                  ＋ Tambah penugasan
                </button>
              </div>
              {assignments.length === 0 ? (
                <Empty
                  title="Belum ada penugasan"
                  hint="Tambahkan penugasan agar musyrifah dapat mengakses santri di kamarnya."
                />
              ) : (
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
                          <td>
                            <button
                              className="text-button danger-text"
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
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}
        </div>
      </main>
      {modal && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setModal("");
          }}
        >
          <section
            className="modal"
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
                className="icon-button"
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
            {modal.includes("santri") && modal.includes("Impor") ? (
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
                <div className="modal-actions">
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
                  if (modal.includes("santri"))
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
                  else if (modal.includes("petugas"))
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
                  else if (modal.includes("penugasan"))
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
                  ) : modal.includes("petugas") ? (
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
                  ) : modal.includes("penugasan") ? (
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
                <div className="modal-actions">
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
    </div>
  );
}

function roleLabel(role: Role) {
  return role === "admin"
    ? "Admin"
    : role === "koordinator"
      ? "Koordinator"
      : "Musyrifah";
}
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
    <div className="empty-state">
      <div className="empty-icon">—</div>
      <strong>{title}</strong>
      <p>{hint}</p>
      {action && (
        <button className="button secondary" onClick={action}>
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
  empty,
}: {
  title: string;
  description: string;
  headers: string[];
  rows: string[][];
  onAdd: () => void;
  addLabel: string;
  onEdit: (index: number) => void;
  empty: string;
}) {
  return (
    <section className="panel table-panel">
      <div className="panel-head">
        <div>
          <h2>{title}</h2>
          <p>{description}</p>
        </div>
        <button className="button primary" onClick={onAdd}>
          ＋ {addLabel}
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
                  <td>
                    <button className="text-button" onClick={() => onEdit(i)}>
                      Ubah
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
const root = document.getElementById("root");
if (root) createRoot(root).render(<App />);
