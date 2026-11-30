-- NomadLedger · 001 · Core schema
-- Paste into Supabase → SQL Editor → Run. Safe to run once on a new project.

create extension if not exists pgcrypto;

-- One global sequence: every insert/update gets a new number, which is how devices pull "what changed since".
create sequence if not exists public.nl_sync_seq;

create table if not exists public.trips (
  id              uuid primary key,
  owner_id        uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name            text not null check (char_length(name) between 1 and 80),
  emoji           text not null default '🧳' check (char_length(emoji) <= 16),
  base_currency   text not null check (base_currency ~ '^[A-Z]{3}$'),
  start_date      date,
  end_date        date,
  simplify_debts  boolean not null default true,
  share_token     uuid unique,
  version         integer not null default 1,
  deleted         boolean not null default false,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  server_seq      bigint not null default nextval('public.nl_sync_seq')
);
create index if not exists trips_owner_seq on public.trips (owner_id, server_seq);

create table if not exists public.members (
  id            uuid primary key,
  trip_id       uuid not null references public.trips(id) on delete cascade,
  display_name  text not null check (char_length(display_name) between 1 and 60),
  upi_id        text check (upi_id is null or upi_id ~ '^[a-zA-Z0-9.\-_]{2,255}@[a-zA-Z]{2,64}$'),
  is_owner      boolean not null default false,
  version       integer not null default 1,
  deleted       boolean not null default false,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  server_seq    bigint not null default nextval('public.nl_sync_seq')
);
create index if not exists members_trip on public.members (trip_id);
create index if not exists members_seq on public.members (server_seq);

create table if not exists public.expenses (
  id                 uuid primary key,
  trip_id            uuid not null references public.trips(id) on delete cascade,
  title              text not null check (char_length(title) between 1 and 120),
  category           text not null default 'other' check (char_length(category) <= 32),
  local_date         date not null,
  original_amount    bigint not null check (original_amount >= 0 and original_amount < 9000000000000000),
  original_currency  text not null check (original_currency ~ '^[A-Z]{3}$'),
  fx_rate            numeric(24,12) not null check (fx_rate > 0),
  fx_rate_date       date,
  fx_method          text not null check (fx_method in ('same','daily','manual','provisional')),
  base_amount        bigint not null check (base_amount >= 0 and base_amount < 9000000000000000),
  payer_member_id    uuid not null references public.members(id),
  split              jsonb not null,
  shares             jsonb not null,
  notes              text check (notes is null or char_length(notes) <= 500),
  version            integer not null default 1,
  deleted            boolean not null default false,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  server_seq         bigint not null default nextval('public.nl_sync_seq')
);
create index if not exists expenses_trip on public.expenses (trip_id);
create index if not exists expenses_seq on public.expenses (server_seq);

create table if not exists public.settlements (
  id              uuid primary key,
  trip_id         uuid not null references public.trips(id) on delete cascade,
  from_member_id  uuid not null references public.members(id),
  to_member_id    uuid not null references public.members(id),
  amount          bigint not null check (amount > 0 and amount < 9000000000000000),
  method          text not null check (method in ('upi','cash','bank','other')),
  note            text check (note is null or char_length(note) <= 200),
  local_date      date not null,
  version         integer not null default 1,
  deleted         boolean not null default false,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  server_seq      bigint not null default nextval('public.nl_sync_seq'),
  check (from_member_id <> to_member_id)
);
create index if not exists settlements_trip on public.settlements (trip_id);
create index if not exists settlements_seq on public.settlements (server_seq);

-- Double-entry ledger. Insert-only. Every transaction's entries sum to exactly zero.
create table if not exists public.ledger_entries (
  id              bigserial primary key,
  trip_id         uuid not null references public.trips(id) on delete cascade,
  txn_id          uuid not null,
  member_id       uuid not null references public.members(id),
  amount          bigint not null,
  source_entity   text not null check (source_entity in ('expense','settlement')),
  source_id       uuid not null,
  source_version  integer not null,
  kind            text not null check (kind in ('post','reversal')),
  created_at      timestamptz not null default now()
);
create index if not exists ledger_source on public.ledger_entries (source_id);
create index if not exists ledger_trip on public.ledger_entries (trip_id);
create index if not exists ledger_txn on public.ledger_entries (txn_id);

-- Every applied change, for the edit-history view.
create table if not exists public.entity_history (
  id          bigserial primary key,
  trip_id     uuid not null references public.trips(id) on delete cascade,
  entity      text not null,
  entity_id   uuid not null,
  version     integer not null,
  deleted     boolean not null default false,
  snapshot    jsonb not null,
  actor       uuid default auth.uid(),
  created_at  timestamptz not null default now(),
  server_seq  bigint not null default nextval('public.nl_sync_seq')
);
create index if not exists history_entity on public.entity_history (entity_id);
create index if not exists history_seq on public.entity_history (server_seq);

-- Idempotency: a change id is applied at most once, however many times a device retries.
create table if not exists public.sync_ops (
  op_id       uuid primary key,
  user_id     uuid not null default auth.uid(),
  entity      text not null,
  entity_id   uuid not null,
  result      jsonb not null,
  created_at  timestamptz not null default now()
);

-- Bump server_seq and updated_at on every update.
create or replace function public.nl_touch() returns trigger
language plpgsql set search_path = public as $$
begin
  new.server_seq := nextval('public.nl_sync_seq');
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists trips_touch on public.trips;
create trigger trips_touch before update on public.trips for each row execute function public.nl_touch();
drop trigger if exists members_touch on public.members;
create trigger members_touch before update on public.members for each row execute function public.nl_touch();
drop trigger if exists expenses_touch on public.expenses;
create trigger expenses_touch before update on public.expenses for each row execute function public.nl_touch();
drop trigger if exists settlements_touch on public.settlements;
create trigger settlements_touch before update on public.settlements for each row execute function public.nl_touch();

-- Zero-sum check, run at commit time for every ledger transaction.
create or replace function public.nl_check_txn_zero_sum() returns trigger
language plpgsql security definer set search_path = public as $$
declare s bigint;
begin
  select coalesce(sum(amount), 0) into s from public.ledger_entries where txn_id = new.txn_id;
  if s <> 0 then
    raise exception 'Ledger transaction % does not sum to zero (%)', new.txn_id, s using errcode = '23514';
  end if;
  return null;
end $$;

drop trigger if exists ledger_zero_sum on public.ledger_entries;
create constraint trigger ledger_zero_sum
  after insert on public.ledger_entries
  deferrable initially deferred
  for each row execute function public.nl_check_txn_zero_sum();

-- The ledger can never be edited or deleted, by anyone.
create or replace function public.nl_ledger_immutable() returns trigger
language plpgsql as $$
begin
  raise exception 'ledger_entries is insert-only' using errcode = '42501';
end $$;

drop trigger if exists ledger_no_update on public.ledger_entries;
create trigger ledger_no_update before update or delete on public.ledger_entries
  for each row execute function public.nl_ledger_immutable();
