-- NomadLedger · 014 · Friends add expenses, votes on ideas, address translations
-- Run in Supabase → SQL Editor BEFORE uploading v14. Safe to run more than once. Needs 001–013.
--
-- Nothing here touches money: expenses, payments, the ledger, nl_apply_op and nl_apply_plan_op are
-- unchanged. A friend's expense is only a REQUEST; it becomes a real expense when the owner saves it
-- from their own phone, through the same path as any expense they type.
--
-- New, all server-only (row level security ON, NO rules, no grants to signed-in or signed-out users;
-- only the app's server, with the secret key, can reach them):
--   expense_requests   a friend's "I paid for this" waiting for the owner (F1)
--   idea_votes         a 👍 on an idea, one per person per idea (F6)
--   translations       Sinhala and Tamil versions of stay addresses, so Google is asked once (F3)
--
-- Functions (server only): nl_guest_expense_request, nl_expense_requests_list,
-- nl_expense_request_decide, nl_guest_vote, nl_owner_vote, nl_idea_votes, nl_can_manage.
-- nl_trip_stamp is redefined so friends' pages refresh when a request or vote changes.

---------------------------------------------------------------- who may review requests and vote as the owner
-- Today: the trip's owner. Kept in one place so a later release can widen it without touching the
-- functions below.
create or replace function public.nl_can_manage(p_user uuid, p_trip uuid) returns boolean
language sql stable security invoker set search_path = public as $$
  select exists (select 1 from public.trips t where t.id = p_trip and t.owner_id = p_user and not t.deleted)
$$;
revoke all on function public.nl_can_manage(uuid, uuid) from public, anon, authenticated;
grant execute on function public.nl_can_manage(uuid, uuid) to service_role;

-- Bumps server_seq on every change, so friends' pages see it move. (nl_touch also sets updated_at.)
create or replace function public.nl_touch_seq() returns trigger
language plpgsql set search_path = public as $$
begin
  new.server_seq := nextval('public.nl_sync_seq');
  return new;
end $$;
revoke all on function public.nl_touch_seq() from public, anon, authenticated;

---------------------------------------------------------------- F1 · expense requests
create table if not exists public.expense_requests (
  id           uuid primary key,
  trip_id      uuid not null references public.trips(id) on delete cascade,
  member_id    uuid not null references public.members(id) on delete cascade,   -- who sent it
  payer_id     uuid not null references public.members(id) on delete cascade,
  amount_minor bigint not null check (amount_minor > 0 and amount_minor < 100000000000000),
  currency     char(3) not null check (currency ~ '^[A-Z]{3}$'),
  title        text not null check (char_length(title) between 1 and 80),
  category     text not null default 'other' check (category in ('food', 'stay', 'travel', 'activities', 'shopping', 'other')),
  local_date   date not null,
  split_ids    uuid[] not null default '{}',      -- empty = everyone on the trip
  note         text check (note is null or char_length(note) <= 300),
  status       text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  expense_id   uuid,                               -- the expense the owner saved from it
  created_at   timestamptz not null default now(),
  decided_at   timestamptz,
  server_seq   bigint not null default nextval('public.nl_sync_seq'),
  check ((status = 'approved') = (expense_id is not null)),
  check (cardinality(split_ids) <= 60)
);
create index if not exists expense_requests_trip on public.expense_requests (trip_id, status);
create index if not exists expense_requests_member on public.expense_requests (member_id, status);
drop trigger if exists expense_requests_seq on public.expense_requests;
create trigger expense_requests_seq before update on public.expense_requests for each row execute function public.nl_touch_seq();

---------------------------------------------------------------- F6 · votes on ideas
create table if not exists public.idea_votes (
  item_id    uuid not null references public.plan_items(id) on delete cascade,
  member_id  uuid not null references public.members(id) on delete cascade,
  trip_id    uuid not null references public.trips(id) on delete cascade,
  -- Taking a vote back sets this false rather than deleting, so the change stamp moves.
  voted      boolean not null default true,
  created_at timestamptz not null default now(),
  server_seq bigint not null default nextval('public.nl_sync_seq'),
  primary key (item_id, member_id)
);
create index if not exists idea_votes_trip on public.idea_votes (trip_id);
drop trigger if exists idea_votes_seq on public.idea_votes;
create trigger idea_votes_seq before update on public.idea_votes for each row execute function public.nl_touch_seq();

---------------------------------------------------------------- F3 · translations
create table if not exists public.translations (
  source_hash text not null check (char_length(source_hash) = 64),   -- sha256 hex of the English text
  lang        text not null check (lang in ('si', 'ta')),
  source      text not null check (char_length(source) between 1 and 300),
  text        text not null check (char_length(text) between 1 and 1000),
  created_at  timestamptz not null default now(),
  primary key (source_hash, lang)
);

---------------------------------------------------------------- lock all three down
do $$
declare t text; p record;
begin
  foreach t in array array['expense_requests', 'idea_votes', 'translations'] loop
    execute format('alter table public.%I enable row level security', t);
    for p in select policyname from pg_policies where schemaname = 'public' and tablename = t loop
      execute format('drop policy %I on public.%I', p.policyname, t);
    end loop;
    -- Supabase gives new tables to anon and authenticated by default: take that back.
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    begin
      execute format('grant select, insert, update, delete on public.%I to service_role', t);
    exception when undefined_object then null; end;
  end loop;
end $$;

---------------------------------------------------------------- a friend sends an expense
create or replace function public.nl_guest_expense_request(p_token uuid, p_member uuid, p_req jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_trip   uuid;
  v_id     uuid;
  v_payer  uuid;
  v_amount bigint;
  v_cur    text;
  v_title  text;
  v_cat    text;
  v_date   date;
  v_split  uuid[];
  v_note   text;
  v_row    public.expense_requests%rowtype;
begin
  select id into v_trip from public.trips where share_token = p_token and not deleted;
  if v_trip is null then return jsonb_build_object('status', 'rejected', 'error', 'This link isn''t active any more.'); end if;
  if p_member is null or not exists (select 1 from public.members where id = p_member and trip_id = v_trip and not deleted) then
    return jsonb_build_object('status', 'rejected', 'error', 'Pick who you are first.');
  end if;

  begin
    v_id     := (p_req->>'id')::uuid;
    v_payer  := coalesce(nullif(p_req->>'payerId', '')::uuid, p_member);
    v_amount := (p_req->>'amountMinor')::bigint;
    v_cur    := upper(btrim(coalesce(p_req->>'currency', '')));
    v_title  := btrim(coalesce(p_req->>'title', ''));
    v_cat    := coalesce(nullif(p_req->>'category', ''), 'other');
    v_date   := (p_req->>'localDate')::date;
    v_note   := nullif(btrim(coalesce(p_req->>'note', '')), '');
    select coalesce(array_agg(distinct x::uuid), '{}') into v_split from jsonb_array_elements_text(coalesce(p_req->'splitIds', '[]'::jsonb)) x;
  exception when others then
    return jsonb_build_object('status', 'rejected', 'error', 'That didn''t look right. Check the amount and date.');
  end;
  if v_id is null then return jsonb_build_object('status', 'rejected', 'error', 'That didn''t look right. Reload the page.'); end if;

  -- Sent twice (queued with no signal, then resent): the id makes it safe.
  select * into v_row from public.expense_requests where id = v_id;
  if found then
    if v_row.trip_id = v_trip and v_row.member_id = p_member then
      return jsonb_build_object('status', 'applied', 'duplicate', true, 'row', to_jsonb(v_row));
    end if;
    return jsonb_build_object('status', 'rejected', 'error', 'That couldn''t be sent.');
  end if;

  if v_amount is null or v_amount <= 0 or v_amount >= 100000000000000 then
    return jsonb_build_object('status', 'rejected', 'error', 'Type an amount above zero.');
  end if;
  if v_cur !~ '^[A-Z]{3}$' then return jsonb_build_object('status', 'rejected', 'error', 'Pick a currency.'); end if;
  if char_length(v_title) not between 1 and 80 then
    return jsonb_build_object('status', 'rejected', 'error', 'Say what it was for (up to 80 characters).');
  end if;
  if v_cat not in ('food', 'stay', 'travel', 'activities', 'shopping', 'other') then v_cat := 'other'; end if;
  if v_date is null or v_date < current_date - 400 or v_date > current_date + 400 then
    return jsonb_build_object('status', 'rejected', 'error', 'Pick the day it was spent.');
  end if;
  if v_note is not null and char_length(v_note) > 300 then
    return jsonb_build_object('status', 'rejected', 'error', 'The note is too long (300 characters).');
  end if;
  if not exists (select 1 from public.members where id = v_payer and trip_id = v_trip and not deleted) then
    return jsonb_build_object('status', 'rejected', 'error', 'Whoever paid isn''t on this trip.');
  end if;
  if cardinality(v_split) > 60 or exists (
    select 1 from unnest(v_split) s(id) where not exists (select 1 from public.members m where m.id = s.id and m.trip_id = v_trip and not m.deleted)
  ) then
    return jsonb_build_object('status', 'rejected', 'error', 'Someone in the split isn''t on this trip.');
  end if;
  if (select count(*) from public.expense_requests where member_id = p_member and status = 'pending') >= 50 then
    return jsonb_build_object('status', 'rejected', 'error', 'You have 50 waiting already. Ask the owner to look at them first.');
  end if;

  insert into public.expense_requests (id, trip_id, member_id, payer_id, amount_minor, currency, title, category, local_date, split_ids, note)
  values (v_id, v_trip, p_member, v_payer, v_amount, v_cur, v_title, v_cat, v_date, v_split, v_note)
  returning * into v_row;
  return jsonb_build_object('status', 'applied', 'row', to_jsonb(v_row));
end;
$$;
revoke all on function public.nl_guest_expense_request(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.nl_guest_expense_request(uuid, uuid, jsonb) to service_role;

---------------------------------------------------------------- the owner's list
create or replace function public.nl_expense_requests_list(p_owner uuid, p_trip uuid)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  select case when not public.nl_can_manage(p_owner, p_trip)
    then jsonb_build_object('status', 'not_yours')
    else jsonb_build_object('status', 'ok', 'requests', coalesce((
      select jsonb_agg(to_jsonb(r) order by r.created_at)
      from public.expense_requests r
      -- Waiting ones, plus the last two weeks of decided ones (to show "added" / "not added").
      where r.trip_id = p_trip and (r.status = 'pending' or r.decided_at > now() - interval '14 days')), '[]'::jsonb))
  end
$$;
revoke all on function public.nl_expense_requests_list(uuid, uuid) from public, anon, authenticated;
grant execute on function public.nl_expense_requests_list(uuid, uuid) to service_role;

---------------------------------------------------------------- the owner adds (approve) or doesn't (reject)
create or replace function public.nl_expense_request_decide(p_owner uuid, p_trip uuid, p_request uuid, p_action text, p_expense uuid default null)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  r public.expense_requests%rowtype;
begin
  if not public.nl_can_manage(p_owner, p_trip) then return jsonb_build_object('status', 'not_yours'); end if;
  select * into r from public.expense_requests where id = p_request and trip_id = p_trip for update;
  if not found then return jsonb_build_object('status', 'not_found'); end if;

  if p_action = 'approve' then
    if p_expense is null then return jsonb_build_object('status', 'bad_input'); end if;
    -- Retried after a dropped reply: same answer.
    if r.status = 'approved' and r.expense_id = p_expense then return jsonb_build_object('status', 'ok'); end if;
    if r.status <> 'pending' then return jsonb_build_object('status', 'decided', 'was', r.status); end if;
    -- The owner's phone saves the expense first; until it has synced, say so and the phone retries.
    if not exists (select 1 from public.expenses e where e.id = p_expense and e.trip_id = p_trip and not e.deleted) then
      return jsonb_build_object('status', 'not_synced');
    end if;
    update public.expense_requests set status = 'approved', expense_id = p_expense, decided_at = now() where id = p_request;
  elsif p_action = 'reject' then
    if r.status = 'rejected' then return jsonb_build_object('status', 'ok'); end if;
    if r.status <> 'pending' then return jsonb_build_object('status', 'decided', 'was', r.status); end if;
    update public.expense_requests set status = 'rejected', decided_at = now() where id = p_request;
  else
    return jsonb_build_object('status', 'bad_input');
  end if;
  return jsonb_build_object('status', 'ok');
end;
$$;
revoke all on function public.nl_expense_request_decide(uuid, uuid, uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.nl_expense_request_decide(uuid, uuid, uuid, text, uuid) to service_role;

---------------------------------------------------------------- votes
-- Shared by the two entry points below: checks the idea belongs to the trip and the person is on it.
create or replace function public.nl_set_vote(p_trip uuid, p_member uuid, p_item uuid, p_vote boolean)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
begin
  if p_member is null or not exists (select 1 from public.members where id = p_member and trip_id = p_trip and not deleted) then
    return jsonb_build_object('status', 'rejected', 'error', 'Pick who you are first.');
  end if;
  if p_item is null or not exists (select 1 from public.plan_items where id = p_item and trip_id = p_trip and kind = 'idea' and not deleted) then
    return jsonb_build_object('status', 'rejected', 'error', 'That idea was removed.');
  end if;
  insert into public.idea_votes as v (item_id, member_id, trip_id, voted)
  values (p_item, p_member, p_trip, coalesce(p_vote, true))
  on conflict (item_id, member_id) do update set voted = excluded.voted
    where v.voted is distinct from excluded.voted;
  return jsonb_build_object('status', 'applied', 'votes', coalesce((
    select jsonb_agg(member_id order by created_at) from public.idea_votes where item_id = p_item and voted), '[]'::jsonb));
end;
$$;
revoke all on function public.nl_set_vote(uuid, uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.nl_set_vote(uuid, uuid, uuid, boolean) to service_role;

create or replace function public.nl_guest_vote(p_token uuid, p_member uuid, p_item uuid, p_vote boolean)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare v_trip uuid;
begin
  select id into v_trip from public.trips where share_token = p_token and not deleted;
  if v_trip is null then return jsonb_build_object('status', 'rejected', 'error', 'This link isn''t active any more.'); end if;
  return public.nl_set_vote(v_trip, p_member, p_item, p_vote);
end;
$$;
revoke all on function public.nl_guest_vote(uuid, uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.nl_guest_vote(uuid, uuid, uuid, boolean) to service_role;

-- The owner votes as their own person on the trip.
create or replace function public.nl_owner_vote(p_owner uuid, p_trip uuid, p_item uuid, p_vote boolean)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare v_me uuid;
begin
  if not public.nl_can_manage(p_owner, p_trip) then return jsonb_build_object('status', 'not_yours'); end if;
  select id into v_me from public.members where trip_id = p_trip and is_owner and not deleted limit 1;
  return public.nl_set_vote(p_trip, v_me, p_item, p_vote);
end;
$$;
revoke all on function public.nl_owner_vote(uuid, uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.nl_owner_vote(uuid, uuid, uuid, boolean) to service_role;

create or replace function public.nl_idea_votes(p_owner uuid, p_trip uuid)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  select case when not public.nl_can_manage(p_owner, p_trip)
    then jsonb_build_object('status', 'not_yours')
    else jsonb_build_object('status', 'ok', 'votes', coalesce((
      select jsonb_object_agg(item_id, ids) from (
        select item_id, jsonb_agg(member_id order by created_at) ids from public.idea_votes
        where trip_id = p_trip and voted group by item_id) x), '{}'::jsonb))
  end
$$;
revoke all on function public.nl_idea_votes(uuid, uuid) from public, anon, authenticated;
grant execute on function public.nl_idea_votes(uuid, uuid) to service_role;

---------------------------------------------------------------- live refresh: requests and votes move the stamp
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
    (select coalesce(max(server_seq), 0) from plan_checks where trip_id in (select id from t)),
    (select coalesce(max(server_seq), 0) from expense_requests where trip_id in (select id from t)),
    (select coalesce(max(server_seq), 0) from idea_votes where trip_id in (select id from t)))
$$;
revoke all on function public.nl_trip_stamp(uuid) from public, anon, authenticated;
grant execute on function public.nl_trip_stamp(uuid) to service_role;

---------------------------------------------------------------- version
create or replace function public.nl_schema_version() returns integer
language sql immutable set search_path = public as $$ select 14 $$;
revoke all on function public.nl_schema_version() from public, anon;
grant execute on function public.nl_schema_version() to authenticated;
