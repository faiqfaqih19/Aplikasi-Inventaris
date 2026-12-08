#!/usr/bin/env node
import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

const worker = await readFile(new URL("../worker/phase-three.ts", import.meta.url), "utf8");
const view = await readFile(new URL("../src/components/PhaseThreeViews.tsx", import.meta.url), "utf8");

test("pencarian memilih warna_ai dan mencocokkannya", () => {
  assert.match(worker, /warna,warna_ai,motif/);
  assert.match(worker, /row\.warna, row\.warna_ai/);
});

test("kartu pencarian menampilkan warna AI sebagai fallback sama seperti galeri", () => {
  assert.match(view, /item\.warna \|\| item\.warna_ai \|\| "—"/);
});
