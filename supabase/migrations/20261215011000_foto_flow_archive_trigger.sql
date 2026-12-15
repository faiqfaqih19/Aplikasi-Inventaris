-- Alasan arsip wajib hanya saat pakaian BERALIH ke diarsipkan. Baris arsip lama tanpa alasan
-- tetap dapat diubah (warna, hapus foto, dsb.) tanpa ditolak CHECK.
alter table public.pakaian drop constraint if exists pakaian_alasan_arsip_check;
alter table public.pakaian
  add constraint pakaian_alasan_arsip_length check (
    alasan_arsip is null or char_length(btrim(alasan_arsip)) between 3 and 200
  );

create or replace function private.require_archive_reason()
returns trigger language plpgsql
set search_path = ''
as $$
begin
  if new.status = 'diarsipkan'
     and (tg_op = 'INSERT' or old.status is distinct from 'diarsipkan')
     and char_length(btrim(coalesce(new.alasan_arsip, ''))) < 3 then
    raise exception using errcode = '23514', message = 'Alasan pengarsipan wajib diisi (minimal 3 karakter).';
  end if;
  if new.status = 'aktif' then new.alasan_arsip := null; end if;
  return new;
end;
$$;

create trigger pakaian_require_archive_reason
before insert or update on public.pakaian
for each row execute function private.require_archive_reason();
