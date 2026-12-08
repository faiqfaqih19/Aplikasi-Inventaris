import test from "node:test";
import assert from "node:assert/strict";

// Salinan kecil logika filter status dari src/main.tsx.
const byStatus = (students, filterStatus) =>
  students.filter(
    (s) => !filterStatus || s.status_pendataan === (filterStatus === "belum_difoto" ? "belum_dimulai" : filterStatus),
  );

const data = ["belum_dimulai", "diproses", "menunggu_verifikasi", "perlu_perbaikan", "terverifikasi", "belum_dimulai"].map(
  (status_pendataan, i) => ({ id: i, status_pendataan }),
);

test("belum_difoto hanya memilih belum_dimulai", () => {
  const r = byStatus(data, "belum_difoto");
  assert.deepEqual(r.map((s) => s.id), [0, 5]);
  assert.ok(r.every((s) => s.status_pendataan === "belum_dimulai"));
});

test("status lain tidak ikut & arti tetap", () => {
  assert.deepEqual(byStatus(data, "diproses").map((s) => s.id), [1]);
  assert.equal(byStatus(data, "terverifikasi").length, 1);
});

test("kosong = semua", () => {
  assert.equal(byStatus(data, "").length, data.length);
});
