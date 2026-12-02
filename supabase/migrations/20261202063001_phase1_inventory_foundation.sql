-- Phase 1: inventory foundation, staff bootstrap, row security and safe CSV import.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to authenticated;

create type public.inventory_role as enum ('admin', 'koordinator', 'musyrifah');

create table public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  nama text not null check (length(btrim(nama)) between 1 and 160),
  email text not null check (length(btrim(email)) between 1 and 254),
  role public.inventory_role not null,
  aktif boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.kamar (
  id uuid primary key default gen_random_uuid(),
  kode text not null unique check (length(kode) between 1 and 40 and kode = upper(btrim(kode))),
  nama text not null check (length(btrim(nama)) between 1 and 120),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.santri (
  id uuid primary key default gen_random_uuid(),
  kode text not null unique check (length(kode) between 1 and 80 and kode = upper(btrim(kode))),
  nama text not null check (length(btrim(nama)) between 1 and 160),
  kelas text not null check (length(btrim(kelas)) between 1 and 80),
  kamar_id uuid not null references public.kamar(id) on update restrict on delete restrict,
  status_pendataan text not null default 'belum_dimulai' check (status_pendataan in ('belum_dimulai','diproses','menunggu_verifikasi','perlu_perbaikan','terverifikasi')),
  drive_folder_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index santri_kamar_id_idx on public.santri(kamar_id);

create table public.penugasan_kamar (
  user_id uuid not null references public.profiles(user_id) on update cascade on delete cascade,
  kamar_id uuid not null references public.kamar(id) on update cascade on delete cascade,
  created_at timestamptz not null default now(),
  primary key(user_id, kamar_id)
);
create index penugasan_kamar_kamar_id_idx on public.penugasan_kamar(kamar_id);

create table public.kategori_pakaian (
  id uuid primary key default gen_random_uuid(),
  nama text not null check (length(btrim(nama)) between 1 and 120),
  aktif boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index kategori_pakaian_nama_unique on public.kategori_pakaian(lower(btrim(nama)));

-- Groundwork for later phases. Writes remain unavailable to authenticated clients.
create table public.pakaian (
  id uuid primary key default gen_random_uuid(),
  santri_id uuid not null references public.santri(id) on update restrict on delete restrict,
  kategori_id uuid not null references public.kategori_pakaian(id) on update restrict on delete restrict,
  warna text,
  motif text,
  ciri_khusus text,
  status text not null default 'aktif' check (status in ('aktif','diarsipkan')),
  created_by uuid references public.profiles(user_id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index pakaian_santri_id_idx on public.pakaian(santri_id);
create index pakaian_kategori_id_idx on public.pakaian(kategori_id);
create index pakaian_created_by_idx on public.pakaian(created_by);

create table public.foto_pakaian (
  id uuid primary key default gen_random_uuid(),
  pakaian_id uuid not null references public.pakaian(id) on update restrict on delete restrict,
  r2_key text not null unique,
  mime_type text not null,
  size_bytes integer not null check (size_bytes between 1 and 1000000),
  checksum text,
  status_upload text not null default 'pending' check (status_upload in ('pending','ready','failed')),
  drive_file_id text,
  sync_status text not null default 'pending' check (sync_status in ('pending','synced','failed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index foto_pakaian_pakaian_id_idx on public.foto_pakaian(pakaian_id);

create table public.verifikasi (
  id uuid primary key default gen_random_uuid(),
  santri_id uuid not null references public.santri(id) on update restrict on delete restrict,
  verifier_id uuid references public.profiles(user_id) on delete set null,
  status text not null check (status in ('disetujui','perlu_perbaikan')),
  catatan text,
  created_at timestamptz not null default now()
);
create index verifikasi_santri_id_idx on public.verifikasi(santri_id);
create index verifikasi_verifier_id_idx on public.verifikasi(verifier_id);

create table public.sync_jobs (
  id uuid primary key default gen_random_uuid(),
  foto_id uuid not null references public.foto_pakaian(id) on update restrict on delete restrict,
  state text not null default 'pending' check (state in ('pending','processing','succeeded','failed')),
  attempts integer not null default 0 check (attempts >= 0),
  last_error text,
  next_retry_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index sync_jobs_state_retry_idx on public.sync_jobs(state,next_retry_at);
create index sync_jobs_foto_id_idx on public.sync_jobs(foto_id);

create table public.audit_log (
  id bigint generated always as identity primary key,
  actor_id uuid references public.profiles(user_id) on delete set null,
  aksi text not null,
  entity_type text not null,
  entity_id text not null,
  created_at timestamptz not null default now(),
  ringkasan jsonb not null default '{}'::jsonb
);
create index audit_log_created_at_idx on public.audit_log(created_at desc);
create index audit_log_entity_idx on public.audit_log(entity_type,entity_id);
create index audit_log_actor_id_idx on public.audit_log(actor_id);

create function private.session_is_valid()
returns boolean language sql stable security definer
set search_path = ''
as $$
  select auth.uid() is not null
     and (auth.jwt() ->> 'session_id') is not null
     and exists (
       select 1 from auth.sessions s
       where s.id = (auth.jwt() ->> 'session_id')::uuid
         and s.user_id = auth.uid()
         and (s.not_after is null or s.not_after > now())
     );
$$;

create function private.current_role()
returns public.inventory_role language sql stable security definer
set search_path = ''
as $$
  select p.role from public.profiles p
  where p.user_id = auth.uid() and p.aktif and private.session_is_valid()
  limit 1;
$$;

create function private.is_staff()
returns boolean language sql stable security definer
set search_path = ''
as $$ select private.current_role() is not null; $$;

create function private.is_admin()
returns boolean language sql stable security definer
set search_path = ''
as $$ select private.current_role() = 'admin'::public.inventory_role; $$;

create function private.is_admin_or_coordinator()
returns boolean language sql stable security definer
set search_path = ''
as $$ select private.current_role() in ('admin'::public.inventory_role,'koordinator'::public.inventory_role); $$;

create function private.has_room(p_kamar_id uuid)
returns boolean language sql stable security definer
set search_path = ''
as $$
  select private.current_role() = 'musyrifah'::public.inventory_role
     and exists(select 1 from public.penugasan_kamar pk where pk.user_id=auth.uid() and pk.kamar_id=p_kamar_id);
$$;

create function private.bootstrap_profile()
returns trigger language plpgsql security definer
set search_path = ''
as $$
declare marker jsonb; actor uuid;
begin
  marker := coalesce(new.raw_app_meta_data -> 'inventory_profile', 'null'::jsonb);
  if marker = 'null'::jsonb then return new; end if;
  if jsonb_typeof(marker) <> 'object'
     or jsonb_typeof(marker->'nama') <> 'string'
     or jsonb_typeof(marker->'role') <> 'string'
     or length(btrim(marker->>'nama')) not between 1 and 160
     or marker->>'role' not in ('admin','koordinator','musyrifah') then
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
create trigger auth_user_inventory_profile after insert on auth.users
for each row execute function private.bootstrap_profile();

create function private.guard_profile_admin_change()
returns trigger language plpgsql security definer
set search_path = ''
as $$
declare remaining_admins integer;
begin
  if (new.role is distinct from old.role or new.aktif is distinct from old.aktif)
     and private.session_is_valid() and auth.uid() = old.user_id then
    raise exception using errcode='42501', message='A staff member cannot change their own role or active status';
  end if;
  if old.role='admin' and old.aktif and (new.role <> 'admin' or not new.aktif) then
    perform pg_advisory_xact_lock(hashtextextended('inventory:last-active-admin',0));
    select count(*) into remaining_admins from public.profiles p
      where p.role='admin' and p.aktif and p.user_id <> old.user_id;
    if remaining_admins = 0 then
      raise exception using errcode='23514', message='Cannot deactivate or demote the last active admin';
    end if;
  end if;
  new.updated_at := now();
  return new;
end;
$$;
create trigger profiles_guard_admin_change before update on public.profiles
for each row execute function private.guard_profile_admin_change();

create function private.audit_row_change()
returns trigger language plpgsql security definer
set search_path = ''
as $$
declare before_row jsonb; after_row jsonb; eid text; actor uuid;
begin
  before_row := case when tg_op='INSERT' then null else to_jsonb(old) end;
  after_row := case when tg_op='DELETE' then null else to_jsonb(new) end;
  if tg_table_name='profiles' then
    before_row := before_row - 'email';
    after_row := after_row - 'email';
  end if;
  if tg_table_name = 'penugasan_kamar' then
    eid := coalesce(after_row, before_row)->>'user_id' || '/' || (coalesce(after_row, before_row)->>'kamar_id');
  else
    eid := coalesce(after_row->>'id', before_row->>'id', after_row->>'user_id', before_row->>'user_id', after_row->>'kode', before_row->>'kode');
  end if;
  actor := auth.uid();
  insert into public.audit_log(actor_id,aksi,entity_type,entity_id,ringkasan)
  values(actor,lower(tg_op),tg_table_name,eid,
         jsonb_build_object('before',before_row,'after',after_row));
  if tg_op='DELETE' then return old; end if;
  return new;
end;
$$;

create trigger audit_profiles after update or delete on public.profiles for each row execute function private.audit_row_change();
create trigger audit_kamar after insert or update or delete on public.kamar for each row execute function private.audit_row_change();
create trigger audit_santri after insert or update or delete on public.santri for each row execute function private.audit_row_change();
create trigger audit_assignments after insert or update or delete on public.penugasan_kamar for each row execute function private.audit_row_change();
create trigger audit_categories after insert or update or delete on public.kategori_pakaian for each row execute function private.audit_row_change();

create function private.touch_updated_at()
returns trigger language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger kamar_updated_at before update on public.kamar
for each row execute function private.touch_updated_at();
create trigger kategori_updated_at before update on public.kategori_pakaian
for each row execute function private.touch_updated_at();
create trigger santri_updated_at before update on public.santri
for each row execute function private.touch_updated_at();

-- Only the permissions needed by the documented workflows are granted.
revoke all on public.profiles,public.kamar,public.santri,public.penugasan_kamar,public.kategori_pakaian,
  public.pakaian,public.foto_pakaian,public.verifikasi,public.sync_jobs,public.audit_log from public,anon,authenticated;
revoke all on sequence public.audit_log_id_seq from public,anon,authenticated;
grant select on public.profiles,public.kamar,public.santri,public.penugasan_kamar,public.kategori_pakaian,
  public.pakaian,public.foto_pakaian,public.verifikasi,public.sync_jobs,public.audit_log to authenticated;
grant update(nama,role,aktif) on public.profiles to authenticated;
grant insert(kode,nama), update(kode,nama) on public.kamar to authenticated;
grant insert(kode,nama,kelas,kamar_id), update(kode,nama,kelas,kamar_id) on public.santri to authenticated;
grant insert(nama,aktif), update(nama,aktif) on public.kategori_pakaian to authenticated;
grant insert(user_id,kamar_id), delete on public.penugasan_kamar to authenticated;
grant select on public.profiles,public.kamar,public.santri,public.penugasan_kamar,public.kategori_pakaian,
  public.pakaian,public.foto_pakaian,public.verifikasi,public.sync_jobs,public.audit_log to service_role;

-- Every exposed table is RLS protected. Future-phase tables are read-only until their specific API is implemented.
do $$ declare t text; begin
  foreach t in array array['profiles','kamar','santri','penugasan_kamar','kategori_pakaian','pakaian','foto_pakaian','verifikasi','sync_jobs','audit_log'] loop
    execute format('alter table public.%I enable row level security',t);
  end loop;
end $$;

create policy profiles_read_self_or_admin on public.profiles for select to authenticated
  using ((select private.session_is_valid()) and ((user_id=(select auth.uid()) and aktif) or (select private.is_admin())));
create policy profiles_update_admin on public.profiles for update to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

create policy kamar_read_scope on public.kamar for select to authenticated
  using ((select private.is_admin_or_coordinator()) or private.has_room(id));
create policy kamar_write_admin on public.kamar for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

create policy santri_read_scope on public.santri for select to authenticated
  using ((select private.is_admin_or_coordinator()) or private.has_room(kamar_id));
create policy santri_insert_admin on public.santri for insert to authenticated
  with check ((select private.is_admin()));
create policy santri_update_admin on public.santri for update to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

create policy assignments_read_admin_or_self on public.penugasan_kamar for select to authenticated
  using ((select private.is_admin()) or ((select private.current_role()) = 'musyrifah' and user_id=(select auth.uid())));
create policy assignments_insert_admin on public.penugasan_kamar for insert to authenticated
  with check ((select private.is_admin()) and exists (
    select 1 from public.profiles p where p.user_id = penugasan_kamar.user_id and p.aktif and p.role = 'musyrifah'
  ));
create policy assignments_delete_admin on public.penugasan_kamar for delete to authenticated using ((select private.is_admin()));

create policy categories_read_active_staff on public.kategori_pakaian for select to authenticated
  using ((select private.is_staff()) and (aktif or (select private.is_admin())));
create policy categories_write_admin on public.kategori_pakaian for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

create policy pakaian_read_scope on public.pakaian for select to authenticated using (
  (select private.is_admin_or_coordinator()) or exists(select 1 from public.santri s where s.id=santri_id and private.has_room(s.kamar_id))
);
create policy foto_read_scope on public.foto_pakaian for select to authenticated using (
  (select private.is_admin_or_coordinator()) or exists(select 1 from public.pakaian p join public.santri s on s.id=p.santri_id where p.id=pakaian_id and private.has_room(s.kamar_id))
);
create policy verifikasi_read_scope on public.verifikasi for select to authenticated using (
  (select private.is_admin_or_coordinator()) or exists(select 1 from public.santri s where s.id=santri_id and private.has_room(s.kamar_id))
);
create policy sync_jobs_read_admin on public.sync_jobs for select to authenticated using ((select private.is_admin()));
create policy audit_read_admin on public.audit_log for select to authenticated using ((select private.is_admin()));

create function public.import_santri(p_rows jsonb)
returns jsonb language plpgsql security invoker
set search_path = ''
as $$
declare
  row_data jsonb;
  row_index bigint;
  line_no integer;
  student_code text;
  student_name text;
  school_class text;
  room_text text;
  room_ids uuid[];
  message text;
  inserted_count integer := 0;
  skipped_count integer := 0;
  errors jsonb := '[]'::jsonb;
begin
  if private.is_admin() is distinct from true then
    raise exception using errcode='42501', message='Admin access required';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception using errcode='22023', message='Impor harus berisi daftar baris CSV.';
  end if;
  if jsonb_array_length(p_rows) > 5000 then
    raise exception using errcode='22023', message='Maksimal 5.000 baris per impor.';
  end if;

  for row_data, row_index in select value, ordinality from jsonb_array_elements(p_rows) with ordinality loop
    line_no := row_index + 1;
    if (row_data->>'line') ~ '^[0-9]{1,8}$' then
      line_no := (row_data->>'line')::integer;
    end if;
    student_code := nullif(upper(btrim(row_data->>'kode')),'');
    student_name := nullif(btrim(row_data->>'nama'),'');
    school_class := nullif(btrim(row_data->>'kelas'),'');
    room_text := nullif(btrim(row_data->>'kamar'),'');
    message := null;

    if student_code is null or student_name is null or school_class is null or room_text is null then
      message := 'Kode, nama, kelas, dan kamar wajib diisi.';
    elsif length(student_code) > 80 or length(student_name) > 160 or length(school_class) > 80 then
      message := 'Kode, nama, atau kelas melebihi batas panjang.';
    else
      select array_agg(k.id) into room_ids from public.kamar k
      where lower(k.kode) = lower(room_text) or lower(btrim(k.nama)) = lower(room_text);

      if room_ids is null then
        message := 'Kamar tidak ditemukan.';
      elsif cardinality(room_ids) > 1 then
        message := 'Kamar cocok dengan lebih dari satu data. Pakai kode kamar.';
      else
        insert into public.santri(kode,nama,kelas,kamar_id)
        values(student_code,student_name,school_class,room_ids[1])
        on conflict (kode) do nothing;
        if found then
          inserted_count := inserted_count + 1;
        else
          message := 'Kode santri duplikat atau sudah terdaftar.';
        end if;
      end if;
    end if;
    if message is not null then
      skipped_count := skipped_count + 1;
      errors := errors || jsonb_build_array(jsonb_build_object('line',line_no,'message',message));
    end if;
  end loop;

  return jsonb_build_object('inserted',inserted_count,'skipped',skipped_count,'errors',errors);
end;
$$;
revoke all on function public.import_santri(jsonb) from public,anon;
grant execute on function public.import_santri(jsonb) to authenticated;

-- Internal helpers and trigger functions are not directly callable by API roles.
revoke all on all functions in schema private from public, anon, authenticated;
grant execute on function private.session_is_valid(), private.current_role(), private.is_staff(), private.is_admin(), private.is_admin_or_coordinator(), private.has_room(uuid) to authenticated;
