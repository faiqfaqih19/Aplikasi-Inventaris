-- Izinkan QR santri lama (teks T-####) untuk akun wali bersama, tanpa PIN.
-- Akses wali tetap hanya lewat pindai: tanpa daftar, pencarian, atau input kode manual.
-- Grant jangka pendek tetap dicek tiap tulis/baca. QR khusus WQ1 tetap berlaku dan, bila dicabut,
-- grant aktifnya dihapus. QR lama tidak dapat dicabut per santri.

create or replace function public.wali_scan_code(p_kode text, p_grant_hash text, p_ttl_seconds integer)
returns jsonb language plpgsql security definer
set search_path = ''
as $$
declare v_santri public.santri; v_kategori jsonb;
begin
  if p_kode is null or p_kode !~ '^T-[0-9]{4}$' then
    raise exception using errcode='22023', message='QR tidak valid. Gunakan QR santri yang dicetak pondok.';
  end if;
  select * into v_santri from public.santri s where s.kode = p_kode;
  if not found then
    raise exception using errcode='P0002', message='QR tidak dikenal. Hubungi admin.';
  end if;
  delete from public.wali_grants where expires_at <= now();
  insert into public.wali_grants(token_hash, santri_id, expires_at)
  values (p_grant_hash, v_santri.id, now() + make_interval(secs => p_ttl_seconds));
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', k.id, 'nama', k.nama, 'batas_jumlah', k.batas_jumlah,
           'terisi', (select count(*) from public.pakaian p
                      where p.santri_id = v_santri.id and p.kategori_id = k.id and p.status = 'aktif'))
         order by lower(k.nama)), '[]'::jsonb)
  into v_kategori
  from public.kategori_pakaian k where k.aktif;
  return jsonb_build_object('santri', jsonb_build_object('nama', v_santri.nama, 'kelas', v_santri.kelas),
                            'kategori', v_kategori);
end;
$$;

create or replace function public.wali_submit_pakaian(p_wali_id uuid, p_grant_hash text, p_kategori_id uuid, p_request_id uuid,
                                           p_warna text, p_motif text, p_ciri text)
returns jsonb language plpgsql security definer
set search_path = ''
as $$
declare v_santri_id uuid; v_kat public.kategori_pakaian; v_row public.pakaian; v_count integer;
begin
  if not exists (select 1 from public.profiles p where p.user_id = p_wali_id and p.aktif and p.role = 'wali') then
    raise exception using errcode='42501', message='Akun wali tidak aktif.';
  end if;
  -- Retry setelah sukses dikembalikan dulu, sebelum grant diperiksa (grant mungkin sudah kedaluwarsa).
  select * into v_row from public.pakaian where wali_request_id = p_request_id;
  if found then
    if v_row.created_by is distinct from p_wali_id then
      raise exception using errcode='P0001', message='Permintaan ini sudah dipakai untuk data lain.';
    end if;
    return jsonb_build_object('id', v_row.id, 'kategori_id', v_row.kategori_id, 'replayed', true);
  end if;
  select g.santri_id into v_santri_id
  from public.wali_grants g
  where g.token_hash = p_grant_hash and g.expires_at > now();
  if not found then
    raise exception using errcode='28000', message='Pindai ulang QR santri untuk melanjutkan.';
  end if;
  -- Kunci santri: tulis wali per santri berjalan berurutan (batas dan retry aman).
  perform 1 from public.santri s where s.id = v_santri_id for update;
  select * into v_kat from public.kategori_pakaian k where k.id = p_kategori_id and k.aktif;
  if not found then
    raise exception using errcode='22023', message='Kategori tidak tersedia.';
  end if;
  if v_kat.batas_jumlah is not null then
    select count(*) into v_count from public.pakaian p
    where p.santri_id = v_santri_id and p.kategori_id = p_kategori_id and p.status = 'aktif';
    if v_count >= v_kat.batas_jumlah then
      raise exception using errcode='P0001',
        message = format('Batas %s untuk santri ini %s buah sudah tercapai.', v_kat.nama, v_kat.batas_jumlah);
    end if;
  end if;
  insert into public.pakaian(santri_id, kategori_id, warna, motif, ciri_khusus, status, created_by, sumber, wali_request_id)
  values (v_santri_id, p_kategori_id, p_warna, p_motif, p_ciri, 'aktif', p_wali_id, 'wali', p_request_id)
  returning * into v_row;
  return jsonb_build_object('id', v_row.id, 'kategori_id', v_row.kategori_id, 'replayed', false);
end;
$$;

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
           jsonb_agg(jsonb_build_object('warna', p.warna, 'motif', p.motif,
                                        'ciri_khusus', p.ciri_khusus, 'status', p.status)
                     order by (p.status = 'aktif') desc, p.created_at, p.id) as items
    from public.pakaian p
    join public.kategori_pakaian k on k.id = p.kategori_id
    where p.santri_id = v_santri_id
    group by k.id, k.nama
  ) grp;

  return jsonb_build_object('groups', v_groups);
end;
$$;

revoke all on function public.wali_scan_code(text, text, integer) from public, anon, authenticated;
revoke all on function public.wali_submit_pakaian(uuid, text, uuid, uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.wali_list_pakaian(uuid, text) from public, anon, authenticated;
grant execute on function public.wali_scan_code(text, text, integer),
  public.wali_submit_pakaian(uuid, text, uuid, uuid, text, text, text),
  public.wali_list_pakaian(uuid, text) to service_role;
