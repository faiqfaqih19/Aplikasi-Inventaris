import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

test('peran terbatas ditolak kecuali rute dan metode yang diizinkan', async () => {
  const vite = await createServer({configFile:false, server:{middlewareMode:true,ws:false}});
  try {
    const {canUseRoute} = await vite.ssrLoadModule('/worker/phase-one.ts');
    assert.equal(typeof canUseRoute, 'function');
    for(const role of ['wali','koordinator']) {
      assert.equal(canUseRoute(role,'GET','/api/session'),true);
      for(const path of ['/api/santri','/api/kamar','/api/foto/x/file','/api/export/csv','/api/verifikasi','/api/penugasan'])
        assert.equal(canUseRoute(role,'GET',path),false);
      assert.equal(canUseRoute(role,'POST','/api/uploads/init'),false);
    }
    assert.equal(canUseRoute('koordinator','GET','/api/dashboard'),true);
    assert.equal(canUseRoute('koordinator','POST','/api/dashboard'),false);
    assert.equal(canUseRoute('wali','GET','/api/dashboard'),false);
    assert.equal(canUseRoute('wali','POST','/api/wali/scan'),true);
    assert.equal(canUseRoute('wali','POST','/api/wali/input'),true);
    assert.equal(canUseRoute('musyrifah','POST','/api/admin/wali-qr'),false);
    assert.equal(canUseRoute('admin','POST','/api/admin/wali-qr'),true);
  } finally {await vite.close()}
});
