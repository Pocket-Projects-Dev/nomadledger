-- NomadLedger · Health check (read-only, safe to run any time)
--
-- How to use: Supabase → SQL Editor → New query → paste all of this → Run.
-- You get one row per check. Anything marked FAIL needs attention; WARN is worth a look;
-- PASS and INFO are fine. Failures are listed first. Nothing here changes your data.
--
-- When to run: after every migration, before a trip, and whenever the app's numbers look odd.
-- If it stops with "relation ... does not exist", migration 001 hasn't been run.

with
tbl(name) as (values ('trips'),('members'),('expenses'),('settlements'),('ledger_entries'),('entity_history'),('sync_ops'),('payment_claims'),('wallets'),('topups'),('plan_items'),('plan_checks')),

-- ---------------------------------------------------------------- setup
schema_version as (
  select case
    when to_regclass('public.couple_items') is not null and to_regprocedure('public.nl_couple_change(uuid,uuid,jsonb)') is not null then 16
    when to_regclass('public.trip_organisers') is not null and to_regprocedure('public.nl_pull(jsonb,integer)') is not null
         and to_regprocedure('public.nl_organiser_add(uuid,uuid,uuid,uuid)') is not null then 15
    when to_regclass('public.expense_requests') is not null and to_regclass('public.idea_votes') is not null and to_regclass('public.translations') is not null
         and to_regprocedure('public.nl_expense_request_decide(uuid,uuid,uuid,text,uuid)') is not null then 14
    when to_regclass('public.guest_access') is not null and to_regprocedure('public.nl_guest_signin(uuid,uuid,text,text,text)') is not null then 13
    when to_regclass('public.drive_files') is not null and to_regclass('public.drive_links') is not null then 12
    when exists (select 1 from information_schema.columns where table_schema='public' and table_name='plan_items' and column_name='file_path') then 11
    when to_regclass('public.plan_checks') is not null then 10
    when exists (select 1 from information_schema.columns where table_schema='public' and table_name='wallets' and column_name='fx_fee_bps') then 9
    when exists (select 1 from information_schema.columns where table_schema='public' and table_name='wallets' and column_name='kind') then 8
    when exists (select 1 from information_schema.columns where table_schema='public' and table_name='trips' and column_name='closed_at') then 7
    when to_regclass('public.topups') is not null and to_regclass('public.payment_claims') is not null then 6
    when to_regclass('public.payment_claims') is not null and to_regprocedure('public.nl_schema_version()') is not null then 5
    when to_regprocedure('public.nl_schema_version()') is not null
         and exists (select 1 from information_schema.columns where table_schema='public' and table_name='trips' and column_name='budget')
         and exists (select 1 from information_schema.columns where table_schema='public' and table_name='expenses' and column_name='fx_ref_rate') then 4
    when to_regprocedure('public.nl_apply_op(jsonb,jsonb)') is not null then 3
    when exists (select 1 from pg_policies where schemaname='public' and tablename='trips') then 2
    else 1 end as v
),
c_version as (
  select 'Setup: migrations run'::text as check_name,
         case when v in (14, 15, 16) then 'PASS' else 'FAIL' end as status,
         case when v = 16 then 'Database is on version 16 (001–016 all run; organisers and couples on)'
              when v = 15 then 'Database is on version 15 (001–015 all run; organisers on)'
              when v = 14 then 'Database is on version 14 (001–014 all run). 015_organisers.sql is optional: it turns on organisers'
              else format('Database is on version %s. Run migration %s next, then the rest in order.', v, lpad((v + 1)::text, 3, '0')) end as detail
  from schema_version
),
c_rls as (
  select 'Security: row level security on every table',
         case when count(*) filter (where not c.relrowsecurity) = 0 and count(*) = (select count(*) from tbl) then 'PASS' else 'FAIL' end,
         coalesce('RLS is OFF on: ' || string_agg(t.name, ', ') filter (where not c.relrowsecurity),
                  case when count(*) < (select count(*) from tbl) then format('Only %s of %s tables exist: run the missing migrations', count(*), (select count(*) from tbl))
                       else format('All %s tables protected', count(*)) end)
  from tbl t join pg_class c on c.relname = t.name join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
),
c_policies as (
  select 'Security: owner-only access rules',
         case when count(*) >= (case when (select v from schema_version) >= 15 then 34 else 32 end) and count(*) filter (where 'anon' = any(roles) or 'public' = any(roles)) = 0 then 'PASS' else 'FAIL' end,
         format('%s rules found (%s expected); %s open to signed-out visitors', count(*), case when (select v from schema_version) >= 15 then 34 else 32 end,
                count(*) filter (where 'anon' = any(roles) or 'public' = any(roles)))
  from pg_policies where schemaname = 'public' and tablename in (select name from tbl)
),
c_anon as (
  select 'Security: signed-out visitors can''t read tables',
         case when count(*) = 0 then 'PASS' else 'FAIL' end,
         coalesce('anon can access: ' || string_agg(distinct table_name, ', '), 'No table access for anon')
  from information_schema.role_table_grants
  where grantee in ('anon') and table_schema = 'public' and table_name in (select name from tbl)
),
c_fn as (
  select 'Security: sync function locked down',
         case when p.oid is null then 'FAIL'
              when p.prosecdef then 'FAIL'
              when has_function_privilege('anon', p.oid, 'execute') then 'FAIL'
              else 'PASS' end,
         case when p.oid is null then 'nl_apply_op is missing: run migration 003'
              when p.prosecdef then 'nl_apply_op runs as its owner; it must run as the caller (security invoker)'
              when has_function_privilege('anon', p.oid, 'execute') then 'Signed-out visitors can call nl_apply_op'
              else 'Runs as the signed-in user, so access rules still apply' end
  from (select 1) x left join pg_proc p on p.oid = to_regprocedure('public.nl_apply_op(jsonb,jsonb)')
),
c_triggers as (
  select 'Integrity: ledger guard triggers',
         case when count(*) = 10 then 'PASS' else 'FAIL' end,
         format('%s of 10 present (zero-sum, insert-only, 8 change trackers)%s', count(*),
                case when count(*) < 10 then ': re-run migrations 001, 006 and 010' else '' end)
  from pg_trigger
  where not tgisinternal and tgname in ('ledger_zero_sum','ledger_no_update','trips_touch','members_touch','expenses_touch','settlements_touch','wallets_touch','topups_touch','plan_items_touch','plan_checks_touch')
),
c_deferred as (
  select 'Integrity: zero-sum check runs at commit',
         case when bool_and(tgdeferrable and tginitdeferred) then 'PASS' else 'FAIL' end,
         case when bool_and(tgdeferrable and tginitdeferred) then 'Deferred, so multi-line entries are checked as a whole'
              else 'ledger_zero_sum must be DEFERRABLE INITIALLY DEFERRED' end
  from pg_trigger where tgname = 'ledger_zero_sum'
),
c_realtime as (
  select 'Sync: live updates enabled',
         case when count(*) = 9 then 'PASS' else 'WARN' end,
         case when count(*) = 9 then 'All 9 synced tables publish changes'
              else format('%s of 9 tables publish changes. Sync still works; other devices just update on their 30-second timer.', count(*)) end
  from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public'
    and tablename in ('trips','members','expenses','settlements','payment_claims','wallets','topups','plan_items','plan_checks')
),
c_seq as (
  select 'Sync: change counter ahead of every row',
         case when greatest(
                (select coalesce(max(server_seq),0) from public.trips), (select coalesce(max(server_seq),0) from public.members),
                (select coalesce(max(server_seq),0) from public.expenses), (select coalesce(max(server_seq),0) from public.settlements),
                (select coalesce(max(server_seq),0) from public.entity_history),
                case when to_regclass('public.payment_claims') is null then 0
                     else coalesce((xpath('/row/m/text()', query_to_xml('select max(server_seq) as m from public.payment_claims', false, true, '')))[1]::text::bigint, 0) end
              ) <= coalesce(s.last_value, 0)
              then 'PASS' else 'FAIL' end,
         format('Counter at %s', coalesce(s.last_value, 0))
  from pg_sequences s where s.schemaname = 'public' and s.sequencename = 'nl_sync_seq'
),

-- ---------------------------------------------------------------- money
c_txn_zero as (
  select 'Money: every ledger transaction sums to zero',
         case when count(*) = 0 then 'PASS' else 'FAIL' end,
         case when count(*) = 0 then 'No unbalanced transactions'
              else format('%s unbalanced transaction(s), e.g. %s', count(*), string_agg(txn_id::text, ', ') filter (where rn <= 3)) end
  from (select txn_id, row_number() over () rn from public.ledger_entries group by txn_id having sum(amount) <> 0) x
),
c_trip_zero as (
  select 'Money: every trip''s balances sum to zero',
         case when count(*) = 0 then 'PASS' else 'FAIL' end,
         case when count(*) = 0 then 'Every trip balances'
              else format('%s trip(s) off, e.g. %s', count(*), string_agg(trip_id::text, ', ') filter (where rn <= 3)) end
  from (select trip_id, row_number() over () rn from public.ledger_entries group by trip_id having sum(amount) <> 0) x
),
c_shares as (
  select 'Money: each expense''s shares add up to its total',
         case when count(*) = 0 then 'PASS' else 'FAIL' end,
         case when count(*) = 0 then 'All live expenses add up'
              else format('%s expense(s) off, e.g. %s', count(*), string_agg(title, ', ') filter (where rn <= 3)) end
  from (
    select e.id, e.title, row_number() over () rn
    from public.expenses e left join lateral (select sum(v::bigint) s from jsonb_each_text(e.shares) as j(k, v)) t on true
    where not e.deleted and coalesce(t.s, 0) <> e.base_amount
  ) x
),
expected as (
  select e.id as source_id, e.payer_member_id as member_id, e.base_amount as amount
  from public.expenses e where not e.deleted
  union all
  select e.id, j.k::uuid, -(j.v::bigint) from public.expenses e, jsonb_each_text(e.shares) as j(k, v) where not e.deleted
  union all
  select s.id, s.from_member_id, s.amount from public.settlements s where not s.deleted
  union all
  select s.id, s.to_member_id, -s.amount from public.settlements s where not s.deleted
),
topup_doc as (
  select case when to_regclass('public.topups') is null then '<table/>'::xml else query_to_xml($q$
    select t.id as source_id, t.member_id, t.amount, t.deleted::int as deleted, (t.member_id <> w.holder_member_id)::int as counts, w.holder_member_id as holder
    from public.topups t join public.wallets w on w.id = t.wallet_id $q$, false, false, '') end as doc
),
topup_rows as (
  select x.source_id::uuid, x.member_id::uuid, x.amount::bigint, x.deleted::int = 1 as deleted, x.counts::int = 1 as counts, x.holder::uuid
  from topup_doc d, xmltable('/table/row' passing d.doc columns source_id text path 'source_id', member_id text path 'member_id',
                             amount text path 'amount', deleted text path 'deleted', counts text path 'counts', holder text path 'holder') x
),
expected_all as (
  select * from expected
  union all select source_id, member_id, amount from topup_rows where not deleted and counts
  union all select source_id, holder, -amount from topup_rows where not deleted and counts
),
expected_net as (select source_id, member_id, sum(amount) amt from expected_all group by 1, 2),
ledger_net as (select source_id, member_id, sum(amount) amt from public.ledger_entries group by 1, 2),
mismatch as (
  select distinct coalesce(a.source_id, b.source_id) sid
  from expected_net a full join ledger_net b on a.source_id = b.source_id and a.member_id = b.member_id
  where coalesce(a.amt, 0) <> coalesce(b.amt, 0)
),
c_ledger_match as (
  select 'Money: ledger matches every expense and payment',
         case when count(*) = 0 then 'PASS' else 'FAIL' end,
         case when count(*) = 0 then 'Balances shown in the app equal the ledger'
              else format('%s item(s) where the ledger disagrees, e.g. %s', count(*), string_agg(sid::text, ', ') filter (where rn <= 3)) end
  from (select sid, row_number() over () rn from mismatch) x
),
c_orphans as (
  select 'Money: no ledger lines without an expense or payment',
         case when count(*) = 0 then 'PASS' else 'FAIL' end,
         case when count(*) = 0 then 'None' else format('%s orphan line(s)', count(*)) end
  from public.ledger_entries l
  where (l.source_entity = 'expense' and not exists (select 1 from public.expenses e where e.id = l.source_id))
     or (l.source_entity = 'settlement' and not exists (select 1 from public.settlements s where s.id = l.source_id))
     or (l.source_entity = 'topup' and not exists (select 1 from topup_rows t where t.source_id = l.source_id))
),
c_people as (
  select 'Money: everyone in an expense belongs to its trip',
         case when count(*) = 0 then 'PASS' else 'FAIL' end,
         case when count(*) = 0 then 'All payers, sharers and payers-back are trip members'
              else format('%s item(s) mention someone from another trip', count(*)) end
  from (
    select e.id from public.expenses e join public.members m on m.id = e.payer_member_id where m.trip_id <> e.trip_id
    union
    select e.id from public.expenses e, jsonb_each_text(e.shares) j(k, v)
      where not exists (select 1 from public.members m where m.id = j.k::uuid and m.trip_id = e.trip_id)
    union
    select s.id from public.settlements s join public.members m on m.id in (s.from_member_id, s.to_member_id) where m.trip_id <> s.trip_id
  ) x
),
c_same_currency as (
  select 'Money: same-currency expenses aren''t converted',
         case when count(*) = 0 then 'PASS' else 'FAIL' end,
         case when count(*) = 0 then 'No stray conversions' else format('%s expense(s) in the trip currency with a converted total', count(*)) end
  from public.expenses e join public.trips t on t.id = e.trip_id
  where not e.deleted and e.original_currency = t.base_currency and e.base_amount <> e.original_amount
),
c_owner as (
  select 'Trips: each trip has exactly one "you"',
         case when count(*) = 0 then 'PASS' else 'WARN' end,
         case when count(*) = 0 then 'Every live trip has one owner member'
              else format('%s trip(s) with %s. Usually a sync still in progress; if it persists, open the trip on your phone and sync.', count(*), string_agg(distinct problem, ' / ')) end
  from (
    select t.id, case when count(m.id) = 0 then 'no owner member' else 'more than one owner member' end problem
    from public.trips t left join public.members m on m.trip_id = t.id and m.is_owner and not m.deleted
    where not t.deleted group by t.id having count(m.id) <> 1
  ) x
),
c_provisional as (
  select 'FX: offline rates waiting for a check',
         case when count(*) = 0 then 'PASS' else 'WARN' end,
         case when count(*) = 0 then 'No expenses on an offline rate'
              else format('%s expense(s) use a rate saved offline. Open the trip online and tap "Update rates".', count(*)) end
  from public.expenses where not deleted and fx_method = 'provisional'
),

-- ---------------------------------------------------------------- history and sync bookkeeping
c_history as (
  select 'History: every change is recorded',
         case when count(*) = 0 then 'PASS' else 'WARN' end,
         case when count(*) = 0 then 'Each item''s current version has a history entry'
              else format('%s item(s) whose latest version has no history entry', count(*)) end
  from (
    select id, version from public.expenses union all select id, version from public.settlements
    union all select id, version from public.trips union all select id, version from public.members
  ) cur
  where not exists (select 1 from public.entity_history h where h.entity_id = cur.id and h.version = cur.version)
),
c_claims as (
  select 'Claims: every confirmed "I''ve paid" has its payment',
         case when to_regclass('public.payment_claims') is null then 'INFO' when n = 0 then 'PASS' else 'FAIL' end,
         case when to_regclass('public.payment_claims') is null then 'Claims arrive with migration 005'
              when n = 0 then format('%s waiting for you to confirm', pending)
              else format('%s confirmed claim(s) without a live payment. Open the trip and sync.', n) end
  from (
    -- Run through query_to_xml so this check doesn't break on databases without migration 005.
    select case when to_regclass('public.payment_claims') is null then 0 else
             coalesce((xpath('/row/n/text()', query_to_xml($q$select count(*) as n from public.payment_claims c where c.status = 'accepted'
             and not exists (select 1 from public.settlements s where s.id = c.settlement_id and not s.deleted)$q$, false, true, '')))[1]::text::int, 0) end n,
           case when to_regclass('public.payment_claims') is null then 0 else
             coalesce((xpath('/row/n/text()', query_to_xml($q$select count(*) as n from public.payment_claims where status = 'pending'$q$, false, true, '')))[1]::text::int, 0) end pending
  ) x
),
c_cards as (
  select 'Cards: card spends are paid by the card''s holder',
         case when to_regclass('public.wallets') is null then 'INFO' when n = 0 then 'PASS' else 'FAIL' end,
         case when to_regclass('public.wallets') is null then 'Shared cards arrive with migration 006'
              when n = 0 then format('%s card(s), %s top-up(s)', cards, tops)
              else format('%s card spend(s) paid by someone other than the holder', n) end
  from (
    select case when to_regclass('public.wallets') is null then 0 else
             coalesce((xpath('/row/n/text()', query_to_xml($q$select count(*) as n from public.expenses e join public.wallets w on w.id = e.wallet_id
               where not e.deleted and e.payer_member_id <> w.holder_member_id$q$, false, true, '')))[1]::text::int, 0) end n,
           case when to_regclass('public.wallets') is null then 0 else
             coalesce((xpath('/row/n/text()', query_to_xml($q$select count(*) as n from public.wallets where not deleted$q$, false, true, '')))[1]::text::int, 0) end cards,
           (select count(*) from topup_rows where not deleted) tops
  ) x
),
c_plan as (
  select 'Plan: friends'' tools locked to the server',
         case when to_regprocedure('public.nl_guest_plan(uuid,jsonb)') is null then 'INFO'
              when has_function_privilege('anon', 'public.nl_guest_plan(uuid,jsonb)', 'execute')
                or has_function_privilege('authenticated', 'public.nl_guest_plan(uuid,jsonb)', 'execute') then 'FAIL'
              else 'PASS' end,
         case when to_regprocedure('public.nl_guest_plan(uuid,jsonb)') is null then 'The trip plan arrives with migration 010'
              when has_function_privilege('anon', 'public.nl_guest_plan(uuid,jsonb)', 'execute')
                or has_function_privilege('authenticated', 'public.nl_guest_plan(uuid,jsonb)', 'execute')
                then 'nl_guest_plan can be called directly; re-run migration 010'
              else 'Only the app''s server can tick or add for friends' end
),
c_files as (
  select 'Files: documents stored privately',
         case when to_regclass('storage.buckets') is null then 'INFO'
              when x.bucket is null then case when (select v from schema_version) >= 11 then 'FAIL' else 'INFO' end
              when x.bucket = 'true' then 'FAIL'
              when x.rules < 4 then 'FAIL'
              else 'PASS' end,
         case when to_regclass('storage.buckets') is null then 'No file storage in this database'
              when x.bucket is null then 'The trip-files bucket arrives with migration 011'
              when x.bucket = 'true' then 'The trip-files bucket is PUBLIC: anyone could open passports. Re-run migration 011 now.'
              when x.rules < 4 then format('%s of 4 owner-only file rules found; re-run migration 011', x.rules)
              else format('Private bucket, owner-only rules; %s file(s) attached to the plan', x.files) end
  from (select
          case when to_regclass('storage.buckets') is null then null
               else (xpath('/row/p/text()', query_to_xml('select max(public::text) as p from storage.buckets where id = ''trip-files''', false, true, '')))[1]::text end as bucket,
          (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'nl_trip_files_%') as rules,
          case when exists (select 1 from information_schema.columns where table_schema='public' and table_name='plan_items' and column_name='file_path')
               then (xpath('/row/n/text()', query_to_xml('select count(*) as n from public.plan_items where file_path is not null and not deleted', false, true, '')))[1]::text::int
               else 0 end as files) x
),
c_v14 as (
  select 'Security: friends'' expenses, votes and translations are server-only',
         case when (select v from schema_version) < 14 then 'INFO'
              when exists (select 1 from pg_class where oid in (to_regclass('public.expense_requests'), to_regclass('public.idea_votes'), to_regclass('public.translations')) and not relrowsecurity) then 'FAIL'
              when exists (select 1 from pg_policies where schemaname = 'public' and tablename in ('expense_requests', 'idea_votes', 'translations')) then 'FAIL'
              when exists (select 1 from (values ('public.expense_requests'), ('public.idea_votes'), ('public.translations')) t(n), (values ('anon'), ('authenticated')) r(role)
                           where has_table_privilege(r.role, t.n, 'SELECT') or has_table_privilege(r.role, t.n, 'INSERT') or has_table_privilege(r.role, t.n, 'UPDATE')) then 'FAIL'
              when exists (select 1 from (values ('public.nl_guest_expense_request(uuid,uuid,jsonb)'), ('public.nl_expense_requests_list(uuid,uuid)'), ('public.nl_expense_request_decide(uuid,uuid,uuid,text,uuid)'),
                                                 ('public.nl_guest_vote(uuid,uuid,uuid,boolean)'), ('public.nl_owner_vote(uuid,uuid,uuid,boolean)'), ('public.nl_idea_votes(uuid,uuid)'), ('public.nl_set_vote(uuid,uuid,uuid,boolean)'), ('public.nl_can_manage(uuid,uuid)')) f(sig),
                                (values ('anon'), ('authenticated')) r(role)
                           where has_function_privilege(r.role, f.sig, 'execute')) then 'FAIL'
              else 'PASS' end,
         case when (select v from schema_version) < 14 then 'Arrives with migration 014'
              when exists (select 1 from pg_class where oid in (to_regclass('public.expense_requests'), to_regclass('public.idea_votes'), to_regclass('public.translations')) and not relrowsecurity) then 'Row level security is OFF on a v14 table; re-run migration 014 now'
              when exists (select 1 from pg_policies where schemaname = 'public' and tablename in ('expense_requests', 'idea_votes', 'translations')) then 'A v14 table has access rules; it must have none. Re-run migration 014'
              when exists (select 1 from (values ('public.expense_requests'), ('public.idea_votes'), ('public.translations')) t(n), (values ('anon'), ('authenticated')) r(role)
                           where has_table_privilege(r.role, t.n, 'SELECT') or has_table_privilege(r.role, t.n, 'INSERT') or has_table_privilege(r.role, t.n, 'UPDATE')) then 'Signed-in or signed-out users can reach a v14 table; re-run migration 014 now'
              when exists (select 1 from (values ('public.nl_guest_expense_request(uuid,uuid,jsonb)'), ('public.nl_expense_requests_list(uuid,uuid)'), ('public.nl_expense_request_decide(uuid,uuid,uuid,text,uuid)'),
                                                 ('public.nl_guest_vote(uuid,uuid,uuid,boolean)'), ('public.nl_owner_vote(uuid,uuid,uuid,boolean)'), ('public.nl_idea_votes(uuid,uuid)'), ('public.nl_set_vote(uuid,uuid,uuid,boolean)'), ('public.nl_can_manage(uuid,uuid)')) f(sig),
                                (values ('anon'), ('authenticated')) r(role)
                           where has_function_privilege(r.role, f.sig, 'execute')) then 'A v14 function can be called directly; re-run migration 014 now'
              else format('Server only. %s expenses from friends waiting, %s votes, %s saved translations',
                          (xpath('/row/n/text()', query_to_xml('select count(*) as n from public.expense_requests where status = ''pending''', false, true, '')))[1]::text,
                          (xpath('/row/n/text()', query_to_xml('select count(*) as n from public.idea_votes where voted', false, true, '')))[1]::text,
                          (xpath('/row/n/text()', query_to_xml('select count(*) as n from public.translations', false, true, '')))[1]::text) end
),
c_v15 as (
  select 'Security: organisers (015)',
         case when (select v from schema_version) < 15 then 'INFO'
              when not (select relrowsecurity from pg_class where oid = to_regclass('public.trip_organisers')) then 'FAIL'
              when (select count(*) from pg_policies where schemaname = 'public' and tablename = 'trip_organisers') <> 1
                or exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'trip_organisers' and cmd <> 'SELECT') then 'FAIL'
              when has_table_privilege('anon', 'public.trip_organisers', 'SELECT')
                or has_table_privilege('authenticated', 'public.trip_organisers', 'INSERT') or has_table_privilege('authenticated', 'public.trip_organisers', 'UPDATE')
                or has_table_privilege('authenticated', 'public.trip_organisers', 'DELETE') then 'FAIL'
              when exists (select 1 from (values ('public.nl_organiser_add(uuid,uuid,uuid,uuid)'), ('public.nl_organiser_remove(uuid,uuid,uuid)'), ('public.nl_organisers_list(uuid,uuid)'), ('public.nl_user_id_by_email(text)')) f(sig),
                                (values ('anon'), ('authenticated')) r(role) where has_function_privilege(r.role, f.sig, 'execute')) then 'FAIL'
              when has_function_privilege('anon', 'public.nl_pull(jsonb,integer)', 'execute') or (select prosecdef from pg_proc where oid = to_regprocedure('public.nl_pull(jsonb,integer)')) then 'FAIL'
              when (select prosrc from pg_proc where oid = to_regprocedure('public.nl_owns_trip(uuid)')) not like '%trip_organisers%' then 'FAIL'
              when (select count(*) from pg_trigger where not tgisinternal and tgname in ('trips_guard', 'members_guard', 'claims_lock')) <> 3 then 'FAIL'
              else 'PASS' end,
         case when (select v from schema_version) < 15 then 'Off: 015_organisers.sql not run (optional). The app works without it'
              when not (select relrowsecurity from pg_class where oid = to_regclass('public.trip_organisers')) then 'Row level security is OFF on trip_organisers; re-run 015 now'
              when (select count(*) from pg_policies where schemaname = 'public' and tablename = 'trip_organisers') <> 1
                or exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'trip_organisers' and cmd <> 'SELECT') then 'trip_organisers must have exactly one read rule; re-run 015'
              when has_table_privilege('anon', 'public.trip_organisers', 'SELECT')
                or has_table_privilege('authenticated', 'public.trip_organisers', 'INSERT') or has_table_privilege('authenticated', 'public.trip_organisers', 'UPDATE')
                or has_table_privilege('authenticated', 'public.trip_organisers', 'DELETE') then 'Someone other than the server can change organisers; re-run 015 now'
              when exists (select 1 from (values ('public.nl_organiser_add(uuid,uuid,uuid,uuid)'), ('public.nl_organiser_remove(uuid,uuid,uuid)'), ('public.nl_organisers_list(uuid,uuid)'), ('public.nl_user_id_by_email(text)')) f(sig),
                                (values ('anon'), ('authenticated')) r(role) where has_function_privilege(r.role, f.sig, 'execute')) then 'An organiser function can be called directly; re-run 015 now'
              when has_function_privilege('anon', 'public.nl_pull(jsonb,integer)', 'execute') or (select prosecdef from pg_proc where oid = to_regprocedure('public.nl_pull(jsonb,integer)')) then 'nl_pull must run as the signed-in user and not for signed-out visitors; re-run 015'
              when (select prosrc from pg_proc where oid = to_regprocedure('public.nl_owns_trip(uuid)')) not like '%trip_organisers%' then 'nl_owns_trip doesn''t include organisers (an older migration was re-run after 015?). Re-run 015'
              when (select count(*) from pg_trigger where not tgisinternal and tgname in ('trips_guard', 'members_guard', 'claims_lock')) <> 3 then 'A 015 guard trigger is missing; re-run 015'
              else format('Server-managed, owner-only changes guarded. %s organiser(s) on %s trip(s)',
                          (xpath('/row/n/text()', query_to_xml('select count(*) as n from public.trip_organisers', false, true, '')))[1]::text,
                          (xpath('/row/n/text()', query_to_xml('select count(distinct trip_id) as n from public.trip_organisers', false, true, '')))[1]::text) end
),
c_v16 as (
  select 'Security: couples (016)',
         case when (select v from schema_version) < 16 then 'INFO'
              when exists (select 1 from pg_class where oid in (to_regclass('public.trip_couples'), to_regclass('public.couple_members'), to_regclass('public.couple_items')) and not relrowsecurity) then 'FAIL'
              when exists (select 1 from pg_policies where schemaname = 'public' and tablename in ('trip_couples','couple_members','couple_items')) then 'FAIL'
              when exists (select 1 from (values ('public.trip_couples'), ('public.couple_members'), ('public.couple_items')) t(n), (values ('anon'), ('authenticated')) r(role)
                           where has_table_privilege(r.role, t.n, 'SELECT') or has_table_privilege(r.role, t.n, 'INSERT')) then 'FAIL'
              when exists (select 1 from (values ('public.nl_couple_change(uuid,uuid,jsonb)'), ('public.nl_couple_space(uuid,uuid)'), ('public.nl_couple_pair(uuid,uuid,uuid,uuid)'), ('public.nl_couple_unpair(uuid,uuid,uuid)'), ('public.nl_couples_list(uuid,uuid)'), ('public.nl_account_member(uuid,uuid)'), ('public.nl_trip_by_token(uuid)')) f(sig),
                           (values ('anon'), ('authenticated')) r(role) where has_function_privilege(r.role, f.sig, 'execute')) then 'FAIL'
              else 'PASS' end,
         case when (select v from schema_version) < 16 then 'Off: 016_couples.sql not run (optional). The app works without it'
              else 'Couples: server-only tables and functions, no access rules (as designed)' end
),
c_stamp as (
  select 'Live refresh: change stamp locked to the server',
         case when to_regprocedure('public.nl_trip_stamp(uuid)') is null then 'INFO'
              when has_function_privilege('anon', 'public.nl_trip_stamp(uuid)', 'execute')
                or has_function_privilege('authenticated', 'public.nl_trip_stamp(uuid)', 'execute') then 'FAIL'
              else 'PASS' end,
         case when to_regprocedure('public.nl_trip_stamp(uuid)') is null then 'Arrives with migration 011'
              when has_function_privilege('anon', 'public.nl_trip_stamp(uuid)', 'execute')
                or has_function_privilege('authenticated', 'public.nl_trip_stamp(uuid)', 'execute') then 'nl_trip_stamp can be called directly; re-run migration 011'
              else 'Friends'' pages refresh through the app''s server only' end
),
c_drive as (
  select 'Drive (removed in v13): old tables locked to the server',
         case when to_regclass('public.drive_links') is null or to_regclass('public.drive_files') is null then
                case when (select v from schema_version) >= 12 then 'FAIL' else 'INFO' end
              when bool_or(not c.relrowsecurity) then 'FAIL'
              when bool_or(has_table_privilege(r.role, c.oid, 'SELECT') or has_table_privilege(r.role, c.oid, 'INSERT')
                           or has_table_privilege(r.role, c.oid, 'UPDATE') or has_table_privilege(r.role, c.oid, 'DELETE')) then 'FAIL'
              when (select count(*) from pg_policies where schemaname = 'public' and tablename in ('drive_links', 'drive_files')) > 0 then 'FAIL'
              else 'PASS' end,
         case when to_regclass('public.drive_links') is null or to_regclass('public.drive_files') is null then 'Drive sync arrives with migration 012'
              when bool_or(not c.relrowsecurity) then 'Row level security is OFF on a Drive table; re-run migration 012'
              when bool_or(has_table_privilege(r.role, c.oid, 'SELECT') or has_table_privilege(r.role, c.oid, 'INSERT')
                           or has_table_privilege(r.role, c.oid, 'UPDATE') or has_table_privilege(r.role, c.oid, 'DELETE'))
                then 'Signed-in or signed-out users can reach a Drive table (the Google token is in it); re-run migration 012 now'
              when (select count(*) from pg_policies where schemaname = 'public' and tablename in ('drive_links', 'drive_files')) > 0
                then 'A Drive table has access rules; it must have none. Re-run migration 012'
              else format('Server only and unused since v13; %s trip(s), %s file(s) left over (harmless)',
                          (xpath('/row/n/text()', query_to_xml('select count(*) as n from public.drive_links', false, true, '')))[1]::text,
                          (xpath('/row/n/text()', query_to_xml('select count(*) as n from public.drive_files where item_id is not null', false, true, '')))[1]::text) end
  from (select 1) x
  left join pg_class c on c.oid in (coalesce(to_regclass('public.drive_links')::oid, 0), coalesce(to_regclass('public.drive_files')::oid, 0))
  left join (values ('anon'), ('authenticated')) r(role) on c.oid is not null
),
c_guest as (
  select 'Friends'' sign-in: dates of birth locked to the server',
         case when to_regclass('public.guest_access') is null then case when (select v from schema_version) >= 13 then 'FAIL' else 'INFO' end
              when not (select relrowsecurity from pg_class where oid = to_regclass('public.guest_access')) then 'FAIL'
              when exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'guest_access') then 'FAIL'
              when has_table_privilege('anon', 'public.guest_access', 'SELECT') or has_table_privilege('authenticated', 'public.guest_access', 'SELECT')
                or has_table_privilege('anon', 'public.guest_access', 'UPDATE') or has_table_privilege('authenticated', 'public.guest_access', 'UPDATE') then 'FAIL'
              when exists (select 1 from (values ('public.nl_guest_signin(uuid,uuid,text,text,text)'), ('public.nl_guest_access_admin(uuid,uuid,uuid,text,text,text)'), ('public.nl_guest_access_list(uuid,uuid)')) f(sig)
                           where to_regprocedure(f.sig) is null or has_function_privilege('anon', f.sig, 'execute') or has_function_privilege('authenticated', f.sig, 'execute')) then 'FAIL'
              else 'PASS' end,
         case when to_regclass('public.guest_access') is null then 'Date-of-birth sign-in arrives with migration 013'
              when not (select relrowsecurity from pg_class where oid = to_regclass('public.guest_access')) then 'Row level security is OFF on guest_access; re-run migration 013 now'
              when exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'guest_access') then 'guest_access has access rules; it must have none. Re-run migration 013'
              when has_table_privilege('anon', 'public.guest_access', 'SELECT') or has_table_privilege('authenticated', 'public.guest_access', 'SELECT')
                or has_table_privilege('anon', 'public.guest_access', 'UPDATE') or has_table_privilege('authenticated', 'public.guest_access', 'UPDATE')
                then 'Signed-in or signed-out users can reach guest_access; re-run migration 013 now'
              when exists (select 1 from (values ('public.nl_guest_signin(uuid,uuid,text,text,text)'), ('public.nl_guest_access_admin(uuid,uuid,uuid,text,text,text)'), ('public.nl_guest_access_list(uuid,uuid)')) f(sig)
                           where to_regprocedure(f.sig) is null or has_function_privilege('anon', f.sig, 'execute') or has_function_privilege('authenticated', f.sig, 'execute'))
                then 'A sign-in function is missing or callable directly; re-run migration 013'
              else format('Server only; %s of %s friends have a date of birth set, %s locked after wrong tries',
                          (xpath('/row/n/text()', query_to_xml('select count(*) as n from public.guest_access where dob_hash is not null', false, true, '')))[1]::text,
                          (select count(*) from public.members where not is_owner and not deleted),
                          (xpath('/row/n/text()', query_to_xml('select count(*) as n from public.guest_access where locked_until > now()', false, true, '')))[1]::text) end
),
c_ops as (
  select 'Sync: retry log size',
         case when count(*) filter (where created_at < now() - interval '180 days') > 50000 then 'WARN' else 'INFO' end,
         format('%s entries, %s older than 180 days (maintenance.sql can prune them)', count(*),
                count(*) filter (where created_at < now() - interval '180 days'))
  from public.sync_ops
),
c_counts as (
  select 'Info: what''s stored', 'INFO',
         format('%s user(s) with trips, %s trip(s), %s expense(s), %s payment(s), database %s',
           (select count(distinct owner_id) from public.trips), (select count(*) from public.trips where not deleted),
           (select count(*) from public.expenses where not deleted), (select count(*) from public.settlements where not deleted),
           pg_size_pretty(pg_database_size(current_database())))
),
c_activity as (
  select 'Info: last change synced', 'INFO',
         coalesce(to_char(max(created_at) at time zone 'Asia/Kolkata', 'DD Mon YYYY HH24:MI "IST"'), 'Nothing synced yet')
  from public.entity_history
),

report as (
  select * from c_version union all select * from c_rls union all select * from c_policies union all select * from c_anon
  union all select * from c_fn union all select * from c_triggers union all select * from c_deferred union all select * from c_realtime
  union all select * from c_seq union all select * from c_txn_zero union all select * from c_trip_zero union all select * from c_shares
  union all select * from c_ledger_match union all select * from c_orphans union all select * from c_people union all select * from c_same_currency
  union all select * from c_owner union all select * from c_provisional union all select * from c_history union all select * from c_claims union all select * from c_cards union all select * from c_plan union all select * from c_files union all select * from c_stamp union all select * from c_drive union all select * from c_guest union all select * from c_v14 union all select * from c_v15 union all select * from c_v16 union all select * from c_ops
  union all select * from c_counts union all select * from c_activity
)
select status, check_name as "check", detail
from report
order by case status when 'FAIL' then 0 when 'WARN' then 1 when 'PASS' then 2 else 3 end, check_name;
