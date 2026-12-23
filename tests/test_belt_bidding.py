"""Belt's own bidding system (belt_bidding.py): call by call, and the rules
every robot call keeps -- legal, under 70 characters, true of the hand, read
by partner exactly as it was meant."""
from __future__ import annotations
import random
import re
import sys
from pathlib import Path

root_dir = Path(__file__).resolve().parent.parent
if str(root_dir) not in sys.path:
    sys.path.insert(0, str(root_dir))

import belt
import belt_bidding as bb
from bridge.rulesets import BELT
from card import Card, deal
from game import AuctionState, PLAYERS

VULS = ['None', 'N/S', 'E/W', 'Both']


def H(text: str) -> list[Card]:
    return [Card(t[-1], t[:-1]) for t in text.split()]


def auction(calls: list[str], dealer: str = 'North', vul: str = 'None') -> AuctionState:
    a = AuctionState(dealer=dealer, vulnerability=vul, ruleset=BELT)
    for c in calls:
        a.apply_call(a.current_player(), c)
    return a


def robot_games(n: int, base: int = 31_000):
    saved, bb.STRICT = bb.STRICT, True
    try:
        for seed in range(n):
            random.seed(base + seed)
            hands = deal()
            a = AuctionState(dealer=PLAYERS[seed % 4], vulnerability=VULS[seed % 4], ruleset=BELT)
            made = []
            while not a.is_complete:
                who = a.current_player()
                before = AuctionState(dealer=a.dealer, vulnerability=a.vulnerability, ruleset=BELT)
                for s, c in a.calls:
                    before.apply_call(s, c)
                call, why = bb.bid_explained(who, hands[who], a)
                made.append((before, who, call, why))
                a.apply_call(who, call)
            yield hands, a, made
    finally:
        bb.STRICT = saved


def seven_level_auctions():
    """A person's seven-level bid after each opening, from each seat (PR 95
    review: the tables that bid a suit at its cheapest had none left)."""
    for opening in ('1C', '1H', '1S', '1NT', '2C'):
        for passes in range(3):
            for strain in ('C', 'D', 'H', 'S', 'NT'):
                yield [opening] + ['Pass'] * passes + [f'7{strain}']


def test_the_robots_answer_a_seven_level_bid():
    rng = random.Random(95)
    for calls in seven_level_auctions():
        for _ in range(4):
            cards = [Card(s, r) for s in 'SHDC' for r in 'AKQJT98765432']
            rng.shuffle(cards)
            hands = {p: cards[13 * i:13 * i + 13] for i, p in enumerate(PLAYERS)}
            a = auction(calls)
            while not a.is_complete:
                assert isinstance(bb.call_meanings(a), dict)
                who = a.current_player()
                call, _ = bb.bid_explained(who, hands[who], a)
                a.apply_call(who, call)


def test_imports_nothing_from_the_second_highest_robots():
    text = (root_dir / 'belt_bidding.py').read_text()
    assert not re.search(r'^\s*(import|from)\s+(gib|ai)\b', text, re.M)


def test_every_call_is_legal_short_true_and_read_as_meant():
    for hands, a, made in robot_games(150):
        assert a.passed_out or a.get_contract()['doubled'] in ('X', 'XX'), a.calls
        for before, who, call, why in made:
            assert len(why) <= 70, why
            m = bb.meaning_of(before, call)
            assert m.text == why, (before.calls, call, why, m.text)
            h = bb.Hand(hands[who])
            if m.kind == 'pass':
                continue
            assert m.lo <= h.bp <= m.hi, (before.calls, call, why, h.bp)
            for s, n in m.min_len.items():
                assert h.len[s] >= n, (before.calls, call, why, s, h.len[s])
            if m.balanced:
                assert h.balanced, (before.calls, call, why)


def test_belt_points():
    h = bb.Hand(H('AS KS QS JS 10S QH 2H 3H 4D 5D 6D 7C 8C'))
    assert h.exact_bp == 12.5 and h.bp == 12


def test_a_raise_of_a_major_is_game():
    a = auction(['1S', 'Pass'])
    call, why = bb.bid_explained('South', H('KS 9S 4S QH 8H 3H AD 7D 4D 3D 9C 5C 2C'), a)
    assert call == '2S' and 'game' in why
    weak = H('9S 5S 4S QH 8H 3H 8D 7D 4D 3D 9C 5C 2C')
    assert bb.bid_explained('South', weak, a)[0] == 'Pass'


def test_responder_passes_1nt_and_redoubles_the_forced_double():
    hand = H('7S 3S 2S JH 10H 6H KD 2D KC 10C 8C 7C 5C')        # 8 Belt points, balanced
    a = auction(['1NT', 'Pass'])
    assert bb.bid_explained('South', hand, a)[0] == 'Pass'
    a = auction(['1NT', 'Pass', 'Pass', 'X', 'Pass', 'Pass'])
    call, why = bb.bid_explained('South', hand, a)
    assert call == 'XX' and why.startswith('Redouble')
    # Opener, who can't know, never redoubles 1NT on its own.
    a = auction(['1NT', 'Pass', 'Pass', 'X'])
    assert bb.bid_explained('North', H('AS JS 10S AH KH 9H 5H AD 8D 4D 3D JC 6C'), a)[0] == 'Pass'


def test_the_forced_double_says_no_suit_to_buy():
    a = auction(['1H', 'Pass', 'Pass'])
    weak = H('5S 4S 3S 2S 6H 5H 4H 7D 6D 5D 8C 7C 6C')
    assert bb.bid_explained('West', weak, a) == ('X', bb.FORCED_ALERT)
    spades = H('KS QS 9S 7S 3S 6H 5H AD 6D 5D 8C 7C 6C')
    assert bb.bid_explained('West', spades, a)[0] == '1S'


def test_a_free_double_is_takeout():
    a = auction(['1H'])
    call, why = bb.bid_explained('East', H('KS QS 9S 7S 3H AD 6D 5D 2D KC 8C 7C 6C'), a)
    assert call == 'X' and why.startswith('Takeout')


def test_through_belt_and_the_bid_pad():
    a = auction(['1H', 'Pass', 'Pass'])
    saved, belt.OWN_SYSTEM = belt.OWN_SYSTEM, True
    try:
        weak = H('5S 4S 3S 2S 6H 5H 4H 7D 6D 5D 8C 7C 6C')
        assert belt.bid_explained('West', weak, a) == ('X', bb.FORCED_ALERT)
    finally:
        belt.OWN_SYSTEM = saved
    meanings = bb.call_meanings(a)
    assert meanings['X'] == bb.FORCED_ALERT and '1S' in meanings
