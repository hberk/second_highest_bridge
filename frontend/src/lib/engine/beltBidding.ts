// Buy it or belt it's own bidding system: a line-for-line port of
// belt_bidding.py, held to it by fixtures (beltBidding.test.ts). The Python
// file explains the system; this one follows it call for call.
//
// It imports nothing from the second highest robots (gib.ts, ai.ts).
// Second highest, belted (BELTED) bids it too, in judgement points: see the
// Python file's docstring.
import { PARTNERS, PARTNERSHIP, PLAYERS, AuctionState } from './auction';
import { BELTED } from './rulesets';
import { SUIT_SYMBOLS, bidIndex, maxBy, parseBid, type Card, type Seat, type Side, type Strain,
  type Suit } from './card';

export const BELT_POINTS: Record<string, number> = { A: 5.0, K: 3.0, Q: 1.5, J: 1.0, '10': 0.5 };
export const BELT_GAME: Record<Strain, number> = { C: 3, D: 3, H: 2, S: 2, NT: 2 };
/** Careful tricks for a slam: in a suit, and in notrump. */
const SLAM = { suit: 12.8, nt: 13.4 };
const MAX_BP = 44;
const SUITS_UP: readonly Suit[] = ['C', 'D', 'H', 'S'];
const MAJORS: readonly Suit[] = ['H', 'S'];
const S = SUIT_SYMBOLS;

export const FORCED_ALERT = 'Forced double: no suit to buy here.';

/** Tests set this: a hand that no call in a table fits is an error there. */
let STRICT = false;
export function setStrict(on: boolean): void { STRICT = on; }

/** Second highest, belted's count: judgement points. */
export const JUDGEMENT_POINTS: Record<string, number> = { K: 3, Q: 3, A: 1, J: 1, '10': 1, '9': 1 };

/** BELTED: the fewest JP as rare as N Belt points, N = 0..30. Past 30, one
 *  JP a Belt point. */
const BELTED_EQUIVALENT: readonly number[] = [0, 3, 4, 5, 6, 7, 7, 8, 9, 9, 10, 11, 12, 12, 13,
  14, 14, 15, 16, 16, 17, 18, 18, 19, 20, 21, 21, 22, 22, 23, 24];

/** How a ruleset counts a hand (belt_bidding.Unit). */
export class Unit {
  constructor(readonly name: string, readonly table: Record<string, number>,
    readonly equivalent: readonly number[] | null, readonly span: number) {}

  low(bp: number): number {
    const eq = this.equivalent;
    if (eq === null || bp <= 0) return bp;
    if (bp < eq.length) return eq[bp];
    return eq[eq.length - 1] + bp - (eq.length - 1);
  }

  high(bp: number): number {
    if (this.equivalent === null || bp >= MAX_BP) return bp;
    return this.low(bp + 1) - 1;
  }

  bp(points: number): number {
    if (this.equivalent === null) return Math.trunc(points);
    let n = 0;
    while (this.low(n + 1) <= points) n++;
    return n;
  }
}

export const BELT_UNIT = new Unit('Belt points', BELT_POINTS, null, 12);
export const JP_UNIT = new Unit('JP', JUDGEMENT_POINTS, BELTED_EQUIVALENT, 9);
/** The unit of the auction being read: Ctx sets it from the ruleset. */
let UNIT: Unit = BELT_UNIT;

export function unitFor(ruleset: string | null | undefined): Unit {
  return ruleset === BELTED ? JP_UNIT : BELT_UNIT;
}

// ── Hands ───────────────────────────────────────────────────────────────────

export class Hand {
  readonly len: Record<Suit, number>;
  readonly unit: Unit;
  /** The hand's points in its unit (Belt points, or JP): what alerts quote. */
  readonly exactBp: number;
  readonly points: number;
  /** Whole Belt points (a half rounds down), or the Belt points as rare as
   *  its JP: every table compares these. */
  readonly bp: number;
  readonly balanced: boolean;

  constructor(readonly cards: Card[], ruleset: string | null = null) {
    this.unit = unitFor(ruleset);
    this.len = { C: 0, D: 0, H: 0, S: 0 };
    for (const c of cards) this.len[c.suit]++;
    let exact = 0;
    for (const c of cards) exact += this.unit.table[c.rank] ?? 0;
    this.exactBp = exact;
    this.points = Math.trunc(exact);
    this.bp = this.unit.bp(exact);
    const shape = SUITS_UP.map((s) => this.len[s]).sort((a, b) => b - a).join('');
    this.balanced = shape === '4333' || shape === '4432' || shape === '5332';
  }

  honours(suit: Suit): string[] {
    return this.cards.filter((c) => c.suit === suit && c.rank in BELT_POINTS).map((c) => c.rank);
  }

  /** Shortness outside trumps: doubleton 1, singleton 2, void 3. */
  short(trump: Strain | null): number {
    let n = 0;
    for (const s of SUITS_UP) if (s !== trump) n += Math.max(0, 3 - this.len[s]);
    return n;
  }

  support(trump: Suit, partnerHas: number): number {
    const extra = Math.max(0, this.len[trump] + partnerHas - 8);
    if (this.unit.equivalent !== null) {
      return this.unit.bp(this.points + 2 * this.short(trump) + 5 * extra);
    }
    return this.bp + this.short(trump) + 2 * extra;
  }

  stopper(suit: Suit): boolean {
    const h = this.honours(suit), n = this.len[suit];
    return h.includes('A') || (h.includes('K') && n >= 2) || (h.includes('Q') && n >= 3)
      || (h.includes('J') && n >= 4);
  }

  /** The longest suit; of equal ones the higher. */
  longest(among: readonly Suit[] = SUITS_UP): Suit {
    return maxBy(among, (s) => [this.len[s], SUITS_UP.indexOf(s)]);
  }
}

// ── Meanings ────────────────────────────────────────────────────────────────

export interface Meaning {
  text: string;
  lo: number;
  hi: number;
  minLen: Partial<Record<Suit, number>>;
  balanced: boolean;
  forcing: boolean;
  kind: string;
}

interface Option {
  call: string;
  meaning: Meaning;
  test: (h: Hand) => boolean;
}

/** An alert's Belt-point numbers in the auction's unit. */
function shownText(text: string): string {
  const u = UNIT;
  if (u.equivalent === null) return text;
  const name = (kind: string) => (kind === 'Belt' ? u.name : 'support points');
  return text
    .replace(/(\d+)-(\d+) (Belt|support) points/g,
      (_, a: string, b: string, k: string) => `${u.low(Number(a))}-${u.high(Number(b))} ${name(k)}`)
    .replace(/(\d+)\+ (Belt|support) points/g,
      (_, a: string, k: string) => `${u.low(Number(a))}+ ${name(k)}`);
}

function m(text: string, lo = 0, hi = MAX_BP,
  kw: { minLen?: Partial<Record<Suit, number>>; balanced?: boolean; forcing?: boolean; kind?: string } = {}): Meaning {
  return { text: shownText(text), lo: UNIT.low(lo), hi: UNIT.high(hi), minLen: kw.minLen ?? {},
    balanced: kw.balanced ?? false,
    forcing: kw.forcing ?? false, kind: kw.kind ?? 'natural' };
}

const opt = (call: string, meaning: Meaning, test: (h: Hand) => boolean): Option =>
  ({ call, meaning, test });

const one = (s: Suit, n: number): Partial<Record<Suit, number>> => ({ [s]: n });

// ── The auction as this system reads it ─────────────────────────────────────

type Bid = [number, Seat, string];

class Ctx {
  readonly calls: [Seat, string][];
  readonly me: Seat;
  readonly partner: Seat;
  readonly side: Side;
  readonly vul: string;
  readonly shown: Record<Seat, Meaning>;
  readonly bids: Bid[];
  readonly high: [number, Strain, Seat] | null;
  readonly doubled: string;
  private legalCache: string[] | null = null;

  constructor(readonly a: AuctionState, readonly meanings: Meaning[]) {
    UNIT = unitFor(a.ruleset);
    this.calls = a.calls.map(([s, c]) => [s, c]);
    this.me = a.currentPlayer();
    this.partner = PARTNERS[this.me];
    this.side = PARTNERSHIP[this.me];
    this.vul = a.vulnerability;
    this.shown = Object.fromEntries(PLAYERS.map((p) => [p,
      combine(this.calls.flatMap(([s], i) => (s === p ? [meanings[i]] : [])))])) as Record<Seat, Meaning>;
    this.bids = [];
    this.calls.forEach(([s, c], k) => { if (parseBid(c)) this.bids.push([k, s, c]); });
    this.high = a.highestBid;
    this.doubled = a.doubled;
  }

  bidsBy(seat: Seat): string[] { return this.bids.filter(([, s]) => s === seat).map(([, , c]) => c); }
  ours(seat: Seat): boolean { return PARTNERSHIP[seat] === this.side; }
  get opener(): Seat | null { return this.bids.length ? this.bids[0][1] : null; }
  ourBids(): Bid[] { return this.bids.filter((b) => this.ours(b[1])); }
  theirBids(): Bid[] { return this.bids.filter((b) => !this.ours(b[1])); }
  callsBy(seat: Seat): [number, string][] {
    const out: [number, string][] = [];
    this.calls.forEach(([s, c], k) => { if (s === seat) out.push([k, c]); });
    return out;
  }
  vulnerable(): boolean { return this.vul === 'Both' || this.vul === this.side; }
  legal(call: string): boolean {
    if (!this.legalCache) this.legalCache = this.a.legalCalls();
    return this.legalCache.includes(call);
  }
  cheapest(strain: Strain): string | null {
    const low = this.high ? bidIndex(this.high[0], this.high[1]) : -1;
    for (let level = 1; level <= 7; level++) {
      if (bidIndex(level, strain) > low) return `${level}${strain}`;
    }
    return null;
  }

  /** A bid is still left in every strain: the tables that raise or name a
   *  suit at its cheapest need one (a person may have bid at the seven
   *  level), and `generic` decides when there isn't. */
  room(): boolean {
    return (['C', 'D', 'H', 'S', 'NT'] as Strain[]).every((s) => this.cheapest(s) !== null);
  }
}

function combine(ms: Meaning[]): Meaning {
  const out = m('', 0, MAX_BP, { kind: 'combined' });
  for (const x of ms) {
    if (x.lo > out.lo && x.lo <= out.hi) out.lo = x.lo;
    if (x.hi < out.hi && x.hi >= out.lo) out.hi = x.hi;
    for (const [s, n] of Object.entries(x.minLen) as [Suit, number][]) {
      out.minLen[s] = Math.max(out.minLen[s] ?? 0, n);
    }
    out.balanced = out.balanced || x.balanced;
  }
  return out;
}

const READ_CACHE = new Map<string, Meaning[]>();

/** Every call of the auction, read in this system. */
export function read(auction: AuctionState): Meaning[] {
  const key = `${auction.ruleset}|${auction.dealer}|${auction.vulnerability}|${auction.calls.map(([, c]) => c).join(' ')}`;
  const hit = READ_CACHE.get(key);
  if (hit) return hit;
  let out: Meaning[] = [];
  if (auction.calls.length) {
    const before = prefix(auction, auction.calls.length - 1);
    out = [...read(before)];
    out.push(meaningOf(before, auction.calls[auction.calls.length - 1][1], out));
  }
  if (READ_CACHE.size > 20000) READ_CACHE.clear();
  READ_CACHE.set(key, out);
  return out;
}

function prefix(auction: AuctionState, n: number): AuctionState {
  const a = new AuctionState(auction.dealer, auction.vulnerability, auction.ruleset);
  for (const [seat, call] of auction.calls.slice(0, n)) a.applyCall(seat, call);
  return a;
}

/** What `call` would show if made now, in this system. */
export function meaningOf(auction: AuctionState, call: string, earlier?: Meaning[]): Meaning {
  const ctx = new Ctx(auction, earlier ?? read(auction));
  const opts = options(ctx);
  if (opts !== null) {
    for (const o of opts) if (o.call === call) return o.meaning;
    return unknown(call);
  }
  return genericMeaning(ctx, call);
}

function unknown(call: string): Meaning {
  const bid = parseBid(call);
  if (call === 'Pass') return m('', 0, MAX_BP, { kind: 'pass' });
  if (call === 'X') return m('Takeout double', 0, MAX_BP, { kind: 'takeout' });
  if (call === 'XX') return m('Redouble', 0, MAX_BP, { kind: 'redouble' });
  if (bid && bid[1] !== 'NT') return m(`Natural, ${S[bid[1]]}`, 0, MAX_BP, { minLen: one(bid[1], 4) });
  return m('Natural, to play');
}

// ── Estimates ───────────────────────────────────────────────────────────────

function expect(p: Meaning): number {
  const hi = Math.min(p.hi, p.lo + UNIT.span);
  return p.lo + 0.3 * (hi - p.lo);
}

function partnerLen(ctx: Ctx, h: Hand, suit: Suit): number {
  const shown = ctx.shown[ctx.partner].minLen[suit] ?? 0;
  return Math.max(shown, (13 - h.len[suit]) / 3);
}

export function tricks(ctx: Ctx, h: Hand, strain: Strain, careful = false): number {
  const p = ctx.shown[ctx.partner];
  const pbp = careful ? p.lo + 0.15 * (Math.min(p.hi, p.lo + UNIT.span) - p.lo) : expect(p);
  const fit = strain !== 'NT' ? h.len[strain] + partnerLen(ctx, h, strain) : 0;
  const partnerShort = p.balanced ? 0.5 : 1.0;
  if (h.unit.equivalent !== null) {          // BELTED: second highest's tricks
    if (strain === 'NT') return 0.167 * (h.exactBp + pbp) + 2.68;
    return 0.127 * (h.exactBp + pbp) + 0.582 * (fit - 8)
      + 0.224 * (h.short(strain) + partnerShort) + 5.16;
  }
  if (strain === 'NT') return (h.exactBp + pbp - 9) / 2;
  const total = h.exactBp + pbp + 2 * (fit - 8) + h.short(strain) + partnerShort;
  return total / 3 - 0.2;
}

function knownFit(ctx: Ctx, h: Hand): [Suit | null, number] {
  let best: Suit | null = null, n = 0;
  for (const s of SUITS_UP) {
    const shown = ctx.shown[ctx.partner].minLen[s] ?? 0;
    if (shown && h.len[s] + shown >= 8) {
      const k = h.len[s] + shown;
      const a = [k, MAJORS.includes(s) ? 1 : 0], b = [n, best && MAJORS.includes(best) ? 1 : 0];
      if (a[0] > b[0] || (a[0] === b[0] && a[1] > b[1])) { best = s; n = k; }
    }
  }
  return [best, n];
}

const level = (call: string): number => Number(call[0]);

// ── The tables ──────────────────────────────────────────────────────────────

function options(ctx: Ctx): Option[] | null {
  if (ctx.a.mustBelt()) return forcedSeat(ctx);
  const ours = ctx.ourBids(), theirs = ctx.theirBids();
  if (ctx.high && ctx.ours(ctx.high[2]) && ctx.doubled === 'X') {
    const table = afterDoubleOfOurs(ctx);
    if (table !== null) return table;
  }
  if (!ctx.bids.length) return opening(ctx);
  if (!theirs.length) {
    const mine = ctx.bidsBy(ctx.me), partners = ctx.bidsBy(ctx.partner);
    if (!mine.length && partners.length === 1 && onlyPassesSince(ctx, ctx.partner)
        && !iPassedSinceBid(ctx)) {
      return response(ctx, partners[0]);
    }
    if (mine.length === 1 && partners.length === 1 && ctx.opener === ctx.me
        && ctx.callsBy(ctx.me).length === openingTurn(ctx) + 1) {
      return openerRebid(ctx, mine[0], partners[0]);
    }
    return null;
  }
  if (!ours.length) return defence(ctx);
  if (ctx.opener && ctx.ours(ctx.opener)) return contestedResponse(ctx);
  return advance(ctx);
}

function openingTurn(ctx: Ctx): number {
  return ctx.callsBy(ctx.me).filter(([k]) => k < ctx.bids[0][0]).length;
}

function onlyPassesSince(ctx: Ctx, seat: Seat): boolean {
  const last = Math.max(...ctx.bids.filter(([, s]) => s === seat).map(([k]) => k));
  return ctx.calls.slice(last + 1).every(([, c]) => c === 'Pass');
}

function iPassedSinceBid(ctx: Ctx): boolean {
  const first = ctx.bids[0][0];
  return ctx.callsBy(ctx.me).some(([k, c]) => c === 'Pass' && k > first);
}

function finish(ctx: Ctx, opts: Option[], catchAll: Option | null = null): Option[] {
  const seen = new Map<string, Meaning>();
  const out: Option[] = [];
  for (const o of opts) {
    if (!ctx.legal(o.call) || (seen.has(o.call) && seen.get(o.call) !== o.meaning)) continue;
    if (!seen.has(o.call)) seen.set(o.call, o.meaning);
    out.push(o);
  }
  if (catchAll && ctx.legal(catchAll.call)) {
    out.push(opt(catchAll.call, seen.get(catchAll.call) ?? catchAll.meaning, catchAll.test));
  }
  return out;
}

const PASS = (): Option => opt('Pass', m('', 0, MAX_BP, { kind: 'pass' }), () => true);

function opening(ctx: Ctx): Option[] {
  const vul = ctx.vulnerable();
  const opts: Option[] = [
    opt('2C', m('Artificial: 23+ Belt points, forcing', 23, MAX_BP, { kind: 'artificial', forcing: true }),
      (h) => h.bp >= 23),
    opt('1NT', m('17-21 Belt points, balanced', 17, 21, { balanced: true }),
      (h) => h.balanced && h.bp >= 17 && h.bp <= 21),
  ];
  for (const s of ['S', 'H'] as Suit[]) {
    opts.push(opt(`1${s}`, m(`5+ ${S[s]}, 13-22 Belt points`, 13, 22, { minLen: one(s, 5) }),
      (h) => h.bp >= 13 && h.bp <= 22 && h.len[s] >= 5 && h.longest(MAJORS) === s
        && h.len[s] >= Math.max(h.len.C, h.len.D)));
  }
  opts.push(opt('1D', m(`3+ ${S.D}, 13-22 Belt points`, 13, 22, { minLen: one('D', 3) }),
    (h) => h.bp >= 13 && h.bp <= 22 && h.len.D >= 3
      && (h.len.D > h.len.C || (h.len.D === h.len.C && h.len.C >= 4))));
  opts.push(opt('1C', m(`3+ ${S.C}, 13-22 Belt points`, 13, 22, { minLen: one('C', 3) }),
    (h) => h.bp >= 13 && h.bp <= 22 && h.len.C >= 3));
  for (const s of ['S', 'H'] as Suit[]) {
    opts.push(opt(`1${s}`, opts[s === 'S' ? 2 : 3].meaning,
      (h) => h.bp >= 13 && h.bp <= 22 && h.len[s] >= 5));
  }
  opts.push(opt('1D', opts[4].meaning, (h) => h.bp >= 13 && h.bp <= 22 && h.len.D >= 3));
  for (const s of ['S', 'H', 'D'] as Suit[]) {
    opts.push(opt(`2${s}`, m(`Weak: exactly 6 ${S[s]}, 7-12 Belt points`, 7, 12, { minLen: one(s, 6) }),
      (h) => h.bp >= 7 && h.bp <= 12 && h.len[s] === 6
        && MAJORS.filter((o) => o !== s).every((o) => h.len[o] < 4)));
  }
  if (!vul) {
    for (const s of ['S', 'H', 'D', 'C'] as Suit[]) {
      opts.push(opt(`3${s}`, m(`Weak: 7+ ${S[s]}, 6-12 Belt points`, 6, 12, { minLen: one(s, 7) }),
        (h) => h.bp >= 6 && h.bp <= 12 && h.len[s] >= 7));
    }
  }
  return finish(ctx, opts, opt('Pass', m('', 0, 22, { kind: 'pass' }), () => true));
}

function response(ctx: Ctx, openingCall: string): Option[] | null {
  const [lv, strain] = parseBid(openingCall)!;
  if (openingCall === '1NT') return over1nt(ctx);
  if (openingCall === '2C') return over2c(ctx);
  const opts: Option[] = [];
  if (lv === 1 && strain !== 'NT' && MAJORS.includes(strain)) {
    const M = strain;
    opts.push(
      opt('2NT', m(`Artificial: 3+ ${S[M]}, 17+ support points, forcing`, 0, MAX_BP,
        { kind: 'artificial', forcing: true, minLen: one(M, 3) }),
      (h) => h.len[M] >= 3 && h.support(M, 5) >= 17),
      opt(`2${M}`, m(`3+ ${S[M]}, 8-16 support points: game`, 0, 16, { minLen: one(M, 3), kind: 'raise' }),
        (h) => h.len[M] >= 3 && h.support(M, 5) >= 8 && h.support(M, 5) <= 16),
      opt('Pass', m('', 0, 11, { kind: 'pass' }), (h) => h.len[M] >= 3 && h.support(M, 5) < 8));
    if (M === 'H') {
      opts.push(opt('1S', m(`4+ ${S.S}, 6+ Belt points`, 6, MAX_BP, { minLen: one('S', 4), forcing: true }),
        (h) => h.len.S >= 4 && h.bp >= 6));
    }
    if (M === 'S') {
      opts.push(opt('2H', m(`5+ ${S.H}, 12+ Belt points`, 12, MAX_BP, { minLen: one('H', 5), forcing: true }),
        (h) => h.len.H >= 5 && h.bp >= 12));
    }
    for (const s of ['D', 'C'] as Suit[]) {
      opts.push(opt(`2${s}`, m(`4+ ${S[s]}, 12+ Belt points, forcing`, 12, MAX_BP,
        { minLen: one(s, 4), forcing: true }),
      (h) => h.len[s] >= 4 && h.bp >= 12 && h.longest(['C', 'D']) === s));
    }
    opts.push(opt('1NT', m('6+ Belt points, no fit', 6), (h) => h.bp >= 6));
  } else if (lv === 1 && strain !== 'NT') {
    const mn = strain;
    for (const s of ['S', 'H'] as Suit[]) {
      opts.push(opt(`1${s}`, m(`4+ ${S[s]}, 6+ Belt points`, 6, MAX_BP, { minLen: one(s, 4), forcing: true }),
        (h) => h.bp >= 6 && h.len[s] >= 4 && firstMajor(h) === s));
    }
    if (mn === 'C') {
      opts.push(opt('1D', m(`4+ ${S.D}, 6+ Belt points`, 6, MAX_BP, { minLen: one('D', 4), forcing: true }),
        (h) => h.bp >= 6 && h.len.D >= 4 && h.len.D >= h.len.C));
    }
    const nt2 = m('12+ Belt points, no major: game', 12);
    opts.push(
      opt('2NT', nt2, (h) => h.balanced && h.bp >= 12),
      opt(`3${mn}`, m(`5+ ${S[mn]}, 11+ support points: game`, 0, MAX_BP, { minLen: one(mn, 5), kind: 'raise' }),
        (h) => h.len[mn] >= 5 && h.support(mn, 3) >= 11),
      opt(`2${mn}`, m(`4+ ${S[mn]}, 6-11 Belt points`, 6, 11, { minLen: one(mn, 4), kind: 'raise' }),
        (h) => h.len[mn] >= 4 && h.bp >= 6 && h.bp <= 11));
    if (mn === 'D') {
      opts.push(opt('2C', m(`5+ ${S.C}, 12+ Belt points, forcing`, 12, MAX_BP, { minLen: one('C', 5), forcing: true }),
        (h) => h.len.C >= 5 && h.bp >= 12));
    }
    opts.push(opt('1NT', m('6-11 Belt points, no major', 6, 11), (h) => h.bp >= 6 && h.bp <= 11));
    opts.push(opt('2NT', nt2, (h) => h.bp >= 12));
  } else {
    return null;
  }
  return finish(ctx, opts, opt('Pass', m('', 0, 11, { kind: 'pass' }), () => true));
}

function firstMajor(h: Hand): Suit {
  if (h.len.S > h.len.H || (h.len.S === h.len.H && h.len.H >= 5)) return 'S';
  return 'H';
}

function over1nt(ctx: Ctx): Option[] {
  const opts: Option[] = [];
  for (const s of ['S', 'H'] as Suit[]) {
    opts.push(opt(`2${s}`, m(`5+ ${S[s]}, to play`, 0, MAX_BP, { minLen: one(s, 5) }),
      (h) => h.len[s] >= 5 && h.longest(MAJORS) === s));
  }
  opts.push(
    opt('6NT', m('17+ Belt points, balanced', 17, MAX_BP, { balanced: true }), (h) => h.bp >= 17 && h.balanced),
    opt('4NT', m('Asks for slam: 15-16 Belt points', 15, 16), (h) => h.bp >= 15 && h.bp <= 16 && h.balanced));
  for (const s of ['C', 'D'] as Suit[]) {
    opts.push(opt(`3${s}`, m(`6+ ${S[s]}, 7+ Belt points: game`, 7, MAX_BP, { minLen: one(s, 6) }),
      (h) => h.len[s] >= 6 && h.bp >= 7));
  }
  opts.push(
    opt('2C', m('Artificial: asks for a 4-card major', 6, MAX_BP, { kind: 'artificial', forcing: true }),
      (h) => h.bp >= 6 && Math.max(h.len.H, h.len.S) >= 4 && !h.balanced),
    opt('2D', m(`5+ ${S.D}, to play`, 0, MAX_BP, { minLen: one('D', 5) }), (h) => h.len.D >= 5 && h.bp <= 9));
  return finish(ctx, opts, opt('Pass', m('', 0, 16, { kind: 'pass' }), () => true));
}

function over2c(ctx: Ctx): Option[] {
  const opts: Option[] = [];
  for (const s of ['S', 'H'] as Suit[]) {
    opts.push(opt(`2${s}`, m(`5+ ${S[s]}, 8+ Belt points`, 8, MAX_BP, { minLen: one(s, 5) }),
      (h) => h.len[s] >= 5 && h.bp >= 8 && h.longest() === s));
  }
  opts.push(opt('2NT', m('8-12 Belt points, balanced', 8, 12, { balanced: true }),
    (h) => h.bp >= 8 && h.bp <= 12 && h.balanced));
  for (const s of ['C', 'D'] as Suit[]) {
    opts.push(opt(`3${s}`, m(`5+ ${S[s]}, 8+ Belt points`, 8, MAX_BP, { minLen: one(s, 5) }),
      (h) => h.len[s] >= 5 && h.bp >= 8));
  }
  return finish(ctx, opts, opt('2D', m('Artificial: waiting', 0, MAX_BP, { kind: 'artificial' }), () => true));
}

function openerRebid(ctx: Ctx, openingCall: string, answer: string): Option[] | null {
  const [lv, os] = parseBid(openingCall)!;
  const [al, rs] = parseBid(answer)!;
  if (openingCall === '1NT' && answer === '2C') {
    return finish(ctx, [
      opt('2H', m(`4+ ${S.H}`, 17, 21, { minLen: one('H', 4) }), (h) => h.len.H >= 4),
      opt('2S', m(`4+ ${S.S}, not 4 ${S.H}`, 17, 21, { minLen: one('S', 4) }), (h) => h.len.S >= 4)],
    opt('2D', m('Artificial: no 4-card major', 17, 21, { kind: 'artificial' }), () => true));
  }
  if (openingCall === '1NT' && answer === '4NT') {
    return finish(ctx, [opt('6NT', m('20-21 Belt points', 20, 21), (h) => h.bp >= 20)], PASS());
  }
  if (lv !== 1 || os === 'NT') return null;
  const opts: Option[] = [];
  if (answer === '2NT' && MAJORS.includes(os)) {
    return finish(ctx, [opt(`6${os}`, m('Slam: expects 12 tricks'), (h) => tricks(ctx, h, os) >= 12)],
      opt(`3${os}`, m('No slam interest'), () => true));
  }
  if (al === 1 && rs !== 'NT') {
    opts.push(
      opt(`2${rs}`, m(`4+ ${S[rs]}, 15+ support points: game`, 13, MAX_BP, { minLen: one(rs, 4), kind: 'raise' }),
        (h) => h.len[rs] >= 4 && h.support(rs, 4) >= 15),
      opt('Pass', m(`4+ ${S[rs]}, a minimum: to play`, 13, 18, { minLen: one(rs, 4), kind: 'pass' }),
        (h) => h.len[rs] >= 4 && MAJORS.includes(rs)));
    for (const s of ['S', 'H'] as Suit[]) {
      if (bidIndex(1, s) > bidIndex(1, rs)) {
        opts.push(opt(`1${s}`, m(`4+ ${S[s]}, 13-22 Belt points`, 13, 22, { minLen: one(s, 4) }),
          (h) => h.len[s] >= 4));
      }
    }
    opts.push(
      opt('1NT', m('13-16 Belt points, balanced', 13, 16, { balanced: true }), (h) => h.balanced && h.bp <= 16),
      opt('2NT', m('19-22 Belt points, balanced: game', 19, 22, { balanced: true }), (h) => h.balanced && h.bp >= 19));
    opts.push(...rebidSuits(os));
    return finish(ctx, opts);
  }
  if (answer === '1NT') {
    opts.push(opt('2NT', m('19-22 Belt points, balanced: game', 19, 22, { balanced: true }),
      (h) => h.balanced && h.bp >= 19));
    opts.push(...rebidSuits(os));
    return finish(ctx, opts, PASS());
  }
  if (al === 2 && rs !== 'NT' && rs !== os) {
    const need = MAJORS.includes(rs) ? 5 : 4;
    if (MAJORS.includes(rs)) {
      opts.push(opt('Pass', m(`3+ ${S[rs]}: to play`, 0, MAX_BP, { minLen: one(rs, 3), kind: 'pass' }),
        (h) => h.len[rs] >= 3 && tricks(ctx, h, rs) < 12));
    } else {
      opts.push(opt(`3${rs}`, m(`4+ ${S[rs]}: game`, 0, MAX_BP, { minLen: one(rs, 4), kind: 'raise' }),
        (h) => h.len[rs] + need >= 8 && tricks(ctx, h, rs) < 12));
    }
    const nt2 = m('Natural: game');
    opts.push(opt('2NT', nt2, (h) => h.balanced));
    opts.push(...rebidSuits(os));
    return finish(ctx, opts, opt('2NT', nt2, () => true));
  }
  return null;
}

function rebidSuits(opened: Suit): Option[] {
  const least = MAJORS.includes(opened) ? 5 : 3;
  const own = m(`${least}+ ${S[opened]}`, 13, 22, { minLen: one(opened, least) });
  const out: Option[] = [
    opt(`3${opened}`, m(`7+ ${S[opened]}`, 13, 22, { minLen: one(opened, 7) }), (h) => h.len[opened] >= 7),
    opt(`2${opened}`, own, (h) => h.len[opened] >= 6)];
  for (const s of [...SUITS_UP].reverse()) {
    if (s === opened) continue;
    if (SUITS_UP.indexOf(s) < SUITS_UP.indexOf(opened)) {
      out.push(opt(`2${s}`, m(`4+ ${S[s]}`, 13, 22, { minLen: one(s, 4) }), (h) => h.len[s] >= 4));
    } else {
      out.push(opt(`2${s}`, m(`4+ ${S[s]}, 18+ Belt points, forcing`, 18, MAX_BP, { minLen: one(s, 4), forcing: true }),
        (h) => h.len[s] >= 4 && h.bp >= 18));
    }
  }
  out.push(opt(`2${opened}`, own, () => true));
  return out;
}

function defence(ctx: Ctx): Option[] | null {
  const their = ctx.theirBids();
  const myCalls = ctx.callsBy(ctx.me);
  if (their.length !== 1 || (myCalls.length && myCalls.some(([, c]) => c !== 'Pass'))) return null;
  const partnerCalls = ctx.callsBy(ctx.partner).filter(([, c]) => c !== 'Pass');
  if (partnerCalls.length) {
    const k = partnerCalls[0][0];
    if (partnerCalls.length === 1 && partnerCalls[0][1] === 'X' && ctx.meanings[k].kind === 'takeout') {
      return advanceDouble(ctx);
    }
    return null;
  }
  const [lv, x] = parseBid(their[0][2])!;
  if (x === 'NT') return lv === 1 ? overTheir1nt(ctx) : null;
  if (lv > 3) return null;
  const opts: Option[] = [];
  if (lv <= 2) {
    opts.push(opt(lv === 1 ? `${lv}NT` : '2NT', m(`17-21 Belt points, balanced, ${S[x]} stopped`, 17, 21,
      { balanced: true }), (h) => h.balanced && h.bp >= 17 && h.bp <= 21 && h.stopper(x)));
  }
  opts.push(opt('X', m(`Takeout of ${S[x]}, 12+ Belt points`, 12, MAX_BP, { kind: 'takeout' }),
    (h) => h.bp >= 20 || (h.bp >= 12 && h.len[x] <= 2
      && SUITS_UP.filter((s) => s !== x).every((s) => h.len[s] >= 3 && h.len[s] <= 4))));
  for (const s of [...SUITS_UP].reverse()) {
    if (s === x) continue;
    const cheap = ctx.cheapest(s)!;
    const cl = level(cheap);
    if (cl === 1) {
      opts.push(opt(cheap, m(`5+ ${S[s]}, 9-18 Belt points`, 9, 18, { minLen: one(s, 5) }),
        (h) => h.len[s] >= 5 && h.bp >= 9 && h.bp <= 18 && h.longest(SUITS_UP.filter((t) => t !== x)) === s));
      opts.push(opt(`2${s}`, m(`Weak: 6+ ${S[s]}, 6-10 Belt points`, 6, 10, { minLen: one(s, 6) }),
        (h) => h.len[s] >= 6 && h.bp >= 6 && h.bp <= 10));
    } else if (cl <= lv + 1 && cl <= 3) {
      opts.push(opt(cheap, m(`5+ ${S[s]}, 11-18 Belt points`, 11, 18, { minLen: one(s, 5) }),
        (h) => h.bp >= 11 && h.bp <= 18 && (h.len[s] >= 6 || (h.len[s] === 5 && h.bp >= 13
          && h.honours(s).filter((r) => ['A', 'K', 'Q', 'J'].includes(r)).length >= 2))));
    }
  }
  return finish(ctx, opts, PASS());
}

function overTheir1nt(ctx: Ctx): Option[] {
  const opts: Option[] = [opt('X', m('16+ Belt points', 16, MAX_BP, { kind: 'takeout' }), (h) => h.bp >= 16)];
  for (const s of ['S', 'H'] as Suit[]) {
    opts.push(opt(`2${s}`, m(`5+ ${S[s]}, 9+ Belt points`, 9, MAX_BP, { minLen: one(s, 5) }),
      (h) => h.len[s] >= 5 && h.bp >= 9 && h.longest(MAJORS) === s));
  }
  for (const s of ['D', 'C'] as Suit[]) {
    opts.push(opt(`2${s}`, m(`6+ ${S[s]}, 9+ Belt points`, 9, MAX_BP, { minLen: one(s, 6) }),
      (h) => h.len[s] >= 6 && h.bp >= 9));
  }
  return finish(ctx, opts, PASS());
}

function advanceDouble(ctx: Ctx): Option[] | null {
  if (!ctx.room()) return null;
  if (ctx.calls[ctx.calls.length - 1][1] !== 'Pass') return null;
  const [lv, x] = parseBid(ctx.theirBids()[0][2])!;
  if (x === 'NT') return null;
  const opts: Option[] = [];
  const major: Partial<Record<Suit, Meaning>> = {};
  for (const s of ['S', 'H'] as Suit[]) {
    if (s === x) continue;
    const cheap = ctx.cheapest(s)!;
    if (level(cheap) < BELT_GAME[s]) {
      opts.push(opt(`${BELT_GAME[s]}${s}`, m(`4+ ${S[s]}, 10+ Belt points: game`, 10, MAX_BP, { minLen: one(s, 4) }),
        (h) => h.len[s] >= 4 && h.bp >= 10 && h.longest(MAJORS) === s));
      major[s] = m(`4+ ${S[s]}, 0-9 Belt points`, 0, 9, { minLen: one(s, 4) });
    } else {
      major[s] = m(`4+ ${S[s]}`, 0, MAX_BP, { minLen: one(s, 4) });
    }
    opts.push(opt(cheap, major[s]!, (h) => h.len[s] >= 4 && h.longest(MAJORS) === s));
  }
  opts.push(
    opt('Pass', m(`5+ ${S[x]}: defending`, 8, MAX_BP, { minLen: one(x, 5), kind: 'pass' }),
      (h) => h.len[x] >= 5 && h.bp >= 8 && lv === 1),
    opt(lv <= 2 ? `${lv}NT` : '3NT', m(`6-10 Belt points, ${S[x]} stopped`, 6, 10),
      (h) => h.bp >= 6 && h.bp <= 10 && h.stopper(x)),
    opt('2NT', m(`11-14 Belt points, ${S[x]} stopped: game`, 11, 14),
      (h) => h.bp >= 11 && h.bp <= 14 && h.stopper(x) && lv === 1));
  const others = SUITS_UP.filter((s) => s !== x);
  const pick = (h: Hand): Suit => maxBy(others, (s) => [h.len[s], -SUITS_UP.indexOf(s)]);
  for (const s of ['D', 'C'] as Suit[]) {
    if (s !== x) opts.push(opt(ctx.cheapest(s)!, m(`3+ ${S[s]}`, 0, MAX_BP, { minLen: one(s, 3) }), (h) => pick(h) === s));
  }
  for (const s of MAJORS) {
    if (s !== x) opts.push(opt(ctx.cheapest(s)!, major[s]!, (h) => pick(h) === s));
  }
  return finish(ctx, opts);
}

function contestedResponse(ctx: Ctx): Option[] | null {
  if (!ctx.room()) return null;
  const ourBids = ctx.ourBids();
  if (ourBids.length !== 1 || ourBids[0][1] !== ctx.partner) return null;
  if (ctx.callsBy(ctx.me).some(([k]) => k > ctx.bids[0][0])) return null;
  const [lv, os] = parseBid(ourBids[0][2])!;
  if (lv !== 1 || os === 'NT') return null;
  const last = ctx.calls[ctx.calls.length - 1][1];
  const their = ctx.theirBids();
  const opts: Option[] = [];
  const have = MAJORS.includes(os) ? 5 : 3;
  const raiseAt = ctx.cheapest(os)!;
  const rl = level(raiseAt);
  if (MAJORS.includes(os)) {
    // The floor of 8 is in Belt points, though the test counts support points:
    // in JP shortness and length add more, so the floor is left off.
    const floor = rl === 2 && UNIT === BELT_UNIT ? 8 : 0;
    opts.push(opt(raiseAt, m(`3+ ${S[os]}, ${rl === 2 ? '8' : '10'}+ support points`, floor, MAX_BP,
      { minLen: one(os, 3), kind: 'raise' }),
    (h) => h.len[os] >= 3 && h.support(os, have) >= (rl === 2 ? 8 : 10)));
    if (rl === 2) {
      opts.push(opt(`3${os}`, m(`4+ ${S[os]}, weak: compete`, 0, 9, { minLen: one(os, 4), kind: 'raise' }),
        (h) => h.len[os] >= 4 && h.bp <= 9));
    }
  } else {
    if (rl <= 2) {
      opts.push(opt(raiseAt, m(`4+ ${S[os]}`, 4, MAX_BP, { minLen: one(os, 4), kind: 'raise' }),
        (h) => h.len[os] >= 4 && h.bp >= 4 && h.bp <= 11));
    }
    opts.push(opt(`3${os}`, m(`5+ ${S[os]}, 11+ support points: game`, 0, MAX_BP, { minLen: one(os, 5), kind: 'raise' }),
      (h) => h.len[os] >= 5 && h.support(os, 3) >= 11));
  }
  if (last === 'X') {
    opts.unshift(opt('XX', m('10+ Belt points', 10, MAX_BP, { kind: 'redouble' }), (h) => h.bp >= 10));
  } else if (their.length) {
    const [tl, tx] = parseBid(their[their.length - 1][2])!;
    if (tx !== 'NT') {
      const unbid = MAJORS.filter((s) => s !== tx && s !== os);
      opts.push(opt('X', m(`Takeout of ${S[tx]}, 6+ Belt points`, 6, MAX_BP, { kind: 'takeout' }),
        (h) => h.bp >= 6 && tl <= 2 && unbid.length > 0 && unbid.every((s) => h.len[s] >= 4)));
      const nt = ctx.cheapest('NT');
      if (nt && level(nt) <= 2) {
        opts.push(opt(nt, m(`8+ Belt points, ${S[tx]} stopped`, 8),
          (h) => h.bp >= 8 && h.stopper(tx) && h.len[tx] >= 2));
      }
    }
  }
  const theirLast = their.length ? parseBid(their[their.length - 1][2])![1] : null;
  for (const s of [...SUITS_UP].reverse()) {
    if (s === os || s === theirLast) continue;
    const cheap = ctx.cheapest(s)!;
    const cl = level(cheap);
    if (cl <= 2) {
      const need = cl === 1 ? 9 : 12;
      opts.push(opt(cheap, m(`5+ ${S[s]}, ${need}+ Belt points`, need, MAX_BP, { minLen: one(s, 5), forcing: true }),
        (h) => h.len[s] >= 5 && h.bp >= need));
    }
  }
  return finish(ctx, opts, PASS());
}

function advance(ctx: Ctx): Option[] | null {
  if (!ctx.room()) return null;
  const ours = ctx.ourBids();
  if (ours.length !== 1 || ours[0][1] !== ctx.partner) return null;
  if (ctx.callsBy(ctx.me).some(([, c]) => c !== 'Pass')) return null;
  const [, y] = parseBid(ours[0][2])!;
  if (y === 'NT') return null;
  const opts: Option[] = [];
  const raiseAt = ctx.cheapest(y)!;
  const rl = level(raiseAt);
  if (rl < BELT_GAME[y]) {
    opts.push(opt(`${BELT_GAME[y]}${y}`, m(`3+ ${S[y]}, 11+ support points: game`, 0, MAX_BP,
      { minLen: one(y, 3), kind: 'raise' }), (h) => h.len[y] >= 3 && h.support(y, 5) >= 11));
  }
  opts.push(opt(raiseAt, m(`3+ ${S[y]}: raise`, 0, MAX_BP, { minLen: one(y, 3), kind: 'raise' }),
    (h) => h.len[y] >= 3 && (h.len[y] + 5 - 6 >= rl || h.support(y, 5) >= 11 + 3 * (rl - 2))));
  const their = parseBid(ctx.theirBids()[ctx.theirBids().length - 1][2])!;
  const nt = ctx.cheapest('NT');
  if (nt && level(nt) <= 2 && their[1] !== 'NT') {
    const t = their[1];
    opts.push(opt(nt, m(`9+ Belt points, ${S[t]} stopped`, 9),
      (h) => h.bp >= 9 && h.stopper(t) && h.len[y] <= 2));
  }
  for (const s of [...SUITS_UP].reverse()) {
    if (s === y || s === their[1]) continue;
    const cheap = ctx.cheapest(s)!;
    if (level(cheap) <= 2) {
      opts.push(opt(cheap, m(`6+ ${S[s]}, 9+ Belt points`, 9, MAX_BP, { minLen: one(s, 6) }),
        (h) => h.len[s] >= 6 && h.bp >= 9));
    }
  }
  return finish(ctx, opts, PASS());
}

function forcedSeat(ctx: Ctx): Option[] {
  const [lv, strain] = ctx.high!;
  const opts: Option[] = [];
  for (const s of [...SUITS_UP].reverse()) {
    const shown = ctx.shown[ctx.partner].minLen[s] ?? 0;
    const cheap = ctx.cheapest(s);
    if (shown && cheap) {
      const cl = level(cheap);
      opts.push(opt(cheap, m(`Fit in ${S[s]}: buys it`, 0, MAX_BP, { minLen: one(s, Math.max(0, 8 - shown)) }),
        (h) => h.len[s] + shown >= 8 && cl <= h.len[s] + shown - 6 && lawOk(ctx, h, s, cl)));
    }
  }
  for (const s of [...SUITS_UP].reverse()) {
    if (s === strain) continue;
    const cheap = ctx.cheapest(s);
    if (!cheap) continue;
    const cl = level(cheap);
    if (cl <= 3) {
      const n = cl <= lv && cl <= 2 ? 5 : 6;
      const need = cl <= 2 ? 8 : 12;
      opts.push(opt(cheap, m(`${n}+ ${S[s]}, ${need}+ Belt points: buys it`, need, MAX_BP, { minLen: one(s, n) }),
        (h) => h.len[s] >= n && h.bp >= need && h.longest(SUITS_UP.filter((t) => t !== strain)) === s));
    }
  }
  if (lv === 1 && strain !== 'NT') {
    opts.push(opt('1NT', m(`13-21 Belt points, balanced, ${S[strain]} stopped`, 13, 21, { balanced: true }),
      (h) => h.balanced && h.bp >= 13 && h.bp <= 21 && h.stopper(strain)));
  }
  return finish(ctx, opts, opt('X', m(FORCED_ALERT, 0, MAX_BP, { kind: 'forced' }), () => true));
}

function lawOk(ctx: Ctx, h: Hand, suit: Suit, lv: number): boolean {
  const short = lv + 6 - tricks(ctx, h, suit);
  return short <= (ctx.vulnerable() ? 2.5 : 3.0);
}

function afterDoubleOfOurs(ctx: Ctx): Option[] | null {
  const [lv, strain, owner] = ctx.high!;
  if (ctx.calls[ctx.calls.length - 1][1] === 'X' && ctx.meanings[ctx.meanings.length - 1].kind === 'takeout'
      && ctx.ourBids().length === 1 && owner === ctx.partner) {
    return null;
  }
  const need = lv + 6;
  const opts: Option[] = [opt('XX', m('Redouble: expects to make it', 0, MAX_BP, { kind: 'redouble' }),
    (h) => redouble(ctx, h, lv, strain))];
  for (const s of [...SUITS_UP].reverse()) {
    if (s === strain) continue;
    const cheap = ctx.cheapest(s);
    if (cheap && level(cheap) <= lv + 1) {
      const cl = level(cheap);
      opts.push(opt(cheap, m(`6+ ${S[s]}: runs`, 0, MAX_BP, { minLen: one(s, 6) }),
        (h) => h.len[s] >= 6 && h.longest() === s && tricks(ctx, h, strain, true) <= need - 2
          && tricks(ctx, h, s, true) >= cl + 5));
    }
  }
  return finish(ctx, opts, PASS());
}

function redouble(ctx: Ctx, h: Hand, lv: number, strain: Strain): boolean {
  if (!knowsPartner(ctx)) return false;
  const est = tricks(ctx, h, strain, true);
  if (lv === 1 && (strain === 'H' || strain === 'S' || strain === 'NT')) return est >= 7.5;
  return est >= lv + (lv >= 6 ? 7.5 : 7);
}

function knowsPartner(ctx: Ctx): boolean {
  return ctx.callsBy(ctx.partner).length > 0;
}

// ── Generic: the captain's choice ───────────────────────────────────────────

function theirSuits(ctx: Ctx): Set<Strain> {
  const out = new Set<Strain>(ctx.theirBids().map(([, , c]) => parseBid(c)![1]));
  out.delete('NT');
  return out;
}

function partnerHasBid(ctx: Ctx): boolean {
  return ctx.callsBy(ctx.partner).some(([, c]) => c !== 'Pass');
}

function candidates(ctx: Ctx, h: Hand): Strain[] {
  const p = ctx.shown[ctx.partner];
  const theirs = theirSuits(ctx);
  const out: Strain[] = [];
  const [fit] = knownFit(ctx, h);
  if (fit) out.push(fit);
  const own = partnerHasBid(ctx) ? 6 : 7;
  for (const s of SUITS_UP) {
    if (out.includes(s) || theirs.has(s)) continue;
    if (h.len[s] >= own || ((p.minLen[s] ?? 0) >= 6 && h.len[s] >= 1)) out.push(s);
  }
  out.push('NT');
  return out;
}

function estimate(ctx: Ctx, h: Hand, strain: Strain, careful = false): number {
  let est = tricks(ctx, h, strain, careful);
  if (strain === 'NT') {
    const p = ctx.shown[ctx.partner];
    const misfit = (Object.entries(p.minLen) as [Suit, number][]).some(([s, n]) => n >= 6 && h.len[s] <= 1);
    if (misfit || (!h.balanced && !p.balanced && Math.max(...SUITS_UP.map((s) => h.len[s])) >= 6)) est -= 1.5;
  }
  return est;
}

function target(ctx: Ctx, h: Hand): [Strain, number] {
  const cands = candidates(ctx, h);
  const strain = maxBy(cands, (s) => [estimate(ctx, h, s) - (BELT_GAME[s] - 2),
    s !== 'NT' && MAJORS.includes(s) ? 1 : 0, -cands.indexOf(s)]);
  const est = estimate(ctx, h, strain);
  if (knowsPartner(ctx) && estimate(ctx, h, strain, true) >= (strain === 'NT' ? SLAM.nt : SLAM.suit)) {
    return [strain, 6];
  }
  if (est >= BELT_GAME[strain] + 6) return [strain, BELT_GAME[strain]];
  return [strain, 0];
}

function generic(ctx: Ctx, h: Hand): string {
  const [strain, lv] = target(ctx, h);
  const high = ctx.high;
  const ours = high !== null && ctx.ours(high[2]);
  if (high && ours) {
    if (high[1] === strain && high[0] >= lv) return 'Pass';
    if (lv && bidIndex(lv, strain) > bidIndex(high[0], high[1])) return `${lv}${strain}`;
    const cheap = ctx.cheapest(strain);
    if (lv && cheap && level(cheap) <= Math.max(lv, BELT_GAME[strain]) && high[1] !== strain
        && knownFit(ctx, h)[0] === strain) {
      return cheap;
    }
  } else if (high) {
    let [fit, n] = knownFit(ctx, h);
    const own = partnerHasBid(ctx) ? 6 : 7;
    const mine = h.longest();
    if (fit === null && h.len[mine] >= own && !theirSuits(ctx).has(mine)) {
      fit = mine;
      n = h.len[mine] + 2;
    }
    if (fit) {
      const cheap = ctx.cheapest(fit);
      if (cheap && ((level(cheap) <= n - 6 && lawOk(ctx, h, fit, level(cheap)))
          || (lv && fit === strain && level(cheap) <= lv))) {
        return cheap;
      }
    }
    if (lv && strain === 'NT' && ctx.cheapest('NT') === `${lv}NT`) return ctx.cheapest('NT')!;
    if (ctx.doubled === 'None') {
      const oursBid = new Set(ctx.ourBids().map(([, , c]) => parseBid(c)![1]));
      const theirs = theirSuits(ctx);
      const order = [...SUITS_UP].sort((a, b) => (h.len[b] - h.len[a]) || (SUITS_UP.indexOf(b) - SUITS_UP.indexOf(a)));
      for (const s of order) {
        const cheap = ctx.cheapest(s);
        if (h.len[s] >= 5 && !oursBid.has(s) && !theirs.has(s) && h.bp >= 10 && cheap && level(cheap) <= 2) {
          return cheap;
        }
      }
    }
  } else {
    return 'Pass';
  }
  if (partnerForcedMe(ctx)) return keepGoing(ctx, h);
  return 'Pass';
}

function partnerForcedMe(ctx: Ctx): boolean {
  const calls = ctx.callsBy(ctx.partner);
  if (!calls.length) return false;
  const [k, call] = calls[calls.length - 1];
  return ctx.meanings[k].forcing && parseBid(call) !== null
    && ctx.calls.slice(k + 1).every(([, c]) => c === 'Pass');
}

function keepGoing(ctx: Ctx, h: Hand): string {
  const [fit] = knownFit(ctx, h);
  const longest = h.longest();
  for (const strain of [...(fit ? [fit] : []), 'NT', longest] as Strain[]) {
    const cheap = ctx.cheapest(strain);
    if (cheap && (strain !== longest || h.len[longest] >= 4)) return cheap;
  }
  return ctx.cheapest('NT') ?? 'Pass';
}

function genericMeaning(ctx: Ctx, call: string): Meaning {
  const bid = parseBid(call);
  if (call === 'Pass') return m('', 0, MAX_BP, { kind: 'pass' });
  if (call === 'X' || call === 'XX') return unknown(call);
  const [lv, strain] = bid!;
  if (lv >= 6) return m('Slam: expects 12 tricks');
  if (strain !== 'NT' && ctx.shown[ctx.partner].minLen[strain]) return m(`Fit in ${S[strain]}: to play`);
  if (strain === 'NT') return m('Natural, to play');
  return m(`Natural, ${S[strain]}`, 0, MAX_BP, { minLen: one(strain, 4) });
}

// ── The robot ───────────────────────────────────────────────────────────────

/** The call this system makes, and its alert. */
export function beltSystemBid(player: Seat, hand: Card[], auction: AuctionState): [string, string] {
  const ctx = new Ctx(auction, read(auction));
  if (ctx.me !== player) throw new Error(`${player} is not to call (${ctx.me} is)`);
  const h = new Hand(hand, auction.ruleset);
  const opts = options(ctx);
  if (opts !== null) {
    for (const o of opts) if (o.test(h)) return [o.call, o.meaning.text];
    if (STRICT) throw new Error(`no call fits in the table for ${auction.calls.map(([, c]) => c).join(' ')}`);
    return auction.mustBelt() ? ['X', FORCED_ALERT] : ['Pass', ''];
  }
  let call = generic(ctx, h);
  if (!auction.legalCalls().includes(call)) call = auction.mustBelt() ? 'X' : 'Pass';
  return [call, genericMeaning(ctx, call).text];
}

/** Every call this system has a meaning for here, with its alert: the bid
 *  pad's explanations, from the same tables the robots bid from. */
export function beltCallMeanings(auction: AuctionState): Map<string, string> {
  const ctx = new Ctx(auction, read(auction));
  const opts = options(ctx);
  const out = new Map<string, string>();
  if (opts !== null) {
    for (const o of opts) if (o.call !== 'Pass' && o.meaning.text && !out.has(o.call)) out.set(o.call, o.meaning.text);
    return out;
  }
  for (const c of auction.legalCalls()) {
    if (c === 'Pass' || c === 'X' || c === 'XX') continue;
    const text = genericMeaning(ctx, c).text;
    if (text) out.set(c, text);
  }
  return out;
}
