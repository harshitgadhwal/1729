import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { uploadDocument, ApiError } from '../api.js';
import { useSession, useToast } from '../App.jsx';
import { EngineBadge } from '../components/ui.jsx';

const CATEGORIES = ['Business', 'Technology', 'Wellness', 'Science', 'Lifestyle', 'Fiction', 'Education', 'Other'];
const MAX_MB = 500;
const MAX_BYTES = MAX_MB * 1024 * 1024;

function formatSize(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(bytes >= 10 * 1024 * 1024 ? 0 : 1)} MB`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export default function Upload() {
  const { user, refresh } = useSession();
  const notify = useToast();
  const nav = useNavigate();
  const inputRef = useRef(null);

  const [file, setFile] = useState(null);
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [category, setCategory] = useState('Other');
  const [dragOver, setDragOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);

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

  const pickFile = (f) => {
    if (!f) return;
    if (f.size > MAX_BYTES) {
      setError(`That file is larger than the ${MAX_MB} MB limit.`);
      return;
    }
    const allowed = /\.(pdf|txt|md|markdown|text)$/i.test(f.name) || /^(text\/|application\/pdf)/.test(f.type || '');
    if (!allowed) {
      setError('Supported formats: PDF, Markdown (.md) and plain text (.txt).');
      return;
    }
    setError(null);
    setResult(null);
    setFile(f);
    if (!title) setTitle(f.name.replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' '));
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!file) {
      setError('Choose a file to upload first.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      setProgress(0);
      const res = await uploadDocument(
        file,
        { title: title.trim(), author: author.trim() || user.name, category },
        { onProgress: (pct) => setProgress(pct) }
      );
      setResult(res);
      setFile(null);
      notify('Uploaded, extracted and indexed by AI.', 'success');
      refresh().catch(() => {});
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Upload failed. Please try again.');
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  return (
    <div className="page narrow upload-page">
      <div className="page-head">
        <div>
          <h1>Upload a document</h1>
          <p className="muted">
            PDF, Markdown or text. Infinishelf extracts the pages, then generates a summary, key points and topic tags — so the
            document is immediately searchable, readable and askable.
          </p>
        </div>
      </div>

      {result && (
        <div className="upload-result">
          <div className="upload-result-head">
            <h2>“{result.doc.title}” is ready</h2>
            <EngineBadge engine={result.summary?.engine} model={result.summary?.model} />
          </div>
          <p className="muted small">
            {result.doc.pageCount} page{result.doc.pageCount === 1 ? '' : 's'} extracted · {result.doc.minutes} min read
          </p>
          <p className="summary-text">{result.summary?.summary}</p>
          {result.summary?.keyPoints?.length > 0 && (
            <ul className="keypoints">
              {result.summary.keyPoints.map((k, i) => <li key={i}>{k}</li>)}
            </ul>
          )}
          <div className="detail-actions">
            <Link className="btn btn-primary" to={`/read/${result.doc.id}`}>Read it now →</Link>
            <Link className="btn btn-secondary" to={`/doc/${result.doc.id}`}>Document details</Link>
            <Link className="btn btn-ghost" to="/library">Browse library</Link>
          </div>
        </div>
      )}

      <form className="upload-form" onSubmit={submit}>
        <div
          className={`dropzone ${dragOver ? 'dropzone-active' : ''} ${file ? 'has-file' : ''}`}
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => { e.preventDefault(); setDragOver(false); pickFile(e.dataTransfer.files?.[0]); }}
          onClick={() => inputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') inputRef.current?.click(); }}
        >
          <input
            ref={inputRef}
            type="file"
            accept=".pdf,.txt,.md,.markdown,text/plain,application/pdf"
            hidden
            onChange={(e) => pickFile(e.target.files?.[0])}
          />
          {file ? (
            <>
              <strong>{file.name}</strong>
              <span className="muted small">{formatSize(file.size)} · click to choose a different file</span>
            </>
          ) : (
            <>
              <span className="dropzone-icon" aria-hidden="true">⇪</span>
              <strong>Drag a file here, or click to browse</strong>
              <span className="muted small">PDF, .md or .txt up to {MAX_MB} MB · large files upload in chunks automatically</span>
            </>
          )}
        </div>

        <div className="form-grid">
          <label className="field">
            <span>Title</span>
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Untitled document" maxLength={120} />
          </label>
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

        {error && <p className="form-error">{error}</p>}

        <div className="form-actions">
          <button className="btn btn-primary btn-lg" type="submit" disabled={busy || !file}>
            {busy
              ? progress !== null && progress < 100
                ? `Uploading… ${progress}%`
                : 'Extracting text and running AI…'
              : 'Upload and analyse'}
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
