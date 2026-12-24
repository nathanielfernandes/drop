import type { FileMeta } from '../shared/api';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
  /** Worth trying again: the network, a busy server, or a passing server fault. */
  get passing() {
    return this.status === 0 || this.status === 429 || this.status >= 500;
  }
}

let signedOut = () => {};
export const onSignedOut = (listener: () => void) => (signedOut = listener);

function failure(status: number, body: string): ApiError {
  if (status === 401) signedOut();
  let message = 'something broke on the server';
  try {
    message = JSON.parse(body).error ?? message;
  } catch {
    // Not from the API: Cloudflare's own error page.
  }
  return new ApiError(status, message);
}

export async function api<T = void>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  let text: string;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    text = await res.text();
  } catch {
    throw new ApiError(0, 'no connection');
  }
  if (!res.ok) throw failure(res.status, text);
  return (text ? JSON.parse(text) : undefined) as T;
}

/** A PUT that reports progress, which `fetch` cannot do for uploads. */
export function put<T = void>(
  path: string,
  body: Blob,
  options: { signal: AbortSignal; meta?: FileMeta; onProgress?: (sent: number) => void }
): Promise<T> {
  return new Promise((resolve, reject) => {
    const { signal, meta, onProgress } = options;
    if (signal.aborted) return reject(signal.reason);
    const xhr = new XMLHttpRequest();
    const abort = () => xhr.abort();
    signal.addEventListener('abort', abort);
    xhr.open('PUT', `/api${path}`);
    // Without a type of its own a blob gets none, and the server reads the real one from `meta`.
    xhr.setRequestHeader('Content-Type', body.type || 'application/octet-stream');
    if (meta) xhr.setRequestHeader('X-File', encodeURIComponent(JSON.stringify(meta)));
    if (onProgress) xhr.upload.onprogress = (e) => onProgress(e.loaded);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve((xhr.responseText ? JSON.parse(xhr.responseText) : undefined) as T);
      } else reject(failure(xhr.status, xhr.responseText));
    };
    xhr.onerror = () => reject(new ApiError(0, 'no connection'));
    xhr.onabort = () => reject(signal.reason);
    xhr.onloadend = () => signal.removeEventListener('abort', abort);
    xhr.send(body);
  });
}
