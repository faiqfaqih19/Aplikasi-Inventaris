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
const button = label => [...document.querySelectorAll('button')].find(node => (node.textContent.trim() === label || (label === "Simpan" && /^Simpan [0-9]+ /.test(node.textContent))));
const click = label => { const node = button(label); check(node && !node.disabled, 'Missing enabled button: ' + label); node.click(); };
const quantity = () => el('form input[type="number"]');
const details = () => [...document.querySelectorAll('form input:not([type="number"])')];
const setInput = (node, value) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(node, value);
  node.dispatchEvent(new Event('input', { bubbles: true }));
};
const entries = [
  { warna: 'Hijau', motif: 'Polos', ciri_khusus: 'Saku kiri' },
  { warna: 'Biru', motif: 'Garis', ciri_khusus: 'Kancing kayu' },
  { warna: 'Merah', motif: 'Kotak', ciri_khusus: 'Jahitan putih' },
];
async function until(condition, message) {
  for (let i = 0; i < 100; i++) {
    if (condition()) return;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw new Error(message + ' [' + (el('.wali-scanner-status')?.textContent ?? text()) + ']');
}

const santri = { nama: 'Santri Uji', kelas: '7A', kode: 'T-0042', kamar: 'Kamar Uji' };
const kategori = [
  { id: 'shirt', nama: 'Kemeja Uji', batas_jumlah: 4, terisi: 1 },
  { id: 'skirt', nama: 'Rok Uji', batas_jumlah: null, terisi: 0 },
];
const writes = [];
const groups = [{ kategori_id: 'shirt', nama: 'Kemeja Uji', items: [{ warna: 'Putih', status: 'aktif' }] }];
let scans = 0;
let lists = 0;
let revoke = false;
let finishStaleSave;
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
    if (revoke && scans === 1) throw new Error('Pindai ulang QR santri untuk melanjutkan.');
    return { groups: scans === 1 ? structuredClone(groups) : [] };
  }
  check(path === '/api/wali/input', 'Unexpected request: ' + path);
  check(Object.keys(body).sort().join() === 'grant,items,kategori_id', 'Unexpected batch fields');
  const ids = body.items.map(item => item.request_id);
  check(new Set(ids).size === ids.length && ids.every(id => /^[\\da-f-]{36}$/.test(id)), 'Batch needs distinct request IDs');
  const items = body.items.map(({ request_id, ...item }) => item);
  writes.push(body);
  if (writes.length === 4) return new Promise(resolve => { finishStaleSave = () => resolve({ count: items.length }); });
  if (body.kategori_id === 'shirt') {
    check(items.length === 3 && items.every((item, i) => JSON.stringify(item) === JSON.stringify(entries[i])), 'One POST must carry all three distinct entries');
    if (writes.length === 1) {
      groups[0].items.push(...items.map(item => ({ ...item, status: 'aktif' })));
      throw new Error('Jaringan putus'); // Commit succeeded but acknowledgement was lost.
    }
    check(JSON.stringify(writes[0]) === JSON.stringify(body), 'Unchanged retry must reuse every request ID and value');
  } else {
    check(writes.length === 3 && items.length === 1 && !writes[1].items.some(item => item.request_id === ids[0]), 'Fresh batch must not reuse prior IDs');
    groups.push({ kategori_id: 'skirt', nama: 'Rok Uji', items: [{ ...items[0], status: 'aktif' }] });
  }
  return { count: items.length };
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
  check(el('select').value === 'shirt' && details().length === 3, 'Form initially shows one item');
  check(el('option[value="shirt"]').textContent.includes('Kemeja Uji'), 'Limit label must keep category name');
  check(el('option[value="skirt"]').textContent.includes('Tanpa batas'), 'Unlimited category must be labelled');
  check(quantity()?.value === '1' && quantity().min === '1' && quantity().max === '3', 'Quantity must be bounded by remaining capacity');
  setInput(quantity(), '4');
  click('Simpan');
  check(!writes.length, 'Over-quota amount must not submit');
  setInput(quantity(), '3');
  await until(() => details().length === 9, 'Three items must have three detail fields each');
  check(innerWidth < 640 && el('main').clientWidth <= 390 && el('form').scrollWidth <= el('form').clientWidth, 'Batch form must fit mobile width: ' + [innerWidth, el('main').clientWidth, el('form').scrollWidth, el('form').clientWidth].join('/'));
  const values = entries.flatMap(Object.values);
  details().forEach((input, i) => setInput(input, values[i]));
  setInput(quantity(), '1');
  await until(() => details().length === 3, 'Reducing the amount must show only selected rows');
  setInput(quantity(), '3');
  await until(() => details().length === 9, 'Restoring the amount must show previous rows');
  check(details().every((input, i) => input.value === values[i]), 'Changing amount must not discard edited rows');
  click('Simpan');
  await until(() => text().includes('Jaringan putus'), 'Save error must keep form open');
  check(details().every((input, i) => input.value === values[i]) && writes.length === 1, 'Failed batch must keep all drafts and send only one POST');
  click('Simpan');
  await until(() => text().includes('4 item') && values.every(value => text().includes(value)), 'Batch save must open profile with all current cards');
  check(text().includes('3 pakaian tercatat.') && writes.length === 2, 'Successful retry must report its count and send only one POST');
  check(button('Pindai QR santri lain') && Object.values(santri).every(value => text().includes(value)), 'Profile must retain identity and allow rescan');
  check(!el('form') && !el('input') && !el('video'), 'Profile must stay read-only');
  click('Tambah pakaian');
  await until(() => el('form select')?.value === 'skirt', 'Add again must pick available category');
  check(!el('option[value="shirt"]'), 'Full category must be hidden, not disabled');
  check(quantity().max === '30' && quantity().value === '1' && details().every(input => input.value === ''), 'Uncapped category must start blank and allow up to 30');
  setInput(quantity(), '31');
  click('Simpan');
  check(writes.length === 2, 'Uncapped batch must not submit 31 items');
  setInput(quantity(), '1');
  click('Simpan');
  await until(() => text().includes('5 item'), 'Second save did not update count');
  check(document.querySelectorAll('article:has(h4)').length === 2 && scans === 1, 'Each category needs its own card under the same scan');
  click('Tambah pakaian');
  await until(() => button('Kembali ke profil'), 'Additional entry did not open');
  setInput(details()[0], 'Draf tertunda');
  click('Kembali ke profil');
  await until(() => !el('form') && text().includes('5 item'), 'Back must leave saved items intact');
  check(writes.length === 3, 'Back must not write another item');
  click('Tambah pakaian');
  await until(() => details()[0]?.value === 'Draf tertunda', 'Returning to form must preserve draft');
  el('form').requestSubmit();
  el('form').requestSubmit();
  await until(() => finishStaleSave, 'Pending batch did not start');
  check(writes.length === 4, 'Double submit in one tick must send only one POST');
  revoke = true;
  document.dispatchEvent(new Event('visibilitychange'));
  await until(() => el('input[type="file"]') && !el('input[type="file"]').disabled, 'Revoked grant did not reopen scanner');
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
  const before = lists;
  finishStaleSave();
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  check(lists === before && quantity()?.value === '1' && details().every(input => input.value === ''), 'Old save must not replace fresh form or reload old inventory');
  check(text().includes('Santri Kedua') && !text().includes('Draf tertunda'), 'Drafts must stay scoped to the scanned student');
}

export { flow };
`;

test('Wali batch saves three distinct rows, replays safely and isolates the scanned student', { skip: chrome ? false : 'Set CHROME_BIN to test in Chrome' }, async () => {
  const scratch = await mkdtemp(join(process.env.TMPDIR || tmpdir(), 'wali-flow-'));
  let complete;
  const result = new Promise(resolve => { complete = resolve; });
  let vite, browser, exited, timer;
  try {
    const fixture = '/wali-browser-fixture.js';
    vite = await createServer({
      configFile: false, logLevel: 'error', cacheDir: join(scratch, 'vite'),
      server: { host: '127.0.0.1', port: 0, ws: false, hmr: false },
      optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-dev-runtime', 'lucide-react', 'jsqr'] },
      plugins: [tailwindcss(), {
        name: 'wali-browser-fixture',
        resolveId: source => source === fixture ? fixture : null,
        load: source => source === fixture ? entry : null,
        configureServer(server) {
          server.middlewares.use('/__wali', (_req, res) => {
            res.setHeader('Content-Type', 'text/html');
            res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><main style="width:min(100%,390px)"></main><script type="module">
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
    ], { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    browser.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-2000); });
    exited = once(browser, 'close');
    assert.equal(await Promise.race([
      result, exited.then(([code]) => `Chrome exited early: ${code}`),
      new Promise(resolve => { timer = setTimeout(() => resolve('Chrome did not finish flow: ' + stderr), 75_000); }),
    ]), 'PASS');
  } finally {
    clearTimeout(timer);
    browser?.kill();
    await Promise.allSettled([exited, vite?.close()]);
    await rm(scratch, { recursive: true, force: true });
  }
});
