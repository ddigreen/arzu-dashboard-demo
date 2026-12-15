import { readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import react from '@vitejs/plugin-react';
import { type Plugin, defineConfig } from 'vite';

const OUT_DIR = 'dist/client';
const KEEP_OLD_DAYS = 3;

/**
 * Files of earlier builds stay on the site for a few days. Right after a deploy Cloudflare may still
 * hand out the previous page for some seconds, and open tabs know the previous file names: with the
 * old files still there, both keep working instead of showing an empty page. Older files are removed.
 */
function keepRecentBuilds(): Plugin {
  return {
    name: 'arzu-keep-recent-builds',
    apply: 'build',
    closeBundle() {
      const dir = join(OUT_DIR, 'assets');
      const limit = Date.now() - KEEP_OLD_DAYS * 86_400_000;
      for (const name of readdirSync(dir)) {
        const file = join(dir, name);
        if (statSync(file).mtimeMs < limit) rmSync(file);
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), keepRecentBuilds()],
  build: { outDir: OUT_DIR, emptyOutDir: false, sourcemap: false },
  server: { proxy: { '/api': 'http://127.0.0.1:8787' } },
});
