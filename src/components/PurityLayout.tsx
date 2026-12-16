import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  BadgeCheck,
  Bell,
  Building2,
  CircleHelp,
  CloudCog,
  Database,
  Home,
  Link2,
  LogOut,
  RefreshCw,
  ScrollText,
  Search,
  Shirt,
  Tag,
  Upload,
  UserCog,
  UserRound,
  Users,
  WifiOff,
  type LucideIcon,
} from "lucide-react";
import { MobileBottomNav } from "./MobileBottomNav";

// dvh tracks browser chrome; visualViewport also tracks keyboards that overlay layout.
export function usePanelViewport() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const panel = ref.current;
    const viewport = window.visualViewport;
    if (!panel || !viewport) return;
    const update = () => {
      if (viewport.scale !== 1 || viewport.height >= window.innerHeight) {
        panel.style.removeProperty("--panel-height");
        panel.style.removeProperty("--panel-top");
        return;
      }
      panel.style.setProperty("--panel-height", `${viewport.height}px`);
      panel.style.setProperty("--panel-top", `${viewport.offsetTop}px`);
    };
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
    };
  }, []);
  return ref;
}

export type NavKey =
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

export type NavItemDef = {
  key: NavKey;
  label: string;
  icon: LucideIcon;
  badge?: number;
};

export type NavSectionDef = {
  title?: string;
  items: NavItemDef[];
};

export function Brand() {
  return (
    <div className="flex items-center justify-center gap-2 py-3 text-[13px] font-bold uppercase tracking-wide text-ink">
      <span className="icon-box h-7 w-7 rounded-lg">
        <Shirt size={16} strokeWidth={2.4} />
      </span>
      Inventaris Santri
    </div>
  );
}

function HelpCard({ onOpenHelp }: { onOpenHelp: () => void }) {
  return (
    <div className="rail-help relative mt-6 overflow-hidden rounded-card p-4">
      <svg
        className="pointer-events-none absolute inset-0 h-full w-full opacity-25"
        aria-hidden
      >
        <circle
          cx="85%"
          cy="15%"
          r="60"
          fill="none"
          stroke="white"
          strokeWidth="1.5"
        />
        <circle
          cx="85%"
          cy="15%"
          r="90"
          fill="none"
          stroke="white"
          strokeWidth="1.5"
        />
        <circle
          cx="10%"
          cy="110%"
          r="70"
          fill="none"
          stroke="white"
          strokeWidth="1.5"
        />
      </svg>
      <span className="relative mb-4 flex h-9 w-9 items-center justify-center rounded-box bg-white text-teal-300">
        <CircleHelp size={20} strokeWidth={2.4} />
      </span>
      <p className="relative text-sm font-bold">Butuh Bantuan?</p>
      <p className="relative mb-3 text-xs">Hubungi admin pondok</p>
      <button
        type="button"
        onClick={onOpenHelp}
        className="relative w-full rounded-box bg-white py-2.5 text-[12px] font-bold uppercase text-ink hover:bg-white/90"
      >
        Panduan Pengguna
      </button>
    </div>
  );
}

function SidebarContent({
  sections,
  activePage,
  onSelectPage,
  onOpenImport,
  isAdmin,
  onOpenHelp,
}: {
  sections: NavSectionDef[];
  activePage: NavKey;
  onSelectPage: (key: NavKey) => void;
  onOpenImport?: () => void;
  isAdmin: boolean;
  onOpenHelp: () => void;
}) {
  return (
    <div className="flex h-full flex-col">
      <div>
        <Brand />
        <div className="mt-2 mb-5 h-px bg-gradient-to-r from-transparent via-line to-transparent" />
      </div>

      <nav className="flex-1 space-y-1 overflow-y-auto">
        {sections.map((section, idx) => (
          <div key={idx}>
            {section.title && (
              <p className="mt-5 mb-3 ps-4 text-xs font-bold uppercase text-ink">
                {section.title}
              </p>
            )}
            {section.items.map(({ key, label, icon: Icon, badge }) => {
              const isActive = activePage === key;
              return (
                <button
                  key={key}
                  aria-current={isActive ? "page" : undefined}
                  type="button"
                  onClick={() => {
                    onSelectPage(key);
                  }}
                  className={[
                    "group mb-1.5 flex w-full items-center justify-between gap-3 rounded-card px-4 py-3 text-left text-sm font-bold transition",
                    isActive
                      ? "bg-white text-ink shadow-card"
                      : "text-muted hover:text-ink",
                  ].join(" ")}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <span
                      className={[
                        "flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-box transition",
                        isActive
                          ? "bg-teal-300 text-white"
                          : "bg-white text-teal-300 shadow-card",
                      ].join(" ")}
                    >
                      <Icon size={15} strokeWidth={2.4} />
                    </span>
                    <span className="truncate">{label}</span>
                  </span>
                  {typeof badge === "number" && badge > 0 && (
                    <span className="rounded-full bg-teal-300/15 px-2 py-0.5 text-[12px] font-bold text-teal-400">
                      {badge}
                    </span>
                  )}
                </button>
              );
            })}
            {section.title === "Admin" && isAdmin && onOpenImport && (
              <button
                type="button"
                onClick={() => {
                  onOpenImport();
                }}
                className="group mb-1.5 flex w-full items-center gap-3 rounded-card px-4 py-3 text-left text-sm font-bold text-muted transition hover:text-ink"
              >
                <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-box bg-white text-teal-300 shadow-card transition">
                  <Upload size={15} strokeWidth={2.4} />
                </span>
                <span>Impor Santri (CSV)</span>
              </button>
            )}
          </div>
        ))}
      </nav>

      <HelpCard
        onOpenHelp={() => {
          onOpenHelp();
        }}
      />
    </div>
  );
}

export function buildNavSections({
  isAdmin,
  pendingVerifyCount,
}: {
  isAdmin: boolean;
  isCoordinator?: boolean;
  pendingVerifyCount: number;
}): NavSectionDef[] {
  const mainItems: NavItemDef[] = [
    { key: "dashboard", label: "Dashboard", icon: Home },
    { key: "database", label: "Pusat Data", icon: Database },
    { key: "santri", label: "Daftar Santri", icon: Users },
    { key: "pencarian", label: "Cari Pakaian", icon: Shirt },
  ];

  mainItems.push({ key: "verifikasi", label: "Verifikasi", icon: BadgeCheck, badge: pendingVerifyCount });

  const sections: NavSectionDef[] = [{ items: mainItems }];

  if (isAdmin) {
    sections.push({
      title: "Admin",
      items: [
        { key: "kamar", label: "Daftar Kamar", icon: Building2 },
        { key: "kategori", label: "Kategori Pakaian", icon: Tag },
        { key: "staff", label: "Akun Petugas", icon: UserCog },
        { key: "penugasan", label: "Penugasan Kamar", icon: Link2 },
        { key: "audit", label: "Log Audit", icon: ScrollText },
        { key: "sinkron", label: "Monitor Sinkron", icon: CloudCog },
      ],
    });
  }

  return sections;
}

export function PurityLayout({
  title,
  userName,
  userRoleLabel,
  activePage,
  sections,
  isAdmin,
  canRecord,
  searchQuery,
  hasAttention,
  busy,
  onSearchChange,
  onSearchSubmit,
  onSelectPage,
  onQuickPhoto,
  onOpenQuickJump,
  onOpenImport,
  onOpenHelp,
  onRefresh,
  onOpenAttention,
  onLogout,
  children,
}: {
  title: string;
  userName: string;
  userRoleLabel: string;
  activePage: NavKey;
  sections: NavSectionDef[];
  isAdmin: boolean;
  canRecord: boolean;
  searchQuery: string;
  hasAttention: boolean;
  busy: boolean;
  onSearchChange: (value: string) => void;
  onSearchSubmit: () => void;
  onSelectPage: (key: NavKey) => void;
  onQuickPhoto: () => void;
  onOpenQuickJump?: () => void;
  onOpenImport?: () => void;
  onOpenHelp: () => void;
  onRefresh: () => void;
  onOpenAttention: () => void;
  onLogout: () => void;
  children: ReactNode;
}) {
  const [scrolled, setScrolled] = useState(false);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== "undefined" ? navigator.onLine : true,
  );

  const verifyItem = sections
    .flatMap((section) => section.items)
    .find((item) => item.key === "verifikasi");
  const canVerify = Boolean(verifyItem);
  const pendingVerifyCount = verifyItem?.badge ?? 0;

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const headerSurface = scrolled
    ? "md:border-[color:var(--inv-mist)] md:bg-[color-mix(in_srgb,var(--inv-cream)_90%,transparent)] md:shadow-[0_7px_23px_rgba(45,58,71,0.10)] md:backdrop-blur-xl md:[@media(prefers-reduced-transparency:reduce)]:bg-[color:var(--inv-cream)] md:[@media(prefers-reduced-transparency:reduce)]:backdrop-blur-none"
    : "border-transparent";
  const mobileIconButton = "grid min-h-[44px] min-w-[44px] place-items-center rounded-lg text-subtle hover:text-ink focus-visible:outline-offset-[-2px]";

  return (
    <div className="min-h-screen bg-page text-ink">
      <aside className="inventaris-rail fixed inset-y-3 left-2 hidden w-[252px] px-3 py-4 xl:block">
        <SidebarContent
          sections={sections}
          activePage={activePage}
          onSelectPage={onSelectPage}
          onOpenImport={onOpenImport}
          isAdmin={isAdmin}
          onOpenHelp={onOpenHelp}
        />
      </aside>

      <main className="px-4 pb-[calc(max(6rem,96px)+env(safe-area-inset-bottom))] max-md:pt-[env(safe-area-inset-top)] sm:px-6 xl:ms-[275px] xl:pe-8 xl:pb-8 [&_[id]]:scroll-mt-[calc(72px+env(safe-area-inset-top))] md:[&_[id]]:scroll-mt-[96px]">
        <header className={`contents md:sticky md:top-3 md:z-30 md:mb-6 md:flex md:items-center md:justify-between md:gap-3 md:rounded-card md:border md:px-4 md:py-2.5 md:transition ${headerSurface}`}>
          <div className={`sticky top-[env(safe-area-inset-top)] z-30 flex min-w-0 items-center justify-between gap-2 rounded-card border px-2 py-2 md:static md:rounded-none md:border-0 md:p-0 ${scrolled ? "max-md:border-[color:var(--inv-mist)] max-md:bg-[color:var(--inv-cream)] max-md:shadow-card" : "border-transparent max-md:bg-[color:var(--inv-cream)]"}`}>
            <div className="min-w-0">
              <p className="hidden text-[12px] text-muted md:block">
                Halaman <span className="text-ink">/ {title === "Dashboard" ? <i lang="en">{title}</i> : title}</span>
              </p>
              <h1 className="truncate text-[18px] font-bold leading-tight text-ink" aria-label={title === "Pusat Data & Matriks" ? title : undefined}>{title === "Dashboard" ? <i lang="en">{title}</i> : title === "Pusat Data & Matriks" ? "Pusat Data" : title}</h1>
            </div>
            <div className="flex shrink-0 items-center md:hidden">
              <button
                type="button"
                onClick={onRefresh}
                disabled={busy}
                aria-label="Muat ulang data"
                className={mobileIconButton}
              >
                <RefreshCw size={18} className={busy ? "animate-spin" : ""} />
              </button>
              <button
                type="button"
                onClick={onOpenAttention}
                aria-label="Notifikasi tindak lanjut"
                className={`${mobileIconButton} relative`}
              >
                <Bell size={18} />
                {hasAttention && (
                  <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-[color:var(--inv-rose)] ring-2 ring-[color:var(--inv-cream)]" />
                )}
              </button>
              <button
                type="button"
                onClick={onLogout}
                aria-label="Keluar"
                className={mobileIconButton}
              >
                <LogOut size={18} />
              </button>
            </div>
          </div>
          <div className="mb-4 flex items-center gap-2 md:mb-0 md:gap-3">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                onSearchSubmit();
              }}
              className="flex min-w-0 flex-1 items-center gap-2 rounded-card border border-[color:var(--inv-mist)] bg-[color:var(--inv-cream)] px-3 focus-within:border-[color:var(--inv-lagoon)] md:w-[200px] md:flex-none lg:w-[230px]"
            >
              <Search size={15} className="shrink-0 text-ink" />
              <input
                type="search"
                aria-label="Cari santri atau kode…"
                placeholder="Cari santri atau kode…"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                className="h-[44px] w-full min-w-0 bg-transparent text-ink placeholder:text-muted focus:outline-none [font-size:16px] md:[font-size:12px]"
              />
            </form>
            {onOpenQuickJump && (
              <button
                type="button"
                onClick={onOpenQuickJump}
                title="Loncat cepat database (⌘K / Ctrl+K)"
                aria-label="Loncat cepat database"
                className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center gap-1.5 rounded-card border border-[color:var(--inv-mist)] bg-[color:var(--inv-cream)] px-2.5 text-[12px] font-bold text-subtle transition hover:border-[color:var(--inv-lagoon)] hover:text-ink"
              >
                <Database size={18} className="text-[color:var(--inv-lagoon)]" />
                <span className="hidden lg:inline">Loncat</span>
                <kbd className="hidden rounded bg-[color-mix(in_srgb,var(--inv-mist)_22%,var(--inv-cream))] px-1.5 py-0.5 font-sans text-[12px] font-bold text-muted lg:inline">
                  ⌘K
                </kbd>
              </button>
            )}
            <div className="hidden items-center gap-1 md:flex">
              <span
                title={`${userName} (${userRoleLabel})`}
                className="flex items-center gap-1.5 rounded-lg px-2 py-2 text-xs font-bold text-subtle"
              >
                <UserRound size={15} />
                <span className="max-w-[140px] truncate">{userName}</span>
              </span>
              <button
                type="button"
                onClick={onRefresh}
                disabled={busy}
                title="Muat ulang data"
                aria-label="Muat ulang data"
                className="rounded-lg p-2 text-subtle hover:text-ink"
              >
                <RefreshCw size={16} className={busy ? "animate-spin" : ""} />
              </button>
              <button
                type="button"
                onClick={onOpenAttention}
                title="Notifikasi tindak lanjut"
                aria-label="Notifikasi tindak lanjut"
                className="relative rounded-lg p-2 text-subtle hover:text-ink"
              >
                <Bell size={16} />
                {hasAttention && (
                  <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-[color:var(--inv-rose)] ring-2 ring-[color:var(--inv-cream)]" />
                )}
              </button>
              <button
                type="button"
                onClick={onLogout}
                title="Keluar dari akun"
                aria-label="Keluar"
                className="flex items-center gap-1 rounded-lg px-2 py-2 text-xs font-bold text-subtle hover:text-[#773e48]"
              >
                <LogOut size={15} />
                Keluar
              </button>
            </div>
          </div>
        </header>

        {!isOnline && (
          <div
            role="alert"
            className="mb-4 flex items-center gap-3 rounded-card border border-amber-200 bg-amber-50 px-4 py-3 text-[12px] font-medium text-amber-900 shadow-card"
          >
            <WifiOff size={16} className="shrink-0 text-amber-700" />
            <span>
              Koneksi internet terputus. Perubahan data atau unggah foto tidak
              dapat disimpan hingga jaringan kembali tersambung.
            </span>
          </div>
        )}

        {children}

        <footer className="mt-8 flex flex-col gap-1 text-center text-[12px] text-subtle md:flex-row md:justify-between">
          <span>© 2026 Inventaris Pakaian Santri</span>
          <span className="hidden md:inline">Tampilan berbasis <i lang="en">Purity UI Dashboard</i> (Creative Tim, MIT)</span>
        </footer>
      </main>

      <MobileBottomNav
        activePage={activePage}
        sections={sections}
        isAdmin={isAdmin}
        canRecord={canRecord}
        canVerify={canVerify}
        pendingVerifyCount={pendingVerifyCount}
        userName={userName}
        userRoleLabel={userRoleLabel}
        onSelectPage={onSelectPage}
        onQuickPhoto={onQuickPhoto}
        onOpenImport={onOpenImport}
        onOpenHelp={onOpenHelp}
        onLogout={onLogout}
      />
    </div>
  );
}
