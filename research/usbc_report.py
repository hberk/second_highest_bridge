"""Rank where today's robots lose to the USBC experts, from usbc_robots.py.

    python research/usbc_report.py BID.jsonl SOLVED.jsonl [--top 25] [--examples 3] [--all] [--later]

By default only each table's FIRST difference is counted: up to it the
auction is the robots' own, so the robots read every call in their own system,
and its cost is exactly "had this robot made the expert's call, robots bidding
on". --later adds the later steps, which are bid inside an auction the experts
built and the robots may misread.

Each step (one call where the robot and the expert differ, robots bidding on
after it) is grouped by the caller's role and by the kind of difference. Every
table of a deal has weight 1/(tables of the deal), so each deal counts once.
Steps marked `system` (the expert call or an earlier one was alerted) are left
out unless --all.
"""
from __future__ import annotations

import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from bridge.auction import clockwise_from  # noqa: E402
from research.usbc_robots import SIDE, SEAT, steps_scored  # noqa: E402


def is_bid(c: str) -> bool:
    return c not in ('Pass', 'X', 'XX')


def role(calls: list[str], at: int, dealer: str) -> str:
    order = clockwise_from(SEAT[dealer])
    me = order[at % 4]
    partner = order[(at + 2) % 4]
    first_bid = {}
    for k in range(at):
        p = order[k % 4]
        if is_bid(calls[k]) or calls[k] == 'X':
            first_bid.setdefault(SIDE[p], (k, p))
    opened = next((k for k in range(at) if is_bid(calls[k])), None)
    if opened is None:
        return 'opening' if not any(c == 'X' for c in calls[:at]) else 'other'
    opener = order[opened % 4]
    theirs_bid = any(is_bid(calls[k]) or calls[k] == 'X' for k in range(at) if SIDE[order[k % 4]] != SIDE[me])
    if SIDE[opener] == SIDE[me]:
        base = 'opener' if opener == me else 'responder'
        return base + (' (contested)' if theirs_bid else '')
    mine = [k for k in range(at) if SIDE[order[k % 4]] == SIDE[me] and (is_bid(calls[k]) or calls[k] == 'X')]
    if not mine:
        return 'direct/balancing defence'
    first = order[mine[0] % 4]
    return 'overcaller/doubler' if first == me else 'advancer'


def kind(robot: str, expert: str) -> str:
    if robot == 'Pass':
        return 'robot passes, expert ' + ('doubles' if expert == 'X' else 'redoubles' if expert == 'XX' else 'bids')
    if expert == 'Pass':
        return 'expert passes, robot ' + ('doubles' if robot == 'X' else 'redoubles' if robot == 'XX' else 'bids')
    if robot in ('X', 'XX') or expert in ('X', 'XX'):
        name = {'X': 'doubles', 'XX': 'redoubles'}
        return f"robot {name.get(robot, 'bids')}, expert {name.get(expert, 'bids')}"
    lr, le = int(robot[0]), int(expert[0])
    sr, se = robot[1:], expert[1:]
    if sr == se:
        return 'same strain, expert higher' if le > lr else 'same strain, expert lower'
    return 'other strain, ' + ('expert higher' if le > lr else 'expert lower' if le < lr else 'same level')


def main(args: list[str]) -> None:
    top = int(args[args.index('--top') + 1]) if '--top' in args else 25
    nex = int(args[args.index('--examples') + 1]) if '--examples' in args else 3
    take_all = '--all' in args
    later = '--later' in args
    groups = defaultdict(lambda: dict(w=0.0, cost=0.0, worse=0.0, better=0.0, ex=[]))
    deals, whole, n_steps, n_sys = set(), [], 0, 0
    for r, t, s, cost in steps_scored(args[0], args[1]):
        w = 1 / len(r['tables'])
        deals.add(r['id'])
        if s is None:
            whole.append((r, t, w))
            continue
        if s['at'] is not None and not later and s is not t['steps'][1]:
            continue
        n_steps += 1
        if s['system']:
            n_sys += 1
            if not take_all:
                continue
        g = groups[(role(s['calls'], s['at'], r['dealer']), kind(s['robot'], s['expert']))]
        g['w'] += w
        g['cost'] += cost * w
        g['worse'] += w * (cost < 0)
        g['better'] += w * (cost > 0)
        g['ex'].append((cost, r['id'], s['at'], s['robot'], s['expert'], ' '.join(s['calls'][:s['at'] + 1])))
    print(f"{len(deals)} deals scored, {n_steps} steps ({n_sys} after an alerted expert call"
          f"{', included' if take_all else ', left out'}; {'every step' if later else 'first difference only'})")
    # robots from scratch against the experts' own auction, per side
    tot = defaultdict(float)
    for r, t, w in whole:
        st = t['steps']
        tot['n'] += w
        tot['abs'] += w * abs(st[-1]['ns'] - st[0]['ns'])
    print(f"robots' own auction vs the experts': mean |difference| {tot['abs'] / max(tot['n'], 1):.0f} points a deal")
    total = sum(g['cost'] for g in groups.values())
    print(f"sum of step costs (robot call minus expert call, IMPs for the caller's side; negative = robots lose): {total:+.1f} "
          f"over {len(deals)} deals = {total / max(len(deals), 1):+.3f} a deal\n")
    rows = sorted(groups.items(), key=lambda kv: kv[1]['cost'])
    print(f"{'role':30} {'difference':38} {'deals':>7} {'IMPs':>8} {'/deal':>6} {'robot worse':>11} {'better':>6}")
    for (ro, ki), g in rows[:top]:
        print(f"{ro:30} {ki:38} {g['w']:7.1f} {g['cost']:+8.1f} {g['cost'] / g['w']:+6.2f} {g['worse']:11.1f} {g['better']:6.1f}")
        seen = set()
        for e in sorted(g['ex']):
            if (e[1], e[2], e[4]) in seen:
                continue
            seen.add((e[1], e[2], e[4]))
            if len(seen) > nex:
                break
            print(f"      {e[0]:+3} {e[1]} robot {e[3]} expert {e[4]}: {e[5]}")
    print('\nwhere the robots gain most:')
    for (ro, ki), g in rows[::-1][:8]:
        print(f"{ro:30} {ki:38} {g['w']:7.1f} {g['cost']:+8.1f} {g['cost'] / g['w']:+6.2f}")


if __name__ == '__main__':
    main(sys.argv[1:])
