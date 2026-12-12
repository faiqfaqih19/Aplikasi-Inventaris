import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'vite';

async function load() {
  const vite = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, appType: 'custom', logLevel: 'silent' });
  const mod = await vite.ssrLoadModule('/worker/clothing-match.ts');
  return { mod, close: () => vite.close() };
}

const santri = '3f0c9a1e-6b2d-4c7a-9e1f-2a3b4c5d6e7f';
const otherSantri = '11111111-2222-4333-8444-555555555555';
const kat = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const row = (id, extra = {}) => ({ id, warna: 'Biru', status: 'aktif', sumber: 'wali', santri_id: santri, foto_pakaian: [], ...extra });

test('decideMatch: tanpa kandidat berarti buat baru', async () => {
  const { mod, close } = await load();
  try {
    assert.deepEqual(mod.decideMatch([], 'Biru'), { outcome: 'create' });
  } finally { await close(); }
});

test('decideMatch: tepat satu kandidat dengan warna AI sama dipasang otomatis', async () => {
  const { mod, close } = await load();
  try {
    const c = [{ id: 'a', warna: 'Biru' }, { id: 'b', warna: 'Merah' }];
    assert.deepEqual(mod.decideMatch(c, 'Biru'), { outcome: 'attached', pakaian_id: 'a' });
  } finally { await close(); }
});

test('decideMatch: ambigu, warna tak cocok, atau AI gagal tidak pernah auto-attach', async () => {
  const { mod, close } = await load();
  try {
    const dua = [{ id: 'a', warna: 'Biru' }, { id: 'b', warna: 'Biru' }];
    assert.deepEqual(mod.decideMatch(dua, 'Biru'), { outcome: 'choose', candidate_ids: ['a', 'b'] });
    const satu = [{ id: 'a', warna: 'Merah' }];
    assert.deepEqual(mod.decideMatch(satu, 'Biru'), { outcome: 'choose', candidate_ids: ['a'] });
    assert.deepEqual(mod.decideMatch(satu, null), { outcome: 'choose', candidate_ids: ['a'] });
  } finally { await close(); }
});

test('selectCandidates: hanya wali aktif tanpa foto milik santri yang dipilih', async () => {
  const { mod, close } = await load();
  try {
    const rows = [
      row('ok'),
      row('petugas', { sumber: 'petugas' }),
      row('sudah-foto', { foto_pakaian: [{ id: 'f1' }] }),
      row('nonaktif', { status: 'diarsipkan' }),
      row('santri-lain', { santri_id: otherSantri }),
    ];
    assert.deepEqual(mod.selectCandidates(rows, santri), [{ id: 'ok', warna: 'Biru', kategori: null, ciri_khusus: null }]);
  } finally { await close(); }
});

test('parseUuid dan requireMatchRole: hanya admin/musyrifah, ID harus UUID', async () => {
  const { mod, close } = await load();
  try {
    assert.equal(mod.parseUuid('not-a-uuid'), null);
    assert.equal(mod.parseUuid(santri.toUpperCase()), santri);
    mod.requireMatchRole({ role: 'admin' });
    mod.requireMatchRole({ role: 'musyrifah' });
    for (const role of ['koordinator', 'wali']) {
      assert.throws(() => mod.requireMatchRole({ role }), { status: 403 });
    }
  } finally { await close(); }
});

test('phaseClothingMatch: tanpa login ditolak 401 dan rute lain diabaikan', async () => {
  const { mod, close } = await load();
  try {
    const env = {};
    assert.equal(await mod.phaseClothingMatch(new Request('https://x/api/pakaian'), '/api/pakaian', env), null);
    const res = await mod.phaseClothingMatch(new Request('https://x/api/clothing-match/analyze', { method: 'POST' }), '/api/clothing-match/analyze', env);
    assert.equal(res.status, 401);
    assert.equal(res.headers.get('content-type')?.includes('application/json'), true);
  } finally { await close(); }
});

test('classifyWarnaSafely: AI atau binding gagal menjadi null, bukan error', async () => {
  const { mod, close } = await load();
  try {
    const bytes = new Uint8Array([1, 2, 3]);
    assert.equal(await mod.classifyWarnaSafely({}, bytes), null);
    const env = {
      IMAGES: { input: () => { throw new Error('boom'); } },
      AI: { run: async () => ({}) },
    };
    assert.equal(await mod.classifyWarnaSafely(env, bytes), null);
  } finally { await close(); }
});

test('optionalText memangkas dan membatasi panjang', async () => {
  const { mod, close } = await load();
  try {
    assert.equal(mod.optionalText('  ', 10), null);
    assert.equal(mod.optionalText(42, 10), null);
    assert.equal(mod.optionalText(' abcdef ', 3), 'abc');
  } finally { await close(); }
});

function fakeDb({ santriVisible = true, stagedStatus = 'pending', rpcFail = null } = {}) {
  const rpcs = [];
  const db = {
    from(table) {
      const q = {
        select() { return q; },
        eq() { return q; },
        maybeSingle: async () => ({ data: santriVisible && table === 'santri' ? { id: santri } : null, error: null }),
        then(resolve) { resolve({ data: [], error: null }); },
      };
      return q;
    },
    async rpc(name, args) {
      rpcs.push({ name, args });
      if (rpcFail && name === rpcFail.name) return { data: null, error: rpcFail.error };
      if (name === 'clothing_match_stage') {
        return { data: { staging_id: 's1', status: stagedStatus }, error: null };
      }
      return { data: { pakaian_id: 'p1', foto_id: 'f1', replayed: false }, error: null };
    },
  };
  return { db, rpcs };
}

async function sha(bytes) {
  const d = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
}

function analyzeRequest(bytes, headers = {}) {
  return new Request('https://x/api/clothing-match/analyze', {
    method: 'POST',
    headers: { 'content-type': 'image/webp', 'X-Santri-Id': santri, ...headers },
    body: bytes,
  });
}

test('analyze: santri di luar kamar ditolak 404 tanpa menyimpan foto', async () => {
  const { mod, close } = await load();
  try {
    const bytes = new Uint8Array([9, 9, 9]);
    let put = false;
    const { db, rpcs } = fakeDb({ santriVisible: false });
    const env = { PHOTOS: { put: async () => { put = true; }, head: async () => null, get: async () => null, delete: async () => {} } };
    await assert.rejects(mod.handleAnalyze(analyzeRequest(bytes, { 'X-Checksum': await sha(bytes) }), env, db), { status: 404 });
    assert.equal(put, false);
    assert.equal(rpcs.length, 0);
  } finally { await close(); }
});

test('analyze: checksum tidak cocok ditolak sebelum penyimpanan', async () => {
  const { mod, close } = await load();
  try {
    const bytes = new Uint8Array([9, 9, 9]);
    const { db } = fakeDb();
    const env = { PHOTOS: { put: async () => { throw new Error('should not put'); }, head: async () => null, get: async () => null, delete: async () => {} } };
    await assert.rejects(mod.handleAnalyze(analyzeRequest(bytes, { 'X-Checksum': 'a'.repeat(64) }), env, db), { status: 400 });
  } finally { await close(); }
});

test('analyze: tanpa kandidat langsung outcome create', async () => {
  const { mod, close } = await load();
  try {
    const bytes = new Uint8Array([7, 7]);
    const { db, rpcs } = fakeDb();
    const env = { PHOTOS: { put: async () => {}, head: async () => null, get: async () => null, delete: async () => {} } };
    const res = await mod.handleAnalyze(analyzeRequest(bytes, { 'X-Checksum': await sha(bytes) }), env, db);
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.data.outcome, 'create');
    assert.equal(rpcs[0].name, 'clothing_match_stage');
    assert.equal(rpcs[0].args.p_r2_key.startsWith(`santri/${santri}/clothing-match/`), true);
  } finally { await close(); }
});

test('commit: ID tidak valid dan mode tak dikenal ditolak 400', async () => {
  const { mod, close } = await load();
  try {
    const { db } = fakeDb();
    const post = (b) => new Request('https://x/api/clothing-match/commit', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
    await assert.rejects(mod.handleCommit(post({ staging_id: 'x', mode: 'attach' }), {}, db), { status: 400 });
    await assert.rejects(mod.handleCommit(post({ staging_id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', mode: 'overwrite' }), {}, db), { status: 400 });
    await assert.rejects(mod.handleCommit(post({ staging_id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', mode: 'create' }), {}, db), { status: 400 });
  } finally { await close(); }
});

test('commit create: batas kuota dari RPC diteruskan sebagai 409', async () => {
  const { mod, close } = await load();
  try {
    const { db } = fakeDb({ rpcFail: { name: 'clothing_match_commit', error: { code: 'P0001', message: 'Batas Gamis untuk santri ini 5 buah sudah tercapai.' } } });
    const req = new Request('https://x/api/clothing-match/commit', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ staging_id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', mode: 'create', kategori_id: kat, warna: 'Biru' }),
    });
    await assert.rejects(mod.handleCommit(req, {}, db), { status: 409, message: 'Batas Gamis untuk santri ini 5 buah sudah tercapai.' });
  } finally { await close(); }
});

test('commit attach: ulang setelah sukses mengembalikan replayed tanpa antre ulang', async () => {
  const { mod, close } = await load();
  try {
    const { db } = fakeDb();
    db.rpc = async () => ({ data: { pakaian_id: 'p1', foto_id: 'f1', replayed: true }, error: null });
    const req = new Request('https://x/api/clothing-match/commit', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ staging_id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', mode: 'attach', pakaian_id: kat }),
    });
    const res = await mod.handleCommit(req, {}, db);
    assert.equal(res.status, 200);
  } finally { await close(); }
});

// DB palsu dengan satu pakaian wali tanpa foto; AI menjawab warna lewat env.
function dbWithCandidates(rows, commit) {
  const { db, rpcs } = fakeDb();
  db.from = (table) => {
    const q = {
      select() { return q; }, eq() { return q; },
      maybeSingle: async () => ({ data: table === 'santri' ? { id: santri } : null, error: null }),
      then(resolve) { resolve({ data: rows, error: null }); },
    };
    return q;
  };
  const base = db.rpc;
  db.rpc = async (name, args) => (name === 'clothing_match_commit' && commit ? commit(args) : base(name, args));
  return { db, rpcs };
}
const wali = (id, warna) => ({ id, warna, ciri_khusus: null, kategori_pakaian: { nama: 'Gamis' }, status: 'aktif', sumber: 'wali', santri_id: santri, foto_pakaian: [] });
const envAi = (warna) => ({
  PHOTOS: { put: async () => {}, head: async () => null, get: async () => null, delete: async () => {} },
  IMAGES: { input: () => ({ transform: () => ({ output: async () => ({ response: () => new Response(new Uint8Array([1])) }) }) }) },
  AI: { run: async () => ({ choices: [{ message: { content: warna } }] }) },
});

test('analyze: satu kandidat dengan warna sama dipasang otomatis tanpa menimpa teks wali', async () => {
  const { mod, close } = await load();
  try {
    const bytes = new Uint8Array([5, 5]);
    const { db, rpcs } = dbWithCandidates([wali('p1', 'Biru')]);
    const res = await mod.handleAnalyze(analyzeRequest(bytes, { 'X-Checksum': await sha(bytes) }), { ...envAi('Biru'), DRIVE_SYNC: undefined }, db);
    const body = (await res.json()).data;
    assert.equal(body.outcome, 'attached');
    const commit = rpcs.find((r) => r.name === 'clothing_match_commit');
    assert.equal(commit.args.p_mode, 'attach');
    assert.equal(commit.args.p_pakaian_id, 'p1');
    assert.equal(commit.args.p_warna, null, 'attach tidak mengirim warna/ciri baru');
    assert.equal(commit.args.p_ciri, null);
  } finally { await close(); }
});

test('analyze: dua kandidat warna sama minta musyrifah memilih, tanpa commit', async () => {
  const { mod, close } = await load();
  try {
    const bytes = new Uint8Array([6, 6]);
    const { db, rpcs } = dbWithCandidates([wali('p1', 'Biru'), wali('p2', 'Biru')]);
    const body = (await (await mod.handleAnalyze(analyzeRequest(bytes, { 'X-Checksum': await sha(bytes) }), envAi('Biru'), db)).json()).data;
    assert.equal(body.outcome, 'choose');
    assert.equal(body.candidates.length, 2);
    assert.equal(rpcs.some((r) => r.name === 'clothing_match_commit'), false);
  } finally { await close(); }
});

test('analyze: AI gagal tetap memberi pilihan manual', async () => {
  const { mod, close } = await load();
  try {
    const bytes = new Uint8Array([8, 8]);
    const { db } = dbWithCandidates([wali('p1', 'Biru')]);
    const env = envAi('Biru');
    env.AI.run = async () => { throw new Error('ai down'); };
    const body = (await (await mod.handleAnalyze(analyzeRequest(bytes, { 'X-Checksum': await sha(bytes) }), env, db)).json()).data;
    assert.equal(body.outcome, 'choose');
    assert.equal(body.warna_ai, null);
  } finally { await close(); }
});

test('analyze: kalah balapan (409) turun ke pilihan ulang, bukan error', async () => {
  const { mod, close } = await load();
  try {
    const bytes = new Uint8Array([4, 4]);
    const { db } = dbWithCandidates([wali('p1', 'Biru')], () => ({ data: null, error: { code: 'P0001', message: 'Pakaian ini sudah memiliki foto.' } }));
    const body = (await (await mod.handleAnalyze(analyzeRequest(bytes, { 'X-Checksum': await sha(bytes) }), envAi('Biru'), db)).json()).data;
    assert.equal(body.outcome, 'choose');
  } finally { await close(); }
});

test('analyze: foto yang sudah dipasang dikembalikan (retry tidak menautkan dua kali)', async () => {
  const { mod, close } = await load();
  try {
    const bytes = new Uint8Array([3, 3]);
    const { db, rpcs } = fakeDb({ stagedStatus: 'used' });
    const body = (await (await mod.handleAnalyze(analyzeRequest(bytes, { 'X-Checksum': await sha(bytes) }), envAi('Biru'), db)).json()).data;
    assert.equal(body.outcome, 'already_attached');
    assert.equal(rpcs.some((r) => r.name === 'clothing_match_commit'), false);
  } finally { await close(); }
});
