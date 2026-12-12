import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const students = [
  { id: 's1', kode: 'AB1', nama: 'Santri Satu', kelas: '7', kamar_id: 'r1', status_pendataan: 'menunggu_verifikasi' },
];
const rooms = [{ id: 'r1', kode: 'R1', nama: 'Kamar Satu' }];

test('antrean verifikasi: aksi Setujui/Minta perbaikan hanya untuk canVerify', async () => {
  const vite = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, appType: 'custom' });
  try {
    const { VerificationQueue } = await vite.ssrLoadModule('/src/components/PhaseThreeViews.tsx');
    const render = (canVerify) => renderToStaticMarkup(createElement(VerificationQueue, {
      students, rooms, api: async () => undefined, onOpenStudent() {}, onRefresh: async () => {}, canVerify,
    }));

    const readonly = render(false);
    assert.match(readonly, /Santri Satu/, 'antrean tetap tampil untuk musyrifah');
    assert.match(readonly, /Buka galeri/, 'buka galeri tetap tersedia');
    assert.doesNotMatch(readonly, />Setujui</, 'musyrifah tidak boleh menyetujui');
    assert.doesNotMatch(readonly, />Minta perbaikan</, 'musyrifah tidak boleh meminta perbaikan');

    const verifier = render(true);
    assert.match(verifier, />Setujui</);
    assert.match(verifier, />Minta perbaikan</);
  } finally {
    await vite.close();
  }
});

test('buildNavSections: menu Verifikasi tampil untuk admin dan koordinator, Admin hanya admin', async () => {
  const vite = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, appType: 'custom' });
  try {
    const { buildNavSections } = await vite.ssrLoadModule('/src/components/PurityLayout.tsx');
    const keys = (args) => buildNavSections(args).flatMap((s) => s.items.map((i) => i.key));
    const musyrifah = keys({ isAdmin: false, isCoordinator: false, pendingVerifyCount: 2 });
    assert.ok(musyrifah.includes('santri') && musyrifah.includes('pencarian'));
    assert.ok(musyrifah.includes('verifikasi'));
    assert.ok(!musyrifah.includes('kamar'));
    const coordinator = keys({ isAdmin: false, isCoordinator: true, pendingVerifyCount: 2 });
    assert.ok(coordinator.includes('verifikasi'));
    assert.ok(!coordinator.includes('kamar') && !coordinator.includes('audit'));
    assert.ok(keys({ isAdmin: true, isCoordinator: false, pendingVerifyCount: 0 }).includes('audit'));
    assert.ok(keys({ isAdmin: false, pendingVerifyCount: 0 }).includes('dashboard'), 'isCoordinator opsional');
  } finally {
    await vite.close();
  }
});
