-- Postinger + Servisac product blog writers (4 daily slots: 07:30, 11:30, 16:30, 19:30 WIB).
--
-- Moved from GitHub Actions cron to Cloudflare Worker scheduler for alignment with other
-- blog writers and to avoid GitHub schedule delay. Each opens a review-only PR (no
-- auto-merge). Enabled with a past next_run_at so the first run is picked up on the
-- next worker tick after migration (no delay).

INSERT OR IGNORE INTO schedulers
(id, name, description, enabled, job_type, cron_expression, timezone, prompt, input_json, priority, next_run_at)
VALUES
('postinger-blog-writer', 'Postinger — Blog Writer (4× daily) → PR', '4 daily slots (07:30/11:30/16:30/19:30 WIB). Review-only PR on postinger (no auto-merge).', 1, 'github_actions_trigger', '30 0,4,9,12 * * *', 'Asia/Jakarta',
 'GitHub Actions workflow .github/workflows/postinger-blog-writer.yml',
 '{"owner":"hendra","repo":"cloudflare-ai-scheduler","workflow":"postinger-blog-writer.yml","ref":"main","inputs":{"dry_run":false}}',
 9, '2026-01-01T00:00:00.000Z');

INSERT OR IGNORE INTO schedulers
(id, name, description, enabled, job_type, cron_expression, timezone, prompt, input_json, priority, next_run_at)
VALUES
('servisac-blog-writer', 'Servisac — Blog Writer (4× daily) → PR', '4 daily slots (07:30/11:30/16:30/19:30 WIB). Review-only PR on servisac-app (no auto-merge).', 1, 'github_actions_trigger', '30 0,4,9,12 * * *', 'Asia/Jakarta',
 'GitHub Actions workflow .github/workflows/servisac-blog-writer.yml',
 '{"owner":"hendra","repo":"cloudflare-ai-scheduler","workflow":"servisac-blog-writer.yml","ref":"main","inputs":{"dry_run":false}}',
 9, '2026-01-01T00:00:00.000Z');
