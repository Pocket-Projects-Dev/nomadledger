-- NomadLedger · 002 · Row Level Security
-- Only the trip owner can read or write a trip and everything in it.

alter table public.trips          enable row level security;
alter table public.members        enable row level security;
alter table public.expenses       enable row level security;
alter table public.settlements    enable row level security;
alter table public.ledger_entries enable row level security;
alter table public.entity_history enable row level security;
alter table public.sync_ops       enable row level security;

create or replace function public.nl_owns_trip(t uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.trips where id = t and owner_id = auth.uid());
$$;

-- trips
drop policy if exists trips_select on public.trips;
create policy trips_select on public.trips for select to authenticated using (owner_id = auth.uid());
drop policy if exists trips_insert on public.trips;
create policy trips_insert on public.trips for insert to authenticated with check (owner_id = auth.uid());
drop policy if exists trips_update on public.trips;
create policy trips_update on public.trips for update to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());

-- members, expenses, settlements: owner of the parent trip only
drop policy if exists members_select on public.members;
create policy members_select on public.members for select to authenticated using (public.nl_owns_trip(trip_id));
drop policy if exists members_insert on public.members;
create policy members_insert on public.members for insert to authenticated with check (public.nl_owns_trip(trip_id));
drop policy if exists members_update on public.members;
create policy members_update on public.members for update to authenticated using (public.nl_owns_trip(trip_id)) with check (public.nl_owns_trip(trip_id));

drop policy if exists expenses_select on public.expenses;
create policy expenses_select on public.expenses for select to authenticated using (public.nl_owns_trip(trip_id));
drop policy if exists expenses_insert on public.expenses;
create policy expenses_insert on public.expenses for insert to authenticated with check (public.nl_owns_trip(trip_id));
drop policy if exists expenses_update on public.expenses;
create policy expenses_update on public.expenses for update to authenticated using (public.nl_owns_trip(trip_id)) with check (public.nl_owns_trip(trip_id));

drop policy if exists settlements_select on public.settlements;
create policy settlements_select on public.settlements for select to authenticated using (public.nl_owns_trip(trip_id));
drop policy if exists settlements_insert on public.settlements;
create policy settlements_insert on public.settlements for insert to authenticated with check (public.nl_owns_trip(trip_id));
drop policy if exists settlements_update on public.settlements;
create policy settlements_update on public.settlements for update to authenticated using (public.nl_owns_trip(trip_id)) with check (public.nl_owns_trip(trip_id));

-- ledger and history: read + insert only (no update/delete policy exists, so both are denied)
drop policy if exists ledger_select on public.ledger_entries;
create policy ledger_select on public.ledger_entries for select to authenticated using (public.nl_owns_trip(trip_id));
drop policy if exists ledger_insert on public.ledger_entries;
create policy ledger_insert on public.ledger_entries for insert to authenticated with check (public.nl_owns_trip(trip_id));

drop policy if exists history_select on public.entity_history;
create policy history_select on public.entity_history for select to authenticated using (public.nl_owns_trip(trip_id));
drop policy if exists history_insert on public.entity_history;
create policy history_insert on public.entity_history for insert to authenticated with check (public.nl_owns_trip(trip_id));

drop policy if exists sync_ops_select on public.sync_ops;
create policy sync_ops_select on public.sync_ops for select to authenticated using (user_id = auth.uid());
drop policy if exists sync_ops_insert on public.sync_ops;
create policy sync_ops_insert on public.sync_ops for insert to authenticated with check (user_id = auth.uid());

-- Grants: signed-in users only; anonymous visitors get nothing.
revoke all on public.trips, public.members, public.expenses, public.settlements,
              public.ledger_entries, public.entity_history, public.sync_ops from anon;
grant select, insert, update on public.trips, public.members, public.expenses, public.settlements to authenticated;
grant select, insert on public.ledger_entries, public.entity_history, public.sync_ops to authenticated;
revoke update, delete on public.ledger_entries, public.entity_history from authenticated;
grant usage, select on sequence public.nl_sync_seq to authenticated;
grant usage, select on sequence public.ledger_entries_id_seq to authenticated;
grant usage, select on sequence public.entity_history_id_seq to authenticated;

-- Live updates for the owner's other devices (Realtime respects RLS).
do $$
begin
  begin alter publication supabase_realtime add table public.trips;       exception when others then null; end;
  begin alter publication supabase_realtime add table public.members;     exception when others then null; end;
  begin alter publication supabase_realtime add table public.expenses;    exception when others then null; end;
  begin alter publication supabase_realtime add table public.settlements; exception when others then null; end;
end $$;
