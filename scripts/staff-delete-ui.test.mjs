import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createServer } from 'vite';

const chrome = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium'].find((path) => path && existsSync(path));

test('Staff account deletion confirms the selected identity and recovers from a failed request', {
  skip: !chrome && 'Chrome not found; set CHROME_PATH', timeout: 25_000,
}, async () => {
  const temp = await mkdtemp(join(tmpdir(), 'staff-delete-ui-'));
  const result = Promise.withResolvers();
  const vite = await createServer({
    configFile: false, cacheDir: join(temp, 'vite'),
    server: { host: '127.0.0.1', port: 0, ws: false, hmr: false },
    resolve: { alias: { '@supabase/supabase-js': '\0staff-auth' } },
    define: { 'import.meta.env.VITE_SUPABASE_URL': '"https://auth.invalid"', 'import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY': '"fixture-key"' },
    plugins: [{
      name: 'staff-delete-fixture',
      resolveId(id) { if (id === '\0staff-auth') return id; },
      load(id) {
        if (id === '\0staff-auth') return `export const createClient = () => ({ auth: {
          getSession: async () => ({ data: { session: { user: { id: 'admin' }, access_token: 'fixture' } } }),
          onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
        } });`;
      },
      configureServer(server) {
        server.middlewares.use('/__staff_delete', (_req, res) => {
          res.setHeader('Content-Type', 'text/html');
          res.end(`<!doctype html><div id="root"></div><script type="module">
            const report = body => fetch('/__staff_result', { method: 'POST', body });
            window.addEventListener('error', event => report(event.error?.stack || event.message));
            await (${browserFlow})().then(() => report(''), error => report(error.stack || String(error)));
          </script>`);
        });
        server.middlewares.use('/__staff_result', async (req, res) => {
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          res.end();
          result.resolve(Buffer.concat(chunks).toString());
        });
      },
    }],
  });
  let browser, exited, timer;
  try {
    await vite.listen();
    browser = spawn(chrome, ['--headless', '--no-first-run', '--disable-background-networking',
      `--user-data-dir=${join(temp, 'chrome')}`, `http://127.0.0.1:${vite.httpServer.address().port}/__staff_delete`],
    { stdio: 'ignore' });
    exited = once(browser, 'close');
    assert.equal(await Promise.race([
      result.promise,
      exited.then(([code]) => `Chrome exited early: ${code}`),
      new Promise((resolve) => { timer = setTimeout(() => resolve('Browser did not finish'), 15_000); }),
    ]), '');
  } finally {
    clearTimeout(timer);
    browser?.kill();
    await Promise.allSettled([exited, vite.close()]);
    await rm(temp, { recursive: true, force: true });
  }
});

async function browserFlow() {
  const check = (condition, message) => { if (!condition) throw new Error(message); };
  const waitFor = async (find, message) => {
    for (let i = 0; i < 200; i++) {
      const value = find();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    throw new Error(`${message}\n${document.body.innerText.slice(0, 400)}`);
  };
  const admin = { user_id: 'admin', nama: 'Admin Uji', email: 'admin@example.test', role: 'admin', aktif: true };
  const target = { ...admin, user_id: 'staff-uji', email: 'staff@example.test', role: 'musyrifah' };
  const endpoint = `/api/staff/${target.user_id}`;
  const json = (data, status = 200) => Response.json(data, { status });
  let deleted = false, staffReads = 0, deletes = 0, pending;
  const realFetch = window.fetch;
  window.fetch = async (path, options) => {
    if (!String(path).startsWith('/api/')) return realFetch(path, options);
    if (options?.method === 'DELETE') {
      check(path === endpoint, `Wrong delete target: ${path}`);
      deletes++;
      pending = Promise.withResolvers();
      return pending.promise;
    }
    if (path === '/api/session') return json({ data: admin });
    if (path === '/api/staff') {
      staffReads++;
      return json({ data: deleted ? [admin] : [admin, target] });
    }
    if (path === '/api/dashboard') return json({ data: { totals: { menunggu_verifikasi: 0, perlu_perbaikan: 0 }, rooms: [] } });
    return json({ data: [] });
  };
  let prompt, confirmed = false;
  window.confirm = (message) => { prompt = message; return confirmed; };
  const row = email => [...document.querySelectorAll('tbody tr')].find(el => el.textContent.includes(email));
  const deleteButton = email => [...(row(email)?.querySelectorAll('button') ?? [])].find(el => el.textContent === 'Hapus akun');
  await import('/src/main.tsx');
  const nav = await waitFor(() => [...document.querySelectorAll('button')].find(el => el.textContent.trim() === 'Akun Petugas'), 'Staff navigation missing');
  const rail = nav.closest('aside');
  check(getComputedStyle(rail).backgroundImage.includes('gradient'), 'Sidebar palette missing');
  check(rail.querySelector('[aria-current="page"]')?.textContent.includes('Dashboard'), 'Active dashboard missing');
  nav.click();
  await waitFor(() => row(target.email), 'Staff account row missing');
  // Go Back and Forward through real same-document browser history.
  check(history.state !== null, 'Menu navigation did not register browser history');
  history.back();
  await waitFor(() => document.querySelector('main h1')?.textContent === 'Dashboard', 'Back did not restore Dashboard');
  history.forward();
  await waitFor(() => row(target.email), 'Forward did not restore Akun Petugas');
  check(staffReads === 1, 'Back/Forward reloaded the app');
  check(nav.getAttribute('aria-current') === 'page', 'Active navigation did not follow selection');
  check(getComputedStyle(document.documentElement).getPropertyValue('--inv-lagoon').trim() === '#2d3a47', 'Missing shared app palette');
  check(getComputedStyle(row(target.email).closest('table').querySelector('th')).color === 'rgb(45, 58, 71)', 'Staff table header not themed');
  const button = deleteButton(target.email);
  check(button, 'Hapus akun missing on selected staff row');
  const ownButton = deleteButton(admin.email);
  check(!ownButton || ownButton.disabled, 'Admin can delete own account');
  button.click();
  check(prompt?.includes(target.nama) && prompt.includes(target.email) && !prompt.includes(admin.email), 'Confirmation did not identify selected account');
  check(deletes === 0, 'Cancel sent DELETE');

  confirmed = true;
  button.click();
  button.click();
  check(deletes === 1, 'Repeated click sent duplicate DELETE');
  await waitFor(() => button.disabled, 'Delete action stayed enabled in flight');
  pending.resolve(json({ error: 'Akun masih dirujuk.' }, 409));
  await waitFor(() => document.querySelector('[role=alert]')?.textContent.includes('Akun masih dirujuk.'), 'API error was not shown');
  check(staffReads === 1 && row(target.email), 'Failed deletion changed account list');

  const retry = deleteButton(target.email);
  check(retry && !retry.disabled, 'Cannot retry after failure');
  retry.click();
  check(deletes === 2, 'Retry did not submit DELETE');
  deleted = true;
  pending.resolve(json({ data: { deleted: true } }));
  await waitFor(() => staffReads === 2 && !row(target.email), 'Success did not refresh staff list');
  check(row(admin.email) && !document.querySelector('[role=alert]'), 'Success left stale error or removed wrong row');
}
