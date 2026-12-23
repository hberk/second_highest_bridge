"""How much a look-ahead could save on declarer's trump draw (`ai._draw_plan`).

At each lead where `_draw_plan` drew a trump (a trace of the robot lines, with
each decision's arguments), the robots' own sampled layouts
(`ai._sampled_totals`) are solved double dummy for two cards only: the trump
the rule led, and the card the hand leads with the rule off. The draw is kept
unless the other card takes more tricks over the layouts. Each pick is then
scored on the real deal from the robot lines' stored values.

    python research/draw_lookahead.py TRACE PROBE [--layouts 16] [--clip]
        [--workers 4] [--out rows.json]

TRACE: trace rows with `args` (the k7 trace tool's trace2 jsonl); PROBE: the
same rows' no-draw card (`alt`), from draw_probe.py. Needs `pair_values`
(`cargo build --release` in research/solver-rs).
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import ai  # noqa: E402
from card import Card  # noqa: E402

EXE = ROOT / 'research' / 'solver-rs' / 'target' / 'release' / 'pair_values'
_PROC = None
CLIP = False
STATS = {'solves': 0, 'seconds': 0.0}


def _card(t: str) -> Card:
    return Card(t[-1], t[:-1])


def _text(c: Card) -> str:
    return f"{c.rank}{c.suit}"


def _solver(hands, trick, leader, trump, legal):
    global _PROC
    if _PROC is None:
        _PROC = subprocess.Popen([str(EXE)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    payload = {'hands': {s: ' '.join(_text(c) for c in cs) for s, cs in hands.items()},
               'strain': trump if trump else 'NT', 'leader': leader,
               'trick': [_text(c) for _, c in trick],
               'candidates': [_text(c) for c in legal], 'clip': CLIP}
    start = time.perf_counter()
    _PROC.stdin.write(json.dumps(payload) + '\n')
    _PROC.stdin.flush()
    got = json.loads(_PROC.stdout.readline())
    STATS['solves'] += 1
    STATS['seconds'] += time.perf_counter() - start
    if 'error' in got:
        raise RuntimeError(got['error'])
    values = dict(got['values'])
    return {c: values[_text(c)] for c in legal}


def _shown(sh):
    if sh and sh.get('auction'):
        au = dict(sh['auction'])
        au.pop('_key', None)
        au['calls'] = [tuple(c) for c in au['calls']]
        au['alerts'] = {int(k): v for k, v in au['alerts'].items()}
        sh = {**sh, 'auction': au}
    return sh


def job(item):
    row, alt, layouts, clip = item
    global CLIP
    CLIP = clip
    ai.SAMPLED_LAYOUTS = layouts
    a = row['args']
    hist = [[(s, _card(c)) for s, c in t] for t in a['history']]
    hand = [_card(c) for c in a['hand']]
    vis = {s: [_card(c) for c in cs] for s, cs in a['visible'].items()}
    card, other = _card(row['card']), _card(alt)
    before = STATS['seconds']
    totals = ai._sampled_totals(a['player'], hand, [], a['trump'], [_card(c) for c in a['played']],
                                vis, hist, [card, other], _shown(a['shown']), solver=_solver)
    pick = row['card']
    if totals and totals[other] > totals[card]:
        pick = alt
    return pick, STATS['seconds'] - before, (totals or {}).get(card), (totals or {}).get(other)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('trace')
    ap.add_argument('probe')
    ap.add_argument('--lines', default=str(ROOT / 'research' / 'data' / 'robot_lines.jsonl'))
    ap.add_argument('--layouts', type=int, default=16)
    ap.add_argument('--clip', action='store_true')
    ap.add_argument('--workers', type=int, default=4)
    ap.add_argument('--limit', type=int, default=0)
    ap.add_argument('--out')
    args = ap.parse_args()
    rows = [json.loads(l) for l in open(args.trace)]
    rows = [r for r in rows if r['rule'] == '_draw_plan' and r['side'] == 'declarer side'
            and r['action'] == 'lead']
    probe = json.load(open(args.probe))
    assert len(rows) == len(probe)
    lines = {}
    for l in open(args.lines):
        r = json.loads(l)
        lines[r['key']] = r
    items = [(r, p['alt'], args.layouts, args.clip) for r, p in zip(rows, probe)]
    if args.limit:
        items = items[:args.limit]
    draw = look = 0.0
    changed = better = worse = 0.0
    secs = []
    out = []
    with ProcessPoolExecutor(args.workers) as ex:
        for (r, alt, _, _), (pick, sec, tc, ta) in zip(items, ex.map(job, items, chunksize=1)):
            d = lines[r['key']]['decisions'][r['k']]
            vals = dict(d['values'])
            sign = 1 if d['seat'] in ('North', 'South') else -1
            best = max(sign * v for v in vals.values())
            lost_draw = best - sign * vals[r['card']]
            lost_pick = best - sign * vals[pick]
            w = r['weight']
            draw += w * lost_draw
            look += w * lost_pick
            if pick != r['card']:
                changed += w
                better += w * (lost_pick < lost_draw)
                worse += w * (lost_pick > lost_draw)
            secs.append(sec)
            out.append({'deal': r['deal'], 'k': r['k'], 'card': r['card'], 'alt': alt, 'pick': pick,
                        'lost_draw': lost_draw, 'lost_pick': lost_pick, 'w': w, 'seconds': sec,
                        'totals': [tc, ta]})
    secs.sort()
    n = len(secs)
    print(f"{n} draws, {args.layouts} layouts{' clipped' if args.clip else ''}: "
          f"draw loses {draw / 199:.3f} a board, with the look-ahead {look / 199:.3f}; "
          f"changed {changed:.1f} boards ({better:.1f} better, {worse:.1f} worse); "
          f"solve seconds a decision median {secs[n // 2]:.2f}, p90 {secs[int(n * .9)]:.2f}, "
          f"max {secs[-1]:.2f}")
    if args.out:
        json.dump(out, open(args.out, 'w'))


if __name__ == '__main__':
    main()
