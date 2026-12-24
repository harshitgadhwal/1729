import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { get, post, del } from '../api.js';
import { useSession, useToast } from '../App.jsx';
import { BookCard, Spinner, Empty } from '../components/ui.jsx';

export default function Account() {
  const { user, refresh } = useSession();
  const notify = useToast();
  const nav = useNavigate();
  const [data, setData] = useState(null);
  const [tab, setTab] = useState('reading');
  const [busy, setBusy] = useState(false);

  const load = () => {
    get('/api/me')
      .then(setData)
      .catch((e) => notify(e.message, 'error'));
  };

  useEffect(() => {
    if (user) load();
    else setData(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, user?.plan]);

  if (!user) {
    return (
      <div className="page narrow center-page">
        <div className="auth-like-card">
          <h1>Your library</h1>
          <p className="muted">Sign in to see saved documents, reading progress, highlights and uploads.</p>
          <div className="detail-actions">
            <Link className="btn btn-primary" to="/login?next=/account">Sign in</Link>
            <Link className="btn btn-secondary" to="/signup?next=/account">Create a free account</Link>
          </div>
        </div>
      </div>
    );
  }

  const switchPlan = async (plan) => {
    if (plan === 'plus') {
      const ok = window.confirm('Demo checkout: unlock Plus without a payment. Continue?');
      if (!ok) return;
    }
    setBusy(true);
    try {
      const res = await post('/api/subscription', { plan });
      notify(res.notice, 'success');
      await refresh();
      load();
    } catch (e) {
      notify(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const removeUpload = async (doc) => {
    if (!window.confirm(`Remove “${doc.title}” from the library?`)) return;
    try {
      await del(`/api/docs/${doc.id}`);
      notify('Upload removed.', 'success');
      load();
      refresh().catch(() => {});
    } catch (e) {
      notify(e.message, 'error');
    }
  };

  const removeHighlight = async (id) => {
    try {
      await del(`/api/highlights/${id}`);
      load();
    } catch (e) {
      notify(e.message, 'error');
    }
  };

  if (!data) return <div className="page"><Spinner label="Loading your library…" /></div>;

  const { plan, stats } = data;
  const isPlus = plan.name === 'plus';
  const tabs = [
    ['reading', `Continue reading (${data.history.length})`],
    ['saved', `Saved (${data.saved.length})`],
    ['uploads', `Uploads (${data.uploads.length})`],
    ['highlights', `Highlights (${data.highlights.length})`],
  ];

  return (
    <div className="page account-page">
      <div className="account-head">
        <div className="account-identity">
          <span className="avatar avatar-lg" aria-hidden="true">{user.name.slice(0, 1).toUpperCase()}</span>
          <div>
            <h1>{user.name}</h1>
            <p className="muted">{user.email} · joined {new Date(user.createdAt).toLocaleDateString()}</p>
          </div>
        </div>
        <span className={`chip ${isPlus ? 'chip-plus' : 'chip-soft'}`}>{isPlus ? 'Plus member' : 'Free plan'}</span>
      </div>

      <div className="stats-row">
        <div className="stat-card"><strong>{stats.docsStarted}</strong><span>documents opened</span></div>
        <div className="stat-card"><strong>{stats.saved}</strong><span>saved</span></div>
        <div className="stat-card"><strong>{stats.highlights}</strong><span>highlights</span></div>
        <div className="stat-card"><strong>{stats.uploads}</strong><span>uploads</span></div>
      </div>

      <div className="plan-card">
        <div>
          <h2>{isPlus ? 'Plus plan' : 'Free plan'}</h2>
          <p className="muted">
            {isPlus
              ? 'Every document unlocked, unlimited AI actions and up to 50 uploads.'
              : `${plan.freeAiDaily} AI actions a day, 3 uploads, free documents with a page-1 preview of Plus titles.`}
          </p>
          <p className="small muted">
            AI actions used today: <strong>{plan.aiUsedToday}</strong>{isPlus ? ' (unlimited)' : ` of ${plan.freeAiDaily}`} ·
            Uploads: <strong>{plan.uploads}</strong> of {plan.uploadCap}
          </p>
        </div>
        <div className="plan-card-actions">
          {isPlus ? (
            <button className="btn btn-secondary" disabled={busy} onClick={() => switchPlan('free')}>Switch to Free</button>
          ) : (
            <button className="btn btn-primary" disabled={busy} onClick={() => switchPlan('plus')}>✦ Upgrade to Plus</button>
          )}
          <Link className="btn btn-ghost" to="/plans">Compare plans</Link>
        </div>
      </div>

      <div className="chip-row account-tabs" role="tablist">
        {tabs.map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={`chip-btn ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'reading' && (
        data.history.length === 0 ? (
          <Empty title="Nothing opened yet">
            <p className="muted">Find something to read and your progress shows up here.</p>
            <Link className="btn btn-primary" to="/library">Browse the library</Link>
          </Empty>
        ) : (
          <div className="row-list">
            {data.history.map((h) => (
              <div className="list-row" key={h.doc.id}>
                <div className="list-row-main">
                  <Link to={`/read/${h.doc.id}?page=${h.page}`} className="list-title">{h.doc.title}</Link>
                  <span className="muted small">{h.doc.author} · page {h.page} of {h.doc.pageCount}</span>
                </div>
                <div className="progress-track wide"><span style={{ width: `${h.percent}%` }} /></div>
                <Link className="btn btn-primary btn-sm" to={`/read/${h.doc.id}?page=${h.page}`}>Continue</Link>
              </div>
            ))}
          </div>
        )
      )}

      {tab === 'saved' && (
        data.saved.length === 0 ? (
          <Empty title="No saved documents">
            <p className="muted">Tap “Save to library” on any document to keep it here.</p>
            <Link className="btn btn-primary" to="/library">Browse the library</Link>
          </Empty>
        ) : (
          <div className="grid grid-4">
            {data.saved.map((doc) => <BookCard key={doc.id} doc={doc} />)}
          </div>
        )
      )}

      {tab === 'uploads' && (
        data.uploads.length === 0 ? (
          <Empty title="No uploads yet">
            <p className="muted">Upload a PDF or text file and Infinishelf will extract and analyse it.</p>
            <Link className="btn btn-primary" to="/upload">Upload a document</Link>
          </Empty>
        ) : (
          <div className="row-list">
            {data.uploads.map((doc) => (
              <div className="list-row" key={doc.id}>
                <div className="list-row-main">
                  <Link to={`/doc/${doc.id}`} className="list-title">{doc.title}</Link>
                  <span className="muted small">{doc.pageCount} pages · {doc.category} · {new Date(doc.createdAt).toLocaleDateString()}</span>
                </div>
                <div className="row-actions">
                  <Link className="btn btn-secondary btn-sm" to={`/read/${doc.id}`}>Read</Link>
                  <button className="btn btn-danger-ghost btn-sm" onClick={() => removeUpload(doc)}>Remove</button>
                </div>
              </div>
            ))}
          </div>
        )
      )}

      {tab === 'highlights' && (
        data.highlights.length === 0 ? (
          <Empty title="No highlights yet">
            <p className="muted">Select text in the reader and pick a colour to start a highlight collection.</p>
            <Link className="btn btn-primary" to="/library">Start reading</Link>
          </Empty>
        ) : (
          <div className="row-list">
            {data.highlights
              .slice()
              .reverse()
              .map((h) => (
                <div className="list-row" key={h.id}>
                  <div className="list-row-main">
                    <span className={`hl-dot hl-${h.color}`} />
                    <span className="hl-quote">“{h.text}”</span>
                    <span className="muted small">{h.docTitle} · page {h.page} · {new Date(h.createdAt).toLocaleDateString()}</span>
                  </div>
                  <div className="row-actions">
                    <Link className="btn btn-secondary btn-sm" to={`/read/${h.docId}?page=${h.page}`}>Open</Link>
                    <button className="btn btn-danger-ghost btn-sm" onClick={() => removeHighlight(h.id)}>Delete</button>
                  </div>
                </div>
              ))}
          </div>
        )
      )}
    </div>
  );
}
