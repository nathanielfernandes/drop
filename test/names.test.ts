import { expect, test } from 'bun:test';
import { ID_PATTERN, linkName, newId } from '../shared/names';

test.each([
  ['IMG_1234.JPG', 'IMG_1234.jpg'],
  ['Été à Paris (1).png', 'Ete-a-Paris-1.png'],
  ['Screen Recording 2026-08-16 at 11.31.32 AM.mov', 'Screen-Recording-2026-08-16-at-11.31.32-AM.mov'],
  ['archive.tar.gz', 'archive.tar.gz'],
  ['Makefile', 'Makefile'],
  ['.env', 'env'],
  ['../../etc/passwd', 'etc-passwd'],
  ['a/../b?x=1#y.html', 'a-.-b-x-1-y.html'],
  ['日本語.png', 'file.png'],
  ['🎄', 'file'],
  ['..', 'file'],
  ['', 'file'],
  ['name.', 'name'],
  ['_', 'file'],
  [`${'x'.repeat(300)}.jpeg`, `${'x'.repeat(80)}.jpeg`]
])('%p is linked as %p', (name, link) => {
  expect(linkName(name)).toBe(link);
  expect(link).toMatch(/^[0-9A-Za-z][0-9A-Za-z._-]*$/);
});

test('ids match what the server accepts', () => {
  for (let i = 0; i < 500; i++) expect(newId()).toMatch(ID_PATTERN);
});
