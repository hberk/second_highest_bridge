// The robots' sampled search must play the same card whichever exact solver
// it uses: the WebAssembly one against the engine's own bit search, on the
// trick-6 position (eight cards a hand) of each of the 16 fixture boards.
import { describe, expect, it } from 'vitest';
import dd from '../engine/__fixtures__/dd.json';
import { bitSolver } from '../engine/ai';
import { legalPlays } from '../engine/auction';
import { cardKey, parseCard, parseHand, type Card, type Seat } from '../engine/card';
import { DdSolver } from './solver';
import { wasmSampledSolver } from './sampled';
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
});
