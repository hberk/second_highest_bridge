// `npm run site` / `npm run site:beta`: the site for one of the two Workers
// (wrangler.jsonc), built into frontend/dist with that Worker's socket address
// in its Content-Security-Policy, the visit count and shared boards on, and
// _headers copied in. _headers names the live address; the beta's copy has it
// swapped for the beta's (MULTIPLAYER_PLAN.md, "The beta copy").
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const LIVE = 'bridge.second-highest.workers.dev';
const SITES = { live: LIVE, beta: 'bridge-beta.second-highest.workers.dev' };
const which = process.argv[2] ?? 'live';
const host = SITES[which];
if (!host) throw new Error(`site.mjs: unknown site "${which}" (live or beta)`);

const frontend = fileURLToPath(new URL('../../frontend/', import.meta.url));
execSync('npm run build', {
  cwd: frontend, stdio: 'inherit',
  env: { ...process.env, VITE_TABLE_SOCKET_ORIGIN: `wss://${host}`, VITE_VISITS: '1', VITE_SHARE: '1' },
});
const headers = readFileSync(new URL('./_headers', import.meta.url), 'utf8');
if (!headers.includes(`wss://${LIVE}`)) throw new Error('site.mjs: _headers no longer names the live socket address');
writeFileSync(new URL('../../frontend/dist/_headers', import.meta.url), headers.replaceAll(LIVE, host));
console.log(`site.mjs: built the ${which} site for https://${host}`);
