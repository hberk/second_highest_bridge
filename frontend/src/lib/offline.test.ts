// MP10 (docs/MULTIPLAYER_PLAN.md): solo play, Challenge, Bidding training and
// Suit play send nothing during play. The live site sends two things, neither while a
// board is being played: the anonymous visit beacon at page load, and, once a
// board is over and only with Share results on, that board's anonymous record
// (share.ts, docs/SHARED_BOARDS.md). Three checks, because no one alone is proof:
//
// 1. Behaviour: every way out of the page (fetch, WebSocket, XMLHttpRequest,
//    EventSource, sendBeacon, Worker) is replaced by a trap, and free boards,
//    challenge boards and training boards are played start to finish with
//    every view rendered at every step. One touch of a trap fails the test.
//    With the app's sharing hook attached, it fires once per board, only
//    after the board is over, and the record holds no name or typed text.
// 2. Source: every place in src/ that can reach the network is listed below
//    with what opens it. None on a solo path talks to a server; the only
//    one a solo screen reaches is the solver loading its own .wasm file from
//    the site. A new one fails here until someone decides it belongs, and
//    says why.
// 3. Wiring: App.svelte shares only on the live site and with the setting on.
//
// The render is server-side, so a $effect (where the solver starts) doesn't
// run in (1); (2) is what covers it.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import { Game } from './game.svelte';
import { Trainer } from './trainer.svelte';
import { prng } from './meanings';
import { legalPlays } from './engine/auction';
import { playedShare, suitShare, trainingShare, type SharedBoard } from './shareRecord';
import { SuitTrainer } from './suitTrainer.svelte';
import { shareBoard } from './share';
import type { ChallengeLogEntry, HistoryRecord } from './saves';
import TableView from './views/TableView.svelte';
import DesktopTableView from './views/DesktopTableView.svelte';
import HistoryView from './views/HistoryView.svelte';
import ChallengeView from './views/ChallengeView.svelte';
import HomeView from './views/HomeView.svelte';
import HowToPlayView from './views/HowToPlayView.svelte';
import TrainerView from './views/TrainerView.svelte';
import indexHtml from '../../index.html?raw';
import pkg from '../../package.json';
import { boardsLimit } from '../test-limits';

const NETWORK = ['fetch', 'WebSocket', 'XMLHttpRequest', 'EventSource', 'Worker', 'SharedWorker'] as const;
const calls: string[] = [];
const saved = new Map<string, PropertyDescriptor | undefined>();
let beacon: PropertyDescriptor | undefined;

function trap(name: string): unknown {
  const fail = (...args: unknown[]): never => {
    calls.push(`${name}(${args.map((a) => String(a)).join(', ')})`);
    throw new Error(`solo play reached the network: ${name}`);
  };
  // `new WebSocket(...)` and `fetch(...)` both land here.
  return new Proxy(function () {}, { apply: (_t, _this, args) => fail(...args), construct: (_t, args) => fail(...args) });
}

beforeAll(() => {
  const g = globalThis as Record<string, unknown>;
  for (const name of NETWORK) {
    saved.set(name, Object.getOwnPropertyDescriptor(g, name));
    Object.defineProperty(g, name, { value: trap(name), configurable: true, writable: true });
  }
  const nav = (g.navigator ?? {}) as Record<string, unknown>;
  beacon = Object.getOwnPropertyDescriptor(nav, 'sendBeacon');
  if (g.navigator) Object.defineProperty(nav, 'sendBeacon', { value: trap('sendBeacon'), configurable: true });
});

afterAll(() => {
  const g = globalThis as Record<string, unknown>;
  for (const [name, d] of saved) {
    if (d) Object.defineProperty(g, name, d);
    else delete g[name];
  }
  if (g.navigator) {
    const nav = g.navigator as Record<string, unknown>;
    if (beacon) Object.defineProperty(nav, 'sendBeacon', beacon);
    else delete nav.sendBeacon;
  }
});

const noop = (): void => {};

function renderSolo(game: Game): void {
  render(TableView, { props: { game } });
  render(DesktopTableView, { props: { game } });
  render(HistoryView, { props: { records: game.history } });
  render(ChallengeView, { props: { game, ondealt: noop } });
  // Play with friends is on the home screen, but nothing runs until it's tapped.
  render(HomeView, { props: { game, onplay: noop, ontraining: noop, onchallenge: noop, onhowto: noop, onhistory: noop, onsettings: noop, onfriends: noop } });
}

/** South makes the odd bid and plays its first legal card, through every
 *  phase, rendering everything at every step. */
function playBoard(game: Game): void {
  for (let step = 0; step < 500; step++) {
    renderSolo(game);
    if (game.phase === 'bidding') {
      if (game.auction.passedOut) return;
      const bid = game.auction.legalCalls().find((c) => c === '1NT' || c === '2S');
      game.humanBids(step % 3 === 0 && bid ? bid : 'Pass');
    } else if (game.phase === 'auction_done') {
      game.startPlay();
    } else if (game.phase === 'playing') {
      const who = game.whoseTurn()!;
      const led = game.trick.length ? game.trick[0][1].suit : null;
      game.humanPlays(who, legalPlays(game.hands[who], led)[0]);
    } else if (game.phase === 'trick_done') {
      game.nextTrick();
    } else {
      return;
    }
  }
  throw new Error('board did not finish');
}

describe('MP10: solo play sends nothing during play', () => {
  it('plays free boards and challenge boards with the network trapped', () => {
    const game = new Game(null, prng(10));
    let played = 0;
    for (let i = 0; i < 12; i++) {
      game.newBoard();
      playBoard(game);
      if (game.phase === 'done') played++;
    }
    for (let i = 0; i < 6; i++) {
      expect(game.dealChallenge()).toBe(true);
      playBoard(game);
      if (game.phase === 'done') played++;
    }
    renderSolo(game);
    render(HowToPlayView, {});
    expect(played, 'too few boards reached the end to prove anything').toBeGreaterThan(8);
    expect(game.challengeLog.length).toBe(6);
    expect(calls).toEqual([]);
  }, boardsLimit(18, 6));

  it('trains bidding with the network trapped', () => {
    const trainer = new Trainer(null, prng(10));
    for (let i = 0; i < 6; i++) {
      trainer.newBoard();
      for (let step = 0; step < 60 && !trainer.recap; step++) {
        render(TrainerView, { props: { trainer } });
        trainer.humanBids('Pass');
      }
      expect(trainer.recap, 'a training board did not finish').not.toBeNull();
      render(TrainerView, { props: { trainer } });
    }
    expect(calls).toEqual([]);
  });

  it('the traps would have caught a call', () => {
    const before = calls.length;
    expect(() => fetch('x')).toThrow(/network/);
    expect(() => new WebSocket('wss://x')).toThrow(/network/);
    calls.splice(before);
  });
});

describe('MP10: the only thing a board sends is its own record, once it is over', () => {
  it('hands each finished board over once, after it ends, never during play', () => {
    const game = new Game(null, prng(11));
    const seen: { over: boolean; record: HistoryRecord; graded: ChallengeLogEntry | null }[] = [];
    game.onBoardDone = (record, graded) => seen.push({ over: game.boardOver, record, graded });
    let ended = 0;
    for (let i = 0; i < 8; i++) {
      game.newBoard();
      playBoard(game);
      if (game.boardOver) ended++;
    }
    for (let i = 0; i < 4; i++) {
      expect(game.dealChallenge()).toBe(true);
      playBoard(game);
      if (game.boardOver) ended++;
    }
    expect(ended).toBeGreaterThan(8);
    expect(seen.length).toBe(ended);
    expect(seen.every((s) => s.over), 'a board was handed over before it was over').toBe(true);
    expect(seen.slice(-4).every((s) => s.graded !== null)).toBe(true);
    expect(seen.slice(0, -4).every((s) => s.graded === null)).toBe(true);
    for (const { record, graded } of seen) {
      const shared = playedShare({ ...record, bid_alerts: { 0: 'my own words' }, label: 'my label' }, graded);
      const text = JSON.stringify(shared);
      expect(text).not.toMatch(/my own words|my label|\|an\|/);
      expect(shared.lin).toMatch(/^pn\|South,West,North,East\|/);
      expect(Object.keys(shared).sort()).toEqual(graded ? ['app', 'challenge', 'deal_id', 'lin', 'mode', 'v'] : ['app', 'lin', 'mode', 'v']);
    }
    expect(calls).toEqual([]);
  }, boardsLimit(12, 4));

  it('hands each training recap over once, after the auction ends', () => {
    const trainer = new Trainer(null, prng(11));
    const seen: SharedBoard[] = [];
    trainer.onRecap = (recap, b) => {
      expect(trainer.auction.isComplete).toBe(true);
      seen.push(trainingShare(b.dealId, b.boardNum, b.calls, { score: recap.score, par: recap.par.score, robotScore: recap.robotScore }));
    };
    for (let i = 0; i < 4; i++) {
      trainer.newBoard();
      for (let step = 0; step < 60 && !trainer.recap; step++) trainer.humanBids('Pass');
    }
    expect(seen.length).toBe(4);
    expect(Object.keys(seen[0]).sort()).toEqual(['app', 'board_num', 'calls', 'deal_id', 'mode', 'training', 'v']);
    expect(calls).toEqual([]);
  });

  it('hands each Suit play puzzle over once, after it is played out', () => {
    const suit = new SuitTrainer(null, prng(11));
    const seen: SharedBoard[] = [];
    suit.onFinish = (play) => {
      expect(play.done).toBe(true);
      seen.push(suitShare(play.puzzle.id, play.west, play.tricks, play.kept));
    };
    for (let i = 0; i < 3; i++) {
      suit.start(true);
      const play = suit.play!;
      while (play.turn) {
        const can = play.playable();
        const seat = can.N.length ? 'N' : 'S';
        suit.playCard(seat, (seat === 'N' ? can.N : can.S)[0]);
      }
      suit.next(true);
    }
    expect(seen.length).toBe(3);
    expect(Object.keys(seen[0]).sort()).toEqual(['app', 'mode', 'suit', 'v']);
    expect(Object.keys(seen[0].suit!).sort()).toEqual(['kept', 'plays', 'puzzle', 'west']);
    expect(calls).toEqual([]);
  });

  it('sends a shared board to /boards and nowhere else, keeping it when the send fails', () => {
    const nav = globalThis.navigator as unknown as Record<string, unknown>;
    const sent: [string, string][] = [];
    let accept = false;
    Object.defineProperty(nav, 'sendBeacon', { value: (u: string, b: string) => (sent.push([u, b]), accept), configurable: true });
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) } as unknown as Storage;
    const board = trainingShare(1, 1, [], { score: 0, par: 0, robotScore: 0 });
    try {
      shareBoard(storage, board);
      accept = true;
      shareBoard(storage, board);
    } finally {
      Object.defineProperty(nav, 'sendBeacon', { value: trap('sendBeacon'), configurable: true });
    }
    expect(sent.map(([u]) => u)).toEqual(['/boards', '/boards']);
    expect(JSON.parse(sent[1][1]).boards.length).toBe(2);
    expect(store.size).toBe(0);
  });

  it('the app shares only on the live site, and only with Share results on', () => {
    const app = FILES['App.svelte'];
    expect(import.meta.env.VITE_SHARE).not.toBe('1');
    expect(pkg.scripts.build).not.toContain('VITE_SHARE');
    expect(app).toMatch(/const SHARING = import\.meta\.env\.VITE_SHARE === '1';/);
    expect(app).toMatch(/if \(SHARING\) \{\s*game\.onBoardDone = /);
    expect(code(app).match(/shareBoard\(/g)?.length).toBe(3);
    // Each send sits right under the setting's check.
    expect(code(app).match(/if \(settings\.shareResults[^)]*\)\s*\{?\s*shareBoard\(/g)?.length).toBe(3);
  });
});

// ---------------------------------------------------------------------------

/** Every source file under src/, by its path from src/, tests (and their
 *  setup file) left out. */
const FILES: Record<string, string> = Object.fromEntries(
  Object.entries(import.meta.glob('/src/**/*.{ts,svelte}', { query: '?raw', import: 'default', eager: true }) as Record<string, string>)
    .filter(([p]) => !p.endsWith('.test.ts') && p !== '/src/test-setup.ts')
    .map(([p, text]) => [p.slice('/src/'.length), text]));

/** Every place the app can reach the network, by file, with what opens it.
 *  `server` reaches the table server; `asset` loads one of the site's own
 *  files (the solver's .wasm, from the same origin, as the page loads its
 *  scripts). The challenge's Review the deal starts the solver, so a solo
 *  screen may reach an `asset` file, never a `server` one. */
const ALLOWED: Record<string, { count: number; kind: 'server' | 'asset'; why: string }> = {
  'App.svelte': { count: 2, kind: 'server', why: "fetch('tables') behind Play with friends, and the page-load visit ping (VITE_VISITS, the Cloudflare deploy only)" },
  'lib/testMode.ts': { count: 1, kind: 'server', why: "the code of a #test= link (/test), only when the page is opened with one: the owner's test devices" },
  'lib/share.ts': { count: 1, kind: 'server', why: "a finished board's anonymous record (/boards): App.svelte calls it once a board is over, with Share results on, on the live site only" },
  'lib/table/remote.svelte.ts': { count: 2, kind: 'server', why: 'healthz and the WebSocket: only at a table link (#/t/...)' },
  'lib/dd/sampled.ts': { count: 1, kind: 'asset', why: "the solver's own .wasm file, at start-up (main.ts), again if that fails: the robots' sampled search" },
  'lib/dd/worker.ts': { count: 1, kind: 'asset', why: "the solver's own .wasm file: History and Review the deal" },
  'lib/dd/tableWorker.ts': { count: 1, kind: 'asset', why: "the solver's own .wasm file: the tricks table, on a tap" },
  'lib/dd/analysis.svelte.ts': { count: 2, kind: 'asset', why: "the solver's worker, and a HEAD of its script after a failed load" },
  'lib/dd/early.svelte.ts': { count: 1, kind: 'asset', why: "the solver's worker for tricks 1-2, in the background once a board ends" },
  'lib/dd/table.svelte.ts': { count: 1, kind: 'asset', why: "the tricks table's solver worker" },
  'lib/claimCheck.ts': { count: 1, kind: 'asset', why: "the claim check's own worker script, on a claim" },
  'lib/meaningsAsync.ts': { count: 1, kind: 'asset', why: "the bidding box's meanings worker script, once, as the pad first opens" },
};

const PATTERN = /\bfetch\s*\(|\bnew\s+(?:WebSocket|XMLHttpRequest|EventSource|Worker|SharedWorker)\b|\bsendBeacon\b|\bimport\s*\(\s*['"`]https?:|\bopen\s*\(\s*['"`]https?:/g;

/** `rel` (./x or ../x) from the file `from`, as a path from src/. */
function resolve(from: string, rel: string): string {
  const parts = from.split('/').slice(0, -1);
  for (const seg of rel.split('/')) {
    if (seg === '..') parts.pop();
    else if (seg !== '.') parts.push(seg);
  }
  return parts.join('/');
}

/** Drops every `open`...`close` span, scanning once (unclosed: to the end). */
function dropSpans(text: string, open: string, close: string): string {
  let out = '';
  let i = 0;
  for (;;) {
    const a = text.indexOf(open, i);
    if (a < 0) return out + text.slice(i);
    out += text.slice(i, a);
    const b = text.indexOf(close, a + open.length);
    if (b < 0) return out;
    i = b + close.length;
  }
}

/** Strips comments so a sentence about fetch() isn't a call. The text is only
 *  scanned for call sites, never rendered. */
function code(text: string): string {
  return dropSpans(dropSpans(text, '<!--', '-->'), '/*', '*/').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
}

describe('MP10: where the app can reach the network', () => {
  const found = new Map<string, number>();
  for (const [f, text] of Object.entries(FILES)) {
    const n = code(text).match(PATTERN)?.length ?? 0;
    if (n) found.set(f, n);
  }

  it('every network call in src/ is one of the known, non-solo ones', () => {
    const unknown = [...found].filter(([f, n]) => ALLOWED[f]?.count !== n);
    expect(unknown, 'a network call was added or moved: check it is off every solo path, then list it in ALLOWED').toEqual([]);
    const gone = Object.keys(ALLOWED).filter((f) => !found.has(f));
    expect(gone, 'listed in ALLOWED but no longer calls out: drop it from the list').toEqual([]);
  });

  it('nothing a solo board, the challenge or training loads imports the table server code', () => {
    // What the solo screens are built from, followed through their imports.
    const roots = ['lib/game.svelte.ts', 'lib/trainer.svelte.ts', 'lib/views/TableView.svelte',
      'lib/views/DesktopTableView.svelte', 'lib/views/ChallengeView.svelte', 'lib/views/TrainerView.svelte',
      'lib/views/HomeView.svelte', 'lib/views/HowToPlayView.svelte'];
    const seen = new Set<string>();
    const queue = [...roots];
    while (queue.length) {
      const f = queue.pop()!;
      if (seen.has(f)) continue;
      seen.add(f);
      const text = code(FILES[f]);
      // `import type` is erased from the build, so it loads nothing.
      for (const m of text.matchAll(/(?:import|export)\s(?!type\s)[^'"`;]*?from\s*['"`](\.[^'"`]+)['"`]/g)) {
        const base = resolve(f, m[1]);
        const target = ['', '.ts', '.svelte.ts', '/index.ts'].map((ext) => base + ext).find((p) => p in FILES);
        if (target && /\.(ts|svelte)$/.test(target)) queue.push(target);
      }
    }
    expect(seen.size, 'the import walk found too little to mean anything').toBeGreaterThan(20);
    const reached = [...seen].filter((f) => ALLOWED[f]?.kind === 'server');
    expect(reached, 'a solo screen now imports code that can reach the table server').toEqual([]);
  });

  it('the page connects only to itself and the table server, and loads nothing from elsewhere', () => {
    const csp = indexHtml.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)![1];
    const directives = csp.split(';').map((d: string) => d.trim());
    // vite.config.ts adds the table server's socket to connect-src at build
    // time, and nothing else.
    expect(directives.find((d: string) => d.startsWith('connect-src'))).toBe("connect-src 'self'");
    expect(directives.find((d: string) => d.startsWith('script-src'))).toBe("script-src 'self' 'wasm-unsafe-eval'");
    expect(indexHtml, 'a script or stylesheet from another site').not.toMatch(/(?:src|href)="(?:https?:)?\/\//);
    expect(indexHtml).not.toContain('cloudflareinsights');
  });

  it('only the live site sends the visit ping', () => {
    // App.svelte sends it when VITE_VISITS is 1, set only by server/cf's
    // `npm run site` (the Cloudflare deploy); local dev and the tests never set it.
    expect(import.meta.env.VITE_VISITS).not.toBe('1');
    expect(pkg.scripts.build).not.toContain('VITE_VISITS');
    expect(FILES['App.svelte']).toMatch(/if \(import\.meta\.env\.VITE_VISITS === '1' && !arrivedByTestLink\) \{\s*try \{ navigator\.sendBeacon\('\/visit'/);
  });
});
