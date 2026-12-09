# F8 · Second organiser: handoff (not built in v14)

Status: **not started in code.** v14 ships F1–F7 on migration 014 only. F8 gets its own migration, `015_organisers.sql`, and its own release, so it can be run (or not) separately.

## Why it was held back
Redefining `nl_owns_trip` widens every access rule and every write in `nl_apply_op` in one statement. That is the right design, but it needs a full test pass on its own, with two signed-in browsers writing to the same trip.

## Findings from reading the code (9 Dec)
1. **Pull cursor risk.** `nl_apply_op` (004/005) takes `pg_advisory_xact_lock(1853, hashtext(trips.owner_id))`, so writes are serialised **per trip owner**. Sync numbers come from one global sequence, and devices pull "everything after my cursor" across every trip they can see. An organiser who also writes to *their own* trips commits under two different locks, so a commit with a lower number can land after one with a higher number, and that device's pull can skip it. Fix options, in order of preference: (a) pull per trip with a cursor per trip; (b) take a second lock keyed on the writer (`auth.uid()`) as well as the owner; (c) organisers can't own trips. Needs a test that forces the interleaving.
2. **trips policies use `owner_id = auth.uid()` directly** (002: `trips_select`, `trips_insert`, `trips_update`). Redefining `nl_owns_trip` doesn't cover them: 015 needs new policies (select/update for organisers; insert stays owner-only). Check `nl_apply_op`'s trip branch too: an organiser editing the trip's name or dates, or closing it, goes through it.
3. Storage policies (011) and claims (005) use `nl_owns_trip`, so they widen automatically. Decide whether an organiser may accept "I've paid" claims (probably yes).
4. Owner-only actions to keep owner-only: delete trip, turn off link / sign everyone out, organisers list, dates of birth (`nl_guest_access_*` check `trips.owner_id` directly; keep it that way).
5. v14's `nl_can_manage(p_user, p_trip)` is the single place for "may review friends' expenses and vote as the trip": redefine it in 015 to include organisers.
6. Client: ~49 `isOwner` uses in components. "Me" must become the signed-in user's member (`trip_organisers.member_id`), not `isOwner`. Search for `isOwner` and `"You"`.
7. Adding one: owner picks a member, types their email; the server (secret key) finds or creates the auth user with `auth.admin.createUser({ email, email_confirm: true })` (works with sign-ups off) and inserts the organiser row. They sign in with the email code. The test kit's mock needs `POST /auth/v1/admin/users`.

## Suggested 015 outline
```
create table trip_organisers (trip_id uuid references trips on delete cascade, user_id uuid references auth.users on delete cascade,
  member_id uuid references members on delete cascade, added_at timestamptz default now(), primary key (trip_id, user_id));
-- RLS on, select for the organiser and the owner, no direct writes (server function only)
create or replace function nl_owns_trip(t uuid) ... owner_id = auth.uid() or exists (select 1 from trip_organisers where trip_id = t and user_id = auth.uid())
-- new trips_select / trips_update policies for organisers
create or replace function nl_can_manage(...) -- include organisers
-- nl_organiser_add(p_owner, p_trip, p_member, p_user), nl_organiser_remove(...)
```
Test on a second browser profile with the full sync path, offline edits on both sides, and the interleaving in finding 1.
