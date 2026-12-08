-- NomadLedger · 011 · Plan: real files on documents, map pins on stays and places
-- Run in Supabase → SQL Editor BEFORE uploading the app version that needs it.
-- Safe to run more than once. Needs 001–010.
--
-- Nothing here touches money: expenses, payments, the ledger and nl_apply_op are unchanged.
-- Also: friends' adds can be resent safely (queued with no signal), and a change stamp for live refresh.
--
-- Files live in a PRIVATE storage bucket, "trip-files", under <trip id>/<item id>/<file name>.
--   * Only the trip owner can upload, read or delete them with their own sign-in.
--   * Friends never get a storage link. The app's server reads the file with the secret key and
--     hands it over only after checking the share link and, for documents marked
--     "only these people", that person's own link.

---------------------------------------------------------------- columns
alter table public.plan_items add column if not exists lat       double precision;
alter table public.plan_items add column if not exists lng       double precision;
alter table public.plan_items add column if not exists file_path text;
alter table public.plan_items add column if not exists file_name text;
alter table public.plan_items add column if not exists file_type text;
alter table public.plan_items add column if not exists file_size integer;

do $$ begin
  alter table public.plan_items add constraint plan_items_pin_ok check (
    (lat is null and lng is null) or (lat between -90 and 90 and lng between -180 and 180));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.plan_items add constraint plan_items_file_ok check (
    file_path is null or (
      file_path like trip_id::text || '/' || id::text || '/%'
      and char_length(file_path) <= 300
      and char_length(coalesce(file_name, '')) between 1 and 200
      and file_type in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic')
      and file_size between 1 and 4194304));
exception when duplicate_object then null; end $$;

---------------------------------------------------------------- the owner's sync, now with pins and files
create or replace function public.nl_apply_plan_op(p_op jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_op_id   uuid    := (p_op->>'opId')::uuid;
  v_entity  text    := p_op->>'entity';
  v_id      uuid    := (p_op->>'entityId')::uuid;
  v_base    integer := coalesce((p_op->>'baseVersion')::integer, 0);
  v_deleted boolean := coalesce((p_op->>'deleted')::boolean, false);
  d         jsonb   := p_op->'data';
  v_trip    uuid    := (d->>'tripId')::uuid;
  v_owner   uuid;
  v_cur     integer;
  v_new     integer;
  v_row     jsonb;
  v_prev    jsonb;
  v_result  jsonb;
begin
  if auth.uid() is null then
    raise exception 'Not signed in' using errcode = '28000';
  end if;
  -- Same per-owner lock as nl_apply_op, so sync numbers stay in commit order.
  v_owner := coalesce((select owner_id from trips where id = v_trip), auth.uid());
  perform pg_advisory_xact_lock(1853, hashtext(v_owner::text));

  select result into v_prev from sync_ops where op_id = v_op_id;
  if found then
    return v_prev || jsonb_build_object('status', 'duplicate');
  end if;
  if not nl_owns_trip(v_trip) then
    return jsonb_build_object('status', 'rejected', 'error', 'Trip not found');
  end if;

  if v_entity = 'planitem' then
    select version into v_cur from plan_items where id = v_id for update;
    if not found then
      v_new := 1;
      insert into plan_items as p (id, trip_id, kind, parent_id, area, title, note, url, starts_on, ends_on, scope, assignee_ids, position,
                                   lat, lng, file_path, file_name, file_type, file_size, version, deleted)
      values (v_id, v_trip, d->>'kind', nullif(d->>'parentId', '')::uuid, nullif(d->>'area', ''), d->>'title', nullif(d->>'note', ''),
              nullif(d->>'url', ''), nullif(d->>'startsOn', '')::date, nullif(d->>'endsOn', '')::date, nullif(d->>'scope', ''),
              coalesce(d->'assigneeIds', '[]'::jsonb), coalesce((d->>'position')::integer, 0),
              nullif(d->>'lat', '')::double precision, nullif(d->>'lng', '')::double precision,
              nullif(d->>'filePath', ''), nullif(d->>'fileName', ''), nullif(d->>'fileType', ''), nullif(d->>'fileSize', '')::integer,
              v_new, v_deleted)
      returning to_jsonb(p) into v_row;
    else
      if v_cur <> v_base then
        select to_jsonb(p) into v_row from plan_items p where id = v_id;
        return jsonb_build_object('status', 'conflict', 'version', v_cur, 'row', v_row);
      end if;
      v_new := v_cur + 1;
      update plan_items as p set
        kind = d->>'kind', parent_id = nullif(d->>'parentId', '')::uuid, area = nullif(d->>'area', ''), title = d->>'title',
        note = nullif(d->>'note', ''), url = nullif(d->>'url', ''), starts_on = nullif(d->>'startsOn', '')::date,
        ends_on = nullif(d->>'endsOn', '')::date, scope = nullif(d->>'scope', ''), assignee_ids = coalesce(d->'assigneeIds', '[]'::jsonb),
        position = coalesce((d->>'position')::integer, p.position),
        -- An app from before 011 doesn't send pins or files: keep what's there rather than wiping it.
        lat       = case when d ? 'lat'      then nullif(d->>'lat', '')::double precision else p.lat end,
        lng       = case when d ? 'lng'      then nullif(d->>'lng', '')::double precision else p.lng end,
        file_path = case when d ? 'filePath' then nullif(d->>'filePath', '') else p.file_path end,
        file_name = case when d ? 'filePath' then nullif(d->>'fileName', '') else p.file_name end,
        file_type = case when d ? 'filePath' then nullif(d->>'fileType', '') else p.file_type end,
        file_size = case when d ? 'filePath' then nullif(d->>'fileSize', '')::integer else p.file_size end,
        version = v_new, deleted = v_deleted
      where p.id = v_id
      returning to_jsonb(p) into v_row;
    end if;

  elsif v_entity = 'plancheck' then
    -- Ticks are last-write-wins: two people ticking never conflict.
    insert into plan_checks as c (id, trip_id, item_id, member_id, checked)
    values (v_id, v_trip, (d->>'itemId')::uuid, (d->>'memberId')::uuid, coalesce((d->>'checked')::boolean, true))
    on conflict (item_id, member_id) do update set checked = excluded.checked, version = c.version + 1
    returning to_jsonb(c), c.version into v_row, v_new;

  else
    return jsonb_build_object('status', 'rejected', 'error', 'Unknown entity');
  end if;

  if (v_row->>'trip_id')::uuid <> v_trip then
    raise exception 'Plan change refers to another trip' using errcode = '23514';
  end if;

  v_result := jsonb_build_object('status', 'applied', 'version', v_new, 'row', v_row);
  insert into sync_ops (op_id, entity, entity_id, result) values (v_op_id, v_entity, v_id, v_result);
  return v_result;
end $$;

revoke all on function public.nl_apply_plan_op(jsonb) from public, anon;
grant execute on function public.nl_apply_plan_op(jsonb) to authenticated;

---------------------------------------------------------------- private file storage
-- Does this storage path ("<trip id>/...") belong to a trip the signed-in person owns?
create or replace function public.nl_owns_trip_path(p_name text) returns boolean
language sql stable set search_path = public as $$
  select case when split_part(p_name, '/', 1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              then public.nl_owns_trip(split_part(p_name, '/', 1)::uuid) else false end
$$;
revoke all on function public.nl_owns_trip_path(text) from public, anon;
grant execute on function public.nl_owns_trip_path(text) to authenticated;

do $$
begin
  if to_regclass('storage.buckets') is null or to_regclass('storage.objects') is null then
    raise notice 'No storage schema here: skipping the trip-files bucket.';
    return;
  end if;
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('trip-files', 'trip-files', false, 4194304,
          array['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic'])
  on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
                                 allowed_mime_types = excluded.allowed_mime_types;

  execute 'drop policy if exists nl_trip_files_select on storage.objects';
  execute 'create policy nl_trip_files_select on storage.objects for select to authenticated
           using (bucket_id = ''trip-files'' and public.nl_owns_trip_path(name))';
  execute 'drop policy if exists nl_trip_files_insert on storage.objects';
  execute 'create policy nl_trip_files_insert on storage.objects for insert to authenticated
           with check (bucket_id = ''trip-files'' and public.nl_owns_trip_path(name))';
  execute 'drop policy if exists nl_trip_files_update on storage.objects';
  execute 'create policy nl_trip_files_update on storage.objects for update to authenticated
           using (bucket_id = ''trip-files'' and public.nl_owns_trip_path(name))
           with check (bucket_id = ''trip-files'' and public.nl_owns_trip_path(name))';
  execute 'drop policy if exists nl_trip_files_delete on storage.objects';
  execute 'create policy nl_trip_files_delete on storage.objects for delete to authenticated
           using (bucket_id = ''trip-files'' and public.nl_owns_trip_path(name))';
end $$;

---------------------------------------------------------------- friends, through the server
-- Same as 010, plus: an add can carry its own id, so a phone that queued it offline can resend safely.
create or replace function public.nl_guest_plan(p_token uuid, p_action jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_trip    uuid;
  v_owner   uuid;
  v_member  uuid := nullif(p_action->>'memberId', '')::uuid;
  v_item    uuid;
  v_parent  uuid;
  v_kind    text;
  v_title   text;
  v_row     jsonb;
  v_new_id  uuid := nullif(p_action->>'id', '')::uuid;
  v_lat     double precision;
  v_lng     double precision;
begin
  select id, owner_id into v_trip, v_owner from trips where share_token = p_token and not deleted;
  if v_trip is null then
    return jsonb_build_object('status', 'rejected', 'error', 'This link isn''t active any more.');
  end if;
  perform pg_advisory_xact_lock(1853, hashtext(v_owner::text));

  if v_member is null or not exists (select 1 from members where id = v_member and trip_id = v_trip and not deleted) then
    return jsonb_build_object('status', 'rejected', 'error', 'Pick who you are first.');
  end if;

  if p_action->>'action' = 'check' then
    v_item := (p_action->>'itemId')::uuid;
    if not exists (select 1 from plan_items where id = v_item and trip_id = v_trip and not deleted) then
      return jsonb_build_object('status', 'rejected', 'error', 'That item was removed.');
    end if;
    -- Unticking a group item ("we've done Lotus Tower") clears it for everyone; packing ticks stay personal.
    if coalesce((p_action->>'checked')::boolean, true) = false and (select kind from plan_items where id = v_item) <> 'pack' then
      update plan_checks set checked = false, version = version + 1 where item_id = v_item and checked;
    end if;
    insert into plan_checks as c (id, trip_id, item_id, member_id, checked)
    values ((p_action->>'checkId')::uuid, v_trip, v_item, v_member, coalesce((p_action->>'checked')::boolean, true))
    on conflict (item_id, member_id) do update set checked = excluded.checked, version = c.version + 1
    returning to_jsonb(c) into v_row;

  elsif p_action->>'action' = 'add' then
    -- A friend's phone may send the same add twice (it queues them with no signal): the id makes it safe.
    if v_new_id is not null then
      select to_jsonb(p) into v_row from plan_items p where id = v_new_id;
      if found then
        if (v_row->>'trip_id')::uuid = v_trip and (v_row->>'added_by')::uuid = v_member then
          return jsonb_build_object('status', 'applied', 'row', v_row, 'duplicate', true);
        end if;
        return jsonb_build_object('status', 'rejected', 'error', 'That couldn''t be added.');
      end if;
    end if;
    v_kind := p_action->>'kind';
    v_title := btrim(coalesce(p_action->>'title', ''));
    if v_kind not in ('pack', 'place', 'idea') then
      return jsonb_build_object('status', 'rejected', 'error', 'You can add places, ideas and things to pack.');
    end if;
    if char_length(v_title) not between 1 and 120 then
      return jsonb_build_object('status', 'rejected', 'error', 'Give it a short name (up to 120 characters).');
    end if;
    v_parent := nullif(p_action->>'parentId', '')::uuid;
    if v_parent is not null and not exists (select 1 from plan_items where id = v_parent and trip_id = v_trip and kind = 'base' and not deleted) then
      return jsonb_build_object('status', 'rejected', 'error', 'That part of the trip was removed.');
    end if;
    if (select count(*) from plan_items where trip_id = v_trip and added_by is not null and created_at > now() - interval '1 hour') >= 40 then
      return jsonb_build_object('status', 'rejected', 'error', 'Lots added in the last hour. Try again later.');
    end if;
    -- A place found with search can come with its map pin.
    if v_kind in ('place', 'idea') and p_action ? 'lat' and p_action ? 'lng' then
      v_lat := nullif(p_action->>'lat', '')::double precision;
      v_lng := nullif(p_action->>'lng', '')::double precision;
    end if;
    insert into plan_items as p (id, trip_id, kind, parent_id, area, title, scope, position, added_by, lat, lng)
    values (coalesce(v_new_id, gen_random_uuid()), v_trip, v_kind, v_parent, nullif(btrim(coalesce(p_action->>'area', '')), ''), v_title,
            case when v_kind = 'pack' then 'each' end,
            coalesce((select max(position) + 1 from plan_items where trip_id = v_trip), 0), v_member,
            case when v_lng is not null then v_lat end, case when v_lat is not null then v_lng end)
    returning to_jsonb(p) into v_row;

  else
    return jsonb_build_object('status', 'rejected', 'error', 'Unknown action');
  end if;

  return jsonb_build_object('status', 'applied', 'row', v_row);
end $$;

revoke all on function public.nl_guest_plan(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.nl_guest_plan(uuid, jsonb) to service_role;

-- Live refresh for friends' pages: one number that goes up whenever anything in the trip changes.
create or replace function public.nl_trip_stamp(p_token uuid)
returns bigint
language sql stable security definer set search_path = public as $$
  with t as (select id from trips where share_token = p_token and not deleted)
  select greatest(
    (select coalesce(max(server_seq), 0) from trips where id in (select id from t)),
    (select coalesce(max(server_seq), 0) from members where trip_id in (select id from t)),
    (select coalesce(max(server_seq), 0) from expenses where trip_id in (select id from t)),
    (select coalesce(max(server_seq), 0) from settlements where trip_id in (select id from t)),
    (select coalesce(max(server_seq), 0) from payment_claims where trip_id in (select id from t)),
    (select coalesce(max(server_seq), 0) from wallets where trip_id in (select id from t)),
    (select coalesce(max(server_seq), 0) from topups where trip_id in (select id from t)),
    (select coalesce(max(server_seq), 0) from plan_items where trip_id in (select id from t)),
    (select coalesce(max(server_seq), 0) from plan_checks where trip_id in (select id from t)))
$$;
revoke all on function public.nl_trip_stamp(uuid) from public, anon, authenticated;
grant execute on function public.nl_trip_stamp(uuid) to service_role;

---------------------------------------------------------------- version
create or replace function public.nl_schema_version() returns integer
language sql immutable set search_path = public as $$ select 11 $$;
revoke all on function public.nl_schema_version() from public, anon;
grant execute on function public.nl_schema_version() to authenticated;
