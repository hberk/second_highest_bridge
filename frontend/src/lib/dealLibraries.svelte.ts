// The solved deal libraries, each loaded only when its game's Challenge or
// Training opens (REQUIREMENTS E2, U13): six of them, about 54 KB gzipped,
// that the first page no longer carries. A library is its own script chunk
// (vite.config.ts packs it); once loaded it is registered with challenge.ts
// or trainingDeals.ts, whose functions then answer for that game.
import { addChallengeDeals, challengeDealsLoaded, type LibraryDeal } from './engine/challenge';
import { BELT, BELTED, checkRuleset, SECOND_HIGHEST, type Ruleset } from './engine/rulesets';
import { addTrainingDeals, trainingDealsLoaded, type TrainingDeal } from './trainingDeals';

export type DealKind = 'challenge' | 'training';
type Library = { default: { deals: unknown[] } };

const IMPORTS: Record<DealKind, Record<Ruleset, () => Promise<Library>>> = {
  challenge: {
    [SECOND_HIGHEST]: () => import('$root/data/solved_deals.json'),
    [BELT]: () => import('$root/data/belt_challenge_deals.json'),
    [BELTED]: () => import('$root/data/belted_challenge_deals.json'),
  },
  training: {
    [SECOND_HIGHEST]: () => import('$root/data/training_deals.json'),
    [BELT]: () => import('$root/data/belt_training_deals.json'),
    [BELTED]: () => import('$root/data/belted_training_deals.json'),
  },
};

const isLoaded = (kind: DealKind, r: Ruleset) => (kind === 'challenge' ? challengeDealsLoaded(r) : trainingDealsLoaded(r));

/** What the screens wait on: 'ready', 'loading' or 'failed', by
 *  "<kind>:<ruleset>". Reactive, so a screen shows its deals once they come. */
const states = $state<Record<string, 'loading' | 'ready' | 'failed'>>({});
const pending = new Map<string, Promise<void>>();

/** The library's state now; never asks for it. */
export function dealsState(kind: DealKind, ruleset: string | null): 'idle' | 'loading' | 'ready' | 'failed' {
  const r = checkRuleset(ruleset);
  return isLoaded(kind, r) ? 'ready' : states[`${kind}:${r}`] ?? 'idle';
}

/** Load a game's Challenge or Training deals, once. A failed download (the
 *  connection dropped) is forgotten, so asking again tries again. */
export function loadDeals(kind: DealKind, ruleset: string | null): Promise<void> {
  const r = checkRuleset(ruleset);
  const key = `${kind}:${r}`;
  if (isLoaded(kind, r)) return Promise.resolve();
  let p = pending.get(key);
  if (!p) {
    states[key] = 'loading';
    p = IMPORTS[kind][r]().then((m) => {
      if (kind === 'challenge') addChallengeDeals(r, m.default.deals as LibraryDeal[]);
      else addTrainingDeals(r, m.default.deals as TrainingDeal[]);
      states[key] = 'ready';
    }, (e: unknown) => {
      pending.delete(key);
      states[key] = 'failed';
      throw e;
    });
    pending.set(key, p);
  }
  return p;
}

/** The game picked on Home: its Challenge and Training deals, asked for as
 *  soon as the page is up (after the first paint, so they never hold Home
 *  back), so opening either finds them here. Failures are left for the
 *  screen that needs the deals to report. */
export function prefetchDeals(ruleset: string | null): void {
  setTimeout(() => {
    for (const kind of ['challenge', 'training'] as const) loadDeals(kind, ruleset).catch(() => {});
  }, 0);
}

/** Whether a wait has gone on long enough to say so: false for the first
 *  second, so the usual wait (a tap in the moment the deals are still
 *  arriving) shows nothing at all, only the screen a beat later. */
export function slowWait(ms = 1000): { readonly slow: boolean } {
  let slow = $state(false);
  $effect(() => {
    const id = setTimeout(() => { slow = true; }, ms);
    return () => clearTimeout(id);
  });
  return { get slow() { return slow; } };
}
