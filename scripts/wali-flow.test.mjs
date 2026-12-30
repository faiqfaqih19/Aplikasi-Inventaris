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


// Potongan JS peramban yang dipakai semua skenario.
const prelude = `
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { WaliEntry } from '/src/components/WaliEntry.tsx';
import '/src/styles.css';

const check = (value, message) => { if (!value) throw new Error(message); };
const el = selector => document.querySelector(selector);
const text = () => el('main').textContent;
const button = label => [...document.querySelectorAll('button')].find(node => (node.textContent.trim() === label || (label === "Simpan" && /^Simpan [0-9]+ /.test(node.textContent))));
const click = label => { const node = button(label); check(node && !node.disabled, 'Missing enabled button: ' + label); node.click(); };
const setInput = (node, value) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(node, value);
  node.dispatchEvent(new Event('input', { bubbles: true }));
};
async function until(condition, message) {
  for (let i = 0; i < 100; i++) {
    if (condition()) return;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw new Error(message + ' [' + (el('.wali-scanner-status')?.textContent ?? text()) + ']');
}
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
`;

const entry = prelude + `
const quantity = () => el('form input[type="number"]');
const details = () => [...document.querySelectorAll('form input:not([type="number"])')];
const entries = [
  { warna: 'Hijau', motif: 'Polos', ciri_khusus: 'Saku kiri' },
  { warna: 'Biru', motif: 'Garis', ciri_khusus: 'Kancing kayu' },
  { warna: 'Merah', motif: 'Kotak', ciri_khusus: 'Jahitan putih' },
];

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

async function flow() {
  createRoot(el('main')).render(createElement(WaliEntry, { api }));
  await until(() => el('video') && el('input[type="file"]') && !el('input[type="file"]').disabled, 'Scanner missing');
  check(!el('form') && !el('input[type="text"]') && !scans && !lists, 'No data or manual entry before scan');
  await scanFromGallery();
  await until(() => scans || el('.wali-scanner-status')?.textContent.includes('Kode tidak terbaca'), 'No QR scan request');
  check(scans === 1, 'Gallery QR did not decode: ' + text());
  await until(() => el('.clothing-rules'), 'Successful scan must open guide first');
  check(!el('form') && !el('input[type="file"]'), 'Guide must not expose entry or photo controls');
  check(!button('Pindai QR santri lain') && !/Pindai QR santri lain/.test(text()), 'Guide must not offer scanning another student');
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
  await until(() => text().includes('4 pakaian') && values.every(value => text().includes(value)), 'Batch save must open profile with all current cards');
  check(text().includes('3 pakaian tercatat.') && writes.length === 2, 'Successful retry must report its count and send only one POST');
  check(!button('Pindai QR santri lain') && text().includes('Untuk memindai santri lain, keluar lalu masuk lagi.') && Object.values(santri).every(value => text().includes(value)), 'Profile must retain identity but offer no way to scan another student');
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
  await until(() => text().includes('5 pakaian'), 'Second save did not update count');
  check(document.querySelectorAll('article:has(h4)').length === 2 && scans === 1, 'Each category needs its own card under the same scan');
  click('Tambah pakaian');
  await until(() => button('Kembali ke profil'), 'Additional entry did not open');
  setInput(details()[0], 'Draf tertunda');
  click('Kembali ke profil');
  await until(() => !el('form') && text().includes('5 pakaian'), 'Back must leave saved items intact');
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


const editEntry = prelude + `
const santri = { nama: 'Santri Uji', kelas: '7A', kode: 'T-0042', kamar: 'Kamar Uji' };
const kategori = [
  { id: 'shirt', nama: 'Kemeja Uji', batas_jumlah: 2, terisi: 2 },
  { id: 'skirt', nama: 'Rok Uji', batas_jumlah: null, terisi: 1 },
];
const names = { shirt: 'Kemeja Uji', skirt: 'Rok Uji' };
const store = {
  shirt: [
    { id: 'a1', warna: 'Putih', motif: 'Polos', ciri_khusus: 'Saku kiri', status: 'aktif', punya_foto: false },
    { id: 'a2', warna: 'Biru', motif: null, ciri_khusus: null, status: 'aktif', punya_foto: true },
    { id: 'a3', warna: 'Krem', motif: null, ciri_khusus: null, status: 'diarsipkan', punya_foto: false },
  ],
  skirt: [{ id: 'b1', warna: 'Hitam', motif: null, ciri_khusus: null, status: 'aktif', punya_foto: false }],
};
const calls = [];
let failEdit = true;
let expireEdit = false;
let failDelete = false;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const api = async (path, options) => {
  const body = JSON.parse(options.body);
  check(options.method === 'POST', 'Wali API must use POST');
  if (path === '/api/wali/scan') return { grant: 'WG1-1', expires_in: 600, santri, kategori };
  check(body.grant === 'WG1-1', 'Use only current scan grant');
  if (path === '/api/wali/pakaian') {
    return { groups: Object.entries(store).filter(([, rows]) => rows.length).map(([id, rows]) => ({ kategori_id: id, nama: names[id], items: structuredClone(rows) })) };
  }
  calls.push({ path, body });
  await sleep(60);
  if (path === '/api/wali/pakaian/ubah') {
    check(Object.keys(body).sort().join() === 'ciri_khusus,grant,motif,pakaian_id,warna' && ['warna', 'motif', 'ciri_khusus'].every(key => typeof body[key] === 'string'), 'Edit must send all three strings');
    if (expireEdit) throw new Error('Pindai ulang QR santri untuk melanjutkan.');
    if (failEdit) { failEdit = false; throw new Error('Jaringan putus'); }
  } else {
    check(path === '/api/wali/pakaian/hapus' && Object.keys(body).sort().join() === 'grant,pakaian_id', 'Unexpected request: ' + path);
    if (failDelete) { failDelete = false; throw new Error('Pakaian tidak ditemukan.'); }
  }
  const found = Object.values(store).flat().find(item => item.id === body.pakaian_id);
  if (!found) throw new Error('Pakaian tidak ditemukan.');
  if (path.endsWith('/ubah')) {
    Object.assign(found, { warna: body.warna, motif: body.motif || null, ciri_khusus: body.ciri_khusus || null });
    return { id: found.id, warna: found.warna, motif: found.motif, ciri_khusus: found.ciri_khusus };
  }
  if (found.punya_foto) throw new Error('Pakaian ini sudah difoto musyrifah. Hubungi musyrifah untuk menghapusnya.');
  for (const key of Object.keys(store)) store[key] = store[key].filter(item => item !== found);
  return { id: found.id, deleted: true };
};

const act = name => [...document.querySelectorAll('button')].find(node => node.getAttribute('aria-label') === name);
const plain = (scope, label) => [...scope.querySelectorAll('button')].find(node => node.textContent.trim() === label);
const card = word => [...document.querySelectorAll('article li')].find(node => node.textContent.includes(word));
const tall = node => { const box = node.getBoundingClientRect(); return box.height >= 44 && box.width >= 44; };
const fits = () => document.documentElement.scrollWidth <= innerWidth && el('main').scrollWidth <= 390;
const fields = scope => [...scope.querySelectorAll('form input')];

async function flow() {
  createRoot(el('main')).render(createElement(WaliEntry, { api }));
  await until(() => el('input[type="file"]') && !el('input[type="file"]').disabled, 'Scanner missing');
  await scanFromGallery();
  await until(() => el('.clothing-rules'), 'Successful scan must open guide first');
  check(!button('Pindai QR santri lain') && !/Pindai QR santri lain/.test(text()), 'Guide must not offer scanning another student');
  while (button('Selanjutnya')) {
    const step = el('[data-guide-step]')?.dataset.guideStep;
    click('Selanjutnya');
    await until(() => el('[data-guide-step]')?.dataset.guideStep !== step, 'Guide must change pages');
  }
  await finishGuide();
  await until(() => el('form select'), 'Guide did not open item form');
  click('Kembali ke profil');
  await until(() => !el('form') && text().includes('4 pakaian'), 'Profile must list all four items');

  check(!button('Pindai QR santri lain') && !/Pindai QR santri lain/.test(text()), 'Profile must not offer scanning another student');
  check(text().includes('Untuk memindai santri lain, keluar lalu masuk lagi.'), 'Profile must explain how to change student');

  const edit = act('Ubah Kemeja Uji warna Putih');
  const del = act('Hapus Kemeja Uji warna Putih');
  check(edit && del && !edit.disabled && !del.disabled, 'Active item needs enabled Ubah and Hapus with category and colour in aria-label');
  check(edit.textContent.trim() === 'Ubah' && del.textContent.trim() === 'Hapus', 'Visible labels must be Ubah and Hapus');
  check(fits(), 'Profile must not overflow 390px');
  const buttons = [...document.querySelectorAll('article li button')].filter(node => !node.closest('dialog'));
  check(buttons.length === 6 && buttons.every(tall), 'Touch targets must be at least 44px: ' + buttons.map(node => node.getBoundingClientRect().height).join());
  check(!card('Krem').querySelector('button'), 'Archived item must have no buttons');
  check(card('Krem').textContent.includes('Diarsipkan'), 'Archived item stays listed');

  const photo = act('Hapus Kemeja Uji warna Biru');
  check(photo && photo.disabled && card('Biru').textContent.includes('Sudah difoto musyrifah, tidak dapat dihapus wali.'), 'Photographed item must show disabled Hapus with reason');
  check(photo.getAttribute('aria-describedby') && document.getElementById(photo.getAttribute('aria-describedby'))?.textContent.includes('Sudah difoto'), 'Disabled Hapus must point at the reason');
  photo.click();
  check(!el('dialog[open]') && !calls.length, 'Disabled Hapus must do nothing');

  // Ubah: nilai awal, gagal mempertahankan isian, kirim ganda sekali, sukses menampilkan nilai baru.
  edit.click();
  await until(() => card('Putih').querySelector('form'), 'Ubah must open inline form');
  const row = card('Putih');
  check(fields(row).map(node => node.value).join('|') === 'Putih|Polos|Saku kiri', 'Edit form must start from item values');
  check(['Simpan', 'Batal'].every(label => plain(row, label) && tall(plain(row, label))), 'Simpan and Batal need 44px touch targets');
  check(fields(row).every(node => node.getBoundingClientRect().height >= 40) && fits(), 'Edit form must fit 390px without overflow');
  setInput(fields(row)[0], 'Merah');
  setInput(fields(row)[1], '');
  plain(row, 'Simpan').click();
  await until(() => text().includes('Jaringan putus'), 'Edit error must be shown');
  check(calls.length === 1 && fields(card('Putih')).map(node => node.value).join('|') === 'Merah||Saku kiri', 'Failed edit must keep the typed values');
  card('Putih').querySelector('form').requestSubmit();
  card('Putih').querySelector('form').requestSubmit();
  await until(() => !card('Merah')?.querySelector('form') && card('Merah'), 'Edit success must close form and show new value');
  check(calls.length === 2 && calls[1].body.warna === 'Merah' && calls[1].body.motif === '' && calls[1].body.ciri_khusus === 'Saku kiri' && calls[1].body.pakaian_id === 'a1', 'Double submit must send once with all three keys');
  check(!text().includes('Polos') && text().includes('Saku kiri'), 'List must show reloaded values');
  check(text().includes('Perubahan tersimpan.'), 'Edit success must be announced');

  // Batal tidak mengirim apa pun.
  act('Ubah Rok Uji warna Hitam').click();
  await until(() => card('Hitam').querySelector('form'), 'Second form must open');
  setInput(fields(card('Hitam'))[0], 'Ungu');
  plain(card('Hitam'), 'Batal').click();
  await until(() => !card('Hitam').querySelector('form'), 'Batal must close the form');
  check(calls.length === 2 && card('Hitam'), 'Batal must not send and must keep the old value');

  // Hapus: konfirmasi, Batal, lalu Ya, Hapus dengan klik ganda.
  act('Hapus Kemeja Uji warna Merah').click();
  await until(() => el('dialog[open]'), 'Hapus must ask for confirmation');
  const dialog = el('dialog[open]');
  check(dialog.matches(':modal') && dialog.textContent.includes('Kemeja Uji') && dialog.textContent.includes('Merah'), 'Confirmation must name category and colour');
  check(plain(dialog, 'Batal') && plain(dialog, 'Ya, Hapus') && tall(plain(dialog, 'Batal')) && tall(plain(dialog, 'Ya, Hapus')), 'Confirmation needs Batal and Ya, Hapus at 44px');
  check(calls.length === 2, 'Confirmation alone must not send');
  plain(dialog, 'Batal').click();
  await until(() => !el('dialog[open]'), 'Batal must close the dialog');
  check(calls.length === 2 && card('Merah'), 'Batal in dialog must not send or remove');
  act('Hapus Kemeja Uji warna Merah').click();
  await until(() => el('dialog[open]'), 'Hapus must reopen');
  const yes = plain(el('dialog[open]'), 'Ya, Hapus');
  yes.click();
  yes.click();
  await until(() => !card('Merah') && text().includes('Pakaian dihapus.'), 'Deleted card must disappear');
  check(calls.length === 3 && calls[2].path === '/api/wali/pakaian/hapus' && calls[2].body.pakaian_id === 'a1', 'Double click must send exactly one delete');
  check(text().includes('3 pakaian'), 'Count must drop after delete');

  // Kuota turun: kategori penuh muncul lagi.
  click('Tambah pakaian');
  await until(() => el('form select'), 'Form must open');
  check(el('option[value="shirt"]') && !el('option[value="shirt"]').disabled, 'Category freed by delete must be selectable again');
  check(el('option[value="shirt"]').textContent.includes('1 tercatat'), 'Quota label must drop: ' + el('option[value="shirt"]').textContent);
  click('Kembali ke profil');
  await until(() => !el('form') && act('Ubah Rok Uji warna Hitam'), 'Back to profile');

  // Kesalahan server saat hapus: pesan ditampilkan, kartu dan kuota tetap.
  failDelete = true;
  act('Hapus Rok Uji warna Hitam').click();
  await until(() => el('dialog[open]'), 'Hapus must ask again');
  plain(el('dialog[open]'), 'Ya, Hapus').click();
  await until(() => el('dialog[open]')?.textContent.includes('Pakaian tidak ditemukan.'), 'Delete error must be shown in the dialog');
  plain(el('dialog[open]'), 'Batal').click();
  await until(() => !el('dialog[open]'), 'Dialog must close');
  check(card('Hitam') && calls.length === 4, 'Failed delete must keep the card');
  // Grant habis saat ubah: kembali ke pemindai.
  expireEdit = true;
  act('Ubah Rok Uji warna Hitam').click();
  await until(() => card('Hitam').querySelector('form'), 'Form must open again');
  plain(card('Hitam'), 'Simpan').click();
  await until(() => el('input[type="file"]') && !el('input[type="file"]').disabled, 'Expired grant must return to scanner');
  check(text().includes('Pindai ulang QR santri untuk melanjutkan.') && !text().includes('Santri Uji') && !text().includes('Hitam'), 'Scanner must clear student data and explain');
}

export { flow };
`;

const lockedEntry = prelude + `
const lockedMessage = 'Akun ini sudah terkunci untuk satu santri. Keluar lalu masuk lagi untuk memindai santri lain.';
let scans = 0;
const api = async path => {
  check(path === '/api/wali/scan', 'Only scan may be called: ' + path);
  scans++;
  if (scans === 4) throw new TypeError('Failed to fetch');
  throw new Error([lockedMessage, 'QR tidak valid.', 'Terlalu banyak percobaan. Coba lagi nanti.'][scans - 1]);
};

async function flow() {
  createRoot(el('main')).render(createElement(WaliEntry, { api }));
  await until(() => el('input[type="file"]') && !el('input[type="file"]').disabled, 'Scanner missing');
  await scanFromGallery();
  await until(() => el('.wali-scanner-status')?.textContent === lockedMessage, 'Locked rejection must show the server message as is');
  check(scans === 1 && !el('.clothing-rules') && !el('form'), 'Rejected scan must stay on scanner');
  check(!/Error|403|undefined/.test(text()), 'No technical error text: ' + text());
  for (const expected of ['QR tidak valid.', 'Terlalu banyak percobaan. Coba lagi nanti.', 'QR belum dapat diperiksa. Periksa koneksi internet, lalu pindai lagi.']) {
    await scanFromGallery();
    await until(() => el('.wali-scanner-status').textContent === expected, expected);
    check(!el('input[type=file]').disabled && el('.wali-scanner-gallery').getBoundingClientRect().width > 0, 'Galeri harus tersedia');
  }
}

export { flow };
`;


const keepEntry = prelude + `
const kategori = [{ id: 'shirt', nama: 'Kemeja Uji', batas_jumlah: null, terisi: 0 }];
const details = () => [...document.querySelectorAll('form input:not([type="number"])')];
const intervals = [];
const realInterval = window.setInterval;
window.setInterval = (fn, ms, ...rest) => { if (ms === 30000) intervals.push(fn); return realInterval(fn, ms, ...rest); };
const tick = () => intervals.at(-1)();
const pause = () => new Promise(resolve => setTimeout(resolve, 80));
let scans = 0;
let ttl = 600;
let kode = 'T-0042';
let revoked = '';
let loseReply = true;
const recorded = new Map();
const inputs = [];
const api = async (path, options) => {
  const body = JSON.parse(options.body);
  if (path === '/api/wali/scan') return { grant: 'WG1-' + ++scans, expires_in: ttl, santri: { nama: 'Santri ' + kode, kelas: '7A', kode }, kategori: structuredClone(kategori) };
  if (body.grant === revoked) throw new Error('Pindai ulang QR santri untuk melanjutkan.');
  if (path === '/api/wali/pakaian') return { groups: [] };
  inputs.push(body);
  body.items.forEach(item => recorded.set(item.request_id, item));
  if (loseReply) { loseReply = false; throw new TypeError('Failed to fetch'); }
  return { count: body.items.length };
};
async function openForm() {
  await scanFromGallery();
  await until(() => el('.clothing-rules'), 'Scan must open guide');
  while (button('Selanjutnya')) {
    const step = el('[data-guide-step]')?.dataset.guideStep;
    click('Selanjutnya');
    await until(() => el('[data-guide-step]')?.dataset.guideStep !== step, 'Guide must change pages');
  }
  click('Lanjut ke input pakaian');
  await until(() => el('form') || el('dialog[open]'), 'Form or reminder must open');
  if (el('dialog[open]')) click('Saya mengerti');
  await until(() => el('form select'), 'Form must open');
}
async function expire() {
  revoked = 'WG1-' + scans;
  tick();
  await until(() => el('input[type="file"]') && !el('input[type="file"]').disabled, 'Ended grant must return to scanner');
  check(!text().includes('Santri T-') && !el('form'), 'Scanner must not show student data');
}

async function flow() {
  let root = createRoot(el('main'));
  root.render(createElement(WaliEntry, { api }));
  await until(() => el('input[type="file"]') && !el('input[type="file"]').disabled, 'Scanner missing');
  ttl = 200;
  await openForm();

  // Tanpa aktivitas sejak izin diberikan, izin tidak diperpanjang; dengan aktivitas, diperpanjang tanpa mengganggu isian.
  root.unmount();
  sessionStorage.clear();
  root = createRoot(el('main'));
  root.render(createElement(WaliEntry, { api }));
  await until(() => el('input[type="file"]') && !el('input[type="file"]').disabled, 'Scanner missing after remount');
  await scanFromGallery();
  await until(() => el('.clothing-rules'), 'Guide missing');
  check(scans === 2, 'Two scans expected');
  await pause();
  tick();
  await pause();
  check(scans === 2, 'Idle grant must not be renewed');
  while (button('Selanjutnya')) {
    const step = el('[data-guide-step]').dataset.guideStep;
    click('Selanjutnya');
    await until(() => el('[data-guide-step]')?.dataset.guideStep !== step, 'Guide must change pages');
  }
  click('Lanjut ke input pakaian');
  await until(() => el('form') || el('dialog[open]'), 'Form missing');
  if (el('dialog[open]')) click('Saya mengerti');
  await until(() => details().length === 3, 'Form missing');
  setInput(details()[0], 'Hijau');
  ttl = 600;
  tick();
  await until(() => scans === 3, 'Active grant must be renewed');
  await pause();
  check(details()[0]?.value === 'Hijau', 'Renewal must not disturb the form');
  tick();
  await pause();
  check(scans === 3, 'Fresh grant must not be renewed again');

  // Balasan simpan hilang, lalu izin berakhir: isian kembali dan ID permintaan dipakai lagi, jadi tidak ganda.
  click('Simpan');
  await until(() => text().includes('Data belum dapat dikonfirmasi.'), 'Lost reply must be reported');
  check(inputs[0].grant === 'WG1-3', 'Save must use renewed grant');
  await expire();
  await openForm();
  check(details()[0].value === 'Hijau' && text().includes('Isian yang belum disimpan sudah dikembalikan.'), 'Same student must get the draft back');
  click('Simpan');
  await until(() => text().includes('1 pakaian tercatat.'), 'Retry must succeed');
  check(inputs.length === 2 && recorded.size === 1, 'Retry after rescan must not create duplicates');

  // Isian yang sudah tersimpan tidak kembali; santri lain tidak melihat isian santri ini.
  await expire();
  await openForm();
  check(details()[0].value === '' && !text().includes('sudah dikembalikan'), 'Saved draft must be gone');
  setInput(details()[0], 'Merah');
  await pause();
  await expire();
  kode = 'T-0099';
  await openForm();
  check(details()[0].value === '' && !text().includes('sudah dikembalikan'), 'Another student must not see the draft');

  // Tombol Kembali atau muat ulang memasang komponen dari awal.
  root.unmount();
  kode = 'T-0042';
  root = createRoot(el('main'));
  root.render(createElement(WaliEntry, { api }));
  await until(() => el('input[type="file"]') && !el('input[type="file"]').disabled, 'Scanner missing after reload');
  await openForm();
  check(details()[0].value === 'Merah', 'Draft must survive a remount');
}

export { flow };
`;


async function inChrome(entrySource, width) {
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
        load: source => source === fixture ? entrySource : null,
        configureServer(server) {
          server.middlewares.use('/__screen', (_req, res) => {
            res.setHeader('Content-Type', 'text/html');
            res.end(`<iframe style="border:0;width:${width}px;height:800px" src="/__wali"></iframe>`);
          });
          server.middlewares.use('/__wali', (_req, res) => {
            res.setHeader('Content-Type', 'text/html');
            res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><main style="width:min(100%,${width ?? 390}px)"></main><script type="module">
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
      '--user-data-dir=' + join(scratch, 'profile'), `http://127.0.0.1:${vite.httpServer.address().port}/${width ? "__screen" : "__wali"}`,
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
}

const skip = chrome ? false : 'Set CHROME_BIN to test in Chrome';
test('Wali batch saves three distinct rows, replays safely and isolates the scanned student', { skip }, () => inChrome(entry));
test('Wali edits and deletes own clothing with confirmation, quota refresh and no way to scan another student', { skip }, () => inChrome(editEntry));
test('Wali scan rejected for another student shows the server message on the scanner', { skip }, () => inChrome(lockedEntry));
test('Wali draft survives grant end, rescan and remount without duplicates, and an active grant is renewed', { skip }, () => inChrome(keepEntry));
const mobileAudit = prelude + `
export async function flow() {
  const failures = [];
  const expect = (ok, msg) => { if (!ok) failures.push(msg); };
  const size = (...nodes) => { for (const node of nodes) {
    const {width, height} = node.getBoundingClientRect();
    expect(width >= 44 && height >= 44, (node.textContent.trim().slice(0,24) || node.tagName) + ': ' + width + '×' + height);
  }};
  const gap = (a,b) => { const x=a.getBoundingClientRect(), y=b.getBoundingClientRect();
    if (x.bottom > y.top) expect(y.left-x.right >= 8, 'Jarak tombol: ' + (y.left-x.right)); };
  const font = (selector,min) => { const px=parseFloat(getComputedStyle(el(selector)).fontSize); expect(px>=min, selector + ': ' + px); };
  const api = async path => path.endsWith('/scan') ? { grant:'g', expires_in:600, santri:{nama:'Uji'}, kategori:[{id:'k',nama:'Gamis',terisi:1,batas_jumlah:5}] }
    : path.endsWith('/pakaian') ? {groups:[{nama:'Gamis',kategori_id:'k',items:[{id:'1',warna:'Biru',status:'aktif'}]}]}
    : Promise.reject(new TypeError('Failed to fetch'));
  const main = el('main');
  main.className = 'p-4';
  createRoot(main).render(createElement(ReactHost));
  function ReactHost() { return [createElement('header',{key:'header'},createElement('h1',{className:'text-xl font-bold'},'Wali')),createElement(WaliEntry,{key:'entry',api,startPaused:true})]; }
  await until(() => el('.wali-scanner-gallery'), 'Pemindai');
  size(el('.wali-scanner-off button'),el('.wali-scanner-gallery'));
  await scanFromGallery();
  for (const step of [1,2,3]) {
    await until(() => el('[data-guide-step]')?.dataset.guideStep === String(step), 'Bagian '+step);
    const next = button(step===3 ? 'Lanjut ke input pakaian' : 'Selanjutnya');
    size(next); if(step>1) { size(button('Kembali')); gap(button('Kembali'),next); }
    const hint='Gulir ke bawah, lalu ketuk '+next.textContent.trim();
    expect(el('.clothing-rules header').textContent.includes(hint),hint);
    font('.rules-banner small',12); font('.clothing-rules header small',12); font('.clothing-rules h3',16);
    if(step===3) size(el('summary'));
    next.click();
  }
  await until(() => el('dialog[open]'), 'Pengingat'); size(button('Saya mengerti')); click('Saya mengerti');
  await until(() => el('form select'), 'Form'); font('h1',22); font('#wali-title',18);
  size(el('select'),...document.querySelectorAll('form input'),button('Simpan'),button('Kembali ke profil'));
  gap(button('Simpan'),button('Kembali ke profil'));
  expect(el('form').textContent.includes('setiap pakaian'),'Instruksi setiap pakaian');
  click('Simpan'); await until(() => el('form [role=alert]').textContent, 'Galat simpan');
  const offline = node => expect(node.textContent.includes('Periksa koneksi internet') && !node.textContent.includes('Failed to fetch'),node.textContent);
  offline(el('form [role=alert]')); click('Kembali ke profil');
  await until(() => button('Ubah'), 'Profil'); size(button('Tambah pakaian'));
  expect(text().includes('1 pakaian') && !/1 item/.test(text()),'Ringkasan 1 pakaian');
  click('Ubah'); await until(() => el('li form'), 'Form ubah'); click('Simpan');
  await until(() => el('li form [role=alert]'), 'Galat ubah'); offline(el('li form [role=alert]')); click('Batal');
  await until(() => button('Hapus'), 'Hapus'); click('Hapus'); await until(() => el('dialog[open]'), 'Konfirmasi'); click('Ya, Hapus');
  await until(() => el('dialog[open] [role=alert]'), 'Galat hapus'); offline(el('dialog[open] [role=alert]'));
  check(!failures.length,innerWidth+'px: '+failures.join('; '));
}
`;
for (const width of [360,390,430]) test('Audit wali pada '+width+'px', {skip}, () => inChrome(mobileAudit,width));
