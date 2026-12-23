export class ApiError extends Error {
  constructor(message, status, payload) {
    super(message);
    this.status = status;
    this.payload = payload || {};
    this.code = payload?.code || null;
  }
}

export async function api(path, { method = 'GET', body, signal } = {}) {
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal,
  });
  let payload = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }
  if (!res.ok) {
    throw new ApiError(payload?.error || `Request failed (${res.status})`, res.status, payload);
  }
  return payload;
}

export const get = (path, opts) => api(path, opts);
export const post = (path, body, opts) => api(path, { ...opts, method: 'POST', body });
export const patch = (path, body, opts) => api(path, { ...opts, method: 'PATCH', body });
export const del = (path, opts) => api(path, { ...opts, method: 'DELETE' });

/**
 * Streams a document to the server as a raw binary body (no base64/JSON bloat),
 * reporting upload progress as a percentage so 500 MB uploads show movement.
 */
export function uploadDocument(file, { title = '', author = '', category = 'Other' } = {}, { onProgress } = {}) {
  const isPdf = /\.pdf$/i.test(file.name) || file.type === 'application/pdf';
  const qs = new URLSearchParams({
    filename: file.name,
    mime: file.type || (isPdf ? 'application/pdf' : 'text/plain'),
    title,
    author,
    category,
  });
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/upload/stream?${qs.toString()}`);
    xhr.withCredentials = true;
    xhr.setRequestHeader('content-type', 'application/octet-stream');
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      let payload = null;
      try {
        payload = JSON.parse(xhr.responseText);
      } catch {
        payload = null;
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(payload);
      else reject(new ApiError(payload?.error || `Upload failed (${xhr.status})`, xhr.status, payload));
    };
    xhr.onerror = () => reject(new ApiError('Upload failed. Check your connection and try again.', 0, {}));
    xhr.onabort = () => reject(new ApiError('Upload cancelled.', 0, {}));
    xhr.send(file);
  });
}

export function engineLabel(engine, model) {
  if (engine === 'provider') return `Provider AI · ${model || 'model'}`;
  return 'Local reading AI';
}

export function timeAgo(iso) {
  if (!iso) return '';
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.round(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}
