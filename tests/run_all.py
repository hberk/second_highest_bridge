"""Run every test_* function in every tests/test_*.py file and report all failures.

A test that raises unittest.SkipTest (the Rust engine not built, say) is
reported as SKIP, not counted as a pass. A module that fails to import is a
failure of its own and the run carries on to the next one.

The tests run in parallel, one per process, on every core: the robots search
from five cards a hand, which made the suite several times slower one at a time.

CI splits the suite over several jobs by file:
    python tests/run_all.py test_challenge           only these files
    python tests/run_all.py --skip test_challenge    every file but these
A new file runs in whichever job takes "every file but", so none is left out.
"""
from __future__ import annotations
import importlib
import os
import sys
import traceback
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
import unittest
from unittest import SkipTest

root_dir = Path(__file__).resolve().parent.parent
if str(root_dir) not in sys.path:
    sys.path.insert(0, str(root_dir))

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')


def _solver() -> None:
    """The sampled search's Rust solver when built: the same values as
    ai.py's own, many times faster in Python (research/sampled_solver.py)."""
    from research.sampled_solver import use_rust_if_built
    use_rust_if_built()


def run_test(stem: str, name: str | None) -> tuple[str, int, list[str], list]:
    """Run one test, or import one file when `name` is None:
    (line to print, passed, skipped, failures)."""
    try:
        module = importlib.import_module(f'tests.{stem}')
    except Exception:
        return f"FAIL {stem} (import)", 0, [], [(f"{stem} (import)", traceback.format_exc())]
    if name is None:
        return '', 0, [], []
    if '.' in name:                      # a unittest.TestCase method
        return _run_case(stem, getattr(module, name.split('.')[0])(name.split('.')[1]))
    try:
        getattr(module, name)()
        return f"PASS {stem}.{name}", 1, [], []
    except SkipTest as why:
        return f"SKIP {stem}.{name} ({why})", 0, [f"{stem}.{name}"], []
    except Exception:
        return f"FAIL {stem}.{name}", 0, [], [(f"{stem}.{name}", traceback.format_exc())]


def _run_case(stem: str, case: unittest.TestCase) -> tuple[str, int, list[str], list]:
    """Run one TestCase method, reported like a plain test function."""
    name = f"{stem}.{type(case).__name__}.{case._testMethodName}"
    result = unittest.TestResult()
    case.run(result)
    if result.errors or result.failures:
        return f"FAIL {name}", 0, [], [(name, tb) for _, tb in result.errors + result.failures]
    if result.skipped:
        return f"SKIP {name} ({result.skipped[0][1]})", 0, [name], []
    return f"PASS {name}", 1, [], []


def _files(args: list[str]) -> list[Path]:
    """The test files to run: all of them, the ones named, or all but the
    ones named after --skip. A name that matches no file is an error, so a
    renamed file can't silently drop out of a CI job."""
    every = sorted(Path(__file__).parent.glob('test_*.py'))
    skip = bool(args) and args[0] == '--skip'
    names = {a.removesuffix('.py') for a in (args[1:] if skip else args)}
    unknown = names - {p.stem for p in every}
    if unknown:
        raise SystemExit(f"no such test file: {', '.join(sorted(unknown))}")
    if not names:
        return every
    return [p for p in every if (p.stem in names) != skip]


def main(args: list[str]) -> int:
    tests = []
    for path in _files(args):
        try:
            module = importlib.import_module(f'tests.{path.stem}')
        except Exception:
            tests.append((path.stem, None))      # reported as a failure by the worker
            continue
        tests += [(path.stem, name) for name, fn in list(vars(module).items())
                  if name.startswith('test_') and callable(fn)]
        # unittest.TestCase classes too, so a file written that way isn't skipped
        tests += [(path.stem, f"{cls.__name__}.{meth}")
                  for cls in vars(module).values()
                  if isinstance(cls, type) and issubclass(cls, unittest.TestCase)
                  and cls.__module__ == module.__name__
                  for meth in unittest.TestLoader().getTestCaseNames(cls)]
    passed, skipped, failures = 0, [], []
    with ProcessPoolExecutor(os.cpu_count(), initializer=_solver) as pool:
        for line, n, skips, fails in pool.map(run_test, *zip(*tests)):
            if line:
                print(line, flush=True)
            passed += n
            skipped += skips
            failures += fails

    for name, tb in failures:
        print(f"\n── {name} ──\n{tb}")
    print(f"\n{passed} passed, {len(skipped)} skipped, {len(failures)} failed")
    return 1 if failures else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
