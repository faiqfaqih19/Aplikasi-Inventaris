-- Identitas hanya untuk santri hasil pindai; ACL RPC tidak berubah.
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
  return jsonb_build_object('santri', jsonb_build_object('nama', v_santri.nama, 'kelas', v_santri.kelas,
           'kode', v_santri.kode, 'kamar', (select k.nama from public.kamar k where k.id = v_santri.kamar_id)),
                            'kategori', v_kategori);
end;
$$;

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
  return jsonb_build_object('santri', jsonb_build_object('nama', v_santri.nama, 'kelas', v_santri.kelas,
           'kode', v_santri.kode, 'kamar', (select k.nama from public.kamar k where k.id = v_santri.kamar_id)),
                            'kategori', v_kategori);
end;
$$;
