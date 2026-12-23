"""What Second highest, belted asks of the bidding (2026-12-23): the facts
behind its robots, which bid Belt's system (belt_bidding.py) with second
highest's judgement points (JP: K = Q = 3, A = J = 10 = 9 = 1) in place of
Belt points (the owner's pick). Every trick count is double dummy under
second highest's rule, from the 800 solved deals in data/solved_deals.json
and data/training_deals.json.

    python research/belted_bidding_study.py

Prints:
  1. tricks in the longest fit against both hands' JP, the fit's length and
     side-suit shortness (least squares), with its error;
  2. notrump tricks against JP;
  3. the JP a hand needs to be as rare as a Belt-point count is under Belt's
     count (200,000 random hands): Belt's ranges, moved to JP;
  4. with both sides holding an eight-card fit, how often the weaker side does
     better outbidding the stronger side's two-level contract than defending it.
Standard library only; its RNG is its own (random.Random), seeded.
"""
from __future__ import annotations

import json
import random
import statistics
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from research.belt_bidding_study import (  # noqa: E402
    BELT_POINTS, SIDES, VULS, least_squares, longest_fit, score, tricks)

SEATS = ('North', 'East', 'South', 'West')
JP = {'K': 3, 'Q': 3, 'A': 1, 'J': 1, '10': 1, '9': 1}


def load() -> list[tuple[dict, dict]]:
    out = []
    for name in ('solved_deals', 'training_deals'):
        for d in json.loads((ROOT / 'data' / f'{name}.json').read_text())['deals']:
            hands = {}
            for seat in SEATS:
                suits = {s: [] for s in 'SHDC'}
                for tok in d['hands'][seat].split():
                    suits[tok[-1]].append(tok[:-1])
                hands[seat] = suits
            out.append((hands, d['tricks']))
    return out


def pts(hand: dict, table: dict) -> float:
    return sum(table.get(r, 0) for cards in hand.values() for r in cards)


def fit_rows(deals):
    rows, ys = [], []
    for hands, t in deals:
        for side, (a, b) in SIDES.items():
            best, fit, short = longest_fit(hands, side)
            if fit < 8:
                continue
            rows.append([pts(hands[a], JP) + pts(hands[b], JP), fit - 8, short, 1.0])
            ys.append(tricks(t, best, side))
    return rows, ys


def fitted(deals) -> list[float]:
    rows, ys = fit_rows(deals)
    c = least_squares(rows, ys)
    err = statistics.mean((y - sum(a * b for a, b in zip(r, c))) ** 2
                          for r, y in zip(rows, ys)) ** 0.5
    print('1. Eight-card fits (%d): tricks = %.3f x JP + %.3f a trump past 8 + %.3f a '
          'shortness point %+.2f, error %.2f' % (len(ys), c[0], c[1], c[2], c[3], err))
    print('   so one trick is %.1f JP, a trump past 8 %.1f JP, a shortness point %.1f JP'
          % (1 / c[0], c[1] / c[0], c[2] / c[0]))
    base = statistics.pstdev(ys)
    print('   (spread of the tricks alone: %.2f)' % base)
    return c


def notrump(deals) -> None:
    rows, ys = [], []
    for hands, t in deals:
        for side, (a, b) in SIDES.items():
            rows.append([pts(hands[a], JP) + pts(hands[b], JP), 1.0])
            ys.append(tricks(t, 'NT', side))
    c = least_squares(rows, ys)
    err = statistics.mean((y - c[0] * r[0] - c[1]) ** 2 for r, y in zip(rows, ys)) ** 0.5
    print('2. Notrump: tricks = %.3f x JP %+.2f, error %.2f (spread %.2f)'
          % (c[0], c[1], err, statistics.pstdev(ys)))
    for lo in range(10, 34, 3):
        r = [y for row, y in zip(rows, ys) if lo <= row[0] < lo + 3]
        if len(r) >= 10:
            print('   JP %2d-%2d  n %3d  P(7+) %.2f  P(8+) %.2f' % (
                lo, lo + 2, len(r), sum(y >= 7 for y in r) / len(r),
                sum(y >= 8 for y in r) / len(r)))


def percentile_map(n: int = 200_000) -> dict[int, int]:
    rng = random.Random(20261223)
    deck = [(s, r) for s in 'SHDC' for r in ('A', 'K', 'Q', 'J', '10', '9', '8', '7', '6', '5', '4', '3', '2')]
    bps, jps = [], []
    for _ in range(n):
        hand = rng.sample(deck, 13)
        bps.append(int(sum(BELT_POINTS.get(r, 0) for _, r in hand)))
        jps.append(sum(JP.get(r, 0) for _, r in hand))
    bps.sort()
    jps.sort()
    out = {}
    print('3. As rare as N Belt points (share of hands with at least N): the JP')
    for t in range(0, 31):
        share = sum(1 for b in bps if b >= t) / n
        # the smallest JP whose share of hands at least it is no more than Belt's
        j = next(j for j in range(0, 41) if sum(1 for v in jps if v >= j) / n <= share + 1e-12)
        jshare = sum(1 for v in jps if v >= j) / n
        out[t] = j
        print('   BP %2d  %.4f  ->  JP %2d  %.4f' % (t, share, j, jshare))
    return out


def compete(deals) -> None:
    print('4. Both sides with an eight-card fit: the weaker side (by JP) outbids '
          'their two-level contract (doubled) instead of defending it')
    stats: dict = {}
    for i, (hands, t) in enumerate(deals):
        vul = VULS[i % 4]
        info = {}
        for side, (a, b) in SIDES.items():
            best, fit, _ = longest_fit(hands, side)
            info[side] = (pts(hands[a], JP) + pts(hands[b], JP), best, fit)
        if min(info['N/S'][2], info['E/W'][2]) < 8 or info['N/S'][1] == info['E/W'][1]:
            continue
        them, us = ('N/S', 'E/W') if info['N/S'][0] >= info['E/W'][0] else ('E/W', 'N/S')
        theirs, ours = info[them][1], info[us][1]
        level = 2 if 'CDHS'.index(ours) > 'CDHS'.index(theirs) else 3
        defend = -score(2, theirs, them, vul, tricks(t, theirs, them), 'X')
        bid = score(level, ours, us, vul, tricks(t, ours, us), 'X')
        key = (min(info[us][2], 10), 'vul' if vul in ('Both', us) else 'not vul')
        stats.setdefault(key, []).append(bid - defend)
    for key in sorted(stats):
        v = stats[key]
        print(f'   {key[0]}{"+" if key[0] == 10 else ""} trumps, {key[1]:7s}  n {len(v):3d}  '
              f'bidding better {sum(g > 0 for g in v) / len(v):4.2f}  mean gain {statistics.mean(v):+5.0f}')


def main() -> int:
    deals = load()
    fitted(deals)
    notrump(deals)
    percentile_map()
    compete(deals)
    return 0


if __name__ == '__main__':
    sys.exit(main())
