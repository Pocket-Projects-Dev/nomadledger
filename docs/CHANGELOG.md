# Changelog

## v2 · 30 Nov 2026

**Run first:** `database/migrations/004_budgets_fx_cost_sync_order.sql` in Supabase, then `database/health/health_check.sql` (expect no FAIL).
**Files to delete by hand:** none.

### Fixes
- Sync no longer marks changes "Not accepted" when the problem is temporary (migration not run, Supabase paused, a person or trip not synced yet). Those wait and retry on their own; the sync sheet says why. Changes an older version marked "Not accepted" for these reasons are requeued automatically.
- One bad change no longer blocks or rejects the rest of a batch.
- If your sign-in expires with unsynced changes, you can sign in again from the sync sheet. Before, you were stuck: sign-in was unavailable and sign-out was blocked.
- Sync can no longer skip a change that commits late (migration 004 queues each owner's saves).
- Tapping Save twice no longer creates two expenses (also for payments, people and trips).
- Editing a trip no longer loses what you typed when a background sync arrives.
- Big amounts (lakhs) no longer overflow the balance card.
- Messages ("Saved", "Undo") now appear at the bottom and no longer cover the sync status.
- A foreign currency carried over from the last expense is highlighted so it isn't missed.
- "Rate to check" can now be resolved: one tap swaps offline rates for the official daily rate.
- Overpaying in Settle up shows a warning.
- WhatsApp requests carry a working link (WhatsApp doesn't make UPI links tappable).
- Sign-in: "Send a new code" with a countdown, and plain-English errors.
- iPhone: date fields no longer overflow; long-pressing Save no longer pops up the system menu.
- Screen readers read amounts as money (₹450.00), not raw numbers.
- The "Settled" stamp stays after reopening the trip; trips are sorted by latest activity.
- New share links use fully random ids.
- The app warns when the database is behind the app version.

### New
- **Insights tab:** spending by day (with your daily allowance line), by category, and each person's paid vs their share.
- **Budget and daily allowance:** set a trip budget; see what's left per remaining day, your pace, and when you're over.
- **What forex really cost:** type what your card actually charged on a foreign expense and NomadLedger shows the hidden markup against the official daily rate, per expense and for the trip.
- **Personal pay pages:** every friend gets their own link showing just what they owe, a one-tap UPI button and their share of each expense. The shared page asks "Who are you?".
- **Reminders:** a bell next to everyone who owes opens WhatsApp with a friendly message and their personal link; "Send everyone their amounts" shares one summary for the group chat.
- **Spreadsheet export:** the whole trip as a CSV (each person's share, payments, balances) that opens cleanly in Excel or Google Sheets. Works offline.
- **Edit history in plain words:** "Amount ₹1,000 → ₹1,200 · Paid by Asha → Bala".
- **Search and category filters** on the expense list.
- **Add several people at once:** "Bala, Chitra, Dev".
- Keyboard on a computer: **N** adds an expense, **/** searches.
- `database/health/health_check.sql`: 22 checks covering setup, security and money, reported as PASS, WARN or FAIL.
