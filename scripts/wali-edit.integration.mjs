// Run against the local dev worker and Supabase with all migrations applied:
// SUPABASE_URL=... SUPABASE_PUBLISHABLE_KEY=... SUPABASE_SECRET_KEY=... node --test scripts/wali-edit.integration.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createClient } from '@supabase/supabase-js';

const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY, INVENTARIS_WORKER_URL = 'http://127.0.0.1:5173' } = process.env;
assert.ok(SUPABASE_URL && SUPABASE_PUBLISHABLE_KEY && SUPABASE_SECRET_KEY, 'explicit local stack credentials required');
for (const url of [SUPABASE_URL, INVENTARIS_WORKER_URL]) {
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname), 'loopback only');
}
const opts = { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: (url, init) => fetch(url, { ...init, redirect: 'error' }) } };
const service = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, opts);
const digest = token => createHash('sha256').update(token).digest('hex');
// service_role has no grant on foto_pakaian; fixture photos go through the local Postgres container.
function psql(sql) {
  const names = execFileSync('docker', ['ps', '--filter', 'name=supabase-.*-database-', '--format', '{{.Names}}'], { encoding: 'utf8' }).trim().split('\n').filter(Boolean);
  assert.equal(names.length, 1, 'one local database container expected');
  return execFileSync('docker', ['exec', '-i', names[0], 'psql', '-U', 'postgres', '-d', 'postgres', '-qAt', '-v', 'ON_ERROR_STOP=1'], { input: sql, encoding: 'utf8' }).trim();
}
async function data(promise) {
  const result = await promise;
  assert.ifError(result.error);
  return result.data;
}

test('guardian edit/delete on local Supabase', async (t) => {
  const ids = { users: [], students: [], categories: [] };
  const tag = randomUUID();
  let admin;
  async function account(role) {
    const email = `${role}-${tag}@inventaris.test`;
    const password = randomBytes(24).toString('base64url');
    const { user } = await data(service.auth.admin.createUser({ email, password, email_confirm: true, app_metadata: { inventory_profile: { role, nama: 'Edit test' } } }));
    ids.users.push(user.id);
    const client = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, opts);
    const { session } = await data(client.auth.signInWithPassword({ email, password }));
    // Fresh login = new session; a guardian session is bound to one student after its first scan.
    const relogin = async () => ({ token: (await data(createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, opts).auth.signInWithPassword({ email, password }))).session.access_token });
    return { client, token: session.access_token, id: user.id, relogin };
  }

  try {
    admin = await account('admin');
    const wali = await account('wali');
    const waliB = { ...wali, ...(await wali.relogin()) };
    const musyrifah = await account('musyrifah');
    const koordinator = await account('koordinator');
    const call = async (path, body, status, actor = wali, method = 'POST') => {
      const headers = { 'Content-Type': 'application/json' };
      if (actor) headers.Authorization = ['Bearer', actor.token].join(' ');
      const response = await fetch(new URL(path, INVENTARIS_WORKER_URL), { method, headers, body: JSON.stringify(body), redirect: 'error' });
      const json = await response.json();
      assert.equal(response.status, status, `${path}: ${json.error ?? ''}`);
      return response.ok ? json.data : json.error;
    };

    const room = await data(admin.client.from('kamar').insert({ kode: `E-${tag}`.toUpperCase(), nama: 'Edit test' }).select('id').single());
    ids.room = room.id;
    for (const suffix of ['A', 'B']) {
      const student = await data(admin.client.from('santri').insert({ kode: `EDIT-${tag}-${suffix}`.toUpperCase(), nama: `Edit ${suffix}`, kelas: 'Test', kamar_id: room.id }).select('id').single());
      ids.students.push(student.id);
    }
    const category = await data(admin.client.from('kategori_pakaian').insert({ nama: `Edit ${tag}` }).select('id').single());
    ids.categories.push(category.id);
    const [a, b] = ids.students;
    const { id: footwear } = await data(admin.client.from('kategori_pakaian').select('id').eq('nama', 'Sandal').eq('batas_jumlah', 1).single());
    const issue = santri_id => call('/api/admin/wali-qr', { santri_id }, 201, admin);
    const scan = (qr, actor = wali) => call('/api/wali/scan', { qr }, 200, actor);
    const { qr } = await issue(a);
    const { grant } = await scan(qr);
    const legacyCode = psql(`update public.santri set kode = (
      select 'T-' || n from generate_series(9500, 9998) n
      where not exists (select 1 from public.santri where kode = 'T-' || n) order by random() limit 1
    ) where id = '${b}' returning kode;`);
    const { grant: grantB } = await scan(legacyCode, waliB);
    const add = (g, kategori_id, fields = {}, actor = wali) => call('/api/wali/input', { grant: g, kategori_id, request_id: randomUUID(), ...fields }, 201, actor);
    const list = async (g, actor = wali) => (await call('/api/wali/pakaian', { grant: g }, 200, actor)).groups.flatMap(group => group.items.map(item => ({ ...item, kategori_id: group.kategori_id })));
    const row = id => data(service.from('pakaian').select('*').eq('id', id).maybeSingle());
    const audit = id => data(service.from('audit_log').select('aksi').eq('entity_type', 'pakaian').eq('entity_id', id));
    const ubah = (body, status, actor) => call('/api/wali/pakaian/ubah', body, status, actor);
    const hapus = (body, status, actor) => call('/api/wali/pakaian/hapus', body, status, actor);

    const mine = await add(grant, category.id, { warna: 'Biru', motif: 'Polos', ciri_khusus: 'Nama' });
    const theirs = await add(grantB, category.id, { warna: 'Merah' }, waliB);
    const photographed = await add(grant, category.id, { warna: 'Putih' });
    psql(`insert into public.foto_pakaian(pakaian_id, r2_key, mime_type, size_bytes) values ('${photographed.id}', 'test/${tag}.webp', 'image/webp', 10);`);

    await t.test('list items carry id and punya_foto', async () => {
      const items = await list(grant);
      assert.equal(items.find(item => item.id === mine.id)?.punya_foto, false);
      assert.equal(items.find(item => item.id === photographed.id).punya_foto, true);
      assert.equal(JSON.stringify(items).includes(a), false, 'student id must not leak');
      assert.deepEqual((await list(grantB, waliB)).map(item => item.id), [theirs.id]);
    });

    await t.test('edit own clothing, trim and null empties, keep category and status', async () => {
      const done = await ubah({ grant, pakaian_id: mine.id, warna: ' Hijau ', motif: '  ', ciri_khusus: ' Bordir ' }, 200);
      assert.deepEqual(done, { id: mine.id, warna: 'Hijau', motif: null, ciri_khusus: 'Bordir' });
      const stored = await row(mine.id);
      assert.deepEqual([stored.warna, stored.motif, stored.ciri_khusus, stored.kategori_id, stored.status, stored.santri_id, stored.created_by, stored.sumber], ['Hijau', null, 'Bordir', category.id, 'aktif', a, wali.id, 'wali']);
      assert.deepEqual((await list(grant)).find(item => item.id === mine.id), { id: mine.id, warna: 'Hijau', motif: null, ciri_khusus: 'Bordir', status: 'aktif', punya_foto: false, kategori_id: category.id });
      assert.ok((await audit(mine.id)).some(entry => entry.aksi === 'update'));
      await ubah({ grant, pakaian_id: mine.id, warna: 'x'.repeat(80), motif: 'x'.repeat(120), ciri_khusus: 'x'.repeat(240) }, 200);
      await ubah({ grant, pakaian_id: mine.id, warna: 'Hijau', motif: null }, 200);
      assert.deepEqual([(await row(mine.id)).motif, (await row(mine.id)).ciri_khusus], [null, null]);
    });

    await t.test('reject other student, bad shape and over-long text; row stays', async () => {
      await ubah({ grant, pakaian_id: theirs.id, warna: 'Hack' }, 404);
      await hapus({ grant, pakaian_id: theirs.id }, 404);
      await ubah({ grant, pakaian_id: randomUUID(), warna: 'X' }, 404);
      assert.equal((await row(theirs.id)).warna, 'Merah');
      assert.equal((await ubah({ grant: grantB, pakaian_id: theirs.id, warna: 'Jingga' }, 200, waliB)).warna, 'Jingga');
      for (const extra of [{ santri_id: a }, { kategori_id: footwear }, { status: 'diarsipkan', alasan_arsip: 'Tidak dibawa santri' }]) {
        await ubah({ grant, pakaian_id: mine.id, warna: 'X', ...extra }, 400);
      }
      await hapus({ grant, pakaian_id: mine.id, warna: 'X' }, 400);
      for (const body of [{ grant, pakaian_id: 'bukan-uuid' }, { grant, pakaian_id: 1 }, { grant }, { pakaian_id: mine.id },
        { grant: 'T-0001', pakaian_id: mine.id }, { grant: grant.replace('WG1-', 'WQ1-'), pakaian_id: mine.id }]) {
        await ubah({ ...body, warna: 'X' }, 400);
        await hapus(body, 400);
      }
      await ubah({ grant, pakaian_id: mine.id, warna: 'x'.repeat(81) }, 400);
      await ubah({ grant, pakaian_id: mine.id, warna: 1 }, 400);
      assert.equal((await row(mine.id)).warna, 'Hijau');
    });

    await t.test('archived clothing cannot be edited or deleted', async () => {
      const archived = await add(grant, category.id, { warna: 'Arsip' });
      psql(`update public.pakaian set status = 'diarsipkan', alasan_arsip = 'Tidak dibawa santri' where id = '${archived.id}';`);
      await ubah({ grant, pakaian_id: archived.id, warna: 'Baru' }, 404);
      await hapus({ grant, pakaian_id: archived.id }, 404);
      assert.deepEqual([(await row(archived.id)).warna, (await row(archived.id)).status], ['Arsip', 'diarsipkan']);
    });

    await t.test('delete without photo lowers quota, preserves audit and rejects retry', async () => {
      const target = await add(grant, footwear, { warna: 'Hitam' });
      const quota = async () => (await scan(qr)).kategori.find(k => k.id === footwear).terisi;
      await call('/api/wali/input', { grant, kategori_id: footwear, request_id: randomUUID() }, 409);
      assert.equal(await quota(), 1);
      assert.deepEqual(await hapus({ grant, pakaian_id: target.id }, 200), { id: target.id, deleted: true });
      assert.equal(await row(target.id), null);
      const after = await list(grant);
      assert.equal(after.some(item => item.id === target.id), false);
      assert.equal(await quota(), 0);
      await hapus({ grant, pakaian_id: target.id }, 404);
      assert.deepEqual(await list(grant), after);
      assert.deepEqual((await audit(target.id)).map(entry => entry.aksi).sort(), ['delete', 'insert']);
      await add(grant, footwear, {});
      assert.equal(await quota(), 1);
    });

    await t.test('photographed clothing: 409 and row stays', async () => {
      assert.equal(await hapus({ grant, pakaian_id: photographed.id }, 409), 'Pakaian ini sudah difoto musyrifah. Hubungi musyrifah untuk menghapusnya.');
      assert.equal((await row(photographed.id)).warna, 'Putih');
      psql(`do $$ begin if (select count(*) from public.foto_pakaian where pakaian_id = '${photographed.id}') <> 1 then raise exception 'photo row missing'; end if; end $$;`);
      await ubah({ grant, pakaian_id: photographed.id, warna: 'Krem' }, 200);
      assert.equal((await row(photographed.id)).warna, 'Krem');
    });

    await t.test('invalid, expired and revoked grants fail; non-wali and anonymous are refused', async () => {
      await ubah({ grant: `WG1-${randomBytes(32).toString('base64url')}`, pakaian_id: mine.id, warna: 'X' }, 403);
      await hapus({ grant: `WG1-${randomBytes(32).toString('base64url')}`, pakaian_id: mine.id }, 403);
      const expired = `WG1-${randomBytes(32).toString('base64url')}`;
      await data(service.rpc('wali_scan', { p_token_hash: digest(qr), p_grant_hash: digest(expired), p_ttl_seconds: -1 }));
      await ubah({ grant: expired, pakaian_id: mine.id, warna: 'X' }, 403);
      await hapus({ grant: expired, pakaian_id: mine.id }, 403);
      for (const actor of [admin, musyrifah, koordinator]) {
        await ubah({ grant, pakaian_id: mine.id, warna: 'X' }, 403, actor);
        await hapus({ grant, pakaian_id: mine.id }, 403, actor);
      }
      await ubah({ grant, pakaian_id: mine.id, warna: 'X' }, 401, null);
      await hapus({ grant, pakaian_id: mine.id }, 401, null);
      const denied = await wali.client.rpc('wali_update_pakaian', { p_wali_id: wali.id, p_grant_hash: digest(grant), p_pakaian_id: mine.id, p_warna: 'X', p_motif: null, p_ciri: null });
      assert.equal(denied.error?.code, '42501');
      const deniedDelete = await wali.client.rpc('wali_delete_pakaian', { p_wali_id: wali.id, p_grant_hash: digest(grant), p_pakaian_id: mine.id });
      assert.equal(deniedDelete.error?.code, '42501');
      await call('/api/admin/wali-qr', { santri_id: a }, 200, admin, 'DELETE');
      await ubah({ grant, pakaian_id: mine.id, warna: 'X' }, 403);
      await hapus({ grant, pakaian_id: mine.id }, 403);
      assert.equal((await row(mine.id)).warna, 'Hijau');
    });

    await t.test('update and delete share rate limit', async () => {
      // Batas kini per sesi login (bukan per akun bersama): kunci memakai session_id dari JWT waliB.
      const sessionB = JSON.parse(Buffer.from(waliB.token.split('.')[1], 'base64url')).session_id;
      psql(`update public.wali_rate_limits set hits = 59, window_start = now() where key = 'edit:${sessionB}';`);
      await ubah({ grant: grantB, pakaian_id: theirs.id, warna: 'Kuning' }, 200, waliB);
      await hapus({ grant: grantB, pakaian_id: theirs.id }, 429, waliB);
      assert.equal((await row(theirs.id)).warna, 'Kuning');
    });
  } finally {
    try {
      if (ids.students.length) {
        const list = ids.students.map(id => `'${id}'`).join(',');
        psql(`delete from public.foto_pakaian where pakaian_id in (select id from public.pakaian where santri_id in (${list}));`);
        await data(service.from('pakaian').delete().in('santri_id', ids.students));
        await data(service.from('santri').delete().in('id', ids.students));
      }
      if (ids.categories.length) await data(admin.client.from('kategori_pakaian').delete().in('id', ids.categories));
      if (ids.room) await data(admin.client.from('kamar').delete().eq('id', ids.room));
    } finally {
      try {
        if (ids.users.length) psql(`delete from public.wali_rate_limits where split_part(key, ':', 2) in (${ids.users.map(id => `'${id}'`).join(',')}) or key like 'edit:%' and window_start > now() - interval '5 minutes';`);
      } finally {
        for (const user of ids.users.reverse()) await data(service.auth.admin.deleteUser(user));
      }
    }
  }
});
