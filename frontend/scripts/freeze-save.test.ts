// Makes a frozen save (src/lib/frozen-saves/, REQUIREMENTS E9): run in a
// release's own checkout, it plays boards with that release's code and writes
// every localStorage item it leaves, and what it would have shared, so
// frozenSaves.test.ts (and server/cf's frozenBoards.test.ts) can check today's
// code against them. Written to work on every release from 0.1.0; each step
// is skipped where that release lacks the feature.
//
//   git worktree add --detach ../old <release's merge commit>
//   cd ../old/frontend && npm ci && node scripts/build-wasm.mjs
//   cp <this repo>/frontend/scripts/freeze-save.test.ts src/lib/zz_freeze.test.ts
//   FREEZE_OUT=/tmp/save.json npx vitest run src/lib/zz_freeze.test.ts
//
// then wrap /tmp/save.json's `storage` and `shared` as the files in
// frozen-saves/ are (app, commit, how), named v<version>.json.
import { it } from 'vitest';
import { writeFileSync } from 'node:fs';

class Mem implements Storage {
  data = new Map<string, string>();
  get length() { return this.data.size; }
  clear() { this.data.clear(); }
  getItem(k: string) { return this.data.get(k) ?? null; }
  key(i: number) { return [...this.data.keys()][i] ?? null; }
  removeItem(k: string) { this.data.delete(k); }
  setItem(k: string, v: string) { this.data.set(k, String(v)); }
}

const OUT = process.env.FREEZE_OUT!;
const log: string[] = [];
/** `want` if legal, else Pass, else a double (Belt's pass-out seat), else the first legal call. */
const pick = (legal: string[], want: string) =>
  legal.includes(want) ? want : legal.includes('Pass') ? 'Pass' : legal.includes('X') ? 'X' : legal[0];

it('freezes a save', async () => {
  const mem = new Mem();
  Object.defineProperty(globalThis, 'localStorage', { value: mem, configurable: true });
  const { Game } = await import('./game.svelte');
  const { prng } = await import('./meanings');
  const { legalPlays } = await import('./engine/auction');
  const RawGame = Game as unknown as new (...a: unknown[]) => any;
  // What this release would have shared of each finished board, if it shares.
  let share: any = null;
  try { share = await import('./shareRecord'); } catch { /* before sharing */ }
  const shared: unknown[] = [];
  const anyGame = function (...a: unknown[]) {
    const g = new RawGame(...a);
    if (share) {
      g.onBoardDone = (record: any, graded: any) => {
        if (!record.imported) shared.push(share.playedShare(record, graded));
      };
    }
    return g;
  } as unknown as new (...a: unknown[]) => any;

  const step = (g: any, stopAfterCards = Infinity): boolean => {
    let cards = 0;
    for (let guard = 0; guard < 500; guard++) {
      if (g.phase === 'bidding') {
        if (g.auction.passedOut) return true;
        // A little bidding of our own: open 1NT when allowed, else pass.
        const legal: string[] = g.auction.legalCalls?.() ?? ['Pass'];
        const want = g.auction.calls.length < 4 && legal.includes('1NT') && g.boardNum % 2 ? '1NT' : 'Pass';
        g.humanBids(pick(legal, want));
      } else if (g.phase === 'auction_done') g.startPlay();
      else if (g.phase === 'playing') {
        if (cards >= stopAfterCards) return false;
        const who = g.whoseTurn();
        const led = g.trick.length ? g.trick[0][1].suit : null;
        g.humanPlays(who, legalPlays(g.hands[who], led)[0]);
        cards++;
      } else if (g.phase === 'trick_done') g.nextTrick();
      else return true;
    }
    throw new Error('stuck');
  };

  const rulesets: (string | undefined)[] = [undefined];
  try {
    const r = await import('./engine/rulesets');
    for (const x of (r as any).RULESETS ?? []) if (x !== 'second_highest') rulesets.push(x);
  } catch { /* before Belt */ }

  for (const rs of rulesets) {
    const g = rs ? new anyGame(mem, prng(31), 'South', rs) : new anyGame(mem, prng(31));
    // Two solo boards and a challenge board in each game.
    for (let i = 0; i < 2; i++) { step(g); g.newBoard(); }
    if (g.dealChallenge?.()) { step(g); g.newBoard(); log.push(`challenge ${rs ?? 'sh'}`); }
    // A board passed out, if one comes up soon.
    for (let i = 0; i < 4 && g.passedOutCount === 0; i++) { step(g); g.newBoard(); }
  }

  // A board imported from LIN.
  try {
    const lin = await import('./lin');
    const g = new anyGame(mem, prng(32));
    const first = g.history[0];
    const text = (lin as any).toLin(first);
    const rec = (lin as any).fromLin(text);
    rec.board_num = 77;
    g.importBoards?.([rec]);
    log.push('lin');
  } catch (e) { log.push(`no lin: ${e}`); }

  // A board from a table with friends (robots in every seat).
  try {
    const core: any = await import('./table/core');
    const c = { now: 0, connected: () => true, awaySince: () => null, random: prng(7) };
    const s = core.newTable('T'.repeat(22), 0);
    core.addPlayer(s, 'p-South', 'hash', 'south', 0);
    core.applyIntent(s, 'p-South', { type: 'sit', seat: 'South' }, c);
    core.applyIntent(s, 'p-South', { type: 'deal' }, c);
    s.robotSeats = ['North', 'East', 'South', 'West'];
    const readings = new Map();
    for (let a = core.robotAction(s, readings); a; a = core.robotAction(s, readings)) core.applyRobot(s, a);
    const d = core.derive(s.board);
    if (d.phase !== 'done') throw new Error('table board not done');
    const g = new anyGame(mem, prng(33));
    g.importBoards([core.finishedRecord(s, d, 'South')]);
    log.push('table');
  } catch (e) { log.push(`no table: ${e}`); }

  // Settings changed from their defaults.
  try {
    const { settings } = await import('./settings.svelte') as any;
    settings.deck = 'classic';
    if ('trumpFirst' in settings) settings.trumpFirst = !settings.trumpFirst;
    if ('game' in settings) settings.game = 'belt';
    settings.save?.();
    log.push(`settings ${Object.keys(settings).join(',')}`);
  } catch (e) { log.push(`no settings: ${e}`); }

  // Two Bidding training boards in each game it has.
  try {
    const { Trainer } = await import('./trainer.svelte') as any;
    for (const rs of rulesets) {
      let t: any;
      try { t = rs ? new Trainer(mem, prng(34), rs) : new Trainer(mem, prng(34)); } catch { continue; }
      if (share) {
        t.onRecap = (recap: any, board: any) => shared.push(share.trainingShare(board.dealId, board.boardNum, board.calls,
          { score: recap.score, par: recap.par.score, robotScore: recap.robotScore }, ...(rs ? [t.ruleset] : [])));
      }
      for (let b = 0; b < 2; b++) {
        for (let guard = 0; guard < 60 && !t.recap; guard++) t.humanBids(pick(t.auction?.legalCalls?.() ?? ['Pass'], 'Pass'));
        t.newBoard();
      }
    }
    log.push('training');
  } catch (e) { log.push(`no training: ${e}`); }

  // Last, a board left half played: three cards into the play.
  {
    const g = new anyGame(mem, prng(35));
    for (let i = 0; i < 20; i++) {
      if (!step(g, 3)) break;
      g.newBoard();
    }
    log.push(`live phase ${g.phase}`);
  }

  const keys = Object.fromEntries([...mem.data.entries()].sort());
  writeFileSync(OUT, JSON.stringify({ log, storage: keys, ...(share ? { shared } : {}) }, null, 1));
}, 900_000);
