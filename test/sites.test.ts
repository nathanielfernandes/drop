import { expect, test } from 'bun:test';
import { SLUG_PATTERN, candidates, findRoot, newSlug } from '../shared/sites';

test.each<[string, string[], string | null]>([
  ['a bare site', ['index.html', 'a.css'], ''],
  ['a site in one folder', ['me/index.html', 'me/a.css'], 'me/'],
  ['a site in nested folders', ['a/b/index.html', 'a/b/c.css'], 'a/b/'],
  ['a zip made on a mac', ['__MACOSX/me/._index.html', 'me/.DS_Store', 'me/index.html'], 'me/'],
  ['a built project', ['me/package.json', 'me/index.html', 'me/src/a.ts', 'me/dist/index.html'], 'me/dist/'],
  ['a build next to its sources', ['me/readme.md', 'me/build/index.html'], 'me/build/'],
  ['a site with a folder called dist', ['index.html', 'dist/index.html'], ''],
  ['photos', ['trip/a.jpg', 'trip/b.jpg'], null],
  ['a page deep inside something else', ['x/a.txt', 'x/docs/index.html'], null],
  ['nothing', [], null]
])('finds the root of %s', (_, paths, root) => {
  expect(findRoot(paths)?.root ?? null).toBe(root);
});

test('leaves out what must not be published', () => {
  const paths = ['index.html', '.env', '.git/config', 'node_modules/x/index.js', 'a/.env.local', '.well-known/a.json'];
  expect(findRoot(paths)!.paths).toEqual(['index.html', '.well-known/a.json']);
});

test('says when a project is not built', () => {
  expect(findRoot(['package.json', 'index.html'])!.source).toBe(true);
  expect(findRoot(['package.json', 'index.html', 'dist/index.html'])!.source).toBe(false);
});

test('looks for a page the way static hosts do', () => {
  expect(candidates('')).toEqual(['index.html']);
  expect(candidates('blog/')).toEqual(['blog/index.html']);
  expect(candidates('blog')).toEqual(['blog', 'blog.html', 'blog/index.html']);
});

test.each(['My Portfolio (1)', '日本語', '---', 'x'.repeat(200), 'a--b'])('an address for %p is valid', (name) => {
  expect(newSlug(name)).toMatch(SLUG_PATTERN);
});
