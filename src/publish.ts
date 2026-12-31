import type { Site } from '../shared/api';
import { newId } from '../shared/names';
import { SITE_FILES_MAX, SITE_FILE_MAX, findRoot } from '../shared/sites';
import { ApiError, api, put } from './api';
import { formatSize } from './ui';
import { limiter, steady } from './uploads';

/** One file of a folder or zip. A zip unpacks it only when it is read. */
export type Entry = { path: string; size: number; read: () => Promise<Blob> };
export type FoundSite = {
  name: string;
  files: Entry[];
  /** It looks like a project that still has to be built. */
  source: boolean;
};

export function findSite(name: string, entries: Entry[]): FoundSite | null {
  const found = findRoot(entries.map((e) => e.path));
  if (!found) return null;
  const inside = new Set(found.paths);
  const files = entries.filter((e) => inside.has(e.path)).map((e) => ({ ...e, path: e.path.slice(found.root.length) }));
  return { name, files, source: found.source };
}

export const isZip = (file: File) => /\.zip$/i.test(file.name);

export async function siteInZip(file: File): Promise<FoundSite | null> {
  // Loaded only now, since most uploads never need it.
  const { BlobReader, BlobWriter, ZipReader } = await import('@zip.js/zip.js');
  const entries = await new ZipReader(new BlobReader(file), { useWebWorkers: false }).getEntries();
  return findSite(
    file.name.replace(/\.zip$/i, ''),
    entries.flatMap((e) =>
      e.directory
        ? []
        : { path: e.filename.replaceAll('\\', '/'), size: e.uncompressedSize, read: () => e.getData(new BlobWriter()) }
    )
  );
}

/** From a folder picker, where each path begins with the folder's own name. */
export const siteInFolder = (files: File[]) =>
  findSite(
    files[0]?.webkitRelativePath.split('/')[0] ?? 'site',
    files.map((f) => ({ path: f.webkitRelativePath, size: f.size, read: async () => f }))
  );

const request = limiter(8);

/** One version on its way up. Trying again after a failure goes on where it stopped. */
export class Publishing {
  readonly bytes: number;
  private readonly version = newId();
  private readonly arrived = new Set<number>();
  private abort = new AbortController();

  constructor(
    private readonly files: Entry[],
    private readonly site: string = newId()
  ) {
    this.bytes = files.reduce((n, f) => n + f.size, 0);
  }

  private get path() {
    return `/sites/${this.site}/versions/${this.version}`;
  }

  /** `slug` is for a new website only. */
  async run(slug: string | undefined, onProgress: (part: number) => void): Promise<Site> {
    const { files, arrived } = this;
    const large = files.find((f) => f.size > SITE_FILE_MAX);
    if (large) throw new ApiError(413, `${large.path} is over ${formatSize(SITE_FILE_MAX)}`);
    if (files.length > SITE_FILES_MAX) throw new ApiError(413, `more than ${SITE_FILES_MAX} files`);
    this.abort = new AbortController();
    const { signal } = this.abort;
    await steady(signal, () => api('POST', this.path, { slug }));

    const sent = files.map((f, i) => (arrived.has(i) ? f.size : 0));
    let total = sent.reduce((a, b) => a + b, 0);
    const progress = (i: number, bytes: number) => {
      total += bytes - sent[i]!;
      sent[i] = bytes;
      onProgress(this.bytes ? total / this.bytes : 1);
    };
    await Promise.all(
      files.map(async (file, i) => {
        if (arrived.has(i)) return;
        await steady(signal, () =>
          request(async () => {
            signal.throwIfAborted();
            const blob = await file.read();
            const query = new URLSearchParams({ path: file.path, size: String(blob.size) });
            // A slice, because some versions of Safari send a whole file from disk as empty (WebKit bug 319985).
            await put(`${this.path}/files/${i}?${query}`, blob.slice(0, blob.size, 'application/octet-stream'), {
              signal,
              onProgress: (bytes) => progress(i, Math.min(bytes, file.size))
            });
          })
        );
        arrived.add(i);
        progress(i, file.size);
      })
    ).catch((error) => {
      // One file failing for good stops the others.
      this.abort.abort(error);
      throw error;
    });
    return steady(signal, () => api<Site>('POST', `${this.path}/publish`, { files: files.length }));
  }

  async cancel() {
    this.abort.abort(new DOMException('cancelled', 'AbortError'));
    await api('DELETE', this.path);
  }
}
