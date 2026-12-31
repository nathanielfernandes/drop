import { linkName } from './names';

/** The part of a site's address that is its own. With the rest of the label it has to stay under 64 characters. */
export const SLUG_PATTERN = /^(?!.*--)[a-z0-9][a-z0-9-]{0,48}[a-z0-9]$/;
/** What one request may carry on Cloudflare's free plan, with some room. */
export const SITE_FILE_MAX = 90 * 1024 * 1024;
export const SITE_FILES_MAX = 10_000;

/** An address nobody guesses: `My Portfolio` is `my-portfolio-x7k2q9`. */
export function newSlug(name: string): string {
  const stem = linkName(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40).replace(/^-|-$/g, '');
  let end = '';
  // 252 is the last multiple of 36 in a byte.
  while (end.length < 6) for (const b of crypto.getRandomValues(new Uint8Array(8))) if (b < 252 && end.length < 6) end += (b % 36).toString(36);
  return `${stem || 'site'}-${end}`;
}

/** Leaves out what a website never serves and may give something away: `.git`, `.env`, `.DS_Store` and the like. */
const isPublic = (path: string) =>
  path.split('/').every((part) => part !== 'node_modules' && part !== '__MACOSX' && (!part.startsWith('.') || part === '.well-known'));

const BUILT = ['dist', 'build', 'out', '_site'];

/**
 * Finds the website among `paths`: the folder with its `index.html`, which may be the build inside a project.
 * Null when there is none. `source` says that it looks like a project that still has to be built.
 */
export function findRoot(paths: string[]): { root: string; paths: string[]; source: boolean } | null {
  const open = paths.filter(isPublic);
  // A zip often holds one folder with everything in it.
  let top = '';
  while (open.length && !open.includes(`${top}index.html`)) {
    const rest = open[0]!.slice(top.length);
    const next = top + rest.slice(0, rest.indexOf('/') + 1);
    if (next === top || !open.every((p) => p.startsWith(next))) break;
    top = next;
  }
  const project = open.includes(`${top}package.json`);
  const built = BUILT.map((dir) => `${top}${dir}/`).find((dir) => open.includes(`${dir}index.html`));
  const hasIndex = open.includes(`${top}index.html`);
  if (!hasIndex && !built) return null;
  const root = built && (project || !hasIndex) ? built : top;
  return { root, paths: open.filter((p) => p.startsWith(root)), source: project && root === top };
}

/** The files that may answer for an address, best first. An address that ends in a slash is a folder. */
export function candidates(path: string): string[] {
  if (path === '' || path.endsWith('/')) return [`${path}index.html`];
  return [path, `${path}.html`, `${path}/index.html`];
}
