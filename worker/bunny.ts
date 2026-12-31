import { connect } from 'cloudflare:sockets';
import { HTTPException } from 'hono/http-exception';

/** Everything one upload stores lives in its own folder, so deleting the folder deletes it all. */
export const folder = (id: string) => `d/${id}/`;
export const thumbPath = (id: string, ext: string) => `${folder(id)}_/thumb.${ext}`;

function uploadHeaders(env: Env, type: string): Record<string, string> {
  const headers: Record<string, string> = { AccessKey: env.BUNNY_STORAGE_KEY };
  // Without a type Bunny goes by the extension.
  if (/^[\w.+-]+\/[\w.+-]+$/.test(type)) {
    headers['Override-Content-Type'] = type.startsWith('text/') ? `${type}; charset=utf-8` : type;
  }
  return headers;
}

/** Streams `size` bytes into Bunny. Nothing is buffered, and a body of another length fails. */
export async function store(
  env: Env,
  path: string,
  body: ReadableStream<Uint8Array> | null,
  size: number,
  type: string
): Promise<void> {
  let payload: BodyInit = '';
  if (size > 0) {
    if (!body) throw new HTTPException(400, { message: 'missing body' });
    const fixed = new FixedLengthStream(size);
    // A failure here also errors the readable side, which rejects the fetch below.
    body.pipeTo(fixed.writable).catch(() => {});
    payload = fixed.readable;
  }
  const res = await fetch(`${env.BUNNY_ENDPOINT}/${path}`, {
    method: 'PUT',
    headers: uploadHeaders(env, type),
    body: payload
  });
  await res.body?.cancel();
  if (res.status !== 201) throw new Error(`Bunny answered ${res.status} to PUT ${path}`);
}

/**
 * Sends a file of any size. `fetch` from a Worker refuses bodies over 100 MiB and Bunny takes a file only in one
 * piece, so this writes the same PUT request to a TLS socket, which has no limit.
 */
export async function storeLarge(
  env: Env,
  path: string,
  body: ReadableStream<Uint8Array>,
  size: number,
  type: string
): Promise<void> {
  const url = new URL(`${env.BUNNY_ENDPOINT}/${path}`);
  const headers = { ...uploadHeaders(env, type), Host: url.host, 'Content-Length': size, Connection: 'close' };
  const head = Object.entries(headers).map(([name, value]) => `${name}: ${value}\r\n`);

  const socket = connect({ hostname: url.hostname, port: 443 }, { secureTransport: 'on', allowHalfOpen: true });
  try {
    const writer = socket.writable.getWriter();
    await writer.write(new TextEncoder().encode(`PUT ${url.pathname} HTTP/1.1\r\n${head.join('')}\r\n`));
    writer.releaseLock();
    const reply = new Response(socket.readable).text();
    const sent = body.pipeTo(socket.writable, { preventClose: true });
    // A reply before the last byte is a refusal, so there is no point in sending the rest.
    const text = await Promise.race([sent.then(() => reply), reply]);
    sent.catch(() => {});
    const status = /^HTTP\/1\.1 (\d{3})/.exec(text)?.[1];
    if (status !== '201') throw new Error(`Bunny answered ${status ?? 'nothing'} to a large PUT ${path}`);
  } finally {
    await socket.close();
  }
}

/**
 * Answers a visitor's GET or HEAD with a stored file. It asks storage and not the CDN, because the CDN's address is on
 * the same domain as this Worker, where Cloudflare applies the domain's own SSL mode and may redirect without end.
 */
export async function read(env: Env, path: string, request: Request, cf?: RequestInitCfProperties): Promise<Response> {
  const range = request.headers.get('range');
  const res = await fetch(`${env.BUNNY_ENDPOINT}/${path}`, {
    headers: { AccessKey: env.BUNNY_STORAGE_KEY, ...(range && { range }) },
    cf
  });
  if (request.method !== 'HEAD') return res;
  // Storage refuses HEAD.
  await res.body?.cancel();
  return new Response(null, res);
}

/** Bunny cannot rename or copy, so the bytes make a round trip through the Worker. */
export async function duplicate(env: Env, from: string, to: string, size: number, type: string): Promise<void> {
  if (size === 0) return store(env, to, null, 0, type);
  const res = await fetch(`${env.BUNNY_ENDPOINT}/${from}`, {
    headers: { AccessKey: env.BUNNY_STORAGE_KEY },
    cache: 'no-store'
  });
  if (!res.ok || !res.body) throw new Error(`Bunny answered ${res.status} to GET ${from}`);
  await storeLarge(env, to, res.body, size, type);
}

export const removeFolder = (env: Env, id: string) => removeStored(env, folder(id));

/** Removes a folder, given with its closing slash, and everything in it. */
export async function removeStored(env: Env, path: string): Promise<void> {
  const res = await fetch(`${env.BUNNY_ENDPOINT}/${path}`, {
    method: 'DELETE',
    headers: { AccessKey: env.BUNNY_STORAGE_KEY }
  });
  await res.body?.cancel();
  if (!res.ok && res.status !== 404) throw new Error(`Bunny answered ${res.status} to DELETE ${path}`);

  if (!env.BUNNY_API_KEY) return;
  const url = encodeURIComponent(`${env.CDN_URL}/${path}*`);
  const purge = await fetch(`https://api.bunny.net/purge?url=${url}`, {
    method: 'POST',
    headers: { AccessKey: env.BUNNY_API_KEY }
  });
  await purge.body?.cancel();
  if (!purge.ok) throw new Error(`Bunny answered ${purge.status} to a purge`);
}
