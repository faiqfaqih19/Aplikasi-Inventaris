import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

async function load() {
  const vite = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, appType: 'custom', logLevel: 'silent' });
  const mod = await vite.ssrLoadModule('/src/components/WaliEntry.tsx');
  return { mod, close: () => vite.close() };
}

const groupsA = [
  { kategori_id: 'k1', nama: 'Baju Koko', items: [
    { warna: 'Putih', motif: 'Polos', ciri_khusus: 'Nama di kerah', status: 'aktif', sumber: 'wali' },
    { warna: 'Krem', motif: null, ciri_khusus: null, status: 'diarsipkan', sumber: 'petugas' },
  ] },
  { kategori_id: 'k2', nama: 'Sarung', items: [{ warna: 'Biru <b>', motif: 'Kotak', ciri_khusus: null, status: 'aktif', sumber: 'petugas' }] },
];
const groupsB = [{ kategori_id: 'k1', nama: 'Baju Koko', items: [{ warna: 'Hitam', motif: null, ciri_khusus: 'Sobek kecil', status: 'aktif', sumber: 'wali' }] }];
const view = (over) => ({ status: 'ready', groups: [], message: '', ...over });
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const result = (groups) => ({ santri: { nama: 'X', kelas: '1' }, groups });

test('cards group entries by category with archived clearly labelled', async () => {
  const { mod, close } = await load();
  try {
    const html = renderToStaticMarkup(createElement(mod.WaliCards, { view: view({ groups: groupsA }), onRetry: () => {} }));
    assert.match(html, /Baju Koko/);
    assert.match(html, /Sarung/);
    for (const text of ['Putih', 'Polos', 'Nama di kerah', 'Krem', 'Kotak']) assert.ok(html.includes(text), text);
    assert.equal((html.match(/Diarsipkan/g) ?? []).length, 1, 'only the archived entry is labelled');
    assert.ok((html.match(/>Aktif</g) ?? []).length >= 2);
    assert.match(html, /grid[^"]*sm:grid-cols-2/, 'responsive card grid');
    assert.ok(html.includes('Biru &lt;b&gt;') && !html.includes('<b>'), 'text is escaped');
    assert.doesNotMatch(html, /<input|<select|<video|<img|href=|storage|r2_key/i);
  } finally { await close(); }
});

test('empty, loading and error states', async () => {
  const { mod, close } = await load();
  try {
    const render = (v) => renderToStaticMarkup(createElement(mod.WaliCards, { view: v, onRetry: () => {} }));
    assert.match(render(view({ groups: [] })), /Belum ada pakaian tercatat/);
    assert.match(render(view({ status: 'loading' })), /role="status"[^>]*>[^<]*Memuat/);
    const err = render(view({ status: 'error', message: 'Jaringan putus' }));
    assert.match(err, /role="alert"/);
    assert.match(err, /Jaringan putus/);
    assert.match(err, /<button[^>]*>Coba lagi<\/button>/);
    assert.equal(render(view({ status: 'idle' })), '');
  } finally { await close(); }
});

test('list controller sends only the grant and fills groups', async () => {
  const { mod, close } = await load();
  try {
    const calls = [];
    const list = mod.createWaliList(async (path, init) => { calls.push([path, JSON.parse(init.body)]); return result(groupsA); });
    assert.equal(list.get().status, 'idle');
    await list.load('WG1-a');
    assert.deepEqual(calls, [['/api/wali/pakaian', { grant: 'WG1-a' }]]);
    assert.equal(list.get().status, 'ready');
    assert.deepEqual(list.get().groups, groupsA);
  } finally { await close(); }
});

test('refresh after save shows the new entry', async () => {
  const { mod, close } = await load();
  try {
    let data = groupsB;
    const list = mod.createWaliList(async () => result(data));
    await list.load('g');
    assert.equal(list.get().groups[0].items.length, 1);
    data = [{ ...groupsB[0], items: [...groupsB[0].items, { warna: 'Merah', motif: null, ciri_khusus: null, status: 'aktif', sumber: 'wali' }] }];
    await list.load('g');
    assert.equal(list.get().groups[0].items.length, 2);
  } finally { await close(); }
});

test('switching pupil clears the list and ignores late answers for the old pupil', async () => {
  const { mod, close } = await load();
  try {
    const slow = deferred();
    const list = mod.createWaliList((_, init) => (JSON.parse(init.body).grant === 'old' ? slow.promise : Promise.resolve(result(groupsB))));
    const first = list.load('old');
    list.clear();
    assert.deepEqual(list.get(), { status: 'idle', groups: [], message: '' });
    await list.load('new');
    slow.resolve(result(groupsA));
    await first;
    assert.deepEqual(list.get().groups, groupsB, 'old pupil must not overwrite the new one');
    list.clear();
    const late = list.load('old');
    list.clear();
    await late;
    assert.equal(list.get().status, 'idle');
  } finally { await close(); }
});

test('expired or revoked grant empties the list and flags expiry; other errors allow retry', async () => {
  const { mod, close } = await load();
  try {
    let mode = 'ok';
    const list = mod.createWaliList(async () => {
      if (mode === 'expired') throw new Error('Pindai ulang QR santri untuk melanjutkan.');
      if (mode === 'offline') throw new TypeError('Load failed');
      if (mode === 'down') throw new Error('Jaringan putus');
      return result(groupsA);
    });
    await list.load('g');
    mode = 'expired';
    await list.load('g');
    assert.equal(list.get().status, 'expired');
    assert.deepEqual(list.get().groups, []);
    mode = 'ok';
    await list.load('g');
    mode = 'down';
    await list.load('g');
    assert.equal(list.get().status, 'error');
    assert.equal(list.get().message, 'Jaringan putus');
    mode = 'offline';
    await list.load('g');
    assert.match(list.get().message, /Periksa koneksi internet/);
    mode = 'ok';
    await list.load('g');
    assert.equal(list.get().status, 'ready');
  } finally { await close(); }
});

test('wali entry still starts with scan only', async () => {
  const { mod, close } = await load();
  try {
    const html = renderToStaticMarkup(createElement(mod.WaliEntry, { api: () => assert.fail('No request before scan') }));
    assert.match(html, /<video\b/);
    assert.match(html, /<input\b[^>]*type="file"/);
    assert.match(html, /galeri/i);
    assert.doesNotMatch(html, /<select|<form|type="text"|Belum ada pakaian/);
  } finally { await close(); }
});
