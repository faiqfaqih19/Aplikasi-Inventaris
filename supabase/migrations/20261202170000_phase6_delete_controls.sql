-- Phase 6: delete permissions and RLS policies for kamar, santri, kategori_pakaian, and photo/student cleanup.

grant delete on public.kamar, public.santri, public.kategori_pakaian to authenticated;

create policy kamar_delete_admin on public.kamar
for delete to authenticated
using ((select private.session_is_valid()) and (select private.is_admin()));

create policy santri_delete_admin on public.santri
for delete to authenticated
using ((select private.session_is_valid()) and (select private.is_admin()));

create policy categories_delete_admin on public.kategori_pakaian
for delete to authenticated
using ((select private.session_is_valid()) and (select private.is_admin()));

grant delete on public.sync_jobs, public.foto_pakaian, public.pakaian, public.verifikasi, public.santri to service_role;
