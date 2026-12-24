// Sends the Bunny keys in .env to the Worker, and makes AUTH_SECRET the first time.
// Values go to wrangler through stdin, so they never show in output or the process list.
//   bun run secrets
import { $ } from 'bun';

const listed = await $`bunx --no-install wrangler secret list --format json`.nothrow().quiet();
const existing = new Set(listed.exitCode === 0 ? (listed.json() as { name: string }[]).map((s) => s.name) : []);

const secrets: Record<string, string> = {};
for (const name of ['BUNNY_STORAGE_KEY', 'BUNNY_API_KEY']) {
  const value = process.env[name];
  if (value) secrets[name] = value;
}
if (!secrets.BUNNY_STORAGE_KEY && !existing.has('BUNNY_STORAGE_KEY')) {
  throw new Error('put BUNNY_STORAGE_KEY in .env first, see .env.example');
}
if (!existing.has('AUTH_SECRET')) secrets.AUTH_SECRET = crypto.getRandomValues(new Uint8Array(32)).toHex();

const names = Object.keys(secrets);
if (names.length) await $`bunx --no-install wrangler secret bulk < ${new Response(JSON.stringify(secrets))}`.quiet();
console.log(names.length ? `set ${names.join(', ')}` : 'nothing to set');
