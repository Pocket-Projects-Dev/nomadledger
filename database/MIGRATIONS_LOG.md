# Migrations log

Vercel deploys code automatically. It does **not** change the database. Every file in `database/migrations/` must be run once, in number order, in Supabase → SQL Editor, before the code that needs it goes live.

Tick each one here (edit this file on GitHub) after you run it in production.

| File | What it does | Run in production |
| --- | --- | --- |
| 001_schema.sql | Tables, ledger, zero-sum and insert-only rules | [ ] |
| 002_security.sql | Row Level Security, grants, realtime | [ ] |
| 003_sync_function.sql | The atomic sync function devices call | [ ] |

Rules for future changes: never edit a file that has already been run. Add a new numbered file (004_..., 005_...) instead.

Health check you can run any time in the SQL Editor (should return no rows):

```sql
select * from public.nl_ledger_health;
```
