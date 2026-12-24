/**
 * End-to-end API regression tests for Infinishelf.
 * Boots the real server on a random port with a throwaway DATA_DIR and drives the
 * same HTTP endpoints the web client uses. AI keys are cleared so the local
 * reading-companion engine is exercised deterministically.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import http from 'node:http';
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
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'infinishelf-test-'));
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
  const { jar } = await signIn('demo@infinishelf.ai', 'infinishelf123');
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
  const { jar } = await signIn('demo@infinishelf.ai', 'infinishelf123');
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
  const { jar } = await signIn('demo@infinishelf.ai', 'infinishelf123');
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
  const { jar } = await signIn('demo@infinishelf.ai', 'infinishelf123');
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
  const { jar } = await signIn('demo@infinishelf.ai', 'infinishelf123');
  const pdf = makePdf('Infinishelf extracts text from uploaded PDF files reliably.');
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

/** Send a raw binary body to the streamed upload endpoint (like the browser's XHR upload). */
async function callStream(jar, pathAndQuery, payload) {
  const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  const res = await fetch(BASE + pathAndQuery, {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream', ...(cookie ? { cookie } : {}) },
    body: payload,
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* non-JSON body */
  }
  return { status: res.status, json, text };
}

test('streamed upload stores text and PDF documents and enforces the 500 MB limit', async () => {
  const { jar } = await signIn('demo@infinishelf.ai', 'infinishelf123');
  const qs = (o) => new URLSearchParams(o).toString();

  const streamed = await callStream(
    jar,
    `/api/upload/stream?${qs({
      filename: 'stream-notes.md',
      mime: 'text/markdown',
      title: 'Streamed Field Notes',
      author: 'Tester',
      category: 'Education',
    })}`,
    '# Streamed Field Notes\n\nKelvin waves travel east along the equator with a period of about two months. Observers track them with anchored buoys.\n'
  );
  assert.equal(streamed.status, 201, streamed.text);
  const streamedId = streamed.json.doc.id;
  const stored = await call(jar, 'GET', `/api/docs/${streamedId}`);
  assert.equal(stored.status, 200);
  assert.equal(stored.json.userState.isOwner, true);
  assert.ok(stored.json.doc.pages.join(' ').includes('Kelvin waves'));

  const pdf = makePdf('Streamed PDF uploads are extracted just like JSON ones.');
  const streamedPdf = await callStream(jar, `/api/upload/stream?${qs({ filename: 'streamed.pdf', mime: 'application/pdf' })}`, pdf);
  assert.equal(streamedPdf.status, 201, streamedPdf.text);
  const pdfDoc = await call(jar, 'GET', `/api/docs/${streamedPdf.json.doc.id}`);
  assert.equal(pdfDoc.status, 200);
  assert.ok(pdfDoc.json.doc.pages.join(' ').includes('Streamed PDF uploads'));

  const anonymous = await callStream(newJar(), '/api/upload/stream?filename=x.txt', 'anonymous content should never be stored');
  assert.equal(anonymous.status, 401);

  // A declared Content-Length beyond 500 MB is rejected before the body is read.
  const tooBig = await new Promise((resolve, reject) => {
    const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const req = http.request(`${BASE}/api/upload/stream?filename=huge.pdf`, {
      method: 'POST',
      headers: {
        'content-length': String(501 * 1024 * 1024),
        'content-type': 'application/octet-stream',
        cookie,
      },
    });
    req.setTimeout(10000, () => {
      req.destroy();
      reject(new Error('server did not reject the oversized upload in time'));
    });
    req.on('response', (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => {
        req.destroy();
        resolve({ status: res.statusCode, body });
      });
    });
    req.on('error', (err) => {
      if (err.code === 'EPIPE' || err.code === 'ECONNRESET') return;
      reject(err);
    });
    req.end();
  });
  assert.equal(tooBig.status, 413, tooBig.body);
  assert.ok(tooBig.body.includes('500 MB'), tooBig.body);

  await call(jar, 'DELETE', `/api/docs/${streamedId}`);
  await call(jar, 'DELETE', `/api/docs/${streamedPdf.json.doc.id}`);
});

test('chunked uploads assemble files larger than one request and enforce session rules', async () => {
  const stamp = Date.now();
  const jar = newJar();
  const signup = await call(jar, 'POST', '/api/auth/signup', {
    name: 'Chunk Uploader',
    email: `chunk-${stamp}@example.com`,
    password: 'chunktest123',
  });
  assert.equal(signup.status, 201, signup.text);

  // Auth and size limits still apply before any bytes are sent.
  const anonInit = await call(newJar(), 'POST', '/api/upload/chunked/init', { filename: 'big.md', mime: 'text/markdown', size: 1000 });
  assert.equal(anonInit.status, 401);
  const tooBig = await call(jar, 'POST', '/api/upload/chunked/init', { filename: 'huge.pdf', mime: 'application/pdf', size: 501 * 1024 * 1024 });
  assert.equal(tooBig.status, 413, tooBig.text);
  assert.ok(tooBig.text.includes('500 MB'));

  // Payload spans more than one server chunk (8 MB + tail).
  const total = 8 * 1024 * 1024 + 50000;
  const header = Buffer.from('# Chunked Field Notes\n\n');
  const block = Buffer.from('The chunked uploader keeps every paragraph intact across requests. ');
  const payload = Buffer.concat([header, Buffer.alloc(total - header.length, block)]);
  assert.equal(payload.length, total);

  const init = await call(jar, 'POST', '/api/upload/chunked/init', {
    filename: 'chunked-notes.md',
    mime: 'text/markdown',
    size: total,
    title: 'Chunked Field Notes',
    author: 'Tester',
    category: 'Education',
  });
  assert.equal(init.status, 201, init.text);
  const { uploadId, chunkSize, totalChunks } = init.json;
  assert.ok(uploadId);
  assert.ok(chunkSize > 0 && chunkSize < total);
  assert.equal(totalChunks, Math.ceil(total / chunkSize));
  assert.ok(totalChunks >= 2);

  // Another account cannot push chunks into this session.
  const otherJar = newJar();
  const otherSignup = await call(otherJar, 'POST', '/api/auth/signup', {
    name: 'Other Uploader',
    email: `chunk-other-${stamp}@example.com`,
    password: 'chunktest123',
  });
  assert.equal(otherSignup.status, 201, otherSignup.text);
  const forbidden = await callStream(otherJar, `/api/upload/chunked/${uploadId}/chunks?index=0`, payload.slice(0, 100));
  assert.equal(forbidden.status, 403, forbidden.text);
  assert.equal(forbidden.json.code, 'upload_forbidden');

  const wrongOrder = await callStream(jar, `/api/upload/chunked/${uploadId}/chunks?index=1`, payload.slice(chunkSize, chunkSize + 10));
  assert.equal(wrongOrder.status, 409, wrongOrder.text);
  assert.equal(wrongOrder.json.code, 'chunk_order');

  const early = await call(jar, 'POST', `/api/upload/chunked/${uploadId}/complete`, {});
  assert.equal(early.status, 409, early.text);
  assert.equal(early.json.code, 'upload_incomplete');

  for (let index = 0; index < totalChunks; index += 1) {
    const start = index * chunkSize;
    const end = Math.min(total, start + chunkSize);
    const chunk = await callStream(jar, `/api/upload/chunked/${uploadId}/chunks?index=${index}`, payload.slice(start, end));
    assert.equal(chunk.status, 200, chunk.text);
    assert.equal(chunk.json.received, end);
    assert.equal(chunk.json.nextIndex, index + 1);
  }

  const complete = await call(jar, 'POST', `/api/upload/chunked/${uploadId}/complete`, {});
  assert.equal(complete.status, 201, complete.text);
  assert.ok(complete.json.doc.pageCount >= 1);
  const stored = await call(jar, 'GET', `/api/docs/${complete.json.doc.id}`);
  assert.equal(stored.status, 200);
  assert.equal(stored.json.userState.isOwner, true);
  assert.ok(stored.json.doc.pages.join(' ').includes('Chunked Field Notes'));

  // A completed session is consumed.
  const again = await call(jar, 'POST', `/api/upload/chunked/${uploadId}/complete`, {});
  assert.equal(again.status, 404, again.text);

  // Cancelling an in-progress session removes it.
  const cancelInit = await call(jar, 'POST', '/api/upload/chunked/init', { filename: 'cancel.md', mime: 'text/markdown', size: 1000 });
  assert.equal(cancelInit.status, 201, cancelInit.text);
  const cancel = await call(jar, 'DELETE', `/api/upload/chunked/${cancelInit.json.uploadId}`);
  assert.equal(cancel.status, 200, cancel.text);
  const afterCancel = await callStream(jar, `/api/upload/chunked/${cancelInit.json.uploadId}/chunks?index=0`, Buffer.alloc(1000, 0x61));
  assert.equal(afterCancel.status, 404, afterCancel.text);

  await call(jar, 'DELETE', `/api/docs/${complete.json.doc.id}`);
});

test('free plan previews Plus documents, enforces AI quota, then unlocks on upgrade', async () => {
  const { jar } = await signIn('free@infinishelf.ai', 'free1234');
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
  const bad = await call(jar, 'POST', '/api/auth/login', { email: 'demo@infinishelf.ai', password: 'wrong-password' });
  assert.equal(bad.status, 401);
});

/* ------------------------------------------------------------------ */
/* admin console                                                       */
/* ------------------------------------------------------------------ */

const ADMIN_TEST_EMAIL = (process.env.ADMIN_EMAIL || 'harshitgadhwal2025@gmail.com').toLowerCase();
const ADMIN_TEST_PASSWORD = process.env.ADMIN_PASSWORD || 'InfinishelfAdmin2026';

test('the owner account is seeded as admin and admin APIs lock out guests and regular users', async () => {
  // anonymous requests are rejected everywhere under /api/admin
  for (const [method, url, body] of [
    ['GET', '/api/admin/overview'],
    ['GET', '/api/admin/users'],
    ['GET', '/api/admin/docs'],
    ['PATCH', '/api/admin/users/usr_x', { plan: 'plus' }],
    ['POST', '/api/admin/users/usr_x/password', { password: 'longenough1' }],
    ['DELETE', '/api/admin/users/usr_x'],
    ['POST', '/api/admin/docs', { title: 'Blocked', pages: ['Blocked content that is long enough to store.'] }],
    ['PATCH', '/api/admin/docs/doc_x', { title: 'Blocked' }],
    ['DELETE', '/api/admin/docs/doc_x'],
  ]) {
    const res = await call(newJar(), method, url, body);
    assert.equal(res.status, 401, `${method} ${url} should require sign-in`);
  }

  // a regular account is locked out
  const demo = await signIn('demo@infinishelf.ai', 'infinishelf123');
  assert.equal(demo.user.role, 'user');
  const denied = await call(demo.jar, 'GET', '/api/admin/overview');
  assert.equal(denied.status, 403);
  assert.equal(denied.json.code, 'admin_required');
  assert.equal((await call(demo.jar, 'GET', '/api/admin/users')).status, 403);
  assert.equal((await call(demo.jar, 'GET', '/api/admin/docs')).status, 403);
  assert.equal((await call(demo.jar, 'PATCH', `/api/admin/users/${demo.user.id}`, { plan: 'free' })).status, 403);
  assert.equal((await call(demo.jar, 'DELETE', '/api/admin/docs/doc_quiet_engine')).status, 403);

  // the owner account exists, is admin + Plus, and can sign in
  const admin = await signIn(ADMIN_TEST_EMAIL, ADMIN_TEST_PASSWORD);
  assert.equal(admin.user.email, ADMIN_TEST_EMAIL);
  assert.equal(admin.user.role, 'admin');
  assert.equal(admin.user.plan, 'plus');
  const me = await call(admin.jar, 'GET', '/api/auth/me');
  assert.equal(me.json.user.role, 'admin');

  const overview = await call(admin.jar, 'GET', '/api/admin/overview');
  assert.equal(overview.status, 200);
  assert.ok(overview.json.stats.users >= 3);
  assert.ok(overview.json.stats.admins >= 1);
  assert.ok(overview.json.stats.documents >= 6);
  assert.ok(overview.json.stats.totalPages >= 6);
  assert.ok(overview.json.limits.freeAiDaily >= 1);
  assert.ok(Array.isArray(overview.json.recentUsers) && overview.json.recentUsers.length >= 1);
  assert.ok(Array.isArray(overview.json.topDocs) && overview.json.topDocs.length >= 1);
  assert.ok(overview.json.ai && typeof overview.json.ai.engine === 'string');

  const users = await call(admin.jar, 'GET', '/api/admin/users');
  assert.equal(users.status, 200);
  const demoRow = users.json.users.find((u) => u.email === 'demo@infinishelf.ai');
  assert.ok(demoRow && typeof demoRow.uploads === 'number' && typeof demoRow.aiUsedToday === 'number');

  const adminDocs = await call(admin.jar, 'GET', '/api/admin/docs');
  assert.equal(adminDocs.status, 200);
  assert.ok(adminDocs.json.documents.every((d) => Array.isArray(d.pages)));
  assert.ok(adminDocs.json.categories.includes('Business'));
});

test('admin manages user plans, roles, passwords, AI usage and deletion', async () => {
  const admin = await signIn(ADMIN_TEST_EMAIL, ADMIN_TEST_PASSWORD);
  const email = `managed-${Date.now()}@example.com`;
  const regJar = newJar();
  const reg = await call(regJar, 'POST', '/api/auth/signup', { name: 'Managed User', email, password: 'userpass123' });
  assert.equal(reg.status, 201, reg.text);
  const userId = reg.json.user.id;
  assert.equal(reg.json.user.role, 'user');
  assert.equal(reg.json.user.plan, 'free');

  // plan changes apply immediately to the user's own session
  const toPlus = await call(admin.jar, 'PATCH', `/api/admin/users/${userId}`, { plan: 'plus' });
  assert.equal(toPlus.status, 200);
  assert.equal(toPlus.json.user.plan, 'plus');
  assert.ok(toPlus.json.user.planSince);
  assert.equal((await call(regJar, 'GET', '/api/auth/me')).json.user.plan, 'plus');
  const backFree = await call(admin.jar, 'PATCH', `/api/admin/users/${userId}`, { plan: 'free' });
  assert.equal(backFree.status, 200);
  assert.equal(backFree.json.user.plan, 'free');
  assert.equal(backFree.json.user.planSince, null);

  // role promote grants admin access; demote revokes it
  const promote = await call(admin.jar, 'PATCH', `/api/admin/users/${userId}`, { role: 'admin' });
  assert.equal(promote.status, 200);
  assert.equal(promote.json.user.role, 'admin');
  assert.equal((await call(regJar, 'GET', '/api/admin/overview')).status, 200);
  const demote = await call(admin.jar, 'PATCH', `/api/admin/users/${userId}`, { role: 'user' });
  assert.equal(demote.status, 200);
  assert.equal(demote.json.user.role, 'user');
  assert.equal((await call(regJar, 'GET', '/api/admin/overview')).status, 403);

  // guards: admin can't remove or delete themselves; bad values rejected
  assert.equal((await call(admin.jar, 'PATCH', `/api/admin/users/${admin.user.id}`, { role: 'user' })).status, 400);
  assert.equal((await call(admin.jar, 'DELETE', `/api/admin/users/${admin.user.id}`)).status, 400);
  assert.equal((await call(admin.jar, 'PATCH', `/api/admin/users/${userId}`, { plan: 'gold' })).status, 400);
  assert.equal((await call(admin.jar, 'PATCH', `/api/admin/users/${userId}`, { role: 'owner' })).status, 400);
  assert.equal((await call(admin.jar, 'POST', `/api/admin/users/${userId}/password`, { password: 'short' })).status, 400);
  assert.equal((await call(admin.jar, 'PATCH', '/api/admin/users/usr_missing', { plan: 'plus' })).status, 404);

  // password reset sets the new password and signs the user out of old sessions
  const newPassword = 'brandnewpass99';
  const reset = await call(admin.jar, 'POST', `/api/admin/users/${userId}/password`, { password: newPassword });
  assert.equal(reset.status, 200);
  assert.equal((await call(regJar, 'GET', '/api/auth/me')).json.user, null);
  assert.equal((await call(newJar(), 'POST', '/api/auth/login', { email, password: 'userpass123' })).status, 401);
  const freshJar = newJar();
  const newLogin = await call(freshJar, 'POST', '/api/auth/login', { email, password: newPassword });
  assert.equal(newLogin.status, 200, newLogin.text);

  // AI usage reset zeroes today's counter
  const resetAi = await call(admin.jar, 'PATCH', `/api/admin/users/${userId}`, { resetAiUsage: true });
  assert.equal(resetAi.status, 200);
  assert.equal(resetAi.json.user.aiUsedToday, 0);

  // delete removes the account, its session and its logins
  const removed = await call(admin.jar, 'DELETE', `/api/admin/users/${userId}`);
  assert.equal(removed.status, 200);
  assert.equal((await call(freshJar, 'GET', '/api/auth/me')).json.user, null);
  assert.equal((await call(newJar(), 'POST', '/api/auth/login', { email, password: newPassword })).status, 401);
  const list = await call(admin.jar, 'GET', '/api/admin/users');
  assert.ok(!list.json.users.some((u) => u.id === userId));
  assert.equal((await call(admin.jar, 'DELETE', `/api/admin/users/${userId}`)).status, 404);
});

test('admin creates, edits and deletes documents that appear in the public catalog', async () => {
  const admin = await signIn(ADMIN_TEST_EMAIL, ADMIN_TEST_PASSWORD);
  const reader = await signIn('demo@infinishelf.ai', 'infinishelf123');
  const guest = newJar();

  // validation and authz on writes
  assert.equal((await call(admin.jar, 'POST', '/api/admin/docs', { title: 'Empty', pages: [] })).status, 400);
  assert.equal((await call(admin.jar, 'POST', '/api/admin/docs', { title: 'x', pages: ['too short'] })).status, 400);
  assert.equal((await call(reader.jar, 'POST', '/api/admin/docs', { title: 'Nope', pages: ['Content that is long enough to pass validation.'] })).status, 403);

  const title = `Admin Field Guide ${Date.now()}`;
  const created = await call(admin.jar, 'POST', '/api/admin/docs', {
    title,
    author: 'Harshit Gadhwal',
    category: 'Business',
    description: 'A guide written from the admin console.',
    tags: 'ops, guide',
    premium: false,
    pages: [
      'First page body with enough words to index properly for readers of the library.',
      'Second page body for the same admin-authored document about operations.',
    ],
  });
  assert.equal(created.status, 201, created.text);
  const docId = created.json.doc.id;
  assert.equal(created.json.doc.pages.length, 2);
  assert.equal(created.json.doc.sourceKind, 'admin');
  assert.equal(created.json.doc.author, 'Harshit Gadhwal');

  // visible in the public catalog and readable
  const catalog = await call(guest, 'GET', `/api/catalog?q=${encodeURIComponent(title)}`);
  assert.equal(catalog.status, 200);
  assert.ok(catalog.json.documents.some((d) => d.id === docId), 'new document should be searchable in the catalog');
  const detail = await call(reader.jar, 'GET', `/api/docs/${docId}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.json.doc.title, title);
  assert.equal(detail.json.doc.pages.length, 2);

  // edit title, premium flag, category and page content
  const edited = await call(admin.jar, 'PATCH', `/api/admin/docs/${docId}`, {
    title: `${title} Revised`,
    premium: true,
    category: 'Education',
    pages: ['Single replacement page with plenty of fresh text for indexing and reading.'],
  });
  assert.equal(edited.status, 200, edited.text);
  assert.equal(edited.json.doc.title, `${title} Revised`);
  assert.equal(edited.json.doc.premium, true);
  assert.equal(edited.json.doc.category, 'Education');
  assert.equal(edited.json.doc.pages.length, 1);
  const afterEdit = await call(reader.jar, 'GET', `/api/docs/${docId}`);
  assert.equal(afterEdit.json.doc.premium, true);
  assert.equal(afterEdit.json.doc.pages.length, 1);
  assert.equal((await call(admin.jar, 'PATCH', `/api/admin/docs/${docId}`, { pages: [] })).status, 400);
  assert.equal((await call(admin.jar, 'PATCH', '/api/admin/docs/doc_missing', { title: 'Nope' })).status, 404);

  // delete removes it everywhere
  const removed = await call(admin.jar, 'DELETE', `/api/admin/docs/${docId}`);
  assert.equal(removed.status, 200);
  assert.equal((await call(reader.jar, 'GET', `/api/docs/${docId}`)).status, 404);
  assert.equal((await call(admin.jar, 'DELETE', `/api/admin/docs/${docId}`)).status, 404);
  const catalogAfter = await call(guest, 'GET', `/api/catalog?q=${encodeURIComponent(title)}`);
  assert.ok(!catalogAfter.json.documents.some((d) => d.id === docId));
});
