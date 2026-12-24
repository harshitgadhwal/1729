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
 * Uploads a document in ordered chunks so files up to 500 MB stay under proxy
 * request-body limits (hosted ingress rejects single bodies near 100 MB).
 * Progress is reported 0-99 while chunks upload, then 100 during extraction.
 */
export async function uploadDocument(file, { title = '', author = '', category = 'Other' } = {}, { onProgress } = {}) {
  const isPdf = /\.pdf$/i.test(file.name) || file.type === 'application/pdf';
  const mime = file.type || (isPdf ? 'application/pdf' : 'text/plain');
  let init;
  try {
    init = await api('/api/upload/chunked/init', {
      method: 'POST',
      body: { filename: file.name, mime, size: file.size, title, author, category },
    });
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError('Upload failed. Check your connection and try again.', 0, {});
  }
  const { uploadId, chunkSize = 8 * 1024 * 1024, totalChunks } = init || {};
  if (!uploadId || !Number.isInteger(totalChunks) || totalChunks < 1) {
    throw new ApiError('Upload could not be started. Please try again.', 0, {});
  }
  try {
    for (let index = 0; index < totalChunks; index += 1) {
      const start = index * chunkSize;
      const end = Math.min(file.size, start + chunkSize);
      const chunk = file.slice(start, end);
      await sendChunk(uploadId, index, chunk, (fraction) => {
        if (onProgress) onProgress(Math.min(99, Math.round(((index + fraction) / totalChunks) * 100)));
      });
      if (onProgress) onProgress(Math.min(99, Math.round(((index + 1) / totalChunks) * 100)));
    }
  } catch (err) {
    api(`/api/upload/chunked/${uploadId}`, { method: 'DELETE' }).catch(() => {});
    throw err instanceof ApiError ? err : new ApiError('Upload failed. Check your connection and try again.', 0, {});
  }
  if (onProgress) onProgress(100);
  return api(`/api/upload/chunked/${uploadId}/complete`, { method: 'POST', body: {} });
}

/** Sends one binary chunk and resolves with the server's progress counters. */
function sendChunk(uploadId, index, blob, onChunkProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/upload/chunked/${uploadId}/chunks?index=${index}`);
    xhr.withCredentials = true;
    xhr.setRequestHeader('content-type', 'application/octet-stream');
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onChunkProgress) onChunkProgress(e.loaded / (e.total || blob.size || 1));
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
    xhr.send(blob);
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
