-- Schedule consolidation (2026-12-12):
--   All blog writers  -> 2 posts/day at 08:00, 16:00 WIB (01:00, 09:00 UTC)  => cron `0 1,9 * * *`
--   IG Reel (both accounts) -> 2 posts/day at 07:30, 19:30 WIB (00:30, 12:30 UTC) => cron `30 0,12 * * *`
--
-- Blog writers covered: railsdev-blog-writer, fullstackweb-blog-writer, inasoft-blog-writer,
-- hendranicholas-blog-writer (also enabled here), postinger-blog-writer, servisac-blog-writer.
--
-- IG: consolidate to one cron-list row per account (base row) and remove the 1145/1635/1930
-- clone rows, same pattern as 0019. FK children (locks, executions) deleted first because
-- PRAGMA foreign_keys=ON rejects deleting a referenced schedulers row.
--
-- next_run_at uses the past sentinel ('2026-01-01T00:00:00.000Z') per 0018: NOT NULL in schema,
-- and the dispatcher re-arms overdue (>15 min) rows to the next future occurrence from "now"
-- without a catch-up storm.
-- Idempotent: safe to re-run.

-- 1) Blog writers: 2x daily 08:00/16:00 WIB
UPDATE schedulers SET enabled=1, job_type='github_actions_trigger', cron_expression='0 1,9 * * *',
  next_run_at='2026-01-01T00:00:00.000Z',
  description='2 daily slots (08:00/16:00 WIB). Auto-merged PR on railsdev-site.'
WHERE id='railsdev-blog-writer';

UPDATE schedulers SET enabled=1, job_type='github_actions_trigger', cron_expression='0 1,9 * * *',
  next_run_at='2026-01-01T00:00:00.000Z',
  description='2 daily slots (08:00/16:00 WIB). Auto-merged PR on fullstackwebdev-site.'
WHERE id='fullstackweb-blog-writer';

UPDATE schedulers SET enabled=1, job_type='github_actions_trigger', cron_expression='0 1,9 * * *',
  next_run_at='2026-01-01T00:00:00.000Z',
  description='2 daily slots (08:00/16:00 WIB). Auto-merged Bahasa Indonesia PR on inasoft-site.'
WHERE id='inasoft-blog-writer';

UPDATE schedulers SET enabled=1, job_type='github_actions_trigger', cron_expression='0 1,9 * * *',
  next_run_at='2026-01-01T00:00:00.000Z',
  description='2 daily slots (08:00/16:00 WIB). Auto-merged PR on hendranicholas-site.'
WHERE id='hendranicholas-blog-writer';

UPDATE schedulers SET enabled=1, job_type='github_actions_trigger', cron_expression='0 1,9 * * *',
  next_run_at='2026-01-01T00:00:00.000Z',
  description='2 daily slots (08:00/16:00 WIB). Review-only PR on postinger (no auto-merge).'
WHERE id='postinger-blog-writer';

UPDATE schedulers SET enabled=1, job_type='github_actions_trigger', cron_expression='0 1,9 * * *',
  next_run_at='2026-01-01T00:00:00.000Z',
  description='2 daily slots (08:00/16:00 WIB). Review-only PR on servisac-app (no auto-merge).'
WHERE id='servisac-blog-writer';

-- 2) IG Reel: 2x daily 07:30/19:30 WIB (both accounts). Base row carries the list cron.
UPDATE schedulers SET enabled=1, job_type='github_actions_trigger', cron_expression='30 0,12 * * *',
  next_run_at='2026-01-01T00:00:00.000Z',
  description='2 daily slots (07:30/19:30 WIB). Instagram @kaliajatau.id via Buffer.'
WHERE id='ig-reel-daily';

UPDATE schedulers SET enabled=1, job_type='github_actions_trigger', cron_expression='30 0,12 * * *',
  next_run_at='2026-01-01T00:00:00.000Z',
  description='2 daily slots (07:30/19:30 WIB). Account ai-labs via Buffer (@ailabs01.id).'
WHERE id='ig-reel-ai-labs';

-- 3) Remove IG clone rows (slots now covered by base row cron list). Locks/executions first.
DELETE FROM scheduler_locks WHERE scheduler_id IN (
  'ig-reel-daily-1145', 'ig-reel-daily-1635', 'ig-reel-daily-1930',
  'ig-reel-ai-labs-1145', 'ig-reel-ai-labs-1635', 'ig-reel-ai-labs-1930');
DELETE FROM scheduler_executions WHERE scheduler_id IN (
  'ig-reel-daily-1145', 'ig-reel-daily-1635', 'ig-reel-daily-1930',
  'ig-reel-ai-labs-1145', 'ig-reel-ai-labs-1635', 'ig-reel-ai-labs-1930');
DELETE FROM schedulers WHERE id IN (
  'ig-reel-daily-1145', 'ig-reel-daily-1635', 'ig-reel-daily-1930',
  'ig-reel-ai-labs-1145', 'ig-reel-ai-labs-1635', 'ig-reel-ai-labs-1930');
