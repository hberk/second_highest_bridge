"""The robots for BELT, "buy it or belt it" (bridge/rulesets.py): ordinary
bridge, the highest card wins, and every contract ends doubled.

Bidding is Belt's own system (belt_bidding.py). With its switch off
(OWN_SYSTEM; BELTED_OWN_SYSTEM for BELTED) it is GIB's (gib.py, through
ai.ai_bid_explained) with the one call BELT adds handled here: the pass-out
seat may not pass an undoubled bid, so where GIB would pass it doubles ("belt
it"), and where GIB would bid it buys the contract. That forced double shows
nothing, so once it stands the robots pass it out: they read it as neither
takeout nor penalty. If a person runs from it, the robots bid on as if the
doubler had passed (FORCED_AS_PASS).

Card play has two parts. From SAMPLED_CARDS cards in hand, and once dummy is
down, each legal card is solved double dummy over layouts of the two hidden
hands that fit the play so far (ai._sampled_totals, with BELT's solver), and
the card that takes the most tricks on the sum is played. Before that, the
full deal is too slow to solve, so the robots play bridge habits: leads from
sequences, partner's suit or a long suit; second hand low, third hand high;
win cheaply, ruff when the trick is the opponents', and draw trumps.

Second highest, belted (BELTED) shares the auction rule: its robots bid
here too (`bid_explained`, with BELTED_OWN_SYSTEM choosing the system) and
play second highest's cards (ai.ai_play), the forced double read as nothing.

ai.py stays the second-highest robots: nothing here changes them.
Like ai.py this imports no RNG: the sampling is seeded by the position.
"""
from __future__ import annotations

import ai
from bridge.rulesets import BELT, BELTED, SECOND_HIGHEST, forced_double
from bridge.solver import api as solver_api
from card import Card, SUITS, parse_bid
from game import AuctionState, PARTNERS, PARTNERSHIP, PLAYERS, legal_plays, resolve_trick

#: The alert on a forced double: it says what the call shows, which is nothing.
FORCED_ALERT = "Forced double: no suit to buy here."   # belt_bidding.FORCED_ALERT too

#: Sampled double dummy play from this many cards in hand (trick 4 on).
SAMPLED_CARDS = 10

#: Leads (after the opening lead, once dummy is down) are searched from this
#: many cards in hand, so from trick 2 at 12, where the habit "cash a sure
#: winner" chose them before. 0: from SAMPLED_CARDS, as every other card.
SAMPLED_LEAD_CARDS = 0

#: solver(hands, trick, leader, trump, legal) -> {card: N/S tricks from the
#: start of this trick}, as ai.SAMPLED_SOLVER, under BELT's rule. None: the
#: Python solver (exact, slow). research/sampled_solver.py plugs in Rust.
SAMPLED_SOLVER = None

#: Once the bidding goes on over a forced double (only a person runs from
#: one), GIB reads that double as the pass it stands for. Read as a takeout
#: double, it made partner "advance" on nothing (PR 93 review, 2026-12-22).
FORCED_AS_PASS = True

#: The sampled play asks which hidden hands bid as they did (ai._calls_alike).
#: True asks the Belt bidder, which makes the forced double; GIB alone never
#: does, so the doubler's true hand was thrown out of the sample.
BELT_REPLAY = True

#: Bid with Belt's own system (belt_bidding.py) instead of GIB with the
#: forced double. On since the owner saw the head to head (Dec 22, +2.4 IMPs a board
#: (research/belt_h2h.py).
OWN_SYSTEM = True

#: The opening lead skips "cash a sure winner": blind, a sure winner is an
#: ace, and leading it led away from the defence's tricks (the ace of AD 8D
#: with KQJ10 of spades, AH from AJ74 against 1NT). AK still goes out as a
#: sequence. False: the opening lead cashes an ace like any later lead. On
#: since the owner saw the head to head (Dec 23, +0.81 IMPs a board,
#: research/belt_play_h2h.py).
OPENING_LEAD_NO_CASH = True

#: Second highest, belted bids Belt's system with judgement points
#: (belt_bidding.py, the owner's pick 2026-12-23) instead of GIB with the
#: forced double. On: the owner saw the head to head (research/belt_h2h.py
#: --game second_highest_belt, +0.8 IMPs a board on 2,000 deals), 2026-12-23.
BELTED_OWN_SYSTEM = True

RANKS_HIGH = ['A', 'K', 'Q', 'J', '10']


# ── Bidding ──────────────────────────────────────────────────────────────────

def forced_doubles(auction: AuctionState) -> set[int]:
    """Indexes of the doubles made by a seat that could not pass."""
    replay = AuctionState(dealer=auction.dealer, vulnerability=auction.vulnerability,
                          ruleset=BELT)
    forced = set()
    for i, (seat, call) in enumerate(auction.calls):
        if call == 'X' and replay.must_belt():
            forced.add(i)
        replay.apply_call(seat, call)
    return forced


class _View(AuctionState):
    """A Belt auction as GIB sees it, under the second-highest auction rules
    (every Belt call is legal there too). Once a bid follows a forced double,
    that double and any redouble of it read as passes (FORCED_AS_PASS)."""

    def __init__(self, dealer: str, vulnerability: str, forced: set[int]):
        super().__init__(dealer=dealer, vulnerability=vulnerability, ruleset=SECOND_HIGHEST)
        self.forced = forced
        self.made: list[tuple[str, str]] = []  # the calls as they were made
        self.unsaid: set[int] = set()          # those now read as passes

    def replay(self, n: int | None = None) -> AuctionState:
        a = _View(self.dealer, self.vulnerability, self.forced)
        for seat, call in self.made[:n]:
            a.apply_call(seat, call)
        return a

    def apply_call(self, player: str, call: str) -> None:
        super().apply_call(player, call)
        self.made.append((player, call))
        if parse_bid(call) is None:
            return
        i = len(self.calls) - 2
        since = []                           # the calls since the last bid
        while i >= 0 and parse_bid(self.calls[i][1]) is None:
            since.append(i)
            i -= 1
        if self.forced.intersection(since):
            for i in since:
                if self.calls[i][1] != 'Pass':
                    self.calls[i] = (self.calls[i][0], 'Pass')
                    self.unsaid.add(i)


def _stands_forced(auction: AuctionState) -> bool:
    """The last call that wasn't a pass is a forced double."""
    for i in range(len(auction.calls) - 1, -1, -1):
        if auction.calls[i][1] != 'Pass':
            return i in forced_doubles(auction)
    return False


def bid_explained(player: str, hand: list[Card], auction: AuctionState,
                  alerts: dict | None = None) -> tuple:
    """The call and its alert, under BELT or BELTED."""
    if (BELTED_OWN_SYSTEM if auction.ruleset == BELTED else OWN_SYSTEM):
        import belt_bidding
        decision = belt_bidding.bid_explained(player, hand, auction)
        auction.__dict__.setdefault('_robot_said', {})[len(auction.calls)] = decision
        return decision
    if alerts is None:
        alerts = ai._robot_alerts(auction)
    if _stands_forced(auction):
        decision = ('Pass', "Leaving the forced double in.")
    else:
        view = _View(auction.dealer, auction.vulnerability,
                     forced_doubles(auction) if FORCED_AS_PASS else set())
        for seat, call in auction.calls:
            view.apply_call(seat, call)
        call, why = ai.ai_bid_explained(player, hand, view, {
            i: a for i, a in alerts.items() if i not in view.unsaid})
        if auction.must_belt() and call in ('Pass', 'X'):
            decision = ('X', FORCED_ALERT)
        else:
            decision = (call, why)
    auction.__dict__.setdefault('_robot_said', {})[len(auction.calls)] = decision
    return decision


def bid(player: str, hand: list[Card], auction: AuctionState) -> str:
    return bid_explained(player, hand, auction)[0]


# ── Card play ────────────────────────────────────────────────────────────────

def _python_solver(hands: dict, trick: list, leader: str, trump: str | None,
                   legal: list[Card]) -> dict:
    """SAMPLED_SOLVER's default: the Python solver under BELT's rule."""
    now = {seat: [c for c in cards if (seat, c) not in trick] for seat, cards in hands.items()}
    values = solver_api.card_values(now, trump if trump in SUITS else 'NT', leader,
                                    [c for _, c in trick], ruleset=BELT)
    return {c: values[c] for c in legal}


def play(player: str, hand: list[Card], trick: list[tuple[str, Card]],
         trump: str | None, played: list[Card],
         visible: dict[str, list[Card]] | None = None,
         history: list[list[tuple[str, Card]]] | None = None,
         shown: dict | None = None) -> Card:
    """The card to play, with the arguments of ai.ai_play."""
    led = trick[0][1].suit if trick else None
    legal = legal_plays(hand, led)
    if len(legal) == 1:
        return legal[0]
    if not trick and not played:
        visible = {}                      # dummy goes down after the opening lead
    visible = visible or {}
    history = history or []
    if BELT_REPLAY and shown and shown.get('auction'):
        shown = {**shown, 'auction': {**shown['auction'], 'ruleset': BELT}}
    search_from = max(SAMPLED_CARDS, SAMPLED_LEAD_CARDS) if not trick else SAMPLED_CARDS
    if len(hand) <= search_from and visible:
        totals = ai._sampled_totals(player, hand, trick, trump, played, visible, history,
                                    legal, shown, solver=SAMPLED_SOLVER or _python_solver)
        if totals:
            best = max(totals.values())
            return min((c for c in legal if totals[c] == best), key=lambda c: c.value())
    known = _Known(player, hand, trick, trump, played, visible, history)
    if not trick:
        return _lead(known, legal, shown)
    return _follow(known, legal)


class _Known:
    """What a seat can see: its hand, dummy, and every card played."""

    def __init__(self, player, hand, trick, trump, played, visible, history):
        self.player = player
        self.partner = PARTNERS[player]
        self.hand = hand
        self.trick = trick
        self.trump = trump if trump in SUITS else None
        self.visible = {s: list(c) for s, c in visible.items() if s != player}
        gone = set(played) | {c for _, c in trick}
        seen = set(hand) | gone
        for cards in self.visible.values():
            seen |= set(cards)
        self.unseen = [c for c in ai._FULL_DECK if c not in seen]
        self.live = [c for c in ai._FULL_DECK if c not in gone]
        # Seats that have shown out of a suit
        self.out: dict[str, set[str]] = {p: set() for p in PLAYERS}
        for plays in history + [trick]:
            if not plays:
                continue
            suit = plays[0][1].suit
            for p, c in plays[1:]:
                if c.suit != suit:
                    self.out[p].add(suit)
        self.declaring = None             # unknown without the contract

    def our_cards(self) -> list[Card]:
        return self.hand + self.visible.get(self.partner, [])

    def is_top(self, card: Card) -> bool:
        """No live card of the suit outside our side's hands beats it."""
        ours = set(self.our_cards())
        return not any(c.suit == card.suit and c.value() > card.value() and c not in ours
                       for c in self.live)

    def their_trumps(self) -> int:
        if self.trump is None:
            return 0
        ours = set(self.our_cards())
        return sum(1 for c in self.live if c.suit == self.trump and c not in ours
                   and c not in {x for _, x in self.trick})

    def ruff_danger(self, suit: str) -> bool:
        """An opponent has shown out of `suit` and may still hold a trump."""
        if self.trump is None or suit == self.trump or self.their_trumps() == 0:
            return False
        opponents = [p for p in PLAYERS if PARTNERSHIP[p] != PARTNERSHIP[self.player]]
        return any(suit in self.out[p] and self.trump not in self.out[p] for p in opponents)


def _sequence_top(cards: list[Card]) -> Card | None:
    """The top of two or more touching honours (AK, KQ, QJ, J10)."""
    ranks = [c.rank for c in sorted(cards, key=lambda c: -c.value())]
    for hi, lo in zip(RANKS_HIGH, RANKS_HIGH[1:]):
        if hi in ranks and lo in ranks:
            return next(c for c in cards if c.rank == hi)
    return None


def _by_suit(cards: list[Card]) -> dict[str, list[Card]]:
    out: dict[str, list[Card]] = {s: [] for s in SUITS}
    for c in cards:
        out[c.suit].append(c)
    for s in out:
        out[s].sort(key=lambda c: -c.value())
    return out


def _lead(k: _Known, legal: list[Card], shown: dict | None) -> Card:
    suits = _by_suit(legal)
    side_trumps = [c for c in k.our_cards() if c.suit == k.trump] if k.trump else []
    declaring = k.partner in k.visible and k.visible  # I can see partner: I'm declaring
    # Draw trumps: the declaring side with eight or more of them.
    if declaring and k.trump and suits[k.trump] and len(side_trumps) >= 8 and k.their_trumps():
        top = suits[k.trump][0]
        return top if k.is_top(top) else suits[k.trump][-1]
    # Cash a sure winner that can't be ruffed.
    opening = OPENING_LEAD_NO_CASH and not k.visible and len(k.hand) == 13
    for s in ([] if opening else SUITS):
        if suits[s] and k.is_top(suits[s][0]) and not k.ruff_danger(s) and s != k.trump:
            if k.trump is None or declaring or k.their_trumps() == 0 or len(k.trick) == 0:
                return suits[s][0]
    # Partner's suit, from the auction.
    if shown and not declaring:
        theirs = shown.get(k.partner, {}) if isinstance(shown, dict) else {}
        best = max((s for s in SUITS if suits[s]), key=lambda s: theirs.get(s, 0), default=None)
        if best and theirs.get(best, 0) >= 4:
            cards = suits[best]
            seq = _sequence_top(cards)
            return seq or (cards[0] if len(cards) == 2 else cards[-1])
    # Top of a sequence.
    sides = [s for s in SUITS if suits[s] and s != k.trump] or [s for s in SUITS if suits[s]]
    seqs = [(len(suits[s]), _sequence_top(suits[s])) for s in sides if _sequence_top(suits[s])]
    if seqs:
        return max(seqs, key=lambda t: (t[0], t[1].value()))[1]
    # A long suit: fourth best in notrump; low from one without the ace.
    if k.trump is None:
        longest = max(sides, key=lambda s: (len(suits[s]), sum(c.value() for c in suits[s])))
        cards = suits[longest]
        return cards[3] if len(cards) >= 4 else cards[-1]
    no_ace = [s for s in sides if suits[s][0].rank != 'A'] or sides
    longest = max(no_ace, key=lambda s: (len(suits[s]), -suits[s][0].value()))
    return suits[longest][-1]


def _winning(trick: list, trump: str | None) -> tuple[str, Card]:
    seat = resolve_trick(trick, trump, BELT)
    return seat, dict(trick)[seat]


def _beats(card: Card, best: Card, led: str, trump: str | None) -> bool:
    if card.suit == best.suit:
        return card.value() > best.value()
    return trump is not None and card.suit == trump


def _sure_now(k: _Known, best: Card) -> bool:
    """Nobody still to play can beat `best`, as far as this seat can see.
    A hidden opponent may ruff only once it has shown out of the led suit."""
    led = k.trick[0][1].suit
    trump = k.trump
    i = PLAYERS.index(k.player)
    later = [PLAYERS[(i + n) % 4] for n in range(1, 4 - len(k.trick))]
    for seat in later:
        if PARTNERSHIP[seat] == PARTNERSHIP[k.player]:
            continue
        cards = k.visible.get(seat)
        if cards is not None:
            void = not any(c.suit == led for c in cards)
            pool = cards
        else:
            void = led in k.out[seat]
            pool = [] if best.suit in k.out[seat] and best.suit != led else k.unseen
        for c in pool:
            if c.suit == best.suit and c.value() > best.value() and (c.suit == led or void):
                return False
            if (trump and best.suit != trump and c.suit == trump and void
                    and trump not in k.out[seat]):
                return False
    return True


def _top_of_run(k: _Known, winners: list[Card]) -> Card:
    """Of my cards that win, the lowest one equal to the highest: no card I
    can't see lies between them."""
    winners = sorted(winners, key=lambda c: -c.value())
    pick = winners[0]
    outside = [c for c in k.live if c not in k.hand]
    for c in winners[1:]:
        if c.suit != pick.suit or any(x.suit == c.suit and c.value() < x.value() < pick.value()
                                      for x in outside):
            break
        pick = c
    return pick


def _follow(k: _Known, legal: list[Card]) -> Card:
    led = k.trick[0][1].suit
    trump = k.trump
    seat, best = _winning(k.trick, trump)
    ours = PARTNERSHIP[seat] == PARTNERSHIP[k.player]
    low = min(legal, key=lambda c: (c.suit == trump, c.value()))
    winners = sorted((c for c in legal if _beats(c, best, led, trump)), key=lambda c: c.value())
    position = len(k.trick)               # 1: second hand, 2: third, 3: fourth
    following = legal[0].suit == led
    if ours and (position == 3 or _sure_now(k, best)):
        return _discard(k, legal) if not following else low
    if following:
        if not winners:
            return low
        if position == 1:
            led_card = k.trick[0][1]
            if led_card.rank in RANKS_HIGH[:4] and winners and winners[0].rank in RANKS_HIGH:
                return winners[0]         # cover an honour with an honour
            return low                    # second hand low
        if position == 2:
            return _top_of_run(k, winners)  # third hand high
        return winners[0]                 # fourth hand: win as cheaply as possible
    # void in the led suit
    trumps = [c for c in winners if c.suit == trump]
    if trumps:
        return trumps[0]
    return _discard(k, legal)


def _discard(k: _Known, legal: list[Card]) -> Card:
    """Lowest card of the longest side suit holding no winner."""
    suits = _by_suit(legal)
    side = [s for s in SUITS if suits[s] and s != k.trump] or [s for s in SUITS if suits[s]]
    plain = [s for s in side if not k.is_top(suits[s][0])] or side
    s = max(plain, key=lambda s: (len(suits[s]), -suits[s][0].value()))
    return suits[s][-1]


# ── Dispatch ─────────────────────────────────────────────────────────────────

def robot_bid_explained(player: str, hand: list[Card], auction: AuctionState,
                        alerts: dict | None = None) -> tuple:
    """The robot's call for whichever ruleset the auction is played under."""
    if forced_double(auction.ruleset):
        return bid_explained(player, hand, auction, alerts)
    return ai.ai_bid_explained(player, hand, auction, alerts)


def robot_play(ruleset: str | None, *args, **kwargs) -> Card:
    """The robot's card under `ruleset`: ai.ai_play's arguments after it."""
    if ruleset == BELT:
        return play(*args, **kwargs)
    if ruleset == BELTED:
        return belted_play(*args, **kwargs)
    return ai.ai_play(*args, **kwargs)


def belted_play(player: str, hand: list[Card], trick: list[tuple[str, Card]],
                trump: str | None, played: list[Card],
                visible: dict[str, list[Card]] | None = None,
                history: list[list[tuple[str, Card]]] | None = None,
                shown: dict | None = None) -> Card:
    """Second highest, belted's card: second highest's robot (ai.ai_play),
    whose sampled play asks this auction's bidder which hidden hands bid as
    they did (ai._calls_alike reads the ruleset off the auction)."""
    if shown and shown.get('auction'):
        shown = {**shown, 'auction': {**shown['auction'], 'ruleset': BELTED}}
    return ai.ai_play(player, hand, trick, trump, played, visible, history, shown)
