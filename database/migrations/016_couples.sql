-- NomadLedger · 016 · Couples (v17): a private space for each couple on a trip
-- Optional: v17 runs like v16.1 until this is run (the Couples card and "Us" tab stay hidden).
-- Safe to run more than once. Needs 001–015.
--
-- The trip's owner or an organiser pairs two people. Each couple gets a checklist (sections such as
-- "Day 1 · Saturday", items such as "Night dress 1", ticks) that ONLY those two can read or change:
-- the owner/organiser who paired them can't read it unless they're one of the two.
-- Everything is server-only (no access rules, no grants): the server reaches it with the secret key
-- after checking who's asking (signed-in account → their person; friend → date-of-birth sign-in).
-- Untouched: 001–015, sync, expenses, payments, the ledger.

create table if not exists public.trip_couples (
  id         uuid primary key default gen_random_uuid(),
  trip_id    uuid not null references public.trips(id) on delete cascade,
  created_at timestamptz not null default now()
);
create table if not exists public.couple_members (
  couple_id uuid not null references public.trip_couples(id) on delete cascade,
  trip_id   uuid not null references public.trips(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  primary key (trip_id, member_id)            -- one couple per person per trip
);
create index if not exists couple_members_couple on public.couple_members (couple_id);
create table if not exists public.couple_items (
  id         uuid primary key,
  couple_id  uuid not null references public.trip_couples(id) on delete cascade,
  section    text not null default '' check (char_length(section) <= 60),
  title      text not null check (char_length(title) between 1 and 140),
  done       boolean not null default false,
  position   integer not null default 0,
  updated_by uuid references public.members(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists couple_items_couple on public.couple_items (couple_id, position);

alter table public.trip_couples enable row level security;
alter table public.couple_members enable row level security;
alter table public.couple_items enable row level security;
revoke all on public.trip_couples, public.couple_members, public.couple_items from public, anon, authenticated;
grant all on public.trip_couples, public.couple_members, public.couple_items to service_role;

---------------------------------------------------------------- who is asking
-- A signed-in account's person on a trip: the owner's own person, or the organiser's (015).
create or replace function public.nl_account_member(p_user uuid, p_trip uuid) returns uuid
language sql stable security invoker set search_path = public as $$
  select coalesce(
    (select m.id from public.members m join public.trips t on t.id = m.trip_id
      where t.id = p_trip and t.owner_id = p_user and m.is_owner and not m.deleted limit 1),
    (select o.member_id from public.trip_organisers o where o.trip_id = p_trip and o.user_id = p_user));
$$;
revoke all on function public.nl_account_member(uuid, uuid) from public, anon, authenticated;
grant execute on function public.nl_account_member(uuid, uuid) to service_role;

-- A friend's trip from the share link (the server has already checked their date-of-birth sign-in).
create or replace function public.nl_trip_by_token(p_token uuid) returns uuid
language sql stable security invoker set search_path = public as $$
  select id from public.trips where share_token = p_token and not deleted;
$$;
revoke all on function public.nl_trip_by_token(uuid) from public, anon, authenticated;
grant execute on function public.nl_trip_by_token(uuid) to service_role;

---------------------------------------------------------------- pairing (owner or organiser)
create or replace function public.nl_couples_list(p_user uuid, p_trip uuid) returns jsonb
language sql stable security invoker set search_path = public as $$
  select case when not public.nl_can_manage(p_user, p_trip) then jsonb_build_object('status', 'not_yours')
  else jsonb_build_object('status', 'ok', 'couples', coalesce((
    select jsonb_agg(jsonb_build_object('id', c.id, 'members', (select jsonb_agg(cm.member_id order by cm.member_id) from public.couple_members cm where cm.couple_id = c.id)) order by c.created_at)
    from public.trip_couples c where c.trip_id = p_trip), '[]'::jsonb)) end
$$;
revoke all on function public.nl_couples_list(uuid, uuid) from public, anon, authenticated;
grant execute on function public.nl_couples_list(uuid, uuid) to service_role;

create or replace function public.nl_couple_pair(p_user uuid, p_trip uuid, p_a uuid, p_b uuid) returns jsonb
language plpgsql security invoker set search_path = public as $$
declare v_id uuid;
begin
  if not public.nl_can_manage(p_user, p_trip) then return jsonb_build_object('status', 'not_yours'); end if;
  if p_a is null or p_b is null or p_a = p_b then return jsonb_build_object('status', 'bad_input'); end if;
  if (select count(*) from public.members where trip_id = p_trip and id in (p_a, p_b) and not deleted) <> 2 then
    return jsonb_build_object('status', 'no_member');
  end if;
  if exists (select 1 from public.couple_members where trip_id = p_trip and member_id in (p_a, p_b)) then
    return jsonb_build_object('status', 'taken');
  end if;
  insert into public.trip_couples (trip_id) values (p_trip) returning id into v_id;
  insert into public.couple_members (couple_id, trip_id, member_id) values (v_id, p_trip, p_a), (v_id, p_trip, p_b);
  return public.nl_couples_list(p_user, p_trip);
end;
$$;
revoke all on function public.nl_couple_pair(uuid, uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.nl_couple_pair(uuid, uuid, uuid, uuid) to service_role;

-- Unpairing deletes the couple's space too (the app asks first).
create or replace function public.nl_couple_unpair(p_user uuid, p_trip uuid, p_couple uuid) returns jsonb
language plpgsql security invoker set search_path = public as $$
begin
  if not public.nl_can_manage(p_user, p_trip) then return jsonb_build_object('status', 'not_yours'); end if;
  delete from public.trip_couples where id = p_couple and trip_id = p_trip;
  return public.nl_couples_list(p_user, p_trip);
end;
$$;
revoke all on function public.nl_couple_unpair(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.nl_couple_unpair(uuid, uuid, uuid) to service_role;

---------------------------------------------------------------- the couple's own space
-- p_member has already been proved by the server (account → nl_account_member, friend → sign-in).
create or replace function public.nl_couple_space(p_trip uuid, p_member uuid) returns jsonb
language sql stable security invoker set search_path = public as $$
  with mine as (select cm.couple_id from public.couple_members cm join public.members m on m.id = cm.member_id
                where cm.trip_id = p_trip and cm.member_id = p_member and not m.deleted)
  select case when not exists (select 1 from mine) then jsonb_build_object('status', 'none')
  else jsonb_build_object('status', 'ok', 'coupleId', (select couple_id from mine),
    'partnerId', (select member_id from public.couple_members where couple_id = (select couple_id from mine) and member_id <> p_member limit 1),
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'section', i.section, 'title', i.title, 'done', i.done, 'position', i.position) order by i.position, i.created_at)
                       from public.couple_items i where i.couple_id = (select couple_id from mine)), '[]'::jsonb)) end
$$;
revoke all on function public.nl_couple_space(uuid, uuid) from public, anon, authenticated;
grant execute on function public.nl_couple_space(uuid, uuid) to service_role;

-- p_change: {op: "save", id, section, title, done, position} | {op: "delete", id} | {op: "add_many", items: [{id, section, title, position}]}
-- | {op: "clear_done"}. Only items of the caller's own couple are touched.
create or replace function public.nl_couple_change(p_trip uuid, p_member uuid, p_change jsonb) returns jsonb
language plpgsql security invoker set search_path = public as $$
declare v_couple uuid; v_op text := p_change->>'op'; v_item jsonb; v_n int := 0;
begin
  select cm.couple_id into v_couple from public.couple_members cm join public.members m on m.id = cm.member_id
   where cm.trip_id = p_trip and cm.member_id = p_member and not m.deleted;
  if v_couple is null then return jsonb_build_object('status', 'none'); end if;

  if v_op = 'save' then
    insert into public.couple_items (id, couple_id, section, title, done, position, updated_by)
    values ((p_change->>'id')::uuid, v_couple, left(coalesce(p_change->>'section', ''), 60), left(p_change->>'title', 140),
            coalesce((p_change->>'done')::boolean, false), coalesce((p_change->>'position')::int, 0), p_member)
    on conflict (id) do update set section = excluded.section, title = excluded.title, done = excluded.done,
      position = excluded.position, updated_by = p_member, updated_at = now()
      where couple_items.couple_id = v_couple;
  elsif v_op = 'delete' then
    delete from public.couple_items where id = (p_change->>'id')::uuid and couple_id = v_couple;
  elsif v_op = 'add_many' then
    if jsonb_array_length(coalesce(p_change->'items', '[]'::jsonb)) > 300 then return jsonb_build_object('status', 'too_many'); end if;
    for v_item in select * from jsonb_array_elements(coalesce(p_change->'items', '[]'::jsonb)) loop
      insert into public.couple_items (id, couple_id, section, title, position, updated_by)
      values ((v_item->>'id')::uuid, v_couple, left(coalesce(v_item->>'section', ''), 60), left(v_item->>'title', 140), coalesce((v_item->>'position')::int, 0), p_member)
      on conflict (id) do nothing;
      v_n := v_n + 1;
    end loop;
  elsif v_op = 'clear_done' then
    update public.couple_items set done = false, updated_by = p_member, updated_at = now() where couple_id = v_couple and done;
  else
    return jsonb_build_object('status', 'bad_input');
  end if;
  return public.nl_couple_space(p_trip, p_member);
end;
$$;
revoke all on function public.nl_couple_change(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.nl_couple_change(uuid, uuid, jsonb) to service_role;

create or replace function public.nl_schema_version() returns integer
language sql immutable set search_path = public as $$ select 16 $$;
revoke all on function public.nl_schema_version() from public, anon;
grant execute on function public.nl_schema_version() to authenticated;
