-- DELETE /api/staff/:id: 200 {data:{id,deleted:true}}, 404 for missing/already deleted,
-- 409 for self or the last active admin. Unlike disabling, deletion cannot be undone via staff management.
-- Keep the Auth user (email stays reserved) and profile: hard deletion cascades to the profile
-- and nulls clothing, verification, audit, QR and staging attribution. The normal staff list excludes tombstones.
alter table public.profiles add column deleted_at timestamptz,
  add constraint profiles_deleted_inactive check (deleted_at is null or not aktif);

alter policy profiles_update_admin on public.profiles
  using (deleted_at is null and (select private.is_admin()));

-- Acquire the existing last-admin lock BEFORE profile row locks, including for ordinary PATCHes.
create function private.lock_profile_changes()
returns trigger language plpgsql set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('inventory:last-active-admin', 0));
  return null;
end;
$$;
create trigger profiles_lock_changes before update on public.profiles
for each statement execute function private.lock_profile_changes();

create function public.delete_staff(p_user_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('inventory:last-active-admin', 0));
  -- Recheck role and session after taking the lock: another admin may have removed this caller.
  if private.is_admin() is not true then
    raise exception using errcode = '42501', message = 'Active administrator required';
  end if;
  if p_user_id = auth.uid() then
    raise exception using errcode = 'PT409', message = 'Anda tidak dapat menghapus akun sendiri.';
  end if;

  -- The existing row trigger checks the last active admin; audit trigger keeps auth.uid() as actor.
  update public.profiles set aktif = false, deleted_at = now()
    where user_id = p_user_id and deleted_at is null;
  if not found then return false; end if;

  -- Revoke sessions (refresh tokens cascade) and prevent fresh sign-in without deleting Auth identity.
  update auth.users set banned_until = '9999-12-31 00:00:00+00', updated_at = now() where id = p_user_id;
  delete from auth.sessions where user_id = p_user_id;
  delete from public.penugasan_kamar where user_id = p_user_id;
  return true;
end;
$$;
revoke all on function public.delete_staff(uuid) from public, anon, authenticated, service_role;
grant execute on function public.delete_staff(uuid) to authenticated;
