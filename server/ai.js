/**
 * Infinishelf AI layer.
 *
 * Two engines:
 *  - "provider": any OpenAI-compatible chat model, enabled when an API key is
 *    present in the environment (AI_API_KEY / OPENAI_API_KEY / GROQ_API_KEY /
 *    OPENROUTER_API_KEY, optional AI_BASE_URL and AI_MODEL).
 *  - "local":    an extractive engine that runs in-process (TF-IDF sentence
 *    ranking, cloze cards, cited retrieval). No key required.
 *
 * Every result carries `engine` so the UI can be honest about which one answered,
 * and `fallbackReason` when a provider call failed and the local engine took over.
 */
import { allDocuments } from './db.js';

const PROVIDERS = [
  { name: 'openai-compat', env: 'AI_API_KEY', base: () => process.env.AI_BASE_URL || 'https://api.openai.com/v1', model: () => process.env.AI_MODEL || 'gpt-4o-mini' },
  { name: 'openai', env: 'OPENAI_API_KEY', base: () => process.env.AI_BASE_URL || 'https://api.openai.com/v1', model: () => process.env.AI_MODEL || 'gpt-4o-mini' },
  { name: 'groq', env: 'GROQ_API_KEY', base: () => process.env.AI_BASE_URL || 'https://api.groq.com/openai/v1', model: () => process.env.AI_MODEL || 'llama-3.3-70b-versatile' },
  { name: 'openrouter', env: 'OPENROUTER_API_KEY', base: () => process.env.AI_BASE_URL || 'https://openrouter.ai/api/v1', model: () => process.env.AI_MODEL || 'openai/gpt-4o-mini' },
];

export function providerConfig() {
  for (const p of PROVIDERS) {
    if (process.env[p.env] && process.env[p.env].length > 8) {
      return { name: p.name, key: process.env[p.env], baseUrl: p.base(), model: p.model(), env: p.env };
    }
  }
  return null;
}

export function aiStatus() {
  const cfg = providerConfig();
  return cfg
    ? { engine: 'provider', provider: cfg.name, model: cfg.model, configuredWith: cfg.env }
    : { engine: 'local', provider: null, model: 'infinishelf-local-v1' };
}

export function activeEngine() {
  return providerConfig() ? 'provider' : 'local';
}

/* ------------------------------------------------------------------ */
/* Provider transport                                                  */
/* ------------------------------------------------------------------ */

async function callModel(system, user, { json = true, maxTokens = 900 } = {}) {
  const cfg = providerConfig();
  if (!cfg) throw new Error('no provider configured');
  const body = {
    model: cfg.model,
    temperature: 0.2,
    max_tokens: maxTokens,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
  };
  if (json) body.response_format = { type: 'json_object' };
  const res = await fetch(`${cfg.baseUrl.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.key}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(25000),
  });
  if (!res.ok) {
    const detail = (await res.text().catch(() => '')).slice(0, 200);
    throw new Error(`provider HTTP ${res.status}${detail ? `: ${detail}` : ''}`);
  }
  const payload = await res.json();
  const content = payload?.choices?.[0]?.message?.content;
  if (!content || typeof content !== 'string') throw new Error('provider returned no content');
  if (!json) return { text: content.trim(), model: cfg.model };
  const cleaned = content.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    throw new Error('provider returned malformed JSON');
  }
  return { data: parsed, model: cfg.model };
}

async function runAI(localFn, providerFn) {
  if (providerConfig()) {
    try {
      const out = await providerFn();
      return { ...out, engine: 'provider', model: providerConfig().model };
    } catch (err) {
      console.warn('[ai] provider failed, using local engine:', err.message);
      const out = await localFn();
      return { ...out, engine: 'local', model: 'infinishelf-local-v1', fallbackReason: err.message };
    }
  }
  const out = await localFn();
  return { ...out, engine: 'local', model: 'infinishelf-local-v1' };
}

/* ------------------------------------------------------------------ */
/* Local text utilities                                                */
/* ------------------------------------------------------------------ */

const STOPWORDS = new Set(
  ('a an the and or but if then than that this these those there here of to in on for with without from by as at into over under again further is are was were be been being am do does did doing have has had having i you he she it we they them his her its their our your my me us not no nor so such too very can will just should would could about above after before between out up down off own same both each few more most other some any all one two').split(' ')
);

function stem(w) {
  if (w.length > 5 && w.endsWith('ing')) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (w.length > 4 && w.endsWith('es')) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s')) return w.slice(0, -1);
  if (w.length > 5 && w.endsWith('ed')) return w.slice(0, -2);
  if (w.length > 5 && w.endsWith('ly')) return w.slice(0, -2);
  return w;
}

export function tokenize(text) {
  return String(text || '')
    .toLowerCase()
    .split(/[^a-z0-9']+/)
    .filter((t) => t.length > 2 && !STOPWORDS.has(t))
    .map(stem);
}

function splitSentences(text) {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+(?=[A-Z0-9“"'"])/)
    .map((s) => s.trim())
    .filter((s) => s.split(' ').length >= 5);
}

function trimWords(text, max) {
  const words = text.split(' ');
  if (words.length <= max) return text;
  return words.slice(0, max).join(' ').replace(/[,;:\s]+$/, '') + '…';
}

function buildCorpus(doc) {
  const sentences = [];
  (doc.pages || []).forEach((page, pi) => {
    splitSentences(page).forEach((s, si) => {
      sentences.push({ text: s, page: pi + 1, order: sentences.length, firstOnPage: si === 0 });
    });
  });
  const df = new Map();
  const tf = new Map();
  for (const s of sentences) {
    const terms = tokenize(s.text);
    s.terms = terms;
    for (const t of new Set(terms)) df.set(t, (df.get(t) || 0) + 1);
    for (const t of terms) tf.set(t, (tf.get(t) || 0) + 1);
  }
  const N = Math.max(1, sentences.length);
  const idf = (t) => Math.log(1 + N / (1 + (df.get(t) || 0)));
  return { sentences, df, tf, idf, N, pageCount: (doc.pages || []).length };
}

function scoreSentence(s, terms, corpus) {
  if (!s.terms.length) return 0;
  const termSet = new Set(terms);
  let score = 0;
  for (const t of s.terms) {
    if (termSet.size === 0 || termSet.has(t)) score += corpus.idf(t) * (termSet.has(t) ? 2 : 0.35);
  }
  score = score / Math.sqrt(s.terms.length);
  if (s.firstOnPage) score *= 1.2;
  if (s.order < 3) score *= 1.15;
  return score;
}

function topKeywords(corpus, limit = 6) {
  const ranked = [...corpus.tf.entries()]
    .map(([term, count]) => ({ term, score: count * corpus.idf(term) }))
    .sort((a, b) => b.score - a.score);
  return ranked.slice(0, limit).map((r) => r.term);
}

function spreadPick(scored, count, pageCap = 1) {
  const picked = [];
  const perPage = new Map();
  for (const item of scored) {
    if (picked.length >= count) break;
    const used = perPage.get(item.s.page) || 0;
    if (used >= pageCap) continue;
    perPage.set(item.s.page, used + 1);
    picked.push(item);
  }
  if (picked.length < count) {
    for (const item of scored) {
      if (picked.length >= count) break;
      if (!picked.includes(item)) picked.push(item);
    }
  }
  return picked;
}

/* ------------------------------------------------------------------ */
/* Context builders                                                    */
/* ------------------------------------------------------------------ */

export function buildContext(doc, maxChars = 11000) {
  let out = '';
  const pages = doc.pages || [];
  for (let i = 0; i < pages.length; i++) {
    out += `\n[Page ${i + 1}]\n${pages[i]}\n`;
    if (out.length > maxChars) break;
  }
  return out.slice(0, maxChars);
}

/** Retrieve the pages most relevant to a question (cheap RAG-lite). */
export function relevantContext(doc, question, maxChars = 9000) {
  const pages = doc.pages || [];
  if (pages.length <= 3) return buildContext(doc, maxChars);
  const terms = tokenize(question);
  const scored = pages.map((text, i) => {
    const pageTerms = new Set(tokenize(text));
    let hits = 0;
    for (const t of terms) if (pageTerms.has(t)) hits += 1;
    return { page: i + 1, text, hits };
  });
  const chosen = scored
    .slice()
    .sort((a, b) => b.hits - a.hits)
    .slice(0, 3)
    .filter((p) => p.hits > 0);
  if (!chosen.length) chosen.push(scored[0]);
  chosen.sort((a, b) => a.page - b.page);
  return chosen.map((p) => `[Page ${p.page}]\n${p.text}`).join('\n\n').slice(0, maxChars);
}

function docText(doc, maxChars = 6000) {
  return (doc.pages || []).join('\n\n').slice(0, maxChars);
}

/* ------------------------------------------------------------------ */
/* Feature: summary + key points + tags                                */
/* ------------------------------------------------------------------ */

function summarizeLocal(doc) {
  const corpus = buildCorpus(doc);
  const keywords = topKeywords(corpus, 6);
  const scored = corpus.sentences
    .map((s) => ({ s, score: scoreSentence(s, [], corpus) + (s.terms.some((t) => keywords.includes(t)) ? 0.6 : 0) }))
    .sort((a, b) => b.score - a.score);

  const perPage = corpus.pageCount <= 4 ? 1 : 2;
  const bullets = spreadPick(scored, Math.min(4, corpus.pageCount), perPage)
    .sort((a, b) => a.s.order - b.s.order)
    .map((i) => trimWords(i.s.text, 34));
  const used = new Set(bullets);
  const summaryPool = scored.filter((i) => !used.has(trimWords(i.s.text, 34))).slice(0, 9);
  const summary = spreadPick(summaryPool, Math.min(4, corpus.pageCount), 1)
    .sort((a, b) => a.s.order - b.s.order)
    .map((i) => i.s.text)
    .join(' ')
    .slice(0, 900);

  return {
    summary: summary || doc.description,
    keyPoints: bullets,
    tags: [...new Set([...keywords, ...(doc.tags || []).slice(0, 2)])].slice(0, 6),
  };
}

async function summarizeProvider(doc) {
  const system =
    "You are Infinishelf's reading companion. Summarise the document for a busy reader. Reply with JSON only: {\"summary\": string (3-5 sentences, neutral, no markdown), \"keyPoints\": string[] (3-5 specific takeaways, each under 22 words), \"tags\": string[] (3-6 short topical tags)}.";
  const user = `Title: ${doc.title}\nAuthor: ${doc.author}\nCategory: ${doc.category}\n\n${buildContext(doc, 12000)}`;
  const { data } = await callModel(system, user, { maxTokens: 700 });
  const summary = String(data.summary || '').trim();
  if (!summary) throw new Error('provider returned an empty summary');
  return {
    summary,
    keyPoints: Array.isArray(data.keyPoints) ? data.keyPoints.map(String).slice(0, 5) : [],
    tags: Array.isArray(data.tags) ? data.tags.map(String).slice(0, 6) : [],
  };
}

export async function summarize(doc) {
  const out = await runAI(() => summarizeLocal(doc), () => summarizeProvider(doc));
  return {
    summary: out.summary,
    keyPoints: out.keyPoints,
    tags: out.tags,
    engine: out.engine,
    model: out.model,
    ...(out.fallbackReason ? { fallbackReason: out.fallbackReason } : {}),
  };
}

/* ------------------------------------------------------------------ */
/* Feature: ask the document (cited answers)                            */
/* ------------------------------------------------------------------ */

function askLocal(doc, question, history = []) {
  const corpus = buildCorpus(doc);
  const recent = history.filter((m) => m.role === 'user').slice(-1).map((m) => m.content);
  const terms = tokenize([question, ...recent].join(' '));
  const scored = corpus.sentences
    .map((s) => ({ s, score: scoreSentence(s, terms, corpus) }))
    .filter((i) => i.score > 0.25)
    .sort((a, b) => b.score - a.score);
  const picked = spreadPick(scored, 3, 1).sort((a, b) => a.s.order - b.s.order);
  if (!picked.length) {
    return { answer: "I couldn't find anything in this document that addresses that question. Try rephrasing with words the text uses.", citations: [] };
  }
  const pages = [...new Set(picked.map((i) => i.s.page))];
  const answer =
    `Here is what the document says (pages ${pages.join(', ')}):\n` +
    picked.map((i) => `• ${trimWords(i.s.text, 42)}`).join('\n');
  return {
    answer,
    citations: picked.map((i) => ({ page: i.s.page, snippet: trimWords(i.s.text, 26) })),
  };
}

async function askProvider(doc, question, history) {
  const system =
    "You are Infinishelf's reading companion. Answer ONLY from the supplied document context and cite the page numbers you used. If the context does not answer the question, say so plainly. Reply with JSON only: {\"answer\": string (concise, plain text, may include short bullets), \"citations\": [{\"page\": number, \"snippet\": string (under 25 words from that page)}]}.";
  const convo = history
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant'))
    .slice(-4)
    .map((m) => `${m.role.toUpperCase()}: ${String(m.content).slice(0, 500)}`)
    .join('\n');
  const user = `Document: ${doc.title} by ${doc.author}\n\nCONTEXT:\n${relevantContext(doc, question)}\n\n${convo ? `Conversation so far:\n${convo}\n\n` : ''}QUESTION: ${question}`;
  const { data } = await callModel(system, user, { maxTokens: 700 });
  const answer = String(data.answer || '').trim();
  if (!answer) throw new Error('provider returned an empty answer');
  const citations = Array.isArray(data.citations)
    ? data.citations
        .filter((c) => Number.isFinite(Number(c.page)))
        .map((c) => ({ page: Number(c.page), snippet: String(c.snippet || '').slice(0, 180) }))
        .slice(0, 4)
    : [];
  return { answer, citations };
}

export async function ask(doc, question, history = []) {
  const out = await runAI(() => askLocal(doc, question, history), () => askProvider(doc, question, history));
  return {
    answer: out.answer,
    citations: out.citations || [],
    engine: out.engine,
    model: out.model,
    ...(out.fallbackReason ? { fallbackReason: out.fallbackReason } : {}),
  };
}

/* ------------------------------------------------------------------ */
/* Feature: explain / simplify / bullets / quiz on a selection          */
/* ------------------------------------------------------------------ */

const MODE_PROMPTS = {
  simplify: 'Rewrite the passage in plain language at roughly a 9th-grade reading level. Keep every fact, drop jargon, use short sentences.',
  explain: 'Explain the passage to a curious newcomer: define the key terms in context and add one concrete example that fits the passage.',
  bullets: 'Turn the passage into 3-5 crisp takeaways, one per line, each under 20 words.',
  quiz: 'Write 2 short-answer comprehension questions about the passage, then give the answers. Format: Q1... A1... Q2... A2...',
};

const MODE_PREFIX = {
  simplify: 'Plain-language version',
  explain: 'Explanation',
  bullets: 'Key takeaways',
  quiz: 'Quick check',
};

function explainLocal(text, mode) {
  const sentences = splitSentences(text);
  const fallback = sentences.length ? sentences : [String(text).trim()];
  const short = (s, n = 20) => trimWords(s.replace(/\([^)]*\)/g, '').replace(/\s+/g, ' ').trim(), n);
  let body = '';
  if (mode === 'bullets' || mode === 'quiz' || mode === 'simplify') {
    body = fallback.map((s) => `• ${short(s, mode === 'simplify' ? 18 : 22)}`).join('\n');
  } else {
    const corpus = buildCorpus({ pages: [text] });
    const terms = topKeywords(corpus, 4);
    const lines = terms.map((t) => {
      const hit = fallback.find((s) => s.toLowerCase().includes(t));
      return hit ? `• ${t} — ${short(hit, 24)}` : null;
    }).filter(Boolean);
    const lead = fallback.map((s) => `• ${short(s, 22)}`).join('\n');
    body = `${lead}${lines.length ? `\n\nTerms in this passage:\n${lines.join('\n')}` : ''}`;
  }
  return {
    output: `${MODE_PREFIX[mode] || 'Reading note'} (extractive):\n${body}`,
    mode,
  };
}

async function explainProvider(text, mode) {
  const system =
    "You are Infinishelf's reading companion. " +
    (MODE_PROMPTS[mode] || MODE_PROMPTS.explain) +
    ' Reply with JSON only: {"output": string (plain text, no markdown headings)}.';
  const { data } = await callModel(system, `Passage:\n"""${text.slice(0, 4000)}"""`, { maxTokens: 600 });
  const output = String(data.output || '').trim();
  if (!output) throw new Error('provider returned an empty explanation');
  return { output, mode };
}

export async function explain(text, mode = 'simplify') {
  const m = MODE_PROMPTS[mode] ? mode : 'simplify';
  const out = await runAI(() => explainLocal(text, m), () => explainProvider(text, m));
  return {
    output: out.output,
    mode: m,
    engine: out.engine,
    model: out.model,
    ...(out.fallbackReason ? { fallbackReason: out.fallbackReason } : {}),
  };
}

/* ------------------------------------------------------------------ */
/* Feature: flashcards                                                  */
/* ------------------------------------------------------------------ */

function flashcardsLocal(doc, count = 6) {
  const corpus = buildCorpus(doc);
  const ranked = corpus.sentences
    .filter((s) => s.text.length > 70 && s.text.length < 320 && s.terms.length >= 8)
    .map((s) => ({ s, score: scoreSentence(s, [], corpus) }))
    .sort((a, b) => b.score - a.score);

  const cards = [];
  for (const { s } of ranked) {
    if (cards.length >= count) break;
    // pick the most informative word in the sentence (highest idf, 5+ letters)
    const candidates = [...new Set(s.terms)].filter((t) => t.length >= 5 && !/\d/.test(t));
    if (!candidates.length) continue;
    candidates.sort((a, b) => corpus.idf(b) - corpus.idf(a));
    const answer = candidates[0];
    const rawWord = s.text
      .split(/\s+/)
      .find((w) => tokenize(w)[0] === answer);
    if (!rawWord) continue;
    const blanked = s.text.replace(rawWord, '_____');
    const question = `Fill in the blank (page ${s.page}): ${blanked}`;
    if (cards.some((c) => c.answer.toLowerCase() === rawWord.toLowerCase())) continue;
    cards.push({ question, answer: rawWord.replace(/[^A-Za-z'-]/g, ''), page: s.page, kind: 'cloze' });
  }

  if (cards.length < 3) {
    const defs = corpus.sentences
      .filter((s) => /\b(is|are|means|refers to|describes)\b/.test(s.text) && s.text.length > 60)
      .slice(0, count);
    for (const s of defs) {
      if (cards.some((c) => c.question === `What does page ${s.page} say about “${s.text.split(' ').slice(0, 3).join(' ')}”?`)) continue;
      cards.push({
        question: `Summarise this point from page ${s.page}: “${trimWords(s.text, 12)}…”`,
        answer: trimWords(s.text, 34),
        page: s.page,
        kind: 'recall',
      });
    }
  }
  return { cards };
}

async function flashcardsProvider(doc, count = 6) {
  const system = `You are Infinishelf's study coach. Create up to ${count} study cards that test understanding (not trivia), grounded strictly in the document. Reply with JSON only: {"cards": [{"question": string, "answer": string (under 28 words), "page": number, "kind": "concept"|"cloze"|"recall"}]}.`;
  const { data } = await callModel(system, `Document: ${doc.title}\n\n${buildContext(doc, 10000)}`, { maxTokens: 900 });
  const cards = Array.isArray(data.cards)
    ? data.cards
        .map((c) => ({
          question: String(c.question || '').trim(),
          answer: String(c.answer || '').trim(),
          page: Number.isFinite(Number(c.page)) ? Number(c.page) : 1,
          kind: String(c.kind || 'concept'),
        }))
        .filter((c) => c.question && c.answer)
        .slice(0, count)
    : [];
  if (cards.length < 2) throw new Error('provider returned too few cards');
  return { cards };
}

export async function flashcards(doc, count = 6) {
  const n = Math.max(3, Math.min(10, Number(count) || 6));
  const out = await runAI(() => flashcardsLocal(doc, n), () => flashcardsProvider(doc, n));
  return {
    cards: out.cards || [],
    engine: out.engine,
    model: out.model,
    ...(out.fallbackReason ? { fallbackReason: out.fallbackReason } : {}),
  };
}

/* ------------------------------------------------------------------ */
/* Feature: smart discovery (recommendations)                          */
/* ------------------------------------------------------------------ */

function discoverLocal(profileDocIds, readIds) {
  const docs = allDocuments().filter((d) => !readIds.includes(d.id));
  const signalDocs = allDocuments().filter((d) => profileDocIds.includes(d.id));
  const catWeights = new Map();
  const tagWeights = new Map();
  for (const d of signalDocs) {
    catWeights.set(d.category, (catWeights.get(d.category) || 0) + 3);
    for (const t of d.tags || []) tagWeights.set(t, (tagWeights.get(t) || 0) + 1);
  }
  const picks = docs
    .map((d) => {
      let score = (catWeights.get(d.category) || 0) + (d.premium ? -0.2 : 0.3);
      const sharedTags = (d.tags || []).filter((t) => tagWeights.has(t));
      score += sharedTags.length * 1.5;
      score += Math.min(2, (d.stats?.views || 0) / 50);
      let reason;
      if (sharedTags.length) reason = `Matches your interest in ${sharedTags.slice(0, 2).join(' and ')}.`;
      else if (catWeights.has(d.category)) reason = `You have been reading ${d.category} — this one goes deeper.`;
      else if (!signalDocs.length) reason = 'A good place to start: short, high-signal and free to read.';
      else reason = `A change of pace from your usual ${signalDocs[0]?.category || 'reading'} picks.`;
      return { doc: d, score, reason };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);
  return { picks };
}

async function discoverProvider(profileDocIds, readIds) {
  const docs = allDocuments().filter((d) => !readIds.includes(d.id));
  const signalDocs = allDocuments().filter((d) => profileDocIds.includes(d.id));
  const candidates = docs
    .map((d) => `- id: ${d.id} | ${d.title} (${d.category}) by ${d.author} | ${d.description}`)
    .join('\n');
  const profile = signalDocs.length
    ? signalDocs.map((d) => `- ${d.title} (${d.category})`).join('\n')
    : '(no reading history yet — pick broadly appealing starters)';
  const system =
    'You are Infinishelf\'s discovery editor. Choose the 3 best next reads for this reader from the candidates. Reply with JSON only: {"picks": [{"id": string, "reason": string (under 18 words, speaks to this reader)}]}.';
  const { data } = await callModel(
    system,
    `READER HISTORY:\n${profile}\n\nCANDIDATES:\n${candidates}`,
    { maxTokens: 500 }
  );
  const picks = [];
  if (Array.isArray(data.picks)) {
    for (const p of data.picks) {
      const doc = docs.find((d) => d.id === String(p.id));
      if (doc && !picks.some((x) => x.doc.id === doc.id)) {
        picks.push({ doc, score: 0, reason: String(p.reason || 'Recommended for you.').slice(0, 160) });
      }
    }
  }
  if (picks.length < 2) throw new Error('provider returned too few picks');
  return { picks: picks.slice(0, 3) };
}

export async function discover(profileDocIds, readIds) {
  const out = await runAI(() => discoverLocal(profileDocIds, readIds), () => discoverProvider(profileDocIds, readIds));
  return {
    picks: out.picks || [],
    engine: out.engine,
    model: out.model,
    ...(out.fallbackReason ? { fallbackReason: out.fallbackReason } : {}),
  };
}

/* ------------------------------------------------------------------ */
/* Feature: auto metadata for uploads                                  */
/* ------------------------------------------------------------------ */

export async function indexUpload(doc) {
  const out = await summarize(doc);
  const tags = out.tags.slice(0, 6);
  return { summary: out.summary, keyPoints: out.keyPoints, tags, engine: out.engine };
}

/** Tiny helper for tests/diagnostics. */
export { docText };
