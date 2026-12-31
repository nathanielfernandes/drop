import { MAX_SIZE, PART_SIZE, type FileItem, type FileMeta, type PendingUpload, type UploadStatus } from '../shared/api';
import { newId } from '../shared/names';
import { ApiError, api, put } from './api';
import { canConvert, discard, isMov, toMp4 } from './convert';
import { withoutLocation } from './gps';
import { makePreview, type Preview } from './preview';
import { keepsLocation, keepsMov } from './prefs';

export type Upload = {
  id: string;
  name: string;
  size: number;
  /** The folder it goes to, or null for the library itself. */
  folderId: string | null;
  sent: number;
  /** `copying`: every byte is sent and Cloudflare is passing the file on, so the page may close. */
  state: 'waiting' | 'converting' | 'sending' | 'copying' | 'failed';
  /** From 0 to 1, while converting. */
  converted?: number;
  error?: string;
  preview?: string;
};

type Job = {
  file?: File;
  abort: AbortController;
  details?: Preview;
  etags: string[];
  /** Whether `file` is now an MP4 in the browser's storage, or stayed a MOV because that failed. */
  mp4?: 'made' | 'failed';
};

const RETRIES = 5;
const REQUESTS = 4;
const POLL_MS = 1500;

let uploads: Upload[] = [];
const jobs = new Map<string, Job>();
const listeners = new Set<() => void>();
let finished: (file: FileItem, unconverted: boolean) => void = () => {};

export const getUploads = () => uploads;
export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
export const onFinished = (listener: typeof finished) => (finished = listener);

function set(next: Upload[]) {
  uploads = next;
  for (const listener of listeners) listener();
}
const change = (id: string, patch: Partial<Upload>) =>
  set(uploads.map((u) => (u.id === id ? { ...u, ...patch } : u)));

function forget(id: string) {
  const preview = uploads.find((u) => u.id === id)?.preview;
  if (preview) URL.revokeObjectURL(preview);
  if (jobs.get(id)?.mp4 === 'made') void discard(id);
  jobs.delete(id);
  set(uploads.filter((u) => u.id !== id));
}

export function limiter(max: number) {
  let running = 0;
  const queue: (() => void)[] = [];
  return async <T>(work: () => Promise<T>): Promise<T> => {
    if (running >= max) await new Promise<void>((go) => queue.push(go));
    else running++;
    try {
      return await work();
    } finally {
      // The place passes straight to the next in line.
      const next = queue.shift();
      if (next) next();
      else running--;
    }
  };
}
const request = limiter(REQUESTS);
// One photo decoded at a time: a phone runs out of memory on more.
const prepare = limiter(1);
const convert = limiter(1);

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, ms);
    signal.addEventListener('abort', abort, { once: true });
  });
}

/** Tries again after passing faults, and waits out a lost connection without using up tries. */
export async function steady<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; ) {
    try {
      return await work();
    } catch (error) {
      if (signal.aborted || !(error instanceof ApiError) || !error.passing) throw error;
      if (navigator.onLine && ++attempt >= RETRIES) throw error;
      await pause(navigator.onLine ? 1000 * 2 ** (attempt - 1) : 1000, signal);
    }
  }
}

export function add(files: File[], folderId: string | null) {
  const added = files.map((file): Upload => {
    const id = newId();
    jobs.set(id, { file, abort: new AbortController(), etags: [] });
    return { id, name: file.name || 'file', size: file.size, folderId, sent: 0, state: 'waiting' };
  });
  set([...added, ...uploads]);
  for (const { id } of added) void run(id);
}

/** Picks up what Cloudflare was still copying when the app was last closed. */
export function resume(pending: PendingUpload[]) {
  const known = new Set(uploads.map((u) => u.id));
  const added = pending.filter((p) => !known.has(p.id));
  for (const { id } of added) jobs.set(id, { abort: new AbortController(), etags: [] });
  set([
    ...uploads,
    ...added.map((p) => ({ ...p, sent: p.size, error: p.state === 'failed' ? 'could not reach the cdn' : undefined }))
  ]);
  for (const { id, state } of added) if (state === 'copying') void guard(id, (job) => watch(id, job));
}

export function retry(id: string) {
  const job = jobs.get(id);
  if (!job) return;
  if (job.file) void run(id);
  else void guard(id, (j) => complete(id, j));
}

export async function cancel(id: string) {
  jobs.get(id)?.abort.abort(new DOMException('cancelled', 'AbortError'));
  forget(id);
  // Kept up until it arrives: a copy already running on Cloudflare would still publish the file.
  await steady(new AbortController().signal, () => api('DELETE', `/files/${id}`));
}

async function guard(id: string, work: (job: Job) => Promise<void>) {
  const job = jobs.get(id)!;
  try {
    await work(job);
  } catch (error) {
    if (job.abort.signal.aborted) return;
    change(id, { state: 'failed', error: error instanceof ApiError ? error.message : 'could not read this file' });
  }
}

const run = (id: string) =>
  guard(id, async (job) => {
    const { signal } = job.abort;
    if (job.file!.size > MAX_SIZE) throw new ApiError(413, 'too large');
    if (canConvert && !keepsMov.get() && !job.mp4 && isMov(job.file!)) await makeMp4(id, job);
    change(id, { state: 'waiting', error: undefined, sent: 0 });

    if (!job.details) {
      await prepare(async () => {
        if (signal.aborted) throw signal.reason;
        if (!keepsLocation.get()) job.file = await withoutLocation(job.file!);
        job.details = await makePreview(job.file!);
      });
      if (signal.aborted) throw signal.reason;
      const { thumb } = job.details!;
      if (thumb) change(id, { preview: URL.createObjectURL(thumb.blob) });
    }
    const file = job.file!;
    const { width, height, thumb } = job.details!;
    if (thumb) await steady(signal, () => request(() => put(`/files/${id}/thumb`, thumb.blob, { signal })));
    const meta: FileMeta = {
      name: file.name || 'file',
      type: file.type,
      size: file.size,
      width,
      height,
      thumb: thumb?.ext,
      folderId: uploads.find((u) => u.id === id)!.folderId
    };

    if (file.size <= PART_SIZE) {
      const item = await steady(signal, () =>
        request(() => {
          change(id, { state: 'sending' });
          // A slice, because some versions of Safari send a whole file from disk as empty (WebKit bug 319985).
          return put<FileItem>(`/files/${id}`, file.slice(0, file.size, file.type), {
            signal,
            meta,
            onProgress: (sent) => change(id, { sent: Math.min(sent, file.size) })
          });
        })
      );
      await done(id, item);
      return;
    }

    await steady(signal, () => api('POST', `/uploads/${id}`, meta));
    const sent: number[] = [];
    const progress = (part: number, bytes: number) => {
      sent[part] = bytes;
      change(id, { state: 'sending', sent: sent.reduce((a, b) => a + b, 0) });
    };
    const parts = Array.from({ length: Math.ceil(file.size / PART_SIZE) }, (_, i) => i);
    // One part failing for good stops the others, or their progress would hide the failure.
    const failed = new AbortController();
    const going = AbortSignal.any([signal, failed.signal]);
    await Promise.all(
      parts.map(async (i) => {
        const blob = file.slice(i * PART_SIZE, (i + 1) * PART_SIZE);
        // A retry skips the parts that already arrived.
        if (!job.etags[i]) {
          const { etag } = await steady(going, () =>
            request(() =>
              put<{ etag: string }>(`/uploads/${id}/parts/${i + 1}`, blob, {
                signal: going,
                onProgress: (bytes) => progress(i, Math.min(bytes, blob.size))
              })
            )
          );
          job.etags[i] = etag;
        }
        progress(i, blob.size);
      })
    ).catch((error) => {
      failed.abort(error);
      throw error;
    });
    await complete(id, job);
  });

async function makeMp4(id: string, job: Job) {
  const { signal } = job.abort;
  change(id, { state: 'converting', converted: 0, error: undefined });
  await convert(async () => {
    signal.throwIfAborted();
    try {
      let shown = 0;
      job.file = await toMp4(
        id,
        job.file!,
        (part) => {
          // It reports every frame, and each change draws the page again.
          if (part - shown < 0.01) return;
          shown = part;
          change(id, { converted: part });
        },
        signal
      );
      job.mp4 = 'made';
      change(id, { name: job.file.name, size: job.file.size });
    } catch (error) {
      signal.throwIfAborted();
      console.warn('not converted', error);
      job.mp4 = 'failed';
    }
  });
  if (!signal.aborted) return;
  // Cancelled in the last moment, after the upload was forgotten.
  if (job.mp4 === 'made') await discard(id);
  throw signal.reason;
}

async function complete(id: string, job: Job) {
  await steady(job.abort.signal, () => api('POST', `/uploads/${id}/complete`, { etags: job.etags }));
  await watch(id, job);
}

async function watch(id: string, job: Job) {
  const { signal } = job.abort;
  change(id, { state: 'copying', error: undefined });
  for (;;) {
    const status = await steady(signal, () => api<UploadStatus>('GET', `/uploads/${id}`));
    if (signal.aborted) return;
    if (status.state === 'done') return done(id, status.file);
    if (status.state === 'failed') throw new ApiError(502, 'could not reach the cdn');
    await pause(POLL_MS, signal);
  }
}

async function done(id: string, file: FileItem) {
  if (file.thumbUrl) {
    // Loaded before the swap, so the picture does not blink.
    const img = new Image();
    img.src = file.thumbUrl;
    await img.decode().catch(() => {});
  }
  const job = jobs.get(id);
  // Cancelled while the picture loaded.
  if (!job) return;
  finished(file, job.mp4 === 'failed');
  forget(id);
}
