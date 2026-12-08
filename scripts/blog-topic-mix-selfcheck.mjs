// Assert-based self-check for scripts/blog-topic-mix.mjs (no framework, offline).
// Run: node scripts/blog-topic-mix-selfcheck.mjs
import assert from "node:assert/strict";

const {
  pickCategory,
  HENDRANICHOLAS_SHARES,
  FULLSTACKWEB_SHARES,
  classifyFullstackwebTopic,
  countFullstackwebTopics,
} = await import("./blog-topic-mix.mjs");

assert.equal(pickCategory(HENDRANICHOLAS_SHARES, {}), "Next.js");
assert.equal(pickCategory(HENDRANICHOLAS_SHARES, { "Next.js": 1 }), "FastAPI");

// Feeding 100 picks back in converges to the target shares exactly.
const counts = {};
for (let i = 0; i < 100; i++) {
  const c = pickCategory(HENDRANICHOLAS_SHARES, counts);
  counts[c] = (counts[c] ?? 0) + 1;
}
assert.deepEqual(counts, {
  "Next.js": 30,
  "FastAPI": 30,
  "Rust": 10,
  "Go": 10,
  "Ruby on Rails": 5,
  "AI Integration": 15,
});

// Categories outside `shares` are never picked and don't count toward the total.
assert.equal(pickCategory({ A: 0.5, B: 0.5 }, { A: 1, Other: 50 }), "B");

// FullstackWeb 6-stack shares converge exactly over 100 picks.
const fswCounts = {};
for (let i = 0; i < 100; i++) {
  const c = pickCategory(FULLSTACKWEB_SHARES, fswCounts);
  fswCounts[c] = (fswCounts[c] ?? 0) + 1;
}
assert.deepEqual(fswCounts, {
  Python: 20,
  Rust: 20,
  Node: 20,
  "AI Engineering and Integration": 20,
  Go: 15,
  Rails: 5,
});

// Direct classifications across all 6 stacks (including AI priority over Node).
assert.equal(
  classifyFullstackwebTopic({ slug: "django-vs-fastapi", category: "Backend", services: ["python-fastapi-development"] }),
  "Python",
);
assert.equal(
  classifyFullstackwebTopic({ slug: "rust-1-99-c-variadic-functions", title: "Rust 1.99: Cargo Changes", category: "Backend", services: ["backend-api-development"] }),
  "Rust",
);
assert.equal(
  classifyFullstackwebTopic({ slug: "go-1-27-generic-methods", title: "Go 1.27 Generic Methods", category: "Backend", services: ["backend-api-development"] }),
  "Go",
);
assert.equal(
  classifyFullstackwebTopic({ slug: "hotwire-turbo-streams-guide", title: "Hotwire Turbo Streams", category: "Backend", services: [] }),
  "Rails",
);
assert.equal(
  classifyFullstackwebTopic({ slug: "temporal-api-nodejs-26", title: "Temporal in Node.js 26", category: "Backend", services: ["nodejs-typescript-development"] }),
  "Node",
);
assert.equal(
  classifyFullstackwebTopic({
    slug: "protecting-codebase-openai-codex-security-typescript",
    title: "Codex Security in TypeScript",
    category: "AI Engineering",
    services: ["nodejs-typescript-development"],
  }),
  "AI Engineering and Integration",
);
assert.equal(
  classifyFullstackwebTopic({
    slug: "typescript-7-migration-guide",
    title: "TypeScript 7 Migration Guide: Moving to the Go-Based Compiler",
    category: "Backend",
    services: ["nodejs-typescript-development", "react-nextjs-development"],
  }),
  "Node",
);
assert.equal(
  classifyFullstackwebTopic({
    slug: "go-based-build-tools",
    title: "When to go with fast build tools",
    category: "Backend",
    services: [],
  }),
  null,
);

// Review Focus edge cases:
// 1. "go" substring false-positive guard ("google", "going", "mongodb", "algorithms" -> null; "django" -> Python, not Go).
assert.equal(
  classifyFullstackwebTopic({ slug: "google-cloud-guide", title: "Going Beyond Algorithms with MongoDB", category: "Backend", services: [] }),
  null,
);
assert.equal(
  classifyFullstackwebTopic({ slug: "google-cloud-django-guide", title: "Going Beyond Algorithms with MongoDB", category: "Backend", services: [] }),
  "Python",
);
// 2. Frontend / DevOps scope guard.
assert.equal(
  classifyFullstackwebTopic({ slug: "embed-ai-agents-react-nextjs-ag-ui", title: "Embed AI Agents in React", category: "Frontend", services: ["ai-engineering", "ai-agent-development"] }),
  null,
);
assert.equal(
  classifyFullstackwebTopic({ slug: "arcane-modern-docker-management", title: "Arcane Docker", category: "DevOps", services: ["cloud-devops"] }),
  null,
);
// 3. Catch-all services guard (> 4 services ignored).
assert.equal(
  classifyFullstackwebTopic({
    slug: "api-versioning-mastery",
    title: "Mastering API Versioning",
    category: "Backend",
    services: [
      "full-stack-development",
      "nodejs-typescript-development",
      "react-nextjs-development",
      "backend-api-development",
      "cloud-devops",
      "ruby-on-rails-development",
      "python-fastapi-development",
      "ai-engineering",
      "ai-agent-development",
      "rag-llm-development",
    ],
  }),
  null,
);

// countFullstackwebTopics skips null posts and tallies matching buckets accurately.
assert.deepEqual(
  countFullstackwebTopics([
    { slug: "django-vs-fastapi", category: "Backend", services: ["python-fastapi-development"] },
    { slug: "python-3-15-lazy-imports", category: "Backend", services: ["python-fastapi-development"] },
    { slug: "rust-1-99-c-variadic-functions", title: "Rust 1.99", category: "Backend", services: [] },
    { slug: "go-1-27-generic-methods", title: "Go 1.27", category: "Backend", services: [] },
    { slug: "embed-ai-agents-react-nextjs-ag-ui", title: "Embed AI Agents", category: "Frontend", services: ["ai-engineering"] },
    { slug: "api-versioning-mastery", title: "API Versioning", category: "Backend", services: [] },
  ]),
  { Python: 2, Rust: 1, Go: 1 },
);

const { RAILSDEV_SHARES, classifyRailsdevTopic, countRailsdevTopics, isRailsRelevantTopic } = await import("./blog-topic-mix.mjs");

// RailsDev 6-bucket shares converge exactly over 100 picks.
const railsCounts = {};
for (let i = 0; i < 100; i++) {
  const c = pickCategory(RAILSDEV_SHARES, railsCounts);
  railsCounts[c] = (railsCounts[c] ?? 0) + 1;
}
assert.deepEqual(railsCounts, {
  "Ruby and Rails Core": 35,
  "Rails SaaS and Architecture": 20,
  "Rails AI Engineering": 15,
  "Rails Performance, Testing and Security": 15,
  "Hotwire and React with Rails": 10,
  "Rails Deployment and DevOps": 5,
});

assert.equal(classifyRailsdevTopic({ title: "Rails 8.1 Release Notes", keyword: "rails 8.1 release", slug: "rails-8-1-release" }), "Ruby and Rails Core");
assert.equal(classifyRailsdevTopic({ title: "Building RAG with Rails and pgvector", keyword: "rails rag pgvector", slug: "rails-rag-pgvector" }), "Rails AI Engineering");
assert.equal(classifyRailsdevTopic({ title: "Rails Multi-Tenant SaaS with Stripe", keyword: "rails multi tenant saas", slug: "rails-multi-tenant-saas-stripe" }), "Rails SaaS and Architecture");
assert.equal(classifyRailsdevTopic({ title: "Fix N+1 Queries in Active Record", keyword: "rails n+1 queries", slug: "fix-n-plus-one-queries-rails" }), "Rails Performance, Testing and Security");
assert.equal(classifyRailsdevTopic({ title: "Hotwire Turbo Frames for Rails Forms", keyword: "rails turbo frames", slug: "hotwire-turbo-frames-rails-forms" }), "Hotwire and React with Rails");
assert.equal(classifyRailsdevTopic({ title: "Deploy Rails with Kamal 2", keyword: "kamal deploy rails", slug: "deploy-rails-with-kamal-2" }), "Rails Deployment and DevOps");
assert.equal(classifyRailsdevTopic({ title: "React useEffect Guide", keyword: "react useeffect", slug: "react-useeffect-guide" }), null);
assert.equal(classifyRailsdevTopic({ title: "Building AI Agents with Python", keyword: "python ai agents", slug: "python-ai-agents" }), null);
assert.equal(classifyRailsdevTopic({ title: "Docker Deployment Guide", keyword: "docker deployment", slug: "docker-deployment-guide" }), null);
assert.equal(classifyRailsdevTopic({ title: "Building AI Agents with LangChain", keyword: "ai agent langchain", slug: "ai-agent-langchain" }), null);

assert.deepEqual(
  countRailsdevTopics([
    { title: "Rails 8 guide", keyword: "rails 8", slug: "rails-8-guide" },
    { title: "RubyLLM tool calling", keyword: "ruby llm tool calling", slug: "ruby-llm-tool-calling" },
    { title: "RSpec system tests for Rails", keyword: "rspec rails system tests", slug: "rspec-system-tests-rails" },
    { title: "Generic React post", keyword: "react hooks", slug: "react-hooks" },
  ]),
  { "Ruby and Rails Core": 1, "Rails AI Engineering": 1, "Rails Performance, Testing and Security": 1 },
);

assert.equal(isRailsRelevantTopic({ title: "Building AI Agents with RubyLLM", keyword: "ruby ai agents", topic: "RubyLLM agents" }), true);
assert.equal(isRailsRelevantTopic({ title: "Integrating Next.js Auth with a Rails API", keyword: "nextjs rails api auth", topic: "Next.js + Rails auth" }), true);
assert.equal(isRailsRelevantTopic({ title: "Building AI Agents with Python", keyword: "python ai agents", topic: "Python agents", angle: "generic" }), false);
assert.equal(isRailsRelevantTopic({ title: "PostgreSQL Performance Guide", keyword: "postgres performance", topic: "Postgres tuning", angle: "generic" }), false);

console.log("topic-mix self-check: ok");
