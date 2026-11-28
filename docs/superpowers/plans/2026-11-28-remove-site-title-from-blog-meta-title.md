# Remove Site Title Suffix from Blog Article `<title>` Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove ` | <Site Name>` from blog article `<title>` tags across all four Astro blog sites, unify all four automated blog pipelines to a shared 50–60 char `seoTitle` rule, and backfill all 224 existing blog posts to 50–60 chars.

**Architecture:** Two-wave rollout across 5 repositories (Approach A). Wave 1 ships 4 small site code PRs (template + `check_post` max 60 + skill docs) followed by 1 `cloudflare-ai-scheduler` PR exporting shared `SEO_TITLE_MIN = 50` / `SEO_TITLE_MAX = 60` from `scripts/blog-aeo.mjs`. Wave 2 ships 4 pure content backfill PRs (one per site, no code/schema edits) bringing all 224 posts into 50–60 chars while keeping `content.config.ts` at `.max(60)`.

**Tech Stack:** Astro 5, TypeScript/Zod (`content.config.ts`), Node 20 ESM (`scripts/*.mjs`), `gh` CLI.

**Spec:** `docs/superpowers/specs/2026-11-28-remove-site-title-from-blog-meta-title-design.md`

## Global Constraints

- PR-only workflow in all 5 repos: never commit directly to `main`; every task creates a branch from up-to-date `origin/main` and opens a PR.
- Keep ` | <Site Name>` on all non-article pages (homepage, blog index, topic pages, services, projects/portfolio, contact, legal).
- Do not split `og:title` / `twitter:title` away from the page `title` prop; do not modify H1 (`title`), `description` (120–160 chars), slugs, URLs, JSON-LD `headline`, or article body prose.
- Keep `content.config.ts` at `.max(60)` (no `.min(50)` schema gate) so Wave 2 stays 100% pure content PRs and drafts never break `astro build`.
- `inasoft.id` backfills must use Indonesian engineering blog prose with English technical terms; the other three sites are English.
- After merging each PR, clean up its worktree/branch per `AGENTS.md`.

## Review Focus

1. **Non-blog pages accidentally losing ` | <Site Name>`:** Tasks 1–4 each assert that built `dist/index.html` and `dist/blog/index.html` still contain the site suffix while built `dist/blog/<slug>/index.html` does not.
2. **Pipeline stub fixtures failing the new 50–60 char range:** Task 5 updates and verifies every writer's stub fixture (`AI_STUB=1` / selfchecks) against `SEO_TITLE_MIN = 50` and `SEO_TITLE_MAX = 60`.
3. **`hendranicholas-site` local checkout currently on `feat/eu-gdpr-consent`:** Tasks 4 and 6 branch explicitly from `origin/main` (via worktree or fresh branch) so GDPR work is never mixed in.
4. **Duplicate `seoTitle`s or invalid YAML frontmatter across 224 backfilled posts:** Tasks 6–9 run a deterministic Node check verifying 100% of posts have `50 <= seoTitle.length <= 60`, zero duplicates, and clean `astro build`.
5. **Unpublished drafts (`draft: true`) or posts missing `seoTitle` skipped during backfill:** Tasks 6–9 scan every `.md`/`.mdx` file in `src/content/blog/` regardless of `draft` status.

---

## Wave 1 — Code, Checks, and Pipeline (5 PRs)

### Task 1: Remove blog `<title>` suffix and raise `seoTitle` max in `railsdev-site`

**Files:**
- Modify: `../websites/railsdev-site/src/pages/blog/[slug].astro:92-94`
- Modify: `../websites/railsdev-site/src/content.config.ts:15-16`
- Modify: `../websites/railsdev-site/.claude/skills/write-blog-article/scripts/check_post.mjs:48-50`
- Modify: `../websites/railsdev-site/.claude/skills/write-blog-article/SKILL.md:107`
- Modify: `../websites/railsdev-site/.claude/skills/write-blog-article/references/article-format.md:10`

**Interfaces:**
- Produces: Blog articles on `railsdev.io` render `<title>{data.seoTitle}</title>` with no suffix; `check_post.mjs` accepts `seoTitle` up to 60 chars.

- [ ] **Step 1: Create branch from `origin/main` in `../websites/railsdev-site`**

```bash
git -C ../websites/railsdev-site fetch origin
git -C ../websites/railsdev-site checkout -b feat/remove-blog-title-suffix origin/main
```

- [ ] **Step 2: Update blog template, schema comment, `check_post.mjs`, and skill docs**

- `src/pages/blog/[slug].astro`: change `title={`${data.seoTitle} | ${site.name}`}` to `title={data.seoTitle}`.
- `src/content.config.ts`: update comment above `seoTitle` to `// The <title> (50–60 characters; no site-name suffix is appended)` (keep `seoTitle: z.string().max(60)`).
- `.claude/skills/write-blog-article/scripts/check_post.mjs`: change max check from `49` to `60` and update the comment and error message (`seoTitle is ${data.seoTitle.length} chars (max 60)`).
- `.claude/skills/write-blog-article/SKILL.md` and `references/article-format.md`: update `≤49` / `" | RailsDev" is appended` references to `50–60 chars; rendered as <title> directly without site-name suffix`.

- [ ] **Step 3: Build and verify rendered `<title>` tags and `check:post`**

```bash
cd ../websites/railsdev-site && npm run build
node -e '
const fs = require("fs"), path = require("path");
const getTitle = (p) => (fs.readFileSync(p, "utf8").match(/<title>([^<]*)<\/title>/) || [])[1];
const home = getTitle("dist/index.html");
const blogIndex = getTitle("dist/blog/index.html");
const slugDir = fs.readdirSync("dist/blog").find((d) => d !== "index.html" && fs.existsSync(path.join("dist/blog", d, "index.html")));
const post = getTitle(path.join("dist/blog", slugDir, "index.html"));
console.log({ home, blogIndex, post });
if (!/RailsDev/.test(home) || !/RailsDev/.test(blogIndex)) throw new Error("non-blog page lost suffix");
if (/\|\s*RailsDev\s*$/.test(post)) throw new Error("blog post still has suffix: " + post);
'
```
Expected: `astro build` succeeds; `home` and `blogIndex` include `RailsDev`; `post` has no `| RailsDev` suffix.

- [ ] **Step 4: Commit and open PR**

```bash
git -C ../websites/railsdev-site add src/pages/blog/[slug].astro src/content.config.ts .claude/skills/write-blog-article/
git -C ../websites/railsdev-site commit -m "feat(blog): remove site title suffix from article meta title"
git -C ../websites/railsdev-site push -u origin feat/remove-blog-title-suffix
gh pr create --repo "$(git -C ../websites/railsdev-site remote get-url origin)" --head feat/remove-blog-title-suffix --title "feat(blog): remove site title suffix from article meta title" --body "Wave 1 PR for removing '| RailsDev' from blog article <title> tags and raising check_post seoTitle max to 60."
```

---

### Task 2: Remove blog `<title>` suffix and raise `seoTitle` max in `inasoft-site`

**Files:**
- Modify: `../websites/inasoft-site/src/pages/blog/[category]/[subcategory]/[slug].astro:206-208`
- Modify: `../websites/inasoft-site/src/content.config.ts:30-31`
- Modify: `../websites/inasoft-site/.claude/skills/write-blog-article/scripts/check_post.mjs:49-50`
- Modify: `../websites/inasoft-site/.claude/skills/write-blog-article/SKILL.md:94`
- Modify: `../websites/inasoft-site/.claude/skills/write-blog-article/references/article-format.md:10`

**Interfaces:**
- Produces: Blog articles on `inasoft.id` render `<title>{data.seoTitle}</title>` with no suffix; `check_post.mjs` accepts `seoTitle` up to 60 chars; `npm run audit:seo` passes.

- [ ] **Step 1: Create branch from `origin/main` in `../websites/inasoft-site`**

```bash
git -C ../websites/inasoft-site fetch origin
git -C ../websites/inasoft-site checkout -b feat/remove-blog-title-suffix origin/main
```

- [ ] **Step 2: Update blog template, schema comment, `check_post.mjs`, and skill docs**

- `src/pages/blog/[category]/[subcategory]/[slug].astro`: change `title={`${data.seoTitle} | INASOFT`}` to `title={data.seoTitle}`.
- `src/content.config.ts`: update comment above `seoTitle` to `/** <title> (50–60 chars; no site-name suffix is appended). */` (keep `seoTitle: z.string().max(60)`).
- `.claude/skills/write-blog-article/scripts/check_post.mjs`: change max check from `50` to `60` and update the error message (`seoTitle is ${data.seoTitle.length} chars (max 60)`).
- `.claude/skills/write-blog-article/SKILL.md` and `references/article-format.md`: update `≤50` / `" | INASOFT" is appended` references to `50–60 chars; rendered as <title> directly without site-name suffix`.

- [ ] **Step 3: Build, run `audit:seo`, and verify rendered `<title>` tags**

```bash
cd ../websites/inasoft-site && npm run build && npm run audit:seo
node -e '
const fs = require("fs"), path = require("path");
const getTitle = (p) => (fs.readFileSync(p, "utf8").match(/<title>([^<]*)<\/title>/) || [])[1];
const home = getTitle("dist/index.html");
const blogIndex = getTitle("dist/blog/index.html");
function findArticle(dir, depth = 0) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { const r = findArticle(p, depth + 1); if (r) return r; }
    else if (depth >= 3 && e.name === "index.html") return p;
  }
}
const post = getTitle(findArticle("dist/blog"));
console.log({ home, blogIndex, post });
if (!/INASOFT/.test(home) || !/INASOFT/.test(blogIndex)) throw new Error("non-blog page lost suffix");
if (/\|\s*INASOFT\s*$/.test(post)) throw new Error("blog post still has suffix: " + post);
'
```
Expected: `astro build` and `audit:seo` pass; `home` and `blogIndex` keep `INASOFT`; `post` has no `| INASOFT` suffix.

- [ ] **Step 4: Commit and open PR**

```bash
git -C ../websites/inasoft-site add src/pages/blog/ src/content.config.ts .claude/skills/write-blog-article/
git -C ../websites/inasoft-site commit -m "feat(blog): remove site title suffix from article meta title"
git -C ../websites/inasoft-site push -u origin feat/remove-blog-title-suffix
gh pr create --repo "$(git -C ../websites/inasoft-site remote get-url origin)" --head feat/remove-blog-title-suffix --title "feat(blog): remove site title suffix from article meta title" --body "Wave 1 PR for removing '| INASOFT' from blog article <title> tags and raising check_post seoTitle max to 60."
```

---

### Task 3: Remove blog `<title>` suffix and raise `seoTitle` max in `fullstackwebdev-site`

**Files:**
- Modify: `../websites/fullstackwebdev-site/src/pages/blog/[slug].astro:52-54`
- Modify: `../websites/fullstackwebdev-site/src/content.config.ts:23-25`
- Modify: `../websites/fullstackwebdev-site/scripts/check-post.mjs:164-166`

**Interfaces:**
- Produces: Blog articles on `fullstackweb.dev` render `<title>{seoTitle ?? title}</title>` with no suffix; `check-post.mjs` accepts `seoTitle` up to 60 chars.

- [ ] **Step 1: Create branch from `origin/main` in `../websites/fullstackwebdev-site`**

```bash
git -C ../websites/fullstackwebdev-site fetch origin
git -C ../websites/fullstackwebdev-site checkout -b feat/remove-blog-title-suffix origin/main
```

- [ ] **Step 2: Update blog template, schema comment, and `check-post.mjs`**

- `src/pages/blog/[slug].astro`: change `title={`${seoTitle ?? title} | ${SITE.name}`}` to `title={seoTitle ?? title}`.
- `src/content.config.ts`: update comment above `seoTitle` to note no site-name suffix is appended (keep `seoTitle: z.string().max(60).optional()`).
- `scripts/check-post.mjs`: change max check from `39` to `60` (`seoTitle is ${data.seoTitle.length} chars (max 60)`).

- [ ] **Step 3: Build, run unit tests, and verify rendered `<title>` tags**

```bash
cd ../websites/fullstackwebdev-site && npm test && npm run build
node -e '
const fs = require("fs"), path = require("path");
const getTitle = (p) => (fs.readFileSync(p, "utf8").match(/<title>([^<]*)<\/title>/) || [])[1];
const home = getTitle("dist/index.html");
const blogIndex = getTitle("dist/blog/index.html");
const slugDir = fs.readdirSync("dist/blog").find((d) => !["index.html", "topic"].includes(d) && fs.existsSync(path.join("dist/blog", d, "index.html")));
const post = getTitle(path.join("dist/blog", slugDir, "index.html"));
console.log({ home, blogIndex, post });
if (!/Full-Stack Web Dev/.test(home) || !/Full-Stack Web Dev/.test(blogIndex)) throw new Error("non-blog page lost suffix");
if (/\|\s*Full-Stack Web Dev\s*$/.test(post)) throw new Error("blog post still has suffix: " + post);
'
```
Expected: `npm test` and `astro build` pass; `home` and `blogIndex` keep `Full-Stack Web Dev`; `post` has no `| Full-Stack Web Dev` suffix.

- [ ] **Step 4: Commit and open PR**

```bash
git -C ../websites/fullstackwebdev-site add src/pages/blog/[slug].astro src/content.config.ts scripts/check-post.mjs
git -C ../websites/fullstackwebdev-site commit -m "feat(blog): remove site title suffix from article meta title"
git -C ../websites/fullstackwebdev-site push -u origin feat/remove-blog-title-suffix
gh pr create --repo "$(git -C ../websites/fullstackwebdev-site remote get-url origin)" --head feat/remove-blog-title-suffix --title "feat(blog): remove site title suffix from article meta title" --body "Wave 1 PR for removing '| Full-Stack Web Dev' from blog article <title> tags and raising check-post seoTitle max to 60."
```

---

### Task 4: Remove blog `<title>` suffix in `hendranicholas-site`

**Files:**
- Modify: `../websites/hendranicholas-site/src/pages/blog/[slug].astro:75-77`
- Modify: `../websites/hendranicholas-site/src/content.config.ts:10-12`

**Interfaces:**
- Produces: Blog articles on `hendranicholas.com` render `<title>{seoTitle ?? title}</title>` with no suffix.

- [ ] **Step 1: Create an isolated worktree from `origin/main` in `../websites/hendranicholas-site`**

*(Local checkout is on `feat/eu-gdpr-consent`; use a worktree so that branch is left untouched.)*

```bash
git -C ../websites/hendranicholas-site fetch origin
git -C ../websites/hendranicholas-site worktree add ../hendranicholas-site-title-suffix -b feat/remove-blog-title-suffix origin/main
```

- [ ] **Step 2: Update blog template and schema comment**

- `src/pages/blog/[slug].astro`: change `title={`${seoTitle ?? title} | ${site.name}`}` to `title={seoTitle ?? title}`.
- `src/content.config.ts`: update comment above `seoTitle` to note no site-name suffix is appended (keep `seoTitle: z.string().max(60).optional()`).

- [ ] **Step 3: Build, run tests, and verify rendered `<title>` tags**

```bash
cd ../websites/hendranicholas-site-title-suffix && npm ci --ignore-scripts 2>/dev/null || ln -s ../hendranicholas-site/node_modules node_modules
npm test && npm run build
node -e '
const fs = require("fs"), path = require("path");
const getTitle = (p) => (fs.readFileSync(p, "utf8").match(/<title>([^<]*)<\/title>/) || [])[1];
const home = getTitle("dist/index.html");
const blogIndex = getTitle("dist/blog/index.html");
const slugDir = fs.readdirSync("dist/blog").find((d) => !["index.html", "topic"].includes(d) && fs.existsSync(path.join("dist/blog", d, "index.html")));
const post = getTitle(path.join("dist/blog", slugDir, "index.html"));
console.log({ home, blogIndex, post });
if (!/Hendra Nicholas/.test(home) || !/Hendra Nicholas/.test(blogIndex)) throw new Error("non-blog page lost suffix");
if (/\|\s*Hendra Nicholas\s*$/.test(post)) throw new Error("blog post still has suffix: " + post);
'
```
Expected: `npm test` and `astro build` pass; `home` and `blogIndex` keep `Hendra Nicholas`; `post` has no `| Hendra Nicholas` suffix.

- [ ] **Step 4: Commit and open PR**

```bash
git -C ../websites/hendranicholas-site-title-suffix add src/pages/blog/[slug].astro src/content.config.ts
git -C ../websites/hendranicholas-site-title-suffix commit -m "feat(blog): remove site title suffix from article meta title"
git -C ../websites/hendranicholas-site-title-suffix push -u origin feat/remove-blog-title-suffix
gh pr create --repo "$(git -C ../websites/hendranicholas-site remote get-url origin)" --head feat/remove-blog-title-suffix --title "feat(blog): remove site title suffix from article meta title" --body "Wave 1 PR for removing '| Hendra Nicholas' from blog article <title> tags."
```

---

### Task 5: Unify all four blog writers to shared `50–60` char `seoTitle` in `cloudflare-ai-scheduler`

*(Merge Tasks 1–4 first before merging this PR.)*

**Files:**
- Modify: `scripts/blog-aeo.mjs:17-20,314-322`
- Modify: `scripts/railsdev-blog-writer.mjs:166,171-182,256,261,380`
- Modify: `scripts/inasoft-blog-writer.mjs:202,208-210,248-249,337,349,482`
- Modify: `scripts/fullstackweb-blog-writer.mjs:225,288-291,307-309,395-396,480,635`
- Modify: `scripts/hendranicholas-blog-writer.mjs:221,234-236,287-288,369,529`
- Modify: `scripts/blog-aeo-selfcheck.mjs:175-182`
- Modify: `scripts/hendranicholas-blog-selfcheck.mjs:23-30`

**Interfaces:**
- Produces: `export const SEO_TITLE_MIN = 50` and `export const SEO_TITLE_MAX = 60` in `scripts/blog-aeo.mjs`, imported by all four blog writers. `validateAeoGeo` defaults `seoTitleMin`/`seoTitleMax` to those constants while preserving optional per-call overrides.

- [ ] **Step 1: Create branch from `origin/main` in `cloudflare-ai-scheduler`**

```bash
git fetch origin
git checkout -b feat/unify-blog-seotitle-50-60 origin/main
```

- [ ] **Step 2: Add failing assertions in `scripts/blog-aeo-selfcheck.mjs` and `scripts/hendranicholas-blog-selfcheck.mjs`**

- In `scripts/blog-aeo-selfcheck.mjs`: import `SEO_TITLE_MIN, SEO_TITLE_MAX` from `./blog-aeo.mjs` and assert `SEO_TITLE_MIN === 50` and `SEO_TITLE_MAX === 60`; keep existing custom-override tests (`seoTitleMin: 40, seoTitleMax: 50`).
- In `scripts/hendranicholas-blog-selfcheck.mjs`: update stub assertion to `base.seoTitle.length >= 50 && base.seoTitle.length <= 60`, assert `"x".repeat(49)` fails, `"x".repeat(50)` passes, `"x".repeat(60)` passes, `"x".repeat(61)` fails.

- [ ] **Step 3: Run selfchecks to confirm they fail before implementation**

```bash
npm run aeo:selfcheck; npm run hendranicholas:selfcheck
```
Expected: FAIL (`SEO_TITLE_MIN` not exported; `base.seoTitle.length` is 42, outside 50–60).

- [ ] **Step 4: Export `SEO_TITLE_MIN` / `SEO_TITLE_MAX` in `scripts/blog-aeo.mjs` and update all four blog writers**

- `scripts/blog-aeo.mjs`:
  - Export `export const SEO_TITLE_MIN = 50;` and `export const SEO_TITLE_MAX = 60;`.
  - Use `cfg.seoTitleMin ?? SEO_TITLE_MIN` and `cfg.seoTitleMax ?? SEO_TITLE_MAX` inside `validateAeoGeo`.
- All four writers (`railsdev-blog-writer.mjs`, `inasoft-blog-writer.mjs`, `fullstackweb-blog-writer.mjs`, `hendranicholas-blog-writer.mjs`):
  - Import `SEO_TITLE_MIN, SEO_TITLE_MAX` from `./blog-aeo.mjs` and delete local per-site `SEO_TITLE_MIN` / `SEO_TITLE_MAX` constants and suffix comments.
  - Ensure prompts (`topicPrompt` and metadata-repair prompt) state `seoTitle: ${SEO_TITLE_MIN}-${SEO_TITLE_MAX} chars (no site name suffix)`.
  - Update stub `seoTitle` strings so every stub lands cleanly in 50–60 chars:
    - `railsdev-blog-writer.mjs` (lines 166, 261): e.g. `"Rails Migration Testing Guide for Zero-Downtime Deploys"` (55 chars).
    - `inasoft-blog-writer.mjs` (lines 202, 349): e.g. `"Panduan Praktis Implementasi AI untuk Bisnis di Indonesia"` (57 chars).
    - `hendranicholas-blog-writer.mjs` (line 221): e.g. `"FastAPI Dependency Injection and Pydantic v2 Setup Guide"` (56 chars).
    - `fullstackweb-blog-writer.mjs`: verify every entry in `STUB_SPECS` yields `50 <= stubArticle(topic).seoTitle.length <= 60`.

- [ ] **Step 5: Run all selfchecks and typecheck**

```bash
npm run aeo:selfcheck && npm run hendranicholas:selfcheck && npm run typecheck
node -e '
import("./scripts/fullstackweb-blog-writer.mjs").then((m) => {
  for (const t of ["Node", "React", "Next.js", "Rails", "AI Engineering and Integration"]) {
    const s = m.stubArticle(t);
    if (s.seoTitle.length < 50 || s.seoTitle.length > 60) {
      throw new Error(`fullstackweb stub ${t} seoTitle ${s.seoTitle.length}c: ${s.seoTitle}`);
    }
  }
  console.log("fullstackweb stubs ok");
});
'
```
Expected: all checks pass with exit code 0.

- [ ] **Step 6: Commit spec, plan, and code changes; open PR and verify `dry_run=true`**

```bash
git add docs/superpowers/specs/2026-11-28-remove-site-title-from-blog-meta-title-design.md docs/superpowers/plans/2026-11-28-remove-site-title-from-blog-meta-title.md scripts/
git commit -m "feat(blogs): unify seoTitle budget to 50-60 chars across all four writers"
git push -u origin feat/unify-blog-seotitle-50-60
gh pr create --title "feat(blogs): unify seoTitle budget to 50-60 chars across all four writers" --body "Wave 1 scheduler PR: removes per-site suffix math and exports shared SEO_TITLE_MIN=50 / SEO_TITLE_MAX=60 from blog-aeo.mjs."
```
After Wave 1 site PRs and this PR merge, dispatch `dry_run=true` on the blog workflows to confirm generated `seoTitle` logs 50–60 chars.

---

## Wave 2 — Pure Content Backfill (4 PRs, after Wave 1 merges)

> **Shared backfill verification command** (run inside each site repo before committing):
> ```bash
> node -e '
> const fs = require("fs"), path = require("path");
> function walk(d) {
>   let out = [];
>   for (const e of fs.readdirSync(d, { withFileTypes: true })) {
>     const p = path.join(d, e.name);
>     if (e.isDirectory()) out.push(...walk(p));
>     else if (/\.mdx?$/.test(e.name)) out.push(p);
>   }
>   return out;
> }
> const seen = new Map(), errs = [];
> for (const f of walk("src/content/blog")) {
>   const m = fs.readFileSync(f, "utf8").match(/^seoTitle:\s*(.+)$/m);
>   if (!m) { errs.push(`MISSING: ${f}`); continue; }
>   let v = m[1].trim();
>   if ((v.startsWith("\"") && v.endsWith("\"")) || (v.startsWith("\x27") && v.endsWith("\x27"))) v = v.slice(1, -1);
>   if (v.length < 50 || v.length > 60) errs.push(`LEN(${v.length}): ${f} -> ${v}`);
>   const key = v.toLowerCase();
>   if (seen.has(key)) errs.push(`DUP: ${f} == ${seen.get(key)}`);
>   seen.set(key, f);
> }
> if (errs.length) { console.error(errs.join("\n")); process.exit(1); }
> console.log(`OK: ${seen.size} posts, all 50-60 chars, 0 duplicates`);
> '
> ```

### Task 6: Backfill 13 `seoTitle`s in `hendranicholas-site`

**Files:**
- Modify: 13 markdown files under `../websites/hendranicholas-site/src/content/blog/` (5 missing `seoTitle`, 8 `< 50` chars).

- [ ] **Step 1: Create worktree from `origin/main`**

```bash
git -C ../websites/hendranicholas-site fetch origin
git -C ../websites/hendranicholas-site worktree add ../hendranicholas-site-backfill-seotitle -b content/backfill-seotitle-50-60 origin/main
```

- [ ] **Step 2: Rewrite/add `seoTitle` (50–60 chars, English, keyword-aware, no site name) on all 13 posts**
- [ ] **Step 3: Run shared backfill verification script + `npm run build` + `npm test`**

Expected: `OK: 14 posts, all 50-60 chars, 0 duplicates` and clean `astro build`.

- [ ] **Step 4: Commit and open PR**

```bash
git -C ../websites/hendranicholas-site-backfill-seotitle add src/content/blog/
git -C ../websites/hendranicholas-site-backfill-seotitle commit -m "content(blog): backfill seoTitle to 50-60 chars across all posts"
git -C ../websites/hendranicholas-site-backfill-seotitle push -u origin content/backfill-seotitle-50-60
gh pr create --repo "$(git -C ../websites/hendranicholas-site remote get-url origin)" --head content/backfill-seotitle-50-60 --title "content(blog): backfill seoTitle to 50-60 chars" --body "Wave 2 pure content backfill: updates 13 posts (5 missing, 8 <50c) to 50-60 char keyword-first seoTitles."
```

---

### Task 7: Backfill 58 `seoTitle`s in `fullstackwebdev-site`

**Files:**
- Modify: 58 markdown files under `../websites/fullstackwebdev-site/src/content/blog/` (12 missing `seoTitle`, 46 `< 50` chars).

- [ ] **Step 1: Create branch from `origin/main`**

```bash
git -C ../websites/fullstackwebdev-site fetch origin
git -C ../websites/fullstackwebdev-site checkout -b content/backfill-seotitle-50-60 origin/main
```

- [ ] **Step 2: Rewrite/add `seoTitle` (50–60 chars, English, keyword-aware, no site name) on all 58 posts**
- [ ] **Step 3: Run shared backfill verification script + `npm run build` + `npm test`**

Expected: `OK: 59 posts, all 50-60 chars, 0 duplicates` and clean `astro build`.

- [ ] **Step 4: Commit and open PR**

```bash
git -C ../websites/fullstackwebdev-site add src/content/blog/
git -C ../websites/fullstackwebdev-site commit -m "content(blog): backfill seoTitle to 50-60 chars across all posts"
git -C ../websites/fullstackwebdev-site push -u origin content/backfill-seotitle-50-60
gh pr create --repo "$(git -C ../websites/fullstackwebdev-site remote get-url origin)" --head content/backfill-seotitle-50-60 --title "content(blog): backfill seoTitle to 50-60 chars" --body "Wave 2 pure content backfill: updates 58 posts (12 missing, 46 <50c) to 50-60 char keyword-first seoTitles."
```

---

### Task 8: Backfill 61 `seoTitle`s in `railsdev-site`

**Files:**
- Modify: 61 markdown files under `../websites/railsdev-site/src/content/blog/` (`< 50` chars).

- [ ] **Step 1: Create branch from `origin/main`**

```bash
git -C ../websites/railsdev-site fetch origin
git -C ../websites/railsdev-site checkout -b content/backfill-seotitle-50-60 origin/main
```

- [ ] **Step 2: Rewrite `seoTitle` (50–60 chars, English, keyword-aware, no site name) on all 61 posts**
- [ ] **Step 3: Run shared backfill verification script + `npm run build`**

Expected: `OK: 62 posts, all 50-60 chars, 0 duplicates` and clean `astro build`.

- [ ] **Step 4: Commit and open PR**

```bash
git -C ../websites/railsdev-site add src/content/blog/
git -C ../websites/railsdev-site commit -m "content(blog): backfill seoTitle to 50-60 chars across all posts"
git -C ../websites/railsdev-site push -u origin content/backfill-seotitle-50-60
gh pr create --repo "$(git -C ../websites/railsdev-site remote get-url origin)" --head content/backfill-seotitle-50-60 --title "content(blog): backfill seoTitle to 50-60 chars" --body "Wave 2 pure content backfill: updates 61 posts (<50c) to 50-60 char keyword-first seoTitles."
```

---

### Task 9: Backfill 92 `seoTitle`s in `inasoft-site`

**Files:**
- Modify: 92 markdown files under `../websites/inasoft-site/src/content/blog/` (`< 50` chars, including drafts).

- [ ] **Step 1: Create branch from `origin/main`**

```bash
git -C ../websites/inasoft-site fetch origin
git -C ../websites/inasoft-site checkout -b content/backfill-seotitle-50-60 origin/main
```

- [ ] **Step 2: Rewrite `seoTitle` (50–60 chars, Bahasa Indonesia + English technical terms, keyword-aware, no site name) on all 92 posts**
- [ ] **Step 3: Run shared backfill verification script + `npm run build` + `npm run audit:seo`**

Expected: `OK: 100 posts, all 50-60 chars, 0 duplicates`, clean `astro build`, and `audit:seo` passes.

- [ ] **Step 4: Commit and open PR**

```bash
git -C ../websites/inasoft-site add src/content/blog/
git -C ../websites/inasoft-site commit -m "content(blog): backfill seoTitle to 50-60 chars across all posts"
git -C ../websites/inasoft-site push -u origin content/backfill-seotitle-50-60
gh pr create --repo "$(git -C ../websites/inasoft-site remote get-url origin)" --head content/backfill-seotitle-50-60 --title "content(blog): backfill seoTitle to 50-60 chars" --body "Wave 2 pure content backfill: updates 92 posts (<50c) to 50-60 char Indonesian keyword-first seoTitles."
```
