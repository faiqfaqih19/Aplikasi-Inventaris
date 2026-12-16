import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const src = (name) => readFileSync(new URL(`./${name}.tsx`, import.meta.url), "utf8");
const TOKENS = new Set(["cream", "blush", "rose", "sage", "mist", "lagoon"]);
const HEX = { cream: "#fff7e6", blush: "#f7c8d3", lagoon: "#2d3a47", sage: "#a8b58a", mist: "#a9b7c6", rose: "#b46a72" };

const surfaces = {
  MobileBottomNav: /bg-white|bg-black|teal-|#e6fffa|bg-page|border-line|red-\d/,
  GlobalQuickJump: /slate-|teal-|bg-white\b/,
  StudentQuickInspector: /slate-|bg-white\b/,
  QuickPhotoCapture: /#e2e8f0|#2d3748|#4fd1c5|#38b2ac|#e6fffa|#718096|#f8f9fa|#cbd5e0|#319795|#a0aec0|teal-700/,
  ClothingMatchPanel: /#e2e8f0|#2d3748|#4fd1c5|#38b2ac|#e6fffa|#718096|#f8f9fa|#cbd5e0|#319795/,
  DatabaseSmartTable: /bg-page|border-line|teal-[34]00|text-white/,
  DatabaseMatrixView: /bg-page|border-line|teal-[34]00|text-white|bg-white\b/,
  DatabaseHealthAndSchema: /bg-page|border-line|teal-[34]00/,
  SyncMonitorView: /bg-page|border-line|teal-[34]00|bg-white\b|text-white/,
};

for (const [name, forbidden] of Object.entries(surfaces)) {
  test(`${name}: pakai token krem/sage/mist/lagoon, bukan warna lama`, () => {
    const text = src(name);
    assert.doesNotMatch(text, forbidden);
    assert.match(text, /var\(--inv-/);
    for (const [, token] of text.matchAll(/--inv-([a-z]+)/g)) assert.ok(TOKENS.has(token), `token tak dikenal: ${token}`);
  });
}

test("PurityLayout: header sticky tema krem/mist, sidebar desktop tak berubah", () => {
  const text = src("PurityLayout");
  const header = text.slice(text.indexOf("<main"), text.indexOf("</header>"));
  assert.doesNotMatch(header, /bg-white|border-white|teal-|bg-red-500|border-line|bg-page/);
  assert.match(header, /var\(--inv-cream\)/);
  assert.match(header, /var\(--inv-mist\)/);
  assert.match(text, /inventaris-rail fixed inset-y-3 left-2 hidden w-\[252px\]/);
});

test("MobileBottomNav: aksen blush/rose dan lagoon ada", () => {
  const text = src("MobileBottomNav");
  for (const token of ["cream", "blush", "rose", "lagoon", "mist"]) assert.match(text, new RegExp(`--inv-${token}`));
});

test("warna semantik, QR dan foto tidak berubah", () => {
  const sync = src("SyncMonitorView");
  for (const tone of ["amber-50", "sky-50", "emerald-50", "red-50"]) assert.match(sync, new RegExp(tone));
  const health = src("DatabaseHealthAndSchema");
  assert.match(health, /border-red-200 bg-red-50 text-red-700/);
  assert.match(health, /border-amber-200 bg-amber-50 text-amber-800/);
  assert.match(src("StudentQuickInspector"), /<QrBadge /);
  assert.match(src("StudentQuickInspector"), /<img src=\{url\}/);
  assert.match(src("DatabaseMatrixView"), /border-dashed border-rose-300 bg-rose-50 text-rose-800/);
});

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };

test("kontras teks inti >= 4.5", () => {
  for (const [fg, bg] of [[HEX.lagoon, HEX.cream], [HEX.cream, HEX.lagoon], [HEX.lagoon, HEX.blush], [HEX.lagoon, HEX.sage], ["#465565", HEX.cream], ["#465565", HEX.blush]]) {
    assert.ok(contrast(fg, bg) >= 4.5, `${fg} di ${bg}: ${contrast(fg, bg).toFixed(2)}`);
  }
});
