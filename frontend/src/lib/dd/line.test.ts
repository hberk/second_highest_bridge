// "Try another line": the solver answers the decision after a line's last
// card, and a line played double dummy to the end takes exactly the tricks
// the solver promised where it left the board.
import { describe, expect, it } from 'vitest';
import dd from '../engine/__fixtures__/dd.json';
import { PARTNERSHIP, type Play } from '../engine/auction';
import { parseCard, parseHand, type Seat, type Strain } from '../engine/card';
import type { HistoryRecord } from '../game.svelte';
import { bestCard, boardNsBy, firstSplit, lineOn, lineRecord, nextSeat, rejoinsBoard } from './line';
import { DdSolver, type PlayedBoard } from './solver';
import wasmData from './solver.wasm?inline';

const bytes = await (await fetch(wasmData)).arrayBuffer();

function boardOf(fx: (typeof dd)[number]): PlayedBoard {
  return {
    hands: Object.fromEntries(Object.entries(fx.hands).map(([s, t]) => [s, parseHand(t)])) as Record<Seat, ReturnType<typeof parseHand>>,
    leader: fx.leader as Seat,
    strain: fx.strain as Strain,
    plays: fx.plays.map(([, t]) => parseCard(t)),
  };
}

/** Just enough of a history record for the line functions. */
function recordOf(board: PlayedBoard): HistoryRecord {
  const base = {
    contract: { level: 1, strain: board.strain, declarer: 'North', dummy: 'South', leader: board.leader, tricks_needed: 7,
      trump: board.strain, doubled: 'None', vulnerability: 'None', side: 'N/S' },
    initial_hands: board.hands, tricks_log: [],
  } as unknown as HistoryRecord;
  const plays: Play[] = [];
  for (const c of board.plays) plays.push([nextSeat(lineRecord(base, plays), plays)!, c]);
  return lineRecord(base, plays);
}

const playsOf = (r: HistoryRecord): Play[] => r.tricks_log.flatMap((t) => t.plays);

describe('try another line', () => {
  it('answers the decision after the last card as the full board does', async () => {
    const solver = await DdSolver.fromBytes(bytes);
    for (const fx of dd.slice(0, 4)) {
      const board = boardOf(fx);
      for (const d of fx.decisions.slice(0, 5)) {
        solver.load({ ...board, plays: board.plays.slice(0, d.index) });
        expect(Object.fromEntries(solver.analyse(d.index))).toEqual(d.values);
      }
    }
    // Once all 52 cards are out there is no next decision.
    const full = boardOf(dd.find((fx) => fx.plays.length === 52)!);
    solver.load(full);
    expect(() => solver.analyse(52)).toThrow(/no play 52/);
  });

  it('replays a board: seats, winners and tricks taken', () => {
    const fx = dd.find((f) => f.plays.length === 52)!;
    const r = recordOf(boardOf(fx));
    expect(playsOf(r).map(([p]) => p)).toEqual(fx.plays.map(([p]) => p));
    expect(r.tricks_log).toHaveLength(13);
    expect(r.tricks_taken['N/S'] + r.tricks_taken['E/W']).toBe(13);
    expect(nextSeat(r, playsOf(r))).toBeNull();
    // An open trick counts for nobody yet.
    const open = lineRecord(r, playsOf(r).slice(0, 6));
    expect(open.tricks_log.map((t) => t.plays.length)).toEqual([4, 2]);
    expect(open.tricks_taken['N/S'] + open.tricks_taken['E/W']).toBe(1);
  });

  it('picks the best card for the side to play, the board\'s card among equals', () => {
    const v = { AS: 9, '2S': 9, '7H': 8 };
    expect(bestCard(v, 'North', null)).toBe('2S');
    expect(bestCard(v, 'North', 'AS')).toBe('AS');
    expect(bestCard(v, 'North', '7H')).toBe('2S');
    expect(bestCard(v, 'East', 'AS')).toBe('7H');
    expect(bestCard({ '10H': 3, JH: 3 }, 'West', null)).toBe('10H');
  });

  it('plays best to the end for the tricks promised where the line left the board', async () => {
    const solver = await DdSolver.fromBytes(bytes);
    for (const fx of dd.slice(0, 6)) {
      const board = boardOf(fx);
      const r = recordOf(board);
      const d = fx.decisions[0] as unknown as { index: number; values: Record<string, number> };
      // Leave the board on its worst card for the side to play.
      const seat = playsOf(r)[d.index][0];
      const sign = PARTNERSHIP[seat] === 'N/S' ? 1 : -1;
      const worst = Object.keys(d.values).sort((a, b) => sign * (d.values[a] - d.values[b]))[0];
      let line: Play[] = [...playsOf(r).slice(0, d.index), [seat, parseCard(worst)]];
      while (nextSeat(r, line)) {
        solver.load({ ...board, plays: line.map(([, c]) => c) });
        const values = Object.fromEntries(solver.analyse(line.length));
        const p = nextSeat(r, line)!;
        line = [...line, [p, parseCard(bestCard(values, p, null))]];
      }
      const lr = lineRecord(r, line);
      const before = lr.tricks_log.slice(0, Math.floor(d.index / 4)).filter((t) => PARTNERSHIP[t.winner] === 'N/S').length;
      expect(lr.tricks_taken['N/S']).toBe(before + d.values[worst]);
      if (lr.tricks_taken['N/S'] !== r.tricks_taken['N/S']) expect(firstSplit(r, lr)).not.toBeNull();
    }
  });

  it('keeps a line on its own board, totals a claimed board, rejoins on the board\'s card', () => {
    // PR 94 review: switching boards with a line open drew the old line over
    // the new board (and crashed on its marks); a claimed board's total
    // counted only the tricks played; the board's own card kept the line open.
    const fx = dd.find((f) => f.plays.length === 52)!;
    const a = recordOf(boardOf(fx)), b = recordOf(boardOf(dd.find((f) => f !== fx && f.plays.length === 52)!));
    const held = { rec: a, plays: playsOf(a).slice(0, 5) };
    expect(lineOn(held, a)).toBe(held.plays);
    expect(lineOn(held, b)).toBeNull();
    expect(lineOn(null, a)).toBeNull();

    const claimed = { ...a, tricks_log: a.tricks_log.slice(0, 8), tricks_taken: { 'N/S': 10, 'E/W': 3 } } as HistoryRecord;
    const ns8 = a.tricks_log.slice(0, 8).filter((t) => PARTNERSHIP[t.winner] === 'N/S').length;
    expect(boardNsBy(claimed, 8)).toEqual({ ns: ns8, claimed: false });
    expect(boardNsBy(claimed, 10)).toEqual({ ns: 10, claimed: true });

    const boardCard = (i: number) => { const c = playsOf(a)[i][1]; return `${c.rank}${c.suit}`; };
    expect(rejoinsBoard(a, 6, 6, boardCard(6))).toBe(true);
    expect(rejoinsBoard(a, 6, 3, boardCard(3))).toBe(true);
    expect(rejoinsBoard(a, 6, 7, boardCard(7))).toBe(false);
    expect(rejoinsBoard(a, 6, 6, boardCard(7))).toBe(false);
  });

  it('plays a Belt board by Belt\'s rules: the highest card wins', async () => {
    const base = {
      contract: { level: 1, strain: 'NT', declarer: 'West', dummy: 'East', leader: 'North', tricks_needed: 7,
        trump: 'NT', doubled: 'X', vulnerability: 'None', side: 'E/W' },
      initial_hands: {}, tricks_log: [],
    } as unknown as HistoryRecord;
    const trick: Play[] = [['North', parseCard('AS')], ['East', parseCard('KS')],
      ['South', parseCard('2S')], ['West', parseCard('3S')]];
    expect(lineRecord(base, trick).tricks_log[0].winner).toBe('East');
    expect(nextSeat(base, trick)).toBe('East');
    const belt = { ...base, ruleset: 'belt' } as HistoryRecord;
    expect(lineRecord(belt, trick).tricks_log[0].winner).toBe('North');
    expect(lineRecord(belt, trick).tricks_taken).toEqual({ 'N/S': 1, 'E/W': 0 });
    expect(nextSeat(belt, trick)).toBe('North');
    expect(lineRecord(belt, trick).ruleset).toBe('belt');

    // From the opening lead, best play to the end under Belt takes what
    // Belt's solver promised: the winners and the solver agree.
    const solver = await DdSolver.fromBytes(bytes);
    for (const fx of dd.slice(0, 1)) {
      const board = { ...boardOf(fx), plays: [], ruleset: 'belt' };
      const r = { ...base, contract: { ...base.contract, strain: board.strain, trump: board.strain, leader: board.leader },
        initial_hands: board.hands, ruleset: 'belt' } as unknown as HistoryRecord;
      solver.load(board);
      const first = Object.fromEntries(solver.analyse(0));
      let line: Play[] = [];
      while (nextSeat(r, line)) {
        solver.load({ ...board, plays: line.map(([, c]) => c) });
        const values = Object.fromEntries(solver.analyse(line.length));
        const p = nextSeat(r, line)!;
        line = [...line, [p, parseCard(bestCard(values, p, null))]];
      }
      const sign = PARTNERSHIP[board.leader] === 'N/S' ? 1 : -1;
      const promised = Math.max(...Object.values(first).map((v) => sign * v)) * sign;
      expect(lineRecord(r, line).tricks_taken['N/S']).toBe(promised);
    }
  }, 180_000);
});
