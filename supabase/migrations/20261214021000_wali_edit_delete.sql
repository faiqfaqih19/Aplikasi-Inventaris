-- Wali boleh mengubah atau menghapus pakaian miliknya (satu santri per grant).
-- Hapus hanya untuk pakaian tanpa foto; pakaian berfoto harus dihapus musyrifah.
-- Tidak ada kolom updated_by pada pakaian. Trigger yang ada tetap mengisi updated_at dan audit_log.

-- Daftar kartu: tambah id dan punya_foto. Isi lain sama dengan 20261213220000_wali_legacy_qr.sql.
create or replace function public.wali_list_pakaian(p_wali_id uuid, p_grant_hash text)
returns jsonb language plpgsql stable security definer
set search_path = ''
as $$
declare v_santri_id uuid; v_groups jsonb;
begin
  if not exists (select 1 from public.profiles p where p.user_id = p_wali_id and p.aktif and p.role = 'wali') then
    raise exception using errcode='42501', message='Akun wali tidak aktif.';
  end if;

  select g.santri_id into v_santri_id
  from public.wali_grants g
  where g.token_hash = p_grant_hash and g.expires_at > statement_timestamp();
  if not found then
    raise exception using errcode='28000', message='Pindai ulang QR santri untuk melanjutkan.';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('kategori_id', grp.kategori_id, 'nama', grp.nama, 'items', grp.items)
                           order by lower(grp.nama), grp.kategori_id), '[]'::jsonb)
  into v_groups
  from (
    select k.id as kategori_id, k.nama,
           jsonb_agg(jsonb_build_object('id', p.id, 'warna', p.warna, 'motif', p.motif,
                                        'ciri_khusus', p.ciri_khusus, 'status', p.status,
                                        'punya_foto', exists (select 1 from public.foto_pakaian f where f.pakaian_id = p.id))
                     order by (p.status = 'aktif') desc, p.created_at, p.id) as items
    from public.pakaian p
    join public.kategori_pakaian k on k.id = p.kategori_id
    where p.santri_id = v_santri_id
    group by k.id, k.nama
  ) grp;

  return jsonb_build_object('groups', v_groups);
end;
$$;

-- Ubah warna, motif, ciri_khusus. Kategori, status, dan santri tidak berubah.
create or replace function public.wali_update_pakaian(p_wali_id uuid, p_grant_hash text, p_pakaian_id uuid,
                                           p_warna text, p_motif text, p_ciri text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_santri_id uuid;
  v_expires_at timestamptz;
  v_row public.pakaian;
  v_warna text := nullif(btrim(p_warna), '');
  v_motif text := nullif(btrim(p_motif), '');
  v_ciri text := nullif(btrim(p_ciri), '');
begin
  perform 1 from public.profiles p where p.user_id = p_wali_id and p.aktif and p.role = 'wali' for share;
  if not found then
    raise exception using errcode = '42501', message = 'Akun wali tidak aktif.';
  end if;

  -- Hanya baris pakaian yang dikunci. Kuota tidak terpengaruh: update teks tidak memicu trigger kuota,
  -- dan delete hanya menurunkan hitungan.
  select g.santri_id, g.expires_at into v_santri_id, v_expires_at from public.wali_grants g
    where g.token_hash = p_grant_hash and g.expires_at > clock_timestamp() for share;
  if not found then
    raise exception using errcode = '28000', message = 'Pindai ulang QR santri untuk melanjutkan.';
  end if;

  if length(v_warna) > 80 or length(v_motif) > 120 or length(v_ciri) > 240 then
    raise exception using errcode = '22023', message = 'Data pakaian tidak valid.';
  end if;

  select * into v_row from public.pakaian p
    where p.id = p_pakaian_id and p.santri_id = v_santri_id and p.status = 'aktif' for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Pakaian tidak ditemukan.';
  end if;

  if v_expires_at <= clock_timestamp() then
    raise exception using errcode = '28000', message = 'Pindai ulang QR santri untuk melanjutkan.';
  end if;

  update public.pakaian set warna = v_warna, motif = v_motif, ciri_khusus = v_ciri
    where id = v_row.id;
  return jsonb_build_object('id', v_row.id, 'warna', v_warna, 'motif', v_motif, 'ciri_khusus', v_ciri);
end;
$$;

-- Hapus pakaian tanpa foto. Baris foto_pakaian menahan penghapusan: musyrifah yang menghapus.
create or replace function public.wali_delete_pakaian(p_wali_id uuid, p_grant_hash text, p_pakaian_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_santri_id uuid;
  v_expires_at timestamptz;
  v_row public.pakaian;
begin
  perform 1 from public.profiles p where p.user_id = p_wali_id and p.aktif and p.role = 'wali' for share;
  if not found then
    raise exception using errcode = '42501', message = 'Akun wali tidak aktif.';
  end if;

  select g.santri_id, g.expires_at into v_santri_id, v_expires_at from public.wali_grants g
    where g.token_hash = p_grant_hash and g.expires_at > clock_timestamp() for share;
  if not found then
    raise exception using errcode = '28000', message = 'Pindai ulang QR santri untuk melanjutkan.';
  end if;

  select * into v_row from public.pakaian p
    where p.id = p_pakaian_id and p.santri_id = v_santri_id and p.status = 'aktif' for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Pakaian tidak ditemukan.';
  end if;
  if v_expires_at <= clock_timestamp() then
    raise exception using errcode = '28000', message = 'Pindai ulang QR santri untuk melanjutkan.';
  end if;

  if exists (select 1 from public.foto_pakaian f where f.pakaian_id = v_row.id) then
    raise exception using errcode = 'PT409', message = 'Pakaian ini sudah difoto musyrifah. Hubungi musyrifah untuk menghapusnya.';
  end if;

  -- clothing_match_staging.result_pakaian_id ON DELETE SET NULL; wali_input_receipts tanpa FK (retry tetap aman).
  delete from public.pakaian where id = v_row.id;
  return jsonb_build_object('id', v_row.id, 'deleted', true);
end;
$$;

revoke all on function public.wali_list_pakaian(uuid, text) from public, anon, authenticated;
revoke all on function public.wali_update_pakaian(uuid, text, uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.wali_delete_pakaian(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.wali_list_pakaian(uuid, text),
  public.wali_update_pakaian(uuid, text, uuid, text, text, text),
  public.wali_delete_pakaian(uuid, text, uuid) to service_role;
