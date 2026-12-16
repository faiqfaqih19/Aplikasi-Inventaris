import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY, INVENTARIS_WORKER_URL = 'http://127.0.0.1:5173' } = process.env;
for (const url of [SUPABASE_URL, INVENTARIS_WORKER_URL]) assert.ok(['127.0.0.1','localhost'].includes(new URL(url).hostname));
const opts = { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: (url, init) => fetch(url, {...init, redirect:'error'}) } };
const service = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, opts);
const sql = input => execFileSync('docker', ['exec','-i','supabase-APlikasi-INventaris-database-cbba2b84b521','psql','-U','postgres','-d','postgres','-qAt','-v','ON_ERROR_STOP=1'], {input, encoding:'utf8'});
async function data(promise) { const { data, error } = await promise; assert.ifError(error); return data; }

const titles = { wali_belum_mengisi:'Wali belum mengisi pakaian', tanpa_qr_wali:'Santri tidak dapat dipindai', foto_bermasalah:'Foto gagal atau macet', verifikasi_lama:'Verifikasi menunggu lama' };
test('akses dan kontrak panel perhatian', async t => {
  const users = [];
  async function account(role) {
    const email = `${randomUUID()}@inventaris.test`, password = randomBytes(24).toString('base64url');
    const { user } = await data(service.auth.admin.createUser({ email, password, email_confirm:true, app_metadata:{ inventory_profile:{ role, nama:'Uji perhatian' } } }));
    users.push(user.id);
    const { session } = await data(createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, opts).auth.signInWithPassword({ email, password }));
    return { id:user.id, token:session.access_token };
  }
  const request = actor => fetch(new URL('/api/perhatian', INVENTARIS_WORKER_URL), { headers:actor ? { Authorization:`Bearer ${actor.token}` } : {}, redirect:'error' });
  const [room, student, category, clothing] = Array.from({length:4}, () => randomUUID());
  try {
    await t.test('tanpa token 401; tiap peran nonadmin 403', async () => {
      assert.equal((await request()).status, 401);
      for (const role of ['koordinator','musyrifah','wali']) assert.equal((await request(await account(role))).status, 403, role);
    });
    const admin = await account('admin');
    await t.test('admin 200, jumlah relatif dan contoh fixture', async () => {
      async function report() {
        const res = await request(admin);
        assert.equal(res.status, 200);
        return (await res.json()).data;
      }
      const baseline = await report();
      sql(`begin;
        insert into kamar(id,nama,kode) values ('${room}','Uji perhatian',upper('${room}'));
        insert into santri(id,nama,kode,kelas,kamar_id,updated_at) values ('${student}','Uji perhatian',upper('${student}'),'Uji','${room}','1900-01-01');
        insert into kategori_pakaian(id,nama) values ('${category}','${category}');
        insert into pakaian(id,santri_id,kategori_id) values ('${clothing}','${student}','${category}');
        insert into foto_pakaian(pakaian_id,r2_key,mime_type,size_bytes,status_upload) values ('${clothing}','uji/${clothing}','image/webp',1,'failed');
        -- Trigger pakaian memajukan status ke 'diproses'; kembalikan agar satu santri uji dapat menguji semua item sekaligus.
        -- Trigger updated_at menimpa 1900-01-01; matikan sebentar (dalam transaksi) agar santri uji pasti paling mendesak.
        alter table santri disable trigger santri_updated_at;
        update santri set status_pendataan='belum_dimulai', updated_at='1900-01-01' where id='${student}';
        alter table santri enable trigger santri_updated_at; commit;`);
      const body = await report();
      assert.equal(body.tanggal_masuk,'2026-12-31');
      assert.equal(body.fase,'sebelum_masuk');
      assert.equal(body.batas_belum_difoto_hari,3);
      const now = Date.parse(body.dihitung_pada);
      assert.equal(body.hari_ke_masuk, Math.ceil((Date.parse('2026-12-31T00:00:00+07:00')-now)/86400000));
      assert.deepEqual(body.items.map(r=>r.kode).sort(), Object.keys(titles).sort());
      for (const row of body.items) {
        assert.equal(row.judul, titles[row.kode]);
        assert.equal(typeof row.keterangan,'string');
        assert.equal(row.tingkat, row.kode === 'verifikasi_lama' || (row.kode === 'wali_belum_mengisi' && body.hari_ke_masuk > 7) ? 'sedang' : 'tinggi');
        assert.ok(row.contoh.length <= 5);
        const delta = Number(row.kode !== 'verifikasi_lama');
        assert.equal(row.jumlah, baseline.items.find(x=>x.kode === row.kode).jumlah + delta);
        assert.equal(row.per_kamar.find(x=>x.kamar_id === room)?.jumlah ?? 0, delta);
        if (delta && (row.kode !== 'foto_bermasalah' || row.jumlah <= 5)) {
          const example = row.contoh.find(x=>x.santri_id === student);
          assert.deepEqual([example?.nama,example?.kode,example?.kamar_id], ['Uji perhatian',student.toUpperCase(),room]);
          assert.ok(example.keterangan);
        }
      }
      sql(`insert into wali_qr_credentials(santri_id,token_hash) values ('${student}','${randomBytes(32).toString('hex')}');`);
      const qr = (await report()).items.find(x=>x.kode==='tanpa_qr_wali');
      assert.equal(qr.jumlah, baseline.items.find(x=>x.kode===qr.kode).jumlah);
      assert.ok(!qr.per_kamar.some(x=>x.kamar_id===room));
    });
    await t.test('admin nonaktif 403', async () => {
      sql(`update profiles set aktif=false where user_id='${admin.id}';`);
      assert.equal((await request(admin)).status,403);
    });
  } finally {
    try {
      sql(`begin; delete from wali_qr_credentials where santri_id='${student}';
        delete from foto_pakaian where pakaian_id='${clothing}'; delete from pakaian where id='${clothing}';
        delete from santri where id='${student}'; delete from kategori_pakaian where id='${category}'; delete from kamar where id='${room}'; commit;`);
    } finally { for (const id of users.reverse()) await data(service.auth.admin.deleteUser(id)); }
  }
});
