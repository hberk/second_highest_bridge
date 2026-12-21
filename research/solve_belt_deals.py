"""Solve Buy it or belt it's own deals: one set for Training, one for Challenge.

Belt plays ordinary bridge (the highest card wins), so the second highest
libraries' trick counts don't carry over, and each Belt mode gets fresh deals
of its own: Belt Training never shows a Challenge hand (the user's rule for
training deals, 2026-10-27), and neither reuses a second highest deal. Each
deal is solved in all five strains for all four declarers, under BELT's rule,
the way `solve_training_deals.py` solves Bidding training's.

Appends one line per (deal, strain) to `research/data/belt_<set>_tricks.jsonl`
and writes the fully solved deals to `data/belt_<set>_deals.json`, in the
challenge library's shape. Resumable: rerun to continue, `--deals` to extend.

    cargo build --release   # in research/solver-rs, once
    python research/solve_belt_deals.py --set training --deals 400 --workers 4
    python research/solve_belt_deals.py --set challenge --deals 400 --workers 4

Slow deals are never skipped or timed out (the dataset rule), and there is no
Python fallback: the Rust binary must be built.
"""
from __future__ import annotations

import argparse
import json
import os
import random
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from bridge.rulesets import BELT  # noqa: E402
from card import deal  # noqa: E402
from research.dd_dataset import RUST_EXE, hands_to_text  # noqa: E402
from research.solve_declarers import STRAINS, solve  # noqa: E402

#: Far from every other range: the dataset's (900,000), the slam deals'
#: (2,000,000), the fresh head-to-head's (7,000,000) and Bidding training's
#: (11,000,000).
SEED_BASES = {'training': 12_000_000, 'challenge': 13_000_000}
SEATS = ('North', 'East', 'South', 'West')


def paths(which: str) -> tuple[Path, Path]:
    return (ROOT / 'research' / 'data' / f'belt_{which}_tricks.jsonl',
            ROOT / 'data' / f'belt_{which}_deals.json')


def deal_for(which: str, deal_id: int) -> dict:
    """The deal for an id in a set, as card text. The global RNG is put back."""
    state = random.getstate()
    try:
        random.seed(SEED_BASES[which] + deal_id)
        return {'id': deal_id, 'hands': hands_to_text(deal())}
    finally:
        random.setstate(state)


def read_lines(source: Path) -> list[dict]:
    out = []
    if source.exists():
        for line in source.read_text().splitlines():
            try:
                out.append(json.loads(line))
            except json.JSONDecodeError:
                continue                    # a line cut off by a hard kill
    return out


def export(which: str, deals: dict[int, dict]) -> int:
    source, target = paths(which)
    tricks: dict[int, dict] = {}
    for rec in read_lines(source):
        for seat, n in rec['tricks'].items():
            tricks.setdefault(rec['id'], {})[f"{rec['strain']}:{seat}"] = n
    wanted = [f"{s}:{seat}" for s in STRAINS for seat in SEATS]
    out = [{'id': i, 'hands': deals[i]['hands'], 'tricks': {k: tricks[i][k] for k in wanted}}
           for i in sorted(tricks) if i in deals and all(k in tricks[i] for k in wanted)]
    target.write_text(json.dumps({'version': 2, 'ruleset': BELT, 'deals': out}, separators=(',', ':')))
    print(f"{len(out)} fully solved deals -> {target.relative_to(ROOT)} "
          f"({target.stat().st_size / 1024:.0f} KB)")
    return len(out)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument('--set', dest='which', choices=sorted(SEED_BASES), required=True)
    parser.add_argument('--deals', type=int, default=400)
    parser.add_argument('--workers', type=int, default=os.cpu_count() or 1)
    args = parser.parse_args()
    if not RUST_EXE.exists():
        print(f"Rust engine not built at {RUST_EXE}: run `cargo build --release` in research/solver-rs/")
        return 1

    source, _ = paths(args.which)
    deals = {i: deal_for(args.which, i) for i in range(args.deals)}
    done = {(r['id'], r['strain']) for r in read_lines(source)}
    todo = [(i, s) for i in sorted(deals) for s in STRAINS if (i, s) not in done]
    print(f"{len(done)} solved, {len(todo)} to go, {args.workers} workers", flush=True)

    started = time.perf_counter()
    source.parent.mkdir(parents=True, exist_ok=True)
    with source.open('a') as out, ThreadPoolExecutor(args.workers) as pool:
        futures = [pool.submit(solve, deals[i], s, BELT) for i, s in todo]
        for n, future in enumerate(as_completed(futures), 1):
            out.write(json.dumps(future.result()) + '\n')
            out.flush()
            os.fsync(out.fileno())
            if n % 20 == 0 or n == len(todo):
                print(f"{n}/{len(todo)} in {time.perf_counter() - started:.0f}s", flush=True)
    export(args.which, deals)
    return 0


if __name__ == '__main__':
    sys.exit(main())
