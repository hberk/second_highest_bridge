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
import training from '$root/data/training_deals.json';
import { parseHand, type Card, type Seat, type Side, type Strain, type Vulnerability } from './engine/card';
import { AuctionState, DEALER_ROTATION, PLAYERS, VUL_ROTATION, type Contract } from './engine/auction';
import { aiBidExplained } from './engine/ai';
import { parFromTricks, scoreFor, type Par } from './engine/challenge';

export interface TrainingDeal {
  id: number;
  hands: Record<Seat, string>;
  /** "<strain>:<declarer>" -> tricks the declaring side takes, double dummy. */
  tricks: Record<string, number>;
}

export const TRAINING_DEALS = new Map<number, TrainingDeal>(
  (training.deals as TrainingDeal[]).map((d) => [d.id, d]),
);

/** A safety stop for the robots' loop. Not challenge.ts's 60: a person can
 *  drive a legal auction far past that (it can run to 319 calls), and a
 *  stop short of the end leaves a robot to call and nothing to tap. */
export const AUCTION_GUARD = 320;

export function trainingDealIds(): number[] {
  return [...TRAINING_DEALS.keys()].sort((a, b) => a - b);
}

export function trainingHands(dealId: number): Record<Seat, Card[]> {
  const raw = TRAINING_DEALS.get(dealId)!.hands;
  return Object.fromEntries(PLAYERS.map((s) => [s, parseHand(raw[s])])) as Record<Seat, Card[]>;
}

/** N/S's tricks in `strain` with `declarer`, or the better partner's. */
export function nsTricks(dealId: number, strain: Strain, declarer?: Seat): number {
  const t = TRAINING_DEALS.get(dealId)!.tricks;
  const seats: Seat[] = declarer ? [declarer] : ['North', 'South'];
  // E/W declaring: N/S take what E/W don't.
  return Math.max(...seats.map((s) => (s === 'East' || s === 'West' ? 13 - t[`${strain}:${s}`] : t[`${strain}:${s}`])));
}

/** Duplicate par from N/S, both sides bidding: challenge.ts's `par`, on these deals. */
export function trainingPar(dealId: number, vulnerability: Vulnerability): Par {
  const t = TRAINING_DEALS.get(dealId)!.tricks;
  const seats: Record<Side, Seat[]> = { 'N/S': ['North', 'South'], 'E/W': ['East', 'West'] };
  return parFromTricks((strain, side) => Math.max(...seats[side].map((s) => t[`${strain}:${s}`])),
    'N/S', vulnerability);
}

/** The double dummy score from N/S of a contract on a training deal. */
export function contractScore(dealId: number, contract: Contract | null): { tricks: number; score: number } {
  if (!contract) return { tricks: 0, score: 0 };
  const t = TRAINING_DEALS.get(dealId)!.tricks[`${contract.strain}:${contract.declarer}`];
  return { tricks: t, score: scoreFor('N/S', contract, t) };
}

/** The robots in all four seats on a deal, dealt as board `boardNum`. */
export function robotAuction(dealId: number, boardNum: number) {
  const hands = trainingHands(dealId);
  const robots = new AuctionState(DEALER_ROTATION[(boardNum - 1) % 4], VUL_ROTATION[(boardNum - 1) % 16]);
  const robotAlerts: Record<number, string> = {};
  while (!robots.isComplete && robots.calls.length < AUCTION_GUARD) {
    const who = robots.currentPlayer();
    const [call, why] = aiBidExplained(who, hands[who], robots, robotAlerts);
    robotAlerts[robots.calls.length] = why;
    robots.applyCall(who, call);
  }
  return { robots, robotAlerts };
}
