export type Dropped = { files: File[]; folders: { name: string; files: File[] }[] };

/** What a drop holds. Folders inside a folder are opened up. Must be called while the drop event is being handled. */
export async function readDrop(data: DataTransfer): Promise<Dropped> {
  const entries = [...data.items].map((item) => (item.kind === 'file' ? item.webkitGetAsEntry() : null));
  const dropped: Dropped = { files: [], folders: [] };
  for (const entry of entries) {
    if (!entry) continue;
    const files = await entryFiles(entry);
    if (entry.isFile) dropped.files.push(...files);
    else if (files.length) dropped.folders.push({ name: entry.name, files });
  }
  return dropped;
}

async function entryFiles(entry: FileSystemEntry): Promise<File[]> {
  if (entry.isFile) {
    return [await new Promise<File>((ok, no) => (entry as FileSystemFileEntry).file(ok, no))];
  }
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  const files: File[] = [];
  // A reader hands out its folder in batches, then an empty one.
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((ok, no) => reader.readEntries(ok, no));
    if (!batch.length) return files.filter((f) => f.name !== '.DS_Store');
    files.push(...(await Promise.all(batch.map(entryFiles))).flat());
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
