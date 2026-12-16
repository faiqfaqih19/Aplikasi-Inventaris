-- Batas laju wali kini per sesi login (satu baris per sesi), jadi tabel akan menampung banyak baris kecil.
-- Baris yang jendelanya sudah lewat lebih dari satu jam tidak berguna lagi (jendela hanya 60 detik): dihapus secara
-- acak pada ~1% panggilan agar tabel tidak tumbuh tanpa batas dan tanpa biaya pada tiap permintaan.
create or replace function public.wali_take_rate_slot(p_key text, p_limit integer, p_window_seconds integer)
returns boolean language plpgsql security definer
set search_path = ''
as $$
declare v_ok boolean;
begin
  if random() < 0.01 then
    delete from public.wali_rate_limits where window_start < now() - interval '1 hour';
  end if;
  insert into public.wali_rate_limits as r(key, hits, window_start) values (p_key, 1, now())
  on conflict (key) do update set
    hits = case when r.window_start <= now() - make_interval(secs => p_window_seconds) then 1 else r.hits + 1 end,
    window_start = case when r.window_start <= now() - make_interval(secs => p_window_seconds) then now() else r.window_start end
  returning r.hits <= p_limit into v_ok;
  return v_ok;
end;
$$;
