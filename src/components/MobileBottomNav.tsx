import { useEffect, useState } from "react";
import {
  BadgeCheck,
  Camera,
  CircleHelp,
  Database,
  Home,
  LayoutGrid,
  LogOut,
  Search,
  Upload,
  UserRound,
  Users,
  X,
} from "lucide-react";
import type { NavKey, NavSectionDef } from "./PurityLayout";

export type MobileBottomNavProps = {
  activePage: NavKey;
  sections: NavSectionDef[];
  isAdmin: boolean;
  canRecord: boolean;
  canVerify: boolean;
  pendingVerifyCount: number;
  userName: string;
  userRoleLabel: string;
  onSelectPage: (key: NavKey) => void;
  onQuickPhoto: () => void;
  onOpenImport?: () => void;
  onOpenHelp: () => void;
  onLogout: () => void;
};

export function MobileBottomNav({
  activePage,
  sections,
  isAdmin,
  canRecord,
  canVerify,
  pendingVerifyCount,
  userName,
  userRoleLabel,
  onSelectPage,
  onQuickPhoto,
  onOpenImport,
  onOpenHelp,
  onLogout,
}: MobileBottomNavProps) {
  const [menuOpen, setMenuOpen] = useState(false);

  const adminSection = sections.find((s) => s.title === "Admin");
  const adminItems = adminSection?.items ?? [];
  const isAdminPageActive = adminItems.some((item) => item.key === activePage);

  useEffect(() => {
    if (!menuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [menuOpen]);

  const handleSelect = (key: NavKey) => {
    setMenuOpen(false);
    onSelectPage(key);
  };

  return (
    <>
      {menuOpen && (
        <div
          className="fixed inset-0 z-40 bg-[color-mix(in_srgb,var(--inv-lagoon)_55%,transparent)] backdrop-blur-[1px] xl:hidden"
          onClick={() => setMenuOpen(false)}
          aria-hidden="true"
        />
      )}

      {menuOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Menu navigasi dan akun"
          className="fixed inset-x-0 bottom-[64px] z-40 mx-auto max-w-lg rounded-t-[20px] border-t border-x border-[color:var(--inv-mist)] bg-[color:var(--inv-cream)] px-4 pt-3 pb-5 shadow-[0_-10px_30px_rgba(0,0,0,0.08)] xl:hidden"
        >
          <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[color:var(--inv-mist)]" />

          <div className="mb-4 flex items-center justify-between gap-3 rounded-card bg-[color-mix(in_srgb,var(--inv-mist)_22%,var(--inv-cream))] px-3.5 py-3">
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--inv-sage)_32%,var(--inv-cream))] text-[color:var(--inv-lagoon)]">
                <UserRound size={18} strokeWidth={2.2} />
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-bold text-ink">{userName}</p>
                <p className="truncate text-xs text-muted">{userRoleLabel}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setMenuOpen(false)}
              aria-label="Tutup menu"
              className="rounded-lg p-1.5 text-muted hover:bg-[color:var(--inv-cream)] hover:text-ink"
            >
              <X size={18} />
            </button>
          </div>

          <div className="mb-4">
            <p className="mb-2 px-1 text-[12px] font-bold uppercase tracking-wider text-muted">
              Pintasan
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => handleSelect("database")}
                className={[
                  "flex w-full items-center gap-2.5 rounded-box border px-3 py-2.5 text-left text-xs font-bold transition",
                  activePage === "database"
                    ? "border-[color:var(--inv-sage)] bg-[color-mix(in_srgb,var(--inv-sage)_32%,var(--inv-cream))] text-[color:var(--inv-lagoon)]"
                    : "border-transparent bg-[color-mix(in_srgb,var(--inv-mist)_22%,var(--inv-cream))] text-ink hover:border-[color:var(--inv-mist)]",
                ].join(" ")}
              >
                <Database size={16} strokeWidth={2.2} className="shrink-0 text-[color:var(--inv-lagoon)]" />
                <span className="truncate">Pusat Data</span>
              </button>
              <button
                type="button"
                onClick={() => handleSelect("pencarian")}
                className={[
                  "flex w-full items-center gap-2.5 rounded-box border px-3 py-2.5 text-left text-xs font-bold transition",
                  activePage === "pencarian"
                    ? "border-[color:var(--inv-sage)] bg-[color-mix(in_srgb,var(--inv-sage)_32%,var(--inv-cream))] text-[color:var(--inv-lagoon)]"
                    : "border-transparent bg-[color-mix(in_srgb,var(--inv-mist)_22%,var(--inv-cream))] text-ink hover:border-[color:var(--inv-mist)]",
                ].join(" ")}
              >
                <Search size={16} strokeWidth={2.2} className="shrink-0 text-[color:var(--inv-lagoon)]" />
                <span className="truncate">Cari Pakaian</span>
              </button>
            </div>
          </div>

          {isAdmin && adminItems.length > 0 && (
            <div className="mb-4">
              <p className="mb-2 px-1 text-[12px] font-bold uppercase tracking-wider text-muted">
                Menu Admin
              </p>
              <div className="grid grid-cols-2 gap-2">
                {adminItems.map(({ key, label, icon: Icon }) => {
                  const isActive = activePage === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => handleSelect(key)}
                      className={[
                        "flex items-center gap-2.5 rounded-box border px-3 py-2.5 text-left text-xs font-bold transition",
                        isActive
                          ? "border-[color:var(--inv-sage)] bg-[color-mix(in_srgb,var(--inv-sage)_32%,var(--inv-cream))] text-[color:var(--inv-lagoon)]"
                          : "border-transparent bg-[color-mix(in_srgb,var(--inv-mist)_22%,var(--inv-cream))] text-ink hover:border-[color:var(--inv-mist)]",
                      ].join(" ")}
                    >
                      <Icon size={16} strokeWidth={2.2} className="shrink-0" />
                      <span className="truncate">{label}</span>
                    </button>
                  );
                })}
                {onOpenImport && (
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onOpenImport();
                    }}
                    className="flex items-center gap-2.5 rounded-box border border-transparent bg-[color-mix(in_srgb,var(--inv-mist)_22%,var(--inv-cream))] px-3 py-2.5 text-left text-xs font-bold text-ink transition hover:border-[color:var(--inv-mist)]"
                  >
                    <Upload size={16} strokeWidth={2.2} className="shrink-0 text-[color:var(--inv-lagoon)]" />
                    <span className="truncate">Impor Santri CSV</span>
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2 border-t border-[color:var(--inv-mist)] pt-3">
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                onOpenHelp();
              }}
              className="flex items-center justify-center gap-2 rounded-box border border-[color:var(--inv-mist)] bg-[color:var(--inv-cream)] px-3 py-2.5 text-xs font-bold text-ink transition hover:bg-[color-mix(in_srgb,var(--inv-mist)_22%,var(--inv-cream))]"
            >
              <CircleHelp size={16} strokeWidth={2.2} className="text-[color:var(--inv-lagoon)]" />
              <span>Panduan Pengguna</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                onLogout();
              }}
              className="flex items-center justify-center gap-2 rounded-box border border-[color:var(--inv-rose)] bg-[color-mix(in_srgb,var(--inv-blush)_50%,var(--inv-cream))] px-3 py-2.5 text-xs font-bold text-[#773e48] transition hover:bg-[color:var(--inv-blush)]"
            >
              <LogOut size={16} strokeWidth={2.2} />
              <span>Keluar</span>
            </button>
          </div>
        </div>
      )}

      <nav
        aria-label="Navigasi bawah mobile"
        className="fixed bottom-0 inset-x-0 z-50 border-t border-[color:var(--inv-mist)] bg-[color:var(--inv-cream)] shadow-[0_-4px_20px_rgba(0,0,0,0.04)] xl:hidden"
      >
        <div className="mx-auto grid h-[64px] max-w-lg grid-cols-5 items-end px-1 pb-1.5">
          {/* Slot 1: Dashboard */}
          <button
            type="button"
            onClick={() => handleSelect("dashboard")}
            className={[
              "flex flex-col items-center justify-center gap-1 py-1 text-[12px] transition",
              activePage === "dashboard"
                ? "font-bold text-[color:var(--inv-lagoon)]"
                : "font-medium text-muted hover:text-ink",
            ].join(" ")}
          >
            <Home
              size={20}
              strokeWidth={activePage === "dashboard" ? 2.5 : 1.9}
              fill={activePage === "dashboard" ? "currentColor" : "none"}
              fillOpacity={activePage === "dashboard" ? 0.18 : 0}
            />
            <span>Dashboard</span>
          </button>

          {/* Slot 2: Santri */}
          <button
            type="button"
            onClick={() => handleSelect("santri")}
            className={[
              "flex flex-col items-center justify-center gap-1 py-1 text-[12px] transition",
              activePage === "santri"
                ? "font-bold text-[color:var(--inv-lagoon)]"
                : "font-medium text-muted hover:text-ink",
            ].join(" ")}
          >
            <Users
              size={20}
              strokeWidth={activePage === "santri" ? 2.5 : 1.9}
              fill={activePage === "santri" ? "currentColor" : "none"}
              fillOpacity={activePage === "santri" ? 0.18 : 0}
            />
            <span>Santri</span>
          </button>

          {/* Slot 3: Hero Circular Button -> Foto (canRecord) atau Cari (!canRecord) */}
          <div className="flex flex-col items-center justify-end">
            {canRecord ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onQuickPhoto();
                  }}
                  aria-label="Input Foto Pakaian"
                  className="-mt-6 flex h-14 w-14 items-center justify-center rounded-full bg-gradient-to-br from-[var(--inv-lagoon)] to-[color-mix(in_srgb,var(--inv-lagoon)_78%,var(--inv-mist))] text-[color:var(--inv-lagoon)] shadow-md ring-[6px] ring-[color:var(--inv-blush)] transition-transform active:scale-95"
                >
                  <Camera size={22} strokeWidth={2.3} />
                </button>
                <span className="mt-0.5 text-[12px] font-medium text-muted">
                  Foto
                </span>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => handleSelect("pencarian")}
                  aria-label="Cari Pakaian"
                  className={[
                    "-mt-6 flex h-14 w-14 items-center justify-center rounded-full bg-gradient-to-br from-[var(--inv-lagoon)] to-[color-mix(in_srgb,var(--inv-lagoon)_78%,var(--inv-mist))] text-[color:var(--inv-lagoon)] shadow-md ring-[6px] ring-[color:var(--inv-blush)] transition-transform active:scale-95",
                    activePage === "pencarian" ? "brightness-105" : "",
                  ].join(" ")}
                >
                  <Search size={22} strokeWidth={2.3} />
                </button>
                <span
                  className={[
                    "mt-0.5 text-[12px]",
                    activePage === "pencarian"
                      ? "font-bold text-[color:var(--inv-lagoon)]"
                      : "font-medium text-muted",
                  ].join(" ")}
                >
                  Cari
                </span>
              </>
            )}
          </div>

          {/* Slot 4: Verifikasi (admin/koordinator) atau Cari (musyrifah) */}
          {canVerify ? (
            <button
              type="button"
              onClick={() => handleSelect("verifikasi")}
              className={[
                "relative flex flex-col items-center justify-center gap-1 py-1 text-[12px] transition",
                activePage === "verifikasi"
                  ? "font-bold text-[color:var(--inv-lagoon)]"
                  : "font-medium text-muted hover:text-ink",
              ].join(" ")}
            >
              <span className="relative">
                <BadgeCheck
                  size={20}
                  strokeWidth={activePage === "verifikasi" ? 2.5 : 1.9}
                  fill={activePage === "verifikasi" ? "currentColor" : "none"}
                  fillOpacity={activePage === "verifikasi" ? 0.18 : 0}
                />
                {pendingVerifyCount > 0 && (
                  <span
                    aria-label={`${pendingVerifyCount} menunggu verifikasi`}
                    className="absolute -top-1 -right-2 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[color:var(--inv-blush)] border border-[color:var(--inv-rose)] px-1 text-[12px] font-bold text-[color:var(--inv-lagoon)] ring-2 ring-[color:var(--inv-cream)]"
                  >
                    {pendingVerifyCount > 99 ? "99+" : pendingVerifyCount}
                  </span>
                )}
              </span>
              <span>Verifikasi</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => handleSelect("pencarian")}
              className={[
                "flex flex-col items-center justify-center gap-1 py-1 text-[12px] transition",
                activePage === "pencarian"
                  ? "font-bold text-[color:var(--inv-lagoon)]"
                  : "font-medium text-muted hover:text-ink",
              ].join(" ")}
            >
              <Search
                size={20}
                strokeWidth={activePage === "pencarian" ? 2.5 : 1.9}
              />
              <span>Cari</span>
            </button>
          )}

          {/* Slot 5: Menu (Bottom Sheet) */}
          <button
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            aria-expanded={menuOpen}
            className={[
              "flex flex-col items-center justify-center gap-1 py-1 text-[12px] transition",
              menuOpen || isAdminPageActive
                ? "font-bold text-[color:var(--inv-lagoon)]"
                : "font-medium text-muted hover:text-ink",
            ].join(" ")}
          >
            <LayoutGrid
              size={20}
              strokeWidth={menuOpen || isAdminPageActive ? 2.5 : 1.9}
              fill={menuOpen || isAdminPageActive ? "currentColor" : "none"}
              fillOpacity={menuOpen || isAdminPageActive ? 0.18 : 0}
            />
            <span>Menu</span>
          </button>
        </div>
      </nav>
    </>
  );
}
