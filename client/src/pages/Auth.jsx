import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { post } from '../api.js';
import { useSession, useToast } from '../App.jsx';

const DEMO = [
  { label: 'Demo Plus reader', email: 'demo@infinishelf.ai', password: 'infinishelf123', hint: 'Every document unlocked, unlimited AI' },
  { label: 'Demo Free reader', email: 'free@infinishelf.ai', password: 'free1234', hint: '5 AI actions a day, page-1 previews of Plus titles' },
];

export default function Auth({ mode }) {
  const isLogin = mode === 'login';
  const [params] = useSearchParams();
  const next = params.get('next') || '/';
  const nav = useNavigate();
  const { refresh } = useSession();
  const notify = useToast();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const finish = async (user) => {
    await refresh();
    notify(`Welcome${user?.name ? `, ${user.name}` : ''}.`, 'success');
    nav(next, { replace: true });
  };

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = isLogin
        ? await post('/api/auth/login', { email: email.trim(), password })
        : await post('/api/auth/signup', { name: name.trim(), email: email.trim(), password });
      await finish(res.user);
    } catch (err) {
      setError(err.message || 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  const demoLogin = async (d) => {
    setError(null);
    setBusy(true);
    setEmail(d.email);
    setPassword(d.password);
    try {
      const res = await post('/api/auth/login', { email: d.email, password: d.password });
      await finish(res.user);
    } catch (err) {
      setError(err.message || 'Demo sign-in failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-card">
        <span className="eyebrow">Infinishelf</span>
        <h1>{isLogin ? 'Welcome back' : 'Start reading with AI'}</h1>
        <p className="muted">
          {isLogin
            ? 'Sign in to pick up where you left off, with your highlights and AI history intact.'
            : 'A free account unlocks AI summaries, cited answers, study cards, highlights and uploads.'}
        </p>

        <form className="auth-form" onSubmit={submit}>
          {!isLogin && (
            <label className="field">
              <span>Name</span>
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" maxLength={60} autoComplete="name" />
            </label>
          )}
          <label className="field">
            <span>Email</span>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              autoComplete="email"
              required
            />
          </label>
          <label className="field">
            <span>Password</span>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={isLogin ? 'Your password' : 'At least 8 characters'}
              autoComplete={isLogin ? 'current-password' : 'new-password'}
              minLength={8}
              required
            />
          </label>
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="btn btn-primary btn-lg btn-block" type="submit" disabled={busy}>
            {busy ? 'Please wait…' : isLogin ? 'Sign in' : 'Create my free account'}
          </button>
        </form>

        <p className="switch-line">
          {isLogin ? (
            <>New to Infinishelf? <Link to={`/signup?next=${encodeURIComponent(next)}`}>Create a free account</Link></>
          ) : (
            <>Already have an account? <Link to={`/login?next=${encodeURIComponent(next)}`}>Sign in</Link></>
          )}
        </p>

        <div className="auth-demo">
          <h2>Try a demo account</h2>
          {DEMO.map((d) => (
            <button key={d.email} className="demo-btn" onClick={() => demoLogin(d)} disabled={busy}>
              <strong>{d.label}</strong>
              <span className="muted small">{d.email} · {d.hint}</span>
            </button>
          ))}
          <p className="muted small">Demo accounts are preloaded with seeded reading history so recommendations and progress are visible immediately.</p>
        </div>
      </div>
    </div>
  );
}
