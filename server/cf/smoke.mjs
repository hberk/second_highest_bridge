// The live site after a deploy (REQUIREMENTS E10): `node smoke.mjs <url> [build]`.
//
// Checks what a player's first visit needs, read-only: the page with its
// security headers, every script and stylesheet it names, the double dummy
// solver's .wasm (served as application/wasm, or the browser refuses it), and
// the table server's /healthz, which calls one Durable Object. With `build`
// (the commit the deploy was made from, VITE_BUILD) the page's script must
// carry it, so a stale cache can't pass for the new version.
//
// It plays no board and sends no visit: the visit count and shared boards are
// players' own (S4, S5). Retries for about a minute, since a deploy takes a few
// seconds to reach every edge, then exits 1 with what failed. How to undo a bad
// deploy: MULTIPLAYER_PLAN.md, "When a deploy goes wrong".

const [base, build] = process.argv.slice(2);
if (!base) {
  console.error('usage: node smoke.mjs <site url> [build sha]');
  process.exit(2);
}
const site = base.replace(/\/$/, '');
const TRIES = 6;
const WAIT_MS = 10_000;

async function get(path) {
  const res = await fetch(`${site}${path}`, { headers: { 'cache-control': 'no-cache' }, redirect: 'follow' });
  return { res, body: res.ok ? await res.text() : '' };
}

/** One pass over everything; returns what failed (empty when all is well). */
async function check() {
  const failed = [];
  const { res, body: html } = await get('/');
  if (!res.ok) return [`/ answered ${res.status}`];
  if (!/<div id="app"|<body/.test(html)) failed.push('/ is not the app page');
  for (const header of ['content-security-policy', 'x-content-type-options']) {
    if (!res.headers.get(header)) failed.push(`/ has no ${header} header`);
  }
  // The page may open table sockets only to its own Worker: a beta site built
  // with the live address (or the other way round) can't reach its tables.
  // (Checked on the deployed sites only: `wrangler dev` serves localhost.)
  const csp = res.headers.get('content-security-policy') ?? '';
  if (site.startsWith('https://') && !csp.includes(`wss://${new URL(site).host}`)) failed.push(`/'s CSP does not allow wss://${new URL(site).host}`);
  // The build names its files relative to the page ("./assets/…").
  const assets = [...html.matchAll(/(?:src|href)="\.?(\/assets\/[^"]+)"/g)].map((m) => m[1]);
  if (!assets.some((a) => a.endsWith('.js'))) failed.push('/ names no script');
  // The page's scripts, then the workers they start (the solver is loaded
  // from those), each once.
  let scripts = '';
  const seen = new Set();
  for (let i = 0; i < assets.length; i++) {
    const path = assets[i];
    if (seen.has(path)) continue;
    seen.add(path);
    const { res: a, body } = await get(path);
    if (!a.ok) failed.push(`${path} answered ${a.status}`);
    if (!path.endsWith('.js')) continue;
    scripts += body;
    for (const m of body.matchAll(/\b(\w+-[\w-]{8})\.js\b/g)) assets.push(`/assets/${m[0]}`);
  }
  // Named relative to the script (new URL(`solver-….wasm`, import.meta.url)).
  const wasm = [...new Set(scripts.match(/solver-[\w-]+\.wasm/g) ?? [])].map((f) => `assets/${f}`);
  if (!wasm.length) failed.push('no script names the solver .wasm');
  for (const path of wasm) {
    const w = await fetch(`${site}/${path}`);
    const type = w.headers.get('content-type') ?? '';
    if (!w.ok) failed.push(`/${path} answered ${w.status}`);
    else if (!type.startsWith('application/wasm')) failed.push(`/${path} is served as ${type || 'nothing'}`);
    else if ((await w.arrayBuffer()).byteLength < 1000) failed.push(`/${path} is nearly empty`);
  }
  if (build && !scripts.includes(build)) failed.push(`the page's script is not build ${build}`);
  const health = await fetch(`${site}/healthz`);
  if (health.status !== 200) failed.push(`/healthz answered ${health.status} (503 = resting: the free allowance is spent)`);
  return failed;
}

for (let attempt = 1; ; attempt++) {
  let failed;
  try {
    failed = await check();
  } catch (e) {
    failed = [`could not reach ${site}: ${e?.cause?.code ?? e?.message ?? e}`];
  }
  if (!failed.length) {
    console.log(`${site} is up${build ? ` at ${build}` : ''}: the page, its assets, the solver and the table server answer.`);
    process.exit(0);
  }
  if (attempt >= TRIES) {
    console.error(`${site} failed its check after ${TRIES} tries:\n- ${failed.join('\n- ')}`);
    process.exit(1);
  }
  console.log(`try ${attempt}: ${failed.join('; ')}; again in ${WAIT_MS / 1000} s`);
  await new Promise((r) => setTimeout(r, WAIT_MS));
}
