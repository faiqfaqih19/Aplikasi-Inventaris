-- Panel "Perlu tindakan": admin perlu tahu santri mana yang belum punya QR wali.
-- Tabel wali_qr_credentials sengaja tertutup untuk semua peran (hash token). Fungsi ini hanya
-- mengembalikan daftar santri_id (tanpa token_hash) dan hanya dapat dipanggil lewat service role di Worker,
-- setelah Worker memastikan peran admin.
create or replace function public.santri_dengan_qr_wali()
returns uuid[] language sql stable security definer
set search_path = ''
as $$
  select coalesce(array_agg(c.santri_id), '{}'::uuid[]) from public.wali_qr_credentials c;
$$;

revoke all on function public.santri_dengan_qr_wali() from public, anon, authenticated;
grant execute on function public.santri_dengan_qr_wali() to service_role;
