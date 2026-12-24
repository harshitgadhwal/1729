import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { uploadDocument, ApiError } from '../api.js';
import { useSession, useToast } from '../App.jsx';
import { EngineBadge } from '../components/ui.jsx';

const CATEGORIES = ['Business', 'Technology', 'Wellness', 'Science', 'Lifestyle', 'Fiction', 'Education', 'Other'];
const MAX_MB = 500;
const MAX_BYTES = MAX_MB * 1024 * 1024;
const MAX_FILES = 20;
const ALLOWED_FILE = /\.(pdf|txt|md|markdown|text)$/i;
const ALLOWED_MIME = /^(text\/|application\/pdf)/;

function formatSize(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(bytes >= 10 * 1024 * 1024 ? 0 : 1)} MB`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function titleFromName(name) {
  return name.replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' ').trim() || 'Untitled document';
}

function isAllowedFile(f) {
  return ALLOWED_FILE.test(f.name) || ALLOWED_MIME.test(f.type || '');
}

export default function Upload() {
  const { user, refresh } = useSession();
  const notify = useToast();
  const nav = useNavigate();
  const inputRef = useRef(null);
  const fileSeq = useRef(0);

  const [items, setItems] = useState([]);
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [category, setCategory] = useState('Other');
  const [dragOver, setDragOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(null);
  const [batchIndex, setBatchIndex] = useState(0);
  const [batchTotal, setBatchTotal] = useState(0);
  const [error, setError] = useState(null);
  const [results, setResults] = useState([]);

  if (!user) {
    return (
      <div className="page narrow center-page">
        <div className="auth-like-card">
          <h1>Sign in to upload</h1>
          <p className="muted">
            Uploads belong to your library, so Infinishelf needs an account. Create one free — the Free plan includes 3 uploads.
          </p>
          <div className="detail-actions">
            <Link className="btn btn-primary" to="/login?next=/upload">Sign in</Link>
            <Link className="btn btn-secondary" to="/signup?next=/upload">Create a free account</Link>
          </div>
        </div>
      </div>
    );
  }

  const addFiles = (fileList) => {
    if (busy) return;
    const incoming = Array.from(fileList || []);
    if (!incoming.length) return;

    const rejected = [];
    const valid = [];
    for (const f of incoming) {
      if (f.size > MAX_BYTES) {
        rejected.push(`${f.name} is larger than ${MAX_MB} MB`);
        continue;
      }
      if (!isAllowedFile(f)) {
        rejected.push(`${f.name} is not PDF, Markdown or text`);
        continue;
      }
      valid.push(f);
    }

    const room = Math.max(0, MAX_FILES - items.length);
    const accepted = valid.slice(0, room);
    if (valid.length > accepted.length) {
      rejected.push(`${valid.length - accepted.length} extra file(s) over the ${MAX_FILES}-file batch limit`);
    }
    if (!accepted.length) {
      setError(`Could not add files: ${rejected.join('; ')}.`);
      return;
    }

    setError(rejected.length ? `Skipped: ${rejected.join('; ')}.` : null);
    setResults([]);
    const added = accepted.map((f) => ({
      id: `upload-${++fileSeq.current}`,
      file: f,
      status: 'queued',
      progress: 0,
      error: null,
    }));
    setItems((prev) => [...prev, ...added]);
    if (items.length === 0 && added.length === 1 && !title.trim()) {
      setTitle(titleFromName(added[0].file.name));
    }
  };

  const removeItem = (id) => {
    if (busy) return;
    setItems((prev) => prev.filter((it) => it.id !== id));
  };

  const clearInput = (e) => {
    addFiles(e.target.files);
    e.target.value = '';
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!items.length) {
      setError('Choose at least one file to upload first.');
      return;
    }
    if (busy) return;

    const batch = items.slice();
    const isSingle = batch.length === 1;
    setBusy(true);
    setError(null);
    setResults([]);
    setBatchTotal(batch.length);
    setBatchIndex(0);

    let uploaded = 0;
    let failed = 0;
    for (let i = 0; i < batch.length; i += 1) {
      const entry = batch[i];
      setBatchIndex(i + 1);
      setProgress(0);
      setItems((prev) => prev.map((it) => (
        it.id === entry.id ? { ...it, status: 'uploading', progress: 0, error: null } : it
      )));
      try {
        const res = await uploadDocument(
          entry.file,
          {
            title: isSingle ? (title.trim() || titleFromName(entry.file.name)) : titleFromName(entry.file.name),
            author: author.trim() || user.name,
            category,
          },
          {
            onProgress: (pct) => {
              setProgress(pct);
              setItems((prev) => prev.map((it) => (
                it.id === entry.id ? { ...it, progress: pct } : it
              )));
            },
          }
        );
        uploaded += 1;
        setResults((prev) => [...prev, res]);
        setItems((prev) => prev.filter((it) => it.id !== entry.id));
      } catch (err) {
        failed += 1;
        const message = err instanceof ApiError ? err.message : 'Upload failed. Please try again.';
        setItems((prev) => prev.map((it) => (
          it.id === entry.id ? { ...it, status: 'error', progress: null, error: message } : it
        )));
      }
    }

    if (uploaded) {
      notify(
        uploaded === 1
          ? 'Uploaded, extracted and indexed by AI.'
          : `${uploaded} files uploaded, extracted and indexed by AI.`,
        'success'
      );
      refresh().catch(() => {});
    }
    if (failed) {
      notify(`${failed} file${failed === 1 ? '' : 's'} could not be uploaded.`, 'error');
    }
    setBusy(false);
    setProgress(null);
    setBatchTotal(0);
    setBatchIndex(0);
  };

  const buttonLabel = busy
    ? progress !== null && progress < 100
      ? batchTotal > 1
        ? `Uploading file ${batchIndex} of ${batchTotal}… ${progress}%`
        : `Uploading… ${progress}%`
      : batchTotal > 1
        ? `Extracting file ${batchIndex} of ${batchTotal} and running AI…`
        : 'Extracting text and running AI…'
    : items.length > 1
      ? `Upload ${items.length} files and analyse`
      : 'Upload and analyse';

  const ready = results.length === 1 ? results[0] : null;
  const latest = results[results.length - 1];

  return (
    <div className="page narrow upload-page">
      <div className="page-head">
        <div>
          <h1>Upload documents</h1>
          <p className="muted">
            PDF, Markdown or text. Add up to {MAX_FILES} files at once — Infinishelf extracts each document, then generates a
            summary, key points and topic tags so every file is immediately searchable, readable and askable.
          </p>
        </div>
      </div>

      {ready && (
        <div className="upload-result">
          <div className="upload-result-head">
            <h2>“{ready.doc.title}” is ready</h2>
            <EngineBadge engine={ready.summary?.engine} model={ready.summary?.model} />
          </div>
          <p className="muted small">
            {ready.doc.pageCount} page{ready.doc.pageCount === 1 ? '' : 's'} extracted · {ready.doc.minutes} min read
          </p>
          <p className="summary-text">{ready.summary?.summary}</p>
          {ready.summary?.keyPoints?.length > 0 && (
            <ul className="keypoints">
              {ready.summary.keyPoints.map((k, i) => <li key={i}>{k}</li>)}
            </ul>
          )}
          <div className="detail-actions">
            <Link className="btn btn-primary" to={`/read/${ready.doc.id}`}>Read it now →</Link>
            <Link className="btn btn-secondary" to={`/doc/${ready.doc.id}`}>Document details</Link>
            <Link className="btn btn-ghost" to="/library">Browse library</Link>
          </div>
        </div>
      )}

      {results.length > 1 && (
        <div className="upload-result">
          <div className="upload-result-head">
            <h2>{results.length} documents are ready</h2>
            <EngineBadge engine={latest?.summary?.engine} model={latest?.summary?.model} />
          </div>
          <p className="muted small">Each document is extracted, indexed and ready for highlights, questions and study cards.</p>
          <ul className="upload-result-list">
            {results.map((r) => (
              <li key={r.doc.id}>
                <div className="upload-result-info">
                  <strong>{r.doc.title}</strong>
                  <span className="muted small">
                    {r.doc.pageCount} page{r.doc.pageCount === 1 ? '' : 's'} · {r.doc.minutes} min read
                  </span>
                </div>
                <div className="upload-result-actions">
                  <Link className="btn btn-primary btn-sm" to={`/read/${r.doc.id}`}>Read →</Link>
                  <Link className="btn btn-ghost btn-sm" to={`/doc/${r.doc.id}`}>Details</Link>
                </div>
              </li>
            ))}
          </ul>
          <div className="detail-actions">
            <Link className="btn btn-secondary" to="/library">Browse library</Link>
            <Link className="btn btn-ghost" to="/account">See my uploads →</Link>
          </div>
        </div>
      )}

      <form className="upload-form" onSubmit={submit}>
        <div
          className={`dropzone ${dragOver ? 'dropzone-active' : ''} ${items.length ? 'has-file' : ''}`}
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => { e.preventDefault(); setDragOver(false); addFiles(e.dataTransfer.files); }}
          onClick={() => { if (!busy) inputRef.current?.click(); }}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && !busy) inputRef.current?.click(); }}
        >
          <input
            ref={inputRef}
            type="file"
            multiple
            accept=".pdf,.txt,.md,.markdown,text/plain,application/pdf"
            hidden
            disabled={busy}
            onChange={clearInput}
          />
          {items.length ? (
            <>
              <strong>{items.length === 1 ? items[0].file.name : `${items.length} files selected`}</strong>
              <span className="muted small">
                {items.length === 1
                  ? formatSize(items[0].file.size)
                  : `${formatSize(items.reduce((sum, it) => sum + it.file.size, 0))} total`}
                {' '}· click or drop to add more{items.length < MAX_FILES ? ` (up to ${MAX_FILES})` : ''}
              </span>
            </>
          ) : (
            <>
              <span className="dropzone-icon" aria-hidden="true">⇪</span>
              <strong>Drag files here, or click to browse</strong>
              <span className="muted small">
                PDF, .md or .txt up to {MAX_MB} MB each · select up to {MAX_FILES} files at once · large files upload in
                chunks automatically
              </span>
            </>
          )}
        </div>

        {items.length > 0 && (
          <div className="upload-queue" aria-label="Upload queue">
            <div className="upload-queue-head">
              <strong>{items.length} file{items.length === 1 ? '' : 's'} in queue</strong>
              <span className="muted small">
                {busy ? `Uploading ${batchIndex} of ${batchTotal} — one file at a time.` : 'Files upload one at a time in order.'}
              </span>
            </div>
            <ul className="upload-queue-list">
              {items.map((item) => (
                <li key={item.id} className={`upload-queue-item status-${item.status}`}>
                  <div className="upload-queue-info">
                    <strong>{item.file.name}</strong>
                    <span className="muted small">
                      {formatSize(item.file.size)}
                      {item.status === 'queued' && ' · queued'}
                      {item.status === 'uploading' && (item.progress < 100 ? ` · uploading ${item.progress}%` : ' · extracting and analysing')}
                      {item.status === 'error' && ' · failed'}
                    </span>
                  </div>
                  {item.status === 'uploading' && (
                    <span className="progress-pill">{item.progress < 100 ? `${item.progress}%` : 'AI'}</span>
                  )}
                  {item.status === 'queued' && !busy && (
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => removeItem(item.id)}>
                      Remove
                    </button>
                  )}
                  {item.status === 'error' && (
                    <>
                      <span className="form-error small" role="alert">{item.error}</span>
                      {!busy && (
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => removeItem(item.id)}>
                          Remove
                        </button>
                      )}
                    </>
                  )}
                  {item.status === 'uploading' && (
                    <div className="progress-track">
                      <span style={{ width: `${item.progress}%` }} />
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className={`form-grid ${items.length > 1 ? 'form-grid-bulk' : ''}`}>
          {items.length <= 1 && (
            <label className="field">
              <span>Title</span>
              <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Untitled document" maxLength={120} />
            </label>
          )}
          <label className="field">
            <span>Author</span>
            <input value={author} onChange={(e) => setAuthor(e.target.value)} placeholder={user.name} maxLength={80} />
          </label>
          <label className="field">
            <span>Category</span>
            <select value={category} onChange={(e) => setCategory(e.target.value)}>
              {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
        </div>
        {items.length > 1 && (
          <p className="muted small queue-note">
            Each document uses its filename as its title. The author and category above apply to every file in this batch.
          </p>
        )}

        {error && <p className="form-error">{error}</p>}

        <div className="form-actions">
          <button className="btn btn-primary btn-lg" type="submit" disabled={busy || !items.length}>
            {buttonLabel}
          </button>
          <span className="muted small">Uploads stay private to your account until you share the document link.</span>
        </div>
      </form>

      <div className="upload-tips">
        <h3>What happens after upload</h3>
        <ol>
          <li>Text is extracted page by page — PDFs are parsed with a real PDF text extractor.</li>
          <li>AI writes a summary, key points and topic tags for the whole document.</li>
          <li>You can read it, highlight it, ask cited questions and generate study cards straight away.</li>
        </ol>
        <button className="btn btn-ghost btn-sm" type="button" onClick={() => nav('/account')}>See my uploads →</button>
      </div>
    </div>
  );
}
