-- NomadLedger · 012 · Two-way Google Drive sync for plan documents
-- Run in Supabase → SQL Editor BEFORE uploading v11. Safe to run more than once. Needs 001–011.
--
-- Nothing here touches money or the plan: expenses, the ledger, nl_apply_op and nl_apply_plan_op
-- are unchanged. Drive sync creates and updates documents through nl_apply_plan_op, like a phone does.
--
-- Two tables, readable ONLY by the app's server (the secret key):
--   drive_links  one row per trip connected to Drive: the Google account, the encrypted refresh
--                token and the folder ids. Row level security is ON with NO rules, and signed-in
--                and signed-out users have no grants, so the token never reaches a browser.
--   drive_files  which Drive file belongs to which document card, and the version of each side
--                at the last sync (how the app tells "changed in Drive" from "changed in the app").
--                A row with no item_id is a file the app knows about and leaves alone (for example
--                an "(app copy)" it uploaded).

---------------------------------------------------------------- tables
create table if not exists public.drive_links (
  trip_id            uuid primary key references public.trips(id) on delete cascade,
  owner_id           uuid not null references auth.users(id) on delete cascade,
  account_email      text check (account_email is null or char_length(account_email) <= 320),
  refresh_token_enc  text not null check (char_length(refresh_token_enc) between 20 and 4000),
  root_folder_id     text check (root_folder_id is null or char_length(root_folder_id) <= 200),
  everyone_folder_id text check (everyone_folder_id is null or char_length(everyone_folder_id) <= 200),
  member_folders     jsonb not null default '{}'::jsonb check (jsonb_typeof(member_folders) = 'object'),
  last_sync_at       timestamptz,
  last_error         text check (last_error is null or char_length(last_error) <= 500),
  -- Two syncs at once (a tap while the automatic one runs) wait for each other.
  sync_lock_until    timestamptz,
  created_at         timestamptz not null default now()
);

create table if not exists public.drive_files (
  trip_id         uuid not null references public.trips(id) on delete cascade,
  drive_file_id   text not null check (char_length(drive_file_id) between 1 and 200),
  item_id         uuid references public.plan_items(id) on delete set null,
  drive_md5       text check (drive_md5 is null or char_length(drive_md5) <= 100),
  drive_modified  text check (drive_modified is null or char_length(drive_modified) <= 100),
  item_file_path  text check (item_file_path is null or char_length(item_file_path) <= 300),
  origin          text not null check (origin in ('drive', 'app')),
  updated_at      timestamptz not null default now(),
  primary key (trip_id, drive_file_id),
  -- One Drive file per card. Rows with no card don't count (nulls are distinct).
  unique (trip_id, item_id)
);

---------------------------------------------------------------- server only
alter table public.drive_links enable row level security;
alter table public.drive_files enable row level security;

-- No policies on purpose. Drop any that someone added by hand.
do $$
declare p record;
begin
  for p in select policyname, tablename from pg_policies
           where schemaname = 'public' and tablename in ('drive_links', 'drive_files') loop
    execute format('drop policy %I on public.%I', p.policyname, p.tablename);
  end loop;
end $$;

-- Supabase gives new tables to anon and authenticated by default: take that back.
revoke all on public.drive_links, public.drive_files from public, anon, authenticated;
do $$ begin
  grant select, insert, update, delete on public.drive_links, public.drive_files to service_role;
exception when undefined_object then null; end $$;

---------------------------------------------------------------- version
create or replace function public.nl_schema_version() returns integer
language sql immutable set search_path = public as $$ select 12 $$;
revoke all on function public.nl_schema_version() from public, anon;
grant execute on function public.nl_schema_version() to authenticated;
