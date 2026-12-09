# Postinger and Servisac Blog Generators Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add two daily Indonesian SEO/GEO/AEO article generators that open reviewable PRs for Postinger and Servisac without auto-merging.

**Architecture:** Add two separate GitHub Actions scheduled workflows and two Node ESM writers in the scheduler repo. Each writer uses shared AI/content helpers where practical, but owns its site's inventory parsing, article serialization, validations, and PR branch workflow. Workflows check out each public Astro site into a fresh CI directory and run at 01:00 UTC (08:00 WIB).

**Tech Stack:** GitHub Actions, Node.js 22 ESM, existing `scripts/ai-providers.mjs`, Astro, `gh` CLI.

**Spec:** `docs/superpowers/specs/2026-12-10-postinger-servisac-blog-generators-design.md`

## Global Constraints

- One article per target site per daily run; language is professional Bahasa Indonesia.
- Scheduled time is `0 1 * * *` UTC, equivalent to 08:00 WIB.
- Keyword search volume must never be fabricated; exact metrics are only claimed when a configured data source supplies them.
- Read the live sitemap and local article corpus before choosing a keyword; fail closed if the inventory cannot be loaded.
- Reject duplicate URL/slug/keyword and near-duplicate search intent; record the distinguishing angle and sources in the PR.
- A successful real run opens a PR and never merges it.
- Dry run is the default for manual dispatch and must not push a branch or open a PR.
- Keep site tokens, workflows, article formats, and CI checkouts independent; do not edit sibling local checkouts.
- Do not add or run tests as part of this task; verify with LSP diagnostics, typecheck/build commands as applicable, and workflow/script dry-run paths without claiming unrun checks.

## Review Focus

- A sitemap fetch, parse, or timeout failure must prevent generation and PR creation; validate via a forced inventory error in dry-run mode.
- A duplicate keyword/slug or semantically overlapping topic must prevent PR creation; verify through the writer's deterministic preflight output.
- A PR token lacking repository permission must leave the checkout unchanged and report a clear failure.
- Scheduled events have no `inputs` context; the workflow must resolve DRY_RUN to false for schedule and true by default for manual dispatch.
- A target site's build environment may contain secrets; remove generator-only secrets from subprocess env used by Astro checks.

---

### Task 1: Shared keyword discovery and collision helpers

**Files:**
- Create: `scripts/product-blog-research.mjs`

**Interfaces:**
- Produces pure helpers to normalize Indonesian keywords, parse sitemap URLs, extract existing article keyword/title/slug records from caller-provided structured data, compare topic overlap, and rank suggestion candidates using explicit qualitative evidence.
- Network calls and AI calls remain in the site writer so the helper is deterministic and credential-agnostic.

- [ ] **Step 1: Implement normalization and collision helpers** that fold accents/case/punctuation, preserve useful product terms, detect exact keyword/slug conflicts, and flag high token-overlap candidates for AI adjudication.
- [ ] **Step 2: Implement sitemap parsing and fail-closed inventory helpers** for XML `<loc>` values, including entities and trailing slash normalization.
- [ ] **Step 3: Implement candidate ranking data shape** with phrase, source, intent hint, and volume status; candidates without a source remain ineligible.
- [ ] **Step 4: Run scheduler typecheck and inspect the helper behavior manually with representative sitemap and keyword examples; do not claim automated tests.**

### Task 2: Postinger writer and workflow

**Files:**
- Create: `scripts/postinger-blog-writer.mjs`
- Create: `.github/workflows/postinger-blog-writer.yml`

**Interfaces:**
- Consumes shared research/collision helpers and `callModel` / `LONGFORM_MODELS` from `scripts/ai-providers.mjs`.
- Uses `POSTINGER_PAT` scoped to `hendra/postinger`, with `SITE_DIR=../site`, sitemap `https://postinger-website.nicholash3ndra.workers.dev/sitemap.xml`, and `DRY_RUN`.
- Generates a new `.astro` article under `apps/website/src/pages/blog/` and adds its matching metadata record to `apps/website/src/data/blog.ts`.

- [ ] **Step 1: Parse Postinger corpus and sitemap** from `apps/website/src/data/blog.ts` plus existing blog pages; include current and remote `blog/*` branches/open PR titles in collision checks.
- [ ] **Step 2: Discover and select one keyword** from Google autocomplete suggestions and relevant public search evidence, filtered by Postinger's verified product capabilities and the existing corpus. Use Search Console only if valid credentials/property access are present; label volume unknown otherwise.
- [ ] **Step 3: Generate article metadata and content** in the Postinger Astro page structure, with a direct answer, intent-matched headings, verifiable sources, internal links chosen from existing pages, and product claims grounded in checked source pages.
- [ ] **Step 4: Validate deterministic constraints** (title/meta bounds, slug uniqueness, exact and semantic topic overlap, citations/source reachability, keyword included naturally, Bahasa Indonesia heuristics) before writing files.
- [ ] **Step 5: Run `npm run typecheck` and `npm run build` in the site checkout** with generator-only credentials removed from the build environment.
- [ ] **Step 6: In real mode create a unique branch and PR only**; fail on an existing branch/PR rather than force-push; never call merge APIs.
- [ ] **Step 7: Add workflow** with `schedule: '0 1 * * *'`, optional manual dispatch (`dry_run` default true), scoped checkout token, Node 22, package install, and writer invocation. Scheduled runs resolve to `DRY_RUN=false`.
- [ ] **Step 8: Run script syntax/type checks and a dry-run using deterministic AI stub data; do not open a PR.**

### Task 3: Servisac writer and workflow

**Files:**
- Create: `scripts/servisac-blog-writer.mjs`
- Create: `.github/workflows/servisac-blog-writer.yml`

**Interfaces:**
- Consumes shared research/collision helpers and `callModel` / `LONGFORM_MODELS` from `scripts/ai-providers.mjs`.
- Uses `SERVISAC_PAT` scoped to `hendra/servisac-app`, `SITE_DIR=../site`, sitemap `https://servisac.id/sitemap.xml`, and `DRY_RUN`.
- Generates one `EducationalArticle` record in `apps/marketing/src/lib/blog-articles-agent.ts`; the existing blog data aggregator imports that list without adding content to the separate `/panduan` route.

- [ ] **Step 1: Parse Servisac corpus and sitemap** from `EDUCATIONAL_ARTICLES` including imported article lists, metadata, FAQs, features, and existing article routes; check open PRs/branches for topic conflicts.
- [ ] **Step 2: Discover/select one distinct keyword** using sourced Indonesian query suggestions and Servisac's confirmed product/service facts; niche AC service terms without evidence remain qualitative opportunities, not claimed high-volume terms.
- [ ] **Step 3: Generate a typed `EducationalArticle` object** with a useful direct answer, sections, FAQs where useful, relevant feature/article links, correct category, dates, and grounded citations.
- [ ] **Step 4: Add the new article module and aggregator import** while preserving the existing order/content and ensuring the slug is not already defined.
- [ ] **Step 5: Validate semantic uniqueness, article schema/link targets, source grounding, metadata, and Indonesian language constraints.**
- [ ] **Step 6: Run `pnpm --filter @servisac/marketing typecheck` and `pnpm --filter @servisac/marketing build`** with writer secrets removed from build environment.
- [ ] **Step 7: In real mode create a unique branch and PR only**; fail on an existing branch/PR rather than force-push; never call merge APIs.
- [ ] **Step 8: Add independent workflow** on the same UTC schedule with manual dry-run default true, scoped token, Node/package-manager setup, install, and writer invocation; scheduled runs resolve to `DRY_RUN=false`.
- [ ] **Step 9: Run script syntax/type checks and a dry-run with deterministic AI data; do not open a PR.**

### Task 4: Documentation and delivery configuration

**Files:**
- Modify: `docs/status.md`
- Modify: `AGENTS.md`
- Modify: `docs/superpowers/specs/2026-12-10-postinger-servisac-blog-generators-design.md`

- [ ] **Step 1: Document workflow schedules, required site-scoped secrets, optional Search Console data, target sitemap/content roots, PR-only policy, manual dry-run commands, and failure behavior.**
- [ ] **Step 2: Document that keyword-volume metrics remain unknown without a configured provider and that AI-agent visibility is addressed by content structure/citations, not guaranteed ranking.**
- [ ] **Step 3: Reconcile spec open decisions with the implementation, while preserving any still-unavailable credential setup as owner action.**
- [ ] **Step 4: Review final diff and provide a setup checklist for repository/environment secrets; no secrets are printed or included in repository files.**

## Self-Review

- **Spec coverage:** The separate schedules, per-site Astro formats, keyword research, uniqueness, AEO/GEO/SEO quality, grounding, dry-run, PR review policy, and optional Search Console evidence are mapped to Tasks 1–4.
- **Step scan:** Steps are one deliverable each; test-related steps are omitted because the session prohibits adding or running tests unless requested. Site typecheck/build commands remain part of workflow validation.
- **Type consistency:** Servisac article output explicitly uses the existing `EducationalArticle` shape; Postinger writes both the existing metadata record and route page.
- **Review Focus:** Failure cases are listed once above and mapped to the corresponding deterministic preflight or workflow steps.
- **Proportion:** Four tasks align with shared research, two independent site adapters, and documentation/configuration.
