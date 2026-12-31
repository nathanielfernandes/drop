import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { getMimeType } from 'hono/utils/mime';
import type { Site } from '../shared/api';
import { ID_PATTERN } from '../shared/names';
import { SITE_FILES_MAX, SITE_FILE_MAX, SLUG_PATTERN, candidates } from '../shared/sites';
import { read, removeStored, store } from './bunny';
import type { App, Ctx } from './env';
import { bad, bodyLength, paramId } from './files';

const DAY = 86_400_000;
const versionFolder = (version: string) => `w/${version}/`;

/** What Hono's list leaves out. */
const MORE_TYPES: Record<string, string> = {
  md: 'text/markdown; charset=utf-8',
  mov: 'video/quicktime',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4'
};
const typeOf = (path: string) =>
  getMimeType(path) ?? MORE_TYPES[path.slice(path.lastIndexOf('.') + 1).toLowerCase()] ?? 'application/octet-stream';

const siteUrl = (env: Env, slug: string) => env.SITES.replace('*', slug);

/** The slug in a request's address, or null when it is for the app itself. */
export function siteSlug(env: Env, url: URL): string | null {
  const [before, after] = env.SITES.split('*') as [string, string];
  const { origin } = url;
  return origin.startsWith(before) && origin.endsWith(after) ? origin.slice(before.length, -after.length) : null;
}

function versionId(c: Ctx): string {
  const id = c.req.param('version') ?? '';
  if (!ID_PATTERN.test(id)) throw bad('bad version');
  return id;
}

async function removeVersions(env: Env, versions: string[]) {
  for (const version of versions) {
    await removeStored(env, versionFolder(version));
    await env.DB.prepare('DELETE FROM site_versions WHERE id = ?').bind(version).run();
  }
}

/** Drops what closed tabs left behind. */
async function sweep(env: Env) {
  const before = Date.now() - DAY;
  const { results } = await env.DB.prepare(
    'SELECT v.id FROM site_versions v JOIN sites s ON s.id = v.site_id WHERE v.id IS NOT s.version AND v.created_at < ?'
  )
    .bind(before)
    .all<{ id: string }>();
  await removeVersions(env, results.map((v) => v.id));
  await env.DB.prepare(
    'DELETE FROM sites WHERE version IS NULL AND created_at < ? AND id NOT IN (SELECT site_id FROM site_versions)'
  )
    .bind(before)
    .run();
}

async function claim<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (String(error).includes('sites.slug')) throw new HTTPException(409, { message: 'that address is taken' });
    throw error;
  }
}

function checkSlug(slug: unknown): string {
  if (typeof slug !== 'string' || !SLUG_PATTERN.test(slug)) throw bad('use 2 to 50 letters, numbers and single dashes');
  return slug;
}

async function listSites(env: Env, where: string, ...params: string[]): Promise<Site[]> {
  const { results } = await env.DB.prepare(
    `SELECT s.id, s.slug, s.updated_at AS updatedAt, count(f.path) AS files, coalesce(sum(f.size), 0) AS bytes
     FROM sites s LEFT JOIN site_files f ON f.version_id = s.version
     WHERE s.version IS NOT NULL AND ${where} GROUP BY s.id ORDER BY s.slug`
  )
    .bind(...params)
    .all<Omit<Site, 'url'>>();
  return results.map((s) => ({ ...s, url: siteUrl(env, s.slug) }));
}

// The browser picks the ids, so a request it repeats changes nothing.
export const sites = new Hono<App>()
  .get('/sites', async (c) => c.json(await listSites(c.env, 'TRUE')))
  /** Begins a version. The first one makes the site, and holds its address. */
  .post('/sites/:id/versions/:version', async (c) => {
    const id = paramId(c);
    const version = versionId(c);
    const { slug } = await c.req.json<{ slug?: unknown }>();
    const now = Date.now();
    c.executionCtx.waitUntil(sweep(c.env));
    if (slug !== undefined) {
      await claim(
        c.env.DB.prepare(
          `INSERT INTO sites (id, slug, created_at, updated_at) VALUES (?, ?, ?, ?)
           ON CONFLICT (id) DO UPDATE SET slug = excluded.slug`
        )
          .bind(id, checkSlug(slug), now, now)
          .run()
      );
    }
    const made = await c.env.DB.prepare(
      'INSERT INTO site_versions (id, site_id, created_at) SELECT ?, id, ? FROM sites WHERE id = ? ON CONFLICT DO NOTHING'
    )
      .bind(version, now, id)
      .run();
    if (!made.meta.changes) {
      const known = await c.env.DB.prepare('SELECT 1 FROM site_versions WHERE id = ? AND site_id = ?').bind(version, id).first();
      if (!known) throw new HTTPException(404, { message: 'no such website' });
    }
    return c.body(null, 204);
  })
  .put('/sites/:id/versions/:version/files/:number', async (c) => {
    const version = versionId(c);
    const number = Number(c.req.param('number'));
    const path = c.req.query('path')?.normalize('NFC');
    const size = bodyLength(c, SITE_FILE_MAX);
    if (!path || path.length > 1024 || !Number.isInteger(number) || number < 0 || number >= SITE_FILES_MAX) throw bad('bad path');
    // Some versions of Safari send a file from disk as an empty body (WebKit bug 319985).
    if (Number(c.req.query('size')) !== size) throw bad('the file did not arrive whole');
    const open = await c.env.DB.prepare(
      'SELECT 1 FROM site_versions v JOIN sites s ON s.id = v.site_id WHERE v.id = ? AND s.id = ? AND v.id IS NOT s.version'
    )
      .bind(version, paramId(c))
      .first();
    if (!open) throw new HTTPException(409, { message: 'this upload is closed' });
    // Of no particular type, so that the CDN's own address never shows a page. The site's address knows the type.
    await store(c.env, versionFolder(version) + number, c.req.raw.body, size, 'application/octet-stream');
    await c.env.DB.prepare(
      `INSERT INTO site_files (version_id, path, number, size) VALUES (?, ?, ?, ?)
       ON CONFLICT DO UPDATE SET number = excluded.number, size = excluded.size`
    )
      .bind(version, path, number, size)
      .run();
    return c.body(null, 204);
  })
  /** Switches the site over once every file is there, and drops the version before. */
  .post('/sites/:id/versions/:version/publish', async (c) => {
    const id = paramId(c);
    const version = versionId(c);
    const { files } = await c.req.json<{ files: unknown }>();
    const { count } = (await c.env.DB.prepare(
      'SELECT count(*) AS count FROM site_files WHERE version_id = (SELECT id FROM site_versions WHERE id = ? AND site_id = ?)'
    )
      .bind(version, id)
      .first<{ count: number }>())!;
    if (!count || count !== files) throw bad('some files are missing');
    await c.env.DB.prepare('UPDATE sites SET version = ?, updated_at = ? WHERE id = ? AND version IS NOT ?')
      .bind(version, Date.now(), id, version)
      .run();
    const [site] = await listSites(c.env, 's.id = ?', id);
    if (!site) throw new HTTPException(404, { message: 'no such website' });
    const { results: old } = await c.env.DB.prepare('SELECT id FROM site_versions WHERE site_id = ? AND id <> ?')
      .bind(id, version)
      .all<{ id: string }>();
    // The site is live already. What fails here is dropped with the next version.
    c.executionCtx.waitUntil(removeVersions(c.env, old.map((v) => v.id)));
    return c.json(site);
  })
  /** Cancels a version that is not live, and the site with it if it has no other. */
  .delete('/sites/:id/versions/:version', async (c) => {
    const id = paramId(c);
    const version = versionId(c);
    const live = await c.env.DB.prepare('SELECT 1 FROM sites WHERE id = ? AND version = ?').bind(id, version).first();
    if (live) throw new HTTPException(409, { message: 'it is live already' });
    await removeVersions(c.env, [version]);
    await c.env.DB.prepare('DELETE FROM sites WHERE id = ? AND version IS NULL').bind(id).run();
    return c.body(null, 204);
  })
  .patch('/sites/:id', async (c) => {
    const id = paramId(c);
    const slug = checkSlug((await c.req.json<{ slug: unknown }>()).slug);
    await claim(c.env.DB.prepare('UPDATE sites SET slug = ? WHERE id = ?').bind(slug, id).run());
    const [site] = await listSites(c.env, 's.id = ?', id);
    if (!site) throw new HTTPException(404, { message: 'no such website' });
    return c.json(site);
  })
  .delete('/sites/:id', async (c) => {
    const id = paramId(c);
    // Offline first: the rest can be tried again.
    await c.env.DB.prepare('UPDATE sites SET version = NULL WHERE id = ?').bind(id).run();
    const { results } = await c.env.DB.prepare('SELECT id FROM site_versions WHERE site_id = ?').bind(id).all<{ id: string }>();
    await removeVersions(c.env, results.map((v) => v.id));
    await c.env.DB.prepare('DELETE FROM sites WHERE id = ?').bind(id).run();
    return c.body(null, 204);
  });

type Served = { version: string; path: string; number: number };

const plain = (text: string, status: number) =>
  new Response(text, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });

/** Answers for a published website, which has an address, and so an origin, of its own. */
export async function serveSite(request: Request, env: Env, slug: string): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') return plain('method not allowed', 405);
  const url = new URL(request.url);
  let path: string;
  try {
    path = decodeURIComponent(url.pathname.slice(1)).normalize('NFC');
  } catch {
    return plain('bad address', 400);
  }
  const wanted = candidates(path);
  const { results } = await env.DB.prepare(
    `SELECT s.version, f.path, f.number FROM sites s JOIN site_files f ON f.version_id = s.version
     WHERE s.slug = ? AND f.path IN (SELECT value FROM json_each(?))`
  )
    .bind(slug, JSON.stringify([...wanted, '404.html', 'index.html']))
    .all<Served>();
  const find = (name: string) => results.find((r) => r.path === name);

  let file = wanted.map(find).find(Boolean);
  let status = 200;
  if (file && path && file.path === `${path}/index.html`) {
    // Links on that page count from its folder. Relative, so a path that begins with a slash stays on this site.
    const last = url.pathname.slice(url.pathname.lastIndexOf('/') + 1);
    return new Response(null, { status: 302, headers: { Location: `./${last}/${url.search}`, 'Cache-Control': 'no-store' } });
  }
  if (!file) {
    file = find('404.html');
    if (file) status = 404;
    // Without a page for this, it is likely an app that reads the address itself.
    else if (request.headers.get('accept')?.includes('text/html')) file = find('index.html');
  }
  if (!file) return plain('not found', 404);

  // A version never changes, so its name and the number say it all.
  const etag = `"${file.version}-${file.number}"`;
  const headers = new Headers({
    'Content-Type': typeOf(file.path),
    'Cache-Control': 'public, max-age=0, must-revalidate',
    ETag: etag,
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex'
  });
  if (status === 200 && request.headers.get('if-none-match')?.includes(etag)) return new Response(null, { status: 304, headers });

  // Part of the 404 page would pass for part of the file that was asked for.
  const asked = status === 200 ? request : new Request(request.url, { method: request.method });
  const res = await read(env, `${versionFolder(file.version)}${file.number}`, asked, {
    cacheEverything: true,
    cacheTtlByStatus: { '200-299': 30 * 86_400, '300-599': -1 }
  });
  if (!res.ok && res.status !== 416) return plain('could not reach the storage', 502);
  for (const name of ['Content-Length', 'Content-Range', 'Accept-Ranges']) {
    const value = res.headers.get(name);
    if (value) headers.set(name, value);
  }
  return new Response(res.body, { status: res.status === 200 ? status : res.status, headers });
}
