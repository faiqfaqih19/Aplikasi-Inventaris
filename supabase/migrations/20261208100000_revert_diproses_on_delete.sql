-- Kembalikan status santri ke belum_dimulai saat pakaian terakhir dihapus.
-- Trigger phase2 hanya memajukan belum_dimulai -> diproses saat insert; tanpa ini status tertinggal.

create or replace function private.revert_santri_status_on_pakaian_delete()
returns trigger language plpgsql security definer
set search_path = ''
as $$
begin
  update public.santri s
  set status_pendataan = 'belum_dimulai', updated_at = now()
  where s.id = old.santri_id
    and s.status_pendataan = 'diproses'
    and not exists (select 1 from public.pakaian p where p.santri_id = s.id);
  return old;
end;
$$;

revoke all on function private.revert_santri_status_on_pakaian_delete() from public, anon, authenticated;

create trigger pakaian_revert_santri_status
after delete on public.pakaian
for each row execute function private.revert_santri_status_on_pakaian_delete();

-- Perbaikan data satu kali: santri berstatus diproses tanpa pakaian.
update public.santri s
set status_pendataan = 'belum_dimulai', updated_at = now()
where s.status_pendataan = 'diproses'
  and not exists (select 1 from public.pakaian p where p.santri_id = s.id);
