// Bundles the server, the frontend's engine and table core included, into
// one dist/server.js with no npm dependencies left to install: it only
// needs Node 24. `node build.mjs bench` builds the robot benchmark instead,
// `node build.mjs card-play` the card play head to head; in those two the
// robots' switches can be set (switches.mjs).
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
import { settableSwitches } from './switches.mjs';

const target = ['bench', 'card-play'].includes(process.argv[2]) ? process.argv[2] : 'server';
const measuring = target !== 'server';
await build({
  entryPoints: [measuring ? `src/${target}.ts` : 'src/main.ts'],
  outfile: `dist/${target}.js`,
  plugins: measuring ? [settableSwitches] : [],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  sourcemap: true,
  legalComments: 'none',
  // This tsconfig for every file, frontend/ included: frontend/tsconfig.json
  // extends a package only frontend/node_modules has, so the bundle would
  // differ between here and CI, where only server/ is installed.
  tsconfig: 'tsconfig.json',
  // ws has optional native helpers it does without.
  external: ['bufferutil', 'utf-8-validate'],
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
});

// The server must never carry the deal libraries (frontend's allDeals.ts
// imports them through a Vite alias): the core imports only types from
// engine/challenge.ts.
if (!measuring) {
  const out = readFileSync('dist/server.js', 'utf8');
  if (out.includes('solved_deals') || out.includes('$root')) {
    console.error('dist/server.js pulls in the challenge deal library; the server must not import challenge.ts');
    process.exit(1);
  }
}
console.log(`built dist/${target}.js`);
