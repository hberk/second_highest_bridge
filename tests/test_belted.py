"""Second highest, belted (bridge/rulesets.py BELTED): second highest's trick
rule with Belt's auction, its robots (Belt's system in judgement points), and
its own Challenge deals."""
from __future__ import annotations
import random
import sys
from pathlib import Path

root_dir = Path(__file__).resolve().parent.parent
if str(root_dir) not in sys.path:
    sys.path.insert(0, str(root_dir))

import belt
import belt_bidding as bb
import challenge
from bridge.rulesets import BELT, BELTED, SECOND_HIGHEST, forced_double, highest_wins
from card import Card, deal
from game import AuctionState, PLAYERS, resolve_trick

VULS = ['None', 'N/S', 'E/W', 'Both']


def H(text: str) -> list[Card]:
    return [Card(t[-1], t[:-1]) for t in text.split()]


def test_the_rules_are_second_highest_tricks_and_belt_auctions():
    assert forced_double(BELTED) and not highest_wins(BELTED)
    trick = [('West', Card('S', '7')), ('North', Card('S', 'K')),
             ('East', Card('S', '3')), ('South', Card('S', 'Q'))]
    assert resolve_trick(trick, None, BELTED) == resolve_trick(trick, None, SECOND_HIGHEST) == 'South'
    assert resolve_trick(trick, None, BELT) == 'North'
    a = AuctionState(dealer='North', vulnerability='None', ruleset=BELTED)
    for c in ('1H', 'Pass', 'Pass'):
        a.apply_call(a.current_player(), c)
    assert a.must_belt() and 'Pass' not in a.legal_calls()


def test_judgement_points_and_their_belt_point_equivalent():
    hand = bb.Hand(H('KS QS 9S 2S AH 10H 5H KD 4D 3D JC 8C 2C'), BELTED)
    assert hand.points == 3 + 3 + 1 + 1 + 1 + 3 + 1          # K Q 9, A 10, K, J
    # 13 JP is as rare as 14 Belt points (BELTED_EQUIVALENT[14] == 13)
    assert hand.bp == 14 and bb.JP_UNIT.low(14) <= hand.points < bb.JP_UNIT.low(15)
    for n in range(0, 40):                      # bp(low(n)) never falls below n
        assert bb.JP_UNIT.bp(bb.JP_UNIT.low(n)) >= n
        assert bb.JP_UNIT.high(n) == bb.JP_UNIT.low(n + 1) - 1


def robot_games(n: int, base: int = 51_000):
    saved = bb.STRICT, belt.BELTED_OWN_SYSTEM
    bb.STRICT, belt.BELTED_OWN_SYSTEM = True, True
    try:
        for seed in range(n):
            random.seed(base + seed)
            hands = deal()
            a = AuctionState(dealer=PLAYERS[seed % 4], vulnerability=VULS[seed % 4], ruleset=BELTED)
            made = []
            while not a.is_complete:
                who = a.current_player()
                before = AuctionState(dealer=a.dealer, vulnerability=a.vulnerability, ruleset=BELTED)
                for s, c in a.calls:
                    before.apply_call(s, c)
                call, why = belt.bid_explained(who, hands[who], a)
                made.append((before, who, call, why))
                a.apply_call(who, call)
            yield hands, a, made
    finally:
        bb.STRICT, belt.BELTED_OWN_SYSTEM = saved


def test_every_call_is_legal_short_true_in_jp_and_read_as_meant():
    for hands, a, made in robot_games(120):
        assert a.passed_out or a.get_contract()['doubled'] in ('X', 'XX'), a.calls
        for before, who, call, why in made:
            assert len(why) <= 70, why
            assert 'Belt points' not in why, why
            m = bb.meaning_of(before, call)
            assert m.text == why, (before.calls, call, why, m.text)
            h = bb.Hand(hands[who], BELTED)
            if m.kind == 'pass':
                continue
            assert m.lo <= h.points <= m.hi, (before.calls, call, why, h.points)
            for s, n in m.min_len.items():
                assert h.len[s] >= n, (before.calls, call, why, s, h.len[s])


def test_the_switch_is_on_and_both_systems_make_the_forced_double():
    assert belt.BELTED_OWN_SYSTEM is True
    a = AuctionState(dealer='North', vulnerability='None', ruleset=BELTED)
    for c in ('1S', 'Pass', 'Pass'):
        a.apply_call(a.current_player(), c)
    weak = H('5S 4S 3S 2S 6H 5H 4H 7D 6D 5D 8C 7C 6C')
    try:
        for on in (True, False):
            belt.BELTED_OWN_SYSTEM = on
            assert belt.bid_explained('West', weak, a) == ('X', belt.FORCED_ALERT), on
    finally:
        belt.BELTED_OWN_SYSTEM = True


def test_a_challenge_board_plays_second_highest_cards_doubled():
    ids = challenge.deal_ids(BELTED)
    assert ids, 'data/belted_challenge_deals.json'
    t = challenge.robot_table(ids[0], 'North', 'None', BELTED)
    assert t.get('ruleset') == BELTED
    if t['contract']:
        assert t['contract']['doubled'] in ('X', 'XX')
        for e in t['tricks_log']:
            assert e['winner'] == resolve_trick(e['plays'], t['contract']['trump'], BELTED)
    rec = challenge.as_history_record(t, 1, 'Robots')
    assert rec['ruleset'] == BELTED
