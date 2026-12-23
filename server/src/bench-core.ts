// The robot benchmark's boards, shared by the Node run (bench.ts) and the
// phone-speed run in a browser (bench-browser.ts): seeded boards with four
// robots, each decision timed alone, the search memory cleared as each board
// ends (as the server does).
import {
  actorOf, addPlayer, applyIntent, applyRobot, derive, newTable, robotAction, robotTurn, type Context,
} from '../../frontend/src/lib/table/core';
// (Seats are fixed mid-board, so the bench hands South to a robot directly.)
import { clearPositionMemo, setSampledSolver } from '../../frontend/src/lib/engine/ai';
import { PLAYERS } from '../../frontend/src/lib/engine/auction';
import { SUITS, value, type Card, type Suit } from '../../frontend/src/lib/engine/card';
import { setBeltSolver } from '../../frontend/src/lib/engine/belt';
import { BELT, type Ruleset } from '../../frontend/src/lib/engine/rulesets';
import { wasmSampledSolver } from '../../frontend/src/lib/dd/sampled';
import { DdSolver } from '../../frontend/src/lib/dd/solver';
import { prng } from '../../frontend/src/lib/meanings';
import type { Readings } from '../../frontend/src/lib/alerts';

export interface BenchResult {
  calls: number[];
  cards: number[];
  /** The robots' cards between two of South's, added up: how long a person
   *  in South waits after a card at a solo table, where the robots play in
   *  the page, one after another. */
  waits: number[];
  boards: number[];
  slow: [number, number, string][];
  /** Every call and card, hashed: a speed-up must leave it as it was. */
  digest: string;
}

/** The sampled search on the WebAssembly solver, as on the Cloudflare tables
 *  (server/cf/src/table-object.ts) and in the page (dd/sampled.ts). `record`
 *  gets a line per sampled decision, for research/solver-rs's sampled_bench:
 *  leader, trump (4: notrump), cards down, those cards, layouts, then each
 *  layout's four hands as 52-bit masks, North East South West, then the cards
 *  to choose from as one more. */
export async function useWasm(bytes: BufferSource, record?: (line: string) => void): Promise<void> {
  const dd = await DdSolver.fromBytes(bytes);
  const solver = wasmSampledSolver(dd);
  const best = solver.best!;
  const bit = (c: Card) => 13 * SUITS.indexOf(c.suit) + value(c);
  const mask = (cards: Card[]) => cards.reduce((n, c) => n + 2 ** bit(c), 0);
  if (record) {
    solver.best = (layouts, trick, leader, trump, legal) => {
      record([PLAYERS.indexOf(leader), trump && trump !== 'NT' ? SUITS.indexOf(trump as Suit) : 4,
        trick.length, ...trick.map(([, c]) => bit(c)), layouts.length,
        ...layouts.flatMap((hands) => PLAYERS.map((p) => mask(hands[p]))), mask(legal)].join(' '));
      return best(layouts, trick, leader, trump, legal);
    };
  }
  setSampledSolver(solver);
  setBeltSolver(wasmSampledSolver(dd, BELT));
}

export function runBench(boards: number, ruleset: Ruleset | null = null,
  afterBoard: (n: number) => void = () => {}): BenchResult {
  const out: BenchResult = { calls: [], cards: [], waits: [], boards: [], slow: [], digest: '' };
  let digest = 2166136261;
  const readings: Readings = new Map();
  const ctx: Context = { now: 0, connected: () => true, awaySince: () => null, random: prng(1000) };
  const s = newTable('bench', 0, ruleset);
  addPlayer(s, 'host', '', 'host', 0);
  applyIntent(s, 'host', { type: 'sit', seat: 'South' }, ctx);
  // The host deals from South, and a robot plays South too: every seat is a
  // robot's, as if the host had gone and handed the seat over.
  for (let b = 0; b < boards; b++) {
    s.robotSeats = [];
    applyIntent(s, 'host', { type: 'deal' }, ctx);
    s.robotSeats = ['South'];
    let total = 0;
    let wait = 0;
    while (robotTurn(s)) {
      const d = derive(s.board!);
      const south = d.toAct !== null && actorOf(d, d.toAct) === 'South';
      const t = performance.now();
      const a = robotAction(s, readings)!;
      const ms = performance.now() - t;
      total += ms;
      if (a.call !== undefined) out.calls.push(ms);
      else {
        out.cards.push(ms);
        if (south) {
          if (wait) out.waits.push(wait);
          wait = 0;
        } else wait += ms;
        if (ms > 500) {
          const played = s.board!.actions.filter((x) => x.call === undefined).length;
          out.slow.push([ms, b + 1, `${JSON.stringify(a).slice(0, 60)} after ${played} cards`]);
        }
      }
      applyRobot(s, a);
      for (const ch of JSON.stringify(a)) digest = Math.imul(digest ^ ch.charCodeAt(0), 16777619) >>> 0;
    }
    if (wait) out.waits.push(wait);
    out.boards.push(total);
    clearPositionMemo();
    afterBoard(b + 1);
  }
  out.digest = digest.toString(16);
  return out;
}

const q = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(p * xs.length))];

/** The report's lines. */
export function report(r: BenchResult): string[] {
  const row = (name: string, xs: number[]) =>
    `${name.padEnd(8)} n=${String(xs.length).padStart(6)}  median ${q(xs, 0.5).toFixed(2)}  p95 ${q(xs, 0.95).toFixed(1)}`
    + `  p99 ${q(xs, 0.99).toFixed(1)}  worst ${Math.max(...xs).toFixed(1)} ms  over 100 ms: ${xs.filter((x) => x > 100).length}`
    + `  over 500 ms: ${xs.filter((x) => x > 500).length}`;
  const lines = [row('call', r.calls), row('card', r.cards), row('wait', r.waits), row('board', r.boards),
    `total ${(r.boards.reduce((x, y) => x + y, 0) / 1000).toFixed(1)} s, actions ${r.digest}`];
  for (const [ms, b, what] of [...r.slow].sort((x, y) => y[0] - x[0]).slice(0, 10)) {
    lines.push(`  slow card ${ms.toFixed(0)} ms, board ${b}: ${what}`);
  }
  return lines;
}
