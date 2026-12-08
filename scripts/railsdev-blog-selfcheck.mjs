// Focused self-check for RailsDev blog writer config/guards (no framework, offline, no API).
// Run: node scripts/railsdev-blog-selfcheck.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { RAILSDEV_SHARES, classifyRailsdevTopic, isRailsRelevantTopic, pickCategory, countRailsdevTopics } = await import("./blog-topic-mix.mjs");
const { buildAeoGeoBodyRules, validateAeoGeo, SEO_TITLE_MIN, SEO_TITLE_MAX, servicePathFor } = await import("./blog-aeo.mjs");

// --- editorial distribution (spec §5) ---
assert.deepEqual(Object.keys(RAILSDEV_SHARES), [
  "Ruby and Rails Core",
  "Rails SaaS and Architecture",
  "Rails AI Engineering",
  "Rails Performance, Testing and Security",
  "Hotwire and React with Rails",
  "Rails Deployment and DevOps",
]);
const total = Object.values(RAILSDEV_SHARES).reduce((a, b) => a + b, 0);
assert.ok(Math.abs(total - 1) < 1e-9, `shares must sum to 1, got ${total}`);
assert.equal(pickCategory(RAILSDEV_SHARES, {}), "Ruby and Rails Core");

// --- Rails relevance guard (spec §6/§7) ---
assert.equal(isRailsRelevantTopic({ title: "Building AI Agents with RubyLLM", keyword: "ruby ai agents", topic: "RubyLLM agents" }), true);
assert.equal(isRailsRelevantTopic({ title: "Integrating Next.js Authentication with a Rails API", keyword: "nextjs rails api auth", topic: "Next.js + Rails auth" }), true);
assert.equal(isRailsRelevantTopic({ title: "Building RAG Applications with Rails and pgvector", keyword: "rails rag pgvector", topic: "Rails RAG" }), true);
assert.equal(isRailsRelevantTopic({ title: "Building AI Agents with Python", keyword: "python ai agents", topic: "Python agents" }), false);
assert.equal(isRailsRelevantTopic({ title: "Next.js Authentication Tutorial", keyword: "nextjs auth", topic: "Next.js auth" }), false);
assert.equal(isRailsRelevantTopic({ title: "Generic RAG Tutorial", keyword: "rag tutorial", topic: "RAG" }), false);
assert.equal(isRailsRelevantTopic({ title: "PostgreSQL Performance Guide", keyword: "postgres performance", topic: "Postgres tuning" }), false);
assert.equal(isRailsRelevantTopic({ title: "Docker Deployment Guide", keyword: "docker deployment", topic: "Docker deploy" }), false);
assert.equal(isRailsRelevantTopic({ title: "AI Agent Tutorial", keyword: "ai agent", topic: "AI agents", description: "Use Rails for this" }), false); // description-only Rails mention must not pass identity gate

// --- classification (steers distribution) ---
assert.equal(classifyRailsdevTopic({ title: "Ruby 3.4 YJIT improvements", keyword: "ruby 3.4 yjit", slug: "ruby-3-4-yjit" }), "Ruby and Rails Core");
assert.equal(classifyRailsdevTopic({ title: "MCP server in Ruby for Rails apps", keyword: "ruby mcp server rails", slug: "ruby-mcp-server-rails" }), "Rails AI Engineering");
assert.equal(classifyRailsdevTopic({ title: "Rails multi-tenant SaaS billing with Stripe", keyword: "rails saas billing stripe", slug: "rails-saas-billing-stripe" }), "Rails SaaS and Architecture");
assert.equal(classifyRailsdevTopic({ title: "Rails N+1 query detection with Prosopite", keyword: "rails n+1 prosopite", slug: "rails-n-plus-one-prosopite" }), "Rails Performance, Testing and Security");
assert.equal(classifyRailsdevTopic({ title: "React islands in a Rails app with Inertia", keyword: "react rails inertia", slug: "react-rails-inertia" }), "Hotwire and React with Rails");
assert.equal(classifyRailsdevTopic({ title: "Rails 8 deploy with Kamal and Thruster", keyword: "rails kamal thruster deploy", slug: "rails-kamal-thruster" }), "Rails Deployment and DevOps");
assert.equal(classifyRailsdevTopic({ title: "How to Build a Node.js CLI", keyword: "node cli", slug: "node-cli" }), null);
// Generic AI/DevOps topics must not be classified as Rails buckets (presence gate).
assert.equal(classifyRailsdevTopic({ title: "Docker Deployment Guide", keyword: "docker deployment", slug: "docker-deployment-guide" }), null);
assert.equal(classifyRailsdevTopic({ title: "Building AI Agents with LangChain", keyword: "ai agent langchain", slug: "ai-agent-langchain" }), null);
assert.equal(classifyRailsdevTopic({ title: "CI/CD Monitoring Best Practices", keyword: "ci cd monitoring", slug: "ci-cd-monitoring-best-practices" }), null);
assert.equal(classifyRailsdevTopic({ title: "Kubernetes Deployment Tutorial", keyword: "kubernetes deployment", slug: "kubernetes-deployment-tutorial" }), null);

// count only Rails-relevant posts
assert.deepEqual(countRailsdevTopics([
  { title: "Rails 8 guide", keyword: "rails 8", slug: "rails-8-guide" },
  { title: "Node.js CLI", keyword: "node cli", slug: "node-cli" },
  { title: "Kamal deploy", keyword: "kamal rails deploy", slug: "kamal-rails-deploy" },
]), { "Ruby and Rails Core": 1, "Rails Deployment and DevOps": 1 });

// --- service URLs (real, discovered from railsdev-site) ---
assert.equal(servicePathFor("railsdev", { service: "MVP Build" }), "/services/saas-mvp-development");
assert.equal(servicePathFor("railsdev", { service: "Rails Upgrade" }), "/services/legacy-rails-modernization");
assert.equal(servicePathFor("railsdev", { service: "Custom Module" }), "/services/custom-web-application-development");
assert.equal(servicePathFor("railsdev", { service: "Code Audit" }), "/services/ruby-on-rails-consulting");
assert.equal(servicePathFor("railsdev", { service: "AI Integration" }), "/services/ai-software-development");
assert.equal(servicePathFor("railsdev", { service: "Unknown" }), "/services/ruby-on-rails-development");

// --- prompt/rules contain key spec constraints ---
const rules = buildAeoGeoBodyRules({
  siteName: "RailsDev.io",
  lang: "en",
  domain: "railsdev.io",
  voiceRule: 'first person ("I")',
  keyword: "rails migration testing",
  serviceHref: "/services/legacy-rails-modernization",
  contactHref: "/#contact",
  ctaInstruction: "End Conclusion with a natural CTA linking to [book a discovery call](/#contact).",
  validPostLinks: ["/blog/rails-8-guide — Rails 8 Guide"],
  extraRules: ["Meaningful Ruby or Rails relevance is mandatory."],
});
for (const needle of [
  "rails migration testing",
  "/services/legacy-rails-modernization",
  "/#contact",
  "## Conclusion",
  "## Frequently asked questions",
  "Verification note",
  "Markdown comparison or decision table",
  "Never invent benchmarks",
  "Meaningful Ruby or Rails relevance is mandatory.",
  "/blog/rails-8-guide — Rails 8 Guide",
]) {
  assert.ok(rules.includes(needle), `rules missing: ${needle}`);
}
assert.ok(!rules.includes("](https://railsdev.io/"), "rules must not contain absolute self-domain markdown links");

// --- validator catches generic/non-Rails and fabricated-experience signals via config ---
const base = {
  title: "Rails Migration Testing: A Practical Guide",
  seoTitle: "Rails Migration Testing Guide for Safe Deployments",
  description: "Learn rails migration testing with practical steps, rollback checks, and CI verification for safer Rails schema changes.",
  keyword: "rails migration testing",
  slug: "rails-migration-testing-guide",
  service: "Rails Upgrade",
};
const goodBody = `Rails migration testing helps teams ship schema changes safely by running migrations against realistic data before production. ${"It reduces lock risk and data mistakes. ".repeat(8)}

## Why Rails migration testing matters

Migration bugs are expensive. See [Rails Upgrade service](/services/legacy-rails-modernization) and [existing post](/blog/rails-8-guide). Read the [Rails migrations guide](https://guides.rubyonrails.org/active_record_migrations.html).

| Approach | Risk | Feedback |
| --- | --- | --- |
| Test locally + CI | Lower | Fast |
| Deploy untested | Higher | Slow |

## How do you test a Rails migration?

Run the migration up, down, and up again.

> Tutorial example:

\`\`\`ruby
class AddStatusToOrders < ActiveRecord::Migration[7.1]
  def change
    add_column :orders, :status, :string, null: false, default: "pending"
  end
end
\`\`\`

${"Use realistic data, lock-safe patterns, and rollback checks. ".repeat(80)}

## Common migration mistakes

${"Avoid long locks, unsafe backfills, and model coupling inside migrations. ".repeat(80)}

## Verification

> Verification note: Migration behavior depends on database version, data volume, and deployment topology; verify in staging with production-like data.

## Frequently asked questions

### How do you test a Rails migration safely?
Run it in CI against seeded data and verify rollback behavior.

### Should Rails migrations use app models?
No. Use SQL or migration-local classes so future refactors do not break old migrations.

### When should backfills run separately?
Use background jobs for large data updates after the schema change is deployed.

## Conclusion

Safe migrations protect production data. [Book a discovery call](/#contact) if you need help planning a Rails upgrade.
${"Plan, verify, and deploy carefully. ".repeat(60)}`;

const ok = validateAeoGeo({ ...base, body: goodBody }, {
  lang: "en", domain: "railsdev.io", minWords: 1500, trailingSlash: false,
  servicePrefix: "/services/", contactHref: "/#contact", conclusionHeading: "Conclusion",
  faqHeading: "Frequently asked questions", existingSlugs: new Set(["other-post"]),
  requireTutorialLabels: true, indonesianGuard: true,
  bannedPatterns: [[/\bI (?:implemented|deployed|shipped|built|migrated|scaled|fixed|debugged) this (?:in|for) (?:production|a client|my client|our client)\b/i, "fabricated firsthand experience claim"]],
});
assert.equal(ok.ok, true, `expected valid article, got: ${ok.errs.join("; ")}`);

const bad = validateAeoGeo({ ...base, body: goodBody.replace("Safe migrations protect production data.", "I implemented this in production and it cut deploy time by 90%.") }, {
  lang: "en", domain: "railsdev.io", minWords: 1500, trailingSlash: false,
  servicePrefix: "/services/", contactHref: "/#contact", conclusionHeading: "Conclusion",
  faqHeading: "Frequently asked questions", existingSlugs: new Set(["other-post"]),
  requireTutorialLabels: true, indonesianGuard: true,
  bannedPatterns: [[/\bI (?:implemented|deployed|shipped|built|migrated|scaled|fixed|debugged) this (?:in|for) (?:production|a client|my client|our client)\b/i, "fabricated firsthand experience claim"]],
});
assert.equal(bad.ok, false);
assert.ok(bad.errs.some((e) => /fabricated firsthand experience claim|unsupported absolute|fabricated/i.test(e)), bad.errs.join("; "));

// --- source contains the spec's key policy strings (static guard) ---
const src = readFileSync(new URL("./railsdev-blog-writer.mjs", import.meta.url), "utf8");
for (const needle of [
  "RAILSDEV_SHARES",
  "countRailsdevTopics",
  "isRailsRelevantTopic",
  "meaningful Ruby or Rails relevance",
  "Do NOT select standalone generic topics",
  "Never invent personal/client/production stories",
  "topic identity is not meaningfully Ruby/Rails-relevant",
  "body lacks Ruby/Rails-specific implementation or discussion",
  "searchIntent",
  "targetBucket",
  "rubyonrails.org/feed.xml",
  "www.ruby-lang.org/en/feeds/news.rss",
  "api.github.com/repos/rails/rails/releases",
]) {
  assert.ok(src.includes(needle), `railsdev writer missing: ${needle}`);
}

console.log("railsdev blog self-check: ok");
