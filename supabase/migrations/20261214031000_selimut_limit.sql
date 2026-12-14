-- Kuota per santri mengikuti aturan kategori yang sama untuk wali dan petugas.
insert into public.kategori_pakaian (nama, batas_jumlah, aktif)
values ('Selimut', 2, true)
on conflict (lower(btrim(nama))) do update
set batas_jumlah = excluded.batas_jumlah, aktif = excluded.aktif;
