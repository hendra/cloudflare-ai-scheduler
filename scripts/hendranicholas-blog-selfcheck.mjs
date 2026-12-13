import assert from "node:assert/strict";
import {
  CATEGORY_VALUES,
  SERVICE_VALUES,
  FABRICATED_EXPERIENCE,
  normalizeCategory,
  validateArticle,
  evaluatePublicationGate,
  tokenSimilarity,
  stubArticle,
} from "./hendranicholas-blog-writer.mjs";

assert.deepEqual(CATEGORY_VALUES, [
  "Next.js",
  "FastAPI",
  "Rust",
  "Go",
  "Ruby on Rails",
  "AI Integration",
]);

assert.equal(SERVICE_VALUES.length, 9);
assert.ok(Array.isArray(FABRICATED_EXPERIENCE) && FABRICATED_EXPERIENCE.length >= 5);

const base = stubArticle();
assert.ok(base.seoTitle.length >= 50 && base.seoTitle.length <= 60, `expected stub seoTitle 50-60c, got ${base.seoTitle?.length}`);
assert.ok(base.description.length >= 120 && base.description.length <= 160, `expected stub description 120-160c, got ${base.description.length}`);
const okRes = validateArticle({ ...base }, []);
assert.equal(okRes.ok, true, `expected stub article valid, got: ${okRes.errs.join("; ")}`);
assert.equal(validateArticle({ ...base, seoTitle: "Too short" }, []).ok, false);
assert.equal(validateArticle({ ...base, seoTitle: "x".repeat(49) }, []).ok, false);
assert.equal(validateArticle({ ...base, seoTitle: "x".repeat(50) }, []).ok, true);
assert.equal(validateArticle({ ...base, seoTitle: "x".repeat(60) }, []).ok, true);
assert.equal(validateArticle({ ...base, seoTitle: "x".repeat(61) }, []).ok, false);
assert.equal(validateArticle({ ...base, description: "Too short description under 120 chars." }, []).ok, false);

const fabricated = {
  ...base,
  body: base.body.replace(
    "## Verification",
    "When I migrated a client's FastAPI service, latency dropped.\n\n## Verification",
  ),
};
const fabRes = validateArticle(fabricated, []);
assert.equal(fabRes.ok, false, "expected fabricated experience to fail validation");
assert.ok(
  fabRes.errs.some((e) => /fabricated experience/i.test(e)),
  `expected fabricated experience error, got: ${fabRes.errs.join("; ")}`,
);

const opinion = {
  ...base,
  body: base.body.replace(
    "## Verification",
    "I recommend Pydantic v2 for strict request validation.\n\n## Verification",
  ),
};
const opRes = validateArticle(opinion, []);
assert.equal(opRes.ok, true, `expected first-person recommendation valid, got: ${opRes.errs.join("; ")}`);

assert.equal(normalizeCategory("Ruby on Rails", { title: "When to go beyond Rails" }), "Ruby on Rails");
assert.equal(normalizeCategory("", { title: "When to go beyond Rails" }), "Ruby on Rails");
assert.equal(normalizeCategory("", { title: "When to go beyond" }), "Next.js");
assert.equal(normalizeCategory("", { title: "Concurrency in Go" }), "Go");
assert.equal(normalizeCategory("go"), "Go");

console.log("hendranicholas-blog-selfcheck: ok");

// hendranicholas.com is one person: "our team" / "we" is a validation error.
const teamVoice = validateArticle({ ...base, body: base.body + "\n\nOur team builds these systems.\n" }, []);
assert.equal(teamVoice.ok, false);
assert.ok(teamVoice.errs.some((e) => /banned phrase "Our"/.test(e) && /one developer/.test(e)), teamVoice.errs.join("; "));

// Truncated description, trailing-slash anchor labels, and deprecated Python APIs fail validation.
const truncDesc = validateArticle({ ...base, description: "Learn FastAPI dependency injection with Pydantic v2 validation for production APIs, covering schemas, routing, and" }, []);
assert.equal(truncDesc.ok, false);
assert.ok(truncDesc.errs.some((e) => /truncated/i.test(e)), truncDesc.errs.join("; "));

const slashAnchor = validateArticle({ ...base, body: base.body + "\nSee [/services/python-development/](/services/python-development).\n" }, []);
assert.equal(slashAnchor.ok, false);
assert.ok(slashAnchor.errs.some((e) => /trailing slash/i.test(e)), slashAnchor.errs.join("; "));

const deprecatedApi = validateArticle({ ...base, body: base.body + "\n```python\nimport aioredis\n```\n" }, []);
assert.equal(deprecatedApi.ok, false);
assert.ok(deprecatedApi.errs.some((e) => /aioredis/i.test(e)), deprecatedApi.errs.join("; "));

// Gate G: PASS / REVIEW REQUIRED / FAIL outcomes.
const passGate = evaluatePublicationGate({ article: base, validation: okRes, grounding: { ok: true }, corpus: [] });
assert.equal(passGate.decision, "PASS");

const reviewGate = evaluatePublicationGate({
  article: { ...base, body: base.body + '\n```html\n{"eagerness": "lazy"}\n```\n' },
  validation: okRes,
  grounding: { ok: true },
  corpus: [],
});
assert.equal(reviewGate.decision, "REVIEW REQUIRED");
assert.ok(reviewGate.warnings.some((w) => /eagerness/i.test(w)));

const failGate = evaluatePublicationGate({
  article: base,
  validation: okRes,
  grounding: { ok: false, deadSources: ["https://example.com/404"] },
  corpus: [],
});
assert.equal(failGate.decision, "FAIL");
assert.ok(failGate.blockingReasons.some((r) => /dead external citation/i.test(r)));

const dupTitleGate = evaluatePublicationGate({
  article: base,
  validation: okRes,
  grounding: { ok: true },
  corpus: [{ slug: "other-post", title: base.title, description: "Different description", intro: "" }],
});
assert.equal(dupTitleGate.decision, "FAIL");

assert.ok(tokenSimilarity("FastAPI WebSockets CRDT Editor", "FastAPI WebSockets CRDT Collaborative Editor") > 0.6);
