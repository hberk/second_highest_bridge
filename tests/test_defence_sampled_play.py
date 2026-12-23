"""Two card play rules from the Dec 22 trace of the robots' gross mistakes.

`ai.SAMPLED_DEFENCE_PLAY`: a defender's follow or discard from trick 6 comes
from the sampled search, as its leads already did. Deal 186, 3NT by South,
trick 8: South leads the 6♦, West holds K♦ 5♦ 3♦ and dummy North J♦ 10♦.
`_middle_play` ducked with the 3♦, counting dummy's ten and East's unseen ace
as cards that take the king back. In this game East's A♦ over the K♦ makes
the king second-highest, so the king wins; the 3♦ let dummy's 10♦ win
(two tricks double dummy).

`ai.GAP_PARTNER_CARDS` (K6): `_gap` no longer counts partner's cards in view
as cards an opponent could hold. Deal 92, 3♣ doubled by North, trick 4: dummy
South holds 7♠ 5♠ 3♠ and 10♦ 7♦ 6♦ 4♦ 3♦. Declarer's 8♦ counted as a
defender's card between dummy's 10♦ and 7♦, so `_lead` named spades and its
5♠, and the count (`_count_lead`), agreeing on the suit, kept that card: four
tricks worse than the 7♠. Counted right, `_lead` names diamonds, and the
count moves the lead to spades with its own card, the 7♠.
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


def _alerts(texts: list[str]) -> dict:
    return {i: t for i, t in enumerate(texts)}


def _west_186(on: bool) -> Card:
    history = [T(t) for t in (
        'West:8D North:9D East:4D South:QD', 'North:KS East:5S South:AS West:9S',
        'North:10S East:JS South:2S West:2H', 'North:QH East:4H South:JH West:10H',
        'South:AH West:KH North:3H East:9H', 'West:8H North:5H East:4C South:7H',
        'South:3S West:2D North:AC East:6S')]
    played = [c for t in history for _, c in t]
    calls = [('South', '1S'), ('West', 'Pass'), ('North', '2C'), ('East', 'Pass'),
             ('South', '2NT'), ('West', 'Pass'), ('North', '3NT'), ('East', 'Pass'),
             ('South', 'Pass'), ('West', 'Pass')]
    shown = {'North': {'C': 3}, 'East': {}, 'South': {'S': 5}, 'West': {},
             'judge': {s: {} for s in ('North', 'East', 'South', 'West')},
             'auction': {'vulnerability': 'E/W', 'calls': calls, 'alerts': _alerts([
                 '5+ ♠, 11-21 HCP.', 'No action.', '3+ ♣, 12+ HCP. Game forcing.', 'No action.',
                 'Balanced or no other bid. Game forcing.', 'No action.', 'To play.', 'No action.',
                 'Partner placed the contract.', 'No action.'])}}
    with switch('SAMPLED_DEFENCE_PLAY', on):
        return ai.ai_play('West', H('KD 5D 3D 5C 3C 2C'), T('South:6D'), 'NT', played,
                          {'North': H('6H JD 10D QC 7C 6C')}, history, shown)


def test_west_ducks_without_the_search():
    assert _west_186(False) == C('3D')


def test_west_plays_the_king_under_easts_ace():
    assert _west_186(True) == C('KD')


def _south_92(on: bool) -> Card:
    history = [T(t) for t in ('East:QC South:8C West:4C North:9C',
                              'North:AC East:KC South:10C West:AS',
                              'East:6C South:2C West:3H North:KS')]
    played = [c for t in history for _, c in t]
    south = H('7S 5S 3S 10D 7D 6D 4D 3D JC 3C')
    calls = [('North', '1NT'), ('East', '2H'), ('South', '2NT'), ('West', 'Pass'),
             ('North', '3C'), ('East', 'X'), ('South', 'Pass'), ('West', 'Pass'), ('North', 'Pass')]
    shown = {'North': {}, 'East': {'H': 5, 'C': 4}, 'South': {}, 'West': {},
             'judge': {s: {} for s in ('North', 'East', 'South', 'West')},
             'auction': {'vulnerability': 'None', 'calls': calls, 'alerts': _alerts([
                 '15-17 HCP, balanced.', '5+ ♥ and a 4+ minor.', 'Lebensohl: relay to 3C. Artificial.',
                 "Happy in partner's major.", 'Completing the Lebensohl relay, ♣.', 'Penalty: 4+ ♣.',
                 'Clubs, to play.', "Partner's penalty double stands.", 'Nothing to add.'])}}
    visible = {'South': list(south), 'North': H('JS 2S QH 9H 7H 6H AD QD 8D 2D')}
    with switch('GAP_PARTNER_CARDS', on):
        return ai.ai_play('South', south, [], 'C', played, visible, history, shown)


def test_gap_counted_declarers_eight_as_theirs():
    assert _south_92(False) == C('5S')


def test_gap_leaves_out_partners_cards():
    assert _south_92(True) == C('7S')


if __name__ == '__main__':
    import unittest
    loader = unittest.TestLoader()
    suite = unittest.TestSuite(unittest.FunctionTestCase(f) for n, f in sorted(globals().items())
                               if n.startswith('test_') and callable(f))
    sys.exit(not unittest.TextTestRunner(verbosity=2).run(suite).wasSuccessful())
