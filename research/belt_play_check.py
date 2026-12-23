"""Belt's card play figure for every combined PR: the Belt robots (belt.py)
play the same fixed fresh deals in all four seats, every card is scored
double dummy under Belt's rule (research/belt_play_report.py), and the tricks
each side gave away are added up, never netted between the sides.

    python research/belt_play_check.py --out after.jsonl --compare research/data/belt_lines.jsonl
    python research/belt_play_check.py --set belt.BELT_REPLAY=False --out off.jsonl --compare after.jsonl

Deal d is `random.seed(9100_000_003 + d); deal()`, dealer PLAYERS[d % 4],
vulnerability VULS[(d // 4) % 4] (the boards the PR 93 review measured).
Boards are written as they finish, with a hash of the robot code: a stopped
run picks up where it was, and a rerun of the same robots plays nothing.
--compare pairs the boards deal by deal and gives each side's change with
its standard error. research/data/belt_lines.jsonl is the committed baseline,
refreshed in each combined PR (copy <after>.jsonl over it).

Needs the Rust solver: `cargo build --release` in research/solver-rs.
About 8 minutes for 200 boards on 4 cores.
"""
from __future__ import annotations

import argparse
import ast
import hashlib
import json
import math
import random
import sys
import time
from concurrent.futures import ProcessPoolExecutor, as_completed
from pathlib import Path
from typing import Dict, List, Sequence

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import ai
import belt
import gib
from card import deal
from game import PLAYERS
from research import belt_sim
from research.belt_play_report import EXE, score
from research.sampled_solver import use_rust_for_belt_if_built

BASELINE = ROOT / 'research' / 'data' / 'belt_lines.jsonl'
SEED = 9100_000_003
ROLES = ('declarer', 'lead', 'defence')

#: The code that decides a Belt board: the bidding, the play, the rules, the
#: sampled solver's source. A change to any of them plays the boards again.
ROBOT_SOURCES = ('belt.py', 'ai.py', 'gib.py', 'game.py', 'card.py',
                 'bridge/trick.py', 'bridge/auction.py', 'bridge/rulesets.py',
                 'bridge/scoring.py', 'research/sampled_solver.py', 'research/belt_sim.py',
                 'belt_bidding.py')
SOLVER_SOURCES = ROOT / 'research' / 'solver-rs' / 'src'
SWITCH_MODULES = {'belt': belt, 'ai': ai, 'gib': gib}


def robot_version() -> str:
    digest = hashlib.sha256()
    for name in ROBOT_SOURCES:
        digest.update(name.encode())
        digest.update((ROOT / name).read_bytes().replace(b'\r\n', b'\n'))
    for path in sorted(SOLVER_SOURCES.rglob('*.rs')):
        digest.update(path.relative_to(SOLVER_SOURCES).as_posix().encode())
        digest.update(path.read_bytes().replace(b'\r\n', b'\n'))
    return digest.hexdigest()[:12]


def parse_sets(sets: Sequence[str]) -> Dict[str, object]:
    out: Dict[str, object] = {}
    for item in sets:
        name, sep, raw = item.partition('=')
        module, _, attr = name.partition('.')
        if not sep or module not in SWITCH_MODULES or not hasattr(SWITCH_MODULES[module], attr):
            raise SystemExit(f"--set {item!r}: expected belt.NAME=VALUE (or ai., gib.) naming a switch")
        try:
            out[name] = ast.literal_eval(raw)
        except (ValueError, SyntaxError):
            raise SystemExit(f"--set {item!r}: {raw!r} is not a Python literal")
    return out


def play_one(deal_id: int, sets: Dict[str, object]) -> dict:
    for name, value in sets.items():
        module, _, attr = name.partition('.')
        setattr(SWITCH_MODULES[module], attr, value)
    if not use_rust_for_belt_if_built():
        raise SystemExit("the Rust solver isn't built: cargo build --release in research/solver-rs")
    ai._REPLAY_MEMO.clear()
    random.seed(SEED + deal_id)
    hands = deal()
    start = time.time()
    row = belt_sim.play_board(hands, PLAYERS[deal_id % 4], belt_sim.VULS[(deal_id // 4) % 4])
    return {'deal_id': deal_id, 'row': row, 'lost': score(row),
            'sec': round(time.time() - start, 1)}


def read(path: Path) -> List[dict]:
    if not path.exists():
        return []
    return [json.loads(line) for line in path.read_text().splitlines() if line.strip()]


def table(boards: List[dict]) -> Dict[str, float]:
    played = [b for b in boards if b['lost']]
    n = len(played)
    print(f"{n} boards played (of {len(boards)}); tricks given away a board")
    print(f"{'role':<10}{'tricks 1-3':>12}{'tricks 4-13':>13}{'all':>8}")
    out = {}
    for role in ROLES:
        early = sum(b['lost'][role][0] for b in played) / n
        late = sum(b['lost'][role][1] for b in played) / n
        out[role] = early + late
        print(f"{role:<10}{early:>12.2f}{late:>13.2f}{early + late:>8.2f}")
    return out


def compare(after: List[dict], before: List[dict]) -> None:
    old = {b['deal_id']: b for b in before}
    pairs = [(old[b['deal_id']], b) for b in after
             if b['deal_id'] in old and b['lost'] and old[b['deal_id']]['lost']]
    if not pairs:
        print("no deals in common with the baseline")
        return
    changed = sum(p['row']['play'] != q['row']['play'] or p['row']['calls'] != q['row']['calls']
                  for p, q in pairs)
    print(f"\npaired on {len(pairs)} deals ({changed} bid or played differently)")
    print(f"{'role':<10}{'before':>8}{'after':>8}{'change':>9}{'se':>7}")
    for role in ROLES:
        a = [sum(p['lost'][role]) for p, _ in pairs]
        b = [sum(q['lost'][role]) for _, q in pairs]
        d = [y - x for x, y in zip(a, b)]
        mean = sum(d) / len(d)
        sd = math.sqrt(sum((x - mean) ** 2 for x in d) / (len(d) - 1)) if len(d) > 1 else 0.0
        print(f"{role:<10}{sum(a) / len(a):>8.2f}{sum(b) / len(b):>8.2f}"
              f"{mean:>+9.3f}{sd / math.sqrt(len(d)):>7.3f}")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    ap.add_argument('--deals', type=int, default=200)
    ap.add_argument('--workers', type=int, default=4)
    ap.add_argument('--out', required=True)
    ap.add_argument('--compare', help='a baseline to pair with, e.g. research/data/belt_lines.jsonl')
    ap.add_argument('--set', action='append', default=[], metavar='belt.NAME=VALUE',
                    help='run the robots with a switch changed (repeatable)')
    a = ap.parse_args()
    if not EXE.exists():
        raise SystemExit(f"{EXE} is missing: cargo build --release in research/solver-rs")
    sets = parse_sets(a.set)
    version = robot_version() + ('+' + ','.join(f"{k}={sets[k]!r}" for k in sorted(sets)) if sets else '')
    out = Path(a.out)
    have = {b['deal_id']: b for b in read(out) if b.get('robot_version') == version}
    todo = [d for d in range(a.deals) if d not in have]
    if todo:
        print(f"playing {len(todo)} boards ({len(have)} already in {out.name}), robots {version}",
              file=sys.stderr)
    start = time.time()
    # Boards of other versions are dropped: the file is one version's boards.
    stale = len(read(out)) != len(have)
    if stale:
        out.write_text(''.join(json.dumps(have[d]) + '\n' for d in sorted(have)))
    with ProcessPoolExecutor(a.workers) as pool, out.open('a') as sink:
        jobs = [pool.submit(play_one, d, sets) for d in todo]
        for k, job in enumerate(as_completed(jobs), 1):
            # Through JSON, as a resumed board reads back: calls are lists, not tuples.
            board = json.loads(json.dumps({'robot_version': version, **job.result()}))
            have[board['deal_id']] = board
            sink.write(json.dumps(board) + '\n')
            sink.flush()
            if k % 20 == 0:
                print(f"  {k}/{len(todo)} in {time.time() - start:.0f} s", file=sys.stderr)
    boards = [have[d] for d in range(a.deals)]
    if todo:
        print(f"played in {time.time() - start:.0f} s", file=sys.stderr)
    table(boards)
    if a.compare:
        compare(boards, read(Path(a.compare)))
    return 0


if __name__ == '__main__':
    sys.exit(main())
