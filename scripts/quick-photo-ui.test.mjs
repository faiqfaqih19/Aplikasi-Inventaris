import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const fixture = {
  students: [
    { id: 'test', kode: '123', nama: 'Santri Uji', kelas: '7', kamar_id: 'room' },
    { id: 'other', kode: '456', nama: 'Santri Kedua', kelas: '7', kamar_id: 'room' },
  ],
  rooms: [{ id: 'room', kode: 'R1', nama: 'Kamar Uji' }],
  categories: [{ id: 'shirt', nama: 'Kemeja', aktif: true, batas_jumlah: 9 }],
};

test('input foto mulai dari pemilihan santri, atau panduan jika dibuka lewat QR', async () => {
  const vite = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, appType: 'custom' });
  try {
    const { QuickPhotoCapture } = await vite.ssrLoadModule('/src/components/QuickPhotoCapture.tsx');
    for (const defaultStudentId of [undefined, 'test']) {
      const html = renderToStaticMarkup(createElement(QuickPhotoCapture, {
        ...fixture, defaultStudentId, onClose() {}, onSaved() {},
      }));
      assert.match(html, /aria-label="Tutup form input cepat"/);
      assert.match(html, /aria-label="Pilih santri"/);
      assert.doesNotMatch(html, /aria-label="Kategori pakaian"|type="file"|Simpan Foto/, 'input tertutup sebelum Lanjut');
      if (defaultStudentId) {
        assert.match(html, /<option value="test" selected="">Santri Uji/);
        assert.match(html, /Lanjut ke input pakaian/);
        assert.match(html, /Kemeja[^<]*[\s\S]{0,100}9/);
      } else {
        assert.doesNotMatch(html, /Lanjut ke input pakaian/);
      }
    }
  } finally {
    await vite.close();
  }
});

const chrome = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium'].find((path) => path && existsSync(path));

test('browser: foto lagi melewati panduan, pergantian A–B–A mengulangnya tanpa draft', {
  skip: !chrome && 'Chrome tidak ditemukan; atur CHROME_PATH', timeout: 25_000,
}, async () => {
  const temp = await mkdtemp(join(tmpdir(), 'quick-photo-'));
  let complete;
  const result = new Promise((resolve) => { complete = resolve; });
  const vite = await createServer({
    configFile: false, cacheDir: join(temp, 'vite'),
    server: { host: '127.0.0.1', port: 0, ws: false },
    optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-dev-runtime', 'lucide-react'] },
    plugins: [{
      name: 'quick-photo-fixture',
      resolveId(id) { if (id === '/quick-photo-test.js') return id; },
      load(id) {
        if (id !== '/quick-photo-test.js') return;
        return `
          import { createElement } from 'react';
          import { flushSync } from 'react-dom';
          import { createRoot } from 'react-dom/client';
          import { QuickPhotoCapture } from '/src/components/QuickPhotoCapture.tsx';
          (${browserFlow})(${JSON.stringify(fixture)}).then(
            () => fetch('/__quick_result', { method: 'POST', body: '' }),
            error => fetch('/__quick_result', { method: 'POST', body: error.stack || String(error) }),
          );`;
      },
      configureServer(server) {
        server.middlewares.use('/__quick_photo', (_req, res) => {
          res.setHeader('Content-Type', 'text/html');
          res.end(`<!doctype html><html><div id="root"></div><script type="module">
            const report = error => fetch('/__quick_result', { method: 'POST', body: error.stack || String(error) });
            window.addEventListener('error', event => report(event.error || event.message));
            import('/quick-photo-test.js').catch(report);
          </script></html>`);
        });
        server.middlewares.use('/__quick_result', async (req, res) => {
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          res.end();
          complete(Buffer.concat(chunks).toString());
        });
        server.middlewares.use('/api/uploads/mock-photo/file', (_req, res) => { res.end(); });
      },
    }],
  });
  let browser, exited, timer;
  try {
    await vite.listen();
    browser = spawn(chrome, ['--headless', '--no-first-run', '--disable-background-networking',
      `--user-data-dir=${join(temp, 'chrome')}`, `http://127.0.0.1:${vite.httpServer.address().port}/__quick_photo`],
    { stdio: 'ignore' });
    exited = once(browser, 'close');
    const error = await Promise.race([
      result,
      exited.then(([code]) => `Chrome keluar sebelum tes selesai: ${code}`),
      new Promise((resolve) => { timer = setTimeout(() => resolve('Browser tidak menyelesaikan tes'), 15_000); }),
    ]);
    assert.equal(error, '');
  } finally {
    clearTimeout(timer);
    browser?.kill();
    await Promise.allSettled([exited, vite.close()]);
    await rm(temp, { recursive: true, force: true });
  }
});

// Executed in Chrome against Vite's real component; only persistence is mocked.
async function browserFlow(fixture) {
  const check = (condition, message) => { if (!condition) throw new Error(message); };
  const find = (selector) => document.querySelector(selector);
  const button = (text) => [...document.querySelectorAll('button')].find(el => el.textContent.trim() === text);
  const click = (el) => { check(el, 'Tombol tidak ditemukan'); flushSync(() => el.click()); };
  const set = (el, value) => flushSync(() => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value);
    el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  });
  const waitFor = async (fn, message) => {
    for (let i = 0; i < 200 && !fn(); i++) await new Promise(resolve => setTimeout(resolve, 25));
    check(fn(), message);
  };
  const student = () => find('[aria-label="Pilih santri"]');
  const category = () => find('[aria-label="Kategori pakaian"]');
  const guide = () => button('Lanjut ke input pakaian');
  const gallery = () => find('input[type="file"]:not([capture])');
  const preview = () => find('img[alt="Pratinjau foto pakaian"]');
  const color = () => find('input[maxlength="80"]');
  const details = () => find('input[maxlength="240"]');
  const calls = [];
  let closed = false;
  const root = createRoot(find('#root'));
  flushSync(() => root.render(createElement(QuickPhotoCapture, {
    ...fixture, token: 'fixture', onClose() { closed = true; }, onSaved() {},
    async api(path, options) {
      calls.push([path, JSON.parse(options.body)]);
      return { id: path === '/api/pakaian' ? 'mock-clothing' : 'mock-photo' };
    },
  })));

  check(!guide() && !category(), 'Sebelum memilih santri, hanya pemilih yang tampil');
  const assertGuide = () => check(guide() && !category() && !gallery(), 'Panduan harus tampil sebelum input');
  set(student(), 'test');
  assertGuide();
  click(guide());
  check(!guide() && !category().value && gallery(), 'Lanjut harus membuka input tanpa memilih kategori');
  check(document.activeElement === category(), 'Lanjut harus memindahkan fokus ke kategori');
  const camera = find('input[capture="environment"]');
  const optional = [...document.querySelectorAll('summary')].find(el => el.textContent === 'Detail tambahan (opsional)');
  check(camera && (camera.compareDocumentPosition(gallery()) & Node.DOCUMENT_POSITION_FOLLOWING), 'Kamera harus muncul sebelum galeri');
  check(optional && (gallery().compareDocumentPosition(optional) & Node.DOCUMENT_POSITION_FOLLOWING), 'Galeri harus muncul sebelum detail opsional');

  const canvas = document.createElement('canvas');
  const png = await new Promise(resolve => canvas.toBlob(resolve));
  const selectPhoto = () => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([png], 'uji.png', { type: 'image/png' }));
    gallery().files = transfer.files;
    gallery().dispatchEvent(new Event('change', { bubbles: true }));
  };
  set(category(), 'shirt');
  selectPhoto();
  await waitFor(preview, 'Pratinjau foto belum muncul');
  click(button('Simpan Foto'));
  await waitFor(() => button('Foto Lagi (Santri Sama)'), 'Penyimpanan mock gagal');
  check(calls.length === 3 && calls[0][1].santri_id === 'test', 'Simpan hanya mencatat pakaian dan unggahan foto untuk santri terpilih');
  click(button('Foto Lagi (Santri Sama)'));
  check(!guide() && gallery() && student().value === 'test' && !preview(), 'Foto lagi harus langsung membuka input untuk santri yang sama');

  set(category(), 'shirt');
  set(color(), 'Biru');
  set(details(), 'Bordir santri A');
  selectPhoto();
  await waitFor(preview, 'Pratinjau draft belum muncul');
  set(student(), 'other');
  assertGuide();
  click(guide());
  check(!category().value && !color().value && !details().value && !preview(), 'Draft A ikut terbawa ke santri B');
  // Tahan dekode foto B hingga pilihan kembali ke A.
  const decode = window.createImageBitmap;
  let release;
  const blocked = new Promise(resolve => { release = resolve; });
  window.createImageBitmap = async (...args) => { await blocked; return decode(...args); };
  selectPhoto();
  set(student(), 'test');
  assertGuide();
  click(guide());
  check(!gallery().disabled, 'Kompresi foto B tidak boleh memblokir input santri A');
  const revokeUrl = URL.revokeObjectURL;
  let discarded = false;
  URL.revokeObjectURL = url => { discarded = true; revokeUrl(url); };
  release();
  await waitFor(() => discarded, 'Hasil kompresi foto B tidak dibuang');
  check(!preview(), 'Kompresi yang terlambat tidak boleh memasang foto B pada santri A');
  check(calls.length === 3, 'Lanjut atau ganti santri tidak boleh menyimpan');
  set(student(), 'other');
  assertGuide();
  click(find('[aria-label="Tutup form input cepat"]'));
  check(closed, 'Tombol tutup harus berfungsi pada panduan');

  flushSync(() => root.render(createElement(QuickPhotoCapture, {
    ...fixture, key: 'qr', defaultStudentId: 'test', onClose() {}, onSaved() {},
  })));
  check(student().value === 'test', 'Santri QR harus terpilih');
  assertGuide();
  set(student(), '');
  await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
  check(student().value === '' && !guide() && !category(), 'Pilihan yang dikosongkan tidak boleh kembali ke santri QR');
}

test('gallery offers a one-tap photo entry that passes the open santri', async () => {
  const vite = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, appType: 'custom' });
  try {
    const { StudentGallery } = await vite.ssrLoadModule('/src/components/StudentGallery.tsx');
    const html = renderToStaticMarkup(createElement(StudentGallery, {
      student: { id: 'test', kode: '123', nama: 'Santri Uji', kelas: '7', kamar_id: 'room', status_pendataan: 'belum' },
      roomName: 'Kamar Uji',
      categories: [{ id: 'shirt', nama: 'Kemeja', aktif: true }],
      canRecord: true, canVerify: false, token: 'x',
      api: async () => [],
      onBack() {}, onStudentUpdated() {},
      onQuickPhoto() {},
    }));
    assert.match(html, /Input Foto Pakaian/);
  } finally { await vite.close(); }
});
