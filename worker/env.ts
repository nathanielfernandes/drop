import type { Context } from 'hono';

declare global {
  interface Env {
    BUNNY_API_KEY?: string;
  }
}

export type App = { Bindings: Env; Variables: { credentialId: string } };
export type Ctx = Context<App>;
