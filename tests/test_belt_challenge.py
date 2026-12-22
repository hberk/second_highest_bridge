"""Buy it or belt it's Challenge and Bidding training deals (research/
solve_belt_deals.py) and challenge.py under the Belt ruleset: the libraries
are their own, completely solved, and a robot board is graded against Belt
par."""
from __future__ import annotations
import json
import sys
from pathlib import Path

root_dir = Path(__file__).resolve().parent.parent
if str(root_dir) not in sys.path:
    sys.path.insert(0, str(root_dir))

import belt
import challenge
from bridge.rulesets import BELT

DATA = root_dir / 'data'
SEATS = ('North', 'East', 'South', 'West')


def _deals(name: str) -> list[dict]:
    return json.loads((DATA / name).read_text())['deals']


def _hand_key(d: dict) -> str:
    return '|'.join(' '.join(sorted(d['hands'][p].split())) for p in SEATS)


def test_belt_libraries_are_complete_and_their_own():
    challenge_deals = _deals('belt_challenge_deals.json')
    training = _deals('belt_training_deals.json')
    assert len(challenge_deals) == 400 and len(training) == 400
    for d in challenge_deals + training:
        assert len(d['tricks']) == 20
        assert all(0 <= n <= 13 for n in d['tricks'].values())
    belt_sets = [{_hand_key(d) for d in challenge_deals}, {_hand_key(d) for d in training}]
    second = [{_hand_key(d) for d in _deals(n)} for n in ('solved_deals.json', 'training_deals.json')]
    # Belt Training never shows a Belt Challenge hand, and neither reuses a second highest deal.
    assert not belt_sets[0] & belt_sets[1]
    for s in second:
        assert not s & belt_sets[0] and not s & belt_sets[1]


def test_belt_par_is_always_doubled():
    """Under Belt no contract stands undoubled, so par on every library deal
    is doubled (failing) or redoubled (making), or the deal is passed out."""
    for deal_id in challenge.deal_ids(BELT):
        for vul in ('None', 'Both'):
            par = challenge.par(deal_id, 'N/S', vul, BELT)
            if par['strain'] is None:
                assert par['score'] == 0
                continue
            assert par['doubled'] in ('X', 'XX'), (deal_id, par)
            makes = par['tricks'] >= par['level'] + 6
            assert par['doubled'] == ('XX' if makes else 'X'), (deal_id, par)


def test_a_belt_robot_board_is_graded_against_belt_par():
    old = belt.SAMPLED_CARDS
    belt.SAMPLED_CARDS = 4          # the Python solver is slow: sample only the last tricks
    try:
        deal_id = challenge.deal_ids(BELT)[0]
        table = challenge.robot_table(deal_id, 'North', 'None', BELT)
    finally:
        belt.SAMPLED_CARDS = old
    assert table['ruleset'] == BELT
    assert table['contract'] is None or table['contract']['doubled'] in ('X', 'XX')
    record = challenge.as_history_record(table, 1, "Robots' board")
    assert record['ruleset'] == BELT
    g = challenge.grade(deal_id, 'N/S', table['contract'], table['declarer_tricks'], 'None', ruleset=BELT)
    assert g['par'] == challenge.par(deal_id, 'N/S', 'None', BELT)
    assert g['total_loss'] == g['bidding_loss'] + g['play_loss']
    # The second highest library is untouched by the ruleset.
    assert challenge.deal_ids() == sorted(challenge.load_library())


if __name__ == '__main__':
    for name, fn in list(globals().items()):
        if name.startswith('test_'):
            fn()
            print(f"ok  {name}")
