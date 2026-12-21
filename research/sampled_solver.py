"""The Rust double dummy solver as ai.SAMPLED_SOLVER, the sampled search's
solver (ai.SAMPLED_SEARCH). ai.py's own `_bit_solver` gives the same values,
much slower in Python, so the test runner and the fixture export plug this in
when the binary is built (`cargo build --release` in research/solver-rs/). The
app never imports it.

    from research.sampled_solver import use_rust_if_built; use_rust_if_built()
"""
from __future__ import annotations

import json
import subprocess
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EXE = ROOT / 'research' / 'solver-rs' / 'target' / 'release' / 'line_values'

STATS = {'solves': 0, 'seconds': 0.0}


def _text(card) -> str:
    return f"{card.rank}{card.suit}"


def solve(hands, trick, leader, trump, legal, ruleset=None):
    """N/S tricks from the start of this trick, for each legal card."""
    payload = {'hands': {seat: ' '.join(_text(c) for c in cards) for seat, cards in hands.items()},
               'strain': trump if trump else 'NT', 'leader': leader,
               'plays': [_text(c) for _, c in trick] + [_text(legal[0])]}
    if ruleset:
        payload['ruleset'] = ruleset
    start = time.perf_counter()
    proc = subprocess.run([str(EXE)], input=json.dumps(payload), capture_output=True, text=True)
    STATS['solves'] += 1
    STATS['seconds'] += time.perf_counter() - start
    if proc.returncode != 0:
        raise RuntimeError(f"line_values failed: {proc.stderr.strip()}")
    values = dict(json.loads(proc.stdout)['decisions'][-1]['values'])
    return {c: values[_text(c)] for c in legal}


def install(on: bool = True) -> None:
    """The Rust solver, and the search on (or both off): for measurements."""
    import ai
    ai.SAMPLED_SOLVER = solve if on else None
    ai.SAMPLED_SEARCH = on


def use_rust_if_built() -> bool:
    """The Rust solver for the sampled search when its binary exists; the
    search's switch is left as it is."""
    import ai
    if EXE.exists():
        ai.SAMPLED_SOLVER = solve
        return True
    return False


def solve_belt(hands, trick, leader, trump, legal):
    """`solve` under BELT's rule, the highest card wins: belt.SAMPLED_SOLVER."""
    return solve(hands, trick, leader, trump, legal, ruleset='belt')


def use_rust_for_belt_if_built() -> bool:
    """The Rust solver for the Belt robots' sampled play, when it is built."""
    import belt
    if EXE.exists():
        belt.SAMPLED_SOLVER = solve_belt
        return True
    return False
