import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import tailwindcss from '@tailwindcss/vite';
import { createServer } from 'vite';

const chrome = [process.env.CHROME_BIN, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium'].find(path => path && existsSync(path));

// Independent T-0042 QR fixture, generated with Core Image CIQRCodeGenerator.
const matrix = `111111101010111000111
100000100110011111101
101110100111001110000
101110100111100001011
101110101011001110011
100000100011100101011
111111101110110001010
000000001100111000101
101111100000111000101
111011000100011011000
101100111111001111000
000111010001100100110
100010111001011111001
000000001111100000000
111111101010101111111
100000101001001000001
101110101000101011101
101110101010101011101
101110100101001011101
100000100110101000001
111111101100101111111`.split('\n').reverse();

const entry = `
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { WaliEntry } from '/src/components/WaliEntry.tsx';
import '/src/styles.css';

const check = (value, message) => { if (!value) throw new Error(message); };
const el = selector => document.querySelector(selector);
const text = () => el('main').textContent;
const button = label => [...document.querySelectorAll('button')].find(node => node.textContent.trim() === label);
const click = label => { const node = button(label); check(node && !node.disabled, 'Missing enabled button: ' + label); node.click(); };
async function until(condition, message) {
  for (let i = 0; i < 100; i++) {
    if (condition()) return;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw new Error(message + ' [' + (el('.wali-scanner-status')?.textContent ?? text()) + ']');
}

const santri = { nama: 'Santri Uji', kelas: '7A', kode: 'T-0042', kamar: 'Kamar Uji' };
const kategori = [
  { id: 'shirt', nama: 'Kemeja Uji', batas_jumlah: 1, terisi: 0 },
  { id: 'skirt', nama: 'Rok Uji', batas_jumlah: null, terisi: 0 },
];
const writes = [];
const groups = [];
let scans = 0;
let lists = 0;
const api = async (path, options) => {
  const body = JSON.parse(options.body);
  check(options.method === 'POST', 'Wali API must use POST');
  if (path === '/api/wali/scan') {
    check(JSON.stringify(body) === '{"qr":"T-0042"}', 'Only decoded QR may be submitted to scan');
    const student = ++scans === 1 ? santri : { nama: 'Santri Kedua', kelas: '7B' };
    return { grant: 'WG1-' + scans, expires_in: 600, santri: student, kategori };
  }
  check(body.grant === 'WG1-' + scans, 'Use only current scan grant');
  if (path === '/api/wali/pakaian') {
    check(Object.keys(body).length === 1, 'Inventory request may contain only grant');
    lists++;
    return { groups: scans === 1 ? structuredClone(groups) : [] };
  }
  check(path === '/api/wali/input', 'Unexpected request: ' + path);
  check(Object.keys(body).sort().join() === 'ciri_khusus,grant,kategori_id,motif,request_id,warna', 'Unexpected write fields');
  writes.push(body);
  if (writes.length === 1) throw new Error('Jaringan putus');
  check(writes[0].request_id === writes[1].request_id, 'Retry must reuse request ID');
  const category = kategori.find(row => row.id === body.kategori_id);
  groups.push({ kategori_id: category.id, nama: category.nama, items: [{ ...body, status: 'aktif' }] });
  return { kategori_id: category.id, replayed: false };
};

async function scanFromGallery() {
  const matrix = ${JSON.stringify(matrix)};
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = (matrix.length + 8) * 4;
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = '#000';
  matrix.forEach((row, y) => [...row].forEach((bit, x) => {
    if (bit === '1') context.fillRect((x + 4) * 4, (y + 4) * 4, 4, 4);
  }));
  const transfer = new DataTransfer();
  const bytes = Uint8Array.fromBase64(canvas.toDataURL().split(',')[1]);
  transfer.items.add(new File([bytes], 'uji.png', { type: 'image/png' }));
  const input = el('input[type="file"]');
  input.files = transfer.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

async function finishGuide() {
  click('Lanjut ke input pakaian');
  await until(() => el('dialog[open]'), 'Guide must open name-tag reminder first');
  check(!el('form') && el('dialog[open]').matches(':modal'), 'Reminder must hold entry');
  const ok = button('Saya mengerti');
  check(document.activeElement === ok, 'Acknowledgement must receive focus');
  click('Saya mengerti');
}

async function flow() {
  createRoot(el('main')).render(createElement(WaliEntry, { api }));
  await until(() => el('video') && el('input[type="file"]') && !el('input[type="file"]').disabled, 'Scanner missing');
  check(!el('form') && !el('input[type="text"]') && !scans && !lists, 'No data or manual entry before scan');
  await scanFromGallery();
  await until(() => scans || el('.wali-scanner-status')?.textContent.includes('Kode tidak terbaca'), 'No QR scan request');
  check(scans === 1, 'Gallery QR did not decode: ' + text());
  await until(() => el('.clothing-rules'), 'Successful scan must open guide first');
  check(!el('form') && !el('input[type="file"]'), 'Guide must not expose entry or photo controls');
  check(Object.values(santri).every(value => text().includes(value)), 'Guide must show scanned identity');
  while (button('Selanjutnya')) {
    const step = el('[data-guide-step]')?.dataset.guideStep;
    click('Selanjutnya');
    await until(() => el('[data-guide-step]')?.dataset.guideStep !== step, 'Guide must change pages');
  }
  await finishGuide();
  await until(() => el('form select'), 'Guide did not open item form');
  check(!el('.clothing-rules') && !el('input[type="file"]'), 'Entry must not show guide or photo controls');
  check(el('select').value === 'shirt' && el('form').querySelectorAll('input').length === 3, 'Only category and item details may be edited');
  check(el('option[value="shirt"]').textContent.includes('Kemeja Uji'), 'Limit label must keep category name');
  check(el('option[value="skirt"]').textContent.includes('Tanpa batas'), 'Unlimited category must be labelled');
  check(document.documentElement.scrollWidth <= innerWidth, 'Form must fit mobile viewport');
  const color = el('form input');
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(color, 'Hijau');
  color.dispatchEvent(new Event('input', { bubbles: true }));
  await until(() => color.value === 'Hijau', 'Could not enter color');
  click('Simpan');
  await until(() => text().includes('Jaringan putus'), 'Save error must keep form open');
  check(color.value === 'Hijau' && writes[0].warna === 'Hijau', 'Save error must retain entered color');
  click('Simpan');
  await until(() => text().includes('1 item') && text().includes('Hijau'), 'First save did not open profile with current cards');
  check(button('Pindai QR santri lain') && Object.values(santri).every(value => text().includes(value)), 'Profile must retain identity and allow rescan');
  check(!el('form') && !el('input') && !el('video'), 'Profile must stay read-only');
  click('Tambah pakaian');
  await until(() => el('form select')?.value === 'skirt', 'Add again must pick available category');
  check(!el('option[value="shirt"]'), 'Full category must be hidden, not disabled');
  check(el('form input').value === '', 'Next item must start with blank details');
  click('Simpan');
  await until(() => text().includes('2 item'), 'Second save did not update count');
  check(el('article:has(h4)') && document.querySelectorAll('article:has(h4)').length === 2, 'Each category needs its own card');
  check(writes.length === 3 && writes[2].request_id !== writes[1].request_id && scans === 1, 'Each new item needs its own request ID under the same scan');
  click('Tambah pakaian');
  await until(() => button('Kembali ke profil'), 'Additional entry did not open');
  click('Kembali ke profil');
  await until(() => !el('form') && text().includes('2 item'), 'Back must leave saved items intact');
  check(writes.length === 3, 'Back must not write another item');
  click('Pindai QR santri lain');
  await until(() => el('input[type="file"]') && !el('input[type="file"]').disabled, 'Rescan did not reopen scanner');
  check(!text().includes('Santri Uji') && !text().includes('Hijau'), 'Rescan must clear prior identity and items');
  await scanFromGallery();
  await until(() => el('.clothing-rules') && text().includes('Santri Kedua'), 'New scan must restart guide with new identity');
  check(!text().includes('Kamar Uji') && !text().includes('T-0042'), 'Missing optional fields must not reuse prior scan data');
  for (const step of ['2', '3']) {
    click('Selanjutnya');
    await until(() => el('[data-guide-step]')?.dataset.guideStep === step, 'Guide must change pages');
  }
  await finishGuide();
  await until(() => el('form select')?.value === 'shirt', 'New student must not inherit first student’s full category');
}

export { flow };
`;

test('QR scan opens guide; repeated saves update only scanned student profile', { skip: chrome ? false : 'Set CHROME_BIN to test in Chrome' }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'wali-flow-'));
  let complete;
  const result = new Promise(resolve => { complete = resolve; });
  let vite, browser, exited, timer;
  try {
    const fixture = '/wali-browser-fixture.js';
    vite = await createServer({
      configFile: false, logLevel: 'error', cacheDir: join(scratch, 'vite'),
      server: { host: '127.0.0.1', port: 0, ws: false },
      optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-dev-runtime', 'lucide-react', 'jsqr'] },
      plugins: [tailwindcss(), {
        name: 'wali-browser-fixture',
        resolveId: source => source === fixture ? fixture : null,
        load: source => source === fixture ? entry : null,
        configureServer(server) {
          server.middlewares.use('/__wali', (_req, res) => {
            res.setHeader('Content-Type', 'text/html');
            res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><main></main><script type="module">
              const report = (body) => fetch('/__wali_result', { method: 'POST', body });
              addEventListener('error', event => report(event.message));
              import('${fixture}').then(({ flow }) => flow()).then(() => report('PASS'), error => report(error.stack));
            </script>`);
          });
          server.middlewares.use('/__wali_result', async (req, res) => {
            let body = '';
            for await (const chunk of req) body += chunk.toString();
            res.end();
            complete(body);
          });
        },
      }],
    });
    await vite.listen();
    browser = spawn(chrome, ['--headless', '--no-first-run', '--disable-background-networking', '--window-size=390,844',
      '--user-data-dir=' + join(scratch, 'profile'), `http://127.0.0.1:${vite.httpServer.address().port}/__wali`,
    ], { stdio: 'ignore' });
    exited = once(browser, 'close');
    assert.equal(await Promise.race([
      result, exited.then(([code]) => `Chrome exited early: ${code}`),
      new Promise(resolve => { timer = setTimeout(() => resolve('Chrome did not finish flow'), 15_000); }),
    ]), 'PASS');
  } finally {
    clearTimeout(timer);
    browser?.kill();
    await Promise.allSettled([exited, vite?.close()]);
    await rm(scratch, { recursive: true, force: true });
  }
});
