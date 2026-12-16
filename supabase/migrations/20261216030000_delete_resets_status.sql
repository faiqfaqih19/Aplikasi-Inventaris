-- Pertahankan trigger AFTER DELETE pakaian_revert_santri_status beserta hak aksesnya.
create or replace function private.revert_santri_status_on_pakaian_delete()
returns trigger language plpgsql security definer
set search_path = ''
as $$
begin
  -- Serialkan penghapusan kartu santri yang sama sebelum menghitung kartu aktif.
  perform 1 from public.santri where id = old.santri_id for no key update;
  if not found then return old; end if; -- Cascade dari DELETE santri.

  if not exists (select 1 from public.pakaian where santri_id = old.santri_id and status = 'aktif') then
    update public.santri set status_pendataan = 'belum_dimulai', updated_at = now()
    where id = old.santri_id and status_pendataan <> 'belum_dimulai';
  elsif old.status = 'aktif' then
    update public.santri set status_pendataan = 'menunggu_verifikasi', updated_at = now()
    where id = old.santri_id and status_pendataan = 'terverifikasi';
  end if;
  return old;
end;
$$;
