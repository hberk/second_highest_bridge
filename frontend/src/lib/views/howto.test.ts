// How to play opens on the game picked on Home: Belt's page states its own
// rules and marks the highest card, the second highest page its trick rule.
import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import HowToPlayView from './HowToPlayView.svelte';
import { settings } from '../settings.svelte';
import { BELT, SECOND_HIGHEST } from '../engine/rulesets';

describe('How to play', () => {
  it('opens on the game picked on Home', () => {
    const saved = settings.game;
    try {
      settings.game = BELT;
      const belt = render(HowToPlayView, {}).body;
      expect(belt).toContain('The last seat must buy it or belt it');
      expect(belt).toContain('★ Highest');
      expect(belt).not.toContain('★ 2nd Highest');
      settings.game = SECOND_HIGHEST;
      const sh = render(HowToPlayView, {}).body;
      expect(sh).toContain('the second-highest card in the winning suit takes the');
      expect(sh).toContain('★ 2nd Highest');
      expect(sh).not.toContain('buy it or belt it</strong>');
    } finally {
      settings.game = saved;
    }
  });
});
