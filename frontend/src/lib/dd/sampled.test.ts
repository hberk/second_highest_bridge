// The robots' sampled search must play the same card whichever exact solver
// it uses: the WebAssembly one against the engine's own bit search, on the
// trick-6 position (eight cards a hand) of each of the 16 fixture boards.
import { afterEach, describe, expect, it, vi } from 'vitest';
import dd from '../engine/__fixtures__/dd.json';
import { bitSolver } from '../engine/ai';
import { legalPlays } from '../engine/auction';
import { cardKey, parseCard, parseHand, type Card, type Seat } from '../engine/card';
import { DdSolver } from './solver';
import { installWasmSampledSolver, wasmSampledSolver } from './sampled';
import wasmData from './solver.wasm?inline';

const bytes = await (await fetch(wasmData)).arrayBuffer();

describe('sampled search solver (WebAssembly)', () => {
  it('matches the bit search at eight cards a hand', async () => {
    const solver = wasmSampledSolver(await DdSolver.fromBytes(bytes));
    for (const fx of dd) {
      const gone = new Set(fx.plays.slice(0, 20).map(([, t]) => t));
      const hands = Object.fromEntries(Object.entries(fx.hands).map(([s, t]) =>
        [s, parseHand(t).filter((c) => !gone.has(cardKey(c)))])) as Record<Seat, Card[]>;
      const leader = fx.plays[20][0] as Seat;
      const trick: [string, Card][] = [];
      const legal = legalPlays(hands[leader], null);
      const strain = fx.strain === 'NT' ? null : fx.strain;
      expect(Object.fromEntries(solver(hands, trick, leader, strain, legal)))
        .toEqual(Object.fromEntries(bitSolver(hands, trick, leader, strain, legal)));
      // and part-way through the trick
      const first = parseCard(fx.plays[20][1]);
      const next = fx.plays[21][0] as Seat;
      const legal2 = legalPlays(hands[next], first.suit);
      expect(Object.fromEntries(solver(hands, [[leader, first]], leader, strain, legal2)))
        .toEqual(Object.fromEntries(bitSolver(hands, [[leader, first]], leader, strain, legal2)));
    }
  });

  it('finds the best cards over several layouts, without their totals', async () => {
    const solver = wasmSampledSolver(await DdSolver.fromBytes(bytes));
    const next: Record<Seat, Seat> = { North: 'East', East: 'South', South: 'West', West: 'North' };
    let decided = 0;
    for (const fx of dd) {
      // Trick 9, five cards a hand, on lead and after one card.
      const gone = new Set(fx.plays.slice(0, 32).map(([, t]) => t));
      const held = Object.fromEntries(Object.entries(fx.hands).map(([s, t]) =>
        [s, parseHand(t).filter((c) => !gone.has(cardKey(c)))])) as Record<Seat, Card[]>;
      const leader = fx.plays[32][0] as Seat;
      const first = parseCard(fx.plays[32][1]);
      const strain = fx.strain === 'NT' ? null : fx.strain;
      for (const trick of [[], [[leader, first]]] as [string, Card][][]) {
        const seat = trick.length ? next[leader] : leader;
        const [a, b] = (Object.keys(held) as Seat[]).filter((s) => s !== seat && !(trick.length && s === leader));
        const layouts = [0, 1, 2, 3, 4, 5].map((i) => {
          const pool = [...held[a], ...held[b]];
          const turned = [...pool.slice(i), ...pool.slice(0, i)];
          return { ...held, [a]: turned.slice(0, held[a].length), [b]: turned.slice(held[a].length) };
        });
        const legal = legalPlays(held[seat], trick.length ? first.suit : null);
        const sign = seat === 'North' || seat === 'South' ? 1 : -1;
        const totals = new Map(legal.map((c) => [cardKey(c), 0]));
        for (const hands of layouts) {
          for (const [k, tricks] of bitSolver(hands, trick, leader, strain, legal)) totals.set(k, totals.get(k)! + sign * tricks);
        }
        // Every legal card, then only two of them, as the trump-draw look-ahead asks.
        for (const among of [legal, legal.slice(0, 2), legal.slice(-2)]) {
          const most = Math.max(...among.map((c) => totals.get(cardKey(c))!));
          const best = among.map(cardKey).filter((k) => totals.get(k) === most);
          if (best.length < among.length) decided++;
          expect([...solver.best!(layouts, trick, leader, strain, among)].sort()).toEqual(best.sort());
        }
      }
    }
    expect(decided).toBeGreaterThan(5);
  });
});

describe('fetching it at start-up', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('asks again when the first tries fail, and stops once it has it', async () => {
    const answers = [
      () => { throw new TypeError('no connection'); },
      () => new Response(null, { status: 503 }),
      () => new Response(bytes.slice(0)),
    ];
    let asked = 0;
    vi.stubGlobal('fetch', async () => answers[asked++]());
    await installWasmSampledSolver('solver.wasm', [0, 0, 0, 0]);
    expect(asked).toBe(3);
  });

  it('gives up without an error, leaving the bit search in place', async () => {
    let asked = 0;
    vi.stubGlobal('fetch', async () => { asked++; throw new TypeError('no connection'); });
    await expect(installWasmSampledSolver('solver.wasm', [0, 0])).resolves.toBeUndefined();
    expect(asked).toBe(3);
  });
});
