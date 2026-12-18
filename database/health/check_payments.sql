-- NomadLedger · payment check (v19) · READ-ONLY: changes nothing, safe to run any time.
--
-- Run it in Supabase → SQL Editor. It answers three questions for one trip:
--   1. Was any payment recorded twice? (same payer, receiver and amount within a day)
--   2. Does the server's own ledger agree with the expenses and payments? ("leak" check)
--   3. What does each person owe or get back? Compare with the app's Balances list.
-- Change 'sri lanka' below to check another trip (part of its name is enough).
-- Fix a double-recorded payment in the app (Balances → Payments recorded → bin icon), not here,
-- so every phone gets the change.

with params as (select '%sri lanka%'::text as trip_name),
t as (
  select tr.id, tr.name, tr.base_currency, tr.simplify_debts,
         case when tr.base_currency in ('BIF','CLP','DJF','GNF','ISK','JPY','KMF','KRW','PYG','RWF','UGX','UYI','VND','VUV','XAF','XOF','XPF') then 0
              when tr.base_currency in ('BHD','IQD','JOD','KWD','LYD','OMR','TND') then 3 else 2 end as exp
  from trips tr, params where tr.deleted = false and tr.name ilike params.trip_name
),
fmt as (select t.id as trip_id, t.base_currency as cur, power(10::numeric, t.exp) as div, t.exp from t),
m as (select mb.id, mb.trip_id, mb.display_name as name from members mb join t on t.id = mb.trip_id),
s as (select st.* from settlements st join t on t.id = st.trip_id where not st.deleted),
-- 1. payments that look recorded twice
dup as (
  select b.trip_id, b.id, b.created_at, b.amount, b.method, b.note, mf.name as payer, mt.name as payee,
         (select max(a.created_at) from s a
           where a.trip_id = b.trip_id and a.from_member_id = b.from_member_id and a.to_member_id = b.to_member_id
             and a.amount = b.amount and (a.created_at, a.id) < (b.created_at, b.id)
             and b.created_at - a.created_at <= interval '1 day') as earlier
  from s b join m mf on mf.id = b.from_member_id join m mt on mt.id = b.to_member_id
),
-- 2 and 3. balances from the rows (what the app computes) and from the server ledger
rows_bal as (
  select trip_id, member_id, sum(v) as v from (
    select e.trip_id, e.payer_member_id as member_id, e.base_amount as v from expenses e join t on t.id = e.trip_id where not e.deleted
    union all
    select e.trip_id, (x.key)::uuid, -(x.value)::bigint from expenses e join t on t.id = e.trip_id, jsonb_each_text(e.shares) x where not e.deleted
    union all select trip_id, from_member_id, amount from s
    union all select trip_id, to_member_id, -amount from s
    union all
    select tu.trip_id, tu.member_id, tu.amount from topups tu join wallets w on w.id = tu.wallet_id join t on t.id = tu.trip_id
      where not tu.deleted and tu.member_id <> w.holder_member_id
    union all
    select tu.trip_id, w.holder_member_id, -tu.amount from topups tu join wallets w on w.id = tu.wallet_id join t on t.id = tu.trip_id
      where not tu.deleted and tu.member_id <> w.holder_member_id
  ) z group by trip_id, member_id
),
ledger_bal as (
  select le.trip_id, le.member_id, sum(le.amount) as v from ledger_entries le join t on t.id = le.trip_id group by le.trip_id, le.member_id
),
cmp as (
  select m.trip_id, m.name, coalesce(r.v, 0) as rows_v, coalesce(l.v, 0) as ledger_v
  from m left join rows_bal r on r.trip_id = m.trip_id and r.member_id = m.id
         left join ledger_bal l on l.trip_id = m.trip_id and l.member_id = m.id
),
out as (
  select t.name as trip, 0 as section, 0 as ord,
         format('%s · settle in %s · fewest payments %s · %s expenses · %s payments recorded',
           t.name, t.base_currency, case when t.simplify_debts then 'ON' else 'off' end,
           (select count(*) from expenses e where e.trip_id = t.id and not e.deleted),
           (select count(*) from s where s.trip_id = t.id)) as detail
  from t
  union all
  select t.name, 1, row_number() over (order by d.created_at)::int,
         format('POSSIBLE DUPLICATE: %s paid %s %s %s on %s, same as one on %s (%s%s)',
           d.payer, d.payee, to_char(d.amount / f.div, 'FM999,999,999,990' || case when f.exp > 0 then '.' || repeat('0', f.exp) else '' end), f.cur,
           to_char(d.created_at at time zone 'Asia/Colombo', 'DD Mon HH24:MI'), to_char(d.earlier at time zone 'Asia/Colombo', 'DD Mon HH24:MI'),
           d.method, coalesce(' · ' || d.note, ''))
  from dup d join t on t.id = d.trip_id join fmt f on f.trip_id = d.trip_id where d.earlier is not null
  union all
  select t.name, 1, 0, 'No payment looks recorded twice.'
  from t where not exists (select 1 from dup d where d.trip_id = t.id and d.earlier is not null)
  union all
  select t.name, 2, 0,
         case when bool_and(c.rows_v = c.ledger_v) then format('Server ledger matches the expenses and payments for all %s people. Nothing leaked.', count(*))
              else format('Server ledger differs for %s of %s people (see below). The app uses the expenses and payments themselves.', count(*) filter (where c.rows_v <> c.ledger_v), count(*)) end
  from cmp c join t on t.id = c.trip_id group by t.name
  union all
  select t.name, 2, 1, format('Ledger differs: %s rows %s vs ledger %s', c.name, c.rows_v, c.ledger_v)
  from cmp c join t on t.id = c.trip_id where c.rows_v <> c.ledger_v
  union all
  select t.name, 3, row_number() over (partition by t.name order by c.rows_v, c.name)::int,
         format('%s %s %s %s', c.name,
           case when c.rows_v > 0 then 'gets back' when c.rows_v < 0 then 'owes' else 'is settled' end,
           case when c.rows_v = 0 then '' else to_char(abs(c.rows_v) / f.div, 'FM999,999,999,990' || case when f.exp > 0 then '.' || repeat('0', f.exp) else '' end) end,
           case when c.rows_v = 0 then '' else f.cur end)
  from cmp c join t on t.id = c.trip_id join fmt f on f.trip_id = c.trip_id
)
select section, detail from out order by trip, section, ord;
