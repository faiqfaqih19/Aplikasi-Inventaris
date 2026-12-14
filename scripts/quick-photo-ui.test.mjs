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
    { id: 'test', kode: 'AB123', nama: 'Santri Uji', kelas: '7', kamar_id: 'room' },
    { id: 'other', kode: 'CD456', nama: 'Santri Kedua', kelas: '7', kamar_id: 'room' },
    { id: 'outside', kode: '789', nama: 'Uji Seberang', kelas: '7', kamar_id: 'outside-room' },
  ],
  rooms: [
    { id: 'room', kode: 'R1', nama: 'Kamar Uji' },
    { id: 'outside-room', kode: 'R2', nama: 'Kamar Lain' },
  ],
  categories: [
    { id: 'shirt', nama: 'Kemeja', aktif: true, batas_jumlah: 9 },
    { id: 'skirt', nama: 'Rok', aktif: true, batas_jumlah: 4 },
    { id: 'socks', nama: 'Kaos Kaki', aktif: true, batas_jumlah: null },
    { id: 'shoes', nama: 'Sepatu', aktif: true, batas_jumlah: 1 },
    { id: 'uniform', nama: 'Seragam Sekolah', aktif: true, batas_jumlah: null },
    { id: 'inactive', nama: 'Kategori Nonaktif', aktif: false, batas_jumlah: 2 },
  ],
};

test('input foto merender pemilih santri dan bagian pertama panduan sejak awal', async () => {
  const vite = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, appType: 'custom' });
  try {
    const { QuickPhotoCapture } = await vite.ssrLoadModule('/src/components/QuickPhotoCapture.tsx');
    for (const defaultStudentId of [undefined, 'test']) {
      const html = renderToStaticMarkup(createElement(QuickPhotoCapture, {
        ...fixture, defaultStudentId, onClose() {}, onSaved() {},
      }));
      assert.match(html, /aria-label="Tutup form input cepat"/);
      assert.match(html, /<select\b[^>]*aria-label="Filter kamar santri"[^>]*>[\s\S]*?<input\b[^>]*aria-label="Kode santri"[^>]*>[\s\S]*?<input\b(?=[^>]*aria-label="Pilih santri")(?=[^>]*\slist="[^"]+")[^>]*>/,
        'Urutan identitas harus kamar, kode, lalu nama dengan datalist');
      assert.match(html, /<button\b[^>]*aria-label="Pindai kode santri"[^>]*>/);
      assert.ok(html.includes('Bagian 1 dari 3'), 'Panduan bagian 1 tampil sejak awal');
      assert.doesNotMatch(html, /aria-label="Kategori pakaian"|type="file"|Simpan Foto|Lanjut ke input pakaian/, 'input tertutup sebelum panduan selesai');
      const next = html.match(/<button\b[^>]*>Selanjutnya<\/button>/)?.[0];
      assert.ok(next, 'Tombol Selanjutnya tampil sejak awal');
      assert.equal(/\sdisabled(?:[=>\s])/.test(next), !defaultStudentId, 'Selanjutnya hanya aktif setelah santri dipilih');
      const student = html.match(/<input\b[^>]*aria-label="Pilih santri"[^>]*>/)?.[0];
      const code = html.match(/<input\b[^>]*aria-label="Kode santri"[^>]*>/)?.[0];
      const { nama, kode } = fixture.students[0];
      assert.ok(student?.includes(`value="${defaultStudentId ? `${nama} (${kode})` : ''}"`));
      assert.ok(code?.includes(`value="${defaultStudentId ? kode : ''}"`));
    }
  } finally {
    await vite.close();
  }
});

const chrome = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium'].find((path) => path && existsSync(path));

test('Chrome: identitas kamar/kode/nama, panduan tiga bagian, Foto Lagi, draft, dan panduan galeri', {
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
          import { StudentGallery } from '/src/components/StudentGallery.tsx';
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
  const room = () => find('[aria-label="Filter kamar santri"]');
  const code = () => find('[aria-label="Kode santri"]');
  const label = (id) => {
    const { nama, kode } = fixture.students.find(s => s.id === id);
    return `${nama} (${kode})`;
  };
  const options = () => [...student().list.options];
  const assertOptions = (ids) => {
    const actual = options();
    check(actual.map(el => el.value).join('|') === ids.map(label).join('|'), 'Isi atau urutan opsi santri salah');
    ids.forEach((id, i) => {
      const { kamar_id } = fixture.students.find(s => s.id === id);
      check(actual[i].label.includes(fixture.rooms.find(r => r.id === kamar_id).nama), 'Label opsi harus memuat nama kamar');
    });
  };
  const chooseStudent = (id) => {
    const option = options().find(el => el.value === label(id));
    check(option, `Opsi santri tidak ditemukan: ${label(id)}`);
    set(student(), option.value);
  };
  const category = () => find('[aria-label="Kategori pakaian"]');
  const rules = () => [...document.querySelectorAll('h2')]
    .find(el => el.textContent.trim() === 'Panduan Sebelum Pendataan')?.closest('section');
  const next = () => button('Selanjutnya');
  const back = () => button('Kembali');
  const finish = () => button('Lanjut ke input pakaian');
  const gallery = () => find('input[type="file"]:not([capture])');
  const preview = () => find('img[alt="Pratinjau foto pakaian"]');
  const color = () => find('input[maxlength="80"]:not([aria-label="Kode santri"])');
  const details = () => find('input[maxlength="240"]');
  const limits = () => [...rules().querySelectorAll('summary')].find(el => el.textContent === 'Lihat batas per kategori');
  const steps = [
    ['Ketentuan Pakaian Santri', [
      'Menutup aurat', 'tembus pandang', 'lekuk tubuh', 'bergambar yang kurang sopan',
      'digunakan oleh laki-laki', 'jersey/kaos', 'menyerupai pakaian wanita kafir',
      'memamerkannya', 'menutup siku', 'menutup betis', 'bros atau pin',
    ]],
    ['Ketentuan Barang Berharga', [
      'barang-barang berharga/mewah', 'barang yang sederhana', 'anting-anting', 'buku novel',
    ]],
    ['Ketentuan Pakaian Santri (Lanjutan)', [
      'sopan di dalam kamar', 'sambil berjalan', 'celana panjang', 'jumlah yang ditentukan',
      'meminjam pakaian teman', 'parfum', "produk 'men'", 'pembalut sekali pakai',
      'potongan rambut laki-laki', 'menyemir rambut',
    ]],
  ];
  const assertStep = (step) => {
    const [title, points] = steps[step - 1];
    const guide = rules();
    const headings = [...(guide?.querySelectorAll('h3') ?? [])];
    check(headings.length === 1 && headings[0].textContent === title, `Hanya judul bagian ${step} yang harus tampil: ${title}`);
    check(guide.textContent.includes(`Bagian ${step} dari 3`), `Penanda bagian ${step} salah`);
    const lists = guide.querySelectorAll('ol');
    const items = [...(lists[0]?.querySelectorAll(':scope > li') ?? [])];
    check(lists.length === 1 && items.length === points.length && getComputedStyle(items[0]).listStyleType === 'decimal',
      `Bagian ${step} harus berisi ${points.length} poin bernomor`);
    points.forEach((text, index) => check(items[index].textContent.includes(text),
      `Isi bagian ${step} poin ${index + 1} harus memuat ${text}`));
    check([room(), code(), student()].every(el => Boolean(el?.getClientRects().length) === (step === 1)),
      'Kotak identitas hanya tampil di bagian 1');
    check(Boolean(next()) === (step < 3) && Boolean(finish()) === (step === 3), `Tombol maju salah di bagian ${step}`);
    check(Boolean(back()) === (step > 1), `Tombol Kembali salah di bagian ${step}`);
    check(Boolean(limits()) === (step === 3), `Batas kategori hanya tampil di bagian 3`);
    check(!category() && !find('input[type="file"], button[type="submit"]') && !color() && !details() && !button('Simpan Foto'),
      `Kontrol input pakaian tidak boleh tampil di bagian ${step}`);
  };
  const reminded = new Set();
  const acknowledge = async (expected = !reminded.has(student()?.value)) => {
    const box = find('dialog[open]');
    check(Boolean(box) === expected, 'Pengingat label nama harus tampil sekali per santri');
    if (!box) return;
    check(box.matches(':modal') && !category() && !gallery(), 'Pengingat harus menahan formulir foto');
    const bounds = box.getBoundingClientRect();
    check(bounds.width > 0 && bounds.height > 0 && bounds.left >= 0 && bounds.top >= 0 && bounds.right <= innerWidth && bounds.bottom <= innerHeight,
      'Pengingat harus terlihat di dalam viewport');
    const title = document.getElementById(box.getAttribute('aria-labelledby'));
    const description = document.getElementById(box.getAttribute('aria-describedby'));
    check(title?.textContent === 'Pengingat Label Nama' && description?.textContent ===
      'Mohon pasang label nama santri (name tag) pada setiap pakaian sebelum dicatat agar tidak tertukar.', 'Nama atau isi pengingat salah');
    const ok = box.querySelector('button');
    check(ok.textContent === 'Saya mengerti' && box.querySelectorAll('button').length === 1 && document.activeElement === ok,
      'Hanya satu tombol pengakuan harus menerima fokus');
    if (!reminded.size) {
      box.requestClose();
      check(!find('dialog[open]') && !category() && document.activeElement === finish(), 'Batal harus kembali ke panduan, bukan melewati pengingat');
      click(finish());
      check(box.open && document.activeElement === ok, 'Pengingat harus muncul lagi jika belum diakui');
    }
    reminded.add(student()?.value);
    click(ok);
    check(!find('dialog[open]'), 'Pengingat harus menutup setelah diakui');
  };
  const completeGuide = async () => {
    for (const step of [1, 2, 3]) {
      assertStep(step);
      click(step < 3 ? next() : finish());
    }
    await acknowledge();
    check(!rules() && category() && gallery(), 'Panduan selesai harus membuka formulir foto');
  };
  const calls = [];
  const counts = {
    test: [...Array.from({ length: 8 }, () => ({ kategori_id: 'shirt', status: 'aktif' })), { kategori_id: 'shoes', status: 'diarsipkan' }],
    other: Array.from({ length: 4 }, () => ({ kategori_id: 'skirt', status: 'aktif' })),
    outside: [],
  };
  let holdOutside;
  const staffApi = async (path, options) => {
    if (path.startsWith('/api/pakaian?')) {
      const id = new URL(path, location.origin).searchParams.get('santri_id');
      check(Object.hasOwn(counts, id), 'Permintaan hitung harus menyertakan santri terpilih');
      if (id === 'outside' && holdOutside) return holdOutside;
      return structuredClone(counts[id]);
    }
    if (path === '/api/clothing-match/analyze') return {
      outcome: 'choose', staging_id: 'stage', candidates: [{ id: 'existing', kategori: 'Rok', warna: 'Hitam' }],
    };
    const write = JSON.parse(options.body);
    calls.push([path, write]);
    if (path === '/api/pakaian') counts[write.santri_id].push({ kategori_id: write.kategori_id, status: 'aktif' });
    return { id: path === '/api/pakaian' ? 'mock-clothing' : 'mock-photo' };
  };
  const option = (id, select = category()) => [...(select?.options ?? [])].find(el => el.value === id);
  let closed = false;
  const root = createRoot(find('#root'));
  flushSync(() => root.render(createElement(QuickPhotoCapture, {
    ...fixture, token: 'fixture', onClose() { closed = true; }, onSaved() {},
    api: staffApi,
  })));

  const controls = [...document.querySelectorAll('select, input')];
  const identity = [room(), code(), student()];
  check(controls.length === identity.length && identity.every((el, i) => el === controls[i] && el.getClientRects().length),
    'Hanya tiga kotak identitas yang harus terlihat, berurutan: kamar, kode, nama');
  check(room().matches('select') && code().matches('input:not([list])') && code().type === 'text' && student().list?.matches('datalist'),
    'Identitas harus memakai select kamar, input teks kode, dan input nama dengan datalist');
  const scan = find('button[aria-label="Pindai kode santri"]');
  check(scan?.getClientRects().length && !scan.disabled, 'Tombol pindai kode harus terlihat dan aktif');
  check(!student().value && !code().value, 'Nama dan kode harus kosong saat Foto dibuka dari Home');
  assertStep(1);
  check(next().matches(':disabled'), 'Selanjutnya harus nonaktif sebelum santri dipilih');
  assertOptions(['test', 'other', 'outside']);
  set(student(), 'ujI');
  assertOptions(['test', 'outside']);
  check(next().matches(':disabled'), 'Nama parsial tidak boleh memilih santri');
  set(room(), 'room');
  set(student(), '');
  assertOptions(['test', 'other']);
  set(student(), 'Uji');
  assertOptions(['test']);
  set(student(), label('outside'));
  check(next().matches(':disabled'), 'Label dari kamar lain tidak boleh memilih santri');
  set(student(), '45');
  assertOptions(['other']);
  check(next().matches(':disabled'), 'Kode parsial tidak boleh memilih santri');
  click(next());
  assertStep(1);
  chooseStudent('other');
  check(code().value === fixture.students[1].kode, 'Memilih nama harus mengisi kode resmi santri');
  check(next().matches(':enabled'), 'Selanjutnya harus aktif setelah santri dipilih');
  set(student(), 'Kedu');
  assertOptions(['other']);
  check(next().matches(':disabled'), 'Mengedit label terpilih menjadi nama parsial harus membatalkan pilihan');
  chooseStudent('other');
  click(next());
  assertStep(2);
  click(next());
  assertStep(3);
  const summary = limits();
  click(summary);
  check(summary.parentElement.open, 'Rincian batas kategori harus bisa dibuka');
  const shownLimits = [...summary.parentElement.querySelectorAll('dt')]
    .map(el => [el.textContent, el.nextElementSibling?.textContent]);
  check(JSON.stringify(shownLimits) === JSON.stringify([['Kemeja', '9'], ['Rok', '4'], ['Kaos Kaki', 'Tanpa batas'], ['Sepatu', '1 pasang'], ['Seragam Sekolah', 'Menyesuaikan']]),
    `Batas kategori aktif salah: ${JSON.stringify(shownLimits)}`);
  click(back());
  assertStep(2);
  click(back());
  assertStep(1);
  check(student()?.value === label('other') && student().matches(':enabled'), 'Kembali ke bagian 1 harus memungkinkan ganti santri');
  set(code(), fixture.students[0].kode.toLowerCase());
  check(student().value === label('test') && next().matches(':enabled'),
    'Kode persis dengan huruf kecil harus memilih santri dalam kamar dan mengaktifkan Selanjutnya');
  await completeGuide();
  check(!category().value, 'Lanjut harus membuka input tanpa memilih kategori');
  await waitFor(() => option('shirt'), 'Kemeja di bawah batas harus tampil');
  check([...category().options].find(el => el.value === 'shoes')?.text === 'Sepatu (1 pasang)', 'Label sandal/sepatu di formulir');
  check([...category().options].find(el => el.value === 'uniform')?.text === 'Seragam Sekolah (Menyesuaikan)', 'Label seragam sekolah di formulir');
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
  check(!rules() && !next() && !finish() && category() && gallery() && student().value === label('test') && !preview(),
    'Foto lagi harus langsung membuka input untuk santri yang sama');

  check(!option('shirt') && option('uniform') && option('shoes'), 'Setelah simpan, sembunyikan hanya kategori penuh; arsip tidak dihitung');
  set(category(), 'shoes');
  set(color(), 'Biru');
  set(details(), 'Bordir santri A');
  selectPhoto();
  await waitFor(preview, 'Pratinjau draft belum muncul');
  chooseStudent('other');
  await completeGuide();
  check(!category().value && !color().value && !details().value && !preview(), 'Draft A ikut terbawa ke santri B');
  await waitFor(() => option('shirt'), 'Kategori penuh milik A harus muncul untuk B');
  check(!option('skirt') && option('uniform'), 'Kategori penuh B harus hilang tanpa menyembunyikan kategori tanpa batas');
  // Tahan dekode foto B hingga pilihan kembali ke A.
  const decode = window.createImageBitmap;
  let release;
  const blocked = new Promise(resolve => { release = resolve; });
  window.createImageBitmap = async (...args) => { await blocked; return decode(...args); };
  selectPhoto();
  chooseStudent('test');
  await completeGuide();
  check(!gallery().disabled, 'Kompresi foto B tidak boleh memblokir input santri A');
  const revokeUrl = URL.revokeObjectURL;
  let discarded = false;
  URL.revokeObjectURL = url => { discarded = true; revokeUrl(url); };
  release();
  await waitFor(() => discarded, 'Hasil kompresi foto B tidak dibuang');
  check(!preview(), 'Kompresi yang terlambat tidak boleh memasang foto B pada santri A');
  check(calls.length === 3, 'Lanjut atau ganti santri tidak boleh menyimpan');
  URL.revokeObjectURL = revokeUrl;
  window.createImageBitmap = decode;

  set(category(), 'skirt');
  set(color(), 'Hijau');
  set(details(), 'Draft kamar awal');
  selectPhoto();
  await waitFor(preview, 'Pratinjau sebelum pindah kamar belum muncul');
  set(room(), 'outside-room');
  assertStep(1);
  check(!student().value && next().matches(':disabled') && !preview(), 'Pindah kamar harus membatalkan pilihan dan foto yang tidak cocok');
  assertOptions(['outside']);
  chooseStudent('outside');
  await completeGuide();
  check(!category().value && !color().value && !details().value && !preview(), 'Draft kamar lama tidak boleh ikut ke kamar baru');
  check(calls.length === 3, 'Pindah kamar tidak boleh menyimpan');

  for (const [invalidCode, reason] of [
    ['ZZ999', 'tidak dikenal'],
    [fixture.students[0].kode, 'dari kamar lain'],
    [fixture.students[2].kode.slice(0, -1), 'parsial'],
  ]) {
    set(category(), 'skirt');
    set(color(), 'Hijau');
    set(details(), 'Draft sebelum kode salah');
    selectPhoto();
    await waitFor(preview, 'Pratinjau sebelum mengedit kode belum muncul');
    set(code(), invalidCode);
    assertStep(1);
    check(!student().value && next().matches(':disabled') && !preview(),
      `Kode ${reason} harus menghapus nama dan foto lama serta menonaktifkan Selanjutnya`);
    set(code(), fixture.students[2].kode);
    check(student().value === label('outside') && next().matches(':enabled'), 'Kode valid harus memulihkan pilihan santri');
    await completeGuide();
    check(!category().value && !color().value && !details().value && !preview(), `Draft tidak boleh kembali setelah kode ${reason}`);
  }
  check(calls.length === 3, 'Mengedit kode tidak boleh menyimpan');
  let staleCapacity;
  holdOutside = new Promise(resolve => { staleCapacity = resolve; });
  set(code(), 'ZZ999');
  chooseStudent('outside');
  await completeGuide();
  check(!option('shirt') && option('uniform'), 'Saat hitungan belum tersedia, kuota jangan dianggap kosong');
  set(room(), 'room');
  chooseStudent('other');
  await completeGuide();
  await waitFor(() => option('shirt'), 'Hitungan santri baru tidak boleh menunggu santri lama');
  staleCapacity(counts.test);
  await new Promise(resolve => setTimeout(resolve, 0));
  check(option('shirt') && !option('skirt'), 'Respons hitungan lama tidak boleh menimpa santri baru');
  set(code(), 'ZZ999');
  chooseStudent('other');
  assertStep(1);
  click(find('[aria-label="Tutup form input cepat"]'));
  check(closed, 'Tombol tutup harus berfungsi pada panduan');

  flushSync(() => root.render(createElement(QuickPhotoCapture, {
    ...fixture, key: 'qr', defaultStudentId: 'test', onClose() {}, onSaved() {},
  })));
  check(student().value === label('test'), 'Santri QR harus menampilkan nama dan kode lengkap');
  assertStep(1);
  check(next().matches(':enabled'), 'Santri QR yang terpilih harus bisa melanjutkan');
  set(student(), '');
  await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
  check(!student().value && !code().value, 'Pilihan yang dikosongkan tidak boleh mengembalikan nama atau kode santri QR');
  assertStep(1);
  check(next().matches(':disabled'), 'Selanjutnya harus nonaktif setelah pilihan santri dikosongkan');

  flushSync(() => root.render(createElement(StudentGallery, {
    student: { ...fixture.students[0], status_pendataan: 'belum' }, roomName: fixture.rooms[0].nama,
    categories: fixture.categories, canRecord: true, canVerify: false, token: 'fixture',
    api: async () => [], onBack() {}, onStudentUpdated() {}, onQuickPhoto() {},
  })));
  click(button('＋ Tambah pakaian'));
  const dialog = find('[role="dialog"][aria-label="Tambah pakaian"]');
  check(dialog && rules(), 'Tambah pakaian di galeri harus membuka panduan manual');
  const manualTitles = [...rules().querySelectorAll('h3')].map(el => el.textContent);
  check(manualTitles.join('|') === steps.slice(0, 2).map(([title]) => title).join('|') &&
    rules().textContent.includes('Bagian 1 dari 2') && rules().textContent.includes('Bagian 2 dari 2'),
    'Kedua bagian panduan manual harus tampil bersamaan');
  check([...rules().querySelectorAll('ol')].map(el => el.children.length).join(',') === '11,11,4' &&
    getComputedStyle(rules().querySelector('ol ol > li')).listStyleType === 'lower-alpha' && limits(),
    'Daftar bertingkat dan batas kategori galeri harus tetap tampil');
  check(!next() && !back() && !dialog.querySelector('form'), 'Panduan manual harus membuka input langsung hanya lewat Lanjut');
  click(finish());
  await acknowledge(false);
  check(!rules() && dialog.querySelector('input[type="file"]'), 'Lanjut di galeri harus membuka formulir manual');

  flushSync(() => root.render(createElement(QuickPhotoCapture, {
    ...fixture, key: 'match', defaultStudentId: 'other', token: 'fixture', api: staffApi, onClose() {}, onSaved() {},
  })));
  await completeGuide();
  await waitFor(() => option('shirt'), 'Kategori pakaian untuk pencocokan tidak dimuat');
  selectPhoto();
  await waitFor(preview, 'Pratinjau pencocokan belum muncul');
  click(button('Cocokkan Foto'));
  await waitFor(() => button('Pasang'), 'Catatan kategori penuh tetap harus cocok');
  click(button('Bukan salah satunya, buat pakaian baru'));
  const matchSelect = find('[aria-label="Kategori pakaian baru"]');
  check(matchSelect && !option('skirt', matchSelect) && option('uniform', matchSelect), 'Buat baru dari pencocokan harus menyembunyikan hanya kategori penuh');
  click(button('Kembali'));
  click(button('Pasang'));
  await waitFor(() => button('Foto Lagi (Santri Sama)'), 'Foto harus tetap bisa dipasang pada kategori penuh');
  check(calls.at(-1)?.[1].mode === 'attach' && calls.at(-1)?.[1].pakaian_id === 'existing', 'Pencocokan tidak boleh mengubah pakaian tampak penuh');
  click(button('Foto Lagi (Santri Sama)'));
  check(option('shoes') && !find('dialog[open]'), 'Menautkan foto tidak memakai kuota atau mengulang pengingat');
  selectPhoto();
  await waitFor(preview, 'Pratinjau untuk buat baru belum muncul');
  click(button('Cocokkan Foto'));
  await waitFor(() => button('Bukan salah satunya, buat pakaian baru'), 'Jalur buat baru belum muncul');
  click(button('Bukan salah satunya, buat pakaian baru'));
  set(find('[aria-label="Kategori pakaian baru"]'), 'shoes');
  click(button('Buat Pakaian Baru & Simpan Foto'));
  await waitFor(() => button('Foto Lagi (Santri Sama)'), 'Buat baru dari pencocokan gagal');
  check(calls.at(-1)?.[1].mode === 'create' && calls.at(-1)?.[1].kategori_id === 'shoes', 'Jalur pencocokan harus membuat item pilihan');
  click(button('Foto Lagi (Santri Sama)'));
  check(!option('shoes') && option('uniform') && !find('dialog[open]'), 'Buat baru dari pencocokan harus langsung memakai kuota santri');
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
