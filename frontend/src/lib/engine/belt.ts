// Port of belt.py, line for line: the robots for BELT, "buy it or belt it"
// (rulesets.ts): ordinary bridge, the highest card wins, and every contract
// ends doubled. Bidding is GIB's, with the forced double handled here; card
// play is bridge habits for the first tricks, then the sampled solver.
import { BELT, BELTED, SECOND_HIGHEST, forcedDouble } from './rulesets';
import {
  AuctionState, PARTNERS, PARTNERSHIP, PLAYERS, legalPlays, resolveTrick, type Play,
} from './auction';
import { RANKS, SUITS, card, cardKey, maxBy, minBy, parseBid, sameCard, value, type Card, type Seat,
  type Suit, type Vulnerability } from './card';
import { beltSystemBid } from './beltBidding';
import { aiBidExplained, aiPlay, beltBitSolver, sampledTotals, type SampledSolver, type Shown } from './ai';

type AnyPlay = Play<string>;
type Decision = [string, string];

/** The alert on a forced double: it says what the call shows, which is nothing. */
export const FORCED_ALERT = 'Forced double: no suit to buy here.';   // beltBidding.ts's too

/** Sampled double dummy play from this many cards in hand (trick 4 on). */
export let SAMPLED_CARDS = 10;
export function setSampledCards(n: number): void {
  SAMPLED_CARDS = n;
}
/** Leads after the opening lead are searched from this many cards in hand
 *  (12: from trick 2); 0, from SAMPLED_CARDS. `SAMPLED_LEAD_CARDS` in belt.py. */
export let SAMPLED_LEAD_CARDS = 0;
export function setSampledLeadCards(n: number): void {
  SAMPLED_LEAD_CARDS = n;
}
/** The opening lead skips "cash a sure winner" (see belt.py). On since Dec 23. */
export let OPENING_LEAD_NO_CASH = true;
export function setOpeningLeadNoCash(on: boolean): void {
  OPENING_LEAD_NO_CASH = on;
}

/** BELT's solver for the sampled play: the WebAssembly one with BELT's rule
 *  once the app plugs it in, `beltBitSolver` until then (null puts it back).
 *  Every exact solver gives the same values, so this changes speed, never a
 *  card (belt.py's default is the Python solver). */
let beltSolver: SampledSolver | null = null;   // read at call time: ai.ts and this module import each other
export function setBeltSolver(solver: SampledSolver | null): void {
  beltSolver = solver;
}

/** Once the bidding goes on over a forced double, GIB reads that double as the
 *  pass it stands for (see belt.py). */
export const FORCED_AS_PASS = true;
/** The sampled play asks the Belt bidder which hidden hands bid as they did
 *  (see belt.py). */
export const BELT_REPLAY = true;
/** Belt's own bidding system (beltBidding.ts) in place of GIB and the forced
 *  double: `OWN_SYSTEM` in belt.py. On: the owner saw the head to head (+2.4 IMPs). */
export let OWN_SYSTEM = true;
export function setOwnSystem(on: boolean): void { OWN_SYSTEM = on; }
/** Second highest, belted bids Belt's system with judgement points:
 *  `BELTED_OWN_SYSTEM` in belt.py. On: the owner saw the head to head (+0.8 IMPs). */
export let BELTED_OWN_SYSTEM = true;
export function setBeltedOwnSystem(on: boolean): void { BELTED_OWN_SYSTEM = on; }
/** The robots bid beltBidding.ts's tables under this ruleset. */
export function ownSystemFor(ruleset: string | null | undefined): boolean {
  return ruleset === BELTED ? BELTED_OWN_SYSTEM : ruleset === BELT && OWN_SYSTEM;
}

const RANKS_HIGH = ['A', 'K', 'Q', 'J', '10'];
const FULL_DECK: Card[] = SUITS.flatMap((s) => RANKS.map((r) => card(s, r)));
const has = (cards: Card[], c: Card): boolean => cards.some((x) => sameCard(x, c));

// ── Bidding ─────────────────────────────────────────────────────────────────

const said = new WeakMap<AuctionState, Map<number, Decision>>();

function robotAlerts(auction: AuctionState): Record<number, string> {
  const out: Record<number, string> = {};
  for (const [i, [call, why]] of said.get(auction) ?? new Map<number, Decision>()) {
    if (i < auction.calls.length && auction.calls[i][1] === call) out[i] = why;
  }
  return out;
}

/** Indexes of the doubles made by a seat that could not pass. */
export function forcedDoubles(auction: AuctionState): Set<number> {
  const replay = new AuctionState(auction.dealer, auction.vulnerability, BELT);
  const forced = new Set<number>();
  auction.calls.forEach(([seat, call], i) => {
    if (call === 'X' && replay.mustBelt()) forced.add(i);
    replay.applyCall(seat, call);
  });
  return forced;
}

/** A Belt auction as GIB sees it, under the second-highest auction rules
 *  (every Belt call is legal there too). Once a bid follows a forced double,
 *  that double and any redouble of it read as passes (FORCED_AS_PASS). */
class View extends AuctionState {
  /** The calls as they were made. */
  private made: [Seat, string][] = [];
  /** Those now read as passes. */
  readonly unsaid = new Set<number>();

  constructor(dealer: Seat, vulnerability: Vulnerability, private readonly forced: ReadonlySet<number>) {
    super(dealer, vulnerability, SECOND_HIGHEST);
  }

  override replay(n?: number): AuctionState {
    const a = new View(this.dealer, this.vulnerability, this.forced);
    for (const [seat, call] of this.made.slice(0, n)) a.applyCall(seat, call);
    return a;
  }

  override applyCall(player: Seat, call: string): void {
    super.applyCall(player, call);
    this.made.push([player, call]);
    if (parseBid(call) === null) return;
    const since: number[] = [];                  // the calls since the last bid
    for (let i = this.calls.length - 2; i >= 0 && parseBid(this.calls[i][1]) === null; i--) since.push(i);
    if (!since.some((i) => this.forced.has(i))) return;
    for (const i of since) {
      if (this.calls[i][1] !== 'Pass') {
        this.calls[i] = [this.calls[i][0], 'Pass'];
        this.unsaid.add(i);
      }
    }
  }
}

function standsForced(auction: AuctionState): boolean {
  for (let i = auction.calls.length - 1; i >= 0; i--) {
    if (auction.calls[i][1] !== 'Pass') return forcedDoubles(auction).has(i);
  }
  return false;
}

export function beltBidExplained(player: Seat, hand: Card[], auction: AuctionState,
  alerts?: Record<number, string>): Decision {
  let decision: Decision;
  if (auction.ruleset === BELTED ? BELTED_OWN_SYSTEM : OWN_SYSTEM) {
    decision = beltSystemBid(player, hand, auction);
  } else if (standsForced(auction)) {
    decision = ['Pass', 'Leaving the forced double in.'];
  } else {
    const known = alerts ?? robotAlerts(auction);
    const view = new View(auction.dealer, auction.vulnerability,
      FORCED_AS_PASS ? forcedDoubles(auction) : new Set());
    for (const [seat, call] of auction.calls) view.applyCall(seat, call);
    const [call, why] = aiBidExplained(player, hand, view, Object.fromEntries(
      Object.entries(known).filter(([i]) => !view.unsaid.has(Number(i)))));
    decision = auction.mustBelt() && (call === 'Pass' || call === 'X') ? ['X', FORCED_ALERT] : [call, why];
  }
  if (!said.has(auction)) said.set(auction, new Map());
  said.get(auction)!.set(auction.calls.length, decision);
  return decision;
}

// ── Card play ───────────────────────────────────────────────────────────────

export function beltPlay(player: Seat, hand: Card[], trick: AnyPlay[], trump: string | null,
  played: Card[], visible: Partial<Record<Seat, Card[]>> = {},
  history: AnyPlay[][] | null = null, shown: Shown | null = null): Card {
  const led = trick.length ? trick[0][1].suit : null;
  const legal = legalPlays(hand, led);
  if (legal.length === 1) return legal[0];
  if (!trick.length && !played.length) visible = {};
  const hist = history ?? [];
  if (BELT_REPLAY && shown?.auction) shown = { ...shown, auction: { ...shown.auction, key: undefined, ruleset: BELT } };
  const searchFrom = !trick.length ? Math.max(SAMPLED_CARDS, SAMPLED_LEAD_CARDS) : SAMPLED_CARDS;
  if (hand.length <= searchFrom && Object.keys(visible).length) {
    const totals = sampledTotals(player, hand, trick, trump, played, visible, hist, legal,
      shown, null, beltSolver ?? beltBitSolver);
    if (totals) {
      const best = Math.max(...legal.map((c) => totals.get(cardKey(c))!));
      return minBy(legal.filter((c) => totals.get(cardKey(c)) === best), (c) => [value(c)]);
    }
  }
  const k = new Known(player, hand, trick, trump, played, visible, hist);
  if (!trick.length) return lead(k, legal, shown);
  return follow(k, legal);
}

class Known {
  readonly partner: Seat;
  readonly trump: Suit | null;
  readonly visible: Partial<Record<Seat, Card[]>> = {};
  readonly unseen: Card[];
  readonly live: Card[];
  readonly out: Record<string, Set<string>> = {};

  constructor(readonly player: Seat, readonly hand: Card[], readonly trick: AnyPlay[],
    trump: string | null, played: Card[], visible: Partial<Record<Seat, Card[]>>,
    history: AnyPlay[][]) {
    this.partner = PARTNERS[player];
    this.trump = (SUITS as readonly string[]).includes(trump ?? '') ? trump as Suit : null;
    for (const [s, c] of Object.entries(visible) as [Seat, Card[]][]) {
      if (s !== player) this.visible[s] = [...c];
    }
    const gone = [...played, ...trick.map(([, c]) => c)];
    const seen = [...hand, ...gone];
    for (const cards of Object.values(this.visible)) seen.push(...cards!);
    this.unseen = FULL_DECK.filter((c) => !has(seen, c));
    this.live = FULL_DECK.filter((c) => !has(gone, c));
    for (const p of PLAYERS) this.out[p] = new Set();
    for (const plays of [...history, trick]) {
      if (!plays.length) continue;
      const suit = plays[0][1].suit;
      for (const [p, c] of plays.slice(1)) if (c.suit !== suit) this.out[p].add(suit);
    }
  }

  ourCards(): Card[] {
    return [...this.hand, ...(this.visible[this.partner] ?? [])];
  }

  isTop(c: Card): boolean {
    const ours = this.ourCards();
    return !this.live.some((x) => x.suit === c.suit && value(x) > value(c) && !has(ours, x));
  }

  theirTrumps(): number {
    if (this.trump === null) return 0;
    const ours = this.ourCards();
    const onTrick = this.trick.map(([, c]) => c);
    return this.live.filter((c) => c.suit === this.trump && !has(ours, c) && !has(onTrick, c)).length;
  }

  ruffDanger(suit: Suit): boolean {
    if (this.trump === null || suit === this.trump || this.theirTrumps() === 0) return false;
    const opponents = PLAYERS.filter((p) => PARTNERSHIP[p] !== PARTNERSHIP[this.player]);
    return opponents.some((p) => this.out[p].has(suit) && !this.out[p].has(this.trump!));
  }
}

function sequenceTop(cards: Card[]): Card | null {
  const ranks = [...cards].sort((a, b) => value(b) - value(a)).map((c) => c.rank);
  for (let i = 0; i + 1 < RANKS_HIGH.length; i++) {
    const [hi, lo] = [RANKS_HIGH[i], RANKS_HIGH[i + 1]];
    if (ranks.includes(hi) && ranks.includes(lo)) return cards.find((c) => c.rank === hi)!;
  }
  return null;
}

function bySuit(cards: Card[]): Record<Suit, Card[]> {
  const out = { C: [], D: [], H: [], S: [] } as Record<Suit, Card[]>;
  for (const c of cards) out[c.suit].push(c);
  for (const s of SUITS) out[s].sort((a, b) => value(b) - value(a));
  return out;
}

function lead(k: Known, legal: Card[], shown: Shown | null): Card {
  const suits = bySuit(legal);
  const sideTrumps = k.trump ? k.ourCards().filter((c) => c.suit === k.trump) : [];
  const declaring = k.partner in k.visible;
  if (declaring && k.trump && suits[k.trump].length && sideTrumps.length >= 8 && k.theirTrumps()) {
    const top = suits[k.trump][0];
    return k.isTop(top) ? top : suits[k.trump][suits[k.trump].length - 1];
  }
  const opening = OPENING_LEAD_NO_CASH && !Object.keys(k.visible).length && k.hand.length === 13;
  for (const s of opening ? [] : SUITS) {
    if (suits[s].length && k.isTop(suits[s][0]) && !k.ruffDanger(s) && s !== k.trump) return suits[s][0];
  }
  if (shown && !declaring) {
    const theirs = (shown[k.partner] ?? {}) as Partial<Record<Suit, number>>;
    const withCards = SUITS.filter((s) => suits[s].length);
    if (withCards.length) {
      const best = maxBy(withCards, (s) => [theirs[s] ?? 0]);
      if ((theirs[best] ?? 0) >= 4) {
        const cards = suits[best];
        return sequenceTop(cards) ?? (cards.length === 2 ? cards[0] : cards[cards.length - 1]);
      }
    }
  }
  let sides = SUITS.filter((s) => suits[s].length && s !== k.trump);
  if (!sides.length) sides = SUITS.filter((s) => suits[s].length);
  const seqs = sides.filter((s) => sequenceTop(suits[s])).map((s) => [suits[s].length, sequenceTop(suits[s])!] as const);
  if (seqs.length) return maxBy(seqs, (t) => [t[0], value(t[1])])[1];
  if (k.trump === null) {
    const longest = maxBy(sides, (s) => [suits[s].length, suits[s].reduce((n, c) => n + value(c), 0)]);
    const cards = suits[longest];
    return cards.length >= 4 ? cards[3] : cards[cards.length - 1];
  }
  let noAce = sides.filter((s) => suits[s][0].rank !== 'A');
  if (!noAce.length) noAce = sides;
  const longest = maxBy(noAce, (s) => [suits[s].length, -value(suits[s][0])]);
  return suits[longest][suits[longest].length - 1];
}

function beats(c: Card, best: Card, trump: Suit | null): boolean {
  if (c.suit === best.suit) return value(c) > value(best);
  return trump !== null && c.suit === trump;
}

function sureNow(k: Known, best: Card): boolean {
  const led = k.trick[0][1].suit;
  const trump = k.trump;
  const i = PLAYERS.indexOf(k.player);
  const later = Array.from({ length: 3 - k.trick.length }, (_, n) => PLAYERS[(i + n + 1) % 4]);
  for (const seat of later) {
    if (PARTNERSHIP[seat] === PARTNERSHIP[k.player]) continue;
    const cards = k.visible[seat];
    let isVoid: boolean;
    let pool: Card[];
    if (cards !== undefined) {
      isVoid = !cards.some((c) => c.suit === led);
      pool = cards;
    } else {
      isVoid = k.out[seat].has(led);
      pool = k.out[seat].has(best.suit) && best.suit !== led ? [] : k.unseen;
    }
    for (const c of pool) {
      if (c.suit === best.suit && value(c) > value(best) && (c.suit === led || isVoid)) return false;
      if (trump && best.suit !== trump && c.suit === trump && isVoid && !k.out[seat].has(trump)) return false;
    }
  }
  return true;
}

function topOfRun(k: Known, winners: Card[]): Card {
  const sorted = [...winners].sort((a, b) => value(b) - value(a));
  let pick = sorted[0];
  const outside = k.live.filter((c) => !has(k.hand, c));
  for (const c of sorted.slice(1)) {
    if (c.suit !== pick.suit || outside.some((x) => x.suit === c.suit && value(c) < value(x) && value(x) < value(pick))) break;
    pick = c;
  }
  return pick;
}

function follow(k: Known, legal: Card[]): Card {
  const led = k.trick[0][1].suit;
  const trump = k.trump;
  const seat = resolveTrick(k.trick, trump, BELT);
  const best = k.trick.find(([p]) => p === seat)![1];
  const ours = PARTNERSHIP[seat as Seat] === PARTNERSHIP[k.player];
  const low = minBy(legal, (c) => [c.suit === trump ? 1 : 0, value(c)]);
  const winners = legal.filter((c) => beats(c, best, trump)).sort((a, b) => value(a) - value(b));
  const position = k.trick.length;
  const following = legal[0].suit === led;
  if (ours && (position === 3 || sureNow(k, best))) return following ? low : discard(k, legal);
  if (following) {
    if (!winners.length) return low;
    if (position === 1) {
      const ledCard = k.trick[0][1];
      if (RANKS_HIGH.slice(0, 4).includes(ledCard.rank) && RANKS_HIGH.includes(winners[0].rank)) return winners[0];
      return low;
    }
    if (position === 2) return topOfRun(k, winners);
    return winners[0];
  }
  const trumps = winners.filter((c) => c.suit === trump);
  if (trumps.length) return trumps[0];
  return discard(k, legal);
}

function discard(k: Known, legal: Card[]): Card {
  const suits = bySuit(legal);
  let side = SUITS.filter((s) => suits[s].length && s !== k.trump);
  if (!side.length) side = SUITS.filter((s) => suits[s].length);
  let plain = side.filter((s) => !k.isTop(suits[s][0]));
  if (!plain.length) plain = side;
  const s = maxBy(plain, (x) => [suits[x].length, -value(suits[x][0])]);
  return suits[s][suits[s].length - 1];
}

// ── Dispatch ────────────────────────────────────────────────────────────────

/** The robot's call for whichever ruleset the auction is played under. */
export function robotBidExplained(player: Seat, hand: Card[], auction: AuctionState,
  alerts?: Record<number, string>): Decision {
  return forcedDouble(auction.ruleset)
    ? beltBidExplained(player, hand, auction, alerts)
    : aiBidExplained(player, hand, auction, alerts) as Decision;
}

/** The robot's card under `ruleset`, with aiPlay's arguments. */
export function robotPlay(ruleset: string | null | undefined, ...args: Parameters<typeof aiPlay>): Card {
  if (ruleset === BELT) return beltPlay(...args);
  if (ruleset === BELTED) return beltedPlay(...args);
  return aiPlay(...args);
}

/** Second highest, belted's card: second highest's robot (aiPlay), whose
 *  sampled play asks this auction's bidder which hidden hands bid as they did. */
export function beltedPlay(player: Seat, hand: Card[], trick: AnyPlay[], trump: string | null,
  played: Card[], visible: Partial<Record<Seat, Card[]>> = {},
  history: AnyPlay[][] | null = null, shown: Shown | null = null): Card {
  if (shown?.auction) shown = { ...shown, auction: { ...shown.auction, key: undefined, ruleset: BELTED } };
  return aiPlay(player, hand, trick, trump, played, visible, history, shown);
}
