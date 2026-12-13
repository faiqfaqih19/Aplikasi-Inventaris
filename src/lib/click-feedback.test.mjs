import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createServer } from 'vite';

const target = (selector) => ({ closest: (s) => (s.includes(selector) ? target : null), disabled: false });
function env({ reduce = false, vibrate = true } = {}) {
  const calls = { vibrate: [], listeners: {} };
  const doc = { addEventListener: (type, fn) => { (calls.listeners[type] ??= []).push(fn); } };
  const nav = vibrate ? { vibrate: (ms) => { calls.vibrate.push(ms); return true; } } : {};
  const win = { matchMedia: () => ({ matches: reduce }) };
  return { calls, doc, nav, win };
}

test('ketukan pada tombol memberi getar singkat; area bukan tombol, tombol nonaktif, dan gerak berkurang tidak', async () => {
  const vite = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, appType: 'custom', logLevel: 'silent' });
  try {
    const { initClickFeedback } = await vite.ssrLoadModule('/src/lib/click-feedback.ts');
    const a = env(); initClickFeedback(a.doc, a.nav, a.win);
    const down = a.calls.listeners.pointerdown[0];
    down({ pointerType: 'touch', target: { closest: (s) => (s.includes('button') ? { disabled: false, getAttribute: () => null } : null) } });
    assert.deepEqual(a.calls.vibrate, [8]);
    down({ pointerType: 'touch', target: { closest: () => null } });
    down({ pointerType: 'touch', target: { closest: () => ({ disabled: true, getAttribute: () => null }) } });
    down({ pointerType: 'touch', target: { closest: () => ({ disabled: false, getAttribute: (n) => (n === 'aria-disabled' ? 'true' : null) }) } });
    down({ pointerType: 'mouse', target: { closest: () => ({ disabled: false, getAttribute: () => null }) } });
    assert.equal(a.calls.vibrate.length, 1, 'hanya sentuhan pada kontrol aktif yang bergetar');
    assert.ok(a.calls.listeners.touchstart?.length, 'touchstart pasif agar :active berjalan di iOS');
    const r = env({ reduce: true }); initClickFeedback(r.doc, r.nav, r.win);
    r.calls.listeners.pointerdown[0]({ pointerType: 'touch', target: { closest: () => ({ disabled: false, getAttribute: () => null }) } });
    assert.equal(r.calls.vibrate.length, 0, 'gerak berkurang dihormati');
    const n = env({ vibrate: false }); initClickFeedback(n.doc, n.nav, n.win);
    n.calls.listeners.pointerdown[0]({ pointerType: 'touch', target: { closest: () => ({ disabled: false, getAttribute: () => null }) } });
  } finally { await vite.close(); }
});

test('CSS: efek tekan lewat properti scale, hormati gerak berkurang, dan dipasang di main.tsx', async () => {
  const css = await readFile(new URL('../styles.css', import.meta.url), 'utf8');
  assert.match(css, /:where\([^)]*button[^)]*\):active/);
  assert.match(css, /scale: 0\.9\d/);
  assert.match(css, /prefers-reduced-motion: reduce\)[\s\S]{0,700}scale: none/);
  assert.match(await readFile(new URL('../main.tsx', import.meta.url), 'utf8'), /initClickFeedback\(/);
});
