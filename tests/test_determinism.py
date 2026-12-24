"""The robots decide from the deal and the play, never from chance or the clock.

REQUIREMENTS K2 and E13: robot calls and cards are deterministic for a deal,
so the robot table, the bench's same-cards hash and the TS fixtures can't
drift. Until 2026-12-24 only review held this; these tests hold it.

Python: no robot module imports an RNG or a clock (anywhere in the file, also
inside a function), and none calls the solver's ``single_dummy``, which samples
with a deadline. The web app's twin of this check is
``frontend/src/lib/engine/determinism.test.ts`` (CI skips this file when only
frontend/ changed).
Dealing (``card.deal``, ``card.ts``) is chance by design and not a robot.
"""
from __future__ import annotations

import ast
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

#: Every Python module a robot's call or card runs through.
ROBOT_MODULES = ("ai.py", "gib.py", "belt.py", "belt_bidding.py", "meanings.py")

#: Modules that bring chance or the clock into a decision.
BANNED_MODULES = {"random", "secrets", "time", "datetime", "uuid"}


def _imports(tree: ast.AST):
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                yield node.lineno, alias.name.split(".")[0]
        elif isinstance(node, ast.ImportFrom) and node.module and node.level == 0:
            yield node.lineno, node.module.split(".")[0]


class TestRobotsUseNoChance(unittest.TestCase):
    def test_no_robot_module_imports_an_rng_or_a_clock(self):
        for name in ROBOT_MODULES:
            tree = ast.parse((ROOT / name).read_text(encoding="utf-8"), name)
            for line, module in _imports(tree):
                self.assertNotIn(module, BANNED_MODULES,
                                 f"{name}:{line} imports {module}: robots must be deterministic")

    def test_no_robot_module_reads_os_urandom_or_samples_on_a_deadline(self):
        for name in ROBOT_MODULES:
            tree = ast.parse((ROOT / name).read_text(encoding="utf-8"), name)
            for node in ast.walk(tree):
                if isinstance(node, ast.Attribute) and node.attr in ("urandom", "single_dummy"):
                    self.fail(f"{name}:{node.lineno} uses .{node.attr}: robots must be deterministic")

    def test_the_scan_would_catch_one(self):
        tree = ast.parse("def f():\n    import random\n    return random.random()\n")
        self.assertIn("random", [m for _, m in _imports(tree)])


if __name__ == "__main__":
    unittest.main()
