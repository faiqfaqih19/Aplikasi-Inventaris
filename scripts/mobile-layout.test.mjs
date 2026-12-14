// Uji tata letak HP di Chrome headless: tanpa elemen tertutup, tanpa geser samping, target sentuh >= 44px.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import tailwindcss from '@tailwindcss/vite';
import { createServer } from 'vite';

const chrome = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => p && existsSync(p));
const rooms = [{ id: 'k1', kode: 'K1', nama: 'Asiyah 1', rayon: 'ASIYAH' }, { id: 'k2', kode: 'K2', nama: 'Maryam 5', rayon: 'MARYAM' }];
const students = Array.from({ length: 14 }, (_, i) => ({
  id: `s${i}`, kode: `T-${1000 + i}`, kelas: 'MTS 7', kamar_id: i % 2 ? 'k2' : 'k1',
  nama: i === 3 ? 'MUHAMMAD FAIQ FAQIH ALFARUQ ABDURRAHMAN ASSYAKIRA' : `Santri Uji ${i + 1}`,
  status_pendataan: ['belum_dimulai', 'diproses', 'menunggu_verifikasi', 'terverifikasi'][i % 4],
}));
const plan = {
  admin: ['Dashboard', 'Santri', 'Cari Pakaian', 'Verifikasi', 'Akun Petugas', 'Daftar Kamar', 'Kategori Pakaian', 'Penugasan Kamar', 'Monitor Sinkron'],
  musyrifah: ['Dashboard', 'Santri', 'Cari Pakaian', 'Verifikasi'],
  koordinator: ['Dashboard', 'Santri', 'Cari Pakaian', 'Verifikasi'],
};
const widths = [360, 390, 430];

const probe = `(() => {
  const vw = innerWidth, vh = innerHeight, out = [];
  const shown = (e) => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && !e.closest('[hidden],.sr-only'); };
  const name = (e) => (e.getAttribute('aria-label') || e.textContent || e.placeholder || e.tagName).trim().replace(/\\s+/g, ' ').slice(0, 34);
  const bar = document.querySelector('nav[aria-label="Navigasi bawah mobile"]');
  const barTop = bar ? Math.min(bar.getBoundingClientRect().top, ...[...bar.querySelectorAll('*')].map((e) => e.getBoundingClientRect().top)) : vh;
  const targets = [...document.querySelectorAll('button,a[href],select,input:not([type=checkbox]):not([type=radio]):not([type=hidden]):not([type=file]),textarea,[role=button],[role=tab]')].filter(shown);
  for (const e of targets) {
    const r = e.getBoundingClientRect();
    if (r.height < 43.5 || (r.width < 43.5)) out.push(['target-kecil', name(e), Math.round(r.width) + 'x' + Math.round(r.height)]);
    if (r.right > vw + 1 || r.left < -1) out.push(['luar-layar', name(e), Math.round(r.left) + '..' + Math.round(r.right)]);
  }
  for (const e of document.querySelectorAll('body *')) {
    if (!shown(e) || ![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
    const px = parseFloat(getComputedStyle(e).fontSize);
    if (px < 12) out.push(['font-kecil', e.textContent.trim().slice(0, 30), px + 'px']);
  }
  if ([...document.querySelectorAll('kbd,span,div')].some((e) => shown(e) && e.children.length === 0 && /^⌘\\s?K$/.test(e.textContent.trim()))) out.push(['petunjuk-keyboard', '⌘K', 'tampil di HP']);
  window.scrollTo(0, document.documentElement.scrollHeight);
  const bottoms = [...document.querySelectorAll('main *')].filter((e) => shown(e) && e.children.length === 0 && e.textContent.trim()).map((e) => e.getBoundingClientRect().bottom);
  const lastBottom = bottoms.length ? Math.max(...bottoms) : 0;
  if (lastBottom > barTop - 4) out.push(['tertutup-bilah-bawah', 'konten terakhir', Math.round(lastBottom) + '>' + Math.round(barTop - 4)]);
  window.scrollTo(0, 0);
  return JSON.stringify({ overflowX: document.documentElement.scrollWidth - vw, issues: out });
})()`;

test('HP: tanpa elemen tertutup, tanpa geser samping, target sentuh >= 44px, teks >= 12px', { skip: !chrome && 'Chrome tidak ditemukan', timeout: 280_000 }, async () => {
  const tmp = await mkdtemp(join(process.env.TMPDIR || tmpdir(), 'moblayout-'));
  let browser, vite;
  const failures = [];
  try {
    for (const role of Object.keys(plan)) {
      const profile = { user_id: 'u1', nama: 'Pengguna Uji', email: 'uji@example.test', role, aktif: true };
      const entry = `
        const json = (data) => Response.json({ data });
        const cats = [{ id: 'c1', nama: 'Gamis', aktif: true, batas_jumlah: 5 }, { id: 'c2', nama: 'Sepatu', aktif: true, batas_jumlah: 1 }, { id: 'c3', nama: 'Seragam Sekolah', aktif: true, batas_jumlah: null }];
        const real = window.fetch;
        window.fetch = async (p) => { p = String(p); if (!p.startsWith('/api/')) return real(p);
          if (p === '/api/session') return json(${JSON.stringify(profile)});
          if (p.startsWith('/api/santri')) return json(${JSON.stringify(students)});
          if (p.startsWith('/api/kamar')) return json(${JSON.stringify(rooms)});
          if (p.startsWith('/api/kategori')) return json(cats);
          if (p.startsWith('/api/staff')) return json([${JSON.stringify(profile)}, { user_id: 'u2', nama: 'Akun Lain', email: 'lain@example.test', role: 'koordinator', aktif: true }]);
          if (p.startsWith('/api/dashboard')) return json({ totals: { menunggu_verifikasi: 3, perlu_perbaikan: 1 }, rooms: ${JSON.stringify(rooms.map((x) => ({ ...x, total_santri: 7, santri_terdata: 3, santri_difoto: 1 })))} });
          if (p.startsWith('/api/pakaian')) return json(Array.from({ length: 4 }, (_, i) => ({ id: 'p' + i, santri_id: 's3', kategori_id: 'c' + (1 + i % 3), warna: 'Biru dongker', motif: 'Polos', ciri_khusus: 'Ada bordir nama di kerah belakang', status: 'aktif', warna_ai: null, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', foto_pakaian: [] })));
          return json([]); };
        await import('/src/main.tsx');`;
      vite = await createServer({
        configFile: false, cacheDir: join(tmp, 'vite-' + role), server: { host: '127.0.0.1', port: 0, ws: false, hmr: false },
        resolve: { alias: { '@supabase/supabase-js': '\0sb' } },
        define: { 'import.meta.env.VITE_SUPABASE_URL': '"https://auth.invalid"', 'import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY': '"k"' },
        plugins: [tailwindcss(), {
          name: 'fx', resolveId(id) { if (id === '\0sb' || id === '/audit-entry.js') return id; },
          load(id) {
            if (id === '\0sb') return `export const createClient = () => ({ auth: { getSession: async () => ({ data: { session: { user: { id: 'u1' }, access_token: 'x' } } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }), signOut: async () => ({}) } });`;
            if (id === '/audit-entry.js') return entry;
          },
          configureServer(s) { s.middlewares.use('/__audit', async (_q, res) => {
            const index = await readFile(new URL('../index.html', import.meta.url), 'utf8');
            res.setHeader('Content-Type', 'text/html');
            res.end(index.replace('/src/main.tsx', '/audit-entry.js'));
          }); },
        }],
      });
      await vite.listen();
      const url = `http://127.0.0.1:${vite.httpServer.address().port}/__audit`;
      const dir = join(tmp, 'chrome-' + role);
      browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', '--no-first-run', `--user-data-dir=${dir}`, 'about:blank'], { stdio: 'ignore' });
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      let port;
      for (let i = 0; i < 60 && !port; i++) { try { port = (await readFile(join(dir, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; } catch { await sleep(200); } }
      const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl); await new Promise((r) => { ws.onopen = r; });
      let id = 0; const pend = new Map(); ws.onmessage = (m) => { const d = JSON.parse(m.data); pend.get(d.id)?.(d); };
      const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
      const ev = async (e) => (await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true })).result.result?.value;
      const nav = 'nav[aria-label="Navigasi bawah mobile"]';
      const drawer = '[role="dialog"][aria-label="Menu navigasi dan akun"]';
      const click = (scope, label) => ev(`(() => {
        const button = [...(document.querySelector(${JSON.stringify(scope)})?.querySelectorAll('button') ?? [])]
          .find((b) => b.getClientRects().length && (b.textContent.trim() === ${JSON.stringify(label)} || b.lastElementChild?.textContent.trim() === ${JSON.stringify(label)} || b.getAttribute('aria-label') === ${JSON.stringify(label)}));
        button?.click();
        return Boolean(button);
      })()`);
      await send('Page.enable');
      for (const w of widths) {
        await send('Emulation.setDeviceMetricsOverride', { width: w, height: 800, deviceScaleFactor: 2, mobile: true });
        await send('Page.navigate', { url }); await sleep(3200);
        for (const page of plan[role]) {
          if (!await click(nav, page)) {
            assert.ok(await click(nav, 'Menu'), `${role}/${page}/${w}: tombol Menu tidak ditemukan`);
            await sleep(200);
            assert.ok(await click(drawer, page), `${role}/${page}/${w}: halaman tidak ditemukan di laci Menu`);
            await sleep(300);
            assert.equal(await ev(`Boolean(document.querySelector(${JSON.stringify(drawer)}))`), false, 'Laci Menu harus menutup');
          }
          await sleep(400);
          const title = page === 'Santri' ? 'Daftar Santri' : page;
          assert.equal(await ev('document.querySelector("main h1")?.textContent.trim()'), title, `${role}/${page}/${w}: halaman salah`);
          if (page === 'Santri' && role === 'admin' && w === 390) {
            assert.ok(await click('main', 'Galeri'));
            assert.ok(await ev('Boolean(document.querySelector(".gallery-view"))'));
            await ev('history.back()');
            await sleep(250);
            assert.equal(await ev('Boolean(document.querySelector(".gallery-view"))'), false);
            assert.equal(await ev('document.querySelector("main h1").textContent'), 'Daftar Santri');
            assert.ok(await click(nav, 'Input Foto Pakaian'));
            assert.ok(await ev('Boolean(document.querySelector(\'[role="dialog"][aria-label="Input foto pakaian"]\'))'));
            await ev('history.back()');
            await sleep(250);
            assert.equal(await ev('Boolean(document.querySelector(\'[role="dialog"][aria-label="Input foto pakaian"]\'))'), false);
            assert.equal(await ev('document.querySelector("main h1").textContent'), 'Daftar Santri');
            await ev('history.back()');
            await sleep(250);
            assert.equal(await ev('document.querySelector("main h1").textContent'), 'Dashboard');
            await ev('history.forward()');
            await sleep(250);
            assert.equal(await ev('document.querySelector("main h1").textContent'), 'Daftar Santri');
            assert.equal(await ev('location.pathname'), '/__audit');
            await send('Page.reload');
            await sleep(2500);
            assert.equal(await ev('document.querySelector("main h1")?.textContent'), 'Daftar Santri', 'Muat ulang harus mempertahankan menu');
            await ev('history.back()');
            await sleep(250);
            assert.equal(await ev('document.querySelector("main h1")?.textContent'), 'Dashboard');
            await ev('history.forward()');
            await sleep(250);
            assert.equal(await ev('document.querySelector("main h1")?.textContent'), 'Daftar Santri');
          }
          const res = JSON.parse(await ev(probe));
          if (res.overflowX > 0) failures.push(`${role}/${page}/${w}: geser samping ${res.overflowX}px`);
          const uniq = [...new Map(res.issues.map((i) => [i.join('|'), i])).values()];
          for (const [type, label, value] of uniq) failures.push(`${role}/${page}/${w}: ${type} "${label}" ${value}`);
        }
      }
      if (role === 'admin') {
        await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 390, deviceScaleFactor: 2, mobile: true });
        const insets = await send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 59, bottom: 34 } });
        assert.ok(!insets.error, JSON.stringify(insets.error));
        assert.ok(await click(nav, 'Dashboard'));
        await sleep(200);
        assert.equal(await ev(`(() => {
          window.scrollTo(0, 0);
          const input = document.querySelector('header input[type="search"]');
          const r = input.getBoundingClientRect();
          return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === input;
        })()`), true, 'Header menutupi kolom pencarian pada safe area atas');
        assert.ok(await click(nav, 'Menu'));
        await sleep(200);
        assert.ok(await click(drawer, 'Panduan Pengguna'));
        await sleep(200);
        const bounds = await ev(`(() => {
          const r = document.querySelector('[aria-labelledby="help-modal-title"]').getBoundingClientRect();
          return { top: r.top, bottom: innerHeight - r.bottom };
        })()`);
        assert.ok(bounds.top >= 58.5 && bounds.bottom >= 33.5, `Dialog keluar dari safe area: ${JSON.stringify(bounds)}`);
      }
      if (role === 'admin') {
        // A direct QR visit is one real browser entry, not synthetic steps Chrome may skip.
        await send('Page.navigate', { url: 'about:blank' });
        await sleep(150);
        const before = await send('Page.getNavigationHistory');
        await send('Page.navigate', { url: url + '?santri=s3&foto=1' });
        await sleep(2000);
        const after = await send('Page.getNavigationHistory');
        assert.equal(after.result.currentIndex, before.result.currentIndex + 1);
        assert.ok(await ev('Boolean(document.querySelector(\'[role="dialog"][aria-label="Input foto pakaian"]\'))'));
        assert.ok(await click('[role="dialog"][aria-label="Input foto pakaian"]', 'Tutup form input cepat'));
        await sleep(250);
        assert.ok(await ev('Boolean(document.querySelector(".gallery-view"))'));
        assert.equal(await ev('location.pathname'), '/__audit');
      }
      ws.close(); browser.kill(); await vite.close(); vite = null;
    }
    assert.deepEqual(failures, []);
  } finally {
    browser?.kill(); await vite?.close(); await rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
