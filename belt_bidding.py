"""Buy it or belt it's own bidding system (bridge/rulesets.py BELT).

Belt is ordinary bridge -- the highest card wins -- and no auction may end on
an undoubled bid, so every contract is played doubled or redoubled. This
system is built from that scoring alone; it takes nothing from gib.py, ai.py
or the second highest game (the owner's rule, 2026-12-22). The plan it follows,
and the measurements behind it (research/belt_bidding_study.py, 800 deals
solved under Belt's rule):

* Belt game is low: 2♥ 2♠ 2NT doubled (8 tricks), 3♣ 3♦ doubled (9), and
  1♥ 1♠ 1NT redoubled (7). Above that a level scores less than the overtrick
  it replaces, so nothing is bid higher except to outbid them or for slam.
* Belt points (BP): A 5, K 3, Q 1.5, J 1, 10 0.5, fitted to the deals'
  double dummy tricks. With a fit the fit total is both hands' BP, 2 for each
  trump past eight, and side-suit shortness (doubleton 1, singleton 2, void
  3); tricks are about the fit total / 3. In notrump shape adds nothing:
  tricks are about (BP - 9) / 2.
* Belt's law: with a fit, compete to the level of your trumps (8 trumps: the
  2 level, 9: the 3 level) -- their 2-level contract with a fit is game.
* Every double a seat could have passed is for takeout. The penalty comes
  free: the seat that would pass the auction out must double ("belt it") or
  bid on ("buy it"), and that forced double shows no suit to buy there.
* The side that bought it redoubles when it expects the contract and one
  more (just the contract, at 1♥ 1♠ 1NT), runs when it expects to be two
  short with a better suit, and otherwise sits.

How a call is chosen, and how it is read, are one table: `_options` lists, for
an auction, the calls this system makes there with what each shows (a
`Meaning`) and the test a hand must pass. A robot makes the first call whose
test its hand passes; a call already made is read as the meaning its table
gives it. Auctions no table covers go to `_generic`, whose calls are read by
`_generic_meaning`, which depends only on the auction. So an alert depends
only on the auction and the call, and partner reads a call exactly as the
robot that made it meant it. The bid pad reads the same tables.

Second highest, belted (``rulesets.BELTED``) bids this same system: Belt's
auction and scoring, with second highest's trick rule (the owner's pick,
2026-12-23). There a hand is valued in second highest's judgement points (JP:
K = Q = 3, A = J = 10 = 9 = 1) instead of Belt points, and the tricks are
second highest's (research/belted_bidding_study.py, 800 deals solved under
that rule): in a fit, 0.127 a JP, 0.582 a trump past eight and 0.224 a
shortness point, plus 5.16; in notrump 0.167 a JP plus 2.68. The tables keep
their Belt-point numbers: a JP count is first turned into the Belt points that
are as rare (`BELTED_EQUIVALENT`), so a hand opens there as often as here, and
every range a call shows is turned back into JP, so its alert quotes JP and
stays true of the hand. `Ctx` picks the unit from the auction's ruleset.

Imports no RNG, and nothing from the second highest robots.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Callable

from bridge.auction import PARTNERS, PARTNERSHIP, PLAYERS, AuctionState
from bridge.rulesets import BELTED
from card import Card, SUIT_SYMBOLS, bid_index, parse_bid

#: Belt points per card, fitted to Belt's double dummy tricks.
BELT_POINTS = {'A': 5.0, 'K': 3.0, 'Q': 1.5, 'J': 1.0, '10': 0.5}

#: The lowest level at which a doubled contract is game.
BELT_GAME = {'C': 3, 'D': 3, 'H': 2, 'S': 2, 'NT': 2}

#: Careful tricks for a slam: in a suit, and in notrump (BELT_SLAM_STUDY:
#: 12 tricks are only even money at a fit total of about 38, or 36 BP in NT).
SLAM = {False: 12.8, True: 13.4}

#: The highest Belt points a hand can hold (A K Q J 10 in every suit).
MAX_BP = 44

SUITS_UP = ('C', 'D', 'H', 'S')
MAJORS = ('H', 'S')
S = SUIT_SYMBOLS

FORCED_ALERT = "Forced double: no suit to buy here."

#: Tests set this: a hand that no call in a table fits is an error there.
STRICT = False

#: Second highest, belted's count: judgement points.
JUDGEMENT_POINTS = {'K': 3, 'Q': 3, 'A': 1, 'J': 1, '10': 1, '9': 1}

#: BELTED: the fewest JP as rare as N Belt points, for N = 0..30 (200,000
#: random hands, research/belted_bidding_study.py, table 3). Past 30, one JP
#: a Belt point.
BELTED_EQUIVALENT = (0, 3, 4, 5, 6, 7, 7, 8, 9, 9, 10, 11, 12, 12, 13, 14, 14,
                     15, 16, 16, 17, 18, 18, 19, 20, 21, 21, 22, 22, 23, 24)


class Unit:
    """How a ruleset counts a hand. `bp` (what the tables compare) is Belt
    points; `shown` turns a Belt-point bound into the unit a call's alert
    quotes (and partner reads), `points` counts a hand in that unit."""

    def __init__(self, name: str, table: dict, equivalent: tuple | None, span: int):
        self.name = name
        self.table = table
        self.equivalent = equivalent
        #: How far above the bottom of an open range partner is counted.
        self.span = span

    def low(self, bp: int) -> int:
        """The fewest points (this unit) of a hand with `bp`+ Belt points."""
        if self.equivalent is None or bp <= 0:
            return bp
        if bp < len(self.equivalent):
            return self.equivalent[bp]
        return self.equivalent[-1] + bp - (len(self.equivalent) - 1)

    def high(self, bp: int) -> int:
        """The most points (this unit) of a hand with at most `bp` Belt points."""
        if self.equivalent is None or bp >= MAX_BP:
            return bp
        return self.low(bp + 1) - 1

    def bp(self, points: float) -> int:
        """Belt points as rare as these points: the most N with low(N) <= them."""
        if self.equivalent is None:
            return int(points)
        n = 0
        while self.low(n + 1) <= points:
            n += 1
        return n


BELT_UNIT = Unit('Belt points', BELT_POINTS, None, 12)
JP_UNIT = Unit('JP', JUDGEMENT_POINTS, BELTED_EQUIVALENT, 9)
#: The unit of the auction being read: `Ctx` sets it from the ruleset.
_UNIT = BELT_UNIT


def unit_for(ruleset: str | None) -> Unit:
    return JP_UNIT if ruleset == BELTED else BELT_UNIT


# ── Hands ────────────────────────────────────────────────────────────────────

class Hand:
    """What the system counts in a hand."""

    def __init__(self, cards: list[Card], ruleset: str | None = None):
        self.cards = cards
        self.unit = unit_for(ruleset)
        self.len = {s: sum(1 for c in cards if c.suit == s) for s in SUITS_UP}
        exact = sum(self.unit.table.get(c.rank, 0.0) for c in cards)
        #: The hand's points in its unit (Belt points, or JP): what alerts quote.
        self.exact_bp = exact
        self.points = int(exact)
        #: Whole Belt points (a half rounds down), or the Belt points as rare
        #: as its JP: every table compares these.
        self.bp = self.unit.bp(exact)
        shape = sorted(self.len.values(), reverse=True)
        self.balanced = shape in ([4, 3, 3, 3], [4, 4, 3, 2], [5, 3, 3, 2])

    def honours(self, suit: str) -> list[str]:
        return [c.rank for c in self.cards if c.suit == suit and c.rank in BELT_POINTS]

    def short(self, trump: str | None) -> int:
        """Shortness outside trumps: doubleton 1, singleton 2, void 3."""
        return sum(max(0, 3 - n) for s, n in self.len.items() if s != trump)

    def support(self, trump: str, partner_has: int) -> int:
        """Support points for a raise: BP, shortness, and 2 a trump past eight.
        In JP: shortness 2 a point and 5 a trump past eight (about what they're
        worth in tricks there), turned into Belt points as rare."""
        extra = max(0, self.len[trump] + partner_has - 8)
        if self.unit.equivalent is not None:
            return self.unit.bp(self.points + 2 * self.short(trump) + 5 * extra)
        return self.bp + self.short(trump) + 2 * extra

    def stopper(self, suit: str) -> bool:
        h, n = self.honours(suit), self.len[suit]
        return ('A' in h or ('K' in h and n >= 2) or ('Q' in h and n >= 3)
                or ('J' in h and n >= 4))

    def longest(self, among=SUITS_UP) -> str:
        """The longest suit; of equal ones the higher, as natural bidding does."""
        return max(among, key=lambda s: (self.len[s], SUITS_UP.index(s)))


# ── Meanings ─────────────────────────────────────────────────────────────────

@dataclass
class Meaning:
    """What a call shows: a Belt point range and suit lengths. `text` is its
    alert; every number in it is true of the hand that makes the call."""
    text: str = ''
    lo: int = 0
    hi: int = MAX_BP
    min_len: dict = field(default_factory=dict)
    balanced: bool = False
    forcing: bool = False
    #: 'forced' (the forced double), 'takeout', 'artificial', 'raise',
    #: 'natural', 'pass', 'redouble'.
    kind: str = 'natural'


@dataclass
class Option:
    call: str
    meaning: Meaning
    test: Callable[[Hand], bool]


_RANGE = re.compile(r'(\d+)-(\d+) (Belt|support) points')
_FROM = re.compile(r'(\d+)\+ (Belt|support) points')


def _shown_text(text: str) -> str:
    """An alert's Belt-point numbers in the auction's unit."""
    u = _UNIT
    if u.equivalent is None:
        return text

    def name(kind: str) -> str:
        return u.name if kind == 'Belt' else 'support points'
    text = _RANGE.sub(lambda m: f'{u.low(int(m[1]))}-{u.high(int(m[2]))} {name(m[3])}', text)
    return _FROM.sub(lambda m: f'{u.low(int(m[1]))}+ {name(m[2])}', text)


def _m(text: str, lo: int = 0, hi: int = MAX_BP, **kw) -> Meaning:
    """A meaning whose numbers are written in Belt points: in JP they are
    shown as the JP of the hands the test lets through."""
    return Meaning(text=_shown_text(text), lo=_UNIT.low(lo), hi=_UNIT.high(hi), **kw)


# ── The auction as this system reads it ──────────────────────────────────────

class Ctx:
    """An auction at the point where `me` is to call, with every earlier call
    read in this system: what each seat has shown so far."""

    def __init__(self, auction: AuctionState, meanings: list[Meaning]):
        global _UNIT
        _UNIT = unit_for(auction.ruleset)
        self.a = auction
        self.calls = list(auction.calls)
        self.meanings = meanings
        self.me = auction.current_player()
        self.partner = PARTNERS[self.me]
        i = PLAYERS.index(self.me)
        self.lho, self.rho = PLAYERS[(i + 1) % 4], PLAYERS[(i + 3) % 4]
        self.side = PARTNERSHIP[self.me]
        self.vul = auction.vulnerability
        self.shown = {p: _combine([m for (s, _), m in zip(self.calls, meanings) if s == p])
                      for p in PLAYERS}
        self.bids = [(k, s, c) for k, (s, c) in enumerate(self.calls) if parse_bid(c)]
        self.high = auction.highest_bid            # (level, strain, player) or None
        self.doubled = auction.doubled

    # who has done what
    def bids_by(self, seat: str) -> list[str]:
        return [c for _, s, c in self.bids if s == seat]

    def ours(self, seat: str) -> bool:
        return PARTNERSHIP[seat] == self.side

    @property
    def opener(self) -> str | None:
        return self.bids[0][1] if self.bids else None

    def our_bids(self) -> list[tuple[int, str, str]]:
        return [b for b in self.bids if self.ours(b[1])]

    def their_bids(self) -> list[tuple[int, str, str]]:
        return [b for b in self.bids if not self.ours(b[1])]

    def calls_by(self, seat: str) -> list[tuple[int, str]]:
        return [(k, c) for k, (s, c) in enumerate(self.calls) if s == seat]

    def vulnerable(self, side: str | None = None) -> bool:
        side = side or self.side
        return self.vul == 'Both' or self.vul == side

    def legal(self, call: str) -> bool:
        return call in self.a.legal_calls()

    def cheapest(self, strain: str) -> str | None:
        """The lowest legal bid in `strain`."""
        low = bid_index(self.high[0], self.high[1]) if self.high else -1
        for level in range(1, 8):
            if bid_index(level, strain) > low:
                return f'{level}{strain}'
        return None

    def room(self) -> bool:
        """A bid is still left in every strain: the tables that raise or name
        a suit at its cheapest need one (a person may have bid at the seven
        level), and `_generic` decides when there isn't."""
        return all(self.cheapest(s) is not None for s in ('C', 'D', 'H', 'S', 'NT'))


def _combine(ms: list[Meaning]) -> Meaning:
    """What a seat's calls show together: the narrowest range, the longest
    lengths. Forced doubles and passes add only what they say."""
    out = Meaning(kind='combined')
    for m in ms:
        if m.lo > out.lo and m.lo <= out.hi:
            out.lo = m.lo
        if m.hi < out.hi and m.hi >= out.lo:
            out.hi = m.hi
        for s, n in m.min_len.items():
            out.min_len[s] = max(out.min_len.get(s, 0), n)
        out.balanced = out.balanced or m.balanced
    return out


_READ_CACHE: dict = {}


def read(auction: AuctionState) -> list[Meaning]:
    """Every call of the auction, read in this system."""
    key = (auction.ruleset, auction.dealer, auction.vulnerability,
           tuple(c for _, c in auction.calls))
    hit = _READ_CACHE.get(key)
    if hit is not None:
        return hit
    out: list[Meaning] = []
    if auction.calls:
        prefix = _prefix(auction, len(auction.calls) - 1)
        out = list(read(prefix))
        out.append(meaning_of(prefix, auction.calls[-1][1], out))
    if len(_READ_CACHE) > 20000:
        _READ_CACHE.clear()
    _READ_CACHE[key] = out
    return out


def _prefix(auction: AuctionState, n: int) -> AuctionState:
    a = AuctionState(dealer=auction.dealer, vulnerability=auction.vulnerability,
                     ruleset=auction.ruleset)
    for seat, call in auction.calls[:n]:
        a.apply_call(seat, call)
    return a


def meaning_of(auction: AuctionState, call: str, earlier: list[Meaning] | None = None) -> Meaning:
    """What `call` would show if made now, in this system."""
    ctx = Ctx(auction, earlier if earlier is not None else read(auction))
    opts = _options(ctx)
    if opts is not None:
        for o in opts:
            if o.call == call:
                return o.meaning
        return _unknown(ctx, call)
    return _generic_meaning(ctx, call)


def _unknown(ctx: Ctx, call: str) -> Meaning:
    """A call the table has no place for (only a person makes one)."""
    bid = parse_bid(call)
    if call == 'Pass':
        return _m('', kind='pass')
    if call == 'X':
        return _m('Takeout double', kind='takeout')
    if call == 'XX':
        return _m('Redouble', kind='redouble')
    if bid and bid[1] != 'NT':
        return _m(f'Natural, {S[bid[1]]}', min_len={bid[1]: 4})
    return _m('Natural, to play')


# ── Estimates ────────────────────────────────────────────────────────────────

def _expect(m: Meaning) -> float:
    """Partner's likely points (Belt points, or JP) from what they've shown."""
    hi = min(m.hi, m.lo + _UNIT.span)
    return m.lo + 0.3 * (hi - m.lo)


def _partner_len(ctx: Ctx, h: Hand, suit: str) -> float:
    shown = ctx.shown[ctx.partner].min_len.get(suit, 0)
    return max(shown, (13 - h.len[suit]) / 3)


def tricks(ctx: Ctx, h: Hand, strain: str, careful: bool = False) -> float:
    """Our side's tricks in `strain`, from my hand and what partner showed.
    `careful` counts partner near the bottom of their range."""
    p = ctx.shown[ctx.partner]
    pbp = p.lo + 0.15 * (min(p.hi, p.lo + _UNIT.span) - p.lo) if careful else _expect(p)
    fit = h.len[strain] + _partner_len(ctx, h, strain) if strain != 'NT' else 0
    partner_short = 0.5 if p.balanced else 1.0
    if h.unit.equivalent is not None:          # BELTED: second highest's tricks
        if strain == 'NT':
            return 0.167 * (h.exact_bp + pbp) + 2.68
        return (0.127 * (h.exact_bp + pbp) + 0.582 * (fit - 8)
                + 0.224 * (h.short(strain) + partner_short) + 5.16)
    if strain == 'NT':
        return (h.exact_bp + pbp - 9) / 2
    total = h.exact_bp + pbp + 2 * (fit - 8) + h.short(strain) + partner_short
    return total / 3 - 0.2


def _known_fit(ctx: Ctx, h: Hand) -> tuple[str | None, int]:
    """Our longest suit that partner's calls and my hand make 8+ cards."""
    best, n = None, 0
    for s in SUITS_UP:
        shown = ctx.shown[ctx.partner].min_len.get(s, 0)
        if shown and h.len[s] + shown >= 8:
            k = h.len[s] + shown
            if (k, s in MAJORS) > (n, best in MAJORS if best else False):
                best, n = s, k
    return best, n


# ── The tables ───────────────────────────────────────────────────────────────

def _options(ctx: Ctx) -> list[Option] | None:
    """This auction's table, or None when `_generic` decides here."""
    if ctx.a.must_belt():
        return _forced_seat(ctx)
    ours, theirs = ctx.our_bids(), ctx.their_bids()
    if ctx.high and ctx.ours(ctx.high[2]) and ctx.doubled == 'X':
        table = _after_double_of_ours(ctx)
        if table is not None:
            return table
    if not ctx.bids:
        return _opening(ctx)
    if not theirs:
        mine, partners = ctx.bids_by(ctx.me), ctx.bids_by(ctx.partner)
        if not mine and len(partners) == 1 and _only_passes_since(ctx, ctx.partner) \
                and not _i_passed_since_bid(ctx):
            return _response(ctx, partners[0])
        if len(mine) == 1 and len(partners) == 1 and ctx.opener == ctx.me \
                and len(ctx.calls_by(ctx.me)) == _opening_turn(ctx) + 1:
            return _opener_rebid(ctx, mine[0], partners[0])
        return None
    if not ours:
        return _defence(ctx)
    if ctx.opener and ctx.ours(ctx.opener):
        return _contested_response(ctx)
    return _advance(ctx)


def _opening_turn(ctx: Ctx) -> int:
    """How many calls the opener had made before opening."""
    return sum(1 for k, c in ctx.calls_by(ctx.me) if k < ctx.bids[0][0])


def _only_passes_since(ctx: Ctx, seat: str) -> bool:
    last = max(k for k, s, _ in ctx.bids if s == seat)
    return all(c == 'Pass' for _, c in ctx.calls[last + 1:])


def _i_passed_since_bid(ctx: Ctx) -> bool:
    first = ctx.bids[0][0]
    return any(c == 'Pass' for k, c in ctx.calls_by(ctx.me) if k > first)


def _finish(ctx: Ctx, opts: list[Option], catch: Option | None = None) -> list[Option]:
    """Legal options only, one per call, ending in the catch-all."""
    seen: dict[str, Meaning] = {}
    out = []
    for o in opts:
        if not ctx.legal(o.call) or (o.call in seen and seen[o.call] is not o.meaning):
            continue
        seen.setdefault(o.call, o.meaning)
        out.append(o)
    if catch and ctx.legal(catch.call):
        out.append(Option(catch.call, seen.get(catch.call, catch.meaning), catch.test))
    return out


PASS = lambda text='': Option('Pass', _m(text, kind='pass'), lambda h: True)  # noqa: E731


def _opening(ctx: Ctx) -> list[Option]:
    vul = ctx.vulnerable()
    opts = [Option('2C', _m('Artificial: 23+ Belt points, forcing', 23, kind='artificial',
                            forcing=True), lambda h: h.bp >= 23),
            Option('1NT', _m('17-21 Belt points, balanced', 17, 21, balanced=True),
                   lambda h: h.balanced and 17 <= h.bp <= 21)]
    for s in ('S', 'H'):
        opts.append(Option(f'1{s}', _m(f'5+ {S[s]}, 13-22 Belt points', 13, 22, min_len={s: 5}),
                           lambda h, s=s: 13 <= h.bp <= 22 and h.len[s] >= 5
                           and h.longest(MAJORS) == s and h.len[s] >= max(h.len['C'], h.len['D'])))
    opts.append(Option('1D', _m(f'3+ {S["D"]}, 13-22 Belt points', 13, 22, min_len={'D': 3}),
                       lambda h: 13 <= h.bp <= 22 and h.len['D'] >= 3
                       and (h.len['D'] > h.len['C'] or (h.len['D'] == h.len['C'] >= 4))))
    opts.append(Option('1C', _m(f'3+ {S["C"]}, 13-22 Belt points', 13, 22, min_len={'C': 3}),
                       lambda h: 13 <= h.bp <= 22 and h.len['C'] >= 3))
    # a 5-card major too long for the minor test, e.g. 5♥ 6♣ with the clubs longer
    for s in ('S', 'H'):
        opts.append(Option(f'1{s}', opts[2 if s == 'S' else 3].meaning,
                           lambda h, s=s: 13 <= h.bp <= 22 and h.len[s] >= 5))
    opts.append(Option('1D', opts[4].meaning, lambda h: 13 <= h.bp <= 22 and h.len['D'] >= 3))
    for s in ('S', 'H', 'D'):
        opts.append(Option(f'2{s}', _m(f'Weak: exactly 6 {S[s]}, 7-12 Belt points', 7, 12,
                                       min_len={s: 6}),
                           lambda h, s=s: 7 <= h.bp <= 12 and h.len[s] == 6
                           and all(h.len[o] < 4 for o in MAJORS if o != s)))
    if not vul:
        for s in ('S', 'H', 'D', 'C'):
            opts.append(Option(f'3{s}', _m(f'Weak: 7+ {S[s]}, 6-12 Belt points', 6, 12,
                                           min_len={s: 7}),
                               lambda h, s=s: 6 <= h.bp <= 12 and h.len[s] >= 7))
    return _finish(ctx, opts, Option('Pass', _m('', 0, 22, kind='pass'), lambda h: True))


def _response(ctx: Ctx, opening: str) -> list[Option]:
    level, strain = parse_bid(opening)
    if opening == '1NT':
        return _over_1nt(ctx)
    if opening == '2C':
        return _over_2c(ctx)
    opts: list[Option] = []
    if level == 1 and strain in MAJORS:
        M = strain
        opts += [
            Option('2NT', _m(f'Artificial: 3+ {S[M]}, 17+ support points, forcing', 0,
                             kind='artificial', forcing=True, min_len={M: 3}),
                   lambda h: h.len[M] >= 3 and h.support(M, 5) >= 17),
            Option(f'2{M}', _m(f'3+ {S[M]}, 8-16 support points: game', 0, 16, min_len={M: 3},
                               kind='raise'),
                   lambda h: h.len[M] >= 3 and 8 <= h.support(M, 5) <= 16),
            Option('Pass', _m('', 0, 11, kind='pass'),
                   lambda h: h.len[M] >= 3 and h.support(M, 5) < 8)]
        if M == 'H':
            opts.append(Option('1S', _m(f'4+ {S["S"]}, 6+ Belt points', 6, min_len={'S': 4},
                                        forcing=True),
                               lambda h: h.len['S'] >= 4 and h.bp >= 6))
        if M == 'S':
            opts.append(Option('2H', _m(f'5+ {S["H"]}, 12+ Belt points', 12, min_len={'H': 5},
                                        forcing=True),
                               lambda h: h.len['H'] >= 5 and h.bp >= 12))
        for s in ('D', 'C'):
            opts.append(Option(f'2{s}', _m(f'4+ {S[s]}, 12+ Belt points, forcing', 12,
                                           min_len={s: 4}, forcing=True),
                               lambda h, s=s: h.len[s] >= 4 and h.bp >= 12
                               and h.longest(('C', 'D')) == s))
        opts.append(Option('1NT', _m('6+ Belt points, no fit', 6), lambda h: h.bp >= 6))
    elif level == 1:
        m = strain
        for s in ('S', 'H'):
            opts.append(Option(f'1{s}', _m(f'4+ {S[s]}, 6+ Belt points', 6, min_len={s: 4},
                                           forcing=True),
                               lambda h, s=s: h.bp >= 6 and h.len[s] >= 4
                               and _first_major(h) == s))
        if m == 'C':
            opts.append(Option('1D', _m(f'4+ {S["D"]}, 6+ Belt points', 6, min_len={'D': 4},
                                        forcing=True),
                               lambda h: h.bp >= 6 and h.len['D'] >= 4 and h.len['D'] >= h.len['C']))
        nt2 = _m('12+ Belt points, no major: game', 12)
        opts += [
            Option('2NT', nt2, lambda h: h.balanced and h.bp >= 12),
            Option(f'3{m}', _m(f'5+ {S[m]}, 11+ support points: game', 0, min_len={m: 5},
                               kind='raise'),
                   lambda h: h.len[m] >= 5 and h.support(m, 3) >= 11),
            Option(f'2{m}', _m(f'4+ {S[m]}, 6-11 Belt points', 6, 11, min_len={m: 4},
                               kind='raise'),
                   lambda h: h.len[m] >= 4 and 6 <= h.bp <= 11)]
        if m == 'D':
            opts.append(Option('2C', _m(f'5+ {S["C"]}, 12+ Belt points, forcing', 12,
                                        min_len={'C': 5}, forcing=True),
                               lambda h: h.len['C'] >= 5 and h.bp >= 12))
        opts.append(Option('1NT', _m('6-11 Belt points, no major', 6, 11),
                           lambda h: 6 <= h.bp <= 11))
        opts.append(Option('2NT', nt2, lambda h: h.bp >= 12))
    else:
        return None                     # a weak two or three: `_generic` judges it
    return _finish(ctx, opts, Option('Pass', _m('', 0, 11, kind='pass'), lambda h: True))


def _first_major(h: Hand) -> str:
    """Which major to respond in: the longer; 4-4 hearts, 5-5 spades."""
    if h.len['S'] > h.len['H'] or (h.len['S'] == h.len['H'] >= 5):
        return 'S'
    return 'H'


def _over_1nt(ctx: Ctx) -> list[Option]:
    opts = []
    for s in ('S', 'H'):
        opts.append(Option(f'2{s}', _m(f'5+ {S[s]}, to play', 0, min_len={s: 5}),
                           lambda h, s=s: h.len[s] >= 5 and h.longest(MAJORS) == s))
    opts += [
        Option('6NT', _m('17+ Belt points, balanced', 17, balanced=True),
               lambda h: h.bp >= 17 and h.balanced),
        Option('4NT', _m('Asks for slam: 15-16 Belt points', 15, 16),
               lambda h: 15 <= h.bp <= 16 and h.balanced)]
    for s in ('C', 'D'):
        opts.append(Option(f'3{s}', _m(f'6+ {S[s]}, 7+ Belt points: game', 7, min_len={s: 6}),
                           lambda h, s=s: h.len[s] >= 6 and h.bp >= 7))
    opts += [
        Option('2C', _m('Artificial: asks for a 4-card major', 6, kind='artificial',
                        forcing=True),
               lambda h: h.bp >= 6 and max(h.len['H'], h.len['S']) >= 4 and not h.balanced),
        Option('2D', _m(f'5+ {S["D"]}, to play', 0, min_len={'D': 5}),
               lambda h: h.len['D'] >= 5 and h.bp <= 9)]
    # 6-14 balanced passes and redoubles the forced double: 1NT XX is game.
    return _finish(ctx, opts, Option('Pass', _m('', 0, 16, kind='pass'), lambda h: True))


def _over_2c(ctx: Ctx) -> list[Option]:
    opts = []
    for s in ('S', 'H'):
        opts.append(Option(f'2{s}', _m(f'5+ {S[s]}, 8+ Belt points', 8, min_len={s: 5}),
                           lambda h, s=s: h.len[s] >= 5 and h.bp >= 8 and h.longest() == s))
    opts.append(Option('2NT', _m('8-12 Belt points, balanced', 8, 12, balanced=True),
                       lambda h: 8 <= h.bp <= 12 and h.balanced))
    for s in ('C', 'D'):
        opts.append(Option(f'3{s}', _m(f'5+ {S[s]}, 8+ Belt points', 8, min_len={s: 5}),
                           lambda h, s=s: h.len[s] >= 5 and h.bp >= 8))
    return _finish(ctx, opts, Option('2D', _m('Artificial: waiting', kind='artificial'),
                                     lambda h: True))


def _opener_rebid(ctx: Ctx, opening: str, answer: str) -> list[Option] | None:
    lv, os_ = parse_bid(opening)
    al, rs = parse_bid(answer)
    if opening == '1NT' and answer == '2C':
        return _finish(ctx, [
            Option('2H', _m(f'4+ {S["H"]}', 17, 21, min_len={'H': 4}), lambda h: h.len['H'] >= 4),
            Option('2S', _m(f'4+ {S["S"]}, not 4 {S["H"]}', 17, 21, min_len={'S': 4}),
                   lambda h: h.len['S'] >= 4)],
            Option('2D', _m('Artificial: no 4-card major', 17, 21, kind='artificial'),
                   lambda h: True))
    if opening == '1NT' and answer == '4NT':
        return _finish(ctx, [Option('6NT', _m('20-21 Belt points', 20, 21),
                                    lambda h: h.bp >= 20)], PASS())
    if lv != 1 or os_ == 'NT':
        return None
    opts: list[Option] = []
    if answer == '2NT' and os_ in MAJORS:
        return _finish(ctx, [Option(f'6{os_}', _m('Slam: expects 12 tricks'),
                                    lambda h: tricks(ctx, h, os_) >= 12)],
                       Option(f'3{os_}', _m('No slam interest'), lambda h: True))
    if al == 1 and rs != 'NT':
        opts += [
            Option(f'2{rs}', _m(f'4+ {S[rs]}, 15+ support points: game', 13, min_len={rs: 4},
                                kind='raise'),
                   lambda h: h.len[rs] >= 4 and h.support(rs, 4) >= 15),
            Option('Pass', _m(f'4+ {S[rs]}, a minimum: to play', 13, 18, min_len={rs: 4},
                              kind='pass'),
                   lambda h: h.len[rs] >= 4 and rs in MAJORS)]
        for s in ('S', 'H'):
            if bid_index(1, s) > bid_index(1, rs):
                opts.append(Option(f'1{s}', _m(f'4+ {S[s]}, 13-22 Belt points', 13, 22,
                                               min_len={s: 4}),
                                   lambda h, s=s: h.len[s] >= 4))
        opts += [Option('1NT', _m('13-16 Belt points, balanced', 13, 16, balanced=True),
                        lambda h: h.balanced and h.bp <= 16),
                 Option('2NT', _m('19-22 Belt points, balanced: game', 19, 22, balanced=True),
                        lambda h: h.balanced and h.bp >= 19)]
        opts += _rebid_suits(os_)
        return _finish(ctx, opts)
    if answer == '1NT':
        opts.append(Option('2NT', _m('19-22 Belt points, balanced: game', 19, 22, balanced=True),
                           lambda h: h.balanced and h.bp >= 19))
        opts += _rebid_suits(os_)
        return _finish(ctx, opts, PASS())
    if al == 2 and rs != 'NT' and rs != os_:
        need = 5 if rs in MAJORS else 4
        if rs in MAJORS:
            opts.append(Option('Pass', _m(f'3+ {S[rs]}: to play', min_len={rs: 3}, kind='pass'),
                               lambda h: h.len[rs] >= 3 and tricks(ctx, h, rs) < 12))
        else:
            opts.append(Option(f'3{rs}', _m(f'4+ {S[rs]}: game', min_len={rs: 4}, kind='raise'),
                               lambda h: h.len[rs] + need >= 8 and tricks(ctx, h, rs) < 12))
        nt2 = _m('Natural: game')
        opts.append(Option('2NT', nt2, lambda h: h.balanced))
        opts += _rebid_suits(os_)
        return _finish(ctx, opts, Option('2NT', nt2, lambda h: True))
    return None


def _rebid_suits(opened: str) -> list[Option]:
    """Opener's suit rebids: six of the first suit, a lower second suit, or a
    higher one (a reverse) with extra."""
    least = 5 if opened in MAJORS else 3
    own = _m(f'{least}+ {S[opened]}', 13, 22, min_len={opened: least})
    out = [Option(f'3{opened}', _m(f'7+ {S[opened]}', 13, 22, min_len={opened: 7}),
                  lambda h: h.len[opened] >= 7),
           Option(f'2{opened}', own, lambda h: h.len[opened] >= 6)]
    for s in reversed(SUITS_UP):
        if s == opened:
            continue
        if SUITS_UP.index(s) < SUITS_UP.index(opened):
            out.append(Option(f'2{s}', _m(f'4+ {S[s]}', 13, 22, min_len={s: 4}),
                              lambda h, s=s: h.len[s] >= 4))
        else:
            out.append(Option(f'2{s}', _m(f'4+ {S[s]}, 18+ Belt points, forcing', 18,
                                          min_len={s: 4}, forcing=True),
                              lambda h, s=s: h.len[s] >= 4 and h.bp >= 18))
    out.append(Option(f'2{opened}', own, lambda h: True))
    return out


def _defence(ctx: Ctx) -> list[Option] | None:
    """Our side has not bid; they have."""
    their = ctx.their_bids()
    if len(their) != 1 or ctx.calls_by(ctx.me) and any(
            c != 'Pass' for _, c in ctx.calls_by(ctx.me)):
        return None
    partner_calls = [c for _, c in ctx.calls_by(ctx.partner) if c != 'Pass']
    if partner_calls:
        k = [k for k, c in ctx.calls_by(ctx.partner) if c != 'Pass'][0]
        if partner_calls == ['X'] and ctx.meanings[k].kind == 'takeout':
            return _advance_double(ctx)
        return None
    level, x = parse_bid(their[0][2])
    if x == 'NT':
        return _over_their_1nt(ctx) if level == 1 else None
    if level > 3:
        return None
    opts: list[Option] = []
    if level <= 2:
        opts.append(Option(f'{level}NT' if level == 1 else '2NT',
                           _m(f'17-21 Belt points, balanced, {S[x]} stopped', 17, 21,
                              balanced=True),
                           lambda h: h.balanced and 17 <= h.bp <= 21 and h.stopper(x)))
    opts.append(Option('X', _m(f'Takeout of {S[x]}, 12+ Belt points', 12, kind='takeout'),
                       lambda h: h.bp >= 20 or (h.bp >= 12 and h.len[x] <= 2
                       and all(3 <= h.len[s] <= 4 for s in SUITS_UP if s != x))))
    for s in sorted(SUITS_UP, key=lambda s: SUITS_UP.index(s), reverse=True):
        if s == x:
            continue
        cheap = ctx.cheapest(s)
        lv = int(cheap[0])
        if lv == 1:
            opts.append(Option(cheap, _m(f'5+ {S[s]}, 9-18 Belt points', 9, 18, min_len={s: 5}),
                               lambda h, s=s: h.len[s] >= 5 and 9 <= h.bp <= 18
                               and h.longest([t for t in SUITS_UP if t != x]) == s))
            opts.append(Option(f'2{s}', _m(f'Weak: 6+ {S[s]}, 6-10 Belt points', 6, 10,
                                           min_len={s: 6}),
                               lambda h, s=s: h.len[s] >= 6 and 6 <= h.bp <= 10))
        elif lv <= level + 1 and lv <= 3:
            opts.append(Option(cheap, _m(f'5+ {S[s]}, 11-18 Belt points', 11, 18, min_len={s: 5}),
                               lambda h, s=s: 11 <= h.bp <= 18 and (
                                   h.len[s] >= 6 or (h.len[s] == 5 and h.bp >= 13 and len(
                                       [r for r in h.honours(s) if r in ('A', 'K', 'Q', 'J')]) >= 2))))
    return _finish(ctx, opts, PASS())


def _over_their_1nt(ctx: Ctx) -> list[Option]:
    opts = [Option('X', _m('16+ Belt points', 16, kind='takeout'), lambda h: h.bp >= 16)]
    for s in ('S', 'H'):
        opts.append(Option(f'2{s}', _m(f'5+ {S[s]}, 9+ Belt points', 9, min_len={s: 5}),
                           lambda h, s=s: h.len[s] >= 5 and h.bp >= 9 and h.longest(MAJORS) == s))
    for s in ('D', 'C'):
        opts.append(Option(f'2{s}', _m(f'6+ {S[s]}, 9+ Belt points', 9, min_len={s: 6}),
                           lambda h, s=s: h.len[s] >= 6 and h.bp >= 9))
    return _finish(ctx, opts, PASS())


def _advance_double(ctx: Ctx) -> list[Option] | None:
    """Partner made a takeout double of their only bid; RHO passed."""
    if not ctx.room():
        return None
    if ctx.calls[-1][1] != 'Pass':
        return None
    level, x = parse_bid(ctx.their_bids()[0][2])
    if x == 'NT':
        return None
    opts: list[Option] = []
    major: dict[str, Meaning] = {}
    for s in ('S', 'H'):
        if s == x:
            continue
        cheap = ctx.cheapest(s)
        lv = int(cheap[0])
        if lv < BELT_GAME[s]:
            opts.append(Option(f'{BELT_GAME[s]}{s}', _m(f'4+ {S[s]}, 10+ Belt points: game', 10,
                                                        min_len={s: 4}),
                               lambda h, s=s: h.len[s] >= 4 and h.bp >= 10
                               and h.longest(MAJORS) == s))
            major[s] = _m(f'4+ {S[s]}, 0-9 Belt points', 0, 9, min_len={s: 4})
        else:
            major[s] = _m(f'4+ {S[s]}', min_len={s: 4})
        opts.append(Option(cheap, major[s],
                           lambda h, s=s: h.len[s] >= 4 and h.longest(MAJORS) == s))
    opts += [Option('Pass', _m(f'5+ {S[x]}: defending', 8, min_len={x: 5}, kind='pass'),
                    lambda h: h.len[x] >= 5 and h.bp >= 8 and level == 1),
             Option(f'{level}NT' if level <= 2 else '3NT',
                    _m(f'6-10 Belt points, {S[x]} stopped', 6, 10),
                    lambda h: 6 <= h.bp <= 10 and h.stopper(x)),
             Option('2NT', _m(f'11-14 Belt points, {S[x]} stopped: game', 11, 14),
                    lambda h: 11 <= h.bp <= 14 and h.stopper(x) and level == 1)]
    others = [s for s in SUITS_UP if s != x]
    # The longest other suit, the lower of equal ones: a 3-card major is
    # never named here, since a 4-3-3-3 hand has 3-card minors too.
    pick = lambda h: max(others, key=lambda s: (h.len[s], -SUITS_UP.index(s)))  # noqa: E731
    for s in ('D', 'C'):
        if s != x:
            opts.append(Option(ctx.cheapest(s), _m(f'3+ {S[s]}', min_len={s: 3}),
                               lambda h, s=s: pick(h) == s))
    for s in MAJORS:
        if s != x:
            opts.append(Option(ctx.cheapest(s), major[s], lambda h, s=s: pick(h) == s))
    return _finish(ctx, opts)


def _contested_response(ctx: Ctx) -> list[Option] | None:
    """Partner opened, RHO came in, and this is my first call since."""
    if not ctx.room():
        return None
    if len(ctx.our_bids()) != 1 or ctx.our_bids()[0][1] != ctx.partner:
        return None
    if [c for k, c in ctx.calls_by(ctx.me) if k > ctx.bids[0][0]]:
        return None
    opening = ctx.our_bids()[0][2]
    lv, os_ = parse_bid(opening)
    if lv != 1 or os_ == 'NT':
        return None
    last_seat, last = ctx.calls[-1]
    their = ctx.their_bids()
    opts: list[Option] = []
    have = 5 if os_ in MAJORS else 3
    raise_at = ctx.cheapest(os_)
    rl = int(raise_at[0])
    if os_ in MAJORS:
        # The floor of 8 is in Belt points here, though the test counts support
        # points; in JP shortness and length add more, so the floor is left off.
        floor = 8 if rl == 2 and _UNIT is BELT_UNIT else 0
        opts.append(Option(raise_at, _m(f'3+ {S[os_]}, {"8" if rl == 2 else "10"}+ support '
                                        f'points', floor, min_len={os_: 3},
                                        kind='raise'),
                           lambda h: h.len[os_] >= 3 and h.support(os_, have) >= (8 if rl == 2 else 10)))
        if rl == 2:
            opts.append(Option(f'3{os_}', _m(f'4+ {S[os_]}, weak: compete', 0, 9,
                                             min_len={os_: 4}, kind='raise'),
                               lambda h: h.len[os_] >= 4 and h.bp <= 9))
    else:
        if rl <= 2:
            opts.append(Option(raise_at, _m(f'4+ {S[os_]}', 4, min_len={os_: 4}, kind='raise'),
                               lambda h: h.len[os_] >= 4 and 4 <= h.bp <= 11))
        opts.append(Option(f'3{os_}', _m(f'5+ {S[os_]}, 11+ support points: game',
                                         min_len={os_: 5}, kind='raise'),
                           lambda h: h.len[os_] >= 5 and h.support(os_, 3) >= 11))
    if last == 'X':
        opts.insert(0, Option('XX', _m('10+ Belt points', 10, kind='redouble'),
                              lambda h: h.bp >= 10))
    elif their:
        tl, tx = parse_bid(their[-1][2])
        if tx != 'NT':
            unbid = [s for s in MAJORS if s not in (tx, os_)]
            opts.append(Option('X', _m(f'Takeout of {S[tx]}, 6+ Belt points', 6, kind='takeout'),
                               lambda h: h.bp >= 6 and tl <= 2 and unbid
                               and all(h.len[s] >= 4 for s in unbid)))
            nt = ctx.cheapest('NT')
            if nt and int(nt[0]) <= 2:
                opts.append(Option(nt, _m(f'8+ Belt points, {S[tx]} stopped', 8),
                                   lambda h: h.bp >= 8 and h.stopper(tx) and h.len[tx] >= 2))
    for s in reversed(SUITS_UP):
        if s == os_ or (their and s == parse_bid(their[-1][2])[1]):
            continue
        cheap = ctx.cheapest(s)
        cl = int(cheap[0])
        if cl <= 2:
            need = 9 if cl == 1 else 12
            opts.append(Option(cheap, _m(f'5+ {S[s]}, {need}+ Belt points', need, min_len={s: 5},
                                         forcing=True),
                               lambda h, s=s, need=need: h.len[s] >= 5 and h.bp >= need))
    return _finish(ctx, opts, PASS())


def _advance(ctx: Ctx) -> list[Option] | None:
    """They opened and partner overcalled in a suit; my first call since."""
    if not ctx.room():
        return None
    ours = ctx.our_bids()
    if len(ours) != 1 or ours[0][1] != ctx.partner:
        return None
    if any(c != 'Pass' for _, c in ctx.calls_by(ctx.me)):
        return None                     # I doubled, and partner answered: `_generic`
    level, y = parse_bid(ours[0][2])
    if y == 'NT':
        return None
    opts: list[Option] = []
    raise_at = ctx.cheapest(y)
    rl = int(raise_at[0])
    if rl < BELT_GAME[y]:
        opts.append(Option(f'{BELT_GAME[y]}{y}',
                           _m(f'3+ {S[y]}, 11+ support points: game', min_len={y: 3}, kind='raise'),
                           lambda h: h.len[y] >= 3 and h.support(y, 5) >= 11))
    # Belt's law: 3 trumps opposite five make eight, the 2 level; four, the 3.
    opts.append(Option(raise_at, _m(f'3+ {S[y]}: raise', min_len={y: 3}, kind='raise'),
                       lambda h: h.len[y] >= 3 and (h.len[y] + 5 - 6 >= rl
                                                    or h.support(y, 5) >= 11 + 3 * (rl - 2))))
    their = parse_bid(ctx.their_bids()[-1][2])
    nt = ctx.cheapest('NT')
    if nt and int(nt[0]) <= 2 and their[1] != 'NT':
        opts.append(Option(nt, _m(f'9+ Belt points, {S[their[1]]} stopped', 9),
                           lambda h: h.bp >= 9 and h.stopper(their[1]) and h.len[y] <= 2))
    for s in reversed(SUITS_UP):
        if s in (y, their[1]):
            continue
        cheap = ctx.cheapest(s)
        if int(cheap[0]) <= 2:
            opts.append(Option(cheap, _m(f'6+ {S[s]}, 9+ Belt points', 9, min_len={s: 6}),
                               lambda h, s=s: h.len[s] >= 6 and h.bp >= 9))
    return _finish(ctx, opts, PASS())


def _forced_seat(ctx: Ctx) -> list[Option]:
    """I would pass out an undoubled bid, which I may not: buy it or belt it."""
    level, strain, _ = ctx.high
    opts: list[Option] = []
    # Our side's fit, by Belt's law.
    for s in reversed(SUITS_UP):
        shown = ctx.shown[ctx.partner].min_len.get(s, 0)
        cheap = ctx.cheapest(s)
        if shown and cheap:
            cl = int(cheap[0])
            opts.append(Option(cheap, _m(f'Fit in {S[s]}: buys it', min_len={s: max(0, 8 - shown)}),
                               lambda h, s=s, cl=cl, shown=shown:
                               h.len[s] + shown >= 8 and cl <= h.len[s] + shown - 6
                               and _law_ok(ctx, h, s, cl)))
    for s in reversed(SUITS_UP):
        if s == strain:
            continue
        cheap = ctx.cheapest(s)
        if not cheap:
            continue
        cl = int(cheap[0])
        if cl <= 3:
            n = 5 if cl <= level and cl <= 2 else 6
            need = 8 if cl <= 2 else 12
            opts.append(Option(cheap, _m(f'{n}+ {S[s]}, {need}+ Belt points: buys it', need,
                                         min_len={s: n}),
                               lambda h, s=s, n=n, need=need: h.len[s] >= n and h.bp >= need
                               and h.longest([t for t in SUITS_UP if t != strain]) == s))
    if level == 1 and strain != 'NT':
        opts.append(Option('1NT', _m(f'13-21 Belt points, balanced, {S[strain]} stopped',
                                     13, 21, balanced=True),
                           lambda h: h.balanced and 13 <= h.bp <= 21 and h.stopper(strain)))
    return _finish(ctx, opts, Option('X', _m(FORCED_ALERT, kind='forced'), lambda h: True))


def _law_ok(ctx: Ctx, h: Hand, suit: str, level: int) -> bool:
    """Bid on with a fit unless it looks two short when vulnerable."""
    short = level + 6 - tricks(ctx, h, suit)
    return short <= (2.5 if ctx.vulnerable() else 3.0)


def _after_double_of_ours(ctx: Ctx) -> list[Option] | None:
    """Our contract has been doubled: redouble, run, or sit."""
    level, strain, owner = ctx.high
    if ctx.calls[-1][1] == 'X' and ctx.meanings[-1].kind == 'takeout' \
            and len(ctx.our_bids()) == 1 and owner == ctx.partner:
        return None                             # their takeout double: the response tables
    need = level + 6
    opts = [Option('XX', _m('Redouble: expects to make it', kind='redouble'),
                   lambda h: _redouble(ctx, h, level, strain))]
    for s in reversed(SUITS_UP):
        if s == strain:
            continue
        cheap = ctx.cheapest(s)
        if cheap and int(cheap[0]) <= level + 1:
            opts.append(Option(cheap, _m(f'6+ {S[s]}: runs', min_len={s: 6}),
                               lambda h, s=s, cl=int(cheap[0]): h.len[s] >= 6 and h.longest() == s
                               and tricks(ctx, h, strain, careful=True) <= need - 2
                               and tricks(ctx, h, s, careful=True) >= cl + 5))
    return _finish(ctx, opts, PASS())


def _redouble(ctx: Ctx, h: Hand, level: int, strain: str) -> bool:
    if not _knows_partner(ctx):
        return False
    est = tricks(ctx, h, strain, careful=True)
    if level == 1 and strain in ('H', 'S', 'NT'):
        return est >= 7.5
    return est >= level + (7.5 if level >= 6 else 7)


def _knows_partner(ctx: Ctx) -> bool:
    """Partner has said something about their hand, even if only by passing
    a range: a seat that hasn't called yet can't be judged."""
    return bool(ctx.calls_by(ctx.partner))


# ── Generic: the captain's choice ────────────────────────────────────────────

def _their_suits(ctx: Ctx) -> set[str]:
    return {parse_bid(c)[1] for _, _, c in ctx.their_bids()} - {'NT'}


def _candidates(ctx: Ctx, h: Hand) -> list[str]:
    """The strains our side might play: a known fit, my own six-card suit
    (seven when partner has shown nothing), partner's long suit, notrump."""
    p = ctx.shown[ctx.partner]
    theirs = _their_suits(ctx)
    out = []
    fit, _ = _known_fit(ctx, h)
    if fit:
        out.append(fit)
    own = 6 if any(c != 'Pass' for _, c in ctx.calls_by(ctx.partner)) else 7
    for s in SUITS_UP:
        if s in out or s in theirs:
            continue
        if h.len[s] >= own or (p.min_len.get(s, 0) >= 6 and h.len[s] >= 1):
            out.append(s)
    out.append('NT')
    return out


def _estimate(ctx: Ctx, h: Hand, strain: str, careful: bool = False) -> float:
    est = tricks(ctx, h, strain, careful)
    if strain == 'NT':
        p = ctx.shown[ctx.partner]
        if any(n >= 6 and h.len[s] <= 1 for s, n in p.min_len.items()) or \
                (not h.balanced and not p.balanced and max(h.len.values()) >= 6):
            est -= 1.5                          # a misfit plays badly in notrump
    return est


def _target(ctx: Ctx, h: Hand) -> tuple[str, int]:
    """The strain and level our side should play, by my estimate: the strain
    that takes most tricks, at Belt game if it looks like making, slam at 12."""
    cands = _candidates(ctx, h)
    strain = max(cands, key=lambda s: (_estimate(ctx, h, s) - (BELT_GAME[s] - 2),
                                       s in MAJORS, -cands.index(s)))
    est = _estimate(ctx, h, strain)
    if _knows_partner(ctx) and _estimate(ctx, h, strain, careful=True) >= SLAM[strain == 'NT']:
        return strain, 6
    if est >= BELT_GAME[strain] + 6:
        return strain, BELT_GAME[strain]
    return strain, 0


def _generic(ctx: Ctx, h: Hand) -> str:
    strain, level = _target(ctx, h)
    high = ctx.high
    ours = high is not None and ctx.ours(high[2])
    if ours:
        if high[1] == strain and high[0] >= level:
            return 'Pass'
        if level and bid_index(level, strain) > bid_index(high[0], high[1]):
            return f'{level}{strain}'
        cheap = ctx.cheapest(strain)
        if level and cheap and int(cheap[0]) <= max(level, BELT_GAME[strain]) \
                and high[1] != strain and _known_fit(ctx, h)[0] == strain:
            return cheap
    elif high is not None:
        fit, n = _known_fit(ctx, h)
        own = 6 if any(c != 'Pass' for _, c in ctx.calls_by(ctx.partner)) else 7
        mine = h.longest()
        if fit is None and h.len[mine] >= own and mine not in _their_suits(ctx):
            fit, n = mine, h.len[mine] + 2          # partner's two, on average
        if fit:
            cheap = ctx.cheapest(fit)
            if cheap and (int(cheap[0]) <= n - 6 and _law_ok(ctx, h, fit, int(cheap[0]))
                          or level and fit == strain and int(cheap[0]) <= level):
                return cheap
        if level and strain == 'NT' and ctx.cheapest('NT') == f'{level}NT':
            return ctx.cheapest('NT')
        if ctx.doubled == 'None':
            ours_bid = {parse_bid(c)[1] for _, _, c in ctx.our_bids()}
            theirs = _their_suits(ctx)
            for s in sorted(SUITS_UP, key=lambda s: (-h.len[s], -SUITS_UP.index(s))):
                cheap = ctx.cheapest(s)
                if (h.len[s] >= 5 and s not in ours_bid and s not in theirs and h.bp >= 10
                        and cheap and int(cheap[0]) <= 2):
                    return cheap
    else:
        return 'Pass'
    if _partner_forced_me(ctx):
        return _keep_going(ctx, h)
    return 'Pass'


def _partner_forced_me(ctx: Ctx) -> bool:
    calls = ctx.calls_by(ctx.partner)
    if not calls:
        return False
    k, call = calls[-1]
    return (ctx.meanings[k].forcing and parse_bid(call) is not None
            and all(c == 'Pass' for _, c in ctx.calls[k + 1:]))


def _keep_going(ctx: Ctx, h: Hand) -> str:
    """Partner's call was forcing: the cheapest natural call."""
    fit, _ = _known_fit(ctx, h)
    for strain in ([fit] if fit else []) + ['NT', h.longest()]:
        cheap = ctx.cheapest(strain)
        if cheap and (strain != h.longest() or h.len[strain] >= 4):
            return cheap
    return ctx.cheapest('NT') or 'Pass'


def _generic_meaning(ctx: Ctx, call: str) -> Meaning:
    """What `_generic`'s calls show: they depend on the estimate, so they say
    only what the auction makes true."""
    bid = parse_bid(call)
    if call == 'Pass':
        return _m('', kind='pass')
    if call in ('X', 'XX'):
        return _unknown(ctx, call)
    level, strain = bid
    if level >= 6:
        return _m('Slam: expects 12 tricks')
    if strain != 'NT' and ctx.shown[ctx.partner].min_len.get(strain, 0):
        return _m(f'Fit in {S[strain]}: to play')
    if strain == 'NT':
        return _m('Natural, to play')
    return _m(f'Natural, {S[strain]}', min_len={strain: 4})


# ── The robot ────────────────────────────────────────────────────────────────

def bid_explained(player: str, hand: list[Card], auction: AuctionState) -> tuple[str, str]:
    """The call this system makes, and its alert."""
    meanings = read(auction)
    ctx = Ctx(auction, meanings)
    assert ctx.me == player, (player, ctx.me)
    h = Hand(hand, auction.ruleset)
    opts = _options(ctx)
    if opts is not None:
        for o in opts:
            if o.test(h):
                return o.call, o.meaning.text
        if STRICT:
            raise AssertionError(f"no call fits in the table for {auction.calls}")
        return ('X', FORCED_ALERT) if auction.must_belt() else ('Pass', '')
    call = _generic(ctx, h)
    if call not in auction.legal_calls():
        call = 'X' if auction.must_belt() else 'Pass'
    return call, _generic_meaning(ctx, call).text


def call_meanings(auction: AuctionState) -> dict[str, str]:
    """Every call this system has a meaning for here, with its alert: the bid
    pad's explanations, read from the same tables the robots bid from."""
    ctx = Ctx(auction, read(auction))
    opts = _options(ctx)
    if opts is not None:
        return {o.call: o.meaning.text for o in opts if o.call != 'Pass' and o.meaning.text}
    return {c: _generic_meaning(ctx, c).text for c in auction.legal_calls()
            if c not in ('Pass', 'X', 'XX') and _generic_meaning(ctx, c).text}
