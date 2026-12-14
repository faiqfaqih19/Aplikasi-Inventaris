import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const expected = {
  'Gamis': ['Kerah belakang bagian dalam'],
  'Kaos': ['Kerah belakang bagian dalam'],
  'Jilbab': ['Segiempat: pojok salah satu sisi', 'Instan: lipit tengah depan'],
  'Baju dan Topi Renang': ['Baju: kerah belakang bagian dalam', 'Topi: di tengkuk'],
  'Seragam Sekolah': ['Jilbab: pojok salah satu sisi', 'Atasan/Gamis: dada luar sebelah kiri', 'Rok: ban pinggang luar'],
  'Set Sprei': ['Pojok salah satu sisi'],
  'Selimut': ['Pojok salah satu sisi'],
  'Celana Dalam': ['Bawah ban pinggang depan'],
  'BH/Miniset': ['Ban bagian luar'],
  'Kaos Dalam': ['Ban bawah bagian dalam'],
  'Pembalut Kain': ['Sisi bawah'],
  'Handuk Mandi': ['Pojok salah satu sisi'],
  'Ciput': ['Bagian luar'],
  'Mukena': ['Atasan: lipit tengah bagian dalam ke bawah', 'Bawahan: ban pinggang luar'],
  'Kaos Kaki': ['Ban karet bagian dalam'],
  'Jaket/Outer': ['Kerah belakang bagian dalam'],
  'Celana Panjang': ['Ban pinggang bagian luar'],
  'Sajadah': ['Pojok salah satu sisi'],
  'Sepatu': ['Alas bawah'],
  'Sandal': ['Alas bawah'],
};

test('letak name tag untuk 20 kategori sesuai ketentuan, kategori lain tanpa panduan', async () => {
  const vite = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, appType: 'custom', logLevel: 'silent' });
  try {
    const { nameTagPlacements } = await vite.ssrLoadModule('/src/lib/name-tag-rules.ts');
    const { NameTagGuide } = await vite.ssrLoadModule('/src/components/NameTagGuide.tsx');
    assert.equal(Object.keys(expected).length, 20);
    for (const [nama, rows] of Object.entries(expected)) {
      assert.deepEqual(nameTagPlacements(nama), rows, nama);
      assert.deepEqual(nameTagPlacements(`  ${nama.toUpperCase()} `), rows, `${nama} huruf besar/spasi`);
      const html = renderToStaticMarkup(createElement(NameTagGuide, { nama }));
      for (const row of rows) assert.ok(html.replace(/&#x27;|&amp;/g, '').includes(row.replace(/&/g, '')), `${nama}: ${row}`);
      assert.match(html, /Letak <i lang="en">name tag<\/i>/);
    }
    assert.equal(nameTagPlacements('Kategori Baru'), null);
    assert.equal(renderToStaticMarkup(createElement(NameTagGuide, { nama: 'Kategori Baru' })), '');
    assert.equal(renderToStaticMarkup(createElement(NameTagGuide, { nama: undefined })), '');
  } finally { await vite.close(); }
});

test('kartu name tag terpasang di keempat alur input kategori', async () => {
  const { readFile } = await import('node:fs/promises');
  for (const file of ['WaliEntry', 'StudentGallery', 'QuickPhotoCapture', 'ClothingMatchPanel']) {
    const src = await readFile(new URL(`../components/${file}.tsx`, import.meta.url), 'utf8');
    assert.match(src, /<NameTagGuide nama=\{/, file);
  }
});
