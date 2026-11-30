# Updating the app (vscode.dev, no terminal)

You edit the repo in the browser at `vscode.dev/github/<your-account>/nomadledger`. Each update arrives as a zip with the full project. The order matters: **database first, then code.**

## 1. Database (only if the update has a new migration)

The changelog (`docs/CHANGELOG.md`) says whether there is one.

1. Supabase → **SQL Editor** → **New query**.
2. Paste the new file from `database/migrations/` (open it from the unzipped folder in any text editor) and click **Run**.
3. Paste `database/health/health_check.sql` and **Run**. Nothing should say **FAIL**. Fix any FAIL before step 2.
4. Tick the migration in `database/MIGRATIONS_LOG.md` later, when the code is in.

## 2. Code

1. Unzip the update on your Mac. You get a folder with the project inside.
2. In Finder, press **Cmd + Shift + .** so hidden items (`.github`, `.gitignore`, `.env.example`) show. They're part of the project.
3. Open the folder, press **Cmd + A** to select everything inside it, and drag it onto the empty space under the files in vscode.dev's Explorer (the `nomadledger [GitHub]` list).
4. When vscode.dev asks about files or folders that already exist, choose **Replace**.
5. Click the **Source Control** icon (third in the left bar). You see only what actually changed: **M** = modified, **U** = new, **D** = deleted. Glance at the list; it should match the changelog.
6. Type a message such as `v2: sync fixes, insights, budgets`, then click **Commit & Push**.
7. Vercel deploys on its own in a minute or two. On GitHub, the **Actions** tab runs the tests on every push; a green tick means the tests, type check and build all passed.

## 3. Files to delete

Uploading never removes files. If the changelog lists files to delete, right-click each one in the Explorer → **Delete**, before you commit in step 2.6. It shows as **D** in Source Control and goes out in the same commit.

## If something goes wrong

| What you see | What to do |
| --- | --- |
| Commit & Push fails mentioning "workflow" | GitHub wants extra permission to change `.github/workflows`. In Source Control, right-click `ci.yml` → **Unstage**, commit the rest, then add that one file on github.com with **Add file → Create new file** (paste its contents). |
| Vercel build fails | Open the failed deployment's log. A missing file usually means a hidden file didn't get dragged in: repeat step 2.2. |
| The app says the database needs a migration | Step 1 was skipped. Run the migration it names; no redeploy is needed. |
| Sync pill says "Sync paused" after an update | Same: a migration hasn't been run. Your changes stay safe on the phone and go through once it is. |
