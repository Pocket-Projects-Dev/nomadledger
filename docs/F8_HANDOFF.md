# F8 · Second organiser: built in v15

Status: **built** (v15). Database part is `database/migrations/015_organisers.sql`, optional: v15 runs exactly like v14.2 until it's run. See CHANGELOG v15 and DECISIONS (2026-12-09 rows).

## What was built
- `trip_organisers (trip_id, user_id, member_id, added_at)`; RLS on; owner and organisers may read; only server functions write (`nl_organiser_add`, `nl_organiser_remove`, `nl_organisers_list`, `nl_user_id_by_email`, all service-role only).
- `nl_owns_trip` includes organisers, so every rule and every write check in `nl_apply_op` / `nl_apply_plan_op` widens. New trips rules for organisers (select, update); creating a trip stays "you own what you create".
- Guards: `trips_guard` (only the owner deletes/restores the trip, changes the share link or the owner), `members_guard` (only the owner adds an owner member).
- `nl_can_manage` includes organisers (friends' expenses, votes); `nl_owner_vote` votes as the caller's own member.
- Pull: `nl_pull(p_cursors, p_limit)`, per-trip cursors, one snapshot, plus organiser rows and the list of visible trips. `/api/sync/pull?c=…` uses it and falls back to the v14 pull when it's missing.
- Claims inserted by the server take the owner lock (`claims_lock`).
- Server: `/api/organisers` (GET list for owner/organisers; POST add/remove for the owner).
- Client: `src/lib/organisers.ts` (`meOf`, `asViewer`, `ownsTrip`), `src/components/TripRole.tsx` (context), `src/components/Organisers.tsx` (card and "Organised by"), engine per-trip cursors and dropping lost trips (`src/lib/sync/engine.ts`, `src/lib/sync/cursors.ts`).

## Tests
- SQL `t015.sql` (test kit): access, guards, owner-only functions, removal, new-trip pull, the forced cursor interleaving with two live connections, and claims waiting for the lock.
- Unit `src/tests/v15.test.ts`: cursor maths, encoding, seeding, `meOf`/`asViewer`.
- Browser `s15_organiser.py`: owner adds, organiser signs in on a second profile, offline add + sync, owner sees it, both edit → conflict, organiser vote, server refusals, removal → refused sync and trip gone. Full v14 suite re-run.

## Not done / known limits
- An organiser can't see the email they were added with; to change it, remove and add again.
- The removal note shows in the sync panel; the pill reads "Synced · check setup".
- Realtime isn't subscribed to `trip_organisers`; a new organiser's phone sees the trip on its first sync after sign-in (immediately).
