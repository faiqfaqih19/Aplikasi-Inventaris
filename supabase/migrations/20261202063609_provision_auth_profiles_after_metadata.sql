-- GoTrue can write app_metadata after inserting the auth user in the same
-- transaction. Check both events; once created, a profile is authoritative.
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
drop trigger auth_user_inventory_profile on auth.users;
create trigger auth_user_inventory_profile
after insert or update of raw_app_meta_data on auth.users
for each row execute function private.bootstrap_profile();

-- Recover accounts with a trusted server marker that predate the update trigger.
update auth.users u
set raw_app_meta_data = u.raw_app_meta_data
where jsonb_typeof(u.raw_app_meta_data -> 'inventory_profile') = 'object'
  and not exists (select 1 from public.profiles p where p.user_id = u.id);
