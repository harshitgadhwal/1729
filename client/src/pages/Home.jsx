import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { get } from '../api.js';
import { useSession } from '../App.jsx';
import { BookCard, EngineBadge, Spinner } from '../components/ui.jsx';

const AI_FEATURES = [
  { icon: '✦', title: 'Instant summaries', body: 'A three-sentence brief and the key takeaways of any document, before you commit to reading it.' },
  { icon: '❝', title: 'Ask with citations', body: 'Questions answered from the text itself, with the page each answer came from.' },
  { icon: 'Aa', title: 'Explain this passage', body: 'Select any paragraph and get it in plain language, unpacked, bulleted, or turned into a quick quiz.' },
  { icon: '◈', title: 'Study cards', body: 'Fill-in-the-blank cards generated from the document so recall practice starts immediately.' },
  { icon: '◎', title: 'Smart discovery', body: 'Recommendations that read your shelf — categories, saves and highlights — not just what is trending.' },
];

export default function Home() {
  const nav = useNavigate();
  const { user, ai } = useSession();
  const [q, setQ] = useState('');
  const [discover, setDiscover] = useState(null);
  const [trending, setTrending] = useState(null);
  const [continueList, setContinueList] = useState([]);

  useEffect(() => {
    get('/api/discover').then(setDiscover).catch(() => setDiscover({ picks: [] }));
    get('/api/catalog?sort=popular').then((d) => setTrending(d.documents)).catch(() => setTrending([]));
  }, []);

  useEffect(() => {
    if (!user) {
      setContinueList([]);
      return;
    }
    get('/api/me')
      .then((d) => setContinueList(d.history.slice(0, 3)))
      .catch(() => {});
  }, [user]);

  const submit = (e) => {
    e.preventDefault();
    nav(q.trim() ? `/library?q=${encodeURIComponent(q.trim())}` : '/library');
  };

  return (
    <div className="home">
      <section className="hero">
        <div className="hero-copy">
          <span className="eyebrow">Documents + an AI reading companion</span>
          <h1>Read anything.<br />Understand everything.</h1>
          <p className="hero-sub">
            Infinishelf is a library of documents, essays and stories — with an AI that summarises what you open,
            answers questions with page citations, and turns what you read into study cards.
          </p>
          <form className="hero-search" onSubmit={submit} role="search">
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Try “focus”, “compounding”, “design”…"
              aria-label="Search the library"
            />
            <button className="btn btn-primary" type="submit">Search the library</button>
          </form>
          <div className="hero-actions">
            <Link className="btn btn-secondary" to="/signup">Create a free account</Link>
            <Link className="link-plain" to="/library">Browse all documents →</Link>
          </div>
          <p className="hero-note">
            Free plan: full access to free documents and 5 AI actions a day. Plus unlocks every document, unlimited AI
            and more uploads.
          </p>
        </div>
        <div className="hero-art" aria-hidden="true">
          <div className="hero-card hero-card-back">
            <span className="hc-tag">Ask AI</span>
            <p>“What does the document say about protecting the compounding engine?”</p>
            <span className="hc-cite">Answer · page 1</span>
          </div>
          <div className="hero-card hero-card-front">
            <span className="hc-tag">Summary</span>
            <h4>The Quiet Engine</h4>
            <p>Most outcomes that look sudden are the visible end of something slow — a system that kept multiplying without interruption.</p>
            <ul>
              <li>Positive rate, time, no interruption</li>
              <li>Audit what compounds against you</li>
            </ul>
            <span className="hc-engine"><EngineBadge engine={ai?.engine} model={ai?.model} /></span>
          </div>
        </div>
      </section>

      <section className="section">
        <div className="section-head">
          <div>
            <h2>Picked for you by AI</h2>
            <p className="section-sub">
              {discover?.personalized
                ? 'Based on what you have saved, opened and highlighted.'
                : 'Sign in and read a little — these picks will adapt to your shelf.'}
            </p>
          </div>
          {discover && <EngineBadge engine={discover.engine} model={discover.model} fallbackReason={discover.fallbackReason} />}
        </div>
        {!discover ? (
          <Spinner label="Choosing your next reads…" />
        ) : (
          <div className="grid grid-3">
            {discover.picks.map((p) => (
              <BookCard key={p.doc.id} doc={p.doc} reason={p.reason} />
            ))}
          </div>
        )}
      </section>

      {continueList.length > 0 && (
        <section className="section">
          <div className="section-head">
            <h2>Continue reading</h2>
            <Link className="link-plain" to="/account">My library →</Link>
          </div>
          <div className="continue-row">
            {continueList.map((h) => (
              <Link key={h.doc.id} to={`/read/${h.doc.id}?page=${h.page}`} className="continue-card">
                <div className="continue-top">
                  <strong>{h.doc.title}</strong>
                  <span className="muted small">page {h.page} of {h.doc.pageCount}</span>
                </div>
                <div className="progress-track"><span style={{ width: `${h.percent}%` }} /></div>
                <span className="continue-cta">Pick up on page {h.page} →</span>
              </Link>
            ))}
          </div>
        </section>
      )}

      <section className="section">
        <div className="section-head">
          <h2>Trending in the library</h2>
          <Link className="link-plain" to="/library">See everything →</Link>
        </div>
        {!trending ? (
          <Spinner />
        ) : (
          <div className="grid grid-4">
            {trending.slice(0, 8).map((doc) => (
              <BookCard key={doc.id} doc={doc} />
            ))}
          </div>
        )}
      </section>

      <section className="section ai-strip">
        <div className="section-head">
          <div>
            <h2>The AI reading companion</h2>
            <p className="section-sub">Five tools that work on every document you open — free documents included.</p>
          </div>
          <EngineBadge engine={ai?.engine} model={ai?.model} />
        </div>
        <div className="grid grid-5">
          {AI_FEATURES.map((f) => (
            <div className="feature-card" key={f.title}>
              <span className="feature-icon" aria-hidden="true">{f.icon}</span>
              <h3>{f.title}</h3>
              <p>{f.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="section cta-band">
        <div>
          <h2>Bring your own PDFs</h2>
          <p className="section-sub">
            Upload a PDF, Markdown or text file. Infinishelf extracts the pages, indexes them and generates the summary,
            key points and study cards automatically.
          </p>
        </div>
        <div className="cta-actions">
          <Link className="btn btn-primary" to="/upload">Upload a document</Link>
          <Link className="btn btn-secondary" to="/plans">Compare plans</Link>
        </div>
      </section>
    </div>
  );
}
