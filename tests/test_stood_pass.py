"""A pass over partner's call stands (ai.STOOD_PASS, the user's rule of
2026-11-28: every bid reads the whole auction). Boards from the audit,
seed 7M fresh deals (/mnt/project-files/whole-auction/REPORT.md)."""
from __future__ import annotations
import sys
from pathlib import Path

root_dir = Path(__file__).resolve().parent.parent
if str(root_dir) not in sys.path:
    sys.path.insert(0, str(root_dir))

import ai
import gib
from card import Card
from game import AuctionState


def hand(text: str) -> list:
    return [Card(token[-1], token[:-1]) for token in text.split()]


def after(calls: str, dealer: str) -> AuctionState:
    auction = AuctionState(dealer=dealer, vulnerability='None')
    for call in calls.split():
        auction.apply_call(auction.current_player(), call)
    return auction


def test_stale_takeout_double_is_not_answered_again():
    # Deal 313: P 1H X 3H P 4H P P, South passed 3H freely and then
    # "answered" the double of 1H with 4S on three points.
    a = after('Pass 1H X 3H Pass 4H Pass Pass', 'South')
    call, alert = ai.ai_bid_explained('South', hand('8S 7S 5S 3S 2S 8H JD 9D 8D 5D QC 8C 5C'), a)
    assert call == 'Pass', (call, alert)


def test_the_users_board_shape():
    # The user's board (2026-11-28): 1C X 2S P 3D P P, North had passed 2S
    # freely, then bid 3H on three hearts "answering the double".
    a = after('1C X 2S Pass 3D Pass Pass', 'East')
    call, alert = ai.ai_bid_explained('North', hand('7S 4S JH 8H 5H 9D 6D 4D 2D 10C 8C 6C 3C'), a)
    assert call == 'Pass', (call, alert)
    # gib.PASSED_ADVANCER_STANDS fixes this board as well; with both off the
    # 3H comes back.
    saved = gib.PASSED_ADVANCER_STANDS
    ai.STOOD_PASS = None
    try:
        call, _ = ai.ai_bid_explained('North', hand('7S 4S JH 8H 5H 9D 6D 4D 2D 10C 8C 6C 3C'),
                                      after('1C X 2S Pass 3D Pass Pass', 'East'))
        assert call == 'Pass', call
        gib.PASSED_ADVANCER_STANDS = False
        old, _ = ai.ai_bid_explained('North', hand('7S 4S JH 8H 5H 9D 6D 4D 2D 10C 8C 6C 3C'),
                                     after('1C X 2S Pass 3D Pass Pass', 'East'))
    finally:
        ai.STOOD_PASS = 'fit'
        gib.PASSED_ADVANCER_STANDS = saved
    assert old == '3H', old


def test_a_pass_of_their_double_limits_nothing():
    # Deal 1390: 1NT X P 2D P 2H. West's pass of the double said "happy in
    # 1NT", so its 3C is not blocked (test_gib's runout test: 2S stays).
    a = after('1NT X Pass 2D Pass 2H', 'East')
    assert ai._stood_pass('West', a, ('3C', 'x')) is None


def test_raise_of_our_suit_still_competes():
    # 1D 1S 2D P 3D P P: North passed over their 2D; raising partner's
    # spades now is the fit speaking, and stays. A new suit does not.
    a = after('1D 1S 2D Pass 3D Pass Pass', 'East')
    assert ai._stood_pass('North', a, ('3S', 'x')) is None
    assert ai._stood_pass('North', a, ('3H', 'x'))[0] == 'Pass'
    assert ai._stood_pass('North', a, ('3NT', 'x'))[0] == 'Pass'


def test_pass_over_uncontested_call_is_not_free():
    # 1NT P P 2C P 2D: my pass came over partner's 1NT before they bid,
    # so with STOOD_FREE_ONLY it limits nothing yet.
    a = after('1NT Pass Pass 2C Pass 2D', 'North')
    assert ai._stood_pass('South', a, ('2NT', 'x')) is None


if __name__ == '__main__':
    for name, fn in list(globals().items()):
        if name.startswith('test_'):
            fn()
    print("STOOD_PASS tests passed.")
