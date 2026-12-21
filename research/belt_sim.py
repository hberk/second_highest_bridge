"""Play fresh deals with the Belt robots in all four seats (bridge/rulesets.py
BELT: highest card wins, every contract doubled), for a look at the robots
and a rough measure: the declaring side's tricks against double dummy.

    python research/belt_sim.py --deals 20 --seed 1 [--out boards.jsonl]

Uses the Rust solver for the sampled play when it is built.
"""
from __future__ import annotations

import argparse
import json
import random
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import belt
from ai import shown_lengths, visible_hands
from bridge.rulesets import BELT
from bridge.scoring import score_contract
from card import deal
from game import AuctionState, PLAYERS, clockwise_from, resolve_trick
from research.sampled_solver import use_rust_for_belt_if_built

VULS = ['None', 'N/S', 'E/W', 'Both']


def play_board(hands: dict, dealer: str, vul: str) -> dict:
    remaining = {s: list(c) for s, c in hands.items()}
    auction = AuctionState(dealer=dealer, vulnerability=vul, ruleset=BELT)
    alerts: dict[int, str] = {}
    while not auction.is_complete and len(auction.calls) < 200:
        who = auction.current_player()
        call, why = belt.bid_explained(who, remaining[who], auction, alerts)
        alerts[len(auction.calls)] = why
        auction.apply_call(who, call)
    calls = list(auction.calls)
    contract = auction.get_contract()
    out = {'dealer': dealer, 'vul': vul, 'calls': calls,
           'alerts': {str(i): a for i, a in alerts.items()},
           'hands': {s: ' '.join(f"{c.rank}{c.suit}" for c in hands[s]) for s in PLAYERS}}
    if contract is None:
        return {**out, 'contract': None, 'score_ns': 0}
    shown = shown_lengths(calls, alerts, vul)
    trump = contract['trump']
    leader = contract['leader']
    played, history = [], []
    taken = {'N/S': 0, 'E/W': 0}
    for _ in range(13):
        trick = []
        for seat in clockwise_from(leader):
            card = belt.play(seat, remaining[seat], trick, trump, played,
                             visible=visible_hands(seat, contract, remaining),
                             history=history, shown=shown)
            remaining[seat].remove(card)
            trick.append((seat, card))
        winner = resolve_trick(trick, trump, BELT)
        taken['N/S' if winner in ('North', 'South') else 'E/W'] += 1
        history.append(list(trick))
        played.extend(c for _, c in trick)
        leader = winner
    result = score_contract(contract, taken)
    score_ns = result['points'] if result['winner'] == 'N/S' else -result['points']
    text = f"{contract['level']}{contract['strain']}{'' if contract['doubled'] == 'None' else contract['doubled']}"
    return {**out, 'contract': text, 'declarer': contract['declarer'],
            'declarer_tricks': taken[contract['side']], 'score_ns': score_ns,
            'play': [[f"{s[0]}:{c.rank}{c.suit}" for s, c in t] for t in history]}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument('--deals', type=int, default=20)
    ap.add_argument('--seed', type=int, default=1)
    ap.add_argument('--out')
    ap.add_argument('--sampled-cards', type=int, default=belt.SAMPLED_CARDS,
                    help='sampled play from this many cards in hand (0: habits only)')
    a = ap.parse_args()
    belt.SAMPLED_CARDS = a.sampled_cards
    rust = use_rust_for_belt_if_built()
    print('rust solver' if rust else 'python solver', flush=True)
    rows = []
    for n in range(a.deals):
        random.seed(a.seed * 1_000_003 + n)
        hands = deal()
        started = time.perf_counter()
        row = play_board(hands, PLAYERS[n % 4], VULS[(n // 4) % 4])
        row['seconds'] = round(time.perf_counter() - started, 2)
        rows.append(row)
        print(n, row['contract'], row.get('declarer'), row.get('declarer_tricks'),
              row['score_ns'], ' '.join(c for _, c in row['calls']), f"{row['seconds']}s", flush=True)
    if a.out:
        Path(a.out).write_text(''.join(json.dumps(r) + '\n' for r in rows))
    return 0


if __name__ == '__main__':
    sys.exit(main())
