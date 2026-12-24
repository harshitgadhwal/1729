import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Link, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { get, post, engineLabel } from './api.js';
import Home from './pages/Home.jsx';
import Library from './pages/Library.jsx';
import DocDetail from './pages/DocDetail.jsx';
import Reader from './pages/Reader.jsx';
import Upload from './pages/Upload.jsx';
import Account from './pages/Account.jsx';
import Plans from './pages/Plans.jsx';
import Auth from './pages/Auth.jsx';
import Admin from './pages/Admin.jsx';

export const SessionCtx = createContext({
  user: null,
  ai: null,
  limits: null,
  aiUsedToday: 0,
  loading: true,
  refresh: async () => {},
});

export const ToastCtx = createContext(() => {});

export function useSession() {
  return useContext(SessionCtx);
}
export function useToast() {
  return useContext(ToastCtx);
}

function Header() {
  const { user, ai } = useSession();
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();

  useEffect(() => {
    setMobileOpen(false);
    setMenuOpen(false);
  }, [location.pathname]);

  const submit = (e) => {
    e.preventDefault();
    nav(q.trim() ? `/library?q=${encodeURIComponent(q.trim())}` : '/library');
  };

  return (
    <header className="site-header">
      <div className="header-inner">
        <Link to="/" className="brand" aria-label="Infinishelf home">
          <span className="brand-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H19v15H6.5A2.5 2.5 0 0 0 4 20.5z" />
              <path d="M4 20.5A2.5 2.5 0 0 1 6.5 18H19v3H6.5" />
              <path d="M9.5 7.5h6M9.5 11h4" />
            </svg>
          </span>
          <span className="brand-name">Infinishelf</span>
        </Link>

        <form className="header-search" onSubmit={submit} role="search">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-3.5-3.5" />
          </svg>
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search documents, topics, authors"
            aria-label="Search documents"
          />
        </form>

        <nav className="header-nav" data-open={mobileOpen ? '1' : '0'}>
          <NavLink to="/" end>
            Discover
          </NavLink>
          <NavLink to="/library">Library</NavLink>
          <NavLink to="/upload">Upload</NavLink>
          <NavLink to="/plans">Plans</NavLink>
          {user?.role === 'admin' && <NavLink to="/admin">Admin</NavLink>}
        </nav>

        <div className="header-actions">
          {user ? (
            <div className="account-menu">
              <button className="account-button" onClick={() => setMenuOpen((v) => !v)} aria-expanded={menuOpen}>
                <span className="avatar" aria-hidden="true">{user.name.slice(0, 1).toUpperCase()}</span>
                <span className="account-name">{user.name}</span>
                {user.role === 'admin' && <span className="chip admin-chip">Admin</span>}
                {user.plan === 'plus' && <span className="chip chip-plus">Plus</span>}
              </button>
              {menuOpen && (
                <div className="menu-pop" role="menu">
                  <Link to="/account" role="menuitem">My library</Link>
                  {user.role === 'admin' && <Link to="/admin" role="menuitem">Admin console</Link>}
                  <Link to="/upload" role="menuitem">Upload a document</Link>
                  <Link to="/plans" role="menuitem">{user.plan === 'plus' ? 'Manage plan' : 'Upgrade to Plus'}</Link>
                  <button
                    role="menuitem"
                    onClick={async () => {
                      await post('/api/auth/logout');
                      window.location.href = '/';
                    }}
                  >
                    Sign out
                  </button>
                  <p className="menu-note">{engineLabel(ai?.engine, ai?.model)}</p>
                </div>
              )}
            </div>
          ) : (
            <>
              <Link className="btn btn-ghost btn-sm" to="/login">Sign in</Link>
              <Link className="btn btn-primary btn-sm" to="/signup">Join free</Link>
            </>
          )}
          <button className="nav-toggle" onClick={() => setMobileOpen((v) => !v)} aria-label="Toggle navigation">
            <span />
            <span />
          </button>
        </div>
      </div>
    </header>
  );
}

function Footer() {
  const { ai } = useSession();
  return (
    <footer className="site-footer">
      <div className="footer-inner">
        <div>
          <div className="brand brand-footer">
            <span className="brand-name">Infinishelf</span>
          </div>
          <p className="footer-tag">Read anything. Understand everything with an AI reading companion.</p>
        </div>
        <div className="footer-cols">
          <div>
            <h4>Read</h4>
            <Link to="/library">Browse library</Link>
            <Link to="/library?category=Fiction">Fiction</Link>
            <Link to="/library?category=Technology">Technology</Link>
          </div>
          <div>
            <h4>Create</h4>
            <Link to="/upload">Upload a document</Link>
            <Link to="/plans">Plans &amp; pricing</Link>
            <Link to="/account">My library</Link>
          </div>
          <div>
            <h4>AI engine</h4>
            <p className="footer-muted">{engineLabel(ai?.engine, ai?.model)}</p>
            <p className="footer-muted small">
              {ai?.engine === 'provider'
                ? 'Summaries, cited answers and study cards are generated by the configured model provider.'
                : 'No model provider key is configured, so on-device extractive AI answers. Add AI_API_KEY to enable generative answers.'}
            </p>
          </div>
        </div>
      </div>
      <div className="footer-bottom">
        <span>© {new Date().getFullYear()} Infinishelf</span>
        <span>Documents are original demo content · demo billing only</span>
      </div>
    </footer>
  );
}

export default function App() {
  const [session, setSession] = useState({ user: null, ai: null, limits: null, aiUsedToday: 0, loading: true });
  const [toasts, setToasts] = useState([]);

  const notify = useCallback((message, tone = 'info') => {
    const id = Math.random().toString(36).slice(2);
    setToasts((t) => [...t, { id, message, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4200);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const data = await get('/api/auth/me');
      setSession({ ...data, loading: false });
      return data;
    } catch {
      setSession((s) => ({ ...s, loading: false }));
      return null;
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const value = useMemo(() => ({ ...session, refresh }), [session, refresh]);

  return (
    <SessionCtx.Provider value={value}>
      <ToastCtx.Provider value={notify}>
        <div className="app-shell">
          <Header />
          <main className="app-main">
            <Routes>
              <Route path="/" element={<Home />} />
              <Route path="/library" element={<Library />} />
              <Route path="/doc/:id" element={<DocDetail />} />
              <Route path="/read/:id" element={<Reader />} />
              <Route path="/upload" element={<Upload />} />
              <Route path="/account" element={<Account />} />
              <Route path="/plans" element={<Plans />} />
              <Route path="/admin" element={<Admin />} />
              <Route path="/login" element={<Auth mode="login" />} />
              <Route path="/signup" element={<Auth mode="signup" />} />
              <Route path="*" element={<NotFound />} />
            </Routes>
          </main>
          <Footer />
          <div className="toast-stack" aria-live="polite">
            {toasts.map((t) => (
              <div key={t.id} className={`toast toast-${t.tone}`}>{t.message}</div>
            ))}
          </div>
        </div>
      </ToastCtx.Provider>
    </SessionCtx.Provider>
  );
}

function NotFound() {
  return (
    <div className="page narrow center-page">
      <h1>Page not found</h1>
      <p className="muted">The page you were looking for does not exist.</p>
      <Link className="btn btn-primary" to="/">Back to Discover</Link>
    </div>
  );
}
