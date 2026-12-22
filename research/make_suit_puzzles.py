"""Make the Suit play puzzles: one suit, a target, ranked easy to hard.

Draws holdings for North and South from a fixed seed (a private
random.Random, never the global RNG) and solves each for every target. A
target counts if the best line makes it at least MIN_CHANCE of the time, the
line is proven best, its difficulty (`Solution.difficulty`: the traps along
the best line) is at least MIN_DIFFICULTY, and its search stays within
MAX_NODES positions (the phone solves each puzzle as it opens). Each holding
gives up to two puzzles: its hardest target and its easiest. The levels are
thirds of the list by difficulty.

    python research/make_suit_puzzles.py --puzzles 150 --workers 4
    python research/make_suit_puzzles.py --ruleset belt --puzzles 150 --workers 4

Writes data/suit_puzzles.json, easiest first; with `--ruleset belt`, Buy it or
belt it's own set (the highest card wins, as in bridge) from its own seed into
data/belt_suit_puzzles.json. The two sets never share a holding's grading: the
same cards are another puzzle under the other rule.
"""
from __future__ import annotations

import argparse
import json
import random
import sys
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from bridge import rulesets  # noqa: E402
from bridge.suit_combos import RANK_TEXT, perfect, solve  # noqa: E402

SEED = 20261206
BELT_SEED = 20261222
MIN_CHANCE = 0.15
MIN_DIFFICULTY = 0.1   # below this a trap comes up too seldom to teach
MAX_NODES = 60_000
OUT = {rulesets.SECOND_HIGHEST: ROOT / 'data' / 'suit_puzzles.json',
       rulesets.BELT: ROOT / 'data' / 'belt_suit_puzzles.json'}


def text(mask: int) -> str:
    return ''.join(RANK_TEXT[r] for r in range(12, -1, -1) if mask >> r & 1)


def draw(rng: random.Random) -> tuple[str, str]:
    """North 2-5 cards, South 1-4, at most North's length, 7 or 8 between
    them (5 or 6 out: at most 64 layouts, so a phone solves it in a moment)."""
    while True:
        nl = rng.randint(2, 5)
        sl = rng.randint(1, min(4, nl))
        if 7 <= nl + sl <= 8:
            break
    cards = rng.sample(range(13), nl + sl)
    n = sum(1 << r for r in cards[:nl])
    s = sum(1 << r for r in cards[nl:])
    return text(n), text(s)


def judge(combo: tuple[str, str], ruleset: str = rulesets.SECOND_HIGHEST) -> list[dict]:
    n, s = combo
    found = []
    for target in range(1, max(perfect(n, s, ruleset)) + 1):
        sol = solve(n, s, target, ruleset)
        if sol.value < MIN_CHANCE or not sol.exact:
            continue
        d = sol.difficulty()
        nodes = len(sol.search.memo)
        if d >= MIN_DIFFICULTY and nodes <= MAX_NODES:
            found.append({'north': n, 'south': s, 'target': target, 'chance': round(sol.value, 4),
                          'difficulty': round(d, 3), 'nodes': nodes})
    if not found:
        return []
    hard = max(found, key=lambda p: p['difficulty'])
    easy = min(found, key=lambda p: p['difficulty'])
    return [hard] if easy is hard else [easy, hard]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('--puzzles', type=int, default=150)
    ap.add_argument('--workers', type=int, default=4)
    ap.add_argument('--ruleset', default=rulesets.SECOND_HIGHEST, choices=rulesets.RULESETS)
    args = ap.parse_args()
    rng = random.Random(BELT_SEED if args.ruleset == rulesets.BELT else SEED)
    seen: set = set()
    combos = []
    while len(combos) < args.puzzles * 3:
        c = draw(rng)
        if c not in seen:
            seen.add(c)
            combos.append(c)
    kept = []
    pool = ProcessPoolExecutor(args.workers)
    try:
        for found in pool.map(judge, combos, [args.ruleset] * len(combos)):
            for res in found:
                kept.append(res)
                print(f"{len(kept):4d} {res['north']}/{res['south']} make {res['target']}: "
                      f"{100*res['chance']:.0f}% difficulty {res['difficulty']} ({res['nodes']} nodes)", flush=True)
            if len(kept) >= args.puzzles:
                break
    finally:
        pool.shutdown(wait=False, cancel_futures=True)
    kept = kept[:args.puzzles]
    kept.sort(key=lambda p: (p['difficulty'], p['north'], p['south'], p['target']))
    third = len(kept) / 3
    for i, p in enumerate(kept):
        p['id'] = i + 1
        p['level'] = 'easy' if i < third else 'medium' if i < 2 * third else 'hard'
        del p['nodes']
    out = OUT[args.ruleset]
    out.write_text(json.dumps(kept, indent=0) + '\n', encoding='utf-8')
    print(f"wrote {len(kept)} puzzles to {out}")


if __name__ == '__main__':
    main()
