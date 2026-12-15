// Requires the local Worker, Supabase migrations, and demo setup. Uses only disposable fixtures.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseEnv } from 'node:util';
import { createClient } from '@supabase/supabase-js';

const env = parseEnv(readFileSync(new URL('../.dev.vars', import.meta.url), 'utf8'));
const { password } = JSON.parse(readFileSync(new URL('../.local/demo-credentials.json', import.meta.url), 'utf8'));
const worker = process.env.INVENTARIS_WORKER_URL ?? 'http://127.0.0.1:5173';
for (const url of [worker, env.SUPABASE_URL]) assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname));
const localFetch = (url, opts) => fetch(url, { ...opts, redirect: 'error' });
const options = { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: localFetch } };
const service = createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, options);

async function login(email, pass = password) {
  const client = createClient(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY, options);
  const { data, error } = await client.auth.signInWithPassword({ email, password: pass });
  assert.ifError(error);
  return { client, token: data.session.access_token };
}

async function call(token, route, status, method = 'GET', body) {
  const res = await localFetch(`${worker}${route}`, { method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  const json = await res.json();
  assert.ok([status].flat().includes(res.status), `${method} ${route}: ${res.status} ${json.error ?? res.statusText}`);
  if (res.status === 409 && /^(?:\/api\/pakaian|\/api\/wali\/input|\/api\/clothing-match\/commit)/.test(route)) {
    assert.match(json.error, /\bSelimut\b/.test(json.error) ? /\b2 buah\b/ : /\b1 pasang\b/);
  }
  return Array.isArray(status) ? res.status : json.data;
}

test('staff and wali share one footwear slot; uniforms stay uncapped', async () => {
  const { token: admin } = await login('admin@inventaris.test');
  const { client: staffDb, token: staff } = await login('musyrifah01@inventaris.test');
  const cats = await call(staff, '/api/kategori', 200);
  const footwear = cats.find(c => c.nama.trim().toLowerCase() === 'sandal');
  const uniform = cats.find(c => c.nama.trim().toLowerCase() === 'seragam sekolah');
  assert.equal(footwear?.batas_jumlah, 1, 'Sandal/Sepatu has a one-pair cap');
  assert.equal(uniform?.batas_jumlah, null, 'Seragam Sekolah has no numeric cap');

  const room = (await call(admin, '/api/kamar', 200)).find(r => r.kode === 'K01');
  const tag = randomUUID();
  const email = `kategori-${tag}@inventaris.test`;
  const waliPassword = randomBytes(24).toString('base64url');
  const student = await call(admin, '/api/santri', 201, 'POST', { kode: `LIMIT-${tag.slice(0, 12)}`, nama: 'Uji Batas Kategori', kelas: 'Uji', kamar_id: room.id });
  let waliUser;
  try {
    waliUser = await call(admin, '/api/staff', 201, 'POST', { email, password: waliPassword, nama: 'Wali Uji Batas', role: 'wali' });
    const { token: wali } = await login(email, waliPassword);
    const { qr } = await call(admin, '/api/admin/wali-qr', 201, 'POST', { santri_id: student.id });
    const { grant, kategori } = await call(wali, '/api/wali/scan', 200, 'POST', { qr });
    assert.equal(kategori.find(c => c.id === footwear.id)?.batas_jumlah, 1);
    assert.equal(kategori.find(c => c.id === uniform.id)?.batas_jumlah, null);
    const addStaff = (category, status) => call(staff, '/api/pakaian', status, 'POST', { santri_id: student.id, kategori_id: category.id });
    const addWali = (category, status) => call(wali, '/api/wali/input', status, 'POST', { grant, kategori_id: category.id, request_id: randomUUID() });
    const edit = (id, body, status) => call(staff, `/api/pakaian/${id}`, status, 'PATCH', body);

    const blanket = cats.find(c => c.nama === 'Selimut');
    assert.equal(blanket?.batas_jumlah, 2, 'Selimut dibatasi dua buah');
    assert.equal(kategori.find(c => c.id === blanket.id)?.batas_jumlah, 2);
    await addStaff(blanket, 201);
    await addWali(blanket, 201);
    await addStaff(blanket, 409);
    await addWali(blanket, 409);

    const first = await addStaff(footwear, 201);
    const shoes = cats.find(c => c.nama === 'Sepatu');
    assert.equal(shoes?.batas_jumlah, 1);
    await addWali(shoes, 201);
    await addStaff(shoes, 409);
    await addStaff(footwear, 409);
    await addWali(footwear, 409);
    const shirt = await addStaff(uniform, 201);
    await addWali(uniform, 201);
    await addWali(uniform, 201);
    await edit(first.id, { status: 'diarsipkan', alasan_arsip: 'Tidak dibawa santri' }, 200);
    const waliFootwear = await addWali(footwear, 201);
    await addWali(footwear, 409);
    await addStaff(footwear, 409);
    await edit(first.id, { status: 'aktif' }, 409);
    await edit(shirt.id, { kategori_id: footwear.id }, 409);
    const direct = await staffDb.from('pakaian').insert({ santri_id: student.id, kategori_id: footwear.id });
    assert.equal(direct.status, 409, 'Data API enforces the same limit');

    // Stage metadata only: the rejected commit never uploads or queues a photo.
    const { data: staging, error } = await staffDb.rpc('clothing_match_stage', {
      p_santri_id: student.id, p_r2_key: `test/${tag}.webp`, p_size_bytes: 1,
      p_checksum: randomBytes(32).toString('hex'), p_warna_ai: null,
    });
    assert.ifError(error);
    await call(staff, '/api/clothing-match/commit', 409, 'POST', { staging_id: staging.staging_id, mode: 'create', kategori_id: footwear.id });

    await edit(waliFootwear.id, { status: 'diarsipkan', alasan_arsip: 'Tidak dibawa santri' }, 200);
    const race = await Promise.all([addStaff(footwear, [201, 409]), addWali(footwear, [201, 409])]);
    assert.deepEqual(race.sort(), [201, 409]);
  } finally {
    try { await call(admin, `/api/santri/${student.id}`, 200, 'DELETE'); }
    finally { if (waliUser) assert.ifError((await service.auth.admin.deleteUser(waliUser.user_id)).error); }
  }
});
