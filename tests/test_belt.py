"""The BELT ruleset ("buy it or belt it"): ordinary bridge tricks, and every
contract ends doubled. See bridge/rulesets.py."""
from __future__ import annotations
import json
import sys
from pathlib import Path

root_dir = Path(__file__).resolve().parent.parent
if str(root_dir) not in sys.path:
    sys.path.insert(0, str(root_dir))

from card import Card
from game import AuctionState, PLAYERS, clockwise_from, resolve_trick
from bridge.rulesets import BELT, SECOND_HIGHEST, check
from bridge.scoring import score_contract
from bridge.solver.bitstate import HIGHEST, SECOND_HIGHEST as SH_TABLE, Position, resolve
from bridge.solver.convert import text_to_index, text_to_mask, trump_to_index
from bridge.solver.search import Search
from bridge.solver import api
from challenge import par_from_tricks

FIXTURE = Path(__file__).resolve().parent / 'fixtures' / 'endings_belt.json'


def C(text: str) -> Card:
    return Card(text[-1], text[:-1])


def trick(leader: str, *cards: str) -> list:
    return list(zip(clockwise_from(leader), (C(c) for c in cards)))


def auction(*calls: str, dealer: str = 'North', ruleset: str = BELT) -> AuctionState:
    a = AuctionState(dealer=dealer, ruleset=ruleset)
    for call in calls:
        a.apply_call(a.current_player(), call)
    return a


# ── The ruleset ──────────────────────────────────────────────────────────────

def test_ruleset_defaults_to_second_highest():
    assert check(None) == SECOND_HIGHEST
    assert AuctionState().ruleset == SECOND_HIGHEST
    try:
        check('bogus')
    except ValueError:
        pass
    else:
        raise AssertionError('an unknown ruleset must be refused')


# ── Who wins the trick ───────────────────────────────────────────────────────

def test_highest_card_wins_under_belt():
    t = trick('North', 'AH', '5H', 'KH', '2H')
    assert resolve_trick(t, 'NT', BELT) == 'North'
    assert resolve_trick(t, 'NT') == 'South'          # second highest: the king


def test_belt_trump_and_discards():
    # A low trump beats the ace of the led suit; a discard never wins
    assert resolve_trick(trick('North', 'AH', '2S', 'KH', 'AS'), 'S', BELT) == 'West'
    assert resolve_trick(trick('North', 'AH', '2S', 'KH', 'AD'), 'S', BELT) == 'East'
    assert resolve_trick(trick('North', '5C', 'AH', 'KD', 'QS'), 'NT', BELT) == 'North'


def test_solver_resolve_matches_the_oracle():
    t = trick('East', '9D', 'QD', '3S', 'KD')
    plays = tuple(text_to_index(c) for c in ('9D', 'QD', '3S', 'KD'))
    for ruleset, table in ((BELT, HIGHEST), (SECOND_HIGHEST, SH_TABLE)):
        for trump in ('S', 'NT'):
            want = resolve_trick(t, trump, ruleset)
            got = resolve(plays, PLAYERS.index('East'), trump_to_index(trump), table)
            assert PLAYERS[got] == want, (ruleset, trump)


# ── The auction: buy it or belt it ───────────────────────────────────────────

def test_pass_out_seat_may_not_pass_an_undoubled_bid():
    a = auction('1H', 'Pass', 'Pass')
    assert a.current_player() == 'West'
    assert a.must_belt()
    legal = a.legal_calls()
    assert 'Pass' not in legal and 'X' in legal and '1S' in legal
    try:
        a.apply_call('West', 'Pass')
    except ValueError:
        pass
    else:
        raise AssertionError('passing out an undoubled bid must be refused')


def test_second_highest_auction_is_unchanged():
    a = auction('1H', 'Pass', 'Pass', ruleset=SECOND_HIGHEST)
    assert not a.must_belt() and 'Pass' in a.legal_calls()


def test_belted_contract_ends_doubled_and_may_be_run_from():
    a = auction('1H', 'Pass', 'Pass', 'X')
    assert not a.must_belt() and 'Pass' in a.legal_calls()
    a = auction('1H', 'Pass', 'Pass', 'X', 'Pass', 'Pass', 'Pass')
    assert a.is_complete and a.get_contract()['doubled'] == 'X'
    # North runs: the new bid must be belted too
    a = auction('1H', 'Pass', 'Pass', 'X', '1S', 'Pass', 'Pass')
    assert a.current_player() == 'West' and a.must_belt()


def test_redoubled_bid_may_be_passed_out():
    a = auction('1H', 'Pass', 'Pass', 'X', 'XX', 'Pass', 'Pass')
    assert 'Pass' in a.legal_calls()
    a.apply_call(a.current_player(), 'Pass')
    assert a.is_complete and a.get_contract()['doubled'] == 'XX'


def test_free_double_and_passed_out_deal():
    a = auction('1H', 'X', 'Pass', 'Pass', 'Pass')
    assert a.is_complete and a.get_contract()['doubled'] == 'X'
    a = auction('Pass', 'Pass', 'Pass', 'Pass')
    assert a.is_complete and a.passed_out


def test_only_the_pass_out_seat_is_forced():
    a = auction('1H')                      # LHO may pass
    assert 'Pass' in a.legal_calls()
    a = auction('1H', 'Pass')              # partner may pass
    assert 'Pass' in a.legal_calls()
    a = auction('Pass', 'Pass', '1C', 'Pass', 'Pass')
    assert a.current_player() == 'East' and a.must_belt()


# ── Scoring: normal duplicate, doubled ───────────────────────────────────────

def test_low_doubled_contracts_are_games():
    def points(level, strain, doubled, taken):
        c = {'side': 'N/S', 'vulnerability': 'None', 'level': level, 'strain': strain,
             'tricks_needed': level + 6, 'doubled': doubled}
        return score_contract(c, {'N/S': taken, 'E/W': 13 - taken})['points']
    assert points(2, 'S', 'X', 8) == 470
    assert points(2, 'S', 'X', 10) == 670 > points(4, 'S', 'X', 10) == 590
    assert points(1, 'S', 'XX', 7) == 520


# ── The solver under the highest-card rule ───────────────────────────────────

def _entries(max_cards: int = 4):
    data = json.loads(FIXTURE.read_text(encoding='utf-8'))
    for entry in data['positions']:
        if entry['cards_each'] <= max_cards:
            yield entry


def _position(entry: dict) -> Position:
    return Position(tuple(text_to_mask(entry['hands'][seat]) for seat in PLAYERS),
                    PLAYERS.index(entry['leader']),
                    tuple(text_to_index(t) for t in entry['trick'].split()),
                    trump_to_index(entry['strain']), HIGHEST)


def test_search_matches_the_belt_fixture():
    for entry in _entries(5):
        pos = _position(entry)
        assert Search(pos.trump, rule=HIGHEST).value(pos) == entry['ns_tricks'], entry['id']


def test_belt_fixture_differs_from_second_highest():
    # A crafted all-spade ending: North's A K Q take every trick in bridge
    data = {e['id']: e for e in _entries()}
    assert data['crafted-single-suit-nt']['ns_tricks'] == 3
    second = json.loads((FIXTURE.parent / 'endings.json').read_text(encoding='utf-8'))
    differ = sum(1 for a, b in zip(second['positions'],
                                   json.loads(FIXTURE.read_text(encoding='utf-8'))['positions'])
                 if a['ns_tricks'] != b['ns_tricks'])
    assert differ > 20, differ


def test_api_solves_under_belt():
    hands = {'North': [C('AS'), C('KS')], 'East': [C('QS'), C('JS')],
             'South': [C('2H'), C('3H')], 'West': [C('4H'), C('5H')]}
    assert api.solve_deal(hands, 'NT', 'North', ruleset=BELT) == {'N/S': 2, 'E/W': 0}
    assert api.solve_deal(hands, 'NT', 'North')['N/S'] == 0


# ── Par: every contract doubled ──────────────────────────────────────────────

def test_belt_par_redoubles_a_making_contract():
    # N/S take 8 tricks in spades, E/W 2 anywhere: 1♠XX+1 (720) beats 2♠XX (640)
    tricks = lambda strain, side: (8 if (strain, side) == ('S', 'N/S')
                                   else 2 if side == 'E/W' else 4)
    belt = par_from_tricks(tricks, 'N/S', 'None', BELT)
    assert (belt['level'], belt['strain'], belt['doubled'], belt['score']) == (1, 'S', 'XX', 720)
    plain = par_from_tricks(tricks, 'N/S', 'None')
    assert (plain['level'], plain['doubled'], plain['score']) == (2, 'None', 110)


def test_belt_par_counts_the_cheap_sacrifice():
    # With 4 tricks E/W's 1NT doubled costs 500 < 720, so N/S must climb to 2♠XX
    tricks = lambda strain, side: 8 if (strain, side) == ('S', 'N/S') else 4
    belt = par_from_tricks(tricks, 'N/S', 'None', BELT)
    assert (belt['level'], belt['strain'], belt['doubled'], belt['score']) == (2, 'S', 'XX', 640)


def test_rust_belt_shortcuts_match_the_python_solver():
    """The Rust solver's BELT-only shortcuts (sure tricks, the top trump) are
    checked here on random endings against the Python search, which has none.
    A wrong shortcut was caught exactly this way (2026-12-21)."""
    import random
    import subprocess
    import unittest
    from card import deal
    exe = root_dir / 'research' / 'solver-rs' / 'target' / 'release' / 'solver-rs'
    if not exe.exists():
        raise unittest.SkipTest('the Rust solver is not built')
    for seed in range(120):
        random.seed(seed + 1000)
        hands = deal()
        rng = random.Random(seed)
        k = rng.choice([4, 5, 6])
        h = {}
        for seat in PLAYERS:
            cards = list(hands[seat])
            rng.shuffle(cards)
            h[seat] = cards[:k]
        strain = rng.choice(['C', 'D', 'H', 'S', 'NT'])
        leader = rng.choice(PLAYERS)
        want = api.solve_deal(h, strain, leader, ruleset=BELT)['N/S']
        payload = {'hands': {s: ' '.join(f"{c.rank}{c.suit}" for c in h[s]) for s in PLAYERS},
                   'strain': strain, 'queries': [{'leader': leader}], 'ruleset': 'belt'}
        out = subprocess.run([str(exe)], input=json.dumps(payload), capture_output=True,
                             text=True, check=True)
        got = json.loads(out.stdout)['results'][0]['ns_tricks']
        assert got == want, (seed, strain, leader, want, got)
