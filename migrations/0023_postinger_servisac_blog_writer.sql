-- Postinger + Servisac product blog writers (1 daily slot: 08:00 WIB / 01:00 UTC).
--
-- Moved from GitHub Actions cron to Cloudflare Worker scheduler for alignment with other
-- blog writers and to avoid GitHub schedule delay. Each opens a review-only PR (no
-- auto-merge). Enabled; next_run_at is the next scheduled 08:00 WIB slot.

INSERT OR IGNORE INTO schedulers
(id, name, description, enabled, job_type, cron_expression, timezone, prompt, input_json, priority, next_run_at)
VALUES
('postinger-blog-writer', 'Postinger — Blog Writer (daily 08:00 WIB) → PR', '1 daily slot (08:00 WIB / 01:00 UTC). Review-only PR on postinger (no auto-merge).', 1, 'github_actions_trigger', '0 1 * * *', 'Asia/Jakarta',
 'GitHub Actions workflow .github/workflows/postinger-blog-writer.yml',
 '{"owner":"hendra","repo":"cloudflare-ai-scheduler","workflow":"postinger-blog-writer.yml","ref":"main","inputs":{"dry_run":false}}',
 9, '2026-12-12T01:00:00.000Z');

INSERT OR IGNORE INTO schedulers
(id, name, description, enabled, job_type, cron_expression, timezone, prompt, input_json, priority, next_run_at)
VALUES
('servisac-blog-writer', 'Servisac — Blog Writer (daily 08:00 WIB) → PR', '1 daily slot (08:00 WIB / 01:00 UTC). Review-only PR on servisac-app (no auto-merge).', 1, 'github_actions_trigger', '0 1 * * *', 'Asia/Jakarta',
 'GitHub Actions workflow .github/workflows/servisac-blog-writer.yml',
 '{"owner":"hendra","repo":"cloudflare-ai-scheduler","workflow":"servisac-blog-writer.yml","ref":"main","inputs":{"dry_run":false}}',
 9, '2026-12-12T01:00:00.000Z');
