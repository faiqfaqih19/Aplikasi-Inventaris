import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

test('dua bagian resmi, daftar a–k, batas kategori aktif, lalu tombol lanjut', async () => {
  const vite = await createServer({configFile:false,server:{middlewareMode:true,ws:false},appType:'custom'});
  try {
    const {ClothingRules} = await vite.ssrLoadModule('/src/components/ClothingRules.tsx');
    const html = renderToStaticMarkup(createElement(ClothingRules, {onContinue:()=>{},categories:[{nama:'Gamis',aktif:true,batas_jumlah:5},{nama:'Arsip uji',aktif:false,batas_jumlah:1}]}));
    const tokens=['Ketentuan Pakaian Santri','Menutup aurat.','Ketentuan Barang Berharga','maka wajib izin dan meminta cap kepada pembina terlebih dahulu.','Lanjut ke input pakaian'];
    let i=-1; for(const token of tokens){const j=html.indexOf(token);assert.ok(j>i,token);i=j;}
    assert.equal((html.match(/<li[ >]/g)||[]).length,26);
    assert.match(html,/<ol[^>]*type="a"/);
    assert.match(html,/Gamis[^<]*[\s\S]{0,100}5/);
    assert.doesNotMatch(html,/Arsip uji/);
  } finally {await vite.close();}
});
