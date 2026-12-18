// Assert-based self-check for the AI provider chain (no framework).
// Run: node scripts/ai-providers-selfcheck.mjs
import assert from "node:assert/strict";

// Deterministic env before import: the chain is read at import time, keys/models at call time.
for (const k of [
  "AI_PROVIDER", "AI_FALLBACKS", "AI_MODEL", "AI_TIMEOUT_MS",
  "OPENCODE_API_KEY", "OPENCODE_MODEL", "OPENCODE_BASE_URL",
  "OPENROUTER_API_KEY", "OPENROUTER_MODEL", "OPENROUTER_REASONING_EFFORT",
  "GROQ_API_KEY", "GROQ_MODEL",
  "GEMINI_API_KEY", "GOOGLE_API_KEY", "GEMINI_MODEL",
  "KILO_API_KEY", "KILO_MODEL", "KILO_BASE_URL",
  "CF_ACCOUNT_ID", "CF_API_TOKEN", "CLOUDFLARE_MODEL",
  "OLLAMA_BASE_URL", "OLLAMA_MODEL", "OLLAMA_API_KEY",
]) delete process.env[k];
process.env.AI_PROVIDER = "opencode";

const { PROVIDERS, providerChain } = await import("./ai-providers.mjs");

assert.deepEqual(providerChain(), ["opencode", "openrouter", "groq", "gemini", "kilo", "cloudflare"]);

// Fallbacks keep their own models; the primary honours AI_MODEL only.
assert.equal(PROVIDERS.groq.model(), "openai/gpt-oss-120b");
assert.equal(PROVIDERS.gemini.model(), "gemini-3.5-flash");
assert.equal(PROVIDERS.kilo.model(), "kilo-auto/free");
assert.equal(PROVIDERS.cloudflare.model(), "@cf/openai/gpt-oss-120b");

// Kilo's free tier needs no key (anonymous access), so it is never skipped.
assert.equal(PROVIDERS.kilo.noAuth, true);
assert.equal(PROVIDERS.kilo.key(), "");

// Providers without credentials are skipped (gemini accepts the Google AI Studio key).
process.env.GOOGLE_API_KEY = "test-key";
assert.equal(PROVIDERS.gemini.key(), "test-key");
process.env.GEMINI_API_KEY = "gemini-key";
assert.equal(PROVIDERS.gemini.key(), "gemini-key");

// Duplicate/unknown entries are dropped from the chain.
process.env.AI_FALLBACKS = "groq,opencode,nope";
const { providerChain: chain2 } = await import("./ai-providers.mjs?cachebust=1");
assert.deepEqual(chain2(), ["opencode", "groq"]);

// Preferred models (body generation) are tried before the chain, then fall through.
{
  process.env.AI_PROVIDER = "cloudflare";
  process.env.AI_FALLBACKS = "";
  process.env.CF_API_TOKEN = "cf";
  process.env.GROQ_API_KEY = "gq";
  delete process.env.GEMINI_API_KEY;
  delete process.env.GOOGLE_API_KEY;
  const mod = await import("./ai-providers.mjs?cachebust=2");
  assert.deepEqual(mod.LONGFORM_MODELS, [
    { provider: "groq", model: "openai/gpt-oss-120b" },
    { provider: "groq", model: "qwen/qwen3.8-27b" },
  ]);
  const calls = [];
  const realFetch = globalThis.fetch;
  const reply = (status, content) => new Response(JSON.stringify(status === 200 ? { choices: [{ message: { content } }] } : { error: "x" }), { status });
  try {
    let statusFor = () => 200;
    globalThis.fetch = async (url, init) => { const b = JSON.parse(init.body); calls.push(b.model); return reply(statusFor(b.model), `from ${b.model}`); };

    assert.equal(await mod.callModel("p", { expectJSON: false, prefer: mod.LONGFORM_MODELS }), "from openai/gpt-oss-120b");
    assert.deepEqual(calls, ["openai/gpt-oss-120b"]);

    // Preferred models fail, then the chain skips Groq (already tried) and uses
    // the first remaining provider with credentials.
    calls.length = 0;
    statusFor = (m) => (m === "@cf/openai/gpt-oss-120b" ? 200 : 500);
    assert.equal(await mod.callModel("p", { expectJSON: false, prefer: mod.LONGFORM_MODELS }), "from @cf/openai/gpt-oss-120b");
    assert.deepEqual(calls, ["openai/gpt-oss-120b", "qwen/qwen3.8-27b", "@cf/openai/gpt-oss-120b"]);

    // Preferred model 429 with a retry hint → no wait, falls through at once (body runs must fit the job timeout).
    // The next preferred model is tried before the generic chain.
    calls.length = 0;
    globalThis.fetch = async (url, init) => {
      const b = JSON.parse(init.body); calls.push(b.model);
      return b.model === "openai/gpt-oss-120b"
        ? new Response("{}", { status: 429, headers: { "retry-after": "60" } })
        : reply(200, `from ${b.model}`);
    };
    const t0 = Date.now();
    assert.equal(await mod.callModel("p", { expectJSON: false, prefer: mod.LONGFORM_MODELS }), "from qwen/qwen3.8-27b");
    assert.deepEqual(calls, ["openai/gpt-oss-120b", "qwen/qwen3.8-27b"]);
    assert.ok(Date.now() - t0 < 5000, "did not wait on the preferred 429");

    // Cloudflare is called only after both preferred models fail.
    calls.length = 0;
    statusFor = (m) => (m === "@cf/openai/gpt-oss-120b" ? 200 : 500);
    globalThis.fetch = async (url, init) => { const b = JSON.parse(init.body); calls.push(b.model); return reply(statusFor(b.model), `from ${b.model}`); };
    assert.equal(await mod.callModel("p", { expectJSON: false, prefer: mod.LONGFORM_MODELS }), "from @cf/openai/gpt-oss-120b");
    assert.deepEqual(calls, ["openai/gpt-oss-120b", "qwen/qwen3.8-27b", "@cf/openai/gpt-oss-120b"]);

    // No prefer → chain only, unchanged behaviour.
    calls.length = 0;
    await mod.callModel("p", { expectJSON: false });
    assert.deepEqual(calls, ["@cf/openai/gpt-oss-120b"]);
  } finally {
    globalThis.fetch = realFetch;
  }
}

console.log("ai-providers self-check: ok");
