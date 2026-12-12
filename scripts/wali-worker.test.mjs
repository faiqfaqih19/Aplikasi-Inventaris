import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'vite';

async function load() {
  const vite = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, appType: 'custom', logLevel: 'silent' });
  const mod = await vite.ssrLoadModule('/worker/wali.ts');
  return { mod, close: () => vite.close() };
}

const uuid = '3f0c9a1e-6b2d-4c7a-9e1f-2a3b4c5d6e7f';

test('QR token is unguessable and only its hash is derivable', async () => {
  const { mod, close } = await load();
  try {
    const { newWaliToken, hashWaliToken } = mod;
    const token = newWaliToken('WQ1-');
    assert.match(token, /^WQ1-[A-Za-z0-9_-]{43}$/);
    assert.notEqual(newWaliToken('WQ1-'), token);
    assert.equal(await hashWaliToken('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  } finally { await close(); }
});

test('scan accepts WQ1 token and exact legacy T-#### guardian QR only', async () => {
  const { mod, close } = await load();
  try {
    const { newWaliToken, parseScanBody } = mod;
    const token = newWaliToken('WQ1-');
    assert.equal(parseScanBody({ qr: token }), token);
    assert.equal(parseScanBody({ qr: 'T-0001' }), 'T-0001');
    assert.equal(parseScanBody({ qr: 'T-9999' }), 'T-9999');
    for (const bad of [
      'T-001', 'T-00001', 'T-000A', 't-0001', 'T0001', 'T-0001 ', ' T-0001', 'T-0001\n', 'T-٠٠٠١', 'T-0001-1234', 'T-0001:1234', 'T-0001 1234', 'T-0001?pin=1234',
      'SNT-2026-0001', uuid, 'https://x/T-0001', 'https://x/?qr=T-0001', 'WQ1-short', 'WQ1-' + 'a'.repeat(44), 'WG1-' + 'a'.repeat(43), '',
    ]) assert.throws(() => parseScanBody({ qr: bad }), { status: 400 }, JSON.stringify(bad));
    for (const bad of [undefined, null, 1, ['T-0001'], { qr: 'T-0001' }]) assert.throws(() => parseScanBody({ qr: bad }), { status: 400 });
    assert.throws(() => parseScanBody({}), { status: 400 });
    assert.throws(() => parseScanBody({ qr: 'T-0001', pin: '1234' }), { status: 400 });
    assert.throws(() => parseScanBody({ qr: 'T-0001', santri_id: uuid }), { status: 400 });
  } finally { await close(); }
});

test('input body rejects client-chosen santri and requires a request id', async () => {
  const { mod, close } = await load();
  try {
    const { newWaliToken, parseInputBody } = mod;
    const base = { grant: newWaliToken('WG1-'), request_id: uuid, kategori_id: uuid };
    assert.equal(parseInputBody({ ...base, warna: ' Biru ' }).warna, 'Biru');
    assert.throws(() => parseInputBody({ ...base, santri_id: uuid }), { status: 400 });
    assert.throws(() => parseInputBody({ ...base, request_id: undefined }), { status: 400 });
    assert.throws(() => parseInputBody({ ...base, warna: 'x'.repeat(81) }), { status: 400 });
  } finally { await close(); }
});

test('wali routes are unreachable without a bearer token and other paths are not claimed', async () => {
  const { mod, close } = await load();
  try {
    const { phaseWali } = mod;
    const env = {};
    const scan = await phaseWali(new Request('https://x/api/wali/scan', { method: 'POST', body: '{}' }), '/api/wali/scan', env);
    assert.equal(scan.status, 401);
    const qr = await phaseWali(new Request('https://x/api/admin/wali-qr', { method: 'POST' }), '/api/admin/wali-qr', env);
    assert.equal(qr.status, 401);
    assert.equal(await phaseWali(new Request('https://x/api/kategori'), '/api/kategori', env), null);
  } finally { await close(); }
});

