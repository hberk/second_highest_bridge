"""Regenerate tests/fixtures/endings_belt.json by exhaustive enumeration.

The BELT ruleset (``bridge.rulesets``) plays ordinary bridge: the highest card
of the winning suit takes the trick. This fixture is its ground truth, kept
apart from endings.json so neither rule can drift into the other. It solves
the same positions as endings.json, under the highest-card rule:

    python tests/fixtures/generate_endings_belt.py

Frozen like endings.json: a change to ns_tricks means a rules change or a bug,
never a speedup. It takes a few minutes, almost all in the 5-card positions.
"""
from __future__ import annotations
import json
import sys
import time
from pathlib import Path

root_dir = Path(__file__).resolve().parent.parent.parent
if str(root_dir) not in sys.path:
    sys.path.insert(0, str(root_dir))

from game import PLAYERS
from bridge.solver.bitstate import HIGHEST, Position
from bridge.solver.brute import solve_with_nodes
from bridge.solver.convert import text_to_index, text_to_mask, trump_to_index

SOURCE = Path(__file__).resolve().parent / 'endings.json'
FIXTURE = Path(__file__).resolve().parent / 'endings_belt.json'


def position_of(entry: dict) -> Position:
    """An endings.json entry as a position under the highest-card rule."""
    trick = tuple(text_to_index(t) for t in entry['trick'].split())
    return Position(tuple(text_to_mask(entry['hands'][seat]) for seat in PLAYERS),
                    PLAYERS.index(entry['leader']), trick,
                    trump_to_index(entry['strain']), HIGHEST)


def main() -> int:
    started = time.perf_counter()
    positions = []
    for entry in json.loads(SOURCE.read_text(encoding='utf-8'))['positions']:
        value, nodes = solve_with_nodes(position_of(entry))
        print(f"  {entry['id']:<28} ns={value}  nodes={nodes:>12,}", flush=True)
        positions.append({**entry, 'ns_tricks': value, 'nodes': nodes})

    payload = {
        'note': (
            'Ground truth for the BELT (highest card wins) double dummy solver, '
            'on the positions of endings.json. Produced by exhaustive '
            'enumeration with no pruning or memoisation. Frozen: a change to '
            'ns_tricks means a rules change or a bug, never a speedup.'
        ),
        'generator': 'tests/fixtures/generate_endings_belt.py',
        'solver': 'bridge/solver/brute.py',
        'ns_tricks': 'tricks taken by North/South with optimal play by both sides',
        'nodes': 'nodes visited by exhaustive enumeration',
        'positions': positions,
    }
    FIXTURE.write_text(json.dumps(payload, indent=1) + '\n', encoding='utf-8')
    print(f"\nwrote {len(positions)} positions in {time.perf_counter() - started:.1f}s")
    return 0


if __name__ == '__main__':
    sys.exit(main())
