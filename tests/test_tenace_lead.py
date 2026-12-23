"""The user's 2♠ board by West (Dec 21): leading into dummy's tenace
(ai.TENACE_LEAD) and covering so partner can see (ai.COVER_PARTNER_SIGHT).

Dummy East holds ♠93 ♥753 ♦Q6 ♣AQ84. At trick 3 South led the 5♦ from K543
into dummy's Q6, and dummy, last to play, picked the Q to make West's 8 win.
At trick 6 West led the 9♥ and North, with Q♥ 10♥ 4♥, played the 4: after
the 10, South's A♥ or K♥ pushes it into second place.
"""
from __future__ import annotations

import sys
from contextlib import contextmanager
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import ai
from card import Card


def C(text: str) -> Card:
    return Card(text[-1], text[:-1])


def H(text: str) -> list[Card]:
    return [C(t) for t in text.split()]


def T(text: str) -> list:
    return [(seat, C(card)) for seat, card in (p.split(':') for p in text.split())]


@contextmanager
def switch(name: str, value):
    saved = getattr(ai, name)
    setattr(ai, name, value)
    try:
        yield
    finally:
        setattr(ai, name, saved)


SHOWN = {'South': {'D': 4}, 'West': {'S': 5}, 'North': {'D': 3}, 'East': {'S': 3}}
TRICKS = [T('North:9D East:2D South:AD West:JD'), T('West:JS North:KS East:8S South:QS'),
          T('South:5D West:8D North:7D East:QD'), T('West:JC North:KC East:4C South:5C'),
          T('West:5S North:10S East:3S South:4S')]


def _trick3(on: bool) -> Card:
    history = TRICKS[:2]
    played = [c for t in history for _, c in t]
    south = H('4S AH KH 6H KD 5D 4D 3D 10C 7C 5C')
    east = H('9S 3S 7H 5H 3H QD 6D AC QC 8C 4C')
    with switch('TENACE_LEAD', on):
        return ai.ai_play('South', south, [], 'S', played, {'East': east}, history, SHOWN)


def test_south_leads_partners_diamonds_into_dummy_without_the_rule():
    assert _trick3(False) == C('5D')


def test_south_does_not_lead_into_dummys_q6():
    assert _trick3(True).suit != 'D'


def test_a_suit_dummys_top_card_does_not_rule_is_safe():
    # Dummy's 753 has a choice (the 4 between), but its 7 is under unseen
    # hearts, so hearts is the safe suit; dummy's AQ84 rules clubs.
    played = [c for t in TRICKS[:2] for _, c in t]
    south = H('4S AH KH 6H KD 5D 4D 3D 10C 7C 5C')
    east = {'East': H('9S 3S 7H 5H 3H QD 6D AC QC 8C 4C')}
    count = ai.TableCount('South', south, [], 'S', played, east, TRICKS[:2], SHOWN)
    assert ai._dummy_choice_last('South', south, 'D', east, count)
    assert ai._dummy_choice_last('South', south, 'C', east, count)
    assert not ai._dummy_choice_last('South', south, 'H', east, count)


def _trick6(on: bool) -> Card:
    played = [c for t in TRICKS for _, c in t]
    north = H('QH 10H 4H 10D 9C 6C 3C 2C')
    east = H('9S 7H 5H 3H 6D AC QC 8C')
    # The rule as built: SAMPLED_DEFENCE_PLAY would decide this card itself.
    with switch('COVER_PARTNER_SIGHT', on), switch('SAMPLED_DEFENCE_PLAY', False):
        return ai.ai_play('North', north, T('West:9H'), 'S', played, {'East': east},
                          TRICKS, SHOWN)


def test_the_defences_sampled_search_covers_with_the_ten():
    # COVER_PARTNER_SIGHT stays off; the sampled follow (SAMPLED_DEFENCE_PLAY,
    # 2026-12-23) finds the 10 on its own.
    played = [c for t in TRICKS for _, c in t]
    north = H('QH 10H 4H 10D 9C 6C 3C 2C')
    east = H('9S 7H 5H 3H 6D AC QC 8C')
    with switch('COVER_PARTNER_SIGHT', False), switch('SAMPLED_DEFENCE_PLAY', True):
        assert ai.ai_play('North', north, T('West:9H'), 'S', played, {'East': east},
                          TRICKS, SHOWN) == C('10H')


def test_north_plays_low_for_a_partner_who_sees_everything():
    assert _trick6(False) == C('4H')


def test_north_covers_the_nine_with_the_ten():
    assert _trick6(True) == C('10H')


def test_a_narrower_share_covers_with_the_queen():
    # The share is what makes the 10 the card: at 0.10 only the Q is close
    # enough to the plan's best.
    with switch('COVER_PARTNER_SIGHT_SHARE', 0.10):
        assert _trick6(True) == C('QH')


if __name__ == '__main__':
    failed = 0
    for name, fn in list(globals().items()):
        if name.startswith('test_') and callable(fn):
            try:
                fn()
                print(f"PASS {name}")
            except AssertionError as exc:
                failed += 1
                print(f"FAIL {name}: {exc}")
    sys.exit(1 if failed else 0)
