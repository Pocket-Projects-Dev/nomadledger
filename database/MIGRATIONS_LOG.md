# Migrations log

Vercel deploys code automatically. It does **not** change the database. Every file in `database/migrations/` must be run once, in number order, in Supabase → SQL Editor, before the code that needs it goes live.

Tick each one here (edit this file on GitHub) after you run it in production.

| File | What it does | Run in production |
| --- | --- | --- |
| 001_schema.sql | Tables, ledger, zero-sum and insert-only rules | [ ] |
| 002_security.sql | Row Level Security, grants, realtime | [ ] |
| 003_sync_function.sql | The atomic sync function devices call | [ ] |
| 004_budgets_fx_cost_sync_order.sql | Trip budgets, card-markup rate, gap-free sync, schema version | [ ] |
| 005_payment_claims.sql | Friends' "I've paid" claims that you confirm | [ ] |
| 006_shared_cards.sql | Shared cards (pooled money) and their top-ups | [ ] |
| 007_close_trip.sql | Closing and reopening a trip | [ ] |
| 008_card_types.sql | Card types (debit, credit, forex), last 4 digits only, how each spend was paid | [ ] |
| 009_card_forex_fee.sql | Forex fee per card (with optional GST) | [ ] |
| 010_trip_plan.sql | Trip plan (itinerary, stays, packing, documents), ticks, and the server-only function friends' pages use to tick and add | [ ] |
| 011_plan_files_pins.sql | Plan files (private trip-files bucket and owner-only file rules), map pins, resendable friend adds, and the live-refresh stamp | [ ] |
| 012_drive_sync.sql | Google Drive sync: server-only tables for the encrypted Drive permission and the file map (no access rules, no grants to signed-in or signed-out users) (unused since v13; leave it) | [ ] |
| 013_guest_sign_in.sql | Friends' sign-in by date of birth: a server-only table of keyed fingerprints (never dates), wrong-try limits, sign-out everywhere | [ ] |
| 014_friends_v14.sql | Friends' expense requests (owner approves), 👍 votes on ideas, saved Sinhala/Tamil address translations. All server-only (no access rules, no grants); the friends' live-refresh stamp now includes requests and votes | [ ] |
| 015_organisers.sql | **Optional** (v15 runs without it; not running it is the off switch). Organisers: trip_organisers (owner and organisers read; server writes only), nl_owns_trip includes organisers, trips read/update rules for organisers, guards so only the owner deletes the trip, changes its link or owner, or adds an owner member; nl_can_manage / nl_owner_vote for organisers; server-only nl_organiser_add / _remove / nl_organisers_list / nl_user_id_by_email; nl_pull (per-trip cursors, one snapshot); claims take the owner lock. Schema 15 | [ ] |

Rules for future changes: never edit a file that has already been run. Add a new numbered file (004_..., 005_...) instead.

## Health check

Run `database/health/health_check.sql` in the SQL Editor after every migration, before every trip, and whenever numbers look odd. It changes nothing and returns one row per check:

- **FAIL**: needs fixing (the row says what to do)
- **WARN**: worth a look
- **PASS / INFO**: fine

`database/health/maintenance.sql` is optional housekeeping; you never have to run it.
| 016_couples.sql | **Optional** (v17 runs without it). Couples: trip_couples, couple_members (one couple per person per trip), couple_items; all server-only. Functions (service role only): nl_account_member, nl_trip_by_token, nl_couples_list, nl_couple_pair, nl_couple_unpair, nl_couple_space, nl_couple_change. Schema 16 | [ ] |
