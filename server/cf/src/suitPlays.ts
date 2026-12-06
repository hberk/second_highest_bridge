// Finished Suit play puzzles the app shares, anonymously (docs/SHARED_BOARDS.md),
// into the table `suit_plays` of the same D1 database: one row per puzzle
// played, so the puzzles' levels can be checked against how people do.
//
// As with boards, the row is rebuilt from the play itself: the puzzle must be
// one of data/suit_puzzles.json, West's cards must be some of the cards North
// and South lack, and every card is replayed under this game's rules (each
// seat plays from its own cards, follows while it can, and declarer leads
// every trick from North or South until both are out). The tricks, and so
// whether the target was made, are counted here. The one number taken from
// the app is `kept`, the share of the best line's chance your cards kept: the
// solver that grades it takes far longer than a Worker may, so it is only
// range-checked here, and research/ can grade the stored play again offline.
import puzzles from '../../../data/suit_puzzles.json';
import { ORDER, parseHolding, winner, type DSeat, type PSeat, type Play } from '../../../frontend/src/lib/engine/suitCombos';

interface Puzzle { id: number; north: string; south: string; target: number; chance: number; difficulty: number; level: string }
const PUZZLES = new Map((puzzles as Puzzle[]).map((p) => [p.id, p]));

export const SUIT_SCHEMA = `CREATE TABLE IF NOT EXISTS suit_plays (
  id INTEGER PRIMARY KEY,
  day TEXT NOT NULL,
  app TEXT NOT NULL,
  puzzle_id INTEGER NOT NULL,
  level TEXT NOT NULL,
  target INTEGER NOT NULL,
  west TEXT NOT NULL,
  tricks INTEGER NOT NULL,
  made INTEGER NOT NULL,
  kept REAL NOT NULL,
  best REAL NOT NULL,
  difficulty REAL NOT NULL,
  plays TEXT NOT NULL
)`;

export interface SuitRow {
  day: string;
  app: string;
  puzzle_id: number;
  level: string;
  target: number;
  west: string;
  tricks: number;
  made: number;
  kept: number;
  best: number;
  difficulty: number;
  plays: string;
}

export const SUIT_COLUMNS: (keyof SuitRow)[] = ['day', 'app', 'puzzle_id', 'level', 'target', 'west', 'tricks', 'made',
  'kept', 'best', 'difficulty', 'plays'];
export const SUIT_INSERT = `INSERT INTO suit_plays (${SUIT_COLUMNS.join(', ')}) VALUES (${SUIT_COLUMNS.map(() => '?').join(', ')})`;

const R = '23456789TJQKA';
const ALL = (1 << 13) - 1;

/** Replay a play string: the tricks declarer won, or null if any card is wrong. */
export function replaySuit(north: number, south: number, west: number, plays: string): number | null {
  const hands: Record<PSeat, number> = { N: north, S: south, W: west, E: ALL & ~north & ~south & ~west };
  const tricks = plays.split(' / ');
  if (tricks.length > 13) return null;
  let won = 0;
  for (const t of tricks) {
    if (!hands.N && !hands.S) return null;           // a trick after declarer ran out
    const cards = t.split(' ');
    if (cards.length !== 4) return null;
    const leader = cards[0][0];
    if (leader !== 'N' && leader !== 'S') return null;
    const order = ORDER[leader as DSeat];
    const trick: Play[] = [];
    for (let k = 0; k < 4; k++) {
      const tok = cards[k];
      if (tok.length !== 2 || tok[0] !== order[k]) return null;
      const seat = order[k];
      if (tok[1] === '-') {
        if (hands[seat]) return null;                 // a discard while holding the suit
        if (k === 0) return null;                     // a lead needs a card
        trick.push([seat, null]);
        continue;
      }
      const r = R.indexOf(tok[1]);
      if (r < 0 || !(hands[seat] >> r & 1)) return null;
      hands[seat] &= ~(1 << r);
      trick.push([seat, r]);
    }
    const w = winner(trick);
    if (w === 'N' || w === 'S') won++;
  }
  return hands.N || hands.S ? null : won;             // played out to the end
}

/** The row for one shared puzzle, or why it was refused. */
export function suitRowFor(b: Record<string, unknown>, day: string): SuitRow | string {
  const s = b.suit as Record<string, unknown> | undefined;
  if (typeof s !== 'object' || s === null) return 'suit';
  const p = PUZZLES.get(s.puzzle as number);
  if (!p) return 'puzzle';
  if (typeof s.west !== 'string' || !/^([2-9TJQKA]{1,13}|-)$/.test(s.west)) return 'west';
  const north = parseHolding(p.north), south = parseHolding(p.south);
  const west = s.west === '-' ? 0 : parseHolding(s.west);
  const ranks = s.west === '-' ? [] : [...s.west].map((c) => R.indexOf(c));
  if (ranks.some((r, i) => i > 0 && r >= ranks[i - 1])) return 'west';   // high to low, each once
  if (west & (north | south)) return 'west';
  if (typeof s.plays !== 'string' || s.plays.length > 400) return 'plays';
  const tricks = replaySuit(north, south, west, s.plays);
  if (tricks === null) return 'plays';
  if (typeof s.kept !== 'number' || !Number.isFinite(s.kept) || s.kept < 0 || s.kept > 1) return 'kept';
  return {
    day, app: b.app as string, puzzle_id: p.id, level: p.level, target: p.target, west: s.west,
    tricks, made: tricks >= p.target ? 1 : 0, kept: s.kept, best: p.chance, difficulty: p.difficulty, plays: s.plays,
  };
}
