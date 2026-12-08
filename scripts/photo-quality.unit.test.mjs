#!/usr/bin/env node
import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "vite";

const vite = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, appType: "custom" });
test.after(() => vite.close());
const { checkPhotoQuality } = await vite.ssrLoadModule("/src/lib/photo-quality.ts");

const W = 40, H = 40;
const solid = (v) => {
  const a = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < a.length; i += 4) { a[i] = a[i + 1] = a[i + 2] = v; a[i + 3] = 255; }
  return a;
};
const checker = (lo, hi) => {
  const a = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const v = (x + y) % 2 ? hi : lo, i = (y * W + x) * 4;
    a[i] = a[i + 1] = a[i + 2] = v; a[i + 3] = 255;
  }
  return a;
};

test("foto gelap memberi peringatan gelap", () => {
  assert.ok(checkPhotoQuality(solid(10), W, H).includes("gelap"));
});

test("foto terang seragam tidak gelap", () => {
  assert.ok(!checkPhotoQuality(solid(200), W, H).includes("gelap"));
});

test("foto seragam tanpa tepi dianggap buram", () => {
  assert.ok(checkPhotoQuality(solid(180), W, H).includes("buram"));
});

test("pola tajam tidak buram", () => {
  assert.ok(!checkPhotoQuality(checker(0, 255), W, H).includes("buram"));
});
