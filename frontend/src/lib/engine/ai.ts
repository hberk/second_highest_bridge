// Port of ai.py. A line-for-line port, deliberately: every constant and branch
// here was measured in Python, and the reasons are recorded beside them in
// ai.py and docs/BIDDING.md -- read those before changing anything. engine.test.ts
// holds this file to the Python engine's exact calls, alerts and cards.
import {
  RANKS, RANK_VALUE, SUITS, maxBy, minBy, parseBid, value, cardKey, card, sameCard, sortHand,
  type Card, type Seat, type Suit, type Vulnerability,
} from './card';
import {
  AuctionState, PARTNERS, PARTNERSHIP, PLAYERS, legalPlays, resolveTrick, type Play,
} from './auction';
import { advanceRaiseGuard, agreedTrump, auctionContest, INTERFERENCE_READ, quantitative, ARTIFICIAL_READ, MICHAELS_DEFENSE, Ctx, DOUBLE_SHOWN_NATURAL, NT_X_SYSTEMS, OVER_1NT_2C, shownSuit, doublerGuard, FIVE_TWO_PREFERENCE, gibBid, Hand, ourTwoSuiter, isGameBid, gameValuesShown, jamAlert, leadDoubler, LOTT, LOTT_ALERT, LOTT_MAX, nameTheSuit, REOPEN, ourSuitAfterArtificial, raiseAlert, rankOf, SUPPORT_XX, supportXRaise, supportXRaiseAlert, weakJumpOvercall } from './gib';
import { BELT, type Ruleset } from './rulesets';
// belt.ts and meanings.ts import this module; their functions are only called, never at load.
import { beltBidExplained } from './belt';
import { prng, SAMPLE_HANDS, sampleHand, seedOf } from '../meanings';

const AI_TAG = '__ai__';
type AnyPlay = Play<string>;

// ── Hand valuation ───────────────────────────────────────────────────────────

const HCP: Record<string, number> = { A: 4, K: 3, Q: 2, J: 1 };

export function hcp(hand: Card[]): number {
  return hand.reduce((n, c) => n + (HCP[c.rank] ?? 0), 0);
}

export const TRUMP_CARD = 1.025;
export const LENGTH_BONUS = 0.25;
export const LENGTH_BONUS_FROM = 4;
export const HONOUR_VALUE: Record<string, number> = {
  K: 0.281, Q: 0.281,
  A: 0.117, '10': 0.117, '9': 0.117,
  J: -0.094, '8': -0.094, '7': -0.094, '6': -0.094, '5': -0.094,
  '4': -0.199, '3': -0.199, '2': -0.199,
};

type Groups = Record<Suit, Card[]>;

/** Python 3.12+'s sum() over floats: Neumaier compensated summation
 *  (Objects/bltinmodule.c). A naive loop differs in the last bit, which is
 *  enough to flip a threshold that a hand lands on exactly. Python 3.9-3.11
 *  summed naively, so the Python engine itself differs by an ulp across
 *  versions; the fixtures, and deployment, are 3.12. */
function pythonSum(xs: number[]): number {
  let sum = 0;
  let c = 0;
  for (const x of xs) {
    const t = sum + x;
    c += Math.abs(sum) >= Math.abs(x) ? (sum - t) + x : (x - t) + sum;
    sum = t;
  }
  return c !== 0 && Number.isFinite(c) ? sum + c : sum;
}

export interface HandEval {
  honour_pts: number;
  suit_pts: Record<Suit, number>;
  total_pts: number;
  groups: Groups;
  lengths: number[];
  is_balanced: boolean;
}

/** Expected tricks, fitted to solved double dummy results. See ai.py. */
export function evalHandSh(hand: Card[]): HandEval {
  const groups: Groups = { C: [], D: [], H: [], S: [] };
  for (const c of hand) groups[c.suit].push(c);
  const honour = pythonSum(hand.map((c) => HONOUR_VALUE[c.rank] ?? 0));
  const trumpValue = (n: number) =>
    TRUMP_CARD * n + LENGTH_BONUS * Math.max(0, n - LENGTH_BONUS_FROM);
  const suitPts = {} as Record<Suit, number>;
  for (const s of SUITS) suitPts[s] = honour + trumpValue(groups[s].length);
  const lengths = SUITS.map((s) => groups[s].length).sort((a, b) => b - a);
  const shape = lengths.join(',');
  return {
    honour_pts: honour,
    suit_pts: suitPts,
    total_pts: Math.max(...SUITS.map((s) => suitPts[s])),
    groups,
    lengths,
    is_balanced: shape === '4,3,3,3' || shape === '4,4,3,2' || shape === '5,3,3,2',
  };
}

// ── Bidding thresholds (fitted; see ai.py) ───────────────────────────────────

export const GAME_TRICKS = 10.0;
export const PARTSCORE_LEVEL = 2;
export const OPEN_TRICKS = 4.5;
export const OPEN_SUIT_LENGTH = 5;
export const SUPPORT_LENGTH = 3;
export const OVERCALL_TRICKS = 4.5;
export const OVERCALL_POINTS = 8;
export const PREEMPT_LENGTH = 6;

export const PROMISE_SHIFT = 1.5;
export const PROMISE_OPENED = 4.66 - PROMISE_SHIFT;
export const PROMISE_RESPONDED_1 = 4.39 - PROMISE_SHIFT;
export const PROMISE_TWO_OVER_ONE = 5.66 - PROMISE_SHIFT;
export const PROMISE_RAISED = 3.56 - PROMISE_SHIFT;
export const PROMISE_JUMP_RAISED = 4.67 - PROMISE_SHIFT;
export const PROMISE_DOUBLED = 3.56 - PROMISE_SHIFT;
export const PROMISE_ADVANCED = 3.56 - PROMISE_SHIFT;
export const PROMISE_CUEBID = 4.67 - PROMISE_SHIFT;

export const TWO_OVER_ONE_TRICKS = 5.6;
export const TWO_OVER_ONE_POINTS = 12;
export const FREE_BID_LENGTH = 6;
export const FREE_BID_POINTS = 8;
/** What partner's pre-empt promises towards a free bid of mine: 6-10 points,
 *  most of them in its own suit. See ai.py. */
export const PROMISE_PREEMPT = 3.56 - PROMISE_SHIFT;
export const JUMP_RAISE_TRICKS = 6.2;

export const OPEN_POINTS = 12;
export const OVERCALL_POINTS_1 = 8;
export const OVERCALL_POINTS_2 = 10;
export const PREEMPT_POINTS_LOW = 6;
export const PREEMPT_POINTS_HIGH = 11;
export const PREEMPT_LENGTH_3 = 7;
// Fourth seat: no pre-empt; a two-level opening shows 11-15 and six cards.
export const FOURTH_TWO_POINTS_LOW = 11;
export const FOURTH_TWO_POINTS_HIGH = 16;
export const TAKEOUT_POINTS_1 = 12;
export const TAKEOUT_POINTS_2 = 14;
export const TAKEOUT_MAX_THEIRS = 2;
export const TAKEOUT_MIN_ELSEWHERE = 3;
export const ADVANCE_JUMP_POINTS = 8;
// Game in a five-card major over partner's takeout double of a three-level bid.
export const ADVANCE_GAME_POINTS: number | null = 9;
export const ADVANCE_GAME_LEN = 5;
// The answer to partner's takeout double never names a suit they bid (the
// user's rule, 2026-11-10: after 1S P 1NT X P the answer was 2S).
export const ADVANCE_NOT_THEIRS = true;
// Leave partner's takeout double in when the only answer is at the five level
// and I have no long suit (the user's board, 2026-12-08; see ai.py).
export const ADVANCE_FIVE_PASS = true;
export const ADVANCE_FIVE_LEN = 6;
export const ADVANCE_FIVE_THEIRS = 0;
export const ADVANCE_FIVE_ALERT = 'Penalty pass: no long suit to bid at the five level.';
// ...and the game answer neither (2♥ P 3♦ X P: not 4♥; the user's rule, 2026-11-11).
export const ADVANCE_GAME_NOT_THEIRS = true;
export const REBID_MINIMUM = 12;
export const REBID_LENGTH = 6;
// From this level up a lone rebid needs the sixth card, so it shows six.
// 2 (the user's rule, 2026-11-04): every lone rebid of my own suit shows six.
export const REBID_ALONE_SIX_FROM: number | null = 2;
/** From the three level up a lone rebid also needs a seventh card or 16+ HCP:
 *  `REBID_ALONE_THREE` in ai.py. */
export const REBID_ALONE_THREE: [number, number] | null = [7, 16];
export const RAISE_POINTS = 6;
export const JUMP_RAISE_POINTS = 10;
export const RESPONSE_POINTS_SHOWN = 6;

const SUIT_SYM: Record<string, string> = { S: '♠', H: '♥', D: '♦', C: '♣' };

export type Decision = [string, string];
type Bid = [number, string];

const isSuit = (s: string | null): s is Suit => s !== null && (SUITS as readonly string[]).includes(s);
const suitIndex = (s: Suit) => SUITS.indexOf(s);

/** (level, strain) for each bid `seat` made. With ARTIFICIAL_READ (and not
 *  `raw`), an artificial bid counts as the one suit it shows or not at all
 *  (readsAs). See ai.py. */
function bidsBy(seat: Seat, auction: AuctionState, raw = false): Bid[] {
  const out: Bid[] = [];
  auction.calls.forEach(([who, call], i) => {
    const parsed = parseBid(call);
    if (who !== seat || !parsed) return;
    if (raw || !ARTIFICIAL_READ) { out.push(parsed); return; }
    const s = readsAs(auction.calls, i);
    if (s) out.push([parsed[0], s]);
  });
  return out;
}

/** The strain bid i shows: its own, the one suit an artificial bid shows,
 *  or null for an artificial bid showing no single suit. See ai.py. */
function readsAs(calls: [Seat, string][], i: number): string | null {
  const [who, call] = calls[i];
  const bid = parseBid(call);
  if (!bid) return null;
  const s = bid[1];
  if (!ARTIFICIAL_READ) return s;
  const inSide = (w: Seat) => w === who || w === PARTNERS[who];
  const shows = callShows(calls, i);
  if (shows.size) {
    if (shows.has(s)) return s;
    const opening = calls.slice(0, i).find(([, c]) => c !== 'Pass')?.[1] ?? null;
    if (shows.size === 1 && opening && opening[0] === '1' && call === `2${opening.slice(1)}`) {
      return null;                     // Michaels over a major: and a minor
    }
    return shows.size === 1 ? [...shows][0] : null;
  }
  const ours: [Seat, string][] = calls.slice(0, i).filter(([w, c]) => inSide(w) && c !== 'Pass');
  const theirs: number[] = [];
  for (let k = 0; k < i; k++) if (!inSide(calls[k][0]) && calls[k][1] !== 'Pass') theirs.push(k);
  const seq = [...ours.map(([, c]) => c), call];
  if (!theirs.length) {
    const shown = shownSuit(seq, seq.length - 1);
    return shown || (s === 'NT' ? 'NT' : null);
  }
  if (s === 'NT') return s;
  let ourFirst = i;
  for (let k = 0; k < i; k++) if (inSide(calls[k][0]) && calls[k][1] !== 'Pass') { ourFirst = k; break; }
  const first = theirs[0] < ourFirst ? calls[theirs[0]] : null;
  if (first && first[1] === '1NT') {
    if (!ours.length && call === '2C' && OVER_1NT_2C) return null;
    if (ours.length === 1 && ours[0][0] === PARTNERS[who] && ours[0][1] === '2C' && call === '2D') return null;
    if (ours.length && ours[0][1] === 'X' && theirs.length === 1 && NT_X_SYSTEMS) {
      return shownSuit(['1NT', ...seq.slice(1)], seq.length - 1);
    }
  }
  const named = theirs.find((k) => readsAs(calls, k) === s
    || (callShows(calls, k).has(s) && !(DOUBLE_SHOWN_NATURAL && calls[k][1] === 'X')));
  if (named !== undefined) {
    let ourEarlier = false;
    for (let k = 0; k < named; k++) {
      if (inSide(calls[k][0]) && calls[k][1] !== 'Pass'
        && (readsAs(calls, k) === s || callShows(calls, k).has(s))) { ourEarlier = true; break; }
    }
    if (!ourEarlier) {
      const pSuits: string[] = [];
      for (let k = 0; k < i; k++) {
        if (calls[k][0] === PARTNERS[who] && parseBid(calls[k][1])) {
          const x = readsAs(calls, k);
          if (isSuit(x) && x !== s) pSuits.push(x);
        }
      }
      const openedMinor = named === theirs[0] && (calls[named][1] === '1C' || calls[named][1] === '1D');
      return pSuits.length && !openedMinor ? pSuits[0] : s;
    }
  }
  return s;
}

function doubledBy(seat: Seat, auction: AuctionState): boolean {
  return auction.calls.some(([who, call]) => who === seat && call === 'X');
}

function theirSuit(player: Seat, auction: AuctionState): string | null {
  const partner = PARTNERS[player];
  for (let i = auction.calls.length - 1; i >= 0; i--) {
    const [who, call] = auction.calls[i];
    const parsed = parseBid(call);
    if (parsed && who !== player && who !== partner) return parsed[1];
  }
  return null;
}

function firstNamer(auction: AuctionState, strain: string): Seat | null {
  for (let k = 0; k < auction.calls.length; k++) {
    const [who, call] = auction.calls[k];
    if (parseBid(call) && readsAs(auction.calls, k) === strain) return who;
  }
  return null;
}

function isCuebid(player: Seat, auction: AuctionState, strain: string): boolean {
  const namer = firstNamer(auction, strain);
  return namer !== null && namer !== player && namer !== PARTNERS[player]
    && !ourSuitAfterArtificial(player, auction, strain);
}

function partnerPromise(player: Seat, partner: Seat, auction: AuctionState, strain: string): number {
  const mine = bidsBy(player, auction);
  const theirs = bidsBy(partner, auction);
  if (!theirs.length) return doubledBy(partner, auction) ? PROMISE_DOUBLED : PROMISE_OPENED;
  if (doubledBy(player, auction) && !mine.length) return PROMISE_ADVANCED;
  const namedHere = theirs.filter((b) => b[1] === strain);
  if (!namedHere.length) return PROMISE_RESPONDED_1;
  const introduced = namedHere[0][0];
  const opened = !mine.length || theirs[0][0] <= mine[0][0];
  if (firstNamer(auction, strain) === player) {
    return introduced >= 3 ? PROMISE_JUMP_RAISED : PROMISE_RAISED;
  }
  if (opened && theirs[0][1] === strain) return PROMISE_OPENED;
  return introduced >= 2 ? PROMISE_TWO_OVER_ONE : PROMISE_RESPONDED_1;
}

function isTwoOverOne(responder: string, opener: string): boolean {
  if (!isSuit(responder) || !isSuit(opener)) return false;
  return suitIndex(responder) < suitIndex(opener);
}

function gameCall(strain: string, legal: string[]): string | null {
  if (strain === 'H' || strain === 'S') {
    const call = `4${strain}`;
    return legal.includes(call) ? call : null;
  }
  return null;
}

// No slam bidding here, so partner's game is never raised while it is still
// the highest bid (ai.py).
export const PARTNERS_GAME_STANDS = true;

function gameLevel(strain: string): number {
  return strain === 'H' || strain === 'S' ? 4 : strain === 'NT' ? 3 : 5;
}

function cheapest(strain: string, level: number, legal: string[]): string | null {
  for (let lvl = level; lvl < 8; lvl++) {
    const call = `${lvl}${strain}`;
    if (legal.includes(call)) return call;
  }
  return null;
}

const levelOf = (call: string) => parseBid(call)![0];
const trunc = Math.trunc; // Python int() on a float

function points(groups: Groups): number {
  let high = 0;
  let length = 0;
  for (const s of SUITS) {
    for (const c of groups[s]) high += HCP[c.rank] ?? 0;
    length += Math.max(0, groups[s].length - 4);
  }
  const shape = SUITS.map((s) => groups[s].length).sort((a, b) => b - a).join(',');
  return high + length + (shape === '4,3,3,3' ? -1 : 0);
}

/** Shortness once a fit is agreed: a void adds SHORT_VOID_TRICKS, a singleton
 *  SHORT_SINGLETON_TRICKS, for the shortest side suit (see ai.py). */
export const SHORT_VOID_TRICKS = 5.0;
export const SHORT_SINGLETON_TRICKS = 1.0;

function withShortness(combined: number, groups: Groups, trump: Suit): number {
  if (groups[trump].length < SUPPORT_LENGTH) return combined;
  const shortest = Math.min(...SUITS.filter((s) => s !== trump).map((s) => groups[s].length));
  return combined + (shortest === 0 ? SHORT_VOID_TRICKS : shortest === 1 ? SHORT_SINGLETON_TRICKS : 0.0);
}

/** Our agreed suit bid while they hold the contract carries the alert GIB's
 *  Law of Total Tricks gives the same call (see ai.py, _contest_alert). */
function contestAlert(player: Seat, auction: AuctionState, call: string, why: string): string {
  const hb = auction.highestBid;
  const bid = parseBid(call);
  const s = bid ? bid[1] : null;
  if (!LOTT || hb === null || s === null || !isSuit(s) || auction.doubled !== 'None'
    || PARTNERSHIP[hb[2]] === PARTNERSHIP[player]) return why;
  const mine = bidsBy(player, auction, true).some(([, strain]) => strain === s);
  if (!mine && supportXRaise(auction.calls, player, s)) return supportXRaiseAlert(s as Suit);
  return nameTheSuit(call, mine ? LOTT_ALERT : raiseAlert(s as Suit, LOTT_ALERT));
}

function place(strain: string, combined: number, legal: string[]): Decision {
  if (combined >= GAME_TRICKS) {
    const game = gameCall(strain, legal);
    if (game) return [game, `${SUPPORT_LENGTH}+ ${SUIT_SYM[strain]} support, game values.`];
  }
  const ceiling = Math.max(1, trunc(combined) - 6);
  const call = cheapest(strain, PARTSCORE_LEVEL, legal);
  if (call && levelOf(call) <= Math.max(ceiling, PARTSCORE_LEVEL)) {
    return [call, `${SUPPORT_LENGTH}+ ${SUIT_SYM[strain]} support, limited.`];
  }
  return ['Pass', 'No extra values.'];
}

/** What a one-level opening SHOWS: a major five, a minor three -- the same
 *  for every hand, so the alert cannot read the minor lengths out. */
function oneLevelOpeningAlert(suit: Suit): string {
  const shown = suit === 'H' || suit === 'S' ? OPEN_SUIT_LENGTH : 3;
  return `${shown}+ ${SUIT_SYM[suit]}, ${OPEN_POINTS}+ points.`;
}

function openingBid(ev: HandEval, groups: Groups, bestSuit: Suit, bestLen: number, legal: string[],
  fourthSeat = false): Decision {
  const pts = points(groups);
  const strong = ev.total_pts >= OPEN_TRICKS && pts >= OPEN_POINTS;
  if (fourthSeat && FOURTH_TWO_POINTS_LOW <= pts && pts < FOURTH_TWO_POINTS_HIGH
    && bestLen >= PREEMPT_LENGTH && legal.includes(`2${bestSuit}`)) {
    return [`2${bestSuit}`,
      `${PREEMPT_LENGTH}+ ${SUIT_SYM[bestSuit]}, ${FOURTH_TWO_POINTS_LOW}-${FOURTH_TWO_POINTS_HIGH - 1} points. Fourth seat.`];
  }
  if (strong && bestLen >= OPEN_SUIT_LENGTH && legal.includes(`1${bestSuit}`)) {
    return [`1${bestSuit}`, oneLevelOpeningAlert(bestSuit)];
  }
  if (PREEMPT_POINTS_LOW <= pts && pts < PREEMPT_POINTS_HIGH && !fourthSeat) {
    if (bestLen >= PREEMPT_LENGTH_3 && legal.includes(`3${bestSuit}`)) {
      return [`3${bestSuit}`,
        `${PREEMPT_LENGTH_3}+ ${SUIT_SYM[bestSuit]}, ${PREEMPT_POINTS_LOW}-10 points. Pre-emptive.`];
    }
    if (bestLen >= PREEMPT_LENGTH && legal.includes(`2${bestSuit}`)) {
      return [`2${bestSuit}`,
        `${PREEMPT_LENGTH}+ ${SUIT_SYM[bestSuit]}, ${PREEMPT_POINTS_LOW}-10 points. Pre-emptive.`];
    }
  }
  if (strong) {
    const clubs = groups.C.length;
    const diamonds = groups.D.length;
    if (clubs >= 3 || diamonds >= 3) {
      const suit: Suit = clubs > diamonds || (clubs === 3 && diamonds === 3) ? 'C' : 'D';
      if (legal.includes(`1${suit}`)) return [`1${suit}`, oneLevelOpeningAlert(suit)];
    }
  }
  if (pts < OPEN_POINTS) return ['Pass', `Fewer than ${OPEN_POINTS} points.`];
  return ['Pass', 'No suit worth opening.'];
}

function takeoutDouble(player: Seat, auction: AuctionState, groups: Groups, pts: number,
  legal: string[]): Decision | null {
  if (!legal.includes('X')) return null;
  const theirs = theirSuit(player, auction);
  if (!isSuit(theirs)) return null;
  if (groups[theirs].length > TAKEOUT_MAX_THEIRS) return null;
  if (SUITS.some((s) => s !== theirs && groups[s].length < TAKEOUT_MIN_ELSEWHERE)) return null;
  let theirLevel = 1;
  let any = false;
  for (const [who, c] of auction.calls) {
    const parsed = parseBid(c);
    if (parsed && who !== player && who !== PARTNERS[player]) {
      theirLevel = any ? Math.max(theirLevel, parsed[0]) : parsed[0];
      any = true;
    }
  }
  const need = theirLevel <= 1 ? TAKEOUT_POINTS_1 : TAKEOUT_POINTS_2;
  if (pts < need) return null;
  return ['X', `${need}+ points, ${TAKEOUT_MAX_THEIRS} or fewer ${SUIT_SYM[theirs]}. Takeout: bid your best suit.`];
}

function advanceDouble(player: Seat, auction: AuctionState, ev: HandEval, groups: Groups,
  legal: string[]): Decision {
  const theirs = theirSuit(player, auction);
  const pts = points(groups);
  let candidates = SUITS.filter((s) => s !== theirs);
  let named = new Set<string>();
  if (ADVANCE_NOT_THEIRS) {
    const partner = PARTNERS[player];
    named = new Set(auction.calls
      .filter(([who, c]) => parseBid(c) && who !== player && who !== partner)
      .map(([, c]) => parseBid(c)![1]));
    const free = candidates.filter((s) => !named.has(s));
    if (free.length) candidates = free;
  }
  const best = maxBy(candidates, (s) => [groups[s].length, ev.suit_pts[s], suitIndex(s)]);
  const combined = ev.suit_pts[best] + PROMISE_DOUBLED;
  const ceiling = Math.max(1, trunc(combined) - 6);
  const strong = pts >= ADVANCE_JUMP_POINTS;
  const start = 1 + (strong ? 1 : 0);
  const lowest = cheapest(best, 1, legal);
  // What the answer SHOWS, never what the hand holds: 8+ only when it jumps.
  const answer = (c: string): string => {
    const sym = SUIT_SYM[parseBid(c)![1] as Suit];
    return c !== lowest
      ? `${ADVANCE_JUMP_POINTS}+ points, longest suit, ${sym}. Answering the double.`
      : `Longest suit other than theirs, ${sym}. Answering the double.`;
  };

  const game = advanceGame(theirs, groups, pts, legal, ADVANCE_GAME_NOT_THEIRS ? named : new Set());
  if (game) return game;
  if (ADVANCE_FIVE_PASS && lowest && levelOf(lowest) >= 5 && groups[best].length < ADVANCE_FIVE_LEN
    && theirs !== null && isSuit(theirs) && groups[theirs as Suit].length >= ADVANCE_FIVE_THEIRS) {
    return ['Pass', ADVANCE_FIVE_ALERT];
  }
  let call = cheapest(best, start, legal);
  if (call && levelOf(call) <= Math.max(ceiling, PARTSCORE_LEVEL)) return [call, answer(call)];
  call = lowest;
  if (call && strong) return [call, answer(call)];
  if (call) return [call, answer(call)];
  return ['Pass', 'No legal suit to answer the double.'];
}

/** `named`: every strain they bid (ADVANCE_NOT_THEIRS): 2♥ P 3♦ X P never answers 4♥ (see ai.py). */
function advanceGame(theirs: string | null, groups: Groups, pts: number,
  legal: string[], named: ReadonlySet<string> = new Set()): Decision | null {
  if (ADVANCE_GAME_POINTS === null || pts < ADVANCE_GAME_POINTS) return null;
  const majors = (['S', 'H'] as Suit[]).filter((s) => s !== theirs && !named.has(s)
    && groups[s].length >= ADVANCE_GAME_LEN);
  if (!majors.length) return null;
  // Longer major; spades on a tie (the Python's max over [S, H]).
  const m = majors.length === 2 && groups.H.length > groups.S.length ? 'H' : majors[0];
  // Only where the cheapest answer is the three level (3♠ X P: 4♥ is cheapest).
  if (cheapest(m, 1, legal) !== `3${m}` || !legal.includes(`4${m}`)) return null;
  return [`4${m}`, `${ADVANCE_GAME_POINTS}+ points, ${ADVANCE_GAME_LEN}+ ${SUIT_SYM[m]}. Game over the double.`];
}

function rebidAlone(player: Seat, auction: AuctionState, ev: HandEval, groups: Groups,
  legal: string[]): Decision {
  const mine = bidsBy(player, auction);
  if (ARTIFICIAL_READ && (!mine.length || !isSuit(mine[0][1]))) {
    // My bids showed no suit of their own (Michaels, Cappelletti).
    return ['Pass', 'Already described.'];
  }
  const myFirst = mine[0][1] as Suit;
  const pts = points(groups);
  const held = groups[myFirst].length;
  if (held >= REBID_LENGTH || (pts >= REBID_MINIMUM && held >= OPEN_SUIT_LENGTH)) {
    const combined = ev.suit_pts[myFirst] + PROMISE_RESPONDED_1;
    const ceiling = Math.max(1, trunc(combined) - 6);
    const call = cheapest(myFirst, PARTSCORE_LEVEL, legal);
    const level = call ? levelOf(call) : 0;
    const longOnly = REBID_ALONE_SIX_FROM !== null && level >= REBID_ALONE_SIX_FROM;
    if (call && longOnly && held < REBID_LENGTH) {
      return ['Pass', 'Partner has passed; not enough to bid again alone.'];
    }
    if (call && longOnly && REBID_ALONE_THREE && level >= 3 && held < REBID_ALONE_THREE[0]
        && hcp(SUITS.flatMap((s) => groups[s])) < REBID_ALONE_THREE[1]) {
      return ['Pass', 'Partner has passed; not enough to bid again alone.'];
    }
    if (call && longOnly && level <= ceiling) {
      return [call, `${REBID_LENGTH}+ ${SUIT_SYM[myFirst]}. Rebidding my own suit.`];
    }
    if (call && levelOf(call) <= ceiling) {
      // One text for both reasons it fires; only their common floor is quoted.
      return [call, `${OPEN_SUIT_LENGTH}+ ${SUIT_SYM[myFirst]}. Rebidding my own suit.`];
    }
  }
  return ['Pass', 'Partner has passed; not enough to bid again alone.'];
}

// The alert for my first suit bid over partner's cuebid when I had bid nothing.
export const CUEBID_NO_SUIT_ALERT = "My longest suit, over partner's cuebid.";

function response(player: Seat, partner: Seat, auction: AuctionState, ev: HandEval,
  groups: Groups, bestSuit: Suit, bestLen: number, legal: string[]): Decision {
  let theirs = bidsBy(partner, auction);
  if (!theirs.length) theirs = bidsBy(partner, auction, true);
  const [pLevel, pStrain] = theirs[theirs.length - 1];

  if (!isSuit(pStrain)) {
    if (bestLen >= OPEN_SUIT_LENGTH) {
      const call = cheapest(bestSuit, pLevel, legal);
      if (call && levelOf(call) <= PARTSCORE_LEVEL + 1) {
        return [call, `${OPEN_SUIT_LENGTH}+ ${SUIT_SYM[bestSuit]}. Taking it out of notrump.`];
      }
    }
    return ['Pass', 'Nothing to show over notrump.'];
  }

  const held = groups[pStrain].length;

  if (isCuebid(player, auction, pStrain)) {
    const mineNamed = bidsBy(player, auction);
    const agreed = (mineNamed.length ? mineNamed[0][1] : bestSuit) as Suit;
    const [call, why] = place(agreed, ev.suit_pts[agreed] + PROMISE_CUEBID, legal);
    if (call === 'Pass') return [call, why];
    // No suit of mine to bid "again": see ai.py CUEBID_NO_SUIT_ALERT.
    if (!mineNamed.length) return [call, CUEBID_NO_SUIT_ALERT];
    return [call, `${SUIT_SYM[agreed]} again over the cuebid. Partner showed support, not their suit.`];
  }

  if (held >= SUPPORT_LENGTH) {
    // The AI does not cuebid here; measured at -4.1 head to head. See ai.py.
    const combined = withShortness(
      ev.suit_pts[pStrain] + partnerPromise(player, partner, auction, pStrain), groups, pStrain as Suit);
    const pts = points(groups);
    if (combined >= GAME_TRICKS) {
      const game = gameCall(pStrain, legal);
      if (game) return [game, `${SUPPORT_LENGTH}+ ${SUIT_SYM[pStrain]} support, game values.`];
    }
    const ceiling = Math.max(1, trunc(combined) - 6);
    if (ev.total_pts >= JUMP_RAISE_TRICKS && pts >= JUMP_RAISE_POINTS
      && ceiling >= PARTSCORE_LEVEL + 1) {
      const jump = cheapest(pStrain, PARTSCORE_LEVEL + 1, legal);
      // Only a JUMP is a jump raise (see ai.py).
      if (jump && levelOf(jump) <= ceiling && jump !== cheapest(pStrain, PARTSCORE_LEVEL, legal)) {
        return [jump, `${SUPPORT_LENGTH}+ ${SUIT_SYM[pStrain]} support, ${JUMP_RAISE_POINTS}+ points. Invitational.`];
      }
    }
    if (pts < RAISE_POINTS) return ['Pass', `Fewer than ${RAISE_POINTS} points.`];
    const [call, why] = place(pStrain, combined, legal);
    return call !== 'Pass'
      ? [call, `${SUPPORT_LENGTH}+ ${SUIT_SYM[pStrain]} support, ${RAISE_POINTS}+ points. Limited.`]
      : [call, why];
  }

  if (bestLen >= OPEN_SUIT_LENGTH) {
    const pts = points(groups);
    const one = cheapest(bestSuit, 1, legal);
    if (one && levelOf(one) === 1 && pts >= RESPONSE_POINTS_SHOWN) {
      return [one, `${OPEN_SUIT_LENGTH}+ ${SUIT_SYM[bestSuit]}, ${RESPONSE_POINTS_SHOWN}+ points.`];
    }
    // In competition a 2/1 and a free bid can be the same call: quote what both share.
    const contested = auction.calls.some(
      ([who, c]) => who !== player && who !== partner && parseBid(c) !== null);
    const ambiguous = contested && isTwoOverOne(bestSuit, pStrain);
    const either = `${OPEN_SUIT_LENGTH}+ ${SUIT_SYM[bestSuit]}, ${FREE_BID_POINTS}+ points.`;
    if (isTwoOverOne(bestSuit, pStrain) && ev.total_pts >= TWO_OVER_ONE_TRICKS
      && pts >= TWO_OVER_ONE_POINTS) {
      const two = cheapest(bestSuit, 2, legal);
      if (two && levelOf(two) === 2) {
        return [two, ambiguous ? either
          : `${OPEN_SUIT_LENGTH}+ ${SUIT_SYM[bestSuit]}, ${TWO_OVER_ONE_POINTS}+ points. Forcing.`];
      }
    }
    if (contested && bestLen >= FREE_BID_LENGTH && pts >= FREE_BID_POINTS) {
      const promise = preemptIndex(partner, auction) !== null ? PROMISE_PREEMPT : PROMISE_OPENED;
      const [call] = place(bestSuit, ev.suit_pts[bestSuit] + promise, legal);
      if (call !== 'Pass') {
        return [call, ambiguous ? either
          : `${FREE_BID_LENGTH}+ ${SUIT_SYM[bestSuit]}, ${FREE_BID_POINTS}+ points. Free bid.`];
      }
    }
  }

  if (bestLen >= OPEN_SUIT_LENGTH) {
    return ['Pass', 'Not enough to introduce a new suit at this level.'];
  }
  return ['Pass', `Fewer than ${SUPPORT_LENGTH} ${SUIT_SYM[pStrain]} and no five-card suit.`];
}

/** Partner opened one of a minor and has not bid it again: three or four,
 *  so three of mine need not be a fit (the user's board, 2026-11-04: 1D P 1S
 *  X P 2C 2D on QT853 A863 Q72 T). Raise with exactly three only holding a
 *  side singleton or void. See ai.py. */
export const MINOR_RAISE_SHORT = true;

function thinMinorRaise(partner: Seat, auction: AuctionState, groups: Groups, strain: Suit): boolean {
  if (!MINOR_RAISE_SHORT || (strain !== 'C' && strain !== 'D') || groups[strain].length !== SUPPORT_LENGTH) {
    return false;
  }
  const bids = bidsBy(partner, auction);
  if (bids.length !== 1 || bids[0][0] !== 1 || bids[0][1] !== strain
      || firstNamer(auction, strain) !== partner) return false;
  const first = auction.calls.find(([, c]) => c !== 'Pass');
  if (!first || first[0] !== partner) return false;
  return Math.min(...SUITS.filter(s => s !== strain).map(s => groups[s].length)) > 1;
}

/** Partner has raised the suit I bid first (the user's boards, 2026-11-01):
 *  the suit is agreed. With the opponents silent since partner's raise our
 *  side holds the contract, so the only call worth making is game; over
 *  their bid, compete no higher than the count. See ai.py. */
export const OWN_SUIT_RAISED = true;
const RAISE_STANDS = "Partner's raise stands.";

function ownSuitRaised(player: Seat, partner: Seat, auction: AuctionState, ev: HandEval,
  groups: Groups, suit: Suit, legal: string[]): Decision {
  const combined = withShortness(
    ev.suit_pts[suit] + partnerPromise(player, partner, auction, suit), groups, suit);
  const [call, why] = place(suit, combined, legal);
  if (call === 'Pass') return [call, why];
  const hb = auction.highestBid;
  if (hb && hb[2] === partner && !isGameBid(call)) return ['Pass', RAISE_STANDS];
  return [call, contestAlert(player, auction, call, `${SUIT_SYM[suit]} agreed. No extra values shown.`)];
}

/** Partner chose one of the two suits my Michaels or Unusual 2NT showed
 *  (the user's deal, 2026-11-03): a preference, often two cards, so partner
 *  places the contract. Opponents silent: pass unless TWO_SUITER_RAISE_HCP
 *  bids game; over their bid, compete reading partner as an advancer. See ai.py. */
export const TWO_SUITER_CHOICE = true;
export const TWO_SUITER_RAISE_HCP = 17;
export const TWO_SUITER_CHOICE_COMPETE = true;
const CHOICE_STANDS = "Partner's choice stands.";
/** Extra shape ("6-5, come alive"): with TWO_SUITER_SHAPE_LEN cards in the two
 *  suits, 'invite' raises partner's choice a level, 'game' bids 4M. See ai.py. */
export const TWO_SUITER_SHAPE: 'invite' | 'game' | null = 'invite';
export const TWO_SUITER_SHAPE_LEN = 11;
/** ...and after their double of partner's choice too (off: pass, let them pay). */
export const TWO_SUITER_SHAPE_DOUBLED = false;
/** Advancer accepts the invite with this many HCP, two fewer with four trumps. */
export const TWO_SUITER_ACCEPT_HCP = 8;
/** After Cappelletti over their 1NT and partner's choice, the raise invites
 *  with CAPPELLETTI_INVITE_HCP+ or extra shape, never game alone; advancer
 *  accepts with CAPPELLETTI_ACCEPT_HCP, two fewer with four trumps. See ai.py. */
export const CAPPELLETTI_INVITE_HCP: number | null = 15;
export const CAPPELLETTI_ACCEPT_HCP = 10;

function ourTwoSuits(player: Seat, auction: AuctionState, cards: Card[],
  strain: string): [[Suit, Suit | null] | null, boolean] {
  let two = ourTwoSuiter(new Ctx(player, cards, auction));
  let overNt = false;
  if (!two && ARTIFICIAL_READ) {
    const k = auction.calls.findIndex(([w, c]) => w === player && c !== 'Pass');
    const shows = k >= 0 ? [...callShows(auction.calls, k)].sort() as Suit[] : [];
    if (shows.length === 2) { two = [shows[0], shows[1]]; overNt = true; }
    else if (shows.length === 1 && (auction.calls[k][1] === '2H' || auction.calls[k][1] === '2S')) {
      two = [shows[0], null]; overNt = true;
    }
  }
  if (two && two[1] === null && ARTIFICIAL_READ) {
    two = [two[0], strain === 'C' || strain === 'D' ? strain : null];
  }
  return [two, overNt];
}

function twoSuiterChoice(player: Seat, partner: Seat, auction: AuctionState, groups: Groups,
  strain: string, legal: string[]): Decision | null {
  const cards = SUITS.flatMap((s) => groups[s]);
  const [two, overNt] = ourTwoSuits(player, auction, cards, strain);
  if (!two || !isSuit(strain) || !two.includes(strain as Suit)
    || firstNamer(auction, strain) !== partner) return null;
  const hb = auction.highestBid;
  if (hb && hb[2] === partner && overNt && CAPPELLETTI_INVITE_HCP !== null) {
    const shape = two.reduce((n, x) => n + (x
      ? groups[x].length : Math.max(groups.C.length, groups.D.length)), 0);
    if (hcp(cards) >= CAPPELLETTI_INVITE_HCP || shape >= TWO_SUITER_SHAPE_LEN) {
      const level = hb[0] + 1;
      const call = `${level}${strain}`;
      if (legal.includes(call) && level < (strain === 'H' || strain === 'S' ? 4 : 5)) {
        return [call, `${SUPPORT_LENGTH}+ ${SUIT_SYM[strain]} support, extra values or shape. Invites.`];
      }
    }
    return ['Pass', CHOICE_STANDS];
  }
  if (hb && hb[2] === partner) {
    if (hcp(cards) >= TWO_SUITER_RAISE_HCP) {
      const game = gameCall(strain, legal);
      if (game) return [game, `${SUPPORT_LENGTH}+ ${SUIT_SYM[strain]} support, game values.`];
    }
    const shape = two.reduce((n, x) => n + (x
      ? groups[x].length : Math.max(groups.C.length, groups.D.length)), 0);
    if (TWO_SUITER_SHAPE && shape >= TWO_SUITER_SHAPE_LEN
      && (TWO_SUITER_SHAPE_DOUBLED || auction.doubled === 'None')) {
      if (TWO_SUITER_SHAPE === 'game') {
        const game = gameCall(strain, legal);
        if (game) return [game, `${SUPPORT_LENGTH}+ ${SUIT_SYM[strain]} support, extra shape.`];
      } else {
        const level = hb[0] + 1;
        const call = `${level}${strain}`;
        if (legal.includes(call) && level <= (strain === 'H' || strain === 'S' ? 4 : 5)) {
          return [call, `${SUPPORT_LENGTH}+ ${SUIT_SYM[strain]} support, extra shape. Invites.`];
        }
      }
    }
    return ['Pass', CHOICE_STANDS];
  }
  if (!TWO_SUITER_CHOICE_COMPETE) return null;
  const ev = evalHandSh(cards);
  const combined = withShortness(ev.suit_pts[strain as Suit] + PROMISE_ADVANCED, groups, strain as Suit);
  const [call, why] = place(strain, combined, legal);
  if (call === 'Pass' && TWO_SUITER_FIT_COMPETE && groups[strain as Suit].length >= 5
    && choiceShowsFit(partner, auction, strain) && hb) {
    const level = STRAIN_ORDER.indexOf(hb[1]) >= STRAIN_ORDER.indexOf(strain) ? hb[0] + 1 : hb[0];
    const bid = `${level}${strain}`;
    if (legal.includes(bid) && level <= (strain === 'H' || strain === 'S' ? 4 : 5)) {
      return [bid, contestAlert(player, auction, bid,
        `5+ ${SUIT_SYM[strain]}, a known fit. Competing.`)];
    }
  }
  return call !== 'Pass'
    ? [call, contestAlert(player, auction, call,
      `${SUPPORT_LENGTH}+ ${SUIT_SYM[strain]} support, agreeing the suit.`)]
    : [call, why];
}

/** Over their bid after partner's choice, 5+ cards compete one level higher
 *  when partner's choice was free or a jump (the Law of Total Tricks). See ai.py. */
export const TWO_SUITER_FIT_COMPETE = true;
const STRAIN_ORDER = ['C', 'D', 'H', 'S', 'NT'];

function choiceShowsFit(partner: Seat, auction: AuctionState, strain: string): boolean {
  const calls = auction.calls;
  const i = calls.findIndex(([who, c]) =>
    who === partner && c !== 'Pass' && c !== 'X' && c !== 'XX' && c.slice(1) === strain);
  if (i < 0) return false;
  if (i > 0 && calls[i - 1][1] !== 'Pass') return true;
  const prior = calls.slice(0, i).map(([, c]) => c).filter((c) => c !== 'Pass' && c !== 'X' && c !== 'XX');
  if (!prior.length) return false;
  const last = prior[prior.length - 1];
  const lv = Number(last[0]);
  const cheapest = STRAIN_ORDER.indexOf(last.slice(1)) >= STRAIN_ORDER.indexOf(strain) ? lv + 1 : lv;
  return Number(calls[i][1][0]) > cheapest;
}

function shapeInviteAnswer(player: Seat, partner: Seat, auction: AuctionState, groups: Groups,
  strain: string, legal: string[]): Decision | null {
  const cards = SUITS.flatMap((s) => groups[s]);
  const [two, overNt] = ourTwoSuits(partner, auction, cards, strain);
  const hb = auction.highestBid;
  if (!two || !isSuit(strain) || !two.includes(strain as Suit) || !hb || hb[2] !== partner
    || hb[1] !== strain) return null;
  if (firstNamer(auction, strain) !== player) return null;
  const accept = overNt && CAPPELLETTI_INVITE_HCP !== null ? CAPPELLETTI_ACCEPT_HCP : TWO_SUITER_ACCEPT_HCP;
  const need = accept - (groups[strain as Suit].length >= 4 ? 2 : 0);
  if (hcp(cards) >= need) {
    const game = gameCall(strain, legal);
    if (game) return [game, 'Accepts the invitation.'];
  }
  return ['Pass', 'Declines the invitation.'];
}

function rebid(player: Seat, partner: Seat, auction: AuctionState, ev: HandEval,
  groups: Groups, bestSuit: Suit, bestLen: number, legal: string[]): Decision {
  const mine = bidsBy(player, auction);
  const theirs = bidsBy(partner, auction);
  if (ARTIFICIAL_READ && theirs.length && !mine.length && TWO_SUITER_CHOICE) {
    // My only bids showed two suits: partner's bid is a choice between them.
    const choice = twoSuiterChoice(player, partner, auction, groups, theirs[theirs.length - 1][1], legal);
    if (choice) return choice;
  }
  if (!mine.length || !theirs.length) return ['Pass', 'Pass.'];
  const pStrain = theirs[theirs.length - 1][1];
  const myFirst = mine[0][1] as Suit;

  if (isCuebid(player, auction, pStrain)) {
    const [call, why] = place(myFirst, ev.suit_pts[myFirst] + PROMISE_CUEBID, legal);
    return call !== 'Pass'
      ? [call, `${SUIT_SYM[myFirst]} again over the cuebid. Partner showed support, not their suit.`]
      : [call, why];
  }

  if (TWO_SUITER_SHAPE === 'invite' && pStrain === myFirst) {
    const answer = shapeInviteAnswer(player, partner, auction, groups, pStrain, legal);
    if (answer) return answer;
  }

  if (OWN_SUIT_RAISED && pStrain === myFirst && firstNamer(auction, pStrain) === player) {
    return ownSuitRaised(player, partner, auction, ev, groups, myFirst, legal);
  }

  if (TWO_SUITER_CHOICE) {
    const choice = twoSuiterChoice(player, partner, auction, groups, pStrain, legal);
    if (choice) return choice;
  }

  if (OPENER_TWO_SUITS) {
    const back = backToOpeningSuit(partner, auction, groups, pStrain, legal);
    if (back && !ownLongSuitBids(mine, ev, bestSuit, bestLen, legal)) return back;
  }

  if (isSuit(pStrain) && groups[pStrain].length >= SUPPORT_LENGTH
      && !thinMinorRaise(partner, auction, groups, pStrain)) {
    const combined = withShortness(
      ev.suit_pts[pStrain] + partnerPromise(player, partner, auction, pStrain), groups, pStrain as Suit);
    const [call, why] = place(pStrain, combined, legal);
    if (call === 'Pass') return [call, why];
    if (SUPPORT_XX && auction.doubled === 'X' && parseBid(call)?.[1] === pStrain
      && supportXRaise(auction.calls, player, pStrain)) {
      return [call, supportXRaiseAlert(pStrain as Suit)];
    }
    return [call, contestAlert(player, auction, call,
      `${SUPPORT_LENGTH}+ ${SUIT_SYM[pStrain]} support, agreeing the suit.`)];
  }

  if (pStrain === myFirst) {
    const combined = withShortness(
      ev.suit_pts[myFirst] + partnerPromise(player, partner, auction, myFirst), groups, myFirst);
    const [call, why] = place(myFirst, combined, legal);
    return call !== 'Pass'
      ? [call, contestAlert(player, auction, call, `${SUIT_SYM[myFirst]} agreed. No extra values shown.`)]
      : [call, why];
  }

  if (bestLen >= OPEN_SUIT_LENGTH + 1) {
    const [call, why] = place(bestSuit, ev.suit_pts[bestSuit] + rebidPromise(partner, auction), legal);
    if (call === 'Pass') return [call, why];
    if (OPENER_TWO_SUITS && mine.every(([, strain]) => strain !== bestSuit)) {
      return [call, newSuitAlert(player, auction, bestSuit)];
    }
    return [call, `6+ ${SUIT_SYM[bestSuit]}, rebidding the suit.`];
  }
  return ['Pass', 'No fit, nothing more to show.'];
}

/** Opener names a new suit after opening one of a suit (the user's board,
 *  2026-11-12: P 1♦ (1♥) 1♠ (4♥) 5♣ P): two suits, the opening suit at least
 *  as long, so partner with as many of the first goes back to it at the same
 *  level. See ai.py. */
export const OPENER_TWO_SUITS = true;

function openedOneOf(seat: Seat, auction: AuctionState): Suit | null {
  const first = auction.calls.find(([, call]) => call !== 'Pass');
  if (!first || first[0] !== seat) return null;
  const parsed = parseBid(first[1]);
  return parsed && parsed[0] === 1 && isSuit(parsed[1]) ? parsed[1] as Suit : null;
}

/** What partner's pre-empt promises when this hand rebids its own long suit
 *  (the user's board, 2026-11-21: P 2♦ (2♥) 2♠ (3♦) P (3♥) 4♠, -400): a weak
 *  two read as a one-level response pushed it to game. See ai.py. */
export const REBID_PROMISE_PREEMPT: number | null = 1.0;

function rebidPromise(partner: Seat, auction: AuctionState): number {
  if (REBID_PROMISE_PREEMPT !== null && preemptIndex(partner, auction) !== null) {
    return REBID_PROMISE_PREEMPT;
  }
  return PROMISE_RESPONDED_1;
}

/** Would this hand rebid its own six-card suit instead? Then that comes
 *  first (fresh deal 7,000,475: 1H 2C 2S P 3D P, seven spades, bids 4S). */
function ownLongSuitBids(mine: Bid[], ev: HandEval, bestSuit: Suit, bestLen: number,
  legal: string[]): boolean {
  if (bestLen < OPEN_SUIT_LENGTH + 1 || mine.every(([, strain]) => strain !== bestSuit)) return false;
  return place(bestSuit, ev.suit_pts[bestSuit] + PROMISE_RESPONDED_1, legal)[0] !== 'Pass';
}

function newSuitAlert(player: Seat, auction: AuctionState, suit: Suit): string {
  const opened = openedOneOf(player, auction);
  if (opened && opened !== suit) {
    return `Two suits: 5+ ${SUIT_SYM[suit]}, ${SUIT_SYM[opened]} as long or longer.`;
  }
  return `6+ ${SUIT_SYM[suit]}, a new suit.`;
}

function backToOpeningSuit(partner: Seat, auction: AuctionState, groups: Groups,
  pStrain: string, legal: string[]): Decision | null {
  const opened = openedOneOf(partner, auction);
  const hb = auction.highestBid;
  if (!opened || pStrain === opened || !isSuit(pStrain)
    || !hb || hb[2] !== partner || hb[1] !== pStrain || auction.doubled !== 'None'
    || firstNamer(auction, pStrain) !== partner
    || !prefersOpened(groups, opened, pStrain as Suit)) return null;
  const call = `${hb[0]}${opened}`;
  if (!legal.includes(call)) return null;
  return [call, `Preference to ${SUIT_SYM[opened]}.`];
}

/** As many cards in the opened suit as in the new one, or a doubleton
 *  one short when a major opening promised five (gib FIVE_TWO_PREFERENCE). */
function prefersOpened(groups: Groups, opened: Suit, next: Suit): boolean {
  const a = groups[opened].length, b = groups[next].length;
  if (a >= b) return true;
  return FIVE_TWO_PREFERENCE && (opened === 'H' || opened === 'S') && a >= 2 && a + 1 >= b;
}

/** The call this hand makes, and an alert saying what it shows. */
/** GIB 2/1 is the default system (gib.ts); false plays the previous one. */
export const settingsAi = { useGib: true };

/** Penalty double (the user's rule, 2026-10-24). Where the robot would pass
 *  an opponents' natural suit bid, double it with 5+ trumps, or 4+ trumps at
 *  the three level or higher, when our judgement points -- mine plus the
 *  middle of the range partner's alerts show -- reach PENALTY_JUDGE. See ai.py. */
export const PENALTY_DOUBLE = true;
export const PENALTY_JUDGE = 20;
/** My suit doubled and passed round to me (1D P P 1S X P P): pass, never the
 *  same suit higher (the user's rule, 2026-11-04). See ai.py. */
export const LEFT_IN = true;
const RANGE_RE = /(\d+)-(\d+) (?:HCP|points)/g;
const MIN_RE = /(\d+)\+ (?:HCP|points)/g;
const MAX_RE = /Fewer than (\d+) (?:HCP|points)/g;
/** No penalty double below game once an opponent's alert showed
 *  PENALTY_STRONG+ (a 2NT opening, a strong 2C). See ai.py. */
export const PENALTY_STRONG_STOP = true;
export const PENALTY_STRONG = 20;
/** Trump length counts toward PENALTY_JUDGE: each trump past the length the
 *  double needs adds this many judgement points; null leaves the count
 *  alone. See ai.py. */
export const PENALTY_TRUMP_JP: number | null = 4;
/** Their agreed suit counts toward PENALTY_JUDGE: when both opponents bid it
 *  and their constructive auction reached game (`gameValuesShown`), add this
 *  many judgement points; null leaves the count alone. See ai.py. */
export const PENALTY_FIT_JP: number | null = 4;
/** Their misfit counts toward PENALTY_JUDGE: see PENALTY_MISFIT_JP in ai.py. */
export const PENALTY_MISFIT_JP: number | null = 4;
/** The misfit bonus counts only from this level up; null: every level. See ai.py. */
export const PENALTY_MISFIT_LEVEL: number | null = 3;
/** Separate bars for part scores (below 4H/4S/5C/5D) and for games and
 *  higher; null uses PENALTY_JUDGE for both. See ai.py. */
export const PENALTY_JUDGE_PART: number | null = null;
export const PENALTY_JUDGE_GAME: number | null = 16;
/** A slam bid out of nowhere: their 6- or 7-level suit bid is their side's
 *  only call that isn't a pass, so double with any trump length on the
 *  PENALTY_JUDGE_GAME bar. See ai.py. */
export const SLAM_SHOT_X = true;
/** ...and needs this many judgement points in the doubler's own hand. */
export const SLAM_SHOT_OWN_JP = 8;
export const SLAM_SHOT_ALERT = 'Penalty: their slam came with no auction.';
/** Their 3NT or higher doubled on points: my judgement points plus the middle
 *  of the range partner's alerts showed reach this bar; a partner who showed
 *  no range doesn't count. null turns it off. See ai.py. */
export let NT_PENALTY_X: number | null = 22;
export const NT_PENALTY_ALERT = 'Penalty: our side has shown the values.';
/** For tests: set NT_PENALTY_X. */
export function setNtPenaltyX(v: number | null): void { NT_PENALTY_X = v; }

/** The opponents' bid is at the 6 or 7 level and is the only call their side
 *  has made that isn't a pass (SLAM_SHOT_X). */
function slamFromNowhere(player: Seat, auction: AuctionState): boolean {
  const hb = auction.highestBid;
  const theirs = auction.calls.filter(([w, c]) => w !== player && w !== PARTNERS[player] && c !== 'Pass');
  return hb !== null && hb[0] >= 6 && theirs.length === 1;
}

/** Both opponents bid the suit of `last`, their game, reached
 *  constructively. See `_their_game_fit` in ai.py. */
export function theirGameFit(player: Seat, auction: AuctionState, last: string): boolean {
  const theirs = auction.calls.filter(([w, c]) => w !== player && w !== PARTNERS[player] && c !== 'Pass');
  const suit = parseBid(last)![1];
  const bidders = new Set(theirs.filter(([, c]) => parseBid(c)?.[1] === suit).map(([w]) => w));
  return bidders.size === 2 && gameValuesShown(theirs, last);
}

/** Only one opponent bid `suit`; their partner made a call that isn't a
 *  pass, never bid it or named it in an alert, and made no artificial call or
 *  cuebid of our suit. See `_their_misfit` in ai.py. */
function theirMisfit(player: Seat, auction: AuctionState, alerts: Record<number, string>,
  suit: string): boolean {
  const bids = auction.calls.filter(([w, c]) => w !== player && w !== PARTNERS[player]
    && parseBid(c)?.[1] === suit);
  const bidders = new Set(bids.map(([w]) => w));
  if (bidders.size !== 1) return false;
  const other = PARTNERS[[...bidders][0]];
  const ours = new Set(auction.calls.filter(([w, c]) => (w === player || w === PARTNERS[player]) && parseBid(c))
    .map(([, c]) => parseBid(c)![1]));
  const kind = suit === 'C' || suit === 'D' ? 'minor' : 'major';
  let acted = false;
  for (let i = 0; i < auction.calls.length; i++) {
    const [w, c] = auction.calls[i];
    if (w !== other) continue;
    const text = alerts[i] ?? '';
    if (text.includes(SUIT_SYM[suit]) || text.includes(kind) || text.includes('rtificial')) return false;
    const p = parseBid(c);
    if (p && ours.has(p[1])) return false;
    acted = acted || c !== 'Pass';
  }
  return acted;
}

/** Has an opponent's alert shown PENALTY_STRONG or more points? */
function oppShownStrong(player: Seat, auction: AuctionState, alerts: Record<number, string>): boolean {
  return auction.calls.some(([who], i) => {
    if (who === player || who === PARTNERS[player]) return false;
    const text = alerts[i] ?? '';
    const los = [...text.matchAll(RANGE_RE), ...text.matchAll(MIN_RE)].map((m) => Number(m[1]));
    return los.some((lo) => lo >= PENALTY_STRONG);
  });
}

/** The middle of the point range partner's alerts show. An open range
 *  ("8+ HCP") is taken as seven points wide; no range at all as a third of
 *  the points I don't hold. */
function partnerMiddle(partner: Seat, auction: AuctionState, alerts: Record<number, string>,
  mine: number): number {
  let lo = 0;
  let hi = 40 - mine;
  let shown = false;
  auction.calls.forEach(([who], i) => {
    if (who !== partner) return;
    const text = alerts[i] ?? '';
    for (const m of text.matchAll(RANGE_RE)) {
      lo = Math.max(lo, Number(m[1])); hi = Math.min(hi, Number(m[2])); shown = true;
    }
    for (const m of text.matchAll(MIN_RE)) { lo = Math.max(lo, Number(m[1])); shown = true; }
    for (const m of text.matchAll(MAX_RE)) { hi = Math.min(hi, Number(m[1]) - 1); shown = true; }
  });
  if (!shown) return (40 - mine) / 3;
  if (hi === 40 - mine && lo > 0) hi = Math.min(hi, lo + 7);
  return (lo + Math.max(lo, hi)) / 2;
}

function penaltyDouble(player: Seat, hand: Card[], auction: AuctionState,
  alerts: Record<number, string>): Decision | null {
  const hb = auction.highestBid;
  if (!hb || hb[2] === player || hb[2] === PARTNERS[player] || auction.doubled !== 'None') return null;
  const [level, suit] = hb;
  if (suit === 'NT' && NT_PENALTY_X !== null && level >= 3) return ntPenaltyDouble(player, hand, auction, alerts);
  if (!(SUITS as readonly string[]).includes(suit) || !auction.legalCalls().includes('X')) return null;
  let at = -1;
  auction.calls.forEach(([, c], i) => {
    const p = parseBid(c);
    if (p && p[0] === level && p[1] === suit) at = i;
  });
  if ((alerts[at] ?? '').toLowerCase().includes('artificial')) return null;
  const n = hand.filter((c) => c.suit === suit).length;
  const need = level <= 2 ? 5 : 4;
  const shot = SLAM_SHOT_X && slamFromNowhere(player, auction);
  if (n < need && !shot) return null;
  if (PENALTY_STRONG_STOP && level < (suit === 'H' || suit === 'S' ? 4 : 5)
    && oppShownStrong(player, auction, alerts)) return null;
  const mine = new Hand(hand).judge;
  if (shot && mine < SLAM_SHOT_OWN_JP) return null;
  let extra = PENALTY_TRUMP_JP ? PENALTY_TRUMP_JP * Math.max(0, n - need) : 0;
  if (PENALTY_FIT_JP && theirGameFit(player, auction, `${level}${suit}`)) extra += PENALTY_FIT_JP;
  if (PENALTY_MISFIT_JP && (PENALTY_MISFIT_LEVEL === null || level >= PENALTY_MISFIT_LEVEL)
    && theirMisfit(player, auction, alerts, suit)) extra += PENALTY_MISFIT_JP;
  const game = level >= (suit === 'H' || suit === 'S' ? 4 : 5);
  const bar = game ? PENALTY_JUDGE_GAME : PENALTY_JUDGE_PART;
  if (mine + extra + partnerMiddle(PARTNERS[player], auction, alerts, mine) < (bar ?? PENALTY_JUDGE)) return null;
  if (!doubleIsFree(auction)) return null;
  if (shot) return ['X', SLAM_SHOT_ALERT];
  return ['X', `Penalty: ${need}+ ${SUIT_SYM[suit]}.`];
}

/** NT_PENALTY_X: their 3NT+ doubled when partner's alerts showed a range
 *  and our judgement points reach the bar. See `_nt_penalty_double` in ai.py. */
function ntPenaltyDouble(player: Seat, hand: Card[], auction: AuctionState,
  alerts: Record<number, string>): Decision | null {
  if (!auction.legalCalls().includes('X')) return null;
  const hb = auction.highestBid!;
  let at = -1;
  auction.calls.forEach(([, c], i) => {
    const p = parseBid(c);
    if (p && p[0] === hb[0] && p[1] === hb[1]) at = i;
  });
  if ((alerts[at] ?? '').toLowerCase().includes('artificial')) return null;
  const partner = PARTNERS[player];
  const shown = auction.calls.some(([w], i) => w === partner
    && (new RegExp(RANGE_RE.source).test(alerts[i] ?? '') || new RegExp(MIN_RE.source).test(alerts[i] ?? '')));
  if (!shown) return null;
  const mine = new Hand(hand).judge;
  if (mine + partnerMiddle(partner, auction, alerts, mine) < NT_PENALTY_X!) return null;
  if (!doubleIsFree(auction)) return null;
  return ['X', NT_PENALTY_ALERT];
}

const FREE = new Map<string, boolean>();
let sampling = false;

/** Does the system leave a double here without a meaning of its own? Where X
 *  is takeout, negative, responsive or another penalty, a penalty double for
 *  some hands would make the same call mean two things. Asked the way the
 *  bidding box asks (meanings.ts), with the penalty double switched off; one
 *  sampled X is enough. See `_double_is_free` in ai.py. */
function doubleIsFree(auction: AuctionState): boolean {
  const key = `${auction.dealer}|${auction.vulnerability}|${auction.calls.map(([, c]) => c).join(' ')}`;
  let free = FREE.get(key);
  if (free === undefined) {
    const here = auction.replay();
    const who = here.currentPlayer();
    const rnd = prng(seedOf(here));
    sampling = true;
    try {
      free = true;
      for (let i = 0; i < SAMPLE_HANDS; i++) {
        if (aiBidExplained(who, sampleHand(rnd), here, {})[0] === 'X') { free = false; break; }
      }
    } finally {
      sampling = false;
    }
    FREE.set(key, free);
  }
  return free;
}

/** Partner's penalty double is the last call made on the current bid. */
function partnerPenaltyStands(player: Seat, auction: AuctionState,
  alerts: Record<number, string>): boolean {
  if (!auction.highestBid || auction.doubled === 'None') return false;
  for (let i = auction.calls.length - 1; i >= 0; i--) {
    const [who, call] = auction.calls[i];
    if (call === 'X') return who === PARTNERS[player] && (alerts[i] ?? '').startsWith('Penalty');
    if (call !== 'Pass' && call !== 'XX') return false;
  }
  return false;
}

/** A pre-emptor has described the hand and does not bid again on their own
 *  (the user's rule, 2026-10-28): after a weak two or a three-level or
 *  higher opening, opener passes unless partner's call is the last one made
 *  and asks for an answer -- a bid below game that is not a raise, from an
 *  unpassed hand, or a double that is not for penalty. The penalty double is
 *  kept, by the user's choice. See ai.py. */
export const PREEMPTOR_PASSES = true;
const PREEMPTED = 'Pre-empted already.';
/** A weak jump overcall is a pre-empt too (the user's boards, 2026-11-01;
 *  expert archives pass after partner's raise 91-98% of the time). See ai.py. */
export const JUMP_OVERCALL_PASSES = true;
/** The jump overcaller passes only once partner has raised the suit. */
export const JUMP_OVERCALL_RAISED_ONLY = true;
/** Their double of partner's asking call does not cancel the question. */
export const PREEMPT_ASK_DOUBLED = true;

/** Where `player` opened the auction with a pre-empt, or null. With
 *  `overcalls`, a weak jump overcall counts as a pre-empt too. */
function preemptIndex(player: Seat, auction: AuctionState,
  overcalls = false): number | null {
  const calls = auction.calls;
  let first = calls.findIndex(([, c]) => c !== 'Pass');
  if (first < 0) return null;
  const opened = calls[first][0] === player;
  if (!opened) {
    const wjo = overcalls && JUMP_OVERCALL_PASSES ? weakJumpOvercall(player, calls) : null;
    if (wjo === null) return null;
    first = wjo;
    const suit = parseBid(calls[first][1])![1];
    if (JUMP_OVERCALL_RAISED_ONLY && !calls.slice(first).some(([w, c]) =>
      w === PARTNERS[player] && parseBid(c)?.[1] === suit)) {
      return null;            // only once partner has raised it: the user's rule
    }
  }
  const opening = parseBid(calls[first][1]);
  if (!opening || opening[0] < 2 || opening[1] === 'NT'
    || calls[first][1] === '2C' || (opened && opening[0] === 2 && first === 3)) {
    // Not a pre-empt; a fourth-seat two-bid is sound. Only an opening is in
    // fourth seat at 3: a jump overcall there is P P 1x 2y. See ai.py.
    return null;
  }
  return first;
}

/** Is this the pre-emptor, and has partner asked for an answer? null when
 *  the player did not pre-empt. */
function preemptorForced(player: Seat, auction: AuctionState,
  alerts: Record<number, string>): boolean | null {
  const calls = auction.calls;
  const first = preemptIndex(player, auction, true);
  if (first === null) return null;
  const opening = parseBid(calls[first][1])!;
  const partner = PARTNERS[player];
  let last = -1;
  for (let i = calls.length - 1; i > first; i--) {
    if (calls[i][1] !== 'Pass') { last = i; break; }
  }
  if (PREEMPT_ASK_DOUBLED && last >= 0 && calls[last][1] === 'X' && calls[last][0] !== partner) {
    // Their double of partner's call leaves partner's question standing.
    const at = last;
    last = -1;
    for (let i = at - 1; i > first; i--) {
      if (calls[i][1] !== 'Pass') { last = i; break; }
    }
  }
  if (last < 0 || calls[last][0] !== partner) return false;
  const call = calls[last][1];
  if (call === 'X') return !(alerts[last] ?? '').startsWith('Penalty');
  const bid = parseBid(call);
  const passed = calls.find(([w]) => w === partner)![1] === 'Pass';
  return Boolean(bid && bid[1] !== opening[1] && !passed
    && (!isGameBid(call) || call === '4NT' || call === '5NT'));
}

function preemptorPasses(player: Seat, hand: Card[], auction: AuctionState,
  alerts: Record<number, string>): Decision | null {
  if (!PREEMPTOR_PASSES || !auction.legalCalls().length) return null;
  if (preemptorForced(player, auction, alerts) !== false) return null;
  if (PENALTY_DOUBLE && !sampling) {
    return penaltyDouble(player, hand, auction, alerts) ?? ['Pass', PREEMPTED];
  }
  return ['Pass', PREEMPTED];
}

/** A lead-directing doubler never bids again; the penalty double is kept.
 *  See ai.py. */
const LEAD_DOUBLED = 'My double showed my suit, for the lead.';

function leadDoublerPasses(player: Seat, hand: Card[], auction: AuctionState,
  alerts: Record<number, string>): Decision | null {
  if (!auction.legalCalls().length || !leadDoubler(player, auction)) return null;
  if (PENALTY_DOUBLE && !sampling) {
    return penaltyDouble(player, hand, auction, alerts) ?? ['Pass', LEAD_DOUBLED];
  }
  return ['Pass', LEAD_DOUBLED];
}

/** `alerts` maps a call's index to the robot's alert for it -- robots' calls
 *  only, as a person's self-alert is free text the robots don't read. The
 *  penalty double reads partner's range from it. */
export function aiBidExplained(player: Seat, hand: Card[], auction: AuctionState,
  alerts?: Record<number, string>): Decision {
  const known = alerts ?? robotAlerts(auction);
  const decision = preemptorPasses(player, hand, auction, known)
    ?? leadDoublerPasses(player, hand, auction, known)
    ?? penaltyOrBase(player, hand, auction, known);
  let capped = competeCap(player, auction, decision);
  capped = stoodPass(player, auction, capped) ?? capped;
  capped = saveDouble(player, auction, capped) ?? capped;
  if (SHOWN_FIRST_AGREED) capped = [capped[0], agreedNotSupport(player, auction, capped[0], capped[1])];
  if (!robotSaid.has(auction)) robotSaid.set(auction, new Map());
  robotSaid.get(auction)!.set(auction.calls.length, capped);
  return capped;
}

/** A raise of a suit I showed first is not support for partner's suit (the
 *  user's board, 2026-11-22: (1NT) P (P) 2♦ (P) 2♥ (P) 3♥ was alerted "3+ ♥
 *  support, agreeing the suit"). Alerts only. See ai.py. */
export const SHOWN_FIRST_AGREED = true;
const SUPPORT_RE = /^\d+\+ ([♠♥♦♣]) support(, agreeing the suit)?/u;
const SYM_SUIT: Record<string, Suit> = { '♠': 'S', '♥': 'H', '♦': 'D', '♣': 'C' };

/** ...and a suit I bid before only as an artificial call is new when I bid
 *  it naturally. See ai.py. */
const REBID_RE = /^(\d+\+ [♠♥♦♣])(, rebidding the suit\.|\. Rebidding my own suit\.)$/u;

function agreedNotSupport(player: Seat, auction: AuctionState, call: string, why: string): string {
  const bid = parseBid(call);
  const r = REBID_RE.exec(why);
  if (r && bid && bidOnlyArtificially(player, auction, bid[1])) return `${r[1]}, a new suit.`;
  const m = SUPPORT_RE.exec(why);
  if (!m || !bid || bid[1] !== SYM_SUIT[m[1]]) return why;
  if (!showedFirst(player, auction, bid[1])) return why;
  const rest = why.slice(m[0].length);
  if (m[2] || rest === '' || rest === '.') {
    // Bidding on over partner's choice or answer shows extras. See ai.py.
    return isGameBid(call) ? `${m[1]} agreed, game values.` : `${m[1]} agreed, extra values. Invites.`;
  }
  return `${m[1]} agreed${rest}`;
}

/** Did a call of mine show `strain`, naming it or not, before partner first bid it? */
function showedFirst(player: Seat, auction: AuctionState, strain: string): boolean {
  const partner = PARTNERS[player];
  const calls = auction.calls;
  let upto = calls.findIndex(([w, c]) => w === partner && parseBid(c)?.[1] === strain);
  if (upto < 0) upto = calls.length;
  return calls.slice(0, upto).some(([w, c], i) => {
    if (w !== player) return false;
    const shown = callShows(calls, i);
    return shown.has(strain) || (parseBid(c)?.[1] === strain && shown.size === 0);
  });
}

/** Have I bid `strain` before, and only as calls that showed other suits? */
function bidOnlyArtificially(player: Seat, auction: AuctionState, strain: string): boolean {
  const calls = auction.calls;
  const mine: number[] = [];
  calls.forEach(([w, c], i) => { if (w === player && parseBid(c)?.[1] === strain) mine.push(i); });
  return mine.length > 0 && mine.every((i) => {
    const shown = callShows(calls, i);
    return shown.size > 0 && !shown.has(strain);
  });
}

/** The suits call i shows without naming them, read from the auction alone:
 *  Cappelletti over their 1NT, Michaels and the unusual 2NT over their
 *  one-level suit, Drury, our negative double of their suit overcall. */
function callShows(calls: [Seat, string][], i: number): Set<string> {
  const [who, call] = calls[i];
  const side = [who, PARTNERS[who]];
  const bids: number[] = [];
  for (let k = 0; k < i; k++) if (calls[k][1] !== 'Pass') bids.push(k);
  if (!bids.length) return new Set();
  const f = bids[0];
  const [opener, opening] = calls[f];
  const open = parseBid(opening);
  if (!side.includes(opener) && bids.length === 1 && (i === f + 1 || i === f + 3)) {
    if (opening === '1NT') {
      const capp: Record<string, string[]> = { '2D': ['H', 'S'], '2H': ['H'], '2S': ['S'], '2NT': ['C', 'D'] };
      return new Set(capp[call] ?? []);
    }
    if (open && open[0] === 1 && (SUITS as readonly string[]).includes(open[1])) {
      const their = open[1];
      if (call === '2NT') return new Set(SUITS.filter((s) => s !== their).slice(0, 2));
      if (call === `2${their}`) {
        return new Set(their === 'C' || their === 'D' ? ['H', 'S'] : [their === 'H' ? 'S' : 'H']);
      }
    }
    return new Set();
  }
  if (call === '2C' && opener === PARTNERS[who] && (opening === '1H' || opening === '1S')
      && bids.length === 1 && i === f + 2 && calls.slice(0, f).some(([w]) => w === who)) {
    return new Set([opening[1]]);                                          // Drury
  }
  if (call === 'X' && opener === PARTNERS[who] && bids.length === 2 && i === bids[1] + 1
      && open && open[0] === 1 && (SUITS as readonly string[]).includes(open[1])) {
    const over = parseBid(calls[bids[1]][1]);
    if (over && !side.includes(calls[bids[1]][0]) && (SUITS as readonly string[]).includes(over[1])) {
      if (MICHAELS_DEFENSE && bids[1] === f + 1 && over[0] === 2 && over[1] === open[1]) {
        return new Set();                                  // values over Michaels, no suit
      }
      const unbid = SUITS.filter((s) => s !== open[1] && s !== over[1]);
      const majors = unbid.filter((s) => s === 'H' || s === 'S');
      return new Set(majors.length ? majors : unbid);
    }
  }
  return new Set();
}

/** A pass over partner's call still stands (the user's rule, 2026-11-28:
 *  every bid reads the whole auction): once I have passed over partner's
 *  latest call and their bid is the contract, a new suit or notrump becomes a
 *  pass ('fit'). See ai.py for the variants and the measurements. */
export const STOOD_PASS: 'pass' | 'raise' | 'two' | 'fit' | null = 'fit';
export const STOOD_FREE_ONLY = true;
export const STOOD_ALERT = "My pass over partner's call stands.";

function stoodOver(player: Seat, auction: AuctionState): boolean {
  const calls = auction.calls;
  const pd = PARTNERS[player];
  let j = -1;
  calls.forEach(([w, c], i) => { if (w === pd && c !== 'Pass') j = i; });
  if (j < 0) return false;
  const mine: number[] = [];
  for (let i = j + 1; i < calls.length; i++) if (calls[i][0] === player) mine.push(i);
  if (!mine.length) return false;
  const hb = auction.highestBid;
  if (!hb || PARTNERSHIP[hb[2]] === PARTNERSHIP[player]) return false;
  if (STOOD_FREE_ONLY) {
    const k = mine[0];
    // Over their bid, not their double: a pass of 1NT (X) limits nothing.
    if (!calls.slice(j + 1, k).some(([w, c]) => w !== player && w !== pd && parseBid(c))) return false;
  }
  return true;
}

function stoodPass(player: Seat, auction: AuctionState, decision: Decision): Decision | null {
  if (STOOD_PASS === null || ['Pass', 'X', 'XX'].includes(decision[0])) return null;
  if (!stoodOver(player, auction)) return null;
  const bid = parseBid(decision[0]);
  if (!bid) return null;
  const legal = auction.legalCalls();
  const side = [player, PARTNERS[player]];
  const isSuit = (SUITS as readonly string[]).includes(bid[1]);
  if ((STOOD_PASS === 'raise' || STOOD_PASS === 'two') && isSuit && bid[0] <= 3) {
    const shown = new Set(auction.calls.map(([w, c], i) =>
      side.includes(w) && parseBid(c) ? readsAs(auction.calls, i) : undefined));
    if (shown.has(bid[1]) && cheapest(bid[1], 1, legal) === decision[0]) return null;
  }
  if (STOOD_PASS === 'fit') {
    // Only a new suit or notrump is blocked: a raise, a competitive rebid of
    // our suit or a cuebid of theirs still shows the fit.
    const named = new Set<string | null>();
    auction.calls.forEach(([w, c], i) => {
      const b = parseBid(c);
      if (!b) return;
      named.add(side.includes(w) ? readsAs(auction.calls, i) : b[1]);
    });
    if (isSuit && named.has(bid[1])) return null;
  }
  if (STOOD_PASS === 'two' && isSuit && bid[0] === 2
      && cheapest(bid[1], 1, legal) === decision[0] && !decision[1].includes('rtificial')) return null;
  return ['Pass', STOOD_ALERT];
}

/** The ceiling on competing over their bid (the user's training deal 30,
 *  2026-11-04): a bid over theirs never goes past this level; null leaves it
 *  alone. See ai.py. */
export const COMPETE_MAX: number | null = 6;
export const COMPETE_CAP_ALERT = 'Not past the {} level in competition.';

/** Their five-level save over our constructive major game is doubled, not
 *  outbid. See ai.py. false: bid on as before. */
export const SAVE_DOUBLE: boolean = false;
const SAVE_DOUBLE_ALERT = 'Penalty: their save over our game.';

function saveDouble(player: Seat, auction: AuctionState, decision: Decision): Decision | null {
  const bid = parseBid(decision[0]);
  const hb = auction.highestBid;
  if (!SAVE_DOUBLE || !bid || bid[0] !== 5 || (bid[1] !== 'H' && bid[1] !== 'S') || !hb) return null;
  if (PARTNERSHIP[hb[2]] === PARTNERSHIP[player] || hb[0] !== 5 || auction.doubled !== 'None') return null;
  const ours = auction.calls.filter(([w, c]) => PARTNERSHIP[w] === PARTNERSHIP[player] && c !== 'Pass');
  const game = ours.findIndex(([, c]) => c === `4${bid[1]}`);
  if (game < 0 || new Set(ours.slice(0, game + 1).map(([w]) => w)).size < 2 || game < 2) return null;
  const at = auction.calls.findIndex(([w, c]) => c === `4${bid[1]}` && PARTNERSHIP[w] === PARTNERSHIP[player]);
  let prev = -1;
  for (let i = 0; i < at; i++) {
    if (PARTNERSHIP[auction.calls[i][0]] === PARTNERSHIP[player] && auction.calls[i][1] !== 'Pass') prev = i;
  }
  if (auction.calls.slice(prev + 1, at).some(([, c]) => c !== 'Pass')) return null; // competing
  if (!auction.legalCalls().includes('X')) return null;
  return ['X', SAVE_DOUBLE_ALERT];
}

function competeCap(player: Seat, auction: AuctionState, decision: Decision): Decision {
  const bid = parseBid(decision[0]);
  const hb = auction.highestBid;
  if (COMPETE_MAX === null || !bid || !hb || PARTNERSHIP[hb[2]] === PARTNERSHIP[player]) return decision;
  if (bid[0] > COMPETE_MAX) return ['Pass', COMPETE_CAP_ALERT.replace('{}', String(COMPETE_MAX))];
  if (SIX_OVER_FIVE && bid[0] === 6 && hb[0] === 5 && bid[1] !== 'NT' && !ourKeycardAsk(player, auction)) {
    if (SIX_OVER_FIVE_X && auction.doubled === 'None' && auction.legalCalls().includes('X')) {
      return ['X', SIX_OVER_FIVE_X_ALERT];
    }
    return ['Pass', SIX_OVER_FIVE_ALERT];
  }
  return decision;
}

/** Has our side asked for keycards (4NT with a suit agreed)? See ai.py. */
function ourKeycardAsk(player: Seat, auction: AuctionState): boolean {
  const ours = auction.calls.filter(([w, c]) => PARTNERSHIP[w] === PARTNERSHIP[player] && c !== 'Pass')
    .map(([, c]) => c);
  if (!SIX_OVER_FIVE_ASK) return ours.some((c) => c === '4NT' || c === '5NT');
  const contest = INTERFERENCE_READ ? auctionContest(auction.calls, player) : null;
  return ours.some((c, i) => c === '4NT' && agreedTrump(ours.slice(0, i), false, contest) !== null
    && !quantitative(ours.slice(0, i)));
}

/** No six of a suit over their five-level bid (the user's board, 2026-12-01),
 *  except after our 4NT or 5NT, where six is the slam. See ai.py. */
export const SIX_OVER_FIVE = true;
export const SIX_OVER_FIVE_ALERT = 'No six over their five-level bid.';
/** Only a keycard ask makes the six a slam (see ai.py). false: any 4NT or 5NT. */
export const SIX_OVER_FIVE_ASK = true;
/** The six we don't bid becomes a penalty double of their undoubled five (see ai.py). */
export const SIX_OVER_FIVE_X: boolean = false;
export const SIX_OVER_FIVE_X_ALERT = 'Penalty: no six over their five-level bid.';

/** What this function said on each auction object, by call index. Left out,
 *  `alerts` is the robots' alerts for the calls since made (`_robot_alerts`
 *  in ai.py): an alert depends only on the auction and the call. */
const robotSaid = new WeakMap<AuctionState, Map<number, Decision>>();

function robotAlerts(auction: AuctionState): Record<number, string> {
  const out: Record<number, string> = {};
  for (const [i, [call, why]] of robotSaid.get(auction) ?? new Map<number, Decision>()) {
    if (i < auction.calls.length && auction.calls[i][1] === call) out[i] = why;
  }
  return out;
}

function passesSinceDouble(auction: AuctionState): number {
  let n = 0;
  for (let i = auction.calls.length - 1; i >= 0 && auction.calls[i][1] === 'Pass'; i--) n++;
  return n;
}

function penaltyOrBase(player: Seat, hand: Card[], auction: AuctionState,
  alerts: Record<number, string>): Decision {
  const decision = doubledOrBase(player, hand, auction, alerts);
  const hb = auction.highestBid;
  const bid = parseBid(decision[0]);
  if (hb && auction.doubled === 'X' && (hb[2] === player || hb[2] === PARTNERS[player])
    && bid && bid[1] === hb[1]
    && (alerts[auction.calls.length - 1 - passesSinceDouble(auction)] ?? '').startsWith('Penalty')) {
    // Doubled for penalty in our own strain: bidding it again only goes down more.
    return ['Pass', 'Doubled: no higher in the same strain.'];
  }
  if (LEFT_IN && hb && auction.doubled === 'X' && hb[2] === player
    && passesSinceDouble(auction) === 2 && bid && bid[1] === hb[1]) {
    // My suit was doubled and the doubler's partner passed: it is for penalty
    // now, whatever it showed. Bidding the same suit higher only goes down more.
    return ['Pass', 'Doubled and left in: no higher in the same suit.'];
  }
  return decision;
}

function doubledOrBase(player: Seat, hand: Card[], auction: AuctionState,
  alerts: Record<number, string>): Decision {
  if (PENALTY_DOUBLE && !sampling && auction.legalCalls().length) {
    if (partnerPenaltyStands(player, auction, alerts)) {
      return ['Pass', "Partner's penalty double stands."];
    }
    const decision = baseBidExplained(player, hand, auction);
    if (decision[0] === 'Pass') return penaltyDouble(player, hand, auction, alerts) ?? decision;
    return decision;
  }
  return baseBidExplained(player, hand, auction);
}

function baseBidExplained(player: Seat, hand: Card[], auction: AuctionState): Decision {
  const decision = systemBidExplained(player, hand, auction);
  return settingsAi.useGib
    ? usbcXxRunOr(player, hand, auction, advanceRaiseGuard(player, hand, auction,
      doublerGuard(player, hand, auction, jamAlert(player, hand, auction, decision))))
    : decision;
}

function usbcXxRunOr(player: Seat, hand: Card[], auction: AuctionState, d: Decision): Decision {
  return usbcXxRun(player, hand, auction, d) ?? d;
}

function systemBidExplained(player: Seat, hand: Card[], auction: AuctionState): Decision {
  const legal = auction.legalCalls();
  if (!legal.length) return ['Pass', 'Pass. No legal call available.'];

  // GIB 2/1 is the system; the logic below answers only the contested
  // situations GIB's notes leave to judgment.
  if (settingsAi.useGib) {
    const decision = gibBid(player, hand, auction);
    if (decision) {
      let d = decision;
      if (OPENER_OVERCALL_REBID && d[0] === 'Pass') {
        d = overcallRebidRules(player, hand, auction, legal, d) ?? d;
      }
      if (NEG_X_NT_RAISE && d[0] === 'Pass') {
        d = negXNtRaise(player, hand, auction, legal) ?? d;
      }
      return d;
    }
  }
  let decision = previousSystem(player, hand, auction, legal);
  decision = preemptRaiseGame(player, hand, auction, legal, decision)
    ?? preemptRaiseFive(player, hand, auction, legal, decision)
    ?? preemptDoubledRaise(player, hand, auction, legal, decision)
    ?? reopeningRules(player, hand, auction, legal, decision)
    ?? overcallRebidRules(player, hand, auction, legal, decision)
    ?? expertGapRules(player, hand, auction, legal, decision)
    ?? usbcGapRules(player, hand, auction, legal, decision) ?? decision;
  if (ARTIFICIAL_READ) {
    const placed = notPartnersArtificial(player, auction, legal);
    if (placed && (decision[0] === 'Pass' || decision[0] === placed[0])) decision = placed;
  }
  const hb = auction.highestBid;
  const bid = parseBid(decision[0]);
  if (PARTNERS_GAME_STANDS && bid && hb && hb[2] === PARTNERS[player]
      && hb[0] >= gameLevel(hb[1]) && bid[0] > hb[0]) {
    return ['Pass', "Partner's game stands."];
  }
  return decision;
}

/** Opener's game over partner's pre-emptive jump raise in competition,
 *  1x (1y/2y) 3x (P) ?, on PREEMPT_RAISE_GAME_JUDGE+ judgement points. See ai.py. */
export const PREEMPT_RAISE_GAME_JUDGE: number | null = 16;

function seatView(player: Seat, auction: AuctionState): [boolean, string][] {
  const out: [boolean, string][] = [];
  let started = false;
  for (const [w, c] of auction.calls) {
    if (!started && c === 'Pass') continue;
    started = true;
    out.push([w === player || w === PARTNERS[player], c]);
  }
  return out;
}

function preemptRaiseGame(player: Seat, hand: Card[], auction: AuctionState,
                          legal: string[], base: Decision): Decision | null {
  if (PREEMPT_RAISE_GAME_JUDGE === null) return null;
  const v = seatView(player, auction);
  const calls = v.map(([, c]) => c);
  if (!(v.length === 4 && v[0][0] && !v[1][0] && calls[3] === 'Pass')) return null;
  const opening = parseBid(calls[0]), over = parseBid(calls[1]);
  if (!(opening && over && opening[0] === 1 && (SUITS as readonly string[]).includes(opening[1])
        && (SUITS as readonly string[]).includes(over[1]) && calls[2] === `3${opening[1]}`)) return null;
  const x = opening[1] as Suit, y = over[1] as Suit;
  const h = new Hand(hand);
  if (x === 'H' || x === 'S') {
    const game = `4${x}`;
    if (base[0] === game || (base[0] === 'Pass' && h.judge >= PREEMPT_RAISE_GAME_JUDGE
                             && legal.includes(game))) return [game, nameTheSuit(game, 'To play.')];
  } else if (base[0] === 'Pass' && h.judge >= PREEMPT_RAISE_GAME_JUDGE && h.stopper(y)
             && !h.short().length && legal.includes('3NT')) {
    return ['3NT', 'To play.'];
  }
  return null;
}

/** ...and over their four-level jump, 1M (1y/2y) 3M (4y) ?: 5M on extra
 *  shape, X on PREEMPT_RAISE_FIVE_JUDGE+ without it, otherwise Pass. See ai.py. */
export const PREEMPT_RAISE_FIVE: 'both' | 'five' | 'x' | null = 'five';
export const PREEMPT_RAISE_FIVE_JUDGE = 16;

function preemptRaiseFive(player: Seat, hand: Card[], auction: AuctionState,
                          legal: string[], _base: Decision): Decision | null {
  if (PREEMPT_RAISE_FIVE === null) return null;
  const v = seatView(player, auction);
  const calls = v.map(([, c]) => c);
  if (!(v.length === 4 && v[0][0] && !v[1][0] && !v[3][0])) return null;
  const opening = parseBid(calls[0]), over = parseBid(calls[1]), jump = parseBid(calls[3]);
  if (!(opening && over && jump && opening[0] === 1 && (opening[1] === 'H' || opening[1] === 'S')
        && (SUITS as readonly string[]).includes(over[1]) && over[1] !== opening[1]
        && calls[2] === `3${opening[1]}` && jump[0] === 4 && jump[1] === over[1])) return null;
  const m = opening[1] as Suit, y = over[1] as Suit;
  if (rankOf(`4${m}`) > rankOf(`4${y}`)) return null;   // 4M is still there: not a five-level decision
  const h = new Hand(hand);
  const shape = h.len[m] >= 6 || h.len[y] === 0
    || SUITS.some((s) => s !== m && s !== y && h.len[s] >= 5);
  const five = `5${m}`;
  if (shape && (PREEMPT_RAISE_FIVE === 'both' || PREEMPT_RAISE_FIVE === 'five') && legal.includes(five)) {
    return [five, nameTheSuit(five, 'Extra shape. To play.')];
  }
  if (h.judge >= PREEMPT_RAISE_FIVE_JUDGE && (PREEMPT_RAISE_FIVE === 'both' || PREEMPT_RAISE_FIVE === 'x')
      && legal.includes('X')) {
    return ['X', 'Penalty: extra values.'];
  }
  return ['Pass', 'No extra values.'];
}

/** Responder after partner's pre-empt is doubled, 2x/3x (X) ?: raise to the
 *  total trumps' level (six by a weak two, seven by a three-level opening,
 *  at most LOTT_MAX) with three or more, otherwise pass. See ai.py. */
export const PREEMPT_DOUBLED_RAISE = true;

function preemptDoubledRaise(player: Seat, hand: Card[], auction: AuctionState,
                             legal: string[], _base: Decision): Decision | null {
  if (!PREEMPT_DOUBLED_RAISE) return null;
  const v = seatView(player, auction);
  const calls = v.map(([, c]) => c);
  if (!(v.length === 2 && v[0][0] && calls[1] === 'X')) return null;
  const first = auction.calls.find(([, c]) => c !== 'Pass')![0];
  const opening = parseBid(calls[0]);
  if (first === player || !opening || !(SUITS as readonly string[]).includes(opening[1])) return null;
  const [lvl, x] = [opening[0], opening[1] as Suit];
  if (!(lvl === 3 || (lvl === 2 && x !== 'C'))) return null;
  const h = new Hand(hand);
  const sym = SUIT_SYM[x];
  if (h.len[x] < 3) return ['Pass', `Fewer than 3 ${sym}.`];
  const target = Math.min(h.len[x] + (lvl === 2 ? 6 : 7) - 6, LOTT_MAX);
  let call: string | null = null;
  for (let k = lvl + 1; k <= target; k++) {
    if (legal.includes(`${k}${x}`)) { call = `${k}${x}`; break; }
  }
  if (call === null) return ['Pass', `No room to raise ${sym}.`];
  if (legal.includes(`${target}${x}`)) call = `${target}${x}`;
  return [call, `3+ ${sym}, competitive.`];
}

/** Opener reopens 1x (P) P (1y/2y) ?: takeout double short in theirs, or a
 *  second five-card suit; the passed responder always answers it, raising
 *  opener's suit first. See ai.py. */
export const REOPENING_DOUBLE = true;
export const REOPENING_X_HCP = 14;

function reopeningRules(player: Seat, hand: Card[], auction: AuctionState,
                        legal: string[], base: Decision): Decision | null {
  if (!REOPENING_DOUBLE) return null;
  const v = seatView(player, auction);
  const calls = v.map(([, c]) => c);
  const h = new Hand(hand);
  const isSuit = (s: string) => (SUITS as readonly string[]).includes(s);

  // Partner's answer: 1x (P) P (1y/2y) X (P) ?, I am the passed responder.
  const p0 = calls.length ? parseBid(calls[0]) : null;
  const p3 = calls.length > 3 ? parseBid(calls[3]) : null;
  if (v.length === 6 && v[0][0] && calls[1] === 'Pass' && calls[2] === 'Pass'
      && calls[4] === 'X' && calls[5] === 'Pass' && p0 && p3 && p0[0] === 1 && p3[0] <= 2
      && auction.calls[auction.calls.length - 4][0] === player) {
    const x = p0[1], y = p3[1];
    if (!isSuit(x) || !isSuit(y)) return null;
    const raiseAlert = `3+ ${SUIT_SYM[x]} support, answering the double.`;
    const b = parseBid(base[0]);
    if (b && b[1] === x) return [base[0], raiseAlert];
    if (base[0] !== 'Pass') return null;
    if (h.len[x as Suit] >= (x === 'H' || x === 'S' ? 3 : 4)) {
      const call = cheapest(x, 1, legal);
      if (call) return [call, raiseAlert];
    }
    const own = SUITS.filter((s) => s !== x && s !== y);
    const n = Math.max(...own.map((s) => h.len[s]));
    const tied = own.filter((s) => h.len[s] === n);
    const best = n <= 4 ? tied[0] : tied[tied.length - 1];
    const cheap = cheapest(best, 1, legal);
    if (!cheap) return null;
    let call = cheap;
    if (points(evalHandSh(hand).groups) >= ADVANCE_JUMP_POINTS) {
      call = cheapest(best, parseBid(cheap)![0] + 1, legal) ?? cheap;
    }
    if (call !== cheap) return [call, `${ADVANCE_JUMP_POINTS}+ points, longest suit, ${SUIT_SYM[best]}. Answering the double.`];
    return [call, `Longest suit other than theirs, ${SUIT_SYM[best]}. Answering the double.`];
  }

  if (base[0] !== 'Pass') return null;

  // Opener: 1x (P) P (1y/2y) ?
  if (v.length === 4 && v[0][0] && calls[1] === 'Pass' && calls[2] === 'Pass'
      && p0 && p3 && p0[0] === 1 && p3[0] <= 2) {
    const x = p0[1], y = p3[1];
    if (!isSuit(x) || !isSuit(y)) return null;
    if (h.len[y as Suit] <= 1 && h.hcp >= REOPENING_X_HCP && legal.includes('X')) {
      return ['X', `Reopening: short in ${SUIT_SYM[y]}, ${REOPENING_X_HCP}+ HCP.`];
    }
    if (h.len[x as Suit] >= 5) {
      const fives = SUITS.filter((s) => s !== x && s !== y && h.len[s] >= 5).reverse();
      for (const s of fives) {
        const call = cheapest(s, 1, legal);
        if (!call || parseBid(call)![0] > 2) continue;
        const reverse = parseBid(call)![0] === 2 && rankOf(`1${s}`) > rankOf(`1${x}`);
        const need = reverse ? 16 : 14;
        if (h.hcp >= need) return [call, `5+ ${SUIT_SYM[x]}, 5+ ${SUIT_SYM[s]}, ${need}+ HCP.`];
      }
    }
  }
  return null;
}

/** Opener's rebid over a one-level overcall, 1x (P) 1y (1z) ?, and responder's
 *  next call. See ai.py. */
export const OPENER_OVERCALL_REBID = true;

function overcallRebidRules(player: Seat, hand: Card[], auction: AuctionState,
                            legal: string[], base: Decision): Decision | null {
  if (!OPENER_OVERCALL_REBID) return null;
  const v = seatView(player, auction);
  const calls = v.map(([, c]) => c);
  if (v.length < 4 || !v[0][0] || calls[1] !== 'Pass') return null;
  const bids = calls.slice(0, 4).map((c) => parseBid(c));
  const isSuit = (s: string) => (SUITS as readonly string[]).includes(s);
  for (const i of [0, 2, 3]) {
    const b = bids[i];
    if (!b || b[0] !== 1 || !isSuit(b[1])) return null;
  }
  const x = bids[0]![1] as Suit, y = bids[2]![1] as Suit, z = bids[3]![1] as Suit;
  const h = new Hand(hand);

  // Responder after opener's rebid: 1x (P) 1y (1z) R (P/X) ?
  if (v.length === 6 && auction.calls[auction.calls.length - 4][0] === player
      && (calls[5] === 'Pass' || calls[5] === 'X') && base[0] === 'Pass') {
    const r = parseBid(calls[4]);
    if (!r) return null;
    if (r[1] === 'NT' && h.len[y] >= 6) {
      const call = cheapest(y, 1, legal);
      if (call) return [call, `6+ ${SUIT_SYM[y]}. Rebidding my own suit.`];
    }
    if (r[1] === 'NT' && r[0] === 1 && h.len[y] >= 5) {
      const fours = SUITS.filter((s) => s !== y && s !== z && h.len[s] >= 4
                                 && SUITS.indexOf(s) < SUITS.indexOf(y))
        .sort((a, b) => (h.len[b] - h.len[a]) || (SUITS.indexOf(b) - SUITS.indexOf(a)));
      for (const s of fours) {
        const call = cheapest(s, 2, legal);
        if (call && parseBid(call)![0] === 2) return [call, `5+ ${SUIT_SYM[y]}, 4+ ${SUIT_SYM[s]}.`];
      }
    }
    if (isSuit(r[1]) && r[1] !== x && r[1] !== y && r[1] !== z && h.len[x] > h.len[r[1] as Suit]) {
      const call = cheapest(x, 1, legal);
      if (call && parseBid(call)![0] <= 3) return [call, `Preference for ${SUIT_SYM[x]}.`];
    }
    return null;
  }

  // Opener: 1x (P) 1y (1z) ?
  if (v.length !== 4 || base[0] !== 'Pass') return null;
  if (h.balanced && h.stopper(z)) {
    if (h.hcp >= 12 && h.hcp <= 14 && legal.includes('1NT')) {
      return ['1NT', '12-14 HCP, balanced, a stopper in their suit.'];
    }
    return null;
  }
  if (h.balanced || h.hcp < 16) return null;
  if (h.len[x] >= 6 && legal.includes(`3${x}`)) return [`3${x}`, `6+ ${SUIT_SYM[x]}, 16+ HCP.`];
  const news = SUITS.filter((s) => s !== x && s !== y && s !== z && h.len[s] >= 4)
    .sort((a, b) => (h.len[b] - h.len[a]) || (SUITS.indexOf(a) - SUITS.indexOf(b)));
  for (const s of news) {
    const call = cheapest(s, 2, legal);
    if (!call || parseBid(call)![0] !== 2) continue;
    if (SUITS.indexOf(s) > SUITS.indexOf(x)
        && !(h.hcp >= 18 || (h.hcp >= 16 && h.len[x] >= 5 && h.len[s] >= 5))) continue;
    return [call, `4+ ${SUIT_SYM[s]}, 16+ HCP.`];
  }
  return null;
}

/** Rules from championship play at the handoff gaps (2026-12-07): opener
 *  reopens with a doubleton, or over a three-level overcall (partner takes
 *  it out); responder's balancing double and opener's answer; the takeout
 *  doubler with extras. See ai.py. */
export const EXPERT_REOPEN_TWO = true;
export const EXPERT_REOPEN_THREE = true;
export const EXPERT_REOPEN_THREE_JUDGE = 13;
export const EXPERT_REOPEN_THREE_LEAVE: number | null = null;
export const EXPERT_BALANCE_X = true;
export const EXPERT_BALANCE_X_JUDGE = 8;
export const EXPERT_DOUBLER_EXTRAS = false;
export const EXPERT_ANSWER_NOT_THEIRS = true;

/** A bid of the suit they named, from another rule at an answer spot of
 * `expertGapRules`: the fallback bids it as its own long suit, but partner's
 * robot reads it as a cuebid showing our suit (`readsAs`). The rule answers
 * such a hand itself. */
function bidsTheirSuit(call: string, theirs: Suit): boolean {
  const bid = parseBid(call);
  return EXPERT_ANSWER_NOT_THEIRS && !!bid && bid[1] === theirs;
}

function expertGapRules(player: Seat, hand: Card[], auction: AuctionState,
                        legal: string[], base: Decision): Decision | null {
  if (!(EXPERT_REOPEN_TWO || EXPERT_REOPEN_THREE || EXPERT_BALANCE_X || EXPERT_DOUBLER_EXTRAS)) return null;
  const v = seatView(player, auction);
  const calls = v.map(([, c]) => c);
  const bids = calls.map((c) => parseBid(c));
  const h = new Hand(hand);
  const isSuit = (s: string) => (SUITS as readonly string[]).includes(s);
  const suit = (i: number): Suit | null => {
    const b = i < bids.length ? bids[i] : null;
    return b && isSuit(b[1]) ? b[1] as Suit : null;
  };
  const n = auction.calls.length;
  const lvl = (i: number) => bids[i]?.[0] ?? 0;
  const major = (s: Suit) => s === 'H' || s === 'S';

  // Opener reopens: 1x (ny) P (P) ?
  if (v.length === 4 && v[0][0] && lvl(0) === 1 && suit(0) && suit(1) && suit(1) !== suit(0)
      && calls[2] === 'Pass' && calls[3] === 'Pass' && base[0] === 'Pass' && legal.includes('X')) {
    const x = suit(0)!, y = suit(1)!, l = lvl(1);
    const others = SUITS.filter((s) => s !== x && s !== y);
    if (EXPERT_REOPEN_TWO && l <= 2 && h.len[y] === 2 && others.every((s) => h.len[s] >= 3)) {
      return ['X', REOPEN]; // GIB's own reopening double: one alert
    }
    if (EXPERT_REOPEN_THREE && l === 3 && h.len[y] <= 1 && h.judge >= EXPERT_REOPEN_THREE_JUDGE) {
      return ['X', `Reopening: short in ${SUIT_SYM[y]}, extra values.`];
    }
    return null;
  }

  // Partner answers the three-level reopening: 1x (3y) P (P) X (P) ?
  if (EXPERT_REOPEN_THREE && v.length === 6 && v[0][0] && auction.calls[n - 4][0] === player
      && lvl(0) === 1 && suit(0) && suit(1) && lvl(1) === 3 && calls[2] === 'Pass'
      && calls[3] === 'Pass' && calls[4] === 'X' && calls[5] === 'Pass') {
    const x = suit(0)!, y = suit(1)!;
    const answer = 'Natural, answering the reopening double.'; // whatever the length
    // Another rule's bid here keeps its call and takes the same words,
    // except a bid of their suit, which partner would read as a cue.
    if (base[0] !== 'Pass' && !bidsTheirSuit(base[0], y)) return [base[0], answer];
    const leave = EXPERT_REOPEN_THREE_LEAVE;
    if (leave !== null && h.len[y] >= leave) return ['Pass', `Penalty: ${leave}+ ${SUIT_SYM[y]}.`];
    if (h.len[x] >= 3) {
      const call = cheapest(x, 3, legal);
      if (call && parseBid(call)![0] <= 4) return [call, answer];
    }
    const fours = SUITS.filter((s) => s !== x && s !== y && h.len[s] >= 4)
      .sort((a, b) => (Number(!major(a)) - Number(!major(b))) || (h.len[b] - h.len[a])
        || (SUITS.indexOf(a) - SUITS.indexOf(b)));
    for (const s of fours) {
      const call = cheapest(s, 3, legal);
      if (call && parseBid(call)![0] <= (major(s) ? 4 : 3)) return [call, answer];
    }
    if (leave === null || h.len[y] < leave) {
      const own = SUITS.filter((s) => s !== y);
      let best = own[0];
      for (const s of own) {
        const k = (t: Suit) => [h.len[t], t === x ? 1 : 0, -SUITS.indexOf(t)];
        const [a, b] = [k(s), k(best)];
        if (a[0] > b[0] || (a[0] === b[0] && (a[1] > b[1] || (a[1] === b[1] && a[2] > b[2])))) best = s;
      }
      const call = cheapest(best, 3, legal);
      if (call && parseBid(call)![0] <= 4) return [call, answer];
    }
    return null;
  }

  // Responder balances: 1x (P) 1y (2z) P (P) ?
  if (EXPERT_BALANCE_X && v.length === 6 && v[0][0] && auction.calls[n - 4][0] === player
      && lvl(0) === 1 && suit(0) && calls[1] === 'Pass' && lvl(2) === 1 && suit(2)
      && lvl(3) === 2 && suit(3) && suit(3) !== suit(0) && suit(3) !== suit(2)
      && calls[4] === 'Pass' && calls[5] === 'Pass' && base[0] === 'Pass' && legal.includes('X')) {
    const z = suit(3)!;
    if (h.len[z] <= 2 && h.judge >= EXPERT_BALANCE_X_JUDGE) return ['X', `Balancing: short in ${SUIT_SYM[z]}.`];
    return null;
  }

  // Opener answers it: 1x (P) 1y (2z) P (P) X (P) ?
  if (EXPERT_BALANCE_X && v.length === 8 && v[0][0] && auction.calls[n - 8][0] === player
      && lvl(0) === 1 && suit(0) && calls[1] === 'Pass' && lvl(2) === 1 && suit(2)
      && lvl(3) === 2 && suit(3) && calls[4] === 'Pass' && calls[5] === 'Pass'
      && calls[6] === 'X' && calls[7] === 'Pass') {
    const x = suit(0)!, y = suit(2)!, z = suit(3)!;
    // One alert for every answer, so the call never tells the cards. Every
    // hand is answered here (one that isn't would hold at most 11 cards).
    const answer = "Natural, answering partner's balancing double.";
    // Another rule's bid here keeps its call and takes the same words,
    // except a bid of their suit, which partner would read as a cue.
    if (base[0] !== 'Pass' && !bidsTheirSuit(base[0], z)) return [base[0], answer];
    if (h.len[z] >= 3) return ['Pass', `Penalty: 3+ ${SUIT_SYM[z]}.`];
    if (h.len[y] >= 3) {
      const call = cheapest(y, 2, legal);
      if (call && parseBid(call)![0] <= 3) return [call, answer];
    }
    if (h.len[x] >= 5) {
      const call = cheapest(x, 2, legal);
      if (call && parseBid(call)![0] <= 3) return [call, answer];
    }
    const fours = SUITS.filter((s) => s !== x && s !== y && s !== z && h.len[s] >= 4)
      .sort((a, b) => (h.len[b] - h.len[a]) || (SUITS.indexOf(a) - SUITS.indexOf(b)));
    for (const s of fours) {
      const call = cheapest(s, 2, legal);
      if (call && parseBid(call)![0] <= 3) return [call, answer];
    }
    return null;
  }

  // The doubler with extras: (1x) X (P) 2y (P) ?
  if (EXPERT_DOUBLER_EXTRAS && v.length === 5 && !v[0][0] && v[1][0]
      && auction.calls[n - 4][0] === player && lvl(0) === 1 && suit(0) && calls[1] === 'X'
      && calls[2] === 'Pass' && lvl(3) === 2 && suit(3) && suit(3) !== suit(0)
      && calls[4] === 'Pass' && base[0] === 'Pass') {
    const x = suit(0)!, y = suit(3)!;
    const jump = rankOf(`1${y}`) > rankOf(`1${x}`);
    if (h.len[y] >= 4 && h.judge >= (jump ? 15 : 17) && legal.includes(`3${y}`)) {
      return [`3${y}`, `4+ ${SUIT_SYM[y]}, extra values.`];
    }
    if (h.balanced && h.judge >= 18 && h.stopper(x) && legal.includes('2NT')) {
      return ['2NT', `Strong, balanced, a stopper in ${SUIT_SYM[x]}.`];
    }
    if (h.judge >= 17) {
      const fives = SUITS.filter((s) => s !== x && s !== y && h.len[s] >= 5)
        .sort((a, b) => (h.len[b] - h.len[a]) || (SUITS.indexOf(a) - SUITS.indexOf(b)));
      for (const s of fives) {
        const call = cheapest(s, 2, legal);
        if (call && parseBid(call)![0] <= 3
            && (parseBid(call)![0] === 2 || rankOf(`1${s}`) < rankOf(`1${y}`))) {
          return [call, `5+ ${SUIT_SYM[s]}, extra values.`];
        }
      }
    }
    return null;
  }
  return null;
}

/** Three spots from the expert calls at the robots' gaps on the USBC vugraph
 *  deals (2026-12-15): the takeout doubler runs from their redouble, opener
 *  names a lower fourth suit over their overcall, the overcaller's 1NT (off).
 *  See ai.py. */
export const USBC_XX_RUN = true;
export const USBC_OPENER_NEW_SUIT = true;
export const USBC_OVERCALL_NT: number | null = null;

function usbcXxRun(player: Seat, hand: Card[], auction: AuctionState, decision: Decision): Decision | null {
  if (!USBC_XX_RUN) return null;
  const v = seatView(player, auction);
  const calls = v.map(([, c]) => c);
  const n = auction.calls.length;
  if (!(v.length === 5 && !v[0][0] && v[1][0] && auction.calls[n - 4][0] === player
        && calls[1] === 'X' && calls[2] === 'XX' && calls[3] === 'Pass' && calls[4] === 'Pass')) return null;
  const first = parseBid(calls[0]);
  if (!(first && first[0] === 1 && (SUITS as readonly string[]).includes(first[1]))) return null;
  const x = first[1] as Suit;
  const answer = 'Natural, not playing their redouble.';
  const legal = auction.legalCalls();
  if (decision[0] !== 'Pass') {
    const b = parseBid(decision[0]);
    return b && (SUITS as readonly string[]).includes(b[1]) ? [decision[0], answer] : null;
  }
  const h = new Hand(hand);
  if (h.len[x] >= 5) return null;
  // The longest, and of equal lengths the cheapest to bid: 1♠ before 2♦ over 1♥.
  let best: [Suit, string] | null = null;
  for (const s of SUITS) {
    if (s === x) continue;
    const call = cheapest(s, 1, legal);
    if (!call) continue;
    if (!best || h.len[s] > h.len[best[0]]
        || (h.len[s] === h.len[best[0]] && rankOf(call) < rankOf(best[1]))) best = [s, call];
  }
  return best && parseBid(best[1])![0] <= 2 ? [best[1], answer] : null;
}

function usbcGapRules(player: Seat, hand: Card[], auction: AuctionState,
                      legal: string[], base: Decision): Decision | null {
  if (!(USBC_OPENER_NEW_SUIT || USBC_OVERCALL_NT !== null)) return null;
  const v = seatView(player, auction);
  const calls = v.map(([, c]) => c);
  const bids = calls.map((c) => parseBid(c));
  const h = new Hand(hand);
  const n = auction.calls.length;
  const isSuit = (s: string) => (SUITS as readonly string[]).includes(s);
  const suit = (i: number): Suit | null => {
    const b = i < bids.length ? bids[i] : null;
    return b && isSuit(b[1]) ? b[1] as Suit : null;
  };
  const lvl = (i: number) => bids[i]?.[0] ?? 0;

  // Opener: 1x (P) 1y (1z) ?
  if (USBC_OPENER_NEW_SUIT && v.length === 4 && v[0][0] && auction.calls[n - 4][0] === player
      && lvl(0) === 1 && calls[1] === 'Pass' && lvl(2) === 1 && lvl(3) === 1
      && suit(0) && suit(2) && suit(3) && new Set([suit(0), suit(2), suit(3)]).size === 3) {
    const x = suit(0)!, y = suit(2)!, z = suit(3)!;
    const w = SUITS.find((s) => s !== x && s !== y && s !== z)!;
    const answer = `4+ ${SUIT_SYM[w]}, natural.`;
    if (base[0] === `2${w}`) return [base[0], answer];   // one alert for the call here
    if (base[0] === 'Pass' && SUITS.indexOf(w) < SUITS.indexOf(x) && h.len[w] >= 4
        && h.len[y] <= 2 && legal.includes(`2${w}`)) {
      return [`2${w}`, answer];
    }
    return null;
  }

  // Overcaller: (1x) 1y (P) 1z (P) ?
  if (USBC_OVERCALL_NT !== null && v.length === 5 && !v[0][0] && v[1][0]
      && auction.calls[n - 4][0] === player && lvl(0) === 1 && lvl(1) === 1 && calls[2] === 'Pass'
      && lvl(3) === 1 && calls[4] === 'Pass' && suit(0) && suit(1) && suit(3)
      && new Set([suit(0), suit(1), suit(3)]).size === 3) {
    const x = suit(0)!, z = suit(3)!;
    const answer = `Natural: a stopper in ${SUIT_SYM[x]}, no fit.`;
    if (base[0] === '1NT') return [base[0], answer];
    if (base[0] === 'Pass' && legal.includes('1NT') && h.stopper(x) && h.len[z] <= 2
        && Math.min(...Object.values(h.len)) >= 2 && h.judge >= USBC_OVERCALL_NT) {
      return ['1NT', answer];
    }
    return null;
  }
  return null;
}

/** The negative doubler over opener's 1NT rebid, 1x (1y) X (P) 1NT (P) ?:
 *  2NT invites, 3NT on more; opener accepts the invite on a maximum. See ai.py. */
export const NEG_X_NT_RAISE: [number, number] | null = [14, 16];
export const NEG_X_NT_ACCEPT = 14;

function negXNtRaise(player: Seat, hand: Card[], auction: AuctionState,
                     legal: string[]): Decision | null {
  const v = seatView(player, auction);
  const calls = v.map(([, c]) => c);
  if (v.length < 6 || !v[0][0] || v[1][0]) return null;
  const b0 = parseBid(calls[0]), b1 = parseBid(calls[1]);
  const isSuit = (x: string) => (SUITS as readonly string[]).includes(x);
  if (!(b0 && b1 && b0[0] === 1 && b1[0] === 1 && isSuit(b0[1]) && isSuit(b1[1])
        && calls[2] === 'X' && calls[3] === 'Pass' && calls[4] === '1NT' && calls[5] === 'Pass')) return null;
  const h = new Hand(hand);
  const [lo, hi] = NEG_X_NT_RAISE!;
  const n = auction.calls.length;
  if (v.length === 6 && auction.calls[n - 4][0] === player) {
    if (h.judge >= hi && legal.includes('3NT')) return ['3NT', 'Game values. To play.'];
    if (h.judge >= lo && legal.includes('2NT')) return ['2NT', 'Invites 3NT.'];
    return null;
  }
  if (v.length === 8 && calls[6] === '2NT' && calls[7] === 'Pass' && auction.calls[n - 4][0] === player
      && h.judge >= NEG_X_NT_ACCEPT && legal.includes('3NT')) {
    return ['3NT', 'Accepting the invitation.'];
  }
  return null;
}

/** Partner's artificial bid is the highest: passing would play it. Bid the
 *  suit it shows, cheapest. See ai.py. */
function notPartnersArtificial(player: Seat, auction: AuctionState, legal: string[]): Decision | null {
  const hb = auction.highestBid;
  if (!hb || hb[2] !== PARTNERS[player]) return null;
  let k = -1;
  auction.calls.forEach(([w, c], i) => { if (w === hb[2] && parseBid(c)) k = i; });
  const s = readsAs(auction.calls, k);
  if (s === null || s === hb[1]) return null;
  const call = cheapest(s, hb[0], legal);
  if (call && levelOf(call) <= 5) {
    return [call, `Partner's ${auction.calls[k][1]} showed ${SUIT_SYM[s] ?? s}: placing the contract.`];
  }
  return null;
}

function previousSystem(player: Seat, hand: Card[], auction: AuctionState,
  legal: string[]): Decision {
  const ev = evalHandSh(hand);
  const groups = ev.groups;
  let bestSuit = maxBy(SUITS, (s) => [groups[s].length, ev.suit_pts[s], suitIndex(s)]);
  let bestLen = groups[bestSuit].length;

  const partner = PARTNERS[player];
  const myBids = bidsBy(player, auction, true);
  const partnerBids = bidsBy(partner, auction, true);
  const opponentsBid = auction.calls.some(
    ([who, c]) => who !== player && who !== partner
      && (parseBid(c) !== null || c === 'X' || c === 'XX'));

  if (doubledBy(partner, auction) && !partnerBids.length && !myBids.length
    && !doubledBy(player, auction)) {
    return advanceDouble(player, auction, ev, groups, legal);
  }
  if (partnerBids.length && myBids.length) {
    return rebid(player, partner, auction, ev, groups, bestSuit, bestLen, legal);
  }
  if (partnerBids.length) {
    return response(player, partner, auction, ev, groups, bestSuit, bestLen, legal);
  }
  if (myBids.length) return rebidAlone(player, auction, ev, groups, legal);
  if (!opponentsBid) {
    const fourthSeat = auction.calls.length === 3
      && auction.calls.every(([, call]) => call === 'Pass');
    return openingBid(ev, groups, bestSuit, bestLen, legal, fourthSeat);
  }

  const pts = points(groups);
  // Never overcall in a suit they have bid.
  const theirsBid = new Set(SUITS.filter((s) => {
    const namer = firstNamer(auction, s);
    return namer !== null && namer !== player && namer !== partner;
  }));
  const own = SUITS.filter((s) => !theirsBid.has(s));
  if (own.length) {
    bestSuit = maxBy(own, (s) => [groups[s].length, ev.suit_pts[s], suitIndex(s)]);
    bestLen = groups[bestSuit].length;
  }
  if (own.length && ev.total_pts >= OVERCALL_TRICKS && bestLen >= OPEN_SUIT_LENGTH) {
    const call = cheapest(bestSuit, 1, legal);
    if (call) {
      const level = levelOf(call);
      const need = level === 1 ? OVERCALL_POINTS_1 : OVERCALL_POINTS_2;
      if (level <= 2 && pts >= need) {
        return [call, `${OPEN_SUIT_LENGTH}+ ${SUIT_SYM[bestSuit]}, ${need}+ points. Overcall.`];
      }
    }
  }
  if (!doubledBy(player, auction)) {
    const double = takeoutDouble(player, auction, groups, pts, legal);
    if (double) return double;
  }
  if (bestLen < OPEN_SUIT_LENGTH) return ['Pass', 'No five-card suit outside theirs to overcall.'];
  if (pts < OVERCALL_POINTS_1) return ['Pass', `Fewer than ${OVERCALL_POINTS_1} points.`];
  return ['Pass', 'Not enough to come in at this level.'];
}

export function aiBid(player: Seat, hand: Card[], auction: AuctionState): string {
  return aiBidExplained(player, hand, auction)[0];
}

// ── Card play ────────────────────────────────────────────────────────────────

const ALL_VALUES = RANKS.map((_, i) => i).reverse();
const FULL_DECK: Card[] = SUITS.flatMap((s) => RANKS.map((r) => card(s, r)));

// ── The table count (see ai.py `TableCount`) ─────────────────────────────────

/** One seat's knowledge of the table, worked out once per card by `aiPlay` and
 *  read by every play rule (see ai.py). */
/** The table count drops a bidding promise the cards have proved false: a
 *  person's call read as the robots would mean it (see ai.py). */
export const FALSE_PROMISE_DROPPED = true;

export class TableCount {
  readonly partner: Seat;
  readonly left: Seat;
  readonly right: Seat;
  readonly down: Partial<Record<string, Card>>;
  readonly seen: Set<string>;
  readonly unseen: Card[];
  readonly gone: Set<string>;
  private outCache: Record<string, Set<string>> | null = null;
  readonly shown: Shown | null;

  constructor(readonly player: Seat, readonly hand: Card[], readonly trick: AnyPlay[],
    readonly trump: string | null, readonly played: Card[],
    readonly visible: Partial<Record<Seat, Card[]>> = {},
    readonly history: AnyPlay[][] | null = null, shown: Shown | null = null) {
    this.partner = PARTNERS[player];
    const i = PLAYERS.indexOf(player);
    this.left = PLAYERS[(i + 1) % 4];
    this.right = PLAYERS[(i + 3) % 4];
    this.down = Object.fromEntries(trick);
    this.seen = new Set([...played, ...trick.map(([, c]) => c), ...hand].map(cardKey));
    for (const cards of Object.values(visible)) for (const c of cards!) this.seen.add(cardKey(c));
    this.unseen = FULL_DECK.filter((c) => !this.seen.has(cardKey(c)));
    this.gone = new Set([...played, ...trick.map(([, c]) => c)].map(cardKey));
    this.shown = shown && FALSE_PROMISE_DROPPED ? this.credible(shown) : shown;
  }

  /** `shown` without the promises the cards have proved false (see ai.py). */
  private credible(shown: Shown): Shown {
    const hidden = PLAYERS.filter((p) => p !== this.player && !(p in this.visible));
    const drop: [Seat, Suit][] = [];
    for (const suit of SUITS) {
      const left = this.unseen.filter((c) => c.suit === suit).length;
      const need: [Seat, number][] = [];
      for (const seat of hidden) {
        const n = (shown[seat]?.[suit] ?? 0) - this.playedIn(seat, suit);
        if (n <= 0) continue;
        if (this.out[seat].has(suit) || n > left) drop.push([seat, suit]);
        else need.push([seat, n]);
      }
      if (need.reduce((a, [, n]) => a + n, 0) > left) for (const [seat] of need) drop.push([seat, suit]);
    }
    if (!drop.length) return shown;
    const cleaned: Shown = { ...shown };
    for (const [seat, suit] of drop) {
      const floors = { ...(cleaned[seat] ?? {}) };
      delete floors[suit];
      cleaned[seat] = floors;
    }
    return cleaned;
  }

  /** Suits each seat has shown out of, this trick included. */
  get out(): Record<string, Set<string>> {
    if (this.outCache === null) this.outCache = shownOut(this.history ?? [], this.trick);
    return this.outCache;
  }

  /** The values of the unseen cards of `suit`, low to high. */
  unseenIn(suit: string): number[] {
    return this.unseen.filter((c) => c.suit === suit).map(value).sort((a, b) => a - b);
  }

  /** `unseenIn` in deck order, as the trump and long-suit plans enumerate it. */
  outstanding(suit: string): number[] {
    return this.unseen.filter((c) => c.suit === suit).map(value);
  }

  playedIn(seat: Seat, suit: string): number {
    return playedIn(seat, suit, this.history ?? [], this.trick);
  }

  /** The fewest cards of `suit` `seat` can still hold by its bidding. */
  floor(seat: Seat, suit: string): number {
    return (this.shown?.[seat]?.[suit as Suit] ?? 0) - this.playedIn(seat, suit);
  }

  /** Cards `seat` holds besides any it has put on this trick, by the tricks played. */
  size(seat: Seat): number {
    return 13 - this.history!.length - (seat in this.down ? 1 : 0);
  }

  /** The suit's highest card still in play, whoever holds it. */
  master(suit: string): Card | null {
    const live = FULL_DECK.filter((c) => c.suit === suit && !this.gone.has(cardKey(c)));
    return live.length ? maxBy(live, (c) => [value(c)]) : null;
  }

  /** No other seat can play a higher card of this suit: every one is gone or mine. */
  dead(c: Card, gone: Set<string> | null = null): boolean {
    return dead(c, this.hand, gone ?? this.gone);
  }

  unseenCards(suit: string): Card[] {
    return this.unseen.filter((c) => c.suit === suit);
  }

  /** Every way the defence's cards in `suit` can lie, as [left, right, weight] (see ai.py). */
  splits(suit: Suit, outstanding: number[]): [Trumps, Trumps, number][] {
    const { left, right, out, shown } = this;
    const gone: Record<string, number> = {};
    for (const p of PLAYERS) gone[p] = this.playedIn(p, suit);
    const unseen = this.unseen.length;
    const slots = this.hand.length;
    const others = unseen - outstanding.length;
    const sorted = [...outstanding].sort((a, b) => a - b);
    const layouts: [Trumps, Trumps, number][] = [];
    for (let n = 0; n <= sorted.length; n++) {
      for (const picked of combinations(sorted.length, n)) {
        const leftCards = picked.map((i) => sorted[i]);
        const rightCards = sorted.filter((v) => !leftCards.includes(v));
        if ((leftCards.length && out[left].has(suit)) || (rightCards.length && out[right].has(suit))) continue;
        if (leftCards.length > slots || rightCards.length > slots) continue;
        if (shown && (leftCards.length + gone[left] < (shown[left]?.[suit] ?? 0)
          || rightCards.length + gone[right] < (shown[right]?.[suit] ?? 0))) continue;
        const weight = choose(others, slots - leftCards.length);
        if (weight) layouts.push([leftCards, rightCards, weight]);
      }
    }
    return layouts;
  }

  /** Could `seat` hold `cards` now and still have bid what it bid? */
  fitsAuction(seat: Seat, cards: Card[]): boolean {
    for (const [suit, n] of Object.entries(this.shown?.[seat] ?? {}) as [Suit, number][]) {
      if (cards.filter((c) => c.suit === suit).length + this.playedIn(seat, suit) < n) return false;
    }
    return true;
  }
}

function unplayedValues(suit: Suit, played: Card[]): number[] {
  const gone = new Set(played.filter((c) => c.suit === suit).map(value));
  return ALL_VALUES.filter((v) => !gone.has(v));
}

/** `gap` leaves out partner's cards in view, declarer's dummy (K6; see ai.py: GAP_PARTNER_CARDS). */
export const GAP_PARTNER_CARDS = true;

function gap(suit: Suit, hand: Card[], played: Card[], partner: Card[] | null = null): number {
  const mine = hand.filter((c) => c.suit === suit).map(value).sort((a, b) => b - a);
  if (mine.length < 2) return 99;
  const [top, second] = mine;
  const mineSet = new Set(mine);
  if (GAP_PARTNER_CARDS && partner) {
    for (const c of partner) if (c.suit === suit) mineSet.add(value(c));
  }
  return unplayedValues(suit, played)
    .filter((v) => !mineSet.has(v) && second < v && v < top).length;
}

function laterHoldings(player: Seat, hand: Card[], trick: AnyPlay[], played: Card[],
  visible: Partial<Record<Seat, Card[]>>, out: Record<string, Set<string>> | null = null,
  count: TableCount | null = null): Card[] {
  count ??= new TableCount(player, hand, trick, null, played, visible);
  const i = PLAYERS.indexOf(player);
  const later: Seat[] = [];
  for (let k = 1; k < 4 - trick.length; k++) later.push(PLAYERS[(i + k) % 4]);
  const opponents = later.filter((p) => p !== PARTNERS[player]);
  const pool = new Map<string, Card>();
  if (opponents.some((p) => !(p in visible))) {
    for (const c of count.unseen) pool.set(cardKey(c), c);
  }
  // An opponent who has shown out of a suit holds none of it (see ai.py).
  if (out) {
    for (const p of opponents) {
      if (!(p in visible) && out[p]?.size) {
        for (const [k, c] of [...pool]) if (out[p].has(c.suit)) pool.delete(k);
      }
    }
  }
  for (const p of opponents) {
    for (const c of visible[p] ?? []) pool.set(cardKey(c), c);
  }
  return [...pool.values()];
}

function winningSuit(cards: Card[], trump: string | null): string {
  if (isSuit(trump) && cards.some((c) => c.suit === trump)) return trump;
  return cards[0].suit;
}

function outlook(player: Seat, c: Card, trick: AnyPlay[], trump: string | null,
  later: Card[], voidChance = 1.0): [string, number] {
  const plays: AnyPlay[] = [...trick, [player, c]];
  const holder = resolveTrick(plays, trump);
  const suit = winningSuit(plays.map(([, x]) => x), trump);
  const ours = [player, PARTNERS[player]] as string[];
  // An overruff only comes if the opponent is out of the led suit (see ai.py).
  let takers = 0;
  let follows = 0;
  for (const l of later) {
    if (l.suit === suit && !ours.includes(resolveTrick([...plays, [AI_TAG, l]], trump))) {
      takers++;
      if (l.suit === plays[0][1].suit) follows++;
    }
  }
  return [holder, follows + voidChance * (takers - follows)];
}

/** Port of ai.visible_hands: dummy, and declarer's hand for the declaring side. */
export function visibleHands(seat: Seat, contract: { dummy: Seat; declarer: Seat },
  hands: Record<Seat, Card[]>): Partial<Record<Seat, Card[]>> {
  const view: Partial<Record<Seat, Card[]>> = { [contract.dummy]: hands[contract.dummy] };
  if (seat === contract.dummy || seat === contract.declarer) view[contract.declarer] = hands[contract.declarer];
  return view;
}

/** `played`: every card from completed tricks. `visible`: hands every seat
 *  can see (the dummy, once exposed). */
export function aiPlay(player: Seat, hand: Card[], trick: AnyPlay[], trump: string | null,
  played: Card[], visible: Partial<Record<Seat, Card[]>> = {},
  history: AnyPlay[][] | null = null, shown: Shown | null = null): Card {
  const led = trick.length ? trick[0][1].suit : null;
  const legal = legalPlays(hand, led);
  if (NO_PEEK_OPENING_LEAD && !trick.length && !played.length) visible = {};
  if (!AUCTION_IN_PLAY) shown = null;
  const count = new TableCount(player, hand, trick, trump, played, visible, history, shown);
  if (!trick.length && !played.length && shown) {
    const lead0 = partnerSuitLead(player, hand, trump, shown)
      ?? fitLead(player, hand, trump, shown, history, visible, count);
    if (lead0 !== null) return lead0;
  }
  let choice: Card;
  if (!trick.length) {
    let sure: Card | null = null;
    let ruffed: Card | null = null;
    const draw = DRAW_TRUMPS ? drawPlan(player, hand, trump, played, visible, history, shown, count) : null;
    const chosen = (draw === FUTILE_DRAW ? null : draw)
      ?? (ENTRY_TO_DRAW ? entryToDraw(player, hand, trump, played, visible, history, shown, count) : null)
      ?? (RUFF_LEAD ? ruffLead(player, hand, trump, played, visible, count) : null)
      ?? (RUN_LONG_SUIT ? runLongSuit(player, hand, trump, played, visible, history, shown, count) : null)
      ?? (RUFF_RETURN && !(PARTNERS[player] in visible) ? (ruffed = ruffReturn(player, hand, trump, history, visible, shown, count)) : null)
      ?? (SURE_LEAD ? (sure = sureLead(player, hand, trump, played, visible, history, count)) : null)
      ?? (shown && !(PARTNERS[player] in visible) ? fitLead(player, hand, trump, shown, history, visible, count) : null)
      ?? (NT_DEFENCE_SUIT ? ntDefenceSuit(player, hand, trump, history, visible, count) : null)
      ?? (NT_LONG_LEAD ? ntLongLead(player, hand, trump, played, visible) : null);
    if (chosen !== null) {
      choice = chosen;
      // A sure trick is cashed as it is (see ai.py).
      if (DEFENDER_SUIT_PLAN && choice !== sure) {
        choice = defenderSuitPlan(player, hand, trump, played, visible, history, shown, choice, count) ?? choice;
      }
    } else {
      choice = fallbackLead(player, hand, trump, played, visible, count);
      if (IDLE_TRUMP_FOR_RUFF && choice.suit === trump) {
        const ruff = ruffForIdleTrump(player, hand, trump, played, visible, count);
        if (ruff !== null) choice = fallbackLead(player, hand.filter((c) => c.suit === ruff), trump, played, visible, count);
      }
      // COUNT_LEAD never leads a trump for the declaring side: ask _lead too (see ai.py).
      if (RUFF_NOT_DRAW && (draw === null || draw === FUTILE_DRAW)
        && (choice.suit === trump
          || lead(hand, trump, played, visible[PARTNERS[player]] ?? null).suit === trump)) {
        const ruff = ruffForIdleTrump(player, hand, trump, played, visible, count, true);
        if (ruff !== null) choice = fallbackLead(player, hand.filter((c) => c.suit === ruff), trump, played, visible, count);
      }
      if (NO_FUTILE_DRAW && draw === FUTILE_DRAW && choice.suit === trump) {
        const side = hand.filter((c) => c.suit !== trump);
        if (side.length) choice = fallbackLead(player, side, trump, played, visible, count);
      }
      if (DEFENDER_SUIT_PLAN) {
        choice = defenderSuitPlan(player, hand, trump, played, visible, history, shown, choice, count) ?? choice;
      }
      if (SURE_LEAD_DECLARER) {
        choice = sureLeadDeclarer(player, hand, trump, played, visible, history, choice.suit, count) ?? choice;
      }
      if (FORCE_DUMMY && choice.suit === trump) choice = forceDummy(player, hand, trump, visible, played, count) ?? choice;
    }
    if (TENACE_LEAD && played.length && !(sure !== null && sameCard(choice, sure))
        && !(ruffed !== null && sameCard(choice, ruffed))) {
      choice = awayFromTenace(player, hand, trump, played, visible, history, shown, choice, count);
    }
  }
  else if (trick.length === 3) {
    choice = playLast(legal, trick, trump, hand, played, count);
    if (LAST_SUIT_PLAN && PARTNERS[player] in visible) {
      choice = lastSuitPlan(player, hand, legal, trick, trump, played, visible, history, shown, choice, count);
    } else if (FOURTH_HAND_PLAN && Object.keys(visible).length) {
      choice = thirdHandPlan(player, hand, legal, trick, trump, played, visible, history, shown, choice, count);
    }
  }
  else {
    const out = SHOWOUT_MIDDLE && history !== null ? count.out : null;
    const voidChance = RUFF_IF_FOLLOWS && history !== null && trick.length === 2
      ? voidChanceOf(player, hand, trick, played, visible, history, out ?? count.out, count)
      : 1.0;
    choice = middlePlay(player, legal, trick, trump,
      laterHoldings(player, hand, trick, played, visible, out, count), voidChance);
    if (THIRD_SEES_LAST && trick.length === 2 && Object.keys(visible).length) {
      choice = thirdSeesLast(player, legal, trick, trump, visible, choice);
    }
    if (THIRD_HAND_PLAN && trick.length === 2 && Object.keys(visible).length) {
      choice = thirdHandPlan(player, hand, legal, trick, trump, played, visible, history, shown, choice, count);
    }
    if (DECLARER_THIRD_PLAN && trick.length === 2 && Object.keys(visible).length
        && PARTNERS[player] in visible) {
      choice = declarerThirdPlan(player, hand, legal, trick, trump, played, visible, history, shown, choice, count);
    }
  }

  const partner = PARTNERS[player];
  if (trick.length === 1 && Object.keys(visible).length && partner in visible && legal.length > 1) {
    choice = coverForPartner(player, hand, legal, trick, trump, played, visible, choice, history, shown, count);
  }
  else if (SECOND_HAND_COVER && trick.length === 1 && Object.keys(visible).length && legal.length > 1
    && (PLAYERS[(PLAYERS.indexOf(player) + 1) % 4] in visible
      || (SECOND_HAND_COVER_DUMMY_LED && trick[0][0] in visible && !(player in visible)))) {
    choice = coverUnseenPartner(player, hand, legal, trick, trump, played, visible, history, choice, shown, count);
  }

  if (RUFF_KEEPS_DRAW && trick.length) {
    choice = ruffForDraw(player, hand, trick, trump, played, visible, history, shown, choice, count) ?? choice;
  }

  if (LOCATED_SUIT_PLAN && trick.length) {
    choice = locatedSuitPlan(player, hand, legal, trick, trump, played, visible, history, choice, count);
  }

  const searched = history !== null && Object.keys(visible).length > 0 && legal.length > 1
    && hand.length <= (DEEP_ENDGAME ? DEEP_ENDGAME_CARDS : ENDGAME_CARDS);
  if (COUNT_DISCARD && trick.length && history !== null && !searched) {
    choice = countDiscard(player, hand, trick, trump, visible, choice, count) ?? choice;
  }

  if (DISCARD_SUIT_PLAN && trick.length) {
    choice = discardSuitPlan(player, hand, trick, trump, played, visible, history, choice, count);
  }

  if (!searched && SAMPLED_SEARCH && history !== null && Object.keys(visible).length > 0
      && legal.length > 1
      && (PARTNERS[player] in visible ? hand.length <= SAMPLED_SEARCH_CARDS
        : ((SAMPLED_DEFENCE_LEAD && !trick.length
            && ((trump !== null && (SUITS as readonly string[]).includes(trump)) || SAMPLED_DEFENCE_LEAD_NT))
          || (SAMPLED_DEFENCE_PLAY && trick.length > 0 && !inPlayReplay))
          && hand.length <= SAMPLED_DEFENCE_CARDS)) {
    const tied = sampledBest(player, hand, trick, trump, played, visible, history, legal, shown, count);
    if (tied) {
      if (!tied.some((c) => cardKey(c) === cardKey(choice))) choice = minBy(tied, (c) => [value(c)]);
    }
  }

  if (searched) {
    const totals = endgameTotals(player, hand, trick, trump, played, visible, history, legal, shown, count);
    if (totals) {
      const best = Math.max(...totals.values());
      const tied = legal.filter((c) => totals.get(cardKey(c)) === best);
      if (!tied.some((c) => cardKey(c) === cardKey(choice))) choice = minBy(tied, (c) => [value(c)]);
    }
  }
  return choice;
}

// ── Second hand, partner last and in view (see ai.py) ────────────────────────

/** Second hand, partner last, discards rather than ruffs on a tie (see ai.py). */
export const RUFF_TIE_DISCARD = true;

function coverForPartner(player: Seat, hand: Card[], legal: Card[], trick: AnyPlay[], trump: string | null,
  played: Card[], visible: Partial<Record<Seat, Card[]>>, choice: Card,
  history: AnyPlay[][] | null = null, shown: Shown | null = null, count: TableCount | null = null): Card {
  count ??= new TableCount(player, hand, trick, trump, played, visible, history, shown);
  const partner = PARTNERS[player];
  const third = PLAYERS[(PLAYERS.indexOf(player) + 1) % 4];
  const ledSuit = trick[0][1].suit;
  let candidates: Card[];
  if (third in visible) {
    candidates = [...visible[third]!];
  } else {
    // The whole hand, not just the legal cards (see ai.py).
    candidates = [...count.unseen];
  }
  const follows = candidates.filter((c) => c.suit === ledSuit);
  const options = [...follows];
  if (!follows.length || !(third in visible)) {
    if (isSuit(trump) && trump !== ledSuit) {
      const ruffs = candidates.filter((c) => c.suit === trump);
      if (ruffs.length) options.push(minBy(ruffs, (c) => [value(c)]));
    }
    const discards = candidates.filter((c) => c.suit !== ledSuit && c.suit !== trump);
    if (discards.length) options.push(minBy(discards, cardOrder));
  }
  if (!options.length) return choice;
  const ours = new Set<string>([player, partner]);
  const score = (c: Card): number => {
    let wins = 0;
    for (const opp of options) {
      const plays: AnyPlay[] = [...trick, [player, c], [third, opp]];
      if (legalPlays(visible[partner]!, ledSuit).some(
        (reply) => ours.has(resolveTrick([...plays, [partner, reply]], trump)))) wins++;
    }
    return wins;
  };
  const scores = new Map(legal.map((c) => [cardKey(c), score(c)]));
  const best = Math.max(...scores.values());
  let tied = legal.filter((c) => scores.get(cardKey(c)) === best);
  if (RUFF_TIE_DISCARD && isSuit(trump) && ledSuit !== trump) {
    // A ruff that wins no more often than a discard spends a trump for nothing (see ai.py).
    const side = tied.filter((c) => c.suit !== trump);
    if (side.length && side.length < tied.length) tied = side;
  }
  if (COVER_SUIT_PLAN && COVER_KEEP_MASTER && tied.length > 1 && tied.every((c) => c.suit === ledSuit)) {
    // The suit's top unplayed card isn't spent on a tie (see ai.py).
    const top = count.master(ledSuit)!;
    if (cardKey(top) !== cardKey(choice)) tied = tied.filter((c) => cardKey(c) !== cardKey(top));
  }
  if (COVER_SUIT_PLAN && tied.length > 1) {
    const planned = coverSuitPlan(player, hand, tied, trick, trump, played, visible, history, shown, count);
    if (planned) {
      const top = Math.max(...planned.values());
      tied = tied.filter((c) => planned.get(cardKey(c)) === top);
      if (COVER_PLAN_LOW) return minBy(tied, (c) => [value(c)]);
    }
  }
  if (tied.some((c) => cardKey(c) === cardKey(choice))) return choice;
  return minBy(tied, (c) => [value(c)]);
}

// ── Second hand keeps the card that wins later (see ai.py) ───────────────────

export const COVER_SUIT_PLAN = true;
export const COVER_PLAN_LOW = true;
export const LAST_SUIT_PLAN = true;
export const COVER_KEEP_MASTER = true;

/** Our tricks in the led suit after each card of `tied`, summed over the layouts
 *  of its unseen cards between the opponents, or null (see ai.py `_cover_suit_plan`). */
function coverSuitPlan(player: Seat, hand: Card[], tied: Card[], trick: AnyPlay[], trump: string | null,
  played: Card[], visible: Partial<Record<Seat, Card[]>>, history: AnyPlay[][] | null,
  shown: Shown | null, count: TableCount | null = null): Map<string, number> | null {
  const led = trick[0][1].suit;
  const partner = PARTNERS[player];
  if (history === null || !(partner in visible) || tied.some((c) => c.suit !== led)
    || trick.slice(1).some(([, c]) => c.suit !== led && c.suit === trump)) return null;
  const i = PLAYERS.indexOf(player);
  const seat = (p: Seat) => (PLAYERS.indexOf(p) - i + 4) % 4;
  const left = PLAYERS[(i + 1) % 4], right = PLAYERS[(i + 3) % 4];
  if (left in visible || right in visible) return null;
  const tc = count ?? new TableCount(player, hand, trick, trump, played, visible, history, shown);
  const unseenSuit = tc.unseenIn(led);
  if (unseenSuit.length > SUIT_PLAN_MAX_UNSEEN) return null;
  const out = tc.out;
  const ruffs = [false, false, false, false];       // no ruffs (see ai.py)
  const down = new Map<Seat, Card>(trick as [Seat, Card][]);
  const size = (p: Seat) => tc.size(p);
  const others = tc.unseen.length - unseenSuit.length;
  const floor = (p: Seat) => tc.floor(p, led);
  const held = (p: Seat, cards: number[]): Trumps => {
    const d = down.get(p);
    return [...cards, ...(d && d.suit === led ? [value(d)] : [])].sort((a, b) => a - b);
  };
  const own = held(player, hand.filter((c) => c.suit === led).map(value));
  const theirs = held(partner, visible[partner]!.filter((c) => c.suit === led).map(value));
  const plays: [number, PlanCard][] = trick.map(([p, c]) => [seat(p as Seat), c.suit === led ? value(c) : null]);
  const downSeats = new Set(plays.map(([k]) => k));
  const order = [...plays.map(([k]) => k), 0, ...[1, 2, 3].filter((k) => !downSeats.has(k))];
  const memo = SUIT_PLAN_MEMO;
  if (memo.size > POSITION_MEMO_MAX) memo.clear();
  const totals = new Map(tied.map((c) => [cardKey(c), 0]));
  let weights = 0;
  for (let n = 0; n <= unseenSuit.length; n++) {
    for (const picked of combinations(unseenSuit.length, n)) {
      const toLeft = picked.map((k) => unseenSuit[k]);
      const toRight = unseenSuit.filter((v) => !toLeft.includes(v));
      if ((toLeft.length && out[left].has(led)) || (toRight.length && out[right].has(led))) continue;
      if (toLeft.length > size(left) || toRight.length > size(right)) continue;
      if (toLeft.length < floor(left) || toRight.length < floor(right)) continue;
      const weight = choose(others, size(left) - toLeft.length);
      if (!weight) continue;
      const hands = [own, held(left, toLeft), theirs, held(right, toRight)] as unknown as PlanHands;
      weights += weight;
      for (const c of tied) {
        totals.set(cardKey(c), totals.get(cardKey(c))!
          + weight * planTrick(hands, ruffs, [...plays, [0, value(c)]], order, memo));
      }
    }
  }
  return weights ? totals : null;
}

/** Of the cards that keep the trick for us, the one the suit plan rates best (see ai.py). */
function lastSuitPlan(player: Seat, hand: Card[], legal: Card[], trick: AnyPlay[], trump: string | null,
  played: Card[], visible: Partial<Record<Seat, Card[]>>, history: AnyPlay[][] | null,
  shown: Shown | null, choice: Card, count: TableCount | null = null): Card {
  const ours = new Set<string>([player, PARTNERS[player]]);
  let winning = legal.filter((c) => ours.has(resolveTrick([...trick, [player, c]], trump)));
  if (PARTNER_WINS_NO_RUFF && trump !== null && isSuit(trump) && choice.suit !== trump
      && !legal.some((c) => c.suit === trick[0][1].suit)) {
    winning = winning.filter((c) => c.suit !== trump);   // no ruff of partner's trick
  }
  if (!winning.some((c) => cardKey(c) === cardKey(choice)) || winning.length < 2) return choice;
  const planned = coverSuitPlan(player, hand, winning, trick, trump, played, visible, history, shown, count);
  if (!planned) return choice;
  const top = Math.max(...planned.values());
  if (planned.get(cardKey(choice)) === top) return choice;
  return minBy(winning.filter((c) => planned.get(cardKey(c)) === top), (c) => [value(c)]);
}

// ── Declarer's side third hand, the suit counted (see ai.py) ────────────────

/** 0 off, 1 trumps and notrump, 2 any suit (see ai.py). */
export const DECLARER_THIRD_PLAN: number = 1;

/** The card of `legal` that takes the most tricks in the led suit over the unseen
 *  layouts, else `choice` (see ai.py `_declarer_third_plan`). */
function declarerThirdPlan(player: Seat, hand: Card[], legal: Card[], trick: AnyPlay[],
  trump: string | null, played: Card[], visible: Partial<Record<Seat, Card[]>>,
  history: AnyPlay[][] | null, shown: Shown | null, choice: Card,
  count: TableCount | null = null): Card {
  const led = trick[0][1].suit;
  if (legal.length < 2 || legal.some((c) => c.suit !== led)) return choice;
  if (DECLARER_THIRD_PLAN < 2 && trump !== null && isSuit(trump) && led !== trump) return choice;
  const planned = coverSuitPlan(player, hand, legal, trick, trump, played, visible, history, shown, count);
  if (!planned) return choice;
  const top = Math.max(...planned.values());
  if (planned.get(cardKey(choice)) === top) return choice;
  return minBy(legal.filter((c) => planned.get(cardKey(c)) === top), (c) => [value(c)]);
}

// ── Every card of the suit located (see ai.py) ───────────────────────────────

/** 0 off, 1 trumps and notrump only, 2 any suit (see ai.py). */
export const LOCATED_SUIT_PLAN: number = 1;

/** The card of `legal` that takes the most tricks in the led suit when every card
 *  of it is located, else `choice` (see ai.py `_located_suit_plan`). */
function locatedSuitPlan(player: Seat, hand: Card[], legal: Card[], trick: AnyPlay[], trump: string | null,
  played: Card[], visible: Partial<Record<Seat, Card[]>>, history: AnyPlay[][] | null, choice: Card,
  count: TableCount | null = null): Card {
  if (!trick.length || !Object.keys(visible).length || history === null || legal.length < 2) return choice;
  const led = trick[0][1].suit;
  if (legal.some((c) => c.suit !== led)) return choice;
  if (LOCATED_SUIT_PLAN < 2 && isSuit(trump) && led !== trump) return choice;
  if (trick.slice(1).some(([, c]) => c.suit === trump && c.suit !== led)) return choice;
  const tc = count ?? new TableCount(player, hand, trick, trump, played, visible, history);
  const unseen = tc.unseenIn(led);
  const out = tc.out;
  const hidden = PLAYERS.filter((p) => p !== player && !(p in visible) && !out[p].has(led));
  if (unseen.length && hidden.length !== 1) return choice;
  const i = PLAYERS.indexOf(player);
  const seat = (p: Seat) => (PLAYERS.indexOf(p) - i + 4) % 4;
  const down = new Map<Seat, Card>(trick as [Seat, Card][]);
  const held = (p: Seat): Trumps => {
    let vals: number[];
    if (p === player) vals = hand.filter((c) => c.suit === led).map(value);
    else if (p in visible) vals = visible[p]!.filter((c) => c.suit === led).map(value);
    else vals = hidden.includes(p) ? [...unseen] : [];
    const d = down.get(p);
    if (d && d.suit === led) vals.push(value(d));
    return vals.sort((a, b) => a - b);
  };
  const hands = [0, 1, 2, 3].map((k) => held(PLAYERS[(i + k) % 4])) as unknown as PlanHands;
  const ruffs = [false, false, false, false];
  const plays: [number, PlanCard][] = trick.map(([p, c]) => [seat(p as Seat), c.suit === led ? value(c) : null]);
  const downSeats = new Set(plays.map(([k]) => k));
  const order = [...plays.map(([k]) => k), 0, ...[1, 2, 3].filter((k) => !downSeats.has(k))];
  const memo = SUIT_PLAN_MEMO;
  if (memo.size > POSITION_MEMO_MAX) memo.clear();
  const score = new Map(legal.map((c) => [cardKey(c),
    planTrick(hands, ruffs, [...plays, [0, value(c)]], order, memo)]));
  const best = Math.max(...score.values());
  if (score.get(cardKey(choice)) === best) return choice;
  return minBy(legal.filter((c) => score.get(cardKey(c)) === best), (c) => [value(c)]);
}

// ── Which card of a located suit to discard (see ai.py) ─────────────────────

export const DISCARD_SUIT_PLAN = true;

/** The card of discard `choice`'s suit to throw: `choice` unless the suit, every
 *  card located, shows it takes a trick some other card of it doesn't
 *  (see ai.py `_discard_suit_plan`). */
function discardSuitPlan(player: Seat, hand: Card[], trick: AnyPlay[], trump: string | null,
  played: Card[], visible: Partial<Record<Seat, Card[]>>, history: AnyPlay[][] | null, choice: Card,
  count: TableCount | null = null): Card {
  if (!Object.keys(visible).length || history === null) return choice;
  const suit = choice.suit;
  if (suit === trick[0][1].suit || (isSuit(trump) && suit === trump)) return choice;
  const mine = hand.filter((c) => c.suit === suit);
  if (mine.length < 2) return choice;
  const tc = count ?? new TableCount(player, hand, trick, trump, played, visible, history);
  const unseen = tc.unseenIn(suit);
  const out = tc.out;
  const hidden = PLAYERS.filter((p) => p !== player && !(p in visible) && !out[p].has(suit));
  if (unseen.length && hidden.length !== 1) return choice;
  const i = PLAYERS.indexOf(player);
  const held = (p: Seat): Trumps => {
    if (p in visible && p !== player) return visible[p]!.filter((c) => c.suit === suit).map(value).sort((a, b) => a - b);
    return hidden.includes(p) ? [...unseen] : [];
  };
  const others = [1, 2, 3].map((k) => held(PLAYERS[(i + k) % 4]));
  if (!others[0].length && !others[2].length) return choice;
  const ruffs = [false, false, false, false];
  const memo = SUIT_PLAN_MEMO;
  if (memo.size > POSITION_MEMO_MAX) memo.clear();
  const score = new Map(mine.map((c) => {
    const rest = mine.filter((d) => cardKey(d) !== cardKey(c)).map(value).sort((a, b) => a - b);
    return [cardKey(c), planSuit([rest, ...others] as unknown as PlanHands, ruffs, null, memo)];
  }));
  const best = Math.max(...score.values());
  if (score.get(cardKey(choice)) === best) return choice;
  return maxBy(mine.filter((c) => score.get(cardKey(c)) === best), (c) => [value(c)]);
}

// ── Second hand, dummy third and partner last, unseen (see ai.py) ───────────

export const SECOND_HAND_COVER = true;
/** Of the cards the suit plan scores within COVER_PARTNER_SIGHT_SHARE of its
 *  best, second hand plays the one with partner's best one-trick chances (see ai.py). */
export const COVER_PARTNER_SIGHT: boolean = false;
export const COVER_PARTNER_SIGHT_SHARE = 0.15;
/** ...and also when dummy led, declarer third and partner last (see ai.py). */
export const SECOND_HAND_COVER_DUMMY_LED = true;

/** Our tricks in the led suit after each of `cards`, summed over the layouts of
 *  its unseen cards between partner and declarer, or null (see ai.py `_unseen_partner_plan`). */
function unseenPartnerPlan(player: Seat, hand: Card[], cards: Card[], trick: AnyPlay[], trump: string | null,
  played: Card[], visible: Partial<Record<Seat, Card[]>>, history: AnyPlay[][] | null,
  shown: Shown | null, count: TableCount | null = null): Map<string, number> | null {
  const led = trick[0][1].suit;
  const partner = PARTNERS[player];
  if (history === null || cards.some((c) => c.suit !== led)) return null;
  const i = PLAYERS.indexOf(player);
  const seat = (p: Seat) => (PLAYERS.indexOf(p) - i + 4) % 4;
  const left = PLAYERS[(i + 1) % 4];
  if (partner in visible || (left in visible) === (PLAYERS[(i + 3) % 4] in visible)) return null;
  const [shownSeat, right] = left in visible
    ? [left, PLAYERS[(i + 3) % 4]] : [PLAYERS[(i + 3) % 4], left];
  const tc = count ?? new TableCount(player, hand, trick, trump, played, visible, history, shown);
  const unseenSuit = tc.unseenIn(led);
  if (unseenSuit.length > SUIT_PLAN_MAX_UNSEEN) return null;
  const out = tc.out;
  const ruffs = [false, false, false, false];
  const down = new Map<Seat, Card>(trick as [Seat, Card][]);
  const size = (p: Seat) => tc.size(p);
  const others = tc.unseen.length - unseenSuit.length;
  const floor = (p: Seat) => tc.floor(p, led);
  const held = (p: Seat, vals: number[]): Trumps => {
    const d = down.get(p);
    return [...vals, ...(d && d.suit === led ? [value(d)] : [])].sort((a, b) => a - b);
  };
  const own = held(player, hand.filter((c) => c.suit === led).map(value));
  const dummy = held(shownSeat, visible[shownSeat]!.filter((c) => c.suit === led).map(value));
  const plays: [number, PlanCard][] = trick.map(([p, c]) => [seat(p as Seat), c.suit === led ? value(c) : null]);
  const downSeats = new Set(plays.map(([k]) => k));
  const order = [...plays.map(([k]) => k), 0, ...[1, 2, 3].filter((k) => !downSeats.has(k))];
  const memo = SUIT_PLAN_MEMO;
  if (memo.size > POSITION_MEMO_MAX) memo.clear();
  const totals = new Map(cards.map((c) => [cardKey(c), 0]));
  let weights = 0;
  for (let n = 0; n <= unseenSuit.length; n++) {
    for (const picked of combinations(unseenSuit.length, n)) {
      const toPartner = picked.map((k) => unseenSuit[k]);
      const toRight = unseenSuit.filter((v) => !toPartner.includes(v));
      if ((toPartner.length && out[partner].has(led)) || (toRight.length && out[right].has(led))) continue;
      if (toPartner.length > size(partner) || toRight.length > size(right)) continue;
      if (toPartner.length < floor(partner) || toRight.length < floor(right)) continue;
      const weight = choose(others, size(partner) - toPartner.length);
      if (!weight) continue;
      const hands = (shownSeat === left
        ? [own, dummy, held(partner, toPartner), held(right, toRight)]
        : [own, held(right, toRight), held(partner, toPartner), dummy]) as unknown as PlanHands;
      weights += weight;
      for (const c of cards) {
        totals.set(cardKey(c), totals.get(cardKey(c))!
          + weight * planTrick(hands, ruffs, [...plays, [0, value(c)]], order, memo));
      }
    }
  }
  return weights ? totals : null;
}

/** Third hand on defence plays the led suit out over the layouts of its unseen
 *  cards: 0 off, 1 with declarer last, 2 also with dummy last (see ai.py). */
export const THIRD_HAND_PLAN: number = 2;
/** Fourth hand on defence, following suit, plays the led suit out with the third-hand plan (see ai.py). */
export const FOURTH_HAND_PLAN = true;

/** Port of ai._third_hand_plan. */
function thirdHandPlan(player: Seat, hand: Card[], legal: Card[], trick: AnyPlay[], trump: string | null,
  played: Card[], visible: Partial<Record<Seat, Card[]>>, history: AnyPlay[][] | null,
  shown: Shown | null, choice: Card, count: TableCount | null = null): Card {
  const led = trick[0][1].suit;
  const partner = PARTNERS[player];
  const i = PLAYERS.indexOf(player);
  const left = PLAYERS[(i + 1) % 4], right = PLAYERS[(i + 3) % 4];
  if (history === null || legal.length < 2 || legal.some((c) => c.suit !== led)
    || partner in visible || player in visible) return choice;
  let dummySeat: Seat, declarer: Seat;
  if (left in visible) {
    if (THIRD_HAND_PLAN < 2) return choice;
    dummySeat = left; declarer = right;
  } else if (right in visible) {
    dummySeat = right; declarer = left;
  } else return choice;
  if (trick.some(([, c]) => c.suit === trump && c.suit !== led)) return choice;
  const seat = (p: Seat) => (PLAYERS.indexOf(p) - i + 4) % 4;
  const tc = count ?? new TableCount(player, hand, trick, trump, played, visible, history, shown);
  const unseenSuit = tc.unseenIn(led);
  if (unseenSuit.length > SUIT_PLAN_MAX_UNSEEN) return choice;
  const out = tc.out;
  const ruffs = [false, false, false, false];
  if (isSuit(trump) && led !== trump) {
    ruffs[seat(dummySeat)] = visible[dummySeat]!.some((c) => c.suit === trump);
    ruffs[seat(declarer)] = !out[declarer].has(trump!);
  }
  const down = new Map<Seat, Card>(trick as [Seat, Card][]);
  const size = (p: Seat) => tc.size(p);
  const others = tc.unseen.length - unseenSuit.length;
  const floor = (p: Seat) => tc.floor(p, led);
  const held = (p: Seat, vals: number[]): Trumps => {
    const d = down.get(p);
    return [...vals, ...(d && d.suit === led ? [value(d)] : [])].sort((a, b) => a - b);
  };
  const own = held(player, hand.filter((c) => c.suit === led).map(value));
  const seenDummy = held(dummySeat, visible[dummySeat]!.filter((c) => c.suit === led).map(value));
  const plays: [number, PlanCard][] = trick.map(([p, c]) => [seat(p as Seat), c.suit === led ? value(c) : null]);
  const downSeats = new Set(plays.map(([k]) => k));
  const order = [...plays.map(([k]) => k), 0, ...[1, 2, 3].filter((k) => !downSeats.has(k))];
  const memo = SUIT_PLAN_MEMO;
  if (memo.size > POSITION_MEMO_MAX) memo.clear();
  const totals = new Map(legal.map((c) => [cardKey(c), 0]));
  let weights = 0;
  for (let n = 0; n <= unseenSuit.length; n++) {
    for (const picked of combinations(unseenSuit.length, n)) {
      const toPartner = picked.map((k) => unseenSuit[k]);
      const toDeclarer = unseenSuit.filter((v) => !toPartner.includes(v));
      if ((toPartner.length && out[partner].has(led)) || (toDeclarer.length && out[declarer].has(led))) continue;
      if (toPartner.length > size(partner) || toDeclarer.length > size(declarer)) continue;
      if (toPartner.length < floor(partner) || toDeclarer.length < floor(declarer)) continue;
      const weight = choose(others, size(partner) - toPartner.length);
      if (!weight) continue;
      const hands: Trumps[] = [own, own, own, own];
      hands[seat(partner)] = held(partner, toPartner);
      hands[seat(declarer)] = held(declarer, toDeclarer);
      hands[seat(dummySeat)] = seenDummy;
      weights += weight;
      for (const c of legal) {
        totals.set(cardKey(c), totals.get(cardKey(c))!
          + weight * planTrick(hands as unknown as PlanHands, ruffs, [...plays, [0, value(c)]], order, memo));
      }
    }
  }
  if (!weights) return choice;
  const best = Math.max(...totals.values());
  if (totals.get(cardKey(choice)) === best) return choice;
  return minBy(legal.filter((c) => totals.get(cardKey(c)) === best), (c) => [value(c)]);
}

function coverUnseenPartner(player: Seat, hand: Card[], legal: Card[], trick: AnyPlay[], trump: string | null,
  played: Card[], visible: Partial<Record<Seat, Card[]>>, history: AnyPlay[][] | null, choice: Card,
  shown: Shown | null, count: TableCount | null = null): Card {
  const led = trick[0][1].suit;
  if (!legal.some((c) => c.suit === led)) return choice;
  let scores: Map<string, number> | null = null;
  if (legal.every((c) => c.suit === led)) {
    scores = unseenPartnerPlan(player, hand, legal, trick, trump, played, visible, history, shown, count);
  }
  if (scores === null) {
    if (!(PLAYERS[(PLAYERS.indexOf(player) + 1) % 4] in visible)) return choice;
    scores = partnerChances(player, hand, legal, trick, trump, played, visible, history, count);
  }
  const best = Math.max(...scores.values());
  let tied = COVER_PARTNER_SIGHT
    ? legal.filter((c) => scores!.get(cardKey(c))! >= best * (1 - COVER_PARTNER_SIGHT_SHARE) - 1e-9)
    : legal.filter((c) => scores!.get(cardKey(c))! >= best - 1e-9);
  if (COVER_PARTNER_SIGHT && tied.length > 1 && PLAYERS[(PLAYERS.indexOf(player) + 1) % 4] in visible) {
    // Partner can't see my cards: the cover that lets partner's honour win (see ai.py).
    const chances = partnerChances(player, hand, tied, trick, trump, played, visible, history, count);
    const top = Math.max(...chances.values());
    tied = tied.filter((c) => chances.get(cardKey(c))! >= top - 1e-9);
  }
  if (tied.some((c) => sameCard(c, choice))) return choice;
  return minBy(tied, (c) => [value(c)]);
}

/** After dummy's best reply to each card, the chance partner holds a card that
 *  wins the trick for us, at even odds a card (see ai.py `_partner_chances`). */
function partnerChances(player: Seat, hand: Card[], legal: Card[], trick: AnyPlay[], trump: string | null,
  played: Card[], visible: Partial<Record<Seat, Card[]>>, history: AnyPlay[][] | null,
  count: TableCount | null = null): Map<string, number> {
  const led = trick[0][1].suit;
  const partner = PARTNERS[player];
  const third = PLAYERS[(PLAYERS.indexOf(player) + 1) % 4];
  count ??= new TableCount(player, hand, trick, trump, played, visible, history);
  let unseen = count.unseenCards(led);
  if (history !== null && count.out[partner].has(led)) unseen = [];
  const ours = new Set<string>([player, partner]);
  const replies = legalPlays(visible[third]!, led);
  const chance = (card: Card): number => {
    let worst = 1.0;
    for (const opp of replies) {
      const plays: AnyPlay[] = [...trick, [player, card], [third, opp]];
      const wins = unseen.filter((r) => ours.has(resolveTrick([...plays, [partner, r]], trump))).length;
      const lone = ours.has(resolveTrick(plays, trump)) ? 0.5 ** unseen.length : 0.0;
      worst = Math.min(worst, 1.0 - 0.5 ** wins + lone);
    }
    return worst;
  };
  return new Map(legal.map((c) => [cardKey(c), chance(c)]));
}

// ── Endgame: single dummy search (see ai.py) ─────────────────────────────────

export const ENDGAME_CARDS = 3;
/** Search every layout from DEEP_ENDGAME_CARDS a hand (see ai.py). */
export const DEEP_ENDGAME = true;
export const DEEP_ENDGAME_CARDS = 5;
/** One memory of searched positions (N/S tricks) for every search, robot and
 *  board, one table per trump suit, bounded (see ai.py). */
export const SHARED_POSITIONS = true;
const POSITION_MEMO = new Map<number, Map<string, number>>();
/** Smaller than ai.py's 2M: a phone holds the app's tables (see ai.py). */
const POSITION_MEMO_MAX = 600_000;

function positionMemo(trump: number, highest = false): Map<string, number> {
  // Belt's rule (the highest card wins) keeps its own tables: same positions, other values.
  const id = highest ? 100 + trump : trump;
  let table = POSITION_MEMO.get(id);
  if (!table) { table = new Map(); POSITION_MEMO.set(id, table); }
  if (table.size > POSITION_MEMO_MAX) dropOlderHalf(table);
  return table;
}

/** When a memory is full the older half goes, not all of it: wiping it whole
 *  made a search solve again positions it had just solved (see ai.py
 *  `_position_memo`). A Map keeps insertion order, so the first keys are the
 *  oldest. */
function dropOlderHalf<K, V>(table: Map<K, V>): void {
  let n = table.size >> 1;
  for (const key of table.keys()) {
    if (n-- <= 0) break;
    table.delete(key);
  }
}

/** Forget every searched position. A position's value doesn't depend on who
 *  looks or which layout led there, so this changes no card, only the time
 *  the next searches take. The table server calls it as each board ends, to
 *  keep its memory flat (see ai.py). The endgame's replayed calls
 *  (`callsAlike`) go too: they are the board's. */
export function clearPositionMemo(): void {
  POSITION_MEMO.clear();
  RELATIVE_SUITS.clear();
  REPLAY_MEMO.clear();
  SUIT_PLAN_MEMO.clear();
}

const cardOrder = (c: Card): number[] => [suitIndex(c.suit), value(c)];

// ── What the auction told the play (see ai.py) ───────────────────────────────

export const NO_PEEK_OPENING_LEAD = true;
export const SHOWOUT_MIDDLE = true;
export const AUCTION_IN_PLAY = true;
export const PARTNER_LEAD_MIN = 5;
/** Lead the top honour of partner's suit when partner showed PARTNER_HONOUR_JUDGE
 *  judgement points there (see ai.py). */
export const PARTNER_HONOUR_LEAD = true;
export const PARTNER_HONOUR_JUDGE = 4;
export const FIT_LEAD_MIN = 3;

/** A defender after the opening lead doesn't lead a suit where dummy plays last
 *  with a choice while another suit is safe (see ai.py, "Leading into dummy's choice"). */
export const TENACE_LEAD = true;
export const TENACE_LEAD_MINE = 1;
export const TENACE_LEAD_ABOVE = 0;

/** Dummy plays fourth to my lead in `suit` holding two of its cards with an
 *  unseen card between them, its best above all but TENACE_LEAD_ABOVE unseen. */
export function dummyChoiceLast(player: Seat, hand: Card[], suit: string,
  visible: Partial<Record<Seat, Card[]>>, count: TableCount): boolean {
  const dummy = PLAYERS[(PLAYERS.indexOf(player) + 3) % 4];
  const cards = (visible[dummy] ?? []).filter((c) => c.suit === suit).map(value).sort((a, b) => a - b);
  if (cards.length < 2) return false;
  const unseen = count.unseenIn(suit);
  let gap = false;
  for (let k = 0; k + 1 < cards.length && !gap; k++) {
    gap = unseen.some((u) => cards[k] < u && u < cards[k + 1]);
  }
  if (!gap) return false;
  if (unseen.filter((u) => u > cards[cards.length - 1]).length > TENACE_LEAD_ABOVE) return false;
  if (TENACE_LEAD_MINE) {
    const mine = hand.filter((c) => c.suit === suit).map(value);
    return mine.length > 0 && Math.max(...mine) > cards[0];
  }
  return true;
}

/** `choice`, or a lead in another suit when `choice` leads into dummy's choice
 *  and a safe suit is left: not trumps, not dummy's choice, not one dummy can ruff. */
function awayFromTenace(player: Seat, hand: Card[], trump: string | null, played: Card[],
  visible: Partial<Record<Seat, Card[]>>, history: AnyPlay[][] | null, shown: Shown | null,
  choice: Card, count: TableCount): Card {
  const partner = PARTNERS[player];
  const dummy = PLAYERS[(PLAYERS.indexOf(player) + 3) % 4];
  if (partner in visible || !(dummy in visible)) return choice;
  if (!dummyChoiceLast(player, hand, choice.suit, visible, count)) return choice;
  const dummySuits = new Set<string>(visible[dummy]!.map((c) => c.suit));
  const safe = hand.filter((c) => c.suit !== trump && c.suit !== choice.suit
    && !dummyChoiceLast(player, hand, c.suit, visible, count)
    && (trump === null || !dummySuits.has(trump) || dummySuits.has(c.suit)));
  if (!safe.length) return choice;
  let pick = fallbackLead(player, safe, trump, played, visible, count);
  if (DEFENDER_SUIT_PLAN) {
    pick = defenderSuitPlan(player, hand, trump, played, visible, history, shown, pick, count) ?? pick;
  }
  return pick;
}
export const RUFF_RETURN = true;
export const SHORT_LEAD_RETURN = true;
export const SHORT_LEAD_PCT = 20;
export const SHORT_LEAD_HONOUR = 9;

/** The fewest cards each seat's bidding showed in each suit. */
type SuitFloors = Partial<Record<Seat, Partial<Record<Suit, number>>>>;
/** Lengths by seat, and the judgement points alerts promise under `judge` (see ai.py). */
export type Shown = SuitFloors & { judge?: SuitFloors; auction?: ShownAuction };
/** The auction itself, for the endgame search to ask which hands would have bid it. */
export interface ShownAuction {
  vulnerability: Vulnerability;
  calls: [Seat, string][];
  alerts: Record<number, string>;
  /** Belt's play marks its auctions, so the Belt bidder is asked. */
  ruleset?: Ruleset;
  key?: string;
}

const SUIT_OF_SYM: Record<string, Suit> = { '\u2660': 'S', '\u2665': 'H', '\u2666': 'D', '\u2663': 'C' };
const SHOWN_RE = /(\d+)\+ ([\u2660\u2665\u2666\u2663](?: [\u2660\u2665\u2666\u2663])*)/g;
const EXACT_RE = /exactly (\d+) ([\u2660\u2665\u2666\u2663])/g;
const JUDGE_RE = /([\u2660\u2665\u2666\u2663]), (\d+)\+ judgement points/g;

/** The fewest cards each seat's alerts promise in each suit (see ai.py). */
export function shownLengths(calls: [Seat, string][], alerts: Record<number, string>,
  vulnerability: Vulnerability | null = null): Shown {
  const shown: Shown = { North: {}, East: {}, South: {}, West: {} };
  const judge: SuitFloors = { North: {}, East: {}, South: {}, West: {} };
  calls.forEach(([seat, call], i) => {
    const text = alerts[i] ?? '';
    if (naturalSuit(call, text)) {
      const s = call[1] as Suit;
      shown[seat]![s] = Math.max(shown[seat]![s] ?? 0, 1);
    }
    for (const m of text.matchAll(SHOWN_RE)) {
      for (const sym of m[2].split(' ')) {
        const s = SUIT_OF_SYM[sym];
        shown[seat]![s] = Math.max(shown[seat]![s] ?? 0, Number(m[1]));
      }
    }
    for (const m of text.matchAll(EXACT_RE)) {
      const s = SUIT_OF_SYM[m[2]];
      shown[seat]![s] = Math.max(shown[seat]![s] ?? 0, Number(m[1]));
    }
    for (const m of text.matchAll(JUDGE_RE)) {
      const s = SUIT_OF_SYM[m[1]];
      judge[seat]![s] = Math.max(judge[seat]![s] ?? 0, Number(m[2]));
    }
  });
  shown.judge = judge;
  if (vulnerability !== null) {
    shown.auction = { vulnerability, calls: calls.map(([p, c]) => [p, c] as [Seat, string]),
      alerts: { ...alerts } };
  }
  return shown;
}

/** Is `call` a bid of its own suit (see ai.py)? */
function naturalSuit(call: string, text: string): boolean {
  if (typeof call !== 'string' || call.length !== 2 || !/[0-9]/.test(call[0]) || !SUITS.includes(call[1] as Suit)) return false;
  const sym = Object.keys(SUIT_OF_SYM).find((k) => SUIT_OF_SYM[k] === call[1])!;
  return text.includes(sym) && !text.includes('Artificial') && !text.includes('Completing')
    && !text.includes('relay') && !text.includes(`short ${sym}`);
}

function playedIn(seat: Seat, suit: string, history: AnyPlay[][], trick: AnyPlay[]): number {
  let n = 0;
  for (const plays of [...history, trick]) for (const [p, c] of plays) if (p === seat && c.suit === suit) n++;
  return n;
}

function partnerSuitLead(player: Seat, hand: Card[], trump: string | null, shown: Shown): Card | null {
  const partner = PARTNERS[player];
  const mine = shown[partner] ?? {};
  const suits = (Object.entries(mine) as [Suit, number][])
    .filter(([s, n]) => n >= PARTNER_LEAD_MIN && s !== trump && hand.some((c) => c.suit === s))
    .map(([s]) => s);
  if (!suits.length) return null;
  const s = maxBy(suits, (t) => [mine[t]!, suitIndex(t)]);
  const cards = hand.filter((c) => c.suit === s).sort((a, b) => value(b) - value(a));
  const judged = shown.judge?.[partner]?.[s] ?? 0;
  if (PARTNER_HONOUR_LEAD && judged >= PARTNER_HONOUR_JUDGE && value(cards[0]) >= RANK_VALUE.J) return cards[0];
  return cards[Math.min(1, cards.length - 1)];
}

function fitLead(player: Seat, hand: Card[], trump: string | null, shown: Shown,
  history: AnyPlay[][] | null, visible: Partial<Record<Seat, Card[]>>,
  count: TableCount | null = null): Card | null {
  const partner = PARTNERS[player];
  count ??= new TableCount(player, hand, [], trump, [], visible, history, shown);
  const out = count.out;
  const dummySeat = (Object.keys(visible) as Seat[]).find((seat) => seat !== partner);
  const dummy = dummySeat === undefined ? null : visible[dummySeat]!;
  const theirs = shown[partner] ?? {};
  const suits: Suit[] = [];
  for (const s of Object.keys(theirs) as Suit[]) {
    const mine = hand.filter((c) => c.suit === s);
    if (s === trump || mine.length < FIT_LEAD_MIN || out[partner].has(s)
      || PLAYERS.some((p) => p !== player && p !== partner && out[p].has(s))
      || (dummy !== null && !dummy.some((c) => c.suit === s))) continue;
    suits.push(s);
  }
  if (!suits.length) return null;
  const s = maxBy(suits, (t) => [theirs[t]! + hand.filter((c) => c.suit === t).length, suitIndex(t)]);
  const cards = hand.filter((c) => c.suit === s).sort((a, b) => value(b) - value(a));
  return cards[Math.min(1, cards.length - 1)];
}

/** A suit partner has shown out of while partner may still hold a trump,
 *  or partner's opening-lead suit read as a singleton, for the ruff (see ai.py). */
/** A defender doesn't lead for partner's ruff when declarer's bid shows every
 *  trump left unseen (see ai.py's RUFF_RETURN_COUNTS_TRUMPS). */
export const RUFF_RETURN_COUNTS_TRUMPS = true;

function declarerHasEveryTrump(player: Seat, count: TableCount, visible: Partial<Record<Seat, Card[]>>,
  trump: string): boolean {
  const partner = PARTNERS[player];
  const dummy = (Object.keys(visible) as Seat[]).find((p) => p !== player && p !== partner);
  if (dummy === undefined) return false;
  const declarer = PLAYERS.find((p) => p !== player && p !== partner && p !== dummy)!;
  const unseen = count.unseenIn(trump).length;
  return unseen > 0 && count.floor(declarer, trump) >= unseen;
}

function ruffReturn(player: Seat, hand: Card[], trump: string | null, history: AnyPlay[][] | null,
  visible: Partial<Record<Seat, Card[]>>, shown: Shown | null, count: TableCount | null = null): Card | null {
  if (trump === null || !(SUITS as readonly string[]).includes(trump) || !history || !history.length) return null;
  const partner = PARTNERS[player];
  count ??= new TableCount(player, hand, [], trump, [], visible, history, shown);
  const out = count.out;
  if (out[partner].has(trump)) return null;
  if (RUFF_RETURN_COUNTS_TRUMPS && declarerHasEveryTrump(player, count, visible, trump)) return null;
  let cards = hand.filter((c) => c.suit !== trump && out[partner].has(c.suit));
  if (!cards.length && SHORT_LEAD_RETURN) {
    const suit = shortLead(player, hand, trump, history, visible, shown);
    cards = hand.filter((c) => c.suit === suit);
  }
  return cards.length ? minBy(cards, (c) => [value(c), suitIndex(c.suit)]) : null;
}

function comb(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}

/** The suit of partner's opening lead if it was a singleton at least
 *  SHORT_LEAD_PCT percent of the time (see ai.py `_short_lead`). */
function shortLead(player: Seat, hand: Card[], trump: string, history: AnyPlay[][],
  visible: Partial<Record<Seat, Card[]>>, shown: Shown | null): string | null {
  const [partner, lead] = history[0][0];
  if (partner !== PARTNERS[player]) return null;
  const suit = lead.suit;
  if (suit === trump || (shown?.[partner as Seat]?.[suit as Suit] ?? 0) >= 2) return null;
  if (history.slice(1).some((plays) => plays.some(([p, c]) => p === partner && c.suit === suit))) return null;
  const dummySeat = (Object.keys(visible) as Seat[]).find((p) => p !== player);
  if (dummySeat === undefined) return null;
  const dummy = visible[dummySeat]!;
  const declarer = PLAYERS.find((p) => p !== player && p !== partner && p !== dummySeat)!;
  const count = new TableCount(player, hand, [], trump, history.flatMap((plays) => plays.map(([, c]) => c)),
    { [dummySeat]: dummy }, history, shown);
  const unseen = count.unseen;
  const higher = unseen.filter((c) => c.suit === suit && value(c) > value(lead)).length;
  const lower = unseen.filter((c) => c.suit === suit && value(c) < value(lead)).length;
  const others = unseen.filter((c) => c.suit !== suit).length;
  let held = 13;
  for (const plays of history) for (const [p] of plays) if (p === partner) held--;
  const floor = Math.max(0, count.floor(declarer, suit));
  const total = higher + lower;
  const single = total >= floor ? comb(others, held) : 0;
  let longer = 0;
  if (value(lead) >= SHORT_LEAD_HONOUR) {
    // An honour's card says nothing: any split counts (see ai.py).
    for (let k = 1; k <= total; k++) {
      if (total - k >= floor && held - k >= 0) longer += comb(total, k) * comb(others, held - k);
    }
  } else {
    for (let j = 0; j <= lower; j++) {
      if (total - 1 - j >= floor && held - 1 - j >= 0) longer += higher * comb(lower, j) * comb(others, held - 1 - j);
    }
  }
  if (single === 0 || 100 * single < SHORT_LEAD_PCT * (single + longer)) return null;
  return suit;
}

function shownOut(history: AnyPlay[][], trick: AnyPlay[]): Record<string, Set<string>> {
  const out: Record<string, Set<string>> = {};
  for (const p of PLAYERS) out[p] = new Set();
  for (const plays of [...history, trick]) {
    if (!plays.length) continue;
    const ledSuit = plays[0][1].suit;
    for (const [seat, c] of plays.slice(1)) if (c.suit !== ledSuit) out[seat].add(ledSuit);
  }
  return out;
}

function search(hands: Record<string, Card[]>, trick: AnyPlay[], leader: Seat,
  trump: string | null, side: string, memo: Map<string, number>): number {
  if (trick.length === 4) {
    const winner = resolveTrick(trick, trump) as Seat;
    const won = PARTNERSHIP[winner] === side ? 1 : 0;
    if (!hands[winner].length) return won;
    return won + search(hands, [], winner, trump, side, memo);
  }
  let key: string | null = null;
  if (!trick.length) {
    key = leader + '|' + PLAYERS.map((p) => hands[p].map(cardOrder)
      .sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((o) => o.join('.')).join(',')).join('|');
    const hit = memo.get(key);
    if (hit !== undefined) return hit;
  }
  const seat = PLAYERS[(PLAYERS.indexOf(leader) + trick.length) % 4];
  const ledSuit = trick.length ? trick[0][1].suit : null;
  const ours = PARTNERSHIP[seat] === side;
  let best = ours ? -1 : 99;
  for (const c of legalPlays(hands[seat], ledSuit)) {
    const at = hands[seat].findIndex((x) => cardKey(x) === cardKey(c));
    hands[seat].splice(at, 1);
    const v = search(hands, [...trick, [seat, c]], leader, trump, side, memo);
    hands[seat].splice(at, 0, c);
    best = ours ? Math.max(best, v) : Math.min(best, v);
  }
  if (key !== null) memo.set(key, best);
  return best;
}

// ── The same search on bit patterns (see ai.py `_bit_search`) ─────────────
//
// A hand is four 13-bit suit masks (rank 0 = the 2), so legal moves, rank
// equivalence and position keys are integer operations. JS bit operators are
// 32-bit, so a 52-bit hand as in ai.py doesn't fit one number; four masks do.
// Same answers as `search`, so the same cards are played, faster.

/** hands[4 * seat + suit], seats in PLAYERS order, suits in SUITS order. */
type BitHands = number[];
/** A play in a trick: seat * 64 + 13 * suit + rank. */
const NS_SEAT = [true, false, true, false];
/** The seat winning a full trick: resolveTrick's rule on bit numbers. */
function bitWinner(trick: number[], trump: number, highest = false): number {
  let suit = ((trick[0] & 63) / 13) | 0;
  if (trump >= 0 && trick.some((t) => (((t & 63) / 13) | 0) === trump)) suit = trump;
  let top = -1, second = -1, topSeat = -1, secondSeat = -1;
  for (const t of trick) {
    const b = t & 63;
    if (((b / 13) | 0) !== suit) continue;
    if (b > top) { second = top; secondSeat = topSeat; top = b; topSeat = t >> 6; }
    else if (b > second) { second = b; secondSeat = t >> 6; }
  }
  return second >= 0 && !highest ? secondSeat : topSeat;
}

/** The memory's key: the leader and each suit's unplayed cards renumbered
 *  0, 1, 2, ... from the lowest, since a position's value depends only on how
 *  the cards still out rank against each other (see ai.py `_relative`). */
function relativeKey(leader: number, hands: BitHands): string {
  const out = new Array<number>(16);
  for (let suit = 0; suit < 4; suit++) {
    const m0 = hands[suit], m1 = hands[4 + suit], m2 = hands[8 + suit], m3 = hands[12 + suit];
    // Each suit's renumbering is kept: the same four holdings of a suit come
    // up again and again in one search (see ai.py `_relative`).
    const k = m0 * 2 ** 39 + m1 * 2 ** 26 + m2 * 8192 + m3;
    let r = RELATIVE_SUITS.get(k);
    if (r === undefined) {
      r = relativeSuit(m0, m1, m2, m3);
      if (RELATIVE_SUITS.size >= RELATIVE_SUITS_MAX) RELATIVE_SUITS.clear();
      RELATIVE_SUITS.set(k, r);
    }
    out[suit] = r[0]; out[4 + suit] = r[1]; out[8 + suit] = r[2]; out[12 + suit] = r[3];
  }
  return String.fromCharCode(leader, ...out);
}

/** One suit's four holdings (13 bits each, packed exactly in a double) to
 *  their renumbering. */
const RELATIVE_SUITS = new Map<number, number[]>();
const RELATIVE_SUITS_MAX = 200_000;

function relativeSuit(m0: number, m1: number, m2: number, m3: number): number[] {
  const out = [0, 0, 0, 0];
  let left = m0 | m1 | m2 | m3;
  let bit = 1;
  while (left) {
    const low = left & -left;
    left ^= low;
    if (m0 & low) out[0] |= bit;
    else if (m1 & low) out[1] |= bit;
    else if (m2 & low) out[2] |= bit;
    else out[3] |= bit;
    bit <<= 1;
  }
  return out;
}

/** The seat winning the cards played so far in a trick not yet complete:
 *  `bitWinner`'s rule (see ai.py `_trick_so_far`). */
function trickSoFar(trick: number[], trump: number, highest: boolean): number {
  return bitWinner(trick, trump, highest);
}

function popcount(m: number): number {
  m -= (m >>> 1) & 0x55555555;
  m = (m & 0x33333333) + ((m >>> 2) & 0x33333333);
  return (((m + (m >>> 4)) & 0x0F0F0F0F) * 0x01010101) >>> 24;
}

/** Tricks for N/S from here, both sides perfect (see ai.py `_bit_search`).
 *  The memo holds (lo, hi) bounds packed as lo * 16 + hi; `trump` is -1 in NT.
 *  The value is exact whatever order the cards are tried in; the order only
 *  decides how soon the search can stop. After the lead, the cards that leave
 *  the trick with the seat's side so far are tried first (each group low to
 *  high), and a position starts bounded by the tricks left, not 13. */
function bitSearch(hands: BitHands, trick: number[], leader: number, trump: number,
  memo: Map<string, number>, alpha = -1, beta = 14, highest = false): number {
  const n = trick.length;
  if (n === 4) {
    const winner = bitWinner(trick, trump, highest);
    const won = NS_SEAT[winner] ? 1 : 0;
    const w = 4 * winner;
    if (!(hands[w] | hands[w + 1] | hands[w + 2] | hands[w + 3])) return won;
    return won + bitSearch(hands, [], winner, trump, memo, alpha - won, beta - won, highest);
  }
  let key: string | null = null;
  let fresh = 0;
  if (!n) {
    const l4 = 4 * leader;
    // Never more tricks than are left.
    fresh = popcount(hands[l4]) + popcount(hands[l4 + 1]) + popcount(hands[l4 + 2])
      + popcount(hands[l4 + 3]);
    key = relativeKey(leader, hands);
    const hit = memo.get(key) ?? fresh;
    const lo = hit >> 4, hi = hit & 15;
    if (lo >= beta || lo === hi) return lo; // known exactly: never search an empty window
    if (hi <= alpha) return hi;
    if (lo > alpha) alpha = lo;
    if (hi < beta) beta = hi;
  }
  const a0 = alpha, b0 = beta;
  const seat = (leader + n) % 4;
  const s4 = 4 * seat;
  let only = -1;
  if (n) {
    const led = ((trick[0] & 63) / 13) | 0;
    if (hands[s4 + led]) only = led;
  }
  const moves: number[] = [];
  for (let suit = 0; suit < 4; suit++) {
    if (only >= 0 && suit !== only) continue;
    let mine = hands[s4 + suit];
    if (!mine) continue;
    let rest = 0;
    for (let p = 0; p < 4; p++) if (p !== seat) rest |= hands[4 * p + suit];
    for (const t of trick) {
      const b = t & 63;
      if (((b / 13) | 0) === suit) rest |= 1 << (b - 13 * suit);
    }
    let previous = -1;
    while (mine) {
      const low = mine & -mine;
      mine ^= low;
      const r = 31 - Math.clz32(low);
      // One card from each run with no other unplayed card between.
      if (previous >= 0 && !(rest & (((1 << r) - 1) ^ ((1 << (previous + 1)) - 1)))) {
        previous = r;
        continue;
      }
      previous = r;
      moves.push(seat * 64 + 13 * suit + r);
    }
  }
  let order = moves;
  if (n && moves.length > 1) {
    const side = seat & 1;
    const keeps: number[] = [], loses: number[] = [];
    for (const m of moves) {
      trick.push(m);
      if ((trickSoFar(trick, trump, highest) & 1) === side) keeps.push(m); else loses.push(m);
      trick.pop();
    }
    order = keeps.concat(loses);
  }
  const ours = NS_SEAT[seat];
  let best = ours ? -1 : 99;
  for (const m of order) {
    const b = m & 63, suit = (b / 13) | 0;
    const held = hands[s4 + suit];
    hands[s4 + suit] = held ^ (1 << (b - 13 * suit));
    trick.push(m);
    const v = bitSearch(hands, trick, leader, trump, memo, alpha, beta, highest);
    trick.pop();
    hands[s4 + suit] = held;
    if (ours) {
      if (v > best) { best = v; if (best > alpha) { alpha = best; if (alpha >= beta) break; } }
    } else if (v < best) { best = v; if (best < beta) { beta = best; if (alpha >= beta) break; } }
  }
  if (key !== null) {
    const hit = memo.get(key) ?? fresh;
    let lo = hit >> 4, hi = hit & 15;
    if (best <= a0) hi = Math.min(hi, best);
    else if (best >= b0) lo = Math.max(lo, best);
    else { lo = best; hi = best; }
    memo.set(key, lo * 16 + hi);
  }
  return best;
}

function* combinations(n: number, k: number): Generator<number[]> {
  const idx = Array.from({ length: k }, (_, i) => i);
  if (k > n) return;
  while (true) {
    yield [...idx];
    let i = k - 1;
    while (i >= 0 && idx[i] === i + n - k) i--;
    if (i < 0) return;
    idx[i]++;
    for (let j = i + 1; j < k; j++) idx[j] = idx[j - 1] + 1;
  }
}

// ── The endgame asks the bidding (see ai.py) ─────────────────────────────────

/** The endgame search keeps only the layouts in which each hidden hand makes
 *  the most of its calls, from the first (measurement switch). */
export const AUCTION_REPLAY = true;
/** auction -> seat|hand -> calls alike: one table per auction, a few kept, so
 *  the long auction key is held once, not in every entry. */
const REPLAY_MEMO = new Map<string, Map<string, number>>();
const REPLAY_MEMO_MAX = 200_000;
const REPLAY_AUCTIONS = 8;

/** How many of `seat`'s calls in `auction`, from the first, the robots' bidder
 *  makes holding these thirteen `cards`. */
function callsAlike(seat: Seat, cards: Card[], auction: ShownAuction): number {
  const calls = auction.calls;
  if (auction.key === undefined) {
    auction.key = JSON.stringify([auction.ruleset ?? null, auction.vulnerability, calls,
      Object.entries(auction.alerts).sort((x, y) => Number(x[0]) - Number(y[0]))]);
  }
  const hand = sortHand(cards);
  let memo = REPLAY_MEMO.get(auction.key);
  if (memo === undefined) {
    if (REPLAY_MEMO.size >= REPLAY_AUCTIONS) REPLAY_MEMO.clear();
    memo = new Map();
    REPLAY_MEMO.set(auction.key, memo);
  }
  const memoKey = `${seat}|${hand.map(cardKey).join(',')}`;
  const hit = memo.get(memoKey);
  if (hit !== undefined) return hit;
  const bidder = auction.ruleset === BELT ? beltBidExplained : aiBidExplained;
  const state = new AuctionState(calls[0][0], auction.vulnerability, auction.ruleset ?? null);
  let alike = 0;
  for (let i = 0; i < calls.length; i++) {
    const [who, call] = calls[i];
    if (who === seat) {
      const said: Record<number, string> = {};
      for (const [j, a] of Object.entries(auction.alerts)) if (Number(j) < i) said[Number(j)] = a;
      if (bidder(seat, hand, state, said)[0] !== call) break;
      alike++;
    }
    state.applyCall(who, call);
  }
  if (memo.size > REPLAY_MEMO_MAX) memo.clear();
  memo.set(memoKey, alike);
  return alike;
}

// ── The endgame search reads partner's plays (see ai.py) ─────────────────────

/** The endgame search keeps the layouts in which partner (hidden) plays the
 *  most of its cards as it did, from the first (measurement switch). */
export const PARTNER_PLAY_REPLAY = true;
/** Only partner's discards are asked (leads and cards that follow suit run the
 *  robots' suit plans, which made the replay cost 2.7x the play time). */
export const PARTNER_REPLAY_DISCARDS = true;
let inPlayReplay = false;
/** seat, thirteen cards, the plays so far -> the card the robots play. */
const PLAY_REPLAY_MEMO = new Map<string, Card>();
const PLAY_REPLAY_MEMO_MAX = 200_000;

/** How many of `seat`'s plays (discards only with PARTNER_REPLAY_DISCARDS),
 *  from the first, the robots' card play makes holding these thirteen
 *  `cards`. A hand in view held then its cards now and those it played after
 *  that moment. */
function playsAlike(seat: Seat, cards: Card[], history: AnyPlay[][], trick: AnyPlay[],
  trump: string | null, visible: Partial<Record<Seat, Card[]>>, shown: Shown | null): number {
  const tricks: AnyPlay[][] = [...history, ...(trick.length ? [[...trick]] : [])];
  // Sorted as a dealt hand is: the rules break some ties by the hand's order.
  let hand = sortHand(cards);
  const played: Card[] = [];
  let alike = 0;
  const handKey = sortHand(cards).map(cardKey).join(',');
  const shownKey = JSON.stringify(shown ?? null);
  const saved = inPlayReplay;
  inPlayReplay = true;
  try {
    for (let i = 0; i < tricks.length; i++) {
      const plays = tricks[i];
      for (let j = 0; j < plays.length; j++) {
        const [who, c] = plays[j];
        if (who !== seat) continue;
        if (PARTNER_REPLAY_DISCARDS && (j === 0 || c.suit === plays[0][1].suit)) {
          hand = hand.filter((x) => cardKey(x) !== cardKey(c));   // a lead or a card that follows: not asked
          continue;
        }
        const view: Partial<Record<Seat, Card[]>> = {};
        for (const [other, now] of Object.entries(visible) as [Seat, Card[]][]) {
          if (other === seat) continue;
          const later = [plays.slice(j), ...tricks.slice(i + 1)]
            .flatMap((t) => t.filter(([p]) => p === other).map(([, x]) => x));
          view[other] = [...now, ...later];
        }
        const key = [seat, trump, handKey,
          tricks.slice(0, i).flat().map(([p, x]) => p + cardKey(x)).join(','),
          plays.slice(0, j).map(([p, x]) => p + cardKey(x)).join(','),
          (Object.entries(view) as [Seat, Card[]][]).sort((x, y) => (x[0] < y[0] ? -1 : 1))
            .map(([o, v]) => o + ':' + sortHand(v).map(cardKey).join(',')).join(';'),
          shownKey].join('|');
        let got = PLAY_REPLAY_MEMO.get(key);
        if (got === undefined) {
          got = aiPlay(seat, [...hand], plays.slice(0, j), trump, [...played], view,
            tricks.slice(0, i).map((t) => [...t]), shown);
          if (PLAY_REPLAY_MEMO.size >= PLAY_REPLAY_MEMO_MAX) PLAY_REPLAY_MEMO.clear();
          PLAY_REPLAY_MEMO.set(key, got);
        }
        if (cardKey(got) !== cardKey(c)) return alike;
        alike++;
        hand = hand.filter((x) => cardKey(x) !== cardKey(c));
      }
      for (const [, x] of plays) played.push(x);
    }
  } finally {
    inPlayReplay = saved;
  }
  return alike;
}

function endgameTotals(player: Seat, hand: Card[], trick: AnyPlay[], trump: string | null,
  played: Card[], visible: Partial<Record<Seat, Card[]>>, history: AnyPlay[][],
  legal: Card[], shown: Shown | null = null, count: TableCount | null = null): Map<string, number> | null {
  const tc = count ?? new TableCount(player, hand, trick, trump, played, visible, history, shown);
  const known: Record<string, Card[]> = { [player]: [...hand] };
  for (const [seat, cards] of Object.entries(visible) as [Seat, Card[]][]) {
    if (seat !== player) known[seat] = [...cards];
  }
  const hidden = PLAYERS.filter((p) => !(p in known));
  const already = new Set(Object.keys(tc.down));
  const size: Record<string, number> = {};
  for (const p of PLAYERS) size[p] = hand.length - (already.has(p) ? 1 : 0);
  const unseen = [...tc.unseen]
    .sort((a, b) => suitIndex(a.suit) - suitIndex(b.suit) || value(a) - value(b));
  if (hidden.length !== 2 || unseen.length !== size[hidden[0]] + size[hidden[1]]) return null;
  const [first, second] = hidden;
  const out = tc.out;
  const leader = (trick.length ? trick[0][0] : player) as Seat;
  const side = PARTNERSHIP[player];
  const totals = new Map<string, number>(legal.map((c) => [cardKey(c), 0]));
  let layouts = 0;
  let fitting: [Card[], Card[]][] = [];
  for (const picked of combinations(unseen.length, size[first])) {
    const chosen = new Set(picked);
    const a = unseen.filter((_, i) => chosen.has(i));
    const b = unseen.filter((_, i) => !chosen.has(i));
    if (a.some((c) => out[first].has(c.suit)) || b.some((c) => out[second].has(c.suit))) continue;
    if (shown && !(tc.fitsAuction(first, a)
      && tc.fitsAuction(second, b))) continue;
    fitting.push([a, b]);
  }
  const auction = AUCTION_REPLAY && shown ? shown.auction : undefined;
  if (auction && auction.calls.length && fitting.length > 1) {
    [first, second].forEach((seat, k) => {
      const gone = [...history, trick].flatMap((plays) => plays.filter(([p]) => p === seat).map(([, c]) => c));
      const alike = fitting.map((lay) => callsAlike(seat, [...lay[k], ...gone], auction));
      const best = Math.max(...alike);
      if (best) fitting = fitting.filter((_, i) => alike[i] === best);
    });
  }
  const values: Map<string, number>[] = [];
  for (const [a, b] of fitting) {
    const hands: Record<string, Card[]> = {};
    for (const [seat, cards] of Object.entries(known)) hands[seat] = [...cards];
    hands[first] = a;
    hands[second] = b;
    const masks: BitHands = new Array(16).fill(0);
    for (const p of PLAYERS) {
      for (const c of hands[p]) masks[4 * PLAYERS.indexOf(p) + suitIndex(c.suit)] |= 1 << value(c);
    }
    const bitsTrick = trick.map(([p, c]) => PLAYERS.indexOf(p as Seat) * 64 + 13 * suitIndex(c.suit) + value(c));
    const trumpBit = trump !== null && (SUITS as readonly string[]).includes(trump) ? suitIndex(trump as Suit) : -1;
    const bounds = SHARED_POSITIONS ? positionMemo(trumpBit) : new Map<string, number>();
    const me = PLAYERS.indexOf(player);
    let cardsLeft = trick.length;
    for (const p of PLAYERS) cardsLeft += hands[p].length;
    const left = cardsLeft / 4;
    const tricks = new Map<string, number>();
    for (const c of legal) {
      const at = 4 * me + suitIndex(c.suit);
      masks[at] ^= 1 << value(c);
      const ns = bitSearch(masks, [...bitsTrick, me * 64 + 13 * suitIndex(c.suit) + value(c)],
        PLAYERS.indexOf(leader), trumpBit, bounds);
      tricks.set(cardKey(c), side === 'N/S' ? ns : left - ns);
      masks[at] ^= 1 << value(c);
    }
    values.push(tricks);
  }
  // Partner's plays only matter when the layouts disagree on the best cards:
  // if every layout has the same best cards, so does every sum over them.
  const partner = PARTNERS[player];
  const tops = new Set(values.map((v) => {
    const top = Math.max(...v.values());
    return [...v].filter(([, n]) => n === top).map(([c]) => c).sort().join(',');
  }));
  let kept = values;
  if (PARTNER_PLAY_REPLAY && !inPlayReplay && (partner === first || partner === second)
    && tops.size > 1) {
    const k = partner === first ? 0 : 1;
    const gone = [...history, trick].flatMap((plays) => plays.filter(([p]) => p === partner).map(([, c]) => c));
    const alike = fitting.map((lay) => playsAlike(partner, [...lay[k], ...gone], history, trick, trump, visible, shown));
    const best = Math.max(...alike);
    if (best) kept = values.filter((_, i) => alike[i] === best);
  }
  for (const tricks of kept) {
    layouts++;
    for (const c of legal) totals.set(cardKey(c), totals.get(cardKey(c))! + tricks.get(cardKey(c))!);
  }
  return layouts ? totals : null;
}

// ── The declaring side samples the hidden hands before the endgame (see ai.py) ─

/** The declaring side picks its card from sampled layouts solved double dummy
 *  before the endgame search (measurement switch). */
export const SAMPLED_SEARCH = true;
/** The most cards a hand at which the sampled search starts. */
export const SAMPLED_SEARCH_CARDS = 8;
/** A defender's lead in a suit contract after the opening lead is chosen the
 *  same way (ai.py SAMPLED_DEFENCE_LEAD), from SAMPLED_DEFENCE_CARDS in hand. */
export const SAMPLED_DEFENCE_LEAD = true;
/** ...and in notrump too (ai.py SAMPLED_DEFENCE_LEAD_NT): the suit plan hands
 *  out entries for free, so it never sees a blocked suit; solved layouts do. */
export const SAMPLED_DEFENCE_LEAD_NT = true;
/** ...and a defender's follow, ruff or discard too (ai.py SAMPLED_DEFENCE_PLAY),
 *  except inside the replay of partner's discards. */
export const SAMPLED_DEFENCE_PLAY = true;
export const SAMPLED_DEFENCE_CARDS = 8;
/** Layouts dealt for each decision. */
export const SAMPLED_LAYOUTS = 16;
/** How many candidate deals the generator tries for each layout it keeps. */
export const SAMPLED_TRIES = 40;

/** solver(hands, trick, leader, trump, legal) -> N/S tricks from the start of
 *  this trick for each legal card (by cardKey), hands being each seat's cards
 *  before this trick. Every exact solver gives the same values, so the choice
 *  of solver changes speed, never a card. */
export interface SampledSolver {
  (hands: Record<Seat, Card[]>, trick: AnyPlay[], leader: Seat,
    trump: string | null, legal: Card[]): Map<string, number>;
  /** The cards (by cardKey) that tie for the most tricks over all `layouts`,
   *  without the totals: a solver that can skip the cards that fall behind. */
  best?: (layouts: Record<Seat, Card[]>[], trick: AnyPlay[], leader: Seat, trump: string | null) => Set<string>;
}
let sampledSolver: SampledSolver | null = null;
/** Plug in a faster solver (the WebAssembly one); null: `bitSolver`. */
export function setSampledSolver(solver: SampledSolver | null): void {
  sampledSolver = solver;
}

const bitIndex = (c: Card): number => 13 * suitIndex(c.suit) + value(c);

/** A seed fixed by the position alone (ai.py's `_position_seed`). */
function positionSeed(player: Seat, hand: Card[], unseen: Card[]): number {
  let seed = 2166136261;
  const ace = 13 * 3 + 12;
  const bits = [...new Array(PLAYERS.indexOf(player) + 1).fill(ace), ...hand.map(bitIndex), ...unseen.map(bitIndex)];
  for (const b of bits) seed = Math.imul((seed ^ (b + 1)) >>> 0, 16777619) >>> 0;
  return seed || 1;
}

/** SAMPLED_SOLVER's default: `bitSearch` on one layout, every legal card. */
export function bitSolver(hands: Record<Seat, Card[]>, trick: AnyPlay[], leader: Seat,
  trump: string | null, legal: Card[], highest = false): Map<string, number> {
  const held: Record<string, Card[]> = {};
  for (const p of PLAYERS) held[p] = [...hands[p]];
  for (const [p, c] of trick) held[p] = held[p].filter((x) => cardKey(x) !== cardKey(c));
  const masks: BitHands = new Array(16).fill(0);
  for (const p of PLAYERS) {
    for (const c of held[p]) masks[4 * PLAYERS.indexOf(p) + suitIndex(c.suit)] |= 1 << value(c);
  }
  const bitsTrick = trick.map(([p, c]) => PLAYERS.indexOf(p as Seat) * 64 + 13 * suitIndex(c.suit) + value(c));
  const trumpBit = trump !== null && (SUITS as readonly string[]).includes(trump) ? suitIndex(trump as Suit) : -1;
  const bounds = SHARED_POSITIONS ? positionMemo(trumpBit, highest) : new Map<string, number>();
  const seat = (PLAYERS.indexOf(leader) + trick.length) % 4;
  const out = new Map<string, number>();
  for (const c of legal) {
    const at = 4 * seat + suitIndex(c.suit);
    masks[at] ^= 1 << value(c);
    out.set(cardKey(c), bitSearch(masks, [...bitsTrick, seat * 64 + 13 * suitIndex(c.suit) + value(c)],
      PLAYERS.indexOf(leader), trumpBit, bounds, -1, 14, highest));
    masks[at] ^= 1 << value(c);
  }
  return out;
}

/** `bitSolver` under Belt's rule, the highest card wins: Belt's sampled play
 *  until the WebAssembly solver loads (the same values, only slower). */
export const beltBitSolver: SampledSolver = (hands, trick, leader, trump, legal) =>
  bitSolver(hands, trick, leader, trump, legal, true);

/** The sampler deals the cards the count already places first (ai.py). */
export const SAMPLED_PLACE_KNOWN = true;

/** The indexes of `unseen` dealt to `first` (it holds `room` cards), the known
 *  cards placed first and the rest in `order`; null if they can't be. */
function placeKnown(order: number[], unseen: Card[], first: Seat, second: Seat, room: number,
  out: Record<string, Set<string>>, tc: TableCount): number[] | null {
  const toFirst = new Set<number>();
  const toSecond = new Set<number>();
  const need: Record<string, Record<string, number>> = {};
  for (const seat of [first, second]) {
    need[seat] = {};
    for (const s of SUITS) need[seat][s] = Math.max(0, tc.floor(seat, s));
  }
  for (const i of order) {
    const suit = unseen[i].suit;
    if (out[first].has(suit)) { toSecond.add(i); need[second][suit] -= 1; }
    else if (out[second].has(suit)) { toFirst.add(i); need[first][suit] -= 1; }
  }
  const other = unseen.length - room;
  for (const i of order) {
    if (toFirst.has(i) || toSecond.has(i)) continue;
    const suit = unseen[i].suit;
    if (need[first][suit] > 0 && toFirst.size < room) { toFirst.add(i); need[first][suit] -= 1; }
    else if (need[second][suit] > 0 && toSecond.size < other) { toSecond.add(i); need[second][suit] -= 1; }
  }
  for (const i of order) {
    if (toFirst.has(i) || toSecond.has(i)) continue;
    if (toFirst.size < room) toFirst.add(i); else toSecond.add(i);
  }
  return toFirst.size === room ? [...toFirst] : null;
}

/** The legal cards that tie for the most tricks over the sampled layouts, or
 *  null: ai.py's `_sampled_totals` and the maximum its caller takes. */
export function sampledBest(player: Seat, hand: Card[], trick: AnyPlay[], trump: string | null,
  played: Card[], visible: Partial<Record<Seat, Card[]>>, history: AnyPlay[][],
  legal: Card[], shown: Shown | null = null, count: TableCount | null = null,
  solverFor: SampledSolver | null = null): Card[] | null {
  const tc = count ?? new TableCount(player, hand, trick, trump, played, visible, history, shown);
  const known: Record<string, Card[]> = { [player]: [...hand] };
  for (const [seat, cards] of Object.entries(visible) as [Seat, Card[]][]) {
    if (seat !== player) known[seat] = [...cards];
  }
  const hidden = PLAYERS.filter((p) => !(p in known));
  const already = new Set(Object.keys(tc.down));
  const size: Record<string, number> = {};
  for (const p of PLAYERS) size[p] = hand.length - (already.has(p) ? 1 : 0);
  const unseen = [...tc.unseen]
    .sort((a, b) => suitIndex(a.suit) - suitIndex(b.suit) || value(a) - value(b));
  if (hidden.length !== 2 || unseen.length !== size[hidden[0]] + size[hidden[1]]) return null;
  const [first, second] = hidden;
  const out = tc.out;
  let state = positionSeed(player, hand, unseen);
  let fitting: [Card[], Card[]][] = [];
  const seenLayouts = new Set<string>();
  for (let t = 0; t < SAMPLED_LAYOUTS * SAMPLED_TRIES; t++) {
    if (fitting.length >= SAMPLED_LAYOUTS) break;
    const order = unseen.map((_, i) => i);
    for (let i = order.length - 1; i > 0; i--) {
      state ^= state << 13; state >>>= 0;
      state ^= state >>> 17;
      state ^= state << 5; state >>>= 0;
      const j = state % (i + 1);
      [order[i], order[j]] = [order[j], order[i]];
    }
    const placed = SAMPLED_PLACE_KNOWN
      ? placeKnown(order, unseen, first, second, size[first], out, tc) : order.slice(0, size[first]);
    if (placed === null) continue;
    const chosenList = [...placed].sort((x, y) => x - y);
    const id = chosenList.join(',');
    if (seenLayouts.has(id)) continue;
    seenLayouts.add(id);
    const chosen = new Set(chosenList);
    const a = unseen.filter((_, i) => chosen.has(i));
    const b = unseen.filter((_, i) => !chosen.has(i));
    if (a.some((c) => out[first].has(c.suit)) || b.some((c) => out[second].has(c.suit))) continue;
    if (shown && !(tc.fitsAuction(first, a) && tc.fitsAuction(second, b))) continue;
    fitting.push([a, b]);
  }
  const auction = AUCTION_REPLAY && shown ? shown.auction : undefined;
  if (auction && auction.calls.length && fitting.length > 1) {
    [first, second].forEach((seat, k) => {
      const gone = [...history, trick].flatMap((plays) => plays.filter(([p]) => p === seat).map(([, c]) => c));
      const alike = fitting.map((lay) => callsAlike(seat, [...lay[k], ...gone], auction));
      const best = Math.max(...alike);
      if (best) fitting = fitting.filter((_, i) => alike[i] === best);
    });
  }
  if (!fitting.length) return null;
  const leader = (trick.length ? trick[0][0] : player) as Seat;
  const side = PARTNERSHIP[player];
  const left = hand.length;
  const layouts = fitting.map(([a, b]) => {
    const held: Record<string, Card[]> = {};
    for (const [seat, cards] of Object.entries(known)) held[seat] = [...cards];
    held[first] = a;
    held[second] = b;
    for (const [p, c] of trick) held[p] = [...held[p], c];
    return held as Record<Seat, Card[]>;
  });
  const solver: SampledSolver = solverFor ?? sampledSolver ?? bitSolver;
  if (solver.best) {
    const best = solver.best(layouts, [...trick], leader, trump);
    return legal.filter((c) => best.has(cardKey(c)));
  }
  const totals = new Map<string, number>(legal.map((c) => [cardKey(c), 0]));
  for (const held of layouts) {
    const values = solver(held, [...trick], leader, trump, [...legal]);
    for (const c of legal) {
      const ns = values.get(cardKey(c))!;
      totals.set(cardKey(c), totals.get(cardKey(c))! + (side === 'N/S' ? ns : left - ns));
    }
  }
  const most = Math.max(...totals.values());
  return legal.filter((c) => totals.get(cardKey(c)) === most);
}

// ── Declarer draws trumps (see ai.py) ────────────────────────────────────────

export const DRAW_TRUMPS = true;

type Trumps = readonly number[];

/** One card from each run of `cards` with none of `others` in between (see ai.py). */
function distinct(cards: Trumps, others: Trumps): number[] {
  const keep: number[] = [];
  let previous: number | null = null;
  for (const card of [...cards].sort((a, b) => a - b)) {
    if (previous === null || others.some((v) => previous! < v && v < card)) keep.push(card);
    previous = card;
  }
  return keep;
}

/** A seat's distinct cards in the suit, or a discard when it has none. */
function suitOptions(cards: Trumps, others: Trumps): (number | null)[] {
  return cards.length ? distinct(cards, others) : [null];
}

/** Trump tricks the defence wins before running out, trumps led throughout. */
function trumpLosers(ours: [Trumps, Trumps], theirs: [Trumps, Trumps], leader: number,
  memo: Map<string, number>): number {
  if (!theirs[0].length && !theirs[1].length) return 0;
  if (!ours[0].length && !ours[1].length) return theirs[0].length + theirs[1].length;
  const all = [...ours[0], ...ours[1], ...theirs[0], ...theirs[1]].sort((a, b) => a - b);
  const order = new Map(all.map((v, i) => [v, i]));
  const ranks = (cards: Trumps) => cards.map((v) => order.get(v)).join(',');
  const key = `${ranks(ours[0])}|${ranks(ours[1])}|${ranks(theirs[0])}|${ranks(theirs[1])}|${leader}`;
  const hit = memo.get(key);
  if (hit !== undefined) return hit;
  const [leadHand, partner] = leader === 0 ? [ours[0], ours[1]] : [ours[1], ours[0]];
  const [left, right] = leader === 0 ? [theirs[0], theirs[1]] : [theirs[1], theirs[0]];
  if (!leadHand.length) {
    const result = trumpLosers(ours, theirs, 1 - leader, memo);
    memo.set(key, result);
    return result;
  }
  const drop = (cards: Trumps, c: number | null): Trumps => (c === null ? cards : cards.filter((x) => x !== c));

  let best: number | null = null;
  for (const a of distinct(leadHand, [...partner, ...left, ...right])) {
    let worst: number | null = null;
    for (const b of suitOptions(left, [...leadHand, ...partner, ...right])) {
      let oursBest: number | null = null;
      for (const c of suitOptions(partner, [...leadHand, ...left, ...right])) {
        let defenceBest: number | null = null;
        for (const d of suitOptions(right, [...leadHand, ...partner, ...left])) {
          const winner = trickWinner([a, b, c, d]);
          const newLead = drop(leadHand, a);
          const newPartner = drop(partner, c);
          const newLeft = drop(left, b);
          const newRight = drop(right, d);
          const newOurs: [Trumps, Trumps] = leader === 0 ? [newLead, newPartner] : [newPartner, newLead];
          const newTheirs: [Trumps, Trumps] = leader === 0 ? [newLeft, newRight] : [newRight, newLeft];
          let v: number;
          if (winner === 0 || winner === 2) {
            v = trumpLosers(newOurs, newTheirs, winner === 0 ? leader : 1 - leader, memo);
          } else if (newOurs[0].length || newOurs[1].length) {
            v = 1 + Math.min(...[0, 1].filter((h) => newOurs[h].length)
              .map((h) => trumpLosers(newOurs, newTheirs, h, memo)));
          } else {
            v = 1 + newTheirs[0].length + newTheirs[1].length;
          }
          if (defenceBest === null || v > defenceBest) defenceBest = v;
        }
        if (oursBest === null || defenceBest! < oursBest) oursBest = defenceBest;
      }
      if (worst === null || oursBest! > worst) worst = oursBest;
    }
    if (best === null || worst! < best) best = worst;
  }
  memo.set(key, best!);
  return best!;
}

/** Who wins a trick of trumps, by position in play order; null means a discard. */
function trickWinner(played: (number | null)[]): number {
  const trumps = played.map((v, who) => [v, who] as const).filter(([v]) => v !== null)
    .sort((x, y) => x[0]! - y[0]! || x[1] - y[1]);
  return trumps.length === 1 ? trumps[0][1] : trumps[trumps.length - 2][1];
}

/** Trump losers once `led` is on the table (see ai.py `_after_lead`). */
function afterLead(led: number, rest: Trumps, partner: Trumps, left: Trumps, right: Trumps,
  memo: Map<string, number>): number {
  const leadHand = [...rest, led];
  let worst: number | null = null;
  for (const b of suitOptions(left, [...leadHand, ...partner, ...right])) {
    let oursBest: number | null = null;
    for (const c of suitOptions(partner, [...leadHand, ...left, ...right])) {
      let defenceBest: number | null = null;
      for (const d of suitOptions(right, [...leadHand, ...partner, ...left])) {
        const winner = trickWinner([led, b, c, d]);
        const newOurs: [Trumps, Trumps] = [rest, partner.filter((x) => x !== c)];
        const newTheirs: [Trumps, Trumps] = [left.filter((x) => x !== b), right.filter((x) => x !== d)];
        let v: number;
        if (winner === 0 || winner === 2) {
          v = trumpLosers(newOurs, newTheirs, winner === 0 ? 0 : 1, memo);
        } else if (newOurs[0].length || newOurs[1].length) {
          v = 1 + Math.min(...[0, 1].filter((h) => newOurs[h].length)
            .map((h) => trumpLosers(newOurs, newTheirs, h, memo)));
        } else {
          v = 1 + newTheirs[0].length + newTheirs[1].length;
        }
        if (defenceBest === null || v > defenceBest) defenceBest = v;
      }
      if (oursBest === null || defenceBest! < oursBest) oursBest = defenceBest;
    }
    if (worst === null || oursBest! > worst) worst = oursBest;
  }
  return worst!;
}

/** Partner's card to the first round of a trump draw is chosen from what
 *  partner sees, not from the layout (see ai.py's DRAW_PARTNER_SEES). */
export const DRAW_PARTNER_SEES = true;

/** Trump losers once `led` is on the table, one for each layout, partner's
 *  card depending only on left's (see ai.py `_after_lead_seen`). */
function afterLeadSeen(led: number, rest: Trumps, partner: Trumps,
  layouts: [Trumps, Trumps, number][], memo: Map<string, number>): number[] {
  const leadHand = [...rest, led];
  const valueOf = (left: Trumps, right: Trumps, b: number | null, c: number | null): number => {
    let worst: number | null = null;
    for (const d of suitOptions(right, [...leadHand, ...partner, ...left])) {
      const winner = trickWinner([led, b, c, d]);
      const newOurs: [Trumps, Trumps] = [rest, partner.filter((x) => x !== c)];
      const newTheirs: [Trumps, Trumps] = [left.filter((x) => x !== b), right.filter((x) => x !== d)];
      let v: number;
      if (winner === 0 || winner === 2) {
        v = trumpLosers(newOurs, newTheirs, winner === 0 ? 0 : 1, memo);
      } else if (newOurs[0].length || newOurs[1].length) {
        v = 1 + Math.min(...[0, 1].filter((h) => newOurs[h].length)
          .map((h) => trumpLosers(newOurs, newTheirs, h, memo)));
      } else {
        v = 1 + newTheirs[0].length + newTheirs[1].length;
      }
      if (worst === null || v > worst) worst = v;
    }
    return worst!;
  };
  const cardsOf = (cards: Trumps): (number | null)[] =>
    cards.length ? [...new Set(cards)].sort((x, y) => x - y) : [null];
  const ours = cardsOf(partner);
  const table = new Map<string, number>();
  const seenWith = new Map<number | null, [number, number][]>();
  layouts.forEach(([left, right, weight], i) => {
    for (const b of cardsOf(left)) {
      if (!seenWith.has(b)) seenWith.set(b, []);
      seenWith.get(b)!.push([i, weight]);
      for (const c of ours) table.set(`${i},${b},${c}`, valueOf(left, right, b, c));
    }
  });
  const answer = new Map<number | null, number | null>();
  for (const [b, where] of seenWith) {
    let best: [number, number] | null = null;
    let pick: number | null = null;
    for (const c of ours) {
      let total = 0;
      let worst = 0;
      for (const [i, w] of where) {
        const v = table.get(`${i},${b},${c}`)!;
        total += v * w;
        worst = Math.max(worst, v);
      }
      if (best === null || total < best[0] || (total === best[0] && worst < best[1])) {
        best = [total, worst];
        pick = c;
      }
    }
    answer.set(b, pick);
  }
  return layouts.map(([left], i) =>
    Math.max(...cardsOf(left).map((b) => table.get(`${i},${b},${answer.get(b)}`)!)));
}

// ── Crossing to the trump hand to draw trumps (see ai.py) ──────────────────

export const ENTRY_TO_DRAW = true;
export const ENTRY_FOLLOW = 0.85;

/** A side-suit lead partner ruffs, so partner can draw trumps, or null (see ai.py). */
function entryToDraw(player: Seat, hand: Card[], trump: string | null, played: Card[],
  visible: Partial<Record<Seat, Card[]>>, history: AnyPlay[][] | null,
  shown: Shown | null = null, count: TableCount | null = null): Card | null {
  const partner = PARTNERS[player];
  if (!isSuit(trump) || !Object.keys(visible).length || !(partner in visible)) return null;
  if (hand.some((c) => c.suit === trump)) return null;
  const partnerHand = visible[partner]!;
  if (!partnerHand.some((c) => c.suit === trump)) return null;
  const tc = count ?? new TableCount(player, hand, [], trump, played, visible, history, shown);
  if (!tc.outstanding(trump).length) return null;
  const partnerView: Partial<Record<Seat, Card[]>> = { [player]: hand };
  if (drawTrump(partner, partnerHand, trump, played, partnerView, history, shown) === null) return null;
  const out = tc.out;
  const defence = [tc.left, tc.right];
  let best: [number[], Card] | null = null;
  for (const suit of SUITS) {
    if (suit === trump || partnerHand.some((c) => c.suit === suit)) continue;
    const cards = hand.filter((c) => c.suit === suit);
    if (!cards.length || defence.some((p) => out[p].has(suit))) continue;
    const outstanding = tc.outstanding(suit);
    if (!outstanding.length) continue;
    const layouts = tc.splits(suit, outstanding);
    let total = 0;
    for (const [, , w] of layouts) total += w;
    if (!total) continue;
    let bothW = 0;
    for (const [l, r, w] of layouts) if (l.length && r.length) bothW += w;
    const both = bothW / total;
    if (both < ENTRY_FOLLOW) continue;
    const lead = minBy(cards, (c) => [value(c)]);
    const rank = [both, -value(lead)];
    if (best === null || compareRank(rank, best[0]) > 0) best = [rank, lead];
  }
  return best ? best[1] : null;
}

export const RUFF_KEEPS_DRAW = true;
export const RUFF_KEEPS_DRAW_VOID = 0.15;

/** The trump to ruff with that leaves the fewest trump losers, or null (see ai.py). */
function ruffForDraw(player: Seat, hand: Card[], trick: AnyPlay[], trump: string | null,
  played: Card[], visible: Partial<Record<Seat, Card[]>>, history: AnyPlay[][] | null,
  shown: Shown | null, choice: Card, count: TableCount | null = null): Card | null {
  const partner = PARTNERS[player];
  if (!isSuit(trump) || !Object.keys(visible).length || !(partner in visible) || !trick.length
    || choice.suit !== trump || trick.length < 2) return null;
  const led = trick[0][1].suit;
  if (led === trump || trick.some(([, c]) => c.suit === trump)) return null;
  const trumps = hand.filter((c) => c.suit === trump).sort((a, b) => value(a) - value(b));
  if (trumps.length < 2) return null;
  const partnerHand = visible[partner]!;
  const tc = count ?? new TableCount(player, hand, trick, trump, played, visible, history, shown);
  const out = tc.out;
  if (trick.length === 2) {
    const fourth = tc.left;
    if (out[fourth].has(led) || fourth in visible) return null;
    const rest = tc.unseenCards(led).length;
    const unseen = tc.unseen.length;
    if (!rest) return null;
    const void_ = choose(unseen - rest, hand.length) / Math.max(choose(unseen, hand.length), 1);
    if (void_ > RUFF_KEEPS_DRAW_VOID) return null;
  }
  const outstanding = tc.unseenIn(trump);
  if (!outstanding.length) return null;
  const left = tc.left;
  const right = tc.right;
  const others = tc.unseen.length - outstanding.length;
  const slots = hand.length - 1;
  const layouts: [Trumps, Trumps, number][] = [];
  for (let n = 0; n <= outstanding.length; n++) {
    for (const picked of combinations(outstanding.length, n)) {
      const lt = picked.map((k) => outstanding[k]);
      const rt = outstanding.filter((v) => !lt.includes(v));
      if ((lt.length && out[left].has(trump)) || (rt.length && out[right].has(trump))) continue;
      const weight = lt.length <= slots && rt.length <= slots + 1 ? choose(others, slots - lt.length) : 0;
      if (weight) layouts.push([lt, rt, weight]);
    }
  }
  if (!layouts.length) return null;
  const theirsPartner = partnerHand.filter((c) => c.suit === trump).map(value).sort((a, b) => a - b);
  const memo = new Map<string, number>();
  const scored: [number, number, Card][] = [];
  for (const c of trumps) {
    const mine = trumps.filter((x) => x !== c).map(value);
    let total = 0;
    let weights = 0;
    for (const [lt, rt, w] of layouts) {
      total += trumpLosers([mine, theirsPartner], [lt, rt], 0, memo) * w;
      weights += w;
    }
    scored.push([total / weights, value(c), c]);
  }
  const best = minBy(scored, (t) => [t[0], t[1]]);
  const fallback = scored.find((t) => cardKey(t[2]) === cardKey(choice))!;
  return best[0] < fallback[0] ? best[2] : null;
}

/** `TableCount.splits` for a seat that has seen `seen` (its hand included). */
function splits(player: Seat, hand: Card[], suit: Suit, outstanding: number[], seen: Set<string>,
  history: AnyPlay[][] | null, shown: Shown | null = null): [Trumps, Trumps, number][] {
  const played = FULL_DECK.filter((c) => seen.has(cardKey(c)));
  return new TableCount(player, hand, [], null, played, {}, history, shown).splits(suit, outstanding);
}

// ── Declarer runs a long suit (see ai.py) ────────────────────────────────────

export const RUN_LONG_SUIT = true;
export const RUN_MAX_LOSERS = 0.5;

/** A lead that runs the partnership's long suit without loss, or null (see ai.py). */
function runLongSuit(player: Seat, hand: Card[], trump: string | null, played: Card[],
  visible: Partial<Record<Seat, Card[]>>, history: AnyPlay[][] | null,
  shown: Shown | null = null, count: TableCount | null = null): Card | null {
  const partner = PARTNERS[player];
  if (!Object.keys(visible).length || !(partner in visible)) return null;
  const partnerHand = visible[partner]!;
  const tc = count ?? new TableCount(player, hand, [], trump, played, visible, history, shown);
  if (isSuit(trump) && tc.outstanding(trump).length) return null;
  let best: [number[], Card] | null = null;
  for (const suit of SUITS) {
    if (suit === trump) continue;
    const mine = hand.filter((c) => c.suit === suit).map(value).sort((a, b) => a - b);
    const theirsPartner = partnerHand.filter((c) => c.suit === suit).map(value).sort((a, b) => a - b);
    if (!mine.length) continue;
    const outstanding = tc.outstanding(suit);
    if (outstanding.length && mine.length + theirsPartner.length < 7) continue;
    const tricks = Math.max(mine.length, theirsPartner.length);
    const cards = hand.filter((c) => c.suit === suit).sort((a, b) => value(a) - value(b));
    let expected: number;
    let lead: Card;
    if (outstanding.length) {
      const layouts = tc.splits(suit, outstanding);
      if (!layouts.length) continue;
      const memo = new Map<string, number>();
      const scored: [number, number, number, Card][] = [];
      for (const c of cards) {
        let total = 0;
        let weights = 0;
        let worst = 0;
        for (const [leftCards, rightCards, weight] of layouts) {
          const losers = afterLead(value(c), mine.filter((v) => v !== value(c)), theirsPartner,
            leftCards, rightCards, memo);
          total += losers * weight;
          weights += weight;
          worst = Math.max(worst, losers);
        }
        // Ties go to the highest card (see ai.py).
        scored.push([total / weights, worst, -value(c), c]);
      }
      const pick = minBy(scored, (t) => [t[0], t[1], t[2]]);
      expected = pick[0];
      lead = pick[3];
    } else {
      expected = 0;
      lead = cards[cards.length - 1];
    }
    if (expected > RUN_MAX_LOSERS) continue;
    const rank = [tricks - expected, -suitIndex(suit)];
    if (best === null || compareRank(rank, best[0]) > 0) best = [rank, lead];
  }
  return best ? best[1] : null;
}

// ── Defender cashes a sure trick (see ai.py) ─────────────────────────────────

export const SURE_LEAD = true;

/** The lowest card that wins the trick on every layout, or null (see ai.py). */
function sureLead(player: Seat, hand: Card[], trump: string | null, played: Card[],
  visible: Partial<Record<Seat, Card[]>>, history: AnyPlay[][] | null,
  count: TableCount | null = null): Card | null {
  const partner = PARTNERS[player];
  if (!Object.keys(visible).length || partner in visible || player in visible) return null;
  const dummy = Object.keys(visible)[0] as Seat;
  const dummyHand = visible[dummy]!;
  const tc = count ?? new TableCount(player, hand, [], trump, played, visible, history);
  const unseen = tc.unseen;
  const out = tc.out;
  const hidden = PLAYERS.filter((p) => p !== player && p !== dummy);
  const order = [1, 2, 3].map((k) => PLAYERS[(PLAYERS.indexOf(player) + k) % 4]);
  const ours = [player, partner] as string[];
  const slots = hand.length;
  const ruffing = isSuit(trump) ? trump : null;

  const candidates = [...hand].sort((a, b) => value(a) - value(b) || suitIndex(a.suit) - suitIndex(b.suit));
  for (const c of candidates) {
    const led = c.suit;
    const follows = unseen.filter((x) => x.suit === led);
    const trumps = ruffing && ruffing !== led ? unseen.filter((x) => x.suit === ruffing) : [];
    const trumpKeys = new Set(trumps.map(cardKey));
    const discard = card(SUITS.find((s) => s !== led && s !== ruffing)!, '2');

    const loses = (at: number, plays: AnyPlay[], options: Record<string, Card[]>,
      used: Set<string>): boolean => {
      if (at === 3) return !ours.includes(resolveTrick(plays, trump));
      const seat = order[at];
      for (const x of options[seat]) {
        if (used.has(cardKey(x))) continue;
        // Both hidden seats may be void: they can't ruff with the same trump.
        const next = trumpKeys.has(cardKey(x)) ? new Set([...used, cardKey(x)]) : used;
        if (loses(at + 1, [...plays, [seat, x]], options, next)) return true;
      }
      return false;
    };

    let sure = true;
    for (let n = 0; n <= follows.length && sure; n++) {
      for (const picked of combinations(follows.length, n)) {
        const chosen = new Set(picked);
        const held: Record<string, Card[]> = {
          [hidden[0]]: follows.filter((_, i) => chosen.has(i)),
          [hidden[1]]: follows.filter((_, i) => !chosen.has(i)),
        };
        if (hidden.some((p) => held[p].length && out[p].has(led))) continue;
        if (hidden.some((p) => held[p].length > slots)) continue;
        const options: Record<string, Card[]> = { [dummy]: legalPlays(dummyHand, led) };
        for (const p of hidden) {
          options[p] = held[p].length ? held[p]
            : [discard, ...(ruffing && !out[p].has(ruffing) ? trumps : [])];
        }
        if (loses(0, [[player, c]], options, new Set())) {
          sure = false;
          break;
        }
      }
    }
    if (sure) return c;
  }
  return null;
}

// ── Four rules from the user's review of deals 92, 156 and 174 (see ai.py) ───

export const SURE_LEAD_DECLARER = true;
/** With no sure card, lead the lowest that wins whenever nobody ruffs (see ai.py). */
export const SURE_LEAD_UNRUFFED = true;
export const RUFF_LEAD = false;
export const FORCE_DUMMY = false;
export const DEAD_CARD_LAST = true;
/** Of the cards that win the trick, fourth hand spends a dead one first (see ai.py). */
export const DEAD_WINNER_FIRST = true;

/** No other seat can play a higher card of this suit: every one is gone or ours. */
function dead(c: Card, hand: Card[], gone: Set<string>): boolean {
  const mine = new Set(hand.map(cardKey));
  return FULL_DECK.every((x) => x.suit !== c.suit || value(x) <= value(c)
    || gone.has(cardKey(x)) || mine.has(cardKey(x)));
}

/** The card of a suit to give up first: the lowest dead card, else the lowest. */
function shedFirst(cards: Card[], count: TableCount): Card {
  const deadOnes = cards.filter((c) => count.dead(c));
  return minBy(deadOnes.length ? deadOnes : cards, (c) => [value(c)]);
}

/** A lead for partner to ruff, once the defence has no trumps, or null (see ai.py). */
function ruffLead(player: Seat, hand: Card[], trump: string | null, played: Card[],
  visible: Partial<Record<Seat, Card[]>>, count: TableCount | null = null): Card | null {
  const partner = PARTNERS[player];
  if (!isSuit(trump) || !Object.keys(visible).length || !(partner in visible)) return null;
  const partnerHand = visible[partner]!;
  const tc = count ?? new TableCount(player, hand, [], trump, played, visible);
  if (tc.outstanding(trump).length) return null;
  if (!partnerHand.some((c) => c.suit === trump)) return null;
  let best: [number[], Card] | null = null;
  for (const suit of SUITS) {
    if (suit === trump || partnerHand.some((c) => c.suit === suit)) continue;
    const cards = hand.filter((c) => c.suit === suit);
    if (!cards.length) continue;
    const hasDead = cards.some((c) => tc.dead(c)) ? 1 : 0;
    const rank = [hasDead, cards.length, -suitIndex(suit)];
    if (best === null || compareRank(rank, best[0]) > 0) best = [rank, shedFirst(cards, tc)];
  }
  return best ? best[1] : null;
}

/** The lowest card of `suit` that wins the trick on every layout, or null:
 *  card choice within a suit already chosen, for the declaring side (see ai.py). */
function sureLeadDeclarer(player: Seat, hand: Card[], trump: string | null, played: Card[],
  visible: Partial<Record<Seat, Card[]>>, history: AnyPlay[][] | null, suit: string,
  count: TableCount | null = null): Card | null {
  const partner = PARTNERS[player];
  if (!Object.keys(visible).length || !(partner in visible)) return null;
  const partnerHand = visible[partner]!;
  const tc = count ?? new TableCount(player, hand, [], trump, played, visible, history);
  const unseen = tc.unseen;
  const out = tc.out;
  const left = tc.left;
  const right = tc.right;
  const ours = [player, partner] as string[];
  const slots = hand.length;
  const ruffing = isSuit(trump) ? trump : null;

  const candidates = hand.filter((c) => c.suit === suit).sort((a, b) => value(a) - value(b));
  // The second pass, without ruffs, only when a trump suit makes it differ.
  const passes = SURE_LEAD_UNRUFFED && ruffing ? [true, false] : [true];
  for (const allowRuff of passes) {
    for (const c of candidates) {
      const led = c.suit;
      if (led === ruffing) continue;      // trumps are drawTrump's
      const follows = unseen.filter((x) => x.suit === led);
      const trumps = ruffing && ruffing !== led ? unseen.filter((x) => x.suit === ruffing) : [];
      const trumpKeys = new Set(trumps.map(cardKey));
      const discard = unseen.filter((x) => x.suit !== led && x.suit !== ruffing).slice(0, 1);
      const rest = hand.filter((x) => cardKey(x) !== cardKey(c));
      const partnerView: Partial<Record<Seat, Card[]>> = { [player]: rest, [partner]: partnerHand };
      const replies = new Map<string, Card>();
      const partnerCard = (b: Card): Card => {
        if (!replies.has(cardKey(b))) {
          const trick: AnyPlay[] = [[player, c], [left, b]];
          const legal = legalPlays(partnerHand, led);
          const later = laterHoldings(partner, partnerHand, trick, played, partnerView);
          replies.set(cardKey(b), middlePlay(partner, legal, trick, trump, later));
        }
        return replies.get(cardKey(b))!;
      };

      let sure = true;
      for (let n = 0; n <= follows.length && sure; n++) {
        for (const picked of combinations(follows.length, n)) {
          const chosen = new Set(picked);
          const held: Record<string, Card[]> = {
            [left]: follows.filter((_, k) => chosen.has(k)),
            [right]: follows.filter((_, k) => !chosen.has(k)),
          };
          if ([left, right].some((p) => held[p].length && out[p].has(led))) continue;
          if ([left, right].some((p) => held[p].length > slots)) continue;
          const options: Record<string, Card[]> = {};
          for (const p of [left, right]) {
            options[p] = held[p].length ? held[p]
              : [...discard, ...(allowRuff && ruffing && !out[p].has(ruffing) ? trumps : [])];
          }
          for (const b of options[left]) {
            const pc = partnerCard(b);
            for (const d of options[right]) {
              // Both hidden seats can't ruff with the same trump.
              if (cardKey(d) === cardKey(b) && trumpKeys.has(cardKey(d))) continue;
              const plays: AnyPlay[] = [[player, c], [left, b], [partner, pc], [right, d]];
              if (!ours.includes(resolveTrick(plays, trump))) { sure = false; break; }
            }
            if (!sure) break;
          }
          if (!sure) break;
        }
      }
      if (sure) return c;
    }
  }
  return null;
}

/** A defender's lead in a suit dummy is void in while dummy has trumps, or null (see ai.py). */
function forceDummy(player: Seat, hand: Card[], trump: string | null,
  visible: Partial<Record<Seat, Card[]>>, played: Card[], count: TableCount | null = null): Card | null {
  if (!isSuit(trump) || !Object.keys(visible).length || PARTNERS[player] in visible) return null;
  const dummy = Object.keys(visible)[0] as Seat;
  const dummyHand = visible[dummy]!;
  if (!dummyHand.some((c) => c.suit === trump)) return null;
  let best: [number[], Card] | null = null;
  for (const suit of SUITS) {
    if (suit === trump || dummyHand.some((c) => c.suit === suit)) continue;
    const cards = hand.filter((c) => c.suit === suit);
    if (!cards.length) continue;
    const rank = [cards.length, -suitIndex(suit)];
    if (best === null || compareRank(rank, best[0]) > 0) {
      best = [rank, shedFirst(cards, count ?? new TableCount(player, hand, [], trump, played, visible))];
    }
  }
  return best ? best[1] : null;
}

// ── Defenders lead long suits in notrump (see ai.py) ─────────────────────────

export const NT_LONG_LEAD = true;
export const NT_LONG_LEAD_OPENING_ONLY = false;

/** A defender's lead from its longest suit in notrump, or null (see ai.py). */
function ntLongLead(player: Seat, hand: Card[], trump: string | null, played: Card[],
  visible: Partial<Record<Seat, Card[]>>): Card | null {
  if (isSuit(trump) || (Object.keys(visible).length && PARTNERS[player] in visible)) return null;
  if (NT_LONG_LEAD_OPENING_ONLY && played.length) return null;
  const groups = new Map<Suit, Card[]>();
  for (const c of hand) {
    if (!groups.has(c.suit)) groups.set(c.suit, []);
    groups.get(c.suit)!.push(c);
  }
  const longest = Math.max(...[...groups.values()].map((cards) => cards.length));
  if (longest < 4) return null;
  const tied = [...groups.keys()].filter((s) => groups.get(s)!.length === longest);
  const best = maxBy(tied, (s) => [-gap(s, hand, played), suitIndex(s)]);
  const cards = [...groups.get(best)!].sort((a, b) => value(b) - value(a));
  return cards[1];
}

// ── Notrump defence goes back to the opening-lead suit (see ai.py) ──────────

export const NT_DEFENCE_SUIT = true;

/** In notrump, the defence's opening-lead suit led again, or null (see ai.py). */
function ntDefenceSuit(player: Seat, hand: Card[], trump: string | null, history: AnyPlay[][] | null,
  visible: Partial<Record<Seat, Card[]>>, count: TableCount | null = null): Card | null {
  if (isSuit(trump) || !history || !history.length
    || (Object.keys(visible).length && PARTNERS[player] in visible)) return null;
  const [leader, led] = history[0][0];
  if (leader !== player && leader !== PARTNERS[player]) return null;
  count ??= new TableCount(player, hand, [], trump, [], visible, history);
  if (count.out[leader].has(led.suit)) return null;
  const cards = hand.filter((c) => c.suit === led.suit).sort((a, b) => value(b) - value(a));
  return cards.length ? cards[Math.min(1, cards.length - 1)] : null;
}

// ── An idle trump becomes a ruff (see ai.py) ─────────────────────────────────

export const IDLE_TRUMP_FOR_RUFF = true;

/** The side suit to lead for a ruff in partner's hand instead of a trump, or null (see ai.py). */
function ruffForIdleTrump(player: Seat, hand: Card[], trump: string | null, played: Card[],
  visible: Partial<Record<Seat, Card[]>>, count: TableCount | null = null,
  defenceTrumps = false): Suit | null {
  const partner = PARTNERS[player];
  const other = visible[partner];
  if (!isSuit(trump) || !other) return null;
  count ??= new TableCount(player, hand, [], trump, played, visible);
  if (!defenceTrumps && count.outstanding(trump).length) return null;
  if (!other.some((c) => c.suit === trump)) return null;
  const cards = hand.filter((c) => c.suit !== trump && !other.some((d) => d.suit === c.suit));
  return cards.length ? minBy(cards, (c) => [value(c), suitIndex(c.suit)]).suit : null;
}

function choose(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let result = 1;
  for (let i = 0; i < k; i++) result = Math.floor(result * (n - i) / (i + 1));
  return result;
}

const NO_DRAW = Symbol('no draw');

/** Ruffs in the short-trump hand that drawing trumps would throw away (see ai.py). */
function ruffFirst(hand: Card[], partnerHand: Card[], trump: Suit, outstanding: number): Card | typeof NO_DRAW | null {
  const mine = hand.filter((c) => c.suit === trump);
  const theirs = partnerHand.filter((c) => c.suit === trump);
  if (mine.length === theirs.length) return null;
  const [longHand, shortHand] = mine.length > theirs.length ? [hand, partnerHand] : [partnerHand, hand];
  const shortTrumps = Math.min(mine.length, theirs.length);
  let ruffs = 0;
  let target: [number[], Card] | null = null;
  for (const suit of SUITS) {
    if (suit === trump) continue;
    const longCards = longHand.filter((c) => c.suit === suit);
    const shortCount = shortHand.filter((c) => c.suit === suit).length;
    if (shortCount <= 1 && longCards.length > shortCount) {
      ruffs += longCards.length - shortCount;
      const rank = [shortCount, -longCards.length, suitIndex(suit)];
      if (target === null || compareRank(rank, target[0]) < 0) {
        target = [rank, minBy(longCards, (c) => [value(c)])];
      }
    }
  }
  const rounds = Math.floor((outstanding + 1) / 2);
  if (!ruffs || shortTrumps - rounds >= ruffs) return null;
  return longHand === hand ? target![1] : NO_DRAW;
}

function compareRank(a: number[], b: number[]): number {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  return 0;
}

/** The trump the declaring side should lead to draw trumps, or null (see ai.py). */
function drawTrump(player: Seat, hand: Card[], trump: string | null, played: Card[],
  visible: Partial<Record<Seat, Card[]>>, history: AnyPlay[][] | null,
  shown: Shown | null = null, count: TableCount | null = null): Card | null {
  const plan = drawPlan(player, hand, trump, played, visible, history, shown, count);
  return plan === FUTILE_DRAW ? null : plan;
}

/** Declaring side doesn't lead trumps when drawing would lose a trick to every
 *  trump the defence holds (see ai.py's NO_FUTILE_DRAW). */
export const NO_FUTILE_DRAW = true;
const FUTILE_DRAW = Symbol('futile draw');
/** The declaring side keeps its last trumps when the defence's lone trump wins
 *  the draw anyway and they stop a suit (see ai.py). */
export const LAST_TRUMP_CONTROL = true;
/** The fallback lead, a trump drawTrump didn't choose, gives way to a suit
 *  visible partner can ruff (see ai.py's RUFF_NOT_DRAW). */
export const RUFF_NOT_DRAW = true;

/** drawTrump's card, or null, or FUTILE_DRAW when drawing would gain nothing (see ai.py). */
function drawPlan(player: Seat, hand: Card[], trump: string | null, played: Card[],
  visible: Partial<Record<Seat, Card[]>>, history: AnyPlay[][] | null,
  shown: Shown | null = null, count: TableCount | null = null): Card | typeof FUTILE_DRAW | null {
  const partner = PARTNERS[player];
  if (!isSuit(trump) || !Object.keys(visible).length || !(partner in visible)) return null;
  const partnerHand = visible[partner]!;
  const mine = hand.filter((c) => c.suit === trump).map(value).sort((a, b) => a - b);
  const theirsPartner = partnerHand.filter((c) => c.suit === trump).map(value).sort((a, b) => a - b);
  if (!mine.length) return null;
  const tc = count ?? new TableCount(player, hand, [], trump, played, visible, history, shown);
  const outstanding = tc.outstanding(trump);
  if (!outstanding.length || mine.length + theirsPartner.length <= outstanding.length) return null;

  const ruff = ruffFirst(hand, partnerHand, trump, outstanding.length);
  if (ruff !== null) return ruff === NO_DRAW ? null : ruff;

  const layouts = tc.splits(trump, outstanding);
  if (!layouts.length) return null;

  const memo = new Map<string, number>();
  const scored: [number, number, number, number, Card][] = [];
  for (const c of hand.filter((x) => x.suit === trump).sort((a, b) => value(a) - value(b))) {
    let total = 0;
    let worst = 0;
    let weights = 0;
    let first = 0;
    const rest = mine.filter((v) => v !== value(c));
    const seen = DRAW_PARTNER_SEES ? afterLeadSeen(value(c), rest, theirsPartner, layouts, memo) : null;
    for (const [i, [leftTrumps, rightTrumps, weight]] of layouts.entries()) {
      const losers = seen !== null ? seen[i]
        : afterLead(value(c), rest, theirsPartner, leftTrumps, rightTrumps, memo);
      total += losers * weight;
      weights += weight;
      worst = Math.max(worst, losers);
      if (DRAW_WIN_FIRST) first += firstRoundLost(value(c), theirsPartner, leftTrumps, rightTrumps) * weight;
    }
    scored.push([total / weights, worst, first / weights, value(c), c]);
  }
  let best = minBy(scored, (t) => [t[0], t[1], t[2], t[3]]);
  if (DRAW_WIN_FIRST) {
    // Within the margin of the fewest losers, keep the first round.
    const near = scored.filter((t) => t[0] <= best[0] + DRAW_WIN_MARGIN);
    best = minBy(near, (t) => [t[2], t[0], t[1], t[3]]);
  }
  if (NO_FUTILE_DRAW && outstanding.length >= 2 && best[0] >= outstanding.length) return FUTILE_DRAW;
  if (LAST_TRUMP_CONTROL && outstanding.length === 1 && best[0] >= 1
      && mine.length <= 1 && theirsPartner.length <= 1
      && SUITS.some((s) => s !== trump && !hand.some((c) => c.suit === s)
        && !partnerHand.some((c) => c.suit === s) && tc.unseenIn(s).length >= 2)) {
    return FUTILE_DRAW;
  }
  return best[4];
}

/** Among trumps that lose as many trump tricks, drawPlan leads the one least
 *  likely to lose the first round (see ai.py's DRAW_WIN_FIRST). */
export const DRAW_WIN_FIRST = true;
export const DRAW_WIN_MARGIN = 0.25;

/** 1 if the defence wins the round `led` starts, both sides playing for the
 *  trick alone, else 0 (see ai.py's _first_round_lost). */
function firstRoundLost(led: number, partner: Trumps, left: Trumps, right: Trumps): number {
  let worst = 0;
  for (const b of suitOptions(left, [led, ...partner, ...right])) {
    let ours = 1;
    for (const c of suitOptions(partner, [led, ...left, ...right])) {
      let theirs = 0;
      for (const d of suitOptions(right, [led, ...partner, ...left])) {
        const winner = trickWinner([led, b, c, d]);
        theirs = Math.max(theirs, winner === 1 || winner === 3 ? 1 : 0);
      }
      ours = Math.min(ours, theirs);
    }
    worst = Math.max(worst, ours);
  }
  return worst;
}

// ── Defender plans the suit it leads (see ai.py) ─────────────────────────────

export const DEFENDER_SUIT_PLAN = true;
export const SUIT_PLAN_MAX_UNSEEN = 9;

const RUFF = -1;                          // ai.py's _RUFF: a void seat ruffs
export type PlanCard = number | null;            // a value, a discard (null) or RUFF
export type PlanHands = readonly [Trumps, Trumps, Trumps, Trumps];
/** The suit plan's solved positions, by `planKey`. Values are exact, so this
 *  changes no card, only the time. Cleared with the position memory. */
const SUIT_PLAN_MEMO = new Map<number, number>();

// The suit plan runs on bit masks (bit v: the card of value v), with each
// trick searched alpha-beta: the same values as ai.py's `_plan_trick` and
// `_plan_suit`, which build lists and sort them at every card. The fallback
// lead and the declaring side's discards play out every suit over every
// layout of its unseen cards, and that was most of the robots' slowest cards
// (2026-12-23, `npm run bench` in server/).
const NO_CARD = -2;                       // a discard (ai.py's None)

/** The cards `seat` may play: one from each run of its own (as `distinct`),
 *  or a discard and, where it can, a ruff. Into `out`; returns the count. */
function planMoves(seat: number, m: Int32Array, ruffs: number, out: Int32Array): number {
  const own = m[seat];
  if (!own) {
    out[0] = NO_CARD;
    if (ruffs & (1 << seat)) { out[1] = RUFF; return 2; }
    return 1;
  }
  const others = (m[0] | m[1] | m[2] | m[3]) & ~own;
  let n = 0;
  let previous = -1;
  for (let v = 0; v < 13; v++) {
    if (!(own & (1 << v))) continue;
    // Keep v unless the card below it in this hand is next to it, none of
    // the others' cards in between.
    if (previous < 0 || (others & ((1 << v) - (1 << (previous + 1))))) out[n++] = v;
    previous = v;
  }
  return n;
}

/** The memo key of a position: the owner of each card, lowest first (only
 *  the order of the cards matters), then the ruffs and the leader. */
function planKey(m: Int32Array, ruffs: number, leader: number): number {
  const all = m[0] | m[1] | m[2] | m[3];
  let owners = 0;
  let n = 0;
  for (let v = 0; v < 13; v++) {
    const bit = 1 << v;
    if (!(all & bit)) continue;
    owners = owners * 4 + (m[1] & bit ? 1 : m[2] & bit ? 2 : m[3] & bit ? 3 : 0);
    n++;
  }
  return ((owners * 16 + n) * 16 + ruffs) * 4 + (leader + 1);
}

const popCount = (x: number): number => {
  let n = 0;
  for (; x; x &= x - 1) n++;
  return n;
};

/** Defence tricks from here, `count` cards of the trick down (seats in
 *  `order`, cards in `cards`), searched within (alpha, beta): exact inside
 *  it, a bound outside it. */
function planTrickBits(m: Int32Array, ruffs: number, order: readonly number[], cards: Int32Array,
  count: number, alpha: number, beta: number, memo: Map<number, number>): number {
  if (count === 4) {
    let winner = -1;
    for (let k = 0; k < 4; k++) if (cards[k] === RUFF) { winner = order[k]; break; }
    if (winner < 0) {
      let top = -1, second = -1, topSeat = -1, secondSeat = -1;
      for (let k = 0; k < 4; k++) {
        const v = cards[k];
        if (v < 0) continue;
        if (v > top) { second = top; secondSeat = topSeat; top = v; topSeat = order[k]; }
        else if (v > second) { second = v; secondSeat = order[k]; }
      }
      winner = second < 0 ? topSeat : secondSeat;
    }
    const left = new Int32Array(m);
    for (let k = 0; k < 4; k++) if (cards[k] >= 0) left[order[k]] &= ~(1 << cards[k]);
    if (winner === 0 || winner === 2) return 1 + planSuitBits(left, ruffs, winner, memo);
    return planSuitBits(left, ruffs, -1, memo);
  }
  const seat = order[count];
  const moves = new Int32Array(13);
  const n = planMoves(seat, m, ruffs, moves);
  const defence = seat === 0 || seat === 2;
  let best = defence ? -Infinity : Infinity;
  for (let k = 0; k < n; k++) {
    cards[count] = moves[k];
    const v = planTrickBits(m, ruffs, order, cards, count + 1, alpha, beta, memo);
    if (defence) {
      if (v > best) best = v;
      if (best > alpha) alpha = best;
    } else {
      if (v < best) best = v;
      if (best < beta) beta = best;
    }
    if (alpha >= beta) break;
  }
  return best;
}

/** Defence tricks in the suit, exact (ai.py `_plan_suit`); leader -1: the
 *  defence leads from whichever hand does better. */
function planSuitBits(m: Int32Array, ruffs: number, leader: number, memo: Map<number, number>): number {
  if (!m[0] && !m[2]) return 0;
  if (leader >= 0 && !m[leader]) leader = 2 - leader;
  const key = planKey(m, ruffs, leader);
  const hit = memo.get(key);
  if (hit !== undefined) return hit;
  // The defence leads every trick, so it takes at most one a card it holds.
  const most = popCount(m[0]) + popCount(m[2]);
  const cards = new Int32Array(4);
  const moves = new Int32Array(13);
  let best = 0;
  for (const lead0 of leader >= 0 ? [leader] : [0, 2]) {
    if (!m[lead0] || best >= most) continue;
    const order = PLAN_ORDERS[lead0];
    const n = planMoves(lead0, m, ruffs, moves);
    for (let k = 0; k < n && best < most; k++) {
      cards[0] = moves[k];
      best = Math.max(best, planTrickBits(m, ruffs, order, cards, 1, best, Infinity, memo));
    }
  }
  memo.set(key, best);
  return best;
}

const PLAN_ORDERS = [0, 1, 2, 3].map((lead) => [0, 1, 2, 3].map((k) => (lead + k) % 4));

const planMasks = (hands: PlanHands): Int32Array => {
  const m = new Int32Array(4);
  for (let k = 0; k < 4; k++) for (const v of hands[k]) m[k] |= 1 << v;
  return m;
};
const ruffBits = (ruffs: readonly boolean[]): number =>
  (ruffs[0] ? 1 : 0) | (ruffs[1] ? 2 : 0) | (ruffs[2] ? 4 : 0) | (ruffs[3] ? 8 : 0);

/** Defence tricks from here, the trick under way with `plays` (seat, card),
 *  seats in `order` (ai.py `_plan_trick`). */
export function planTrick(hands: PlanHands, ruffs: readonly boolean[], plays: [number, PlanCard][],
  order: number[], memo: Map<number, number>): number {
  const cards = new Int32Array(4);
  plays.forEach(([, c], k) => { cards[k] = c === null ? NO_CARD : c; });
  return planTrickBits(planMasks(hands), ruffBits(ruffs), order, cards, plays.length, -Infinity, Infinity, memo);
}

/** Defence tricks in the suit, seats 0 and 2 the defence (see ai.py `_plan_suit`). */
export function planSuit(hands: PlanHands, ruffs: readonly boolean[], leader: number | null,
  memo: Map<number, number>): number {
  return planSuitBits(planMasks(hands), ruffBits(ruffs), leader === null ? -1 : leader, memo);
}

/** The card of `choice`'s suit that takes the most tricks in it, or null (see ai.py). */
function defenderSuitPlan(player: Seat, hand: Card[], trump: string | null, played: Card[],
  visible: Partial<Record<Seat, Card[]>>, history: AnyPlay[][] | null, shown: Shown | null,
  choice: Card, count: TableCount | null = null): Card | null {
  if (!Object.keys(visible).length || PARTNERS[player] in visible || player in visible) return null;
  const suit = choice.suit;
  if (isSuit(trump) && suit === trump) return null;
  const mine = hand.filter((c) => c.suit === suit);
  if (mine.length < 2) return null;
  const dummy = Object.keys(visible)[0] as Seat;
  const dummyHand = visible[dummy]!;
  const i = PLAYERS.indexOf(player);
  const seatOf = (p: Seat) => (PLAYERS.indexOf(p) - i + 4) % 4;
  const partner = PARTNERS[player];
  const declarer = PLAYERS.find((p) => p !== player && p !== partner && p !== dummy)!;
  const tc = count ?? new TableCount(player, hand, [], trump, played, visible, history, shown);
  const unseenSuit = tc.unseenIn(suit);
  if (unseenSuit.length > SUIT_PLAN_MAX_UNSEEN) return null;
  const out = tc.out;
  const ruffing = isSuit(trump);
  const ruffs = [false, false, false, false];
  ruffs[seatOf(dummy)] = ruffing && dummyHand.some((c) => c.suit === trump);
  ruffs[seatOf(declarer)] = ruffing && !out[declarer].has(trump!);
  const slots = hand.length;
  const others = tc.unseen.length - unseenSuit.length;
  const floor = (p: Seat) => tc.floor(p, suit);
  const floorPartner = floor(partner);
  const floorDeclarer = floor(declarer);
  const dummyCards = dummyHand.filter((c) => c.suit === suit).map(value).sort((a, b) => a - b);
  const own = mine.map(value).sort((a, b) => a - b);
  const memo = SUIT_PLAN_MEMO;
  if (memo.size > POSITION_MEMO_MAX) memo.clear();
  const totals = new Map(mine.map((c) => [cardKey(c), 0]));
  let weights = 0;
  for (let n = 0; n <= unseenSuit.length; n++) {
    for (const picked of combinations(unseenSuit.length, n)) {
      const toPartner = picked.map((k) => unseenSuit[k]);
      const toDeclarer = unseenSuit.filter((v) => !toPartner.includes(v));
      if ((toPartner.length && out[partner].has(suit)) || (toDeclarer.length && out[declarer].has(suit))) continue;
      if (toPartner.length > slots || toDeclarer.length > slots) continue;
      if (toPartner.length < floorPartner || toDeclarer.length < floorDeclarer) continue;
      const weight = choose(others, slots - toPartner.length);
      if (!weight) continue;
      const hands: Trumps[] = [own, [], toPartner, []];
      hands[seatOf(dummy)] = dummyCards;
      hands[seatOf(declarer)] = toDeclarer;
      weights += weight;
      for (const c of mine) {
        totals.set(cardKey(c), totals.get(cardKey(c))!
          + weight * planTrick(hands as unknown as PlanHands, ruffs, [[0, value(c)]], [0, 1, 2, 3], memo));
      }
    }
  }
  if (!weights) return null;
  const best = Math.max(...totals.values());
  if (totals.get(cardKey(choice)) === best) return choice;
  return maxBy(mine.filter((c) => totals.get(cardKey(c)) === best), (c) => [value(c)]);
}

function lead(hand: Card[], trump: string | null, played: Card[],
  partner: Card[] | null = null): Card {
  const groups = new Map<Suit, Card[]>();
  for (const c of hand) {
    if (!groups.has(c.suit)) groups.set(c.suit, []);
    groups.get(c.suit)!.push(c);
  }
  const best = maxBy(groups.keys(), (s) => [
    -gap(s, hand, played, partner),
    -(isSuit(trump) && s === trump ? 1 : 0),
    groups.get(s)!.length,
    suitIndex(s),
  ]);
  const cards = [...groups.get(best)!].sort((a, b) => value(b) - value(a));
  return cards[Math.min(1, cards.length - 1)];
}

// ── The fallback lead's suit, from the count (see ai.py: COUNT_LEAD) ──

/** The fallback lead picks its suit by playing each suit out over the count (measurement switch). */
export const COUNT_LEAD = true;

/** Port of ai._count_lead_value: [U + (U - V), the card of `suit` that takes the most], or null. */
function countLeadValue(player: Seat, hand: Card[], trump: string | null,
  visible: Partial<Record<Seat, Card[]>>, suit: Suit, tc: TableCount): [number, Card] | null {
  const i = PLAYERS.indexOf(player);
  const seats = [0, 1, 2, 3].map((k) => PLAYERS[(i + k) % 4]);
  const mine = hand.filter((c) => c.suit === suit);
  const hidden = seats.slice(1).filter((s) => !(s in visible));
  const unseen = tc.unseenIn(suit);
  if (hidden.length !== 2 || unseen.length > SUIT_PLAN_MAX_UNSEEN) return null;
  const out = tc.out;
  const slots = tc.hand.length;
  const others = tc.unseen.length - unseen.length;
  const known: Partial<Record<Seat, Card[]>> = { [player]: tc.hand, ...visible };
  const held = new Map<Seat, Trumps>();
  for (const [s, cards] of Object.entries(known) as [Seat, Card[]][]) {
    held.set(s, cards.filter((c) => c.suit === suit).map(value).sort((a, b) => a - b));
  }
  const sideSuit = isSuit(trump) && suit !== trump;
  const ruffs = (seat: Seat): boolean => {
    if (!sideSuit) return false;
    if (seat in known) return known[seat]!.some((c) => c.suit === trump);
    return !out[seat].has(trump!) && tc.unseenIn(trump!).length > 0;
  };
  const canRuff = seats.map(ruffs);
  const turned = [...canRuff.slice(1), ...canRuff.slice(0, 1)];
  const memo = SUIT_PLAN_MEMO;
  if (memo.size > POSITION_MEMO_MAX) memo.clear();
  const [first, second] = hidden;
  const totals = new Map(mine.map((c) => [cardKey(c), 0]));
  let ours = 0;
  let theirs = 0;
  let weights = 0;
  for (let n = 0; n <= unseen.length; n++) {
    for (const picked of combinations(unseen.length, n)) {
      const toFirst = picked.map((k) => unseen[k]);
      const toSecond = unseen.filter((v) => !toFirst.includes(v));
      if ((toFirst.length && out[first].has(suit)) || (toSecond.length && out[second].has(suit))) continue;
      if (toFirst.length > slots || toSecond.length > slots) continue;
      if (toFirst.length < tc.floor(first, suit) || toSecond.length < tc.floor(second, suit)) continue;
      const weight = choose(others, slots - toFirst.length);
      if (!weight) continue;
      const layout = new Map(held);
      layout.set(first, toFirst);
      layout.set(second, toSecond);
      const hands = seats.map((s) => layout.get(s)!) as unknown as PlanHands;
      weights += weight;
      let best = 0;
      for (const c of mine) {
        const tricks = planTrick(hands, canRuff, [[0, value(c)]], [0, 1, 2, 3], memo);
        totals.set(cardKey(c), totals.get(cardKey(c))! + weight * tricks);
        best = Math.max(best, tricks);
      }
      ours += weight * best;
      // The other side opens it: turn the table so the left hand is seat 0.
      const rounds = Math.max(...hands.map((h) => h.length));
      const turnedHands = [...hands.slice(1), ...hands.slice(0, 1)] as unknown as PlanHands;
      theirs += weight * (rounds - planSuit(turnedHands, turned, null, memo));
    }
  }
  if (!weights) return null;
  const card = maxBy(mine, (c) => [totals.get(cardKey(c))!, value(c)]);
  return [(2 * ours - theirs) / weights, card];
}

/** Port of ai._count_lead: the fallback lead's suit chosen by playing each suit out, or null. */
function countLead(player: Seat, hand: Card[], trump: string | null,
  visible: Partial<Record<Seat, Card[]>>, choice: Card, tc: TableCount): Card | null {
  if (!Object.keys(visible).length) return null;
  const declaring = PARTNERS[player] in visible;
  if (isSuit(trump) && !declaring) return null;
  const values = new Map<Suit, [number, Card]>();
  for (const suit of SUITS) {
    if (!hand.some((c) => c.suit === suit) || (declaring && suit === trump)) continue;
    const v = countLeadValue(player, hand, trump, visible, suit, tc);
    if (v === null) return null;
    values.set(suit, v);
  }
  if (!values.size) return null;
  const best = maxBy(values.keys(), (s) => [values.get(s)![0], s === choice.suit ? 1 : 0]);
  return best === choice.suit ? null : values.get(best)![1];
}

// ── Declarer's discards, from the count (see ai.py: COUNT_DISCARD) ──

/** The declaring side's discard is priced by playing each suit out over the count (measurement switch). */
export const COUNT_DISCARD = true;
/** ...and replaces `shed`'s card only when that costs this much more. */
export const COUNT_DISCARD_MARGIN = 0.5;

/** Port of ai._count_discard_costs: the tricks in `suit` each card's discard loses, on average, or null. */
function countDiscardCosts(player: Seat, hand: Card[], trump: string | null,
  visible: Partial<Record<Seat, Card[]>>, suit: Suit, tc: TableCount): Map<string, number> | null {
  const i = PLAYERS.indexOf(player);
  const seats = [0, 1, 2, 3].map((k) => PLAYERS[(i + k) % 4]);
  const mine = hand.filter((c) => c.suit === suit);
  const hidden = seats.slice(1).filter((s) => !(s in visible));
  const unseen = tc.unseenIn(suit);
  if (hidden.length !== 2 || unseen.length > SUIT_PLAN_MAX_UNSEEN) return null;
  const out = tc.out;
  const others = tc.unseen.length - unseen.length;
  const known: Partial<Record<Seat, Card[]>> = { [player]: hand, ...visible };
  const held = new Map<Seat, Trumps>();
  for (const [s, cards] of Object.entries(known) as [Seat, Card[]][]) {
    held.set(s, cards.filter((c) => c.suit === suit).map(value).sort((a, b) => a - b));
  }
  const sideSuit = isSuit(trump) && suit !== trump;
  const ruffs = (seat: Seat): boolean => {
    if (!sideSuit) return false;
    if (seat in known) return known[seat]!.some((c) => c.suit === trump);
    return !out[seat].has(trump!) && tc.unseenIn(trump!).length > 0;
  };
  const canRuff = seats.map(ruffs);
  const turned = [...canRuff.slice(1), ...canRuff.slice(0, 1)];
  const memo = SUIT_PLAN_MEMO;
  if (memo.size > POSITION_MEMO_MAX) memo.clear();
  // Our tricks in the suit, ours opening it plus theirs opening it.
  const twiceOurs = (hands: PlanHands): number => {
    const rounds = Math.max(...hands.map((h) => h.length));
    const turnedHands = [...hands.slice(1), ...hands.slice(0, 1)] as unknown as PlanHands;
    return planSuit(hands, canRuff, null, memo) + rounds - planSuit(turnedHands, turned, null, memo);
  };
  const [first, second] = hidden;
  const roomFirst = tc.size(first);
  const roomSecond = tc.size(second);
  const totals = new Map(mine.map((c) => [cardKey(c), 0]));
  let weights = 0;
  for (let n = 0; n <= unseen.length; n++) {
    for (const picked of combinations(unseen.length, n)) {
      const toFirst = picked.map((k) => unseen[k]);
      const toSecond = unseen.filter((v) => !toFirst.includes(v));
      if ((toFirst.length && out[first].has(suit)) || (toSecond.length && out[second].has(suit))) continue;
      if (toFirst.length > roomFirst || toSecond.length > roomSecond) continue;
      if (toFirst.length < tc.floor(first, suit) || toSecond.length < tc.floor(second, suit)) continue;
      const weight = choose(others, roomFirst - toFirst.length);
      if (!weight) continue;
      const layout = new Map(held);
      layout.set(first, toFirst);
      layout.set(second, toSecond);
      const hands = seats.map((s) => layout.get(s)!) as unknown as PlanHands;
      const full = twiceOurs(hands);
      weights += weight;
      for (const c of mine) {
        const without = hands[0].filter((v) => v !== value(c));
        const rest = [without, hands[1], hands[2], hands[3]] as unknown as PlanHands;
        totals.set(cardKey(c), totals.get(cardKey(c))! + weight * (full - twiceOurs(rest)));
      }
    }
  }
  if (!weights) return null;
  return new Map(mine.map((c) => [cardKey(c), totals.get(cardKey(c))! / (2 * weights)]));
}

/** Port of ai._count_discard: the declaring side's discard priced over the count, or null. */
function countDiscard(player: Seat, hand: Card[], trick: AnyPlay[], trump: string | null,
  visible: Partial<Record<Seat, Card[]>>, choice: Card, tc: TableCount): Card | null {
  if (!trick.length || !Object.keys(visible).length || !(PARTNERS[player] in visible)
    || choice.suit === trick[0][1].suit || choice.suit === trump) return null;
  const costs = new Map<string, number>();
  const cards: Card[] = [];
  for (const suit of SUITS) {
    if (suit === trump || !hand.some((c) => c.suit === suit)) continue;
    const priced = countDiscardCosts(player, hand, trump, visible, suit, tc);
    if (priced === null) return null;
    for (const [k, v] of priced) costs.set(k, v);
    cards.push(...hand.filter((c) => c.suit === suit));
  }
  const cheapest = Math.min(...costs.values());
  if (costs.get(cardKey(choice))! <= cheapest + COUNT_DISCARD_MARGIN) return null;
  return minBy(cards.filter((c) => costs.get(cardKey(c)) === cheapest), (c) => [value(c), suitIndex(c.suit)]);
}

/** Port of ai._fallback_lead: `lead`, its suit chosen from the count where it can be. */
function fallbackLead(player: Seat, hand: Card[], trump: string | null, played: Card[],
  visible: Partial<Record<Seat, Card[]>>, tc: TableCount): Card {
  let choice = lead(hand, trump, played, visible[PARTNERS[player]] ?? null);
  if (COUNT_LEAD) choice = countLead(player, hand, trump, visible, choice, tc) ?? choice;
  return choice;
}

// ── Giving up a trick ── (ai.py: a void robot keeps its trumps, roadmap 3.11)

/** A void robot giving up a trick discards rather than throws a trump (measurement switch). */
export const KEEP_TRUMPS = true;

/** The card to play on a trick this hand isn't trying to win. */
function shed(legal: Card[], trump: string | null): Card {
  if (KEEP_TRUMPS) {
    const side = legal.filter((c) => c.suit !== trump);
    if (side.length) return minBy(side, (c) => [value(c)]);
  }
  return minBy(legal, (c) => [value(c)]);
}

/** Third hand counts an overruff threat by the chance the opponent is out of
 *  the led suit (see ai.py: challenge deal 276). */
export const RUFF_IF_FOLLOWS = true;

/** Port of ai._void_chance. */
function voidChanceOf(player: Seat, hand: Card[], trick: AnyPlay[], played: Card[],
  visible: Partial<Record<Seat, Card[]>>, history: AnyPlay[][],
  out: Record<string, Set<string>>, count: TableCount | null = null): number {
  const i = PLAYERS.indexOf(player);
  const later: Seat[] = [];
  for (let k = 1; k < 4 - trick.length; k++) later.push(PLAYERS[(i + k) % 4]);
  const opponents = later.filter((p) => p !== PARTNERS[player]);
  if (!opponents.length) return 1.0;
  const opp = opponents[0];
  const led = trick[0][1].suit;
  if (opp in visible) return visible[opp]!.some((c) => c.suit === led) ? 0.0 : 1.0;
  if (out[opp]?.has(led)) return 1.0;
  const tc = count ?? new TableCount(player, hand, trick, null, played, visible, history);
  const unseen = tc.unseenCards(led).length;
  if (unseen === 0) return 1.0;
  const size = (p: Seat) => tc.size(p);
  let rest = 0;
  for (const p of PLAYERS) {
    if (!(p in visible) && p !== player && p !== opp && !out[p]?.has(led)) rest += size(p);
  }
  if (rest < unseen) return 0.0;
  return comb(rest, unseen) / comb(rest + size(opp), unseen);
}

function middlePlay(player: Seat, legal: Card[], trick: AnyPlay[], trump: string | null,
  later: Card[], voidChance = 1.0): Card {
  const options: [number, number, Card][] = [];
  for (const c of legal) {
    const [holder, exposed] = outlook(player, c, trick, trump, later, voidChance);
    if ((holder === player || holder === PARTNERS[player]) && exposed <= 1) {
      options.push([exposed, value(c), c]);
    }
  }
  if (options.length) return minBy(options, (o) => [o[0], o[1]])[2];
  return shed(legal, trump);
}

/** Third hand, the last hand in view, plays a card that wins the trick whatever
 *  the last hand does when one exists (see ai.py: challenge deal 319). */
export const THIRD_SEES_LAST = true;

/** Port of ai._third_sees_last. */
function thirdSeesLast(player: Seat, legal: Card[], trick: AnyPlay[], trump: string | null,
  visible: Partial<Record<Seat, Card[]>>, choice: Card): Card {
  const last = PLAYERS[(PLAYERS.indexOf(player) + 1) % 4];
  const lastHand = visible[last];
  if (!lastHand || !lastHand.length) return choice;
  const replies = legalPlays(lastHand, trick[0][1].suit);
  const ours = new Set<string>([player, PARTNERS[player]]);
  const sure = (c: Card) => replies.every(
    (r) => ours.has(resolveTrick([...trick, [player, c], [last, r]], trump)));
  if (sure(choice)) return choice;
  const winners = legal.filter(sure);
  if (!winners.length) return choice;
  return minBy(winners, (c) => [c.suit === trump ? 1 : 0, value(c)]);
}

/** Fourth hand counts partner's winning as its own (see ai.py). */
export const settingsPlay = { lastHandForPartner: true };

/** Fourth hand, out of the led suit with partner already winning, discards
 * rather than ruff (see ai.py). */
export const PARTNER_WINS_NO_RUFF = true;

function playLast(legal: Card[], trick: AnyPlay[], trump: string | null,
  hand: Card[] | null = null, played: Card[] | null = null, count: TableCount | null = null): Card {
  const partner = trick[1][0];
  if (count === null && hand !== null) {
    const me = PLAYERS[(PLAYERS.indexOf(trick[trick.length - 1][0] as Seat) + 1) % 4];
    count = new TableCount(me, hand, trick, trump, played ?? []);
  }
  const tc = count;
  const ours = settingsPlay.lastHandForPartner ? [AI_TAG, partner] : [AI_TAG];
  const winning = legal.filter((c) => ours.includes(resolveTrick([...trick, [AI_TAG, c]], trump)));
  if (winning.length) {
    if (PARTNER_WINS_NO_RUFF && trump !== null && isSuit(trump)) {
      const side = winning.filter((c) => c.suit !== trump);
      if (side.length < winning.length && !legal.some((c) => c.suit === trick[0][1].suit)
          && side.length) {
        return shed(side, trump);
      }
    }
    if (DEAD_WINNER_FIRST && hand !== null) {
      const deadOnes = winning.filter((c) => tc!.dead(c));
      if (deadOnes.length) return minBy(deadOnes, (c) => [value(c)]);
    }
    return minBy(winning, (c) => [value(c)]);
  }
  if (DEAD_CARD_LAST && hand !== null) {
    const led = trick[0][1].suit;
    const deadOnes = legal.filter((c) => c.suit === led && tc!.dead(c));
    if (deadOnes.length) return minBy(deadOnes, (c) => [value(c)]);
  }
  return shed(legal, trump);
}
