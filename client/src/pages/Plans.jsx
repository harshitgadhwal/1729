import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { post } from '../api.js';
import { useSession, useToast } from '../App.jsx';

const PLANS = [
  {
    id: 'free',
    name: 'Free',
    price: '$0',
    cadence: 'forever',
    blurb: 'Everything you need to start reading with an AI companion.',
    features: [
      'Free documents in full',
      '3-page preview of every Plus document',
      '5 AI actions per day (summaries, cited answers, study cards, passage help)',
      '3 uploads with automatic AI indexing',
      'Highlights, bookmarks and reading progress',
    ],
    cta: 'Create free account',
  },
  {
    id: 'plus',
    name: 'Plus',
    price: '$9',
    cadence: 'per month',
    featured: true,
    blurb: 'The whole library and unlimited AI — like a subscription to documents plus a reading tutor.',
    features: [
      'Every document in full, including Plus titles',
      'Unlimited AI actions: summaries, cited Q&A, passage simplify / explain / quiz, study cards',
      'Ask AI across the full text of any document',
      'Up to 50 uploads with automatic AI indexing',
      'Personalised AI discovery based on your shelf',
      'Cancel anytime',
    ],
    cta: 'Upgrade to Plus',
  },
  {
    id: 'plus-annual',
    name: 'Plus Annual',
    price: '$79',
    cadence: 'per year',
    blurb: 'Two months free compared with monthly Plus, billed once a year.',
    features: [
      'Everything in Plus',
      'One discounted payment per year',
      'Priority AI actions on large documents',
      'Early access to new AI reading tools',
    ],
    cta: 'Go annual',
  },
];

export default function Plans() {
  const { user, refresh } = useSession();
  const notify = useToast();
  const nav = useNavigate();
  const [busy, setBusy] = useState(null);

  const choose = async (plan) => {
    if (plan.id === 'free') {
      if (!user) return nav('/signup');
      return nav('/library');
    }
    if (!user) return nav('/signup?next=/plans');
    const label = plan.id === 'plus-annual' ? 'Plus (annual, demo billing)' : 'Plus (monthly, demo billing)';
    if (!window.confirm(`Demo checkout: activate ${label} without a real payment?`)) return;
    setBusy(plan.id);
    try {
      const res = await post('/api/subscription', { plan: 'plus' });
      notify(`${res.notice} ${plan.id === 'plus-annual' ? 'Annual billing is simulated.' : ''}`.trim(), 'success');
      await refresh();
      nav('/account');
    } catch (e) {
      notify(e.message, 'error');
    } finally {
      setBusy(null);
    }
  };

  const current = user?.plan === 'plus' ? 'plus' : 'free';

  return (
    <div className="page plans-page">
      <div className="plans-head">
        <span className="eyebrow">Plans &amp; pricing</span>
        <h1>Read more. Understand faster.</h1>
        <p className="muted">
          One subscription covers the whole document library and an AI companion that reads alongside you. No real payment is
          taken — checkout is a demo switch that flips your plan immediately.
        </p>
      </div>

      <div className="plans-grid">
        {PLANS.map((p) => {
          const isCurrent = (p.id === 'free' && current === 'free') || (p.id !== 'free' && current === 'plus');
          return (
            <div key={p.id} className={`plan ${p.featured ? 'plan-featured' : ''}`}>
              {p.featured && <span className="plan-flag">Most popular</span>}
              <h2>{p.name}</h2>
              <p className="plan-blurb">{p.blurb}</p>
              <div className="plan-price">
                <strong>{p.price}</strong>
                <span>{p.cadence}</span>
              </div>
              <ul className="plan-features">
                {p.features.map((f) => <li key={f}><span aria-hidden="true">✓</span> {f}</li>)}
              </ul>
              <button
                className={`btn ${p.featured ? 'btn-primary' : 'btn-secondary'} btn-block`}
                disabled={busy === p.id || (isCurrent && p.id !== 'free')}
                onClick={() => choose(p)}
              >
                {isCurrent
                  ? p.id === 'free' ? 'Your current plan' : 'You are on Plus'
                  : busy === p.id ? 'Working…' : p.cta}
              </button>
              {isCurrent && p.id === 'plus' && (
                <button className="btn btn-ghost btn-sm btn-block" onClick={() => nav('/account')}>
                  Manage in My library →
                </button>
              )}
            </div>
          );
        })}
      </div>

      <div className="plans-faq">
        <h2>How plans work</h2>
        <div className="grid grid-3">
          <div className="feature-card">
            <span className="feature-icon">✦</span>
            <h3>What counts as an AI action?</h3>
            <p>Each ask, passage simplify/explain/quiz, study-card generation and fresh summary counts once. Cached summaries are free.</p>
          </div>
          <div className="feature-card">
            <span className="feature-icon">◎</span>
            <h3>Why Plus documents?</h3>
            <p>Plus titles are longer works. Free readers get the first 3 pages; Plus unlocks every page and AI over the full text.</p>
          </div>
          <div className="feature-card">
            <span className="feature-icon">◈</span>
            <h3>Billing in this demo</h3>
            <p>Checkout activates instantly without a payment method. Switch back to Free any time from your library.</p>
          </div>
        </div>
      </div>

      <p className="plans-foot muted">
        Questions before upgrading? <Link to="/library" className="link-plain">Browse the library</Link> and try the AI tools on free documents first.
      </p>
    </div>
  );
}
