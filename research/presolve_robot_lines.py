"""Presolve the robot table's play on every challenge deal, card by card.

For each of the 400 deals in data/solved_deals.json, the robot table is run at
all 16 board positions (dealer and vulnerability come from the board number,
and the robots bid differently on them). Identical lines are solved once. For
every decision of every distinct line, the Rust `line_values` binary scores
every legal card: N/S's tricks for the hand if that card is played and the
play is perfect after it. That's BBO's double dummy display, ready to ship,
and it shows exactly where the robots give tricks away.

Records go to research/data/robot_lines.jsonl, one per distinct line, appended
and fsynced as they finish. Rerunning skips lines already done, so a stopped
run just resumes. Slow lines are never skipped or timed out: that would bias
any summary towards easy deals.

Every record carries `robot_version`, a hash of the code that decides the
robots' play. A change to ai.py or gib.py changes the robots' lines, so rerun
after any such change: --out keeps one version's lines at a time.

Playing the boards is the slow part before any solving: about 40 seconds of
robot play a deal, half an hour for 200 deals on four workers. Each deal's
lines are saved as soon as its 16 boards are played (beside --out, in
`<out>.plan.jsonl`, not committed), so a stopped run replays only the deals
it hadn't reached, and a second run of the same robots replays nothing.

`--set ai.NAME=VALUE` (repeatable) runs the robots with a switch in ai.py or
gib.py changed, without editing the file; the switch goes into the robot
version (`<hash>+ai.NAME=VALUE`). `research/rule_play_check.py` uses it to
check one card play rule.

A line's values depend only on the deal and its cards, never on the code that
chose them. So every solved line also goes into a shared value cache
(research/data/robot_line_values.jsonl, committed), and a line found there,
from any robot version, is copied rather than solved again. A robot change
that alters a few dozen lines only solves those. The cache is tied to a hash
of the Rust solver's source (`solver_version`). When that source changes, the
run first re-solves a fixed sample of cached lines (`PROBES`) with the new
binary: if every value and every node count comes out the same, the new
solver is recorded as the same as the old one for second-highest
(research/data/robot_line_values_solvers.json) and the whole cache carries
over. That is what an edit to Belt's part of the solver looks like: the
highest-card code never runs on a second-highest line, so the search visits
the same nodes. Any difference and nothing is reused (`--no-carry` skips the
check and reuses nothing). A rewritten search visits other nodes, and a sample
is too little to trust it on: `--refresh-cache` solves every cached line again,
and if all their values are the same, puts the new solver's node counts and
times in the cache. A copied line is checked like a solved one (`check`).

Lines still to solve start slowest first, by the solve times stored for the
same deal and contract, so one slow deal doesn't run alone at the end while
the other workers sit idle.

    python research/presolve_robot_lines.py --deals 10       # first 10 deals
    python research/presolve_robot_lines.py                  # all 400
    python research/presolve_robot_lines.py --no-cache       # solve every line afresh
    python research/presolve_robot_lines.py --set ai.SOME_RULE=True --out on.jsonl
    python research/presolve_robot_lines.py --refresh-cache --workers 4   # after rewriting the solver

Build the binary first: `cargo build --release` in research/solver-rs/.
"""
from __future__ import annotations

import argparse
import ast
import datetime
import hashlib
import json
import multiprocessing
import os
import subprocess
import sys
import time
from pathlib import Path
from statistics import median
from typing import Dict, List, Optional, Sequence, Tuple

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import ai
import challenge
import gib
from bridge.solver.convert import card_to_index, cards_to_mask, index_to_text, mask_to_text
from game import DEALER_ROTATION, VUL_ROTATION
from research.dd_dataset import free_memory_gb

LINE_EXE = ROOT / 'research' / 'solver-rs' / 'target' / 'release' / (
    'line_values.exe' if os.name == 'nt' else 'line_values')
DEFAULT_OUT = ROOT / 'research' / 'data' / 'robot_lines.jsonl'
DEFAULT_CACHE = ROOT / 'research' / 'data' / 'robot_line_values.jsonl'
SOLVER_SOURCES = ROOT / 'research' / 'solver-rs' / 'src'

#: Files whose code decides what the robot table bids and plays.
ROBOT_SOURCES = ('ai.py', 'gib.py', 'game.py', 'card.py', 'challenge.py',
                 'bridge/trick.py', 'bridge/auction.py')

#: Memory per worker. Before the solver's table was capped, deal 197 (2NT by
#: South) grew one process to 8.9 GB and two at once swapped the machine
#: (2026-10-18). `MAX_TABLE_ENTRIES` in research/solver-rs/src/search.rs now
#: holds a table to 1 GB, 1.5 GB for the moment it doubles for the last time;
#: 34 of the 1,703 cached lines get that far.
GB_PER_WORKER = 1.6

BOARDS = 16


def _source_bytes(path: Path) -> bytes:
    # Line endings normalised: a Windows checkout (CRLF) and a Linux one hash alike.
    return path.read_bytes().replace(b'\r\n', b'\n')


def robot_version() -> str:
    digest = hashlib.sha256()
    for name in ROBOT_SOURCES:
        digest.update(name.encode())
        digest.update(_source_bytes(ROOT / name))
    return digest.hexdigest()[:12]


#: The modules whose switches --set may change.
SWITCH_MODULES = {'ai': ai, 'gib': gib}


def parse_sets(sets: Sequence[str]) -> Dict[str, object]:
    """`ai.NAME=VALUE` strings to {'ai.NAME': value}; the switch must exist."""
    out: Dict[str, object] = {}
    for item in sets:
        name, sep, raw = item.partition('=')
        module, _, attr = name.partition('.')
        if not sep or module not in SWITCH_MODULES or not attr:
            raise SystemExit(f"--set {item!r}: expected ai.NAME=VALUE or gib.NAME=VALUE")
        if not hasattr(SWITCH_MODULES[module], attr):
            raise SystemExit(f"--set {item!r}: {module}.py has no {attr}")
        try:
            value = ast.literal_eval(raw)
        except (ValueError, SyntaxError):
            raise SystemExit(f"--set {item!r}: {raw!r} is not a Python literal (True, 8, 'x')")
        out[name] = value
    return out


def apply_sets(sets: Dict[str, object]) -> None:
    """Set the switches in this process (every pool worker runs it too)."""
    for name, value in sets.items():
        module, _, attr = name.partition('.')
        setattr(SWITCH_MODULES[module], attr, value)


def version_with(sets: Dict[str, object]) -> str:
    """The robot version, with any switch changed by --set after a '+'."""
    base = robot_version()
    if not sets:
        return base
    return base + '+' + ','.join(f"{k}={sets[k]!r}" for k in sorted(sets))


#: Solver sources that are no part of line_values: the other binaries and the
#: tests. A change there can't change a value.
OTHER_SOURCES = {'main.rs', 'tests.rs', 'bin/pair_values.rs', 'bin/sampled_bench.rs'}


def solver_sources() -> List[Path]:
    """The .rs files line_values is built from."""
    return sorted(p for p in SOLVER_SOURCES.rglob('*.rs')
                  if p.relative_to(SOLVER_SOURCES).as_posix() not in OTHER_SOURCES)


def stale_binary() -> Optional[Path]:
    """The newest solver source file changed after line_values was built, if
    any. A stale binary solves with the old code while its results are
    recorded under the new source's hash, and the solver carry-over would
    accept it: its probes trivially match the old values."""
    built = LINE_EXE.stat().st_mtime
    # The .rs files only: cargo doesn't rewrite the binary when just Cargo.toml
    # is newer, so checking it would refuse even after a rebuild.
    newer = [p for p in solver_sources() if p.stat().st_mtime > built]
    return max(newer, key=lambda p: p.stat().st_mtime) if newer else None


def solver_version() -> str:
    """A hash of the Rust solver's source: the cache's values are only reused
    under the solver that computed them."""
    digest = hashlib.sha256()
    for path in solver_sources():
        digest.update(path.relative_to(SOLVER_SOURCES).as_posix().encode())
        digest.update(_source_bytes(path))
    return digest.hexdigest()[:12]


def text(card) -> str:
    return index_to_text(card_to_index(card))


def plan_path(out: Path) -> Path:
    """Where a run's played boards are saved, deal by deal: beside --out."""
    return out.with_name(out.stem + '.plan.jsonl')


def read_plans(paths: Sequence[Path]) -> List[dict]:
    """Every saved deal in these plan files, in file order."""
    return [r for path in paths for r in read_jsonl(path) if 'deal_id' in r and 'lines' in r]


def planned_deals(path: Path, version: str) -> Dict[int, List[dict]]:
    """Deals already played by these robots, with their lines."""
    return {r['deal_id']: r['lines'] for r in read_jsonl(path) if r.get('robot_version') == version}


def reusable_deals(records: Sequence[dict], version: str, current=None) -> Dict[int, Tuple[dict, bool]]:
    """Each deal these records can give this robot version, and whether it
    came from another version (True) through its fingerprint. A record of
    this version wins; another version's only if `current` (a
    play_fingerprint.Current, made before any robot ran) shows that nothing
    the deal ran has changed."""
    out: Dict[int, Tuple[dict, bool]] = {}
    for r in records:
        if r.get('robot_version') == version:
            out[r['deal_id']] = (r, False)
    if current is not None:
        for r in records:
            d = r['deal_id']
            if d not in out and r.get('fingerprint') and current.reusable(r['fingerprint']):
                out[d] = (r, True)
    return out


_RECORDER = None


def _plan_one(deal_id: int) -> Tuple[int, List[dict], Optional[dict], float]:
    """One deal's lines, the fingerprint of the code it ran, and its seconds."""
    global _RECORDER
    if _RECORDER is None:
        from research.play_fingerprint import Recorder
        _RECORDER = Recorder()   # after --set: its snapshot is of the switches as set
    _RECORDER.begin()
    started = time.perf_counter()
    try:
        lines = plan([deal_id])
    finally:
        fingerprint = _RECORDER.end()
    return deal_id, lines, fingerprint, round(time.perf_counter() - started, 1)


def plan_all(deal_ids: Sequence[int], path: Path, version: str, workers: int,
             sets: Dict[str, object], also: Sequence[Path] = (), current=None) -> Tuple[List[dict], dict]:
    """Every distinct line on these deals, playing only the deals no plan file
    holds for this robot version, or for another version whose fingerprint
    shows they can't have changed. A played or carried-over deal is saved to
    `path` as soon as it's known. Returns the lines in deal order and counts:
    'played', 'carried' (from another robot version), 'read'."""
    found_before = reusable_deals(read_plans([path, *also]), version, current)
    done: Dict[int, List[dict]] = {}
    counts = {'played': 0, 'carried': 0, 'read': 0}
    path.parent.mkdir(parents=True, exist_ok=True)
    end_with_newline(path)
    with path.open('a', encoding='utf-8') as sink:
        mine = planned_deals(path, version)
        for d in deal_ids:
            if d not in found_before:
                continue
            record, carried = found_before[d]
            done[d] = record['lines']
            counts['carried' if carried else 'read'] += 1
            if d not in mine:
                append_line(sink, {**record, 'robot_version': version})
    todo = [d for d in deal_ids if d not in done]
    if todo:
        pool = (multiprocessing.Pool(workers, initializer=apply_sets, initargs=(sets,))
                if workers > 1 and len(todo) > 1 else None)
        found = pool.imap_unordered(_plan_one, todo, chunksize=1) if pool else map(_plan_one, todo)
        started = time.perf_counter()
        try:
            with path.open('a', encoding='utf-8') as sink:
                for n, (deal_id, lines, fingerprint, seconds) in enumerate(found, 1):
                    record = {'robot_version': version, 'deal_id': deal_id, 'seconds': seconds,
                              'lines': lines}
                    if fingerprint is not None:
                        record['fingerprint'] = fingerprint
                    append_line(sink, record)
                    done[deal_id] = lines
                    counts['played'] += 1
                    if n % 10 == 0 or n == len(todo):
                        elapsed = time.perf_counter() - started
                        print(f"  played {n}/{len(todo)} deals, {elapsed / 60:.1f}m, "
                              f"eta {elapsed / n * (len(todo) - n) / 60:.1f}m", flush=True)
        finally:
            if pool is not None:
                pool.close()
                pool.join()
    return [line for d in deal_ids for line in done[d]], counts


def plan(deal_ids: Sequence[int]) -> List[dict]:
    """Every distinct robot line on these deals, with the boards that give it."""
    lines: Dict[str, dict] = {}
    for deal_id in deal_ids:
        hands = challenge.hands_for(deal_id)
        for board in range(1, BOARDS + 1):
            dealer = DEALER_ROTATION[(board - 1) % 4]
            vulnerability = VUL_ROTATION[(board - 1) % 16]
            table = challenge.robot_table(deal_id, dealer, vulnerability)
            contract = table['contract']
            if contract is None:
                continue
            plays = [text(card) for trick in table['tricks_log'] for _, card in trick['plays']]
            key = hashlib.sha256(json.dumps(
                [deal_id, contract['strain'], contract['leader'], plays]).encode()).hexdigest()[:16]
            line = lines.setdefault(key, {
                'key': key,
                'deal_id': deal_id,
                'contract': {k: contract[k] for k in ('level', 'strain', 'declarer', 'leader', 'side', 'doubled')},
                'ns_tricks': table['ns_tricks'],
                'hands': {seat: mask_to_text(cards_to_mask(cards)) for seat, cards in hands.items()},
                'plays': plays,
                'boards': [],
            })
            line['boards'].append({'board': board, 'dealer': dealer, 'vulnerability': vulnerability})
    return list(lines.values())


#: What a line's values depend on, and all the cache keeps beside them.
POSITION = ('deal_id', 'hands', 'plays')
VALUES = ('decisions', 'seconds', 'nodes', 'table_entries')


def same_position(line: dict, cached: dict) -> bool:
    return (all(line[k] == cached[k] for k in POSITION)
            and line['contract']['strain'] == cached['strain']
            and line['contract']['leader'] == cached['leader'])


def read_jsonl(path: Path) -> List[dict]:
    records = []
    if path.exists():
        for raw in path.read_text(encoding='utf-8').splitlines():
            try:
                records.append(json.loads(raw))
            except json.JSONDecodeError:
                continue   # a line cut off by a hard kill
    return records


def solvers_path(cache_path: Path) -> Path:
    """Which solver versions give the same second-highest values: beside the cache."""
    return cache_path.with_name(cache_path.stem + '_solvers.json')


def read_solvers(cache_path: Path) -> Dict[str, dict]:
    path = solvers_path(cache_path)
    return json.loads(path.read_text(encoding='utf-8')) if path.exists() else {}


def same_solvers(cache_path: Path, solver: str) -> set:
    """`solver` and every version recorded as giving the same values."""
    links = read_solvers(cache_path)

    def root(version: str) -> str:
        seen = set()
        while version in links and version not in seen:
            seen.add(version)
            version = links[version]['same_as']
        return version

    mine = root(solver)
    return {solver, mine} | {v for v in links if root(v) == mine}


def load_cache(path: Path, solver: str) -> Dict[str, dict]:
    """The cache's lines solved by this solver, or one recorded as the same, by key."""
    versions = same_solvers(path, solver)
    return {r['key']: r for r in read_jsonl(path) if r.get('solver_version') in versions}


#: Cached lines the solver check re-solves: this many, notrump and suit
#: contracts alike, each between these solve times (seconds), so the check
#: takes a minute or two and still searches real positions.
PROBES = 16
PROBE_SECONDS = (1.0, 30.0)
#: A probe more than this many times slower than its stored solve counts as changed.
PROBE_SLOWER = 4


def probe_lines(entries: Sequence[dict], count: int = PROBES) -> List[dict]:
    """A fixed sample of cache entries: the same ones every run, by key."""
    low, high = PROBE_SECONDS
    fit = sorted((e for e in entries if low <= e['seconds'] <= high), key=lambda e: e['key'])
    nt = [e for e in fit if e['strain'] == 'NT']
    suit = [e for e in fit if e['strain'] != 'NT']
    half = count // 2
    picked = nt[:half] + suit[:count - min(half, len(nt))]
    return picked[:count]


def line_values(line: dict, contract: dict, timeout: Optional[float] = None) -> dict:
    """What the binary says of one line; `contract` has its strain and leader."""
    payload = {'hands': line['hands'], 'strain': contract['strain'],
               'leader': contract['leader'], 'plays': line['plays']}
    proc = subprocess.run([str(LINE_EXE)], input=json.dumps(payload), capture_output=True,
                          text=True, timeout=timeout)
    if proc.returncode != 0:
        raise RuntimeError(f"line_values failed on deal {line['deal_id']}: {proc.stderr.strip()}")
    return json.loads(proc.stdout)


def resolve_values(entry: dict) -> dict:
    """line_values on a cache entry: its decisions and nodes, nothing checked."""
    # The same search takes about the same time: far slower already means it
    # searches differently, so the check stops there rather than wait.
    try:
        out = line_values(entry, entry, timeout=PROBE_SLOWER * entry['seconds'] + 30)
    except subprocess.TimeoutExpired:
        return {'key': entry['key'], 'decisions': None, 'nodes': None}
    return {'key': entry['key'], 'decisions': out['decisions'], 'nodes': out['nodes']}


def solve_again(entry: dict) -> dict:
    """A cache entry as this solver has it, however long that takes."""
    out = line_values(entry, entry)
    return {**entry, **{k: out[k] for k in VALUES}, 'solver_version': solver_version()}


def carry_over(cache_path: Path, solver: str, workers: int, run=None) -> bool:
    """With a new solver source and a cache from an older one: re-solve the
    probe lines and, if values and node counts all match, record the new
    solver as the same as the old. True when the cache can be used."""
    entries = read_jsonl(cache_path)
    versions = same_solvers(cache_path, solver)
    if any(e.get('solver_version') in versions for e in entries):
        return True
    by_version: Dict[str, List[dict]] = {}
    for e in entries:
        by_version.setdefault(e.get('solver_version'), []).append(e)
    if not by_version:
        return True
    old = max(by_version, key=lambda v: len(by_version[v]))
    probes = probe_lines(by_version[old])
    if not probes:
        print(f"solver {solver} is new and the cache has no line to check it on: nothing reused")
        return False
    print(f"solver {solver} is new: re-solving {len(probes)} cached lines from {old} to see "
          f"if second-highest values changed", flush=True)
    run = run or resolve_values
    if workers > 1:
        with multiprocessing.Pool(min(workers, len(probes))) as pool:
            fresh = pool.map(run, probes, chunksize=1)
    else:
        fresh = [run(e) for e in probes]
    differ = [e['key'] for e, f in zip(probes, fresh)
              if f['decisions'] != e['decisions'] or f['nodes'] != e['nodes']]
    if differ:
        print(f"  {len(differ)} of {len(probes)} differ ({', '.join(differ[:5])}): the solver changed "
              f"second-highest play, nothing in the cache is reused")
        if all(f['decisions'] in (e['decisions'], None) for e, f in zip(probes, fresh)):
            print("  (no value differs, only the search: --refresh-cache solves every cached line "
                  "again and keeps them if all their values are the same)")
        return False
    links = read_solvers(cache_path)
    links[solver] = {'same_as': old, 'probes': len(probes),
                     'checked': datetime.date.today().isoformat()}
    solvers_path(cache_path).write_text(json.dumps(links, indent=2, sort_keys=True) + '\n',
                                        encoding='utf-8')
    print(f"  all {len(probes)} identical, values and nodes: {solver} recorded as the same as "
          f"{old} in {solvers_path(cache_path).name}; {len(by_version[old])} cached lines carry over")
    return True


def refresh_path(cache_path: Path) -> Path:
    """The lines a refresh has solved so far: beside the cache, not committed."""
    return cache_path.with_name(cache_path.stem + '.refresh.jsonl')


def refresh_cache(cache_path: Path, solver: str, workers: int) -> int:
    """Solve every cached line again. If each comes out with the same values,
    the cache takes this solver's node counts and times, and the versions it
    came from are recorded as the same. If one doesn't, nothing is written and
    the return value is 1. Each line is saved as it finishes, so a stopped
    refresh resumes."""
    entries = read_jsonl(cache_path)
    saved = refresh_path(cache_path)
    end_with_newline(saved)
    fresh = {r['key']: r for r in read_jsonl(saved) if r['solver_version'] == solver}
    # Slowest first, so no slow line is left to run alone at the end.
    todo = sorted((e for e in entries if e['key'] not in fresh), key=lambda e: -e['seconds'])
    print(f"{len(entries)} cached lines: {len(fresh)} already solved again by solver {solver}, "
          f"{len(todo)} to solve, {workers} worker(s)", flush=True)
    started = time.perf_counter()
    pool = multiprocessing.Pool(workers) if workers > 1 and len(todo) > 1 else None
    results = pool.imap_unordered(solve_again, todo, chunksize=1) if pool else map(solve_again, todo)
    before = {e['key']: e['decisions'] for e in entries}
    try:
        with saved.open('a', encoding='utf-8') as sink:
            for n, entry in enumerate(results, 1):
                append_line(sink, entry)
                fresh[entry['key']] = entry
                if entry['decisions'] != before[entry['key']]:
                    print(f"  line {entry['key']} (deal {entry['deal_id']}) has other values", flush=True)
                if n % 50 == 0 or n == len(todo):
                    print(f"  {n}/{len(todo)} solved, {(time.perf_counter() - started) / 60:.1f}m", flush=True)
    finally:
        if pool is not None:
            pool.close()
            pool.join()
    differ = [e['key'] for e in entries if fresh[e['key']]['decisions'] != e['decisions']]
    if differ:
        print(f"{len(differ)} of {len(entries)} lines have other values ({', '.join(differ[:5])}): "
              f"the cache is left as it was, and {saved.name} has the new ones")
        return 1
    links = read_solvers(cache_path)
    links.pop(solver, None)
    for old in {e['solver_version'] for e in entries} - {solver}:
        links[old] = {'same_as': solver, 'lines': len(entries),
                      'checked': datetime.date.today().isoformat()}
    solvers_path(cache_path).write_text(json.dumps(links, indent=2, sort_keys=True) + '\n',
                                        encoding='utf-8')
    written = cache_path.with_name(cache_path.name + '.new')
    written.write_text(''.join(json.dumps(fresh[e['key']]) + '\n' for e in entries), encoding='utf-8')
    written.replace(cache_path)
    saved.unlink(missing_ok=True)
    print(f"all {len(entries)} lines have the same values: the cache is solver {solver}'s now")
    return 0


def cache_entry(record: dict, solver: str) -> dict:
    return {'key': record['key'], **{k: record[k] for k in POSITION},
            'strain': record['contract']['strain'], 'leader': record['contract']['leader'],
            **{k: record[k] for k in VALUES}, 'solver_version': solver}


def append_line(handle, record: dict) -> None:
    # One write per line, so two runs sharing the cache don't interleave mid-line.
    handle.write(json.dumps(record) + '\n')
    handle.flush()
    os.fsync(handle.fileno())


def end_with_newline(path: Path) -> None:
    if path.exists() and path.stat().st_size and not path.read_bytes().endswith(b'\n'):
        with path.open('ab') as handle:
            handle.write(b'\n')


def estimate(line: dict, timings: Dict[Tuple, float]) -> float:
    """Expected solve time: the slowest stored line with the same deal and
    contract, else the same deal; a deal never solved counts as slowest."""
    c = line['contract']
    for k in ((line['deal_id'], c['strain'], c['leader']), (line['deal_id'],)):
        if k in timings:
            return timings[k]
    return float('inf')


def timings_from(records) -> Dict[Tuple, float]:
    out: Dict[Tuple, float] = {}
    for r in records:
        strain = r['strain'] if 'strain' in r else r['contract']['strain']
        leader = r['leader'] if 'leader' in r else r['contract']['leader']
        for k in ((r['deal_id'], strain, leader), (r['deal_id'],)):
            out[k] = max(out.get(k, 0.0), r['seconds'])
    return out


def solve(line: dict) -> dict:
    """Run line_values on one line and check what comes back."""
    out = line_values(line, line['contract'])
    check(line, out['decisions'])
    return {**line, 'decisions': out['decisions'], 'seconds': out['seconds'],
            'nodes': out['nodes'], 'table_entries': out['table_entries'],
            'robot_version': robot_version(), 'solver_version': solver_version()}


def reuse(line: dict, cached: dict, version: str, solver: str) -> dict:
    """A line already solved, under another robot version or another run."""
    record = {**line, **{k: cached[k] for k in VALUES}, 'reused': True,
              'robot_version': version, 'solver_version': solver}
    check(line, record['decisions'])
    return record


def check(line: dict, decisions: List[dict]) -> None:
    """Values must chain: the card played at one decision is worth exactly the
    best available at the next, and the last card played is worth what the
    robots actually took. A break means a bug in the solver or this wiring."""
    def best(decision: dict) -> int:
        values = [v for _, v in decision['values']]
        return max(values) if decision['seat'] in ('North', 'South') else min(values)

    def played_value(decision: dict) -> int:
        return dict(decision['values'])[decision['played']]

    if len(decisions) != len(line['plays']):
        raise AssertionError(f"deal {line['deal_id']}: {len(decisions)} decisions for {len(line['plays'])} plays")
    for i in range(len(decisions) - 1):
        if played_value(decisions[i]) != best(decisions[i + 1]):
            raise AssertionError(f"deal {line['deal_id']} line {line['key']}: value chain breaks at card {i + 1}")
    if played_value(decisions[-1]) != line['ns_tricks']:
        raise AssertionError(f"deal {line['deal_id']} line {line['key']}: last card worth "
                             f"{played_value(decisions[-1])}, robots took {line['ns_tricks']}")


def completed(records: List[dict], version: str) -> set:
    return {r['key'] for r in records if r.get('robot_version') == version}


def safe_workers() -> int:
    by_cpu = max(1, (os.cpu_count() or 2) - 2)
    free = free_memory_gb()
    if free is None:
        return 1
    return max(1, min(by_cpu, int(free * 0.8 / GB_PER_WORKER)))


def adopt(paths: Sequence[Path], cache_path: Path) -> int:
    solver = solver_version()
    cache = load_cache(cache_path, solver)
    added = 0
    cache_path.parent.mkdir(parents=True, exist_ok=True)
    end_with_newline(cache_path)
    with cache_path.open('a', encoding='utf-8') as store:
        for path in paths:
            for record in read_jsonl(path):
                if record.get('solver_version', solver) != solver or record['key'] in cache:
                    continue
                check(record, record['decisions'])
                entry = cache_entry(record, solver)
                append_line(store, entry)
                cache[record['key']] = entry
                added += 1
    print(f"{added} lines added; the cache holds {len(cache)} under solver {solver}")
    return 0


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('--deals', type=int, default=None, help="first N deals (default: all)")
    parser.add_argument('--out', type=Path, default=DEFAULT_OUT)
    parser.add_argument('--workers', type=int, default=None, help="default: what free memory allows")
    parser.add_argument('--cache', type=Path, default=DEFAULT_CACHE,
                        help="solved values shared across robot versions (read, and appended to)")
    parser.add_argument('--no-cache', action='store_true',
                        help="solve every line afresh: no values copied from the cache or added to it "
                             "(its solve times still order the work)")
    parser.add_argument('--adopt', type=Path, nargs='+', default=None, metavar='JSONL',
                        help="add the lines in these presolve outputs to the cache, then stop. Lines "
                             "written before the cache existed carry no solver version and are taken "
                             "as this solver's (the solver hasn't changed since 2026-10-22)")
    parser.add_argument('--also-read', type=Path, nargs='+', default=(), metavar='JSONL',
                        help="more value caches to copy from, never written to (a rule check keeps "
                             "its own solves apart from the committed cache this way)")
    parser.add_argument('--no-carry', action='store_true',
                        help="with a new solver source, don't re-solve cached lines to check that "
                             "second-highest values are unchanged: reuse nothing")
    parser.add_argument('--refresh-cache', action='store_true',
                        help="after rewriting the solver: solve every cached line again, then stop. If "
                             "all their values are the same, the cache is kept, with the new solver's "
                             "node counts and times; if any differs it is left alone")
    parser.add_argument('--set', dest='sets', action='append', default=[], metavar='MODULE.NAME=VALUE',
                        help="run the robots with a switch in ai.py or gib.py changed (repeatable)")
    parser.add_argument('--shard', default=None, metavar='K/N',
                        help="play only every Nth deal from the Kth (0-based), to split the boards "
                             "across machines; with --plan-only on the helpers")
    parser.add_argument('--plan-only', action='store_true',
                        help="play the boards and save them, then stop: nothing solved")
    parser.add_argument('--plans-from', type=Path, nargs='+', default=(), metavar='PLAN_JSONL',
                        help="other runs' played boards (a helper machine's .plan.jsonl, an earlier "
                             "robot version's) to take deals from: this version's as they are, "
                             "another version's where the deal's fingerprint matches")
    parser.add_argument('--no-fingerprint', action='store_true',
                        help="take no deal from another robot version, whatever its fingerprint")
    args = parser.parse_args(argv)

    if args.adopt:
        return adopt(args.adopt, args.cache)

    if not args.plan_only and not LINE_EXE.exists():
        print(f"{LINE_EXE} is missing: run `cargo build --release` in research/solver-rs/")
        return 1
    stale = stale_binary()
    if stale:
        print(f"{LINE_EXE} is older than {stale}: run `cargo build --release` "
              "in research/solver-rs/ (a stale binary would record old values under the new solver)")
        return 1
    if args.refresh_cache:
        return refresh_cache(args.cache, solver_version(), args.workers or safe_workers())

    sets = parse_sets(args.sets)
    apply_sets(sets)
    deal_ids = challenge.deal_ids()[:args.deals] if args.deals else challenge.deal_ids()
    if args.shard:
        k, _, n = args.shard.partition('/')
        k, n = int(k), int(n)
        if not 0 <= k < n:
            raise SystemExit(f"--shard {args.shard}: expected K/N with 0 <= K < N")
        deal_ids = deal_ids[k::n]
    version = version_with(sets)
    started = time.perf_counter()
    # Playing is pure Python, a few hundred MB a process: one worker a core.
    # Solving needs memory (GB_PER_WORKER), so it may use fewer.
    play_workers = args.workers or os.cpu_count() or 1
    workers = args.workers or safe_workers()
    current = None
    if not args.no_fingerprint:
        from research.play_fingerprint import Current
        current = Current()   # before any robot runs here
    plan_file = plan_path(args.out)
    lines, counts = plan_all(deal_ids, plan_file, version, play_workers, sets,
                             also=args.plans_from, current=current)
    print(f"{len(deal_ids)} deals: played {counts['played']}, read {counts['read']} for this robot "
          f"version, {counts['carried']} carried over from another (nothing they ran changed); "
          f"{time.perf_counter() - started:.0f}s, {play_workers} worker(s)", flush=True)
    if args.plan_only:
        return 0
    previous = read_jsonl(args.out)
    done = completed(previous, version)
    todo = [line for line in lines if line['key'] not in done]
    solver = solver_version()
    stored: Dict[str, dict] = {}
    for path in [p for p in (*args.also_read, args.cache)]:
        if not args.no_cache and not args.no_carry and todo:
            carry_over(path, solver, workers)
        stored.update(load_cache(path, solver))
    cache = {} if args.no_cache else stored
    hits = [line for line in todo if line['key'] in cache and same_position(line, cache[line['key']])]
    hit_keys = {line['key'] for line in hits}
    todo = [line for line in todo if line['key'] not in hit_keys]
    timings = timings_from(list(stored.values()) + previous)   # times only, even with --no-cache
    todo.sort(key=lambda line: -estimate(line, timings))
    print(f"{len(deal_ids)} deals, {len(lines)} distinct robot lines, "
          f"{len(lines) - len(todo) - len(hits)} already done, {len(hits)} copied from the cache, "
          f"{len(todo)} to solve, {workers} worker(s), robot version {version}, "
          f"solver {solver}", flush=True)

    args.out.parent.mkdir(parents=True, exist_ok=True)
    end_with_newline(args.out)
    with args.out.open('a', encoding='utf-8') as sink:
        for line in hits:
            append_line(sink, reuse(line, cache[line['key']], version, solver))
    if not todo:
        return 0
    if not args.no_cache:
        args.cache.parent.mkdir(parents=True, exist_ok=True)
        end_with_newline(args.cache)

    started = time.perf_counter()
    pool = multiprocessing.Pool(workers) if workers > 1 else None
    # Lines are handed out in list order (slowest first); results come back as they finish.
    results = pool.imap_unordered(solve, todo, chunksize=1) if pool else map(solve, todo)
    try:
        with args.out.open('a', encoding='utf-8') as sink:
            for n, record in enumerate(results, 1):
                record['robot_version'] = version
                append_line(sink, record)
                if not args.no_cache:
                    with args.cache.open('a', encoding='utf-8') as store:
                        append_line(store, cache_entry(record, solver))
                elapsed = time.perf_counter() - started
                c = record['contract']
                print(f"[{n}/{len(todo)}] deal {record['deal_id']:>3} {c['level']}{c['strain']:<2} by "
                      f"{c['declarer']:<5} {record['seconds']:7.1f}s  elapsed {elapsed / 60:5.1f}m  "
                      f"eta {elapsed / n * (len(todo) - n) / 60:6.1f}m", flush=True)
    finally:
        if pool is not None:
            pool.close()
            pool.join()
    return 0


if __name__ == '__main__':
    sys.exit(main())
