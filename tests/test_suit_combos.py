"""The suit combination solver (bridge/suit_combos.py): its trick rule against
the rules oracle, its perfect-guess tricks against a plain minimax, its lines
against every defence, and its answers against the solved list checked by hand
in October 2026."""
from __future__ import annotations
import sys
from functools import lru_cache
from itertools import permutations
from pathlib import Path

root_dir = Path(__file__).resolve().parent.parent
if str(root_dir) not in sys.path:
    sys.path.insert(0, str(root_dir))

from card import Card, RANKS
from bridge.trick import resolve_trick
from bridge.rulesets import BELT
from bridge.suit_combos import (ORDER, Search, _winner, layouts, parse, perfect, ranks, show, solve)


def test_parse_and_show():
    assert parse('AQ102') == parse('AQT2')
    assert show(parse('AQT2')) == 'AQ102'
    assert parse('-') == 0 and show(0) == '-'


def test_winner_matches_rules_oracle():
    # every trick of up to four distinct ranks, some seats discarding
    seats = ['North', 'East', 'South', 'West']
    for cards in permutations(range(6), 4):
        for voids in range(16):
            plays = [(seats[k][0], None if voids >> k & 1 and k else cards[k]) for k in range(4)]
            trick = [(seats[k], Card('S', RANKS[r]) if r is not None else Card('H', '2'))
                     for k, (_, r) in enumerate(plays)]
            assert resolve_trick(trick, None)[0] == _winner(plays)
            assert resolve_trick(trick, None, BELT)[0] == _winner(plays, highest=True)


def test_layout_chances_add_up():
    for n, s in [('A9432', 'K5'), ('AKQ', '432'), ('AKQJ1098765', '432')]:
        assert abs(sum(p for *_, p in layouts(parse(n), parse(s))) - 1) < 1e-12


@lru_cache(maxsize=None)
def _minimax(n, s, e, w, won=0, hi=False):
    """Declarer's tricks seeing every card, the defenders playing their best;
    `hi`: the highest card wins (Belt)."""
    if not n and not s:
        return won
    best = -1
    for seat in 'NS':
        hand = n if seat == 'N' else s
        for r in ranks(hand):
            best = max(best, _trick(ORDER[seat], 1, ((seat, r),), n, s, e, w, won, hi))
    return best


@lru_cache(maxsize=None)
def _trick(order, pos, plays, n, s, e, w, won, hi=False):
    if pos == 1:
        seat, r = plays[0]
        n, s = (n & ~(1 << r), s) if seat == 'N' else (n, s & ~(1 << r))
    if pos == 4:
        winner = _winner(plays, hi)
        return _minimax(n, s, e, w, won + (winner in 'NS'), hi)
    seat = order[pos]
    hand = {'N': n, 'S': s, 'E': e, 'W': w}[seat]
    cards = ranks(hand) or [None]
    vals = []
    for r in cards:
        bit = 0 if r is None else 1 << r
        n2, s2, e2, w2 = (n & ~bit if seat == 'N' else n, s & ~bit if seat == 'S' else s,
                          e & ~bit if seat == 'E' else e, w & ~bit if seat == 'W' else w)
        vals.append(_trick(order, pos + 1, plays + ((seat, r),), n2, s2, e2, w2, won, hi))
    return max(vals) if seat in 'NS' else min(vals)


def test_perfect_matches_plain_minimax():
    for n, s in [('A32', 'QJT'), ('K2', '543'), ('AQ2', '54'), ('J32', 'A5')]:
        nm, sm = parse(n), parse(s)
        assert perfect(n, s) == [_minimax(nm, sm, e, w) for e, w, _ in layouts(nm, sm)], (n, s)


def _against_every_defence(sol, i):
    """Tricks the line takes on layout i when the defenders try every card:
    the fewest. Declarer follows the solution's line wherever play goes."""
    srch = sol.search
    e0, w0, _ = sol.splits[i]

    def lead(n, s, pe, pw, won, live, vec):
        prov = srch.lead(n, s, pe, pw, won, live).get(vec)
        if prov is None:
            return won
        seat, r, vec = prov
        n2, s2 = srch._take(seat, r, n, s)
        return play(ORDER[seat], 1, ((seat, r),), n2, s2, pe, pw, won, live, vec)

    def play(order, pos, plays, n, s, pe, pw, won, live, vec):
        if pos == 4:
            return lead(n, s, pe, pw, won + (_winner(plays, srch.highest) in 'NS'), live, vec)
        who = order[pos]
        prov = srch.play(order, pos, plays, n, s, pe, pw, won, live)[vec]
        if who in 'NS':
            r, v = prov
            n2, s2 = srch._take(who, r, n, s)
            return play(order, pos + 1, plays + ((who, r),), n2, s2, pe, pw, won, live, v)
        held = (e0 & ~pe) if who == 'E' else (w0 & ~pw)
        worst = 99
        for r in ranks(held) or [None]:
            v = dict(prov)[r]
            live2 = srch.options(who, pe, pw, live)[r]
            bit = 0 if r is None else 1 << r
            pe2, pw2 = (pe | bit, pw) if who == 'E' else (pe, pw | bit)
            worst = min(worst, play(order, pos + 1, plays + ((who, r),), n, s, pe2, pw2, won, live2, v))
        return worst

    return lead(sol.north, sol.south, 0, 0, 0, sol.live, sol.vector)


def test_lines_hold_against_every_defence():
    for n, s, t in [('A32', 'QJT', 2), ('QJ32', 'A54', 3), ('AQT2', '543', 3), ('A9432', 'K5', 4)]:
        sol = solve(n, s, t)
        for i in range(len(sol.splits)):
            made = _against_every_defence(sol, i) >= t
            assert made == sol.per_layout[i], (n, s, t, i)


def test_line_play_out():
    sol = solve('A9432', 'K5', 4)
    i = next(k for k, (e, w, _) in enumerate(sol.splits) if show(e) == '76')
    tricks = sol.line(i)
    assert sum(w in 'NS' for _, w in tricks) >= 4
    assert all(len(p) == 4 for p, _ in tricks)


# October 2026's solved list, checked by hand: (north, south) -> % per target 1, 2, ...
SOLVED = {
    ('A32', 'QJT'): [50.5, 18.7], ('A2', 'QJT'): [50.0, 11.2],
    ('QJ32', 'A54'): [100, 82.2, 32.2, 9.3], ('AQT2', '543'): [100, 47.2, 8.7],
    ('AQ2', '543'): [37.8, 4.8], ('K2', '543'): [20.2, 3.0, 0.4], ('AJT', '432'): [19.2, 5.2],
    ('K432', 'A65'): [100, 100, 64.5, 16.0], ('AJ32', 'T954'): [100, 100, 100, 17.0],
    ('Q7532', 'J64'): [100, 100, 100, 59.3, 22.3], ('AKQ', '432'): [],
}
FIRST = {('A32', 'QJT', 2): ('N', '2'), ('A2', 'QJT', 2): ('S', 'T'), ('QJ32', 'A54', 4): ('N', 'J'),
         ('AQT2', '543', 3): ('S', '3'), ('K2', '543', 2): ('N', 'K'), ('Q7532', 'J64', 5): ('S', 'J')}


def test_matches_solved_list():
    for (n, s), pcts in SOLVED.items():
        dd = perfect(n, s)
        assert max(dd) == len(pcts), (n, s)
        for t, pct in enumerate(pcts, 1):
            assert round(100 * solve(n, s, t).value, 1) == pct, (n, s, t)
    for (n, s, t), (seat, r) in FIRST.items():
        first = solve(n, s, t).first
        assert first == (seat, '23456789TJQKA'.index(r)), (n, s, t, first)


def test_perfect_guess_column():
    # the solved list's "perfect guess" column: chance declarer could make t seeing everything
    for (n, s), t, pct in [(('A32', 'QJT'), 1, 54.8), (('A32', 'QJT'), 2, 23.0), (('QJ32', 'A54'), 3, 41.5),
                            (('AQT2', '543'), 2, 58.5), (('K2', '543'), 2, 5.2)]:
        dd = perfect(n, s)
        w = [p for *_, p in layouts(parse(n), parse(s))]
        assert round(100 * sum(p for p, d in zip(w, dd) if d >= t), 1) == pct


def test_twist_three_three_is_the_bad_split():
    # A9432 opposite K5, four tricks: every split but 3-3 makes
    sol = solve('A9432', 'K5', 4)
    assert round(100 * sol.value, 1) == 68.0 and sol.exact
    for (e, w, _), made in zip(sol.splits, sol.per_layout):
        if bin(e).count('1') != 3:
            assert made
    low = {r: p for seat, r, p in sol.first_cards() if seat == 'N'}
    # leading small first: the greedy search of October said 5%; the whole front finds 49.9%
    assert round(100 * low[0], 1) == 49.9


def test_difficulty_ranks_traps():
    # A9432 opposite K5, two tricks: its one trap costs little; QJ32 opposite A54 has costly ones
    easy = solve('A9432', 'K5', 2).difficulty()
    hard = solve('QJ32', 'A54', 2).difficulty()
    assert round(easy, 3) == 0.023 and round(hard, 3) == 0.929
    assert solve('A9432', 'K5', 1).difficulty() == 0


# Buy it or belt it: ordinary bridge, the highest card wins.

def test_belt_perfect_matches_plain_minimax():
    for n, s in [('A32', 'QJT'), ('K2', '543'), ('AQ2', '54'), ('J32', 'A5'), ('AJ10', '432')]:
        nm, sm = parse(n), parse(s)
        assert perfect(n, s, BELT) == [_minimax(nm, sm, e, w, 0, True) for e, w, _ in layouts(nm, sm)], (n, s)


def test_belt_lines_hold_against_every_defence():
    for n, s, t in [('AQ2', '54', 2), ('KJ32', 'A54', 3), ('AJ10', '432', 2), ('AK1098', '32', 4)]:
        sol = solve(n, s, t, BELT)
        for i in range(len(sol.splits)):
            assert (_against_every_defence(sol, i) >= t) == sol.per_layout[i], (n, s, t, i)


def test_belt_textbook_lines():
    # the classic bridge answers: a finesse is 50%, a 3-2 break 67.8%, the double finesse 76%
    for n, s, t, pct, first in [('AQ', '32', 2, 50.0, ('S', '2')), ('AK543', '762', 4, 67.8, None),
                                ('AJ10', '432', 2, 76.0, ('S', '2'))]:
        sol = solve(n, s, t, BELT)
        assert round(100 * sol.value, 1) == pct and sol.exact, (n, s, t, sol.value)
        if first:
            assert sol.first == (first[0], '23456789TJQKA'.index(first[1])), (n, s, t, sol.first)
    # the same cards under second-highest rules are another puzzle
    assert round(100 * solve('AQ', '32', 2).value, 1) != 50.0
