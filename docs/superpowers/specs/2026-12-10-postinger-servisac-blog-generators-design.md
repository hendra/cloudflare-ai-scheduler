# Postinger and Servisac Blog Generators Design

**Date:** 2026-12-10
**Size:** Project

## Intent and Why

Add one daily Indonesian article generator for each product website to grow relevant organic search visibility and improve the chance that useful passages are cited by answer engines. Each run researches one product-relevant keyword opportunity not already covered, writes one original SEO/GEO/AEO article, validates it in the target Astro site, and opens a pull request for human review.

## Goals

- Generate one article per site per day, scheduled at 08:00 Asia/Jakarta (01:00 UTC).
- Research keyword opportunities based on each product's features, services, audience, search intent, current articles, and available search evidence.
- Keep a per-site topic/keyword inventory and compare proposed topics semantically against published articles and open PRs to avoid duplicates and cannibalization.
- Write in natural Bahasa Indonesia, with evidence-backed claims, useful first-hand product context, SEO metadata, answer-first structure, citations where appropriate, and relevant internal links.
- Validate each change with the site's existing Astro checks/build, then open a PR for review. Never auto-merge.
- Keep the two site's schedules and failures independent.

## Non-Goals and Anti-Goals

- Do not publish directly, auto-merge, or deploy.
- Do not modify the application code or existing uncommitted changes in `../postinger` or `../servisac-app`; CI checks out their default branches into isolated job directories.
- Do not claim exact keyword search volumes or AI-agent search demand unless a configured data source supplies those metrics.
- Do not create a keyword-only article, fabricate product capabilities, or use unsupported statistics.
- Do not add a paid keyword research dependency as a requirement.

## Constraints and Current State

- Postinger marketing site is `apps/website`, Astro; blog pages are individual `.astro` files under `apps/website/src/pages/blog/`; package scripts include `typecheck` and production `build`.
- Servisac marketing site is `apps/marketing`, Astro; it has a blog route backed by its existing content/data conventions and a separate `panduan` section. Blog work must use the blog convention, not the guide section. Package scripts include `typecheck`, `test`, and `build`.
- Sitemaps: `https://postinger-website.nicholash3ndra.workers.dev/sitemap.xml` and `https://servisac.id/sitemap.xml`.
- Existing blog pipelines live in this scheduler repository and use GitHub Actions `workflow_dispatch`; the new workflows will use Actions `schedule` at `cron: '0 1 * * *'`, avoiding D1 changes.
- The target repos currently contain unrelated uncommitted changes. CI must use fresh checkout directories and must never commit or push those local workspaces.
- GitHub Actions scheduled events can run late under platform load; 01:00 UTC is the configured target.

## Approaches Considered

1. **GitHub Actions schedule per site (selected):** one independent workflow for each site, at 01:00 UTC. Uses existing Actions checkout/build/PR patterns and needs no D1 mutation.
2. **Cloudflare scheduler dispatch:** add daily D1 schedules and trigger the site workflows through `workflow_dispatch`. This is consistent with older pipelines but adds remote scheduler state and a second configuration layer.

The user selected option 1. Both workflows must open reviewable PRs and must not merge them.

## Design

### Research and topic selection

Each run builds a fresh inventory from the target site's sitemap and local blog source files, then incorporates matching published items and open PRs from the shared published-items ledger when available. It gathers candidate phrases from product features/services, audience problems, Indonesian query suggestions/search results, and existing site search data when credentials are configured. Search Console data is optional and improves prioritization; without it, the generator may rank qualitative intent/relevance evidence but must label volume as unknown.

The AI selects exactly one candidate and records its primary keyword, intent, audience, product tie-in, evidence/source URLs, and differentiation from the closest existing articles. Exact keyword, slug, and URL collisions are hard rejects; close semantic/topic overlap triggers a rejection or a materially distinct search intent/angle. The selected keyword and metadata are stored with the article so future corpus scans can detect overlap.

### Article and validation

Use a shared article-quality layer where it fits existing scheduler helpers, with thin site-specific adapters for product context, content format, canonical internal links, and writing the correct Astro content shape. The article must be useful without requiring purchase, factually grounded in accessible sources, and naturally written in Bahasa Indonesia. Structure should support search and answer engines: concise direct answer near the top, descriptive headings, scannable sections, FAQs only when useful, citations for factual claims, meaningful internal links, and accurate title/description/canonical metadata. Avoid keyword stuffing and unsupported claims.

Run the repository's installed site validation commands. The final required check is the production Astro build; run typecheck and tests when available for that site. Reject the article and do not open a PR if validation fails, the source inventory cannot be read, or no sufficiently distinct candidate remains.

### Pull request behavior

Each successful run creates a unique branch in the checked-out target repository and opens a PR against its default branch. PR text includes the article, primary keyword, search intent, differentiation note, source list, and exact validation commands/results. No merge command is called. A duplicate/open PR or API failure must end safely without overwriting another branch or creating a second article.

### Workflow schedule and permissions

Create two separately named GitHub Actions workflows, each with `schedule: [{ cron: '0 1 * * *' }]` and optional manual `workflow_dispatch` with dry-run enabled by default. Use least-privilege checkout/PR credentials scoped to the respective repository. Share only the AI provider credentials needed by existing `scripts/ai-providers.mjs`. Keep Postinger and Servisac site tokens and configuration independent. No D1 rows or remote migrations are needed.

## Open Implementation Decisions

- Which existing repo secrets or GitHub Environments will hold the two repository-scoped PR tokens, and whether Search Console credentials are already configured for both domains.
- Exact Servisac blog content storage/frontmatter contract and canonical sitemap behavior, to confirm from the source before implementation.
- Whether a Slack success/failure notification is desired; it is not required for the first implementation unless an existing per-site channel is already configured.

## Acceptance Criteria

- Two workflows are scheduled daily for 08:00 WIB and can also be dry-run manually.
- A dry run discovers a candidate absent from the current article set, generates one article in the correct site format, and validates without pushing.
- Real mode opens one PR per site after successful checks and does not merge it.
- A duplicate/near-duplicate topic, ungrounded factual claim, missing required credential, failed build, or unavailable content inventory produces no PR.
- Site-specific credentials and data are isolated; local dirty changes in sibling checkouts remain untouched.
