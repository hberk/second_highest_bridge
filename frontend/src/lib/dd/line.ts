// "Try another line" in the History replayer: the board's play up to some
// card, then cards of your choosing (or the solver's best), for all four
// hands. Plain functions over plays; the view keeps the line and its
// double dummy values.
import { PARTNERSHIP, resolveTrick, type Play } from '../engine/auction';
import { RANK_VALUE, cardKey, type Seat } from '../engine/card';
import type { HistoryRecord } from '../game.svelte';
import type { TrickLog } from '../engine/challenge';

const NEXT: Record<Seat, Seat> = { North: 'East', East: 'South', South: 'West', West: 'North' };

/** The board's record with its play replaced by `plays`: the tricks they
 *  complete, then any trick still open (its winner not yet known: the
 *  leader stands in). Tricks taken count the completed tricks. */
export function lineRecord(base: HistoryRecord, plays: Play[]): HistoryRecord {
  const trump = base.contract && base.contract.trump !== 'NT' ? base.contract.trump : null;
  const log: TrickLog[] = [];
  const taken = { 'N/S': 0, 'E/W': 0 };
  for (let k = 0; k < plays.length; k += 4) {
    const trick = plays.slice(k, k + 4);
    const done = trick.length === 4;
    const winner = done ? resolveTrick(trick, trump, base.ruleset ?? null) : trick[0][0];
    if (done) taken[PARTNERSHIP[winner]]++;
    log.push({ trick_num: k / 4 + 1, leader: trick[0][0], plays: trick, winner,
      winning_card: trick.find(([p]) => p === winner)![1] });
  }
  return { ...base, tricks_log: log, tricks_taken: taken };
}

/** Whose turn it is after `plays`: the opening leader, the next seat round,
 *  or the winner of the trick just finished. Null once all 52 are out. */
export function nextSeat(base: HistoryRecord, plays: Play[]): Seat | null {
  if (plays.length >= 52 || !base.contract) return null;
  if (!plays.length) return base.tricks_log[0]?.leader ?? base.contract.leader;
  if (plays.length % 4) return NEXT[plays[plays.length - 1][0]];
  const trump = base.contract.trump !== 'NT' ? base.contract.trump : null;
  return resolveTrick(plays.slice(-4), trump, base.ruleset ?? null);
}

/** The card double dummy would play for `seat`, given every legal card's N/S
 *  tricks: the best for its side; among equals the board's own card when it
 *  is one of them (so a line strays from the board no more than it must),
 *  else the lowest. */
export function bestCard(values: Record<string, number>, seat: Seat, prefer: string | null): string {
  const sign = PARTNERSHIP[seat] === 'N/S' ? 1 : -1;
  const top = Math.max(...Object.values(values).map((v) => sign * v));
  const best = Object.keys(values).filter((k) => sign * values[k] === top);
  if (prefer && best.includes(prefer)) return prefer;
  return best.sort((a, b) => RANK_VALUE[a.slice(0, -1)] - RANK_VALUE[b.slice(0, -1)])[0];
}

/** The first trick (1-13) won by different sides in two lines, among the
 *  tricks both have finished; null if none is. */
export function firstSplit(a: HistoryRecord, b: HistoryRecord): number | null {
  const n = Math.min(a.tricks_log.length, b.tricks_log.length);
  for (let t = 0; t < n; t++) {
    const x = a.tricks_log[t], y = b.tricks_log[t];
    if (x.plays.length < 4 || y.plays.length < 4) break;
    if (PARTNERSHIP[x.winner] !== PARTNERSHIP[y.winner]) return t + 1;
  }
  return null;
}

/** A line the replayer holds, with the board it left. */
export type HeldLine = { rec: HistoryRecord; plays: Play[] };

/** The held line's plays on board `rec`, or null: a line never shows on
 *  another board, even for the render before the switch resets it. */
export function lineOn(held: HeldLine | null, rec: HistoryRecord | undefined): Play[] | null {
  return held && rec && held.rec === rec ? held.plays : null;
}

/** The board's N/S tricks to set beside a line `done` tricks in: those it
 *  won in its first `done` tricks, or, once the line has passed the board's
 *  claim, the claimed total. */
export function boardNsBy(rec: HistoryRecord, done: number): { ns: number; claimed: boolean } {
  if (done > rec.tricks_log.length) return { ns: rec.tricks_taken['N/S'], claimed: true };
  return { ns: rec.tricks_log.slice(0, done).filter((t) => PARTNERSHIP[t.winner] === 'N/S').length, claimed: false };
}

/** Playing `k` at decision `step` of a line that left the board at `from`
 *  returns to the board when `k` is the board's own card there. */
export function rejoinsBoard(rec: HistoryRecord, from: number, step: number, k: string): boolean {
  const b = rec.tricks_log.flatMap((t) => t.plays)[step];
  return step <= from && !!b && cardKey(b[1]) === k;
}
