// Run: node --test scripts/staff-delete.integration.mjs (local Supabase, migrations applied).
// STAFF_DELETE_ENV may point to another local stack's env file. No demo accounts or Worker server needed.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseEnv } from 'node:util';
import { createClient } from '@supabase/supabase-js';
import { createServer } from 'vite';

const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY } = parseEnv(
  readFileSync(process.env.STAFF_DELETE_ENV ?? new URL('../.dev.vars', import.meta.url), 'utf8'),
);
const base = new URL(SUPABASE_URL);
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname), 'Use only a local stack');
const env = { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY };
const opts = {
  auth: { persistSession: false, autoRefreshToken: false },
  global: { fetch: (url, init) => fetch(url, { ...init, redirect: 'error' }) },
};
const service = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, opts);
const publicClient = () => createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, opts);

function unwrap({ data, error }) {
  assert.ok(!error, `Supabase failure: ${error?.code ?? error?.status ?? 'unknown'}`);
  return data;
}

async function harness(t) {
  const vite = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, appType: 'custom', logLevel: 'silent' });
  const users = [];
  const cleanup = [];
  const photos = new Map(); // Only the R2 binding is substituted; Worker, Auth and PostgreSQL are real.
  const PHOTOS = {
    put: async (key, bytes) => photos.set(key, bytes),
    get: async (key) => {
      const bytes = photos.get(key);
      return bytes ? { size: bytes.byteLength, body: new Response(bytes).body } : null;
    },
    delete: async (keys) => { for (const key of [keys].flat()) photos.delete(key); },
  };
  t.after(async () => {
    try {
      for (const removeFixture of cleanup.reverse()) await removeFixture();
    } finally {
      try { for (const id of users.reverse()) unwrap(await service.auth.admin.deleteUser(id)); }
      finally { await vite.close(); }
    }
  });
  const { default: worker } = await vite.ssrLoadModule('/worker/index.ts');
  async function account(role) {
    const email = `staff-delete-${randomUUID()}@inventaris.test`;
    const password = randomBytes(24).toString('base64url');
    const { user } = unwrap(await service.auth.admin.createUser({ email, password, email_confirm: true,
      app_metadata: { inventory_profile: { nama: `Uji Hapus ${role}`, role } },
    }));
    users.push(user.id);
    const auth = publicClient();
    const { session } = unwrap(await auth.auth.signInWithPassword({ email, password }));
    return { id: user.id, auth, email, password, token: session.access_token, refresh: session.refresh_token };
  }
  async function call(actor, path, method = 'GET', body) {
    const binary = body instanceof Uint8Array;
    const headers = { 'Content-Type': binary ? 'image/webp' : 'application/json' };
    if (actor) headers.Authorization = `Bearer ${actor.token}`;
    const res = await worker.fetch(new Request(`http://127.0.0.1${path}`, {
      method, headers, body: binary ? body : JSON.stringify(body),
    }), { ...env, PHOTOS });
    return { status: res.status, body: res.headers.get('content-type') === 'image/webp'
      ? new Uint8Array(await res.arrayBuffer()) : await res.json() };
  }
  return { account, call, cleanup, remove: (actor, id) => call(actor, `/api/staff/${id}`, 'DELETE') };
}

const expectStatus = (result, expected) => {
  assert.equal(result.status, expected, result.body.error ?? `Expected HTTP ${expected}`);
  return result.body.data;
};

test('admin can delete staff; unauthenticated users, non-admins and self cannot', async (t) => {
  const { account, call, cleanup, remove } = await harness(t);
  const admin = await account('admin');
  const staff = await account('musyrifah');
  const room = expectStatus(await call(admin, '/api/kamar', 'POST', { kode: `HAPUS-${randomUUID().slice(0, 12)}`, nama: 'Uji Hapus' }), 201);
  cleanup.push(async () => {
    expectStatus(await call(admin, `/api/penugasan/${staff.id}/${room.id}`, 'DELETE'), 200);
    expectStatus(await call(admin, `/api/kamar/${room.id}`, 'DELETE'), 200);
  });
  expectStatus(await call(admin, '/api/penugasan', 'POST', { user_id: staff.id, kamar_id: room.id }), 201);
  const inactive = await account('koordinator');
  expectStatus(await call(admin, `/api/staff/${inactive.id}`, 'PATCH', { aktif: false }), 200);
  const roster = expectStatus(await call(admin, '/api/staff'), 200);
  assert.ok(roster.some(row => row.user_id === staff.id));
  assert.ok(roster.some(row => row.user_id === inactive.id && !row.aktif), 'ordinary inactive staff stay visible');
  expectStatus(await remove(null, staff.id), 401);
  expectStatus(await remove(staff, admin.id), 403);
  assert.equal((await staff.auth.rpc('delete_staff', { p_user_id: admin.id })).error?.code, '42501');
  expectStatus(await remove(admin, admin.id.toUpperCase()), 409);
  expectStatus(await remove(admin, 'invalid'), 400);
  expectStatus(await remove(admin, randomUUID()), 404);
  assert.deepEqual(expectStatus(await remove(admin, staff.id), 200), { id: staff.id, deleted: true });
  expectStatus(await remove(admin, staff.id), 404);
  assert.ok(!expectStatus(await call(admin, '/api/staff'), 200).some(row => row.user_id === staff.id));
  assert.ok(!expectStatus(await call(admin, '/api/penugasan'), 200).some(row => row.user_id === staff.id));
  expectStatus(await remove(admin, inactive.id), 200);
  assert.ok([401, 403].includes((await call(staff, '/api/session')).status));
  assert.deepEqual(unwrap(await staff.auth.from('profiles').select('user_id').eq('user_id', staff.id)), []);
  assert.equal((await publicClient().auth.signInWithPassword({ email: staff.email, password: staff.password })).error?.code, 'user_banned');
  assert.equal((await publicClient().auth.refreshSession({ refresh_token: staff.refresh })).error?.code, 'refresh_token_not_found');
  const staffPath = `/api/staff/${staff.id}`;
  expectStatus(await call(admin, staffPath, 'PATCH', { aktif: true }), 404);
  expectStatus(await call(admin, `${staffPath}/password`, 'PATCH', { password: randomBytes(24).toString('base64url') }), 404);
  const update = await admin.auth.from('profiles').update({ aktif: true }).eq('user_id', staff.id).select('user_id');
  assert.deepEqual(unwrap(update), [], 'direct updates cannot restore a tombstone');
});

for (const method of ['DELETE', 'PATCH']) {
  test(`concurrent DELETE vs ${method} leaves one of two admins active`, async (t) => {
    if (method === 'PATCH' && unwrap(await service.from('profiles').select('user_id').eq('role', 'admin').eq('aktif', true)).length) {
      t.skip('Run on a dedicated empty local stack to test DELETE vs PATCH for the last two admins');
      return;
    }
    const { account, call, remove } = await harness(t);
    const first = await account('admin');
    const second = await account('admin');
    const results = await Promise.all([
      remove(first, second.id),
      method === 'DELETE' ? remove(second, first.id) : call(second, `/api/staff/${first.id}`, 'PATCH', { aktif: false }),
    ]);
    const statuses = results.map(result => result.status);
    assert.equal(statuses.filter(status => status === 200).length, 1, statuses.join(', '));
    // A race loser may already have lost its session; RLS can also hide the PATCH target.
    const denied = results[0].status !== 200 || method === 'DELETE' ? [401, 403, 409] : [401, 403, 404, 409];
    assert.ok(denied.includes(statuses.find(status => status !== 200)), statuses.join(', '));
    const [winner, revoked] = results[0].status === 200 ? [first, second] : [second, first];
    expectStatus(await call(winner, '/api/session'), 200);
    assert.ok([401, 403].includes((await call(revoked, '/api/session')).status));
    expectStatus(await remove(winner, winner.id), 409);
  });
}

test('deletion preserves student, clothing, photo bytes, verification and audit attribution', async (t) => {
  const { account, call, cleanup, remove } = await harness(t);
  const admin = await account('admin');
  const target = await account('admin');
  const tag = randomUUID().slice(0, 12);
  const api = async (actor, path, status, method, body) => expectStatus(await call(actor, path, method, body), status);
  const room = await api(target, '/api/kamar', 201, 'POST', { kode: `HAPUS-${tag}`, nama: 'Uji Hapus' });
  cleanup.push(() => api(admin, `/api/kamar/${room.id}`, 200, 'DELETE'));
  const category = await api(target, '/api/kategori', 201, 'POST', { nama: `Uji Hapus ${tag}` });
  cleanup.push(() => api(admin, `/api/kategori/${category.id}`, 200, 'DELETE'));
  const student = await api(target, '/api/santri', 201, 'POST', { kode: `HAPUS-${tag}`, nama: 'Uji Hapus', kelas: 'Uji', kamar_id: room.id });
  cleanup.push(() => api(admin, `/api/santri/${student.id}`, 200, 'DELETE'));
  const detailPath = `/api/database/santri/${student.id}/detail`;
  const item = await api(target, '/api/pakaian', 201, 'POST', { santri_id: student.id, kategori_id: category.id });
  assert.equal(item.created_by, target.id);
  const bytes = Uint8Array.from(Buffer.from('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==', 'base64'));
  const photo = await api(target, '/api/uploads/init', 201, 'POST', { pakaian_id: item.id, mime_type: 'image/webp', size_bytes: bytes.length });
  await api(target, photo.upload_url, 200, 'PUT', bytes);
  await api(target, `/api/uploads/${photo.id}/complete`, 200, 'POST', {});
  await api(target, `/api/santri/${student.id}/verify`, 200, 'POST', { status: 'disetujui' });
  const before = await api(admin, detailPath, 200);
  assert.equal(before.verifikasi[0].verifier_id, target.id);
  const audit = unwrap(await service.from('audit_log').select('*').eq('actor_id', target.id).order('id'));
  assert.ok(audit.some(row => row.entity_id === student.id));

  expectStatus(await remove(admin, target.id), 200);
  assert.deepEqual(await api(admin, detailPath, 200), before);
  const file = await call(admin, `/api/foto/${photo.id}/file`);
  expectStatus(file, 200);
  assert.deepEqual(file.body, bytes);
  assert.deepEqual(unwrap(await service.from('audit_log').select('*').eq('actor_id', target.id).order('id')), audit);
  const deletion = unwrap(await service.from('audit_log').select('actor_id,ringkasan').eq('entity_type', 'profiles')
    .eq('entity_id', target.id).eq('aksi', 'update').single());
  assert.equal(deletion.actor_id, admin.id);
  assert.ok(deletion.ringkasan.after.deleted_at);
  const { admin_extra } = await api(admin, '/api/database/overview', 200);
  assert.ok(!admin_extra.staff.some(row => row.user_id === target.id));
  assert.ok(admin_extra.recent_audits.some(row => row.actor_id === target.id && row.actor_nama === 'Uji Hapus admin'));
});
