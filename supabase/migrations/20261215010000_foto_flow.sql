-- Alur foto musyrifah: catatan name tag per pakaian dan alasan wajib saat pakaian diarsipkan.
-- Kedua kolom ikut tercatat di audit_log lewat trigger audit_pakaian yang sudah ada.
alter table public.pakaian
  add column if not exists name_tag_terpasang boolean not null default false,
  add column if not exists alasan_arsip text;

-- NOT VALID: baris lama yang sudah diarsipkan tanpa alasan tetap sah; aturan berlaku untuk tulis berikutnya.
alter table public.pakaian
  add constraint pakaian_alasan_arsip_check
  check (
    status = 'aktif'
    or char_length(btrim(coalesce(alasan_arsip, ''))) between 3 and 200
  ) not valid;

grant insert(name_tag_terpasang),
      update(name_tag_terpasang, alasan_arsip)
  on public.pakaian to authenticated;
