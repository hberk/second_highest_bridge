// The Cloudflare table server end to end, in workerd on a random local port:
// the Worker, a Durable Object per table on its own SQLite, robots on the
// object's alarm. The same flows as the Node server's tests (../../test):
// create, join, sit and play a whole board with three robots; reconnect;
// resume after a restart; the Origin and the limits. And what a board costs
// against the Free plan's daily limits.
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { unstable_dev, type Unstable_DevWorker } from 'wrangler';
import { AuctionState, legalPlays } from '../../../frontend/src/lib/engine/auction';
import type { Seat } from '../../../frontend/src/lib/engine/card';
import type { ClientMessage, ServerMessage, TableView } from '../../../frontend/src/lib/table/protocol';

const ORIGIN = 'https://bridge.example';
const here = new URL('..', import.meta.url).pathname;
const dirs: string[] = [];
const workers: Unstable_DevWorker[] = [];

afterEach(async () => {
  while (workers.length) await workers.pop()!.stop();
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'bridge-cf-'));
  dirs.push(d);
  return d;
}

/** A small site in place of the built site, with the real _headers. */
function assets(): string {
  const d = tempDir();
  writeFileSync(join(d, 'index.html'), '<!doctype html><title>beta</title>');
  copyFileSync(join(here, '_headers'), join(d, '_headers'));
  return d;
}

async function serve(vars: Record<string, string> = {}, persistTo?: string) {
  const w = await unstable_dev(join(here, 'src/worker.ts'), {
    config: join(here, 'wrangler.jsonc'),
    assets: assets(),
    vars: { ALLOWED_ORIGINS: ORIGIN, ROBOT_DELAY_MS: '50', BRIDGE_DEV: '1', ...vars },
    ip: '127.0.0.1',
    port: 0,
    inspect: false,
    logLevel: 'error',
    persist: !!persistTo,
    persistTo,
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  workers.push(w);
  return { w, url: `http://127.0.0.1:${w.port}`, port: w.port };
}

async function createTable(url: string, headers: Record<string, string> = { origin: ORIGIN }, game?: string) {
  const res = await fetch(`${url}/tables${game === undefined ? '' : `?game=${game}`}`, { method: 'POST', headers });
  return { status: res.status, body: await res.json() as { id?: string; error?: string } };
}

class Client {
  messages: ServerMessage[] = [];
  view: TableView | null = null;
  token?: string;
  closed: { code: number } | null = null;
  private waiters: (() => void)[] = [];

  private constructor(readonly ws: WebSocket) {
    ws.on('message', (data) => {
      const m = JSON.parse(data.toString()) as ServerMessage;
      this.messages.push(m);
      if (m.type === 'view') this.view = m.view;
      if (m.type === 'welcome' && m.token) this.token = m.token;
      this.wake();
    });
    ws.on('close', (code) => { this.closed = { code }; this.wake(); });
  }

  private wake() {
    for (const w of this.waiters.splice(0)) w();
  }

  static open(port: number, id: string, origin = ORIGIN): Promise<Client> {
    return new Promise((done, fail) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/tables/${id}/ws`, { headers: { origin } });
      const c = new Client(ws);
      ws.once('open', () => done(c));
      ws.once('unexpected-response', (_req, res) => fail(new Error(`HTTP ${res.statusCode}`)));
      ws.once('error', fail);
    });
  }

  send(m: ClientMessage | Record<string, unknown>) {
    this.ws.send(JSON.stringify(m));
  }

  async until(pred: () => boolean, what: string, ms = 30000): Promise<void> {
    const end = Date.now() + ms;
    while (!pred()) {
      if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
      await new Promise<void>((r) => {
        this.waiters.push(r);
        setTimeout(r, 200);
      });
    }
  }

  async join(name: string, seat: Seat) {
    this.send({ type: 'hello', v: 1 });
    this.send({ type: 'join', name });
    await this.until(() => !!this.token, 'a token');
    this.send({ type: 'sit', seat });
    await this.until(() => this.view?.you.seat === seat, 'a seat');
  }

  lastError() {
    return [...this.messages].reverse().find((m) => m.type === 'error') as Extract<ServerMessage, { type: 'error' }> | undefined;
  }

  close() {
    this.ws.close();
  }
}

let n = 0;
async function playOut(c: Client) {
  for (let guard = 0; guard < 200; guard++) {
    await c.until(() => {
      const b = c.view?.board;
      return !!b && (b.phase === 'done' || b.actor === c.view!.you.seat);
    }, 'my turn or the end');
    const b = c.view!.board!;
    if (b.phase === 'done') return b;
    const at = b.at;
    if (b.phase === 'bidding') {
      // Pass, or under Belt, when the last seat may not pass, belt it.
      const auction = new AuctionState(b.dealer, b.vulnerability, b.ruleset);
      for (const [p, call] of b.calls) auction.applyCall(p, call);
      c.send({ type: 'call', id: `c${n++}`, at, call: auction.legalCalls().includes('Pass') ? 'Pass' : 'X' });
    }
    else {
      const seat = b.toAct!;
      const led = b.trick.length ? b.trick[0][1].suit : null;
      c.send({ type: 'card', id: `c${n++}`, at, seat, card: legalPlays(b.hands[seat], led)[0] });
    }
    await c.until(() => (c.view?.board?.at ?? 0) > at || c.view?.board?.phase === 'done', 'my action to land');
  }
  throw new Error('board did not finish');
}

async function stats(url: string, id: string) {
  return await (await fetch(`${url}/dev/tables/${id}/stats`)).json() as
    { rowsWritten: number; alarmsSet: number; databaseBytes: number };
}

describe('the Cloudflare table server', () => {
  it('creates, joins, sits and plays whole boards with three robots on alarms', async () => {
    const s = await serve();
    const { status, body } = await createTable(s.url);
    expect(status).toBe(201);
    expect(body.id).toMatch(/^[A-Za-z0-9_-]{22}$/);
    const c = await Client.open(s.port, body.id!);
    await c.join('Alex', 'South');
    expect(c.view!.you.isHost).toBe(true);

    const before = await stats(s.url, body.id!);
    const boards = 3;
    const costs: { rows: number; alarms: number }[] = [];
    let last = before;
    for (let i = 0; i < boards; i++) {
      c.send({ type: 'deal' });
      await c.until(() => c.view?.board?.num === i + 1, `board ${i + 1}`);
      const board = await playOut(c);
      expect(board.phase).toBe('done');
      expect(board.record?.table_id).toBe(body.id);
      if (!board.passedOut) expect(board.tricksTaken['N/S'] + board.tricksTaken['E/W']).toBe(13);
      expect(Object.values(board.record!.initial_hands).every((h) => h.length === 13)).toBe(true);
      const now = await stats(s.url, body.id!);
      costs.push({ rows: now.rowsWritten - last.rowsWritten, alarms: now.alarmsSet - last.alarmsSet });
      last = now;
    }
    // What a board costs against the Free plan's daily limits: rows written
    // (100,000 a day) and requests, which alarms count toward (100,000 a day).
    console.log(`per board: ${JSON.stringify(costs)}; database ${last.databaseBytes} bytes`);
    for (const k of costs) {
      expect(k.rows).toBeLessThan(250);
      expect(k.alarms).toBeLessThan(120);
    }
  });

  it('opens a Belt table when asked: Belt boards, forced doubles, the Belt robots; no game is second highest', async () => {
    const s = await serve();
    expect((await createTable(s.url, { origin: ORIGIN }, 'poker')).status).toBe(400);
    const plain = await createTable(s.url);
    const p = await Client.open(s.port, plain.body.id!);
    await p.join('Sam', 'South');
    expect(p.view!.ruleset).toBeUndefined();
    p.close();

    const { status, body } = await createTable(s.url, { origin: ORIGIN }, 'belt');
    expect(status).toBe(201);
    const c = await Client.open(s.port, body.id!);
    await c.join('Alex', 'South');
    expect(c.view!.ruleset).toBe('belt');
    for (let i = 0; i < 2; i++) {
      c.send({ type: 'deal' });
      await c.until(() => c.view?.board?.num === i + 1, `board ${i + 1}`);
      const board = await playOut(c);
      expect(board.ruleset).toBe('belt');
      expect(board.record?.ruleset).toBe('belt');
      if (board.contract) expect(board.contract.doubled).not.toBe('None');
      else expect(board.passedOut).toBe(true);
    }
  });

  it('a table opened as Second highest, belted plays it: forced doubles, second-highest tricks', async () => {
    const s = await serve();
    const { status, body } = await createTable(s.url, { origin: ORIGIN }, 'second_highest_belt');
    expect(status).toBe(201);
    const c = await Client.open(s.port, body.id!);
    await c.join('Alex', 'South');
    expect(c.view!.ruleset).toBe('second_highest_belt');
    c.send({ type: 'deal' });
    await c.until(() => c.view?.board?.num === 1, 'board 1');
    const board = await playOut(c);
    expect(board.ruleset).toBe('second_highest_belt');
    expect(board.record?.ruleset).toBe('second_highest_belt');
    if (board.contract) expect(board.contract.doubled).not.toBe('None');
    else expect(board.passedOut).toBe(true);
  });

  it('reconnecting with the token gets the same seat and hand back', async () => {
    const s = await serve();
    const { body } = await createTable(s.url);
    const a = await Client.open(s.port, body.id!);
    await a.join('Alex', 'East');
    a.send({ type: 'deal' });
    await a.until(() => !!a.view?.board, 'a board');
    const hand = a.view!.board!.hands.East;
    expect(hand.length).toBe(13);
    a.close();

    const b = await Client.open(s.port, body.id!);
    b.send({ type: 'hello', v: 1, token: a.token });
    await b.until(() => b.view?.you.seat === 'East', 'my seat back');
    expect(b.view!.board!.hands.East.length).toBeGreaterThan(0);
    const c = await Client.open(s.port, body.id!);
    c.send({ type: 'hello', v: 1, token: 'A'.repeat(22) });
    await c.until(() => !!c.lastError(), 'an error');
    expect(c.lastError()!.code).toBe('bad_token');
    await c.until(() => !!c.view, 'a view');
    expect(c.view!.you.seat).toBeNull();
    expect(JSON.stringify(c.view)).not.toContain(JSON.stringify(hand[0]));
  });

  it('resumes a board after a restart, robots and all', async () => {
    const dir = tempDir();
    const first = await serve({}, dir);
    const { body } = await createTable(first.url);
    const a = await Client.open(first.port, body.id!);
    await a.join('Alex', 'South');
    a.send({ type: 'deal' });
    await a.until(() => a.view?.board?.actor === 'South' || a.view?.board?.phase === 'done', 'my turn');
    const at = a.view!.board!.at;
    const token = a.token;
    await first.w.stop();
    workers.splice(workers.indexOf(first.w), 1);

    const second = await serve({}, dir);
    const b = await Client.open(second.port, body.id!);
    b.send({ type: 'hello', v: 1, token });
    await b.until(() => b.view?.you.seat === 'South', 'my seat after the restart');
    expect(b.view!.board!.at).toBe(at);
    const board = await playOut(b);
    expect(board.phase).toBe('done');
  });

  it('rests when the day\'s allowance runs out mid-board, and says so to a new socket', async () => {
    const s = await serve({ ROBOT_DELAY_MS: '300' });
    const { body } = await createTable(s.url);
    const c = await Client.open(s.port, body.id!);
    await c.join('Alex', 'South');
    c.send({ type: 'deal' });
    await c.until(() => !!c.view?.board, 'a board');
    // From now on every write throws as a spent allowance does: the next
    // robot move (or our next action) can't be saved.
    expect((await fetch(`${s.url}/dev/tables/${body.id}/rest`)).status).toBe(200);
    c.send({ type: 'ping' });
    await c.until(() => !!c.closed, 'the socket to close', 10000);
    expect(c.closed!.code).toBe(4003);
    expect(c.lastError()?.code).toBe('resting');
    // A socket opened while resting is told so, then closed.
    const d = await Client.open(s.port, body.id!);
    await d.until(() => !!d.closed, 'the socket to close');
    expect(d.closed!.code).toBe(4003);
    expect(d.lastError()?.code).toBe('resting');
  });

  it('closes the sockets of a table nobody has touched, and the seat comes back', async () => {
    const s = await serve({ IDLE_CLOSE_MS: '1500' });
    const { body } = await createTable(s.url);
    const a = await Client.open(s.port, body.id!);
    await a.join('Alex', 'South');
    // Pings don't count as doing something.
    const pinger = setInterval(() => a.send({ type: 'ping' }), 300);
    await a.until(() => !!a.closed, 'the idle close', 10000);
    clearInterval(pinger);
    expect(a.closed!.code).toBe(4005);
    const b = await Client.open(s.port, body.id!);
    b.send({ type: 'hello', v: 1, token: a.token });
    await b.until(() => b.view?.you.seat === 'South', 'my seat back');
  });

  it('creates nothing for a made-up table id, and deletes a table once it expires', async () => {
    const s = await serve();
    const made = 'C'.repeat(22);
    await expect(Client.open(s.port, made)).rejects.toThrow('HTTP 404');
    expect((await stats(s.url, made)).databaseBytes, 'no schema written for a made-up id')
      .toBe((await stats(s.url, 'D'.repeat(22))).databaseBytes);
    const { body } = await createTable(s.url);
    const empty = (await stats(s.url, made)).databaseBytes;
    expect((await stats(s.url, body.id!)).databaseBytes).toBeGreaterThan(empty);
    expect((await fetch(`${s.url}/dev/tables/${body.id}/expire`)).status).toBe(200);
    await expect(Client.open(s.port, body.id!)).rejects.toThrow('HTTP 404');
    expect((await stats(s.url, body.id!)).databaseBytes).toBeLessThanOrEqual(empty);
  });

  it('answers /healthz through a Durable Object', async () => {
    const s = await serve();
    const res = await fetch(`${s.url}/healthz`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it('refuses another Origin, an unknown table, and a malformed id', async () => {
    const s = await serve();
    expect((await createTable(s.url, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await createTable(s.url, {})).status).toBe(403);
    expect((await createTable(s.url, { origin: 'null', 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    // Firefox: Origin "null" on the site's own POST (no-referrer policy), same-origin.
    expect((await createTable(s.url, { origin: 'null', 'sec-fetch-site': 'same-origin' })).status).toBe(201);
    const { body } = await createTable(s.url);
    await expect(Client.open(s.port, body.id!, 'https://evil.example')).rejects.toThrow('HTTP 403');
    await expect(Client.open(s.port, 'B'.repeat(22))).rejects.toThrow('HTTP 404');
    await expect(Client.open(s.port, 'short')).rejects.toThrow('HTTP 404');
    expect((await fetch(`${s.url}/tables/${body.id}/ws`, { headers: { origin: ORIGIN } })).status).toBe(426);
  });

  it('limits the tables one address creates in an hour', async () => {
    const s = await serve({ CREATES_PER_HOUR: '3' });
    const got = [];
    for (let i = 0; i < 4; i++) got.push((await createTable(s.url)).status);
    expect(got).toEqual([201, 201, 201, 429]);
  });

  it('opens at most TABLES_PER_DAY tables a day, from everyone, kept across a restart', async () => {
    const dir = tempDir();
    let s = await serve({ TABLES_PER_DAY: '2' }, dir);
    expect((await createTable(s.url)).status).toBe(201);
    expect((await createTable(s.url)).status).toBe(201);
    await s.w.stop();
    workers.splice(workers.indexOf(s.w), 1);
    s = await serve({ TABLES_PER_DAY: '2' }, dir);
    const third = await createTable(s.url);
    expect(third.status).toBe(429);
    expect(third.body.error).toMatch(/today/);
  });

  it('limits one address to 60 requests a minute on its own paths, not the site', async () => {
    const s = await serve();
    const got: number[] = [];
    for (let i = 0; i < 61; i++) got.push((await fetch(`${s.url}/healthz`)).status);
    expect(got.slice(0, 60).every((n) => n === 200)).toBe(true);
    const over = await fetch(`${s.url}/healthz`);
    expect(over.status).toBe(429);
    // This server's JSON, which the app doesn't read as the day's allowance spent.
    expect(over.headers.get('content-type')).toContain('application/json');
    expect((await fetch(`${s.url}/`)).status).toBe(200);
  });

  it('serves the site with its security headers, and /healthz', async () => {
    const s = await serve();
    const res = await fetch(`${s.url}/`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('<title>beta</title>');
    expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(res.headers.get('content-security-policy')).toContain('wss://bridge.second-highest.workers.dev');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect((await fetch(`${s.url}/healthz`)).status).toBe(200);
    expect((await fetch(`${s.url}/tables`)).status).toBe(404);
  });

  it('takes the page\'s visit beacon, from the site or not, and never fails it', async () => {
    const s = await serve();
    const ours = await fetch(`${s.url}/visit`, { method: 'POST', headers: { origin: ORIGIN }, body: 'https://example.com/' });
    expect(ours.status).toBe(204);
    const other = await fetch(`${s.url}/visit`, { method: 'POST', headers: { origin: 'https://evil.example' } });
    expect(other.status).toBe(204);
    expect((await fetch(`${s.url}/visit`)).status).toBe(404);
  });

  it('keeps the measurements endpoint off outside development', async () => {
    const s = await serve({ BRIDGE_DEV: '0' });
    const { body } = await createTable(s.url);
    expect((await fetch(`${s.url}/dev/tables/${body.id}/stats`)).status).not.toBe(200);
  });
});
