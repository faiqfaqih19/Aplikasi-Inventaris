import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import tailwindcss from '@tailwindcss/vite';
import { createServer } from 'vite';

const chrome = [process.env.CHROME_PATH, process.env.CHROME_BIN,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium'].find(path => path && existsSync(path));

test('Chrome 390px: antrean foto per kartu, name tag, arsip dan verifikasi', {
  skip: !chrome && 'Chrome tidak ditemukan; atur CHROME_PATH', timeout: 35_000,
}, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'card-photo-'));
  const profile = join(scratch, 'chrome');
  let report, vite, browser, exited, socket, timer;
  const result = new Promise(resolve => { report = resolve; });
  const entry = '/card-photo-fixture.js';
  try {
    vite = await createServer({
      configFile: false, logLevel: 'error', cacheDir: join(scratch, 'vite'),
      server: { host: '127.0.0.1', port: 0, ws: false },
      optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-dev-runtime', 'lucide-react'] },
      plugins: [tailwindcss(), {
        name: 'card-photo-fixture',
        resolveId: id => id === entry ? id : null,
        load: id => id !== entry ? null : `
          import { createElement } from 'react';
          import { flushSync } from 'react-dom';
          import { createRoot } from 'react-dom/client';
          import { StudentGallery } from '/src/components/StudentGallery.tsx';
          import { CardPhotoCapture } from '/src/components/CardPhotoCapture.tsx';
          import '/src/styles.css';
          export const flow = ${browserFlow};`,
        configureServer(server) {
          server.middlewares.use('/__card_photo', (_req, res) => {
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
              <main id="root"></main><script type="module">
                const report = body => fetch('/__card_result', { method: 'POST', body });
                import('${entry}').then(({ flow }) => flow()).then(
                  () => report('PASS'), error => report(error.stack || String(error)));
              </script>`);
          });
          server.middlewares.use('/__card_result', async (req, res) => {
            req.setEncoding('utf8');
            let body = '';
            for await (const chunk of req) body += chunk;
            res.end();
            report(body);
          });
        },
      }],
    });
    await vite.listen();
    browser = spawn(chrome, ['--headless', '--no-first-run', '--disable-background-networking',
      '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    browser.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-3000); });
    exited = once(browser, 'close');
    const run = async () => {
      let port;
      for (let i = 0; i < 150 && !port && browser.exitCode === null; i++) {
        const address = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(error => {
          if (error.code !== 'ENOENT') throw error;
          return '';
        });
        port = address.split('\n')[0];
        if (!port) await delay(100);
      }
      assert.ok(port, `Chrome tidak membuka DevTools: ${stderr}`);
      const tabs = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      socket = new WebSocket(tabs.find(tab => tab.type === 'page').webSocketDebuggerUrl);
      await once(socket, 'open');
      let id = 0;
      const cdp = (method, params) => new Promise((resolve, reject) => {
        const request = ++id;
        function receive(event) {
          const reply = JSON.parse(event.data);
          if (reply.id !== request) return;
          socket.removeEventListener('message', receive);
          if (reply.error || reply.result?.errorText) reject(new Error(JSON.stringify(reply)));
          else resolve(reply.result);
        }
        socket.addEventListener('message', receive);
        socket.send(JSON.stringify({ id: request, method, params }));
      });
      await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      await cdp('Page.navigate', { url: `http://127.0.0.1:${vite.httpServer.address().port}/__card_photo` });
      return result;
    };
    assert.equal(await Promise.race([
      run(), exited.then(([code]) => `Chrome keluar sebelum selesai: ${code}`),
      new Promise(resolve => { timer = setTimeout(() => resolve('Chrome tidak menyelesaikan alur foto'), 25_000); }),
    ]), 'PASS');
  } finally {
    clearTimeout(timer);
    socket?.close();
    browser?.kill();
    await Promise.allSettled([exited, vite?.close()]);
    await rm(scratch, { recursive: true, force: true });
  }
});

// Dijalankan di Chrome dengan React, kompresi gambar dan CSS asli; penyimpanan palsu.
async function browserFlow() {
  const check = (value, message) => { if (!value) throw new Error(message); };
  const same = (actual, expected, message) => check(JSON.stringify(actual) === JSON.stringify(expected),
    `${message}: ${JSON.stringify(actual)} (harus ${JSON.stringify(expected)})`);
  // Lanjutkan skenario independen agar satu regresi tidak menutupi regresi lain.
  const failures = [];
  const expect = (value, message) => { if (!value) failures.push(message); };
  const deferred = () => {
    let resolve;
    const promise = new Promise(done => { resolve = done; });
    return { promise, resolve };
  };
  const afterPaint = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const change = (el, value, event = 'input') => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value);
    flushSync(() => el.dispatchEvent(new Event(event, { bubbles: true })));
  };
  const find = (selector, scope = document) => scope.querySelector(selector);
  const all = (selector, scope = document) => [...scope.querySelectorAll(selector)];
  const button = (name, scope = document) => all('button', scope).find(el => el.textContent.trim() === name);
  const click = (el, label) => {
    check(el && !el.disabled, `Tombol tidak aktif/tidak ditemukan: ${label}`);
    flushSync(() => el.click());
  };
  const press = (name, scope) => click(button(name, scope), name);
  const dialog = () => find('[role="dialog"]');
  const card = name => all('article').find(el => find('.category-badge', el)?.textContent === name);
  const hasText = text => document.body.textContent.includes(text);
  const until = async (predicate, message) => {
    for (let i = 0; i < 160; i++) {
      if (predicate()) return;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    throw new Error(`${message}\n${(dialog() ?? document.body).innerText}`);
  };

  const student = { id: 'santri-42', kode: 'T-0042', nama: 'Santri Uji', kelas: '7A', kamar_id: 'room', status_pendataan: 'diproses' };
  const rows = [
    ['item-71', 'Gamis', 'Biru dongker', 'Polos'],
    ['item-26', 'Kaos', 'Hijau', 'Garis'],
    ['item-83', 'Jilbab', 'Putih', 'Bordir'],
    ['item-14', 'Rok', 'Cokelat', 'Kotak'],
  ];
  const categories = rows.map(([, nama], i) => ({ id: `kat-${i}`, nama, aktif: true }));
  const photoRecord = (id, pakaian_id, { mime_type = 'image/png', size_bytes = 100, checksum = null } = {}) => ({
    id, pakaian_id, mime_type, size_bytes, checksum, status_upload: 'ready', sync_status: 'synced',
  });
  const items = rows.map(([id, , warna, motif], i) => ({
    id, santri_id: student.id, kategori_id: categories[i].id, warna, motif, ciri_khusus: null,
    status: 'aktif', sumber: 'wali', name_tag_terpasang: false,
    foto_pakaian: i === 3 ? [photoRecord('foto-awal', id)] : [],
  }));
  const initialItems = structuredClone(items);
  const photoStatus = (item, status_upload, ageMinutes, id = `foto-${item.id}-${status_upload}`) => ({
    ...photoRecord(id, item.id), status_upload,
    created_at: new Date(Date.now() - ageMinutes * 60_000).toISOString(),
  });
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;
  const context = canvas.getContext('2d');
  context.fillStyle = '#5588bb';
  context.fillRect(0, 0, 32, 32);
  const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  check(png?.size > 0, 'PNG fixture kosong');

  const calls = [];
  const uploads = new Map();
  const submits = `/api/santri/${student.id}/submit`;
  const list = `/api/pakaian?santri_id=${student.id}`;
  const patch = id => `/api/pakaian/${id}`;
  let nextList, nextInit, nextPut;
  const api = async (path, options = {}) => {
    const method = options.method ?? 'GET';
    if (method === 'GET' && path === list) {
      calls.push([method, path]);
      const respond = nextList;
      nextList = undefined;
      return respond ? respond(structuredClone(items)) : structuredClone(items);
    }
    if (method === 'GET' && path === `/api/verifikasi?santri_id=${student.id}`) return [];
    const body = options.body && JSON.parse(options.body);
    calls.push([method, path, body]);
    if (method === 'POST' && path === '/api/uploads/init') {
      const item = items.find(item => item.id === body.pakaian_id);
      check(item?.status === 'aktif', 'Init harus memilih pakaian aktif');
      const id = `foto-${uploads.size + 1}`;
      uploads.set(id, { item, body });
      const gate = nextInit;
      nextInit = undefined;
      if (gate) {
        item.foto_pakaian.push(photoStatus(item, 'pending', 0, id));
        await gate.promise;
      }
      return { id, upload_url: `/fixture-upload/${id}` };
    }
    const complete = path.match(/^\/api\/uploads\/([^/]+)\/complete$/);
    if (method === 'POST' && complete) {
      const id = complete[1];
      const upload = uploads.get(id);
      check(upload?.blob, 'Complete harus dipanggil setelah PUT');
      same(body.checksum, upload.body.checksum, 'Checksum init dan complete beda');
      upload.item.foto_pakaian = upload.item.foto_pakaian.filter(photo => photo.id !== id);
      upload.item.foto_pakaian.push(photoRecord(id, upload.item.id, upload.body));
      return {};
    }
    if (method === 'PATCH' && path.startsWith('/api/pakaian/')) {
      const item = items.find(item => patch(item.id) === path);
      check(item, `Kartu PATCH tidak ada: ${path}`);
      if (item.id === rows[1][0] && 'name_tag_terpasang' in body) throw new Error('Simulasi PATCH gagal');
      Object.assign(item, body);
      return structuredClone(item);
    }
    if (method === 'POST' && path === submits) return {};
    throw new Error(`API tak terduga: ${method} ${path}`);
  };
  const realFetch = window.fetch.bind(window);
  window.fetch = async (path, options) => {
    if (path === '/__card_result') return realFetch(path, options);
    if (/^\/api\/foto\/[^/]+\/file$/.test(path)) return new Response(png);
    const match = path.match(/^\/fixture-upload\/([^/]+)$/);
    check(match && options.method === 'PUT', `Fetch tak terduga: ${options?.method} ${path}`);
    const upload = uploads.get(match[1]);
    check(upload && options.body instanceof Blob && options.body.size > 0, 'PUT perlu isi foto');
    same(options.body.size, upload.body.size_bytes, 'Ukuran PUT tidak cocok dengan init');
    same(options.body.type, 'image/webp', 'PUT harus mengirim WebP hasil kompresi');
    upload.blob = options.body;
    calls.push(['PUT', path]);
    const gate = nextPut;
    nextPut = undefined;
    return gate ? gate.promise : new Response(null, { status: 204 });
  };

  const root = createRoot(find('#root'));
  const render = (canRecord, key = 'utama') => flushSync(() => root.render(createElement(StudentGallery, {
    key, student, categories, canRecord, canVerify: false, roomName: 'Kamar Uji', token: 'fixture-token', api,
    onBack() {}, async onStudentUpdated() {},
  })));
  const confirmations = [];
  window.confirm = message => { confirmations.push(message); return false; };
  const banner = () => find('[aria-label="Pakaian belum difoto"]');
  const assertSubmitDisabled = state => {
    const submit = button('Ajukan Verifikasi');
    expect(submit?.disabled, `Ajukan Verifikasi harus terlihat dan disabled ${state}; ${submit ? 'aktif' : 'tombol hilang'}`);
    submit?.click();
    same(confirmations.length, 0, `Tidak boleh ada confirm ${state}`);
    check(!calls.some(([, path]) => path === submits), `Tidak boleh ada POST verifikasi ${state}`);
  };
  const getFailure = deferred();
  nextList = async () => {
    const response = await getFailure.promise;
    if (!response.ok) throw new Error(`GET pakaian gagal: HTTP ${response.status}`);
    return response.json();
  };
  render(true);
  await until(() => calls.some(([, path]) => path === list), 'GET awal pakaian belum dimulai');
  assertSubmitDisabled('saat daftar belum dimuat');
  getFailure.resolve(new Response(null, { status: 500 }));
  await until(() => hasText('GET pakaian gagal: HTTP 500'), 'Galat GET 500 harus terlihat');
  assertSubmitDisabled('setelah GET gagal 500');
  render(false);
  press('Coba lagi');
  await until(() => card('Gamis') && card('Rok'), 'Kartu mode baca belum dimuat');
  check(!button('Foto') && !banner(), 'Mode baca tidak boleh menawarkan foto meski masih ada antrean');
  render(true);
  same(find('h3', banner()).textContent, '3 pakaian belum difoto', 'Hitungan banner awal');
  same(rows.map(([, name]) => Boolean(button('Foto', card(name)))), [true, true, true, false], 'Aksi Foto harus khusus kartu tanpa foto');
  press('Ajukan Verifikasi');
  same(confirmations, ['Masih ada 3 pakaian aktif yang belum difoto. Tetap ajukan verifikasi?'], 'Konfirmasi verifikasi belum lengkap');
  check(!calls.some(([, path]) => path === submits), 'Batal konfirmasi tidak boleh mengajukan verifikasi');

  const layout = (box, targets) => {
    const bounds = box.getBoundingClientRect();
    check(innerWidth === 390 && document.documentElement.scrollWidth <= 390 && box.scrollWidth <= box.clientWidth &&
      bounds.left >= 0 && bounds.right <= 390, `Dialog atau dokumen overflow pada viewport ${innerWidth}px`);
    for (const el of targets) {
      const { width, height } = el.getBoundingClientRect();
      check(width >= 44 && height >= 44, `Target sentuh ${el.getAttribute('aria-label') || el.textContent.trim()}: ${width} × ${height}, minimum 44 × 44px`);
    }
  };
  const smallLabel = (scope, text) => {
    const label = all('small', scope).find(el => el.textContent === text);
    const size = label && parseFloat(getComputedStyle(label).fontSize);
    expect(size >= 12, `Label ${text} harus ≥12px, aktual: ${size ?? 'hilang'}`);
  };
  const camera = 'input[type="file"][capture="environment"]';
  const gallery = 'input[type="file"]:not([capture])';
  const selectPhoto = (box, selector = gallery, file = new File([png], 'uji.png', { type: 'image/png' })) => {
    const transfer = new DataTransfer();
    transfer.items.add(file);
    const input = find(selector, box);
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const keydown = (key, shiftKey = false) => {
    const event = new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true });
    flushSync(() => document.activeElement.dispatchEvent(event));
    return event;
  };
  const assertFocusWrap = box => {
    expect(document.activeElement === box, 'Fokus awal harus pada role=dialog Foto Gamis');
    const first = find('[aria-label="Tutup"]', box);
    const last = button('Batal', box); // Simpan belum aktif tanpa foto.
    first.focus();
    const back = keydown('Tab', true);
    expect(back.defaultPrevented && document.activeElement === last && box.contains(document.activeElement),
      'Shift+Tab dari Tutup harus mencegah aksi bawaan dan memindahkan fokus ke Batal di dalam dialog');
    last.focus(); // Uji Tab secara independen bila Shift+Tab gagal.
    const forward = keydown('Tab');
    expect(forward.defaultPrevented && document.activeElement === first && box.contains(document.activeElement),
      'Tab dari Batal harus mencegah aksi bawaan dan memindahkan fokus ke Tutup di dalam dialog');
  };
  const assertPreviewReplacement = async (box, save) => {
    const preview = () => find('img[alt="Pratinjau foto Gamis"]', box);
    const remove = () => find('[aria-label="Hapus foto pratinjau"]', box);
    const preparing = () => all('[role="status"]', box).some(el => el.textContent.trim() === 'Menyiapkan foto…');
    await until(() => preview()?.naturalWidth === 32, 'Pratinjau foto A belum tampil');
    const originalSrc = preview().src;
    const secondCanvas = canvas.cloneNode();
    secondCanvas.width = 48;
    const secondPng = await new Promise(resolve => secondCanvas.toBlob(resolve, 'image/png'));
    check(secondPng?.size > 0, 'PNG fixture foto B kosong');
    const replacement = new File([secondPng], 'uji-b.png', { type: 'image/png' });
    const decodeGate = deferred();
    const nativeDecode = window.createImageBitmap;
    let decoding = false;
    window.createImageBitmap = async (file, ...args) => {
      if (file.name === replacement.name) {
        decoding = true;
        await decodeGate.promise;
      }
      return nativeDecode.call(window, file, ...args);
    };
    try {
      const input = find(gallery, box);
      input.focus();
      check(document.activeElement === input, 'Fokus harus pada input galeri sebelum kompresi');
      selectPhoto(box, gallery, replacement);
      await until(() => decoding && preparing(), 'Kompresi foto B harus tertahan dengan status Menyiapkan foto…');
      same(preview()?.src, originalSrc, 'Pratinjau foto A tetap tampil selama kompresi foto B');
      expect(remove()?.disabled, 'Hapus foto pratinjau harus disabled selama kompresi foto B');
      expect(input.disabled, 'Input galeri harus disabled selama kompresi foto B');
      await afterPaint();
      expect(box.contains(document.activeElement),
        `Fokus saat kompresi tertahan harus di dalam dialog; aktual: ${document.activeElement?.tagName}`);
      const close = find('[aria-label="Tutup"]', box);
      const cancel = button('Batal', box);
      close.focus();
      expect(keydown('Tab', true).defaultPrevented && document.activeElement === cancel && box.contains(document.activeElement),
        'Shift+Tab saat kompresi harus memindahkan fokus dari Tutup ke Batal di dalam dialog');
      cancel.focus();
      expect(keydown('Tab').defaultPrevented && document.activeElement === close && box.contains(document.activeElement),
        'Tab saat kompresi harus memindahkan fokus dari Batal ke Tutup di dalam dialog');
    } finally {
      window.createImageBitmap = nativeDecode;
      decodeGate.resolve();
    }
    await until(() => preview()?.naturalWidth === 48 && preview()?.src !== originalSrc, 'Pratinjau foto B belum tampil');
    check(remove()?.matches(':enabled'), 'Hapus foto pratinjau harus aktif setelah foto B siap');
    click(remove(), 'Hapus foto pratinjau');
    check(!preview() && !preparing(), 'Hapus harus menghilangkan pratinjau tanpa menyisakan status Menyiapkan foto…');
    check(button(save, box)?.disabled, 'Simpan harus disabled setelah pratinjau dihapus');
    check(find(camera, box)?.matches(':enabled') && find(gallery, box)?.matches(':enabled'),
      'Kamera dan galeri harus aktif setelah pratinjau dihapus');
    selectPhoto(box, camera);
    await until(() => preview()?.naturalWidth === 32 && button(save, box)?.matches(':enabled'),
      'Memilih foto baru setelah hapus harus memunculkan pratinjau dan mengaktifkan Simpan');
  };
  const assertPhoto = (row, position) => {
    const [, name, color, motif] = row;
    const box = dialog();
    same(box?.getAttribute('aria-label'), `Foto ${name}`, 'Nama aksesibel dialog foto');
    same(find('h2', box)?.textContent, `Foto ${name}`, 'Judul dialog foto');
    check(box.textContent.includes(position), `Posisi antrean harus ${position}`);
    same(all('dt', box).slice(0, 3).map(el => [el.textContent, el.nextElementSibling.textContent]),
      [['Kategori', name], ['Warna', color], ['Motif', motif]], 'Dialog harus menampilkan detail kartu');
    check(!find('select, textarea, [contenteditable], input:not([type="file"]):not([type="checkbox"])', box), 'Detail kartu harus terkunci');
    check(find(camera, box) && find(gallery, box), 'Dialog perlu input kamera dan galeri');
    layout(box, all('button, label:has(input)', box));
    return box;
  };

  press('Mulai foto', banner());
  const focusBox = assertPhoto(rows[0], 'pakaian 1 dari 3');
  assertFocusWrap(focusBox);
  keydown('Escape');
  expect(!dialog(), 'Escape harus menutup dialog foto saat tidak menyimpan');
  if (!dialog()) press('Mulai foto', banner());
  click(find('[aria-label="Tutup"]', dialog()), 'Tutup');
  press('Foto', card('Kaos'));
  assertPhoto(rows[1], 'pakaian 2 dari 3');
  press('Batal', dialog());
  press('Mulai foto', banner());

  for (let i = 0; i < 3; i++) {
    const [id, name] = rows[i];
    const box = assertPhoto(rows[i], `pakaian 1 dari ${3 - i}`);
    if (i === 0) check(find('[aria-label="Letak name tag Gamis"]', box), 'Panduan name tag Gamis harus tampil');
    const checkbox = find('input[type="checkbox"]', box);
    check(checkbox && !checkbox.checked && !checkbox.required && checkbox.labels[0].textContent.includes('sudah terpasang'), 'Catatan name tag harus opsional dan bermula belum dicentang');
    if (i < 2) click(checkbox, 'Name tag sudah terpasang');
    const save = i < 2 ? 'Simpan dan lanjut' : 'Simpan foto';
    check(button(save, box)?.disabled, 'Simpan harus nonaktif sebelum ada foto');
    expect(checkbox.labels[0].getBoundingClientRect().height >= 44, `Label checkbox name tag ${name} harus ≥44px`);
    selectPhoto(box, i === 1 ? camera : gallery);
    await until(() => find(`img[alt="Pratinjau foto ${name}"]`, box) && button(save, box)?.matches(':enabled'), 'Pratinjau atau tombol simpan belum siap');
    if (i === 0) await assertPreviewReplacement(box, save);
    layout(box, all('button, label:has(input)', box));
    const start = calls.length;
    press(save, box);
    await until(() => calls.slice(start).some(([, path]) => path === list) && dialog() !== box, 'Simpan harus muat ulang dan maju otomatis');
    const requests = calls.slice(start);
    const uploadId = `foto-${i + 1}`;
    same(requests.map(([method, path]) => [method, path]), [
      ['POST', '/api/uploads/init'], ['PUT', `/fixture-upload/${uploadId}`], ['POST', `/api/uploads/${uploadId}/complete`],
      ...(i < 2 ? [['PATCH', patch(id)]] : []), ['GET', list],
    ], `Urutan simpan ${name}`);
    same(requests[0][2].pakaian_id, id, `Init harus menautkan foto ke kartu ${name}`);
    if (i < 2) same(requests[3][2], { name_tag_terpasang: true }, `PATCH name tag ${name}`);
    check(!button('Foto', card(name)) && find('.photo-meta', card(name)).textContent.includes('Siap'), `Foto ${name} harus tersimpan pada kartu`);
    if (i === 0) {
      check(card(name).textContent.includes('Name tag: terpasang'), 'PATCH sukses harus tercermin pada kartu');
      smallLabel(card(name), 'Name tag:');
      assertPhoto(rows[1], 'pakaian 1 dari 2');
      press('Batal', dialog());
      press('Foto', card('Kaos')); // Simpan berikutnya masuk langsung dari kartu, bukan banner.
    }
    if (i === 1) {
      check(!card(name).textContent.includes('Name tag: terpasang'), 'PATCH gagal tidak boleh mengubah status name tag');
      check(hasText('Foto tersimpan, tetapi catatan label nama belum tersimpan.'), 'PATCH gagal harus memberi peringatan tanpa membatalkan foto');
    }
  }
  check(!dialog() && !banner() && hasText('Semua pakaian aktif sudah difoto'), 'Foto terakhir harus menutup dialog dan menampilkan notice selesai');
  press('Ajukan Verifikasi');
  await until(() => hasText('Pendataan santri berhasil diajukan untuk verifikasi.'), 'Verifikasi lengkap harus berhasil');
  same(confirmations.length, 1, 'Verifikasi dengan 0 pakaian tanpa foto tidak boleh memanggil confirm');
  same(calls.filter(([, path]) => path === submits).map(([method]) => method), ['POST'], 'Pengajuan lengkap harus mengirim satu POST');

  press('Arsipkan', card('Rok'));
  const archive = dialog();
  same(find('h2', archive).textContent, 'Arsipkan Rok', 'Judul arsip harus menamai kartu');
  const reason = find('textarea', archive);
  layout(archive, [...all('button', archive), reason]);
  const before = calls.length;
  press('Arsipkan', archive);
  check(archive.textContent.includes('Tulis alasan pengarsipan, minimal 3 karakter.'), 'Alasan kosong harus menampilkan pesan validasi');
  same(calls.length, before, 'Alasan kosong tidak boleh mengirim PATCH');
  const text = 'Tidak dibawa saat pendataan';
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(reason, ` ${text} `);
  flushSync(() => reason.dispatchEvent(new Event('input', { bubbles: true })));
  press('Arsipkan', archive);
  await until(() => !dialog() && !card('Rok'), 'Arsip sukses harus menutup dialog dan mengeluarkan kartu dari daftar aktif');
  same(calls.slice(before), [
    ['PATCH', patch(rows[3][0]), { status: 'diarsipkan', alasan_arsip: text }], ['GET', list],
  ], 'Arsip harus mengirim alasan dan memuat ulang daftar');

  const statusFilter = find('[aria-label="Filter status pakaian"]');
  change(statusFilter, 'diarsipkan', 'change');
  check(card('Rok')?.textContent.includes(`Alasan arsip: ${text}`), 'Alasan arsip lama harus tampil');
  smallLabel(card('Rok'), 'Alasan arsip:');
  press('Ubah', card('Rok'));
  const newColor = 'Abu-abu';
  change(find('input[placeholder="Contoh: Biru dongker"]', dialog()), newColor);
  const editStart = calls.length;
  press('Simpan pakaian', dialog());
  await until(() => !dialog() && card('Rok')?.textContent.includes(newColor) &&
    hasText('Data pakaian berhasil disimpan.'), 'Edit warna kartu arsip harus berhasil');
  const edits = calls.slice(editStart).filter(([method]) => method === 'PATCH');
  same(edits, [['PATCH', patch(rows[3][0]), {
    kategori_id: categories[3].id, warna: newColor, motif: rows[3][3], ciri_khusus: null,
  }]], 'PATCH edit kartu arsip tidak boleh memuat status atau alasan_arsip');
  check(card('Rok').textContent.includes(text), 'Edit warna harus mempertahankan alasan arsip');

  change(statusFilter, 'aktif', 'change');
  press('Ubah', card('Gamis'));
  const editBox = dialog();
  check(!all('select', editBox).some(el => all('option', el).some(option => option.value === 'diarsipkan')),
    'Form Ubah tidak boleh menawarkan arsip tanpa alasan; arsip hanya lewat tombol Arsipkan');
  press('Batal', editBox);

  const resetItems = () => items.splice(0, items.length, ...structuredClone(initialItems));
  resetItems();
  for (const [index, type, minutes] of [[0, 'pending', 30], [1, 'pending', 1], [2, 'failed', 1]]) {
    items[index].foto_pakaian = [photoStatus(items[index], type, minutes)];
  }
  render(true, 'umur-foto');
  await until(() => card('Gamis') && card('Kaos') && card('Jilbab'), 'Kartu uji umur foto belum dimuat');
  expect(button('Foto', card('Gamis')), 'Pending 30 menit harus menampilkan tombol Foto');
  expect(!button('Foto', card('Kaos')), 'Pending 1 menit tidak boleh menampilkan tombol Foto');
  expect(button('Foto', card('Jilbab')), 'Foto gagal harus menampilkan tombol Foto');
  const queueTitle = banner()?.querySelector('h3')?.textContent;
  expect(queueTitle === '2 pakaian belum difoto', `Banner harus menghitung pending lama dan failed saja; aktual: ${queueTitle}`);

  const realNow = Date.now;
  const now = realNow();
  Date.now = () => now;
  try {
    for (const seconds of [1800, 599, 600, 601]) {
      items[0].foto_pakaian[0].created_at = new Date(now - seconds * 1000).toISOString();
      render(true, `pending-${seconds}`);
      await until(() => find('.photo-placeholder.pending', card('Gamis') ?? document) && card('Gamis'), 'Kartu pending belum siap');
      const stale = seconds > 600;
      const gamis = card('Gamis');
      same(find('.photo-placeholder', gamis).textContent, stale ? 'Unggahan terputus. Ambil foto ulang.' : 'Menunggu unggah…', `Pesan Gamis ${seconds} detik`);
      same(Boolean(button('Foto', gamis)), stale, `Tombol Foto Gamis ${seconds} detik`);
    }
  } finally { Date.now = realNow; }

  // Kendalikan tick polling, bukan waktu tunggu; respons GET tetap melalui API fixture.
  const nativeInterval = window.setInterval;
  let poll;
  window.setInterval = (callback, ms, ...args) => {
    if (ms === 5000) { poll = () => callback(...args); return -1; }
    return nativeInterval(callback, ms, ...args);
  };
  try {
    resetItems();
    items[3].foto_pakaian.push(photoStatus(items[3], 'pending', 1)); // Rok memicu polling, tetapi sudah punya foto siap.
    render(true, 'race-foto');
    await until(() => poll && card('Gamis') && button('Foto', card('Gamis')), 'Foto awal atau polling belum siap');
    press('Foto', card('Gamis'));
    const raceBox = assertPhoto(rows[0], 'pakaian 1 dari 3');
    selectPhoto(raceBox);
    await until(() => button('Simpan dan lanjut', raceBox)?.matches(':enabled'), 'Pratinjau race belum siap');
    const initGate = nextInit = deferred();
    const raceStart = calls.length;
    const raceSave = button('Simpan dan lanjut', raceBox);
    raceSave.focus();
    check(document.activeElement === raceSave, 'Fokus harus pada Simpan sebelum upload');
    click(raceSave, 'Simpan dan lanjut');
    await until(() => calls.slice(raceStart).some(([, path]) => path === '/api/uploads/init'), 'Upload init belum dimulai');
    check(button('Menyiapkan unggahan…', raceBox)?.disabled, 'Upload tertahan harus menampilkan status simpan');
    await afterPaint();
    expect(document.activeElement === raceBox,
      `Fokus saat upload tertahan harus pada dialog; aktual: ${document.activeElement?.tagName}`);
    for (const shiftKey of [false, true]) {
      const tab = keydown('Tab', shiftKey);
      expect(tab.defaultPrevented && raceBox.contains(document.activeElement),
        `${shiftKey ? 'Shift+Tab' : 'Tab'} saat upload tertahan harus menahan fokus di dialog; aktual: ${document.activeElement?.tagName}`);
    }
    raceBox.focus();
    check(document.activeElement === raceBox, 'Escape saat menyimpan harus dikirim dari dalam dialog');
    keydown('Escape');
    expect(dialog() === raceBox, 'Escape tidak boleh menutup dialog selama upload tertahan');
    poll();
    await until(() => find('.photo-meta', card('Gamis'))?.textContent.includes('Tertunda'), 'Polling belum menerapkan pending pada Gamis');
    expect(dialog() === raceBox, 'Dialog Foto Gamis tertutup saat polling menerapkan pending');

    const stale = deferred();
    nextList = snapshot => stale.promise.then(() => snapshot);
    const beforePoll = calls.length;
    poll();
    same(calls.slice(beforePoll), [['GET', list]], 'Polling lama harus sudah dimulai sebelum refresh');
    const refresh = deferred();
    let refreshStarted = false;
    nextList = snapshot => { refreshStarted = true; return refresh.promise.then(() => snapshot); };
    items[0].warna = 'Biru hasil refresh';
    initGate.resolve();
    await until(() => refreshStarted, 'GET refresh setelah penyimpanan belum dimulai');
    const cancel = button('Batal', raceBox);
    const close = find('[aria-label="Tutup"]', raceBox);
    expect(cancel?.disabled && close?.disabled, 'Batal dan Tutup harus disabled selama GET refresh tertahan');
    cancel?.click();
    close?.click();
    expect(dialog() === raceBox, 'Dialog harus tetap terbuka selama GET refresh tertahan');
    refresh.resolve();
    await until(() => card('Gamis')?.textContent.includes('Biru hasil refresh'), 'Refresh terbaru belum diterapkan');
    expect(dialog()?.getAttribute('aria-label') === 'Foto Kaos', 'Setelah save dan refresh, dialog harus maju ke kartu Kaos');
    stale.resolve();
    await afterPaint();
    const gamis = card('Gamis');
    expect(gamis?.textContent.includes('Biru hasil refresh') && find('.photo-meta', gamis)?.textContent.includes('Siap'),
      'Respons polling lama menimpa warna atau foto siap dari refresh terbaru');
    expect(dialog()?.getAttribute('aria-label') === 'Foto Kaos', 'Polling lama tidak boleh mengganti dialog Foto Kaos');

    const failureBox = dialog();
    selectPhoto(failureBox);
    const failureSave = () => button('Simpan dan lanjut', failureBox);
    await until(() => failureSave()?.matches(':enabled'), 'Pratinjau untuk PUT gagal belum siap');
    const putGate = nextPut = deferred();
    const failureStart = calls.length;
    failureSave().focus();
    click(failureSave(), 'Simpan dan lanjut');
    await until(() => calls.slice(failureStart).some(([method]) => method === 'PUT'), 'PUT belum dimulai');
    // Lepas fokus supaya asersi membuktikan fokus dipulihkan, bukan sekadar tetap di dialog.
    failureBox.blur();
    check(!failureBox.contains(document.activeElement), 'Fokus harus dilepas sebelum PUT gagal');
    putGate.resolve(new Response(null, { status: 500 }));
    await until(() => failureBox.textContent.includes('Gagal mengunggah foto ke penyimpanan.') &&
      failureSave()?.matches(':enabled'), 'Galat PUT harus tampil dan Simpan harus aktif kembali');
    await afterPaint();
    expect(dialog() === failureBox && document.activeElement === failureBox,
      `Fokus setelah PUT gagal harus kembali ke dialog; aktual: ${document.activeElement?.tagName}`);

    // StudentGallery menangani sendiri galat GET; uji callback yang reject langsung pada dialog.
    const item = items[1];
    const uploadId = `foto-${uploads.size + 1}`;
    let savedAfterComplete = false;
    flushSync(() => root.render(createElement(CardPhotoCapture, {
      student, target: { ...item, kategori: 'Kaos' }, position: { index: 1, total: 1 },
      api, token: 'fixture-token', onClose() {},
      async onSaved(id) {
        savedAfterComplete = id === item.id && item.foto_pakaian.some(photo =>
          photo.id === uploadId && photo.status_upload === 'ready');
        throw new Error('Simulasi onSaved gagal');
      },
    })));
    const storedBox = dialog();
    const storedSave = () => button('Simpan foto', storedBox);
    selectPhoto(storedBox);
    await until(() => storedSave()?.matches(':enabled'), 'Pratinjau untuk onSaved gagal belum siap');
    const storedStart = calls.length;
    press('Simpan foto', storedBox);
    await until(() => savedAfterComplete && button('Batal', storedBox)?.matches(':enabled'),
      'onSaved harus dipanggil setelah complete berhasil, lalu dialog kembali dapat ditutup');
    expect(dialog() === storedBox && find('[role="alert"]', storedBox)?.textContent.trim() ===
      'Foto sudah tersimpan, tetapi tampilan belum diperbarui. Tutup dialog ini lalu muat ulang daftar pakaian.',
    'Galat onSaved harus menampilkan petunjuk muat ulang di dialog yang sama');
    expect(storedSave()?.disabled, 'Simpan harus disabled setelah onSaved gagal dan foto sudah tersimpan');
    expect(find(camera, storedBox)?.disabled && find(gallery, storedBox)?.disabled,
      'Input kamera dan galeri harus disabled setelah onSaved gagal dan foto sudah tersimpan');
    flushSync(() => storedSave()?.click());
    await afterPaint();
    const initCount = calls.slice(storedStart).filter(([method, path]) =>
      method === 'POST' && path === '/api/uploads/init').length;
    expect(initCount === 1, `Klik Simpan lagi setelah onSaved gagal: POST /api/uploads/init harus tepat 1, aktual ${initCount}`);
  } finally {
    window.setInterval = nativeInterval;
    flushSync(() => root.unmount());
  }
  check(failures.length === 0, failures.join('\n'));
}
