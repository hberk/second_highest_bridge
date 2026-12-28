// Bidding training's deals and how a board on one is scored: plain data and
// functions, no Svelte, so the Cloudflare Worker (server/cf/src/boards.ts)
// scores a shared training board exactly as the app does. trainer.svelte.ts
// builds the training screen on these.
//
// The deals are their own (`data/training_deals.json`, from
// research/solve_training_deals.py), never the challenge library's: a hand
// met in training would be a hand already seen in Challenge (the user's call,
// 2026-10-27). Like the library, every deal is solved in all five strains for
// all four declarers, so any contract the auction reaches has an exact count.
import { parseHand, type Card, type Seat, type Side, type Strain, type Vulnerability } from './engine/card';
import { AuctionState, DEALER_ROTATION, PLAYERS, VUL_ROTATION, type Contract } from './engine/auction';
import { robotBidExplained } from './engine/belt';
import { checkRuleset, type Ruleset } from './engine/rulesets';
import { parFromTricks, scoreFor, type Par } from './engine/challenge';

export interface TrainingDeal {
  id: number;
  hands: Record<Seat, string>;
  /** "<strain>:<declarer>" -> tricks the declaring side takes, double dummy. */
  tricks: Record<string, number>;
}

/** Each game's training deals: second highest's, Buy it or belt it's own
 *  (solved under the highest-card rule, research/solve_belt_deals.py, never
 *  Belt Challenge's) and Second highest, belted's own. Loaded, not imported:
 *  the app loads a game's only when its Training opens
 *  (dealLibraries.svelte.ts, REQUIREMENTS E2), the Worker and the tests all of
 *  them (allDeals.ts). Every function here takes `ruleset`; left out, it is
 *  second highest. */
const LIBRARIES = new Map<Ruleset, Map<number, TrainingDeal>>();

export function addTrainingDeals(ruleset: Ruleset, list: TrainingDeal[]): void {
  LIBRARIES.set(ruleset, new Map(list.map((d) => [d.id, d])));
}

export const trainingDealsLoaded = (ruleset: string | null = null): boolean => LIBRARIES.has(checkRuleset(ruleset));

export const trainingDeals = (ruleset: string | null = null): Map<number, TrainingDeal> => {
  const r = checkRuleset(ruleset);
  const lib = LIBRARIES.get(r);
  if (!lib) throw new Error(`${r}: training deals not loaded`);
  return lib;
};

/** A safety stop for the robots' loop. Not challenge.ts's 60: a person can
 *  drive a legal auction far past that (it can run to 319 calls), and a
 *  stop short of the end leaves a robot to call and nothing to tap. */
export const AUCTION_GUARD = 320;

export function trainingDealIds(ruleset: string | null = null): number[] {
  return [...trainingDeals(ruleset).keys()].sort((a, b) => a - b);
}

export function trainingHands(dealId: number, ruleset: string | null = null): Record<Seat, Card[]> {
  const raw = trainingDeals(ruleset).get(dealId)!.hands;
  return Object.fromEntries(PLAYERS.map((s) => [s, parseHand(raw[s])])) as Record<Seat, Card[]>;
}

/** N/S's tricks in `strain` with `declarer`, or the better partner's. */
export function nsTricks(dealId: number, strain: Strain, declarer?: Seat, ruleset: string | null = null): number {
  const t = trainingDeals(ruleset).get(dealId)!.tricks;
  const seats: Seat[] = declarer ? [declarer] : ['North', 'South'];
  // E/W declaring: N/S take what E/W don't.
  return Math.max(...seats.map((s) => (s === 'East' || s === 'West' ? 13 - t[`${strain}:${s}`] : t[`${strain}:${s}`])));
}

/** Duplicate par from N/S, both sides bidding: challenge.ts's `par`, on these deals. */
export function trainingPar(dealId: number, vulnerability: Vulnerability, ruleset: string | null = null): Par {
  const t = trainingDeals(ruleset).get(dealId)!.tricks;
  const seats: Record<Side, Seat[]> = { 'N/S': ['North', 'South'], 'E/W': ['East', 'West'] };
  return parFromTricks((strain, side) => Math.max(...seats[side].map((s) => t[`${strain}:${s}`])),
    'N/S', vulnerability, ruleset);
}

/** The double dummy score from N/S of a contract on a training deal. */
export function contractScore(dealId: number, contract: Contract | null,
  ruleset: string | null = null): { tricks: number; score: number } {
  if (!contract) return { tricks: 0, score: 0 };
  const t = trainingDeals(ruleset).get(dealId)!.tricks[`${contract.strain}:${contract.declarer}`];
  return { tricks: t, score: scoreFor('N/S', contract, t) };
}

/** The robots in all four seats on a deal, dealt as board `boardNum`. */
export function robotAuction(dealId: number, boardNum: number, ruleset: string | null = null) {
  const hands = trainingHands(dealId, ruleset);
  const robots = new AuctionState(DEALER_ROTATION[(boardNum - 1) % 4], VUL_ROTATION[(boardNum - 1) % 16], ruleset);
  const robotAlerts: Record<number, string> = {};
  while (!robots.isComplete && robots.calls.length < AUCTION_GUARD) {
    const who = robots.currentPlayer();
    const [call, why] = robotBidExplained(who, hands[who], robots, robotAlerts);
    robotAlerts[robots.calls.length] = why;
    robots.applyCall(who, call);
  }
  return { robots, robotAlerts };
}
