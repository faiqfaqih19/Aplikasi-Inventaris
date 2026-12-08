#!/usr/bin/env node
import assert from "node:assert/strict";
import test from "node:test";

// Salinan logika hasPending dari StudentGallery.tsx.
const hasPending = (items) => items.some((item) => item.foto_pakaian?.some((f) => f.status_upload === "pending"));

test("ada foto pending -> polling aktif", () => {
  assert.equal(hasPending([{ foto_pakaian: [{ status_upload: "pending" }] }]), true);
});

test("semua ready atau failed -> polling berhenti", () => {
  assert.equal(hasPending([{ foto_pakaian: [{ status_upload: "ready" }, { status_upload: "failed" }] }]), false);
});

test("tanpa foto atau daftar kosong -> tidak polling", () => {
  assert.equal(hasPending([{ foto_pakaian: [] }, {}]), false);
  assert.equal(hasPending([]), false);
});
