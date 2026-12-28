import { defineConfig, loadEnv, type Plugin } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { encodeDeals } from './src/lib/dealCodec.ts';

// The solved deal library is shared with the Python app, so it is imported
// from the repository root rather than copied. (The stylesheet used to be
// too; table.css is now a ported copy.)
const root = fileURLToPath(new URL('..', import.meta.url));

/** The page may open a socket to the table server (the Worker at
 *  bridge.second-highest.workers.dev), and only to it. */
function tablePage(socketOrigin: string): Plugin {
  return {
    name: 'table-page',
    transformIndexHtml(html) {
      const out = html.replace("connect-src 'self';", `connect-src 'self' ${socketOrigin};`);
      if (!out.includes(socketOrigin)) {
        throw new Error('table-page: index.html no longer matches what the build rewrites');
      }
      return out;
    },
  };
}

/** The solved deal libraries, packed (src/lib/dealCodec.ts, REQUIREMENTS E2):
 *  the same objects once the script runs, at a fifth of the bytes. Every
 *  `data/*_deals.json` import, in the build, the dev server and the tests. */
const DEAL_FILE = /[\\/]data[\\/][a-z_]*_deals\.json$/;
const PACKED = '\0packed-deals:';
function compactDeals(): Plugin {
  const decoder = fileURLToPath(new URL('./src/lib/dealCodec.ts', import.meta.url));
  return {
    name: 'compact-deals',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (!source.endsWith('_deals.json')) return null;
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      // Not ending in .json, so Vite's own JSON plugin leaves it alone.
      return resolved && DEAL_FILE.test(resolved.id) ? `${PACKED}${resolved.id}.js` : null;
    },
    load(id) {
      if (!id.startsWith(PACKED)) return null;
      const file = id.slice(PACKED.length, -'.js'.length);
      this.addWatchFile(file);
      const { deals, ...rest } = JSON.parse(readFileSync(file, 'utf8'));
      const packed = encodeDeals(deals);
      return `import { decodeDeals } from ${JSON.stringify(decoder)};\n`
        + `export default { ...${JSON.stringify(rest)}, deals: decodeDeals(${JSON.stringify(packed)}) };\n`;
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  return {
    // Relative asset paths: the same build works at any address or sub-path.
    base: './',
    plugins: [compactDeals(), svelte(), tablePage(env.VITE_TABLE_SOCKET_ORIGIN || 'wss://bridge.second-highest.workers.dev')],
    // The double dummy solver: a plain asset (fetched by the worker, inlined
    // for dd.test.ts), never Vite's own WebAssembly import.
    assetsInclude: ['**/*.wasm'],
    resolve: { alias: { $root: root } },
    build: {
      outDir: 'dist',
      // Everything the first page runs in one script beside the entry, not
      // a score of small ones, each a round trip on a slow phone connection;
      // the screens and deal libraries it doesn't need are their own chunks
      // (lazyViews, dealLibraries; REQUIREMENTS E2, U13).
      rolldownOptions: { output: { codeSplitting: { groups: [{ name: 'app', tags: ['$initial'] }] } } },
    },
    server: {
      fs: { allow: [root] },
      // `npm run dev`: the tables go to a table server on this machine
      // (`npm run dev` in server/).
      proxy: { '/tables': { target: 'http://localhost:8787', ws: true } },
    },
    test: { include: ['src/**/*.test.ts'], testTimeout: 60000, setupFiles: ['src/test-setup.ts'] },
  };
});
