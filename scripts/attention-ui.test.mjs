import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import tailwindcss from '@tailwindcss/vite';
import { createServer } from 'vite';

const chrome = [process.env.CHROME_PATH, process.env.CHROME_BIN,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium'].find(path => path && existsSync(path));

test('Chrome 390px: panel tindakan admin', {
  skip: !chrome && 'Chrome tidak ditemukan; atur CHROME_PATH', timeout: 90_000,
}, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'attention-'));
  const profile = join(scratch, 'chrome');
  let report, vite, browser, exited, socket, timer;
  const result = new Promise(resolve => { report = resolve; });
  const entry = '/attention-fixture.js';
  try {
    vite = await createServer({
      configFile: false, logLevel: 'error', cacheDir: join(scratch, 'vite'),
      server: { host: '127.0.0.1', port: 0, ws: false },
      optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-dev-runtime', 'lucide-react'] },
      plugins: [tailwindcss(), {
        name: 'attention-fixture',
        resolveId: id => id === entry ? id : null,
        load: id => id !== entry ? null : `
          import { createElement } from 'react';
          import { flushSync } from 'react-dom';
          import { createRoot } from 'react-dom/client';
          import { AttentionPanel } from '/src/components/AttentionPanel.tsx';
          import '/src/styles.css';
          export const flow = ${browserFlow};`,
        configureServer(server) {
          server.middlewares.use('/__attention', (_req, res) => {
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
              <main id="root"></main><script type="module">
                const report = body => fetch('/__attention_result', { method: 'POST', body });
                import('${entry}').then(({ flow }) => flow()).then(
                  () => report('PASS'), error => report(error.stack || String(error)));
              </script>`);
          });
          server.middlewares.use('/__attention_result', async (req, res) => {
            req.setEncoding('utf8');
            let body = '';
            for await (const chunk of req) body += chunk;
            res.end();
            report(body);
          });
        },
      }],
    });
    await vite.listen();
    browser = spawn(chrome, ['--headless', '--no-first-run', '--disable-background-networking',
      '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    browser.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-3000); });
    exited = once(browser, 'close');
    const run = async () => {
      let port;
      for (let i = 0; i < 150 && !port && browser.exitCode === null; i++) {
        const address = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(error => {
          if (error.code !== 'ENOENT') throw error;
          return '';
        });
        port = address.split('\n')[0];
        if (!port) await delay(100);
      }
      assert.ok(port, `Chrome tidak membuka DevTools: ${stderr}`);
      const tabs = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      socket = new WebSocket(tabs.find(tab => tab.type === 'page').webSocketDebuggerUrl);
      await once(socket, 'open');
      let id = 0;
      const cdp = (method, params) => new Promise((resolve, reject) => {
        const request = ++id;
        function receive(event) {
          const reply = JSON.parse(event.data);
          if (reply.id !== request) return;
          socket.removeEventListener('message', receive);
          if (reply.error || reply.result?.errorText) reject(new Error(JSON.stringify(reply)));
          else resolve(reply.result);
        }
        socket.addEventListener('message', receive);
        socket.send(JSON.stringify({ id: request, method, params }));
      });
      await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      await cdp('Page.navigate', { url: `http://127.0.0.1:${vite.httpServer.address().port}/__attention` });
      return result;
    };
    assert.equal(await Promise.race([
      run(), exited.then(([code]) => `Chrome keluar sebelum selesai: ${code}`),
      new Promise(resolve => { timer = setTimeout(() => resolve('Chrome tidak menyelesaikan tes panel'), 75_000); }),
    ]), 'PASS');
  } finally {
    clearTimeout(timer);
    socket?.close();
    browser?.kill();
    await Promise.allSettled([exited, vite?.close()]);
    await rm(scratch, { recursive: true, force: true });
  }
});

test('dasbor memakai hak admin sesi aktif', async () => {
  const main = await readFile(new URL('../src/main.tsx', import.meta.url), 'utf8');
  assert.ok(main.includes('<AttentionPanel') && main.includes('isAdmin={isAdmin}'));
  assert.match(main, /const isAdmin = profile\?\.role === "admin"/);
});

async function browserFlow() {
  const root = createRoot(document.querySelector('#root'));
  const text = () => document.querySelector('#panel-fixture').innerText;
  const buttons = () => [...document.querySelectorAll('button')];
  const click = label => flushSync(() => buttons().find(b => b.textContent === label).click());
  const paint = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const check = (ok, message) => { if (!ok) throw new Error(message); };
  const pending = [], opened = [], filters = [];
  const fetchFixture = path => {
    check(path === '/api/perhatian', 'Rute salah');
    return new Promise((resolve, reject) => pending.push({ resolve, reject }));
  };
  const api = async path => (await fetchFixture(path)).data;
  const render = (isAdmin, roomName = () => 'Asiyah 1') => flushSync(() => root.render(createElement('div', null,
    createElement('nav', null, 'Menu dasbor'),
    createElement('div', { id: 'panel-fixture' }, createElement(AttentionPanel, {
      isAdmin, api, roomName, navigate: (...args) => opened.push(args), onFilter: f => filters.push(f),
    })))));
  const item = (kode, tingkat, jumlah, judul) => ({ kode, tingkat, jumlah, judul, keterangan: 'Keterangan', contoh: [], per_kamar: [] });
  const before = { tanggal_masuk: '2026-12-31', hari_ke_masuk: 15, fase: 'sebelum_masuk', batas_belum_difoto_hari: 3,
    dihitung_pada: '2026-12-16T01:00:00Z', items: [item('tanpa_qr_wali','tinggi',0,'QR wali'),
      item('verifikasi_lama','info',1,'Verifikasi'), item('foto_bermasalah','sedang',2,'Foto bermasalah'),
      {...item('wali_belum_mengisi','tinggi',3,'Wali belum mengisi'), per_kamar:[{kamar_id:'k1',jumlah:3}],
        contoh:[{santri_id:'s9', nama:'S'.repeat(90),kode:'S09',kamar_id:'k1',keterangan:'Belum mengisi'}]}] };
  const after = {...before, hari_ke_masuk:-4, fase:'setelah_masuk', items:[item('belum_difoto_lama','sedang',3,'Belum difoto lama')]};
  try {
    render(false); await paint(); check(!text() && !pending.length, 'Nonadmin tidak boleh memuat panel');
    render(true); check(document.querySelector('[role=status]') && pending.length === 1, 'Status memuat');
    check(document.querySelector('#attention-title')?.textContent === 'Perlu Tindakan', 'Judul harus Perlu Tindakan');
    pending[0].reject(Error('Gagal')); await paint();
    check(text().includes('Panel perlu tindakan belum dapat dimuat.') && !text().includes('Aman'), 'Galat bukan aman');
    click('Coba lagi'); pending[1].resolve({data:before}); await paint();
    check(text().includes('Santri masuk 31 Desember 2026 · H-15'), 'Tanggal sebelum masuk');
    const headings = [...document.querySelectorAll('h3')].map(h => h.textContent).join('|');
    check(headings === 'Wali belum mengisi|Foto bermasalah|Verifikasi|Aman', 'Urutan prioritas: '+headings);
    check(text().indexOf('QR wali') > text().indexOf('Aman') && ['Segera','Perlu perhatian','Info','Asiyah 1'].every(s => text().includes(s)), 'Label kartu dan kamar');
    check(innerWidth === 390 && document.documentElement.scrollWidth <= 390, 'Panel meluap');
    check(buttons().every(b => b.offsetWidth >= 44 && b.offsetHeight >= 44), 'Target sentuh terlalu kecil');
    click('Buka'); check(JSON.stringify(opened) === '[["santri","s9"]]', 'Navigasi contoh');
    click('Lihat semua'); check(filters[0] === 'belum_dimulai', 'Filter wali');
    click('Segarkan'); click('Segarkan'); pending[3].resolve({data:after}); await paint();
    pending[2].resolve({data:before}); await paint();
    check(text().includes('H+4 sejak santri masuk') && text().includes('Belum difoto lama'), 'Respons basi mengganti data terbaru');
    click('Lihat semua'); check(filters[1] === 'belum_difoto', 'Filter foto');
    click('Segarkan'); pending[4].resolve({data:{...after,hari_ke_masuk:0}}); await paint();
    check(text().includes('Hari ini santri masuk'), 'Hari masuk');
    click('Segarkan'); render(false); pending[5].resolve({data:before}); await paint();
    check(!text() && pending.length === 6, 'Panel muncul setelah akses dicabut');

    const menuAlive = () => document.querySelector('#root nav')?.innerText === 'Menu dasbor';
    const errors = [];
    const record = e => errors.push(String(e.reason ?? e.message));
    window.addEventListener('error', record);
    window.addEventListener('unhandledrejection', record);
    try {
      for (const [label, data] of [
        ['array', []], ['objek kosong', {}], ['items null', {items:null}],
        ['item tidak lengkap', {items:[{kode:'wali_belum_mengisi'}]}],
        ['tingkat aneh', {...after, items:[{...after.items[0], tingkat:'aneh'}]}],
        ['hari berupa string', {...before, hari_ke_masuk:'15'}],
      ]) {
        render(true); pending.at(-1).resolve({data}); await paint();
        const alert = document.querySelector('#panel-fixture [role=alert]');
        check(alert?.innerText.includes('Panel perlu tindakan belum dapat dimuat.'), label + ': bukan gagal muat');
        check(alert.querySelector('button')?.innerText === 'Coba lagi' && !text().includes('Aman'), label + ': status salah');
        check(menuAlive(), label + ': menu hilang');
        click('Coba lagi'); pending.at(-1).resolve({data:before}); await paint();
        check(text().includes('Wali belum mengisi') && !document.querySelector('[role=alert]'), label + ': tidak pulih');
        check(!errors.length, label + ': ' + errors.join('; '));
        render(false);
      }
    } finally {
      window.removeEventListener('error', record);
      window.removeEventListener('unhandledrejection', record);
    }
    render(true, () => { throw Error('Galat render kamar'); });
    pending.at(-1).resolve({data:before}); await paint();
    check(document.querySelector('#panel-fixture h2')?.textContent === 'Perlu Tindakan', 'Judul cadangan harus Perlu Tindakan');
    check(document.querySelector('#panel-fixture [role=alert]')?.innerText.includes('Panel perlu tindakan belum dapat ditampilkan.'), 'Fallback render hilang');
    check(menuAlive(), 'Galat render menjatuhkan dasbor');
  } finally { root.unmount(); }
}
