-- NomadLedger · 004 · Budgets, card-markup tracking, gap-free sync, schema version
-- Run in Supabase → SQL Editor BEFORE uploading the app version that needs it.
-- Safe to run more than once. Older app versions keep working after it.
--
-- What this changes
--   1. trips.budget            optional trip budget, in the trip's currency (minor units)
--   2. expenses.fx_ref_rate    the official daily rate for the day, kept when you type what your
--                              card actually charged, so the app can show the hidden card markup
--   3. nl_apply_op             serialises each owner's writes, so sync can never skip a change
--                              that commits late; stores the two new fields
--   4. nl_schema_version()     lets the app check that the database is up to date

alter table public.trips    add column if not exists budget bigint
  check (budget is null or (budget > 0 and budget < 9000000000000000));
alter table public.expenses add column if not exists fx_ref_rate numeric(24,12)
  check (fx_ref_rate is null or fx_ref_rate > 0);

create or replace function public.nl_apply_op(p_op jsonb, p_entries jsonb default '[]'::jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_op_id    uuid    := (p_op->>'opId')::uuid;
  v_entity   text    := p_op->>'entity';
  v_id       uuid    := (p_op->>'entityId')::uuid;
  v_base     integer := coalesce((p_op->>'baseVersion')::integer, 0);
  v_deleted  boolean := coalesce((p_op->>'deleted')::boolean, false);
  d          jsonb   := p_op->'data';
  v_cur      integer;
  v_new      integer;
  v_trip     uuid;
  v_row      jsonb;
  v_prev     jsonb;
  v_result   jsonb;
  v_txn      uuid;
  v_lookup   uuid;
  v_owner    uuid;
begin
  if auth.uid() is null then
    raise exception 'Not signed in' using errcode = '28000';
  end if;

  -- Serialise every write to one owner's trips. Rows then get their server_seq in commit
  -- order, so a device pulling "everything after seq N" can never skip a late commit.
  v_lookup := case v_entity
    when 'trip' then v_id
    when 'member' then coalesce((select trip_id from members where id = v_id), (d->>'tripId')::uuid)
    when 'expense' then coalesce((select trip_id from expenses where id = v_id), (d->>'tripId')::uuid)
    when 'settlement' then coalesce((select trip_id from settlements where id = v_id), (d->>'tripId')::uuid)
    else null end;
  v_owner := coalesce((select owner_id from trips where id = v_lookup), auth.uid());
  perform pg_advisory_xact_lock(1853, hashtext(v_owner::text));

  -- Already applied? Return the original result.
  select result into v_prev from sync_ops where op_id = v_op_id;
  if found then
    return v_prev || jsonb_build_object('status', 'duplicate');
  end if;

  ---------------------------------------------------------------- trip
  if v_entity = 'trip' then
    select version into v_cur from trips where id = v_id for update;
    if not found then
      v_new := 1;
      begin
        insert into trips as t (id, owner_id, name, emoji, base_currency, start_date, end_date, simplify_debts, share_token, budget, version, deleted)
        values (v_id, auth.uid(), d->>'name', coalesce(d->>'emoji', '🧳'), d->>'baseCurrency',
                nullif(d->>'startDate', '')::date, nullif(d->>'endDate', '')::date,
                coalesce((d->>'simplifyDebts')::boolean, true), nullif(d->>'shareToken', '')::uuid,
                nullif(d->>'budget', '')::bigint, v_new, v_deleted)
        returning to_jsonb(t) into v_row;
      exception when unique_violation then
        -- The id (or share link) already exists and isn't visible to this user.
        return jsonb_build_object('status', 'rejected', 'error', 'Not allowed');
      end;
    else
      if v_cur <> v_base then
        select to_jsonb(t) into v_row from trips t where id = v_id;
        return jsonb_build_object('status', 'conflict', 'version', v_cur, 'row', v_row);
      end if;
      v_new := v_cur + 1;
      begin
      update trips as t set
        name = d->>'name',
        emoji = coalesce(d->>'emoji', '🧳'),
        -- Base currency is fixed once expenses exist; changing it would restate every balance.
        base_currency = case when exists (select 1 from expenses e where e.trip_id = v_id and not e.deleted)
                             then t.base_currency else d->>'baseCurrency' end,
        start_date = nullif(d->>'startDate', '')::date,
        end_date = nullif(d->>'endDate', '')::date,
        simplify_debts = coalesce((d->>'simplifyDebts')::boolean, true),
        share_token = nullif(d->>'shareToken', '')::uuid,
        -- Older app versions don't send a budget; leave it alone rather than wipe it.
        budget = case when d ? 'budget' then nullif(d->>'budget', '')::bigint else t.budget end,
        version = v_new,
        deleted = v_deleted
      where t.id = v_id
      returning to_jsonb(t) into v_row;
      exception when unique_violation then
        return jsonb_build_object('status', 'rejected', 'error', 'That share link is already in use. Turn the link off and create a new one.');
      end;
    end if;
    v_trip := v_id;

  ---------------------------------------------------------------- member
  elsif v_entity = 'member' then
    select version, trip_id into v_cur, v_trip from members where id = v_id for update;
    if not found then
      v_trip := (d->>'tripId')::uuid;
      if not nl_owns_trip(v_trip) then
        return jsonb_build_object('status', 'rejected', 'error', 'Trip not found');
      end if;
      v_new := 1;
      insert into members as m (id, trip_id, display_name, upi_id, is_owner, version, deleted)
      values (v_id, v_trip, d->>'displayName', nullif(d->>'upiId', ''), coalesce((d->>'isOwner')::boolean, false), v_new, v_deleted)
      returning to_jsonb(m) into v_row;
    else
      if v_cur <> v_base then
        select to_jsonb(m) into v_row from members m where id = v_id;
        return jsonb_build_object('status', 'conflict', 'version', v_cur, 'row', v_row);
      end if;
      v_new := v_cur + 1;
      update members as m set
        display_name = d->>'displayName',
        upi_id = nullif(d->>'upiId', ''),
        version = v_new,
        deleted = case when m.is_owner then false else v_deleted end
      where m.id = v_id
      returning to_jsonb(m) into v_row;
    end if;

  ---------------------------------------------------------------- expense
  elsif v_entity = 'expense' then
    select version, trip_id into v_cur, v_trip from expenses where id = v_id for update;
    if not found then
      v_trip := (d->>'tripId')::uuid;
      if not nl_owns_trip(v_trip) then
        return jsonb_build_object('status', 'rejected', 'error', 'Trip not found');
      end if;
      v_new := 1;
      insert into expenses as e (id, trip_id, title, category, local_date, original_amount, original_currency,
                                 fx_rate, fx_rate_date, fx_method, fx_ref_rate, base_amount, payer_member_id, split, shares, notes, version, deleted)
      values (v_id, v_trip, d->>'title', coalesce(d->>'category', 'other'), (d->>'localDate')::date,
              (d->>'originalAmount')::bigint, d->>'originalCurrency', (d->>'fxRate')::numeric,
              nullif(d->>'fxRateDate', '')::date, d->>'fxMethod', nullif(d->>'fxRefRate', '')::numeric,
              (d->>'baseAmount')::bigint, (d->>'payerMemberId')::uuid, d->'split', d->'shares',
              nullif(d->>'notes', ''), v_new, v_deleted)
      returning to_jsonb(e) into v_row;
    else
      if v_cur <> v_base then
        select to_jsonb(e) into v_row from expenses e where id = v_id;
        return jsonb_build_object('status', 'conflict', 'version', v_cur, 'row', v_row);
      end if;
      v_new := v_cur + 1;
      update expenses as e set
        title = d->>'title',
        category = coalesce(d->>'category', 'other'),
        local_date = (d->>'localDate')::date,
        original_amount = (d->>'originalAmount')::bigint,
        original_currency = d->>'originalCurrency',
        fx_rate = (d->>'fxRate')::numeric,
        fx_rate_date = nullif(d->>'fxRateDate', '')::date,
        fx_method = d->>'fxMethod',
        fx_ref_rate = case when d ? 'fxRefRate' then nullif(d->>'fxRefRate', '')::numeric else e.fx_ref_rate end,
        base_amount = (d->>'baseAmount')::bigint,
        payer_member_id = (d->>'payerMemberId')::uuid,
        split = d->'split',
        shares = d->'shares',
        notes = nullif(d->>'notes', ''),
        version = v_new,
        deleted = v_deleted
      where e.id = v_id
      returning to_jsonb(e) into v_row;
    end if;

  ---------------------------------------------------------------- settlement
  elsif v_entity = 'settlement' then
    select version, trip_id into v_cur, v_trip from settlements where id = v_id for update;
    if not found then
      v_trip := (d->>'tripId')::uuid;
      if not nl_owns_trip(v_trip) then
        return jsonb_build_object('status', 'rejected', 'error', 'Trip not found');
      end if;
      v_new := 1;
      insert into settlements as s (id, trip_id, from_member_id, to_member_id, amount, method, note, local_date, version, deleted)
      values (v_id, v_trip, (d->>'fromMemberId')::uuid, (d->>'toMemberId')::uuid, (d->>'amount')::bigint,
              d->>'method', nullif(d->>'note', ''), (d->>'localDate')::date, v_new, v_deleted)
      returning to_jsonb(s) into v_row;
    else
      if v_cur <> v_base then
        select to_jsonb(s) into v_row from settlements s where id = v_id;
        return jsonb_build_object('status', 'conflict', 'version', v_cur, 'row', v_row);
      end if;
      v_new := v_cur + 1;
      update settlements as s set
        from_member_id = (d->>'fromMemberId')::uuid,
        to_member_id = (d->>'toMemberId')::uuid,
        amount = (d->>'amount')::bigint,
        method = d->>'method',
        note = nullif(d->>'note', ''),
        local_date = (d->>'localDate')::date,
        version = v_new,
        deleted = v_deleted
      where s.id = v_id
      returning to_jsonb(s) into v_row;
    end if;

  else
    return jsonb_build_object('status', 'rejected', 'error', 'Unknown entity');
  end if;

  -- Ledger: reverse whatever this expense/settlement currently contributes, then post the new entries.
  if v_entity in ('expense', 'settlement') then
    v_txn := gen_random_uuid();
    insert into ledger_entries (trip_id, txn_id, member_id, amount, source_entity, source_id, source_version, kind)
    select v_trip, v_txn, le.member_id, -sum(le.amount), v_entity, v_id, v_new, 'reversal'
    from ledger_entries le
    where le.source_id = v_id
    group by le.member_id
    having sum(le.amount) <> 0;

    if not v_deleted and jsonb_array_length(coalesce(p_entries, '[]'::jsonb)) > 0 then
      v_txn := gen_random_uuid();
      insert into ledger_entries (trip_id, txn_id, member_id, amount, source_entity, source_id, source_version, kind)
      select v_trip, v_txn, (x->>'memberId')::uuid, (x->>'amount')::bigint, v_entity, v_id, v_new, 'post'
      from jsonb_array_elements(p_entries) as x;
    end if;
  end if;

  insert into entity_history (trip_id, entity, entity_id, version, deleted, snapshot)
  values (v_trip, v_entity, v_id, v_new, v_deleted, v_row);

  v_result := jsonb_build_object('status', 'applied', 'version', v_new, 'row', v_row);
  insert into sync_ops (op_id, entity, entity_id, result) values (v_op_id, v_entity, v_id, v_result);
  return v_result;
end $$;

revoke all on function public.nl_apply_op(jsonb, jsonb) from public, anon;
grant execute on function public.nl_apply_op(jsonb, jsonb) to authenticated;

create or replace function public.nl_schema_version() returns integer
language sql immutable set search_path = public as $$ select 4 $$;
revoke all on function public.nl_schema_version() from public, anon;
grant execute on function public.nl_schema_version() to authenticated;
