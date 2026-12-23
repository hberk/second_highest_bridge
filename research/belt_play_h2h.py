"""Head to head for Buy it or belt it's card play: the Belt robots with some
switches changed (--set) against the Belt robots as they are, on fresh deals.

Each board is bid once by today's Belt robots (no play switch changes a
call), then played twice: the changed robots at N/S and today's at E/W, then
the other way round. A board's margin is the changed robots' score at the
first table plus theirs at the second, from their side, so 0 is the
baseline and only the play differs. Scored with BELT's duplicate scoring.

    python research/belt_play_h2h.py --set belt.OPENING_LEAD_NO_CASH=True --deals 1000 --seed 1 --out h2h.jsonl

Deals are random.seed(SEED_BASE + 100_000 * seed + i) and `card.deal`, a range
no other Belt measurement uses (Training 12M, Challenge 13M, belt_h2h.py 14M).
Board i has dealer PLAYERS[i % 4] and the duplicate vulnerability of board i.
Resumable: boards already in --out for the same switches are kept.
Needs the Rust solver: `cargo build --release` in research/solver-rs.
"""
from __future__ import annotations

import argparse
import json
import math
import random
import sys
import time
from concurrent.futures import ProcessPoolExecutor, as_completed
from pathlib import Path
from typing import Dict

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import ai  # noqa: E402
import belt  # noqa: E402
import challenge  # noqa: E402
from ai import shown_lengths, visible_hands  # noqa: E402
from bridge.rulesets import BELT  # noqa: E402
from card import deal  # noqa: E402
from game import AuctionState, PLAYERS, VUL_ROTATION, clockwise_from, resolve_trick  # noqa: E402
from research.belt_h2h import imps  # noqa: E402
from research.belt_play_check import SWITCH_MODULES, parse_sets  # noqa: E402
from research.sampled_solver import use_rust_for_belt_if_built  # noqa: E402

SEED_BASE = 15_000_000


def _apply(values: Dict[str, object]) -> None:
    for name, value in values.items():
        module, _, attr = name.partition('.')
        setattr(SWITCH_MODULES[module], attr, value)


def _play(hands: dict, contract: dict, shown: dict, new_side: str,
          new: Dict[str, object], old: Dict[str, object]) -> int:
    """Declarer's tricks with the changed robots in the seats of `new_side`."""
    remaining = {s: list(c) for s, c in hands.items()}
    trump, leader = contract['trump'], contract['leader']
    played, history = [], []
    taken = 0
    ai._REPLAY_MEMO.clear()
    for _ in range(13):
        trick = []
        for seat in clockwise_from(leader):
            _apply(new if (seat in ('North', 'South')) == (new_side == 'N/S') else old)
            card = belt.play(seat, remaining[seat], trick, trump, played,
                             visible=visible_hands(seat, contract, remaining),
                             history=history, shown=shown)
            remaining[seat].remove(card)
            trick.append((seat, card))
        leader = resolve_trick(trick, trump, BELT)
        taken += (leader in ('North', 'South')) == (contract['side'] == 'N/S')
        history.append(list(trick))
        played.extend(c for _, c in trick)
    _apply(old)
    return taken


def play_board(seed: int, i: int, new: Dict[str, object]) -> dict:
    if not use_rust_for_belt_if_built():
        raise SystemExit("the Rust solver isn't built: cargo build --release in research/solver-rs")
    old = {name: getattr(SWITCH_MODULES[name.partition('.')[0]], name.partition('.')[2])
           for name in new}
    random.seed(SEED_BASE + 100_000 * seed + i)
    hands = deal()
    dealer, vul = PLAYERS[i % 4], VUL_ROTATION[i % 16]
    auction = AuctionState(dealer=dealer, vulnerability=vul, ruleset=BELT)
    alerts: dict[int, str] = {}
    while not auction.is_complete and len(auction.calls) < 200:
        who = auction.current_player()
        call, why = belt.bid_explained(who, hands[who], auction, alerts)
        alerts[len(auction.calls)] = why
        auction.apply_call(who, call)
    contract = auction.get_contract()
    row = {'board': i, 'contract': None, 'margin': 0, 'imps': 0, 'tricks': [0, 0]}
    if contract is None:
        return row
    shown = shown_lengths(list(auction.calls), alerts, vul)
    start = time.time()
    first = _play(hands, contract, shown, 'N/S', new, old)    # changed robots at N/S
    second = _play(hands, contract, shown, 'E/W', new, old)   # changed robots at E/W
    margin = challenge.score_for('N/S', contract, first) + challenge.score_for('E/W', contract, second)
    # Tricks the changed robots' side took at each table
    ours = [first if contract['side'] == 'N/S' else 13 - first,
            second if contract['side'] == 'E/W' else 13 - second]
    text = f"{contract['level']}{contract['strain']}{'' if contract['doubled'] == 'None' else contract['doubled']}"
    return {**row, 'contract': text, 'declarer': contract['declarer'], 'margin': margin,
            'imps': imps(margin), 'tricks': ours, 'declarer_tricks': [first, second],
            'sec': round(time.time() - start, 1)}


def summary(rows: list) -> None:
    played = [r for r in rows if r['contract']]
    n = len(rows)

    def line(name, xs):
        mean = sum(xs) / len(xs)
        sd = math.sqrt(sum((x - mean) ** 2 for x in xs) / (len(xs) - 1)) if len(xs) > 1 else 0.0
        se = sd / math.sqrt(len(xs))
        print(f"{name:<22}{mean:>+9.3f}  se {se:.3f}  t {mean / se if se else 0:.2f}")

    print(f"{n} boards, {len(played)} played; from the changed robots' side, a board")
    line('IMPs', [r['imps'] for r in rows])
    line('points', [r['margin'] for r in rows])
    # Tricks: as declaring side minus as defending side, against the same cards
    line('tricks (both tables)', [sum(r['tricks']) - 13 for r in played])
    better = sum(r['imps'] > 0 for r in rows)
    worse = sum(r['imps'] < 0 for r in rows)
    same = sum(r['declarer_tricks'][0] == r['declarer_tricks'][1] for r in played)
    print(f"better {better}, worse {worse}; same tricks at both tables on {same} of {len(played)}")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    ap.add_argument('--deals', type=int, default=1000)
    ap.add_argument('--seed', type=int, default=1)
    ap.add_argument('--workers', type=int, default=4)
    ap.add_argument('--out', required=True)
    ap.add_argument('--set', action='append', default=[], metavar='belt.NAME=VALUE', required=True)
    a = ap.parse_args()
    new = parse_sets(a.set)
    label = ','.join(f"{k}={new[k]!r}" for k in sorted(new)) + f"|seed {a.seed}"
    out = Path(a.out)
    rows = [json.loads(x) for x in out.read_text().splitlines() if x.strip()] if out.exists() else []
    have = {r['board']: r for r in rows if r.get('label') == label}
    todo = [i for i in range(a.deals) if i not in have]
    start = time.time()
    with ProcessPoolExecutor(a.workers) as pool, out.open('a') as sink:
        jobs = [pool.submit(play_board, a.seed, i, new) for i in todo]
        for k, job in enumerate(as_completed(jobs), 1):
            row = {'label': label, **job.result()}
            have[row['board']] = row
            sink.write(json.dumps(row) + '\n')
            sink.flush()
            if k % 50 == 0:
                print(f"  {k}/{len(todo)} in {time.time() - start:.0f} s", file=sys.stderr)
    summary([have[i] for i in range(a.deals)])
    return 0


if __name__ == '__main__':
    sys.exit(main())
