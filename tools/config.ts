/** The parts of wrangler.jsonc, the one place this site is configured, that the scripts need. */
export async function config(): Promise<{ siteUrl: string; cdnUrl: string }> {
  const file = Bun.JSONC.parse(await Bun.file(`${import.meta.dir}/../wrangler.jsonc`).text()) as {
    routes: { pattern: string }[];
    vars: { CDN_URL: string };
  };
  return { siteUrl: `https://${file.routes[0]!.pattern}`, cdnUrl: file.vars.CDN_URL };
}
