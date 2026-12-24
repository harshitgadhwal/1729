import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  load,
  save,
  newId,
  findDocument,
  allDocuments,
  publicDoc,
  searchDocuments,
  categories,
  userSaves,
  userProgress,
  userHighlights,
  userBookmarks,
  aiUsageToday,
  bumpAiUsage,
  hashPassword,
  verifyPassword,
} from './db.js';
import * as ai from './ai.js';
import { extractDocument } from './extract.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');

const MB = 1024 * 1024;
const MAX_UPLOAD_MB = 500;
// Extraction caps a document at 320k characters / 40 pages, so a bounded head of a huge text file is plenty.
const UPLOAD_TEXT_READ_BYTES = 2 * MB;
// Large files are sent in many small requests so proxy body limits (about 100 MB) never apply.
const CHUNK_SIZE_BYTES = 8 * MB;
const CHUNK_SESSION_TTL_MS = 60 * 60 * 1000;
const chunkUploads = new Map();

export const LIMITS = {
  previewPages: 1,
  freeAiDaily: Number(process.env.FREE_AI_DAILY || 5),
  freeUploads: Number(process.env.FREE_UPLOADS || 3),
  plusUploads: 50,
  maxUploadBytes: MAX_UPLOAD_MB * MB,
};

const COVERS = [
  { from: '#1e3a8a', to: '#0ea5e9' },
  { from: '#7c3aed', to: '#ec4899' },
  { from: '#065f46', to: '#84cc16' },
  { from: '#9a3412', to: '#f59e0b' },
  { from: '#0f172a', to: '#475569' },
  { from: '#0e7490', to: '#22d3ee' },
  { from: '#4c1d95', to: '#8b5cf6' },
];

const CATEGORIES = ['Business', 'Technology', 'Wellness', 'Science', 'Lifestyle', 'Fiction', 'Education', 'Other'];

/* ------------------------------ helpers ------------------------------ */

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function publicUser(u) {
  return u
    ? { id: u.id, email: u.email, name: u.name, role: u.role || 'user', plan: u.plan, planSince: u.planSince, createdAt: u.createdAt }
    : null;
}

function setSessionCookie(req, res, token) {
  const secure = (req.headers['x-forwarded-proto'] || req.protocol) === 'https';
  res.setHeader(
    'Set-Cookie',
    `ev_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${60 * 60 * 24 * 30}${secure ? '; Secure' : ''}`
  );
}

function clearSessionCookie(req, res) {
  res.setHeader('Set-Cookie', 'ev_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
}

function currentUser(req) {
  const token = parseCookies(req.headers.cookie).ev_session;
  if (!token) return null;
  const store = load();
  const session = store.sessions.find((s) => s.token === token);
  if (!session) return null;
  if (Date.now() - new Date(session.createdAt).getTime() > 30 * 86400000) return null;
  return store.users.find((u) => u.id === session.userId) || null;
}

function requireUser(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Please sign in to continue.', code: 'auth_required' });
  next();
}

function isAdmin(user) {
  return !!user && (user.role || 'user') === 'admin';
}

function requireAdmin(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Please sign in to continue.', code: 'auth_required' });
  if (!isAdmin(req.user)) return res.status(403).json({ error: 'Administrator access is required.', code: 'admin_required' });
  next();
}

/** Split admin-authored content into pages: an array of pages or text separated by a lone `---` line. */
function pagesFromInput(input) {
  let raw;
  if (Array.isArray(input?.pages)) raw = input.pages;
  else if (typeof input?.text === 'string') raw = input.text.split(/\n\s*---\s*\n/);
  else return null;
  return raw.map((p) => String(p ?? '').trim()).filter((p) => p.length > 0);
}

function coverFor(title) {
  return COVERS[Math.abs([...String(title)].reduce((a, c) => a + c.charCodeAt(0), 0)) % COVERS.length];
}

function adminUserView(u, store) {
  return {
    ...publicUser(u),
    role: u.role || 'user',
    uploads: store.documents.filter((d) => d.uploadedBy === u.id).length,
    saved: store.saves.filter((s) => s.userId === u.id).length,
    highlights: store.highlights.filter((h) => h.userId === u.id).length,
    progress: store.progress.filter((p) => p.userId === u.id).length,
    aiUsedToday: aiUsageToday(u.id),
  };
}

function adminDocView(doc, store) {
  const owner = doc.uploadedBy ? store.users.find((u) => u.id === doc.uploadedBy) : null;
  return {
    ...publicDoc(doc),
    uploadedByEmail: owner ? owner.email : null,
    sourceKind: doc.sourceKind || null,
    summaryEngine: doc.summary?.engine || null,
    pages: doc.pages || [],
  };
}

/** Remove a document and every per-user record that points at it. */
function deleteDocCascade(store, docIds) {
  const ids = new Set(Array.isArray(docIds) ? docIds : [docIds]);
  store.documents = store.documents.filter((d) => !ids.has(d.id));
  store.saves = store.saves.filter((s) => !ids.has(s.docId));
  store.progress = store.progress.filter((p) => !ids.has(p.docId));
  store.highlights = store.highlights.filter((h) => !ids.has(h.docId));
  store.bookmarks = store.bookmarks.filter((b) => !ids.has(b.docId));
}

function aiGuard(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'Sign in to use AI reading tools.', code: 'auth_required' });
  }
  if (req.user.plan !== 'plus') {
    const used = aiUsageToday(req.user.id);
    if (used >= LIMITS.freeAiDaily) {
      return res.status(402).json({
        error: `Free plan includes ${LIMITS.freeAiDaily} AI actions per day. Upgrade to Plus for unlimited AI.`,
        code: 'ai_quota',
        used,
        limit: LIMITS.freeAiDaily,
      });
    }
  }
  next();
}

function recordAiUse(req) {
  bumpAiUsage(req.user.id, ai.activeEngine());
}

/** Is this user allowed to read the whole document? */
function canReadFull(doc, user) {
  if (!doc.premium) return true;
  return !!user && user.plan === 'plus';
}

function docView(doc, user) {
  const full = canReadFull(doc, user);
  const pages = doc.pages || [];
  const visible = full ? pages : pages.slice(0, LIMITS.previewPages);
  return {
    ...publicDoc(doc),
    pages: visible,
    totalPages: pages.length,
    locked: !full,
    previewPages: LIMITS.previewPages,
    summary: doc.summary || null,
  };
}

function findCategory(value) {
  const v = String(value || '').trim();
  return CATEGORIES.find((c) => c.toLowerCase() === v.toLowerCase()) || 'Other';
}

function uploadCount(userId) {
  return allDocuments().filter((d) => d.uploadedBy === userId).length;
}

function uploadCap(user) {
  return user.plan === 'plus' ? LIMITS.plusUploads : LIMITS.freeUploads;
}

function uploadCapError(res, cap) {
  return res.status(402).json({
    error: `Your plan allows ${cap} uploads. Remove one or upgrade for more.`,
    code: 'upload_limit',
  });
}

/** Stream a raw request body into a temp file, enforcing the byte cap while it arrives. */
function receiveUploadToFile(req, filePath, maxBytes, { append = false } = {}) {
  return new Promise((resolve, reject) => {
    const out = fs.createWriteStream(filePath, append ? { flags: 'a' } : undefined);
    let size = 0;
    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      out.destroy();
      reject(err);
    };
    req.on('data', (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > maxBytes) {
        const err = new Error('Upload exceeds the size limit.');
        err.code = 'UPLOAD_TOO_LARGE';
        req.pause();
        fail(err);
        return;
      }
      if (!out.write(chunk)) {
        req.pause();
        out.once('drain', () => {
          if (!settled) req.resume();
        });
      }
    });
    req.on('end', () => {
      if (settled) return;
      out.end(() => {
        if (settled) return;
        settled = true;
        resolve(size);
      });
    });
    req.on('error', fail);
    req.on('aborted', () => fail(new Error('Upload aborted.')));
    out.on('error', fail);
  });
}

/** Drop a chunked-upload session and delete any partial temp file. */
function discardChunkSession(session) {
  if (!session) return;
  chunkUploads.delete(session.id);
  fs.promises.unlink(session.tmpPath).catch(() => {});
}

/** Remove stale in-progress chunk sessions (dropped connections, abandoned uploads). */
function sweepChunkUploads() {
  const cutoff = Date.now() - CHUNK_SESSION_TTL_MS;
  for (const session of chunkUploads.values()) {
    if (!session.busy && session.createdAt < cutoff) discardChunkSession(session);
  }
}

/** Extract a completed temp file and store it as a document — shared by upload routes. */
async function deliverExtractedUpload(req, res, tmpPath, { size, filename, mime, title, author, category }) {
  let buffer;
  const isPdf = mime === 'application/pdf' || /\.pdf$/i.test(filename);
  if (isPdf) {
    buffer = await fs.promises.readFile(tmpPath);
  } else {
    const length = Math.min(size, UPLOAD_TEXT_READ_BYTES);
    buffer = Buffer.alloc(length);
    const handle = await fs.promises.open(tmpPath, 'r');
    try {
      await handle.read(buffer, 0, length, 0);
    } finally {
      await handle.close();
    }
  }
  let extracted;
  try {
    extracted = await extractDocument(buffer, filename, mime);
  } catch (err) {
    return res.status(400).json({ error: err.message || 'Could not extract text from this file.' });
  }
  await finishUpload(req, res, extracted, { filename, title, author, category });
}

/** Store an extracted upload, index it with AI and respond — shared by both upload routes. */
async function finishUpload(req, res, extracted, meta) {
  const user = req.user;
  const filename = String(meta.filename || 'document.txt').slice(0, 140);
  const title = String(meta.title || filename.replace(/\.[a-z0-9]+$/i, '').replace(/[_-]+/g, ' ')).trim().slice(0, 120) || 'Untitled document';
  const author = String(meta.author || user.name).trim().slice(0, 80) || 'Unknown author';
  const category = findCategory(meta.category);
  const cover = COVERS[Math.abs([...title].reduce((a, c) => a + c.charCodeAt(0), 0)) % COVERS.length];
  const hash = crypto.createHash('sha1').update(title + filename).digest('hex').slice(0, 10);

  const doc = {
    id: `up_${hash}`,
    title,
    author,
    category,
    description: extracted.pages[0].replace(/\s+/g, ' ').slice(0, 220),
    tags: [],
    cover,
    premium: false,
    pages: extracted.pages,
    createdAt: new Date().toISOString(),
    uploadedBy: user.id,
    stats: { views: 0, reads: 0, likes: 0 },
    summary: null,
    sourceKind: extracted.kind,
  };
  const store = load();
  if (store.documents.some((d) => d.id === doc.id)) doc.id = newId('up');
  store.documents.push(doc);

  const index = await ai.indexUpload(doc);
  doc.summary = { ...index, engine: index.engine, createdAt: new Date().toISOString() };
  doc.tags = index.tags || [];
  save();
  res.status(201).json({ doc: publicDoc(doc), summary: doc.summary });
}

/* ------------------------------ app ------------------------------ */

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '20mb' }));
  const uploadSweeper = setInterval(sweepChunkUploads, 10 * 60 * 1000);
  uploadSweeper.unref();

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    req.user = currentUser(req);
    next();
  });

  app.get('/api/health', (req, res) => {
    res.json({ ok: true, docs: allDocuments().length, ai: ai.aiStatus(), time: new Date().toISOString() });
  });

  /* ---------- auth ---------- */

  app.get('/api/auth/me', (req, res) => {
    const user = req.user;
    res.json({
      user: publicUser(user),
      ai: ai.aiStatus(),
      limits: { previewPages: LIMITS.previewPages, freeAiDaily: LIMITS.freeAiDaily, freeUploads: LIMITS.freeUploads },
      aiUsedToday: user ? aiUsageToday(user.id) : 0,
    });
  });

  app.post('/api/auth/signup', (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const name = String(req.body?.name || '').trim().slice(0, 60);
    const password = String(req.body?.password || '');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
    if (password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    const store = load();
    if (store.users.some((u) => u.email === email)) return res.status(409).json({ error: 'That email is already registered. Try signing in.' });
    const { salt, hash } = hashPassword(password);
    const user = {
      id: newId('usr'),
      email,
      name: name || email.split('@')[0],
      salt,
      passwordHash: hash,
      plan: 'free',
      planSince: null,
      role: 'user',
      createdAt: new Date().toISOString(),
    };
    store.users.push(user);
    save();
    const token = crypto.randomBytes(24).toString('hex');
    store.sessions.push({ token, userId: user.id, createdAt: new Date().toISOString() });
    save();
    setSessionCookie(req, res, token);
    res.status(201).json({ user: publicUser(user) });
  });

  app.post('/api/auth/login', (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const store = load();
    const user = store.users.find((u) => u.email === email);
    if (!user || !verifyPassword(password, user)) return res.status(401).json({ error: 'Email or password is incorrect.' });
    const token = crypto.randomBytes(24).toString('hex');
    store.sessions.push({ token, userId: user.id, createdAt: new Date().toISOString() });
    save();
    setSessionCookie(req, res, token);
    res.json({ user: publicUser(user) });
  });

  app.post('/api/auth/logout', (req, res) => {
    const token = parseCookies(req.headers.cookie).ev_session;
    const store = load();
    if (token) {
      store.sessions = store.sessions.filter((s) => s.token !== token);
      save();
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  /* ---------- catalog ---------- */

  app.get('/api/catalog', (req, res) => {
    const q = String(req.query.q || '').slice(0, 120);
    const category = String(req.query.category || 'All');
    const sort = String(req.query.sort || 'relevance');
    let docs = searchDocuments(q, category);
    if (sort === 'title') docs = docs.slice().sort((a, b) => a.title.localeCompare(b.title));
    if (sort === 'newest') docs = docs.slice().sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    if (sort === 'popular' && !q) docs = docs.slice().sort((a, b) => (b.stats?.views || 0) - (a.stats?.views || 0));
    const page = Math.max(1, Number(req.query.page) || 1);
    const perPage = 12;
    const slice = docs.slice((page - 1) * perPage, page * perPage);
    res.json({
      documents: slice.map(publicDoc),
      total: docs.length,
      page,
      pages: Math.max(1, Math.ceil(docs.length / perPage)),
      categories: categories(),
      query: q,
      category,
      sort,
    });
  });

  app.get('/api/discover', async (req, res) => {
    const user = req.user;
    const store = load();
    let profile = [];
    let read = [];
    if (user) {
      read = store.progress.filter((p) => p.userId === user.id).map((p) => p.docId);
      const saved = userSaves(user.id).map((s) => s.docId);
      const owned = store.documents.filter((d) => d.uploadedBy === user.id).map((d) => d.id);
      const highlighted = [...new Set(userHighlights(user.id).map((h) => h.docId))];
      profile = [...new Set([...read, ...saved, ...owned, ...highlighted])];
      read = [...new Set([...read, ...owned])];
    }
    const result = await ai.discover(profile, read);
    res.json({
      picks: result.picks.map((p) => ({ doc: publicDoc(p.doc), reason: p.reason })),
      engine: result.engine,
      model: result.model,
      personalized: profile.length > 0,
      ...(result.fallbackReason ? { fallbackReason: result.fallbackReason } : {}),
    });
  });

  /* ---------- document detail + reader ---------- */

  app.get('/api/docs/:id', (req, res) => {
    const doc = findDocument(req.params.id);
    if (!doc) return res.status(404).json({ error: 'Document not found.' });
    doc.stats = doc.stats || { views: 0, reads: 0, likes: 0 };
    doc.stats.views += 1;
    save();

    const user = req.user;
    const store = load();
    const saved = user ? userSaves(user.id).some((s) => s.docId === doc.id) : false;
    const progress = user ? userProgress(user.id, doc.id) : null;
    const highlights = user ? userHighlights(user.id, doc.id) : [];
    const bookmarks = user ? userBookmarks(user.id, doc.id) : [];
    const isOwner = !!user && doc.uploadedBy === user.id;
    const view = docView(doc, user);
    const fullAccess = canReadFull(doc, user);
    const canUseAI =
      !!user && fullAccess && (user.plan === 'plus' || aiUsageToday(user.id) < LIMITS.freeAiDaily);

    res.json({
      doc: view,
      userState: {
        saved,
        isOwner,
        progress: progress ? { page: progress.page, updatedAt: progress.updatedAt } : null,
        highlights,
        bookmarks: bookmarks.map((b) => b.page),
      },
      ai: ai.aiStatus(),
      canUseAI,
      aiUsedToday: user ? aiUsageToday(user.id) : 0,
      aiLimit: user && user.plan !== 'plus' ? LIMITS.freeAiDaily : null,
      related: searchDocuments('', doc.category).filter((d) => d.id !== doc.id).slice(0, 3).map(publicDoc),
      _unused: store ? undefined : undefined,
    });
  });

  app.post('/api/docs/:id/progress', requireUser, (req, res) => {
    const doc = findDocument(req.params.id);
    if (!doc) return res.status(404).json({ error: 'Document not found.' });
    const page = Math.max(1, Math.min(doc.pages.length, Number(req.body?.page) || 1));
    const store = load();
    const existing = store.progress.find((p) => p.userId === req.user.id && p.docId === doc.id);
    const updatedAt = new Date().toISOString();
    if (existing) {
      existing.page = page;
      existing.updatedAt = updatedAt;
    } else {
      store.progress.push({ userId: req.user.id, docId: doc.id, page, updatedAt });
    }
    if (!store.documents.find((d) => d.id === doc.id).stats.reads) doc.stats.reads = (doc.stats?.reads || 0) + 1;
    save();
    res.json({ page, percent: Math.round((page / doc.pages.length) * 100), updatedAt });
  });

  app.post('/api/docs/:id/save', requireUser, (req, res) => {
    const doc = findDocument(req.params.id);
    if (!doc) return res.status(404).json({ error: 'Document not found.' });
    const store = load();
    const idx = store.saves.findIndex((s) => s.userId === req.user.id && s.docId === doc.id);
    let saved;
    if (idx >= 0) {
      store.saves.splice(idx, 1);
      saved = false;
    } else {
      store.saves.push({ userId: req.user.id, docId: doc.id, createdAt: new Date().toISOString() });
      saved = true;
    }
    save();
    res.json({ saved });
  });

  app.post('/api/docs/:id/bookmarks', requireUser, (req, res) => {
    const doc = findDocument(req.params.id);
    if (!doc) return res.status(404).json({ error: 'Document not found.' });
    const page = Math.max(1, Math.min(doc.pages.length, Number(req.body?.page) || 1));
    const store = load();
    const idx = store.bookmarks.findIndex((b) => b.userId === req.user.id && b.docId === doc.id && b.page === page);
    let active;
    if (idx >= 0) {
      store.bookmarks.splice(idx, 1);
      active = false;
    } else {
      store.bookmarks.push({ userId: req.user.id, docId: doc.id, page, createdAt: new Date().toISOString() });
      active = true;
    }
    save();
    const pages = userBookmarks(req.user.id, doc.id).map((b) => b.page);
    res.json({ active, pages });
  });

  app.post('/api/docs/:id/highlights', requireUser, (req, res) => {
    const doc = findDocument(req.params.id);
    if (!doc) return res.status(404).json({ error: 'Document not found.' });
    const text = String(req.body?.text || '').trim().slice(0, 1200);
    if (text.length < 3) return res.status(400).json({ error: 'Select some text to highlight first.' });
    const page = Math.max(1, Math.min(doc.pages.length, Number(req.body?.page) || 1));
    const color = ['yellow', 'green', 'pink', 'blue'].includes(req.body?.color) ? req.body.color : 'yellow';
    const note = String(req.body?.note || '').trim().slice(0, 600);
    const store = load();
    const dupe = store.highlights.find((h) => h.userId === req.user.id && h.docId === doc.id && h.page === page && h.text === text);
    if (dupe) return res.json({ highlight: dupe });
    const highlight = {
      id: newId('hl'),
      userId: req.user.id,
      docId: doc.id,
      page,
      text,
      note,
      color,
      createdAt: new Date().toISOString(),
    };
    store.highlights.push(highlight);
    save();
    res.status(201).json({ highlight });
  });

  app.delete('/api/highlights/:id', requireUser, (req, res) => {
    const store = load();
    const idx = store.highlights.findIndex((h) => h.id === req.params.id && h.userId === req.user.id);
    if (idx < 0) return res.status(404).json({ error: 'Highlight not found.' });
    store.highlights.splice(idx, 1);
    save();
    res.json({ ok: true });
  });

  /* ---------- AI endpoints ---------- */

  app.post('/api/docs/:id/summary', aiGuard, async (req, res) => {
    const doc = findDocument(req.params.id);
    if (!doc) return res.status(404).json({ error: 'Document not found.' });
    if (!canReadFull(doc, req.user)) {
      return res.status(402).json({ error: 'AI analysis of Plus documents is included with the Plus plan.', code: 'premium_locked' });
    }
    const engine = ai.activeEngine();
    const cached = doc.summary;
    if (cached && cached.engine === 'provider' && engine === 'provider') {
      return res.json({ ...cached, cached: true });
    }
    const fresh = await ai.summarize(doc);
    doc.summary = { ...fresh, createdAt: new Date().toISOString() };
    save();
    if (!cached || cached.engine !== fresh.engine) recordAiUse(req);
    res.json({ ...fresh, cached: false });
  });

  app.post('/api/docs/:id/ask', aiGuard, async (req, res) => {
    const doc = findDocument(req.params.id);
    if (!doc) return res.status(404).json({ error: 'Document not found.' });
    const question = String(req.body?.question || '').trim().slice(0, 400);
    if (question.length < 3) return res.status(400).json({ error: 'Ask a question about this document.' });
    if (!canReadFull(doc, req.user)) {
      return res.status(402).json({ error: 'Ask AI over the full text is included with the Plus plan.', code: 'premium_locked' });
    }
    const history = Array.isArray(req.body?.history) ? req.body.history.slice(-6) : [];
    const result = await ai.ask(doc, question, history);
    recordAiUse(req);
    res.json(result);
  });

  app.post('/api/docs/:id/explain', aiGuard, async (req, res) => {
    const doc = findDocument(req.params.id);
    if (!doc) return res.status(404).json({ error: 'Document not found.' });
    const text = String(req.body?.text || '').trim().slice(0, 3000);
    if (text.length < 10) return res.status(400).json({ error: 'Select a longer passage for the AI to work on.' });
    const mode = String(req.body?.mode || 'simplify');
    const result = await ai.explain(text, mode);
    recordAiUse(req);
    res.json(result);
  });

  app.post('/api/docs/:id/flashcards', aiGuard, async (req, res) => {
    const doc = findDocument(req.params.id);
    if (!doc) return res.status(404).json({ error: 'Document not found.' });
    if (!canReadFull(doc, req.user)) {
      return res.status(402).json({ error: 'Study cards for Plus documents are included with the Plus plan.', code: 'premium_locked' });
    }
    const result = await ai.flashcards(doc, req.body?.count);
    recordAiUse(req);
    res.json(result);
  });

  /* ---------- uploads ---------- */

  app.post('/api/upload', requireUser, async (req, res) => {
    const user = req.user;
    const cap = uploadCap(user);
    if (uploadCount(user.id) >= cap) return uploadCapError(res, cap);
    const body = req.body || {};
    const filename = String(body.filename || 'document.txt').slice(0, 140);
    let buffer;
    try {
      if (typeof body.text === 'string' && body.text.trim()) {
        if (Buffer.byteLength(body.text) > LIMITS.maxUploadBytes) return res.status(413).json({ error: `That file is too large (${MAX_UPLOAD_MB} MB limit).` });
        buffer = Buffer.from(body.text, 'utf8');
      } else if (typeof body.dataBase64 === 'string') {
        buffer = Buffer.from(body.dataBase64, 'base64');
      } else {
        return res.status(400).json({ error: 'No file content was received.' });
      }
    } catch {
      return res.status(400).json({ error: 'Could not read the uploaded file.' });
    }
    if (buffer.length > LIMITS.maxUploadBytes) return res.status(413).json({ error: `That file is too large (${MAX_UPLOAD_MB} MB limit).` });
    if (buffer.length < 20) return res.status(400).json({ error: 'That file looks empty.' });

    let extracted;
    try {
      extracted = await extractDocument(buffer, filename, String(body.mime || ''));
    } catch (err) {
      return res.status(400).json({ error: err.message || 'Could not extract text from this file.' });
    }

    await finishUpload(req, res, extracted, { filename, title: body.title, author: body.author, category: body.category });
  });

  // Large uploads stream here as a raw binary body: the file lands in a temp file with the
  // size cap enforced on the fly, so a 500 MB upload never sits in memory as base64 JSON.
  app.post('/api/upload/stream', requireUser, async (req, res) => {
    const user = req.user;
    const cap = uploadCap(user);
    if (uploadCount(user.id) >= cap) return uploadCapError(res, cap);
    const q = req.query || {};
    const filename = String(q.filename || 'document.txt').slice(0, 140);
    const mime = String(q.mime || '').slice(0, 100) || String(req.headers['content-type'] || '').slice(0, 100);
    const tooLarge = () => res.status(413).json({ error: `That file is too large (${MAX_UPLOAD_MB} MB limit).` });

    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > LIMITS.maxUploadBytes) return tooLarge();

    const tmpPath = path.join(os.tmpdir(), `infinishelf-upload-${crypto.randomBytes(8).toString('hex')}`);
    try {
      let size;
      try {
        size = await receiveUploadToFile(req, tmpPath, LIMITS.maxUploadBytes);
      } catch (err) {
        if (err.code === 'UPLOAD_TOO_LARGE') return tooLarge();
        return res.status(400).json({ error: 'Could not read the uploaded file.' });
      }
      if (size < 20) return res.status(400).json({ error: 'That file looks empty.' });

      await deliverExtractedUpload(req, res, tmpPath, { size, filename, mime, title: q.title, author: q.author, category: q.category });
    } finally {
      fs.promises.unlink(tmpPath).catch(() => {});
    }
  });

  /* ---------- chunked uploads (for files above proxy body limits) ---------- */

  // Start an upload session: the browser then sends the file as sequential chunks.
  app.post('/api/upload/chunked/init', requireUser, (req, res) => {
    const user = req.user;
    const cap = uploadCap(user);
    if (uploadCount(user.id) >= cap) return uploadCapError(res, cap);
    const body = req.body || {};
    const size = Number(body.size);
    if (!Number.isSafeInteger(size) || size <= 0) return res.status(400).json({ error: 'A valid file size is required.' });
    if (size > LIMITS.maxUploadBytes) return res.status(413).json({ error: `That file is too large (${MAX_UPLOAD_MB} MB limit).` });
    if (size < 20) return res.status(400).json({ error: 'That file looks empty.' });
    sweepChunkUploads();
    // Keep at most a few live sessions per account; discard the oldest idle ones.
    const mine = [...chunkUploads.values()].filter((s) => s.userId === user.id).sort((a, b) => a.createdAt - b.createdAt);
    for (let i = 0; i < mine.length - 3; i += 1) {
      if (!mine[i].busy) discardChunkSession(mine[i]);
    }
    const id = crypto.randomBytes(16).toString('hex');
    const filename = String(body.filename || 'document.txt').slice(0, 140);
    const mime = String(body.mime || '').slice(0, 100);
    const text = (value, max) => (typeof value === 'string' ? value.slice(0, max) : '');
    const session = {
      id,
      userId: user.id,
      filename,
      mime,
      title: text(body.title, 120),
      author: text(body.author, 80),
      category: text(body.category, 40),
      size,
      chunkSize: CHUNK_SIZE_BYTES,
      totalChunks: Math.ceil(size / CHUNK_SIZE_BYTES),
      nextIndex: 0,
      received: 0,
      tmpPath: path.join(os.tmpdir(), `infinishelf-chunk-${id}`),
      busy: false,
      createdAt: Date.now(),
    };
    chunkUploads.set(id, session);
    res.status(201).json({ uploadId: id, chunkSize: session.chunkSize, totalChunks: session.totalChunks, received: 0 });
  });

  // Receive one raw binary chunk and append it to the session's temp file.
  app.post('/api/upload/chunked/:id/chunks', requireUser, async (req, res) => {
    const session = chunkUploads.get(String(req.params.id));
    if (!session) return res.status(404).json({ error: 'Upload session not found or expired. Start the upload again.', code: 'upload_session_missing' });
    if (session.userId !== req.user.id) return res.status(403).json({ error: 'This upload belongs to another account.', code: 'upload_forbidden' });
    if (session.busy) return res.status(409).json({ error: 'A chunk is already uploading for this session.', code: 'chunk_busy' });
    const index = Number(req.query.index);
    if (!Number.isInteger(index) || index < 0 || index >= session.totalChunks) {
      return res.status(400).json({ error: 'Invalid chunk index.', code: 'chunk_index' });
    }
    if (index !== session.nextIndex) {
      return res.status(409).json({ error: 'Chunks must be uploaded in order.', code: 'chunk_order', expected: session.nextIndex });
    }
    const expectedBytes = Math.min(session.chunkSize, session.size - index * session.chunkSize);
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > expectedBytes) {
      return res.status(413).json({ error: 'Chunk is larger than the expected size.', code: 'chunk_too_large' });
    }
    session.busy = true;
    try {
      let bytes;
      try {
        bytes = await receiveUploadToFile(req, session.tmpPath, expectedBytes, { append: index > 0 });
      } catch (err) {
        discardChunkSession(session);
        if (err.code === 'UPLOAD_TOO_LARGE') {
          return res.status(413).json({ error: 'Chunk is larger than the expected size.', code: 'chunk_too_large' });
        }
        return res.status(400).json({ error: 'Could not read the uploaded chunk.' });
      }
      if (bytes !== expectedBytes) {
        discardChunkSession(session);
        return res.status(400).json({ error: 'Chunk size did not match the expected size.', code: 'chunk_size_mismatch' });
      }
      session.received += bytes;
      session.nextIndex += 1;
      session.busy = false;
      res.json({ received: session.received, nextIndex: session.nextIndex, totalChunks: session.totalChunks });
    } catch (err) {
      discardChunkSession(session);
      throw err;
    }
  });

  // Finish a chunked upload: extract text, summarize with AI and create the document.
  app.post('/api/upload/chunked/:id/complete', requireUser, async (req, res) => {
    const session = chunkUploads.get(String(req.params.id));
    if (!session) return res.status(404).json({ error: 'Upload session not found or expired. Start the upload again.', code: 'upload_session_missing' });
    if (session.userId !== req.user.id) return res.status(403).json({ error: 'This upload belongs to another account.', code: 'upload_forbidden' });
    if (session.busy) return res.status(409).json({ error: 'This upload is still receiving data.', code: 'chunk_busy' });
    if (session.nextIndex !== session.totalChunks || session.received !== session.size) {
      return res.status(409).json({
        error: 'Upload is incomplete. Send the remaining chunks first.',
        code: 'upload_incomplete',
        received: session.received,
        size: session.size,
        nextIndex: session.nextIndex,
        totalChunks: session.totalChunks,
      });
    }
    session.busy = true;
    chunkUploads.delete(session.id);
    const cap = uploadCap(req.user);
    if (uploadCount(req.user.id) >= cap) {
      fs.promises.unlink(session.tmpPath).catch(() => {});
      return uploadCapError(res, cap);
    }
    try {
      await deliverExtractedUpload(req, res, session.tmpPath, {
        size: session.size,
        filename: session.filename,
        mime: session.mime,
        title: session.title,
        author: session.author,
        category: session.category,
      });
    } finally {
      fs.promises.unlink(session.tmpPath).catch(() => {});
    }
  });

  app.delete('/api/upload/chunked/:id', requireUser, (req, res) => {
    const session = chunkUploads.get(String(req.params.id));
    if (!session) return res.status(404).json({ error: 'Upload session not found.', code: 'upload_session_missing' });
    if (session.userId !== req.user.id) return res.status(403).json({ error: 'This upload belongs to another account.', code: 'upload_forbidden' });
    discardChunkSession(session);
    res.json({ ok: true });
  });

  app.delete('/api/docs/:id', requireUser, (req, res) => {
    const doc = findDocument(req.params.id);
    if (!doc) return res.status(404).json({ error: 'Document not found.' });
    if (doc.uploadedBy !== req.user.id) return res.status(403).json({ error: 'You can only remove documents you uploaded.' });
    const store = load();
    store.documents = store.documents.filter((d) => d.id !== doc.id);
    store.saves = store.saves.filter((s) => s.docId !== doc.id);
    store.progress = store.progress.filter((p) => p.docId !== doc.id);
    store.highlights = store.highlights.filter((h) => h.docId !== doc.id);
    store.bookmarks = store.bookmarks.filter((b) => b.docId !== doc.id);
    save();
    res.json({ ok: true });
  });

  /* ---------- account + plan ---------- */

  app.get('/api/me', requireUser, (req, res) => {
    const user = req.user;
    const store = load();
    const docOf = (id) => store.documents.find((d) => d.id === id);
    const saved = userSaves(user.id)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
      .map((s) => docOf(s.docId))
      .filter(Boolean)
      .map(publicDoc);
    const uploads = allDocuments()
      .filter((d) => d.uploadedBy === user.id)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
      .map(publicDoc);
    const history = store.progress
      .filter((p) => p.userId === user.id)
      .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt))
      .map((p) => {
        const d = docOf(p.docId);
        return d ? { doc: publicDoc(d), page: p.page, percent: Math.round((p.page / d.pages.length) * 100), updatedAt: p.updatedAt } : null;
      })
      .filter(Boolean);
    const highlights = userHighlights(user.id).map((h) => ({
      ...h,
      docTitle: docOf(h.docId)?.title || 'Removed document',
    }));

    res.json({
      user: publicUser(user),
      plan: { name: user.plan, since: user.planSince, aiUsedToday: aiUsageToday(user.id), freeAiDaily: LIMITS.freeAiDaily, uploads: uploads.length, uploadCap: user.plan === 'plus' ? LIMITS.plusUploads : LIMITS.freeUploads },
      saved,
      uploads,
      history,
      highlights,
      stats: {
        docsStarted: history.length,
        saved: saved.length,
        highlights: highlights.length,
        uploads: uploads.length,
      },
    });
  });

  app.post('/api/subscription', requireUser, (req, res) => {
    const plan = req.body?.plan === 'free' ? 'free' : 'plus';
    const user = req.user;
    user.plan = plan;
    user.planSince = plan === 'plus' ? new Date().toISOString() : null;
    save();
    res.json({
      user: publicUser(user),
      notice: plan === 'plus' ? 'Demo checkout: Plus unlocked without a real payment.' : 'Switched back to the Free plan.',
    });
  });

  /* ---------- admin console ---------- */

  app.get('/api/admin/overview', requireAdmin, (req, res) => {
    const store = load();
    const day = new Date().toISOString().slice(0, 10);
    const docs = store.documents;
    const sum = (arr, fn) => arr.reduce((n, x) => n + (Number(fn(x)) || 0), 0);
    res.json({
      stats: {
        users: store.users.length,
        admins: store.users.filter((u) => (u.role || 'user') === 'admin').length,
        plusUsers: store.users.filter((u) => u.plan === 'plus').length,
        freeUsers: store.users.filter((u) => u.plan !== 'plus').length,
        documents: docs.length,
        premiumDocs: docs.filter((d) => d.premium).length,
        uploadedDocs: docs.filter((d) => d.uploadedBy).length,
        totalPages: sum(docs, (d) => (d.pages || []).length),
        views: sum(docs, (d) => d.stats?.views || 0),
        reads: sum(docs, (d) => d.stats?.reads || 0),
        saves: store.saves.length,
        highlights: store.highlights.length,
        sessions: store.sessions.length,
        aiActionsToday: sum(store.usage.filter((u) => u.day === day), (u) => u.count),
        aiActionsTotal: sum(store.usage, (u) => u.count),
      },
      ai: ai.aiStatus(),
      limits: { freeAiDaily: LIMITS.freeAiDaily, freeUploads: LIMITS.freeUploads, plusUploads: LIMITS.plusUploads, previewPages: LIMITS.previewPages },
      categories: categories(),
      recentUsers: store.users
        .slice()
        .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
        .slice(0, 6)
        .map((u) => adminUserView(u, store)),
      topDocs: docs
        .slice()
        .sort((a, b) => (b.stats?.views || 0) - (a.stats?.views || 0))
        .slice(0, 6)
        .map((d) => adminDocView(d, store)),
    });
  });

  app.get('/api/admin/users', requireAdmin, (req, res) => {
    const store = load();
    const users = store.users
      .slice()
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
      .map((u) => adminUserView(u, store));
    res.json({ users, total: users.length });
  });

  app.patch('/api/admin/users/:id', requireAdmin, (req, res) => {
    const store = load();
    const target = store.users.find((u) => u.id === req.params.id);
    if (!target) return res.status(404).json({ error: 'User not found.' });
    const body = req.body || {};

    if (body.plan !== undefined) {
      if (!['free', 'plus'].includes(body.plan)) return res.status(400).json({ error: 'Plan must be free or plus.' });
      target.plan = body.plan;
      target.planSince = body.plan === 'plus' ? target.planSince || new Date().toISOString() : null;
    }

    if (body.role !== undefined) {
      if (!['user', 'admin'].includes(body.role)) return res.status(400).json({ error: 'Role must be user or admin.' });
      if (body.role === 'user' && isAdmin(target)) {
        if (target.id === req.user.id) return res.status(400).json({ error: "You can't remove your own administrator access." });
        if (store.users.filter(isAdmin).length <= 1) return res.status(400).json({ error: 'At least one administrator must remain.' });
      }
      target.role = body.role;
    }

    if (body.name !== undefined) {
      const name = String(body.name).trim().slice(0, 60);
      if (name) target.name = name;
    }

    if (body.resetAiUsage === true) {
      store.usage = store.usage.filter((u) => u.userId !== target.id);
    }

    save();
    res.json({ user: adminUserView(target, store) });
  });

  app.post('/api/admin/users/:id/password', requireAdmin, (req, res) => {
    const store = load();
    const target = store.users.find((u) => u.id === req.params.id);
    if (!target) return res.status(404).json({ error: 'User not found.' });
    const password = String(req.body?.password || '');
    if (password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    const { salt, hash } = hashPassword(password);
    target.salt = salt;
    target.passwordHash = hash;
    // Sign the user out everywhere except this admin's current session when changing their own password.
    const myToken = parseCookies(req.headers.cookie).ev_session;
    store.sessions = store.sessions.filter((s) => s.userId !== target.id || (target.id === req.user.id && s.token === myToken));
    save();
    res.json({ ok: true, user: adminUserView(target, store) });
  });

  app.delete('/api/admin/users/:id', requireAdmin, (req, res) => {
    const store = load();
    const target = store.users.find((u) => u.id === req.params.id);
    if (!target) return res.status(404).json({ error: 'User not found.' });
    if (target.id === req.user.id) return res.status(400).json({ error: "You can't delete your own account." });
    if (isAdmin(target) && store.users.filter(isAdmin).length <= 1) {
      return res.status(400).json({ error: 'At least one administrator must remain.' });
    }
    const owned = store.documents.filter((d) => d.uploadedBy === target.id).map((d) => d.id);
    deleteDocCascade(store, owned);
    store.saves = store.saves.filter((s) => s.userId !== target.id);
    store.progress = store.progress.filter((p) => p.userId !== target.id);
    store.highlights = store.highlights.filter((h) => h.userId !== target.id);
    store.bookmarks = store.bookmarks.filter((b) => b.userId !== target.id);
    store.usage = store.usage.filter((u) => u.userId !== target.id);
    store.sessions = store.sessions.filter((s) => s.userId !== target.id);
    store.users = store.users.filter((u) => u.id !== target.id);
    save();
    res.json({ ok: true, deletedDocuments: owned.length });
  });

  app.get('/api/admin/docs', requireAdmin, (req, res) => {
    const store = load();
    const documents = store.documents
      .slice()
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
      .map((d) => adminDocView(d, store));
    res.json({ documents, total: documents.length, categories: CATEGORIES });
  });

  app.post('/api/admin/docs', requireAdmin, (req, res) => {
    const store = load();
    const body = req.body || {};
    const title = String(body.title || '').trim().slice(0, 120);
    if (title.length < 2) return res.status(400).json({ error: 'Give the document a title.' });
    const pages = pagesFromInput(body);
    if (!pages || pages.length === 0) return res.status(400).json({ error: 'Add some page content for the document.' });
    if (pages.join(' ').length < 20) return res.status(400).json({ error: 'The document content is too short.' });
    if (pages.join(' ').length > LIMITS.maxUploadBytes) return res.status(413).json({ error: `That document is too large (${MAX_UPLOAD_MB} MB limit).` });
    const doc = {
      id: newId('doc'),
      title,
      author: String(body.author || req.user.name).trim().slice(0, 80) || 'Unknown author',
      category: findCategory(body.category),
      description: String(body.description || pages[0].replace(/\s+/g, ' ')).trim().slice(0, 220),
      tags: Array.isArray(body.tags)
        ? body.tags.map((t) => String(t).trim().slice(0, 30)).filter(Boolean).slice(0, 12)
        : String(body.tags || '')
            .split(',')
            .map((t) => t.trim().slice(0, 30))
            .filter(Boolean)
            .slice(0, 12),
      cover: coverFor(title),
      premium: !!body.premium,
      pages,
      createdAt: new Date().toISOString(),
      uploadedBy: null,
      stats: { views: 0, reads: 0, likes: 0 },
      summary: null,
      sourceKind: 'admin',
    };
    store.documents.push(doc);
    save();
    res.status(201).json({ doc: adminDocView(doc, store) });
  });

  app.patch('/api/admin/docs/:id', requireAdmin, (req, res) => {
    const store = load();
    const doc = store.documents.find((d) => d.id === req.params.id);
    if (!doc) return res.status(404).json({ error: 'Document not found.' });
    const body = req.body || {};
    if (body.title !== undefined) {
      const title = String(body.title).trim().slice(0, 120);
      if (title.length < 2) return res.status(400).json({ error: 'Give the document a title.' });
      doc.title = title;
      if (!body.cover) doc.cover = coverFor(title);
    }
    if (body.author !== undefined) doc.author = String(body.author).trim().slice(0, 80) || doc.author;
    if (body.category !== undefined) doc.category = findCategory(body.category);
    if (body.description !== undefined) doc.description = String(body.description).trim().slice(0, 220);
    if (body.premium !== undefined) doc.premium = !!body.premium;
    if (body.tags !== undefined) {
      doc.tags = Array.isArray(body.tags)
        ? body.tags.map((t) => String(t).trim().slice(0, 30)).filter(Boolean).slice(0, 12)
        : String(body.tags)
            .split(',')
            .map((t) => t.trim().slice(0, 30))
            .filter(Boolean)
            .slice(0, 12);
    }
    if (body.pages !== undefined || body.text !== undefined) {
      const pages = pagesFromInput(body);
      if (!pages || pages.length === 0) return res.status(400).json({ error: 'A document needs at least one page of content.' });
      if (pages.join(' ').length > LIMITS.maxUploadBytes) return res.status(413).json({ error: `That document is too large (${MAX_UPLOAD_MB} MB limit).` });
      doc.pages = pages;
      doc.summary = null;
      delete doc.wordCount;
      delete doc.minutes;
    }
    save();
    res.json({ doc: adminDocView(doc, store) });
  });

  app.delete('/api/admin/docs/:id', requireAdmin, (req, res) => {
    const store = load();
    const doc = store.documents.find((d) => d.id === req.params.id);
    if (!doc) return res.status(404).json({ error: 'Document not found.' });
    deleteDocCascade(store, doc.id);
    save();
    res.json({ ok: true });
  });

  /* ---------- static client ---------- */

  if (fs.existsSync(DIST)) {
    app.use(express.static(DIST, { index: false, maxAge: '1h', setHeaders: (res, file) => {
      if (file.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache');
    } }));
    app.use((req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api')) return next();
      res.sendFile(path.join(DIST, 'index.html'));
    });
  }

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

  app.use((err, req, res, next) => {
    console.error('[error]', err?.message || err);
    if (res.headersSent) return next(err);
    const status = err?.type === 'entity.too.large' ? 413 : 500;
    res.status(status).json({ error: status === 413 ? 'That upload is too large.' : 'Something went wrong on our side. Please try again.' });
  });

  return app;
}
