const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
export const ID_PATTERN = /^[0-9A-Za-z]{10}$/;

/** 10 random base62 characters (about 60 bits), so nobody finds a file without its link. */
export function newId(): string {
  let id = '';
  while (id.length < 10) {
    for (const byte of crypto.getRandomValues(new Uint8Array(16))) {
      // 248 is the last multiple of 62 in a byte; taking more would favour the first letters.
      if (byte < 248 && id.length < 10) id += ALPHABET[byte % 62];
    }
  }
  return id;
}

/** `photo.JPG` is `['photo', '.JPG']`; the second is empty for a name with no real extension. */
export function splitName(name: string): [stem: string, ext: string] {
  const dot = name.lastIndexOf('.');
  return dot > 0 && /^[0-9A-Za-z]{1,16}$/.test(name.slice(dot + 1)) ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
}

/** A file name that reads well in a link and needs no escaping: `Été à Paris.JPG` is `Ete-a-Paris.jpg`. */
export function linkName(name: string): string {
  const [stem, ext] = splitName(name);
  const clean = stem
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .replace(/[^0-9A-Za-z._-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/\.{2,}/g, '.')
    .slice(0, 80)
    .replace(/^[-.]+|[-.]+$/g, '');
  return (/[0-9A-Za-z]/.test(clean) ? clean : 'file') + ext.toLowerCase();
}
