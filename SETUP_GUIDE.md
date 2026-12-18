# Setup guide: browser only, no terminal

About 30 minutes. You'll do four things: put the code on GitHub, set up the database on Supabase, deploy on Vercel, and point your GoDaddy domain at Vercel.

Dashboard menu names can shift slightly over time. If a label doesn't match exactly, look for the closest one.

---

## 1. GitHub: put the code online

1. Unzip `nomadledger.zip` on your computer.
2. On github.com, click **+ → New repository**. Name it `nomadledger`, choose **Private**, and don't add a README. Click **Create repository**.
3. On the empty repo page, click **uploading an existing file**.
4. Open the unzipped `nomadledger` folder, select **everything inside it** (not the folder itself), and drag it into the browser window.
   - GitHub accepts at most 100 files per upload. This project is under that. If GitHub complains, upload `src` in a second batch.
   - **Mac:** Finder hides files starting with a dot. Press **Cmd + Shift + .** in Finder to show them before you select everything.
5. Click **Commit changes**.
6. Check that `.gitignore` and the `.github` folder appear in the repo. If not, follow `docs/DOTFILES.md` to create them in the browser.

**Easier option for later updates:** install GitHub Desktop (a normal app, not a terminal). Uploading new versions through the website never deletes old files, and GitHub Desktop does.

## 2. Supabase: create the database

### 2a. Project and keys
1. On supabase.com, click **New project**. Choose a region near you (for India, Mumbai). Save the database password somewhere safe.
2. Wait for it to finish setting up.
3. Go to **Project Settings → API Keys**. If you only see long keys starting with `eyJ`, click the option to create the new **publishable and secret keys**.
4. Copy three values into a note. You'll paste them into Vercel:
   - **Project URL** (looks like `https://abcd1234.supabase.co`)
   - **Publishable key** (starts with `sb_publishable_`)
   - **Secret key** (starts with `sb_secret_`). Treat it like a password.

### 2b. Run the SQL files, in order
1. Open **SQL Editor** in the left sidebar and click **New query**.
2. Open `database/migrations/001_schema.sql`, copy all of it, paste it into the SQL Editor, and click **Run**. You should see "Success. No rows returned".
3. Do the same for `002_security.sql`, `003_sync_function.sql`, `004_budgets_fx_cost_sync_order.sql`, `005_payment_claims.sql`, `006_shared_cards.sql`, `007_close_trip.sql`, `008_card_types.sql`, `009_card_forex_fee.sql`, `010_trip_plan.sql` and `011_plan_files_pins.sql`.
4. Paste `database/health/health_check.sql` and run it. Nothing should say **FAIL**.
5. Tick them off in `database/MIGRATIONS_LOG.md`.

### 2c. Let iPhones sign in with a code
On iPhone, a sign-in *link* opens Safari instead of the installed app. A *code* typed into the app avoids that.
1. Go to **Authentication → Emails** (email templates).
2. Open the **Magic link or OTP** template (older dashboards: **Magic Link**). Add this line at the top of the message body:
   `Your sign-in code: {{ .Token }}`
3. Do the same in the **Confirm sign up** template, which is what first-time users receive.
4. Save both.

### 2d. Allowed web addresses
1. Go to **Authentication → URL Configuration**.
2. **Site URL:** your domain, for example `https://nomadledger.in`. Use the Vercel address (step 3) until the domain works, then change it.
3. **Redirect URLs:** add
   - `https://YOUR-DOMAIN/**`
   - `https://*.vercel.app/**`
4. Save. If you skip this, sign-in links and Google sign-in fail with a redirect error.

### 2e. Optional: Google sign-in
Go to **Authentication → Sign In / Providers → Google**. It needs a Google Cloud OAuth client; the Supabase page links to Google's instructions and shows the callback URL to paste there. Skip this and email codes still work.
The sign-in screen only shows **Continue with Google** when Vercel has `NEXT_PUBLIC_SUPABASE_GOOGLE_LOGIN` = `1` (then redeploy). Turn Google off in Supabase and remove that variable together, or the button leads to an error.

### 2f. Before real trips: two settings worth knowing
- **Email sending limit.** Supabase's built-in email sender only allows a few emails per hour. Before friends start signing in, add your own email provider under **Authentication → Emails → SMTP settings**.
- **Pausing.** Free projects are paused after about a week without activity. Your data is kept, but the app can't sync until you click **Resume** in the dashboard. Upgrade to a paid plan before you depend on it during a trip.

## 3. Vercel: deploy

1. On vercel.com, click **Add New → Project** and import the `nomadledger` repository from GitHub.
2. Leave the build settings as they are; Vercel detects Next.js.
3. Open **Environment Variables** and add all three:

   | Name | Value |
   | --- | --- |
   | `NEXT_PUBLIC_SUPABASE_URL` | Project URL from 2a |
   | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Publishable key from 2a |
   | `SUPABASE_SECRET_KEY` | Secret key from 2a |
   | `GOOGLE_CLOUD_API_KEY` | Optional, v14: see "Google Vision and Translation key" below. Server only, never `NEXT_PUBLIC_` |

4. Click **Deploy**. When it finishes, open the `.vercel.app` address.
   - If you see **"Almost there"**, an environment variable is missing. Add it under **Settings → Environment Variables**, then **Deployments → ⋯ → Redeploy**. Public variables are built into the app, so they only take effect after a redeploy.
5. Every future commit to `main` deploys automatically.

### Keep the free database awake
Free Supabase projects pause after about a week without use, which stops sync until you resume them. The repo has a GitHub Action that prevents this:
1. On GitHub: repo → **Settings → Secrets and variables → Actions → Variables → New repository variable**.
2. Name `APP_URL`, value your app's address, e.g. `https://nomadledger.in` (no trailing slash).
3. **Actions → Keep Supabase awake → Run workflow**. A green tick means it works; it then runs every two days on its own.

## 4. GoDaddy: connect your domain

1. In Vercel, open the project, go to **Settings → Domains**, type your domain, and click **Add**. Add both `yourdomain.com` and `www.yourdomain.com`.
2. Vercel shows the exact records it wants. Copy **those** values; they differ between projects. Typically:
   - an **A** record for `@`, pointing to an IP address Vercel shows
   - a **CNAME** record for `www`, pointing to something ending in `vercel-dns-017.com` (or similar)
3. In GoDaddy, go to **My Products → your domain → DNS**.
   - Delete GoDaddy's default **A** record for `@` (the "Parked" one). If you leave it, your domain keeps showing a GoDaddy page.
   - Edit the existing **CNAME** for `www` to Vercel's value instead of adding a second one.
   - Add Vercel's **A** record.
4. Wait. It's usually under an hour, sometimes longer. Vercel shows "Valid Configuration" and sets up HTTPS on its own.
5. Go back to Supabase **URL Configuration** (2d) and set the Site URL to your domain.

## 5. First run on your phone

1. Open your domain in **Safari** (iPhone) or **Chrome** (Android).
2. **Install it first:**
   - iPhone: Share → Add to Home Screen.
   - Android: tap Install when prompted.
3. Open it **from the Home Screen icon** and sign in with the emailed code. On iPhone, sign in inside the installed app, not in Safari, because they don't share data.
4. Open Settings (the gear) and add your name and UPI ID.
5. Create a trip, add people, add an expense.

### Prove offline works before you travel
1. Turn on airplane mode.
2. Add five expenses, edit one, delete one. The header pill should say *Offline · N saved here*, and each row shows a small cloud icon.
3. Close the app completely and reopen it, still in airplane mode. Everything should still be there.
4. Turn airplane mode off and open the app. The pill should move to *Syncing* and then *Synced*.
5. On a laptop, sign in with the same email. The same expenses should appear.

If step 4 doesn't sync, tap the pill. It lists exactly what's waiting and why.

## Optional: Google map key

The app shows Google map previews without any key. A key switches them to Google's official Maps Embed API, which is documented and won't quietly stop working. It's free with no usage limit, but Google needs a billing account (a card) on the project.

1. Open **console.cloud.google.com** and sign in with your personal Google account.
2. Project picker at the top → **New project** → name it `nomadledger` → **Create**, then select it.
3. **☰ → Billing** → link or create a billing account for this project.
4. **☰ → APIs & Services → Library** → search **Maps Embed API** → **Enable**.
5. **☰ → APIs & Services → Credentials → Create credentials → API key**. Copy the key, then click **Edit API key** (or the key's name).
6. Restrict it:
   - **Name:** `nomadledger maps embed`
   - **Application restrictions → Websites**, add: `https://YOUR-DOMAIN/*`, `https://www.YOUR-DOMAIN/*`, `https://nomadledger.vercel.app/*` (use your real Vercel address)
   - **API restrictions → Restrict key** → tick only **Maps Embed API**
   - **Save.** It can take up to 5 minutes to apply.
7. Vercel → project → **Settings → Environment Variables** → add `NEXT_PUBLIC_GOOGLE_MAPS_EMBED_KEY` with the key, for **Production** only → **Save**.
8. **Deployments** → the latest one → **⋯ → Redeploy**. The key only takes effect after a redeploy.
9. Check: open a trip's Plan, a stay's map should show. If it shows a grey "can't load Google Maps correctly" box, the website list in step 6 doesn't match your address. Fix it, or delete the Vercel variable and redeploy to go back to the keyless map.

The key is visible in the app's code by design (every Google embed key is); the website and API restrictions are what protect it.

## Google Vision and Translation key (v14: scanning, Drop documents, driver card)

Without this key everything else works; Scan receipt and Drop documents say the key is missing, and the "Show the driver" card shows the address in English only.

1. **console.cloud.google.com** → the same project as the map key (or a new one) → make sure **Billing** is linked. Vision gives 1,000 pages a month free; Translation gives 500,000 characters a month free. A trip uses a tiny fraction.
2. **☰ → APIs & Services → Library** → enable **Cloud Vision API**, then enable **Cloud Translation API**.
3. **Credentials → Create credentials → API key** → **Edit API key**:
   - **Name:** `nomadledger server`
   - **Application restrictions:** None (the key is only ever used by the app's server, never in a browser)
   - **API restrictions → Restrict key** → tick only **Cloud Vision API** and **Cloud Translation API** → **Save**
4. Vercel → **Settings → Environment Variables** → add `GOOGLE_CLOUD_API_KEY` with the key, **Production** only. **Never** add `NEXT_PUBLIC_` in front of it. → **Save** → **Deployments → ⋯ → Redeploy**.
5. Check: open a stay → **Show driver**. Sinhala and Tamil appear under the trip name within a few seconds.

What goes to Google: receipt photos you scan, and the PDFs and photos you put through **Drop documents** (ETAs and the Acko policy include passport numbers). Google returns the text; the app uses it there and then and keeps none of it. Only the translated stay addresses are kept (in a server-only table) so Google is asked once per address.

## Friends' sign-in (date of birth)

Needs migration `013_guest_sign_in.sql` (run it, then the health check: expect "version 13" and no FAIL).

1. Open the trip → **People** → **Friends' sign-in** → **Add dates of birth**.
2. Type each friend's date as day/month/year (for example `12031998`; the slashes appear by themselves) → **Save**. You need signal. Each date goes to the server as a coded fingerprint: it isn't stored on your phone, it isn't in the database as a date, and nobody (you included) can read it back. If one's wrong, type it again.
3. Send the trip link to the group (**People → WhatsApp**). Each friend opens it, taps their name, types their date of birth once, and their phone remembers them: their share, their packing, their own documents (ETAs, the Acko PDF).
4. The card shows who has signed in, when and on what phone. **Sign out everywhere** logs a person out on every phone (use it if someone who shouldn't have got in did). **Unlock** clears wrong tries.

Wrong tries: 4 free, then 15 minutes' wait after each, and after 10 the person is locked until you tap **Unlock**. Personal links you already sent keep working and open without a date of birth. Turning the trip link off and on signs everyone out and changes every link.

Know this: anyone who knows a friend's birthday and has the trip link can open that friend's page and documents. Dates of birth are usually printed on insurance and ETA PDFs, so anyone who can open the shared Acko policy can probably read the other covered people's birthdays in it.

If you ever change `SUPABASE_SECRET_KEY` in Vercel, every date has to be typed again (the card says which), and everyone signs in again.

## Updating the app later

Follow `docs/UPDATING.md`: run any new migration and the health check in Supabase first, then drag the new files into vscode.dev and **Commit & Push**. Each update's notes are in `docs/CHANGELOG.md`.

## When something goes wrong

| What you see | Likely cause | Fix |
| --- | --- | --- |
| "Almost there" page | Environment variable missing | Add it in Vercel, then redeploy |
| Sign-in link says redirect not allowed | URL Configuration incomplete | Add your domain and `https://*.vercel.app/**` (2d) |
| No code in the email | Template not edited | Add `{{ .Token }}` to both templates (2c) |
| Pill says "N need review" | Same item changed on two devices, or the server refused one | Tap the pill and choose a version, or read the reason |
| Pill says "Sign in to sync" | Session expired | Settings → sign in again; nothing on the phone is lost |
| Sync paused, "database isn't set up" | A migration wasn't run | Run the newest file in `database/migrations`, then the health check |
| Sync paused, "can't reach the database" | The Supabase project is paused | Supabase dashboard → **Resume project**; changes on the phone go through by themselves |
| A change says "Waiting" | It depends on something else that hasn't synced yet | Nothing; it retries on its own |
| Shared link says "isn't active" | Trip not synced yet, or `SUPABASE_SECRET_KEY` missing | Open the app online once; check the Vercel variable |
| A friend sees "hasn't added your date of birth" | Not typed yet, or typed before a secret key change | People → Friends' sign-in → type it (again) |
| A friend is locked out | Too many wrong tries | People → Friends' sign-in → **Unlock** |
| Domain still shows GoDaddy page | Parked A record still there | Delete it in GoDaddy DNS |
| Balances look wrong, or a payment seems counted twice | A payment recorded twice (two phones, or a claim plus a manual record) | Balances → Payments recorded: anything flagged "Recorded twice?" → bin icon on the extra one. To double-check on the server, run `database/health/check_payments.sql` (read-only) |


## Organisers (optional, v15)

Lets someone else run a trip with you from their own phone. Off until you run `database/migrations/015_organisers.sql` in Supabase → SQL Editor (then `database/health/health_check.sql`: expect version 15 and no FAIL). Nothing to add in Vercel: it uses `SUPABASE_SECRET_KEY`, which is already there.

1. People → **Organisers** → pick the person → type their email → **Add organiser**.
2. Tell them to open the app and sign in with that email; the code arrives by email. Sign-ups can stay off in Supabase.
3. To take it back: **Remove** next to their name. Their phone drops the trip at its next sync.

To switch organisers off later without code: remove every organiser. (Running 015 can't be undone by the app, but with no organisers nothing changes for anyone.)
