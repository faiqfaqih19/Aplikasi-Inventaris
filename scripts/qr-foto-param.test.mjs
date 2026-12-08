import test from "node:test";
import assert from "node:assert/strict";

// Salinan kecil dari logika deep link di src/main.tsx: buka form foto hanya jika foto=1.
const shouldOpenPhoto = (search) => new URLSearchParams(search).get("foto") === "1";

test("foto=1 membuka form foto", () => {
  assert.equal(shouldOpenPhoto("?santri=abc&foto=1"), true);
});

test("tanpa foto atau nilai lain tidak membuka form", () => {
  assert.equal(shouldOpenPhoto("?santri=abc"), false);
  assert.equal(shouldOpenPhoto("?santri=abc&foto=0"), false);
  assert.equal(shouldOpenPhoto(""), false);
});
