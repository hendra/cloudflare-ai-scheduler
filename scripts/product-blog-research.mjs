import { Buffer } from "node:buffer";
import { lookup } from "node:dns/promises";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { fitDescription, sanitizeVisibleEmDashes } from "./blog-aeo.mjs";
import { checkGrounding } from "./grounding.mjs";

export function normalizeKeyword(value) {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("id-ID")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function slugifyKeyword(value) {
  return normalizeKeyword(value).replace(/\s+/g, "-").replace(/-+/g, "-");
}

export function parseSitemap(xml) {
  const text = String(xml ?? "");
  if (!/<(?:urlset|sitemapindex)\b/i.test(text)) throw new Error("sitemap XML has no urlset or sitemapindex root");
  return [...text.matchAll(/<loc\b[^>]*>([\s\S]*?)<\/loc>/gi)]
    .map((match) => match[1].trim()
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'"))
    .filter((value) => /^https?:\/\//i.test(value));
}

export function keywordCollision(candidate, corpus) {
  const target = normalizeKeyword(candidate.keyword || candidate.title || "");
  const targetTokens = new Set(target.split(" ").filter((token) => token.length > 2));
  for (const item of corpus || []) {
    const existing = normalizeKeyword(item.keyword || "");
    const title = normalizeKeyword(item.title || "");
    const slug = normalizeKeyword(item.slug || "");
    if (target && (target === existing || target === title || slugifyKeyword(target) === slug.replace(/\s+/g, "-"))) {
      return { conflict: true, reason: "exact keyword/title/slug match", item };
    }
    const topicTokens = new Set([existing, title].join(" ").split(" ").filter((token) => token.length > 2));
    const intersection = [...targetTokens].filter((token) => topicTokens.has(token)).length;
    const union = new Set([...targetTokens, ...topicTokens]).size;
    const score = union ? intersection / union : 0;
    if (score >= 0.55 || (targetTokens.size >= 2 && intersection / targetTokens.size >= 0.8)) {
      return { conflict: true, reason: "high topical overlap", score, item };
    }
  }
  return { conflict: false };
}

function isPublicIpAddress(address) {
  const version = isIP(address);
  if (version === 4) {
    const [a, b, c] = address.split(".").map(Number);
    const privateOrReserved =
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 0 || b === 168)) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
      (a === 203 && b === 0 && c === 113);
    return !privateOrReserved;
  }
  if (version === 6) {
    const normalized = address.toLowerCase().split("%")[0];
    if (normalized.startsWith("::ffff:") || normalized.startsWith("2001:db8:")) return false;
    const firstBlock = Number.parseInt(normalized.split(":")[0] || "0", 16);
    return firstBlock >= 0x2000 && firstBlock <= 0x3fff;
  }
  return false;
}

async function resolvePublicAddresses(url) {
  if (url.protocol !== "https:" || url.username || url.password || isIP(url.hostname)) {
    throw new Error("source URL must use public HTTPS without embedded credentials or an IP literal");
  }
  if (/(?:^|\.)(?:localhost|local|internal|test|invalid|example)$/.test(url.hostname)) {
    throw new Error("source URL host must be publicly routable");
  }
  const addresses = await lookup(url.hostname, { all: true, verbatim: true });
  const publicAddresses = addresses
    .filter(({ address }) => isPublicIpAddress(address))
    .sort((a, b) => (a.family === b.family ? 0 : a.family === 4 ? -1 : 1));
  if (!publicAddresses.length) {
    const resolved = addresses.map(({ address }) => address).join(", ") || "(none)";
    throw new Error("source URL resolves to no public IP address (" + url.hostname + " -> " + resolved + ")");
  }
  return publicAddresses;
}

function requestHttps(url, address, headers, signal) {
  return new Promise((resolve, reject) => {
    const request = httpsRequest(url, {
      headers,
      signal,
      lookup: (_hostname, options, callback) => {
        if (options?.all) callback(null, [address]);
        else callback(null, address.address, address.family);
      },
    }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
      response.on("aborted", () => reject(new Error("response aborted for " + url.href)));
      response.on("error", reject);
      response.on("end", () => resolve({
        status: response.statusCode || 0,
        headers: response.headers,
        text: Buffer.concat(chunks).toString("utf8"),
      }));
    });
    request.on("error", reject);
    request.on("socket", (socket) => socket.on("error", reject));
    request.end();
  });
}

async function requestHttpsWithFallback(url, addresses, headers, signal) {
  let lastError;
  for (const address of addresses) {
    try {
      return await requestHttps(url, address, headers, signal);
    } catch (error) {
      lastError = error;
      const code = error?.code || "";
      if (!["ENETUNREACH", "EHOSTUNREACH", "ECONNREFUSED", "ETIMEDOUT", "EADDRNOTAVAIL"].includes(code)) {
        throw error;
      }
    }
  }
  throw lastError || new Error("request failed for " + url.href);
}

export async function fetchText(rawUrl, { timeoutMs = 15000, headers = {}, maxRedirects = 5 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const requestHeaders = { "User-Agent": "Mozilla/5.0 (compatible; ProductBlogResearch/1.0)", ...headers };
  const redirectStatuses = new Set([301, 302, 303, 307, 308]);
  try {
    let currentUrl = new URL(rawUrl);
    for (let redirects = 0; ; redirects += 1) {
      const addresses = await resolvePublicAddresses(currentUrl);
      const response = await requestHttpsWithFallback(currentUrl, addresses, requestHeaders, controller.signal);
      if (redirectStatuses.has(response.status)) {
        if (redirects >= maxRedirects) throw new Error("too many redirects for " + currentUrl.href);
        const location = Array.isArray(response.headers.location) ? response.headers.location[0] : response.headers.location;
        if (!location) throw new Error("redirect response has no Location header for " + currentUrl.href);
        const nextUrl = new URL(location, currentUrl);
        if (nextUrl.protocol !== "https:") throw new Error("redirect target must use HTTPS: " + nextUrl.href);
        if (nextUrl.origin !== currentUrl.origin) {
          for (const key of Object.keys(requestHeaders)) {
            if (/^(?:authorization|cookie|proxy-authorization)$/i.test(key)) delete requestHeaders[key];
          }
        }
        currentUrl = nextUrl;
        continue;
      }
      if (response.status < 200 || response.status >= 300) {
        throw new Error("HTTP " + response.status + " for " + currentUrl.href);
      }
      return { text: response.text, url: currentUrl.href, status: response.status };
    }
  } finally {
    clearTimeout(timer);
  }
}

export async function googleSuggestions(query) {
  const url = "https://suggestqueries.google.com/complete/search?client=firefox&hl=id&gl=id&q=" + encodeURIComponent(query);
  const { text } = await fetchText(url, { headers: { Accept: "application/json" } });
  const payload = JSON.parse(text);
  return Array.isArray(payload?.[1]) ? payload[1].filter((item) => typeof item === "string") : [];
}

export async function enrichSearchVolumes(keywords) {
  const login = process.env.DATAFORSEO_LOGIN || "";
  const password = process.env.DATAFORSEO_PASSWORD || "";
  if (!login || !password || !keywords.length) return new Map();
  const auth = Buffer.from(login + ":" + password).toString("base64");
  const response = await fetch("https://api.dataforseo.com/v3/keywords_data/google_ads/search_volume/live", {
    method: "POST",
    headers: { Authorization: "Basic " + auth, "Content-Type": "application/json" },
    body: JSON.stringify([{ keywords, location_code: 2360, language_code: "id" }]),
  });
  if (!response.ok) throw new Error("DataForSEO search-volume request failed: HTTP " + response.status);
  const payload = await response.json();
  const rows = payload?.tasks?.[0]?.result || [];
  return new Map(rows.map((row) => [normalizeKeyword(row.keyword), {
    searchVolume: Number.isFinite(row.search_volume) ? row.search_volume : null,
    cpc: Number.isFinite(row.cpc) ? row.cpc : null,
    competition: Number.isFinite(row.competition_index) ? row.competition_index : null,
  }]));
}

export async function discoverKeywordCandidates(seeds, { maxCandidates = 40 } = {}) {
  const seedQueries = [...new Set((seeds || []).map((value) => String(value).trim()).filter(Boolean))].slice(0, 10);
  if (!seedQueries.length) throw new Error("product keyword seeds are required");
  const settled = await Promise.allSettled(seedQueries.map(googleSuggestions));
  const suggestions = [];
  const failures = [];
  for (let i = 0; i < settled.length; i += 1) {
    const result = settled[i];
    if (result.status === "fulfilled") {
      for (const phrase of result.value) suggestions.push({ keyword: phrase, source: "Google Indonesia autocomplete", sourceUrl: "https://www.google.com/search?q=" + encodeURIComponent(phrase), seed: seedQueries[i] });
    } else {
      failures.push(seedQueries[i] + " — " + (result.reason?.message || result.reason));
      console.warn("keyword suggestion failed:", seedQueries[i], "-", result.reason?.message || result.reason);
    }
  }
  if (!suggestions.length) {
    console.warn("Google autocomplete unavailable; falling back to configured seed keywords", failures.length ? "(" + failures[0] + ")" : "");
    for (const seed of seedQueries) suggestions.push({ keyword: seed, source: "configured seed keyword", sourceUrl: "https://www.google.com/search?q=" + encodeURIComponent(seed), seed });
  }
  const unique = [...new Map(suggestions
    .map((item) => [normalizeKeyword(item.keyword), item])
    .filter(([key]) => key.length > 0)).values()].slice(0, maxCandidates);
  if (!unique.length) throw new Error("No keyword candidates available (autocomplete failed and no usable seed keywords)");
  const volumes = await enrichSearchVolumes(unique.map((item) => item.keyword));
  return unique.map((item) => ({ ...item, ...(volumes.get(normalizeKeyword(item.keyword)) || { searchVolume: null, cpc: null, competition: null }) }));
}

export function extractSitemapArticleSlugs(urls, _siteUrl, prefix = "/blog/") {
  return (urls || []).flatMap((raw) => {
    try {
      const url = new URL(raw);
      if (!/^https?:$/.test(url.protocol) || !url.pathname.startsWith(prefix)) return [];
      const slug = url.pathname.replace(/\/+$/, "").split("/").filter(Boolean).at(-1);
      return slug ? [slug] : [];
    } catch {
      return [];
    }
  });
}

export function parseJsonResponse(raw) {
  const text = String(raw || "").trim().replace(/^\u0060{3}(?:json)?\s*/i, "").replace(/\s*\u0060{3}$/, "");
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("AI response did not contain a JSON object");
  return JSON.parse(text.slice(start, end + 1));
}

export function stripHtml(html) {
  return String(html || "")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

export function validateSourceUrls(sources, { maxSources = 6 } = {}) {
  if (!Array.isArray(sources) || sources.length < 2 || sources.length > maxSources) {
    throw new Error("article must cite between 2 and " + maxSources + " sources");
  }
  const seen = new Set();
  for (const item of sources) {
    const url = new URL(item.url);
    if (url.protocol !== "https:" || seen.has(url.href)) throw new Error("source URLs must be unique HTTPS URLs");
    seen.add(url.href);
  }
  return [...seen];
}

const BLOCKED_SOURCE_HOSTS = [
  "capterra.com", "softwareadvice.com", "g2.com", "getapp.com", "forbes.com",
  "gartner.com", "statista.com", "scribd.com", "linkedin.com", "facebook.com",
  "instagram.com", "tiktok.com", "youtube.com", "x.com", "twitter.com",
];

function isBlockedSourceHost(hostname) {
  const host = String(hostname || "").toLowerCase();
  return BLOCKED_SOURCE_HOSTS.some((blocked) => host === blocked || host.endsWith("." + blocked));
}

async function verifySingleSource(source, { timeoutMs = 18000, fetchImpl = fetchText } = {}) {
  const rawUrl = String(source?.url || "");
  const url = new URL(rawUrl);
  if (url.protocol !== "https:" || isIP(url.hostname) || !url.hostname.includes(".") || /(?:^|\.)(?:localhost|local|internal|test|invalid)$/.test(url.hostname)) {
    throw new Error("source must use a public HTTPS hostname");
  }
  const fetched = await fetchImpl(url.href, { timeoutMs });
  const finalUrl = String(fetched.url || url.href);
  const body = stripHtml(fetched.text).slice(0, 14000);
  if (body.length < 250) throw new Error("insufficient readable text (" + body.length + " chars)");
  return { label: String(source.label || new URL(finalUrl).hostname).slice(0, 120), url: finalUrl, text: body };
}

export async function verifySources(sources, { maxSources = 6, minVerified = 2, timeoutMs = 18000 } = {}) {
  validateSourceUrls(sources, { maxSources });
  const out = [];
  const failures = [];
  for (const source of sources) {
    const rawUrl = String(source?.url || "");
    try {
      out.push(await verifySingleSource(source, { timeoutMs }));
    } catch (error) {
      failures.push({ url: rawUrl, reason: String(error?.message || error) });
      console.warn("source skipped:", rawUrl, "-", error?.message || error);
    }
  }
  if (out.length < minVerified) {
    const err = new Error("only " + out.length + " of " + sources.length + " sources verified (need " + minVerified + "): " + failures.map((f) => f.url + " — " + f.reason).join("; "));
    err.verified = out;
    err.failures = failures;
    throw err;
  }
  return out;
}

function filterCandidateSources(candidates, dead, seenUrls) {
  const out = [];
  for (const item of candidates || []) {
    const rawUrl = String(item?.url || "").trim();
    if (!rawUrl || dead.has(rawUrl) || seenUrls.has(rawUrl)) continue;
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== "https:" || isBlockedSourceHost(parsed.hostname)) continue;
      if (dead.has(parsed.href) || seenUrls.has(parsed.href)) continue;
      out.push({ label: String(item?.label || parsed.hostname).trim(), url: parsed.href });
    } catch {
      // skip malformed URLs
    }
  }
  return out;
}

async function searchSourcesWithGemini(topic, { dead, fetchImpl = fetch } = {}) {
  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "";
  if (!apiKey) return [];
  const models = [...new Set([process.env.GEMINI_MODEL, "gemini-3.5-flash", "gemini-2.5-flash"].filter(Boolean))];
  for (const model of models) {
    try {
      const response = await fetchImpl(
        "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":generateContent?key=" + encodeURIComponent(apiKey),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{
              parts: [{
                text: "Find 4-5 authoritative, publicly accessible web articles or official guides (Indonesian or English) about: " + topic + ". Avoid paywalled, social media, or bot-blocked directory sites (capterra, softwareadvice, g2, forbes). Do not use: " + [...dead].slice(0, 15).join(", "),
              }],
            }],
            tools: [{ google_search: {} }],
          }),
        },
      );
      if (!response.ok) {
        console.warn("Gemini search grounding HTTP " + response.status + " (" + model + ")");
        continue;
      }
      const payload = await response.json();
      const chunks = payload?.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
      const results = chunks
        .map((chunk) => ({ label: chunk?.web?.title || "", url: chunk?.web?.uri || "" }))
        .filter((item) => item.url);
      if (results.length) return results;
    } catch (error) {
      console.warn("Gemini search grounding failed (" + model + "):", error?.message || error);
    }
  }
  return [];
}

async function searchSourcesWithDataForSeo(topic, { dead, fetchImpl = fetch } = {}) {
  const login = process.env.DATAFORSEO_LOGIN || "";
  const password = process.env.DATAFORSEO_PASSWORD || "";
  if (!login || !password) return [];
  try {
    const auth = Buffer.from(login + ":" + password).toString("base64");
    const response = await fetchImpl("https://api.dataforseo.com/v3/serp/google/organic/live/regular", {
      method: "POST",
      headers: { Authorization: "Basic " + auth, "Content-Type": "application/json" },
      body: JSON.stringify([{ keyword: topic, location_code: 2360, language_code: "id", depth: 10 }]),
    });
    if (!response.ok) {
      console.warn("DataForSEO SERP HTTP " + response.status);
      return [];
    }
    const payload = await response.json();
    const items = payload?.tasks?.[0]?.result?.[0]?.items || [];
    return items
      .filter((item) => item?.type === "organic" && item?.url && !dead.has(item.url))
      .map((item) => ({ label: item.title || "", url: item.url }));
  } catch (error) {
    console.warn("DataForSEO SERP failed:", error?.message || error);
    return [];
  }
}

export async function discoverVerifiedSources({
  topic,
  initialSources = [],
  callModel,
  productName = "produk",
  maxSources = 5,
  minVerified = 2,
  timeoutMs = 18000,
  verifySourceFn = verifySingleSource,
  httpFetch = fetch,
} = {}) {
  const verified = [];
  const failures = [];
  const dead = new Set();
  const seenUrls = new Set();

  async function tryBatch(candidates) {
    for (const source of filterCandidateSources(candidates, dead, seenUrls)) {
      if (verified.length >= maxSources) break;
      try {
        const result = await verifySourceFn(source, { timeoutMs });
        if (seenUrls.has(result.url)) continue;
        seenUrls.add(source.url);
        seenUrls.add(result.url);
        verified.push(result);
      } catch (error) {
        dead.add(source.url);
        failures.push({ url: source.url, reason: String(error?.message || error) });
        console.warn("source skipped:", source.url, "-", error?.message || error);
      }
    }
  }

  await tryBatch(initialSources);
  if (verified.length >= minVerified) return verified.slice(0, maxSources);

  console.warn("searching live web sources via Gemini grounding (" + verified.length + "/" + minVerified + " verified)");
  await tryBatch(await searchSourcesWithGemini(topic, { dead, fetchImpl: httpFetch }));
  if (verified.length >= minVerified) return verified.slice(0, maxSources);

  console.warn("searching live web sources via DataForSEO SERP (" + verified.length + "/" + minVerified + " verified)");
  await tryBatch(await searchSourcesWithDataForSeo(topic, { dead, fetchImpl: httpFetch }));
  if (verified.length >= minVerified) return verified.slice(0, maxSources);

  if (typeof callModel === "function") {
    for (let attempt = 0; attempt < 2 && verified.length < minVerified; attempt += 1) {
      console.warn("repairing source list (" + (attempt + 1) + "/2): only " + verified.length + " verified (need " + minVerified + ")");
      try {
        const repair = parseJsonResponse(await callModel([
          "Berikan sumber pengganti untuk artikel " + productName + ". Topik: " + topic,
          "URL ini mati/diblokir, jangan gunakan lagi: " + JSON.stringify([...dead]),
          "Sumber yang masih valid (pertahankan): " + JSON.stringify(verified.map(({ label, url }) => ({ label, url }))),
          "Hindari direktori yang memblokir bot (capterra.com, softwareadvice.com, g2.com, forbes.com, gartner.com) dan jangan mengarang slug blog bertanggal.",
          "Return JSON {sources:[{label,url}]}. Berikan 3 sampai 5 sumber HTTPS otoritatif yang stabil (dokumentasi resmi, panduan industri, atau ensiklopedia/media publik yang aktif).",
        ].join("\n\n"), { maxTokens: 1200, temperature: 0.2 }));
        await tryBatch(repair?.sources);
      } catch (error) {
        console.warn("source repair call failed:", error?.message || error);
      }
    }
  }

  if (verified.length < minVerified) {
    const err = new Error(
      "only " + verified.length + " of " + (verified.length + failures.length) + " sources verified (need " + minVerified + "): " +
      failures.map((f) => f.url + " — " + f.reason).join("; "),
    );
    err.verified = verified;
    err.failures = failures;
    throw err;
  }
  return verified.slice(0, maxSources);
}

export async function ensureMetadataLengths(article, rules, { callModel, topic = "", maxAttempts = 3 } = {}) {
  const keys = Object.keys(rules || {});
  const normalize = () => {
    for (const key of keys) {
      if (typeof article[key] === "string") article[key] = article[key].replace(/\s+/g, " ").trim();
    }
    if (rules.description && typeof article.description === "string") {
      const [min, max] = rules.description;
      if (article.description.length > max) {
        const fitted = fitDescription(article.description, min, max);
        if (fitted) article.description = fitted;
      }
    }
  };
  const outOfRange = () => keys.filter((key) => {
    const [min, max] = rules[key];
    const len = typeof article[key] === "string" ? article[key].length : 0;
    return len < min || len > max;
  });

  normalize();
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const bad = outOfRange();
    if (!bad.length || typeof callModel !== "function") break;
    const spec = bad.map((key) => {
      const [min, max] = rules[key];
      const value = String(article[key] || "");
      return `${key} (wajib ${min}-${max} karakter, saat ini ${value.length} karakter): ${JSON.stringify(value)}`;
    }).join("\n");
    try {
      const fixed = parseJsonResponse(await callModel([
        "Perbaiki panjang metadata artikel Bahasa Indonesia berikut agar tepat di dalam rentang karakter (termasuk spasi dan tanda baca).",
        topic ? "Topik/keyword utama: " + topic : "",
        spec,
        "Return JSON hanya berisi field yang perlu diperbaiki: {" + bad.map((k) => JSON.stringify(k) + ": \"...\"").join(", ") + "}",
      ].filter(Boolean).join("\n\n"), { maxTokens: 600, temperature: 0.2 }));
      for (const key of bad) {
        if (typeof fixed?.[key] === "string" && fixed[key].trim()) {
          article[key] = fixed[key].trim();
        }
      }
      normalize();
    } catch (error) {
      console.warn("metadata length repair attempt " + attempt + " failed:", error?.message || error);
    }
  }
  return article;
}

export function toStringArray(value) {
  if (Array.isArray(value)) return value.map((item) => String(item ?? "").trim()).filter(Boolean);
  if (typeof value === "string" && value.trim()) return [value.trim()];
  return [];
}

export function normalizeSections(sections, { bulletKey = "bullets", includeExtended = false } = {}) {
  if (!Array.isArray(sections)) return [];
  return sections
    .filter((section) => section && typeof section === "object" && String(section.heading || "").trim())
    .map((section) => {
      const out = {
        heading: String(section.heading).trim(),
        paragraphs: toStringArray(section.paragraphs),
      };
      const rawBullets = toStringArray(section[bulletKey] ?? section.bullets ?? section.bulletList);
      if (rawBullets.length) out[bulletKey] = rawBullets;
      if (includeExtended) {
        const numbered = toStringArray(section.numberedList);
        if (numbered.length) out.numberedList = numbered;
        if (section.templateBlock && typeof section.templateBlock === "object" && section.templateBlock.title && section.templateBlock.content) {
          out.templateBlock = {
            title: String(section.templateBlock.title).trim(),
            content: String(section.templateBlock.content).trim(),
          };
        }
      }
      if (section.table && Array.isArray(section.table.headers) && Array.isArray(section.table.rows) && section.table.headers.length && section.table.rows.length) {
        out.table = {
          headers: section.table.headers.map((h) => String(h ?? "").trim()),
          rows: section.table.rows.map((row) => (Array.isArray(row) ? row.map((cell) => String(cell ?? "").trim()) : [])).filter((row) => row.length),
        };
      }
      return out;
    });
}

export function normalizeFaqs(faqs, style = "qa") {
  if (!Array.isArray(faqs)) return [];
  return faqs
    .filter((item) => item && typeof item === "object")
    .map((item) => {
      const q = String(item.question ?? item.q ?? "").trim();
      const a = String(item.answer ?? item.a ?? "").trim();
      if (!q || !a) return null;
      return style === "qa" ? { q, a } : { question: q, answer: a };
    })
    .filter(Boolean);
}

export async function generateVerifiedArticle({
  selection,
  sources,
  buildPrompt,
  normalize,
  inspect,
  extractProse,
  metadataRules,
  callModel,
  preferModels,
  verifyNumbers = true,
} = {}) {
  let article = null;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const raw = parseJsonResponse(await callModel(buildPrompt(), { maxTokens: 8000, temperature: 0.35, prefer: preferModels }));
      article = normalize(raw);
      break;
    } catch (error) {
      console.warn("article generation attempt " + attempt + " failed:", error?.message || error);
      if (attempt >= 2) throw error;
    }
  }

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const issues = inspect(article);
    if (!issues.length) break;
    console.warn("repairing article structure/length (" + attempt + "/2): " + issues.join("; "));
    try {
      const repaired = parseJsonResponse(await callModel([
        "Perbaiki dan lengkapi JSON artikel Bahasa Indonesia berikut tanpa mengubah slug, keyword utama, atau fakta sumber.",
        "Masalah yang wajib diperbaiki: " + issues.join("; "),
        "Draft saat ini: " + JSON.stringify(article),
        "Sumber terverifikasi:\n" + sources.map((s) => "### " + s.label + " — " + s.url + "\n" + s.text.slice(0, 4000)).join("\n\n"),
        "Return JSON lengkap dengan struktur yang sama, semua section memiliki paragraphs yang kaya (total >= 1.150 kata), minimal 5 section, minimal 3 FAQ, dan direct answer 35–60 kata.",
      ].join("\n\n"), { maxTokens: 8000, temperature: 0.3, prefer: preferModels }));
      const candidate = normalize(repaired);
      if (candidate.sections.length >= article.sections.length) article = candidate;
    } catch (error) {
      console.warn("article structure repair " + attempt + " failed:", error?.message || error);
    }
  }

  if (verifyNumbers) {
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const grounded = checkGrounding({ body: extractProse(article), sources });
      if (grounded.ok || !grounded.unverified?.length) break;
      console.warn("repairing ungrounded numbers (" + attempt + "/2): " + grounded.unverified.join(", "));
      try {
        const repaired = parseJsonResponse(await callModel([
          "Hapus atau ganti angka/statistik berikut yang tidak ada di sumber terverifikasi: " + grounded.unverified.join(", "),
          "Gunakan hanya angka yang benar-benar ada di sumber terverifikasi, atau ubah menjadi penjelasan kualitatif tanpa angka.",
          "Artikel saat ini: " + JSON.stringify(article),
          "Sumber terverifikasi:\n" + sources.map((s) => "### " + s.label + " — " + s.url + "\n" + s.text.slice(0, 4000)).join("\n\n"),
          "Return JSON lengkap dengan struktur yang sama.",
        ].join("\n\n"), { maxTokens: 8000, temperature: 0.2, prefer: preferModels }));
        const candidate = normalize(repaired);
        if (candidate.sections.length >= article.sections.length) article = candidate;
      } catch (error) {
        console.warn("grounding repair " + attempt + " failed:", error?.message || error);
      }
    }
  }

  sanitizeVisibleEmDashes(article);
  await ensureMetadataLengths(article, metadataRules, { callModel, topic: selection.keyword });
  sanitizeVisibleEmDashes(article);
  return article;
}

export function assertNoTopicCollision(article, corpus, openPullRequests = []) {
  const collision = keywordCollision(article, corpus);
  if (collision.conflict) throw new Error(collision.reason + " with existing article: " + (collision.item.title || collision.item.slug));
  const open = keywordCollision(article, openPullRequests);
  if (open.conflict) throw new Error(open.reason + " with open pull request: " + (open.item.title || open.item.slug));
}
