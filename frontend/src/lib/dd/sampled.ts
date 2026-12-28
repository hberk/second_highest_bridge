// The WebAssembly double dummy solver as the robots' sampled-search solver
// (engine/ai.ts `setSampledSolver`). Every exact solver gives the same values,
// so this changes how fast the declaring side thinks, never which card it plays.
import type { Card, Seat } from '../engine/card';
import { setSampledSolver, type SampledSolver } from '../engine/ai';
import { setBeltSolver } from '../engine/belt';
import { DdSolver } from './solver';
import { hasWebAssembly } from '../support';

/** Table slots for the robots' search, kept from one decision to the next:
 *  2 MB. At nine cards a hand four times as many save 5% of the positions
 *  and no time. */
export const SAMPLED_TABLE_LIMIT = 65_536;

const key = (c: Card): string => `${c.rank}${c.suit}`;

export function wasmSampledSolver(dd: DdSolver, ruleset: string | null = null): SampledSolver {
  const solver: SampledSolver = (hands, trick, leader, trump, legal) => {
    const plays = [...trick.map(([, c]) => c), legal[0]];
    dd.load({ hands: hands as Record<Seat, Card[]>, leader, strain: (trump ?? 'NT') as never, plays, ruleset },
      SAMPLED_TABLE_LIMIT);
    const values = dd.analyse(trick.length);
    const out = new Map<string, number>();
    for (const c of legal) out.set(key(c), values.get(key(c))!);
    return out;
  };
  solver.best = (layouts, trick, leader, trump, legal) => dd.bestCards(layouts, trick.map(([, c]) => c), leader,
    (trump ?? 'NT') as never, legal, ruleset, SAMPLED_TABLE_LIMIT);
  return solver;
}

/** The page's own copy of the solver for the robots' sampled search, fetched
 *  at start-up. Until it arrives the engine's own bit searches play the same
 *  cards, but from nine cards a hand one card can take them minutes on a
 *  phone: a failed fetch is tried again after each wait in `again` (seconds). */
export async function installWasmSampledSolver(url: string, again = [1, 5, 20, 60]): Promise<void> {
  // Lockdown Mode: no download to wait for, the bit searches play on.
  if (!hasWebAssembly()) return;
  const load = async () => {
    const r = await fetch(url);
    return r.ok ? DdSolver.fromBytes(await r.arrayBuffer()) : null;
  };
  let dd = await load().catch(() => null);
  for (const seconds of again) {
    if (dd) break;
    await new Promise((go) => setTimeout(go, 1000 * seconds));
    dd = await load().catch(() => null);
  }
  if (!dd) return;
  setSampledSolver(wasmSampledSolver(dd));
  // Belt's robots play from trick 4 by the same solver under the highest-card rule.
  setBeltSolver(wasmSampledSolver(dd, 'belt'));
}
