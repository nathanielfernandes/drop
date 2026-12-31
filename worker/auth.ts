import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON
} from '@simplewebauthn/server';
import { Hono, type MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { HTTPException } from 'hono/http-exception';
import type { Device, Settings } from '../shared/api';
import type { App, Ctx } from './env';

const COOKIE = '__Host-drop';
const DAY = 86_400_000;
const SESSION_MS = 90 * DAY;
const CHALLENGE_MS = 5 * 60_000;
const INVITE_MS = 10 * 60_000;
// EdDSA, ES256, RS256: between them, every passkey provider.
const ALGORITHMS = [-8, -7, -257];
// An ended session keeps its row until its challenge expires, so that its sign-in cannot be replayed.
const END_SESSION = "UPDATE sessions SET hash = 'ended:' || hash, expires_at = ? WHERE";

const utf8 = new TextEncoder();
const base64url = (bytes: Uint8Array) => bytes.toBase64({ alphabet: 'base64url', omitPadding: true });
const randomToken = () => base64url(crypto.getRandomValues(new Uint8Array(32)));
const sha256 = async (text: string) =>
  new Uint8Array(await crypto.subtle.digest('SHA-256', utf8.encode(text))).toHex();
const site = (c: Ctx) => new URL(c.req.url);

const hmacKey = (env: Env) =>
  crypto.subtle.importKey('raw', utf8.encode(env.AUTH_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
    'verify'
  ]);

/** 16 random bytes, the expiry, and an HMAC over both: strangers asking for challenges store nothing. */
async function newChallenge(env: Env): Promise<Uint8Array<ArrayBuffer>> {
  const out = new Uint8Array(56);
  crypto.getRandomValues(out.subarray(0, 16));
  new DataView(out.buffer).setFloat64(16, Date.now() + CHALLENGE_MS);
  out.set(new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(env), out.subarray(0, 24))), 24);
  return out;
}

const challengeCheck = (env: Env) => async (challenge: string) => {
  const bytes = Uint8Array.fromBase64(challenge, { alphabet: 'base64url' });
  if (bytes.length !== 56 || new DataView(bytes.buffer).getFloat64(16) < Date.now()) return false;
  return crypto.subtle.verify('HMAC', await hmacKey(env), bytes.subarray(24), bytes.subarray(0, 24));
};

const usedChallenge = (clientDataJSON: string): string =>
  JSON.parse(new TextDecoder().decode(Uint8Array.fromBase64(clientDataJSON, { alphabet: 'base64url' }))).challenge;

function sendCookie(c: Ctx, token: string) {
  setCookie(c, COOKIE, token, {
    path: '/',
    secure: true,
    httpOnly: true,
    sameSite: 'Lax',
    maxAge: SESSION_MS / 1000
  });
}

async function startSession(c: Ctx, credentialId: string, clientDataJSON: string) {
  const token = randomToken();
  const now = Date.now();
  const [, made] = await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now),
    c.env.DB.prepare(
      'INSERT INTO sessions (hash, credential_id, challenge, expires_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING'
    ).bind(await sha256(token), credentialId, usedChallenge(clientDataJSON), now + SESSION_MS)
  ]);
  if (!made!.meta.changes) throw new HTTPException(403, { message: 'this sign-in was already used' });
  sendCookie(c, token);
}

export const requireSession: MiddlewareHandler<App> = async (c, next) => {
  const token = getCookie(c, COOKIE);
  const hash = token && (await sha256(token));
  const now = Date.now();
  const row =
    hash &&
    (await c.env.DB.prepare('SELECT credential_id, expires_at FROM sessions WHERE hash = ? AND expires_at > ?')
      .bind(hash, now)
      .first<{ credential_id: string; expires_at: number }>());
  if (!row) throw new HTTPException(401, { message: 'signed out' });
  c.set('credentialId', row.credential_id);
  // Used devices stay signed in; the write happens at most once a day.
  if (row.expires_at < now + SESSION_MS - DAY) {
    await c.env.DB.prepare('UPDATE sessions SET expires_at = ? WHERE hash = ?').bind(now + SESSION_MS, hash).run();
    sendCookie(c, token!);
  }
  await next();
};

function deviceLabel(userAgent: string): string {
  const system = /iPhone|iPad|Android|Windows|CrOS|Mac|Linux/.exec(userAgent)?.[0] ?? 'Unknown device';
  const browser =
    /Edg|OPR|Firefox|FxiOS|CriOS|Chrome|Safari/.exec(userAgent.replace(/^.*?(?=Edg|OPR)/, ''))?.[0] ?? '';
  const names: Record<string, string> = { Edg: 'Edge', OPR: 'Opera', FxiOS: 'Firefox', CriOS: 'Chrome', CrOS: 'ChromeOS' };
  return [names[system] ?? system, names[browser] ?? browser].filter(Boolean).join(', ');
}

/** Reachable while signed out. Making a passkey needs an invite; signing in needs a passkey. */
export const publicAuth = new Hono<App>()
  .use(async (c, next) => {
    const { success } = await c.env.AUTH_LIMIT.limit({ key: c.req.header('cf-connecting-ip') ?? 'local' });
    if (!success) throw new HTTPException(429, { message: 'too many tries, wait a minute' });
    await next();
  })
  .post('/login/options', async (c) =>
    c.json(
      await generateAuthenticationOptions({
        rpID: site(c).hostname,
        challenge: await newChallenge(c.env),
        userVerification: 'required'
      })
    )
  )
  .post('/login', async (c) => {
    const { response } = await c.req.json<{ response: AuthenticationResponseJSON }>();
    const row = await c.env.DB.prepare('SELECT id, public_key, counter FROM credentials WHERE id = ?')
      .bind(String(response?.id))
      .first<{ id: string; public_key: ArrayBuffer | number[]; counter: number }>();
    if (!row) throw new HTTPException(403, { message: 'this passkey is not registered here' });
    const result = await verifyAuthenticationResponse({
      response,
      expectedChallenge: challengeCheck(c.env),
      expectedOrigin: site(c).origin,
      expectedRPID: site(c).hostname,
      credential: { id: row.id, publicKey: new Uint8Array(row.public_key), counter: row.counter }
    }).catch(() => null);
    if (!result?.verified) throw new HTTPException(403, { message: 'sign-in failed, try again' });
    await startSession(c, row.id, response.response.clientDataJSON);
    await c.env.DB.prepare('UPDATE credentials SET counter = ?, used_at = ? WHERE id = ?')
      .bind(result.authenticationInfo.newCounter, Date.now(), row.id)
      .run();
    return c.body(null, 204);
  })
  .post('/register/options', async (c) => {
    const { invite } = await c.req.json<{ invite: string }>();
    const valid = await c.env.DB.prepare('SELECT 1 FROM invites WHERE hash = ? AND expires_at > ?')
      .bind(await sha256(String(invite)), Date.now())
      .first();
    if (!valid) throw new HTTPException(403, { message: 'this link was used or has expired' });
    const { results } = await c.env.DB.prepare('SELECT id, transports FROM credentials').all<{
      id: string;
      transports: string;
    }>();
    return c.json(
      await generateRegistrationOptions({
        rpName: 'drop',
        rpID: site(c).hostname,
        userName: 'owner',
        userDisplayName: 'owner',
        challenge: await newChallenge(c.env),
        excludeCredentials: results.map((r) => ({ id: r.id, transports: JSON.parse(r.transports) })),
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
        supportedAlgorithmIDs: ALGORITHMS
      })
    );
  })
  .post('/register', async (c) => {
    const { invite, response } = await c.req.json<{ invite: string; response: RegistrationResponseJSON }>();
    const result = await verifyRegistrationResponse({
      response,
      expectedChallenge: challengeCheck(c.env),
      expectedOrigin: site(c).origin,
      expectedRPID: site(c).hostname,
      supportedAlgorithmIDs: ALGORITHMS
    }).catch(() => null);
    if (!result?.verified) throw new HTTPException(403, { message: 'could not verify that passkey' });
    const now = Date.now();
    // Taking the invite and checking it is one statement, so it works exactly once.
    const taken = await c.env.DB.prepare('DELETE FROM invites WHERE hash = ? AND expires_at > ? RETURNING hash')
      .bind(await sha256(String(invite)), now)
      .first();
    if (!taken) throw new HTTPException(403, { message: 'this link was used or has expired' });
    const { credential } = result.registrationInfo;
    await c.env.DB.prepare(
      `INSERT INTO credentials (id, public_key, counter, transports, label, created_at, used_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        credential.id,
        credential.publicKey,
        credential.counter,
        JSON.stringify(credential.transports ?? []),
        deviceLabel(c.req.header('user-agent') ?? ''),
        now,
        now
      )
      .run();
    await startSession(c, credential.id, response.response.clientDataJSON);
    return c.body(null, 204);
  });

export const account = new Hono<App>()
  .get('/settings', async (c) => {
    const [credentials, totals] = await c.env.DB.batch([
      c.env.DB.prepare('SELECT id, label, used_at FROM credentials ORDER BY created_at'),
      c.env.DB.prepare('SELECT count(*) AS files, coalesce(sum(size), 0) AS bytes FROM files')
    ]);
    const devices = (
      credentials!.results as { id: string; label: string; used_at: number }[]
    ).map(
      (r): Device => ({
        id: r.id,
        label: r.label,
        usedAt: r.used_at,
        current: r.id === c.var.credentialId
      })
    );
    const { files, bytes } = totals!.results[0] as { files: number; bytes: number };
    return c.json<Settings>({ devices, purges: Boolean(c.env.BUNNY_API_KEY), files, bytes, sites: c.env.SITES });
  })
  .post('/invites', async (c) => {
    const code = randomToken();
    const now = Date.now();
    await c.env.DB.batch([
      c.env.DB.prepare('DELETE FROM invites WHERE expires_at < ?').bind(now),
      c.env.DB.prepare('INSERT INTO invites (hash, expires_at) VALUES (?, ?)').bind(await sha256(code), now + INVITE_MS)
    ]);
    return c.json({ url: `${site(c).origin}/#invite=${code}` });
  })
  .delete('/devices/:id', async (c) => {
    // Its sessions go with it (ON DELETE CASCADE), and so does any setup link it may have made.
    const [removed] = await c.env.DB.batch([
      c.env.DB.prepare('DELETE FROM credentials WHERE id = ? AND id <> ?').bind(c.req.param('id'), c.var.credentialId),
      c.env.DB.prepare('DELETE FROM invites')
    ]);
    if (!removed!.meta.changes) throw new HTTPException(400, { message: 'cannot remove the passkey in use' });
    return c.body(null, 204);
  })
  /** Devices that sync a passkey share one, so removing it cannot sign out a single lost phone. This does. */
  .post('/logout-others', async (c) => {
    await c.env.DB.batch([
      c.env.DB.prepare(`${END_SESSION} hash <> ? AND hash NOT LIKE 'ended:%'`).bind(
        Date.now() + CHALLENGE_MS,
        await sha256(getCookie(c, COOKIE)!)
      ),
      c.env.DB.prepare('DELETE FROM invites')
    ]);
    return c.body(null, 204);
  })
  .post('/logout', async (c) => {
    await c.env.DB.prepare(`${END_SESSION} hash = ?`)
      .bind(Date.now() + CHALLENGE_MS, await sha256(getCookie(c, COOKIE)!))
      .run();
    deleteCookie(c, COOKIE, { path: '/', secure: true });
    return c.body(null, 204);
  });
