// Deterministic topic-mix picker: steers published blog categories toward target shares.

export const HENDRANICHOLAS_SHARES = {
  "Next.js": 0.30,
  "FastAPI": 0.30,
  "Rust": 0.10,
  "Go": 0.10,
  "Ruby on Rails": 0.05,
  "AI Integration": 0.15,
};

export const FULLSTACKWEB_SHARES = {
  "Python": 0.20,
  "Rust": 0.20,
  "Node": 0.20,
  "AI Engineering and Integration": 0.20,
  "Go": 0.15,
  "Rails": 0.05,
};

// RailsDev editorial buckets (spec: flexible rolling-window targets).
export const RAILSDEV_SHARES = {
  "Ruby and Rails Core": 0.35,
  "Rails SaaS and Architecture": 0.20,
  "Rails AI Engineering": 0.15,
  "Rails Performance, Testing and Security": 0.15,
  "Hotwire and React with Rails": 0.10,
  "Rails Deployment and DevOps": 0.05,
};

// Float noise (e.g. 0.1 * 101) must not override key-order tie-breaking.
const EPSILON = 1e-9;

/**
 * Returns the category furthest behind its share after one more post:
 * max of share * (total + 1) - count; ties go to the earlier `shares` key.
 * total counts only categories present in `shares`.
 */
export function pickCategory(shares, counts) {
  const keys = Object.keys(shares);
  const total = keys.reduce((sum, k) => sum + (counts[k] ?? 0), 0);
  let best = keys[0];
  let bestDeficit = -Infinity;
  for (const k of keys) {
    const deficit = shares[k] * (total + 1) - (counts[k] ?? 0);
    if (deficit > bestDeficit + EPSILON) {
      best = k;
      bestDeficit = deficit;
    }
  }
  return best;
}

const AI_SERVICES = new Set(["ai-engineering", "ai-agent-development", "rag-llm-development"]);

/**
 * Classifies a fullstackweb.dev blog post into one of the 6 FULLSTACKWEB_SHARES stacks,
 * or null for Frontend / DevOps / stack-neutral posts.
 */
export function classifyFullstackwebTopic(post) {
  if (!post || typeof post !== "object") return null;
  const cat = String(post.category || "").trim().toLowerCase();
  if (cat === "frontend" || cat === "devops") return null;

  // Ignore catch-all posts listing >4 services so broad posts don't skew one stack.
  const narrowServices =
    Array.isArray(post.services) && post.services.length > 0 && post.services.length <= 4
      ? post.services
      : [];
  if (cat === "ai engineering" || narrowServices.some((s) => AI_SERVICES.has(s))) {
    return "AI Engineering and Integration";
  }
  if (narrowServices.includes("ruby-on-rails-development")) return "Rails";
  if (narrowServices.includes("python-fastapi-development")) return "Python";
  if (narrowServices.includes("nodejs-typescript-development")) return "Node";

  const titleKw = `${post.title || ""} ${post.keyword || ""}`;
  const slug = String(post.slug || "");
  const text = `${slug.replace(/-/g, " ")} ${titleKw}`;

  if (/\b(rails|ruby on rails|ruby|activerecord|hotwire|turbo|sinatra|sidekiq)\b/i.test(text)) {
    return "Rails";
  }
  if (/\b(python|fastapi|django|flask|pydantic|pytest|uv)\b/i.test(text)) {
    return "Python";
  }
  if (/\b(rust|cargo|tokio|rustc|axum|actix|crate)\b/i.test(text)) {
    return "Rust";
  }
  if (
    /\b(golang|goroutine|gin|fiber|chi)\b/i.test(text) ||
    /\bGo\b/.test(titleKw) ||
    /\bgo-\d/i.test(slug)
  ) {
    return "Go";
  }
  if (/\b(node\.?js|nodejs|node|typescript|nestjs|fastify|hono|express)\b/i.test(text)) {
    return "Node";
  }
  return null;
}

export function countFullstackwebTopics(posts) {
  const counts = {};
  for (const post of posts || []) {
    const topic = classifyFullstackwebTopic(post);
    if (topic) counts[topic] = (counts[topic] ?? 0) + 1;
  }
  return counts;
}

// Unambiguous Ruby/Rails ecosystem presence (gate). Generic terms like "AI agent",
// "Docker", "deployment", "performance", "security" are NOT presence signals.
const RAILS_PRESENCE_RE =
  /\b(ruby(?: on rails)?|rails\b|active ?record|active ?job|action ?cable|action ?mailer|active ?storage|action ?text|activemodel|activesupport|railtie|hotwire|turbo\b|stimulus|kamal|sidekiq|puma|thruster|solid queue|solid cache|solid cable|ruby ?llm|pgvector|rubygems?|bundler|rake\b|rack\b|zeitwerk|propshaft|importmap|anycable|good_job|delayed_job)\b/i;

const RAILS_AI_RE =
  /\b(ruby ?llm|llm|rag\b|retrieval[- ]augmented|vector (?:db|database|search|store)|pgvector|embedding|semantic search|mcp\b|model context protocol|ai agent|agentic|prompt engineering|tool calling|function calling|openai|anthropic|claude|gemini|langchain|ollama)\b/i;
const RAILS_FRONTEND_RE =
  /\b(hotwire|turbo\s*(?:frame|stream|drive|native)?|stimulus|inertia\.?js|react\b.*\brails\b|\brails\b.*\breact\b|typescript\b.*\brails\b|\brails\b.*\btypescript\b|next\.?js\b.*\brails\b|\brails\b.*\bnext\.?js\b|viewcomponent|tailwind\b.*\brails\b|importmap|propshaft|jsbundling|cssbundling)\b/i;
const RAILS_DEVOPS_RE =
  /\b(kamal|docker|deploy(?:ment|ing)?\b|puma|thruster|solid queue|solid cache|solid cable|sidekiq|ci\/cd|github actions|monitor(?:ing)?\b|observability|opentelemetry|sentry|honeybadger|production reliability|infrastructure|nginx|caddy|load balanc)\b/i;
const RAILS_PERF_TEST_SEC_RE =
  /\b(performance|n\+1|slow query|query optimization|index(?:ing|es)?\b|caching|cache\b|redis|memory (?:leak|usage|optimization)|profil(?:e|ing)|benchmark|rspec|minitest|system test|integration test|api test|test(?:ing)?\b|security|brakeman|owasp|sql injection|csrf|xss|vulnerab|authorization|pundit|cancancan|devise security|secure configuration|data isolation)\b/i;
const RAILS_SAAS_ARCH_RE =
  /\b(saas|multi[- ]?tenant|tenancy|subscription|billing|stripe|payment|webhook|audit log(?:ging)?|modular monolith|service[- ]oriented|event[- ]driven|domain[- ]driven|ddd\b|api design|background job|rate limit(?:ing)?|feature flag|onboarding|admin dashboard)\b/i;
const RAILS_CORE_RE =
  /\b(ruby(?: on rails)?|rails\b|active ?record|active ?job|action ?cable|action ?mailer|active ?storage|action ?text|activemodel|activesupport|railtie|engine\b|migration|routing|controller|concern|gem\b|rubygems|bundler|rake\b|rack\b|zeitwerk|autoload|metaprogramming|dsl\b|enum\b|callback|validation|upgrade)\b/i;

/**
 * Classifies a RailsDev post into one of the 6 RAILSDEV_SHARES editorial buckets.
 * Returns null when the post has no meaningful Rails/Ruby signal.
 */
export function classifyRailsdevTopic(post) {
  if (!post || typeof post !== "object") return null;
  const text = `${String(post.slug || "").replace(/-/g, " ")} ${post.title || ""} ${post.keyword || ""} ${post.seoTitle || ""} ${post.description || ""}`;
  // Require an unambiguous Ruby/Rails ecosystem signal before bucket assignment.
  if (!RAILS_PRESENCE_RE.test(text)) return null;

  // Specific buckets first; core is the fallback for Rails-relevant posts.
  if (RAILS_AI_RE.test(text)) return "Rails AI Engineering";
  if (RAILS_FRONTEND_RE.test(text)) return "Hotwire and React with Rails";
  if (RAILS_DEVOPS_RE.test(text)) return "Rails Deployment and DevOps";
  if (RAILS_PERF_TEST_SEC_RE.test(text)) return "Rails Performance, Testing and Security";
  if (RAILS_SAAS_ARCH_RE.test(text)) return "Rails SaaS and Architecture";
  return "Ruby and Rails Core";
}

export function countRailsdevTopics(posts) {
  const counts = {};
  for (const post of posts || []) {
    const topic = classifyRailsdevTopic(post);
    if (topic) counts[topic] = (counts[topic] ?? 0) + 1;
  }
  return counts;
}

const RAILS_RELEVANCE_RE =
  /\b(ruby(?: on rails)?|rails\b|active ?record|active ?job|action ?cable|action ?mailer|active ?storage|action ?text|activemodel|activesupport|railtie|hotwire|turbo\b|stimulus|kamal|sidekiq|puma|thruster|solid queue|solid cache|solid cable|rubygems?|bundler|rake\b|rack\b|erb\b|ruby ?llm|pgvector|propshaft|importmap|anycable|good_job|delayed_job)\b/i;

/**
 * True when the candidate is meaningfully about Ruby/Rails (not a generic topic
 * with "for Rails developers" stapled on). Used as a deterministic guard.
 */
export function isRailsRelevantTopic(candidate) {
  if (!candidate || typeof candidate !== "object") return false;
  // Identity fields must show Rails relevance; body/description-only mentions are not enough.
  const identity = `${candidate.title || ""} ${candidate.topic || ""} ${candidate.keyword || ""} ${candidate.slug || ""}`;
  return RAILS_RELEVANCE_RE.test(identity);
}
