# Changelog

## v8 · 8 Dec 2026 · Trip plan

**Run first:** `database/migrations/010_trip_plan.sql` in Supabase, then `database/health/health_check.sql` (expect "version 10" and no FAIL).
**Files to delete by hand:** none.

### New: a Plan tab on every trip
- **Itinerary.** Stops with dates and nights, where you're staying, and places to see grouped by area.
  - Tick a place when the group's done it; anyone's tick counts, and unticking clears it for everyone.
  - Each place has a map link. Each stay has Call host, Map and Details.
  - The stop you're in today is marked **Now**.
- **Packing.** A list with three kinds of item:
  - **Everyone** packs their own (passport, towel). Each person ticks their own, and you see 4/11 at a glance.
  - **One for all** (adapter, hair dryer): pick who's bringing it, or a friend ticks "I'm bringing it".
  - **Some people** (wax strips for Harish and you).
  - A meter shows how much you've packed, and tips like "Pack light" sit on top.
- **Docs & stays.** Insurance, visa notes and every booking in one place, with links to files in Google Drive.
- **Import a plan file.** One file brings in the whole plan and offers to add anyone not yet on the trip. `docs/plans/sri-lanka-2026.json` is the Sri Lanka trip: 3 stops, 25 places, 3 Airbnbs, 19 packing items, insurance and ETA.
- Works offline like everything else, and syncs when you're back.

### Friends
- **Friends see the plan on their link and can join in.** On their own page they can:
  - tick off places;
  - tick their own packing;
  - add places, ideas and things to pack, which show "added by Harish" in your app.
- **Their phone remembers them.** After a friend opens their personal link once, even the group link opens their own page. "Not Harish? Switch" changes it.
- **Add to Home Screen** on a friend's page opens their own page.
- **No signal?** A friend's page opens from the last copy they loaded and says so. Ticks need signal and say so if they didn't go through.
- **People → Send each person their own link:** one WhatsApp button per friend, with their own link inside.

### Changed
- Trip tabs are now Expenses · Plan · Balances · Insights · People. The people count moved off the tab to make room.
- Backups include the plan.

## v7 · 30 Nov 2026 · Forex fee per card

**Run first:** `database/migrations/009_card_forex_fee.sql` in Supabase, then `database/health/health_check.sql` (expect "version 9" and no FAIL).
**Files to delete by hand:** none.

- **Forex fee on any card.** When adding or editing a card, set its foreign-transaction fee, for example 3.5%. Tick **Add 18% GST on the fee** for Indian cards and 3.5% becomes 4.13%.
- **Foreign spends on that card** use the official daily rate plus the fee, so the rupee amount matches what the bank debits. The form says "Includes HDFC Regalia's 4.13% forex fee".
  - Typing what the card actually charged, or your own rate, still overrides it.
  - A forex card's load rate from top-ups still takes priority for spends in its own currency.
- **Offline:** the fee is applied to the saved rate, and "Use official rates" later swaps in the official rate plus the fee.
- **Insights → What forex really cost → By card** now shows each card's fee as markup, so you can see which card is cheapest to use abroad.
- Quick add and statement import apply the fee too.

## v6 · 30 Nov 2026 · Cards and how you paid

**Run first:** `database/migrations/008_card_types.sql` in Supabase, then `database/health/health_check.sql` (expect "version 8" and no FAIL).
**Files to delete by hand:** none.

### New
- **Any card, not just a pooled one.** Under Balances, **Add a card**:
  - choose Debit, Credit or Forex, then its name, last 4 digits (optional), owner and currency;
  - existing cards become Debit cards automatically.
- **Only the last 4 digits are ever stored.** The form keeps at most 4 digits, and the database refuses anything else. Full card numbers, expiry dates and CVVs are never asked for or kept.
- **"Paid with" on every expense.** After choosing who paid, pick Cash, UPI or one of their cards.
  - The list then reads like "You paid with HDFC Regalia ••4417" or "Bala paid cash".
  - Switching who paid drops a card that isn't theirs.
  - The next expense remembers how you paid.
- **Top-ups for debit and forex cards only.** Credit cards can't be topped up, and the server enforces it. A credit card shows what was spent on it.
- **Forex markup by card** in Insights: which card cost you the most in markups.
- **Quick add** understands `cash`, `upi` and `card`. `card` means the payer's own card: `museum 25 card paid by bala` uses Bala's card in its currency.

## v5 · 30 Nov 2026 · "Boosted"

**Run first:** `database/migrations/007_close_trip.sql` in Supabase, then `database/health/health_check.sql` (expect "version 7" and no FAIL).
**Files to delete by hand:** none.

### New
- **Quick add.** A box at the top of Expenses takes one line: `dinner 2400 all`, `ferry $30 card`, `taxi 600 bala chitra paid by dev`, `hotel 1.5k`. It shows what it understood before you add it, adds instantly with Undo, works offline, and costs nothing (no AI). A foreign currency is highlighted so it can't slip through.
- **Close the trip** (trip menu, top right). Closing:
  - stops new expenses;
  - shares leftover card money that was converted back at a loss;
  - sends everyone their amounts in one go;
  - turns the trip into a **settle-up board** showing who has paid, who says they've paid, and who needs a nudge (after 3 days, then weekly).
  Reopen any time.
- **Import from a statement** (trip menu). Paste transactions from your card app, bank statement or a CSV. It finds dates, amounts and descriptions and guesses categories. Loads, refunds and anything already logged start unticked. Card spends use your load rate. Nothing leaves the phone.
- **Trip Wrapped** (trip menu). A shareable picture of the trip: total, per person, top category, biggest day and splurge, forex lost. Totals only, no names or debts.
- **Split by items.** In the expense form, list what each person had. Tax, tip or service is shared in proportion, and it's saved as exact amounts that always add up.

### UI and UX
- Category colours on every expense, so the list scans at a glance.
- A setup checklist on new trips: add people, set up a card, log the first expense.
- The trip menu replaces the edit button: Edit, Import, Trip Wrapped, Close or Reopen.
- The install prompt is one compact line.
- Closed trips say "Closed · settling up" on the trip card, and + asks before reopening.

## v4 · 30 Nov 2026

**Run first:** `database/migrations/006_shared_cards.sql` in Supabase, then `database/health/health_check.sql` (expect "version 6" and no FAIL).
**Files to delete by hand:** none.

### New: shared cards (pooled money)
- **Set up a card** under Balances: name, who holds it, and its currency (for example your international debit card in USD).
- **Top-ups:** record who put money on it, what they paid in rupees and, optionally, what arrived on the card in its currency. A friend's top-up counts as money given to the card's holder; the holder's own top-up moves nothing between people.
- **Pay with the card:** the card appears first under "Paid by" when adding an expense, and the next expense remembers it. A card spend counts as paid by the holder. Spends in the card's currency use your real load rate (worked out from top-ups) instead of the market rate, and the markup against the official rate still shows.
- **What's left:** the card shows what's left in rupees and roughly in its own currency, who put in what, and warns when it's running low. The Expenses tab shows a one-line card balance.
- **Settling up** needs nothing new: leftover card money is with the holder, so balances already say who owes whom. Friends pay through their personal page (UPI button, QR code, "I've paid").
- Friends' pages show the card: total put in, spent, left, and what they put in.
- Spreadsheet export lists top-ups and names the card as payer; backups include cards and top-ups.
- Health check: checks top-ups against the ledger and that every card spend is paid by the card's holder.

### Fixes
- The "Already paid?" amount box on friends' pages no longer collapses.

## v3 · 30 Nov 2026

**Run first:** `database/migrations/005_payment_claims.sql` in Supabase, then `database/health/health_check.sql` (expect no FAIL; it now looks for version 5).
**One-time setting:** GitHub repo → Settings → Secrets and variables → Actions → **Variables** → New repository variable `APP_URL` = your app's address (for example `https://nomadledger.in`, no trailing slash). Then Actions → "Keep Supabase awake" → **Run workflow** once to check it goes green.
**Files to delete by hand:** none.

### New
- **"I've paid" from a friend's page.** Under what they owe, friends can mark a payment as made (amount and how). It never changes balances by itself: it shows up in the app as "Did this arrive?" with **It arrived** (records the payment) or **Not received**, both with Undo. The trip list and Balances tab show how many are waiting. Claims must match a real debt, can't exceed it, and are rate-limited, so a leaked link can't flood you.
- **Keep Supabase awake.** A free GitHub Action pings the app every two days, so the free database never pauses mid-trip. Needs the `APP_URL` variable above.
- **Backup and restore.** Settings → Backup → **Download** saves every trip as one file to keep in Drive or email. **Restore** puts it back on the phone and sends it to the server again; anything changed since comes to you for review, never silently overwritten. Damaged or wrong files are refused before anything changes.
- Health check: covers the new claims table and flags a confirmed claim whose payment is missing.

### Fixes
- Messages no longer cover a sheet's buttons while it's open.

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
