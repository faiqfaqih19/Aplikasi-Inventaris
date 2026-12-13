-- Keep retry receipts independent of clothing edits/deletes. Retain no extra plaintext payload.
create table private.wali_input_receipts (
  request_id uuid primary key,
  santri_id uuid not null references public.santri(id) on delete cascade,
  pakaian_id uuid not null,
  fingerprint bytea not null
);
create index wali_input_receipts_santri_idx on private.wali_input_receipts(santri_id);
revoke all on private.wali_input_receipts from public, anon, authenticated, service_role;

create function private.wali_submit_items(p_wali_id uuid, p_grant_hash text, p_kategori_id uuid,
                                          p_items jsonb, p_single boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_santri_id uuid;
  v_size integer;
  v_item jsonb;
  v_ids uuid[];
  v_fingerprint bytea;
  v_matches integer;
  v_equal boolean;
  v_id uuid;
  v_result jsonb;
  v_conflict constant text := 'Permintaan ini sudah dipakai untuk data lain.';
begin
  perform 1 from public.profiles p where p.user_id = p_wali_id and p.aktif and p.role = 'wali' for share;
  if not found then
    raise exception using errcode = '42501', message = 'Akun wali tidak aktif.';
  end if;

  -- Lock student first to share the quota trigger's lock and avoid reversing the grant's FK lock order.
  select g.santri_id into v_santri_id from public.wali_grants g where g.token_hash = p_grant_hash;
  perform 1 from public.santri s where s.id = v_santri_id for no key update;
  if found then
    perform 1 from public.wali_grants g
      where g.token_hash = p_grant_hash and g.santri_id = v_santri_id for share;
  end if;
  if not found or not exists (select 1 from public.wali_grants g
    where g.token_hash = p_grant_hash and g.expires_at > clock_timestamp()) then
    raise exception using errcode = '28000', message = 'Pindai ulang QR santri untuk melanjutkan.';
  end if;

  if jsonb_typeof(p_items) is distinct from 'array' then
    raise exception using errcode = '22023', message = 'Data pakaian tidak valid.';
  end if;
  v_size := jsonb_array_length(p_items);
  if v_size not between 1 and 30 then
    raise exception using errcode = '22023', message = 'Kirim 1 sampai 30 pakaian per permintaan.';
  end if;
  for v_item in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(v_item) <> 'object' then
      raise exception using errcode = '22023', message = 'Data pakaian tidak valid.';
    end if;
    if v_item - array['request_id', 'warna', 'motif', 'ciri_khusus'] <> '{}'::jsonb
       or coalesce(v_item->>'request_id', '') !~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
       or exists (select 1 from jsonb_each(v_item - 'request_id') as f(key, value)
                  where jsonb_typeof(f.value) not in ('null', 'string'))
       or length(v_item->>'warna') > 80 or length(v_item->>'motif') > 120 or length(v_item->>'ciri_khusus') > 240 then
      raise exception using errcode = '22023', message = 'Data pakaian tidak valid.';
    end if;
  end loop;

  -- Canonical form ignores item order and missing vs. null fields, but binds the entire submission.
  select array_agg(i.request_id order by i.request_id),
    sha256(convert_to(jsonb_build_array(p_single, p_wali_id, v_santri_id, p_kategori_id,
      jsonb_agg(to_jsonb(i) order by i.request_id))::text, 'UTF8'))
  into v_ids, v_fingerprint
  from jsonb_to_recordset(p_items) as i(request_id uuid, warna text, motif text, ciri_khusus text);
  if (select count(distinct id) from unnest(v_ids) as u(id)) <> v_size then
    raise exception using errcode = '22023', message = 'ID permintaan pakaian harus berbeda.';
  end if;

  select count(*), bool_and(r.fingerprint = v_fingerprint), min(r.pakaian_id::text)::uuid
    into v_matches, v_equal, v_id from private.wali_input_receipts r where r.request_id = any(v_ids);
  if v_matches > 0 then
    if v_matches <> v_size or not v_equal then
      raise exception using errcode = 'PT409', message = v_conflict;
    end if;
    return jsonb_build_object('id', v_id, 'kategori_id', p_kategori_id, 'count', v_size, 'replayed', true);
  end if;

  -- Pre-migration single requests have no receipt. Never treat them as part of a new batch.
  select count(*), bool_and(p.sumber = 'wali' and
    (p.santri_id, p.kategori_id, p.created_by, p.warna, p.motif, p.ciri_khusus) is not distinct from
    (v_santri_id, p_kategori_id, p_wali_id, i.warna, i.motif, i.ciri_khusus)), min(p.id::text)::uuid
  into v_matches, v_equal, v_id
  from jsonb_to_recordset(p_items) as i(request_id uuid, warna text, motif text, ciri_khusus text)
  join public.pakaian p on p.wali_request_id = i.request_id;
  if v_matches > 0 then
    if not p_single or not v_equal then
      raise exception using errcode = 'PT409', message = v_conflict;
    end if;
    insert into private.wali_input_receipts values (v_ids[1], v_santri_id, v_id, v_fingerprint);
    return jsonb_build_object('id', v_id, 'kategori_id', p_kategori_id, 'count', v_size, 'replayed', true);
  end if;

  perform 1 from public.kategori_pakaian k where k.id = p_kategori_id and k.aktif for share;
  if not found then
    raise exception using errcode = '22023', message = 'Kategori tidak tersedia.';
  end if;
  -- Global request IDs are claimed in the same order even across different students.
  insert into private.wali_input_receipts(request_id, santri_id, pakaian_id, fingerprint)
  select id, v_santri_id, gen_random_uuid(), v_fingerprint from unnest(v_ids) as u(id) order by id;

  -- The shared quota trigger checks the complete insert; any exception rolls back rows and receipts.
  insert into public.pakaian(id, santri_id, kategori_id, warna, motif, ciri_khusus, status, created_by, sumber, wali_request_id)
  select r.pakaian_id, v_santri_id, p_kategori_id, i.warna, i.motif, i.ciri_khusus, 'aktif', p_wali_id, 'wali', i.request_id
  from jsonb_to_recordset(p_items) as i(request_id uuid, warna text, motif text, ciri_khusus text)
  join private.wali_input_receipts r on r.request_id = i.request_id;
  select r.pakaian_id into v_id from private.wali_input_receipts r where r.request_id = v_ids[1];
  return jsonb_build_object('id', v_id, 'kategori_id', p_kategori_id, 'count', v_size, 'replayed', false);
end;
$$;

revoke all on function private.wali_submit_items(uuid, text, uuid, jsonb, boolean) from public, anon, authenticated, service_role;

create or replace function public.wali_submit_pakaian(p_wali_id uuid, p_grant_hash text, p_kategori_id uuid,
  p_request_id uuid, p_warna text, p_motif text, p_ciri text)
returns jsonb language sql security definer set search_path = '' as $$
  select private.wali_submit_items(p_wali_id, p_grant_hash, p_kategori_id,
    jsonb_build_array(jsonb_build_object('request_id', p_request_id, 'warna', p_warna,
      'motif', p_motif, 'ciri_khusus', p_ciri)), true) - 'count';
$$;

create function public.wali_submit_pakaian_batch(p_wali_id uuid, p_grant_hash text, p_kategori_id uuid, p_items jsonb)
returns jsonb language sql security definer set search_path = '' as $$
  select private.wali_submit_items(p_wali_id, p_grant_hash, p_kategori_id, p_items, false) - array['id', 'kategori_id'];
$$;

revoke all on function public.wali_submit_pakaian_batch(uuid, text, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.wali_submit_pakaian_batch(uuid, text, uuid, jsonb) to service_role;
