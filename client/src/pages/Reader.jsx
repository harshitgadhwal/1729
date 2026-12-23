import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { get, post, del, ApiError } from '../api.js';
import { useSession, useToast } from '../App.jsx';
import { EngineBadge, Spinner } from '../components/ui.jsx';

const HL_COLORS = ['yellow', 'green', 'pink', 'blue'];
const THEMES = [
  { id: 'paper', label: 'Paper' },
  { id: 'sepia', label: 'Sepia' },
  { id: 'night', label: 'Night' },
];
const EXPLAIN_MODES = [
  { id: 'simplify', label: 'Simplify' },
  { id: 'explain', label: 'Explain' },
  { id: 'bullets', label: 'Takeaways' },
  { id: 'quiz', label: 'Quiz me' },
];

/** Split a paragraph into plain / highlighted segments for the given highlights. */
function segmentText(text, highlights) {
  const ranges = [];
  for (const h of highlights) {
    if (!h.text || h.text.length < 2) continue;
    let idx = text.indexOf(h.text);
    while (idx !== -1) {
      ranges.push({ start: idx, end: idx + h.text.length, color: h.color || 'yellow' });
      idx = text.indexOf(h.text, idx + h.text.length);
    }
  }
  if (!ranges.length) return [{ text }];
  ranges.sort((a, b) => a.start - b.start || b.end - b.start - (a.end - a.start));
  const clean = [];
  let last = 0;
  for (const r of ranges) {
    if (r.start >= last) {
      clean.push(r);
      last = r.end;
    }
  }
  const segs = [];
  let cursor = 0;
  for (const r of clean) {
    if (r.start > cursor) segs.push({ text: text.slice(cursor, r.start) });
    segs.push({ text: text.slice(r.start, r.end), color: r.color });
    cursor = r.end;
  }
  if (cursor < text.length) segs.push({ text: text.slice(cursor) });
  return segs;
}

function loadPref(key, fallback) {
  try {
    const v = localStorage.getItem(`ev_${key}`);
    return v === null ? fallback : JSON.parse(v);
  } catch {
    return fallback;
  }
}

export default function Reader() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const nav = useNavigate();
  const { user, refresh } = useSession();
  const notify = useToast();

  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [page, setPage] = useState(1);
  const [highlights, setHighlights] = useState([]);
  const [bookmarks, setBookmarks] = useState([]);
  const [saved, setSaved] = useState(false);

  const [theme, setTheme] = useState(() => loadPref('theme', 'paper'));
  const [fontSize, setFontSize] = useState(() => loadPref('font', 19));
  const [tocOpen, setTocOpen] = useState(() => (typeof window !== 'undefined' ? window.innerWidth >= 1100 : true));
  const [panelOpen, setPanelOpen] = useState(() => (typeof window !== 'undefined' ? window.innerWidth >= 980 : true));

  const [selection, setSelection] = useState(null);
  const [tab, setTab] = useState(params.get('ai') || 'ask');
  const [gate, setGate] = useState(null);

  // AI state
  const [messages, setMessages] = useState([]);
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [summaryBusy, setSummaryBusy] = useState(false);
  const [explain, setExplain] = useState({ busy: null, items: [] });
  const [cards, setCards] = useState({ loaded: false, busy: false, list: [], index: 0, flipped: false, engine: null, model: null });

  const contentRef = useRef(null);
  const askEndRef = useRef(null);
  const saveTimer = useRef(null);

  useEffect(() => {
    localStorage.setItem('ev_theme', JSON.stringify(theme));
  }, [theme]);
  useEffect(() => {
    localStorage.setItem('ev_font', JSON.stringify(fontSize));
  }, [fontSize]);

  /* ---------------- load document ---------------- */
  useEffect(() => {
    let alive = true;
    setData(null);
    setError(null);
    setGate(null);
    setMessages([]);
    setExplain({ busy: null, items: [] });
    setCards({ loaded: false, busy: false, list: [], index: 0, flipped: false, engine: null, model: null });
    get(`/api/docs/${id}`)
      .then((d) => {
        if (!alive) return;
        setData(d);
        setHighlights(d.userState.highlights || []);
        setBookmarks(d.userState.bookmarks || []);
        setSaved(d.userState.saved);
        const wanted = Number(params.get('page')) || d.userState.progress?.page || 1;
        setPage(Math.max(1, Math.min(wanted, d.doc.pages.length)));
      })
      .catch((e) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [id, user?.id, user?.plan]);

  /* ---------------- save progress ---------------- */
  useEffect(() => {
    if (!data || !user) return;
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      post(`/api/docs/${id}/progress`, { page }).catch(() => {});
    }, 500);
    return () => clearTimeout(saveTimer.current);
  }, [page, data?.doc?.id, user?.id]);

  const doc = data?.doc;
  const totalPages = doc?.totalPages || 1;
  const visiblePages = doc?.pages?.length || 1;
  const locked = !!doc?.locked;

  const goPage = useCallback(
    (next) => {
      if (!data) return;
      const target = Math.max(1, Math.min(next, visiblePages));
      setPage(target);
      setSelection(null);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [data, visiblePages]
  );

  /* ---------------- keyboard nav ---------------- */
  useEffect(() => {
    const onKey = (e) => {
      const tag = (e.target?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || e.target?.isContentEditable) return;
      if (e.key === 'ArrowRight') goPage(page + 1);
      if (e.key === 'ArrowLeft') goPage(page - 1);
      if (e.key === 'Escape') setSelection(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [goPage, page]);

  /* ---------------- selection toolbar ---------------- */
  const captureSelection = () => {
    const sel = window.getSelection();
    const text = sel?.toString().trim();
    if (!text || text.length < 12 || !contentRef.current) {
      setSelection(null);
      return;
    }
    if (!contentRef.current.contains(sel.anchorNode) || !contentRef.current.contains(sel.focusNode)) {
      setSelection(null);
      return;
    }
    const range = sel.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    setSelection({
      text: text.slice(0, 1200),
      top: Math.min(Math.max(rect.top - 52, 64), window.innerHeight - 120),
      left: Math.min(Math.max(rect.left + rect.width / 2 - 170, 12), window.innerWidth - 352),
    });
  };

  useEffect(() => {
    const hide = () => setSelection(null);
    window.addEventListener('scroll', hide, { passive: true });
    return () => window.removeEventListener('scroll', hide);
  }, []);

  /* ---------------- helpers ---------------- */
  const needsLogin = () => {
    if (user) return false;
    notify('Sign in to use this feature.', 'info');
    nav(`/login?next=/read/${id}${page > 1 ? `?page=${page}` : ''}`);
    return true;
  };

  const handleAiError = (e) => {
    if (e instanceof ApiError && ['ai_quota', 'premium_locked', 'auth_required'].includes(e.code)) {
      setGate({ code: e.code, message: e.message });
      setPanelOpen(true);
    } else {
      notify(e.message || 'The AI request failed.', 'error');
    }
  };

  const refreshUsage = () => {
    refresh().catch(() => {});
  };

  /* ---------------- actions ---------------- */

  const addHighlight = async (text, color = 'yellow') => {
    if (needsLogin()) return;
    try {
      const res = await post(`/api/docs/${id}/highlights`, { text, page, color });
      setHighlights((h) => (h.some((x) => x.id === res.highlight.id) ? h : [...h, res.highlight]));
      setSelection(null);
      window.getSelection()?.removeAllRanges();
      notify('Highlighted. Find it in My library.', 'success');
    } catch (e) {
      notify(e.message, 'error');
    }
  };

  const removeHighlight = async (hlId) => {
    try {
      await del(`/api/highlights/${hlId}`);
      setHighlights((h) => h.filter((x) => x.id !== hlId));
    } catch (e) {
      notify(e.message, 'error');
    }
  };

  const toggleBookmark = async () => {
    if (needsLogin()) return;
    try {
      const res = await post(`/api/docs/${id}/bookmarks`, { page });
      setBookmarks(res.pages);
      notify(res.active ? `Bookmarked page ${page}.` : `Bookmark removed from page ${page}.`, 'success');
    } catch (e) {
      notify(e.message, 'error');
    }
  };

  const toggleSave = async () => {
    if (needsLogin()) return;
    try {
      const res = await post(`/api/docs/${id}/save`);
      setSaved(res.saved);
      notify(res.saved ? 'Saved to your library.' : 'Removed from your library.', 'success');
    } catch (e) {
      notify(e.message, 'error');
    }
  };

  const runExplain = async (text, mode) => {
    if (needsLogin()) return;
    setSelection(null);
    setTab('explain');
    setPanelOpen(true);
    setExplain((s) => ({ ...s, busy: mode }));
    try {
      const res = await post(`/api/docs/${id}/explain`, { text, mode });
      setExplain((s) => ({
        busy: null,
        items: [{ id: Math.random().toString(36).slice(2), mode: res.mode, output: res.output, engine: res.engine, model: res.model, fallbackReason: res.fallbackReason, source: text }, ...s.items].slice(0, 6),
      }));
      refreshUsage();
    } catch (e) {
      setExplain((s) => ({ ...s, busy: null }));
      handleAiError(e);
    }
  };

  const askQuestion = async (q) => {
    if (needsLogin()) return;
    const text = (q ?? question).trim();
    if (text.length < 3 || asking) return;
    setGate(null);
    setTab('ask');
    setPanelOpen(true);
    setQuestion('');
    const history = messages.slice(-6).map((m) => ({ role: m.role, content: m.content }));
    const userMsg = { role: 'user', content: text };
    setMessages((m) => [...m, userMsg]);
    setAsking(true);
    try {
      const res = await post(`/api/docs/${id}/ask`, { question: text, history });
      setMessages((m) => [
        ...m,
        { role: 'assistant', content: res.answer, citations: res.citations, engine: res.engine, model: res.model, fallbackReason: res.fallbackReason },
      ]);
      refreshUsage();
    } catch (e) {
      setMessages((m) => m.slice(0, -1));
      setQuestion(text);
      handleAiError(e);
    } finally {
      setAsking(false);
    }
  };

  useEffect(() => {
    if (tab === 'ask' && askEndRef.current) askEndRef.current.scrollIntoView({ block: 'end', behavior: 'smooth' });
  }, [messages.length, asking, tab]);

  const generateSummary = async () => {
    if (needsLogin()) return;
    setGate(null);
    setSummaryBusy(true);
    try {
      const res = await post(`/api/docs/${id}/summary`);
      setData((d) => ({ ...d, doc: { ...d.doc, summary: res } }));
      refreshUsage();
    } catch (e) {
      handleAiError(e);
    } finally {
      setSummaryBusy(false);
    }
  };

  const loadCards = async (count = 6) => {
    if (needsLogin()) return;
    setGate(null);
    setCards((c) => ({ ...c, busy: true, loaded: true }));
    try {
      const res = await post(`/api/docs/${id}/flashcards`, { count });
      setCards({ loaded: true, busy: false, list: res.cards || [], index: 0, flipped: false, engine: res.engine, model: res.model, fallbackReason: res.fallbackReason });
      refreshUsage();
    } catch (e) {
      setCards((c) => ({ ...c, busy: false }));
      handleAiError(e);
    }
  };

  useEffect(() => {
    if (tab === 'cards' && data && !cards.loaded && !cards.busy && user) loadCards(6);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, data, user]);

  /* ---------------- derived ---------------- */
  const pageHighlights = useMemo(() => highlights.filter((h) => h.page === page), [highlights, page]);
  const blocks = useMemo(() => {
    if (!doc) return [];
    return String(doc.pages[page - 1] || '')
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean);
  }, [doc, page]);

  const pageNums = useMemo(() => Array.from({ length: visiblePages }, (_, i) => i + 1), [visiblePages]);

  if (error) {
    return (
      <div className="page narrow center-page">
        <h1>Could not open this document</h1>
        <p className="muted">{error}</p>
        <Link className="btn btn-primary" to="/library">Back to the library</Link>
      </div>
    );
  }
  if (!data || !doc) {
    return <div className="page"><Spinner label="Opening the reader…" /></div>;
  }

  const usage = data.aiUsedToday;
  const usageLimit = data.aiLimit;

  return (
    <div className={`reader theme-${theme}`} data-page={page}>
      <div className="reader-bar">
        <div className="reader-bar-left">
          <Link to={`/doc/${doc.id}`} className="icon-btn" title="Back to document" aria-label="Back to document">←</Link>
          <button className="icon-btn toc-toggle" onClick={() => setTocOpen((v) => !v)} aria-label="Toggle contents">☰</button>
          <div className="reader-title">
            <strong>{doc.title}</strong>
            <span className="muted small">{doc.author} · page {page} of {totalPages}</span>
          </div>
        </div>
        <div className="reader-bar-right">
          <div className="progress-pill" title="Reading progress">
            <span style={{ width: `${Math.round((page / totalPages) * 100)}%` }} />
          </div>
          <div className="ctl-group" role="group" aria-label="Text size">
            <button className="icon-btn" onClick={() => setFontSize((f) => Math.max(15, f - 1))} aria-label="Decrease text size">A−</button>
            <button className="icon-btn" onClick={() => setFontSize((f) => Math.min(28, f + 1))} aria-label="Increase text size">A+</button>
          </div>
          <div className="ctl-group" role="group" aria-label="Reading theme">
            {THEMES.map((t) => (
              <button
                key={t.id}
                className={`icon-btn ${theme === t.id ? 'active' : ''}`}
                onClick={() => setTheme(t.id)}
                aria-pressed={theme === t.id}
                title={`${t.label} theme`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <button className={`icon-btn ${bookmarks.includes(page) ? 'active' : ''}`} onClick={toggleBookmark} title="Bookmark this page" aria-pressed={bookmarks.includes(page)}>
            {bookmarks.includes(page) ? '★' : '☆'}
          </button>
          <button className={`icon-btn ${saved ? 'active' : ''}`} onClick={toggleSave} title="Save document">
            {saved ? '♥' : '♡'}
          </button>
          <button className={`btn btn-ai btn-sm ${panelOpen ? '' : 'pulse'}`} onClick={() => setPanelOpen((v) => !v)}>
            ✦ AI
          </button>
        </div>
      </div>

      <div className={`reader-grid ${tocOpen ? 'toc-open' : ''} ${panelOpen ? 'panel-open' : ''}`}>
        <aside className="reader-toc" aria-label="Contents">
          <h3>Contents</h3>
          <ol>
            {pageNums.map((n) => (
              <li key={n}>
                <button className={`toc-item ${n === page ? 'active' : ''}`} onClick={() => { goPage(n); setTocOpen(false); }}>
                  <span>Page {n}</span>
                  <span className="toc-marks">
                    {bookmarks.includes(n) && <em title="Bookmarked">★</em>}
                    {highlights.some((h) => h.page === n) && <i title="Has highlights" />}
                  </span>
                </button>
              </li>
            ))}
          </ol>
          {doc.summary && (
            <div className="toc-summary">
              <h4><span className="spark">✦</span> One-line brief</h4>
              <p>{String(doc.summary.summary || '').split('\n')[0]}</p>
            </div>
          )}
        </aside>

        <section className="reader-stage">
          <article
            className="page-paper"
            ref={contentRef}
            onMouseUp={captureSelection}
            onTouchEnd={() => setTimeout(captureSelection, 10)}
            style={{ fontSize: `${fontSize}px` }}
          >
            <header className="page-head">
              <span className="page-kicker">{doc.title}</span>
              <span className="page-number">Page {page} / {totalPages}</span>
            </header>

            <div className="page-body">
              {blocks.map((block, i) => (
                <p key={i}>
                  {segmentText(block, pageHighlights).map((seg, j) =>
                    seg.color ? (
                      <mark key={j} className={`hl hl-${seg.color}`}>{seg.text}</mark>
                    ) : (
                      <span key={j}>{seg.text}</span>
                    )
                  )}
                </p>
              ))}
            </div>

            {locked && page === visiblePages && (
              <div className="paywall">
                <h3>This is the end of the free preview</h3>
                <p>
                  <strong>{doc.totalPages - visiblePages} more pages</strong> of “{doc.title}” are available to Plus members,
                  along with cited AI answers over the full text and unlimited AI actions.
                </p>
                <div className="paywall-actions">
                  <Link className="btn btn-primary" to="/plans">Unlock with Plus</Link>
                  {!user && <Link className="btn btn-secondary" to={`/login?next=/read/${doc.id}`}>Sign in</Link>}
                </div>
              </div>
            )}

            {pageHighlights.length > 0 && (
              <div className="page-highlights">
                <h4>Highlights on this page</h4>
                {pageHighlights.map((h) => (
                  <div key={h.id} className={`hl-row hl-row-${h.color}`}>
                    <span className={`hl-dot hl-${h.color}`} />
                    <span className="hl-quote">“{h.text.length > 140 ? `${h.text.slice(0, 140)}…` : h.text}”</span>
                    <button className="icon-btn small" title="Remove highlight" onClick={() => removeHighlight(h.id)}>✕</button>
                  </div>
                ))}
              </div>
            )}

            <footer className="page-foot">
              <button className="btn btn-secondary" disabled={page <= 1} onClick={() => goPage(page - 1)}>← Previous page</button>
              {locked && page === visiblePages ? (
                <Link className="btn btn-primary" to="/plans">Continue with Plus →</Link>
              ) : (
                <button className="btn btn-primary" disabled={page >= visiblePages} onClick={() => goPage(page + 1)}>Next page →</button>
              )}
            </footer>
          </article>

          <p className="reader-hint muted small">
            Tip: select any passage in the text to highlight it or ask the AI to simplify, explain, summarise or quiz you on it.
          </p>
        </section>

        <aside className="ai-panel" aria-label="AI reading companion">
          <div className="panel-head">
            <span className="panel-title"><span className="spark">✦</span> AI companion</span>
            <span className="muted small">
              {usageLimit !== null ? `${Math.max(0, usageLimit - usage)} of ${usageLimit} actions left today` : 'Unlimited AI · Plus'}
            </span>
          </div>

          <div className="panel-tabs" role="tablist">
            {[
              ['ask', 'Ask'],
              ['summary', 'Summary'],
              ['cards', 'Study'],
              ['explain', 'Passage'],
            ].map(([k, label]) => (
              <button key={k} role="tab" aria-selected={tab === k} className={`panel-tab ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>
                {label}
              </button>
            ))}
          </div>

          {gate && (
            <div className="gate-note">
              <strong>
                {gate.code === 'ai_quota' ? 'Daily AI actions used up' : gate.code === 'premium_locked' ? 'Plus document' : 'Sign in required'}
              </strong>
              <p>{gate.message}</p>
              {gate.code === 'auth_required' ? (
                <Link className="btn btn-primary btn-sm" to={`/login?next=/read/${doc.id}`}>Sign in</Link>
              ) : (
                <Link className="btn btn-primary btn-sm" to="/plans">Upgrade to Plus</Link>
              )}
            </div>
          )}

          {tab === 'ask' && (
            <div className="panel-body ask-pane">
              <div className="chat-log">
                {messages.length === 0 && (
                  <div className="chat-empty">
                    <p className="muted">
                      Ask anything about “{doc.title}”. Answers are grounded in the text and cite the page they came from.
                    </p>
                    <div className="suggestions">
                      {(doc.suggestedQuestions || ['What is the main idea of this document?', 'What are the key takeaways?', 'What action steps does it recommend?']).slice(0, 3).map((s) => (
                        <button key={s} className="suggestion" onClick={() => askQuestion(s)}>{s}</button>
                      ))}
                    </div>
                  </div>
                )}
                {messages.map((m, i) => (
                  <div key={i} className={`msg msg-${m.role}`}>
                    {m.role === 'assistant' && (
                      <div className="msg-meta">
                        <EngineBadge engine={m.engine} model={m.model} fallbackReason={m.fallbackReason} />
                      </div>
                    )}
                    <div className="msg-text">{m.content}</div>
                    {m.citations?.length > 0 && (
                      <div className="citations">
                        {m.citations.map((c, j) => (
                          <button key={j} className="citation" onClick={() => goPage(c.page)} title={c.snippet}>
                            p. {c.page} · {c.snippet?.slice(0, 46)}{c.snippet?.length > 46 ? '…' : ''}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
                {asking && <div className="msg msg-assistant"><div className="msg-text typing">Reading the document…</div></div>}
                <div ref={askEndRef} />
              </div>
              <form
                className="ask-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  askQuestion();
                }}
              >
                <input
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  placeholder={user ? 'Ask about this document…' : 'Sign in to ask AI…'}
                  aria-label="Ask a question about this document"
                />
                <button className="btn btn-ai btn-sm" type="submit" disabled={asking || question.trim().length < 3}>Ask</button>
              </form>
            </div>
          )}

          {tab === 'summary' && (
            <div className="panel-body">
              {doc.summary ? (
                <div className="panel-summary">
                  <div className="summary-head">
                    <EngineBadge engine={doc.summary.engine} model={doc.summary.model} fallbackReason={doc.summary.fallbackReason} />
                  </div>
                  <p className="summary-text">{doc.summary.summary}</p>
                  {doc.summary.keyPoints?.length > 0 && (
                    <>
                      <h4>Key points</h4>
                      <ul className="keypoints">
                        {doc.summary.keyPoints.map((k, i) => <li key={i}>{k}</li>)}
                      </ul>
                    </>
                  )}
                  {doc.summary.tags?.length > 0 && (
                    <div className="tag-row">
                      {doc.summary.tags.map((t) => <span key={t} className="chip chip-soft">#{t}</span>)}
                    </div>
                  )}
                  {!locked && (
                    <button className="btn btn-secondary btn-sm" onClick={generateSummary} disabled={summaryBusy}>
                      {summaryBusy ? 'Regenerating…' : 'Regenerate'}
                    </button>
                  )}
                </div>
              ) : (
                <div className="panel-empty">
                  <p className="muted">Generate a summary and key points for this document.</p>
                  <button className="btn btn-ai" onClick={generateSummary} disabled={summaryBusy}>
                    {summaryBusy ? 'Reading the document…' : '✦ Summarise this document'}
                  </button>
                </div>
              )}
            </div>
          )}

          {tab === 'cards' && (
            <div className="panel-body">
              {cards.busy ? (
                <Spinner label="Writing study cards…" />
              ) : cards.list.length === 0 ? (
                <div className="panel-empty">
                  <p className="muted">Turn this document into fill-in-the-blank study cards.</p>
                  <button className="btn btn-ai" onClick={() => loadCards(6)}>✦ Make study cards</button>
                </div>
              ) : (
                <>
                  <div className="cards-top">
                    <EngineBadge engine={cards.engine} model={cards.model} fallbackReason={cards.fallbackReason} />
                    <span className="muted small">Card {cards.index + 1} of {cards.list.length}</span>
                  </div>
                  <button
                    className={`flashcard ${cards.flipped ? 'flipped' : ''}`}
                    onClick={() => setCards((c) => ({ ...c, flipped: !c.flipped }))}
                    aria-label="Flip study card"
                  >
                    <span className="fc-face fc-front">
                      <span className="fc-kind">{cards.list[cards.index].kind || 'concept'}</span>
                      <strong>{cards.list[cards.index].question}</strong>
                      <span className="fc-hint">Click to reveal</span>
                    </span>
                    <span className="fc-face fc-back">
                      <span className="fc-kind">answer</span>
                      <strong>{cards.list[cards.index].answer}</strong>
                      <span className="fc-hint">Click to flip back</span>
                    </span>
                  </button>
                  <div className="cards-nav">
                    <button className="btn btn-secondary btn-sm" disabled={cards.index === 0} onClick={() => setCards((c) => ({ ...c, index: c.index - 1, flipped: false }))}>← Prev</button>
                    <button className="btn btn-secondary btn-sm" disabled={cards.index >= cards.list.length - 1} onClick={() => setCards((c) => ({ ...c, index: c.index + 1, flipped: false }))}>Next →</button>
                  </div>
                  <button className="btn btn-ghost btn-sm" onClick={() => loadCards(6)}>↻ New set of cards</button>
                </>
              )}
            </div>
          )}

          {tab === 'explain' && (
            <div className="panel-body">
              <div className="mode-row">
                {EXPLAIN_MODES.map((m) => (
                  <button
                    key={m.id}
                    className="chip-btn"
                    disabled={explain.busy === m.id}
                    onClick={() => {
                      const text = selection?.text || window.getSelection()?.toString().trim();
                      if (!text || text.length < 12) {
                        notify('Select a passage in the document first, then choose a mode.', 'info');
                        return;
                      }
                      runExplain(text, m.id);
                    }}
                  >
                    {explain.busy === m.id ? 'Working…' : m.label}
                  </button>
                ))}
              </div>
              {explain.items.length === 0 && !explain.busy ? (
                <div className="panel-empty">
                  <p className="muted">
                    Select a sentence or paragraph in the document, then pick <strong>Simplify</strong>, <strong>Explain</strong>,{' '}
                    <strong>Takeaways</strong> or <strong>Quiz me</strong>.
                  </p>
                </div>
              ) : (
                <div className="explain-list">
                  {explain.items.map((item) => (
                    <div key={item.id} className="explain-item">
                      <div className="explain-head">
                        <span className="chip chip-soft">{EXPLAIN_MODES.find((m) => m.id === item.mode)?.label || item.mode}</span>
                        <EngineBadge engine={item.engine} model={item.model} fallbackReason={item.fallbackReason} />
                      </div>
                      <blockquote className="explain-source">“{item.source.slice(0, 160)}{item.source.length > 160 ? '…' : ''}”</blockquote>
                      <div className="explain-output">{item.output}</div>
                      <div className="explain-actions">
                        <button
                          className="btn btn-ghost btn-sm"
                          onClick={() => {
                            setQuestion(`About this passage: “${item.source.slice(0, 220)}” — explain it in context.`);
                            setTab('ask');
                          }}
                        >
                          Ask a follow-up →
                        </button>
                        <button className="btn btn-ghost btn-sm" onClick={() => addHighlight(item.source)}>Highlight it</button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </aside>
      </div>

      {selection && (
        <div className="sel-toolbar" style={{ top: selection.top, left: selection.left }} onMouseDown={(e) => e.preventDefault()}>
          <div className="sel-colors">
            {HL_COLORS.map((c) => (
              <button key={c} className={`hl-swatch hl-${c}`} title={`Highlight ${c}`} aria-label={`Highlight ${c}`} onClick={() => addHighlight(selection.text, c)} />
            ))}
          </div>
          <span className="sel-divider" />
          {EXPLAIN_MODES.map((m) => (
            <button key={m.id} className="sel-btn" onClick={() => runExplain(selection.text, m.id)}>{m.label}</button>
          ))}
          <button
            className="sel-btn sel-ai"
            onClick={() => {
              setQuestion(`About this passage: “${selection.text.slice(0, 240)}” — ${'what does this mean in the document?'}`);
              setSelection(null);
              setTab('ask');
              setPanelOpen(true);
            }}
          >
            Ask AI
          </button>
        </div>
      )}
    </div>
  );
}
