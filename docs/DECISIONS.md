# Decisions

| Date | Decision | Why |
| --- | --- | --- |
| 2026-11-29 | Owner is the only writer; members are view-and-pay via a shared link | Removes nearly all sync conflicts, which is what makes full offline editing safe |
| 2026-11-29 | Local IndexedDB copy + one-record-per-entity outbox, hand-built (Dexie) | Single writer doesn't need a sync engine service; fewer moving parts and no extra cost |
| 2026-11-29 | Single page with hash routing (`/#/trip/<id>`) | Only one HTML page needs caching, so every screen opens offline |
| 2026-11-29 | Server recomputes every expense with the same `computeExpense` code the device uses | The server is the authority, but both sides always agree |
| 2026-11-29 | Postgres function `nl_apply_op` applies each change atomically with idempotency and version checks | A half-applied change can't exist; retries are safe |
| 2026-11-29 | Splits allocate the base-currency amount by weights (largest remainder, tie to smallest id) | Exact and deterministic; shares always sum to the total |
| 2026-11-29 | FX: Frankfurter v2 daily rates, no key; offline uses newest cached rate marked provisional | Free, 200+ currencies; offline never blocks a save |
| 2026-11-29 | Node's built-in test runner instead of Vitest | Vitest's dependency tree crashed npm's installer, which could also break Vercel installs |
| 2026-11-29 | System fonts, no web fonts | Nothing to download, instant paint offline |
| 2026-11-29 | Email sign-in by 6-digit code, magic link as fallback | On iPhone a magic link opens Safari, not the installed app, so the session would land in the wrong place |
| 2026-11-29 | Base currency locked once a trip has expenses (enforced in the database too) | Changing it would silently restate every balance |
| 2026-11-29 | Out of scope for this version: receipts, budgets, kitty, CSV export, business mode, member sign-in | Ship the core loop first; see the design doc's scope table |
