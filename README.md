# NomadLedger

Trip expenses that work with no signal. You log what's spent, the app splits it, and friends settle up by UPI from a shared link.

- Works offline: every change saves on your phone first and syncs when the connection returns
- Equal, exact, percentage and share splits, in any currency, with daily exchange rates
- Fewest-payments settle-up, UPI links and QR codes, WhatsApp payment requests
- A double-entry ledger in the database that refuses anything that doesn't add up to zero
- Budgets with a daily allowance, spending insights, and the hidden cost of card and forex markups
- A personal pay page for every friend, WhatsApp reminders, and a spreadsheet export
- Friends mark "I've paid" from their page and you confirm it in one tap
- A trip plan: itinerary, stays with maps, packing list and documents (real PDFs and photos, some only for one person). Friends tick things off and add ideas from their link, offline too
- Search across the whole trip (works offline), plus OpenStreetMap place search; Google map previews (online); an offline pin map with your GPS position
- Live sync: friends' pages update by themselves; changes made with no signal send when they're back online
- Friends sign in by tapping their name and typing their date of birth once; checked on the server, wrong tries limited, and you can sign anyone out of every phone
- Itinerary to calendar (each stay as a Google Calendar event, or the whole trip as one calendar file) and a Google Maps route for each area, nearest place first
- Shared cards: everyone tops up one card, spends come out of it, and balances still work out
- Quick add in one line, statement import, split by items, close-the-trip settle-up board, Trip Wrapped
- Your own backup file, and a free keep-alive so the database never pauses mid-trip
- Friends add expenses from their page (offline too); you review and add them in one tap, so balances only change when you say so
- Scan a receipt or a GPay / PhonePe / Paytm screenshot to fill in an expense (Google Vision; never saves by itself)
- Drop ETAs, e-tickets, Airbnb confirmations and the insurance policy, even stapled in one PDF: the app splits and files them per person
- "Show the driver": a stay's address big in Sinhala and Tamil, with Call host and Google Maps, offline on friends' pages
- 👍 votes on ideas, a daily spend check-in in the evening, and a shareable trip recap

**To deploy, follow [SETUP_GUIDE.md](SETUP_GUIDE.md).** No terminal needed.

## What's where

| Path | What it is |
| --- | --- |
| `database/migrations/` | SQL to paste into Supabase, in number order |
| `database/health/` | Read-only checks to run in Supabase any time: `health_check.sql` (setup) and `check_payments.sql` (one trip's payments: duplicates, ledger, balances) |
| `src/lib/money`, `src/lib/ledger` | Money maths and splitting (pure, tested) |
| `src/lib/sync` | Outbox rules, sync engine, shared contract |
| `src/lib/local` | The on-device database and every write the app makes |
| `src/app/api/sync` | The server end of sync |
| `src/lib/scan`, `src/lib/docs`, `src/lib/google` | v14: receipt reader, document classifier (pure, tested) and the Google Vision/Translate calls (server only) |
| `src/lib/organisers.ts`, `src/lib/sync/cursors.ts`, `src/components/Organisers.tsx` | v15: organisers ("me" on a trip) and per-trip sync cursors; needs the optional migration 015 |
| `src/lib/share` | Friends' sign-in (date of birth, sign-in keys, personal links) and share messages |
| `src/app/g/[token]` | The page friends see: balances, pay by UPI, and the trip plan |
| `src/components` | Screens |
| `public/sw.js` | Service worker that makes the app open offline |
| `docs/` | How to update (UPDATING.md), what changed (CHANGELOG.md), decisions, hidden-file backups |

## Checks

GitHub runs these on every change (see the Actions tab): money and ledger tests, a type check, and a production build.
