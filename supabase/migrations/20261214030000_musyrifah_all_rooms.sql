-- Satu akun per peran: musyrifah mengakses SEMUA kamar. Koordinator dan admin sudah lewat
-- private.is_admin_or_coordinator()/is_admin() sehingga tidak berubah.
-- Semua kebijakan RLS, foto, pencocokan foto, dan kunci per-santri memakai has_room(), jadi cukup
-- fungsi ini yang diganti. Tabel penugasan_kamar dibiarkan (tidak dihapus, tidak lagi menentukan akses).
create or replace function private.has_room(p_kamar_id uuid)
returns boolean language sql stable security definer
set search_path = ''
as $$
  select private.current_role() = 'musyrifah'::public.inventory_role
     and exists(select 1 from public.kamar k where k.id = p_kamar_id);
$$;
