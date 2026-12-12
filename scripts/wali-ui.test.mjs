import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

test('wali starts with camera scan only, no inventory or manual code entry', async () => {
  const vite = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, appType: 'custom' });
  try {
    const path = '/src/components/WaliEntry.tsx';
    const { WaliEntry } = existsSync(new URL(`..${path}`, import.meta.url)) ? await vite.ssrLoadModule(path) : {};
    assert.equal(typeof WaliEntry, 'function', 'WaliEntry not exported');
    const html = renderToStaticMarkup(createElement(WaliEntry, { api: () => assert.fail('No request before scan') }));
    assert.match(html, /<video\b/);
    assert.match(html, /<input\b[^>]*type="file"/);
    assert.match(html, /galeri/i);
    assert.match(html, /kartu lama atau QR baru dari admin/);
    assert.doesNotMatch(html, /<select|<form|type="text"|Belum ada pakaian/);
  } finally {
    await vite.close();
  }
});
