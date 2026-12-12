-- Serialize scan against QR replacement/revocation. Either scan issues a grant before
-- revocation deletes it, or the old QR no longer matches. Preserve signature and ACL.
create or replace function public.wali_scan(p_token_hash text, p_grant_hash text, p_ttl_seconds integer)
returns jsonb language plpgsql security definer
set search_path = ''
as $$
declare v_santri public.santri; v_kategori jsonb;
begin
  select s.* into v_santri
  from public.wali_qr_credentials c join public.santri s on s.id = c.santri_id
  where c.token_hash = p_token_hash
  for share of c;
  if not found then
    raise exception using errcode='P0002', message='QR tidak dikenal atau sudah diganti. Hubungi admin.';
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

-- Kartu pakaian wali: baca terbatas untuk satu grant QR yang masih berlaku.
-- ID santri hanya diambil dari grant; tidak ada perubahan kebijakan tabel.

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
  join public.wali_qr_credentials c on c.santri_id = g.santri_id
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

revoke all on function public.wali_list_pakaian(uuid, text) from public, anon, authenticated;
grant execute on function public.wali_list_pakaian(uuid, text) to service_role;
