import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { account, publicAuth, requireSession } from './auth';
import { collections, shared } from './collections';
import type { App } from './env';
import { files } from './files';
import { sharePage } from './page';
import { serveSite, siteSlug, sites } from './sites';

export { CopyToBunny, RenameFile } from './files';

const app = new Hono<App>().basePath('/api');

app.use(async (c, next) => {
  // The session cookie also travels from sibling subdomains, so writes must come from this very origin.
  const { origin } = new URL(c.req.url);
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD' && c.req.header('origin') !== origin) {
    throw new HTTPException(403, { message: 'wrong origin' });
  }
  await next();
});
app.route('/auth', publicAuth);
app.route('/shared', shared);
// Everything below is for the owner only.
app.use(requireSession);
app.route('/', account);
app.route('/', files);
app.route('/', collections);
app.route('/', sites);

app.notFound((c) => c.json({ error: 'not found' }, 404));
app.onError((error, c) => {
  if (error instanceof HTTPException) return c.json({ error: error.message }, error.status);
  if (error instanceof SyntaxError) return c.json({ error: 'bad json' }, 400);
  console.error(error);
  return c.json({ error: 'something broke on the server' }, 500);
});

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const slug = siteSlug(env, url);
    // Before anything of the app: what a website runs must stay on the website's own origin.
    if (slug !== null) return serveSite(request, env, slug);
    if (url.pathname.startsWith('/s/')) return sharePage(request, env);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    const response = await app.fetch(request, env, ctx);
    const headers = new Headers(response.headers);
    headers.set('Cache-Control', 'no-store');
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
    return new Response(response.body, { status: response.status, headers });
  }
} satisfies ExportedHandler<Env>;
