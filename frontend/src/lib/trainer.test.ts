// Bidding training, driven the way a player would: bid boards to the end and
// render the view at every step, check the recap's arithmetic, and that the
// training deals never repeat a challenge deal.
import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import { Trainer, TRAINING_KEY, contractScore, misfits, nsTricks, trainingDealIds, trainingPar } from './trainer.svelte';
import { prng } from './meanings';
import { parseHand } from './engine/card';
import { AuctionState } from './engine/auction';
import { aiBidExplained } from './engine/ai';
import * as challenge from './engine/challenge';
import TrainerView from './views/TrainerView.svelte';

/** South bids a cheap suit now and then, else passes: crude, but it walks
 *  every state, from passed out to contested auctions. */
function bidBoard(t: Trainer, n: number): void {
  for (let guard = 0; guard < 60 && !t.recap; guard++) {
    const html = render(TrainerView, { props: { trainer: t } }).body;
    expect(html).toContain('Your call');
    const legal = t.auction.legalCalls();
    const bid = legal.find((c) => c === '1S' || c === '2H' || c === '3C' || c === '4S');
    t.humanBids((guard + n) % 2 === 0 && bid ? bid : 'Pass');
  }
}

class MemoryStorage {
  data = new Map<string, string>();
  getItem(k: string) { return this.data.get(k) ?? null; }
  setItem(k: string, v: string) { this.data.set(k, v); }
  removeItem(k: string) { this.data.delete(k); }
}

describe('Bidding training', () => {
  it('uses deals of its own, none from the challenge library', () => {
    const ids = trainingDealIds();
    expect(ids.length).toBeGreaterThan(0);
    const key = (hands: Record<string, unknown[]>) => JSON.stringify(hands.North);
    const library = new Set(challenge.dealIds().map((i) => key(challenge.handsFor(i))));
    for (const i of ids) {
      const t = new Trainer(null, prng(1));
      t.newBoard(i);
      expect(library.has(key(t.hands)), `training deal ${i} is a challenge deal`).toBe(false);
    }
  });

  it("hints the robot's call, and a board bid on hints counts like any other", () => {
    const t = new Trainer(null, prng(3));
    for (let n = 0; n < 6; n++) {
      for (let guard = 0; guard < 60 && !t.recap; guard++) {
        const html = render(TrainerView, { props: { trainer: t } }).body;
        expect(html).toContain('bid-hint');
        const h = t.hint()!;
        expect(t.auction.legalCalls()).toContain(h.call);
        t.humanBids(h.call);
      }
      const r = t.recap!;
      // Every call the robot's: the same auction as the robots' own table.
      expect(r.parting).toBeNull();
      expect(r.score).toBe(r.robotScore);
      expect(r.checks.every((c) => c.call === c.robot)).toBe(true);
      expect(t.hint()).toBeNull();
      expect(t.log.at(-1)).toEqual({ deal_id: r.dealId, board_num: t.boardNum, score: r.score, par: r.par.score, diff: r.diff,
        calls: t.calls, alerts: t.alerts });
      expect(render(TrainerView, { props: { trainer: t } }).body).not.toContain('bid-hint');
      t.newBoard();
    }
    expect(t.tally()!.boards).toBe(6);
  });

  it('bids boards to the end and recaps each one against par', () => {
    const t = new Trainer(null, prng(7));
    const seen = new Set<number>();
    for (let n = 0; n < 12; n++) {
      bidBoard(t, n);
      const r = t.recap!;
      expect(r).not.toBeNull();
      seen.add(r.dealId);
      expect(r.diff).toBe(r.score - r.par.score);
      expect(r.score).toBe(contractScore(r.dealId, r.contract).score);
      // Par is duplicate par: a par contract that fails is a sacrifice, doubled.
      if (r.par.side) expect(r.par.doubled === 'X').toBe(r.par.tricks < r.par.level + 6);
      expect(r.par.score).toBe(trainingPar(r.dealId, t.vulnerability).score);
      for (const s of ['C', 'D', 'H', 'S', 'NT'] as const) {
        expect(Math.max(r.dd[s].North, r.dd[s].South)).toBe(nsTricks(r.dealId, s));
      }
      // The score counts the real declarer's tricks, which the table shows.
      if (r.contract) expect(r.tricks).toBe(r.dd[r.contract.strain][r.contract.declarer]);
      // Every call South made is looked at.
      expect(r.checks.length).toBe(t.calls.filter(([p]) => p === 'South').length);
      // The robots' auction on the same board, and where the two part.
      const robots = new AuctionState(t.dealer, t.vulnerability);
      for (const [p, c] of r.robotCalls) robots.applyCall(p, c);
      expect(robots.isComplete).toBe(true);
      expect(robots.getContract()?.strain ?? null).toBe(r.robotContract?.strain ?? null);
      if (r.parting === null) expect(r.robotCalls).toEqual(t.calls);
      else {
        expect(r.robotCalls.slice(0, r.parting)).toEqual(t.calls.slice(0, r.parting));
        expect(r.robotCalls[r.parting]?.[1]).not.toBe(t.calls[r.parting]?.[1]);
      }
      const html = render(TrainerView, { props: { trainer: t } }).body;
      for (const text of ['against par', 'North · partner', 'Was there a game?', "Robots' auction, same deal", 'Next board']) expect(html).toContain(text);
      expect(html).not.toContain('Your call');
      t.newBoard();
    }
    expect(t.log.length).toBe(12);
    expect(seen.size).toBe(Math.min(12, trainingDealIds().length));
    expect(t.tally()!.vsPar).toBe(Math.round(t.log.reduce((n, e) => n + e.diff, 0) / 12));
  });

  it('keeps the log between visits', () => {
    const storage = new MemoryStorage() as unknown as Storage;
    const t = new Trainer(storage, prng(3));
    bidBoard(t, 0);
    const again = new Trainer(storage, prng(3));
    expect(again.log).toEqual(t.log);
    expect(again.boardNum).toBe(t.boardNum + 1);
    storage.setItem(TRAINING_KEY, 'not json');
    expect(new Trainer(storage, prng(3)).log).toEqual([]);
  });

  it('tallies you against par and against the robots, saved boards included', () => {
    const storage = new MemoryStorage() as unknown as Storage;
    const t = new Trainer(storage, prng(5));
    const robots: number[] = [];
    for (let n = 0; n < 4; n++) {
      if (n) t.newBoard();
      bidBoard(t, n);
      robots.push(t.recap!.robotScore);
    }
    const per = (xs: number[]) => Math.round(xs.reduce((a, b) => a + b, 0) / xs.length);
    const scores = t.log.map((e) => e.score);
    const tally = t.tally()!;
    expect(tally).toEqual({
      boards: 4,
      vsPar: per(t.log.map((e) => e.diff)),
      vsRobots: per(scores.map((s, i) => s - robots[i])),
      better: scores.filter((s, i) => s > robots[i]).length,
      same: scores.filter((s, i) => s === robots[i]).length,
      worse: scores.filter((s, i) => s < robots[i]).length,
    });
    expect(t.tally(2)!.boards).toBe(2);
    // The log keeps no robot score: a reload reruns the robots to the same tally.
    expect(new Trainer(storage, prng(5)).tally()).toEqual(tally);
    expect(new Trainer(null, prng(5)).tally()).toBeNull();
    const html = render(TrainerView, { props: { trainer: t } }).body;
    expect(html).toContain('vs robots');
    expect(html).toContain('4 boards');
  });

  it('resets the score to zero, keeping the boards so their deals are not dealt again', () => {
    const storage = new MemoryStorage() as unknown as Storage;
    const t = new Trainer(storage, prng(6));
    bidBoard(t, 0);
    t.newBoard();
    bidBoard(t, 1);
    expect(t.tally()!.boards).toBe(2);
    t.resetScore();
    expect(t.tally()).toBeNull();
    expect(t.log).toHaveLength(2);
    expect(render(TrainerView, { props: { trainer: t } }).body).toContain('Score reset');
    t.newBoard();
    expect(t.log.map((e) => e.deal_id)).not.toContain(t.dealId);
    bidBoard(t, 2);
    expect(t.tally()!.boards).toBe(1);
    // Kept between visits.
    expect(new Trainer(storage, prng(6)).tally()!.boards).toBe(1);
  });

  it('carries on with a board half-bid after a reload, rather than dealing another', () => {
    const storage = new MemoryStorage() as unknown as Storage;
    const t = new Trainer(storage, prng(4));
    t.humanBids(t.auction.legalCalls().find((c) => /^\d/.test(c))!, 'my alert');
    const again = new Trainer(storage, prng(99));
    expect(again.dealId).toBe(t.dealId);
    expect(again.boardNum).toBe(t.boardNum);
    expect(again.calls).toEqual(t.calls);
    expect(again.alerts).toEqual(t.alerts);
    bidBoard(again, 0);
    expect(new Trainer(storage, prng(4)).boardNum).toBe(again.boardNum + 1);
  });

  it('loads past a damaged save', () => {
    const storage = new MemoryStorage() as unknown as Storage;
    // Saved with the old one-sided par: repriced against today's on load.
    const par = trainingPar(1, 'None').score;
    const entry = { deal_id: 1, board_num: 1, score: 110, par: 140, diff: -30 };
    const repriced = { ...entry, par, diff: 110 - par };
    for (const [save, log] of [
      [{ version: 1, boardNum: 3, log: [null, entry, { deal_id: 'x' }] }, [repriced]],
      [{ version: 1, boardNum: -5, log: [] }, []],
      [{ version: 1, boardNum: 2.5, log: [] }, []],
      [{ version: 1, boardNum: 2, log: [], current: { boardNum: 3, dealId: -1, calls: [], alerts: {} } }, []],
      [{ version: 1, boardNum: 2, log: [], current: { boardNum: 3, dealId: trainingDealIds()[0], calls: [['South', '9Z']], alerts: {} } }, []],
      [null, []],
    ] as const) {
      storage.setItem(TRAINING_KEY, JSON.stringify(save));
      const t = new Trainer(storage, prng(3));
      expect(t.log).toEqual(log);
      expect(Number.isInteger(t.boardNum) && t.boardNum > 0).toBe(true);
      expect(['North', 'East', 'South', 'West']).toContain(t.dealer);
    }
  });

  it('lets a person run the auction long: it still ends in the recap', () => {
    // Found by fuzzing: robots stopped calling at 60 calls, and the board froze.
    // (Deal 307 until FIT_OVER_3NT shortened its auction, 2026-11-12.)
    const t = new Trainer(null, prng(1));
    t.boardNum = 452;
    t.newBoard(356);
    const mine = ['1H', '4C', '4D', '4H', '4S', '4NT', '5C', '6S', '6NT', '7C', '7D', '7H', '7S', '7NT', 'XX'];
    for (const call of mine) {
      if (t.recap) break;
      t.humanBids(t.auction.legalCalls().includes(call) ? call : 'Pass');
    }
    for (let guard = 0; guard < 40 && !t.recap; guard++) t.humanBids('Pass');
    expect(t.calls.length).toBeGreaterThanOrEqual(60);
    expect(t.recap).not.toBeNull();
  });

  it("shows the tricks of the declarer the score uses (deal 294, 5♣ by South)", () => {
    // Reported 2026-11-21: 5♣ by South scored -50 while the table said 11
    // club tricks. Both were true: South takes 10, North 11 (East on lead).
    // The table showed only the better declarer; it now shows both.
    const t = new Trainer(null, prng(1));
    t.newBoard(294);
    while (t.dealer !== 'North' || t.vulnerability !== 'None') t.newBoard(294);
    for (const c of ['1H', '5C']) t.humanBids(c);
    for (let guard = 0; guard < 10 && !t.recap; guard++) t.humanBids('Pass');
    const r = t.recap!;
    expect(r.contract).toMatchObject({ level: 5, strain: 'C', declarer: 'South' });
    expect([r.tricks, r.score]).toEqual([10, -50]);
    expect([r.dd.C.North, r.dd.C.South]).toEqual([11, 10]);
    const html = render(TrainerView, { props: { trainer: t } }).body;
    expect(html).toMatch(/class="[^"]*bt-dd-mine[^"]*">10</);
    expect(html).toContain('your contract is boxed');
    expect(html).toContain('par is bold');
  });

  it("shows E/W's own tricks, so par reads right (deal 86, 4♥ E/W -650)", () => {
    // Reported 2026-11-28: par 4♥ E/W -650 looked wrong beside a N/S-only table
    // (N/S take 2 in hearts and in notrump, so 3NT+2 -660 looked better). E/W's
    // notrump count isn't 13 less N/S's: the lead switches, East takes 10, West 9.
    const t = new Trainer(null, prng(1));
    t.newBoard(86);
    while (t.vulnerability !== 'E/W') t.newBoard(86);
    for (let guard = 0; guard < 10 && !t.recap; guard++) t.humanBids('Pass');
    const r = t.recap!;
    expect(r.par).toMatchObject({ level: 4, strain: 'H', side: 'E/W', score: -650 });
    expect([r.dd.NT.North, r.dd.NT.East, r.dd.NT.West]).toEqual([2, 10, 9]);
    expect([r.dd.H.East, r.dd.H.West]).toEqual([11, 11]);
    const html = render(TrainerView, { props: { trainer: t } }).body;
    for (const seat of ['North', 'South', 'East', 'West']) expect(html).toContain(`>${seat}</span>`);
  });

  it('names par\'s declarer when only one partner makes it (deal 235, 2NT by North)', () => {
    // Reported 2026-11-28: "par 2NT N/S +120" beside 2NT by South down one. The
    // lead switches sides in notrump: North takes 8, South 7, so par is North's.
    const t = new Trainer(null, prng(1));
    t.newBoard(235);
    while (t.vulnerability !== 'None') t.newBoard(235);
    for (let guard = 0; guard < 10 && !t.recap; guard++) t.humanBids('Pass');
    const r = t.recap!;
    expect(r.par).toMatchObject({ level: 2, strain: 'NT', side: 'N/S', score: 120 });
    expect([r.dd.NT.North, r.dd.NT.South]).toEqual([8, 7]);
    const html = render(TrainerView, { props: { trainer: t } }).body;
    expect(html).toMatch(/NT<\/span>.*? by North(<!--\]-->)? \+120/);
    expect(html).not.toMatch(/N\/S(<!--\]-->)? \+120/);
  });

  it('says where a hand falls outside what a call showed', () => {
    const hand = parseHand('AS KS QS JS 8S 6S AH 7H 4H 3H QC 10C 7C');
    expect(misfits('5+ ♠, 11-15 HCP.', hand)).toEqual(['16 HCP']);
    expect(misfits('6+ ♠, 16-18 HCP.', hand)).toEqual([]);
    expect(misfits('5+ ♥, 12+ HCP.', hand)).toEqual(['4 ♥']);
  });
});

describe('A robot reads your call as the robots would mean it', () => {
  // Items 10 and 18 (2026-11-01): the same auction, a call apart. At the
  // robots' table North doubled 4♥ (deal 315) and 2♠ (deal 149) because the
  // robot South's alert showed its points; at yours South's calls were read
  // as showing nothing, and North passed. Bid South's calls exactly as the
  // robot would, and the whole auction must come out the same.
  it("bids the robots' auction when you bid the robot's calls", () => {
    const ids = [315, 149, ...trainingDealIds().slice(0, 30)];
    ids.forEach((id, k) => {
      const t = new Trainer(null, prng(1));
      t.boardNum = k;
      t.newBoard(id);
      const hands = t.hands;
      const robots = new AuctionState(t.dealer, t.vulnerability);
      const alerts: Record<number, string> = {};
      while (!robots.isComplete) {
        const who = robots.currentPlayer();
        const [call, why] = aiBidExplained(who, hands[who], robots, alerts);
        alerts[robots.calls.length] = why;
        robots.applyCall(who, call);
      }
      for (let guard = 0; guard < 60 && !t.recap; guard++) t.humanBids(robots.calls[t.calls.length][1]);
      expect(t.calls, `training deal ${id}`).toEqual(robots.calls);
    });
  });

  it('answers your double on deal 149 at your table too', () => {
    // West used to rebid 2♠ on five here and North doubled it; since
    // 2026-11-04 a lone rebid shows six (REBID_ALONE_SIX_FROM), so West
    // passes and North answers South's double, as at the robots' table.
    for (const [id, board, calls, at] of [
      [149, 4, ['1D', 'X'], 9],
    ] as const) {
      const t = new Trainer(null, prng(1));
      t.boardNum = board - 1;
      t.newBoard(id);
      for (const c of calls) t.humanBids(c);
      expect(t.calls[at - 1], `training deal ${id}`).toEqual(['West', 'Pass']);
      expect(t.calls[at], `training deal ${id}`).toEqual(['North', '1NT']);
    }
  });

  it('opens a board from the history with the recap it had', () => {
    const storage = new MemoryStorage();
    const t = new Trainer(storage as unknown as Storage, prng(11));
    const recaps = [];
    for (let n = 0; n < 4; n++) {
      bidBoard(t, n);
      recaps.push({ recap: t.recap!, calls: [...t.calls], hands: t.hands });
      t.newBoard();
    }
    // A reload keeps the auctions, and each board opens to the same recap.
    const again = new Trainer(storage as unknown as Storage, prng(12));
    recaps.forEach((was, i) => {
      again.open(i);
      const v = again.viewing!;
      expect(v.calls).toEqual(was.calls);
      expect(v.hands).toEqual(was.hands);
      expect(v.recap).toEqual(was.recap);
      expect(again.contractOf(again.log[i])).toEqual(was.recap.contract);
      expect(again.robotScoreOf(again.log[i])).toBe(was.recap.robotScore);
    });
    const html = render(TrainerView, { props: { trainer: again } }).body;
    expect(html).toContain('Back to history');
    expect(html).not.toContain('Next board');
    // The board being bid waits underneath.
    const board = again.boardNum;
    again.open(null);
    expect(again.viewing).toBeNull();
    expect(again.boardNum).toBe(board);
    expect(render(TrainerView, { props: { trainer: again, history: true } }).body).toContain('Bidding history');
  });

  it('opens a board saved before auctions were kept, with its score only', () => {
    const storage = new MemoryStorage();
    const t = new Trainer(storage as unknown as Storage, prng(13));
    bidBoard(t, 1);
    const r = t.recap!;
    const saved = JSON.parse(storage.getItem(TRAINING_KEY)!);
    for (const e of saved.log) { delete e.calls; delete e.alerts; }
    // A damaged auction is dropped the same way.
    saved.log.push({ ...saved.log[0], calls: [['South', 7]], alerts: {} });
    storage.setItem(TRAINING_KEY, JSON.stringify(saved));
    const again = new Trainer(storage as unknown as Storage, prng(14));
    expect(again.log).toHaveLength(2);
    expect(again.log[1].calls).toBeUndefined();
    again.open(0);
    const v = again.viewing!;
    expect(v.calls).toBeNull();
    expect(v.recap.score).toBe(r.score);
    expect(v.recap.diff).toBe(r.diff);
    expect(v.recap.robotCalls).toEqual(r.robotCalls);
    expect(again.contractOf(again.log[0])).toBeUndefined();
    expect(render(TrainerView, { props: { trainer: again } }).body).toContain("Your auction wasn't saved");
  });
});

describe('Buy it or belt it training recap', () => {
  it('shows what each strain scores doubled, and no judgement points', async () => {
    const { BELT } = await import('./engine/rulesets');
    const { scoreFor } = challenge;
    const t = new Trainer(new MemoryStorage() as unknown as Storage, prng(11), BELT);
    for (let guard = 0; guard < 60 && !t.recap; guard++) {
      const legal = t.auction.legalCalls();
      t.humanBids(legal.includes('Pass') ? 'Pass' : 'X');
    }
    const r = t.recap!;
    expect(r).toBeTruthy();
    const html = render(TrainerView, { props: { trainer: t } }).body;
    expect(html).toContain('What North–South could score');
    for (const text of ['Was there a game?', ' JP', 'judgement points', 'bid low']) expect(html).not.toContain(text);
    // Each row's doubled score is the best level's, by N/S's better declarer.
    const vul = t.vulnerability;
    for (const strain of ['NT', 'S', 'H', 'D', 'C'] as const) {
      const tricks = Math.max(r.dd[strain].North, r.dd[strain].South);
      const best = Math.max(...[1, 2, 3, 4, 5, 6, 7].map((level) => scoreFor('N/S',
        { level, strain, side: 'N/S', tricks_needed: level + 6, doubled: 'X', vulnerability: vul }, tricks)));
      expect(html).toContain(best > 0 ? `+${best}` : `−${-best}`);
    }
  });
});
