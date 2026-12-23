"""Fit a quick draw-or-wait rule to the look-ahead's picks (draw_teacher.py).

Each taught decision has the trump `_draw_plan` led, the card the hand leads
without it, the look-ahead's totals for both over the sampled layouts, and
both cards' real double dummy values. A rule is a few conditions on what
the hand can see; it says "wait" (lead the other card) or "draw". Rules are
searched as small trees, scored by the look-ahead's gain on the training
seeds, and reported on the held-out seeds by the real values.

    python research/draw_rule_fit.py DRAWS.pkl... --taught TAUGHT.pkl... [--test-from 2000]
"""
from __future__ import annotations

import argparse
import itertools
import pickle
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import ai  # noqa: E402
from card import SUITS  # noqa: E402


def _text(c) -> str:
    return f"{c.rank}{c.suit}"


import inspect  # noqa: E402

_src = inspect.getsource(ai._draw_plan).replace('def _draw_plan', 'def _draw_scores').replace(
    '    best = min(scored, key=lambda t: t[:4])', '    return scored\n    best = min(scored, key=lambda t: t[:4])')
exec(_src, ai.__dict__)


def _draw_score(rec: dict):
    try:
        got = ai._draw_scores(rec['seat'], rec['hand'], rec['trump'], rec['played'], rec['visible'],
                              rec['history'], rec['shown'])
    except Exception:
        return None
    if not isinstance(got, list):
        return None
    for t in got:
        if t[4] == rec['card']:
            return t
    return None


def features(rec: dict) -> dict:
    seat, hand, trump = rec['seat'], rec['hand'], rec['trump']
    partner = ai.PARTNERS[seat]
    dummy = rec['visible'][partner]
    alt = rec['alt']
    count = ai.TableCount(seat, hand, [], trump, rec['played'], rec['visible'], rec['history'],
                          rec['shown'])
    o = len(count.outstanding(trump))
    m = sum(c.suit == trump for c in hand)
    p = sum(c.suit == trump for c in dummy)
    short = min(m, p)
    long_hand, short_hand = (hand, dummy) if m >= p else (dummy, hand)
    ruffs = 0
    for s in SUITS:
        if s == trump:
            continue
        lc = sum(c.suit == s for c in long_hand)
        sc = sum(c.suit == s for c in short_hand)
        if sc <= 1 and lc > sc:
            ruffs += lc - sc
    a_mine = sum(c.suit == alt.suit for c in hand)
    a_part = sum(c.suit == alt.suit for c in dummy)
    unseen = len(count.unseen_in(alt.suit))
    master = count.master(alt.suit)
    out_alt = sum(alt.suit in count.out[s] for s in count.out)
    return {
        'trick': rec['trick'],
        'out': o,                                   # trumps the defence holds
        'ours': m + p,
        'short': short,
        'surplus': short - (o + 1) // 2,            # short hand's trumps after a draw
        'ruffs': ruffs,
        'ruff_room': ruffs - max(0, short - (o + 1) // 2),
        'alt_ruff_partner': int(a_part == 0 and p > 0),   # partner ruffs the other card
        'alt_ruff_me': int(a_mine == 1 and a_part > 0 and m > 0 and m < p),
        'alt_len': a_mine + a_part,
        'alt_unseen': unseen,
        'alt_master': int(master is not None and master == alt),
        'alt_low': int(alt.value() <= 8),
        'alt_shown_out': out_alt,
        'me_short': int(m < p),
        'alt_rank': alt.value(),
        'alt_mine': a_mine,
        'alt_part': a_part,
        'part_voids': sum(1 for s in SUITS if s != trump and not any(c.suit == s for c in dummy)) if p else 0,
        'my_voids': sum(1 for s in SUITS if s != trump and not any(c.suit == s for c in hand)) if m else 0,
        'mine': m,
        'draw_loss10': round(10 * (_draw_score(rec) or (0, 0, 0))[0]),
        'draw_worst': (_draw_score(rec) or (0, 0, 0))[1],
        'draw_first10': round(10 * (_draw_score(rec) or (0, 0, 0))[2]),
        'partner': p,
        'out_odd': o % 2,
    }


def load(draws: list[str], taught: list[str]) -> list[tuple]:
    recs = {}
    for f in draws:
        for r in pickle.load(open(f, 'rb')):
            recs[(r['seed'], r['seat'], r['trick'])] = r
    rows = []
    for f in taught:
        for t in pickle.load(open(f, 'rb')):
            r = recs[(t['seed'], t['seat'], t['trick'])]
            if r['alt'].suit == r['trump']:
                continue                            # another trump: not draw-or-wait
            if not isinstance(t['totals'], list):
                gain = None
            else:
                gain = t['totals'][1] - t['totals'][0]   # summed over layouts
            rows.append((features(r), gain, t['real'][1] - t['real'][0], t['seed'], t))
    return rows


def conditions(rows):
    names = rows[0][0].keys()
    out = []
    for n in names:
        vals = sorted({f[n] for f, *_ in rows})
        for v in vals:
            out.append((n, '>=', v))
            out.append((n, '<=', v))
    return out


def holds(f, c) -> bool:
    n, op, v = c
    return f[n] >= v if op == '>=' else f[n] <= v


def score(rows, rule, key):
    """Gain (key 1: look-ahead totals, 2: real) where the rule says wait."""
    g = n = 0
    for r in rows:
        if all(holds(r[0], c) for c in rule):
            if r[key] is None:
                continue
            g += r[key]
            n += 1
    return g, n


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('draws', nargs='+')
    ap.add_argument('--taught', nargs='+', required=True)
    ap.add_argument('--test-from', type=int, default=2000)
    ap.add_argument('--depth', type=int, default=3)
    ap.add_argument('--min', type=int, default=20)
    args = ap.parse_args()
    rows = load(args.draws, args.taught)
    train = [r for r in rows if r[3] < args.test_from and r[1] is not None]
    test = [r for r in rows if r[3] >= args.test_from]
    print(f"{len(rows)} decisions ({len(train)} train, {len(test)} test); "
          f"look-ahead prefers waiting on {sum(r[1] > 0 for r in train)}, "
          f"drawing on {sum(r[1] < 0 for r in train)} (train)")
    print(f"oracle on test (wait when real says so): {sum(max(0, r[2]) for r in test)} tricks; "
          f"look-ahead itself: {sum(r[2] for r in test if r[1] is not None and r[1] > 0)}")
    conds = conditions(train)
    best = []
    beam = [()]
    for depth in range(args.depth):
        cand = []
        for rule in beam:
            for c in conds:
                if c in rule:
                    continue
                new = rule + (c,)
                g, n = score(train, new, 1)
                if n >= args.min:
                    cand.append((g, n, new))
        cand.sort(key=lambda x: -x[0])
        beam = [c[2] for c in cand[:30]]
        best.extend(cand[:30])
    best.sort(key=lambda x: -x[0])
    seen = set()
    print("\nrule | train look-ahead gain (layout tricks), n | train real | test real, n")
    for g, n, rule in best:
        key = frozenset(rule)
        if key in seen:
            continue
        seen.add(key)
        rg, _ = score(train, rule, 2)
        tg, tn = score(test, rule, 2)
        print(' & '.join(f"{a}{o}{v}" for a, o, v in rule), f"| {g} , {n} | {rg} | {tg}, {tn}")
        if len(seen) >= 25:
            break


if __name__ == '__main__':
    main()
