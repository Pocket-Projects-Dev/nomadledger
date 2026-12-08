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
On iPhone, a sign-in *link* opens Safari instead of the installed app. A 6-digit *code* typed into the app avoids that.
1. Go to **Authentication → Emails** (email templates).
2. Open the **Magic Link** template. Add this line near the top of the message body:
   `Your sign-in code: {{ .Token }}`
3. Do the same in the **Confirm signup** template, which is what first-time users receive.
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

## Optional: Google Drive sync

Two-way sync between Plan → Docs and a Drive folder. Off until both Google settings below are in Vercel; without them the app is exactly as before. No secret ever goes in chat or in the repo: they go straight into Vercel.

**First, in Supabase:** run `database/migrations/012_drive_sync.sql`, then the health check (expect "version 12" and no FAIL).

**In Google Cloud** (console.cloud.google.com, project `nomadledger`, signed in with your own Gmail):

1. **☰ → APIs & Services → Library** → search **Google Drive API** → **Enable**.
2. **☰ → Google Auth Platform → Branding:** app name `NomadLedger`, user support email and developer contact email = your Gmail → **Save**.
3. **Audience:** user type **External** → **Publish app** → confirm. Status must say **In production**. Don't submit for verification. (Testing status is not an option: its permissions expire after 7 days.)
4. **Data access → Add or remove scopes:** tick `.../auth/drive.readonly`, `.../auth/drive.file`, `openid` and `.../auth/userinfo.email` → **Update** → **Save**.
5. **Clients → Create client** → type **Web application** → name `NomadLedger web`. Under **Authorized redirect URIs** add `https://YOUR-DOMAIN/api/drive/callback`, exactly as your address bar shows the app (with `www.` or without). If you also open the app at the `vercel.app` address, add that one too, e.g. `https://nomadledger.vercel.app/api/drive/callback`. → **Create** → copy the **Client ID** and **Client secret** (keep the dialog open).

**In Vercel:**

6. Project → **Settings → Environment Variables** → add, for **Production** only:
   - `GOOGLE_OAUTH_CLIENT_ID` = the Client ID
   - `GOOGLE_OAUTH_CLIENT_SECRET` = the Client secret
   → **Save**. Then upload the new version as usual (it deploys with them).

**On your phone:**

7. Open the trip → **Plan → Docs**. A **Google Drive** card is at the top → **Connect Google Drive** → pick your Gmail.
8. Google shows **"Google hasn't verified this app"** → **Advanced** → **Go to NomadLedger (unsafe)** → leave **both Drive boxes ticked** → **Continue**. You land back on Docs. This happens once.
9. Drive now has `NomadLedger · <trip name>/` with `Everyone/` and one folder per person. The card's **Folders to share** list has a link per person: open each, **Share** → their Gmail → **Editor**. **Never share the top folder** (it would show everyone's folders).

**How the folders work**

| Put a file in… | It becomes a document that opens for… |
| --- | --- |
| `Everyone/` | everyone on the trip link |
| `<Person>/` | only that person (from their own link), and you |
| the top folder, named like an existing document (e.g. `Acko policy (PDF).pdf`) | whoever that document already opens for |
| the top folder, any other name | only you |

- Files you add in the app go to Drive the same way (one person → their folder; everyone → `Everyone/`; several people or just you → the top folder).
- PDFs and photos up to 4 MB. Google Docs, Sheets and Slides arrive as PDFs. Anything else is listed under "not synced" with the reason.
- Removing a file on one side never removes it on the other. Moving a file between folders later doesn't change who can open it: change that in the app.
- Changed on both sides since the last sync: Drive's version wins and the app's is kept in Drive as "<name> (app copy)".
- It syncs when you open Docs with signal (if the last sync was over 10 minutes ago), or when you tap **Sync now**.
- **Reconnect Drive** appears if Google stops accepting the permission (you revoked it, or changed your Google password). Documents already synced keep working.
- **Disconnect Drive** revokes the permission at Google. Synced documents stay in the app; reconnecting later doesn't duplicate anything.
- After each sync the app also writes two files into `Backups/` (inside the top folder, so never shared): a **Google Sheet of the trip's expenses** (the same table as Insights → spreadsheet) and your **whole-account backup file**. Both are updated in place; Drive's version history keeps older copies (right-click → File information → Manage versions). To restore, download the backup file and use Settings → Restore.
- **Folders to share** shows, once opened, whose folder you've already shared and how many files each has.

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
| Domain still shows GoDaddy page | Parked A record still there | Delete it in GoDaddy DNS |
