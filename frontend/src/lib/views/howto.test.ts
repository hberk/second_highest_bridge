// How to play opens on the game picked on Home: Belt's page states its own
// rules, the second highest page its trick rule; both draw tricks on the
// table's own felt (TrickFelt).
import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import HowToPlayView from './HowToPlayView.svelte';
import BeltSystemNotes from '../components/BeltSystemNotes.svelte';
import { settings } from '../settings.svelte';
import { BELT, SECOND_HIGHEST } from '../engine/rulesets';

describe('How to play', () => {
  it('opens on the game picked on Home', () => {
    const saved = settings.game;
    try {
      settings.game = BELT;
      const belt = render(HowToPlayView, {}).body;
      expect(belt).toContain('The last seat must buy it or belt it');
      expect(belt).toContain('trick-felt');
      expect(belt).not.toContain('bridge-felt-container');
      settings.game = SECOND_HIGHEST;
      const sh = render(HowToPlayView, {}).body;
      expect(sh).toContain('the second-highest card in the winning suit takes the');
      expect(sh).toContain('trick-felt');
      expect(sh).not.toContain('buy it or belt it</strong>');
    } finally {
      settings.game = saved;
    }
  });

  it("lists the Belt robots' own meanings, read from their system", () => {
    const notes = render(BeltSystemNotes, {}).body;
    expect(notes).toContain('A <b>5</b>');
    expect(notes).toContain('Artificial: 23+ Belt points, forcing');
    expect(notes).toContain('3+ ♥, 8-16 support points: game');
    expect(notes).toContain('Forced double: no suit to buy here.');
    expect(notes).toContain('Redouble: expects to make it');
    expect(notes).not.toMatch(/JP|HCP|second.highest/i);
  });
});
