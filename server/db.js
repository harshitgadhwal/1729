import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { seedDocuments, seedUsers } from './seed.js';

const DATA_DIR = process.env.DATA_DIR || path.resolve(process.cwd(), 'data');
const FILE = path.join(DATA_DIR, 'store.json');

const EMPTY = {
  users: [],
  sessions: [],
  documents: [],
  saves: [],
  progress: [],
  highlights: [],
  bookmarks: [],
  usage: [],
  meta: { seededAt: null },
};

let data = null;

export function newId(prefix) {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

export function load() {
  if (data) return data;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    if (fs.existsSync(FILE)) {
      data = { ...structuredClone(EMPTY), ...JSON.parse(fs.readFileSync(FILE, 'utf8')) };
    } else {
      data = structuredClone(EMPTY);
    }
  } catch (err) {
    console.error('[db] could not read store, starting fresh:', err.message);
    data = structuredClone(EMPTY);
  }
  if (!data.documents || data.documents.length === 0) seed(data);
  return data;
}

export function save() {
  if (!data) return;
  const tmp = `${FILE}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(data));
    fs.renameSync(tmp, FILE);
  } catch (err) {
    console.error('[db] save failed:', err.message);
  }
}

export function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 32).toString('hex');
  return { salt, hash };
}

export function verifyPassword(password, user) {
  const { hash } = hashPassword(password, user.salt);
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(user.passwordHash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function seed(store) {
  const now = Date.now();
  const daysAgo = (d) => new Date(now - d * 86400000).toISOString();
  store.documents = seedDocuments().map((doc, i) => ({
    id: doc.id || newId('doc'),
    premium: false,
    tags: [],
    stats: { views: 0, reads: 0, likes: 0 },
    createdAt: daysAgo(30 - i),
    uploadedBy: null,
    summary: null,
    ...doc,
  }));
  for (const u of seedUsers()) {
    const { salt, hash } = hashPassword(u.password);
    store.users.push({
      id: newId('usr'),
      email: u.email,
      name: u.name,
      salt,
      passwordHash: hash,
      plan: u.plan || 'free',
      planSince: u.plan && u.plan !== 'free' ? daysAgo(12) : null,
      createdAt: daysAgo(20),
    });
  }
  // give the demo reader some history so recommendations have a signal
  const demo = store.users.find((u) => u.email === 'demo@everread.ai');
  if (demo) {
    const [d1, d2] = store.documents;
    if (d1) store.saves.push({ userId: demo.id, docId: d1.id, createdAt: daysAgo(4) });
    if (d2) store.progress.push({ userId: demo.id, docId: d2.id, page: 2, updatedAt: daysAgo(2) });
  }
  store.meta.seededAt = new Date().toISOString();
  save();
  console.log(`[db] seeded ${store.documents.length} documents, ${store.users.length} users`);
}

/* ---------- catalog helpers ---------- */

export function allDocuments() {
  return load().documents;
}

export function findDocument(id) {
  return load().documents.find((d) => d.id === id) || null;
}

export function publicDoc(doc) {
  return {
    id: doc.id,
    title: doc.title,
    author: doc.author,
    category: doc.category,
    description: doc.description,
    tags: doc.tags,
    premium: !!doc.premium,
    cover: doc.cover,
    pageCount: (doc.pages || []).length,
    wordCount: doc.wordCount || (doc.pages || []).join(' ').split(/\s+/).length,
    minutes: doc.minutes || Math.max(1, Math.round((doc.pages || []).join(' ').split(/\s+/).length / 210)),
    createdAt: doc.createdAt,
    uploadedBy: doc.uploadedBy || null,
    hasSummary: !!doc.summary,
    stats: doc.stats || { views: 0, reads: 0, likes: 0 },
  };
}

/** Deterministic word-overlap score across title, author, tags, description and body. */
export function searchDocuments(query, category) {
  let docs = allDocuments();
  if (category && category !== 'All') docs = docs.filter((d) => d.category === category);
  const terms = String(query || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 1);
  if (!terms.length) {
    return docs.sort((a, b) => (b.stats?.views || 0) - (a.stats?.views || 0));
  }
  const scored = docs.map((doc) => {
    const title = doc.title.toLowerCase();
    const author = doc.author.toLowerCase();
    const tags = (doc.tags || []).join(' ').toLowerCase();
    const desc = doc.description.toLowerCase();
    const body = (doc.pages || []).join(' ').toLowerCase();
    let score = 0;
    for (const t of terms) {
      if (title.includes(t)) score += 8;
      if (tags.includes(t)) score += 4;
      if (author.includes(t)) score += 3;
      if (desc.includes(t)) score += 2;
      const bodyHits = body.split(t).length - 1;
      score += Math.min(bodyHits, 6) * 0.5;
    }
    return { doc, score };
  });
  return scored.filter((s) => s.score > 0).sort((a, b) => b.score - a.score).map((s) => s.doc);
}

export function categories() {
  const counts = new Map();
  for (const d of allDocuments()) counts.set(d.category, (counts.get(d.category) || 0) + 1);
  return [...counts.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => a.name.localeCompare(b.name));
}

/* ---------- per-user helpers ---------- */

export function userSaves(userId) {
  return load().saves.filter((s) => s.userId === userId);
}

export function userProgress(userId, docId) {
  return load().progress.find((p) => p.userId === userId && p.docId === docId) || null;
}

export function userHighlights(userId, docId) {
  return load()
    .highlights.filter((h) => h.userId === userId && (!docId || h.docId === docId))
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

export function userBookmarks(userId, docId) {
  return load()
    .bookmarks.filter((b) => b.userId === userId && (!docId || b.docId === docId))
    .sort((a, b) => a.page - b.page);
}

export function aiUsageToday(userId) {
  const day = new Date().toISOString().slice(0, 10);
  const rec = load().usage.find((u) => u.userId === userId && u.day === day);
  return rec ? rec.count : 0;
}

export function bumpAiUsage(userId) {
  const day = new Date().toISOString().slice(0, 10);
  const rec = load().usage.find((u) => u.userId === userId && u.day === day);
  if (rec) rec.count += 1;
  else load().usage.push({ userId, day, count: 1 });
  save();
}
