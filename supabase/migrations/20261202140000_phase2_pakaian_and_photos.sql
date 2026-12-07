-- Phase 2: pakaian CRUD, private R2 photo metadata, and santri status progression.

create or replace function private.can_manage_santri(p_santri_id uuid)
returns boolean language sql stable security definer
set search_path = ''
as $$
  select (select private.is_admin())
     or exists (
       select 1
       from public.santri s
       where s.id = p_santri_id
         and private.has_room(s.kamar_id)
     );
$$;

revoke all on function private.can_manage_santri(uuid) from public, anon;
grant execute on function private.can_manage_santri(uuid) to authenticated;

create or replace function private.sync_santri_status_on_pakaian()
returns trigger language plpgsql security definer
set search_path = ''
as $$
begin
  update public.santri s
  set status_pendataan = case
    when s.status_pendataan = 'belum_dimulai' then 'diproses'
    when s.status_pendataan = 'terverifikasi' then 'menunggu_verifikasi'
    else s.status_pendataan
  end,
  updated_at = now()
  where s.id = new.santri_id
    and s.status_pendataan in ('belum_dimulai', 'terverifikasi');
  return new;
end;
$$;

create or replace function private.default_pakaian_created_by()
returns trigger language plpgsql security definer
set search_path = ''
as $$
begin
  if new.created_by is null then
    new.created_by := auth.uid();
  end if;
  return new;
end;
$$;

create trigger pakaian_set_created_by
before insert on public.pakaian
for each row execute function private.default_pakaian_created_by();

create trigger pakaian_updated_at
before update on public.pakaian
for each row execute function private.touch_updated_at();

create trigger audit_pakaian
after insert or update or delete on public.pakaian
for each row execute function private.audit_row_change();

create trigger pakaian_sync_santri_status
after insert or update on public.pakaian
for each row execute function private.sync_santri_status_on_pakaian();

create trigger foto_pakaian_updated_at
before update on public.foto_pakaian
for each row execute function private.touch_updated_at();

create trigger audit_foto_pakaian
after insert or update or delete on public.foto_pakaian
for each row execute function private.audit_row_change();

grant insert(santri_id, kategori_id, warna, motif, ciri_khusus, status, created_by),
      update(kategori_id, warna, motif, ciri_khusus, status)
  on public.pakaian to authenticated;

grant insert(id, pakaian_id, r2_key, mime_type, size_bytes, checksum, status_upload),
      update(size_bytes, checksum, status_upload)
  on public.foto_pakaian to authenticated;

create policy pakaian_insert_scope on public.pakaian
for insert to authenticated
with check (
  (select private.can_manage_santri(santri_id))
  and exists (
    select 1 from public.kategori_pakaian k
    where k.id = kategori_id and k.aktif
  )
);

create policy pakaian_update_scope on public.pakaian
for update to authenticated
using ((select private.can_manage_santri(santri_id)))
with check ((select private.can_manage_santri(santri_id)));

create policy foto_insert_scope on public.foto_pakaian
for insert to authenticated
with check (
  exists (
    select 1 from public.pakaian p
    where p.id = pakaian_id
      and (select private.can_manage_santri(p.santri_id))
  )
);

create policy foto_update_scope on public.foto_pakaian
for update to authenticated
using (
  exists (
    select 1 from public.pakaian p
    where p.id = pakaian_id
      and (select private.can_manage_santri(p.santri_id))
  )
)
with check (
  exists (
    select 1 from public.pakaian p
    where p.id = pakaian_id
      and (select private.can_manage_santri(p.santri_id))
  )
);
