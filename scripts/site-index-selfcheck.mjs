// Offline self-check for scripts/site-index.mjs. No network, no real credentials.
// Run: npm run index:selfcheck
// Live smoke (network): node scripts/site-index.mjs <siteUrl> <slug> <indexNowKey>
import assert from "node:assert/strict";
import { matchSitemapLoc, indexArticle, sitemapLocs } from "./site-index.mjs";

const SITE = "https://railsdev.io";
const SLUG = "rails-monitoring-uptime-kuma";
const URL = `${SITE}/blog/${SLUG}`;
const KEY = "test-indexnow-key";

const SITEMAP_INDEX = `<?xml version="1.0"?><sitemapindex><sitemap><loc>${SITE}/sitemap-0.xml</loc></sitemap></sitemapindex>`;
const sitemap0 = (locs) => `<?xml version="1.0"?><urlset>${locs.map((u) => `<url><loc>${u}</loc></url>`).join("")}</urlset>`;

function withFetch(handler, fn) {
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    const res = await handler(u, init);
    if (res) return res;
    throw new Error(`unexpected outbound request: ${init.method || "GET"} ${u}`);
  };
  return Promise.resolve(fn()).finally(() => { globalThis.fetch = real; });
}

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const text = (status, body, headers = {}) => new Response(body, { status, headers });

function siteFetch({ locs = [URL], articleStatus = 200, articleStatuses = {}, sitemapStatus = 200, indexStatus = 200 }) {
  return async (url, init = {}) => {
    const u = String(url).replace(/[?&]t=\d+/, "").replace(/\?$/, "");
    if (u === `${SITE}/sitemap-index.xml`) {
      return indexStatus === 200 ? text(200, SITEMAP_INDEX) : text(indexStatus, "nope");
    }
    if (u === `${SITE}/sitemap-0.xml`) {
      return sitemapStatus === 200 ? text(200, sitemap0(locs)) : text(sitemapStatus, "nope");
    }
    if (u.startsWith(`${SITE}/blog/`)) {
      const status = articleStatuses[u] ?? articleStatus;
      return text(status, status === 200 ? "<html>ok</html>" : "nope");
    }
    if (u === "https://api.indexnow.org/indexnow" && init.method === "POST") {
      return text(202, "");
    }
    return null;
  };
}

// ---- pure matching ----
{
  const xml = "<loc>https://x.io/blog/foo-bar</loc><loc>https://x.io/blog/a/b/foo/</loc>";
  assert.equal(matchSitemapLoc(xml, "foo"), "https://x.io/blog/a/b/foo/");
  assert.equal(matchSitemapLoc(xml, "nope"), null);
  // A loc that already existed before the merge (e.g. a pillar page sharing the slug) is never "the new article".
  assert.equal(matchSitemapLoc(xml, "foo", new Set(["https://x.io/blog/a/b/foo/"])), null);
}

// ---- absent article ----
await withFetch(siteFetch({ locs: [`${SITE}/blog/other-post`] }), async () => {
  const notLive = await indexArticle({ siteUrl: SITE, slug: "no-such-slug-zz", indexNowKey: KEY, env: {}, waitMs: 1, pollMs: 1 });
  assert.equal(notLive.live, false);
  assert.match(notLive.bing, /^skipped: not live/);
  assert.match(notLive.google, /^skipped: not live/);
});

// ---- new sitemap URL (live after publish) ----
await withFetch(siteFetch({ locs: [URL] }), async () => {
  const out = await indexArticle({ siteUrl: SITE, slug: SLUG, indexNowKey: KEY, env: { INDEXNOW_DRY: "1" }, waitMs: 1, pollMs: 1 });
  assert.equal(out.live, true);
  assert.equal(out.url, URL);
  assert.equal(out.bing, "skipped: INDEXNOW_DRY");
  assert.equal(out.google, "skipped: no credentials");
});

// ---- pre-existing URL (present before merge) must not be treated as the new article ----
await withFetch(siteFetch({ locs: [URL] }), async () => {
  const before = await sitemapLocs(SITE);
  assert.ok(before.has(URL));
  const preexisting = await indexArticle({ siteUrl: SITE, slug: SLUG, indexNowKey: KEY, env: { INDEXNOW_DRY: "1" }, knownLocs: before, waitMs: 1, pollMs: 1 });
  assert.equal(preexisting.live, false);
  assert.match(preexisting.bing, /^skipped: not live/);
});

// ---- Google responses, stubbed (no real credentials) ----
{
  const { generateKeyPairSync } = await import("node:crypto");
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const sa = JSON.stringify({ client_email: "t@x.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) });
  const base = siteFetch({ locs: [URL] });
  const stub = (sites, putStatus = 200) => async (url, init) => {
    const u = String(url);
    if (u.startsWith("https://oauth2.googleapis.com/token")) return json(200, { access_token: "tok" });
    if (u.endsWith("/webmasters/v3/sites")) return json(200, { siteEntry: sites });
    if (init?.method === "PUT") return json(putStatus, { error: { message: "User does not have sufficient permission" } });
    return base(url, init);
  };

  await withFetch(stub([{ siteUrl: "sc-domain:railsdev.io", permissionLevel: "siteRestrictedUser" }]), async () => {
    const r = await indexArticle({ siteUrl: SITE, slug: SLUG, indexNowKey: KEY, env: { INDEXNOW_DRY: "1", GSC_SERVICE_ACCOUNT_JSON: sa }, waitMs: 1, pollMs: 1 });
    assert.match(r.google, /^skipped: service account has Restricted access/);
  });

  await withFetch(stub([{ siteUrl: "sc-domain:railsdev.io", permissionLevel: "siteFullUser" }], 403), async () => {
    const r = await indexArticle({ siteUrl: SITE, slug: SLUG, indexNowKey: KEY, env: { INDEXNOW_DRY: "1", GSC_SERVICE_ACCOUNT_JSON: sa }, waitMs: 1, pollMs: 1 });
    assert.equal(r.google, "failed: sitemaps.submit HTTP 403 User does not have sufficient permission");
  });

  await withFetch(stub([{ siteUrl: "sc-domain:railsdev.io", permissionLevel: "siteOwner" }]), async () => {
    const r = await indexArticle({ siteUrl: SITE, slug: SLUG, indexNowKey: KEY, env: { INDEXNOW_DRY: "1", GSC_SERVICE_ACCOUNT_JSON: sa }, waitMs: 1, pollMs: 1 });
    assert.equal(r.google, "ok");
  });

  // malformed credentials fail cleanly, no outbound Google calls beyond the stub boundary
  await withFetch(base, async () => {
    const badCreds = await indexArticle({ siteUrl: SITE, slug: SLUG, indexNowKey: KEY, env: { INDEXNOW_DRY: "1", GSC_SERVICE_ACCOUNT_JSON: "{bad" }, waitMs: 1, pollMs: 1 });
    assert.match(badCreds.google, /^failed:/);
  });
}

console.log("site-index selfcheck: all assertions passed");
