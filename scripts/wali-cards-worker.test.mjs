import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'vite';

async function load() {
  const vite = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, appType: 'custom', logLevel: 'silent' });
  const mod = await vite.ssrLoadModule('/worker/wali.ts');
  return { mod, close: () => vite.close() };
}

test('list body takes only a grant; client-chosen pupil is rejected', async () => {
  const { mod, close } = await load();
  try {
    const grant = mod.newWaliToken('WG1-');
    assert.equal(mod.parseListBody({ grant }), grant);
    assert.throws(() => mod.parseListBody({ grant, santri_id: '3f0c9a1e-6b2d-4c7a-9e1f-2a3b4c5d6e7f' }), { status: 400 });
    assert.throws(() => mod.parseListBody({}), { status: 400 });
    assert.throws(() => mod.parseListBody({ grant: mod.newWaliToken('WQ1-') }), { status: 400 }, 'raw QR is not a grant');
    assert.throws(() => mod.parseListBody({ grant: 'T-0001' }), { status: 400 });
  } finally { await close(); }
});

test('list route is claimed, needs a bearer token', async () => {
  const { mod, close } = await load();
  try {
    const res = await mod.phaseWali(new Request('https://x/api/wali/pakaian', { method: 'POST', body: '{}' }), '/api/wali/pakaian', {});
    assert.equal(res?.status, 401);
  } finally { await close(); }
});
