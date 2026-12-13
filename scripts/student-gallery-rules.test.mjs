import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { build } from 'vite';

// Real React and browser DOM; synthetic student data, no Worker or database.
const entry = `
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { StudentGallery } from '/src/components/StudentGallery.tsx';
import '/src/styles.css';

const root = createRoot(document.querySelector('main'));
const categories = [
  { id: 'shirt', nama: 'Kemeja Uji', aktif: true, batas_jumlah: 1 },
  { id: 'skirt', nama: 'Rok Uji', aktif: true, batas_jumlah: 1 },
  { id: 'uniform', nama: 'Seragam Sekolah', aktif: true, batas_jumlah: null },
];
const requests = [];
let quickClicks = 0;
const api = async (path, options) => {
  if (options) requests.push({ path, ...options });
  if (!path.startsWith('/api/pakaian?')) return {};
  const id = new URLSearchParams(path.split('?')[1]).get('santri_id');
  return [
    { id: 'item', santri_id: id, kategori_id: 'shirt', status: id === 'A' ? 'aktif' : 'diarsipkan', foto_pakaian: [] },
    { id: 'item-2', santri_id: id, kategori_id: 'skirt', status: id === 'B' ? 'aktif' : 'diarsipkan', foto_pakaian: [] },
  ];
};
const render = (id) => flushSync(() => root.render(createElement(StudentGallery, {
  student: { id, kode: id, nama: 'Santri ' + id, kelas: '7', kamar_id: 'kamar', status_pendataan: 'belum_dimulai' },
  roomName: 'Kamar Uji', categories, canRecord: true, canVerify: false, api,
  onBack() {}, onStudentUpdated: async () => {}, onQuickPhoto: () => quickClicks++,
})));
const dialog = () => document.querySelector('[role="dialog"]');
const button = (label, scope = document) => [...scope.querySelectorAll('button')]
  .find(el => (el.getAttribute('aria-label') ?? el.textContent.trim()).replace(/^＋\\s*/, '') === label);
const click = (label, scope) => flushSync(() => button(label, scope).click());
const check = (condition, message) => { if (!condition) throw new Error(message); };
const guide = () => {
  const box = dialog();
  check(box?.querySelector('.clothing-rules'), 'Tambah manual harus membuka panduan');
  check(!box.querySelector('form'), 'Form tidak boleh dirender sebelum Lanjut');
  check(box.scrollTop === 0, 'Panduan harus mulai dari atas');
  check(box.contains(document.activeElement), 'Fokus harus masuk ke dialog panduan');
  check(box.querySelector('.clothing-rules dt')?.textContent === 'Kemeja Uji', 'Kategori harus diteruskan');
  return box;
};
void (async () => {
try {
  render('A');
  for (let i = 0; !button('Ubah') && i < 50; i++) await new Promise(resolve => setTimeout(resolve, 20));
  click('Tambah pakaian');
  let box = guide();
  box.scrollTop = box.scrollHeight;
  check(box.scrollTop > 0, 'Panduan uji harus bisa digulir');
  click('Lanjut ke input pakaian', box);
  check(document.querySelector('dialog[open]') && !box.querySelector('form'), 'Pengingat harus menahan tambah manual');
  click('Saya mengerti', document.querySelector('dialog[open]'));
  box = dialog();
  check(!box.querySelector('.clothing-rules'), 'Lanjut harus mengganti panduan dengan form');
  check(box.textContent.includes('Santri A'), 'Form harus mempertahankan santri');
  check(box.querySelector('select') === document.activeElement, 'Fokus harus pindah ke pilihan kategori');
  check(!box.querySelector('option[value="shirt"]') && box.querySelector('option[value="skirt"]') && box.querySelector('option[value="uniform"]'),
    'Tambah manual harus menyembunyikan kategori penuh saja');
  check(document.querySelector('[aria-label="Filter kategori pakaian"] option[value="shirt"]'), 'Filter riwayat harus tetap menampilkan kategori penuh');
  check(box.scrollTop === 0, 'Form harus mulai dari atas');
  click('Tutup', box);
  click('Tambah pakaian');
  click('Lanjut ke input pakaian', guide());
  check(!document.querySelector('dialog[open]'), 'Pengingat tidak boleh diulang untuk santri sama');
  render('B');
  check(!dialog(), 'Tutup dialog lama ketika santri berganti');
  render('A');
  check(!dialog(), 'Sesi lama tidak boleh kembali ketika memilih ulang santri');
  render('B');
  for (let i = 0; !button('Ubah') && i < 50; i++) await new Promise(resolve => setTimeout(resolve, 20));
  click('Tambah pakaian');
  click('Lanjut ke input pakaian', guide());
  check(document.querySelector('dialog[open]'), 'Pengingat harus tampil untuk santri lain');
  click('Saya mengerti', document.querySelector('dialog[open]'));
  check(dialog().querySelector('option[value="shirt"]') && !dialog().querySelector('option[value="skirt"]'), 'Kapasitas harus mengikuti santri B');
  click('Simpan pakaian', dialog());
  check(JSON.parse(requests[0]?.body ?? 'null')?.santri_id === 'B', 'Form harus menyimpan untuk santri yang benar');
  for (let i = 0; !button('Ubah') && i < 50; i++) await new Promise(resolve => setTimeout(resolve, 20));
  click('Ubah');
  check(dialog()?.querySelector('form') && !dialog().querySelector('.clothing-rules'), 'Ubah harus langsung membuka form');
  check(dialog().querySelector('select')?.value === 'skirt' && dialog().querySelector('option[value="skirt"]'), 'Ubah harus menyimpan opsi kategori penuh');
  click('Tutup', dialog());
  click('Input Foto Pakaian');
  check(quickClicks === 1 && !dialog(), 'Foto cepat tetap membuka jalurnya sendiri');
  document.title = 'PASS';
} catch (error) {
  document.title = error.message;
}
})();
`;

test('gerbang Tambah manual hanya berlaku untuk satu sesi dan satu santri', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'gallery-rules-'));
  try {
    const virtualEntry = join(process.cwd(), 'gallery-test-entry.mjs');
    const result = await build({
      configFile: false,
      logLevel: 'error',
      define: { 'process.env.NODE_ENV': '"production"' },
      oxc: { jsx: { runtime: 'automatic' } },
      plugins: [{ name: 'test-entry', resolveId: id => id === virtualEntry ? id : null, load: id => id === virtualEntry ? entry : null }],
      build: { write: false, lib: { entry: virtualEntry, name: 'GalleryTest', formats: ['iife'], fileName: 'gallery', cssFileName: 'gallery' } },
    });
    const { output } = Array.isArray(result) ? result[0] : result;
    await Promise.all(output.map(file => writeFile(join(scratch, file.fileName), file.type === 'asset' ? file.source : file.code)));
    const page = join(scratch, 'index.html');
    await writeFile(page, `<!doctype html><meta charset="utf-8"><title>Test pending</title><link rel="stylesheet" href="gallery.css"><main></main><script>window.addEventListener('error', event => { document.title = event.message; });</script><script src="${output.find(file => file.type === 'chunk').fileName}"></script>`);
    const chrome = process.env.CHROME_BIN ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
    const { stdout } = await promisify(execFile)(chrome, ['--headless', '--dump-dom', '--no-first-run', '--disable-background-networking', '--window-size=640,500', '--virtual-time-budget=3000', '--user-data-dir=' + join(scratch, 'profile'), pathToFileURL(page).href], { timeout: 15_000 });
    assert.equal(stdout.match(/<title>(.*?)<\/title>/)?.[1], 'PASS');
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});
