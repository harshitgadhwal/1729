import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { get } from '../api.js';
import { BookCard, Empty, Spinner } from '../components/ui.jsx';

export default function Library() {
  const [params, setParams] = useSearchParams();
  const q = params.get('q') || '';
  const category = params.get('category') || 'All';
  const sort = params.get('sort') || 'relevance';
  const page = Number(params.get('page') || 1);
  const [data, setData] = useState(null);
  const [input, setInput] = useState(q);

  useEffect(() => setInput(q), [q]);

  useEffect(() => {
    setData(null);
    const sp = new URLSearchParams();
    if (q) sp.set('q', q);
    if (category && category !== 'All') sp.set('category', category);
    if (sort) sp.set('sort', sort);
    sp.set('page', String(page));
    get(`/api/catalog?${sp.toString()}`)
      .then(setData)
      .catch(() => setData({ documents: [], total: 0, categories: [], pages: 1 }));
  }, [q, category, sort, page]);

  const update = (next) => {
    const sp = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) {
      if (v === null || v === '' || v === 'All' || (k === 'page' && v === 1)) sp.delete(k);
      else sp.set(k, String(v));
    }
    if (!('page' in next)) sp.delete('page');
    setParams(sp);
  };

  const submit = (e) => {
    e.preventDefault();
    update({ q: input.trim(), page: 1 });
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>{q ? `Search results for “${q}”` : 'The library'}</h1>
          <p className="muted">
            {data ? `${data.total} document${data.total === 1 ? '' : 's'}${category !== 'All' ? ` in ${category}` : ''}` : 'Loading catalog…'}
          </p>
        </div>
        <div className="library-controls">
          <form onSubmit={submit} className="inline-search" role="search">
            <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Search titles, authors, topics and full text" aria-label="Search the library" />
            <button className="btn btn-primary btn-sm" type="submit">Search</button>
          </form>
          <select value={sort} onChange={(e) => update({ sort: e.target.value })} aria-label="Sort results">
            <option value="relevance">Best match</option>
            <option value="popular">Most read</option>
            <option value="newest">Newest</option>
            <option value="title">Title A–Z</option>
          </select>
        </div>
      </div>

      <div className="chip-row" role="tablist" aria-label="Categories">
        <button className={`chip-btn ${category === 'All' ? 'active' : ''}`} onClick={() => update({ category: 'All' })}>
          All <span className="chip-count">{data ? data.total : ''}</span>
        </button>
        {(data?.categories || []).map((c) => (
          <button
            key={c.name}
            className={`chip-btn ${category === c.name ? 'active' : ''}`}
            onClick={() => update({ category: c.name })}
          >
            {c.name} <span className="chip-count">{c.count}</span>
          </button>
        ))}
      </div>

      {!data ? (
        <Spinner label="Loading documents…" />
      ) : data.documents.length === 0 ? (
        <Empty title="No documents matched that search">
          <p className="muted">Try a different word, clear the category filter, or upload your own document.</p>
          <div className="empty-actions">
            <button className="btn btn-secondary" onClick={() => setParams(new URLSearchParams())}>Clear filters</button>
            <Link className="btn btn-primary" to="/upload">Upload a document</Link>
          </div>
        </Empty>
      ) : (
        <div className="grid grid-4">
          {data.documents.map((doc) => (
            <BookCard key={doc.id} doc={doc} />
          ))}
        </div>
      )}

      {data && data.pages > 1 && (
        <div className="pager">
          <button className="btn btn-secondary btn-sm" disabled={page <= 1} onClick={() => update({ page: page - 1 })}>← Previous</button>
          <span className="muted">Page {data.page} of {data.pages}</span>
          <button className="btn btn-secondary btn-sm" disabled={page >= data.pages} onClick={() => update({ page: page + 1 })}>Next →</button>
        </div>
      )}
    </div>
  );
}
