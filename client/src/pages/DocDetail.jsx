import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { get, post, del, ApiError } from '../api.js';
import { useSession, useToast } from '../App.jsx';
import { BookCard, DocCover, EngineBadge, Spinner } from '../components/ui.jsx';

export default function DocDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const { user, refresh } = useSession();
  const notify = useToast();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [summaryBusy, setSummaryBusy] = useState(false);
  const [gate, setGate] = useState(null);

  useEffect(() => {
    let alive = true;
    setData(null);
    setError(null);
    setGate(null);
    get(`/api/docs/${id}`)
      .then((d) => alive && setData(d))
      .catch((e) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [id, user?.id, user?.plan]);

  if (error) {
    return (
      <div className="page narrow center-page">
        <h1>Document unavailable</h1>
        <p className="muted">{error}</p>
        <Link className="btn btn-primary" to="/library">Back to the library</Link>
      </div>
    );
  }
  if (!data) return <div className="page"><Spinner label="Opening document…" /></div>;

  const { doc, userState, related } = data;
  const locked = doc.locked;
  const summary = doc.summary;
  const readHref = `/read/${doc.id}${userState.progress?.page ? `?page=${userState.progress.page}` : ''}`;

  const requireLogin = () => {
    if (user) return true;
    notify('Create a free account to save documents to your library.', 'info');
    nav('/login?next=/doc/' + doc.id);
    return false;
  };

  const toggleSave = async () => {
    if (!requireLogin()) return;
    try {
      const res = await post(`/api/docs/${doc.id}/save`);
      setData((d) => ({ ...d, userState: { ...d.userState, saved: res.saved } }));
      notify(res.saved ? 'Saved to your library.' : 'Removed from your library.', 'success');
    } catch (e) {
      notify(e.message, 'error');
    }
  };

  const generateSummary = async () => {
    if (!user) {
      notify('Sign in to use AI reading tools.', 'info');
      nav('/login?next=/doc/' + doc.id);
      return;
    }
    setSummaryBusy(true);
    setGate(null);
    try {
      const res = await post(`/api/docs/${doc.id}/summary`);
      setData((d) => ({ ...d, doc: { ...d.doc, summary: res } }));
      refresh();
    } catch (e) {
      if (e instanceof ApiError && ['ai_quota', 'premium_locked', 'auth_required'].includes(e.code)) {
        setGate({ code: e.code, message: e.message });
      } else {
        notify(e.message, 'error');
      }
    } finally {
      setSummaryBusy(false);
    }
  };

  const removeUpload = async () => {
    if (!window.confirm('Remove this upload from the library? This cannot be undone.')) return;
    try {
      await del(`/api/docs/${doc.id}`);
      notify('Document removed.', 'success');
      nav('/account');
    } catch (e) {
      notify(e.message, 'error');
    }
  };

  return (
    <div className="page detail-page">
      <nav className="crumbs" aria-label="Breadcrumb">
        <Link to="/library">Library</Link>
        <span>/</span>
        <Link to={`/library?category=${encodeURIComponent(doc.category)}`}>{doc.category}</Link>
        <span>/</span>
        <span className="crumb-current">{doc.title}</span>
      </nav>

      <div className="detail-head">
        <DocCover doc={doc} size="lg" />
        <div className="detail-info">
          <div className="detail-chips">
            <span className="chip">{doc.category}</span>
            {doc.premium && <span className="chip chip-plus">Plus document</span>}
            {doc.uploadedBy && <span className="chip chip-soft">Uploaded by you</span>}
          </div>
          <h1>{doc.title}</h1>
          <p className="detail-author">by {doc.author}</p>
          <p className="detail-desc">{doc.description}</p>
          <div className="detail-meta">
            <span>{doc.pageCount} pages</span>
            <span>·</span>
            <span>{doc.minutes} min read</span>
            <span>·</span>
            <span>{doc.stats?.views || 0} views</span>
            {doc.tags?.length > 0 && (
              <>
                <span>·</span>
                <span className="tag-line">{doc.tags.slice(0, 4).map((t) => `#${t}`).join('  ')}</span>
              </>
            )}
          </div>

          {userState.progress && (
            <div className="resume-box">
              <div className="progress-track"><span style={{ width: `${Math.round((userState.progress.page / doc.totalPages) * 100)}%` }} /></div>
              <span className="muted small">You left off on page {userState.progress.page} of {doc.totalPages}</span>
            </div>
          )}

          <div className="detail-actions">
            <Link className="btn btn-primary btn-lg" to={readHref}>
              {userState.progress ? `Continue reading · p. ${userState.progress.page}` : locked ? 'Read free preview' : 'Read now'}
            </Link>
            <button className="btn btn-secondary" onClick={toggleSave}>
              {userState.saved ? '✓ Saved' : '＋ Save to library'}
            </button>
            {locked && <Link className="btn btn-ghost" to="/plans">Unlock full document →</Link>}
            {userState.isOwner && (
              <button className="btn btn-danger-ghost" onClick={removeUpload}>Remove upload</button>
            )}
          </div>
          {locked && (
            <p className="muted small">
              Free preview: {doc.previewPages === 1 ? 'page 1' : `pages 1–${doc.previewPages}`} of {doc.totalPages}. Plus
              readers get every page plus AI tools over the full text.
            </p>
          )}
        </div>
      </div>

      <section className="detail-ai">
        <div className="section-head">
          <div>
            <h2><span className="spark">✦</span> AI brief</h2>
            <p className="section-sub">Generated from this document — a short summary, the key points and topic tags.</p>
          </div>
          {summary && <EngineBadge engine={summary.engine} model={summary.model} fallbackReason={summary.fallbackReason} />}
        </div>

        {summary ? (
          <div className="ai-brief">
            <p className="ai-summary-text">{summary.summary}</p>
            {summary.keyPoints?.length > 0 && (
              <div className="ai-keypoints">
                <h3>Key points</h3>
                <ul>
                  {summary.keyPoints.map((k, i) => <li key={i}>{k}</li>)}
                </ul>
              </div>
            )}
            <div className="ai-actions">
              <Link className="btn btn-primary" to={`${readHref}${readHref.includes('?') ? '&' : '?'}ai=ask`}>Ask AI about this document →</Link>
              <Link className="btn btn-secondary" to={`${readHref}${readHref.includes('?') ? '&' : '?'}ai=cards`}>Make study cards</Link>
            </div>
          </div>
        ) : (
          <div className="ai-brief ai-brief-empty">
            <p className="muted">
              No AI brief has been generated for this document yet. It takes a few seconds and covers the whole text.
            </p>
            <button className="btn btn-primary" onClick={generateSummary} disabled={summaryBusy}>
              {summaryBusy ? 'Reading the document…' : '✦ Generate AI summary'}
            </button>
          </div>
        )}

        {gate && (
          <div className="gate-note">
            <strong>{gate.code === 'ai_quota' ? 'Daily AI actions used up' : gate.code === 'premium_locked' ? 'Plus document' : 'Sign in required'}</strong>
            <p>{gate.message}</p>
            {gate.code === 'ai_quota' || gate.code === 'premium_locked' ? (
              <Link className="btn btn-primary btn-sm" to="/plans">See Plus</Link>
            ) : (
              <Link className="btn btn-primary btn-sm" to={`/login?next=/doc/${doc.id}`}>Sign in</Link>
            )}
          </div>
        )}
      </section>

      <section className="section">
        <div className="section-head">
          <h2>How to read this with AI</h2>
        </div>
        <div className="grid grid-3">
          <div className="feature-card">
            <span className="feature-icon">❝</span>
            <h3>Highlight to ask</h3>
            <p>Select any sentence in the reader and choose Simplify, Explain, Takeaways or Quiz — the AI works on exactly that passage.</p>
          </div>
          <div className="feature-card">
            <span className="feature-icon">◎</span>
            <h3>Cited answers</h3>
            <p>Ask a question in the reader and every answer points back to the page it came from.</p>
          </div>
          <div className="feature-card">
            <span className="feature-icon">◈</span>
            <h3>Study cards</h3>
            <p>Turn the document into fill-in-the-blank cards and quiz yourself after each chapter.</p>
          </div>
        </div>
      </section>

      {related?.length > 0 && (
        <section className="section">
          <div className="section-head">
            <h2>More in {doc.category}</h2>
            <Link className="link-plain" to={`/library?category=${encodeURIComponent(doc.category)}`}>Browse category →</Link>
          </div>
          <div className="grid grid-3">
            {related.map((r) => <BookCard key={r.id} doc={r} />)}
          </div>
        </section>
      )}
    </div>
  );
}
