"""Check one card play rule for tricks given away, before it is approved.

A head-to-head can't tell a rule that helps from one that gives tricks away on
both sides: with robots in all four seats the two cancel. COVER_PARTNER_SIGHT
was noise in its head-to-head and made both sides' card play worse, which was
only found when the combined PR was measured (2026-12-22). This check runs in
the rule's own thread instead, on the same 200 deals the combined PR reports:

1. the robot table with the switch off and on, every deal at all 16 board
   positions (`presolve_robot_lines.py --set`), each run's lines solved card
   by card. Lines the committed value cache already holds are copied, so only
   the lines the rule changes are solved;
2. tricks given away a board per side, off and on (the combined PR's table);
3. the first card each changed board plays differently, valued double dummy
   from the same position: whether the rule's own card was better or worse
   than the card it replaced, by side. That is the rule's effect before the
   rest of the hand follows from it;
4. the declaring side's tricks, off against on, paired by deal (the
   head-to-head on these boards, for free).

    python research/rule_play_check.py COVER_PARTNER_SIGHT
    python research/rule_play_check.py SAMPLED_DEFENCE_CARDS --off 8 --on 9
    python research/rule_play_check.py TENACE_LEAD --set ai.COVER_PARTNER_SIGHT=False

Each run's files go to research/data/rule_checks/<SWITCH>/ (not committed):
off.jsonl, on.jsonl, their played boards (.plan.jsonl, so a stopped check
resumes and a rerun with the same code replays nothing) and report.txt. Lines
solved here go to research/data/rule_checks/values.jsonl, never into the
committed cache, so a rule thread's branch carries no cache changes.

Replaying 200 deals twice is about an hour on four workers; solving the
changed lines adds minutes to an hour, by how many lines the rule changes.
"""
from __future__ import annotations

import argparse
import ast
import contextlib
import io
import json
import math
import sys
from collections import defaultdict
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from research import presolve_robot_lines as presolve
from research.robot_line_report import NS, print_summary, summary

CHECKS = ROOT / 'research' / 'data' / 'rule_checks'
BOARDS = 16


def by_board(records: Sequence[dict]) -> Dict[Tuple[int, int], dict]:
    """Each (deal, board number) to the line its board played."""
    return {(r['deal_id'], b['board']): r for r in records for b in r['boards']}


def first_change(off: dict, on: dict) -> Optional[dict]:
    """Where the two lines of one board part, valued from the shared position.

    None when they're the same line. `gain` is tricks for the side that played
    the changed card: positive means the rule's card was the better one."""
    if off['contract'] != on['contract']:
        return {'auction': True}
    for i, (a, b) in enumerate(zip(off['plays'], on['plays'])):
        if a != b:
            decision = on['decisions'][i]
            values = dict(decision['values'])
            ns = values[b] - values[a]
            seat = decision['seat']
            declaring = NS if on['contract']['side'] == 'N/S' else ('East', 'West')
            side = ('declarer side' if seat in declaring
                    else 'opening lead' if i == 0 else 'defence')
            return {'auction': False, 'card': i, 'seat': seat, 'side': side,
                    'played': b, 'instead_of': a, 'gain': ns if seat in NS else -ns}
    return None


def declarer_tricks(record: dict) -> int:
    return record['ns_tricks'] if record['contract']['side'] == 'N/S' else 13 - record['ns_tricks']


def compare(off: Sequence[dict], on: Sequence[dict]) -> dict:
    """Steps 3 and 4 over the boards both runs played."""
    a, b = by_board(off), by_board(on)
    boards = sorted(set(a) & set(b))
    sides: Dict[str, Dict[str, float]] = defaultdict(lambda: defaultdict(float))
    auctions = 0
    examples: List[Tuple[int, int, dict]] = []
    per_deal: Dict[int, List[int]] = defaultdict(list)
    for key in boards:
        x, y = a[key], b[key]
        per_deal[key[0]].append(declarer_tricks(y) - declarer_tricks(x))
        change = first_change(x, y)
        if change is None:
            continue
        if change['auction']:
            auctions += 1
            continue
        s = sides[change['side']]
        s['boards'] += 1
        s['better'] += change['gain'] > 0
        s['worse'] += change['gain'] < 0
        s['tricks'] += change['gain']
        examples.append((key[0], key[1], change))
    return {'boards': len(boards), 'auctions': auctions, 'sides': sides,
            'examples': examples, 'per_deal': per_deal}


def paired(per_deal: Dict[int, List[int]]) -> str:
    """The declaring side's change a board, averaged per deal first, t across deals."""
    diffs = [sum(d) / len(d) for d in per_deal.values() if d]
    n = len(diffs)
    if n < 2:
        return f"n={n}"
    mean = sum(diffs) / n
    var = sum((d - mean) ** 2 for d in diffs) / (n - 1)
    se = math.sqrt(var / n)
    t = mean / se if se else (float('inf') if mean else 0.0)
    return f"{mean:+.3f} tricks a board (t = {t:+.2f} over {n} deals)"


def report(name: str, off: Sequence[dict], on: Sequence[dict], worst: int = 10) -> str:
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        common = {r['deal_id'] for r in off} & {r['deal_id'] for r in on}
        print(f"{name}: off {len(off)} lines, on {len(on)} lines, {len(common)} deals")
        print_summary(summary(on, common), summary(off, common))
        c = compare(off, on)
        changed = int(sum(s["boards"] for s in c["sides"].values()))
        print(f"\nFirst card played differently ({changed} of {c['boards']} boards; "
              f"{c['auctions']} more bid differently and aren't counted):")
        print(f"  {'':<24}{'boards':>8}{'better':>8}{'worse':>8}{'tricks at that card':>21}")
        for side in ('declarer side', 'opening lead', 'defence'):
            s = c['sides'].get(side)
            if s:
                print(f"  {side:<24}{s['boards']:>8.0f}{s['better']:>8.0f}{s['worse']:>8.0f}"
                      f"{s['tricks']:>+21.0f}")
        print("  better/worse: the rule's card against the card it replaced, double dummy from the "
              "same position, for the side that played it")
        print(f"\nDeclaring side, on minus off: {paired(c['per_deal'])}")
        bad = sorted((e for e in c['examples'] if e[2]['gain'] < 0), key=lambda e: e[2]['gain'])
        if bad:
            print(f"\nWorst first changes (deal, board, seat, card for card):")
            for deal_id, board, e in bad[:worst]:
                print(f"  deal {deal_id:>3} board {board:>2}: {e['seat']:<5} card {e['card'] + 1:>2} "
                      f"{e['played']} instead of {e['instead_of']}, {e['gain']:+d}")
    return out.getvalue()


def literal(raw: str):
    try:
        return ast.literal_eval(raw)
    except (ValueError, SyntaxError):
        raise SystemExit(f"{raw!r} is not a Python literal (True, 8, 'x')")


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('switch', help="the rule's switch in ai.py (or gib.NAME)")
    parser.add_argument('--off', default='False', help="its value without the rule (default False)")
    parser.add_argument('--on', default='True', help="its value with the rule (default True)")
    parser.add_argument('--set', dest='sets', action='append', default=[], metavar='MODULE.NAME=VALUE',
                        help="hold another switch at a value in both runs")
    parser.add_argument('--deals', type=int, default=200, help="first N challenge deals (default 200, "
                                                                "as the combined PR)")
    parser.add_argument('--workers', type=int, default=None)
    parser.add_argument('--dir', type=Path, default=None, help="default research/data/rule_checks/SWITCH")
    args = parser.parse_args(argv)

    switch = args.switch if '.' in args.switch else f"ai.{args.switch}"
    off, on = literal(args.off), literal(args.on)
    folder = args.dir or CHECKS / switch.partition('.')[2]
    folder.mkdir(parents=True, exist_ok=True)
    common = ['--deals', str(args.deals), '--cache', str(CHECKS / 'values.jsonl'),
              '--also-read', str(presolve.DEFAULT_CACHE)]
    if args.workers:
        common += ['--workers', str(args.workers)]
    for s in args.sets:
        common += ['--set', s]
    for label, value in (('off', off), ('on', on)):
        print(f"\n== {switch} = {value!r} ({label}) ==", flush=True)
        # The on run takes from the off run every deal on which no line that
        # reads the switch (or any other changed code) ran: those play the same.
        other = ['--plans-from', str(presolve.plan_path(folder / 'off.jsonl'))] if label == 'on' else []
        code = presolve.main([*common, *other, '--set', f"{switch}={value!r}",
                              '--out', str(folder / f'{label}.jsonl')])
        if code:
            return code

    def lines(label: str, value) -> List[dict]:
        version = presolve.version_with(presolve.parse_sets([*args.sets, f"{switch}={value!r}"]))
        return [r for r in presolve.read_jsonl(folder / f'{label}.jsonl') if r['robot_version'] == version]

    text = report(f"{switch} {off!r} -> {on!r}", lines('off', off), lines('on', on))
    (folder / 'report.txt').write_text(text, encoding='utf-8')
    print('\n' + text + f"\n(written to {folder / 'report.txt'})")
    return 0


if __name__ == '__main__':
    sys.exit(main())
