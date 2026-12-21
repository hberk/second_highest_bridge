"""The Belt robots (belt.py): GIB's bidding with the forced double, and the
card play (bridge habits, then the sampled solver)."""
from __future__ import annotations
import random
import sys
from pathlib import Path

root_dir = Path(__file__).resolve().parent.parent
if str(root_dir) not in sys.path:
    sys.path.insert(0, str(root_dir))

import belt
from ai import visible_hands
from bridge.rulesets import BELT
from card import Card, deal
from game import AuctionState, PLAYERS, clockwise_from, legal_plays, resolve_trick


def C(text: str) -> Card:
    return Card(text[-1], text[:-1])


def H(text: str) -> list[Card]:
    return [C(t) for t in text.split()]


def robot_auction(hands: dict, dealer: str = 'North') -> AuctionState:
    a = AuctionState(dealer=dealer, ruleset=BELT)
    while not a.is_complete:
        who = a.current_player()
        call, why = belt.bid_explained(who, hands[who], a)
        assert call in a.legal_calls(), (call, a.calls)
        assert len(why) <= 70, why
        a.apply_call(who, call)
    return a


def test_every_belt_auction_ends_doubled_or_passed_out():
    for seed in range(40):
        random.seed(5000 + seed)
        a = robot_auction(deal(), PLAYERS[seed % 4])
        contract = a.get_contract()
        assert a.passed_out or contract['doubled'] in ('X', 'XX'), a.calls


def test_the_pass_out_seat_belts_what_it_would_pass():
    a = AuctionState(dealer='North', ruleset=BELT)
    for call in ('1H', 'Pass', 'Pass'):
        a.apply_call(a.current_player(), call)
    weak = H('5S 4S 3S 2S 6H 5H 4H 7D 6D 5D 8C 7C 6C')
    call, why = belt.bid_explained('West', weak, a)
    assert (call, why) == ('X', belt.FORCED_ALERT)
    assert belt.forced_doubles(a) == set()


def test_a_forced_double_is_left_in():
    a = AuctionState(dealer='North', ruleset=BELT)
    for call in ('1H', 'Pass', 'Pass', 'X'):
        a.apply_call(a.current_player(), call)
    assert belt.forced_doubles(a) == {3}
    for seat in ('North', 'East', 'South'):
        hand = H('AS KS QS JS AH KH QH AD KD QD AC KC QC')
        assert belt.bid_explained(seat, hand, a)[0] == 'Pass'
        a.apply_call(seat, 'Pass')
    assert a.is_complete and a.get_contract()['doubled'] == 'X'


def test_habits_win_cheaply_and_play_second_hand_low():
    saved, belt.SAMPLED_CARDS = belt.SAMPLED_CARDS, 0
    try:
        _habits()
    finally:
        belt.SAMPLED_CARDS = saved


def _habits():
    k_hand = H('AH 5H 2C')
    # Fourth hand, the opponents winning with the K: the ace takes it
    trick = [('North', C('3H')), ('East', C('4H')), ('South', C('KH'))]
    assert belt.play('West', k_hand, trick, 'NT', [], {'North': H('9C 8C 7C')}) == C('AH')
    # ...and with partner's king winning, the low one
    trick = [('North', C('3H')), ('East', C('KH')), ('South', C('4H'))]
    assert belt.play('West', k_hand, trick, 'NT', [], {'North': H('9C 8C 7C')}) == C('5H')
    # Second hand: low
    assert belt.play('East', k_hand, [('North', C('3H'))], 'NT', [],
                     {'North': H('9C 8C')}) == C('5H')


def _play_board(hands: dict, sampled_cards: int) -> dict:
    belt.SAMPLED_CARDS = sampled_cards
    remaining = {s: list(c) for s, c in hands.items()}
    a = robot_auction(hands)
    contract = a.get_contract()
    if contract is None:
        return {}
    played, history, leader = [], [], contract['leader']
    taken = {'N/S': 0, 'E/W': 0}
    for _ in range(13):
        trick = []
        for seat in clockwise_from(leader):
            card = belt.play(seat, remaining[seat], trick, contract['trump'], played,
                             visible=visible_hands(seat, contract, remaining), history=history)
            led = trick[0][1].suit if trick else None
            assert card in legal_plays(remaining[seat], led)
            remaining[seat].remove(card)
            trick.append((seat, card))
        leader = resolve_trick(trick, contract['trump'], BELT)
        taken['N/S' if leader in ('North', 'South') else 'E/W'] += 1
        history.append(trick)
        played.extend(c for _, c in trick)
    assert sum(taken.values()) == 13
    return taken


def test_whole_boards_play_legally():
    saved = belt.SAMPLED_CARDS
    try:
        for seed in range(3):
            random.seed(6000 + seed)
            # habits only, and the Python solver from 4 cards
            _play_board(deal(), 0)
            random.seed(6000 + seed)
            _play_board(deal(), 4)
    finally:
        belt.SAMPLED_CARDS = saved
