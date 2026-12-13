const controls = 'button, a[href], [role="button"], [role="tab"], [role="menuitem"], summary, label[for], input[type="checkbox"], input[type="radio"], select';


/** Getar singkat saat sentuhan mengenai kontrol aktif. Efek visual ada di CSS (:active). */
export function initClickFeedback(
  doc: Pick<Document, "addEventListener">,
  nav: { vibrate?: Navigator["vibrate"] },
  win: Pick<Window, "matchMedia">,
) {
  // touchstart pasif: iOS Safari baru menjalankan :active bila ada listener sentuhan.
  doc.addEventListener("touchstart", () => {}, { passive: true });
  doc.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "touch" || !nav.vibrate || win.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const hit = (e.target as Element | null)?.closest?.(controls) as (Element & { disabled?: boolean }) | null | undefined;
    if (!hit || hit.disabled || hit.getAttribute("aria-disabled") === "true") return;
    nav.vibrate(8);
  });
}
