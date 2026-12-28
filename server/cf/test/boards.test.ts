// Shared finished boards (src/boards.ts): what a row holds, what is refused,
// and a batch through the Worker into D1 (in workerd) and back out.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unstable_dev, type Unstable_DevWorker } from 'wrangler';
import { rowFor, rowsFor, storeBoards, type BoardRow } from '../src/boards';
import { possibleRobotGrade, possibleTrainingRobot } from '../src/grading';
import { playedShare, trainingShare, type SharedBoard } from '../../../frontend/src/lib/shareRecord';
import { fromLin, toLin } from '../../../frontend/src/lib/lin';
import { ddTricks, dealIds, grade, par, robotTable } from '../../../frontend/src/lib/engine/challenge';
import { contractScore, robotAuction, trainingDealIds, trainingDeals, trainingPar } from '../../../frontend/src/lib/trainingDeals';
import type { ChallengeLogEntry, HistoryRecord } from '../../../frontend/src/lib/saves';
import type { CallRecord } from '../../../frontend/src/lib/engine/auction';
import { BELT, BELTED, SECOND_HIGHEST, type Ruleset } from '../../../frontend/src/lib/engine/rulesets';
import { setSampledCards } from '../../../frontend/src/lib/engine/belt';

const DAY = '2026-11-28';
const RANKS = 'AKQJT98765432';
/** Board 1 (North deals, nobody vulnerable): each hand holds one suit, South
 *  the spades. South opens 1♠ and takes all 13: a ruff of every heart lead,
 *  then a lone spade, since a single card of the winning suit wins. */
function soloLin(): string {
  const parts = [`pn|South,West,North,East|st||md|3S${RANKS},H${RANKS},D${RANKS},C${RANKS}|rh||ah|Board 1|sv|o|`];
  for (const c of ['p', 'p', '1S', 'p', 'p', 'p']) parts.push(`mb|${c}|`);
  // A self-alert on South's opening, with typed text: it must not survive.
  parts.push('an|my secret note|pg||');
  for (let t = 0; t < 13; t++) {
    const r = RANKS[t];
    const trick = t === 0 ? [`H${r}`, `D${r}`, `C${r}`, `S${r}`] : [`S${r}`, `H${r}`, `D${r}`, `C${r}`];
    parts.push(...trick.map((c) => `pc|${c}|`), 'pg||');
  }
  return parts.join('');
}

const solo = (): SharedBoard => ({ v: 1, mode: 'solo', app: '0.1.9-alpha', lin: soloLin() });

/** Challenge deal 17 played by the robots in all four seats, as board 1: a
 *  real board on a real deal, with the app's own grade of it. */
const CHALLENGE_ID = 17;
const table = robotTable(CHALLENGE_ID, 'North', 'None');
const robotRecord: HistoryRecord = {
  board_num: 1, dealer: 'North', vulnerability: 'None', initial_hands: table.initial_hands,
  auction_calls: table.calls, bid_alerts: {}, contract: table.contract, passed_out: table.contract === null,
  tricks_log: table.tricks_log, tricks_taken: table.tricks_taken, result: table.result,
} as HistoryRecord;
const robotGrade = grade(CHALLENGE_ID, 'N/S', table.contract, table.declarer_tricks, 'None');
const honest: ChallengeLogEntry = {
  deal_id: CHALLENGE_ID, board_num: 1, you: robotGrade.actual, robot: robotGrade.actual, margin: 0,
  your_bidding_loss: robotGrade.bidding_loss, your_play_loss: robotGrade.play_loss,
  robot_bidding_loss: robotGrade.bidding_loss, robot_play_loss: robotGrade.play_loss,
};
const challengeBoard = (entry: Partial<ChallengeLogEntry> = {}): SharedBoard =>
  playedShare(robotRecord, { ...honest, ...entry });

/** Training deal 5 as board 1: South opens 1♠ and everyone passes. */
const TRAINING_CALLS: CallRecord[] = [['North', 'Pass'], ['East', 'Pass'], ['South', '1S'], ['West', 'Pass'], ['North', 'Pass'], ['East', 'Pass']];
const robotTrainingScore = contractScore(5, robotAuction(5, 1).robots.getContract()).score;

describe('a shared board becomes one anonymous row', () => {
  it('stores a solo board from its LIN, written again without names or alerts', () => {
    const row = rowFor(solo(), DAY) as BoardRow;
    expect(typeof row).toBe('object');
    expect(row).toMatchObject({
      day: DAY, mode: 'solo', app: '0.1.9-alpha', board_num: 1, dealer: 'North', vul: 'None',
      auction: 'P P 1S P P P', contract: '1S', declarer: 'South', tricks: 13, deal_id: null, you: null,
    });
    expect(row.ns_score).toBe(fromLin(soloLin()).result!.points);
    expect(row.lin).not.toContain('secret');
    expect(row.lin).not.toMatch(/\|an\|/);
    expect(fromLin(row.lin!).tricks_taken['N/S']).toBe(13);
    expect(row.claimed).toBe(0);
  });

  it('marks a board that ended in a claim', () => {
    // The same board, claimed after six tricks: South takes all 13.
    const cut = soloLin().split('pg||').slice(0, 7).join('pg||') + 'pg||mc|13|';
    const row = rowFor({ ...solo(), lin: cut }, DAY) as BoardRow;
    expect(row).toMatchObject({ contract: '1S', tricks: 13, claimed: 1 });
    expect(row.lin).toContain('mc|13|');
  });

  it('builds the same board from a Hand history record as the app does', () => {
    const record = fromLin(soloLin());
    const shared = playedShare({ ...record, label: 'my label' }, null);
    expect(shared.lin).not.toContain('secret');
    expect(shared.lin).not.toContain('my label');
    expect((rowFor(shared, DAY) as BoardRow).lin).toBe(shared.lin);
  });

  it('grades a challenge board itself, and takes the robot\'s grade only if the deal allows it', () => {
    // What the app sends for itself is ignored: the server grades the board.
    const row = rowFor(challengeBoard({ you: 9999, your_bidding_loss: -500, your_play_loss: 0 }), DAY) as BoardRow;
    expect(typeof row).toBe('object');
    expect(row).toMatchObject({
      mode: 'challenge', deal_id: CHALLENGE_ID, you: robotGrade.actual, robot: robotGrade.actual, margin: 0,
      your_bidding_loss: robotGrade.bidding_loss, your_play_loss: robotGrade.play_loss,
      robot_bidding_loss: robotGrade.bidding_loss, robot_play_loss: robotGrade.play_loss, par: robotGrade.par.score,
    });
    // Another deal's id: the cards aren't that deal's.
    expect(rowFor(challengeBoard({ deal_id: CHALLENGE_ID + 1 }), DAY)).toBe('deal');
    expect(rowFor({ ...challengeBoard(), deal_id: 99_999 }, DAY)).toBe('deal');
    expect(rowFor({ ...solo(), mode: 'challenge', deal_id: CHALLENGE_ID, challenge: honest }, DAY)).toBe('deal');
    // A robot score no result on this deal gives, or losses that don't add up.
    expect(rowFor(challengeBoard({ robot: 123 }), DAY)).toBe('robot');
    expect(rowFor(challengeBoard({ robot_play_loss: honest.robot_play_loss + 10 }), DAY)).toBe('robot');
    expect(rowFor(challengeBoard({ robot: -7600, robot_bidding_loss: 50, robot_play_loss: 20 }), DAY)).toBe('robot');
    // Passed out: no score, no play loss, the whole par lost in the bidding.
    const passed = rowFor(challengeBoard({ robot: 0, robot_play_loss: 0, robot_bidding_loss: robotGrade.par.score }), DAY) as BoardRow;
    expect(passed).toMatchObject({ robot: 0, robot_bidding_loss: robotGrade.par.score });
  });

  it('scores a training board itself, and takes the robots\' score only if the deal allows it', () => {
    const b = trainingShare(5, 1, TRAINING_CALLS, { score: 9999, par: 9999, robotScore: robotTrainingScore });
    const row = rowFor(b, DAY) as BoardRow;
    const you = contractScore(5, { level: 1, strain: 'S', declarer: 'South', side: 'N/S', tricks_needed: 7, doubled: 'None', vulnerability: 'None' } as never).score;
    expect(row).toMatchObject({ mode: 'training', deal_id: 5, board_num: 1, auction: 'P P 1S P P P', contract: '1S',
      declarer: 'South', you, robot: robotTrainingScore, margin: you - robotTrainingScore,
      par: trainingPar(5, 'None').score, lin: null, tricks: null, claimed: null });
    expect(rowFor(trainingShare(5, 1, TRAINING_CALLS, { score: 0, par: 0, robotScore: 123 }), DAY)).toBe('robot');
    expect(rowFor({ ...b, deal_id: 99_999 }, DAY)).toBe('deal');
  });

  it('labels every row with its game: second highest unless the board says Belt', () => {
    expect((rowFor(solo(), DAY) as BoardRow).ruleset).toBe('second_highest');
    expect((rowFor(challengeBoard(), DAY) as BoardRow).ruleset).toBe('second_highest');
    expect(rowFor({ ...solo(), ruleset: 'poker' } as never, DAY)).toBe('ruleset');
    // A second highest board sent as Belt: 1♠ can't be passed out there.
    expect(rowFor({ ...solo(), ruleset: BELT }, DAY)).toBe('lin');
  });

  /** Challenge deal 0 of `ruleset` as the robots play it, and its record and grade. */
  function forcedBoard(ruleset: Ruleset) {
    setSampledCards(4);     // the robots' sampled play is slow without WebAssembly
    const t = robotTable(0, 'North', 'None', ruleset);
    setSampledCards(10);
    const record = { board_num: 1, ruleset, dealer: 'North', vulnerability: 'None', initial_hands: t.initial_hands,
      auction_calls: t.calls, bid_alerts: {}, contract: t.contract, passed_out: t.contract === null,
      tricks_log: t.tricks_log, tricks_taken: t.tricks_taken, result: t.result } as HistoryRecord;
    const g = grade(0, 'N/S', t.contract, t.declarer_tricks, 'None', ruleset);
    const entry: ChallengeLogEntry = { deal_id: 0, ruleset, board_num: 1, you: g.actual, robot: g.actual, margin: 0,
      your_bidding_loss: g.bidding_loss, your_play_loss: g.play_loss,
      robot_bidding_loss: g.bidding_loss, robot_play_loss: g.play_loss };
    return { record, entry, g };
  }
  const forcedChallenge = (ruleset: Ruleset): SharedBoard => {
    const { record, entry } = forcedBoard(ruleset);
    return playedShare(record, entry);
  };

  it('grades a Belt challenge board on Belt\'s own deal, rules and par', () => {
    const { record, entry, g } = forcedBoard(BELT);
    const shared = playedShare(record, entry);
    expect(shared.ruleset).toBe(BELT);
    const row = rowFor(shared, DAY) as BoardRow;
    expect(row).toMatchObject({ mode: 'challenge', ruleset: 'belt', deal_id: 0, you: g.actual, par: g.par.score,
      robot_bidding_loss: g.bidding_loss });
    expect(row.contract === null || /X/.test(row.contract)).toBe(true);
    // The same board without the label is refused: it doesn't replay under
    // second highest's rules, and second highest's deal 0 has other cards.
    expect(['lin', 'deal']).toContain(rowFor({ ...shared, ruleset: undefined }, DAY));
    // A solo Belt board keeps its label too.
    expect((rowFor(playedShare(record, null), DAY) as BoardRow).ruleset).toBe('belt');
  });

  it('scores a Belt training board on Belt\'s own deals', () => {
    const { robots } = robotAuction(5, 1, BELT);
    const calls = robots.calls as CallRecord[];
    const robot = contractScore(5, robots.getContract(), BELT).score;
    const b = trainingShare(5, 1, calls, { score: 0, par: 0, robotScore: robot }, BELT);
    const row = rowFor(b, DAY) as BoardRow;
    expect(row).toMatchObject({ mode: 'training', ruleset: 'belt', deal_id: 5, you: robot, robot,
      par: trainingPar(5, 'None', BELT).score });
    // a Belt puzzle is checked as one (suitPlays.test.ts): this one has no puzzle
    expect(rowFor({ ...b, mode: 'suit' } as never, DAY)).toBe('suit');
  });

  it.each<Ruleset>([BELT, BELTED])('takes no undoubled robot score where every contract ends doubled: %s', (ruleset) => {
    // 1NT making exactly: 90 undoubled, 180 doubled, 560 redoubled (N/S not vulnerable).
    const id = trainingDealIds(ruleset).find((d) => (['North', 'South'] as const)
      .some((s) => trainingDeals(ruleset).get(d)!.tricks[`NT:${s}`] === 7))!;
    expect(possibleTrainingRobot(id, 'None', 180, ruleset)).toBe(true);
    expect(possibleTrainingRobot(id, 'None', 90, ruleset)).toBe(false);
    const plain = trainingDealIds().find((d) => trainingDeals().get(d)!.tricks['NT:South'] === 7)!;
    expect(possibleTrainingRobot(plain, 'None', 90)).toBe(true);
    // The same on a challenge board: par less the loss must be a doubled score too.
    const lib = dealIds(ruleset).find((d) => ddTricks(d, 'NT', 'N/S', 'South', ruleset) === 7)!;
    const target = par(lib, 'N/S', 'None', ruleset).score;
    expect(possibleRobotGrade(lib, 'None', 180, target - 180, 0, ruleset)).toBe(true);
    expect(possibleRobotGrade(lib, 'None', 90, target - 90, 0, ruleset)).toBe(false);
  });

  it("says a refused board's game and app, and nothing a stranger could write there", () => {
    const refused = (b: unknown) => rowsFor(JSON.stringify({ boards: [b] })).refused[0];
    const app = solo().app;
    expect(refused({ ...solo(), ruleset: BELT })).toEqual({ reason: 'lin', game: BELT, app });
    expect(refused({ ...solo(), lin: 'x' })).toEqual({ reason: 'lin', game: SECOND_HIGHEST, app });
    expect(refused({ ...solo(), ruleset: 'x'.repeat(99), app: '<b>' })).toEqual({ reason: 'app', game: '?', app: '?' });
    expect(refused(null)).toEqual({ reason: 'not a board', game: '?', app: '?' });
    expect(rowsFor('nope').refused).toEqual([{ reason: 'not JSON', game: '?', app: '?' }]);
  });

  it.each<[string, () => SharedBoard[]]>([
    ['second highest', () => [solo(), challengeBoard()]],
    ['Belt', () => [forcedChallenge(BELT)]],
    ['Second highest, belted', () => [forcedChallenge(BELTED)]],
  ])('checks a full batch in a few milliseconds (a Worker request gets 10 ms of CPU): %s', (_, some) => {
    const boards = some();
    const text = JSON.stringify({ boards: Array.from({ length: 20 }, (_, i) => boards[i % boards.length]) });
    rowsFor(text);
    // Wall-clock time on a shared machine measures the machine as well as
    // the batch: with the fixture export on every core the median of 20 runs
    // went to 12-20 ms, and even the fastest of 20 to 12 ms (2026-12-22),
    // because a run that is switched out counts the other process's time.
    // So the batch runs until one run is under the limit, at most 200 runs
    // or 2 s: a batch that really costs 10 ms of CPU never has one.
    const runs: number[] = [];
    const start = performance.now();
    while (runs.length < 200 && performance.now() - start < 2000) {
      const t = performance.now();
      expect(rowsFor(text).rows.length).toBe(20);
      runs.push(performance.now() - t);
      if (runs.length >= 20 && Math.min(...runs) < 10) break;
    }
    runs.sort((a, b) => a - b);
    console.log(`20 boards checked: fastest ${runs[0].toFixed(2)} ms, median ${runs[runs.length >> 1].toFixed(2)} ms, ${runs.length} runs`);
    expect(runs[0]).toBeLessThan(10);
  });

  it('refuses what is not a finished, legal board, or carries anything else', () => {
    const bad: [unknown, string][] = [
      [null, 'not a board'],
      [{ ...solo(), v: 2 }, 'not a board'],
      [{ ...solo(), mode: 'spy' }, 'mode'],
      [{ ...solo(), app: 'Mozilla/5.0 (iPhone)' }, 'app'],
      [{ ...solo(), lin: soloLin().replace('pc|SA|', 'pc|HA|') }, 'lin'],
      [{ ...solo(), lin: 'x'.repeat(5000) }, 'lin'],
      [{ ...challengeBoard(), challenge: { robot: 1e9 } }, 'challenge'],
      [{ v: 1, mode: 'training', app: '1', deal_id: 5, board_num: 1, calls: ['1S'], training: { score: 0, par: 0, robot_score: 0 } }, 'calls'],
      [{ v: 1, mode: 'training', app: '1', deal_id: 5, board_num: 1, calls: ['Pass', 'Pass', 'Pass', 'Pass', 'Pass'], training: { score: 0, par: 0, robot_score: 0 } }, 'calls'],
    ];
    for (const [b, why] of bad) expect(rowFor(b, DAY), JSON.stringify(b).slice(0, 80)).toBe(why);
  });

  it('a row has no field for who sent it', () => {
    const row = rowFor(solo(), DAY) as BoardRow;
    expect(Object.keys(row).filter((k) => /ip|addr|user|agent|name|id$/i.test(k))).toEqual(['deal_id']);
  });

  it('skips a refused board, never the batch, and refuses junk', async () => {
    const stored: unknown[][] = [];
    const db = {
      prepare: () => ({ run: async () => ({}), bind: (...v: unknown[]) => (stored.push(v), {}) }),
      batch: async () => [],
    } as unknown as D1Database;
    expect(await storeBoards(db, 'nope')).toEqual({ stored: 0, refused: ['not JSON'] });
    expect(await storeBoards(db, JSON.stringify({ boards: [solo(), { v: 1, mode: 'x' }, solo()] }))).toEqual({ stored: 2, refused: ['mode'] });
    expect(stored.length).toBe(2);
    expect((await storeBoards(db, JSON.stringify({ boards: Array(30).fill(solo()) }))).stored).toBe(20);
  });
});

describe('the Worker stores a batch in D1', () => {
  const ORIGIN = 'https://bridge.example';
  let w: Unstable_DevWorker;
  let url: string;
  const dir = mkdtempSync(join(tmpdir(), 'bridge-boards-'));
  const here = new URL('..', import.meta.url).pathname;

  beforeAll(async () => {
    writeFileSync(join(dir, 'index.html'), '<!doctype html><title>site</title>');
    copyFileSync(join(here, '_headers'), join(dir, '_headers'));
    w = await unstable_dev(join(here, 'src/worker.ts'), {
      config: join(here, 'wrangler.jsonc'), assets: dir,
      vars: { ALLOWED_ORIGINS: ORIGIN, BRIDGE_DEV: '1', BOARDS_PER_HOUR: '3', TEST_CODE: 'the-secret' },
      ip: '127.0.0.1', port: 0, inspect: false, logLevel: 'error', persist: false,
      experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
    });
    url = `http://127.0.0.1:${w.port}`;
  });
  afterAll(async () => {
    await w?.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  const post = (body: string, origin = ORIGIN, site?: string) => fetch(`${url}/boards`,
    { method: 'POST', headers: { origin, ...(site ? { 'sec-fetch-site': site } : {}) }, body });

  it('stores what the app sends, ignores other sites, and limits an address', async () => {
    const res = await post(JSON.stringify({ boards: [solo()] }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ stored: 1, refused: [] });
    expect((await post(JSON.stringify({ boards: [solo()] }), 'https://evil.example')).status).toBe(204);
    // Firefox's beacon: Origin "null" under the site's no-referrer policy, but same-origin.
    expect((await post(JSON.stringify({ boards: [solo()] }), 'null', 'cross-site')).status).toBe(204);
    expect((await post(JSON.stringify({ boards: [solo()] }), 'null', 'same-origin')).status).toBe(200);
    const rows = await (await fetch(`${url}/dev/boards`)).json() as BoardRow[];
    expect(rows.length).toBe(2);
    expect(rows[0]).toMatchObject({ mode: 'solo', contract: '1S', tricks: 13, claimed: 0, ruleset: 'second_highest' });
    expect(rows[0].day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(JSON.stringify(rows)).not.toContain('127.0.0.1');
    // Nothing to store costs no limit; the limit counts boards, not requests.
    expect(await (await post('{}')).json()).toEqual({ stored: 0, refused: [] });
    expect((await post(JSON.stringify({ boards: [solo(), solo()] }))).status).toBe(429);
    expect((await post(JSON.stringify({ boards: [solo()] }))).status).toBe(200);
    expect((await post(JSON.stringify({ boards: [solo()] }))).status).toBe(429);
    expect((await fetch(`${url}/boards`)).status).toBe(404);
  });

  it('stores nothing from a test device, which only the secret code makes', async () => {
    const enrol = (code: string) => fetch(`${url}/test`, { method: 'POST', headers: { origin: ORIGIN }, body: code });
    expect((await enrol('a-guess')).status).toBe(403);
    const made = await enrol('the-secret');
    expect(made.status).toBe(204);
    const cookie = made.headers.get('set-cookie')!.split(';')[0];
    const before = (await (await fetch(`${url}/dev/boards`)).json() as BoardRow[]).length;
    const res = await fetch(`${url}/boards`, {
      method: 'POST', headers: { origin: ORIGIN, cookie }, body: JSON.stringify({ boards: [solo()] }),
    });
    expect(res.status).toBe(204);
    expect((await (await fetch(`${url}/dev/boards`)).json() as BoardRow[]).length).toBe(before);
  });
});
