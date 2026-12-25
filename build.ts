// Builds the web app into dist/: hashed files in assets/, the page, the service worker, and public/ as it is.
import { cp, rm } from 'node:fs/promises';
import { config } from './tools/config';

await rm('dist', { recursive: true, force: true });
await cp('public', 'dist', { recursive: true });
const headers = await Bun.file('public/_headers').text();
await Bun.write('dist/_headers', headers.replaceAll('%CDN%', (await config()).cdnUrl));

const app = await Bun.build({
  entrypoints: ['src/app.tsx'],
  outdir: 'dist/assets',
  naming: { entry: '[name]-[hash].[ext]', chunk: '[name]-[hash].[ext]', asset: '[name]-[hash].[ext]' },
  // The video converter is large, and loads only when a video needs it.
  splitting: true,
  minify: true,
  define: { 'process.env.NODE_ENV': '"production"' }
});
const file = (ext: string) => {
  const output = app.outputs.find((o) => o.kind !== 'chunk' && o.path.endsWith(ext));
  if (!output) throw new Error(`the build made no ${ext} file`);
  return `/assets/${output.path.split('/').pop()}`;
};
const [js, css] = [file('.js'), file('.css')];
const html = await Bun.file('src/index.html').text();
await Bun.write('dist/index.html', html.replace('%JS%', js).replace('%CSS%', css));

await Bun.build({
  entrypoints: ['sw/index.ts'],
  outdir: 'dist',
  naming: 'sw.[ext]',
  minify: true,
  define: { VERSION: JSON.stringify(Bun.hash(js + css + html).toString(36)) }
});
