import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
const tsx = readFileSync(new URL("../src/components/QrBadge.tsx", import.meta.url), "utf8");

test("styles.css punya @media print", () => {
  assert.match(css, /@media print\s*\{/);
});

test("styles.css punya @page A4", () => {
  assert.match(css, /@page\s*\{[^}]*size:\s*A4 portrait/);
});

test("styles.css punya selector .qr-print-card", () => {
  assert.match(css, /\.qr-print-card\s*[,{]/);
});

test("QrBadge.tsx punya class qr-print-card", () => {
  assert.match(tsx, /className="[^"]*\bqr-print-card\b[^"]*"/);
});
