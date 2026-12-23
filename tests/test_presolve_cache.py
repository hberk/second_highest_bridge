"""The presolve's value cache and its slowest-first order.

A robot line's values depend only on the deal and its cards, so
`presolve_robot_lines.py` copies a line it finds in the cache instead of
solving it. These tests run the script's main() with the planner and the
solver replaced: a cached line is copied and never solved, a line that isn't
cached is solved and goes into the cache, lines start slowest first, and a
different solver version reuses nothing unless re-solved sample lines show the
same values and nodes, or --refresh-cache finds every line's values the same.
Played deals are saved and not replayed, --set changes a switch and the
version, and the rule check values the first changed card.
No Rust binary is needed.
"""
from __future__ import annotations

import json
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from research import presolve_robot_lines as pre

#: One real solved line (deal 1, 4H by West) whose values chain correctly.
_LINE = {
    'key': '66d2566554254556', 'deal_id': 1,
    'contract': {'level': 4, 'strain': 'H', 'declarer': 'West', 'leader': 'North', 'side': 'E/W',
                 'doubled': 'None'},
}


def _real_record() -> dict:
    """Frozen in tests/fixtures/presolve_line.json, so robot_lines.jsonl can move on."""
    record = json.loads((ROOT / 'tests' / 'fixtures' / 'presolve_line.json').read_text(encoding='utf-8'))
    assert record['key'] == _LINE['key']
    return record


def _planned(record: dict, key: str, deal_id: int, strain: str = 'H') -> dict:
    line = {k: record[k] for k in ('hands', 'plays', 'ns_tricks')}
    contract = dict(record['contract'], strain=strain)
    return {**line, 'key': key, 'deal_id': deal_id, 'contract': contract, 'boards': record['boards']}


class _Patched:
    """main() with plan, solve and the binary check replaced."""

    def __init__(self, lines, solved_order):
        self.lines, self.order = lines, solved_order

    def __enter__(self):
        self.saved = (pre.plan, pre.solve, pre.LINE_EXE, pre.challenge.deal_ids, pre.resolve_values, pre.stale_binary)
        record = _real_record()

        def fake_solve(line):
            self.order.append(line['key'])
            return {**line, 'decisions': record['decisions'], 'seconds': 1.0, 'nodes': 1,
                    'table_entries': 1, 'robot_version': pre.robot_version(),
                    'solver_version': pre.solver_version()}

        pre.plan = lambda deal_ids: self.lines
        pre.solve = fake_solve
        # The solver check: by default a changed solver re-solves differently.
        pre.resolve_values = lambda entry: {'key': entry['key'], 'decisions': [], 'nodes': -1}
        pre.LINE_EXE = Path(__file__)          # exists
        pre.stale_binary = lambda: None
        pre.challenge.deal_ids = lambda: [1]
        return self

    def __exit__(self, *exc):
        (pre.plan, pre.solve, pre.LINE_EXE, pre.challenge.deal_ids, pre.resolve_values, pre.stale_binary) = self.saved


def _read(path: Path):
    return [json.loads(raw) for raw in path.read_text(encoding='utf-8').splitlines() if raw.strip()]


def test_cached_line_is_copied_not_solved():
    record = _real_record()
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        cache, out = tmp / 'cache.jsonl', tmp / 'out.jsonl'
        cache.write_text(json.dumps(pre.cache_entry(record, pre.solver_version())) + '\n', encoding='utf-8')
        order = []
        with _Patched([_planned(record, record['key'], 1)], order):
            assert pre.main(['--workers', '1', '--out', str(out), '--cache', str(cache)]) == 0
        assert order == [], "a cached line was solved again"
        [copied] = _read(out)
        assert copied['decisions'] == record['decisions'] and copied['reused'] is True
        assert copied['robot_version'] == pre.robot_version()
        assert len(_read(cache)) == 1


def test_other_solver_version_reuses_nothing():
    record = _real_record()
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        cache, out = tmp / 'cache.jsonl', tmp / 'out.jsonl'
        cache.write_text(json.dumps(pre.cache_entry(record, 'not-this-one')) + '\n', encoding='utf-8')
        order = []
        with _Patched([_planned(record, record['key'], 1)], order):
            pre.main(['--workers', '1', '--out', str(out), '--cache', str(cache)])
        assert order == [record['key']]
        assert [r['solver_version'] for r in _read(cache)] == ['not-this-one', pre.solver_version()]


def test_key_match_with_other_cards_is_solved():
    """A key is a short hash: the cache also compares the deal and the cards."""
    record = _real_record()
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        cache, out = tmp / 'cache.jsonl', tmp / 'out.jsonl'
        entry = dict(pre.cache_entry(record, pre.solver_version()), plays=list(reversed(record['plays'])))
        cache.write_text(json.dumps(entry) + '\n', encoding='utf-8')
        order = []
        with _Patched([_planned(record, record['key'], 1)], order):
            pre.main(['--workers', '1', '--out', str(out), '--cache', str(cache)])
        assert order == [record['key']]


def test_slowest_first_and_unknown_deals_first():
    record = _real_record()
    solver = pre.solver_version()
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        cache, out = tmp / 'cache.jsonl', tmp / 'out.jsonl'
        # Stored times: deal 2 in hearts 900 s, deal 3 10 s, deal 4 only in spades, 50 s.
        stored = []
        for key, deal_id, strain, seconds in (('old2', 2, 'H', 900.0), ('old3', 3, 'H', 10.0),
                                              ('old4', 4, 'S', 50.0)):
            solved = {**_planned(record, key, deal_id, strain), 'decisions': [], 'seconds': 0.0,
                      'nodes': 0, 'table_entries': 0}
            stored.append(dict(pre.cache_entry(solved, solver),
                               seconds=seconds, plays=['x']))   # never a hit
        cache.write_text(''.join(json.dumps(e) + '\n' for e in stored), encoding='utf-8')
        lines = [_planned(record, 'new3', 3), _planned(record, 'new4', 4), _planned(record, 'new2', 2),
                 _planned(record, 'new9', 9)]
        order = []
        with _Patched(lines, order):
            pre.main(['--workers', '1', '--out', str(out), '--cache', str(cache)])
        # Deal 9 was never solved: it may be the slowest, so it starts first. Deal 4
        # has no hearts line and falls back to the deal's slowest line.
        assert order == ['new9', 'new2', 'new4', 'new3'], order


def test_rerun_skips_lines_done_for_this_version():
    record = _real_record()
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        cache, out = tmp / 'cache.jsonl', tmp / 'out.jsonl'
        order = []
        with _Patched([_planned(record, record['key'], 1)], order):
            pre.main(['--workers', '1', '--out', str(out), '--cache', str(cache)])
            pre.main(['--workers', '1', '--out', str(out), '--cache', str(cache)])
        assert order == [record['key']] and len(_read(out)) == 1


def test_no_cache_neither_reads_nor_writes():
    record = _real_record()
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        cache, out = tmp / 'cache.jsonl', tmp / 'out.jsonl'
        cache.write_text(json.dumps(pre.cache_entry(record, pre.solver_version())) + '\n', encoding='utf-8')
        order = []
        with _Patched([_planned(record, record['key'], 1)], order):
            pre.main(['--workers', '1', '--out', str(out), '--cache', str(cache), '--no-cache'])
        assert order == [record['key']] and len(_read(cache)) == 1


def test_adopt_takes_old_outputs_once():
    record = _real_record()
    old = {k: v for k, v in record.items() if k != 'solver_version'}
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        cache, source = tmp / 'cache.jsonl', tmp / 'old.jsonl'
        source.write_text(json.dumps(old) + '\n', encoding='utf-8')
        pre.main(['--adopt', str(source), '--cache', str(cache)])
        pre.main(['--adopt', str(source), '--cache', str(cache)])
        [entry] = _read(cache)
        assert entry['decisions'] == record['decisions'] and entry['solver_version'] == pre.solver_version()


def test_committed_cache_values_chain():
    """Every line in the committed cache passes the solver's own check."""
    path = pre.DEFAULT_CACHE
    entries = pre.read_jsonl(path)
    assert entries, f"{path} is empty"
    for entry in entries:
        assert set(entry) >= {'key', 'deal_id', 'hands', 'plays', 'strain', 'leader', 'decisions',
                              'solver_version'}
        decisions = entry['decisions']
        for i in range(len(decisions) - 1):
            values = [v for _, v in decisions[i + 1]['values']]
            best = max(values) if decisions[i + 1]['seat'] in ('North', 'South') else min(values)
            assert dict(decisions[i]['values'])[decisions[i]['played']] == best, entry['key']


def test_versions_ignore_line_endings():
    data = b'a = 1\r\nb = 2\r\n'
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / 'x.py'
        path.write_bytes(data)
        assert pre._source_bytes(path) == b'a = 1\nb = 2\n'


def test_played_deals_are_saved_and_not_replayed():
    """A stopped run replays only the deals it hadn't reached."""
    record = _real_record()
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        cache, out = tmp / 'cache.jsonl', tmp / 'out.jsonl'
        calls = []
        with _Patched([], []):
            pre.challenge.deal_ids = lambda: [1, 2, 3]

            def plan(deal_ids):
                calls.append(list(deal_ids))
                if deal_ids == [3]:
                    raise KeyboardInterrupt   # the run is stopped on deal 3
                return [_planned(record, f'k{deal_ids[0]}', deal_ids[0])]
            pre.plan = plan
            try:
                pre.main(['--workers', '1', '--out', str(out), '--cache', str(cache)])
            except KeyboardInterrupt:
                pass
            saved = pre.planned_deals(pre.plan_path(out), pre.robot_version())
            assert sorted(saved) == [1, 2]
            calls.clear()
            pre.plan = lambda deal_ids: (calls.append(list(deal_ids))
                                         or [_planned(record, f'k{deal_ids[0]}', deal_ids[0])])
            pre.main(['--workers', '1', '--out', str(out), '--cache', str(cache)])
            assert calls == [[3]], calls
            calls.clear()
            pre.main(['--workers', '1', '--out', str(out), '--cache', str(cache)])
            assert calls == [], "the same robots replayed a deal"


def test_set_changes_the_switch_and_the_version():
    import ai
    sets = pre.parse_sets(['ai.TENACE_LEAD=False'])
    saved = ai.TENACE_LEAD
    try:
        pre.apply_sets(sets)
        assert ai.TENACE_LEAD is False
    finally:
        ai.TENACE_LEAD = saved
    version = pre.version_with(sets)
    assert version.startswith(pre.robot_version() + '+') and 'ai.TENACE_LEAD=False' in version
    assert pre.version_with({}) == pre.robot_version()
    for bad in ('ai.NO_SUCH_SWITCH=1', 'os.sep=1', 'ai.TENACE_LEAD', 'ai.TENACE_LEAD=maybe'):
        try:
            pre.parse_sets([bad])
        except SystemExit:
            continue
        raise AssertionError(f"{bad} was accepted")


def test_new_solver_with_the_same_values_carries_the_cache_over():
    """An edit to Belt's part of the solver: the probe lines re-solve to the
    same values and nodes, so the cache is kept under the new version."""
    record = _real_record()
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        cache, out = tmp / 'cache.jsonl', tmp / 'out.jsonl'
        entry = dict(pre.cache_entry(record, 'older-solver'), seconds=5.0, nodes=1234)
        cache.write_text(json.dumps(entry) + '\n', encoding='utf-8')
        order = []
        with _Patched([_planned(record, record['key'], 1)], order):
            pre.resolve_values = lambda e: {'key': e['key'], 'decisions': e['decisions'], 'nodes': e['nodes']}
            pre.main(['--workers', '1', '--out', str(out), '--cache', str(cache)])
        assert order == [], "the line was solved again"
        links = json.loads(pre.solvers_path(cache).read_text(encoding='utf-8'))
        assert links[pre.solver_version()]['same_as'] == 'older-solver'
        assert pre.same_solvers(cache, pre.solver_version()) == {pre.solver_version(), 'older-solver'}
        # --no-carry: a different solver reuses nothing, the check isn't run.
        pre.solvers_path(cache).unlink()
        order = []
        with _Patched([_planned(record, record['key'], 1)], order):
            pre.resolve_values = lambda e: (_ for _ in ()).throw(AssertionError("checked"))
            pre.main(['--workers', '1', '--out', str(tmp / 'out2.jsonl'), '--cache', str(cache),
                      '--no-carry'])
        assert order == [record['key']]


class _Again:
    """`--refresh-cache` with the solver replaced: `values` by key, the cached ones otherwise."""

    def __init__(self, values=None):
        self.values, self.solved = values or {}, []

    def __enter__(self):
        self.saved = (pre.solve_again, pre.LINE_EXE, pre.stale_binary)

        def fake(entry):
            self.solved.append(entry['key'])
            return {**entry, 'decisions': self.values.get(entry['key'], entry['decisions']),
                    'seconds': 0.5, 'nodes': 99, 'solver_version': pre.solver_version()}

        pre.solve_again = fake
        pre.LINE_EXE = Path(__file__)          # exists
        pre.stale_binary = lambda: None
        return self

    def __exit__(self, *exc):
        pre.solve_again, pre.LINE_EXE, pre.stale_binary = self.saved


def _old_cache(path: Path, count: int) -> list:
    record = _real_record()
    entries = [dict(pre.cache_entry(record, 'older-solver'), key=f'line{i}', seconds=float(i), nodes=1234)
               for i in range(count)]
    path.write_text(''.join(json.dumps(e) + '\n' for e in entries), encoding='utf-8')
    return entries


def test_a_rewritten_solver_takes_the_cache_over_line_by_line():
    """Every value the same: the cache holds the new solver's node counts, so
    the next small edit has something to compare, and lines another branch
    solved with the old one still count."""
    with tempfile.TemporaryDirectory() as tmp:
        cache = Path(tmp) / 'cache.jsonl'
        entries = _old_cache(cache, 4)
        # Two of them solved before the refresh was stopped, one by yet another solver.
        done = [dict(entries[3], nodes=99, solver_version=pre.solver_version()),
                dict(entries[2], nodes=99, solver_version='third-solver')]
        pre.refresh_path(cache).write_text(''.join(json.dumps(e) + '\n' for e in done), encoding='utf-8')
        with _Again() as again:
            assert pre.main(['--refresh-cache', '--workers', '1', '--cache', str(cache)]) == 0
        assert again.solved == ['line2', 'line1', 'line0'], "slowest first, and not the one already done"
        fresh = _read(cache)
        assert [e['key'] for e in fresh] == [e['key'] for e in entries]
        assert all(e['nodes'] == 99 and e['solver_version'] == pre.solver_version() for e in fresh)
        assert all(e['decisions'] == entries[0]['decisions'] for e in fresh)
        assert pre.same_solvers(cache, pre.solver_version()) == {pre.solver_version(), 'older-solver'}
        assert not pre.refresh_path(cache).exists()


def test_a_solver_with_another_value_leaves_the_cache_alone():
    with tempfile.TemporaryDirectory() as tmp:
        cache = Path(tmp) / 'cache.jsonl'
        _old_cache(cache, 3)
        before = cache.read_text(encoding='utf-8')
        with _Again({'line1': []}):
            assert pre.main(['--refresh-cache', '--workers', '1', '--cache', str(cache)]) == 1
        assert cache.read_text(encoding='utf-8') == before
        assert not pre.solvers_path(cache).exists()
        assert len(_read(pre.refresh_path(cache))) == 3


def test_probe_lines_are_fixed_and_mixed():
    entries = [{'key': f'{i:04x}', 'strain': 'NT' if i % 3 == 0 else 'S', 'seconds': float(i % 40)}
               for i in range(200)]
    picked = pre.probe_lines(entries)
    assert len(picked) == pre.PROBES and picked == pre.probe_lines(list(reversed(entries)))
    assert sum(e['strain'] == 'NT' for e in picked) == pre.PROBES // 2
    assert all(pre.PROBE_SECONDS[0] <= e['seconds'] <= pre.PROBE_SECONDS[1] for e in picked)


def test_rule_check_first_changed_card():
    """The rule check values the first card a board plays differently from
    the shared position, for the side that played it."""
    from research import rule_play_check as rc
    record = _real_record()
    off = dict(record, boards=[{'board': 1}])
    decisions = record['decisions']
    # Find a decision with two cards of different value and play the worse one.
    for i, d in enumerate(decisions):
        values = dict(d['values'])
        if len(set(values.values())) > 1:
            break
    best = max if d['seat'] in ('North', 'South') else min
    worst = min if best is max else max
    good = next(c for c, v in d['values'] if v == best(values.values()))
    bad = next(c for c, v in d['values'] if v == worst(values.values()))
    on = dict(record, boards=[{'board': 1}], plays=record['plays'][:i] + [bad] + record['plays'][i + 1:])
    off = dict(off, plays=record['plays'][:i] + [good] + record['plays'][i + 1:])
    change = rc.first_change(off, on)
    assert change['card'] == i and change['played'] == bad and change['instead_of'] == good
    assert change['gain'] == -abs(values[good] - values[bad]) < 0
    assert rc.first_change(off, off) is None
    result = rc.compare([off], [on])
    side = change['side']
    assert result['sides'][side]['worse'] == 1 and result['sides'][side]['better'] == 0


def test_a_binary_older_than_the_solver_source_is_refused():
    # The PR 94 review: search.rs edited, binary not rebuilt; the carry-over
    # probes matched the old values and the new hash was recorded as the same.
    import os, tempfile
    saved = (pre.LINE_EXE, pre.SOLVER_SOURCES)
    with tempfile.TemporaryDirectory() as tmp:
        src = Path(tmp) / 'src'
        src.mkdir()
        rs, exe = src / 'search.rs', Path(tmp) / 'line_values'
        rs.write_text('fn main() {}')
        exe.write_text('')
        try:
            pre.LINE_EXE, pre.SOLVER_SOURCES = exe, src
            os.utime(rs, (1_000, 1_000))
            os.utime(exe, (2_000, 2_000))
            assert pre.stale_binary() is None
            os.utime(rs, (3_000, 3_000))
            assert pre.stale_binary() == rs
            assert pre.main(['--deals', '1', '--out', str(Path(tmp) / 'out.jsonl')]) == 1
        finally:
            pre.LINE_EXE, pre.SOLVER_SOURCES = saved
