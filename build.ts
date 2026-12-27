// Builds the web app into dist/: hashed files in assets/, the page, the service worker, and public/ as it is.
import { cp, rm } from 'node:fs/promises';
import { config } from './tools/config';

await rm('dist', { recursive: true, force: true });
await cp('public', 'dist', { recursive: true });
const headers = await Bun.file('public/_headers').text();
await Bun.write('dist/_headers', headers.replaceAll('%CDN%', (await config()).cdnUrl));

const app = await Bun.build({
  // The owner's app, the page behind a share link, and the look of both.
  entrypoints: ['src/app.tsx', 'src/public.tsx', 'src/style.css'],
  outdir: 'dist/assets',
  naming: { entry: '[name]-[hash].[ext]', chunk: '[name]-[hash].[ext]', asset: '[name]-[hash].[ext]' },
  // The video converter is large, and loads only when a video needs it.
  splitting: true,
  minify: true,
  define: { 'process.env.NODE_ENV': '"production"' }
});
async function page(from: string, to: string, entry: string): Promise<string> {
  const file = (start: string, ext: string) => {
    const names = app.outputs.filter((o) => o.kind !== 'chunk').map((o) => o.path.split('/').pop()!);
    const name = names.find((n) => n.startsWith(start) && n.endsWith(ext));
    if (!name) throw new Error(`the build made no ${start}*${ext}`);
    return `/assets/${name}`;
  };
  const html = (await Bun.file(from).text())
    .replace('%JS%', file(`${entry}-`, '.js'))
    .replace('%CSS%', file('style-', '.css'));
  await Bun.write(to, html);
  return html;
}
const html = await page('src/index.html', 'dist/index.html', 'app');
await page('src/shared.html', 'dist/shared.html', 'public');

await Bun.build({
  entrypoints: ['sw/index.ts'],
  outdir: 'dist',
  naming: 'sw.[ext]',
  minify: true,
  define: { VERSION: JSON.stringify(Bun.hash(html).toString(36)) }
});
