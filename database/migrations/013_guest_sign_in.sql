-- NomadLedger · 013 · Friends sign in with their date of birth
-- Run in Supabase → SQL Editor BEFORE uploading v13. Safe to run more than once. Needs 001–012.
--
-- Nothing here touches money or the plan: expenses, the ledger, nl_apply_op and nl_apply_plan_op
-- are unchanged. Migration 012's Drive tables stay as they are (empty, unused).
--
-- How it works
--   A friend opens the trip link, taps their name and types their date of birth. The app's server
--   turns the date into a keyed fingerprint (HMAC-SHA256 with the server's secret key) and asks
--   nl_guest_signin whether it matches the one stored for that person. The date itself is never
--   stored, never logged and never sent to any browser; a copy of this table alone can't be turned
--   back into dates without the server's secret.
--
-- Wrong tries (per person)
--   1–4 wrong: try again straight away. 5th to 9th wrong: 15 minutes' wait after each.
--   10th wrong: locked until the trip owner taps Unlock in the app. A right date resets the count.
--   So nobody can guess their way in: 10 guesses at most, out of thousands of possible dates.
--
-- Server only
--   guest_access has row level security ON with NO rules, and signed-in and signed-out users have
--   no grants. The three functions can only be called by the app's server (the secret key).

---------------------------------------------------------------- table
create table if not exists public.guest_access (
  member_id        uuid primary key references public.members(id) on delete cascade,
  trip_id          uuid not null references public.trips(id) on delete cascade,
  dob_hash         text check (dob_hash is null or char_length(dob_hash) between 20 and 100),
  -- Which server secret made dob_hash. If the secret changes, the person shows "re-enter" instead
  -- of burning their tries on a fingerprint that can never match.
  hash_key         text check (hash_key is null or char_length(hash_key) between 4 and 40),
  failed           integer not null default 0 check (failed >= 0),
  locked_until     timestamptz,
  -- Part of every remembered phone's key: adding 1 signs that person out on every phone.
  session_ver      integer not null default 1 check (session_ver >= 1),
  sign_ins         integer not null default 0 check (sign_ins >= 0),
  last_sign_in_at  timestamptz,
  last_device      text check (last_device is null or char_length(last_device) <= 40),
  updated_at       timestamptz not null default now()
);
create index if not exists guest_access_trip on public.guest_access (trip_id);

alter table public.guest_access enable row level security;
do $$
declare p record;
begin
  for p in select policyname from pg_policies where schemaname = 'public' and tablename = 'guest_access' loop
    execute format('drop policy %I on public.guest_access', p.policyname);
  end loop;
end $$;
-- Supabase gives new tables to anon and authenticated by default: take that back.
revoke all on public.guest_access from public, anon, authenticated;
do $$ begin
  grant select, insert, update, delete on public.guest_access to service_role;
exception when undefined_object then null; end $$;

---------------------------------------------------------------- a friend signs in
create or replace function public.nl_guest_signin(p_token uuid, p_member uuid, p_hash text, p_key text, p_device text)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_trip uuid;
  v_owner boolean;
  v_deleted boolean;
  a public.guest_access%rowtype;
  v_failed integer;
  v_until timestamptz;
begin
  select id into v_trip from public.trips where share_token = p_token and not deleted;
  if v_trip is null then return jsonb_build_object('status', 'no_trip'); end if;

  select is_owner, deleted into v_owner, v_deleted from public.members where id = p_member and trip_id = v_trip;
  if not found or v_deleted or v_owner then return jsonb_build_object('status', 'no_member'); end if;

  -- One try at a time per person: two phones guessing at once can't both get a free try.
  select * into a from public.guest_access where member_id = p_member for update;
  if not found or a.dob_hash is null then return jsonb_build_object('status', 'no_dob'); end if;
  if a.hash_key is distinct from p_key then return jsonb_build_object('status', 'reset'); end if;
  if a.locked_until is not null and a.locked_until > now() then
    return jsonb_build_object('status', 'locked', 'permanent', a.locked_until = 'infinity'::timestamptz,
                              'until', case when a.locked_until = 'infinity'::timestamptz then null else a.locked_until end);
  end if;

  if p_hash is not null and a.dob_hash = p_hash then
    update public.guest_access
       set failed = 0, locked_until = null, sign_ins = sign_ins + 1, last_sign_in_at = now(),
           last_device = left(nullif(btrim(coalesce(p_device, '')), ''), 40), updated_at = now()
     where member_id = p_member;
    return jsonb_build_object('status', 'ok', 'ver', a.session_ver);
  end if;

  v_failed := a.failed + 1;
  v_until := case when v_failed >= 10 then 'infinity'::timestamptz
                  when v_failed >= 5 then now() + interval '15 minutes'
                  else null end;
  update public.guest_access set failed = v_failed, locked_until = v_until, updated_at = now() where member_id = p_member;
  return jsonb_build_object('status', 'wrong', 'left', greatest(10 - v_failed, 0), 'permanent', v_failed >= 10,
                            'until', case when v_failed >= 10 then null else v_until end);
end;
$$;
revoke all on function public.nl_guest_signin(uuid, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.nl_guest_signin(uuid, uuid, text, text, text) to service_role;

---------------------------------------------------------------- the owner's view (never the fingerprint)
create or replace function public.nl_guest_access_list(p_owner uuid, p_trip uuid)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  select case when not exists (select 1 from public.trips t where t.id = p_trip and t.owner_id = p_owner and not t.deleted)
    then jsonb_build_object('status', 'not_yours')
    else jsonb_build_object('status', 'ok', 'people', coalesce((
      select jsonb_agg(jsonb_build_object(
        'memberId', a.member_id,
        'set', a.dob_hash is not null,
        -- Which secret made the fingerprint (not the fingerprint): the server compares it with its own.
        'hashKey', a.hash_key,
        'failed', a.failed,
        'locked', a.locked_until is not null and a.locked_until > now(),
        'permanent', a.locked_until = 'infinity'::timestamptz,
        'lockedUntil', case when a.locked_until = 'infinity'::timestamptz then null else a.locked_until end,
        'signIns', a.sign_ins,
        'lastSignInAt', a.last_sign_in_at,
        'lastDevice', a.last_device))
      from public.guest_access a join public.members m on m.id = a.member_id
      where a.trip_id = p_trip and m.trip_id = p_trip), '[]'::jsonb))
  end
$$;
revoke all on function public.nl_guest_access_list(uuid, uuid) from public, anon, authenticated;
grant execute on function public.nl_guest_access_list(uuid, uuid) to service_role;

---------------------------------------------------------------- the owner sets, clears, unlocks, signs out
create or replace function public.nl_guest_access_admin(p_owner uuid, p_trip uuid, p_member uuid, p_action text, p_hash text default null, p_key text default null)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_owner boolean;
  v_deleted boolean;
begin
  if not exists (select 1 from public.trips where id = p_trip and owner_id = p_owner and not deleted) then
    return jsonb_build_object('status', 'not_yours');
  end if;
  select is_owner, deleted into v_owner, v_deleted from public.members where id = p_member and trip_id = p_trip;
  if not found then return jsonb_build_object('status', 'no_member'); end if;
  if v_owner then return jsonb_build_object('status', 'owner'); end if;

  if p_action = 'set' then
    if p_hash is null or char_length(p_hash) not between 20 and 100 or p_key is null or char_length(p_key) not between 4 and 40 then
      return jsonb_build_object('status', 'bad_input');
    end if;
    insert into public.guest_access as g (member_id, trip_id, dob_hash, hash_key)
    values (p_member, p_trip, p_hash, p_key)
    on conflict (member_id) do update
      set dob_hash = excluded.dob_hash, hash_key = excluded.hash_key, failed = 0, locked_until = null,
          -- A different date signs out every phone that got in with the old one.
          session_ver = g.session_ver + case when g.dob_hash is distinct from excluded.dob_hash then 1 else 0 end,
          updated_at = now();
  elsif p_action = 'clear' then
    update public.guest_access set dob_hash = null, hash_key = null, failed = 0, locked_until = null,
           session_ver = session_ver + 1, updated_at = now() where member_id = p_member;
  elsif p_action = 'unlock' then
    update public.guest_access set failed = 0, locked_until = null, updated_at = now() where member_id = p_member;
  elsif p_action = 'signout' then
    update public.guest_access set session_ver = session_ver + 1, updated_at = now() where member_id = p_member;
  else
    return jsonb_build_object('status', 'bad_input');
  end if;
  return jsonb_build_object('status', 'ok');
end;
$$;
revoke all on function public.nl_guest_access_admin(uuid, uuid, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.nl_guest_access_admin(uuid, uuid, uuid, text, text, text) to service_role;

---------------------------------------------------------------- version
create or replace function public.nl_schema_version() returns integer
language sql immutable set search_path = public as $$ select 13 $$;
revoke all on function public.nl_schema_version() from public, anon;
grant execute on function public.nl_schema_version() to authenticated;
