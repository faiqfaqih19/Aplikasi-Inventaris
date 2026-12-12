-- Staf review: koordinator membaca semua kamar (read-only) dan memverifikasi lewat RPC verify_santri.
-- Tidak ada izin tulis inventaris/log langsung bagi koordinator. Musyrifah tetap per kamar tugas.
-- Admin, wali, audit/sync/penugasan/profil dan katalog tidak berubah.

drop policy kamar_read_scope on public.kamar;
create policy kamar_read_scope on public.kamar for select to authenticated
  using ((select private.is_admin_or_coordinator()) or private.has_room(id));

drop policy santri_read_scope on public.santri;
create policy santri_read_scope on public.santri for select to authenticated
  using ((select private.is_admin_or_coordinator()) or private.has_room(kamar_id));

drop policy pakaian_read_scope on public.pakaian;
create policy pakaian_read_scope on public.pakaian for select to authenticated using (
  (select private.is_admin_or_coordinator()) or exists(select 1 from public.santri s where s.id=santri_id and private.has_room(s.kamar_id))
);

drop policy foto_read_scope on public.foto_pakaian;
create policy foto_read_scope on public.foto_pakaian for select to authenticated using (
  (select private.is_admin_or_coordinator()) or exists(select 1 from public.pakaian p join public.santri s on s.id=p.santri_id where p.id=pakaian_id and private.has_room(s.kamar_id))
);

drop policy verifikasi_read_scope on public.verifikasi;
create policy verifikasi_read_scope on public.verifikasi for select to authenticated using (
  (select private.is_admin_or_coordinator()) or exists(select 1 from public.santri s where s.id=santri_id and private.has_room(s.kamar_id))
);

-- verifikasi_insert_reviewer tetap admin-only: koordinator hanya lewat RPC di bawah.

create or replace function public.verify_santri(
  p_santri_id uuid,
  p_status text,
  p_catatan text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_santri public.santri;
  v_verifikasi public.verifikasi;
  v_clean_catatan text;
  v_next_status text;
begin
  if private.is_admin_or_coordinator() is distinct from true then
    raise exception using errcode = '42501', message = 'Hanya admin atau koordinator yang dapat memverifikasi santri.';
  end if;

  if p_status is null or p_status not in ('disetujui', 'perlu_perbaikan') then
    raise exception using errcode = '22023', message = 'Status verifikasi tidak valid.';
  end if;

  v_clean_catatan := nullif(btrim(p_catatan), '');

  if p_status = 'perlu_perbaikan' and v_clean_catatan is null then
    raise exception using errcode = '22023', message = 'Catatan perbaikan wajib diisi.';
  end if;

  select * into v_santri
  from public.santri s
  where s.id = p_santri_id;

  if not found then
    raise exception using errcode = 'P0002', message = 'Data santri tidak ditemukan.';
  end if;

  if p_status = 'disetujui' then
    if not exists (
      select 1
      from public.pakaian p
      where p.santri_id = p_santri_id
        and p.status = 'aktif'
    ) then
      raise exception using errcode = '22023', message = 'Santri harus memiliki minimal 1 pakaian aktif untuk disetujui.';
    end if;

    if exists (
      select 1
      from public.foto_pakaian fp
      join public.pakaian p on p.id = fp.pakaian_id
      where p.santri_id = p_santri_id
        and p.status = 'aktif'
        and fp.status_upload in ('pending', 'failed')
    ) then
      raise exception using errcode = '22023', message = 'Masih ada foto pakaian aktif yang berstatus pending atau gagal.';
    end if;
  end if;

  insert into public.verifikasi (santri_id, verifier_id, status, catatan)
  values (p_santri_id, auth.uid(), p_status, v_clean_catatan)
  returning * into v_verifikasi;

  v_next_status := case
    when p_status = 'disetujui' then 'terverifikasi'
    else 'perlu_perbaikan'
  end;

  update public.santri
  set status_pendataan = v_next_status,
      updated_at = now()
  where id = p_santri_id
  returning * into v_santri;

  return jsonb_build_object(
    'santri', to_jsonb(v_santri),
    'verifikasi', to_jsonb(v_verifikasi)
  );
end;
$$;
