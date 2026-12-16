import { useCallback, useEffect, useRef, useState } from "react";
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
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const closeMenu = useCallback(() => {
    setMenuOpen(false);
    menuButtonRef.current?.focus({ preventScroll: true });
  }, []);

  const adminSection = sections.find((s) => s.title === "Admin");
  const adminItems = adminSection?.items ?? [];
  const isMenuPageActive = activePage === "database"
    || (canRecord && canVerify && activePage === "pencarian")
    || adminItems.some((item) => item.key === activePage);
  const isSearchActive = !canRecord && activePage === "pencarian";
  const tabClass = (active: boolean) => [
    "mx-px flex min-h-[44px] min-w-0 flex-col items-center justify-end gap-1 rounded-box pb-1 text-[12px] leading-4 transition focus-visible:outline-offset-[-2px]",
    active ? "bg-[color-mix(in_srgb,var(--inv-blush)_50%,var(--inv-cream))] font-bold text-[color:var(--inv-lagoon)]" : "font-medium text-subtle hover:text-ink",
  ].join(" ");
  const menuItemClass = "flex min-h-[44px] items-center gap-2.5 rounded-box border px-3 py-2 text-left text-[12px] font-bold transition";

  useEffect(() => {
    if (!menuOpen) return;
    closeButtonRef.current?.focus({ preventScroll: true });
    // Latar dikunci selama laci terbuka agar Tab dan pembaca layar tidak keluar dari laci.
    const background = [document.querySelector("main"), navRef.current].filter((el): el is HTMLElement => !!el);
    background.forEach((el) => el.setAttribute("inert", ""));
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) { closeMenu(); return; }
      if (e.key !== "Tab" || e.defaultPrevented) return;
      const focusable = Array.from(drawerRef.current?.querySelectorAll<HTMLElement>("button:not([disabled])") ?? []);
      const first = focusable[0], last = focusable[focusable.length - 1];
      if (!first || !last) return;
      const active = document.activeElement;
      const inside = !!drawerRef.current?.contains(active);
      if (e.shiftKey && (active === first || !inside)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (active === last || !inside)) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      background.forEach((el) => el.removeAttribute("inert"));
      menuButtonRef.current?.focus({ preventScroll: true });
    };
  }, [menuOpen, closeMenu]);

  const handleSelect = (key: NavKey) => {
    if (menuOpen) closeMenu();
    onSelectPage(key);
  };

  return (
    <>
      {menuOpen && (
        <div
          className="fixed inset-0 z-40 bg-[color-mix(in_srgb,var(--inv-lagoon)_55%,transparent)] backdrop-blur-[1px] xl:hidden"
          onClick={closeMenu}
          aria-hidden="true"
        />
      )}

      {menuOpen && (
        <div
          ref={drawerRef}
          role="dialog"
          aria-modal="true"
          aria-label="Menu navigasi dan akun"
          className="fixed inset-x-0 bottom-[calc(64px+env(safe-area-inset-bottom))] z-40 mx-auto flex max-h-[calc(100dvh-76px-env(safe-area-inset-top)-env(safe-area-inset-bottom))] max-w-lg flex-col rounded-t-[20px] border-t border-x border-[color:var(--inv-mist)] bg-[color:var(--inv-cream)] shadow-[0_-10px_30px_rgba(0,0,0,0.08)] xl:hidden"
        >
          <div className="mx-auto mt-3 mb-3 h-1 w-10 shrink-0 rounded-full bg-[color:var(--inv-mist)]" />

          <div className="mx-4 mb-1 flex shrink-0 items-center justify-between gap-3 rounded-card bg-[color-mix(in_srgb,var(--inv-mist)_22%,var(--inv-cream))] px-3 py-2">
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--inv-sage)_32%,var(--inv-cream))] text-[color:var(--inv-lagoon)]">
                <UserRound size={18} strokeWidth={2.2} />
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-bold text-ink">{userName}</p>
                <p className="truncate text-[12px] text-subtle">{userRoleLabel}</p>
              </div>
            </div>
            <button
              ref={closeButtonRef}
              type="button"
              onClick={closeMenu}
              aria-label="Tutup menu"
              className="grid min-h-[44px] min-w-[44px] shrink-0 place-items-center rounded-lg text-subtle hover:bg-[color:var(--inv-cream)] hover:text-ink"
            >
              <X size={18} />
            </button>
          </div>

          <div className="min-h-0 overflow-y-auto overscroll-contain px-4 pt-3 pb-5">
            <div className="mb-4">
              <p className="mb-2 px-1 text-[12px] font-bold text-subtle">
                Pintasan
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => handleSelect("database")}
                  className={[
                    menuItemClass,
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
                    menuItemClass,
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
                <p className="mb-2 px-1 text-[12px] font-bold text-subtle">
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
                          menuItemClass,
                          isActive
                            ? "border-[color:var(--inv-sage)] bg-[color-mix(in_srgb,var(--inv-sage)_32%,var(--inv-cream))] text-[color:var(--inv-lagoon)]"
                            : "border-transparent bg-[color-mix(in_srgb,var(--inv-mist)_22%,var(--inv-cream))] text-ink hover:border-[color:var(--inv-mist)]",
                        ].join(" ")}
                      >
                        <Icon size={16} strokeWidth={2.2} className="shrink-0" />
                        <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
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
                      className={`${menuItemClass} border-transparent bg-[color-mix(in_srgb,var(--inv-mist)_22%,var(--inv-cream))] text-ink hover:border-[color:var(--inv-mist)]`}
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
                className="flex min-h-[44px] items-center justify-center gap-2 rounded-box border border-[color:var(--inv-mist)] bg-[color:var(--inv-cream)] px-3 py-2.5 text-[12px] font-bold text-ink transition hover:bg-[color-mix(in_srgb,var(--inv-mist)_22%,var(--inv-cream))]"
              >
                <CircleHelp size={16} strokeWidth={2.2} className="shrink-0 text-[color:var(--inv-lagoon)]" />
                <span>Panduan Pengguna</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onLogout();
                }}
                className="flex min-h-[44px] items-center justify-center gap-2 rounded-box border border-[color:var(--inv-rose)] bg-[color-mix(in_srgb,var(--inv-blush)_50%,var(--inv-cream))] px-3 py-2.5 text-[12px] font-bold text-[#773e48] transition hover:bg-[color:var(--inv-blush)]"
              >
                <LogOut size={16} strokeWidth={2.2} />
                <span>Keluar</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <nav
        ref={navRef}
        aria-label="Navigasi bawah mobile"
        className="fixed inset-x-0 bottom-0 z-50 bg-[color:var(--inv-cream)] pb-[env(safe-area-inset-bottom)] shadow-[0_-1px_0_var(--inv-mist),0_-4px_20px_rgba(0,0,0,0.06)] xl:hidden"
      >
        <div className="mx-auto grid h-[64px] max-w-lg grid-cols-5 px-1 py-1">
          <button
            type="button"
            onClick={() => handleSelect("dashboard")}
            aria-current={activePage === "dashboard" ? "page" : undefined}
            className={tabClass(activePage === "dashboard")}
          >
            <Home size={20} strokeWidth={2.1} />
            <i lang="en">Dashboard</i>
          </button>
          <button
            type="button"
            onClick={() => handleSelect("santri")}
            aria-current={activePage === "santri" ? "page" : undefined}
            className={tabClass(activePage === "santri")}
          >
            <Users size={20} strokeWidth={2.1} />
            <span>Santri</span>
          </button>
          <button
            type="button"
            onClick={canRecord ? () => {
              setMenuOpen(false);
              onQuickPhoto();
            } : () => handleSelect("pencarian")}
            aria-label={canRecord ? "Input Foto Pakaian" : "Cari Pakaian"}
            aria-current={isSearchActive ? "page" : undefined}
            className={tabClass(isSearchActive)}
          >
            <span className="grid h-8 w-11 place-items-center rounded-full bg-[color:var(--inv-lagoon)] text-[color:var(--inv-cream)] ring-2 ring-[color:var(--inv-blush)]">
              {canRecord ? <Camera size={20} strokeWidth={2.3} /> : <Search size={20} strokeWidth={2.3} />}
            </span>
            <span>{canRecord ? "Foto" : "Cari"}</span>
          </button>
          {canVerify ? (
            <button
              type="button"
              onClick={() => handleSelect("verifikasi")}
              aria-current={activePage === "verifikasi" ? "page" : undefined}
              className={tabClass(activePage === "verifikasi")}
            >
              <span className="relative">
                <BadgeCheck size={20} strokeWidth={2.1} />
                {pendingVerifyCount > 0 && (
                  <span
                    aria-label={`${pendingVerifyCount} menunggu verifikasi`}
                    className="absolute -top-2 left-full flex h-[16px] min-w-[16px] items-center justify-center rounded-full border border-[color:var(--inv-rose)] bg-[color:var(--inv-blush)] px-0.5 text-[12px] font-bold text-[color:var(--inv-lagoon)]"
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
              aria-current={canRecord && activePage === "pencarian" ? "page" : undefined}
              className={tabClass(canRecord && activePage === "pencarian")}
            >
              <Search size={20} strokeWidth={2.1} />
              <span>Cari</span>
            </button>
          )}
          <button
            ref={menuButtonRef}
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            aria-expanded={menuOpen}
            aria-haspopup="dialog"
            aria-current={isMenuPageActive ? "page" : undefined}
            className={tabClass(menuOpen || isMenuPageActive)}
          >
            <LayoutGrid size={20} strokeWidth={2.1} />
            <span>Menu</span>
          </button>
        </div>
      </nav>
    </>
  );
}
