import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { get, post, patch, del, timeAgo, engineLabel } from '../api.js';
import { useSession, useToast } from '../App.jsx';

const splitPages = (text) =>
  String(text || '')
    .split(/\n\s*---\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);

const joinPages = (pages) => (pages || []).join('\n\n---\n\n');

function DocEditor({ initial, categories, onCancel, onSave, busy }) {
  const [form, setForm] = useState({
    title: initial?.title || '',
    author: initial?.author || '',
    category: initial?.category || 'Other',
    description: initial?.description || '',
    tags: (initial?.tags || []).join(', '),
    premium: !!initial?.premium,
    pagesText: initial ? joinPages(initial.pages) : '',
  });
  const [error, setError] = useState('');
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const submit = (e) => {
    e.preventDefault();
    const pages = splitPages(form.pagesText);
    if (form.title.trim().length < 2) return setError('Give the document a title.');
    if (!pages.length) return setError('Add some page content for the document.');
    setError('');
    onSave({
      title: form.title,
      author: form.author,
      category: form.category,
      description: form.description,
      tags: form.tags,
      premium: form.premium,
      pages,
    });
  };

  return (
    <form className="admin-panel admin-form" onSubmit={submit}>
      {error && <p className="form-error">{error}</p>}
      <div className="admin-form-grid">
        <label className="field">
          Title
          <input value={form.title} onChange={(e) => set('title', e.target.value)} placeholder="Document title" />
        </label>
        <label className="field">
          Author
          <input value={form.author} onChange={(e) => set('author', e.target.value)} placeholder="Author name" />
        </label>
        <label className="field">
          Category
          <select value={form.category} onChange={(e) => set('category', e.target.value)}>
            {categories.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </label>
        <label className="field">
          Tags (comma separated)
          <input value={form.tags} onChange={(e) => set('tags', e.target.value)} placeholder="focus, habits" />
        </label>
        <label className="field wide-field">
          Description
          <input value={form.description} onChange={(e) => set('description', e.target.value)} placeholder="Short blurb shown in the library" />
        </label>
        <label className="field wide-field">
          Pages (separate pages with a line containing ---)
          <textarea
            value={form.pagesText}
            onChange={(e) => set('pagesText', e.target.value)}
            placeholder={'Page one text...\n\n---\n\nPage two text...'}
            rows={10}
          />
        </label>
      </div>
      <div className="form-actions">
        <label className="admin-check">
          <input type="checkbox" checked={form.premium} onChange={(e) => set('premium', e.target.checked)} />
          Plus-only (premium) document
        </label>
        <button className="btn btn-primary btn-sm" type="submit" disabled={busy}>
          {initial ? 'Save changes' : 'Create document'}
        </button>
        <button className="btn btn-ghost btn-sm" type="button" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}

export default function Admin() {
  const { user, loading, refresh } = useSession();
  const notify = useToast();
  const [tab, setTab] = useState('overview');
  const [overview, setOverview] = useState(null);
  const [users, setUsers] = useState([]);
  const [docs, setDocs] = useState([]);
  const [categories, setCategories] = useState([]);
  const [loadError, setLoadError] = useState('');
  const [busyKey, setBusyKey] = useState('');
  const [pwFor, setPwFor] = useState(null);
  const [pwValue, setPwValue] = useState('');
  const [confirmDelUser, setConfirmDelUser] = useState(null);
  const [confirmDelDoc, setConfirmDelDoc] = useState(null);
  const [editDoc, setEditDoc] = useState(null);
  const [newDocOpen, setNewDocOpen] = useState(false);

  const isAdminUser = user?.role === 'admin';

  const reload = useCallback(async () => {
    try {
      const [o, u, d] = await Promise.all([get('/api/admin/overview'), get('/api/admin/users'), get('/api/admin/docs')]);
      setOverview(o);
      setUsers(u.users);
      setDocs(d.documents);
      setCategories(d.categories);
      setLoadError('');
    } catch (err) {
      setLoadError(err.message || 'Could not load admin data.');
    }
  }, []);

  useEffect(() => {
    if (isAdminUser) reload();
  }, [isAdminUser, reload]);

  const run = async (key, fn, okMessage) => {
    setBusyKey(key);
    try {
      await fn();
      await reload();
      await refresh();
      if (okMessage) notify(okMessage, 'success');
      return true;
    } catch (err) {
      notify(err.message || 'Action failed.', 'error');
      return false;
    } finally {
      setBusyKey('');
    }
  };

  if (loading) {
    return (
      <div className="page narrow center-page">
        <p className="muted">Loading the admin console…</p>
      </div>
    );
  }
  if (!user) {
    return (
      <div className="page narrow center-page">
        <h1>Admin console</h1>
        <p className="muted">Sign in with the administrator account to manage Infinishelf.</p>
        <Link className="btn btn-primary" to="/login">Sign in</Link>
      </div>
    );
  }
  if (!isAdminUser) {
    return (
      <div className="page narrow center-page">
        <h1>Administrator access required</h1>
        <p className="muted">Your account does not have administrator permissions.</p>
        <Link className="btn btn-primary" to="/">Back to Discover</Link>
      </div>
    );
  }

  const stats = overview?.stats || null;
  const adminCount = users.filter((u) => u.role === 'admin').length;
  const busy = busyKey !== '';

  const setPlan = (u, plan) =>
    run(`plan-${u.id}`, () => patch(`/api/admin/users/${u.id}`, { plan }), `${u.name} is now on the ${plan === 'plus' ? 'Plus' : 'Free'} plan.`);

  const toggleRole = (u) =>
    run(
      `role-${u.id}`,
      () => patch(`/api/admin/users/${u.id}`, { role: u.role === 'admin' ? 'user' : 'admin' }),
      u.role === 'admin' ? `${u.name} is no longer an administrator.` : `${u.name} is now an administrator.`
    );

  const resetAi = (u) => run(`ai-${u.id}`, () => patch(`/api/admin/users/${u.id}`, { resetAiUsage: true }), `AI usage reset for ${u.name}.`);

  const submitPassword = async (e, u) => {
    e.preventDefault();
    if (pwValue.length < 8) {
      notify('Password must be at least 8 characters.', 'error');
      return;
    }
    const ok = await run(`pw-${u.id}`, () => post(`/api/admin/users/${u.id}/password`, { password: pwValue }), `Password updated for ${u.email}.`);
    if (ok) {
      setPwFor(null);
      setPwValue('');
    }
  };

  const removeUser = async (u) => {
    const ok = await run(`deluser-${u.id}`, () => del(`/api/admin/users/${u.id}`), `Deleted ${u.email} and their uploads.`);
    if (ok) setConfirmDelUser(null);
  };

  const saveDoc = async (payload, id) => {
    const ok = await run(
      `docsave-${id || 'new'}`,
      () => (id ? patch(`/api/admin/docs/${id}`, payload) : post('/api/admin/docs', payload)),
      id ? 'Document updated.' : 'Document created.'
    );
    if (ok) {
      setEditDoc(null);
      setNewDocOpen(false);
    }
  };

  const removeDoc = async (d) => {
    const ok = await run(`docdel-${d.id}`, () => del(`/api/admin/docs/${d.id}`), `Deleted "${d.title}".`);
    if (ok) setConfirmDelDoc(null);
  };

  return (
    <div className="page admin-page">
      <div className="account-head">
        <div>
          <span className="eyebrow">Site administration</span>
          <h1>Admin console</h1>
          <p className="muted">
            Signed in as {user.email} · full control over users, plans, and the document library.
          </p>
        </div>
        <div className="plan-card-actions">
          <button className="btn btn-ghost btn-sm" onClick={reload} disabled={busy}>Refresh data</button>
        </div>
      </div>

      <div className="panel-tabs admin-tabs" role="tablist">
        {[
          ['overview', 'Overview'],
          ['users', `Users (${users.length})`],
          ['documents', `Documents (${docs.length})`],
        ].map(([key, label]) => (
          <button
            key={key}
            role="tab"
            aria-selected={tab === key}
            className={`panel-tab ${tab === key ? 'active' : ''}`}
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </div>

      {loadError && <p className="form-error">{loadError}</p>}
      {!overview && !loadError && <p className="muted">Loading…</p>}

      {overview && stats && tab === 'overview' && (
        <>
          <div className="admin-stats">
            <div className="stat-card"><strong>{stats.users}</strong><span>Users ({stats.admins} admin · {stats.plusUsers} Plus)</span></div>
            <div className="stat-card"><strong>{stats.documents}</strong><span>Documents ({stats.premiumDocs} premium · {stats.uploadedDocs} uploaded)</span></div>
            <div className="stat-card"><strong>{stats.views}</strong><span>Document views</span></div>
            <div className="stat-card"><strong>{stats.reads}</strong><span>Reading sessions</span></div>
            <div className="stat-card"><strong>{stats.aiActionsToday}</strong><span>AI actions today</span></div>
            <div className="stat-card"><strong>{stats.saves}</strong><span>Saved documents</span></div>
            <div className="stat-card"><strong>{stats.highlights}</strong><span>Highlights</span></div>
            <div className="stat-card"><strong>{stats.totalPages}</strong><span>Indexed pages</span></div>
          </div>

          <div className="admin-panel">
            <h2>AI engine &amp; plan limits</h2>
            <div className="admin-kv">
              <span>Engine: <strong>{engineLabel(overview.ai?.engine, overview.ai?.model)}</strong></span>
              <span>Free AI actions / day: <strong>{overview.limits.freeAiDaily}</strong></span>
              <span>Free uploads: <strong>{overview.limits.freeUploads}</strong></span>
              <span>Plus uploads: <strong>{overview.limits.plusUploads}</strong></span>
              <span>Free preview pages: <strong>{overview.limits.previewPages}</strong></span>
              <span>Total AI actions: <strong>{stats.aiActionsTotal}</strong></span>
              <span>Active sessions: <strong>{stats.sessions}</strong></span>
            </div>
          </div>

          <div className="admin-grid-2">
            <div className="admin-panel">
              <h2>Newest users</h2>
              <div className="row-list">
                {overview.recentUsers.map((u) => (
                  <div className="list-row" key={u.id}>
                    <span className="avatar" aria-hidden="true">{u.name.slice(0, 1).toUpperCase()}</span>
                    <div className="list-row-main">
                      <span className="list-title">{u.name}</span>
                      <span className="muted small">
                        {u.email} · {u.plan === 'plus' ? 'Plus' : 'Free'} · {u.role === 'admin' ? 'Admin' : 'User'} · joined {timeAgo(u.createdAt)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
            <div className="admin-panel">
              <h2>Most viewed documents</h2>
              <div className="row-list">
                {overview.topDocs.map((d) => (
                  <div className="list-row" key={d.id}>
                    <div className="list-row-main">
                      <Link className="list-title" to={`/doc/${d.id}`}>{d.title}</Link>
                      <span className="muted small">
                        {d.author} · {d.stats?.views || 0} views · {d.stats?.reads || 0} reads{d.premium ? ' · Premium' : ''}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </>
      )}

      {overview && tab === 'users' && (
        <div className="row-list">
          {users.map((u) => {
            const self = u.id === user.id;
            const roleLocked = self || (u.role === 'admin' && adminCount <= 1);
            return (
              <div className="list-row admin-row" key={u.id}>
                <span className="avatar" aria-hidden="true">{u.name.slice(0, 1).toUpperCase()}</span>
                <div className="list-row-main">
                  <div className="admin-meta">
                    <span className="list-title">{u.name}</span>
                    {self && <span className="chip chip-soft">You</span>}
                    <span className={`chip ${u.role === 'admin' ? 'admin-chip' : 'chip-soft'}`}>{u.role === 'admin' ? 'Admin' : 'User'}</span>
                    <span className={`chip ${u.plan === 'plus' ? 'chip-plus' : 'chip-soft'}`}>{u.plan === 'plus' ? 'Plus' : 'Free'}</span>
                  </div>
                  <p className="muted small admin-line">
                    {u.email} · joined {timeAgo(u.createdAt)} · uploads {u.uploads} · saved {u.saved} · highlights {u.highlights} · reading progress {u.progress} · AI today {u.aiUsedToday}
                  </p>
                  {pwFor === u.id && (
                    <form className="admin-inline-form" onSubmit={(e) => submitPassword(e, u)}>
                      <input
                        type="password"
                        value={pwValue}
                        onChange={(e) => setPwValue(e.target.value)}
                        placeholder="New password (min 8 characters)"
                        aria-label={`New password for ${u.email}`}
                        autoComplete="new-password"
                      />
                      <button className="btn btn-primary btn-sm" type="submit" disabled={busy}>Save password</button>
                      <button className="btn btn-ghost btn-sm" type="button" disabled={busy} onClick={() => { setPwFor(null); setPwValue(''); }}>
                        Cancel
                      </button>
                    </form>
                  )}
                </div>
                <div className="row-actions admin-actions">
                  <select
                    aria-label={`Plan for ${u.email}`}
                    value={u.plan === 'plus' ? 'plus' : 'free'}
                    onChange={(e) => setPlan(u, e.target.value)}
                    disabled={busy}
                  >
                    <option value="free">Free plan</option>
                    <option value="plus">Plus plan</option>
                  </select>
                  <button
                    className="btn btn-ghost btn-sm"
                    aria-label={`${u.role === 'admin' ? 'Demote' : 'Promote'} ${u.email}`}
                    onClick={() => toggleRole(u)}
                    disabled={busy || roleLocked}
                    title={self ? "You can't change your own role." : undefined}
                  >
                    {u.role === 'admin' ? 'Make user' : 'Make admin'}
                  </button>
                  <button
                    className="btn btn-ghost btn-sm"
                    aria-label={`Reset password for ${u.email}`}
                    onClick={() => {
                      setPwFor(pwFor === u.id ? null : u.id);
                      setPwValue('');
                    }}
                    disabled={busy}
                  >
                    Reset password
                  </button>
                  <button
                    className="btn btn-ghost btn-sm"
                    aria-label={`Reset AI usage for ${u.email}`}
                    onClick={() => resetAi(u)}
                    disabled={busy}
                  >
                    Reset AI usage
                  </button>
                  {confirmDelUser === u.id ? (
                    <button
                      className="btn btn-danger-ghost btn-sm"
                      aria-label={`Confirm delete ${u.email}`}
                      onClick={() => removeUser(u)}
                      disabled={busy}
                    >
                      Confirm delete
                    </button>
                  ) : (
                    <button
                      className="btn btn-danger-ghost btn-sm"
                      aria-label={`Delete ${u.email}`}
                      onClick={() => setConfirmDelUser(u.id)}
                      disabled={busy || self}
                      title={self ? "You can't delete your own account." : undefined}
                    >
                      Delete
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {overview && tab === 'documents' && (
        <>
          <div className="admin-toolbar">
            <button
              className="btn btn-primary btn-sm"
              onClick={() => {
                setNewDocOpen((v) => !v);
                setEditDoc(null);
              }}
              disabled={busy}
            >
              {newDocOpen ? 'Close editor' : 'New document'}
            </button>
            <span className="muted small">
              {docs.length} documents · {docs.filter((d) => d.premium).length} premium · {docs.filter((d) => d.uploadedByEmail).length} user uploads
            </span>
          </div>
          {newDocOpen && (
            <DocEditor
              categories={categories}
              busy={busy}
              onCancel={() => setNewDocOpen(false)}
              onSave={(payload) => saveDoc(payload)}
            />
          )}
          <div className="row-list">
            {docs.map((d) => (
              <div className="list-row admin-row" key={d.id}>
                <div className="list-row-main">
                  <div className="admin-meta">
                    <Link className="list-title" to={`/doc/${d.id}`}>{d.title}</Link>
                    {d.premium && <span className="chip chip-plus">Premium</span>}
                    {d.uploadedByEmail && <span className="chip chip-soft">Uploaded</span>}
                    {d.sourceKind === 'admin' && <span className="chip chip-soft">Admin-authored</span>}
                  </div>
                  <p className="muted small admin-line">
                    {d.author} · {d.category} · {d.pageCount} pages · {d.wordCount} words · {d.stats?.views || 0} views · {d.stats?.reads || 0} reads
                    {d.uploadedByEmail ? ` · by ${d.uploadedByEmail}` : ' · seed library'}
                  </p>
                </div>
                <div className="row-actions admin-actions">
                  <button
                    className="btn btn-ghost btn-sm"
                    aria-label={`Edit ${d.title}`}
                    onClick={() => {
                      setNewDocOpen(false);
                      setEditDoc(editDoc?.id === d.id ? null : d);
                    }}
                    disabled={busy}
                  >
                    Edit
                  </button>
                  {confirmDelDoc === d.id ? (
                    <button
                      className="btn btn-danger-ghost btn-sm"
                      aria-label={`Confirm delete ${d.title}`}
                      onClick={() => removeDoc(d)}
                      disabled={busy}
                    >
                      Confirm delete
                    </button>
                  ) : (
                    <button
                      className="btn btn-danger-ghost btn-sm"
                      aria-label={`Delete ${d.title}`}
                      onClick={() => setConfirmDelDoc(d.id)}
                      disabled={busy}
                    >
                      Delete
                    </button>
                  )}
                </div>
                {editDoc?.id === d.id && (
                  <DocEditor
                    initial={editDoc}
                    categories={categories}
                    busy={busy}
                    onCancel={() => setEditDoc(null)}
                    onSave={(payload) => saveDoc(payload, editDoc.id)}
                  />
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
