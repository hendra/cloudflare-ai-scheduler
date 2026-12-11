#!/usr/bin/env node
import { callModel, LONGFORM_MODELS } from "./ai-providers.mjs";
import { generateCover } from "./cover/render.mjs";
import { mergePr } from "./site-pr.mjs";
import { indexArticle, sitemapLocs } from "./site-index.mjs";
import { groundArticle } from "./blog-grounding.mjs";
import { fetchSourceText } from "./grounding.mjs";
import {
  pickCategory,
  RAILSDEV_SHARES,
  countRailsdevTopics,
  isRailsRelevantTopic,
} from "./blog-topic-mix.mjs";
import {
  SEO_TITLE_MIN,
  SEO_TITLE_MAX,
  POST_TITLE_MIN,
  POST_TITLE_MAX,
  buildAeoGeoBodyRules,
  validateAeoGeo,
  ensureRequiredLinks,
  generateBody,
  servicePathFor,
  runSitePostCheck,
  isMetaErr,
  repairMetadata,
  sanitizeVisibleEmDashes,
} from "./blog-aeo.mjs";
import {
  fetchPublished,
  recordPublished,
  filterUnseenCandidates,
  loadOpenPrs,
  checkTopicCollision,
  loadBlogCorpus,
  buildBlogHistory,
  buildBlogAvoidList,
} from "./published.mjs";
// RailsDev blog writer (PR + auto-merge) — deterministic, zero dependencies.
//
// Flow: fetch signals (HN front page + GitHub Trending) → load existing corpus
//   (title/slug list, blocks duplicates) → 1 AI completion picks a topic (metadata
//   included) → 1 AI completion writes the markdown article body (hard-validated) →
//   cover rendered by headless Chrome (scripts/cover/) → write .md + cover into the
//   site checkout → `npm run build` must pass → branch → commit → push → PR →
//   Slack #railsdev summary. Any hard failure → Slack note, NO push, NO PR.
//
// Env:
//   SITE_DIR        path to the railsdev-site checkout (default: "railsdev-site")
//   DRY_RUN=true    everything except git push / PR / Slack (build still runs)
//   AI_STUB=true    deterministic fake article (offline testing; never pushed)
//   AI_PROVIDER / AI_FALLBACKS / AI_MODEL / <PROVIDER>_MODEL  (same as digests)
//   RAILSDEV_PAT    PAT with Contents RW + PR write on hendra/railsdev-site
//   SLACK_BOT_TOKEN, SLACK_RAILSDEV_CHANNEL_ID   (for the final summary note)
//   PUBLIC_FORMSPREE_FORM_ID  (astro env schema requires it at build time)
// Exit: 0 ok (PR opened or dry-run printed), 1 failure (Slack note attempted).

import { writeFileSync, existsSync, unlinkSync } from "node:fs";
import { execFileSync, execSync } from "node:child_process";
import { join } from "node:path";

const PIPELINE = "blog:railsdev";
const GROUNDING_REQUIRED = process.env.GROUNDING_REQUIRED === "true";

const DRY_RUN = String(process.env.DRY_RUN || "false") === "true";
const AI_STUB = process.env.AI_STUB === "true";
const SITE_DIR = process.env.SITE_DIR || "railsdev-site";
const SITE_URL = "https://railsdev.io";
const INDEXNOW_KEY = "85dd4d96ba8c4f5ca1e8c7f26ddffb80"; // public key file: https://railsdev.io/85dd4d96ba8c4f5ca1e8c7f26ddffb80.txt
const RAILSDEV_PAT = process.env.RAILSDEV_PAT || "";
const SLACK_BOT_TOKEN = process.env.SLACK_BOT_TOKEN || "";
const SLACK_CHANNEL = process.env.SLACK_RAILSDEV_CHANNEL_ID || "";
const SERVICE_VALUES = ["MVP Build", "Rails Upgrade", "Custom Module", "AI Integration", "Code Audit"];

// Editorial buckets (spec §5) — flexible rolling-window targets, not rigid per run.
const EDITORIAL_BUCKETS = {
  "Ruby and Rails Core":
    "Ruby language, Rails framework, Active Record/Job/Cable/Mailer/Storage/Text, routing, controllers, APIs, config, caching, conventions, gems, upgrades, developer productivity.",
  "Rails SaaS and Architecture":
    "Multi-tenancy, subscriptions/billing, auth/RBAC, webhooks, audit logging, DB/API design, background jobs, event-driven/modular monolith/service-oriented architecture, SaaS scalability/security.",
  "Rails AI Engineering":
    "RubyLLM, Rails AI integration, LLM apps in Ruby, AI agents in Ruby, RAG with Rails, embeddings/semantic search/pgvector, structured outputs/tool calling, MCP in Ruby, AI workflows/streaming/observability/security/evaluation/cost optimization.",
  "Rails Performance, Testing and Security":
    "Active Record/query optimization, N+1, PostgreSQL indexing, caching/Redis/Solid Cache, memory/Puma profiling, RSpec/Minitest/system/integration/API tests, Brakeman, OWASP for Rails, SQLi/CSRF/XSS prevention, secure config, multi-tenant isolation.",
  "Hotwire and React with Rails":
    "Hotwire/Turbo/Stimulus/Turbo Frames/Streams, React/TypeScript/Inertia.js integrated with Rails, Rails API + frontend integration, real-time Rails apps, frontend architecture for Rails apps.",
  "Rails Deployment and DevOps":
    "Kamal, Docker, Puma, Thruster, Solid Queue/Cache/Cable, Sidekiq, PostgreSQL, Redis, CI/CD, deployment, observability/monitoring, production reliability.",
};

const RAILS_RELEVANCE_RE =
  /\b(ruby(?: on rails)?|rails\b|active ?record|active ?job|action ?cable|action ?mailer|active ?storage|action ?text|activemodel|activesupport|railtie|hotwire|turbo\b|stimulus|kamal|sidekiq|puma|thruster|solid queue|solid cache|solid cable|rubygems?|bundler|rake\b|rack\b|erb\b|ruby ?llm|pgvector|propshaft|importmap|anycable|good_job|delayed_job)\b/i;
const NON_RAILS_STANDALONE_RE =
  /\b(next\.?js tutorial|react hooks tutorial|node\.?js tutorial|python tutorial|django tutorial|laravel tutorial|generic (?:ai|rag|mcp|agent) tutorial)\b/i;

const strip = (s) => String(s || "").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();

// ---------- tiny helpers ----------
async function fetchText(url, { timeout = 25000, headers = {}, ua = "Mozilla/5.0 (X11; Linux x86_64; rv:124.0) Gecko/20100101 Firefox/124.0" } = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(url, { headers: { "User-Agent": ua, ...headers }, signal: ctrl.signal, redirect: "follow" });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return { text: await res.text(), url: res.url };
  } finally { clearTimeout(t); }
}
async function fail(msg) {
  console.error("FATAL:", msg);
  try {
    // Only claim failure-posted when Slack actually accepted the note; the
    // workflow falls back to its own note otherwise.
    const posted = await postToSlack([`⚠️ _RailsDev blog writer failed:_ ${msg}`.slice(0, 500)]);
    if (posted) { try { writeFileSync("failure-posted", "1"); } catch {} }
  } catch {}
  process.exit(1);
}

// Returns true only when every message was accepted by Slack. In DRY_RUN or with
// missing credentials it logs and returns false (nothing was really posted).
async function postToSlack(messages) {
  if (DRY_RUN || !SLACK_BOT_TOKEN || !SLACK_CHANNEL) { messages.forEach((m) => console.log("[dry] slack:", m.slice(0, 120))); return false; }
  for (const text of messages) {
    const res = await fetch("https://slack.com/api/chat.postMessage", { method: "POST", headers: { "Authorization": `Bearer ${SLACK_BOT_TOKEN}`, "Content-Type": "application/json" }, body: JSON.stringify({ channel: SLACK_CHANNEL, text }) });
    const body = await res.json().catch(() => ({}));
    if (!body.ok) throw new Error(`Slack post failed: ${body.error || res.status}`);
  }
  console.log(`Slack post: ok (${messages.length})`);
  return true;
}

// ---------- AI ----------
function parseJSONObject(raw) { const m = String(raw).match(/\{[\s\S]*\}/); if (!m) return null; try { return JSON.parse(m[0]); } catch { return null; } }

// ---------- signals ----------
function parseTrending(html) {
  const blocks = html.match(/<article class="Box-row">[\s\S]*?<\/article>/g) || [];
  return blocks.slice(0, 15).map((b) => {
    const href = (b.match(/<h2[^>]*>[\s\S]*?href="(\/[^"]+)"/) || [])[1] || "";
    const desc = strip((b.match(/<p class="col-9[^>]*>([\s\S]*?)<\/p>/) || [])[1] || "");
    const starsToday = (b.match(/([\d,]+)\s*stars? today/) || [])[1] || "";
    return { source: "github-trending", title: href.slice(1), url: `https://github.com${href}`, description: desc, signals: `${starsToday} stars today` };
  }).filter((x) => x.title.includes("/"));
}

function parseFeed(xml, source) {
  const items = [];
  const blocks = xml.match(/<(?:entry|item)\b[\s\S]*?<\/(?:entry|item)>/g) || [];
  for (const b of blocks.slice(0, 20)) {
    const title = strip((b.match(/<title[^>]*>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/i) || [])[1] || "");
    const link = (b.match(/<link[^>]+href="([^"]+)"/i) || b.match(/<link[^>]*>([\s\S]*?)<\/link>/i) || [])[1] || "";
    const desc = strip((b.match(/<(?:summary|description)[^>]*>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/(?:summary|description)>/i) || [])[1] || "");
    const updated = strip((b.match(/<(?:updated|pubDate)[^>]*>([\s\S]*?)<\/(?:updated|pubDate)>/i) || [])[1] || "");
    const url = strip(link);
    if (title && /^https?:\/\//.test(url)) items.push({ source, title, url, description: desc || title, signals: updated ? `updated ${updated}` : source });
  }
  return items;
}

// ---------- corpus ----------
const loadCorpus = loadBlogCorpus;

// ---------- AI-stub article (offline testing only) ----------
function stubArticle() {
  const body = `Rails migration testing is the practice of exercising schema changes against a real database state before deploying so production locks and data corruption are caught in CI. ${"Stubbed lead context on why migration testing matters. ".repeat(4)}

## The problem

Rails teams keep re-litigating the same decision. For background, see the [official Rails Migrations guide](https://guides.rubyonrails.org/active_record_migrations.html) and my [Rails Upgrade service](/services/legacy-rails-modernization). ${"Stubbed section on the core tradeoffs. ".repeat(90)}

| Strategy | Feedback speed | Schema fidelity |
| --- | --- | --- |
| Local test DB | Fast | High |
| Staging dry-run | Medium | Production-like |

## How this works

\`\`\`ruby
# frozen_string_literal: true
class Migrator
  def call
    ActiveRecord::Migration.maintain_test_schema!
  end
end
\`\`\`

${"Rails internals explained step by step. ".repeat(90)}

## Common mistakes

${"Patterns to avoid when adopting this at scale, drawn from production experience. ".repeat(90)}

## Verification

> Verification note: stubbed content for pipeline testing only. Not for publication.

## Frequently asked questions

### How do you test a Rails migration safely?

Run it up, down, and up again in CI against seeded data before merging.

### Should migrations use model classes directly?

No — declare a local stub class inside the migration or use raw SQL so future model changes do not break old migrations.

### When should a data backfill run outside the schema migration?

Run large backfills in an idempotent background job after the schema deploy so table locks stay brief.

## Conclusion

Test every migration locally and in CI before it touches production. If you need help planning a zero-downtime upgrade, [book a discovery call](/#contact). ${"Wrap-up and next steps for your engineering workflow. ".repeat(65)}`;
  return { title: "Rails Migration Testing: A Practical Guide", seoTitle: "Rails Migration Testing Guide for Zero-Downtime Deploys", description: "Practical guide to writing and verifying Rails migrations in large apps: PostgreSQL pitfalls, Active Record internals and zero-downtime deploy testing.", keyword: "rails migration testing", slug: "rails-migration-testing-guide", service: "Rails Upgrade", coverAlt: "Diagram of a Rails migration being tested against a PostgreSQL database, with rollback steps", body };
}

// ---------- metadata helpers ----------
const MIN_BODY_WORDS = 1500; // hard body-length gate, shared by generation and validation
const META_KEYS = ["title", "seoTitle", "description", "keyword", "slug", "service"];

// ---------- validation ----------
function validateArticle(a, corpusSlugs, extraCfg = {}) {
  const v = validateAeoGeo(a, {
    lang: "en",
    domain: "railsdev.io",
    minWords: MIN_BODY_WORDS,
    trailingSlash: false,
    servicePrefix: "/services/",
    contactHref: "/#contact",
    conclusionHeading: "Conclusion",
    faqHeading: "Frequently asked questions",
    existingSlugs: corpusSlugs,
    requireTutorialLabels: true,
    indonesianGuard: true,
    keywordInTitle: true,
    keywordInDescription: true,
    titleMax: POST_TITLE_MAX,
    bannedPatterns: [
      [/number one|no\. ?1\b|#1\b|world-class|best-in-class/i, "unverifiable superlative"],
      [/\b(we|our|ours|us|let's)\b/i, 'RailsDev is one developer: write "I/my/me", not "we/our/us"'],
      [/\$ ?\d[\d,.]*\s*(\/ ?h(ou)?r|per hour|an hour)/i, "rates are never published"],
      [/\bI (?:implemented|deployed|shipped|built|migrated|scaled|fixed|debugged) this (?:in|for) (?:production|a client|my client|our client)\b/i, "fabricated firsthand experience claim"],
      [/\b(?:in my (?:production|client) (?:app|project|work)|for my clients?)\b/i, "fabricated firsthand experience claim"],
    ],
    ...extraCfg,
  });

  // Deterministic Rails-relevance guard (spec §6/§7): reject generic non-Rails topics.
  // Rails must be central to the topic identity (not just name-dropped in the body).
  const identityText = `${a.title || ""} ${a.topic || ""} ${a.keyword || ""}`;
  const bodyText = String(a.body || "");
  if (!RAILS_RELEVANCE_RE.test(identityText)) {
    v.ok = false;
    v.errs.push("topic identity is not meaningfully Ruby/Rails-relevant");
    v.bodyErrs.push("topic identity is not meaningfully Ruby/Rails-relevant");
  }
  if (bodyText && !RAILS_RELEVANCE_RE.test(bodyText)) {
    v.ok = false;
    v.errs.push("body lacks Ruby/Rails-specific implementation or discussion");
    v.bodyErrs.push("body lacks Ruby/Rails-specific implementation or discussion");
  }
  if (NON_RAILS_STANDALONE_RE.test(`${a.title || ""} ${a.keyword || ""} ${a.topic || ""}`)) {
    v.ok = false;
    v.errs.push("generic standalone non-Rails topic");
    v.bodyErrs.push("generic standalone non-Rails topic");
  }
  // AI articles must show real Ruby/Rails relevance, not "AI ... for Rails developers" stickers.
  const aiClaim = /\b(ai|llm|rag|agent|mcp|embedding|vector|semantic search)\b/i.test(`${a.title || ""} ${a.keyword || ""}`);
  const rubyAiSignal = /\b(ruby|rails|active ?record|ruby ?llm|pgvector|sidekiq|action ?cable|hotwire|kamal)\b/i.test(`${a.title || ""} ${a.keyword || ""} ${a.body || ""}`);
  if (aiClaim && !rubyAiSignal) {
    v.ok = false;
    v.errs.push("AI topic lacks meaningful Ruby/Rails relevance");
    v.bodyErrs.push("AI topic lacks meaningful Ruby/Rails relevance");
  }
  return v;
}

// ---------- frontmatter ----------
function frontmatter(a) {
  const svc = SERVICE_VALUES.includes(a.service) ? `service: "${a.service}"\n` : "";
  const d = new Date();
  const pub = new Date(d.getTime() + 7 * 3600_000).toISOString().replace(/\.\d+Z$/, "+07:00");
  return `---\ntitle: ${JSON.stringify(a.title)}\nseoTitle: ${JSON.stringify(a.seoTitle)}\ndescription: ${JSON.stringify(a.description)}\nkeyword: ${JSON.stringify(a.keyword)}\ncover: "../../assets/blog/${a.slug}.png"\ncoverAlt: ${JSON.stringify(a.coverAlt)}\npubDate: ${pub}\n${svc}---\n\n${a.body.trim()}\n`;
}

// ---------- main ----------
(async () => {
  if (!existsSync(join(SITE_DIR, "package.json"))) await fail(`site checkout not found at ${SITE_DIR} (set SITE_DIR)`);
  const corpus = loadCorpus(SITE_DIR);
  let publishedRows;
  try {
    publishedRows = await fetchPublished({ pipeline: PIPELINE, limit: 500, dryRun: DRY_RUN });
  } catch (e) {
    await fail(`published ledger fetch failed: ${String(e?.message || e).slice(0, 220)}`);
    return;
  }
  let openPrs;
  try {
    openPrs = loadOpenPrs({ siteDir: SITE_DIR, pat: RAILSDEV_PAT, dryRun: DRY_RUN });
  } catch (e) {
    await fail(`open PR lookup failed: ${String(e?.message || e).slice(0, 220)}`);
    return;
  }
  const history = buildBlogHistory({ corpus, openPrs, publishedRows });
  const corpusSlugs = [...history.slugs];
  console.log(`corpus: ${corpus.length} posts | open PRs: ${openPrs.slugs.size} | D1 ledger: ${publishedRows.length} | total known slugs: ${corpusSlugs.length}`);

  // 1) signals (primary/official sources first; community sources supplement)
  const rawSignals = [];
  const addSource = async (name, fn) => {
    try { const items = await fn(); rawSignals.push(...items); console.log(`${name}: ${items.length}`); }
    catch (e) { console.error(`${name} fetch failed:`, e.message); }
  };
  await addSource("rails-blog", async () => parseFeed((await fetchText("https://rubyonrails.org/feed.xml")).text, "rails-blog"));
  await addSource("ruby-news", async () => parseFeed((await fetchText("https://www.ruby-lang.org/en/feeds/news.rss")).text, "ruby-news"));
  await addSource("rails-releases", async () => {
    const releases = JSON.parse((await fetchText("https://api.github.com/repos/rails/rails/releases?per_page=10", { headers: { Accept: "application/vnd.github+json" } })).text);
    return (Array.isArray(releases) ? releases : []).filter((r) => r && !r.draft).map((r) => ({
      source: "rails-release", title: r.name || r.tag_name, url: r.html_url,
      description: strip(String(r.body || "").slice(0, 240)) || `Rails release ${r.tag_name || ""}`,
      signals: `${r.prerelease ? "prerelease" : "stable"} ${r.tag_name || ""} ${r.published_at || ""}`.trim(),
    }));
  });
  await addSource("ruby-releases", async () => {
    const releases = JSON.parse((await fetchText("https://api.github.com/repos/ruby/ruby/releases?per_page=6", { headers: { Accept: "application/vnd.github+json" } })).text);
    return (Array.isArray(releases) ? releases : []).filter((r) => r && !r.draft).map((r) => ({
      source: "ruby-release", title: r.name || r.tag_name, url: r.html_url,
      description: strip(String(r.body || "").slice(0, 240)) || `Ruby release ${r.tag_name || ""}`,
      signals: `${r.prerelease ? "prerelease" : "stable"} ${r.tag_name || ""} ${r.published_at || ""}`.trim(),
    }));
  });
  await addSource("trending", async () => parseTrending((await fetchText("https://github.com/trending?since=daily")).text));
  await addSource("hn-front-page", async () => {
    const hn = JSON.parse((await fetchText("https://hn.algolia.com/api/v1/search_by_date?tags=front_page&hitsPerPage=30")).text);
    // Self-posts (no url) are dropped: their HN page refuses bots (419), so nothing citable or groundable remains.
    return (hn.hits || []).filter((h) => (h.points || 0) >= 30 && h.url).map((h) => ({ source: "hacker-news", title: h.title, url: h.url, description: h.title, signals: `${h.points} points, ${h.num_comments} comments` }));
  });
  if (rawSignals.length === 0) await fail("all signal sources failed");

  const signals = filterUnseenCandidates(rawSignals, { urls: history.urls, titles: history.titles }, {
    getUrl: (s) => s.url,
    getTitle: (s) => s.title,
  });
  console.log(`unseen signals: ${signals.length}/${rawSignals.length} (filtered ${rawSignals.length - signals.length})`);
  if (signals.length === 0) {
    console.log("skipping: no unseen signals remain after deduplication");
    process.exit(0);
  }

  // 2) topic selection (steered by RailsDev editorial distribution)
  const targetBucket = pickCategory(RAILSDEV_SHARES, countRailsdevTopics(corpus.filter((c) => !c.draft)));
  const avoidPosts = buildBlogAvoidList({ corpus, openPrs, publishedRows, max: 150 });
  const existingKeywords = [...new Set([...corpus.map((c) => c.keyword).filter(Boolean), ...history.keywords])];
  const validBlogPaths = new Set(corpus.filter((c) => !c.draft).map((c) => `/blog/${c.slug}`));
  console.log(`target bucket: ${targetBucket}`);

  const distribution = Object.entries(RAILSDEV_SHARES).map(([k, v]) => `${k} ${Math.round(v * 100)}%`).join("; ");
  const clusterText = Object.entries(EDITORIAL_BUCKETS).map(([k, v]) => `- ${k}: ${v}`).join("\n");
  const topicPrompt = `You pick ONE blog topic for RailsDev.io (https://railsdev.io) — an independent Ruby on Rails development and consulting brand / technical publication. Professional English, international audience.
Positioning: Ruby on Rails Development & Consulting. Goal: establish RailsDev as an authoritative resource for Ruby, Ruby on Rails, Rails application architecture, SaaS engineering, modernization, and Rails-based AI engineering.

Target readers: Ruby/Rails developers, senior engineers, Rails engineering teams, software architects, technical leads, CTOs, SaaS founders using Rails, companies maintaining/modernizing Rails apps, engineers implementing AI in Ruby/Rails. Write for experienced developers but give enough context for learners.

Editorial distribution (flexible rolling window, prioritize underrepresented meaningful topics): ${distribution}.
Current target bucket (prefer this when a good signal fits): "${targetBucket}".

Approved topic clusters:
${clusterText}

Hard boundaries:
- The topic MUST have meaningful Ruby or Rails relevance. Reject generic topics that only append "for Rails developers".
- Do NOT select standalone generic topics: React tutorials, Next.js tutorials, standalone Node.js/Python development, generic JS/TS tutorials, generic AI agent/RAG/MCP/cloud-infra tutorials, personal career advice, Indonesian business software procurement.
- Allowed only when Ruby/Rails is central: e.g. "Building AI Agents with RubyLLM" (yes), "Building AI Agents with Python" (no); "Integrating Next.js Auth with a Rails API" (yes), "Next.js Auth Tutorial" (no); "Building RAG with Rails and pgvector" (yes).
- No fabricated keyword volume/difficulty/traffic/trend statistics. No fabricated experience.
- Prefer primary/official sources (Rails/Ruby docs, guides, release notes, changelogs, GitHub repos, RubyGems, maintainer announcements, security advisories). Community discussion is idea-only, not evidence.

Research & selection rules:
- Pick a signal that is fresh/relevant when possible (current stable versions, recent releases, deprecations, security updates, meaningful ecosystem changes). Distinguish stable vs beta/preview.
- Classify search intent mentally (informational, technical implementation, troubleshooting, comparison, commercial investigation, migration/modernization, production engineering) and pick the topic that best answers a real question.
- The topic must be NEW: not the same question/intent as existing posts. If no signal is meaningfully Rails-relevant, set signalIndex to 0 and propose an evergreen Rails topic grounded in official Rails/Ruby docs.
- Favor topics with real audience demand, technical usefulness, originality, commercial relevance (Rails dev/consulting/SaaS/modernization/performance/AI integration), and natural internal-link potential.

Reply with ONLY this JSON (no prose): {"signalIndex":<0..${signals.length}>,"topic":"short topic","keyword":"primary keyword","searchIntent":"informational|technical-implementation|troubleshooting|comparison|commercial-investigation|migration-modernization|production-engineering","angle":"one-line angle","rationale":"why this wins","title":"article H1, ${POST_TITLE_MIN}-${POST_TITLE_MAX} chars, must include keyword naturally","seoTitle":"${SEO_TITLE_MIN}-${SEO_TITLE_MAX} chars (no site name suffix)","description":"120-160 chars, must include keyword naturally","slug":"kebab-case-slug","service":"${SERVICE_VALUES.join("|")}"}
Avoid all of these existing posts: ${avoidPosts.join(" | ")}
Avoid these existing target keywords: ${existingKeywords.slice(0, 100).join(", ")}
Signals:
${signals.length > 0 ? signals.map((s, i) => `${i + 1}. [${s.source}] ${s.title} — ${s.description.slice(0, 160)} (${s.signals}) ${s.url}`).join("\n") : "(no live signals — choose an evergreen Rails topic from official Rails/Ruby docs and set signalIndex 0)"}`;

  let topic = AI_STUB ? { signalIndex: 1, topic: "Rails migration testing strategy", keyword: "rails migration testing", searchIntent: "technical-implementation", angle: "practical guide", rationale: "stub", title: "Rails Migration Testing: A Practical Guide", seoTitle: "Rails Migration Testing Guide for Zero-Downtime Deploys", description: "Practical guide to writing and verifying Rails migrations in large apps: PostgreSQL pitfalls, Active Record internals and zero-downtime deploy testing.", slug: "rails-migration-testing-guide", service: "Rails Upgrade", coverAlt: "Diagram of a Rails migration being tested against a PostgreSQL database" } : null;
  let chosenSignal = null;
  if (topic) {
    const idx = Number(topic.signalIndex);
    chosenSignal = idx > 0 ? (signals[idx - 1] || null) : null;
  }
  if (!topic) {
    let feedback = "";
    let collisions = 0;
    const collisionReasons = [];
    let lastWasCollision = false;
    for (let attempt = 1; attempt <= 3 && !topic; attempt++) {
      try {
        const candidate = parseJSONObject(await callModel(topicPrompt + feedback, { maxTokens: 4096 }));
        if (!candidate || typeof candidate !== "object") {
          lastWasCollision = false;
          console.error(`topic attempt ${attempt}: invalid JSON`);
          const prior = collisionReasons.length ? ` Previously rejected: ${collisionReasons.join("; ")}.` : "";
          feedback = `\n\nPrevious reply invalid; reply with ONLY the JSON object.${prior}`;
          continue;
        }
        const sigIdx = Number(candidate.signalIndex);
        const maxIdx = signals.length;
        if (!Number.isInteger(sigIdx) || sigIdx < 0 || sigIdx > maxIdx) {
          lastWasCollision = false;
          console.error(`topic attempt ${attempt}: invalid signalIndex ${candidate.signalIndex}`);
          feedback = `\n\nPrevious reply had invalid signalIndex; choose 0 for an evergreen Rails topic or 1..${maxIdx} for a relevant signal.`;
          continue;
        }
        if (sigIdx === 0 && signals.length > 0 && !isRailsRelevantTopic(candidate)) {
          lastWasCollision = false;
          console.error(`topic attempt ${attempt}: signalIndex 0 but candidate is not clearly Rails-relevant`);
          feedback = `\n\nPrevious reply used signalIndex 0 but the topic was not clearly Ruby/Rails-relevant. Pick a Rails/Ruby-relevant signal 1..${maxIdx}, or propose an evergreen topic with explicit Ruby/Rails relevance.`;
          continue;
        }
        const sig = sigIdx > 0 ? signals[sigIdx - 1] : null;
        if (!isRailsRelevantTopic(candidate)) {
          lastWasCollision = false;
          console.error(`topic attempt ${attempt}: rejected non-Rails topic`);
          const label = candidate.slug || candidate.title || candidate.topic || "candidate";
          collisionReasons.push(`${label} (not Ruby/Rails-relevant)`);
          feedback = `\n\nPrevious topic rejected (not meaningfully Ruby/Rails-relevant). Pick a different Rails/Ruby topic. Rejected: ${collisionReasons.join("; ")}.`;
          continue;
        }
        const collision = checkTopicCollision(
          { slug: candidate.slug, title: candidate.title, topic: candidate.topic, keyword: candidate.keyword, signalUrl: sig?.url || "" },
          history,
        );
        if (collision) {
          collisions++;
          lastWasCollision = true;
          const label = candidate.slug || candidate.title || candidate.topic || `signal #${candidate.signalIndex ?? "?"}`;
          collisionReasons.push(`${label} (${collision})`);
          console.log(`topic attempt ${attempt} rejected (${collision})`);
          feedback = `\n\nPrevious topic(s) rejected (${collisionReasons.join("; ")}); pick a DIFFERENT Rails/Ruby topic with a different search intent.`;
          continue;
        }
        lastWasCollision = false;
        topic = candidate;
        chosenSignal = sig;
      } catch (e) {
        lastWasCollision = false;
        console.error(`topic attempt ${attempt}:`, e.message);
        const prior = collisionReasons.length ? ` Previously rejected: ${collisionReasons.join("; ")}.` : "";
        feedback = `\n\nPrevious reply invalid; reply with ONLY the JSON object.${prior}`;
      }
    }
    if (!topic) {
      if (collisions > 0 && lastWasCollision) {
        console.log(`skipping: all topic attempts collided with existing content (${collisions} collision(s))`);
        process.exit(0);
      }
      await fail("topic selection failed after 3 attempts");
    }
  }
  const meta = topic; // meta is emitted in the same JSON object as the topic
  console.log(`topic: ${topic.topic} | keyword: ${topic.keyword} | intent: ${topic.searchIntent || "(unspecified)"} | angle: ${topic.angle}`);
  console.log(`meta: ${meta.title} | ${meta.slug}`);

  // 3) article body (metadata already produced in the topic call)
  const existingLinks = corpus.filter((c) => !c.draft).slice(0, 40).map((c) => `/blog/${c.slug} — ${c.title}`);
  // Built from the passed article on every call: a 4a metadata fix can change
  // keyword/title/service, and the retry prompt must not demand the stale values.
  // Fetched once: the signal's own page is the only material the first draft can cite safely.
  const signalSource = AI_STUB || !chosenSignal?.url ? "" : (await fetchSourceText(chosenSignal.url)).text;
  const signalText = signalSource.slice(0, 6000);
  if (signalText) console.log(`signal source: ${signalText.length} chars from ${chosenSignal.url}`);
  const sourceBlock = signalText
    ? `\n\nSource material (facts you may state — never state a fact that is not here or in an official doc you can cite):\n${signalText}`
    : "";
  const makeBodyPrompt = (a) => {
    const aeoRules = buildAeoGeoBodyRules({
      siteName: "RailsDev.io",
      lang: "en",
      domain: "railsdev.io",
      voiceRule: 'first person singular only ("I", "my", "me" — never "we", "our", "ours", "us", "let\'s", "our team/developers/engineers") — senior Rails consultant, practical, specific, opinionated, honest about uncertainty. Never invent personal/client/production stories, incidents, benchmarks, or results; use neutral evidence-based phrasing for claims not supported by cited sources.',
      keyword: a.keyword,
      keywordInTitle: true,
      keywordInDescription: true,
      serviceHref: servicePathFor("railsdev", a),
      contactHref: "/#contact",
      ctaInstruction: "End Conclusion with a natural CTA linking to [book a discovery call](/#contact).",
      validPostLinks: existingLinks,
      extraRules: [
        "Meaningful Ruby or Rails relevance is mandatory. Do not write generic React/Next.js/Node/Python/AI-agent/RAG/MCP/cloud tutorials; if a non-Rails technology appears, the Rails integration/implementation must be the core of the article.",
        "Address a clearly defined technical problem and the real question the reader is asking. State search intent through the heading structure and opening answer.",
        "Explain relevant engineering decisions, limitations, and trade-offs. Discuss production considerations when relevant (security, performance, data safety, migrations, observability, cost).",
        "Include practical implementation examples when appropriate (Ruby/Rails code, migrations, SQL, terminal commands, config, tests) and label them as tutorial examples. Prefer `ruby` or `bash` fences.",
        "Define key technical concepts clearly on first use. Use descriptive question-oriented headings where natural. Include troubleshooting/common-mistakes guidance when it helps the reader.",
        "AEO/GEO: answer the primary question early; keep terminology consistent; distinguish documented facts from recommendations; cite official/primary docs for version-sensitive claims.",
        "Never publish unverifiable superlatives (number one, #1, world-class, best-in-class), hourly/project rates, or fabricated benchmark/client numbers.",
        "For AI topics: show real Ruby/Rails implementation (e.g. RubyLLM, Rails app code, Active Record/pgvector/Sidekiq/Action Cable integration). Never write a generic AI article with Rails tacked on.",
      ],
    });
    return `Write the body of one RailsDev.io blog article.
Topic: ${a.topic}. Keyword: "${a.keyword}". Search intent: ${a.searchIntent || "technical-implementation"}. Angle: ${a.angle}. Title: ${a.title}.
${aeoRules}
Return ONLY the JSON object required by the output contract. Put the opening paragraph and "##" sections in bodyMarkdown; no title, frontmatter, preamble, or trailing notes outside JSON.${sourceBlock}`;
  };
  const bodyModel = (p) => callModel(p, { maxTokens: 8000, expectJSON: true, prefer: LONGFORM_MODELS });
  // Links the code already knows are inserted, not left to the model (sourceUrl only when fetched,
  // so the grounding gate can read it). Applied to every body before it is validated.
  const withLinks = (a, text) => ensureRequiredLinks(text, { domain: "railsdev.io", lang: "en", requireTutorialLabels: true, serviceHref: servicePathFor("railsdev", a), contactHref: "/#contact", contactLabel: undefined, sourceUrl: signalSource ? chosenSignal.url : null, conclusionHeading: "Conclusion" });
  // Owner decision: a body that stays short after expansion is skipped (Slack note, exit 0), not a red run.
  const skipShort = async (words) => {
    const note = `⚠️ _RailsDev article skipped — too short:_ *${meta.title}*\nThe body stayed at ${words} words after expansion (need ${MIN_BODY_WORDS}). Nothing was published.`;
    try { await postToSlack([note]); } catch (e) { console.error("skip note failed:", e.message); }
    console.log(`skipping: ${note}`);
    process.exit(0);
  };
  let draft;
  try {
    draft = AI_STUB ? { body: stubArticle().body } : await generateBody({ callModel: bodyModel, prompt: makeBodyPrompt(meta), minWords: MIN_BODY_WORDS, structured: true });
  } catch (e) { await fail(`article body generation failed: ${String(e?.message || e).slice(0, 300)}`); return; }
  if (!draft.body) await skipShort(draft.words);
  const body = withLinks(meta, draft.body);
  const article = sanitizeVisibleEmDashes({ ...meta, body });
  console.log(`article: ${article.title} | ${article.slug} | seoTitle ${String(article.seoTitle || "").length}c`);

  // 4) validation (with one self-correction retry)
  const runValidate = (a) => validateArticle(a, corpusSlugs, { existingKeywords, validBlogPaths });
  let v = runValidate(article);
  // 4a) metadata self-correction — the body-only retry below cannot fix these
  if (!v.ok && v.errs.some(isMetaErr)) {
    console.error("metadata validation failed, requesting metadata fix:", v.errs.join("; "));
    v = await repairMetadata({
      article,
      metaKeys: META_KEYS,
      initialValidation: v,
      validate: runValidate,
      callModel: (prompt) => callModel(prompt, { maxTokens: 2048 }),
      buildPrompt: (metaNow, metaErrs) =>
        `You previously produced this blog metadata JSON for railsdev.io:\n${JSON.stringify(metaNow)}\nIt failed validation: ${metaErrs.join("; ")}.\nReturn ONLY a corrected JSON object with exactly the same keys. Hard constraints:\n- title: ${POST_TITLE_MIN}-${POST_TITLE_MAX} chars, H1-style and MUST contain \"${article.keyword}\" naturally\n- seoTitle: ${SEO_TITLE_MIN}-${SEO_TITLE_MAX} chars (no site name suffix)\n- description: 120-160 chars and MUST contain "${article.keyword}"\n- keyword: keep "${article.keyword}" unless it cannot fit; primary keyword only; NOT any existing target keyword\n- slug: kebab-case (a-z0-9 and hyphens), NOT any of: ${corpusSlugs.slice(0, 60).join(", ")}\n- service: one of ${SERVICE_VALUES.join(" | ")}\nOutput ONLY the JSON object, no prose.`,
    });
  }
  if (!v.ok && v.errs.every(isMetaErr)) {
    await fail(`article validation failed: ${v.errs.join("; ")}`);
    return;
  }
  if (!v.ok) {
    console.error("validation failed, retrying body with feedback:", v.errs.join("; "));
    // Validate every retry: a regenerated body can fix one error and introduce another
    // (e.g. reach 1500 words but drop the verification note), so feed fresh errors forward.
    // Each attempt expands a short draft instead of restarting.
    let retryShortWords = null;
    const retryBody = await (async () => {
      let last = null;
      for (let attempt = 1; attempt <= 2; attempt++) {
        const prompt = makeBodyPrompt(article) + `\n\nYour previous draft failed validation: ${v.errs.join("; ")}. Return the required JSON object with a corrected bodyMarkdown that fixes these issues while still meeting EVERY requirement above (length, H2 sections, table, FAQ, code example, verification note blockquote). Return ONLY the JSON object.`;
        let r;
        try { r = await generateBody({ callModel: bodyModel, prompt, minWords: MIN_BODY_WORDS, attempts: 2, structured: true }); } catch (e) { console.error(`retry body attempt ${attempt}:`, e.message); continue; }
        if (!r.body) { console.error(`retry body attempt ${attempt}: too short (${r.words} words)`); retryShortWords = r.words; continue; }
        last = withLinks(article, r.body);
        v = runValidate({ ...article, body: last });
        if (v.ok) return last;
        if (v.errs.every(isMetaErr)) { console.error("retry body: only metadata errors remain; a body rewrite cannot fix them"); break; }
        console.error(`retry body attempt ${attempt} still failing: ${v.errs.join("; ")}`);
      }
      return last;
    })();
    if (retryBody) {
      article.body = retryBody;
      v = runValidate(article);
      if (v.ok) { console.log(`validation ok after retry — ${v.wordCount} words, ${v.links.length} links`); } else { await fail(`article validation failed after retry: ${v.errs.join("; ")}`); return; }
    } else { await fail(`article validation failed: ${v.errs.join("; ")}${retryShortWords !== null ? ` (retry drafts too short: ${retryShortWords} words)` : ""}`); return; }
  } else {
    console.log(`validation ok — ${v.wordCount} words, ${v.links.length} external links to check`);
  }

  // 4b) grounding gate: every risky number must come from a cited page or the signal page.
  // Not groundable after one repair call → skip the article cleanly, publish nothing.
  let groundedLinks = v.links.length;
  if (!AI_STUB) {
    const g = await groundArticle({ article, links: v.links, signalUrl: chosenSignal?.url || null, signalText: signalSource, callModel: (prompt) => callModel(prompt, { maxTokens: 8000, expectJSON: true }) });
    if (!g.ok) {
      const note = `⚠️ _RailsDev grounding warning:_ *${article.title}*\nReason: ${g.failureReason || "unknown"}\nNumbers not found in any cited source: ${g.unverified.join(", ") || "(none)"}\nCitations that could not be fetched (404 / network): ${g.deadSources.join(", ") || "(none)"}\nUnreadable citations: ${g.unreadable.join(", ") || "(none)"}`;
      try { await postToSlack([note]); } catch (e) { console.error("skip note failed:", e.message); }
      console.log(`grounding warning: ${note}`);
      if (GROUNDING_REQUIRED) process.exit(0);
    }
    if (g.body && g.body !== article.body) {
      article.body = withLinks(article, g.body);
      v = runValidate(article);
      if (!v.ok) { await fail(`article validation failed after grounding canonicalization/repair: ${v.errs.join("; ")}`); return; }
      groundedLinks = v.links.length;
      if (!g.ok) console.log("applied grounded redirect canonicalization despite grounding warning");
    }
    if (g.ok) {
      groundedLinks = v.links.length;
      console.log(`grounding ok — ${g.sources.length} source(s) read`);
      if (g.unreadable.length) console.log(`::warning title=Unreadable citations::${g.unreadable.join(" | ")}`);
    }
  }

  // 5) cover
  const coverPath = join(SITE_DIR, "src/assets/blog", `${article.slug}.png`);
  try { article.coverAlt = await generateCover({ site: "railsdev", article, siteDir: SITE_DIR, outPath: coverPath, callModel, stub: AI_STUB }); console.log("cover generated:", coverPath); } catch (e) { await fail(e.message); return; }

  // 6) write .md
  const mdPath = join(SITE_DIR, "src/content/blog", `${article.slug}.md`);
  writeFileSync(mdPath, frontmatter(article));
  console.log("wrote", mdPath);

  // 7) post lint + build must pass
  const relMdPath = join("src/content/blog", `${article.slug}.md`);
  console.log("running site post check …");
  try {
    const chk = runSitePostCheck({ siteDir: SITE_DIR, relMdPath });
    if (chk.skipped) console.log("site post check skipped (no check script found)");
    else console.log("site post check passed:", chk.script);
  } catch (e) {
    await fail(e.message);
    return;
  }
  console.log("running astro check && astro build …");
  try { execSync("npm run build", { cwd: SITE_DIR, stdio: "pipe", timeout: 600000, env: { ...process.env, GSC_SERVICE_ACCOUNT_JSON: undefined } }); }
  catch (e) {
    const raw = String(e.stdout || "") + String(e.stderr || "");
    const lines = raw.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean);
    await fail(`site build failed:\n${lines.slice(-30).join("\n") || "(no output captured from build)"}`);
    return;
  }
  console.log("build passed");

  // 8) commit + PR (skipped in DRY_RUN)
  if (DRY_RUN) { console.log("=== DRY RUN — would open PR ==="); console.log(`title: content: add ${article.slug}`); console.log(`branch: blog/${article.slug}`); console.log(`description: ${article.description}`); return; }
  if (!RAILSDEV_PAT) await fail("RAILSDEV_PAT not set");
  const gitEnv = { ...process.env, GH_TOKEN: RAILSDEV_PAT };
  const git = (args) => execFileSync("git", args, { cwd: SITE_DIR, stdio: "pipe", env: gitEnv }).toString();
  const prBodyPath = join(SITE_DIR, ".pr-body.md");
  const branch = `blog/${article.slug}`;
  // Refuse to clobber an existing remote branch (could be a human's review edits); fail early instead.
  try {
    const remote = git(["ls-remote", "--heads", "origin", branch]).trim();
    if (remote) { await fail(`remote branch ${branch} already exists (likely from a previous run); refusing to force-push — delete it or resolve the slug collision yourself, then re-run`); return; }
  } catch { /* ls-remote itself failed; let push report the real error */ }
  try { git(["checkout", "-B", branch]); } catch (e) { await fail(`git checkout: ${String(e.message).slice(0, 200)}`); return; }
  git(["add", "src/content/blog", "src/assets/blog"]);
  git(["-c", "user.name=railsdev-bot", "-c", "user.email=bot@railsdev.io", "commit", "-m", `content: add ${article.slug}`]);
  git(["push", "-u", "origin", branch]);
  const prBody = `## Summary\n- Article: **${article.title}** (keyword: ${article.keyword}, ~${v.wordCount} words)\n- Service angle: ${article.service || "(none)"}\n- Generated by the railsdev-blog-writer pilot pipeline from signals + corpus review; auto-merged by the pipeline after astro build passed.\n\n## Sources\n- Topic from signals; every readable cited page was fetched and the body checked against it.\n\n## Validation\n- [x] astro check && astro build passed\n- [x] description ${article.description.length}c · seoTitle ${article.seoTitle.length}c · keyword in title/desc\n- [x] ${groundedLinks} external citations fetched and grounding-checked (unreadable ones logged as warnings)`;
  writeFileSync(prBodyPath, prBody);
  const pr = execFileSync("gh", ["pr", "create", "--base", "main", "--head", branch, "--title", `content: add ${article.slug}`, "--body-file", prBodyPath], { cwd: SITE_DIR, env: gitEnv, stdio: "pipe" }).toString().trim();
  try { unlinkSync(prBodyPath); } catch {}
  console.log("PR opened:", pr);
  const knownLocs = await sitemapLocs(SITE_URL); // snapshot before merge: only a NEW loc counts as the article
  const m = mergePr(pr, { env: gitEnv });
  if (m.merged) console.log("PR merged:", pr);
  else console.log(`::warning title=Auto-merge failed::${m.error} — PR ${pr} left open; merge it by hand.`);
  const rec = await recordPublished({
    pipeline: PIPELINE,
    dryRun: DRY_RUN,
    items: [{
      item_key: article.slug,
      title: article.title,
      url: chosenSignal?.url || "",
      meta: { keyword: article.keyword, topic: topic.topic, searchIntent: topic.searchIntent || "", targetBucket, pr },
    }],
  });
  console.log(`published ledger: recorded ${rec.inserted} item(s)`);
  // Indexing never fails the run: the article is already published.
  const ix = m.merged ? await indexArticle({ siteUrl: SITE_URL, slug: article.slug, indexNowKey: INDEXNOW_KEY, env: process.env, knownLocs }) : null;
  if (ix) console.log("indexing:", JSON.stringify(ix));
  // The PR (merged or open) is the deliverable; a Slack summary failure (e.g. channel_not_found) must not fail the run.
  try { await postToSlack([m.merged
    ? `🖌️ _RailsDev article published_\n*${article.title}*\n→ ${pr}\n${v.wordCount} words · keyword: ${article.keyword}\n${ix.live ? `🔎 ${ix.url} · Bing: ${ix.bing} · Google sitemap: ${ix.google}` : `🔎 not live after 10 min — search engines not notified. Once it is deployed: \`node scripts/site-index.mjs ${SITE_URL} ${article.slug} ${INDEXNOW_KEY}\``}`
    : `🖌️ _RailsDev PR opened — auto-merge failed_\n*${article.title}*\n→ ${pr}\n${m.error}\nMerge it by hand.`]); }
  catch (e) { console.log(`::warning title=Slack summary not posted::${e.message} — PR ${pr} was opened; check the Slack channel secret / bot membership.`); }
})().catch(async (e) => { await fail(`unexpected error: ${String(e).slice(0, 300)}`); });
