"""Today's robots against the USBC vugraph experts, call by call.

For every expert table of every deal (research/data/usbc_deals.jsonl.gz,
made by usbc_import.py), the robots bid the deal from the start. At the
first call where a robot would bid differently from the expert at that
seat, the expert's call is put in instead and the robots bid on from there,
until the next difference, and so on until the auction is the expert's. That
gives a chain of auctions R0 (all robots) .. Rk (the experts'), each one
call closer to the experts', so

    expert score - robot score = sum over j of score(Rj) - score(Rj-1)

and each step is charged to the seat whose call changed. Scores are
Second Highest double dummy (the Rust solver), never the tricks the experts
took at regular bridge. A step's cost is in IMPs for the side whose call
changed, robot call minus expert call: negative means the robot's call lost.

The robots read an expert's call as if a person had made it at their table:
natural, with no alert. A step whose expert call was alerted, or that comes
after an alerted expert call, is marked `system`: the experts were playing a
convention the robots don't, so that step says less about the robots.

    python research/usbc_robots.py bid   research/data/usbc_deals.jsonl.gz OUT_bid.jsonl [--limit N]
    python research/usbc_robots.py solve OUT_bid.jsonl OUT_solved.jsonl [--limit N]
    python research/usbc_robots.py score OUT_bid.jsonl OUT_solved.jsonl

`bid --limit N` takes the first N deals of a fixed random order; `solve` is
resumable and works deal by deal in the same order, so
`score` can run on what is solved so far (it scores only fully solved deals).
"""
from __future__ import annotations

import gzip
import json
import random
import subprocess
import sys
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from multiprocessing import Pool
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import ai          # noqa: E402
import challenge   # noqa: E402
from bridge.auction import clockwise_from  # noqa: E402
from card import Card, SUITS  # noqa: E402
from game import AuctionState  # noqa: E402
from research.dd_dataset import RUST_EXE  # noqa: E402

SEAT = {'N': 'North', 'E': 'East', 'S': 'South', 'W': 'West'}
SIDE = {'North': 'N/S', 'South': 'N/S', 'East': 'E/W', 'West': 'E/W'}
IMP = [20, 50, 90, 130, 170, 220, 270, 320, 370, 430, 500, 600, 750, 900, 1100,
       1300, 1500, 1750, 2000, 2250, 2500, 3000, 3500, 4000]


def imps(points: int) -> int:
    n = sum(abs(points) >= x for x in IMP)
    return n if points >= 0 else -n


def opener(path: str):
    return gzip.open(path, 'rt', encoding='utf-8') if path.endswith('.gz') else open(path, encoding='utf-8')


def cards(h: dict) -> list[Card]:
    out = [Card(s, '10' if r == 'T' else r) for s in 'SHDC' for r in h[s]]
    return sorted(out, key=lambda c: (SUITS.index(c.suit), c.value()), reverse=True)


def contract_of(a: AuctionState) -> dict | None:
    c = a.get_contract()
    if c is None:
        return None
    keep = ('level', 'strain', 'declarer', 'side', 'doubled', 'vulnerability', 'tricks_needed', 'trump')
    return {k: c[k] for k in keep}


def finish(hands: dict, dealer: str, vul: str, prefix: list[str], alerts: list[str]):
    """Robots bid on from `prefix` (calls already made, with the robots' own
    alerts where a robot made the call and '' where an expert did)."""
    a = AuctionState(dealer=dealer, vulnerability=vul)
    for c in prefix:
        a.apply_call(a.current_player(), c)
    calls, al = list(prefix), list(alerts)
    while not a.is_complete:
        p = a.current_player()
        call, text = ai.ai_bid_explained(p, hands[p], a, {i: t for i, t in enumerate(al) if t is not None})
        a.apply_call(p, call)
        calls.append(call)
        al.append(text or '')
    return calls, al, contract_of(a)


def chain(d: dict, table: dict, memo: dict) -> list[dict]:
    hands = {SEAT[s]: cards(h) for s, h in d['hands'].items()}
    dealer, vul = SEAT[d['dealer']], d['vul']
    expert = table['calls']
    order = clockwise_from(dealer)
    def run(prefix, alerts):
        key = (tuple(prefix), tuple(alerts))
        if key not in memo:
            memo[key] = finish(hands, dealer, vul, prefix, alerts)
        return memo[key]

    calls, al, c = run([], [])
    steps = [dict(at=None, calls=calls, contract=c)]
    system = False
    while calls != expert:
        i = next((k for k in range(min(len(calls), len(expert))) if calls[k] != expert[k]), None)
        if i is None:                     # one auction ends early: cannot, both are complete
            break
        seat = order[i % 4]
        alerted = str(i) in table['alerts']
        system = system or alerted
        robot_call = calls[i]
        calls, al, c = run(expert[:i + 1], al[:i] + [None])
        steps.append(dict(at=i, seat=seat, robot=robot_call, expert=expert[i],
                          alerted=alerted, system=system, calls=calls, contract=c))
    return steps


def bid_deal(d: dict) -> dict:
    memo: dict = {}                       # the robots are deterministic: one run per prefix
    tables, errors = [], []
    for t in d['tables']:
        try:
            tables.append(dict(room=t['room'], alerts=t['alerts'], steps=chain(d, t, memo)))
        except Exception as e:            # a robot crash is a finding: keep the auction
            errors.append(dict(calls=t['calls'], error=f'{type(e).__name__}: {e}'))
    return dict(id=d['id'], dealer=d['dealer'], vul=d['vul'], hands=d['hands'], tables=tables, errors=errors)


def bid(src: str, out: str, limit: int | None = None) -> None:
    deals = {d['id']: d for d in map(json.loads, opener(src))}
    done = {json.loads(line)['id'] for line in open(out)} if Path(out).exists() else set()
    deals = [deals[i] for i in _order(list(deals))[:limit] if i not in done]
    with Pool() as pool, open(out, 'a') as f:
        for k, r in enumerate(pool.imap(bid_deal, deals, chunksize=4)):
            f.write(json.dumps(r) + '\n')
            f.flush()
            if k % 1000 == 0:
                print(k, flush=True)
    print(len(deals), 'deals bid')


def _order(ids: list[str]) -> list[str]:
    ids = sorted(ids)
    random.Random(2021).shuffle(ids)
    return ids


def _needed(r: dict, every: bool = False) -> dict:
    """Contracts to solve: the robots' own auction, each table's first
    difference and the experts' auction (all steps with every=True)."""
    need = defaultdict(set)
    for t in r['tables']:
        st = t['steps']
        for s in (st if every else st[:2] + st[-1:]):
            c = s['contract']
            if c:
                need[c['strain']].add(c['declarer'])
    return need


def _solved(path: str) -> dict:
    tricks = {}
    if Path(path).exists():
        for line in open(path):
            r = json.loads(line)
            for declarer, t in r['ns'].items():
                tricks[(r['id'], r['strain'], declarer)] = t
    return tricks


def solve(bid_file: str, out: str, limit: int | None) -> None:
    rows = {r['id']: r for r in map(json.loads, open(bid_file))}
    done = _solved(out)
    jobs = []
    for i in _order(list(rows))[:limit]:
        r = rows[i]
        for strain, decl in sorted(_needed(r).items()):
            decl = sorted(x for x in decl if (i, strain, x) not in done)
            if decl:
                jobs.append((i, strain, decl))
    print(len(jobs), 'solves', flush=True)

    def job(j):
        i, strain, decl = j
        h = rows[i]['hands']
        payload = {'hands': {SEAT[s]: ' '.join(('10' if x == 'T' else x) + su for su in 'SHDC' for x in h[s][su])
                             for s in h},
                   'strain': strain,
                   'queries': [{'leader': clockwise_from(x)[1], 'trick': []} for x in decl]}
        p = subprocess.run([str(RUST_EXE)], input=json.dumps(payload), capture_output=True, text=True, check=True)
        res = json.loads(p.stdout)['results']
        return dict(id=i, strain=strain, ns={x: q['ns_tricks'] for x, q in zip(decl, res)})

    with ThreadPoolExecutor(4) as pool, open(out, 'a') as f:
        for k, r in enumerate(pool.map(job, jobs)):
            f.write(json.dumps(r) + '\n')
            f.flush()
            if k % 100 == 0:
                print(k, flush=True)


def points_ns(r_id: str, c: dict | None, tricks: dict) -> int | None:
    if c is None:
        return 0
    t = tricks.get((r_id, c['strain'], c['declarer']))
    if t is None:
        return None
    return challenge.score_for('N/S', c, t if c['side'] == 'N/S' else 13 - t)


def steps_scored(bid_file: str, solved_file: str):
    """Yield (deal row, table, step, cost) for every step of every deal whose
    needed contracts are solved; cost = IMPs for the step's side, robot call
    minus expert call (negative: the robot's call lost). Steps whose contracts are not solved are left out. Each
    table ends with (row, table, None, None), its steps' `ns` filled in."""
    tricks = _solved(solved_file)
    for r in map(json.loads, open(bid_file)):
        need = _needed(r)
        if any((r['id'], s, x) not in tricks for s, ds in need.items() for x in ds):
            continue
        for t in r['tables']:
            prev = None
            for s in t['steps']:
                ns = s['ns'] = points_ns(r['id'], s['contract'], tricks)
                if prev is not None and ns is not None:
                    side = SIDE[s['seat']]
                    # robot call (the auction before this step) minus expert call
                    gain = prev - ns if side == 'N/S' else ns - prev
                    yield r, t, s, imps(gain)
                prev = ns
            yield r, t, None, None


if __name__ == '__main__':
    cmd = sys.argv[1]
    if cmd == 'bid':
        lim = int(sys.argv[sys.argv.index('--limit') + 1]) if '--limit' in sys.argv else None
        bid(sys.argv[2], sys.argv[3], lim)
    elif cmd == 'solve':
        lim = int(sys.argv[sys.argv.index('--limit') + 1]) if '--limit' in sys.argv else None
        solve(sys.argv[2], sys.argv[3], lim)
    else:
        raise SystemExit('usage: bid|solve (score: see research/usbc_report.py)')
