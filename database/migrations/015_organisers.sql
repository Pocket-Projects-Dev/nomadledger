-- NomadLedger · 015 · Organisers (F8): a second person who runs the trip with you
-- Run in Supabase → SQL Editor BEFORE uploading v15... or don't: v15 runs exactly like v14 until this
-- file has been run. NOT running it is the off switch. Safe to run more than once. Needs 001–014.
--
-- What it does
--   trip_organisers      who else may run a trip (one row per trip + person). Readable by the trip's
--                        owner and its organisers; written ONLY by the server functions below.
--   nl_owns_trip         now also true for an organiser. Every access rule and every write check in
--                        nl_apply_op / nl_apply_plan_op calls it, so they all widen without being edited.
--   trips rules          organisers may read and update the trip row (002 checks owner_id directly).
--                        A guard refuses deleting/restoring the trip, changing its share link, or changing
--                        its owner unless you are the owner.
--   members guard        only the owner can add someone marked as the owner.
--   nl_can_manage        organisers may review friends' expenses and vote; nl_owner_vote votes as the
--                        caller's own person.
--   nl_organiser_add / _remove / nl_organisers_list   server only (secret key), owner checks inside.
--   nl_user_id_by_email  server only: the account for an email the owner typed.
--   nl_pull              one read of everything changed, per trip, at a single moment (see below).
--   claims lock          friends' "I've paid" (inserted by the server) now take the same per-owner lock.
--
-- Sync numbers (why nl_pull exists)
--   nl_apply_op locks per trip OWNER, so sync numbers follow commit order within one owner's trips.
--   An organiser's phone sees trips of two owners (theirs and yours), whose writes commit under
--   different locks, so a lower number can land after a higher one. A phone keeping ONE cursor for
--   everything could skip it. nl_pull takes a cursor PER TRIP instead: every write to one trip takes
--   that trip's owner lock, so within a trip numbers always follow commit order. A trip the phone has
--   never seen (you just made them an organiser) starts at 0, so its whole history comes down.
--   It reads every table in one statement, so an expense and its history row are seen together.
--
-- Untouched: 001–014, nl_apply_op, nl_apply_plan_op, nl_guest_plan, nl_guest_access_* (dates of birth,
-- unlock and sign out everywhere stay owner-only), expenses, payments and the ledger.

---------------------------------------------------------------- table
create table if not exists public.trip_organisers (
  trip_id   uuid not null references public.trips(id) on delete cascade,
  user_id   uuid not null references auth.users(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  added_at  timestamptz not null default now(),
  primary key (trip_id, user_id),
  unique (trip_id, member_id)
);
create index if not exists trip_organisers_user on public.trip_organisers (user_id);

alter table public.trip_organisers enable row level security;
do $$
declare p record;
begin
  for p in select policyname from pg_policies where schemaname = 'public' and tablename = 'trip_organisers' loop
    execute format('drop policy %I on public.trip_organisers', p.policyname);
  end loop;
end $$;
revoke all on public.trip_organisers from public, anon, authenticated;
grant select on public.trip_organisers to authenticated;
grant all on public.trip_organisers to service_role;

---------------------------------------------------------------- who runs a trip
-- Security definer so the trips rule below can ask without the two tables' rules calling each other.
create or replace function public.nl_is_organiser(t uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.trip_organisers where trip_id = t and user_id = auth.uid());
$$;
revoke all on function public.nl_is_organiser(uuid) from public, anon;
grant execute on function public.nl_is_organiser(uuid) to authenticated;

-- Same signature and security as 002; now owner OR organiser.
create or replace function public.nl_owns_trip(t uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.trips where id = t and owner_id = auth.uid())
      or exists (select 1 from public.trip_organisers where trip_id = t and user_id = auth.uid());
$$;

-- Owner and organisers see the trip's organiser rows (an organiser needs their own to know who they are).
create policy organisers_select on public.trip_organisers for select to authenticated using (public.nl_owns_trip(trip_id));

---------------------------------------------------------------- trips: organisers may read and update
-- 002's trips_select / trips_insert / trips_update stay as they are (owner). Creating a trip stays
-- owner-only: anyone who creates one is its owner.
drop policy if exists trips_organiser_select on public.trips;
create policy trips_organiser_select on public.trips for select to authenticated using (public.nl_is_organiser(id));
drop policy if exists trips_organiser_update on public.trips;
create policy trips_organiser_update on public.trips for update to authenticated
  using (public.nl_is_organiser(id)) with check (public.nl_is_organiser(id));

-- Owner-only changes, whoever reaches the row (the sync function, or a direct API call).
-- No signed-in user (the server, migrations) is not checked.
create or replace function public.nl_trips_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  if new.owner_id is distinct from old.owner_id then
    raise exception 'A trip''s owner can''t be changed' using errcode = '42501';
  end if;
  if auth.uid() is distinct from old.owner_id then
    if new.deleted is distinct from old.deleted then
      raise exception 'Only the trip''s owner can delete or restore it' using errcode = '42501';
    end if;
    if new.share_token is distinct from old.share_token then
      raise exception 'Only the trip''s owner can turn the link on or off' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
revoke all on function public.nl_trips_guard() from public, anon, authenticated;
drop trigger if exists trips_guard on public.trips;
create trigger trips_guard before update on public.trips for each row execute function public.nl_trips_guard();

-- Only the owner adds a person marked as the owner (an organiser's phone never does; this stops a
-- hand-made call from adding a second "owner" to someone else's trip).
create or replace function public.nl_members_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.is_owner and auth.uid() is not null
     and not exists (select 1 from public.trips where id = new.trip_id and owner_id = auth.uid()) then
    raise exception 'Only the trip''s owner can add the owner' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.nl_members_guard() from public, anon, authenticated;
drop trigger if exists members_guard on public.members;
create trigger members_guard before insert on public.members for each row execute function public.nl_members_guard();

---------------------------------------------------------------- friends' expenses and votes (014)
create or replace function public.nl_can_manage(p_user uuid, p_trip uuid) returns boolean
language sql stable security invoker set search_path = public as $$
  select exists (
    select 1 from public.trips t
    where t.id = p_trip and not t.deleted
      and (t.owner_id = p_user or exists (select 1 from public.trip_organisers o where o.trip_id = t.id and o.user_id = p_user)))
$$;
revoke all on function public.nl_can_manage(uuid, uuid) from public, anon, authenticated;
grant execute on function public.nl_can_manage(uuid, uuid) to service_role;

-- The caller votes as their own person: the owner's member, or the organiser's.
create or replace function public.nl_owner_vote(p_owner uuid, p_trip uuid, p_item uuid, p_vote boolean)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare v_me uuid;
begin
  if not public.nl_can_manage(p_owner, p_trip) then return jsonb_build_object('status', 'not_yours'); end if;
  if exists (select 1 from public.trips where id = p_trip and owner_id = p_owner) then
    select id into v_me from public.members where trip_id = p_trip and is_owner and not deleted limit 1;
  else
    select member_id into v_me from public.trip_organisers where trip_id = p_trip and user_id = p_owner;
  end if;
  return public.nl_set_vote(p_trip, v_me, p_item, p_vote);
end;
$$;
revoke all on function public.nl_owner_vote(uuid, uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.nl_owner_vote(uuid, uuid, uuid, boolean) to service_role;

---------------------------------------------------------------- managing organisers (server only)
-- The list: for the owner and the trip's organisers. Never emails.
create or replace function public.nl_organisers_list(p_user uuid, p_trip uuid)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  select case when not public.nl_can_manage(p_user, p_trip)
    then jsonb_build_object('status', 'not_yours')
    else jsonb_build_object(
      'status', 'ok',
      'isOwner', exists (select 1 from public.trips where id = p_trip and owner_id = p_user),
      'ownerMemberId', (select id from public.members where trip_id = p_trip and is_owner and not deleted limit 1),
      'organisers', coalesce((
        select jsonb_agg(jsonb_build_object('memberId', o.member_id, 'addedAt', o.added_at, 'you', o.user_id = p_user) order by o.added_at)
        from public.trip_organisers o where o.trip_id = p_trip), '[]'::jsonb))
  end
$$;
revoke all on function public.nl_organisers_list(uuid, uuid) from public, anon, authenticated;
grant execute on function public.nl_organisers_list(uuid, uuid) to service_role;

-- Make p_user an organiser, signing in as p_member. Re-adding the same person with another email,
-- or the same email for another person, replaces the old row.
create or replace function public.nl_organiser_add(p_owner uuid, p_trip uuid, p_member uuid, p_user uuid)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare m public.members%rowtype;
begin
  if p_owner is null or not exists (select 1 from public.trips where id = p_trip and owner_id = p_owner and not deleted) then
    return jsonb_build_object('status', 'not_yours');
  end if;
  select * into m from public.members where id = p_member and trip_id = p_trip;
  if not found or m.deleted then return jsonb_build_object('status', 'no_member'); end if;
  if m.is_owner then return jsonb_build_object('status', 'owner_member'); end if;
  if p_user is null then return jsonb_build_object('status', 'bad_input'); end if;
  if p_user = p_owner then return jsonb_build_object('status', 'self'); end if;
  delete from public.trip_organisers where trip_id = p_trip and (user_id = p_user or member_id = p_member);
  insert into public.trip_organisers (trip_id, user_id, member_id) values (p_trip, p_user, p_member);
  return public.nl_organisers_list(p_owner, p_trip);
end;
$$;
revoke all on function public.nl_organiser_add(uuid, uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.nl_organiser_add(uuid, uuid, uuid, uuid) to service_role;

create or replace function public.nl_organiser_remove(p_owner uuid, p_trip uuid, p_member uuid)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
begin
  if p_owner is null or not exists (select 1 from public.trips where id = p_trip and owner_id = p_owner) then
    return jsonb_build_object('status', 'not_yours');
  end if;
  delete from public.trip_organisers where trip_id = p_trip and member_id = p_member;
  return public.nl_organisers_list(p_owner, p_trip);
end;
$$;
revoke all on function public.nl_organiser_remove(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.nl_organiser_remove(uuid, uuid, uuid) to service_role;

-- The server finds the account for an email the owner typed (after auth.admin.createUser said it
-- already exists). Server only; the app never says whether an email had an account.
create or replace function public.nl_user_id_by_email(p_email text) returns uuid
language sql stable security definer set search_path = public, auth as $$
  select id from auth.users where lower(email) = lower(trim(p_email)) limit 1;
$$;
revoke all on function public.nl_user_id_by_email(text) from public, anon, authenticated;
grant execute on function public.nl_user_id_by_email(text) to service_role;

---------------------------------------------------------------- pull, per trip, one moment
-- p_cursors: {"<trip id>": <last sync number seen for that trip>}; a trip not listed starts at 0.
-- Runs as the caller, so row level security decides which trips exist. One SQL statement in a
-- stable function = one snapshot of every table. Each table returns at most p_limit rows, oldest first.
create or replace function public.nl_pull(p_cursors jsonb default '{}'::jsonb, p_limit integer default 500)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with
  lim as (select least(greatest(coalesce(p_limit, 500), 1), 1000) as n),
  vis as (
    select t.id, coalesce(case when jsonb_typeof(p_cursors->(t.id::text)) = 'number' then (p_cursors->>(t.id::text))::bigint end, 0) as since
    from public.trips t
  )
  select jsonb_build_object(
    'visible', (select coalesce(jsonb_agg(v.id), '[]'::jsonb) from vis v),
    'trips', (select coalesce(jsonb_agg(to_jsonb(x) order by x.server_seq), '[]'::jsonb) from (
      select r.* from public.trips r join vis v on v.id = r.id where r.server_seq > v.since order by r.server_seq limit (select n from lim)) x),
    'members', (select coalesce(jsonb_agg(to_jsonb(x) order by x.server_seq), '[]'::jsonb) from (
      select r.* from public.members r join vis v on v.id = r.trip_id where r.server_seq > v.since order by r.server_seq limit (select n from lim)) x),
    'expenses', (select coalesce(jsonb_agg(to_jsonb(x) order by x.server_seq), '[]'::jsonb) from (
      select r.* from public.expenses r join vis v on v.id = r.trip_id where r.server_seq > v.since order by r.server_seq limit (select n from lim)) x),
    'settlements', (select coalesce(jsonb_agg(to_jsonb(x) order by x.server_seq), '[]'::jsonb) from (
      select r.* from public.settlements r join vis v on v.id = r.trip_id where r.server_seq > v.since order by r.server_seq limit (select n from lim)) x),
    'history', (select coalesce(jsonb_agg(to_jsonb(x) order by x.server_seq), '[]'::jsonb) from (
      select r.* from public.entity_history r join vis v on v.id = r.trip_id where r.server_seq > v.since order by r.server_seq limit (select n from lim)) x),
    'claims', (select coalesce(jsonb_agg(to_jsonb(x) order by x.server_seq), '[]'::jsonb) from (
      select r.* from public.payment_claims r join vis v on v.id = r.trip_id where r.server_seq > v.since order by r.server_seq limit (select n from lim)) x),
    'wallets', (select coalesce(jsonb_agg(to_jsonb(x) order by x.server_seq), '[]'::jsonb) from (
      select r.* from public.wallets r join vis v on v.id = r.trip_id where r.server_seq > v.since order by r.server_seq limit (select n from lim)) x),
    'topups', (select coalesce(jsonb_agg(to_jsonb(x) order by x.server_seq), '[]'::jsonb) from (
      select r.* from public.topups r join vis v on v.id = r.trip_id where r.server_seq > v.since order by r.server_seq limit (select n from lim)) x),
    'planItems', (select coalesce(jsonb_agg(to_jsonb(x) order by x.server_seq), '[]'::jsonb) from (
      select r.* from public.plan_items r join vis v on v.id = r.trip_id where r.server_seq > v.since order by r.server_seq limit (select n from lim)) x),
    'planChecks', (select coalesce(jsonb_agg(to_jsonb(x) order by x.server_seq), '[]'::jsonb) from (
      select r.* from public.plan_checks r join vis v on v.id = r.trip_id where r.server_seq > v.since order by r.server_seq limit (select n from lim)) x),
    'organisers', (select coalesce(jsonb_agg(jsonb_build_object('trip_id', o.trip_id, 'member_id', o.member_id, 'user_id', o.user_id, 'added_at', o.added_at)), '[]'::jsonb)
      from public.trip_organisers o),
    'limit', (select n from lim)
  )
$$;
revoke all on function public.nl_pull(jsonb, integer) from public, anon;
grant execute on function public.nl_pull(jsonb, integer) to authenticated;

---------------------------------------------------------------- claims take the owner's lock
-- Friends' "I've paid" rows are inserted by the server directly. Take the trip owner's lock and only
-- then number the row, like every other write, so per-trip cursors can't skip a claim.
create or replace function public.nl_claims_lock() returns trigger
language plpgsql set search_path = public as $$
declare v_owner uuid;
begin
  select owner_id into v_owner from public.trips where id = new.trip_id;
  if v_owner is not null then perform pg_advisory_xact_lock(1853, hashtext(v_owner::text)); end if;
  new.server_seq := nextval('public.nl_sync_seq');
  return new;
end $$;
revoke all on function public.nl_claims_lock() from public, anon, authenticated;
drop trigger if exists claims_lock on public.payment_claims;
create trigger claims_lock before insert on public.payment_claims for each row execute function public.nl_claims_lock();

---------------------------------------------------------------- version
create or replace function public.nl_schema_version() returns integer
language sql immutable set search_path = public as $$ select 15 $$;
revoke all on function public.nl_schema_version() from public, anon;
grant execute on function public.nl_schema_version() to authenticated;
