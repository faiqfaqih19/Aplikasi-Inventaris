-- Kunci sesi wali: satu sesi login (claim JWT session_id) hanya boleh memindai satu santri.
-- session_id tetap sama saat token di-refresh, berubah hanya saat login baru. Login ulang = sesi baru = boleh santri lain.
-- Baris lama tidak dihapus otomatis: menghapus baris sesi yang masih hidup (refresh token panjang) membuka kunci lagi.
create table public.wali_session_santri (
  session_id uuid primary key,
  wali_id uuid not null,
  santri_id uuid not null references public.santri(id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.wali_session_santri enable row level security;
revoke all on public.wali_session_santri from public, anon, authenticated;
grant select, insert, delete on public.wali_session_santri to service_role;

-- Mengikat sesi ke santri hasil pindai. Hanya dipanggil Worker setelah wali_scan berhasil.
-- Bila sesi sudah terikat ke santri lain: grant dihapus dan {"locked": true} dikembalikan (Worker memetakannya ke 403).
-- Tidak memakai raise di sini: raise akan membatalkan penghapusan grant di transaksi yang sama.
-- Dua pindai paralel: ON CONFLICT menunggu transaksi lawan selesai, jadi hanya satu santri yang menjadi pemilik sesi.
create or replace function public.wali_bind_session(p_wali_id uuid, p_session_id uuid, p_grant_hash text)
returns jsonb language plpgsql security definer
set search_path = ''
as $$
declare v_santri_id uuid; v_bound uuid;
begin
  if not exists (select 1 from public.profiles p where p.user_id = p_wali_id and p.aktif and p.role = 'wali') then
    raise exception using errcode='42501', message='Akun wali tidak aktif.';
  end if;
  select g.santri_id into v_santri_id from public.wali_grants g
   where g.token_hash = p_grant_hash and g.expires_at > now();
  if not found then
    raise exception using errcode='28000', message='Pindai ulang QR santri untuk melanjutkan.';
  end if;
  insert into public.wali_session_santri(session_id, wali_id, santri_id)
  values (p_session_id, p_wali_id, v_santri_id)
  on conflict (session_id) do nothing;
  select s.santri_id into v_bound from public.wali_session_santri s where s.session_id = p_session_id;
  if v_bound is distinct from v_santri_id then
    delete from public.wali_grants where token_hash = p_grant_hash;
    return jsonb_build_object('locked', true);
  end if;
  return jsonb_build_object('locked', false);
end;
$$;

revoke all on function public.wali_bind_session(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.wali_bind_session(uuid, uuid, text) to service_role;
