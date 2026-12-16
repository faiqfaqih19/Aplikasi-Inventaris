import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, appType: 'custom', logLevel: 'silent' });
after(() => vite.close());
const { authorize } = await vite.ssrLoadModule('/worker/phase-one.ts');
const origin = 'http://127.0.0.1:54321';
for (const [upstream, status, message] of [
  [429, 429, 'Layanan login sedang membatasi permintaan. Tunggu beberapa saat lalu coba lagi.'],
  [401, 401, 'Sesi berakhir. Silakan masuk kembali.'],
  [500, 503, 'Layanan login belum tersedia.'],
]) {
  test(`Auth ${upstream} menjadi HTTP ${status}`, async t => {
    const transport = t.mock.method(globalThis, 'fetch', async url => {
      assert.equal(new URL(url).origin, origin);
      return Response.json({ message: 'fixture' }, { status: upstream });
    });
    const request = new Request(origin, { headers: { Authorization: 'Bearer fixture' } });
    await assert.rejects(authorize(request, { SUPABASE_URL: origin, SUPABASE_PUBLISHABLE_KEY: 'fixture' }), { status, message });
    assert.ok(transport.mock.callCount());
  });
}
