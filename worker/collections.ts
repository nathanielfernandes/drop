import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { Folder, Share, SharedPage } from '../shared/api';
import { ID_PATTERN } from '../shared/names';
import { thumbPath } from './bunny';
import type { App } from './env';
import { bad, checkName, listFiles, paramId } from './files';

type FolderRow = { id: string; name: string; files: number; bytes: number; cover_id: string | null; cover: string | null };

/** Each folder with its totals and its newest picture. `where` is always written here, never taken from a request. */
async function listFolders(env: Env, where: string, ...params: string[]): Promise<Folder[]> {
  const { results } = await env.DB.prepare(
    `SELECT f.id, f.name, count(x.id) AS files, coalesce(sum(x.size), 0) AS bytes, c.id AS cover_id, c.thumb AS cover
     FROM folders f
     LEFT JOIN files x ON x.folder_id = f.id
     LEFT JOIN files c ON c.id = (
       SELECT id FROM files WHERE folder_id = f.id AND thumb IS NOT NULL ORDER BY created_at DESC, id DESC LIMIT 1
     )
     WHERE ${where} GROUP BY f.id ORDER BY f.name COLLATE NOCASE, f.id`
  )
    .bind(...params)
    .all<FolderRow>();
  return results.map((r) => ({
    id: r.id,
    name: r.name,
    files: r.files,
    bytes: r.bytes,
    coverUrl: r.cover_id && r.cover && `${env.CDN_URL}/${thumbPath(r.cover_id, r.cover)}`
  }));
}

/** Ids as one JSON parameter, because D1 allows only 100 parameters in a statement. */
function idList(ids: unknown): string {
  if (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string' && ID_PATTERN.test(id))) throw bad('bad ids');
  return JSON.stringify(ids);
}

// The browser picks each id here too, so a repeated request changes nothing.
export const collections = new Hono<App>()
  .get('/folders', async (c) => c.json(await listFolders(c.env, 'TRUE')))
  /** Makes a folder, or renames it. */
  .put('/folders/:id', async (c) => {
    const { name } = await c.req.json<{ name: unknown }>();
    await c.env.DB.prepare(
      'INSERT INTO folders (id, name, created_at) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET name = excluded.name'
    )
      .bind(paramId(c), checkName(name), Date.now())
      .run();
    return c.body(null, 204);
  })
  .delete('/folders/:id', async (c) => {
    await c.env.DB.prepare('DELETE FROM folders WHERE id = ?').bind(paramId(c)).run();
    return c.body(null, 204);
  })
  .post('/move', async (c) => {
    const { files, folder } = await c.req.json<{ files: unknown; folder: string | null }>();
    const ids = idList(files);
    if (folder !== null) {
      const found = await c.env.DB.prepare('SELECT 1 FROM folders WHERE id = ?').bind(String(folder)).first();
      if (!found) throw new HTTPException(404, { message: 'no such folder' });
    }
    await c.env.DB.prepare('UPDATE files SET folder_id = ? WHERE id IN (SELECT value FROM json_each(?))')
      .bind(folder, ids)
      .run();
    return c.body(null, 204);
  })
  .get('/shares', async (c) => {
    const { results } = await c.env.DB.prepare(
      `SELECT s.id, s.name, s.created_at AS createdAt, count(i.file_id) AS files, count(i.folder_id) AS folders
       FROM shares s LEFT JOIN share_items i ON i.share_id = s.id GROUP BY s.id ORDER BY s.created_at DESC, s.id`
    ).all<Share>();
    return c.json(results);
  })
  .put('/shares/:id', async (c) => {
    const id = paramId(c);
    const body = await c.req.json<{ name: unknown; files: unknown; folders: unknown }>();
    const name = body.name === '' ? '' : checkName(body.name);
    await c.env.DB.batch([
      c.env.DB.prepare('INSERT INTO shares (id, name, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING').bind(id, name, Date.now()),
      c.env.DB.prepare(
        `INSERT INTO share_items (share_id, file_id)
         SELECT ?, id FROM files WHERE id IN (SELECT value FROM json_each(?)) ON CONFLICT DO NOTHING`
      ).bind(id, idList(body.files)),
      c.env.DB.prepare(
        `INSERT INTO share_items (share_id, folder_id)
         SELECT ?, id FROM folders WHERE id IN (SELECT value FROM json_each(?)) ON CONFLICT DO NOTHING`
      ).bind(id, idList(body.folders))
    ]);
    return c.body(null, 204);
  })
  .delete('/shares/:id', async (c) => {
    await c.env.DB.prepare('DELETE FROM shares WHERE id = ?').bind(paramId(c)).run();
    return c.body(null, 204);
  });

const SHARED_FILES = 'SELECT file_id FROM share_items WHERE share_id = ? AND file_id IS NOT NULL';
const SHARED_FOLDERS = 'SELECT folder_id FROM share_items WHERE share_id = ? AND folder_id IS NOT NULL';

export async function findShare(env: Env, id: string): Promise<SharedPage | null> {
  const share = await env.DB.prepare(
    'SELECT name, (SELECT count(file_id) FROM share_items WHERE share_id = shares.id) AS files FROM shares WHERE id = ?'
  )
    .bind(id)
    .first<{ name: string; files: number }>();
  return share && { ...share, folders: await listFolders(env, `f.id IN (${SHARED_FOLDERS})`, id) };
}

/** Open to anyone who has the link. Every query goes through the items of that one share. */
export const shared = new Hono<App>()
  .use(async (c, next) => {
    const { success } = await c.env.PUBLIC_LIMIT.limit({ key: c.req.header('cf-connecting-ip') ?? 'local' });
    if (!success) throw new HTTPException(429, { message: 'too many requests, wait a minute' });
    await next();
  })
  .get('/:id', async (c) => {
    const share = await findShare(c.env, paramId(c));
    if (!share) throw new HTTPException(404, { message: 'this link does not work any more' });
    return c.json(share);
  })
  .get('/:id/files', async (c) => {
    const id = paramId(c);
    const folder = c.req.query('folder');
    const before = c.req.query('before') ?? '';
    const page = folder
      ? await listFiles(c.env, before, `folder_id = ? AND folder_id IN (${SHARED_FOLDERS})`, folder, id)
      : await listFiles(c.env, before, `id IN (${SHARED_FILES})`, id);
    // Which of the owner's folders a file is in is nobody else's business.
    return c.json({ ...page, files: page.files.map((file) => ({ ...file, folderId: null })) });
  });

/** The newest picture in a share, for the preview of its link. */
export async function findSharedCover(env: Env, share: string): Promise<string | null> {
  const row = await env.DB.prepare(
    `SELECT id, thumb FROM files WHERE (id IN (${SHARED_FILES}) OR folder_id IN (${SHARED_FOLDERS})) AND thumb IS NOT NULL
     ORDER BY created_at DESC, id DESC LIMIT 1`
  )
    .bind(share, share)
    .first<{ id: string; thumb: string }>();
  return row && `${env.CDN_URL}/${thumbPath(row.id, row.thumb)}`;
}

/** Where a shared file is stored, or null when this share does not include it. */
export const findSharedFile = (env: Env, share: string, file: string) =>
  env.DB.prepare(`SELECT name, path FROM files WHERE id = ? AND (id IN (${SHARED_FILES}) OR folder_id IN (${SHARED_FOLDERS}))`)
    .bind(file, share, share)
    .first<{ name: string; path: string }>();
