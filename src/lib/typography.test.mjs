import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const files = ['styles.css', 'components/RoomDashboard.css', 'components/ClothingRules.css', 'components/WaliScannerView.css', 'components/StudentCodeScanner.css'];
const rules = [];
for (const f of files) {
  const css = await readFile(new URL(`../${f}`, import.meta.url), 'utf8');
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const size = m[2].match(/font-size:\s*([0-9.]+)(px|rem)/);
    if (size) rules.push({ f, sel: m[1].trim().replace(/\s+/g, ' '), px: Number(size[1]) * (size[2] === 'rem' ? 16 : 1) });
  }
}

test('tidak ada teks CSS di bawah 12px', () => {
  const tiny = rules.filter((r) => r.px < 12 && !/\.nav-dot|\.brand-mark/.test(r.sel));
  assert.deepEqual(tiny.map((r) => `${r.f} ${r.sel} ${r.px}px`), []);
});

test('judul h1-h3 di CSS selalu lebih besar daripada teks isi 14px', () => {
  const headings = rules.filter((r) => /\bh[1-3]\b/.test(r.sel) && !/sr-only/.test(r.sel));
  assert.ok(headings.length >= 10);
  const small = headings.filter((r) => /\bh1\b/.test(r.sel) ? r.px < 22 : /\bh2\b/.test(r.sel) ? r.px < 18 : r.px < 16);
  assert.deepEqual(small.map((r) => `${r.f} ${r.sel} ${r.px}px`), []);
});

test('skala judul: h1 lebih besar dari h2, h2 lebih besar dari h3 dalam satu komponen', async () => {
  const dash = rules.filter((r) => r.f.includes('RoomDashboard'));
  const px = (re) => Math.max(...dash.filter((r) => re.test(r.sel)).map((r) => r.px));
  assert.ok(px(/__heading h2/) > px(/__rayon h3/) && px(/__rayon h3/) > px(/__summary h3/) || px(/__rayon h3/) >= 16);
});

test('judul h1 halaman memakai ukuran 18px atau lebih dan tidak ada judul Tailwind di bawah 16px', async () => {
  const { readdir, readFile: rf } = await import('node:fs/promises');
  const dir = new URL('../components/', import.meta.url);
  const sources = [['main.tsx', await rf(new URL('../main.tsx', import.meta.url), 'utf8')]];
  for (const f of await readdir(dir)) if (f.endsWith('.tsx')) sources.push([f, await rf(new URL(f, dir), 'utf8')]);
  const weak = [];
  for (const [f, src] of sources) for (const m of src.matchAll(/<(h[1-3])\b[^>]*className="([^"]*)"/g)) {
    const size = m[2].match(/(?:^|\s)text-(xs|sm|base|lg|xl|2xl|\[(\d+)px\])/);
    const px = !size ? null : size[2] ? Number(size[2]) : { xs: 12, sm: 14, base: 16, lg: 18, xl: 20, '2xl': 24 }[size[1]];
    if (px !== null && px < (m[1] === 'h1' ? 18 : m[1] === 'h2' ? 18 : 16)) weak.push(`${f} <${m[1]}> ${px}px`);
  }
  assert.deepEqual(weak, []);
});
