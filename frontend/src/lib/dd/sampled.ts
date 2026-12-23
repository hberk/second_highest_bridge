// The WebAssembly double dummy solver as the robots' sampled-search solver
// (engine/ai.ts `setSampledSolver`). Every exact solver gives the same values,
// so this changes how fast the declaring side thinks, never which card it plays.
import type { Card, Seat } from '../engine/card';
import { setSampledSolver, type SampledSolver } from '../engine/ai';
import { setBeltSolver } from '../engine/belt';
import { DdSolver } from './solver';

/** Table slots for one sampled layout: eight cards a hand needs few, and a
 *  full table costs time, never a value. 65,536 slots is about 1.5 MB. */
export const SAMPLED_TABLE_LIMIT = 65_536;

/** ...and for the trump-draw look-ahead's layouts, 9 or 10 cards a hand:
 *  262,144 slots, about 6 MB, while it solves. */
export const LOOKAHEAD_TABLE_LIMIT = 262_144;

const key = (c: Card): string => `${c.rank}${c.suit}`;

export function wasmSampledSolver(dd: DdSolver, ruleset: string | null = null): SampledSolver {
  return (hands, trick, leader, trump, legal) => {
    const plays = [...trick.map(([, c]) => c), legal[0]];
    dd.load({ hands: hands as Record<Seat, Card[]>, leader, strain: (trump ?? 'NT') as never, plays, ruleset },
      legal.length <= 2 && (hands as Record<string, Card[]>)[leader].length > 8 ? LOOKAHEAD_TABLE_LIMIT : SAMPLED_TABLE_LIMIT);
    const out = new Map<string, number>();
    if (legal.length <= 2) {
      // A few cards asked (the trump-draw look-ahead): solve only those.
      let guess = 7;
      for (const c of legal) {
        guess = dd.playValue(trick.length, c, guess);
        out.set(key(c), guess);
      }
      return out;
    }
    const values = dd.analyse(trick.length);
    for (const c of legal) out.set(key(c), values.get(key(c))!);
    return out;
  };
}

/** The page's own copy of the solver for the robots' sampled search, fetched
 *  once at start-up. Until it arrives (or if it can't), the engine's bit
 *  search plays the same cards, only slower (Belt's robots play by their
 *  habits alone until it does). */
export async function installWasmSampledSolver(url: string): Promise<void> {
  const r = await fetch(url);
  if (!r.ok) return;
  const dd = await DdSolver.fromBytes(await r.arrayBuffer());
  setSampledSolver(wasmSampledSolver(dd));
  // Belt's robots play from trick 4 by the same solver under the highest-card rule.
  setBeltSolver(wasmSampledSolver(dd, 'belt'));
}
