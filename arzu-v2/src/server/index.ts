import { app } from './app';
import type { Env } from './core';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    // Over plain http a password would travel unencrypted: every visitor goes to https
    // (local development aside). The Worker runs first for all paths for this reason.
    if (url.protocol === 'http:' && !LOCAL_HOSTS.has(url.hostname)) {
      url.protocol = 'https:';
      return Response.redirect(url.toString(), 308);
    }
    if (url.pathname.startsWith('/api/') || url.pathname === '/api') return app.fetch(request, env, ctx);
    if (env.ASSETS) {
      const response = await env.ASSETS.fetch(request);
      // A build file that no longer exists (an old tab after an update) must be a 404, not the page:
      // otherwise the browser gets HTML where it expects a script and caches it.
      if (url.pathname.startsWith('/assets/') && response.headers.get('content-type')?.includes('text/html')) {
        return new Response('Not found', { status: 404 });
      }
      return response;
    }
    return new Response('Not found', { status: 404 });
  },
} satisfies ExportedHandler<Env>;
