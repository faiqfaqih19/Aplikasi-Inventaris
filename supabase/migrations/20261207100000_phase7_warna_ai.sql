-- Phase 7: hasil analisis warna AI. Ditulis hanya oleh service_role (queue worker), tidak ada grant insert/update untuk user.
alter table public.pakaian
  add column warna_ai text,
  add column warna_ai_status text check (warna_ai_status in ('done', 'unrecognized', 'failed'));

-- service_role hanya menulis hasil AI; user tidak mendapat grant kolom ini.
grant update(warna_ai, warna_ai_status) on public.pakaian to service_role;
