/**
 * End-to-end API regression tests for Everread.
 * Boots the real server on a random port with a throwaway DATA_DIR and drives the
 * same HTTP endpoints the web client uses. AI keys are cleared so the local
 * reading-companion engine is exercised deterministically.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3600 + Math.floor(Math.random() * 400);
const BASE = `http://127.0.0.1:${PORT}`;

let child;
let dataDir;

const newJar = () => new Map();

async function call(jar, method, url, body) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  if (cookie) headers.cookie = cookie;
  const res = await fetch(BASE + url, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const setCookie = res.headers.get('set-cookie');
  if (setCookie) {
    const pair = setCookie.split(';')[0];
    const eq = pair.indexOf('=');
    jar.set(pair.slice(0, eq), pair.slice(eq + 1));
  }
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* non-JSON body */
  }
  return { status: res.status, json, text };
}

async function signIn(email, password) {
  const jar = newJar();
  const res = await call(jar, 'POST', '/api/auth/login', { email, password });
  assert.equal(res.status, 200, `login failed for ${email}: ${res.text}`);
  return { jar, user: res.json.user };
}

/** Minimal, valid single-page PDF so the pdf.js extraction path is really tested. */
function makePdf(text) {
  const content = `BT /F1 14 Tf 72 720 Td (${text.replace(/[()\\]/g, '\\$&')}) Tj ET`;
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets = [0];
  objs.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xrefPos = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objs.length; i++) {
    out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'everread-test-'));
  const env = { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, NODE_ENV: 'test' };
  for (const k of ['AI_API_KEY', 'OPENAI_API_KEY', 'GROQ_API_KEY', 'OPENROUTER_API_KEY']) delete env[k];
  child = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`server did not start:\n${log}`);
});

after(() => {
  if (child) child.kill();
  if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true });
});

/* ------------------------------------------------------------------ */

test('catalog serves paginated documents, categories and ranked search', async () => {
  const jar = newJar();
  const all = await call(jar, 'GET', '/api/catalog');
  assert.equal(all.status, 200);
  assert.ok(all.json.total >= 7);
  assert.ok(all.json.documents.length >= 7);
  assert.ok(all.json.categories.length >= 5);
  for (const d of all.json.documents) {
    assert.ok(d.title && d.author && d.pageCount >= 1);
    assert.ok(!('pages' in d), 'catalog must not ship full page text');
  }

  const search = await call(jar, 'GET', '/api/catalog?q=attention');
  assert.equal(search.status, 200);
  assert.equal(search.json.documents[0].id, 'doc_attention_design');

  const category = await call(jar, 'GET', '/api/catalog?category=Business');
  assert.ok(category.json.documents.length >= 1);
  assert.ok(category.json.documents.every((d) => d.category === 'Business'));

  const none = await call(jar, 'GET', '/api/catalog?q=zzqqxx');
  assert.equal(none.json.documents.length, 0);
});

test('reader keeps progress, highlights and bookmarks across requests', async () => {
  const { jar } = await signIn('demo@everread.ai', 'everread123');
  const first = await call(jar, 'GET', '/api/docs/doc_quiet_engine');
  assert.equal(first.status, 200);
  assert.equal(first.json.doc.locked, false);
  assert.equal(first.json.doc.pages.length, first.json.doc.totalPages);
  assert.equal(first.json.canUseAI, true);

  const passage = first.json.doc.pages[0].slice(0, 60).trim();
  const progress = await call(jar, 'POST', '/api/docs/doc_quiet_engine/progress', { page: 2 });
  assert.ok(progress.status < 300);
  const hl = await call(jar, 'POST', '/api/docs/doc_quiet_engine/highlights', { text: passage, page: 1, color: 'yellow' });
  assert.equal(hl.status, 201);
  assert.ok(hl.json.highlight.id);
  const bm = await call(jar, 'POST', '/api/docs/doc_quiet_engine/bookmarks', { page: 2 });
  assert.equal(bm.status, 200);
  assert.ok(bm.json.pages.includes(2));

  const second = await call(jar, 'GET', '/api/docs/doc_quiet_engine');
  assert.equal(second.json.userState.progress.page, 2);
  assert.ok(second.json.userState.highlights.some((h) => h.text === passage));
  assert.ok(second.json.userState.bookmarks.includes(2));

  const removed = await call(jar, 'DELETE', `/api/highlights/${hl.json.highlight.id}`);
  assert.ok(removed.status < 300);
  const third = await call(jar, 'GET', '/api/docs/doc_quiet_engine');
  assert.ok(!third.json.userState.highlights.some((h) => h.id === hl.json.highlight.id));
});

test('AI companion: summary, cited Q&A, selection tools and study cards', async () => {
  const { jar } = await signIn('demo@everread.ai', 'everread123');
  const doc = await call(jar, 'GET', '/api/docs/doc_quiet_engine');
  const passage = doc.json.doc.pages[0].slice(0, 240);

  const summary = await call(jar, 'POST', '/api/docs/doc_quiet_engine/summary');
  assert.equal(summary.status, 200);
  assert.equal(summary.json.engine, 'local');
  assert.ok(summary.json.summary.length > 40);
  assert.ok(summary.json.keyPoints.length >= 2);

  const ask = await call(jar, 'POST', '/api/docs/doc_quiet_engine/ask', { question: 'What is compounding and why does it matter?' });
  assert.equal(ask.status, 200);
  assert.ok(ask.json.answer.length > 20);
  assert.ok(ask.json.citations.length >= 1, 'answers must cite pages');
  assert.ok(ask.json.citations[0].page >= 1);
  assert.ok(ask.json.citations[0].snippet.length > 10);

  const explain = await call(jar, 'POST', '/api/docs/doc_quiet_engine/explain', { text: passage, mode: 'simplify' });
  assert.equal(explain.status, 200);
  assert.ok(explain.json.output.length > 15);

  const quiz = await call(jar, 'POST', '/api/docs/doc_quiet_engine/explain', { text: passage, mode: 'quiz' });
  assert.equal(quiz.status, 200);
  assert.ok(quiz.json.output.length > 10);

  const cards = await call(jar, 'POST', '/api/docs/doc_quiet_engine/flashcards', { count: 4 });
  assert.equal(cards.status, 200);
  assert.ok(cards.json.cards.length >= 3);
  for (const c of cards.json.cards) assert.ok(c.question && c.answer);
});

test('discover returns personalised picks with reasons', async () => {
  const { jar } = await signIn('demo@everread.ai', 'everread123');
  const res = await call(jar, 'GET', '/api/discover');
  assert.equal(res.status, 200);
  assert.equal(res.json.engine, 'local');
  assert.ok(res.json.picks.length >= 3);
  for (const p of res.json.picks) {
    assert.ok(p.doc && p.doc.id);
    assert.ok(typeof p.reason === 'string' && p.reason.length > 5);
  }
});

test('uploading a text document indexes it and enables grounded AI', async () => {
  const { jar } = await signIn('demo@everread.ai', 'everread123');
  const text = [
    '# Field Notes on Tide Pools',
    'Tide pools are small windows into the ocean. Twice a day the sea retreats and leaves behind pools of seawater among the rocks.',
    'Anemones open their tentacles while the water is calm. Crabs move slowly and hide beneath the kelp whenever a shadow passes overhead.',
    'A careful observer can count a dozen species in a single pool without disturbing anything. Take notes, sketch shapes, and return at a different hour to see how the cast changes.',
  ].join('\n\n');
  const up = await call(jar, 'POST', '/api/upload', {
    filename: 'tide-pools.md',
    text,
    title: 'Field Notes on Tide Pools',
    author: 'Tester',
    category: 'Other',
  });
  assert.equal(up.status, 201, up.text);
  const id = up.json.doc.id;
  assert.ok(id.startsWith('up_'), `expected an uploaded-doc id, got ${id}`);
  assert.ok(up.json.doc.pageCount >= 1);

  const doc = await call(jar, 'GET', `/api/docs/${id}`);
  assert.equal(doc.status, 200);
  assert.equal(doc.json.userState.isOwner, true);
  assert.ok(doc.json.doc.pages.join(' ').includes('Tide pools'));

  const ask = await call(jar, 'POST', `/api/docs/${id}/ask`, { question: 'What do crabs do when a shadow passes?' });
  assert.equal(ask.status, 200);
  assert.ok(ask.json.citations.length >= 1);

  const removed = await call(jar, 'DELETE', `/api/docs/${id}`);
  assert.equal(removed.status, 200);
  const gone = await call(jar, 'GET', `/api/docs/${id}`);
  assert.equal(gone.status, 404);
});

test('uploading a PDF extracts its text', async () => {
  const { jar } = await signIn('demo@everread.ai', 'everread123');
  const pdf = makePdf('Everread extracts text from uploaded PDF files reliably.');
  const up = await call(jar, 'POST', '/api/upload', {
    filename: 'extraction-check.pdf',
    mime: 'application/pdf',
    dataBase64: pdf.toString('base64'),
  });
  assert.equal(up.status, 201, up.text);
  const doc = await call(jar, 'GET', `/api/docs/${up.json.doc.id}`);
  assert.equal(doc.status, 200);
  assert.ok(doc.json.doc.pages.join(' ').includes('extracts text from uploaded PDF files'));
  await call(jar, 'DELETE', `/api/docs/${up.json.doc.id}`);
});

test('free plan previews Plus documents, enforces AI quota, then unlocks on upgrade', async () => {
  const { jar } = await signIn('free@everread.ai', 'free1234');
  const locked = await call(jar, 'GET', '/api/docs/doc_sleep_architect');
  assert.equal(locked.status, 200);
  assert.equal(locked.json.doc.locked, true);
  assert.ok(locked.json.doc.pages.length < locked.json.doc.totalPages, 'premium text must be withheld');
  assert.equal(locked.json.canUseAI, false);

  const blockedSummary = await call(jar, 'POST', '/api/docs/doc_sleep_architect/summary');
  assert.equal(blockedSummary.status, 402);
  assert.equal(blockedSummary.json.code, 'premium_locked');

  // Fresh account so the daily counter starts at zero.
  const fresh = newJar();
  const signup = await call(fresh, 'POST', '/api/auth/signup', {
    name: 'Quota Tester',
    email: `quota-${Date.now()}@example.com`,
    password: 'testing123',
  });
  assert.equal(signup.status, 201);
  const me = await call(fresh, 'GET', '/api/auth/me');
  assert.equal(me.json.limits.freeAiDaily, 5);

  const freeDoc = await call(fresh, 'GET', '/api/docs/doc_microscope');
  const passage = freeDoc.json.doc.pages[0].slice(0, 200);
  let last = null;
  for (let i = 0; i < 6; i += 1) {
    last = await call(fresh, 'POST', '/api/docs/doc_microscope/explain', { text: passage, mode: 'simplify' });
    if (i < 5) assert.equal(last.status, 200, `call ${i + 1} should be within quota`);
  }
  assert.equal(last.status, 402);
  assert.equal(last.json.code, 'ai_quota');

  const upgrade = await call(fresh, 'POST', '/api/subscription', { plan: 'plus' });
  assert.equal(upgrade.status, 200);
  assert.equal(upgrade.json.user.plan, 'plus');

  const unlocked = await call(fresh, 'GET', '/api/docs/doc_sleep_architect');
  assert.equal(unlocked.json.doc.locked, false);
  assert.equal(unlocked.json.doc.pages.length, unlocked.json.doc.totalPages);
  assert.equal(unlocked.json.canUseAI, true);
  const nowSummary = await call(fresh, 'POST', '/api/docs/doc_sleep_architect/summary');
  assert.equal(nowSummary.status, 200);
  assert.ok(nowSummary.json.summary.length > 40);
});

test('free uploads are capped and removing an upload frees the slot', async () => {
  const jar = newJar();
  const signup = await call(jar, 'POST', '/api/auth/signup', {
    name: 'Upload Tester',
    email: `uploads-${Date.now()}@example.com`,
    password: 'testing123',
  });
  assert.equal(signup.status, 201);

  const body = (n) => ({
    filename: `note-${n}.txt`,
    text: `Uploaded note number ${n}. This paragraph exists so extraction has real content to index and summarize for the reader.`,
    title: `Uploaded note ${n}`,
  });
  const ids = [];
  for (let i = 1; i <= 3; i += 1) {
    const res = await call(jar, 'POST', '/api/upload', body(i));
    assert.equal(res.status, 201, res.text);
    ids.push(res.json.doc.id);
  }
  const over = await call(jar, 'POST', '/api/upload', body(4));
  assert.equal(over.status, 402);
  assert.equal(over.json.code, 'upload_limit');

  const removed = await call(jar, 'DELETE', `/api/docs/${ids[0]}`);
  assert.equal(removed.status, 200);
  const again = await call(jar, 'POST', '/api/upload', body(4));
  assert.equal(again.status, 201, again.text);
});

test('guests are asked to sign in and bad credentials are rejected', async () => {
  const jar = newJar();
  const ask = await call(jar, 'POST', '/api/docs/doc_quiet_engine/ask', { question: 'Why does compounding matter?' });
  assert.equal(ask.status, 401);
  assert.equal(ask.json.code, 'auth_required');
  const save = await call(jar, 'POST', '/api/docs/doc_quiet_engine/save');
  assert.equal(save.status, 401);
  const bad = await call(jar, 'POST', '/api/auth/login', { email: 'demo@everread.ai', password: 'wrong-password' });
  assert.equal(bad.status, 401);
});
