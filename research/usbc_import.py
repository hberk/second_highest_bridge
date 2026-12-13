"""Import USBC BBO vugraph deals (lovebridge CSVs) into one JSONL of deals.

The CSVs come from https://github.com/ureshvahalia/bridge_deals_db (results
of BBO Vugraph, USBC and a few other US events, 2021-2025). Each row is one
table of one board; a deal usually appears twice (open and closed room).

    python research/usbc_import.py research/data/usbc_deals.jsonl.gz CSV...

One line per deal (same cards, dealer and vulnerability), with every
distinct table played on it:

    {"id": "usbc-0001", "event": ..., "match": ..., "board": 3,
     "dealer": "S", "vul": "E/W",
     "hands": {"N": {"S": "JT932", "H": "8", "D": "942", "C": "A985"}, ...},
     "tables": [{"room": "o", "calls": ["1C", "1H", ...], "alerts": {"3": "4+ card lr+"},
                 "contract": "4H", "declarer": "W", "tricks": 11, "lead": "SJ",
                 "play": ["SJ", ...], "ns_score": -650}, ...]}

Calls use the app's spelling (Pass, X, XX, 1NT). A row whose cards do not
make 52 different cards, or whose auction is not legal, is dropped and
counted. Two rows of one deal with the same auction, contract, result and
play are one table (the same file uploaded twice, or a vugraph repeat).
"""
from __future__ import annotations

import csv
import gzip
import json
import re
import sys
from collections import Counter

SEATS = 'NESW'
VUL = {'Z': 'None', 'N': 'N/S', 'E': 'E/W', 'B': 'Both'}
RANKS = 'AKQJT98765432'


def parse_hands(text: str) -> dict | None:
    """'S:s.h.d.c s.h.d.c s.h.d.c' (clockwise from the named seat; the
    fourth hand is left out) -> {seat: {suit: ranks}}, or None if bad."""
    m = re.fullmatch(r'([NESW]):(.*)', text.strip())
    if not m:
        return None
    first, rest = m.group(1), m.group(2).split()
    if len(rest) not in (3, 4):
        return None
    hands, seen = {}, set()
    start = SEATS.index(first)
    for i, h in enumerate(rest):
        suits = h.split('.')
        if len(suits) != 4:
            return None
        seat = SEATS[(start + i) % 4]
        hands[seat] = {}
        for s, ranks in zip('SHDC', suits):
            ranks = ranks.upper().replace('10', 'T')
            if any(r not in RANKS for r in ranks):
                return None
            hands[seat][s] = ''.join(sorted(ranks, key=RANKS.index))
            seen.update(s + r for r in ranks)
    if len(rest) == 3:
        seat = SEATS[(start + 3) % 4]
        hands[seat] = {s: ''.join(r for r in RANKS if s + r not in seen) for s in 'SHDC'}
        seen.update(s + r for s in 'SHDC' for r in hands[seat][s])
    if len(seen) != 52 or any(sum(map(len, hands[x].values())) != 13 for x in SEATS):
        return None
    return {x: hands[x] for x in SEATS}


def app_call(tok: str) -> str | None:
    tok = tok.strip().upper()
    if tok in ('P', 'PASS'):
        return 'Pass'
    if tok in ('X', 'D', 'DBL'):
        return 'X'
    if tok in ('XX', 'R', 'RDBL'):
        return 'XX'
    m = re.fullmatch(r'([1-7])(C|D|H|S|N|NT)', tok)
    if not m:
        return None
    return m.group(1) + ('NT' if m.group(2) in ('N', 'NT') else m.group(2))


def legal(calls: list[str], dealer: str) -> bool:
    """Bids rise, X only of an opponent's undoubled bid, XX only of an
    opponent's X, and the auction ends with three passes after a bid (or four
    passes)."""
    order = ['C', 'D', 'H', 'S', 'NT']
    last, last_by, dbl = -1, None, 0
    seat = SEATS.index(dealer)
    for c in calls:
        side = seat % 2
        if c == 'X':
            if last < 0 or dbl or last_by == side:
                return False
            dbl = 1
        elif c == 'XX':
            if dbl != 1 or last_by != side:
                return False
            dbl = 2
        elif c != 'Pass':
            v = (int(c[0]) - 1) * 5 + order.index(c[1:])
            if v <= last:
                return False
            last, last_by, dbl = v, side, 0
        seat = (seat + 1) % 4
    if calls == ['Pass'] * 4:
        return True
    return len(calls) >= 4 and calls[-3:] == ['Pass'] * 3 and last >= 0


def parse_alerts(text: str) -> dict:
    """'- (1) 2N: 4+ card lr+\\n- (2) 2D: 1 major' -> {call index: text}.
    The numbers count alerted calls, not calls, so they are matched to the
    auction by the call written beside them, in order."""
    out = []
    for line in (text or '').splitlines():
        m = re.match(r'\s*-\s*\((\d+)\)\s*([^:]*):\s*(.*)', line)
        if m:
            out.append((app_call(m.group(2)) or m.group(2).strip(), m.group(3).strip()))
    return out


def place_alerts(calls: list[str], alerts: list) -> dict:
    res, i = {}, 0
    for call, text in alerts:
        while i < len(calls) and calls[i] != call:
            i += 1
        if i == len(calls):
            break
        res[str(i)] = text
        i += 1
    return res


def main(out: str, paths: list[str]) -> None:
    deals: dict = {}
    drop = Counter()
    rows = 0
    for path in sorted(paths):
        with open(path, encoding='utf-8', errors='replace', newline='') as f:
            for r in csv.DictReader(f):
                rows += 1
                hands = parse_hands(r.get('Hands', ''))
                dealer = r.get('Dealer', '').strip().upper()
                vul = VUL.get(r.get('Vulnerability', '').strip().upper())
                if hands is None:
                    drop['bad hands'] += 1
                    continue
                if dealer not in SEATS or vul is None:
                    drop['bad dealer/vul'] += 1
                    continue
                calls = [app_call(t) for t in r.get('Auction', '').split('-') if t.strip()]
                if not calls or None in calls or not legal(calls, dealer):
                    drop['bad auction'] += 1
                    continue
                key = (json.dumps(hands, sort_keys=True), dealer, vul)
                d = deals.get(key)
                if d is None:
                    try:
                        board = int(r.get('DealNum') or 0)
                    except ValueError:
                        board = 0
                    d = deals[key] = dict(event=r.get('EventName', '').strip(),
                                          match=r.get('MatchName', '').strip(),
                                          date=r.get('MatchDate', '').strip(),
                                          scoring=r.get('ScoringForm', '').strip(),
                                          board=board, dealer=dealer, vul=vul,
                                          hands=hands, tables=[])
                try:
                    tricks = int(r['TricksMade']) if r.get('TricksMade', '').strip() else None
                except ValueError:
                    tricks = None
                try:
                    score = int(float(r['RawScoreNS'])) if r.get('RawScoreNS', '').strip() else None
                except ValueError:
                    score = None
                contract = r.get('Contract', '').strip().upper()
                table = dict(room=r.get('TableID', '').strip(), calls=calls,
                             alerts=place_alerts(calls, parse_alerts(r.get('BiddingMD', ''))),
                             contract=contract.replace('N', 'NT') if contract else 'Pass',
                             declarer=r.get('Declarer', '').strip().upper() or None,
                             tricks=tricks, lead=r.get('Lead', '').strip().upper() or None,
                             play=[c.upper() for c in r.get('Play', '').split('_') if c.strip()],
                             ns_score=score)
                sig = (tuple(calls), table['contract'], table['declarer'], tricks, tuple(table['play']))
                if any((tuple(t['calls']), t['contract'], t['declarer'], t['tricks'], tuple(t['play'])) == sig
                       for t in d['tables']):
                    drop['duplicate table'] += 1
                    continue
                d['tables'].append(table)
    opener = gzip.open if out.endswith('.gz') else open
    with opener(out, 'wt', encoding='utf-8') as f:
        for i, d in enumerate(deals.values(), 1):
            f.write(json.dumps(dict(id=f'usbc-{i:05d}', **d)) + '\n')
    tables = sum(len(d['tables']) for d in deals.values())
    print(f'{len(paths)} files, {rows} rows -> {len(deals)} deals, {tables} tables')
    print('per deal:', dict(sorted(Counter(len(d['tables']) for d in deals.values()).items())))
    print('dropped:', dict(drop))
    print('events:', dict(Counter(d['event'] for d in deals.values()).most_common()))


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2:])
