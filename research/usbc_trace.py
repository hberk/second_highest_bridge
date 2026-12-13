"""Show one USBC deal: the hands, the robots' auction with each robot's
explanation, and every expert table's auction, with the SH double dummy
score of each where it is solved.

    python research/usbc_trace.py BID.jsonl SOLVED.jsonl usbc-03029 [...]
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import ai  # noqa: E402
from game import AuctionState  # noqa: E402
from research.usbc_robots import SEAT, _solved, cards, points_ns  # noqa: E402

SYM = {'S': '♠', 'H': '♥', 'D': '♦', 'C': '♣'}


def show(r: dict, tricks: dict) -> None:
    print(f"== {r['id']}  dealer {r['dealer']}  vul {r['vul']}")
    for s in 'NESW':
        h = r['hands'][s]
        print(f"  {s}: " + '  '.join(f"{SYM[x]}{h[x] or '-'}" for x in 'SHDC'))
    hands = {SEAT[s]: cards(h) for s, h in r['hands'].items()}
    st0 = r['tables'][0]['steps'][0] if r['tables'] else None
    if st0:
        a = AuctionState(dealer=SEAT[r['dealer']], vulnerability=r['vul'])
        print('  robots:')
        for c in st0['calls']:
            p = a.current_player()
            call, text = ai.ai_bid_explained(p, hands[p], a)
            a.apply_call(p, call)
            print(f"    {p:5} {call:4} {text or ''}")
        print(f"    score NS {points_ns(r['id'], st0['contract'], tricks)}")
    seen = set()
    for t in r['tables']:
        last = t['steps'][-1]
        key = ' '.join(last['calls'])
        if key in seen:
            continue
        seen.add(key)
        first = t['steps'][1] if len(t['steps']) > 1 else None
        print(f"  expert: {key}   NS {points_ns(r['id'], last['contract'], tricks)}"
              + (f"   first difference: call {first['at']} {first['seat']} robot {first['robot']} "
                 f"expert {first['expert']} -> NS {points_ns(r['id'], first['contract'], tricks)}"
                 if first else ''))


if __name__ == '__main__':
    tricks = _solved(sys.argv[2])
    want = set(sys.argv[3:])
    for line in open(sys.argv[1]):
        r = json.loads(line)
        if r['id'] in want:
            show(r, tricks)
