// Uji beban AMAN untuk produksi: tidak login, tidak menulis data, tidak memanggil Auth/DB.
// Setiap "keluarga" meminta halaman, aset aplikasi, /api/health, dan jalur API tanpa token (401 sebelum menyentuh DB).
// Wajib CONFIRM_PRODUCTION=1. Batas total permintaan dijaga agar jauh di bawah kuota harian Workers Free (100.000).
// Pakai: CONFIRM_PRODUCTION=1 FAMILIES=314 WINDOW_SECONDS=60 node scripts/prod-load-smoke.mjs
import { setTimeout as delay } from 'node:timers/promises';

const base = (process.env.TARGET ?? 'https://inventaris.pondoktarunaalquran.my.id').replace(/\/$/, '');
const families = Number(process.env.FAMILIES ?? 314);
const windowSeconds = Number(process.env.WINDOW_SECONDS ?? 60);
const maxRequests = Number(process.env.MAX_REQUESTS ?? 4000);
if (process.env.CONFIRM_PRODUCTION !== '1') throw new Error('Set CONFIRM_PRODUCTION=1 untuk menjalankan terhadap produksi.');
if (!Number.isInteger(families) || families < 1 || families > 1000) throw new Error('FAMILIES tidak valid.');

const html = await (await fetch(`${base}/`, { cache: 'no-store' })).text();
const assets = [...new Set([...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]))];
if (assets.length === 0) throw new Error('Tidak menemukan aset aplikasi pada halaman.');
const skipAssets = process.env.SKIP_ASSETS === '1'; // ukur Worker saja; unduhan aset memenuhi bandwidth mesin penguji
const perFamily = (skipAssets ? 3 : 4 + assets.length); // halaman + aset + health + scan + session
if (families * perFamily > maxRequests) throw new Error(`Total permintaan ${families * perFamily} melebihi MAX_REQUESTS ${maxRequests}.`);
console.error(`Rencana: ${families} keluarga x ${perFamily} permintaan = ${families * perFamily} permintaan (kuota harian Free 100.000).`);

const results = new Map();
const note = (name, status, ms, bytes) => {
  const row = results.get(name) ?? { ms: [], status: {}, bytes: 0 };
  row.ms.push(ms); row.status[status] = (row.status[status] ?? 0) + 1; row.bytes += bytes;
  results.set(name, row);
};
async function hit(name, url, init) {
  const started = performance.now();
  try {
    const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(20000), ...init });
    const body = await response.arrayBuffer();
    note(name, response.status, performance.now() - started, body.byteLength);
  } catch (error) {
    note(name, error?.name === 'TimeoutError' ? 'timeout' : 'error', performance.now() - started, 0);
  }
}
async function family() {
  if (!skipAssets) {
    await hit('halaman', `${base}/`, { cache: 'no-store' });
    await Promise.all(assets.map((path) => hit('aset', `${base}${path}`)));
  }
  await hit('health', `${base}/api/health`);
  await hit('wali-scan-tanpa-token', `${base}/api/wali/scan`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  await hit('session-tanpa-token', `${base}/api/session`);
}

const p = (values, q) => values.slice().sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * q))];
const started = performance.now();
await Promise.all(Array.from({ length: families }, async () => { await delay(Math.random() * windowSeconds * 1000); await family(); }));
const total = [...results.values()].reduce((sum, row) => sum + row.ms.length, 0);
const summary = Object.fromEntries([...results].map(([name, row]) => [name, {
  n: row.ms.length, status: row.status, p50: Math.round(p(row.ms, 0.5)), p95: Math.round(p(row.ms, 0.95)), max: Math.round(Math.max(...row.ms)),
  mb: +(row.bytes / 1e6).toFixed(1),
}]));
console.log(JSON.stringify({ target: base, families, windowSeconds, totalRequests: total, seconds: Math.round((performance.now() - started) / 1000), summary }, null, 1));
