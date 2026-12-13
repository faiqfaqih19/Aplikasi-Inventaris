-- Keep existing category IDs and other limits.
insert into public.kategori_pakaian (nama, batas_jumlah)
values ('Sandal', 1), ('Sepatu', 1), ('Seragam Sekolah', null)
on conflict (lower(btrim(nama))) do update
set batas_jumlah = excluded.batas_jumlah
where kategori_pakaian.batas_jumlah is distinct from excluded.batas_jumlah;

-- Enforce one shared quota after RLS, including edits and direct Data API writes.
create or replace function private.enforce_pakaian_category_limit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  kategori public.kategori_pakaian;
begin
  if new.status <> 'aktif' then return new; end if;
  if tg_op = 'UPDATE' and (old.santri_id, old.kategori_id, old.status)
    is not distinct from (new.santri_id, new.kategori_id, new.status) then return new; end if;

  select * into kategori from public.kategori_pakaian where id = new.kategori_id;
  if kategori.batas_jumlah is null then return new; end if;

  -- Share the per-student lock used by wali/quick matching, without blocking foreign-key checks.
  perform 1 from public.santri where id = new.santri_id for no key update;
  if (select count(*) from public.pakaian
      where santri_id = new.santri_id and kategori_id = new.kategori_id and status = 'aktif') > kategori.batas_jumlah then
    raise exception using errcode = 'PT409', message = format('Batas %s untuk santri ini %s %s sudah tercapai.',
      kategori.nama, kategori.batas_jumlah,
      case when lower(btrim(kategori.nama)) in ('sandal', 'sepatu') then 'pasang' else 'buah' end);
  end if;
  return new;
end;
$$;

revoke all on function private.enforce_pakaian_category_limit() from public, anon, authenticated;

create or replace trigger pakaian_enforce_category_limit
  after insert or update of santri_id, kategori_id, status on public.pakaian
  for each row execute function private.enforce_pakaian_category_limit();
