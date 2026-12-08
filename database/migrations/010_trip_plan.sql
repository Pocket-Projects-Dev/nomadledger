-- NomadLedger · 010 · Trip plan: itinerary, stays, packing list, documents
-- Run in Supabase → SQL Editor BEFORE uploading the app version that needs it.
-- Safe to run more than once. Needs 001–009.
--
-- Nothing here touches money: expenses, payments and the ledger are unchanged, and the money
-- sync function (nl_apply_op) is not modified. Plan changes have their own functions:
--   nl_apply_plan_op  the trip owner's app, same rules as every other sync
--   nl_guest_plan     friends on their personal page ticking things off or adding items;
--                     only the server (secret key) can call it, after checking the share link

create table if not exists public.plan_items (
  id            uuid primary key,
  trip_id       uuid not null references public.trips(id) on delete cascade,
  kind          text not null check (kind in ('base','place','stay','pack','doc','idea','note')),
  parent_id     uuid references public.plan_items(id),
  area          text check (area is null or char_length(area) <= 60),
  title         text not null check (char_length(title) between 1 and 120),
  note          text check (note is null or char_length(note) <= 2000),
  url           text check (url is null or (char_length(url) <= 1000 and url ~ '^https?://')),
  starts_on     date,
  ends_on       date,
  scope         text check (scope is null or scope in ('each','shared','some')),
  assignee_ids  jsonb not null default '[]'::jsonb check (jsonb_typeof(assignee_ids) = 'array'),
  position      integer not null default 0,
  added_by      uuid references public.members(id),
  version       integer not null default 1,
  deleted       boolean not null default false,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  server_seq    bigint not null default nextval('public.nl_sync_seq'),
  check (ends_on is null or starts_on is null or ends_on >= starts_on)
);
create index if not exists plan_items_trip on public.plan_items (trip_id);
create index if not exists plan_items_seq on public.plan_items (server_seq);

-- One row per item per person: "Kaarthik packed his towel", "we've seen Lotus Tower".
create table if not exists public.plan_checks (
  id          uuid primary key,
  trip_id     uuid not null references public.trips(id) on delete cascade,
  item_id     uuid not null references public.plan_items(id),
  member_id   uuid not null references public.members(id),
  checked     boolean not null default true,
  version     integer not null default 1,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  server_seq  bigint not null default nextval('public.nl_sync_seq'),
  unique (item_id, member_id)
);
create index if not exists plan_checks_trip on public.plan_checks (trip_id);
create index if not exists plan_checks_seq on public.plan_checks (server_seq);

drop trigger if exists plan_items_touch on public.plan_items;
create trigger plan_items_touch before update on public.plan_items for each row execute function public.nl_touch();
drop trigger if exists plan_checks_touch on public.plan_checks;
create trigger plan_checks_touch before update on public.plan_checks for each row execute function public.nl_touch();

alter table public.plan_items enable row level security;
alter table public.plan_checks enable row level security;
drop policy if exists plan_items_select on public.plan_items;
create policy plan_items_select on public.plan_items for select to authenticated using (public.nl_owns_trip(trip_id));
drop policy if exists plan_items_insert on public.plan_items;
create policy plan_items_insert on public.plan_items for insert to authenticated with check (public.nl_owns_trip(trip_id));
drop policy if exists plan_items_update on public.plan_items;
create policy plan_items_update on public.plan_items for update to authenticated using (public.nl_owns_trip(trip_id)) with check (public.nl_owns_trip(trip_id));
drop policy if exists plan_checks_select on public.plan_checks;
create policy plan_checks_select on public.plan_checks for select to authenticated using (public.nl_owns_trip(trip_id));
drop policy if exists plan_checks_insert on public.plan_checks;
create policy plan_checks_insert on public.plan_checks for insert to authenticated with check (public.nl_owns_trip(trip_id));
drop policy if exists plan_checks_update on public.plan_checks;
create policy plan_checks_update on public.plan_checks for update to authenticated using (public.nl_owns_trip(trip_id)) with check (public.nl_owns_trip(trip_id));
revoke all on public.plan_items, public.plan_checks from anon;
grant select, insert, update on public.plan_items, public.plan_checks to authenticated;

do $$ begin
  begin alter publication supabase_realtime add table public.plan_items; exception when others then null; end;
  begin alter publication supabase_realtime add table public.plan_checks; exception when others then null; end;
end $$;

---------------------------------------------------------------- the owner's app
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
      insert into plan_items as p (id, trip_id, kind, parent_id, area, title, note, url, starts_on, ends_on, scope, assignee_ids, position, version, deleted)
      values (v_id, v_trip, d->>'kind', nullif(d->>'parentId', '')::uuid, nullif(d->>'area', ''), d->>'title', nullif(d->>'note', ''),
              nullif(d->>'url', ''), nullif(d->>'startsOn', '')::date, nullif(d->>'endsOn', '')::date, nullif(d->>'scope', ''),
              coalesce(d->'assigneeIds', '[]'::jsonb), coalesce((d->>'position')::integer, 0), v_new, v_deleted)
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
        position = coalesce((d->>'position')::integer, p.position), version = v_new, deleted = v_deleted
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

---------------------------------------------------------------- friends, through the server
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
    insert into plan_items as p (id, trip_id, kind, parent_id, area, title, scope, position, added_by)
    values (gen_random_uuid(), v_trip, v_kind, v_parent, nullif(btrim(coalesce(p_action->>'area', '')), ''), v_title,
            case when v_kind = 'pack' then 'each' end,
            coalesce((select max(position) + 1 from plan_items where trip_id = v_trip), 0), v_member)
    returning to_jsonb(p) into v_row;

  else
    return jsonb_build_object('status', 'rejected', 'error', 'Unknown action');
  end if;

  return jsonb_build_object('status', 'applied', 'row', v_row);
end $$;

revoke all on function public.nl_guest_plan(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.nl_guest_plan(uuid, jsonb) to service_role;

create or replace function public.nl_schema_version() returns integer
language sql immutable set search_path = public as $$ select 10 $$;
revoke all on function public.nl_schema_version() from public, anon;
grant execute on function public.nl_schema_version() to authenticated;
