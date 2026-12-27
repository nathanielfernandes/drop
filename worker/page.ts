import type { SharedPage } from '../shared/api';
import { ID_PATTERN } from '../shared/names';
import { findShare, findSharedCover, findSharedFile } from './collections';

const escape = (text: string) =>
  text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** What chat apps show for the link before anyone opens it. */
function previewTags(title: string, share: SharedPage, cover: string | null): string {
  const files = share.files + share.folders.reduce((n, f) => n + f.files, 0);
  const tags = { 'og:title': title, 'og:description': `${files} ${files === 1 ? 'file' : 'files'}`, 'og:image': cover };
  return Object.entries(tags)
    .map(([name, value]) => (value ? `<meta property="${name}" content="${escape(value)}">` : ''))
    .join('');
}

async function download(request: Request, env: Env, share: string, fileId: string): Promise<Response> {
  const file = await findSharedFile(env, share, fileId);
  if (!file) return new Response('not found', { status: 404 });
  const range = request.headers.get('range');
  const res = await fetch(`${env.CDN_URL}/${file.path}`, { method: request.method, headers: range ? { range } : {} });
  if (!res.ok) return new Response('could not reach the cdn', { status: 502 });
  const headers = new Headers({
    // The CDN is another site, where a browser ignores a request to save instead of show.
    'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`,
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store'
  });
  for (const name of ['Content-Type', 'Content-Length', 'Content-Range', 'Accept-Ranges', 'ETag']) {
    const value = res.headers.get(name);
    if (value) headers.set(name, value);
  }
  return new Response(res.body, { status: res.status, headers });
}

/** `/s/<share>` is the page, and `/s/<share>/<file>` saves one of its files. */
export async function sharePage(request: Request, env: Env): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405 });
  const url = new URL(request.url);
  const [id = '', fileId] = url.pathname.slice('/s/'.length).split('/');
  const { success } = await env.PUBLIC_LIMIT.limit({ key: request.headers.get('cf-connecting-ip') ?? 'local' });
  if (!success) return new Response('too many requests, wait a minute', { status: 429 });
  if (fileId) return download(request, env, id, fileId);

  const share = ID_PATTERN.test(id) ? await findShare(env, id) : null;
  const page = await env.ASSETS.fetch(new URL('/shared', url));
  const headers = new Headers(page.headers);
  headers.delete('ETag');
  headers.set('Cache-Control', 'no-store');
  const response = new Response(page.body, { status: share ? 200 : 404, headers });
  if (!share) return response;
  const title = share.name || 'shared files';
  const tags = previewTags(title, share, await findSharedCover(env, id));
  return new HTMLRewriter()
    .on('title', { element: (el) => void el.setInnerContent(title) })
    .on('head', { element: (el) => void el.append(tags, { html: true }) })
    .transform(response);
}
