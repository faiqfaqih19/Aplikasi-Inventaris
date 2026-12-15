// Uji SQL lokal untuk wali_list_pakaian. Semua dalam satu transaksi yang selalu di-ROLLBACK:
// tidak ada data atau migrasi yang tersisa di DB lokal. Hanya container Postgres lokal.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const migration = readFileSync(new URL('../supabase/migrations/20261213211000_wali_cards.sql', import.meta.url), 'utf8');

function container() {
  if (process.env.INVENTARIS_DB_CONTAINER) return process.env.INVENTARIS_DB_CONTAINER;
  const names = execFileSync('docker', ['ps', '--filter', 'name=supabase-.*-database-', '--format', '{{.Names}}'], { encoding: 'utf8' }).trim().split('\n').filter(Boolean);
  assert.equal(names.length, 1, `satu container DB lokal diharapkan, ada ${names.length}`);
  return names[0];
}

const setup = `
create temp table res(k text primary key, v jsonb);
-- Wali aktif tunggal: nonaktifkan yang ada (dibatalkan oleh rollback).
update public.profiles set aktif = false where role = 'wali' and aktif;
insert into auth.users(id, email, raw_app_meta_data) values
  ('00000000-0000-4000-8000-0000000000a1', 'wali-cards@inventaris.test', '{"inventory_profile":{"nama":"Wali Kartu","role":"wali"}}');
insert into public.kamar(id, kode, nama) values ('00000000-0000-4000-8000-0000000000c1', 'ZZK', 'Kamar Uji Kartu');
insert into public.santri(id, kode, nama, kelas, kamar_id) values
  ('00000000-0000-4000-8000-0000000000b1', 'ZZ-A', 'Santri Alfa', '7A', '00000000-0000-4000-8000-0000000000c1'),
  ('00000000-0000-4000-8000-0000000000b2', 'ZZ-B', 'Santri Beta', '8B', '00000000-0000-4000-8000-0000000000c1'),
  ('00000000-0000-4000-8000-0000000000b3', 'ZZ-C', 'Santri Kosong', '9C', '00000000-0000-4000-8000-0000000000c1');
insert into public.kategori_pakaian(id, nama, aktif) values
  ('00000000-0000-4000-8000-0000000000d1', 'ZZ Koko', true),
  ('00000000-0000-4000-8000-0000000000d2', 'ZZ Sarung', true),
  ('00000000-0000-4000-8000-0000000000d3', 'ZZ Lama', false);
insert into public.pakaian(santri_id, kategori_id, warna, motif, ciri_khusus, status, sumber, created_by, alasan_arsip) values
  ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000d1', 'ALFA-putih', 'ALFA-polos', 'ALFA-nama kerah', 'aktif', 'wali', '00000000-0000-4000-8000-0000000000a1', null),
  ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000d1', 'ALFA-krem', null, null, 'diarsipkan', 'petugas', null, 'Tidak dibawa santri'),
  ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000d2', 'ALFA-biru', 'ALFA-kotak', null, 'aktif', 'petugas', null, null),
  ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000d3', 'ALFA-lama', null, null, 'diarsipkan', 'petugas', null, 'Tidak dibawa santri'),
  ('00000000-0000-4000-8000-0000000000b2', '00000000-0000-4000-8000-0000000000d1', 'BETA-hitam', 'BETA-garis', 'BETA-sobek', 'aktif', 'petugas', null, null);
select public.wali_issue_qr((select user_id from public.profiles where role = 'admin' and aktif limit 1), id, encode(sha256(('qr' || id::text)::bytea), 'hex')) from public.santri where kode in ('ZZ-A','ZZ-B','ZZ-C');
`;

const body = `
do $$
declare s record; w constant uuid := '00000000-0000-4000-8000-0000000000a1'; r jsonb;
begin
  for s in select id, kode from public.santri where kode in ('ZZ-A','ZZ-B','ZZ-C') loop
    perform public.wali_scan(encode(sha256(('qr' || s.id::text)::bytea), 'hex'), encode(sha256(('g-' || s.kode)::bytea), 'hex'), 600);
  end loop;
  insert into res values ('a', public.wali_list_pakaian(w, encode(sha256('g-ZZ-A'::bytea), 'hex')));
  insert into res values ('b', public.wali_list_pakaian(w, encode(sha256('g-ZZ-B'::bytea), 'hex')));
  insert into res values ('c', public.wali_list_pakaian(w, encode(sha256('g-ZZ-C'::bytea), 'hex')));
  begin perform public.wali_list_pakaian(w, repeat('0', 64)); insert into res values ('unknown', '"no error"');
  exception when others then insert into res values ('unknown', to_jsonb(sqlstate)); end;
  begin perform public.wali_list_pakaian('00000000-0000-4000-8000-0000000000ff', encode(sha256('g-ZZ-A'::bytea), 'hex')); insert into res values ('notwali', '"no error"');
  exception when others then insert into res values ('notwali', to_jsonb(sqlstate)); end;
  -- Entri baru muncul pada refresh berikutnya.
  perform public.wali_submit_pakaian(w, encode(sha256('g-ZZ-C'::bytea), 'hex'),
    '00000000-0000-4000-8000-0000000000d2', '00000000-0000-4000-8000-0000000000e1', 'KOSONG-baru', null, null);
  insert into res values ('c2', public.wali_list_pakaian(w, encode(sha256('g-ZZ-C'::bytea), 'hex')));
  -- Kedaluwarsa.
  update public.wali_grants set expires_at = now() - interval '1 second' where token_hash = encode(sha256('g-ZZ-B'::bytea), 'hex');
  begin perform public.wali_list_pakaian(w, encode(sha256('g-ZZ-B'::bytea), 'hex')); insert into res values ('expired', '"no error"');
  exception when others then insert into res values ('expired', to_jsonb(sqlstate)); end;
  -- Cabut QR: grant A tidak berlaku lagi.
  perform public.wali_revoke_qr((select user_id from public.profiles where role = 'admin' and aktif limit 1), '00000000-0000-4000-8000-0000000000b1');
  begin perform public.wali_list_pakaian(w, encode(sha256('g-ZZ-A'::bytea), 'hex')); insert into res values ('revoked', '"no error"');
  exception when others then insert into res values ('revoked', to_jsonb(sqlstate)); end;
  -- Wali dinonaktifkan.
  update public.profiles set aktif = false where user_id = w;
  begin perform public.wali_list_pakaian(w, encode(sha256('g-ZZ-C'::bytea), 'hex')); insert into res values ('inactive', '"no error"');
  exception when others then insert into res values ('inactive', to_jsonb(sqlstate)); end;
  insert into res values ('priv', jsonb_build_object(
    'anon', has_function_privilege('anon', 'public.wali_list_pakaian(uuid,text)', 'execute'),
    'authenticated', has_function_privilege('authenticated', 'public.wali_list_pakaian(uuid,text)', 'execute'),
    'service', has_function_privilege('service_role', 'public.wali_list_pakaian(uuid,text)', 'execute')));
end $$;
select 'RESULT ' || jsonb_object_agg(k, v)::text from res;
`;

function run() {
  const sql = `begin;\n${migration}\n${setup}\n${body}\nrollback;\n`;
  const out = execFileSync('docker', ['exec', '-i', container(), 'psql', '-U', 'postgres', '-d', 'postgres', '-q', '-At', '-v', 'ON_ERROR_STOP=1'], { input: sql, encoding: 'utf8', maxBuffer: 1 << 24 });
  const line = out.split('\n').find((l) => l.startsWith('RESULT '));
  assert.ok(line, `tidak ada hasil: ${out.slice(0, 300)}`);
  return JSON.parse(line.slice(7));
}

test('wali_list_pakaian: scoped by grant, small projection, rollback only', () => {
  const r = run();
  const all = JSON.stringify(r);

  // Santri A: kategori terurut, entri aktif dahulu lalu arsip, termasuk kategori nonaktif.
  assert.deepEqual(r.a.groups.map((g) => g.nama), ['ZZ Koko', 'ZZ Lama', 'ZZ Sarung']);
  const koko = r.a.groups[0];
  assert.deepEqual(koko.items.map((i) => [i.warna, i.status]), [['ALFA-putih', 'aktif'], ['ALFA-krem', 'diarsipkan']]);
  assert.deepEqual(koko.items[0], { warna: 'ALFA-putih', motif: 'ALFA-polos', ciri_khusus: 'ALFA-nama kerah', status: 'aktif' });
  assert.equal(r.a.groups[1].items[0].status, 'diarsipkan', 'arsip kategori nonaktif tetap tampil');

  // Proyeksi kecil: tidak ada id pakaian/santri, created_by, foto, kunci penyimpanan.
  assert.deepEqual(Object.keys(r.a).sort(), ['groups']);
  assert.deepEqual(Object.keys(r.a.groups[0]).sort(), ['items', 'kategori_id', 'nama']);
  assert.deepEqual(Object.keys(koko.items[0]).sort(), ['ciri_khusus', 'motif', 'status', 'warna']);
  for (const id of ['b1', 'b2', 'b3', 'a1', 'c1']) assert.ok(!all.includes(`-0000000000${id}`), `uuid ${id} bocor`);
  assert.doesNotMatch(all, /created_by|storage|r2_key|object_key|checksum|foto|ZZ-A|ZZ-B|Santri Alfa|Santri Beta|wali-cards@/);

  // Dua santri berbeda: tidak ada data silang.
  assert.equal(r.b.groups.length, 1);
  assert.equal(r.b.groups[0].items.length, 1);
  assert.ok(!JSON.stringify(r.b).includes('ALFA') && !JSON.stringify(r.a).includes('BETA'));
  assert.ok(!JSON.stringify(r.c).includes('ALFA') && !JSON.stringify(r.c).includes('BETA'));

  // Kosong lalu muncul setelah entri baru (refresh).
  assert.deepEqual(r.c.groups, []);
  assert.equal(r.c2.groups[0].items[0].warna, 'KOSONG-baru');
});

test('wali_list_pakaian: rejects unknown, expired, revoked grant and non-wali, no direct execute', () => {
  const r = run();
  assert.equal(r.unknown, '28000');
  assert.equal(r.expired, '28000');
  assert.equal(r.revoked, '28000');
  assert.equal(r.notwali, '42501');
  assert.equal(r.inactive, '42501');
  assert.deepEqual(r.priv, { anon: false, authenticated: false, service: true });
});
