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
- Optional two-way Google Drive sync for documents: a folder per person, files friends drop in Drive show up as documents only they can open (off until you add the Google settings in Vercel). Each sync also keeps a Google Sheet of expenses and a backup file in your Drive
- Itinerary to calendar (each stay as a Google Calendar event, or the whole trip as one calendar file) and a Google Maps route for each area, nearest place first
- Shared cards: everyone tops up one card, spends come out of it, and balances still work out
- Quick add in one line, statement import, split by items, close-the-trip settle-up board, Trip Wrapped
- Your own backup file, and a free keep-alive so the database never pauses mid-trip

**To deploy, follow [SETUP_GUIDE.md](SETUP_GUIDE.md).** No terminal needed.

## What's where

| Path | What it is |
| --- | --- |
| `database/migrations/` | SQL to paste into Supabase, in number order |
| `database/health/` | Read-only health check to run in Supabase any time |
| `src/lib/money`, `src/lib/ledger` | Money maths and splitting (pure, tested) |
| `src/lib/sync` | Outbox rules, sync engine, shared contract |
| `src/lib/local` | The on-device database and every write the app makes |
| `src/app/api/sync` | The server end of sync |
| `src/lib/drive`, `src/app/api/drive` | Google Drive sync: sign-in, encrypted token, Drive calls, the sync rules (pure, tested) |
| `src/app/g/[token]` | The page friends see: balances, pay by UPI, and the trip plan |
| `src/components` | Screens |
| `public/sw.js` | Service worker that makes the app open offline |
| `docs/` | How to update (UPDATING.md), what changed (CHANGELOG.md), decisions, hidden-file backups |

## Checks

GitHub runs these on every change (see the Actions tab): money and ledger tests, a type check, and a production build.
