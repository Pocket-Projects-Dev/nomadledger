# Hidden files (backup copies)

Dragging a folder into GitHub's website can silently skip files whose names start with a dot, especially on a Mac, where Finder hides them. This project has two:

- `.gitignore`: stops junk folders from being committed
- `.github/workflows/ci.yml`: runs the tests on every change

**Check:** in vscode.dev's Explorer you should see a `.github` folder and a `.gitignore` file at the top. If either is missing:

1. In vscode.dev, click the **New File** icon next to `nomadledger [GitHub]`.
2. Type the full path exactly, including the dot: `.gitignore` or `.github/workflows/ci.yml`. Typing a `/` creates the folders.
3. Paste the matching contents below, save, then **Commit & Push** from Source Control.

## .gitignore

```
# dependencies
node_modules/

# next.js build output
.next/
out/
build/

# env files (never commit secrets)
.env
.env.*
!.env.example

# vercel
.vercel

# typescript
*.tsbuildinfo
next-env.d.ts

# misc
.DS_Store
npm-debug.log*
```

## .github/workflows/ci.yml

```yaml
name: CI

on:
  push:
    branches: [main]
  pull_request:

jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm
      - run: npm ci
      - name: Money and ledger tests
        run: npm test
      - name: Type check
        run: npm run typecheck
      - name: Production build
        run: npm run build
        env:
          NEXT_TELEMETRY_DISABLED: "1"
          NEXT_PUBLIC_SUPABASE_URL: https://example.supabase.co
          NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: sb_publishable_ci_placeholder
```
