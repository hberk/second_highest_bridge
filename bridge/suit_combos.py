"""Suit combinations: the best line for one suit, under either game's rules.

North and South hold some cards of one suit; East and West hold the rest, in
every possible layout, each weighted by its chance (vacant places: with m cards
out, a layout giving East k of them has chance C(26-m, 13-k) / C(26, 13)).
Declarer leads every round from either hand (entries elsewhere are assumed), in
no trump. Under second-highest rules a trick goes to the second-highest card
of the suit, or to the only card when just one is played; under Buy it or belt
it's (`rulesets.BELT`, ordinary bridge) the highest card takes it
(`bridge/trick.py` is the rules oracle; the test suite checks `_winner`
against it for both).

Declarer sees his own cards and every card played; the defenders see
everything and know declarer's line. So the question is: which line, a choice
for every position declarer can reach, makes the target on the most layouts?

A greedy search (best card at each node by expected value) misses lines: what
is best at a node depends on which layouts the defenders steer there. So the
search keeps, at each node, every layout set some line can win (a Pareto
front: no kept set is inside another), as a bitmask over layouts.

- Declarer to play: the union of the children's fronts.
- A defender to play: each layout picks the card that beats declarer, so a
  layout counts only if it is won after every card it could play. Picking one
  set per card, the node wins live & ~OR(mask_c & ~v_c), over every choice.

Fronts are capped at WIDTH sets (the likeliest kept); `Solution.exact` says
the line is proven best: the cap never cut a set, or the line makes every
layout that declarer could make seeing all the cards. Every set records how it was built, so the line
behind it can be played out (`Solution.line`) and graded card by card.
"""
from __future__ import annotations

from math import comb

from bridge import rulesets

RANK_TEXT = '23456789TJQKA'
SEATS = ('N', 'E', 'S', 'W')
ORDER = {'N': ('N', 'E', 'S', 'W'), 'S': ('S', 'W', 'N', 'E')}
ALL = (1 << 13) - 1
WIDTH = 256


def parse(text: str) -> int:
    """'AQ102', 'AQT2' or '-' (void) as a bitmask of ranks, 2 = bit 0."""
    text = text.upper().replace('10', 'T')
    out = 0
    for ch in text:
        if ch in '-–':
            continue
        out |= 1 << RANK_TEXT.index(ch)
    return out


def show(mask: int) -> str:
    """A rank mask high to low, '10' for the ten; '-' for none."""
    s = ''.join(RANK_TEXT[r] for r in ranks(mask, high_first=True)).replace('T', '10')
    return s or '-'


def ranks(mask: int, high_first: bool = False) -> list[int]:
    out = [r for r in range(13) if mask >> r & 1]
    return out[::-1] if high_first else out


def _winner(plays, highest: bool = False) -> str:
    """The seat that takes a trick of one suit: plays is (seat, rank or None).
    `highest`: the highest card wins (Belt), else the second highest."""
    suit = sorted(((r, s) for s, r in plays if r is not None), reverse=True)
    return suit[0 if highest else min(1, len(suit) - 1)][1]


def _popcount(x: int) -> int:
    return bin(x).count('1')


def layouts(north: int, south: int) -> list[tuple[int, int, float]]:
    """Every (East, West, chance) for the cards North and South lack."""
    out = ALL & ~north & ~south
    cards = ranks(out)
    m = len(cards)
    res = []
    for sub in range(1 << m):
        east = 0
        for j, r in enumerate(cards):
            if sub >> j & 1:
                east |= 1 << r
        k = _popcount(east)
        res.append((east, out & ~east, comb(26 - m, 13 - k) / comb(26, 13)))
    return res


class Search:
    """The front search over one deal of the suit and one target."""

    def __init__(self, north: int, south: int, target: int, splits=None, ruleset: str | None = None):
        self.north, self.south, self.target = north, south, target
        self.ruleset = rulesets.check(ruleset)
        self.highest = rulesets.highest_wins(self.ruleset)
        self.out = ALL & ~north & ~south
        self.splits = splits if splits is not None else layouts(north, south)
        self.memo: dict = {}
        self.weights: dict[int, float] = {}
        self.exact = True

    # -- weights and fronts -------------------------------------------------
    def weight(self, vec: int) -> float:
        w = self.weights.get(vec)
        if w is None:
            w, v, i = 0.0, vec, 0
            while v:
                if v & 1:
                    w += self.splits[i][2]
                v >>= 1
                i += 1
            self.weights[vec] = w
        return w

    def prune(self, front: dict) -> dict:
        """Keep the sets no other kept set contains; at most WIDTH of them."""
        if len(front) <= 1:
            return front
        order = sorted(front, key=lambda v: (-_popcount(v), -self.weight(v), v))
        kept: list[int] = []
        for v in order:
            if not any(v & ~k == 0 for k in kept):
                kept.append(v)
        if len(kept) > WIDTH:
            kept.sort(key=lambda v: (-self.weight(v), v))
            kept = kept[:WIDTH]
            self.exact = False
        return {v: front[v] for v in kept}

    def best(self, front: dict) -> int:
        return max(front, key=lambda v: (self.weight(v), -v))

    # -- the game -----------------------------------------------------------
    def reps(self, hand: int, unplayed: int) -> list[int]:
        """One card of each run of equals in a declarer hand: cards with no
        unplayed card between them that the hand lacks."""
        out, prev = [], None
        for r in ranks(hand):
            if prev is not None:
                between = unplayed & ((1 << r) - 1) & ~((1 << (prev + 1)) - 1)
                if between & ~hand == 0:
                    prev = r
                    continue
            out.append(r)
            prev = r
        return out

    def held(self, i: int, seat: str, pe: int, pw: int) -> int:
        e, w, _ = self.splits[i]
        return e & ~pe if seat == 'E' else w & ~pw

    def lead(self, n: int, s: int, pe: int, pw: int, won: int, live: int) -> dict:
        """Declarer to lead. Returns {layout set: (seat, rank, set)}."""
        need = self.target - won
        if need <= 0:
            return {live: None}
        if live == 0 or need > max(_popcount(n), _popcount(s)):
            return {0: None}
        key = ('L', n, s, pe, pw, won, live)
        hit = self.memo.get(key)
        if hit is not None:
            return hit
        front: dict = {}
        unplayed = n | s | (self.out & ~pe & ~pw)
        for seat, hand in (('N', n), ('S', s)):
            for r in self.reps(hand, unplayed):
                child = self.play(ORDER[seat], 1, ((seat, r),), *self._take(seat, r, n, s), pe, pw, won, live)
                for v in child:
                    front.setdefault(v, (seat, r, v))
                if live in child:   # every layout made: no other card can do better
                    return self._keep(key, {live: front[live]})
        front = self.prune(front)
        self.memo[key] = front
        return front

    @staticmethod
    def _take(seat: str, r: int | None, n: int, s: int) -> tuple[int, int]:
        if r is None:
            return n, s
        return (n & ~(1 << r), s) if seat == 'N' else (n, s & ~(1 << r))

    def play(self, order, pos: int, plays: tuple, n: int, s: int, pe: int, pw: int, won: int, live: int) -> dict:
        """The trick so far is `plays`; order[pos] is to play. Declarer nodes
        return {set: (rank, set)}, defender nodes {set: ((card, set), ...)};
        a finished trick returns the next lead's front itself."""
        if pos == 4:
            w = _winner(plays, self.highest)
            return self.lead(n, s, pe, pw, won + (w in 'NS'), live)
        if live == 0:
            return {0: None}
        key = ('P', pos, plays, n, s, pe, pw, won, live)
        hit = self.memo.get(key)
        if hit is not None:
            return hit
        seat = order[pos]
        front: dict = {}
        if seat in 'NS':
            hand = n if seat == 'N' else s
            if not hand:
                for v in self.play(order, pos + 1, plays + ((seat, None),), n, s, pe, pw, won, live):
                    front[v] = (None, v)
            else:
                unplayed = n | s | (self.out & ~pe & ~pw)
                for _, c in plays:
                    if c is not None:
                        unplayed |= 1 << c
                for r in self.reps(hand, unplayed):
                    child = self.play(order, pos + 1, plays + ((seat, r),), *self._take(seat, r, n, s), pe, pw, won, live)
                    for v in child:
                        front.setdefault(v, (r, v))
                    if live in child:
                        return self._keep(key, {live: front[live]})
                front = self.prune(front)
        else:
            front = self._defend(order, pos, plays, seat, n, s, pe, pw, won, live)
        self.memo[key] = front
        return front

    def _keep(self, key, front: dict) -> dict:
        self.memo[key] = front
        return front

    def lead_choices(self, n: int, s: int, pe: int, pw: int, won: int, live: int) -> list:
        """[(seat, rank, front after leading it)], one card per run of equals."""
        unplayed = n | s | (self.out & ~pe & ~pw)
        out = []
        for seat, hand in (('N', n), ('S', s)):
            for r in self.reps(hand, unplayed):
                out.append((seat, r, self.play(ORDER[seat], 1, ((seat, r),), *self._take(seat, r, n, s), pe, pw, won, live)))
        return out

    def follow_choices(self, order, pos: int, plays: tuple, n: int, s: int, pe: int, pw: int, won: int, live: int) -> list:
        """[(rank, front after playing it)] for declarer's hand order[pos]."""
        seat = order[pos]
        hand = n if seat == 'N' else s
        # the cards on this trick still count: they decide who wins it
        unplayed = n | s | (self.out & ~pe & ~pw)
        for _, c in plays:
            if c is not None:
                unplayed |= 1 << c
        return [(r, self.play(order, pos + 1, plays + ((seat, r),), *self._take(seat, r, n, s), pe, pw, won, live))
                for r in self.reps(hand, unplayed)]

    def options(self, seat: str, pe: int, pw: int, live: int) -> dict:
        """{card or None: the live layouts where seat can play it}."""
        opts: dict = {}
        v, i = live, 0
        while v:
            if v & 1:
                rem = self.held(i, seat, pe, pw)
                if rem == 0:
                    opts[None] = opts.get(None, 0) | (1 << i)
                else:
                    for r in ranks(rem):
                        opts[r] = opts.get(r, 0) | (1 << i)
            v >>= 1
            i += 1
        return opts

    def _defend(self, order, pos, plays, seat, n, s, pe, pw, won, live) -> dict:
        cur: dict = {live: ()}
        for card, mask in sorted(self.options(seat, pe, pw, live).items(), key=lambda kv: -1 if kv[0] is None else kv[0]):
            bit = 0 if card is None else 1 << card
            pe2, pw2 = (pe | bit, pw) if seat == 'E' else (pe, pw | bit)
            child = self.play(order, pos + 1, plays + ((seat, card),), n, s, pe2, pw2, won, mask)
            nxt: dict = {}
            for vec, prov in cur.items():
                for v in child:
                    nxt.setdefault(vec & ~(mask & ~v), prov + ((card, v),))
            cur = self.prune(nxt)
        return cur


def _trap_cost(best: float, opts: list[float]) -> float:
    """One choice: the chance each card gives up, as a share of the best, averaged over the cards."""
    if best <= 0:
        return 0.0
    lost = 0.0
    for o in opts:
        if o < best - 1e-12:
            lost += (best - o) / best
    return lost / len(opts)


class Solution:
    """The best line for a target: its chance, its first card, the layouts it
    makes, and a way to play it out against any layout."""

    def __init__(self, north: int, south: int, target: int, ruleset: str | None = None):
        self.north, self.south, self.target = north, south, target
        self.search = Search(north, south, target, ruleset=ruleset)
        self.ruleset = self.search.ruleset
        self.splits = self.search.splits
        self.live = (1 << len(self.splits)) - 1
        self.front = self.search.lead(north, south, 0, 0, 0, self.live)
        self.vector = self.search.best(self.front)
        self.value = self.search.weight(self.vector)
        prov = self.front[self.vector]
        self.first = None if prov is None else (prov[0], prov[1])
        self.exact = self.search.exact
        if not self.exact:
            # a line that makes every layout a perfect guess makes is best, cap or not
            dd = perfect(north, south, self.ruleset)
            self.exact = self.value >= sum(p for (_, _, p), d in zip(self.splits, dd) if d >= target) - 1e-12
        self.per_layout = [bool(self.vector >> i & 1) for i in range(len(self.splits))]

    def first_cards(self) -> list[tuple[str, int, float]]:
        """Every first card declarer could lead, with the best chance after it."""
        s = self.search
        out = []
        for seat, hand in (('N', self.north), ('S', self.south)):
            for r in ranks(hand, high_first=True):
                child = s.play(ORDER[seat], 1, ((seat, r),), *s._take(seat, r, self.north, self.south), 0, 0, 0, self.live)
                out.append((seat, r, s.weight(s.best(child))))
        return out

    def line(self, i: int) -> list[tuple[tuple, str]]:
        """Play the line against layout i, the defenders playing their best
        against it: [(plays, winner seat), ...]."""
        return self._walk(i)

    def difficulty(self) -> float:
        """How costly the line's traps are: at each card declarer chooses along
        it, each choice that lowers the chance counts by the share of the
        chance it gives up (a card that loses everything counts 1, one that
        loses a tenth of it 0.1), averaged over the choices; added up over the
        play and averaged over the layouts by their chance. 0: any card works."""
        total = 0.0
        for i, (_, _, p) in enumerate(self.splits):
            shares = []
            self._walk(i, lambda best, opts: shares.append(_trap_cost(best, opts)) if len(opts) > 1 else None)
            run = 0.0   # a plain loop, not sum(): 3.12's sum() rounds differently from the TS port
            for x in shares:
                run += x
            total += p * run
        return total

    def _walk(self, i: int, visit=None) -> list[tuple[tuple, str]]:
        """The line against layout i. `visit(best, options)` sees each card
        declarer chooses: the chance at the node and after each choice."""
        s = self.search
        n, sh, pe, pw, won = self.north, self.south, 0, 0, 0
        live, vec = self.live, self.vector
        out = []
        while n or sh:
            front = s.lead(n, sh, pe, pw, won, live)
            prov = front.get(vec)
            if prov is None:   # the target is made, or out of reach
                break
            if visit:
                visit(s.weight(s.best(front)), [s.weight(s.best(f)) for _, _, f in s.lead_choices(n, sh, pe, pw, won, live)])
            seat, r, vec = prov
            order = ORDER[seat]
            plays = ((seat, r),)
            n, sh = s._take(seat, r, n, sh)
            for pos in (1, 2, 3):
                who = order[pos]
                front = s.play(order, pos, plays, n, sh, pe, pw, won, live)
                prov = front[vec]
                if who in 'NS':
                    if visit and (n if who == 'N' else sh):
                        visit(s.weight(s.best(front)),
                              [s.weight(s.best(f)) for _, f in s.follow_choices(order, pos, plays, n, sh, pe, pw, won, live)])
                    r, vec = prov
                    n, sh = s._take(who, r, n, sh)
                else:
                    held = s.held(i, who, pe, pw)
                    mine = [cv for cv in prov if (cv[0] is None and held == 0)
                            or (cv[0] is not None and held >> cv[0] & 1)]
                    beat = [cv for cv in mine if not cv[1] >> i & 1]
                    r, vec = (beat or mine)[0]
                    live = s.options(who, pe, pw, live)[r]
                    bit = 0 if r is None else 1 << r
                    pe, pw = (pe | bit, pw) if who == 'E' else (pe, pw | bit)
                plays = plays + ((who, r),)
            w = _winner(plays, s.highest)
            won += w in 'NS'
            out.append((plays, w))
        return out


def solve(north: str | int, south: str | int, target: int, ruleset: str | None = None) -> Solution:
    n = parse(north) if isinstance(north, str) else north
    s = parse(south) if isinstance(south, str) else south
    return Solution(n, s, target, ruleset)


def perfect(north: str | int, south: str | int, ruleset: str | None = None) -> list[int]:
    """Tricks declarer takes on each layout seeing every card (best defence)."""
    n = parse(north) if isinstance(north, str) else north
    s = parse(south) if isinstance(south, str) else south
    splits = layouts(n, s)
    out = []
    for i in range(len(splits)):
        t = 0
        while Search(n, s, t + 1, splits, ruleset).lead(n, s, 0, 0, 0, 1 << i).keys() != {0}:
            t += 1
        out.append(t)
    return out
