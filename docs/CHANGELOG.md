# Changelog

## v20 · 19 Dec 2026 · Nobody who's owed money is asked to pay

**Run first:** nothing. No new SQL (001–016 unchanged; uses the couples from 016). **Files to delete by hand:** none. **Vercel:** nothing new. **Packages:** none; package-lock.json unchanged.

- Who pays whom is planned on what each person still owes or is owed right now, so only people who owe pay and only people who are owed receive. v19's "pass it on" lines (you paying Harish while others pay you) are gone.
- Partners pay each other first: if your partner (People → Couples) is owed money, you pay them, up to what they're owed.
- Otherwise you pay the person the expenses send you to, up to what they're still owed; anything left is matched in member order. Each step fills in a fixed order that payments can't change, so recording a payment on a line, in full or in part, still only shrinks that line. New or edited expenses still re-plan.
- Lines are listed by who receives, so everyone paying the same person sits together.
- Same plan everywhere: Balances, friends' pages, the "I've paid" check, reminders. The app keeps the trip's couples on the phone so the plan is the same offline.
- Paying more than a line: the other lines adjust to it.
## v19 · 18 Dec 2026 · Settle-up that stays put, and no money counted twice

**Run first:** nothing. No new SQL (001–016 unchanged). **Optional, read-only:** `database/health/check_payments.sql` (duplicates, server-ledger check, everyone's balance for one trip). **Files to delete by hand:** none. **Vercel:** nothing new. **Packages:** none; package-lock.json unchanged.

- **Fewest payments no longer reshuffles.** The plan is made from expenses and card top-ups only; each recorded payment, oldest first, only shrinks its own line. Paying a line, in full or in part, never changes anyone else's line. Before, the greedy match re-ran on what was left after every payment, so one person paying could move someone else to a different person or amount (each person's own balance never moved; who they were told to pay did). New or edited expenses still re-plan.
- Paying more than a line, or paying the wrong person: the extra is passed on (the person who got it pays whoever the payer still owes), any rest comes back. Only the payer's and receiver's lines change.
- The same plan is used everywhere: Balances, friends' pages, the "I've paid" check, reminders, Close the trip. First open after updating can show a different set of lines once; from then on they hold still.
- **A claim confirmed twice counts once.** "It arrived" checks and writes in one transaction, the payment's id comes from the claim's id (same on every phone, so you and an organiser confirming the same claim land on one record), and the buttons take one tap.
- **Double-recorded payments are caught:** recording the same people and amount again within a day warns first; Balances → Payments recorded flags "Recorded twice?" with the time of the other one (remove one with the bin); a claim matching a payment already recorded, or sent twice, says so. Payments now show the time and note.
- Balances themselves, expenses, nl_apply_op and the ledger are untouched.
## v18 · 12 Dec 2026 · Replace the itinerary from a plan file

**Run first:** nothing. No new SQL (001–016 unchanged). **Files to delete by hand:** none. **Vercel:** nothing new. **Packages:** none; package-lock.json unchanged.

- Plan → Import or update from a plan file now has **Replace the itinerary** (off by default, shown only when the trip already has a plan and the file leaves something out). Ticked, it removes stops, stays and places that aren't in the file, after adding and updating the rest. Packing, documents, ideas and notes are never removed this way. Removed items sync as normal deletions.
- `docs/plans/sri-lanka-itinerary-v18.json`: the updated Sri Lanka itinerary (7 days, 44 places grouped "Day 1 · Sat 12 Dec" … "Day 7 · Fri 18 Dec" under Colombo, Talpe and Mirissa, with times and notes in each place's name). Stays, hosts, pins, packing and documents are unchanged from the original file.
## v17 · 10 Dec 2026 · Couples: a private space for two

**Run first (optional):** `database/migrations/016_couples.sql`, then `database/health/health_check.sql` (expect "version 16" and "Security: couples (016)" PASS). Without it v17 runs exactly like v16.1. **Files to delete by hand:** none. **Vercel:** nothing new. **Packages:** none.

- People → **Couples** (owner and organisers): pick two people → **Pair them**. Unpair deletes that couple's space (it asks first).
- Plan → **Us** (only for people in a couple): a private checklist, grouped by sections such as days. Tick, rename (tap the text), remove, add under a section or a new one, **Paste a list** (a line starting with a day, like "Friday" or "Day 2 Sunday", or ending with ":" starts a section), **Untick all**.
- Only the two people see it: in the app (owner or organiser, as their own person) and on the trip link after date-of-birth sign-in. The owner can't open other couples' spaces.
- Needs signal to change; the last copy stays readable offline on that phone.

## v16.1 · 10 Dec 2026 · Trips deleted on the server leave phones

- A trip the server no longer has (for example, removed straight from Supabase) now leaves every phone at its next sync, with a note ("… no longer exists on the server"). Before, it stayed on the phone, and editing it could have recreated it on the server. Trips made on the phone and not yet synced are never touched. Needs migration 015 (per-trip sync); on schema 14 nothing changes.

## v16 · 10 Dec 2026 · Fixes from the live test

**Run first:** nothing. No new SQL (001–015 unchanged). **Files to delete by hand:** none. **Vercel:** nothing new. **Packages:** none; package-lock.json unchanged.

- Someone removed as organiser now sees "You're no longer an organiser" on the trip, instead of "Trip not found. It may have been deleted on another device". The sync pill reads "Synced · 1 note" for notes like this; "check setup" is kept for database warnings.
- Security headers on every page and API: no framing by other sites, nosniff, a referrer policy (personal links don't leak to other sites), HTTPS-only and a permissions policy. The content policy only covers framing, so maps, the service worker and Google calls are unaffected.
- Owner-only refusals (deleting the trip, the link, the owner) say what only the owner can do, instead of "belongs to a different account".
- New trip: if your name is still the one taken from your email, the sheet asks "Your name" (friends see it) and saves it to Settings.
- People → Friends' sign-in: "N signed in" refreshes when you come back to the app and every 30 seconds while it's open.
- A change for a trip you no longer have access to is refused straight away ("You no longer have access to this trip.") instead of waiting. A change whose trip simply hasn't synced yet still waits, as before.

## v15 · 9 Dec 2026 · Organisers (F8): someone else runs the trip with you

**Run first:** nothing is required. v15 runs exactly like v14.2 on a version-14 database.
**To turn organisers on (optional):** in Supabase → SQL Editor run `database/migrations/015_organisers.sql`, then `database/health/health_check.sql` (expect "version 15", "34 rules" and no FAIL). Not running it is the off switch.
**Files to delete by hand:** none. **Vercel:** nothing new (organisers use the existing `SUPABASE_SECRET_KEY`). **Packages:** none; package-lock.json unchanged.

### Organisers (with 015)
- People → **Organisers** (only you see it): pick a person, type their email, **Add organiser**. They sign in to the app on their own phone with that email and a code. Sign-ups can stay off: the server makes their account.
- An organiser gets the full app for that trip, offline too: expenses, payments, cards, the plan, ticks, confirming "I've paid", reviewing friends' expenses. Their votes are their own. "You" everywhere means them (their balance on the trip card, "paid by me", "Harish (you)").
- Their trip list marks it "You're an organiser"; People says "Organised by Kaarthik and you".
- Owner only, in the app and enforced by the database: deleting the trip, turning the link on or off, dates of birth (set, unlock, sign out everywhere), adding and removing organisers.
- **Remove** takes access away at once. At the organiser's next sync the trip leaves their phone, with anything they hadn't synced (the sync panel tells them why).
- Someone who is an organiser can't be removed from the trip until they're removed as organiser.

### Sync (with 015)
- Phones now keep one download cursor per trip, and the server reads everything at a single moment (`nl_pull`). This fixes a late change being skipped on a phone that sees two owners' trips, gives a new organiser the trip's whole history, and closes an older, rare gap where an expense and its history row could be seen apart.
- Friends' "I've paid" claims now wait for the owner's sync lock like every other write.
- Without 015 the pull is the v14 one, unchanged.

### Fixes
- Settings → Save keeps "you" up to date only in trips you own (on an organiser's phone it would otherwise have renamed the owner).

## v14.2 · 9 Dec 2026 · Google's own words on a refused key

**Run first:** nothing. **Files to delete by hand:** none. **Vercel:** nothing new.

- When Google refuses with 401/403 (a key or project problem), the message also carries Google's own sentence, shortened, with anything that looks like a key blanked. 400s still show only the code, because their wording can repeat parts of the request. Same line in Vercel → Logs.

## v14.1 · 9 Dec 2026 · Google errors say exactly what to fix

**Run first:** nothing (no SQL). **Files to delete by hand:** none. **Vercel:** nothing new.

- When Google refuses a scan or Drop documents, the message now names the API and Google's reason code and says what to change, e.g. "Cloud Vision API isn't enabled in the key's Google Cloud project… (Google said 403 SERVICE_DISABLED)" or "The key isn't allowed to use Cloud Vision API. Add it under the key's API restrictions." Before, every refusal said the same thing.
- The same line (API, status, reason code; never Google's message or anything from the image) goes to Vercel → Logs as `[google] …`.
- A photo Google can't read now says so, instead of "Couldn't read any text".

## v14 · 9 Dec 2026 · Friends add expenses, scan receipts, drop documents, driver card, votes, check-in, recap

**Run first, in Supabase → SQL Editor:** `database/migrations/014_friends_v14.sql`, then `database/health/health_check.sql` (expect "version 14" and no FAIL).
**Files to delete by hand:** none.
**Vercel:** add `GOOGLE_CLOUD_API_KEY` (server only, never `NEXT_PUBLIC_`), restricted to Cloud Vision API and Cloud Translation API; then redeploy. See SETUP_GUIDE, "Google Vision and Translation key". Without it, everything else works.
**New package:** pdf-lib 1.17.1 (approved; package-lock.json changes for it only).

### Friends add expenses, you approve (F1)
- Friend's page (signed in): **Paid for something? → Add an expense**: amount, currency, what for, kind, day, who paid (them by default), split with everyone or chosen people, a note, and **Scan receipt**. With no signal it waits on their phone and sends when they're back online; a resend can't make a second one.
- They see each one as **Waiting for you**, **Added ✓** or **Not added**.
- Your Expenses: **"2 expenses from friends to review"** → **Review & add** opens the normal expense form filled in (heading "Add Harish's expense"); saving it is what changes balances. **Not adding** declines it. Back on the list for the next one after each.
- A request becomes "added" once your saved expense reaches the server; until then it's hidden from the list, so it can't be added twice offline.

### Scan receipt or UPI screenshot (F4)
- Top of **Add expense** (new ones only) and in friends' form. Reads amount (grand total, net amount, amount due…; never the cash handed over or the change), currency (₹ → INR, LKR, $; "Rs" → the form's current currency), merchant or who a UPI payment went to, and the day. GPay, PhonePe and Paytm screenshots work. Fills the form; never saves by itself.

### Drop documents (F2)
- Plan → Docs → **Drop documents**: pick ETAs, e-tickets, Airbnb confirmations, the Acko policy, several in one PDF if you like. Each is split out (on your phone), named like the existing ones ("Sri Lanka ETA · Harish", "Flight ticket · Harsha"), locked to that person, and filed. Airbnb bookings go on their stay (Mirissa's 5 rooms as one file). Acko replaces the file on "Acko policy (PDF)" and keeps who can open it.
- Fix anything before filing: type, person, stay. Anything unrecognised is left for you to pick.
- Filing again replaces the file; it never makes a second card.
- An ETA's date of birth can set that friend's sign-in date: pre-ticked only for friends who don't have one yet.
- Google reads the files; the text stays on the server for that moment and is never stored or sent to your phone.

### "Show the driver" (F3)
- Every stay (your Plan and friends' pages): **Show driver** opens a full-screen card: the address big in Sinhala, then Tamil and English, **Call host** and **Open in Google Maps**. Marked "machine translated".
- Friends' pages carry the translations inside the page, so the saved copy shows them with no signal. Your app keeps them on your phone after the first look.

### Votes on ideas (F6)
- 👍 on every idea, on your Plan and friends' pages, with the count and who. Ideas sort by votes. Friends' votes queue offline like ticks.

### Daily spend check-in (F7)
- After 6 pm, top of Expenses (and friends' pages): "Today: ₹14,200 · 40% food · biggest: Dinner ₹4,800". Before noon it shows yesterday. Nothing between noon and 6 pm. In the trip's currency.

### Trip recap (F5)
- Insights → **Trip recap**: total, each on average, a day, top category, biggest expense, who paid most, places ticked off, packing done, as a 1080×1350 picture to share. Friends get a small **Trip so far** card with their own Share. Totals only, nobody's debts.

### Not in v14
- **F8, a second organiser.** Planned as its own migration (015) and release; see `docs/F8_HANDOFF.md`.

### Untouched
- Money code, the ledger, `computeExpense`, `nl_apply_op`, `nl_apply_plan_op`, `nl_guest_plan`, migrations 001–013 and the service worker.

## v13 · 9 Dec 2026 · Friends sign in with their date of birth, Drive removed, phone fixes

**Run first, in Supabase → SQL Editor:** `database/migrations/013_guest_sign_in.sql`, then `database/health/health_check.sql` (expect "version 13" and no FAIL).
**Files to delete by hand:** the `src/lib/drive` folder, the `src/app/api/drive` folder, `src/components/DriveCard.tsx`, `src/tests/drive.test.ts`.
**Vercel:** delete `GOOGLE_OAUTH_CLIENT_ID` and `GOOGLE_OAUTH_CLIENT_SECRET` (nothing reads them any more). Nothing new to add.

### Friends sign in with their date of birth
- The trip link now opens with **Who are you?** Friends tap their name and type their date of birth once (day/month/year, slashes added for them; iPhone's birthday autofill works too). Their phone remembers them: their share, packing, ticks and their own documents (ETAs, the Acko PDF).
- **People → Friends' sign-in**: type each friend's date (online). Shows who has signed in, when and on what phone; **Sign out everywhere**, **Unlock**, **Remove**.
- Dates are never stored as dates: the server keeps a keyed fingerprint (HMAC with the server's secret), in a table only the server can read. Never sent to any browser, never logged.
- Wrong tries per person: 4 free, then 15 minutes after each, locked after 10 until you unlock.
- Ticking and adding on friends' pages now needs a signed-in friend (before, anyone with the link could tick as anyone).
- Personal links you already sent keep working, without a date of birth. They've moved under **Personal links (optional)**.
- **Not you? Sign out** on a friend's page forgets them on that phone and deletes the page and files it saved for no-signal use.

### Google Drive sync removed
- The Drive card, its server routes and code are gone. Migration 012's tables stay (empty, unused); the health check says so.

### Phone fixes (see the audit in the delivery notes)
- Plan → Docs (yours and friends'): documents first (emergency numbers, insurance, ETA), stays and their maps after.
- Friend's page: **Pay now ↓** in the top card jumps to what they owe, past the plan.
- **Turn off link** asks first and says what it breaks.
- Text buttons that were meant to be green (or grey, or red) showed as plain black text app-wide, so they didn't look tappable. Fixed in one CSS line; sizes unchanged.
- Sign-in screen: the NomadLedger title no longer runs into "Works offline" on a 390 px phone.
- Copy: documents "open once they sign in with their date of birth" instead of "from their own link"; plan import says "Added 56 to the plan".

### Untouched
- Money code, the ledger, `nl_apply_op`, `nl_apply_plan_op`, migrations 001–012, the service worker and `package-lock.json`.

## v12 · 9 Dec 2026 · Calendar, area routes, Drive backups

**Run first:** nothing. No database change (still version 12).
**Files to delete by hand:** none.
**Vercel:** nothing new needed. Optional `NEXT_PUBLIC_SUPABASE_GOOGLE_LOGIN=1` only if you turn Google sign-in back on in Supabase.

### Sign-in
- "Continue with Google" is hidden (Google sign-in is off in Supabase, so it only led to an error). Email codes work as before. If Supabase ever says "provider is not enabled", the app now says so in plain words.

### Itinerary
- **Calendar** button on every stay: opens Google Calendar with the stay filled in, check-in to check-out times read from the stay's note, address, booking details and map link. On your Plan and friends' pages.
- **Add the trip to your calendar**: one calendar file with every stay (and stops with no stay as all-day), for Apple Calendar, Google Calendar or Outlook.
- **Route** on each area: Google Maps directions from the stay through that area's pinned places, nearest first. On your Plan and friends' pages.

### Google Drive
- After each sync, **Backups/** in the trip folder gets a **Google Sheet of the trip's expenses**, payments and balances, plus your **whole-account backup file**. Both are updated in place (Drive keeps old versions). Links on the Drive card. Backups/ is inside the top folder, so it's never shared.
- **Folders to share** now shows whose folder you've shared and how many files each person has added.

### Untouched
- Money code, the ledger, `nl_apply_op`, `nl_apply_plan_op`, migrations 001–012, the service worker and `package-lock.json`.

## v11 · 8 Dec 2026 · Google Drive sync

**Run first:** `database/migrations/012_drive_sync.sql` in Supabase, then `database/health/health_check.sql` (expect "version 12" and no FAIL).
**Files to delete by hand:** none.
**Setup:** Drive sync stays off until you add `GOOGLE_OAUTH_CLIENT_ID` and `GOOGLE_OAUTH_CLIENT_SECRET` in Vercel (SETUP_GUIDE, "Google Drive sync"). Until then nothing changes.

### Two-way Google Drive sync (Plan → Docs)
- A **Google Drive** card at the top of Docs: Connect, Connected as <email>, Open folder, Sync now, last synced, what didn't sync and why, a share link for each person's folder, Disconnect.
- Connecting makes `NomadLedger · <trip>/` with `Everyone/` and a folder per person (new people get theirs on the next sync).
- **Drive → app:** a new file becomes a document. Everyone/ opens for everyone; a person's folder for just them (same personal-link lock as Personal files); a top-level file named like an existing document attaches to it and keeps its lock; any other top-level file opens only for you. A file changed in Drive replaces the document's file.
- **App → Drive:** a document's file goes to the matching folder; a file you replace in the app updates the Drive copy (or adds "<name> (from app)" next to a friend's file).
- **Safety rules:** deletes never propagate either way; changed on both sides → Drive wins and the app's version is kept as "<name> (app copy)"; over 4 MB or not a PDF/photo → skipped with a reason; Google Docs, Sheets and Slides arrive as PDFs.
- Syncs by itself when you open Docs with signal and the last sync was over 10 minutes ago. Friends' pages are unchanged: they see synced documents like any other.

### Under the hood
- The Google permission is stored encrypted (AES-256-GCM) in a table only the app's server can read (row level security on, no rules, no grants). The health check confirms it.
- Documents from Drive are saved through the same `nl_apply_plan_op` your phone uses, with your sign-in, so versions and live sync work as usual. Money code, `nl_apply_op`, `nl_apply_plan_op` and migrations 001–011 are untouched.
- No new packages: Google sign-in and Drive use plain `fetch`; encryption uses Node's built-in crypto.
- A link ending in `#/trip/<id>/docs` opens the trip straight on Plan → Docs.

## v10 · 8 Dec 2026 · Google Maps

**Run first:** nothing. No SQL in this update.
**Files to delete by hand:** none.

### Map previews are Google Maps now
- Every small map (stays, the pin preview when you edit a place, friends' pages) shows Google Maps instead of OpenStreetMap. Tap it and Google Maps opens, as before.
- Still online only: Google doesn't allow keeping its maps for offline use. With no signal you get the same "needs signal" note, and Directions still hands off to the Google Maps app (download Sri Lanka in it before you fly).
- **No setup needed.** It uses Google's keyless embed out of the box. If you add a Maps Embed API key in Vercel (see SETUP_GUIDE, "Google map key"), it switches to Google's official, documented embed. Both are free.
- **Emergency switch:** if Google ever breaks the keyless map and you have no key, set `NEXT_PUBLIC_MAP_PROVIDER` to `osm` in Vercel and redeploy. Every preview goes back to OpenStreetMap.

### Map tab
- Tap a pin and, with signal, its Google street map appears under it. The drawn map stays the main view: it shows all your pins and where you are, with or without signal.

### Small things
- Search footer now says where things come from: place search is OpenStreetMap, maps and directions are Google.
- With a key, the map is told only your site's address (needed for the key's website rule), never the page path, so friends' share tokens never reach Google.

## v9 · 8 Dec 2026 · Documents, maps, search, live sync

**Run first:** `010_trip_plan.sql` if you haven't, then `database/migrations/011_plan_files_pins.sql` in Supabase, then `database/health/health_check.sql` (expect "version 11" and no FAIL).
**Files to delete by hand:** none.

### Documents you can open and download
- Attach a PDF or photo to any document or stay (up to 4 MB; big photos are shrunk). Files live in a private Supabase bucket; nobody gets a public link.
- **Who can open it:** everyone on the trip, or only some people. "Only some people" documents open only from that person's own link, never from picking their name on the group link.
- **Personal files:** pick everyone's ETAs at once. Each file is matched to a person by name (you confirm), and each opens only for them.
- **Save all:** files are kept on the phone, so they open with no signal. Same for friends.
- Phone numbers, emails and links inside notes are tappable. Adds an emergency-numbers document (police, ambulance, tourist police, Indian High Commission, Acko).

### Maps
- **Map pins:** paste any Google Maps link (including short maps.app.goo.gl links) or coordinates onto a stay or place.
- Each stay shows a small map, with Directions and Call host.
- **The whole route** opens Colombo → Talpe → Mirissa in Google Maps.
- **Offline map tab:** your stays and pinned places drawn on the phone, and **where you are** (GPS, no data needed), with the nearest places by distance and direction. For street maps offline, download the area in the Google Maps app.
- **Find pins:** looks up all your places on OpenStreetMap near their stay, for you to check before saving.

### Search
- One search box for the whole trip: places, stays, booking codes, phone numbers, packing, documents. Instant, works with no signal, forgives typos.
- With signal: find any place on the map (OpenStreetMap, free) and add it to a stop with its pin, or open it in Google Maps.

### Today
- A card at the top of the plan: a countdown with your packing before the trip; during it, the day, tonight's stay, and "Moving day: Colombo → Talpe" with directions to the next stay.

### Live sync for everyone
- Friends' pages refresh by themselves while open: a new expense, payment or tick shows within seconds.
- Friends' ticks and adds made with no signal are kept on their phone and sent the moment they're back online (never twice).
- Your app already syncs live; it now also picks up friends' changes while it's open.

### Personal links, hardened
- Each friend's link now carries a private key. Their phone remembers it after the first tap.
- Picking a name on the group link still shows balances and lets them tick, but never opens that person's private documents.

### Plan file
- Re-importing a plan file updates what's there: it adds pins and details, adds anything new, and doesn't duplicate. Things you removed on purpose stay removed.
- `docs/plans/sri-lanka-2026.json` now has the three stays' exact pins, the emergency numbers, and a place for the Acko policy PDF (only the 8 insured).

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
