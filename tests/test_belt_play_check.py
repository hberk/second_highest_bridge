"""research/belt_play_check.py: switches, the per-side table, pairing with a
baseline, and the committed baseline itself. Plays no boards."""
from __future__ import annotations

import io
import json
import sys
import unittest
from contextlib import redirect_stdout
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from research import belt_play_check as check


def board(d, declarer, lead, defence, play='x'):
    return {'deal_id': d, 'row': {'play': play, 'calls': []},
            'lost': {'declarer': declarer, 'lead': lead, 'defence': defence}}


class TestBeltPlayCheck(unittest.TestCase):
    def test_sets_name_a_real_switch(self):
        self.assertEqual(check.parse_sets(['belt.BELT_REPLAY=False']), {'belt.BELT_REPLAY': False})
        for bad in ('belt.NO_SUCH=1', 'BELT_REPLAY=False', 'belt.BELT_REPLAY=maybe'):
            with self.assertRaises(SystemExit):
                check.parse_sets([bad])

    def test_table_adds_the_sides_and_skips_passed_out_boards(self):
        boards = [board(0, [1, 1], [0, 0], [0, 1]), board(1, [0, 0], [1, 0], [0, 0]),
                  {'deal_id': 2, 'row': {}, 'lost': None}]
        with redirect_stdout(io.StringIO()):
            got = check.table(boards)
        self.assertEqual(got, {'declarer': 1.0, 'lead': 0.5, 'defence': 0.5})

    def test_compare_pairs_by_deal(self):
        before = [board(0, [1, 0], [0, 0], [0, 0]), board(1, [2, 0], [0, 0], [0, 0])]
        after = [board(1, [0, 1], [0, 0], [0, 0], play='y'), board(5, [9, 9], [0, 0], [0, 0])]
        out = io.StringIO()
        with redirect_stdout(out):
            check.compare(after, before)
        text = out.getvalue()
        self.assertIn('paired on 1 deals (1 bid or played differently)', text)
        self.assertRegex(text, r'declarer\s+2\.00\s+1\.00\s+-1\.000')

    def test_committed_baseline_is_one_version_of_whole_boards(self):
        rows = check.read(check.BASELINE)
        self.assertGreaterEqual(len(rows), 200)
        self.assertEqual(len({r['robot_version'] for r in rows}), 1)
        self.assertEqual(sorted(r['deal_id'] for r in rows), list(range(len(rows))))
        for r in rows:
            if r['lost']:
                self.assertEqual(set(r['lost']), set(check.ROLES))
                self.assertEqual(len(r['row']['play']), 13)


if __name__ == '__main__':
    unittest.main()
