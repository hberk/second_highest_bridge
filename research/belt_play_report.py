"""Card play quality of Belt boards (research/belt_sim.py --out): every
decision scored double dummy under BELT's rule, and the tricks each side
gave away added up -- gross mistakes, never netted between the sides.

    python research/belt_play_report.py --in boards.jsonl [--workers 4]

Roles: the declaring side (declarer and dummy), the opening lead, and the
rest of the defence. Split by tricks 1-3 (bridge habits) and 4-13 (the
sampled solver), the robots' two ways of choosing a card.
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EXE = ROOT / 'research' / 'solver-rs' / 'target' / 'release' / 'line_values'
PARTNER = {'North': 'South', 'South': 'North', 'East': 'West', 'West': 'East'}
SEAT = {'N': 'North', 'E': 'East', 'S': 'South', 'W': 'West'}


def score(row: dict) -> dict | None:
    if not row.get('contract'):
        return None
    strain = row['contract'].rstrip('X')[1:]
    plays = [p.split(':')[1] for t in row['play'] for p in t]
    first = SEAT[row['play'][0][0].split(':')[0]]
    payload = {'hands': row['hands'], 'strain': strain, 'leader': first,
               'plays': plays, 'ruleset': 'belt'}
    out = subprocess.run([str(EXE)], input=json.dumps(payload), capture_output=True,
                         text=True, check=True)
    declarer = row['declarer']
    ours = {declarer, PARTNER[declarer]}
    lost = {'declarer': [0, 0], 'lead': [0, 0], 'defence': [0, 0]}
    for i, d in enumerate(json.loads(out.stdout)['decisions']):
        values = dict(d['values'])
        ns = d['seat'] in ('North', 'South')
        best = max(values.values()) if ns else min(values.values())
        loss = abs(best - values[d['played']])
        role = 'declarer' if d['seat'] in ours else ('lead' if i == 0 else 'defence')
        lost[role][0 if i < 12 else 1] += loss
    return lost


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument('--in', dest='inp', required=True)
    ap.add_argument('--workers', type=int, default=4)
    a = ap.parse_args()
    rows = [json.loads(line) for line in Path(a.inp).read_text().splitlines() if line.strip()]
    with ProcessPoolExecutor(a.workers) as pool:
        results = [r for r in pool.map(score, rows) if r is not None]
    n = len(results)
    print(f"{n} boards played (of {len(rows)}); tricks given away per board")
    print(f"{'role':<10}{'tricks 1-3':>12}{'tricks 4-13':>13}{'all':>8}")
    for role in ('declarer', 'lead', 'defence'):
        early = sum(r[role][0] for r in results) / n
        late = sum(r[role][1] for r in results) / n
        print(f"{role:<10}{early:>12.2f}{late:>13.2f}{early + late:>8.2f}")
    return 0


if __name__ == '__main__':
    sys.exit(main())
