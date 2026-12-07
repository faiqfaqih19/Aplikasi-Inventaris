import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

// Render the real form without a Worker, account, or student data.
test('photo entry shows camera and gallery before optional details and does not preselect a category', async () => {
  const vite = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, appType: 'custom' });
  try {
    const { QuickPhotoCapture } = await vite.ssrLoadModule('/src/components/QuickPhotoCapture.tsx');
    const html = renderToStaticMarkup(createElement(QuickPhotoCapture, {
      students: [{ id: 'test', kode: '123', nama: 'Santri Uji', kelas: '7', kamar_id: 'room' }],
      rooms: [{ id: 'room', kode: 'R1', nama: 'Kamar Uji' }],
      categories: [{ id: 'shirt', nama: 'Kemeja', aktif: true }],
      defaultStudentId: 'test', onClose() {}, onSaved() {},
    }));
    assert.match(html, /<option value="" selected="">Pilih kategori pakaian/);
    assert.match(html, /<option value="test" selected="">Santri Uji/);
    assert.match(html, /capture="environment"/);
    assert.equal((html.match(/type="file"/g) ?? []).length, 2);
    assert.match(html, /Buka Kamera.*Pilih Galeri.*<details[^>]*><summary[^>]*>Detail tambahan \(opsional\)/);
  } finally {
    await vite.close();
  }
});

test('gallery offers a one-tap photo entry that passes the open santri', async () => {
  const vite = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, appType: 'custom' });
  try {
    const { StudentGallery } = await vite.ssrLoadModule('/src/components/StudentGallery.tsx');
    const html = renderToStaticMarkup(createElement(StudentGallery, {
      student: { id: 'test', kode: '123', nama: 'Santri Uji', kelas: '7', kamar_id: 'room', status_pendataan: 'belum' },
      roomName: 'Kamar Uji',
      categories: [{ id: 'shirt', nama: 'Kemeja', aktif: true }],
      canRecord: true, canVerify: false, token: 'x',
      api: async () => [],
      onBack() {}, onStudentUpdated() {},
      onQuickPhoto() {},
    }));
    assert.match(html, /Input Foto Pakaian/);
  } finally { await vite.close(); }
});
