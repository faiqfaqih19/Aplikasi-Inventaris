-- Batas jumlah pakaian per kategori dari formulir pengecekan penamaan dan ceklist pakaian.
-- Kategori hanya yang ada di kedua formulir. Awalan 'Z ' dihapus. Seragam Sekolah tidak dibatasi.
alter table public.kategori_pakaian add column if not exists batas_jumlah integer check (batas_jumlah is null or batas_jumlah >= 0);

update public.kategori_pakaian set nama = regexp_replace(nama, '^Z\s+', '') where nama ~ '^Z\s+';

update public.kategori_pakaian set batas_jumlah = case nama
  when 'Gamis' then 5
  when 'Jilbab' then 6
  when 'Kaos' then 6
  when 'Set Sprei' then 2
  when 'Sajadah' then 1
  when 'Celana Dalam' then 10
  when 'BH/Miniset' then 7
  when 'Kaos Dalam' then 7
  when 'Pembalut Kain' then 12
  when 'Handuk Mandi' then 2
  when 'Celana Panjang' then 6
  when 'Ciput' then 5
  when 'Mukena' then 2
  when 'Kaos Kaki' then 5
  when 'Jaket/Outer' then 2
  when 'Baju dan Topi Renang' then 1
  else null
end;
