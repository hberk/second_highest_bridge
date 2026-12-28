<!-- The front door: pick a game (second highest, Buy it or belt it, or the two
     together: Second highest, belted), then a
     way in. The table, the challenge, the rules and the history are all one
     tap from here. -->
<script lang="ts">
  import type { Game } from '../game.svelte';
  import SessionScore from '../components/SessionScore.svelte';
  import { settings } from '../settings.svelte';
  import { BELT, BELTED, SECOND_HIGHEST } from '../engine/rulesets';

  let { game, onplay, ontraining, onchallenge, onhowto, onhistory, onsettings, onfriends, shareNotice = false, onsharenoticed, noWasm = false, noStorage = false }: {
    game: Game;
    onplay: () => void;
    ontraining: () => void;
    onchallenge: () => void;
    onhowto: () => void;
    onhistory: () => void;
    onsettings: () => void;
    /** Multiplayer tables, on the table server. */
    onfriends: () => void;
    /** The one-time line that finished boards are shared (Settings turns it off). */
    shareNotice?: boolean;
    onsharenoticed?: () => void;
    /** What this browser is missing (support.ts): each gets a notice until OK. */
    noWasm?: boolean;
    noStorage?: boolean;
  } = $props();

  // Storage can't remember an OK, so that one is closed for this visit only.
  let storageNoticed = $state(false);

  /** A board you've started is waiting for you on the table. */
  const started = $derived(game.phase !== 'bidding' || game.calls.some(([p]) => p === game.mySeat));
  const live = $derived(started && !game.boardOver && game.ruleset === settings.game);
  const belt = $derived(settings.game === BELT);
</script>

<div class="home">
  <div class="home-top">
    <button class="icon-btn" aria-label="Settings" onclick={onsettings}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"></path></svg>
    </button>
  </div>

  {#if noWasm && !settings.wasmNoticeSeen}
    <div class="notice warning share-notice" role="status">
      <span>WebAssembly is off in this browser (Lockdown Mode turns it off). The robots will play slowly, and History can’t solve boards.</span>
      <span class="share-notice-actions"><button class="link-btn" onclick={() => (settings.wasmNoticeSeen = true)}>OK</button></span>
    </div>
  {/if}
  {#if noStorage && !storageNoticed}
    <div class="notice warning share-notice" role="status">
      <span>This browser won’t let the game save. Boards and settings go when you close the page.</span>
      <span class="share-notice-actions"><button class="link-btn" onclick={() => (storageNoticed = true)}>OK</button></span>
    </div>
  {/if}
  {#if shareNotice}
    <div class="notice info share-notice" role="status">
      <span>Finished boards are shared anonymously to help improve the robots.</span>
      <span class="share-notice-actions">
        <button class="link-btn" onclick={onsettings}>Settings</button>
        <button class="link-btn" onclick={onsharenoticed}>OK</button>
      </span>
    </div>
  {/if}
  <div class="home-hero">
    <!-- A heart trick: A K 9 4. The king takes it in second highest, the ace in Belt. -->
    <div class="home-felt" aria-hidden="true">
      <div class="home-card" class:home-winner={belt} style:transform={belt ? 'translateY(-18px)' : 'rotate(-12deg) translateY(10px)'}><span>A</span><span class="home-pip">♥</span></div>
      <div class="home-card" class:home-winner={!belt} style:transform={belt ? 'rotate(4deg) translateY(8px)' : 'translateY(-18px)'}><span>K</span><span class="home-pip">♥</span></div>
      <div class="home-card" style:transform="rotate(6deg) translateY(6px)"><span>9</span><span class="home-pip">♥</span></div>
      <div class="home-card" style:transform="rotate(14deg) translateY(16px)"><span>4</span><span class="home-pip">♥</span></div>
    </div>
    <h1 class="home-title">Bridge, with the rules changed</h1>
    <p class="home-tagline">Pick a game, then how to play it.</p>
  </div>

  <div class="games" role="radiogroup" aria-label="Game">
    <button class="game-tile" role="radio" aria-checked={settings.game === SECOND_HIGHEST} onclick={() => (settings.game = SECOND_HIGHEST)}>
      <span class="game-name">Second highest</span>
      <span class="game-rule">The second-highest card takes the trick.</span>
    </button>
    <button class="game-tile" role="radio" aria-checked={belt} onclick={() => (settings.game = BELT)}>
      <span class="game-name">Buy it or belt it</span>
      <span class="game-rule">Normal bridge. Every contract ends doubled.</span>
    </button>
    <button class="game-tile wide" role="radio" aria-checked={settings.game === BELTED} onclick={() => (settings.game = BELTED)}>
      <span class="game-name">Second highest, belted</span>
      <span class="game-rule">The second-highest card wins. Every contract ends doubled.</span>
    </button>
  </div>

  <nav class="home-actions" aria-label="Start">
    <button class="btn primary full huge" onclick={onplay}>{live ? `Resume board ${game.boardNum}` : 'Play'}</button>
    <button class="btn ghost full big" onclick={ontraining}>{belt ? 'Bidding training' : 'Training'}</button>
    <button class="btn ghost full big" onclick={onchallenge}>Challenge the robots</button>
    <button class="btn ghost full big" onclick={onfriends}>Play with friends</button>
    <div class="home-links">
      <button class="link-btn" onclick={onhowto}>How to play</button>
      <button class="link-btn" onclick={onhistory}>Hand history</button>
    </div>
    <SessionScore history={game.history} challengeLog={game.challengeLog} passedOut={game.passedOutCount} />
  </nav>
</div>

<style>
  .home-title { max-width: 340px; }
  .games { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin: 0 0 16px; }
  .game-tile {
    display: grid; gap: 4px; align-content: start; text-align: left;
    padding: 14px 14px; border-radius: 16px; border: 1px solid var(--line-2);
    background: transparent; color: var(--text); font: inherit; cursor: pointer;
  }
  .game-tile[aria-checked="true"] { border-color: var(--gold); background: rgba(255, 255, 255, 0.07); }
  .game-tile[aria-checked="true"] .game-name { color: var(--gold-hi); }
  .game-name { font-weight: 700; font-size: 17px; }
  .game-tile.wide { grid-column: 1 / -1; }
  .game-rule { color: var(--dim); font-size: 14px; line-height: 1.35; }
  .share-notice { display: flex; align-items: center; gap: 2px 12px; flex-wrap: wrap; margin: 0 0 8px; }
  .share-notice > span:first-child { flex: 1 1 200px; }
  .share-notice-actions { display: flex; gap: 8px; margin-left: auto; }
  .share-notice .link-btn { padding: 4px; }
</style>
