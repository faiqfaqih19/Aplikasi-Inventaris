-- Koordinator hanya melihat progres agregat per kamar (lewat RPC). Baca/tulis baris sensitif
-- (santri, pakaian, foto, verifikasi, kamar, penugasan) dicabut dari koordinator.
-- Admin tetap penuh; musyrifah tetap terbatas pada kamarnya.

-- 1. Baca baris: koordinator dikeluarkan dari policy sensitif.
drop policy kamar_read_scope on public.kamar;
create policy kamar_read_scope on public.kamar for select to authenticated
  using ((select private.is_admin()) or private.has_room(id));

drop policy santri_read_scope on public.santri;
create policy santri_read_scope on public.santri for select to authenticated
  using ((select private.is_admin()) or private.has_room(kamar_id));

drop policy pakaian_read_scope on public.pakaian;
create policy pakaian_read_scope on public.pakaian for select to authenticated using (
  (select private.is_admin()) or exists(select 1 from public.santri s where s.id=santri_id and private.has_room(s.kamar_id))
);

drop policy foto_read_scope on public.foto_pakaian;
create policy foto_read_scope on public.foto_pakaian for select to authenticated using (
  (select private.is_admin()) or exists(select 1 from public.pakaian p join public.santri s on s.id=p.santri_id where p.id=pakaian_id and private.has_room(s.kamar_id))
);

drop policy verifikasi_read_scope on public.verifikasi;
create policy verifikasi_read_scope on public.verifikasi for select to authenticated using (
  (select private.is_admin()) or exists(select 1 from public.santri s where s.id=santri_id and private.has_room(s.kamar_id))
);

-- 2. Verifikasi adalah wewenang admin. Koordinator tidak boleh insert langsung atau memanggil verify_santri.
drop policy verifikasi_insert_reviewer on public.verifikasi;
create policy verifikasi_insert_reviewer on public.verifikasi for insert to authenticated
with check (
  (select private.is_admin())
  and (verifier_id is null or verifier_id = (select auth.uid()))
);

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
  if private.is_admin() is distinct from true then
    raise exception using errcode = '42501', message = 'Hanya admin yang dapat memverifikasi santri.';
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

-- 3. RPC agregat progres kamar. Hanya admin/koordinator; hanya hitungan, tanpa id santri.
create function public.dashboard_progress()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if private.current_role() is distinct from 'admin'::public.inventory_role
     and private.current_role() is distinct from 'koordinator'::public.inventory_role then
    raise exception using errcode = '42501', message = 'Progres kamar hanya tersedia untuk admin atau koordinator.';
  end if;

  return (
    with santri_stat as (
      select s.id, s.kamar_id, s.status_pendataan,
        exists (
          select 1 from public.pakaian p
          where p.santri_id = s.id and p.status = 'aktif'
        ) as terdata,
        exists (
          select 1 from public.pakaian p
          join public.foto_pakaian f on f.pakaian_id = p.id
          where p.santri_id = s.id and p.status = 'aktif' and f.status_upload = 'ready'
        ) as difoto
      from public.santri s
    ),
    room_stat as (
      select k.id, k.kode, k.nama,
        count(ss.id) as total_santri,
        count(ss.id) filter (where ss.terdata) as santri_terdata,
        count(ss.id) filter (where ss.difoto) as santri_difoto,
        count(ss.id) filter (where ss.status_pendataan = 'terverifikasi') as terverifikasi,
        count(ss.id) filter (where ss.status_pendataan = 'menunggu_verifikasi') as menunggu_verifikasi,
        count(ss.id) filter (where ss.status_pendataan = 'perlu_perbaikan') as perlu_perbaikan,
        count(ss.id) filter (where ss.status_pendataan = 'diproses') as diproses,
        count(ss.id) filter (where ss.status_pendataan = 'belum_dimulai') as belum_dimulai
      from public.kamar k
      left join santri_stat ss on ss.kamar_id = k.id
      group by k.id, k.kode, k.nama
    )
    select jsonb_build_object(
      'totals', jsonb_build_object(
        'santri', (select count(*) from santri_stat),
        'belum_dimulai', (select count(*) from santri_stat where status_pendataan = 'belum_dimulai'),
        'diproses', (select count(*) from santri_stat where status_pendataan = 'diproses'),
        'menunggu_verifikasi', (select count(*) from santri_stat where status_pendataan = 'menunggu_verifikasi'),
        'perlu_perbaikan', (select count(*) from santri_stat where status_pendataan = 'perlu_perbaikan'),
        'terverifikasi', (select count(*) from santri_stat where status_pendataan = 'terverifikasi'),
        'pakaian_aktif', (select count(*) from public.pakaian where status = 'aktif'),
        'foto_siap', (select count(*) from public.foto_pakaian where status_upload = 'ready')
      ),
      'rooms', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', rs.id, 'kode', rs.kode, 'nama', rs.nama,
          'total_santri', rs.total_santri,
          'santri_terdata', rs.santri_terdata,
          'santri_difoto', rs.santri_difoto,
          'terverifikasi', rs.terverifikasi,
          'menunggu_verifikasi', rs.menunggu_verifikasi,
          'perlu_perbaikan', rs.perlu_perbaikan,
          'diproses', rs.diproses,
          'belum_dimulai', rs.belum_dimulai
        ) order by rs.kode, rs.id)
        from room_stat rs
      ), '[]'::jsonb)
    )
  );
end;
$$;

revoke all on function public.verify_santri(uuid, text, text) from public, anon;
grant execute on function public.verify_santri(uuid, text, text) to authenticated;

revoke all on function public.dashboard_progress() from public, anon;
grant execute on function public.dashboard_progress() to authenticated;
