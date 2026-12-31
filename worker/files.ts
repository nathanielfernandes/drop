import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import {
  MAX_SIZE,
  PART_SIZE,
  THUMB_MAX,
  type FileItem,
  type FileMeta,
  type FilePage,
  type PendingUpload,
  type RenameResult,
  type RenameStatus,
  type UploadStatus
} from '../shared/api';
import { ID_PATTERN, linkName } from '../shared/names';
import { duplicate, folder, removeFolder, store, storeLarge, thumbPath } from './bunny';
import type { App, Ctx } from './env';

const PAGE = 60;
const COLUMNS = 'id, name, path, type, size, width, height, thumb, created_at, folder_id';
// The folder may have been deleted since the upload began.
const VALUES = '?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT id FROM folders WHERE id = ?)';

type FileRow = {
  id: string;
  name: string;
  path: string;
  type: string;
  size: number;
  width: number | null;
  height: number | null;
  thumb: string | null;
  created_at: number;
  folder_id: string | null;
};
type UploadRow = FileRow & { r2_upload_id: string; state: 'open' | 'copying' | 'failed' };

export const bad = (message: string) => new HTTPException(400, { message });

function toItem(env: Env, row: FileRow): FileItem {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    size: row.size,
    width: row.width,
    height: row.height,
    createdAt: row.created_at,
    url: `${env.CDN_URL}/${row.path}`,
    thumbUrl: row.thumb && `${env.CDN_URL}/${thumbPath(row.id, row.thumb)}`,
    folderId: row.folder_id
  };
}

/** A page of files, newest first. `where` is always written in this code, never taken from a request. */
export async function listFiles(env: Env, before: string, where: string, ...params: string[]): Promise<FilePage> {
  const [time, lastId] = before.split('_');
  const { results } = await env.DB.prepare(
    `SELECT ${COLUMNS} FROM files WHERE (created_at, id) < (?, ?) AND ${where}
     ORDER BY created_at DESC, id DESC LIMIT ?`
  )
    .bind(Number(time) || Number.MAX_SAFE_INTEGER, lastId ?? '', ...params, PAGE + 1)
    .all<FileRow>();
  const page = results.slice(0, PAGE);
  const last = page.at(-1);
  return {
    files: page.map((row) => toItem(env, row)),
    next: results.length > PAGE && last ? `${last.created_at}_${last.id}` : null
  };
}

export function paramId(c: Ctx): string {
  const id = c.req.param('id') ?? '';
  if (!ID_PATTERN.test(id)) throw bad('bad id');
  return id;
}

export function checkName(name: unknown): string {
  const trimmed = typeof name === 'string' ? name.trim() : '';
  if (!trimmed || trimmed.length > 1024) throw bad('bad name');
  return trimmed;
}

function toRow(id: string, meta: FileMeta): FileRow {
  const side = (n: unknown) => (Number.isInteger(n) && (n as number) > 0 ? (n as number) : null);
  const name = checkName(meta.name);
  if (!Number.isInteger(meta.size) || meta.size < 0) throw bad('bad size');
  return {
    id,
    name,
    path: folder(id) + linkName(name),
    type: typeof meta.type === 'string' ? meta.type.slice(0, 200) : '',
    size: meta.size,
    width: side(meta.width),
    height: side(meta.height),
    thumb: meta.thumb === 'webp' || meta.thumb === 'jpg' ? meta.thumb : null,
    created_at: Date.now(),
    folder_id: typeof meta.folderId === 'string' ? meta.folderId : null
  };
}

const values = (r: FileRow) => [
  r.id,
  r.name,
  r.path,
  r.type,
  r.size,
  r.width,
  r.height,
  r.thumb,
  r.created_at,
  r.folder_id
];

const findFile = (env: Env, id: string) =>
  env.DB.prepare(`SELECT ${COLUMNS} FROM files WHERE id = ?`).bind(id).first<FileRow>();
const findUpload = (env: Env, id: string) =>
  env.DB.prepare(`SELECT ${COLUMNS}, r2_upload_id, state FROM uploads WHERE id = ?`).bind(id).first<UploadRow>();

/** The file under its old name stays, so links already shared keep working. Deleting the file removes both. */
async function rename(env: Env, id: string, name: string, job: string): Promise<FileRow> {
  const file = await findFile(env, id);
  if (!file) throw new HTTPException(404, { message: 'no such file' });
  const path = folder(id) + linkName(name);
  if (path !== file.path) await duplicate(env, file.path, path, file.size, file.type);
  const { meta } = await env.DB.prepare('UPDATE files SET name = ?, path = ? WHERE id = ? AND renaming = ?')
    .bind(name, path, id, job)
    .run();
  if (!meta.changes) {
    const now = await findFile(env, id);
    // A later rename took over.
    if (now) return now;
    // Deleted while it was copying: take the copy back.
    await removeFolder(env, id);
    throw new HTTPException(404, { message: 'no such file' });
  }
  return { ...file, name, path };
}

export function bodyLength(c: Ctx, max: number): number {
  const header = c.req.header('content-length');
  const length = Number(header);
  if (!header || !Number.isInteger(length)) throw new HTTPException(411, { message: 'length required' });
  if (length > max) throw new HTTPException(413, { message: 'too large' });
  return length;
}

// The browser picks each id, so a request it repeats after a lost answer never makes a second copy.
export const files = new Hono<App>()
  .get('/files', async (c) => {
    const { before = '', q = '', folder: inside = '' } = c.req.query();
    const named = 'instr(lower(name), lower(?)) > 0';
    if (inside) return c.json(await listFiles(c.env, before, `folder_id = ? AND (? = '' OR ${named})`, inside, q, q));
    // Outside a folder, a search looks in all of them.
    return c.json(await (q ? listFiles(c.env, before, named, q) : listFiles(c.env, before, 'folder_id IS NULL')));
  })
  .put('/files/:id', async (c) => {
    const id = paramId(c);
    const size = bodyLength(c, PART_SIZE);
    let meta: FileMeta;
    try {
      meta = JSON.parse(decodeURIComponent(c.req.header('x-file') ?? ''));
    } catch {
      throw bad('bad x-file header');
    }
    // Some versions of Safari send a file from disk as an empty body (WebKit bug 319985).
    if (meta.size !== size) throw bad('the file did not arrive whole');
    const existing = await findFile(c.env, id);
    if (existing) return c.json(toItem(c.env, existing));
    const row = toRow(id, meta);
    await store(c.env, row.path, c.req.raw.body, size, row.type);
    await c.env.DB.prepare(`INSERT INTO files (${COLUMNS}) VALUES (${VALUES}) ON CONFLICT DO NOTHING`)
      .bind(...values(row))
      .run();
    return c.json(toItem(c.env, row));
  })
  .put('/files/:id/thumb', async (c) => {
    const id = paramId(c);
    const size = bodyLength(c, THUMB_MAX);
    const type = c.req.header('content-type');
    if (type !== 'image/webp' && type !== 'image/jpeg') throw bad('bad thumbnail type');
    await store(c.env, thumbPath(id, type === 'image/webp' ? 'webp' : 'jpg'), c.req.raw.body, size, type);
    return c.body(null, 204);
  })
  .patch('/files/:id', async (c) => {
    const id = paramId(c);
    const name = checkName((await c.req.json<{ name: unknown }>()).name);
    const file = await findFile(c.env, id);
    if (!file) throw new HTTPException(404, { message: 'no such file' });
    const job = crypto.randomUUID();
    await c.env.DB.prepare('UPDATE files SET renaming = ? WHERE id = ?').bind(job, id).run();
    if (file.size <= PART_SIZE || file.path === folder(id) + linkName(name)) {
      return c.json<RenameResult>({ file: toItem(c.env, await rename(c.env, id, name, job)) });
    }
    await c.env.RENAME.create({ id: job, params: { id, name, job } });
    return c.json<RenameResult>({ job });
  })
  .get('/files/:id/rename/:job', async (c) => {
    const { status } = await (await c.env.RENAME.get(c.req.param('job'))).status();
    if (status === 'errored' || status === 'terminated') return c.json<RenameStatus>({ state: 'failed' });
    if (status !== 'complete') return c.json<RenameStatus>({ state: 'working' });
    const file = await findFile(c.env, paramId(c));
    return c.json<RenameStatus>(file ? { state: 'done', file: toItem(c.env, file) } : { state: 'failed' });
  })
  /** Deletes a file, or cancels an upload at any stage. */
  .delete('/files/:id', async (c) => {
    const id = paramId(c);
    const upload = await findUpload(c.env, id);
    if (upload) {
      await c.env.DB.prepare('DELETE FROM uploads WHERE id = ?').bind(id).run();
      if (upload.state === 'open') {
        const parts = c.env.STAGING.resumeMultipartUpload(id, upload.r2_upload_id);
        // Already joined into one object: that is deleted below, and there are no parts left to drop.
        await parts.abort().catch(() => {});
      }
      await c.env.STAGING.delete(id);
    }
    const file = await findFile(c.env, id);
    await removeFolder(c.env, id);
    const gone = await c.env.DB.prepare('DELETE FROM files WHERE id = ? RETURNING path').bind(id).first<{ path: string }>();
    // A rename finished in between, so its copy may have come after the folder went.
    if (gone && gone.path !== file?.path) await removeFolder(c.env, id);
    return c.body(null, 204);
  })
  .get('/uploads', async (c) => {
    const { results } = await c.env.DB.prepare(
      "SELECT id, name, size, folder_id AS folderId, state FROM uploads WHERE state <> 'open' ORDER BY created_at DESC"
    ).all<PendingUpload>();
    return c.json(results);
  })
  .post('/uploads/:id', async (c) => {
    const id = paramId(c);
    if ((await findUpload(c.env, id)) || (await findFile(c.env, id))) return c.body(null, 204);
    const row = toRow(id, await c.req.json<FileMeta>());
    if (row.size > MAX_SIZE) throw new HTTPException(413, { message: 'too large' });
    const { uploadId } = await c.env.STAGING.createMultipartUpload(id);
    await c.env.DB.batch([
      // The bucket drops staged parts after 7 days; their rows go here.
      c.env.DB.prepare('DELETE FROM uploads WHERE created_at < ?').bind(Date.now() - 7 * 86_400_000),
      c.env.DB.prepare(
        `INSERT INTO uploads (${COLUMNS}, r2_upload_id) VALUES (${VALUES}, ?) ON CONFLICT DO NOTHING`
      ).bind(...values(row), uploadId)
    ]);
    return c.body(null, 204);
  })
  .put('/uploads/:id/parts/:part', async (c) => {
    const id = paramId(c);
    bodyLength(c, PART_SIZE);
    const part = Number(c.req.param('part'));
    if (!Number.isInteger(part) || part < 1 || part > 10_000 || !c.req.raw.body) throw bad('bad part');
    const upload = await findUpload(c.env, id);
    if (upload?.state !== 'open') throw new HTTPException(409, { message: 'this upload is closed' });
    const { etag } = await c.env.STAGING.resumeMultipartUpload(id, upload.r2_upload_id).uploadPart(part, c.req.raw.body);
    return c.json({ etag });
  })
  .post('/uploads/:id/complete', async (c) => {
    const id = paramId(c);
    const upload = await findUpload(c.env, id);
    if (!upload) {
      if (await findFile(c.env, id)) return c.body(null, 204);
      throw new HTTPException(404, { message: 'no such upload' });
    }
    if (upload.state === 'copying') return c.body(null, 204);
    if (upload.state === 'open' && !(await c.env.STAGING.head(id))) {
      const { etags } = await c.req.json<{ etags: string[] }>();
      const parts = etags.map((etag, i) => ({ partNumber: i + 1, etag }));
      const object = await c.env.STAGING.resumeMultipartUpload(id, upload.r2_upload_id).complete(parts);
      if (object.size !== upload.size) throw bad('the parts do not add up to the file');
    }
    // Started before it is marked, so a failure in between can be retried. Two copies at once do no harm.
    await c.env.COPY.create({ params: { id } });
    await c.env.DB.prepare("UPDATE uploads SET state = 'copying' WHERE id = ?").bind(id).run();
    return c.body(null, 204);
  })
  .get('/uploads/:id', async (c) => {
    const id = paramId(c);
    const file = await findFile(c.env, id);
    if (file) return c.json<UploadStatus>({ state: 'done', file: toItem(c.env, file) });
    const upload = await findUpload(c.env, id);
    if (!upload) throw new HTTPException(404, { message: 'no such upload' });
    return c.json<UploadStatus>({ state: upload.state });
  });

/** Renames a file too large to copy while the browser waits. */
export class RenameFile extends WorkflowEntrypoint<Env, { id: string; name: string; job: string }> {
  override async run(event: Readonly<WorkflowEvent<{ id: string; name: string; job: string }>>, step: WorkflowStep) {
    const { id, name, job } = event.payload;
    await step.do(
      'rename',
      { retries: { limit: 3, delay: '5 seconds', backoff: 'exponential' }, timeout: '1 hour' },
      async () => {
        if (await findFile(this.env, id)) await rename(this.env, id, name, job);
        // Deleted before or between tries, which may have left a copy behind.
        else await removeFolder(this.env, id);
      }
    );
  }
}

/** Gets a staged file to Bunny. Runs on Cloudflare, so the phone or tab that sent it can close. */
export class CopyToBunny extends WorkflowEntrypoint<Env, { id: string }> {
  override async run(event: Readonly<WorkflowEvent<{ id: string }>>, step: WorkflowStep) {
    const { id } = event.payload;
    const { env } = this;
    try {
      await step.do(
        'copy',
        { retries: { limit: 4, delay: '10 seconds', backoff: 'exponential' }, timeout: '1 hour' },
        async () => {
          const upload = await findUpload(env, id);
          if (!upload) return;
          const object = await env.STAGING.get(id);
          if (!object) throw new Error('the staged file is gone');
          await storeLarge(env, upload.path, object.body, object.size, upload.type);
        }
      );
      await step.do('publish', async () => {
        const [added] = await env.DB.batch([
          env.DB.prepare(
            `INSERT INTO files (${COLUMNS}) SELECT ${COLUMNS} FROM uploads WHERE id = ? ON CONFLICT DO NOTHING`
          ).bind(id),
          env.DB.prepare('DELETE FROM uploads WHERE id = ?').bind(id)
        ]);
        // Cancelled while it was copying: take the copy back.
        if (!added!.meta.changes && !(await findFile(env, id))) await removeFolder(env, id);
      });
      await step.do('clean up', () => env.STAGING.delete(id));
    } catch (error) {
      await step.do('mark failed', async () => {
        await env.DB.prepare("UPDATE uploads SET state = 'failed' WHERE id = ?").bind(id).run();
      });
      throw error;
    }
  }
}
