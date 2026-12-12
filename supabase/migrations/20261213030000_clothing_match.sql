-- Pencocokan foto pakaian dengan entri teks wali (sumber='wali').
-- Foto disimpan di staging (satu baris pending per santri+checksum). Pemasangan lewat RPC
-- security definer: peran dan scope kamar dicek di DB, baris dikunci agar tidak ada double link.

create table public.clothing_match_staging (
  id uuid primary key default gen_random_uuid(),
  santri_id uuid not null references public.santri(id) on delete cascade,
  r2_key text not null,
  mime_type text not null default 'image/webp' check (mime_type = 'image/webp'),
  size_bytes integer not null check (size_bytes between 1 and 1000000),
  checksum text not null check (checksum ~ '^[a-f0-9]{64}$'),
  warna_ai text,
  status text not null default 'pending' check (status in ('pending', 'used')),
  result_pakaian_id uuid references public.pakaian(id) on delete set null,
  result_foto_id uuid references public.foto_pakaian(id) on delete set null,
  created_by uuid references public.profiles(user_id) on delete set null,
  created_at timestamptz not null default now()
);

-- Satu staging pending per santri+foto: retry/double-submit analyze tidak menggandakan baris.
create unique index clothing_match_staging_pending_idx on public.clothing_match_staging(santri_id, checksum)
  where status = 'pending';

-- Hanya diakses lewat fungsi di bawah; tanpa kebijakan langsung.
alter table public.clothing_match_staging enable row level security;
revoke all on public.clothing_match_staging from anon, authenticated;

-- Mulai pencocokan. Foto yang sudah dipasang sebelumnya dikembalikan (replay), bukan dibuat ulang.
create function public.clothing_match_stage(p_santri_id uuid, p_r2_key text, p_size_bytes integer,
                                            p_checksum text, p_warna_ai text)
returns jsonb language plpgsql security definer
set search_path = ''
as $$
declare v_stg public.clothing_match_staging; v_id uuid;
begin
  if not exists (select 1 from public.profiles p where p.user_id = auth.uid() and p.aktif and p.role in ('admin', 'musyrifah')) then
    raise exception using errcode = '42501', message = 'Hanya admin atau musyrifah yang dapat memakai pencocokan foto.';
  end if;
  if not private.can_manage_santri(p_santri_id) then
    raise exception using errcode = '42501', message = 'Data santri tidak ditemukan atau di luar akses kamar Anda.';
  end if;
  select * into v_stg from public.clothing_match_staging s
  where s.santri_id = p_santri_id and s.checksum = p_checksum and s.status = 'used'
  order by s.created_at desc limit 1;
  if found then
    return jsonb_build_object('staging_id', v_stg.id, 'status', 'used',
                              'pakaian_id', v_stg.result_pakaian_id, 'foto_id', v_stg.result_foto_id);
  end if;
  insert into public.clothing_match_staging(santri_id, r2_key, size_bytes, checksum, warna_ai, created_by)
  values (p_santri_id, p_r2_key, p_size_bytes, p_checksum, p_warna_ai, auth.uid())
  on conflict (santri_id, checksum) where status = 'pending' do nothing
  returning id into v_id;
  if v_id is null then
    select s.id into v_id from public.clothing_match_staging s
    where s.santri_id = p_santri_id and s.checksum = p_checksum and s.status = 'pending';
  end if;
  return jsonb_build_object('staging_id', v_id, 'status', 'pending');
end;
$$;

create function public.clothing_match_commit(p_staging_id uuid, p_mode text, p_pakaian_id uuid,
                                             p_kategori_id uuid, p_warna text, p_ciri text)
returns jsonb language plpgsql security definer
set search_path = ''
as $$
declare
  v_stg public.clothing_match_staging;
  v_row public.pakaian;
  v_kat public.kategori_pakaian;
  v_count integer;
  v_foto_id uuid := gen_random_uuid();
begin
  if not exists (select 1 from public.profiles p where p.user_id = auth.uid() and p.aktif and p.role in ('admin', 'musyrifah')) then
    raise exception using errcode = '42501', message = 'Hanya admin atau musyrifah yang dapat memakai pencocokan foto.';
  end if;
  select * into v_stg from public.clothing_match_staging s where s.id = p_staging_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Foto tidak ditemukan atau sudah kedaluwarsa.';
  end if;
  if not private.can_manage_santri(v_stg.santri_id) then
    raise exception using errcode = '42501', message = 'Data santri tidak ditemukan atau di luar akses kamar Anda.';
  end if;
  -- Retry setelah sukses: kembalikan hasil lama, jangan pasang ulang.
  if v_stg.status = 'used' then
    return jsonb_build_object('pakaian_id', v_stg.result_pakaian_id, 'foto_id', v_stg.result_foto_id, 'replayed', true);
  end if;
  if exists (select 1 from public.foto_pakaian f where f.r2_key = v_stg.r2_key) then
    raise exception using errcode = 'P0001', message = 'Foto ini sudah pernah dipasang ke data pakaian.';
  end if;

  if p_mode = 'attach' then
    -- Kunci baris pakaian: dua pemasangan bersamaan ke entri yang sama berurutan.
    select * into v_row from public.pakaian p where p.id = p_pakaian_id and p.santri_id = v_stg.santri_id for update;
    if not found then
      raise exception using errcode = 'P0002', message = 'Data pakaian tidak ditemukan.';
    end if;
    if v_row.sumber is distinct from 'wali' or v_row.status <> 'aktif' then
      raise exception using errcode = 'P0001', message = 'Foto hanya dapat dipasang ke pakaian wali yang aktif.';
    end if;
    if exists (select 1 from public.foto_pakaian f where f.pakaian_id = v_row.id) then
      raise exception using errcode = 'P0001', message = 'Pakaian ini sudah memiliki foto.';
    end if;
  elsif p_mode = 'create' then
    -- Kunci santri agar batas kuota aman dari pembuatan bersamaan. Kuota hanya dicek saat membuat baru.
    perform 1 from public.santri s where s.id = v_stg.santri_id for update;
    select * into v_kat from public.kategori_pakaian k where k.id = p_kategori_id and k.aktif;
    if not found then
      raise exception using errcode = '22023', message = 'Kategori tidak tersedia.';
    end if;
    if v_kat.batas_jumlah is not null then
      select count(*) into v_count from public.pakaian p
      where p.santri_id = v_stg.santri_id and p.kategori_id = p_kategori_id and p.status = 'aktif';
      if v_count >= v_kat.batas_jumlah then
        raise exception using errcode = 'P0001',
          message = format('Batas %s untuk santri ini %s buah sudah tercapai.', v_kat.nama, v_kat.batas_jumlah);
      end if;
    end if;
    insert into public.pakaian(santri_id, kategori_id, warna, motif, ciri_khusus, status, created_by, sumber)
    values (v_stg.santri_id, p_kategori_id, p_warna, null, p_ciri, 'aktif', auth.uid(), 'petugas')
    returning * into v_row;
  else
    raise exception using errcode = '22023', message = 'Mode pencocokan tidak dikenal.';
  end if;

  insert into public.foto_pakaian(id, pakaian_id, r2_key, mime_type, size_bytes, checksum, status_upload)
  values (v_foto_id, v_row.id, v_stg.r2_key, v_stg.mime_type, v_stg.size_bytes, v_stg.checksum, 'ready');

  update public.clothing_match_staging
     set status = 'used', result_pakaian_id = v_row.id, result_foto_id = v_foto_id
   where id = v_stg.id;

  insert into public.audit_log(actor_id, aksi, entity_type, entity_id, ringkasan)
  values (auth.uid(), p_mode, 'clothing_match', v_foto_id::text, jsonb_build_object('pakaian_id', v_row.id));

  return jsonb_build_object('pakaian_id', v_row.id, 'foto_id', v_foto_id, 'replayed', false);
end;
$$;

revoke all on function public.clothing_match_stage(uuid, text, integer, text, text) from public, anon;
revoke all on function public.clothing_match_commit(uuid, text, uuid, uuid, text, text) from public, anon;
grant execute on function public.clothing_match_stage(uuid, text, integer, text, text),
  public.clothing_match_commit(uuid, text, uuid, uuid, text, text) to authenticated;
