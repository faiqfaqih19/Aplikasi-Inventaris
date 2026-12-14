import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'vite';

test('worker routes only the two guardian POST paths', async () => {
  const vite = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, appType: 'custom', logLevel: 'silent' });
  try {
    const { canUseRoute } = await vite.ssrLoadModule('/worker/phase-one.ts');
    for (const path of ['/api/wali/pakaian/ubah', '/api/wali/pakaian/hapus']) {
      assert.equal(canUseRoute('wali', 'POST', path), true, path);
      for (const method of ['GET', 'PATCH', 'DELETE']) assert.equal(canUseRoute('wali', method, path), false);
      for (const role of ['musyrifah', 'koordinator']) assert.equal(canUseRoute(role, 'POST', path), false);
    }
    const { phaseWaliEdit } = await vite.ssrLoadModule('/worker/wali-edit.ts');
    const call = (path, method = 'POST') => phaseWaliEdit(new Request(`http://127.0.0.1${path}`, { method }), path, {});
    for (const path of ['/api/wali/pakaian/ubah', '/api/wali/pakaian/hapus']) {
      assert.equal((await call(path)).status, 401);
      assert.equal(await call(path, 'GET'), null);
    }
    for (const path of ['/api/wali/pakaian', '/api/wali/input', '/api/wali/pakaian/hapus/foo']) assert.equal(await call(path), null);
  } finally { await vite.close(); }
});
