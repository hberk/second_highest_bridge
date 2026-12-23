// Port of gib.py: GIB 2/1 game force, the robots' default bidding system.
// A line-for-line port, deliberately -- engine.test.ts holds every call and
// alert to the Python engine's exact output. Read gib.py for the reasons.
import { SUITS, maxBy, parseBid, type Card, type Seat, type Suit } from './card';
import { AuctionState, PARTNERS, kept } from './auction';

export type Decision = [string, string];

export const SYM: Record<Suit, string> = { S: '♠', H: '♥', D: '♦', C: '♣' };
const MAJORS: readonly Suit[] = ['H', 'S'];
const MINORS: readonly Suit[] = ['C', 'D'];

export const OPEN_MIN = 11;
export const NT1: [number, number] = [15, 17];
export const NT2: [number, number] = [20, 21];
export const NT_AFTER_2C: [number, number] = [22, 24];
export const STRONG_2C = 22;
export const WEAK: [number, number] = [5, 10];
export const FOURTH_SEAT: [number, number] = [11, 15];
/** The fourth-seat two-bid shows exactly six (2026-12-01). See gib.py. */
export const FOURTH_SEAT_SIX = true;
/** A weak two's suit, in judgement points, by vulnerability, and one more in
 *  second seat (the user's call, 2026-10-28). See gib.py. */
export const WEAK_TWO_SUIT_JP = { fav: 0, equal: 0, unfav: 2 };
export const WEAK_TWO_SECOND_SEAT = 1;
/** The fewest HCP that respond to a one-level opening (the user's call, 2026-10-23). */
export const RESPONSE_MIN = 7;
export const RAISE: [number, number] = [7, 10];
export const LIMIT: [number, number] = [11, 12];
export const JACOBY_MIN = 13;
export const SPLINTER: [number, number] = [13, 16];
/** Opener's splinter after a single raise, 1M-2M-3♠/4x (roadmap 3.8). */
export const SELF_SPLINTER_MIN = 18;
/** Opener makes that splinter (measurement switch); responder answers it either way. */
export const SELF_SPLINTER = true;
/** The robots answer responder's ask after a short-suit game try, but never
 *  ask (gib.py). After a game try, 9 trumps bid game and 8 stop (gib.py). */
export const TRY_FOUR_ACCEPT = true;
export const TRY_FOUR_ACCEPT_ALL = true;
export const TRY_FIVE_PASS = true;
export const TWO_OVER_ONE = 12;
export const JUMP_SHIFT_POINTS = 17;
export const DRURY: [number, number] = [10, 12];
export const INVERTED_MIN = 10;
export const OVERCALL_1: [number, number] = [8, 17];
export const OVERCALL_2: [number, number] = [10, 17];
export const WJO: [number, number] = [3, 9];
export const NT_OVERCALL: [number, number] = [15, 18];
export const TAKEOUT_MIN = 12;
const NEGATIVE: Record<number, number> = { 1: 6, 2: 8, 3: 10 };
/** Over a minor opening, bid a five-card unbid major (1M on 6+ HCP, 2M on
 *  10+) rather than make a negative double (the user's call, 2026-10-28). See gib.py. */
export const NEG_BIDS_FIVE = true;
export const EXTRAS_DOUBLE = false;
export const TWO_SUITED_MIN = 8;
/** Game by judgement points (the user's call, 2026-10-23): GAME for every game
 *  but a major suit's, GAME_MAJOR for a major, NT_GAME opposite our 1NT/2NT. See gib.py. */
export const GAME = 32;
export const GAME_MAJOR = 26;
const NT_GAME = 28;
/** Judge level on the variant's card values (true) or on HCP (false). See gib.py. */
export const settingsGib = { judgeByVariant: true, cueLimitAt3: true };
/** Responder's cuebid raise of a minor opening needs 4+ diamonds or 5+ clubs (gib.py). */
export const CUE_MINOR_SUPPORT = true;
/** Responder's pre-emptive jump raise over interference needs 5+ trumps in a minor (gib.py). */
export const PREEMPT_MINOR_FIVE = true;
/** A responder who already passed partner's 1x raises to the cheapest level over
 *  the opponents' balancing action, never the pre-emptive jump (gib.py). */
export const PASSED_RESPONDER_RAISE = true;
/** Advancer's cuebid raise past three of partner's suit: 2NT is the limit
 *  raise or better and the cuebid asks for a stopper for 3NT. See gib.py. */
export const CUE_2NT = true;
const CUE_ASK_HCP = 13;
/** Double, then a new suit: 18+ HCP and 5+ cards, too strong to overcall (the
 *  user's call, 2026-10-28). A takeout doubler without them does not bid a new
 *  suit; advancer raises it. Bid only through the two level. See gib.py. */
export const DOUBLE_THEN_SUIT = true;
const DOUBLER_SUIT_HCP = 18;
const DOUBLER_SUIT_JUDGE = 14;
const DOUBLER_RAISE_HCP = 6;
const DOUBLER_SUIT_LEVEL = 2;
/** The doubler's suit answering partner's responsive double is forced, not
 *  the 18+ double-then-suit, so advancer does not raise it to game. */
export const DOUBLER_SUIT_NOT_ANSWER = true;
/** Past DOUBLER_SUIT_LEVEL, the doubler bids the suit at the three level with
 *  DOUBLER_SUIT_LEN3+ cards, and the alert says so (the user's call,
 *  2026-11-06). 0 keeps three-level suits out. See gib.py. */
const DOUBLER_SUIT_LEN3 = 6;
/** Slam on points needs 37 judgement points, not 33 (the user's call, 2026-10-31). See gib.py. */
export const SLAM = 37;
const GRAND = 37;

const isSuit = (s: string | null | undefined): s is Suit =>
  s === 'C' || s === 'D' || s === 'H' || s === 'S';
const isMajor = (s: string | null | undefined) => s === 'H' || s === 'S';
const isMinor = (s: string | null | undefined) => s === 'C' || s === 'D';
const idx = (s: string) => SUITS.indexOf(s as Suit);

function cmpTuple(a: number[], b: number[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  }
  return a.length - b.length;
}

/** Python's sorted(xs, key=..., reverse=...): stable either way. */
function sortedBy<T>(xs: readonly T[], key: (t: T) => number[], reverse = false): T[] {
  return [...xs].sort((a, b) => (reverse ? cmpTuple(key(b), key(a)) : cmpTuple(key(a), key(b))));
}

// ── Hands ─────────────────────────────────────────────────────────────────────

/** What an honour or a middle card counts for: HCP, judgement points (K=Q=3,
 *  A=J=10=9=1: a deck holds 40; the jack counted 0 until 2026-10-23, see
 *  gib.py) and controls. */
const WORTH: Partial<Record<string, { hcp: number; judge: number; controls: number }>> = {
  A: { hcp: 4, judge: 1, controls: 2 },
  K: { hcp: 3, judge: 3, controls: 1 },
  Q: { hcp: 2, judge: 3, controls: 0 },
  J: { hcp: 1, judge: 1, controls: 0 },
  '10': { hcp: 0, judge: 1, controls: 0 },
  '9': { hcp: 0, judge: 1, controls: 0 },
};

export class Hand {
  groups: Record<Suit, Card[]>;
  len: Record<Suit, number>;
  hcp: number;
  shape: number[];
  points: number;
  balanced: boolean;
  controls: number;
  judge: number;

  constructor(readonly cards: Card[]) {
    const groups: Record<Suit, Card[]> = { C: [], D: [], H: [], S: [] };
    let hcp = 0;
    let judge = 0;
    let controls = 0;
    for (const c of cards) {
      groups[c.suit].push(c);
      const worth = WORTH[c.rank];
      if (worth === undefined) continue;
      hcp += worth.hcp;
      judge += worth.judge;
      controls += worth.controls;
    }
    const len = { C: groups.C.length, D: groups.D.length, H: groups.H.length, S: groups.S.length };
    this.groups = groups;
    this.len = len;
    this.hcp = hcp;
    this.shape = [len.C, len.D, len.H, len.S].sort((a, b) => b - a);
    const [a, b, c, d] = this.shape;
    const flat = a === 4 && b === 3 && c === 3 && d === 3;
    this.points = hcp + Math.max(0, len.C - 4) + Math.max(0, len.D - 4) + Math.max(0, len.H - 4)
      + Math.max(0, len.S - 4) - (flat ? 1 : 0);
    this.balanced = flat || (a === 4 && b === 4 && c === 3 && d === 2) || (a === 5 && b === 3 && c === 3 && d === 2);
    this.controls = controls;
    this.judge = settingsGib.judgeByVariant ? judge : hcp;
  }

  /** Judgement points (K=Q=3, A=J=10=9=1) in one suit. */
  suitJudge(suit: Suit): number {
    return this.groups[suit].reduce((n, c) => n + (c.rank === 'K' || c.rank === 'Q' ? 3
      : c.rank === 'A' || c.rank === 'J' || c.rank === '10' || c.rank === '9' ? 1 : 0), 0);
  }

  has(suit: Suit, rank: string): boolean {
    return this.groups[suit].some((c) => c.rank === rank);
  }

  top(suit: Suit, ranks: readonly string[]): number {
    return this.groups[suit].filter((c) => ranks.includes(c.rank)).length;
  }

  goodSuit(suit: Suit): boolean {
    return this.top(suit, ['A', 'K', 'Q']) >= 2 || this.top(suit, ['A', 'K', 'Q', 'J', '10']) >= 3;
  }

  stopper(suit: Suit): boolean {
    const n = this.len[suit];
    return this.has(suit, 'A') || (this.has(suit, 'K') && n >= 2)
      || (this.has(suit, 'Q') && n >= 3) || (this.has(suit, 'J') && n >= 4);
  }

  short(exclude: string | null = null): Suit[] {
    return sortedBy(SUITS.filter((s) => s !== exclude && this.len[s] <= 1),
      (s) => [this.len[s], idx(s)]);
  }

  keycards(trump: string | null): number {
    const aces = SUITS.filter((s) => this.has(s, 'A')).length;
    return aces + (isSuit(trump) && this.has(trump, 'K') ? 1 : 0);
  }

  aces(): number {
    return SUITS.filter((s) => this.has(s, 'A')).length;
  }

  longest(among: readonly Suit[] = SUITS): Suit {
    return maxBy(among, (s) => [this.len[s], idx(s)]);
  }
}

let lastHand: Hand | null = null;

/** `cards` as the bidding reads them. The rules that look at a call each ask,
 *  so the hand they last asked about is kept until the next call is chosen
 *  (`newHand`): cards leave a hand in the play. */
export function handOf(cards: Card[]): Hand {
  if (lastHand === null || lastHand.cards !== cards) lastHand = new Hand(cards);
  return lastHand;
}

export function newHand(): void {
  lastHand = null;
}

// ── Calls ─────────────────────────────────────────────────────────────────────

export function levelOf(call: string | null | undefined): number {
  const parsed = call ? parseBid(call) : null;
  return parsed ? parsed[0] : 0;
}

export function strainOf(call: string | null | undefined): string | null {
  const parsed = call ? parseBid(call) : null;
  return parsed ? parsed[1] : null;
}

export function rankOf(call: string): number {
  const [lvl, strain] = parseBid(call)!;
  return (lvl - 1) * 5 + ['C', 'D', 'H', 'S', 'NT'].indexOf(strain);
}

type Rec = [Seat, string];

/** What the calls alone tell a seat, whatever its hand: made once for each
 *  auction (`kept`). */
class Reading {
  readonly pd: Seat;
  readonly calls: Rec[];
  readonly legal: string[];
  readonly ours: Rec[];
  readonly theirs: Rec[];
  readonly seq: string[];
  readonly weOpened: boolean;
  readonly opener: Seat | null;
  readonly ntOvercall: boolean;
  /** `once`'s answers. */
  readonly answers: Answers = [];

  constructor(readonly me: Seat, auction: AuctionState) {
    this.pd = PARTNERS[me];
    this.calls = auction.calls.map(([w, c]) => [w, c] as Rec);
    this.legal = auction.legalCalls();
    const us = (w: Seat) => w === this.me || w === this.pd;
    this.ours = this.calls.filter(([w, c]) => us(w) && c !== 'Pass');
    this.theirs = this.calls.filter(([w, c]) => !us(w) && c !== 'Pass');
    this.seq = this.ours.map(([, c]) => c);
    const first = this.calls.find(([, c]) => c !== 'Pass');
    this.weOpened = first !== undefined && us(first[0]);
    this.opener = this.ours.length ? this.ours[0][0] : null;
    // Our 1NT overcall of a one-level opening, and they have only passed
    // since: systems on, the 1NT opening's whole structure, every round.
    let ntOvercall = false;
    if (!this.weOpened && this.seq.length && this.seq[0] === '1NT'
      && levelOf(first![1]) === 1) {
      const at = this.calls.findIndex(([w, c]) => us(w) && c === '1NT');
      ntOvercall = this.calls.slice(at + 1).every(([w, c]) => us(w) || c === 'Pass');
    }
    this.ntOvercall = ntOvercall;
  }
}

/** Answers by question, or by question and argument: see `once`. */
type Answers = unknown[];
let questions = 0;

/** `f`, worked out once for each auction and seat unless it looks at the hand
 *  (`Ctx.h`): the same calls take it down the same path until it does. The
 *  answer is shared: don't change it. */
function once<T>(f: (ctx: Ctx) => T): (ctx: Ctx) => T {
  const question = questions++;
  return (ctx) => {
    const known = ctx.answers[question] as T | undefined;
    if (known !== undefined) return known;
    const before = ctx.looked;
    ctx.looked = false;
    const answer = f(ctx);
    if (!ctx.looked) {
      ctx.answers[question] = answer;
      ctx.looked = before;
    }
    return answer;
  };
}

/** The same for a question with an argument. */
function onceFor<A extends number | string, T>(f: (ctx: Ctx, about: A) => T): (ctx: Ctx, about: A) => T {
  const question = questions++;
  return (ctx, about) => {
    const answers = (ctx.answers[question] ??= new Map()) as Map<A, T>;
    const known = answers.get(about);
    if (known !== undefined) return known;
    const before = ctx.looked;
    ctx.looked = false;
    const answer = f(ctx, about);
    if (!ctx.looked) {
      answers.set(about, answer);
      ctx.looked = before;
    }
    return answer;
  };
}

export class Ctx {
  me: Seat;
  pd: Seat;
  calls: Rec[];
  legal: string[];
  ours: Rec[];
  theirs: Rec[];
  seq: string[];
  weOpened: boolean;
  opener: Seat | null;
  ntOvercall: boolean;
  answers: Answers;
  /** Has anyone looked at the hand? */
  looked = false;
  private readonly hand: Hand;

  constructor(player: Seat, cards: Card[], readonly auction: AuctionState) {
    const reading = kept(auction, player, () => new Reading(player, auction));
    this.me = player;
    this.pd = reading.pd;
    this.hand = handOf(cards);
    this.calls = reading.calls;
    this.legal = reading.legal;
    this.ours = reading.ours;
    this.theirs = reading.theirs;
    this.seq = reading.seq;
    this.weOpened = reading.weOpened;
    this.opener = reading.opener;
    this.ntOvercall = reading.ntOvercall;
    this.answers = reading.answers;
  }

  get h(): Hand {
    this.looked = true;
    return this.hand;
  }

  /** The same seat and hand, some of the calls read as others. */
  reread(changes: Partial<Pick<Ctx, 'calls' | 'ours' | 'theirs' | 'seq'>>): Ctx {
    this.looked = true;
    return Object.assign(Object.create(Object.getPrototypeOf(this)), this, { answers: [] }, changes) as Ctx;
  }

  ok(call: string | null | undefined): boolean {
    return call != null && this.legal.includes(call);
  }

  cheapest(strain: string, floor = 1): string | null {
    for (let lvl = floor; lvl < 8; lvl++) {
      const call = `${lvl}${strain}`;
      if (this.legal.includes(call)) return call;
    }
    return null;
  }

  passedHand(seat: Seat): boolean {
    const first = this.calls.find(([w]) => w === seat);
    return first !== undefined && first[1] === 'Pass';
  }

  mine(): string[] {
    return this.ours.filter(([w]) => w === this.me).map(([, c]) => c);
  }

  partners(): string[] {
    return this.ours.filter(([w]) => w === this.pd).map(([, c]) => c);
  }

  iAmOpener(): boolean {
    return this.opener === this.me;
  }

  private naturalMemo: boolean | null = null;

  /** Are our calls read naturally where the uncontested system has a
   *  convention? Our first call is a natural 2♣ overcall, not a strong 2♣;
   *  or our 1M opening was overcalled and partner's 2NT was natural, not
   *  Jacoby (NATURAL_2NT). Each case touches its own calls only. */
  get natural(): boolean {
    return this.naturalMemo ??= readsNaturally(this);
  }

  private contestMemo: Contest | null | undefined = undefined;

  /** What the opponents' bids change in reading ours (INTERFERENCE_READ):
   *  `auctionContest` for this side, cached. */
  get contest(): Contest | null {
    if (this.contestMemo === undefined) this.contestMemo = INTERFERENCE_READ ? contestFor(this) : null;
    return this.contestMemo;
  }

  current(): string | null {
    const hb = this.auction.highestBid;
    return hb ? `${hb[0]}${hb[1]}` : null;
  }
}

const contestFor = once((ctx) => auctionContest(ctx.calls, ctx.me));
const readsNaturally = once((ctx) => (NATURAL_2C && OVERCALL_READ && ctx.seq.length > 0 && ctx.seq[0] === '2C'
  && ourTwoLevelOvercall(ctx) !== null) || contested2nt(ctx));

// ── Alerts that recur ─────────────────────────────────────────────────────────

const TO_PLAY = 'To play.';
const natural = (suit: Suit) => `Natural, ${SYM[suit]}.`;

/** `decision`, unless partner has already bid past it. Only a human partner
 *  does that, by not answering a convention (2NT-3♣-3NT): the contract is theirs. */
const placed = (ctx: Ctx, decision: Decision): Decision =>
  ctx.ok(decision[0]) ? decision : ['Pass', 'Partner placed the contract.'];

// ── Entry point ───────────────────────────────────────────────────────────────

/** Calls a branch produced that were not legal, caught by the guard. */
export const ILLEGAL: [Rec[], Decision][] = [];

/** Lebensohl after their weak two is doubled for takeout, (2x) X (P) ?, from
 *  https://www.bridgebum.com/lebensohl_over_weak_two.php. See gib.py. */
export const LEBENSOHL_WEAK_TWO = true;
export const LEBENSOHL_INVITE = 8;
export const LEBENSOHL_GF: number | null = null;
export const LEBENSOHL_STRONG = 18;
export const LEBENSOHL_ACCEPT = 15;
export const LEBENSOHL_COUNT: 'judge' | 'points' = 'points';
export const LEBENSOHL_GAME_JUMP: number | null = 9;
export const LEBENSOHL_NT_ACCEPT = false;
export const LEBENSOHL_JUMP_INVITE = false;

function lebensohlSpot(ctx: Ctx): [Suit, Seat, Seat, string[]] | null {
  const k = ctx.calls.findIndex(([, c]) => c !== 'Pass');
  if (k < 0 || ctx.calls.length < k + 3) return null;
  const [opener, opening] = ctx.calls[k];
  const [doubler, x] = ctx.calls[k + 1];
  const us = (w: Seat) => w === ctx.me || w === ctx.pd;
  if (us(opener) || !['2D', '2H', '2S'].includes(opening) || x !== 'X' || !us(doubler)) return null;
  const after = ctx.calls.slice(k + 2);
  if (after.some(([w, c]) => c !== 'Pass' && !us(w))) return null;
  const ours = after.filter(([w]) => us(w)).map(([, c]) => c);
  if (ours.includes('Pass')) return null;
  const advancer = doubler === ctx.me ? ctx.pd : ctx.me;
  return [strainOf(opening) as Suit, doubler, advancer, ours];
}

function lebensohlLong(h: Hand, their: Suit): Suit {
  return maxBy(SUITS.filter((s) => s !== their),
    (s) => [h.len[s], isMajor(s) ? 1 : 0, SUITS.indexOf(s)]);
}

export function lebensohlWeakTwo(ctx: Ctx): Decision | null {
  if (!LEBENSOHL_WEAK_TWO) return null;
  const spot = lebensohlSpot(ctx);
  if (spot === null) return null;
  const [their, doubler, advancer, ours] = spot;
  const h = ctx.h;
  const pts = LEBENSOHL_COUNT === 'points' ? h.points : h.judge;
  const t = SYM[their];
  const unbid = MAJORS.filter((s) => s !== their);
  const four = unbid.filter((s) => h.len[s] >= 4);
  const stop = h.stopper(their);
  const cue = `3${their}`;
  const relay = LEBENSOHL_GF !== null ? `Lebensohl: weak, or forcing with a ${t} stopper. Asks for 3♣.`
    : 'Lebensohl: weak. Asks for 3♣.';
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((c, i) => c === b[i]);
  const game = (c: string) => c === '3NT' || c === '4H' || c === '4S';
  if (ctx.me === advancer && !ours.length) {
    const five = unbid.filter((s) => h.len[s] >= 5);
    if (five.length && LEBENSOHL_GAME_JUMP !== null && h.points >= LEBENSOHL_GAME_JUMP && ctx.ok(`4${five[0]}`)
        && !ctx.ok(`2${five[0]}`)) {
      const m = maxBy(five, (s) => [h.len[s], SUITS.indexOf(s)]);
      return [`4${m}`, `5+ ${SYM[m]}, ${LEBENSOHL_GAME_JUMP}+ points. To play.`];
    }
    if (LEBENSOHL_GF !== null && pts >= LEBENSOHL_GF) {
      if (five.length && ctx.ok(`4${five[0]}`)) {
        const m = maxBy(five, (s) => [h.len[s], SUITS.indexOf(s)]);
        return [`4${m}`, `5+ ${SYM[m]}, game values. To play.`];
      }
      if (stop && ctx.ok('2NT')) return ['2NT', relay];
      if (four.length && ctx.ok(cue)) return [cue, `Game forcing, a four-card unbid major, no ${t} stopper. Artificial.`];
      if (ctx.ok('3NT')) return ['3NT', `Game forcing, no four-card unbid major, no ${t} stopper. To play.`];
      return null;
    }
    const s = lebensohlLong(h, their);
    if (!LEBENSOHL_JUMP_INVITE && ctx.ok(`2${s}`)) return [`2${s}`, 'Longest suit other than theirs. Answering the double.'];
    if (pts >= LEBENSOHL_INVITE) {
      return ctx.ok(`3${s}`) ? [`3${s}`, LEBENSOHL_GF !== null ? '8-11 points, longest suit. Invitational.'
        : '8+ points, longest suit.'] : null;
    }
    if (ctx.ok(`2${s}`)) return [`2${s}`, '0-7 points, longest suit.'];
    if (ctx.ok('2NT')) return ['2NT', relay];
    return null;
  }
  if (ctx.me === doubler && same(ours, ['2NT'])) {
    const five = unbid.filter((s) => h.len[s] >= 5);
    if (h.judge >= LEBENSOHL_STRONG && five.length && ctx.ok(`4${five[0]}`)) {
      return [`4${five[0]}`, `Strong, 5+ ${SYM[five[0]]}. To play.`];
    }
    return ctx.ok('3C') ? ['3C', 'Relay, forced. Artificial.'] : null;
  }
  if (ctx.me === advancer && same(ours, ['2NT', '3C'])) {
    if (LEBENSOHL_GF !== null && pts >= LEBENSOHL_GF) {
      if (four.length && ctx.ok(cue)) return [cue, `Game forcing, a four-card unbid major, a ${t} stopper. Artificial.`];
      if (ctx.ok('3NT')) return ['3NT', `A ${t} stopper, no four-card unbid major. To play.`];
      return null;
    }
    const s = lebensohlLong(h, their);
    if (s === 'C') return ['Pass', 'Weak, clubs. To play.'];
    if (ctx.ok(`3${s}`)) return [`3${s}`, 'Weak. To play.'];
    return ['Pass', 'Weak. To play.'];
  }
  const slow = same(ours, ['2NT', '3C', cue]);
  if (ctx.me === doubler && (same(ours, [cue]) || slow)) {
    const fits = unbid.filter((s) => h.len[s] >= 4);
    if (fits.length) {
      const m = maxBy(fits, (s) => [h.len[s], SUITS.indexOf(s)]);
      if (ctx.ok(`4${m}`)) return [`4${m}`, `4+ ${SYM[m]}. To play.`];
    }
    if ((stop || slow) && ctx.ok('3NT')) return ['3NT', TO_PLAY];
    const m = maxBy(unbid, (s) => [h.len[s], SUITS.indexOf(s)]);
    if (ctx.ok(`4${m}`)) return [`4${m}`, 'To play.'];
    return null;
  }
  if (ctx.me === doubler && ours.length && game(ours[ours.length - 1])) return ['Pass', 'Game reached.'];
  if (ctx.me === doubler && ours.length === 1 && levelOf(ours[0]) === 3 && isSuit(strainOf(ours[0]))
      && strainOf(ours[0]) !== their) {
    const s = strainOf(ours[0]) as Suit;
    if (h.judge >= LEBENSOHL_ACCEPT) {
      if (isMajor(s) && h.len[s] >= 3 && ctx.ok(`4${s}`)) return [`4${s}`, 'Accepting. To play.'];
      if (LEBENSOHL_NT_ACCEPT && stop && ctx.ok('3NT')) return ['3NT', 'Accepting. To play.'];
    }
    return ['Pass', 'Declining the invitation.'];
  }
  if (ctx.me === doubler && ours.length === 3 && ours[0] === '2NT' && ours[1] === '3C'
      && ours[2] !== cue && ours[2] !== '3NT') return ['Pass', 'Partner is weak.'];
  if (ctx.me === advancer && ours.length >= 2 && game(ours[ours.length - 1])) return ['Pass', 'Game reached.'];
  return null;
}

export function gibBid(player: Seat, cards: Card[], auction: AuctionState): Decision | null {
  newHand();
  const ctx = new Ctx(player, cards, auction);
  if (!ctx.legal.length) return null;
  const runout = ntRunout(ctx);
  if (runout) return [runout[0], nameTheSuit(runout[0], runout[1])];
  const leb = lebensohlWeakTwo(ctx);
  if (leb) return [leb[0], nameTheSuit(leb[0], leb[1])];
  if (TWO_SUITER_ALONE || ARTIFICIAL_READ) {
    const alone = (TWO_SUITER_ALONE ? twoSuiterAlone(ctx) : null) ?? afterTwoSuiterAlone(ctx);
    if (alone) return [alone[0], nameTheSuit(alone[0], alone[1])];
  }
  let decision = minorInviteAnswer(ctx) ?? minorShortAnswer(ctx) ?? decide(ctx);
  if (decision) {
    // Systems on over our double of their 1NT: the transfer's suit is
    // not shown until it is completed, so total tricks can't read it.
    const systems = ntXSystems(ctx);
    if (systems && systems[0] === decision[0] && systems[1] === decision[1]) {
      return [decision[0], nameTheSuit(decision[0], decision[1])];
    }
  }
  const placedByJam = afterJam(ctx);
  if (placedByJam && JAM_NEVER_AGAIN && (!decision || decision[0] !== 'X')) return placedByJam;
  if (placedByJam && !JAM_NEVER_AGAIN) decision = placedByJam;
  if (!decision || (decision[0] !== 'X' && decision[0] !== 'XX')) {
    decision = jamGame(ctx) ?? decision;   // a penalty double outranks the jam
  }
  if (!decision || decision[0] === 'Pass') decision = weakTwoGame(ctx) ?? decision;
  decision = totalTricks(ctx, decision) ?? decision;
  decision = majorOverNotrump(ctx, decision) ?? decision;
  decision = fitOverNotrump(ctx, decision) ?? decision;
  decision = minorNotNotrump(ctx, decision) ?? decision;
  decision = minorGameBar(ctx, decision) ?? decision;
  if (decision === null) return null;
  if (GF_2C_CONTESTED && decision[0] === 'Pass') decision = strong2cContested(ctx) ?? decision;
  if (GF_NO_PASS && decision[0] === 'Pass' && forcedToGame(ctx)) {
    const forced = continuation(ctx);
    if (forced[0] !== 'Pass' && ctx.legal.includes(forced[0])) decision = forced;
  }
  if (!ctx.legal.includes(decision[0] as string)) {
    ILLEGAL.push([ctx.calls, decision]);
    decision = continuation(ctx);
    if (!ctx.legal.includes(decision[0])) decision = ['Pass', 'Nothing to add.'];
  }
  return [decision[0], nameTheSuit(decision[0], decision[1])];
}

export function nameTheSuit(call: string, alert: string): string {
  const s = strainOf(call);
  if (isSuit(s) && !alert.includes(SYM[s]) && !alert.toLowerCase().includes('artificial')) {
    return alert.replace(/\.+$/, '') + `, ${SYM[s]}.`;
  }
  return alert;
}

/** Our Michaels cuebid read as GIB's (see gib.py). Measured +0.01; off. */
export const MICHAELS_OWNS = false;

function owns(ctx: Ctx): boolean {
  if (MICHAELS_OWNS && ourTwoSuiter(ctx)) return true;
  return ctx.seq.some((c, i) => strainOf(c) === 'NT'
    || (isSuit(strainOf(c)) && shownSuit(ctx.seq, i) !== strainOf(c)));
}

function decide(ctx: Ctx): Decision | null {
  for (const step of [answerAsk, afterMyAsk]) {
    const decision = step(ctx);
    if (decision) return decision;
  }
  if (!ctx.theirs.length) {
    if (!ctx.seq.length) return opening(ctx);
    return uncontested(ctx);
  }
  let decision = contestedRaiseGame(ctx) ?? backToFirstSuit(ctx) ?? contested(ctx);
  if (decision === null && owns(ctx)) decision = continuation(ctx);
  return decision;
}

// ── Openings ──────────────────────────────────────────────────────────────────

function opens(h: Hand): boolean {
  const two = [...h.shape].slice(0, 2).reduce((a, b) => a + b, 0);
  return h.hcp >= 12 || (h.hcp >= OPEN_MIN && h.hcp + two >= 20);
}

function openingSuit(h: Hand): Suit {
  const longest = Math.max(...SUITS.map((s) => h.len[s]));
  if (longest >= 5) return maxBy(SUITS.filter((s) => h.len[s] === longest), (s) => [idx(s)]);
  const c = h.len.C;
  const d = h.len.D;
  if (d > c) return 'D';
  if (c > d) return 'C';
  return c >= 4 ? 'D' : 'C';
}

function oneLevelAlert(suit: Suit): string {
  if (isMajor(suit)) return `5+ ${SYM[suit]}, 11-21 HCP.`;
  if (suit === 'D') return `3+ ${SYM.D}, usually 4. 11-21 HCP.`;
  return `3+ ${SYM.C}, 11-21 HCP.`;
}

function opening(ctx: Ctx): Decision {
  const h = ctx.h;
  const fourth = ctx.calls.length === 3;
  if (h.hcp >= STRONG_2C && ctx.ok('2C')) return ['2C', '22+ HCP. Strong, forcing. Artificial.'];
  if (h.balanced && NT2[0] <= h.hcp && h.hcp <= NT2[1]) return ['2NT', '20-21 HCP, balanced.'];
  if (h.balanced && NT1[0] <= h.hcp && h.hcp <= NT1[1]) return ['1NT', '15-17 HCP, balanced.'];
  const game = LONG_GAME && LONG_GAME_OPEN ? longGame(ctx, [...SUITS]) : null;
  if (game) return game;
  const best = h.longest();
  const six = FOURTH_SEAT_SIX ? h.len[best] === 6 : h.len[best] >= 6;
  if (fourth && best !== 'C' && six
    && FOURTH_SEAT[0] <= h.points && h.points <= FOURTH_SEAT[1] && ctx.ok(`2${best}`)) {
    return [`2${best}`, `${FOURTH_SEAT_SIX ? '6' : '6+'} ${SYM[best]}, ${FOURTH_SEAT[0]}-${FOURTH_SEAT[1]} points. Fourth seat.`];
  }
  if (opens(h)) {
    const suit = openingSuit(h);
    return [`1${suit}`, oneLevelAlert(suit)];
  }
  const lo = weakFloor(ctx);
  if (!fourth && lo <= h.hcp && h.hcp <= WEAK[1]) {
    const n = h.len[best];
    const span = `${lo}-${WEAK[1]} HCP`;
    if ((isMajor(best) || PREEMPT_FOUR_MINOR) && n >= 8 && ctx.ok(`4${best}`)) {
      return [`4${best}`, `8+ ${SYM[best]}, ${span}. Pre-emptive.`];
    }
    if (n >= 7 && ctx.ok(`3${best}`)) return [`3${best}`, `7+ ${SYM[best]}, ${span}. Pre-emptive.`];
    if (n === 6 && best !== 'C' && weakTwoSuit(ctx, best) && ctx.ok(`2${best}`)) {
      return [`2${best}`, `6 ${SYM[best]}, ${span}. Weak two.`];
    }
  }
  return ['Pass', 'Not an opening hand.'];
}

// The pre-empt floor at favourable vulnerability (USBC vugraph study,
// 2026-12-13). null: WEAK[0] at every vulnerability.
export const PREEMPT_FAV_MIN: number | null = 3;

function vulClass(ctx: Ctx): 'fav' | 'equal' | 'unfav' {
  const v = ctx.auction.vulnerability;
  const ns = ctx.me === 'North' || ctx.me === 'South';
  const we = v === 'Both' || v === (ns ? 'N/S' : 'E/W');
  const they = v === 'Both' || v === (ns ? 'E/W' : 'N/S');
  return we && !they ? 'unfav' : they && !we ? 'fav' : 'equal';
}

function weakFloor(ctx: Ctx): number {
  return PREEMPT_FAV_MIN !== null && vulClass(ctx) === 'fav' ? PREEMPT_FAV_MIN : WEAK[0];
}

/** Enough judgement points in the suit for a weak two, by vulnerability and seat. */
// An eight-card minor opens at the four level, as an eight-card major does
// (the user's rule, 2026-12-08). False: a minor opens at three.
export const PREEMPT_FOUR_MINOR = true;

function weakTwoSuit(ctx: Ctx, suit: Suit): boolean {
  const v = ctx.auction.vulnerability;
  const ns = ctx.me === 'North' || ctx.me === 'South';
  const we = v === 'Both' || v === (ns ? 'N/S' : 'E/W');
  const they = v === 'Both' || v === (ns ? 'E/W' : 'N/S');
  let bar = WEAK_TWO_SUIT_JP[we && !they ? 'unfav' : they && !we ? 'fav' : 'equal'];
  if (ctx.calls.length === 1) bar += WEAK_TWO_SECOND_SEAT;
  const jp = ctx.h.groups[suit].reduce((n, c) => n + (c.rank === 'K' || c.rank === 'Q' ? 3
    : c.rank === 'A' || c.rank === 'J' || c.rank === '10' || c.rank === '9' ? 1 : 0), 0);
  return jp >= bar;
}

// ── Uncontested auctions ──────────────────────────────────────────────────────

function uncontested(ctx: Ctx): Decision {
  const first = ctx.seq[0];
  if (first === '1NT' || first === '2NT') return notrump(ctx, 0);
  if (first === '2C') return strongTwo(ctx);
  if (levelOf(first) === 1) return oneSuit(ctx);
  return preempt(ctx);
}

// ── 1-of-a-suit openings ──────────────────────────────────────────────────────

function oneSuit(ctx: Ctx): Decision {
  const seq = ctx.seq;
  const n = seq.length;
  const x = strainOf(seq[0]) as Suit;
  if (n === 1) return isMajor(x) ? respondMajor(ctx, x) : respondMinor(ctx, x);
  if (n === 2) return openerRebid(ctx, x, seq[1]);
  if (n === 3) {
    const decision = responderRebid(ctx, x);
    if (decision) return decision;
  }
  if (n === 4) {
    const decision = openerThird(ctx, x);
    if (decision) return decision;
  }
  if (n === 5 && seq[2] === '2NT' && seq[3] === '3C' && levelOf(seq[1]) === 1 && isMajor(strainOf(seq[1]))) {
    const ans = seq[4];
    const s = strainOf(ans);
    if (ans !== '3NT' && isMajor(s) && ctx.h.len[s as Suit] + (s === strainOf(seq[1]) ? 3 : 4) >= 8) {
      return [`4${s}`, TO_PLAY];
    }
    if (ans === '3NT') return ['Pass', 'Partner placed the contract.'];
    return ['3NT', TO_PLAY];
  }
  if (n === 5) {
    const decision = afterPreferenceTry(ctx, x);
    if (decision) return decision;
  }
  if (n === 5 || n === 6) {
    const decision = afterNmf(ctx, x);
    if (decision) return decision;
  }
  return continuation(ctx);
}

function jumpShift(ctx: Ctx, x: Suit): Decision | null {
  const h = ctx.h;
  if (ctx.passedHand(ctx.me) || h.points < JUMP_SHIFT_POINTS || h.controls < 4) return null;
  for (const y of sortedBy(SUITS, (s) => [h.len[s], idx(s)], true)) {
    if (idx(y) > idx(x) && h.len[y] >= 5 && h.goodSuit(y) && ctx.ok(`2${y}`)) {
      return [`2${y}`, `5+ ${SYM[y]}, ${JUMP_SHIFT_POINTS}+ points. Strong jump shift.`];
    }
  }
  return null;
}

/** Count the trump length in a raise of 1M (the user's call, 2026-10-28): it
 *  is chosen on HCP plus one point for each trump past three. See gib.py. */
export const RAISE_TRUMP_POINTS = true;

/** 1M-2M / 3M / 4M on four or more trumps, judged on HCP + trumps past three. */
function raiseOnTrumpPoints(ctx: Ctx, x: Suit): Decision | null {
  const value = ctx.h.hcp + ctx.h.len[x] - 3;
  const passed = ctx.passedHand(ctx.me);
  if (value > LIMIT[1] && ctx.ok(`4${x}`)) return [`4${x}`, `4+ ${SYM[x]}, game values.`];
  if (value >= LIMIT[0] && !passed) return [`3${x}`, `4+ ${SYM[x]}. Limit raise.`];
  if (value >= RAISE[0] && !(passed && value >= DRURY[0])) {
    return [`2${x}`, `3+ ${SYM[x]}. Single raise.`];
  }
  return null;
}

function respondMajor(ctx: Ctx, x: Suit): Decision {
  const h = ctx.h;
  const hcp = h.hcp;
  const sup = h.len[x];
  const passed = ctx.passedHand(ctx.me);
  const shortness = h.short(x);
  if (sup >= 5 && hcp < 10 && shortness.length && ctx.ok(`4${x}`)) {
    return [`4${x}`, `5+ ${SYM[x]}, under 10 HCP. Pre-emptive raise.`];
  }
  if (RAISE_TRUMP_POINTS && sup >= 4 && hcp < JACOBY_MIN) {
    const raise = raiseOnTrumpPoints(ctx, x);
    if (raise) return raise;
  }
  if (hcp < RESPONSE_MIN) return ['Pass', `Fewer than ${RESPONSE_MIN} HCP.`];
  if (sup >= 4 && !passed && hcp >= JACOBY_MIN) {
    if (shortness.length && hcp <= SPLINTER[1]) {
      const s = shortness[0];
      const call = splinterCall(x, s);
      if (ctx.ok(call)) {
        return [call, `Splinter: 4+ ${SYM[x]}, short ${SYM[s]}, ${SPLINTER[0]}-${SPLINTER[1]} HCP.`];
      }
    }
    return ['2NT', `Jacoby: 4+ ${SYM[x]}, ${JACOBY_MIN}+ HCP, game forcing.`];
  }
  if (passed && sup >= 3 && DRURY[0] <= hcp && hcp <= DRURY[1]) {
    return ['2C', `Drury: 3+ ${SYM[x]}, ${DRURY[0]}-${DRURY[1]} HCP. Artificial.`];
  }
  if (sup >= 4 && LIMIT[0] <= hcp && hcp <= LIMIT[1] && !passed) {
    if (RAISE_TRUMP_POINTS) return [`3${x}`, `4+ ${SYM[x]}. Limit raise.`];
    return [`3${x}`, `4+ ${SYM[x]}, ${LIMIT[0]}-${LIMIT[1]} HCP. Limit raise.`];
  }
  if (sup >= 3 && RAISE[0] <= hcp && hcp <= RAISE[1]) {
    if (RAISE_TRUMP_POINTS) return [`2${x}`, `3+ ${SYM[x]}. Single raise.`];
    return [`2${x}`, `3+ ${SYM[x]}, ${RAISE[0]}-${RAISE[1]} HCP.`];
  }
  const js = jumpShift(ctx, x);
  if (js) return js;
  if (x === 'H' && h.len.S >= 4) return ['1S', `4+ ${SYM.S}, ${RESPONSE_MIN}+ HCP.`];
  if (!passed && hcp >= TWO_OVER_ONE) {
    if (x === 'S' && h.len.H >= 5) return ['2H', `5+ ${SYM.H}, 12+ HCP. Game forcing.`];
    if (h.len.D >= 4 && h.len.D > h.len.C) return ['2D', `4+ ${SYM.D}, 12+ HCP. Game forcing.`];
    if (h.len.C >= 3) return ['2C', `3+ ${SYM.C}, 12+ HCP. Game forcing.`];
    return ['2D', `4+ ${SYM.D}, 12+ HCP. Game forcing.`];
  }
  if (passed) return ['1NT', `${RESPONSE_MIN}-11 HCP, no fit.`];
  return ['1NT', `${RESPONSE_MIN}-11 HCP. Forcing.`];
}

// A light response opposite a minor opening (the user's call, 2026-10-28):
// with a singleton or void in partner's minor, SHORT_RESPONSE_MIN HCP is
// enough for a one-level suit. Fresh deals, head to head: +0.19, t = +3.4.
export const SHORT_RESPONSE_MIN = 5;

function oneLevelResponseAlert(m: Suit, x: Suit): string {
  return `4+ ${SYM[m]}, ${RESPONSE_MIN}+ HCP, or ${SHORT_RESPONSE_MIN}+ short in ${SYM[x]}.`;
}

// Responder to 1♣/1♦ with five or more in both majors, equal length, bids
// 1♠ first and shows hearts next time (the user's call, 2026-11-22). 3♥ is
// game forcing (opener: 4♥ or 4♠ on three, else 3NT), 2♥ over 1NT or
// opener's minor is to play. Uncontested only. See gib.py.
export const SPADES_FIRST_55 = true;
export const SPADES_FIRST_55_GF = GAME_MAJOR;

function fiveFiveShown(seq: string[]): boolean {
  if (!SPADES_FIRST_55 || seq.length < 4) return false;
  const x = strainOf(seq[0]);
  const [r, o, last] = [seq[1], seq[2], seq[3]];
  if (!isMinor(x) || levelOf(seq[0]) !== 1 || r !== '1S' || (last !== '2H' && last !== '3H')) return false;
  if (last === '2H') return o === '1NT' || o === `2${x}`;
  const os = strainOf(o);
  return ['1NT', '2NT', `2${x}`, `3${x}`].includes(o)
    || (isMinor(os) && levelOf(o) === 2 && idx(os as Suit) < idx(x as Suit));
}

function fiveFiveRebid(ctx: Ctx, x: Suit, o: string, lo: number): Decision | null {
  const h = ctx.h;
  if (!(SPADES_FIRST_55 && h.len.S >= 5 && h.len.H === h.len.S)) return null;
  const hcp = h.judge;
  if (o === `3${x}` || (hcp + lo >= SPADES_FIRST_55_GF && fiveFiveShown([...ctx.seq.slice(0, 3), '3H']))) {
    if (ctx.ok('3H')) return ['3H', `5+ ${SYM.H}, 5+ ${SYM.S}. Game forcing.`];
    return null;
  }
  if ((o === '1NT' || o === `2${x}`) && ctx.ok('2H')) return ['2H', `5+ ${SYM.H}, 5+ ${SYM.S}, to play.`];
  return null;
}

function fiveFiveAnswer(ctx: Ctx): Decision {
  const h = ctx.h;
  const s = h.len.S;
  const hh = h.len.H;
  if (ctx.seq[3] === '2H') {
    if (s >= 3 && s > hh && ctx.ok('2S')) return ['2S', `Preference to ${SYM.S}.`];
    return ['Pass', 'Happy in hearts.'];
  }
  if (hh >= 3 && hh >= s && ctx.ok('4H')) return ['4H', TO_PLAY];
  if (s >= 3 && ctx.ok('4S')) return ['4S', TO_PLAY];
  if (hh >= 3 && ctx.ok('4H')) return ['4H', TO_PLAY];
  return ['3NT', TO_PLAY];
}

function respondMinor(ctx: Ctx, x: Suit): Decision {
  const h = ctx.h;
  const hcp = h.hcp;
  const sup = h.len[x];
  const passed = ctx.passedHand(ctx.me);
  if (hcp < RESPONSE_MIN) {
    if (hcp >= SHORT_RESPONSE_MIN && sup <= 1) {
      const heartsFirst = h.len.H > h.len.S || (h.len.H === h.len.S && !(SPADES_FIRST_55 && h.len.S >= 5));
      const order: Suit[] = heartsFirst ? ['H', 'S', 'D'] : ['S', 'H', 'D'];
      for (const m of order) {
        if (h.len[m] >= 4 && idx(m) > idx(x) && ctx.ok(`1${m}`)) return [`1${m}`, oneLevelResponseAlert(m, x)];
      }
    }
    return ['Pass', `Fewer than ${RESPONSE_MIN} HCP.`];
  }
  const js = jumpShift(ctx, x);
  if (js) return js;
  const majors = MAJORS.filter((s) => h.len[s] >= 4);
  if (x === 'D' && !passed && hcp >= TWO_OVER_ONE && h.len.C >= 5
    && MAJORS.every((m) => h.len.C > h.len[m])) {
    return ['2C', `4+ ${SYM.C}, 12+ HCP. Game forcing.`];
  }
  if (majors.length) {
    const m = majors.length === 2 && (h.len.S > h.len.H || (SPADES_FIRST_55 && h.len.S === h.len.H && h.len.H >= 5))
      ? 'S' : majors[0];
    return [`1${m}`, oneLevelResponseAlert(m, x)];
  }
  if (x === 'C' && h.len.D >= 4) return ['1D', oneLevelResponseAlert('D', x)];
  if (x === 'D' && !passed && hcp >= TWO_OVER_ONE && h.len.C >= 4) {
    return ['2C', `4+ ${SYM.C}, 12+ HCP. Game forcing.`];
  }
  const need = x === 'C' ? 5 : 4;
  if (sup >= need && hcp >= INVERTED_MIN) {
    return [`2${x}`, `${need}+ ${SYM[x]}, ${INVERTED_MIN}+ HCP. Inverted, forcing.`];
  }
  if (sup >= 5 && hcp <= 9) return [`3${x}`, `5+ ${SYM[x]}, ${RESPONSE_MIN}-9 HCP. Weak raise.`];
  if (hcp <= 10) return ['1NT', `${RESPONSE_MIN}-10 HCP, no 4-card major.`];
  if (hcp <= 12) return ['2NT', '11-12 HCP, invitational.'];
  return ['3NT', '13+ HCP, no 4-card major.'];
}

function openerRebid(ctx: Ctx, x: Suit, r: string): Decision {
  const h = ctx.h;
  const hcp = h.judge;
  const passedResp = ctx.passedHand(ctx.pd);
  const rl = levelOf(r);
  const rs = strainOf(r);

  if (isMajor(x) && r === '2NT' && !passedResp) return jacobyRebid(ctx, x);
  if (isMajor(x) && isSplinter(x, r)) {
    if (hcp >= 16 && h.top(rs as Suit, ['K', 'Q', 'J']) === 0) {
      return ['4NT', `Keycard Blackwood for ${SYM[x]}. Artificial.`];
    }
    return [`4${x}`, TO_PLAY];
  }
  if (isMajor(x) && r === '2C' && passedResp) {
    if (hcp <= 11) return [`2${x}`, `Sub-minimum opening, ${SYM[x]}.`];
    if (hcp <= 14) return ['2D', 'Full opening values. Artificial.'];
    return [`4${x}`, TO_PLAY];
  }
  if (r === `2${x}` && isMajor(x)) return gameTry(ctx, x);
  if (r === `3${x}` && isMajor(x)) {
    return hcp + fitBonus(h, x, 4) >= 14 ? [`4${x}`, TO_PLAY] : ['Pass', 'Declining the invitation.'];
  }
  if (r === `4${x}` || r === '3NT') return ['Pass', 'Partner placed the contract.'];
  if (isMinor(x) && r === `2${x}`) return invertedRebid(ctx, x);
  if (isMinor(x) && r === `3${x}`) {
    return hcp >= 18 ? ['3NT', TO_PLAY] : ['Pass', "Partner's raise is weak."];
  }
  if (isMinor(x) && r === '2NT') {
    if (hcp >= 14) return ['3NT', TO_PLAY];
    if (h.len[x] >= 6) return [`3${x}`, `6+ ${SYM[x]}, minimum.`];
    return ['Pass', 'Minimum.'];
  }
  if (rl === 2 && isSuit(rs) && rs !== x
    && (isTwoOverOne(x, rs) || (x === 'D' && rs === 'C')) && !passedResp) {
    return gfRebid(ctx, x, rs);
  }
  if (rl === 2 && isSuit(rs) && rs !== x && idx(rs) > idx(x)) return gfRebid(ctx, x, rs);
  if (r === '1NT') return rebidOver1nt(ctx, x, passedResp);
  if (rl === 1) return rebidOverNewSuit(ctx, x, rs as Suit);
  return continuation(ctx);
}

export function isTwoOverOne(x: string, y: string | null): boolean {
  return isSuit(y) && idx(y) < idx(x);
}

/** The jump in `s` that splinters for `x`: 3♠ over hearts, else the four level. */
function splinterCall(x: string, s: string): string {
  return x === 'H' && s === 'S' ? `3${s}` : `4${s}`;
}

function isSplinter(x: string, r: string): boolean {
  if (x === 'H') return ['3S', '4C', '4D'].includes(r);
  if (x === 'S') return ['4C', '4D', '4H'].includes(r);
  return false;
}

/** Opener's short-suit game try after 1x-2x. */
function shortTry(x: string): string {
  return x === 'H' ? '2S' : '2NT';
}

/** Responder's ask: where is the shortness? */
function shortAsk(x: string): string {
  return x === 'H' ? '2NT' : '3C';
}

/** Opener's answer naming short suit `s`; three of the major is the suit
 *  that has no call of its own below it. */
function shortReply(x: string, s: string): string {
  if (s === 'S' || (x === 'S' && s === 'C')) return `3${x}`;
  return `3${s}`;
}

export const SHORT_ASK_ALERT = 'Asks where the short suit is. Artificial.';

/** The alert for a call the robots answer but do not make themselves
 *  (`understood_alert` in gib.py): the ask after opener's short-suit try. */
export function understoodAlert(auction: AuctionState, call: string): string | null {
  const me = auction.currentPlayer();
  const pd = PARTNERS[me];
  if (auction.calls.some(([w, c]) => w !== me && w !== pd && c !== 'Pass')) return null;
  const seq = auction.calls.filter(([, c]) => c !== 'Pass').map(([, c]) => c);
  const first = auction.calls.find(([, c]) => c !== 'Pass');
  if (seq.length !== 3 || !first || first[0] !== pd) return null;
  const x = strainOf(seq[0]);
  if (isMajor(x) && levelOf(seq[0]) === 1 && seq[1] === `2${x}`
    && seq[2] === shortTry(x as string) && call === shortAsk(x as string)) {
    return SHORT_ASK_ALERT;
  }
  return null;
}

function shortAlert(s: Suit): string {
  return `Short ${SYM[s]}: a singleton or void. Artificial.`;
}

function jacobyRebid(ctx: Ctx, x: Suit): Decision {
  const h = ctx.h;
  const short = h.short(x);
  if (short.length && ctx.ok(`3${short[0]}`)) {
    const s = short[0];
    return [`3${s}`, `Shortness in ${SYM[s]}.`];
  }
  for (const s of SUITS) {
    if (s !== x && h.len[s] >= 5 && h.goodSuit(s) && ctx.ok(`4${s}`)) {
      return [`4${s}`, `5+ ${SYM[s]}, good second suit.`];
    }
  }
  if (h.hcp >= 18) return [`3${x}`, '18+ HCP, no shortness.'];
  if (h.hcp >= 15) return ['3NT', '15-17 HCP, no shortness.'];
  return [`4${x}`, 'Minimum, no shortness.'];
}

function gameTry(ctx: Ctx, x: Suit): Decision {
  const h = ctx.h;
  const hcp = h.hcp;
  const short = h.short(x);
  const fit = hcp + fitBonus(h, x, 3);
  if (hcp <= 14 && fit < 18) return ['Pass', 'Minimum.'];
  if (SELF_SPLINTER && hcp >= SELF_SPLINTER_MIN && short.length) {
    const s = short[0];
    const call = splinterCall(x, s);
    if (ctx.ok(call)) return [call, `Splinter: short ${SYM[s]}, ${SELF_SPLINTER_MIN}+ HCP. Game forcing.`];
  }
  if (hcp >= 18 || fit >= 18 || (hcp >= 17 && !short.length)) return [`4${x}`, TO_PLAY];
  if (short.length) {
    return [shortTry(x), 'Short-suit game try. Artificial.'];
  }
  for (const s of SUITS) {
    const call = `3${s}`;
    if (s !== x && h.len[s] >= 3 && h.top(s, ['A', 'K']) <= 1
      && ctx.ok(call) && rankOf(call) < rankOf(`3${x}`)) {
      return [call, `3+ ${SYM[s]}, 15-16 HCP. Help-suit game try.`];
    }
  }
  return [`3${x}`, '15-16 HCP, invitational.'];
}

function invertedRebid(ctx: Ctx, x: Suit): Decision {
  const h = ctx.h;
  if (h.balanced && h.hcp <= 14) return ['2NT', '11-14 HCP, balanced.'];
  if (h.balanced && h.hcp >= 18) return ['3NT', TO_PLAY];
  if (h.hcp <= 14) return [`3${x}`, 'Minimum, unbalanced.'];
  for (const s of SUITS) {
    if (s !== x && h.len[s] >= 4 && ctx.ok(`2${s}`)) return [`2${s}`, `4+ ${SYM[s]}, 15+ HCP.`];
  }
  return ['3NT', TO_PLAY];
}

function gfRebid(ctx: Ctx, x: Suit, y: Suit): Decision {
  const h = ctx.h;
  if (isMajor(y) && h.len[y] >= 3) {
    const call = ctx.cheapest(y, 3);
    if (call) return [call, `3+ ${SYM[y]} support, game forcing.`];
  }
  if (isMinor(y) && h.len[y] >= 4) {
    const call = ctx.cheapest(y, 3);
    if (call && levelOf(call) <= 4) return [call, `4+ ${SYM[y]} support, game forcing.`];
  }
  if (h.len[x] >= 6) {
    const call = ctx.cheapest(x, 2);
    if (call) return [call, `5+ ${SYM[x]}. Game forcing.`];
  }
  for (const s of sortedBy(SUITS, (t) => [idx(t)], true)) {
    if (s !== x && s !== y && h.len[s] >= 4) {
      const call = ctx.cheapest(s, 2);
      if (call && levelOf(call) === 2) return [call, `4+ ${SYM[s]}. Game forcing.`];
    }
  }
  if (h.balanced && ctx.ok('2NT')) return ['2NT', 'Balanced or no other bid. Game forcing.'];
  const call = ctx.cheapest(x, 2);
  if (call && levelOf(call) === 2) return [call, `5+ ${SYM[x]}. Game forcing.`];
  for (const s of SUITS) {
    if (s !== x && s !== y && h.len[s] >= 4) {
      const c = ctx.cheapest(s, 3);
      if (c && levelOf(c) === 3 && rankOf(c) < rankOf('3NT')) return [c, `4+ ${SYM[s]}. Game forcing.`];
    }
  }
  if (ctx.ok('2NT')) return ['2NT', 'Balanced or no other bid. Game forcing.'];
  return continuation(ctx);
}

function rebidOver1nt(ctx: Ctx, x: Suit, passedResp: boolean): Decision {
  const h = ctx.h;
  const hcp = h.hcp;
  if (h.balanced && hcp <= 14 && (passedResp || isMinor(x))) return ['Pass', 'Minimum, balanced.'];
  if (h.balanced && hcp >= 18 && hcp <= 19) {
    return isMinor(x) ? ['3NT', TO_PLAY] : ['2NT', '18-19 HCP, balanced.'];
  }
  if (h.len[x] >= 6 && hcp >= 16) {
    if (hcp <= 18 && ctx.ok(`3${x}`)) return [`3${x}`, `6+ ${SYM[x]}, 16-18 HCP.`];
    if (isMajor(x) && ctx.ok(`4${x}`)) return [`4${x}`, TO_PLAY];
    return ['3NT', TO_PLAY];
  }
  if (h.len[x] >= 6 && hcp <= 15) return [`2${x}`, rebid1ntAlert(x)];
  for (const z of sortedBy(SUITS, (s) => [h.len[s], idx(s)], true)) {
    if (z === x || h.len[z] < 4) continue;
    if (idx(z) < idx(x)) {
      if (hcp >= 19 && ctx.ok(`3${z}`)) return [`3${z}`, `4+ ${SYM[z]}, 19+ HCP. Game forcing.`];
      if (ctx.ok(`2${z}`) && hcp <= 18) return [`2${z}`, newSuitOver1nt(z)];
    } else if (hcp >= 16 && ctx.ok(`2${z}`)) {
      return [`2${z}`, `4+ ${SYM[z]}, 16+ HCP. Reverse.`];
    }
  }
  if ((h.len[x] >= 5 || (isMinor(x) && h.len[x] >= 4)) && hcp <= 15) {
    if (x === 'C' && CLUB_REBID_LEN && !clubRebidFive(h)) return ['Pass', 'Minimum, no six-card suit.'];
    return [`2${x}`, rebid1ntAlert(x)];
  }
  const minors = MINORS.filter((m) => m !== x && h.len[m] >= 3);
  if (minors.length) {
    const m = maxBy(minors, (s) => [h.len[s], -idx(s)]);
    if (ctx.ok(`2${m}`)) return [`2${m}`, newSuitOver1nt(m)];
  }
  if (ctx.ok('2NT') && hcp >= 16) return ['2NT', '18-19 HCP, balanced.'];
  return ['Pass', 'Minimum, balanced.'];
}

/** Opener's 2♣ rebid after 1♣-1y or 1♣-1NT shows six clubs, five only with
 * a singleton or void (the user's call, 2026-11-04, board 53). A 15-18 HCP
 * hand with five clubs and no other bid still rebids 2♣; any other five-club
 * hand rebids 1NT (11-14) or passes 1NT. */
export const CLUB_REBID_LEN: number | null = 6;

function clubRebidFive(h: Hand): boolean {
  return h.len.C === 5 && Math.min(...SUITS.map((s) => h.len[s])) <= 1;
}

function clubRebidAlert(lo: number, hi: number): string {
  return `5+ ${SYM.C}, usually 6. ${lo}-${hi} HCP.`;
}

function rebid1ntAlert(x: Suit): string {
  if (x === 'C' && CLUB_REBID_LEN) return clubRebidAlert(11, 15);
  return `${isMajor(x) ? 5 : 4}+ ${SYM[x]}, 11-15 HCP.`;
}

function newSuitOver1nt(z: Suit): string {
  return isMinor(z) ? `3+ ${SYM[z]}, 11-18 HCP.` : `4+ ${SYM[z]}, 11-18 HCP.`;
}

function rebidOverNewSuit(ctx: Ctx, x: Suit, y: Suit): Decision {
  const h = ctx.h;
  const hcp = h.hcp;
  if (isMajor(y) && h.len[y] >= 4) {
    if (hcp <= 14) return [`2${y}`, `4+ ${SYM[y]}, 11-14 HCP.`];
    if (hcp <= 17) return [`3${y}`, `4+ ${SYM[y]}, 15-17 HCP.`];
    return [`4${y}`, `4+ ${SYM[y]}, 18+ HCP.`];
  }
  for (const z of ['H', 'S'] as Suit[]) {
    if (idx(z) > idx(y) && z !== x && h.len[z] >= 4 && hcp <= 18 && ctx.ok(`1${z}`)) {
      return [`1${z}`, `4+ ${SYM[z]}, 11-18 HCP.`];
    }
  }
  if (h.balanced && hcp <= 14) {
    return ['1NT', x === 'C' && CLUB_REBID_LEN ? '11-14 HCP.' : '11-14 HCP, balanced.'];
  }
  if (h.balanced && hcp >= 18 && hcp <= 19) return ['2NT', '18-19 HCP, balanced.'];
  if (y === 'D' && x === 'C' && h.len.D >= 4 && hcp <= 14) return ['2D', `4+ ${SYM.D}, 11-14 HCP.`];
  if (h.len[x] >= 6) {
    if (hcp >= 17 && ctx.ok(`3${x}`)) return [`3${x}`, `6+ ${SYM[x]}, 17-21 HCP.`];
    if (x === 'C' && CLUB_REBID_LEN) return ['2C', clubRebidAlert(11, 18)];
    return [`2${x}`, `5+ ${SYM[x]}, 11-18 HCP.`];
  }
  for (const z of sortedBy(SUITS, (s) => [h.len[s], idx(s)], true)) {
    if (z === x || z === y || h.len[z] < 4) continue;
    if (idx(z) < idx(x)) {
      if (hcp >= 19 && ctx.ok(`3${z}`)) return [`3${z}`, `4+ ${SYM[z]}, 19+ HCP. Game forcing.`];
      if (ctx.ok(`2${z}`) && hcp <= 18) return [`2${z}`, `4+ ${SYM[z]}, 11-18 HCP.`];
    } else if (hcp >= 16 && ctx.ok(`2${z}`)) {
      return [`2${z}`, `4+ ${SYM[z]}, 16+ HCP. Reverse.`];
    }
  }
  if (hcp <= 18) {
    if (x === 'C' && CLUB_REBID_LEN) {
      if (hcp <= 14 && !clubRebidFive(h)) return ['1NT', '11-14 HCP.'];
      return ['2C', clubRebidAlert(11, 18)];
    }
    return [`2${x}`, `5+ ${SYM[x]}, 11-18 HCP.`];
  }
  return ['3NT', TO_PLAY];
}

// ── Responder's second call, opener's third ───────────────────────────────────

/** Responder after opener's single raise of a one-level major (1x-1M-2M):
 *  added to the hand for the direct game test only, cancelling the 4-4 fit's
 *  -6 (the user's deal of 2026-11-13; gib.py has the measurement). */
export const RAISE_TRY_GAME = 6;
/** ...and the same test when they have come in (the user's board,
 *  2026-11-21: 1♣ (1♥) 1♠ (P) 2♠ (3♥) 3♠ on ♠KJ8762 ♥K94 ♦A63 ♣3; gib.py
 *  has the measurement). Partner's raise is read as
 *  CONTESTED_RAISE_GAME_PARTNER trumps; responder needs CONTESTED_RAISE_GAME_LEN. */
export const CONTESTED_RAISE_GAME = true;
export const CONTESTED_RAISE_GAME_PARTNER = 4;
export const CONTESTED_RAISE_GAME_LEN = 6;

/** Game for responder after 1x .. 1M .. 2M with the opponents in the
 *  auction, on `responderRebid`'s test for the unopposed 1x-1M-2M. */
function contestedRaiseGame(ctx: Ctx): Decision | null {
  if (!CONTESTED_RAISE_GAME || !ctx.weOpened || ctx.ours.length !== 3) return null;
  const [[w0, x], [w1, r], [w2, o]] = ctx.ours;
  const y = strainOf(r);
  if (w0 !== ctx.pd || w1 !== ctx.me || w2 !== ctx.pd || levelOf(x) !== 1
      || !isSuit(strainOf(x)) || levelOf(r) !== 1 || !(y === 'H' || y === 'S')
      || o !== `2${y}` || ctx.auction.doubled !== 'None'
      || ctx.h.len[y] < CONTESTED_RAISE_GAME_LEN) return null;
  const game = `4${y}`;
  if (!ctx.ok(game)) return null;
  const [lo] = openerRange(ctx.seq);
  if (ctx.h.judge + fitBonus(ctx.h, y, CONTESTED_RAISE_GAME_PARTNER) + lo + RAISE_TRY_GAME < GAME_MAJOR) return null;
  const hb = ctx.auction.highestBid!;
  return [game, hb[2] !== ctx.me && hb[2] !== ctx.pd ? LOTT_ALERT : TO_PLAY];
}

function openerRange(seq: string[]): [number, number] {
  const x = strainOf(seq[0]) as Suit;
  const r = seq[1];
  const o = seq[2];
  const ol = levelOf(o);
  const os = strainOf(o);
  const y = strainOf(r);
  if (o === '1NT') return [11, 14];
  if (o === '2NT') return [18, 19];
  if (os === y && isSuit(y) && r !== '1NT') {
    return ({ 2: [11, 14], 3: [15, 17] } as Record<number, [number, number]>)[ol] ?? [18, 21];
  }
  if (os === x) {
    if (ol === 2) return r !== '1NT' ? [11, 16] : [11, 15];
    return r !== '1NT' ? [17, 21] : [16, 18];
  }
  if (isSuit(os) && ol === 2 && idx(os) > idx(x)) return [16, 21];
  if (isSuit(os) && ol === 3) return [19, 21];
  return [11, 18];
}

function responderRebid(ctx: Ctx, x: Suit): Decision | null {
  const seq = ctx.seq;
  const h = ctx.h;
  const hcp = h.judge;
  const r = seq[1];
  const o = seq[2];
  const y = strainOf(r);
  const os = strainOf(o);
  const ol = levelOf(o);

  if (r === '2NT' && isMajor(x)) {
    const shown = ({ [`4${x}`]: 11, '3NT': 15, [`3${x}`]: 18 } as Record<string, number>)[o] ?? 11;
    if (hcp + shown >= SLAM && ctx.ok('4NT')) return ['4NT', `Keycard Blackwood for ${SYM[x]}. Artificial.`];
    if (ctx.ok(`4${x}`)) return [`4${x}`, TO_PLAY];
    return ['Pass', 'Partner placed the contract.'];
  }
  if (isMajor(x) && isSplinter(x, r)) return ['Pass', 'Partner placed the contract.'];
  if (isMajor(x) && r === '2C' && ctx.passedHand(ctx.me)) {
    if (o === '2D') return hcp >= 11 ? [`3${x}`, 'Invitational.'] : [`2${x}`, 'Sign-off.'];
    return ['Pass', 'Partner placed the contract.'];
  }
  if (r === `2${x}` && isMajor(x)) {
    const fit = hcp + fitBonus(h, x, 5);
    if (isSplinter(x, o)) return [`4${x}`, TO_PLAY];   // opener's splinter: game forcing
    if (o === '3NT') {                                // a choice of games (roadmap 3.7)
      if (h.len[x] >= 4 || h.short(x).length) return [`4${x}`, 'Choice of games: a fourth trump or a short suit.'];
      return ['Pass', 'Choice of games: three trumps, no short suit.'];
    }
    if ((o === '2S' || o === '2NT') && o !== `2${x}`) {
      if (fit >= 9 || (TRY_FOUR_ACCEPT && h.len[x] >= 4)) return [`4${x}`, TO_PLAY];
      return [`3${x}`, 'Declining the game try.'];
    }
    if (ol === 3 && isSuit(os) && os !== x) {
      const accept = fit >= 9
        || (fit >= 8 && (h.len[os as Suit] <= 1 || h.top(os as Suit, ['A', 'K', 'Q']) >= 1))
        || (TRY_FOUR_ACCEPT_ALL && h.len[x] >= 4);
      return accept ? [`4${x}`, TO_PLAY] : [`3${x}`, 'Declining the game try.'];
    }
    if (o === `3${x}`) return fit >= 9 ? [`4${x}`, TO_PLAY] : ['Pass', 'Declining the invitation.'];
    return ['Pass', 'Partner placed the contract.'];
  }
  if (isMinor(x) && r === `2${x}`) {
    if (o === '2NT') return hcp >= 13 ? ['3NT', TO_PLAY] : ['Pass', 'No game.'];
    if (o === `3${x}`) return hcp >= 13 ? ['3NT', TO_PLAY] : ['Pass', 'No game.'];
    return null;
  }
  if (levelOf(r) === 2 && isSuit(y) && y !== x) return null;

  const [lo, hi] = openerRange(seq);
  if (r === '1NT') return after1ntResponse(ctx, x, o, lo, hi);
  if (isMinor(x) && r === '1S' && os !== 'S' && os !== 'H') {
    const decision = fiveFiveRebid(ctx, x, o, lo);
    if (decision) return decision;
  }

  if (os === y && isSuit(y)) {
    if (isMajor(y)) {
      if (hcp + lo >= SLAM && ctx.ok('4NT')) return ['4NT', `Keycard Blackwood for ${SYM[y]}. Artificial.`];
      if (ol >= 4) return ['Pass', 'Partner placed the contract.'];
      const fit = hcp + fitBonus(h, y, 4);
      if (fit + lo + RAISE_TRY_GAME >= GAME_MAJOR) return [`4${y}`, TO_PLAY];
      if (fit + hi >= GAME_MAJOR && ol === 2) return [`3${y}`, 'Invitational.'];
      return ['Pass', 'No game.'];
    }
    if (hcp + lo >= GAME) return placed(ctx, ['3NT', TO_PLAY]);
    return ['Pass', 'No game.'];
  }
  if (o === '1NT') {
    if (isMajor(y) && h.len[y as Suit] >= 5 && hcp >= 11) {
      const nmf = x === 'C' ? '2D' : '2C';
      if (ctx.ok(nmf)) return [nmf, 'New minor forcing. Artificial.'];
    }
    if (hcp + lo >= GAME) {
      if (isMajor(y) && h.len[y as Suit] >= 6) {
        if (hcp + lo >= GAME_MAJOR) return [`4${y}`, TO_PLAY];
        if (ctx.ok(`3${y}`)) return [`3${y}`, `6+ ${SYM[y]}, invitational.`];
      }
      if (hcp + lo >= SLAM) return ['6NT', TO_PLAY];
      if (hcp + hi >= SLAM && ctx.ok('4NT')) return ['4NT', 'Quantitative: invites 6NT.'];
      return ['3NT', TO_PLAY];
    }
    if (hcp + hi >= GAME) {
      if (isSuit(y) && h.len[y] >= 6 && ctx.ok(`3${y}`)) return [`3${y}`, `6+ ${SYM[y]}, invitational.`];
      return ['2NT', 'Invitational.'];
    }
    if (isSuit(y) && h.len[y] >= 6 && ctx.ok(`2${y}`)) return [`2${y}`, `6+ ${SYM[y]}, to play.`];
    return ['Pass', 'No game.'];
  }
  if (o === '2NT') {
    if (hcp + lo >= SLAM) return ['6NT', TO_PLAY];
    if (isMajor(y) && h.len[y as Suit] >= 6) return [`4${y}`, TO_PLAY];
    if (isMajor(y) && levelOf(r) === 1 && ctx.ok('3C')
      && !(isMajor(x) && h.len[x] >= 3)
      && (h.len[y as Suit] === 5 || (y === 'H' && h.len.S >= 4 && x !== 'S'))) {
      return ['3C', 'Checkback: asks for 3-card support or the other major. Artificial.'];
    }
    if (isMajor(x) && h.len[x] >= 3) return [`4${x}`, TO_PLAY];
    return ['3NT', TO_PLAY];
  }
  if (os === x) {
    const fit = h.len[x] >= (ol === 3 ? 2 : 3);
    if (ol === 3) {
      if (isMajor(x) && fit) return [`4${x}`, TO_PLAY];
      return ['3NT', TO_PLAY];
    }
    if (fit) {
      const rebid = ol === 2 ? minorRebidFit(ctx, x, lo, hi) : null;
      if (rebid) return rebid;
      const g = isMajor(x) ? GAME_MAJOR : GAME;
      if (hcp + lo >= g) return isMajor(x) ? [`4${x}`, TO_PLAY] : ['3NT', TO_PLAY];
      if (hcp + hi >= g) return [`3${x}`, 'Invitational.'];
      return ['Pass', 'No game.'];
    }
    if (isSuit(y) && h.len[y] >= 6) {
      if (hcp + lo >= GAME_MAJOR && isMajor(y)) return [`4${y}`, TO_PLAY];
      if (hcp + hi >= GAME_MAJOR && ctx.ok(`3${y}`)) return [`3${y}`, `6+ ${SYM[y]}, invitational.`];
      if (ctx.ok(`2${y}`)) return [`2${y}`, `6+ ${SYM[y]}, to play.`];
    }
    if (hcp + lo >= GAME) return ['3NT', TO_PLAY];
    if (hcp + hi >= GAME && ctx.ok('2NT')) return ['2NT', 'Invitational.'];
    return ['Pass', 'No game.'];
  }
  if (isSuit(os)) {
    const z = os;
    const reverse = ol === 2 && idx(z) > idx(x);
    const forcing = reverse || ol === 3;
    if (forcing) return afterForcingRebid(ctx, x, y, z);
    if (hcp + lo >= GAME) {
      for (const [m, n] of [[z, 4], [x, 3], [y, 6]] as [string, number][]) {
        if (isMajor(m) && h.len[m as Suit] >= n) {
          if (hcp + lo >= GAME_MAJOR) return placed(ctx, [`4${m}`, TO_PLAY]);
          if (ctx.ok(`3${m}`)) return [`3${m}`, 'Invitational.'];
          break;
        }
      }
      const fourth = SUITS.filter((s) => s !== x && s !== y && s !== z);
      if (fourth.length) {
        const call = ctx.cheapest(fourth[0]);
        if (call && levelOf(call) <= 3 && rankOf(call) < rankOf('3NT')) {
          return [call, 'Fourth suit forcing. Artificial.'];
        }
      }
      return placed(ctx, ['3NT', TO_PLAY]);
    }
    if (hcp + hi >= GAME) {
      if (isMajor(z) && h.len[z] >= 4 && ctx.ok(`3${z}`)) return [`3${z}`, 'Invitational.'];
      if (MINOR_RAISE_FOUR && isMinor(x) && levelOf(seq[0]) === 1) {
        if (h.len[x] >= 4 && ctx.ok(`3${x}`)) return [`3${x}`, `4+ ${SYM[x]}, invitational.`];
      } else if (h.len[x] >= 3 && ctx.ok(`3${x}`)) return [`3${x}`, 'Invitational.'];
      if (preferOver2nt(ctx, x, y, z)) return [`2${x}`, `Preference to ${SYM[x]}.`];
      if (ctx.ok('2NT')) return ['2NT', 'Invitational.'];
    }
    if (isMajor(z) && h.len[z] >= 4 && ctx.ok(`2${z}`)) return [`2${z}`, `4+ ${SYM[z]}, minimum.`];
    if (isSuit(y) && h.len[y] >= 6 && ctx.ok(`2${y}`)) return [`2${y}`, `6+ ${SYM[y]}, to play.`];
    if (h.len[z] >= 4 && ol === 2) return ['Pass', "Happy in opener's second suit."];
    if (h.len[x] >= 2 && ctx.ok(`2${x}`) && prefersFirst(h, x, z, isMajor(x)) && !thinMinorPreference(ctx, x, ol)) {
      return [`2${x}`, `Preference to ${SYM[x]}.`];
    }
    if (ol === 1 && ctx.ok('1NT')) return ['1NT', 'Minimum.'];
    return ['Pass', 'No game.'];
  }
  return null;
}

/** 1M-1NT-2m-3m: responder raises opener's minor, natural and invitational,
 *  10-11 HCP (the user's call, 2026-11-01). Opener's 2♦ shows 3+ and is
 *  usually four, so four diamonds raise; a 2♣ rebid is often three, so clubs
 *  need five. */
/** 1m-1y-1z: responder's 2m preference needs four cards, or three with a side
 *  singleton or void; a flatter minimum bids 1NT (the user's call, 2026-11-17). */
export const MINOR_PREF_FOUR = true;

// 1M-1y-2m: an invitational responder with a doubleton in opener's major
// and no fit for the minor gives simple preference to 2M, not 2NT (the
// user's call, 2026-11-22, on a board: 1♥ 1♠ 2♦ 2NT, down one, on
// ♠K9652 ♥Q4 ♦KT5 ♣K42 opposite ♠AT4 ♥AKJ97 ♦AJ96 ♣7). Off, 2NT.
export const PREFER_OVER_2NT = true;
/** Opener's judgement points to try again over the preference; null: opener
 *  passes it, as before (measured better, 2026-11-22). */
export const PREFER_CONTINUE: number | null = null;

/** Opener's major x, responder's suit y, opener's minor z at the two level:
 *  exactly two of x, no 6-card y, and x is the bigger fit than z. */
function preferOver2nt(ctx: Ctx, x: Suit, y: string | null, z: Suit): boolean {
  const h = ctx.h;
  return PREFER_OVER_2NT && isMajor(x) && h.len[x] === 2 && ctx.ok(`2${x}`)
    && !(isSuit(y) && h.len[y as Suit] >= 6) && prefersFirst(h, x, z, true);
}

/** 1M-1y-2m-2M-2NT/3M: opener's maximum try over the preference. Accept
 *  with an invitational preference, the hands that bid 2NT before. */
function afterPreferenceTry(ctx: Ctx, x: Suit): Decision | null {
  const seq = ctx.seq;
  const o = seq[2];
  const last = seq[4];
  if (!(PREFER_OVER_2NT && isMajor(x) && seq[3] === `2${x}` && levelOf(seq[1]) === 1 && isSuit(strainOf(seq[1]))
    && levelOf(o) === 2 && isMinor(strainOf(o)) && (last === '2NT' || last === `3${x}`))) return null;
  const accept = ctx.h.judge + openerRange(seq.slice(0, 3))[1] >= GAME;
  if (last === `3${x}`) return accept ? [`4${x}`, TO_PLAY] : ['Pass', 'Declining the invitation.'];
  return accept ? ['3NT', TO_PLAY] : ['Pass', 'Declining the invitation.'];
}

// Partner's first suit promised five, the second four: the first is the
// bigger fit whenever my length in it is at most one short of the second
// (the user's call, 2026-11-21, on a training board: P 1♥ P 1♠ P 2♦ P P P
// on ♠QJ976 ♥K8 ♦AJT ♣542 opposite ♠2 ♥AQJT6 ♦K654 ♣KT9, "5-2 plays
// better than 4-3"; 2♦ took three tricks, 2♥ five). Off, the first suit
// needed as many cards as the second.
export const FIVE_TWO_PREFERENCE = true;

/** Back to partner's first suit a over the second suit b: as long or
 *  longer in a, or, when a promised five (`five`) and b four, a doubleton
 *  or more in a and one card fewer than in b: the fit in a is as big. */
function prefersFirst(h: Hand, a: Suit, b: Suit, five: boolean): boolean {
  if (h.len[a] >= h.len[b]) return true;
  return FIVE_TWO_PREFERENCE && five && h.len[a] >= 2 && h.len[a] + 1 >= h.len[b];
}

function thinMinorPreference(ctx: Ctx, x: Suit, ol: number): boolean {
  const h = ctx.h;
  if (!MINOR_PREF_FOUR || (x !== 'C' && x !== 'D') || ol !== 1 || !ctx.ok('1NT')) return false;
  return h.len[x] < 3 || (h.len[x] === 3 && h.short(x).length === 0);
}

export const MINOR_RAISE = true;
export const MINOR_RAISE_LEN: Partial<Record<Suit, number>> = { D: 4, C: 5 };

function after1ntResponse(ctx: Ctx, x: Suit, o: string, lo: number, hi: number): Decision {
  void lo; void hi;
  const h = ctx.h;
  const hcp = h.judge;
  const os = strainOf(o);
  const ol = levelOf(o);
  if (o === 'Pass') return ['Pass', 'Partner passed.'];
  if (o === '2NT') {
    if (isMajor(x) && h.len[x] >= 3) return [`4${x}`, TO_PLAY];
    return hcp >= 7 ? ['3NT', TO_PLAY] : ['Pass', 'No game.'];
  }
  if (os === x && ol === 3) {
    if (isMajor(x)) return hcp >= 8 || h.len[x] >= 3 ? [`4${x}`, TO_PLAY] : ['Pass', 'No game.'];
    return hcp >= 8 ? ['3NT', TO_PLAY] : ['Pass', 'No game.'];
  }
  if (ol >= 3 || o === `4${x}` || o === '3NT') {
    if (ol === 3 && os !== x && isSuit(os)) return continuation(ctx);
    return ['Pass', 'Partner placed the contract.'];
  }
  if (isSuit(os) && idx(os) > idx(x)) {
    if (hcp >= 9) {
      if (isMajor(x) && h.len[x] >= 2) return [`4${x}`, TO_PLAY];
      return ['3NT', TO_PLAY];
    }
    if (isMajor(x) && h.len[x] >= 2 && ctx.ok(`3${x}`)) return [`3${x}`, `Preference to ${SYM[x]}.`];
    return ['2NT', 'Weak, no fit.'];
  }
  if (isMajor(x) && h.len[x] >= 3 && h.hcp >= 10 && h.hcp <= 11 && ctx.ok(`3${x}`)) {
    return [`3${x}`, `3+ ${SYM[x]} support, 10-11 HCP. Limit raise.`];
  }
  if (os === x) return ['Pass', 'No game.'];
  if (isMajor(x) && h.len[x] >= 2 && prefersFirst(h, x, os as Suit, true) && ctx.ok(`2${x}`)) {
    return [`2${x}`, `Preference to ${SYM[x]}.`];
  }
  const need = isSuit(os) ? MINOR_RAISE_LEN[os] : undefined;
  if (MINOR_RAISE && need && isMajor(x) && h.len[os as Suit] >= need
    && h.hcp >= 10 && h.hcp <= 11 && ctx.ok(`3${os}`)) {
    return [`3${os}`, `${need}+ ${SYM[os as Suit]}, 10-11 HCP. Invitational.`];
  }
  if (HEART_FIT_RAISE && x === 'S' && os === 'H' && h.len.H >= 4) return heartFitRaise(ctx, lo);
  if (h.hcp >= 10 && h.hcp <= 11 && ctx.ok('2NT')) return ['2NT', '10-11 HCP, invitational.'];
  for (const s of SUITS) {
    if (s !== x && s !== os && h.len[s] >= 6 && ctx.ok(`2${s}`)) return [`2${s}`, `6+ ${SYM[s]}, to play.`];
  }
  return ['Pass', "Happy in opener's suit."];
}

/** gib.py HEART_FIT_RAISE: 1♠-1NT-2♥ with 4+ hearts raises or passes, never 2NT. */
export const HEART_FIT_RAISE = true;
export const HEART_FIT_INVITE: number | null = 10;

function heartFitRaise(ctx: Ctx, lo: number): Decision {
  const h = ctx.h;
  if (h.judge + lo >= GAME_MAJOR && ctx.ok('4H')) return ['4H', TO_PLAY];
  if (HEART_FIT_INVITE !== null && h.judge >= HEART_FIT_INVITE && ctx.ok('3H')) {
    return ['3H', `4+ ${SYM.H}, invitational.`];
  }
  return ['Pass', `4+ ${SYM.H}, no game.`];
}

function afterForcingRebid(ctx: Ctx, x: Suit, y: string | null, z: Suit): Decision {
  const h = ctx.h;
  if (h.judge >= 8 || levelOf(ctx.seq[2]) === 3) {
    if (isMajor(z) && h.len[z] >= 4 && ctx.ok(`4${z}`)) return [`4${z}`, TO_PLAY];
    if (isMajor(x) && h.len[x] >= 3 && ctx.ok(`4${x}`)) return [`4${x}`, TO_PLAY];
    if (isMajor(y) && h.len[y as Suit] >= 6 && ctx.ok(`4${y}`)) return [`4${y}`, TO_PLAY];
    if (ctx.ok('3NT')) return ['3NT', TO_PLAY];
    return continuation(ctx);
  }
  if (isSuit(y) && h.len[y] >= 5) {
    const call = ctx.cheapest(y, 2);
    if (call && levelOf(call) <= 3) return [call, `5+ ${SYM[y]}, weak.`];
  }
  const call = ctx.cheapest(x, 2);
  if (call && h.len[x] >= 2 && levelOf(call) <= 3) return [call, `Preference to ${SYM[x]}.`];
  if (ctx.ok('2NT')) return ['2NT', 'Weak, no fit.'];
  return continuation(ctx);
}

/** Responder's invitational raise of opener's minor after opener's new suit
 *  (1m 1y 1z/2z 3m) promises four, and is read as four (the user's rule,
 *  2026-11-28). With three, responder bids 2NT or gives preference. */
export const MINOR_RAISE_FOUR = true;
/** Opener over that raise, with a singleton or void outside partner's suit:
 *  judgement points + MINOR_TRUMP_POINTS per trump past eight + SHORT_POINTS;
 *  five of the minor on MINOR_RAISE_GAME+, else pass. null: the old rule. */
export const MINOR_RAISE_GAME: number | null = 21;
export const MINOR_TRUMP_POINTS = 3;

function minorRaiseFour(seq: string[], i: number): boolean {
  if (!MINOR_RAISE_FOUR || i !== 3 || seq.length < 4) return false;
  const x = strainOf(seq[0]);
  const y = strainOf(seq[1]);
  const z = strainOf(seq[2]);
  return isMinor(x) && levelOf(seq[0]) === 1 && seq[3] === `3${x}`
    && levelOf(seq[1]) === 1 && isSuit(y) && isSuit(z) && z !== x && z !== y
    && (levelOf(seq[2]) === 1 || (levelOf(seq[2]) === 2 && idx(z as Suit) < idx(x as Suit)));
}

function minorRaiseGame(ctx: Ctx, x: Suit, y: string | null): Decision | null {
  if (MINOR_RAISE_GAME === null || !minorRaiseFour(ctx.seq, 3) || ctx.theirs.length) return null;
  const h = ctx.h;
  const short = SUITS.filter((s) => s !== x && s !== y && h.len[s] <= 1);
  if (!short.length) return null;
  const pts = h.judge + MINOR_TRUMP_POINTS * Math.max(0, h.len[x] + 4 - 8)
    + Math.max(...short.map((s) => SHORT_POINTS[h.len[s]] ?? 0));
  if (pts >= MINOR_RAISE_GAME && ctx.ok(`5${x}`)) return [`5${x}`, TO_PLAY];
  return ['Pass', 'Declining the invitation.'];
}

/** Minor games the robots missed (2026-11-28). See gib.py. */
export const MINOR_REBID_BAR: number | null = null;
export const MINOR_REBID_READ_FIVE = true;
export const MINOR_ACCEPT_BAR: number | null = null;
export const MINOR_SHORT_POINTS = [5, 3];
export const MINOR_REBID_JUMP = true;
export const MINOR_REBID_MIN_JP = 0;
/** Opener shows the shortness over the invitation (2026-11-28). See gib.py. */
export const MINOR_SHOW_SHORT = false;
export const MINOR_SHOW_MIN = 12;
export const MINOR_SHOW_ACCEPT = 9;

function shortPoints(h: Hand, trump: Suit): number {
  return SUITS.filter((t) => t !== trump && h.len[t] <= 1)
    .reduce((n, t) => n + MINOR_SHORT_POINTS[h.len[t]], 0);
}

function minorRebidFit(ctx: Ctx, x: Suit, lo: number, hi: number): Decision | null {
  const h = ctx.h;
  if (MINOR_REBID_BAR === null || !MINORS.includes(x) || h.len[x] < 4 || h.judge < MINOR_REBID_MIN_JP) return null;
  const mgp = h.judge + 3 * (h.len[x] + 5 - 8) + shortPoints(h, x);
  if (mgp + lo >= MINOR_REBID_BAR && MINOR_REBID_JUMP) return placed(ctx, [`5${x}`, TO_PLAY]);
  if (mgp + lo >= MINOR_REBID_BAR && ctx.ok(`3${x}`)) return [`3${x}`, 'Invitational.'];
  if (mgp + hi >= MINOR_REBID_BAR && ctx.ok(`3${x}`)) return [`3${x}`, 'Invitational.'];
  return null;
}

function minorShortShow(ctx: Ctx, x: Suit, s: Suit): Decision | null {
  const h = ctx.h;
  if (!MINOR_SHOW_SHORT || s !== x || !MINORS.includes(x) || ctx.theirs.length || h.judge < MINOR_SHOW_MIN) return null;
  if (ctx.seq.length !== 4 || !SUITS.includes(strainOf(ctx.seq[2]) as Suit) || levelOf(ctx.seq[2]) > 2
    || gameForced(ctx.seq, ctx)) return null;
  const shorts = SUITS.filter((t) => t !== x && h.len[t] <= 1).sort((a, b) => h.len[a] - h.len[b]);
  for (const t of shorts) {
    const call = `3${t}`;
    if (ctx.ok(call) && rankOf(call) < rankOf('3NT')) return [call, `Short ${SYM[t]}: a singleton or void, game try.`];
  }
  return null;
}

/** 1m ... 3m 3t: partner showed shortness in t. Game unless my values sit opposite it. */
function minorShortAnswer(ctx: Ctx): Decision | null {
  if (!MINOR_SHOW_SHORT || ctx.theirs.length || ctx.seq.length !== 5 || ctx.iAmOpener()) return null;
  const o = ctx.seq[2];
  if (levelOf(ctx.seq[0]) !== 1 || !SUITS.includes(strainOf(o) as Suit) || levelOf(o) > 2
    || gameForced(ctx.seq.slice(0, 4), ctx)) return null;
  const n = ctx.ours.length;
  if (ctx.ours[n - 1][0] !== ctx.pd || ctx.ours[n - 2][0] !== ctx.me) return null;
  const x = strainOf(ctx.seq[0]) as Suit;
  const mine = ctx.seq[3], last = ctx.seq[4];
  const t = strainOf(last) as Suit;
  if (!MINORS.includes(x) || mine !== `3${x}` || levelOf(last) !== 3 || !SUITS.includes(t) || t === x) return null;
  const h = ctx.h;
  const working = h.judge - h.suitJudge(t) + 3 * Math.max(0, h.len[x] - 3);
  const call = working >= MINOR_SHOW_ACCEPT ? `5${x}` : `4${x}`;
  return ctx.ok(call) ? [call, TO_PLAY] : null;
}

function minorAcceptShort(ctx: Ctx, x: Suit, s: Suit): Decision | null {
  const h = ctx.h;
  if (MINOR_ACCEPT_BAR === null || s !== x || !MINORS.includes(x)) return null;
  const short = shortPoints(h, x);
  if (!short) return null;
  if (h.judge + 3 * Math.max(0, h.len[x] - 5) + short >= MINOR_ACCEPT_BAR && ctx.ok(`5${x}`)) {
    return [`5${x}`, TO_PLAY];
  }
  return null;
}

function openerThird(ctx: Ctx, x: Suit): Decision | null {
  const seq = ctx.seq;
  const h = ctx.h;
  const hcp = h.judge;
  const r = seq[1];
  const o = seq[2];
  const last = seq[3];
  const y = strainOf(r);
  if (isMajor(x) && r === `2${x}` && o === shortTry(x) && last === shortAsk(x) && h.short(x).length) {
    const s = h.short(x)[0];
    return [shortReply(x, s), shortAlert(s)];
  }
  if (TRY_FIVE_PASS && isMajor(x) && r === `2${x}` && last === `3${x}` && h.len[x] <= 5
    && (o === shortTry(x) || (levelOf(o) === 3 && isSuit(strainOf(o)) && strainOf(o) !== x))) {
    return ['Pass', 'Partner declined the game try.'];
  }
  if (last === '3NT' || last === '6NT') return ['Pass', 'Partner placed the contract.'];
  if (fiveFiveShown(seq)) return fiveFiveAnswer(ctx);
  if (o === '2NT' && last === '3C' && isMajor(y) && levelOf(r) === 1) {
    const ys = y as Suit;
    const other: Suit = ys === 'S' ? 'H' : 'S';
    if (h.len[ys] >= 3) return [`3${ys}`, `3+ ${SYM[ys]}.`];
    if (other !== x && h.len[other] >= 4 && ctx.ok(`3${other}`)) {
      return [`3${other}`, `4+ ${SYM[other]}, fewer than 3 ${SYM[ys]}.`];
    }
    return ['3NT', `Fewer than 3 ${SYM[ys]}.`];
  }
  if (levelOf(last) >= 4 && isSuit(strainOf(last)) && !isSplinter(x, last)) {
    if (isMinor(strainOf(last)) && last !== `4${x}`) return null;
    return ['Pass', 'Partner placed the contract.'];
  }
  if (last === '2NT' && GF_NO_PASS && forcedToGame(ctx)) {
    if (isMajor(x) && h.len[x] >= 6 && ctx.ok(`3${x}`)) return [`3${x}`, `6+ ${SYM[x]}. Game forcing.`];
    return continuation(ctx);
  }
  if (last === '2NT' && levelOf(o) <= 2) {
    if (hcp >= 13) {
      if (isMajor(x) && h.len[x] >= 6) return [`4${x}`, TO_PLAY];
      return ['3NT', TO_PLAY];
    }
    return ['Pass', 'Minimum.'];
  }
  if (levelOf(last) === 3 && isSuit(strainOf(last)) && last !== o
    && !(GF_NO_PASS && forcedToGame(ctx))) {
    const s = strainOf(last) as Suit;
    const five = minorRaiseGame(ctx, x, y);
    if (five) return five;
    const short = minorShortShow(ctx, x, s) ?? minorAcceptShort(ctx, x, s);
    if (short) return short;
    if (hcp >= 14 || (hcp >= 13 && levelOf(o) === 2)) {
      if (isMajor(s)) return [`4${s}`, TO_PLAY];
      return ['3NT', TO_PLAY];
    }
    return ['Pass', 'Declining the invitation.'];
  }
  if (PREFER_OVER_2NT && isMajor(x) && last === `2${x}` && levelOf(r) === 1 && isSuit(y)
    && levelOf(o) === 2 && isMinor(strainOf(o)) && PREFER_CONTINUE !== null && hcp >= PREFER_CONTINUE) {
    // 1M-1y-2m-2M: the preference now holds the invitational hands too
    // (PREFER_OVER_2NT), so a maximum makes the try itself.
    if (h.len[x] >= 6 && ctx.ok(`3${x}`)) return [`3${x}`, `6+ ${SYM[x]}, maximum. Invitational.`];
    if (ctx.ok('2NT')) return ['2NT', 'Maximum. Invitational.'];
  }
  if (last === '4NT' && (o === '1NT' || o === '2NT')) {
    const [, hi] = openerRange(seq.slice(0, 3));
    return hcp >= hi - 1 ? ['6NT', TO_PLAY] : ['Pass', 'Minimum, declining.'];
  }
  const nmf = x === 'C' ? '2D' : '2C';
  if (o === '1NT' && last === nmf && isMajor(y)) {
    const ys = y as Suit;
    if (h.len[ys] >= 3) return [`2${ys}`, `3 ${SYM[ys]}.`];
    const other: Suit = ys === 'S' ? 'H' : 'S';
    if (h.len[other] >= 4 && ctx.ok(`2${other}`)) return [`2${other}`, `4 ${SYM[other]}.`];
    return h.hcp >= 13 ? ['3NT', TO_PLAY] : ['2NT', '11-12 HCP, no fit.'];
  }
  if (isSuit(y) && isSuit(strainOf(o)) && isSuit(strainOf(last))
    && new Set([x, y, strainOf(o), strainOf(last)]).size === 4) {
    if (h.len[y] >= 3) {
      const call = ctx.cheapest(y, 2);
      if (call) return [call, `3+ ${SYM[y]} support, game forcing.`];
    }
    if (h.len[x] >= 5) {
      const call = ctx.cheapest(x, 2);
      if (call) return [call, `5+ ${SYM[x]}. Game forcing.`];
    }
    const call = ctx.ok('2NT') ? '2NT' : '3NT';
    if (ctx.ok(call)) return [call, 'Game forcing, no better bid.'];
  }
  return null;
}

// Checkback over opener's 2NT rebid (the user's call, 2026-10-28): 3♣ asks
// for three-card support for responder's major, or four of the other.

// Responder's rebid after new minor forcing and opener's two-level answer
// (the user's call, 2026-10-28): a 6-card major opposite 1NT's two is an
// 8-card fit, a raise of opener's other major a 4-4 fit, each judged on the
// fit: game, an invitation, or the cheapest to play.
export const NMF_ACCEPT = 14;

function afterNmf(ctx: Ctx, x: Suit): Decision | null {
  const seq = ctx.seq;
  const h = ctx.h;
  if (seq.length < 5 || seq[2] !== '1NT') return null;
  const y = strainOf(seq[1]);
  const nmf = x === 'C' ? '2D' : '2C';
  if (!isMajor(y) || seq[3] !== nmf) return null;
  const ys = y as Suit;
  const ans = seq[4];
  const other: Suit = ys === 'S' ? 'H' : 'S';
  if (seq.length === 6) {
    const last = seq[5];
    if ((last === `3${ys}` || last === `3${other}`) && (ans === `2${ys}` || ans === `2${other}` || ans === '2NT')) {
      const s = strainOf(last);
      return h.judge >= NMF_ACCEPT ? [`4${s}`, TO_PLAY] : ['Pass', 'Declining the invitation.'];
    }
    return null;
  }
  const hcp = h.judge;
  if (ans === `2${ys}`) {
    const fit = hcp + fitBonus(h, ys, 3);
    if (fit + 11 >= GAME_MAJOR && ctx.ok(`4${ys}`)) return [`4${ys}`, TO_PLAY];
    if (fit + 14 >= GAME_MAJOR && ctx.ok(`3${ys}`)) return [`3${ys}`, `5+ ${SYM[ys]}, invitational.`];
    return ['Pass', 'No game.'];
  }
  if (ans === `2${other}` && h.len[other] >= 4) {
    const fit = hcp + fitBonus(h, other, 4);
    if (fit + 11 >= GAME_MAJOR) return [`4${other}`, TO_PLAY];
    if (fit + 14 >= GAME_MAJOR) return [`3${other}`, '4 ' + SYM[other] + ', invitational.'];
    return ['Pass', 'No game.'];
  }
  if ((ans === `2${other}` || ans === '2NT' || ans === '3NT') && h.len[ys] >= 6) {
    const [lo, hi] = ans === '3NT' ? [13, 14] : ans === '2NT' ? [11, 12] : [11, 14];
    const fit = hcp + fitBonus(h, ys, 2);
    if (fit + lo >= GAME_MAJOR && ctx.ok(`4${ys}`)) return [`4${ys}`, TO_PLAY];
    if (ans === '3NT') return ['Pass', 'Partner placed the contract.'];
    if (fit + hi >= GAME_MAJOR && ctx.ok(`3${ys}`)) return [`3${ys}`, `6+ ${SYM[ys]}, invitational.`];
    const call = ctx.cheapest(ys, 2);
    if (call && levelOf(call) <= 3) return [call, `6+ ${SYM[ys]}, to play.`];
  }
  return null;
}

// ── Strong 2C ─────────────────────────────────────────────────────────────────

function strongTwo(ctx: Ctx): Decision {
  const seq = ctx.seq;
  const h = ctx.h;
  const n = seq.length;
  if (n === 1) {
    for (const s of ['S', 'H', 'D', 'C'] as Suit[]) {
      const call = isMajor(s) ? `2${s}` : `3${s}`;
      if (h.hcp >= 8 && h.len[s] >= 5 && h.goodSuit(s) && ctx.ok(call)) {
        return [call, `5+ ${SYM[s]}, 8+ HCP. Positive.`];
      }
    }
    if (h.hcp >= 8 && h.balanced) return ['2NT', '8+ HCP, balanced. Positive.'];
    return ['2D', 'Waiting. Artificial.'];
  }
  if (n === 2) {
    if (seq[1] === '2D') {
      if (h.balanced && NT_AFTER_2C[0] <= h.hcp && h.hcp <= NT_AFTER_2C[1]) {
        return ['2NT', '22-24 HCP, balanced.'];
      }
      if (h.balanced && h.hcp >= 25) return ['3NT', '25+ HCP, balanced.'];
      const s = h.longest();
      const call = ctx.cheapest(s, 2);
      return [call as string, `4+ ${SYM[s]}. Game forcing.`];
    }
    return continuation(ctx);
  }
  if (seq[1] === '2D' && seq[2] === '2NT') return notrump(ctx, 2);
  if (seq[1] === '2D' && seq[2] === '3NT' && n === 3) {
    if (ctx.h.judge >= 8) return ['6NT', TO_PLAY];
    return ['Pass', 'Partner placed the contract.'];
  }
  if (n === 3 && seq[1] === '2D') {
    const s = strainOf(seq[2]);
    if (isSuit(s) && h.len[s] >= 3) {
      if (h.judge >= 5) {
        const call = ctx.cheapest(s, 3);
        if (call && levelOf(call) === 3) return [call, `3+ ${SYM[s]} support, some values.`];
      }
      if (ctx.ok(`4${s}`) && isMajor(s)) return [`4${s}`, `3+ ${SYM[s]} support, weak.`];
    }
  }
  return continuation(ctx);
}

// ── Weak twos and pre-empts ───────────────────────────────────────────────────

// Partner's fourth-seat two-bid is sound, not a pre-empt (the user, 2026-11-28:
// P P P 2♥ P, 3♥ read "Pre-emptive raise"). Everyone passed first, so there is
// no one to pre-empt and I am a passed hand: 3M invites, 4M is game, and the
// opener accepts on FOURTH_SEAT_ACCEPT judgement points. See gib.py.
export const FOURTH_SEAT_RAISE = true;
export const FOURTH_SEAT_ACCEPT = 13;
export const FOURTH_SEAT_PASS_ALERT = 'Not enough for game opposite a fourth-seat two-bid.';
// ...and `continuation` counts partner's fourth-seat two-bid as FOURTH_SEAT[0].
export const FOURTH_SEAT_FLOOR = true;

/** Was our two-level suit opening made after three passes? */
function fourthSeatTwo(ctx: Ctx): boolean {
  const first = ctx.calls.findIndex(([, c]) => c !== 'Pass');
  return first === 3 && levelOf(ctx.calls[first][1]) === 2;
}

/** A passed hand over partner's sound fourth-seat 2M: game, invite, or pass. */
/** ...and over their two-level bid, a passed partner with four trumps
 *  competes to three of the suit. false: pass as before. */
export const FOURTH_SEAT_COMPETE = true;

function fourthSeatCompete(ctx: Ctx): Decision | null {
  if (!FOURTH_SEAT_COMPETE || ctx.iAmOpener() || ctx.mine().length || !fourthSeatTwo(ctx)) return null;
  const x = strainOf(ctx.seq[0]);
  const hb = ctx.auction.highestBid;
  if (ctx.seq.length !== 1 || !isSuit(x) || !hb || hb[2] === ctx.me || hb[2] === ctx.pd || hb[0] !== 2) {
    return null;
  }
  const call = ctx.cheapest(x, 3);
  if (ctx.h.len[x] >= 4 && call && levelOf(call) === 3) return [call, `4+ ${SYM[x]}, competing.`];
  return null;
}

function fourthSeatRaise(ctx: Ctx, x: Suit): Decision {
  const h = ctx.h;
  if (h.len[x] >= 3) {
    const fit = h.judge + fitBonus(h, x, 6);
    if (fit + FOURTH_SEAT[0] >= GAME_MAJOR && ctx.ok(`4${x}`)) return [`4${x}`, TO_PLAY];
    if (fit + FOURTH_SEAT[1] >= GAME_MAJOR && ctx.ok(`3${x}`)) return [`3${x}`, `3+ ${SYM[x]}, invitational.`];
  }
  return ['Pass', FOURTH_SEAT_PASS_ALERT];
}

function preempt(ctx: Ctx): Decision {
  const seq = ctx.seq;
  const h = ctx.h;
  const x = strainOf(seq[0]) as Suit;
  const fourth = FOURTH_SEAT_RAISE && isMajor(x) && fourthSeatTwo(ctx);
  if (fourth && seq.length === 1) return fourthSeatRaise(ctx, x);
  if (fourth && seq.length === 2 && seq[1] === `3${x}` && ctx.iAmOpener()) {
    const value = h.judge + FIT_POINTS * Math.max(0, h.len[x] - 6);
    if (value >= FOURTH_SEAT_ACCEPT && ctx.ok(`4${x}`)) return [`4${x}`, TO_PLAY];
    return ['Pass', 'Declining the invitation.'];
  }
  if (seq.length === 1) {
    if (isMajor(x) && h.len[x] >= 2 && h.judge >= 16 && ctx.ok(`4${x}`)) return [`4${x}`, TO_PLAY];
    if (isMajor(x) && h.len[x] >= 3 && h.judge <= 15) {
      const call = ctx.cheapest(x, 3);
      if (call && levelOf(call) === 3 && levelOf(seq[0]) === 2) {
        return [call, `3+ ${SYM[x]}, pre-emptive raise.`];
      }
    }
    if (h.judge >= 16 && h.balanced && ctx.ok('3NT')) return ['3NT', TO_PLAY];
    return ['Pass', 'Nothing to add.'];
  }
  return continuation(ctx);
}

// ── Notrump systems ───────────────────────────────────────────────────────────

function ntRange(seq: string[], start: number): [number, number] {
  if (start === 2) return NT_AFTER_2C;
  return seq[start] === '1NT' ? NT1 : NT2;
}

// 1NT 2D 2H (X) P P back to the opener: it ran responder's second rule and
// bid 3NT "5 hearts, choice of games" with three of them.
export const OPENER_NOT_RESPONDER = true;

function notrump(ctx: Ctx, start: number): Decision {
  const seq = ctx.seq.slice(start);
  const n = seq.length;
  const base = levelOf(seq[0]);
  const [lo, hi] = ctx.ntOvercall ? NT_OVERCALL : ntRange(ctx.seq, start);
  if (n === 1) {
    if (ctx.me === ctx.opener) {
      // The notrump bidder again, partner silent: Stayman and transfers
      // are responder's alone (the user, 2026-10-28).
      return ['Pass', 'Partner left it in.'];
    }
    return ntResponse(ctx, base, lo, hi);
  }
  if (n === 2) return ntOpenerAnswer(ctx, base, seq[1], lo, hi);
  if (n === 3) {
    // Responder passed (over their double, say) and it is back to the
    // notrump bidder: responder's second call is not mine to make.
    if (OPENER_NOT_RESPONDER && ctx.me === ctx.opener) return ['Pass', 'Partner left it in.'];
    return ntResponderSecond(ctx, base, seq, lo, hi);
  }
  if (n === 4) return ntOpenerThird(ctx, base, seq, lo, hi);
  return continuation(ctx);
}

interface NtCodes { stayman: string; to_h: string; to_s: string; mss: string; to_c: string | null; to_d: string | null }

function ntCodes(base: number): NtCodes {
  if (base === 1) return { stayman: '2C', to_h: '2D', to_s: '2H', mss: '2S', to_c: '2NT', to_d: '3C' };
  return { stayman: '3C', to_h: '3D', to_s: '3H', mss: '3S', to_c: null, to_d: null };
}

function ntResponse(ctx: Ctx, base: number, lo: number, hi: number): Decision {
  const h = ctx.h;
  const hcp = h.judge;
  const code = ntCodes(base);
  const m4 = MAJORS.filter((s) => h.len[s] === 4);
  const m5 = MAJORS.filter((s) => h.len[s] >= 5);
  if (hcp + lo >= SLAM) {
    if (m5.length && h.len[h.longest(MAJORS)] >= 6) {
      const s = h.longest(MAJORS);
      const texas = s === 'H' ? '4D' : '4H';
      if (ctx.ok(texas)) return [texas, `Texas: 6+ ${SYM[s]}. Artificial.`];
    }
    if (hcp + lo >= GRAND && ctx.ok('4C')) return ['4C', 'Gerber: asks for aces. Artificial.'];
    return ['6NT', TO_PLAY];
  }
  if (hcp + hi >= SLAM && !m5.length && ctx.ok('4NT')) return ['4NT', 'Quantitative: invites 6NT.'];
  if (hcp + lo >= NT_GAME) {
    if (smolenShape(h)) {
      // 5-4 in the majors: Stayman, then Smolen if partner denies one.
      return [code.stayman, 'Stayman: asks for a 4-card major. Artificial.'];
    }
    if (m5.length) {
      const s = h.longest(MAJORS);
      if (h.len[s] >= 6) {
        const texas = s === 'H' ? '4D' : '4H';
        return [texas, `Texas: 6+ ${SYM[s]}. Artificial.`];
      }
      const call = s === 'H' ? code.to_h : code.to_s;
      return [call, `Transfer: 5+ ${SYM[s]}. Artificial.`];
    }
    if (m4.length && h.shape.join(',') !== '4,3,3,3') {
      return [code.stayman, 'Stayman: asks for a 4-card major. Artificial.'];
    }
    const minors5 = MINORS.filter((m) => h.len[m] >= 5);
    if (minors5.length && MINORS.every((m) => h.len[m] >= 4) && !h.balanced && ctx.ok(code.mss)) {
      return [code.mss, 'Minor Stayman: 5-4+ minors, game forcing. Artificial.'];
    }
    const short = h.short();
    if (base === 1 && short.length && !m5.length && h.shape[0] <= 5
      && SUITS.every((s) => s === short[0] || h.len[s] >= 4)) {
      const s = short[0];
      const call = `3${s}`;
      if (s !== 'C' && ctx.ok(call)) return [call, `Short ${SYM[s]}, 4+ in the others, game forcing.`];
    }
    return ['3NT', TO_PLAY];
  }
  if (hcp + hi >= NT_GAME && base === 1) {
    if (m5.length) {
      const s = h.longest(MAJORS);
      const call = s === 'H' ? code.to_h : code.to_s;
      return [call, `Transfer: 5+ ${SYM[s]}. Artificial.`];
    }
    return [code.stayman, 'Stayman: asks for a 4-card major. Artificial.'];
  }
  if (m5.length) {
    const s = h.longest(MAJORS);
    const call = s === 'H' ? code.to_h : code.to_s;
    return [call, `Transfer: 5+ ${SYM[s]}. Artificial.`];
  }
  if (base === 1 && h.len.C >= 6) return [code.to_c as string, `Transfer: 6+ ${SYM.C}. Artificial.`];
  if (base === 1 && h.len.D >= 6) return [code.to_d as string, `Transfer: 6+ ${SYM.D}. Artificial.`];
  return ['Pass', 'No game.'];
}

/** Smolen over 1NT and 2NT (the user, 2026-11-01): with 5-4 in the majors and
 *  game values, Stayman, then over the denial a jump in the four-card major
 *  shows five of the other. False: such hands transfer, as before. */
export const SMOLEN = true;

/** [five, four] for exactly 5-4 in the majors, else null. Smolen's hand:
 *  5-5 transfers to spades, and a six-card major transfers or uses Texas. */
function smolenShape(h: Hand): [Suit, Suit] | null {
  if (!SMOLEN) return null;
  if (h.len.S === 5 && h.len.H === 4) return ['S', 'H'];
  if (h.len.H === 5 && h.len.S === 4) return ['H', 'S'];
  return null;
}

/** The five-card major responder's Smolen jump shows: after 1NT-2♣-2♦ or
 *  2NT-3♣-3♦ (2♣-2♦-2NT too), 3♥ shows 4♥ and 5♠, 3♠ 4♠ and 5♥. Null
 *  when call start + 3 isn't Smolen. */
function smolen(seq: string[], start: number): Suit | null {
  if (!SMOLEN || seq.length < start + 4) return null;
  const base = levelOf(seq[start]);
  const code = ntCodes(base);
  const lvl = base === 1 ? 2 : 3;
  if (seq[start + 1] !== code.stayman || seq[start + 2] !== `${lvl}D`) return null;
  if (seq[start + 3] === '3H') return 'S';
  if (seq[start + 3] === '3S') return 'H';
  return null;
}

function ntOpenerAnswer(ctx: Ctx, base: number, r: string, lo: number, hi: number): Decision {
  void lo;
  const h = ctx.h;
  const code = ntCodes(base);
  const lvl = base === 1 ? 2 : 3;
  if (r === code.stayman) {
    if (h.len.H >= 4) return [`${lvl}H`, `4+ ${SYM.H}.`];
    if (h.len.S >= 4) return [`${lvl}S`, `4+ ${SYM.S}, fewer than 4 ${SYM.H}.`];
    return [`${lvl}D`, 'No 4-card major. Artificial.'];
  }
  for (const [key, s] of [['to_h', 'H'], ['to_s', 'S']] as ['to_h' | 'to_s', Suit][]) {
    if (r === code[key]) {
      if (base === 1 && h.len[s] >= 4 && h.judge >= hi) return [`3${s}`, `4+ ${SYM[s]}, maximum. Super-accept.`];
      return [`${lvl}${s}`, `Completing the transfer to ${SYM[s]}.`];
    }
  }
  if (r === code.to_c && r) return ['3C', `Completing the transfer to ${SYM.C}.`];
  if (r === code.to_d && r) return ['3D', `Completing the transfer to ${SYM.D}.`];
  if (r === code.mss) {
    const minors = MINORS.filter((m) => h.len[m] >= 4);
    if (minors.length) {
      const m = maxBy(minors, (s) => [h.len[s], idx(s)]);
      return [ctx.cheapest(m, 3) as string, `4+ ${SYM[m]}.`];
    }
    return [ctx.ok('2NT') ? '2NT' : '3NT', 'No 4-card minor.'];
  }
  if (r === '4D' || r === '4H') {
    const s = r === '4D' ? 'H' : 'S';
    return [`4${s}`, `Completing the transfer to ${SYM[s]}.`];
  }
  if (r === '4C') return gerberAnswer(ctx);
  if (r === '4NT') {
    if (h.judge >= hi) return ['6NT', TO_PLAY];
    return ['Pass', 'Minimum, declining.'];
  }
  if (base === 1 && ['3D', '3H', '3S'].includes(r)) {
    const s = strainOf(r) as Suit;
    if (h.stopper(s)) return ['3NT', TO_PLAY];
    for (const m of MAJORS) {
      if (m !== s && h.len[m] >= 4 && ctx.ok(`4${m}`)) return [`4${m}`, TO_PLAY];
    }
    const m = h.longest(MINORS.filter((t) => t !== s));
    const call = ctx.cheapest(m, 4);
    if (call && levelOf(call) <= 5) return [call, natural(m)];
    return ['3NT', TO_PLAY];
  }
  return ['Pass', 'Partner placed the contract.'];
}

/** 1NT-2♣-2♥-3NT (2NT-3♣-3♥-3NT too): 3NT shows the other major, and the
 *  opener with four of them corrects to 4♠ (the user, 2026-11-17). */
export const STAYMAN_3NT_OTHER_MAJOR = true;

// After a Jacoby transfer a responder with six or more of the major bids it
// (4M with game values, 3M invitational); it never says "5" or offers 3NT.
export const SIX_CARD_TRANSFER_REBID = true;

function ntResponderSecond(ctx: Ctx, base: number, seq: string[], lo: number, hi: number): Decision {
  const h = ctx.h;
  const hcp = h.judge;
  const code = ntCodes(base);
  const r = seq[1];
  const o = seq[2];
  if (r === code.stayman) {
    const s = strainOf(o);
    if (isMajor(s) && h.len[s as Suit] >= 4) {
      if (hcp + lo >= GAME_MAJOR) return placed(ctx, [`4${s}`, TO_PLAY]);
      return placed(ctx, [`3${s}`, 'Invitational.']);
    }
    if (hcp + lo >= NT_GAME) {
      const sm = smolenShape(h);
      // Over the denial only: a human's 4♦ answer isn't one (2NT 3♣ 4♦).
      if (sm && o === `${levelOf(r)}D` && ctx.ok(`3${sm[1]}`)) {
        const [five, four] = sm;
        return [`3${four}`, `Smolen: 5 ${SYM[five]}, 4 ${SYM[four]}, game forcing. Artificial.`];
      }
      const m5 = MAJORS.filter((m) => h.len[m] >= 5);
      if (m5.length && isMajor(strainOf(o)) && o !== '2S' && ctx.ok(`3${m5[0]}`)) return [`3${m5[0]}`, `5+ ${SYM[m5[0]]}, game forcing.`];
      if (STAYMAN_3NT_OTHER_MAJOR && isMajor(s)) {
        // Stayman then 3NT over a major: the other major is the
        // reason for Stayman (the user, 2026-11-17).
        const other: Suit = s === 'H' ? 'S' : 'H';
        return placed(ctx, ['3NT', `4 ${SYM[other]}, fewer than 4 ${SYM[s as Suit]}. To play.`]);
      }
      return placed(ctx, ['3NT', TO_PLAY]);
    }
    if (ctx.ok('2NT')) return ['2NT', 'Invitational.'];
    return ['Pass', 'No game.'];
  }
  for (const [key, s] of [['to_h', 'H'], ['to_s', 'S']] as ['to_h' | 'to_s', Suit][]) {
    if (r === code[key]) {
      if (o === `3${s}` && base === 1) return hcp >= 4 ? [`4${s}`, TO_PLAY] : ['Pass', 'Weak.'];
      if (hcp + lo >= SLAM && ctx.ok('4NT')) return ['4NT', 'Quantitative: invites 6NT.'];
      if (SIX_CARD_TRANSFER_REBID && h.len[s] >= 6) {
        // Six or more: no "5" in the alert and no notrump with a known fit;
        // game or an invitation in the suit itself.
        if (hcp + lo >= NT_GAME) return placed(ctx, [`4${s}`, TO_PLAY]);
        if (hcp + hi >= NT_GAME && ctx.ok(`3${s}`)) return [`3${s}`, `6+ ${SYM[s]}, invitational.`];
        return ['Pass', 'Weak.'];
      }
      if (hcp + lo >= NT_GAME) return placed(ctx, ['3NT', `5 ${SYM[s]}, choice of games.`]);
      if (hcp + hi >= NT_GAME && ctx.ok('2NT')) return ['2NT', `5 ${SYM[s]}, invitational.`];
      return ['Pass', 'Weak.'];
    }
  }
  if ((r === '4D' || r === '4H') && (o === '4H' || o === '4S')) {
    const s = strainOf(o) as Suit;
    if (hcp + lo >= SLAM && ctx.ok('4NT')) return ['4NT', `Keycard Blackwood for ${SYM[s]}. Artificial.`];
    return ['Pass', 'Partner placed the contract.'];
  }
  if (r === code.mss) {
    const m = strainOf(o);
    if (isMinor(m) && hcp + lo >= 29 && ctx.ok(`5${m}`)) return [`5${m}`, TO_PLAY];
    if (ctx.ok('3NT')) return ['3NT', TO_PLAY];
    return ['Pass', 'Partner placed the contract.'];
  }
  return ['Pass', 'Partner placed the contract.'];
}

function ntOpenerThird(ctx: Ctx, base: number, seq: string[], lo: number, hi: number): Decision {
  void lo;
  const h = ctx.h;
  const code = ntCodes(base);
  const r = seq[1];
  const last = seq[3];
  const five = smolen(seq, 0);
  if (five) {
    // Responder has five of the other major: game there with three of
    // it, so the notrump hand declares, else 3NT.
    if (h.len[five] >= 3) return [`4${five}`, `3 ${SYM[five]}, to play.`];
    return ['3NT', `Fewer than 3 ${SYM[five]}, to play.`];
  }
  if (last === '2NT' || ((last === '3H' || last === '3S') && (r === code.stayman || r === code.to_h || r === code.to_s)
    && strainOf(seq[2]) === strainOf(last))) {
    if (h.judge >= hi - 1) {
      if (last === '3H' || last === '3S') return [`4${strainOf(last)}`, TO_PLAY];
      const target = strainOf(seq[2]) as Suit;
      if ((r === code.to_h || r === code.to_s) && isMajor(target) && h.len[target] >= 3) return [`4${target}`, TO_PLAY];
      return ['3NT', TO_PLAY];
    }
    if (r === code.to_h || r === code.to_s) {
      const target = strainOf(seq[2]) as Suit;
      if (isMajor(target) && h.len[target] >= 3 && ctx.ok(`3${target}`)) return [`3${target}`, 'Minimum, 3-card support.'];
    }
    return ['Pass', 'Minimum, declining.'];
  }
  if (last === '3NT' && (r === code.to_h || r === code.to_s)) {
    const target = strainOf(seq[2]) as Suit;
    if (isMajor(target) && h.len[target] >= 3) return [`4${target}`, TO_PLAY];
    return ['Pass', 'Partner placed the contract.'];
  }
  if (STAYMAN_3NT_OTHER_MAJOR && last === '3NT' && r === code.stayman && isMajor(strainOf(seq[2]))) {
    const other: Suit = strainOf(seq[2]) === 'H' ? 'S' : 'H';
    if (h.len[other] >= 4 && ctx.ok(`4${other}`)) return [`4${other}`, `4+ ${SYM[other]}, to play.`];
    return ['Pass', `Fewer than 4 ${SYM[other]}, to play.`];
  }
  if (last === '4NT') return h.judge >= hi ? ['6NT', TO_PLAY] : ['Pass', 'Minimum, declining.'];
  if (r === code.stayman && levelOf(last) === 3 && isMajor(strainOf(last))) {
    const s = strainOf(last) as Suit;
    if (h.len[s] >= 3 && ctx.ok(`4${s}`)) return [`4${s}`, TO_PLAY];
    return ['3NT', TO_PLAY];
  }
  return ['Pass', 'Partner placed the contract.'];
}

// ── Slam conventions ──────────────────────────────────────────────────────────

/** Our calls are read with the opponents' bids in view (the user, 2026-12-01):
 *  a bid of a suit they showed first is a cuebid; once they have bid over our
 *  opening, splinters, Jacoby 2NT and its rebids and fourth suit forcing are
 *  off; their cuebid of our suit is not their suit; a two-suiter's own cuebid
 *  is not its suit. gib.py has the deal. */
export const INTERFERENCE_READ = true;

/** [cut, cues, [drop, add]]: see `auctionContest`. */
export type Contest = [number | null, Map<number, string | null>, [Suit[], Suit[]]];

/** The suits call k shows, read from the whole auction before it: `shown`
 *  maps each side (true for the side of calls[0][0]'s partnership) to the
 *  suits it has shown so far. */
function sideShows(calls: Rec[], k: number, shown: Map<boolean, Set<string>>): Set<string> {
  const [who, call] = calls[k];
  const s = strainOf(call);
  const side = (w: Seat) => w === who || w === PARTNERS[who];
  const bids: number[] = [];
  calls.slice(0, k).forEach(([, c], j) => { if (parseBid(c)) bids.push(j); });
  if (call === '2NT' && bids.length === 1 && !side(calls[bids[0]][0])
    && levelOf(calls[bids[0]][1]) === 1 && isSuit(strainOf(calls[bids[0]][1]))
    && (k === bids[0] + 1 || k === bids[0] + 3)) {
    const o = strainOf(calls[bids[0]][1]);
    return new Set(SUITS.filter((x) => x !== o).slice(0, 2));   // the unusual 2NT
  }
  if (!isSuit(s)) return new Set();
  if (!bids.some((j) => !side(calls[j][0]))) {
    // Our auction is uncontested so far: the system reads it.
    const seq = [...bids.map((j) => calls[j][1]), call];
    const t = shownSuit(seq, seq.length - 1);
    return t ? new Set([t]) : new Set();
  }
  const f = bids[0];
  const [opener, opening] = calls[f];
  if (!side(opener) && bids.length === 1 && (k === f + 1 || k === f + 3) && parseBid(opening)
    && levelOf(opening) === 1) {
    const their = strainOf(opening);
    if (call === `2${their}` && isSuit(their)) {                  // Michaels
      return isMinor(their) ? new Set(['H', 'S']) : new Set([their === 'H' ? 'S' : 'H']);
    }
  }
  const firstSide = (w: Seat) => w === calls[0][0] || w === PARTNERS[calls[0][0]];
  const mine = shown.get(firstSide(who))!;
  const theirs = shown.get(!firstSide(who))!;
  if (theirs.has(s!) && !mine.has(s!)) return new Set();         // a cuebid
  return new Set([s!]);
}

/** [cut, cues, theirs] for my side: `cut` the index in our bids (`Ctx.seq`)
 *  of the first one made after the opponents bid over our opening, or null;
 *  `cues` maps the indices of our bids that are cuebids of their suits to the
 *  suit the cuebid raises (partner's last natural suit), or null; then a
 *  pair (drop, add) for `theirSuits`: the strains their bids named only as
 *  cuebids of our suits, and the suits their two-suiters showed. */
export function auctionContest(calls: Rec[], me: Seat): Contest {
  const side = (w: Seat) => w === me || w === PARTNERS[me];
  const shown = new Map<boolean, Set<string>>([[true, new Set()], [false, new Set()]]);
  const first = calls.length ? calls[0][0] : me;
  const firstSide = (w: Seat) => w === first || w === PARTNERS[first];
  let cut: number | null = null;
  const cues = new Map<number, string | null>();
  const last = new Map<Seat, string>();
  let n = 0;
  let theyBid = false;
  let weOpened: boolean | null = null;
  const cueStrains = new Set<string>();
  const naturalStrains = new Set<string>();
  const twoSuits = new Set<string>();
  calls.forEach(([w, c], k) => {
    if (c === 'Pass') return;
    if (weOpened === null && parseBid(c)) weOpened = side(w);
    const t = sideShows(calls, k, shown);
    if (!side(w)) {
      const s = strainOf(c);
      if (isSuit(s) && t.size === 0 && shown.get(firstSide(me))!.has(s)) cueStrains.add(s);
      else if (s !== null && t.has(s)) naturalStrains.add(s);
      if (isTwoSuiterCall(calls, k)) for (const x of t) twoSuits.add(x);
    }
    for (const x of t) shown.get(firstSide(w))!.add(x);
    const sc = strainOf(c);
    if (sc !== null && t.has(sc)) last.set(w, sc);
    else if (t.size === 1) last.set(w, [...t][0]);
    if (side(w)) {
      if (isSuit(sc) && t.size === 0 && shown.get(!firstSide(w))!.has(sc) && theyBid) {
        cues.set(n, last.get(PARTNERS[w]) ?? null);
      }
      if (cut === null && theyBid && weOpened && n >= 1) cut = n;
      n++;
    } else if (parseBid(c)) {
      theyBid = true;
    }
  });
  const drop = SUITS.filter((x) => cueStrains.has(x) && !naturalStrains.has(x));
  const add = SUITS.filter((x) => twoSuits.has(x));
  return [cut, cues, [drop, add]];
}

/** Is call k a Michaels cuebid or an unusual 2NT straight over (or in the
 *  pass-out seat after) the other side's one-level suit opening? */
function isTwoSuiterCall(calls: Rec[], k: number): boolean {
  const [who, call] = calls[k];
  const bids: number[] = [];
  calls.slice(0, k).forEach(([, c], j) => { if (parseBid(c)) bids.push(j); });
  if (bids.length !== 1 || calls[bids[0]][0] === who || calls[bids[0]][0] === PARTNERS[who]
    || (k !== bids[0] + 1 && k !== bids[0] + 3)) return false;
  const opening = calls[bids[0]][1];
  const their = strainOf(opening);
  return levelOf(opening) === 1 && isSuit(their) && (call === '2NT' || call === `2${their}`);
}

export function shownSuit(seq: string[], i: number, natural = false,
  contest: Contest | null = null): string | null {
  const call = seq[i];
  const s = strainOf(call);
  if (contest && contest[1].has(i)) return contest[1].get(i)!;    // a cuebid, raising partner's
  const after = contest !== null && contest[0] !== null && i >= contest[0];
  if (s === null || s === 'NT') {
    if (i === 1 && call === '2NT' && isMajor(strainOf(seq[0])) && levelOf(seq[0]) === 1 && !natural
      && !after) {
      return strainOf(seq[0]);
    }
    return null;
  }
  const first = seq[0];
  const strong = first === '2C' && !natural;
  // Systems on after 2♣ 2♦ 2NT only: after a positive answer (2♣ 2♥ 2NT, the
  // game-forcing 2NT of GF_2NT) responder's three-level bids are natural.
  if (first === '1NT' || first === '2NT'
      || (strong && seq.length > 2 && seq[1] === '2D' && seq[2] === '2NT')) {
    const start = first === '1NT' || first === '2NT' ? 0 : 2;
    const base = levelOf(seq[start]);
    const code = ntCodes(base);
    if (i === start + 1) {
      if (call === code.stayman || call === code.mss || call === '4C') return null;
      if (call === code.to_h || call === '4D') return 'H';
      if (call === code.to_s || call === '4H') return 'S';
      if (call === code.to_c || call === code.to_d) return call === code.to_c ? 'C' : 'D';
      if (base === 1 && ['3D', '3H', '3S'].includes(call)) return null;
    }
    if (i === start + 3 && smolen(seq, start)) return smolen(seq, start); // the five-card major
    if (i === start + 2 && (seq[start + 1] === code.stayman || seq[start + 1] === code.mss)) {
      return (call === '2D' || call === '3D') && seq[start + 1] === code.stayman ? null : s;
    }
    if (i < start) return null;
  }
  if (strong && i === 0) return null;
  if (strong && i === 1 && call === '2D') return null;
  if (i === 1 && levelOf(first) === 1 && isMajor(strainOf(first))) {
    const x = strainOf(first) as Suit;
    if (isSplinter(x, call) && !after) return x;
  }
  if (i === 2 && seq[1] === '2NT' && isMajor(strainOf(first)) && levelOf(first) === 1
    && !natural && !(contest && contest[0] !== null && contest[0] <= 1)) return null;
  if (i === 3 && seq.length > 3
    && new Set(seq.slice(0, 4).map(strainOf).filter((t) => isSuit(t))).size === 4 && !after) {
    return null;
  }
  return s;
}

export function agreedTrump(seq: string[], natural = false,
  contest: Contest | null = null): string | null {
  const shown: [Set<string>, Set<string>] = [new Set(), new Set()];
  let agreed: string | null = null;
  for (let i = 0; i < seq.length; i++) {
    const s = shownSuit(seq, i, natural, contest);
    if (s === null) continue;
    const side = i % 2;
    if (shown[1 - side].has(s)) agreed = s;
    shown[side].add(s);
  }
  return agreed;
}

function answerAsk(ctx: Ctx): Decision | null {
  const seq = ctx.seq;
  if (seq.length < 2 || ctx.ours[ctx.ours.length - 1][0] !== ctx.pd) return null;
  const h = ctx.h;
  const last = seq[seq.length - 1];
  const prior = seq.slice(0, -1);
  let trump = agreedTrump(prior, ctx.natural, ctx.contest);
  if (last === '4NT' && trump && !quantitative(prior)) {
    const t = trump as Suit;
    const lastCall = ctx.calls[ctx.calls.length - 1];
    const interfered = ctx.calls.length > 0 && lastCall[0] !== ctx.me && lastCall[0] !== ctx.pd
      && lastCall[1] !== 'Pass';
    const keys = h.keycards(t);
    if (interfered) {
      if (keys % 3 === 0 && ctx.ok('X')) return ['X', 'DOPI: 0 or 3 keycards.'];
      if (keys % 3 === 1) return ['Pass', 'DOPI: 1 or 4 keycards.'];
      const call = ctx.cheapest(t, 5);
      if (call) return [call, 'DOPI: 2 or 5 keycards.'];
      return ['Pass', 'DOPI: no room.'];
    }
    const voids = SUITS.filter((s) => s !== t && h.len[s] === 0);
    if (voids.length && (keys === 2 || keys === 4) && ctx.ok('5NT')) {
      return ['5NT', 'Even keycards and a void. Artificial.'];
    }
    if (voids.length && (keys === 1 || keys === 3)) {
      const v = voids[0];
      const call = rankOf(`6${v}`) < rankOf(`6${t}`) ? `6${v}` : `6${t}`;
      if (ctx.ok(call)) return [call, 'Odd keycards and a void. Artificial.'];
    }
    if (keys === 0 || keys === 3) return ['5C', '0 or 3 keycards. Artificial.'];
    if (keys === 1 || keys === 4) return ['5D', '1 or 4 keycards. Artificial.'];
    if (h.has(t, 'Q')) return ['5S', '2 or 5 keycards, with the trump queen. Artificial.'];
    return ['5H', '2 or 5 keycards, no trump queen. Artificial.'];
  }
  if (prior.length >= 2 && (prior[prior.length - 1] === '5C' || prior[prior.length - 1] === '5D')
    && askedRkcb(prior.slice(0, -1), ctx.natural)) {
    trump = agreedTrump(prior.slice(0, -2), ctx.natural, ctx.contest);
    if (trump && last === queenAsk(prior[prior.length - 1], trump)) {
      if (h.has(trump as Suit, 'Q')) return ['5NT', 'Trump queen. Artificial.'];
      const call = ctx.cheapest(trump, 5);
      if (call) return [call, 'No trump queen.'];
      return ['Pass', 'No trump queen.'];
    }
  }
  if (prior.length >= 2 && last === '5NT' && askedRkcb(prior.slice(0, -1), ctx.natural)
    && ['5C', '5D', '5H', '5S'].includes(prior[prior.length - 1])) {
    trump = agreedTrump(prior.slice(0, -2), ctx.natural, ctx.contest);
    if (trump) {
      for (const s of SUITS) {
        const call = `6${s}`;
        if (s !== trump && h.has(s, 'K') && ctx.ok(call) && rankOf(call) < rankOf(`6${trump}`)) {
          return [call, `King of ${SYM[s]}.`];
        }
      }
      return [`6${trump}`, 'No side king to show.'];
    }
  }
  if (last === '4C' && isGerber(prior) && (ctx.weOpened && !ctx.theirs.length || ctx.ntOvercall)) return gerberAnswer(ctx);
  return null;
}

export function quantitative(prior: string[]): boolean {
  return prior.length > 0 && ['1NT', '2NT', '3NT'].includes(prior[prior.length - 1])
    && !prior.slice(-1).some((c) => isSuit(strainOf(c)));
}

function askedRkcb(prior: string[], natural = false): boolean {
  return prior.length > 0 && prior[prior.length - 1] === '4NT'
    && agreedTrump(prior.slice(0, -1), natural) !== null && !quantitative(prior.slice(0, -1));
}

function queenAsk(response: string, trump: string): string {
  const order = response === '5C' ? ['5D', '5H', '5S'] : ['5H', '5S'];
  for (const call of order) {
    if (strainOf(call) !== trump) return call;
  }
  return '5NT';
}

function isGerber(prior: string[]): boolean {
  return prior.length > 0 && (prior[prior.length - 1] === '1NT' || prior[prior.length - 1] === '2NT')
    && (prior.length === 1 || prior.length === 3);
}

function gerberAnswer(ctx: Ctx): Decision {
  const aces = ctx.h.aces();
  if (aces === 0 || aces === 4) return ['4D', '0 or 4 aces. Artificial.'];
  return ({ 1: ['4H', '1 ace. Artificial.'], 2: ['4S', '2 aces. Artificial.'],
    3: ['4NT', '3 aces.'] } as Record<number, Decision>)[aces];
}

/** When RHO bid over a keycard answer: the small slam if at most one keycard
 *  is missing and it is still biddable, else double; over any other answer the
 *  general branches decide over their bid. */
function afterMyAsk(ctx: Ctx): Decision | null {
  const seq = ctx.seq;
  if (seq.length < 2 || ctx.ours[ctx.ours.length - 1][0] !== ctx.pd) return null;
  const contested = levelOf(ctx.calls[ctx.calls.length - 1][1]) > 0;
  const h = ctx.h;
  const last = seq[seq.length - 1];
  const prior = seq.slice(0, -1);
  const myAsk = prior.length ? prior[prior.length - 1] : null;
  if (contested && !(myAsk === '4NT' && askedRkcb(prior, ctx.natural))) return null;
  if (myAsk === '4NT' && askedRkcb(prior, ctx.natural)) {
    const trump = agreedTrump(prior.slice(0, -1), ctx.natural, ctx.contest) as Suit;
    const mine = h.keycards(trump);
    const sets: Record<string, [number, number]> = {
      '5C': [0, 3], '5D': [1, 4], '5H': [2, 5], '5S': [2, 5], '5NT': [2, 4],
    };
    let options: [number, number] | undefined = sets[last];
    if (options === undefined && levelOf(last) === 6) options = [1, 3];
    if (options === undefined) return null;
    const theirs = mine + options[1] <= 5 && mine <= 1 ? options[1] : options[0];
    const missing = 5 - mine - theirs;
    const queen = h.has(trump, 'Q') || last === '5S';
    if (contested) {
      if (missing <= 1 && ctx.ok(`6${trump}`)) return [`6${trump}`, TO_PLAY];
      return ctx.ok('X') ? ['X', 'Penalty.'] : ['Pass', TO_PLAY];
    }
    if (missing >= 2) {
      const call = ctx.cheapest(trump, 5);
      return call ? [call, TO_PLAY] : ['Pass', TO_PLAY];
    }
    if (missing === 1 || levelOf(last) === 6) {
      const call = ctx.cheapest(trump, 6);
      if (call && levelOf(call) === 6) return [call, TO_PLAY];
      return ['Pass', TO_PLAY];
    }
    if ((last === '5C' || last === '5D') && !queen) {
      const ask = queenAsk(last, trump);
      if (ctx.ok(ask)) return [ask, 'Asks for the trump queen. Artificial.'];
    }
    if (ctx.ok('5NT') && h.judge >= 20) return ['5NT', 'All keycards present; asks for kings. Artificial.'];
    return [`6${trump}`, TO_PLAY];
  }
  if (prior.length >= 3 && (prior[prior.length - 2] === '5C' || prior[prior.length - 2] === '5D')
    && askedRkcb(prior.slice(0, -2), ctx.natural)) {
    const trump = agreedTrump(prior.slice(0, -3), ctx.natural, ctx.contest);
    if (trump && prior[prior.length - 1] === queenAsk(prior[prior.length - 2], trump)) {
      if (last === '5NT') return [h.judge >= 22 ? `7${trump}` : `6${trump}`, TO_PLAY];
      if (levelOf(last) === 5) return [`6${trump}`, TO_PLAY];
      return ['Pass', TO_PLAY];
    }
  }
  if (prior.length >= 3 && prior[prior.length - 1] === '5NT' && askedRkcb(prior.slice(0, -2), ctx.natural)) {
    const trump = agreedTrump(prior.slice(0, -3), ctx.natural, ctx.contest);
    if (trump && levelOf(last) === 6) {
      if (strainOf(last) !== trump && h.judge >= 20 && ctx.ok(`7${trump}`)) return [`7${trump}`, TO_PLAY];
      if (strainOf(last) === trump) return ['Pass', TO_PLAY];
      return [`6${trump}`, TO_PLAY];
    }
  }
  if (myAsk === '4C' && isGerber(prior.slice(0, -1)) && (ctx.weOpened && !ctx.theirs.length || ctx.ntOvercall)) {
    let theirs = ({ '4D': 0, '4H': 1, '4S': 2, '4NT': 3 } as Record<string, number>)[last];
    if (theirs === undefined) return null;
    const mine = h.aces();
    if (last === '4D' && mine === 0) theirs = 4;
    const missing = 4 - mine - theirs;
    if (missing >= 2) return ctx.ok('4NT') ? ['4NT', TO_PLAY] : ['5NT', TO_PLAY];
    if (missing === 1) return ['6NT', TO_PLAY];
    return h.judge >= 20 ? ['7NT', TO_PLAY] : ['6NT', TO_PLAY];
  }
  return null;
}

// ── Generic continuation ──────────────────────────────────────────────────────

/** 1M (their overcall) 2NT is natural, 11-12 HCP with a stopper in their
 *  suit (`respondOverInterference`), not Jacoby. Before 2026-11-02 the
 *  readers took it for Jacoby, so the opener "found" four-card support and a
 *  game force: P 1H (1S) 2NT P 4H with five hearts opposite a doubleton
 *  (user's item 20; 3NT made). After their double, 2NT stays Jordan. */
export const NATURAL_2NT = true;
export const NATURAL_2NT_MIN = 11;

/** We opened 1M, they bid (not doubled) over it, and our next call was
 *  partner's or my 2NT. */
function contested2nt(ctx: Ctx): boolean {
  if (!NATURAL_2NT || ctx.seq.length < 2 || ctx.seq[1] !== '2NT' || !ctx.weOpened) return false;
  const first = ctx.seq[0];
  if (levelOf(first) !== 1 || !isMajor(strainOf(first))) return false;
  const us = (w: Seat) => w === ctx.me || w === ctx.pd;
  const i0 = ctx.calls.findIndex(([w, c]) => c === first && w === ctx.ours[0][0]);
  const i1 = ctx.calls.findIndex(([w, c], k) => k > i0 && c === '2NT' && us(w));
  const theirs = ctx.calls.slice(i0 + 1, i1).filter(([w, c]) => !us(w) && parseBid(c) !== null)
    .map(([, c]) => c);
  // Not over their cuebid of our major (Michaels): there 2NT keeps its old
  // reading, which measured better (-0.02 and -0.04 a board with it natural).
  return theirs.length > 0 && !theirs.some((c) => strainOf(c) === strainOf(first));
}

/** Opener after 1M (their bid) 2NT (P): the invitation is accepted with
 *  NATURAL_2NT_ACCEPT+ HCP, in 4M with six, else 3NT; a minimum signs off in
 *  3M with six, else passes. Partner denied three-card support, which would
 *  have raised or cuebid. Over their bid, game with the values, else the
 *  fallback. Measured 2026-11-02 (BIDDING.md): passing every 2NT lost. */
export const NATURAL_2NT_ACCEPT = 14;

function answerNatural2nt(ctx: Ctx): Decision | null {
  const n = ctx.calls.length;
  if (!(ctx.iAmOpener() && ctx.seq.length === 2 && n >= 2 && ctx.calls[n - 2][0] === ctx.pd
    && contested2nt(ctx))) {
    return null;
  }
  const h = ctx.h;
  const m = strainOf(ctx.seq[0]) as Suit;
  if (ctx.calls[n - 1][1] !== 'Pass') {
    // They competed over the 2NT: game with the values, else the fallback.
    if (h.hcp < NATURAL_2NT_ACCEPT) return null;
    if (h.len[m] >= 6 && ctx.ok(`4${m}`)) return [`4${m}`, `6+ ${SYM[m]}, accepting. To play.`];
    return ctx.ok('3NT') ? ['3NT', 'Accepting. To play.'] : null;
  }
  if (h.hcp >= NATURAL_2NT_ACCEPT) {
    if (h.len[m] >= 6 && ctx.ok(`4${m}`)) return [`4${m}`, `6+ ${SYM[m]}, accepting. To play.`];
    if (ctx.ok('3NT')) return ['3NT', 'Accepting. To play.'];
    return null;
  }
  if (h.len[m] >= 6 && ctx.ok(`3${m}`)) return [`3${m}`, `6+ ${SYM[m]}, minimum. To play.`];
  return ['Pass', 'Minimum: no game.'];
}

function partnerMin(seq: string[], parity: number, natural = false): number {
  let best = 0;
  const first = seq[0];
  seq.forEach((call, i) => {
    if (i % 2 !== parity) return;
    if (i === 0) {
      best = Math.max(best, ({ '1NT': 15, '2NT': 20, '2C': 22 } as Record<string, number>)[call]
        ?? (levelOf(call) === 1 ? 11 : 5));
    } else if (i === 1) {
      const x = strainOf(first);
      if (levelOf(first) === 1 && isSuit(x)) {
        let v: number;
        if (call === '2NT' && isMajor(x)) v = natural ? NATURAL_2NT_MIN : 13;
        else if (levelOf(call) === 2 && isSuit(strainOf(call)) && strainOf(call) !== x
          && isTwoOverOne(x, strainOf(call))) v = 12;
        else if (call === `3${x}`) v = isMajor(x) ? 11 : 6;
        else v = 6;
        best = Math.max(best, v);
      } else if (first === '2C') {
        best = Math.max(best, call !== '2D' ? 8 : 0);
      }
    }
  });
  return best;
}

/** A cuebid raise of partner's suit counts the support its alert promises (3+,
 *  or `cueSupport` for responder's raise of our opening), not 4. See gib.py. */
export const CUE_RAISE_SUPPORT = true;

function shownLengths(seq: string[], parity: number, natural = false,
  contest: Contest | null = null): Record<Suit, number> {
  const lengths: Record<Suit, number> = { C: 0, D: 0, H: 0, S: 0 };
  for (let i = 0; i < seq.length; i++) {
    if (i % 2 !== parity) continue;
    const s = shownSuit(seq, i, natural, contest);
    if (s === null || !isSuit(s)) continue;
    let times = 0;
    for (let j = 0; j <= i; j++) {
      if (j % 2 === parity && shownSuit(seq, j, natural, contest) === s) times++;
    }
    let base = i === 0 && isMajor(s) ? 5 : 4;
    if (i === 0 && isMinor(s)) base = 3;
    if (CUE_RAISE_SUPPORT && contest && contest[1].has(i)) {
      // A cuebid raise promises what its alert says (see gib.py).
      base = i === 1 && contest[0] !== null ? cueSupport(s as Suit) : 3;
    }
    if (['2D', '2H', '2S'].includes(seq[i]) && i === 0) base = 6;
    if (levelOf(seq[i]) >= 3 && i === 0) base = 7;
    lengths[s] = Math.max(lengths[s], base + (times >= 2 ? 1 : 0));
  }
  return lengths;
}

/** A game-forcing auction is never passed below game (the user's board,
 *  2026-11-21: 1♥ 2♣ 2♥ 2NT, passed as if 2NT invited). Uncontested auctions
 *  only: a raise (1♥ 2♥ 3♣, a game try) is not one. */
export const GF_NO_PASS = true;
/** ...and responder, game forced with no fit and no long suit to show, bids
 *  2NT where it would have jumped to 3NT. */
export const GF_2NT = true;
/** In a game force with no fit, before the generic 2NT or 3NT: raise
 *  partner's twice-bid suit with two cards, or rebid my own six-card suit. */
export const GF_NO_FIT_SUITS = true;
export const GF_2NT_ALERT = 'No fit yet. Game forcing.';
/** ...but a minor both of us have bid may still be passed below game (1♦ 2♣ 2♦ 3♦). */
export const GF_MINOR_STOP = true;

/** Our strong 2♣ stays game forcing when they bid in (not after 2♣ 2♦ 2NT):
 *  a pass straight over their bid is forcing, and after partner's forcing
 *  pass we never pass below game (gib.py GF_2C_CONTESTED). */
export const GF_2C_CONTESTED = true;
export const GF_2C_PENALTY_LEN = 0;          // 4: penalty X with four trumps (measured worse)
export const GF_2C_NT = false;               // true: 3NT as the forced call (measured worse)
export const GF_2C_X_LAST = false;           // true: a "no clear bid" double as the last resort
export const GF_2C_FORCING_PASS = 'Pass over their bid: our 2♣ hand decides.';   // softened (the user, 12-08)
export const GF_2C_FORCED_X = 'Game forcing, no clear bid: penalty-oriented.';

function strong2cForced(ctx: Ctx): boolean {
  const seq = ctx.seq;
  if (!seq.length || seq[0] !== '2C' || !ctx.weOpened || ctx.natural) return false;
  const first = ctx.calls.find(([, c]) => c !== 'Pass');
  if (!first || first[1] !== '2C') return false;
  if (seq.length >= 3 && seq[0] === '2C' && seq[1] === '2D' && seq[2] === '2NT') return false;
  const hb = ctx.auction.highestBid;
  return hb !== null && hb[2] !== ctx.me && hb[2] !== ctx.pd && ctx.auction.doubled === 'None'
    && rankOf(ctx.current() as string) < rankOf('5C');
}

function strong2cContested(ctx: Ctx): Decision | null {
  if (!ctx.theirs.length || !strong2cForced(ctx)) return null;
  const lb = lastTheirBid(ctx) as string;
  const their = strainOf(lb);
  const n = ctx.calls.length;
  if (ctx.calls[n - 1][1] === lb) return ['Pass', GF_2C_FORCING_PASS];
  if (!(n >= 3 && ctx.calls[n - 1][1] === 'Pass' && ctx.calls[n - 2][0] === ctx.pd
        && ctx.calls[n - 2][1] === 'Pass' && ctx.calls[n - 3][1] === lb)) return null;
  const h = ctx.h;
  if (GF_2C_PENALTY_LEN && isSuit(their) && h.len[their as Suit] >= GF_2C_PENALTY_LEN && ctx.ok('X')) return ['X', `Penalty: ${GF_2C_PENALTY_LEN}+ cards in their suit. Game forcing.`];
  const forced = continuation(ctx);
  if (forced[0] !== 'Pass' && ctx.legal.includes(forced[0])
      && (strainOf(forced[0]) !== 'NT' || (GF_2C_NT && (!isSuit(their) || h.stopper(their as Suit))))
      && (forced[0] !== 'X' || GF_2C_X_LAST)) return forced;
  const order = [...SUITS].sort((a, b) => (h.len[b] - h.len[a]) || (SUITS.indexOf(b) - SUITS.indexOf(a)));
  for (const s of order) {
    if (s !== their && h.len[s] >= 5) {
      const call = ctx.cheapest(s, 1);
      if (call && levelOf(call) <= 5) return [call, natural(s)];
    }
  }
  if (GF_2C_NT && isSuit(their) && h.stopper(their as Suit) && ctx.ok('3NT')) return ['3NT', TO_PLAY];
  if (GF_2C_X_LAST && ctx.ok('X')) return ['X', GF_2C_FORCED_X];
  return null;
}

/** Is our uncontested auction game forcing, with our undoubled contract still
 *  below 3NT? `_forced_to_game` in gib.py. */
function forcedToGame(ctx: Ctx): boolean {
  const seq = ctx.seq;
  if (ctx.theirs.length || !ctx.weOpened || seq.length < 2 || ctx.natural) return false;
  if (strainOf(seq[1]) === strainOf(seq[0])) return false;   // a raise: 1♥ 2♥ 3♣ is a game try
  const hb = ctx.auction.highestBid;
  if (hb === null || (hb[2] !== ctx.me && hb[2] !== ctx.pd) || ctx.auction.doubled !== 'None') return false;
  const s = hb[1];
  if (GF_MINOR_STOP && isMinor(s) && new Set(ctx.ours.filter(([, c]) => strainOf(c) === s).map(([w]) => w)).size === 2) {
    return false;   // an agreed minor below game: the robots' stop (measured)
  }
  return rankOf(ctx.current() as string) < rankOf('3NT') && gameForced(seq, ctx);
}

function gameForced(seq: string[], ctx: Ctx): boolean {
  if (!seq.length) return false;
  if (OVERCALL_READ && !ctx.weOpened && (theirOpeningSuit(ctx) || OVER_1NT_2C)) return false;
  const first = seq[0];
  const x = strainOf(first);
  if (first === '2C') return !(seq.length > 2 && seq[1] === '2D' && seq[2] === '2NT');
  if (levelOf(first) === 1 && isSuit(x) && seq.length >= 2) {
    const r = seq[1];
    const rs = strainOf(r);
    const responder = ctx.ours[1][0];
    if (!ctx.passedHand(responder)) {
      if (r === '2NT' && isMajor(x) && !ctx.natural) return true;
      if (levelOf(r) === 2 && isSuit(rs) && rs !== x && (isTwoOverOne(x, rs) || idx(rs) > idx(x))) {
        return true;
      }
      if (isMajor(x) && isSplinter(x, r)) return true;
    }
    if (seq.length >= 4 && new Set(seq.slice(0, 4).map(strainOf).filter((t) => isSuit(t))).size === 4) {
      return true;
    }
    if (seq.length >= 3 && levelOf(seq[2]) === 3 && isSuit(strainOf(seq[2]))
      && strainOf(seq[2]) !== x && strainOf(seq[2]) !== rs) {
      return true;
    }
  }
  return false;
}

/** Our two-suited overcall (Unusual 2NT, Michaels), 8+ HCP and 5-5:
 *  advancer with 3+ in one of the suits and game values (judge + 8 >= 25)
 *  bids game in it instead of the cheapest preference (deal 163). */
export const TWO_SUITER_GAME = true;
/** Advancer jumps to game in partner's major with TWO_SUITER_BLAST or more
 *  cards of it, whatever the strength (the user's call, 2026-11-12). 0 is off. */
export const TWO_SUITER_BLAST: number = 6;

/** Advancer's game opposite our two-suiter on playing strength: judgement
 *  points, plus TWO_SUITER_FIT_CARD for each trump past three, plus
 *  SHORT_POINTS for a void or singleton outside trumps, with 4+ trumps
 *  (the user's board 12, 2026-11-19). null is off. See gib.py. */
export const TWO_SUITER_FIT_GAME: number | null = 21;
export const TWO_SUITER_FIT_GAME_MAJOR: number | null = 15;
export const TWO_SUITER_FIT_CARD = 3;

function twoSuiterFitPoints(h: Hand, trump: Suit): number {
  let short = 0;
  for (const s of SUITS) if (s !== trump) short = Math.max(short, SHORT_POINTS[h.len[s]] ?? 0);
  return h.judge + TWO_SUITER_FIT_CARD * (h.len[trump] - 3) + short;
}

function twoSuiterFitGame(h: Hand, choice: Suit, a: Suit, b: Suit | null): boolean {
  const need = isMajor(choice) ? TWO_SUITER_FIT_GAME_MAJOR : TWO_SUITER_FIT_GAME;
  return need !== null && (choice === a || choice === b) && h.len[choice] >= 4
    && twoSuiterFitPoints(h, choice) >= need;
}

function twoSuiterGameAlert(s: Suit): string {
  if (TWO_SUITER_BLAST) return `3+ ${SYM[s]}: game values or a long fit. To play.`;
  return `3+ ${SYM[s]}, game values. To play.`;
}
/** The two-suiter comes alive with extra shape (the user's board,
 *  2026-11-22: (1♥) 2♥ (3♥) P (P) passed on ♠AJ632 ♥T ♦- ♣AQT8653). Partner
 *  has only passed and they have outbid us: with TWO_SUITER_ALONE cards in
 *  the two suits (11 = 6-5), bid the longer, the higher on a tie, cheapest,
 *  never past 3 of a major or 4 of a minor. null is off. See gib.py. */
export const TWO_SUITER_ALONE: number | null = 11;
export const TWO_SUITER_ALONE_MAJOR_MAX = 3;
export const TWO_SUITER_ALONE_MINOR_MAX = 4;
/** ...and advancer bids game over the rebid with a real fit. Off passes. */
export const TWO_SUITER_ALONE_FIT = true;

function twoSuiterAloneSuits(ctx: Ctx): [Suit, Suit | null] | null {
  const mine = ctx.mine();
  if (!ctx.seq.length || ctx.weOpened || mine.length !== 1 || mine[0] !== ctx.seq[0]) return null;
  if (ctx.partners().length) return null;
  const hb = ctx.auction.highestBid;
  if (!hb || hb[2] === ctx.me || hb[2] === ctx.pd) return null;
  const opening = ctx.calls.find(([, c]) => c !== 'Pass')?.[1] ?? null;
  const two = twoSuitsShown(ctx, ctx.seq[0], opening);
  if (!two || overcallOver(ctx) === null) return null;
  return two;
}

function twoSuiterAloneMin(tieWinner: boolean): number {
  const t = TWO_SUITER_ALONE!;
  return tieWinner ? Math.max(6, Math.floor((t + 1) / 2)) : Math.max(6, Math.floor((t + 2) / 2));
}

function twoSuiterAlone(ctx: Ctx): Decision | null {
  const two = twoSuiterAloneSuits(ctx);
  if (!two) return null;
  const h = ctx.h;
  const a = two[0];
  const b = two[1] ?? maxBy(MINORS, (s) => [h.len[s], SUITS.indexOf(s)]);
  if (h.len[a] + h.len[b] < TWO_SUITER_ALONE!) return null;
  const s = maxBy([a, b], (x) => [h.len[x], SUITS.indexOf(x)]);
  const call = ctx.cheapest(s, 2);
  const cap = isMajor(s) ? TWO_SUITER_ALONE_MAJOR_MAX : TWO_SUITER_ALONE_MINOR_MAX;
  if (!call || levelOf(call) > cap) return null;
  const other = s === b ? a : b;
  const n = twoSuiterAloneMin(SUITS.indexOf(s) > SUITS.indexOf(other));
  return [call, `${n}+ ${SYM[s]}, extra shape. Competing.`];
}

function afterTwoSuiterAlone(ctx: Ctx): Decision | null {
  const partners = ctx.partners();
  if (ctx.weOpened || ctx.mine().length || partners.length !== 2) return null;
  const opening = ctx.calls.find(([, c]) => c !== 'Pass')?.[1] ?? null;
  const two = twoSuitsShown(ctx, partners[0], opening);
  const s = strainOf(partners[1]);
  if (!two || overcallOver(ctx) === null || !isSuit(s)) return null;
  if (s !== two[0] && s !== two[1] && !(two[1] === null && MINORS.includes(s))) return null;
  if (TWO_SUITER_ALONE_FIT) {
    const both: [Suit, Suit] = two[1] === null ? [two[0], s] : [two[0], two[1]];
    const other = both.find((x) => x !== s) ?? null;
    const order = isMajor(s) ? [s, other] : [other, s];
    for (const t of order) {
      if (t === null) continue;
      const game = `${isMajor(t) ? 4 : 5}${t}`;
      if (twoSuiterFitGame(ctx.h, t, both[0], both[1]) && ctx.ok(game)) {
        return [game, `4+ ${SYM[t]}, a fit for partner's two suits. To play.`];
      }
    }
  }
  return ['Pass', "Partner's rebid stands."];
}

/** Our side's artificial calls are read for what they show, never as the
 *  suit they name (the user, 2026-11-22). See gib.py and ai.ts readsAs. */
export const ARTIFICIAL_READ = true;
/** ...but a bid of a suit they showed only by a double stays natural (1♦ 1♥ X 2♠). */
export const DOUBLE_SHOWN_NATURAL = true;

/** P P 1M P 2♣ by a passed hand: Drury, support for the major. */
function ourDrury(ctx: Ctx): boolean {
  const seq = ctx.seq;
  if (seq.length < 2 || (seq[0] !== '1H' && seq[0] !== '1S') || seq[1] !== '2C' || !ctx.weOpened) return false;
  const k = ctx.calls.findIndex(([w, c]) => c === '2C' && (w === ctx.me || w === ctx.pd));
  return ctx.passedHand(ctx.calls[k][0]);
}

/** ...and the later rounds read it as two suits, not as a 2NT opening
 *  whose next bids are Stayman and transfers. */
export const TWO_SUITER_READ = true;

/** The suits our first call showed, when it was a two-suited overcall
 *  straight over their one-level opening. */
export function ourTwoSuiter(ctx: Ctx): [Suit, Suit | null] | null {
  const i = overcallOver(ctx);
  if (i === null) return null;
  return twoSuitsShown(ctx, ctx.seq[0], ctx.calls[i][1]);
}

/** Overcaller (parity 0): 5 in each shown suit, 6 once rebid, 4 in a new
 *  suit. Advancer: 3 in the suit preferred, 5 in a suit of their own. */
/** Our natural two-level overcall, (1x) 2y, is 5+ y and 10-17 HCP. The later
 *  rounds read it as an opening: (1♦) 2♣ as a strong 2♣, game forcing, so
 *  on deal 67 South bid 3NT on 10 HCP over their 2NT and went six down; and
 *  2♦/2♥/2♠ as a weak two. The opening's forcing rules apply only when we
 *  opened. */
export const OVERCALL_READ = true;

/** ...and so is our overcall in the pass-out seat, (1x) P (P) 2y. Read as
 *  an opening, the balancing 2♣ was a strong 2♣ (22+), so North, a passed
 *  hand with 10 HCP, bid 3NT after 1♦ P P 2♣ X 3♣ P P 3♦ (the user's deal,
 *  2026-10-30). Its floor is the overcall's less BALANCE_DISCOUNT. */
export const BALANCE_READ = true;
/** ...and every other reading of our auction (`shownSuit`: `forcing`,
 *  `agreedTrump`, the keycard asks, the LoTT) takes a natural 2♣ overcall,
 *  direct or balancing, as clubs, not as a strong 2♣ with its 2♦ waiting
 *  reply and 2NT rebid. `owns` still reads it as GIB's. See gib.py. */
export const NATURAL_2C = true;
/** Our 2♣ over their 1NT, direct or after P P, is Cappelletti's one-suiter
 *  (10+), not a strong 2♣: neither game forcing nor 22+. See gib.py. */
export const OVER_1NT_2C = true;

/** The index of their opening when our first call came straight over it
 *  or, with BALANCE_READ, in the pass-out seat after it; else null. */
function overcallOver(ctx: Ctx): number | null {
  if (ctx.weOpened || !ctx.seq.length) return null;
  const i = ctx.calls.findIndex(([, c]) => c !== 'Pass');
  if (i < 0) return null;
  let j = -1;
  for (let k = i + 1; k < ctx.calls.length; k++) {
    if (ctx.calls[k][1] !== 'Pass') { j = k; break; }
  }
  if (j < 0 || ctx.calls[j][1] !== ctx.seq[0] || (ctx.calls[j][0] !== ctx.me && ctx.calls[j][0] !== ctx.pd)) {
    return null;
  }
  if (j === i + 1 || (BALANCE_READ && j === i + 3)) return i;
  return null;
}

/** Did our first call come in the pass-out seat over their opening? */
function balancedIn(ctx: Ctx): boolean {
  const i = overcallOver(ctx);
  return i !== null && i + 1 < ctx.calls.length && ctx.calls[i + 1][1] === 'Pass';
}

/** Their opening's suit, when they opened at the one level in a suit. */
function theirOpeningSuit(ctx: Ctx): Suit | null {
  const first = ctx.calls.find(([, c]) => c !== 'Pass');
  if (ctx.weOpened || !first || levelOf(first[1]) !== 1) return null;
  const s = strainOf(first[1]);
  return isSuit(s) ? s : null;
}

/** [y, null] when our first call was a natural, non-jump two-level suit
 *  overcall straight over their one-level opening. */
function ourTwoLevelOvercall(ctx: Ctx): [Suit, Suit | null] | null {
  const i = overcallOver(ctx);
  if (i === null) return overcallAfterResponse(ctx);
  const opening = ctx.calls[i][1], call = ctx.seq[0];
  const y = strainOf(call);
  if (!theirOpeningSuit(ctx) || levelOf(call) !== 2 || !isSuit(y)
    || y === strainOf(opening) || rankOf(`1${y}`) > rankOf(opening)) {
    return null;
  }
  return [y, null];
}

/** ...and so is a natural two-level overcall after they respond, (1♦) P (1♥)
 *  2♣, the usual fourth-seat overcall. See gib.py. */
export const OVERCALL_AFTER_RESPONSE = true;

/** [y, null] when our first call was a natural, non-jump two-level bid of a
 *  suit they haven't bid, after their one-level opening and response. */
function overcallAfterResponse(ctx: Ctx): [Suit, Suit | null] | null {
  if (!OVERCALL_AFTER_RESPONSE || ctx.weOpened || !ctx.seq.length || !theirOpeningSuit(ctx)) return null;
  const j = ctx.calls.findIndex(([w, c]) => (w === ctx.me || w === ctx.pd) && c !== 'Pass');
  const before = ctx.calls.slice(0, j).map(([, c]) => c).filter((c) => c !== 'Pass');
  const call = ctx.seq[0];
  const y = strainOf(call);
  if (delayedMinor(ctx.me, ctx.pd, ctx.calls, j)) return [y as Suit, null];
  if (before.length < 2 || before.some((c) => levelOf(c) === 0) || levelOf(call) !== 2
    || !isSuit(y) || before.some((c) => strainOf(c) === y)
    || rankOf(`1${y}`) > rankOf(before[before.length - 1])) {
    return null;
  }
  return [y, null];
}

/** (1m) P (1x) P (1y) 2m: having passed over their minor opening, a later
 *  bid of that minor at the two level is natural (the user's call,
 *  2026-11-01). Michaels is the immediate cue bid only. */
export const DELAYED_MINOR = true;

/** Is our first bid, `calls[j]`, the two-level bid of their opening minor,
 *  after its bidder passed over the opening and they bid on? */
function delayedMinor(me: Seat, pd: Seat, calls: Rec[], j: number): boolean {
  if (!DELAYED_MINOR) return false;
  const us = (w: Seat) => w === me || w === pd;
  const [who, call] = calls[j];
  const i = calls.findIndex(([, c]) => c !== 'Pass');
  if (i < 0 || us(calls[i][0])) return false;
  const opening = calls[i][1];
  const m = strainOf(opening);
  const theirs = calls.slice(i, j).map(([, c]) => c).filter((c) => c !== 'Pass');
  return levelOf(opening) === 1 && isMinor(m) && call === `2${m}`
    && calls.slice(i + 1, j).some(([w]) => w === who)
    && calls.slice(0, j).every(([w, c]) => !us(w) || c === 'Pass')
    && theirs.length >= 2 && theirs.filter((c) => strainOf(c) === m).length === 1
    && theirs.every((c) => levelOf(c) === 1);
}

/** Bid their opening minor, naturally, now that it can't be Michaels. */
function delayedMinorBid(ctx: Ctx): Decision | null {
  const h = ctx.h;
  const first = ctx.calls.find(([, c]) => c !== 'Pass')?.[1] ?? null;
  const m = strainOf(first);
  if (!DELAYED_MINOR || !isMinor(m) || !ctx.ok(`2${m}`)) return null;
  if (!(h.len[m] >= 6 && h.goodSuit(m) && OVERCALL_2[0] <= h.hcp && h.hcp <= OVERCALL_2[1])) return null;
  const probe: Rec[] = [...ctx.calls, [ctx.me, `2${m}`]];
  if (!delayedMinor(ctx.me, ctx.pd, probe, probe.length - 1)) return null;
  return [`2${m}`, `6+ ${SYM[m]}, ${OVERCALL_2[0]}-${OVERCALL_2[1]} HCP. Natural.`];
}

function twoSuiterLengths(seq: string[], parity: number, two: [Suit, Suit | null]): Record<Suit, number> {
  const lengths: Record<Suit, number> = { C: 0, D: 0, H: 0, S: 0 };
  const shown = two.filter((t): t is Suit => t !== null);
  for (let i = parity; i < seq.length; i += 2) {
    const s = strainOf(seq[i]);
    if (parity === 0) {
      if (i === 0) {
        for (const t of shown) lengths[t] = 5;
      } else if (isSuit(s) && shown.includes(s)) {
        lengths[s] = 6;
      } else if (isSuit(s)) {
        lengths[s] = Math.max(lengths[s], 4);
      }
    } else if (isSuit(s)) {
      lengths[s] = Math.max(lengths[s], shown.includes(s) ? 3 : 5);
    }
  }
  return lengths;
}

/** When THEY hold the contract at 3NT or the four level, it is not our game
 *  reached: double for penalty if our side has shown game values (bid
 *  game, a game-forcing auction, or judge + partner's minimum >= GAME),
 *  else pass. Before, the robots passed it as "Game reached". */
export const THEIR_CONTRACT_DOUBLE = true;
const OVER_THEIRS = 'Their contract; nothing more to show.';
/** ...and our side bidding to the four level counts as those values. */
export const VALUES_AT_FOUR = true;

export function isGameBid(call: string): boolean {
  const st = strainOf(call);
  return call === '3NT' || (levelOf(call) >= 4 && (st === 'H' || st === 'S' || st === 'NT'))
    || (levelOf(call) >= 5 && (st === 'C' || st === 'D'));
}

/** Count the fit (the user's call, 2026-10-22). Here tricks follow the trumps
 *  the partnership holds together, about 0.8 a card, against 0.12 a
 *  judgement point: on the library an 8-card fit makes game 18% of the time,
 *  a 10-card fit 51%. Once a fit is known, game is judged on judgement points
 *  plus FIT_POINTS for each trump the two hands are known to hold past
 *  FIT_BASE, minus as many for each trump short of it, plus VOID_POINTS for a
 *  side void in a hand with three or more trumps. Only where a call is
 *  judged, never in a range a call shows. Head to head it pays by stopping
 *  short on 8- and 9-card fits: a FIT_BASE of 8, which only adds, lost
 *  1.5-2.0 points a board (t = -3.4 to -4.3). */
export const FIT_COUNT = true;
const FIT_POINTS = 3;
const FIT_BASE = 10;
const VOID_POINTS = 3;

/** Judgement points the known fit in `trump` is worth to this hand. */
function fitBonus(h: Hand, trump: string | null, partnerLen: number): number {
  if (!FIT_COUNT || !isSuit(trump) || !partnerLen) return 0;
  let bonus = FIT_POINTS * (h.len[trump] + partnerLen - FIT_BASE);
  if (h.len[trump] >= 3 && SUITS.some((s) => s !== trump && h.len[s] === 0)) bonus += VOID_POINTS;
  return bonus;
}

/** The Law of Total Tricks in competition (the user's call, 2026-10-22):
 *  when they hold the contract and we would pass, bid our fit to the level
 *  of the trumps we hold together (8 trumps the two level, 9 the three,
 *  10 the four), never past LOTT_MAX. In this game the law is close to
 *  exact: a fit of 8, 9 and 10 takes 8.3, 9.0 and 9.9 tricks on the library.
 *  A raise of partner's suit keeps to GIB's free raise, LOTT_RAISE HCP, so
 *  it reads as the raise GIB's own branches make (a weaker or a stronger
 *  hand bidding it would make their "6+" or "6-9 HCP" untrue); a hand
 *  rebidding its own suit needs only to have bid it. */
export const LOTT = true;
export const LOTT_MAX = 5;
const LOTT_RAISE = [6, 9];
export const LOTT_ALERT = 'Competing to the level of our fit.';
/** ...and below LOTT_RAISE, a raise with 3+ trumps and a side singleton or
 *  void (the user's call: a weak raise is fine with distribution). GIB's free
 *  raises, the same call in the same auctions, then read COMPETITIVE_RAISE
 *  instead of quoting HCP, so one alert stays true of both. */
export const LOTT_SHORT = true;

/** One level past the LoTT over their three level when the deal has big
 *  fits on both sides (championship study, 2026-10-29). See gib.py. */
export const LOTT_TOTAL: number | null = 18;
export const LOTT_TOTAL_ALERT = 'Competing: both sides have a fit.';
export const LOTT_TOTAL_HCP = 6;

/** Have both opponents bid `s` naturally? */
/** The pass-out seat with an inferred eight-card fit (board 140, 2026-11-17). See gib.py. */
export const LOTT_BALANCE = true;
export const LOTT_BALANCE_HCP = 10;

function balanceThree(ctx: Ctx, s: Suit, n: number, mine: boolean): boolean {
  return LOTT_BALANCE && mine && n === 8 && ctx.h.len[s] >= 5
    && ctx.h.hcp >= LOTT_BALANCE_HCP && ctx.calls.length >= 2
    && ctx.calls.slice(-2).every(([, c]) => c === 'Pass');
}

function theyRaised(ctx: Ctx, s: Suit): boolean {
  return new Set(ctx.theirs.filter(([, c]) => strainOf(c) === s).map(([w]) => w)).size === 2;
}

function totalBonus(ctx: Ctx, n: number): number {
  const hb = ctx.auction.highestBid!;
  if (LOTT_TOTAL === null || hb[0] !== 3 || !isSuit(hb[1]) || !theyRaised(ctx, hb[1] as Suit)) return 0;
  if (ctx.h.hcp < LOTT_TOTAL_HCP) return 0;
  const k = ctx.h.len[hb[1] as Suit];
  return n + 8 + (k <= 1 ? 1 : 0) + (k === 0 ? 1 : 0) >= LOTT_TOTAL ? 1 : 0;
}

export function raiseAlert(x: Suit, text: string): string {
  return LOTT && LOTT_SHORT ? `3+ ${SYM[x]}, competitive.` : text;
}

/** Opener after 1x .. 1y (z), z no higher than 2♥: exactly three of y is the
 *  support double, so a raise of y shows four (2026-11-04). See gib.py. */
export const SUPPORT_X_RAISE_ALERT = true;

export function supportXRaise(calls: readonly (readonly [Seat, string])[], player: Seat, s: string): boolean {
  if (!SUPPORT_X_RAISE_ALERT || calls.length === 0) return false;
  const pd = PARTNERS[player];
  const ours = calls.filter(([w, c]) => (w === player || w === pd) && c !== 'Pass');
  const [lastWho, last] = calls[calls.length - 1];
  return !(ours.length !== 2 || ours[0][0] !== player || ours[1][0] !== pd
    || levelOf(ours[0][1]) !== 1 || !isSuit(strainOf(ours[0][1]))
    || levelOf(ours[1][1]) !== 1 || strainOf(ours[1][1]) !== s
    || lastWho === player || lastWho === pd
    || !((levelOf(last) && rankOf(last) <= rankOf('2H'))
      || (SUPPORT_XX && last === 'X'
        && calls.filter(([w, c]) => w !== player && w !== pd && c !== 'Pass').length === 1)));
}

// Opener's 1NT after 1x P P 1y, their natural one-level balance: 18-19 HCP,
// balanced, y stopped (the user's rule, 2026-12-22). HCP, as REBID_2NT.
export const BALANCED_AFTER_BALANCE = true;

function balancedAfterBalance(ctx: Ctx): Decision | null {
  if (!BALANCED_AFTER_BALANCE || !ctx.iAmOpener()) return null;
  const i = ctx.calls.findIndex(([, c]) => c !== 'Pass');
  if (i < 0 || ctx.calls[i][0] !== ctx.me || ctx.calls.length !== i + 4) return null;
  const [[, c0], [, c1], [, c2], [w3, c3]] = ctx.calls.slice(i);
  const y = strainOf(c3);
  if (levelOf(c0) !== 1 || c1 !== 'Pass' || c2 !== 'Pass' || w3 === ctx.pd
    || levelOf(c3) !== 1 || !isSuit(y) || theirArtificial(ctx, i + 3)) {
    return null;
  }
  const h = ctx.h;
  if (h.balanced && REBID_2NT[0] <= h.hcp && h.hcp <= REBID_2NT[1] && h.stopper(y)
    && ctx.ok('1NT')) {
    return ['1NT', `${REBID_2NT[0]}-${REBID_2NT[1]} HCP, balanced, ${SYM[y]} stopper.`];
  }
  return null;
}

/** Support redouble (the user's board, 2026-11-04): after 1x (P) 1y (X),
 *  opener redoubles with exactly three of y, so a raise of y shows four and
 *  any other call denies three. Responder answers it as a support double.
 *  See gib.py. */
export const SUPPORT_XX = true;

function supportRedouble(ctx: Ctx): Decision | null {
  const seq = ctx.seq;
  if (!SUPPORT_XX || !ctx.iAmOpener() || seq.length !== 2
    || levelOf(seq[0]) !== 1 || levelOf(seq[1]) !== 1
    || ctx.theirs.length !== 1 || ctx.theirs[0][1] !== 'X'
    || ctx.calls[ctx.calls.length - 1][1] !== 'X' || ctx.ours[1][0] !== ctx.pd) {
    return null;
  }
  const y = strainOf(seq[1]);
  if (isSuit(y) && isSuit(strainOf(seq[0])) && ctx.h.len[y] === 3 && ctx.ok('XX')) {
    return ['XX', `Support redouble: exactly 3 ${SYM[y]}.`];
  }
  return null;
}

/** ...and when they bid over it and partner passes (no five, SUPPORT_X_FREE),
 *  the fit is seven cards: opener with three and a minimum passes too.
 *  'xx' after the support redouble only, 'both' after the double too. */
export const SUPPORT_X_PASS: 'xx' | 'both' | null = 'xx';
export const SUPPORT_X_PASS_HCP = 15;

function afterSupportPass(ctx: Ctx): Decision | null {
  const seq = ctx.seq;
  if (!SUPPORT_X_PASS || !SUPPORT_X_FREE || !ctx.iAmOpener() || seq.length !== 3
    || !(seq[2] === 'XX' || (SUPPORT_X_PASS === 'both' && seq[2] === 'X'))
    || levelOf(seq[0]) !== 1 || levelOf(seq[1]) !== 1 || ctx.ours[2][0] !== ctx.me) {
    return null;
  }
  const y = strainOf(seq[1]);
  let at = -1;
  ctx.calls.forEach(([w, c], i) => { if (w === ctx.me && c === seq[2]) at = i; });
  const after = ctx.calls.slice(at + 1);
  if (!isSuit(y) || after.length !== 3 || !levelOf(after[0][1])
    || after[1][1] !== 'Pass' || after[2][1] !== 'Pass'
    || ctx.h.len[y] !== 3 || ctx.h.hcp >= SUPPORT_X_PASS_HCP) {
    return null;
  }
  return ['Pass', `No fifth ${SYM[y]} opposite.`];
}

export function supportXRaiseAlert(s: Suit): string {
  return `4+ ${SYM[s]} support.`;
}

/** A cuebid raise (our bid in their suit after the other partner bid a suit)
 *  shows 3+ of that suit to the LoTT, both for the partner who cuebid and for
 *  the one who reads it (2026-10-24, deal 338). See gib.py. */
export const CUE_RAISE_FIT = true;

/** The suit our call i raised by cuebidding their suit, or null. */
const cueRaise = onceFor((ctx, i: number): Suit | null => {
  if (!CUE_RAISE_FIT) return null;
  const [who, call] = ctx.ours[i];
  if (!theirSuits(ctx).includes(strainOf(call) as Suit)) return null;
  for (let j = i - 1; j >= 0; j--) {
    if (ctx.ours[j][0] !== who) {
      const s = shownSuit(ctx.seq, j, ctx.natural, ctx.contest);
      return s !== null && (SUITS as readonly string[]).includes(s) && !theirSuits(ctx).includes(s as Suit)
        ? s as Suit : null;
    }
  }
  return null;
});

/** The fewest cards in `s` partner's natural bids have shown. */
const partnerLength = onceFor((ctx, s: Suit): number => {
  if (theirSuits(ctx).includes(s)) return 0;
  let n = 0;
  let mineFirst: number | null = null;
  const u = UNUSUAL_CUE_REPLY ? unusualCues(ctx) : null;
  for (let i = 0; i < ctx.ours.length; i++) {
    const [who, call] = ctx.ours[i];
    if (u && i === 1 && (u[1] as string[]).includes(strainOf(call) as string) && (levelOf(call) === 3 || cueSpotNew(ctx))) {
      // Responder's cuebid over their Unusual 2NT shows no clubs or
      // diamonds: a limit raise of ours, or five of the fourth suit.
      const limit = strainOf(call) === limitCueSuit(ctx, u[1]);
      if (who !== ctx.me && s === (limit ? u[0] : u[2])) n = Math.max(n, limit ? 3 : 5);
      continue;
    }
    if (who !== ctx.me && cueRaise(ctx, i) === s) {
      n = Math.max(n, 3);
      continue;
    }
    if (shownSuit(ctx.seq, i, ctx.natural, ctx.contest) !== s) continue;
    if (who === ctx.me) {
      if (mineFirst === null) mineFirst = i;
      continue;
    }
    if (n) n += 1;                       // partner bid it again
    else if (mineFirst !== null) n = minorRaiseFour(ctx.seq, i) ? 4 : 3;  // a raise of my suit
    else if (i === 0) {
      const lvl = levelOf(call);
      if (ctx.weOpened) n = lvl === 1 ? (isMajor(s) ? 5 : 3) : lvl === 2 ? 6 : 7;
      else n = jump(ctx, i) ? 6 : 5;    // an overcall
    } else n = 4;                        // a new suit
  }
  return n;
});

/** Was our side's call i a jump over the bid before it? */
function jump(ctx: Ctx, i: number): boolean {
  const [who, call] = ctx.ours[i];
  const at = ctx.calls.findIndex(([w, c]) => w === who && c === call);
  const before = ctx.calls.slice(0, at).map(([, c]) => c).filter((c) => levelOf(c));
  if (!before.length) return false;
  const s = strainOf(call);
  let need = 1;
  while (rankOf(`${need}${s}`) <= rankOf(before[before.length - 1])) need++;
  return levelOf(call) > need;
}

/** Raise partner's pre-empt over their overcall with a strong hand (the
 *  user's board, 2026-11-21: 2♥ (2♠) P on 15 HCP and ♥AKJ). True lets the
 *  LoTT raise a pre-empt on any strength above LOTT_RAISE. See gib.py. */
export const RAISE_PREEMPT_STRONG = true;
/** ...and game in partner's weak-two major on 3+ trumps and this many
 *  judgement points, as `preempt` bids it uncontested. null is off. */
export const WEAK_TWO_GAME_JUDGE: number | null = null;

/** Is partner's pre-empt our side's only call, with their suit bid over it
 *  and my first call to come? */
function partnerPreempted(ctx: Ctx): boolean {
  if (!ctx.weOpened || !ctx.seq.length || ctx.ours.length !== 1 || ctx.ours[0][0] !== ctx.pd) return false;
  const first = ctx.seq[0];
  const lvl = levelOf(first);
  const x = strainOf(first);
  if (!isSuit(x) || !(lvl === 3 || (lvl === 2 && x !== 'C'))) return false;
  const at = ctx.calls.findIndex(([w, c]) => w === ctx.ours[0][0] && c === ctx.ours[0][1]);
  if (ctx.calls.slice(at + 1).some(([w]) => w === ctx.me)) return false;
  const hb = ctx.auction.highestBid;
  return !!hb && hb[2] !== ctx.me && hb[2] !== ctx.pd && ctx.auction.doubled === 'None';
}

function raisePreemptStrong(ctx: Ctx, s: Suit): boolean {
  return RAISE_PREEMPT_STRONG && ctx.h.hcp > LOTT_RAISE[1] && ctx.h.len[s] >= 3
    && partnerPreempted(ctx) && strainOf(ctx.seq[0]) === s;
}

/** Game in partner's weak-two major over their overcall (WEAK_TWO_GAME_JUDGE). */
function weakTwoGame(ctx: Ctx): Decision | null {
  if (WEAK_TWO_GAME_JUDGE === null || !RAISE_PREEMPT_STRONG || !partnerPreempted(ctx)) return null;
  const x = strainOf(ctx.seq[0]);
  if (levelOf(ctx.seq[0]) !== 2 || !isMajor(x) || ctx.h.len[x as Suit] < 3
    || ctx.h.judge < WEAK_TWO_GAME_JUDGE || !ctx.ok(`4${x}`)) return null;
  return [`4${x}`, jamText(x as Suit)];
}

function totalTricks(ctx: Ctx, decision: Decision | null): Decision | null {
  if (!LOTT || !ctx.theirs.length || (decision && decision[0] !== 'Pass')) return null;
  const hb = ctx.auction.highestBid;
  if (!hb || hb[2] === ctx.me || hb[2] === ctx.pd || ctx.auction.doubled !== 'None') return null;
  let best: [number[], string, boolean] | null = null;
  for (const s of SUITS) {
    const p = partnerLength(ctx, s);
    const n = ctx.h.len[s] + p;
    if (!p || n < 8) continue;
    const mine = ctx.ours.some(([w], i) => w === ctx.me
      && (shownSuit(ctx.seq, i, ctx.natural, ctx.contest) === s || cueRaise(ctx, i) === s));
    const weak = LOTT_SHORT && ctx.h.hcp < LOTT_RAISE[0] && ctx.h.len[s] >= 3
      && ctx.h.short(s).length > 0;
    if (!mine && !weak && !(LOTT_RAISE[0] <= ctx.h.hcp && ctx.h.hcp <= LOTT_RAISE[1])
      && !raisePreemptStrong(ctx, s)) continue;
    const call = ctx.cheapest(s, 1);
    if (call === null || levelOf(call) > Math.min(n - 6 + totalBonus(ctx, n) + (balanceThree(ctx, s, n, mine) ? 1 : 0), LOTT_MAX)) continue;
    const extra = balanceThree(ctx, s, n, mine) ? 1 : 0;
    const key = [n, isMajor(s) ? 1 : 0, idx(s)];
    if (best === null || cmpTuple(key, best[0]) > 0) best = [key, call, levelOf(call) > n - 6 + extra];
  }
  if (best === null) return null;
  const s = strainOf(best[1]) as Suit;
  const mine = ctx.ours.some(([w], i) => w === ctx.me
    && (shownSuit(ctx.seq, i, ctx.natural, ctx.contest) === s || cueRaise(ctx, i) === s));
  const alert = best[2] ? LOTT_TOTAL_ALERT : LOTT_ALERT;
  if (!mine && supportXRaise(ctx.calls, ctx.me, s)) return [best[1], supportXRaiseAlert(s)];
  if (!mine && ctx.h.len[s] >= 3) return [best[1], raiseAlert(s, alert)];
  return [best[1], alert];
}

/** Jam to game on a ten-card fit (the user's call, 2026-10-28). When
 *  partner's opening is the only bid our side has made, my first call is game
 *  in it if my length and partner's shown length make JAM_FIT: over any call
 *  of theirs, and over a pass too after a pre-empt; five of a minor too. See gib.py. */
export const JAM_GAME = true;
export const JAM_FIT = 10;
export const JAM_OPENINGS = [1, 2, 3, 4];
export const JAM_OVER_BIDS = true;
export const JAM_UNCONTESTED = true;
export const JAM_MINORS = true;
/** The user's choice: both partners may compete again after the jam. */
export const JAM_NEVER_AGAIN = false;
const jamText = (x: Suit) => `Game in ${SYM[x]}: to make or to jam the auction.`;

/** The index of `player`'s weak jump overcall, as `defend` makes one: a
 *  single jump in a new suit to the two or three level, over their one-level
 *  suit opening, the only bid before it, and not in the pass-out seat. null
 *  when the player made no such call. See gib.py. */
export function weakJumpOvercall(player: Seat, calls: [Seat, string][]): number | null {
  const first = calls.findIndex(([, c]) => c !== 'Pass');
  if (first < 0 || calls[first][0] === player || calls[first][0] === PARTNERS[player]) return null;
  const opening = parseBid(calls[first][1]);
  if (!opening || opening[0] !== 1 || !isSuit(opening[1])) return null;
  let at = -1;
  for (let i = first + 1; i < calls.length; i++) if (calls[i][1] !== 'Pass') { at = i; break; }
  if (at < 0 || calls[at][0] !== player || at - first === 3) return null;
  const bid = parseBid(calls[at][1]);
  if (!bid || !isSuit(bid[1]) || bid[1] === opening[1] || bid[0] > 3) return null;
  const cheapest = SUITS.indexOf(bid[1] as Suit) > SUITS.indexOf(opening[1] as Suit) ? 1 : 2;
  return bid[0] === cheapest + 1 ? at : null;
}

/** Jam over partner's weak jump overcall (the user's board, 2026-11-01):
 *  with a ten-card fit my first call is game, at the vulnerabilities
 *  JAM_WJO_VUL names: 'fav', 'white', 'any', or null for off. See gib.py. */
export const JAM_WJO_VUL: 'fav' | 'white' | 'any' | null = 'white';

function jamWjoOk(ctx: Ctx): boolean {
  if (JAM_WJO_VUL === null || weakJumpOvercall(ctx.pd, ctx.calls) === null) return false;
  const v = ctx.auction.vulnerability;
  const ns = ctx.me === 'North' || ctx.me === 'South';
  const we = v === 'Both' || v === (ns ? 'N/S' : 'E/W');
  const they = v === 'Both' || v === (ns ? 'E/W' : 'N/S');
  return { fav: !we && they, white: !we, any: true }[JAM_WJO_VUL];
}

/** Jam over partner's simple major overcall (the user's training deal 30,
 *  2026-11-04): with five-card support my first call is game, at the
 *  vulnerabilities JAM_OVERCALL_VUL names: 'white', 'any', or null for off.
 *  See gib.py. */
export const JAM_OVERCALL_VUL: 'white' | 'any' | null = 'any';

function jamOvercallOk(ctx: Ctx): boolean {
  if (JAM_OVERCALL_VUL === null || ctx.weOpened || ctx.ours.length !== 1 || ctx.ours[0][0] !== ctx.pd) return false;
  const x = strainOf(ctx.seq[0]);
  if (!isMajor(x) || jump(ctx, 0)) return false;
  const first = ctx.calls.findIndex(([, c]) => c !== 'Pass');
  if (strainOf(ctx.calls[first][1]) === x) return false;
  const at = ctx.calls.findIndex(([w, c]) => w === ctx.ours[0][0] && c === ctx.ours[0][1]);
  if (ctx.calls.slice(first + 1, at).some(([w, c]) => c !== 'Pass' && w !== ctx.me && w !== ctx.pd
    && w !== ctx.calls[first][0])) return false;   // partner's call came after both of them bid
  const v = ctx.auction.vulnerability;
  const we = v === 'Both' || v === (ctx.me === 'North' || ctx.me === 'South' ? 'N/S' : 'E/W');
  return { white: !we, any: true }[JAM_OVERCALL_VUL];
}

/** The game call partner's opening asks of my first call, or null. */
function jamSpot(ctx: Ctx): string | null {
  if (!JAM_GAME || ctx.iAmOpener() || ctx.seq.length !== 1) return null;
  if (!ctx.weOpened && !jamWjoOk(ctx) && !jamOvercallOk(ctx)) return null;
  const at = ctx.calls.findIndex(([w, c]) => w === ctx.ours[0][0] && c === ctx.ours[0][1]);
  if (ctx.calls.slice(at + 1).some(([w]) => w === ctx.me)) return null;   // now or never
  const x = strainOf(ctx.seq[0]);
  if (!isSuit(x) || !JAM_OPENINGS.includes(levelOf(ctx.seq[0])) || ctx.seq[0] === '2C'
    || (isMinor(x) && !JAM_MINORS)) return null;
  if (!ctx.theirs.length && (!JAM_UNCONTESTED || levelOf(ctx.seq[0]) === 1)) return null;
  if (FOURTH_SEAT_RAISE && ctx.weOpened && fourthSeatTwo(ctx)) return null; // sound, not a pre-empt
  if (!JAM_OVER_BIDS && ctx.theirs.some(([, c]) => c !== 'X')) return null;
  const game = isMajor(x) ? `4${x}` : `5${x}`;
  return ctx.ok(game) ? game : null;
}

function jamGame(ctx: Ctx): Decision | null {
  const game = jamSpot(ctx);
  if (game === null) return null;
  const x = strainOf(game) as Suit;
  return ctx.h.len[x] + partnerLength(ctx, x) >= JAM_FIT ? [game, jamText(x)] : null;
}

/** After the jump to game in the jam seat the contract is placed: the
 *  pre-empter passes over what they bid next. With JAM_NEVER_AGAIN both of us
 *  pass whatever they bid, for the rest of the auction. */
const afterJam = once((ctx: Ctx): Decision | null => {
  if (!JAM_GAME || ctx.seq.length < 2 || !ctx.legal.length) return null;
  if (!JAM_NEVER_AGAIN && (!ctx.iAmOpener() || ctx.seq.length !== 2)) return null;
  const jammer = ctx.ours[1][0];
  if (ctx.ours[0][0] === jammer) return null;
  const at = ctx.calls.findIndex(([w, c]) => w === jammer && c === ctx.ours[1][1]);
  const before = new Ctx(jammer, [], replay(ctx.auction, at));
  if (ctx.seq[1] !== jamSpot(before)) return null;
  const lott = jamOpenerLott(ctx);
  if (lott) return lott;
  return ['Pass', JAM_NEVER_AGAIN ? 'The contract is placed.' : 'Partner placed the contract.'];
});

/** After partner's jump to game in my one-level major and their bid, the
 *  opener counts the fit by total tricks (2026-12-01). See gib.py. */
export const JAM_OPENER_LOTT = true;

function jamOpenerLott(ctx: Ctx): Decision | null {
  if (!JAM_OPENER_LOTT || !ctx.iAmOpener() || ctx.seq.length !== 2) return null;
  const x = strainOf(ctx.seq[0]);
  if (!isMajor(x) || levelOf(ctx.seq[0]) !== 1 || ctx.seq[1] !== `4${x}`) return null;
  const [who, last] = ctx.calls[ctx.calls.length - 1];
  if (!parseBid(last) || who === ctx.pd) return null;
  const total = ctx.h.len[x as Suit] + Math.max(4, partnerLength(ctx, x as Suit));
  const call = ctx.cheapest(x, 4);
  if (call && levelOf(call) <= Math.min(LOTT_MAX, total - 6)) return [call, LOTT_ALERT];
  return null;
}

function replay(auction: AuctionState, n: number): AuctionState {
  return auction.replay(n);
}

/** Any branch's game bid in the jam seat reads the jam's alert, so the same
 *  call in the same auction says the same thing whoever holds it. */
export function jamAlert(player: Seat, cards: Card[], auction: AuctionState,
  decision: Decision): Decision {
  if (JAM_GAME && decision[0] === jamSpot(new Ctx(player, cards, auction))) {
    return [decision[0], jamText(strainOf(decision[0]) as Suit)];
  }
  return decision;
}

/** A major game, not 3NT, on a known eight-card major fit (the user's call,
 *  2026-10-23): instead of bidding 3NT, or passing partner's 3NT, bid 4M when
 *  my length and what partner's bids have shown (a natural notrump bid shows
 *  two) make eight. A fit both of us have bid is left alone: 1M-2M-3NT is
 *  already a choice of games (roadmap 3.7). See gib.py. */
export const MAJOR_OVER_3NT = true;

function majorOverNotrump(ctx: Ctx, decision: Decision | null): Decision | null {
  if (!MAJOR_OVER_3NT || decision === null) return null;
  const hb = ctx.auction.highestBid;
  const standing = decision[0] === 'Pass' && !!hb && hb[0] === 3 && hb[1] === 'NT'
    && hb[2] === ctx.pd && ctx.auction.doubled === 'None';
  if (decision[0] !== '3NT' && !standing) return null;
  let best: [number, Suit] | null = null;
  const opened = ntOvercallOpening(ctx);
  for (const s of MAJORS) {
    if (agreed(ctx, s) || s === opened) continue;    // their suit: it splits badly
    const nt = ntLength(ctx);
    const n = ctx.h.len[s] + (transferred(ctx, s) ? nt : (partnerLength(ctx, s) || nt));
    if (n >= 8 && ctx.ok(`4${s}`) && (best === null || n > best[0])) best = [n, s];
  }
  if (best === null) return null;
  return [`4${best[1]}`, TO_PLAY];
}

/** Bid the fit, not notrump (the Fable review, finding 4, 2026-11-12): where
 *  a rule is about to bid 3NT "To play" (FIT_OVER_3NT) or 2NT (FIT_OVER_2NT)
 *  and the auction has shown an eight-card fit, bid that suit at the same
 *  level or one lower (FIT_NT_MAX_DOWN levels). Never higher. On for 3NT
 *  (the user, 2026-11-12); 2NT measured flat and stays off. See gib.py. */
export const FIT_OVER_3NT = true;
export const FIT_OVER_2NT = false;
export const FIT_NT_MAX_DOWN = 1;
/** Not in our notrump system (our 1NT/2NT, or 2C-2D-2NT): there the two- and
 *  three-level calls are Stayman and transfers. And partner's New Minor
 *  Forcing shows no length in the minor. The Opus review, 2026-11-12. */
export const FIT_NT_GUARDS = true;

/** Is our call i responder's New Minor Forcing (1x 1M 1NT 2m)? */
function newMinorForcing(seq: string[], i: number): boolean {
  return i === 3 && seq.length > 3 && levelOf(seq[0]) === 1 && isSuit(strainOf(seq[0]))
    && levelOf(seq[1]) === 1 && MAJORS.includes(strainOf(seq[1]) as Suit) && seq[2] === '1NT'
    && seq[3] === (strainOf(seq[0]) === 'C' ? '2D' : '2C');
}

function inNotrumpSystem(ctx: Ctx): boolean {
  const seq = ctx.seq;
  return seq.length > 0 && (seq[0] === '1NT' || seq[0] === '2NT' || ctx.ntOvercall
    || (seq[0] === '2C' && seq[1] === '2D' && seq[2] === '2NT' && !ctx.natural));
}

function fitOverNotrump(ctx: Ctx, decision: Decision | null): Decision | null {
  if (decision === null || (decision[0] !== '3NT' && decision[0] !== '2NT')) return null;
  if (decision[0] === '3NT' && (!FIT_OVER_3NT || decision[1] !== TO_PLAY)) return null;
  if (decision[0] === '2NT' && !FIT_OVER_2NT) return null;
  if (decision[1].includes('rtificial') || ctx.auction.doubled !== 'None') return null;
  if (FIT_NT_GUARDS && inNotrumpSystem(ctx)) return null;
  let nmf: string | null = null;
  if (FIT_NT_GUARDS) {
    const at = ctx.ours.findIndex(([w], i) => w === ctx.pd && newMinorForcing(ctx.seq, i));
    if (at >= 0) nmf = strainOf(ctx.ours[at][1]);
  }
  const lvl = levelOf(decision[0]);
  const theirs = theirSuits(ctx);
  let best: [[number, number, number], string] | null = null;
  for (const s of SUITS) {
    if (theirs.includes(s)) continue;
    const nt = ntLength(ctx);
    const shown = s === nmf ? 0 : (partnerLength(ctx, s) || 0);
    const n = ctx.h.len[s] + (transferred(ctx, s) ? nt : shown);
    if (n < 8) continue;
    for (let l = Math.max(1, lvl - FIT_NT_MAX_DOWN); l <= lvl; l++) {
      const call = `${l}${s}`;
      if (ctx.ok(call)) {
        const key: [number, number, number] = [n, MAJORS.includes(s) ? 1 : 0, -l];
        if (best === null || key[0] > best[0][0] || (key[0] === best[0][0]
          && (key[1] > best[0][1] || (key[1] === best[0][1] && key[2] > best[0][2])))) {
          best = [key, call];
        }
        break;
      }
    }
  }
  if (best === null) return null;
  return [best[1], TO_PLAY];
}

/** No 3NT on a minor fit with a suit nobody has stopped (the user's deal,
 *  2026-11-12: 1♦ 1♥ 1♠ 3♦ 3NT on ♠KQJ9 ♥A94 ♦AQT85 ♣4, -100 with 5♦ cold).
 *  Where a rule is about to bid 3NT "To play", the auction has shown an
 *  eight-card minor fit, and I hold MINOR_SHORT or fewer cards in a suit
 *  partner hasn't shown, bid five of the minor instead, or
 *  (MINOR_NO_3NT_PASS) pass partner's three of it where the auction is not
 *  game forcing. See gib.py. */
export const MINOR_NO_3NT = true;
export const MINOR_NO_3NT_PASS = true;
export const MINOR_NO_3NT_LEVEL = 5;
export const MINOR_SHORT = 1;

function minorNotNotrump(ctx: Ctx, decision: Decision | null): Decision | null {
  if (!MINOR_NO_3NT || decision === null || decision[0] !== '3NT' || decision[1] !== TO_PLAY) return null;
  if (ctx.auction.doubled !== 'None' || inNotrumpSystem(ctx)) return null;
  const theirs = theirSuits(ctx);
  let best: [number, Suit] | null = null;
  for (const m of MINORS) {
    if (theirs.includes(m)) continue;
    const shown = partnerLength(ctx, m);
    const n = ctx.h.len[m] + shown;
    if (shown && n >= 8 && (best === null || n > best[0])) best = [n, m];
  }
  if (best === null) return null;
  const m = best[1];
  const mine = new Set<string | null>();
  ctx.ours.forEach(([w], i) => { if (w === ctx.me) mine.add(shownSuit(ctx.seq, i, ctx.natural, ctx.contest)); });
  const short = SUITS.filter((s) => s !== m && ctx.h.len[s] <= MINOR_SHORT
    && !partnerLength(ctx, s) && !mine.has(s));
  if (short.length === 0) return null;
  const hb = ctx.auction.highestBid;
  if (MINOR_NO_3NT_PASS && hb && hb[0] === 3 && hb[1] === m && hb[2] === ctx.pd
    && !gameForced(ctx.seq, ctx)) {
    return ['Pass', 'Declining the invitation.'];
  }
  const call = ctx.cheapest(m, MINOR_NO_3NT_LEVEL);
  if (call && levelOf(call) <= 5) return [call, TO_PLAY];
  return null;
}

/** The minor-suit game bar by fit length (study, 2026-11-28). See gib.py. */
export const GAME_MINOR_8: number | null = 38;
export const GAME_MINOR_9: number | null = null;
export const GAME_MINOR_10: number | null = null;
export const GAME_MINOR_DOWN = true;
export const GAME_MINOR_DOWN_OVERCALL: boolean | null = false;
export const GAME_MINOR_NT_FIT: number | null = null;
/** The user's 4m invitation on a 9- or 10-card minor fit (2026-11-28). See gib.py. */
export const MINOR_INVITE_9: number | null = null;
export const MINOR_INVITE_10: number | null = null;
export const MINOR_INVITE_EXTRA = 3;
export const MINOR_INVITE_CONTESTED = true;
export const MINOR_INVITE_ALERT = 'Invitational to five.';

/** [fit length, minor] of our longest known 8+ minor fit; null if none, or
 *  if a major fit of 8+ is known. */
function ourMinorFit(ctx: Ctx): [number, Suit] | null {
  const theirs = theirSuits(ctx);
  const lens: Record<string, number> = {};
  for (const s of SUITS) lens[s] = ctx.h.len[s] + partnerLength(ctx, s);
  if (MINOR_REBID_READ_FIVE && ctx.weOpened && ctx.opener === ctx.pd) {
    const x = strainOf(ctx.seq[0]) as Suit;
    const rebids = ctx.ours.slice(1).filter(([w, c]) => w === ctx.pd && strainOf(c) === x);
    if (MINORS.includes(x) && levelOf(ctx.seq[0]) === 1 && rebids.length && partnerLength(ctx, x) < 5) {
      lens[x] = ctx.h.len[x] + 5;   // 1m then 2m: five or six, never four
    }
  }
  const len = (s: Suit) => lens[s];
  if (MAJORS.some((s) => len(s) >= 8 && partnerLength(ctx, s))) return null;
  let best: [number, Suit] | null = null;
  for (const m of MINORS) {
    if (theirs.includes(m) || !partnerLength(ctx, m) || len(m) < 8) continue;
    if (best === null || len(m) > best[0]) best = [len(m), m];
  }
  return best;
}

function myParity(ctx: Ctx): number {
  if (ctx.weOpened) return ctx.iAmOpener() ? 0 : 1;
  return ctx.ours.length && ctx.ours[0][0] === ctx.me ? 0 : 1;
}

/** A suit bid that does not show its suit, or new minor forcing (which
 *  `shownSuit` reads as natural): the fit reading is not trusted. */
function ownsArtificial(ctx: Ctx): boolean {
  const seq = ctx.seq;
  if (seq.length >= 4 && levelOf(seq[0]) === 1 && SUITS.includes(strainOf(seq[0]) as Suit)
    && levelOf(seq[1]) === 1 && SUITS.includes(strainOf(seq[1]) as Suit) && seq[2] === '1NT'
    && seq[3] === (seq[0] === '1C' ? '2D' : '2C')) return true;
  return seq.some((c, i) => SUITS.includes(strainOf(c) as Suit)
    && shownSuit(seq, i, ctx.natural, ctx.contest) !== strainOf(c));
}

/** Four of our minor, invitational, where a rule would stop below it. */
function minorInvite(ctx: Ctx, decision: Decision, n: number, m: Suit): Decision | null {
  const lo = n === 9 ? MINOR_INVITE_9 : n >= 10 ? MINOR_INVITE_10 : null;
  if (lo === null || (ctx.theirs.length && !MINOR_INVITE_CONTESTED)) return null;
  const [call, alert] = decision;
  const hb = ctx.auction.highestBid;
  if (hb && hb[2] !== ctx.me && hb[2] !== ctx.pd) return null;
  const four = `4${m}`;
  const cur = ctx.current();
  if (!ctx.ok(four) || (cur !== null && rankOf(cur) >= rankOf('3NT'))) return null;
  const a = alert.toLowerCase();
  if (a.includes('forcing') || a.includes('artificial')) return null;
  if (!(call === 'Pass' || (strainOf(call) === m && levelOf(call) < 4))) return null;
  if (ctx.h.judge + partnerMin(ctx.seq, 1 - myParity(ctx), ctx.natural) < lo) return null;
  return [four, MINOR_INVITE_ALERT];
}

/** Partner's 4m raised our minor partscore: five with a maximum. */
function minorInviteAnswer(ctx: Ctx): Decision | null {
  if (MINOR_INVITE_9 === null && MINOR_INVITE_10 === null) return null;
  if (ctx.seq.length < 2 || ctx.ours[ctx.ours.length - 1][0] !== ctx.pd || ctx.auction.doubled !== 'None') return null;
  if (ctx.theirs.length && !MINOR_INVITE_CONTESTED) return null;   // their bids leave our 4m natural
  const last = ctx.seq[ctx.seq.length - 1];
  const m = strainOf(last) as Suit;
  if (levelOf(last) !== 4 || !MINORS.includes(m) || !ctx.h.len[m]) return null;
  if (!ctx.seq.slice(0, -1).some((c) => strainOf(c) === m && levelOf(c) < 4)) return null;
  let at = -1;
  ctx.calls.forEach(([w, c], k) => { if (w === ctx.pd && c === last) at = k; });
  const before = ctx.calls.slice(0, at).filter(([, c]) => c !== 'Pass' && c !== 'X' && c !== 'XX');
  if (!before.length) return null;
  const [bw, bc] = before[before.length - 1];
  if ((bw !== ctx.me && bw !== ctx.pd) || rankOf(bc) >= rankOf('3NT')) return null;
  if (inNotrumpSystem(ctx) || ownsArtificial(ctx)) return null;
  if (ctx.h.judge - partnerMin(ctx.seq, myParity(ctx), ctx.natural) >= MINOR_INVITE_EXTRA && ctx.ok(`5${m}`)) {
    return [`5${m}`, TO_PLAY];
  }
  return ['Pass', 'Declining the invitation.'];
}

function minorGameBar(ctx: Ctx, decision: Decision | null): Decision | null {
  const bars: Record<number, number | null> = { 8: GAME_MINOR_8, 9: GAME_MINOR_9, 10: GAME_MINOR_10 };
  if (decision === null || (Object.values(bars).every((b) => b === null) && GAME_MINOR_NT_FIT === null
    && MINOR_INVITE_9 === null && MINOR_INVITE_10 === null)) return null;
  if (ctx.auction.doubled !== 'None' || inNotrumpSystem(ctx) || ownsArtificial(ctx)) return null;
  if (MINOR_SHOW_SHORT && minorShortAnswer(ctx)) return null;   // the shortness exchange has judged game
  const fit = ourMinorFit(ctx);
  if (fit === null) return null;
  const [n, m] = fit;
  const [call, alert] = decision;
  const five = `5${m}`;
  const hb = ctx.auction.highestBid;
  const oursHigh = !hb || hb[2] === ctx.me || hb[2] === ctx.pd;
  if (GAME_MINOR_NT_FIT !== null && n >= GAME_MINOR_NT_FIT && call === '3NT'
    && alert === TO_PLAY && ctx.ok(five)) return [five, TO_PLAY];
  const invite = minorInvite(ctx, decision, n, m);
  if (invite) return invite;
  const bar = bars[Math.min(n, 10)];
  if (bar === null) return null;
  const est = ctx.h.judge + partnerMin(ctx.seq, 1 - myParity(ctx), ctx.natural);
  const cur = ctx.current();
  const below = cur === null || rankOf(cur) < rankOf('3NT') || (strainOf(cur) === m && levelOf(cur) < 5);
  if (est >= bar && oursHigh && below && ctx.ok(five)) {
    const a = alert.toLowerCase();
    const low = a.includes('forcing') || a.includes('artificial');
    if (!low && (call === 'Pass' || (strainOf(call) === m && levelOf(call) < 5))) return [five, TO_PLAY];
  }
  const keep = !ctx.weOpened && (GAME_MINOR_DOWN_OVERCALL === null
    || (GAME_MINOR_DOWN_OVERCALL === false && call === '3NT'));
  if (GAME_MINOR_DOWN && est < bar && alert === TO_PLAY && (call === '3NT' || call === five)
    && !keep && !gameForced(ctx.seq, ctx)) {
    const ps = ctx.partners();
    const last = ps.length ? ps[ps.length - 1] : null;
    if (last && strainOf(last) === m && hb && hb[2] === ctx.pd) return ['Pass', 'No game.'];
    const lowCall = ctx.cheapest(m);
    if (lowCall && levelOf(lowCall) <= 4) return [lowCall, natural(m)];
  }
  return null;
}

/** Have both of us bid `s` naturally? */
function agreed(ctx: Ctx, s: Suit): boolean {
  return [ctx.me, ctx.pd].every((who) => ctx.ours.some(([w, c], i) =>
    w === who && strainOf(c) === s && shownSuit(ctx.seq, i, ctx.natural, ctx.contest) === s));
}

/** Did I show `s` with a transfer? Then partner's bid of it completed the
 *  transfer and shows no length of its own. */
function transferred(ctx: Ctx, s: Suit): boolean {
  return ctx.ours.some(([w, c], i) => w === ctx.me && shownSuit(ctx.seq, i, ctx.natural, ctx.contest) === s && strainOf(c) !== s);
}

/** Partner's natural notrump bid shows a balanced hand: 2+ in every suit. */
function ntLength(ctx: Ctx): number {
  return ctx.ours.some(([w, c]) => w === ctx.pd && strainOf(c) === 'NT') ? 2 : 0;
}

function overTheirContract(ctx: Ctx, values: boolean): Decision {
  if (values && ctx.ok('X')) return ['X', 'Penalty: our side has the values for game.'];
  return ['Pass', OVER_THEIRS];
}

function continuation(ctx: Ctx): Decision {
  const seq = ctx.seq;
  const h = ctx.h;
  let meParity = ctx.iAmOpener() ? 0 : 1;
  if (!ctx.weOpened) meParity = ctx.ours.length && ctx.ours[0][0] === ctx.me ? 0 : 1;
  const pParity = 1 - meParity;
  let pmin = partnerMin(seq, pParity, ctx.natural);
  let plen = shownLengths(seq, pParity, ctx.natural, ctx.contest);
  let mylen = shownLengths(seq, meParity, ctx.natural, ctx.contest);
  let trump = agreedTrump(seq, ctx.natural, ctx.contest);
  let two = TWO_SUITER_READ ? ourTwoSuiter(ctx) : null;
  let shows = TWO_SUITED_MIN;
  if (!two && OVERCALL_READ) {
    two = ourTwoLevelOvercall(ctx);
    shows = OVERCALL_2[0] - (BALANCE && balancedIn(ctx) ? BALANCE_DISCOUNT : 0);
  }
  if (two) {
    pmin = pParity === 0 ? shows : 0;
    plen = twoSuiterLengths(seq, pParity, two);
    mylen = twoSuiterLengths(seq, meParity, two);
    const p2 = plen, m2 = mylen;
    trump = SUITS.find((s) => p2[s] && m2[s] && p2[s] + m2[s] >= 8) ?? null;
  } else if (OVER_1NT_2C && !ctx.weOpened && seq[0] === '2C') {
    pmin = pParity === 0 ? OVERCALL_2[0] : 0;     // (1NT) 2♣: Cappelletti
  } else if (FOURTH_SEAT_FLOOR && ctx.weOpened && pParity === 0 && fourthSeatTwo(ctx)) {
    pmin = Math.max(pmin, FOURTH_SEAT[0]);        // P P P 2x: sound, not weak
  }
  let comb = h.judge + pmin;
  const gf = gameForced(seq, ctx) && !two;
  const current = ctx.current();
  const curRank = current ? rankOf(current) : -1;
  const partners = ctx.partners();
  const partnerLast = partners.length ? partners[partners.length - 1] : null;

  const fits: Suit[] = SUITS.filter((s) => plen[s] && plen[s] + h.len[s] >= 8);
  if (isSuit(trump) && !fits.includes(trump)) fits.push(trump);
  let fit: Suit | null = null;
  if (fits.length) fit = maxBy(fits, (s) => [isMajor(s) ? 1 : 0, plen[s] + h.len[s], idx(s)]);

  if (partnerLast && levelOf(partnerLast) >= 6) return ['Pass', 'Partner placed the contract.'];
  const hb = ctx.auction.highestBid;
  const theirsHold = THEIR_CONTRACT_DOUBLE && !!hb && hb[2] !== ctx.me && hb[2] !== ctx.pd;
  const values = gf || comb >= GAME || seq.some((c) => isGameBid(c))
    || (VALUES_AT_FOUR && seq.some((c) => levelOf(c) >= 4));
  if (fit) {
    if (trump === fit && comb >= SLAM && ctx.ok('4NT') && curRank < rankOf('4NT') && !seq.includes('4NT')) {
      return ['4NT', `Keycard Blackwood for ${SYM[fit]}. Artificial.`];
    }
    comb += fitBonus(h, fit, plen[fit]);
    if (isMajor(fit)) {
      if (comb >= GAME_MAJOR || gf) {
        if (curRank >= rankOf(`4${fit}`)) {
          if (theirsHold) return overTheirContract(ctx, values);
          return ['Pass', 'Game reached.'];
        }
        return [`4${fit}`, TO_PLAY];
      }
      const call = ctx.cheapest(fit, 2);
      if (comb >= GAME_MAJOR - 2 && call && levelOf(call) <= 3) return [call, natural(fit)];
      if (partnerLast && strainOf(partnerLast) === fit) return ['Pass', 'No game.'];
      if (call && levelOf(call) <= 2) return [call, natural(fit)];
      return ['Pass', 'No game.'];
    }
    if (comb >= GAME || gf) {
      if (curRank < rankOf('3NT') && h.balanced) return ['3NT', TO_PLAY];
      if (comb >= 29 && curRank < rankOf(`5${fit}`)) return [`5${fit}`, TO_PLAY];
      if (curRank < rankOf('3NT')) return ['3NT', TO_PLAY];
      if (theirsHold) return overTheirContract(ctx, values);
      return ['Pass', 'Game reached.'];
    }
    if (partnerLast && strainOf(partnerLast) === fit) return ['Pass', 'No game.'];
    const call = ctx.cheapest(fit, 2);
    if (call && levelOf(call) <= 3) return [call, natural(fit)];
    return ['Pass', 'No game.'];
  }

  if ((current && levelOf(current) >= 4) || current === '3NT') {
    if (theirsHold) return overTheirContract(ctx, values);
    return ['Pass', 'Game reached.'];
  }
  if (gf || comb >= GAME) {
    for (const s of SUITS) {
      if (h.len[s] >= 6 && !mylen[s]) {
        const call = ctx.cheapest(s, 2);
        if (call && rankOf(call) < rankOf('3NT')) return [call, natural(s)];
      }
    }
    if (GF_NO_FIT_SUITS && gf && !majorOverNotrump(ctx, ['3NT', TO_PLAY])) {
      for (const s of SUITS) {   // partner bid it twice, so 6+, and I have two
        if (ctx.partners().filter((c) => strainOf(c) === s).length >= 2 && h.len[s] >= 2
            && !mylen[s]) {
          const major = MAJORS.includes(s);
          const call = ctx.cheapest(s, major ? 4 : 3);
          if (call && levelOf(call) <= (major ? 4 : 3)) {
            return [call, major ? TO_PLAY : `Support for partner's rebid ${SYM[s]}. Game forcing.`];
          }
        }
      }
      for (const s of SUITS) {   // my own suit, six cards: rebid it
        if (h.len[s] >= 6 && mylen[s]) {
          const call = ctx.cheapest(s, 2);
          if (call && rankOf(call) < rankOf('3NT')) return [call, `6+ ${SYM[s]}. Game forcing.`];
        }
      }
    }
    if (GF_2NT && gf && ctx.ok('2NT') && forcedToGame(ctx)
      && !majorOverNotrump(ctx, ['3NT', TO_PLAY])) return ['2NT', GF_2NT_ALERT];
    if (ctx.ok('3NT')) return ['3NT', TO_PLAY];
    return ['Pass', 'Game reached.'];
  }
  if (partnerLast && forcing(ctx, partnerLast)) {
    // Never their suit: a natural bid there reads as a cuebid. And never
    // a three-card suit (the user's rule, 2026-10-29): pass instead.
    const ts = theirSuits(ctx);
    const unbid = SUITS.filter((x) => !ts.includes(x));
    const s = h.longest(unbid.length ? unbid : SUITS);
    const call = ctx.cheapest(s, 1);
    if (call && levelOf(call) <= 3 && h.len[s] >= FORCED_SUIT_MIN) return [call, natural(s)];
  }
  const run = misfitRun(ctx, mylen);
  if (run) return run;
  return ['Pass', 'No game.'];
}

/** Partner's natural suit is doubled for penalty, I am short in it and hold
 *  MISFIT_RUN or more cards of a suit I bid myself: run back to my suit,
 *  never past the four level (gib.py has the deal). null is off. */
export const MISFIT_RUN: number | null = 7;

function misfitRun(ctx: Ctx, mylen: Record<Suit, number>): Decision | null {
  if (!MISFIT_RUN) return null;
  const hb = ctx.auction.highestBid;
  if (!hb || hb[2] !== ctx.pd || ctx.auction.doubled !== 'X' || !isSuit(hb[1])) return null;
  if (ctx.h.len[hb[1]] > 2) return null;
  let k = -1;
  ctx.ours.forEach(([w], i) => { if (w === ctx.pd) k = i; });
  if (shownSuit(ctx.seq, k, ctx.natural, ctx.contest) !== hb[1]) return null; // partner's bid was artificial
  const order = [...SUITS].sort((a, b) => ctx.h.len[b] - ctx.h.len[a]);
  for (const s of order) {
    if (s !== hb[1] && mylen[s] && ctx.h.len[s] >= MISFIT_RUN) {
      const call = ctx.cheapest(s, 2);
      if (call && levelOf(call) <= 4) return [call, `${MISFIT_RUN}+ ${SYM[s]}, misfit: running from the double.`];
    }
  }
  return null;
}

/** The fewest cards a forced natural bid of my longest unbid suit needs. */
export const FORCED_SUIT_MIN = 4;

/** Is partner's last call, `call`, an artificial suit bid? Read at
 *  partner's own place in our auction, not at its end. See gib.py. */
function forcing(ctx: Ctx, call: string): boolean {
  const seq = ctx.seq;
  let i = -1;
  ctx.ours.forEach(([w], k) => { if (w === ctx.pd) i = k; });
  return shownSuit(seq, i, ctx.natural, ctx.contest) === null && isSuit(strainOf(call));
}

// ── Contested auctions ────────────────────────────────────────────────────────

// Partner bid two suits and I have not bid: with as many cards in the first
// suit as in the second, or more, go back to the first at the same level
// (the user's call, 2026-11-21, on a training board: (2♠) 3♥ (4♠) P (P) 5♦
// (X) passed out on ♠9 ♥9873 ♦A ♣KQ98743, -500, with four hearts opposite
// five). The first suit is the longer or as long, so equal length goes back
// too. There was no rule here: `advance` read only partner's first call,
// so the second suit was never seen. Only the same level, never a level
// higher: a preference that raises the contract is a decision this rule
// does not make. Partner opened one of a suit or overcalled at the three
// level or lower, and neither suit is theirs. BACK_TO_FIRST_DOUBLED takes
// it over their double of the second suit too.
export const BACK_TO_FIRST = true;
export const BACK_TO_FIRST_DOUBLED = true;

function backToFirstSuit(ctx: Ctx): Decision | null {
  if (!BACK_TO_FIRST || ctx.mine().length) return null;
  const seq = ctx.seq;
  if (seq.length !== 2 || ctx.ours[0][0] !== ctx.pd || ctx.ours[1][0] !== ctx.pd) return null;
  const a = strainOf(seq[0]), b = strainOf(seq[1]);
  if (!isSuit(a) || !isSuit(b) || a === b) return null;
  if (shownSuit(seq, 0) !== a || shownSuit(seq, 1) !== b) return null;
  if (levelOf(seq[0]) > (ctx.weOpened ? 1 : 3)) return null;
  const theirs = new Set(ctx.theirs.map(([, c]) => strainOf(c)));
  if (theirs.has(a) || theirs.has(b)) return null;
  const hb = ctx.auction.highestBid;
  if (!hb || hb[2] !== ctx.pd || hb[1] !== b || ctx.auction.doubled === 'XX') return null;
  if (ctx.auction.doubled === 'X' && !BACK_TO_FIRST_DOUBLED) return null;
  if (!prefersFirst(ctx.h, a, b, isMajor(a) || !ctx.weOpened)) return null;
  const call = `${hb[0]}${a}`;
  if (!ctx.ok(call)) return null;
  return [call, `Preference to ${SYM[a]}, partner's first suit.`];
}

function contested(ctx: Ctx): Decision | null {
  const seq = ctx.seq;
  if (ctx.weOpened && seq.length && ['1NT', '2NT', '2C'].includes(seq[0])
    && ctx.theirs.every(([, c]) => c === 'X')) {
    if (seq.length === 1 && seq[0] !== '2C' && ctx.iAmOpener()) {
      // 1NT-(X)-Pass-(Pass): partner left it in. Systems on were read
      // as responder's, and the opener bid Stayman (training board 25).
      return ['Pass', 'Partner left it in.'];
    }
    return uncontested(ctx);
  }
  // They only doubled our artificial bids for the lead: systems on.
  if (LEAD_DOUBLE_SYSTEMS_ON && ctx.weOpened && onlyLeadDoubles(ctx)) return uncontested(ctx);
  // (1x)-1NT and they pass: systems on, as over our 1NT opening.
  if (ctx.ntOvercall) return notrump(ctx, 0);
  if (ctx.weOpened) return weOpenedContested(ctx);
  return theyOpened(ctx);
}

/** Their suits are the suits their bids SHOW. Over their 1NT a transfer
 *  (1NT P 2D) shows hearts, not diamonds, and Stayman shows no suit. Read as
 *  their suit, the diamonds were barred to us (the gap analysis,
 *  2026-11-04). Freeing the suit for every hand lost, so it is ours only to
 *  a hand that can bid it at the three level: 6+ cards and 12+ HCP (the
 *  user's rule). Read as `theirArtificial` reads them: only while our side
 *  had passed. */
export const THEIR_SHOWN_SUITS = true;
export const SHOWN_SUIT_LEN = 6;
export const SHOWN_SUIT_HCP = 12;
export const SHOWN_SUIT_PARTNER = true;

/** Is our side's first bid after their call `k` in the suit `s`? Then the
 *  suit is ours for partner too, who reads it from the auction (the PR #63
 *  review). See gib.py. */
function weBidItFirst(ctx: Ctx, k: number, s: Suit): boolean {
  if (!SHOWN_SUIT_PARTNER) return false;
  const first = ctx.calls.slice(k + 1).find(([w, c]) => (w === ctx.me || w === ctx.pd) && c !== 'Pass');
  return first !== undefined && strainOf(first[1]) === s;
}

/** Did our side's first bid after their artificial bid in `s` (a transfer,
 *  Stayman) name `s`? Then it is our suit, natural, not a cuebid
 *  (`isCuebid` in ai.ts asks). See gib.py. */
export function ourSuitAfterArtificial(player: Seat, auction: AuctionState, s: string): boolean {
  if (!THEIR_SHOWN_SUITS) return false;
  const ctx = new Ctx(player, [], auction);
  return ctx.calls.some(([w, c], k) => w !== ctx.me && w !== ctx.pd && strainOf(c) === s
    && theirArtificial(ctx, k) !== null && weBidItFirst(ctx, k, s as Suit));
}

const theirSuits = once((ctx): readonly Suit[] => {
  const out: Suit[] = [];
  const us = (w: Seat) => w === ctx.me || w === ctx.pd;
  ctx.calls.forEach(([w, c], k) => {
    if (us(w) || c === 'Pass') return;
    let s: string | null = strainOf(c);
    if (THEIR_SHOWN_SUITS && isSuit(s) && theirArtificial(ctx, k)
        && (weBidItFirst(ctx, k, s) || (ctx.h.len[s] >= SHOWN_SUIT_LEN && ctx.h.hcp >= SHOWN_SUIT_HCP))) {
      const seq = ctx.calls.slice(0, k + 1).filter(([v, x]) => !us(v) && x !== 'Pass').map(([, x]) => x);
      s = shownSuit(seq, seq.length - 1);
    }
    if (isSuit(s) && !out.includes(s)) out.push(s);
  });
  if (INTERFERENCE_READ) {
    // Their cuebid of our suit is not their suit; their two-suiter's are.
    const [drop, add] = ctx.contest![2];
    return [...out.filter((x) => !drop.includes(x)), ...add.filter((x) => !out.includes(x))];
  }
  return out;
});

function lastTheirBid(ctx: Ctx): string | null {
  for (let i = ctx.theirs.length - 1; i >= 0; i--) {
    if (parseBid(ctx.theirs[i][1])) return ctx.theirs[i][1];
  }
  return null;
}

function weOpenedContested(ctx: Ctx): Decision | null {
  const seq = ctx.seq;
  const h = ctx.h;
  const first = seq[0];
  const x = strainOf(first) as Suit;

  if (['1NT', '2NT', '2C'].includes(first)) return ntInterference(ctx);
  if (ctx.iAmOpener() && levelOf(first) >= 2 && !ctx.partners().length) return ['Pass', 'Pre-empted already.'];
  const fourth = fourthSeatCompete(ctx);
  if (fourth) return fourth;
  const reopen = reopening(ctx) ?? answerReopening(ctx) ?? answerExtrasDouble(ctx);
  if (reopen) return reopen;
  const splintered = answerCompetedSplinter(ctx);
  if (splintered) return splintered;
  const reverse = contestedReverse(ctx) ?? answerContestedReverse(ctx) ?? afterReverseRaise(ctx);
  if (reverse) return reverse;
  const support = afterSupportDouble(ctx) ?? supportMinimum2NT(ctx);
  if (support) return support;
  const forced = openerOverForcingResponse(ctx);
  if (forced) return forced;
  const oneLevel = openerOverOneLevelResponse(ctx) ?? responderAfterForcedRebid(ctx);
  if (oneLevel) return oneLevel;
  const natural2nt = answerNatural2nt(ctx);
  if (natural2nt) return natural2nt;

  const defense = twoSuiterResponse(ctx) ?? afterTwoSuiterDouble(ctx);
  if (defense) return defense;

  if (seq.length === 1 && !ctx.iAmOpener() && levelOf(first) === 1) return respondOverInterference(ctx, x);

  if (ctx.iAmOpener() && levelOf(first) === 1 && seq.length === 2 && seq[1] === 'X'
    && ctx.ours[1][0] === ctx.pd) {
    const answer = answerNegative(ctx, x);
    if (answer) return answer;
  }
  const unusual = unusualCueReply(ctx);
  if (unusual) return unusual;
  const cue = cuebidRaiseReply(ctx);
  if (cue) return cue;
  const artificial = theirArtificial(ctx, ctx.calls.length - 1);
  if (artificial && LEAD_DOUBLE) {
    const lead = leadDouble(ctx);
    if (lead) return lead;
  }
  const sxx = supportRedouble(ctx) ?? afterSupportPass(ctx);
  if (sxx) return sxx;
  const balancedNt = balancedAfterBalance(ctx);
  if (balancedNt) return balancedNt;
  const hb = ctx.auction.highestBid;
  if (ctx.iAmOpener() && levelOf(first) === 1 && seq.length === 1 && !artificial
    && h.hcp >= 18 && ctx.ok('X') && hb && hb[2] !== ctx.me && hb[2] !== ctx.pd) {
    if (!EXTRAS_DOUBLE) return ['Pass', 'No double without a shape to defend.'];
    return ['X', '18+ HCP, extra values.'];
  }
  if (ctx.iAmOpener() && levelOf(first) === 1 && seq.length === 2) {
    const y = strainOf(seq[1]);
    const lb = lastTheirBid(ctx);
    if (isSuit(y) && lb && levelOf(seq[1]) === 1 && rankOf(lb) <= rankOf('2H')
      && h.len[y] === 3 && ctx.ok('X') && ctx.calls[ctx.calls.length - 1][1] === lb) {
      return ['X', `Support double: exactly 3 ${SYM[y]}.`];
    }
  }
  const preference = negativeDoublerFit(ctx) ?? negativeDoublerPreference(ctx) ?? preferenceStands(ctx)
    ?? answerFitInvite(ctx);
  if (preference) return preference;
  return rebidOverTheirOvercall(ctx);
}

/** Opener after 1x (P) 1y (2z): a new suit shows extras; 2NT is 18-19. */
export const REBID_NEW_SUIT_HCP = 16;
export const REBID_2NT: [number, number] = [18, 19];
/** ...and with four of partner's major and 0-1 of their suit, a jump in
 *  their suit (4z) is a splinter, game forcing: HCP plus dummy points for
 *  the shortness (void 5, singleton 3) reach 19. Deal 329: 1♣ (P) 1♥ (2♦)
 *  with ♠K752 ♥Q753 ♦— ♣AKQ63 raised to 2♥ and defended 3♦; 7♥ makes. */
export const COMPETED_SPLINTER = true;
export const COMPETED_SPLINTER_MIN = 19;
const SHORT_POINTS: Record<number, number> = { 0: 5, 1: 3 };

/** 1x (P) 1y (2z) 4z: the splinter for major y in their suit z, when it
 *  sits below game in y. */
function competedSplinterCall(y: string | null, z: string | null): string | null {
  if (!isSuit(y) || !isMajor(y) || !isSuit(z)) return null;
  const call = `4${z}`;
  return rankOf(call) < rankOf(`4${y}`) ? call : null;
}

/** Responder after 1x (P) 1y (2z) 4z: partner's splinter, game forcing.
 *  Bid game in y. If they have bid over it, leave it to the fallback. */
function answerCompetedSplinter(ctx: Ctx): Decision | null {
  if (ctx.iAmOpener() || ctx.seq.length !== 3) return null;
  const i = ctx.calls.findIndex(([, c]) => c !== 'Pass');
  if (i < 0 || ctx.calls.length < i + 5) return null;
  const [[w0, c0], [, c1], [w2, c2], [, c3], [w4, c4]] = ctx.calls.slice(i, i + 5);
  const y = strainOf(c2), z = strainOf(c3);
  if (w0 !== ctx.pd || w2 !== ctx.me || w4 !== ctx.pd || levelOf(c0) !== 1
    || c1 !== 'Pass' || levelOf(c2) !== 1 || levelOf(c3) !== 2
    || c4 !== competedSplinterCall(y, z)) {
    return null;
  }
  const game = `4${y}`;
  if (ctx.ok(game)) return [game, TO_PLAY];
  return null;
}

/** 1x (P) 1y (2z): they overcalled partner's one-level response. Raise
 *  with four -- cheapest with 12-14, a jump with 15-17, game in a major with
 *  18+; else 2NT on 18-19 balanced with z stopped; else rebid a six-card
 *  suit, jumping with 15+; else a new four-card suit at the two level with
 *  16+; else pass. Exactly three of partner's suit is the support double's.
 *  The fallback raised every fit to the two level, 12 HCP or 18. */
function rebidOverTheirOvercall(ctx: Ctx): Decision | null {
  const i = ctx.calls.findIndex(([, c]) => c !== 'Pass');
  if (i < 0 || ctx.calls.length !== i + 4 || !ctx.iAmOpener()) return null;
  const [[, c0], [, c1], [w2, c2], [, c3]] = ctx.calls.slice(i);
  const x = strainOf(c0), y = strainOf(c2), z = strainOf(c3);
  if (levelOf(c0) !== 1 || !isSuit(x) || c1 !== 'Pass' || w2 !== ctx.pd
    || levelOf(c2) !== 1 || !isSuit(y) || y === x
    || levelOf(c3) !== 2 || !isSuit(z) || z === x || z === y) {
    return null;
  }
  const h = ctx.h;
  if (h.len[y] === 3) return null;
  const splinter = competedSplinterCall(y, z);
  if (COMPETED_SPLINTER && splinter && h.len[y] >= 4 && h.len[z] <= 1
    && h.hcp + SHORT_POINTS[h.len[z]] >= COMPETED_SPLINTER_MIN
    && ctx.ok(splinter)) {
    return [splinter, `Splinter: 4+ ${SYM[y]}, 0-1 ${SYM[z]}. Game forcing.`];
  }
  if (h.len[y] >= 4) {
    const cheap = ctx.cheapest(y, 2);
    if (cheap && (levelOf(cheap) <= 3 || h.hcp >= NEG_COMPETED_JUMP_HCP)) {
      let lvl = levelOf(cheap);
      if (h.hcp >= NEG_COMPETED_GAME_HCP && isMajor(y)) lvl = Math.max(lvl, 4);
      else if (h.hcp >= NEG_COMPETED_JUMP_HCP) lvl = Math.min(lvl + 1, 4);
      const call = `${lvl}${y}`;
      if (call === cheap) return [call, `4+ ${SYM[y]} support.`];
      if (ctx.ok(call)) return [call, `4+ ${SYM[y]} support, ${NEG_COMPETED_JUMP_HCP}+ HCP.`];
      return [cheap, `4+ ${SYM[y]} support.`];
    }
  }
  if (h.balanced && REBID_2NT[0] <= h.hcp && h.hcp <= REBID_2NT[1] && h.stopper(z)
    && ctx.ok('2NT')) {
    return ['2NT', `${REBID_2NT[0]}-${REBID_2NT[1]} HCP, balanced, ${SYM[z]} stopper.`];
  }
  if (h.len[x] >= 6) {
    const cheap = ctx.cheapest(x, 2);
    if (cheap && levelOf(cheap) <= 3) {
      const call = `${levelOf(cheap) + 1}${x}`;
      if (h.hcp >= NEG_COMPETED_JUMP_HCP && levelOf(cheap) <= 3 && ctx.ok(call)) {
        return [call, `6+ ${SYM[x]}, ${NEG_COMPETED_JUMP_HCP}+ HCP.`];
      }
      return [cheap, `6+ ${SYM[x]}.`];
    }
  }
  if (h.hcp >= REBID_NEW_SUIT_HCP) {
    const fresh = SUITS.filter((s) => s !== x && s !== y && s !== z && h.len[s] >= 4);
    if (fresh.length) {
      const s = maxBy(fresh, (t) => [h.len[t], -idx(t)]);
      const call = ctx.cheapest(s, 2);
      if (call && levelOf(call) === 2) return [call, `4+ ${SYM[s]}, ${REBID_NEW_SUIT_HCP}+ HCP.`];
    }
  }
  return ['Pass', 'No fit, nothing more to show.'];
}

/** Opener after 1x (y) 1NT (P) or 1x (y) 1z (P): a new suit at the two level
 *  above x is a reverse, 16+ HCP and 5+ x, forcing one round, as when they
 *  are silent. Over a negative double the same call is not a reverse. */
export const REVERSE_CONTESTED = true;
export const REVERSE_HCP = 16;
export const REVERSE_Z_LEN = 4;
/** ...and responder with 4+ of opener's minor and 8+ JP raises it at once;
 *  opener bids game with 6-5 or 5-5 in the two suits, or the values. */
export const REVERSE_MINOR_RAISE = true;
export const REVERSE_RAISE_SHAPE = 10;
/** Responder's values opposite a reverse, judgement points: a major fit
 *  raises (to game on GAME_MAJOR with the reverse's 16 and the fit), a minor
 *  raises on REVERSE_GAME_JUDGE; 3NT needs NT_GAME less the reverse's 16. */
export const REVERSE_GAME_JUDGE = 8;
export const REVERSE_NT_JUDGE = 12;
/** ...and opener over responder's 3z, the reverse suit raised short of game:
 *  4z on REVERSE_RAISE_SHAPE cards in x and z or REVERSE_EXTRA_HCP (review of
 *  PR #62, 2026-11-03: 18 HCP 6-5 passed 3♥). */
export const REVERSE_MAJOR_RAISE = true;
export const REVERSE_EXTRA_HCP = 18;

/** The reverse suit when calls c0..c4 are 1x (y) R (P) 2z with R a free
 *  1NT or one-level new suit and z above x and outside y and R's suit; with
 *  c4 left out, '' when the first four calls fit. */
function reverseSpot(c0: string, c1: string, c2: string, c3: string, c4?: string): string | null {
  const x = strainOf(c0), y = strainOf(c1), r = strainOf(c2);
  if (levelOf(c0) !== 1 || !isSuit(x) || !parseBid(c1) || !isSuit(y)
    || y === x || c3 !== 'Pass' || levelOf(c2) !== 1 || r === x
    || (isSuit(r) && rankOf(c2) <= rankOf(c1))) {
    return null;
  }
  if (c4 === undefined) return '';
  const z = strainOf(c4);
  if (levelOf(c4) !== 2 || !isSuit(z) || z === x || z === y || z === r
    || idx(z) <= idx(x) || (rankOf(`1${z}`) > rankOf(c1) && rankOf(`1${z}`) > rankOf(c2))) {
    return null;
  }
  return z;
}

function reverseStart(ctx: Ctx): number | null {
  const i = ctx.calls.findIndex(([, c]) => c !== 'Pass');
  if (i < 0 || ctx.calls.length < i + 4 || (ctx.calls[i][0] !== ctx.me && ctx.calls[i][0] !== ctx.pd)) {
    return null;
  }
  return i;
}

/** Opener's reverse after 1x (y) R (P): 16+ HCP, 5+ x, 4+ z. A six-card
 *  x with only four z keeps its old rebid; a five-card z is shown. */
function contestedReverse(ctx: Ctx): Decision | null {
  const i = reverseStart(ctx);
  if (!REVERSE_CONTESTED || i === null || ctx.calls.length !== i + 4 || !ctx.iAmOpener()) return null;
  const [c0, c1, c2, c3] = ctx.calls.slice(i).map(([, c]) => c);
  if (reverseSpot(c0, c1, c2, c3) === null) return null;
  const h = ctx.h, x = strainOf(c0) as Suit;
  if (h.hcp < REVERSE_HCP || h.len[x] < 5) return null;
  const r = strainOf(c2);
  if (isMajor(r) && h.len[r as Suit] >= 4) return null;
  for (const z of sortedBy(SUITS, (s) => [h.len[s], idx(s)], true)) {
    const call = `2${z}`;
    if (h.len[z] >= REVERSE_Z_LEN && ctx.ok(call) && ctx.cheapest(z) === call
      && reverseSpot(c0, c1, c2, c3, call) === z
      && (h.len[z] >= 5 || h.len[x] < 6)) {
      return [call, `${REVERSE_Z_LEN}+ ${SYM[z]}, 5+ ${SYM[x]}, ${REVERSE_HCP}+ HCP. Reverse, forcing.`];
    }
  }
  return null;
}

/** Responder after 1x (y) R (P) 2z, partner's reverse. Over their pass it
 *  forces: a major fit raises, to game with the values; a minor x raises on
 *  REVERSE_GAME_JUDGE; 3NT on REVERSE_NT_JUDGE with their suit stopped; else
 *  a five-card suit of mine, preference to a major x, or 2NT. If they bid
 *  over it, weak hands pass. */
function answerContestedReverse(ctx: Ctx): Decision | null {
  const i = reverseStart(ctx);
  if (!REVERSE_CONTESTED || i === null || ctx.calls.length !== i + 6
    || ctx.iAmOpener() || ctx.calls[i][0] !== ctx.pd) {
    return null;
  }
  const [c0, c1, c2, c3, c4, c5] = ctx.calls.slice(i).map(([, c]) => c);
  const z = reverseSpot(c0, c1, c2, c3, c4);
  if (!z) return null;
  const h = ctx.h, x = strainOf(c0) as Suit, y = strainOf(c1) as Suit, r = strainOf(c2);
  const free = c5 === 'Pass' || c5 === 'X' || c5 === 'XX';
  for (const [m, n] of [[z as Suit, 4], [x, 3]] as const) {
    if (isMajor(m) && h.len[m] >= n) {
      const comb = h.judge + REVERSE_HCP + fitBonus(h, m, m === z ? 4 : 5);
      if (comb >= GAME_MAJOR && ctx.ok(`4${m}`)) return [`4${m}`, TO_PLAY];
    }
  }
  if (isMajor(z) && h.len[z as Suit] >= 4 && ctx.ok(`3${z}`)) return [`3${z}`, `4+ ${SYM[z as Suit]} support, no game.`];
  if (REVERSE_MINOR_RAISE && isMinor(x) && h.len[x] >= 4
    && h.judge >= REVERSE_GAME_JUDGE && ctx.ok(`3${x}`)) {
    return [`3${x}`, `4+ ${SYM[x]} support.`];
  }
  if (free && h.judge >= REVERSE_NT_JUDGE && h.stopper(y) && ctx.ok('3NT')) return ['3NT', TO_PLAY];
  if (!free) return h.judge >= REVERSE_GAME_JUDGE ? null : ['Pass', 'Nothing more to show.'];
  if (isSuit(r) && h.len[r] >= 5 && ctx.ok(`2${r}`)) return [`2${r}`, `5+ ${SYM[r]}, no fit.`];
  if (isMajor(x) && h.len[x] >= 2 && ctx.ok(`3${x}`)) return [`3${x}`, `Preference to ${SYM[x]}.`];
  if (ctx.ok('2NT')) return ['2NT', 'Nothing else to show.'];
  return ['Pass', 'Nothing more to show.'];
}

/** Opener after 1x (y) R (P) 2z (..) 3x, partner's raise: game in x with a
 *  two-suiter (REVERSE_RAISE_SHAPE cards in x and z) or the values; 3NT with
 *  the values, their suit stopped and no shortness; else pass. */
function afterReverseRaise(ctx: Ctx): Decision | null {
  const i = reverseStart(ctx);
  if (!(REVERSE_CONTESTED && REVERSE_MINOR_RAISE) || i === null
    || ctx.calls.length !== i + 8 || !ctx.iAmOpener()) {
    return null;
  }
  const [c0, c1, , , c4, , , c7] = ctx.calls.slice(i).map(([, c]) => c);
  const x = strainOf(c0) as Suit, y = strainOf(c1) as Suit;
  const h = ctx.h;
  const z = strainOf(c4) as Suit;
  if (REVERSE_MAJOR_RAISE && (z === 'H' || z === 'S') && reverseRaised(ctx, z)) {
    // 3z: "4+ z support, no game" on the reverse's minimum; game with the
    // shape or extras (1♣ (1♠) 1NT (P) 2♥ (P) 3♥ passed on 6-5, 18).
    if ((h.len[x] + h.len[z] >= REVERSE_RAISE_SHAPE || h.hcp >= REVERSE_EXTRA_HCP) && ctx.ok(`4${z}`)) {
      return [`4${z}`, TO_PLAY];
    }
    return ['Pass', 'No game.'];
  }
  if (!reverseRaised(ctx)) return null;
  if ((h.len[x] + h.len[z] >= REVERSE_RAISE_SHAPE
    || h.judge + REVERSE_GAME_JUDGE + fitBonus(h, x, 4) >= GAME) && ctx.ok(`5${x}`)) {
    return [`5${x}`, TO_PLAY];
  }
  if (c7 === 'Pass' && h.stopper(y) && Math.min(...SUITS.map((s) => h.len[s])) >= 2
    && h.judge + REVERSE_GAME_JUDGE >= NT_GAME && ctx.ok('3NT')) {
    return ['3NT', TO_PLAY];
  }
  return ['Pass', 'No game.'];
}

/** 1x (y) R (P) 2z (..) 3x: responder's raise of a reversed minor; with
 *  `suit`, 3`suit` (the raise of the reverse suit z, when suit is z). */
function reverseRaised(ctx: Ctx, suit?: Suit): boolean {
  const i = reverseStart(ctx);
  if (!(REVERSE_CONTESTED && REVERSE_MINOR_RAISE) || i === null || ctx.calls.length < i + 7) return false;
  const c = ctx.calls.slice(i, i + 7).map(([, k]) => k);
  const x = strainOf(c[0]);
  if (suit !== undefined) {
    return Boolean(reverseSpot(c[0], c[1], c[2], c[3], c[4])) && c[6] === `3${suit}`
      && ctx.calls[i + 6][0] === ctx.calls[i + 2][0];
  }
  return Boolean(reverseSpot(c[0], c[1], c[2], c[3], c[4])) && isMinor(x) && c[6] === `3${x}`
    && ctx.calls[i + 6][0] === ctx.calls[i + 2][0];
}

/** A reopening double on a doubleton in their suit needs extra values. */
export const REOPEN_DOUBLETON_HCP = 15;
export const REOPEN = 'Reopening double: takeout. Partner may pass for penalty.';
/** A pass that leaves partner's takeout double in for penalty states how many
 *  of their suit it holds ("4+ ♥"), as a penalty double does. Declarer then
 *  plays with that length in the passer's hand from trick 1 (the floors that
 *  TableCount and the sampled search read). False: "length in ♥", no number,
 *  so the count knew nothing (the user's idea, 2026-12-08: 1♦ (2♣) P (P) X
 *  P P P, the passer held 4 clubs and partner 2). */
export const CONVERT_LENGTH_ALERT: boolean = true;

/** The alert for passing partner's takeout double with n+ of their suit. */
function convertAlert(suit: Suit, n: number): string {
  if (CONVERT_LENGTH_ALERT) return `Penalty: converting partner's double, ${n}+ ${SYM[suit]}.`;
  return `Penalty: converting partner's double, length in ${SYM[suit]}.`;
}

/** Their suit, when the auction began 1x (y) P (P) -- our one-level
 *  opening, their natural overcall at the one or two level, two passes --
 *  and `extra` more calls have followed. */
function reopenSuit(ctx: Ctx, extra: number): Suit | null {
  const i = ctx.calls.findIndex(([, c]) => c !== 'Pass');
  if (i < 0 || ctx.calls.length !== i + 4 + extra) return null;
  const [[w0, c0], [, c1], [, c2], [, c3]] = ctx.calls.slice(i, i + 4);
  const x = strainOf(c0), y = strainOf(c1);
  if (w0 !== ctx.opener || levelOf(c0) !== 1 || !isSuit(x) || !isSuit(y)
    || y === x || levelOf(c1) > 2 || c2 !== 'Pass' || c3 !== 'Pass') {
    return null;
  }
  return y;
}

/** 1x (y) P (P): partner's pass may be a penalty double that a
 *  negative-doubling responder could not make, so opener short in their
 *  suit reopens with a double -- on 0-1 cards, or 2 with 15+ HCP. A
 *  six-card suit on less rebids it instead. 18+ HCP doubles on any length. */
function reopening(ctx: Ctx): Decision | null {
  const y = reopenSuit(ctx, 0);
  if (y === null || !ctx.iAmOpener() || !ctx.ok('X')) return null;
  const h = ctx.h;
  const x = strainOf(ctx.seq[0]) as Suit;
  if (h.hcp >= 18) return ['X', REOPEN];
  if (h.len[x] >= 6 && h.hcp < REOPEN_DOUBLETON_HCP) return null;
  if (h.len[y] <= 1 || (h.len[y] === 2 && h.hcp >= REOPEN_DOUBLETON_HCP)) return ['X', REOPEN];
  return null;
}

/** 1x (y) P (P) X (P): pass for penalty with length and honours in their
 *  suit; otherwise answer the takeout -- a four-card major, notrump with a
 *  stopper, partner's suit, or the longest unbid suit. */
function answerReopening(ctx: Ctx): Decision | null {
  const y = reopenSuit(ctx, 2);
  if (y === null || ctx.iAmOpener() || ctx.seq.length !== 2 || ctx.seq[1] !== 'X'
    || ctx.ours[1][0] !== ctx.pd || ctx.calls[ctx.calls.length - 1][1] !== 'Pass') {
    return null;
  }
  const h = ctx.h;
  const x = strainOf(ctx.seq[0]) as Suit;
  if (h.len[y] >= 4 && h.top(y, ['A', 'K', 'Q', 'J', '10']) >= 2 && h.hcp >= 6) {
    return ['Pass', convertAlert(y, 4)];
  }
  const answer = 'Natural, answering the reopening double.';
  for (const z of [...MAJORS].sort((a, b) => h.len[b] - h.len[a])) {
    if (z !== x && z !== y && h.len[z] >= 4) {
      const call = ctx.cheapest(z, 1);
      if (call) return [call, answer];
    }
  }
  if (h.hcp >= 6 && h.stopper(y)) {
    const call = ctx.cheapest('NT', 1);
    if (call && levelOf(call) <= 2) return [call, `${SYM[y]} stopper, 6+ HCP.`];
  }
  const preference = "Preference to partner's suit.";
  if (h.len[x] >= (isMajor(x) ? 2 : 3)) {
    const call = ctx.cheapest(x, 1);
    if (call) return [call, preference];
  }
  const call = ctx.cheapest(h.longest(SUITS.filter((z) => z !== x && z !== y)), 1);
  if (call) return [call, answer];
  return null;
}

function openerOverForcingResponse(ctx: Ctx): Decision | null {
  const seq = ctx.seq;
  if (!ctx.iAmOpener() || seq.length !== 2 || ctx.ours[1][0] !== ctx.pd) return null;
  if (ARTIFICIAL_READ && ourDrury(ctx)) return null;
  // Over their two-suiter, responder's call is a cuebid or natural non-forcing. See gib.py.
  if (twoSuiterSpot(ctx) !== null) return null;
  const y = strainOf(seq[1]);
  const x = strainOf(seq[0]) as Suit;
  if (!isSuit(y) || y === x || levelOf(seq[1]) !== 2) return null;
  const theirs = theirSuits(ctx);
  if (theirs.includes(y)) return null;
  const h = ctx.h;
  const their = theirs.length ? theirs[theirs.length - 1] : null;
  const game = h.judge >= 15;
  if (h.len[y] >= 3) {
    if (game && isMajor(y) && ctx.ok(`4${y}`)) return [`4${y}`, TO_PLAY];
    const call = ctx.cheapest(y, 3);
    if (call && levelOf(call) === 3) return [call, `3+ ${SYM[y]} support.`];
  }
  if (h.len[x] >= 6) {
    const call = ctx.cheapest(x, 2);
    if (call && levelOf(call) <= 3) return [call, `Rebidding ${SYM[x]}.`];
  }
  if (their && h.stopper(their)) {
    const call = game ? '3NT' : ctx.cheapest('NT', 2);
    if (call && ctx.ok(call) && levelOf(call) <= 3) return [call, `${SYM[their]} stopper.`];
  }
  for (const z of SUITS) {
    if (z !== x && z !== y && !theirs.includes(z) && h.len[z] >= 4) {
      const call = ctx.cheapest(z, 2);
      if (call && levelOf(call) <= 3 && rankOf(call) < rankOf('3NT')) return [call, `4+ ${SYM[z]}.`];
    }
  }
  const call = ctx.cheapest(x, 2);
  if (call && levelOf(call) <= 3) return [call, `Rebidding ${SYM[x]}.`];
  return null;
}

/** Opener after 1x (y) 1r (P) or 1x (X) 1r (P): an unpassed responder's
 *  one-level new suit is forcing whether or not they came in (the user's
 *  board, 2026-11-28: 1♣ (1♦) 1♥ (P) P missed the 4-4 spade fit). Opener
 *  rebids as when they are silent; strength in judgement points. Over their
 *  bid partner gets another call, so it is left to the other rules. */
export const ONE_LEVEL_FORCING = true;
/** ...and while they keep passing, every later call of ours is the one made
 *  when they are silent (`oneSuit`). Notrump only with their suit stopped,
 *  never a bid of their suit; else the fallback. */
export const ONE_LEVEL_RESPONDER = true;

function responderAfterForcedRebid(ctx: Ctx): Decision | null {
  if (!(ONE_LEVEL_FORCING && ONE_LEVEL_RESPONDER) || !ctx.weOpened) return null;
  const i = ctx.calls.findIndex(([, c]) => c !== 'Pass');
  if (ctx.calls.length < i + 6 || ctx.seq.length > 6) return null;
  const [[w0, c0], [, c1], [w2, c2], [, c3]] = ctx.calls.slice(i, i + 4);
  const x = strainOf(c0), r = strainOf(c2);
  const us = (w: Seat) => w === ctx.me || w === ctx.pd;
  if (!us(w0) || w2 === w0 || levelOf(c0) !== 1 || !isSuit(x)
    || c3 !== 'Pass' || levelOf(c2) !== 1 || !isSuit(r) || r === x
    || ctx.passedHand(w2)) return null;
  if (ctx.calls.slice(i + 2).some(([w, c]) => !us(w) && c !== 'Pass')) return null;
  let y: Suit | null;
  if (c1 === 'X') y = null;
  else if (levelOf(c1) === 1 && isSuit(strainOf(c1)) && strainOf(c1) !== x && strainOf(c1) !== r) {
    y = strainOf(c1) as Suit;
  } else return null;
  if (ARTIFICIAL_READ && theirArtificial(ctx, i + 1)) return null;
  if (y && ctx.seq.some((c) => strainOf(c) === y)) return null;
  const d = oneSuit(ctx);
  if (!d || !ctx.ok(d[0])) return null;
  if (y && strainOf(d[0]) === 'NT' && !ctx.h.stopper(y)) return null;
  if (y && strainOf(d[0]) === y) return null;
  return d;
}

function openerOverOneLevelResponse(ctx: Ctx): Decision | null {
  if (!ONE_LEVEL_FORCING || !ctx.iAmOpener() || !ctx.weOpened) return null;
  const i = ctx.calls.findIndex(([, c]) => c !== 'Pass');
  if (ctx.calls.length !== i + 4) return null;
  const [[w0, c0], [, c1], [w2, c2], [, c3]] = ctx.calls.slice(i);
  const x = strainOf(c0), r = strainOf(c2);
  if (w0 !== ctx.me || w2 !== ctx.pd || levelOf(c0) !== 1 || !isSuit(x)
    || c3 !== 'Pass' || levelOf(c2) !== 1 || !isSuit(r) || r === x
    || ctx.passedHand(ctx.pd)) return null;
  let y: Suit | null;
  if (c1 === 'X') y = null;
  else if (levelOf(c1) === 1 && isSuit(strainOf(c1)) && strainOf(c1) !== x && strainOf(c1) !== r) {
    y = strainOf(c1) as Suit;
  } else return null;
  if (ARTIFICIAL_READ && theirArtificial(ctx, i + 1)) return null;
  const h = ctx.h;
  const j = h.judge;
  const xs = x as Suit, rs = r as Suit;
  if (isMajor(rs) && h.len[rs] === 3) return null;   // the fallback's three-card raise
  if (isMajor(rs) && h.len[rs] >= 4) {
    if (j >= 18 && ctx.ok(`4${rs}`)) return [`4${rs}`, TO_PLAY];
    if (j >= 15 && ctx.ok(`3${rs}`)) return [`3${rs}`, `4+ ${SYM[rs]} support, invitational.`];
    if (ctx.ok(`2${rs}`)) return [`2${rs}`, `4+ ${SYM[rs]} support.`];
  }
  for (const z of ['H', 'S'] as Suit[]) {
    if (z !== xs && z !== y && idx(z) > idx(rs) && h.len[z] >= 4 && j <= 18 && ctx.ok(`1${z}`)) {
      return [`1${z}`, `4+ ${SYM[z]}.`];
    }
  }
  const stopped = y === null || h.stopper(y);
  const stop = y ? `, ${SYM[y]} stopper` : '';
  if (h.balanced && stopped) {
    if (j <= 14 && ctx.ok('1NT')) return ['1NT', `Minimum, balanced${stop}.`];
    if (j >= 18 && j <= 19 && ctx.ok('2NT')) return ['2NT', `Balanced, extra values${stop}.`];
  }
  if (isMinor(rs) && h.len[rs] >= 4 && ctx.ok(`2${rs}`)) return [`2${rs}`, `4+ ${SYM[rs]} support.`];
  if (h.len[xs] >= 6) {
    if (j >= 17 && ctx.ok(`3${xs}`)) return [`3${xs}`, `6+ ${SYM[xs]}, extra values.`];
    if (ctx.ok(`2${xs}`)) return [`2${xs}`, `Rebidding ${SYM[xs]}.`];
  }
  for (const z of sortedBy(SUITS, (s) => [h.len[s], idx(s)], true)) {
    if (z !== xs && z !== y && z !== rs && h.len[z] >= 4 && idx(z) < idx(xs) && ctx.ok(`2${z}`)) {
      return [`2${z}`, `4+ ${SYM[z]}.`];
    }
  }
  if (ctx.ok(`2${xs}`)) return [`2${xs}`, `Rebidding ${SYM[xs]}.`];
  return null;
}

/** After partner's support double the opponents bid again: my suit is a
 *  free bid and needs SUPPORT_X_FREE cards. null keeps the old free bid. */
export const SUPPORT_X_FREE: number | null = 5;

/** ...and unopposed, the invitational jump to three of my suit needs
 *  SUPPORT_X_INVITE cards: with four the fit is seven, so four bids two.
 *  null keeps the old jump on four. */
export const SUPPORT_X_INVITE: number | null = 5;

function afterSupportDouble(ctx: Ctx): Decision | null {
  const seq = ctx.seq;
  if (ctx.iAmOpener() || seq.length !== 3 || (seq[2] !== 'X' && seq[2] !== 'XX')
    || ctx.ours[2][0] !== ctx.pd || levelOf(seq[1]) !== 1) {
    return null;
  }
  const y = strainOf(seq[1]);
  const h = ctx.h;
  if (!isSuit(y)) return null;
  if (h.judge >= 13) {
    if (isMajor(y) && ctx.ok(`4${y}`)) return [`4${y}`, TO_PLAY];
    if (ctx.ok('3NT')) return ['3NT', TO_PLAY];
  }
  if (SUPPORT_X_FREE && levelOf(ctx.calls[ctx.calls.length - 1][1]) && h.len[y] < SUPPORT_X_FREE) {
    return ['Pass', 'No fit to compete.'];
  }
  const call = ctx.cheapest(y, 2);
  if (call && levelOf(call) <= 3) {
    if (h.judge >= 10 && levelOf(call) === 2 && ctx.ok(`3${y}`)
      && (!SUPPORT_X_INVITE || h.len[y] >= SUPPORT_X_INVITE)) return [`3${y}`, `Invitational, ${SYM[y]}.`];
    // Four cards and invitational values bid two as well.
    if (SUPPORT_X_INVITE && levelOf(call) === 2 && ctx.ok(`3${y}`)
      && !levelOf(ctx.calls[ctx.calls.length - 1][1])) return [call, `Minimum, or invitational with four ${SYM[y]}.`];
    return [call, `Minimum, ${SYM[y]}.`];
  }
  return ['Pass', 'No room.'];
}

/** Opener after its support double and responder's two-level minimum,
 *  1x (P) 1y (2z) X (P) 2y (P): 2NT invites on SUPPORT_X_2NT+ judgement
 *  points with their suit stopped, otherwise the fallback passes; responder
 *  accepts on SUPPORT_X_2NT_ACCEPT. See gib.py. */
export const SUPPORT_X_2NT: number | null = null;
export const SUPPORT_X_2NT_ACCEPT = 10;
export const SUPPORT_X_2NT_HCP = false;

function supportMinimumSeq(ctx: Ctx): Suit | null {
  const seq = ctx.seq;
  if (seq.length < 4 || seq[2] !== 'X' || levelOf(seq[0]) !== 1 || levelOf(seq[1]) !== 1) return null;
  const y = strainOf(seq[1]);
  if (!isSuit(y) || seq[3] !== `2${y}` || ctx.theirs.length !== 1) return null;
  const opener = ctx.ours[0][0];
  if (ctx.ours[2][0] !== opener || ctx.ours[1][0] === opener || ctx.ours[3][0] === opener) return null;
  const z = strainOf(ctx.theirs[0][1]);
  return isSuit(z) && z !== y ? z : null;
}

function supportMinimum2NT(ctx: Ctx): Decision | null {
  if (!SUPPORT_X_2NT || (ctx.seq.length !== 4 && ctx.seq.length !== 5)) return null;
  const z = supportMinimumSeq(ctx);
  if (z === null || ctx.calls[ctx.calls.length - 1][1] !== 'Pass') return null;
  const h = ctx.h;
  if (ctx.seq.length === 4 && ctx.iAmOpener()) {
    const points = SUPPORT_X_2NT_HCP ? h.hcp : h.judge;
    if (points >= SUPPORT_X_2NT && h.stopper(z) && ctx.ok('2NT')) {
      return ['2NT', `Invitational, 18+ points, ${SYM[z]} stopped.`];
    }
    return null;
  }
  if (ctx.seq.length === 5 && ctx.seq[4] === '2NT' && !ctx.iAmOpener()) {
    const y = strainOf(ctx.seq[1]) as Suit;
    if (h.judge >= SUPPORT_X_2NT_ACCEPT) return ctx.ok('3NT') ? ['3NT', 'Accepting. To play.'] : null;
    if (h.len[y] >= 5 && ctx.ok(`3${y}`)) return [`3${y}`, `5+ ${SYM[y]}, minimum. To play.`];
    return ['Pass', 'Minimum: no game.'];
  }
  return null;
}

function overcalled(ctx: Ctx): boolean {
  const opening = ctx.calls.find(([, c]) => c !== 'Pass');
  return opening !== undefined && opening[0] !== ctx.me && opening[0] !== ctx.pd
    && !opening[1].includes('NT');
}

function bidLow(ctx: Ctx, x: Suit): boolean {
  const first = ctx.ours.find(([, c]) => strainOf(c) === x);
  return first !== undefined && levelOf(first[1]) <= 2;
}

function cueAsks(ctx: Ctx, cue: string, x: Suit): boolean {
  return CUE_2NT && overcalled(ctx) && bidLow(ctx, x) && rankOf(cue) > rankOf(`3${x}`);
}

function cue2ntOn(ctx: Ctx, x: Suit, their: string | null | undefined): boolean {
  if (!isSuit(their) || !ctx.ok('2NT')) return false;
  const cue = ctx.cheapest(their, 2);
  return cue !== null && levelOf(cue) === 3 && cueAsks(ctx, cue, x)
    && ctx.cheapest(x, 2) === `3${x}`;
}

function twoNtRaiseReply(ctx: Ctx): Decision | null {
  const h = ctx.h;
  const mine = ctx.mine();
  const partners = ctx.partners();
  if (!CUE_2NT || !mine.length || !partners.length || !overcalled(ctx)) return null;
  const theirs = theirSuits(ctx);
  const their = theirs.length ? theirs[0] : null;
  if (!isSuit(their)) return null;
  const lastOurs = ctx.ours[ctx.ours.length - 1];
  // I overcalled, partner bid 2NT, my turn.
  let x = strainOf(mine[0]);
  if (isSuit(x) && mine.length === 1 && partners.length === 1 && partners[0] === '2NT'
    && lastOurs[0] === ctx.pd && lastOurs[1] === '2NT' && rankOf(`1${their}`) > rankOf(`1${x}`)
    && bidLow(ctx, x)) {
    if (h.judge >= 14 || (h.judge >= 12 && h.len[x] >= 6)) {
      if (isMajor(x) && ctx.ok(`4${x}`)) return [`4${x}`, TO_PLAY];
      if (h.stopper(their) && ctx.ok('3NT')) return ['3NT', TO_PLAY];
    }
    const call = ctx.cheapest(x, 3);
    if (call && levelOf(call) === 3) return [call, `Minimum, ${SYM[x]}.`];
    return ['Pass', 'Minimum.'];
  }
  // I bid 2NT, partner signed off; my turn.
  x = strainOf(partners[0]);
  if (mine.length === 1 && mine[0] === '2NT' && partners.length >= 2 && lastOurs[0] === ctx.pd
    && isSuit(x) && strainOf(partners[partners.length - 1]) === x
    && rankOf(`1${their}`) > rankOf(`1${x}`) && bidLow(ctx, x)) {
    if (partners.length === 2 && h.hcp >= CUE_ASK_HCP) {
      if (h.stopper(their) && ctx.ok('3NT')) return ['3NT', TO_PLAY];
      if (isMajor(x) && ctx.ok(`4${x}`)) return [`4${x}`, TO_PLAY];
      if (ctx.ok(`3${their}`)) return [`3${their}`, `Asks for a ${SYM[their]} stopper for 3NT.`];
    }
    return ['Pass', 'No game.'];
  }
  // Partner asked for a stopper after my sign-off.
  x = strainOf(mine[0]);
  if (mine.length === 2 && partners[0] === '2NT' && partners.length === 2
    && lastOurs[0] === ctx.pd && strainOf(partners[1]) === their && isSuit(x)) {
    if (h.stopper(their) && ctx.ok('3NT')) return ['3NT', `${SYM[their]} stopper.`];
    const call = ctx.cheapest(x, 4);
    if (call && levelOf(call) === 4) return [call, `No ${SYM[their]} stopper.`];
    return ['Pass', 'No stopper.'];
  }
  return null;
}

/** Partner rebidding the suit partner opened is never a cuebid (Nov 3 2026). */
export const CUE_REPLY_OWN_REBID = true;
/** I cuebid partner's minor overcall, partner signed off in it: five of the
 *  minor on this many judgement points; null keeps 3NT. See gib.py. */
export const CUE_MINOR_GAME: number | null = 17;
/** ...only with a singleton or void, the hands the 3NT guard would pass. */
export const CUE_MINOR_GAME_SHORT = true;

function cuebidRaiseReply(ctx: Ctx): Decision | null {
  const twoNt = twoNtRaiseReply(ctx);
  if (twoNt) return twoNt;
  const h = ctx.h;
  const mine = ctx.mine();
  const partners = ctx.partners();
  if (!mine.length || !partners.length) return null;
  const theirs = theirSuits(ctx);
  let x0 = strainOf(mine[0]);
  if (INTERFERENCE_READ) {
    const k = ctx.ours.findIndex(([w]) => w === ctx.me);
    if (shownSuit(ctx.seq, k, ctx.natural, ctx.contest) !== x0) x0 = null; // my first bid was artificial
  }
  const p = partners[partners.length - 1];
  const lastOurs = ctx.ours[ctx.ours.length - 1];
  const ownRebid = CUE_REPLY_OWN_REBID && partners.length >= 2 && strainOf(partners[0]) === strainOf(p);
  if (isSuit(x0) && mine.length === 1 && theirs.includes(strainOf(p) as Suit) && strainOf(p) !== x0
    && lastOurs[0] === ctx.pd && lastOurs[1] === p && !ownRebid) {
    const x = x0;
    const their = strainOf(p) as Suit;
    if (cueAsks(ctx, p, x)) {
      if (h.stopper(their) && ctx.ok('3NT')) return ['3NT', `${SYM[their]} stopper.`];
      if (isMajor(x) && ctx.ok(`4${x}`)) return [`4${x}`, TO_PLAY];
      const call = ctx.cheapest(x, 4);
      if (call && levelOf(call) <= 4) return [call, `No ${SYM[their]} stopper.`];
    }
    if (h.judge >= 14 || (h.judge >= 12 && h.len[x] >= 6)) {
      if (isMajor(x) && ctx.ok(`4${x}`)) return [`4${x}`, TO_PLAY];
      if (h.stopper(their) && ctx.ok('3NT')) return ['3NT', TO_PLAY];
      if (ctx.ok(`5${x}`)) return [`5${x}`, TO_PLAY];
    }
    const call = ctx.cheapest(x, 2);
    if (call && levelOf(call) <= 4) {
      if (call === `4${x}` || call === `5${x}`) return [call, TO_PLAY];
      return [call, `Minimum, ${SYM[x]}.`];
    }
    return ['Pass', 'Minimum.'];
  }
  if (mine.length === 1 && theirs.includes(strainOf(mine[0]) as Suit) && partners.length
    && lastOurs[0] === ctx.pd && partners.length >= 2) {
    const x = strainOf(partners[partners.length - 1]);
    if (isSuit(x) && strainOf(partners[0]) === x && levelOf(partners[partners.length - 1]) === 4
      && cueAsks(ctx, mine[0], x)) return ['Pass', 'No stopper: no game.'];
    if (CUE_MINOR_GAME !== null && isMinor(x) && strainOf(partners[0]) === x && !ctx.weOpened
      && h.judge >= CUE_MINOR_GAME && h.len[x as Suit] >= 3 && ctx.ok(`5${x}`)
      && (!CUE_MINOR_GAME_SHORT || SUITS.some((s) => s !== x && h.len[s] <= MINOR_SHORT))) return [`5${x}`, TO_PLAY];
    if (isSuit(x) && strainOf(partners[0]) === x && h.judge >= 13) {
      if (isMajor(x) && ctx.ok(`4${x}`)) return [`4${x}`, TO_PLAY];
      if (ctx.ok('3NT')) return ['3NT', TO_PLAY];
    }
    if (isSuit(x)) return ['Pass', 'No game.'];
  }
  return null;
}

/** Responder over 1M (3x), a three-level overcall: with 3+ support and 11+
 *  HCP the cuebid is above three and 3M shows 6-9, so bid game. Before,
 *  these hands passed (deal 346: ♠AK96 ♥K ♦QJ10432 ♣J6 over 1♠ (3♥)). */
export const JUMP_OVERCALL_GAME = true;

/** 1x (2NT Unusual) and responder's three-level cuebids: the cheaper one is
 * a limit raise or better of x, the dearer one 5+ of the fourth suit, game
 * forcing. Their suits came from a 2NT, which `theirSuits` doesn't read, so
 * no rule answered either and the fallback passed: 1♠ (2NT) 3♣ P with
 * ♠AJ543 ♥J42 ♦A74 ♣KT played 3♣ for -200; 5♠ makes (Nov 4 2026). */
export const UNUSUAL_CUE_REPLY = true;
/** The lower cuebid over Michaels of our minor, five of the other minor:
 * opener raises with three, forcing; four of our minor shows the double fit;
 * opener bids game in the longer fit. See gib.py. */
export const DOUBLE_FIT_CUE = true;
/** After the limit cuebid and their bid, opener passes a minimum. See gib.py. */
export const CUE_RAISE_MIN_PASS = true;
export const CUE_RAISE_COMPETE = 12;
/** Opener bids game over the double fit only with this many judgement
 * points; null bids it on any hand. See gib.py. */
export const DOUBLE_FIT_GAME_JUDGE: number | null = 14;

/** [x, their two suits, the fourth suit, start index] when our 1x opening
 * was overcalled with a direct 2NT, their only bid so far. */
function unusualCues(ctx: Ctx): [Suit, Suit[], Suit | null, number] | null {
  const spot = twoSuiterSpot(ctx);
  if (spot) return ctx.calls.length >= spot[3] + 3 ? [spot[0], spot[1], spot[2], spot[3]] : null;
  const i = ctx.calls.findIndex(([, c]) => c !== 'Pass');
  if (i < 0 || ctx.calls.length < i + 3) return null;
  const [w0, c0] = ctx.calls[i];
  const c1 = ctx.calls[i + 1][1];
  const x = strainOf(c0);
  if ((w0 !== ctx.me && w0 !== ctx.pd) || levelOf(c0) !== 1 || !isSuit(x) || c1 !== '2NT'
    || !ctx.theirs.length || ctx.theirs[0][1] !== '2NT') return null;
  const shown = SUITS.filter((s) => s !== x).slice(0, 2);
  const rest = SUITS.filter((s) => s !== x && !shown.includes(s));
  return [x, shown, rest.length ? rest[0] : null, i];
}

/** Answers to responder's cuebids over their Unusual 2NT
 * (`respondOverInterference`). Opener after the limit raise: game with
 * the values the cuebid raise asks for, else the cheapest x; after the
 * game force: the fourth suit with three, a six-card major, 3NT with both
 * their suits stopped, else four of a major. Responder, when opener signs
 * off: game with 13+, as after any cuebid raise. */
function unusualCueReply(ctx: Ctx): Decision | null {
  if (!UNUSUAL_CUE_REPLY) return null;
  const u = unusualCues(ctx);
  if (!u) return null;
  const [x, shown, rest, i] = u;
  const h = ctx.h;
  const after = ctx.calls.slice(i + 2);
  const responder = ctx.iAmOpener() ? ctx.pd : ctx.me;
  if (!after.length || after[0][0] !== responder) return null;
  const cue = after[0][1];
  if (!(shown as string[]).includes(strainOf(cue) as string) || (levelOf(cue) !== 3 && !cueSpotNew(ctx))) return null;
  const limit = strainOf(cue) === limitCueSuit(ctx, shown);
  const stops = shown.every((s) => h.stopper(s));
  const game = (): Decision | null => {
    if (isMajor(x) && ctx.ok(`4${x}`)) return [`4${x}`, TO_PLAY];
    if (stops && ctx.ok('3NT')) return ['3NT', TO_PLAY];
    if (ctx.ok(`5${x}`)) return [`5${x}`, TO_PLAY];
    return null;
  };
  const mine = ctx.mine();
  const partners = ctx.partners();
  // Opener's first rebid.
  if (ctx.iAmOpener() && mine.length === 1 && partners.length === 1 && partners[0] === cue
    && after.length === 2) {
    if (limit) {
      if (h.judge >= 14 || (h.judge >= 12 && h.len[x] >= 6)) {
        const g = game();
        if (g) return g;
      }
      if (CUE_RAISE_MIN_PASS && after[1][1] !== 'Pass' && h.judge < CUE_RAISE_COMPETE) return ['Pass', 'Minimum.'];
      const call = ctx.cheapest(x, 3);
      if (call && (levelOf(call) === 3 || (levelOf(call) === 4 && isMinor(x) && after[1][1] === 'Pass'))) {
        if (CUE_RAISE_MIN_PASS && after[1][1] !== 'Pass') return [call, `Competing, ${SYM[x]}: a little extra.`];
        return [call, `Minimum, ${SYM[x]}.`];
      }
      return ['Pass', 'Minimum.'];
    }
    if (rest !== null && isMajor(rest) && h.len[rest] >= 3 && ctx.ok(`4${rest}`)) {
      return [`4${rest}`, `3+ ${SYM[rest]}. To play.`];
    }
    if (isMajor(x) && h.len[x] >= 6 && ctx.ok(`4${x}`)) return [`4${x}`, `6+ ${SYM[x]}. To play.`];
    if (stops && ctx.ok('3NT')) return ['3NT', `${SYM[shown[0]]} and ${SYM[shown[1]]} stopped.`];
    if (DOUBLE_FIT_CUE && isMinor(rest) && h.len[rest as Suit] >= 3) {
      const call = ctx.cheapest(rest as Suit, 3);
      if (call && levelOf(call) === 3) return [call, `3+ ${SYM[rest as Suit]}. Forcing.`];
    }
    if (isMajor(x) && ctx.ok(`4${x}`)) return [`4${x}`, TO_PLAY];
    if (ctx.ok('3NT')) return ['3NT', TO_PLAY];
    return null;
  }
  // Responder, after the lower cuebid and opener's raise of the fourth suit:
  // four of our minor with four of it shows the double fit, forcing; opener
  // bids game in the longer fit.
  if (DOUBLE_FIT_CUE && !limit && isMinor(rest) && isMinor(x)) {
    const r = rest as Suit;
    if (!ctx.iAmOpener() && mine.length === 1 && mine[0] === cue && partners.length === 2
      && partners[1] === `3${r}` && after.length === 4) {
      if (h.len[x] >= 4 && ctx.ok(`4${x}`)) {
        return [`4${x}`, DOUBLE_FIT_GAME_JUDGE !== null ? `4+ ${SYM[x]}, double fit.` : `4+ ${SYM[x]}, double fit. Forcing.`];
      }
    }
    if (ctx.iAmOpener() && mine.length === 2 && mine[1] === `3${r}` && partners.length === 2
      && partners[0] === cue && partners[1] === `4${x}` && after.length === 6) {
      if (DOUBLE_FIT_GAME_JUDGE !== null && h.judge < DOUBLE_FIT_GAME_JUDGE) {
        if (h.len[x] >= 5) return ['Pass', 'Minimum.'];
        if (ctx.ok(`4${r}`)) return [`4${r}`, `Minimum, ${SYM[r]}.`];
      }
      const call = h.len[x] >= 5 ? `5${x}` : `5${r}`;
      if (ctx.ok(call)) return [call, TO_PLAY];
    }
  }
  // Responder, after the limit raise: opener bid game.
  if (!ctx.iAmOpener() && limit && mine.length === 1 && mine[0] === cue && partners.length === 2
    && ['3NT', `4${x}`, `5${x}`].includes(partners[1]) && ctx.ours[ctx.ours.length - 1][0] === ctx.pd) {
    return ['Pass', 'Game reached.'];
  }
  // Responder, after the limit raise, when opener signed off or passed.
  if (!ctx.iAmOpener() && limit && mine.length === 1 && mine[0] === cue && after.length === 4
    && partners.length <= 2 && (partners.length === 1 || strainOf(partners[1]) === x)) {
    if (h.judge >= 13) {
      const g = game();
      if (g) return g;
    }
    const their = after[1][1];
    if (CUE_RAISE_MIN_PASS && partners.length === 1 && parseBid(their)) {
      // Opener passed their bid with a minimum: responder decides.
      const s = strainOf(their);
      if (isSuit(s) && h.len[s] >= 4 && levelOf(their) <= 3
        && ctx.calls[ctx.calls.length - 1][1] === 'Pass' && ctx.ok('X')) {
        return ['X', `Penalty: 4+ ${SYM[s]}.`];
      }
      const call = ctx.cheapest(x, 3);
      if (call && levelOf(call) === 3) return [call, `Competing, ${SYM[x]}.`];
    }
    return ['Pass', 'No game.'];
  }
  return null;
}

/** Our defense to their two-suited overcall straight over our 1x opening,
 * from bridgebum.com: Michaels (https://www.bridgebum.com/defense_to_michaels.php)
 * and Unusual 2NT (https://www.bridgebum.com/unusual_vs_unusual.php). The
 * double shows values and the wish to penalize at least one of their suits;
 * the cuebid of their higher known suit is a limit raise or better; of the
 * lower one, five of the fourth suit, forcing. gib.py has the full story. */
export const MICHAELS_DEFENSE = true;
/** ...the same over their Unusual 2NT. */
export const UNUSUAL_DEFENSE = true;
/** The double's values, in judgement points. */
export const TWO_SUITER_X_JUDGE = 10;
const TWO_SUITER_X_ALERT = 'Values, penalty interest in their suits.';

function defenseOn(two: string): boolean {
  return two !== '2NT' ? MICHAELS_DEFENSE : UNUSUAL_DEFENSE;
}

type TwoSuiterSpot = [Suit, Suit[], Suit | null, number, string];

/** [x, their known suits low to high, the fourth suit, start index, their
 * call] when our 1x opening was overcalled straight away with Michaels or
 * the Unusual 2NT, still their only bid, with the defense switched on. */
function twoSuiterSpot(ctx: Ctx): TwoSuiterSpot | null {
  const i = ctx.calls.findIndex(([, c]) => c !== 'Pass');
  if (i < 0 || ctx.calls.length < i + 2) return null;
  const [w0, c0] = ctx.calls[i];
  const c1 = ctx.calls[i + 1][1];
  const x = strainOf(c0);
  if ((w0 !== ctx.me && w0 !== ctx.pd) || levelOf(c0) !== 1 || !isSuit(x)) return null;
  if ((c1 !== '2NT' && c1 !== `2${x}`) || !defenseOn(c1)) return null;
  const bids = ctx.theirs.filter(([, c]) => parseBid(c));
  if (!bids.length || bids[0][1] !== c1) return null;
  let known: Suit[];
  if (c1 === '2NT') known = SUITS.filter((s) => s !== x).slice(0, 2);
  else if (isMinor(x)) known = ['H', 'S'];
  else known = [x === 'H' ? 'S' : 'H'];
  const rest = SUITS.filter((s) => s !== x && !known.includes(s));
  return [x, known, rest.length === 1 ? rest[0] : null, i, c1];
}

/** Responder's call straight over their two-suiter (bridgebum, above). */
function twoSuiterResponse(ctx: Ctx): Decision | null {
  const spot = twoSuiterSpot(ctx);
  if (!spot) return null;
  const [x, known, fourth, i, two] = spot;
  if (ctx.iAmOpener() || ctx.calls.length !== i + 2) return null;
  const h = ctx.h;
  const hcp = h.hcp, sup = h.len[x], need = cueSupport(x);
  const unusual = two === '2NT';
  const limit = ctx.cheapest(known[known.length - 1], 2);
  const other = known.length === 2 ? ctx.cheapest(known[0], 2) : null;
  const gf = unusual ? 12 : 10;
  if (other && fourth && h.len[fourth] >= 5 && hcp >= gf && sup < need && levelOf(other) <= 3) {
    const what = unusual ? 'game forcing' : 'forcing';
    return [other, `Cuebid: 5+ ${SYM[fourth]}, ${gf}+ HCP, ${what}. Artificial.`];
  }
  if (limit && sup >= need && hcp >= 10 && levelOf(limit) <= 3) {
    return [limit, `Cuebid: ${need}+ ${SYM[x]}, 10+ HCP. Limit raise or better. Artificial.`];
  }
  const jump = `4${x}`;
  if (isMajor(x) && ctx.ok(jump) && ((sup >= 5 && hcp >= 4 && hcp <= 11) || (sup === 4 && hcp >= 4 && hcp <= 9))) {
    return [jump, `4+ ${SYM[x]}, under 12 HCP. Pre-emptive.`];
  }
  if (isMinor(x) && ctx.ok(jump) && sup >= 5 && hcp >= 4 && hcp <= 9 && ctx.cheapest(x, 2) !== jump) {
    return [jump, `5+ ${SYM[x]}, under 10 HCP. Pre-emptive.`];
  }
  if (sup >= (isMajor(x) ? 3 : need) && hcp >= 6 && hcp <= 9) {
    const call = ctx.cheapest(x, 2);
    if (call && levelOf(call) <= 3) return [call, `${isMajor(x) ? 3 : need}+ ${SYM[x]}, 6-9 HCP. Not forcing.`];
  }
  const naturals = fourth ? [fourth] : MINORS.filter((s) => s !== x);
  const order = [...naturals].sort((a, b) => (h.len[b] - h.len[a]) || (SUITS.indexOf(a) - SUITS.indexOf(b)));
  for (const s of order) {
    const call = ctx.cheapest(s, 2);
    if (h.len[s] >= 5 && hcp >= 6 && hcp <= 9 && call && levelOf(call) <= 3) {
      return [call, `5+ ${SYM[s]}, 6-9 HCP. Not forcing.`];
    }
  }
  const maybe = [...known, ...(!fourth && !unusual ? MINORS : [])];
  if (h.judge >= TWO_SUITER_X_JUDGE && ctx.ok('X')
    && (isMinor(x) || (sup <= 2 && maybe.some((s) => h.len[s] >= 4)))) {
    return ['X', isMajor(x) ? `${TWO_SUITER_X_ALERT.slice(0, -1)}, 2 or fewer ${SYM[x]}.` : TWO_SUITER_X_ALERT];
  }
  return ['Pass', 'Nothing to show.'];
}

/** After responder's values double of their two-suiter: 1x (2x) X (bid).
 * Opener doubles their bid with four of it, rebids a six-card suit, else
 * passes; responder, when that comes round, doubles with four of it (three
 * and 12+ HCP), bids a five-card suit of its own, else passes. Partner's
 * penalty double stands. */
function afterTwoSuiterDouble(ctx: Ctx): Decision | null {
  const spot = twoSuiterSpot(ctx);
  if (!spot) return null;
  const [x, known, , i] = spot;
  const calls = ctx.calls.slice(i + 2);
  if (!calls.length || calls[0][1] !== 'X' || calls[0][0] === ctx.calls[i][0]) return null;
  const after = calls.slice(1).map(([, c]) => c);
  const h = ctx.h;
  if (!after.length || after.includes('XX')) return null;
  const run = after[0];
  const s = parseBid(run) ? strainOf(run) : null;
  if (ctx.iAmOpener() && after.length === 1) {
    if (s && isSuit(s) && s !== x && h.len[s] >= 4 && levelOf(run) <= 3 && ctx.ok('X')) {
      return ['X', `Penalty: 4+ ${SYM[s]}.`];
    }
    if (h.len[x] >= 6) {
      const call = ctx.cheapest(x, 2);
      if (call && levelOf(call) <= 3) return [call, `6+ ${SYM[x]}.`];
    }
    return ['Pass', "Partner's double showed values."];
  }
  if (!ctx.iAmOpener() && after.length === 3 && after[1] === 'Pass' && after[2] === 'Pass' && s && isSuit(s)) {
    if (s !== x && (h.len[s] >= 4 || (h.len[s] >= 3 && h.hcp >= 12)) && ctx.ok('X')) {
      return ['X', `Penalty: 3+ ${SYM[s]}.`];
    }
    const order = [...SUITS].sort((a, b) => (h.len[b] - h.len[a]) || (SUITS.indexOf(a) - SUITS.indexOf(b)));
    for (const t of order) {
      if (t === x || t === s || known.includes(t) || h.len[t] < 5) continue;
      const call = ctx.cheapest(t, 2);
      if (call && levelOf(call) <= 3) return [call, `5+ ${SYM[t]}.`];
    }
    return ['Pass', 'Nothing more to show.'];
  }
  if (after.length >= 2 && after[after.length - 1] === 'Pass' && after[after.length - 2] === 'X'
    && ((ctx.iAmOpener() && after.length === 5) || (!ctx.iAmOpener() && after.length === 3))) {
    return ['Pass', "Partner's double is for penalty."];
  }
  return null;
}

/** The cuebids over their two-suiter follow bridgebum (`MICHAELS_DEFENSE`). */
function cueSpotNew(ctx: Ctx): boolean {
  return twoSuiterSpot(ctx) !== null;
}

/** Which of their suits responder cuebids for a limit raise: bridgebum's
 * higher one (the only one, after Michaels over a major), before the cheaper. */
function limitCueSuit(ctx: Ctx, shown: Suit[]): Suit {
  return cueSpotNew(ctx) ? shown[shown.length - 1] : shown[0];
}

function responderPassed(ctx: Ctx): boolean {
  const [ow, oc] = ctx.ours[0];
  const at = ctx.calls.findIndex(([w, c]) => w === ow && c === oc);
  return ctx.calls.slice(at + 1).some(([w]) => w === ctx.me);
}

function passedResponderRaise(ctx: Ctx, x: Suit): Decision | null {
  const h = ctx.h;
  if (!(PASSED_RESPONDER_RAISE && responderPassed(ctx))) return null;
  if (!(h.len[x] >= preemptSupport(x) || (h.len[x] >= 3 && h.hcp >= 6))) return null;
  const call = ctx.cheapest(x, 2);
  if (call && levelOf(call) === 2) return [call, `3+ ${SYM[x]} (${preemptSupport(x)}+ under 6 HCP). Competing.`];
  return null;
}

/** Responder's free raise of partner's one-level minor needs four, or three
 *  with a side singleton or void (gib.py RESPONDER_MINOR_RAISE_FOUR). */
export const RESPONDER_MINOR_RAISE_FOUR = true;

function thinMinorFreeRaise(ctx: Ctx, x: Suit): boolean {
  return RESPONDER_MINOR_RAISE_FOUR && MINORS.includes(x) && ctx.h.len[x] === 3 && ctx.h.short(x).length === 0;
}

function respondOverInterference(ctx: Ctx, x: Suit): Decision {
  const h = ctx.h;
  const hcp = h.hcp;
  const sup = h.len[x];
  const lb = lastTheirBid(ctx);
  if (!lb) {
    const passed = passedResponderRaise(ctx, x);
    if (passed) return passed;
    if (isMajor(x) && sup >= 4 && hcp >= 10 && ctx.ok('2NT')) return ['2NT', `Jordan: 4+ ${SYM[x]}, 10+ HCP.`];
    if (hcp >= 10 && ctx.ok('XX')) return ['XX', '10+ HCP.'];
    if (sup >= preemptSupport(x) && hcp <= 9 && ctx.ok(`3${x}`)) return [`3${x}`, `${preemptSupport(x)}+ ${SYM[x]}, under 10 HCP. Pre-emptive.`];
    if (sup >= 3 && hcp >= 6) {
      const call = ctx.cheapest(x, 2);
      if (call && levelOf(call) === 2) return [call, `3+ ${SYM[x]}, 6-9 HCP.`];
    }
    // Over the double a jump in a new suit is weak, like a weak jump overcall.
    const long = SUITS.filter((s) => s !== x && h.len[s] >= 6);
    if (long.length && WJO[0] <= hcp && hcp <= WJO[1]) {
      const s = maxBy(long, (t) => [h.len[t], idx(t)]);
      const cheap = ctx.cheapest(s, 1);
      if (cheap) {
        const jump = `${levelOf(cheap) + 1}${s}`;
        if (levelOf(jump) === 2 && ctx.ok(jump)) return [jump, `6+ ${SYM[s]}, 3-9 HCP. Weak jump shift.`];
      }
    }
    for (const s of SUITS) {
      if (s !== x && h.len[s] >= 4 && hcp >= 6 && ctx.ok(`1${s}`)) return [`1${s}`, `4+ ${SYM[s]}, 6+ HCP.`];
    }
    return ['Pass', 'Nothing to show.'];
  }
  const [lvl, their] = parseBid(lb)!;
  if (lb === '2NT' && ctx.theirs.length === 1) {
    const shown = SUITS.filter((s) => s !== x).slice(0, 2);
    const rest = SUITS.filter((s) => s !== x && !shown.includes(s));
    const low = ctx.cheapest(shown[0], 3);
    const high = ctx.cheapest(shown[1], 3);
    if (sup >= cueSupport(x) && hcp >= 10 && low && levelOf(low) === 3) {
      return [low, `Limit raise or better in ${SYM[x]}. Artificial.`];
    }
    if (rest.length && h.len[rest[0]] >= 5 && hcp >= 12 && high && levelOf(high) === 3) {
      return [high, `5+ ${SYM[rest[0]]}, game forcing. Artificial.`];
    }
    if (sup >= 3 && hcp >= 6 && ctx.ok(`3${x}`)) return [`3${x}`, `3+ ${SYM[x]}, competitive.`];
    return ['Pass', 'Nothing to show.'];
  }
  if (their === 'NT') {
    if (hcp >= 9 && ctx.ok('X')) return ['X', '9+ HCP. Penalty.'];
    return ['Pass', 'Nothing to show.'];
  }
  // Over a minor opening the unbid major comes first (see gib.py).
  if (isMinor(x)) {
    const five = NEG_BIDS_FIVE ? fiveCardMajor(ctx, x) : null;
    if (five) return five;
    const neg = negativeDouble(ctx, x, lvl);
    if (neg) return neg;
  }
  let cueTooHigh = false;
  const need = cueSupport(x);
  if (sup >= need && hcp >= 10 && their !== x && isSuit(their)) {
    const call = ctx.cheapest(their, 2);
    // A three-level cuebid needs four trumps or 12+ judgement points (gib.py).
    cueTooHigh = settingsGib.cueLimitAt3 && call !== null && levelOf(call) === 3
      && sup < 4 && h.judge < 12;
    if (call && levelOf(call) <= 3 && !cueTooHigh) return [call, `Cuebid: ${need}+ ${SYM[x]}, 10+ HCP. Artificial.`];
  }
  const passed = passedResponderRaise(ctx, x);
  if (passed) return passed;
  if (sup >= preemptSupport(x) && hcp <= 9 && ctx.ok(`3${x}`) && lvl <= 2
    && rankOf(`3${x}`) > rankOf(ctx.cheapest(x, 1) ?? '1C')) {
    if (ctx.cheapest(x, 2) !== `3${x}`) return [`3${x}`, `${preemptSupport(x)}+ ${SYM[x]}, under 10 HCP. Pre-emptive.`];
  }
  if (sup >= 3 && hcp >= 6 && !thinMinorFreeRaise(ctx, x)) {
    const call = ctx.cheapest(x, 2);
    if (call && levelOf(call) <= 3 && (hcp <= 9 || cueTooHigh)) return [call, raiseAlert(x, `3+ ${SYM[x]}, 6+ HCP.`)];
  }
  if (JUMP_OVERCALL_GAME && isMajor(x) && lvl === 3 && isSuit(their)
    && sup >= 3 && hcp >= 11 && ctx.ok(`4${x}`)) {
    return [`4${x}`, `3+ ${SYM[x]}, 11+ HCP. To play.`];
  }
  for (const s of sortedBy(SUITS, (t) => [h.len[t], idx(t)], true)) {
    if (s === x || s === their) continue;
    const call = ctx.cheapest(s, 1);
    if (!call) continue;
    if (levelOf(call) === 1 && h.len[s] >= 4 && hcp >= 6) return [call, `4+ ${SYM[s]}, 6+ HCP.`];
    if (levelOf(call) === 2 && h.len[s] >= 5 && hcp >= 10) return [call, `5+ ${SYM[s]}, 10+ HCP. Forcing.`];
  }
  const neg = negativeDouble(ctx, x, lvl);
  if (neg) return neg;
  if (isSuit(their) && h.stopper(their) && h.balanced) {
    if (hcp >= 8 && hcp <= 10 && ctx.ok('1NT')) return ['1NT', `8-10 HCP, ${SYM[their]} stopper.`];
    if (hcp >= 11 && hcp <= 12 && ctx.ok('2NT')) return ['2NT', `11-12 HCP, ${SYM[their]} stopper.`];
    if (hcp >= 13 && ctx.ok('3NT')) return ['3NT', `13+ HCP, ${SYM[their]} stopper.`];
  }
  if (sup >= 3 && sup < need && hcp >= 10) {
    const call = ctx.cheapest(x, 2);
    if (call && levelOf(call) <= 3) return [call, raiseAlert(x, `3+ ${SYM[x]}, 6+ HCP.`)];
  }
  return ['Pass', 'Nothing to show.'];
}

/** Cards responder's cuebid raise of partner's 1x opening needs (gib.py). */
function preemptSupport(x: Suit): number {
  return PREEMPT_MINOR_FIVE && isMinor(x) ? 5 : 4;
}

function cueSupport(x: Suit): number {
  if (CUE_MINOR_SUPPORT && isMinor(x)) return x === 'D' ? 4 : 5;
  return 3;
}

function fiveCardMajor(ctx: Ctx, x: Suit): Decision | null {
  const h = ctx.h;
  const theirs = theirSuits(ctx);
  for (const s of sortedBy(MAJORS, (t) => [h.len[t], idx(t)], true)) {
    if (s === x || theirs.includes(s) || h.len[s] < 5) continue;
    const call = ctx.cheapest(s, 1);
    if (!call) continue;
    if (levelOf(call) === 1 && h.hcp >= 6) return [call, `4+ ${SYM[s]}, 6+ HCP.`];
    if (levelOf(call) === 2 && h.hcp >= 10) return [call, `5+ ${SYM[s]}, 10+ HCP. Forcing.`];
  }
  return null;
}

function negativeDouble(ctx: Ctx, x: Suit, lvl: number): Decision | null {
  if (lvl > 3 || !ctx.ok('X')) return null;
  const lb = lastTheirBid(ctx);
  if (ctx.calls[ctx.calls.length - 1][1] !== lb || rankOf(lb as string) > rankOf('3S')) return null;
  const theirs = theirSuits(ctx);
  const unbid = SUITS.filter((s) => s !== x && !theirs.includes(s));
  if (!unbid.length) return null;
  const majors = unbid.filter((s) => isMajor(s));
  const shown = majors.length ? majors : unbid;
  const h = ctx.h;
  if (shown.some((s) => h.len[s] < 4)) return null;
  const need = NEGATIVE[lvl];
  if (h.hcp < need) return null;
  return ['X', `Negative: 4+ ${shown.map((s) => SYM[s]).join(' ')}, ${need}+ HCP.`];
}

function answerNegative(ctx: Ctx, x: Suit): Decision | null {
  const h = ctx.h;
  const lastCall = ctx.calls[ctx.calls.length - 1];
  if (lastCall[0] !== ctx.me && lastCall[0] !== ctx.pd && parseBid(lastCall[1])) return negativeDoubleCompeted(ctx, x);
  const xAt = ctx.calls.findIndex(([w, c]) => w === ctx.pd && c === 'X');
  const before = ctx.calls.slice(0, xAt)
    .filter(([w, c]) => w !== ctx.me && w !== ctx.pd && parseBid(c)).map(([, c]) => c);
  if (!before.length || !isSuit(strainOf(before[before.length - 1]))) {
    return ['Pass', "Partner's double is for penalty."];
  }
  // Each answer says what it shows (see gib.py).
  const theirs = theirSuits(ctx);
  const unbid = SUITS.filter((s) => s !== x && !theirs.includes(s));
  const fours = sortedBy(unbid.filter((s) => h.len[s] >= 4),
    (s) => [isMajor(s) ? 1 : 0, h.len[s], idx(s)], true);
  for (const s of fours) {
    const call = ctx.cheapest(s, 1);
    if (call && levelOf(call) <= 3) return [call, `4+ ${SYM[s]}.`];
  }
  if (fours.length) return ['Pass', 'No room to show my suit.'];
  const denied = [...unbid].reverse().map((s) => SYM[s]).join(' or ');
  if (h.len[x] >= 5) {
    const call = ctx.cheapest(x, 1);
    if (call && levelOf(call) <= 3) return [call, `5+ ${SYM[x]}, fewer than 4 ${denied}.`];
  }
  const call = ctx.cheapest('NT', 1);
  if (call && levelOf(call) <= 2) return [call, `Fewer than 4 ${denied}, fewer than 5 ${SYM[x]}.`];
  return ['Pass', 'Nothing to show.'];
}

/** The negative doubler's second call, 1x (y) X (P) 2z (P), z a new suit
 *  opener showed instead of the suit the double asked for: with more x than
 *  z, or as many, go back to 2x (the user's call, 2026-11-09: 1♦ (1♠) X (P)
 *  2♣ on ♠AQ875 ♥9432 ♦AK4 ♣J passed). Only the cheap preference. */
export const NEG_PREFERENCE = true;

/** [x, y, z] when the auction from its first bid is 1x (y) X (P) 2z (P)
 *  and n more calls, z a suit the double did not ask for, else null. */
function preferenceSpot(ctx: Ctx, n: number): [Suit, Suit, Suit] | null {
  const i = ctx.calls.findIndex(([, c]) => c !== 'Pass');
  if (i < 0 || ctx.calls.length !== i + 6 + n) return null;
  const [[w0, c0], [, c1], [w2, c2], [, c3], [w4, c4], [, c5]] = ctx.calls.slice(i, i + 6);
  const x = strainOf(c0), y = strainOf(c1), z = strainOf(c4);
  if (w2 !== PARTNERS[w0] || w4 !== w0 || c2 !== 'X' || c3 !== 'Pass' || c5 !== 'Pass'
    || levelOf(c0) !== 1 || !isSuit(x) || !isSuit(y) || y === x
    || levelOf(c4) !== 2 || !isSuit(z) || z === x || z === y) {
    return null;
  }
  const unbid = SUITS.filter((s) => s !== x && s !== y);
  const majors = unbid.filter((s) => MAJORS.includes(s));
  if ((majors.length ? majors : unbid).includes(z)) return null;
  return [x, y, z];
}

/** ...and with values the doubler raises our longest fit instead of stopping
 *  in the preference (the user's call, 2026-11-09): 1x then 2z shows 5 of a
 *  major x (4 of a minor) and four of z. 11+ and an eight-card fit invites at
 *  3, 15+ with a major fit bids game; opener accepts on 14+ (a major) or 15+
 *  (a minor: null, never); an 18+ opener over a preference to a major bids
 *  4 of a six-card one or invites with 3x, accepted on 8+. Notrump measured a
 *  loss. null turns the tries off. */
export const NEG_FIT_INVITE_HCP: number | null = 11;
export const NEG_FIT_GAME_HCP = 15;
export const NEG_FIT_ACCEPT_HCP = 14;
export const NEG_FIT_ACCEPT_MINOR_HCP: number | null = null;
export const NEG_OPENER_GAME_HCP: number | null = 18;
export const NEG_OPENER_ACCEPT_HCP = 8;

function openerShows(x: Suit, s: Suit): number {
  return s === x && MAJORS.includes(x) ? 5 : 4;
}

function negativeDoublerFit(ctx: Ctx): Decision | null {
  if (!NEG_PREFERENCE || NEG_FIT_INVITE_HCP === null || ctx.iAmOpener()) return null;
  const spot = preferenceSpot(ctx, 0);
  if (!spot) return null;
  const [x, y, z] = spot;
  const h = ctx.h;
  if (h.hcp < NEG_FIT_INVITE_HCP || SUITS.some((s) => s !== x && s !== y && s !== z && h.len[s] >= 6)) return null;
  const fit = (s: Suit) => h.len[s] + openerShows(x, s);
  const s = fit(z) > fit(x) ? z : x;
  const need = 8 - openerShows(x, s);
  if (h.len[s] < need) return null;
  if (MAJORS.includes(s) && h.hcp >= NEG_FIT_GAME_HCP && ctx.ok(`4${s}`)) {
    return [`4${s}`, `${NEG_FIT_GAME_HCP}+ HCP, ${need}+ ${SYM[s]}. To play.`];
  }
  if (ctx.ok(`3${s}`)) return [`3${s}`, `${NEG_FIT_INVITE_HCP}+ HCP, ${need}+ ${SYM[s]}. Invitational.`];
  return null;
}

function answerFitInvite(ctx: Ctx): Decision | null {
  if (!NEG_PREFERENCE) return null;
  let s: Suit;
  let need: number;
  if (ctx.iAmOpener()) {
    if (NEG_FIT_INVITE_HCP === null) return null;
    const spot = preferenceSpot(ctx, 2);
    if (!spot) return null;
    const [x, , z] = spot;
    const [[w6, c6], [, c7]] = ctx.calls.slice(-2);
    if (w6 !== ctx.pd || c7 !== 'Pass' || (c6 !== `3${x}` && c6 !== `3${z}`)) return null;
    s = strainOf(c6) as Suit;
    const n = MAJORS.includes(s) ? NEG_FIT_ACCEPT_HCP : NEG_FIT_ACCEPT_MINOR_HCP;
    if (n === null) return ['Pass', 'No game in a minor.'];
    need = n;
  } else {
    if (NEG_OPENER_GAME_HCP === null) return null;
    const spot = preferenceSpot(ctx, 4);
    if (!spot) return null;
    const x = spot[0];
    const calls = ctx.calls.slice(-4);
    const want = [`2${x}`, 'Pass', `3${x}`, 'Pass'];
    if (calls.some(([, c], k) => c !== want[k]) || calls[0][0] !== ctx.me) return null;
    s = x;
    need = NEG_OPENER_ACCEPT_HCP + (MAJORS.includes(x) ? 0 : 1);
  }
  const game = MAJORS.includes(s) ? `4${s}` : `5${s}`;
  if (ctx.h.hcp >= need && ctx.ok(game)) return [game, `${need}+ HCP, accepting.`];
  return ['Pass', 'Minimum, declining.'];
}

/** The doubler: 2x with more x than z, or as many, and no six-card suit
 *  of its own to rebid (that was there before, and stays). */
function negativeDoublerPreference(ctx: Ctx): Decision | null {
  if (!NEG_PREFERENCE || ctx.iAmOpener()) return null;
  const spot = preferenceSpot(ctx, 0);
  if (!spot) return null;
  const [x, y, z] = spot;
  const h = ctx.h;
  if (h.len[z] >= 4 || h.len[x] < 2 || h.len[x] < h.len[z]) return null;
  if (SUITS.some((s) => s !== x && s !== y && s !== z && h.len[s] >= 6)) return null;
  const call = `2${x}`;
  if (!ctx.ok(call)) return null;
  return [call, `Preference to ${SYM[x]}.`];
}

/** Opener after 1x (y) X (P) 2z (P) 2x (P): partner chose between my
 *  suits, which promises no fit or values beyond the double, so it stands.
 *  The fallback read it as a raise and bid game (fresh deal 1115, seed 9M). */
function preferenceStands(ctx: Ctx): Decision | null {
  if (!NEG_PREFERENCE || !ctx.iAmOpener()) return null;
  const spot = preferenceSpot(ctx, 2);
  if (!spot) return null;
  const x = spot[0];
  const [[w6, c6], [, c7]] = ctx.calls.slice(-2);
  if (w6 !== ctx.pd || c6 !== `2${x}` || c7 !== 'Pass') return null;
  const h = ctx.h;
  if (NEG_OPENER_GAME_HCP !== null && h.hcp >= NEG_OPENER_GAME_HCP) {
    // A strong opener bids again: the preference shows two or more of x.
    if (MAJORS.includes(x) && h.len[x] >= 6 && ctx.ok(`4${x}`)) {
      return [`4${x}`, `${NEG_OPENER_GAME_HCP}+ HCP, 6+ ${SYM[x]}. To play.`];
    }
    if (MAJORS.includes(x) && ctx.ok(`3${x}`)) return [`3${x}`, `${NEG_OPENER_GAME_HCP}+ HCP. Invitational.`];
  }
  return ['Pass', "Partner's preference stands."];
}

/** Opener after 1x (1y) X (2y): jump in partner's suit, bid game in it, or
 *  double with extra values and no fit. */
export const NEG_COMPETED_JUMP_HCP = 15;
export const NEG_COMPETED_GAME_HCP = 18;
export const NEG_COMPETED_DOUBLE_HCP = 17;

/** [suits partner's negative double promised four of, their suit], or null
 *  if partner's double was not a negative double of a suit overcall. */
function negativePromise(ctx: Ctx, x: Suit): [Suit[], Suit] | null {
  const xAt = ctx.calls.findIndex(([w, c]) => w === ctx.pd && c === 'X');
  const before = ctx.calls.slice(0, xAt)
    .filter(([w, c]) => w !== ctx.me && w !== ctx.pd && parseBid(c)).map(([, c]) => c);
  if (!before.length || !isSuit(strainOf(before[before.length - 1]))) return null;
  const bid = before.map((c) => strainOf(c));
  const unbid = SUITS.filter((s) => s !== x && !bid.includes(s));
  const majors = unbid.filter((s) => isMajor(s));
  return [majors.length ? majors : unbid, strainOf(before[before.length - 1]) as Suit];
}

/** 1x (1y) X (2y): they bid over partner's negative double. With four in
 *  a suit the double promised, bid it -- cheapest with a minimum, a jump with
 *  15-17, game in a major with 18+; else rebid a six-card suit; else double
 *  with 17+ (extra values, no fit); else pass. The fallback used to read
 *  partner here as having passed, and never once bid the fit. */
function negativeDoubleCompeted(ctx: Ctx, x: Suit): Decision | null {
  const promise = negativePromise(ctx, x);
  const xAt = ctx.calls.findIndex(([w, c]) => w === ctx.pd && c === 'X');
  if (promise === null || ctx.calls.length !== xAt + 2) return null;
  const [shown] = promise;
  const h = ctx.h;
  const theirs = theirSuits(ctx);
  const fits = shown.filter((s) => !theirs.includes(s) && h.len[s] >= 4);
  if (fits.length) {
    const s = maxBy(fits, (t) => [h.len[t], -idx(t)]);   // ties: cheaper
    const cheap = ctx.cheapest(s, 2);
    if (cheap && (levelOf(cheap) <= 3 || h.hcp >= NEG_COMPETED_JUMP_HCP)) {
      let lvl = levelOf(cheap);
      if (h.hcp >= NEG_COMPETED_GAME_HCP && isMajor(s)) lvl = Math.max(lvl, 4);
      else if (h.hcp >= NEG_COMPETED_JUMP_HCP) lvl = Math.min(lvl + 1, 4);
      const call = `${lvl}${s}`;
      if (call === cheap) return [call, `4+ ${SYM[s]}, partner's suit.`];
      if (ctx.ok(call)) return [call, `4+ ${SYM[s]}, partner's suit, ${NEG_COMPETED_JUMP_HCP}+ HCP.`];
      return [cheap, `4+ ${SYM[s]}, partner's suit.`];
    }
  }
  if (h.len[x] >= 6) {
    const call = ctx.cheapest(x, 2);
    if (call && levelOf(call) <= 3) return [call, `6+ ${SYM[x]}.`];
  }
  // Only over a two-level bid: higher, partner has no cheap answer, and a
  // forced pass leaves the double in for penalty (deal 334: 3S doubled made).
  if (h.hcp >= NEG_COMPETED_DOUBLE_HCP && levelOf(ctx.calls[ctx.calls.length - 1][1]) <= 2 && ctx.ok('X')) {
    return ['X', `${NEG_COMPETED_DOUBLE_HCP}+ HCP, extra values. Partner may pass for penalty.`];
  }
  return ['Pass', 'Minimum, nothing more to show.'];
}

/** 1x (1y) X (2y) X (P): opener's double shows extra values without a fit
 *  for my suit. Pass for penalty with length and honours in their suit,
 *  else bid: a five-card suit I promised, partner's suit, my promised suit. */
function answerExtrasDouble(ctx: Ctx): Decision | null {
  const seq = ctx.seq;
  if (ctx.iAmOpener() || seq.length !== 3 || seq[1] !== 'X' || seq[2] !== 'X'
    || ctx.ours[1][0] !== ctx.me || ctx.ours[2][0] !== ctx.pd
    || levelOf(seq[0]) !== 1 || !isSuit(strainOf(seq[0]))
    || ctx.calls[ctx.calls.length - 1][1] !== 'Pass') {
    return null;
  }
  const x = strainOf(seq[0]) as Suit;
  const i = ctx.calls.findIndex(([w, c]) => w === ctx.me && c === 'X');
  const after = ctx.calls.slice(i + 1);
  if (after.length !== 3 || !parseBid(after[0][1]) || after[1][0] !== ctx.pd) return null;
  const before = ctx.calls.slice(0, i)
    .filter(([w, c]) => w !== ctx.me && w !== ctx.pd && parseBid(c)).map(([, c]) => c);
  if (!before.length || !isSuit(strainOf(before[before.length - 1]))) return null;
  const y = strainOf(after[0][1]);
  const h = ctx.h;
  if (isSuit(y) && h.len[y] >= 4 && h.top(y, ['A', 'K', 'Q', 'J', '10']) >= 2) {
    return ['Pass', convertAlert(y, 4)];
  }
  const bid = before.map((c) => strainOf(c));
  const unbid = SUITS.filter((s) => s !== x && !bid.includes(s));
  const majors = unbid.filter((s) => isMajor(s));
  const shown = majors.length ? majors : unbid;
  const mine = shown.filter((s) => s !== y);
  const answer = "Natural, answering partner's double.";
  const byLength = [...mine].sort((a, b) => h.len[b] - h.len[a]);
  for (const s of byLength) {
    if (h.len[s] >= 5) {
      const call = ctx.cheapest(s, 2);
      if (call && levelOf(call) <= 3) return [call, answer];
    }
  }
  if (h.len[x] >= 3) {
    const call = ctx.cheapest(x, 2);
    if (call && levelOf(call) <= 3) return [call, "Preference to partner's suit."];
  }
  for (const s of byLength) {
    const call = ctx.cheapest(s, 2);
    if (call && levelOf(call) <= 3) return [call, answer];
  }
  const call = ctx.cheapest(x, 2);
  if (call && levelOf(call) <= 3) return [call, "Preference to partner's suit."];
  return ['Pass', 'Nothing better than defending.'];
}

// ── Runouts after 1NT is doubled ──────────────────────────────────────────────

/** The user's runouts over a penalty double of our 1NT opening (2026-10-28),
 *  DONT-like. Responder: Pass is willing to play (opener may still pull with a
 *  five-card suit); XX one long suit, opener bids 2♣, pass or correct; 2♣
 *  clubs and a higher suit, 2♦ diamonds and a higher, 2♥ hearts and spades,
 *  4+ in each. Opener passes with a fit or bids the next suit up, which
 *  responder passes or corrects. Responder runs only with RUNOUT_MAX HCP or
 *  fewer; with 5+ we have half the deck and 1NT doubled is passed (the user's
 *  pick: 4 measured +0.09 a board, t = 2.2, against 7's +0.07 on 20,000
 *  fresh deals). */
export const NT_RUNOUTS = true;
export const RUNOUT_MAX = 4;
export const RUNOUT_SINGLE = 5;
export const OPENER_PULLS = true;
const RUNOUT_ALERTS: Record<string, string> = {
  XX: 'Runout: one long suit, asks for 2♣. Artificial.',
  '2C': `Runout: 4+ ${SYM.C} and a higher suit.`,
  '2D': `Runout: 4+ ${SYM.D} and a major.`,
  '2H': `Runout: 4+ ${SYM.H} and 4+ ${SYM.S}.`,
};

/** Our side's calls (passes included) since their penalty double of our 1NT
 *  opening, or null if this is not that auction: the double came while 1NT
 *  was the only bid. */
function runoutCalls(ctx: Ctx): Rec[] | null {
  if (!NT_RUNOUTS || !ctx.weOpened || !ctx.seq.length || ctx.seq[0] !== '1NT') return null;
  const us = (w: Seat) => w === ctx.me || w === ctx.pd;
  const bids = ctx.calls.map((r, i) => [i, r] as const).filter(([, [, c]]) => c !== 'Pass');
  if (bids.length < 2) return null;
  const [i, [w, c]] = bids[1];
  if (c !== 'X' || us(w)) return null;
  return ctx.calls.slice(i + 1).filter(([x]) => us(x));
}

// Partner's 2NT over their runout is the Lebensohl relay, answered by
// `ntInterference` (3C), not passed here.
export const LEBENSOHL_AFTER_RUNOUT = true;
// ...and after opener's 3C the relayer bids his long suit, as over an
// overcall (2026-11-13: 1NT X P 2H P 2S 2NT P 3C, and responder passed 3C).
export const LEBENSOHL_RELAYER_FIX = true;

function ntRunout(ctx: Ctx): Decision | null {
  const ours = runoutCalls(ctx);
  if (ours === null) return null;
  const h = ctx.h;
  const opener = ctx.iAmOpener();
  const mine = ours.filter(([w]) => w === ctx.me).map(([, c]) => c);
  const his = ours.filter(([w]) => w === ctx.pd).map(([, c]) => c);
  const interrupted = ctx.theirs.some(([, c]) => parseBid(c) !== null);
  // They ran before we did: the usual competition.
  if (interrupted && ours.every(([, c]) => c === 'Pass')) return null;
  if (!opener && !mine.length) return runoutChoice(ctx);
  if (opener && !mine.length) {
    if (!his.length) return ['Pass', 'Partner may run.'];
    const r = his[0];
    if (interrupted) return ['Pass', 'Nothing to add.'];
    if (r === 'Pass') {
      if (OPENER_PULLS) {
        const five = SUITS.filter((s) => h.len[s] >= 5);
        if (five.length && ctx.ok(`2${five[0]}`)) {
          return [`2${five[0]}`, `5+ ${SYM[five[0]]}, running from 1NT doubled.`];
        }
      }
      return ['Pass', 'Playing 1NT doubled.'];
    }
    if (r === 'XX' && ctx.ok('2C')) {
      return ['2C', 'Forced: partner passes or bids the long suit. Artificial.'];
    }
    if (r === '2C' || r === '2D') {
      const s = strainOf(r) as Suit;
      const up = SUITS[SUITS.indexOf(s) + 1];
      const higher = SUITS.slice(SUITS.indexOf(s) + 1).filter((x) => s === 'C' || MAJORS.includes(x));
      const fit = h.len[s] >= 4 || (h.len[s] === 3 && !higher.some((x) => h.len[x] >= 4));
      if (fit || !ctx.ok(`2${up}`)) return ['Pass', "Fit for partner's first suit."];
      return [`2${up}`, "Pass or correct: asks for partner's other suit. Artificial."];
    }
    if (r === '2H') {
      if (h.len.S > h.len.H && ctx.ok('2S')) return ['2S', `Prefers ${SYM.S}.`];
      return ['Pass', `Prefers ${SYM.H}.`];
    }
    return ['Pass', 'Partner placed the contract.'];
  }
  if (!opener && mine.length === 1 && his.length === 1 && !interrupted) {
    const [r, o] = [mine[0], his[0]];
    if (r === 'XX') {
      const s = h.longest();
      if (o === '2C' && s === 'C') return ['Pass', 'Clubs, to play.'];
      const call = `2${s}`;
      if (ctx.ok(call)) return [call, `Runout: the long suit, ${SYM[s]}.`];
      return ['Pass', 'Nothing to add.'];
    }
    if ((r === '2C' || r === '2D') && (o === '2D' || o === '2H')
      && o === `2${SUITS[SUITS.indexOf(strainOf(r) as Suit) + 1]}`) {
      const s = strainOf(o) as Suit;
      if (h.len[s] >= 4) return ['Pass', 'That is my other suit.'];
      const other = SUITS.slice(SUITS.indexOf(s) + 1).filter((x) => h.len[x] >= 4);
      if (other.length && ctx.ok(`2${other[0]}`)) {
        return [`2${other[0]}`, `Runout: 4+ ${SYM[other[0]]}, the other suit.`];
      }
      return ['Pass', 'Nothing to add.'];
    }
  }
  if (LEBENSOHL_AFTER_RUNOUT && opener && interrupted && ctx.calls.length >= 3
    && ctx.calls[ctx.calls.length - 2][0] === ctx.pd && ctx.calls[ctx.calls.length - 2][1] === '2NT') {
    return null; // the Lebensohl relay is answered with 3C
  }
  if (LEBENSOHL_RELAYER_FIX && !opener && interrupted && mine.length && mine[mine.length - 1] === '2NT'
    && his.length && his[his.length - 1] === '3C' && ctx.calls[ctx.calls.length - 2][0] === ctx.pd) {
    return null; // ...and the relayer then names his suit there
  }
  return ['Pass', 'Nothing to add.'];
}

/** Responder's first call over the double. */
function runoutChoice(ctx: Ctx): Decision {
  const h = ctx.h;
  if (h.hcp > RUNOUT_MAX) return ['Pass', `${RUNOUT_MAX + 1}+ HCP: willing to play 1NT doubled.`];
  const four = SUITS.filter((s) => h.len[s] >= 4);
  let call: string;
  if (four.includes('C') && four.length >= 2) call = '2C';
  else if (four.includes('D') && MAJORS.some((m) => four.includes(m))) call = '2D';
  else if (four.includes('H') && four.includes('S')) call = '2H';
  else if (h.len[h.longest()] >= RUNOUT_SINGLE) call = 'XX';
  else return ['Pass', 'No runout: playing 1NT doubled.'];
  if (!ctx.ok(call)) return ['Pass', 'Nothing to add.'];
  return [call, RUNOUT_ALERTS[call]];
}

/** Stayman, then they bid (1NT-2♣-(2♦), or over the answer): opener still
 *  shows a four-card major it can bid at the same level, and responder's game
 *  force or invitation carries on, as the championship archive's experts did.
 *  Before, both passed whatever they held: a game force passed out (3♦) with a
 *  4-4 heart fit (fresh deals 9642 and 2270, the Smolen measurement).
 *  Responder looks for a major fit only: no 3NT and no 2NT invitation over
 *  their bid, which measured worse (BIDDING.md). */
export const STAYMAN_CONTESTED = true;
/** ...and we still reach our game over their bid (the user, 2026-11-02). A
 *  2NT opener with no major bids 3NT with a stopper, so its pass denies one;
 *  four of their suit and a stopper double for penalty; responder's game
 *  force doubles with four of their suit, else bids 3NT with a stopper, and
 *  without one STAYMAN_NO_STOP decides. See gib.py. */
export const STAYMAN_OPENER_3NT = true;
export const STAYMAN_PENALTY_X = true;
export const STAYMAN_RESPONDER_3NT = true;
export const STAYMAN_NO_STOP: '3NT' | 'X' | null = null;
const STAYMAN_VALUES_X = 'Penalty: values, no major fit.';

/** Did they bid again after our last double? */
function ranFromDouble(ctx: Ctx): boolean {
  const us = (w: Seat) => w === ctx.me || w === ctx.pd;
  let at = -1;
  ctx.calls.forEach(([w, c], i) => { if (c === 'X' && us(w)) at = i; });
  return ctx.calls.slice(at + 1).some(([w, c]) => !us(w) && parseBid(c) !== null);
}

/** Responder's game force with no major fit, over their bid: penalty
 *  double, 3NT, or null to pass. `denied`: opener's pass denied a stopper. */
function staymanNoFit(ctx: Ctx, their: string | null, denied: boolean): Decision | null {
  const h = ctx.h;
  if (!isSuit(their)) return null;
  const t = their as Suit;
  if (STAYMAN_PENALTY_X && h.len[t] >= 4 && ctx.ok('X')) return ['X', STAYMAN_VALUES_X];
  if (STAYMAN_RESPONDER_3NT && h.stopper(t) && ctx.ok('3NT')) return ['3NT', TO_PLAY];
  if (STAYMAN_NO_STOP === '3NT' && !denied && ctx.ok('3NT')) return ['3NT', TO_PLAY];
  if ((STAYMAN_NO_STOP === '3NT' || STAYMAN_NO_STOP === 'X') && ctx.ok('X')) return ['X', STAYMAN_VALUES_X];
  return null;
}

/** Our 1NT/2NT, Stayman unopposed, then they bid. Null when the auction
 *  isn't that, or has gone past the rounds below. */
function staymanContested(ctx: Ctx): Decision | null {
  const seq = ctx.seq;
  const h = ctx.h;
  const base = levelOf(seq[0]);
  const code = ntCodes(base);
  const lvl = base === 1 ? 2 : 3;
  if (seq.length < 2 || seq[1] !== code.stayman) return null;
  const us = (w: string) => w === ctx.me || w === ctx.pd;
  const at = ctx.calls.findIndex(([w, c]) => c === code.stayman && us(w));
  if (ctx.calls.slice(0, at).some(([w, c]) => !us(w) && c !== 'Pass')) return null; // they were in before Stayman
  const lb = lastTheirBid(ctx);
  const their = strainOf(lb);
  const [lo, hi] = ntRange(seq, 0);
  // Opener's answer to Stayman, null when opener passed over their bid.
  const answer = seq.length > 2 && ctx.ours[2][0] === ctx.opener ? seq[2] : null;
  const shown = answer && levelOf(answer) === lvl && isMajor(strainOf(answer)) ? strainOf(answer) as Suit : null;
  const told = answer ? 3 : 2; // our calls when responder bids again
  if (ctx.iAmOpener() && seq.length === 2) {
    for (const m of MAJORS) {
      const call = `${lvl}${m}`;
      if (h.len[m] >= 4 && ctx.ok(call)) return [call, `4+ ${SYM[m]}.`];
    }
    if (isSuit(their)) {
      const t = their as Suit;
      if (STAYMAN_PENALTY_X && h.len[t] >= 4 && h.stopper(t) && ctx.ok('X')) {
        return ['X', `Penalty: 4+ ${SYM[t]}.`];
      }
      if (STAYMAN_OPENER_3NT && base === 2 && h.stopper(t) && ctx.ok('3NT')) {
        return ['3NT', `${SYM[t]} stopper, no major to show.`];
      }
    }
    return ['Pass', 'No major to show.'];
  }
  if (!ctx.iAmOpener() && seq.length === told) {
    const hcp = h.judge;
    if (answer === '3NT' || (answer === 'X' && !ranFromDouble(ctx))) return ['Pass', 'Partner placed the contract.'];
    if (shown && h.len[shown] >= 4) {
      if (hcp + lo >= GAME_MAJOR && ctx.ok(`4${shown}`)) return [`4${shown}`, TO_PLAY];
      if (ctx.ok(`3${shown}`)) return [`3${shown}`, 'Invitational.'];
      return ['Pass', 'No game.'];
    }
    if (hcp + lo >= NT_GAME) {
      const sm = smolenShape(h);
      if (sm && answer === `${lvl}D` && ctx.ok(`3${sm[1]}`)) {
        const [five, four] = sm;
        return [`3${four}`, `Smolen: 5 ${SYM[five]}, 4 ${SYM[four]}, game forcing. Artificial.`];
      }
      for (const m of [...MAJORS].sort((a, b) => h.len[b] - h.len[a])) {
        if (m !== their && m !== shown && h.len[m] >= 5 && ctx.ok(`3${m}`)) {
          return [`3${m}`, `5+ ${SYM[m]}, game forcing.`];
        }
      }
      const denied = base === 2 && STAYMAN_OPENER_3NT && answer === null;
      const game = staymanNoFit(ctx, their, denied);
      if (game) return game;
    } else if (STAYMAN_PENALTY_X && isSuit(their) && h.len[their as Suit] >= 4
      && h.stopper(their as Suit) && ctx.ok('X')) {
      return ['X', STAYMAN_VALUES_X];
    }
    return ['Pass', 'No major fit.'];
  }
  if (ctx.iAmOpener() && seq.length === told + 1) {
    const last = seq[seq.length - 1];
    const five = smolen(seq, 0);
    if (five) {
      if (h.len[five] >= 3 && ctx.ok(`4${five}`)) return [`4${five}`, `3 ${SYM[five]}, to play.`];
      return ctx.ok('3NT') ? ['3NT', `Fewer than 3 ${SYM[five]}, to play.`] : ['Pass', 'Partner placed the contract.'];
    }
    const s = strainOf(last);
    if (last === '2NT' || (s === shown && levelOf(last) === 3)) {
      if (h.judge >= hi - 1) {
        const call = s === shown ? `4${s}` : '3NT';
        if (ctx.ok(call)) return [call, TO_PLAY];
      }
      return ['Pass', 'Minimum, declining.'];
    }
    if (levelOf(last) === 3 && isMajor(s)) {
      if (h.len[s as Suit] >= 3 && ctx.ok(`4${s}`)) return [`4${s}`, TO_PLAY];
      if (ctx.ok('3NT')) return ['3NT', TO_PLAY];
    }
    return ['Pass', 'Partner placed the contract.'];
  }
  return null;
}

/** Negative doubles with Lebensohl over 1NT (2♥/2♠), the user's system (gib.py). */
export const NEG_X_1NT = true;
export const NEG_X_HCP = 8;

/** Our 1NT opening and their 2♥/2♠ straight over it: the last call, or
 *  (`doubled`) followed straight away by our double. */
function negXSpot(ctx: Ctx, doubled = false): boolean {
  if (!NEG_X_1NT || !ctx.seq.length || ctx.seq[0] !== '1NT') return false;
  const i = ctx.calls.findIndex(([, c]) => c === '1NT');
  if (i + 1 >= ctx.calls.length || (ctx.calls[i + 1][1] !== '2H' && ctx.calls[i + 1][1] !== '2S')) return false;
  if (!doubled) return ctx.calls.length === i + 2;
  return i + 2 < ctx.calls.length && ctx.calls[i + 2][1] === 'X';
}

/** Opener, after 1NT (2M) X (P). */
function answerNegX(ctx: Ctx, their: Suit): Decision {
  const h = ctx.h;
  const other: Suit = their === 'H' ? 'S' : 'H';
  if (h.len[their] >= 4) return ['Pass', `4+ ${SYM[their]}: defending.`];
  if (h.len[other] >= 4) {
    const call = ctx.cheapest(other, 2);
    if (call && levelOf(call) <= 3) return [call, `4+ ${SYM[other]}.`];
  }
  if (h.stopper(their)) {
    if (h.hcp >= 16 && ctx.ok('3NT')) return ['3NT', `${SYM[their]} stopper, 16+ HCP.`];
    if (ctx.ok('2NT')) return ['2NT', `${SYM[their]} stopper, 15 HCP.`];
  }
  const m: Suit = h.len.D >= h.len.C ? 'D' : 'C';
  const call = ctx.cheapest(m, 3);
  if (call && levelOf(call) === 3) return [call, `No ${SYM[their]} stopper, 3+ ${SYM[m]}.`];
  return ['Pass', 'Nothing to add.'];
}

/** Responder, after 1NT (2M) X (P) and opener's answer. 10+ HCP is game
 *  opposite the 1NT (NEG_X_GAME): a 4-3 major fit without a stopper, a minor
 *  fit, or 3NT where opener may hold the stopper (the review of PR #62,
 *  2026-11-03: 11 HCP passed 2♠ and 3♣ with 26 between the hands). */
function afterNegX(ctx: Ctx, their: Suit, o: string): Decision {
  const h = ctx.h;
  if (o === 'Pass') return ['Pass', 'Defending.'];
  const gf = h.hcp >= 10;
  const s = strainOf(o);
  const stop = h.stopper(their);
  if ((s === 'H' || s === 'S') && s !== their) {
    if (h.len[s] >= 4 || (NEG_X_GAME && gf && h.len[s] >= 3 && !stop)) {
      return gf && ctx.ok(`4${s}`) ? [`4${s}`, TO_PLAY] : ['Pass', 'To play.'];
    }
  } else if (o === '3NT' || (o === '2NT' && !gf)) {
    return ['Pass', 'To play.'];
  } else if (o === '2NT') {
    return ctx.ok('3NT') ? ['3NT', TO_PLAY] : ['Pass', 'To play.'];
  }
  if (gf) {
    if (stop && ctx.ok('3NT')) return ['3NT', TO_PLAY];
    if (NEG_X_GAME && (s === 'C' || s === 'D') && h.len[s] >= 4) {
      const game = h.hcp >= NEG_X_MINOR_GAME ? `5${s}` : `4${s}`;
      if (ctx.ok(game)) return [game, TO_PLAY];
    }
    // Opener showed the major first: may hold a stopper.
    if (NEG_X_GAME && (s === 'H' || s === 'S') && s !== their && ctx.ok('3NT')) return ['3NT', TO_PLAY];
  }
  return ['Pass', 'To play.'];
}

/** Over their bid after our negative double, 1NT (2M) X (3M): opener bids
 *  four of the other major at the three level or doubles their bid with 4+
 *  of it; responder, after opener's pass, bids 3NT with the stoppers or
 *  doubles with 10+ (the review of PR #62: 3♥ played undoubled against 27). */
export const NEG_X_COMPETE = true;
/** Responder's 10+ HCP reaches game after opener's answer (above). */
export const NEG_X_GAME = true;
export const NEG_X_MINOR_GAME = 12;

function negXIndex(ctx: Ctx): number {
  return ctx.calls.findIndex(([, c]) => c === '1NT');
}

/** 1NT (2M) X (bid): opener's call; 1NT (2M) X (bid) P (P): responder's;
 *  1NT (2M) X (bid) P (P) X (P): opener's again. */
function negXCompeted(ctx: Ctx): Decision | null {
  if (!NEG_X_COMPETE || !negXSpot(ctx, true)) return null;
  const i = negXIndex(ctx);
  const after = ctx.calls.slice(i + 3).map(([, c]) => c);
  if (!after.length || !parseBid(after[0])) return null;
  const h = ctx.h;
  const orig = strainOf(ctx.calls[i + 1][1]) as Suit;
  const bid = after[0];
  const bs = strainOf(bid);
  const their = new Set<Suit>([orig]);
  if (isSuit(bs)) their.add(bs as Suit);
  const other: Suit = orig === 'H' ? 'S' : 'H';
  const rest = after.slice(1).join(' ');
  if (ctx.iAmOpener() && after.length === 1) {
    if (!their.has(other) && h.len[other] >= 4) {
      const call = ctx.cheapest(other, 3);
      if (call && levelOf(call) === 3) return [call, `4+ ${SYM[other]}.`];
    }
    if (isSuit(bs) && h.len[bs as Suit] >= 4 && ctx.ok('X')) return ['X', `Penalty: 4+ ${SYM[bs as Suit]}.`];
    return ['Pass', 'Nothing to add.'];
  }
  if (!ctx.iAmOpener() && rest === 'Pass Pass') {
    if (h.hcp >= 10) {
      if ([...their].every((t) => h.stopper(t)) && ctx.ok('3NT')) return ['3NT', TO_PLAY];
      if (ctx.ok('X')) return ['X', 'Penalty: 10+ HCP.'];
    }
    return ['Pass', 'Nothing more to show.'];
  }
  if ((rest === 'X Pass' && !ctx.iAmOpener()) || (rest === 'Pass Pass X Pass' && ctx.iAmOpener())) {
    return ['Pass', "Partner's double stands."];
  }
  return null;
}

// Systems on over their 2♣ overcall of our 1NT (the user, 2026-11-04):
// double is Stayman, 2♦ and 2♥ transfer, Texas stays. 1NT (2♣) X P 2♦ P P
// passed on ♠JT762 ♥A93 ♦A42 ♣KT, 10 HCP: a transfer to spades, and after
// the denial 2NT. While they only pass after the 2♣, the auction runs as
// 1NT 2♣ would uncontested; other hands keep Lebensohl (below).
// Measured on 60,000 fresh boards: +0.00 a board. Kept as the user's system.
export const NT_2C_SYSTEMS = true;
// ...but the double promises a four-card major (the user, 2026-11-13). The
// uncontested system also uses Stayman as its invitation with no major
// (1NT 2♣ 2♦ 2NT), so 1NT (2♣) X was explained as Stayman on
// ♠763 ♥KQJ ♦- ♣K976532: seven of their suit, no major. Without a major the
// hand takes the Lebensohl answers below (which pass it).
export const NT_2C_X_MAJOR = false;
// The double's alert: the uncontested system's Stayman, which may hold no
// major (an invitation), and Lebensohl's double, which holds one.
const STAYMAN_DOUBLE = 'Stayman: a 4-card major, or invitational values. Artificial.';
// Their bid over our Stayman double (1NT (2♣) X (2♦)): the auction runs as
// Stayman contested (STAYMAN_CONTESTED): opener shows a four-card major it
// can bid at the two level, responder raises or carries on. Before, opener's
// 2♠ had no agreed meaning and the robots passed.
export const STAYMAN_X_CONTESTED = false;
// Systems on keeps the minor transfers too (the user, 2026-11-13): 2NT
// transfers to clubs and 3♣ to diamonds, as over 1NT uncontested. Before,
// only the double and 2♦/2♥ ran, and a long minor took Lebensohl.
export const NT_2C_MINOR_TRANSFERS = true;

/** 1NT (2♣) X, our double Stayman, then they bid again: answered as
 *  1NT P 2♣ and their bid (`staymanContested`). */
function staymanXContested(ctx: Ctx): Decision | null {
  const seq = ctx.seq;
  const calls = ctx.calls;
  if (!(STAYMAN_X_CONTESTED && NT_2C_SYSTEMS && STAYMAN_CONTESTED
        && seq.length >= 2 && seq[0] === '1NT' && seq[1] === 'X')) return null;
  const us = (w: Seat) => w === ctx.me || w === ctx.pd;
  const i = calls.findIndex(([, c]) => c === '1NT');
  if (i + 2 >= calls.length || calls[i + 1][1] !== '2C' || calls[i + 2][1] !== 'X'
      || calls[i + 2][0] === ctx.opener
      || calls.slice(0, i).some(([w, c]) => !us(w) && c !== 'Pass')) return null;
  // Theirs only passes: systems on.
  if (!calls.slice(i + 3).some(([w, c]) => !us(w) && c !== 'Pass')) return null;
  const mapped: Rec[] = [...calls.slice(0, i + 1), [calls[i + 1][0], 'Pass'],
    [calls[i + 2][0], '2C'], ...calls.slice(i + 3)];
  const ours = mapped.filter(([w, c]) => us(w) && c !== 'Pass');
  return staymanContested(ctx.reread({
    calls: mapped,
    ours,
    theirs: mapped.filter(([w, c]) => !us(w) && c !== 'Pass'),
    seq: ours.map(([, c]) => c),
  }));
}

/** `ctx` with our calls read as `seq`, for the uncontested notrump system. */
function withSeq(ctx: Ctx, seq: string[]): Ctx {
  return ctx.reread({ seq });
}

// With the minor transfers on over their 2♣, 2NT is the club transfer, so
// Lebensohl's 2NT relay is gone there; a minor transfer wants six (the user,
// 2026-11-13), so the weak five-card diamond hand passes 2♣.

/** Our 1NT, their 2♣ straight after it, and nothing else from them. */
function nt2CSystemsOn(ctx: Ctx): boolean {
  const seq = ctx.seq;
  if (!NT_2C_SYSTEMS || !seq.length || seq[0] !== '1NT'
      || ctx.theirs.length !== 1 || ctx.theirs[0][1] !== '2C') return false;
  const i = ctx.calls.findIndex(([, c]) => c === '1NT');
  return i + 1 < ctx.calls.length && ctx.calls[i + 1][1] === '2C';
}

function nt2CSystems(ctx: Ctx): Decision | null {
  const seq = ctx.seq;
  if (!nt2CSystemsOn(ctx)) return null;
  const asOpened = withSeq(ctx, seq.map((c, k) => (k === 1 && c === 'X' ? '2C' : c)));
  if (seq.length === 1) {
    if (ctx.iAmOpener() || ctx.calls[ctx.calls.length - 1][1] !== '2C') return null;
    const decision = ntResponse(asOpened, 1, NT1[0], NT1[1]);
    if (decision[0] === '2C' && NT_2C_X_MAJOR) {
      if (!MAJORS.some((m) => ctx.h.len[m] >= 4)) return null;
      if (ctx.ok('X')) return ['X', 'Stayman: 4+ cards in a major. Artificial.'];
    }
    if (decision[0] === '2C' && ctx.ok('X')) return ['X', STAYMAN_DOUBLE];
    if (['2D', '2H', '4D', '4H'].includes(decision[0]) && ctx.ok(decision[0])) return decision;
    if (NT_2C_MINOR_TRANSFERS && ['2NT', '3C'].includes(decision[0]) && ctx.ok(decision[0])) return decision;
    return null;
  }
  if (!['X', '2D', '2H', ...(NT_2C_MINOR_TRANSFERS ? ['2NT', '3C'] : [])].includes(seq[1])) return null;
  if (seq.length === 2 && ctx.iAmOpener() && seq[1] !== 'X') {
    return ntOpenerAnswer(asOpened, 1, seq[1], NT1[0], NT1[1]);
  }
  if (seq.length === 3 && !ctx.iAmOpener()) {
    return placed(ctx, ntResponderSecond(asOpened, 1, asOpened.seq, NT1[0], NT1[1]));
  }
  if (seq.length === 4 && ctx.iAmOpener()) {
    return placed(ctx, ntOpenerThird(asOpened, 1, asOpened.seq, NT1[0], NT1[1]));
  }
  return null;
}

// Our 1NT overcall of their one-level suit, then their suit bid, (1x) 1NT
// (2y) ?: a bid of opener's suit x is never natural, as the 1NT bidder
// already stops it (the user, 2026-12-08). It is Stayman: 10+ HCP and four
// cards in a major neither of them bid, game forcing. The 1NT bidder shows
// such a major, else bids 3NT; partner raises a fit to game, else 3NT.
// False: x is natural (5+, to play at two, game forcing at three).
export const NT_OVERCALL_STAYMAN = true;
export const NT_OVERCALL_STAYMAN_ALERT = "Stayman: 10+ HCP, 4 cards in a major they haven't bid. Artificial.";
// ...and Texas stays on there (the user, 2026-12-08): game values and six
// of a major neither of them bid, 4♦ for hearts and 4♥ for spades; the 1NT
// bidder completes it. Never a natural game in opener's suit.
export const NT_OVERCALL_TEXAS = true;

/** Their opening suit when our first call was a 1NT overcall of it. */
function ntOvercallOpening(ctx: Ctx): Suit | null {
  if (!(NT_OVERCALL_STAYMAN && NT_OVERCALL_LEBENSOHL) || ctx.weOpened || !ctx.seq.length || ctx.seq[0] !== '1NT') {
    return null;
  }
  const openingCall = ctx.calls.find(([, c]) => c !== 'Pass');
  const first = openingCall ? openingCall[1] : '';
  const s = strainOf(first);
  if (levelOf(first) !== 1 || !isSuit(s)) return null;
  return s as Suit;
}

/** The rounds after partner's (or my) Stayman bid of opener's suit. */
function ntOvercallStayman(ctx: Ctx, opened: Suit, their: string | null): Decision | null {
  const seq = ctx.seq;
  const h = ctx.h;
  const unbid = MAJORS.filter((m) => m !== opened && m !== their);
  const texasMap: Record<string, Suit> = { '4D': 'H', '4H': 'S' };
  const texas = seq.length >= 2 ? (texasMap[seq[1]] ?? null) : null;
  if (NT_OVERCALL_TEXAS && texas !== null && unbid.includes(texas)) {
    if (ctx.iAmOpener() && seq.length === 2) {
      if (ctx.ok(`4${texas}`)) return [`4${texas}`, `Completing the transfer to ${SYM[texas]}.`];
      return ['Pass', 'No room.'];
    }
    if (seq.length >= 3) return ['Pass', 'Partner placed the contract.'];
    return null;
  }
  if (seq.length < 2 || strainOf(seq[1]) !== opened) return null;
  if (ctx.iAmOpener() && seq.length === 2) {
    for (const m of sortedBy(unbid, (t) => [-h.len[t]])) {
      const call = ctx.cheapest(m, 2);
      if (h.len[m] >= 4 && call && levelOf(call) <= 4) return [call, `4+ ${SYM[m]}, answering Stayman.`];
    }
    if (ctx.ok('3NT')) return ['3NT', 'No four-card major to show.'];
    return ['Pass', 'No room.'];
  }
  if (!ctx.iAmOpener() && seq.length === 3) {
    const answer = seq[2];
    const s = strainOf(answer);
    if (answer === '3NT' || levelOf(answer) >= 4) return ['Pass', 'Partner placed the contract.'];
    if (isMajor(s) && h.len[s as Suit] >= 4 && ctx.ok(`4${s}`)) return [`4${s}`, TO_PLAY];
    if (ctx.ok('3NT')) return ['3NT', TO_PLAY];
    return ['Pass', 'No room.'];
  }
  if (seq.length >= 4) return ['Pass', 'Partner placed the contract.'];
  return null;
}

function ntInterference(ctx: Ctx): Decision | null {
  const seq = ctx.seq;
  const h = ctx.h;
  const lb = lastTheirBid(ctx);
  if (!lb) return uncontested(ctx);
  const first = seq[0];
  const lastCall = ctx.calls[ctx.calls.length - 1];
  if (NT_2C_SYSTEMS && TRANSFER_INTERFERED && first === '1NT') {
    const interfered = transferInterfered(ctx, '1NT', '2C');
    // Opener without a fit keeps the old answers (a penalty double).
    if (interfered && !(ctx.iAmOpener() && interfered[0] === 'Pass')) return interfered;
  }
  const systems = nt2CSystems(ctx);
  if (systems) return systems;
  const staymanX = staymanXContested(ctx);
  if (staymanX) return staymanX;
  if (STAYMAN_CONTESTED && (first === '1NT' || first === '2NT')) {
    const stayman = staymanContested(ctx);
    if (stayman) return stayman;
  }
  if (first !== '1NT') {
    if (seq.length >= 1 && lastCall[1] !== 'Pass' && h.hcp >= 8) {
      for (const s of SUITS) {
        if (h.len[s] >= 5) {
          const call = ctx.cheapest(s, 1);
          if (call && levelOf(call) <= 3) return [call, natural(s)];
        }
      }
      if (ctx.ok('3NT')) return ['3NT', TO_PLAY];
    }
    return ['Pass', 'Nothing to show.'];
  }
  const their = strainOf(lb);
  const opened = ntOvercallOpening(ctx);
  if (opened && seq.length >= 2) {
    const at = ctx.calls.findIndex(([w, c]) => (w === ctx.me || w === ctx.pd) && c === '1NT');
    const stayman = ntOvercallStayman(ctx, opened, strainOf(ctx.calls[at + 1][1]));
    if (stayman) return stayman;
  }
  if (seq.length === 1 && !ctx.iAmOpener()) {
    if (lb === '2C' && lastCall[1] === '2C' && ctx.ok('X') && MAJORS.some((m) => h.len[m] >= 4) && h.hcp >= 8) {
      return ['X', STAYMAN_DOUBLE];
    }
    if (!negXSpot(ctx) && isSuit(their) && lb !== '2C' && h.len[their] >= 4 && h.hcp >= 8 && ctx.ok('X')) {
      return ['X', 'Penalty: 8+ HCP.'];
    }
    if (negXSpot(ctx) && h.hcp >= NEG_X_HCP && ctx.ok('X')) {
      const t = their as Suit;
      const five = SUITS.some((x) => x !== t && h.len[x] >= 5);
      const other: Suit = t === 'H' ? 'S' : 'H';
      if (h.hcp < 10 ? !five : h.len[other] >= 4 || h.len[t] >= 4 || !(five || h.stopper(t))) {
        return ['X', `Negative: ${NEG_X_HCP}+ HCP.`];
      }
    }
    if (opened && h.hcp >= 10) {
      const unbid = MAJORS.filter((m) => m !== opened && m !== their);
      for (const m of sortedBy(unbid, (t) => [-h.len[t]])) {
        const texas = m === 'H' ? '4D' : '4H';
        if (NT_OVERCALL_TEXAS && h.len[m] >= 6 && ctx.ok(texas)) return [texas, `Texas: 6+ ${SYM[m]}. Artificial.`];
      }
      const call = ctx.cheapest(opened, 2);
      if (unbid.some((m) => h.len[m] === 4) && !unbid.some((m) => h.len[m] >= 5) && call && levelOf(call) <= 3) {
        return [call, NT_OVERCALL_STAYMAN_ALERT];
      }
    }
    if (h.hcp >= 10) {
      for (const s of sortedBy(SUITS, (t) => [h.len[t]], true)) {
        if (s !== their && s !== opened && h.len[s] >= 5) {
          const call = ctx.cheapest(s, 3);
          if (call && levelOf(call) === 3) return [call, `5+ ${SYM[s]}, game forcing.`];
        }
      }
      if ((!isSuit(their) || h.stopper(their)) && ctx.ok('3NT')) return ['3NT', 'Game values, stopper.'];
    }
    for (const s of sortedBy(SUITS, (t) => [h.len[t]], true)) {
      if (s !== their && s !== opened && h.len[s] >= 5) {
        let call = ctx.cheapest(s, 2);
        if (NT_2C_SYSTEMS && lb === '2C' && (call === '2D' || call === '2H')) call = `3${s}`;   // transfers
        if (call && levelOf(call) === 2) return [call, `5+ ${SYM[s]}, to play.`];
        if (call && levelOf(call) === 3 && h.hcp <= 9 && ctx.ok('2NT')) {
          if (nt2CSystemsOn(ctx) && NT_2C_MINOR_TRANSFERS) continue;   // 2NT is the club transfer; 3♣ wants six ♦
          return ['2NT', 'Lebensohl: relay to 3C. Artificial.'];
        }
      }
    }
    return ['Pass', 'Nothing to show.'];
  }
  const competed = negXCompeted(ctx);
  if (competed) return competed;
  if (ctx.iAmOpener() && seq.length === 2 && seq[0] === '1NT' && seq[1] === 'X' && lastCall[1] === 'Pass'
      && isMajor(their) && negXSpot(ctx, true)) {   // not after they ran to 2NT
    return answerNegX(ctx, their as Suit);
  }
  if (!ctx.iAmOpener() && seq.length === 3 && seq[1] === 'X' && negXSpot(ctx, true)) {
    return afterNegX(ctx, strainOf(ctx.calls[negXIndex(ctx) + 1][1]) as Suit, seq[2]);
  }
  if (ctx.iAmOpener() && seq[seq.length - 1] === '2NT' && seq.length === 2) {
    if (ctx.ok('3C')) return ['3C', `Completing the Lebensohl relay, ${SYM.C}.`];
    return ['Pass', 'Relay interrupted.'];
  }
  if (!ctx.iAmOpener() && seq.length === 3 && seq[1] === '2NT' && seq[2] === '3C') {
    for (const s of sortedBy(SUITS, (t) => [h.len[t]], true)) {
      if (h.len[s] >= 5 && s !== opened) {
        if (s === 'C') return ['Pass', 'Clubs, to play.'];
        const call = ctx.cheapest(s, 3);
        if (call && levelOf(call) === 3) return [call, `5+ ${SYM[s]}, to play.`];
      }
    }
    return ['Pass', 'To play.'];
  }
  if (ctx.iAmOpener() && seq.length >= 4 && seq[1] === '2NT' && seq[2] === '3C') {
    return ['Pass', 'Partner signed off.'];
  }
  if (ctx.iAmOpener() && seq.length === 2 && seq[1] === 'X' && lb === '2C') {
    return ntOpenerAnswer(ctx, 1, '2C', NT1[0], NT1[1]);
  }
  if (seq.length >= 2) {
    const ps = ctx.partners();
    const p = ps.length ? ps[ps.length - 1] : null;
    const s = p ? strainOf(p) : null;
    if (isMajor(s) && h.len[s as Suit] >= 3 && levelOf(p) === 3 && ctx.ok(`4${s}`)) return [`4${s}`, TO_PLAY];
    if (p && levelOf(p) === 3 && isSuit(s) && ctx.ok('3NT') && isSuit(their) && h.stopper(their)) {
      return ['3NT', TO_PLAY];
    }
  }
  return ['Pass', 'Nothing to add.'];
}

// ── When they opened ──────────────────────────────────────────────────────────

/** Lead-directing double: a double of their artificial suit bid shows
 *  LEAD_DOUBLE_LEN+ cards there with LEAD_DOUBLE_JUDGE+ judgement points in
 *  the suit, and asks for that lead. Never takeout. See gib.py. */
export const LEAD_DOUBLE = true;
const LEAD_DOUBLE_LEN = 5;
const LEAD_DOUBLE_JUDGE = 4;

const theirArtificial = onceFor((ctx: Ctx, at: number): Suit | null => {
  if (at < 0) return null;
  const [who, call] = ctx.calls[at];
  const s = strainOf(call);
  const us = (w: Seat) => w === ctx.me || w === ctx.pd;
  if (us(who) || !isSuit(s)) return null;
  const ours: number[] = [];
  ctx.calls.slice(0, at).forEach(([w, c], k) => { if (us(w) && c !== 'Pass') ours.push(k); });
  if (ours.length && !theirNtOvercall(ctx, ours, at)) return null;
  const seq = ctx.calls.slice(0, at + 1).filter(([w, c]) => !us(w) && c !== 'Pass').map(([, c]) => c);
  if (LEAD_DOUBLE_MORE && theirConvention(ctx, at, seq)) return s;
  return shownSuit(seq, seq.length - 1) !== s ? s : null;
});

/** More of their artificial suit bids read as artificial (2026-11-17, board
 *  414): Drury and opener's 2♦ over it, new minor forcing, checkback 3♣ and
 *  the short-suit game try 1♥ 2♥ 2♠. See gib.py. */
export const LEAD_DOUBLE_MORE = true;

function theirConvention(ctx: Ctx, at: number, seq: string[]): boolean {
  const i = seq.length - 1;
  const call = seq[i];
  const first = seq[0];
  const x = strainOf(first), y = i >= 1 ? strainOf(seq[1]) : null;
  if (levelOf(first) !== 1 || !isSuit(x)) return false;
  if (isMajor(x) && (i === 1 || i === 2) && seq[1] === '2C') {   // Drury, and 2♦ over it
    let k = at;
    while (!(ctx.calls[k][1] === '2C' && ctx.calls[k][0] !== ctx.me && ctx.calls[k][0] !== ctx.pd)) k--;
    if (ctx.passedHand(ctx.calls[k][0])) return i === 1 || call === '2D';
  }
  if (i === 3 && levelOf(seq[1]) === 1 && isMajor(y)) {
    if (seq[2] === '1NT') return call === (x === 'C' ? '2D' : '2C');   // new minor forcing
    if (seq[2] === '2NT') return call === '3C';                        // checkback
  }
  return i === 2 && first === '1H' && seq[1] === '2H' && seq[2] === '2S';   // short-suit game try
}

/** ...and the same once they overcall our one-level opening with 1NT and we
 *  only pass after it: they play systems on, so 1♠ (1NT) P (2♣) is Stayman,
 *  and a double of it asks for a club lead, not 18+ (the user's call,
 *  2026-11-01). With no lead to ask for, opener just bids on. */
export const THEIR_NT_OVERCALL = true;

function theirNtOvercall(ctx: Ctx, ours: number[], at: number): boolean {
  if (!THEIR_NT_OVERCALL || ours.length !== 1 || !ctx.weOpened) return false;
  const k = ours[0];
  const opening = ctx.calls[k][1];
  return levelOf(opening) === 1 && isSuit(strainOf(opening)) && k + 1 < at
    && ctx.calls[k + 1][1] === '1NT';
}

/** Their lead-directing double of our artificial bid takes no room: we bid
 *  on as if they had passed (2026-11-17). See gib.py. */
export const LEAD_DOUBLE_SYSTEMS_ON = true;

function onlyLeadDoubles(ctx: Ctx): boolean {
  const us = (w: Seat) => w === ctx.me || w === ctx.pd;
  const theirs: number[] = [];
  ctx.calls.forEach(([w, c], k) => { if (!us(w) && c !== 'Pass') theirs.push(k); });
  if (!theirs.length) return false;
  return theirs.every((k) => {
    const [who, call] = ctx.calls[k];
    return call === 'X' && theirArtificial(new Ctx(who, [], ctx.auction), k - 1) !== null;
  });
}

function leadDouble(ctx: Ctx): Decision | null {
  const s = theirArtificial(ctx, ctx.calls.length - 1);
  if (s && ctx.ok('X') && ctx.h.len[s] >= LEAD_DOUBLE_LEN && ctx.h.suitJudge(s) >= LEAD_DOUBLE_JUDGE) {
    return ['X', `Lead-directing: ${LEAD_DOUBLE_LEN}+ ${SYM[s]}, ${LEAD_DOUBLE_JUDGE}+ judgement points there.`];
  }
  return null;
}

function wasLeadDouble(ctx: Ctx, seat: Seat): boolean {
  const at = ctx.calls.findIndex(([w, c]) => w === seat && c !== 'Pass');
  return LEAD_DOUBLE && at >= 0 && ctx.calls[at][1] === 'X' && theirArtificial(ctx, at - 1) !== null;
}

/** Did `player` make a lead-directing double? It then never bids again
 *  (`leadDoublerPasses` in ai.ts). See gib.py. */
export function leadDoubler(player: Seat, auction: AuctionState): boolean {
  return kept(auction, `lead double ${player}`, () => wasLeadDouble(new Ctx(player, [], auction), player));
}

/** Lessons from championship auctions (2026-10-29): in the pass-out seat
 *  after 1x P P, every overcall and takeout floor drops BALANCE_DISCOUNT HCP,
 *  and no weak jump. See gib.py. */
export const BALANCE = true;
export const BALANCE_DISCOUNT = 4;

/** In the pass-out seat after their weak two, 2x P P, the two-level overcall
 *  floor drops BALANCE_WEAK_TWO HCP for a six-card suit, and a three-level
 *  balance needs six cards (the user's deals, 2026-11-03). See gib.py. */
export const BALANCE_WEAK_TWO = 3;
export const BALANCE_WEAK_TWO_LEN = 6;

/** The balancing takeout double over their weak two, 2x P P X, on shape:
 *  at most BALANCE_WEAK_TWO_X_SHORT of their suit, 3+ in each other suit and
 *  BALANCE_WEAK_TWO_X HCP (one fewer with a void); partner, who passed the
 *  weak two directly, leaves it in with WEAK_TWO_X_PENALTY+ of their suit and
 *  two of its top five honours (the user's deal, 2026-11-21). See gib.py. */
export const BALANCE_WEAK_TWO_X: number | null = 8;
export const BALANCE_WEAK_TWO_X_SHORT = 1;
export const WEAK_TWO_X_PENALTY: number | null = 5;

/** Their opening, a suit bid at the one or two level, when I am in the
 *  pass-out seat after it (1x P P or 2x P P); else null. */
function passOutOver(ctx: Ctx): string | null {
  if (ctx.calls.length < 3 || ctx.calls.slice(-2).some(([, c]) => c !== 'Pass')) return null;
  const bids = ctx.calls.filter(([, c]) => c !== 'Pass');
  if (bids.length !== 1 || bids[0][0] === ctx.me || bids[0][0] === ctx.pd
    || levelOf(bids[0][1]) > 2 || !isSuit(strainOf(bids[0][1]))) return null;
  return bids[0][1];
}

/** The HCP discount in the pass-out seat after 1x P P. */
function balancing(ctx: Ctx): number {
  const opening = passOutOver(ctx);
  return BALANCE && opening && levelOf(opening) === 1 ? BALANCE_DISCOUNT : 0;
}

/** Am I in the pass-out seat after their weak two, 2x P P? */
function weakTwoBalance(ctx: Ctx): boolean {
  const opening = passOutOver(ctx);
  return BALANCE_WEAK_TWO > 0 && opening !== null && levelOf(opening) === 2 && opening !== '2C';
}

// Systems on over our penalty double of their 1NT opening (the user's
// call, 2026-11-04): 1NT P P X P with ♠AT6543 ♥72 ♦J9 ♣Q54 passed, and
// transferring to spades would have found the better fit. While they bid
// nothing more, the doubler's partner answers as over a 1NT opening, but
// pulls the double only with a transfer (Jacoby or Texas) to a 5+ major;
// every other hand leaves it in. Measured with the two below, 60,000 fresh
// boards: 0.00 a board. Kept as the user's system.
export const NT_X_SYSTEMS = true;
// Once partner has bid again after doubling their 1NT, their bid is not
// the double: I answer it (ai.py does), no longer "Penalty double: passing".
export const NT_X_ADVANCE_FIX = true;
// They bid again after our transfer: the doubler doubles a notrump bid
// (we hold the balance), else completes the transfer with 3+ cards up to
// the three level; the transfer bidder without game values has said all.
export const NT_X_INTERFERED = true;
const NT_X_TRANSFERS: Record<string, Suit> = { '2D': 'H', '2H': 'S', '4D': 'H', '4H': 'S' };
// Stayman over our penalty double of their 1NT (the user, 2026-11-21:
// "that's what a user would expect ... probably just garbage Stayman").
// Whoever bids 2♣, the doubler answers it as Stayman. 'all': the doubler's partner also bids
// 2♣ Stayman whenever it would over a 1NT opening (invitational or better,
// never weak), and the doubler answers it as over 1NT. 'weak': garbage
// Stayman instead: 7 or fewer HCP with 4+ in both majors; over 2♦ it bids
// 2♥, pass or correct. null: only transfers pull the double (Nov 4).
// Measured: 'all' -0.003 a board, 'weak' -0.03. The user chose 'weak', cost
// and all: good hands still pass the double.
export const NT_X_STAYMAN: 'all' | 'weak' | null = 'weak';
export const NT_X_STAYMAN_HCP = 7;

/** Their only bid is a 1NT opening and our first call doubled it. */
function penaltyXOf1NT(ctx: Ctx): boolean {
  return !ctx.weOpened && ctx.seq.length > 0 && ctx.seq[0] === 'X'
    && ctx.theirs.length === 1 && ctx.theirs[0][1] === '1NT';
}

// ...and when they double the transfer and partner passes it (fewer than
// three), the transfer bidder bids the suit himself, as over 1NT P 2♥ (X).
// All of this holds for the transfers over their 2♣ of our 1NT too (the
// review of PR #65, 2026-11-05: 1NT (2♣) 2♥ (X) P (P) P played 2♥ doubled
// on ♥93; opener passed with three spades, reading 2♥ as natural).
export const TRANSFER_INTERFERED = true;
// ...and over our own 1NT overcall of their one-level opening.
export const NT_OVERCALL_INTERFERED = true;

/** Our first call was `lead` over their `theirFirst`, partner then made a
 *  systems-on transfer, and they have called over it. */
function transferInterfered(ctx: Ctx, lead: string, theirFirst: string): Decision | null {
  const seq = ctx.seq;
  const us = (w: Seat) => w === ctx.me || w === ctx.pd;
  if (seq.length < 2 || seq[0] !== lead || !(seq[1] in NT_X_TRANSFERS)
      || !ctx.theirs.length || ctx.theirs[0][1] !== theirFirst) return null;
  const at = ctx.calls.map(([w, c], k) => [w, c, k] as const)
    .filter(([w, c]) => us(w) && c !== 'Pass')[1][2];
  const before = ctx.calls.slice(0, at).filter(([w, c]) => !us(w) && c !== 'Pass');
  if (ctx.calls[at][0] === ctx.opener || before.length !== 1 || before[0][1] !== theirFirst) return null;
  if (!ctx.calls.slice(at + 1).some(([w, c]) => !us(w) && c !== 'Pass')) return null;
  const s = NT_X_TRANSFERS[seq[1]];
  const last = ctx.calls[ctx.calls.length - 1];
  if (ctx.me === ctx.opener && seq.length === 2) {
    if (last[1] !== 'Pass' && strainOf(last[1]) === 'NT' && ctx.ok('X')) return ['X', 'Penalty.'];
    const call = ctx.cheapest(s, 2);
    if (ctx.h.len[s] >= 3 && call && levelOf(call) <= 3) return [call, `Completing the transfer to ${SYM[s]}.`];
    return ['Pass', 'Nothing to add.'];
  }
  if (ctx.me !== ctx.opener) {
    const hb = ctx.auction.highestBid;
    if (TRANSFER_INTERFERED && seq.length === 2 && hb && hb[2] === ctx.me && `${hb[0]}${hb[1]}` === seq[1]) {
      const call = ctx.cheapest(s, 2);
      if (call && ctx.ok(call)) return [call, `5+ ${SYM[s]}, to play.`];
    }
    if (ctx.h.judge + NT1[0] < GAME_MAJOR) return ['Pass', 'Weak: transfer to play.'];
  }
  return null;
}

function ntXInterfered(ctx: Ctx): Decision | null {
  if (!NT_X_INTERFERED || ctx.weOpened) return null;
  return transferInterfered(ctx, 'X', '1NT');
}

function ntXSystems(ctx: Ctx): Decision | null {
  if (!NT_X_SYSTEMS) return null;
  if (!penaltyXOf1NT(ctx)) return ntXInterfered(ctx);
  const asOpened = withSeq(ctx, ['1NT', ...ctx.seq.slice(1)]);
  if (ctx.seq.length === 1) {
    if (ctx.me === ctx.opener) return null;
    const decision = ntResponse(asOpened, 1, NT1[0], NT1[1]);
    if (decision[0] in NT_X_TRANSFERS) return decision;
    if (NT_X_STAYMAN === 'all' && decision[0] === '2C') return decision;
    if (NT_X_STAYMAN === 'weak' && ctx.h.hcp <= NT_X_STAYMAN_HCP
        && MAJORS.every((m) => ctx.h.len[m] >= 4) && ctx.ok('2C')) {
      return ['2C', `Stayman: weak, 4+ ${SYM.H} and 4+ ${SYM.S}. Artificial.`];
    }
    return ['Pass', 'Penalty double: passing.'];
  }
  if (NT_X_STAYMAN === 'weak' && ctx.seq[1] === '2C') {
    const garbage = ntXGarbage(ctx);
    if (garbage) return garbage;
  }
  return notrump(asOpened, 0);
}

/** 1NT (P P) X P 2♣ on a weak hand with both majors: the doubler's
 *  partner places the contract, and the doubler picks a major. */
function ntXGarbage(ctx: Ctx): Decision | null {
  const seq = ctx.seq;
  const h = ctx.h;
  if (seq.length === 3 && h.hcp <= NT_X_STAYMAN_HCP) {
    if (seq[2] === '2D' && ctx.ok('2H')) return ['2H', `Weak, 4+ ${SYM.H} and 4+ ${SYM.S}: pass or correct.`];
    return ['Pass', 'Weak: to play.'];
  }
  if (seq.length === 4 && seq[2] === '2D' && seq[3] === '2H') {
    if (h.len.S > h.len.H && ctx.ok('2S')) return ['2S', `Longer ${SYM.S}.`];
    return ['Pass', 'Partner placed the contract.'];
  }
  if (seq.length === 5 && seq[2] === '2D' && seq[3] === '2H') return ['Pass', 'Partner placed the contract.'];
  return null;
}

// Our 1NT overcall of a one-level opening, then they bid a suit straight
// over it, (1x) 1NT (2y) ?: we play it as over our 1NT opening (the user's
// call, 2026-12-08, REQUIREMENTS B2): Lebensohl's 2NT relay, a two-level suit
// to play, a three-level suit game forcing, the negative and penalty doubles,
// and the later rounds, all ntInterference's. 3x2,000 fresh deals:
// +0.02/+0.11/+0.14 a board (37 auctions changed, 22 better, 8 worse).
// False: GIB's catch-all passes ("No game.").
export const NT_OVERCALL_LEBENSOHL = true;

function ntOvercallLebensohl(ctx: Ctx): Decision | null {
  const openingCall = ctx.calls.find(([, c]) => c !== 'Pass');
  const first = openingCall ? openingCall[1] : '';
  if (levelOf(first) !== 1 || first === '1NT') return null;
  const i = ctx.calls.findIndex(([w, c]) => (w === ctx.me || w === ctx.pd) && c === '1NT');
  if (i + 1 >= ctx.calls.length) return null;
  const nxt = ctx.calls[i + 1][1];
  const parsed = parseBid(nxt);
  if (!parsed || !(SUITS as readonly string[]).includes(parsed[1])) return null;
  return ntInterference(ctx);
}

function theyOpened(ctx: Ctx): Decision | null {
  const seq = ctx.seq;
  if (!seq.length) return defend(ctx);
  const systems = ntXSystems(ctx);
  if (systems) return systems;
  if (NT_OVERCALL_INTERFERED && !ctx.ntOvercall) {
    // Our 1NT overcall, partner's transfer, then they doubled it: the
    // systems-on rule is off, so both partners fell to the general rules.
    const openingCall = ctx.calls.find(([, c]) => c !== 'Pass');
    const first = openingCall ? openingCall[1] : '';
    if (seq[0] === '1NT' && levelOf(first) === 1 && first !== '1NT') {
      const interfered = transferInterfered(ctx, '1NT', first);
      if (interfered) return interfered;
    }
  }
  if (NT_OVERCALL_LEBENSOHL && !ctx.ntOvercall && seq[0] === '1NT') {
    const leb = ntOvercallLebensohl(ctx);
    if (leb) return leb;
  }
  const mine = ctx.mine();
  const partners = ctx.partners();
  if (wasLeadDouble(ctx, ctx.me) && !partners.length) return ['Pass', 'My double showed my suit, for the lead.'];
  if (wasLeadDouble(ctx, ctx.pd) && !mine.length) return ['Pass', "Partner's double asks for a lead."];
  const responsive = answerResponsive(ctx) ?? responsiveGame(ctx);
  if (responsive) return responsive;
  if (DOUBLE_THEN_SUIT) {
    const s = doublerSuit(ctx, ctx.pd);
    if (s && partners.length === 2 && ctx.ours[ctx.ours.length - 1][0] === ctx.pd) {
      return raiseDoublerSuit(ctx, s);
    }
    if (takeoutDoubler(ctx, ctx.me) && mine.length === 1 && mine[0] === 'X') {
      const decision = doublerNewSuit(ctx);
      if (decision) return decision;
    }
  }
  if (TAKEOUT_1NT_ADVANCE) {
    const nt = afterTakeout1nt(ctx);
    if (nt) return nt;
  }
  if (TAKEOUT_NT_ADVANCE) {
    const nt = afterTakeoutNt(ctx);
    if (nt) return nt;
  }
  const minor = answerMinorAsk(ctx);
  if (minor) return minor;
  const relay = answerRelay(ctx);
  if (relay) return relay;
  const cue = answerCuebid(ctx);
  if (cue) return cue;
  if (partners.length && !mine.length) return advance(ctx);
  if (mine.length && !partners.length && defendWasWeak(ctx, mine[0])) return ['Pass', 'Already described: weak.'];
  return cuebidRaiseReply(ctx);
}

/** (1NT) 2♥/2♠ (P) 2NT asks for the overcaller's minor; no branch answered it.
 *  Answered only when their 1NT is their only bid (gib.py has the figures). */
export const MINOR_ASK_ANSWER = true;
/** ...and over their double of the 2♥/2♠ too. */
export const MINOR_ASK_OVER_X = true;

/** Our 2♥/2♠ over their 1NT showed the major and a 4+ minor, and partner's
 *  2NT asked which: bid it, at the three level. */
function answerMinorAsk(ctx: Ctx): Decision | null {
  const mine = ctx.mine();
  const partners = ctx.partners();
  if (!MINOR_ASK_ANSWER || mine.length !== 1 || (mine[0] !== '2H' && mine[0] !== '2S')
      || partners.length !== 1 || partners[0] !== '2NT'
      || ctx.ours[ctx.ours.length - 1][0] !== ctx.pd) return null;
  const theirs = ctx.theirs.map(([, c]) => c).filter((c) => c !== 'Pass');
  const k = ctx.calls.findIndex(([w, c]) => w === ctx.me && c === mine[0]);
  const doubled = MINOR_ASK_OVER_X && theirs.length === 2 && theirs[0] === '1NT' && theirs[1] === 'X'
    && ctx.calls[k + 1][1] === 'X';
  if (!(theirs.length === 1 && theirs[0] === '1NT') && !doubled) return null;
  const h = ctx.h;
  const m: Suit = h.len.C >= h.len.D ? 'C' : 'D';
  const call = ctx.cheapest(m, 3);
  if (call && levelOf(call) === 3) return [call, `4+ ${SYM[m]}, answering 2NT.`];
  return ['Pass', 'No room.'];
}

/** (1NT) 2♣ (P) 2♦ (P): partner's 2♦ is a relay, pass or correct, and no
 *  branch answered it: `continuation` bid 3♦ on a diamond one-suiter
 *  (board 79, gib.py has the deal). The overcaller now passes with
 *  diamonds and names any other suit. */
export const RELAY_ANSWER = true;

/** Our 2♣ over their 1NT showed one long suit and partner's 2♦ relay asked
 *  which: pass with diamonds, else bid the suit. Only while they have bid
 *  nothing but the 1NT. */
function answerRelay(ctx: Ctx): Decision | null {
  const mine = ctx.mine();
  const partners = ctx.partners();
  if (!RELAY_ANSWER || mine.length !== 1 || mine[0] !== '2C'
      || partners.length !== 1 || partners[0] !== '2D'
      || ctx.ours[ctx.ours.length - 1][0] !== ctx.pd) return null;
  const theirs = ctx.theirs.map(([, c]) => c).filter((c) => c !== 'Pass');
  if (theirs.length !== 1 || theirs[0] !== '1NT' || ctx.current() !== '2D') return null;
  const s = ctx.h.longest();
  if (s === 'D') return ['Pass', `Long ${SYM.D}, to play.`];
  return [ctx.cheapest(s, 2)!, `The long suit, ${SYM[s]}.`];
}

/** Was `seat`'s first call a takeout double: they opened, its partner had
 *  not bid, and the double was of a suit bid through 4♥ (not a lead-directing
 *  double of an artificial bid)? */
/** (1x) X (2x) X (P): partner's responsive double (`advance`) shows the two
 *  unbid suits, and no branch answered it: the fallback read it as penalty
 *  and passed (the gap analysis, 2026-11-04). The doubler now bids the
 *  better of the two at its cheapest level, and never passes it. */
export const RESPONSIVE_ANSWER = true;

/** My takeout double, their new bid, partner's double of it, and only
 *  passes since: partner's responsive double, which I must answer. */
function partnerResponsive(ctx: Ctx): boolean {
  const mine = ctx.mine();
  const partners = ctx.partners();
  if (!RESPONSIVE_ANSWER || mine.length !== 1 || mine[0] !== 'X' || partners.length !== 1
      || partners[0] !== 'X' || !takeoutDoubler(ctx, ctx.me)) return false;
  let at = -1;
  ctx.calls.forEach(([w], i) => { if (w === ctx.pd) at = i; });
  const before = at > 0 ? ctx.calls[at - 1] : null;
  const opening = ctx.calls.find(([, c]) => c !== 'Pass')?.[1] ?? null;
  return !!(before && before[0] !== ctx.me && before[0] !== ctx.pd && parseBid(before[1])
    && before[1] !== opening && ctx.calls.slice(at + 1).every(([, c]) => c === 'Pass'));
}

function answerResponsive(ctx: Ctx): Decision | null {
  if (!partnerResponsive(ctx)) return null;
  const theirs = theirSuits(ctx);
  const unbid = SUITS.filter((s) => !theirs.includes(s)).slice(-2);
  if (unbid.length < 2) return null;
  const s = maxBy(unbid, (x) => [ctx.h.len[x], idx(x)]);
  const call = ctx.cheapest(s, 1);
  if (!call || levelOf(call) > 4) return null;
  return [call, `Answering the responsive double, ${SYM[s]}.`];
}

/** My responsive double, partner's answer in a major I hold four of: game
 *  with RESPONSIVE_GAME_HCP+ (null: off), whether they compete or not. */
export const RESPONSIVE_GAME_HCP: number | null = 11;

function responsiveGame(ctx: Ctx): Decision | null {
  const partners = ctx.partners();
  const mine = ctx.mine();
  if (RESPONSIVE_GAME_HCP === null || mine.length !== 1 || mine[0] !== 'X'
      || partners.length !== 2 || partners[0] !== 'X' || !takeoutDoubler(ctx, ctx.pd)) return null;
  let me = -1;
  let answer = -1;
  ctx.calls.forEach(([w], i) => { if (w === ctx.me) me = i; if (w === ctx.pd) answer = i; });
  if (answer < me) return null;
  // Responsive only: my double came straight over their new suit bid. Not a
  // penalty double of 1NT (1D X 1NT X P 2H: partner ran, weak), nor a late
  // double after passing.
  const at = ctx.calls.findIndex(([w, c]) => w === ctx.me && c === 'X');
  const before = at > 0 ? ctx.calls[at - 1] : null;
  const opening = ctx.calls.find(([, c]) => c !== 'Pass')?.[1] ?? null;
  if (!before || before[0] === ctx.pd || !parseBid(before[1])
      || !isSuit(strainOf(before[1])) || before[1] === opening) return null;
  const s = strainOf(ctx.calls[answer][1]);
  // A major they bid is partner's cuebid (1H X 2H X P 3H), not a suit to play.
  if (!isSuit(s) || !MAJORS.includes(s) || theirSuits(ctx).includes(s) || ctx.h.len[s] < 4
      || ctx.h.hcp < RESPONSIVE_GAME_HCP) return null;
  const game = `4${s}`;
  if (!ctx.ok(game)) return null;
  return [game, `4+ ${SYM[s]}, ${RESPONSIVE_GAME_HCP}+ HCP. Game after the responsive double.`];
}

function takeoutDoubler(ctx: Ctx, seat: Seat): boolean {
  if (ctx.weOpened || wasLeadDouble(ctx, seat)) return false;
  for (let i = 0; i < ctx.calls.length; i++) {
    const [w, c] = ctx.calls[i];
    if (w === PARTNERS[seat] && c !== 'Pass') return false;
    if (w === seat && c !== 'Pass') {
      if (c !== 'X') return false;
      const bid = ctx.calls.slice(0, i).reverse().find(([, b]) => parseBid(b))![1];
      return isSuit(strainOf(bid)) && rankOf(bid) <= rankOf('4H');
    }
  }
  return false;
}

/** The strain of the suit bid at call i, when no one has named it before. */
function newSuitAt(ctx: Ctx, i: number): Suit | null {
  const s = strainOf(ctx.calls[i][1]);
  if (!isSuit(s) || ctx.calls.slice(0, i).some(([, c]) => strainOf(c) === s)) return null;
  return s;
}

/** The new suit `seat` bid as its next call after a takeout double. */
function doublerSuit(ctx: Ctx, seat: Seat): Suit | null {
  if (!takeoutDoubler(ctx, seat)) return null;
  const bids: number[] = [];
  ctx.calls.forEach(([w, c], i) => { if (w === seat && c !== 'Pass') bids.push(i); });
  if (bids.length < 2) return null;
  // Partner's responsive double asked for this suit: it is an answer at any
  // strength, not the 18+ double-then-suit.
  if (DOUBLER_SUIT_NOT_ANSWER && ctx.calls.slice(bids[0], bids[1])
    .some(([w, c]) => w === PARTNERS[seat] && c === 'X')) return null;
  return newSuitAt(ctx, bids[1]);
}

/** The length the doubler's new suit shows at this call's level. */
const doublerLen = (call: string) =>
  (DOUBLER_SUIT_LEN3 && levelOf(call) >= 3 ? DOUBLER_SUIT_LEN3 : 5);

const doublerAlert = (call: string) =>
  `${doublerLen(call)}+ ${SYM[strainOf(call) as Suit]}, ${DOUBLER_SUIT_HCP}+ HCP. `
  + 'Doubled first: too strong to overcall.';

/** My takeout double, then my own suit: DOUBLER_SUIT_HCP+ and five cards.
 *  With four of partner's suit, the raise branches answer instead. */
function doublerNewSuit(ctx: Ctx): Decision | null {
  const h = ctx.h;
  if (h.hcp < DOUBLER_SUIT_HCP) return null;
  const named = new Set(ctx.calls.map(([, c]) => strainOf(c)));
  const pSuits = ctx.partners().map(strainOf).filter(isSuit);
  if (pSuits.some((s) => h.len[s] >= 4)) return null;
  const own = SUITS.filter((s) => !named.has(s) && h.len[s] >= 5);
  if (!own.length) return null;
  const s = maxBy(own, (x) => [h.len[x], idx(x)]);
  const call = ctx.cheapest(s, 1);
  if (call && levelOf(call) <= DOUBLER_SUIT_LEVEL) return [call, doublerAlert(call)];
  if (call && DOUBLER_SUIT_LEN3 && levelOf(call) === 3 && h.len[s] >= DOUBLER_SUIT_LEN3) {
    return [call, doublerAlert(call)];
  }
  return null;
}

/** Partner doubled, then bid a new suit: 18+ HCP, 5+ cards. Raise it on
 *  three, to game when DOUBLER_SUIT_JUDGE and my judgement points reach it.
 *  Without support the general branches answer. */
function raiseDoublerSuit(ctx: Ctx, s: Suit): Decision | null {
  const h = ctx.h;
  if (h.len[s] < 3) return null;
  const game = `${isMajor(s) ? 4 : 5}${s}`;
  if (h.judge + DOUBLER_SUIT_JUDGE >= (isMajor(s) ? GAME_MAJOR : GAME) && ctx.ok(game)) {
    return [game, `3+ ${SYM[s]}, game values. To play.`];
  }
  if (h.hcp >= DOUBLER_RAISE_HCP) {
    const call = ctx.cheapest(s, 1);
    if (call && call !== game && levelOf(call) <= 4) {
      return [call, raiseAlert(s, `3+ ${SYM[s]}, ${DOUBLER_RAISE_HCP}+ HCP.`)];
    }
  }
  return ['Pass', 'Not enough to raise.'];
}

/** Is our side's last call partner's bid of a suit they bid? */
function partnerCuebid(ctx: Ctx): boolean {
  const last = ctx.ours[ctx.ours.length - 1];
  return Boolean(last && last[0] === ctx.pd && theirSuits(ctx).includes(strainOf(last[1]) as Suit));
}

/** Partner cuebid their suit over my takeout double (1♥ X P 2♥): forcing,
 *  so I never pass it. See gib.py. */
export const CUE_ANSWER = true;
export const CUE_ANSWER_3NT = 15;

function answerCuebid(ctx: Ctx): Decision | null {
  const mine = ctx.mine();
  if (!CUE_ANSWER || mine.length !== 1 || mine[0] !== 'X' || !takeoutDoubler(ctx, ctx.me)
    || !partnerCuebid(ctx) || ctx.partners().length !== 1
    || ctx.calls[ctx.calls.length - 1][1] !== 'Pass') return null;
  const h = ctx.h;
  const named = new Set(ctx.calls.map(([, c]) => strainOf(c)));
  const their = strainOf(ctx.ours[ctx.ours.length - 1][1]) as Suit;
  const pick = (xs: Suit[]) => xs.reduce((a, b) =>
    h.len[b] > h.len[a] || (h.len[b] === h.len[a] && SUITS.indexOf(b) > SUITS.indexOf(a)) ? b : a);
  const majors = (['H', 'S'] as Suit[]).filter((x) => !named.has(x) && h.len[x] >= 4);
  if (majors.length) {
    const s = pick(majors);
    const call = ctx.cheapest(s, 1);
    if (call) return [call, `4+ ${SYM[s]}. Answering the cuebid.`];
  }
  if (h.stopper(their)) {
    if (h.hcp >= CUE_ANSWER_3NT && ctx.ok('3NT')) {
      return ['3NT', `${SYM[their]} stopper, ${CUE_ANSWER_3NT}+ HCP. Answering the cuebid.`];
    }
    if (ctx.ok('2NT')) return ['2NT', `${SYM[their]} stopper. Answering the cuebid.`];
  }
  const own = (['C', 'D'] as Suit[]).filter((x) => !named.has(x));
  if (!own.length) return null;
  const s = pick(own);
  const call = ctx.cheapest(s, 1);
  return call ? [call, 'No 4-card major or stopper. Answering the cuebid.'] : null;
}

/** A takeout doubler's new suit always reads the 18+ alert, and a hand
 *  without 18+ and five cards passes instead, whichever branch chose it --
 *  unless partner's last call cuebid their suit: that forces an answer, and
 *  the answer is the doubler's best suit at any strength. */
export function doublerGuard(player: Seat, cards: Card[], auction: AuctionState,
  decision: Decision): Decision {
  if (!DOUBLE_THEN_SUIT) return decision;
  const ctx = new Ctx(player, cards, auction);
  const s = strainOf(decision[0]);
  const mine = ctx.mine();
  if (!isSuit(s) || mine.length !== 1 || mine[0] !== 'X' || !takeoutDoubler(ctx, player)
    || ctx.calls.some(([, c]) => strainOf(c) === s) || partnerCuebid(ctx)
    || partnerResponsive(ctx)) return decision;
  const leb = lebensohlWeakTwo(ctx);                   // its own meanings
  if (leb && leb[0] === decision[0]) return decision;
  if (ctx.h.hcp >= DOUBLER_SUIT_HCP && ctx.h.len[s] >= doublerLen(decision[0])) {
    return [decision[0], doublerAlert(decision[0])];
  }
  return ['Pass', 'Doubled: a new suit would show 18+.'];
}

// The takeout doubler raising partner's advance shows extras (see gib.py,
// ADVANCE_RAISE_HCP): the user's training deal 136, 2026-11-21.
const ADVANCE_RAISE_HCP: number | null = 16;
const ADVANCE_RAISE_LEN = 4;
const ADVANCE_RAISE_3_HCP = 19;

function advanceRaiseAlert(call: string): string {
  return `3+ ${SYM[strainOf(call) as Suit]} support, ${ADVANCE_RAISE_HCP}+ HCP. Extras after the double.`;
}

export function advanceRaiseGuard(player: Seat, cards: Card[], auction: AuctionState,
  decision: Decision): Decision {
  if (ADVANCE_RAISE_HCP === null) return decision;
  const ctx = new Ctx(player, cards, auction);
  const s = strainOf(decision[0]);
  const mine = ctx.mine();
  const partners = ctx.partners();
  if (!isSuit(s) || mine.length !== 1 || mine[0] !== 'X' || !takeoutDoubler(ctx, player)
    || partners.length !== 1 || theirSuits(ctx).includes(strainOf(partners[0]) as Suit)) return decision;
  if (theirSuits(ctx).includes(s) && s !== strainOf(partners[0])) {
    // The doubler's cuebid of their suit after partner's advance (see gib.py).
    return ctx.h.hcp >= DOUBLER_SUIT_HCP
      ? [decision[0], `Cuebid: ${DOUBLER_SUIT_HCP}+ HCP, a strong hand.`]
      : ['Pass', 'Doubled: a cuebid would show 18+.'];
  }
  if (strainOf(partners[0]) !== s || theirSuits(ctx).includes(s)) return decision;
  // In competition the raise is a competitive one and stays (see gib.py).
  const at = ctx.calls.findIndex(([w, c]) => w === player && c === 'X');
  if (ctx.calls.slice(at + 1).some(([w, c]) => w !== player && w !== ctx.pd && c !== 'Pass')) {
    return decision[1].endsWith('points. Limited.')
      ? [decision[0], decision[1].replace('Limited.', 'Competing after the double.')]
      : decision;
  }
  const h = ctx.h;
  if ((h.len[s] >= ADVANCE_RAISE_LEN && h.hcp >= ADVANCE_RAISE_HCP)
    || (h.len[s] >= 3 && h.hcp >= ADVANCE_RAISE_3_HCP)) {
    return [decision[0], advanceRaiseAlert(decision[0])];
  }
  return ['Pass', 'Minimum double: no raise of the advance.'];
}

function defendWasWeak(ctx: Ctx, call: string): boolean {
  const firstTheir = ctx.calls.find(([, c]) => c !== 'Pass');
  if (!firstTheir || !isSuit(strainOf(call))) return false;
  const s = strainOf(call) as Suit;
  for (let lvl = 1; lvl < 8; lvl++) {
    if (rankOf(`${lvl}${s}`) > rankOf(firstTheir[1])) return levelOf(call) > lvl;
  }
  return false;
}

function openingBidOnly(ctx: Ctx): string | null {
  const bids = ctx.calls.filter(([, c]) => c !== 'Pass');
  if (bids.length !== 1) return null;
  return bids[0][1];
}

/** Our first call over their one-level suit opening with an eight-card major
 *  and 9-15 HCP: game in it at once. */
export const BLAST_GAME = true;
export const BLAST_LEN = 8;
export const BLAST_HCP: readonly [number, number] = [9, 15];

function blastGame(ctx: Ctx, opening: string | null, their: string): Decision | null {
  const h = ctx.h;
  if (!BLAST_GAME || !opening || levelOf(opening) !== 1 || !isSuit(their)
    || !(BLAST_HCP[0] <= h.hcp && h.hcp <= BLAST_HCP[1])) {
    return null;
  }
  for (const m of ['S', 'H'] as const) {
    if (m !== their && h.len[m] >= BLAST_LEN && ctx.ok(`4${m}`)) {
      return [`4${m}`, `${BLAST_LEN}+ ${SYM[m]}, ${BLAST_HCP[0]}-${BLAST_HCP[1]} HCP. To play.`];
    }
  }
  return null;
}

/** Fourth seat over (1x) P (1NT) P? -- they bid a suit and a 1NT response,
 *  partner passed: a natural 5+ suit at the two level, else a takeout double
 *  (the user's challenge deal 206, 2026-11-10). Was always a pass. */
export const OVER_NT_RESPONSE: 'overcall' | 'x' | null = 'x';
export const OVER_NT_RESPONSE_HCP: readonly [number, number] = [12, 17];
export const OVER_NT_RESPONSE_LEN = 5;
export const OVER_NT_RESPONSE_X: readonly [number, number] = [12, 18];

function overNtResponse(ctx: Ctx): Decision | null {
  if (!OVER_NT_RESPONSE) return null;
  const seq = ctx.theirs.map(([, c]) => c);
  if (seq.length !== 2 || seq[1] !== '1NT' || levelOf(seq[0]) !== 1
    || !isSuit(strainOf(seq[0])) || ctx.seq.length
    || ctx.calls.some(([w, c]) => w === ctx.pd && c !== 'Pass')) {
    return null;
  }
  const h = ctx.h;
  const [lo, hi] = OVER_NT_RESPONSE_HCP;
  const their = strainOf(seq[0]) as Suit;
  const own = SUITS.filter((s) => s !== their && h.len[s] >= OVER_NT_RESPONSE_LEN);
  if (own.length && lo <= h.hcp && h.hcp <= hi) {
    const s = maxBy(own, (x) => [h.len[x], SUITS.indexOf(x)]);
    const call = `2${s}`;
    if (ctx.ok(call)) return [call, `${OVER_NT_RESPONSE_LEN}+ ${SYM[s]}, ${lo}-${hi} HCP. Overcall.`];
  }
  if (OVER_NT_RESPONSE === 'x' && ctx.ok('X')) {
    const [xlo, strong] = OVER_NT_RESPONSE_X;
    let shape = h.len[their] <= 2 && SUITS.every((s) => s === their || h.len[s] >= 3);
    if (MINORS.includes(their) && h.len.H >= 4 && h.len.S >= 4 && h.len[their] <= 3) shape = true;
    if ((shape && h.hcp >= xlo) || h.hcp >= strong) return ['X', `Takeout: ${xlo}+ HCP.`];
  }
  return null;
}

// After their 1NT opening, a three-level simple overcall needs six cards; a
// five-card hand passes (gib.py OVERCALL_3_AFTER_1NT, 2026-11-13).
export const OVERCALL_3_AFTER_1NT = 6;

function firstBid1nt(ctx: Ctx): boolean {
  return (ctx.calls.find(([, c]) => c !== 'Pass')?.[1] ?? null) === '1NT';
}

// The penalty double of their 1NT opening is for strong balanced hands (the
// user's call, 2026-11-13). null: any 15+ doubles. 'cappelletti': an
// unbalanced hand makes its Cappelletti call, doubling only without one.
// 'two': only two-suiters bid; a one-suiter still doubles. 'strict': an
// unbalanced hand bids Cappelletti or passes.
export const NT_X_SHAPE: 'cappelletti' | 'two' | 'strict' | null = 'two';

/** No takeout double of their game once both opponents have bid
 *  constructively: the double is for penalty (the user, 2026-11-22, training
 *  deal 374). Part scores keep the takeout double. See gib.py. */
export const GAME_PENALTY_X = true;

/** Did their constructive auction reach game? Both bid, a one-level, 1NT, 2C
 *  or 2NT opening (not a pre-empt), and the game call is not a jump. See
 *  `game_values_shown` in gib.py. */
export function gameValuesShown(theirs: [Seat, string][], lb: string): boolean {
  if (!isGameBid(lb) || new Set(theirs.map(([w]) => w)).size !== 2) return false;
  const bids = theirs.map(([, c]) => c).filter((c) => parseBid(c) !== null);
  const first = bids[0];
  if (levelOf(first) > 1 && !['1NT', '2C', '2NT'].includes(first)) return false;
  if (bids.length < 2) return false;
  return levelOf(lb) - levelOf(bids[bids.length - 2]) <= 1;
}

function defend(ctx: Ctx): Decision | null {
  const h = ctx.h;
  const hcp = h.hcp;
  const theirs = theirSuits(ctx);
  const lb = lastTheirBid(ctx);
  if (lb === null) return null;
  const opening = openingBidOnly(ctx);
  const [lvl, their] = parseBid(lb)!;
  const lead = LEAD_DOUBLE ? leadDouble(ctx) : null;
  if (lead) return lead;

  if (opening === '1NT') {
    const xOk = hcp >= 15 && ctx.ok('X');
    if (xOk && (NT_X_SHAPE === null || h.balanced)) return ['X', '15+ HCP. Penalty.'];
    if (hcp >= 10 || lightOneSuiter(h)) {
      const sixFour = CAPPELLETTI_SIX_FOUR && Math.max(h.len.H, h.len.S) >= 6
        && Math.min(h.len.H, h.len.S) === 4;
      if (sixFour) return ['2C', 'One long suit, 6+. Artificial.'];
      if (h.len.H >= 4 && h.len.S >= 4 && h.len.H + h.len.S >= 9) {
        return ['2D', `4+ ${SYM.H} and 4+ ${SYM.S}. Artificial.`];
      }
      for (const m of MAJORS) {
        if (h.len[m] >= 5 && MINORS.some((x) => h.len[x] >= 4)) return [`2${m}`, `5+ ${SYM[m]} and a 4+ minor.`];
      }
      if (h.len.C >= 5 && h.len.D >= 5) return ['2NT', `5+ ${SYM.C} and 5+ ${SYM.D}.`];
      if (h.shape[0] >= 6 && !(xOk && NT_X_SHAPE === 'two')) return ['2C', 'One long suit, 6+. Artificial.'];
    }
    if (xOk && (NT_X_SHAPE === 'cappelletti' || NT_X_SHAPE === 'two')) return ['X', '15+ HCP. Penalty.'];
    return ['Pass', 'No action over 1NT.'];
  }
  if (opening === '2C' || their === 'NT') return overNtResponse(ctx) ?? ['Pass', 'No action.'];

  const game = LONG_GAME ? longGame(ctx, SUITS.filter((s) => !theirs.includes(s))) : null;
  if (game) return game;
  const blast = blastGame(ctx, opening, their);
  if (blast) return blast;
  if (opening && levelOf(opening) === 1 && hcp >= TWO_SUITED_MIN) {
    const fives = SUITS.filter((s) => s !== their && h.len[s] >= 5);
    if (fives.length >= 2) {
      const cue = `2${their}`;
      if (isMinor(their) && fives.includes('H') && fives.includes('S') && ctx.ok(cue)) {
        return [cue, `Michaels: 5+ ${SYM.H} and 5+ ${SYM.S}. Artificial.`];
      }
      const other: Suit = their === 'H' ? 'S' : 'H';
      if (isMajor(their) && fives.includes(other) && fives.some((s) => isMinor(s)) && ctx.ok(cue)) {
        return [cue, `Michaels: 5+ ${SYM[other]} and a 5+ minor. Artificial.`];
      }
      const low = SUITS.filter((s) => s !== their).slice(0, 2);
      if (low.every((s) => fives.includes(s)) && ctx.ok('2NT')) {
        return ['2NT', `Unusual: 5+ ${SYM[low[0]]} and 5+ ${SYM[low[1]]}, 8+ HCP.`];
      }
    }
  }
  if ((opening === '2H' || opening === '2S') && h.len.C >= 5 && h.len.D >= 5) {
    if (hcp >= 16 && ctx.ok(`4${their}`)) return [`4${their}`, 'Both minors, 5-5, 16+ HCP. Artificial.'];
    if (hcp >= 10 && hcp <= 15 && ctx.ok('4NT')) return ['4NT', `5+ ${SYM.C} and 5+ ${SYM.D}, 10-15 HCP.`];
  }
  if (lvl === 1 && h.balanced && NT_OVERCALL[0] <= hcp && hcp <= NT_OVERCALL[1]
    && h.stopper(their as Suit) && ctx.ok('1NT')) {
    return ['1NT', `15-18 HCP, balanced, ${SYM[their as Suit]} stopper.`];
  }
  const bal = balancing(ctx);
  if (opening && levelOf(opening) === 1 && WJO[0] <= hcp && hcp <= WJO[1] && !bal) {
    const long = SUITS.filter((s) => s !== their && h.len[s] >= 6);
    if (long.length) {
      const s = maxBy(long, (t) => [h.len[t], idx(t)]);
      const cheap = ctx.cheapest(s, 1);
      if (cheap) {
        const jump = `${levelOf(cheap) + 1}${s}`;
        if (levelOf(jump) <= 3 && ctx.ok(jump)) return [jump, `6+ ${SYM[s]}, 3-9 HCP. Weak jump overcall.`];
      }
    }
  }
  const delayed = delayedMinorBid(ctx);
  if (delayed) return delayed;
  const own = SUITS.filter((s) => !theirs.includes(s) && h.len[s] >= 5);
  if (own.length && hcp <= 17) {
    const s = maxBy(own, (t) => [h.len[t], idx(t)]);
    let call = ctx.cheapest(s, 1);
    const weak2 = weakTwoBalance(ctx);
    if (call && weak2 && levelOf(call) === 3 && h.len[s] < BALANCE_WEAK_TWO_LEN) {
      call = null; // a poor five-card suit at the three level
    }
    if (call) {
      const base = levelOf(call) === 1 ? OVERCALL_1 : OVERCALL_2;
      if (weak2) {
        // One alert for the call, whichever hand holds it.
        const n = BALANCE_WEAK_TWO_LEN;
        const low = base[0] - BALANCE_WEAK_TWO;
        const ok = levelOf(call) === 2 && h.len[s] < n ? base[0] <= hcp && hcp <= base[1]
          : levelOf(call) === 2 ? low <= hcp && hcp <= base[1]
          : 12 <= hcp && hcp <= base[1];
        if (ok) {
          if (levelOf(call) === 2) {
            return [call, `5+ ${SYM[s]} (${n}+ under ${base[0]} HCP), ${low}-${base[1]} HCP. Balancing.`];
          }
          return [call, `${n}+ ${SYM[s]}, 12-${base[1]} HCP. Balancing.`];
        }
      }
      const need = [base[0] - bal, base[1]];
      const three = levelOf(call) === 3 && firstBid1nt(ctx) ? OVERCALL_3_AFTER_1NT : 0;
      if (!weak2 && levelOf(call) <= 3 && need[0] <= hcp && hcp <= need[1] && (levelOf(call) <= 2 || hcp >= 12 - bal)) {
        if (three) {
          if (h.len[s] < three) return ['Pass', 'No action.'];
          return [call, `${three}+ ${SYM[s]}, ${12 - bal}-${need[1]} HCP. Overcall.`];
        }
        if (bal) return [call, `5+ ${SYM[s]}, ${need[0]}-${need[1]} HCP. Balancing.`];
        return [call, `5+ ${SYM[s]}, ${need[0]}-${need[1]} HCP. Overcall.`];
      }
    }
  }
  if (ctx.ok('X') && rankOf(lb) <= rankOf('4H') && isSuit(their)
    && !(GAME_PENALTY_X && gameValuesShown(ctx.theirs, lb))
    && !(LEAD_DOUBLE && theirArtificial(ctx, ctx.calls.length - 1))
    && !(STRONG_2C_NO_TAKEOUT && theirStrong2c(ctx))
    && takeoutAfterNotrump(ctx)) {
    let shapeOk = h.len[their] <= 2 && SUITS.every((s) => s === their || h.len[s] >= 3);
    if (MAJORS_TAKEOUT && (opening === '1C' || opening === '1D') && h.len.H >= 4
      && h.len.S >= 4 && h.len[their] <= 3 && (MAJORS_TAKEOUT_BALANCE || !bal)) {
      shapeOk = true;                 // both majors: the other minor may be short
    }
    const need = (lvl === 1 ? TAKEOUT_MIN : 13) - bal;
    if (BALANCE_WEAK_TWO_X && weakTwoBalance(ctx)) {
      // One alert for the call, whichever hand holds it.
      const low = BALANCE_WEAK_TWO_X - 1;
      const short = h.len[their] <= BALANCE_WEAK_TWO_X_SHORT
        && SUITS.every((s) => s === their || h.len[s] >= 3);
      const floor = BALANCE_WEAK_TWO_X - (h.len[their] === 0 ? 1 : 0);
      if ((short && hcp >= floor) || (shapeOk && hcp >= need) || hcp >= 18) {
        return ['X', `Balancing takeout: ${low}+ HCP. Partner may pass for penalty.`];
      }
    } else if ((shapeOk && hcp >= need) || hcp >= 18) {
      return ['X', bal ? `Balancing takeout: ${need}+ HCP.` : `Takeout: ${need}+ HCP.`];
    }
  }
  if (lvl === 3 && h.balanced && hcp >= 16 && isSuit(their) && h.stopper(their) && ctx.ok('3NT')) {
    return ['3NT', `16+ HCP, ${SYM[their]} stopper.`];
  }
  return ['Pass', 'No action.'];
}

/** After their notrump opening, a takeout double of the suit they land in is
 *  made only over a plain two-level transfer, 1NT (P) 2♦ (P) 2♥ (the user's
 *  call, 2026-11-01: West's 3♥ super accept was doubled, 4♥ made, -420). */
/** Over a one-level minor opening, 4-4 in the majors is enough shape for a
 * takeout double (gib.py MAJORS_TAKEOUT). */
export const MAJORS_TAKEOUT = true;
/** ... and in the balancing seat too (gib.py MAJORS_TAKEOUT_BALANCE). */
export const MAJORS_TAKEOUT_BALANCE = true;
export const NT_TAKEOUT_TRANSFER_ONLY = true;

/** After their strong 2♣ opening our double is never takeout: only the lead
 *  double or the penalty double of their game (gib.py STRONG_2C_NO_TAKEOUT). */
export const STRONG_2C_NO_TAKEOUT = true;

function theirStrong2c(ctx: Ctx): boolean {
  if (ctx.weOpened || !ctx.theirs.length || ctx.theirs[0][1] !== '2C') return false;
  const at = ctx.calls.findIndex(([w, c]) => w === ctx.theirs[0][0] && c === ctx.theirs[0][1]);
  return ctx.calls.slice(0, at).every(([, c]) => c === 'Pass');
}

function takeoutAfterNotrump(ctx: Ctx): boolean {
  const seq = ctx.theirs.map(([, c]) => c);
  if (!NT_TAKEOUT_TRANSFER_ONLY || !seq.length || strainOf(seq[0]) !== 'NT') return true;
  const text = seq.join(' ');
  return text === '1NT 2D 2H' || text === '1NT 2H 2S';
}

/** Partner showed two suits and RHO bid: compete only to the level of a
 *  fit (five opposite), else pass. */
export const TWO_SUITER_FREE = true;

// The two-suiter and minor-ask readings of partner's 2H/2S apply only to an
// overcall made over their 1NT with nobody having bid since (passes aside).
export const CAPPELLETTI_DIRECT_ONLY = true;
/** 6-4 in the majors over their 1NT bids 2♣ (one long suit), not 2♦; 2♦ is
 * for 5-4, 5-5 and 6-5 (the user's pick, 2026-11-22). */
export const CAPPELLETTI_SIX_FOUR = true;

/** A six-card major overcalls their 1NT below 10 HCP at 8+ judgement
 * points (the user's pick, 2026-12-21; measured +0.27/+0.46/+0.90 a filtered
 * board). Null turns each floor off; MAJOR_ONLY keeps it to a major. */
export const CAPPELLETTI_SIX_JP: number | null = 8;
export const CAPPELLETTI_SIX_HCP: number | null = null;
export const CAPPELLETTI_SIX_MAJOR_ONLY = true;

/** A 6+ card suit that may overcall 1NT below 10 HCP. */
function lightOneSuiter(h: Hand): boolean {
  if (h.shape[0] < 6) return false;
  if (CAPPELLETTI_SIX_MAJOR_ONLY && Math.max(h.len.H, h.len.S) < 6) return false;
  return (CAPPELLETTI_SIX_JP !== null && h.judge >= CAPPELLETTI_SIX_JP)
    || (CAPPELLETTI_SIX_HCP !== null && h.hcp >= CAPPELLETTI_SIX_HCP);
}

/** Is partner's first call the first bid after their opening? */
function directOverOpening(ctx: Ctx): boolean {
  let at = -1;
  for (let i = 0; i < ctx.calls.length; i++) {
    if (ctx.calls[i][0] === ctx.pd && ctx.calls[i][1] !== 'Pass') { at = i; break; }
  }
  return ctx.calls.slice(0, at).filter(([, c]) => c !== 'Pass').length === 1;
}

/** 2x P P X P, my call: partner's balancing double of their weak two, and
 *  I passed the weak two directly. */
function weakTwoXTrap(ctx: Ctx): boolean {
  const i = ctx.calls.findIndex(([, c]) => c !== 'Pass');
  if (i < 0) return false;
  const [w, c] = ctx.calls[i];
  const tail = ctx.calls.slice(i + 1).map(([, x]) => x);
  return w !== ctx.me && w !== ctx.pd && levelOf(c) === 2 && isSuit(strainOf(c))
    && c !== '2C' && tail.join(' ') === 'Pass Pass X Pass'
    && ctx.calls[i + 1][0] === ctx.me;
}

/** The advancer's answer to Cappelletti's 2♦ (majors) or 2NT (minors) is a
 *  choice between partner's suits, not a suit of its own. Alert only. See gib.py. */
export const CAPPELLETTI_CHOICE_ALERT = true;

function cappellettiChoice(pair: string, s: Suit): string {
  return CAPPELLETTI_CHOICE_ALERT ? `Choosing between partner's ${pair}.` : natural(s);
}

/** Once I have passed partner's two suits, the choice stays passed. See gib.py. */
export const ADVANCE_FIRST_ONLY = true;

/** Have I called (passed) since partner's first bid or double? */
function passedSincePartner(ctx: Ctx): boolean {
  const k = ctx.calls.findIndex(([w, c]) => w === ctx.pd && c !== 'Pass');
  return k >= 0 && ctx.calls.slice(k + 1).some(([w]) => w === ctx.me);
}

function advance(ctx: Ctx): Decision | null {
  const h = ctx.h;
  const hcp = h.hcp;
  const p = ctx.partners()[0];
  const theirs = theirSuits(ctx);
  const their = theirs.length ? theirs[0] : null;
  const openingRec = ctx.calls.find(([, c]) => c !== 'Pass');
  const opening = openingRec ? openingRec[1] : null;
  if (p === '1NT' && levelOf(opening ?? '') === 1) {
    // They have bid again over our 1NT overcall (systems on, when they
    // haven't, is `contested`'s): ai.py answers it.
    return null;
  }
  if (p === 'X' && opening === '1NT') {
    if (NT_X_ADVANCE_FIX && !(ctx.partners().length === 1 && ctx.partners()[0] === 'X')) return null;
    return ['Pass', 'Penalty double: passing.'];
  }
  if (opening === '1NT' && CAPPELLETTI_DIRECT_ONLY && !directOverOpening(ctx)) {
    // Partner's call came after our side's Stayman or transfer, so it is
    // the natural overcall it was alerted as, not Cappelletti.
    return null;
  }
  if (opening === '1NT') {
    if (p === '2C') return ctx.ok('2D') ? ['2D', 'Relay. Artificial.'] : ['Pass', 'No room.'];
    if (p === '2D') {
      const s: Suit = h.len.H >= h.len.S ? 'H' : 'S';
      const call = ctx.cheapest(s, 2);
      return call && levelOf(call) <= 3 ? [call, cappellettiChoice('majors', s)] : ['Pass', 'No room.'];
    }
    if (p === '2H' || p === '2S') {
      const s = strainOf(p) as Suit;
      if (h.len[s] >= 2) return ['Pass', "Happy in partner's major."];
      if (ctx.ok('2NT')) return ['2NT', "Asks for partner's minor. Artificial."];
    }
    if (p === '2NT') {
      const m: Suit = h.len.C >= h.len.D ? 'C' : 'D';
      const call = ctx.cheapest(m, 3);
      return call && levelOf(call) <= 4 ? [call, cappellettiChoice('minors', m)] : ['Pass', 'No room.'];
    }
    return null;
  }
  const two = twoSuitsShown(ctx, p, opening);
  if (two && ADVANCE_FIRST_ONLY && passedSincePartner(ctx)) return ['Pass', 'No fit to compete.'];
  if (two) {
    const [a, b] = two;
    let choice: Suit;
    if (b === null) choice = h.len[a] >= 2 ? a : maxBy(MINORS, (s) => [h.len[s], idx(s)]);
    else choice = maxBy([a, b], (s) => [h.len[s], idx(s)]);
    const game = `${isMajor(choice) ? 4 : 5}${choice}`;
    if (TWO_SUITER_BLAST && isMajor(choice) && (choice === a || choice === b)
      && h.len[choice] >= TWO_SUITER_BLAST && ctx.ok(game)) {
      return [game, twoSuiterGameAlert(choice)];
    }
    if (TWO_SUITER_GAME && (choice === a || choice === b) && h.len[choice] >= 3
      && h.judge + TWO_SUITED_MIN >= (isMajor(choice) ? GAME_MAJOR : GAME) && ctx.ok(game)) {
      return [game, twoSuiterGameAlert(choice)];
    }
    if (twoSuiterFitGame(h, choice, a, b) && ctx.ok(game) && ctx.cheapest(choice, 2) !== game) {
      return [game, twoSuiterGameAlert(choice)];
    }
    const call = ctx.cheapest(choice, 2);
    if (TWO_SUITER_FREE && call && levelOf(ctx.calls[ctx.calls.length - 1][1])
      && ((choice !== a && choice !== b) || levelOf(call) > h.len[choice] + 5 - 6)) {
      return ['Pass', 'No fit to compete.'];
    }
    if (call && levelOf(call) <= 5) return [call, "Choosing between partner's two suits."];
    return ['Pass', 'No room.'];
  }
  if (p === 'X' && WEAK_TWO_X_PENALTY && weakTwoXTrap(ctx)) {
    const t = strainOf(opening!) as Suit;
    if (h.len[t] >= WEAK_TWO_X_PENALTY && h.top(t, ['A', 'K', 'Q', 'J', '10']) >= 2) {
      return ['Pass', convertAlert(t, WEAK_TWO_X_PENALTY)];
    }
  }
  if (p === 'X') {
    const stands = passedAdvancer(ctx);
    if (stands) return stands;
    const lastCall = ctx.calls[ctx.calls.length - 1];
    if (parseBid(lastCall[1]) && lastCall[1] !== opening) {
      const unbid = SUITS.filter((s) => !theirs.includes(s));
      if (hcp >= 8 && unbid.length >= 2 && unbid.slice(-2).every((s) => h.len[s] >= 4) && ctx.ok('X')) {
        return ['X', 'Responsive: 8+ HCP, two places to play.'];
      }
    }
    if (parseBid(lastCall[1]) && lastCall[0] !== ctx.me && lastCall[0] !== ctx.pd) {
      for (const s of sortedBy(SUITS, (t) => [h.len[t], idx(t)], true)) {
        if (!theirs.includes(s) && h.len[s] >= 4 && hcp >= 6) {
          const call = ctx.cheapest(s, 1);
          if (call && levelOf(call) <= 3) return [call, `4+ ${SYM[s]}, 6+ HCP. Free advance.`];
        }
      }
      return ['Pass', 'Not forced after their bid.'];
    }
    const nt = TAKEOUT_1NT_ADVANCE ? takeout1ntAdvance(ctx, opening, theirs) : null;
    if (nt) return nt;
    const jump = TAKEOUT_NT_ADVANCE ? takeoutNtJump(ctx, opening, theirs) : null;
    if (jump) return jump;
    return null;
  }
  const ps = strainOf(p);
  const wjo = WJO_PLACE && isSuit(ps) && weakJumpOvercall(ctx.pd, ctx.calls) !== null
    && ctx.partners().length === 1 && ctx.partners()[0] === p;
  if (wjo) {
    const placed = placeOverWjo(ctx, ps as Suit, their);
    if (placed) return placed;
  }
  if (isSuit(ps) && levelOf(p) <= 3) {
    const sup = h.len[ps];
    if (sup >= 3 && hcp >= 10 && isSuit(their) && !wjo) {
      const call = ctx.cheapest(their, 2);
      if (cue2ntOn(ctx, ps, their)) {
        if (hcp >= CUE_ASK_HCP && !h.stopper(their)) {
          return [call!, `${CUE_ASK_HCP}+ HCP, no ${SYM[their]} stopper. Asks for one, for 3NT.`];
        }
        return ['2NT', `3+ ${SYM[ps]}, 10+ HCP. Limit raise or better. Artificial.`];
      }
      if (call && levelOf(call) <= 3) return [call, `Cuebid: 3+ ${SYM[ps]}, 10+ HCP. Artificial.`];
    }
    if (sup >= 3 && hcp >= 6 && hcp <= 9) {
      const call = ctx.cheapest(ps, 2);
      if (call && levelOf(call) <= 3) return [call, raiseAlert(ps as Suit, `3+ ${SYM[ps as Suit]}, 6-9 HCP.`)];
    }
    if (isSuit(their) && h.stopper(their) && h.balanced) {
      if (hcp >= 8 && hcp <= 11 && ctx.ok('1NT')) return ['1NT', `8-11 HCP, ${SYM[their]} stopper.`];
      if (hcp >= 12 && hcp <= 14 && ctx.ok('2NT') && !cue2ntOn(ctx, ps, their) && !wjo) {
        return ['2NT', `12-14 HCP, ${SYM[their]} stopper.`];
      }
    }
    const game = LONG_GAME ? longGame(ctx, SUITS.filter((s) => !theirs.includes(s) && s !== ps)) : null;
    if (game) return game;
    const long = LONG_ADVANCE ? longSuitJump(ctx, SUITS.filter((s) => !theirs.includes(s) && s !== ps)) : null;
    if (long) return long;
    const strong = LONG_ADVANCE_STRONG ? longSuitStrong(ctx, SUITS.filter((s) => !theirs.includes(s) && s !== ps)) : null;
    if (strong) return strong;
    for (const s of SUITS) {
      if (!theirs.includes(s) && s !== ps && h.len[s] >= 5 && hcp >= 8) {
        const call = ctx.cheapest(s, 1);
        if (call && levelOf(call) <= 2) return [call, `5+ ${SYM[s]}, 8+ HCP.`];
      }
    }
    return ['Pass', 'Nothing to add.'];
  }
  return null;
}

/** Over partner's weak jump overcall I place the contract (the user's rule,
 *  2026-12-01: "limit raises shouldn't exist over a preempt"). Game in a
 *  major with 2+ trumps on WJO_GAME_JUDGE+ judgement points, 3NT balanced
 *  with their suit stopped on as many, otherwise a pre-emptive raise to three
 *  with 3+ trumps and 6+ judgement points; no cuebid, 2NT or notrump invitation. See gib.py. */
export const WJO_PLACE: boolean = true;
export const WJO_GAME_JUDGE: number = 14;
/** ...the pre-emptive raise to three counts 6+ judgement points, not HCP. false: HCP. */
export const WJO_RAISE_JP = true;

function placeOverWjo(ctx: Ctx, x: Suit, their: string | null | undefined): Decision | null {
  const h = ctx.h;
  const game = `4${x}`;
  if (MAJORS.includes(x) && h.len[x] >= 2 && h.judge >= WJO_GAME_JUDGE && ctx.ok(game)) return [game, TO_PLAY];
  if (h.judge >= WJO_GAME_JUDGE && h.balanced && isSuit(their) && h.stopper(their) && ctx.ok('3NT')) {
    return ['3NT', TO_PLAY];
  }
  if (h.len[x] >= 3 && (WJO_RAISE_JP ? h.judge : h.hcp) >= 6) {
    const call = ctx.cheapest(x, 2);
    if (call && levelOf(call) === 3) return [call, `3+ ${SYM[x]}, pre-emptive raise.`];
  }
  return null;
}

/** (1x) X (P) 1NT: a stopper in their suit and no suit worth naming. The
 *  cheapest-suit answer named a three-card suit as if it were four. The
 *  user's board (2026-11-21): 1♥ P P X P 1♠ on ♠964 ♥J632 ♦K98 ♣A76 went
 *  2♠ doubled -300 on a 4-3 fit; 1NT makes. TAKEOUT_1NT_HCP high-card
 *  points, a stopper, no four-card unbid major, no five-card unbid suit and
 *  no four-card suit to name below 1NT. False keeps the suit answer. */
/** (1x) X (2y) P (3z) P (P): I passed freely over their bid and partner,
 *  the doubler, has passed since. Nothing asks me to answer a double of a bid
 *  long gone (the user's board, 2026-11-28: 1♣ X 2♠ P 3♦ P P 3♥ on a
 *  three-card suit, -200). Measured +0.11, +0.06, +0.02 a board (t +2.55,
 *  +1.51, +0.65; seeds 7M/8M/9M x 20,000 deals). False keeps the old answer. */
export const PASSED_ADVANCER_STANDS: boolean = true;

function passedAdvancer(ctx: Ctx): Decision | null {
  const partners = ctx.partners();
  if (!PASSED_ADVANCER_STANDS || partners.length !== 1 || partners[0] !== 'X') return null;
  let k = -1;
  ctx.calls.forEach(([w, c], i) => { if (w === ctx.pd && c === 'X') k = i; });
  const since = ctx.calls.slice(k + 1);
  if (!since.some(([w]) => w === ctx.me)) return null;          // my first turn since the double
  const hb = ctx.auction.highestBid;
  if (ctx.auction.doubled === 'X' && hb && hb[2] !== ctx.me && hb[2] !== ctx.pd
      && !since.some(([, c]) => parseBid(c))) return null;        // partner's double still stands
  return ['Pass', 'Passed freely before; partner has passed since.'];
}

export const TAKEOUT_1NT_ADVANCE = true;
export const TAKEOUT_1NT_HCP: [number, number] = [6, 10];
/** Only when every unbid suit is three cards or fewer: the hand that would
 *  otherwise name a three-card suit. False allows a four-card minor too. */
export const TAKEOUT_1NT_ONLY_THREE = true;

function takeout1ntAdvance(ctx: Ctx, opening: string | null | undefined, theirs: readonly string[]): Decision | null {
  const h = ctx.h;
  const partners = ctx.partners();
  if (partners.length !== 1 || partners[0] !== 'X' || !opening || levelOf(opening) !== 1 || !ctx.ok('1NT')) return null;
  const their = strainOf(opening);
  if (!isSuit(their) || theirs.length !== 1 || theirs[0] !== their) return null;
  const bids = ctx.calls.filter(([w, c]) => w !== ctx.me && w !== ctx.pd && c !== 'Pass');
  if (bids.length !== 1 || bids[0][1] !== opening) return null;
  if (ctx.calls.some(([w, c]) => w === ctx.me && c !== 'Pass')) return null;
  const [lo, hi] = TAKEOUT_1NT_HCP;
  if (!(lo <= h.hcp && h.hcp <= hi && h.stopper(their))) return null;
  const unbid = SUITS.filter((s) => s !== their);
  if (unbid.some((s) => isMajor(s) && h.len[s] >= 4)) return null;
  if (unbid.some((s) => h.len[s] >= 5)) return null;
  if (unbid.some((s) => h.len[s] >= 4 && idx(s) > idx(their))) return null;   // 1♣ X P 1♦: a real suit, at the one level
  if (TAKEOUT_1NT_ONLY_THREE && unbid.some((s) => h.len[s] >= 4)) return null;
  if (TAKEOUT_1NT_ONLY_THREE) return ['1NT', `${lo}-${hi} HCP, ${SYM[their]} stopper, no 4-card suit to bid.`];
  if (isMajor(their)) {
    const other = their === 'H' ? 'S' : 'H';
    return ['1NT', `${lo}-${hi} HCP, ${SYM[their]} stopper, at most 3 ${SYM[other]}.`];
  }
  return ['1NT', `${lo}-${hi} HCP, ${SYM[their]} stopper, no 4-card major.`];
}

/** ...and what follows it, while they pass. By judgement points
 *  (TAKEOUT_1NT_BY_JUDGE, the user's reminder 2026-11-21: notrump games
 *  need more here), as opposite our 1NT: the doubler bids 3NT when its judge
 *  plus advancer's 6 reaches NT_GAME, invites with 2NT when plus 10 does,
 *  and advancer accepts when its judge plus the invitation's floor does.
 *  False: 3NT on TAKEOUT_1NT_GAME+ HCP, 2NT on TAKEOUT_1NT_INVITE+, accept 9-10. */
export const TAKEOUT_1NT_BY_JUDGE = true;
export const TAKEOUT_1NT_INVITE = 17;
export const TAKEOUT_1NT_GAME = 19;

/** 1x (P) (P) X (P) 1NT, or 1x X (P) 1NT, then `extra` calls since the
 *  1NT, and they have bid nothing but the opening. `nt` names another
 *  notrump advance (2NT, 3NT) in its place. */
function takeout1ntSpot(ctx: Ctx, doubler: Seat, extra: number, nt = '1NT'): boolean {
  if (!takeoutDoubler(ctx, doubler)) return false;
  const advancer = PARTNERS[doubler];
  const k = ctx.calls.findIndex(([w, c]) => w === advancer && c !== 'Pass');
  if (k < 0 || ctx.calls[k][1] !== nt || ctx.calls.length !== k + 1 + extra) return false;
  const opening = ctx.calls.find(([, c]) => c !== 'Pass')?.[1] ?? '';
  const their = ctx.calls.filter(([w, c]) => w !== doubler && w !== advancer && c !== 'Pass').map(([, c]) => c);
  const ours = ctx.calls.slice(0, k).filter(([w, c]) => (w === doubler || w === advancer) && c !== 'Pass').map(([, c]) => c);
  return levelOf(opening) === 1 && their.length === 1 && their[0] === opening && ours.length === 1 && ours[0] === 'X';
}

function afterTakeout1nt(ctx: Ctx): Decision | null {
  const h = ctx.h;
  const [lo, hi] = TAKEOUT_1NT_HCP;
  let pts: number, game: number, invite: number, accept: number, invites: string;
  if (TAKEOUT_1NT_BY_JUDGE) {
    pts = h.judge; game = NT_GAME - lo; invite = NT_GAME - hi;
    accept = NT_GAME - invite;
    invites = 'Invites 3NT.';
  } else {
    pts = h.hcp; game = TAKEOUT_1NT_GAME; invite = TAKEOUT_1NT_INVITE;
    accept = hi - 1;
    invites = `${invite}-${game - 1} HCP. Invites 3NT.`;
  }
  if (takeout1ntSpot(ctx, ctx.me, 1)) {
    if (pts >= game && ctx.ok('3NT')) return ['3NT', TO_PLAY];
    if (pts >= invite && ctx.ok('2NT')) return ['2NT', invites];
    return ['Pass', 'No game opposite 6-10.'];
  }
  const prev = ctx.calls[ctx.calls.length - 2];
  if (takeout1ntSpot(ctx, ctx.pd, 3) && prev[1] === '2NT' && prev[0] === ctx.pd) {
    if ((TAKEOUT_1NT_BY_JUDGE ? h.judge : h.hcp) >= accept && ctx.ok('3NT')) return ['3NT', TO_PLAY];
    return ['Pass', 'Declining the invitation.'];
  }
  return null;
}

/** (1x) X (P) 2NT and 3NT: the other notrump answers to a takeout double,
 *  which had no meaning (the trainer showed them undefined; the cheapest
 *  suit, or a jump in it, was the only answer). A balanced hand with a
 *  stopper in their suit and no four-card unbid major: 2NT on
 *  TAKEOUT_2NT_HCP invites, 3NT on TAKEOUT_3NT_HCP+ is to play. Notrump
 *  games here need NT_GAME (28) between the hands and the doubler holds 12
 *  or so, so 3NT starts at 16, not the textbook 13. The doubler raises 2NT
 *  to 3NT on TAKEOUT_2NT_ACCEPT+ HCP and passes 3NT. Only over a direct
 *  double unless TAKEOUT_NT_BALANCING: a balancing double is light. */
export const TAKEOUT_NT_ADVANCE = true;
export const TAKEOUT_2NT_HCP: [number, number] = [11, 15];
export const TAKEOUT_3NT_HCP = 16;
export const TAKEOUT_2NT_ACCEPT = 15;
export const TAKEOUT_NT_BALANCING = false;

function takeoutNtJump(ctx: Ctx, opening: string | null | undefined, theirs: readonly string[]): Decision | null {
  const h = ctx.h;
  const partners = ctx.partners();
  if (partners.length !== 1 || partners[0] !== 'X' || !opening || levelOf(opening) !== 1) return null;
  const their = strainOf(opening);
  if (!isSuit(their) || theirs.length !== 1 || theirs[0] !== their) return null;
  const bids = ctx.calls.filter(([w, c]) => w !== ctx.me && w !== ctx.pd && c !== 'Pass');
  if (bids.length !== 1 || bids[0][1] !== opening) return null;
  const k = ctx.calls.findIndex(([, c]) => c !== 'Pass');
  if (ctx.calls.slice(k).some(([w]) => w === ctx.me) && !TAKEOUT_NT_BALANCING) return null;   // 1x P P X P: I passed it once
  if (ctx.calls.some(([w, c]) => w === ctx.me && c !== 'Pass')) return null;
  if (!(h.balanced && h.stopper(their))) return null;
  if (MAJORS.some((s) => s !== their && h.len[s] >= 4)) return null;
  const [lo, hi] = TAKEOUT_2NT_HCP;
  const stop = `${SYM[their]} stopper, balanced`;
  if (h.hcp >= TAKEOUT_3NT_HCP && ctx.ok('3NT')) return ['3NT', `${TAKEOUT_3NT_HCP}+ HCP, ${stop}. To play.`];
  if (lo <= h.hcp && h.hcp <= hi && ctx.ok('2NT')) return ['2NT', `${lo}-${hi} HCP, ${stop}. Invites 3NT.`];
  return null;
}

function afterTakeoutNt(ctx: Ctx): Decision | null {
  if (takeout1ntSpot(ctx, ctx.me, 1, '2NT')) {
    if (ctx.h.hcp >= TAKEOUT_2NT_ACCEPT && ctx.ok('3NT')) return ['3NT', TO_PLAY];
    return ['Pass', 'Declining the invitation.'];
  }
  if (takeout1ntSpot(ctx, ctx.me, 1, '3NT')) return ['Pass', 'Partner chose the game.'];
  return null;
}

/** A weak hand advancing partner's overcall with a long suit of its own
 *  names it at once, with a jump: pre-emptive, to play. Championship
 *  archives, 2026-11-02: holding 7+ cards and at most 9 HCP, advancers named
 *  the suit at their first turn 51% of the time (8+ cards: 79%); the robots
 *  3% (0 of 8 with eight). User's item 6: (1♣) 1♦ (1♠) with ♠KT95
 *  ♥QT975432 ♦7 passed twice. Seven cards jump one level, to the three level
 *  at most; eight cards in a major bid game. */
export const LONG_ADVANCE = true;
export const LONG_SUIT = 7;
export const LONG_SUIT_HCP: [number, number] = [4, 9];

function longSuitJump(ctx: Ctx, allowed: Suit[]): Decision | null {
  const h = ctx.h;
  if (h.hcp < LONG_SUIT_HCP[0] || h.hcp > LONG_SUIT_HCP[1]) return null;
  const longs = allowed.filter((x) => h.len[x] >= LONG_SUIT);
  if (!longs.length) return null;
  let s = longs[0];
  for (const x of longs) {
    if (h.len[x] > h.len[s] || (h.len[x] === h.len[s] && idx(x) > idx(s))) s = x;
  }
  const cheap = ctx.cheapest(s, 1);
  if (!cheap) return null;
  const jump = `${levelOf(cheap) + 1}${s}`;
  const alert = `7+ ${SYM[s]}, under 10 HCP. Pre-emptive.`;
  if (h.len[s] >= LONG_SUIT + 1 && isMajor(s) && ctx.ok(`4${s}`) && rankOf(`4${s}`) >= rankOf(jump)) {
    return [`4${s}`, alert];
  }
  if (levelOf(jump) <= 3 && ctx.ok(jump)) return [jump, alert];
  return null;
}

/** The user's rule (Nov 9 2026): an eight-card major or a nine-card minor
 *  bids game; it sets trump. Our first call over their opening (the
 *  overcaller, before BLAST_GAME) and advancer's first call over partner's
 *  overcall (before LONG_ADVANCE). At least LONG_GAME_HCP high-card points. */
export const LONG_GAME = true;
export const LONG_GAME_LEN: Record<Suit, number> = { S: 8, H: 8, D: 9, C: 9 };
export const LONG_GAME_HCP = 4;
/** The opening too (the user's challenge deal 51, Nov 9 2026: North
 *  ♠5 ♥AKQJT9764 ♦J4 ♣3 opened 1♥ and rebid 2♥), ahead of the 4M pre-empt. */
export const LONG_GAME_OPEN = true;

function longGame(ctx: Ctx, allowed: Suit[]): Decision | null {
  const h = ctx.h;
  if (h.hcp < LONG_GAME_HCP) return null;
  const longs = allowed.filter((x) => h.len[x] >= LONG_GAME_LEN[x]);
  if (!longs.length) return null;
  let s = longs[0];
  for (const x of longs) {
    if (h.len[x] > h.len[s] || (h.len[x] === h.len[s] && idx(x) > idx(s))) s = x;
  }
  const call = `${isMajor(s) ? 4 : 5}${s}`;
  if (ctx.ok(call)) return [call, `${LONG_GAME_LEN[s]}+ ${SYM[s]}. To play.`];
  return null;
}

/** The same long suit with 10+ HCP had no rule at all: LONG_ADVANCE stops at
 *  9 HCP and the plain new suit needs the two level, so a three-level suit
 *  passed. The user's board (Nov 9 2026): (1♠) 2♥ (P) ? with ♠Q8 ♥A9 ♦-
 *  ♣AJ9875432, 11 HCP, passed three times; clubs by West make 11 tricks.
 *  Named at the cheapest level, three at most: natural, constructive. */
export const LONG_ADVANCE_STRONG = true;
export const LONG_STRONG_LEN = 7;

function longSuitStrong(ctx: Ctx, allowed: Suit[]): Decision | null {
  const h = ctx.h;
  if (h.hcp <= LONG_SUIT_HCP[1]) return null;
  const longs = allowed.filter((x) => h.len[x] >= LONG_STRONG_LEN);
  if (!longs.length) return null;
  let s = longs[0];
  for (const x of longs) {
    if (h.len[x] > h.len[s] || (h.len[x] === h.len[s] && idx(x) > idx(s))) s = x;
  }
  const call = ctx.cheapest(s, 1);
  if (call && levelOf(call) <= 3) return [call, `${LONG_STRONG_LEN}+ ${SYM[s]}, 10+ HCP.`];
  return null;
}

/** Over their weak 2M our 4M (16+) and 4NT (10-15) show both minors
 * (`overcall`), but advancer read neither: on (2♠) 4♠ P ? partner passed
 * the cuebid with five diamonds (Nov 4 2026). Advancer now picks a minor. */
export const WEAK_TWO_MINORS_ADVANCE = true;

function twoSuitsShown(ctx: Ctx, p: string, opening: string | null): [Suit, Suit | null] | null {
  if (WEAK_TWO_MINORS_ADVANCE && (opening === '2H' || opening === '2S')
    && (p === `4${strainOf(opening)}` || p === '4NT')) return ['C', 'D'];
  if (!opening || levelOf(opening) !== 1) return null;
  if (ourTwoLevelOvercall(ctx)) return null;            // a natural 2m: DELAYED_MINOR
  const their = strainOf(opening);
  if (p === '2NT') {
    const low = SUITS.filter((s) => s !== their).slice(0, 2);
    return [low[0], low[1]];
  }
  if (p === `2${their}` && isSuit(their)) {
    if (isMinor(their)) return ['H', 'S'];
    return [their === 'H' ? 'S' : 'H', null];
  }
  return null;
}
