from __future__ import annotations
from card import Card, SUITS, STRAINS, RANKS, RANK_VALUE, parse_bid, bid_index
from itertools import combinations, islice
from math import comb
import re
from game import legal_plays, resolve_trick, AuctionState, PARTNERSHIP, PARTNERS, PLAYERS
import gib
from bridge.rulesets import BELT, BELTED

_AI_TAG = '__ai__'

# All 13 card values, highest first
_ALL_VALUES = sorted(RANK_VALUE.values(), reverse=True)



# ── Second-Highest Hand Valuation & AI Bidding ────────────────────────────────

_HCP = {'A': 4, 'K': 3, 'Q': 2, 'J': 1}


def hcp(hand: list[Card]) -> int:
    """Standard Milton Work high-card points (A=4, K=3, Q=2, J=1).

    Not what the AI bids on — `eval_hand_sh` is, because honours are worth much
    less when the second-highest card wins. It is shown to the human purely as
    a familiar reference point, the way the other bridge clients do.
    """
    return sum(_HCP.get(c.rank, 0) for c in hand)


#: Tricks per card, fitted to double dummy results over 100 deals -- see
#: research/hand_value.py and "Hand evaluation and bidding research" in docs/BIDDING.md.
#: Out-of-sample R^2 0.740 (5-fold grouped by deal), mean error 1.05 tricks.
#:
#: The ace is NOT an honour in this variant. The highest card of the winning suit
#: always loses, so an ace can never win a contested trick; it is worth about a
#: ten. Kings and queens carry the hand. Low cards are an outright liability.
TRUMP_CARD = 1.025

#: Extra tricks credited for each trump past the fourth in ONE hand, on top of
#: TRUMP_CARD. This is the UMD card's own length-point rule ("add 1 point for
#: each additional card in a 4+ card suit") priced in tricks.
#:
#: IT IS NOT A PREDICTION FIX, and should not be described as one. Measured
#: over 2378 solved cases, per-hand length is already priced correctly: the
#: residual is +0.06 tricks at six cards (t = +0.59) and -0.04 at seven
#: (t = -0.23). The genuine bias is on COMBINED partnership length -- 7 trumps
#: too low by 0.33 (t = +5.56), 8 trumps by 0.45 (t = +6.33), 11 trumps too
#: HIGH by 1.06 (t = -2.69) -- which a bidder cannot see at the table.
#:
#: What this constant buys is a competitive edge: it wins contested boards by
#: outbidding. Head to head +5.8 per board (t = +2.40), stable across a
#: split-half check (+6.0 odd, +5.7 even). The cost is contract discipline,
#: so it is shipped at the CONSERVATIVE end of a plateau that ran to +14.3:
#:
#:                      3-level+   5-level+   made   self-play score
#:     0.00 (before)        63          1      67%        +57.1
#:     0.25 (shipped)       91          4      65%        +56.3
#:     0.50                117         10      63%        +55.9
#:     0.75  ...           +14.3 head to head, and worse on every line above
#:
#: Raising it further trades more accuracy for more aggression. Don't, without
#: new evidence -- and note that the self-play column falls the whole way, so
#: this is an edge against a timid opponent rather than a better evaluation.
LENGTH_BONUS = 0.25
LENGTH_BONUS_FROM = 4
HONOUR_VALUE = {
    'K': 0.281, 'Q': 0.281,
    'A': 0.117, '10': 0.117, '9': 0.117,
    'J': -0.094, '8': -0.094, '7': -0.094, '6': -0.094, '5': -0.094,
    '4': -0.199, '3': -0.199, '2': -0.199,
}


def eval_hand_sh(hand: list[Card]) -> dict:
    """Values a hand in EXPECTED TRICKS, fitted to solved double dummy results.

    Split in two, because a card's worth depends on whether its suit is trump:

    - `honour_pts` is suit-independent -- what the hand's ranks are worth wherever
      the contract lands.
    - `suit_pts[s]` is what this hand contributes with `s` as trump: `honour_pts`
      plus 1.025 per card held in `s`, plus `LENGTH_BONUS` for each card past the
      fourth. Trump length dominates everything else; one trump card is worth
      roughly three queens. See LENGTH_BONUS for why the extra term exists and
      why it is NOT a prediction correction.

    The fit is additive over cards, so a partnership's expected tricks in a suit is
    just `mine['suit_pts'][s] + partner['suit_pts'][s]`. The bidding thresholds
    below are expressed in that unit -- tricks, not invented points.

    `total_pts` is the hand's value in its own best trump suit, kept under the old
    name because the tests (and the TypeScript port) read it.

    This replaces a hand-written evaluation that ranked A-K-Q highest and measured
    r = -0.035 (R^2 = 0.001) against actual tricks -- no predictive power at all.
    """
    groups: dict[str, list[Card]] = {s: [] for s in SUITS}
    for c in hand:
        groups[c.suit].append(c)

    honour_pts = sum(HONOUR_VALUE.get(c.rank, 0.0) for c in hand)

    def _trump_value(count: int) -> float:
        return (TRUMP_CARD * count
                + LENGTH_BONUS * max(0, count - LENGTH_BONUS_FROM))

    suit_pts = {s: honour_pts + _trump_value(len(cards))
                for s, cards in groups.items()}

    lengths = sorted([len(cards) for cards in groups.values()], reverse=True)
    is_balanced = lengths in ([4, 3, 3, 3], [4, 4, 3, 2], [5, 3, 3, 2])

    return {
        'honour_pts': honour_pts,
        'suit_pts': suit_pts,
        'total_pts': max(suit_pts.values()),
        'groups': groups,
        'lengths': lengths,
        'is_balanced': is_balanced,
    }


# ── Bidding thresholds (fitted) ───────────────────────────────────────────────
# Every threshold is in EXPECTED TRICKS -- the unit eval_hand_sh returns -- so each
# can be compared directly against solved double dummy results. See
# research/hand_value.py and "Hand evaluation and bidding research" in docs/BIDDING.md.
#
#   * Notrump is never the right strain (it won 7 of 600 solved comparisons), so
#     this AI never bids it. A finding, not a simplification.
#   * Undoubled overtricks score exactly what contracted tricks score, so
#     underbidding is nearly free and overbidding costs 50-100 a trick.
#   * Game is rare and lives in the majors: 4M makeable 21%, 5m 12%, 3NT 10%.

# 9.5 was right while a trump card was worth a flat 1.025. `LENGTH_BONUS` adds
# up to ~1.5 tricks to a long-suit partnership's combined count, so the same
# threshold started firing on hands with no game values at all -- a 7-card suit
# with SIX points bid 4S and went three down. Moving it to 10.0 absorbs the
# inflation: head to head against 9.5 it is -0.0 (t = -0.04, 8 deals), while
# game contracts fall 27 -> 20, the make rate rises 65% -> 66%, and the
# declaring-side score recovers +56.3 -> +57.2 (above the +57.1 it had before
# the bonus). The older note that 9.5 beat 10.0 (+77.4 against +73.0) was
# measured WITHOUT the length bonus and no longer applies.
GAME_TRICKS = 10.0
PARTSCORE_LEVEL = 2
OPEN_TRICKS = 4.5
OPEN_SUIT_LENGTH = 5
SUPPORT_LENGTH = 3
OVERCALL_TRICKS = 4.5

#: Minimum points to overcall at all. The trick-count threshold alone is met by
#: a five-card suit holding nothing at all (length is worth ~1.15 tricks a card
#: here), which produced overcalls on 3 points -- something no bridge player
#: would make, and a good way to get doubled. The guide asks for more to come in
#: higher, so the enforced floors are OVERCALL_POINTS_1 / OVERCALL_POINTS_2
#: below; this is the lower of the two, kept as the "can I compete at all" gate.
OVERCALL_POINTS = 8
PREEMPT_LENGTH = 6
# The pre-empt gate used to be a trick ceiling (5.5). It is now the card's
# points band, PREEMPT_POINTS_LOW..PREEMPT_POINTS_HIGH below, which is both
# the guide's own test and what the alert quotes.

# ── A 2/1-shaped structure ────────────────────────────────────────────────────
# A new suit at the TWO level shows real values and asks partner to describe
# again; a jump raise shows support with extra; a simple raise is limited. That
# is the recognisable skeleton of a natural 2/1 system.
#
# TWO THINGS ARE DELIBERATELY NOT BORROWED FROM REAL 2/1, both measured:
#
# 1. It is forcing for ONE ROUND, not to game. Standard 2/1 is game-forcing
#    because in real bridge game is usually the right contract. Here 4M is
#    makeable 21% of the time and twelve tricks 1.3%, so committing to game
#    loses: driving to game measured -14 to -20 points per board.
#
# 2. The promises are DIFFERENTIATED BUT CONSERVATIVE. What partner actually
#    holds was measured -- opened 4.66, 2/1 5.66, simple raise 3.56, jump raise
#    4.67 at the 10th percentile -- and feeding those true values in scored -16.0
#    (t = -2.55) against a flat 4.5. Accurate promises bid WORSE, because the loss
#    function is asymmetric: with +/-1.14 tricks of estimate error, bidding at
#    true capability overshoots half the time, and overshooting is punished while
#    undershooting is nearly free. Shifting every promise down 1.5 keeps the
#    differentiation while restoring the conservatism, and costs only -0.5 points
#    (t = -0.09). Do not "correct" these upward to their measured values.
PROMISE_SHIFT = 1.5
PROMISE_OPENED = 4.66 - PROMISE_SHIFT
PROMISE_RESPONDED_1 = 4.39 - PROMISE_SHIFT
PROMISE_TWO_OVER_ONE = 5.66 - PROMISE_SHIFT
PROMISE_RAISED = 3.56 - PROMISE_SHIFT
PROMISE_JUMP_RAISED = 4.67 - PROMISE_SHIFT
#: A takeout double promises 3+ cards in every suit but theirs, which is the same
#: support a simple raise shows -- so it is valued the same. Advancing a double is
#: FORCED, so it promises less than a freely-chosen response: same value again.
PROMISE_DOUBLED = 3.56 - PROMISE_SHIFT
PROMISE_ADVANCED = 3.56 - PROMISE_SHIFT
#: A cuebid shows 11+ points with support -- more than a simple raise, so it is
#: valued like a jump raise. It says nothing whatever about the suit it names.
PROMISE_CUEBID = 4.67 - PROMISE_SHIFT

#: Own threshold to make a 2/1 (new suit at the two level) rather than a 1-level
#: response: it commits the partnership to another round, so it needs values.
TWO_OVER_ONE_TRICKS = 5.6

#: Minimum high-card points for a two-over-one. The trick threshold alone is met
#: by a six-card suit holding nothing (length is ~1.15 tricks a card here), which
#: produced "two-over-one" on 8 points -- not a hand any bridge player would call
#: game-forcing, and the bid says otherwise to partner.
TWO_OVER_ONE_POINTS = 12

#: A FREE BID: partner opened, an opponent overcalled, and this hand has a long
#: suit of its own. Not a two-over-one -- the overcall took away the one-level
#: response, so a two-level call here shows a SUIT, not game values. Without it
#: the suit had nowhere to go and the hand passed: board 2's North passed on
#: eight diamonds, and one hand in the dataset passed on nine and 16 points.
#: Measured head to head at 6+/8+: +3.6 per board, t = +2.36, 14 deals moved.
#: Swept: 5+/6+ gave +3.5 (t = +1.94), 6+/6+ +3.4 (t = +2.23), 7+/6+ only +0.3.
FREE_BID_LENGTH = 6
FREE_BID_POINTS = 8
#: What partner's PRE-EMPT promises towards a free bid of mine: a weak two or
#: a three-level opening is 6-10 points, most of them in its own suit, so it
#: promises far less in mine than an opening does. Read as an opening, 3C (3S)
#: 4H went to game on six hearts and a singleton club (training deal 315, the
#: user's item 11, 2026-11-01). Valued as a raise (PROMISE_RAISED). 10,000
#: fresh deals: +0.26 a board, t = +3.46, 247 auctions changed (115 better,
#: 84 worse); 1.0 gave +0.26 (t = +3.12), 0.0 +0.23 (t = +2.61).
PROMISE_PREEMPT = 3.56 - PROMISE_SHIFT

#: Own threshold to jump-raise instead of raising simply.
JUMP_RAISE_TRICKS = 6.2

# Every decision below returns (call, explanation). The explanation is what the
# table sees when it alerts a robot's bid, so it is written for a player: what
# the bid shows, and the number behind it. `ai_bid` keeps returning a bare call
# so nothing that only wants the decision has to care.


def _bids_by(seat: str, auction: AuctionState, raw: bool = False) -> list:
    """(level, strain) for each real bid `seat` has made, in order. With
    gib.ARTIFICIAL_READ (and not `raw`), an artificial bid counts as the one suit
    it shows (a transfer, Drury, a cuebid raise) or not at all (Michaels,
    Cappelletti's 2♣/2♦, a relay): `_reads_as`."""
    if raw or not gib.ARTIFICIAL_READ:
        return [parse_bid(call) for who, call in auction.calls
                if who == seat and parse_bid(call)]
    out = []
    for i, (who, call) in enumerate(auction.calls):
        bid = parse_bid(call)
        if who == seat and bid:
            s = _reads_as(auction.calls, i)
            if s:
                out.append((bid[0], s))
    return out


def _reads_as(calls: list, i: int) -> str | None:
    """The strain bid i shows: its own, the one suit an artificial bid shows,
    or None for an artificial bid showing no single suit. Read from the
    auction alone, the same for either side."""
    who, call = calls[i]
    bid = parse_bid(call)
    if not bid:
        return None
    s = bid[1]
    if not gib.ARTIFICIAL_READ:
        return s
    side = (who, PARTNERS[who])
    shows = _call_shows(calls, i)
    if shows:
        if s in shows:
            return s
        opening = next((c for w, c in calls[:i] if c != 'Pass'), None)
        if len(shows) == 1 and opening and opening[0] == '1' and call == f"2{opening[1:]}":
            return None                     # Michaels over a major: and a minor
        return next(iter(shows)) if len(shows) == 1 else None
    ours = [(w, c) for w, c in calls[:i] if w in side and c != 'Pass']
    theirs = [k for k, (w, c) in enumerate(calls[:i]) if w not in side and c != 'Pass']
    seq = [c for _, c in ours] + [call]
    if not theirs:
        # Uncontested so far: the system's own reading (transfers, Stayman,
        # Jacoby 2NT, splinters, the strong 2♣ and its 2♦, fourth suit).
        shown = gib.shown_suit(seq, len(seq) - 1)
        return shown or ('NT' if s == 'NT' else None)
    if s == 'NT':
        return s
    our_first = next((k for k, (w, c) in enumerate(calls[:i]) if w in side and c != 'Pass'), i)
    first = calls[theirs[0]] if theirs[0] < our_first else None
    if first and first[1] == '1NT':
        # Their 1NT opening: Cappelletti's 2♣ and the 2♦ relay show no
        # suit; over our penalty double, systems are on.
        if not ours and call == '2C' and gib.OVER_1NT_2C:
            return None
        if ours == [(PARTNERS[who], '2C')] and call == '2D':
            return None
        if ours and ours[0][1] == 'X' and len(theirs) == 1 and gib.NT_X_SYSTEMS:
            shown = gib.shown_suit(['1NT'] + seq[1:], len(seq) - 1)
            return shown
    # A bid of a suit they showed first: a cuebid, showing support for
    # partner's suit, or no suit of its own.
    named = next((k for k in theirs if _reads_as(calls, k) == s
                  or (s in _call_shows(calls, k)
                      and not (gib.DOUBLE_SHOWN_NATURAL and calls[k][1] == 'X'))), None)
    if named is not None and not any(_reads_as(calls, k) == s or s in _call_shows(calls, k)
                                     for k, (w, c) in enumerate(calls[:named])
                                     if w in side and c != 'Pass'):
        p_suits = [_reads_as(calls, k) for k, (w, c) in enumerate(calls[:i])
                   if w == PARTNERS[who] and parse_bid(c)]
        p_suits = [x for x in p_suits if x in SUITS and x != s]
        opened_minor = (named == theirs[0] and calls[named][1] in ('1C', '1D'))
        # A cue shows partner's suit; with no suit from partner, or of their
        # one-level minor opening (often short), it stays natural.
        return p_suits[0] if p_suits and not opened_minor else s
    return s


def _doubled_by(seat: str, auction: AuctionState) -> bool:
    """Has `seat` made a takeout double? `_bids_by` cannot see one -- 'X' does not
    parse as a bid -- so every branch that cares has to ask separately."""
    return any(who == seat and call == 'X' for who, call in auction.calls)


def _their_suit(player: str, auction: AuctionState) -> str | None:
    """The strain the opponents most recently named."""
    partner = PARTNERS[player]
    for who, call in reversed(auction.calls):
        parsed = parse_bid(call)
        if parsed and who not in (player, partner):
            return parsed[1]
    return None


def _first_namer(auction: AuctionState, strain: str) -> str | None:
    """Who put `strain` on the table first. Raising is defined by order of the
    whole auction, not by each seat's own list: partner's FIRST bid can be a raise
    of a suit this hand opened, and reading that as a two-over-one both overstates
    what they hold and mislabels it in the alert."""
    for k, (who, call) in enumerate(auction.calls):
        parsed = parse_bid(call)
        if parsed and _reads_as(auction.calls, k) == strain:
            return who
    return None


def _is_cuebid(player: str, auction: AuctionState, strain: str) -> bool:
    """Did our side name `strain` only after the opponents had already bid it?

    A bid in a suit the opponents introduced is not a suit bid. Reading it as one
    is the classic way a half-implemented cuebid goes wrong: partner "supports"
    the opponents' suit and the pair plays in it.
    """
    namer = _first_namer(auction, strain)
    return (namer is not None and namer not in (player, PARTNERS[player])
            and not gib.our_suit_after_artificial(player, auction, strain))


def _partner_promise(player: str, partner: str, auction: AuctionState,
                     strain: str) -> float:
    """What partner has promised in `strain`, read off what they actually bid.

    A flat constant here is what made the old auction uninformative: nothing
    partner did changed what you assumed about them.
    """
    mine = _bids_by(player, auction)
    theirs = _bids_by(partner, auction)
    if not theirs:
        # A double is not a bid, but it is a promise: 3+ cards in every suit but
        # theirs. Without this the doubler's partner is read as having said
        # nothing at all.
        return PROMISE_DOUBLED if _doubled_by(partner, auction) else PROMISE_OPENED

    # Partner bidding over MY double is an advance -- forced, so weak. Reading it
    # as an opening (which the `opened` test below would) overstates it badly.
    if _doubled_by(player, auction) and not mine:
        return PROMISE_ADVANCED

    named_here = [b for b in theirs if b[1] == strain]
    if not named_here:
        return PROMISE_RESPONDED_1

    introduced_level = named_here[0][0]
    opened = (not mine) or theirs[0][0] <= mine[0][0]

    if _first_namer(auction, strain) == player:
        # partner is supporting a suit this hand named first
        return PROMISE_JUMP_RAISED if introduced_level >= 3 else PROMISE_RAISED
    if opened and theirs[0][1] == strain:
        return PROMISE_OPENED
    return PROMISE_TWO_OVER_ONE if introduced_level >= 2 else PROMISE_RESPONDED_1


def _is_two_over_one(responder_suit: str, opener_suit: str) -> bool:
    """Is a two-level bid of `responder_suit` over `opener_suit` a real 2/1?

    Only when responder's suit ranks BELOW opener's -- that is what forces it to
    the two level in the first place. A higher-ranking suit is available at the
    one level, so bidding it at the two is a jump shift: a different call, with a
    different meaning, costing a level of room. `SUITS` runs low to high.
    """
    if responder_suit not in SUITS or opener_suit not in SUITS:
        return False
    return SUITS.index(responder_suit) < SUITS.index(opener_suit)


def _game_call(strain: str, legal: list[str]) -> str | None:
    """The game worth bidding in `strain`, if one is still legal.

    Four of a major and nothing else. Five of a minor needs eleven tricks
    (makeable 12%); 3NT needs nine (10%) and notrump loses to the suit fit even
    where it makes. A minor fit plays a partscore.
    """
    if strain in ('H', 'S'):
        call = f"4{strain}"
        return call if call in legal else None
    return None


#: This system has no slam bidding, so it never raises partner's game while
#: that game is still the highest bid: it used to read a count over eleven
#: tricks as room to go on, and opener's 5♠ over partner's 4♠ went down (the
#: user's training deal, 2026-10-28; +0.36 a board, t = +6.0). Bidding on
#: over THEIR bid is untouched: capping that too measured -0.47, t = -3.50.
PARTNERS_GAME_STANDS = True


def _game_level(strain: str) -> int:
    return 4 if strain in ('H', 'S') else 3 if strain == 'NT' else 5


def _cheapest(strain: str, level: int, legal: list[str]) -> str | None:
    """The cheapest legal bid in `strain` at or above `level`."""
    for lvl in range(level, 8):
        call = f"{lvl}{strain}"
        if call in legal:
            return call
    return None


SUIT_WORD = {'S': 'spades', 'H': 'hearts', 'D': 'diamonds', 'C': 'clubs'}
SUIT_SYM = {'S': '\u2660', 'H': '\u2665', 'D': '\u2666', 'C': '\u2663'}

# Points are counted the UMD way: high cards plus LENGTH POINTS (one per card
# past the fourth in any suit), minus one for a flat 4-3-3-3. That method, not
# raw HCP, is the currency the system card's thresholds are written in -- and it
# is also much closer to what actually wins tricks here, where a trump card is
# worth about a trick (TRUMP_CARD). Counting the guide's way moved this AI's median
# opening from 11 raw HCP to exactly 12 guide points: the system was never as
# light as raw HCP made it look.
#
# The floors below ARE enforced, so an alert quoting them tells the truth, and
# they are the card's own numbers -- including the opening.
#
# THAT TOOK TWO MEASUREMENTS, and the first one was wrong. Scored from the
# DECLARING side (`harness.run`, the metric this project has used throughout),
# the card's 12+ opening looked catastrophic: -11.6 per board, t = -3.34. That
# metric grades whoever buys the contract, so a passed-out board scores 0 for
# it, and a tighter opening floor passes more boards out -- 35 against 10. It
# was counting caution as failure. Seated head to head instead (variant at N/S
# against the shipped AI at E/W, then the seats swapped, scored from the
# variant's own side) the card's floor costs -0.2, t = -0.14: nothing.
# So the opening is the card's 12+, not a house number.
OPEN_POINTS = 12
OVERCALL_POINTS_1 = 8          # guide: 1-level overcall, 8+ points, 5+ cards
OVERCALL_POINTS_2 = 10         # guide: 2-level overcall, 10+ points, 5+ cards
PREEMPT_POINTS_LOW = 6         # guide: weak two/three, 6-10 points
PREEMPT_POINTS_HIGH = 11
PREEMPT_LENGTH_3 = 7           # guide: 3-level preempt needs 7+ cards
# No pre-empt in FOURTH seat: after three passes there is nobody left to
# obstruct, and a weak hand can simply pass the board out. A two-level opening
# there shows a sound hand instead -- 11-15 points and a six-card suit -- as in
# standard bridge. A user caught North opening a weak 2S after three passes.
# Head to head over 289 deals x 4 dealers: +0.22 per board (t = +1.07, 13
# contracts moved) against the weak two; merely dropping the pre-empt was
# -0.06 (t = -0.95, 3 moved). Rare, so neither is detectable; it is the card.
FOURTH_TWO_POINTS_LOW = 11
FOURTH_TWO_POINTS_HIGH = 16

# Takeout doubles, from the guide's table. A double says "I have an opening hand
# but no suit long enough to name -- pick one". It is the only call that lets a
# strong flat hand compete, and without it this AI passed the whole class out.
TAKEOUT_POINTS_1 = 12          # guide: X over a 1-level opening
TAKEOUT_POINTS_2 = 14          # guide: X over a 2-level opening
TAKEOUT_MAX_THEIRS = 2         # guide: 2 or fewer cards in their suit
TAKEOUT_MIN_ELSEWHERE = 3      # guide: 3-4 cards in every other suit
ADVANCE_JUMP_POINTS = 8        # guide: 0-7 cheapest, 8-12 a level higher
#: Partner's takeout double of a three-level preempt (3♥ X P, or 3♥ P P X P):
#: the cheapest answer, 3♠, is made on nothing, so a hand with values and a
#: five-card major bids game itself. Championship advancers with a five-card
#: unbid major and 8-10 HCP bid 4M 16 times in 19, 3M never. ADVANCE_GAME_POINTS
#: is in `_points` (HCP + length); None turns it off.
ADVANCE_GAME_POINTS = 9
ADVANCE_GAME_LEN = 5
#: The answer to partner's takeout double never names a suit they bid, only
#: the last strain they named was left out, so after 1♠ P 1NT X P the
#: advancer bid 2♠, the opener's own suit, and was doubled (the user's rule,
#: 2026-11-10: partner never bids the opponents' suit).
ADVANCE_NOT_THEIRS = True
#: ...and the game answer (`_advance_game`) neither: 2♥ P 3♦ X P bid 4♥ on
#: five hearts (the review of PR #68; the user's rule, 2026-11-11).
ADVANCE_GAME_NOT_THEIRS = True
#: Leave partner's takeout double in when the only answer is at the five
#: level and I have no long suit (the user's board, 2026-12-08: 4♦ X P with
#: ♠976 ♥54 ♦AT7 ♣T9874, 4 HCP, bid 5♣ and went five down doubled; 4♦
#: doubled was two down). The answer at five needs ADVANCE_FIVE_LEN cards in
#: the suit, or fewer than ADVANCE_FIVE_THEIRS cards in their suit.
ADVANCE_FIVE_PASS = True
ADVANCE_FIVE_LEN = 6
ADVANCE_FIVE_THEIRS = 0
ADVANCE_FIVE_ALERT = "Penalty pass: no long suit to bid at the five level."

# The guide's opener-rebid tiers. Partner passing has already denied a response,
# so these decide whether to speak again at all, not how high to go.
REBID_MINIMUM = 12             # guide: 12-15 is a minimum rebid
# The card's 16-17 'extra values' tier has no separate constant because the
# CALL cannot show it: the level is capped either way, so both tiers make the
# same bid and the alert quotes the 12+ floor rather than leaking strength.
REBID_LENGTH = 6               # extra length is its own reason to bid again
#: From this level up a lone rebid needs the sixth card whatever the points,
#: so it shows six (the user's rule, 2026-10-28: no 3♠ on five after a jump
#: overcall; +0.27 a board, t = +3.8). None: five cards and 12+ points
#: rebid at any level. 2 (the user's rule, 2026-11-04): every lone rebid of my
#: own suit shows six. 20,000 fresh deals: +0.50 a board, t = +5.1 (BIDDING.md).
REBID_ALONE_SIX_FROM = 2
#: From the three level up a lone rebid also needs a seventh card or 16+ HCP
#: (2026-11-22, the gap survey: the six-card three-level rebid was a call
#: the system made with nothing more to say, 1S (2C) P (2S) 3S went for
#: 4S doubled). Fresh deals, head to head (3 x 3,000): +0.53 / +0.20 /
#: +0.37 a board. None: six cards rebid at any level, as before.
REBID_ALONE_THREE: tuple | None = (7, 16)

# The cuebid -- advancer bidding the OPPONENTS' suit to show a good raise of
# partner's overcall -- has no threshold constant because the AI does not make the
# call. The card's 11+ points with 3+ support was implemented and measured at
# -4.1 per board head to head (t = -2.66); see `_response`. `_is_cuebid` still
# READS one.

# The guide's raise tiers, which the alerts quote. JUMP_RAISE_POINTS is enforced
# as well as printed, and costs nothing: the trick threshold beside it already
# implied 10+ points, so adding it changed 0 of 299 deals. RAISE_POINTS is the
# floor a simple raise states; a simple raise is not upper-bounded here, so the
# alert says "6+" and not the card's "6-9", which would be false above nine.
RAISE_POINTS = 6
JUMP_RAISE_POINTS = 10
RESPONSE_POINTS_SHOWN = 6


def _points(groups: dict) -> int:
    """The guide's point count: high cards + length points, -1 if 4-3-3-3.

    Length points are one per card past the fourth in a suit, so a five-card suit
    is worth one and a six-card suit two. Every threshold in this module and
    every alert it writes is denominated in this count.
    """
    hcp = sum(_HCP.get(card.rank, 0)
              for cards in groups.values() for card in cards)
    length = sum(max(0, len(cards) - 4) for cards in groups.values())
    shape = sorted((len(cards) for cards in groups.values()), reverse=True)
    flat = -1 if shape == [4, 3, 3, 3] else 0
    return hcp + length + flat


def _dist_points(groups: dict, trump: str) -> int:
    """Shortness points, valid ONLY opposite a known fit -- the guide's rule.

    Void 5, singleton 3, doubleton 1, counted outside the trump suit.
    """
    bonus = {0: 5, 1: 3, 2: 1}
    return sum(bonus.get(len(cards), 0)
               for suit, cards in groups.items() if suit != trump)


#: Shortness once a fit is agreed (the user's call, 2026-10-23). The
#: evaluation adds up cards, so it cannot see a short side suit; on the
#: screened 9+ card fits of research/data/dd_slam_screen.jsonl a 9-card major
#: fit makes ten tricks 21% of the time with no singleton or void in either
#: hand, 46% with a singleton and 73% with a void. So a void adds enough to
#: bid game (and, being added to the count, lifts `_place`'s ceiling with it:
#: worth +0.9 a board over valuing the void at exactly game, by competing a
#: level higher) and a singleton adds a trick. Only the hand's shortest side
#: suit counts, and only with SUPPORT_LENGTH+ trumps. See BIDDING.md.
SHORT_VOID_TRICKS = 5.0
SHORT_SINGLETON_TRICKS = 1.0


def _with_shortness(combined: float, groups: dict, trump: str) -> float:
    """The partnership count in `trump` once this hand's short suit is seen."""
    if len(groups[trump]) < SUPPORT_LENGTH:
        return combined
    shortest = min(len(cards) for suit, cards in groups.items() if suit != trump)
    return combined + {0: SHORT_VOID_TRICKS, 1: SHORT_SINGLETON_TRICKS}.get(shortest, 0.0)


def _contest_alert(player: str, auction: AuctionState, call: str, why: str) -> str:
    """Our agreed suit bid while they hold the contract is the call GIB's Law
    of Total Tricks makes in the same auction, so it carries that alert: the
    alert depends only on the auction and the call, never on which branch
    (or how much shortness) produced it."""
    hb = auction.highest_bid
    s = parse_bid(call)[1] if parse_bid(call) else None
    if (not gib.LOTT or hb is None or s not in SUITS or auction.doubled != 'None'
            or PARTNERSHIP[hb[2]] == PARTNERSHIP[player]):
        return why
    mine = any(strain == s for _, strain in _bids_by(player, auction, raw=True))
    if not mine and gib.support_x_raise(auction.calls, player, s):
        return gib.support_x_raise_alert(s)
    alert = gib.LOTT_ALERT if mine else gib._raise_alert(s, gib.LOTT_ALERT)
    return gib._name_the_suit(call, alert)


def _place(strain: str, combined: float, legal: list[str], held: int) -> tuple:
    """Put the contract in `strain` no higher than the count supports.

    The floor is always PARTSCORE_LEVEL, never partner's level: letting the floor
    follow the auction upward is what made an earlier 2/1 attempt escalate, with
    2-level contracts collapsing from 211 to 125 and the score dropping 14 points.
    """
    if combined >= GAME_TRICKS:
        game = _game_call(strain, legal)
        if game:
            return game, f"{SUPPORT_LENGTH}+ {SUIT_SYM[strain]} support, game values."
    ceiling = max(1, int(combined) - 6)
    call = _cheapest(strain, PARTSCORE_LEVEL, legal)
    # A SIMPLE RAISE at the partscore level is never vetoed by the ceiling.
    # Showing three-card support is the most routine bid in bridge, and partner
    # cannot read a fit out of a pass. It was being suppressed because the
    # ceiling is computed from a deliberately conservative partner promise: on
    # board 146 South held four-card support and 10 points opposite an opening,
    # scored the partnership at 7.63 against a true 10.57, and passed.
    # Head to head this is +4.0 per board (t = +2.19, 42 of 300 deals moved).
    # It does NOT reopen the escalation that `_place`'s floor guards against:
    # `max(ceiling, PARTSCORE_LEVEL)` admits level 2 and nothing higher, so a
    # 3-level call still has to clear the ceiling on its own.
    if call and parse_bid(call)[0] <= max(ceiling, PARTSCORE_LEVEL):
        return call, (f"{SUPPORT_LENGTH}+ {SUIT_SYM[strain]} support, limited.")
    return 'Pass', "No extra values."


def _one_level_opening_alert(suit: str) -> str:
    """What a one-level opening SHOWS, which must not depend on the hand.

    A major promises five. A minor is opened on five cards or as the better
    minor on three or four, and the alert used to say which ("5+", "4+" or
    "3+ ... No five-card major") -- telling the table the hand's exact minor
    lengths. Every 1m opening shows the same thing: 3+.
    """
    shown = OPEN_SUIT_LENGTH if suit in ('H', 'S') else 3
    return f"{shown}+ {SUIT_SYM[suit]}, {OPEN_POINTS}+ points."


def _opening_bid(ev: dict, groups: dict, best_suit: str, best_len: int,
                 legal: list[str], fourth_seat: bool = False) -> tuple:
    """Open by showing length. Finding the fit is the whole job of the auction."""
    word = SUIT_WORD.get(best_suit, best_suit)
    pts = _points(groups)
    strong = ev['total_pts'] >= OPEN_TRICKS and pts >= OPEN_POINTS
    if (fourth_seat and FOURTH_TWO_POINTS_LOW <= pts < FOURTH_TWO_POINTS_HIGH
            and best_len >= PREEMPT_LENGTH and f"2{best_suit}" in legal):
        return f"2{best_suit}", (
            f"{PREEMPT_LENGTH}+ {SUIT_SYM[best_suit]}, "
            f"{FOURTH_TWO_POINTS_LOW}-{FOURTH_TWO_POINTS_HIGH - 1} points. "
            f"Fourth seat.")
    if strong and best_len >= OPEN_SUIT_LENGTH:
        if f"1{best_suit}" in legal:
            return f"1{best_suit}", _one_level_opening_alert(best_suit)

    # Pre-empts, at the card's lengths: six cards at the two level, seven at the
    # three. Too weak to open at the one level; bidding anyway steals their room.
    if PREEMPT_POINTS_LOW <= pts < PREEMPT_POINTS_HIGH and not fourth_seat:
        if best_len >= PREEMPT_LENGTH_3 and f"3{best_suit}" in legal:
            return f"3{best_suit}", (
                f"{PREEMPT_LENGTH_3}+ {SUIT_SYM[best_suit]}, "
                f"{PREEMPT_POINTS_LOW}-10 points. Pre-emptive.")
        if best_len >= PREEMPT_LENGTH and f"2{best_suit}" in legal:
            return f"2{best_suit}", (
                f"{PREEMPT_LENGTH}+ {SUIT_SYM[best_suit]}, "
                f"{PREEMPT_POINTS_LOW}-10 points. Pre-emptive.")

    # No five-card suit: open the better minor exactly as the card has it --
    # the longer minor, 1C when both are three, 1D when both are four.
    if strong:
        clubs, diamonds = len(groups['C']), len(groups['D'])
        if clubs >= 3 or diamonds >= 3:
            suit = 'C' if clubs > diamonds or (clubs == diamonds == 3) else 'D'
            if f"1{suit}" in legal:
                return f"1{suit}", _one_level_opening_alert(suit)
    if pts < OPEN_POINTS:
        return 'Pass', f"Fewer than {OPEN_POINTS} points."
    return 'Pass', "No suit worth opening."


def _takeout_double(player: str, auction: AuctionState, groups: dict,
                    pts: int, legal: list[str]) -> tuple | None:
    """The guide's takeout double, or None if this hand does not qualify.

    12+ points over a one-level opening and 14+ over a two-level one, at most two
    cards in their suit, and at least three in every other suit. The shape test
    is the point of the call: it says "no suit of my own, but I can play any of
    the others", which is exactly the hand that otherwise has nothing to bid.
    """
    if 'X' not in legal:
        return None
    theirs = _their_suit(player, auction)
    if theirs is None or theirs not in SUITS:
        return None
    if len(groups[theirs]) > TAKEOUT_MAX_THEIRS:
        return None
    if any(len(groups[s]) < TAKEOUT_MIN_ELSEWHERE for s in SUITS if s != theirs):
        return None
    their_level = max((parse_bid(c)[0] for who, c in auction.calls
                       if parse_bid(c) and who not in (player, PARTNERS[player])),
                      default=1)
    need = TAKEOUT_POINTS_1 if their_level <= 1 else TAKEOUT_POINTS_2
    if pts < need:
        return None
    return 'X', (f"{need}+ points, {TAKEOUT_MAX_THEIRS} or fewer "
                 f"{SUIT_SYM[theirs]}. Takeout: bid your best suit.")


def _advance_double(player: str, partner: str, auction: AuctionState, ev: dict,
                    groups: dict, legal: list[str]) -> tuple:
    """Partner doubled and it is my call: name my longest suit, not theirs.

    The double asked a question, so passing is not an answer -- it converts the
    double to a penalty double, which is never what it meant here. The level says
    how much I hold: cheapest on 0-7, one higher on 8+.
    """
    theirs = _their_suit(player, auction)
    pts = _points(groups)
    candidates = [s for s in SUITS if s != theirs]
    named: set = set()
    if ADVANCE_NOT_THEIRS:
        named = {parse_bid(c)[1] for who, c in auction.calls
                 if parse_bid(c) and who not in (player, partner)}
        candidates = [s for s in candidates if s not in named] or candidates
    best = max(candidates, key=lambda s: (len(groups[s]), ev['suit_pts'][s],
                                          SUITS.index(s)))
    combined = ev['suit_pts'][best] + PROMISE_DOUBLED
    ceiling = max(1, int(combined) - 6)
    start = 1 + (1 if pts >= ADVANCE_JUMP_POINTS else 0)
    cheapest = _cheapest(best, 1, legal)

    def answer(call: str) -> str:
        # What the answer SHOWS: the longest suit other than theirs, and 8+ only
        # when it jumps. A non-jump is made on any strength (over 1S, 2H is the
        # cheapest heart bid for 3 points and for 12), and the suit may be
        # three cards long. This alert used to quote the hand's actual length
        # and point band, i.e. read the advancer's cards out to the table.
        sym = SUIT_SYM[parse_bid(call)[1]]
        if call != cheapest:
            return f"{ADVANCE_JUMP_POINTS}+ points, longest suit, {sym}. Answering the double."
        return f"Longest suit other than theirs, {sym}. Answering the double."

    game = _advance_game(theirs, groups, pts, legal,
                         named if ADVANCE_GAME_NOT_THEIRS else frozenset())
    if game:
        return game
    if (ADVANCE_FIVE_PASS and cheapest and parse_bid(cheapest)[0] >= 5
            and len(groups[best]) < ADVANCE_FIVE_LEN and theirs in SUITS
            and len(groups[theirs]) >= ADVANCE_FIVE_THEIRS):
        return 'Pass', ADVANCE_FIVE_ALERT
    call = _cheapest(best, start, legal)
    if call and parse_bid(call)[0] <= max(ceiling, PARTSCORE_LEVEL):
        return call, answer(call)

    # The cheapest answer may sit above the usual ceiling -- over a weak two, the
    # only reply is at the three level. Answer anyway: partner ASKED, and leaving
    # a takeout double in converts it to a penalty double, a different call
    # entirely. Only a hand with nothing at all passes it out.
    call = cheapest
    if call and pts >= ADVANCE_JUMP_POINTS:
        return call, answer(call)
    # Answer it whatever the level. Passing a takeout double converts it to a
    # PENALTY double, which is a different call and a disaster when partner
    # meant takeout: on deal 212 it handed the opponents 2S doubled and making,
    # worth 570. Head to head, always answering is worth +2.1 (t = +1.65). The
    # declaring-side metric scored it -3.3, because a board where the OPPONENTS
    # blunder into a made doubled contract counts as a win for that metric.
    if call:
        return call, answer(call)
    return 'Pass', "No legal suit to answer the double."


def _advance_game(theirs: str | None, groups: dict, pts: int,
                  legal: list[str], named: set | frozenset = frozenset()) -> tuple | None:
    """Game in a major over partner's takeout double of a three-level bid.

    `named`: every strain they bid (`ADVANCE_NOT_THEIRS`), so 2♥ P 3♦ X P
    never answers 4♥ in opener's suit (the user's rule, 2026-11-11)."""
    if ADVANCE_GAME_POINTS is None or pts < ADVANCE_GAME_POINTS:
        return None
    majors = [s for s in ('S', 'H') if s != theirs and s not in named
              and len(groups[s]) >= ADVANCE_GAME_LEN]
    if not majors:
        return None
    m = max(majors, key=lambda s: (len(groups[s]), s == 'S'))
    # Only where the cheapest answer is the three level: game is then a call
    # of its own, not the only way to name the suit (3♠ X P: 4♥ is cheapest).
    if _cheapest(m, 1, legal) != f"3{m}" or f"4{m}" not in legal:
        return None
    return f"4{m}", (f"{ADVANCE_GAME_POINTS}+ points, {ADVANCE_GAME_LEN}+ "
                     f"{SUIT_SYM[m]}. Game over the double.")




def _rebid_alone(player: str, auction: AuctionState, ev: dict, groups: dict,
                 best_suit: str, best_len: int, legal: list[str]) -> tuple:
    """I have bid, partner has not. Repeat a long suit, or pass -- honestly.

    Before this branch existed such a hand fell through to the overcall code and
    re-bid its own suit under the alert "Overcall", which is the one thing it
    demonstrably is not. Partner's pass has denied values, so the bar to speak
    again is extra LENGTH (a sixth card) or extra strength, never just a wish to
    compete.
    """
    mine = _bids_by(player, auction)
    if gib.ARTIFICIAL_READ and (not mine or mine[0][1] not in SUITS):
        # My bids showed no suit of their own (Michaels, Cappelletti): read
        # as natural, 2♥ Michaels was a heart suit. Coming alive again is
        # gib.TWO_SUITER_ALONE's.
        return 'Pass', "Already described."
    my_first = mine[0][1]
    pts = _points(groups)
    held = len(groups[my_first])

    # Nothing has changed about this hand, so only real extra justifies a repeat.
    # The guide's minimum-rebid tier, and it measured best of the five bars
    # tried (+1.2 per board against never rebidding alone's -3.3).
    if held >= REBID_LENGTH or (pts >= REBID_MINIMUM and held >= OPEN_SUIT_LENGTH):
        combined = ev['suit_pts'][my_first] + PROMISE_RESPONDED_1
        ceiling = max(1, int(combined) - 6)
        call = _cheapest(my_first, PARTSCORE_LEVEL, legal)
        # The CEILING decides, not a hard clamp to the partscore. Clamping
        # here meant a lone rebid could never go above the two level, so once
        # the opponents competed to 2-something the hand was silenced whatever
        # it held: on board 106 North sat on eight clubs to the KQJ and a void,
        # its own estimate reading 11.37 tricks (ceiling 5), and passed -- while
        # 7C was available for +1440. Head to head +3.6, t = +2.92, 26 deals.
        # Capping at 3 as well measured identically (the ceiling never exceeds
        # 3 in practice), so the clamp buys nothing and is left out.
        level = parse_bid(call)[0] if call else 0
        long_only = REBID_ALONE_SIX_FROM and level >= REBID_ALONE_SIX_FROM
        if call and long_only and held < REBID_LENGTH:
            return 'Pass', "Partner has passed; not enough to bid again alone."
        if call and long_only and REBID_ALONE_THREE and level >= 3 \
                and held < REBID_ALONE_THREE[0] \
                and sum(_HCP.get(c.rank, 0) for g in groups.values() for c in g) < REBID_ALONE_THREE[1]:
            return 'Pass', "Partner has passed; not enough to bid again alone."
        if call and long_only and level <= ceiling:
            return call, (f"{REBID_LENGTH}+ {SUIT_SYM[my_first]}. "
                          f"Rebidding my own suit.")
        if call and parse_bid(call)[0] <= ceiling:
            # ONE text for both reasons the rebid fires (six cards on any
            # strength, or five with 12+). Quoting whichever applied told the
            # table which it was -- "6+" or "12+ points" -- for the same call in
            # the same auction. Only the floor common to both may be quoted.
            return call, (f"{OPEN_SUIT_LENGTH}+ {SUIT_SYM[my_first]}. "
                          f"Rebidding my own suit.")
    return 'Pass', "Partner has passed; not enough to bid again alone."


#: The alert for my first suit bid over partner's cuebid of their suit,
#: when I had bid nothing: the suit is my longest, and nothing more is known.
CUEBID_NO_SUIT_ALERT = "My longest suit, over partner's cuebid."


def _response(player: str, partner: str, auction: AuctionState, ev: dict,
              groups: dict, best_suit: str, best_len: int, legal: list[str]) -> tuple:
    """Partner has bid. Raise with support, else show a suit -- at the two level
    with real values (the 2/1), at the one level without."""
    theirs = _bids_by(partner, auction) or _bids_by(partner, auction, raw=True)
    p_level, p_strain = theirs[-1]

    if p_strain not in SUITS:
        if best_len >= OPEN_SUIT_LENGTH:
            call = _cheapest(best_suit, p_level, legal)
            if call and parse_bid(call)[0] <= PARTSCORE_LEVEL + 1:
                return call, (
                    f"{OPEN_SUIT_LENGTH}+ {SUIT_SYM[best_suit]}. Taking it out of "
                    f"notrump.")
        return 'Pass', "Nothing to show over notrump."

    word = SUIT_WORD.get(p_strain, p_strain)
    held = len(groups[p_strain])

    # Partner's "suit" may be a cuebid of the opponents'. It shows support for
    # MY suit, not length in theirs, so fall through to the rebid logic.
    if _is_cuebid(player, auction, p_strain):
        mine_named = _bids_by(player, auction)
        agreed = mine_named[0][1] if mine_named else best_suit
        combined = ev['suit_pts'][agreed] + PROMISE_CUEBID
        call, why = _place(agreed, combined, legal, len(groups[agreed]))
        if call != 'Pass':
            why = (f"{SUIT_SYM[agreed]} again over the cuebid. "
                   f"Partner showed support, not their suit.")
            if not mine_named:
                # I have bid no suit, so there is none to bid "again" and no
                # support for partner's cuebid to show: (1NT) P (2♦) 2♥ (P) 2♠
                # on six spades was alerted "♠ again" (the 2026-12-22 survey).
                why = CUEBID_NO_SUIT_ALERT
        return call, why

    if held >= SUPPORT_LENGTH:
        # THE AI DOES NOT CUEBID, and this is where it would. Implemented and
        # measured: advancer bidding the opponents' suit on 11+ points with
        # support cost -4.1 points per board head to head (t = -2.66; -16.4 on
        # the declaring-side metric, which a competitive call can't use), and
        # pushed contracts at the 3-level or higher from 17 to 25. The cause is
        # the one already recorded for game-forcing 2/1: showing extra values
        # buys height, and height is where this variant loses money, because an
        # undoubled overtrick scores exactly what a contracted trick scores.
        # `_is_cuebid` is still live and the rebid branches still read a cuebid
        # correctly, so a HUMAN South who cuebids is understood by robot North.
        pass
        promise = _partner_promise(player, partner, auction, p_strain)
        combined = _with_shortness(ev['suit_pts'][p_strain] + promise, groups, p_strain)
        pts = _points(groups)
        if combined >= GAME_TRICKS:
            game = _game_call(p_strain, legal)
            if game:
                return game, (
                    f"{SUPPORT_LENGTH}+ {SUIT_SYM[p_strain]} support, game values.")
        ceiling = max(1, int(combined) - 6)
        if (ev['total_pts'] >= JUMP_RAISE_TRICKS and pts >= JUMP_RAISE_POINTS
                and ceiling >= PARTSCORE_LEVEL + 1):
            jump = _cheapest(p_strain, PARTSCORE_LEVEL + 1, legal)
            # Only a JUMP is a jump raise: where the cheapest raise is already
            # at the three level, the same call would carry two alerts.
            if (jump and parse_bid(jump)[0] <= ceiling
                    and jump != _cheapest(p_strain, PARTSCORE_LEVEL, legal)):
                return jump, (
                    f"{SUPPORT_LENGTH}+ {SUIT_SYM[p_strain]} support, "
                    f"{JUMP_RAISE_POINTS}+ points. Invitational.")
        # The guide's floor for a raise, enforced so the alert can quote it;
        # free on the solved set (0 of 299 deals changed). The alert states the
        # FLOOR, not the card's 6-9 band: a hand with 13 points that misses the
        # jump raise's trick test still raises simply, so "under 10" was false.
        if pts < RAISE_POINTS:
            return 'Pass', f"Fewer than {RAISE_POINTS} points."
        call, why = _place(p_strain, combined, legal, held)
        if call != 'Pass':
            why = (f"{SUPPORT_LENGTH}+ {SUIT_SYM[p_strain]} support, "
                   f"{RAISE_POINTS}+ points. Limited.")
        return call, why

    if best_len >= OPEN_SUIT_LENGTH:
        own = SUIT_WORD[best_suit]
        pts = _points(groups)
        # A suit that OUTRANKS partner's is shown at the one level. Bidding it
        # at the two instead is a jump shift, not a two-over-one, and it throws
        # away a level of room: over 1D, spades belong in 1S, never 2S.
        # SUITS runs low to high, so the 2/1 test is a rank comparison.
        one = _cheapest(best_suit, 1, legal)
        if one and parse_bid(one)[0] == 1 and pts >= RESPONSE_POINTS_SHOWN:
            return one, (
                f"{OPEN_SUIT_LENGTH}+ {SUIT_SYM[best_suit]}, "
                f"{RESPONSE_POINTS_SHOWN}+ points.")

        # Only a lower-ranking suit is a genuine two-over-one -- that is exactly
        # why it cannot be bid at the one level. Over 1C there is none, since
        # every other suit is available cheaper.
        # In competition a two-over-one and a free bid can be the SAME call in
        # the same auction, and an alert naming whichever fired would tell the
        # table "12+" or "6+ cards". There the alert quotes what both share.
        contested = any(who not in (player, partner) and parse_bid(call)
                        for who, call in auction.calls)
        ambiguous = contested and _is_two_over_one(best_suit, p_strain)
        either = (f"{OPEN_SUIT_LENGTH}+ {SUIT_SYM[best_suit]}, "
                  f"{FREE_BID_POINTS}+ points.")

        if (_is_two_over_one(best_suit, p_strain)
                and ev['total_pts'] >= TWO_OVER_ONE_TRICKS
                and pts >= TWO_OVER_ONE_POINTS):
            two = _cheapest(best_suit, 2, legal)
            if two and parse_bid(two)[0] == 2:
                return two, either if ambiguous else (
                    f"{OPEN_SUIT_LENGTH}+ {SUIT_SYM[best_suit]}, "
                    f"{TWO_OVER_ONE_POINTS}+ points. Forcing.")

        # A FREE BID. An overcall has taken the one-level response away, so a
        # long suit has no cheap home and the two-over-one's 12 points are the
        # wrong test -- this is not a game force, it is "I have a suit". Without
        # this branch the hand simply passed on six, eight, even nine cards.
        if contested and best_len >= FREE_BID_LENGTH and pts >= FREE_BID_POINTS:
            promise = (PROMISE_PREEMPT if _preempt_index(partner, auction) is not None
                       else PROMISE_OPENED)
            call, _ = _place(best_suit, ev['suit_pts'][best_suit] + promise,
                             legal, best_len)
            if call != 'Pass':
                return call, either if ambiguous else (
                    f"{FREE_BID_LENGTH}+ {SUIT_SYM[best_suit]}, "
                    f"{FREE_BID_POINTS}+ points. Free bid.")

    # Say which of the two reasons actually applies. Claiming "no five-card
    # suit" on a hand holding one was false 141 times across 300 deals.
    if best_len >= OPEN_SUIT_LENGTH:
        return 'Pass', "Not enough to introduce a new suit at this level."
    return 'Pass', (
        f"Fewer than {SUPPORT_LENGTH} {SUIT_SYM[p_strain]} and no five-card suit.")


def _rebid(player: str, partner: str, auction: AuctionState, ev: dict,
           groups: dict, best_suit: str, best_len: int, legal: list[str]) -> tuple:
    """Both have bid. Support partner's suit, settle in the agreed one, or pass.

    Everything goes through `_place`, so no describing call can push the contract
    past what the partnership's own count supports.
    """
    mine = _bids_by(player, auction)
    theirs = _bids_by(partner, auction)
    if gib.ARTIFICIAL_READ and theirs and not mine and TWO_SUITER_CHOICE:
        # My only bids showed two suits (Michaels, Cappelletti): partner's
        # bid is a choice between them, never a suit of partner's own.
        choice = _two_suiter_choice(player, partner, auction, groups, theirs[-1][1], legal)
        if choice:
            return choice
    if not mine or not theirs:
        return 'Pass', "Pass."
    p_level, p_strain = theirs[-1]
    my_first = mine[0][1]

    if _is_cuebid(player, auction, p_strain):
        combined = ev['suit_pts'][my_first] + PROMISE_CUEBID
        call, why = _place(my_first, combined, legal, len(groups[my_first]))
        if call != 'Pass':
            why = (f"{SUIT_SYM[my_first]} again over the cuebid. "
                   f"Partner showed support, not their suit.")
        return call, why

    if TWO_SUITER_SHAPE == 'invite' and p_strain == my_first:
        answer = _shape_invite_answer(player, partner, auction, groups, p_strain, legal)
        if answer:
            return answer

    if OWN_SUIT_RAISED and p_strain == my_first and _first_namer(auction, p_strain) == player:
        return _own_suit_raised(player, partner, auction, ev, groups, my_first, legal)

    if TWO_SUITER_CHOICE:
        choice = _two_suiter_choice(player, partner, auction, groups, p_strain, legal)
        if choice:
            return choice

    if OPENER_TWO_SUITS:
        back = _back_to_opening_suit(partner, auction, groups, p_strain, legal)
        if back and not _own_long_suit_bids(mine, ev, best_suit, best_len, legal):
            return back

    if p_strain in SUITS and len(groups[p_strain]) >= SUPPORT_LENGTH \
            and not _thin_minor_raise(partner, auction, groups, p_strain):
        held = len(groups[p_strain])
        promise = _partner_promise(player, partner, auction, p_strain)
        combined = _with_shortness(ev['suit_pts'][p_strain] + promise, groups, p_strain)
        call, why = _place(p_strain, combined, legal, held)
        if call != 'Pass':
            why = _contest_alert(player, auction, call,
                                 f"{SUPPORT_LENGTH}+ {SUIT_SYM[p_strain]} support, agreeing the suit.")
            if (gib.SUPPORT_XX and auction.doubled == 'X' and parse_bid(call)[1] == p_strain
                    and gib.support_x_raise(auction.calls, player, p_strain)):
                why = gib.support_x_raise_alert(p_strain)
        return call, why

    if p_strain == my_first:
        promise = _partner_promise(player, partner, auction, my_first)
        combined = _with_shortness(ev['suit_pts'][my_first] + promise, groups, my_first)
        call, why = _place(my_first, combined, legal, len(groups[my_first]))
        if call != 'Pass':
            why = _contest_alert(player, auction, call,
                                 f"{SUIT_SYM[my_first]} agreed. No extra values shown.")
        return call, why

    if best_len >= OPEN_SUIT_LENGTH + 1:
        combined = ev['suit_pts'][best_suit] + _rebid_promise(partner, auction)
        call, why = _place(best_suit, combined, legal, best_len)
        if call != 'Pass':
            why = f"6+ {SUIT_SYM[best_suit]}, rebidding the suit."
            if OPENER_TWO_SUITS and all(strain != best_suit for _, strain in mine):
                why = _new_suit_alert(player, auction, best_suit)
        return call, why
    return 'Pass', "No fit, nothing more to show."


#: Opener names a new suit after opening one of a suit (the user's board,
#: 2026-11-12: P 1♦ (1♥) 1♠ (4♥) 5♣ P on ♠95 ♥5 ♦KQJT9 ♣AKQT8 opposite
#: ♠AQJ432 ♥T7 ♦A85 ♣95, passed out in 5♣ with 5♦ the better spot). The
#: opening suit is the longest (`gib.opening_suit`), so the new suit shows
#: two suits with the first at least as long: partner holding as many of the
#: first as of the second goes back to it at the same level. Off, the new
#: suit was alerted "rebidding the suit" and partner never gave preference.
OPENER_TWO_SUITS = True


def _opened_one_of(seat: str, auction: AuctionState) -> str | None:
    """The suit `seat` opened at the one level, or None if `seat` did not open."""
    first = next(((who, call) for who, call in auction.calls if call != 'Pass'), None)
    if not first or first[0] != seat:
        return None
    parsed = parse_bid(first[1])
    return parsed[1] if parsed and parsed[0] == 1 and parsed[1] in SUITS else None


#: What partner's PRE-EMPT promises when this hand rebids its own long suit
#: (the user's board, 2026-11-21: P 2♦ (2♥) 2♠ (3♦) P (3♥) 4♠ on ♠KQJT743
#: ♥Q ♦2 ♣8652 opposite ♠8 ♥J643 ♦KQT643 ♣JT, -400). The free bid already
#: reads a weak two as PROMISE_PREEMPT, but the rebid read it as a one-level
#: response (PROMISE_RESPONDED_1), 0.83 more, and that pushed 9.68 to 10.51,
#: game. A weak two is 5-10 points, most of them in its own suit, and partner
#: has not raised. Fresh deals, 3 x 10,000 (~35 auctions each): 1.0 gave
#: -0.03/+0.04/+0.00 a board, 2.06 -0.01/+0.01/+0.01, 0.0 as 1.0: neutral,
#: kept as the more conservative call (Pass on the board). None keeps
#: PROMISE_RESPONDED_1.
REBID_PROMISE_PREEMPT: float | None = 1.0


def _rebid_promise(partner: str, auction: AuctionState) -> float:
    """What partner promises towards this hand's own long suit, rebid."""
    if REBID_PROMISE_PREEMPT is not None and _preempt_index(partner, auction) is not None:
        return REBID_PROMISE_PREEMPT
    return PROMISE_RESPONDED_1


def _own_long_suit_bids(mine: list, ev: dict, best_suit: str, best_len: int,
                        legal: list[str]) -> bool:
    """Would this hand rebid its own six-card suit instead (the last branch of
    `_rebid`)? Then that comes first: 1H 2C 2S P 3D P on seven spades and two
    hearts bids 4S, not a preference to 3H (fresh deal 7,000,475)."""
    if best_len < OPEN_SUIT_LENGTH + 1 or all(strain != best_suit for _, strain in mine):
        return False
    combined = ev['suit_pts'][best_suit] + PROMISE_RESPONDED_1
    return _place(best_suit, combined, legal, best_len)[0] != 'Pass'


def _new_suit_alert(player: str, auction: AuctionState, suit: str) -> str:
    """A suit this hand has not bid before: a second suit, with the opening
    suit at least as long when this hand opened one of a suit."""
    opened = _opened_one_of(player, auction)
    if opened and opened != suit:
        return (f"Two suits: 5+ {SUIT_SYM[suit]}, "
                f"{SUIT_SYM[opened]} as long or longer.")
    return f"6+ {SUIT_SYM[suit]}, a new suit."


def _back_to_opening_suit(partner: str, auction: AuctionState, groups: dict,
                          p_strain: str, legal: list[str]) -> tuple | None:
    """Partner opened one of a suit and has now bid a new suit, the last bid
    at the table: with as many cards in the opened suit, prefer it at the same
    level (a doubleton one short of it opposite a major opening: gib.FIVE_TWO_PREFERENCE). Not once they double it: on fresh deals (3 x 10,000) the
    preference over 1H P 1S P 2D (X) cost 0.07 a board, the robots' takeout
    doubles running into penalty doubles and opener raising the preference to
    a doubled game; undoubled it was flat."""
    opened = _opened_one_of(partner, auction)
    hb = auction.highest_bid
    if (not opened or p_strain == opened or p_strain not in SUITS
            or hb is None or hb[2] != partner or hb[1] != p_strain or auction.doubled != 'None'
            or _first_namer(auction, p_strain) != partner
            or not _prefers_opened(groups, opened, p_strain)):
        return None
    call = f"{hb[0]}{opened}"
    if call not in legal:
        return None
    return call, f"Preference to {SUIT_SYM[opened]}."


def _prefers_opened(groups: dict, opened: str, new: str) -> bool:
    """As many cards in the opened suit as in the new one, or (a doubleton or
    more) one card short when a major opening promised five
    (gib.FIVE_TWO_PREFERENCE)."""
    a, b = len(groups[opened]), len(groups[new])
    if a >= b:
        return True
    return gib.FIVE_TWO_PREFERENCE and opened in ('H', 'S') and a >= 2 and a + 1 >= b


#: Partner opened one of a minor and has not bid it again: that promises
#: three or four, so three of mine need not be a fit (the user's board,
#: 2026-11-04: 1♦ P 1♠ X P 2♣ 2♦ on ♠QT853 ♥A863 ♦Q72 ♣T). Raise with
#: exactly three only holding a side singleton or void. Off, three is support.
MINOR_RAISE_SHORT = True


def _thin_minor_raise(partner: str, auction: AuctionState, groups: dict, strain: str) -> bool:
    """Would raising partner's one-level minor opening rest on three cards
    and no shortness?"""
    if not MINOR_RAISE_SHORT or strain not in ('C', 'D') or len(groups[strain]) != SUPPORT_LENGTH:
        return False
    if _bids_by(partner, auction) != [(1, strain)] or _first_namer(auction, strain) != partner:
        return False
    first = next(i for i, (w, c) in enumerate(auction.calls) if c != 'Pass')
    if auction.calls[first][0] != partner:
        return False
    return min(len(cards) for s, cards in groups.items() if s != strain) > 1


#: Partner has raised the suit I bid first (the user's boards, 2026-11-01:
#: 1♣ (2♦) X P 2♥ P P (3♦) P P 4♦, and P 1♦ (1♠) 2♣ (2♠) 3♣ P 4♣). The
#: support branch below read partner's raise as partner's own suit and
#: raised it again, alerting "support, agreeing the suit" -- for every hand
#: holding three of its own suit, which is every hand that bid one. Now the
#: suit is agreed: with the opponents silent since partner's raise, our side
#: already holds the contract, so the only call worth making is game
#: (`_place` says whether the count reaches it); over their bid, compete
#: no higher than the count.
OWN_SUIT_RAISED = True
RAISE_STANDS = "Partner's raise stands."


def _own_suit_raised(player: str, partner: str, auction: AuctionState, ev: dict,
                     groups: dict, suit: str, legal: list[str]) -> tuple:
    promise = _partner_promise(player, partner, auction, suit)
    combined = _with_shortness(ev['suit_pts'][suit] + promise, groups, suit)
    call, why = _place(suit, combined, legal, len(groups[suit]))
    if call == 'Pass':
        return call, why
    hb = auction.highest_bid
    if hb and hb[2] == partner and not gib._is_game_bid(call):
        return 'Pass', RAISE_STANDS
    return call, _contest_alert(player, auction, call,
                                f"{SUIT_SYM[suit]} agreed. No extra values shown.")


#: Partner chose one of the two suits my Michaels or Unusual 2NT showed
#: (the user's deal, 2026-11-03: 1♠ 2♠ X 3♥ P 4♥ on ♠9 ♥Q8742 ♦AJ ♣AKJT2
#: opposite ♥A3, -1,700 doubled). The support branch read the choice as
#: partner's own suit, promising a 2/1's values, and raised it. A choice
#: promises nothing but a preference, often two cards, so partner places the
#: contract: with the opponents silent since, pass unless the hand is worth
#: game by itself (TWO_SUITER_RAISE_HCP; experts, 1996-2002: 15-16 HCP 5-5
#: passed 8 of 9, 17+ raised 9 of 14); over their bid, compete by the count
#: with partner read as an advancer. Fresh deals, head to head: +0.08 a board
#: (-0.06, +0.10, +0.21 on seeds 7M/8M/9M), in the noise (BIDDING.md).
TWO_SUITER_CHOICE = True
TWO_SUITER_RAISE_HCP = 17
#: ...and over their bid, read partner as an advancer, not a 2/1 bidder.
TWO_SUITER_CHOICE_COMPETE = True
CHOICE_STANDS = "Partner's choice stands."
#: Extra shape ("6-5, come alive", the user, 2026-11-03): with the opponents
#: silent and TWO_SUITER_SHAPE_LEN cards or more in the two suits (11 = 6-5),
#: 'invite' raises partner's choice one level, 'game' bids game in a major,
#: None keeps the pass. On 1,500 deals x 3 holding a 5-5 or better: invite
#: +0.17, +0.75, -1.78 (that set's loss five boards of the CUE_REPLY_OWN_REBID
#: bug, about -0.1 without), game about the same, 5-5 inviting -0.84, -0.74,
#: -2.53 (/mnt/project-files/shape-michaels/). Invite, the user's pick.
TWO_SUITER_SHAPE: str | None = 'invite'
TWO_SUITER_SHAPE_LEN = 11
#: ...and after their double of partner's choice too. Off: pass and let
#: them pay a level lower (the user, 2026-11-03).
TWO_SUITER_SHAPE_DOUBLED = False


#: After our Cappelletti two-suiter over their 1NT and partner's choice,
#: the raise one level invites with CAPPELLETTI_INVITE_HCP+ or extra shape
#: (the user, 2026-11-22: "3♥ should show extra values"); game alone was
#: 4♥ X -1,300 opposite a choice on two cards. Advancer accepts with
#: CAPPELLETTI_ACCEPT_HCP, two fewer with four trumps. None keeps the
#: Michaels rules. Read only with gib.ARTIFICIAL_READ.
CAPPELLETTI_INVITE_HCP: int | None = 15
CAPPELLETTI_ACCEPT_HCP = 10


def _our_two_suits(player: str, auction: AuctionState, cards: list, strain: str) -> tuple:
    """(the two suits my first call showed, the second None if unknown;
    whether it was over their 1NT), or (None, False)."""
    two = gib._our_two_suiter(gib.Ctx(player, cards, auction))
    over_nt = False
    if not two and gib.ARTIFICIAL_READ:
        # Cappelletti over their 1NT: 2♦ the majors, 2♥/2♠ that major and a
        # minor, 2NT the minors.
        k = next((k for k, (w, c) in enumerate(auction.calls) if w == player and c != 'Pass'), None)
        shows = sorted(_call_shows(auction.calls, k)) if k is not None else []
        if len(shows) == 2:
            two, over_nt = (shows[0], shows[1]), True
        elif len(shows) == 1 and auction.calls[k][1] in ('2H', '2S'):
            two, over_nt = (shows[0], None), True
    if two and two[1] is None and gib.ARTIFICIAL_READ:
        # The minor is unknown until partner names one.
        two = (two[0], strain if strain in ('C', 'D') else None)
    return two, over_nt


def _two_suiter_choice(player: str, partner: str, auction: AuctionState, groups: dict,
                       strain: str, legal: list[str]) -> tuple | None:
    cards = [c for g in groups.values() for c in g]
    two, over_nt = _our_two_suits(player, auction, cards, strain)
    if not two or strain not in two or _first_namer(auction, strain) != partner:
        return None
    hb = auction.highest_bid
    if hb and hb[2] == partner and over_nt and CAPPELLETTI_INVITE_HCP is not None:
        # Over their 1NT, partner's choice may be a bust opposite a 15-17
        # opener: extra values or shape invite, never game by myself.
        shape = sum(len(groups[x]) if x else max(len(groups['C']), len(groups['D'])) for x in two)
        if hcp(cards) >= CAPPELLETTI_INVITE_HCP or shape >= TWO_SUITER_SHAPE_LEN:
            level = hb[0] + 1
            call = f"{level}{strain}"
            if call in legal and level < (4 if strain in ('H', 'S') else 5):
                return call, (f"{SUPPORT_LENGTH}+ {SUIT_SYM[strain]} support, "
                              f"extra values or shape. Invites.")
        return 'Pass', CHOICE_STANDS
    if hb and hb[2] == partner:
        if hcp(cards) >= TWO_SUITER_RAISE_HCP:
            game = _game_call(strain, legal)
            if game:
                return game, f"{SUPPORT_LENGTH}+ {SUIT_SYM[strain]} support, game values."
        shape = sum(len(groups[x]) if x else max(len(groups['C']), len(groups['D'])) for x in two)
        if (TWO_SUITER_SHAPE and shape >= TWO_SUITER_SHAPE_LEN
                and (TWO_SUITER_SHAPE_DOUBLED or auction.doubled == 'None')):
            if TWO_SUITER_SHAPE == 'game':
                game = _game_call(strain, legal)
                if game:
                    return game, f"{SUPPORT_LENGTH}+ {SUIT_SYM[strain]} support, extra shape."
            else:
                level = hb[0] + 1
                call = f"{level}{strain}"
                if call in legal and level <= (4 if strain in ('H', 'S') else 5):
                    return call, f"{SUPPORT_LENGTH}+ {SUIT_SYM[strain]} support, extra shape. Invites."
        return 'Pass', CHOICE_STANDS
    if not TWO_SUITER_CHOICE_COMPETE:
        return None
    ev = eval_hand_sh(cards)
    combined = _with_shortness(ev['suit_pts'][strain] + PROMISE_ADVANCED, groups, strain)
    call, why = _place(strain, combined, legal, len(groups[strain]))
    if (call == 'Pass' and TWO_SUITER_FIT_COMPETE and len(groups[strain]) >= 5
            and _choice_shows_fit(partner, auction, strain)):
        level = hb[0] + 1 if hb and _STRAIN_ORDER.index(hb[1]) >= _STRAIN_ORDER.index(strain) else hb[0]
        bid_ = f"{level}{strain}"
        if bid_ in legal and level <= (4 if strain in ('H', 'S') else 5):
            return bid_, _contest_alert(player, auction, bid_,
                                        f"5+ {SUIT_SYM[strain]}, a known fit. Competing.")
    if call != 'Pass':
        why = _contest_alert(player, auction, call,
                             f"{SUPPORT_LENGTH}+ {SUIT_SYM[strain]} support, agreeing the suit.")
    return call, why


#: Over their bid after partner's choice, a 5+ card holding competes one
#: level higher when partner's choice was free (their bid came in first) or
#: a jump, so promises length: ten trumps, ten tricks (the user, 2026-11-03,
#: on five deals where 5-5 hands stopped competing over their 4♥).
TWO_SUITER_FIT_COMPETE = True
_STRAIN_ORDER = ['C', 'D', 'H', 'S', 'NT']


def _choice_shows_fit(partner: str, auction: AuctionState, strain: str) -> bool:
    calls = auction.calls
    i = next((k for k, (who, c) in enumerate(calls)
              if who == partner and c not in ('Pass', 'X', 'XX') and c[1:] == strain), None)
    if i is None:
        return False
    if i > 0 and calls[i - 1][1] != 'Pass':
        return True                                   # a free choice
    prior = [c for _, c in calls[:i] if c not in ('Pass', 'X', 'XX')]
    if not prior:
        return False
    lv, st = int(prior[-1][0]), prior[-1][1:]
    cheapest = lv + 1 if _STRAIN_ORDER.index(st) >= _STRAIN_ORDER.index(strain) else lv
    return int(calls[i][1][0]) > cheapest             # a jump


#: Advancer's answer to the extra-shape invite: game in a major with
#: TWO_SUITER_ACCEPT_HCP, two fewer with four trumps; else pass.
TWO_SUITER_ACCEPT_HCP = 8


def _shape_invite_answer(player: str, partner: str, auction: AuctionState, groups: dict,
                         strain: str, legal: list[str]) -> tuple | None:
    cards = [c for g in groups.values() for c in g]
    two, over_nt = _our_two_suits(partner, auction, cards, strain)
    hb = auction.highest_bid
    if not two or strain not in two or not hb or hb[2] != partner or hb[1] != strain:
        return None
    if _first_namer(auction, strain) != player:
        return None
    accept = CAPPELLETTI_ACCEPT_HCP if over_nt and CAPPELLETTI_INVITE_HCP is not None \
        else TWO_SUITER_ACCEPT_HCP
    need = accept - (2 if len(groups[strain]) >= 4 else 0)
    if hcp(cards) >= need:
        game = _game_call(strain, legal)
        if game:
            return game, "Accepts the invitation."
    return 'Pass', "Declines the invitation."


#: GIB 2/1 is the default system (gib.py). False plays the previous system,
#: kept intact so the two can be measured head to head.
USE_GIB = True


#: Penalty double (the user's rule, 2026-10-24). Where the robot would pass
#: an opponents' natural suit bid, double it with 5+ trumps, or 4+ trumps at
#: the three level or higher, when our judgement points -- mine plus the
#: middle of the range partner's alerts show -- reach PENALTY_JUDGE. Fresh
#: deals, head to head: +10.95 a board, t = +13.4 (BIDDING.md).
PENALTY_DOUBLE = True
PENALTY_JUDGE = 20
#: My suit doubled and passed round to me (1D P P 1S X P P): pass, never the
#: same suit higher (the user's rule, 2026-11-04). 20,000 fresh deals: +0.14 a
#: board, t = +5.6; running to another 5+ card suit measured +0.13 (BIDDING.md).
LEFT_IN = True
_RANGE_RE = re.compile(r'(\d+)-(\d+) (?:HCP|points)')
_MIN_RE = re.compile(r'(\d+)\+ (?:HCP|points)')
_MAX_RE = re.compile(r'Fewer than (\d+) (?:HCP|points)')
PENALTY_ALERT = "Penalty: {n}+ {sym}."
#: No penalty double below game once an opponent's alert showed
#: PENALTY_STRONG+ (a 2NT opening, a strong 2C). The user, 2026-11-04, on
#: 2NT P 3C P 3S X with K984: they will reach game anyway, so doubling the
#: part score only shows them where the trumps are. Experts doubled none of
#: 169 Stayman answers with 4+ trumps behind them (BIDDING.md).
PENALTY_STRONG_STOP = True
PENALTY_STRONG = 20
#: Trump length counts toward PENALTY_JUDGE (the user's training deal 30,
#: 2026-11-21: P P 1S 2H 2S 4H 4S, West AJ752 JT632 J4 J passed 4S on 6 JP
#: plus 13.5 for partner's 10-17 overcall, half a point short; 4S went three
#: down). Each trump past the length the double needs (5 at the two level,
#: 4 higher) adds this many judgement points. None leaves the count alone.
PENALTY_TRUMP_JP: float | None = 4
#: Their agreed suit counts toward PENALTY_JUDGE (the user's training deal
#: 374, 2026-11-22: 1H P 2H P 3S P 4H, North K86 Q974 T2 T862 passed 4H on
#: 9 JP plus 10.3 for a partner who never bid; 4H went four down). When both
#: opponents bid the suit and their constructive auction reached game
#: (`gib.game_values_shown`), their fit is breaking badly into my length:
#: add this many judgement points (4, the user's pick, 2026-11-22). None
#: leaves the count alone. Counting it
#: in part scores too measured worse on one seed in three (BIDDING.md).
PENALTY_FIT_JP: float | None = 4
#: Their misfit counts toward PENALTY_JUDGE (the user's board, 2026-12-22:
#: P 1H 3D X P 3H P P, North K92 T8754 AK 832 passed 3H on 9 JP + 4 for the
#: fifth trump + 6 for partner's 3-9 weak jump = 19, one short; 3H took four
#: tricks double dummy). When only one opponent bid the suit and their
#: partner made a call that isn't a pass without ever bidding it or naming it
#: in an alert (no raise, no transfer, no cuebid raise), their side has no
#: known fit: add this many judgement points. None leaves the count alone.
#: An artificial call, a two-suiter's "major"/"minor" or a cuebid of our suit
#: by their partner is no misfit. 4, the user's rule 2026-12-22 (take it if
#: it gains): 3 x 2,000 fresh deals +0.31, -0.33, +0.91 a board; 2 JP, the
#: bidder bidding the suit twice, or natural bids only gained less
#: (ROBOT_PROGRESS.md).
PENALTY_MISFIT_JP: float | None = 4
#: The misfit bonus counts only against a bid at this level or higher; below
#: it the double decides as if PENALTY_MISFIT_JP were None. 3, the user's
#: pick 2026-12-22: on fresh seeds 17M, 18M, 19M (2,000 deals each, against
#: no bonus) -0.13, -0.08, +0.29 a board (mean +0.03, noise); every level
#: measured -0.15, -0.05, +0.19 on the same seeds. None: every level.
PENALTY_MISFIT_LEVEL: int | None = 3
#: Separate bars for part scores and for games (the user's study, 2026-11-28:
#: double their part scores less, their games more). A double of a part score
#: (below 4H/4S/5C/5D) needs PENALTY_JUDGE_PART judgement points, one of game
#: or higher PENALTY_JUDGE_GAME. None uses PENALTY_JUDGE. Game bar 16, the
#: user's pick 2026-11-28: +0.80, +0.68, +0.63 a board; a higher part-score
#: bar lost on every setting (BIDDING.md).
PENALTY_JUDGE_PART: float | None = None
PENALTY_JUDGE_GAME: float | None = 16
#: A slam bid out of nowhere (the user's board, 2026-12-15: South opened 6S
#: on AJ8753 Q76 54 86, West K42 K85 AJ876 94 and East T96 AJT KQ93 JT5 both
#: passed with three trumps, and 6S took six tricks double dummy). When their
#: 6- or 7-level suit bid is their side's only call that isn't a pass, nothing
#: told us they hold the values, so our points are the evidence: double with
#: any trump length on the PENALTY_JUDGE_GAME bar. Robots never bid slam this
#: way, so robot-vs-robot games can't measure it; it plays against people.
SLAM_SHOT_X = True
#: ...and needs this many judgement points in the doubler's own hand (the
#: user's pick in the PR #89 review, 2026-12-16): with no range shown,
#: partner's middle is (40 - mine) / 3, so about 4 JP reached the bar and West
#: doubled 592 of 600 random hands facing a 6S opening.
SLAM_SHOT_OWN_JP = 8
SLAM_SHOT_ALERT = "Penalty: their slam came with no auction."
#: Their notrump game doubled on points (the user's board, 2026-12-15: West
#: 1NT, North 2C (one long suit), East X (Stayman), South 3NT, passed out;
#: 3NT took six tricks double dummy). The suit penalty double never looked at
#: notrump. Where their 3NT or higher is the contract, double when my
#: judgement points plus the middle of the range partner's alerts showed
#: reach this bar. A partner who showed no range doesn't count: there is no
#: trump length to lean on. None turns it off. 22, the user's pick 2026-12-15
#: (3 x 2,000 fresh deals: 18 +0.99 a board, 20 +0.80, 22 +0.56 with 50 of 55
#: changed boards better, 24 +0.17; BIDDING.md).
NT_PENALTY_X: float | None = 22
NT_PENALTY_ALERT = "Penalty: our side has shown the values."


def _partner_middle(partner: str, auction: AuctionState, alerts: dict, mine: int) -> float:
    """The middle of the point range partner's alerts show. An open range
    ("8+ HCP") is taken as seven points wide; no range at all as a third of
    the points I don't hold."""
    lo, hi, shown = 0, 40 - mine, False
    for i, (who, _) in enumerate(auction.calls):
        if who != partner:
            continue
        text = alerts.get(i, '')
        for a, b in _RANGE_RE.findall(text):
            lo, hi, shown = max(lo, int(a)), min(hi, int(b)), True
        for a in _MIN_RE.findall(text):
            lo, shown = max(lo, int(a)), True
        for a in _MAX_RE.findall(text):
            hi, shown = min(hi, int(a) - 1), True
    if not shown:
        return (40 - mine) / 3
    if hi == 40 - mine and lo > 0:
        hi = min(hi, lo + 7)
    return (lo + max(lo, hi)) / 2


def _their_game_fit(player: str, auction: AuctionState, last: str) -> bool:
    """Both opponents bid the suit of `last`, their game, reached
    constructively (`gib.game_values_shown`)."""
    theirs = [(w, c) for w, c in auction.calls
              if w not in (player, PARTNERS[player]) and c != 'Pass']
    suit = parse_bid(last)[1]
    bidders = {w for w, c in theirs if parse_bid(c) and parse_bid(c)[1] == suit}
    return len(bidders) == 2 and gib.game_values_shown(theirs, last)


def _their_misfit(player: str, auction: AuctionState, alerts: dict, suit: str) -> bool:
    """Only one opponent bid `suit` (PENALTY_MISFIT_JP); their partner made a
    call that isn't a pass, never bid the suit and no alert of theirs names
    it (no raise, transfer or two-suiter), and none was an artificial call
    or a cuebid of our suit."""
    bidders = {w for w, c in auction.calls
               if w not in (player, PARTNERS[player]) and parse_bid(c) and parse_bid(c)[1] == suit}
    if len(bidders) != 1:
        return False
    other = PARTNERS[bidders.pop()]
    ours = {parse_bid(c)[1] for w, c in auction.calls
            if w in (player, PARTNERS[player]) and parse_bid(c)}
    kind = 'minor' if suit in ('C', 'D') else 'major'
    acted = False
    for i, (w, c) in enumerate(auction.calls):
        if w != other:
            continue
        text = alerts.get(i, '')
        if SUIT_SYM[suit] in text or kind in text or 'rtificial' in text:
            return False             # a raise, a transfer, a two-suiter
        if parse_bid(c) and parse_bid(c)[1] in ours:
            return False             # a cuebid of our suit shows no suit of its own
        acted = acted or c != 'Pass'
    return acted


def _opp_shown_strong(player: str, auction: AuctionState, alerts: dict) -> bool:
    """Has an opponent's alert shown PENALTY_STRONG or more points?"""
    for i, (who, _) in enumerate(auction.calls):
        if who in (player, PARTNERS[player]):
            continue
        text = alerts.get(i, '')
        los = [int(a) for a, _ in _RANGE_RE.findall(text)] + [int(a) for a in _MIN_RE.findall(text)]
        if any(lo >= PENALTY_STRONG for lo in los):
            return True
    return False


def _penalty_double(player: str, hand: list[Card], auction: AuctionState,
                    alerts: dict) -> tuple | None:
    hb = auction.highest_bid
    if hb is None or hb[2] in (player, PARTNERS[player]) or auction.doubled != 'None':
        return None
    level, suit = hb[0], hb[1]
    if suit == 'NT' and NT_PENALTY_X is not None and level >= 3:
        return _nt_penalty_double(player, hand, auction, alerts)
    if suit not in SUITS or 'X' not in auction.legal_calls():
        return None
    at = max(i for i, (w, c) in enumerate(auction.calls) if parse_bid(c) == (level, suit))
    if 'artificial' in alerts.get(at, '').lower():
        return None
    n = sum(1 for c in hand if c.suit == suit)
    need = 5 if level <= 2 else 4
    shot = SLAM_SHOT_X and _slam_from_nowhere(player, auction)
    if n < need and not shot:
        return None
    if (PENALTY_STRONG_STOP and level < (4 if suit in ('H', 'S') else 5)
            and _opp_shown_strong(player, auction, alerts)):
        return None
    mine = gib.Hand(hand).judge
    if shot and mine < SLAM_SHOT_OWN_JP:
        return None
    extra = PENALTY_TRUMP_JP * max(0, n - need) if PENALTY_TRUMP_JP else 0
    if PENALTY_FIT_JP and _their_game_fit(player, auction, f"{level}{suit}"):
        extra += PENALTY_FIT_JP
    if (PENALTY_MISFIT_JP and (PENALTY_MISFIT_LEVEL is None or level >= PENALTY_MISFIT_LEVEL)
            and _their_misfit(player, auction, alerts, suit)):
        extra += PENALTY_MISFIT_JP
    game = level >= (4 if suit in ('H', 'S') else 5)
    bar = PENALTY_JUDGE_GAME if game else PENALTY_JUDGE_PART
    if mine + extra + _partner_middle(PARTNERS[player], auction, alerts, mine) < (
            PENALTY_JUDGE if bar is None else bar):
        return None
    if not _double_is_free(auction):
        return None
    if shot:
        return 'X', SLAM_SHOT_ALERT
    return 'X', PENALTY_ALERT.format(n=need, sym=SUIT_SYM[suit])


def _nt_penalty_double(player: str, hand: list[Card], auction: AuctionState,
                       alerts: dict) -> tuple | None:
    """NT_PENALTY_X: their 3NT+ doubled when partner's alerts showed a range
    and our judgement points reach the bar."""
    if 'X' not in auction.legal_calls():
        return None
    hb = auction.highest_bid
    at = max(i for i, (w, c) in enumerate(auction.calls) if parse_bid(c) == (hb[0], hb[1]))
    if 'artificial' in alerts.get(at, '').lower():
        return None                      # Blackwood and other conventional notrump bids
    partner = PARTNERS[player]
    shown = any(_RANGE_RE.search(alerts.get(i, '')) or _MIN_RE.search(alerts.get(i, ''))
                for i, (w, _) in enumerate(auction.calls) if w == partner)
    if not shown:
        return None
    mine = gib.Hand(hand).judge
    if mine + _partner_middle(partner, auction, alerts, mine) < NT_PENALTY_X:
        return None
    if not _double_is_free(auction):
        return None
    return 'X', NT_PENALTY_ALERT


def _slam_from_nowhere(player: str, auction: AuctionState) -> bool:
    """The opponents' bid is at the 6 or 7 level and is the only call their
    side has made that isn't a pass (SLAM_SHOT_X)."""
    hb = auction.highest_bid
    theirs = [c for w, c in auction.calls
              if w not in (player, PARTNERS[player]) and c != 'Pass']
    return hb is not None and hb[0] >= 6 and len(theirs) == 1


_FREE: dict[tuple, bool] = {}


def _double_is_free(auction: AuctionState) -> bool:
    """Does the system leave a double here without a meaning of its own?
    Where X is takeout, negative, responsive or another penalty, a penalty
    double for some hands would make the same call mean two things, and an
    alert must depend only on the auction (ARCHITECTURE.md). Asked the way
    the bidding box asks (`meanings.gib_alert`, sampled hands seeded from the
    auction, no global RNG), with the penalty double itself switched off;
    one sampled X with any alert is enough."""
    global PENALTY_DOUBLE
    key = (auction.dealer, auction.vulnerability, tuple(c for _, c in auction.calls))
    if key not in _FREE:
        import meanings                  # meanings imports this module
        here = auction.replay()
        who = here.current_player()
        rnd = meanings.prng(meanings._seed_of(here))
        was, PENALTY_DOUBLE = PENALTY_DOUBLE, False
        try:
            _FREE[key] = not any(
                ai_bid_explained(who, meanings._sample_hand(rnd), here, {})[0] == 'X'
                for _ in range(meanings.SAMPLE_HANDS))
        finally:
            PENALTY_DOUBLE = was
    return _FREE[key]


def _partner_penalty_stands(player: str, auction: AuctionState, alerts: dict) -> bool:
    """Partner's penalty double is the last call made on the current bid."""
    hb = auction.highest_bid
    if hb is None or auction.doubled == 'None':
        return False
    for i in range(len(auction.calls) - 1, -1, -1):
        who, call = auction.calls[i]
        if call == 'X':
            return who == PARTNERS[player] and alerts.get(i, '').startswith('Penalty')
        if call != 'Pass' and call != 'XX':
            return False
    return False


#: A pre-emptor has described the hand and does not bid again on their own
#: (the user's rule, 2026-10-28): after a weak two or a three-level or
#: higher opening, opener passes unless partner's call is the last one made
#: and asks for an answer -- a bid below game that is not a raise, from an
#: unpassed hand, or a double that is not for penalty. The penalty double
#: (`_penalty_double`) is kept, by the user's choice. Training deal 270:
#: P 2♦ (2♥) 2♠ (3♦) 3NT, read as answering a forcing 2♠, then doubled 4♥
#: because its own 3NT counted as game values. Fresh deals, head to head:
#: -0.08 a board, t = -1.5, a tie; without the penalty double -0.20, t = -3.1.
PREEMPTOR_PASSES = True
PREEMPTED = "Pre-empted already."


#: A weak jump overcall is a pre-empt too (the user's boards, 2026-11-01:
#: 1♦ 2♠ (X) 3♠ P 4♠ by the 2♠ bidder, and 1♣ (2♦) X P 2♥ P P (3♦) P P 4♦).
#: Expert archives agree: after partner's raise the jump overcaller passes
#: 91% of the time over their bid and 98% when they pass (371 auctions,
#: 1996-2002 championships), where the robots raised again 71% of the time.
JUMP_OVERCALL_PASSES = True
#: The jump overcaller passes only once partner has raised the suit, the
#: user's rule and the experts' habit; elsewhere it bids as before.
JUMP_OVERCALL_RAISED_ONLY = True
#: Their double of partner's asking call does not cancel the question.
PREEMPT_ASK_DOUBLED = True


def _preempt_index(player: str, auction: AuctionState,
                  overcalls: bool = False) -> int | None:
    """Where `player` opened the auction with a pre-empt, or None. With
    `overcalls`, a weak jump overcall counts as a pre-empt too."""
    calls = auction.calls
    first = next((i for i, (_, c) in enumerate(calls) if c != 'Pass'), None)
    if first is None:
        return None
    opened = calls[first][0] == player
    if not opened:
        first = (gib.weak_jump_overcall(player, calls)
                 if overcalls and JUMP_OVERCALL_PASSES else None)
        if first is None:
            return None
        suit = parse_bid(calls[first][1])[1]
        if JUMP_OVERCALL_RAISED_ONLY and not any(
                w == PARTNERS[player] and parse_bid(c) and parse_bid(c)[1] == suit
                for w, c in calls[first:]):
            return None         # only once partner has raised it: the user's rule
    opening = parse_bid(calls[first][1])
    if (not opening or opening[0] < 2 or opening[1] == 'NT'
            or calls[first][1] == '2C' or (opened and opening[0] == 2 and first == 3)):
        # Not a pre-empt; a fourth-seat two-bid is sound. `first` counts
        # calls, so only an opening is in fourth seat at 3: a jump overcall
        # there is P P 1x 2y, direct over a third-seat opening, a pre-empt.
        return None
    return first


def _preemptor_forced(player: str, auction: AuctionState, alerts: dict) -> bool | None:
    """Is this the pre-emptor, and has partner asked for an answer? None
    when the player did not pre-empt."""
    calls = auction.calls
    first = _preempt_index(player, auction, overcalls=True)
    if first is None:
        return None
    opening = parse_bid(calls[first][1])
    partner = PARTNERS[player]
    last = next((i for i in range(len(calls) - 1, first, -1) if calls[i][1] != 'Pass'), None)
    if (PREEMPT_ASK_DOUBLED and last is not None and calls[last][1] == 'X'
            and calls[last][0] != partner):
        # Their double of partner's call leaves partner's question standing
        # (1♠ (3♥) P (3♠) X: the cuebid still asks, and passing left 3♠
        # doubled to play).
        last = next((i for i in range(last - 1, first, -1) if calls[i][1] != 'Pass'), None)
    if last is None or calls[last][0] != partner:
        return False
    call = calls[last][1]
    if call == 'X':
        return not alerts.get(last, '').startswith('Penalty')
    bid = parse_bid(call)
    passed = next(c for w, c in calls if w == partner) == 'Pass'
    return bool(bid and bid[1] != opening[1] and not passed
                and (not gib._is_game_bid(call) or call in ('4NT', '5NT')))


def _preemptor_passes(player: str, hand: list[Card], auction: AuctionState,
                      alerts: dict) -> tuple | None:
    if not PREEMPTOR_PASSES or not auction.legal_calls():
        return None
    if _preemptor_forced(player, auction, alerts) is not False:
        return None
    if PENALTY_DOUBLE:
        return _penalty_double(player, hand, auction, alerts) or ('Pass', PREEMPTED)
    return 'Pass', PREEMPTED


#: A lead-directing doubler never bids again (the user's rule, 2026-10-28):
#: it doubled because bidding was too dangerous. The penalty double is kept,
#: as for the pre-emptor.
LEAD_DOUBLED = "My double showed my suit, for the lead."


def _lead_doubler_passes(player: str, hand: list[Card], auction: AuctionState,
                         alerts: dict) -> tuple | None:
    if not auction.legal_calls() or not gib.lead_doubler(player, auction):
        return None
    if PENALTY_DOUBLE:
        return _penalty_double(player, hand, auction, alerts) or ('Pass', LEAD_DOUBLED)
    return 'Pass', LEAD_DOUBLED


def ai_bid_explained(player: str, hand: list[Card], auction: AuctionState,
                     alerts: dict | None = None) -> tuple:
    """The bid this hand would make, together with a plain-words alert saying what
    it shows. `ai_bid` returns only the call, for callers that do not want the
    explanation.

    `alerts` maps a call's index to the robot's alert for it -- robots' calls
    only, as a person's self-alert is free text the robots don't read. The
    penalty double reads partner's range from it. Left out, it is the alerts
    this function gave on the same auction object for the calls since made
    (`_robot_alerts`), so a plain robot loop needs to pass nothing."""
    if alerts is None:
        alerts = _robot_alerts(auction)
    decision = (_preemptor_passes(player, hand, auction, alerts)
                or _lead_doubler_passes(player, hand, auction, alerts)
                or _penalty_or_base(player, hand, auction, alerts))
    decision = _compete_cap(player, auction, decision)
    decision = _stood_pass(player, auction, decision) or decision
    decision = _save_double(player, auction, decision) or decision
    if SHOWN_FIRST_AGREED:
        decision = decision[0], _agreed_not_support(player, auction, decision[0], decision[1])
    auction.__dict__.setdefault('_robot_said', {})[len(auction.calls)] = decision
    return decision


#: A raise of a suit I showed first is not support for partner's suit (the
#: user's board, 2026-11-22: (1NT) P (P) 2♦ (P) 2♥ (P) 3♥, the 2♦ Cappelletti
#: for the majors and 2♥ partner's choice, was alerted "3+ ♥ support,
#: agreeing the suit"). The branches that raise read partner's bid as
#: partner's own suit whenever my earlier call showed the suit without
#: naming it: Cappelletti, Michaels and the unusual 2NT, the negative
#: double. Partner's bid there is a choice or an answer, and my raise says
#: the suit is agreed. Alerts only: no call changes.
SHOWN_FIRST_AGREED = True
_SUPPORT_RE = re.compile(r'^\d+\+ ([\u2660\u2665\u2666\u2663]) support(, agreeing the suit)?')
_SYM_SUIT = {v: k for k, v in SUIT_SYM.items()}


#: ...and a suit I bid before only as an artificial call (Cappelletti's 2♦,
#: a Michaels cuebid, Drury's 2♣) is new when I bid it naturally: it was
#: alerted "6+ ♦, rebidding the suit".
_REBID_RE = re.compile(r'^(\d+\+ [\u2660\u2665\u2666\u2663])(, rebidding the suit\.|\. Rebidding my own suit\.)$')


def _agreed_not_support(player: str, auction: AuctionState, call: str, why: str) -> str:
    bid = parse_bid(call)
    r = _REBID_RE.match(why)
    if r and bid and _bid_only_artificially(player, auction, bid[1]):
        return f"{r.group(1)}, a new suit."
    m = _SUPPORT_RE.match(why)
    if not m or not bid or bid[1] != _SYM_SUIT[m.group(1)]:
        return why
    if not _showed_first(player, auction, bid[1]):
        return why
    rest = why[m.end():]
    if m.group(2) or rest in ('', '.'):
        # Bidding on over partner's choice or answer shows extras (the user,
        # 2026-11-22): game is game values, below it an invitation.
        if gib._is_game_bid(call):
            return f"{m.group(1)} agreed, game values."
        return f"{m.group(1)} agreed, extra values. Invites."
    return f"{m.group(1)} agreed{rest}"


def _showed_first(player: str, auction: AuctionState, strain: str) -> bool:
    """Did a call of mine show `strain`, naming it or not, before partner
    first bid it? (1♣ P 1♦ P 1♥ X 2♥ P 4♥ was "3+ ♥ support" too.)"""
    partner = PARTNERS[player]
    calls = auction.calls
    upto = next((i for i, (w, c) in enumerate(calls)
                 if w == partner and parse_bid(c) and parse_bid(c)[1] == strain), len(calls))
    return any(w == player and (strain in _call_shows(calls, i) or (
        parse_bid(c) and parse_bid(c)[1] == strain and not _call_shows(calls, i)))
        for i, (w, c) in enumerate(calls[:upto]))


def _bid_only_artificially(player: str, auction: AuctionState, strain: str) -> bool:
    """Have I bid `strain` before, and only as calls that showed other suits?"""
    calls = auction.calls
    mine = [i for i, (w, c) in enumerate(calls)
            if w == player and parse_bid(c) and parse_bid(c)[1] == strain]
    return bool(mine) and all(_call_shows(calls, i) and strain not in _call_shows(calls, i)
                              for i in mine)


def _call_shows(calls: list, i: int) -> set:
    """The suits call i shows without naming them, read from the auction
    alone: Cappelletti over their 1NT, Michaels and the unusual 2NT over
    their one-level suit, Drury, our negative double of their suit overcall."""
    who, call = calls[i]
    side = (who, PARTNERS[who])
    bids = [k for k, (_, c) in enumerate(calls[:i]) if c != 'Pass']
    if not bids:
        return set()
    f = bids[0]
    opener, opening = calls[f]
    if opener not in side and len(bids) == 1 and (i == f + 1 or i == f + 3):
        # Our first call, straight over their opening or in the pass-out seat.
        if opening == '1NT':
            return {'2D': {'H', 'S'}, '2H': {'H'}, '2S': {'S'}, '2NT': {'C', 'D'}}.get(call, set())
        lvl, their = parse_bid(opening) if parse_bid(opening) else (0, None)
        if lvl == 1 and their in SUITS:
            if call == '2NT':
                return set([s for s in SUITS if s != their][:2])
            if call == f"2{their}":
                return {'H', 'S'} if their in ('C', 'D') else {'S' if their == 'H' else 'H'}
        return set()
    if (call == '2C' and opener == PARTNERS[who] and opening in ('1H', '1S') and len(bids) == 1
            and i == f + 2 and any(w == who for w, _ in calls[:f])):
        return {opening[1]}                                   # Drury
    if (call == 'X' and opener == PARTNERS[who] and len(bids) == 2 and i == bids[1] + 1
            and parse_bid(opening) and parse_bid(opening)[0] == 1 and parse_bid(opening)[1] in SUITS):
        over = parse_bid(calls[bids[1]][1])
        if over and calls[bids[1]][0] not in side and over[1] in SUITS:
            if gib.MICHAELS_DEFENSE and bids[1] == f + 1 and over == (2, parse_bid(opening)[1]):
                return set()                  # values over Michaels, no suit
            unbid = [s for s in SUITS if s not in (parse_bid(opening)[1], over[1])]
            return set([s for s in unbid if s in ('H', 'S')] or unbid)
    return set()


#: The ceiling on competing over their bid (the user's training deal 30,
#: 2026-11-04: P P 1S 2H 2S 3H 3S 4H 4S 5H 5S 6H 6S 7H, both sides void in
#: the other's suit, so each counted 13-14 tricks and bid one more). A bid
#: over theirs never goes past this level; None leaves it alone. Fresh
#: deals, 3 x 2,000: -0.08, +0.15, +0.03 a board, ending the seven-level
#: runaways (about one board in 3,000). Five measured -0.4, game -0.7 to -1.1.
COMPETE_MAX: int | None = 6
COMPETE_CAP_ALERT = "Not past the {} level in competition."


#: Their five-level save over our constructive major game is doubled, not
#: outbid (seed 9M deal 16: 1♠ (2♠) 3♥ P 4♠ P P (5♥), and West bid 5♠,
#: +650, where 5♥ doubled was down six, +1,700). A five-level bid in our
#: game suit becomes a double when both of us bid before the game, so the
#: game came on values, not as a pre-empt, and the opponents had only
#: passed since our call before it (bid over theirs, it was competitive).
#: False: bid on as before. Off: fresh deals, 3 x 5,000, -0.09, +0.01,
#: +0.03 a board (17, 5, 4 auctions; their 5-level save made doubled, or
#: our 5M made), and ADVANCE_FIRST_ONLY already fixes deal 16.
SAVE_DOUBLE = False
SAVE_DOUBLE_ALERT = "Penalty: their save over our game."


def _save_double(player: str, auction: AuctionState, decision: tuple) -> tuple | None:
    bid = parse_bid(decision[0])
    hb = auction.highest_bid
    if not SAVE_DOUBLE or not bid or bid[0] != 5 or bid[1] not in ('H', 'S') or not hb:
        return None
    if PARTNERSHIP[hb[2]] == PARTNERSHIP[player] or hb[0] != 5 or auction.doubled != 'None':
        return None
    ours = [(w, c) for w, c in auction.calls if PARTNERSHIP[w] == PARTNERSHIP[player] and c != 'Pass']
    game = next((i for i, (_, c) in enumerate(ours) if c == f"4{bid[1]}"), None)
    if game is None or len({w for w, _ in ours[:game + 1]}) < 2 or game < 2:
        return None
    at = next(i for i, (w, c) in enumerate(auction.calls)
              if c == f"4{bid[1]}" and PARTNERSHIP[w] == PARTNERSHIP[player])
    prev = max(i for i in range(at) if PARTNERSHIP[auction.calls[i][0]] == PARTNERSHIP[player]
               and auction.calls[i][1] != 'Pass')
    if any(c != 'Pass' for _, c in auction.calls[prev + 1:at]):
        return None                     # the game was bid over theirs: competing
    if 'X' not in auction.legal_calls():
        return None
    return 'X', SAVE_DOUBLE_ALERT


def _compete_cap(player: str, auction: AuctionState, decision: tuple) -> tuple:
    bid = parse_bid(decision[0])
    hb = auction.highest_bid
    if COMPETE_MAX is None or not bid or not hb or PARTNERSHIP[hb[2]] == PARTNERSHIP[player]:
        return decision
    if bid[0] > COMPETE_MAX:
        return 'Pass', COMPETE_CAP_ALERT.format(COMPETE_MAX)
    if (SIX_OVER_FIVE and bid[0] == 6 and hb[0] == 5 and bid[1] != 'NT'
            and not _our_keycard_ask(player, auction)):
        if SIX_OVER_FIVE_X and auction.doubled == 'None' and 'X' in auction.legal_calls():
            return 'X', SIX_OVER_FIVE_X_ALERT
        return 'Pass', SIX_OVER_FIVE_ALERT
    return decision


def _our_keycard_ask(player: str, auction: AuctionState) -> bool:
    """Has our side asked for keycards (a 4NT with a suit agreed, read with the
    opponents' bids in view)? Then a six is the slam, not competition. Without
    SIX_OVER_FIVE_ASK, any 4NT or 5NT of ours counts, natural ones too."""
    ours = [c for w, c in auction.calls if PARTNERSHIP[w] == PARTNERSHIP[player] and c != 'Pass']
    if not SIX_OVER_FIVE_ASK:
        return any(c in ('4NT', '5NT') for c in ours)
    contest = gib.auction_contest(auction.calls, player) if gib.INTERFERENCE_READ else None
    return any(c == '4NT' and gib.agreed_trump(ours[:i], False, contest) is not None
               and not gib._quantitative(ours[:i]) for i, c in enumerate(ours))


#: No six of a suit over their five-level bid (the user's board, 2026-12-01:
#: E 1♣ (1♥) 2♣ (4♠) 5♣ P P (5♠) 6♣ X, -800 with 5♠ making 11; "bidding
#: 6 over 5 is rarely profitable"). East's 6♣ came from the same count (a
#: spade void read as five tricks) that had already bid 5♣. Fresh deals,
#: seeds 7M/8M/9M x 3,000: +0.24, -0.10, -0.10 a board as bid (12-20
#: auctions a seed); +0.30, -0.06, +0.01 with every failing contested 5+
#: contract scored as doubled, as people would double it. Only after my own
#: five: +0.02 / +0.05, fewer boards. Neutral, kept as the user's pick.
#: Our keycard auctions are not competition: after our 4NT or 5NT a six
#: over their bid is the slam (1H 2NT 4H 4NT 5C (5D) 6H).
#: False is the old behaviour (bid by the count, capped by COMPETE_MAX).
SIX_OVER_FIVE = True
SIX_OVER_FIVE_ALERT = "No six over their five-level bid."
#: Only a keycard ask (4NT with a suit agreed) makes the six a slam; a
#: natural or two-suited 4NT doesn't (PR #79 review). False: any 4NT or 5NT.
SIX_OVER_FIVE_ASK = True
#: The six we don't bid becomes a penalty double of their undoubled five,
#: not a pass that lets their save play undoubled (PR #79 review). Off, the
#: user's pick 2026-12-02: 3 x 2,000 fresh deals -0.10, +0.07, -0.01 a board,
#: and on the user's board it doubled 5♠, which makes.
SIX_OVER_FIVE_X = False
SIX_OVER_FIVE_X_ALERT = "Penalty: no six over their five-level bid."


#: A pass over partner's call still stands (the user's rule, 2026-11-28:
#: every bid reads the whole auction). The rules key "my first call" on
#: our side's non-pass calls, so once I have passed over partner's latest
#: call, and partner has passed since, the next round reaches the same
#: first-call rule as if my pass had never happened: 1♣ X 2♠ P 3♦ P P 3♥
#: on three hearts (ai._advance_double), 1♥ 2NT 3♦ P 4♥ P P 5♦ (gib's
#: two-suiter choice), 2♥ P P 2♠ P 4♠ 5♣ (ai._response's new suit),
#: 1NT P P 2♥ P P 2NT Lebensohl. My pass limited the hand and partner has
#: added nothing, so while their bid is the contract the only calls left
#: are those that say something new from the whole auction:
#:   'pass'  - pass, or double (a double here is for penalty);
#:   'raise' - also a raise of a suit our side has shown, cheapest, to the
#:             three level (competing on the fit);
#:   'two'   - also any natural suit bid at the two level;
#:   'fit'   - only a new suit or notrump is blocked: any bid of a suit our
#:             side has shown, or a cuebid of theirs, still stands.
#: STOOD_FREE_ONLY: only when my pass came over their bid, not a double (a free pass);
#: a pass over partner's uncontested call (1NT P P) said less.
#: None is the old behaviour. Fresh deals, seeds 7M, 8M, 9M x 4,000
#: (2026-11-28): 'pass' -1.90, -3.11 a board and 'raise' -1.33, -1.90 (7M,
#: 8M), as they stop "Competing to the level of our fit"; 'fit' -0.11,
#: +0.17, +0.44 (t -1.1, +1.4, +2.5), with STOOD_FREE_ONLY -0.11, +0.17,
#: +0.35 (t -1.3, +1.7, +2.3). Its steadiest part is the stale takeout
#: double (_advance_double): +0.08, +0.23, +0.13. On: 'fit' with
#: STOOD_FREE_ONLY (the user's pick, 2026-11-28); with a pass of their
#: double not counted as free: -0.10, +0.21, +0.26 (t -1.1, +2.0, +1.8).
STOOD_PASS: str | None = 'fit'
STOOD_FREE_ONLY = True
STOOD_ALERT = "My pass over partner's call stands."


def _stood_over(player: str, auction: AuctionState) -> bool:
    """Have I passed over partner's latest call, with their bid now the
    contract? (Partner has passed since, by definition.)"""
    calls = auction.calls
    pd = PARTNERS[player]
    j = max((i for i, (w, c) in enumerate(calls) if w == pd and c != 'Pass'), default=None)
    if j is None:
        return False
    mine = [i for i in range(j + 1, len(calls)) if calls[i][0] == player]
    if not mine:
        return False
    hb = auction.highest_bid
    if not hb or PARTNERSHIP[hb[2]] == PARTNERSHIP[player]:
        return False
    if STOOD_FREE_ONLY:
        k = mine[0]
        # Over their bid, not their double: a pass of 1NT (X) says "happy
        # to play it", which limits nothing (test_runouts_end_when_they_run_first).
        if not any(w not in (player, pd) and parse_bid(c) for w, c in calls[j + 1:k]):
            return False
    return True


def _stood_pass(player: str, auction: AuctionState, decision: tuple) -> tuple | None:
    if STOOD_PASS is None or decision[0] in ('Pass', 'X', 'XX'):
        return None
    if not _stood_over(player, auction):
        return None
    bid = parse_bid(decision[0])
    if not bid:
        return None
    legal = auction.legal_calls()
    if STOOD_PASS in ('raise', 'two') and bid[1] in SUITS and bid[0] <= 3:
        side = (player, PARTNERS[player])
        shown = {_reads_as(auction.calls, i) for i, (w, c) in enumerate(auction.calls)
                 if w in side and parse_bid(c)}
        if bid[1] in shown and _cheapest(bid[1], 1, legal) == decision[0]:
            return None
    if STOOD_PASS == 'fit':
        # Only a new suit or notrump is blocked: a raise, a competitive
        # rebid of our suit or a cuebid of theirs still shows the fit.
        side = (player, PARTNERS[player])
        named = {_reads_as(auction.calls, i) for i, (w, c) in enumerate(auction.calls)
                 if w in side and parse_bid(c)}
        named |= {parse_bid(c)[1] for w, c in auction.calls if w not in side and parse_bid(c)}
        if bid[1] in SUITS and bid[1] in named:
            return None
    if STOOD_PASS == 'two' and bid[1] in SUITS and bid[0] == 2 \
            and _cheapest(bid[1], 1, legal) == decision[0] and 'rtificial' not in decision[1]:
        return None
    return 'Pass', STOOD_ALERT


def _robot_alerts(auction: AuctionState) -> dict[int, str]:
    """The alerts given on this auction object for the calls actually made.
    An alert depends only on the auction and the call (ARCHITECTURE.md), so a
    remembered one is the call's alert whoever asks."""
    said = auction.__dict__.get('_robot_said', {})
    return {i: why for i, (call, why) in said.items()
            if i < len(auction.calls) and auction.calls[i][1] == call}


def _penalty_or_base(player: str, hand: list[Card], auction: AuctionState,
                     alerts: dict) -> tuple:
    decision = _doubled_or_base(player, hand, auction, alerts)
    hb = auction.highest_bid
    if (hb and auction.doubled == 'X' and hb[2] in (player, PARTNERS[player])
            and parse_bid(decision[0]) and parse_bid(decision[0])[1] == hb[1]
            and alerts.get(len(auction.calls) - 1 - _passes_since_double(auction), '')
            .startswith('Penalty')):
        # Doubled for penalty in our own strain: bidding it again only goes
        # down more. The branches that raise a fit were written when no robot
        # doubled for penalty.
        return 'Pass', "Doubled: no higher in the same strain."
    if (LEFT_IN and hb and auction.doubled == 'X' and hb[2] == player
            and _passes_since_double(auction) == 2
            and parse_bid(decision[0]) and parse_bid(decision[0])[1] == hb[1]):
        # My suit was doubled and the doubler's partner passed: the double is
        # for penalty now, whatever it showed. Bidding the same suit higher
        # only invites the same double one level up. Experts never do it
        # (championship archive: 150 pass, 12 new suit, 7 XX, 0 same suit).
        return 'Pass', "Doubled and left in: no higher in the same suit."
    return decision


def _passes_since_double(auction: AuctionState) -> int:
    n = 0
    for _, call in reversed(auction.calls):
        if call != 'Pass':
            break
        n += 1
    return n


def _doubled_or_base(player: str, hand: list[Card], auction: AuctionState,
                     alerts: dict) -> tuple:
    if PENALTY_DOUBLE and auction.legal_calls():
        if _partner_penalty_stands(player, auction, alerts):
            return 'Pass', "Partner's penalty double stands."
        decision = _ai_bid_explained(player, hand, auction)
        if decision[0] == 'Pass':
            return _penalty_double(player, hand, auction, alerts) or decision
        return decision
    return _ai_bid_explained(player, hand, auction)


def _ai_bid_explained(player: str, hand: list[Card], auction: AuctionState) -> tuple:
    if USE_GIB:
        decision = gib.jam_alert(player, hand, auction, _base_bid_explained(player, hand, auction))
        decision = gib.doubler_guard(player, hand, auction, decision)
        decision = gib.advance_raise_guard(player, hand, auction, decision)
        return _usbc_xx_run(player, hand, auction, decision) or decision
    return _base_bid_explained(player, hand, auction)


def _base_bid_explained(player: str, hand: list[Card], auction: AuctionState) -> tuple:
    legal = auction.legal_calls()
    if not legal:
        return 'Pass', "Pass. No legal call available."

    # GIB 2/1 is the system. The logic below answers only the contested
    # situations GIB's notes leave to judgment. `USE_GIB = False` restores the
    # previous, measured system whole, for comparisons.
    if USE_GIB:
        decision = gib.gib_bid(player, hand, auction)
        if decision:
            if OPENER_OVERCALL_REBID and decision[0] == 'Pass':
                decision = _overcall_rebid_rules(player, hand, auction, legal, decision) or decision
            if NEG_X_NT_RAISE and decision[0] == 'Pass':
                decision = _neg_x_nt_raise(player, hand, auction, legal) or decision
            return decision
    decision = _previous_system(player, hand, auction, legal)
    decision = (_preempt_raise_game(player, hand, auction, legal, decision)
                or _preempt_raise_five(player, hand, auction, legal, decision)
                or _preempt_doubled_raise(player, hand, auction, legal, decision)
                or _reopening_rules(player, hand, auction, legal, decision)
                or _overcall_rebid_rules(player, hand, auction, legal, decision)
                or _expert_gap_rules(player, hand, auction, legal, decision)
                or _usbc_gap_rules(player, hand, auction, legal, decision) or decision)
    if gib.ARTIFICIAL_READ:
        placed = _not_partners_artificial(player, auction, legal)
        if placed and decision[0] in ('Pass', placed[0]):
            decision = placed               # one alert for the call, whichever branch
    hb = auction.highest_bid
    bid = parse_bid(decision[0])
    if (PARTNERS_GAME_STANDS and bid and hb and hb[2] == PARTNERS[player]
            and hb[0] >= _game_level(hb[1]) and bid[0] > hb[0]):
        return 'Pass', "Partner's game stands."
    return decision


#: Opener's game over partner's pre-emptive jump raise in competition,
#: 1x (1y/2y) 3x (P) ?, where GIB hands off and the fallback passed a 19-count
#: as "No extra values." (the 2026-11-24 handoff survey, the user's pick):
#: 4M, or 3NT over a minor with their suit stopped and no shortness, on
#: PREEMPT_RAISE_GAME_JUDGE+ judgement points. The fallback's own 4M there
#: gets the same alert, so 4M says one thing in this auction. Six sets of
#: 3,000 fresh deals: +0.11 a board, ahead on five (judge 18: +0.03).
PREEMPT_RAISE_GAME_JUDGE: int | None = 16


def _seat_view(player: str, auction: AuctionState) -> list:
    """(ours, call) from the first bid on."""
    out, started = [], False
    for w, c in auction.calls:
        if not started and c == 'Pass':
            continue
        started = True
        out.append((w in (player, PARTNERS[player]), c))
    return out


def _preempt_raise_game(player: str, hand: list[Card], auction: AuctionState,
                        legal: list[str], base: tuple) -> tuple | None:
    if PREEMPT_RAISE_GAME_JUDGE is None:
        return None
    v = _seat_view(player, auction)
    calls = [c for _, c in v]
    if not (len(v) == 4 and v[0][0] and not v[1][0] and calls[3] == 'Pass'):
        return None
    opening, over = parse_bid(calls[0]), parse_bid(calls[1])
    if not (opening and over and opening[0] == 1 and opening[1] in SUITS
            and over[1] in SUITS and calls[2] == f"3{opening[1]}"):
        return None
    x, y = opening[1], over[1]
    h = gib.Hand(hand)
    if x in gib.MAJORS:
        game = f"4{x}"
        if base[0] == game or (base[0] == 'Pass' and h.judge >= PREEMPT_RAISE_GAME_JUDGE
                               and game in legal):
            return game, gib._name_the_suit(game, gib.TO_PLAY)
    elif (base[0] == 'Pass' and h.judge >= PREEMPT_RAISE_GAME_JUDGE and h.stopper(y)
          and not h.short() and '3NT' in legal):
        return '3NT', gib.TO_PLAY
    return None


#: ...and when they jump to four of their suit over the raise, 1M (1y/2y)
#: 3M (4y) ?, where GIB hands off and the fallback passed an 18-count (the
#: user's rule, 2026-12-07): opener with extra distribution (six trumps, a
#: second five-card suit or a void in theirs) bids 5M; with extra strength
#: (PREEMPT_RAISE_FIVE_JUDGE+ judgement points) and no extra shape doubles;
#: otherwise passes. 'both', 'five' (5M only), 'x' (double only), None off.
PREEMPT_RAISE_FIVE: str | None = 'five'
PREEMPT_RAISE_FIVE_JUDGE = 16


def _preempt_raise_five(player: str, hand: list[Card], auction: AuctionState,
                        legal: list[str], base: tuple) -> tuple | None:
    if PREEMPT_RAISE_FIVE is None:
        return None
    v = _seat_view(player, auction)
    calls = [c for _, c in v]
    if not (len(v) == 4 and v[0][0] and not v[1][0] and not v[3][0]):
        return None
    opening, over, jump = parse_bid(calls[0]), parse_bid(calls[1]), parse_bid(calls[3])
    if not (opening and over and jump and opening[0] == 1 and opening[1] in gib.MAJORS
            and over[1] in SUITS and over[1] != opening[1] and calls[2] == f"3{opening[1]}"
            and jump == (4, over[1])):
        return None
    m, y = opening[1], over[1]
    if gib.rank_of(f"4{m}") > gib.rank_of(f"4{y}"):
        return None                     # 4M is still there: not a five-level decision
    h = gib.Hand(hand)
    shape = (h.len[m] >= 6 or h.len[y] == 0
             or any(h.len[s] >= 5 for s in SUITS if s not in (m, y)))
    five = f"5{m}"
    if shape and PREEMPT_RAISE_FIVE in ('both', 'five') and five in legal:
        return five, gib._name_the_suit(five, "Extra shape. To play.")
    if (h.judge >= PREEMPT_RAISE_FIVE_JUDGE and PREEMPT_RAISE_FIVE in ('both', 'x')
            and 'X' in legal):
        return 'X', "Penalty: extra values."
    return 'Pass', "No extra values."


#: Responder after partner's pre-empt is doubled, 2x/3x (X) ?, where GIB
#: hands off and the fallback passed every hand, three-card support included
#: (the user's rule, 2026-12-07: raise or pass, for now): with three or more
#: trumps raise to the total trumps' level (six shown by a weak two, seven by
#: a three-level opening; at most gib.LOTT_MAX), otherwise pass.
PREEMPT_DOUBLED_RAISE = True


def _preempt_doubled_raise(player: str, hand: list[Card], auction: AuctionState,
                           legal: list[str], base: tuple) -> tuple | None:
    if not PREEMPT_DOUBLED_RAISE:
        return None
    v = _seat_view(player, auction)
    calls = [c for _, c in v]
    if not (len(v) == 2 and v[0][0] and calls[1] == 'X'):
        return None
    first = next(w for w, c in auction.calls if c != 'Pass')
    opening = parse_bid(calls[0])
    if first == player or not opening or opening[1] not in SUITS:
        return None
    lvl, x = opening
    if not (lvl == 3 or (lvl == 2 and x != 'C')):
        return None
    h = gib.Hand(hand)
    if h.len[x] < 3:
        return 'Pass', f"Fewer than 3 {gib.SYM[x]}."
    total = h.len[x] + (6 if lvl == 2 else 7)
    target = min(total - 6, gib.LOTT_MAX)
    call = next((f"{k}{x}" for k in range(lvl + 1, target + 1) if f"{k}{x}" in legal), None)
    if call is None:
        return 'Pass', f"No room to raise {gib.SYM[x]}."
    call = f"{target}{x}" if f"{target}{x}" in legal else call
    return call, f"3+ {gib.SYM[x]}, competitive."


#: Opener reopens 1x (P) P (1y/2y) ?, where GIB hands off and the fallback
#: always passed (the 2026-11-24 handoff survey, the user's pick): a takeout
#: double on a singleton or void in their suit and REOPENING_X_HCP+, or a
#: second five-card suit with five of mine (14+, a reverse 16+). The passed
#: responder always answers the double, never leaving it in: it raises
#: opener's suit with 3+ (a major) or 4+ (a minor), else bids its longest
#: suit, four-card suits up the line (the user's rules). As first built,
#: partner's fallback left the double in on weak hands and it lost -0.04 a
#: board; answered this way, six sets of 3,000 fresh deals: +0.05.
REOPENING_DOUBLE = True
REOPENING_X_HCP = 14


def _reopening_rules(player: str, hand: list[Card], auction: AuctionState,
                     legal: list[str], base: tuple) -> tuple | None:
    if not REOPENING_DOUBLE:
        return None
    v = _seat_view(player, auction)
    calls = [c for _, c in v]
    h = gib.Hand(hand)
    sym = SUIT_SYM

    # Partner's answer: 1x (P) P (1y/2y) X (P) ?, I am the passed responder.
    if (len(v) == 6 and v[0][0] and calls[1] == 'Pass' and calls[2] == 'Pass'
            and calls[4] == 'X' and calls[5] == 'Pass' and parse_bid(calls[0])
            and parse_bid(calls[3]) and parse_bid(calls[0])[0] == 1
            and parse_bid(calls[3])[0] <= 2 and auction.calls[-4][0] == player):
        x, y = parse_bid(calls[0])[1], parse_bid(calls[3])[1]
        if x not in SUITS or y not in SUITS:
            return None
        raise_alert = f"3+ {sym[x]} support, answering the double."
        if parse_bid(base[0]) and parse_bid(base[0])[1] == x:
            return base[0], raise_alert          # one text for the raise in this auction
        if base[0] != 'Pass':
            return None
        if h.len[x] >= (3 if x in gib.MAJORS else 4):
            call = _cheapest(x, 1, legal)
            if call:
                return call, raise_alert
        own = [s for s in SUITS if s not in (x, y)]
        n = max(h.len[s] for s in own)
        tied = [s for s in own if h.len[s] == n]
        best = min(tied, key=SUITS.index) if n <= 4 else max(tied, key=SUITS.index)
        cheapest = _cheapest(best, 1, legal)
        if not cheapest:
            return None
        call = cheapest
        if _points(eval_hand_sh(hand)['groups']) >= ADVANCE_JUMP_POINTS:
            call = _cheapest(best, parse_bid(cheapest)[0] + 1, legal) or cheapest
        if call != cheapest:
            return call, f"{ADVANCE_JUMP_POINTS}+ points, longest suit, {sym[best]}. Answering the double."
        return call, f"Longest suit other than theirs, {sym[best]}. Answering the double."

    if base[0] != 'Pass':
        return None

    # Opener: 1x (P) P (1y/2y) ?
    if (len(v) == 4 and v[0][0] and calls[1] == 'Pass' and calls[2] == 'Pass'
            and parse_bid(calls[0]) and parse_bid(calls[3])
            and parse_bid(calls[0])[0] == 1 and parse_bid(calls[3])[0] <= 2):
        x, y = parse_bid(calls[0])[1], parse_bid(calls[3])[1]
        if x not in SUITS or y not in SUITS:
            return None
        if h.len[y] <= 1 and h.hcp >= REOPENING_X_HCP and 'X' in legal:
            return 'X', f"Reopening: short in {sym[y]}, {REOPENING_X_HCP}+ HCP."
        if h.len[x] >= 5:
            for s in sorted((s for s in SUITS if s not in (x, y) and h.len[s] >= 5),
                            key=lambda s: -SUITS.index(s)):
                call = _cheapest(s, 1, legal)
                if not call or parse_bid(call)[0] > 2:
                    continue
                reverse = parse_bid(call)[0] == 2 and gib.rank_of(f"1{s}") > gib.rank_of(f"1{x}")
                need = 16 if reverse else 14
                if h.hcp >= need:
                    return call, f"5+ {sym[x]}, 5+ {sym[s]}, {need}+ HCP."
    return None


#: Opener's rebid over a one-level overcall, 1x (P) 1y (1z) ?, where GIB hands
#: off and the fallback passed (the 2026-11-24 handoff survey, the user's
#: rules): 1NT on 12-14 balanced with their suit stopped; on 16+ unbalanced a
#: jump in my own six-card suit or a new four-card suit, a reverse only on 18+
#: or 16+ with 5-5. Responder then rebids a six-card suit over the 1NT, or
#: shows a second four-card suit below a five-card one, and gives preference
#: to my first suit when it holds more of it than of the second. Nine sets of
#: 3,000 fresh deals: +0.004 a board (break-even; the user's pick). The 18-19
#: 2NT lost (2NT P 3m one level too high) and is left out.
OPENER_OVERCALL_REBID = True


def _overcall_rebid_rules(player: str, hand: list[Card], auction: AuctionState,
                          legal: list[str], base: tuple) -> tuple | None:
    if not OPENER_OVERCALL_REBID:
        return None
    v = _seat_view(player, auction)
    calls = [c for _, c in v]
    if len(v) < 4 or not v[0][0] or calls[1] != 'Pass':
        return None
    bids = [parse_bid(c) for c in calls[:4]]
    if not all(bids[i] and bids[i][0] == 1 and bids[i][1] in SUITS for i in (0, 2, 3)):
        return None
    x, y, z = bids[0][1], bids[2][1], bids[3][1]
    h = gib.Hand(hand)
    sym = SUIT_SYM

    # Responder after opener's rebid: 1x (P) 1y (1z) R (P/X) ?
    if (len(v) == 6 and auction.calls[-4][0] == player and calls[5] in ('Pass', 'X')
            and base[0] == 'Pass'):
        r = parse_bid(calls[4])
        if not r:
            return None
        if r[1] == 'NT' and h.len[y] >= 6:
            call = _cheapest(y, 1, legal)
            if call:
                return call, f"6+ {sym[y]}. Rebidding my own suit."
        if r[1] == 'NT' and r[0] == 1 and h.len[y] >= 5:
            # A second four-card suit, below mine, at the two level (the user's rule).
            for s in sorted((s for s in SUITS if s not in (y, z) and h.len[s] >= 4
                             and SUITS.index(s) < SUITS.index(y)),
                            key=lambda s: (-h.len[s], -SUITS.index(s))):
                call = _cheapest(s, 2, legal)
                if call and parse_bid(call)[0] == 2:
                    return call, f"5+ {sym[y]}, 4+ {sym[s]}."
        if r[1] in SUITS and r[1] not in (x, y, z) and h.len[x] > h.len[r[1]]:
            call = _cheapest(x, 1, legal)
            if call and parse_bid(call)[0] <= 3:
                return call, f"Preference for {sym[x]}."
        return None

    # Opener: 1x (P) 1y (1z) ?
    if len(v) != 4 or base[0] != 'Pass':
        return None
    if h.balanced and h.stopper(z):
        if 12 <= h.hcp <= 14 and '1NT' in legal:
            return '1NT', "12-14 HCP, balanced, a stopper in their suit."
        return None
    if h.balanced or h.hcp < 16:
        return None
    if h.len[x] >= 6 and f"3{x}" in legal:
        return f"3{x}", f"6+ {sym[x]}, 16+ HCP."
    for s in sorted((s for s in SUITS if s not in (x, y, z) and h.len[s] >= 4),
                    key=lambda s: (-h.len[s], SUITS.index(s))):
        call = _cheapest(s, 2, legal)
        if not call or parse_bid(call)[0] != 2:
            continue
        if SUITS.index(s) > SUITS.index(x):           # a reverse
            if not (h.hcp >= 18 or (h.hcp >= 16 and h.len[x] >= 5 and h.len[s] >= 5)):
                continue
        return call, f"4+ {sym[s]}, 16+ HCP."
    return None


#: Rules taken from championship play (research, 2026-12-07): replaying
#: 39,586 expert boards (1996-2002) through the robots, these are the gaps
#: (GIB hands off, no defined rule answers) where experts most often made a
#: call the fallback did not. Head to head (seeds 7M-9M, 2,000 deals each;
#: ROBOT_PROGRESS 12-07): the two reopening doubles and the balancing double
#: are on (the user's pick of the positive or neutral ones); the doubler's
#: extras lost and is off.
#: EXPERT_REOPEN_TWO: 1x (1y/2y) P (P) ?, a doubleton in their suit and 3+ in
#: both other suits: double (GIB's own reopening double needs 0-1, or 2 and 15+).
#: EXPERT_REOPEN_THREE: 1x (3y) P (P) ?, 0-1 in their suit and
#: EXPERT_REOPEN_THREE_JUDGE+: double; partner leaves it in with 3+ of theirs,
#: else raises with 3+, else bids a four-card suit.
#: EXPERT_BALANCE_X: 1x (P) 1y (2z) P (P) ?, responder with 0-2 of theirs and
#: EXPERT_BALANCE_X_JUDGE+ doubles; opener leaves it in with 3+ of theirs,
#: else raises y with 3, rebids a five-card x, or bids a four-card suit.
#: EXPERT_DOUBLER_EXTRAS: (1x) X (P) 2y (P) ?, the doubler with extras raises
#: with four (17+, 15+ over a jump), bids 2NT strong balanced with a stopper,
#: or shows a five-card suit (17+).
EXPERT_REOPEN_TWO = True
EXPERT_REOPEN_THREE = True
EXPERT_REOPEN_THREE_JUDGE = 13
EXPERT_REOPEN_THREE_LEAVE: int | None = None   # leave the double in with this many of theirs; None never
EXPERT_BALANCE_X = True
EXPERT_BALANCE_X_JUDGE = 8
EXPERT_DOUBLER_EXTRAS = False
#: EXPERT_ANSWER_NOT_THEIRS: at the two answer spots, another rule's bid of
#: THEIR suit is not kept (`_bids_their_suit`); off, it was alerted natural
#: and partner's robot read it as a cuebid of ours (the PR #83 review).
EXPERT_ANSWER_NOT_THEIRS = True


def _bids_their_suit(call: str, theirs: str) -> bool:
    """A bid of the suit they named, from another rule at an answer spot below.
    The fallback (`_rebid`, `_response`) bids it as its own long suit ("5+ ♣"),
    but partner's robot reads a bid of their suit as a cuebid showing our suit
    (`_reads_as`) and places the contract there: 1♦ P 1♥ (2♣) P P X P 3♣ on
    seven clubs and two hearts went 3♥. The rule answers such a hand itself."""
    bid = parse_bid(call)
    return EXPERT_ANSWER_NOT_THEIRS and bool(bid) and bid[1] == theirs


def _expert_gap_rules(player: str, hand: list[Card], auction: AuctionState,
                      legal: list[str], base: tuple) -> tuple | None:
    if not (EXPERT_REOPEN_TWO or EXPERT_REOPEN_THREE or EXPERT_BALANCE_X
            or EXPERT_DOUBLER_EXTRAS):
        return None
    v = _seat_view(player, auction)
    calls = [c for _, c in v]
    bids = [parse_bid(c) for c in calls]
    h = gib.Hand(hand)
    sym = SUIT_SYM

    def suit(i: int) -> str | None:
        return bids[i][1] if i < len(bids) and bids[i] and bids[i][1] in SUITS else None

    # Opener reopens: 1x (ny) P (P) ?
    if (len(v) == 4 and v[0][0] and bids[0] and bids[0][0] == 1 and suit(0) and suit(1)
            and suit(1) != suit(0) and calls[2] == 'Pass' and calls[3] == 'Pass'
            and base[0] == 'Pass' and 'X' in legal):
        x, y, lvl = suit(0), suit(1), bids[1][0]
        others = [s for s in SUITS if s not in (x, y)]
        if (EXPERT_REOPEN_TWO and lvl <= 2 and h.len[y] == 2
                and all(h.len[s] >= 3 for s in others)):
            return 'X', gib.REOPEN   # GIB's own reopening double: one alert
        if (EXPERT_REOPEN_THREE and lvl == 3 and h.len[y] <= 1
                and h.judge >= EXPERT_REOPEN_THREE_JUDGE):
            return 'X', f"Reopening: short in {sym[y]}, extra values."
        return None

    # Partner answers the three-level reopening: 1x (3y) P (P) X (P) ?
    if (EXPERT_REOPEN_THREE and len(v) == 6 and v[0][0] and auction.calls[-4][0] == player
            and bids[0] and bids[0][0] == 1 and suit(0) and suit(1) and bids[1][0] == 3
            and calls[2] == 'Pass' and calls[3] == 'Pass' and calls[4] == 'X'
            and calls[5] == 'Pass'):
        x, y = suit(0), suit(1)
        answer = "Natural, answering the reopening double."   # whatever the length
        if base[0] != 'Pass' and not _bids_their_suit(base[0], y):
            # Another rule's bid here keeps its call and takes the same words,
            # except a bid of their suit, which partner would read as a cue.
            return base[0], answer
        leave = EXPERT_REOPEN_THREE_LEAVE
        if leave is not None and h.len[y] >= leave:
            return 'Pass', f"Penalty: {leave}+ {sym[y]}."
        if h.len[x] >= 3:
            call = _cheapest(x, 3, legal)
            if call and parse_bid(call)[0] <= 4:
                return call, answer
        for s in sorted((s for s in SUITS if s not in (x, y) and h.len[s] >= 4),
                        key=lambda s: (s not in gib.MAJORS, -h.len[s], SUITS.index(s))):
            call = _cheapest(s, 3, legal)
            if call and parse_bid(call)[0] <= (4 if s in gib.MAJORS else 3):
                return call, answer
        if leave is None or h.len[y] < leave:
            # Never leave it in: the longest other suit, or opener's suit.
            own = [s for s in SUITS if s != y]
            best = max(own, key=lambda s: (h.len[s], s == x, -SUITS.index(s)))
            call = _cheapest(best, 3, legal)
            if call and parse_bid(call)[0] <= 4:
                return call, answer
        return None

    # Responder balances: 1x (P) 1y (2z) P (P) ?
    if (EXPERT_BALANCE_X and len(v) == 6 and v[0][0] and auction.calls[-4][0] == player
            and bids[0] and bids[0][0] == 1 and suit(0) and calls[1] == 'Pass'
            and bids[2] and bids[2][0] == 1 and suit(2) and bids[3] and bids[3][0] == 2
            and suit(3) and suit(3) not in (suit(0), suit(2)) and calls[4] == 'Pass'
            and calls[5] == 'Pass' and base[0] == 'Pass' and 'X' in legal):
        z = suit(3)
        if h.len[z] <= 2 and h.judge >= EXPERT_BALANCE_X_JUDGE:
            return 'X', f"Balancing: short in {sym[z]}."
        return None

    # Opener answers it: 1x (P) 1y (2z) P (P) X (P) ?
    if (EXPERT_BALANCE_X and len(v) == 8 and v[0][0] and auction.calls[-8][0] == player
            and bids[0] and bids[0][0] == 1 and suit(0) and calls[1] == 'Pass'
            and bids[2] and bids[2][0] == 1 and suit(2) and bids[3] and bids[3][0] == 2
            and suit(3) and calls[4] == 'Pass' and calls[5] == 'Pass' and calls[6] == 'X'
            and calls[7] == 'Pass'):
        x, y, z = suit(0), suit(2), suit(3)
        # One alert for every answer, so the call never tells the cards. Every
        # hand is answered here: at most 2 of z, 2 of y, 4 of x and 3 of the
        # fourth suit is 11 cards, so no hand falls through to another rule.
        answer = "Natural, answering partner's balancing double."
        if base[0] != 'Pass' and not _bids_their_suit(base[0], z):
            # Another rule's bid here keeps its call and takes the same words,
            # except a bid of their suit, which partner would read as a cue.
            return base[0], answer
        if h.len[z] >= 3:
            return 'Pass', f"Penalty: 3+ {sym[z]}."
        if h.len[y] >= 3:
            call = _cheapest(y, 2, legal)
            if call and parse_bid(call)[0] <= 3:
                return call, answer
        if h.len[x] >= 5:
            call = _cheapest(x, 2, legal)
            if call and parse_bid(call)[0] <= 3:
                return call, answer
        for s in sorted((s for s in SUITS if s not in (x, y, z) and h.len[s] >= 4),
                        key=lambda s: (-h.len[s], SUITS.index(s))):
            call = _cheapest(s, 2, legal)
            if call and parse_bid(call)[0] <= 3:
                return call, answer
        return None   # never reached: such a hand would hold at most 11 cards

    # The doubler with extras: (1x) X (P) 2y (P) ?
    if (EXPERT_DOUBLER_EXTRAS and len(v) == 5 and not v[0][0] and v[1][0]
            and auction.calls[-4][0] == player and bids[0] and bids[0][0] == 1 and suit(0)
            and calls[1] == 'X' and calls[2] == 'Pass' and bids[3] and bids[3][0] == 2
            and suit(3) and suit(3) != suit(0) and calls[4] == 'Pass' and base[0] == 'Pass'):
        x, y = suit(0), suit(3)
        jump = gib.rank_of(f"1{y}") > gib.rank_of(f"1{x}")
        if h.len[y] >= 4 and h.judge >= (15 if jump else 17):
            call = f"3{y}"
            if call in legal:
                return call, f"4+ {sym[y]}, extra values."
        if h.balanced and h.judge >= 18 and h.stopper(x) and '2NT' in legal:
            return '2NT', f"Strong, balanced, a stopper in {sym[x]}."
        if h.judge >= 17:
            for s in sorted((s for s in SUITS if s not in (x, y) and h.len[s] >= 5),
                            key=lambda s: (-h.len[s], SUITS.index(s))):
                call = _cheapest(s, 2, legal)
                if call and parse_bid(call)[0] <= 3 and (parse_bid(call)[0] == 2
                                                         or gib.rank_of(f"1{s}") < gib.rank_of(f"1{y}")):
                    return call, f"5+ {sym[s]}, extra values."
        return None
    return None


#: Three spots from the expert calls at the robots' gaps on the USBC vugraph
#: deals (2026-12-15, /mnt/project-files/usbc-gaps/; the user's pick).
#: USBC_XX_RUN: the takeout doubler after (1x) X (XX) P (P) passed and left
#: their contract redoubled (57 of 58; every expert bid): it names its longest
#: suit outside theirs, the cheapest to bid of equals, unless it holds 5+ of theirs.
#: USBC_OPENER_NEW_SUIT: opener after 1x (P) 1y (1z), with 4+ cards in a
#: lower fourth suit and at most two of partner's, bids it at the two level
#: where the robot passed. USBC_OVERCALL_NT: the overcaller after
#: (1x) 1y (P) 1z (P), with a stopper in theirs, at most two of advancer's
#: suit, no singleton and USBC_OVERCALL_NT judgement points or more, bids 1NT.
#: Measured (/mnt/project-files/usbc-gap-rules/): on fresh deals the robots
#: never reach the redouble and the others rarely (opener +0.03/0/0 a board);
#: replayed on the USBC deals, the run gains +8.0 IMPs a time (39 auctions,
#: t +6.1), opener's suit -0.7 (15), the overcaller's 1NT -5.0 (5, off).
USBC_XX_RUN = True
USBC_OPENER_NEW_SUIT = True
USBC_OVERCALL_NT: int | None = None


def _usbc_xx_run(player: str, hand: list[Card], auction: AuctionState,
                 decision: tuple) -> tuple | None:
    """(1x) X (XX) P (P) ?: the takeout doubler never leaves it redoubled."""
    if not USBC_XX_RUN:
        return None
    v = _seat_view(player, auction)
    calls = [c for _, c in v]
    if not (len(v) == 5 and not v[0][0] and v[1][0] and auction.calls[-4][0] == player
            and calls[1:] == ['X', 'XX', 'Pass', 'Pass']):
        return None
    first = parse_bid(calls[0])
    if not (first and first[0] == 1 and first[1] in SUITS):
        return None
    x = first[1]
    answer = "Natural, not playing their redouble."
    legal = auction.legal_calls()
    if decision[0] != 'Pass':
        b = parse_bid(decision[0])
        return (decision[0], answer) if b and b[1] in SUITS else None
    h = gib.Hand(hand)
    if h.len[x] >= 5:
        return None
    # The longest, and of equal lengths the cheapest to bid: 1♠ before 2♦ over 1♥.
    opts = [(s, _cheapest(s, 1, legal)) for s in SUITS if s != x]
    s, call = max((o for o in opts if o[1]), key=lambda o: (h.len[o[0]], -gib.rank_of(o[1])))
    return (call, answer) if parse_bid(call)[0] <= 2 else None


def _usbc_gap_rules(player: str, hand: list[Card], auction: AuctionState,
                    legal: list[str], base: tuple) -> tuple | None:
    if not (USBC_OPENER_NEW_SUIT or USBC_OVERCALL_NT is not None):
        return None
    v = _seat_view(player, auction)
    calls = [c for _, c in v]
    bids = [parse_bid(c) for c in calls]
    h = gib.Hand(hand)
    sym = SUIT_SYM

    def suit(i: int) -> str | None:
        return bids[i][1] if i < len(bids) and bids[i] and bids[i][1] in SUITS else None

    # Opener: 1x (P) 1y (1z) ?
    if (USBC_OPENER_NEW_SUIT and len(v) == 4 and v[0][0] and auction.calls[-4][0] == player
            and bids[0] and bids[0][0] == 1 and calls[1] == 'Pass'
            and bids[2] and bids[2][0] == 1 and bids[3] and bids[3][0] == 1
            and suit(0) and suit(2) and suit(3) and len({suit(0), suit(2), suit(3)}) == 3):
        x, y, z = suit(0), suit(2), suit(3)
        w = next(s for s in SUITS if s not in (x, y, z))
        answer = f"4+ {sym[w]}, natural."
        if base[0] == f"2{w}":
            return base[0], answer       # one alert for the call here
        if (base[0] == 'Pass' and SUITS.index(w) < SUITS.index(x) and h.len[w] >= 4
                and h.len[y] <= 2 and f"2{w}" in legal):
            return f"2{w}", answer
        return None

    # Overcaller: (1x) 1y (P) 1z (P) ?
    if (USBC_OVERCALL_NT is not None and len(v) == 5 and not v[0][0] and v[1][0]
            and auction.calls[-4][0] == player and bids[0] and bids[0][0] == 1
            and bids[1] and bids[1][0] == 1 and calls[2] == 'Pass' and bids[3]
            and bids[3][0] == 1 and calls[4] == 'Pass' and suit(0) and suit(1) and suit(3)
            and len({suit(0), suit(1), suit(3)}) == 3):
        x, z = suit(0), suit(3)
        answer = f"Natural: a stopper in {sym[x]}, no fit."
        if base[0] == '1NT':
            return base[0], answer
        if (base[0] == 'Pass' and '1NT' in legal and h.stopper(x) and h.len[z] <= 2
                and min(h.len.values()) >= 2 and h.judge >= USBC_OVERCALL_NT):
            return '1NT', answer
        return None
    return None


#: The negative doubler over opener's 1NT rebid, 1x (1y) X (P) 1NT (P) ?,
#: where GIB's catch-all passed "No game." on every hand (the 2026-12-07 gap
#: map by IMPs lost: par was often 3NT): 2NT invites on NEG_X_NT_RAISE[0]+
#: judgement points, 3NT on NEG_X_NT_RAISE[1]+. Opener, 1x (1y) X (P) 1NT (P)
#: 2NT (P) ?, accepts on NEG_X_NT_ACCEPT+. None: off.
NEG_X_NT_RAISE: tuple | None = (14, 16)
NEG_X_NT_ACCEPT = 14


def _neg_x_nt_raise(player: str, hand: list[Card], auction: AuctionState,
                    legal: list[str]) -> tuple | None:
    v = _seat_view(player, auction)
    calls = [c for _, c in v]
    if len(v) < 6 or not v[0][0] or v[1][0]:
        return None
    b0, b1 = parse_bid(calls[0]), parse_bid(calls[1])
    if not (b0 and b1 and b0[0] == 1 and b1[0] == 1 and b0[1] in SUITS and b1[1] in SUITS
            and calls[2:6] == ['X', 'Pass', '1NT', 'Pass']):
        return None
    h = gib.Hand(hand)
    lo, hi = NEG_X_NT_RAISE
    if len(v) == 6 and auction.calls[-4][0] == player:
        if h.judge >= hi and '3NT' in legal:
            return '3NT', "Game values. To play."
        if h.judge >= lo and '2NT' in legal:
            return '2NT', "Invites 3NT."
        return None
    if (len(v) == 8 and calls[6:8] == ['2NT', 'Pass'] and auction.calls[-4][0] == player
            and h.judge >= NEG_X_NT_ACCEPT and '3NT' in legal):
        return '3NT', "Accepting the invitation."
    return None


def _not_partners_artificial(player: str, auction: AuctionState, legal: list[str]) -> tuple | None:
    """Partner's artificial bid is the highest (a cuebid showing support,
    Drury): passing would play it. Bid the suit it shows, cheapest (a fresh
    deal: 1♣ 2♠ P P 3♣ P 3♠ P, passed in 3♠ doubled once 3♠ read as ♣)."""
    hb = auction.highest_bid
    if not hb or hb[2] != PARTNERS[player]:
        return None
    k = max(i for i, (w, c) in enumerate(auction.calls) if w == hb[2] and parse_bid(c))
    s = _reads_as(auction.calls, k)
    if s is None or s == hb[1]:
        return None
    call = _cheapest(s, hb[0], legal) if s in STRAINS else None
    if call and parse_bid(call)[0] <= 5:
        return call, f"Partner's {auction.calls[k][1]} showed {SUIT_SYM.get(s, s)}: placing the contract."
    return None


def _previous_system(player: str, hand: list[Card], auction: AuctionState,
                     legal: list[str]) -> tuple:
    ev = eval_hand_sh(hand)
    groups = ev['groups']
    best_suit = max(SUITS, key=lambda s: (len(groups[s]), ev['suit_pts'][s],
                                          SUITS.index(s)))
    best_len = len(groups[best_suit])

    partner = PARTNERS[player]
    my_bids = _bids_by(player, auction, raw=True)
    partner_bids = _bids_by(partner, auction, raw=True)
    opponents_bid = any(who not in (player, partner)
                        and (parse_bid(call) or call in ('X', 'XX'))
                        for who, call in auction.calls)

    # Partner doubled and has said nothing else: the double asked a question and
    # this is the answer. It comes before every other branch, because passing a
    # takeout double turns it into a penalty double.
    if (_doubled_by(partner, auction) and not partner_bids and not my_bids
            and not _doubled_by(player, auction)):
        return _advance_double(player, partner, auction, ev, groups, legal)

    if partner_bids and my_bids:
        return _rebid(player, partner, auction, ev, groups, best_suit, best_len, legal)
    if partner_bids:
        return _response(player, partner, auction, ev, groups, best_suit, best_len, legal)
    if my_bids:
        # I have bid and partner has not. This branch used to be missing, which
        # sent the opener into the overcall code to bid its own suit again.
        return _rebid_alone(player, auction, ev, groups, best_suit, best_len, legal)
    if not opponents_bid:
        fourth_seat = (len(auction.calls) == 3
                       and all(call == 'Pass' for _, call in auction.calls))
        return _opening_bid(ev, groups, best_suit, best_len, legal, fourth_seat)

    pts = _points(groups)
    # Never overcall in a suit THEY have bid. It is not a bid any player makes --
    # they are the ones with length there -- and partner cannot tell it from a
    # cuebid. This fired for real: over 1H, a hand with five hearts and 18 points
    # "overcalled" 2H, and over 1D a seven-card diamond hand bid 2D.
    theirs_bid = {s for s in SUITS
                  if _first_namer(auction, s) not in (None, player, partner)}
    own = [s for s in SUITS if s not in theirs_bid]
    if own:
        best_suit = max(own, key=lambda s: (len(groups[s]), ev['suit_pts'][s],
                                            SUITS.index(s)))
        best_len = len(groups[best_suit])
    if own and ev['total_pts'] >= OVERCALL_TRICKS and best_len >= OPEN_SUIT_LENGTH:
        call = _cheapest(best_suit, 1, legal)
        if call:
            level = parse_bid(call)[0]
            # The card asks for more to come in higher: 8+ at the one level,
            # 10+ at the two. Starting higher costs more when it goes wrong.
            need = OVERCALL_POINTS_1 if level == 1 else OVERCALL_POINTS_2
            if level <= 2 and pts >= need:
                return call, (
                    f"{OPEN_SUIT_LENGTH}+ {SUIT_SYM[best_suit]}, "
                    f"{need}+ points. Overcall.")
    # Say which condition actually blocked the overcall. Reporting "not enough
    # points" on a 15-point hand whose real problem is shape is worse than saying
    # nothing -- it teaches the reader something false about the system.
    # Say which condition blocked the overcall, without naming the actual hand.
    # No suit worth naming -- but a strong flat hand still has a call.
    if not _doubled_by(player, auction):
        double = _takeout_double(player, auction, groups, pts, legal)
        if double:
            return double
    if best_len < OPEN_SUIT_LENGTH:
        # "outside theirs" matters: `best_suit` is chosen from suits the
        # opponents have NOT bid, so a hand whose only long suit is their suit
        # reaches here. Without the qualifier the alert denies a suit the hand
        # is holding, which is the same falsehood as the response pass had.
        return 'Pass', "No five-card suit outside theirs to overcall."
    if pts < OVERCALL_POINTS_1:
        return 'Pass', f"Fewer than {OVERCALL_POINTS_1} points."
    return 'Pass', "Not enough to come in at this level."


def ai_bid(player: str, hand: list[Card], auction: AuctionState) -> str:
    """A 2/1-shaped auction: limited raises, a forcing new suit at the two level.

    The auction is a search for trump length -- a trump card is worth about a
    trick (TRUMP_CARD), more than three queens -- and partners each showing their
    longest suit finds the true best fit 94% of the time. The 2/1 skeleton lets partner's bid
    mean different things, so the combined estimate is read off the auction rather
    than assumed; the ceiling keeps that information from being spent on height.
    """
    return ai_bid_explained(player, hand, auction)[0]


# ── Card memory helpers ───────────────────────────────────────────────────────

def _unplayed_values(suit: str, played: list[Card]) -> list[int]:
    """Descending list of card values still in circulation for a suit."""
    gone = {c.value() for c in played if c.suit == suit}
    return [v for v in _ALL_VALUES if v not in gone]


#: `_gap` leaves out the cards of partner's hand in view: declarer's dummy, whose
#: cards no opponent can play between declarer's two highest (K6; measurement
#: switch). A defender's view is dummy, an opponent, so its count is unchanged.
GAP_PARTNER_CARDS = True


def _gap(suit: str, hand: list[Card], played: list[Card],
         partner: list[Card] | None = None) -> int:
    """
    Cards strictly between my two highest in this suit that opponents could hold.
    A gap of 0 means no card can insert between my top and 2nd — safest lead.
    `partner`: partner's cards in view (dummy's, for declarer), left out of the
    count under GAP_PARTNER_CARDS.
    """
    mine = sorted([c.value() for c in hand if c.suit == suit], reverse=True)
    if len(mine) < 2:
        return 99   # singleton — avoid leading if possible
    top, second = mine[0], mine[1]
    ours = {c.value() for c in hand if c.suit == suit}
    if GAP_PARTNER_CARDS and partner:
        ours |= {c.value() for c in partner if c.suit == suit}
    unplayed_not_mine = [
        v for v in _unplayed_values(suit, played)
        if v not in ours
    ]
    return sum(1 for v in unplayed_not_mine if second < v < top)


_FULL_DECK = [Card(s, r) for s in SUITS for r in RANKS]


# ── The table count ──────────────────────────────────────────────────────────
#
# What one seat knows at one moment of the play, worked out once and read by
# every play rule: the cards it can see (its own, and dummy's, or declarer's
# for dummy), the cards played, those still unseen, who has shown out of what,
# how many cards each hand still holds and the lengths the auction showed.
#
# Each rule used to rebuild its own copy of this from `played`, `visible` and
# `history` -- about fifteen copies, each a little different, and some rules
# (the fallback lead, the discards) never built one, so they played blind to
# dummy and to the count (docs/CHALLENGE.md, "The table count"). Now the count
# is the one place a seat's knowledge is derived: a rule asks it, and a test
# (`tests/test_table_count.py`) keeps the derivations here.

# A person's call is read as the robots would mean it (`meanings.gib_alert`),
# and the person may mean something else. On a user's board (6♣ doubled by
# East) South doubled holding one club, the robots read "Penalty: 4+ ♣", and
# with three clubs out no layout was left: `_draw_plan` found no split and
# gave up, so East never drew a trump and North and South made three ruffs.
# A promise the cards prove false is dropped from the count.

#: The table count drops a bidding promise the cards have proved false
#: (measurement switch).
FALSE_PROMISE_DROPPED = True


class TableCount:
    """One seat's knowledge of the table: built once per card by `ai_play`.

    A rule called on its own (a test, or another rule asking what partner
    would do) builds its own from the same arguments `ai_play` takes."""

    def __init__(self, player: str, hand: list[Card], trick: list[tuple[str, Card]],
                 trump: str | None, played: list[Card],
                 visible: dict[str, list[Card]] | None = None,
                 history: list | None = None,
                 shown: dict[str, dict[str, int]] | None = None):
        self.player = player
        self.hand = hand
        self.trick = trick
        self.trump = trump
        self.played = played
        self.visible = visible or {}
        self.history = history
        self.shown = shown
        self.partner = PARTNERS[player]
        i = PLAYERS.index(player)
        #: The opponents on my left (next to play) and right (previous).
        self.left, self.right = PLAYERS[(i + 1) % 4], PLAYERS[(i + 3) % 4]
        #: The cards on this trick, by seat.
        self.down = dict(trick)
        seen = set(played) | {c for _, c in trick} | set(hand)
        for cards in self.visible.values():
            seen |= set(cards)
        #: Every card this seat has seen: played, on the table, its own, in view.
        self.seen = seen
        #: Every card it hasn't, in deck order.
        self.unseen = [c for c in _FULL_DECK if c not in seen]
        #: Cards gone from play: the finished tricks and this one.
        self.gone = set(played) | {c for _, c in trick}
        self._out: dict | None = None
        if shown and FALSE_PROMISE_DROPPED:
            self.shown = self._credible(shown)

    def _credible(self, shown: dict) -> dict:
        """`shown` without the promises the cards have proved false.

        A robot's alert is true of its hand, but a person's call is read as
        the robots would mean it, and the person may mean something else. A
        promise no layout can meet would leave `splits` with no layout and
        `floor` above the cards left, so each rule that asks would give up or
        reason from an impossible hand. So a seat's length in a suit is
        dropped once it has shown out of the suit or the unseen cards can't
        make it up, and the hidden hands' promises in a suit all go when
        together they need more cards than are unseen."""
        hidden = [p for p in PLAYERS if p != self.player and p not in self.visible]
        drop = set()
        for suit in SUITS:
            left = len(self.unseen_in(suit))
            need = {}
            for seat in hidden:
                n = (shown.get(seat) or {}).get(suit, 0) - self.played_in(seat, suit)
                if n <= 0:
                    continue
                if suit in self.out[seat] or n > left:
                    drop.add((seat, suit))
                else:
                    need[seat] = n
            if sum(need.values()) > left:
                drop |= {(seat, suit) for seat in need}
        if not drop:
            return shown
        cleaned = dict(shown)
        for seat, suit in drop:
            cleaned[seat] = {s: n for s, n in cleaned[seat].items() if s != suit}
        return cleaned

    @property
    def out(self) -> dict[str, set[str]]:
        """Suits each seat has shown out of, this trick included."""
        if self._out is None:
            self._out = _shown_out(self.history or [], self.trick)
        return self._out

    def unseen_in(self, suit: str) -> list[int]:
        """The values of the unseen cards of `suit`, low to high."""
        return sorted(c.value() for c in self.unseen if c.suit == suit)

    def outstanding(self, suit: str) -> list[int]:
        """`unseen_in` in deck order (high to low), as the trump and long-suit
        plans enumerate it."""
        return [c.value() for c in self.unseen if c.suit == suit]

    def played_in(self, seat: str, suit: str) -> int:
        """Cards of `suit` that `seat` has played, this trick included."""
        return _played_in(seat, suit, self.history or [], self.trick)

    def floor(self, seat: str, suit: str) -> int:
        """The fewest cards of `suit` `seat` can still hold by its bidding."""
        return (self.shown or {}).get(seat, {}).get(suit, 0) - self.played_in(seat, suit)

    def size(self, seat: str) -> int:
        """Cards `seat` holds besides any it has put on this trick, by the
        tricks played."""
        return 13 - len(self.history) - (seat in self.down)

    def master(self, suit: str) -> Card | None:
        """The suit's highest card still in play, whoever holds it."""
        live = [c for c in _FULL_DECK if c.suit == suit and c not in self.gone]
        return max(live, key=lambda c: c.value()) if live else None

    def dead(self, card: Card, gone: set[Card] | None = None) -> bool:
        """No other seat can play a higher card of this suit: every one is
        gone or mine. `gone` defaults to the cards out of play."""
        return _dead(card, self.hand, self.gone if gone is None else gone)

    def unseen_cards(self, suit: str) -> list[Card]:
        """The unseen cards of `suit`, in deck order."""
        return [c for c in self.unseen if c.suit == suit]

    def splits(self, suit: str, outstanding: list[int]) -> list:
        """Every way the defence's cards in `suit` can lie, as (left, right, weight).

        Rules out a split that gives cards to a defender who has shown out, and
        weights each by how many ways the rest of the unseen cards fill the left
        hand, so a 2-2 split counts for more than 4-0, as in bridge odds.
        """
        left, right = self.left, self.right
        out = self.out
        gone = {p: self.played_in(p, suit) for p in PLAYERS}
        unseen = len(self.unseen)
        slots = len(self.hand)                # every hand holds this many at a lead
        shown = self.shown
        others = unseen - len(outstanding)
        layouts = []
        for n in range(len(outstanding) + 1):
            for picked in combinations(sorted(outstanding), n):
                left_cards = tuple(picked)
                right_cards = tuple(v for v in sorted(outstanding) if v not in picked)
                if (left_cards and suit in out[left]) or (right_cards and suit in out[right]):
                    continue
                if len(left_cards) > slots or len(right_cards) > slots:
                    continue
                if shown and (len(left_cards) + gone[left] < shown.get(left, {}).get(suit, 0)
                              or len(right_cards) + gone[right] < shown.get(right, {}).get(suit, 0)):
                    continue                  # fewer than their bidding showed
                weight = _choose(others, slots - len(left_cards))
                if weight:
                    layouts.append((left_cards, right_cards, weight))
        return layouts

    def fits_auction(self, seat: str, cards: list) -> bool:
        """Could `seat` hold `cards` now and still have bid what it bid?"""
        for suit, n in (self.shown or {}).get(seat, {}).items():
            if sum(1 for c in cards if c.suit == suit) + self.played_in(seat, suit) < n:
                return False
        return True


def _later_holdings(player: str, hand: list[Card], trick: list[tuple[str, Card]],
                    played: list[Card], visible: dict[str, list[Card]],
                    out: dict[str, set[str]] | None = None,
                    count: TableCount | None = None) -> set[Card]:
    """Cards the *opponents* still to act in this trick might hold.

    Partner is skipped: these cards are used to judge how a trick could be taken
    away, and partner taking it is not a loss. When partner's hand is unseen its
    cards still sit in the unseen pool — nothing can separate them — but a
    visible partner (the dummy) is no longer counted as a threat.
    """
    count = count or TableCount(player, hand, trick, None, played, visible)
    i = PLAYERS.index(player)
    later = [PLAYERS[(i + k) % 4] for k in range(1, 4 - len(trick))]
    opponents = [p for p in later if p != PARTNERS[player]]
    pool: set[Card] = set()
    if any(p not in visible for p in opponents):
        pool = set(count.unseen)
    # An opponent who has shown out of a suit holds none of it: drop those
    # cards from what they might play (there is at most one opponent still to
    # act after the second or third hand).
    if out:
        for p in opponents:
            if p not in visible and out.get(p):
                pool = {c for c in pool if c.suit not in out[p]}
    for p in opponents:
        if p in visible:
            pool |= set(visible[p])
    return pool


def _winning_suit(cards: list[Card], trump: str | None) -> str:
    """The suit that decides the trick: trump if any was played, else the led suit."""
    if trump in SUITS and any(c.suit == trump for c in cards):
        return trump
    return cards[0].suit


def _outlook(player: str, card: Card, trick: list[tuple[str, Card]],
             trump: str | None, later: set[Card], void: float = 1.0) -> tuple[str, float]:
    """Who takes the trick if `player` plays `card` now, and how many of the cards
    still to come would pull it away from this partnership.

    Both halves ask resolve_trick rather than reasoning about ranks directly, so
    the lone-card rule, the trump-promotion case and the second-highest rule
    itself cannot drift out of step with the engine.
    """
    plays = trick + [(player, card)]
    holder = resolve_trick(plays, trump)
    suit = _winning_suit([c for _, c in plays], trump)
    ours = (player, PARTNERS[player])
    # Only the deciding suit is counted. A ruff takes the trick whichever card we
    # play, so it is a constant across our candidates: counting it would swamp the
    # differences we are actually choosing between and duck every trick away.
    # A card of another suit than the led one (an overruff) only comes if the
    # opponent is out of the led suit: it counts `void`, the chance of that.
    takers = [c for c in later
              if c.suit == suit
              and resolve_trick(plays + [(_AI_TAG, c)], trump) not in ours]
    follows = sum(1 for c in takers if c.suit == plays[0][1].suit)
    return holder, follows + void * (len(takers) - follows)


# ── Main Play Entry Point ────────────────────────────────────────────────────

def visible_hands(seat: str, contract: dict, hands: dict[str, list[Card]]) -> dict:
    """What `seat` sees besides its own cards, once dummy is down: dummy, and
    for the declaring side declarer's hand as well -- declarer plays both.

    Passing only dummy made the robot declarer play dummy blind to its OWN
    hand: on a user's board dummy overtook declarer's winning jack of hearts
    with the king, fearing a queen that declarer was holding.
    """
    dummy, declarer = contract['dummy'], contract['declarer']
    view = {dummy: hands[dummy]}
    if seat in (dummy, declarer):
        view[declarer] = hands[declarer]
    return view



# ── Declarer looks ahead before drawing trumps ────────────────────────────────
#
# `_draw_plan` weighs the trump suit alone: how many trump tricks each trump
# lead loses. It never asks what the other suits need first (a ruff in the
# short hand, a side suit set up while trumps still control it), and drawing
# at the wrong time cost the declaring side 0.28 tricks a board (v0.1.17,
# 199 deals), 0.23 of it at tricks 2 to 4. A look-ahead does ask: it deals
# the robots' own sampled layouts (`_sampled_totals`) and solves each double
# dummy for two cards only, the trump the plan leads and the card the hand
# leads without the plan, and leads the other card when it takes more tricks
# over the layouts. On 3,778 fresh boards' draws (research/draw_teacher.py)
# it waited on one in five, right on the real deal three times for each time
# wrong. No quick rule copies it (research/draw_rule_fit.py: the best fitted
# rule gained on the boards it was found on and lost on the next 2,000), and
# from 11 cards a hand it takes seconds to minutes, so it runs only from
# DRAW_LOOKAHEAD_CARDS a hand down to where the sampled search starts: trick 4.
# Off: there it still gained a little (2026-12-23, 4,000 fresh deals), but the
# longest wait for the robots at phone speed went from 2.0 to 3.8 s.

#: Declarer and dummy check a trump lead against the card they would lead
#: without `_draw_plan`, over the sampled layouts (measurement switch).
DRAW_LOOKAHEAD = False
#: ...from this many cards a hand (10: trick 4, the sampled search weighing
#: every lead from trick 5).
DRAW_LOOKAHEAD_CARDS = 10
#: Set while the look-ahead asks for the card led without the plan.
_NO_DRAW_PLAN = False


def ai_play(player: str, hand: list[Card], trick: list[tuple[str, Card]],
            trump: str | None, played: list[Card],
            visible: dict[str, list[Card]] | None = None,
            history: list[list[tuple[str, Card]]] | None = None,
            shown: dict[str, dict[str, int]] | None = None) -> Card:
    """The robots' card (`_ai_play`), and the trump-draw look-ahead
    (DRAW_LOOKAHEAD) on top."""
    global _NO_DRAW_PLAN
    card = _ai_play(player, hand, trick, trump, played, visible, history, shown)
    if not (DRAW_LOOKAHEAD and not trick and trump in SUITS and card.suit == trump
            and not _NO_DRAW_PLAN and not _IN_PLAY_REPLAY and history is not None
            and visible and PARTNERS[player] in visible
            and SAMPLED_SEARCH_CARDS < len(hand) <= DRAW_LOOKAHEAD_CARDS):
        return card
    _NO_DRAW_PLAN = True
    try:
        other = _ai_play(player, hand, trick, trump, played, visible, history, shown)
    finally:
        _NO_DRAW_PLAN = False
    if other == card:
        return card
    shown_ = shown if AUCTION_IN_PLAY else None
    totals = _sampled_totals(player, hand, [], trump, played, visible, history,
                             [card, other], shown_)
    if totals and totals[other] > totals[card]:
        return other
    return card


def _ai_play(player: str, hand: list[Card], trick: list[tuple[str, Card]],
             trump: str | None, played: list[Card],
             visible: dict[str, list[Card]] | None = None,
             history: list[list[tuple[str, Card]]] | None = None,
             shown: dict[str, dict[str, int]] | None = None) -> Card:
    """
    played:  all cards from completed previous tricks (card memory).
    visible: hands every seat can see, keyed by seat (dummy, once exposed).
    history: the completed tricks with their seats, which is what shows who
             has run out of a suit. Given it, the last tricks are searched.
    shown:   the fewest cards each seat's bidding showed in each suit
             (`shown_lengths`), so the play can use the auction.
    """
    led_suit = trick[0][1].suit if trick else None
    legal    = legal_plays(hand, led_suit)
    if NO_PEEK_OPENING_LEAD and not trick and not played:
        visible = {}                  # dummy goes down after the opening lead
    if not AUCTION_IN_PLAY:
        shown = None

    count = TableCount(player, hand, trick, trump, played, visible, history, shown)

    if not trick and not played and shown:
        choice = (_partner_suit_lead(player, hand, trump, shown)
                  or (_singleton_lead(hand, trump) if SINGLETON_LEAD else None)
                  or _fit_lead(player, hand, trump, shown, history, visible, count=count))
        if choice is not None:
            return choice
    if not trick:
        sure = ruffed = None
        draw = (_draw_plan(player, hand, trump, played, visible, history, shown, count=count)
                if DRAW_TRUMPS and not _NO_DRAW_PLAN else None)
        choice = ((draw if isinstance(draw, Card) else None)
                  or (_entry_to_draw(player, hand, trump, played, visible, history, shown, count=count)
                      if ENTRY_TO_DRAW else None)
                  or (_ruff_lead(player, hand, trump, played, visible, count=count)
                      if RUFF_LEAD else None)
                  or (_run_long_suit(player, hand, trump, played, visible, history, shown,
                                     count=count)
                      if RUN_LONG_SUIT else None)
                  or (_run_long_suit(player, hand, trump, played, visible, history, shown,
                                     max_losers=float('inf'), count=count)
                      if NT_SET_UP_SUIT and trump not in SUITS else None)
                  or ((ruffed := _ruff_return(player, hand, trump, history, visible, shown,
                                              count=count))
                      if RUFF_RETURN and PARTNERS[player] not in (visible or {}) else None)
                  or ((sure := _sure_lead(player, hand, trump, played, visible, history,
                                         count=count))
                      if SURE_LEAD else None)
                  or (_fit_lead(player, hand, trump, shown, history, visible, count=count)
                      if shown and PARTNERS[player] not in (visible or {}) else None)
                  or (_nt_defence_suit(player, hand, trump, history, visible, count=count)
                      if NT_DEFENCE_SUIT else None)
                  or (_nt_long_lead(player, hand, trump, played, visible)
                      if NT_LONG_LEAD else None))
        if DEFENDER_SUIT_PLAN and choice is not None and choice != sure:
            # A sure trick is cashed as it is; another defence lead (the long
            # suit in notrump) still has its card planned.
            choice = _defender_suit_plan(player, hand, trump, played, visible, history,
                                         shown, choice, count=count) or choice
        if choice is None:
            choice = _fallback_lead(player, hand, trump, played, visible, count)
            if IDLE_TRUMP_FOR_RUFF and choice.suit == trump:
                ruff = _ruff_for_idle_trump(player, hand, trump, played, visible, count=count)
                if ruff is not None:
                    choice = _fallback_lead(player, [c for c in hand if c.suit == ruff],
                                            trump, played, visible, count)
            # COUNT_LEAD never leads a trump for the declaring side, so this
            # also asks whether the hand's own lead (`_lead`) was the idle
            # trump: the count's suit doesn't price partner's lone trump
            # (deal 102: the count chose the Q♣, the K♠ for dummy to ruff is
            # a trick better double dummy).
            if (RUFF_NOT_DRAW and not isinstance(draw, Card)
                    and trump in (choice.suit, _lead(hand, trump, played,
                                              (visible or {}).get(PARTNERS[player])).suit)):
                ruff = _ruff_for_idle_trump(player, hand, trump, played, visible,
                                            count=count, defence_trumps=True)
                if ruff is not None:
                    choice = _fallback_lead(player, [c for c in hand if c.suit == ruff],
                                            trump, played, visible, count)
            if NO_FUTILE_DRAW and draw is _FUTILE_DRAW and choice.suit == trump:
                side = [c for c in hand if c.suit != trump]
                if side:
                    choice = _fallback_lead(player, side, trump, played, visible, count)
            if DEFENDER_SUIT_PLAN:
                choice = _defender_suit_plan(player, hand, trump, played, visible, history,
                                             shown, choice, count=count) or choice
            if SURE_LEAD_DECLARER:
                choice = _sure_lead_declarer(player, hand, trump, played, visible, history,
                                             choice.suit, count=count) or choice
            if FORCE_DUMMY and choice.suit == trump:
                choice = _force_dummy(player, hand, trump, visible, played, count=count) or choice
        if TENACE_LEAD and played and choice not in (sure, ruffed):
            choice = _away_from_tenace(player, hand, trump, played, visible, history,
                                       shown, choice, count=count)
    elif len(trick) == 3:
        choice = _play_last(legal, trick, trump, hand, played, count=count)
        if LAST_SUIT_PLAN and visible and PARTNERS[player] in visible:
            choice = _last_suit_plan(player, hand, legal, trick, trump, played, visible,
                                     history, shown, choice, count=count)
        elif FOURTH_HAND_PLAN and visible:
            choice = _third_hand_plan(player, hand, legal, trick, trump, played, visible,
                                      history, shown, choice, count=count)
    else:
        out = count.out if SHOWOUT_MIDDLE and history is not None else None
        later = _later_holdings(player, hand, trick, played, visible or {}, out, count=count)
        void = (_void_chance(player, hand, trick, played, visible or {}, history,
                             out or count.out, count=count)
                if RUFF_IF_FOLLOWS and history is not None and len(trick) == 2 else 1.0)
        choice = _middle_play(player, legal, trick, trump, later, void)
        if THIRD_SEES_LAST and len(trick) == 2 and visible:
            choice = _third_sees_last(player, legal, trick, trump, visible, choice)
        if THIRD_HAND_PLAN and len(trick) == 2 and visible:
            choice = _third_hand_plan(player, hand, legal, trick, trump, played, visible,
                                      history, shown, choice, count=count)
        if (DECLARER_THIRD_PLAN and len(trick) == 2 and visible
                and PARTNERS[player] in visible):
            choice = _declarer_third_plan(player, hand, legal, trick, trump, played,
                                          visible, history, shown, choice, count=count)

    partner = PARTNERS[player]
    if len(trick) == 1 and visible and partner in visible and len(legal) > 1:
        choice = _cover_for_partner(player, hand, legal, trick, trump, played,
                                    visible, choice, history, shown, count=count)

    elif (SECOND_HAND_COVER and len(trick) == 1 and visible and len(legal) > 1
            and (PLAYERS[(PLAYERS.index(player) + 1) % 4] in visible
                 or (SECOND_HAND_COVER_DUMMY_LED
                     and trick[0][0] in visible and player not in visible))):
        choice = _cover_unseen_partner(player, hand, legal, trick, trump, played,
                                       visible, history, choice, shown, count=count)

    if RUFF_KEEPS_DRAW and trick:
        choice = _ruff_for_draw(player, hand, trick, trump, played, visible, history,
                                shown, choice, count=count) or choice

    if LOCATED_SUIT_PLAN and trick:
        choice = _located_suit_plan(player, hand, legal, trick, trump, played, visible,
                                    history, choice, count=count)

    searched = (history is not None and visible and len(legal) > 1
                and len(hand) <= (DEEP_ENDGAME_CARDS if DEEP_ENDGAME else ENDGAME_CARDS))
    if COUNT_DISCARD and trick and history is not None and not searched:
        choice = _count_discard(player, hand, trick, trump, visible, choice, count) or choice

    if DISCARD_SUIT_PLAN and trick:
        choice = _discard_suit_plan(player, hand, trick, trump, played, visible,
                                    history, choice, count=count)

    if (not searched and SAMPLED_SEARCH
            and history is not None and visible and len(legal) > 1
            and len(hand) <= _sampled_from(player, trick, trump, visible)):
        totals = _sampled_totals(player, hand, trick, trump, played, visible,
                                 history, legal, shown, count=count)
        if totals:
            best = max(totals.values())
            tied = [c for c in legal if totals[c] == best]
            if choice not in tied:
                choice = min(tied, key=lambda c: c.value())

    if searched:
        totals = _endgame_totals(player, hand, trick, trump, played, visible,
                                 history, legal, shown, count=count)
        if totals:
            best = max(totals.values())
            tied = [c for c in legal if totals[c] == best]
            if choice not in tied:
                choice = min(tied, key=lambda c: c.value())
    return choice


# ── Second hand, partner last and in view ────────────────────────────────────
#
# `_middle_play` judges a card as if nobody after the next opponent mattered.
# With partner fourth and partner's hand VISIBLE (declarer and dummy see each
# other), that misses the play this game turns on: covering high so that
# partner's middle card becomes second-highest. On a user's 3NT North led the
# 8C, East held K64 with dummy's 9C to come; the king makes the nine win, and
# low lets the eight hold. Scored over the layouts declarer could see, low
# cost 1.5 tricks. So each card is scored by how many of the third player's
# possible cards still leave partner a winning reply -- partner's cards are
# known, the third player's are only the ones declarer cannot see.

#: Second hand, partner last and in view, discards rather than ruffs when the
#: discard wins the trick as often (deal 52, 4S by East: the JS ruffed a heart
#: dummy would have ruffed with a small spade, and North's QS made).
RUFF_TIE_DISCARD = True


def _cover_for_partner(player: str, hand: list[Card], legal: list[Card],
                       trick: list[tuple[str, Card]], trump: str | None, played: list[Card],
                       visible: dict[str, list[Card]], choice: Card,
                       history: list | None = None, shown: dict | None = None,
                       count: TableCount | None = None) -> Card:
    count = count or TableCount(player, hand, trick, trump, played, visible, history, shown)
    partner = PARTNERS[player]
    third = PLAYERS[(PLAYERS.index(player) + 1) % 4]
    led = trick[0][1].suit
    if third in visible:
        candidates = list(visible[third])
    else:
        # The whole hand, not just the legal cards: following suit, this hand's
        # other suits are still its own, never the third player's ruff or discard.
        candidates = list(count.unseen)
    follows = [c for c in candidates if c.suit == led]
    # A follow if they can; otherwise one ruff (if trump is live) and one discard.
    options = follows[:]
    if not follows or third not in visible:
        if trump in SUITS and trump != led:
            ruffs = [c for c in candidates if c.suit == trump]
            if ruffs:
                options.append(min(ruffs, key=lambda c: c.value()))
        discards = [c for c in candidates if c.suit not in (led, trump)]
        if discards:
            options.append(min(discards, key=_card_order))
    if not options:
        return choice
    ours = (player, partner)

    def score(card: Card) -> int:
        wins = 0
        for opp in options:
            plays = trick + [(player, card), (third, opp)]
            if any(resolve_trick(plays + [(partner, reply)], trump) in ours
                   for reply in legal_plays(visible[partner], led)):
                wins += 1
        return wins

    scores = {c: score(c) for c in legal}
    best = max(scores.values())
    tied = [c for c in legal if scores[c] == best]
    if RUFF_TIE_DISCARD and trump in SUITS and led != trump:
        # A ruff that wins no more often than a discard spends a trump for
        # nothing: partner, last, takes the trick either way.
        side = [c for c in tied if c.suit != trump]
        if side and len(side) < len(tied):
            tied = side
    if (COVER_SUIT_PLAN and COVER_KEEP_MASTER and len(tied) > 1
            and all(c.suit == led for c in tied)):
        # The suit's top unplayed card isn't spent on a tie: of 26 second-hand
        # cards the plan chose that way, 1 was better double dummy, 6 worse
        # (its value outside the suit, which the plan can't see).
        top = count.master(led)
        if top in tied and top != choice:
            tied.remove(top)
    if COVER_SUIT_PLAN and len(tied) > 1:
        planned = _cover_suit_plan(player, hand, tied, trick, trump, played, visible,
                                   history, shown, count=count)
        if planned:
            top = max(planned.values())
            tied = [c for c in tied if planned[c] == top]
            if COVER_PLAN_LOW:
                return min(tied, key=lambda c: c.value())
    if choice in tied:
        return choice
    return min(tied, key=lambda c: c.value())


# ── Second hand keeps the card that wins later ───────────────────────────────
#
# Board 26, 2S by East: North (a lead-directing double, 5+ hearts) led the KH
# with A-8-3 left, South had shown out by the count, East held T-6 and dummy
# 9-7 played last. The T and the 6 both win the trick (dummy's 7 is second-
# highest under the 6), so `_cover_for_partner` kept the T. But the T and
# dummy's 9 together win another heart later; the 6 and 9 don't. So when two
# cards score the same on this trick, the suit is played out over every layout
# of its unseen cards (fitting who has shown out and the auction's floors:
# the count), as `_defender_suit_plan` does for the defence, and the card
# that takes the most tricks in the suit on average is played. The model is
# the defence plan's with the sides swapped and no ruffs.

#: Second hand, partner last and in view, breaks a tie between cards that do
#: as well on the trick by playing the suit out (measurement switch).
COVER_SUIT_PLAN = True
#: ...and of the cards the plan rates best, plays the lowest (second hand
#: low), not the one `_middle_play` chose (measurement switch).
COVER_PLAN_LOW = True
#: Fourth hand on the side that sees partner (declarer and dummy) breaks a tie
#: between cards that keep the trick by the same plan (measurement switch).
LAST_SUIT_PLAN = True
#: Second hand doesn't spend the suit's top unplayed card to break a tie
#: (measurement switch).
COVER_KEEP_MASTER = True


def _cover_suit_plan(player: str, hand: list[Card], tied: list[Card],
                     trick: list[tuple[str, Card]], trump: str | None, played: list[Card],
                     visible: dict[str, list[Card]], history: list | None,
                     shown: dict | None, count: TableCount | None = None) -> dict | None:
    """Our tricks in the led suit after playing each card of `tied`, summed over
    the layouts of the suit's unseen cards between the two opponents; None when
    the plan doesn't apply. Partner's hand must be in view."""
    led = trick[0][1].suit
    partner = PARTNERS[player]
    if (history is None or partner not in visible or any(c.suit != led for c in tied)
            or any(c.suit == trump for _, c in trick[1:] if c.suit != led)):
        return None                     # (a ruff already down decides the trick)
    i = PLAYERS.index(player)
    # Seats 0 and 2 are ours (`_plan_trick` maximises them): me, the next
    # player, partner, the one before me.
    seat = {PLAYERS[(i + k) % 4]: k for k in range(4)}
    left, right = PLAYERS[(i + 1) % 4], PLAYERS[(i + 3) % 4]
    if left in visible or right in visible:
        return None
    count = count or TableCount(player, hand, trick, trump, played, visible, history, shown)
    unseen_suit = count.unseen_in(led)
    if len(unseen_suit) > SUIT_PLAN_MAX_UNSEEN:
        return None
    out = count.out
    # No ruffs: a void hand discards. A ruff takes the trick whichever card we
    # keep, so it only drowns the difference being chosen between (on board 26
    # every later heart was South's ruff, and the T and the 6 came out even).
    ruffs = (False, False, False, False)
    down = count.down
    size = {p: count.size(p) for p in (left, right)}
    others = len(count.unseen) - len(unseen_suit)
    floor = {p: count.floor(p, led) for p in (left, right)}

    def held(p: str, cards) -> tuple:
        # A card already down this trick stays in its hand until the trick ends.
        extra = (down[p].value(),) if p in down and down[p].suit == led else ()
        return tuple(sorted(tuple(cards) + extra))

    own = held(player, (c.value() for c in hand if c.suit == led))
    theirs = held(partner, (c.value() for c in visible[partner] if c.suit == led))
    plays = [(seat[p], c.value() if c.suit == led else None) for p, c in trick]
    order = [seat[p] for p, _ in trick] + [0] + [k for k in range(1, 4)
                                                 if k not in {seat[p] for p, _ in trick}]
    memo = _SUIT_PLAN_MEMO
    if len(memo) > _TRUMP_MEMO_MAX:
        memo.clear()
    totals = {c: 0 for c in tied}
    weights = 0
    for n in range(len(unseen_suit) + 1):
        for picked in combinations(unseen_suit, n):
            to_left = tuple(picked)
            to_right = tuple(v for v in unseen_suit if v not in picked)
            if (to_left and led in out[left]) or (to_right and led in out[right]):
                continue
            if len(to_left) > size[left] or len(to_right) > size[right]:
                continue
            if len(to_left) < floor[left] or len(to_right) < floor[right]:
                continue
            weight = _choose(others, size[left] - len(to_left))
            if not weight:
                continue
            hands = (own, held(left, to_left), theirs, held(right, to_right))
            weights += weight
            for c in tied:
                totals[c] += weight * _plan_trick(hands, ruffs, plays + [(0, c.value())],
                                                  order, memo)
    return totals if weights else None


def _last_suit_plan(player: str, hand: list[Card], legal: list[Card],
                    trick: list[tuple[str, Card]], trump: str | None, played: list[Card],
                    visible: dict[str, list[Card]], history: list | None,
                    shown: dict | None, choice: Card, count: TableCount | None = None) -> Card:
    """Of the cards that keep the trick for us, the one the suit plan rates best
    (`choice` when it is among them)."""
    ours = (player, PARTNERS[player])
    winning = [c for c in legal if resolve_trick(trick + [(player, c)], trump) in ours]
    if (PARTNER_WINS_NO_RUFF and trump in SUITS and choice.suit != trump
            and not any(c.suit == trick[0][1].suit for c in legal)):
        winning = [c for c in winning if c.suit != trump]   # no ruff of partner's trick
    if choice not in winning or len(winning) < 2:
        return choice
    planned = _cover_suit_plan(player, hand, winning, trick, trump, played, visible,
                               history, shown, count=count)
    if not planned:
        return choice
    top = max(planned.values())
    if planned[choice] == top:
        return choice
    return min((c for c in winning if planned[c] == top), key=lambda c: c.value())


# ── Declarer's side third hand, the suit counted ─────────────────────────────
#
# Third hand on the declaring side played `_middle_play`'s card: the cheapest
# one that keeps this trick, and nothing else. It never counted the suit. On
# challenge deal 13, 4S by South, trick 2, dummy led the 9S, East covered with
# the TS, and South held AKQJ86 with dummy's 5S left and West's 732 unseen. The
# 8 and the 6 both leave the nine second-highest, so the six went; but the
# eight keeps the 6 to sandwich West's 7 on the next round (dummy's 5, South's
# 6) and the six gives West a second trump trick: double dummy 10 tricks
# against 9. Declarer sees both hands, so the suit is played out over every
# layout of its unseen cards between the two defenders (`_cover_suit_plan`),
# this trick included, and the card that takes the most tricks in it is
# played, as fourth hand already does. Only the trump suit and notrump: in a
# side suit of a trump contract the plan can't see a defender's ruff.

#: Third hand on the declaring side picks its card of the trump suit (or in
#: notrump) by playing the suit out over the unseen layouts (measurement
#: switch): 0 off, 1 trumps and notrump, 2 any suit.
DECLARER_THIRD_PLAN = 1


def _declarer_third_plan(player: str, hand: list[Card], legal: list[Card],
                         trick: list[tuple[str, Card]], trump: str | None,
                         played: list[Card], visible: dict[str, list[Card]],
                         history: list | None, shown: dict | None, choice: Card,
                         count: TableCount | None = None) -> Card:
    """The card of `legal` that takes the most tricks in the led suit, summed
    over the layouts of its unseen cards; `choice` when it is among the best,
    or the plan doesn't apply."""
    led = trick[0][1].suit
    if len(legal) < 2 or any(c.suit != led for c in legal):
        return choice
    if DECLARER_THIRD_PLAN < 2 and trump in SUITS and led != trump:
        return choice
    planned = _cover_suit_plan(player, hand, legal, trick, trump, played, visible,
                               history, shown, count=count)
    if not planned:
        return choice
    top = max(planned.values())
    if planned[choice] == top:
        return choice
    return min((c for c in legal if planned[c] == top), key=lambda c: c.value())


# ── Every card of the suit located ───────────────────────────────────────────
#
# Once a hidden hand has shown out of a suit, a player who sees dummy knows
# where every remaining card of it lies, and can play the suit out exactly. On
# a user's 4H, trick 5, South led the 8H, West showed out and dummy's 9H took
# the trick whatever East played; East held T5 with dummy 42 and South AQ6
# still to come. The rules played the 5 (lowest, no card wins), but the five
# sandwiched between South's honour and dummy's small heart always becomes
# second-highest: the ten keeps a trump trick and the five gives it up. So with
# the suit's cards all placed and nobody able to ruff it (the trump suit, or
# notrump), each card is scored by the suit played out (`_plan_trick`), this
# trick included, and the card that takes the most tricks in it is played.

#: Second, third and fourth hand play a suit whose cards are all located by
#: playing it out (measurement switch): 0 off, 1 trumps and notrump only,
#: 2 any suit (a later ruff is ignored).
LOCATED_SUIT_PLAN = 1


def _located_suit_plan(player: str, hand: list[Card], legal: list[Card],
                       trick: list[tuple[str, Card]], trump: str | None,
                       played: list[Card], visible: dict[str, list[Card]] | None,
                       history: list | None, choice: Card,
                       count: TableCount | None = None) -> Card:
    """The card of `legal` that takes the most tricks in the led suit when every
    card of it is located; `choice` when it is among the best, or the plan
    doesn't apply."""
    if not trick or not visible or history is None or len(legal) < 2:
        return choice
    led = trick[0][1].suit
    if any(c.suit != led for c in legal):
        return choice
    if LOCATED_SUIT_PLAN < 2 and trump in SUITS and led != trump:
        return choice
    if any(c.suit == trump and c.suit != led for _, c in trick[1:]):
        return choice                   # a ruff already down decides the trick
    count = count or TableCount(player, hand, trick, trump, played, visible, history)
    unseen = tuple(count.unseen_in(led))
    out = count.out
    hidden = [p for p in PLAYERS if p != player and p not in visible and led not in out[p]]
    if unseen and len(hidden) != 1:
        return choice
    i = PLAYERS.index(player)
    seat = {PLAYERS[(i + k) % 4]: k for k in range(4)}
    down = count.down

    def held(p: str) -> tuple:
        if p == player:
            vals = [c.value() for c in hand if c.suit == led]
        elif p in visible:
            vals = [c.value() for c in visible[p] if c.suit == led]
        else:
            vals = list(unseen) if p in hidden else []
        if p in down and down[p].suit == led:
            vals.append(down[p].value())
        return tuple(sorted(vals))

    hands = tuple(held(PLAYERS[(i + k) % 4]) for k in range(4))
    ruffs = (False, False, False, False)
    plays = [(seat[p], c.value() if c.suit == led else None) for p, c in trick]
    order = [seat[p] for p, _ in trick] + [0] + [k for k in range(1, 4)
                                                 if k not in {seat[p] for p, _ in trick}]
    memo = _SUIT_PLAN_MEMO
    if len(memo) > _TRUMP_MEMO_MAX:
        memo.clear()
    score = {c: _plan_trick(hands, ruffs, plays + [(0, c.value())], order, memo)
             for c in legal}
    best = max(score.values())
    if score[choice] == best:
        return choice
    return min((c for c in legal if score[c] == best), key=lambda c: c.value())


# ── Which card of a located suit to discard ─────────────────────────────────
#
# The user's board (challenge deal 206, 3H by East, trick 5): East led the KH
# and South, out of trumps, discarded from AJ752 with dummy's 43 the only other
# spades left (all seven others had been seen). The fallback (`_shed`) threw the
# lowest card, the 2, as in ordinary bridge. But in this game the LOWER card
# wins a trick only two hands follow to: the 2 was the one spade under dummy's
# 4 and 3, so it beat dummy's spades, and without it both of them became
# winners. The ace beats nothing of dummy's and costs only length. So once
# every card of the discard's suit is placed (seen, or with the one hidden hand
# that hasn't shown out), the suit is played out (`_plan_suit`) with each of
# our cards of it gone, and if throwing the chosen card loses a trick there,
# the highest card whose loss costs nothing goes instead. The suit to discard
# from stays the fallback's choice.

#: A discard from a suit whose cards are all located keeps the card that
#: takes a trick in it (measurement switch).
DISCARD_SUIT_PLAN = True


def _discard_suit_plan(player: str, hand: list[Card], trick: list[tuple[str, Card]],
                       trump: str | None, played: list[Card],
                       visible: dict[str, list[Card]] | None, history: list | None,
                       choice: Card, count: TableCount | None = None) -> Card:
    """The card of discard `choice`'s suit to throw: `choice` unless the suit,
    every card located, shows it takes a trick some other card of it doesn't."""
    if not visible or history is None:
        return choice
    suit = choice.suit
    if suit == trick[0][1].suit or (trump in SUITS and suit == trump):
        return choice
    mine = [c for c in hand if c.suit == suit]
    if len(mine) < 2:
        return choice
    count = count or TableCount(player, hand, trick, trump, played, visible, history)
    unseen = tuple(count.unseen_in(suit))
    out = count.out
    hidden = [p for p in PLAYERS if p != player and p not in visible and suit not in out[p]]
    if unseen and len(hidden) != 1:
        return choice
    i = PLAYERS.index(player)
    order = [PLAYERS[(i + k) % 4] for k in range(4)]

    def held(p: str) -> tuple:
        if p in visible and p != player:
            return tuple(sorted(c.value() for c in visible[p] if c.suit == suit))
        return unseen if p in hidden else ()

    others = [held(p) for p in order[1:]]
    if not any(others[k] for k in (0, 2)):
        return choice                   # the opponents hold none: every card is length
    # Played out without ruffs: a ruff takes the same trick whichever card of
    # the suit was thrown, and counting ruffs as unlimited (as the lead plan
    # does) scores every card of a suit an opponent is void in alike.
    ruffs = (False, False, False, False)
    memo = _SUIT_PLAN_MEMO
    if len(memo) > _TRUMP_MEMO_MAX:
        memo.clear()
    score = {}
    for c in mine:
        rest = tuple(sorted(d.value() for d in mine if d != c))
        score[c] = _plan_suit((rest,) + tuple(others), ruffs, None, memo)
    best = max(score.values())
    if score[choice] == best:
        return choice
    return max((c for c in mine if score[c] == best), key=lambda c: c.value())


# ── Second hand, dummy third and partner last, unseen ────────────────────────
#
# With partner's hand hidden, `_middle_play` scores a card by what dummy can do
# to it and stops there. On a user's board West led the TS, North held AJ83 and
# dummy 96: the 8 holds unless dummy plays the 9, which it does, and partner can
# never get the trick back. The jack or ace makes the ten second-highest for
# now, and since dummy holds nothing above the nine, partner's king or queen
# then pushes North's card into second place. So the suit is played out over
# every layout of its unseen cards between partner and declarer, as
# `_cover_suit_plan` does with partner in view, and the card that takes the
# most tricks in it is played: here the ace, the one card that saves two tricks
# double dummy (the jack wins this trick but strands the ace). Judging only
# this trick's chance picked the jack and gained half as much.

#: Second hand, dummy third and partner unseen, picks its card by partner's
#: chances (measurement switch). The first version judged one trick: +0.061 and
#: +0.041 tricks a board seated (library, fresh deals); playing the suit out
#: picks the ace on the user's board and measured +0.081 and +0.059.
SECOND_HAND_COVER = True
#: Of the cards the suit plan scores within COVER_PARTNER_SIGHT_SHARE of its
#: best, second hand plays the one with partner's best one-trick chances, the
#: lowest of those: the plan lets partner see every card of the suit, and
#: partner can't, so the cover that lets partner's honour win can beat the low
#: card a sighted partner would play round (measurement switch). Head to head
#: on the library: -0.028 declarer tricks a board (t -0.81, 1,631 boards
#: changed). Off by the user's choice (2026-12-22): combined with the other
#: v0.1.16 rules, the first card it changed was worse double dummy on 353 of
#: 3,184 boards and better on 58 (net figures hid it: both sides' mistakes
#: cancel). A share of 0.10 covers with the Q♥ there.
COVER_PARTNER_SIGHT = False
COVER_PARTNER_SIGHT_SHARE = 0.15
#: ...and also when dummy led, declarer third and partner last, both unseen
#: (measurement switch; seated +0.045 and +0.051 tricks a board, library and
#: fresh deals, gross defence mistakes 2.41 -> 2.29): the suit is played out over the layouts of its unseen
#: cards between declarer and partner. On a user's board dummy led the 9♣ to
#: East's K T 7 4 3 over declarer's A Q 8 5 2: the T saves two tricks double
#: dummy, and `_middle_play` played the 3.
SECOND_HAND_COVER_DUMMY_LED = True


def _unseen_partner_plan(player: str, hand: list[Card], cards: list[Card],
                         trick: list[tuple[str, Card]], trump: str | None, played: list[Card],
                         visible: dict[str, list[Card]], history: list | None,
                         shown: dict | None, count: TableCount | None = None) -> dict | None:
    """Our tricks in the led suit after each of `cards`, summed over the layouts
    of the suit's unseen cards between partner and declarer (`_cover_suit_plan`
    with partner's hand the hidden one and dummy's in view); None when the plan
    doesn't apply."""
    led = trick[0][1].suit
    partner = PARTNERS[player]
    if history is None or any(c.suit != led for c in cards):
        return None
    i = PLAYERS.index(player)
    seat = {PLAYERS[(i + k) % 4]: k for k in range(4)}
    left, right = PLAYERS[(i + 1) % 4], PLAYERS[(i + 3) % 4]
    if partner in visible or (left in visible) == (right in visible):
        return None
    shown_seat, right = (left, right) if left in visible else (right, left)
    count = count or TableCount(player, hand, trick, trump, played, visible, history, shown)
    unseen_suit = count.unseen_in(led)
    if len(unseen_suit) > SUIT_PLAN_MAX_UNSEEN:
        return None
    out = count.out
    ruffs = (False, False, False, False)
    down = count.down
    size = {p: count.size(p) for p in (partner, right)}
    others = len(count.unseen) - len(unseen_suit)
    floor = {p: count.floor(p, led) for p in (partner, right)}

    def held(p: str, vals) -> tuple:
        extra = (down[p].value(),) if p in down and down[p].suit == led else ()
        return tuple(sorted(tuple(vals) + extra))

    own = held(player, (c.value() for c in hand if c.suit == led))
    dummy = held(shown_seat, (c.value() for c in visible[shown_seat] if c.suit == led))
    plays = [(seat[p], c.value() if c.suit == led else None) for p, c in trick]
    order = [seat[p] for p, _ in trick] + [0] + [k for k in range(1, 4)
                                                 if k not in {seat[p] for p, _ in trick}]
    memo = _SUIT_PLAN_MEMO
    if len(memo) > _TRUMP_MEMO_MAX:
        memo.clear()
    totals = {c: 0 for c in cards}
    weights = 0
    for n in range(len(unseen_suit) + 1):
        for picked in combinations(unseen_suit, n):
            to_partner = tuple(picked)
            to_right = tuple(v for v in unseen_suit if v not in picked)
            if (to_partner and led in out[partner]) or (to_right and led in out[right]):
                continue
            if len(to_partner) > size[partner] or len(to_right) > size[right]:
                continue
            if len(to_partner) < floor[partner] or len(to_right) < floor[right]:
                continue
            weight = _choose(others, size[partner] - len(to_partner))
            if not weight:
                continue
            hands = ((own, dummy, held(partner, to_partner), held(right, to_right))
                     if shown_seat == left else
                     (own, held(right, to_right), held(partner, to_partner), dummy))
            weights += weight
            for c in cards:
                totals[c] += weight * _plan_trick(hands, ruffs, plays + [(0, c.value())],
                                                  order, memo)
    return totals if weights else None


def _cover_unseen_partner(player: str, hand: list[Card], legal: list[Card],
                          trick: list[tuple[str, Card]], trump: str | None,
                          played: list[Card], visible: dict[str, list[Card]],
                          history: list | None, choice: Card,
                          shown: dict | None = None,
                          count: TableCount | None = None) -> Card:
    led = trick[0][1].suit
    if not any(c.suit == led for c in legal):
        return choice
    scores = None
    if all(c.suit == led for c in legal):
        scores = _unseen_partner_plan(player, hand, legal, trick, trump, played, visible,
                                      history, shown, count=count)
    if scores is None:
        if PLAYERS[(PLAYERS.index(player) + 1) % 4] not in visible:
            return choice
        scores = _partner_chances(player, hand, legal, trick, trump, played, visible, history,
                                  count=count)
    best = max(scores.values())
    tied = [c for c in legal if scores[c] >= best - 1e-9]
    if COVER_PARTNER_SIGHT:
        tied = [c for c in legal if scores[c] >= best * (1 - COVER_PARTNER_SIGHT_SHARE) - 1e-9]
    if (COVER_PARTNER_SIGHT and len(tied) > 1
            and PLAYERS[(PLAYERS.index(player) + 1) % 4] in visible):
        # The user's 9♥ board: North's 4♥ scored best for a partner who sees
        # every heart, but South can't, and after the 10♥ South's A♥ or K♥
        # pushes it into second place.
        chances = _partner_chances(player, hand, tied, trick, trump, played, visible,
                                   history, count=count)
        top = max(chances.values())
        tied = [c for c in tied if chances[c] >= top - 1e-9]
    if choice in tied:
        return choice
    return min(tied, key=lambda c: c.value())


def _partner_chances(player: str, hand: list[Card], legal: list[Card],
                     trick: list[tuple[str, Card]], trump: str | None, played: list[Card],
                     visible: dict[str, list[Card]], history: list | None,
                     count: TableCount | None = None) -> dict:
    """The chance, after dummy's best reply to each card, that partner holds a
    card that wins the trick for us; every unseen card of the suit is partner's
    at even odds. Used when the suit plan doesn't apply."""
    led = trick[0][1].suit
    partner = PARTNERS[player]
    third = PLAYERS[(PLAYERS.index(player) + 1) % 4]
    count = count or TableCount(player, hand, trick, trump, played, visible, history)
    unseen = count.unseen_cards(led)
    if history is not None and led in count.out[partner]:
        unseen = []
    ours = (player, partner)
    replies = legal_plays(visible[third], led)

    def chance(card: Card) -> float:
        worst = 1.0
        for opp in replies:
            plays = trick + [(player, card), (third, opp)]
            wins = sum(1 for r in unseen if resolve_trick(plays + [(partner, r)], trump) in ours)
            void = 0.5 ** len(unseen) if resolve_trick(plays, trump) in ours else 0.0
            worst = min(worst, 1.0 - 0.5 ** wins + void)
        return worst

    return {c: chance(c) for c in legal}


# ── Endgame: single dummy search ─────────────────────────────────────────────
#
# One trick of look-ahead cannot plan an ending. On a user's board East ruffed
# with the J♦ because every ruff lost that trick, and kept A♦ K♦ -- where
# keeping J♦ A♦ wins the next trick, since a middle card under partner's or an
# opponent's high one is what wins in this game. So once every hand is this
# short, the robot searches instead: every layout of the unseen cards that fits
# what it has SEEN (its own hand, dummy, cards played, and who has shown out of
# which suit) is solved exactly, and the card with the most tricks summed over
# those layouts is played. It never looks at the real layout -- that would be
# double dummy, which no player at the table can do. Layouts are enumerated in
# a fixed order, never sampled, so play stays deterministic.

#: Search the play once every hand holds at most this many cards.
ENDGAME_CARDS = 3


def _card_order(c: Card) -> tuple:
    return (SUITS.index(c.suit), c.value())


# ── What the auction told the play ───────────────────────────────────────────
#
# The play used to know nothing of the bidding: a robot led its own best suit
# with partner's overcalled suit beside it, and counted every layout as equally
# likely when the bidding had placed a long suit. Every number an alert quotes
# is true of the hand (machine-checked), so "5+ ♠" is a floor on that seat's
# spades: `shown_lengths` reads those floors off the auction's alerts.

#: The opening leader never sees dummy, which goes down after the lead
#: (measurement switch). Before, the leader was handed dummy's cards.
NO_PEEK_OPENING_LEAD = True
#: Second and third hand drop the suits an opponent has shown out of from
#: the cards that opponent might play (measurement switch).
SHOWOUT_MIDDLE = True
#: The play uses the lengths the auction showed: the opening lead in
#: partner's bid suit, and layouts that fit the bidding (measurement switch).
AUCTION_IN_PLAY = True
#: The shortest suit partner's bidding must show for the opening lead in it.
PARTNER_LEAD_MIN = 5
#: The opening lead in partner's suit is my top card there when it is an
#: honour (jack or better) and partner's bidding showed PARTNER_HONOUR_JUDGE
#: judgement points in the suit (measurement switch; the user's call, board
#: 26: a lead-directing double of ♥A K J 8 3, and South led the 2 from Q-2,
#: where the queen under partner's jack makes a trick).
PARTNER_HONOUR_LEAD = True
PARTNER_HONOUR_JUDGE = 4
#: A defender on lead leads a suit partner bid naturally when holding this
#: many of it: the partnership's fit (the user's rule, board 17).
FIT_LEAD_MIN = 3

# ── Leading into dummy's choice ──────────────────────────────────────────────
#
# In this game the fourth hand often decides the trick: holding two cards of
# the suit with another card between them, it waits to see the other three and
# picks whichever makes its side's card second-highest. A defender leading a
# suit dummy plays last in hands dummy that choice (the user's 2♠ board: South
# led the 5♦ from K543 into dummy's Q6, and dummy's Q made West's 8 win). It's
# the old "don't lead Kx into AQ" with second-highest's meaning of a tenace.

#: A defender after the opening lead doesn't lead a suit where dummy plays last
#: with a choice while another suit is safe (measurement switch). Head to head
#: on the library: -0.018 declarer tricks a board (t -0.95, 549 boards
#: changed), on by the user's choice.
TENACE_LEAD = True
#: 1: only when my best card of the suit is above dummy's lowest (the honour
#: dummy's choice traps); 0: whatever I hold.
TENACE_LEAD_MINE = 1
#: How many unseen cards may outrank dummy's best: 0 means dummy's top card is
#: above everything I can't see, so dummy can always go over or under.
TENACE_LEAD_ABOVE = 0


def _dummy_choice_last(player: str, hand: list[Card], suit: str,
                       visible: dict[str, list[Card]] | None, count: TableCount) -> bool:
    """Dummy plays fourth to my lead in `suit` holding two of its cards with an
    unseen card between them, its best above all but TENACE_LEAD_ABOVE of the
    unseen cards."""
    dummy = PLAYERS[(PLAYERS.index(player) + 3) % 4]
    cards = sorted(c.value() for c in (visible or {}).get(dummy, []) if c.suit == suit)
    if len(cards) < 2:
        return False
    unseen = count.unseen_in(suit)
    if not any(a < u < b for a, b in zip(cards, cards[1:]) for u in unseen):
        return False
    if sum(u > cards[-1] for u in unseen) > TENACE_LEAD_ABOVE:
        return False                    # dummy's top card doesn't rule the suit
    if TENACE_LEAD_MINE:
        mine = [c.value() for c in hand if c.suit == suit]
        return bool(mine) and max(mine) > cards[0]
    return True


def _away_from_tenace(player: str, hand: list[Card], trump: str | None, played: list[Card],
                      visible: dict[str, list[Card]] | None, history: list | None,
                      shown: dict | None, choice: Card, count: TableCount) -> Card:
    """`choice`, or a lead in another suit when `choice` leads into dummy's
    choice and a safe suit is left: not trumps, not dummy's choice, and not one
    dummy can ruff."""
    partner = PARTNERS[player]
    dummy = PLAYERS[(PLAYERS.index(player) + 3) % 4]
    if partner in (visible or {}) or dummy not in (visible or {}):
        return choice
    if not _dummy_choice_last(player, hand, choice.suit, visible, count):
        return choice
    dummy_suits = {c.suit for c in visible[dummy]}
    safe = [c for c in hand
            if c.suit != trump and c.suit != choice.suit
            and not _dummy_choice_last(player, hand, c.suit, visible, count)
            and (trump not in dummy_suits or c.suit in dummy_suits)]
    if not safe:
        return choice
    pick = _fallback_lead(player, safe, trump, played, visible, count)
    if DEFENDER_SUIT_PLAN:
        pick = _defender_suit_plan(player, hand, trump, played, visible, history,
                                   shown, pick, count=count) or pick
    return pick
#: The opening lead in a suit contract is a side-suit singleton when I hold a
#: trump to ruff with (the lead study: +0.43 tricks double dummy, but the gap
#: rule ranked singletons last). Measurement switch.
SINGLETON_LEAD = False
#: Only singletons this high or lower (by value: 8 is the ten, 12 the ace).
SINGLETON_LEAD_MAX = 12
#: A defender on lead plays a suit partner has shown out of while partner may
#: still hold a trump, for the ruff. Measurement switch.
RUFF_RETURN = True
#: ...and returns partner's opening-lead suit when it was a singleton at
#: least SHORT_LEAD_PCT percent of the time (`_short_lead`), before partner
#: shows out.
SHORT_LEAD_RETURN = True
SHORT_LEAD_PCT = 20
#: An honour lead (this value or higher: 9 is the jack) is read by counting
#: alone, not by the lead convention: people lead honours from sequences and
#: other holdings (deal 356: K♥ from K-7-3-2). Your call, 10-25.
SHORT_LEAD_HONOUR = 9

_SUIT_OF_SYM = {'\u2660': 'S', '\u2665': 'H', '\u2666': 'D', '\u2663': 'C'}
_SHOWN_RE = re.compile(r'(\d+)\+ ([\u2660\u2665\u2666\u2663](?: [\u2660\u2665\u2666\u2663])*)')
_EXACT_RE = re.compile(r'exactly (\d+) ([\u2660\u2665\u2666\u2663])')
_JUDGE_RE = re.compile(r'([\u2660\u2665\u2666\u2663]), (\d+)\+ judgement points')


def shown_lengths(calls: list, alerts: dict,
                  vulnerability: str | None = None) -> dict[str, dict[str, int]]:
    """The fewest cards each seat's alerts promise in each suit.

    `calls` is the auction as (seat, call); `alerts` maps a call's index to
    its alert. Only alerts that are true of the hand belong here -- the
    robots'. "4+ ♥ ♠" is four of each; "exactly 3 ♥" is three. A natural
    suit bid with no number ("Longest suit other than theirs, ♥") is one.

    The judgement points an alert promises in a suit ("5+ ♥, 4+ judgement
    points there") sit apart, under shown['judge'][seat][suit]."""
    shown: dict = {p: {} for p in PLAYERS}
    judge: dict[str, dict[str, int]] = {p: {} for p in PLAYERS}
    for i, (seat, call) in enumerate(calls):
        text = alerts.get(i) or ''
        if _natural_suit(call, text):
            shown[seat][call[-1]] = max(shown[seat].get(call[-1], 0), 1)
        for n, syms in _SHOWN_RE.findall(text):
            for sym in syms.split():
                s = _SUIT_OF_SYM[sym]
                shown[seat][s] = max(shown[seat].get(s, 0), int(n))
        for n, sym in _EXACT_RE.findall(text):
            s = _SUIT_OF_SYM[sym]
            shown[seat][s] = max(shown[seat].get(s, 0), int(n))
        for sym, j in _JUDGE_RE.findall(text):
            s = _SUIT_OF_SYM[sym]
            judge[seat][s] = max(judge[seat].get(s, 0), int(j))
    shown['judge'] = judge
    if vulnerability is not None:
        # The auction itself, for the endgame search to ask which hands would
        # have bid it (`_calls_alike`).
        shown['auction'] = {'vulnerability': vulnerability,
                            'calls': [(seat, call) for seat, call in calls],
                            'alerts': dict(alerts)}
    return shown


def _natural_suit(call: str, text: str) -> bool:
    """Is `call` a bid of its own suit? Its alert names the suit and isn't
    artificial, a splinter (short there), or a completed transfer or relay."""
    if not isinstance(call, str) or len(call) != 2 or not call[0].isdigit() or call[1] not in SUITS:
        return False
    sym = next(k for k, v in _SUIT_OF_SYM.items() if v == call[1])
    return (sym in text and 'Artificial' not in text and 'Completing' not in text
            and 'relay' not in text and f'short {sym}' not in text)


def _played_in(seat: str, suit: str, history: list, trick: list) -> int:
    """Cards of `suit` that `seat` has already played."""
    return sum(1 for plays in list(history) + [trick] for p, c in plays
               if p == seat and c.suit == suit)


def _partner_suit_lead(player: str, hand: list[Card], trump: str | None,
                       shown: dict[str, dict[str, int]]) -> Card | None:
    """The opening lead in the suit partner's bidding showed, or None.

    Partner's longest shown suit of PARTNER_LEAD_MIN or more, not trumps, and
    one I hold; led like any other suit (`_lead`'s second-highest card), or
    my top honour when partner showed PARTNER_HONOUR_JUDGE judgement points
    there."""
    partner = PARTNERS[player]
    suits = [s for s, n in shown.get(partner, {}).items()
             if n >= PARTNER_LEAD_MIN and s != trump and any(c.suit == s for c in hand)]
    if not suits:
        return None
    s = max(suits, key=lambda t: (shown[partner][t], SUITS.index(t)))
    cards = sorted((c for c in hand if c.suit == s), key=lambda c: c.value(), reverse=True)
    judged = shown.get('judge', {}).get(partner, {}).get(s, 0)
    if PARTNER_HONOUR_LEAD and judged >= PARTNER_HONOUR_JUDGE and cards[0].value() >= RANK_VALUE['J']:
        return cards[0]
    return cards[min(1, len(cards) - 1)]


def _fit_lead(player: str, hand: list[Card], trump: str | None,
              shown: dict[str, dict[str, int]], history: list | None,
              visible: dict[str, list[Card]] | None,
              count: TableCount | None = None) -> Card | None:
    """A defender's lead in a suit partner bid where I hold FIT_LEAD_MIN or
    more, or None. Not trumps, and not once an opponent (or the dummy I can
    see) is out of it, which would give a ruff. Led like any other suit."""
    partner = PARTNERS[player]
    count = count or TableCount(player, hand, [], trump, [], visible, history, shown)
    out = count.out
    dummy = next((cards for seat, cards in (visible or {}).items() if seat != partner), None)
    suits = []
    for s in shown.get(partner, {}):
        mine = [c for c in hand if c.suit == s]
        if (s == trump or len(mine) < FIT_LEAD_MIN or s in out[partner]
                or any(s in out[p] for p in PLAYERS if p not in (player, partner))
                or (dummy is not None and not any(c.suit == s for c in dummy))):
            continue
        suits.append(s)
    if not suits:
        return None
    s = max(suits, key=lambda t: (shown[partner][t] + sum(c.suit == t for c in hand),
                                  SUITS.index(t)))
    cards = sorted((c for c in hand if c.suit == s), key=lambda c: c.value(), reverse=True)
    return cards[min(1, len(cards) - 1)]


def _singleton_lead(hand: list[Card], trump: str | None) -> Card | None:
    """A side-suit singleton to lead when I hold a trump, or None. Of two,
    the lower: an honour is more often worth a trick where it sits."""
    if trump not in SUITS or not any(c.suit == trump for c in hand):
        return None
    singles = [c for c in hand if c.suit != trump and c.value() <= SINGLETON_LEAD_MAX
               and sum(1 for d in hand if d.suit == c.suit) == 1]
    return min(singles, key=lambda c: (c.value(), SUITS.index(c.suit))) if singles else None


#: A defender doesn't lead for partner's ruff when declarer's bid shows at least
#: as many trumps as are unseen: partner holds none (measurement switch).
RUFF_RETURN_COUNTS_TRUMPS = True


def _declarer_has_every_trump(player: str, count: TableCount,
                              visible: dict[str, list[Card]] | None) -> bool:
    """True if declarer's shown trump length covers every trump I can't see."""
    partner = PARTNERS[player]
    dummy = next((p for p in (visible or {}) if p not in (player, partner)), None)
    if dummy is None:
        return False
    declarer = next(p for p in PLAYERS if p not in (player, partner, dummy))
    unseen = len(count.unseen_in(count.trump))
    return unseen > 0 and count.floor(declarer, count.trump) >= unseen


def _ruff_return(player: str, hand: list[Card], trump: str | None,
                 history: list | None, visible: dict[str, list[Card]] | None = None,
                 shown: dict[str, dict[str, int]] | None = None,
                 count: TableCount | None = None) -> Card | None:
    """A suit partner has shown out of while partner may still hold a trump,
    led for the ruff (my lowest card of it), or None. With SHORT_LEAD_RETURN,
    also the suit of partner's opening lead when it reads as a singleton
    (`_short_lead`)."""
    if trump not in SUITS or not history:
        return None
    partner = PARTNERS[player]
    count = count or TableCount(player, hand, [], trump, [], visible, history, shown)
    out = count.out
    if trump in out[partner]:
        return None
    if RUFF_RETURN_COUNTS_TRUMPS and _declarer_has_every_trump(player, count, visible):
        return None
    cards = [c for c in hand if c.suit != trump and c.suit in out[partner]]
    if not cards and SHORT_LEAD_RETURN:
        suit = _short_lead(player, hand, trump, history, visible, shown)
        cards = [c for c in hand if c.suit == suit]
    return min(cards, key=lambda c: (c.value(), SUITS.index(c.suit))) if cards else None


def _short_lead(player: str, hand: list[Card], trump: str | None, history: list,
                visible: dict[str, list[Card]] | None,
                shown: dict[str, dict[str, int]] | None) -> str | None:
    """The suit of partner's opening lead if it was a singleton with at least
    SHORT_LEAD_PCT percent likelihood, or None.

    The robots lead the second-highest from two or more cards, so a lead from
    length leaves partner exactly one of the higher cards still unseen and any
    number of the lower ones; a singleton leaves partner none. Every split of
    the unseen cards between partner and declarer that fits that (and
    declarer's bid length) is counted, weighted by the ways to fill each hand
    with other cards. An honour's card says nothing (SHORT_LEAD_HONOUR): then
    any split counts. Never once partner has followed to the suit again."""
    partner, lead = history[0][0]
    if partner != PARTNERS[player]:
        return None
    suit = lead.suit
    if suit == trump or (shown or {}).get(partner, {}).get(suit, 0) >= 2:
        return None
    if any(p == partner and c.suit == suit for plays in history[1:] for p, c in plays):
        return None
    dummy_seat = next((p for p in (visible or {}) if p != player), None)
    if dummy_seat is None:
        return None
    declarer = next(p for p in PLAYERS if p not in (player, partner, dummy_seat))
    count = TableCount(player, hand, [], trump, [c for plays in history for _, c in plays],
                       {dummy_seat: visible[dummy_seat]}, history, shown)
    unseen = count.unseen
    higher = sum(1 for c in unseen if c.suit == suit and c.value() > lead.value())
    lower = sum(1 for c in unseen if c.suit == suit and c.value() < lead.value())
    others = sum(1 for c in unseen if c.suit != suit)
    held = 13 - sum(1 for plays in history for p, _ in plays if p == partner)
    floor = max(0, count.floor(declarer, suit))
    total = higher + lower
    single = comb(others, held) if total >= floor else 0
    if lead.value() >= SHORT_LEAD_HONOUR:
        longer = sum(comb(total, k) * comb(others, held - k)
                     for k in range(1, total + 1) if total - k >= floor and held - k >= 0)
    else:
        longer = sum(higher * comb(lower, j) * comb(others, held - 1 - j)
                     for j in range(lower + 1) if total - 1 - j >= floor and held - 1 - j >= 0)
    if single == 0 or 100 * single < SHORT_LEAD_PCT * (single + longer):
        return None
    return suit


def _shown_out(history: list, trick: list) -> dict[str, set[str]]:
    """Suits each seat has failed to follow, so cannot hold."""
    out: dict[str, set[str]] = {p: set() for p in PLAYERS}
    for plays in list(history) + [trick]:
        if not plays:
            continue
        led = plays[0][1].suit
        for seat, card in plays[1:]:
            if card.suit != led:
                out[seat].add(led)
    return out


def _search(hands: dict[str, list[Card]], trick: list[tuple[str, Card]],
            leader: str, trump: str | None, side: str, memo: dict) -> int:
    """Tricks `side` takes from here on, both sides perfect on THIS layout."""
    if len(trick) == 4:
        winner = resolve_trick(trick, trump)
        won = 1 if PARTNERSHIP[winner] == side else 0
        if not hands[winner]:
            return won
        return won + _search(hands, [], winner, trump, side, memo)
    key = None
    if not trick:
        key = (leader,) + tuple(tuple(sorted(_card_order(c) for c in hands[p]))
                                for p in PLAYERS)
        if key in memo:
            return memo[key]
    seat = PLAYERS[(PLAYERS.index(leader) + len(trick)) % 4]
    led = trick[0][1].suit if trick else None
    ours = PARTNERSHIP[seat] == side
    best = -1 if ours else 99
    for card in legal_plays(hands[seat], led):
        at = hands[seat].index(card)
        hands[seat].pop(at)
        value = _search(hands, trick + [(seat, card)], leader, trump, side, memo)
        hands[seat].insert(at, card)
        best = max(best, value) if ours else min(best, value)
    if key is not None:
        memo[key] = best
    return best


# ── Mid-hand: the endgame search, two tricks earlier ────────────────────────
#
# One trick of look-ahead loses most where the hand is decided (tricks 5-9
# cost 2.3 tricks a deal each side against double dummy, research/robot_lines).
# The last three tricks were searched over every layout of the unseen cards;
# `_fast_search` makes every layout affordable from four cards a hand. A
# sample of eight layouts was tried first and dropped: on deal 0 it chose the
# K♦ third in hand where the 6♦ takes three more tricks -- whether the king
# wins depends on one card of East's, and eight layouts misjudge that often.

#: Search every layout from DEEP_ENDGAME_CARDS a hand, not ENDGAME_CARDS
#: (measurement switch). Five, not four: +0.204 tricks a board seated
#: (docs/CHALLENGE.md), the user's call, 2026-10-22.
DEEP_ENDGAME = True
DEEP_ENDGAME_CARDS = 5


# ── The same search on bit patterns ─────────────────────────────────────────
#
# `_fast_search` holds hands as lists of Card and builds a sorted tuple for
# every position it remembers; that bookkeeping, not the search, was most of
# its time. Here a hand is one 52-bit number (bit 13 * suit + rank, suits in
# SUITS order, rank 0 = the 2), as in bridge/solver: legal moves, rank
# equivalence and position keys are integer operations. Same answers --
# `tests/test_play_information.py` checks it against `_search` -- so the same
# cards are played, faster.

_SUIT_BITS = [((1 << 13) - 1) << (13 * i) for i in range(4)]

#: One memory of searched positions for every search, every robot, every
#: board: a position's value in N/S tricks is the same whoever is looking and
#: whichever layout led there (measurement switch). One table per trump suit,
#: bounded, so it can't grow without end. 2M a table: at 600,000 the slowest
#: challenge deals filled it again and again and solved the same positions
#: anew (deal 130: 270 s of search at 600,000, 83 s at 2M, where it peaked
#: at 650,900 positions and 219 MB; 2026-12-22). The web app has its own cap.
SHARED_POSITIONS = True
_POSITION_MEMO: dict = {}
_POSITION_MEMO_MAX = 2_000_000


def _position_memo(trump: int | None) -> dict:
    """The table for this trump suit. When full, the older half goes, not
    all of it: wiping it whole made a search solve again positions it had
    just solved (deal 151 of the challenge: 80.8M nodes instead of 19.0M).
    A dict keeps insertion order, so the first keys are the oldest."""
    table = _POSITION_MEMO.setdefault(trump, {})
    if len(table) > _POSITION_MEMO_MAX:
        for key in list(islice(table, len(table) // 2)):
            del table[key]
    return table


def clear_position_memo() -> None:
    """Forget every searched position. A position's value doesn't depend on
    who looks or which layout led there, so this changes no card, only the
    time the next searches take. The web app's table server calls its twin
    (`clearPositionMemo`) as each board ends, to keep its memory flat. The
    endgame's replayed calls (`_calls_alike`) go too: they are the board's."""
    _POSITION_MEMO.clear()
    _REPLAY_MEMO.clear()


_NS_SEATS = (0, 2)                         # North, South in PLAYERS order


def _bit(c: Card) -> int:
    return 13 * SUITS.index(c.suit) + c.value()


def _bit_winner(trick: tuple, trump: int | None) -> int:
    """The seat winning a full trick of (seat, bit) plays: resolve_trick's
    rule on bit numbers (second-highest of the winning suit, or a lone card)."""
    suit = trick[0][1] // 13
    if trump is not None:
        for _, b in trick:
            if b // 13 == trump:
                suit = trump
                break
    top = second = -1
    top_seat = second_seat = -1
    for seat, b in trick:
        if b // 13 == suit:
            if b > top:
                second, second_seat = top, top_seat
                top, top_seat = b, seat
            elif b > second:
                second, second_seat = b, seat
    return second_seat if second >= 0 else top_seat


def _relative(hands: list) -> tuple:
    """The four hands with each suit's unplayed cards renumbered 0, 1, 2, ...
    from the lowest: a position's value depends only on how the cards still
    out rank against each other, so ♠QJ against ♠K is ♠98 against ♠10 once
    the cards between have gone. The memory's key, so those positions are
    solved once. Each suit's renumbering is kept (`_RELATIVE_SUITS`): the
    same four holdings of a suit come up again and again in one search."""
    h0, h1, h2, h3 = hands
    o0 = o1 = o2 = o3 = 0
    suits = _RELATIVE_SUITS
    for shift in (0, 13, 26, 39):
        m0 = (h0 >> shift) & 0x1FFF
        m1 = (h1 >> shift) & 0x1FFF
        m2 = (h2 >> shift) & 0x1FFF
        m3 = (h3 >> shift) & 0x1FFF
        key = m0 | (m1 << 13) | (m2 << 26) | (m3 << 39)
        r = suits.get(key)
        if r is None:
            r = _relative_suit(m0, m1, m2, m3)
            if len(suits) >= _RELATIVE_SUITS_MAX:
                suits.clear()
            suits[key] = r
        o0 |= r[0] << shift
        o1 |= r[1] << shift
        o2 |= r[2] << shift
        o3 |= r[3] << shift
    return (o0, o1, o2, o3)


#: One suit's four holdings (13 bits each, packed) to their renumbering.
_RELATIVE_SUITS: dict = {}
_RELATIVE_SUITS_MAX = 1_000_000


def _relative_suit(m0: int, m1: int, m2: int, m3: int) -> tuple:
    """One suit of `_relative`: the four holdings renumbered from 0."""
    out = [0, 0, 0, 0]
    left = m0 | m1 | m2 | m3
    bit = 1
    while left:
        low = left & -left
        left ^= low
        if m0 & low:
            out[0] |= bit
        elif m1 & low:
            out[1] |= bit
        elif m2 & low:
            out[2] |= bit
        else:
            out[3] |= bit
        bit <<= 1
    return tuple(out)


def _trick_so_far(trick: tuple, trump: int | None) -> int:
    """The seat winning the cards played so far in a trick of (seat, bit):
    `_bit_winner` on a trick not yet complete."""
    suit = trick[0][1] // 13
    if trump is not None:
        for _, b in trick:
            if b // 13 == trump:
                suit = trump
                break
    top = second = -1
    top_seat = second_seat = -1
    for seat, b in trick:
        if b // 13 == suit:
            if b > top:
                second, second_seat = top, top_seat
                top, top_seat = b, seat
            elif b > second:
                second, second_seat = b, seat
    return second_seat if second >= 0 else top_seat


def _bit_search(hands: list, trick: tuple, leader: int, trump: int | None,
                ns: bool, memo: dict, alpha: int = -1, beta: int = 14) -> int:
    """Tricks for N/S (`ns`) or E/W from here, both sides perfect: `_fast_search`
    on bit patterns. `hands` is four 52-bit numbers in PLAYERS order.

    The value is exact whatever order the cards are tried in; the order only
    decides how soon the search can stop. After the lead, the cards that
    leave the trick with the seat's side so far are tried first (each group
    low to high, as before): on deal 151 of the challenge that is 10.7M
    nodes for its 19,124 searches instead of 19.0M, every value the same. A
    position starts bounded by the tricks left, not 13."""
    n = len(trick)
    if n == 4:
        winner = _bit_winner(trick, trump)
        won = 1 if (winner in _NS_SEATS) == ns else 0
        if not hands[winner]:
            return won
        return won + _bit_search(hands, (), winner, trump, ns, memo,
                                 alpha - won, beta - won)
    key = None
    if not n:
        key = (leader,) + _relative(hands)
        got = memo.get(key)
        # Never more tricks than are left (bin().count: int.bit_count needs 3.10).
        lo, hi = got if got is not None else (0, bin(hands[leader]).count('1'))
        if lo >= beta or lo == hi:
            return lo                 # known exactly: never search an empty window
        if hi <= alpha:
            return hi
        if lo > alpha:
            alpha = lo
        if hi < beta:
            beta = hi
    a0, b0 = alpha, beta
    seat = (leader + n) % 4
    hand = hands[seat]
    legal = hand
    if n:
        follow = hand & _SUIT_BITS[trick[0][1] // 13]
        if follow:
            legal = follow
    # The hands hold disjoint cards: everyone else's are all of them but mine.
    others = (hands[0] | hands[1] | hands[2] | hands[3]) ^ hand
    for _, b in trick:
        others |= 1 << b
    moves = []
    for suit in range(4):
        mine = legal & _SUIT_BITS[suit]
        if not mine:
            continue
        rest = others & _SUIT_BITS[suit]
        previous = -1
        while mine:
            low = mine & -mine
            mine ^= low
            b = low.bit_length() - 1
            # One card from each run with no other unplayed card between.
            if previous >= 0 and not rest & (((1 << b) - 1) ^ ((1 << (previous + 1)) - 1)):
                previous = b
                continue
            previous = b
            moves.append(b)
    if n and len(moves) > 1:
        side = seat & 1
        keeps = []
        loses = []
        for b in moves:
            if _trick_so_far(trick + ((seat, b),), trump) & 1 == side:
                keeps.append(b)
            else:
                loses.append(b)
        moves = keeps + loses
    ours = (seat in _NS_SEATS) == ns
    best = -1 if ours else 99
    for b in moves:
        hands[seat] = hand ^ (1 << b)
        value = _bit_search(hands, trick + ((seat, b),), leader, trump, ns,
                            memo, alpha, beta)
        hands[seat] = hand
        if ours:
            if value > best:
                best = value
                if best > alpha:
                    alpha = best
                    if alpha >= beta:
                        break
        else:
            if value < best:
                best = value
                if best < beta:
                    beta = best
                    if alpha >= beta:
                        break
    if key is not None:
        got = memo.get(key)
        lo, hi = got if got is not None else (0, bin(hands[leader]).count('1'))
        if best <= a0:
            hi = min(hi, best)
        elif best >= b0:
            lo = max(lo, best)
        else:
            lo = hi = best
        memo[key] = (lo, hi)
    return best


def _fast_search(hands: dict[str, list[Card]], trick: list[tuple[str, Card]],
                 leader: str, trump: str | None, side: str, memo: dict,
                 alpha: int = -1, beta: int = 14) -> int:
    """`_search`'s answer -- tricks `side` takes from here, both sides perfect
    on THIS layout -- found far faster: alpha-beta, with bounds kept per
    position, and rank equivalence (cards in one hand with no outstanding
    card of the suit between them play alike, so one is tried). `_search`
    took 1 s at five cards a hand and 12+ s at six; this makes searching
    from mid-hand affordable."""
    if len(trick) == 4:
        winner = resolve_trick(trick, trump)
        won = 1 if PARTNERSHIP[winner] == side else 0
        if not hands[winner]:
            return won
        return won + _fast_search(hands, [], winner, trump, side, memo,
                                  alpha - won, beta - won)
    key = None
    if not trick:
        key = (leader,) + tuple(tuple(sorted(_card_order(c) for c in hands[p]))
                                for p in PLAYERS)
        lo, hi = memo.get(key, (0, 13))
        if lo >= beta or lo == hi:
            return lo                 # known exactly: never search an empty window
        if hi <= alpha:
            return hi
        alpha, beta = max(alpha, lo), min(beta, hi)
    a0, b0 = alpha, beta
    seat = PLAYERS[(PLAYERS.index(leader) + len(trick)) % 4]
    led = trick[0][1].suit if trick else None
    legal = legal_plays(hands[seat], led)
    tried = []
    for suit in SUITS:
        mine = [c for c in legal if c.suit == suit]
        if not mine:
            continue
        others = tuple(c.value() for p in PLAYERS if p != seat
                       for c in hands[p] if c.suit == suit) \
            + tuple(c.value() for _, c in trick if c.suit == suit)
        values = _distinct(tuple(c.value() for c in mine), others)
        tried += [c for c in mine if c.value() in values]
    ours = PARTNERSHIP[seat] == side
    best = -1 if ours else 99
    for card in tried:
        at = hands[seat].index(card)
        hands[seat].pop(at)
        value = _fast_search(hands, trick + [(seat, card)], leader, trump, side,
                             memo, alpha, beta)
        hands[seat].insert(at, card)
        if ours:
            best = max(best, value)
            alpha = max(alpha, best)
        else:
            best = min(best, value)
            beta = min(beta, best)
        if alpha >= beta:
            break
    if key is not None:
        lo, hi = memo.get(key, (0, 13))
        if best <= a0:
            hi = min(hi, best)
        elif best >= b0:
            lo = max(lo, best)
        else:
            lo = hi = best
        memo[key] = (lo, hi)
    return best


# ── The endgame asks the bidding ─────────────────────────────────────────────
#
# The search above counted every layout that fit the auction's floors as just
# as likely. On a user's board (hand 145, 3D by South, trick 10) South led the
# 8D, West held 9-5-3 of diamonds, and the unseen cards were QJT of diamonds
# and East's clubs. South's "5+ diamonds" floor left ten layouts: one with
# South holding all three (six diamonds, East void) and nine with East holding
# one. The 9D is right when East has a diamond (it must be second-highest over
# East's card) and wrong when East is void (low lets the 8 be highest, so
# West's low diamond wins). Nine layouts outvoted one, and West played the 9D.
# But South holding five diamonds and a third club (2-3-5-3, 12-14 HCP) rebids
# 1NT over 1H, never 2D: a player rules those layouts out from the bidding.
# So each hidden hand is rebuilt for every layout (the cards it holds and the
# cards it has played: all thirteen), the robots' bidder is asked for every
# call that seat made, and only the layouts where it makes them all are
# searched. A person's calls are read as the robots' (the robots read them by
# the robots' meanings). Calls are taken in order, and the first call no
# layout makes (a person who bid otherwise) ends what that seat's bidding
# tells: the layouts kept are those that make the most of its calls from the
# first, and with none at all the seat is back to its floors.

#: The endgame search keeps only the layouts in which each hidden hand makes
#: the most of its calls, from the first (measurement switch).
AUCTION_REPLAY = True
#: auction -> (seat, hand) -> calls alike; one table per auction, a few kept.
_REPLAY_MEMO: dict = {}
_REPLAY_MEMO_MAX = 200_000
_REPLAY_AUCTIONS = 8


def _calls_alike(seat: str, cards: list[Card], auction: dict) -> int:
    """How many of `seat`'s calls in `auction` (`shown['auction']`), from the
    first, the robots' bidder makes holding these thirteen `cards`. A Belt
    auction (`belt.play` and `belt.belted_play` mark it) is asked of the
    Belt bidder."""
    calls = auction['calls']
    ruleset = auction.get('ruleset')
    key = auction.get('_key')
    if key is None:
        key = auction['_key'] = (ruleset, auction['vulnerability'], tuple(calls),
                                 tuple(sorted(auction['alerts'].items())))
    hand = sorted(cards, key=lambda c: (SUITS.index(c.suit), c.value()), reverse=True)
    memo = _REPLAY_MEMO.get(key)
    if memo is None:
        if len(_REPLAY_MEMO) >= _REPLAY_AUCTIONS:
            _REPLAY_MEMO.clear()
        memo = _REPLAY_MEMO[key] = {}
    memo_key = (seat, tuple(hand))
    if memo_key in memo:
        return memo[memo_key]
    alerts = auction['alerts']
    bidder = ai_bid_explained
    if ruleset in (BELT, BELTED):
        import belt                      # belt imports this module
        bidder = belt.bid_explained
    state = AuctionState(dealer=calls[0][0], vulnerability=auction['vulnerability'],
                         ruleset=ruleset)
    alike = 0
    for i, (who, call) in enumerate(calls):
        if who == seat:
            said = {j: a for j, a in alerts.items() if j < i}
            if bidder(seat, hand, state, said)[0] != call:
                break
            alike += 1
        state.apply_call(who, call)
    if len(memo) > _REPLAY_MEMO_MAX:
        memo.clear()
    memo[memo_key] = alike
    return alike


# ── The endgame search reads partner's plays ────────────────────────────────
#
# AUCTION_REPLAY asks the bidder which layouts bid as the hidden hands did;
# nothing asked the same of the play. On a user's board (2H by South, trick
# 10) West led the AC, dummy threw a spade and East held AS 3S KD TD, with
# 9D 7D 6D 2D unseen between West and South. Each of the six diamond splits
# counted once, and over them the AS discard took 5 tricks to the KD's 4. But
# West had already shown which split it was: with a low diamond pair West's
# robot throws the 2D at trick 3, not the 3C, and holding 7D 6D it wins
# trick 8 with the AC. Only two splits play as West played, and over those
# the KD is the discard (3 tricks to 2; on the real one, 2 to 1). Partner is
# a robot, so a defender rebuilds partner's hand for every layout and asks
# the robots' card play for each card partner played; the layouts kept are
# those that play the most of them from the first, as AUCTION_REPLAY does.

#: The endgame search keeps the layouts in which partner (hidden) plays the
#: most of its cards as it did, from the first (measurement switch).
PARTNER_PLAY_REPLAY = True
#: Only partner's discards are asked (leads and cards that follow suit run the
#: robots' suit plans, which made the replay cost 2.7x the play time).
PARTNER_REPLAY_DISCARDS = True
_IN_PLAY_REPLAY = False
#: (seat, thirteen cards, the plays so far) -> the card the robots play.
_PLAY_REPLAY_MEMO: dict = {}
_PLAY_REPLAY_MEMO_MAX = 200_000


def _plays_alike(seat: str, cards: list[Card], history: list, trick: list,
                 trump: str | None, visible: dict[str, list[Card]],
                 shown: dict | None) -> int:
    """How many of `seat`'s plays (discards only with PARTNER_REPLAY_DISCARDS),
    from the first, the robots' card play makes
    holding these thirteen `cards`. `visible` is what is in view now; a hand
    in view held then its cards now and those it played after that moment."""
    global _IN_PLAY_REPLAY
    tricks = list(history) + ([list(trick)] if trick else [])
    # Sorted as a dealt hand is: the rules break some ties by the hand's order.
    hand = sorted(cards, key=lambda c: (SUITS.index(c.suit), c.value()), reverse=True)
    played: list[Card] = []
    alike = 0
    saved, _IN_PLAY_REPLAY = _IN_PLAY_REPLAY, True
    try:
        for i, plays in enumerate(tricks):
            for j, (who, card) in enumerate(plays):
                if who != seat:
                    continue
                if PARTNER_REPLAY_DISCARDS and (j == 0 or card.suit == plays[0][1].suit):
                    hand.remove(card)         # a lead or a card that follows: not asked
                    continue
                view = {}
                for other, now in visible.items():
                    if other == seat:
                        continue
                    later = [c for t in [plays[j:]] + tricks[i + 1:] for p, c in t if p == other]
                    view[other] = list(now) + later
                key = (seat, trump, tuple(sorted(cards, key=_card_order)),
                       tuple((p, c) for t in tricks[:i] for p, c in t), tuple(plays[:j]),
                       tuple((o, tuple(sorted(v, key=_card_order))) for o, v in sorted(view.items())),
                       repr(shown))
                got = _PLAY_REPLAY_MEMO.get(key)
                if got is None:
                    got = ai_play(seat, list(hand), list(plays[:j]), trump, list(played),
                                  visible=view, history=[list(t) for t in tricks[:i]],
                                  shown=shown)
                    if len(_PLAY_REPLAY_MEMO) >= _PLAY_REPLAY_MEMO_MAX:
                        _PLAY_REPLAY_MEMO.clear()
                    _PLAY_REPLAY_MEMO[key] = got
                if got != card:
                    return alike
                alike += 1
                hand.remove(card)
            played.extend(c for _, c in plays)
    finally:
        _IN_PLAY_REPLAY = saved
    return alike


def _endgame_totals(player: str, hand: list[Card], trick: list[tuple[str, Card]],
                    trump: str | None, played: list[Card],
                    visible: dict[str, list[Card]], history: list,
                    legal: list[Card],
                    shown: dict[str, dict[str, int]] | None = None,
                    count: TableCount | None = None) -> dict | None:
    """Tricks for each legal card, summed over every layout that fits."""
    count = count or TableCount(player, hand, trick, trump, played, visible, history, shown)
    known = {player: list(hand)}
    for seat, cards in visible.items():
        if seat != player:
            known[seat] = list(cards)
    hidden = [p for p in PLAYERS if p not in known]
    already = set(count.down)
    size = {p: len(hand) - (1 if p in already else 0) for p in PLAYERS}
    unseen = sorted(count.unseen, key=_card_order)
    if len(hidden) != 2 or len(unseen) != size[hidden[0]] + size[hidden[1]]:
        return None
    first, second = hidden
    out = count.out
    leader = trick[0][0] if trick else player
    side = PARTNERSHIP[player]
    totals = {c: 0 for c in legal}
    layouts = 0
    fitting = []
    for picked in combinations(range(len(unseen)), size[first]):
        chosen = set(picked)
        a = [unseen[i] for i in range(len(unseen)) if i in chosen]
        b = [unseen[i] for i in range(len(unseen)) if i not in chosen]
        if any(c.suit in out[first] for c in a) or any(c.suit in out[second] for c in b):
            continue
        if shown and not (count.fits_auction(first, a) and count.fits_auction(second, b)):
            continue
        fitting.append((a, b))
    auction = shown.get('auction') if AUCTION_REPLAY and shown else None
    if auction and auction['calls'] and len(fitting) > 1:
        for k, seat in enumerate((first, second)):
            gone = [c for plays in history + [trick] for p, c in plays if p == seat]
            alike = [_calls_alike(seat, lay[k] + gone, auction) for lay in fitting]
            best = max(alike)
            if best:
                fitting = [lay for lay, n in zip(fitting, alike) if n == best]
    values = []
    for a, b in fitting:
        held = {seat: list(cards) for seat, cards in known.items()}
        held[first], held[second] = a, b
        masks = [sum(1 << _bit(c) for c in held[p]) for p in PLAYERS]
        bits_trick = tuple((PLAYERS.index(p), _bit(c)) for p, c in trick)
        trump_bit = SUITS.index(trump) if trump in SUITS else None
        memo = _position_memo(trump_bit) if SHARED_POSITIONS else {}
        me = PLAYERS.index(player)
        left = (sum(bin(m).count('1') for m in masks) + len(trick)) // 4
        tricks = {}
        for card in legal:
            masks[me] ^= 1 << _bit(card)
            ns = _bit_search(masks, bits_trick + ((me, _bit(card)),),
                             PLAYERS.index(leader), trump_bit, True, memo)
            tricks[card] = ns if side == 'N/S' else left - ns
            masks[me] ^= 1 << _bit(card)
        values.append(tricks)
    # Partner's plays only matter when the layouts disagree on the best cards:
    # if every layout has the same best cards, so does every sum over them.
    partner = PARTNERS[player]
    tops = {frozenset(c for c in v if v[c] == max(v.values())) for v in values}
    if (PARTNER_PLAY_REPLAY and not _IN_PLAY_REPLAY and partner in (first, second)
            and len(tops) > 1):
        k = (first, second).index(partner)
        gone = [c for plays in history + [trick] for p, c in plays if p == partner]
        alike = [_plays_alike(partner, lay[k] + gone, history, trick, trump, visible, shown)
                 for lay in fitting]
        best = max(alike)
        if best:
            values = [v for v, n in zip(values, alike) if n == best]
    for tricks in values:
        layouts += 1
        for card in legal:
            totals[card] += tricks[card]
    return totals if layouts else None


# ── The declaring side samples the hidden hands before the endgame ──────────
#
# From trick 9 the endgame search above plays every layout out, and the
# declaring side gives away about 0.03 tricks a trick there. Tricks 2 to 8
# give away 0.24 to 0.34 each (K7 trace, 2026-12-07): every rule before the
# search judges one suit or one trick, so none of them weighs entries, timing
# or control. Every layout is too many from six cards a hand, but a sample is
# not: from SAMPLED_SEARCH_CARDS a hand down to the endgame search, declarer
# and dummy deal the two hidden hands SAMPLED_LAYOUTS ways that fit the count
# (who has shown out, the auction's floors, and with AUCTION_REPLAY the
# layouts the robot bidder would have bid alike), solve each double dummy and
# play the card with the most tricks summed over them. A tie keeps the rules'
# card. The layouts come from a fixed generator seeded by the position, so
# the robots stay deterministic and ai.py still imports no RNG.
#
# Each layout is solved by the endgame search's `_bit_search` (`_bit_solver`),
# or by a faster solver plugged in as `SAMPLED_SOLVER` (research/ plugs in the
# Rust one; the web app uses it as WebAssembly). Double dummy values are exact,
# so every solver picks the same card. An earlier try of eight sampled layouts in the
# endgame search was dropped (deal 0, the K♦ against the 6♦): there every
# layout is affordable, here the alternative is the rules.

#: The declaring side picks its card from sampled layouts solved double dummy
#: before the endgame search (measurement switch; needs SAMPLED_SOLVER).
SAMPLED_SEARCH = True
#: A defender's lead in a suit contract, after the opening lead, is chosen the
#: same way, the two hidden hands being partner's and declarer's (measurement
#: switch). The fallback `_lead` picks its suit by the gap between its own top
#: two cards and never looks at dummy: it led into a void dummy and declarer,
#: and was most of what the defence lost to the sampler's new declarer lines.
SAMPLED_DEFENCE_LEAD = True
#: ...and in notrump too (Dec 21 board, NT by East: North's 9♥ from 9-6
#: blocked South's K-T-8-5; the suit plan hands out entries for free, the
#: solved layouts don't) (measurement switch).
SAMPLED_DEFENCE_LEAD_NT = True
#: ...and a defender's follow, ruff or discard too, any strain (measurement
#: switch). Following and discarding, the defence played `_middle_play`'s and
#: `_play_last`'s card: the cheapest that keeps or gives up this trick, and the
#: lowest side card when void. Neither asks what the card does to the rest of
#: the hand, nor reads dummy beyond this trick; in tricks 6 to 9 those cards
#: gave away 0.35 tricks a board (v0.1.17, 199 deals), more than the leads.
#: Not while the endgame replays partner's discards (`_plays_alike`): there
#: partner's robot would run its own search for every layout, 939 solves on
#: one card at the table server; the replay asks partner's rules instead.
SAMPLED_DEFENCE_PLAY = True
#: ...from this many cards in hand (9: trick 5).
SAMPLED_DEFENCE_CARDS = 9
#: The most cards a hand at which the sampled search starts.
SAMPLED_SEARCH_CARDS = 9
#: ...but a lead in notrump, either side's, only from this many: with nine
#: cards to choose from and no trump to end a line early it was the slowest
#: card by far, and won next to nothing (2026-12-23, 4,000 fresh deals: the
#: changed leads were better 74 times and worse 50).
SAMPLED_NT_LEAD_CARDS = 8
#: Layouts dealt for each decision.
SAMPLED_LAYOUTS = 16
#: How many candidate deals the generator tries for each layout it keeps.
SAMPLED_TRIES = 40
#: solver(hands, trick, leader, trump, legal) -> {card: N/S tricks from the
#: start of this trick to the end}, hands being each seat's cards before this
#: trick. None: the endgame search's own `_bit_search` (exact, slower than
#: the Rust solver research/ plugs in, same values).
SAMPLED_SOLVER = None


def _sampled_from(player: str, trick: list[tuple[str, Card]], trump: str | None,
                  visible: dict[str, list[Card]]) -> int:
    """The most cards in hand at which the sampled search picks this card, 0
    where it never does."""
    if PARTNERS[player] in visible:
        cards = SAMPLED_SEARCH_CARDS
    elif trick:
        cards = SAMPLED_DEFENCE_CARDS if SAMPLED_DEFENCE_PLAY and not _IN_PLAY_REPLAY else 0
    else:
        cards = (SAMPLED_DEFENCE_CARDS
                 if SAMPLED_DEFENCE_LEAD and (trump in SUITS or SAMPLED_DEFENCE_LEAD_NT) else 0)
    return cards if trick or trump in SUITS else min(cards, SAMPLED_NT_LEAD_CARDS)


def _bit_solver(hands: dict, trick: list, leader: str, trump: str | None,
                legal: list[Card]) -> dict:
    """SAMPLED_SOLVER's default: `_bit_search` on one layout, every legal
    card. Cards with no unplayed card between them score the same, so one of
    each run is searched."""
    held = {seat: list(cards) for seat, cards in hands.items()}
    for p, c in trick:
        held[p].remove(c)
    masks = [sum(1 << _bit(c) for c in held[p]) for p in PLAYERS]
    bits_trick = tuple((PLAYERS.index(p), _bit(c)) for p, c in trick)
    trump_bit = SUITS.index(trump) if trump in SUITS else None
    memo = _position_memo(trump_bit) if SHARED_POSITIONS else {}
    seat = (PLAYERS.index(leader) + len(trick)) % 4
    others = 0
    for p in range(4):
        if p != seat:
            others |= masks[p]
    for _, b in bits_trick:
        others |= 1 << b
    out = {}
    done = {}
    for card in sorted(legal, key=_bit):
        b = _bit(card)
        run = None
        for prev, value in done.items():
            lo, hi = min(prev, b), max(prev, b)
            if prev // 13 == b // 13 and not others & (((1 << hi) - 1) ^ ((1 << (lo + 1)) - 1)):
                run = value
                break
        if run is None:
            masks[seat] ^= 1 << b
            run = _bit_search(masks, bits_trick + ((seat, b),), PLAYERS.index(leader),
                              trump_bit, True, memo)
            masks[seat] ^= 1 << b
        done[b] = run
        out[card] = run
    return out


def _position_seed(player: str, hand: list[Card], unseen: list[Card]) -> int:
    """A seed fixed by the position alone (no salted `hash`)."""
    seed = 2166136261
    for c in [Card('S', 'A')] * (PLAYERS.index(player) + 1) + list(hand) + list(unseen):
        seed = ((seed ^ (_bit(c) + 1)) * 16777619) % (1 << 32)
    return seed or 1


#: The sampler deals the cards the count already places first: a suit one
#: hidden seat has shown out of goes to the other, and each seat gets the
#: fewest cards of a suit its bidding promised, then the rest fill the room in
#: the shuffled order. Dealing at random and throwing away the misfits kept one
#: layout in 640 tries on a user's board (4♠X, West's 3♥ and double fixed six
#: of its cards), and 1 or 2 layouts in 22% of the sampled decisions on 100
#: library boards (measurement switch).
SAMPLED_PLACE_KNOWN = True


def _place_known(order: list[int], unseen: list[Card], first: str, second: str,
                 room: int, out: dict[str, set[str]], count: TableCount) -> frozenset | None:
    """The indexes of `unseen` dealt to `first` (it holds `room` cards), the
    known cards placed first and the rest in `order`; None if they can't be."""
    to_first: set[int] = set()
    to_second: set[int] = set()
    need = {seat: {s: max(0, count.floor(seat, s)) for s in SUITS} for seat in (first, second)}
    for i in order:                       # shown out: the other seat has them
        suit = unseen[i].suit
        if suit in out[first]:
            to_second.add(i)
            need[second][suit] -= 1
        elif suit in out[second]:
            to_first.add(i)
            need[first][suit] -= 1
    other = len(unseen) - room
    for i in order:                       # the bidding's floors
        if i in to_first or i in to_second:
            continue
        suit = unseen[i].suit
        if need[first][suit] > 0 and len(to_first) < room:
            to_first.add(i)
            need[first][suit] -= 1
        elif need[second][suit] > 0 and len(to_second) < other:
            to_second.add(i)
            need[second][suit] -= 1
    for i in order:                       # the rest, in the shuffled order
        if i in to_first or i in to_second:
            continue
        if len(to_first) < room:
            to_first.add(i)
        else:
            to_second.add(i)
    if len(to_first) != room:
        return None
    return frozenset(to_first)


def _sampled_totals(player: str, hand: list[Card], trick: list[tuple[str, Card]],
                    trump: str | None, played: list[Card],
                    visible: dict[str, list[Card]], history: list,
                    legal: list[Card],
                    shown: dict[str, dict[str, int]] | None = None,
                    count: TableCount | None = None,
                    solver=None) -> dict | None:
    """Tricks for each legal card from this trick on, summed over a sample of
    the layouts that fit, solved by `solver` (default SAMPLED_SOLVER, or the
    endgame search); None if none fit. The Belt robots pass their own."""
    count = count or TableCount(player, hand, trick, trump, played, visible, history, shown)
    known = {player: list(hand)}
    for seat, cards in visible.items():
        if seat != player:
            known[seat] = list(cards)
    hidden = [p for p in PLAYERS if p not in known]
    already = set(count.down)
    size = {p: len(hand) - (1 if p in already else 0) for p in PLAYERS}
    unseen = sorted(count.unseen, key=_card_order)
    if len(hidden) != 2 or len(unseen) != size[hidden[0]] + size[hidden[1]]:
        return None
    first, second = hidden
    out = count.out
    state = _position_seed(player, hand, unseen)
    fitting = []
    seen_layouts = set()
    for _ in range(SAMPLED_LAYOUTS * SAMPLED_TRIES):
        if len(fitting) >= SAMPLED_LAYOUTS:
            break
        order = list(range(len(unseen)))
        for i in range(len(order) - 1, 0, -1):
            # xorshift32: the same numbers in the TypeScript port.
            state ^= (state << 13) & 0xFFFFFFFF
            state ^= state >> 17
            state ^= (state << 5) & 0xFFFFFFFF
            j = state % (i + 1)
            order[i], order[j] = order[j], order[i]
        chosen = (_place_known(order, unseen, first, second, size[first], out, count)
                  if SAMPLED_PLACE_KNOWN else frozenset(order[:size[first]]))
        if chosen is None or chosen in seen_layouts:
            continue
        seen_layouts.add(chosen)
        a = [unseen[i] for i in range(len(unseen)) if i in chosen]
        b = [unseen[i] for i in range(len(unseen)) if i not in chosen]
        if any(c.suit in out[first] for c in a) or any(c.suit in out[second] for c in b):
            continue
        if shown and not (count.fits_auction(first, a) and count.fits_auction(second, b)):
            continue
        fitting.append((a, b))
    auction = shown.get('auction') if AUCTION_REPLAY and shown else None
    if auction and auction['calls'] and len(fitting) > 1:
        for k, seat in enumerate((first, second)):
            gone = [c for plays in history + [trick] for p, c in plays if p == seat]
            alike = [_calls_alike(seat, lay[k] + gone, auction) for lay in fitting]
            best = max(alike)
            if best:
                fitting = [lay for lay, n in zip(fitting, alike) if n == best]
    if not fitting:
        return None
    leader = trick[0][0] if trick else player
    side = PARTNERSHIP[player]
    left = len(hand)                      # tricks from this one on
    totals = {c: 0 for c in legal}
    for a, b in fitting:
        held = {seat: list(cards) for seat, cards in known.items()}
        held[first], held[second] = a, b
        for p, c in trick:
            held[p] = held[p] + [c]
        solve = solver or SAMPLED_SOLVER or _bit_solver
        values = solve(held, list(trick), leader, trump, list(legal))
        for card in legal:
            ns = values[card]
            totals[card] += ns if side == 'N/S' else left - ns
    return totals


# ── Lead ──────────────────────────────────────────────────────────────────────

# ── Declarer draws trumps ────────────────────────────────────────────────────
#
# `_lead` is the same rule for every seat, and it ranks trumps last. So the
# declaring side kept leading side suits while the defence still held trumps
# for ruffing them: on deal 6, 4C by South with ten trumps (Q1075 opposite
# AJ9643), South led the K♠ at trick 4 where J♣ to the Q♣ draws trumps. Over
# the first 100 challenge deals, with the defence still holding trumps, the
# declaring side led one only 38% of the time, and a costly side-suit lead
# where a trump was best came up 66 times on 51 deals (double dummy, from
# research/robot_lines.jsonl).
#
# A trump lead's outcome depends only on where the trumps are: anyone out of
# trumps discards, and a discard never wins a trick in trumps. So declarer can
# play the trump suit out on its own, for every split of the trumps it can't
# see that fits who has shown out, and lead the trump that loses the fewest
# trump tricks on average (worst case, then the lower card, to break ties).
# Drawing trumps at a cost is still drawing them: the trumps it loses are
# trumps the defence can't ruff side-suit winners with.

#: Declaring side draws trumps when on lead (measurement switch).
DRAW_TRUMPS = True

# ── A draw that gains nothing ───────────────────────────────────────────────
#
# Drawing trumps is worth its cost when it stops the defence's trumps from
# ruffing. When it would lose a trick to every trump the defence holds, on
# every layout declarer can't rule out, it stops nothing: the defence makes
# each trump anyway, and the declaring side has thrown two or more trumps a
# round that could each have won a ruff (a trump alone in a trick wins). On a
# user's board (deal 215, 2H by West, trick 5) South had shown out of hearts,
# North held the 10 5, and dummy's A K sat over West's 8 4: whichever pair
# led, North's 10 and 5 each took a round. Dummy cashed the K (9 tricks for
# N/S double dummy, instead of 6). The user's rule: once drawing only loses
# trump tricks, play for ruffs instead. So the declaring side leads a side
# suit and keeps its trumps for ruffing.
#
# Only with two or more defence trumps out. A lone defence trump nearly always
# takes its round, so the test fires all the time there, and drawing it is
# usually right: left out, it overruffs a higher ruff (of two trumps the lower
# wins) or ruffs a winner. Card by card on 199 solved deals the one-trump
# cases went 3 better, 8 worse (deal 70: the 9H drawing West's lone Q was
# worth two tricks).

#: Declaring side doesn't lead trumps when drawing would lose a trick to every
#: trump the defence holds, two or more (measurement switch).
NO_FUTILE_DRAW = True

# The lone defence trump is left out above, but not when drawing it spends
# our last trumps for nothing. On deal 192 (3S doubled by North, trick 7)
# North held the KS and dummy the 5S against West's JS, and both were void in
# hearts with West holding four. The K drew dummy's 5 and West's J won (of K 5
# J the J is second-highest), so both our trumps went and West ran the hearts:
# 5 tricks for N/S, 8 by cashing clubs first. So when the defence's last trump
# wins its round on every layout, neither of our hands holds a second trump,
# and the defence holds two or more cards of a suit both our hands are void
# in, the draw is futile: our trumps are the only stop in that suit.

#: Declaring side keeps its last trumps when the defence's lone trump wins
#: the draw anyway and they stop a suit (measurement switch).
LAST_TRUMP_CONTROL = True

# A draw that costs trump tricks has a price, and the plan never weighs it
# against anything. A look-ahead over the sampled layouts (both the draw
# and the card the hand leads without it, solved double dummy;
# research/draw_teacher.py) judged 3,778 draws on fresh boards: where the
# best trump was expected to lose two or more trump tricks, leading the
# other card was better on the real deal more often than not.

#: Declaring side doesn't lead trumps when the best draw is expected to lose
#: this many trump tricks or more; 99.0: off (measurement setting).
DRAW_LOSS_MAX = 99.0

#: `_draw_plan`'s answer when drawing would gain nothing.
_FUTILE_DRAW = object()

# Two trumps can lose the same number of trump tricks and still not be worth
# the same: one loses the trick now, the other wins it and loses later, if at
# all. On a user's board (6♣ doubled by East, trick 2) East held J876532 to
# dummy's AKQ, North T4 and South the lone 9. The J under dummy's honour wins
# the round and draws the 9 (of J 9 Q 4 the J is second-highest); the 5 loses
# to the 9 and hands the defence the lead, to cash or set up its ruffs. Both
# lose one trump trick to North's T, so the count tied and the lower card, the
# 5, was led (a trick worse double dummy). So among equal draws, the card that
# keeps the first round is led.

#: Among trumps that lose as many trump tricks, `_draw_plan` leads the one
#: least likely to lose the first round (measurement switch).
DRAW_WIN_FIRST = True
#: How many more trump losers, on average over the layouts, a card that keeps
#: the first round may cost and still be led.
DRAW_WIN_MARGIN = 0.25


def _first_round_lost(led: int, partner: tuple, left: tuple, right: tuple) -> int:
    """1 if the defence wins the round `led` starts, both sides playing for the
    trick alone, else 0. Seats play leader, left, partner, right."""
    worst = 0
    for b in _options(left, (led,) + partner + right):
        ours = 1
        for c in _options(partner, (led,) + left + right):
            theirs = 0
            for d in _options(right, (led,) + partner + left):
                played = [(0, led), (1, b), (2, c), (3, d)]
                trumps = sorted((v, who) for who, v in played if v is not None)
                winner = trumps[0][1] if len(trumps) == 1 else trumps[-2][1]
                theirs = max(theirs, 1 if winner in (1, 3) else 0)
            ours = min(ours, theirs)
        worst = max(worst, ours)
    return worst

# The same blind spot when `_draw_trump` declines for its own reasons: on a
# user's board (deal 102, hearts by East, trick 5) East held K83 of spades to
# dummy's 2, dummy ruffed the second spade, and East held the K♠ with dummy
# void in spades and the 6♥ left. The defence held four trumps to the
# declaring side's four, so `_draw_trump` didn't draw; the fallback `_lead`
# reads only East's cards and its gap analysis chose the 10♥ (a trick lost
# double dummy). It never asked whether dummy could ruff the K♠ (a trump alone
# in a trick wins). So when the fallback picks a trump that isn't a draw, the
# declaring side leads a suit partner is void in while partner holds a trump,
# as `IDLE_TRUMP_FOR_RUFF` does once the defence is out of trumps.

#: The fallback lead, a trump that `_draw_trump` didn't choose, gives way to a
#: suit visible partner can ruff (measurement switch).
RUFF_NOT_DRAW = True


def _distinct(cards: tuple, others: tuple) -> list:
    """One card from each run of `cards` with none of `others` in between.

    Such cards are interchangeable: every other card in the suit, including
    those already on the table this trick, ranks the same against each. So
    only one needs trying, as in the solver's rank equivalence.
    """
    keep = []
    previous = None
    for card in sorted(cards):
        if previous is None or any(previous < v < card for v in others):
            keep.append(card)
        previous = card
    return keep


def _options(cards: tuple, others: tuple) -> list:
    """A seat's distinct cards in the suit, or a discard when it has none."""
    return _distinct(cards, others) if cards else [None]


# `_trump_losers` keys a position by its cards' order alone, so an answer holds
# in every game: one memory serves every call instead of a fresh one each time
# (the same answers, far fewer searches). Bounded, so it can't grow without end.
_TRUMP_MEMO: dict = {}
_TRUMP_MEMO_MAX = 400_000


def _trump_memo() -> dict:
    if len(_TRUMP_MEMO) > _TRUMP_MEMO_MAX:
        _TRUMP_MEMO.clear()
    return _TRUMP_MEMO


def _trump_losers(ours: tuple, theirs: tuple, leader: int, memo: dict) -> int:
    """Trump tricks the defence wins before running out, trumps led throughout.

    `ours` is (leading hand, partner) and `theirs` is (left, right): each a
    sorted tuple of trump values, seats in play order leader, left, partner,
    right. The declaring side picks its cards and the defence picks its own,
    each knowing the layout; after the defence wins a trick, the declaring side
    leads trumps again from whichever of its hands does better.
    """
    if not theirs[0] and not theirs[1]:
        return 0
    if not ours[0] and not ours[1]:
        return len(theirs[0]) + len(theirs[1])
    # Only the cards' order matters, so positions are stored by order: the
    # same shape with different spot cards is one entry.
    order = {v: i for i, v in enumerate(sorted(ours[0] + ours[1] + theirs[0] + theirs[1]))}
    key = (tuple(order[v] for v in ours[0]), tuple(order[v] for v in ours[1]),
           tuple(order[v] for v in theirs[0]), tuple(order[v] for v in theirs[1]), leader)
    if key in memo:
        return memo[key]
    lead_hand, partner = (ours[0], ours[1]) if leader == 0 else (ours[1], ours[0])
    left, right = (theirs[0], theirs[1]) if leader == 0 else (theirs[1], theirs[0])
    if not lead_hand:
        result = _trump_losers(ours, theirs, 1 - leader, memo)
        memo[key] = result
        return result

    def drop(cards: tuple, card) -> tuple:
        return tuple(c for c in cards if c != card) if card is not None else cards

    best = None
    for a in _distinct(lead_hand, partner + left + right):
        worst = None
        for b in _options(left, lead_hand + partner + right):
            ours_best = None
            for c in _options(partner, lead_hand + left + right):
                defence_best = None
                for d in _options(right, lead_hand + partner + left):
                    played = [(0, a), (1, b), (2, c), (3, d)]
                    trumps = sorted((v, who) for who, v in played if v is not None)
                    winner = trumps[0][1] if len(trumps) == 1 else trumps[-2][1]
                    new_lead = drop(lead_hand, a)
                    new_partner = drop(partner, c)
                    new_left, new_right = drop(left, b), drop(right, d)
                    if leader == 0:
                        new_ours, new_theirs = (new_lead, new_partner), (new_left, new_right)
                    else:
                        new_ours, new_theirs = (new_partner, new_lead), (new_right, new_left)
                    if winner in (0, 2):
                        nxt = leader if winner == 0 else 1 - leader
                        value = _trump_losers(new_ours, new_theirs, nxt, memo)
                    else:
                        value = 1 + min(_trump_losers(new_ours, new_theirs, h, memo)
                                        for h in (0, 1) if new_ours[h]) \
                            if (new_ours[0] or new_ours[1]) else \
                            1 + len(new_theirs[0]) + len(new_theirs[1])
                    if defence_best is None or value > defence_best:
                        defence_best = value
                if ours_best is None or defence_best < ours_best:
                    ours_best = defence_best
            if worst is None or ours_best > worst:
                worst = ours_best
        if best is None or worst < best:
            best = worst
    memo[key] = best
    return best


def _draw_trump(player: str, hand: list[Card], trump: str | None,
                played: list[Card], visible: dict[str, list[Card]] | None,
                history: list | None,
                shown: dict[str, dict[str, int]] | None = None,
                count: TableCount | None = None) -> Card | None:
    """The trump the declaring side should lead to draw trumps, or None."""
    plan = _draw_plan(player, hand, trump, played, visible, history, shown, count=count)
    return plan if isinstance(plan, Card) else None


def _draw_plan(player: str, hand: list[Card], trump: str | None,
               played: list[Card], visible: dict[str, list[Card]] | None,
               history: list | None,
               shown: dict[str, dict[str, int]] | None = None,
               count: TableCount | None = None):
    """`_draw_trump`'s card, or None, or `_FUTILE_DRAW` when drawing would
    lose a trick to every trump the defence holds.

    Only for a hand whose partner it can see (declarer and dummy see each
    other; a defender sees only dummy, an opponent). Leads a trump when the
    defence may still hold trumps and the declaring side holds more.
    """
    partner = PARTNERS[player]
    if trump not in SUITS or not visible or partner not in visible:
        return None
    mine = sorted(c.value() for c in hand if c.suit == trump)
    theirs_partner = sorted(c.value() for c in visible[partner] if c.suit == trump)
    if not mine:
        return None
    count = count or TableCount(player, hand, [], trump, played, visible, history, shown)
    outstanding = count.outstanding(trump)
    if not outstanding or len(mine) + len(theirs_partner) <= len(outstanding):
        return None

    ruff = _ruff_first(hand, visible[partner], trump, len(outstanding))
    if ruff is not None:
        return ruff if ruff is not _NO_DRAW else None

    layouts = count.splits(trump, outstanding)
    if not layouts:
        return None

    scored = []
    memo = _trump_memo()
    for card in sorted((c for c in hand if c.suit == trump), key=lambda c: c.value()):
        total = 0
        worst = 0
        weights = 0
        first = 0
        rest = tuple(v for v in mine if v != card.value())
        seen = (_after_lead_seen(card.value(), rest, tuple(theirs_partner), layouts, memo)
                if DRAW_PARTNER_SEES else None)
        for i, (left_trumps, right_trumps, weight) in enumerate(layouts):
            # This card is led; the rest of the trick is played by the search.
            losers = (seen[i] if seen is not None else
                      _after_lead(card.value(), rest, tuple(theirs_partner),
                                  left_trumps, right_trumps, memo))
            total += losers * weight
            weights += weight
            worst = max(worst, losers)
            if DRAW_WIN_FIRST:
                first += _first_round_lost(card.value(), tuple(theirs_partner),
                                           left_trumps, right_trumps) * weight
        scored.append((total / weights, worst, first / weights, card.value(), card))
    best = min(scored, key=lambda t: t[:4])
    if DRAW_WIN_FIRST:
        # Within the margin of the fewest losers, keep the first round.
        near = [t for t in scored if t[0] <= best[0] + DRAW_WIN_MARGIN]
        best = min(near, key=lambda t: (t[2],) + t[:2] + (t[3],))
    if NO_FUTILE_DRAW and len(outstanding) >= 2 and best[0] >= len(outstanding):
        return _FUTILE_DRAW
    if best[0] >= DRAW_LOSS_MAX:
        return _FUTILE_DRAW
    if (LAST_TRUMP_CONTROL and len(outstanding) == 1 and best[0] >= 1
            and len(mine) <= 1 and len(theirs_partner) <= 1
            and any(not any(c.suit == s for c in hand)
                    and not any(c.suit == s for c in visible[partner])
                    and len(count.unseen_in(s)) >= 2
                    for s in SUITS if s != trump)):
        return _FUTILE_DRAW
    return best[4]


# ── Crossing to the trump hand to draw trumps ──────────────────────────────
#
# `_draw_trump` only asks whether the hand on lead can lead a trump. Dummy
# with none gives up at once, and the lead falls to `_lead`, which reads only
# dummy's own cards. On a user's board (deal 80, 2H by East, trick 8) dummy
# held S 2, D J9, C K86 opposite declarer's AJ42 of hearts, D 8, C 9; South
# still held the 7 5 of hearts and both defenders were out of clubs. Dummy led
# a club, which South could ruff. The plan is to ruff the spade in hand, draw
# South's two trumps from there, then run the clubs and throw the diamond.
#
# So a hand on lead without trumps, whose partner holds the trumps the
# defence still has, leads a side suit partner is void in (partner ruffs:
# the only trump in the trick wins) when the defence will follow to it, and
# partner then draws trumps by `_draw_trump`.

#: Declaring side crosses to the trump hand by a ruff to draw trumps
#: (measurement switch).
ENTRY_TO_DRAW = True
#: How likely, over the layouts of the suit, both defenders must be to follow.
ENTRY_FOLLOW = 0.85


def _entry_to_draw(player: str, hand: list[Card], trump: str | None,
                   played: list[Card], visible: dict[str, list[Card]] | None,
                   history: list | None,
                   shown: dict[str, dict[str, int]] | None = None,
                   count: TableCount | None = None) -> Card | None:
    """A side-suit lead partner ruffs, so partner can draw trumps, or None."""
    partner = PARTNERS[player]
    if trump not in SUITS or not visible or partner not in visible:
        return None
    if any(c.suit == trump for c in hand):
        return None                       # `_draw_trump` leads from here
    partner_hand = visible[partner]
    if not any(c.suit == trump for c in partner_hand):
        return None
    count = count or TableCount(player, hand, [], trump, played, visible, history, shown)
    if not count.outstanding(trump):
        return None                       # trumps are drawn already
    # Partner, once on lead, would draw them.
    if _draw_trump(partner, partner_hand, trump, played, {player: hand},
                   history, shown) is None:
        return None
    out = count.out
    defence = (count.left, count.right)
    best = None
    for suit in SUITS:
        if suit == trump or any(c.suit == suit for c in partner_hand):
            continue
        cards = [c for c in hand if c.suit == suit]
        if not cards or any(suit in out[p] for p in defence):
            continue
        outstanding = count.outstanding(suit)
        if not outstanding:
            continue
        layouts = count.splits(suit, outstanding)
        total = sum(w for _, _, w in layouts)
        if not total:
            continue
        both = sum(w for left, right, w in layouts if left and right) / total
        if both < ENTRY_FOLLOW:
            continue
        lead = min(cards, key=lambda c: c.value())
        rank = (both, -lead.value())
        if best is None or rank > best[0]:
            best = (rank, lead)
    return best[1] if best else None


#: The ruff that crosses to the trump hand keeps the low trumps that draw the
#: rest (measurement switch). In this game the lowest of the remaining trumps
#: led wins whenever one opponent's trumps are all higher: on deal 80 East's
#: J42 or A42 draws South's 7 5 by leading the 2 then the 4, but ruffing with
#: the 2 leaves A J 4, and the 4 then the J or A each let the 7 win.
RUFF_KEEPS_DRAW = True
#: The most the hand still to play may be void in the led suit (and overruff).
RUFF_KEEPS_DRAW_VOID = 0.15


def _ruff_for_draw(player: str, hand: list[Card], trick: list[tuple[str, Card]],
                   trump: str | None, played: list[Card],
                   visible: dict[str, list[Card]] | None, history: list | None,
                   shown: dict[str, dict[str, int]] | None, choice: Card,
                   count: TableCount | None = None) -> Card | None:
    """The trump to ruff with that leaves the fewest trump losers, or None."""
    partner = PARTNERS[player]
    if (trump not in SUITS or not visible or partner not in visible or not trick
            or choice.suit != trump or len(trick) < 2):
        return None
    led = trick[0][1].suit
    if led == trump or any(c.suit == trump for _, c in trick):
        return None
    trumps = sorted((c for c in hand if c.suit == trump), key=lambda c: c.value())
    if len(trumps) < 2:
        return None
    partner_hand = visible[partner]
    count = count or TableCount(player, hand, trick, trump, played, visible, history, shown)
    out = count.out
    if len(trick) == 2:
        # The fourth hand could still ruff lower and win: only when it surely follows.
        fourth = count.left
        if led in out[fourth] or fourth in visible:
            return None
        rest = count.unseen_cards(led)
        unseen = len(count.unseen)
        slots = len(hand)
        if not rest:
            return None
        # Chance the fourth hand holds none of the led suit's unseen cards.
        void = _choose(unseen - len(rest), slots) / max(_choose(unseen, slots), 1)
        if void > RUFF_KEEPS_DRAW_VOID:
            return None
    outstanding = count.outstanding(trump)
    if not outstanding:
        return None
    left, right = count.left, count.right
    unseen_all = len(count.unseen)
    others = unseen_all - len(outstanding)
    slots = len(hand) - 1                 # cards each hand holds at the next lead
    layouts = []
    for n in range(len(outstanding) + 1):
        for picked in combinations(sorted(outstanding), n):
            lt = tuple(picked)
            rt = tuple(v for v in sorted(outstanding) if v not in picked)
            if (lt and trump in out[left]) or (rt and trump in out[right]):
                continue
            weight = _choose(others, slots - len(lt)) if len(lt) <= slots and len(rt) <= slots + 1 else 0
            if weight:
                layouts.append((lt, rt, weight))
    if not layouts:
        return None
    theirs_partner = tuple(sorted(c.value() for c in partner_hand if c.suit == trump))
    memo = _trump_memo()
    scored = []
    for card in trumps:
        mine = tuple(sorted(c.value() for c in trumps if c != card))
        total = weights = 0
        for lt, rt, w in layouts:
            total += _trump_losers((mine, theirs_partner), (lt, rt), 0, memo) * w
            weights += w
        scored.append((total / weights, card.value(), card))
    best = min(scored, key=lambda t: t[:2])
    default = next(t for t in scored if t[2] == choice)
    return best[2] if best[0] < default[0] else None


def _splits(player: str, hand: list[Card], suit: str, outstanding: list[int],
            seen: set, history: list | None,
            shown: dict[str, dict[str, int]] | None = None) -> list:
    """`TableCount.splits` for a seat that has seen `seen` (its hand included)."""
    return TableCount(player, hand, [], None, list(seen), None, history, shown).splits(
        suit, outstanding)


# ── Declarer runs a long suit ────────────────────────────────────────────────
#
# The same blindness to partner's hand: on deal 96, 3NT by South, declarer
# won the opening heart and cashed the K♥ from AK9 opposite J74, setting up
# the defence's hearts (double dummy, six tricks became two), with clubs
# AJ1084 opposite KQ63 against 9752: five tricks off the top. `_gap` saw
# clubs as full of holes because the K and Q weren't in South's own hand.
#
# A suit led in notrump, or once the defence has no trumps, is a self-
# contained puzzle like the trump suit: the defence must follow, and a discard
# can't win. So for each suit where the partnership holds seven or more,
# declarer works out the expected losers of its best lead over every
# split of the defence's cards, weighted by how likely each split is, and runs
# the suit with the most expected tricks among those expected to lose less
# than half a trick. Not "no loss on any split": under these rules a defender
# holding all the outstanding cards behind dummy can almost always slip one
# between declarer's two, so even AKQJ10 8643 opposite 9752 loses to 4-0.

#: Declaring side runs a long suit that usually can't lose (measurement switch).
RUN_LONG_SUIT = True
#: In notrump, when no long suit runs that cheaply, the declaring side sets
#: one up anyway: the suit with the most tricks after its expected losers,
#: led with the card `_run_long_suit` scores best (measurement switch). Deal
#: 43, 3NT by West: dummy led the K♠ from AK9 where the Q♣ from Q65, opposite
#: K10982, keeps the contract to one down instead of two (double dummy).
NT_SET_UP_SUIT = False
#: The most expected losers a suit may have and still be run.
RUN_MAX_LOSERS = 0.5


def _run_long_suit(player: str, hand: list[Card], trump: str | None,
                   played: list[Card], visible: dict[str, list[Card]] | None,
                   history: list | None,
                   shown: dict[str, dict[str, int]] | None = None,
                   max_losers: float | None = None,
                   count: TableCount | None = None) -> Card | None:
    """A lead that runs the partnership's long suit without loss, or None.

    With `max_losers` raised, a suit that must lose tricks first: setting it up."""
    partner = PARTNERS[player]
    if not visible or partner not in visible:
        return None
    count = count or TableCount(player, hand, [], trump, played, visible, history, shown)
    if trump in SUITS and count.outstanding(trump):
        return None                       # the defence can still ruff
    best = None
    for suit in SUITS:
        if suit == trump:
            continue
        mine = sorted(c.value() for c in hand if c.suit == suit)
        theirs_partner = sorted(c.value() for c in visible[partner] if c.suit == suit)
        if not mine:
            continue
        outstanding = count.outstanding(suit)
        # A long suit for the partnership (seven or more, so the defence holds
        # six at most and the search stays small), or one the defence is out
        # of, where every card left is a winner: keep running it.
        if outstanding and len(mine) + len(theirs_partner) < 7:
            continue
        tricks = max(len(mine), len(theirs_partner))
        cards = sorted((c for c in hand if c.suit == suit), key=lambda c: c.value())
        if outstanding:
            layouts = count.splits(suit, outstanding)
            if not layouts:
                continue
            memo = _trump_memo()
            scored = []
            for card in cards:
                total = weights = worst = 0
                for left_cards, right_cards, weight in layouts:
                    losers = _after_lead(card.value(), tuple(v for v in mine if v != card.value()),
                                         tuple(theirs_partner), left_cards, right_cards, memo)
                    total += losers * weight
                    weights += weight
                    worst = max(worst, losers)
                # Ties go to the HIGHEST card: cashing from the top needs the
                # least precision from partner's follow, which is played by
                # the ordinary rules, not by this search.
                scored.append((total / weights, worst, -card.value(), card))
            expected, _, _, lead = min(scored, key=lambda t: t[:3])
        else:
            expected, lead = 0.0, cards[-1]
        if expected > (RUN_MAX_LOSERS if max_losers is None else max_losers):
            continue
        rank = (tricks - expected, -SUITS.index(suit))
        if best is None or rank > best[0]:
            best = (rank, lead)
    return best[1] if best else None


# ── Defender cashes a sure trick ─────────────────────────────────────────────
#
# `_lead` never asks whether a card wins, and it never looks at dummy. On deal
# 92, 1NT by North, East won the J♦ at trick 2 holding K765 of clubs with dummy's
# J1032 in view and the 8♣ 9♣ 4♣ gone: the A♣ was the only club East couldn't
# see, so whoever held it had to play it under the K♣, which wins. East led the
# 7♣, dummy's J♣ took it, and the king never made a trick (double dummy, four
# tricks given away). `_gap` had counted dummy's J♣ 10♣ as cards an opponent
# might hold between the K and the 7.
#
# So a defender on lead tries each card against every split of the unseen cards
# of its suit between partner and declarer (ruling out a seat that has shown
# out), and every legal play from there: dummy's from its known cards, a hidden
# seat's from the cards the split gives it, or, void, any unseen trump or a
# discard. A card that wins the trick every time is a sure trick, and the lowest
# one is led. Partner's play is counted against us too: a trick that needs
# partner to find the right card isn't sure.

#: A defender on lead cashes a sure trick (measurement switch).
SURE_LEAD = True


def _sure_lead(player: str, hand: list[Card], trump: str | None,
               played: list[Card], visible: dict[str, list[Card]] | None,
               history: list | None, count: TableCount | None = None) -> Card | None:
    """The lowest card that wins the trick on every layout, or None.

    Only for a defender: one that sees dummy but not partner.
    """
    partner = PARTNERS[player]
    if not visible or partner in visible or player in visible:
        return None
    dummy = next(iter(visible))
    count = count or TableCount(player, hand, [], trump, played, visible, history)
    unseen = count.unseen
    out = count.out
    hidden = [p for p in PLAYERS if p not in (player, dummy)]
    order = [PLAYERS[(PLAYERS.index(player) + k) % 4] for k in (1, 2, 3)]
    ours = (player, partner)
    slots = len(hand)                     # every hand holds this many at a lead
    ruffing = trump if trump in SUITS else None

    for card in sorted(hand, key=lambda c: (c.value(), SUITS.index(c.suit))):
        led = card.suit
        follows = [c for c in unseen if c.suit == led]
        trumps = ([c for c in unseen if c.suit == ruffing]
                  if ruffing and ruffing != led else [])
        # A discard never wins: any card of a suit neither led nor trump.
        discard = Card(next(s for s in SUITS if s not in (led, ruffing)), '2')

        def loses(at: int, plays: list, options: dict, used: set) -> bool:
            if at == 3:
                return resolve_trick(plays, trump) not in ours
            seat = order[at]
            for c in options[seat]:
                if c in used:
                    continue
                # Both hidden seats may be void: they can't ruff with the same trump.
                if loses(at + 1, plays + [(seat, c)], options,
                         used | {c} if c in trumps else used):
                    return True
            return False

        sure = True
        for n in range(len(follows) + 1):
            for picked in combinations(range(len(follows)), n):
                held = {hidden[0]: [follows[i] for i in picked],
                        hidden[1]: [c for i, c in enumerate(follows) if i not in picked]}
                if any(held[p] and led in out[p] for p in hidden):
                    continue
                if any(len(held[p]) > slots for p in hidden):
                    continue
                options = {dummy: legal_plays(visible[dummy], led)}
                for p in hidden:
                    if held[p]:
                        options[p] = held[p]
                    else:
                        options[p] = [discard] + (trumps if ruffing not in out[p] else [])
                if loses(0, [(player, card)], options, set()):
                    sure = False
                    break
            if not sure:
                break
        if sure:
            return card
    return None


# ── Four rules from the user's review of deals 92, 156 and 174 ───────────────
#
# A card is DEAD when every higher card of its suit is played or in its own
# hand: it can then never be second-highest, so it wins a trick only as the
# one card of the winning suit. An ace is always dead.
#
# Deal 174, 4H by East, the defence out of trumps after trick 4: East led
# trumps three times (`_lead` ranks a suit by its gap, and 8-7-6-5 has none),
# each won with dummy's 9H, QH, KH, and the ruffs that make eleven tricks were
# gone. The declaring side never asked for a sure trick either: 9C to dummy's
# 10C wins whatever the defence does; East's 2C lost to North's 8C.
#
# Deal 92, 3C by North: East held 765 of trumps with dummy's J103 in view and
# dummy void in hearts. East led the 6C and dummy underplayed the 3C (of two
# trumps the lower wins). AH or 10H forces dummy to ruff (double dummy, down
# two instead of making).
#
# Deal 156, 1H by North: on 10C 3C 9C, North could not win the trick and
# dumped the 5C. Its AC and KC could never win a trick (the K needs a higher
# club from someone else, and the only one is North's own ace), while the 5C
# and 8C could still win under the defence's QC or JC.

#: The declaring side, in the side suit its lead rules chose, leads the lowest
#: card that wins the trick for sure, partner's card chosen by partner's own
#: rules (measurement switch).
SURE_LEAD_DECLARER = True
#: When no card of the suit is sure because an opponent might ruff, the
#: declaring side leads the lowest card that wins whenever nobody ruffs: the
#: ruff beats every card alike (deal 157, 3S by North: dummy's K-4-2 of hearts
#: to North's bare ace, East out of hearts; the 4 lost to West's 9, the K wins
#: under the ace) (measurement switch).
SURE_LEAD_UNRUFFED = True
#: The declaring side, with the defence out of trumps, leads a suit its visible
#: partner is void in and can ruff (measurement switch).
RUFF_LEAD = False
#: A defender who would lead a trump forces dummy instead, in a suit dummy is
#: void in while it still has trumps (measurement switch).
FORCE_DUMMY = False
#: Fourth hand that can't keep the trick for its side follows with a dead card
#: (measurement switch).
DEAD_CARD_LAST = True


def _dead(card: Card, hand: list[Card], gone: set[Card]) -> bool:
    """No other seat can play a higher card of this suit: every one is gone or ours."""
    mine = set(hand)
    return all(c in gone or c in mine for c in _FULL_DECK
               if c.suit == card.suit and c.value() > card.value())


def _shed_first(cards: list[Card], count: TableCount) -> Card:
    """The card of a suit to give up first: the lowest dead card, else the lowest."""
    dead = [c for c in cards if count.dead(c)]
    return min(dead or cards, key=lambda c: c.value())


def _ruff_lead(player: str, hand: list[Card], trump: str | None,
               played: list[Card], visible: dict[str, list[Card]] | None,
               count: TableCount | None = None) -> Card | None:
    """A lead for partner to ruff, once the defence has no trumps, or None.

    Partner's lone trump in a trick wins it outright, so each ruff is a trick,
    where leading trumps makes our two hands' trumps fall together. The suit
    with a dead card goes first (that card wins nothing otherwise), then the
    longest.
    """
    partner = PARTNERS[player]
    if trump not in SUITS or not visible or partner not in visible:
        return None
    count = count or TableCount(player, hand, [], trump, played, visible)
    if count.outstanding(trump):
        return None                       # the defence may still hold trumps
    if not any(c.suit == trump for c in visible[partner]):
        return None
    best = None
    for suit in SUITS:
        if suit == trump or any(c.suit == suit for c in visible[partner]):
            continue
        cards = [c for c in hand if c.suit == suit]
        if not cards:
            continue
        has_dead = any(count.dead(c) for c in cards)
        rank = (has_dead, len(cards), -SUITS.index(suit))
        if best is None or rank > best[0]:
            best = (rank, _shed_first(cards, count))
    return best[1] if best else None


def _sure_lead_declarer(player: str, hand: list[Card], trump: str | None,
                        played: list[Card], visible: dict[str, list[Card]] | None,
                        history: list | None, suit: str,
                        count: TableCount | None = None) -> Card | None:
    """The lowest card of `suit` that wins the trick on every layout, or None.

    Card choice within a suit the other rules already chose, never the choice
    of suit: cashing a sure trick in a suit nobody chose cost timing (deal 0,
    1NT by North, the Q♥ cashed early, a trick lost later) and ruffed in the
    long trump hand (deal 4). Measured on ten deals, choosing the suit this way
    cost the declaring side 0.18 tricks a board.

    For the declaring side, which sees partner. `_sure_lead` treats partner's
    card as the enemy's because a defender can't see it; here partner's hand is
    in view, so partner's card is the one partner's own rules would play after
    the left-hand opponent's card, and each opponent's play is every card the
    split allows it (a void one ruffs with any unseen trump, or discards).

    With `SURE_LEAD_UNRUFFED`, when no card is sure, a second pass leaves the
    ruffs out: the lowest card that wins whenever the suit isn't ruffed.
    """
    partner = PARTNERS[player]
    if not visible or partner not in visible:
        return None
    partner_hand = visible[partner]
    count = count or TableCount(player, hand, [], trump, played, visible, history)
    unseen = count.unseen
    out = count.out
    left, right = count.left, count.right
    ours = (player, partner)
    slots = len(hand)                     # every hand holds this many at a lead
    ruffing = trump if trump in SUITS else None

    # The second pass, without ruffs, only when a trump suit makes it differ.
    passes = (True, False) if SURE_LEAD_UNRUFFED and ruffing else (True,)
    for allow_ruff in passes:
        for card in sorted((c for c in hand if c.suit == suit), key=lambda c: c.value()):
            led = card.suit
            # Trumps are `_draw_trump`'s. A "sure" trump trick with the defence
            # out of trumps spends two of ours on one trick: on deal 6, 4C by
            # South, the J♣ led to dummy's Q♣ cost four tricks over the hand.
            if led == ruffing:
                continue
            follows = [c for c in unseen if c.suit == led]
            trumps = ([c for c in unseen if c.suit == ruffing]
                      if ruffing and ruffing != led else [])
            # A discard never wins; any unseen card of another side suit stands for all.
            spare = [c for c in unseen if c.suit not in (led, ruffing)]
            discard = spare[:1]
            rest = [c for c in hand if c != card]
            partner_view = {player: rest, partner: partner_hand}
            replies: dict = {}

            def partner_card(b: Card) -> Card:
                if b not in replies:
                    trick = [(player, card), (left, b)]
                    legal = legal_plays(partner_hand, led)
                    later = _later_holdings(partner, partner_hand, trick, played, partner_view)
                    replies[b] = _middle_play(partner, legal, trick, trump, later)
                return replies[b]

            sure = True
            for n in range(len(follows) + 1):
                for picked in combinations(range(len(follows)), n):
                    held = {left: [follows[k] for k in picked],
                            right: [c for k, c in enumerate(follows) if k not in picked]}
                    if any(held[p] and led in out[p] for p in (left, right)):
                        continue
                    if any(len(held[p]) > slots for p in (left, right)):
                        continue
                    options = {}
                    for p in (left, right):
                        ruffs = trumps if allow_ruff and ruffing not in out[p] else []
                        options[p] = held[p] or (discard + ruffs)
                    for b in options[left]:
                        c = partner_card(b)
                        for d in options[right]:
                            if d == b and d in trumps:
                                continue      # both hidden seats can't ruff with the same trump
                            plays = [(player, card), (left, b), (partner, c), (right, d)]
                            if resolve_trick(plays, trump) not in ours:
                                sure = False
                                break
                        if not sure:
                            break
                    if not sure:
                        break
                if not sure:
                    break
            if sure:
                return card
    return None


def _force_dummy(player: str, hand: list[Card], trump: str | None,
                 visible: dict[str, list[Card]] | None, played: list[Card],
                 count: TableCount | None = None) -> Card | None:
    """A defender's lead in a suit dummy is void in while dummy has trumps, or None.

    Only asked when the ordinary lead would be a trump: leading trumps into
    dummy's lets dummy underplay, while a forced ruff spends a dummy trump.
    """
    if trump not in SUITS or not visible or PARTNERS[player] in visible:
        return None
    dummy = next(iter(visible))
    if not any(c.suit == trump for c in visible[dummy]):
        return None
    best = None
    for suit in SUITS:
        if suit == trump or any(c.suit == suit for c in visible[dummy]):
            continue
        cards = [c for c in hand if c.suit == suit]
        if not cards:
            continue
        rank = (len(cards), -SUITS.index(suit))
        if best is None or rank > best[0]:
            best = (rank, _shed_first(cards, count or TableCount(player, hand, [], trump,
                                                                 played, visible)))
    return best[1] if best else None


def _after_lead(led: int, rest: tuple, partner: tuple, left: tuple, right: tuple,
                memo: dict) -> int:
    """Trump losers once `led` is on the table: the other three seats play,
    then the trump suit is played out by `_trump_losers`."""
    lead_hand = rest + (led,)
    worst = None
    for b in _options(left, lead_hand + partner + right):
        ours_best = None
        for c in _options(partner, lead_hand + left + right):
            defence_best = None
            for d in _options(right, lead_hand + partner + left):
                played = [(0, led), (1, b), (2, c), (3, d)]
                trumps = sorted((v, who) for who, v in played if v is not None)
                winner = trumps[0][1] if len(trumps) == 1 else trumps[-2][1]
                new_ours = (rest, tuple(x for x in partner if x != c))
                new_theirs = (tuple(x for x in left if x != b), tuple(x for x in right if x != d))
                if winner in (0, 2):
                    value = _trump_losers(new_ours, new_theirs, 0 if winner == 0 else 1, memo)
                elif new_ours[0] or new_ours[1]:
                    value = 1 + min(_trump_losers(new_ours, new_theirs, h, memo)
                                    for h in (0, 1) if new_ours[h])
                else:
                    value = 1 + len(new_theirs[0]) + len(new_theirs[1])
                if defence_best is None or value > defence_best:
                    defence_best = value
            if ours_best is None or defence_best < ours_best:
                ours_best = defence_best
        if worst is None or ours_best > worst:
            worst = ours_best
    return worst


# ── Partner plays to the draw from what it sees ─────────────────────────────
#
# `_after_lead` is run one layout at a time, so partner's card to the first
# round is chosen knowing where the defence's trumps lie: double dummy for the
# declaring side, while the defence's layout is what partner can't see. On a
# user's board (hearts by South, trick 3) South held AQJ83 to dummy's T2, with
# the K and 6 out. Led, the 3 lost no trick on any layout, because dummy
# "knew" to play the T over West's K when East held the 6 and the 2 when West
# held both; at the table dummy has to guess, guessed the T, and West's 6 took
# a trick. The 8 needs no guess: whatever West plays, dummy's T wins or lets
# the 8 win, and the 2 and 3 are kept to play under the last trump. So partner
# picks one card for each card left can play, over every layout where left
# could play it, and the defence then chooses its cards layout by layout. Only
# the first round: later rounds are still searched a layout at a time, and the
# plan is made again at every lead.

#: Partner's card to the first round of a trump draw is chosen from what
#: partner sees (left's card), not from the layout (measurement switch).
DRAW_PARTNER_SEES = True


def _after_lead_seen(led: int, rest: tuple, partner: tuple, layouts: list,
                     memo: dict) -> list:
    """Trump losers once `led` is on the table, one entry for each of
    `layouts`, with partner's card to this round depending only on the card
    left played (None: left showed out)."""
    lead_hand = rest + (led,)

    def value(left: tuple, right: tuple, b, c) -> int:
        """Losers once left played `b` and partner `c`: right plays its best."""
        worst = None
        for d in _options(right, lead_hand + partner + left):
            played = [(0, led), (1, b), (2, c), (3, d)]
            trumps = sorted((v, who) for who, v in played if v is not None)
            winner = trumps[0][1] if len(trumps) == 1 else trumps[-2][1]
            new_ours = (rest, tuple(x for x in partner if x != c))
            new_theirs = (tuple(x for x in left if x != b), tuple(x for x in right if x != d))
            if winner in (0, 2):
                v = _trump_losers(new_ours, new_theirs, 0 if winner == 0 else 1, memo)
            elif new_ours[0] or new_ours[1]:
                v = 1 + min(_trump_losers(new_ours, new_theirs, h, memo)
                            for h in (0, 1) if new_ours[h])
            else:
                v = 1 + len(new_theirs[0]) + len(new_theirs[1])
            if worst is None or v > worst:
                worst = v
        return worst

    # Every card left can play is something partner sees and answers; partner
    # plays any of its trumps (or discards when it has none).
    ours = sorted(set(partner)) or [None]
    table = {}                       # (layout, b, c) -> losers
    seen_with: dict = {}             # b -> [(layout index, weight)]
    for i, (left, right, weight) in enumerate(layouts):
        for b in (sorted(set(left)) or [None]):
            seen_with.setdefault(b, []).append((i, weight))
            for c in ours:
                table[i, b, c] = value(left, right, b, c)
    answer = {}
    for b, where in seen_with.items():
        answer[b] = min(ours, key=lambda c: (sum(table[i, b, c] * w for i, w in where),
                                             max(table[i, b, c] for i, _ in where),
                                             -1 if c is None else c))
    return [max(table[i, b, answer[b]] for b in (sorted(set(left)) or [None]))
            for i, (left, _, _) in enumerate(layouts)]


#: `_ruff_first`'s answer when ruffs come first but this hand can't start one.
_NO_DRAW = object()


def _ruff_first(hand: list[Card], partner_hand: list[Card], trump: str,
                outstanding: int):
    """Ruffs in the short-trump hand that drawing trumps would throw away.

    The one reason to delay drawing trumps: the hand with fewer trumps (usually
    dummy) is needed to ruff the long hand's extra cards in a suit where it
    holds at most one. Each card the long hand holds past the short hand's
    length there is a ruff. Drawing takes at least half the outstanding trumps
    in rounds, each costing the short hand a trump; if what it would have left
    can't take the ruffs, ruff first.

    Returns None to draw trumps as usual; otherwise the card to lead (the long
    hand's lowest card in the suit the short hand lacks), or `_NO_DRAW` when
    this hand is the short one and can't start a ruff itself.
    """
    mine = [c for c in hand if c.suit == trump]
    theirs = [c for c in partner_hand if c.suit == trump]
    if len(mine) == len(theirs):
        return None
    long_hand, short_hand = (hand, partner_hand) if len(mine) > len(theirs) else (partner_hand, hand)
    short_trumps = min(len(mine), len(theirs))
    ruffs = 0
    target = None
    for suit in SUITS:
        if suit == trump:
            continue
        long_cards = [c for c in long_hand if c.suit == suit]
        short_count = sum(1 for c in short_hand if c.suit == suit)
        if short_count <= 1 and len(long_cards) > short_count:
            ruffs += len(long_cards) - short_count
            # The suit the short hand is shortest in, then the longest in the long hand.
            rank = (short_count, -len(long_cards), SUITS.index(suit))
            if target is None or rank < target[0]:
                target = (rank, min(long_cards, key=lambda c: c.value()))
    rounds = (outstanding + 1) // 2
    if not ruffs or short_trumps - rounds >= ruffs:
        return None
    return target[1] if long_hand is hand else _NO_DRAW


def _choose(n: int, k: int) -> int:
    if k < 0 or k > n:
        return 0
    result = 1
    for i in range(k):
        result = result * (n - i) // (i + 1)
    return result


# ── Defenders lead long suits in notrump ─────────────────────────────────────
#
# `_lead` picks the suit with the smallest gap between its top two cards, and
# length only breaks ties, so in notrump a defender with a five-card suit would
# lead a short, tidy one instead. The user's observation: in notrump the
# defence should set up its long suit, as in ordinary bridge -- but leading
# low gives the trick away in this game, so lead the second-highest card.

#: Defenders in notrump lead their longest suit of 4+ cards (measurement switch).
NT_LONG_LEAD = True
#: ...on the opening lead only, rather than every defender lead.
NT_LONG_LEAD_OPENING_ONLY = False


def _nt_long_lead(player: str, hand: list[Card], trump: str | None,
                  played: list[Card], visible: dict[str, list[Card]] | None) -> Card | None:
    """A defender's lead from its longest suit in notrump, or None."""
    if trump in SUITS or (visible and PARTNERS[player] in visible):
        return None
    if NT_LONG_LEAD_OPENING_ONLY and played:
        return None
    groups: dict[str, list[Card]] = {}
    for c in hand:
        groups.setdefault(c.suit, []).append(c)
    longest = max(len(cards) for cards in groups.values())
    if longest < 4:
        return None
    tied = [s for s in groups if len(groups[s]) == longest]
    best = max(tied, key=lambda s: (-_gap(s, hand, played), SUITS.index(s)))
    cards = sorted(groups[best], key=lambda c: c.value(), reverse=True)
    return cards[1]


#: `_lead` passes over a suit whose lead would be a dead card while another
#: suit's would be live (measurement switch). Deal 43, 3NT by West: West led
#: the K♥ from A-K-Q-3 and North's 9♥ won it. Every heart above the king was
#: West's own, so no one could play one and make the king second-highest;
#: `_gap` scored A-K the best holding of all, nothing between the top two.
LIVE_LEAD = False


# ── Defender plans the suit it leads ─────────────────────────────────────────
#
# Deal 356, 3S by East, North on lead at trick 3 with 10-9-6 of hearts, the
# A K Q J gone, dummy's 8H its last heart and South (the takeout doubler)
# holding 7-3-2. `_lead` led the 9H, sure to be highest, so dummy's 8H won and
# dummy was void to ruff. The 6H lets South's 7H win. But the user's point
# goes further: a "dead" card is not useless, since played under partner's
# lead it pushes partner's card into second place, and in notrump that is how
# partner's suit runs. So whether to lead the dead card turns on the whole
# suit, not on the one trick. Two count-based rules measured even: leading
# the highest live card instead of a dead one (all leads, or the defence's
# alone), and the same only in a trump contract against dummy's last card.
#
# Here a defender who sees dummy plays its lead suit out, for every way the
# unseen cards of the suit can lie between partner and declarer (fitting who
# has shown out and the auction's floors, weighted as `_splits` weights), and
# leads the card that takes the most tricks in the suit on average. The model:
# everyone follows while they can; a void dummy holding trumps, or a void
# declarer not known to be out of trumps, may ruff (and the ruff wins); a void
# defender discards. When the defence wins a trick its winner leads the suit
# again (or partner, if the winner has run out); when the declaring side wins,
# the defence gets the lead back and leads the suit again, as if it had
# entries -- declarer is never assumed to lead the suit for them.

#: A defender who sees dummy chooses the card of its lead suit by playing the
#: suit out over every layout (measurement switch).
DEFENDER_SUIT_PLAN = True
#: The most unseen cards of the suit the plan will enumerate (2^n layouts).
SUIT_PLAN_MAX_UNSEEN = 9

_RUFF = 'ruff'
_SUIT_PLAN_MEMO: dict = {}

#: A block costs tricks in the defender's suit plan (Dec 21 board, NT by
#: East: North led the 9♥ from 9-6 into South's K-T-8-5, won the next heart
#: too and stranded South). The plan used to hand out entries for free:
#: when declarer won a trick the defence led the suit again from either
#: hand, and a defender out of the suit passed the lead to partner. Below 1,
#: either way back to the suit is worth only this share of the tricks taken
#: after it: partner may have no entry, and tricks not taken now may never
#: be taken. 1.0 is the old plan.
SUIT_PLAN_ENTRY = 1.0
_PLAN_ENTRY = 1.0


def _plan_options(seat: int, hands: tuple, ruffs: tuple) -> list:
    cards = hands[seat]
    if cards:
        others = tuple(v for k in range(4) if k != seat for v in hands[k])
        return _distinct(cards, others)
    return [None, _RUFF] if ruffs[seat] else [None]


def _plan_trick(hands: tuple, ruffs: tuple, plays: list, order: list, memo: dict) -> int:
    """Defence tricks from here, the trick under way with `plays` (seat, card)."""
    if len(plays) == 4:
        ruffers = [seat for seat, c in plays if c == _RUFF]
        if ruffers:
            winner = ruffers[0]
        else:
            ranked = sorted((c, seat) for seat, c in plays if c is not None)
            winner = ranked[0][1] if len(ranked) == 1 else ranked[-2][1]
        put = dict(plays)
        left = tuple(tuple(v for v in hands[k] if v != put[k]) for k in range(4))
        if winner in (0, 2):
            return 1 + _plan_suit(left, ruffs, winner, memo)
        if _PLAN_ENTRY != 1.0:
            return _PLAN_ENTRY * _plan_suit(left, ruffs, None, memo)
        return _plan_suit(left, ruffs, None, memo)
    seat = order[len(plays)]
    values = [_plan_trick(hands, ruffs, plays + [(seat, c)], order, memo)
              for c in _plan_options(seat, hands, ruffs)]
    return max(values) if seat in (0, 2) else min(values)


def _plan_suit(hands: tuple, ruffs: tuple, leader: int | None, memo: dict) -> int:
    """Defence tricks in the suit, seats 0 and 2 the defence, `leader` to lead
    (None: the defence leads from whichever hand does better)."""
    if not hands[0] and not hands[2]:
        return 0
    if leader is not None and not hands[leader]:
        if _PLAN_ENTRY != 1.0:
            return _PLAN_ENTRY * _plan_suit(hands, ruffs, 2 - leader, memo)
        leader = 2 - leader
    order = {v: i for i, v in enumerate(sorted(v for h in hands for v in h))}
    key = (tuple(tuple(order[v] for v in h) for h in hands), ruffs, leader, _PLAN_ENTRY)
    if key in memo:
        return memo[key]
    leaders = [leader] if leader is not None else [k for k in (0, 2) if hands[k]]
    best = 0
    for lead in leaders:
        seats = [(lead + k) % 4 for k in range(4)]
        for c in _plan_options(lead, hands, ruffs):
            best = max(best, _plan_trick(hands, ruffs, [(lead, c)], seats, memo))
    memo[key] = best
    return best


def _defender_suit_plan(player: str, hand: list[Card], trump: str | None,
                        played: list[Card], visible: dict[str, list[Card]] | None,
                        history: list | None, shown: dict[str, dict[str, int]] | None,
                        choice: Card, count: TableCount | None = None) -> Card | None:
    """The card of `choice`'s suit that takes the most tricks in it, or None."""
    if not visible or PARTNERS[player] in visible or player in visible:
        return None
    suit = choice.suit
    if trump in SUITS and suit == trump:
        return None
    mine = [c for c in hand if c.suit == suit]
    if len(mine) < 2:
        return None
    dummy = next(iter(visible))
    i = PLAYERS.index(player)
    seat_of = {PLAYERS[(i + k) % 4]: k for k in range(4)}
    partner = PARTNERS[player]
    declarer = next(p for p in PLAYERS if p not in (player, partner, dummy))
    count = count or TableCount(player, hand, [], trump, played, visible, history, shown)
    unseen_suit = count.unseen_in(suit)
    if len(unseen_suit) > SUIT_PLAN_MAX_UNSEEN:
        return None
    out = count.out
    ruffing = trump in SUITS
    ruffs = [False] * 4
    ruffs[seat_of[dummy]] = ruffing and any(c.suit == trump for c in visible[dummy])
    ruffs[seat_of[declarer]] = ruffing and trump not in out[declarer]
    ruffs = tuple(ruffs)
    slots = len(hand)
    others = len(count.unseen) - len(unseen_suit)
    floor = {p: count.floor(p, suit) for p in (partner, declarer)}
    dummy_cards = tuple(sorted(c.value() for c in visible[dummy] if c.suit == suit))
    own = tuple(sorted(c.value() for c in mine))
    memo = _SUIT_PLAN_MEMO
    if len(memo) > _TRUMP_MEMO_MAX:
        memo.clear()
    global _PLAN_ENTRY
    totals = {c: 0 for c in mine}
    weights = 0
    _PLAN_ENTRY = SUIT_PLAN_ENTRY
    try:
        for n in range(len(unseen_suit) + 1):
            for picked in combinations(unseen_suit, n):
                to_partner = tuple(picked)
                to_declarer = tuple(v for v in unseen_suit if v not in picked)
                if ((to_partner and suit in out[partner])
                        or (to_declarer and suit in out[declarer])):
                    continue
                if len(to_partner) > slots or len(to_declarer) > slots:
                    continue
                if len(to_partner) < floor[partner] or len(to_declarer) < floor[declarer]:
                    continue
                weight = _choose(others, slots - len(to_partner))
                if not weight:
                    continue
                hands = [None] * 4
                hands[0], hands[2] = own, to_partner
                hands[seat_of[dummy]], hands[seat_of[declarer]] = dummy_cards, to_declarer
                hands = tuple(hands)
                weights += weight
                for c in mine:
                    totals[c] += weight * _plan_trick(hands, ruffs, [(0, c.value())],
                                                      [0, 1, 2, 3], memo)
    finally:
        _PLAN_ENTRY = 1.0
    if not weights:
        return None
    best = max(totals.values())
    if totals[choice] == best:
        return choice
    return max((c for c in mine if totals[c] == best), key=lambda c: c.value())


# ── Notrump defence goes back to the opening-lead suit ──────────────────────
#
# From championship play records (regular bridge, 1996-2002, 36,756 boards):
# in notrump a defender on lead leads a suit partner led before 60% of the
# time; the robots, leading their own longest suit every time
# (`_nt_long_lead`), 28%. Setting up one suit together is structural, not a
# matter of card ranks, so it carries over to this game.

#: In notrump, a defender on lead leads the suit of the opening lead (whoever
#: led it) while it holds one and the opening leader hasn't shown out.
NT_DEFENCE_SUIT = True


def _nt_defence_suit(player: str, hand: list[Card], trump: str | None,
                     history: list | None, visible: dict[str, list[Card]] | None,
                     count: TableCount | None = None) -> Card | None:
    """In notrump, the defence's opening-lead suit led again, or None."""
    if trump in SUITS or not history or (visible and PARTNERS[player] in visible):
        return None
    leader, card = history[0][0]
    if leader not in (player, PARTNERS[player]):
        return None
    count = count or TableCount(player, hand, [], trump, [], visible, history)
    if card.suit in count.out[leader]:
        return None
    cards = sorted((c for c in hand if c.suit == card.suit), key=lambda c: c.value(), reverse=True)
    return cards[min(1, len(cards) - 1)] if cards else None


# ── An idle trump becomes a ruff ─────────────────────────────────────────────
#
# The user's board (4S by North, 2026-10-29): North AKQ76 - AJ1053 A62, South
# J984 J52 K742 107. Two rounds drew the defence's trumps; at trick 6 South
# led the 9S, North had to follow with the K, and two trumps took one trick
# where a heart ruffed in North takes it with one. No lead rule fired, and
# `_lead`, which picks a suit by `_gap`, liked J9 of trumps. With the defence
# out of trumps every trump wins played alone. The user's point: the declaring
# side needn't ruff at once, and a trump lead can be the entry that keeps the
# lead where it belongs -- banning it outright gained on the library and lost
# it on fresh deals -- but drawing extra trumps that partner must follow with
# wastes one. So only a trump lead that a ruff can replace is replaced.

#: Declaring side, the defence out of trumps, `_lead` choosing a trump that
#: partner would have to follow: lead a suit partner is void in instead, for
#: the ruff, while partner holds a trump.
IDLE_TRUMP_FOR_RUFF = True


def _ruff_for_idle_trump(player: str, hand: list[Card], trump: str | None,
                         played: list[Card], visible: dict[str, list[Card]] | None,
                         count: TableCount | None = None,
                         defence_trumps: bool = False) -> str | None:
    """The side suit to lead for a ruff in partner's hand instead of a trump, or None.

    `defence_trumps` allows it while the defence still holds trumps
    (`RUFF_NOT_DRAW`: the trump lead wasn't a draw)."""
    partner = PARTNERS[player]
    if trump not in SUITS or not visible or partner not in visible:
        return None
    count = count or TableCount(player, hand, [], trump, played, visible)
    if not defence_trumps and count.outstanding(trump):
        return None                       # the defence still holds trumps
    other = visible[partner]
    if not any(c.suit == trump for c in other):
        return None
    cards = [c for c in hand if c.suit != trump and not any(d.suit == c.suit for d in other)]
    return min(cards, key=lambda c: (c.value(), SUITS.index(c.suit))).suit if cards else None


def _lead(hand: list[Card], trump: str | None, played: list[Card],
          partner: list[Card] | None = None) -> Card:
    """
    Pick the best suit using gap analysis, then lead its 2nd-highest card.
    `partner`: partner's cards in view, for `_gap`.
    """
    groups: dict[str, list[Card]] = {}
    for c in hand:
        groups.setdefault(c.suit, []).append(c)
    gone = set(played)

    def lead_from(s: str) -> Card:
        cards = sorted(groups[s], key=lambda c: c.value(), reverse=True)
        # Lead 2nd-highest — the card positioned to be 2nd in the trick
        return cards[min(1, len(cards) - 1)]

    def suit_score(s: str) -> tuple:
        g = _gap(s, hand, played, partner)
        is_trump_penalty = 1 if (trump in SUITS and s == trump) else 0
        dead = 1 if LIVE_LEAD and _dead(lead_from(s), hand, gone) else 0
        return (-dead, -g, -is_trump_penalty, len(groups[s]), SUITS.index(s))

    return lead_from(max(groups, key=suit_score))


# ── The fallback lead's suit, from the count ────────────────────────────────
#
# `_lead` chooses its suit by `_gap`: the cards that could fall between its
# own two highest, counted without dummy and with only `played` gone. It never
# asks what leading the suit does, so it was the costliest rule in the robots'
# play: 1.21 tricks a board double dummy, nearly all of it the wrong suit, not
# the wrong card (docs/CHALLENGE.md, "The table count"). Declarer in notrump
# alone gave away 0.33 tricks a board leading the wrong side suit.
#
# A seat that sees dummy (or declarer, for dummy) knows two hands and has the
# count of the other two. So each suit is played out over every way its unseen
# cards can lie between the two hidden hands (shown-out seats and the
# auction's floors respected, weighted as `_splits` weights), with the suit
# model `_defender_suit_plan` uses: the side that wins a round leads the next
# one, and a void hand with trumps ruffs. Two numbers come out of it: U, the
# tricks this side takes leading the suit now, and V, the tricks it takes in
# the suit if the other side opens it instead. The suit led is the one with
# the most U + (U - V): its tricks, plus what opening it ourselves gains over
# leaving it to them. Measured one decision at a time against the solver on
# the 2,448 fallback leads of 199 deals, each a weighted blend: U alone, U - V
# alone, U + (U - V)/2: U + (U - V) did best in every group it was tried in.
#
# Not in a suit contract for the defence: there the plan's count of ruffs is
# too rough (who has trumps left, and whether a ruff is a trump trick anyway),
# and every version measured worse. Not the trump suit for declarer either:
# drawing trumps is `_draw_trump`'s decision, and the plan cannot see what a
# trump lead costs the ruffs. Nor the opening lead: nothing is in view yet.

#: The fallback lead picks its suit by playing each suit out over the count
#: (measurement switch).
COUNT_LEAD = True


def _count_lead_value(player: str, hand: list[Card], trump: str | None,
                      visible: dict[str, list[Card]], suit: str,
                      count: TableCount) -> tuple | None:
    """(U + (U - V), the card of `suit` that takes the most) over the layouts,
    or None when the suit is too open to enumerate."""
    i = PLAYERS.index(player)
    seats = [PLAYERS[(i + k) % 4] for k in range(4)]
    mine = [c for c in hand if c.suit == suit]
    hidden = [s for s in seats[1:] if s not in visible]
    unseen = count.unseen_in(suit)
    if len(hidden) != 2 or len(unseen) > SUIT_PLAN_MAX_UNSEEN:
        return None
    out = count.out
    slots = len(count.hand)
    others = len(count.unseen) - len(unseen)
    known = {player: count.hand, **visible}
    held = {s: tuple(sorted(c.value() for c in cards if c.suit == suit))
            for s, cards in known.items()}
    side_suit = trump in SUITS and suit != trump

    def ruffs(seat: str) -> bool:
        if not side_suit:
            return False
        if seat in known:
            return any(c.suit == trump for c in known[seat])
        return trump not in out[seat] and bool(count.unseen_in(trump))
    can_ruff = tuple(ruffs(s) for s in seats)
    turned = can_ruff[1:] + can_ruff[:1]
    memo = _SUIT_PLAN_MEMO
    if len(memo) > _TRUMP_MEMO_MAX:
        memo.clear()
    first, second = hidden
    totals = {c: 0 for c in mine}
    ours = theirs = weights = 0
    for n in range(len(unseen) + 1):
        for picked in combinations(unseen, n):
            to_first = tuple(picked)
            to_second = tuple(v for v in unseen if v not in picked)
            if (to_first and suit in out[first]) or (to_second and suit in out[second]):
                continue
            if len(to_first) > slots or len(to_second) > slots:
                continue
            if (len(to_first) < count.floor(first, suit)
                    or len(to_second) < count.floor(second, suit)):
                continue
            weight = _choose(others, slots - len(to_first))
            if not weight:
                continue
            layout = {**held, first: to_first, second: to_second}
            hands = tuple(layout[s] for s in seats)
            weights += weight
            best = 0
            for c in mine:
                tricks = _plan_trick(hands, can_ruff, [(0, c.value())], [0, 1, 2, 3], memo)
                totals[c] += weight * tricks
                best = max(best, tricks)
            ours += weight * best
            # The other side opens it: turn the table so the left hand is seat 0.
            rounds = max(len(h) for h in hands)
            theirs += weight * (rounds - _plan_suit(hands[1:] + hands[:1], turned, None, memo))
    if not weights:
        return None
    card = max(mine, key=lambda c: (totals[c], c.value()))
    return ((2 * ours - theirs) / weights, card)


def _count_lead(player: str, hand: list[Card], trump: str | None,
                visible: dict[str, list[Card]] | None, choice: Card,
                count: TableCount) -> Card | None:
    """The fallback lead's suit chosen by playing each suit out, or None.

    `hand` is the cards the lead may come from (all of them, or the suits
    partner is void in when an idle trump becomes a ruff)."""
    if not visible:
        return None
    declaring = PARTNERS[player] in visible
    if trump in SUITS and not declaring:
        return None
    values = {}
    for suit in SUITS:
        if not any(c.suit == suit for c in hand) or (declaring and suit == trump):
            continue
        value = _count_lead_value(player, hand, trump, visible, suit, count)
        if value is None:
            return None
        values[suit] = value
    if not values:
        return None
    best = max(values, key=lambda s: (values[s][0], s == choice.suit))
    return None if best == choice.suit else values[best][1]


# ── Declarer's discards, from the count ─────────────────────────────────────
#
# A robot that can't follow and doesn't ruff throws `_shed`'s card: the lowest
# side card in the hand, whatever suit it is in. That is the costliest blind
# rule after the lead (docs/CHALLENGE.md, "The table count"): of the 0.98
# tricks a board lost on the cards played while void, about half is a discard
# from the wrong suit. Declarer threw the 2 from a suit whose 2 was its only
# card under dummy's, and kept a useless one in another.
#
# So the declaring side (it sees partner) prices each card it could throw: its
# suit is played out over every layout of the unseen cards between the two
# defenders, as `_count_lead` plays a suit, with and without the card, and the
# card's cost is the tricks the side loses in the suit by throwing it. A
# suit's tricks are the average of the two openings, ours and theirs, since a
# discard doesn't decide who leads the suit later. The card thrown is the
# cheapest, but only when `_shed`'s card costs half a trick more: the model
# sees one suit at a time, and below that margin it was wrong as often as
# right. Scored one decision at a time against the solver on the 199 deals:
# the declaring side's void cards 0.55 -> 0.47 tricks a board (margin 0.25:
# 0.49, 1.0: 0.49). The defence keeps `_shed`: there the model, which lets
# either defender lead the suit whenever it likes, can't see partner's
# entries, and every margin measured worse (0.43 -> 0.45 at 0.75).

#: The declaring side's discard is priced by playing each suit out over the
#: count (measurement switch).
COUNT_DISCARD = True
#: ...and replaces `_shed`'s card only when that costs this much more.
COUNT_DISCARD_MARGIN = 0.5


def _count_discard_costs(player: str, hand: list[Card], trump: str | None,
                         visible: dict[str, list[Card]], suit: str,
                         count: TableCount) -> dict | None:
    """{card: the tricks in `suit` its discard loses, on average}, or None
    when the suit is too open to enumerate."""
    i = PLAYERS.index(player)
    seats = [PLAYERS[(i + k) % 4] for k in range(4)]
    mine = [c for c in hand if c.suit == suit]
    hidden = [s for s in seats[1:] if s not in visible]
    unseen = count.unseen_in(suit)
    if len(hidden) != 2 or len(unseen) > SUIT_PLAN_MAX_UNSEEN:
        return None
    out = count.out
    others = len(count.unseen) - len(unseen)
    known = {player: hand, **visible}
    held = {s: tuple(sorted(c.value() for c in cards if c.suit == suit))
            for s, cards in known.items()}
    side_suit = trump in SUITS and suit != trump

    def ruffs(seat: str) -> bool:
        if not side_suit:
            return False
        if seat in known:
            return any(c.suit == trump for c in known[seat])
        return trump not in out[seat] and bool(count.unseen_in(trump))
    can_ruff = tuple(ruffs(s) for s in seats)
    turned = can_ruff[1:] + can_ruff[:1]
    memo = _SUIT_PLAN_MEMO
    if len(memo) > _TRUMP_MEMO_MAX:
        memo.clear()

    def twice_ours(hands: tuple) -> int:
        """Our tricks in the suit, ours opening it plus theirs opening it."""
        rounds = max(len(h) for h in hands)
        return (_plan_suit(hands, can_ruff, None, memo)
                + rounds - _plan_suit(hands[1:] + hands[:1], turned, None, memo))
    first, second = hidden
    room = {s: count.size(s) for s in hidden}
    totals = {c: 0 for c in mine}
    weights = 0
    for n in range(len(unseen) + 1):
        for picked in combinations(unseen, n):
            to_first = tuple(picked)
            to_second = tuple(v for v in unseen if v not in picked)
            if (to_first and suit in out[first]) or (to_second and suit in out[second]):
                continue
            if len(to_first) > room[first] or len(to_second) > room[second]:
                continue
            if (len(to_first) < count.floor(first, suit)
                    or len(to_second) < count.floor(second, suit)):
                continue
            weight = _choose(others, room[first] - len(to_first))
            if not weight:
                continue
            layout = {**held, first: to_first, second: to_second}
            hands = tuple(layout[s] for s in seats)
            full = twice_ours(hands)
            weights += weight
            for c in mine:
                without = tuple(v for v in hands[0] if v != c.value())
                totals[c] += weight * (full - twice_ours((without,) + hands[1:]))
    if not weights:
        return None
    return {c: totals[c] / (2 * weights) for c in mine}


def _count_discard(player: str, hand: list[Card], trick: list[tuple[str, Card]],
                   trump: str | None, visible: dict[str, list[Card]] | None,
                   choice: Card, count: TableCount) -> Card | None:
    """The declaring side's discard priced over the count, or None to keep `choice`."""
    if (not trick or not visible or PARTNERS[player] not in visible
            or choice.suit in (trick[0][1].suit, trump)):
        return None
    costs = {}
    for suit in SUITS:
        if suit == trump or not any(c.suit == suit for c in hand):
            continue
        priced = _count_discard_costs(player, hand, trump, visible, suit, count)
        if priced is None:
            return None
        costs.update(priced)
    cheapest = min(costs.values())
    if costs[choice] <= cheapest + COUNT_DISCARD_MARGIN:
        return None
    return min((c for c in costs if costs[c] == cheapest),
               key=lambda c: (c.value(), SUITS.index(c.suit)))


def _fallback_lead(player: str, hand: list[Card], trump: str | None, played: list[Card],
                   visible: dict[str, list[Card]] | None, count: TableCount) -> Card:
    """`_lead`, its suit chosen from the count where it can be."""
    choice = _lead(hand, trump, played, (visible or {}).get(PARTNERS[player]))
    if COUNT_LEAD:
        choice = _count_lead(player, hand, trump, visible, choice, count) or choice
    return choice


# ── Giving up a trick ────────────────────────────────────────────────────────
#
# Both fallbacks below used to throw the lowest card by value in any suit, so a
# robot void in the led suit could throw the 2 of trumps on a trick it was
# losing anyway. The user's rule (roadmap 3.11): a trump is only ever played
# off-suit to ruff for a win, so a losing card comes from a side suit while
# there is one.

#: A void robot giving up a trick discards rather than throws a trump
#: (measurement switch).
KEEP_TRUMPS = True


def _shed(legal: list[Card], trump: str | None) -> Card:
    """The card to play on a trick this hand isn't trying to win."""
    if KEEP_TRUMPS:
        side = [c for c in legal if c.suit != trump]
        if side:
            return min(side, key=lambda c: c.value())
    return min(legal, key=lambda c: c.value())


# ── Middle positions (2nd / 3rd to play) ─────────────────────────────────────

def _middle_play(player: str, legal: list[Card], trick: list[tuple[str, Card]],
                 trump: str | None, later: set[Card], void: float = 1.0) -> Card:
    """Partnership-aware play when 2nd or 3rd to act.

    Every legal card is judged on the same two questions: does it leave the
    trick with us, and how many of the cards still to come would take it back.
    The cheapest card that keeps the trick and can be taken away at most once
    wins; if nothing qualifies, duck the lowest card.

    Who "currently" holds the trick is deliberately not consulted. With one or
    two cards down the second-highest of the winning suit is whoever played the
    lower card, so partner can hold a half-empty trick with a card that any
    later card displaces — and reading that as "partner is winning, play low"
    throws the trick away. Asking what survives collapses both cases into one
    rule, and it is also what finds the play this variant turns on: covering
    partner's high card to push it down into second place.
    """
    options = []
    for c in legal:
        holder, exposed = _outlook(player, c, trick, trump, later, void)
        if holder in (player, PARTNERS[player]) and exposed <= 1:
            options.append((exposed, c.value(), c))
    if options:
        return min(options, key=lambda t: (t[0], t[1]))[2]
    return _shed(legal, trump)


# ── Third hand, the last hand in view ────────────────────────────────────────
#
# `_middle_play` asks who holds the trick now and how many later cards could
# take it away, never whether a later card hands it back. With dummy last and
# in view that misses this variant's key play. Challenge deal 319, 4H by South,
# trick 7: East led the 5D, South played the 9D, and West held AQ42 with
# dummy's lone KD to come. The two leaves East's five holding (until the king
# makes the nine second-highest); the queen loses to the nine for now, but the
# king pushes the queen into second place. Every card still to come is known,
# so each card's result is exact: play the cheapest card that wins against
# every reply the last hand has, unless `_middle_play`'s card already does.

#: Third hand, the last hand in view, plays a card that wins the trick whatever
#: the last hand does when one exists (measurement switch).
THIRD_SEES_LAST = True


def _third_sees_last(player: str, legal: list[Card], trick: list[tuple[str, Card]],
                     trump: str | None, visible: dict[str, list[Card]],
                     choice: Card) -> Card:
    """The cheapest card of `legal` that wins the trick for us against every
    reply of the visible last hand; `choice` when it does, or nothing does."""
    last = PLAYERS[(PLAYERS.index(player) + 1) % 4]
    if last not in visible or not visible[last]:
        return choice
    replies = legal_plays(visible[last], trick[0][1].suit)
    ours = (player, PARTNERS[player])

    def sure(c: Card) -> bool:
        return all(resolve_trick(trick + [(player, c), (last, r)], trump) in ours
                   for r in replies)

    if sure(choice):
        return choice
    winners = [c for c in legal if sure(c)]
    if not winners:
        return choice
    return min(winners, key=lambda c: (c.suit == trump, c.value()))


# ── Third hand on defence, the suit played out ───────────────────────────────
#
# The same blind spot with declarer last and unseen: `_middle_play` never asks
# which later card hands the trick back. So third hand on defence plays the
# led suit out (`_plan_trick`) over every layout of its unseen cards between
# partner and declarer, as `_unseen_partner_plan` does for second hand, and
# plays the card that takes the most tricks in it. In a side suit of a trump
# contract declarer and dummy may ruff it later. Dummy last, the plan also
# finds deal 319's queen, and on deal 58 (2S, trick 2) West's jack between
# dummy's KQ and South's ten: double dummy 8 tricks for declarer against 9.
# Card by card over 199 solved deals +0.060 tricks a board (the sure-winner
# rule alone +0.018); seated, the library +0.052 (t 3.11) and fresh deals
# +0.053 (t 3.06); the defence's gross mistakes 2.41 -> 2.25 a board.

#: Third hand on defence plays the led suit out over the layouts of its unseen
#: cards (measurement switch): 0 off, 1 with declarer last, 2 also with dummy
#: last.
THIRD_HAND_PLAN = 2

# Fourth hand on defence. `_play_last` plays the cheapest card that keeps the
# trick, or with none the lowest (a dead one first): the one trick only. But
# fourth hand's card also decides what is left of the suit, and in this game
# the cards beside it matter as much as the top: a nine kept between dummy's
# ten and declarer's eight wins a later round. The plan above is written for
# any position, the trick so far in `plays`, so fourth hand follows suit with
# it too. Card by card on 199 solved deals the defence's fourth-hand cards in
# the led suit lost 0.215 tricks a board, 0.122 with the plan (notrump 0.085
# -> 0.062, suit contracts 0.130 -> 0.060); its discards keep `_shed` (see
# `COUNT_DISCARD`), and the declaring side has `LAST_SUIT_PLAN`.

#: Fourth hand on defence, following suit, plays the led suit out with the
#: third-hand plan (measurement switch).
FOURTH_HAND_PLAN = True


def _third_hand_plan(player: str, hand: list[Card], legal: list[Card],
                     trick: list[tuple[str, Card]], trump: str | None, played: list[Card],
                     visible: dict[str, list[Card]], history: list | None,
                     shown: dict | None, choice: Card,
                     count: TableCount | None = None) -> Card:
    """The card of `legal` that takes the most tricks in the led suit, summed
    over the layouts of its unseen cards; `choice` when it is among the best,
    or the plan doesn't apply."""
    led = trick[0][1].suit
    partner = PARTNERS[player]
    i = PLAYERS.index(player)
    left, right = PLAYERS[(i + 1) % 4], PLAYERS[(i + 3) % 4]
    if (history is None or len(legal) < 2 or any(c.suit != led for c in legal)
            or partner in visible or player in visible):
        return choice
    if left in visible:
        if THIRD_HAND_PLAN < 2:
            return choice
        dummy, declarer = left, right
    elif right in visible:
        dummy, declarer = right, left
    else:
        return choice
    if any(c.suit == trump and c.suit != led for _, c in trick):
        return choice                   # a ruff already down decides the trick
    seat = {PLAYERS[(i + k) % 4]: k for k in range(4)}
    count = count or TableCount(player, hand, trick, trump, played, visible, history, shown)
    unseen_suit = count.unseen_in(led)
    if len(unseen_suit) > SUIT_PLAN_MAX_UNSEEN:
        return choice
    out = count.out
    ruffs = [False] * 4
    if trump in SUITS and led != trump:
        ruffs[seat[dummy]] = any(c.suit == trump for c in visible[dummy])
        ruffs[seat[declarer]] = trump not in out[declarer]
    ruffs = tuple(ruffs)
    down = count.down
    size = {p: count.size(p) for p in (partner, declarer)}
    others = len(count.unseen) - len(unseen_suit)
    floor = {p: count.floor(p, led) for p in (partner, declarer)}

    def held(p: str, vals) -> tuple:
        extra = (down[p].value(),) if p in down and down[p].suit == led else ()
        return tuple(sorted(tuple(vals) + extra))

    own = held(player, (c.value() for c in hand if c.suit == led))
    seen_dummy = held(dummy, (c.value() for c in visible[dummy] if c.suit == led))
    plays = [(seat[p], c.value() if c.suit == led else None) for p, c in trick]
    order = [seat[p] for p, _ in trick] + [0] + [k for k in range(1, 4)
                                                 if k not in {seat[p] for p, _ in trick}]
    memo = _SUIT_PLAN_MEMO
    if len(memo) > _TRUMP_MEMO_MAX:
        memo.clear()
    totals = {c: 0 for c in legal}
    weights = 0
    for n in range(len(unseen_suit) + 1):
        for picked in combinations(unseen_suit, n):
            to_partner = tuple(picked)
            to_declarer = tuple(v for v in unseen_suit if v not in picked)
            if (to_partner and led in out[partner]) or (to_declarer and led in out[declarer]):
                continue
            if len(to_partner) > size[partner] or len(to_declarer) > size[declarer]:
                continue
            if len(to_partner) < floor[partner] or len(to_declarer) < floor[declarer]:
                continue
            weight = _choose(others, size[partner] - len(to_partner))
            if not weight:
                continue
            hands = [None] * 4
            hands[0] = own
            hands[seat[partner]] = held(partner, to_partner)
            hands[seat[declarer]] = held(declarer, to_declarer)
            hands[seat[dummy]] = seen_dummy
            weights += weight
            for c in legal:
                totals[c] += weight * _plan_trick(tuple(hands), ruffs,
                                                  plays + [(0, c.value())], order, memo)
    if not weights:
        return choice
    best = max(totals.values())
    if totals[choice] == best:
        return choice
    return min((c for c in legal if totals[c] == best), key=lambda c: c.value())


# ── Ruffing in the middle ────────────────────────────────────────────────────
#
# On challenge deal 276 West, declaring 4C and void in spades, threw the 3H
# under dummy's JS (it held unless North had the QS) rather than ruff: every
# unseen club counted as an overruff, two threats to the discard's one. But
# North can only overruff when out of spades, with eight spades unseen. So an
# overruff counts only as often as the next opponent can be void in the led
# suit. The discard lost to the QS and cost two tricks double dummy. Third
# hand only: second hand doing the same was even (-3 tricks over 20 changed
# cards double dummy, against +87 over 145 for third hand).

#: Third hand counts an overruff threat by the chance the opponent is out of
#: the led suit (measurement switch).
RUFF_IF_FOLLOWS = True


def _void_chance(player: str, hand: list[Card], trick: list[tuple[str, Card]],
                 played: list[Card], visible: dict[str, list[Card]], history: list,
                 out: dict[str, set[str]], count: TableCount | None = None) -> float:
    """The chance the opponent still to play this trick holds none of the led suit,
    counting every split of the unseen cards between the unseen hands as equally
    likely."""
    i = PLAYERS.index(player)
    later = [PLAYERS[(i + k) % 4] for k in range(1, 4 - len(trick))]
    opponents = [p for p in later if p != PARTNERS[player]]
    if not opponents:
        return 1.0
    opp = opponents[0]
    led = trick[0][1].suit
    if opp in visible:
        return 0.0 if any(c.suit == led for c in visible[opp]) else 1.0
    if led in out.get(opp, ()):
        return 1.0
    count = count or TableCount(player, hand, trick, None, played, visible, history)
    unseen = len(count.unseen_cards(led))
    if unseen == 0:
        return 1.0
    size = {p: count.size(p) for p in PLAYERS}
    rest = sum(size[p] for p in PLAYERS
               if p not in visible and p not in (player, opp) and led not in out.get(p, ()))
    if rest < unseen:
        return 0.0
    return comb(rest, unseen) / comb(rest + size[opp], unseen)


# ── Last to play ──────────────────────────────────────────────────────────────

#: Fourth hand counts partner's winning as its own (measurement switch).
LAST_HAND_FOR_PARTNER = True
#: Of the cards that win the trick, fourth hand spends a dead one first: a card
#: no other seat can beat wins later only alone in its suit, while a low card
#: can still be second-highest (measurement switch). On challenge deal 10 East
#: ruffed a club with the 6S from AS JS 6S and went down; the JS or AS makes.
#: Seated, 800 fresh deals: +0.029 tricks, +4.98 points a board (t 2.83). For
#: ruffs alone it measured even: the gain is in following suit.
DEAD_WINNER_FIRST = True
#: Fourth hand, out of the led suit with partner already winning, discards rather
#: than ruff (measurement switch). On a user's 4H East ruffed dummy's winning 5C
#: with the QH: the cheapest (or dead) winner was a trump, since every card won.
PARTNER_WINS_NO_RUFF = True


def _play_last(legal: list[Card], trick: list[tuple[str, Card]], trump: str | None,
               hand: list[Card] | None = None, played: list[Card] | None = None,
               count: TableCount | None = None) -> Card:
    """Simulate each legal card; pick the smallest that keeps the trick for the
    PARTNERSHIP, else dump the lowest.

    It used to ask only whether this hand itself won. Fourth hand's card often
    decides which of the others is second-highest: on a user's 3H, North led
    the 7H, East played the 8H, and dummy's 4H let the seven win, where the
    king pushes the eight into second place. Partner taking the trick is
    exactly as good as taking it.

    With nothing that keeps the trick, following suit, a dead card goes first
    (`DEAD_CARD_LAST`): on deal 156 North's AC and KC could never win a trick,
    while the 5C it dumped could."""
    partner = trick[1][0]                     # fourth hand's partner played second
    if count is None and hand is not None:
        me = PLAYERS[(PLAYERS.index(trick[-1][0]) + 1) % 4]
        count = TableCount(me, hand, trick, trump, played or [])
    ours = (_AI_TAG, partner) if LAST_HAND_FOR_PARTNER else (_AI_TAG,)
    winning = [
        c for c in legal
        if resolve_trick(trick + [(_AI_TAG, c)], trump) in ours
    ]
    if winning:
        if PARTNER_WINS_NO_RUFF and trump in SUITS:
            side = [c for c in winning if c.suit != trump]
            if len(side) < len(winning) and not any(c.suit == trick[0][1].suit for c in legal) \
                    and side:
                return _shed(side, trump)
        if DEAD_WINNER_FIRST and hand is not None:
            dead = [c for c in winning if count.dead(c)]
            if dead:
                return min(dead, key=lambda c: c.value())
        return min(winning, key=lambda c: c.value())
    if DEAD_CARD_LAST and hand is not None:
        led = trick[0][1].suit
        dead = [c for c in legal if c.suit == led and count.dead(c)]
        if dead:
            return min(dead, key=lambda c: c.value())
    return _shed(legal, trump)

