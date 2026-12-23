// What the app shares of a finished board (docs/SHARED_BOARDS.md): the cards,
// the calls, the play and the scores, and nothing about who played. No name,
// no id of a player or a device, no alert text (a self-alert is typed text).
// Plain data and no network here: share.ts sends, server/cf/src/boards.ts
// checks and stores, and both read these shapes.
import { toLin } from './lin';
import type { CallRecord } from './engine/auction';
import type { ChallengeLogEntry, HistoryRecord } from './saves';
import pkg from '../../package.json';
import { SECOND_HIGHEST, checkRuleset, type Ruleset } from './engine/rulesets';

export const SHARE_MODES = ['solo', 'challenge', 'training', 'suit'] as const;
/** Boards one request carries, and its size, at most (the server's limits). */
export const MAX_SHARE_BATCH = 20;
export const MAX_SHARE_BYTES = 48_000;
/** Boards kept waiting on the device when sending fails; the oldest go first. */
export const MAX_SHARE_QUEUE = 40;
export const QUEUE_KEY = 'shb-share-queue';
/** The public report on everyone's shared boards, rebuilt every day by the
 *  "Shared boards" workflow (.github/workflows/boards.yml). */
export const STATS_URL = 'https://github.com/hberk/second_highest_bridge/blob/stats/STATS.md';

export interface SharedBoard {
  v: 1;
  mode: (typeof SHARE_MODES)[number];
  /** The app's version, so a robot change can be told apart in the data. */
  app: string;
  /** Buy it or belt it's and Second highest, belted's boards say so; left
   *  out, second highest. Their challenge and training ids are their own
   *  libraries'. */
  ruleset?: Ruleset;
  /** Solo and challenge: the board as LIN, without names or alerts. */
  lin?: string;
  /** Challenge: data/solved_deals.json; training: data/training_deals.json. */
  deal_id?: number;
  /** Training: the board number (dealer and vulnerability) and the calls. */
  board_num?: number;
  calls?: string[];
  challenge?: Pick<ChallengeLogEntry, 'you' | 'robot' | 'your_bidding_loss' | 'your_play_loss' | 'robot_bidding_loss' | 'robot_play_loss'>;
  training?: { score: number; par: number; robot_score: number };
  /** Suit play: the puzzle (data/suit_puzzles.json, Belt's data/belt_suit_puzzles.json), West's cards (East holds
   *  the rest), every card of the play as `suitPlaysText` writes it, and the
   *  share of the best line's chance your cards kept, as the app graded it. */
  suit?: { puzzle: number; west: string; plays: string; kept: number };
}

/** The ruleset field: written for every game but second highest. */
function gameField(ruleset: string | null | undefined): { ruleset?: Ruleset } {
  const r = checkRuleset(ruleset);
  return r !== SECOND_HIGHEST ? { ruleset: r } : {};
}

/** A solo or challenge board, from its Hand history record. */
export function playedShare(record: HistoryRecord, challenge: ChallengeLogEntry | null): SharedBoard {
  const lin = toLin({ ...record, bid_alerts: {}, label: undefined });
  const game = gameField(record.ruleset);
  if (!challenge) return { v: 1, mode: 'solo', app: pkg.version, ...game, lin };
  const { you, robot, your_bidding_loss, your_play_loss, robot_bidding_loss, robot_play_loss } = challenge;
  return {
    v: 1, mode: 'challenge', app: pkg.version, ...game, lin, deal_id: challenge.deal_id,
    challenge: { you, robot, your_bidding_loss, your_play_loss, robot_bidding_loss, robot_play_loss },
  };
}

/** A Bidding training board: the deal by its id, and your calls with the robots'. */
export function trainingShare(dealId: number, boardNum: number, calls: CallRecord[],
  scores: { score: number; par: number; robotScore: number }, ruleset: string | null = null): SharedBoard {
  return {
    v: 1, mode: 'training', app: pkg.version, ...gameField(ruleset),
    deal_id: dealId, board_num: boardNum,
    calls: calls.map(([, c]) => c),
    training: { score: scores.score, par: scores.par, robot_score: scores.robotScore },
  };
}

/** A Suit play puzzle's cards as text: tricks split by ' / ', each card the
 *  seat and rank ('NA', 'E9', 'WT'), '-' for no card of the suit: 'N2 E6 S5 W7 / ...'. */
export function suitPlaysText(tricks: { plays: [string, number | null][] }[]): string {
  const R = '23456789TJQKA';
  return tricks.map((t) => t.plays.map(([s, r]) => s + (r === null ? '-' : R[r])).join(' ')).join(' / ');
}

/** A finished Suit play puzzle: West's cards as a rank mask (2 = bit 0).
 *  Belt's puzzles (data/belt_suit_puzzles.json) carry the ruleset. */
export function suitShare(puzzle: number, west: number, tricks: { plays: [string, number | null][] }[], kept: number,
  ruleset: string | null = null): SharedBoard {
  let w = '';
  for (let r = 12; r >= 0; r--) if (west >> r & 1) w += '23456789TJQKA'[r];
  const game = gameField(ruleset);
  return { v: 1, mode: 'suit', app: pkg.version, ...game, suit: { puzzle, west: w || '-', plays: suitPlaysText(tricks), kept: Math.round(kept * 1e4) / 1e4 } };
}

/** The boards waiting to be sent. Every access is guarded: a full or blocked
 *  storage only means a board isn't kept for a retry. */
export function readQueue(storage: Storage | null): SharedBoard[] {
  try {
    const v: unknown = JSON.parse(storage?.getItem(QUEUE_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((b) => typeof b === 'object' && b !== null && b.v === 1) : [];
  } catch {
    return [];
  }
}

export function writeQueue(storage: Storage | null, queue: SharedBoard[]): void {
  try {
    if (!storage) return;
    if (queue.length) storage.setItem(QUEUE_KEY, JSON.stringify(queue.slice(-MAX_SHARE_QUEUE)));
    else storage.removeItem(QUEUE_KEY);
  } catch {
    // Not kept; it is only lost if this send fails too.
  }
}
