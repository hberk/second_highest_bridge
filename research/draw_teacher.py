"""Teach declarer's trump draw from a look-ahead: the data for a learned rule.

`ai._draw_plan` decides from the trump suit alone. A look-ahead over the
robots' own sampled layouts (research/draw_lookahead.py) picks better, but
takes seconds to minutes a decision at tricks 2-5, far beyond a phone. So it
is run here, offline, as a teacher, on fresh deals:

    gen    play fresh boards with the robots; at every lead where declarer
           or dummy leads a trump and would lead another card with
           `_draw_plan` off, keep the position, the trump and that card
    teach  solve each kept position's sampled layouts for the two cards
           (pair_values, clipped), and the real deal for both (exact)

    python research/draw_teacher.py gen --seeds 0:2000 --out draws.pkl
    python research/draw_teacher.py teach --in draws.pkl --out taught.pkl --workers 4

Needs `pair_values` (`cargo build --release` in research/solver-rs).
"""
from __future__ import annotations

import argparse
import pickle
import random
import select
import subprocess
import sys
import time
import json
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import ai  # noqa: E402
import challenge  # noqa: E402
from card import deal  # noqa: E402
from game import DEALER_ROTATION, VUL_ROTATION, PARTNERSHIP  # noqa: E402

EXE = ROOT / 'research' / 'solver-rs' / 'target' / 'release' / 'pair_values'


def _text(c) -> str:
    return f"{c.rank}{c.suit}"


# ── gen ──────────────────────────────────────────────────────────────────────

def _play_board(seed: int) -> list:
    random.seed(1_000_000 + seed)
    hands = deal()
    board = seed % 16 + 1
    dealer = DEALER_ROTATION[(board - 1) % 4]
    vul = VUL_ROTATION[(board - 1) % 16]
    found = []
    real_hands_for = challenge.hands_for
    real_play = challenge.ai_play
    state = {'contract': None}

    def play(seat, hand, trick, trump, played, visible=None, history=None, shown=None):
        card = real_play(seat, hand, trick, trump, played, visible=visible,
                         history=history, shown=shown)
        if (not trick and trump and card.suit == trump and history is not None
                and visible and ai.PARTNERS[seat] in visible and 9 <= len(hand) <= 12):
            keep = ai._draw_plan
            ai._draw_plan = lambda *a, **k: None
            try:
                alt = real_play(seat, hand, trick, trump, played, visible=visible,
                                history=history, shown=shown)
            finally:
                ai._draw_plan = keep
            if alt != card:
                found.append({'seed': seed, 'seat': seat, 'hand': list(hand), 'trump': trump,
                              'played': list(played),
                              'visible': {s: list(cs) for s, cs in visible.items()},
                              'history': [list(t) for t in history], 'shown': shown,
                              'card': card, 'alt': alt, 'trick': 14 - len(hand)})
        return card

    challenge.hands_for = lambda deal_id, ruleset=None: {s: list(c) for s, c in hands.items()}
    challenge.ai_play = play
    try:
        table = challenge.robot_table(seed, dealer, vul)
    finally:
        challenge.hands_for = real_hands_for
        challenge.ai_play = real_play
    for f in found:
        f['hands'] = {s: list(c) for s, c in hands.items()}
        f['contract'] = table['contract']
    return found


def gen(args) -> None:
    lo, hi = (int(x) for x in args.seeds.split(':'))
    out = []
    started = time.perf_counter()
    with ProcessPoolExecutor(args.workers) as ex:
        for i, found in enumerate(ex.map(_play_board, range(lo, hi), chunksize=4)):
            out.extend(found)
            if i % 200 == 199:
                print(f"{i + 1} boards, {len(out)} draws, {time.perf_counter() - started:.0f} s",
                      flush=True)
    pickle.dump(out, open(args.out, 'wb'))
    print(f"{hi - lo} boards: {len(out)} draw decisions -> {args.out}")


# ── teach ────────────────────────────────────────────────────────────────────

_PROC = None
TIMEOUT = 120.0


def _ask(payload: dict, deadline: float):
    """pair_values' answer, or None past the deadline (the process is
    restarted)."""
    global _PROC
    if _PROC is None:
        _PROC = subprocess.Popen([str(EXE)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    _PROC.stdin.write(json.dumps(payload) + '\n')
    _PROC.stdin.flush()
    left = deadline - time.perf_counter()
    ready, _, _ = select.select([_PROC.stdout], [], [], max(0.0, left))
    if not ready:
        _PROC.kill()
        _PROC.wait()
        _PROC = None
        return None
    got = json.loads(_PROC.stdout.readline())
    if 'error' in got:
        raise RuntimeError(got['error'])
    return dict(got['values'])


class _Late(Exception):
    pass


def _teach_one(rec: dict) -> dict:
    card, alt = rec['card'], rec['alt']
    start = time.perf_counter()
    deadline = start + TIMEOUT

    def solver(hands, trick, leader, trump, legal):
        values = _ask({'hands': {s: ' '.join(_text(c) for c in cs) for s, cs in hands.items()},
                       'strain': trump or 'NT', 'leader': leader, 'trick': [],
                       'candidates': [_text(c) for c in legal], 'clip': True}, deadline)
        if values is None:
            raise _Late
        return {c: values[_text(c)] for c in legal}

    out = {k: rec[k] for k in ('seed', 'seat', 'trick', 'trump')}
    out['card'], out['alt'] = _text(card), _text(alt)
    try:
        totals = ai._sampled_totals(rec['seat'], rec['hand'], [], rec['trump'], rec['played'],
                                    rec['visible'], rec['history'], [card, alt], rec['shown'],
                                    solver=solver)
        out['totals'] = None if totals is None else [totals[card], totals[alt]]
    except _Late:
        out['totals'] = 'late'
    out['seconds'] = time.perf_counter() - start
    # The real deal, both cards exact: what each is worth (no deadline).
    gone = set(rec['played'])
    real = {s: [c for c in cs if c not in gone] for s, cs in rec['hands'].items()}
    values = _ask({'hands': {s: ' '.join(_text(c) for c in cs) for s, cs in real.items()},
                   'strain': rec['trump'], 'leader': rec['seat'], 'trick': [],
                   'candidates': [_text(card), _text(alt)], 'clip': False},
                  time.perf_counter() + 3600)
    sign = 1 if PARTNERSHIP[rec['seat']] == 'N/S' else -1
    out['real'] = [sign * values[_text(card)], sign * values[_text(alt)]]
    return out


def teach(args) -> None:
    recs = pickle.load(open(args.inp, 'rb'))
    if args.limit:
        recs = recs[:args.limit]
    done = []
    started = time.perf_counter()
    with ProcessPoolExecutor(args.workers) as ex:
        for i, r in enumerate(ex.map(_teach_one, recs, chunksize=1)):
            done.append(r)
            if i % 50 == 49:
                pickle.dump(done, open(args.out, 'wb'))
                print(f"{i + 1}/{len(recs)} taught, {time.perf_counter() - started:.0f} s", flush=True)
    pickle.dump(done, open(args.out, 'wb'))
    late = sum(1 for r in done if r['totals'] == 'late')
    print(f"{len(done)} taught ({late} past {TIMEOUT:.0f} s) -> {args.out}")


def main() -> None:
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest='cmd', required=True)
    g = sub.add_parser('gen')
    g.add_argument('--seeds', default='0:2000')
    g.add_argument('--workers', type=int, default=4)
    g.add_argument('--out', required=True)
    t = sub.add_parser('teach')
    t.add_argument('--in', dest='inp', required=True)
    t.add_argument('--out', required=True)
    t.add_argument('--workers', type=int, default=4)
    t.add_argument('--limit', type=int, default=0)
    args = ap.parse_args()
    if args.cmd == 'gen':
        from research.sampled_solver import use_rust_if_built
        use_rust_if_built()
        gen(args)
    else:
        teach(args)


if __name__ == '__main__':
    main()
