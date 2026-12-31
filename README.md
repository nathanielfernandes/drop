## drop

upload any file, get a link. a tiny private file host for one person, on cloudflare + [bunny](https://bunny.net).

![the library](./assets/library.webp)

- any file, up to 100 GB. big ones finish uploading even if you close the app
- installs on your phone, and drag, drop or paste on desktop
- passkeys only, there is no password to leak
- rename a file and its link follows, old links keep working
- put files in folders, then share any mix of files and folders with one public link
- drop a website's folder or zip and it gets published at its own address
- strips the gps location from photos before they leave your device
- turns mov videos into mp4s that play anywhere, right in your browser, as small as you like (desktop only)

**setup**

you need a domain on cloudflare with r2 enabled, and a bunny storage zone with a pull zone.

```zsh
bun install
bunx wrangler login
bunx wrangler d1 create drop
bunx wrangler r2 bucket create drop-staging
bunx wrangler r2 bucket lifecycle add drop-staging expire-stale --expire-days 7
```

for websites, also add a proxied `AAAA` record to your domain, name `*`, address `100::`.

put your domain, database id and bunny urls in `wrangler.jsonc`, and your bunny key in `.env` (see `.env.example`). then

```zsh
bun run secrets
bun run deploy
bun run invite   # one-time link to set up your first device
```

**running it locally**

```zsh
bun run dev
bun run invite --local
```

uploads still go to your real bunny storage.
