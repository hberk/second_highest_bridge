"""The Rust double dummy solver as ai.SAMPLED_SOLVER, for measuring the
sampled search (ai.SAMPLED_SEARCH). Research only: the app never imports it.

    from research.sampled_solver import install; install()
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


def solve(hands, trick, leader, trump, legal):
    """N/S tricks from the start of this trick, for each legal card."""
    payload = {'hands': {seat: ' '.join(_text(c) for c in cards) for seat, cards in hands.items()},
               'strain': trump if trump else 'NT', 'leader': leader,
               'plays': [_text(c) for _, c in trick] + [_text(legal[0])]}
    start = time.perf_counter()
    proc = subprocess.run([str(EXE)], input=json.dumps(payload), capture_output=True, text=True)
    STATS['solves'] += 1
    STATS['seconds'] += time.perf_counter() - start
    if proc.returncode != 0:
        raise RuntimeError(f"line_values failed: {proc.stderr.strip()}")
    values = dict(json.loads(proc.stdout)['decisions'][-1]['values'])
    return {c: values[_text(c)] for c in legal}


def install(on: bool = True) -> None:
    import ai
    ai.SAMPLED_SOLVER = solve if on else None
    ai.SAMPLED_SEARCH = on
