// Prints a one-time link that registers a passkey. For the first device, or when every passkey is lost.
//   bun run invite [--local]
import { $ } from 'bun';
import { renderUnicodeCompact } from 'uqr';
import { config } from './config';

const HOURS = 24;
const local = process.argv.includes('--local');
const code = crypto.getRandomValues(new Uint8Array(32)).toBase64({ alphabet: 'base64url', omitPadding: true });
const hash = new Bun.CryptoHasher('sha256').update(code).digest('hex');
const sql = `INSERT INTO invites (hash, expires_at) VALUES ('${hash}', ${Date.now() + HOURS * 3_600_000})`;
await $`bunx --no-install wrangler d1 execute drop ${local ? '--local' : '--remote'} --yes --command ${sql}`.quiet();
const url = `${local ? 'http://localhost:8787' : (await config()).siteUrl}/#invite=${code}`;
console.log(`${renderUnicodeCompact(url)}\n\n${url}\n\nworks once, for ${HOURS} hours.`);
