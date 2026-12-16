import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const files = {
  "ClothingRules.css": read("./ClothingRules.css"),
  "StudentCodeScanner.css": read("./StudentCodeScanner.css"),
  "WaliScannerView.css": read("./WaliScannerView.css"),
  "WaliEntry.tsx": read("./WaliEntry.tsx"),
  "main.tsx": read("../main.tsx"),
};
const TOKENS = new Set(["cream", "blush", "rose", "sage", "mist", "lagoon"]);
// Warna lama (teal/hijau/biru tua) dan kelas Tailwind abu/zamrud yang harus hilang dari host peran.
const oldPalette = /#(?:185e50|398a72|eef7f3|f0faf6|cde3dc|dbe9e4|263c37|203b54|102a2a|061818\w*|28746e|22625d|39847c|5eead4|e4fbf7|0b1b33|050d1c\w*|f1f7ff|c9d8ee|a7f3d0|0f766e|2dd4bf|e6fff7|2b4268|fde047)\b/i;

for (const name of ["ClothingRules.css", "StudentCodeScanner.css", "WaliScannerView.css"]) {
  test(`${name}: pakai token --inv-*, tanpa warna lama`, () => {
    assert.doesNotMatch(files[name], oldPalette);
    assert.match(files[name], /var\(--inv-/);
    for (const [, token] of files[name].matchAll(/--inv-([a-z]+)/g)) assert.ok(TOKENS.has(token), `token tak dikenal: ${token}`);
  });
}

test("WaliEntry: tanpa kelas emerald/slate", () => {
  assert.doesNotMatch(files["WaliEntry.tsx"], /emerald-|slate-/);
  assert.match(files["WaliEntry.tsx"], /var\(--inv-/);
});

test("pemindai: pratinjau kamera tak diberi filter/blend; QR optik tak disentuh", () => {
  for (const name of ["StudentCodeScanner.css", "WaliScannerView.css"]) {
    assert.doesNotMatch(files[name], /video[^{]*\{[^}]*(?:filter|mix-blend-mode|opacity)\s*:/);
  }
  assert.doesNotMatch(files["WaliEntry.tsx"], /QrBadge/);
});

test("fokus terlihat dan fallback aksesibilitas tetap ada", () => {
  assert.match(files["StudentCodeScanner.css"], /:focus-visible/);
  assert.match(files["WaliScannerView.css"], /focus-visible/);
  assert.match(files["WaliScannerView.css"], /prefers-contrast: more/);
  assert.match(files["WaliScannerView.css"], /prefers-reduced-motion: reduce/);
  assert.match(files["ClothingRules.css"], /prefers-reduced-motion/);
  assert.match(files["ClothingRules.css"], /prefers-contrast: more/);
  assert.match(files["WaliScannerView.css"], /prefers-reduced-transparency: reduce/);
});

test("host login dan wali di main.tsx: tema token, label dan peran tetap", () => {
  const main = files["main.tsx"];
  const login = main.slice(main.indexOf('<main className="login-page">'), main.indexOf("if (profile.role === \"wali\") return ("));
  assert.match(login, /<section className="login-card" aria-labelledby="login-title"/);
  assert.match(login, /<h1 id="login-title">/);
  assert.match(login, /role="alert"/);
  assert.match(login, /type="password"/);
  const wali = main.slice(main.indexOf("if (profile.role === \"wali\") return ("), main.indexOf("const nav:"));
  assert.match(wali, /var\(--inv-/);
  assert.doesNotMatch(wali, /slate-|emerald-|teal-/);
  assert.match(wali, /<WaliEntry key=\{waliEntryKey\} api=\{api\} startPaused=\{waliEntryKey > 0\} onScanComplete=/);
});

const lin = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const lum = (hex) => { const [r, g, b] = [1, 3, 5].map((i) => lin(parseInt(hex.slice(i, i + 2), 16) / 255)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };

test("kontras teks pemindai/aturan >= 4.5", () => {
  const P = { cream: "#fff7e6", blush: "#f7c8d3", lagoon: "#2d3a47", sage: "#a8b58a", mist: "#a9b7c6", deep: "#202932", accent: "#77545f" };
  for (const [fg, bg] of [["lagoon", "cream"], ["cream", "lagoon"], ["cream", "deep"], ["blush", "deep"], ["sage", "deep"], ["mist", "deep"], ["lagoon", "blush"], ["lagoon", "sage"], ["accent", "cream"]]) {
    assert.ok(contrast(P[fg], P[bg]) >= 4.5, `${fg}/${bg}: ${contrast(P[fg], P[bg]).toFixed(2)}`);
  }
});
