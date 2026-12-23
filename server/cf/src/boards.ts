// Finished boards the app shares, anonymously (docs/SHARED_BOARDS.md), into
// the D1 database `bridge_boards`: one row per board, so the robots can be
// studied on everyone's play, not only on boards we deal ourselves.
//
// A score is stored only if the server can stand behind it (grading.ts): the
// player's own score, losses and par are worked out here from the board and
// the deal, never taken from the request, and the robot's score must be a
// result that can happen on that deal.
//
// What a row never holds: an address, a name, an id of a player or a device,
// or any text a person typed. The app sends none of those, and this file
// rebuilds every row from the board itself, so a forged request can't add
// one either: the LIN is re-parsed and written again without names or
// alerts, the calls are replayed, and every number is range-checked. The day
// comes from this clock, never the client's.
//
// Free plan: D1 allows 100,000 rows written and 5 M read a day, apart from the
// Durable Object allowance the tables use.
import { fromLin, toLin } from '../../../frontend/src/lib/lin';
import {
  AuctionState, DEALER_ROTATION, VUL_ROTATION, type Contract,
} from '../../../frontend/src/lib/engine/auction';
import type { HistoryRecord } from '../../../frontend/src/lib/saves';
import {
  MAX_SHARE_BATCH, MAX_SHARE_BYTES, SHARE_MODES, type SharedBoard,
} from '../../../frontend/src/lib/shareRecord';
import { BELT, BELTED, RULESETS, SECOND_HIGHEST, type Ruleset } from '../../../frontend/src/lib/engine/rulesets';
import { SUIT_ADD_COLUMNS, SUIT_COLUMNS, SUIT_INSERT, SUIT_SCHEMA, suitRowFor, type SuitRow } from './suitPlays';
import {
  challengeGrade, isChallengeHands, isTrainingDeal, possibleRobotGrade, possibleTrainingRobot, trainingScores,
} from './grading';

/** The table, made on first use (no migration step in the deploy). The
 *  columns are what docs/SHARED_BOARDS.md explains and its queries read. */
export const SCHEMA = `CREATE TABLE IF NOT EXISTS boards (
  id INTEGER PRIMARY KEY,
  day TEXT NOT NULL,
  mode TEXT NOT NULL,
  app TEXT NOT NULL,
  deal_id INTEGER,
  board_num INTEGER NOT NULL,
  dealer TEXT NOT NULL,
  vul TEXT NOT NULL,
  auction TEXT NOT NULL,
  contract TEXT,
  declarer TEXT,
  tricks INTEGER,
  ns_score INTEGER,
  you REAL,
  robot REAL,
  margin REAL,
  your_bidding_loss REAL,
  your_play_loss REAL,
  robot_bidding_loss REAL,
  robot_play_loss REAL,
  par REAL,
  lin TEXT,
  claimed INTEGER,
  ruleset TEXT
)`;

/** `claimed` (2026-12-07) and `ruleset` (2026-12-21) came after the table was
 *  first made: added to an older table on first use, and a table that has
 *  them already says so. An older row's ruleset is null: second highest. */
const ADD_COLUMNS = ['ALTER TABLE boards ADD COLUMN claimed INTEGER', 'ALTER TABLE boards ADD COLUMN ruleset TEXT'];

/** One row, as inserted (the column order of INSERT below). */
export interface BoardRow {
  day: string;
  mode: string;
  app: string;
  deal_id: number | null;
  board_num: number;
  dealer: string;
  vul: string;
  auction: string;
  contract: string | null;
  declarer: string | null;
  tricks: number | null;
  ns_score: number | null;
  you: number | null;
  robot: number | null;
  margin: number | null;
  your_bidding_loss: number | null;
  your_play_loss: number | null;
  robot_bidding_loss: number | null;
  robot_play_loss: number | null;
  par: number | null;
  lin: string | null;
  /** 1 when declarer claimed before trick 13, 0 when every card was played;
   *  null with no play (training, passed out). A claim in the LIN is taken
   *  as sent, never checked here. */
  claimed: number | null;
  /** The game: 'second_highest', 'belt' (Buy it or belt it) or
   *  'second_highest_belt' (Second highest, belted). */
  ruleset: Ruleset;
}

const COLUMNS: (keyof BoardRow)[] = ['day', 'mode', 'app', 'deal_id', 'board_num', 'dealer', 'vul', 'auction',
  'contract', 'declarer', 'tricks', 'ns_score', 'you', 'robot', 'margin', 'your_bidding_loss', 'your_play_loss',
  'robot_bidding_loss', 'robot_play_loss', 'par', 'lin', 'claimed', 'ruleset'];
const INSERT = `INSERT INTO boards (${COLUMNS.join(', ')}) VALUES (${COLUMNS.map(() => '?').join(', ')})`;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
/** The app's version, as it sends it. */
const APP = /^[0-9a-z.-]{1,20}$/;
const isId = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) < 100_000;
/** A score or a loss: bridge points, never past a grand slam redoubled. */
const isPoints = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 10_000;

export const contractText = (c: Contract | null): string | null =>
  c ? `${c.level}${c.strain}${c.doubled === 'None' ? '' : c.doubled}` : null;

/** The calls as one string, from the dealer: "1C P 1H X ...". */
const callsText = (calls: [string, string][]): string => calls.map(([, c]) => (c === 'Pass' ? 'P' : c)).join(' ');

/** N/S's score on a played board, or null. */
function nsScore(r: HistoryRecord): number | null {
  if (r.passed_out) return 0;
  if (!r.result) return null;
  return r.result.winner === 'N/S' ? r.result.points : -r.result.points;
}

/** The row for one shared board (a Suit play puzzle goes to its own table), or why it was refused. */
export function rowFor(b: unknown, day: string): BoardRow | SuitRow | string {
  if (!isObject(b) || b.v !== 1) return 'not a board';
  const mode = b.mode as string;
  if (!SHARE_MODES.includes(mode as SharedBoard['mode'])) return 'mode';
  if (typeof b.app !== 'string' || !APP.test(b.app)) return 'app';
  // The game: left out is second highest (and every board before Belt);
  // Belt and Second highest, belted say so. Their deals, rules and par are
  // their own. Suit play is second highest's in both second highest games.
  if (b.ruleset !== undefined && b.ruleset !== BELT && b.ruleset !== BELTED) return 'ruleset';
  if (b.ruleset === BELTED && mode === 'suit') return 'ruleset';
  const ruleset: Ruleset = b.ruleset === BELT ? BELT : b.ruleset === BELTED ? BELTED : SECOND_HIGHEST;
  const empty = {
    day, mode, app: b.app, deal_id: null, contract: null, declarer: null, tricks: null, ns_score: null,
    you: null, robot: null, margin: null, your_bidding_loss: null, your_play_loss: null,
    robot_bidding_loss: null, robot_play_loss: null, par: null, lin: null, claimed: null, ruleset,
  };

  if (mode === 'suit') return suitRowFor(b, day, ruleset);

  if (mode === 'training') {
    // Bidding only: the deal is data/training_deals.json's `deal_id`, dealt
    // as board `board_num`, so only the calls are sent. Your score and par
    // are worked out here; the robots' score must be one the deal allows.
    const t = b.training;
    if (!isId(b.deal_id) || !isTrainingDeal(b.deal_id, ruleset)) return 'deal';
    if (!Number.isInteger(b.board_num) || (b.board_num as number) < 1 || (b.board_num as number) > 1e6) return 'board';
    if (!Array.isArray(b.calls) || b.calls.length > 100 || !b.calls.every((c) => typeof c === 'string' && c.length <= 4)) return 'calls';
    if (!isObject(t) || !isPoints(t.robot_score)) return 'training';
    const n = b.board_num as number;
    const auction = new AuctionState(DEALER_ROTATION[(n - 1) % 4], VUL_ROTATION[(n - 1) % 16], ruleset);
    try {
      for (const c of b.calls as string[]) auction.applyCall(auction.currentPlayer(), c);
    } catch {
      return 'calls';
    }
    if (!auction.isComplete) return 'calls';
    const contract = auction.getContract();
    if (!possibleTrainingRobot(b.deal_id, auction.vulnerability, t.robot_score, ruleset)) return 'robot';
    const { score, par } = trainingScores(b.deal_id, contract, auction.vulnerability, ruleset);
    return {
      ...empty, deal_id: b.deal_id, board_num: n, dealer: auction.dealer, vul: auction.vulnerability,
      auction: callsText(auction.calls), contract: contractText(contract), declarer: contract?.declarer ?? null,
      you: score, robot: t.robot_score, margin: score - t.robot_score, par,
    };
  }

  // Solo and challenge: the whole board as LIN, replayed under this game's
  // rules (fromLin refuses an illegal call or card), then written again.
  if (typeof b.lin !== 'string' || b.lin.length > 4000) return 'lin';
  let r: HistoryRecord;
  try {
    r = fromLin(b.lin, ruleset);
  } catch {
    return 'lin';
  }
  const row: BoardRow = {
    ...empty, board_num: r.board_num, dealer: r.dealer, vul: r.vulnerability,
    auction: callsText(r.auction_calls), contract: contractText(r.contract), declarer: r.contract?.declarer ?? null,
    tricks: r.contract ? r.tricks_taken[r.contract.side] : null, ns_score: nsScore(r),
    lin: toLin({ ...r, bid_alerts: {} }),
    claimed: r.contract ? (r.tricks_log.length < 13 ? 1 : 0) : null,
  };
  if (mode === 'challenge') {
    // The deal must be the one `deal_id` names; your numbers are graded here
    // as the app grades them, and the robot's must be a grade the deal allows.
    const c = b.challenge;
    if (!isId(b.deal_id) || !isChallengeHands(b.deal_id, r.initial_hands, ruleset)) return 'deal';
    if (!isObject(c) || !isPoints(c.robot) || !isPoints(c.robot_bidding_loss) || !isPoints(c.robot_play_loss)) return 'challenge';
    const g = challengeGrade(b.deal_id, r.contract, r.tricks_taken, r.vulnerability, ruleset);
    if (!possibleRobotGrade(b.deal_id, r.vulnerability, c.robot, c.robot_bidding_loss, c.robot_play_loss, ruleset, g.par.score)) return 'robot';
    Object.assign(row, {
      deal_id: b.deal_id, you: g.actual, robot: c.robot, margin: g.actual - c.robot,
      your_bidding_loss: g.bidding_loss, your_play_loss: g.play_loss,
      robot_bidding_loss: c.robot_bidding_loss, robot_play_loss: c.robot_play_loss, par: g.par.score,
    });
  }
  return row;
}

/** A refused board, for the count of what is being dropped (visits.ts): why,
 *  its game and the app that sent it. The request is anyone's, so a game or a
 *  version that isn't one reads as '?'. */
export interface Refusal { reason: string; game: string; app: string }

function refusal(reason: string, b?: unknown): Refusal {
  const { ruleset, app } = isObject(b) ? b : {} as Record<string, unknown>;
  const game = ruleset === undefined && isObject(b) ? SECOND_HIGHEST : ruleset;
  return {
    reason, game: (RULESETS as readonly unknown[]).includes(game) ? game as string : '?',
    app: typeof app === 'string' && APP.test(app) ? app : '?',
  };
}

let ready: Promise<unknown> | null = null;

/** The rows of a batch the app sent, and why any board was refused; a
 *  refused board is skipped, never the batch. */
export function rowsFor(text: string, now = new Date()): { rows: (BoardRow | SuitRow)[]; refused: Refusal[] } {
  if (text.length > MAX_SHARE_BYTES) return { rows: [], refused: [refusal('too big')] };
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return { rows: [], refused: [refusal('not JSON')] };
  }
  const boards = isObject(body) && Array.isArray(body.boards) ? body.boards.slice(0, MAX_SHARE_BATCH) : [];
  const day = now.toISOString().slice(0, 10);
  const rows: (BoardRow | SuitRow)[] = [];
  const refused: Refusal[] = [];
  for (const b of boards) {
    const row = rowFor(b, day);
    if (typeof row === 'string') refused.push(refusal(row, b));
    else rows.push(row);
  }
  return { rows, refused };
}

const isSuitRow = (row: BoardRow | SuitRow): row is SuitRow => 'puzzle_id' in row;

/** Write rows, making the tables on first use. */
export async function insertRows(db: D1Database, rows: (BoardRow | SuitRow)[]): Promise<void> {
  if (!rows.length) return;
  ready ??= db.batch([db.prepare(SCHEMA), db.prepare(SUIT_SCHEMA)])
    .then(() => Promise.all([...ADD_COLUMNS, ...SUIT_ADD_COLUMNS].map((sql) => db.prepare(sql).run().catch((e: unknown) => {
      if (!/duplicate column/i.test(String(e))) throw e;
    }))))
    .catch((e) => { ready = null; throw e; });
  await ready;
  await db.batch(rows.map((row) => isSuitRow(row)
    ? db.prepare(SUIT_INSERT).bind(...SUIT_COLUMNS.map((k) => row[k]))
    : db.prepare(INSERT).bind(...COLUMNS.map((k) => row[k]))));
}

/** Store a batch the app sent. Returns how many rows went in. */
export async function storeBoards(db: D1Database, text: string, now = new Date()): Promise<{ stored: number; refused: string[] }> {
  const { rows, refused } = rowsFor(text, now);
  await insertRows(db, rows);
  return { stored: rows.length, refused: refused.map((r) => r.reason) };
}
