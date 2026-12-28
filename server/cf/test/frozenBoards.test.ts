// Shared boards from earlier releases (REQUIREMENTS E9): a page left open
// across a deploy goes on sending what its own release built, so the Worker
// must grade those boards under their own game, or refuse them, never grade
// them wrongly. The boards are the ones each release's own code built in
// frontend/src/lib/frozen-saves/ (from 0.1.10, when sharing began).
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { rowFor, type BoardRow } from '../src/boards';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const frozenDir = `${root}frontend/src/lib/frozen-saves/`;
interface Shared { mode: string; ruleset?: string; app: string; challenge?: Record<string, number>; training?: Record<string, number> }
const FROZEN = readdirSync(frozenDir).map((f) => ({ file: f, ...JSON.parse(readFileSync(frozenDir + f, 'utf8')) }))
  .filter((f) => f.shared) as { file: string; app: string; shared: Shared[] }[];

describe('boards shared by earlier releases', () => {
  it('there are some from every game, in every mode those releases sent', () => {
    const kinds = new Set(FROZEN.flatMap((f) => f.shared.map((b) => `${b.mode} ${b.ruleset ?? 'second_highest'}`)));
    for (const game of ['second_highest', 'belt', 'second_highest_belt']) {
      for (const mode of ['solo', 'challenge', 'training']) expect(kinds.has(`${mode} ${game}`), `${mode} ${game}`).toBe(true);
    }
  });

  for (const f of FROZEN) {
    it(`${f.app}: each is stored under its own game, graded as that release graded it`, () => {
      for (const b of f.shared) {
        const row = rowFor(b, '2026-12-28');
        expect(typeof row, `${b.mode} ${b.ruleset ?? ''} refused: ${String(row)}`).toBe('object');
        const r = row as BoardRow;
        expect(r.ruleset).toBe(b.ruleset ?? 'second_highest');
        expect(r.app).toBe(f.app);
        if (b.mode === 'challenge') {
          const c = b.challenge!;
          expect([r.you, r.your_bidding_loss, r.your_play_loss, r.robot])
            .toEqual([c.you, c.your_bidding_loss, c.your_play_loss, c.robot]);
        }
        if (b.mode === 'training') {
          const t = b.training!;
          expect([r.you, r.par, r.robot]).toEqual([t.score, t.par, t.robot_score]);
        }
      }
    });
  }

  it("another game's board is refused, never graded as this one", () => {
    // An older build always labelled Belt and belted boards; one sent
    // without its label (or with another's) must not pass as second highest.
    let tried = 0;
    for (const f of FROZEN) {
      for (const b of f.shared) {
        if (!b.ruleset || b.mode !== 'challenge') continue;
        const other = b.ruleset === 'belt' ? 'second_highest_belt' : 'belt';
        for (const relabel of [{ ruleset: undefined }, { ruleset: other }]) {
          expect(typeof rowFor({ ...b, ...relabel }, '2026-12-28')).toBe('string');
          tried++;
        }
      }
    }
    expect(tried).toBeGreaterThan(0);
  });
});

describe('a deal or puzzle id means the same cards in every release', () => {
  // A training board sends only its deal's id and the calls, and a Suit play
  // board its puzzle's id: the Worker deals the cards from today's library.
  // Change or renumber a deal and every board an older build shared of it is
  // graded on other cards. So the libraries only grow: a new deal or puzzle
  // gets a new id, and this pins the first `count` of each as they shipped.
  const PINNED: Record<string, { count: number; sha256: string }> = {
    solved_deals: { count: 400, sha256: 'f1b7e0a2aa9e4423' },
    training_deals: { count: 400, sha256: '0e9c95ff768408e9' },
    belt_challenge_deals: { count: 400, sha256: '254f297682bae5cd' },
    belt_training_deals: { count: 400, sha256: '0f1e19f5b9b199e6' },
    belted_challenge_deals: { count: 200, sha256: 'a4b47b2d86a7598f' },
    belted_training_deals: { count: 200, sha256: '71aabacdb20c9f7d' },
    suit_puzzles: { count: 150, sha256: '40c07fe5cef60a79' },
    belt_suit_puzzles: { count: 150, sha256: '559d816aad10a9c9' },
  };
  for (const [name, pin] of Object.entries(PINNED)) {
    it(name, () => {
      const d = JSON.parse(readFileSync(`${root}data/${name}.json`, 'utf8'));
      const cards = Array.isArray(d)
        ? d.map((p: Record<string, unknown>) => [p.id, p.north, p.south, p.target])
        : d.deals.map((x: Record<string, unknown>) => [x.id, x.hands]);
      expect(cards.length).toBeGreaterThanOrEqual(pin.count);
      const hash = createHash('sha256').update(JSON.stringify(cards.slice(0, pin.count))).digest('hex').slice(0, 16);
      expect(hash, `data/${name}.json: a shipped deal or puzzle changed; add new ones with new ids instead`).toBe(pin.sha256);
    });
  }
});
