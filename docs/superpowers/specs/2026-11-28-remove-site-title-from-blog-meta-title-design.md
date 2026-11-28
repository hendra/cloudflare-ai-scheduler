# Remove site title suffix from blog article `<title>`

2026-11-28 · approved

Supersedes the suffix-preserving title budget in `docs/superpowers/specs/2026-11-27-meta-length-rules-design.md`.

## Intent and Why

Blog articles across all four sites currently append ` | <Site Name>` to `<title>` (` | RailsDev` 11 chars, ` | INASOFT` 10 chars, ` | Full-Stack Web Dev` 21 chars, ` | Hendra Nicholas` 18 chars). To keep rendered `<title>` within 50–60 characters, each site's `seoTitle` had to be squeezed down to 29–50 characters — leaving `fullstackweb.dev` (29–39) and `hendranicholas.com` (32–42) with barely enough room for a primary keyword, let alone a secondary keyword or click-worthy angle.

Because Google already renders the site name above the title link in SERPs (via `og:site_name`, `WebSite` JSON-LD, and domain), repeating the brand name in blog article `<title>` tags wastes 17–35% of the title budget. Removing the site-name suffix from blog article `<title>` tags frees the full **50–60 characters** for SEO keywords and natural, high-CTR headlines across all four sites, and collapses all four blog pipelines to one uniform `50–60` char rule.

## Goals, Non-goals, and Anti-goals

**Goals:**
- Render blog article `<title>` as `seoTitle` alone (falling back to `title` if `seoTitle` is absent) with **no** ` | <Site Name>` suffix on all four sites: `railsdev.io`, `inasoft.id`, `fullstackweb.dev`, and `hendranicholas.com`.
- Standardize `seoTitle` to **50–60 characters** across all four automated blog writers, `scripts/blog-aeo.mjs`, site `check_post` scripts, and writing skills.
- Backfill all **224 existing blog posts** (out of 235 total) whose `seoTitle` is missing or shorter than 50 characters so every live blog post uses the full 50–60 character budget.

**Non-goals:**
- Changing `<title>` on non-article pages (homepage, blog index, topic pages, services, portfolio/projects, contact, legal pages) — those keep ` | <Site Name>`.
- Splitting `og:title` / `twitter:title` away from the page `title` prop — they continue to share the same prop (now cleaner without redundant brand suffixes).
- Changing H1 (`title`), `description` (remains 120–160 chars), slugs, URLs, JSON-LD `headline`, or article body content.

**Anti-goals:**
- Keyword-stuffed or robotic `seoTitle` rewrites during backfill (must stay natural, readable headlines that include the target keyword).
- Any rollout window where scheduled GitHub Actions blog writers fail `astro build` or `check_post` due to schema/validator mismatch.
- Merging code changes mixed with 50–90 markdown backfill edits in a single hard-to-review PR.

## Constraints

- **Five separate git repositories** (PR-only workflow; never commit directly to `main`):
  - `cloudflare-ai-scheduler` (this repo)
  - `../websites/railsdev-site`
  - `../websites/inasoft-site`
  - `../websites/fullstackwebdev-site`
  - `../websites/hendranicholas-site` *(note: local checkout is currently on `feat/eu-gdpr-consent`; create new branches from up-to-date `main`)*
- **CI / build gates:** Every site PR must pass `astro build` (plus `npm run check:post` where present, `npm run audit:seo` on `inasoft-site`, and `npm test` where present). `cloudflare-ai-scheduler` PR must pass `npm run aeo:selfcheck`, `npm run hendranicholas:selfcheck`, `npm run typecheck`, and `dry_run=true` workflow verification.
- **Language rules:** `inasoft.id` backfills must follow Indonesian engineering blog prose with English technical terms (matching existing `ID_STYLE_RULES`); the other three sites are English.

## Approaches Considered

### Approach A — Two-wave rollout: separate code PRs from backfill PRs *(selected)*
- **Wave 1 (5 small code PRs):** Remove ` | <Site Name>` from each site's blog `[slug].astro`, update `check_post` to enforce `<= 60` (and update skill docs), keep `content.config.ts` at `.max(60)`. Merge the 4 site PRs, then merge 1 `cloudflare-ai-scheduler` PR unifying all four writers to 50–60 chars.
- **Wave 2 (4 pure content backfill PRs, one per site):** Backfill all existing posts `< 50` chars or missing `seoTitle` (including any `draft: true` posts in `src/content/blog/`) to 50–60 chars. No code or schema changes mixed into these PRs.
- **Trade-offs:** More PRs (9 total) and a brief window between Wave 1 and Wave 2 where existing posts render without the suffix at 29–49 chars. In exchange, code PRs are tiny and fast to review, automated writers immediately start emitting 50–60 char titles, zero scheduled runs can break mid-rollout, and 224 title rewrites are reviewed cleanly per site without code noise.

### Approach B — Combined code + backfill PR per site, then scheduler PR (5 PRs total)
- Each site gets one PR combining the template change, `check_post`/docs update, and all backfill edits for that site, followed by 1 `cloudflare-ai-scheduler` PR.
- **Trade-offs:** Fewer PRs and no brief window of short suffix-less titles on existing posts, but mixes template/tooling changes with up to 92 markdown edits per PR and delays the pipeline switch until all 224 rewrites are done.

**Decision:** Owner selected **Approach A**.

## Design

### Wave 1 — Code, Checks, and Pipeline (5 PRs)

#### 1. Four website repos (4 PRs, safe to open and merge in parallel)

| Repo | Blog page change | `check_post` & skill doc changes | `content.config.ts` in Wave 1 |
|---|---|---|---|
| `railsdev-site` | `src/pages/blog/[slug].astro`: `title={`${data.seoTitle} \| ${site.name}`}` → `title={data.seoTitle}` | `.claude/skills/write-blog-article/scripts/check_post.mjs`: raise max from `49` to `60`, update comment; update `SKILL.md` and `references/article-format.md` (`≤49` → `50–60`, remove suffix note) | Update comment only (already `z.string().max(60)`) |
| `inasoft-site` | `src/pages/blog/[category]/[subcategory]/[slug].astro`: `title={`${data.seoTitle} \| INASOFT`}` → `title={data.seoTitle}` | `.claude/skills/write-blog-article/scripts/check_post.mjs`: raise max from `50` to `60`; update `SKILL.md` and `references/article-format.md` (`≤50` → `50–60`, remove suffix note) | Update comment only (already `z.string().max(60)`) |
| `fullstackwebdev-site` | `src/pages/blog/[slug].astro`: `title={`${seoTitle ?? title} \| ${SITE.name}`}` → `title={seoTitle ?? title}` | `scripts/check-post.mjs`: raise max from `39` to `60` | Update comment only (already `z.string().max(60).optional()`) |
| `hendranicholas-site` | `src/pages/blog/[slug].astro`: `title={`${seoTitle ?? title} \| ${site.name}`}` → `title={seoTitle ?? title}` | *(no `check-post` script in repo)* | Update comment only (already `z.string().max(60).optional()`) |

> **Why `content.config.ts` stays `.max(60)` in Wave 1:** Automated blog writers in `cloudflare-ai-scheduler` still emit 29–50 char `seoTitle`s until the scheduler PR merges, and existing posts are still 29–50 chars until Wave 2.

#### 2. `cloudflare-ai-scheduler` (1 PR, merge after the 4 site Wave 1 PRs)

- **`scripts/blog-aeo.mjs`**:
  - Export `SEO_TITLE_MIN = 50` and `SEO_TITLE_MAX = 60` as the single source of truth (matching the defaults already used inside `validateAeoGeo`).
- **All four blog writers** (`railsdev-blog-writer.mjs`, `fullstackweb-blog-writer.mjs`, `inasoft-blog-writer.mjs`, `hendranicholas-blog-writer.mjs`):
  - Remove per-site `SEO_TITLE_MIN` / `SEO_TITLE_MAX` constants and suffix comments; import `SEO_TITLE_MIN, SEO_TITLE_MAX` from `./blog-aeo.mjs`.
  - Keep `seoTitleMin: SEO_TITLE_MIN, seoTitleMax: SEO_TITLE_MAX` (or rely on `validateAeoGeo` defaults) and ensure all topic-generation prompts, metadata-repair prompts, and stub fixtures target `50-60 chars` with no site-name suffix.
  - Update `fullstackweb-blog-writer.mjs` fallback truncation (`rawSeoTitle.slice(0, SEO_TITLE_MAX + 1)...`) automatically via the imported constant.
- **Self-checks**:
  - Update `scripts/blog-aeo-selfcheck.mjs` and `scripts/hendranicholas-blog-selfcheck.mjs` if any fixtures assume the old per-site bounds (keep at least one test verifying custom `seoTitleMin`/`seoTitleMax` overrides still work in `validateAeoGeo`).

### Wave 2 — Backfill Existing Posts (4 pure content PRs, after Wave 1 scheduler PR merges)

Current inventory across the four repos (measured 2026-11-28, all `.md`/`.mdx` files in `src/content/blog/` including drafts):

| Repo | Total posts | Missing `seoTitle` | `< 50` chars | Already `50–60` | Total to backfill |
|---|---:|---:|---:|---:|---:|
| `railsdev-site` | 62 | 0 | 61 | 1 | **61** |
| `inasoft-site` | 100 | 0 | 92 | 8 | **92** |
| `fullstackwebdev-site` | 59 | 12 | 46 | 1 | **58** |
| `hendranicholas-site` | 14 | 5 | 8 | 1 | **13** |
| **Total** | **235** | **17** | **207** | **11** | **224** |

In each site's Wave 2 PR:
- Backfill every post missing `seoTitle` or with `seoTitle.length < 50` so `seoTitle` is **50–60 characters** (inclusive), leads with or naturally includes the post's `keyword` (when present), aligns with the H1 `title`, is distinct across the site (no duplicate `<title>`), and does not include the site name.
- Keep `content.config.ts` at `.max(60)` (and `check_post` max `60` without a hard `< 50` build failure) so Wave 2 PRs stay 100% pure content edits and unpublished drafts or borderline manual edits never break `astro build`; the `50–60` floor for automated posts is enforced by `scripts/blog-aeo.mjs` in `cloudflare-ai-scheduler`.

### Verification

- **Each Wave 1 site PR:** `npm run build` (Astro build), `npm test` (where present), `npm run audit:seo` (`inasoft-site`), spot-check built `dist/blog/.../index.html` `<title>` has no ` | <Site Name>` suffix while non-blog pages (e.g. `dist/index.html`, `dist/blog/index.html`) still keep it.
- **Wave 1 `cloudflare-ai-scheduler` PR:** `npm run aeo:selfcheck`, `npm run hendranicholas:selfcheck`, `npm run typecheck`, plus `dry_run=true` dispatch check confirming generated `seoTitle` lands in 50–60 chars.
- **Each Wave 2 site PR:** Verify 100% of blog posts have `50 <= seoTitle.length <= 60` and zero duplicates; run `npm run build`, `npm run check:post` (where present) / `npm run audit:seo` (`inasoft-site`).

## Calls Made by Assistant

- **Keep `content.config.ts` at `.max(60)` (no `.min(50)` schema gate):** Enforcing `50–60` in `cloudflare-ai-scheduler` (`blog-aeo.mjs`) while keeping `content.config.ts` at `.max(60)` keeps Wave 2 strictly content-only (no schema changes mixed with 50–92 markdown files) and avoids breaking `astro build` on unpublished drafts or in-flight PRs. If you want hard `.min(50).max(60)` schema enforcement instead, we can add a tiny Wave 3 PR per site after Wave 2 merges.
- **Keep `seoTitleMin`/`seoTitleMax` parameters in `validateAeoGeo`:** Defaulting to exported `SEO_TITLE_MIN = 50` / `SEO_TITLE_MAX = 60` rather than removing the override parameters keeps `validateAeoGeo` backward-compatible and clean to test.

## Left to the Builder

- Method for drafting and verifying the 224 `seoTitle` rewrites (scripted model-assisted batch with deterministic length/keyword/duplicate checks, or manual/curated per site) — only constraint is every rewritten `seoTitle` must be 50–60 chars, natural, keyword-aware, unique within its site, and in the site's language.
- Exact PR branch naming and whether Wave 2 site PRs are executed sequentially or in parallel (they are independent once Wave 1's scheduler PR is merged).
