import { app } from './app';
import type { Env } from './core';

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/') || url.pathname === '/api') return app.fetch(request, env, ctx);
    // Static files are normally served before the Worker runs; this is the fallback.
    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response('Not found', { status: 404 });
  },
} satisfies ExportedHandler<Env>;
