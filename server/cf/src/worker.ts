// The table server on Cloudflare (MULTIPLAYER_PLAN.md, M7): this Worker
// routes, and each table is a Durable Object (table-object.ts). The beta
// site is the Worker's static assets, served without running this code;
// only /tables, /healthz, /visit, /boards and /test come here (wrangler.jsonc, `run_worker_first`).
//
// It checks what the Node server checks (server.ts): the Origin, the table id,
// and how many tables one address creates in an hour. The Origin only stops
// other websites (a script can send any), so what spends the Free plan's
// daily allowance is limited too: requests per address a minute, counted by
// Cloudflare's rate limiter without a Durable Object call (PER_ADDRESS);
// /healthz answered from memory for a few seconds; and site-wide daily caps
// on tables created and boards stored (limiter.ts).
import { TABLE_ID_RE } from '../../../frontend/src/lib/table/protocol';
import { limitKey } from '../../src/limits';
import { gameOf, newTableId } from '../../src/tables';
import type { Env } from './env';
import { isResting, logUnrecognised } from './resting';
import { restingSocket } from './table-object';
import { enrol, tester } from './testers';
import { recordRefused, recordVisit, type VisitEvent } from './visits';
import { insertRows, rowsFor } from './boards';

export { TableObject } from './table-object';
export { Limiter } from './limiter';

const WS_PATH = /^\/tables\/([A-Za-z0-9_-]+)\/ws$/;
const DEV_PATH = /^\/dev\/tables\/([A-Za-z0-9_-]+)\/(stats|rest|expire)$/;

/** The Worker's own paths: the ones rate-limited per address. */
const OWN_PATH = /^\/(tables(\/|$)|healthz$|visit$|boards$|test$|dev\/)/;

/** How long a /healthz answer is reused, per Worker instance: a burst of
 *  checks costs one Durable Object call, not one each. */
const HEALTH_CACHE_MS = 5_000;
let health: { at: number; ok: boolean } | null = null;

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
});

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    try {
      return await route(req, env, ctx);
    } catch (e) {
      // A call into a Durable Object past the day's allowance throws.
      const path = new URL(req.url).pathname;
      if (isResting(e)) {
        if (WS_PATH.test(path) && req.headers.get('upgrade')?.toLowerCase() === 'websocket') return restingSocket();
        return json(503, { error: 'resting' });
      }
      logUnrecognised(`${req.method} ${path}`, e);
      return json(500, { error: 'server' });
    }
  },
} satisfies ExportedHandler<Env>;

async function route(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    // The owner's test devices (testers.ts) are counted nowhere.
    const { test, setCookie } = await tester(req, env.TEST_CODE);
    const count = (event: VisitEvent, opts: { referrer?: string; game?: string; returning?: boolean; n?: number } = {}) => {
      if (!test) ctx.waitUntil(recordVisit(env.VISITS, event, req, opts));
    };
    const path = new URL(req.url).pathname;
    const origins = env.ALLOWED_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean);
    // Firefox sends Origin "null" on the site's own POSTs (sendBeacon, fetch), as the
    // spec says for a page whose Referrer-Policy is no-referrer (_headers), so a
    // same-origin Sec-Fetch-Site counts as the site too.
    const origin = req.headers.get('origin') ?? '';
    const originOk = origins.includes(origin)
      || (origin === 'null' && req.headers.get('sec-fetch-site') === 'same-origin');
    const ip = limitKey(req.headers.get('cf-connecting-ip') ?? '');
    const table = (id: string) => env.TABLES.get(env.TABLES.idFromName(id));

    if (env.PER_ADDRESS && OWN_PATH.test(path) && !(await env.PER_ADDRESS.limit({ key: ip })).success) {
      return json(429, { error: 'later' });
    }

    if (path === '/healthz' && req.method === 'GET') {
      if (health && Date.now() - health.at < HEALTH_CACHE_MS) {
        return health.ok ? json(200, { ok: true }) : json(503, { error: 'resting' });
      }
      // One call into a Durable Object: past the day's allowance it fails,
      // and the app, asking here after failed connects, shows "resting".
      // Any failure counts, so an error whose wording isResting doesn't know
      // still reads as resting here; it is logged for resting.ts.
      try {
        await env.LIMITER.get(env.LIMITER.idFromName('limiter')).ping();
      } catch (e) {
        if (!isResting(e)) logUnrecognised('healthz', e);
        health = { at: Date.now(), ok: false };
        return json(503, { error: 'resting' });
      }
      health = { at: Date.now(), ok: true };
      return json(200, { ok: true });
    }

    if (path === '/tables' && req.method === 'POST') {
      if (!originOk) return json(403, { error: 'origin' });
      const limiter = env.LIMITER.get(env.LIMITER.idFromName('limiter'));
      if (!await limiter.allow(ip, Number(env.CREATES_PER_HOUR ?? 10))) {
        return json(429, { error: 'Too many new tables; try again later.' });
      }
      if (!await limiter.allowToday('tables', Number(env.TABLES_PER_DAY ?? 50))) {
        return json(429, { error: 'The site has opened all the tables it can today; try again tomorrow.' });
      }
      const ruleset = gameOf(new URL(req.url).searchParams.get('game'));
      if (!ruleset) return json(400, { error: 'No such game.' });
      const id = newTableId();
      if (!await table(id).create(id, ruleset)) return json(500, { error: 'server' });
      count('create', { game: ruleset });
      return json(201, { id });
    }

    if (path === '/visit' && req.method === 'POST') {
      // The beta page's beacon on load (App.svelte): a page view by a browser
      // that ran the app, so link previews and crawlers aren't counted, and
      // the page itself stays a static asset (it loads even when the day's
      // Worker requests are spent, to say "resting").
      // Its body is document.referrer, read now: not after the response.
      const referrer = (await req.text()).slice(0, 500);
      // ?back=1: this browser opened the site on an earlier day (App.svelte).
      if (originOk) count('view', { referrer, returning: new URL(req.url).searchParams.get('back') === '1' });
      const headers = new Headers({ 'cache-control': 'no-store' });
      if (setCookie) headers.append('set-cookie', setCookie);
      return new Response(null, { status: 204, headers });
    }

    if (path === '/test' && req.method === 'POST') {
      const given = (await req.text()).slice(0, 200);
      const made = originOk ? await enrol(given, env.TEST_CODE) : null;
      if (!made) return json(403, { error: 'no' });
      return new Response(null, { status: 204, headers: { 'set-cookie': made, 'cache-control': 'no-store' } });
    }

    if (path === '/boards' && req.method === 'POST') {
      // A finished board or a few, from the app once each board is over
      // (frontend/src/lib/share.ts), anonymous: boards.ts stores what the
      // board itself says, never who sent it. A beacon reads no answer.
      const text = (await req.text()).slice(0, 64_000);
      if (!originOk || !env.BOARDS || test) return new Response(null, { status: 204 });
      // Checked before any limit, so the limits count boards, not requests,
      // and a request with nothing to store costs no Durable Object call.
      const { rows, refused: refusals } = rowsFor(text);
      const refused = refusals.map((r) => r.reason);
      // Nobody reads a beacon's answer: a release whose boards are refused
      // shows here and in the visit counts.
      recordRefused(env.VISITS, refusals);
      if (!rows.length) return json(200, { stored: 0, refused });
      const limiter = env.LIMITER.get(env.LIMITER.idFromName('limiter'));
      if (!await limiter.allow(`boards:${ip}`, Number(env.BOARDS_PER_HOUR ?? 120), rows.length)) return json(429, { error: 'later' });
      if (!await limiter.allowToday('boards', Number(env.BOARDS_PER_DAY ?? 20_000), rows.length)) return json(429, { error: 'later' });
      try {
        await insertRows(env.BOARDS, rows);
        count('board', { n: rows.length });
        return json(200, { stored: rows.length, refused });
      } catch (e) {
        console.error('boards not stored:', e);
        return json(500, { error: 'server' });
      }
    }

    if (path === '/dev/boards' && req.method === 'GET' && env.BRIDGE_DEV === '1' && env.BOARDS) {
      return json(200, (await env.BOARDS.prepare('SELECT * FROM boards ORDER BY id').all()).results);
    }
    if (path === '/dev/suit' && req.method === 'GET' && env.BRIDGE_DEV === '1' && env.BOARDS) {
      return json(200, (await env.BOARDS.prepare('SELECT * FROM suit_plays ORDER BY id').all()).results);
    }

    const ws = WS_PATH.exec(path);
    if (ws && req.method === 'GET') {
      if (!TABLE_ID_RE.test(ws[1])) return json(404, { error: 'not found' });
      if (!originOk) return json(403, { error: 'origin' });
      if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket') return json(426, { error: 'websocket only' });
      const headers = new Headers(req.headers);
      headers.set('x-table-id', ws[1]);
      headers.set('x-ip', ip);
      count('join');
      return table(ws[1]).fetch('https://table/ws', { headers });
    }

    const dev = DEV_PATH.exec(path);
    if (dev && env.BRIDGE_DEV === '1') {
      if (dev[2] === 'stats') return json(200, await table(dev[1]).stats());
      if (dev[2] === 'expire') await table(dev[1]).expireNow();
      else await table(dev[1]).simulateLimit();
      return json(200, { ok: true });
    }

    if (path.startsWith('/tables') || path === '/healthz' || path === '/visit' || path === '/boards' || path === '/test') return json(404, { error: 'not found' });
    return env.ASSETS.fetch(req);
}
