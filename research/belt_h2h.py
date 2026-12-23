"""Head to head for Buy it or belt it's bidding: Belt's own system
(belt_bidding.py, belt.OWN_SYSTEM = True) against the Belt robots without it
(GIB with the forced double), on fresh deals.

Each board is bid twice: the new system at N/S against the old at E/W, then
the other way round. Each contract is scored at its double dummy tricks under
BELT's rule (the Rust engine, cached by deal, strain and declarer), from the
new system's side, so a board's result is the sum of its two tables: a margin
in points and IMPs with 0 as the baseline. It measures the auction only.

    python research/belt_h2h.py --deals 2000 --seed 1 --out research/data/belt_h2h_1.jsonl

`--game second_highest_belt` measures Second highest, belted the same way:
Belt's system with judgement points (belt.BELTED_OWN_SYSTEM) against GIB with
the forced double, scored at second highest's double dummy tricks.

Deals are random.seed(SEED_BASE + 100_000 * seed + i) and `card.deal`, a range
no Belt library uses (Training 12M, Challenge 13M). Board i has dealer
PLAYERS[i % 4] and the duplicate vulnerability of board i. Resumable: boards
already in --out are kept.
"""
from __future__ import annotations

import argparse
import json
import math
import os
import random
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from multiprocessing import Pool
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import belt  # noqa: E402
import challenge  # noqa: E402
from bridge.auction import clockwise_from  # noqa: E402
from bridge.rulesets import BELT, BELTED  # noqa: E402
from card import deal  # noqa: E402
from game import AuctionState, PLAYERS, VUL_ROTATION  # noqa: E402
from research.dd_dataset import RUST_EXE  # noqa: E402

SEED_BASE = 14_000_000
#: The game measured (`--game`): BELT or BELTED.
GAME = BELT
BELT_GAME = {'C': 3, 'D': 3, 'H': 2, 'S': 2, 'NT': 2}
IMP_STEPS = (20, 50, 90, 130, 170, 220, 270, 320, 370, 430, 500, 600, 750, 900, 1100,
             1300, 1500, 1750, 2000, 2250, 2500, 3000, 3500, 4000)


def imps(points: int) -> int:
    n = sum(1 for step in IMP_STEPS if abs(points) >= step)
    return n if points >= 0 else -n


def hands_of(seed: int, i: int) -> dict:
    random.seed(SEED_BASE + 100_000 * seed + i)
    return deal()


def _auction(hands: dict, dealer: str, vul: str, new_side: str) -> tuple[list, dict | None]:
    switch = 'OWN_SYSTEM' if GAME == BELT else 'BELTED_OWN_SYSTEM'
    a = AuctionState(dealer=dealer, vulnerability=vul, ruleset=GAME)
    while not a.is_complete:
        who = a.current_player()
        setattr(belt, switch, (who in ('North', 'South')) == (new_side == 'N/S'))
        call, _ = belt.bid_explained(who, hands[who], a)
        a.apply_call(who, call)
    setattr(belt, switch, False)
    return [c for _, c in a.calls], a.get_contract()


def _set_game(game: str) -> None:
    """A worker's game (Windows starts workers fresh, without main's globals)."""
    global GAME
    GAME = game


def bid_board(job: tuple[int, int]) -> dict:
    seed, i = job
    h = hands_of(seed, i)
    dealer, vul = PLAYERS[i % 4], VUL_ROTATION[i % 16]
    row = {'board': i, 'dealer': dealer, 'vul': vul,
           'hands': {s: ' '.join(f'{c.rank}{c.suit}' for c in h[s]) for s in PLAYERS}}
    for side in ('N/S', 'E/W'):
        calls, contract = _auction(h, dealer, vul, side)
        row[side] = {'calls': calls, 'contract': contract}
    return row


def same_contract(row: dict) -> bool:
    """Both tables reached the same contract by the same declarer: the board
    nets 0 whatever the tricks, so it is never solved (second highest's
    full-deal solves are slow)."""
    a, b = row['N/S']['contract'], row['E/W']['contract']
    keys = ('level', 'strain', 'declarer', 'doubled')
    return a is not None and b is not None and all(a[k] == b[k] for k in keys)


def solve_needed(rows: list[dict], cache: dict, workers: int) -> None:
    need: dict = {}
    for r in rows:
        if same_contract(r):
            continue
        for side in ('N/S', 'E/W'):
            c = r[side]['contract']
            if c and (r['board'], c['strain'], c['declarer']) not in cache:
                need.setdefault((r['board'], c['strain']), set()).add(c['declarer'])
    hands = {r['board']: r['hands'] for r in rows}

    def job(item):
        (board, strain), declarers = item
        declarers = sorted(declarers)
        payload = {'hands': hands[board], 'strain': strain,
                   'queries': [{'leader': clockwise_from(d)[1], 'trick': []} for d in declarers]}
        if GAME == BELT:                    # BELTED: second highest's rule, the default
            payload['ruleset'] = BELT
        proc = subprocess.run([str(RUST_EXE)], input=json.dumps(payload), capture_output=True,
                              text=True, check=True)
        results = json.loads(proc.stdout)['results']
        return board, strain, {d: r['ns_tricks'] for d, r in zip(declarers, results)}

    with ThreadPoolExecutor(workers) as pool:
        for board, strain, ns in pool.map(job, sorted(need.items())):
            for d, t in ns.items():
                cache[(board, strain, d)] = t


def points(row: dict, side: str, cache: dict) -> int:
    """The new system's score at the table where it sat `side`."""
    c = row[side]['contract']
    if c is None or same_contract(row):
        return 0                    # the same contract at both tables nets 0
    ns = cache[(row['board'], c['strain'], c['declarer'])]
    return challenge.score_for(side, c, ns if c['side'] == 'N/S' else 13 - ns)


def summary(rows: list[dict], cache: dict) -> None:
    margins, imp = [], []
    stats = {name: {'down': 0, 'XX': 0, 'above': 0, 'contracts': 0, 'slams': 0}
             for name in ('new', 'old')}
    for r in rows:
        total = points(r, 'N/S', cache) + points(r, 'E/W', cache)
        margins.append(total)
        imp.append(imps(total))
        for side in ('N/S', 'E/W'):
            c = r[side]['contract']
            if not c:
                continue
            who = 'new' if c['side'] == side else 'old'
            if (r['board'], c['strain'], c['declarer']) not in cache:
                continue                    # never solved: the same contract at both tables
            ns = cache[(r['board'], c['strain'], c['declarer'])]
            taken = ns if c['side'] == 'N/S' else 13 - ns
            s = stats[who]
            s['contracts'] += 1
            s['down'] += taken < c['level'] + 6
            s['XX'] += c['doubled'] == 'XX'
            s['above'] += BELT_GAME[c['strain']] < c['level'] < 6
            s['slams'] += c['level'] >= 6
    n = len(margins)

    def line(name, xs):
        mean = sum(xs) / n
        sd = math.sqrt(sum((x - mean) ** 2 for x in xs) / (n - 1)) if n > 1 else 0
        t = mean / (sd / math.sqrt(n)) if sd else 0.0
        print(f'  {name}: {mean:+.1f} a board, t = {t:+.2f}')

    changed = sum(1 for r in rows if r['N/S']['calls'] != r['E/W']['calls'])
    print(f'{n} boards, {changed} bid differently at the two tables')
    line('points', margins)
    line('IMPs', imp)
    print(f"  better {sum(m > 0 for m in margins)}, worse {sum(m < 0 for m in margins)}")
    for who, s in stats.items():
        print(f"  {who} system as declarer: {s['contracts']} contracts, {s['down']} down, "
              f"{s['XX']} redoubled, {s['above']} above Belt game level, {s['slams']} slams")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument('--game', choices=(BELT, BELTED), default=BELT)
    ap.add_argument('--deals', type=int, default=2000)
    ap.add_argument('--seed', type=int, default=1)
    ap.add_argument('--out', required=True)
    ap.add_argument('--workers', type=int, default=os.cpu_count() or 1)
    ap.add_argument('--examples', type=int, default=0, help='print the N best and worst boards')
    ap.add_argument('--reuse', nargs='*', default=[],
                    help="earlier --out files of the same seed: their solved tricks are reused")
    args = ap.parse_args()
    global GAME
    GAME = args.game
    if not RUST_EXE.exists():
        print(f'Rust engine not built at {RUST_EXE}: run `cargo build --release` in research/solver-rs/')
        return 1
    out = Path(args.out)
    rows = {}
    if out.exists():
        for line in out.read_text().splitlines():
            r = json.loads(line)
            rows[r['board']] = r
    todo = [(args.seed, i) for i in range(args.deals) if i not in rows]
    cache: dict = {}
    for path in args.reuse:
        for line in Path(path).read_text().splitlines():
            r = json.loads(line)
            for k, t in r.get('tricks', {}).items():
                strain, d = k.split(':')
                cache[(r['board'], strain, d)] = t
    for r in rows.values():
        for k, t in r.get('tricks', {}).items():
            strain, d = k.split(':')
            cache[(r['board'], strain, d)] = t
    with Pool(args.workers, initializer=_set_game, initargs=(GAME,)) as pool, out.open('a') as f:
        batch = []
        for k, r in enumerate(pool.imap_unordered(bid_board, todo, chunksize=4), 1):
            batch.append(r)
            if len(batch) >= 40 or k == len(todo):
                solve_needed(batch, cache, args.workers)
                for b in batch:
                    b['tricks'] = {f"{b[s]['contract']['strain']}:{b[s]['contract']['declarer']}":
                                   cache[(b['board'], b[s]['contract']['strain'],
                                          b[s]['contract']['declarer'])]
                                   for s in ('N/S', 'E/W') if b[s]['contract']
                                   and (b['board'], b[s]['contract']['strain'],
                                        b[s]['contract']['declarer']) in cache}
                    rows[b['board']] = b
                    f.write(json.dumps(b) + '\n')
                f.flush()
                batch = []
                print(f'{len(rows)} boards', flush=True)
    done = [rows[i] for i in sorted(rows) if i < args.deals]
    summary(done, cache)
    if args.examples:
        scored = sorted(done, key=lambda r: points(r, 'N/S', cache) + points(r, 'E/W', cache))
        for r in scored[:args.examples] + scored[-args.examples:]:
            total = points(r, 'N/S', cache) + points(r, 'E/W', cache)
            print(f"\n{total:+} board {r['board']} {r['dealer']} {r['vul']}")
            for s in PLAYERS:
                print(f'   {s[0]} {r["hands"][s]}')
            for side in ('N/S', 'E/W'):
                c = r[side]['contract']
                print(f"   new {side}: {' '.join(r[side]['calls'])}"
                      + (f"  -> {c['level']}{c['strain']}{c['doubled']} {c['declarer'][0]} "
                         f"{r['tricks'].get(c['strain'] + ':' + c['declarer'], '?')} N/S tricks"
                         if c else ''))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
