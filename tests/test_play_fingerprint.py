"""The replay's fingerprint: which code a deal ran, so a later robot version
can keep the deal's boards (research/play_fingerprint.py).

A toy module in a temporary folder stands in for the repository, so each test
can change one function or one switch and see whether a recorded run still
counts as reusable. Python 3.12+ (sys.monitoring); skipped before.
"""
from __future__ import annotations

import importlib
import sys
import tempfile
import textwrap
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from research import play_fingerprint as fp

_TOY = '''
from __future__ import annotations
SWITCH = False
OTHER = 3
TABLE = {"a": 1, "b": {2, 3}}
_MEMO: dict = {}


def helper(x):
    return x + OTHER


def rule(x):
    if x > 100:
        return SWITCH          # never reached with small x
    _MEMO[x] = helper(x)
    return _MEMO[x] + TABLE["a"]


def unused():
    return 42
'''


class _Toy:
    """Import the toy as a 'repository' module, then restore everything."""

    def __init__(self, source=_TOY):
        self.source = source

    def __enter__(self):
        if not fp.MONITORING:
            raise unittest.SkipTest("sys.monitoring needs Python 3.12+")
        self.tmp = tempfile.TemporaryDirectory()
        folder = Path(self.tmp.name)
        (folder / 'toy_robot.py').write_text(textwrap.dedent(self.source), encoding='utf-8')
        self.saved = fp.ROOT
        fp.ROOT = folder.resolve()
        sys.path.insert(0, str(folder))
        sys.modules.pop('toy_robot', None)
        self.module = importlib.import_module('toy_robot')
        return self

    def reload(self, source):
        (Path(self.tmp.name) / 'toy_robot.py').write_text(textwrap.dedent(source), encoding='utf-8')
        sys.modules.pop('toy_robot', None)
        importlib.invalidate_caches()
        self.module = importlib.import_module('toy_robot')

    def __exit__(self, *exc):
        sys.modules.pop('toy_robot', None)
        sys.path.remove(self.tmp.name)
        fp.ROOT = self.saved
        self.tmp.cleanup()


def _record(module, x=5):
    recorder = fp.Recorder()
    recorder.begin()
    module.rule(x)
    record = recorder.end()
    # Current() is made in a fresh process, before any robot runs: caches empty.
    module._MEMO.clear()
    return record


def test_same_code_is_reusable():
    with _Toy() as toy:
        record = _record(toy.module)
        assert fp.Current().reusable(record)
        assert record['names']['OTHER'] != fp.ABSENT


def test_a_switch_on_a_line_that_never_ran_does_not_matter():
    with _Toy() as toy:
        record = _record(toy.module)
        toy.module.SWITCH = True
        assert fp.Current().reusable(record)


def test_a_switch_on_a_line_that_ran_does():
    with _Toy() as toy:
        record = _record(toy.module, x=500)
        toy.module.SWITCH = True
        assert not fp.Current().reusable(record)


def test_a_value_read_by_a_called_function_does():
    with _Toy() as toy:
        record = _record(toy.module)
        toy.module.OTHER = 4
        assert not fp.Current().reusable(record)
        toy.module.OTHER = 3
        toy.module.TABLE = {"a": 1, "b": {3, 2}}      # equal, written another way
        assert fp.Current().reusable(record)


def test_an_edited_function_that_ran_misses_and_one_that_did_not_is_fine():
    with _Toy() as toy:
        record = _record(toy.module)
        toy.reload(_TOY.replace('return 42', 'return 43').replace('\ndef unused', '\n\n\ndef unused'))
        assert fp.Current().reusable(record), "an unused function's edit, or moved lines, matter"
        toy.reload(_TOY.replace('return x + OTHER', 'return x + OTHER + 0'))
        assert not fp.Current().reusable(record)


def test_a_new_global_shadowing_a_builtin_misses():
    source = _TOY.replace('return x + OTHER', 'return abs(x) + OTHER')
    with _Toy(source) as toy:
        record = _record(toy.module)
        assert record['names']['abs'] == fp.ABSENT
        toy.module.abs = lambda v: 0
        assert not fp.Current().reusable(record)


def test_caches_are_emptied_before_each_deal_and_hash_as_at_import():
    with _Toy() as toy:
        recorder = fp.Recorder()
        toy.module._MEMO[99] = 1        # left over from an earlier deal
        recorder.begin()
        assert toy.module._MEMO == {}
        toy.module.rule(5)
        record = recorder.end()
        toy.module._MEMO.clear()
        assert fp.Current().reusable(record)


def test_other_python_version_misses():
    with _Toy() as toy:
        record = dict(_record(toy.module), python='3.9')
        assert not fp.Current().reusable(record)


def test_canonical_text_ignores_set_order_and_addresses_never_match():
    assert fp._canon({'b', 'a'}) == fp._canon({'a', 'b'})
    assert fp._canon({1: 2, 3: 4}) == fp._canon({3: 4, 1: 2})

    class Thing:
        __slots__ = ()
    assert fp._canon(Thing()).startswith('opaque:')
