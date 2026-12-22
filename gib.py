"""GIB 2/1 game force: the robots' default bidding system.

Source: BBO's GIB system notes, https://www.bridgebase.com/doc/gib_system_notes.php
(GIB version 40). "2/1 Game Force with 5 card majors, strong NT, strong (17+)
jump shift, weak 2 bids and a strong artificial 2C."

Adopted IN FULL and by default, at the user's request, because it is the system
players already know -- including the parts this project had measured as
costing points in the second-highest variant (game-forcing 2/1, notrump,
slam conventions, cuebids). The measurements are kept in docs/BIDDING.md; the meaning
of every call here is GIB's.

`gib_bid` returns (call, alert) for every situation the system describes, and
None only for contested auctions the notes leave to judgment, where `ai.py`'s
natural competitive logic takes over. Every alert says what the call SHOWS --
the same text whoever holds the hand -- and every number it quotes is enforced
by the branch that makes it (see tests/test_bidding_calibration.py).

Units: "HCP" is Milton Work high-card points. "points" is the guide count
(HCP plus one per card past the fourth in a suit, minus one for 4-3-3-3), the
same `ai._points` uses -- GIB's "total points".
"""
from __future__ import annotations

import copy

from card import Card, SUITS, parse_bid
from bridge.auction import AuctionState, PARTNERS

SYM = {'S': '♠', 'H': '♥', 'D': '♦', 'C': '♣'}
MAJORS = ('H', 'S')
MINORS = ('C', 'D')
_HCP = {'A': 4, 'K': 3, 'Q': 2, 'J': 1}

# ── The numbers in GIB's notes ────────────────────────────────────────────────
OPEN_MIN = 11                 # 12+, or 11 by the rule of 20
NT1 = (15, 17)                # 1NT: balanced 15-17, may hold a five-card major
NT2 = (20, 21)                # 2NT: balanced 20-21
NT_AFTER_2C = (22, 24)        # 2C-2D-2NT
STRONG_2C = 22                # 2C: strong, artificial, 22+ HCP
WEAK = (5, 10)                # weak twos and pre-empts
FOURTH_SEAT = (11, 15)        # a fourth-seat two-bid is sound (house, user's call)
#: The fourth-seat two-bid shows exactly six (the user, 2026-12-01: with seven,
#: open 1M). Fresh deal 117 seed 7M opened P P P 2♥ on ♥AKT9754. False: 6+.
FOURTH_SEAT_SIX = True
#: A weak two's suit, in judgement points (the user's call, 2026-10-28):
#: GIB's "two of the top three" means little when the second-highest card
#: wins. None at favourable or equal, 2 at unfavourable, one more in second
#: seat. +1.31 a board on 10,000 fresh deals (BIDDING.md, "Weak twos").
WEAK_TWO_SUIT_JP = {'fav': 0, 'equal': 0, 'unfav': 2}
WEAK_TWO_SECOND_SEAT = 1
#: The fewest HCP that respond to a one-level opening (the user's call,
#: 2026-10-23: 7, not GIB's 6; +0.52 a board on its own). See BIDDING.md.
RESPONSE_MIN = 7
RAISE = (7, 10)               # 1M-2M shows 7-10
LIMIT = (11, 12)              # 1M-3M limit raise, four-card support
JACOBY_MIN = 13
SPLINTER = (13, 16)
#: Opener's splinter after a single raise, 1M-2M-3♠/4x: a singleton or void,
#: game forcing (the user's call, roadmap 3.8). 18+ is where opener already
#: bids game over the raise; the splinter says where its shortness is.
SELF_SPLINTER_MIN = 18
#: Opener makes that splinter (measurement switch; responder answers it
#: either way, since a human opener can bid it).
SELF_SPLINTER = True
#: After opener's short-suit game try (1♥-2♥-2♠, 1♠-2♠-2NT), responder may
#: ask where the shortness is with the next step (2NT over 2♠, 3♣ over 2NT)
#: and robot opener names it: the suit at the three level, or three of the
#: major for the one suit with no call below it (♠ for hearts, ♣ for spades).
#: The robots answer it but never ask (the user's call, 2026-11-22): asking,
#: then staying out of game with honours opposite the shortness, measured
#: -0.02 to -0.05 a board on 3 x 40,000 deals; such games make about 43%.
#: Trump length after a game try (the user's question, 2026-11-22). On 850
#: short-suit tries, 4M made 34% with 3 trumps opposite 5, 58% with 4
#: opposite 5 and 64% with 3 opposite 6, against a break-even near 40%:
#: the ninth trump decides, not the honours. TRY_FOUR_ACCEPT: responder
#: accepts the short-suit try with four trumps; TRY_FOUR_ACCEPT_ALL also the
#: help-suit tries. TRY_FIVE_PASS: opener passes responder's 3M with five
#: trumps (an 8-card fit), and still bids on with six. Together, on 3 x 40,000
#: fresh deals: +0.03, -0.01, +0.06 a board (on, the user's call 2026-11-22).
TRY_FOUR_ACCEPT = True
TRY_FOUR_ACCEPT_ALL = True
TRY_FIVE_PASS = True
TWO_OVER_ONE = 12
JUMP_SHIFT_POINTS = 17        # Soloway: 17+ total points, 4+ controls
DRURY = (10, 12)
INVERTED_MIN = 10
OVERCALL_1 = (8, 17)
OVERCALL_2 = (10, 17)
WJO = (3, 9)                  # weak jump overcalls, aggressive
NT_OVERCALL = (15, 18)
TAKEOUT_MIN = 12
NEGATIVE = {1: 6, 2: 8, 3: 10}
#: Over a minor opening, a five-card unbid major is bid, not doubled: 1♠ on
#: 6+ HCP, 2♠ on 10+ (the user's call, 2026-10-28: 1♦ (1♥) X on ♠AKJT53
#: lost the spade fit). The negative double then shows exactly four.
NEG_BIDS_FIVE = True
#: Opener's double of their raise-or-overcall on 18+ HCP, any shape ("extra
#: values"), is not made: partner has no way to answer it as a takeout double
#: and leaves it in (deal 110: 1♠ (2♣) P (3♣) X with a void in clubs, 3♣
#: doubled made for 670). Opener passes. 120 boards on 16 deals +4.5 a board,
#: 10 deals better, 0 worse, t = 2.9 (the user's call, 2026-11-12).
EXTRAS_DOUBLE = False
#: Opener answers partner's negative double once. Having passed when they
#: competed, a minimum does not come back in at the three level: 1♦ (1♥) X
#: (2♦) P (2♥) P P bid 3♣ "4+ ♣", the answer to a double already passed.
#: Off: 10,000 fresh deals measured -0.09 a board, t = -3.7 (2026-10-28).
NEG_ANSWER_ONCE = False
TWO_SUITED_MIN = 8
#: Game by judgement points (the user's call, 2026-10-23). GAME is every
#: game but a major suit's: 3NT, a minor, and the "game values" line. 3NT
#: makes about 13% of the time here at almost any HCP, so it is 32, not
#: GIB's 25; a major game, which follows the fit, is GAME_MAJOR. Opposite
#: our 1NT/2NT it is NT_GAME: at 32, one point under SLAM, responder would
#: never invite or use Stayman, and 28 scores the same. See "Game by
#: points" in BIDDING.md.
GAME = 32
GAME_MAJOR = 26
NT_GAME = 28
#: Judge level on the variant's card values (True) or on HCP (False).
JUDGE_BY_VARIANT = True
#: A three-level cuebid raise needs 4 trumps or 12+ judgement points.
CUE_LIMIT_AT_3 = True
#: Responder's cuebid raise of partner's minor opening needs 4+ diamonds or
#: 5+ clubs: a 1♦ opener often has four and a 1♣ opener three, where a major
#: promises five (the user's rule, 2026-10-30: 1♦ (1♥) 2♥ on ♦832). Without
#: the length, responder bids as if there were no fit, and with nothing else
#: to bid raises.
CUE_MINOR_SUPPORT = True
#: Responder's pre-emptive jump raise over an overcall or a double (1m (1H) 3m)
#: needs 5+ trumps in a minor, where four do in a major: a 1♣ opener may hold
#: three (the user's rule, 2026-11-17: P 1♣ (1♥) 3♣ on ♣A642). With four,
#: responder makes the simple raise or passes.
PREEMPT_MINOR_FIVE = True
#: A responder who has already passed partner's 1x, and meets the opponents'
#: balancing action (1♠ P P X P 2♥, the user's board 2026-11-21), raises to the
#: cheapest level instead of jumping: the pre-emptive jump raise takes room from
#: an opponent who has not yet found a fit, and here they have both spoken and
#: the passed responder's strength is already known. 4+ trumps, or 3+ with 6+ HCP.
PASSED_RESPONDER_RAISE = True
#: Advancer's cuebid raise can pass three of partner's suit (1♦ (2♣) 2♦ 3♦),
#: forcing 3NT or four. So when their suit ranks above ours, 2NT is the
#: limit raise or better (artificial), leaving three as partner's sign-off,
#: and the cuebid only asks for a stopper for 3NT: CUE_ASK_HCP+ and none of
#: my own (the user's call, 2026-10-28, Challenge deal 276). Fresh deals,
#: head to head: +0.07 a board, t = +1.7.
CUE_2NT = True
CUE_ASK_HCP = 13
#: Double, then a new suit: 18+ HCP and 5+ cards, too strong to overcall (the
#: user's call, 2026-10-28, Bidding training: 1♥ P P X 2♥ P P 2♠ was read as a
#: plain overcall). A takeout doubler without them does not bid a new suit,
#: and advancer raises it, to game on DOUBLER_SUIT_JUDGE (an 18-count's mean
#: judgement points) plus its own. The suit is bid only through the two level
#: (DOUBLER_SUIT_LEVEL); higher, the old branches decide, mostly a pass. Fresh
#: deals, head to head (20,000): +0.04 a board, t = +2.4; through the three
#: level -0.01, t = -0.2.
DOUBLE_THEN_SUIT = True
DOUBLER_SUIT_HCP = 18
DOUBLER_SUIT_JUDGE = 14
DOUBLER_RAISE_HCP = 6
DOUBLER_SUIT_LEVEL = 2
#: The doubler's suit answering partner's responsive double, (1x) X (2x) X
#: (P) 2y, is forced, not the 18+ double-then-suit, so advancer does not
#: raise it on DOUBLER_SUIT_JUDGE (the user's deal, 2026-11-05: 1♦ P 1♥ X
#: 2♥ X P 2♠ P 4♠ on an 8-count, doubled and down two).
DOUBLER_SUIT_NOT_ANSWER = True
#: Past DOUBLER_SUIT_LEVEL, the doubler bids the suit at the three level with
#: DOUBLER_SUIT_LEN3+ cards, a strong one-suiter, and the alert says so (the
#: user's call, 2026-11-06: 2♦ X P 2♠ and North passed ♠K64 ♥AKJT742 ♦KQ ♣A).
#: 0 keeps three-level suits out. Fresh deals, head to head (3 x 10,000):
#: +0.01 a board (+0.01/+0.03/0.00), noise; 7+ 0.00, 5+ +0.03/+0.11/-0.15.
DOUBLER_SUIT_LEN3 = 6
#: Slam on points (6NT, quantitative 4NT, keycard) needs 37 judgement points,
#: not GIB's 33 (the user's call, 2026-10-31, from the championship study of
#: uncontested auctions: the robots' 2NT-6NT and 2C-2D-3NT-6NT on 33 went
#: down). Fresh deals, head to head, three sets of 4,000-6,000: +0.93, +1.07
#: and +0.91 a board, t = 7.0 / 9.0 / 8.6. See BIDDING.md.
SLAM = 37
GRAND = 37


# ── Hands ─────────────────────────────────────────────────────────────────────

class Hand:
    def __init__(self, cards: list[Card]):
        self.cards = cards
        self.groups = {s: [c for c in cards if c.suit == s] for s in SUITS}
        self.len = {s: len(self.groups[s]) for s in SUITS}
        self.hcp = sum(_HCP.get(c.rank, 0) for c in cards)
        self.shape = sorted(self.len.values(), reverse=True)
        self.points = (self.hcp + sum(max(0, n - 4) for n in self.len.values())
                       - (1 if self.shape == [4, 3, 3, 3] else 0))
        self.balanced = self.shape in ([4, 3, 3, 3], [4, 4, 3, 2], [5, 3, 3, 2])
        self.controls = sum(2 if c.rank == 'A' else 1 if c.rank == 'K' else 0
                            for c in cards)
        # Judgement points: honours valued the way THIS game values them
        # (fitted on 400 deals: K +0.44 tricks, Q +0.37, J +0.23, 10 and 9
        # +0.20, A +0.08), as K=Q=3, A=J=10=9=1: a deck still holds 40. The
        # jack counted 0 until 2026-10-23, from a 100-deal fit; at 1 it
        # scored +1.17 a board (BIDDING.md, "Game by points"). GIB's ranges stay in HCP -- what a bid SHOWS -- but whether to
        # stop, invite or bid game is judged on these. A 15-count of aces and
        # kings is a 1NT opening and still a poor dummy for game here.
        judge = sum(3 if c.rank in ('K', 'Q') else 1 if c.rank in ('A', 'J', '10', '9') else 0
                    for c in cards)
        self.judge = judge if JUDGE_BY_VARIANT else self.hcp

    def suit_judge(self, suit: str) -> int:
        """Judgement points (K=Q=3, A=J=10=9=1) in one suit."""
        return sum(3 if c.rank in ('K', 'Q') else 1 if c.rank in ('A', 'J', '10', '9') else 0
                   for c in self.groups[suit])

    def has(self, suit: str, rank: str) -> bool:
        return any(c.rank == rank for c in self.groups[suit])

    def top(self, suit: str, ranks: tuple) -> int:
        return sum(1 for c in self.groups[suit] if c.rank in ranks)

    def good_suit(self, suit: str) -> bool:
        """Two of the top three honours, or three of the top five."""
        return (self.top(suit, ('A', 'K', 'Q')) >= 2
                or self.top(suit, ('A', 'K', 'Q', 'J', '10')) >= 3)

    def stopper(self, suit: str) -> bool:
        n = self.len[suit]
        return (self.has(suit, 'A') or (self.has(suit, 'K') and n >= 2)
                or (self.has(suit, 'Q') and n >= 3) or (self.has(suit, 'J') and n >= 4))

    def short(self, exclude: str | None = None) -> list[str]:
        """Side suits held as a singleton or void, shortest first."""
        return sorted((s for s in SUITS if s != exclude and self.len[s] <= 1),
                      key=lambda s: (self.len[s], SUITS.index(s)))

    def keycards(self, trump: str | None) -> int:
        aces = sum(1 for s in SUITS if self.has(s, 'A'))
        return aces + (1 if trump in SUITS and self.has(trump, 'K') else 0)

    def aces(self) -> int:
        return sum(1 for s in SUITS if self.has(s, 'A'))

    def longest(self, among=SUITS) -> str:
        return max(among, key=lambda s: (self.len[s], SUITS.index(s)))


# ── Calls ─────────────────────────────────────────────────────────────────────

def level_of(call: str | None) -> int:
    parsed = parse_bid(call) if call else None
    return parsed[0] if parsed else 0


def strain_of(call: str | None) -> str | None:
    parsed = parse_bid(call) if call else None
    return parsed[1] if parsed else None


def rank_of(call: str) -> int:
    """Position on the bidding ladder, 1C = 0 ... 7NT = 34."""
    lvl, strain = parse_bid(call)
    return (lvl - 1) * 5 + ['C', 'D', 'H', 'S', 'NT'].index(strain)


class Ctx:
    """Everything a decision needs, read once."""

    def __init__(self, player: str, cards: list[Card], auction: AuctionState):
        self.me = player
        self.pd = PARTNERS[player]
        self.h = Hand(cards)
        self.auction = auction
        self.calls = list(auction.calls)
        self.legal = auction.legal_calls()
        self.ours = [(w, c) for w, c in self.calls
                     if w in (self.me, self.pd) and c != 'Pass']
        self.theirs = [(w, c) for w, c in self.calls
                       if w not in (self.me, self.pd) and c != 'Pass']
        self.seq = [c for _, c in self.ours]
        first = next(((w, c) for w, c in self.calls if c != 'Pass'), None)
        self.we_opened = first is not None and first[0] in (self.me, self.pd)
        self.opener = self.ours[0][0] if self.ours else None
        self._natural: bool | None = None
        # Our 1NT overcall of a one-level opening, and they have only passed
        # since: systems on, the 1NT opening's whole structure, every round.
        self.nt_overcall = False
        if not self.we_opened and self.seq and self.seq[0] == '1NT'                 and level_of(first[1]) == 1:
            at = next(i for i, (w, c) in enumerate(self.calls)
                      if w in (self.me, self.pd) and c == '1NT')
            self.nt_overcall = all(c == 'Pass' for w, c in self.calls[at + 1:]
                                   if w not in (self.me, self.pd))

    @property
    def natural(self) -> bool:
        """Are our calls read naturally where the uncontested system has a
        convention? Our first call is a natural 2♣ overcall, not a strong 2♣;
        or our 1M opening was overcalled and partner's 2NT was natural, not
        Jacoby (NATURAL_2NT). Each case touches its own calls only."""
        if self._natural is None:
            self._natural = bool(NATURAL_2C and OVERCALL_READ and self.seq and self.seq[0] == '2C'
                                 and _our_two_level_overcall(self)) or _contested_2nt(self)
        return self._natural

    @property
    def contest(self) -> tuple | None:
        """What the opponents' bids change in reading ours (INTERFERENCE_READ):
        `auction_contest` for this side, cached."""
        if not hasattr(self, '_contest'):
            self._contest = auction_contest(self.calls, self.me) if INTERFERENCE_READ else None
        return self._contest

    def ok(self, call: str | None) -> bool:
        return call is not None and call in self.legal

    def cheapest(self, strain: str, floor: int = 1) -> str | None:
        for lvl in range(floor, 8):
            call = f"{lvl}{strain}"
            if call in self.legal:
                return call
        return None

    def passed_hand(self, seat: str) -> bool:
        first = next((c for w, c in self.calls if w == seat), None)
        return first == 'Pass'

    def mine(self) -> list[str]:
        return [c for w, c in self.ours if w == self.me]

    def partners(self) -> list[str]:
        return [c for w, c in self.ours if w == self.pd]

    def i_am_opener(self) -> bool:
        return self.opener == self.me

    def current(self) -> str | None:
        """The highest bid on the table."""
        hb = self.auction.highest_bid
        return f"{hb[0]}{hb[1]}" if hb else None


# ── Alerts that recur ─────────────────────────────────────────────────────────

TO_PLAY = "To play."


def natural(suit: str) -> str:
    return f"Natural, {SYM[suit]}."


def placed(ctx: Ctx, decision: tuple) -> tuple:
    """`decision`, unless partner has already bid past it. Only a human partner
    does that, by not answering a convention (2NT-3♣-3NT): the contract is theirs."""
    return decision if ctx.ok(decision[0]) else ('Pass', "Partner placed the contract.")


# ── Entry point ───────────────────────────────────────────────────────────────

#: Calls a branch produced that were not legal, caught by the guard below.
#: Tests assert this stays at zero, robots alone and with a random human at the
#: table (test_gib.py); in play the guard keeps the table moving.
ILLEGAL = []


#: Lebensohl after their weak two is doubled for takeout, (2x) X (P) ?,
#: from https://www.bridgebum.com/lebensohl_over_weak_two.php (the user's
#: system, 2026-12-07). Advancer: 2NT is the relay, weak (0-7) or game
#: forcing with a stopper (slow shows); a three-level suit without it is
#: invitational (8-11); the cuebid is game forcing with four of the unbid
#: major, 3NT game forcing without, direct ones denying a stopper; a jump to
#: four of the unbid major is to play on five. A two-level suit over (2♥) is
#: weak, its jump to three invitational. The doubler answers 2NT with 3♣, or
#: jumps to four of a five-card major on LEBENSOHL_STRONG. Strength in
#: judgement points. Before this the fallback bid the cheapest suit on any
#: hand (the 2026-12-07 handoff survey). False is off.
LEBENSOHL_WEAK_TWO = True
LEBENSOHL_INVITE = 8
LEBENSOHL_GF: int | None = None
LEBENSOHL_STRONG = 18
LEBENSOHL_ACCEPT = 15
#: Measured variants: 'judge' (judgement points) or 'points' (HCP plus a
#: point a card past four, the count the old advance used); a jump to four of
#: a five-card unbid major from LEBENSOHL_GAME_JUMP (the old advance's game,
#: ai.ADVANCE_GAME_POINTS, in that count; None: only on game-forcing values);
#: and whether the doubler may accept an invitation in 3NT.
LEBENSOHL_COUNT = 'points'
LEBENSOHL_GAME_JUMP: int | None = 9
LEBENSOHL_NT_ACCEPT = False
#: ...a jump to three where two of the suit is available (over 2♦ or 2♥)
#: as the invitation, or two of it on 0-11; and LEBENSOHL_GF None treats a
#: game-forcing hand as invitational (no cuebid or notrump game).
LEBENSOHL_JUMP_INVITE = False


def _lebensohl_spot(ctx: Ctx) -> tuple | None:
    """(their suit, doubler, advancer, our calls since the double) when their
    weak two was doubled directly and they have only passed since."""
    k = next((i for i, (_, c) in enumerate(ctx.calls) if c != 'Pass'), None)
    if k is None or len(ctx.calls) < k + 3:
        return None
    opener, opening = ctx.calls[k]
    doubler, x = ctx.calls[k + 1]
    if (opener in (ctx.me, ctx.pd) or opening not in ('2D', '2H', '2S') or x != 'X'
            or doubler not in (ctx.me, ctx.pd)):
        return None
    after = ctx.calls[k + 2:]
    if any(c != 'Pass' for w, c in after if w not in (ctx.me, ctx.pd)):
        return None
    ours = [c for w, c in after if w in (ctx.me, ctx.pd)]
    if 'Pass' in ours:
        return None
    advancer = ctx.pd if doubler == ctx.me else ctx.me
    return strain_of(opening), doubler, advancer, ours


def _lebensohl_long(h: Hand, their: str) -> str:
    """The longest suit other than theirs, a major first among equals."""
    return max((s for s in SUITS if s != their),
               key=lambda s: (h.len[s], s in MAJORS, SUITS.index(s)))


def _lebensohl_weak_two(ctx: Ctx) -> tuple | None:
    if not LEBENSOHL_WEAK_TWO:
        return None
    spot = _lebensohl_spot(ctx)
    if spot is None:
        return None
    their, doubler, advancer, ours = spot
    h = ctx.h
    pts = h.points if LEBENSOHL_COUNT == 'points' else h.judge
    t = SYM[their]
    unbid = [s for s in MAJORS if s != their]
    four = [s for s in unbid if h.len[s] >= 4]
    stop = h.stopper(their)
    cue = f"3{their}"
    relay = (f"Lebensohl: weak, or forcing with a {t} stopper. Asks for 3♣."
             if LEBENSOHL_GF is not None else "Lebensohl: weak. Asks for 3♣.")
    if ctx.me == advancer and not ours:
        five = [s for s in unbid if h.len[s] >= 5]
        if (five and LEBENSOHL_GAME_JUMP is not None and h.points >= LEBENSOHL_GAME_JUMP
                and ctx.ok(f"4{five[0]}") and not ctx.ok(f"2{five[0]}")):
            m = max(five, key=lambda s: (h.len[s], SUITS.index(s)))
            return f"4{m}", f"5+ {SYM[m]}, {LEBENSOHL_GAME_JUMP}+ points. To play."
        if LEBENSOHL_GF is not None and pts >= LEBENSOHL_GF:
            if five and ctx.ok(f"4{five[0]}"):
                m = max(five, key=lambda s: (h.len[s], SUITS.index(s)))
                return f"4{m}", f"5+ {SYM[m]}, game values. To play."
            if stop and ctx.ok('2NT'):
                return '2NT', relay
            if four and ctx.ok(cue):
                return cue, f"Game forcing, a four-card unbid major, no {t} stopper. Artificial."
            if ctx.ok('3NT'):
                return '3NT', f"Game forcing, no four-card unbid major, no {t} stopper. To play."
            return None
        s = _lebensohl_long(h, their)
        two = f"2{s}"
        if not LEBENSOHL_JUMP_INVITE and ctx.ok(two):
            return two, "Longest suit other than theirs. Answering the double."
        if pts >= LEBENSOHL_INVITE:
            call = f"3{s}"
            if ctx.ok(call):
                return call, ("8-11 points, longest suit. Invitational." if LEBENSOHL_GF is not None
                              else "8+ points, longest suit.")
            return None
        if ctx.ok(two):
            return two, "0-7 points, longest suit."
        if ctx.ok('2NT'):
            return '2NT', relay
        return None
    if ctx.me == doubler and ours == ['2NT']:
        five = [s for s in unbid if h.len[s] >= 5]
        if h.judge >= LEBENSOHL_STRONG and five and ctx.ok(f"4{five[0]}"):
            return f"4{five[0]}", f"Strong, 5+ {SYM[five[0]]}. To play."
        if ctx.ok('3C'):
            return '3C', "Relay, forced. Artificial."
        return None
    if ctx.me == advancer and ours[:2] == ['2NT', '3C'] and len(ours) == 2:
        if LEBENSOHL_GF is not None and pts >= LEBENSOHL_GF:
            if four and ctx.ok(cue):
                return cue, f"Game forcing, a four-card unbid major, a {t} stopper. Artificial."
            if ctx.ok('3NT'):
                return '3NT', f"A {t} stopper, no four-card unbid major. To play."
            return None
        s = _lebensohl_long(h, their)
        if s == 'C':
            return 'Pass', "Weak, clubs. To play."
        if ctx.ok(f"3{s}"):
            return f"3{s}", "Weak. To play."
        return 'Pass', "Weak. To play."
    slow = ours == ['2NT', '3C', cue]
    if ctx.me == doubler and (ours == [cue] or slow):
        fits = [s for s in unbid if h.len[s] >= 4]
        if fits:
            m = max(fits, key=lambda s: (h.len[s], SUITS.index(s)))
            if ctx.ok(f"4{m}"):
                return f"4{m}", f"4+ {SYM[m]}. To play."
        if (stop or slow) and ctx.ok('3NT'):
            return '3NT', TO_PLAY
        m = max(unbid, key=lambda s: (h.len[s], SUITS.index(s)))
        if ctx.ok(f"4{m}"):
            return f"4{m}", "To play."
        return None
    if ctx.me == doubler and ours and ours[-1] in ('3NT',) + tuple(f"4{s}" for s in MAJORS):
        return 'Pass', "Game reached."
    if ctx.me == doubler and len(ours) == 1 and level_of(ours[0]) == 3 and strain_of(ours[0]) in SUITS \
            and strain_of(ours[0]) != their:
        s = strain_of(ours[0])
        if h.judge >= LEBENSOHL_ACCEPT:
            if s in MAJORS and h.len[s] >= 3 and ctx.ok(f"4{s}"):
                return f"4{s}", "Accepting. To play."
            if LEBENSOHL_NT_ACCEPT and stop and ctx.ok('3NT'):
                return '3NT', "Accepting. To play."
        return 'Pass', "Declining the invitation."
    if ctx.me == doubler and len(ours) == 3 and ours[:2] == ['2NT', '3C'] and ours[2] != cue \
            and ours[2] != '3NT':
        return 'Pass', "Partner is weak."
    if ctx.me == advancer and len(ours) >= 2 and ours[-1] in ('3NT',) + tuple(f"4{s}" for s in MAJORS):
        return 'Pass', "Game reached."
    return None


def gib_bid(player: str, cards: list[Card], auction: AuctionState) -> tuple | None:
    ctx = Ctx(player, cards, auction)
    if not ctx.legal:
        return None
    runout = _nt_runout(ctx)
    if runout:
        return runout[0], _name_the_suit(*runout)
    leb = _lebensohl_weak_two(ctx)
    if leb:
        return leb[0], _name_the_suit(*leb)
    if TWO_SUITER_ALONE or ARTIFICIAL_READ:
        alone = (TWO_SUITER_ALONE and _two_suiter_alone(ctx)) or _after_two_suiter_alone(ctx)
        if alone:
            return alone[0], _name_the_suit(*alone)
    decision = _minor_invite_answer(ctx) or _minor_short_answer(ctx) or _decide(ctx)
    if decision and decision == _nt_x_systems(ctx):
        # Systems on over our double of their 1NT: the transfer's suit is
        # not shown until it is completed, so total tricks can't read it.
        return decision[0], _name_the_suit(*decision)
    placed = _after_jam(ctx)
    if placed and JAM_NEVER_AGAIN and (not decision or decision[0] != 'X'):
        return placed
    if placed and not JAM_NEVER_AGAIN:
        decision = placed
    if not decision or decision[0] not in ('X', 'XX'):     # a penalty double outranks the jam
        decision = _jam_game(ctx) or decision
    if not decision or decision[0] == 'Pass':
        decision = _weak_two_game(ctx) or decision
    decision = _total_tricks(ctx, decision) or decision
    decision = _major_over_notrump(ctx, decision) or decision
    decision = _fit_over_notrump(ctx, decision) or decision
    decision = _minor_not_notrump(ctx, decision) or decision
    decision = _minor_game_bar(ctx, decision) or decision
    if decision is None:
        return None
    if GF_2C_CONTESTED and decision[0] == 'Pass':
        decision = _strong_2c_contested(ctx) or decision
    if GF_NO_PASS and decision[0] == 'Pass' and _forced_to_game(ctx):
        forced = continuation(ctx)
        if forced[0] != 'Pass' and forced[0] in ctx.legal:
            decision = forced
    if decision[0] not in ctx.legal:
        ILLEGAL.append((tuple(ctx.calls), decision))
        decision = continuation(ctx)
        if decision[0] not in ctx.legal:
            decision = ('Pass', "Nothing to add.")
    return decision[0], _name_the_suit(*decision)


def _name_the_suit(call: str, alert: str) -> str:
    """A natural suit bid's alert names its suit ("To play, ♥."). The
    text depends only on the call, so it cannot read the hand out."""
    s = strain_of(call)
    if s in SUITS and SYM[s] not in alert and 'artificial' not in alert.lower():
        return alert.rstrip('.') + f", {SYM[s]}."
    return alert


#: Our Michaels cuebid (1♠ 2♠: hearts and a minor) is a call only this
#: module reads, like notrump: `shown_suit` takes 2♠ as spades, so `_owns`
#: said no and the auction fell to `ai_bid`, which read partner's choice of
#: suit (1♠ 2♠ X 3♥ P) as partner's own suit and raised it: 4♥ on
#: ♠9 ♥Q8742 ♦AJ ♣AKJT2 opposite ♥A3, -1,700 doubled (the user's deal,
#: 2026-11-03). `continuation` reads the two-suiter (TWO_SUITER_READ).
#: Measured +0.01 a board, so off: ai.TWO_SUITER_CHOICE fixes the fallback instead.
MICHAELS_OWNS = False


def _owns(ctx: Ctx) -> bool:
    """Has our side made a call only this module can read: notrump, or a
    suit bid that does not show its suit?"""
    if MICHAELS_OWNS and _our_two_suiter(ctx):
        return True
    return any(strain_of(c) == 'NT' or (strain_of(c) in SUITS and
                                        shown_suit(ctx.seq, i) != strain_of(c))
               for i, c in enumerate(ctx.seq))


def _decide(ctx: Ctx) -> tuple | None:
    for step in (answer_ask, after_my_ask):
        decision = step(ctx)
        if decision:
            return decision
    if not ctx.theirs:
        if not ctx.seq:
            return opening(ctx)
        return uncontested(ctx)
    decision = _contested_raise_game(ctx) or _back_to_first_suit(ctx) or contested(ctx)
    if decision is None and _owns(ctx):
        decision = continuation(ctx)
    return decision


# ── Openings ──────────────────────────────────────────────────────────────────

def _opens(h: Hand) -> bool:
    two = sum(sorted(h.len.values(), reverse=True)[:2])
    return h.hcp >= 12 or (h.hcp >= OPEN_MIN and h.hcp + two >= 20)


def opening_suit(h: Hand) -> str:
    longest = max(h.len.values())
    if longest >= 5:
        # The longest suit; with 5-5 the higher (GIB opens 1S with spades-clubs).
        return max((s for s in SUITS if h.len[s] == longest), key=SUITS.index)
    c, d = h.len['C'], h.len['D']
    if d > c:
        return 'D'
    if c > d:
        return 'C'
    return 'D' if c >= 4 else 'C'


def one_level_alert(suit: str) -> str:
    if suit in MAJORS:
        return f"5+ {SYM[suit]}, 11-21 HCP."
    if suit == 'D':
        return f"3+ {SYM['D']}, usually 4. 11-21 HCP."
    return f"3+ {SYM['C']}, 11-21 HCP."


def opening(ctx: Ctx) -> tuple:
    h = ctx.h
    fourth = len(ctx.calls) == 3
    if h.hcp >= STRONG_2C and ctx.ok('2C'):
        return '2C', "22+ HCP. Strong, forcing. Artificial."
    if h.balanced and NT2[0] <= h.hcp <= NT2[1]:
        return '2NT', "20-21 HCP, balanced."
    if h.balanced and NT1[0] <= h.hcp <= NT1[1]:
        return '1NT', "15-17 HCP, balanced."
    game = _long_game(ctx, SUITS) if LONG_GAME and LONG_GAME_OPEN else None
    if game:
        return game
    best = h.longest()
    six = h.len[best] == 6 if FOURTH_SEAT_SIX else h.len[best] >= 6
    if (fourth and best != 'C' and six
            and FOURTH_SEAT[0] <= h.points <= FOURTH_SEAT[1] and ctx.ok(f"2{best}")):
        return f"2{best}", (f"{'6' if FOURTH_SEAT_SIX else '6+'} {SYM[best]}, "
                            f"{FOURTH_SEAT[0]}-{FOURTH_SEAT[1]} points. Fourth seat.")
    if _opens(h):
        suit = opening_suit(h)
        return f"1{suit}", one_level_alert(suit)
    lo = _weak_floor(ctx)
    if not fourth and lo <= h.hcp <= WEAK[1]:
        n = h.len[best]
        span = f"{lo}-{WEAK[1]} HCP"
        if (best in MAJORS or PREEMPT_FOUR_MINOR) and n >= 8 and ctx.ok(f"4{best}"):
            return f"4{best}", f"8+ {SYM[best]}, {span}. Pre-emptive."
        if n >= 7 and ctx.ok(f"3{best}"):
            return f"3{best}", f"7+ {SYM[best]}, {span}. Pre-emptive."
        if n == 6 and best != 'C' and _weak_two_suit(ctx, best) and ctx.ok(f"2{best}"):
            return f"2{best}", f"6 {SYM[best]}, {span}. Weak two."
    return 'Pass', "Not an opening hand."


#: The pre-empt floor at favourable vulnerability (we not vulnerable, they
#: are): USBC vugraph experts pre-empt there with 0-5 HCP where the robots
#: passed, and the robots lost 45.5 IMPs over 15 of 768 deals (t -2.6,
#: 2026-12-13, research/usbc_robots.py). Fresh deals, 3 x 2,000 (8,000
#: boards a seed): 3 HCP +0.23 / +0.21 / +0.07 a board (t +1.8 / +1.5 / +0.9),
#: 2 HCP +0.23 / +0.15 / +0.11; 3 kept, the user's pick. None: WEAK[0] at
#: every vulnerability.
PREEMPT_FAV_MIN: int | None = 3


def _vul_class(ctx: Ctx) -> str:
    v = ctx.auction.vulnerability
    ns = ctx.me in ('North', 'South')
    we = v == 'Both' or v == ('N/S' if ns else 'E/W')
    they = v == 'Both' or v == ('E/W' if ns else 'N/S')
    return 'unfav' if we and not they else 'fav' if they and not we else 'equal'


def _weak_floor(ctx: Ctx) -> int:
    if PREEMPT_FAV_MIN is not None and _vul_class(ctx) == 'fav':
        return PREEMPT_FAV_MIN
    return WEAK[0]


#: An eight-card minor opens at the four level, as an eight-card major does
#: (the user's rule, 2026-12-08: "Open 3♦ with 7? 4♦ with 8." East dealt
#: ♠QJ5 ♥9 ♦KQJ98543 ♣J and opened 3♦). Same 5-10 HCP as every pre-empt;
#: nine cards already bid game (LONG_GAME). False: a minor opens at three.
PREEMPT_FOUR_MINOR = True


def _weak_two_suit(ctx: Ctx, suit: str) -> bool:
    """Enough judgement points in the suit for a weak two, by vulnerability
    and seat."""
    v = ctx.auction.vulnerability
    ns = ctx.me in ('North', 'South')
    we = v == 'Both' or v == ('N/S' if ns else 'E/W')
    they = v == 'Both' or v == ('E/W' if ns else 'N/S')
    bar = WEAK_TWO_SUIT_JP['unfav' if we and not they else 'fav' if they and not we else 'equal']
    if len(ctx.calls) == 1:
        bar += WEAK_TWO_SECOND_SEAT
    jp = sum(3 if c.rank in ('K', 'Q') else 1 if c.rank in ('A', 'J', '10', '9') else 0
             for c in ctx.h.groups[suit])
    return jp >= bar


# ── Uncontested auctions ──────────────────────────────────────────────────────

def uncontested(ctx: Ctx) -> tuple:
    seq = ctx.seq
    first = seq[0]
    if first in ('1NT', '2NT'):
        return notrump(ctx, 0)
    if first == '2C':
        return strong_two(ctx)
    if level_of(first) == 1:
        return one_suit(ctx)
    return preempt(ctx)


# ── 1-of-a-suit openings ──────────────────────────────────────────────────────

def one_suit(ctx: Ctx) -> tuple:
    seq = ctx.seq
    n = len(seq)
    x = strain_of(seq[0])
    if n == 1:
        return respond_major(ctx, x) if x in MAJORS else respond_minor(ctx, x)
    if n == 2:
        return opener_rebid(ctx, x, seq[1])
    if n == 3:
        decision = responder_rebid(ctx, x)
        if decision:
            return decision
    if n == 4:
        decision = opener_third(ctx, x)
        if decision:
            return decision
    if (n == 5 and seq[2] == '2NT' and seq[3] == '3C' and level_of(seq[1]) == 1
            and strain_of(seq[1]) in MAJORS):
        ans = seq[4]
        s = strain_of(ans)
        if ans != '3NT' and s in MAJORS and ctx.h.len[s] + (3 if s == strain_of(seq[1]) else 4) >= 8:
            return f"4{s}", TO_PLAY
        if ans == '3NT':
            return 'Pass', "Partner placed the contract."
        return '3NT', TO_PLAY
    if n == 5:
        decision = _after_preference_try(ctx, x)
        if decision:
            return decision
    if n in (5, 6):
        decision = _after_nmf(ctx, x)
        if decision:
            return decision
    return continuation(ctx)


def _jump_shift(ctx: Ctx, x: str) -> tuple | None:
    """Soloway: a strong jump shift, 17+ points with 4+ controls and a good
    five-card suit, jumping from the one level to the two."""
    h = ctx.h
    if ctx.passed_hand(ctx.me) or h.points < JUMP_SHIFT_POINTS or h.controls < 4:
        return None
    for y in sorted(SUITS, key=lambda s: (h.len[s], SUITS.index(s)), reverse=True):
        if (SUITS.index(y) > SUITS.index(x) and h.len[y] >= 5 and h.good_suit(y)
                and ctx.ok(f"2{y}")):
            return f"2{y}", f"5+ {SYM[y]}, {JUMP_SHIFT_POINTS}+ points. Strong jump shift."
    return None


#: Count the trump length in a raise of 1M (the user's call, 2026-10-28:
#: ♠K5 ♥K9864 ♦K84 ♣832 raised 1♥ to 2♥): it is chosen on HCP plus one
#: point for each trump past three, so four and five trumps reach the limit
#: raise and game a point and two sooner. +0.13 a board, t = +2.9; bidding
#: 4M on any five trumps instead measured 0.00.
RAISE_TRUMP_POINTS = True


def _raise_on_trump_points(ctx: Ctx, x: str) -> tuple | None:
    """1M-2M / 3M / 4M on four or more trumps, judged on HCP + trumps past three."""
    value = ctx.h.hcp + ctx.h.len[x] - 3
    passed = ctx.passed_hand(ctx.me)
    if value > LIMIT[1] and ctx.ok(f"4{x}"):
        return f"4{x}", f"4+ {SYM[x]}, game values."
    if value >= LIMIT[0] and not passed:
        return f"3{x}", f"4+ {SYM[x]}. Limit raise."
    if value >= RAISE[0] and not (passed and value >= DRURY[0]):
        return f"2{x}", f"3+ {SYM[x]}. Single raise."
    return None


def respond_major(ctx: Ctx, x: str) -> tuple:
    h = ctx.h
    hcp, sup = h.hcp, h.len[x]
    passed = ctx.passed_hand(ctx.me)
    shortness = h.short(x)
    if sup >= 5 and hcp < 10 and shortness and ctx.ok(f"4{x}"):
        return f"4{x}", f"5+ {SYM[x]}, under 10 HCP. Pre-emptive raise."
    if RAISE_TRUMP_POINTS and sup >= 4 and hcp < JACOBY_MIN:
        raise_ = _raise_on_trump_points(ctx, x)
        if raise_:
            return raise_
    if hcp < RESPONSE_MIN:
        return 'Pass', f"Fewer than {RESPONSE_MIN} HCP."
    if sup >= 4 and not passed and hcp >= JACOBY_MIN:
        if shortness and hcp <= SPLINTER[1]:
            s = shortness[0]
            call = _splinter_call(x, s)
            if ctx.ok(call):
                return call, (f"Splinter: 4+ {SYM[x]}, short {SYM[s]}, "
                              f"{SPLINTER[0]}-{SPLINTER[1]} HCP.")
        return '2NT', f"Jacoby: 4+ {SYM[x]}, {JACOBY_MIN}+ HCP, game forcing."
    if passed and sup >= 3 and DRURY[0] <= hcp <= DRURY[1]:
        return '2C', f"Drury: 3+ {SYM[x]}, {DRURY[0]}-{DRURY[1]} HCP. Artificial."
    if sup >= 4 and LIMIT[0] <= hcp <= LIMIT[1] and not passed:
        if RAISE_TRUMP_POINTS:
            return f"3{x}", f"4+ {SYM[x]}. Limit raise."
        return f"3{x}", f"4+ {SYM[x]}, {LIMIT[0]}-{LIMIT[1]} HCP. Limit raise."
    if sup >= 3 and RAISE[0] <= hcp <= RAISE[1]:
        if RAISE_TRUMP_POINTS:
            return f"2{x}", f"3+ {SYM[x]}. Single raise."
        return f"2{x}", f"3+ {SYM[x]}, {RAISE[0]}-{RAISE[1]} HCP."
    js = _jump_shift(ctx, x)
    if js:
        return js
    if x == 'H' and h.len['S'] >= 4:
        return '1S', f"4+ {SYM['S']}, {RESPONSE_MIN}+ HCP."
    if not passed and hcp >= TWO_OVER_ONE:
        if x == 'S' and h.len['H'] >= 5:
            return '2H', f"5+ {SYM['H']}, 12+ HCP. Game forcing."
        if h.len['D'] >= 4 and h.len['D'] > h.len['C']:
            return '2D', f"4+ {SYM['D']}, 12+ HCP. Game forcing."
        if h.len['C'] >= 3:
            return '2C', f"3+ {SYM['C']}, 12+ HCP. Game forcing."
        return '2D', f"4+ {SYM['D']}, 12+ HCP. Game forcing."
    if passed:
        return '1NT', f"{RESPONSE_MIN}-11 HCP, no fit."
    return '1NT', f"{RESPONSE_MIN}-11 HCP. Forcing."


#: A light response opposite a minor opening (the user's call, 2026-10-28,
#: training deal 1♦ all pass: ♠5432 ♥T9874 ♦9 ♣KQ6). With a singleton or void
#: in partner's minor, SHORT_RESPONSE_MIN HCP is enough for a one-level suit,
#: rather than leave partner in a 4-1 or worse fit.
#: Fresh deals, head to head: +0.19 a board, t = +3.4.
SHORT_RESPONSE_MIN = 5


def _one_level_response_alert(m: str, x: str) -> str:
    return f"4+ {SYM[m]}, {RESPONSE_MIN}+ HCP, or {SHORT_RESPONSE_MIN}+ short in {SYM[x]}."


#: Responder to 1♣/1♦ with five or more in both majors, equal length, bids
#: 1♠ first and shows hearts next time (the user's call, 2026-11-22: 1♦ 1♥ 3♦
#: 3NT down one on ♠QT732 ♥KT832 ♦J ♣A6 opposite ♠A ♥A74 ♦AKQ974 ♣T97, where
#: 1♠ then 3♥ reaches 4♥). Over opener's rebid, responder bids 3♥ (game
#: forcing: opener picks 4♥ or 4♠ on three cards, else 3NT) with major-game
#: values, and over 1NT or opener's minor 2♥ with less (to play: opener
#: passes or gives preference to 2♠). Uncontested only. Filtered fresh deals
#: (a 5-5 major hand in each, 2.5% of deals), 3 x 1,000: +1.33, +1.05, +1.51
#: points a board, t = +2.5, +1.9, +3.0; at 3NT values for the 3♥ (32) and
#: with opener raising 2♥ on four hearts both measured no better. On by the
#: user's pick, 2026-11-22. Off: 1♥ with 5-5.
SPADES_FIRST_55 = True
#: The 3♥ game force needs responder's judgement points plus opener's minimum
#: to reach this; the major-suit game bar, as a six-card suit uses it.
SPADES_FIRST_55_GF = GAME_MAJOR


def _five_five_shown(seq: list[str]) -> bool:
    """1m 1♠ (rebid) 2♥/3♥, uncontested: responder showed 5-5 in the majors
    by SPADES_FIRST_55. The rebid is 1NT, 2NT, opener's minor or a lower
    suit, never hearts or a spade raise."""
    if not SPADES_FIRST_55 or len(seq) < 4:
        return False
    x, r, o, last = strain_of(seq[0]), seq[1], seq[2], seq[3]
    if x not in MINORS or level_of(seq[0]) != 1 or r != '1S' or last not in ('2H', '3H'):
        return False
    if last == '2H':
        return o in ('1NT', f"2{x}")
    return o in ('1NT', '2NT', f"2{x}", f"3{x}") or (
        strain_of(o) in MINORS and level_of(o) == 2 and SUITS.index(strain_of(o)) < SUITS.index(x))


def _five_five_rebid(ctx: Ctx, x: str, o: str, lo: int) -> tuple | None:
    """Responder's second call after 1m 1♠ (rebid) with 5-5 majors."""
    h = ctx.h
    if not (SPADES_FIRST_55 and h.len['S'] >= 5 and h.len['H'] == h.len['S']):
        return None
    hcp = h.judge
    if o == f"3{x}" or (hcp + lo >= SPADES_FIRST_55_GF
                        and _five_five_shown(ctx.seq[:3] + ['3H'])):
        if ctx.ok('3H'):
            return '3H', f"5+ {SYM['H']}, 5+ {SYM['S']}. Game forcing."
        return None
    if o in ('1NT', f"2{x}") and ctx.ok('2H'):
        return '2H', f"5+ {SYM['H']}, 5+ {SYM['S']}, to play."
    return None


def _five_five_answer(ctx: Ctx) -> tuple:
    """Opener over responder's 2♥/3♥ showing 5-5 majors."""
    h = ctx.h
    s, hh = h.len['S'], h.len['H']
    if ctx.seq[3] == '2H':
        if s >= 3 and s > hh and ctx.ok('2S'):
            return '2S', f"Preference to {SYM['S']}."
        return 'Pass', "Happy in hearts."
    if hh >= 3 and hh >= s and ctx.ok('4H'):
        return '4H', TO_PLAY
    if s >= 3 and ctx.ok('4S'):
        return '4S', TO_PLAY
    if hh >= 3 and ctx.ok('4H'):
        return '4H', TO_PLAY
    return '3NT', TO_PLAY


def respond_minor(ctx: Ctx, x: str) -> tuple:
    h = ctx.h
    hcp, sup = h.hcp, h.len[x]
    passed = ctx.passed_hand(ctx.me)
    if hcp < RESPONSE_MIN:
        if hcp >= SHORT_RESPONSE_MIN and sup <= 1:
            hearts_first = h.len['H'] > h.len['S'] or (
                h.len['H'] == h.len['S'] and not (SPADES_FIRST_55 and h.len['S'] >= 5))
            for m in ('H', 'S', 'D') if hearts_first else ('S', 'H', 'D'):
                if h.len[m] >= 4 and SUITS.index(m) > SUITS.index(x) and ctx.ok(f"1{m}"):
                    return f"1{m}", _one_level_response_alert(m, x)
        return 'Pass', f"Fewer than {RESPONSE_MIN} HCP."
    js = _jump_shift(ctx, x)
    if js:
        return js
    majors = [s for s in MAJORS if h.len[s] >= 4]
    if (x == 'D' and not passed and hcp >= TWO_OVER_ONE and h.len['C'] >= 5
            and all(h.len['C'] > h.len[m] for m in MAJORS)):
        return '2C', f"4+ {SYM['C']}, 12+ HCP. Game forcing."
    if majors:
        m = 'S' if (len(majors) == 2 and (h.len['S'] > h.len['H'] or (
            SPADES_FIRST_55 and h.len['S'] == h.len['H'] >= 5))) else majors[0]
        return f"1{m}", _one_level_response_alert(m, x)
    if x == 'C' and h.len['D'] >= 4:
        return '1D', _one_level_response_alert('D', x)
    if x == 'D' and not passed and hcp >= TWO_OVER_ONE and h.len['C'] >= 4:
        return '2C', f"4+ {SYM['C']}, 12+ HCP. Game forcing."
    need = 5 if x == 'C' else 4
    if sup >= need and hcp >= INVERTED_MIN:
        return f"2{x}", f"{need}+ {SYM[x]}, {INVERTED_MIN}+ HCP. Inverted, forcing."
    if sup >= 5 and hcp <= 9:
        return f"3{x}", f"5+ {SYM[x]}, {RESPONSE_MIN}-9 HCP. Weak raise."
    if hcp <= 10:
        return '1NT', f"{RESPONSE_MIN}-10 HCP, no 4-card major."
    if hcp <= 12:
        return '2NT', "11-12 HCP, invitational."
    return '3NT', "13+ HCP, no 4-card major."


def opener_rebid(ctx: Ctx, x: str, r: str) -> tuple:
    h = ctx.h
    hcp = h.judge
    passed_resp = ctx.passed_hand(ctx.pd)
    rl, rs = level_of(r), strain_of(r)

    # Responder's conventions first.
    if x in MAJORS and r == '2NT' and not passed_resp:
        return _jacoby_rebid(ctx, x)
    if x in MAJORS and _is_splinter(x, r):
        if hcp >= 16 and h.top(rs, ('K', 'Q', 'J')) == 0:
            return '4NT', f"Keycard Blackwood for {SYM[x]}. Artificial."
        return f"4{x}", TO_PLAY
    if x in MAJORS and r == '2C' and passed_resp:
        if hcp <= 11:
            return f"2{x}", f"Sub-minimum opening, {SYM[x]}."
        if hcp <= 14:
            return '2D', "Full opening values. Artificial."
        return f"4{x}", TO_PLAY
    if r == f"2{x}" and x in MAJORS:
        return _game_try(ctx, x)
    if r == f"3{x}" and x in MAJORS:
        return (f"4{x}", TO_PLAY) if hcp + _fit_bonus(h, x, 4) >= 14 \
            else ('Pass', "Declining the invitation.")
    if r == f"4{x}" or r == '3NT':
        return 'Pass', "Partner placed the contract."
    if x in MINORS and r == f"2{x}":
        return _inverted_rebid(ctx, x)
    if x in MINORS and r == f"3{x}":
        return ('3NT', TO_PLAY) if hcp >= 18 else ('Pass', "Partner's raise is weak.")
    if x in MINORS and r == '2NT':
        if hcp >= 14:
            return '3NT', TO_PLAY
        if h.len[x] >= 6:
            return f"3{x}", f"6+ {SYM[x]}, minimum."
        return 'Pass', "Minimum."
    if rl == 2 and rs in SUITS and rs != x and (
            _is_two_over_one(x, rs) or (x == 'D' and rs == 'C')) and not passed_resp:
        return _gf_rebid(ctx, x, rs)
    if rl == 2 and rs in SUITS and rs != x and SUITS.index(rs) > SUITS.index(x):
        return _gf_rebid(ctx, x, rs)          # strong jump shift: game forcing
    if r == '1NT':
        return _rebid_over_1nt(ctx, x, passed_resp)
    if rl == 1:
        return _rebid_over_new_suit(ctx, x, rs)
    return continuation(ctx)


def _is_two_over_one(x: str, y: str) -> bool:
    return y in SUITS and SUITS.index(y) < SUITS.index(x)


def _splinter_call(x: str, s: str) -> str:
    """The jump in `s` that splinters for `x`: 3♠ over hearts, else the four level."""
    return f"3{s}" if (x == 'H' and s == 'S') else f"4{s}"


def _is_splinter(x: str, r: str) -> bool:
    if x == 'H':
        return r in ('3S', '4C', '4D')
    if x == 'S':
        return r in ('4C', '4D', '4H')
    return False


def _short_try(x: str) -> str:
    """Opener's short-suit game try after 1x-2x."""
    return '2S' if x == 'H' else '2NT'


def _short_ask(x: str) -> str:
    """Responder's ask: where is the shortness?"""
    return '2NT' if x == 'H' else '3C'


def _short_reply(x: str, s: str) -> str:
    """Opener's answer naming short suit `s`; three of the major is the
    suit that has no call of its own below it."""
    if s == 'S' or (x == 'S' and s == 'C'):
        return f"3{x}"
    return f"3{s}"


SHORT_ASK_ALERT = "Asks where the short suit is. Artificial."


def understood_alert(auction: AuctionState, call: str) -> str | None:
    """The alert for a call the robots answer but do not make themselves, so a
    person who makes it reads what partner will take it to mean. Like every
    alert it depends only on the auction and the call. Today one call: the
    ask after opener's short-suit game try (1♠-2♠-2NT-3♣, 1♥-2♥-2♠-2NT),
    which robot opener answers (`opener_third`) though no robot makes it."""
    me = auction.current_player()
    side = (me, PARTNERS[me])
    if any(c != 'Pass' for w, c in auction.calls if w not in side):
        return None
    seq = [c for w, c in auction.calls if c != 'Pass']
    first = next((w for w, c in auction.calls if c != 'Pass'), None)
    if len(seq) != 3 or first != PARTNERS[me]:
        return None
    x = strain_of(seq[0])
    if (x in MAJORS and level_of(seq[0]) == 1 and seq[1] == f"2{x}"
            and seq[2] == _short_try(x) and call == _short_ask(x)):
        return SHORT_ASK_ALERT
    return None


def _short_alert(s: str) -> str:
    return f"Short {SYM[s]}: a singleton or void. Artificial."


def _jacoby_rebid(ctx: Ctx, x: str) -> tuple:
    h = ctx.h
    short = h.short(x)
    if short and ctx.ok(f"3{short[0]}"):
        s = short[0]
        return f"3{s}", f"Shortness in {SYM[s]}."
    for s in SUITS:
        if s != x and h.len[s] >= 5 and h.good_suit(s) and ctx.ok(f"4{s}"):
            return f"4{s}", f"5+ {SYM[s]}, good second suit."
    if h.hcp >= 18:
        return f"3{x}", "18+ HCP, no shortness."
    if h.hcp >= 15:
        return '3NT', "15-17 HCP, no shortness."
    return f"4{x}", "Minimum, no shortness."


def _game_try(ctx: Ctx, x: str) -> tuple:
    h = ctx.h
    hcp = h.hcp
    short = h.short(x)
    fit = hcp + _fit_bonus(h, x, 3)
    if hcp <= 14 and fit < 18:
        return 'Pass', "Minimum."
    if SELF_SPLINTER and hcp >= SELF_SPLINTER_MIN and short:
        s = short[0]
        call = _splinter_call(x, s)
        if ctx.ok(call):
            return call, f"Splinter: short {SYM[s]}, {SELF_SPLINTER_MIN}+ HCP. Game forcing."
    if hcp >= 18 or fit >= 18 or (hcp >= 17 and not short):
        return f"4{x}", TO_PLAY
    if short:
        return _short_try(x), "Short-suit game try. Artificial."
    for s in SUITS:
        call = f"3{s}"
        if (s != x and h.len[s] >= 3 and h.top(s, ('A', 'K')) <= 1
                and ctx.ok(call) and rank_of(call) < rank_of(f"3{x}")):
            return call, f"3+ {SYM[s]}, 15-16 HCP. Help-suit game try."
    return f"3{x}", "15-16 HCP, invitational."


def _inverted_rebid(ctx: Ctx, x: str) -> tuple:
    h = ctx.h
    if h.balanced and h.hcp <= 14:
        return '2NT', "11-14 HCP, balanced."
    if h.balanced and h.hcp >= 18:
        return '3NT', TO_PLAY
    if h.hcp <= 14:
        return f"3{x}", "Minimum, unbalanced."
    for s in SUITS:
        if s != x and h.len[s] >= 4 and ctx.ok(f"2{s}"):
            return f"2{s}", f"4+ {SYM[s]}, 15+ HCP."
    return '3NT', TO_PLAY


def _gf_rebid(ctx: Ctx, x: str, y: str) -> tuple:
    """Opener's rebid after a game-forcing response (2/1, 1D-2C, jump shift)."""
    h = ctx.h
    if y in MAJORS and h.len[y] >= 3:
        call = ctx.cheapest(y, 3)
        if call:
            return call, f"3+ {SYM[y]} support, game forcing."
    if y in MINORS and h.len[y] >= 4:
        call = ctx.cheapest(y, 3)
        if call and level_of(call) <= 4:
            return call, f"4+ {SYM[y]} support, game forcing."
    if h.len[x] >= 6:
        call = ctx.cheapest(x, 2)
        if call:
            return call, f"5+ {SYM[x]}. Game forcing."
    for s in sorted(SUITS, key=lambda s: SUITS.index(s), reverse=True):
        if s not in (x, y) and h.len[s] >= 4:
            call = ctx.cheapest(s, 2)
            if call and level_of(call) == 2:
                return call, f"4+ {SYM[s]}. Game forcing."
    if h.balanced and ctx.ok('2NT'):
        return '2NT', "Balanced or no other bid. Game forcing."
    call = ctx.cheapest(x, 2)
    if call and level_of(call) == 2:
        return call, f"5+ {SYM[x]}. Game forcing."
    for s in SUITS:
        if s not in (x, y) and h.len[s] >= 4:
            call = ctx.cheapest(s, 3)
            if call and level_of(call) == 3 and rank_of(call) < rank_of('3NT'):
                return call, f"4+ {SYM[s]}. Game forcing."
    if ctx.ok('2NT'):
        return '2NT', "Balanced or no other bid. Game forcing."
    return continuation(ctx)


def _rebid_over_1nt(ctx: Ctx, x: str, passed_resp: bool) -> tuple:
    """1M-1NT (forcing unless responder is a passed hand) and 1m-1NT."""
    h = ctx.h
    hcp = h.hcp
    if h.balanced and hcp <= 14 and (passed_resp or x in MINORS):
        return 'Pass', "Minimum, balanced."
    if h.balanced and 18 <= hcp <= 19:
        return ('3NT', TO_PLAY) if x in MINORS else ('2NT', "18-19 HCP, balanced.")
    if h.len[x] >= 6 and hcp >= 16:
        if hcp <= 18 and ctx.ok(f"3{x}"):
            return f"3{x}", f"6+ {SYM[x]}, 16-18 HCP."
        if x in MAJORS and ctx.ok(f"4{x}"):
            return f"4{x}", TO_PLAY
        return '3NT', TO_PLAY
    if h.len[x] >= 6 and hcp <= 15:
        return f"2{x}", _rebid_1nt_alert(x)
    for z in sorted(SUITS, key=lambda s: (h.len[s], SUITS.index(s)), reverse=True):
        if z == x or h.len[z] < 4:
            continue
        if SUITS.index(z) < SUITS.index(x):
            if hcp >= 19 and ctx.ok(f"3{z}"):
                return f"3{z}", f"4+ {SYM[z]}, 19+ HCP. Game forcing."
            if ctx.ok(f"2{z}") and hcp <= 18:
                return f"2{z}", _new_suit_over_1nt(z)
        elif hcp >= 16 and ctx.ok(f"2{z}"):
            return f"2{z}", f"4+ {SYM[z]}, 16+ HCP. Reverse."
    if (h.len[x] >= 5 or (x in MINORS and h.len[x] >= 4)) and hcp <= 15:
        if x == 'C' and CLUB_REBID_LEN and not _club_rebid_five(h):
            return 'Pass', "Minimum, no six-card suit."
        return f"2{x}", _rebid_1nt_alert(x)
    minors = [m for m in MINORS if m != x and h.len[m] >= 3]
    if minors:
        m = max(minors, key=lambda s: (h.len[s], -SUITS.index(s)))
        if ctx.ok(f"2{m}"):
            return f"2{m}", _new_suit_over_1nt(m)
    if ctx.ok('2NT') and hcp >= 16:
        return '2NT', "18-19 HCP, balanced."
    return 'Pass', "Minimum, balanced."


#: Opener's 2♣ rebid after 1♣-1y or 1♣-1NT shows six clubs, five only with
#: a singleton or void (the user's call, 2026-11-04, board 53: 1♣ 1NT 2♣ was
#: alerted 4+; singleton hands in notrump measured worse). A 15-18 HCP hand
#: with five clubs and no other bid still rebids 2♣. Any other five-club hand
#: rebids 1NT (11-14) over a one-level response, or passes 1NT. None keeps
#: the old rule, where 2♣ was the fallback on four or five.
CLUB_REBID_LEN = 6


def _club_rebid_five(h: Hand) -> bool:
    """Five clubs that still rebid 2♣ on a minimum: a singleton or void."""
    return h.len['C'] == 5 and min(h.len.values()) <= 1


def _club_rebid_alert(lo: int, hi: int) -> str:
    return f"5+ {SYM['C']}, usually 6. {lo}-{hi} HCP."


def _rebid_1nt_alert(x: str) -> str:
    """Opener's 2x after 1x-1NT. An unbalanced minor opening holds four:
    only 4-4-3-2 shapes open on three, and those pass 1NT or bid 3NT."""
    if x == 'C' and CLUB_REBID_LEN:
        return _club_rebid_alert(11, 15)
    return f"{5 if x in MAJORS else 4}+ {SYM[x]}, 11-15 HCP."


def _new_suit_over_1nt(z: str) -> str:
    return f"3+ {SYM[z]}, 11-18 HCP." if z in MINORS else f"4+ {SYM[z]}, 11-18 HCP."


def _rebid_over_new_suit(ctx: Ctx, x: str, y: str) -> tuple:
    """1x-1y: raise, a one-level suit, notrump, rebid, new suit, reverse."""
    h = ctx.h
    hcp = h.hcp
    if y in MAJORS and h.len[y] >= 4:
        if hcp <= 14:
            return f"2{y}", f"4+ {SYM[y]}, 11-14 HCP."
        if hcp <= 17:
            return f"3{y}", f"4+ {SYM[y]}, 15-17 HCP."
        return f"4{y}", f"4+ {SYM[y]}, 18+ HCP."
    for z in ('H', 'S'):
        if (SUITS.index(z) > SUITS.index(y) and z != x and h.len[z] >= 4
                and hcp <= 18 and ctx.ok(f"1{z}")):
            return f"1{z}", f"4+ {SYM[z]}, 11-18 HCP."
    if h.balanced and hcp <= 14:
        return '1NT', "11-14 HCP." if x == 'C' and CLUB_REBID_LEN else "11-14 HCP, balanced."
    if h.balanced and 18 <= hcp <= 19:
        return '2NT', "18-19 HCP, balanced."
    if y == 'D' and x == 'C' and h.len['D'] >= 4 and hcp <= 14:
        return '2D', f"4+ {SYM['D']}, 11-14 HCP."
    if h.len[x] >= 6:
        if hcp >= 17 and ctx.ok(f"3{x}"):
            return f"3{x}", f"6+ {SYM[x]}, 17-21 HCP."
        if x == 'C' and CLUB_REBID_LEN:
            return '2C', _club_rebid_alert(11, 18)
        return f"2{x}", f"5+ {SYM[x]}, 11-18 HCP."
    for z in sorted(SUITS, key=lambda s: (h.len[s], SUITS.index(s)), reverse=True):
        if z in (x, y) or h.len[z] < 4:
            continue
        if SUITS.index(z) < SUITS.index(x):
            if hcp >= 19 and ctx.ok(f"3{z}"):
                return f"3{z}", f"4+ {SYM[z]}, 19+ HCP. Game forcing."
            if ctx.ok(f"2{z}") and hcp <= 18:
                return f"2{z}", f"4+ {SYM[z]}, 11-18 HCP."
        elif hcp >= 16 and ctx.ok(f"2{z}"):
            return f"2{z}", f"4+ {SYM[z]}, 16+ HCP. Reverse."
    if hcp <= 18:
        if x == 'C' and CLUB_REBID_LEN:
            if hcp <= 14 and not _club_rebid_five(h):
                return '1NT', "11-14 HCP."
            return '2C', _club_rebid_alert(11, 18)
        return f"2{x}", f"5+ {SYM[x]}, 11-18 HCP."
    return '3NT', TO_PLAY


# ── Responder's second call, opener's third ───────────────────────────────────

# What opener's rebid showed, (low, high) HCP.
#: Responder after opener's single raise of a one-level major (1x-1M-2M), the
#: user's deal of 2026-11-13: W 1♦ E 1♥ W 2♥ with East ♠Q3 ♥A1095 ♦KQ975 ♣K10
#: (17 judgement points) passed, because the known 4-4 fit counts
#: FIT_POINTS × (8 - FIT_BASE) = -6, and 11 + 14 fell one short of even an
#: invitation; East-West take 12 tricks in hearts. RAISE_TRY_GAME is added to
#: the hand for the direct game test only: game on 15+ with four trumps, 12+
#: with five. 3 seeds × 25,000 fresh deals: +0.24, +0.27, +0.29 a board
#: (t = +6.8 to +8.3, ~500 auctions changed a seed). More invitations lost
#: (opener declines, and 3M fails where 2M made), so the invitation is untouched.
#: The same test answers opener's jump raise (1x-1M-3M, 15-17), so there too
#: game comes 6 points sooner; those auctions were in the measurement.
RAISE_TRY_GAME = 6
#: ...and the same test when they have come in (the user's board,
#: 2026-11-21: 1♣ (1♥) 1♠ (P) 2♠ (3♥) 3♠ with West ♠KJ8762 ♥K94 ♦A63 ♣3
#: opposite ♠A543 ♥J7 ♦QJ7 ♣AT54; E/W take 12 tricks in spades). Unopposed,
#: `responder_rebid` bids 4♠ on that hand. Once they bid, no branch judged
#: game: the Law of Total Tricks bid 3♠ on nine trumps, and with them
#: passing, the fallback's count (6.18 + 2.06 + 1 = 9.24 < GAME_TRICKS)
#: passed. Partner's raise is read as CONTESTED_RAISE_GAME_PARTNER trumps
#: (contested, a raise shows 3+; unopposed 4+), and responder needs
#: CONTESTED_RAISE_GAME_LEN of them.
CONTESTED_RAISE_GAME = True
CONTESTED_RAISE_GAME_PARTNER = 4
CONTESTED_RAISE_GAME_LEN = 6


def _contested_raise_game(ctx: Ctx) -> tuple | None:
    """Game for responder after 1x .. 1M .. 2M with the opponents in the
    auction, on `responder_rebid`'s test for the unopposed 1x-1M-2M."""
    if not CONTESTED_RAISE_GAME or not ctx.we_opened or len(ctx.ours) != 3:
        return None
    (w0, x), (w1, r), (w2, o) = ctx.ours
    y = strain_of(r)
    if (w0 != ctx.pd or w1 != ctx.me or w2 != ctx.pd or level_of(x) != 1
            or strain_of(x) not in SUITS or level_of(r) != 1 or y not in MAJORS
            or o != f"2{y}" or ctx.auction.doubled != 'None'
            or ctx.h.len[y] < CONTESTED_RAISE_GAME_LEN):
        return None
    game = f"4{y}"
    if not ctx.ok(game):
        return None
    lo, _ = opener_range(ctx.seq)
    if ctx.h.judge + _fit_bonus(ctx.h, y, CONTESTED_RAISE_GAME_PARTNER) + lo + RAISE_TRY_GAME < GAME_MAJOR:
        return None
    hb = ctx.auction.highest_bid
    return game, (LOTT_ALERT if hb[2] not in (ctx.me, ctx.pd) else TO_PLAY)


def opener_range(seq: list[str]) -> tuple[int, int]:
    x = strain_of(seq[0])
    r, o = seq[1], seq[2]
    ol, os_ = level_of(o), strain_of(o)
    y = strain_of(r)
    if o == '1NT':
        return (11, 14)
    if o == '2NT':
        return (18, 19)
    if os_ == y and y in SUITS and r != '1NT':
        return {2: (11, 14), 3: (15, 17)}.get(ol, (18, 21))
    if os_ == x:
        if ol == 2:
            return (11, 16) if r != '1NT' else (11, 15)
        return (17, 21) if r != '1NT' else (16, 18)
    if os_ in SUITS and ol == 2 and SUITS.index(os_) > SUITS.index(x):
        return (16, 21)
    if os_ in SUITS and ol == 3:
        return (19, 21)
    return (11, 18)


def responder_rebid(ctx: Ctx, x: str) -> tuple | None:
    seq = ctx.seq
    h = ctx.h
    hcp = h.judge
    r, o = seq[1], seq[2]
    y = strain_of(r)
    os_, ol = strain_of(o), level_of(o)

    # Answers to conventions this hand started.
    if r == '2NT' and x in MAJORS:                       # Jacoby
        shown = {f"4{x}": 11, '3NT': 15, f"3{x}": 18}.get(o, 11)
        if hcp + shown >= SLAM and ctx.ok('4NT'):
            return '4NT', f"Keycard Blackwood for {SYM[x]}. Artificial."
        if ctx.ok(f"4{x}"):
            return f"4{x}", TO_PLAY
        return 'Pass', "Partner placed the contract."
    if x in MAJORS and _is_splinter(x, r):
        return 'Pass', "Partner placed the contract."
    if x in MAJORS and r == '2C' and ctx.passed_hand(ctx.me):   # Drury
        if o == '2D':
            return (f"3{x}", "Invitational.") if hcp >= 11 else (f"2{x}", "Sign-off.")
        return 'Pass', "Partner placed the contract."
    if r == f"2{x}" and x in MAJORS:                     # after a game try
        fit = hcp + _fit_bonus(h, x, 5)
        if _is_splinter(x, o):                           # opener's splinter: game forcing
            return f"4{x}", TO_PLAY
        if o == '3NT':                                   # a choice of games (roadmap 3.7)
            if h.len[x] >= 4 or h.short(x):
                return f"4{x}", "Choice of games: a fourth trump or a short suit."
            return 'Pass', "Choice of games: three trumps, no short suit."
        if o in ('2S', '2NT') and o != f"2{x}":
            if fit >= 9 or (TRY_FOUR_ACCEPT and h.len[x] >= 4):
                return f"4{x}", TO_PLAY
            return f"3{x}", "Declining the game try."
        if ol == 3 and os_ in SUITS and os_ != x:
            accept = fit >= 9 or (fit >= 8 and (h.len[os_] <= 1 or h.top(os_, ('A', 'K', 'Q')) >= 1))
            accept = accept or (TRY_FOUR_ACCEPT_ALL and h.len[x] >= 4)
            return (f"4{x}", TO_PLAY) if accept else (f"3{x}", "Declining the game try.")
        if o == f"3{x}":
            return (f"4{x}", TO_PLAY) if fit >= 9 else ('Pass', "Declining the invitation.")
        return 'Pass', "Partner placed the contract."
    if x in MINORS and r == f"2{x}":                     # inverted
        if o == '2NT':
            return ('3NT', TO_PLAY) if hcp >= 13 else ('Pass', "No game.")
        if o == f"3{x}":
            return ('3NT', TO_PLAY) if hcp >= 13 else ('Pass', "No game.")
        return None
    if level_of(r) == 2 and y in SUITS and y != x:       # game forcing auctions
        return None

    lo, hi = opener_range(seq)
    if r == '1NT':
        return _after_1nt_response(ctx, x, o, lo, hi)
    if x in MINORS and r == '1S' and not (os_ == 'S' or os_ == 'H'):
        decision = _five_five_rebid(ctx, x, o, lo)
        if decision:
            return decision

    # 1x-1y-rebid: the most common sequences in bridge.
    if os_ == y and y in SUITS:                          # opener raised
        if y in MAJORS:
            if hcp + lo >= SLAM and ctx.ok('4NT'):
                return '4NT', f"Keycard Blackwood for {SYM[y]}. Artificial."
            if ol >= 4:
                return 'Pass', "Partner placed the contract."
            fit = hcp + _fit_bonus(h, y, 4)
            if fit + lo + RAISE_TRY_GAME >= GAME_MAJOR:
                return f"4{y}", TO_PLAY
            if fit + hi >= GAME_MAJOR and ol == 2:
                return f"3{y}", "Invitational."
            return 'Pass', "No game."
        if hcp + lo >= GAME:
            return placed(ctx, ('3NT', TO_PLAY))
        return 'Pass', "No game."
    if o == '1NT':
        if y in MAJORS and h.len[y] >= 5 and hcp >= 11:
            nmf = '2D' if x == 'C' else '2C'
            if ctx.ok(nmf):
                return nmf, "New minor forcing. Artificial."
        if hcp + lo >= GAME:
            if y in MAJORS and h.len[y] >= 6:
                if hcp + lo >= GAME_MAJOR:
                    return f"4{y}", TO_PLAY
                if ctx.ok(f"3{y}"):
                    return f"3{y}", f"6+ {SYM[y]}, invitational."
            if hcp + lo >= SLAM:
                return '6NT', TO_PLAY
            if hcp + hi >= SLAM and ctx.ok('4NT'):
                return '4NT', "Quantitative: invites 6NT."
            return '3NT', TO_PLAY
        if hcp + hi >= GAME:
            if y in SUITS and h.len[y] >= 6 and ctx.ok(f"3{y}"):
                return f"3{y}", f"6+ {SYM[y]}, invitational."
            return '2NT', "Invitational."
        if y in SUITS and h.len[y] >= 6 and ctx.ok(f"2{y}"):
            return f"2{y}", f"6+ {SYM[y]}, to play."
        return 'Pass', "No game."
    if o == '2NT':
        if hcp + lo >= SLAM:
            return '6NT', TO_PLAY
        if y in MAJORS and h.len[y] >= 6:
            return f"4{y}", TO_PLAY
        if y in MAJORS and level_of(r) == 1 and ctx.ok('3C') \
                and not (x in MAJORS and h.len[x] >= 3) \
                and (h.len[y] == 5 or (y == 'H' and h.len['S'] >= 4 and x != 'S')):
            return '3C', "Checkback: asks for 3-card support or the other major. Artificial."
        if x in MAJORS and h.len[x] >= 3:
            return f"4{x}", TO_PLAY
        return '3NT', TO_PLAY
    if os_ == x:                                         # opener rebid the suit
        fit = h.len[x] >= (2 if ol == 3 else 3)
        if ol == 3:
            if x in MAJORS and fit:
                return f"4{x}", TO_PLAY
            return '3NT', TO_PLAY
        if fit:
            rebid = _minor_rebid_fit(ctx, x, lo, hi) if ol == 2 else None
            if rebid:
                return rebid
            g = GAME_MAJOR if x in MAJORS else GAME
            if hcp + lo >= g:
                return (f"4{x}", TO_PLAY) if x in MAJORS else ('3NT', TO_PLAY)
            if hcp + hi >= g:
                return f"3{x}", "Invitational."
            return 'Pass', "No game."
        if y in SUITS and h.len[y] >= 6:
            if hcp + lo >= GAME_MAJOR and y in MAJORS:
                return f"4{y}", TO_PLAY
            if hcp + hi >= GAME_MAJOR and ctx.ok(f"3{y}"):
                return f"3{y}", f"6+ {SYM[y]}, invitational."
            if ctx.ok(f"2{y}"):
                return f"2{y}", f"6+ {SYM[y]}, to play."
        if hcp + lo >= GAME:
            return '3NT', TO_PLAY
        if hcp + hi >= GAME and ctx.ok('2NT'):
            return '2NT', "Invitational."
        return 'Pass', "No game."
    if os_ in SUITS:                                     # a new suit by opener
        z = os_
        reverse = ol == 2 and SUITS.index(z) > SUITS.index(x)
        forcing = reverse or ol == 3
        if forcing:
            return _after_forcing_rebid(ctx, x, y, z)
        if hcp + lo >= GAME:
            for m, n in ((z, 4), (x, 3), (y, 6)):
                if m in MAJORS and h.len[m] >= n:
                    if hcp + lo >= GAME_MAJOR:
                        return placed(ctx, (f"4{m}", TO_PLAY))
                    if ctx.ok(f"3{m}"):
                        return f"3{m}", "Invitational."
                    break
            fourth = [s for s in SUITS if s not in (x, y, z)]
            if fourth:
                call = ctx.cheapest(fourth[0])
                if call and level_of(call) <= 3 and rank_of(call) < rank_of('3NT'):
                    return call, "Fourth suit forcing. Artificial."
            return placed(ctx, ('3NT', TO_PLAY))
        if hcp + hi >= GAME:
            if z in MAJORS and h.len[z] >= 4 and ctx.ok(f"3{z}"):
                return f"3{z}", "Invitational."
            if MINOR_RAISE_FOUR and x in MINORS and level_of(seq[0]) == 1:
                if h.len[x] >= 4 and ctx.ok(f"3{x}"):
                    return f"3{x}", f"4+ {SYM[x]}, invitational."
            elif h.len[x] >= 3 and ctx.ok(f"3{x}"):
                return f"3{x}", "Invitational."
            if _prefer_over_2nt(ctx, x, y, z):
                return f"2{x}", f"Preference to {SYM[x]}."
            if ctx.ok('2NT'):
                return '2NT', "Invitational."
        if z in MAJORS and h.len[z] >= 4 and ctx.ok(f"2{z}"):
            return f"2{z}", f"4+ {SYM[z]}, minimum."
        if y in SUITS and h.len[y] >= 6 and ctx.ok(f"2{y}"):
            return f"2{y}", f"6+ {SYM[y]}, to play."
        if h.len[z] >= 4 and ol == 2:
            return 'Pass', "Happy in opener's second suit."
        if (h.len[x] >= 2 and ctx.ok(f"2{x}") and _prefers_first(h, x, z, x in MAJORS)
                and not _thin_minor_preference(ctx, x, ol)):
            return f"2{x}", f"Preference to {SYM[x]}."
        if ol == 1 and ctx.ok('1NT'):
            return '1NT', "Minimum."
        return 'Pass', "No game."
    return None


#: 1M-1y-2m: an invitational responder with a doubleton in opener's major
#: and no fit for the minor gives simple preference to 2M, not 2NT (the
#: user's call, 2026-11-22, on a board: 1♥ 1♠ 2♦ 2NT, down one, on
#: ♠K9652 ♥Q4 ♦KT5 ♣K42 opposite ♠AT4 ♥AKJ97 ♦AJ96 ♣7; "with NT being
#: harder to make I like a simple preference to 2♥ better than 2NT. If
#: opener has more they can always continue"). 2NT was the invitation for
#: any hand that could reach GAME opposite opener's maximum, whatever its
#: fit: here 14 judgement points + 18. A 5-2 major plays as well as 4-3
#: (FIVE_TWO_PREFERENCE) and a trick lower than 2NT. Off, 2NT. On by the
#: user's OK, 2026-11-22: 3 x 30,000 fresh deals +0.01/+0.02/+0.01 a board.
PREFER_OVER_2NT = True
#: Opener's judgement points to try again over the preference (2NT, or 3M
#: with six), and responder accepts with the hands that bid 2NT before.
#: None: opener passes the preference, as before. Measured 2026-11-22 on
#: 3 x 30,000 fresh deals: at 18 the try reached no game and turned 2M into
#: 2NT, +0.00/+0.01/+0.01 a board; None +0.01/+0.02/+0.01 (t 1.4/4.2/2.6).
PREFER_CONTINUE: int | None = None


def _prefer_over_2nt(ctx: Ctx, x: str, y: str, z: str) -> bool:
    """Opener's major x, responder's suit y, opener's minor z at the two level:
    exactly two of x, no 6-card y, and x is the bigger fit than z."""
    h = ctx.h
    return (PREFER_OVER_2NT and x in MAJORS and h.len[x] == 2 and ctx.ok(f"2{x}")
            and not (y in SUITS and h.len[y] >= 6) and _prefers_first(h, x, z, True))


def _after_preference_try(ctx: Ctx, x: str) -> tuple | None:
    """1M-1y-2m-2M-2NT/3M: opener's maximum try over the preference. Accept
    with an invitational preference, the hands that bid 2NT before."""
    seq = ctx.seq
    o, pref, last = seq[2], seq[3], seq[4]
    if not (PREFER_OVER_2NT and x in MAJORS and pref == f"2{x}" and level_of(seq[1]) == 1
            and strain_of(seq[1]) in SUITS
            and level_of(o) == 2 and strain_of(o) in MINORS and last in ('2NT', f"3{x}")):
        return None
    accept = ctx.h.judge + opener_range(seq[:3])[1] >= GAME
    if last == f"3{x}":
        return (f"4{x}", TO_PLAY) if accept else ('Pass', "Declining the invitation.")
    return ('3NT', TO_PLAY) if accept else ('Pass', "Declining the invitation.")


#: Partner's first suit promised five, the second four: the first is the
#: bigger fit whenever my length in it is at most one short of the second
#: (the user's call, 2026-11-21, on a training board: P 1♥ P 1♠ P 2♦ P P P
#: on ♠QJ976 ♥K8 ♦AJT ♣542 opposite ♠2 ♥AQJT6 ♦K654 ♣KT9, "5-2 plays
#: better than 4-3"; 2♦ took three tricks, 2♥ five). Off, the first suit
#: needed as many cards as the second.
FIVE_TWO_PREFERENCE = True


def _prefers_first(h: Hand, a: str, b: str, five: bool) -> bool:
    """Back to partner's first suit a over the second suit b: as long or
    longer in a, or, when a promised five (`five`) and b four, a doubleton
    or more in a and one card fewer than in b: the fit in a is as big."""
    if h.len[a] >= h.len[b]:
        return True
    return FIVE_TWO_PREFERENCE and five and h.len[a] >= 2 and h.len[a] + 1 >= h.len[b]


#: 1m-1y-1z: responder's 2m preference needs four cards, or three with a side
#: singleton or void; a flatter minimum bids 1NT (the user's call, 2026-11-17:
#: 1♦ 1♥ 1♠ 2♦ on ♠T4 ♥AQJT5 ♦543 ♣K75, "2♦ needs four diamonds, bid 1NT").
MINOR_PREF_FOUR = True


def _thin_minor_preference(ctx: Ctx, x: str, ol: int) -> bool:
    """Opener's minor, a one-level rebid, 1NT open, and too few of x to prefer it."""
    h = ctx.h
    if not MINOR_PREF_FOUR or x not in ('C', 'D') or ol != 1 or not ctx.ok('1NT'):
        return False
    return h.len[x] < 3 or (h.len[x] == 3 and not h.short(x))


#: 1M-1NT-2m-3m: responder raises opener's minor, natural and invitational,
#: 10-11 HCP (the user's call, 2026-11-01, two training deals: 1♠ 1NT 2♦ 3♦
#: had no meaning, and ♠A ♥JT94 ♦KJ863 ♣JT9 bid 2NT, -100, with 3♦ the
#: spot). Opener's 2♦ shows 3+ and is usually four, so four diamonds raise; a
#: 2♣ rebid is often a three-card suit, so clubs need five.
MINOR_RAISE = True
MINOR_RAISE_LEN = {'D': 4, 'C': 5}


def _after_1nt_response(ctx: Ctx, x: str, o: str, lo: int, hi: int) -> tuple:
    h = ctx.h
    hcp = h.judge
    os_, ol = strain_of(o), level_of(o)
    if o == 'Pass':
        return 'Pass', "Partner passed."
    if o == '2NT':
        if x in MAJORS and h.len[x] >= 3:
            return f"4{x}", TO_PLAY
        return ('3NT', TO_PLAY) if hcp >= 7 else ('Pass', "No game.")
    if os_ == x and ol == 3:
        if x in MAJORS:
            return (f"4{x}", TO_PLAY) if hcp >= 8 or h.len[x] >= 3 else ('Pass', "No game.")
        return ('3NT', TO_PLAY) if hcp >= 8 else ('Pass', "No game.")
    if ol >= 3 or o in (f"4{x}", '3NT'):
        if ol == 3 and os_ != x and os_ in SUITS:
            return continuation(ctx)
        return 'Pass', "Partner placed the contract."
    if os_ in SUITS and SUITS.index(os_) > SUITS.index(x):     # reverse
        if hcp >= 9:
            if x in MAJORS and h.len[x] >= 2:
                return f"4{x}", TO_PLAY
            return '3NT', TO_PLAY
        if x in MAJORS and h.len[x] >= 2 and ctx.ok(f"3{x}"):
            return f"3{x}", f"Preference to {SYM[x]}."
        return '2NT', "Weak, no fit."
    if x in MAJORS and h.len[x] >= 3 and 10 <= h.hcp <= 11 and ctx.ok(f"3{x}"):
        return f"3{x}", f"3+ {SYM[x]} support, 10-11 HCP. Limit raise."
    if os_ == x:
        return 'Pass', "No game."
    if x in MAJORS and h.len[x] >= 2 and _prefers_first(h, x, os_, True) and ctx.ok(f"2{x}"):
        return f"2{x}", f"Preference to {SYM[x]}."
    need = MINOR_RAISE_LEN.get(os_)
    if (MINOR_RAISE and need and x in MAJORS and h.len[os_] >= need
            and 10 <= h.hcp <= 11 and ctx.ok(f"3{os_}")):
        return f"3{os_}", f"{need}+ {SYM[os_]}, 10-11 HCP. Invitational."
    if HEART_FIT_RAISE and x == 'S' and os_ == 'H' and h.len['H'] >= 4:
        return _heart_fit_raise(ctx, lo)
    if 10 <= h.hcp <= 11 and ctx.ok('2NT'):
        return '2NT', "10-11 HCP, invitational."
    for s in SUITS:
        if s not in (x, os_) and h.len[s] >= 6 and ctx.ok(f"2{s}"):
            return f"2{s}", f"6+ {SYM[s]}, to play."
    return 'Pass', "Happy in opener's suit."


#: 1♠-1NT-2♥ with four or more hearts: the 4-4 (or better) heart fit is
#: found, so responder raises hearts or passes, never 2NT (the user's call,
#: 2026-11-28, on a training board: P P P 1♠ P 1NT P 2♥ P 2NT, down two, on
#: ♠J6 ♥AK74 ♦K94 ♣9653 opposite ♠K8754 ♥QJT5 ♦A ♣Q42; "We have four
#: hearts, our options are pass, 3♥, 4♥"). Before, a 10-11 HCP responder
#: with fewer than three spades bid 2NT whatever its hearts, since only the
#: spade limit raise and the spade preference looked at a fit. On: 4♥ when
#: responder's judgement points and opener's minimum reach GAME_MAJOR, 3♥
#: (invitational) from HEART_FIT_INVITE judgement points, otherwise Pass.
#: HEART_FIT_INVITE None: always Pass below game. On by the user's pick,
#: 2026-11-30: 3 x 30,000 fresh deals +0.01/+0.05/+0.04 a board (t 0.8, 3.6,
#: 4.6); invite from 11 and always-pass measured the same within noise.
HEART_FIT_RAISE = True
HEART_FIT_INVITE: int | None = 10


def _heart_fit_raise(ctx: Ctx, lo: int) -> tuple:
    h = ctx.h
    if h.judge + lo >= GAME_MAJOR and ctx.ok('4H'):
        return '4H', TO_PLAY
    if HEART_FIT_INVITE is not None and h.judge >= HEART_FIT_INVITE and ctx.ok('3H'):
        return '3H', f"4+ {SYM['H']}, invitational."
    return 'Pass', f"4+ {SYM['H']}, no game."


def _after_forcing_rebid(ctx: Ctx, x: str, y: str, z: str) -> tuple:
    """Opener reversed or jump-shifted. Weak hands find the cheapest
    sensible spot; anything better goes to game."""
    h = ctx.h
    if h.judge >= 8 or level_of(ctx.seq[2]) == 3:
        if z in MAJORS and h.len[z] >= 4 and ctx.ok(f"4{z}"):
            return f"4{z}", TO_PLAY
        if x in MAJORS and h.len[x] >= 3 and ctx.ok(f"4{x}"):
            return f"4{x}", TO_PLAY
        if y in MAJORS and h.len[y] >= 6 and ctx.ok(f"4{y}"):
            return f"4{y}", TO_PLAY
        if ctx.ok('3NT'):
            return '3NT', TO_PLAY
        return continuation(ctx)
    if y in SUITS and h.len[y] >= 5:
        call = ctx.cheapest(y, 2)
        if call and level_of(call) <= 3:
            return call, f"5+ {SYM[y]}, weak."
    call = ctx.cheapest(x, 2)
    if call and h.len[x] >= 2 and level_of(call) <= 3:
        return call, f"Preference to {SYM[x]}."
    if ctx.ok('2NT'):
        return '2NT', "Weak, no fit."
    return continuation(ctx)


#: Responder's invitational raise of opener's minor after opener's new suit
#: (1m 1y 1z/2z 3m) promises four, and is read as four: a 1♦ opener may hold
#: four and a 1♣ opener three, so a three-card raise can be a 7-card fit (the
#: user's rule, 2026-11-28: 1♦ 1♥ 1♠ 3♦, "the 3♦ raise should promise 4").
#: With three, responder bids 2NT or gives preference. Fresh deals, head to
#: head (3 x 10,000): +0.03/-0.01/+0.00 a board, 62 auctions better, 46 worse.
MINOR_RAISE_FOUR = True
#: Opener over that raise, holding a singleton or void outside partner's suit:
#: 3NT is out (MINOR_NO_3NT), so opener judges five of the minor on
#: judgement points + MINOR_TRUMP_POINTS per trump past eight + SHORT_POINTS
#: (singleton 3, void 5), and bids it on MINOR_RAISE_GAME+, else passes.
#: The user's board: ♠KQJ9 ♥A94 ♦AQT85 ♣4 is 15 + 3 + 3 = 21, 5♦ +420.
#: Shortness counts only here, opposite four trumps (4-4, 5-4): in a 5-3 fit
#: the short hand is the long trump hand (the user, 2026-11-28). None: the
#: old rule (accept on 14, then MINOR_NO_3NT passes). On with the raise above:
#: +0.03/+0.00/+0.00; 5m bid on one deal in 30,000 (+450), at 18 also a -180.
MINOR_RAISE_GAME: int | None = 21
MINOR_TRUMP_POINTS = 3


def _minor_raise_four(seq: list[str], i: int) -> bool:
    """Is our call i the four-card invitational raise 1m 1y z 3m?"""
    if not MINOR_RAISE_FOUR or i != 3 or len(seq) < 4:
        return False
    x = strain_of(seq[0])
    y, z = strain_of(seq[1]), strain_of(seq[2])
    return (x in MINORS and level_of(seq[0]) == 1 and seq[3] == f"3{x}"
            and level_of(seq[1]) == 1 and y in SUITS and z in SUITS and z not in (x, y)
            and (level_of(seq[2]) == 1 or (level_of(seq[2]) == 2
                                           and SUITS.index(z) < SUITS.index(x))))


def _minor_raise_game(ctx: Ctx, x: str, y: str | None) -> tuple | None:
    """Opener over 1m 1y z 3m with shortness: five of the minor, or pass."""
    if MINOR_RAISE_GAME is None or not _minor_raise_four(ctx.seq, 3) or ctx.theirs:
        return None
    h = ctx.h
    short = [s for s in SUITS if s not in (x, y) and h.len[s] <= 1]
    if not short:
        return None
    pts = (h.judge + MINOR_TRUMP_POINTS * max(0, h.len[x] + 4 - 8)
           + max(SHORT_POINTS.get(h.len[s], 0) for s in short))
    if pts >= MINOR_RAISE_GAME and ctx.ok(f"5{x}"):
        return f"5{x}", TO_PLAY
    return 'Pass', "Declining the invitation."


#: Minor games the robots missed (the user, 2026-11-28: 28+ judgement points,
#: a 9+ card minor fit and a side singleton, where 5m made on 70% of the
#: deals and the robots bid it on 10%). Two rules, off by default:
#: MINOR_REBID_BAR: 1m 1y 2m, responder with four of the minor counts it as a
#: nine-card fit (the rebid shows six, read as five): judgement points + 3 a
#: trump past eight + 3 a side singleton / 5 a void. At the bar with opener's
#: minimum, 5m (3NT would meet the 8-card stop, which reads the rebid as
#: four); with opener's maximum, 3m
#: invitational. Before, it judged on the 3NT bar alone: ♠KJ72 ♥J76 ♦K4
#: ♣KQ74 passed 1♣ 1♠ 2♣ with 5♣ cold opposite ♠Q ♥AQ43 ♦QT9 ♣J9862.
#: MINOR_ACCEPT_BAR: opener with a side singleton or void, over partner's
#: invitational three of opener's minor, bids five on judgement points + 3 a
#: trump past five + the same shortness points at the bar; below it, as
#: before (3NT on 14, which MINOR_NO_3NT turns into a pass). ♠Q ♥QJ653
#: ♦KJT962 ♣A passed 1♦ 1♠ 2♦ 3♦, 5♦ took 13 tricks.
MINOR_REBID_BAR: int | None = None
#: The 8-card stop (`_our_minor_fit`) reads opener's 1m and 2m rebid as five.
MINOR_REBID_READ_FIVE = True
MINOR_ACCEPT_BAR: int | None = None
MINOR_SHORT_POINTS = (5, 3)          # a void, a singleton
MINOR_REBID_JUMP = True
MINOR_REBID_MIN_JP = 0             # responder's own floor for the fit count
#: Opener shows the shortness over the invitation (the user's OK, 2026-11-28):
#: over partner's invitational 3m in opener's minor, uncontested, opener with
#: MINOR_SHOW_MIN judgement points and a side singleton or void bids three of
#: that suit (below 3NT). Partner counts judgement points less its honours in
#: that suit, plus 3 a trump past three: 5m at MINOR_SHOW_ACCEPT, else 4m.
MINOR_SHOW_SHORT = False
MINOR_SHOW_MIN = 12
MINOR_SHOW_ACCEPT = 9


def _short_points(h: Hand, trump: str) -> int:
    return sum(MINOR_SHORT_POINTS[h.len[t]] for t in SUITS if t != trump and h.len[t] <= 1)


def _minor_rebid_fit(ctx: Ctx, x: str, lo: int, hi: int) -> tuple | None:
    h = ctx.h
    if MINOR_REBID_BAR is None or x not in MINORS or h.len[x] < 4 or h.judge < MINOR_REBID_MIN_JP:
        return None
    short = _short_points(h, x)
    mgp = h.judge + 3 * (h.len[x] + 5 - 8) + short
    if mgp + lo >= MINOR_REBID_BAR and MINOR_REBID_JUMP:
        return placed(ctx, (f"5{x}", TO_PLAY))
    if mgp + lo >= MINOR_REBID_BAR and ctx.ok(f"3{x}"):
        return f"3{x}", "Invitational."     # opener shows shortness or decides
    if mgp + hi >= MINOR_REBID_BAR and ctx.ok(f"3{x}"):
        return f"3{x}", "Invitational."
    return None


def _minor_short_show(ctx: Ctx, x: str, s: str) -> tuple | None:
    h = ctx.h
    if not MINOR_SHOW_SHORT or s != x or x not in MINORS or ctx.theirs or h.judge < MINOR_SHOW_MIN:
        return None
    if len(ctx.seq) != 4 or strain_of(ctx.seq[2]) not in SUITS or level_of(ctx.seq[2]) > 2 \
            or _game_forced(ctx.seq, ctx):
        return None
    for t in sorted((t for t in SUITS if t != x and h.len[t] <= 1), key=lambda t: h.len[t]):
        call = f"3{t}"
        if ctx.ok(call) and rank_of(call) < rank_of('3NT'):
            return call, f"Short {SYM[t]}: a singleton or void, game try."
    return None


def _minor_short_answer(ctx: Ctx) -> tuple | None:
    """1m ... 3m 3t: partner showed shortness in t. Game unless my values
    sit opposite it."""
    if not MINOR_SHOW_SHORT or ctx.theirs or len(ctx.seq) != 5 or ctx.i_am_opener():
        return None
    o = ctx.seq[2]
    if level_of(ctx.seq[0]) != 1 or strain_of(o) not in SUITS or level_of(o) > 2 \
            or _game_forced(ctx.seq[:4], ctx):
        return None                      # the show only follows 1m ... 3m, invitational
    if ctx.ours[-1][0] != ctx.pd or ctx.ours[-2][0] != ctx.me:
        return None
    x = strain_of(ctx.seq[0])
    mine, last = ctx.seq[-2], ctx.seq[-1]
    t = strain_of(last)
    if x not in MINORS or mine != f"3{x}" or level_of(last) != 3 or t not in SUITS or t == x:
        return None
    h = ctx.h
    working = h.judge - h.suit_judge(t) + 3 * max(0, h.len[x] - 3)
    call = f"5{x}" if working >= MINOR_SHOW_ACCEPT else f"4{x}"
    return (call, TO_PLAY) if ctx.ok(call) else None


def _minor_accept_short(ctx: Ctx, x: str, s: str) -> tuple | None:
    h = ctx.h
    if MINOR_ACCEPT_BAR is None or s != x or x not in MINORS:
        return None
    short = _short_points(h, x)
    if not short:
        return None
    if h.judge + 3 * max(0, h.len[x] - 5) + short >= MINOR_ACCEPT_BAR and ctx.ok(f"5{x}"):
        return f"5{x}", TO_PLAY
    return None


def opener_third(ctx: Ctx, x: str) -> tuple | None:
    seq = ctx.seq
    h = ctx.h
    hcp = h.judge
    r, o, last = seq[1], seq[2], seq[3]
    y = strain_of(r)
    if (x in MAJORS and r == f"2{x}" and o == _short_try(x) and last == _short_ask(x)
            and h.short(x)):
        s = h.short(x)[0]
        return _short_reply(x, s), _short_alert(s)
    if (TRY_FIVE_PASS and x in MAJORS and r == f"2{x}" and last == f"3{x}" and h.len[x] <= 5
            and (o == _short_try(x) or (level_of(o) == 3 and strain_of(o) in SUITS
                                        and strain_of(o) != x))):
        return 'Pass', "Partner declined the game try."
    if last in ('3NT', '6NT'):
        return 'Pass', "Partner placed the contract."
    if _five_five_shown(seq):
        return _five_five_answer(ctx)
    if o == '2NT' and last == '3C' and y in MAJORS and level_of(r) == 1:
        other = 'H' if y == 'S' else 'S'
        if h.len[y] >= 3:
            return f"3{y}", f"3+ {SYM[y]}."
        if other != x and h.len[other] >= 4 and ctx.ok(f"3{other}"):
            return f"3{other}", f"4+ {SYM[other]}, fewer than 3 {SYM[y]}."
        return '3NT', f"Fewer than 3 {SYM[y]}."
    if level_of(last) >= 4 and strain_of(last) in SUITS and not _is_splinter(x, last):
        if strain_of(last) in MINORS and last != f"4{x}":
            return None
        return 'Pass', "Partner placed the contract."
    if last == '2NT' and GF_NO_PASS and _forced_to_game(ctx):
        if x in MAJORS and h.len[x] >= 6 and ctx.ok(f"3{x}"):
            return f"3{x}", f"6+ {SYM[x]}. Game forcing."
        return continuation(ctx)
    if last == '2NT' and level_of(o) <= 2:
        if hcp >= 13:
            if x in MAJORS and h.len[x] >= 6:
                return f"4{x}", TO_PLAY
            return '3NT', TO_PLAY
        return 'Pass', "Minimum."
    if level_of(last) == 3 and strain_of(last) in SUITS and last != o \
            and not (GF_NO_PASS and _forced_to_game(ctx)):
        # Responder's three-level suit here is invitational: game needs a
        # little more than a minimum.
        s = strain_of(last)
        five = _minor_raise_game(ctx, x, y)
        if five:
            return five
        short = _minor_short_show(ctx, x, s) or _minor_accept_short(ctx, x, s)
        if short:
            return short
        if hcp >= 14 or (hcp >= 13 and level_of(o) == 2):
            if s in MAJORS:
                return f"4{s}", TO_PLAY
            return '3NT', TO_PLAY
        return 'Pass', "Declining the invitation."
    if (PREFER_OVER_2NT and x in MAJORS and last == f"2{x}" and level_of(r) == 1 and y in SUITS
            and level_of(o) == 2 and strain_of(o) in MINORS and PREFER_CONTINUE is not None
            and hcp >= PREFER_CONTINUE):
        # 1M-1y-2m-2M: the preference now holds the invitational hands too
        # (PREFER_OVER_2NT), so a maximum makes the try itself.
        if h.len[x] >= 6 and ctx.ok(f"3{x}"):
            return f"3{x}", f"6+ {SYM[x]}, maximum. Invitational."
        if ctx.ok('2NT'):
            return '2NT', "Maximum. Invitational."
    if last == '4NT' and o in ('1NT', '2NT'):
        lo, hi = opener_range(seq[:3])
        return ('6NT', TO_PLAY) if hcp >= hi - 1 else ('Pass', "Minimum, declining.")
    nmf = '2D' if x == 'C' else '2C'
    if o == '1NT' and last == nmf and y in MAJORS:
        if h.len[y] >= 3:
            return f"2{y}", f"3 {SYM[y]}."
        other = 'H' if y == 'S' else 'S'
        if h.len[other] >= 4 and ctx.ok(f"2{other}"):
            return f"2{other}", f"4 {SYM[other]}."
        return ('3NT', TO_PLAY) if h.hcp >= 13 else ('2NT', "11-12 HCP, no fit.")
    if (y in SUITS and strain_of(o) in SUITS and strain_of(last) in SUITS
            and len({x, y, strain_of(o), strain_of(last)}) == 4):
        w = strain_of(last)                                  # fourth suit forcing
        if h.len[y] >= 3:
            call = ctx.cheapest(y, 2)
            if call:
                return call, f"3+ {SYM[y]} support, game forcing."
        if h.len[x] >= 5:
            call = ctx.cheapest(x, 2)
            if call:
                return call, f"5+ {SYM[x]}. Game forcing."
        call = '2NT' if ctx.ok('2NT') else '3NT'
        if ctx.ok(call):
            return call, "Game forcing, no better bid."
    return None


#: Checkback over opener's 2NT rebid (the user's call, 2026-10-28, training
#: deal 1♦ 1♥ 2NT 3NT with ♠5432 ♥T9874): 3♣ asks for three-card support
#: for responder's major, or four of the other, before choosing game.
#: Fresh deals, head to head: +0.08 a board, t = +3.3.

#: Responder's rebid after new minor forcing and opener's answer (the user's
#: call, 2026-10-28, training deal 1♦ 1♠ 1NT 2♣ 2♥: ♠KT8654 ♥98 ♦Q ♣Q984
#: passed 2♥ on a 6-2 spade fit). Opener's answer denies three of responder's
#: major unless it raises, and 1NT promises two, so a 6-card major is an
#: 8-card fit; a raise of opener's other major is a 4-4 fit. Each is judged
#: on the fit like any other: game, an invitation, or the cheapest to play.
#: Opener answers at the two level whatever the strength (the user's call,
#: 2026-10-28: 2♥ with three, not a jump to 3♥ on 13-14), leaving responder
#: room to invite. Fresh deals, head to head: +0.03 a board, t = +1.6.
#: Opener accepts responder's invitation after NMF with this many judgement points.
NMF_ACCEPT = 14


def _after_nmf(ctx: Ctx, x: str) -> tuple | None:
    seq = ctx.seq
    h = ctx.h
    if len(seq) < 5 or seq[2] != '1NT':
        return None
    y = strain_of(seq[1])
    nmf = '2D' if x == 'C' else '2C'
    if y not in MAJORS or seq[3] != nmf:
        return None
    ans = seq[4]
    other = 'H' if y == 'S' else 'S'
    if len(seq) == 6:                                    # opener, over responder's rebid
        last = seq[5]
        if last in (f"3{y}", f"3{other}") and ans in (f"2{y}", f"2{other}", '2NT'):
            s = strain_of(last)
            return (f"4{s}", TO_PLAY) if h.judge >= NMF_ACCEPT else \
                ('Pass', "Declining the invitation.")
        return None
    hcp = h.judge
    if ans == f"2{y}":                                   # three-card support
        fit = hcp + _fit_bonus(h, y, 3)
        if fit + 11 >= GAME_MAJOR and ctx.ok(f"4{y}"):
            return f"4{y}", TO_PLAY
        if fit + 14 >= GAME_MAJOR and ctx.ok(f"3{y}"):
            return f"3{y}", f"5+ {SYM[y]}, invitational."
        return 'Pass', "No game."
    if ans == f"2{other}" and h.len[other] >= 4:         # a 4-4 fit
        fit = hcp + _fit_bonus(h, other, 4)
        if fit + 11 >= GAME_MAJOR:
            return f"4{other}", TO_PLAY
        if fit + 14 >= GAME_MAJOR:
            return f"3{other}", "4 " + SYM[other] + ", invitational."
        return 'Pass', "No game."
    if ans in (f"2{other}", '2NT', '3NT') and h.len[y] >= 6:   # 6+ opposite two
        lo, hi = (13, 14) if ans == '3NT' else ((11, 12) if ans == '2NT' else (11, 14))
        fit = hcp + _fit_bonus(h, y, 2)
        if fit + lo >= GAME_MAJOR and ctx.ok(f"4{y}"):
            return f"4{y}", TO_PLAY
        if ans == '3NT':
            return 'Pass', "Partner placed the contract."
        if fit + hi >= GAME_MAJOR and ctx.ok(f"3{y}"):
            return f"3{y}", f"6+ {SYM[y]}, invitational."
        call = ctx.cheapest(y, 2)
        if call and level_of(call) <= 3:
            return call, f"6+ {SYM[y]}, to play."
    return None


# ── Strong 2C ─────────────────────────────────────────────────────────────────

def strong_two(ctx: Ctx) -> tuple:
    seq = ctx.seq
    h = ctx.h
    n = len(seq)
    if n == 1:
        for s in ('S', 'H', 'D', 'C'):
            call = f"2{s}" if s in MAJORS else f"3{s}"
            if h.hcp >= 8 and h.len[s] >= 5 and h.good_suit(s) and ctx.ok(call):
                return call, f"5+ {SYM[s]}, 8+ HCP. Positive."
        if h.hcp >= 8 and h.balanced:
            return '2NT', "8+ HCP, balanced. Positive."
        return '2D', "Waiting. Artificial."
    if n == 2:
        if seq[1] == '2D':
            if h.balanced and NT_AFTER_2C[0] <= h.hcp <= NT_AFTER_2C[1]:
                return '2NT', "22-24 HCP, balanced."
            if h.balanced and h.hcp >= 25:
                return '3NT', "25+ HCP, balanced."
            s = h.longest()
            call = ctx.cheapest(s, 2)
            return call, f"4+ {SYM[s]}. Game forcing."
        return continuation(ctx)
    if seq[1] == '2D' and seq[2] == '2NT':
        return notrump(ctx, 2)
    if seq[1] == '2D' and seq[2] == '3NT' and n == 3:
        if ctx.h.judge >= 8:
            return '6NT', TO_PLAY
        return 'Pass', "Partner placed the contract."
    if n == 3 and seq[1] == '2D':
        s = strain_of(seq[2])
        if s in SUITS and h.len[s] >= 3:
            if h.judge >= 5:
                call = ctx.cheapest(s, 3)
                if call and level_of(call) == 3:
                    return call, f"3+ {SYM[s]} support, some values."
            if ctx.ok(f"4{s}") and s in MAJORS:
                return f"4{s}", f"3+ {SYM[s]} support, weak."
    return continuation(ctx)


# ── Weak twos and pre-empts ───────────────────────────────────────────────────

#: Partner's fourth-seat two-bid is sound, not a pre-empt (the user, 2026-11-28:
#: P P P 2♥ P, South's 3♥ read "Pre-emptive raise: a jump raise on a weak
#: hand"). `preempt` raised any two-bid to 3M on three trumps and up to 15
#: judgement points, reading only that partner had opened at the two level.
#: The whole auction says otherwise: everyone passed first, so there is no
#: one left to pre-empt, partner has FOURTH_SEAT points, and I am a passed
#: hand. 3M is an invitation, judged on the fit like any other; 4M is game;
#: and the opener accepts on FOURTH_SEAT_ACCEPT judgement points, plus one
#: FIT_POINTS for each trump past the six shown. False: the old raise.
FOURTH_SEAT_RAISE = True
FOURTH_SEAT_ACCEPT = 13
FOURTH_SEAT_PASS_ALERT = "Not enough for game opposite a fourth-seat two-bid."
#: ...and wherever `continuation` judges the level later (they compete, say),
#: partner's fourth-seat two-bid counts FOURTH_SEAT[0] points, not a weak
#: two's 5. False: the old floor.
FOURTH_SEAT_FLOOR = True


def _fourth_seat_two(ctx: Ctx) -> bool:
    """Was our two-level suit opening made after three passes?"""
    first = next(i for i, (_, c) in enumerate(ctx.calls) if c != 'Pass')
    return first == 3 and level_of(ctx.calls[first][1]) == 2


#: ...and over their two-level bid, a passed partner with four trumps
#: competes to three of the suit (seed 9M deal 894: P P P 2♦ P P (X) P (2♥),
#: South passed on ♠43 ♥Q63 ♦A642 ♣A986, -140, when 3♦ made 11 tricks;
#: ten trumps, the three level). False: pass as before.
FOURTH_SEAT_COMPETE = True


def _fourth_seat_compete(ctx: Ctx) -> tuple | None:
    if not FOURTH_SEAT_COMPETE or ctx.i_am_opener() or ctx.mine() or not _fourth_seat_two(ctx):
        return None
    x = strain_of(ctx.seq[0])
    hb = ctx.auction.highest_bid
    if len(ctx.seq) != 1 or x not in SUITS or not hb or hb[2] in (ctx.me, ctx.pd) or hb[0] != 2:
        return None
    call = ctx.cheapest(x, 3)
    if ctx.h.len[x] >= 4 and call and level_of(call) == 3:
        return call, f"4+ {SYM[x]}, competing."
    return None


def _fourth_seat_raise(ctx: Ctx, x: str) -> tuple:
    """A passed hand over partner's sound fourth-seat 2M: game, invite, or pass."""
    h = ctx.h
    if h.len[x] >= 3:
        fit = h.judge + _fit_bonus(h, x, 6)
        if fit + FOURTH_SEAT[0] >= GAME_MAJOR and ctx.ok(f"4{x}"):
            return f"4{x}", TO_PLAY
        if fit + FOURTH_SEAT[1] >= GAME_MAJOR and ctx.ok(f"3{x}"):
            return f"3{x}", f"3+ {SYM[x]}, invitational."
    return 'Pass', FOURTH_SEAT_PASS_ALERT


def preempt(ctx: Ctx) -> tuple:
    seq = ctx.seq
    h = ctx.h
    x = strain_of(seq[0])
    fourth = FOURTH_SEAT_RAISE and x in MAJORS and _fourth_seat_two(ctx)
    if fourth and len(seq) == 1:
        return _fourth_seat_raise(ctx, x)
    if fourth and len(seq) == 2 and seq[1] == f"3{x}" and ctx.i_am_opener():
        value = h.judge + FIT_POINTS * max(0, h.len[x] - 6)
        if value >= FOURTH_SEAT_ACCEPT and ctx.ok(f"4{x}"):
            return f"4{x}", TO_PLAY
        return 'Pass', "Declining the invitation."
    if len(seq) == 1:
        if x in MAJORS and h.len[x] >= 2 and h.judge >= 16 and ctx.ok(f"4{x}"):
            return f"4{x}", TO_PLAY
        if x in MAJORS and h.len[x] >= 3 and h.judge <= 15:
            call = ctx.cheapest(x, 3)
            if call and level_of(call) == 3 and level_of(seq[0]) == 2:
                return call, f"3+ {SYM[x]}, pre-emptive raise."
        if h.judge >= 16 and h.balanced and ctx.ok('3NT'):
            return '3NT', TO_PLAY
        return 'Pass', "Nothing to add."
    return continuation(ctx)


# ── Notrump systems ───────────────────────────────────────────────────────────

def _nt_range(seq: list[str], start: int) -> tuple[int, int]:
    if start == 2:
        return NT_AFTER_2C
    return NT1 if seq[start] == '1NT' else NT2


#: 1NT 2D 2H (X) P P back to the opener: it ran responder's second rule and
#: bid 3NT "5 hearts, choice of games" with three of them.
OPENER_NOT_RESPONDER = True


def notrump(ctx: Ctx, start: int) -> tuple:
    """1NT, 2NT and 2C-2D-2NT: Stayman with Smolen, Jacoby and Texas
    transfers, minor suit Stayman, minor transfers (over 1NT), shortness
    bids, Gerber, quantitative 4NT."""
    seq = ctx.seq[start:]
    n = len(seq)
    base = level_of(seq[0])
    lo, hi = NT_OVERCALL if ctx.nt_overcall else _nt_range(ctx.seq, start)
    if n == 1:
        if ctx.me == ctx.opener:
            # The notrump bidder again, partner silent: Stayman and transfers
            # are responder's alone (the user, 2026-10-28).
            return 'Pass', "Partner left it in."
        return _nt_response(ctx, base, lo, hi)
    if n == 2:
        return _nt_opener_answer(ctx, base, seq[1], lo, hi)
    if n == 3:
        if OPENER_NOT_RESPONDER and ctx.me == ctx.opener:
            # Responder passed (over their double, say) and it is back to the
            # notrump bidder: responder's second call is not mine to make.
            return 'Pass', "Partner left it in."
        return _nt_responder_second(ctx, base, seq, lo, hi)
    if n == 4:
        return _nt_opener_third(ctx, base, seq, lo, hi)
    return continuation(ctx)


def _nt_codes(base: int) -> dict:
    if base == 1:
        return {'stayman': '2C', 'to_h': '2D', 'to_s': '2H', 'mss': '2S',
                'to_c': '2NT', 'to_d': '3C'}
    return {'stayman': '3C', 'to_h': '3D', 'to_s': '3H', 'mss': '3S',
            'to_c': None, 'to_d': None}


def _nt_response(ctx: Ctx, base: int, lo: int, hi: int) -> tuple:
    h = ctx.h
    hcp = h.judge
    code = _nt_codes(base)
    m4 = [s for s in MAJORS if h.len[s] == 4]
    m5 = [s for s in MAJORS if h.len[s] >= 5]
    if hcp + lo >= SLAM:
        if m5 and h.len[h.longest(MAJORS)] >= 6:
            s = h.longest(MAJORS)
            texas = '4D' if s == 'H' else '4H'
            if ctx.ok(texas):
                return texas, f"Texas: 6+ {SYM[s]}. Artificial."
        if hcp + lo >= GRAND and ctx.ok('4C'):
            return '4C', "Gerber: asks for aces. Artificial."
        return '6NT', TO_PLAY
    if hcp + hi >= SLAM and not m5 and ctx.ok('4NT'):
        return '4NT', "Quantitative: invites 6NT."
    if hcp + lo >= NT_GAME:
        if _smolen_shape(h):
            # 5-4 in the majors: Stayman, then Smolen if partner denies one.
            return code['stayman'], "Stayman: asks for a 4-card major. Artificial."
        if m5:
            s = h.longest(MAJORS)
            if h.len[s] >= 6:
                texas = '4D' if s == 'H' else '4H'
                return texas, f"Texas: 6+ {SYM[s]}. Artificial."
            call = code['to_h'] if s == 'H' else code['to_s']
            return call, f"Transfer: 5+ {SYM[s]}. Artificial."
        if m4 and h.shape != [4, 3, 3, 3]:
            return code['stayman'], "Stayman: asks for a 4-card major. Artificial."
        minors5 = [m for m in MINORS if h.len[m] >= 5]
        if (minors5 and all(h.len[m] >= 4 for m in MINORS) and not h.balanced
                and ctx.ok(code['mss'])):
            return code['mss'], "Minor Stayman: 5-4+ minors, game forcing. Artificial."
        short = h.short()
        if (base == 1 and short and not m5 and h.shape[0] <= 5
                and all(h.len[s] >= 4 for s in SUITS if s != short[0])):
            s = short[0]
            call = f"3{s}"
            if s != 'C' and ctx.ok(call):
                return call, f"Short {SYM[s]}, 4+ in the others, game forcing."
        return '3NT', TO_PLAY
    if hcp + hi >= NT_GAME and base == 1:
        if m5:
            s = h.longest(MAJORS)
            call = code['to_h'] if s == 'H' else code['to_s']
            return call, f"Transfer: 5+ {SYM[s]}. Artificial."
        return code['stayman'], "Stayman: asks for a 4-card major. Artificial."
    if m5:
        s = h.longest(MAJORS)
        call = code['to_h'] if s == 'H' else code['to_s']
        return call, f"Transfer: 5+ {SYM[s]}. Artificial."
    if base == 1 and h.len['C'] >= 6:
        return code['to_c'], f"Transfer: 6+ {SYM['C']}. Artificial."
    if base == 1 and h.len['D'] >= 6:
        return code['to_d'], f"Transfer: 6+ {SYM['D']}. Artificial."
    return 'Pass', "No game."


#: Smolen over 1NT and 2NT (the user, 2026-11-01): with 5-4 in the majors and
#: game values, Stayman, then over the denial a jump in the four-card major
#: shows five of the other. False: such hands transfer, as before.
SMOLEN = True


def _smolen_shape(h: Hand) -> tuple[str, str] | None:
    """(five, four) for exactly 5-4 in the majors, else None. Smolen's hand:
    5-5 transfers to spades, and a six-card major transfers or uses Texas."""
    if not SMOLEN:
        return None
    if h.len['S'] == 5 and h.len['H'] == 4:
        return 'S', 'H'
    if h.len['H'] == 5 and h.len['S'] == 4:
        return 'H', 'S'
    return None


def _smolen(seq: list[str], start: int) -> str | None:
    """The five-card major responder's Smolen jump shows: after 1NT-2♣-2♦ or
    2NT-3♣-3♦ (2♣-2♦-2NT too), 3♥ shows 4♥ and 5♠, 3♠ 4♠ and 5♥. None
    when call start + 3 isn't Smolen."""
    if not SMOLEN or len(seq) < start + 4:
        return None
    base = level_of(seq[start])
    code = _nt_codes(base)
    lvl = 2 if base == 1 else 3
    if seq[start + 1] != code['stayman'] or seq[start + 2] != f"{lvl}D":
        return None
    return {'3H': 'S', '3S': 'H'}.get(seq[start + 3])


def _nt_opener_answer(ctx: Ctx, base: int, r: str, lo: int, hi: int) -> tuple:
    h = ctx.h
    code = _nt_codes(base)
    lvl = 2 if base == 1 else 3
    if r == code['stayman']:
        if h.len['H'] >= 4:
            return f"{lvl}H", f"4+ {SYM['H']}."
        if h.len['S'] >= 4:
            return f"{lvl}S", f"4+ {SYM['S']}, fewer than 4 {SYM['H']}."
        return f"{lvl}D", "No 4-card major. Artificial."
    for key, s in (('to_h', 'H'), ('to_s', 'S')):
        if r == code[key]:
            if base == 1 and h.len[s] >= 4 and h.judge >= hi:
                return f"3{s}", f"4+ {SYM[s]}, maximum. Super-accept."
            return f"{lvl}{s}", f"Completing the transfer to {SYM[s]}."
    if r == code['to_c'] and r:
        return '3C', f"Completing the transfer to {SYM['C']}."
    if r == code['to_d'] and r:
        return '3D', f"Completing the transfer to {SYM['D']}."
    if r == code['mss']:
        minors = [m for m in MINORS if h.len[m] >= 4]
        if minors:
            m = max(minors, key=lambda s: (h.len[s], SUITS.index(s)))
            return ctx.cheapest(m, 3), f"4+ {SYM[m]}."
        return ('2NT' if ctx.ok('2NT') else '3NT'), "No 4-card minor."
    if r in ('4D', '4H'):
        s = 'H' if r == '4D' else 'S'
        return f"4{s}", f"Completing the transfer to {SYM[s]}."
    if r == '4C':
        return _gerber_answer(ctx)
    if r == '4NT':
        if h.judge >= hi:
            return '6NT', TO_PLAY
        return 'Pass', "Minimum, declining."
    if base == 1 and r in ('3D', '3H', '3S'):
        s = strain_of(r)
        if h.stopper(s):
            return '3NT', TO_PLAY
        for m in MAJORS:
            if m != s and h.len[m] >= 4 and ctx.ok(f"4{m}"):
                return f"4{m}", TO_PLAY
        m = h.longest(tuple(x for x in MINORS if x != s))
        call = ctx.cheapest(m, 4)
        if call and level_of(call) <= 5:
            return call, natural(m)
        return '3NT', TO_PLAY
    return 'Pass', "Partner placed the contract."


#: 1NT-2♣-2♥-3NT (2NT-3♣-3♥-3NT too): responder's Stayman was for the other
#: major, so 3NT shows four spades, and the opener with four of them corrects
#: to 4♠ (the user, 2026-11-17). Over 2♠ it shows four hearts, which the
#: opener has denied. False: 3NT says "To play" and the opener passes.
STAYMAN_3NT_OTHER_MAJOR = True


#: After a Jacoby transfer a responder with six or more of the major bids it
#: (4M with game values, 3M invitational); it never says "5" or offers 3NT.
SIX_CARD_TRANSFER_REBID = True


def _nt_responder_second(ctx: Ctx, base: int, seq: list[str], lo: int, hi: int) -> tuple:
    h = ctx.h
    hcp = h.judge
    code = _nt_codes(base)
    r, o = seq[1], seq[2]
    if r == code['stayman']:
        s = strain_of(o)
        if s in MAJORS and h.len[s] >= 4:
            if hcp + lo >= GAME_MAJOR:
                return placed(ctx, (f"4{s}", TO_PLAY))
            return placed(ctx, (f"3{s}", "Invitational."))
        if hcp + lo >= NT_GAME:
            smolen = _smolen_shape(h)
            # Over the denial only: a human's 4♦ answer isn't one (2NT 3♣ 4♦).
            if smolen and o == f"{level_of(r)}D" and ctx.ok(f"3{smolen[1]}"):
                five, four = smolen
                return f"3{four}", (f"Smolen: 5 {SYM[five]}, 4 {SYM[four]}, "
                                    "game forcing. Artificial.")
            m5 = [m for m in MAJORS if h.len[m] >= 5]
            if m5 and strain_of(o) in MAJORS and o != '2S' and ctx.ok(f"3{m5[0]}"):
                return f"3{m5[0]}", f"5+ {SYM[m5[0]]}, game forcing."
            if STAYMAN_3NT_OTHER_MAJOR and s in MAJORS:
                # Stayman then 3NT over a major: the other major is the
                # reason for Stayman (the user, 2026-11-17).
                other = 'S' if s == 'H' else 'H'
                return placed(ctx, ('3NT', f"4 {SYM[other]}, fewer than 4 {SYM[s]}. To play."))
            return placed(ctx, ('3NT', TO_PLAY))
        if ctx.ok('2NT'):
            return '2NT', "Invitational."
        return 'Pass', "No game."
    for key, s in (('to_h', 'H'), ('to_s', 'S')):
        if r == code[key]:
            if o == f"3{s}" and base == 1:                     # super-accept
                return (f"4{s}", TO_PLAY) if hcp >= 4 else ('Pass', "Weak.")
            if hcp + lo >= SLAM and ctx.ok('4NT'):
                return '4NT', "Quantitative: invites 6NT."
            if SIX_CARD_TRANSFER_REBID and h.len[s] >= 6:
                # Six or more: no "5" in the alert and no notrump with a
                # known fit; game or an invitation in the suit itself.
                if hcp + lo >= NT_GAME:
                    return placed(ctx, (f"4{s}", TO_PLAY))
                if hcp + hi >= NT_GAME and ctx.ok(f"3{s}"):
                    return f"3{s}", f"6+ {SYM[s]}, invitational."
                return 'Pass', "Weak."
            if hcp + lo >= NT_GAME:
                return placed(ctx, ('3NT', f"5 {SYM[s]}, choice of games."))
            if hcp + hi >= NT_GAME and ctx.ok('2NT'):
                return '2NT', f"5 {SYM[s]}, invitational."
            return 'Pass', "Weak."
    if r in ('4D', '4H') and o in ('4H', '4S'):
        s = strain_of(o)
        if hcp + lo >= SLAM and ctx.ok('4NT'):
            return '4NT', f"Keycard Blackwood for {SYM[s]}. Artificial."
        return 'Pass', "Partner placed the contract."
    if r == code['mss']:
        m = strain_of(o)
        if m in MINORS and hcp + lo >= 29 and ctx.ok(f"5{m}"):
            return f"5{m}", TO_PLAY
        if ctx.ok('3NT'):
            return '3NT', TO_PLAY
        return 'Pass', "Partner placed the contract."
    return 'Pass', "Partner placed the contract."


def _nt_opener_third(ctx: Ctx, base: int, seq: list[str], lo: int, hi: int) -> tuple:
    h = ctx.h
    code = _nt_codes(base)
    r, last = seq[1], seq[3]
    # `target` (strain_of(seq[2])) is a major only when opener completed the
    # transfer; after 1NT P 2♦ X opener may pass or redouble, and a person
    # may then bid on (USBC deal 08280: 1NT P 2♦ X XX P 3NT P crashed here).
    five = _smolen(seq, 0)
    if five:
        # Responder has five of the other major: game there with three of
        # it, so the notrump hand declares, else 3NT.
        if h.len[five] >= 3:
            return f"4{five}", f"3 {SYM[five]}, to play."
        return '3NT', f"Fewer than 3 {SYM[five]}, to play."
    if last == '2NT' or (last in ('3H', '3S') and r in (code['stayman'], code['to_h'], code['to_s'])
                         and strain_of(seq[2]) == strain_of(last)):
        if h.judge >= hi - 1:
            if last in ('3H', '3S'):
                return f"4{strain_of(last)}", TO_PLAY
            target = strain_of(seq[2])
            if r in (code['to_h'], code['to_s']) and target in MAJORS and h.len[target] >= 3:
                return f"4{target}", TO_PLAY
            return '3NT', TO_PLAY
        if r in (code['to_h'], code['to_s']):
            target = strain_of(seq[2])
            if target in MAJORS and h.len[target] >= 3 and ctx.ok(f"3{target}"):
                return f"3{target}", "Minimum, 3-card support."
        return 'Pass', "Minimum, declining."
    if last == '3NT' and r in (code['to_h'], code['to_s']):
        target = strain_of(seq[2])
        if target in MAJORS and h.len[target] >= 3:
            return f"4{target}", TO_PLAY
        return 'Pass', "Partner placed the contract."
    if (STAYMAN_3NT_OTHER_MAJOR and last == '3NT' and r == code['stayman']
            and strain_of(seq[2]) in MAJORS):
        other = 'S' if strain_of(seq[2]) == 'H' else 'H'
        if h.len[other] >= 4 and ctx.ok(f"4{other}"):
            return f"4{other}", f"4+ {SYM[other]}, to play."
        return 'Pass', f"Fewer than 4 {SYM[other]}, to play."
    if last == '4NT':
        return ('6NT', TO_PLAY) if h.judge >= hi else ('Pass', "Minimum, declining.")
    if r == code['stayman'] and level_of(last) == 3 and strain_of(last) in MAJORS:
        s = strain_of(last)
        if h.len[s] >= 3 and ctx.ok(f"4{s}"):
            return f"4{s}", TO_PLAY
        return '3NT', TO_PLAY
    return 'Pass', "Partner placed the contract."


# ── Slam conventions ──────────────────────────────────────────────────────────

#: Our calls are read with the opponents' bids in view (the user, 2026-12-01:
#: "I don't get why we ever ignore the opponents"). `Ctx.seq` is our side's
#: bids only, so the readers of what partner showed (`shown_suit`,
#: `_shown_lengths`, `agreed_trump`) read every auction as uncontested:
#: 1♥ (2NT) 3♠ (X) was "1♥ 3♠", a splinter, and North counted partner for
#: four hearts and passed 3♠ doubled holding seven (seed 9M deal 935, -1,100).
#: With this on, (a) a bid of a suit the opponents showed first is a cuebid
#: and shows no suit; (b) once they have bid over our opening, the
#: conventions built for silent opponents (splinter, Jacoby 2NT and its
#: rebids, fourth suit forcing) are off and those calls are natural; (c)
#: their cuebid of a suit our side showed is not their suit (`_their_suits`),
#: and a two-suiter's own cuebid is not its suit (`_cuebid_raise_reply`).
#: Notrump systems keep their own contested handling. False: the old reading.
INTERFERENCE_READ = True


def _side_shows(calls: list, k: int, shown: dict) -> set:
    """The suits call k shows, read from the whole auction before it: `shown`
    maps each side (0 for the side of calls[0][0]'s partnership, by seat) to
    the suits it has shown so far."""
    who, call = calls[k]
    s = strain_of(call)
    side = (who, PARTNERS[who])
    bids = [j for j, (_, c) in enumerate(calls[:k]) if parse_bid(c)]
    if call == '2NT' and len(bids) == 1 and calls[bids[0]][0] not in side \
            and level_of(calls[bids[0]][1]) == 1 and strain_of(calls[bids[0]][1]) in SUITS \
            and k in (bids[0] + 1, bids[0] + 3):
        o = strain_of(calls[bids[0]][1])
        return set([x for x in SUITS if x != o][:2])   # the unusual 2NT
    if s not in SUITS:
        return set()
    if not any(calls[j][0] not in side for j in bids):
        # Our auction is uncontested so far: the system reads it.
        seq = [calls[j][1] for j in bids] + [call]
        t = shown_suit(seq, len(seq) - 1)
        return {t} if t else set()
    f = bids[0]
    opener, opening = calls[f]
    if opener not in side and len(bids) == 1 and (k == f + 1 or k == f + 3) and parse_bid(opening) and level_of(opening) == 1:
        their = strain_of(opening)
        if call == f"2{their}" and their in SUITS:     # Michaels
            return {'H', 'S'} if their in MINORS else {'S' if their == 'H' else 'H'}
    mine = shown[who in (calls[0][0], PARTNERS[calls[0][0]])]
    theirs = shown[who not in (calls[0][0], PARTNERS[calls[0][0]])]
    if s in theirs and s not in mine:
        return set()                                   # a cuebid
    return {s}


def auction_contest(calls: list, me: str) -> tuple:
    """(cut, cues, theirs) for my side: `cut` the index in our bids (`Ctx.seq`)
    of the first one made after the opponents bid over our opening, or None;
    `cues` maps the indices of our bids that are cuebids of their suits to
    the suit the cuebid raises (partner's last natural suit: 1♥ (2♣) 3♣ is a
    heart raise), or None when partner has shown none; `theirs`
    a pair (drop, add) for `_their_suits`: the strains their bids named only
    as cuebids of our suits, and the suits their two-suiters showed."""
    side = (me, PARTNERS[me])
    shown = {True: set(), False: set()}
    first_side = (calls[0][0], PARTNERS[calls[0][0]]) if calls else side
    cut, n, they_bid, we_opened = None, 0, False, None
    cue_strains, natural_strains, two_suits = set(), set(), set()
    cues, last = {}, {}
    for k, (w, c) in enumerate(calls):
        if c == 'Pass':
            continue
        if we_opened is None and parse_bid(c):
            we_opened = w in side
        t = _side_shows(calls, k, shown)
        if w not in side:
            s = strain_of(c)
            if s in SUITS and not t and s in shown[me in first_side]:
                cue_strains.add(s)
            elif s in t:
                natural_strains.add(s)
            if _is_two_suiter_call(calls, k):
                two_suits |= t
        shown[w in first_side] |= t
        if strain_of(c) in t:
            last[w] = strain_of(c)
        elif len(t) == 1:
            last[w] = next(iter(t))
        if w in side:
            if strain_of(c) in SUITS and not t and strain_of(c) in shown[w not in first_side] \
                    and they_bid:
                cues[n] = last.get(PARTNERS[w])
            if cut is None and they_bid and we_opened and n >= 1:
                cut = n
            n += 1
        elif parse_bid(c):
            they_bid = True
    drop = tuple(x for x in SUITS if x in cue_strains and x not in natural_strains)
    add = tuple(x for x in SUITS if x in two_suits)
    return cut, cues, (drop, add)


def _is_two_suiter_call(calls: list, k: int) -> bool:
    """Is call k a Michaels cuebid or an unusual 2NT straight over (or in the
    pass-out seat after) the other side's one-level suit opening?"""
    who, call = calls[k]
    bids = [j for j, (_, c) in enumerate(calls[:k]) if parse_bid(c)]
    if len(bids) != 1 or calls[bids[0]][0] in (who, PARTNERS[who]) \
            or k not in (bids[0] + 1, bids[0] + 3):
        return False
    opening = calls[bids[0]][1]
    their = strain_of(opening)
    return level_of(opening) == 1 and their in SUITS and call in ('2NT', f"2{their}")


def shown_suit(seq: list[str], i: int, natural: bool = False,
               contest: tuple | None = None) -> str | None:
    """The suit call i of our side SHOWS, or None for an artificial call or
    notrump. Support-showing conventions show partner's suit. `contest`
    (`auction_contest`) puts the opponents' bids in view."""
    call = seq[i]
    s = strain_of(call)
    if contest and i in contest[1]:
        return contest[1][i]                 # their suit: a cuebid, raising partner's
    after = bool(contest) and contest[0] is not None and i >= contest[0]
    if s is None or s == 'NT':
        if i == 1 and call == '2NT' and strain_of(seq[0]) in MAJORS \
                and level_of(seq[0]) == 1 and not natural and not after:
            return strain_of(seq[0])                         # Jacoby
        return None
    first = seq[0]
    strong = first == '2C' and not natural
    # Systems on after 2♣ 2♦ 2NT only: after a positive answer (2♣ 2♥ 2NT, the
    # game-forcing 2NT of GF_2NT) responder's three-level bids are natural.
    if first in ('1NT', '2NT') or (strong and len(seq) > 2 and seq[1] == '2D'
                                   and seq[2] == '2NT'):
        start = 0 if first in ('1NT', '2NT') else 2
        base = level_of(seq[start])
        code = _nt_codes(base)
        if i == start + 1:
            if call == code['stayman'] or call == code['mss'] or call == '4C':
                return None
            if call == code['to_h'] or call == '4D':
                return 'H'
            if call == code['to_s'] or call == '4H':
                return 'S'
            if call in (code['to_c'], code['to_d']):
                return 'C' if call == code['to_c'] else 'D'
            if base == 1 and call in ('3D', '3H', '3S'):
                return None
        if i == start + 3 and _smolen(seq, start):
            return _smolen(seq, start)                       # the five-card major
        if i == start + 2 and seq[start + 1] in (code['stayman'], code['mss']):
            return None if call in ('2D', '3D') and seq[start + 1] == code['stayman'] else s
        if i < start:
            return None
    if strong and i == 0:
        return None
    if strong and i == 1 and call == '2D':
        return None
    if i == 1 and level_of(first) == 1 and strain_of(first) in MAJORS:
        x = strain_of(first)
        if _is_splinter(x, call) and not after:
            return x
    if i == 2 and seq[1] == '2NT' and strain_of(first) in MAJORS and level_of(first) == 1 \
            and not natural and not (contest and contest[0] is not None and contest[0] <= 1):
        return None                                          # Jacoby rebids
    if i == 3 and len(seq) > 3 and len({strain_of(c) for c in seq[:4]} & set(SUITS)) == 4 \
            and not after:
        return None                                          # fourth suit forcing
    return s


def agreed_trump(seq: list[str], natural: bool = False,
                 contest: tuple | None = None) -> str | None:
    """The suit both partners have shown, latest first."""
    shown = {0: set(), 1: set()}
    agreed = None
    for i in range(len(seq)):
        s = shown_suit(seq, i, natural, contest)
        if s is None:
            continue
        side = i % 2
        if s in shown[1 - side]:
            agreed = s
        shown[side].add(s)
    return agreed


def answer_ask(ctx: Ctx) -> tuple | None:
    """Partner asked: keycards (RKCB 0314), aces (Gerber), the trump queen,
    or kings. DOPI when they interfere over 4NT."""
    seq = ctx.seq
    if len(seq) < 2 or ctx.ours[-1][0] != ctx.pd:
        return None
    h = ctx.h
    last = seq[-1]
    prior = seq[:-1]
    trump = agreed_trump(prior, ctx.natural, ctx.contest)
    if last == '4NT' and trump and not _quantitative(prior):
        interfered = ctx.calls and ctx.calls[-1][0] not in (ctx.me, ctx.pd) \
            and ctx.calls[-1][1] != 'Pass'
        keys = h.keycards(trump)
        if interfered:
            if keys % 3 == 0 and ctx.ok('X'):
                return 'X', "DOPI: 0 or 3 keycards."
            if keys % 3 == 1:
                return 'Pass', "DOPI: 1 or 4 keycards."
            call = ctx.cheapest(trump, 5)
            if call:
                return call, "DOPI: 2 or 5 keycards."
            return 'Pass', "DOPI: no room."
        voids = [s for s in SUITS if s != trump and h.len[s] == 0]
        if voids and keys in (2, 4) and ctx.ok('5NT'):
            return '5NT', "Even keycards and a void. Artificial."
        if voids and keys in (1, 3):
            v = voids[0]
            call = f"6{v}" if rank_of(f"6{v}") < rank_of(f"6{trump}") else f"6{trump}"
            if ctx.ok(call):
                return call, "Odd keycards and a void. Artificial."
        if keys in (0, 3):
            return '5C', "0 or 3 keycards. Artificial."
        if keys in (1, 4):
            return '5D', "1 or 4 keycards. Artificial."
        if h.has(trump, 'Q'):
            return '5S', "2 or 5 keycards, with the trump queen. Artificial."
        return '5H', "2 or 5 keycards, no trump queen. Artificial."
    if len(prior) >= 2 and prior[-1] in ('5C', '5D') and _asked_rkcb(prior[:-1], ctx.natural):
        trump = agreed_trump(prior[:-2], ctx.natural, ctx.contest)
        if trump and last == _queen_ask(prior[-1], trump):
            if h.has(trump, 'Q'):
                return '5NT', "Trump queen. Artificial."
            call = ctx.cheapest(trump, 5)
            if call:
                return call, "No trump queen."
            return 'Pass', "No trump queen."
    if (len(prior) >= 2 and last == '5NT' and _asked_rkcb(prior[:-1], ctx.natural)
            and prior[-1] in ('5C', '5D', '5H', '5S')):
        trump = agreed_trump(prior[:-2], ctx.natural, ctx.contest)
        if trump:
            for s in SUITS:
                call = f"6{s}"
                if (s != trump and h.has(s, 'K') and ctx.ok(call)
                        and rank_of(call) < rank_of(f"6{trump}")):
                    return call, f"King of {SYM[s]}."
            return f"6{trump}", "No side king to show."
    if last == '4C' and _is_gerber(prior) and (ctx.we_opened and not ctx.theirs or ctx.nt_overcall):
        return _gerber_answer(ctx)
    return None


def _quantitative(prior: list[str]) -> bool:
    """4NT straight over partner's notrump is quantitative."""
    return bool(prior) and prior[-1] in ('1NT', '2NT', '3NT') and \
        not any(strain_of(c) in SUITS for c in prior[-1:])


def _asked_rkcb(prior: list[str], natural: bool = False) -> bool:
    return bool(prior) and prior[-1] == '4NT' and agreed_trump(prior[:-1], natural) is not None \
        and not _quantitative(prior[:-1])


def _queen_ask(response: str, trump: str) -> str:
    order = ['5D', '5H', '5S'] if response == '5C' else ['5H', '5S']
    for call in order:
        if strain_of(call) != trump:
            return call
    return '5NT'


def _is_gerber(prior: list[str]) -> bool:
    return bool(prior) and prior[-1] in ('1NT', '2NT') and len(prior) in (1, 3)


def _gerber_answer(ctx: Ctx) -> tuple:
    aces = ctx.h.aces()
    if aces in (0, 4):
        return '4D', "0 or 4 aces. Artificial."
    return {1: ('4H', "1 ace. Artificial."), 2: ('4S', "2 aces. Artificial."),
            3: ('4NT', "3 aces.")}[aces]


def after_my_ask(ctx: Ctx) -> tuple | None:
    """I asked with 4NT or 4C; place the contract from the answer. When RHO
    bid over a keycard answer, the small slam if at most one keycard is
    missing and it is still biddable, else double; over any other answer the
    general branches decide over their bid."""
    seq = ctx.seq
    if len(seq) < 2 or ctx.ours[-1][0] != ctx.pd:
        return None
    contested = bool(level_of(ctx.calls[-1][1]))
    h = ctx.h
    last, prior = seq[-1], seq[:-1]
    my_ask = prior[-1] if prior else None
    if contested and not (my_ask == '4NT' and _asked_rkcb(prior, ctx.natural)):
        return None
    if my_ask == '4NT' and _asked_rkcb(prior, ctx.natural):
        trump = agreed_trump(prior[:-1], ctx.natural, ctx.contest)
        mine = h.keycards(trump)
        sets = {'5C': (0, 3), '5D': (1, 4), '5H': (2, 5), '5S': (2, 5),
                '5NT': (2, 4)}
        options = sets.get(last)
        if options is None and level_of(last) == 6:
            options = (1, 3)
        if options is None:
            return None
        theirs = options[1] if mine + options[1] <= 5 and mine <= 1 else options[0]
        missing = 5 - mine - theirs
        queen = h.has(trump, 'Q') or last == '5S'
        if contested:
            if missing <= 1 and ctx.ok(f"6{trump}"):
                return f"6{trump}", TO_PLAY
            return ('X', "Penalty.") if ctx.ok('X') else ('Pass', TO_PLAY)
        if missing >= 2:
            call = ctx.cheapest(trump, 5)
            return (call, TO_PLAY) if call else ('Pass', TO_PLAY)
        if missing == 1 or level_of(last) == 6:
            call = ctx.cheapest(trump, 6)
            if call and level_of(call) == 6:
                return call, TO_PLAY
            return 'Pass', TO_PLAY
        if last in ('5C', '5D') and not queen:
            ask = _queen_ask(last, trump)
            if ctx.ok(ask):
                return ask, "Asks for the trump queen. Artificial."
        if ctx.ok('5NT') and h.judge >= 20:
            return '5NT', "All keycards present; asks for kings. Artificial."
        return f"6{trump}", TO_PLAY
    if len(prior) >= 3 and prior[-2] in ('5C', '5D') and _asked_rkcb(prior[:-2], ctx.natural):
        trump = agreed_trump(prior[:-3], ctx.natural, ctx.contest)
        if trump and prior[-1] == _queen_ask(prior[-2], trump):
            if last == '5NT':
                return (f"7{trump}" if h.judge >= 22 else f"6{trump}"), TO_PLAY
            if level_of(last) == 5:
                return f"6{trump}", TO_PLAY
            return 'Pass', TO_PLAY
    if len(prior) >= 3 and prior[-1] == '5NT' and _asked_rkcb(prior[:-2], ctx.natural):
        trump = agreed_trump(prior[:-3], ctx.natural, ctx.contest)
        if trump and level_of(last) == 6:
            if strain_of(last) != trump and h.judge >= 20 and ctx.ok(f"7{trump}"):
                return f"7{trump}", TO_PLAY
            if strain_of(last) == trump:
                return 'Pass', TO_PLAY
            return f"6{trump}", TO_PLAY
    if my_ask == '4C' and _is_gerber(prior[:-1]) and (ctx.we_opened and not ctx.theirs or ctx.nt_overcall):
        theirs = {'4D': 0, '4H': 1, '4S': 2, '4NT': 3}.get(last)
        if theirs is None:
            return None
        mine = h.aces()
        if last == '4D' and mine == 0:
            theirs = 4
        missing = 4 - mine - theirs
        if missing >= 2:
            return ('4NT', TO_PLAY) if ctx.ok('4NT') else ('5NT', TO_PLAY)
        if missing == 1:
            return '6NT', TO_PLAY
        return ('7NT', TO_PLAY) if h.judge >= 20 else ('6NT', TO_PLAY)
    return None


# ── Generic continuation ──────────────────────────────────────────────────────

#: 1M (their overcall) 2NT is natural, 11-12 HCP with a stopper in their
#: suit (`_respond_over_interference`), not Jacoby. Before 2026-11-02 the
#: readers took it for Jacoby, so the opener "found" four-card support and a
#: game force: P 1H (1S) 2NT P 4H with five hearts opposite a doubleton
#: (user's item 20; 3NT made). After their double, 2NT stays Jordan.
NATURAL_2NT = True
NATURAL_2NT_MIN = 11


def _contested_2nt(ctx: Ctx) -> bool:
    """We opened 1M, they bid (not doubled) over it, and our next call was
    partner's or my 2NT."""
    if not NATURAL_2NT or len(ctx.seq) < 2 or ctx.seq[1] != '2NT' or not ctx.we_opened:
        return False
    first = ctx.seq[0]
    if level_of(first) != 1 or strain_of(first) not in MAJORS:
        return False
    i0 = next(k for k, (w, c) in enumerate(ctx.calls) if c == first and w == ctx.ours[0][0])
    i1 = next(k for k, (w, c) in enumerate(ctx.calls) if k > i0 and c == '2NT'
              and w in (ctx.me, ctx.pd))
    theirs = [c for w, c in ctx.calls[i0 + 1:i1] if w not in (ctx.me, ctx.pd) and parse_bid(c)]
    # Not over their cuebid of our major (Michaels): there 2NT keeps its old
    # reading, which measured better (-0.02 and -0.04 a board with it natural).
    return bool(theirs) and not any(strain_of(c) == strain_of(first) for c in theirs)


#: Opener after 1M (their bid) 2NT (P): the invitation is accepted with
#: NATURAL_2NT_ACCEPT+ HCP, in 4M with six, else 3NT; a minimum signs off in
#: 3M with six, else passes. Partner denied three-card support, which would
#: have raised or cuebid. Over their bid, game with the values, else the
#: fallback. Measured 2026-11-02 (BIDDING.md): passing every 2NT lost.
NATURAL_2NT_ACCEPT = 14


def _answer_natural_2nt(ctx: Ctx) -> tuple | None:
    if not (ctx.i_am_opener() and len(ctx.seq) == 2 and ctx.calls[-2][0] == ctx.pd
            and _contested_2nt(ctx)):
        return None
    h = ctx.h
    m = strain_of(ctx.seq[0])
    if ctx.calls[-1][1] != 'Pass':
        # They competed over the 2NT: game with the values, else the fallback.
        if h.hcp < NATURAL_2NT_ACCEPT:
            return None
        if h.len[m] >= 6 and ctx.ok(f"4{m}"):
            return f"4{m}", f"6+ {SYM[m]}, accepting. To play."
        return ('3NT', "Accepting. To play.") if ctx.ok('3NT') else None
    if h.hcp >= NATURAL_2NT_ACCEPT:
        if h.len[m] >= 6 and ctx.ok(f"4{m}"):
            return f"4{m}", f"6+ {SYM[m]}, accepting. To play."
        if ctx.ok('3NT'):
            return '3NT', "Accepting. To play."
        return None
    if h.len[m] >= 6 and ctx.ok(f"3{m}"):
        return f"3{m}", f"6+ {SYM[m]}, minimum. To play."
    return 'Pass', "Minimum: no game."


def _partner_min(seq: list[str], partner_index_parity: int, natural: bool = False) -> int:
    """A floor on partner's HCP from what they have bid. `natural`: a 2NT
    response is the natural one over their overcall, 11-12 (NATURAL_2NT)."""
    best = 0
    first = seq[0]
    for i, call in enumerate(seq):
        if i % 2 != partner_index_parity:
            continue
        if i == 0:
            best = max(best, {'1NT': 15, '2NT': 20, '2C': 22}.get(
                call, 11 if level_of(call) == 1 else 5))
        elif i == 1:
            x = strain_of(first)
            if level_of(first) == 1 and x in SUITS:
                if call == '2NT' and x in MAJORS:
                    v = NATURAL_2NT_MIN if natural else 13
                elif level_of(call) == 2 and strain_of(call) in SUITS and \
                        strain_of(call) != x and _is_two_over_one(x, strain_of(call)):
                    v = 12
                elif call == f"3{x}":
                    v = 11 if x in MAJORS else 6
                else:
                    v = 6
                best = max(best, v)
            elif first == '2C':
                best = max(best, 8 if call != '2D' else 0)
    return best


#: A cuebid raise of partner's suit (INTERFERENCE_READ) counts the support
#: its alert promises (3+, or `_cue_support` for responder's raise of our
#: opening), not the 4 a natural new-suit bid counts: 1♥ (2♣) 3♣ is "3+ ♥",
#: and opener counted four (PR #79 review). False: 4.
CUE_RAISE_SUPPORT = True


def _shown_lengths(seq: list[str], parity: int, natural: bool = False,
                   contest: tuple | None = None) -> dict:
    lengths = {s: 0 for s in SUITS}
    for i in range(len(seq)):
        if i % 2 != parity:
            continue
        s = shown_suit(seq, i, natural, contest)
        if s is None:
            continue
        times = sum(1 for j in range(i + 1)
                    if j % 2 == parity and shown_suit(seq, j, natural, contest) == s)
        base = 5 if (i == 0 and s in MAJORS) else 4
        if i == 0 and s in MINORS:
            base = 3
        if CUE_RAISE_SUPPORT and contest and i in contest[1]:
            # A cuebid raise promises what its alert says: responder's raise
            # of our opening `_cue_support`, any other 3.
            base = _cue_support(s) if (i == 1 and contest[0] is not None) else 3
        if seq[i] in ('2D', '2H', '2S') and i == 0:
            base = 6
        if level_of(seq[i]) >= 3 and i == 0:
            base = 7
        lengths[s] = max(lengths[s], base + (1 if times >= 2 else 0))
    return lengths


#: A game-forcing auction is never passed below game (the user's board,
#: 2026-11-21: 1♥ 2♣ 2♥ 2NT, and North passed 2NT as if it invited, "2♣ was
#: game forcing"). Opener's third call read responder's 2NT and three-level
#: new suit as invitations whatever the response (robots alone: 1♠ 2♥ 2♠ 3♦
#: passed, "Declining the invitation"); now the auction goes on to game, and
#: a pass the tables still make below 3NT there is replaced by
#: `continuation`'s game-forced call. Uncontested auctions only: a raise
#: (1♥ 2♥ 3♣, a game try) is not one.
GF_NO_PASS = True
#: ...and responder, game forced with no fit and no long suit to show, bids
#: 2NT (natural, forcing) where it would have jumped to 3NT (not where
#: MAJOR_OVER_3NT knows a major fit and bids 4M), so opener can
#: still show a six-card major, and 2NT has a meaning there.
GF_2NT = True
#: In a game force with no fit, before the generic 2NT or 3NT: raise
#: partner's twice-bid suit (6+) with two cards, game in a major, or rebid my
#: own six-card suit (2026-11-22, the gap survey: 1D 2C 2S 2NT 3NT on
#: misfits, below the 28 HCP notrump game needs here). Fresh deals, head to
#: head (3 x 3,000): +0.14 / +0.08 / +0.13 a board.
GF_NO_FIT_SUITS = True
GF_2NT_ALERT = "No fit yet. Game forcing."
#: ...but a minor both of us have bid may still be passed below game
#: (1♦ 2♣ 2♦ 3♦): forcing those on to 3NT or 5m lost on fresh deals.
GF_MINOR_STOP = True


#: Our strong 2♣ stays game forcing when they bid in (not after 2♣ 2♦ 2NT,
#: which is not forcing). Straight over their bid a pass is a forcing pass;
#: after partner's forcing pass we never pass below game: a penalty double
#: with four of their suit, else the game-forced continuation (the user's
#: board, 2026-12-08: 2♣ P 2♦ P 2♠ 3♥ P P P, sold out at -140 with 3NT and
#: 5♣ cold). Before, `_nt_interference` read the 2♣ like a 1NT opening:
#: below 8 HCP and a five-card suit it passed, and so did the 2♣ bidder.
GF_2C_CONTESTED = True
GF_2C_PENALTY_LEN = 0          # 4: penalty X with four trumps (measured worse)
GF_2C_NT = False               # True: 3NT as the forced call (measured worse)
GF_2C_X_LAST = False           # True: a "no clear bid" double as the last resort
GF_2C_FORCING_PASS = "Pass over their bid: our 2♣ hand decides."   # softened (the user, 12-08)
GF_2C_FORCED_X = "Game forcing, no clear bid: penalty-oriented."


def _strong_2c_forced(ctx: Ctx) -> bool:
    """Our uncontested strong 2♣ (the opening bid), game forcing, and their
    undoubled bid is the contract, below the five level."""
    seq = ctx.seq
    if not seq or seq[0] != '2C' or not ctx.we_opened or ctx.natural:
        return False
    if ctx.calls[next(i for i, (w, c) in enumerate(ctx.calls) if c != 'Pass')][1] != '2C':
        return False
    if seq[:3] == ['2C', '2D', '2NT']:
        return False
    hb = ctx.auction.highest_bid
    return (hb is not None and hb[2] not in (ctx.me, ctx.pd) and ctx.auction.doubled == 'None'
            and rank_of(ctx.current()) < rank_of('5C'))


def _strong_2c_contested(ctx: Ctx) -> tuple | None:
    """A pass in our contested 2♣ game force: forcing straight over their
    bid, never after partner's forcing pass."""
    if not ctx.theirs or not _strong_2c_forced(ctx):
        return None
    lb = _last_their_bid(ctx)
    their = strain_of(lb)
    if ctx.calls[-1][1] == lb:
        return 'Pass', GF_2C_FORCING_PASS
    if not (len(ctx.calls) >= 3 and ctx.calls[-1][1] == 'Pass' and ctx.calls[-2] == (ctx.pd, 'Pass')
            and ctx.calls[-3][1] == lb):
        return None
    h = ctx.h
    if GF_2C_PENALTY_LEN and their in SUITS and h.len[their] >= GF_2C_PENALTY_LEN and ctx.ok('X'):
        return 'X', f"Penalty: {GF_2C_PENALTY_LEN}+ cards in their suit. Game forcing."
    forced = continuation(ctx)
    if forced[0] != 'Pass' and forced[0] in ctx.legal and (
            strain_of(forced[0]) != 'NT' or (GF_2C_NT and (their not in SUITS or h.stopper(their)))) \
            and (forced[0] != 'X' or GF_2C_X_LAST):
        return forced
    for s in sorted(SUITS, key=lambda s: (-h.len[s], -SUITS.index(s))):
        if s != their and h.len[s] >= 5:
            call = ctx.cheapest(s, 1)
            if call and level_of(call) <= 5:
                return call, natural(s)
    if GF_2C_NT and their in SUITS and h.stopper(their) and ctx.ok('3NT'):
        return '3NT', TO_PLAY
    if GF_2C_X_LAST and ctx.ok('X'):
        return 'X', GF_2C_FORCED_X
    return None


def _forced_to_game(ctx: Ctx) -> bool:
    """Is our uncontested auction game forcing (a 2/1, Jacoby 2NT, a splinter,
    a strong 2♣, a jump shift, fourth suit) with our undoubled contract still
    below 3NT?"""
    seq = ctx.seq
    if ctx.theirs or not ctx.we_opened or len(seq) < 2 or ctx.natural:
        return False
    if strain_of(seq[1]) == strain_of(seq[0]):
        return False                 # a raise: 1♥ 2♥ 3♣ is a game try
    hb = ctx.auction.highest_bid
    if hb is None or hb[2] not in (ctx.me, ctx.pd) or ctx.auction.doubled != 'None':
        return False
    s = hb[1]
    if GF_MINOR_STOP and s in MINORS and len({w for w, c in ctx.ours if strain_of(c) == s}) == 2:
        return False                 # an agreed minor below game: the robots' stop (measured)
    return rank_of(ctx.current()) < rank_of('3NT') and _game_forced(seq, ctx)


def _game_forced(seq: list[str], ctx: Ctx) -> bool:
    if not seq:
        return False
    if OVERCALL_READ and not ctx.we_opened and (_their_opening_suit(ctx) or OVER_1NT_2C):
        return False                 # an opening's forcing rules, not an overcall's
    first = seq[0]
    x = strain_of(first)
    if first == '2C':
        return not (len(seq) > 2 and seq[1] == '2D' and seq[2] == '2NT')
    if level_of(first) == 1 and x in SUITS and len(seq) >= 2:
        r = seq[1]
        rs = strain_of(r)
        responder = ctx.ours[1][0]
        if not ctx.passed_hand(responder):
            if r == '2NT' and x in MAJORS and not ctx.natural:
                return True
            if level_of(r) == 2 and rs in SUITS and rs != x and (
                    _is_two_over_one(x, rs) or SUITS.index(rs) > SUITS.index(x)):
                return True
            if x in MAJORS and _is_splinter(x, r):
                return True
        if len(seq) >= 4 and len({strain_of(c) for c in seq[:4]} & set(SUITS)) == 4:
            return True
        if len(seq) >= 3 and level_of(seq[2]) == 3 and strain_of(seq[2]) in SUITS \
                and strain_of(seq[2]) not in (x, rs):
            return True
    return False


#: Our two-suited overcall (Unusual 2NT, Michaels), 8+ HCP and 5-5:
#: advancer with 3+ in one of the suits and game values (judge + 8 >= 25)
#: bids game in it instead of the cheapest preference (deal 163).
TWO_SUITER_GAME = True
#: Advancer jumps to game in partner's major with TWO_SUITER_BLAST or more
#: cards of it, whatever the strength (the user's call, 2026-11-12: (1♣) 2♣
#: (2♠) 3♥ on ♠- ♥KQJ963 ♦AJT73 ♣65 should be 4♥, which made). 0 is off.
#: Fresh deals filtered for the hand, 3 x 4,000 boards: +3.8/+4.3/+3.8 a
#: board, t 3.6-5.1; also needing a singleton +2.8, a void +0.3. Michaels on
#: 7 HCP with both majors was noise (+0.5) and is not in.
TWO_SUITER_BLAST = 6


#: Advancer's game opposite our two-suiter on playing strength, not high
#: cards alone (the user's board 12, 2026-11-19: (1♦) 2NT (P) 3♣ on
#: ♠Q2 ♥2 ♦QT974 ♣KQJ96, partner ♠KJ9 ♥AQ973 ♦- ♣A8754, 13 tricks in
#: clubs). TWO_SUITER_GAME counts partner as a flat TWO_SUITED_MIN and this
#: hand by its high cards, so a 16-count with five trumps came to 24 of the
#: 32 a minor game needs. Here each trump past three adds
#: TWO_SUITER_FIT_CARD and a void or singleton outside trumps SHORT_POINTS;
#: game when that reaches TWO_SUITER_FIT_GAME (TWO_SUITER_FIT_GAME_MAJOR in a
#: major), with 4+ trumps. None is off. Board 12 scores 25. Fresh deals with
#: a 5-5 hand and partner's fit, head to head (the user's pick, 2026-11-20):
#: 21/15 +3.57/+2.58/+1.66 a board (3 x 2,000), minors alone +0.40/+0.48/
#: +0.42 (3 x 3,000); 23/19 gained less, 19/13 more with many more losses.
TWO_SUITER_FIT_GAME = 21
TWO_SUITER_FIT_GAME_MAJOR = 15
TWO_SUITER_FIT_CARD = 3


def _two_suiter_fit_points(h: Hand, trump: str) -> int:
    short = max((SHORT_POINTS.get(h.len[s], 0) for s in SUITS if s != trump), default=0)
    return h.judge + TWO_SUITER_FIT_CARD * (h.len[trump] - 3) + short


def _two_suiter_fit_game(h: Hand, choice: str, two: tuple) -> bool:
    need = TWO_SUITER_FIT_GAME_MAJOR if choice in MAJORS else TWO_SUITER_FIT_GAME
    return (need is not None and choice in two and h.len[choice] >= 4
            and _two_suiter_fit_points(h, choice) >= need)


def _two_suiter_game_alert(s: str) -> str:
    if TWO_SUITER_BLAST:
        return f"3+ {SYM[s]}: game values or a long fit. To play."
    return f"3+ {SYM[s]}, game values. To play."


#: The two-suiter comes alive with extra shape (the user's board,
#: 2026-11-22: (1♥) 2♥ (3♥) P (P) passed on ♠AJ632 ♥T ♦- ♣AQT8653, 11
#: tricks in clubs or spades; "with 7-5 we cannot pass"). Partner has only
#: passed and they have outbid us: with TWO_SUITER_ALONE cards or more in the
#: two suits shown (11 = 6-5, 12 = 7-5), bid the longer one, the higher on a
#: tie, at the cheapest level, never past 3 of a major or 4 of a minor. Over
#: Michaels with the minor unknown, the minor is the longer minor. Before,
#: the cue was read as natural (`ai._rebid_alone`: "not enough to bid again
#: alone", one heart) or `continuation` found no game. None is off.
TWO_SUITER_ALONE: int | None = 11
TWO_SUITER_ALONE_MAJOR_MAX = 3
TWO_SUITER_ALONE_MINOR_MAX = 4
#: ...and advancer bids game over the rebid with a real fit. Off passes.
TWO_SUITER_ALONE_FIT = True


def _two_suiter_alone_suits(ctx: Ctx) -> tuple | None:
    """(the suits shown, the shown minor's length rule) when I made a
    two-suited overcall, partner has only passed, and their bid is highest."""
    if not ctx.seq or ctx.we_opened or ctx.mine() != [ctx.seq[0]]:
        return None
    if ctx.partners():
        return None
    hb = ctx.auction.highest_bid
    if not hb or hb[2] in (ctx.me, ctx.pd):
        return None
    opening = next((c for w, c in ctx.calls if c != 'Pass'), None)
    two = _two_suits_shown(ctx, ctx.seq[0], opening)
    if not two or _overcall_over(ctx) is None:
        return None
    return two


def _two_suiter_alone_min(tie_winner: bool) -> int:
    """The length the bid promises, true of every hand that makes it: the
    longer of TWO_SUITER_ALONE cards in the two suits (the higher-ranking on
    a tie), the other 5+."""
    t = TWO_SUITER_ALONE
    return max(6, (t + 1) // 2) if tie_winner else max(6, (t + 2) // 2)


def _two_suiter_alone(ctx: Ctx) -> tuple | None:
    two = _two_suiter_alone_suits(ctx)
    if not two:
        return None
    h = ctx.h
    a, b = two
    if b is None:
        b = max(MINORS, key=lambda s: (h.len[s], SUITS.index(s)))
    if h.len[a] + h.len[b] < TWO_SUITER_ALONE:
        return None
    s = max((a, b), key=lambda x: (h.len[x], SUITS.index(x)))
    call = ctx.cheapest(s, 2)
    cap = TWO_SUITER_ALONE_MAJOR_MAX if s in MAJORS else TWO_SUITER_ALONE_MINOR_MAX
    if not call or level_of(call) > cap:
        return None
    n = _two_suiter_alone_min(SUITS.index(s) > SUITS.index(a if s == b else b))
    return call, f"{n}+ {SYM[s]}, extra shape. Competing."


def _after_two_suiter_alone(ctx: Ctx) -> tuple | None:
    """Advancer, having passed throughout, after partner's lone rebid of
    one of the two suits: partner has placed the contract."""
    partners = ctx.partners()
    if ctx.we_opened or ctx.mine() or len(partners) != 2:
        return None
    opening = next((c for w, c in ctx.calls if c != 'Pass'), None)
    two = _two_suits_shown(ctx, partners[0], opening)
    if not two or _overcall_over(ctx) is None or strain_of(partners[1]) not in SUITS:
        return None
    s = strain_of(partners[1])
    if s not in two and not (two[1] is None and s in MINORS):
        return None
    if TWO_SUITER_ALONE_FIT:
        # A real fit (the user, 2026-11-22: "North doesn't have to pass if
        # they have a good fit"): game in partner's rebid suit or the other
        # suit shown, by the first round's fit points (4+ trumps).
        both = (two[0], s) if two[1] is None else two
        other = next((x for x in both if x != s), None)
        for t in (s, other) if s in MAJORS else (other, s):
            if t is None:
                continue
            game = f"{4 if t in MAJORS else 5}{t}"
            if _two_suiter_fit_game(ctx.h, t, both) and ctx.ok(game):
                return game, f"4+ {SYM[t]}, a fit for partner's two suits. To play."
    return 'Pass', "Partner's rebid stands."


#: ...and the later rounds read it as two suits, not as a 2NT opening
#: whose next bids are Stayman and transfers.
TWO_SUITER_READ = True


def _our_two_suiter(ctx: Ctx) -> tuple | None:
    """The suits our first call showed, when it was a two-suited overcall
    straight over their one-level opening."""
    i = _overcall_over(ctx)
    if i is None:
        return None
    return _two_suits_shown(ctx, ctx.seq[0], ctx.calls[i][1])


#: Our natural two-level overcall, (1x) 2y, is 5+ y and 10-17 HCP. The later
#: rounds read it as an opening: (1♦) 2♣ as a strong 2♣, game forcing, so
#: on deal 67 South bid 3NT on 10 HCP over their 2NT and went six down; and
#: 2♦/2♥/2♠ as a weak two. The opening's forcing rules apply only when we
#: opened.
OVERCALL_READ = True


#: ...and so is our overcall in the pass-out seat, (1x) P (P) 2y. Read as
#: an opening, the balancing 2♣ was a strong 2♣ (22+), so North, a passed
#: hand with 10 HCP, bid 3NT after 1♦ P P 2♣ X 3♣ P P 3♦ (the user's deal,
#: 2026-10-30). Its floor is the overcall's less BALANCE_DISCOUNT.
BALANCE_READ = True
#: ...and every other reading of our auction (`shown_suit`: `_forcing`,
#: `agreed_trump`, the keycard asks, the LoTT) takes a natural 2♣ overcall,
#: direct or balancing, as clubs, not as a strong 2♣ with its 2♦ waiting
#: reply and 2NT rebid: before, partner's 2♣ read as artificial and forcing.
#: `_owns` still reads it as GIB's, so `continuation` keeps the auction;
#: handing it to `ai_bid` too measured -0.20, +0.06, +0.47 a board.
NATURAL_2C = True
#: Our 2♣ over their 1NT, direct or after P P, is Cappelletti's one-suiter
#: (10+), not a strong 2♣: after 2♦ P 2♥ a 2 HCP advancer bid 4♥ (review
#: of PR #54). Neither game forcing nor 22+.
OVER_1NT_2C = True


def _overcall_over(ctx: Ctx) -> int | None:
    """The index of their opening when our first call came straight over it
    or, with BALANCE_READ, in the pass-out seat after it; else None."""
    if ctx.we_opened or not ctx.seq:
        return None
    i = next((k for k, (_, c) in enumerate(ctx.calls) if c != 'Pass'), None)
    if i is None:
        return None
    j = next((k for k in range(i + 1, len(ctx.calls)) if ctx.calls[k][1] != 'Pass'), None)
    if j is None or ctx.calls[j][1] != ctx.seq[0] or ctx.calls[j][0] not in (ctx.me, ctx.pd):
        return None
    if j == i + 1 or (BALANCE_READ and j == i + 3):
        return i
    return None


def _balanced_in(ctx: Ctx) -> bool:
    """Did our first call come in the pass-out seat over their opening?"""
    i = _overcall_over(ctx)
    return i is not None and i + 1 < len(ctx.calls) and ctx.calls[i + 1][1] == 'Pass'


def _their_opening_suit(ctx: Ctx) -> str | None:
    """Their opening's suit, when they opened at the one level in a suit."""
    first = next(((w, c) for w, c in ctx.calls if c != 'Pass'), None)
    if ctx.we_opened or first is None or level_of(first[1]) != 1:
        return None
    s = strain_of(first[1])
    return s if s in SUITS else None


def _our_two_level_overcall(ctx: Ctx) -> tuple | None:
    """(y, None) when our first call was a natural, non-jump two-level suit
    overcall straight over their one-level opening."""
    i = _overcall_over(ctx)
    if i is None:
        return _overcall_after_response(ctx)
    opening, call = ctx.calls[i][1], ctx.seq[0]
    y = strain_of(call)
    if not _their_opening_suit(ctx) or level_of(call) != 2 or y not in SUITS \
            or y == strain_of(opening) or rank_of(f"1{y}") > rank_of(opening):
        return None
    return (y, None)


#: ...and so is a natural two-level overcall after they respond, (1♦) P (1♥)
#: 2♣, the usual fourth-seat overcall: a 9 HCP advancer read it as a strong
#: 2♣ and bid 4NT over 2♠ P 3♠ (review of PR #54, 2026-10-30).
OVERCALL_AFTER_RESPONSE = True


def _overcall_after_response(ctx: Ctx) -> tuple | None:
    """(y, None) when our first call was a natural, non-jump two-level bid
    of a suit they haven't bid, after their one-level opening and response."""
    if not OVERCALL_AFTER_RESPONSE or ctx.we_opened or not ctx.seq \
            or not _their_opening_suit(ctx):
        return None
    j = next(k for k, (w, c) in enumerate(ctx.calls) if w in (ctx.me, ctx.pd) and c != 'Pass')
    before = [c for _, c in ctx.calls[:j] if c != 'Pass']
    call = ctx.seq[0]
    y = strain_of(call)
    if _delayed_minor(ctx, j):
        return (y, None)
    if len(before) < 2 or any(level_of(c) == 0 for c in before) or level_of(call) != 2 \
            or y not in SUITS or y in {strain_of(c) for c in before} \
            or rank_of(f"1{y}") > rank_of(before[-1]):
        return None
    return (y, None)


#: (1m) P (1x) P (1y) 2m: having passed over their minor opening, a later
#: bid of that minor at the two level is natural, a long suit too good to
#: keep out (the user's call, 2026-11-01, training deal 1♣ P 1♦ P 1♥ 2♣ on
#: ♠62 ♥985 ♦92 ♣AQJ763). Michaels is the immediate cue bid only: with both
#: majors the hand would have bid 2♣ the first time. Before, the judge had no
#: meaning for it and partner took it as Michaels and bid 2♠ on ♠QJT9.
DELAYED_MINOR = True


def _delayed_minor(ctx: Ctx, j: int) -> bool:
    """Is our first bid, `ctx.calls[j]`, the two-level bid of their opening
    minor, after its bidder passed over the opening and they bid on?"""
    if not DELAYED_MINOR:
        return False
    who, call = ctx.calls[j]
    i = next((k for k, (_, c) in enumerate(ctx.calls) if c != 'Pass'), None)
    if i is None or ctx.calls[i][0] in (ctx.me, ctx.pd):
        return False
    opening = ctx.calls[i][1]
    m = strain_of(opening)
    theirs = [c for _, c in ctx.calls[i:j] if c != 'Pass']
    return (level_of(opening) == 1 and m in MINORS and call == f"2{m}"
            and any(w == who for w, _ in ctx.calls[i + 1:j])
            and all(c == 'Pass' for w, c in ctx.calls[:j] if w in (ctx.me, ctx.pd))
            and len(theirs) >= 2 and sum(strain_of(c) == m for c in theirs) == 1
            and all(level_of(c) == 1 for c in theirs))


def _delayed_minor_bid(ctx: Ctx) -> tuple | None:
    """Bid their opening minor, naturally, now that it can't be Michaels."""
    h = ctx.h
    first = next((c for _, c in ctx.calls if c != 'Pass'), None)
    m = strain_of(first)
    if not DELAYED_MINOR or m not in MINORS or not ctx.ok(f"2{m}"):
        return None
    if not (h.len[m] >= 6 and h.good_suit(m) and OVERCALL_2[0] <= h.hcp <= OVERCALL_2[1]):
        return None
    probe = list(ctx.calls) + [(ctx.me, f"2{m}")]
    if not _delayed_minor(_Probe(ctx, probe), len(probe) - 1):
        return None
    return f"2{m}", f"6+ {SYM[m]}, {OVERCALL_2[0]}-{OVERCALL_2[1]} HCP. Natural."


class _Probe:
    """Just enough of a Ctx to ask `_delayed_minor` about a call not yet made."""
    def __init__(self, ctx: Ctx, calls: list):
        self.me, self.pd, self.calls = ctx.me, ctx.pd, calls


def _two_suiter_lengths(seq: list[str], parity: int, two: tuple) -> dict:
    """Overcaller (parity 0): 5 in each shown suit, 6 once rebid, 4 in a new
    suit. Advancer: 3 in the suit preferred, 5 in a suit of their own."""
    lengths = {s: 0 for s in SUITS}
    shown = [s for s in two if s]
    for i in range(parity, len(seq), 2):
        s = strain_of(seq[i])
        if parity == 0:
            if i == 0:
                for t in shown:
                    lengths[t] = 5
            elif s in shown:
                lengths[s] = 6
            elif s in SUITS:
                lengths[s] = max(lengths[s], 4)
        elif s in SUITS:
            lengths[s] = max(lengths[s], 3 if s in shown else 5)
    return lengths


#: When THEY hold the contract at 3NT or the four level, it is not our game
#: reached: double for penalty if our side has shown game values (bid
#: game, a game-forcing auction, or judge + partner's minimum >= GAME),
#: else pass. Before, the robots passed it as "Game reached".
THEIR_CONTRACT_DOUBLE = True
OVER_THEIRS = "Their contract; nothing more to show."
#: ...and our side bidding to the four level counts as those values.
VALUES_AT_FOUR = True


def _is_game_bid(call: str) -> bool:
    return call == '3NT' or (level_of(call) >= 4 and strain_of(call) in ('H', 'S', 'NT')) \
        or (level_of(call) >= 5 and strain_of(call) in ('C', 'D'))


#: Count the fit (the user's call, 2026-10-22). Here tricks follow the trumps
#: the partnership holds together, about 0.8 a card, against 0.12 a
#: judgement point: on the library an 8-card fit makes game 18% of the time,
#: a 10-card fit 51%. Once a fit is known, game is judged on judgement points
#: plus FIT_POINTS for each trump the two hands are known to hold past
#: FIT_BASE, minus as many for each trump short of it, plus VOID_POINTS for a
#: side void in a hand with three or more trumps. Only where a call is
#: judged, never in a range a call shows. Head to head it pays by stopping
#: short on 8- and 9-card fits: a FIT_BASE of 8, which only adds, lost
#: 1.5-2.0 points a board (t = -3.4 to -4.3).
FIT_COUNT = True
FIT_POINTS = 3
FIT_BASE = 10
VOID_POINTS = 3


def _fit_bonus(h: Hand, trump: str | None, partner_len: int) -> int:
    """Judgement points the known fit in `trump` is worth to this hand."""
    if not FIT_COUNT or trump not in SUITS or not partner_len:
        return 0
    bonus = FIT_POINTS * (h.len[trump] + partner_len - FIT_BASE)
    if h.len[trump] >= 3 and any(h.len[s] == 0 for s in SUITS if s != trump):
        bonus += VOID_POINTS
    return bonus


#: The Law of Total Tricks in competition (the user's call, 2026-10-22):
#: when they hold the contract and we would pass, bid our fit to the level
#: of the trumps we hold together (8 trumps the two level, 9 the three,
#: 10 the four), never past LOTT_MAX. In this game the law is close to
#: exact: a fit of 8, 9 and 10 takes 8.3, 9.0 and 9.9 tricks on the library.
#: A raise of partner's suit keeps to GIB's free raise, LOTT_RAISE HCP, so
#: it reads as the raise GIB's own branches make (a weaker or a stronger
#: hand bidding it would make their "6+" or "6-9 HCP" untrue); a hand
#: rebidding its own suit needs only to have bid it.
LOTT = True
LOTT_MAX = 5                  # 2026-10-23: 11 trumps compete to five (was 4)
LOTT_RAISE = (6, 9)
LOTT_ALERT = "Competing to the level of our fit."
#: ...and below LOTT_RAISE, a raise with 3+ trumps and a side singleton or
#: void (the user's call: a weak raise is fine with distribution). GIB's free
#: raises, the same call in the same auctions, then read COMPETITIVE_RAISE
#: instead of quoting HCP, so one alert stays true of both.
LOTT_SHORT = True

#: One level past the LoTT over their three level when the deal has big fits
#: on both sides (championship study, 2026-10-29): they bid and raised their
#: suit (8+), and our known fit plus theirs, plus one for my singleton or void
#: in their suit, reaches LOTT_TOTAL. None leaves the LoTT level alone. Never
#: below LOTT_TOTAL_HCP (the user's call after review: 3 HCP and four trumps
#: bid 4♥ over 1♠ 2♥ 3♠); that costs 0.09 a board of the measured gain.
LOTT_TOTAL = 18
LOTT_TOTAL_ALERT = "Competing: both sides have a fit."
LOTT_TOTAL_HCP = 6


#: The pass-out seat with an inferred eight-card fit (the user's board 140,
#: 2026-11-17: 1♦ P 2♦ 2♠ P P, East ♦QT764 competes to 3♦). The LoTT lets
#: eight trumps bid only the two level; here, when the auction ends if I
#: pass (both others have passed) and my own bid suit is five long, with
#: partner's shown length making eight, it goes one level further.
#: LOTT_BALANCE_HCP is the fewest HCP that bid needs.
LOTT_BALANCE = True
LOTT_BALANCE_HCP = 10


def _balance_three(ctx: Ctx, s: str, n: int, mine: bool) -> bool:
    return (LOTT_BALANCE and mine and n == 8 and ctx.h.len[s] >= 5
            and ctx.h.hcp >= LOTT_BALANCE_HCP and len(ctx.calls) >= 2
            and all(c == 'Pass' for _, c in ctx.calls[-2:]))


def _they_raised(ctx: Ctx, s: str) -> bool:
    """Have both opponents bid `s` naturally?"""
    return len({w for w, c in ctx.theirs if strain_of(c) == s}) == 2


def _total_bonus(ctx: Ctx, n: int) -> int:
    hb = ctx.auction.highest_bid
    if LOTT_TOTAL is None or hb[0] != 3 or hb[1] not in SUITS or not _they_raised(ctx, hb[1]):
        return 0
    if ctx.h.hcp < LOTT_TOTAL_HCP:
        return 0
    return 1 if n + 8 + (ctx.h.len[hb[1]] <= 1) + (ctx.h.len[hb[1]] == 0) >= LOTT_TOTAL else 0


def _raise_alert(x: str, text: str) -> str:
    return f"3+ {SYM[x]}, competitive." if LOTT and LOTT_SHORT else text


#: Opener after 1x .. 1y (z), z no higher than 2♥: exactly three of y is the
#: support double, so a raise of y shows four (the user's board, 2026-11-04:
#: 1♦ P 1♥ (1♠) 2♥ on ♥KJT3 was alerted "3+ ♥, competitive."). The raise
#: comes from whichever branch bids it, the fallback included; its alert
#: depends only on the auction.
SUPPORT_X_RAISE_ALERT = True


def support_x_raise(calls: list, player: str, s: str) -> bool:
    """Would a bid of `s` by `player` raise partner's suit where the support
    double shows three? True when `player` opened at the one level, partner's
    only call is a one-level bid of `s`, and the last call is the opponents'
    bid at 2♥ or below -- the auction in which `_competitive` doubles with
    exactly three."""
    if not SUPPORT_X_RAISE_ALERT or not calls:
        return False
    pd = PARTNERS[player]
    ours = [(w, c) for w, c in calls if w in (player, pd) and c != 'Pass']
    last_who, last = calls[-1]
    if (len(ours) != 2 or ours[0][0] != player or ours[1][0] != pd
            or level_of(ours[0][1]) != 1 or strain_of(ours[0][1]) not in SUITS
            or level_of(ours[1][1]) != 1 or strain_of(ours[1][1]) != s
            or last_who in (player, pd)
            or not (level_of(last) and rank_of(last) <= rank_of('2H')
                    or SUPPORT_XX and last == 'X'
                    and [c for w, c in calls if w not in (player, pd) and c != 'Pass'] == ['X'])):
        return False
    return True


def support_x_raise_alert(s: str) -> str:
    return f"4+ {SYM[s]} support."


#: A cuebid raise (our bid in their suit after the other partner bid a suit)
#: shows 3+ of that suit to the LoTT, both for the partner who cuebid and for
#: the one who reads it (2026-10-24, deal 338: 1♦ 1♠ X 2♦ - 2♠ 3♥ passed
#: out with ten spades). Fresh deals, head to head: +0.24 a board, t = +2.9.
CUE_RAISE_FIT = True


def _cue_raise(ctx: Ctx, i: int) -> str | None:
    """The suit our call i raised by cuebidding their suit, or None."""
    if not CUE_RAISE_FIT:
        return None
    who, call = ctx.ours[i]
    if strain_of(call) not in _their_suits(ctx):
        return None
    for j in range(i - 1, -1, -1):
        if ctx.ours[j][0] != who:
            s = shown_suit(ctx.seq, j, ctx.natural, ctx.contest)
            return s if s in SUITS and s not in _their_suits(ctx) else None
    return None


def _partner_length(ctx: Ctx, s: str) -> int:
    """The fewest cards in `s` partner's natural bids have shown."""
    theirs = _their_suits(ctx)
    if s in theirs:
        return 0
    n = 0
    mine_first = None
    u = _unusual_cues(ctx) if UNUSUAL_CUE_REPLY else None
    for i, (who, call) in enumerate(ctx.ours):
        if u and i == 1 and strain_of(call) in u[1] and (level_of(call) == 3 or _cue_spot_new(ctx)):
            # Responder's cuebid over their Unusual 2NT shows no clubs or
            # diamonds: a limit raise of ours, or five of the fourth suit.
            limit = strain_of(call) == _limit_cue_suit(ctx, u[1])
            if who != ctx.me and s == (u[0] if limit else u[2]):
                n = max(n, 3 if limit else 5)
            continue
        if who != ctx.me and _cue_raise(ctx, i) == s:
            n = max(n, 3)
            continue
        if shown_suit(ctx.seq, i, ctx.natural, ctx.contest) != s:
            continue
        if who == ctx.me:
            mine_first = i if mine_first is None else mine_first
            continue
        if n:
            n += 1                       # partner bid it again
        elif mine_first is not None:
            n = 4 if _minor_raise_four(ctx.seq, i) else 3   # a raise of my suit
        elif i == 0:
            lvl = level_of(call)
            if ctx.we_opened:
                n = {1: 5 if s in MAJORS else 3, 2: 6}.get(lvl, 7)
            else:
                n = 6 if _jump(ctx, i) else 5    # an overcall
        else:
            n = 4                        # a new suit
    return n


def _jump(ctx: Ctx, i: int) -> bool:
    """Was our side's call i a jump over the bid before it?"""
    who, call = ctx.ours[i]
    at = next(k for k, (w, c) in enumerate(ctx.calls) if w == who and c == call)
    before = [c for _, c in ctx.calls[:at] if level_of(c)]
    if not before:
        return False
    s = strain_of(call)
    need = next(lvl for lvl in range(1, 8) if rank_of(f"{lvl}{s}") > rank_of(before[-1]))
    return level_of(call) > need


#: Raise partner's pre-empt over their overcall with a strong hand (the
#: user's board, 2026-11-21: 2♥ (2♠) P on ♠93 ♥AKJ ♦KJT98 ♣K73, 15 HCP;
#: 6♥ makes). Uncontested, `preempt` raises 2♥ to 3♥ (or 4♥ at 16+
#: judgement points); over a suit overcall `we_opened_contested` has no
#: responder branch for a two-level opening, and the LoTT raise stops at
#: LOTT_RAISE's 9 HCP, so the hand fell to `ai_bid`, which read the weak two
#: as an opening and passed ("No extra values") because the three level sat
#: above its ceiling. True lets the LoTT raise a pre-empt on any strength
#: above LOTT_RAISE (its alert, "3+ ♥, competitive.", quotes no HCP).
RAISE_PREEMPT_STRONG = True
#: ...and with RAISE_PREEMPT_STRONG, game in partner's major on 3+ trumps
#: and WEAK_TWO_GAME_JUDGE+ judgement points, as `preempt` bids it
#: uncontested. A game raise: a separate variant (None is off).
WEAK_TWO_GAME_JUDGE: int | None = None


def _partner_preempted(ctx: Ctx) -> bool:
    """Is partner's pre-empt (a weak two or a three-level suit opening) our
    side's only call, with their suit bid over it and my first call to come?"""
    if not ctx.we_opened or ctx.seq == [] or len(ctx.ours) != 1 or ctx.ours[0][0] != ctx.pd:
        return False
    first = ctx.seq[0]
    lvl, x = level_of(first), strain_of(first)
    if x not in SUITS or not (lvl == 3 or (lvl == 2 and x != 'C')):
        return False
    if any(w == ctx.me for w, _ in ctx.calls[ctx.calls.index(ctx.ours[0]) + 1:]):
        return False
    hb = ctx.auction.highest_bid
    return hb is not None and hb[2] not in (ctx.me, ctx.pd) and ctx.auction.doubled == 'None'


def _raise_preempt_strong(ctx: Ctx, s: str) -> bool:
    return (RAISE_PREEMPT_STRONG and ctx.h.hcp > LOTT_RAISE[1] and ctx.h.len[s] >= 3
            and _partner_preempted(ctx) and strain_of(ctx.seq[0]) == s)


def _weak_two_game(ctx: Ctx) -> tuple | None:
    """Game in partner's weak-two major over their overcall (WEAK_TWO_GAME_JUDGE)."""
    if WEAK_TWO_GAME_JUDGE is None or not RAISE_PREEMPT_STRONG or not _partner_preempted(ctx):
        return None
    x = strain_of(ctx.seq[0])
    if (level_of(ctx.seq[0]) != 2 or x not in MAJORS or ctx.h.len[x] < 3
            or ctx.h.judge < WEAK_TWO_GAME_JUDGE or not ctx.ok(f"4{x}")):
        return None
    return f"4{x}", JAM_ALERT.format(SYM[x])


def _total_tricks(ctx: Ctx, decision: tuple | None) -> tuple | None:
    if not LOTT or not ctx.theirs or (decision and decision[0] != 'Pass'):
        return None
    hb = ctx.auction.highest_bid
    if hb is None or hb[2] in (ctx.me, ctx.pd) or ctx.auction.doubled != 'None':
        return None
    best = None
    for s in SUITS:
        p = _partner_length(ctx, s)
        n = ctx.h.len[s] + p
        if not p or n < 8:
            continue
        mine = any(w == ctx.me and s in (shown_suit(ctx.seq, i, ctx.natural, ctx.contest), _cue_raise(ctx, i))
                   for i, (w, _) in enumerate(ctx.ours))
        weak = LOTT_SHORT and ctx.h.hcp < LOTT_RAISE[0] and ctx.h.len[s] >= 3 \
            and ctx.h.short(s)
        if not mine and not weak and not LOTT_RAISE[0] <= ctx.h.hcp <= LOTT_RAISE[1] \
                and not _raise_preempt_strong(ctx, s):
            continue
        call = ctx.cheapest(s, 1)
        extra = 1 if _balance_three(ctx, s, n, mine) else 0
        if call is None or level_of(call) > min(n - 6 + _total_bonus(ctx, n) + extra, LOTT_MAX):
            continue
        key = (n, s in MAJORS, SUITS.index(s))
        if best is None or key > best[0]:
            best = (key, call, level_of(call) > n - 6 + extra)
    if best is None:
        return None
    s = strain_of(best[1])
    mine = any(w == ctx.me and s in (shown_suit(ctx.seq, i, ctx.natural, ctx.contest), _cue_raise(ctx, i))
               for i, (w, _) in enumerate(ctx.ours))
    if not mine and support_x_raise(ctx.calls, ctx.me, s):
        return best[1], support_x_raise_alert(s)
    if not mine and ctx.h.len[s] >= 3:
        return best[1], _raise_alert(s, LOTT_TOTAL_ALERT if best[2] else LOTT_ALERT)
    return best[1], LOTT_TOTAL_ALERT if best[2] else LOTT_ALERT


#: Jam to game on a ten-card fit (the user's call, 2026-10-28, a Challenge
#: deal: 2♠ (X) with ♠A10652 ♥853 ♦J8 ♣Q96 passed, then bid 4♠ and 5♠ a
#: round late, and E/W found 6♥). When partner's pre-empt is the only bid
#: our side has made and they have come in, my first call is game in it if
#: my length and partner's shown length make JAM_FIT. JAM_OPENINGS are the
#: opening levels it answers; JAM_OVER_BIDS lets it answer an overcall too,
#: not only a double; JAM_MINORS lets it bid five of a minor. The user
#: chose (2026-10-28) to let both partners compete again later
#: (JAM_NEVER_AGAIN off): +1.50 a board against +1.38 with it on.
JAM_GAME = True
JAM_FIT = 10
JAM_OPENINGS = (1, 2, 3, 4)          # 4: 4m on eight (PREEMPT_FOUR_MINOR), 2026-12-08
JAM_OVER_BIDS = True
JAM_UNCONTESTED = True
JAM_MINORS = True
JAM_NEVER_AGAIN = False
JAM_ALERT = "Game in {}: to make or to jam the auction."


def weak_jump_overcall(player: str, calls: list) -> int | None:
    """The index of `player`'s weak jump overcall, as `_defend` makes one: a
    single jump in a new suit to the two or three level, over their
    one-level suit opening, the only bid before it, and not in the pass-out
    seat. None when the player made no such call."""
    first = next((i for i, (_, c) in enumerate(calls) if c != 'Pass'), None)
    if first is None or PARTNERS[player] == calls[first][0] or player == calls[first][0]:
        return None
    opening = parse_bid(calls[first][1])
    if not opening or opening[0] != 1 or opening[1] not in SUITS:
        return None
    at = next((i for i in range(first + 1, len(calls)) if calls[i][1] != 'Pass'), None)
    if at is None or calls[at][0] != player or at - first == 3:
        return None                         # not mine; or 1x P P 2y, balancing
    bid = parse_bid(calls[at][1])
    if not bid or bid[1] not in SUITS or bid[1] == opening[1] or bid[0] > 3:
        return None
    cheapest = 1 if SUITS.index(bid[1]) > SUITS.index(opening[1]) else 2
    return at if bid[0] == cheapest + 1 else None


#: Jam over partner's weak jump overcall (the user's board, 2026-11-01:
#: 1♦ 2♠ (X) 4♠ on four spades, "to compete to the level of our fit and jam
#: the auction ... more likely white vs red, otherwise just 3♠"). With a
#: ten-card fit my first call is game, at the vulnerabilities JAM_WJO_VUL
#: names: 'fav' (we are not vulnerable, they are), 'white' (we are not
#: vulnerable), 'any', or None for off. The user picked 'white' (2026-11-02):
#: 3 x 3,000 fresh deals, with OWN_SUIT_RAISED and the jump overcaller's
#: pass, +0.15 a board against +0.05 for 'fav' (BIDDING.md).
JAM_WJO_VUL = 'white'


def _jam_wjo_ok(ctx: Ctx) -> bool:
    if JAM_WJO_VUL is None or weak_jump_overcall(ctx.pd, ctx.calls) is None:
        return False
    v = ctx.auction.vulnerability
    ns = ctx.me in ('North', 'South')
    we = v == 'Both' or v == ('N/S' if ns else 'E/W')
    they = v == 'Both' or v == ('E/W' if ns else 'N/S')
    return {'fav': not we and they, 'white': not we, 'any': True}[JAM_WJO_VUL]


#: Jam over partner's simple major overcall (the user's training deal 30,
#: 2026-11-04: P P 1S 2H 2S with AJ752 JT632 J4 J, "west should just jam 4H
#: immediately"). With five-card support, my first call is game, at the
#: vulnerabilities JAM_OVERCALL_VUL names ('white', 'any', None for off).
#: Fresh deals, 3 x 2,000: 'any' +0.14, +0.33, +0.58 a board; 'white' +0.06,
#: +0.20, +0.23; only after they bid again +0.05, +0.10. The user picked 'any'.
JAM_OVERCALL_VUL: str | None = 'any'


def _jam_overcall_ok(ctx: Ctx) -> bool:
    if JAM_OVERCALL_VUL is None or ctx.we_opened or len(ctx.ours) != 1 or ctx.ours[0][0] != ctx.pd:
        return False
    x = strain_of(ctx.seq[0])
    if x not in MAJORS or _jump(ctx, 0):
        return False
    first = next(i for i, (w, c) in enumerate(ctx.calls) if c != 'Pass')
    if strain_of(ctx.calls[first][1]) == x:
        return False
    at = ctx.calls.index(ctx.ours[0])
    if any(c != 'Pass' and w not in (ctx.me, ctx.pd) and w != ctx.calls[first][0]
           for w, c in ctx.calls[first + 1:at]):
        return False                     # partner's call came after both of them bid
    v = ctx.auction.vulnerability
    we = v == 'Both' or v == ('N/S' if ctx.me in ('North', 'South') else 'E/W')
    return {'white': not we, 'any': True}[JAM_OVERCALL_VUL]


def _jam_spot(ctx: Ctx) -> str | None:
    """The game call partner's pre-empt asks of my first call, or None."""
    if not JAM_GAME or ctx.i_am_opener() or ctx.seq[1:] or not ctx.seq:
        return None
    if not ctx.we_opened and not _jam_wjo_ok(ctx) and not _jam_overcall_ok(ctx):
        return None
    if any(w == ctx.me for w, _ in ctx.calls[ctx.calls.index(ctx.ours[0]) + 1:]):
        return None                      # not my first call: the jam is now or never
    x = strain_of(ctx.seq[0])
    if x not in SUITS or level_of(ctx.seq[0]) not in JAM_OPENINGS or ctx.seq[0] == '2C' \
            or (x in MINORS and not JAM_MINORS):
        return None
    if not ctx.theirs and (not JAM_UNCONTESTED or level_of(ctx.seq[0]) == 1):
        return None
    if FOURTH_SEAT_RAISE and ctx.we_opened and _fourth_seat_two(ctx):
        return None                      # a sound opening after three passes, not a pre-empt
    if not JAM_OVER_BIDS and any(c != 'X' for _, c in ctx.theirs):
        return None
    game = f"4{x}" if x in MAJORS else f"5{x}"
    return game if ctx.ok(game) else None


def _jam_game(ctx: Ctx) -> tuple | None:
    game = _jam_spot(ctx)
    if game is None:
        return None
    x = strain_of(game)
    if ctx.h.len[x] + _partner_length(ctx, x) >= JAM_FIT:
        return game, JAM_ALERT.format(SYM[x])
    return None


def _after_jam(ctx: Ctx) -> tuple | None:
    """After the jump to game in the jam seat the contract is placed: the
    pre-empter passes over what they bid next (else 3♦ X 5♦ went on to 6♦
    and 7♦). With JAM_NEVER_AGAIN both of us pass whatever they bid, for
    the rest of the auction."""
    if not JAM_GAME or len(ctx.seq) < 2 or not ctx.legal:
        return None
    if not JAM_NEVER_AGAIN and (not ctx.i_am_opener() or len(ctx.seq) != 2):
        return None
    jammer = ctx.ours[1][0]
    if ctx.ours[0][0] == jammer:
        return None
    at = ctx.calls.index(ctx.ours[1])
    before = Ctx(jammer, [], _replay(ctx.auction, at))
    if ctx.seq[1] == _jam_spot(before):
        lott = _jam_opener_lott(ctx)
        if lott:
            return lott
        return 'Pass', "The contract is placed." if JAM_NEVER_AGAIN else "Partner placed the contract."
    return None


#: After partner's jump to game in my one-level major and their bid over it,
#: the opener still counts the fit by total tricks: the jump shows four or
#: more, so with seven of my own (11 together) I compete to the five level,
#: never past LOTT_MAX. The jump describes partner's hand; it does not place
#: the contract for a one-level opener, whose length is still unknown. Fresh
#: deal 117 seed 7M: 1♥ (2♥) 4♥ (4♠) P on ♥AKT9754 ♠-, 4♠ made with an
#: overtrick where 5♥ was one down (the user, 2026-12-01). False: pass.
JAM_OPENER_LOTT = True


def _jam_opener_lott(ctx: Ctx) -> tuple | None:
    if not JAM_OPENER_LOTT or not ctx.i_am_opener() or len(ctx.seq) != 2:
        return None
    x = strain_of(ctx.seq[0])
    if x not in MAJORS or level_of(ctx.seq[0]) != 1 or ctx.seq[1] != f"4{x}":
        return None
    last = ctx.calls[-1][1]
    if not parse_bid(last) or ctx.calls[-1][0] == ctx.pd:
        return None
    total = ctx.h.len[x] + max(4, _partner_length(ctx, x))
    call = ctx.cheapest(x, 4)
    if call and level_of(call) <= min(LOTT_MAX, total - 6):
        return call, LOTT_ALERT
    return None


def _replay(auction: AuctionState, n: int) -> AuctionState:
    a = AuctionState(dealer=auction.dealer, vulnerability=auction.vulnerability)
    for who, call in auction.calls[:n]:
        a.apply_call(who, call)
    return a


def jam_alert(player: str, cards: list[Card], auction: AuctionState, decision: tuple) -> tuple:
    """Any branch's game bid in the jam seat reads JAM_ALERT, so the same call
    in the same auction says the same thing whoever holds it."""
    if JAM_GAME and decision[0] == _jam_spot(Ctx(player, cards, auction)):
        return decision[0], JAM_ALERT.format(SYM[strain_of(decision[0])])
    return decision


#: A major game, not 3NT, on a known eight-card major fit (the user's call,
#: 2026-10-23): instead of bidding 3NT, or passing partner's 3NT, bid 4M when
#: my length and what partner's bids have shown (a natural notrump bid shows
#: two) make eight. A fit both of us have bid is left alone: 1M-2M-3NT is
#: already a choice of games (roadmap 3.7). +1.72 a board; see BIDDING.md.
MAJOR_OVER_3NT = True


def _major_over_notrump(ctx: Ctx, decision: tuple | None) -> tuple | None:
    if not MAJOR_OVER_3NT or decision is None:
        return None
    hb = ctx.auction.highest_bid
    standing = (decision[0] == 'Pass' and hb is not None and (hb[0], hb[1]) == (3, 'NT')
                and hb[2] == ctx.pd and ctx.auction.doubled == 'None')
    if decision[0] != '3NT' and not standing:
        return None
    best = None
    opened = _nt_overcall_opening(ctx)
    for s in MAJORS:
        if _agreed(ctx, s) or s == opened:    # their suit: it splits badly
            continue
        nt = _nt_length(ctx)
        n = ctx.h.len[s] + (nt if _transferred(ctx, s) else (_partner_length(ctx, s) or nt))
        if n >= 8 and ctx.ok(f"4{s}") and (best is None or n > best[0]):
            best = (n, s)
    if best is None:
        return None
    return f"4{best[1]}", TO_PLAY


#: Bid the fit, not notrump (the Fable review, finding 4, 2026-11-12): where
#: a rule is about to bid 3NT "To play" (FIT_OVER_3NT) or 2NT (FIT_OVER_2NT)
#: and the auction has shown an eight-card fit, bid that suit at the same
#: level or one lower (FIT_NT_MAX_DOWN levels). Never higher. On for 3NT
#: (the user, 2026-11-12); 2NT measured flat and stays off.
FIT_OVER_3NT = True
FIT_OVER_2NT = False
FIT_NT_MAX_DOWN = 1
#: Not in our notrump system (our 1NT/2NT, or 2C-2D-2NT): there the two- and
#: three-level calls are Stayman and transfers (1NT P 3NT became 2C "To play",
#: answered as Stayman). And partner's New Minor Forcing shows no length in
#: the minor (1D 1H 1NT 2C 3NT became 3C, passed with seven hearts). The
#: Opus review of v0.1.5-alpha, 2026-11-12.
FIT_NT_GUARDS = True


def _new_minor_forcing(seq: list[str], i: int) -> bool:
    """Is our call i responder's New Minor Forcing (1x 1M 1NT 2m)?"""
    return (i == 3 and len(seq) > 3 and level_of(seq[0]) == 1 and strain_of(seq[0]) in SUITS
            and level_of(seq[1]) == 1 and strain_of(seq[1]) in MAJORS and seq[2] == '1NT'
            and seq[3] == ('2D' if strain_of(seq[0]) == 'C' else '2C'))


def _in_notrump_system(ctx: Ctx) -> bool:
    seq = ctx.seq
    return bool(seq) and (seq[0] in ('1NT', '2NT') or ctx.nt_overcall
                          or (seq[:3] == ['2C', '2D', '2NT'] and not ctx.natural))


def _fit_over_notrump(ctx: Ctx, decision: tuple | None) -> tuple | None:
    if decision is None or decision[0] not in ('3NT', '2NT'):
        return None
    if decision[0] == '3NT' and (not FIT_OVER_3NT or decision[1] != TO_PLAY):
        return None
    if decision[0] == '2NT' and not FIT_OVER_2NT:
        return None
    if 'rtificial' in decision[1] or ctx.auction.doubled != 'None':
        return None
    if FIT_NT_GUARDS and _in_notrump_system(ctx):
        return None
    nmf = None
    if FIT_NT_GUARDS:
        nmf = next((strain_of(c) for i, (w, c) in enumerate(ctx.ours)
                    if w == ctx.pd and _new_minor_forcing(ctx.seq, i)), None)
    lvl = level_of(decision[0])
    theirs = _their_suits(ctx)
    best = None
    for s in SUITS:
        if s in theirs:
            continue
        nt = _nt_length(ctx)
        shown = 0 if s == nmf else (_partner_length(ctx, s) or 0)
        n = ctx.h.len[s] + (nt if _transferred(ctx, s) else shown)
        if n < 8:
            continue
        for l in range(max(1, lvl - FIT_NT_MAX_DOWN), lvl + 1):
            call = f"{l}{s}"
            if ctx.ok(call):
                key = (n, s in MAJORS, -l)
                if best is None or key > best[0]:
                    best = (key, call)
                break
    if best is None:
        return None
    return best[1], TO_PLAY


#: No 3NT on a minor fit with a suit nobody has stopped (the user's deal,
#: 2026-11-12: 1♦ 1♥ 1♠ 3♦ 3NT on ♠KQJ9 ♥A94 ♦AQT85 ♣4 opposite ♠T ♥KQJ5
#: ♦KJ42 ♣Q972, -100 with 5♦ cold). Where a rule is about to bid 3NT "To
#: play", the auction has shown an eight-card minor fit, and I hold
#: MINOR_SHORT or fewer cards in a suit partner hasn't shown, bid five of
#: the minor instead, or (MINOR_NO_3NT_PASS) pass partner's three of it
#: where the auction is not game forcing. 3 x 5,000 fresh deals: five +0.28
#: a board, four +0.24, pass +0.31 (but it passed game forces), pass when not
#: game forced +0.30 (t = +3.8 to +4.2, 104 of 115 changed auctions better).
#: A doubleton as short too (MINOR_SHORT = 2) +0.29, three times the changes
#: and a third of them worse.
MINOR_NO_3NT = True
MINOR_NO_3NT_PASS = True
MINOR_NO_3NT_LEVEL = 5
MINOR_SHORT = 1


def _minor_not_notrump(ctx: Ctx, decision: tuple | None) -> tuple | None:
    if not MINOR_NO_3NT or decision is None or decision[0] != '3NT' or decision[1] != TO_PLAY:
        return None
    if ctx.auction.doubled != 'None' or _in_notrump_system(ctx):
        return None
    theirs = _their_suits(ctx)
    best = None
    for m in MINORS:
        if m in theirs:
            continue
        shown = _partner_length(ctx, m)
        n = ctx.h.len[m] + shown
        if shown and n >= 8 and (best is None or n > best[0]):
            best = (n, m)
    if best is None:
        return None
    m = best[1]
    mine = {shown_suit(ctx.seq, i, ctx.natural, ctx.contest) for i, (w, _) in enumerate(ctx.ours) if w == ctx.me}
    short = [s for s in SUITS if s != m and ctx.h.len[s] <= MINOR_SHORT
             and not _partner_length(ctx, s) and s not in mine]
    if not short:
        return None
    hb = ctx.auction.highest_bid
    if (MINOR_NO_3NT_PASS and hb is not None and (hb[0], hb[1], hb[2]) == (3, m, ctx.pd)
            and not _game_forced(ctx.seq, ctx)):
        return 'Pass', "Declining the invitation."
    call = ctx.cheapest(m, MINOR_NO_3NT_LEVEL)
    if call and level_of(call) <= 5:
        return call, TO_PLAY
    return None


#: The minor-suit game bar by fit length (study, 2026-11-28; all off). Today
#: a minor game has no bar of its own: the rules bid 3NT on GAME and
#: `_minor_not_notrump` turns some of those into 5m. GAME_MINOR_8/9/10 give
#: an eight-, nine- and ten-plus-card known fit (my length plus what partner's
#: bids have shown, `_partner_length`) its own bar on judgement points plus
#: partner's shown minimum (`_partner_min`), no fit bonus. Where a rule stops
#: below game in our minor (Pass of our partscore, or a non-forcing bid of the
#: minor below five) with that many, bid five of it. GAME_MINOR_DOWN also
#: takes a 3NT or 5m "To play" back to a partscore below the bar, where the
#: auction is not game forcing. GAME_MINOR_NT_FIT: with a known fit of this
#: many, a 3NT "To play" becomes 5m (5m beats 3NT double dummy on 9+ fits).
GAME_MINOR_8: int | None = 38
GAME_MINOR_9: int | None = None
GAME_MINOR_10: int | None = None
GAME_MINOR_DOWN = True
#: ...where our side overcalled: False keeps a 3NT (True) or every call (None) as it was.
GAME_MINOR_DOWN_OVERCALL: bool | None = False
GAME_MINOR_NT_FIT: int | None = None
#: The user's idea (2026-11-28): with a known 9- or 10-card minor fit and
#: MINOR_INVITE_9/10 or more (judgement points plus partner's shown minimum)
#: where a rule would stop, bid four of the minor, invitational; partner bids
#: five with MINOR_INVITE_EXTRA points over the minimum its bids showed, else
#: passes. MINOR_INVITE_CONTESTED: invite when they have bid too.
MINOR_INVITE_9: int | None = None
MINOR_INVITE_10: int | None = None
MINOR_INVITE_EXTRA = 3
MINOR_INVITE_CONTESTED = True
MINOR_INVITE_ALERT = "Invitational to five."


def _our_minor_fit(ctx: Ctx) -> tuple | None:
    """(fit length, minor) of our longest known 8+ minor fit, None if there
    is none, or if a major fit of 8+ is known."""
    theirs = _their_suits(ctx)
    lens = {s: ctx.h.len[s] + _partner_length(ctx, s) for s in SUITS}
    if MINOR_REBID_READ_FIVE and ctx.we_opened and ctx.opener == ctx.pd:
        x = strain_of(ctx.seq[0])
        rebids = [c for w, c in ctx.ours[1:] if w == ctx.pd and strain_of(c) == x]
        if x in MINORS and level_of(ctx.seq[0]) == 1 and rebids and _partner_length(ctx, x) < 5:
            lens[x] = ctx.h.len[x] + 5       # 1m then 2m: five or six, never four
    if any(lens[s] >= 8 and _partner_length(ctx, s) for s in MAJORS):
        return None
    best = None
    for m in MINORS:
        if m in theirs or not _partner_length(ctx, m) or lens[m] < 8:
            continue
        if best is None or lens[m] > best[0]:
            best = (lens[m], m)
    return best


def _my_parity(ctx: Ctx) -> int:
    if ctx.we_opened:
        return 0 if ctx.i_am_opener() else 1
    return 0 if ctx.ours and ctx.ours[0][0] == ctx.me else 1


def _minor_game_bar(ctx: Ctx, decision: tuple | None) -> tuple | None:
    bars = {8: GAME_MINOR_8, 9: GAME_MINOR_9, 10: GAME_MINOR_10}
    if decision is None or (all(b is None for b in bars.values()) and GAME_MINOR_NT_FIT is None
                            and MINOR_INVITE_9 is None and MINOR_INVITE_10 is None):
        return None
    if ctx.auction.doubled != 'None' or _in_notrump_system(ctx) or _owns_artificial(ctx):
        return None
    if MINOR_SHOW_SHORT and _minor_short_answer(ctx):
        return None                      # the shortness exchange has judged game
    fit = _our_minor_fit(ctx)
    if fit is None:
        return None
    n, m = fit
    call, alert = decision
    five = f"5{m}"
    hb = ctx.auction.highest_bid
    ours_high = hb is None or hb[2] in (ctx.me, ctx.pd)
    if GAME_MINOR_NT_FIT is not None and n >= GAME_MINOR_NT_FIT and call == '3NT' \
            and alert == TO_PLAY and ctx.ok(five):
        return five, TO_PLAY
    invite = _minor_invite(ctx, decision, n, m)
    if invite:
        return invite
    bar = bars[min(n, 10)]
    if bar is None:
        return None
    est = ctx.h.judge + _partner_min(ctx.seq, 1 - _my_parity(ctx), ctx.natural)
    cur = ctx.current()
    below = cur is None or rank_of(cur) < rank_of('3NT') or (strain_of(cur) == m and level_of(cur) < 5)
    if est >= bar and ours_high and below and ctx.ok(five):
        low = 'forcing' in alert.lower() or 'artificial' in alert.lower()
        if not low and (call == 'Pass' or (strain_of(call) == m and level_of(call) < 5)):
            return five, TO_PLAY
    keep = not ctx.we_opened and (GAME_MINOR_DOWN_OVERCALL is None
                                  or (GAME_MINOR_DOWN_OVERCALL is False and call == '3NT'))
    if GAME_MINOR_DOWN and est < bar and alert == TO_PLAY and call in ('3NT', five) \
            and not keep and not _game_forced(ctx.seq, ctx):
        last = ctx.partners()[-1] if ctx.partners() else None
        if last and strain_of(last) == m and hb is not None and hb[2] == ctx.pd:
            return 'Pass', "No game."
        low = ctx.cheapest(m)
        if low and level_of(low) <= 4:
            return low, natural(m)
    return None


def _minor_invite(ctx: Ctx, decision: tuple, n: int, m: str) -> tuple | None:
    """Four of our minor, invitational, where a rule would stop below it."""
    lo = MINOR_INVITE_9 if n == 9 else MINOR_INVITE_10 if n >= 10 else None
    if lo is None or (ctx.theirs and not MINOR_INVITE_CONTESTED):
        return None
    call, alert = decision
    hb = ctx.auction.highest_bid
    if hb is not None and hb[2] not in (ctx.me, ctx.pd):
        return None
    four = f"4{m}"
    cur = ctx.current()
    if not ctx.ok(four) or (cur is not None and rank_of(cur) >= rank_of('3NT')):
        return None
    low = 'forcing' in alert.lower() or 'artificial' in alert.lower()
    if low or not (call == 'Pass' or (strain_of(call) == m and level_of(call) < 4)):
        return None
    if ctx.h.judge + _partner_min(ctx.seq, 1 - _my_parity(ctx), ctx.natural) < lo:
        return None
    return four, MINOR_INVITE_ALERT


def _minor_invite_answer(ctx: Ctx) -> tuple | None:
    """Partner's 4m raised our minor partscore: five with a maximum."""
    if MINOR_INVITE_9 is None and MINOR_INVITE_10 is None:
        return None
    if len(ctx.seq) < 2 or ctx.ours[-1][0] != ctx.pd or ctx.auction.doubled != 'None':
        return None
    if ctx.theirs and not MINOR_INVITE_CONTESTED:
        return None                      # their bids leave our 4m natural, not an invitation
    last = ctx.seq[-1]
    m = strain_of(last)
    if level_of(last) != 4 or m not in MINORS or not ctx.h.len[m]:
        return None
    if not any(strain_of(c) == m and level_of(c) < 4 for c in ctx.seq[:-1]):
        return None
    at = max(k for k, (w, c) in enumerate(ctx.calls) if w == ctx.pd and c == last)
    before = [(w, c) for w, c in ctx.calls[:at] if c not in ('Pass', 'X', 'XX')]
    if not before or before[-1][0] not in (ctx.me, ctx.pd) or rank_of(before[-1][1]) >= rank_of('3NT'):
        return None                      # the invitation raised our own partscore
    if _in_notrump_system(ctx) or _owns_artificial(ctx):
        return None
    if ctx.h.judge - _partner_min(ctx.seq, _my_parity(ctx), ctx.natural) >= MINOR_INVITE_EXTRA \
            and ctx.ok(f"5{m}"):
        return f"5{m}", TO_PLAY
    return 'Pass', "Declining the invitation."


def _owns_artificial(ctx: Ctx) -> bool:
    """Has our side made a suit bid that does not show its suit (a cuebid,
    a transfer, an artificial 2C, new minor forcing)? Then the fit reading is
    not trusted. `shown_suit` reads new minor forcing (1x 1y 1NT 2m) as clubs
    or diamonds, so it is checked here."""
    seq = ctx.seq
    if (len(seq) >= 4 and level_of(seq[0]) == 1 and strain_of(seq[0]) in SUITS
            and level_of(seq[1]) == 1 and strain_of(seq[1]) in SUITS and seq[2] == '1NT'
            and seq[3] == ('2D' if seq[0] == '1C' else '2C')):
        return True
    return any(strain_of(c) in SUITS and shown_suit(ctx.seq, i, ctx.natural, ctx.contest) != strain_of(c)
               for i, c in enumerate(ctx.seq))


def _agreed(ctx: Ctx, s: str) -> bool:
    """Have both of us bid `s` naturally?"""
    return all(any(w == who and strain_of(c) == s and shown_suit(ctx.seq, i, ctx.natural, ctx.contest) == s
                   for i, (w, c) in enumerate(ctx.ours)) for who in (ctx.me, ctx.pd))


def _transferred(ctx: Ctx, s: str) -> bool:
    """Did I show `s` with a transfer? Then partner's bid of it completed the
    transfer and shows no length of its own."""
    return any(w == ctx.me and shown_suit(ctx.seq, i, ctx.natural, ctx.contest) == s and strain_of(c) != s
               for i, (w, c) in enumerate(ctx.ours))


def _nt_length(ctx: Ctx) -> int:
    """Partner's natural notrump bid shows a balanced hand: 2+ in every suit."""
    return 2 if any(w == ctx.pd and strain_of(c) == 'NT' for w, c in ctx.ours) else 0


def _over_their_contract(ctx: Ctx, values: bool) -> tuple:
    if values and ctx.ok('X'):
        return 'X', "Penalty: our side has the values for game."
    return 'Pass', OVER_THEIRS


def continuation(ctx: Ctx) -> tuple:
    """Anything the explicit tables above do not cover: find the fit, then
    the level -- game forced, invited, or a partscore."""
    seq = ctx.seq
    h = ctx.h
    me_parity = 0 if ctx.i_am_opener() else 1
    if not ctx.we_opened:
        me_parity = 0 if ctx.ours and ctx.ours[0][0] == ctx.me else 1
    p_parity = 1 - me_parity
    pmin = _partner_min(seq, p_parity, ctx.natural)
    plen = _shown_lengths(seq, p_parity, ctx.natural, ctx.contest)
    mylen = _shown_lengths(seq, me_parity, ctx.natural, ctx.contest)
    trump = agreed_trump(seq, ctx.natural, ctx.contest)
    two = _our_two_suiter(ctx) if TWO_SUITER_READ else None
    shows = TWO_SUITED_MIN
    if not two and OVERCALL_READ:
        two = _our_two_level_overcall(ctx)
        shows = OVERCALL_2[0] - (BALANCE_DISCOUNT if BALANCE and _balanced_in(ctx) else 0)
    if two:
        pmin = shows if p_parity == 0 else 0
        plen = _two_suiter_lengths(seq, p_parity, two)
        mylen = _two_suiter_lengths(seq, me_parity, two)
        trump = next((s for s in SUITS if plen[s] and mylen[s]
                      and plen[s] + mylen[s] >= 8), None)
    elif OVER_1NT_2C and not ctx.we_opened and seq[0] == '2C':
        pmin = OVERCALL_2[0] if p_parity == 0 else 0     # (1NT) 2♣: Cappelletti
    elif FOURTH_SEAT_FLOOR and ctx.we_opened and p_parity == 0 and _fourth_seat_two(ctx):
        pmin = max(pmin, FOURTH_SEAT[0])                 # P P P 2x: sound, not weak
    comb = h.judge + pmin
    gf = _game_forced(seq, ctx) and not two
    current = ctx.current()
    cur_rank = rank_of(current) if current else -1
    partner_last = ctx.partners()[-1] if ctx.partners() else None

    fits = [s for s in SUITS if plen[s] and plen[s] + h.len[s] >= 8]
    if trump and trump not in fits:
        fits.append(trump)
    fit = None
    if fits:
        fit = max(fits, key=lambda s: (s in MAJORS, plen[s] + h.len[s], SUITS.index(s)))

    if partner_last and level_of(partner_last) >= 6:
        return 'Pass', "Partner placed the contract."
    hb = ctx.auction.highest_bid
    theirs_hold = THEIR_CONTRACT_DOUBLE and hb is not None and hb[2] not in (ctx.me, ctx.pd)
    values = gf or comb >= GAME or any(_is_game_bid(c) for c in seq) \
        or (VALUES_AT_FOUR and any(level_of(c) >= 4 for c in seq))
    if fit:
        if trump == fit and comb >= SLAM and ctx.ok('4NT') and cur_rank < rank_of('4NT') \
                and '4NT' not in seq:
            return '4NT', f"Keycard Blackwood for {SYM[fit]}. Artificial."
        comb += _fit_bonus(h, fit, plen[fit])
        if fit in MAJORS:
            if comb >= GAME_MAJOR or gf:
                if cur_rank >= rank_of(f"4{fit}"):
                    if theirs_hold:
                        return _over_their_contract(ctx, values)
                    return 'Pass', "Game reached."
                return f"4{fit}", TO_PLAY
            call = ctx.cheapest(fit, 2)
            if comb >= GAME_MAJOR - 2 and call and level_of(call) <= 3:
                return call, natural(fit)
            if partner_last and strain_of(partner_last) == fit:
                return 'Pass', "No game."
            if call and level_of(call) <= 2:
                return call, natural(fit)
            return 'Pass', "No game."
        if comb >= GAME or gf:
            if cur_rank < rank_of('3NT') and h.balanced:
                return '3NT', TO_PLAY
            if comb >= 29 and cur_rank < rank_of(f"5{fit}"):
                return f"5{fit}", TO_PLAY
            if cur_rank < rank_of('3NT'):
                return '3NT', TO_PLAY
            if theirs_hold:
                return _over_their_contract(ctx, values)
            return 'Pass', "Game reached."
        if partner_last and strain_of(partner_last) == fit:
            return 'Pass', "No game."
        call = ctx.cheapest(fit, 2)
        if call and level_of(call) <= 3:
            return call, natural(fit)
        return 'Pass', "No game."

    if current and level_of(current) >= 4 or current in ('3NT',):
        if theirs_hold:
            return _over_their_contract(ctx, values)
        return 'Pass', "Game reached."
    if gf or comb >= GAME:
        for s in SUITS:
            if h.len[s] >= 6 and not mylen[s]:
                call = ctx.cheapest(s, 2)
                if call and rank_of(call) < rank_of('3NT'):
                    return call, natural(s)
        if GF_NO_FIT_SUITS and gf and not _major_over_notrump(ctx, ('3NT', TO_PLAY)):
            for s in SUITS:     # partner bid it twice, so 6+, and I have two
                if sum(1 for c in ctx.partners() if strain_of(c) == s) >= 2 and h.len[s] >= 2 \
                        and not mylen[s]:
                    call = ctx.cheapest(s, 4 if s in MAJORS else 3)
                    if call and level_of(call) <= (4 if s in MAJORS else 3):
                        return call, (TO_PLAY if s in MAJORS else
                                      f"Support for partner's rebid {SYM[s]}. Game forcing.")
            for s in SUITS:     # my own suit, six cards: rebid it
                if h.len[s] >= 6 and mylen[s]:
                    call = ctx.cheapest(s, 2)
                    if call and rank_of(call) < rank_of('3NT'):
                        return call, f"6+ {SYM[s]}. Game forcing."
        if GF_2NT and gf and ctx.ok('2NT') and _forced_to_game(ctx) \
                and not _major_over_notrump(ctx, ('3NT', TO_PLAY)):
            return '2NT', GF_2NT_ALERT
        if ctx.ok('3NT'):
            return '3NT', TO_PLAY
        return 'Pass', "Game reached."
    if partner_last and _forcing(ctx, partner_last):
        # Never their suit: a natural bid there reads as a cuebid. And never
        # a three-card suit (the user's rule, 2026-10-29): pass instead.
        s = h.longest([x for x in SUITS if x not in _their_suits(ctx)] or SUITS)
        call = ctx.cheapest(s, 1)
        if call and level_of(call) <= 3 and h.len[s] >= FORCED_SUIT_MIN:
            return call, natural(s)
    run = _misfit_run(ctx, mylen)
    if run:
        return run
    return 'Pass', "No game."


#: The fewest cards a forced natural bid of my longest unbid suit needs.
FORCED_SUIT_MIN = 4
#: Partner's natural suit is doubled for penalty, I am short in it and hold
#: MISFIT_RUN or more cards of a suit I bid myself: run back to my suit
#: rather than leave partner there (seed 9M deal 935: 1♥ (2NT) 3♠ (X),
#: North passed on ♠K3 ♥AQJT942, -1,100, when 3♥ made). Never past the
#: four level. None is off.
MISFIT_RUN: int | None = 7


def _misfit_run(ctx: Ctx, mylen: dict) -> tuple | None:
    if not MISFIT_RUN:
        return None
    hb = ctx.auction.highest_bid
    if not hb or hb[2] != ctx.pd or ctx.auction.doubled != 'X' or hb[1] not in SUITS:
        return None
    if ctx.h.len[hb[1]] > 2:
        return None
    k = max(i for i, (w, _) in enumerate(ctx.ours) if w == ctx.pd)
    if shown_suit(ctx.seq, k, ctx.natural, ctx.contest) != hb[1]:
        return None                     # partner's bid was artificial
    for s in sorted(SUITS, key=lambda x: -ctx.h.len[x]):
        if s != hb[1] and mylen[s] and ctx.h.len[s] >= MISFIT_RUN:
            call = ctx.cheapest(s, 2)
            if call and level_of(call) <= 4:
                return call, f"{MISFIT_RUN}+ {SYM[s]}, misfit: running from the double."
    return None


def _forcing(ctx: Ctx, call: str) -> bool:
    """Is partner's last call, `call`, an artificial suit bid? Read at
    partner's own place in our auction, not at its end: when my notrump came
    after it (1S-1NT), the last call shows no suit and partner's natural
    suit read as forcing."""
    seq = ctx.seq
    i = max(k for k, (w, _) in enumerate(ctx.ours) if w == ctx.pd)
    if shown_suit(seq, i, ctx.natural, ctx.contest) is None and strain_of(call) in SUITS:
        return True
    return False


# ── Contested auctions ────────────────────────────────────────────────────────

#: Partner bid two suits and I have not bid: with as many cards in the first
#: suit as in the second, or more, go back to the first at the same level
#: (the user's call, 2026-11-21, on a training board: (2♠) 3♥ (4♠) P (P) 5♦
#: (X) passed out on ♠9 ♥9873 ♦A ♣KQ98743, -500, with four hearts opposite
#: five). The first suit is the longer or as long, so equal length goes back
#: too. There was no rule here: `_advance` read only partner's first call,
#: so the second suit was never seen. Only the same level, never a level
#: higher: a preference that raises the contract is a decision this rule
#: does not make. Partner opened one of a suit or overcalled at the three
#: level or lower, and neither suit is theirs. BACK_TO_FIRST_DOUBLED takes
#: it over their double of the second suit too.
BACK_TO_FIRST = True
BACK_TO_FIRST_DOUBLED = True


def _back_to_first_suit(ctx: Ctx) -> tuple | None:
    if not BACK_TO_FIRST or ctx.mine():
        return None
    seq = ctx.seq
    if len(seq) != 2 or ctx.ours[0][0] != ctx.pd or ctx.ours[1][0] != ctx.pd:
        return None
    a, b = strain_of(seq[0]), strain_of(seq[1])
    if a not in SUITS or b not in SUITS or a == b:
        return None
    if shown_suit(seq, 0) != a or shown_suit(seq, 1) != b:
        return None
    if level_of(seq[0]) > (1 if ctx.we_opened else 3):
        return None
    theirs = {strain_of(c) for _, c in ctx.theirs}
    if a in theirs or b in theirs:
        return None
    hb = ctx.auction.highest_bid
    if hb is None or hb[2] != ctx.pd or hb[1] != b or ctx.auction.doubled == 'XX':
        return None
    if ctx.auction.doubled == 'X' and not BACK_TO_FIRST_DOUBLED:
        return None
    if not _prefers_first(ctx.h, a, b, a in MAJORS or not ctx.we_opened):
        return None
    call = f"{hb[0]}{a}"
    if not ctx.ok(call):
        return None
    return call, f"Preference to {SYM[a]}, partner's first suit."


def contested(ctx: Ctx) -> tuple | None:
    seq = ctx.seq
    # 1NT-(X) and friends: systems on.
    if ctx.we_opened and seq and seq[0] in ('1NT', '2NT', '2C') \
            and all(c == 'X' for _, c in ctx.theirs):
        if seq == [seq[0]] and seq[0] != '2C' and ctx.i_am_opener():
            # 1NT-(X)-Pass-(Pass): partner left it in. Systems on were read
            # as responder's, and the opener bid Stayman (training board 25).
            return 'Pass', "Partner left it in."
        return uncontested(ctx)
    # They only doubled our artificial bids for the lead: systems on.
    if LEAD_DOUBLE_SYSTEMS_ON and ctx.we_opened and _only_lead_doubles(ctx):
        return uncontested(ctx)
    # (1x)-1NT and they pass: systems on, as over our 1NT opening.
    if ctx.nt_overcall:
        return notrump(ctx, 0)
    if ctx.we_opened:
        return we_opened_contested(ctx)
    return they_opened(ctx)


#: Their suits are the suits their bids SHOW. Over their 1NT a transfer
#: (1NT P 2D) shows hearts, not diamonds, and Stayman shows no suit. Read as
#: their suit, the diamonds were barred to us: 1NT P 2D P 2H P P passed on
#: six diamonds (the gap analysis, 2026-11-04). Freeing the suit for every
#: hand lost (-0.04 a board, t -1.3: 3D straight over 2D went for 1,470),
#: so it is ours only to a hand that can bid it at the three level: 6+
#: cards and 12+ HCP (the user's rule; 3 auctions in 80,000 boards, +0.01).
#: Read as `_their_artificial` reads them: only while our side had passed.
#: Partner reads it from the auction (the PR #63 review: partner, without
#: the six cards, read our natural 3♦ over 1NT P 2♦ P 2♥ P P as a cuebid
#: and bid a suit of its own a fifth of the time): when our side's first bid
#: after their artificial bid is in its suit, the suit is ours for both.
THEIR_SHOWN_SUITS = True
SHOWN_SUIT_LEN = 6
SHOWN_SUIT_HCP = 12
SHOWN_SUIT_PARTNER = True


def _we_bid_it_first(ctx: Ctx, k: int, s: str) -> bool:
    """Is our side's first bid after their call `k` in the suit `s`?"""
    if not SHOWN_SUIT_PARTNER:
        return False
    first = next((c for w, c in ctx.calls[k + 1:]
                  if w in (ctx.me, ctx.pd) and c != 'Pass'), None)
    return first is not None and strain_of(first) == s


def our_suit_after_artificial(player: str, auction: AuctionState, s: str) -> bool:
    """Did our side's first bid after their artificial bid in `s` (a transfer,
    Stayman) name `s`? Then it is our suit, natural, not a cuebid
    (`ai._is_cuebid` asks), and partner reads it from the auction alone."""
    if not THEIR_SHOWN_SUITS:
        return False
    ctx = Ctx(player, [], auction)
    return any(w not in (ctx.me, ctx.pd) and strain_of(c) == s
               and _their_artificial(ctx, k) and _we_bid_it_first(ctx, k, s)
               for k, (w, c) in enumerate(ctx.calls))


def _their_suits(ctx: Ctx) -> list[str]:
    out = []
    for k, (w, c) in enumerate(ctx.calls):
        if w in (ctx.me, ctx.pd) or c == 'Pass':
            continue
        s = strain_of(c)
        if THEIR_SHOWN_SUITS and s in SUITS and (
                (ctx.h.len[s] >= SHOWN_SUIT_LEN and ctx.h.hcp >= SHOWN_SUIT_HCP)
                or _we_bid_it_first(ctx, k, s)) and _their_artificial(ctx, k):
            seq = [x for v, x in ctx.calls[:k + 1] if v not in (ctx.me, ctx.pd) and x != 'Pass']
            s = shown_suit(seq, len(seq) - 1)
        if s in SUITS and s not in out:
            out.append(s)
    if INTERFERENCE_READ:
        # Their cuebid of our suit is not their suit; their two-suiter's are.
        drop, add = ctx.contest[2]
        out = [s for s in out if s not in drop] + [s for s in add if s not in out]
    return out


def _last_their_bid(ctx: Ctx) -> str | None:
    for _, c in reversed(ctx.theirs):
        if parse_bid(c):
            return c
    return None


def we_opened_contested(ctx: Ctx) -> tuple | None:
    seq = ctx.seq
    h = ctx.h
    first = seq[0]
    x = strain_of(first)

    if first in ('1NT', '2NT', '2C'):
        return _nt_interference(ctx)
    if ctx.i_am_opener() and level_of(first) >= 2 and not ctx.partners():
        return 'Pass', "Pre-empted already."
    fourth = _fourth_seat_compete(ctx)
    if fourth:
        return fourth
    reopen = _reopening(ctx) or _answer_reopening(ctx) or _answer_extras_double(ctx)
    if reopen:
        return reopen
    splintered = _answer_competed_splinter(ctx)
    if splintered:
        return splintered
    reverse = (_contested_reverse(ctx) or _answer_contested_reverse(ctx)
               or _after_reverse_raise(ctx))
    if reverse:
        return reverse
    support = _after_support_double(ctx) or _support_minimum_2nt(ctx)
    if support:
        return support
    forced = _opener_over_forcing_response(ctx)
    if forced:
        return forced
    forced = _opener_over_one_level_response(ctx) or _responder_after_forced_rebid(ctx)
    if forced:
        return forced
    natural_2nt = _answer_natural_2nt(ctx)
    if natural_2nt:
        return natural_2nt

    defense = _two_suiter_response(ctx) or _after_two_suiter_double(ctx)
    if defense:
        return defense

    # Responder's first call over interference.
    if len(seq) == 1 and not ctx.i_am_opener() and level_of(first) == 1:
        return _respond_over_interference(ctx, x)

    # Opener's rebid: answer a negative double, or show support with a double.
    if ctx.i_am_opener() and level_of(first) == 1 and seq[1:] == ['X'] and \
            ctx.ours[1][0] == ctx.pd:
        answer = _answer_negative(ctx, x)
        if answer:
            return answer
    unusual = _unusual_cue_reply(ctx)
    if unusual:
        return unusual
    cue = _cuebid_raise_reply(ctx)
    if cue:
        return cue
    artificial = _their_artificial(ctx, len(ctx.calls) - 1)
    if artificial and LEAD_DOUBLE:
        lead = _lead_double(ctx)
        if lead:
            return lead
    sxx = _support_redouble(ctx) or _after_support_pass(ctx)
    if sxx:
        return sxx
    balanced_nt = _balanced_after_balance(ctx)
    if balanced_nt:
        return balanced_nt
    hb = ctx.auction.highest_bid
    if (ctx.i_am_opener() and level_of(first) == 1 and len(seq) == 1 and not artificial
            and h.hcp >= 18 and ctx.ok('X') and hb and hb[2] not in (ctx.me, ctx.pd)):
        if not EXTRAS_DOUBLE:
            return 'Pass', "No double without a shape to defend."
        return 'X', "18+ HCP, extra values."
    if ctx.i_am_opener() and level_of(first) == 1 and len(seq) == 2:
        y = strain_of(seq[1])
        lb = _last_their_bid(ctx)
        if (y in SUITS and lb and level_of(seq[1]) == 1 and rank_of(lb) <= rank_of('2H')
                and h.len[y] == 3 and ctx.ok('X')
                and ctx.calls[-1][1] == lb):
            return 'X', f"Support double: exactly 3 {SYM[y]}."
    preference = (_negative_doubler_fit(ctx) or _negative_doubler_preference(ctx)
                  or _preference_stands(ctx) or _answer_fit_invite(ctx))
    if preference:
        return preference
    return _rebid_over_their_overcall(ctx)


#: Opener's 1NT after 1x P P 1y, their natural one-level balance: 18-19 HCP,
#: balanced, y stopped (the user's rule, 2026-12-22, "the same for any
#: 1X P P 1Y 1NT"). With 12-14 opener passes and 15-17 opened 1NT, so the
#: 18-19 hand is the one left; before it, every such hand passed ("no
#: double without a shape to defend") and the bidding box called 1NT
#: meaningless. HCP, as the 2NT rebid over their overcall (REBID_2NT).
BALANCED_AFTER_BALANCE = False


def _balanced_after_balance(ctx: Ctx) -> tuple | None:
    if not BALANCED_AFTER_BALANCE or not ctx.i_am_opener():
        return None
    i = next((k for k, (_, c) in enumerate(ctx.calls) if c != 'Pass'), None)
    if i is None or ctx.calls[i][0] != ctx.me or len(ctx.calls) != i + 4:
        return None
    (_, c0), (_, c1), (_, c2), (w3, c3) = ctx.calls[i:]
    y = strain_of(c3)
    if (level_of(c0) != 1 or c1 != 'Pass' or c2 != 'Pass' or w3 == ctx.pd
            or level_of(c3) != 1 or y not in SUITS or _their_artificial(ctx, i + 3)):
        return None
    h = ctx.h
    if (h.balanced and REBID_2NT[0] <= h.hcp <= REBID_2NT[1] and h.stopper(y)
            and ctx.ok('1NT')):
        return '1NT', f"{REBID_2NT[0]}-{REBID_2NT[1]} HCP, balanced, {SYM[y]} stopper."
    return None


#: Support redouble (the user's board, 2026-11-04): after 1x (P) 1y (X),
#: opener redoubles with exactly three of y, so a raise of y shows four and
#: any other call denies three. Responder answers it as a support double.
SUPPORT_XX = True


def _support_redouble(ctx: Ctx) -> tuple | None:
    seq = ctx.seq
    if (not SUPPORT_XX or not ctx.i_am_opener() or len(seq) != 2
            or level_of(seq[0]) != 1 or level_of(seq[1]) != 1
            or [c for _, c in ctx.theirs] != ['X'] or ctx.calls[-1][1] != 'X'
            or ctx.ours[1][0] != ctx.pd):
        return None
    y = strain_of(seq[1])
    if y in SUITS and strain_of(seq[0]) in SUITS and ctx.h.len[y] == 3 and ctx.ok('XX'):
        return 'XX', f"Support redouble: exactly 3 {SYM[y]}."
    return None


#: ...and when they bid over it and partner passes (no five, SUPPORT_X_FREE),
#: the fit is seven cards: opener with three and a minimum passes too.
#: 'xx' after the support redouble only, 'both' after the double too, None off.
SUPPORT_X_PASS: str | None = 'xx'
SUPPORT_X_PASS_HCP = 15


def _after_support_pass(ctx: Ctx) -> tuple | None:
    seq = ctx.seq
    if (not SUPPORT_X_PASS or not SUPPORT_X_FREE or not ctx.i_am_opener() or len(seq) != 3
            or seq[2] not in (('XX',) if SUPPORT_X_PASS == 'xx' else ('X', 'XX'))
            or level_of(seq[0]) != 1 or level_of(seq[1]) != 1 or ctx.ours[2][0] != ctx.me):
        return None
    y = strain_of(seq[1])
    at = max(i for i, (w, c) in enumerate(ctx.calls) if w == ctx.me and c == seq[2])
    after = ctx.calls[at + 1:]
    if (y not in SUITS or len(after) != 3 or not level_of(after[0][1])
            or after[1][1] != 'Pass' or after[2][1] != 'Pass'
            or ctx.h.len[y] != 3 or ctx.h.hcp >= SUPPORT_X_PASS_HCP):
        return None
    return 'Pass', f"No fifth {SYM[y]} opposite."


#: Opener after 1x (P) 1y (2z): a new suit shows extras; 2NT is 18-19.
REBID_NEW_SUIT_HCP = 16
REBID_2NT = (18, 19)
#: ...and with four of partner's major and 0-1 of their suit, a jump in
#: their suit (4z) is a splinter, game forcing: HCP plus dummy points for
#: the shortness (void 5, singleton 3) reach 19. Deal 329: 1♣ (P) 1♥ (2♦)
#: with ♠K752 ♥Q753 ♦— ♣AKQ63 raised to 2♥ and defended 3♦; 7♥ makes.
COMPETED_SPLINTER = True
COMPETED_SPLINTER_MIN = 19
SHORT_POINTS = {0: 5, 1: 3}


def _competed_splinter_call(y: str, z: str) -> str | None:
    """1x (P) 1y (2z) 4z: the splinter for major y in their suit z, when it
    sits below game in y."""
    if y not in MAJORS or z not in SUITS:
        return None
    call = f"4{z}"
    return call if rank_of(call) < rank_of(f"4{y}") else None


def _answer_competed_splinter(ctx: Ctx) -> tuple | None:
    """Responder after 1x (P) 1y (2z) 4z: partner's splinter, game forcing.
    Bid game in y. If they have bid over it, leave it to the fallback."""
    if ctx.i_am_opener() or len(ctx.seq) != 3:
        return None
    i = next((k for k, (_, c) in enumerate(ctx.calls) if c != 'Pass'), None)
    if i is None or len(ctx.calls) < i + 5:
        return None
    (w0, c0), (_, c1), (w2, c2), (_, c3), (w4, c4) = ctx.calls[i:i + 5]
    y, z = strain_of(c2), strain_of(c3)
    if (w0 != ctx.pd or w2 != ctx.me or w4 != ctx.pd or level_of(c0) != 1
            or c1 != 'Pass' or level_of(c2) != 1 or level_of(c3) != 2
            or c4 != _competed_splinter_call(y, z)):
        return None
    game = f"4{y}"
    if ctx.ok(game):
        return game, TO_PLAY
    return None


def _rebid_over_their_overcall(ctx: Ctx) -> tuple | None:
    """1x (P) 1y (2z): they overcalled partner's one-level response. Raise
    with four -- cheapest with 12-14, a jump with 15-17, game in a major with
    18+; else 2NT on 18-19 balanced with z stopped; else rebid a six-card
    suit, jumping with 15+; else a new four-card suit at the two level with
    16+; else pass. Exactly three of partner's suit is the support double's.
    The fallback raised every fit to the two level, 12 HCP or 18."""
    i = next((k for k, (_, c) in enumerate(ctx.calls) if c != 'Pass'), None)
    if i is None or len(ctx.calls) != i + 4 or not ctx.i_am_opener():
        return None
    (_, c0), (_, c1), (w2, c2), (_, c3) = ctx.calls[i:]
    x, y, z = strain_of(c0), strain_of(c2), strain_of(c3)
    if (level_of(c0) != 1 or x not in SUITS or c1 != 'Pass' or w2 != ctx.pd
            or level_of(c2) != 1 or y not in SUITS or y == x
            or level_of(c3) != 2 or z not in SUITS or z in (x, y)):
        return None
    h = ctx.h
    if h.len[y] == 3:
        return None
    splinter = _competed_splinter_call(y, z)
    if (COMPETED_SPLINTER and splinter and h.len[y] >= 4 and h.len[z] <= 1
            and h.hcp + SHORT_POINTS[h.len[z]] >= COMPETED_SPLINTER_MIN
            and ctx.ok(splinter)):
        return splinter, f"Splinter: 4+ {SYM[y]}, 0-1 {SYM[z]}. Game forcing."
    if h.len[y] >= 4:
        cheap = ctx.cheapest(y, 2)
        if cheap and (level_of(cheap) <= 3 or h.hcp >= NEG_COMPETED_JUMP_HCP):
            lvl = level_of(cheap)
            if h.hcp >= NEG_COMPETED_GAME_HCP and y in MAJORS:
                lvl = max(lvl, 4)
            elif h.hcp >= NEG_COMPETED_JUMP_HCP:
                lvl = min(lvl + 1, 4)
            call = f"{lvl}{y}"
            if call == cheap:
                return call, f"4+ {SYM[y]} support."
            if ctx.ok(call):
                return call, f"4+ {SYM[y]} support, {NEG_COMPETED_JUMP_HCP}+ HCP."
            return cheap, f"4+ {SYM[y]} support."
    if (h.balanced and REBID_2NT[0] <= h.hcp <= REBID_2NT[1] and h.stopper(z)
            and ctx.ok('2NT')):
        return '2NT', f"{REBID_2NT[0]}-{REBID_2NT[1]} HCP, balanced, {SYM[z]} stopper."
    if h.len[x] >= 6:
        cheap = ctx.cheapest(x, 2)
        if cheap and level_of(cheap) <= 3:
            call = f"{level_of(cheap) + 1}{x}"
            if h.hcp >= NEG_COMPETED_JUMP_HCP and level_of(cheap) <= 3 and ctx.ok(call):
                return call, f"6+ {SYM[x]}, {NEG_COMPETED_JUMP_HCP}+ HCP."
            return cheap, f"6+ {SYM[x]}."
    if h.hcp >= REBID_NEW_SUIT_HCP:
        new = [s for s in SUITS if s not in (x, y, z) and h.len[s] >= 4]
        if new:
            s = max(new, key=lambda s: (h.len[s], -SUITS.index(s)))
            call = ctx.cheapest(s, 2)
            if call and level_of(call) == 2:
                return call, f"4+ {SYM[s]}, {REBID_NEW_SUIT_HCP}+ HCP."
    return 'Pass', "No fit, nothing more to show."


#: Opener after 1x (y) 1NT (P) or 1x (y) 1z (P): a new suit at the two level
#: above x is a reverse, 16+ HCP and 5+ x, forcing one round, as when they
#: are silent (the user's call, 2026-11-03: 1♣ (1♠) 1NT (P) with
#: ♠— ♥AKQT2 ♦43 ♣AKQT95 passed, and 2♥ had no meaning). Experts (1996-2002
#: championships) reverse here on a median 18 HCP, 64% at 16+; over a
#: negative double the same call is not a reverse (median 13) and is left out.
#: On by the user's choice (2026-11-03), though on 3 x 4,000 deals filtered
#: for such an opener it lost (16+: -0.02/-0.09/-0.04 a board, 7 auctions
#: better, 42 worse; 18+ also lost; 5-5 only fired 3 times): the system
#: bids what it explains.
REVERSE_CONTESTED = True
REVERSE_HCP = 16
REVERSE_Z_LEN = 4
#: ...and responder with 4+ of opener's minor and 8+ JP raises it at once,
#: before notrump (the same deal: 5♣ makes, 3NT does not); opener bids game
#: with 6-5 or 5-5 in the two suits, or the values.
REVERSE_MINOR_RAISE = True
REVERSE_RAISE_SHAPE = 10
#: Responder's values opposite a reverse, judgement points: a major fit
#: raises (to game on GAME_MAJOR with the reverse's 16 and the fit), a minor
#: raises on REVERSE_GAME_JUDGE; 3NT needs NT_GAME less the reverse's 16
#: (the first measurement bid 3NT and 4M on 8 and lost).
REVERSE_GAME_JUDGE = 8
REVERSE_NT_JUDGE = 12
#: ...and opener over responder's 3z, the reverse suit raised short of game:
#: 4z on REVERSE_RAISE_SHAPE cards in x and z or REVERSE_EXTRA_HCP (review of
#: PR #62, 2026-11-03: 18 HCP 6-5 passed 3♥).
REVERSE_MAJOR_RAISE = True
REVERSE_EXTRA_HCP = 18


def _reverse_spot(c0: str, c1: str, c2: str, c3: str, c4: str | None = None) -> str | None:
    """The reverse suit when calls c0..c4 are 1x (y) R (P) 2z with R a free
    1NT or one-level new suit and z above x and outside y and R's suit; with
    c4 left out, the suit z that may be reversed into is not fixed: returns
    '' when the first four calls fit."""
    x, y, r = strain_of(c0), strain_of(c1), strain_of(c2)
    if (level_of(c0) != 1 or x not in SUITS or not parse_bid(c1) or y not in SUITS
            or y == x or c3 != 'Pass' or level_of(c2) != 1 or r == x
            or (r in SUITS and rank_of(c2) <= rank_of(c1))):
        return None
    if c4 is None:
        return ''
    z = strain_of(c4)
    if (level_of(c4) != 2 or z not in SUITS or z in (x, y, r)
            or SUITS.index(z) <= SUITS.index(x) or rank_of(f"1{z}") > rank_of(c1)
            and rank_of(f"1{z}") > rank_of(c2)):
        return None
    return z


def _reverse_start(ctx: Ctx) -> int | None:
    i = next((k for k, (_, c) in enumerate(ctx.calls) if c != 'Pass'), None)
    if i is None or len(ctx.calls) < i + 4 or ctx.calls[i][0] not in (ctx.me, ctx.pd):
        return None
    return i


def _contested_reverse(ctx: Ctx) -> tuple | None:
    """Opener's reverse after 1x (y) R (P): 16+ HCP, 5+ x, 4+ z. A six-card
    x with only four z keeps its old rebid; a five-card z is shown."""
    i = _reverse_start(ctx)
    if (not REVERSE_CONTESTED or i is None or len(ctx.calls) != i + 4
            or not ctx.i_am_opener()):
        return None
    c0, c1, c2, c3 = (c for _, c in ctx.calls[i:])
    if _reverse_spot(c0, c1, c2, c3) is None:
        return None
    h, x = ctx.h, strain_of(c0)
    if h.hcp < REVERSE_HCP or h.len[x] < 5:
        return None
    if strain_of(c2) in MAJORS and h.len[strain_of(c2)] >= 4:
        return None                                   # raise partner's major
    for z in sorted(SUITS, key=lambda s: (h.len[s], SUITS.index(s)), reverse=True):
        call = f"2{z}"
        if (h.len[z] >= REVERSE_Z_LEN and ctx.ok(call) and ctx.cheapest(z) == call
                and _reverse_spot(c0, c1, c2, c3, call) == z
                and (h.len[z] >= 5 or h.len[x] < 6)):
            return call, (f"{REVERSE_Z_LEN}+ {SYM[z]}, 5+ {SYM[x]}, {REVERSE_HCP}+ HCP. "
                          "Reverse, forcing.")
    return None


def _answer_contested_reverse(ctx: Ctx) -> tuple | None:
    """Responder after 1x (y) R (P) 2z, partner's reverse. Over their pass it
    forces: a major fit raises, to game with the values; a minor x raises on
    REVERSE_GAME_JUDGE (REVERSE_MINOR_RAISE); 3NT on REVERSE_NT_JUDGE with
    their suit stopped; else a five-card suit of mine, preference to a major
    x, or 2NT. If they bid over it, weak hands pass."""
    i = _reverse_start(ctx)
    if (not REVERSE_CONTESTED or i is None or len(ctx.calls) != i + 6
            or ctx.i_am_opener() or ctx.calls[i][0] != ctx.pd):
        return None
    c0, c1, c2, c3, c4, c5 = (c for _, c in ctx.calls[i:])
    z = _reverse_spot(c0, c1, c2, c3, c4)
    if not z:
        return None
    h, x, y, r = ctx.h, strain_of(c0), strain_of(c1), strain_of(c2)
    free = c5 in ('Pass', 'X', 'XX')
    for m, n in ((z, 4), (x, 3)):
        if m in MAJORS and h.len[m] >= n:
            comb = h.judge + REVERSE_HCP + _fit_bonus(h, m, 4 if m == z else 5)
            if comb >= GAME_MAJOR and ctx.ok(f"4{m}"):
                return f"4{m}", TO_PLAY
    if z in MAJORS and h.len[z] >= 4 and ctx.ok(f"3{z}"):
        return f"3{z}", f"4+ {SYM[z]} support, no game."
    if (REVERSE_MINOR_RAISE and x in MINORS and h.len[x] >= 4
            and h.judge >= REVERSE_GAME_JUDGE and ctx.ok(f"3{x}")):
        return f"3{x}", f"4+ {SYM[x]} support."
    if free and h.judge >= REVERSE_NT_JUDGE and h.stopper(y) and ctx.ok('3NT'):
        return '3NT', TO_PLAY
    if not free:
        return None if h.judge >= REVERSE_GAME_JUDGE else ('Pass', "Nothing more to show.")
    if r in SUITS and h.len[r] >= 5 and ctx.ok(f"2{r}"):
        return f"2{r}", f"5+ {SYM[r]}, no fit."
    if x in MAJORS and h.len[x] >= 2 and ctx.ok(f"3{x}"):
        return f"3{x}", f"Preference to {SYM[x]}."
    if ctx.ok('2NT'):
        return '2NT', "Nothing else to show."
    return 'Pass', "Nothing more to show."


def _after_reverse_raise(ctx: Ctx) -> tuple | None:
    """Opener after 1x (y) R (P) 2z (..) 3x, partner's raise: game in x with
    a two-suiter (REVERSE_RAISE_SHAPE cards in x and z) or the values; 3NT
    with the values, their suit stopped and no shortness; else pass."""
    i = _reverse_start(ctx)
    if (not (REVERSE_CONTESTED and REVERSE_MINOR_RAISE) or i is None
            or len(ctx.calls) != i + 8 or not ctx.i_am_opener()):
        return None
    c0, c1, c2, c3, c4, c5, c6, c7 = (c for _, c in ctx.calls[i:])
    x, y = strain_of(c0), strain_of(c1)
    h = ctx.h
    z = strain_of(c4)
    if REVERSE_MAJOR_RAISE and z in MAJORS and _reverse_raised(ctx, z):
        # 3z: "4+ z support, no game" on the reverse's minimum; game with
        # the shape or extras (1♣ (1♠) 1NT (P) 2♥ (P) 3♥ passed on 6-5, 18).
        if (h.len[x] + h.len[z] >= REVERSE_RAISE_SHAPE or h.hcp >= REVERSE_EXTRA_HCP) \
                and ctx.ok(f"4{z}"):
            return f"4{z}", TO_PLAY
        return 'Pass', "No game."
    if not _reverse_raised(ctx):
        return None
    if (h.len[x] + h.len[z] >= REVERSE_RAISE_SHAPE
            or h.judge + REVERSE_GAME_JUDGE + _fit_bonus(h, x, 4) >= GAME) and ctx.ok(f"5{x}"):
        return f"5{x}", TO_PLAY
    if (c7 == 'Pass' and h.stopper(y) and min(h.len.values()) >= 2
            and h.judge + REVERSE_GAME_JUDGE >= NT_GAME and ctx.ok('3NT')):
        return '3NT', TO_PLAY
    return 'Pass', "No game."


def _reverse_raised(ctx: Ctx, suit: str | None = None) -> bool:
    """1x (y) R (P) 2z (..) 3x: responder's raise of a reversed minor; with
    `suit`, 3`suit` (the raise of the reverse suit z, when suit is z)."""
    i = _reverse_start(ctx)
    if not (REVERSE_CONTESTED and REVERSE_MINOR_RAISE) or i is None or len(ctx.calls) < i + 7:
        return False
    c = [c for _, c in ctx.calls[i:i + 7]]
    x = strain_of(c[0])
    if suit is not None:
        return (bool(_reverse_spot(*c[:5])) and c[6] == f"3{suit}"
                and ctx.calls[i + 6][0] == ctx.calls[i + 2][0])
    return (bool(_reverse_spot(*c[:5])) and x in MINORS and c[6] == f"3{x}"
            and ctx.calls[i + 6][0] == ctx.calls[i + 2][0])


#: A reopening double on a doubleton in their suit needs extra values.
REOPEN_DOUBLETON_HCP = 15
REOPEN = "Reopening double: takeout. Partner may pass for penalty."
#: A pass that leaves partner's takeout double in for penalty states how many
#: of their suit it holds ("4+ ♥"), as a penalty double does. Declarer then
#: plays with that length in the passer's hand from trick 1 (the floors that
#: TableCount and the sampled search read). False: "length in ♥", no number,
#: so the count knew nothing (the user's idea, 2026-12-08: 1♦ (2♣) P (P) X
#: P P P, the passer held 4 clubs and partner 2).
CONVERT_LENGTH_ALERT = True


def _convert_alert(suit: str, n: int) -> str:
    """The alert for passing partner's takeout double with n+ of their suit."""
    if CONVERT_LENGTH_ALERT:
        return f"Penalty: converting partner's double, {n}+ {SYM[suit]}."
    return f"Penalty: converting partner's double, length in {SYM[suit]}."


def _reopen_suit(ctx: Ctx, extra: int) -> str | None:
    """Their suit, when the auction began 1x (y) P (P) -- our one-level
    opening, their natural overcall at the one or two level, two passes --
    and `extra` more calls have followed."""
    i = next((k for k, (_, c) in enumerate(ctx.calls) if c != 'Pass'), None)
    if i is None or len(ctx.calls) != i + 4 + extra:
        return None
    (w0, c0), (_, c1), (_, c2), (_, c3) = ctx.calls[i:i + 4]
    x, y = strain_of(c0), strain_of(c1)
    if (w0 != ctx.opener or level_of(c0) != 1 or x not in SUITS or y not in SUITS
            or y == x or level_of(c1) > 2 or c2 != 'Pass' or c3 != 'Pass'):
        return None
    return y


def _reopening(ctx: Ctx) -> tuple | None:
    """1x (y) P (P): partner's pass may be a penalty double that a
    negative-doubling responder could not make, so opener short in their
    suit reopens with a double -- on 0-1 cards, or 2 with 15+ HCP. A
    six-card suit on less rebids it instead. 18+ HCP doubles on any length."""
    y = _reopen_suit(ctx, 0)
    if y is None or not ctx.i_am_opener() or not ctx.ok('X'):
        return None
    h = ctx.h
    x = strain_of(ctx.seq[0])
    if h.hcp >= 18:
        return 'X', REOPEN
    if h.len[x] >= 6 and h.hcp < REOPEN_DOUBLETON_HCP:
        return None
    if h.len[y] <= 1 or (h.len[y] == 2 and h.hcp >= REOPEN_DOUBLETON_HCP):
        return 'X', REOPEN
    return None


def _answer_reopening(ctx: Ctx) -> tuple | None:
    """1x (y) P (P) X (P): pass for penalty with length and honours in their
    suit; otherwise answer the takeout -- a four-card major, notrump with a
    stopper, partner's suit, or the longest unbid suit."""
    y = _reopen_suit(ctx, 2)
    if (y is None or ctx.i_am_opener() or len(ctx.seq) != 2 or ctx.seq[1] != 'X'
            or ctx.ours[1][0] != ctx.pd or ctx.calls[-1][1] != 'Pass'):
        return None
    h = ctx.h
    x = strain_of(ctx.seq[0])
    if h.len[y] >= 4 and h.top(y, ('A', 'K', 'Q', 'J', '10')) >= 2 and h.hcp >= 6:
        return 'Pass', _convert_alert(y, 4)
    answer = "Natural, answering the reopening double."
    for z in sorted(MAJORS, key=lambda s: h.len[s], reverse=True):
        if z not in (x, y) and h.len[z] >= 4:
            call = ctx.cheapest(z, 1)
            if call:
                return call, answer
    if h.hcp >= 6 and h.stopper(y):
        call = ctx.cheapest('NT', 1)
        if call and level_of(call) <= 2:
            return call, f"{SYM[y]} stopper, 6+ HCP."
    preference = "Preference to partner's suit."
    if h.len[x] >= (2 if x in MAJORS else 3):
        call = ctx.cheapest(x, 1)
        if call:
            return call, preference
    call = ctx.cheapest(h.longest([z for z in SUITS if z not in (x, y)]), 1)
    if call:
        return call, answer
    return None


#: Our side's artificial calls are read for what they show, never as the
#: suit they name (the user, 2026-11-22: "I don't want to see artificial
#: bids read as natural anymore"; (1♥) 2♥ Michaels (3♥) P (P) passed on
#: ♠AJ632 ♥T ♦- ♣AQT8653 because `ai._rebid_alone` read 2♥ as hearts).
#: Covers `ai._bids_by`/`_first_namer` (`ai._reads_as`), the two-suiter's
#: choice after Cappelletti, and Drury here. Off keeps the old reading.
ARTIFICIAL_READ = True
#: ...but a bid of a suit THEY showed only by a double stays natural: after
#: 1♦ 1♥ X (4+ ♠), our 2♠ is the pre-emptive "7+ ♠" it was alerted as, and
#: was read as a cue showing hearts (partner's 4♥ "our fit", the 2♠ bidder
#: then passed it with seven spades; fresh deal 98, seed 8M). Only bids name
#: their suit for a cue. 3 x 3,000 fresh deals: -0.03/+0.01/+0.03 a board,
#: 23 auctions changed, noise; on for honest alerts (the user, 2026-11-22).
DOUBLE_SHOWN_NATURAL = True


def _our_drury(ctx: Ctx) -> bool:
    """P P 1M P 2♣ (or 1M by a third/fourth-seat opener after our passes):
    partner's 2♣ is Drury, support for the major, not clubs."""
    seq = ctx.seq
    if len(seq) < 2 or seq[0] not in ('1H', '1S') or seq[1] != '2C' or not ctx.we_opened:
        return False
    k = next(k for k, (w, c) in enumerate(ctx.calls) if c == '2C' and w in (ctx.me, ctx.pd))
    return ctx.passed_hand(ctx.calls[k][0])


def _opener_over_forcing_response(ctx: Ctx) -> tuple | None:
    """In competition, responder's new suit is forcing for one round
    ("Forcing." in its alert): opener must bid. Raise with support, else
    rebid a long suit, show a stopper in notrump, or name a new suit."""
    seq = ctx.seq
    if not ctx.i_am_opener() or len(seq) != 2 or ctx.ours[1][0] != ctx.pd:
        return None
    if ARTIFICIAL_READ and _our_drury(ctx):
        return None
    # Over their Michaels or Unusual 2NT, responder's two-level call is a
    # cuebid (artificial, `_unusual_cue_reply` answers it) or a natural,
    # non-forcing suit (`MICHAELS_DEFENSE`): 1♥ (2♥) 2♠ is a heart raise,
    # and reading it as spades bid 4♠ doubled for -1,900 (combined PR check,
    # 2026-11-30).
    if _two_suiter_spot(ctx) is not None:
        return None
    y = strain_of(seq[1])
    x = strain_of(seq[0])
    if y not in SUITS or y == x or level_of(seq[1]) != 2:
        return None
    theirs = _their_suits(ctx)
    if y in theirs:
        return None
    h = ctx.h
    their = theirs[-1] if theirs else None
    game = h.judge >= 15
    if h.len[y] >= 3:
        if game and y in MAJORS and ctx.ok(f"4{y}"):
            return f"4{y}", TO_PLAY
        call = ctx.cheapest(y, 3)
        if call and level_of(call) == 3:
            return call, f"3+ {SYM[y]} support."
    if h.len[x] >= 6:
        call = ctx.cheapest(x, 2)
        if call and level_of(call) <= 3:
            return call, f"Rebidding {SYM[x]}."
    if their and h.stopper(their):
        call = '3NT' if game else ctx.cheapest('NT', 2)
        if call and ctx.ok(call) and level_of(call) <= 3:
            return call, f"{SYM[their]} stopper."
    for z in SUITS:
        if z not in (x, y) and z not in theirs and h.len[z] >= 4:
            call = ctx.cheapest(z, 2)
            if call and level_of(call) <= 3 and rank_of(call) < rank_of('3NT'):
                return call, f"4+ {SYM[z]}."
    call = ctx.cheapest(x, 2)
    if call and level_of(call) <= 3:
        return call, f"Rebidding {SYM[x]}."
    return None


#: Opener after 1x (y) 1r (P) or 1x (X) 1r (P): responder's new suit at the
#: one level, by an unpassed hand, is forcing whether or not they came in
#: (the user's board, 2026-11-28: 1♣ (1♦) 1♥ (P) P on ♠8732 ♥4 ♦AK6
#: ♣KJ952 opposite ♠QT96 ♥AQ7632 ♦8 ♣A4, played in 1♥ with the 4-4 spade
#: fit unfound). Only the two-level new suit had a rule
#: (`_opener_over_forcing_response`); the one-level one fell to
#: `ai._rebid`, which bids only a fit or a six-card suit and else passes.
#: Opener rebids as when they are silent: raise a major on four, a one-level
#: major, notrump balanced (with their suit stopped), rebid a six-card suit,
#: a lower new suit, else the opening suit. Strength in judgement points.
#: Over their bid (1x (y) 1r (2z)) partner gets another call, so it is not
#: forced: left to the existing rules.
ONE_LEVEL_FORCING = True
#: ...and while they keep passing, every later call of ours is the one made
#: when they are silent (`one_suit`): new minor forcing, preferences, game
#: tries. Notrump only with their suit stopped; else the fallback.
ONE_LEVEL_RESPONDER = True


def _responder_after_forced_rebid(ctx: Ctx) -> tuple | None:
    """Every later call after 1x (y) 1r (P) z, while they only pass: the
    calls made when they are silent (`one_suit`), notrump only with their
    suit stopped and never a bid of their suit; else the fallback."""
    if not (ONE_LEVEL_FORCING and ONE_LEVEL_RESPONDER) or not ctx.we_opened:
        return None
    i = next(k for k, (_, c) in enumerate(ctx.calls) if c != 'Pass')
    if len(ctx.calls) < i + 6 or len(ctx.seq) > 6:
        return None
    (w0, c0), (_, c1), (w2, c2), (_, c3) = ctx.calls[i:i + 4]
    x, r = strain_of(c0), strain_of(c2)
    if (w0 not in (ctx.me, ctx.pd) or w2 == w0 or level_of(c0) != 1 or x not in SUITS
            or c3 != 'Pass' or level_of(c2) != 1 or r not in SUITS
            or r == x or ctx.passed_hand(w2)):
        return None
    if any(w not in (ctx.me, ctx.pd) and c != 'Pass' for w, c in ctx.calls[i + 2:]):
        return None
    if c1 == 'X':
        y = None
    elif level_of(c1) == 1 and strain_of(c1) in SUITS and strain_of(c1) not in (x, r):
        y = strain_of(c1)
    else:
        return None
    if ARTIFICIAL_READ and _their_artificial(ctx, i + 1):
        return None
    if y and any(strain_of(c) == y for c in ctx.seq):
        return None
    d = one_suit(ctx)
    if not d or not ctx.ok(d[0]):
        return None
    if y and strain_of(d[0]) == 'NT' and not ctx.h.stopper(y):
        return None
    if y and strain_of(d[0]) == y:
        return None
    return d


def _opener_over_one_level_response(ctx: Ctx) -> tuple | None:
    if not ONE_LEVEL_FORCING or not ctx.i_am_opener() or not ctx.we_opened:
        return None
    i = next(k for k, (_, c) in enumerate(ctx.calls) if c != 'Pass')
    if len(ctx.calls) != i + 4:
        return None
    (w0, c0), (_, c1), (w2, c2), (_, c3) = ctx.calls[i:]
    x, r = strain_of(c0), strain_of(c2)
    if (w0 != ctx.me or w2 != ctx.pd or level_of(c0) != 1 or x not in SUITS
            or c3 != 'Pass' or level_of(c2) != 1 or r not in SUITS or r == x
            or ctx.passed_hand(ctx.pd)):
        return None
    if c1 == 'X':
        y = None
    elif level_of(c1) == 1 and strain_of(c1) in SUITS and strain_of(c1) not in (x, r):
        y = strain_of(c1)
    else:
        return None
    if ARTIFICIAL_READ and _their_artificial(ctx, i + 1):
        return None
    h = ctx.h
    j = h.judge
    if r in MAJORS and h.len[r] == 3:
        return None          # the fallback's three-card raise (measured better)
    if r in MAJORS and h.len[r] >= 4:
        if j >= 18 and ctx.ok(f"4{r}"):
            return f"4{r}", TO_PLAY
        if j >= 15 and ctx.ok(f"3{r}"):
            return f"3{r}", f"4+ {SYM[r]} support, invitational."
        if ctx.ok(f"2{r}"):
            return f"2{r}", f"4+ {SYM[r]} support."
    for z in ('H', 'S'):
        if (z not in (x, y) and SUITS.index(z) > SUITS.index(r) and h.len[z] >= 4
                and j <= 18 and ctx.ok(f"1{z}")):
            return f"1{z}", f"4+ {SYM[z]}."
    stopped = y is None or h.stopper(y)
    stop = f", {SYM[y]} stopper" if y else ""
    if h.balanced and stopped:
        if j <= 14 and ctx.ok('1NT'):
            return '1NT', f"Minimum, balanced{stop}."
        if 18 <= j <= 19 and ctx.ok('2NT'):
            return '2NT', f"Balanced, extra values{stop}."
    if r in MINORS and h.len[r] >= 4 and ctx.ok(f"2{r}"):
        return f"2{r}", f"4+ {SYM[r]} support."
    if h.len[x] >= 6:
        if j >= 17 and ctx.ok(f"3{x}"):
            return f"3{x}", f"6+ {SYM[x]}, extra values."
        if ctx.ok(f"2{x}"):
            return f"2{x}", f"Rebidding {SYM[x]}."
    for z in sorted(SUITS, key=lambda s: (h.len[s], SUITS.index(s)), reverse=True):
        if (z not in (x, y, r) and h.len[z] >= 4 and SUITS.index(z) < SUITS.index(x)
                and ctx.ok(f"2{z}")):
            return f"2{z}", f"4+ {SYM[z]}."
    if ctx.ok(f"2{x}"):
        return f"2{x}", f"Rebidding {SYM[x]}."
    return None


#: After partner's support double (exactly three of my suit) the opponents
#: bid again: my suit is now a free bid and needs SUPPORT_X_FREE cards, an
#: eight-card fit. The 2026-10-31 board 1♣ 1♦ (1♥) X (2♥) 3♦ on ♦K972 went
#: down in a seven-card fit; in the championship records responders with
#: four never bid their suit again here (20 passed), robots always did.
#: None keeps the old free bid.
SUPPORT_X_FREE = 5

#: ...and unopposed, the invitational jump to three of my suit needs
#: SUPPORT_X_INVITE cards: partner showed exactly three, so with four the
#: fit is seven and three is too high; four bids two, a minimum. The user's
#: board, 2026-11-07: P P 1♣ P 1♠ (2♥) X P 3♠ on ♠QJ95 ♥98 ♦AKJ6 ♣T84,
#: down opposite ♠K86. None keeps the old jump on four.
SUPPORT_X_INVITE = 5


def _after_support_double(ctx: Ctx) -> tuple | None:
    """Partner (opener) showed exactly three of my suit with a double."""
    seq = ctx.seq
    if (ctx.i_am_opener() or len(seq) != 3 or seq[2] not in ('X', 'XX')
            or ctx.ours[2][0] != ctx.pd or level_of(seq[1]) != 1):
        return None
    y = strain_of(seq[1])
    h = ctx.h
    if y not in SUITS:
        return None
    if h.judge >= 13:
        if y in MAJORS and ctx.ok(f"4{y}"):
            return f"4{y}", TO_PLAY
        if ctx.ok('3NT'):
            return '3NT', TO_PLAY
    if SUPPORT_X_FREE and level_of(ctx.calls[-1][1]) and h.len[y] < SUPPORT_X_FREE:
        return 'Pass', "No fit to compete."
    call = ctx.cheapest(y, 2)
    if call and level_of(call) <= 3:
        if (h.judge >= 10 and level_of(call) == 2 and ctx.ok(f"3{y}")
                and (not SUPPORT_X_INVITE or h.len[y] >= SUPPORT_X_INVITE)):
            return f"3{y}", f"Invitational, {SYM[y]}."
        if (SUPPORT_X_INVITE and level_of(call) == 2 and ctx.ok(f"3{y}")
                and not level_of(ctx.calls[-1][1])):
            # Four cards and invitational values bid two as well.
            return call, f"Minimum, or invitational with four {SYM[y]}."
        return call, f"Minimum, {SYM[y]}."
    return 'Pass', "No room."


#: Opener after its support double and responder's two-level minimum,
#: 1x (P) 1y (2z) X (P) 2y (P): pass unless SUPPORT_X_2NT judgement points or
#: more and a stopper in their suit, then 2NT invites (the user's rule,
#: 2026-12-07: only a notrump invite, no raise; 3NT is the other game).
#: Responder accepts with SUPPORT_X_2NT_ACCEPT, the invitational hand with
#: four that bid two, and with a minimum corrects to 3y on five (a known
#: eight-card fit; the user, same day). None keeps opener passing.
SUPPORT_X_2NT: int | None = None
SUPPORT_X_2NT_ACCEPT = 10
#: ...counted in HCP instead of judgement points (a measured variant).
SUPPORT_X_2NT_HCP = False


def _support_minimum_seq(ctx: Ctx) -> str | None:
    """Our side's 1x 1y X 2y with the support double opener's, partner's 1y
    and 2y, and they have bid only their one overcall: the overcall's suit."""
    seq = ctx.seq
    if len(seq) < 4 or seq[2] != 'X' or level_of(seq[0]) != 1 or level_of(seq[1]) != 1:
        return None
    y = strain_of(seq[1])
    if y not in SUITS or seq[3] != f"2{y}" or len(ctx.theirs) != 1:
        return None
    opener = ctx.ours[0][0]
    if ctx.ours[2][0] != opener or ctx.ours[1][0] == opener or ctx.ours[3][0] == opener:
        return None
    z = strain_of(ctx.theirs[0][1])
    return z if z in SUITS and z != y else None


def _support_minimum_2nt(ctx: Ctx) -> tuple | None:
    if not SUPPORT_X_2NT or len(ctx.seq) not in (4, 5):
        return None
    z = _support_minimum_seq(ctx)
    if z is None or ctx.calls[-1][1] != 'Pass':
        return None
    h = ctx.h
    if len(ctx.seq) == 4 and ctx.i_am_opener():
        points = h.hcp if SUPPORT_X_2NT_HCP else h.judge
        if points >= SUPPORT_X_2NT and h.stopper(z) and ctx.ok('2NT'):
            return '2NT', f"Invitational, 18+ points, {SYM[z]} stopped."
        return None
    if len(ctx.seq) == 5 and ctx.seq[4] == '2NT' and not ctx.i_am_opener():
        y = strain_of(ctx.seq[1])
        if h.judge >= SUPPORT_X_2NT_ACCEPT:
            return ('3NT', "Accepting. To play.") if ctx.ok('3NT') else None
        if h.len[y] >= 5 and ctx.ok(f"3{y}"):
            # Five of y opposite the support double's three: a known fit.
            return f"3{y}", f"5+ {SYM[y]}, minimum. To play."
        return 'Pass', "Minimum: no game."
    return None


def _overcalled(ctx: Ctx) -> bool:
    """They opened (not 1NT) and our side came in over it."""
    opening = next(((w, c) for w, c in ctx.calls if c != 'Pass'), None)
    return opening is not None and opening[0] not in (ctx.me, ctx.pd) and 'NT' not in opening[1]


def _bid_low(ctx: Ctx, x: str) -> bool:
    """Our side first bid x at the one or two level: three is a sign-off."""
    first = next((c for _, c in ctx.ours if strain_of(c) == x), None)
    return first is not None and level_of(first) <= 2


def _cue_asks(ctx: Ctx, cue: str, x: str) -> bool:
    """Advancer's cuebid that passes three of x is a stopper ask (CUE_2NT)."""
    return (CUE_2NT and _overcalled(ctx) and _bid_low(ctx, x)
            and rank_of(cue) > rank_of(f"3{x}"))


def _cue_2nt_on(ctx: Ctx, x: str, their: str | None) -> bool:
    """As advancer, 2NT is the limit raise or better of x: their suit ranks
    above ours, so the cuebid passes three of x, and 2NT is free."""
    if their not in SUITS or not ctx.ok('2NT'):
        return False
    cue = ctx.cheapest(their, 2)
    return (cue is not None and level_of(cue) == 3 and _cue_asks(ctx, cue, x)
            and ctx.cheapest(x, 2) == f"3{x}")


def _two_nt_raise_reply(ctx: Ctx) -> tuple | None:
    """Partner's 2NT was the limit raise or better of my overcall (CUE_2NT):
    game with extras, else sign off at three. After the sign-off partner
    passes, or with CUE_ASK_HCP+ bids game or asks for a stopper."""
    h = ctx.h
    mine, partners = ctx.mine(), ctx.partners()
    if not CUE_2NT or not mine or not partners or not _overcalled(ctx):
        return None
    theirs = _their_suits(ctx)
    their = theirs[0] if theirs else None
    if their not in SUITS:
        return None
    # I overcalled, partner bid 2NT, my turn.
    x = strain_of(mine[0])
    if (x in SUITS and len(mine) == 1 and partners == ['2NT']
            and ctx.ours[-1] == (ctx.pd, '2NT') and rank_of(f"1{their}") > rank_of(f"1{x}")
            and _bid_low(ctx, x)):
        if h.judge >= 14 or (h.judge >= 12 and h.len[x] >= 6):
            if x in MAJORS and ctx.ok(f"4{x}"):
                return f"4{x}", TO_PLAY
            if h.stopper(their) and ctx.ok('3NT'):
                return '3NT', TO_PLAY
        call = ctx.cheapest(x, 3)
        if call and level_of(call) == 3:
            return call, f"Minimum, {SYM[x]}."
        return 'Pass', "Minimum."
    # I bid 2NT, partner signed off; my turn.
    x = strain_of(partners[0])
    if (mine == ['2NT'] and len(partners) >= 2 and ctx.ours[-1][0] == ctx.pd
            and x in SUITS and strain_of(partners[-1]) == x
            and rank_of(f"1{their}") > rank_of(f"1{x}") and _bid_low(ctx, x)):
        if len(partners) == 2 and h.hcp >= CUE_ASK_HCP:
            if h.stopper(their) and ctx.ok('3NT'):
                return '3NT', TO_PLAY
            if x in MAJORS and ctx.ok(f"4{x}"):
                return f"4{x}", TO_PLAY
            if ctx.ok(f"3{their}"):
                return f"3{their}", f"Asks for a {SYM[their]} stopper for 3NT."
        return 'Pass', "No game."
    # Partner asked for a stopper after my sign-off.
    x = strain_of(mine[0])
    if (len(mine) == 2 and partners[0] == '2NT' and len(partners) == 2
            and ctx.ours[-1][0] == ctx.pd and strain_of(partners[-1]) == their and x in SUITS):
        if h.stopper(their) and ctx.ok('3NT'):
            return '3NT', f"{SYM[their]} stopper."
        call = ctx.cheapest(x, 4)
        if call and level_of(call) == 4:
            return call, f"No {SYM[their]} stopper."
        return 'Pass', "No stopper."
    return None


#: Partner rebidding the suit partner opened is never a cuebid, even when
#: their Michaels cuebid named it too: on 1♦ (2♦) P (2♠) P P 3♠ P 4♦ P,
#: East read West's 4♦ as a cuebid raise of East's 3♠ (itself a cuebid) and
#: bid 4♠ on a doubleton, -1,800 to -2,100 doubled (Nov 3 2026).
CUE_REPLY_OWN_REBID = True
#: I cuebid partner's minor overcall and partner signed off in it: with
#: CUE_MINOR_GAME+ judgement points bid five of the minor. Before, 13+ bid
#: 3NT and `_minor_not_notrump` turned a 3NT with a singleton into a pass
#: of partner's 3m, so a big hand stopped in a partscore (the user's board,
#: 2026-12-01: 1♦ (2♣) P (2♦) P (3♣) P, East ♠Q ♥QT ♦KQJ874 ♣AKT6 passed;
#: 5♣ makes 12 tricks). None keeps the old path.
CUE_MINOR_GAME: int | None = 17
#: ...only with a singleton or void, the hands `_minor_not_notrump` would
#: pass; without one, 3NT stays (it measured better than 5m there).
CUE_MINOR_GAME_SHORT = True


def _cuebid_raise_reply(ctx: Ctx) -> tuple | None:
    """Partner made a cuebid raise of my suit (limit raise or better, 10+):
    go to game with extras, else sign off at the cheapest level. And when I
    made the cuebid and partner signed off, go on to game with 13+. With
    CUE_2NT a cuebid past three of my suit asks for a stopper instead."""
    two_nt = _two_nt_raise_reply(ctx)
    if two_nt:
        return two_nt
    h = ctx.h
    mine, partners = ctx.mine(), ctx.partners()
    if not mine or not partners:
        return None
    theirs = _their_suits(ctx)
    # I bid my suit, partner cuebid theirs, my turn.
    x = strain_of(mine[0])
    if INTERFERENCE_READ:
        k = next(i for i, (w, _) in enumerate(ctx.ours) if w == ctx.me)
        if shown_suit(ctx.seq, k, ctx.natural, ctx.contest) != x:
            x = None                    # my first bid was artificial (Michaels)
    p = partners[-1]
    own_rebid = CUE_REPLY_OWN_REBID and len(partners) >= 2 and strain_of(partners[0]) == strain_of(p)
    if (x in SUITS and len(mine) == 1 and strain_of(p) in theirs and strain_of(p) != x
            and ctx.ours[-1] == (ctx.pd, p) and not own_rebid):
        their = strain_of(p)
        if _cue_asks(ctx, p, x):
            if h.stopper(their) and ctx.ok('3NT'):
                return '3NT', f"{SYM[their]} stopper."
            if x in MAJORS and ctx.ok(f"4{x}"):
                return f"4{x}", TO_PLAY
            call = ctx.cheapest(x, 4)
            if call and level_of(call) <= 4:
                return call, f"No {SYM[their]} stopper."
        if h.judge >= 14 or (h.judge >= 12 and h.len[x] >= 6):
            if x in MAJORS and ctx.ok(f"4{x}"):
                return f"4{x}", TO_PLAY
            if h.stopper(their) and ctx.ok('3NT'):
                return '3NT', TO_PLAY
            if ctx.ok(f"5{x}"):
                return f"5{x}", TO_PLAY
        call = ctx.cheapest(x, 2)
        if call and level_of(call) <= 4:
            if call in (f"4{x}", f"5{x}"):
                return call, TO_PLAY          # the same call as the game bid
            return call, f"Minimum, {SYM[x]}."
        return 'Pass', "Minimum."
    # I cuebid, partner signed off in their suit; my turn.
    if (len(mine) == 1 and strain_of(mine[0]) in theirs and partners
            and ctx.ours[-1][0] == ctx.pd and len(partners) >= 2):
        x = strain_of(partners[-1])
        if (x in SUITS and strain_of(partners[0]) == x and level_of(partners[-1]) == 4
                and _cue_asks(ctx, mine[0], x)):
            return 'Pass', "No stopper: no game."
        if (CUE_MINOR_GAME is not None and x in MINORS and strain_of(partners[0]) == x
                and not ctx.we_opened
                and h.judge >= CUE_MINOR_GAME and h.len[x] >= 3 and ctx.ok(f"5{x}")
                and (not CUE_MINOR_GAME_SHORT
                     or any(h.len[s] <= MINOR_SHORT for s in SUITS if s != x))):
            return f"5{x}", TO_PLAY
        if x in SUITS and strain_of(partners[0]) == x and h.judge >= 13:
            if x in MAJORS and ctx.ok(f"4{x}"):
                return f"4{x}", TO_PLAY
            if ctx.ok('3NT'):
                return '3NT', TO_PLAY
        if x in SUITS:
            return 'Pass', "No game."
    return None


#: Responder over 1M (3x), a three-level overcall: with 3+ support and 11+
#: HCP the cuebid is above three and 3M shows 6-9, so bid game. Before,
#: these hands passed (deal 346: ♠AK96 ♥K ♦QJ10432 ♣J6 over 1♠ (3♥)).
JUMP_OVERCALL_GAME = True


#: 1x (2NT Unusual) and responder's three-level cuebids: the cheaper one is
#: a limit raise or better of x, the dearer one 5+ of the fourth suit, game
#: forcing. Their suits came from a 2NT, which `_their_suits` doesn't read,
#: so no rule answered either and the fallback passed: 1♠ (2NT) 3♣ P with
#: ♠AJ543 ♥J42 ♦A74 ♣KT played 3♣ for -200; 5♠ makes (Nov 4 2026).
UNUSUAL_CUE_REPLY = True
#: The lower cuebid over Michaels of our minor shows five of the other minor
#: (1♣ (2♣) 2♥: 5+ ♦), forcing. With no stopper in their hearts opener's 3NT
#: became 3♦ "To play" (`_fit_over_notrump`) and responder raised it to 4♦,
#: past 3NT and short of game, with ♣KJT96 opposite ♣A543 unseen (the user's
#: review of PR #77, 2026-11-30). Opener now raises with three, forcing;
#: responder with four of our minor bids four of it, the double fit, and
#: opener bids game in the longer fit (the user: double fits bid game more
#: aggressively).
DOUBLE_FIT_CUE = True
#: After the limit cuebid and their bid (1♥ (2♥) 2♠ (3♣)), opener passes a
#: minimum and competes only with this many judgement points; partner gets
#: another call and doubles with four of their suit, else competes at the
#: three level (the user, 2026-11-30).
CUE_RAISE_MIN_PASS = True
#: ...and opener bids game over the double fit only with this many judgement
#: points, else passes 4♣ (5+ clubs) or corrects to 4♦; None bids game on
#: any hand. Five of a minor took fewer tricks than the points suggest (the
#: user's pick, 2026-11-30: "opener 5m only with extras").
DOUBLE_FIT_GAME_JUDGE: float | None = 14
CUE_RAISE_COMPETE = 12


def _unusual_cues(ctx: Ctx) -> tuple | None:
    """(x, their two suits, the fourth suit, start index) when our 1x opening
    was overcalled with a direct 2NT, their only bid so far."""
    spot = _two_suiter_spot(ctx)
    if spot is not None:
        return spot[:4] if len(ctx.calls) >= spot[3] + 3 else None
    i = next((k for k, (_, c) in enumerate(ctx.calls) if c != 'Pass'), None)
    if i is None or len(ctx.calls) < i + 3:
        return None
    (w0, c0), (_, c1) = ctx.calls[i], ctx.calls[i + 1]
    x = strain_of(c0)
    if (w0 not in (ctx.me, ctx.pd) or level_of(c0) != 1 or x not in SUITS or c1 != '2NT'
            or [c for _, c in ctx.theirs][:1] != ['2NT']):
        return None
    shown = [s for s in SUITS if s != x][:2]
    rest = [s for s in SUITS if s != x and s not in shown]
    return x, shown, rest[0] if rest else None, i


def _cue_spot_new(ctx: Ctx) -> bool:
    """The cuebids over their two-suiter follow bridgebum (`MICHAELS_DEFENSE`)."""
    return _two_suiter_spot(ctx) is not None


def _limit_cue_suit(ctx: Ctx, shown: list) -> str:
    """Which of their suits responder cuebids for a limit raise: bridgebum's
    higher one (the only one, after Michaels over a major), before the cheaper."""
    return shown[-1] if _cue_spot_new(ctx) else shown[0]


def _unusual_cue_reply(ctx: Ctx) -> tuple | None:
    """Answers to responder's cuebids over their Unusual 2NT
    (`_respond_over_interference`). Opener after the limit raise: game with
    the values the cuebid raise asks for, else the cheapest x; after the
    game force: the fourth suit with three, a six-card major, 3NT with both
    their suits stopped, else four of a major. Responder, when opener signs
    off: game with 13+, as after any cuebid raise."""
    if not UNUSUAL_CUE_REPLY:
        return None
    u = _unusual_cues(ctx)
    if not u:
        return None
    x, shown, rest, i = u
    h = ctx.h
    after = ctx.calls[i + 2:]
    responder = ctx.pd if ctx.i_am_opener() else ctx.me
    if not after or after[0][0] != responder:
        return None
    cue = after[0][1]
    if strain_of(cue) not in shown or level_of(cue) != 3 and not _cue_spot_new(ctx):
        return None
    limit = strain_of(cue) == _limit_cue_suit(ctx, shown)
    stops = all(h.stopper(s) for s in shown)

    def game() -> tuple | None:
        if x in MAJORS and ctx.ok(f"4{x}"):
            return f"4{x}", TO_PLAY
        if stops and ctx.ok('3NT'):
            return '3NT', TO_PLAY
        if ctx.ok(f"5{x}"):
            return f"5{x}", TO_PLAY
        return None

    mine, partners = ctx.mine(), ctx.partners()
    # Opener's first rebid.
    if ctx.i_am_opener() and len(mine) == 1 and partners == [cue] and len(after) == 2:
        if limit:
            if h.judge >= 14 or (h.judge >= 12 and h.len[x] >= 6):
                g = game()
                if g:
                    return g
            if CUE_RAISE_MIN_PASS and after[1][1] != 'Pass' and h.judge < CUE_RAISE_COMPETE:
                return 'Pass', "Minimum."
            call = ctx.cheapest(x, 3)
            if call and (level_of(call) == 3 or (level_of(call) == 4 and x in MINORS
                                                    and after[1][1] == 'Pass')):
                if CUE_RAISE_MIN_PASS and after[1][1] != 'Pass':
                    return call, f"Competing, {SYM[x]}: a little extra."
                return call, f"Minimum, {SYM[x]}."
            return 'Pass', "Minimum."
        if rest in MAJORS and h.len[rest] >= 3 and ctx.ok(f"4{rest}"):
            return f"4{rest}", f"3+ {SYM[rest]}. To play."
        if x in MAJORS and h.len[x] >= 6 and ctx.ok(f"4{x}"):
            return f"4{x}", f"6+ {SYM[x]}. To play."
        if stops and ctx.ok('3NT'):
            return '3NT', f"{SYM[shown[0]]} and {SYM[shown[1]]} stopped."
        if DOUBLE_FIT_CUE and rest in MINORS and h.len[rest] >= 3:
            call = ctx.cheapest(rest, 3)
            if call and level_of(call) == 3:
                return call, f"3+ {SYM[rest]}. Forcing."
        if x in MAJORS and ctx.ok(f"4{x}"):
            return f"4{x}", TO_PLAY
        if ctx.ok('3NT'):
            return '3NT', TO_PLAY
        return None
    # Responder, after the lower cuebid and opener's raise of the fourth
    # suit (1♣ (2♣) 2♥ P 3♦): four of our minor with four of it shows the
    # double fit, forcing; opener bids game in the longer fit.
    if DOUBLE_FIT_CUE and not limit and rest in MINORS and x in MINORS:
        if (not ctx.i_am_opener() and mine == [cue] and len(partners) == 2
                and partners[1] == f"3{rest}" and len(after) == 4):
            if h.len[x] >= 4 and ctx.ok(f"4{x}"):
                return f"4{x}", (f"4+ {SYM[x]}, double fit." if DOUBLE_FIT_GAME_JUDGE is not None
                                 else f"4+ {SYM[x]}, double fit. Forcing.")
        if (ctx.i_am_opener() and len(mine) == 2 and mine[1] == f"3{rest}"
                and partners == [cue, f"4{x}"] and len(after) == 6):
            if DOUBLE_FIT_GAME_JUDGE is not None and h.judge < DOUBLE_FIT_GAME_JUDGE:
                if h.len[x] >= 5:
                    return 'Pass', "Minimum."
                if ctx.ok(f"4{rest}"):
                    return f"4{rest}", f"Minimum, {SYM[rest]}."
            call = f"5{x}" if h.len[x] >= 5 else f"5{rest}"
            if ctx.ok(call):
                return call, TO_PLAY
    # Responder, after the limit raise: opener bid game.
    if (not ctx.i_am_opener() and limit and mine == [cue] and len(partners) == 2
            and partners[1] in ('3NT', f"4{x}", f"5{x}") and ctx.ours[-1][0] == ctx.pd):
        return 'Pass', "Game reached."
    # Responder, after the limit raise, when opener signed off or passed.
    if (not ctx.i_am_opener() and limit and mine == [cue] and len(after) == 4
            and len(partners) <= 2 and (len(partners) == 1 or strain_of(partners[1]) == x)):
        if h.judge >= 13:
            g = game()
            if g:
                return g
        their = after[1][1]
        if CUE_RAISE_MIN_PASS and len(partners) == 1 and parse_bid(their):
            # Opener passed their bid with a minimum: responder decides.
            s = strain_of(their)
            if (s in SUITS and h.len[s] >= 4 and level_of(their) <= 3
                    and ctx.calls[-1][1] == 'Pass' and ctx.ok('X')):
                return 'X', f"Penalty: 4+ {SYM[s]}."
            call = ctx.cheapest(x, 3)
            if call and level_of(call) == 3:
                return call, f"Competing, {SYM[x]}."
        return 'Pass', "No game."
    return None


#: Our defense to their two-suited overcall straight over our 1x opening,
#: from bridgebum.com: Michaels (https://www.bridgebum.com/defense_to_michaels.php)
#: and Unusual 2NT (https://www.bridgebum.com/unusual_vs_unusual.php). The
#: user's board (2026-11-28): P 1♠ (2♠) X was alerted "Negative: 4+ ♥, 8+
#: HCP", because `_negative_double` read the Michaels cuebid as a natural
#: spade overcall and promised the suit the cuebid SHOWED. Over a two-suiter
#: the double instead shows values and the wish to penalize at least one of
#: their suits; denying three-card support of a major. The cuebid of their
#: higher known suit is a limit raise or better; the cuebid of the lower one
#: (both their suits known) shows five of the fourth suit, forcing; raises
#: and the fourth suit are natural and non-forcing; four of our suit is
#: pre-emptive. Before, the only call with values and no fit was a 3NT that
#: needed a stopper in OUR suit (1♥ (2♥) 3NT "13+ HCP, ♥ stopper").
MICHAELS_DEFENSE = True
#: ...the same over their Unusual 2NT, where the cheaper cuebid used to be
#: the limit raise and the dearer one the fourth suit; bridgebum has them the
#: other way round, and the double too.
UNUSUAL_DEFENSE = True
#: The double's values, in judgement points.
TWO_SUITER_X_JUDGE = 10
TWO_SUITER_X_ALERT = "Values, penalty interest in their suits."


def _defense_on(ctx: Ctx, two: str) -> bool:
    return MICHAELS_DEFENSE if two != '2NT' else UNUSUAL_DEFENSE


def _two_suiter_spot(ctx: Ctx) -> tuple | None:
    """(x, their known suits low to high, the fourth suit or None, start
    index, their call) when our 1x opening was overcalled straight away with
    Michaels or the Unusual 2NT, and that is still their only bid -- with
    the defense for it switched on."""
    i = next((k for k, (_, c) in enumerate(ctx.calls) if c != 'Pass'), None)
    if i is None or len(ctx.calls) < i + 2:
        return None
    (w0, c0), (_, c1) = ctx.calls[i], ctx.calls[i + 1]
    x = strain_of(c0)
    if w0 not in (ctx.me, ctx.pd) or level_of(c0) != 1 or x not in SUITS:
        return None
    if c1 not in ('2NT', f"2{x}") or not _defense_on(ctx, c1):
        return None
    if [c for _, c in ctx.theirs if parse_bid(c)][:1] != [c1]:
        return None
    if c1 == '2NT':
        known = [s for s in SUITS if s != x][:2]
    elif x in MINORS:
        known = ['H', 'S']
    else:
        known = ['S' if x == 'H' else 'H']
    rest = [s for s in SUITS if s != x and s not in known]
    fourth = rest[0] if len(rest) == 1 else None
    return x, known, fourth, i, c1


def _two_suiter_response(ctx: Ctx) -> tuple | None:
    """Responder's call straight over their two-suiter (bridgebum, above)."""
    spot = _two_suiter_spot(ctx)
    if spot is None:
        return None
    x, known, fourth, i, two = spot
    if ctx.i_am_opener() or len(ctx.calls) != i + 2:
        return None
    h = ctx.h
    hcp, sup, need = h.hcp, h.len[x], _cue_support(x)
    unusual = two == '2NT'
    limit = ctx.cheapest(known[-1], 2)
    other = ctx.cheapest(known[0], 2) if len(known) == 2 else None
    # The cuebid of their lower suit: five of the fourth suit, forcing (game
    # forcing over the 2NT).
    gf = 12 if unusual else 10
    if (other and fourth and h.len[fourth] >= 5 and hcp >= gf and sup < need
            and level_of(other) <= 3):
        what = "game forcing" if unusual else "forcing"
        return other, f"Cuebid: 5+ {SYM[fourth]}, {gf}+ HCP, {what}. Artificial."
    if limit and sup >= need and hcp >= 10 and level_of(limit) <= 3:
        return limit, f"Cuebid: {need}+ {SYM[x]}, 10+ HCP. Limit raise or better. Artificial."
    jump = f"4{x}"
    if x in MAJORS and ctx.ok(jump) and (sup >= 5 and 4 <= hcp <= 11 or sup == 4 and 4 <= hcp <= 9):
        return jump, f"4+ {SYM[x]}, under 12 HCP. Pre-emptive."
    if x in MINORS and ctx.ok(jump) and sup >= 5 and 4 <= hcp <= 9 and ctx.cheapest(x, 2) != jump:
        return jump, f"5+ {SYM[x]}, under 10 HCP. Pre-emptive."
    if sup >= (3 if x in MAJORS else need) and 6 <= hcp <= 9:
        call = ctx.cheapest(x, 2)
        if call and level_of(call) <= 3:
            return call, f"{3 if x in MAJORS else need}+ {SYM[x]}, 6-9 HCP. Not forcing."
    naturals = [fourth] if fourth else [s for s in MINORS if s != x]
    for s in sorted(naturals, key=lambda s: (-h.len[s], SUITS.index(s))):
        call = ctx.cheapest(s, 2)
        if h.len[s] >= 5 and 6 <= hcp <= 9 and call and level_of(call) <= 3:
            return call, f"5+ {SYM[s]}, 6-9 HCP. Not forcing."
    # The double: values, no fit for our major, and four or more in a suit
    # they may hold (their known suits, and over 1M (2M) either minor). Over
    # our minor it is any hand with values and no other call: a 15 HCP hand
    # with 3-3 majors passed 1♣ (2♣) (the whole-auction audit, 2026-11-28).
    maybe = known + ([s for s in MINORS] if not fourth and not unusual else [])
    if (h.judge >= TWO_SUITER_X_JUDGE and ctx.ok('X')
            and (x in MINORS or sup <= 2 and any(h.len[s] >= 4 for s in maybe))):
        return 'X', (f"{TWO_SUITER_X_ALERT[:-1]}, 2 or fewer {SYM[x]}."
                     if x in MAJORS else TWO_SUITER_X_ALERT)
    return 'Pass', "Nothing to show."


def _after_two_suiter_double(ctx: Ctx) -> tuple | None:
    """After responder's values double of their two-suiter: 1x (2x) X (bid).
    Opener doubles their bid with four of it, rebids a six-card suit, else
    passes for partner; responder, when that comes round, doubles with four
    of it (three and 12+ HCP), bids a five-card suit of its own, else
    passes. Partner's penalty double stands."""
    spot = _two_suiter_spot(ctx)
    if spot is None:
        return None
    x, known, fourth, i, two = spot
    calls = ctx.calls[i + 2:]
    if not calls or calls[0][1] != 'X' or calls[0][0] == ctx.calls[i][0]:
        return None
    after = [c for _, c in calls[1:]]
    h = ctx.h
    if not after or 'XX' in after:
        return None
    run = after[0]
    s = strain_of(run) if parse_bid(run) else None
    if ctx.i_am_opener() and len(after) == 1:
        if s in SUITS and s != x and h.len[s] >= 4 and level_of(run) <= 3 and ctx.ok('X'):
            return 'X', f"Penalty: 4+ {SYM[s]}."
        if h.len[x] >= 6:
            call = ctx.cheapest(x, 2)
            if call and level_of(call) <= 3:
                return call, f"6+ {SYM[x]}."
        return 'Pass', "Partner's double showed values."
    if not ctx.i_am_opener() and len(after) == 3 and after[1:] == ['Pass', 'Pass'] and s in SUITS:
        if s != x and (h.len[s] >= 4 or h.len[s] >= 3 and h.hcp >= 12) and ctx.ok('X'):
            return 'X', f"Penalty: 3+ {SYM[s]}."
        for t in sorted(SUITS, key=lambda t: (-h.len[t], SUITS.index(t))):
            if t in (x, s) or t in known or h.len[t] < 5:
                continue
            call = ctx.cheapest(t, 2)
            if call and level_of(call) <= 3:
                return call, f"5+ {SYM[t]}."
        return 'Pass', "Nothing more to show."
    if after[1:] and after[-1] == 'Pass' and after[-2:-1] == ['X'] and (
            ctx.i_am_opener() and len(after) == 5 or not ctx.i_am_opener() and len(after) == 3):
        return 'Pass', "Partner's double is for penalty."
    return None


def _responder_passed(ctx: Ctx) -> bool:
    """I have already passed partner's opening: their action came in the pass-out seat."""
    at = next(k for k, (w, c) in enumerate(ctx.calls) if (w, c) == ctx.ours[0])
    return any(w == ctx.me for w, _ in ctx.calls[at + 1:])


def _passed_responder_raise(ctx: Ctx, x: str) -> tuple | None:
    """The simple raise after a balancing action, never the pre-emptive jump."""
    h = ctx.h
    if not (PASSED_RESPONDER_RAISE and _responder_passed(ctx)):
        return None
    if not (h.len[x] >= _preempt_support(x) or (h.len[x] >= 3 and h.hcp >= 6)):
        return None
    call = ctx.cheapest(x, 2)
    if call and level_of(call) == 2:
        return call, f"3+ {SYM[x]} ({_preempt_support(x)}+ under 6 HCP). Competing."
    return None


#: Responder's free raise of partner's one-level minor over their overcall
#: (the user's board, 2026-12-22: 1♦ (2♣) 2♦ on ♠QT7653 ♥KT ♦432 ♣J4, "we
#: don't have a fit, I only promise 4"). Opener's 1♦ is usually four, 1♣ can
#: be three, so three of mine is a seven-card fit at best: the raise needs
#: four, or three with a side singleton or void (ai.MINOR_RAISE_SHORT's
#: exception). Off, any three cards raise.
RESPONDER_MINOR_RAISE_FOUR = True


def _thin_minor_free_raise(ctx: Ctx, x: str) -> bool:
    return (RESPONDER_MINOR_RAISE_FOUR and x in MINORS and ctx.h.len[x] == 3
            and not ctx.h.short(x))


def _respond_over_interference(ctx: Ctx, x: str) -> tuple:
    h = ctx.h
    hcp = h.hcp
    sup = h.len[x]
    lb = _last_their_bid(ctx)
    if not lb:                                               # they doubled
        passed = _passed_responder_raise(ctx, x)
        if passed:
            return passed
        if x in MAJORS and sup >= 4 and hcp >= 10 and ctx.ok('2NT'):
            return '2NT', f"Jordan: 4+ {SYM[x]}, 10+ HCP."
        if hcp >= 10 and ctx.ok('XX'):
            return 'XX', "10+ HCP."
        if sup >= _preempt_support(x) and hcp <= 9 and ctx.ok(f"3{x}"):
            return f"3{x}", f"{_preempt_support(x)}+ {SYM[x]}, under 10 HCP. Pre-emptive."
        if sup >= 3 and hcp >= 6:
            call = ctx.cheapest(x, 2)
            if call and level_of(call) == 2:
                return call, f"3+ {SYM[x]}, 6-9 HCP."
        # Over the double a jump in a new suit is weak, like a weak jump overcall.
        long = [s for s in SUITS if s != x and h.len[s] >= 6]
        if long and WJO[0] <= hcp <= WJO[1]:
            s = max(long, key=lambda s: (h.len[s], SUITS.index(s)))
            cheap = ctx.cheapest(s, 1)
            if cheap:
                jump = f"{level_of(cheap) + 1}{s}"
                if level_of(jump) == 2 and ctx.ok(jump):
                    return jump, f"6+ {SYM[s]}, 3-9 HCP. Weak jump shift."
        for s in SUITS:
            if s != x and h.len[s] >= 4 and hcp >= 6 and ctx.ok(f"1{s}"):
                return f"1{s}", f"4+ {SYM[s]}, 6+ HCP."
        return 'Pass', "Nothing to show."
    lvl, their = parse_bid(lb)
    if lb == '2NT' and len(ctx.theirs) == 1:                 # unusual vs unusual
        shown = [s for s in SUITS if s != x][:2]             # their two suits
        rest = [s for s in SUITS if s != x and s not in shown]
        low, high = ctx.cheapest(shown[0], 3), ctx.cheapest(shown[1], 3)
        if sup >= _cue_support(x) and hcp >= 10 and low and level_of(low) == 3:
            return low, f"Limit raise or better in {SYM[x]}. Artificial."
        if rest and h.len[rest[0]] >= 5 and hcp >= 12 and high and level_of(high) == 3:
            return high, f"5+ {SYM[rest[0]]}, game forcing. Artificial."
        if sup >= 3 and hcp >= 6 and ctx.ok(f"3{x}"):
            return f"3{x}", f"3+ {SYM[x]}, competitive."
        return 'Pass', "Nothing to show."
    if their == 'NT':
        if hcp >= 9 and ctx.ok('X'):
            return 'X', "9+ HCP. Penalty."
        return 'Pass', "Nothing to show."
    # Over a MINOR opening the unbid major comes first: partner's 1C may be
    # three cards, and a negative double finds the 4-4 major fit.
    if x in MINORS:
        five = _five_card_major(ctx, x) if NEG_BIDS_FIVE else None
        if five:
            return five
        neg = _negative_double(ctx, x, lvl)
        if neg:
            return neg
    # A cuebid raise: limit raise or better. Only of THEIR suit -- after a
    # Michaels cuebid of ours, a bid of our suit is just a raise.
    cue_too_high = False
    need = _cue_support(x)
    if sup >= need and hcp >= 10 and their != x and their in SUITS:
        call = ctx.cheapest(their, 2)
        # A cuebid that forces the THREE level needs more than a bare limit
        # raise here: on a user's board 1H-(2C)-3C on three trumps and 10 HCP
        # drove 28 HCP to 3H, where seven tricks were the most available.
        cue_too_high = (CUE_LIMIT_AT_3 and call is not None and level_of(call) == 3
                        and sup < 4 and h.judge < 12)
        if call and level_of(call) <= 3 and not cue_too_high:
            return call, f"Cuebid: {need}+ {SYM[x]}, 10+ HCP. Artificial."
    passed = _passed_responder_raise(ctx, x)
    if passed:
        return passed
    if sup >= _preempt_support(x) and hcp <= 9 and ctx.ok(f"3{x}") and lvl <= 2 and \
            rank_of(f"3{x}") > rank_of(ctx.cheapest(x, 1) or '1C'):
        if ctx.cheapest(x, 2) != f"3{x}":
            return f"3{x}", f"{_preempt_support(x)}+ {SYM[x]}, under 10 HCP. Pre-emptive."
    if sup >= 3 and hcp >= 6 and not _thin_minor_free_raise(ctx, x):
        call = ctx.cheapest(x, 2)
        if call and level_of(call) <= 3 and (hcp <= 9 or cue_too_high):
            return call, _raise_alert(x, f"3+ {SYM[x]}, 6+ HCP.")
    if (JUMP_OVERCALL_GAME and x in MAJORS and lvl == 3 and their in SUITS
            and sup >= 3 and hcp >= 11 and ctx.ok(f"4{x}")):
        return f"4{x}", f"3+ {SYM[x]}, 11+ HCP. To play."
    for s in sorted(SUITS, key=lambda s: (h.len[s], SUITS.index(s)), reverse=True):
        if s in (x, their):
            continue
        call = ctx.cheapest(s, 1)
        if not call:
            continue
        if level_of(call) == 1 and h.len[s] >= 4 and hcp >= 6:
            return call, f"4+ {SYM[s]}, 6+ HCP."
        if level_of(call) == 2 and h.len[s] >= 5 and hcp >= 10:
            return call, f"5+ {SYM[s]}, 10+ HCP. Forcing."
    neg = _negative_double(ctx, x, lvl)
    if neg:
        return neg
    if h.stopper(their) and h.balanced:
        if 8 <= hcp <= 10 and ctx.ok('1NT'):
            return '1NT', f"8-10 HCP, {SYM[their]} stopper."
        if 11 <= hcp <= 12 and ctx.ok('2NT'):
            return '2NT', f"11-12 HCP, {SYM[their]} stopper."
        if hcp >= 13 and ctx.ok('3NT'):
            return '3NT', f"13+ HCP, {SYM[their]} stopper."
    if 3 <= sup < need and hcp >= 10:
        call = ctx.cheapest(x, 2)
        if call and level_of(call) <= 3:
            return call, _raise_alert(x, f"3+ {SYM[x]}, 6+ HCP.")
    return 'Pass', "Nothing to show."


def _preempt_support(x: str) -> int:
    """Trumps responder's pre-emptive jump raise over interference needs."""
    return 5 if PREEMPT_MINOR_FIVE and x in MINORS else 4


def _cue_support(x: str) -> int:
    """Cards responder's cuebid raise of partner's 1x opening needs."""
    if CUE_MINOR_SUPPORT and x in MINORS:
        return 4 if x == 'D' else 5
    return 3


def _five_card_major(ctx: Ctx, x: str) -> tuple | None:
    """Over their overcall of our minor: bid an unbid five-card major rather
    than make a negative double -- 1M on 6+ HCP, 2M on 10+. The alerts are
    the ones the same calls carry with four (one level) or five (two level)
    from the later branch: an alert reads the auction, not the hand."""
    h = ctx.h
    theirs = _their_suits(ctx)
    for s in sorted(MAJORS, key=lambda s: (h.len[s], SUITS.index(s)), reverse=True):
        if s == x or s in theirs or h.len[s] < 5:
            continue
        call = ctx.cheapest(s, 1)
        if not call:
            continue
        if level_of(call) == 1 and h.hcp >= 6:
            return call, f"4+ {SYM[s]}, 6+ HCP."
        if level_of(call) == 2 and h.hcp >= 10:
            return call, f"5+ {SYM[s]}, 10+ HCP. Forcing."
    return None


def _negative_double(ctx: Ctx, x: str, lvl: int) -> tuple | None:
    """Negative double through 3S: the unbid major(s), four each -- or, with no
    major unbid, four in each unbid suit."""
    if lvl > 3 or not ctx.ok('X'):
        return None
    lb = _last_their_bid(ctx)
    if ctx.calls[-1][1] != lb or rank_of(lb) > rank_of('3S'):
        return None
    theirs = _their_suits(ctx)
    unbid = [s for s in SUITS if s != x and s not in theirs]
    if not unbid:
        return None
    majors = [s for s in unbid if s in MAJORS]
    shown = majors or unbid
    h = ctx.h
    if any(h.len[s] < 4 for s in shown):
        return None
    need = NEGATIVE[lvl]
    if h.hcp < need:
        return None
    return 'X', f"Negative: 4+ {' '.join(SYM[s] for s in shown)}, {need}+ HCP."


def _answer_negative(ctx: Ctx, x: str) -> tuple | None:
    h = ctx.h
    if ctx.calls[-1][0] not in (ctx.me, ctx.pd) and parse_bid(ctx.calls[-1][1]):
        return _negative_double_competed(ctx, x)
    x_at = next(i for i, (w, c) in enumerate(ctx.calls) if w == ctx.pd and c == 'X')
    if NEG_ANSWER_ONCE and any(w == ctx.me for w, _ in ctx.calls[x_at + 1:]):
        return None
    # Only a double of a SUIT overcall is negative; over 1NT it is penalty.
    before = [c for w, c in ctx.calls[:x_at] if w not in (ctx.me, ctx.pd) and parse_bid(c)]
    if not before or strain_of(before[-1]) not in SUITS:
        return 'Pass', "Partner's double is for penalty."
    # Each answer says what it shows (a user asked for exactly this): a
    # four-card unbid suit; else the opening suit, five or more, denying four
    # in every unbid suit; else notrump, denying both. Rebidding a three- or
    # four-card minor would make "5+" false, so that is never the answer.
    theirs = _their_suits(ctx)
    unbid = [s for s in SUITS if s != x and s not in theirs]
    fours = sorted((s for s in unbid if h.len[s] >= 4),
                   key=lambda s: (s in MAJORS, h.len[s], SUITS.index(s)), reverse=True)
    for s in fours:
        call = ctx.cheapest(s, 1)
        if call and level_of(call) <= 3:
            return call, f"4+ {SYM[s]}."
    if fours:
        return 'Pass', "No room to show my suit."
    denied = ' or '.join(SYM[s] for s in reversed(unbid))
    if h.len[x] >= 5:
        call = ctx.cheapest(x, 1)
        if call and level_of(call) <= 3:
            return call, f"5+ {SYM[x]}, fewer than 4 {denied}."
    call = ctx.cheapest('NT', 1)
    if call and level_of(call) <= 2:
        return call, f"Fewer than 4 {denied}, fewer than 5 {SYM[x]}."
    return 'Pass', "Nothing to show."


#: The negative doubler's second call, 1x (y) X (P) 2z (P), z a new suit
#: opener showed instead of the suit the double asked for: with more x than
#: z, or as many, go back to 2x (the user's call, 2026-11-09: 1♦ (1♠) X (P)
#: 2♣ on ♠AQ875 ♥9432 ♦AK4 ♣J passed, and left a 4-1 club fit for the 5-3
#: diamonds). Opener's first suit is the longer or as long, so equal length
#: goes back too. There was no rule here: the fallback read only partner's
#: last suit, so a hand short in it passed. Only the cheap preference, at
#: the two level; anything else is left to the rules that were there.
NEG_PREFERENCE = True


def _preference_spot(ctx: Ctx, n: int) -> tuple | None:
    """(x, y, z) when the auction from its first bid is 1x (y) X (P) 2z (P)
    and n more calls, z a suit the double did not ask for, else None."""
    i = next((k for k, (_, c) in enumerate(ctx.calls) if c != 'Pass'), None)
    if i is None or len(ctx.calls) != i + 6 + n:
        return None
    (w0, c0), (_, c1), (w2, c2), (_, c3), (w4, c4), (_, c5) = ctx.calls[i:i + 6]
    x, y, z = strain_of(c0), strain_of(c1), strain_of(c4)
    if (w2 != PARTNERS[w0] or w4 != w0 or c2 != 'X' or c3 != 'Pass' or c5 != 'Pass'
            or level_of(c0) != 1 or x not in SUITS or y not in SUITS or y == x
            or level_of(c4) != 2 or z not in SUITS or z in (x, y)):
        return None
    unbid = [s for s in SUITS if s not in (x, y)]
    if z in ([s for s in unbid if s in MAJORS] or unbid):
        return None
    return x, y, z


#: ...and with values the doubler raises our longest fit instead of stopping
#: in the preference (the user's call, 2026-11-09, after the review of PR
#: #66): opener's 1x then 2z shows NEG_FIT_X cards of x (5 of a major, 4 of
#: a minor) and four of z. With 11+ (NEG_FIT_INVITE_HCP) and an eight-card
#: fit, 3 of it invites; with NEG_FIT_GAME_HCP+ and a major fit, game. Opener
#: accepts on NEG_FIT_ACCEPT_HCP+ (a major) or NEG_FIT_ACCEPT_MINOR_HCP+ (five
#: of a minor; None: never, as five of a minor measured -560 on 5 boards, all
#: worse), and an NEG_OPENER_GAME_HCP+ opener over a preference to a major
#: bids 4 of a six-card one or invites with 3x, which the doubler takes to
#: game on NEG_OPENER_ACCEPT_HCP+ (inviting in a minor measured -410, 0/4). Notrump measured a loss: 3NT on 15+, 2NT on 11-14,
#: -0.03/+0.02/-0.05 a board (`/mnt/project-files/neg-game/REPORT.md`), as
#: notrump plays badly in this game. None turns the tries off.
NEG_FIT_INVITE_HCP: int | None = 11
NEG_FIT_GAME_HCP = 15
NEG_FIT_ACCEPT_HCP = 14
NEG_FIT_ACCEPT_MINOR_HCP: int | None = None
NEG_OPENER_GAME_HCP: int | None = 18
NEG_OPENER_ACCEPT_HCP = 8


def _opener_shows(x: str, s: str) -> int:
    """Cards of s that 1x then 2z promises: 5 of a major x, 4 otherwise."""
    return 5 if s == x and x in MAJORS else 4


def _negative_doubler_fit(ctx: Ctx) -> tuple | None:
    """The doubler at 1x (y) X (P) 2z (P) with 11+: 3 (or 4) of the longest
    fit in opener's two suits, x on a tie."""
    if not NEG_PREFERENCE or NEG_FIT_INVITE_HCP is None or ctx.i_am_opener():
        return None
    spot = _preference_spot(ctx, 0)
    if spot is None:
        return None
    x, y, z = spot
    h = ctx.h
    if h.hcp < NEG_FIT_INVITE_HCP or any(h.len[s] >= 6 for s in SUITS if s not in (x, y, z)):
        return None
    s = max((x, z), key=lambda s: (h.len[s] + _opener_shows(x, s), s == x))
    need = 8 - _opener_shows(x, s)
    if h.len[s] < need:
        return None
    if s in MAJORS and h.hcp >= NEG_FIT_GAME_HCP and ctx.ok(f"4{s}"):
        return f"4{s}", f"{NEG_FIT_GAME_HCP}+ HCP, {need}+ {SYM[s]}. To play."
    if ctx.ok(f"3{s}"):
        return f"3{s}", f"{NEG_FIT_INVITE_HCP}+ HCP, {need}+ {SYM[s]}. Invitational."
    return None


def _answer_fit_invite(ctx: Ctx) -> tuple | None:
    """After 1x (y) X (P) 2z (P) and a 3-level raise of x or z by one side
    with only passes since: the other side bids game with the extras asked
    for, else passes. The invite is the doubler's on 11+, or opener's 3x on
    NEG_OPENER_GAME_HCP+ over the preference."""
    if not NEG_PREFERENCE:
        return None
    opener = ctx.i_am_opener()
    if opener:
        if NEG_FIT_INVITE_HCP is None:
            return None
        spot = _preference_spot(ctx, 2)
        if spot is None:
            return None
        x, _, z = spot
        (w6, c6), (_, c7) = ctx.calls[-2:]
        s = strain_of(c6)
        if w6 != ctx.pd or c7 != 'Pass' or c6 not in (f"3{x}", f"3{z}"):
            return None
        need = NEG_FIT_ACCEPT_HCP if s in MAJORS else NEG_FIT_ACCEPT_MINOR_HCP
        if need is None:
            return 'Pass', "No game in a minor."
    else:
        if NEG_OPENER_GAME_HCP is None:
            return None
        spot = _preference_spot(ctx, 4)
        if spot is None:
            return None
        x = spot[0]
        calls = ctx.calls[-4:]
        if ([c for _, c in calls] != [f"2{x}", 'Pass', f"3{x}", 'Pass']
                or calls[0][0] != ctx.me):
            return None
        s, need = x, NEG_OPENER_ACCEPT_HCP + (0 if x in MAJORS else 1)
    game = f"4{s}" if s in MAJORS else f"5{s}"
    if ctx.h.hcp >= need and ctx.ok(game):
        return game, f"{need}+ HCP, accepting."
    return 'Pass', "Minimum, declining."


def _negative_doubler_preference(ctx: Ctx) -> tuple | None:
    """The doubler: 2x with more x than z, or as many, and no six-card suit
    of its own to rebid (that was there before, and stays)."""
    if not NEG_PREFERENCE or ctx.i_am_opener():
        return None
    spot = _preference_spot(ctx, 0)
    if spot is None:
        return None
    x, y, z = spot
    h = ctx.h
    if h.len[z] >= 4 or h.len[x] < 2 or h.len[x] < h.len[z]:
        return None
    if any(h.len[s] >= 6 for s in SUITS if s not in (x, y, z)):
        return None
    call = f"2{x}"
    if not ctx.ok(call):
        return None
    return call, f"Preference to {SYM[x]}."


def _preference_stands(ctx: Ctx) -> tuple | None:
    """Opener after 1x (y) X (P) 2z (P) 2x (P): partner chose between my
    suits, which promises no fit or values beyond the double, so it stands.
    The fallback read it as a raise and bid game: 1♠ (2♣) X (P) 2♦ (P) 2♠
    (P) 4♠ on 13 HCP, doubled, -600 (fresh deal 1115, seed 9M)."""
    if not NEG_PREFERENCE or not ctx.i_am_opener():
        return None
    spot = _preference_spot(ctx, 2)
    if spot is None:
        return None
    x = spot[0]
    (w6, c6), (_, c7) = ctx.calls[-2:]
    if w6 != ctx.pd or c6 != f"2{x}" or c7 != 'Pass':
        return None
    h = ctx.h
    if NEG_OPENER_GAME_HCP is not None and h.hcp >= NEG_OPENER_GAME_HCP:
        # A strong opener bids again: the preference shows two or more of x.
        if x in MAJORS and h.len[x] >= 6 and ctx.ok(f"4{x}"):
            return f"4{x}", f"{NEG_OPENER_GAME_HCP}+ HCP, 6+ {SYM[x]}. To play."
        if x in MAJORS and ctx.ok(f"3{x}"):
            return f"3{x}", f"{NEG_OPENER_GAME_HCP}+ HCP. Invitational."
    return 'Pass', "Partner's preference stands."


#: Opener after 1x (1y) X (2y): jump in partner's suit, bid game in it, or
#: double with extra values and no fit.
NEG_COMPETED_JUMP_HCP = 15
NEG_COMPETED_GAME_HCP = 18
NEG_COMPETED_DOUBLE_HCP = 17


def _negative_promise(ctx: Ctx, x: str) -> tuple[list[str], str] | None:
    """(suits partner's negative double promised four of, their suit), or
    None if partner's double was not a negative double of a suit overcall."""
    x_at = next(i for i, (w, c) in enumerate(ctx.calls) if w == ctx.pd and c == 'X')
    before = [c for w, c in ctx.calls[:x_at] if w not in (ctx.me, ctx.pd) and parse_bid(c)]
    if not before or strain_of(before[-1]) not in SUITS:
        return None
    unbid = [s for s in SUITS if s != x and s not in [strain_of(c) for c in before]]
    return [s for s in unbid if s in MAJORS] or unbid, strain_of(before[-1])


def _negative_double_competed(ctx: Ctx, x: str) -> tuple | None:
    """1x (1y) X (2y): they bid over partner's negative double. With four in
    a suit the double promised, bid it -- cheapest with a minimum, a jump with
    15-17, game in a major with 18+; else rebid a six-card suit; else double
    with 17+ (extra values, no fit); else pass. The fallback used to read
    partner here as having passed, and never once bid the fit."""
    promise = _negative_promise(ctx, x)
    x_at = next(i for i, (w, c) in enumerate(ctx.calls) if w == ctx.pd and c == 'X')
    if promise is None or len(ctx.calls) != x_at + 2:
        return None
    shown, _ = promise
    h = ctx.h
    theirs = _their_suits(ctx)
    fits = [s for s in shown if s not in theirs and h.len[s] >= 4]
    if fits:
        s = max(fits, key=lambda s: (h.len[s], -SUITS.index(s)))   # ties: cheaper
        cheap = ctx.cheapest(s, 2)
        if cheap and (level_of(cheap) <= 3 or h.hcp >= NEG_COMPETED_JUMP_HCP):
            lvl = level_of(cheap)
            if h.hcp >= NEG_COMPETED_GAME_HCP and s in MAJORS:
                lvl = max(lvl, 4)
            elif h.hcp >= NEG_COMPETED_JUMP_HCP:
                lvl = min(lvl + 1, 4)
            call = f"{lvl}{s}"
            if call == cheap:
                return call, f"4+ {SYM[s]}, partner's suit."
            if ctx.ok(call):
                return call, f"4+ {SYM[s]}, partner's suit, {NEG_COMPETED_JUMP_HCP}+ HCP."
            return cheap, f"4+ {SYM[s]}, partner's suit."
    if h.len[x] >= 6:
        call = ctx.cheapest(x, 2)
        if call and level_of(call) <= 3:
            return call, f"6+ {SYM[x]}."
    # Only over a two-level bid: higher, partner has no cheap answer, and a
    # forced pass leaves the double in for penalty (deal 334: 3S doubled made).
    if h.hcp >= NEG_COMPETED_DOUBLE_HCP and level_of(ctx.calls[-1][1]) <= 2 and ctx.ok('X'):
        return 'X', f"{NEG_COMPETED_DOUBLE_HCP}+ HCP, extra values. Partner may pass for penalty."
    return 'Pass', "Minimum, nothing more to show."


def _answer_extras_double(ctx: Ctx) -> tuple | None:
    """1x (1y) X (2y) X (P): opener's double shows extra values without a fit
    for my suit. Pass for penalty with length and honours in their suit,
    else bid: a five-card suit I promised, partner's suit, my promised suit."""
    seq = ctx.seq
    if (ctx.i_am_opener() or len(seq) != 3 or seq[1:] != ['X', 'X']
            or ctx.ours[1][0] != ctx.me or ctx.ours[2][0] != ctx.pd
            or level_of(seq[0]) != 1 or strain_of(seq[0]) not in SUITS
            or ctx.calls[-1][1] != 'Pass'):
        return None
    x = strain_of(seq[0])
    i = next(k for k, (w, c) in enumerate(ctx.calls) if w == ctx.me and c == 'X')
    after = ctx.calls[i + 1:]
    if len(after) != 3 or not parse_bid(after[0][1]) or after[1][0] != ctx.pd:
        return None
    before = [c for w, c in ctx.calls[:i] if w not in (ctx.me, ctx.pd) and parse_bid(c)]
    if not before or strain_of(before[-1]) not in SUITS:
        return None
    y = strain_of(after[0][1])
    h = ctx.h
    if y in SUITS and h.len[y] >= 4 and h.top(y, ('A', 'K', 'Q', 'J', '10')) >= 2:
        return 'Pass', _convert_alert(y, 4)
    unbid = [s for s in SUITS if s != x and s not in [strain_of(c) for c in before]]
    shown = [s for s in unbid if s in MAJORS] or unbid
    mine = [s for s in shown if s != y]
    answer = "Natural, answering partner's double."
    for s in sorted(mine, key=lambda s: h.len[s], reverse=True):
        if h.len[s] >= 5:
            call = ctx.cheapest(s, 2)
            if call and level_of(call) <= 3:
                return call, answer
    if h.len[x] >= 3:
        call = ctx.cheapest(x, 2)
        if call and level_of(call) <= 3:
            return call, "Preference to partner's suit."
    for s in sorted(mine, key=lambda s: h.len[s], reverse=True):
        call = ctx.cheapest(s, 2)
        if call and level_of(call) <= 3:
            return call, answer
    call = ctx.cheapest(x, 2)
    if call and level_of(call) <= 3:
        return call, "Preference to partner's suit."
    return 'Pass', "Nothing better than defending."


# ── Runouts after 1NT is doubled ──────────────────────────────────────────────

#: The user's runouts over a penalty double of our 1NT opening (2026-10-28),
#: DONT-like. Responder: Pass is willing to play (opener may still pull with a
#: five-card suit); XX one long suit, opener bids 2♣, pass or correct; 2♣
#: clubs and a higher suit, 2♦ diamonds and a higher, 2♥ hearts and spades,
#: 4+ in each. Opener passes with a fit or bids the next suit up, which
#: responder passes or corrects. Responder runs only with RUNOUT_MAX HCP or
#: fewer; with 5+ we have half the deck and 1NT doubled is passed (the user's
#: pick: 4 measured +0.09 a board, t = 2.2, against 7's +0.07 on 20,000
#: fresh deals).
NT_RUNOUTS = True
RUNOUT_MAX = 4
RUNOUT_SINGLE = 5
OPENER_PULLS = True
RUNOUT_ALERTS = {
    'XX': "Runout: one long suit, asks for 2♣. Artificial.",
    '2C': f"Runout: 4+ {SYM['C']} and a higher suit.",
    '2D': f"Runout: 4+ {SYM['D']} and a major.",
    '2H': f"Runout: 4+ {SYM['H']} and 4+ {SYM['S']}.",
}


def _runout_calls(ctx: Ctx) -> list | None:
    """Our side's calls (passes included) since their penalty double of our
    1NT opening, or None if this is not that auction: the double came while
    1NT was the only bid."""
    if not NT_RUNOUTS or not ctx.we_opened or not ctx.seq or ctx.seq[0] != '1NT':
        return None
    bids = [(i, w, c) for i, (w, c) in enumerate(ctx.calls) if c != 'Pass']
    if len(bids) < 2:
        return None
    i, w, c = bids[1]
    if c != 'X' or w in (ctx.me, ctx.pd):
        return None
    return [(w, c) for w, c in ctx.calls[i + 1:] if w in (ctx.me, ctx.pd)]


#: Partner's 2NT over their runout is the Lebensohl relay, answered by
#: `_nt_interference` (3C), not passed here.
LEBENSOHL_AFTER_RUNOUT = True
#: ...and after opener's 3C the relayer bids his long suit, as over an
#: overcall (found 2026-11-13: 1NT X P 2H P 2S 2NT P 3C, and responder passed
#: 3C with ♥Q8762 ♣T8, "Nothing to add": 3C doubled went five down).
#: Measured on the same deals: +6.11, +2.69, +4.71 a board (t 5.9, 3.0, 5.8).
LEBENSOHL_RELAYER_FIX = True


def _nt_runout(ctx: Ctx) -> tuple | None:
    ours = _runout_calls(ctx)
    if ours is None:
        return None
    h = ctx.h
    opener = ctx.i_am_opener()
    mine = [c for w, c in ours if w == ctx.me]
    his = [c for w, c in ours if w == ctx.pd]
    interrupted = any(parse_bid(c) for _, c in ctx.theirs)
    if interrupted and all(c == 'Pass' for _, c in ours):
        return None             # they ran before we did: the usual competition
    if not opener and not mine:
        return _runout_choice(ctx)
    if opener and not mine:
        if not his:
            return 'Pass', "Partner may run."
        r = his[0]
        if interrupted:
            return 'Pass', "Nothing to add."
        if r == 'Pass':
            if OPENER_PULLS:
                five = [s for s in SUITS if h.len[s] >= 5]
                if five and ctx.ok(f"2{five[0]}"):
                    return f"2{five[0]}", f"5+ {SYM[five[0]]}, running from 1NT doubled."
            return 'Pass', "Playing 1NT doubled."
        if r == 'XX' and ctx.ok('2C'):
            return '2C', "Forced: partner passes or bids the long suit. Artificial."
        if r in ('2C', '2D'):
            s = strain_of(r)
            up = SUITS[SUITS.index(s) + 1]
            higher = [x for x in SUITS[SUITS.index(s) + 1:] if s == 'C' or x in MAJORS]
            fit = h.len[s] >= 4 or (h.len[s] == 3 and not any(h.len[x] >= 4 for x in higher))
            if fit or not ctx.ok(f"2{up}"):
                return 'Pass', "Fit for partner's first suit."
            return f"2{up}", "Pass or correct: asks for partner's other suit. Artificial."
        if r == '2H':
            if h.len['S'] > h.len['H'] and ctx.ok('2S'):
                return '2S', f"Prefers {SYM['S']}."
            return 'Pass', f"Prefers {SYM['H']}."
        return 'Pass', "Partner placed the contract."
    if not opener and len(mine) == 1 and len(his) == 1 and not interrupted:
        r, o = mine[0], his[0]
        if r == 'XX':
            s = h.longest()
            if o == '2C' and s == 'C':
                return 'Pass', "Clubs, to play."
            call = f"2{s}"
            if ctx.ok(call):
                return call, f"Runout: the long suit, {SYM[s]}."
            return 'Pass', "Nothing to add."
        if r in ('2C', '2D') and o in ('2D', '2H') and o == f"2{SUITS[SUITS.index(strain_of(r)) + 1]}":
            s = strain_of(o)
            if h.len[s] >= 4:
                return 'Pass', "That is my other suit."
            other = [x for x in SUITS[SUITS.index(s) + 1:] if h.len[x] >= 4]
            if other and ctx.ok(f"2{other[0]}"):
                return f"2{other[0]}", f"Runout: 4+ {SYM[other[0]]}, the other suit."
            return 'Pass', "Nothing to add."
    if (LEBENSOHL_AFTER_RUNOUT and opener and interrupted and ctx.calls[-3:-2]
            and ctx.calls[-2][0] == ctx.pd and ctx.calls[-2][1] == '2NT'):
        return None             # the Lebensohl relay is answered with 3C
    if (LEBENSOHL_RELAYER_FIX and not opener and interrupted and mine and mine[-1] == '2NT'
            and his and his[-1] == '3C' and ctx.calls[-2][0] == ctx.pd):
        return None             # ...and the relayer then names his suit there
    return 'Pass', "Nothing to add."


def _runout_choice(ctx: Ctx) -> tuple:
    """Responder's first call over the double."""
    h = ctx.h
    if h.hcp > RUNOUT_MAX:
        return 'Pass', f"{RUNOUT_MAX + 1}+ HCP: willing to play 1NT doubled."
    four = [s for s in SUITS if h.len[s] >= 4]
    if 'C' in four and len(four) >= 2:
        call = '2C'
    elif 'D' in four and any(m in four for m in MAJORS):
        call = '2D'
    elif 'H' in four and 'S' in four:
        call = '2H'
    elif h.len[h.longest()] >= RUNOUT_SINGLE:
        call = 'XX'
    else:
        return 'Pass', "No runout: playing 1NT doubled."
    if not ctx.ok(call):
        return 'Pass', "Nothing to add."
    return call, RUNOUT_ALERTS[call]


#: Stayman, then they bid (1NT-2♣-(2♦), or over the answer): opener still
#: shows a four-card major it can bid at the same level, and responder's game
#: force or invitation carries on, as the championship archive's experts did.
#: Before, both passed whatever they held: a game force passed out (3♦) with a
#: 4-4 heart fit (fresh deals 9642 and 2270, the Smolen measurement).
#: Responder looks for a major fit only: no 3NT and no 2NT invitation over
#: their bid, which measured worse (BIDDING.md).
STAYMAN_CONTESTED = True
#: ...and we still reach our game over their bid (the user, 2026-11-02:
#: 2NT P 3♣ (3♦) went P P P with 31 HCP). A 2NT opener with no major to show
#: bids 3NT with a stopper in their suit (STAYMAN_OPENER_3NT), so its pass
#: denies one. With four or more of their suit and a stopper, opener (or an
#: invitational responder) doubles for penalty (STAYMAN_PENALTY_X).
#: Responder with game values and no major fit doubles with four of their
#: suit, else bids 3NT with a stopper (STAYMAN_RESPONDER_3NT); with no
#: stopper STAYMAN_NO_STOP says: '3NT' (when opener's pass didn't deny one;
#: else double), 'X' (double, penalty on values), or None (pass, as before).
STAYMAN_OPENER_3NT = True
STAYMAN_PENALTY_X = True
STAYMAN_RESPONDER_3NT = True
STAYMAN_NO_STOP = None
STAYMAN_X_ALERT = "Penalty: 4+ {}."
STAYMAN_VALUES_X = "Penalty: values, no major fit."


def _ran_from_double(ctx: Ctx) -> bool:
    """Did they bid again after our last double?"""
    at = max(i for i, (w, c) in enumerate(ctx.calls) if c == 'X' and w in (ctx.me, ctx.pd))
    return any(w not in (ctx.me, ctx.pd) and parse_bid(c) for w, c in ctx.calls[at + 1:])


def _stayman_no_fit(ctx: Ctx, their: str | None, denied: bool) -> tuple | None:
    """Responder's game force with no major fit, over their bid: penalty
    double, 3NT, or None to pass. `denied`: opener's pass denied a stopper."""
    h = ctx.h
    if their not in SUITS:
        return None
    if STAYMAN_PENALTY_X and h.len[their] >= 4 and ctx.ok('X'):
        return 'X', STAYMAN_VALUES_X
    if STAYMAN_RESPONDER_3NT and h.stopper(their) and ctx.ok('3NT'):
        return '3NT', TO_PLAY
    if STAYMAN_NO_STOP == '3NT' and not denied and ctx.ok('3NT'):
        return '3NT', TO_PLAY
    if STAYMAN_NO_STOP in ('3NT', 'X') and ctx.ok('X'):
        return 'X', STAYMAN_VALUES_X
    return None


def _stayman_contested(ctx: Ctx) -> tuple | None:
    """Our 1NT/2NT, Stayman unopposed, then they bid. None when the auction
    isn't that, or has gone past the rounds below."""
    seq, h = ctx.seq, ctx.h
    base = level_of(seq[0])
    code = _nt_codes(base)
    lvl = 2 if base == 1 else 3
    if len(seq) < 2 or seq[1] != code['stayman']:
        return None
    at = next(i for i, (w, c) in enumerate(ctx.calls) if c == code['stayman']
              and w in (ctx.me, ctx.pd))
    if any(w not in (ctx.me, ctx.pd) and c != 'Pass' for w, c in ctx.calls[:at]):
        return None                                  # they were in before Stayman
    lb = _last_their_bid(ctx)
    their = strain_of(lb)
    lo, hi = _nt_range(seq, 0)
    # Opener's answer to Stayman, None when opener passed over their bid.
    answer = seq[2] if len(seq) > 2 and ctx.ours[2][0] == ctx.opener else None
    shown = strain_of(answer) if answer and level_of(answer) == lvl \
        and strain_of(answer) in MAJORS else None
    told = 3 if answer else 2                        # our calls when responder bids again
    if ctx.i_am_opener() and len(seq) == 2:
        for m in MAJORS:
            call = f"{lvl}{m}"
            if h.len[m] >= 4 and ctx.ok(call):
                return call, f"4+ {SYM[m]}."
        if their in SUITS:
            if STAYMAN_PENALTY_X and h.len[their] >= 4 and h.stopper(their) and ctx.ok('X'):
                return 'X', STAYMAN_X_ALERT.format(SYM[their])
            if STAYMAN_OPENER_3NT and base == 2 and h.stopper(their) and ctx.ok('3NT'):
                return '3NT', f"{SYM[their]} stopper, no major to show."
        return 'Pass', "No major to show."
    if not ctx.i_am_opener() and len(seq) == told:
        hcp = h.judge
        if answer == '3NT' or (answer == 'X' and not _ran_from_double(ctx)):
            return 'Pass', "Partner placed the contract."
        if shown and h.len[shown] >= 4:
            if hcp + lo >= GAME_MAJOR and ctx.ok(f"4{shown}"):
                return f"4{shown}", TO_PLAY
            if ctx.ok(f"3{shown}"):
                return f"3{shown}", "Invitational."
            return 'Pass', "No game."
        if hcp + lo >= NT_GAME:
            smolen = _smolen_shape(h)
            if smolen and answer == f"{lvl}D" and ctx.ok(f"3{smolen[1]}"):
                five, four = smolen
                return f"3{four}", (f"Smolen: 5 {SYM[five]}, 4 {SYM[four]}, "
                                    "game forcing. Artificial.")
            for m in sorted(MAJORS, key=lambda m: -h.len[m]):
                if m != their and m != shown and h.len[m] >= 5 and ctx.ok(f"3{m}"):
                    return f"3{m}", f"5+ {SYM[m]}, game forcing."
            denied = base == 2 and STAYMAN_OPENER_3NT and answer is None
            game = _stayman_no_fit(ctx, their, denied)
            if game:
                return game
        elif (STAYMAN_PENALTY_X and their in SUITS and h.len[their] >= 4
              and h.stopper(their) and ctx.ok('X')):
            return 'X', STAYMAN_VALUES_X
        return 'Pass', "No major fit."
    if ctx.i_am_opener() and len(seq) == told + 1:
        last = seq[-1]
        five = _smolen(seq, 0)
        if five:
            if h.len[five] >= 3 and ctx.ok(f"4{five}"):
                return f"4{five}", f"3 {SYM[five]}, to play."
            return ('3NT', f"Fewer than 3 {SYM[five]}, to play.") if ctx.ok('3NT') \
                else ('Pass', "Partner placed the contract.")
        s = strain_of(last)
        if last == '2NT' or (s == shown and level_of(last) == 3):
            if h.judge >= hi - 1:
                call = f"4{s}" if s == shown else '3NT'
                if ctx.ok(call):
                    return call, TO_PLAY
            return 'Pass', "Minimum, declining."
        if level_of(last) == 3 and s in MAJORS:
            if h.len[s] >= 3 and ctx.ok(f"4{s}"):
                return f"4{s}", TO_PLAY
            if ctx.ok('3NT'):
                return '3NT', TO_PLAY
        return 'Pass', "Partner placed the contract."
    return None


#: Negative doubles with Lebensohl over 1NT (2♥/2♠) (the user's system,
#: 2026-11-03): the double shows values, NEG_X_HCP+, not four of their
#: major. Without it a responder with values and no five-card suit passed,
#: so a pass didn't deny values. Opener passes with four of theirs (penalty),
#: else bids four of the other major, 2NT/3NT with a stopper, or a minor.
NEG_X_1NT = True
NEG_X_HCP = 8


def _neg_x_spot(ctx: Ctx, doubled: bool = False) -> bool:
    """Our 1NT opening and their 2♥/2♠ straight over it: the last call, or
    (`doubled`) followed straight away by our double."""
    if not NEG_X_1NT or not ctx.seq or ctx.seq[0] != '1NT':
        return False
    i = next(k for k, (w, c) in enumerate(ctx.calls) if c == '1NT')
    if i + 1 >= len(ctx.calls) or ctx.calls[i + 1][1] not in ('2H', '2S'):
        return False
    if not doubled:
        return len(ctx.calls) == i + 2
    return i + 2 < len(ctx.calls) and ctx.calls[i + 2][1] == 'X'


def _answer_neg_x(ctx: Ctx, their: str) -> tuple:
    """Opener, after 1NT (2M) X (P)."""
    h = ctx.h
    other = 'S' if their == 'H' else 'H'
    if h.len[their] >= 4:
        return 'Pass', f"4+ {SYM[their]}: defending."
    if h.len[other] >= 4:
        call = ctx.cheapest(other, 2)
        if call and level_of(call) <= 3:
            return call, f"4+ {SYM[other]}."
    if h.stopper(their):
        if h.hcp >= 16 and ctx.ok('3NT'):
            return '3NT', f"{SYM[their]} stopper, 16+ HCP."
        if ctx.ok('2NT'):
            return '2NT', f"{SYM[their]} stopper, 15 HCP."
    m = max(MINORS, key=lambda x: (h.len[x], SUITS.index(x)))
    call = ctx.cheapest(m, 3)
    if call and level_of(call) == 3:
        return call, f"No {SYM[their]} stopper, 3+ {SYM[m]}."
    return 'Pass', "Nothing to add."


def _after_neg_x(ctx: Ctx, their: str, o: str) -> tuple:
    """Responder, after 1NT (2M) X (P) and opener's answer. 10+ HCP is
    game opposite the 1NT (NEG_X_GAME): a 4-3 major fit without a stopper,
    a minor fit, or 3NT where opener may hold the stopper (the review of
    PR #62, 2026-11-03: 11 HCP passed 2♠ and 3♣ with 26 between the hands)."""
    h = ctx.h
    if o == 'Pass':
        return 'Pass', "Defending."
    gf = h.hcp >= 10
    s = strain_of(o)
    stop = h.stopper(their)
    if s in MAJORS and s != their:
        if h.len[s] >= 4 or (NEG_X_GAME and gf and h.len[s] >= 3 and not stop):
            return (f"4{s}", TO_PLAY) if gf and ctx.ok(f"4{s}") else ('Pass', "To play.")
    elif o == '3NT' or (o == '2NT' and not gf):
        return 'Pass', "To play."
    elif o == '2NT':
        return ('3NT', TO_PLAY) if ctx.ok('3NT') else ('Pass', "To play.")
    if gf:
        if stop and ctx.ok('3NT'):
            return '3NT', TO_PLAY
        if NEG_X_GAME and s in MINORS and h.len[s] >= 4:
            game = f"5{s}" if h.hcp >= NEG_X_MINOR_GAME else f"4{s}"
            if ctx.ok(game):
                return game, TO_PLAY
        if NEG_X_GAME and s in MAJORS and s != their and ctx.ok('3NT'):
            return '3NT', TO_PLAY       # opener showed the major first: may hold a stopper
    return 'Pass', "To play."


#: Over their bid after our negative double, 1NT (2M) X (3M): opener bids
#: four of the other major at the three level or doubles their bid with 4+
#: of it; responder, after opener's pass, bids 3NT with the stoppers or
#: doubles with 10+ (the review of PR #62: 3♥ played undoubled against 27).
NEG_X_COMPETE = True
#: Responder's 10+ HCP reaches game after opener's answer (above).
NEG_X_GAME = True
NEG_X_MINOR_GAME = 12


def _neg_x_index(ctx: Ctx) -> int:
    return next(k for k, (w, c) in enumerate(ctx.calls) if c == '1NT')


def _neg_x_competed(ctx: Ctx) -> tuple | None:
    """1NT (2M) X (bid): opener's call; 1NT (2M) X (bid) P (P): responder's;
    1NT (2M) X (bid) P (P) X (P): opener's again."""
    if not NEG_X_COMPETE or not _neg_x_spot(ctx, doubled=True):
        return None
    i = _neg_x_index(ctx)
    after = [c for _, c in ctx.calls[i + 3:]]
    if not after or not parse_bid(after[0]):
        return None
    h, orig, bid = ctx.h, strain_of(ctx.calls[i + 1][1]), after[0]
    their = {orig, strain_of(bid)} & set(SUITS)
    other = 'S' if orig == 'H' else 'H'
    if ctx.i_am_opener() and len(after) == 1:
        if other not in their and h.len[other] >= 4:
            call = ctx.cheapest(other, 3)
            if call and level_of(call) == 3:
                return call, f"4+ {SYM[other]}."
        if strain_of(bid) in SUITS and h.len[strain_of(bid)] >= 4 and ctx.ok('X'):
            return 'X', f"Penalty: 4+ {SYM[strain_of(bid)]}."
        return 'Pass', "Nothing to add."
    if not ctx.i_am_opener() and after[1:] == ['Pass', 'Pass']:
        if h.hcp >= 10:
            if all(h.stopper(t) for t in their) and ctx.ok('3NT'):
                return '3NT', TO_PLAY
            if ctx.ok('X'):
                return 'X', "Penalty: 10+ HCP."
        return 'Pass', "Nothing more to show."
    if (after[1:] == ['X', 'Pass'] and not ctx.i_am_opener()
            or after[1:] == ['Pass', 'Pass', 'X', 'Pass'] and ctx.i_am_opener()):
        return 'Pass', "Partner's double stands."
    return None


#: Systems on over their 2♣ overcall of our 1NT (the user, 2026-11-04):
#: double is Stayman, 2♦ and 2♥ transfer, Texas stays. 1NT (2♣) X P 2♦ P P
#: passed on ♠JT762 ♥A93 ♦A42 ♣KT, 10 HCP: a transfer to spades, and after
#: the denial 2NT. While they only pass after the 2♣, the auction runs as
#: 1NT 2♣ would uncontested; other hands keep Lebensohl (below).
#: Measured on 60,000 fresh boards: +0.00 a board. Kept as the user's system.
NT_2C_SYSTEMS = True
#: ...but the double promises a four-card major (the user, 2026-11-13). The
#: uncontested system also uses Stayman as its invitation with no major
#: (1NT 2♣ 2♦ 2NT), so 1NT (2♣) X was explained as Stayman on
#: ♠763 ♥KQJ ♦- ♣K976532: seven of their suit, no major. Without a major the
#: hand takes the Lebensohl answers below (which pass it).
NT_2C_X_MAJOR = False
#: The double's alert: the uncontested system's Stayman, which may hold no
#: major (an invitation), and Lebensohl's double, which holds one.
STAYMAN_DOUBLE = "Stayman: a 4-card major, or invitational values. Artificial."
#: Their bid over our Stayman double (1NT (2♣) X (2♦)): the auction runs as
#: Stayman contested (STAYMAN_CONTESTED): opener shows a four-card major it
#: can bid at the two level, responder raises or carries on. Before, opener's
#: 2♠ had no agreed meaning and the robots passed.
STAYMAN_X_CONTESTED = False
#: Systems on keeps the minor transfers too (the user, 2026-11-13): 2NT
#: transfers to clubs and 3♣ to diamonds, as over 1NT uncontested. Before,
#: only the double and 2♦/2♥ ran, and a long minor took Lebensohl.
NT_2C_MINOR_TRANSFERS = True


def _stayman_x_contested(ctx: Ctx) -> tuple | None:
    """1NT (2♣) X, our double Stayman, then they bid again: answered as
    1NT P 2♣ and their bid (`_stayman_contested`)."""
    seq, calls = ctx.seq, ctx.calls
    if not (STAYMAN_X_CONTESTED and NT_2C_SYSTEMS and STAYMAN_CONTESTED
            and len(seq) >= 2 and seq[:2] == ['1NT', 'X']):
        return None
    us = (ctx.me, ctx.pd)
    i = next(k for k, (w, c) in enumerate(calls) if c == '1NT')
    if (i + 2 >= len(calls) or calls[i + 1][1] != '2C' or calls[i + 2][1] != 'X'
            or calls[i + 2][0] == ctx.opener
            or any(w not in us and c != 'Pass' for w, c in calls[:i])):
        return None
    if not any(w not in us and c != 'Pass' for w, c in calls[i + 3:]):
        return None                                  # theirs only passes: systems on
    as_stayman = copy.copy(ctx)
    as_stayman.calls = (calls[:i + 1] + [(calls[i + 1][0], 'Pass'), (calls[i + 2][0], '2C')]
                        + calls[i + 3:])
    as_stayman.ours = [(w, c) for w, c in as_stayman.calls if w in us and c != 'Pass']
    as_stayman.theirs = [(w, c) for w, c in as_stayman.calls if w not in us and c != 'Pass']
    as_stayman.seq = [c for _, c in as_stayman.ours]
    return _stayman_contested(as_stayman)


#: With the minor transfers on over their 2♣, 2NT is the club transfer, so
#: Lebensohl's 2NT relay is gone there (found reviewing v0.1.6-alpha: 1NT (2♣)
#: 2NT "Lebensohl", opener completed the club transfer and responder passed 3♣
#: with ♣52 and five diamonds). A minor transfer wants six (the user,
#: 2026-11-13), so the weak five-card diamond hand passes 2♣.


def _nt_2c_systems_on(ctx: Ctx) -> bool:
    """Our 1NT, their 2♣ straight after it, and nothing else from them."""
    seq = ctx.seq
    if not NT_2C_SYSTEMS or not seq or seq[0] != '1NT' or [c for _, c in ctx.theirs] != ['2C']:
        return False
    i = next(k for k, (w, c) in enumerate(ctx.calls) if c == '1NT')
    return i + 1 < len(ctx.calls) and ctx.calls[i + 1][1] == '2C'


def _nt_2c_systems(ctx: Ctx) -> tuple | None:
    seq = ctx.seq
    if not _nt_2c_systems_on(ctx):
        return None
    as_opened = copy.copy(ctx)
    as_opened.seq = seq[:1] + ['2C' if c == 'X' and k == 1 else c for k, c in enumerate(seq[1:], 1)]
    if len(seq) == 1:
        if ctx.i_am_opener() or ctx.calls[-1][1] != '2C':
            return None
        decision = _nt_response(as_opened, 1, *NT1)
        if decision[0] == '2C' and NT_2C_X_MAJOR:
            if not any(ctx.h.len[m] >= 4 for m in MAJORS):
                return None
            if ctx.ok('X'):
                return 'X', "Stayman: 4+ cards in a major. Artificial."
        if decision[0] == '2C' and ctx.ok('X'):
            return 'X', STAYMAN_DOUBLE
        if decision[0] in ('2D', '2H', '4D', '4H') and ctx.ok(decision[0]):
            return decision
        if NT_2C_MINOR_TRANSFERS and decision[0] in ('2NT', '3C') and ctx.ok(decision[0]):
            return decision
        return None
    if seq[1] not in ('X', '2D', '2H') + (('2NT', '3C') if NT_2C_MINOR_TRANSFERS else ()):
        return None
    if len(seq) == 2 and ctx.i_am_opener() and seq[1] != 'X':
        return _nt_opener_answer(as_opened, 1, seq[1], *NT1)
    if len(seq) == 3 and not ctx.i_am_opener():
        return placed(ctx, _nt_responder_second(as_opened, 1, as_opened.seq, *NT1))
    if len(seq) == 4 and ctx.i_am_opener():
        return placed(ctx, _nt_opener_third(as_opened, 1, as_opened.seq, *NT1))
    return None


#: Our 1NT overcall of their one-level suit, then their suit bid, (1x) 1NT
#: (2y) ?: a bid of opener's suit x is never natural, as the 1NT bidder
#: already stops it (the user, 2026-12-08). It is Stayman: 10+ HCP and four
#: cards in a major neither of them bid, game forcing. The 1NT bidder shows
#: such a major, else bids 3NT; partner raises a fit to game, else 3NT.
#: False: x is natural (5+, to play at two, game forcing at three).
NT_OVERCALL_STAYMAN = True
NT_OVERCALL_STAYMAN_ALERT = "Stayman: 10+ HCP, 4 cards in a major they haven't bid. Artificial."
#: ...and Texas stays on there (the user, 2026-12-08): game values and six
#: of a major neither of them bid, 4♦ for hearts and 4♥ for spades; the 1NT
#: bidder completes it. Never a natural game in opener's suit.
NT_OVERCALL_TEXAS = True


def _nt_overcall_opening(ctx: Ctx) -> str | None:
    """Their opening suit when our first call was a 1NT overcall of it."""
    if not (NT_OVERCALL_STAYMAN and NT_OVERCALL_LEBENSOHL) or ctx.we_opened \
            or not ctx.seq or ctx.seq[0] != '1NT':
        return None
    first = next((c for _, c in ctx.calls if c != 'Pass'), '')
    if level_of(first) != 1 or strain_of(first) not in SUITS:
        return None
    return strain_of(first)


def _nt_overcall_stayman(ctx: Ctx, opened: str, their: str) -> tuple | None:
    """The rounds after partner's (or my) Stayman bid of opener's suit."""
    seq, h = ctx.seq, ctx.h
    unbid = [m for m in MAJORS if m not in (opened, their)]
    texas = {'4D': 'H', '4H': 'S'}.get(seq[1]) if len(seq) >= 2 else None
    if NT_OVERCALL_TEXAS and texas in unbid:
        if ctx.i_am_opener() and len(seq) == 2:
            if ctx.ok(f"4{texas}"):
                return f"4{texas}", f"Completing the transfer to {SYM[texas]}."
            return 'Pass', "No room."
        if len(seq) >= 3:
            return 'Pass', "Partner placed the contract."
        return None
    if len(seq) < 2 or strain_of(seq[1]) != opened:
        return None
    if ctx.i_am_opener() and len(seq) == 2:
        for m in sorted(unbid, key=lambda m: -h.len[m]):
            call = ctx.cheapest(m, 2)
            if h.len[m] >= 4 and call and level_of(call) <= 4:
                return call, f"4+ {SYM[m]}, answering Stayman."
        if ctx.ok('3NT'):
            return '3NT', "No four-card major to show."
        return 'Pass', "No room."
    if not ctx.i_am_opener() and len(seq) == 3:
        answer = seq[2]
        s = strain_of(answer)
        if answer == '3NT' or level_of(answer) >= 4:
            return 'Pass', "Partner placed the contract."
        if s in MAJORS and h.len[s] >= 4 and ctx.ok(f"4{s}"):
            return f"4{s}", TO_PLAY
        if ctx.ok('3NT'):
            return '3NT', TO_PLAY
        return 'Pass', "No room."
    if len(seq) >= 4:
        return 'Pass', "Partner placed the contract."
    return None


def _nt_interference(ctx: Ctx) -> tuple | None:
    """Our 1NT/2NT/2C was overcalled. Over 2C, a double is Stayman;
    otherwise Lebensohl: 2NT relays to 3C, a two-level suit is to play, a
    three-level suit forces to game."""
    seq = ctx.seq
    h = ctx.h
    lb = _last_their_bid(ctx)
    if not lb:
        return uncontested(ctx)
    first = seq[0]
    if NT_2C_SYSTEMS and TRANSFER_INTERFERED and first == '1NT':
        interfered = _transfer_interfered(ctx, '1NT', '2C')
        # Opener without a fit keeps the old answers (a penalty double).
        if interfered and not (ctx.i_am_opener() and interfered[0] == 'Pass'):
            return interfered
    systems = _nt_2c_systems(ctx)
    if systems:
        return systems
    stayman_x = _stayman_x_contested(ctx)
    if stayman_x:
        return stayman_x
    if STAYMAN_CONTESTED and first in ('1NT', '2NT'):
        stayman = _stayman_contested(ctx)
        if stayman:
            return stayman
    if first != '1NT':
        if len(seq) >= 1 and ctx.calls[-1][1] != 'Pass' and h.hcp >= 8:
            for s in SUITS:
                if h.len[s] >= 5:
                    call = ctx.cheapest(s, 1)
                    if call and level_of(call) <= 3:
                        return call, natural(s)
            if ctx.ok('3NT'):
                return '3NT', TO_PLAY
        return 'Pass', "Nothing to show."
    their = strain_of(lb)
    opened = _nt_overcall_opening(ctx)
    if opened and len(seq) >= 2:
        stayman = _nt_overcall_stayman(ctx, opened, strain_of(ctx.calls[
            next(k for k, (w, c) in enumerate(ctx.calls) if w in (ctx.me, ctx.pd) and c == '1NT') + 1][1]))
        if stayman:
            return stayman
    if len(seq) == 1 and not ctx.i_am_opener():
        if lb == '2C' and ctx.calls[-1][1] == '2C' and ctx.ok('X') and \
                any(h.len[m] >= 4 for m in MAJORS) and h.hcp >= 8:
            return 'X', STAYMAN_DOUBLE
        if (not _neg_x_spot(ctx) and their in SUITS and lb != '2C' and h.len[their] >= 4
                and h.hcp >= 8 and ctx.ok('X')):
            return 'X', "Penalty: 8+ HCP."
        if _neg_x_spot(ctx) and h.hcp >= NEG_X_HCP and ctx.ok('X'):
            # 8-9 with a five-card suit bids it (Lebensohl); 10+ doubles with
            # four of either major, or with no five-card suit and no stopper
            # for 3NT, and else takes the game-forcing bids below.
            five = any(h.len[x] >= 5 for x in SUITS if x != their)
            other = 'S' if their == 'H' else 'H'
            if (not five if h.hcp < 10 else
                    h.len[other] >= 4 or h.len[their] >= 4 or not (five or h.stopper(their))):
                return 'X', f"Negative: {NEG_X_HCP}+ HCP."
        if opened and h.hcp >= 10:
            unbid = [m for m in MAJORS if m not in (opened, their)]
            for m in sorted(unbid, key=lambda m: -h.len[m]):
                texas = '4D' if m == 'H' else '4H'
                if NT_OVERCALL_TEXAS and h.len[m] >= 6 and ctx.ok(texas):
                    return texas, f"Texas: 6+ {SYM[m]}. Artificial."
            call = ctx.cheapest(opened, 2)
            if (any(h.len[m] == 4 for m in unbid) and not any(h.len[m] >= 5 for m in unbid)
                    and call and level_of(call) <= 3):
                return call, NT_OVERCALL_STAYMAN_ALERT
        if h.hcp >= 10:
            for s in sorted(SUITS, key=lambda s: h.len[s], reverse=True):
                if s != their and s != opened and h.len[s] >= 5:
                    call = ctx.cheapest(s, 3)
                    if call and level_of(call) == 3:
                        return call, f"5+ {SYM[s]}, game forcing."
            if (their not in SUITS or h.stopper(their)) and ctx.ok('3NT'):
                return '3NT', "Game values, stopper."
        for s in sorted(SUITS, key=lambda s: h.len[s], reverse=True):
            if s != their and s != opened and h.len[s] >= 5:
                call = ctx.cheapest(s, 2)
                if NT_2C_SYSTEMS and lb == '2C' and call in ('2D', '2H'):
                    call = '3' + s                   # 2♦ and 2♥ are transfers
                if call and level_of(call) == 2:
                    return call, f"5+ {SYM[s]}, to play."
                if call and level_of(call) == 3 and h.hcp <= 9 and ctx.ok('2NT'):
                    if _nt_2c_systems_on(ctx) and NT_2C_MINOR_TRANSFERS:
                        continue    # 2NT is the club transfer; 3♣ wants six ♦
                    return '2NT', "Lebensohl: relay to 3C. Artificial."
        return 'Pass', "Nothing to show."
    competed = _neg_x_competed(ctx)
    if competed:
        return competed
    if ctx.i_am_opener() and seq == ['1NT', 'X'] and ctx.calls[-1][1] == 'Pass' \
            and their in MAJORS and _neg_x_spot(ctx, doubled=True):    # not after they ran to 2NT
        return _answer_neg_x(ctx, their)
    if not ctx.i_am_opener() and len(seq) == 3 and seq[1] == 'X' \
            and _neg_x_spot(ctx, doubled=True):
        return _after_neg_x(ctx, strain_of(ctx.calls[_neg_x_index(ctx) + 1][1]), seq[2])
    if ctx.i_am_opener() and seq[-1] == '2NT' and len(seq) == 2:
        if ctx.ok('3C'):
            return '3C', f"Completing the Lebensohl relay, {SYM['C']}."
        return 'Pass', "Relay interrupted."
    if not ctx.i_am_opener() and len(seq) == 3 and seq[1] == '2NT' and seq[2] == '3C':
        for s in sorted(SUITS, key=lambda s: h.len[s], reverse=True):
            if h.len[s] >= 5 and s != opened:
                if s == 'C':
                    return 'Pass', "Clubs, to play."
                call = ctx.cheapest(s, 3)
                if call and level_of(call) == 3:
                    return call, f"5+ {SYM[s]}, to play."
        return 'Pass', "To play."
    if ctx.i_am_opener() and len(seq) >= 4 and seq[1] == '2NT' and seq[2] == '3C':
        # Lebensohl: whatever responder bids after the relay is to play. A
        # user caught opener raising 1NT-(2H)-2NT-3C-3D to 3NT.
        return 'Pass', "Partner signed off."
    if ctx.i_am_opener() and len(seq) == 2 and seq[1] == 'X' and lb == '2C':
        return _nt_opener_answer(ctx, 1, '2C', NT1[0], NT1[1])
    if len(seq) >= 2:
        p = ctx.partners()[-1] if ctx.partners() else None
        s = strain_of(p) if p else None
        if s in MAJORS and h.len[s] >= 3 and level_of(p) == 3 and ctx.ok(f"4{s}"):
            return f"4{s}", TO_PLAY
        if (p and level_of(p) == 3 and s in SUITS and ctx.ok('3NT')
                and their in SUITS and h.stopper(their)):
            return '3NT', TO_PLAY
    return 'Pass', "Nothing to add."


# ── When they opened ──────────────────────────────────────────────────────────

#: Lead-directing double (the user's call, 2026-10-28): a double of their
#: artificial suit bid -- Stayman, a transfer, the 2♣ opening, the 2♦ waiting
#: response, a splinter -- shows LEAD_DOUBLE_LEN+ cards there with
#: LEAD_DOUBLE_JUDGE+ judgement points in the suit, and asks partner to lead
#: it. Never takeout: partner passes. The opening lead follows from the
#: alert's "5+" (`ai._partner_suit_lead`).
LEAD_DOUBLE = True
LEAD_DOUBLE_LEN = 5
LEAD_DOUBLE_JUDGE = 4
LEAD_DOUBLE_ALERT = "Lead-directing: {n}+ {sym}, {j}+ judgement points there."


def _their_artificial(ctx: Ctx, at: int) -> str | None:
    """The suit of their bid `ctx.calls[at]` when it is artificial (it doesn't
    show that suit) and our side had only passed before it; else None. Their
    auction is then uncontested, so `shown_suit` reads it as it reads ours."""
    if at < 0:
        return None
    who, call = ctx.calls[at]
    s = strain_of(call)
    if who in (ctx.me, ctx.pd) or s not in SUITS:
        return None
    ours = [k for k, (w, c) in enumerate(ctx.calls[:at]) if w in (ctx.me, ctx.pd) and c != 'Pass']
    if ours and not _their_nt_overcall(ctx, ours, at):
        return None
    seq = [c for w, c in ctx.calls[:at + 1] if w not in (ctx.me, ctx.pd) and c != 'Pass']
    if LEAD_DOUBLE_MORE and _their_convention(ctx, at, seq):
        return s
    return s if shown_suit(seq, len(seq) - 1) != s else None


#: More of their artificial suit bids read as artificial (the user's call,
#: 2026-11-17, board 414: P P 1♥ P 2♣ Drury, and South's double read as
#: takeout, 13+). `shown_suit` reads these naturally because it doesn't see
#: passes or the conventions' preconditions; these are the system's own
#: artificial suit bids that a scan of 3,000 robot auctions found missed:
#: Drury and opener's 2♦ over it, new minor forcing, checkback 3♣, and the
#: short-suit game try 1♥ 2♥ 2♠.
LEAD_DOUBLE_MORE = True


def _their_convention(ctx: Ctx, at: int, seq: list[str]) -> bool:
    """Is their last call in `seq` (made at `ctx.calls[at]`) one of the
    conventions above, as the robots bid them uncontested?"""
    i = len(seq) - 1
    call = seq[i]
    first = seq[0]
    x, y = strain_of(first), (strain_of(seq[1]) if i >= 1 else None)
    if level_of(first) != 1 or x not in SUITS:
        return False
    if x in MAJORS and i in (1, 2) and seq[1] == '2C':      # Drury, and 2♦ over it
        k = next(j for j in range(at, -1, -1)
                 if ctx.calls[j][1] == '2C' and ctx.calls[j][0] not in (ctx.me, ctx.pd))
        if ctx.passed_hand(ctx.calls[k][0]):
            return i == 1 or call == '2D'
    if i == 3 and level_of(seq[1]) == 1 and y in MAJORS:
        if seq[2] == '1NT':                                  # new minor forcing
            return call == ('2D' if x == 'C' else '2C')
        if seq[2] == '2NT':                                  # checkback
            return call == '3C'
    return i == 2 and first == '1H' and seq[1:] == ['2H', '2S']   # short-suit game try


#: ...and the same once they overcall our one-level opening with 1NT and we
#: only pass after it: they play systems on (as `Ctx.nt_overcall` does for
#: us), so 1♠ (1NT) P (2♣) is Stayman, and a double of it asks for a club
#: lead; it no longer shows 18+ (the user's call, 2026-11-01: North doubled
#: 2♣ on ♠KQJ964 ♥4 ♦AK7 ♣KQT, South read 18+ and doubled 2♥ on ♥T8732,
#: -670). With no lead to ask for, opener just bids on.
THEIR_NT_OVERCALL = True


def _their_nt_overcall(ctx: Ctx, ours: list[int], at: int) -> bool:
    """Our only bid before `at`, index `ours[0]`, is a one-level opening,
    their 1NT came straight over it, and we have only passed since."""
    if not THEIR_NT_OVERCALL or len(ours) != 1 or not ctx.we_opened:
        return False
    k = ours[0]
    opening = ctx.calls[k][1]
    return (level_of(opening) == 1 and strain_of(opening) in SUITS and k + 1 < at
            and ctx.calls[k + 1][1] == '1NT')


#: Their lead-directing double of our artificial bid takes no room, so we
#: bid on as if they had passed (the user's call, 2026-11-17). Without it,
#: 1♥ P 1♠ P 1NT P 2♣(new minor forcing) X was passed out in 2♣ doubled,
#: and 1♥ P 2♣(Drury) X had opener bidding 2♠ as a natural new suit.
LEAD_DOUBLE_SYSTEMS_ON = True


def _only_lead_doubles(ctx: Ctx) -> bool:
    """Is every call of theirs other than a pass a lead-directing double of
    our artificial bid just before it?"""
    theirs = [k for k, (w, c) in enumerate(ctx.calls) if w not in (ctx.me, ctx.pd) and c != 'Pass']
    if not theirs:
        return False
    for k in theirs:
        who, call = ctx.calls[k]
        if call != 'X' or _their_artificial(Ctx(who, [], ctx.auction), k - 1) is None:
            return False
    return True


def _lead_double(ctx: Ctx) -> tuple | None:
    """Double their artificial bid, just made, for the lead."""
    s = _their_artificial(ctx, len(ctx.calls) - 1)
    if (s and ctx.ok('X') and ctx.h.len[s] >= LEAD_DOUBLE_LEN
            and ctx.h.suit_judge(s) >= LEAD_DOUBLE_JUDGE):
        return 'X', LEAD_DOUBLE_ALERT.format(n=LEAD_DOUBLE_LEN, sym=SYM[s], j=LEAD_DOUBLE_JUDGE)
    return None


def _was_lead_double(ctx: Ctx, seat: str) -> bool:
    """Was `seat`'s first call other than a pass a lead-directing double?"""
    at = next((i for i, (w, c) in enumerate(ctx.calls) if w == seat and c != 'Pass'), None)
    return (LEAD_DOUBLE and at is not None and ctx.calls[at][1] == 'X'
            and _their_artificial(ctx, at - 1) is not None)


def lead_doubler(player: str, auction: AuctionState) -> bool:
    """Did `player` make a lead-directing double? It then never bids again
    (the user's rule, 2026-10-28: the double is made because bidding is too
    dangerous); `ai._lead_doubler_passes` applies it."""
    return _was_lead_double(Ctx(player, [], auction), player)

#: Lessons from championship auctions (2026-10-29, ContractBridge/pbn-files):
#: in the pass-out seat after 1x P P, experts act far more often than the
#: robots did, playing partner for the missing values ("borrow a king").
#: BALANCE lowers every overcall and takeout floor there by BALANCE_DISCOUNT
#: HCP, and makes no weak jump. Balancing over their raise (1x P 2x P P) was
#: measured too and lost: a light balance there gets doubled.
BALANCE = True
BALANCE_DISCOUNT = 4


#: In the pass-out seat after their weak two, 2x P P, the two-level overcall
#: floor drops BALANCE_WEAK_TWO HCP for a six-card suit: East's QJT742 AT 92
#: T75 passed 2♦ P P, where 2♠ led to a making 4♠ (the user's deal,
#: 2026-11-03; experts acted on 7 of 13 such hands with 7-10 HCP, never on
#: 6 or fewer). A three-level balance there needs six cards: South's 3♣ on
#: AKQJ K4 42 96432 went -300 doubled, and a poor five-card suit plays badly
#: in Second Highest. Measured together +0.04/+0.08/+0.07 a board.
BALANCE_WEAK_TWO = 3
BALANCE_WEAK_TWO_LEN = 6

#: The balancing takeout double over their weak two, 2x P P X, on shape:
#: at most BALANCE_WEAK_TWO_X_SHORT cards in their suit, three or more in
#: each other suit, and BALANCE_WEAK_TWO_X HCP or more (one fewer with a
#: void). None: the plain two-level takeout floor (13 HCP) applies. West's
#: A976 - Q9842 QJ87 passed 2♥ P P with partner's KJ632 behind the hearts
#: (the user's deal, 2026-11-21, 2♥ made, -150). Measured with the penalty
#: pass below, 6 x 6,000 fresh deals: -0.05/+0.13/+0.07/+0.13/+0.14/+0.16 a
#: board (+0.10 mean); a doubleton allowed (SHORT 2) the same mean on 2.5x
#: as many auctions, 10 HCP +0.06, the double without the pass flat. Makes
#: the robots bid more; the user adopted it as a test of their idea.
BALANCE_WEAK_TWO_X: int | None = 8
BALANCE_WEAK_TWO_X_SHORT = 1
#: ... and partner, who passed their weak two directly, leaves the double in
#: for penalty with WEAK_TWO_X_PENALTY or more of their suit and two of its
#: top five honours (the trap pass the double was made for). Four trumps
#: measured -0.19/-0.09/+0.04: 2M doubled making costs 560-670.
WEAK_TWO_X_PENALTY: int | None = 5


def _pass_out_over(ctx: Ctx) -> str | None:
    """Their opening, a suit bid at the one or two level, when I am in the
    pass-out seat after it (1x P P or 2x P P); else None."""
    if len(ctx.calls) < 3 or any(c != 'Pass' for _, c in ctx.calls[-2:]):
        return None
    bids = [(w, c) for w, c in ctx.calls if c != 'Pass']
    if (len(bids) != 1 or bids[0][0] in (ctx.me, ctx.pd)
            or level_of(bids[0][1]) > 2 or strain_of(bids[0][1]) not in SUITS):
        return None
    return bids[0][1]


def _balancing(ctx: Ctx) -> int:
    """The HCP discount in the pass-out seat after 1x P P."""
    opening = _pass_out_over(ctx)
    return BALANCE_DISCOUNT if BALANCE and opening and level_of(opening) == 1 else 0


def _weak_two_balance(ctx: Ctx) -> bool:
    """Am I in the pass-out seat after their weak two, 2x P P?"""
    opening = _pass_out_over(ctx)
    return BALANCE_WEAK_TWO > 0 and opening is not None and level_of(opening) == 2 \
        and opening != '2C'


#: Systems on over our penalty double of their 1NT opening (the user's
#: call, 2026-11-04): 1NT P P X P with ♠AT6543 ♥72 ♦J9 ♣Q54 passed, and
#: transferring to spades would have found the better fit. While they bid
#: nothing more, the doubler's partner answers as over a 1NT opening, but
#: pulls the double only with a transfer (Jacoby or Texas) to a 5+ major;
#: every other hand leaves it in.
NT_X_SYSTEMS = True
#: Measured with fix and interference rules on, 60,000 fresh boards: 0.00 a
#: board (pulling only with 7- HCP 0.00, only with a six-card major -0.03).
#: Kept as the user's system.
#: Once partner has bid again after doubling their 1NT, their bid is not
#: the double: I answer it (ai.py does), no longer "Penalty double: passing"
#: (the same deal: 1NT P P X P P 2♣ 2♥ P, and West passed 2♥ with ♥72).
NT_X_ADVANCE_FIX = True


#: Stayman over our penalty double of their 1NT (the user, 2026-11-21:
#: "that's what a user would expect ... probably just garbage Stayman").
#: Whoever bids 2♣, the doubler answers it as Stayman. 'all': the doubler's partner also bids
#: 2♣ Stayman whenever it would over a 1NT opening (invitational or better,
#: never weak), and the doubler answers it as over 1NT. 'weak': garbage
#: Stayman instead: 7 or fewer HCP with 4+ in both majors; over 2♦ it bids
#: 2♥, pass or correct. None: only transfers pull the double (Nov 4).
#: Measured 2026-11-21, 60,000 fresh boards: 'all' -0.003 a board (2
#: auctions changed, both worse), 'weak' -0.03 (17: 5 better, 12 worse).
#: The user chose 'weak', cost and all: good hands still pass the double.
NT_X_STAYMAN: str | None = 'weak'
NT_X_STAYMAN_HCP = 7


def _penalty_x_of_1nt(ctx: Ctx) -> bool:
    """Their only bid is a 1NT opening and our first call doubled it."""
    return (not ctx.we_opened and bool(ctx.seq) and ctx.seq[0] == 'X'
            and [c for _, c in ctx.theirs] == ['1NT'])


#: They bid again after our transfer: the doubler doubles a notrump bid
#: (we hold the balance), else completes the transfer with 3+ cards up to
#: the three level; the transfer bidder without game values has said all.
NT_X_INTERFERED = True
NT_X_TRANSFERS = {'2D': 'H', '2H': 'S', '4D': 'H', '4H': 'S'}
#: ...and when they double the transfer and partner passes it (fewer than
#: three), the transfer bidder bids the suit himself, as over 1NT P 2♥ (X).
#: All of this holds for the transfers over their 2♣ of our 1NT too (the
#: review of PR #65, 2026-11-05: 1NT (2♣) 2♥ (X) P (P) P played 2♥ doubled
#: on ♥93; opener passed with three spades, reading 2♥ as natural).
TRANSFER_INTERFERED = True


#: ...and over our own 1NT overcall of their one-level opening.
NT_OVERCALL_INTERFERED = True


def _transfer_interfered(ctx: Ctx, lead: str, their_first: str) -> tuple | None:
    """Our first call was `lead` over their `their_first`, partner then made a
    systems-on transfer, and they have called over it."""
    seq, us = ctx.seq, (ctx.me, ctx.pd)
    if (len(seq) < 2 or seq[0] != lead or seq[1] not in NT_X_TRANSFERS
            or not ctx.theirs or ctx.theirs[0][1] != their_first):
        return None
    at = [k for k, (w, c) in enumerate(ctx.calls) if w in us and c != 'Pass'][1]
    if (ctx.calls[at][0] == ctx.opener
            or [c for w, c in ctx.calls[:at] if w not in us and c != 'Pass'] != [their_first]):
        return None
    later = [c for w, c in ctx.calls[at + 1:] if w not in us and c != 'Pass']
    if not later:
        return None
    s = NT_X_TRANSFERS[seq[1]]
    last = ctx.calls[-1]
    if ctx.me == ctx.opener and len(seq) == 2:
        if last[1] != 'Pass' and strain_of(last[1]) == 'NT' and ctx.ok('X'):
            return 'X', "Penalty."
        call = ctx.cheapest(s, 2)
        if ctx.h.len[s] >= 3 and call and level_of(call) <= 3:
            return call, f"Completing the transfer to {SYM[s]}."
        return 'Pass', "Nothing to add."
    if ctx.me != ctx.opener:
        hb = ctx.auction.highest_bid
        if (TRANSFER_INTERFERED and len(seq) == 2 and hb and hb[2] == ctx.me
                and f"{hb[0]}{hb[1]}" == seq[1]):
            call = ctx.cheapest(s, 2)
            if call and ctx.ok(call):
                return call, f"5+ {SYM[s]}, to play."
        if ctx.h.judge + NT1[0] < GAME_MAJOR:
            return 'Pass', "Weak: transfer to play."
    return None


def _nt_x_interfered(ctx: Ctx) -> tuple | None:
    if not NT_X_INTERFERED or ctx.we_opened:
        return None
    return _transfer_interfered(ctx, 'X', '1NT')


def _nt_x_systems(ctx: Ctx) -> tuple | None:
    if not NT_X_SYSTEMS:
        return None
    if not _penalty_x_of_1nt(ctx):
        return _nt_x_interfered(ctx)
    as_opened = copy.copy(ctx)
    as_opened.seq = ['1NT'] + ctx.seq[1:]
    if len(ctx.seq) == 1:
        if ctx.me == ctx.opener:
            return None
        decision = _nt_response(as_opened, 1, *NT1)
        if decision[0] in NT_X_TRANSFERS:
            return decision
        if NT_X_STAYMAN == 'all' and decision[0] == '2C':
            return decision
        if (NT_X_STAYMAN == 'weak' and ctx.h.hcp <= NT_X_STAYMAN_HCP
                and all(ctx.h.len[m] >= 4 for m in MAJORS) and ctx.ok('2C')):
            return '2C', f"Stayman: weak, 4+ {SYM['H']} and 4+ {SYM['S']}. Artificial."
        return 'Pass', "Penalty double: passing."
    if NT_X_STAYMAN == 'weak' and ctx.seq[1] == '2C':
        garbage = _nt_x_garbage(ctx)
        if garbage:
            return garbage
    return notrump(as_opened, 0)


def _nt_x_garbage(ctx: Ctx) -> tuple | None:
    """1NT (P P) X P 2♣ on a weak hand with both majors: the doubler's
    partner places the contract, and the doubler picks a major."""
    seq, h = ctx.seq, ctx.h
    if len(seq) == 3 and h.hcp <= NT_X_STAYMAN_HCP:
        if seq[2] == '2D' and ctx.ok('2H'):
            return '2H', f"Weak, 4+ {SYM['H']} and 4+ {SYM['S']}: pass or correct."
        return 'Pass', "Weak: to play."
    if len(seq) == 4 and seq[2] == '2D' and seq[3] == '2H':
        if h.len['S'] > h.len['H'] and ctx.ok('2S'):
            return '2S', f"Longer {SYM['S']}."
        return 'Pass', "Partner placed the contract."
    if len(seq) == 5 and seq[2] == '2D' and seq[3] == '2H':
        return 'Pass', "Partner placed the contract."
    return None


#: Our 1NT overcall of a one-level opening, then they bid a suit straight
#: over it, (1x) 1NT (2y) ?: we play it as over our 1NT opening (the user's
#: call, 2026-12-08, REQUIREMENTS B2): Lebensohl's 2NT relay, a two-level suit to
#: play, a three-level suit game forcing, the negative and penalty doubles,
#: and the later rounds, all `_nt_interference`'s. 3x2,000 fresh deals:
#: +0.02/+0.11/+0.14 a board (37 auctions changed, 22 better, 8 worse).
#: False: GIB's catch-all passes ("No game.").
NT_OVERCALL_LEBENSOHL = True


def _nt_overcall_lebensohl(ctx: Ctx) -> tuple | None:
    first = next((c for _, c in ctx.calls if c != 'Pass'), '')
    if level_of(first) != 1 or first == '1NT':
        return None
    i = next(k for k, (w, c) in enumerate(ctx.calls) if w in (ctx.me, ctx.pd) and c == '1NT')
    if i + 1 >= len(ctx.calls):
        return None
    nxt = ctx.calls[i + 1][1]
    if not parse_bid(nxt) or strain_of(nxt) not in SUITS:
        return None
    return _nt_interference(ctx)


def they_opened(ctx: Ctx) -> tuple | None:
    seq = ctx.seq
    if not seq:
        return _defend(ctx)
    systems = _nt_x_systems(ctx)
    if systems:
        return systems
    if NT_OVERCALL_INTERFERED and not ctx.nt_overcall:
        # Our 1NT overcall, partner's transfer, then they doubled it: the
        # systems-on rule above is off, so both partners fell to the general
        # rules and passed the doubled transfer out (five of 3,000 fresh deals).
        first = next((c for _, c in ctx.calls if c != 'Pass'), '')
        if seq[0] == '1NT' and level_of(first) == 1 and first != '1NT':
            interfered = _transfer_interfered(ctx, '1NT', first)
            if interfered:
                return interfered
    if NT_OVERCALL_LEBENSOHL and not ctx.nt_overcall and seq[0] == '1NT':
        leb = _nt_overcall_lebensohl(ctx)
        if leb:
            return leb
    mine = ctx.mine()
    partners = ctx.partners()
    if _was_lead_double(ctx, ctx.me) and not partners:
        return 'Pass', "My double showed my suit, for the lead."
    if _was_lead_double(ctx, ctx.pd) and not mine:
        return 'Pass', "Partner's double asks for a lead."
    responsive = _answer_responsive(ctx) or _responsive_game(ctx)
    if responsive:
        return responsive
    if DOUBLE_THEN_SUIT:
        s = _doubler_suit(ctx, ctx.pd)
        if s and len(partners) == 2 and ctx.ours[-1][0] == ctx.pd:
            return _raise_doubler_suit(ctx, s)
        if _takeout_doubler(ctx, ctx.me) and mine == ['X']:
            decision = _doubler_new_suit(ctx)
            if decision:
                return decision
    if TAKEOUT_1NT_ADVANCE:
        nt = _after_takeout_1nt(ctx)
        if nt:
            return nt
    if TAKEOUT_NT_ADVANCE:
        nt = _after_takeout_nt(ctx)
        if nt:
            return nt
    minor = _answer_minor_ask(ctx)
    if minor:
        return minor
    relay = _answer_relay(ctx)
    if relay:
        return relay
    cue = _answer_cuebid(ctx)
    if cue:
        return cue
    if partners and not mine:
        return _advance(ctx)
    if mine and not partners and _defend_was_weak(ctx, mine[0]):
        return 'Pass', "Already described: weak."
    return _cuebid_raise_reply(ctx)


#: (1NT) 2♥/2♠ (P) 2NT asks for the overcaller's minor (`_advance`'s
#: alert says so), but no branch answered it: `continuation` read 2NT as
#: natural and passed, so P P 1NT 2♥ P 2NT went two down in 2NT with
#: 9 clubs (the user's deal, 2026-11-03). The overcaller now bids the minor.
MINOR_ASK_ANSWER = True
#: ...and over their double of the 2♥/2♠ too.
MINOR_ASK_OVER_X = True


#: Only when they have bid nothing but the 1NT: answering everywhere
#: measured -0.15/-0.05/-0.13 a board (t -2.3/-1.4/-3.0), as after a
#: transfer, Stayman or their double they hold the cards and 3♣/3♦ went
#: for 800+. Even so it costs -0.02/-0.01/-0.05 (seeds 7M/8M/9M, 10,000
#: deals): undoubled 2NT loses less. Kept by the user's choice, so the call
#: means what its alert says (2026-11-03).


def _answer_minor_ask(ctx: Ctx) -> tuple | None:
    """Our 2♥/2♠ over their 1NT showed the major and a 4+ minor, and
    partner's 2NT asked which: bid it, at the three level."""
    if not MINOR_ASK_ANSWER or ctx.mine() not in (['2H'], ['2S']) \
            or ctx.partners() != ['2NT'] or ctx.ours[-1][0] != ctx.pd:
        return None
    theirs = [c for _, c in ctx.theirs if c != 'Pass']
    k = ctx.calls.index((ctx.me, ctx.mine()[0]))
    doubled = MINOR_ASK_OVER_X and theirs == ['1NT', 'X'] and ctx.calls[k + 1][1] == 'X'
    if theirs != ['1NT'] and not doubled:
        return None
    h = ctx.h
    m = 'C' if h.len['C'] >= h.len['D'] else 'D'
    call = ctx.cheapest(m, 3)
    if call and level_of(call) == 3:
        return call, f"4+ {SYM[m]}, answering 2NT."
    return 'Pass', "No room."


#: (1NT) 2♣ (P) 2♦ (P): partner's 2♦ is a relay, pass or correct, and no
#: branch answered it. `continuation` read the relay as forcing and bid the
#: longest suit at its cheapest level, so a diamond one-suiter went past
#: 2♦ to 3♦ (board 79: ♠84 ♥2 ♦AKQT98 ♣QJT2, the user's deal, 2026-11-07).
#: The overcaller now passes with diamonds and names any other suit.
RELAY_ANSWER = True


def _answer_relay(ctx: Ctx) -> tuple | None:
    """Our 2♣ over their 1NT showed one long suit and partner's 2♦ relay
    asked which: pass with diamonds, else bid the suit. Only while they have
    bid nothing but the 1NT."""
    if not RELAY_ANSWER or ctx.mine() != ['2C'] or ctx.partners() != ['2D'] \
            or ctx.ours[-1][0] != ctx.pd:
        return None
    if [c for _, c in ctx.theirs if c != 'Pass'] != ['1NT'] or ctx.current() != '2D':
        return None
    s = ctx.h.longest()
    if s == 'D':
        return 'Pass', f"Long {SYM['D']}, to play."
    return ctx.cheapest(s, 2), f"The long suit, {SYM[s]}."


#: (1x) X (2x) X (P): partner's responsive double (`_advance`) shows the
#: two unbid suits, and no branch answered it: the fallback read it as
#: penalty and passed (the gap analysis, 2026-11-04). The doubler now bids
#: the better of the two at its cheapest level, and never passes it.
RESPONSIVE_ANSWER = True


def _partner_responsive(ctx: Ctx) -> bool:
    """My takeout double, their new bid, partner's double of it, and only
    passes since: partner's responsive double, which I must answer."""
    if not RESPONSIVE_ANSWER or ctx.mine() != ['X'] or ctx.partners() != ['X'] \
            or not _takeout_doubler(ctx, ctx.me):
        return False
    at = max(i for i, (w, c) in enumerate(ctx.calls) if w == ctx.pd)
    before = ctx.calls[at - 1] if at else None
    opening = next((c for _, c in ctx.calls if c != 'Pass'), None)
    return bool(before and before[0] not in (ctx.me, ctx.pd) and parse_bid(before[1])
                and before[1] != opening and all(c == 'Pass' for _, c in ctx.calls[at + 1:]))


def _answer_responsive(ctx: Ctx) -> tuple | None:
    if not _partner_responsive(ctx):
        return None
    theirs = _their_suits(ctx)
    unbid = [s for s in SUITS if s not in theirs][-2:]
    if len(unbid) < 2:
        return None
    s = max(unbid, key=lambda s: (ctx.h.len[s], SUITS.index(s)))
    call = ctx.cheapest(s, 1)
    if not call or level_of(call) > 4:
        return None
    return call, f"Answering the responsive double, {SYM[s]}."


#: My responsive double, partner's answer in a major I hold four of: game
#: with RESPONSIVE_GAME_HCP+ (None: off), whether they compete or not. The
#: responsive double shows 8+ HCP, so partner's minimum answer can't bid it.
RESPONSIVE_GAME_HCP: int | None = 11


def _responsive_game(ctx: Ctx) -> tuple | None:
    if RESPONSIVE_GAME_HCP is None or ctx.mine() != ['X'] or len(ctx.partners()) != 2 \
            or ctx.partners()[0] != 'X' or not _takeout_doubler(ctx, ctx.pd):
        return None
    mine = max(i for i, (w, c) in enumerate(ctx.calls) if w == ctx.me)
    answer = max(i for i, (w, c) in enumerate(ctx.calls) if w == ctx.pd)
    if answer < mine:
        return None
    # Responsive only: my double came straight over their new suit bid. Not a
    # penalty double of 1NT (1D X 1NT X P 2H: partner ran, weak), nor a late
    # double after passing.
    at = next(i for i, (w, c) in enumerate(ctx.calls) if w == ctx.me and c == 'X')
    before = ctx.calls[at - 1] if at else None
    opening = next((c for _, c in ctx.calls if c != 'Pass'), None)
    if (not before or before[0] == ctx.pd or not parse_bid(before[1])
            or strain_of(before[1]) not in SUITS or before[1] == opening):
        return None
    s = strain_of(ctx.calls[answer][1])
    # A major they bid is partner's cuebid (1H X 2H X P 3H), not a suit to play.
    if (s not in MAJORS or s in _their_suits(ctx) or ctx.h.len[s] < 4
            or ctx.h.hcp < RESPONSIVE_GAME_HCP):
        return None
    game = f"4{s}"
    if not ctx.ok(game):
        return None
    return game, f"4+ {SYM[s]}, {RESPONSIVE_GAME_HCP}+ HCP. Game after the responsive double."


def _takeout_doubler(ctx: Ctx, seat: str) -> bool:
    """Was `seat`'s first call a takeout double: they opened, its partner had
    not bid, and the double was of a suit bid through 4♥ (not a lead-directing
    double of an artificial bid)?"""
    if ctx.we_opened or _was_lead_double(ctx, seat):
        return False
    for i, (w, c) in enumerate(ctx.calls):
        if w == PARTNERS[seat] and c != 'Pass':
            return False
        if w == seat and c != 'Pass':
            if c != 'X':
                return False
            bid = next(b for _, b in reversed(ctx.calls[:i]) if parse_bid(b))
            return strain_of(bid) in SUITS and rank_of(bid) <= rank_of('4H')
    return False


def _new_suit_at(ctx: Ctx, i: int) -> str | None:
    """The strain of the suit bid at call i, when no one has named it before."""
    s = strain_of(ctx.calls[i][1])
    if s not in SUITS or any(strain_of(c) == s for _, c in ctx.calls[:i]):
        return None
    return s


def _doubler_suit(ctx: Ctx, seat: str) -> str | None:
    """The new suit `seat` bid as its next call after a takeout double."""
    if not _takeout_doubler(ctx, seat):
        return None
    bids = [i for i, (w, c) in enumerate(ctx.calls) if w == seat and c != 'Pass']
    if len(bids) < 2:
        return None
    if DOUBLER_SUIT_NOT_ANSWER and any(w == PARTNERS[seat] and c == 'X'
                                       for w, c in ctx.calls[bids[0]:bids[1]]):
        # Partner's responsive double asked for this suit: it is an answer
        # at any strength, not the 18+ double-then-suit.
        return None
    return _new_suit_at(ctx, bids[1])


def _doubler_len(call: str) -> int:
    """The length the doubler's new suit shows at this call's level."""
    return DOUBLER_SUIT_LEN3 if DOUBLER_SUIT_LEN3 and level_of(call) >= 3 else 5


def _doubler_alert(call: str) -> str:
    s = strain_of(call)
    return (f"{_doubler_len(call)}+ {SYM[s]}, {DOUBLER_SUIT_HCP}+ HCP. "
            "Doubled first: too strong to overcall.")


def _doubler_new_suit(ctx: Ctx) -> tuple | None:
    """My takeout double, then my own suit: DOUBLER_SUIT_HCP+ and five cards.
    With four of partner's suit, the raise branches answer instead."""
    h = ctx.h
    if h.hcp < DOUBLER_SUIT_HCP:
        return None
    named = {strain_of(c) for _, c in ctx.calls}
    p_suits = {strain_of(c) for c in ctx.partners()} & set(SUITS)
    if any(h.len[s] >= 4 for s in p_suits):
        return None
    own = [s for s in SUITS if s not in named and h.len[s] >= 5]
    if not own:
        return None
    s = max(own, key=lambda s: (h.len[s], SUITS.index(s)))
    call = ctx.cheapest(s, 1)
    if call and level_of(call) <= DOUBLER_SUIT_LEVEL:
        return call, _doubler_alert(call)
    if (call and DOUBLER_SUIT_LEN3 and level_of(call) == 3
            and h.len[s] >= DOUBLER_SUIT_LEN3):
        return call, _doubler_alert(call)
    return None


def _raise_doubler_suit(ctx: Ctx, s: str) -> tuple | None:
    """Partner doubled, then bid a new suit: 18+ HCP, 5+ cards. Raise it on
    three, to game when DOUBLER_SUIT_JUDGE and my judgement points reach it.
    Without support the general branches answer."""
    h = ctx.h
    if h.len[s] < 3:
        return None
    game = f"{4 if s in MAJORS else 5}{s}"
    if h.judge + DOUBLER_SUIT_JUDGE >= (GAME_MAJOR if s in MAJORS else GAME) and ctx.ok(game):
        return game, f"3+ {SYM[s]}, game values. To play."
    if h.hcp >= DOUBLER_RAISE_HCP:
        call = ctx.cheapest(s, 1)
        if call and call != game and level_of(call) <= 4:
            return call, _raise_alert(s, f"3+ {SYM[s]}, {DOUBLER_RAISE_HCP}+ HCP.")
    return 'Pass', "Not enough to raise."


def _partner_cuebid(ctx: Ctx) -> bool:
    """Is our side's last call partner's bid of a suit they bid?"""
    if not ctx.ours or ctx.ours[-1][0] != ctx.pd:
        return False
    return strain_of(ctx.ours[-1][1]) in _their_suits(ctx)


#: Partner cuebid their suit over my takeout double (1♥ X P 2♥): forcing,
#: so I never pass it (the user's call, 2026-10-29: a 19 HCP doubler passed
#: and left us in their suit). An unbid four-card major first, then notrump
#: with their suit stopped (3NT with CUE_ANSWER_3NT+), else an unbid minor.
#: Each call has one branch, so its alert depends only on the call.
CUE_ANSWER = True
CUE_ANSWER_3NT = 15


def _answer_cuebid(ctx: Ctx) -> tuple | None:
    if (not CUE_ANSWER or ctx.mine() != ['X'] or not _takeout_doubler(ctx, ctx.me)
            or not _partner_cuebid(ctx) or len(ctx.partners()) != 1
            or ctx.calls[-1][1] != 'Pass'):
        return None
    h = ctx.h
    named = {strain_of(c) for _, c in ctx.calls}
    their = strain_of(ctx.ours[-1][1])
    pick = lambda xs: max(xs, key=lambda x: (h.len[x], SUITS.index(x)))
    majors = [x for x in ('H', 'S') if x not in named and h.len[x] >= 4]
    if majors:
        s = pick(majors)
        call = ctx.cheapest(s, 1)
        if call:
            return call, f"4+ {SYM[s]}. Answering the cuebid."
    if h.stopper(their):
        if h.hcp >= CUE_ANSWER_3NT and ctx.ok('3NT'):
            return '3NT', f"{SYM[their]} stopper, {CUE_ANSWER_3NT}+ HCP. Answering the cuebid."
        if ctx.ok('2NT'):
            return '2NT', f"{SYM[their]} stopper. Answering the cuebid."
    own = [x for x in ('C', 'D') if x not in named]
    if not own:
        return None
    s = pick(own)
    call = ctx.cheapest(s, 1)
    return (call, "No 4-card major or stopper. Answering the cuebid.") if call else None


def doubler_guard(player: str, cards: list[Card], auction: AuctionState,
                  decision: tuple) -> tuple:
    """A takeout doubler's new suit always reads the 18+ alert, and a hand
    without 18+ and five cards passes instead, whichever branch chose it --
    unless partner's last call cuebid their suit: that forces an answer, and
    the answer is the doubler's best suit at any strength."""
    if not DOUBLE_THEN_SUIT:
        return decision
    ctx = Ctx(player, cards, auction)
    s = strain_of(decision[0])
    if (s not in SUITS or ctx.mine() != ['X'] or not _takeout_doubler(ctx, player)
            or any(strain_of(c) == s for _, c in ctx.calls)
            or _partner_cuebid(ctx) or _partner_responsive(ctx)
            or (_lebensohl_weak_two(ctx) or ('',))[0] == decision[0]):   # its own meanings
        return decision
    if ctx.h.hcp >= DOUBLER_SUIT_HCP and ctx.h.len[s] >= _doubler_len(decision[0]):
        return decision[0], _doubler_alert(decision[0])
    return 'Pass', "Doubled: a new suit would show 18+."


#: The takeout doubler raising partner's advance, (1x) X (P) 1y (P) 2y: the
#: fallback's responder code read the advance as an opening and raised on
#: three trumps and 6+ points, alerting a responder's "Limited." raise (the
#: user's training deal 136, 2026-11-21: a passed hand's balancing double,
#: 9 HCP, raised 1S to 2S). The double already promised the support; a raise
#: shows extras: ADVANCE_RAISE_LEN+ trumps and ADVANCE_RAISE_HCP+ HCP, or three
#: with ADVANCE_RAISE_3_HCP+. Else the doubler passes. None: off.
ADVANCE_RAISE_HCP: int | None = 16
ADVANCE_RAISE_LEN = 4
ADVANCE_RAISE_3_HCP = 19


def _advance_raise_alert(call: str) -> str:
    s = strain_of(call)
    return f"3+ {SYM[s]} support, {ADVANCE_RAISE_HCP}+ HCP. Extras after the double."


def advance_raise_guard(player: str, cards: list[Card], auction: AuctionState,
                        decision: tuple) -> tuple:
    """A takeout doubler's raise of partner's advance shows extras, whichever
    branch chose it, and its alert says so; a hand without them passes."""
    if ADVANCE_RAISE_HCP is None:
        return decision
    ctx = Ctx(player, cards, auction)
    s = strain_of(decision[0])
    partners = ctx.partners()
    if (s not in SUITS or ctx.mine() != ['X'] or not _takeout_doubler(ctx, player)
            or len(partners) != 1 or strain_of(partners[0]) in _their_suits(ctx)):
        return decision
    if s in _their_suits(ctx) and s != strain_of(partners[0]):
        # Their suit after partner's advance is the doubler's cuebid, not a
        # suit: the fallback alerted it as a free bid, "5+ ♣, 8+ points".
        if ctx.h.hcp >= DOUBLER_SUIT_HCP:
            return decision[0], f"Cuebid: {DOUBLER_SUIT_HCP}+ HCP, a strong hand."
        return 'Pass', "Doubled: a cuebid would show 18+."
    if strain_of(partners[0]) != s or s in _their_suits(ctx):
        return decision
    # In competition (a redouble, or they bid after the double) the raise is a
    # competitive one and stays: restricting it there measured -0.09 a board.
    at = next(i for i, (w, c) in enumerate(ctx.calls) if w == player and c == 'X')
    if any(w not in (player, ctx.pd) and c != 'Pass' for w, c in ctx.calls[at + 1:]):
        if decision[1].endswith('points. Limited.'):
            return decision[0], decision[1].replace('Limited.', 'Competing after the double.')
        return decision
    h = ctx.h
    if ((h.len[s] >= ADVANCE_RAISE_LEN and h.hcp >= ADVANCE_RAISE_HCP)
            or (h.len[s] >= 3 and h.hcp >= ADVANCE_RAISE_3_HCP)):
        return decision[0], _advance_raise_alert(decision[0])
    return 'Pass', "Minimum double: no raise of the advance."


def _defend_was_weak(ctx: Ctx, call: str) -> bool:
    """Was my first call a weak jump overcall? It has said everything."""
    first_their = next((c for w, c in ctx.calls if c != 'Pass'), None)
    if not first_their or strain_of(call) not in SUITS:
        return False
    s = strain_of(call)
    for lvl in range(1, 8):
        if rank_of(f"{lvl}{s}") > rank_of(first_their):
            return level_of(call) > lvl
    return False


def _opening_bid_only(ctx: Ctx) -> str | None:
    bids = [(w, c) for w, c in ctx.calls if c != 'Pass']
    if len(bids) != 1:
        return None
    return bids[0][1]


#: Our first call over their one-level suit opening with an eight-card major
#: and 9-15 HCP: game in it at once (the user's call, 2026-11-03: West's
#: ♠AKJ86542 ♥4 ♦K95 ♣6 overcalled 1♠ over 1♣ and bid 2♠, 3♠, 4♠ in turn).
#: Experts with eight of a major and 9-13 HCP bid game directly 82% of the
#: time (n=59, 1996-2002 championships); weaker hands mostly pre-empt at three.
BLAST_GAME = True
BLAST_LEN = 8
BLAST_HCP = (9, 15)


def _blast_game(ctx: Ctx, opening: str | None, their: str) -> tuple | None:
    h = ctx.h
    if (not BLAST_GAME or not opening or level_of(opening) != 1 or their not in SUITS
            or not BLAST_HCP[0] <= h.hcp <= BLAST_HCP[1]):
        return None
    for m in ('S', 'H'):
        if m != their and h.len[m] >= BLAST_LEN and ctx.ok(f"4{m}"):
            return f"4{m}", f"{BLAST_LEN}+ {SYM[m]}, {BLAST_HCP[0]}-{BLAST_HCP[1]} HCP. To play."
    return None


#: Fourth seat over (1x) P (1NT) P? -- they bid a suit and a 1NT response, partner
#: passed. `_defend` read the 1NT as their strain and always passed, so
#: ♠T ♥AKJ83 ♦A6 ♣A8654 passed 1♠-1NT (the user's challenge deal 206,
#: 2026-11-10). Experts (championship archive) act there on 10 of 11 hands with
#: five of the other major, a five-card minor and 12+ HCP, mostly a natural 2♥;
#: with one five-card suit and 12-15 HCP they act about half the time.
#: Experts double for takeout too (51 of 1,293 times over 1♠-1NT), and almost
#: never use 2NT or the cuebid (1 and 3 times).
#: None keeps the pass; 'overcall' bids a natural 5+ suit at the two level;
#: 'x' adds a takeout double.
OVER_NT_RESPONSE: str | None = 'x'
OVER_NT_RESPONSE_HCP = (12, 17)
OVER_NT_RESPONSE_LEN = 5
#: The takeout double: short in their suit with three of every other suit
#: (both majors over a minor), or this many HCP whatever the shape.
OVER_NT_RESPONSE_X = (12, 18)


def _over_nt_response(ctx: Ctx) -> tuple | None:
    if not OVER_NT_RESPONSE:
        return None
    seq = [c for _, c in ctx.theirs]
    if (len(seq) != 2 or seq[1] != '1NT' or level_of(seq[0]) != 1
            or strain_of(seq[0]) not in SUITS or ctx.seq
            or any(c != 'Pass' for w, c in ctx.calls if w == ctx.pd)):
        return None
    h = ctx.h
    lo, hi = OVER_NT_RESPONSE_HCP
    their = strain_of(seq[0])
    own = [s for s in SUITS if s != their and h.len[s] >= OVER_NT_RESPONSE_LEN]
    if own and lo <= h.hcp <= hi:
        s = max(own, key=lambda s: (h.len[s], SUITS.index(s)))
        call = f"2{s}"
        if ctx.ok(call):
            return call, f"{OVER_NT_RESPONSE_LEN}+ {SYM[s]}, {lo}-{hi} HCP. Overcall."
    if OVER_NT_RESPONSE == 'x' and ctx.ok('X'):
        xlo, strong = OVER_NT_RESPONSE_X
        shape = h.len[their] <= 2 and all(h.len[s] >= 3 for s in SUITS if s != their)
        if their in MINORS and h.len['H'] >= 4 and h.len['S'] >= 4 and h.len[their] <= 3:
            shape = True
        if (shape and h.hcp >= xlo) or h.hcp >= strong:
            return 'X', f"Takeout: {xlo}+ HCP."
    return None


#: After their 1NT opening, a simple overcall at the three level needs six
#: cards; a five-card hand passes (it does not double instead). South's ♠AK
#: ♥Q64 ♦K9842 ♣965 bid 3♦ over 1NT P 2NT P 3♣ P P and went -500 doubled
#: against -130 (the user's deal, 2026-11-13): after their third bid the
#: Cappelletti branch no longer applies, and the plain overcall took any five
#: cards. Experts bid a five-card suit there once in 118 hands. Measured
#: +0.06/-0.01/+0.09 a board (3 x 10,000 deals); six cards everywhere measured
#: +0.15, but the user chose the narrower rule.
OVERCALL_3_AFTER_1NT = 6


def _first_bid_1nt(ctx: Ctx) -> bool:
    return next((c for w, c in ctx.calls if c != 'Pass'), None) == '1NT'

#: The penalty double of their 1NT opening is for strong balanced hands
#: (the user's call, 2026-11-13: 1NT P P X with ♠AT865 ♥J ♦AK5 ♣QJT4, partner
#: transferred to hearts on 0-5-4-4 and 2♥ played on a 5-1 fit). None: any
#: 15+ HCP doubles (the old rule). 'cappelletti': an unbalanced 15+ hand
#: shows its suits with the Cappelletti call it has (2♣/2♦/2♥/2♠/2NT) and
#: doubles only when it has none. 'two': only the two-suiters (2♦, 2♥, 2♠,
#: 2NT) bid; a one-suiter still doubles, its long suit the lead against
#: 1NT doubled. 'strict': an unbalanced hand never doubles, it bids
#: Cappelletti or passes. Measured on deals with a 1NT opener and a strong
#: unbalanced opponent (0.8% of deals), 3 seeds x 1,000: 'two' +0.49, +3.67,
#: +3.04 a board (t 0.5, 3.6, 2.5); 'cappelletti' -1.20/+0.65/+2.84 (the 2C
#: one-suiters lost on every seed); 'strict' -3.22/-1.65/+2.08. The user
#: picked 'two'.
NT_X_SHAPE: str | None = 'two'


#: No takeout double of their game once both opponents have bid: after they
#: showed game values it is not a competitive auction any more, and we never
#: want to bid higher, so the double is for penalty (the user, 2026-11-22, on
#: training deal 374: 1H P 2H P 3S P 4H, North K86 Q974 T2 T862 could not
#: double, as X was takeout 13+, and 4H went four down). Part scores keep the
#: takeout double (1H P 2H P P X). Measured with PENALTY_FIT_JP (BIDDING.md);
#: the user picked it on, 2026-11-22. False keeps the takeout double for game.
GAME_PENALTY_X = True


def game_values_shown(theirs: list, lb: str) -> bool:
    """Did their constructive auction reach game? Both bid, a one-level,
    1NT, 2C or 2NT opening (not a pre-empt), and the game call is not a jump:
    1H 4H, 2H 4H and 3H 4H are pre-emptive raises. `theirs` is their non-pass
    calls as (seat, call), `lb` their last bid."""
    if not _is_game_bid(lb) or len({w for w, _ in theirs}) != 2:
        return False
    bids = [c for _, c in theirs if parse_bid(c)]
    first = bids[0]
    if level_of(first) > 1 and first not in ('1NT', '2C', '2NT'):
        return False
    prev = bids[-2] if len(bids) >= 2 else None
    return prev is not None and level_of(lb) - level_of(prev) <= 1


def _defend(ctx: Ctx) -> tuple | None:
    """Our first action after they opened."""
    h = ctx.h
    hcp = h.hcp
    theirs = _their_suits(ctx)
    lb = _last_their_bid(ctx)
    if lb is None:
        return None                       # they only doubled: ai.py decides
    opening = _opening_bid_only(ctx)
    lvl, their = parse_bid(lb)
    lead = _lead_double(ctx) if LEAD_DOUBLE else None
    if lead:
        return lead

    if opening == '1NT':                                      # Cappelletti
        x_ok = hcp >= 15 and ctx.ok('X')
        if x_ok and (NT_X_SHAPE is None or h.balanced):
            return 'X', "15+ HCP. Penalty."
        if hcp >= 10 or _light_one_suiter(h):
            six_four = (CAPPELLETTI_SIX_FOUR and max(h.len['H'], h.len['S']) >= 6
                        and min(h.len['H'], h.len['S']) == 4)
            if six_four:
                return '2C', "One long suit, 6+. Artificial."
            if h.len['H'] >= 4 and h.len['S'] >= 4 and h.len['H'] + h.len['S'] >= 9 \
                    and not six_four:
                return '2D', f"4+ {SYM['H']} and 4+ {SYM['S']}. Artificial."
            for m in MAJORS:
                if h.len[m] >= 5 and any(h.len[x] >= 4 for x in MINORS):
                    return f"2{m}", f"5+ {SYM[m]} and a 4+ minor."
            if h.len['C'] >= 5 and h.len['D'] >= 5:
                return '2NT', f"5+ {SYM['C']} and 5+ {SYM['D']}."
            if h.shape[0] >= 6 and not (x_ok and NT_X_SHAPE == 'two'):
                return '2C', "One long suit, 6+. Artificial."
        if x_ok and NT_X_SHAPE in ('cappelletti', 'two'):
            return 'X', "15+ HCP. Penalty."
        return 'Pass', "No action over 1NT."
    if opening == '2C' or their == 'NT':
        return _over_nt_response(ctx) or ('Pass', "No action.")

    game = _long_game(ctx, [s for s in SUITS if s not in theirs]) if LONG_GAME else None
    if game:
        return game
    blast = _blast_game(ctx, opening, their)
    if blast:
        return blast
    # Two-suited overcalls over a one-level opening.
    if opening and level_of(opening) == 1 and hcp >= TWO_SUITED_MIN:
        fives = {s for s in SUITS if s != their and h.len[s] >= 5}
        if len(fives) >= 2:
            cue = f"2{their}"
            if their in MINORS and {'H', 'S'} <= fives and ctx.ok(cue):
                return cue, f"Michaels: 5+ {SYM['H']} and 5+ {SYM['S']}. Artificial."
            other = 'S' if their == 'H' else 'H'
            if their in MAJORS and other in fives and fives & set(MINORS) and ctx.ok(cue):
                return cue, f"Michaels: 5+ {SYM[other]} and a 5+ minor. Artificial."
            low = [s for s in SUITS if s != their][:2]
            if set(low) <= fives and ctx.ok('2NT'):
                return '2NT', (f"Unusual: 5+ {SYM[low[0]]} and 5+ {SYM[low[1]]}, "
                               f"8+ HCP.")
    # Over a weak two in a major: 4M = strong minors, 4NT = weaker minors.
    if opening in ('2H', '2S') and h.len['C'] >= 5 and h.len['D'] >= 5:
        if hcp >= 16 and ctx.ok(f"4{their}"):
            return f"4{their}", "Both minors, 5-5, 16+ HCP. Artificial."
        if 10 <= hcp <= 15 and ctx.ok('4NT'):
            return '4NT', f"5+ {SYM['C']} and 5+ {SYM['D']}, 10-15 HCP."
    # 1NT overcall.
    if lvl == 1 and h.balanced and NT_OVERCALL[0] <= hcp <= NT_OVERCALL[1] \
            and h.stopper(their) and ctx.ok('1NT'):
        return '1NT', f"15-18 HCP, balanced, {SYM[their]} stopper."
    bal = _balancing(ctx)
    # Weak jump overcall.
    if opening and level_of(opening) == 1 and WJO[0] <= hcp <= WJO[1] and not bal:
        long = [s for s in SUITS if s != their and h.len[s] >= 6]
        if long:
            s = max(long, key=lambda s: (h.len[s], SUITS.index(s)))
            cheap = ctx.cheapest(s, 1)
            if cheap:
                jump = f"{level_of(cheap) + 1}{s}"
                if level_of(jump) <= 3 and ctx.ok(jump):
                    return jump, f"6+ {SYM[s]}, 3-9 HCP. Weak jump overcall."
    delayed = _delayed_minor_bid(ctx)
    if delayed:
        return delayed
    # Simple overcall.
    own = [s for s in SUITS if s not in theirs and h.len[s] >= 5]
    if own and hcp <= 17:
        s = max(own, key=lambda s: (h.len[s], SUITS.index(s)))
        call = ctx.cheapest(s, 1)
        weak2 = _weak_two_balance(ctx)
        if call and weak2 and level_of(call) == 3 and h.len[s] < BALANCE_WEAK_TWO_LEN:
            call = None                 # a poor five-card suit at the three level
        if call:
            need = OVERCALL_1 if level_of(call) == 1 else OVERCALL_2
            if weak2:
                # One alert for the call, whichever hand holds it.
                n, low = BALANCE_WEAK_TWO_LEN, need[0] - BALANCE_WEAK_TWO
                ok = (need[0] <= hcp <= need[1] if level_of(call) == 2 and h.len[s] < n
                      else low <= hcp <= need[1] if level_of(call) == 2
                      else 12 <= hcp <= need[1])
                if ok:
                    if level_of(call) == 2:
                        return call, (f"5+ {SYM[s]} ({n}+ under {need[0]} HCP), "
                                      f"{low}-{need[1]} HCP. Balancing.")
                    return call, f"{n}+ {SYM[s]}, 12-{need[1]} HCP. Balancing."
            need = (need[0] - bal, need[1])
            three = (OVERCALL_3_AFTER_1NT if level_of(call) == 3 and _first_bid_1nt(ctx)
                     else 0)
            if not weak2 and level_of(call) <= 3 and need[0] <= hcp <= need[1] and \
                    (level_of(call) <= 2 or hcp >= 12 - bal):
                if three:
                    if h.len[s] < three:
                        return 'Pass', "No action."
                    return call, f"{three}+ {SYM[s]}, {12 - bal}-{need[1]} HCP. Overcall."
                if bal:
                    return call, f"5+ {SYM[s]}, {need[0]}-{need[1]} HCP. Balancing."
                return call, f"5+ {SYM[s]}, {need[0]}-{need[1]} HCP. Overcall."
    # Takeout double, through 4H.
    if (ctx.ok('X') and rank_of(lb) <= rank_of('4H') and their in SUITS
            and not (GAME_PENALTY_X and game_values_shown(ctx.theirs, lb))
            and not (LEAD_DOUBLE and _their_artificial(ctx, len(ctx.calls) - 1))
            and not (STRONG_2C_NO_TAKEOUT and _their_strong_2c(ctx))
            and _takeout_after_notrump(ctx)):
        shape_ok = h.len[their] <= 2 and all(h.len[s] >= 3 for s in SUITS if s != their)
        if (MAJORS_TAKEOUT and opening in ('1C', '1D') and h.len['H'] >= 4
                and h.len['S'] >= 4 and h.len[their] <= 3
                and (MAJORS_TAKEOUT_BALANCE or not bal)):
            shape_ok = True               # both majors: the other minor may be short
        need = (TAKEOUT_MIN if lvl == 1 else 13) - bal
        if BALANCE_WEAK_TWO_X and _weak_two_balance(ctx):
            # One alert for the call, whichever hand holds it.
            low = BALANCE_WEAK_TWO_X - 1
            short = h.len[their] <= BALANCE_WEAK_TWO_X_SHORT and all(
                h.len[s] >= 3 for s in SUITS if s != their)
            floor = BALANCE_WEAK_TWO_X - (1 if h.len[their] == 0 else 0)
            if (short and hcp >= floor) or (shape_ok and hcp >= need) or hcp >= 18:
                return 'X', f"Balancing takeout: {low}+ HCP. Partner may pass for penalty."
            need = 99
        if (shape_ok and hcp >= need) or hcp >= 18:
            return 'X', f"Balancing takeout: {need}+ HCP." if bal else f"Takeout: {need}+ HCP."
    if lvl == 3 and h.balanced and hcp >= 16 and h.stopper(their) and ctx.ok('3NT'):
        return '3NT', f"16+ HCP, {SYM[their]} stopper."
    return 'Pass', "No action."


#: Over a one-level minor opening, four cards in each major is enough shape
#: for a takeout double, with three of their suit and a doubleton in the
#: other minor (the user's call, 2026-11-03: 1♦ by West, North passed
#: ♠AKQ7 ♥QJ92 ♦T98 ♣J4). Championship archive, 12-14 HCP 4-4 majors with
#: three of theirs: experts doubled 24/29 over 1♦ and 13/21 over 1♣.
MAJORS_TAKEOUT = True
#: ... and in the balancing seat too (1♦ P P X), on BALANCE_DISCOUNT fewer HCP.
MAJORS_TAKEOUT_BALANCE = True


#: After their notrump opening, a takeout double of the suit they land in is
#: made only over a plain two-level transfer, 1NT (P) 2♦ (P) 2♥ (the user's
#: call, 2026-11-01: West's 3♥ super accept was doubled, 4♥ made, -420). A
#: super accept shows a fit and a maximum, and nothing else of theirs has
#: shown a suit we can take out: too dangerous in general.
NT_TAKEOUT_TRANSFER_ONLY = True


#: After their strong 2♣ opening our double is never takeout: only the lead
#: double of an artificial bid (LEAD_DOUBLE) or the penalty double of their
#: game (GAME_PENALTY_X). They have shown game values, so there is nothing
#: to compete for (the user's board, 2026-12-08: 2♣ P 2♦ P 2NT P 3♠ P 4♣,
#: West ♠Q98 ♥KQJ96 ♦AT64 ♣J doubled the natural 4♣ "Takeout: 13+ HCP").
STRONG_2C_NO_TAKEOUT = True


def _their_strong_2c(ctx: Ctx) -> bool:
    """Did they open a strong 2♣?"""
    return not ctx.we_opened and bool(ctx.theirs) and ctx.theirs[0][1] == '2C' and all(
        c == 'Pass' for w, c in ctx.calls[:ctx.calls.index(ctx.theirs[0])])


def _takeout_after_notrump(ctx: Ctx) -> bool:
    """May I make a takeout double of their last bid? Always, unless they
    opened in notrump: then only over the two-level completion of a transfer."""
    seq = [c for _, c in ctx.theirs]
    if not NT_TAKEOUT_TRANSFER_ONLY or not seq or strain_of(seq[0]) != 'NT':
        return True
    return seq in (['1NT', '2D', '2H'], ['1NT', '2H', '2S'])


#: Partner showed two suits and RHO bid: I am no longer forced to choose, so
#: I compete only to the level of a fit (five opposite), else pass.
TWO_SUITER_FREE = True


#: The two-suiter and minor-ask readings of partner's 2H/2S apply only to an
#: overcall made over their 1NT with nobody having bid since (passes aside).
CAPPELLETTI_DIRECT_ONLY = True

#: 6-4 in the majors over their 1NT bids the one-suiter's 2♣, not 2♦ (the
#: user, 2026-11-22: deal 203, ♠AKQ873 ♥AK42 bid 2♦ and played 3♥ X on a
#: 4-3 fit; 2♦ is for 5-4 and 5-5, and 6-5 keeps it). On 3 x 1,000 fresh
#: deals filtered for a 6-4 major hand with 10+ HCP: +1.73, +0.69, +0.97 a
#: filtered board (t 3.3, 2.1, 2.4); doubling 1NT instead with 15+ HCP
#: measured the same (+1.76, +0.77, +0.64). On, the user's pick.
CAPPELLETTI_SIX_FOUR = True


#: A six-card major overcalls their 1NT below the 10 HCP floor (the user's
#: board, 2026-12-21: P P 1NT on 9 KQT852 A62 942, 9 HCP and 10 JP, passed;
#: 2H makes). `CAPPELLETTI_SIX_JP` is a judgement-point floor and
#: `CAPPELLETTI_SIX_HCP` an HCP floor, either enough; None turns each off.
#: `CAPPELLETTI_SIX_MAJOR_ONLY` keeps the light call to a six-card major.
#: Both None: the old 10 HCP floor for every Cappelletti call. On deals
#: filtered for a 5-9 HCP six-card major, seeds 7/8/9 x 2,000, points a
#: filtered board: 10 JP +0.03/+0.13/+0.52, 9 JP +0.10/+0.17/+0.72, 8 JP
#: +0.27/+0.46/+0.90, 7 JP +0.14/+0.42/+0.87, 6 JP +0.25/+0.57/+1.00,
#: 8 HCP +0.07/+0.43/+0.36. The gain stops growing at 8 JP: the user's pick.
CAPPELLETTI_SIX_JP: int | None = 8
CAPPELLETTI_SIX_HCP: int | None = None
CAPPELLETTI_SIX_MAJOR_ONLY = True


def _light_one_suiter(h) -> bool:
    """A 6+ card suit that may overcall 1NT below 10 HCP."""
    if h.shape[0] < 6:
        return False
    if CAPPELLETTI_SIX_MAJOR_ONLY and max(h.len['H'], h.len['S']) < 6:
        return False
    return ((CAPPELLETTI_SIX_JP is not None and h.judge >= CAPPELLETTI_SIX_JP)
            or (CAPPELLETTI_SIX_HCP is not None and h.hcp >= CAPPELLETTI_SIX_HCP))


def _direct_over_opening(ctx: Ctx) -> bool:
    """Is partner's last call the first bid after their opening?"""
    at = min(i for i, (w, c) in enumerate(ctx.calls) if w == ctx.pd and c != 'Pass')
    bids = [c for _, c in ctx.calls[:at] if c != 'Pass']
    return len(bids) == 1


def _weak_two_x_trap(ctx: Ctx) -> bool:
    """2x P P X P, my call: partner's balancing double of their weak two,
    and I passed the weak two directly."""
    i = next((k for k, (w, c) in enumerate(ctx.calls) if c != 'Pass'), None)
    if i is None:
        return False
    w, c = ctx.calls[i]
    tail = [x for _, x in ctx.calls[i + 1:]]
    return (w not in (ctx.me, ctx.pd) and level_of(c) == 2 and strain_of(c) in SUITS
            and c != '2C' and tail == ['Pass', 'Pass', 'X', 'Pass']
            and ctx.calls[i + 1][0] == ctx.me)


#: The advancer's answer to Cappelletti's 2♦ (the majors) or 2NT (the
#: minors) is a choice between partner's suits, not a suit of its own: it was
#: alerted "Natural, ♥.", and the overcaller's raise read it as hearts
#: (the user's board, 2026-11-22). Alert only.
CAPPELLETTI_CHOICE_ALERT = True


def _cappelletti_choice(pair: str, s: str) -> str:
    return f"Choosing between partner's {pair}." if CAPPELLETTI_CHOICE_ALERT else natural(s)


#: (1x) X (2y) P (3z) P (P): I passed freely over their bid, and partner,
#: the doubler, has passed since. The takeout double was of a bid long
#: gone, so nothing asks me to answer it, and my pass already said I had no
#: suit worth naming. `_advance` looked only at the call just made: a pass
#: there sent the auction back to ai.py's `_advance_double`, which answers
#: "whatever the level" because a pass "converts the double to penalty" --
#: true only while partner's X is the call on the table. The user's board
#: (2026-11-28): 1♣ X 2♠ P 3♦ P P 3♥ on ♠JT6 ♥Q43 ♦AK3 ♣8532, a three-card
#: suit at the three level after passing, -200.
#: Measured +0.11, +0.06, +0.02 a board (t +2.55, +1.51, +0.65; seeds
#: 7M/8M/9M x 20,000 deals, 153-181 auctions changed each). Still bidding a
#: five-card suit (6+ HCP) changed nothing: such a hand advanced the first
#: time. False keeps the old answer.
PASSED_ADVANCER_STANDS = True


def _passed_advancer(ctx: Ctx) -> tuple | None:
    """I passed after partner's takeout double and their bid, and the double
    is no longer the call on the table."""
    if not PASSED_ADVANCER_STANDS or ctx.partners() != ['X']:
        return None
    k = max(i for i, (w, c) in enumerate(ctx.calls) if w == ctx.pd and c == 'X')
    if not any(w == ctx.me for w, _ in ctx.calls[k + 1:]):
        return None                     # my first turn since the double
    a = ctx.auction
    if a.doubled == 'X' and a.highest_bid and a.highest_bid[2] not in (ctx.me, ctx.pd) \
            and not any(parse_bid(c) for _, c in ctx.calls[k + 1:]):
        return None                     # partner's double still stands
    return 'Pass', "Passed freely before; partner has passed since."


#: `_advance` is advancer's first call only (seed 9M deal 16: 1♠ (2♠
#: Michaels) 3♥ P 4♠ P P, and South, who had passed "No fit to compete",
#: was sent back to it and bid 5♥ vulnerable on ♥98, 3 HCP, because its
#: free-bid check reads only the last call, East's pass). Once I have
#: passed partner's two suits, the choice stays passed: partner may bid
#: again, I don't. Only the two-suiter branch: sending every later round on
#: to the other rules let ai.py read the hand afresh as a first response
#: (1♥ 2♦ 3♥ P 4♥ P P, "5♦, 3+ support", and a run to 6♥). False: the old
#: re-entry.
ADVANCE_FIRST_ONLY = True


def _passed_since_partner(ctx: Ctx) -> bool:
    """Have I called (passed) since partner's first bid or double?"""
    k = next((i for i, (w, c) in enumerate(ctx.calls) if w == ctx.pd and c != 'Pass'), None)
    return k is not None and any(w == ctx.me for w, _ in ctx.calls[k + 1:])


def _advance(ctx: Ctx) -> tuple | None:
    """Partner acted over their opening; this is my first call."""
    h = ctx.h
    hcp = h.hcp
    p = ctx.partners()[0]
    theirs = _their_suits(ctx)
    their = theirs[0] if theirs else None
    opening = next((c for w, c in ctx.calls if c != 'Pass'), None)
    if p == '1NT' and level_of(opening or '') == 1:
        # They have bid again over our 1NT overcall (systems on, when they
        # haven't, is `contested`'s): ai.py answers it.
        return None
    if p == 'X' and opening == '1NT':
        if NT_X_ADVANCE_FIX and ctx.partners() != ['X']:
            return None
        return 'Pass', "Penalty double: passing."
    if opening == '1NT' and CAPPELLETTI_DIRECT_ONLY and not _direct_over_opening(ctx):
        # Partner's call came after our side's Stayman or transfer, so it is
        # the natural overcall it was alerted as, not Cappelletti (a fresh
        # deal: 1NT P 2C 2H P 2NT "Asks for partner's minor", passed out).
        return None
    if opening == '1NT':
        if p == '2C':
            return ('2D', "Relay. Artificial.") if ctx.ok('2D') else ('Pass', "No room.")
        if p == '2D':
            s = 'H' if h.len['H'] >= h.len['S'] else 'S'
            call = ctx.cheapest(s, 2)
            return (call, _cappelletti_choice('majors', s)) if call and level_of(call) <= 3 \
                else ('Pass', "No room.")
        if p in ('2H', '2S'):
            s = strain_of(p)
            if h.len[s] >= 2:
                return 'Pass', "Happy in partner's major."
            if ctx.ok('2NT'):
                return '2NT', "Asks for partner's minor. Artificial."
        if p == '2NT':
            m = 'C' if h.len['C'] >= h.len['D'] else 'D'
            call = ctx.cheapest(m, 3)
            return (call, _cappelletti_choice('minors', m)) if call and level_of(call) <= 4 \
                else ('Pass', "No room.")
        return None
    two = _two_suits_shown(ctx, p, opening)
    if two and ADVANCE_FIRST_ONLY and _passed_since_partner(ctx):
        return 'Pass', "No fit to compete."
    if two:
        a, b = two
        if b is None:
            choice = a if h.len[a] >= 2 else max(MINORS, key=lambda s: (h.len[s], SUITS.index(s)))
        else:
            choice = max((a, b), key=lambda s: (h.len[s], SUITS.index(s)))
        game = f"{4 if choice in MAJORS else 5}{choice}"
        if TWO_SUITER_BLAST and choice in MAJORS and choice in (a, b) \
                and h.len[choice] >= TWO_SUITER_BLAST and ctx.ok(game):
            return game, _two_suiter_game_alert(choice)
        if (TWO_SUITER_GAME and choice in (a, b) and h.len[choice] >= 3
                and h.judge + TWO_SUITED_MIN >= (GAME_MAJOR if choice in MAJORS else GAME)
                and ctx.ok(game)):
            return game, _two_suiter_game_alert(choice)
        if (_two_suiter_fit_game(h, choice, (a, b)) and ctx.ok(game)
                and ctx.cheapest(choice, 2) != game):
            return game, _two_suiter_game_alert(choice)
        call = ctx.cheapest(choice, 2)
        if (TWO_SUITER_FREE and call and level_of(ctx.calls[-1][1])
                and (choice not in (a, b) or level_of(call) > h.len[choice] + 5 - 6)):
            return 'Pass', "No fit to compete."
        if call and level_of(call) <= 5:
            return call, "Choosing between partner's two suits."
        return 'Pass', "No room."
    if p == 'X' and WEAK_TWO_X_PENALTY and _weak_two_x_trap(ctx):
        their = strain_of(opening)
        if h.len[their] >= WEAK_TWO_X_PENALTY and h.top(their, ('A', 'K', 'Q', 'J', '10')) >= 2:
            return 'Pass', _convert_alert(their, WEAK_TWO_X_PENALTY)
    if p == 'X':
        stands = _passed_advancer(ctx)
        if stands:
            return stands
        if parse_bid(ctx.calls[-1][1]) and ctx.calls[-1][1] != opening:
            unbid = [s for s in SUITS if s not in theirs]
            if hcp >= 8 and len(unbid) >= 2 and all(h.len[s] >= 4 for s in unbid[-2:]) \
                    and ctx.ok('X'):
                return 'X', "Responsive: 8+ HCP, two places to play."
        if parse_bid(ctx.calls[-1][1]) and ctx.calls[-1][0] not in (ctx.me, ctx.pd):
            # Their bid has answered for me: I am free to pass.
            for s in sorted(SUITS, key=lambda s: (h.len[s], SUITS.index(s)), reverse=True):
                if s not in theirs and h.len[s] >= 4 and hcp >= 6:
                    call = ctx.cheapest(s, 1)
                    if call and level_of(call) <= 3:
                        return call, f"4+ {SYM[s]}, 6+ HCP. Free advance."
            return 'Pass', "Not forced after their bid."
        nt = _takeout_1nt_advance(ctx, opening, theirs) if TAKEOUT_1NT_ADVANCE else None
        if nt:
            return nt
        nt = _takeout_nt_jump(ctx, opening, theirs) if TAKEOUT_NT_ADVANCE else None
        if nt:
            return nt
        return None                                           # ai.py answers it
    ps = strain_of(p)
    wjo = (WJO_PLACE and ps in SUITS and weak_jump_overcall(ctx.pd, ctx.calls) is not None
           and ctx.partners() == [p])
    if wjo:
        placed = _place_over_wjo(ctx, ps, their)
        if placed:
            return placed
    if ps in SUITS and level_of(p) <= 3:
        sup = h.len[ps]
        if sup >= 3 and hcp >= 10 and their in SUITS and not wjo:
            call = ctx.cheapest(their, 2)
            if _cue_2nt_on(ctx, ps, their):
                if hcp >= CUE_ASK_HCP and not h.stopper(their):
                    return call, f"{CUE_ASK_HCP}+ HCP, no {SYM[their]} stopper. Asks for one, for 3NT."
                return '2NT', f"3+ {SYM[ps]}, 10+ HCP. Limit raise or better. Artificial."
            if call and level_of(call) <= 3:
                return call, f"Cuebid: 3+ {SYM[ps]}, 10+ HCP. Artificial."
        if sup >= 3 and 6 <= hcp <= 9:
            call = ctx.cheapest(ps, 2)
            if call and level_of(call) <= 3:
                return call, _raise_alert(ps, f"3+ {SYM[ps]}, 6-9 HCP.")
        if their in SUITS and h.stopper(their) and h.balanced:
            if 8 <= hcp <= 11 and ctx.ok('1NT'):
                return '1NT', f"8-11 HCP, {SYM[their]} stopper."
            if (12 <= hcp <= 14 and ctx.ok('2NT') and not _cue_2nt_on(ctx, ps, their)
                    and not wjo):
                return '2NT', f"12-14 HCP, {SYM[their]} stopper."
        game = _long_game(ctx, [s for s in SUITS if s not in theirs and s != ps]) \
            if LONG_GAME else None
        if game:
            return game
        long = _long_suit_jump(ctx, [s for s in SUITS if s not in theirs and s != ps]) \
            if LONG_ADVANCE else None
        if long:
            return long
        strong = _long_suit_strong(ctx, [s for s in SUITS if s not in theirs and s != ps]) \
            if LONG_ADVANCE_STRONG else None
        if strong:
            return strong
        for s in SUITS:
            if s not in theirs and s != ps and h.len[s] >= 5 and hcp >= 8:
                call = ctx.cheapest(s, 1)
                if call and level_of(call) <= 2:
                    return call, f"5+ {SYM[s]}, 8+ HCP."
        return 'Pass', "Nothing to add."
    return None


#: Over partner's weak jump overcall I place the contract (the user's rule,
#: 2026-12-01: "limit raises shouldn't exist over a preempt"; 1♠ 3♥ P 3♠ on
#: ♠A54 ♥A84 ♦Q5 ♣QJ954 cue-bid a limit raise and 4♥ went one down). As
#: `preempt` answers partner's pre-empt opening: game in a major with 2+
#: trumps on WJO_GAME_JUDGE+ judgement points, 3NT balanced with their suit
#: stopped on as many, otherwise a pre-emptive raise to three with 3+ trumps
#: and 6+ judgement points, otherwise no cuebid, no 2NT and no notrump invitation.
WJO_PLACE = True
WJO_GAME_JUDGE = 14
#: ...the pre-emptive raise to three counts 6+ judgement points, not HCP (the
#: user's rule: judgement points, not HCP). False: 6+ HCP.
WJO_RAISE_JP = True


def _place_over_wjo(ctx: Ctx, x: str, their: str | None) -> tuple | None:
    h = ctx.h
    game = f"4{x}"
    if x in MAJORS and h.len[x] >= 2 and h.judge >= WJO_GAME_JUDGE and ctx.ok(game):
        return game, TO_PLAY
    if (h.judge >= WJO_GAME_JUDGE and h.balanced and their in SUITS and h.stopper(their)
            and ctx.ok('3NT')):
        return '3NT', TO_PLAY
    if h.len[x] >= 3 and (h.judge if WJO_RAISE_JP else h.hcp) >= 6:
        call = ctx.cheapest(x, 2)
        if call and level_of(call) == 3:
            return call, f"3+ {SYM[x]}, pre-emptive raise."
    # Anything else (a long suit of my own, a pass) as before, minus the
    # invitations: the cuebid and 2NT raises and the 12-14 notrump.
    return None


#: (1x) X (P) 1NT: a stopper in their suit and no suit worth naming. The
#: cheapest-suit answer named a three-card suit as if it were four. The
#: user's board (2026-11-21): 1♥ P P X P 1♠ on ♠964 ♥J632 ♦K98 ♣A76 went
#: 2♠ doubled -300 on a 4-3 fit; 1NT makes. TAKEOUT_1NT_HCP high-card
#: points, a stopper, no four-card unbid major, no five-card unbid suit and
#: no four-card suit to name below 1NT. False keeps the suit answer.
TAKEOUT_1NT_ADVANCE = True
TAKEOUT_1NT_HCP = (6, 10)
#: Only when every unbid suit is three cards or fewer: the hand that would
#: otherwise name a three-card suit. False allows a four-card minor too,
#: which measured -0.10, -0.00, -0.05 a board (t -1.7, -0.2, -1.3; seeds
#: 7M/8M/9M x 3,000); True -0.10, +0.01, +0.01 (t -1.9, +1.2, +1.4), 20
#: auctions in 36,000 boards, the loss one deal: doubler's four spades
#: opposite three made 2♠ doubled.
TAKEOUT_1NT_ONLY_THREE = True


def _takeout_1nt_advance(ctx: Ctx, opening: str | None, theirs: list[str]) -> tuple | None:
    h = ctx.h
    if (ctx.partners() != ['X'] or not opening or level_of(opening) != 1
            or not ctx.ok('1NT')):
        return None
    their = strain_of(opening)
    if their not in SUITS or theirs != [their]:
        return None
    if [c for w, c in ctx.calls if w not in (ctx.me, ctx.pd) and c != 'Pass'] != [opening]:
        return None
    if [c for w, c in ctx.calls if w == ctx.me and c != 'Pass']:
        return None
    lo, hi = TAKEOUT_1NT_HCP
    if not (lo <= h.hcp <= hi and h.stopper(their)):
        return None
    unbid = [s for s in SUITS if s != their]
    if any(h.len[s] >= 4 for s in unbid if s in MAJORS):
        return None
    if any(h.len[s] >= 5 for s in unbid):
        return None
    if any(h.len[s] >= 4 and SUITS.index(s) > SUITS.index(their) for s in unbid):
        return None                      # 1♣ X P 1♦: a real suit, at the one level
    if TAKEOUT_1NT_ONLY_THREE and any(h.len[s] >= 4 for s in unbid):
        return None
    if TAKEOUT_1NT_ONLY_THREE:
        return '1NT', f"{lo}-{hi} HCP, {SYM[their]} stopper, no 4-card suit to bid."
    if their in MAJORS:
        other = 'S' if their == 'H' else 'H'
        return '1NT', f"{lo}-{hi} HCP, {SYM[their]} stopper, at most 3 {SYM[other]}."
    return '1NT', f"{lo}-{hi} HCP, {SYM[their]} stopper, no 4-card major."


#: ...and what follows it, while they pass. By judgement points
#: (TAKEOUT_1NT_BY_JUDGE, the user's reminder 2026-11-21: notrump games
#: need more here), as opposite our 1NT: the doubler bids 3NT when its judge
#: plus advancer's 6 reaches NT_GAME, invites with 2NT when plus 10 does,
#: and advancer accepts when its judge plus the invitation's floor does.
#: False: 3NT on TAKEOUT_1NT_GAME+ HCP, 2NT on TAKEOUT_1NT_INVITE+, accept 9-10.
TAKEOUT_1NT_BY_JUDGE = True
TAKEOUT_1NT_INVITE = 17
TAKEOUT_1NT_GAME = 19


def _takeout_1nt_spot(ctx: Ctx, doubler: str, extra: int, nt: str = '1NT') -> bool:
    """1x (P) (P) X (P) 1NT, or 1x X (P) 1NT, then `extra` calls since the
    1NT, and they have bid nothing but the opening. `nt` names another
    notrump advance (2NT, 3NT) in its place."""
    if not _takeout_doubler(ctx, doubler):
        return False
    advancer = PARTNERS[doubler]
    k = next((i for i, (w, c) in enumerate(ctx.calls) if w == advancer and c != 'Pass'), None)
    if k is None or ctx.calls[k][1] != nt or len(ctx.calls) != k + 1 + extra:
        return False
    opening = next((c for _, c in ctx.calls if c != 'Pass'), '')
    their = [c for w, c in ctx.calls if w not in (doubler, advancer) and c != 'Pass']
    ours = [c for w, c in ctx.calls[:k] if w in (doubler, advancer) and c != 'Pass']
    return level_of(opening) == 1 and their == [opening] and ours == ['X']


def _after_takeout_1nt(ctx: Ctx) -> tuple | None:
    h = ctx.h
    lo, hi = TAKEOUT_1NT_HCP
    if TAKEOUT_1NT_BY_JUDGE:
        pts, game, invite = h.judge, NT_GAME - lo, NT_GAME - hi
        accept = NT_GAME - invite
        invites = "Invites 3NT."
    else:
        pts, game, invite = h.hcp, TAKEOUT_1NT_GAME, TAKEOUT_1NT_INVITE
        accept = hi - 1
        invites = f"{invite}-{game - 1} HCP. Invites 3NT."
    if _takeout_1nt_spot(ctx, ctx.me, 1):
        if pts >= game and ctx.ok('3NT'):
            return '3NT', TO_PLAY
        if pts >= invite and ctx.ok('2NT'):
            return '2NT', invites
        return 'Pass', "No game opposite 6-10."
    if (_takeout_1nt_spot(ctx, ctx.pd, 3) and ctx.calls[-2][1] == '2NT'
            and ctx.calls[-2][0] == ctx.pd):
        if (h.judge if TAKEOUT_1NT_BY_JUDGE else h.hcp) >= accept and ctx.ok('3NT'):
            return '3NT', TO_PLAY
        return 'Pass', "Declining the invitation."
    return None


#: (1x) X (P) 2NT and 3NT: the other notrump answers to a takeout double,
#: which had no meaning (the trainer showed them undefined; the cheapest
#: suit, or a jump in it, was the only answer). A balanced hand with a
#: stopper in their suit and no four-card unbid major: 2NT on
#: TAKEOUT_2NT_HCP invites, 3NT on TAKEOUT_3NT_HCP+ is to play. Notrump
#: games here need NT_GAME (28) between the hands and the doubler holds 12
#: or so, so 3NT starts at 16, not the textbook 13 (the user, 2026-11-21:
#: "we need more to make NT games in second highest"). The doubler raises
#: 2NT to 3NT on TAKEOUT_2NT_ACCEPT+ HCP and passes 3NT. Only over a
#: direct double unless TAKEOUT_NT_BALANCING: a balancing double is light.
TAKEOUT_NT_ADVANCE = True
TAKEOUT_2NT_HCP = (11, 15)
TAKEOUT_3NT_HCP = 16
TAKEOUT_2NT_ACCEPT = 15
TAKEOUT_NT_BALANCING = False


def _takeout_nt_jump(ctx: Ctx, opening: str | None, theirs: list[str]) -> tuple | None:
    h = ctx.h
    if ctx.partners() != ['X'] or not opening or level_of(opening) != 1:
        return None
    their = strain_of(opening)
    if their not in SUITS or theirs != [their]:
        return None
    if [c for w, c in ctx.calls if w not in (ctx.me, ctx.pd) and c != 'Pass'] != [opening]:
        return None
    k = next(i for i, (_, c) in enumerate(ctx.calls) if c != 'Pass')
    if any(w == ctx.me for w, _ in ctx.calls[k:]) and not TAKEOUT_NT_BALANCING:
        return None                      # 1x P P X P: I passed it once
    if [c for w, c in ctx.calls if w == ctx.me and c != 'Pass']:
        return None
    if not (h.balanced and h.stopper(their)):
        return None
    if any(h.len[s] >= 4 for s in MAJORS if s != their):
        return None
    lo, hi = TAKEOUT_2NT_HCP
    stop = f"{SYM[their]} stopper, balanced"
    if h.hcp >= TAKEOUT_3NT_HCP and ctx.ok('3NT'):
        return '3NT', f"{TAKEOUT_3NT_HCP}+ HCP, {stop}. To play."
    if lo <= h.hcp <= hi and ctx.ok('2NT'):
        return '2NT', f"{lo}-{hi} HCP, {stop}. Invites 3NT."
    return None


def _after_takeout_nt(ctx: Ctx) -> tuple | None:
    if _takeout_1nt_spot(ctx, ctx.me, 1, '2NT'):
        if ctx.h.hcp >= TAKEOUT_2NT_ACCEPT and ctx.ok('3NT'):
            return '3NT', TO_PLAY
        return 'Pass', "Declining the invitation."
    if _takeout_1nt_spot(ctx, ctx.me, 1, '3NT'):
        return 'Pass', "Partner chose the game."
    return None


#: A weak hand advancing partner's overcall with a long suit of its own
#: names it at once, with a jump: pre-emptive, to play. (The same jump by
#: responder over their overcall measured -0.20 a board, t = -2.2: not kept.)
#: Championship archives, 2026-11-02: holding 7+ cards and at most 9 HCP,
#: advancers named the suit at their first turn 51% of the time (8+ cards:
#: 79%); the robots 3% (0 of 8 with eight). User's item 6: (1♣) 1♦ (1♠) with
#: ♠KT95 ♥QT975432 ♦7 passed twice. Seven cards jump one level, to the three
#: level at most; eight cards in a major bid game.
LONG_ADVANCE = True
LONG_SUIT = 7
LONG_SUIT_HCP = (4, 9)
LONG_SUIT_ALERT = "7+ {}, under 10 HCP. Pre-emptive."


def _long_suit_jump(ctx: Ctx, allowed: list[str]) -> tuple | None:
    h = ctx.h
    if not LONG_SUIT_HCP[0] <= h.hcp <= LONG_SUIT_HCP[1]:
        return None
    longs = [s for s in allowed if h.len[s] >= LONG_SUIT]
    if not longs:
        return None
    s = max(longs, key=lambda x: (h.len[x], SUITS.index(x)))
    cheap = ctx.cheapest(s, 1)
    if not cheap:
        return None
    jump = f"{level_of(cheap) + 1}{s}"
    if h.len[s] >= LONG_SUIT + 1 and s in MAJORS and ctx.ok(f"4{s}") \
            and rank_of(f"4{s}") >= rank_of(jump):
        return f"4{s}", LONG_SUIT_ALERT.format(SYM[s])
    if level_of(jump) <= 3 and ctx.ok(jump):
        return jump, LONG_SUIT_ALERT.format(SYM[s])
    return None


#: The user's rule (Nov 9 2026): an eight-card major or a nine-card minor
#: bids game; it sets trump. Our first call over their opening (the
#: overcaller, before BLAST_GAME) and advancer's first call over partner's
#: overcall (before LONG_ADVANCE). At least LONG_GAME_HCP high-card points.
LONG_GAME = True
LONG_GAME_LEN = {'S': 8, 'H': 8, 'D': 9, 'C': 9}
LONG_GAME_HCP = 4
#: The opening too (the user's challenge deal 51, Nov 9 2026: North
#: ♠5 ♥AKQJT9764 ♦J4 ♣3 opened 1♥ and rebid 2♥), ahead of the 4M pre-empt.
LONG_GAME_OPEN = True


def _long_game(ctx: Ctx, allowed: list[str]) -> tuple | None:
    h = ctx.h
    if h.hcp < LONG_GAME_HCP:
        return None
    longs = [s for s in allowed if h.len[s] >= LONG_GAME_LEN[s]]
    if not longs:
        return None
    s = max(longs, key=lambda x: (h.len[x], SUITS.index(x)))
    call = f"{4 if s in MAJORS else 5}{s}"
    if ctx.ok(call):
        return call, f"{LONG_GAME_LEN[s]}+ {SYM[s]}. To play."
    return None


#: The same long suit with 10+ HCP had no rule at all: LONG_ADVANCE stops at
#: 9 HCP and the plain new suit needs the two level, so a three-level suit
#: passed. The user's board (Nov 9 2026): (1♠) 2♥ (P) ? with ♠Q8 ♥A9 ♦-
#: ♣AJ9875432, 11 HCP, passed three times; clubs by West make 11 tricks.
#: Named at the cheapest level, three at most: natural, constructive.
LONG_ADVANCE_STRONG = True
LONG_STRONG_LEN = 7
LONG_STRONG_ALERT = "{}+ {}, 10+ HCP."


def _long_suit_strong(ctx: Ctx, allowed: list[str]) -> tuple | None:
    h = ctx.h
    if h.hcp <= LONG_SUIT_HCP[1]:
        return None
    longs = [s for s in allowed if h.len[s] >= LONG_STRONG_LEN]
    if not longs:
        return None
    s = max(longs, key=lambda x: (h.len[x], SUITS.index(x)))
    call = ctx.cheapest(s, 1)
    if call and level_of(call) <= 3:
        return call, LONG_STRONG_ALERT.format(LONG_STRONG_LEN, SYM[s])
    return None


#: Over their weak 2M our 4M (16+) and 4NT (10-15) show both minors
#: (`_overcall`), but advancer read neither: on (2♠) 4♠ P ? partner passed
#: the cuebid with five diamonds (Nov 4 2026). Advancer now picks a minor.
WEAK_TWO_MINORS_ADVANCE = True


def _two_suits_shown(ctx: Ctx, p: str, opening: str | None) -> tuple | None:
    if (WEAK_TWO_MINORS_ADVANCE and opening in ('2H', '2S')
            and p in (f"4{strain_of(opening)}", '4NT')):
        return ('C', 'D')
    if not opening or level_of(opening) != 1:
        return None
    if _our_two_level_overcall(ctx):
        return None                       # a natural 2m: DELAYED_MINOR
    their = strain_of(opening)
    if p == '2NT':
        low = [s for s in SUITS if s != their][:2]
        return (low[0], low[1])
    if p == f"2{their}" and their in SUITS:
        if their in MINORS:
            return ('H', 'S')
        return ('S' if their == 'H' else 'H', None)
    return None
