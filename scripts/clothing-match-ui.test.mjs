import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const categories = [{ id: 'shirt', nama: 'Kemeja', aktif: true }, { id: 'old', nama: 'Lama', aktif: false }];
const photo = { blob: new Blob(['x']), mimeType: 'image/webp', sizeBytes: 1, width: 1, height: 1, checksum: 'a'.repeat(64), previewUrl: '', warnings: [] };

test('ClothingMatchPanel: tombol Cocokkan Foto dan hanya kategori aktif di form buat baru', async () => {
  const vite = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, appType: 'custom', logLevel: 'silent' });
  try {
    const { ClothingMatchPanel } = await vite.ssrLoadModule('/src/components/ClothingMatchPanel.tsx');
    const html = renderToStaticMarkup(createElement(ClothingMatchPanel, {
      studentId: 'test', photo, categories, api: async () => ({}), onBusy() {}, onDone() {},
    }));
    assert.match(html, /aria-label="Cocokkan foto dengan catatan wali"/);
    assert.match(html, />Cocokkan Foto</);
    assert.doesNotMatch(html, /Buat Pakaian Baru/, 'form buat baru tertutup sebelum analisis');
    assert.doesNotMatch(html, /Lama/, 'kategori nonaktif tidak ditawarkan');
  } finally {
    await vite.close();
  }
});
