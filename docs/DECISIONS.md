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
| 2026-11-30 | Sync results are applied, conflict, rejected, or **retry**; database outages halt the batch | A temporary problem must never strand offline work as "Not accepted" |
| 2026-11-30 | Each owner's writes are serialised with an advisory lock in `nl_apply_op` | Sequence numbers then follow commit order, so pulling by cursor can't skip a late commit |
| 2026-11-30 | Store the official daily rate (`fx_ref_rate`) beside card-derived rates | Makes the hidden forex markup measurable, the third product wedge |
| 2026-11-30 | Personal guest pages via `?p=<memberId>` on the existing share link | Each friend sees just their amount without accounts; no new secrets to manage |
| 2026-11-30 | Rate refreshes only on a tap, never automatically | Balances never change underneath you |
| 2026-11-30 | Friends confirming payments deferred | Needs friend accounts and makes friends a second writer; do it after the first real trip |
| 2026-11-30 | Updates delivered as a full project zip, committed from vscode.dev | Source Control shows exactly what changed and can delete files; no terminal |
| 2026-11-30 | Friends' "I've paid" are claims the owner confirms, inserted only by the server after validation | Closes the settle-up loop without friend accounts and without friends ever writing money |
| 2026-11-30 | Keep-alive via a scheduled GitHub Action calling /api/ping | Free, no new service; stops the free database pausing mid-trip |
| 2026-11-30 | Backups are a JSON file the owner keeps; restore re-sends everything and lets the server reconcile | Protects against losing both the phone and the free-tier database, with no silent overwrites |
| 2026-11-30 | Several payers on one expense and receipt photos deferred to their own release | Several payers changes how the ledger posts; photos add file storage. Both deserve their own tested release |
| 2026-11-30 | Split by items is a form on top of exact amounts | Covers "who had what" bills without changing the ledger or the sync contract |
| 2026-11-30 | Quick add and statement import are fixed-grammar parsers on the phone | Offline, free, predictable; you always see what was understood before it's saved |
| 2026-11-30 | Closing a trip is a synced flag (trips.closed_at); leftover conversion loss is an ordinary shared expense | Nothing new for the ledger; the close is reversible |
| 2026-11-30 | Trip Wrapped shows totals only | Safe to post publicly; nobody's debts in a picture |
| 2026-11-30 | Cards store only type, name, owner, currency and the last 4 digits (checked in the database) | Keeps the app out of PCI DSS scope; last 4 is enough to tell cards apart |
| 2026-11-30 | A card spend is always paid by the card's owner; "Paid with" lists only the payer's cards | One rule for balances, whoever's card it is |
| 2026-11-30 | Credit cards can't be topped up (enforced on the server) | A top-up to a credit card would be a bill payment, not pooled money |
| 2026-11-30 | Card forex fee stored as basis points with GST folded in; foreign spends use official rate × (1 + fee) | Matches the bank debit; the official rate is kept beside it so the fee shows as markup |
| 2026-11-30 | Rate priority: your typed rate or charged amount, then a forex card's load rate, then official rate + card fee, then the official rate | The most specific evidence of what the money really cost wins |
| 2026-11-30 | Shared card = a holder plus top-ups. A friend's top-up posts like a payment to the holder; card spends are expenses paid by the holder | Pooled money without changing the split model; leftover card money is simply with the holder, so normal settle-up covers it |
| 2026-11-30 | Card spends in the card's currency default to the load rate worked out from top-ups | That's what the money actually cost; the official rate is still kept to show the markup |
| 2026-11-30 | Card holder and currency are fixed once it has top-ups (enforced on the server) | Changing them later would silently change the meaning of every top-up |
| 2026-12-08 | The plan has its own tables and sync function (nl_apply_plan_op), separate from the money function | Plan changes can never touch the ledger; shipped days before a trip, the money path stays exactly as tested |
| 2026-12-08 | Friends tick and add through one server-only database function (nl_guest_plan), reached only through the trip's share link | Friends need no account; the function re-checks the trip, the person and the item, and limits adds to 40 an hour |
| 2026-12-08 | A tick is one row per item per person, last write wins, with an id derived from item + person | The same tick from the app and from a friend's page can't duplicate; packing stays personal |
| 2026-12-08 | Group items (places, ideas) are done when anyone ticks; unticking clears them for everyone | Matches how a group thinks: "we did Lotus Tower" |
| 2026-12-08 | No passport numbers, dates of birth or ID numbers in the plan; link to files in Drive instead | Anyone with the trip link sees the plan; a Drive link only opens for people the file is shared with |
| 2026-12-08 | Friends log in by opening their personal link, remembered on their phone by a cookie; not by date of birth | A date of birth isn't secret (it's on the insurance and ETA PDFs) and there are only about 15,000 possible ones; personal links are unguessable and need no typing |
| 2026-12-08 | Friends' pages are saved for offline by the service worker: network first, last copy when there's no signal | Host numbers and addresses must open with no roaming data |
| 2026-12-08 | Plan files go in a private Supabase Storage bucket; owners read with their sign-in, friends only through the app's server after the share link and (for private documents) their personal key are checked | No public file links ever exist; a leaked trip link doesn't leak passports |
| 2026-12-08 | Personal links carry a key: HMAC(server secret, share token + person). Turning the share link off and on changes every key | Picking a name on the group link must not open that person's ETA; no new table or column needed |
| 2026-12-08 | Files open at real app addresses (not in-browser blobs); the service worker keeps a copy | Phones open PDFs natively; blob links fail in installed iPhone apps; copies make files work with no signal |
| 2026-12-08 | Files capped at 4 MB, PDF and photos only (no SVG) | Vercel passes about 4.5 MB through a function; SVG can carry scripts |
| 2026-12-08 | Place search uses OpenStreetMap (Nominatim) through the app's server, on submit only, cached, one request a second | Free, no key; follows its usage policy (no search-as-you-type, identify the app) |
| 2026-12-08 | No offline map tiles; an offline pin map plus the Google Maps app's own offline areas | OpenStreetMap forbids bulk tile downloads; a map library would change the pinned stack |
| 2026-12-08 | Friends' pages poll a change stamp every 8 seconds while open (nl_trip_stamp, server-only) and reload their data when it moves | Live without giving friends database access; costs one tiny query |
| 2026-12-08 | Friends' offline changes queue in localStorage; adds carry their own id so a resend can't duplicate | "Offline is fine, sync when back online" for friends, with no accounts |
| 2026-12-08 | Re-importing a plan file merges by kind + name + stop, never wipes typed values, never brings back removed items | Safe to re-import an updated file |
| 2026-12-08 | Map previews use Google: the Maps Embed API when a key is set, Google's keyless embed when not, OpenStreetMap behind a switch (NEXT_PUBLIC_MAP_PROVIDER=osm) | Everyone already uses Google Maps on the trip; the keyless embed works with zero setup, the key makes it documented, and the switch is a no-code way back if Google breaks the keyless one |
| 2026-12-08 | Keyed maps send only the site's origin (strict-origin); keyless and OpenStreetMap maps send no referrer | A website-restricted key needs the origin; the path never leaves, because friends' links carry the share token |
| 2026-12-08 | The Map tab stays the drawn pin map; Google appears only for the pin you tap | A Google embed shows one marker; the drawing shows every pin and your GPS position, and works with no signal. Google's terms forbid caching its maps offline |
| 2026-12-08 | Place search stays on OpenStreetMap (Nominatim) | Google's place search API is billed per request and needs a server key; Nominatim is free and already in place |
| 2026-12-08 | Drive sync signs in as the owner with OAuth: drive.readonly (read the trip folder, including friends' files) + drive.file (write only what the app made) + openid email | Two-way sync needs to read files friends add; drive.file alone can't see them. drive.file keeps writes away from everything else in the owner's Drive |
| 2026-12-08 | The Google app is External, In production, unverified; the owner clicks through "Google hasn't verified this app" once | Testing status expires refresh tokens after 7 days, which would break sync mid-trip; verification for a restricted scope takes weeks and isn't needed for one user. Advisor's recorded position: against building this 4 days before the trip (token on a server, privacy blast radius); owner decided to go ahead behind a switch |
| 2026-12-08 | Drive sync is off unless GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET are set | Without them the app is exactly v10: no card, no calls to Google |
| 2026-12-08 | Privacy by folder, decided once when the card is made: Everyone/ → everyone; <Person>/ → only them (same personal-key model as Personal files); a top-level file named like an existing card → that card, keeping its lock; any other top-level file → owner only. Moving a file later doesn't change the lock | The folder is a choice people can see in Drive; never widening access by a later move is the safe default. Name matching only in the top folder, which only the owner can add to, so a friend can't attach a file to an everyone card |
| 2026-12-08 | Each person's folder is shared with them in Drive by the owner; the top folder is never shared | Sharing a person's folder lets them add their own files; sharing the top folder would expose every person's folder |
| 2026-12-08 | The app only writes a card's file into a person's folder when the card opens for exactly that person; everything else goes to Everyone/ (open to all) or the top folder (several people, or owner only) | A person's folder is shared with them, so anything put there is theirs to see |
| 2026-12-08 | Deletes never propagate, either way | A mistaken delete in Drive (or by a friend in their folder) can't remove a document from the app mid-trip, and the reverse |
| 2026-12-08 | Both sides changed since the last sync → Drive wins; the app's version is uploaded next to it as "<name> (app copy)" | One clear rule, and nothing is lost |
| 2026-12-08 | Refresh token stored encrypted (AES-256-GCM, key = HKDF of SUPABASE_SECRET_KEY) in a table with row level security on, no rules and no grants to signed-in or signed-out users | A database leak alone doesn't give the token away; no new secret to manage. Rotating the Supabase secret means reconnecting Drive once |
| 2026-12-08 | Cards from Drive are created and changed through nl_apply_plan_op with the owner's own sign-in, files uploaded to trip-files with the same sign-in; the secret-key client touches only the two Drive tables | Versions, conflict checks and sync numbers stay right, phones pull the cards like any other change, and row level security still applies to everything but the Drive tables |
| 2026-12-08 | A card made from a Drive file gets an id derived from the trip and the file; two syncs at once wait on a lock | A sync stopped half-way or run twice can't make two cards for one file |
| 2026-12-08 | Sync runs in rounds of about 6 files per call; the app calls again until done, and syncs by itself when Docs opens online and the last sync is over 10 minutes old | Stays inside a 60-second server function; no background jobs or cron needed |
