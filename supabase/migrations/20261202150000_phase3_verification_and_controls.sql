-- Phase 3: verification workflow, reviewer controls, and verification audit trail.

grant insert(santri_id, verifier_id, status, catatan) on public.verifikasi to authenticated;

create policy verifikasi_insert_reviewer on public.verifikasi
for insert to authenticated
with check (
  (select private.is_admin_or_coordinator())
  and (verifier_id is null or verifier_id = (select auth.uid()))
);

create trigger audit_verifikasi
after insert or update or delete on public.verifikasi
for each row execute function private.audit_row_change();

create or replace function public.submit_santri_verification(p_santri_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_santri public.santri;
begin
  if private.can_manage_santri(p_santri_id) is distinct from true then
    raise exception using errcode = '42501', message = 'Anda tidak memiliki akses untuk mengajukan verifikasi santri ini.';
  end if;

  select * into v_santri
  from public.santri s
  where s.id = p_santri_id;

  if not found then
    raise exception using errcode = 'P0002', message = 'Data santri tidak ditemukan.';
  end if;

  if not exists (
    select 1
    from public.pakaian p
    where p.santri_id = p_santri_id
      and p.status = 'aktif'
  ) then
    raise exception using errcode = '22023', message = 'Santri harus memiliki minimal 1 pakaian aktif sebelum diajukan verifikasi.';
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

  update public.santri
  set status_pendataan = 'menunggu_verifikasi',
      updated_at = now()
  where id = p_santri_id
  returning * into v_santri;

  return to_jsonb(v_santri);
end;
$$;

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

revoke all on function public.submit_santri_verification(uuid) from public, anon;
grant execute on function public.submit_santri_verification(uuid) to authenticated;

revoke all on function public.verify_santri(uuid, text, text) from public, anon;
grant execute on function public.verify_santri(uuid, text, text) to authenticated;
