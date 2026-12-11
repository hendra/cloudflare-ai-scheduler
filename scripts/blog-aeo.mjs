// Shared AEO/GEO prompt builder, deterministic validator, and post-check runner
// for all three automated blog writers (zero-dependency Node 20 ESM).

import { existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import { isCitationUrl } from "./grounding.mjs";

export const RAILSDEV_SERVICE_LINKS = {
  "MVP Build": "/services/saas-mvp-development",
  "Rails Upgrade": "/services/legacy-rails-modernization",
  "Custom Module": "/services/custom-web-application-development",
  "Code Audit": "/services/ruby-on-rails-consulting",
  "AI Integration": "/services/ai-software-development",
};

export const SEO_TITLE_MIN = 50;
export const SEO_TITLE_MAX = 60;
export const POST_TITLE_MIN = 20;
export const POST_TITLE_MAX = 60;
const DEFAULT_MIN_WORDS = 1500;
const META_ERR_RE =
  /^(missing (?:title|seoTitle|description|slug|keyword)|title length|seoTitle|description|slug format|slug already exists|duplicate keyword)/i;

function escapeRe(s) {
  return String(s || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function slashlessInternalPath(path) {
  const input = String(path ?? "").trim();
  const url = new URL(input, "https://internal.invalid");
  if (url.origin !== "https://internal.invalid" || !input.startsWith("/") || input.startsWith("//")) {
    throw new Error("internal link must be a root-relative path");
  }
  const pathname = url.pathname === "/" ? "/" : url.pathname.replace(/\/+$/, "");
  return pathname + url.search + url.hash;
}

export function sanitizeEmDashes(text) {
  return String(text ?? "").replace(/\s*\u2014\s*/g, " - ");
}

export function sanitizeVisibleEmDashes(value) {
  if (typeof value === "string") return sanitizeEmDashes(value);
  if (Array.isArray(value)) return value.map((v) => sanitizeVisibleEmDashes(v));
  if (value && typeof value === "object") {
    for (const k of Object.keys(value)) {
      if (k === "slug" || k === "url" || k === "href" || k === "src" || k === "path" || k === "signalUrl") continue;
      value[k] = sanitizeVisibleEmDashes(value[k]);
    }
  }
  return value;
}

/** Lowercase and fold accents, punctuation, and hyphens so "Node.js" matches "node-js". */
export function foldText(s) {
  return String(s ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

// Same fence rule as validateAeoGeo (the gate): a closer is a bare run of the opener's char.
const FENCE_RE = /^\s*(```+|~~~+)(\S*)/;
function closesFence(line, open) {
  const m = line.match(/^\s*(`{3,}|~{3,})\s*$/);
  return !!m && m[1][0] === open[0];
}

/** Calls fn(line, index, inFence, openMatch) for every line, tracking fences like the validator. */
function scanLines(lines, fn) {
  let open = "";
  lines.forEach((line, i) => {
    if (open) {
      if (closesFence(line, open)) open = "";
      fn(line, i, true, null);
      return;
    }
    const m = line.match(FENCE_RE);
    if (m) open = m[1];
    fn(line, i, !!m, m);
  });
}

// First-person verb forms these writers actually use after "our team". A suffix rule cannot
// separate "uses"→"use" from "focuses"→"focus", so the ambiguous ones are listed.
const FIRST_PERSON_VERB = {
  is: "am", are: "am", was: "was", were: "was", has: "have", had: "had", does: "do", did: "did",
  "isn't": "am not", "aren't": "am not", "hasn't": "haven't", "haven't": "haven't",
  "doesn't": "don't", "don't": "don't", "wasn't": "wasn't", "weren't": "wasn't",
  uses: "use", focuses: "focus", relies: "rely", maintains: "maintain", builds: "build",
  writes: "write", runs: "run", ships: "ship", works: "work", handles: "handle", keeps: "keep",
  helps: "help", follows: "follow", prefers: "prefer", recommends: "recommend", deploys: "deploy",
  needs: "need", wants: "want", knows: "know", gets: "get", makes: "make", takes: "take",
  gives: "give", spends: "spend", manages: "manage", reviews: "review", tests: "test",
};
// shortcut: a noun after "our team" ("our team members", "our team's tooling") is not
// reworded, and the bannedPatterns entry stays the net for those forms.
function singularVerb(word) {
  const low = word.toLowerCase();
  if (FIRST_PERSON_VERB[low]) return FIRST_PERSON_VERB[low];
  if (/ies$/.test(low)) return low.slice(0, -3) + "y";
  if (/es$/.test(low) && /(?:ss|sh|ch|x|z|o)$/.test(low.slice(0, -2))) return low.slice(0, -2);
  if (/s$/.test(low) && !/ss$/.test(low)) return low.slice(0, -1);
  return word;
}

// "our team shipped a Rails upgrade" → "I shipped a …" would trip FABRICATED_EXPERIENCE in the
// hendranicholas writer. Leave the original alone and let that ban fire on the model's words.
const PAST_EXPERIENCE_VERB = /^(?:built|migrated|shipped|deployed|worked|scaled|rebuilt)$/i;
// Rewriting inside inline code or a link label/destination would corrupt markdown; fenced and
// indented code lines stay whole. Visible prose is rewritten even when the line also contains
// links/bold/tables so the bannedPatterns net is a last resort, not the normal path.
const OBJECT_PREPOSITION_RE = /(?:\b(?:by|to|with|for|from|at|of|about|on|in)\s+)$/i;
const OBJECT_CONTEXT_AFTER = /^(?:about|after|around|before|between|during|for|from|how|if|into|over|through|to|what|when|where|whether|which|while|why|without)$/i;

function protectedRanges(line) {
  const mask = Array(line.length).fill(false);
  // inline code spans: `...` / ``...``
  for (let i = 0; i < line.length; i++) {
    if (line[i] !== "`" || mask[i]) continue;
    let j = i;
    while (j < line.length && line[j] === "`") j++;
    const ticks = line.slice(i, j);
    const close = line.indexOf(ticks, j);
    if (close === -1) break;
    for (let k = i; k < close + ticks.length; k++) mask[k] = true;
    i = close + ticks.length - 1;
  }
  // markdown link/image labels: [ ... ] (keep labels intact; destination masked below)
  for (let i = 0; i < line.length; i++) {
    if (mask[i] || line[i] !== "[") continue;
    let depth = 1;
    let p = i + 1;
    while (p < line.length && depth > 0) {
      if (!mask[p]) {
        if (line[p] === "[") depth++;
        else if (line[p] === "]") depth--;
      }
      p++;
    }
    if (depth === 0) for (let k = i; k < p; k++) mask[k] = true;
  }
  // link/image destinations: ]( ... )
  for (let i = 0; i < line.length - 1; i++) {
    if (mask[i] || line[i] !== "]" || line[i + 1] !== "(") continue;
    let depth = 1;
    mask[i] = true;
    mask[i + 1] = true;
    let p = i + 2;
    while (p < line.length && depth > 0) {
      if (!mask[p]) {
        if (line[p] === "(") depth++;
        else if (line[p] === ")") depth--;
        mask[p] = true;
      }
      p++;
    }
  }
  return mask;
}

/** Rewrites "our team/developers/engineers" to first person and fixes the verb that follows. */
export function fixVoice(body) {
  const lines = String(body || "").replace(/\r\n/g, "\n").split("\n");
  scanLines(lines, (line, i, inFence) => {
    if (inFence || /^\s{4,}/.test(line) || /^\t/.test(line)) return;
    const mask = protectedRanges(line);
    lines[i] = line.replace(/\bour (team|developers|engineers)\b(['’]s)?(?:\s+([A-Za-z']+))?/gi, (m, _noun, poss, next, offset) => {
      for (let k = offset; k < offset + m.length; k++) if (mask[k]) return m;
      const before = line.slice(0, offset);
      // Object of a preposition ("built by our team") is "me", never "I".
      if (!poss && OBJECT_PREPOSITION_RE.test(before)) return "me";
      const sp = next ? m.slice(m.length - next.length - 1, m.length - next.length) : "";
      if (poss) {
        if (/^going$|ing$/i.test(next || "")) return "I'm" + (next ? sp + next : "");
        return ((next || "").toLowerCase().match(/^(?:been|got)$/) ? "I've" : "my") + (next ? sp + next : "");
      }
      if (!next) {
        const rest = line.slice(offset + m.length);
        // formatted verb we can't safely conjugate (**ships**, *runs*, `does`)
        if (/^\s+[*_`]+[A-Za-z']/.test(rest)) return m;
        // verb likely in another table cell: "| Our team | ships |"
        if (/^\s*\|/.test(rest)) return m;
        const atSentenceStart = offset === 0 || /[.!?]\s+$/.test(before);
        if (atSentenceStart && /^\s*,/.test(rest)) return "I";
        return "me";
      }
      if (OBJECT_CONTEXT_AFTER.test(next)) return "me" + sp + next;
      if (PAST_EXPERIENCE_VERB.test(next)) return m;
      return "I" + sp + singularVerb(next);
    });
  });
  return lines.join("\n");
}

function normalizeLinkTarget(href, domain) {
  if (href.startsWith("/")) return slashlessInternalPath(href);
  if (!domain || !/^https?:\/\//i.test(href)) return href;
  try {
    const url = new URL(href);
    const hostname = url.hostname.toLowerCase();
    const expected = String(domain).toLowerCase().replace(/^www\./, "");
    if (hostname !== expected && hostname !== "www." + expected) return href;
    return slashlessInternalPath(url.pathname + url.search + url.hash);
  } catch {
    return href;
  }
}

function isOwnDomainUrl(href, domain) {
  if (!domain || !/^https?:\/\//i.test(href)) return false;
  try {
    const hostname = new URL(href).hostname.toLowerCase();
    const expected = String(domain).toLowerCase().replace(/^www\./, "");
    return hostname === expected || hostname === "www." + expected;
  } catch {
    return false;
  }
}

function normalizeInternalLinks(line, domain) {
  line = line.replace(/\]\((<)?(\/[^)\s>]*|https?:\/\/[^)\s>]*)>?\)/gi, (_match, left, href) =>
    "](" + (left || "") + normalizeLinkTarget(href, domain) + (left ? ">" : "") + ")");
  line = line.replace(/^(\s{0,3}\[[^\]]+\]:\s*)(<?)(\/[^\s>]+|https?:\/\/[^\s>]+)(>?)(.*)$/i,
    (_match, prefix, left, href, right, suffix) => prefix + left + normalizeLinkTarget(href, domain) + right + suffix);
  line = line.replace(/(\bhref\s*=\s*)(["'])(\/[^"']*|https?:\/\/[^"']*)\2/gi,
    (_match, prefix, quote, href) => prefix + quote + normalizeLinkTarget(href, domain) + quote);
  line = line.replace(/(\bhref\s*=\s*)(\/[^\s>]+|https?:\/\/[^\s>]+)/gi,
    (_match, prefix, href) => prefix + normalizeLinkTarget(href, domain));
  return line;
}

function extractLinkTargets(body) {
  const text = String(body || "");
  const targets = [...text.matchAll(/\]\((?:<)?(\/[^)\s>]*|https?:\/\/[^)\s>]*)>?\)/gi)].map((match) => match[1]);
  targets.push(...[...text.matchAll(/^\s{0,3}\[[^\]]+\]:\s*<?(\/[^\s>]+|https?:\/\/[^\s>]+)>?/gim)].map((match) => match[1]));
  targets.push(...[...text.matchAll(/\bhref\s*=\s*(?:"(\/[^\"]*|https?:\/\/[^\"]*)"|'(\/[^']*|https?:\/\/[^']*)'|(\/[^\s>]+|https?:\/\/[^\s>]+))/gi)].map((match) => match[1] || match[2] || match[3]));
  return targets;
}

function extractInternalLinks(body) {
  return extractLinkTargets(body).filter((href) => href.startsWith("/"));
}

/**
 * Adds the links the site requires but the model forgot, deterministically: service page,
 * contact CTA (with its label), the fetched signal page as primary source, a `text` tag on
 * untagged opening fences, and relative paths for absolute self-domain links. Preserves links
 * while removing trailing slashes from internal paths.
 */
export function ensureRequiredLinks(body, cfg = {}) {
  const isId = cfg.lang === "id";
  body = sanitizeEmDashes(body);
  if (cfg.lang === "en") body = fixVoice(body);
  if (cfg.requireTutorialLabels) body = labelTutorialExamples(body, cfg.lang);
  const lines = String(body || "").replace(/\r\n/g, "\n").split("\n");
  const selfRe = cfg.domain
    ? new RegExp(`\\]\\(https?://(?:www\\.)?${escapeRe(cfg.domain)}(?=[/)#?])/?`, "gi")
    : null;
  let conclusionAt = -1;
  let insertAt = -1;
  const proseIdx = [];
  scanLines(lines, (line, i, inFence, m) => {
    if (m && !m[2]) lines[i] = line.replace(m[1], `${m[1]}text`);
    if (inFence) return;
    proseIdx.push(i);
    if (selfRe) lines[i] = lines[i].replace(selfRe, "](/");
    lines[i] = normalizeInternalLinks(lines[i], cfg.domain);
    if (/^##\s/.test(line)) {
      if (conclusionAt !== -1 && insertAt === -1) insertAt = i;
      if (new RegExp(`^## ${escapeRe(cfg.conclusionHeading || "")}\\b`, "i").test(line)) conclusionAt = i;
    }
  });
  const prose = proseIdx.map((i) => lines[i]).join("\n");
  const internal = extractInternalLinks(prose);
  const ownRe = cfg.domain ? new RegExp(`^https?://(?:www\\.)?${escapeRe(cfg.domain)}`, "i") : null;
  const external = [...prose.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)].filter((m) => (!ownRe || !ownRe.test(m[1])) && isCitationUrl(m[1]));
  const servicePrefix = String(cfg.serviceHref || "").match(/^\/[^/]+\//)?.[0];

  const parts = [];
  if (cfg.serviceHref && servicePrefix && !internal.some((h) => h.startsWith(servicePrefix))) {
    parts.push(isId ? `Lihat [layanan terkait](${cfg.serviceHref}) untuk implementasinya.` : `See [the related service](${cfg.serviceHref}) for hands-on help.`);
  }
  const label = cfg.contactLabel || (isId ? "Konsultasi Gratis" : "get in touch");
  if (cfg.contactHref && (!internal.includes(cfg.contactHref) || (cfg.contactLabel && !prose.includes(cfg.contactLabel)))) {
    parts.push(isId ? `Butuh bantuan? [${label}](${cfg.contactHref}).` : `Questions about your setup? [${label}](${cfg.contactHref}).`);
  }
  // Always retain the fetched signal/official source as a citation. A model may add a
  // different external link that is valid-looking but not the source used for grounding.
  if (cfg.sourceUrl && !external.some((m) => m[1] === cfg.sourceUrl)) {
    parts.push(isId ? `Sumber utama: [halaman resmi proyek](${cfg.sourceUrl}).` : `Primary source: [the official project page](${cfg.sourceUrl}).`);
  }
  // Number-free boilerplate, so it can never fail grounding; only added when the model left it out.
  const verifRe = isId ? /^>\s*(?:\*\*|__)?(?:catatan verifikasi|verification note)\b/im : /^>\s*(?:\*\*|__)?verification note\b/im;
  if (!verifRe.test(prose)) {
    parts.push(isId
      ? "\n\n> Catatan verifikasi: hasil dan performa bergantung pada versi, konfigurasi, dan lingkungan masing-masing; uji di lingkungan Anda sendiri sebelum dipakai di produksi."
      : "\n\n> Verification note: results depend on your versions, configuration and environment; test in your own setup before relying on them in production.");
  }
  const out = parts.length === 0 ? lines : (() => {
    const para = ["", parts.join(" ").replace(/ \n\n/g, "\n\n").trimStart(), ""];
    if (insertAt !== -1) return [...lines.slice(0, insertAt), ...(lines[insertAt - 1]?.trim() ? para : para.slice(1)), ...lines.slice(insertAt)];
    return [...lines.join("\n").trimEnd().split("\n"), ...para.slice(0, 2)];
  })();
  return out.join("\n");
}

const countWords = (t) => String(t || "").trim().split(/\s+/).filter(Boolean).length;
const stripMdWrap = (t) => String(t || "").trim().replace(/^```(?:markdown|md)?\n/, "").replace(/\n```$/, "").trim();
export function extractBodyResponse(raw, { required = false } = {}) {
  const text = String(raw || "").trim();
  const candidates = [text];
  // Providers occasionally wrap valid JSON in a Markdown fence or a short preamble,
  // even when response_format=json_object was requested. Only accept candidates that
  // parse to an object with a non-empty bodyMarkdown/body, so arbitrary prose still
  // fails closed in structured mode.
  const unfenced = text.replace(/^```(?:json|markdown|md)?\s*/i, "").replace(/\s*```$/i, "").trim();
  if (unfenced !== text) candidates.push(unfenced);
  const firstObject = text.indexOf("{");
  const lastObject = text.lastIndexOf("}");
  if (firstObject !== -1 && lastObject > firstObject) {
    candidates.push(text.slice(firstObject, lastObject + 1));
  }
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      const body = parsed && typeof parsed === "object" ? (parsed.bodyMarkdown ?? parsed.body) : null;
      if (typeof body === "string" && body.trim()) return { body: stripMdWrap(body), structured: true };
    } catch {}
  }
  if (required) return { body: "", structured: false, error: "expected JSON object with bodyMarkdown" };
  return { body: stripMdWrap(text), structured: false };
}

export function labelTutorialExamples(body, lang = "en") {
  const label = lang === "id" ? "> Contoh tutorial:" : "> Tutorial example:";
  const lines = String(body || "").replace(/\r\n/g, "\n").split("\n");
  const out = [];
  let inFence = false;
  let fenceChar = "";
  for (const line of lines) {
    const opening = line.match(/^\s*(```+|~~~+)(\S*)/);
    if (!inFence && opening) {
      let previous = "";
      for (let i = out.length - 1; i >= 0; i--) {
        if (out[i].trim()) { previous = out[i].trim(); break; }
      }
      if (!/^>\s*(?:Tutorial example|Contoh tutorial):/i.test(previous)) out.push(label);
      inFence = true;
      fenceChar = opening[1][0];
    } else if (inFence && /^\s*(`{3,}|~{3,})\s*$/.test(line) && line.trim()[0] === fenceChar) {
      inFence = false;
      fenceChar = "";
    }
    out.push(line);
  }
  return out.join("\n");
}

/**
 * Body generation that expands a short draft instead of discarding it: free models stop at
 * ~1000-1400 words, and a from-scratch retry lands short again. Keeps the longest draft.
 * Returns { body: null } when no attempt reaches minWords (caller skips the article);
 * throws the last error when every call failed.
 */
export async function generateBody({ callModel, prompt, minWords, attempts = 3, structured = false }) {
  let best = "";
  let lastErr = null;
  let answered = false;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const p = best
      ? `${prompt}\n\nYour draft below has only ${countWords(best)} words; it needs at least ${minWords}. Expand it to ${minWords + 300}+ words: deepen every section with concrete steps, examples and trade-offs, and keep every heading, link, table, code block, FAQ and the verification note. Return ONLY the JSON object required by the output contract, with the expanded Markdown in bodyMarkdown.\n\nDraft:\n${best}`
      : prompt;
    try {
      const parsed = extractBodyResponse(await callModel(p), { required: structured });
      if (!parsed.body) throw new Error(parsed.error || "empty body response");
      const text = parsed.body;
      answered = true;
      const n = countWords(text);
      if (n >= minWords) return { body: text, words: n };
      console.error(`body attempt ${attempt}: too short (${n} words, need >= ${minWords})`);
      if (n > countWords(best)) best = text;
    } catch (e) {
      lastErr = e;
      console.error(`body attempt ${attempt}:`, e.message);
    }
  }
  // No model answered at all: an outage, not a short article — let the caller fail red.
  if (!answered && lastErr) throw lastErr;
  return { body: null, words: countWords(best) };
}

export function isMetaErr(err) {
  return META_ERR_RE.test(String(err || ""));
}

export function servicePathFor(site, article) {
  if (site === "railsdev") {
    return (
      RAILSDEV_SERVICE_LINKS[article?.service] ||
      "/services/ruby-on-rails-development"
    );
  }
  if (site === "fullstackweb") {
    const slug = Array.isArray(article?.services)
      ? article.services[0]
      : article?.service;
    return slug ? `/services/${slug}` : "/services/full-stack-development";
  }
  if (site === "hendranicholas") {
    const slug = Array.isArray(article?.services)
      ? article.services[0]
      : article?.service;
    return slug ? `/services/${slug}` : "/services/nodejs-nextjs-development";
  }
  if (site === "inasoft") {
    return article?.service
      ? `/layanan/${article.service}`
      : "/layanan/jasa-pembuatan-aplikasi-web";
  }
  return "";
}

// Owner rule (2026-11-26) for Indonesian articles only: Indonesian prose, English technical terms.
const ID_STYLE_RULES = [
  "Bahasa & gaya penulisan (wajib):",
  "- Tulis seluruh artikel dalam Bahasa Indonesia profesional yang natural, jelas, dan mudah dipahami developer.",
  "- Prinsip: Bahasa Indonesia untuk menjelaskan konsep, Bahasa Inggris untuk nama teknologi dan terminologi teknis.",
  "- Jangan terjemahkan nama framework, library, atau produk (LangGraph, LlamaIndex, FastAPI, Pydantic AI, Next.js, PostgreSQL, Redis, Langfuse, Ragas, Hugging Face) maupun technical keyword yang sudah umum dipakai developer.",
  "- Contoh technical keyword yang tetap bahasa Inggris: AI Engineering Stack, Large Language Model (LLM), Retrieval-Augmented Generation (RAG), AI Agent, Agentic Workflow, Vector Database, Vector Search, Embedding Generation, Model Inference, Prompt Engineering, Context Window, Semantic Search, Hybrid Search, Reranking, Fine-tuning, Observability, Deployment, Scalability, Background Processing, Human-in-the-Loop, Token Usage, Model Evaluation, Inference Pipeline.",
  "- Pakai istilah teknis bahasa Inggris secara natural di paragraf, heading, tabel, dan code example; jelaskan artinya dalam Bahasa Indonesia saat pertama kali diperkenalkan.",
  "- Pakai technical keyword di `##`/`###` heading bila relevan untuk SEO, tanpa keyword stuffing.",
  "- Hindari gaya penulisan yang terasa seperti terjemahan mesin. Tulis seperti engineering blog profesional: informatif, praktis, analitis, berbasis pengalaman teknis.",
  "- Sertakan contoh implementasi nyata supaya pembaca paham bagaimana teknologi itu dipakai di production environment.",
];

export function buildAeoGeoBodyRules(cfg = {}) {
  const isId = cfg.lang === "id";
  const conclusionHeading = cfg.conclusionHeading || (isId ? "Kesimpulan" : "Conclusion");
  const faqHeading =
    cfg.faqHeading ||
    (isId ? "Pertanyaan yang sering diajukan" : "Frequently asked questions");
  const verifLabel = isId ? "Catatan verifikasi" : "Verification note";
  const postLinks = Array.isArray(cfg.validPostLinks)
    ? cfg.validPostLinks
    : cfg.validPostLinks
      ? [cfg.validPostLinks]
      : [];
  const extra = Array.isArray(cfg.extraRules)
    ? cfg.extraRules.filter(Boolean)
    : cfg.extraRules
      ? [cfg.extraRules]
      : [];

  const lines = [
    `Site: ${cfg.siteName || cfg.domain || "Blog"} (${cfg.domain || ""})`,
    `Language: ${isId ? "Bahasa Indonesia (KBBI, natural and clear)" : "English"}`,
    ...(isId ? ID_STYLE_RULES : []),
    cfg.voiceRule ? `Voice: ${cfg.voiceRule}` : "",
    "- Evidence discipline: do not invent clients, employers, personal history, benchmarks, test results, or implementation experience. Use neutral phrasing for claims not directly supported by the supplied source material; distinguish recommendations from documented facts.",
    "- Never use the em dash character (U+2014). Use a hyphen (-), colon (:), comma, or rewrite the sentence.",
    "Requirements:",
    "- 1800-2400 words (hard minimum 1500 words). Use `##` and `###` headings only — NEVER emit a `# ` H1 line, and NEVER skip heading levels (no `##` straight to `####`).",
    `- Answer-first opening paragraph (before the first \`##\` heading): 40-65 words that directly answer/define the topic and include the exact keyword "${cfg.keyword || ""}" naturally.${cfg.keywordInTitle ? ` The H1 title must also include the exact keyword "${cfg.keyword || ""}" naturally.` : ""}`,
    "- Structure for AEO/GEO extractability: include >= 5 `##` sections (at least 2 phrased as clear questions or decision topics), open each `##` section with a 1-2 sentence direct answer, use short 2-4 sentence paragraphs, and include at least one Markdown comparison or decision table (`| ... | ... |` with `| --- | --- |`).",
    "- Code blocks: at least one fenced code block tagged with a language (e.g. ```ts, ```ruby, ```bash). Never use `mermaid` fences, never leave a fence untagged or unclosed, and put `> Tutorial example:` (or `> Contoh tutorial:` for Indonesian) immediately before every code block.",
    '- Output contract: return one JSON object only: {"bodyMarkdown":"<the complete Markdown body>","tutorialExamples":[{"purpose":"short description","language":"ruby"}]}. Put all article Markdown in `bodyMarkdown`; `tutorialExamples` must list every fenced code sample. Do not emit reasoning, `<thought>` tags, frontmatter, or prose outside the JSON object.',
    `- Factual grounding & citations: cite at least 1-2 real external primary sources (\`https://...\` official docs, GitHub repo, release notes, RFC/spec). Never invent benchmarks, percentages, client results, dates, or pricing. Include an explicit blockquote \`> ${verifLabel}: ...\` noting any unverified or environment-dependent claims.`,
    `- Internal links (2-4 distinct relative paths ONLY — NEVER use \`https://${cfg.domain || "example.com"}/...\`):`,
    "- Every internal link path must be slashless: remove trailing slashes (except the root path `/`) from service, contact, and blog URLs.",
  ];

  if (cfg.serviceHref) {
    lines.push(`  - Link to the matching service page: \`${cfg.serviceHref}\``);
  }
  if (cfg.contactHref) {
    lines.push(
      `  - Link to \`${cfg.contactHref}\` in \`## ${conclusionHeading}\`${cfg.ctaInstruction ? ` (${cfg.ctaInstruction})` : ""}`,
    );
  } else if (cfg.ctaInstruction) {
    lines.push(`  - CTA in \`## ${conclusionHeading}\`: ${cfg.ctaInstruction}`);
  }
  if (postLinks.length > 0) {
    lines.push("  - Link 1-2 of these existing canonical posts (exact paths only):");
    for (const p of postLinks) lines.push(`    - ${p}`);
  }

  lines.push(
    `- Required closing sections:`,
    `  - \`## ${faqHeading}\` with 4-6 \`### Question?\` subheadings (at least 3 required) and concise 2-4 sentence answer-first replies.`,
    `  - \`## ${conclusionHeading}\` wrapping up with next steps${cfg.contactHref ? ` and the \`${cfg.contactHref}\` CTA` : ""}.`,
  );

  for (const r of extra) lines.push(`- ${r}`);

  return lines.filter(Boolean).join("\n");
}

export function validateAeoGeo(article = {}, cfg = {}) {
  const metaErrs = [];
  const bodyErrs = [];

  const title = String(article.title || "");
  const titleMin = cfg.titleMin ?? POST_TITLE_MIN;
  const titleMax = cfg.titleMax ?? POST_TITLE_MAX;
  if (!title || title.length < titleMin || title.length > titleMax) {
    metaErrs.push("title length");
  }

  if (cfg.seoTitle !== false) {
    const seoTitleMin = cfg.seoTitleMin ?? SEO_TITLE_MIN;
    const seoTitleMax = cfg.seoTitleMax ?? SEO_TITLE_MAX;
    const seoTitle = String(article.seoTitle || "");
    if (!seoTitle) metaErrs.push("missing seoTitle");
    else if (seoTitle.length < seoTitleMin || seoTitle.length > seoTitleMax) {
      metaErrs.push(`seoTitle ${seoTitle.length} not in ${seoTitleMin}-${seoTitleMax}`);
    }
  }

  const descMin = cfg.descMin ?? 120;
  const descMax = cfg.descMax ?? 160;
  const desc = String(article.description || "");
  if (!desc || desc.length < descMin || desc.length > descMax) {
    metaErrs.push(`description ${desc.length} not in ${descMin}-${descMax}`);
  }

  const slug = String(article.slug || "");
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    metaErrs.push("slug format");
  } else if (cfg.existingSlugs) {
    const slugSet =
      cfg.existingSlugs instanceof Set
        ? cfg.existingSlugs
        : new Set(cfg.existingSlugs);
    if (slugSet.has(slug)) metaErrs.push("slug already exists");
  }

  const kwFolded = foldText(article.keyword);
  if (!kwFolded) {
    metaErrs.push("missing keyword");
  } else {
    if (cfg.existingKeywords) {
      const foldedExisting = new Set();
      for (const k of cfg.existingKeywords) {
        const fk = foldText(k);
        if (fk) foldedExisting.add(fk);
      }
      if (foldedExisting.has(kwFolded)) {
        metaErrs.push(`duplicate keyword "${article.keyword}"`);
      }
    }
    if (cfg.keywordInTitle && !foldText(title).includes(kwFolded)) {
      metaErrs.push(`keyword "${article.keyword}" not in title`);
    }
  }

  const rawBody = String(article.body || "").replace(/\r\n/g, "\n");
  const wordCount = rawBody.trim().split(/\s+/).filter(Boolean).length;
  const minWords = cfg.minWords ?? DEFAULT_MIN_WORDS;
  if (wordCount < minWords) {
    bodyErrs.push(`only ${wordCount} words (need >= ${minWords})`);
  }

  // Fence-aware heading & prose scan
  let level = 1;
  let inFence = false;
  let fenceChar = "";
  let hasH1 = false;
  let h2Count = 0;
  const fenceLangs = [];
  const proseLines = [];

  for (const line of rawBody.split("\n")) {
    const fence = line.match(/^\s*(```+|~~~+)(\S*)/);
    if (!inFence && fence) {
      fenceLangs.push(fence[2]);
      inFence = true;
      fenceChar = fence[1][0];
      continue;
    }
    if (inFence) {
      if (
        fence &&
        fence[1][0] === fenceChar &&
        line.trim().replace(new RegExp(`^${fenceChar}+`), "") === ""
      ) {
        inFence = false;
        fenceChar = "";
      }
      continue;
    }
    proseLines.push(line);
    const heading = line.match(/^(#{1,6})\s/);
    if (!heading) continue;
    const next = heading[1].length;
    if (next === 1) hasH1 = true;
    else if (next > level + 1) bodyErrs.push(`skipped heading level: "${line}"`);
    if (next === 2) h2Count++;
    level = next;
  }

  if (hasH1) bodyErrs.push("body contains H1 (#)");
  if (inFence) bodyErrs.push("unbalanced code fences");
  const untagged = fenceLangs.filter((l) => !l).length;
  if (untagged > 0) bodyErrs.push(`${untagged} code fence(s) without a language`);
  if (fenceLangs.includes("mermaid")) bodyErrs.push("mermaid blocks are not supported");
  if (fenceLangs.length === 0) bodyErrs.push("missing fenced code block (need >= 1)");
  if (h2Count < 4) bodyErrs.push(`only ${h2Count} H2 sections (need >= 4)`);
  if (cfg.requireTutorialLabels) {
    const bodyLines = rawBody.split("\n");
    let inCode = false;
    let fenceChar = "";
    for (let i = 0; i < bodyLines.length; i++) {
      const opening = bodyLines[i].match(/^\s*(```+|~~~+)(\S*)/);
      if (!inCode && opening) {
        let previous = "";
        for (let j = i - 1; j >= 0; j--) {
          if (bodyLines[j].trim()) { previous = bodyLines[j].trim(); break; }
        }
        if (!/^>\s*(?:Tutorial example|Contoh tutorial):/i.test(previous)) bodyErrs.push("code block missing tutorial example label");
        inCode = true;
        fenceChar = opening[1][0];
      } else if (inCode && /^\s*(`{3,}|~{3,})\s*$/.test(bodyLines[i]) && bodyLines[i].trim()[0] === fenceChar) {
        inCode = false;
        fenceChar = "";
      }
    }
  }

  const prose = proseLines.join("\n");
  if (/lorem(?:\s|_)ipsum|\{placeholder\}|\[insert/i.test(prose)) {
    bodyErrs.push("placeholder token in body");
  }

  const qualityRules = [
    [/<\/?thought\b|<\/?analysis\b/i, "model reasoning leaked into body"],
    [/\b(?:return only|previous draft|source material|validation failed|your previous reply)\b/i, "generation instruction leaked into body"],
    [/\b(?:I have spent years|I have seen too many|clients I consult|my clients|in my experience)\b/i, "unsupported personal experience claim"],
    [/\b(?:magic bullet|no-brainer|game[- ]changer|zero runtime overhead|drop to zero|works with all|compatible with any|guaranteed to|data never leaves|never fails|never crashes|always works|production[- ]ready|zero[- ]downtime)\b/i, "unsupported absolute or hype claim"],
  ];
  for (const [re, reason] of qualityRules) {
    const hit = prose.match(re);
    if (hit) bodyErrs.push(`${reason}: "${hit[0]}"`);
  }

  // Answer-first opening paragraph before first ## heading
  const firstH2Idx = prose.search(/^##\s/m);
  const leadRegion = (firstH2Idx === -1 ? prose : prose.slice(0, firstH2Idx)).trim();
  const firstParagraph =
    leadRegion
      .split(/\n\s*\n/)
      .map((b) => b.trim())
      .find((b) => b && !/^#{1,6}\s|^(-{3,}|\*{3,}|_{3,})$/.test(b)) || "";

  if (!firstParagraph) {
    bodyErrs.push("missing opening paragraph before first ## heading");
  } else if (kwFolded && !foldText(firstParagraph).includes(kwFolded)) {
    bodyErrs.push("keyword missing from first paragraph");
  }

  // Markdown comparison/decision table
  if (!/^\|.+\|[ \t]*\n\|(?:\s*:?-{1,}:?\s*\|)+[ \t]*$/m.test(prose)) {
    bodyErrs.push("missing Markdown comparison/decision table");
  }

  // Conclusion heading
  const conclusionHeading = String(cfg.conclusionHeading || "Conclusion")
    .replace(/^#+\s*/, "")
    .trim();
  if (!new RegExp(`^## ${escapeRe(conclusionHeading)}\\b`, "im").test(prose)) {
    bodyErrs.push(`missing "## ${conclusionHeading}" section`);
  }

  // FAQ section: >= 3 ### Q&As strictly inside FAQ section (ignoring code fences)
  const faqHeading = String(cfg.faqHeading || "Frequently asked questions")
    .replace(/^#+\s*/, "")
    .trim();
  const faqHeadingRe = new RegExp(`^## ${escapeRe(faqHeading)}\\s*$`, "i");
  let faqFound = false;
  let faqInFence = false;
  let faqFenceChar = "";
  const faqItems = [];

  for (const line of rawBody.split("\n")) {
    const fence = line.match(/^\s*(```+|~~~+)/);
    if (!faqInFence && fence) {
      faqInFence = true;
      faqFenceChar = fence[1][0];
      if (faqFound && faqItems.length > 0) faqItems[faqItems.length - 1].lines.push(line);
      continue;
    }
    if (faqInFence) {
      if (faqFound && faqItems.length > 0) faqItems[faqItems.length - 1].lines.push(line);
      if (
        fence &&
        fence[1][0] === faqFenceChar &&
        line.trim().replace(new RegExp(`^${faqFenceChar}+`), "") === ""
      ) {
        faqInFence = false;
        faqFenceChar = "";
      }
      continue;
    }
    if (!faqFound) {
      if (faqHeadingRe.test(line.trim())) faqFound = true;
      continue;
    }
    if (/^##\s/.test(line)) break;
    if (/^###(?:\s|$)/.test(line)) {
      faqItems.push({ q: line.slice(3).trim(), lines: [] });
    } else if (faqItems.length > 0) {
      faqItems[faqItems.length - 1].lines.push(line);
    }
  }

  if (!faqFound) {
    bodyErrs.push(`missing "## ${faqHeading}" FAQ section`);
  } else {
    if (faqItems.length < 3) {
      bodyErrs.push(
        `FAQ section has only ${faqItems.length} question(s) (need >= 3 ### items)`,
      );
    }
    if (faqItems.some((item) => !item.q || !item.lines.join("\n").trim())) {
      bodyErrs.push("FAQ section has an empty question or answer");
    }
  }

  // Verification blockquote
  const verifRe =
    cfg.verificationPattern instanceof RegExp
      ? cfg.verificationPattern
      : cfg.lang === "id"
        ? /^>\s*(?:\*\*|__)?(?:catatan verifikasi|verification note)\b/im
        : /^>\s*(?:\*\*|__)?verification note\b/im;
  if (!verifRe.test(prose)) {
    bodyErrs.push("missing verification note blockquote");
  }

  // Internal & external links (prose only)
  if (cfg.domain && extractLinkTargets(prose).some((href) => isOwnDomainUrl(href, cfg.domain))) {
    bodyErrs.push(`use relative links (/...) instead of https://${cfg.domain}`);
  }

  const internal = extractInternalLinks(prose);
  const distinctInternal = new Set(internal);
  if (distinctInternal.size < 2) {
    bodyErrs.push(`only ${distinctInternal.size} distinct internal links (need >= 2)`);
  }
  if (cfg.servicePrefix && !internal.some((h) => h.startsWith(cfg.servicePrefix))) {
    bodyErrs.push(`missing ${cfg.servicePrefix}... service link`);
  }
  if (cfg.contactHref && !internal.some((h) => h === cfg.contactHref)) {
    bodyErrs.push(`missing ${cfg.contactHref} CTA link`);
  }
  if (cfg.requiredText && !prose.includes(cfg.requiredText)) {
    bodyErrs.push(`missing required CTA text "${cfg.requiredText}"`);
  }

  for (const href of internal) {
    if (slashlessInternalPath(href) !== href) {
      bodyErrs.push(`internal link must be slashless: ${href}`);
    }
  }

  if (cfg.validBlogPaths != null) {
    const validBlogSet =
      cfg.validBlogPaths instanceof Set
        ? cfg.validBlogPaths
        : new Set(cfg.validBlogPaths);
    for (const href of internal) {
      const target = href.split("#")[0].split("?")[0] || "/";
      if (target.startsWith("/blog/") && target !== "/blog/") {
        if (!validBlogSet.has(target)) {
          bodyErrs.push(`invalid or unknown blog link: ${href}`);
        }
      }
    }
  }

  const ownDomainRe = cfg.domain
    ? new RegExp(`^https?://(?:www\\.)?${escapeRe(cfg.domain)}(?=[/:?#]|$)`, "i")
    : null;
  const externalLinks = [
    ...new Set(
      [...prose.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)]
        .map((m) => m[1])
        .filter((u) => !ownDomainRe || !ownDomainRe.test(u))
        .filter((u) => isCitationUrl(u)),
    ),
  ];
  if (externalLinks.length < 1) {
    bodyErrs.push("missing external primary-source citation (need >= 1)");
  }

  // Site-specific banned phrases & language checks
  for (const entry of cfg.bannedPatterns || []) {
    const [re, reason] = Array.isArray(entry) ? entry : [entry.re, entry.reason];
    if (!(re instanceof RegExp)) continue;
    const hit = prose.match(re);
    if (hit) bodyErrs.push(`banned phrase "${hit[0]}": ${reason}`);
  }

  if (cfg.indonesianGuard) {
    const indonesian = prose.match(
      /\b(adalah|yang|dengan|untuk|tidak|kami|anda|bisa|juga|dari)\b/gi,
    );
    if ((indonesian?.length ?? 0) >= 3) {
      bodyErrs.push(
        `${indonesian.length} Indonesian words (e.g. "${indonesian[0]}"): posts must be in English`,
      );
    }
  }

  const errs = [...metaErrs, ...bodyErrs];
  return {
    ok: errs.length === 0,
    errs,
    metaErrs,
    bodyErrs,
    links: externalLinks,
    wordCount,
  };
}

export function runSitePostCheck({ siteDir, relMdPath }) {
  const candidates = [
    join(siteDir, ".claude/skills/write-blog-article/scripts/check_post.mjs"),
    join(siteDir, "scripts/check-post.mjs"),
  ];
  const checkScript = candidates.find((p) => existsSync(p));
  if (!checkScript) return { skipped: true, script: null };

  try {
    execFileSync("node", [resolve(checkScript), relMdPath], {
      cwd: siteDir,
      stdio: "pipe",
    });
    return { skipped: false, script: checkScript };
  } catch (e) {
    const out = (String(e.stdout || "") + "\n" + String(e.stderr || "")).trim();
    throw new Error(
      `site post check (${checkScript}) failed:\n${out.slice(-800) || e.message}`,
    );
  }
}

export function fitDescription(description, min = 120, max = 160) {
  const text = String(description || "").replace(/\s+/g, " ").trim();
  if (text.length < min) return null;
  if (text.length <= max) return text;
  const cut = text.slice(0, max + 1).replace(/\s+\S*$/, "").trim();
  return cut.length >= min ? cut : text.slice(0, max);
}

export async function repairMetadata({
  article,
  metaKeys,
  immutableKeys = [],
  initialValidation,
  buildPrompt,
  validate,
  callModel,
  maxAttempts = 3,
}) {
  let v = initialValidation;
  for (const k of metaKeys) {
    if (typeof article[k] === "string") article[k] = sanitizeEmDashes(article[k]);
  }
  // Deterministic pass: fix mechanical length issues before spending a model call.
  if (article.description && article.description.length > 160) {
    const fitted = fitDescription(article.description);
    if (fitted) {
      article.description = fitted;
      v = validate(article);
    }
  }
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const metaErrs = v.errs.filter(isMetaErr);
    if (metaErrs.length === 0) break;
    const metaNow = Object.fromEntries(metaKeys.map((k) => [k, article[k] ?? ""]));
    try {
      const raw = await callModel(buildPrompt(metaNow, metaErrs));
      const m = String(raw || "").match(/\{[\s\S]*\}/);
      const fixed = m ? JSON.parse(m[0]) : null;
      if (fixed && typeof fixed === "object") {
        for (const k of metaKeys) {
          if (!immutableKeys.includes(k) && typeof fixed[k] === "string" && fixed[k].trim()) {
            article[k] = sanitizeEmDashes(fixed[k].trim());
          }
        }
        if (article.description && article.description.length > 160) {
          const fitted = fitDescription(article.description);
          if (fitted) article.description = fitted;
        }
        v = validate(article);
        console.log(
          v.ok
            ? `validation ok after metadata fix (attempt ${attempt})`
            : `metadata fix attempt ${attempt} still failing: ${v.errs.join("; ")}`,
        );
      }
    } catch (e) {
      console.error(`metadata fix attempt ${attempt} failed:`, e.message);
    }
  }
  return v;
}
