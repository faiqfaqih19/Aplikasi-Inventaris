-- Phase 5: Google Drive folder tracking and unique sync job per photo.

alter table public.kamar add column if not exists drive_folder_id text;

drop index if exists public.sync_jobs_foto_id_idx;
create unique index if not exists sync_jobs_foto_id_uidx on public.sync_jobs(foto_id);

drop trigger if exists sync_jobs_updated_at on public.sync_jobs;
create trigger sync_jobs_updated_at
before update on public.sync_jobs
for each row execute function private.touch_updated_at();

grant insert, update on public.sync_jobs to service_role;
grant update(drive_folder_id) on public.kamar to service_role;
grant update(drive_folder_id) on public.santri to service_role;
grant update(drive_file_id, sync_status) on public.foto_pakaian to service_role;
