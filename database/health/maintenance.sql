-- NomadLedger · Optional maintenance
--
-- You never have to run this. It only trims the retry log (sync_ops), which remembers every
-- change id so a phone that retries the same change can't apply it twice. After 180 days no
-- device is still retrying, and even if one were, an old change would come back as
-- "changed elsewhere" for you to review, never applied twice.
--
-- Step 1: see what would be removed (changes nothing).
select count(*) as entries_older_than_180_days, min(created_at) as oldest
from public.sync_ops
where created_at < now() - interval '180 days';

-- Step 2: remove them. Select only the line below and click Run.
-- delete from public.sync_ops where created_at < now() - interval '180 days';
