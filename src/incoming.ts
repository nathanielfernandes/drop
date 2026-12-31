import { findSite, type FoundSite } from './publish';

export type Dropped = {
  files: File[];
  folders: { name: string; files: File[] }[];
  /** Set when the one folder dropped is a website. */
  site?: FoundSite;
};

/** What a drop holds. Folders inside a folder are opened up. Must be called while the drop event is being handled. */
export async function readDrop(data: DataTransfer): Promise<Dropped> {
  const entries = [...data.items].map((item) => (item.kind === 'file' ? item.webkitGetAsEntry() : null));
  const dropped: Dropped = { files: [], folders: [] };
  const only = entries.length === 1 ? entries[0] : null;
  if (only?.isDirectory) {
    const inside = await entryFiles(only, NOT_SERVED);
    const site = findSite(
      only.name,
      inside.map(({ path, file }) => ({ path, size: file.size, read: async () => file }))
    );
    if (site) return { files: [], folders: [{ name: only.name, files: inside.map((f) => f.file) }], site };
  }
  for (const entry of entries) {
    if (!entry) continue;
    const files = (await entryFiles(entry)).map((f) => f.file);
    if (entry.isFile) dropped.files.push(...files);
    else if (files.length) dropped.folders.push({ name: entry.name, files });
  }
  return dropped;
}

type Found = { path: string; file: File };
/** Folders of a project that can hold very many files, none of them part of a website. */
const NOT_SERVED: Record<string, true> = { node_modules: true, '.git': true };

async function entryFiles(entry: FileSystemEntry, skip: Record<string, true> = {}): Promise<Found[]> {
  if (entry.isFile) {
    const { promise, resolve, reject } = Promise.withResolvers<File>();
    (entry as FileSystemFileEntry).file(resolve, reject);
    return [{ path: entry.fullPath.slice(1), file: await promise }];
  }
  if (Object.hasOwn(skip, entry.name)) return [];
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  const files: Found[] = [];
  // A reader hands out its folder in batches, then an empty one.
  for (;;) {
    const { promise, resolve, reject } = Promise.withResolvers<FileSystemEntry[]>();
    reader.readEntries(resolve, reject);
    const batch = await promise;
    if (!batch.length) return files.filter((f) => f.file.name !== '.DS_Store');
    files.push(...(await Promise.all(batch.map((e) => entryFiles(e, skip)))).flat());
  }
}

/** Files handed over by the phone's share menu, which the service worker kept for the page. */
export async function sharedFiles(): Promise<File[]> {
  const cache = await caches.open('shared');
  const files: File[] = [];
  for (const key of await cache.keys()) {
    const res = await cache.match(key);
    if (res) {
      const name = decodeURIComponent(res.headers.get('X-Name') ?? 'file');
      files.push(new File([await res.blob()], name, { type: res.headers.get('Content-Type') ?? '' }));
    }
    await cache.delete(key);
  }
  return files;
}
