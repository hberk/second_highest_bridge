"""What Buy it or belt it's scoring asks of the bidding: the facts behind the
Belt bidding system plan (2026-12-22, thread "Design Belt's own bidding
system"). Nothing here comes from the second highest robots: every trick count
is double dummy under BELT's rule (the highest card wins), from the 800 solved
Belt deals in data/belt_training_deals.json and data/belt_challenge_deals.json.

    python research/belt_bidding_study.py            # the tables
    python research/belt_bidding_study.py --robots   # also today's Belt robots (about 70 s)

Prints, for one side's two hands:
  1. card values fitted to the tricks taken in the side's longest fit, and the
     error of Belt points (A 5, K 3, Q 1.5, J 1, 10 0.5) against 4-3-2-1;
  2. P(7, 8, 9, 12 tricks) by the Belt fit total (Belt points of both hands, 2
     per trump past eight, and side-suit shortness: doubleton 1, singleton 2,
     void 3), and in notrump by Belt points alone;
  3. with both sides holding an eight-card fit, how often the weaker side does
     better outbidding the stronger side's two-level contract than defending it;
  4. with --robots, today's robots (belt.bid_explained): their contracts above
     Belt's game level and what stopping there would have scored.
Standard library only.
"""
from __future__ import annotations

import argparse
import json
import statistics
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from bridge.scoring import score_contract  # noqa: E402

SEATS = ('North', 'East', 'South', 'West')
SIDES = {'N/S': ('North', 'South'), 'E/W': ('East', 'West')}
VULS = ('None', 'N/S', 'E/W', 'Both')
HCP = {'A': 4, 'K': 3, 'Q': 2, 'J': 1}
BELT_POINTS = {'A': 5, 'K': 3, 'Q': 1.5, 'J': 1, '10': 0.5}
#: The lowest level at which a doubled contract is game.
BELT_GAME = {'C': 3, 'D': 3, 'H': 2, 'S': 2, 'NT': 2}


def load() -> list[tuple[dict, dict]]:
    out = []
    for which in ('training', 'challenge'):
        data = json.loads((ROOT / 'data' / f'belt_{which}_deals.json').read_text())
        for d in data['deals']:
            hands = {}
            for seat in SEATS:
                suits = {s: [] for s in 'SHDC'}
                for tok in d['hands'][seat].split():
                    suits[tok[-1]].append(tok[:-1])
                hands[seat] = suits
            out.append((hands, d['tricks']))
    return out


def tricks(t: dict, strain: str, side: str) -> int:
    a, b = SIDES[side]
    return max(t[f'{strain}:{a}'], t[f'{strain}:{b}'])


def points(hand: dict, table: dict) -> float:
    return sum(table.get(r, 0) for cards in hand.values() for r in cards)


def score(level, strain, side, vul, taken, doubled) -> int:
    contract = {'side': side, 'vulnerability': vul, 'tricks_needed': level + 6,
                'level': level, 'strain': strain, 'doubled': doubled}
    other = 'E/W' if side == 'N/S' else 'N/S'
    r = score_contract(contract, {side: taken, other: 13 - taken})
    return r['points'] if r['winner'] == side else -r['points']


def longest_fit(hands, side):
    a, b = SIDES[side]
    fits = {s: len(hands[a][s]) + len(hands[b][s]) for s in 'SHDC'}
    best = max('SHDC', key=lambda s: (fits[s], s in 'SH'))
    short = sum(max(0, 3 - len(hands[p][s])) for p in (a, b) for s in 'SHDC' if s != best)
    return best, fits[best], short


def least_squares(rows: list[list[float]], ys: list[float]) -> list[float]:
    """Normal equations, Gaussian elimination: small and exact enough here."""
    n = len(rows[0])
    m = [[sum(r[i] * r[j] for r in rows) for j in range(n)] +
         [sum(r[i] * y for r, y in zip(rows, ys))] for i in range(n)]
    for i in range(n):
        p = max(range(i, n), key=lambda k: abs(m[k][i]))
        m[i], m[p] = m[p], m[i]
        for k in range(n):
            if k != i:
                f = m[k][i] / m[i][i]
                m[k] = [a - f * b for a, b in zip(m[k], m[i])]
    return [m[i][n] / m[i][i] for i in range(n)]


def card_values(deals) -> None:
    rows, ys = [], []
    for hands, t in deals:
        for side, (a, b) in SIDES.items():
            count = {r: sum(hands[p][s].count(r) for p in (a, b) for s in 'SHDC')
                     for r in ('A', 'K', 'Q', 'J', '10')}
            best, fit, short = longest_fit(hands, side)
            rows.append([count['A'], count['K'], count['Q'], count['J'], count['10'],
                         fit, short, 1.0])
            ys.append(tricks(t, best, side))
    c = least_squares(rows, ys)
    k = 3 / c[1]
    print('1. Tricks in the longest fit, fitted per card (scaled so K = 3):')
    print('   A %.2f  K 3  Q %.2f  J %.2f  10 %.2f;  a trump %.2f, a shortness point %.2f'
          % (c[0] * k, c[2] * k, c[3] * k, c[4] * k, c[5] * k, c[6] * k))
    print('   (one king is %.2f tricks)' % c[1])
    for name, table in (('Belt points', BELT_POINTS), ('4-3-2-1', HCP)):
        xs, ts = [], []
        for hands, t in deals:
            for side, (a, b) in SIDES.items():
                best, fit, short = longest_fit(hands, side)
                if fit < 8:
                    continue
                xs.append(points(hands[a], table) + points(hands[b], table)
                          + 2 * (fit - 8) + short)
                ts.append(tricks(t, best, side))
        offset = statistics.mean(y - x / 3 for x, y in zip(xs, ts))
        rmse = statistics.mean((y - x / 3 - offset) ** 2 for x, y in zip(xs, ts)) ** 0.5
        print(f'   {name}: tricks = fit total / 3 {offset:+.2f}, error {rmse:.2f} tricks '
              f'({len(xs)} eight-card fits)')


def trick_odds(deals) -> None:
    print('\n2. Chance of 7 / 8 / 9 / 12 tricks')
    fit_rows, nt_rows = [], []
    for hands, t in deals:
        for side, (a, b) in SIDES.items():
            bp = points(hands[a], BELT_POINTS) + points(hands[b], BELT_POINTS)
            best, fit, short = longest_fit(hands, side)
            if fit >= 8:
                fit_rows.append((bp + 2 * (fit - 8) + short, tricks(t, best, side)))
            nt_rows.append((bp, tricks(t, 'NT', side)))
    for title, rows, step, lo, hi in (('   eight-card fit, by fit total', fit_rows, 3, 15, 36),
                                      ('   notrump, by Belt points', nt_rows, 2, 16, 34)):
        print(title)
        for x in range(lo, hi, step):
            r = [y for v, y in rows if x <= v < x + step]
            if len(r) < 10:
                continue
            odds = ' '.join(f'{sum(y >= k for y in r) / len(r):4.2f}' for k in (7, 8, 9, 12))
            print(f'     {x:2d}-{x + step - 1:2d}  n {len(r):3d}  {odds}')


def compete(deals) -> None:
    print('\n3. Both sides with an eight-card fit: the weaker side outbids their two-level '
          'contract (doubled) instead of defending it')
    stats: dict = {}
    for i, (hands, t) in enumerate(deals):
        vul = VULS[i % 4]
        info = {}
        for side, (a, b) in SIDES.items():
            best, fit, _ = longest_fit(hands, side)
            info[side] = (points(hands[a], BELT_POINTS) + points(hands[b], BELT_POINTS), best, fit)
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


def robots(deals) -> None:
    import belt
    from card import Card
    from game import AuctionState
    print("\n4. Today's Belt robots (GIB with the forced double), one auction per deal")
    above = down_above = n = 0
    gains = []
    counts = {'down': 0, 'XX': 0}
    for i, (hands, t) in enumerate(deals):
        vul, dealer = VULS[i % 4], SEATS[(i // 4) % 4]
        cards = {s: [Card(su, r) for su in 'SHDC' for r in hands[s][su]] for s in SEATS}
        auction = AuctionState(dealer=dealer, vulnerability=vul, ruleset='belt')
        alerts = {}
        while not auction.is_complete:
            who = auction.current_player()
            call, why = belt.bid_explained(who, cards[who], auction, alerts)
            alerts[len(auction.calls)] = why
            auction.apply_call(who, call)
        c = auction.get_contract()
        if c is None:
            continue
        n += 1
        taken = t[f"{c['strain']}:{c['declarer']}"]
        counts['down'] += taken < c['level'] + 6
        counts['XX'] += c['doubled'] == 'XX'
        game = BELT_GAME[c['strain']]
        if game < c['level'] < 6:
            above += 1
            down_above += taken < c['level'] + 6
            if taken >= game + 6:
                gains.append(score(game, c['strain'], c['side'], vul, taken, 'X')
                             - score(c['level'], c['strain'], c['side'], vul, taken, c['doubled']))
    print(f'   {n} contracts: {counts["down"]} went down, {counts["XX"]} redoubled')
    print(f'   {above} above Belt game level and below slam, {down_above} of them down')
    print(f'   stopping at Belt game level makes {len(gains)} of them: '
          f'{statistics.mean(gains):+.0f} on each, {sum(gains) / len(deals):+.0f} a deal '
          f'(an upper bound: the opponents would bid on over some)')


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument('--robots', action='store_true')
    args = ap.parse_args()
    deals = load()
    print(f'{len(deals)} solved Belt deals\n')
    card_values(deals)
    trick_odds(deals)
    compete(deals)
    if args.robots:
        robots(deals)
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
