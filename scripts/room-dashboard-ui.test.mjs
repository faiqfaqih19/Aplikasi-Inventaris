import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build, createServer } from 'vite';

const room = (id, kode, nama, total_santri, santri_terdata) => ({ id, kode, nama, total_santri, santri_terdata });
const props = { rooms: null, busy: false, error: '', onOpenRoom() {}, onRetry() {} };
let vite, dashboard;

before(async () => {
  vite = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, appType: 'custom' });
  dashboard = await vite.ssrLoadModule('/src/components/PurityDashboard.tsx');
});
after(() => vite?.close());

function render(overrides) {
  assert.equal(typeof dashboard.RoomDashboard, 'function', 'RoomDashboard belum diekspor');
  return renderToStaticMarkup(createElement(dashboard.RoomDashboard, { ...props, ...overrides }));
}

test('Koordinator melihat kedua indikator tanpa tautan ke daftar santri', () => {
  const html = render({onOpenRoom: undefined, rooms: [{...room('a', 'ASIYAH1', 'Asiyah 1', 8, 5), santri_difoto: 2}]});
  assert.match(html, /2 dari 8 santri sudah difoto/);
  assert.doesNotMatch(html, /<button|Pilih kamar/);
});

test('SSR: ringkasan menghitung progres berbobot dari santri yang terdata', () => {
  const rooms = [room('a', 'ASIYAH1', 'Kamar Uji A', 2, 2), room('b', 'ASMAA1', 'Kamar Uji B', 8, 1)];
  const html = render({ rooms });
  assert.match(html, /Seluruh Kamar/);
  assert.match(html, /30%/);
  assert.match(html, /3 dari 10 santri/);
  assert.match(html, /2 dari 2 santri/);
  assert.match(html, /1 dari 8 santri/);
  assert.match(html, /pakaian aktif/i);
  assert.doesNotMatch(html, /verifikasi/i);
  assert.equal(typeof dashboard.MiniStat, 'function');
  assert.equal(dashboard.fmt(1_000), '1.000');
});

test('SSR: ringkasan, petunjuk, jumlah rayon, dan angka di atas bar kamar', () => {
  const html = render({ rooms: [room('a', 'ASIYAH1', 'Kamar Uji A', 2, 1)] });
  assert.match(html, /Ringkasan Kamar[\s\S]*Progres Keseluruhan[\s\S]*Seluruh Kamar/);
  assert.equal((html.match(/>1 kamar</g) ?? []).length, 2, 'jumlah kamar di header dan per rayon');
  assert.match(html, /room-dashboard__room-count">1 dari 2 santri<\/span><progress\b[^>]*value="1"[^>]*max="2"/);
});

test('SSR: rayon dinormalisasi dari kode atau nama dan kamar urut natural', () => {
  const rooms = [
    room('10', 'aSiYah-10', 'Kamar Uji Sepuluh', 5, 0),
    room('2', 'ASIYAH-2', 'Kamar Uji Dua', 5, 0),
    room('asmaa', 'uji-6', 'Kamar Rayon Asmaa 1', 1, 0),
    room('dzaturriqa', 'dZaTuR-riqa_1', 'Kamar Uji D', 1, 0),
    room('fatimah', ' uji-5 ', 'Ráyon Fatimah 1', 1, 0),
    room('khadijah', 'KHADIJAH.2', 'Kamar Uji K', 1, 0),
    room('maryam', 'ＭＡＲＹＡＭ１', 'Kamar Uji M', 1, 0),
    room('001', '001', 'Asiyah Uji Luar', 0, 0),
    room('belum', 'BELUM_DITENTUKAN', 'Maryam Uji Luar', 0, 0),
  ];
  const html = render({ rooms });
  assert.deepEqual([...html.matchAll(/class="room-dashboard__rayon-heading"><h3>([^<]+)<\/h3>/g)].map(([, heading]) => heading),
    ['ASIYAH', 'ASMAA', 'DZATURRIQA', 'FATIMAH', 'KHADIJAH', 'MARYAM', 'Lainnya']);
  assert.match(html, /ASIYAH<\/h3>[\s\S]*Kamar Uji Dua[\s\S]*Kamar Uji Sepuluh[\s\S]*ASMAA<\/h3>/);
  assert.match(html, /Lainnya<\/h3>[\s\S]*Asiyah Uji Luar[\s\S]*Maryam Uji Luar/);
  assert.equal((html.match(/<button\b/g) ?? []).length, rooms.length);
  assert.equal(rooms[0].id, '10', 'urutan masukan tidak berubah');
});

const kelas10 = [
  ['  ruFaidah ', 'Kamar A'], ['KHADIJAH-2', ' kHaulah '], ['ARWA', 'Arwa'],
  ['MARYAM-2', 'Mariyah'], ['HAMNAH', 'Hamnah'], ['RAYHANAH', 'Rayhanah'],
].map(([kode, nama]) => room(kode, kode, nama, 0, 0));

test('SSR: KELAS 10 memakai kode atau nama persis, sebelum Lainnya', () => {
  const rayons = ['ASIYAH', 'ASMAA', 'DZATURRIQA', 'FATIMAH', 'KHADIJAH', 'MARYAM'];
  const rooms = [room('x', 'ARWA-2', 'Khaulah Baru', 0, 0), ...kelas10,
    ...rayons.map((r) => room(r, `${r}1`, `${r} 1`, 0, 0))];
  const sections = [...render({ rooms }).matchAll(/data-rayon="([^"]+)"[^>]*>(.*?)<\/section>/gs)];
  assert.deepEqual(sections.map(([, rayon]) => rayon), [...rayons, 'KELAS 10', 'Lainnya']);
  for (const [, rayon, body] of sections) {
    const expected = rayon === 'KELAS 10' ? kelas10.map((r) => r.nama) : [rayon === 'Lainnya' ? 'Khaulah Baru' : `${rayon} 1`];
    assert.ok(body.includes(`<h3>${rayon}</h3>`));
    assert.deepEqual([...body.matchAll(/<strong>(.*?)<\/strong>/g)].map(([, name]) => name).sort(), expected.sort(), rayon);
  }
});

test('SSR: memuat, gagal, dan belum tersedia tidak disamakan dengan progres nol', () => {
  const loading = render({ busy: true });
  const failed = render({ error: 'Koneksi putus' });
  const initial = render({});
  assert.match(loading, /role="status"[^>]*>Memuat data kamar/);
  assert.match(failed, /role="alert"[\s\S]*Koneksi putus[\s\S]*<button\b[^>]*>Coba lagi<\/button>/);
  assert.match(initial, /Data kamar belum tersedia/);
  for (const html of [loading, failed, initial]) assert.doesNotMatch(html, /0%|<progress\b/);
});

test('SSR: tanpa kamar, kamar tanpa santri, dan 0% pendataan berbeda', () => {
  const empty = render({ rooms: [] });
  assert.match(empty, /Tidak ada kamar dalam cakupan akses/);
  assert.doesNotMatch(empty, /<progress\b|0 dari 0 santri/);
  const noStudents = render({ rooms: [room('a', 'ASIYAH1', 'Kamar Uji A', 0, 0)] });
  assert.match(noStudents, /Belum ada santri/);
  assert.match(noStudents, /0 dari 0 santri/);
  assert.doesNotMatch(noStudents, /<progress\b|0%/);
  const noneRecorded = render({ rooms: [room('a', 'ASIYAH1', 'Kamar Uji A', 7, 0)] });
  assert.match(noneRecorded, /0%/);
  assert.match(noneRecorded, /0 dari 7 santri/);
  assert.equal((noneRecorded.match(/<progress\b[^>]*value="0"[^>]*max="7"/g) ?? []).length, 2);
});

test('SSR: kegagalan pemuatan ulang menandai data terakhir dan tetap memberi akses kamar', () => {
  const html = render({ rooms: [room('a', 'ASIYAH1', 'Kamar Uji A', 7, 5)], error: 'Koneksi putus' });
  assert.match(html, /data terakhir/i);
  assert.match(html, /Kamar Uji A/);
});

const rayonColors = { ASIYAH: ['#fff7e6', '#2d3a47'], ASMAA: ['#f7c8d3', '#2d3a47'], DZATURRIQA: ['#b46a72', '#101010'], FATIMAH: ['#a8b58a', '#2d3a47'], KHADIJAH: ['#a9b7c6', '#2d3a47'], MARYAM: ['#2d3a47', '#fff7e6'], 'KELAS 10': ['#dccdf2', '#2d3a47'] };
const channel = (hex, at) => parseInt(hex.slice(at, at + 2), 16) / 255;
const luminance = (hex) => [1, 3, 5].map((at) => channel(hex, at)).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a, b) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);

test('CSS: tujuh warna kartu rayon sesuai palet dan kontras teks memenuhi WCAG AA', async () => {
  const css = await readFile(new URL('../src/components/RoomDashboard.css', import.meta.url), 'utf8');
  for (const [rayon, [color, ink]] of Object.entries(rayonColors)) {
    assert.match(css, new RegExp(`data-rayon="${rayon}"\\] \\{ --rd-color: ${color}; --rd-ink: ${ink}`), rayon);
    assert.ok(contrast(color, ink) >= 4.5, `${rayon} kontras ${contrast(color, ink).toFixed(2)}`);
  }
});

test('Chrome: 4 kolom desktop, 1 kolom mobile tanpa overflow, klik dan Enter membuka kamar', { timeout: 90_000 }, async (t) => {
  const chrome = [process.env.CHROME_PATH, process.env.CHROME_BIN, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium']
    .find((path) => path && existsSync(path));
  if (!chrome) return t.skip('Chrome tidak ditemukan; atur CHROME_PATH');
  const scratch = await mkdtemp(join(tmpdir(), 'room-dashboard-ui-'));
  const virtualEntry = join(process.cwd(), 'room-dashboard-test-entry.mjs');
  const entry = `
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { RoomDashboard } from '/src/components/PurityDashboard.tsx';
const room = (id, kode, nama, total_santri, santri_terdata) => ({ id, kode, nama, total_santri, santri_terdata });
const rooms = [
  room('a1', 'ASIYAH1', 'Kamar Uji A1', 4, 3), room('a2', 'ASIYAH2', 'Kamar Uji A2', 0, 0),
  room('a3', 'ASIYAH3', 'Kamar Uji A3', 5, 0), room('a4', 'ASIYAH4', 'Kamar Uji A4', 2, 2),
  room('s1', 'ASMAA1', 'Kamar Uji S1', 3, 1), room('m1', 'MARYAM1', 'Kamar Uji M1', 6, 6),
  ...${JSON.stringify(kelas10)},
  room('l1', '001', 'Kamar Uji 001', 0, 0),
];
window.__opened = [];
createRoot(document.querySelector('main')).render(createElement(RoomDashboard, {
  rooms, busy: false, error: '', onRetry() {}, onOpenRoom: (id) => window.__opened.push(id),
}));`;
  let proc, ws;
  try {
    const result = await build({
      configFile: false,
      logLevel: 'error',
      define: { 'process.env.NODE_ENV': '"production"' },
      oxc: { jsx: { runtime: 'automatic', development: false } },
      plugins: [{ name: 'test-entry', resolveId: (id) => (id === virtualEntry ? id : null), load: (id) => (id === virtualEntry ? entry : null) }],
      build: { write: false, lib: { entry: virtualEntry, name: 'RoomDashboardTest', formats: ['iife'], fileName: 'room', cssFileName: 'room' } },
    });
    const { output } = Array.isArray(result) ? result[0] : result;
    await Promise.all(output.map((file) => writeFile(join(scratch, file.fileName), file.type === 'asset' ? file.source : file.code)));
    const chunk = output.find((file) => file.type === 'chunk');
    const css = output.find((file) => file.type === 'asset' && file.fileName.endsWith('.css'));
    assert.ok(css, 'CSS RoomDashboard tidak dihasilkan');
    const page = join(scratch, 'index.html');
    await writeFile(page, `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="${css.fileName}"><main></main><script src="${chunk.fileName}"></script>`);

    const chromeArgs = ['--headless', '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--remote-debugging-port=0', `--user-data-dir=${join(scratch, 'profile')}`, 'about:blank'];
    proc = spawn(chrome, chromeArgs, { stdio: ['ignore', 'ignore', 'pipe'] });
    const browserUrl = await new Promise((resolve, reject) => {
      let buf = '';
      const timer = setTimeout(() => reject(new Error('DevTools Chrome tidak siap')), 15_000);
      proc.stderr.on('data', (chunkData) => {
        buf += chunkData;
        const match = buf.match(/DevTools listening on (ws:\/\/\S+)/);
        if (match) { clearTimeout(timer); resolve(match[1]); }
      });
      proc.once('exit', (code) => reject(new Error(`Chrome keluar ${code}`)));
    });
    const port = new URL(browserUrl.replace('ws://', 'http://')).port;
    const target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((item) => item.type === 'page');
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await once(ws, 'open');

    let seq = 0;
    const pending = new Map();
    const exceptions = [];
    ws.addEventListener('message', ({ data }) => {
      const msg = JSON.parse(data);
      if (msg.method === 'Runtime.exceptionThrown') exceptions.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
      const waiter = pending.get(msg.id);
      if (!waiter) return;
      pending.delete(msg.id);
      if (msg.error) waiter.reject(new Error(msg.error.message)); else waiter.resolve(msg.result);
    });
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
    const evaluate = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
      return r.result.value;
    };
    const key = async (keyName, code, windowsVirtualKeyCode, text) => {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: keyName, code, windowsVirtualKeyCode, text });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: keyName, code, windowsVirtualKeyCode });
    };
    const clickCenter = async (point) => {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y });
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', clickCount: 1 });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', clickCount: 1 });
    };
    const shot = async (name) => {
      if (!process.env.ROOM_DASHBOARD_SHOT_DIR) return;
      const { data: png } = await send('Page.captureScreenshot', { format: 'png' });
      await writeFile(join(process.env.ROOM_DASHBOARD_SHOT_DIR, name), Buffer.from(png, 'base64'));
    };
    const centreOf = (selector) => evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      el.scrollIntoView({ block: 'center' });
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    })()`);
    const layout = () => evaluate(`(() => {
      const grid = document.querySelector('[data-rayon="ASIYAH"] .room-dashboard__grid');
      const cards = [...document.querySelectorAll('.room-dashboard__room')].map((el) => el.getBoundingClientRect());
      return {
        columns: getComputedStyle(grid).gridTemplateColumns.split(' ').length,
        rowsOfFirstRayon: new Set([...grid.children].map((el) => Math.round(el.getBoundingClientRect().top))).size,
        overflowX: document.documentElement.scrollWidth - innerWidth,
        cards: cards.length,
        minHeight: Math.min(...cards.map((r) => r.height)),
        progress: document.querySelectorAll('.room-dashboard progress').length,
        hiddenProgressLabels: document.querySelectorAll('.room-dashboard__rooms progress[aria-label]:not([aria-hidden])').length,
        heroBackground: getComputedStyle(document.querySelector('.room-dashboard__hero')).backgroundImage,
      };
    })()`);

    await send('Page.enable');
    await send('Runtime.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: pathToFileURL(page).href });
    for (let i = 0; i < 100 && !(await evaluate('!!document.querySelector(".room-dashboard__room")')); i++) await new Promise((resolve) => setTimeout(resolve, 50));
    assert.ok(await evaluate('!!document.querySelector(".room-dashboard__room")'), `halaman tidak render: ${JSON.stringify(exceptions)} ${await evaluate('document.body.innerHTML.slice(0, 300)')}`);

    const desktop = await layout();
    assert.equal(desktop.columns, 4, 'desktop harus 4 kolom');
    assert.equal(desktop.rowsOfFirstRayon, 1, 'kartu ASIYAH harus satu baris');
    assert.ok(desktop.overflowX <= 0, `desktop overflow ${desktop.overflowX}px`);
    assert.equal(desktop.cards, 7 + kelas10.length);
    assert.equal(desktop.progress, 6, 'ringkasan + 5 kamar berisi santri; kamar tanpa santri tanpa bar 0%');
    assert.equal(desktop.hiddenProgressLabels, 0, 'bar progres kamar tidak boleh terbaca ganda');
    assert.match(desktop.heroBackground, /#313860|rgb\(49, 56, 96\)/i, 'hero harus navy');
    const glass = () => evaluate(`(() => {
      const card = getComputedStyle(document.querySelector('.room-dashboard__room'));
      return [card.backdropFilter, card.backgroundImage, getComputedStyle(document.querySelector('.room-dashboard')).backgroundImage];
    })()`);
    const [filter, shine, backdrop] = await glass();
    assert.match(filter, /blur/);
    assert.match(shine, /linear-gradient/);
    assert.match(backdrop, /radial-gradient/);
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }] });
    assert.equal((await glass())[0], 'none');
    await send('Emulation.setEmulatedMedia', { features: [] });
    await shot('desktop-1440.png');

    // Keyboard: Tab 5x dari awal dokumen menuju kartu ASMAA1 (s1), lalu Enter.
    for (let i = 0; i < 5; i++) await key('Tab', 'Tab', 9, undefined);
    assert.equal(await evaluate('document.activeElement?.closest(".room-dashboard__room")?.querySelector(".room-dashboard__room-count")?.textContent'), '1 dari 3 santri');
    assert.equal(await evaluate('document.activeElement.matches(":focus-visible")'), true, 'fokus keyboard harus terlihat');
    assert.equal(await evaluate('getComputedStyle(document.activeElement).outlineWidth'), '3px');
    await key('Enter', 'Enter', 13, '\r');
    assert.deepEqual(await evaluate('window.__opened'), ['s1'], 'Enter harus membuka kamar fokus');

    // Mouse: klik nyata di viewport desktop.
    await clickCenter(await centreOf('[data-rayon="ASIYAH"] .room-dashboard__room'));
    assert.deepEqual(await evaluate('window.__opened'), ['s1', 'a1'], 'klik desktop harus membuka kamar');

    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    const mobile = await layout();
    assert.equal(await evaluate(`getComputedStyle(document.querySelector('[data-rayon="KELAS 10"] .room-dashboard__grid')).gridTemplateColumns.split(' ').length`), 1);
    assert.equal(await evaluate('document.documentElement.scrollWidth'), 390);
    assert.equal(mobile.columns, 1, 'mobile harus 1 kolom');
    assert.ok(mobile.overflowX <= 0, `mobile overflow ${mobile.overflowX}px`);
    assert.ok(mobile.minHeight >= 44, `target sentuh ${mobile.minHeight}px kurang dari 44px`);
    await shot('mobile-390.png');
    await clickCenter(await centreOf('[data-rayon="ASIYAH"] .room-dashboard__room:nth-child(2)'));
    assert.deepEqual(await evaluate('window.__opened'), ['s1', 'a1', 'a2'], 'klik mobile harus membuka kamar');
    assert.deepEqual(exceptions, [], 'tidak boleh ada exception halaman');
  } finally {
    ws?.close();
    if (proc && proc.exitCode === null) {
      proc.kill();
      await once(proc, 'exit');
    }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
