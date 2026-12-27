import { splitName } from '../shared/names';
import { mp4Quality } from './prefs';

const FOLDER = 'converted';
const DAY_MS = 24 * 60 * 60 * 1000;

/** Computers only: a phone would run hot, and stops the page when its screen turns off. */
export const canConvert =
  matchMedia('(hover: hover) and (pointer: fine)').matches &&
  'VideoEncoder' in window &&
  'FileSystemFileHandle' in window &&
  'createWritable' in FileSystemFileHandle.prototype;

export const isMov = (file: File) => file.type === 'video/quicktime' || /\.mov$/i.test(file.name);

const folder = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(FOLDER, { create: true });

/** The same video as an MP4. It is written to the browser's own storage, because it may not fit in memory. */
export async function toMp4(id: string, file: File, onProgress: (part: number) => void, signal: AbortSignal): Promise<File> {
  const dir = await folder();
  await clearOld(dir);
  const handle = await dir.getFileHandle(id, { create: true });
  const out = await handle.createWritable();
  try {
    // Loaded only now, since most uploads never need it.
    const { writeMp4 } = await import('./mp4');
    await writeMp4(file, out, mp4Quality.get(), onProgress, signal);
  } catch (error) {
    await out.abort().catch(() => {});
    await discard(id);
    throw error;
  }
  const name = `${splitName(file.name)[0]}.mp4`;
  return new File([await handle.getFile()], name, { type: 'video/mp4', lastModified: file.lastModified });
}

export async function discard(id: string): Promise<void> {
  await (await folder()).removeEntry(id).catch(() => {});
}

/** What a closed tab left behind. A day old, because another tab may still be uploading a newer one. */
async function clearOld(dir: FileSystemDirectoryHandle) {
  for await (const [name, handle] of dir.entries()) {
    const { lastModified } = await (handle as FileSystemFileHandle).getFile();
    if (Date.now() - lastModified > DAY_MS) await dir.removeEntry(name).catch(() => {});
  }
}
