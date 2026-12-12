import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

test('peran terbatas ditolak kecuali rute dan metode yang diizinkan', async () => {
  const vite = await createServer({configFile:false, server:{middlewareMode:true,ws:false}});
  try {
    const {canUseRoute} = await vite.ssrLoadModule('/worker/phase-one.ts');
    assert.equal(typeof canUseRoute, 'function');
    const id = '00000000-0000-4000-8000-000000000001';
    for (const path of ['/api/dashboard', '/api/santri', `/api/santri/${id}`, '/api/kamar', '/api/kategori', '/api/pakaian', '/api/pakaian/search', `/api/pakaian/${id}`, `/api/foto/${id}/file`, '/api/export/csv', '/api/verifikasi', '/api/database/overview', '/api/database/export', `/api/database/santri/${id}/detail`]) {
      assert.equal(canUseRoute('koordinator', 'GET', path), true, path);
      assert.equal(canUseRoute('wali', 'GET', path), false, path);
    }
    for (const role of ['wali', 'koordinator']) {
      assert.equal(canUseRoute(role, 'GET', '/api/session'), true);
      for (const path of ['/api/staff', '/api/penugasan', '/api/audit', '/api/sync-jobs', '/api/admin/wali-qr']) {
        assert.equal(canUseRoute(role, 'GET', path), false, path);
      }
      for (const [method, path] of [['POST', '/api/dashboard'], ['POST', '/api/pakaian'], ['PATCH', `/api/pakaian/${id}`], ['DELETE', `/api/pakaian/${id}`], ['DELETE', `/api/foto/${id}`], ['POST', '/api/uploads/init'], ['POST', '/api/clothing-match/commit'], ['POST', '/api/kategori'], ['POST', `/api/santri/${id}/submit`]]) {
        assert.equal(canUseRoute(role, method, path), false, `${method} ${path}`);
      }
    }
    assert.equal(canUseRoute('koordinator', 'POST', `/api/santri/${id}/verify`), true);
    assert.equal(canUseRoute('musyrifah', 'POST', `/api/santri/${id}/verify`), false);
    assert.equal(canUseRoute('musyrifah', 'GET', '/api/verifikasi'), true);
    assert.equal(canUseRoute('musyrifah', 'PATCH', `/api/pakaian/${id}`), true);
    assert.equal(canUseRoute('wali','GET','/api/dashboard'),false);
    assert.equal(canUseRoute('wali','POST','/api/wali/scan'),true);
    assert.equal(canUseRoute('wali','POST','/api/wali/input'),true);
    assert.equal(canUseRoute('wali','POST','/api/wali/pakaian'),true);
    assert.equal(canUseRoute('musyrifah','POST','/api/admin/wali-qr'),false);
    assert.equal(canUseRoute('admin','POST','/api/admin/wali-qr'),true);
  } finally {await vite.close()}
});
