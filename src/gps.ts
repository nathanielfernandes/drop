/** From the first byte to just after the last. */
export type Range = [from: number, to: number];

const TYPE_SIZE = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8];
const GPS_POINTER = 0x8825;
const LAST_GPS_TAG = 31;

/**
 * Where a photo's Exif records keep the location. JPEG and HEIC both carry a record as `Exif\0\0` and a TIFF
 * header, so one search finds it in either. Zeroing these bytes leaves the pixels, date, camera and rotation alone.
 */
export function gpsRanges(bytes: Uint8Array): Range[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ranges: Range[] = [];
  for (let at = bytes.indexOf(0x45); at !== -1 && at + 14 <= bytes.length; at = bytes.indexOf(0x45, at + 1)) {
    if (view.getUint32(at) !== 0x45786966 || view.getUint16(at + 4) !== 0) continue;
    const tiff = at + 6;
    const order = view.getUint32(tiff);
    if (order !== 0x49492a00 && order !== 0x4d4d002a) continue;
    // In a JPEG the record ends with its APP1 segment. HEIC keeps that length elsewhere.
    const app1 = at >= 4 && view.getUint16(at - 4) === 0xffe1;
    const end = app1 ? at - 2 + view.getUint16(at - 2) : bytes.length;
    try {
      ranges.push(...recordRanges(view, tiff, order === 0x49492a00, end));
    } catch (error) {
      // Offsets past the end of the file: a damaged record, which no reader can follow either.
      if (!(error instanceof RangeError)) throw error;
    }
  }
  return ranges.sort((a, b) => a[0] - b[0]);
}

function recordRanges(view: DataView, tiff: number, little: boolean, end: number): Range[] {
  const ifd = tiff + view.getUint32(tiff + 4, little);
  const count = view.getUint16(ifd, little);
  for (let i = 0; i < count; i++) {
    const entry = ifd + 2 + i * 12;
    if (view.getUint16(entry, little) !== GPS_POINTER) continue;
    const gps = tiff + view.getUint32(entry + 8, little);
    const tags = view.getUint16(gps, little);
    if (tags === 0) return [];
    const ranges: Range[] = [[gps, gps + 2 + tags * 12]];
    for (let j = 0; j < tags; j++) {
      const tag = gps + 2 + j * 12;
      const unit = TYPE_SIZE[view.getUint16(tag + 2, little)];
      // Not GPS tags, so the pointer is stale and these bytes belong to something else.
      if (view.getUint16(tag, little) > LAST_GPS_TAG || !unit) return [];
      const size = unit * view.getUint32(tag + 4, little);
      if (size > 4) {
        const value = tiff + view.getUint32(tag + 8, little);
        ranges.push([value, value + size]);
      }
    }
    return ranges.some(([, to]) => to > end) ? [] : ranges;
  }
  return [];
}

const SEARCH_MAX = 100 * 1024 * 1024;

/** The same photo with its location zeroed, or the file itself when it has none. */
export async function withoutLocation(file: File): Promise<File> {
  const photo = /^image\/(jpeg|heic|heif)$/.test(file.type) || /\.(jpe?g|heic|heif)$/i.test(file.name);
  if (!photo || file.size > SEARCH_MAX) return file;
  const ranges = gpsRanges(new Uint8Array(await file.arrayBuffer()));
  if (!ranges.length) return file;
  // Slices of the original stay on disk, so a hundred waiting photos do not fill a phone's memory.
  const parts: BlobPart[] = [];
  let at = 0;
  for (const [from, to] of ranges) {
    if (from > at) parts.push(file.slice(at, from));
    if (to > at) parts.push(new Uint8Array(to - Math.max(from, at)));
    at = Math.max(at, to);
  }
  parts.push(file.slice(at));
  return new File(parts, file.name, { type: file.type, lastModified: file.lastModified });
}
