// The multiplayer table's messages, imported by the server and the browser.
// JSON over one WebSocket; every message has a `type`. A client message is
// parsed with `parseClientMessage`, which refuses anything not exactly one of
// the shapes below: the server never trusts a field it didn't check.
//
// The server answers every change with the seat's whole `TableView` (a few
// KB), rather than deltas: nothing to get out of step, and a reconnect is the
// same message as any other update.
import { RANKS, SUITS, type Card, type Seat, type Side, type Suit, type Vulnerability } from '../engine/card';
import { PLAYERS, type CallRecord, type Contract, type Play } from '../engine/auction';
import type { ScoreResult } from '../engine/scoring';
import type { TrickLog } from '../engine/challenge';
import type { HistoryRecord } from '../saves';
import { TABLE_GAMES, type Ruleset } from '../engine/rulesets';

const isGame = (g: unknown): boolean => typeof g === 'string' && (TABLE_GAMES as readonly string[]).includes(g);

export const PROTOCOL_VERSION = 1;
/** Inbound messages longer than this close the socket. */
export const MAX_MESSAGE_BYTES = 2048;
export const NAME_MAX = 20;
/** Table ids are 128 random bits as unpadded base64url. */
export const TABLE_ID_RE = /^[A-Za-z0-9_-]{22}$/;
const TOKEN_RE = /^[A-Za-z0-9_-]{22}$/;
const INTENT_RE = /^[A-Za-z0-9_-]{1,40}$/;

export type ClientMessage =
  | { type: 'hello'; v: number; token?: string }
  | { type: 'join'; name: string }
  | { type: 'sit'; seat: Seat }
  | { type: 'stand' }
  | { type: 'call'; id: string; at: number; call: string; alert?: string }
  | { type: 'card'; id: string; at: number; seat: Seat; card: Card }
  // Declarer claims this many of the tricks left, on lead (claim.ts checks it).
  | { type: 'claim'; id: string; at: number; tricks: number }
  | { type: 'deal' }
  // A new match from board 1, optionally of the other game (the host's pick).
  | { type: 'rematch'; game?: Ruleset }
  // The host picks the game before the first board (a new match after that is a rematch).
  | { type: 'game'; game: Ruleset }
  | { type: 'robot'; seat: Seat }
  | { type: 'reclaim' }
  | { type: 'lock'; locked: boolean }
  | { type: 'remove'; player: string }
  | { type: 'ping' }
  // For the game log (MULTIPLAYER_PLAN.md, "Game logs"): a person's "Report a
  // problem", and an error the page caught. Stored, never shown in the app.
  | { type: 'report'; note: string; client: ClientInfo }
  | { type: 'oops'; message: string; where: string; client: ClientInfo };

/** What only the browser knows, sent with a report or an error: which layout
 *  it drew, how big, which build, and which moment of the board it showed
 *  (a held trick or contract can trail the server). */
export interface ClientInfo {
  layout: 'phone' | 'desktop';
  width: number;
  height: number;
  ua: string;
  build: string;
  /** The board and action count on screen, and the moment held there. */
  board: number | null;
  shownAt: number | null;
  hold: 'none' | 'contract' | 'trick';
}

export const NOTE_MAX = 500;

export type ErrorCode =
  | 'bad_message' | 'version' | 'no_table' | 'bad_token' | 'not_joined' | 'locked' | 'full'
  | 'seat_taken' | 'not_your_turn' | 'illegal' | 'stale' | 'not_host' | 'not_now' | 'rate' | 'resting';

/** The socket close code for "the table server is resting": the host has used
 *  its daily allowance (Cloudflare's Free plan) until restingUntil(). */
export const RESTING_CLOSE = 4003;

/** The socket close code for "nobody here has done anything for a while": a
 *  host that bills by the hour an open socket keeps a table awake (Cloudflare)
 *  closes idle sockets, and the app offers "Carry on". */
export const IDLE_CLOSE = 4005;

/** When a host's daily allowance comes back: Cloudflare resets the Free
 *  plan's daily limits at 00:00 UTC. */
export function restingUntil(now: number): number {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
}

/** restingUntil in the reader's own time, for the app: "5:00 PM". */
export function restingAt(now: number, locale?: string, timeZone?: string): string {
  return new Date(restingUntil(now)).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit', timeZone });
}

export type ServerMessage =
  | { type: 'welcome'; playerId: string | null; token?: string }
  | { type: 'view'; view: TableView }
  | { type: 'error'; id?: string; code: ErrorCode; message: string }
  | { type: 'pong' };

export interface SeatView {
  /** The person sitting there; null when it's a robot's seat. */
  name: string | null;
  playerId: string | null;
  connected: boolean;
  /** A robot plays the seat for now: empty, or handed over. */
  robot: boolean;
  /** The seat's player has been gone long enough for a robot to take over. */
  away: boolean;
  ready: boolean;
}

export interface BoardView {
  /** The board's number in this match. */
  num: number;
  /** The board's game: present only for Belt (engine/rulesets.ts). */
  ruleset?: Ruleset;
  /** The table's own count of boards, which a rematch doesn't reset: tells
   *  one board from another. */
  serial: number;
  dealer: Seat;
  vulnerability: Vulnerability;
  phase: 'bidding' | 'playing' | 'done';
  calls: CallRecord[];
  /** The alerts this seat may see now (all of them once the board is over). */
  alerts: Record<number, string>;
  /** The cards this seat can see; every other hand is empty. */
  hands: Record<Seat, Card[]>;
  counts: Record<Seat, number>;
  contract: Contract | null;
  passedOut: boolean;
  /** The trick in progress; empty between tricks. */
  trick: Play[];
  tricksLog: TrickLog[];
  tricksTaken: Record<Side, number>;
  result: ScoreResult | null;
  /** The seat whose call or card is awaited, and the seat that chooses it
   *  (the declarer, for dummy). */
  toAct: Seat | null;
  actor: Seat | null;
  /** Actions on the board so far: what an intent's `at` must equal. */
  at: number;
  /** The whole board, once it's over: what History saves. */
  record: HistoryRecord | null;
}

export interface TableView {
  tableId: string;
  /** The table's game, picked when it was opened: present only for Belt. */
  ruleset?: Ruleset;
  /** Rises with every change at the table. */
  version: number;
  you: { playerId: string | null; seat: Seat | null; isHost: boolean };
  seats: Record<Seat, SeatView>;
  /** People at the table without a seat. */
  watching: string[];
  locked: boolean;
  board: BoardView | null;
  /** The match so far, board by board (MP12). */
  score: ScoreLine[];
}

/** One finished board on the table's score sheet. Public: the whole table
 *  saw it end. */
export interface ScoreLine {
  /** The board's number in the match. */
  num: number;
  /** Level, strain and any double, as '4S' or '3NTX'; null when passed out. */
  contract: string | null;
  declarer: Seat | null;
  /** Tricks over the contract, or under it (negative). */
  diff: number;
  /** Points to N/S (negative when E/W scored). */
  ns: number;
}

// ── Parsing ──────────────────────────────────────────────────────────────────

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isSeat = (v: unknown): v is Seat => PLAYERS.includes(v as Seat);
const isStr = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;
const isCount = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) < 1000;
const isCall = (v: unknown): v is string =>
  typeof v === 'string' && (v === 'Pass' || v === 'X' || v === 'XX' || /^[1-7](C|D|H|S|NT)$/.test(v));
const isCard = (v: unknown): v is Card =>
  isObj(v) && SUITS.includes(v.suit as Suit) && RANKS.includes(v.rank as string)
  && Object.keys(v).length === 2;

/** Only these keys, so nothing unexpected rides along into the state. */
function keys(m: Record<string, unknown>, allowed: string[]): boolean {
  return Object.keys(m).every((k) => allowed.includes(k));
}

const isSize = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) < 100_000;
const isNumOrNull = (v: unknown): v is number | null => v === null || isCount(v);

function parseClient(v: unknown): ClientInfo | null {
  if (!isObj(v) || !keys(v, ['layout', 'width', 'height', 'ua', 'build', 'board', 'shownAt', 'hold'])) return null;
  if (v.layout !== 'phone' && v.layout !== 'desktop') return null;
  if (!isSize(v.width) || !isSize(v.height) || !isStr(v.ua, 200) || !isStr(v.build, 40)) return null;
  if (!isNumOrNull(v.board) || !isNumOrNull(v.shownAt)) return null;
  if (v.hold !== 'none' && v.hold !== 'contract' && v.hold !== 'trick') return null;
  return {
    layout: v.layout, width: v.width, height: v.height, ua: v.ua, build: v.build,
    board: v.board, shownAt: v.shownAt, hold: v.hold,
  };
}

/** The message, or null if it isn't exactly a known one. */
export function parseClientMessage(raw: string): ClientMessage | null {
  if (raw.length > MAX_MESSAGE_BYTES) return null;
  let m: unknown;
  try {
    m = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObj(m) || typeof m.type !== 'string') return null;
  switch (m.type) {
    case 'hello':
      if (!keys(m, ['type', 'v', 'token']) || !Number.isInteger(m.v)) return null;
      if (m.token !== undefined && !(typeof m.token === 'string' && TOKEN_RE.test(m.token))) return null;
      return { type: 'hello', v: m.v as number, ...(m.token ? { token: m.token as string } : {}) };
    case 'join':
      if (!keys(m, ['type', 'name']) || !isStr(m.name, 200)) return null;
      return { type: 'join', name: m.name };
    case 'sit':
      if (!keys(m, ['type', 'seat']) || !isSeat(m.seat)) return null;
      return { type: 'sit', seat: m.seat };
    case 'robot':
      if (!keys(m, ['type', 'seat']) || !isSeat(m.seat)) return null;
      return { type: 'robot', seat: m.seat };
    case 'call':
      if (!keys(m, ['type', 'id', 'at', 'call', 'alert'])) return null;
      if (!isStr(m.id, 40) || !INTENT_RE.test(m.id) || !isCount(m.at) || !isCall(m.call)) return null;
      if (m.alert !== undefined && !isStr(m.alert, 500)) return null;
      return { type: 'call', id: m.id, at: m.at, call: m.call, ...(m.alert ? { alert: m.alert as string } : {}) };
    case 'card':
      if (!keys(m, ['type', 'id', 'at', 'seat', 'card'])) return null;
      if (!isStr(m.id, 40) || !INTENT_RE.test(m.id) || !isCount(m.at) || !isSeat(m.seat) || !isCard(m.card)) return null;
      return { type: 'card', id: m.id, at: m.at, seat: m.seat, card: { suit: m.card.suit as Suit, rank: m.card.rank as string } };
    case 'claim':
      if (!keys(m, ['type', 'id', 'at', 'tricks'])) return null;
      if (!isStr(m.id, 40) || !INTENT_RE.test(m.id) || !isCount(m.at) || !isCount(m.tricks) || (m.tricks as number) > 13) return null;
      return { type: 'claim', id: m.id, at: m.at, tricks: m.tricks as number };
    case 'lock':
      if (!keys(m, ['type', 'locked']) || typeof m.locked !== 'boolean') return null;
      return { type: 'lock', locked: m.locked };
    case 'remove':
      if (!keys(m, ['type', 'player']) || !isStr(m.player, 40)) return null;
      return { type: 'remove', player: m.player };
    case 'rematch':
      if (!keys(m, ['type', 'game'])) return null;
      if (m.game !== undefined && !isGame(m.game)) return null;
      return { type: 'rematch', ...(m.game !== undefined ? { game: m.game as Ruleset } : {}) };
    case 'game':
      if (!keys(m, ['type', 'game']) || !isGame(m.game)) return null;
      return { type: 'game', game: m.game as Ruleset };
    case 'stand': case 'deal': case 'reclaim': case 'ping':
      if (!keys(m, ['type'])) return null;
      return { type: m.type };
    case 'report': {
      if (!keys(m, ['type', 'note', 'client']) || !isStr(m.note, NOTE_MAX)) return null;
      const client = parseClient(m.client);
      return client ? { type: 'report', note: m.note, client } : null;
    }
    case 'oops': {
      if (!keys(m, ['type', 'message', 'where', 'client']) || !isStr(m.message, 300) || !isStr(m.where, 600)) return null;
      const client = parseClient(m.client);
      return client ? { type: 'oops', message: m.message, where: m.where, client } : null;
    }
    default:
      return null;
  }
}

/** Control, zero-width, invisible-filler and bidi-override characters, built from code points
 *  so the source holds none of them. */
const INVISIBLE = new RegExp(`[${[[0x00, 0x1f], [0x7f, 0x9f], [0xad, 0xad], [0x200b, 0x200f], [0x2028, 0x202e], [0x2060, 0x2069],
  [0x3164, 0x3164], [0xfeff, 0xfeff]]
  .map(([a, b]) => `${String.fromCharCode(a)}-${String.fromCharCode(b)}`).join('')}]`, 'g');

/** A display name: one line, no control characters, at most 20 characters.
 *  Empty after cleaning means refused. Svelte escapes it when shown. */
export function cleanName(text: string): string {
  const flat = text.replace(INVISIBLE, ' ');
  return [...flat.replace(/\s+/g, ' ').trim()].slice(0, NAME_MAX).join('').trim();
}

/** A report's note or an error's text, for the log: line breaks kept, every
 *  other invisible character a space, at most `max` characters. The log is
 *  read in an export (JSON-escaped), never shown in the app. */
export function cleanNote(text: string, max = NOTE_MAX): string {
  return [...text.split(/\r?\n/).map((l) => l.replace(INVISIBLE, ' ').replace(/[ \t]+$/, '')).join('\n').trim()]
    .slice(0, max).join('');
}
