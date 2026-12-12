-- Wali followup. Dipisah dari enum agar nilai 'wali' sudah committed sebelum dipakai.
-- Semua tabel wali tanpa grant ke anon/authenticated/service_role; akses hanya lewat fungsi security definer.

-- 1. Hanya satu profil wali aktif.
create unique index profiles_single_active_wali on public.profiles (role) where role = 'wali' and aktif;

-- 2. Bootstrap akun baru menerima peran wali (sama dengan 20261202063609 + 'wali').
create or replace function private.bootstrap_profile()
returns trigger language plpgsql security definer
set search_path = ''
as $$
declare marker jsonb; actor uuid;
begin
  marker := coalesce(new.raw_app_meta_data -> 'inventory_profile', 'null'::jsonb);
  if marker = 'null'::jsonb or exists (
    select 1 from public.profiles p where p.user_id = new.id
  ) then
    return new;
  end if;
  if jsonb_typeof(marker) <> 'object'
     or jsonb_typeof(marker->'nama') <> 'string'
     or jsonb_typeof(marker->'role') <> 'string'
     or length(btrim(marker->>'nama')) not between 1 and 160
     or marker->>'role' not in ('admin','koordinator','musyrifah','wali') then
    raise exception using errcode='22023', message='Invalid inventory_profile marker';
  end if;
  if marker ? 'actor_id' then
    select p.user_id into actor
    from public.profiles p
    where p.user_id = (marker->>'actor_id')::uuid and p.aktif and p.role = 'admin'
    for share;
    if actor is null then
      raise exception using errcode = '42501', message = 'Active administrator required';
    end if;
  end if;
  insert into public.profiles(user_id,nama,email,role,aktif)
  values(new.id,btrim(marker->>'nama'),lower(new.email), (marker->>'role')::public.inventory_role, true);
  insert into public.audit_log(actor_id,aksi,entity_type,entity_id,ringkasan)
  values(actor,'insert','profiles',new.id::text,
         jsonb_build_object('after',jsonb_build_object('nama',btrim(marker->>'nama'),'role',marker->>'role','aktif',true)));
  return new;
end;
$$;

-- 3. Wali tidak membaca katalog langsung (tidak ada GET /api/kategori); kategori dikirim dalam respons scan.
drop policy categories_read_active_staff on public.kategori_pakaian;
create policy categories_read_active_staff on public.kategori_pakaian for select to authenticated
  using ((select private.current_role()) in ('admin','koordinator','musyrifah') and (aktif or (select private.is_admin())));

-- 4. Asal data pakaian. Data lama otomatis 'petugas'; entri wali menulis 'wali'.
alter table public.pakaian add column sumber text not null default 'petugas' check (sumber in ('petugas','wali'));
alter table public.pakaian add column wali_request_id uuid;
create unique index pakaian_wali_request_id_key on public.pakaian(wali_request_id);

-- 5. Kredensial QR per santri: hanya SHA-256 token. Revocable dengan menghapus baris.
create table public.wali_qr_credentials (
  santri_id uuid primary key references public.santri(id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[a-f0-9]{64}$'),
  issued_by uuid references public.profiles(user_id) on delete set null,
  created_at timestamptz not null default now(),
  rotated_at timestamptz not null default now()
);

-- 6. Grant submisi jangka pendek (hash saja). Diperiksa server pada setiap tulis.
create table public.wali_grants (
  token_hash text primary key check (token_hash ~ '^[a-f0-9]{64}$'),
  santri_id uuid not null references public.santri(id) on delete cascade,
  expires_at timestamptz not null
);
create index wali_grants_expires_idx on public.wali_grants(expires_at);

-- 7. Pembatas laju bersama lintas isolate Worker.
create table public.wali_rate_limits (
  key text primary key check (length(key) between 1 and 120),
  hits integer not null check (hits >= 0),
  window_start timestamptz not null
);

alter table public.wali_qr_credentials enable row level security;
alter table public.wali_grants enable row level security;
alter table public.wali_rate_limits enable row level security;
revoke all on public.wali_qr_credentials, public.wali_grants, public.wali_rate_limits
  from public, anon, authenticated, service_role;

-- 8. Admin: terbitkan/rotasi QR. Token plaintext hanya ada di Worker saat respons.
create function public.wali_issue_qr(p_actor_id uuid, p_santri_id uuid, p_token_hash text)
returns boolean language plpgsql security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.santri s where s.id = p_santri_id) then
    raise exception using errcode='P0002', message='Santri tidak ditemukan.';
  end if;
  insert into public.wali_qr_credentials(santri_id, token_hash, issued_by)
  values (p_santri_id, p_token_hash, p_actor_id)
  on conflict (santri_id) do update
    set token_hash = excluded.token_hash, issued_by = excluded.issued_by, rotated_at = now();
  delete from public.wali_grants where santri_id = p_santri_id;
  insert into public.audit_log(actor_id, aksi, entity_type, entity_id, ringkasan)
  values (p_actor_id, 'rotate', 'wali_qr', p_santri_id::text, '{}'::jsonb);
  return true;
end;
$$;

-- 9. Admin: cabut QR dan semua grant aktifnya.
create function public.wali_revoke_qr(p_actor_id uuid, p_santri_id uuid)
returns boolean language plpgsql security definer
set search_path = ''
as $$
begin
  delete from public.wali_qr_credentials where santri_id = p_santri_id;
  if not found then
    raise exception using errcode='P0002', message='QR belum dibuat untuk santri ini.';
  end if;
  delete from public.wali_grants where santri_id = p_santri_id;
  insert into public.audit_log(actor_id, aksi, entity_type, entity_id, ringkasan)
  values (p_actor_id, 'revoke', 'wali_qr', p_santri_id::text, '{}'::jsonb);
  return true;
end;
$$;

-- 10. Scan: tukar QR dengan grant jangka pendek + daftar kategori.
create function public.wali_scan(p_token_hash text, p_grant_hash text, p_ttl_seconds integer)
returns jsonb language plpgsql security definer
set search_path = ''
as $$
declare v_santri public.santri; v_kategori jsonb;
begin
  select s.* into v_santri
  from public.wali_qr_credentials c join public.santri s on s.id = c.santri_id
  where c.token_hash = p_token_hash;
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

-- 11. Tulis pakaian oleh wali. Grant divalidasi tiap tulis; request_id mencegah duplikat saat retry.
create function public.wali_submit_pakaian(p_wali_id uuid, p_grant_hash text, p_kategori_id uuid, p_request_id uuid,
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
  where g.token_hash = p_grant_hash and g.expires_at > now()
    and exists (select 1 from public.wali_qr_credentials c where c.santri_id = g.santri_id);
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

-- 12. Pembatas laju: jendela tetap, dihitung di Postgres agar bersama semua isolate.
create function public.wali_take_rate_slot(p_key text, p_limit integer, p_window_seconds integer)
returns boolean language sql security definer
set search_path = ''
as $$
  insert into public.wali_rate_limits as r(key, hits, window_start) values (p_key, 1, now())
  on conflict (key) do update set
    hits = case when r.window_start <= now() - make_interval(secs => p_window_seconds) then 1 else r.hits + 1 end,
    window_start = case when r.window_start <= now() - make_interval(secs => p_window_seconds) then now() else r.window_start end
  returning r.hits <= p_limit;
$$;

revoke all on function public.wali_issue_qr(uuid, uuid, text), public.wali_revoke_qr(uuid, uuid),
  public.wali_scan(text, text, integer), public.wali_submit_pakaian(uuid, text, uuid, uuid, text, text, text),
  public.wali_take_rate_slot(text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.wali_issue_qr(uuid, uuid, text), public.wali_revoke_qr(uuid, uuid),
  public.wali_scan(text, text, integer), public.wali_submit_pakaian(uuid, text, uuid, uuid, text, text, text),
  public.wali_take_rate_slot(text, integer, integer)
  to service_role;
