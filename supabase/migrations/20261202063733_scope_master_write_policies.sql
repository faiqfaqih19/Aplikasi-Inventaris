-- Separate permitted writes from their SELECT policies.
drop policy kamar_write_admin on public.kamar;
create policy kamar_insert_admin on public.kamar for insert to authenticated
  with check ((select private.is_admin()));
create policy kamar_update_admin on public.kamar for update to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

drop policy categories_write_admin on public.kategori_pakaian;
create policy categories_insert_admin on public.kategori_pakaian for insert to authenticated
  with check ((select private.is_admin()));
create policy categories_update_admin on public.kategori_pakaian for update to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));
