// Run against a disposable local Supabase stack with all migrations applied:
// SUPABASE_URL=... SUPABASE_PUBLISHABLE_KEY=... SUPABASE_SECRET_KEY=... node --test scripts/wali-batch.integration.mjs
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { createServer } from 'vite';

const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY } = process.env;
assert.ok(SUPABASE_URL && SUPABASE_PUBLISHABLE_KEY && SUPABASE_SECRET_KEY, 'explicit disposable stack credentials required');
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(SUPABASE_URL).hostname), 'loopback only');
const opts = { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: (url, init) => fetch(url, { ...init, redirect: 'error' }) } };
const service = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, opts);
async function data(promise) {
  const result = await promise;
  assert.ifError(result.error);
  return result.data;
}

const item = (fields = {}) => ({ request_id: randomUUID(), ...fields });

test('guardian batch on local Supabase', async (t) => {
  const vite = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, appType: 'custom', logLevel: 'silent' });
  const ids = { users: [], students: [], categories: [] };
  const tag = randomUUID();
  let admin;
  async function account(role) {
    const email = `${role}-${tag}@inventaris.test`;
    const password = randomBytes(24).toString('base64url');
    const { user } = await data(service.auth.admin.createUser({ email, password, email_confirm: true, app_metadata: { inventory_profile: { role, nama: 'Batch test' } } }));
    ids.users.push(user.id);
    const login = async () => {
      const client = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, opts);
      const { session } = await data(client.auth.signInWithPassword({ email, password }));
      return { client, token: session.access_token, id: user.id };
    };
    return { ...(await login()), login };
  }

  try {
    const { phaseWali } = await vite.ssrLoadModule('/worker/wali.ts');
    admin = await account('admin');
    const wali = await account('wali');
    const call = async (path, body, status, actor = wali, method = 'POST') => {
      const request = new Request(`http://127.0.0.1${path}`, { method,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${actor.token}` }, body: JSON.stringify(body) });
      const response = await phaseWali(request, path, { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY });
      const json = await response.json();
      assert.ok([status].flat().includes(response.status), `${path}: expected ${status}, got ${response.status}: ${json.error ?? ''}`);
      return Array.isArray(status) ? response.status : json.data;
    };
    const room = await data(admin.client.from('kamar').insert({ kode: `B-${tag}`.toUpperCase(), nama: 'Batch test' }).select('id').single());
    ids.room = room.id;
    for (const suffix of ['A', 'B']) {
      const student = await data(admin.client.from('santri').insert({ kode: `BATCH-${tag}-${suffix}`.toUpperCase(), nama: `Batch ${suffix}`, kelas: 'Test', kamar_id: room.id }).select('id').single());
      ids.students.push(student.id);
    }
    for (const suffix of ['A', 'B']) {
      const category = await data(admin.client.from('kategori_pakaian').insert({ nama: `Batch ${suffix} ${tag}` }).select('id').single());
      ids.categories.push(category.id);
    }
    const [a, b] = ids.students;
    const [kategori_id, otherCategory] = ids.categories;
    const { id: footwear } = await data(admin.client.from('kategori_pakaian').select('id').eq('nama', 'Sandal').eq('batas_jumlah', 1).single());
    const issue = santri_id => call('/api/admin/wali-qr', { santri_id }, 201, admin);
    const scan = qr => call('/api/wali/scan', { qr }, 200);
    const { qr } = await issue(a);
    const { grant } = await scan(qr);
    // Satu login hanya boleh satu santri: santri B dipindai oleh login wali kedua (sesi baru).
    const waliB = await wali.login(); // login ulang akun wali yang sama = sesi baru (database hanya mengizinkan satu akun wali aktif)
    const { grant: otherGrant } = await call('/api/wali/scan', { qr: (await issue(b)).qr }, 200, waliB);
    const submit = (body, status, actor) => call('/api/wali/input', body, status, actor);
    const rows = student => data(service.from('pakaian').select('id,kategori_id,wali_request_id,warna,motif,ciri_khusus,sumber,created_by,status').eq('santri_id', student));
    const batch = { grant, kategori_id, items: [item({ warna: ' Biru ', motif: ' ', ciri_khusus: ' Bordir ' }), item({ warna: 'Hijau' })] };

    await t.test('insert distinct attributable rows and replay after fresh scan', async () => {
      assert.deepEqual(await submit(batch, 201), { count: 2 });
      assert.deepEqual(await submit({ ...batch, grant: (await scan(qr)).grant, items: [...batch.items].reverse() }, 200), { count: 2 });
      const found = await rows(a);
      assert.equal(found.length, 2);
      assert.equal(new Set(found.map(row => row.id)).size, 2);
      for (const row of found) {
        assert.equal(row.kategori_id, kategori_id);
        assert.equal(row.sumber, 'wali');
        assert.equal(row.created_by, wali.id);
        assert.equal(row.status, 'aktif');
      }
      const first = found.find(row => row.wali_request_id === batch.items[0].request_id);
      assert.deepEqual([first.warna, first.motif, first.ciri_khusus], ['Biru', null, 'Bordir']);
      assert.equal(found.find(row => row.wali_request_id === batch.items[1].request_id).warna, 'Hijau');
    });
    await t.test('reject cross-student, category, payload and partial replays', async () => {
      const fresh = item();
      await submit({ ...batch, grant: otherGrant }, 409);
      await submit({ ...batch, kategori_id: otherCategory }, 409);
      await submit({ ...batch, items: [{ ...batch.items[0], warna: 'Merah' }, batch.items[1]] }, 409);
      await submit({ ...batch, items: [batch.items[0]] }, 409);
      await submit({ ...batch, items: [batch.items[0], fresh] }, 409);
      assert.equal((await rows(a)).length, 2);
      assert.deepEqual(await rows(b), []);
    });

    await t.test('roll back over-quota batch and share quota with single input', async () => {
      const first = item(), second = item();
      const limited = { grant, kategori_id: footwear };
      await submit({ ...limited, items: [first, second] }, 409);
      assert.equal((await rows(a)).filter(row => row.kategori_id === footwear).length, 0);
      const single = await submit({ ...limited, ...first }, 201);
      assert.deepEqual(single, { id: single.id, kategori_id: footwear, replayed: false });
      assert.deepEqual(await submit({ ...limited, ...first }, 200), { ...single, replayed: true });
      await submit({ ...limited, ...first, grant: otherGrant }, 409);
      await submit({ ...limited, items: [second] }, 409);
      assert.equal((await rows(a)).filter(row => row.kategori_id === footwear).length, 1);
    });

    await t.test('validate input shape before inserting', async () => {
      for (const items of [null, [], Array.from({ length: 31 }, () => item()), [[]], [null],
        [batch.items[0], { ...batch.items[0], request_id: batch.items[0].request_id.toUpperCase() }],
        [item({ santri_id: b })], [item({ warna: 1 })], [item({ warna: 'x'.repeat(81) })]]) {
        await submit({ ...batch, items }, 400);
      }
      await submit({ ...batch, request_id: randomUUID() }, 400);
      await submit({ ...batch, items: [item({ motif: 'x'.repeat(120), ciri_khusus: 'x'.repeat(240) })] }, 201);
    });

    await t.test('require a live grant even for replay and deny direct non-service RPC', async () => {
      await submit(batch, 403, admin);
      await submit({ ...batch, grant: `WG1-${randomBytes(32).toString('base64url')}` }, 403);
      const expiredGrant = `WG1-${randomBytes(32).toString('base64url')}`;
      const digest = token => createHash('sha256').update(token).digest('hex');
      await data(service.rpc('wali_scan', { p_token_hash: digest(qr), p_grant_hash: digest(expiredGrant), p_ttl_seconds: -1 }));
      await submit({ ...batch, grant: expiredGrant }, 403);
      await call('/api/admin/wali-qr', { santri_id: a }, 200, admin, 'DELETE');
      await submit(batch, 403);
      const denied = await wali.client.rpc('wali_submit_pakaian_batch', {
        p_wali_id: wali.id, p_grant_hash: digest(otherGrant), p_kategori_id: kategori_id, p_items: [item()],
      });
      assert.equal(denied.error?.code, '42501');
      assert.deepEqual(await rows(b), []);
    });

    await t.test('concurrent retries of a maximum-size batch commit only once', async () => {
      const simultaneous = { grant: otherGrant, kategori_id, items: Array.from({ length: 30 }, () => item()) };
      const statuses = await Promise.all([submit(simultaneous, [200, 201]), submit(simultaneous, [200, 201])]);
      assert.deepEqual(statuses.sort(), [200, 201]);
      assert.equal((await rows(b)).length, 30);
    });

    await t.test('retry receipts survive clothing deletion', async () => {
      const body = { grant: otherGrant, kategori_id: otherCategory, items: [item(), item()] };
      await submit(body, 201);
      await data(service.from('pakaian').delete().eq('santri_id', b).eq('kategori_id', otherCategory));
      assert.deepEqual(await submit(body, 200), { count: 2 });
      assert.equal((await rows(b)).length, 30);
    });
  } finally {
    try {
      if (ids.students.length) {
        await data(service.from('pakaian').delete().in('santri_id', ids.students));
        await data(service.from('santri').delete().in('id', ids.students));
      }
      if (ids.categories.length) await data(admin.client.from('kategori_pakaian').delete().in('id', ids.categories));
      if (ids.room) await data(admin.client.from('kamar').delete().eq('id', ids.room));
    } finally {
      try { for (const user of ids.users.reverse()) await data(service.auth.admin.deleteUser(user)); }
      finally { await vite.close(); }
    }
  }
});
