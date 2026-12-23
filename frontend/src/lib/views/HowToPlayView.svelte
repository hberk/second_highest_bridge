<!-- How to play each game. Second highest: how a trick is won, then four worked
     tricks drawn on the same felt as the real table. Buy it or belt it: its one
     auction rule and the highest-card trick. Second highest, belted: the two
     rules together, in a few lines. Opens on the game picked on Home;
     the chips switch. Static; nothing here touches the game. -->
<script lang="ts">
  import TrickFelt from '../components/TrickFelt.svelte';
  import BeltSystemNotes from '../components/BeltSystemNotes.svelte';
  import { card, type Seat, type Card } from '../engine/card';
  import type { Play } from '../engine/auction';
  import { STATS_URL } from '../shareRecord';
  import { settings } from '../settings.svelte';
  import { BELT, BELTED, SECOND_HIGHEST } from '../engine/rulesets';

  let shown = $state(settings.game);
  let beltPart = $state<'rules' | 'bidding'>('rules');

  type Example = {
    title: string;
    setting: string;
    plays: Play[];
    winner: Seat;
    steps: string[];
    takeaway: string;
  };

  const p = (seat: Seat, suit: Card['suit'], rank: string): Play => [seat, card(suit, rank)];

  // West leads every trick, so the cards go down West, North, East, South.
  const examples: Example[] = [
    {
      title: '1. A normal trick',
      setting: 'No trump. Everyone has a spade and follows suit.',
      plays: [p('West', 'S', '7'), p('North', 'S', 'K'), p('East', 'S', '3'), p('South', 'S', 'Q')],
      winner: 'South',
      steps: [
        'West leads the ♠7, so spades are the suit that counts.',
        'The four spades, high to low, are K, Q, 7, 3.',
        'The highest (the ♠K) loses. The second-highest, South’s ♠Q, takes the trick.',
      ],
      takeaway: 'Playing the biggest card is not what wins. The ace or king often loses the trick it is played to.',
    },
    {
      title: '2. Following suit alone still wins',
      setting: 'No trump. Only West and South have a club; North and East discard.',
      plays: [p('West', 'C', '6'), p('North', 'D', 'K'), p('East', 'S', 'A'), p('South', 'C', '2')],
      winner: 'South',
      steps: [
        'West leads the ♣6. North and East have no clubs, so they discard: the ♦K and the ♠A.',
        'Discards can never win, however high. Only clubs count, and only two clubs were played: the 6 and the 2.',
        'Of two cards, the second-highest is the lower one. South’s ♣2 takes the trick.',
      ],
      takeaway: 'If you are the only one to follow the led suit, your card is the second of two, so you win, even with the deuce. (If nobody had followed, West’s lone ♣6 would win outright.)',
    },
    {
      title: '3. A ruff wins the trick',
      setting: 'Hearts are trump. East has no spades and plays a heart.',
      plays: [p('West', 'S', 'A'), p('North', 'S', '5'), p('East', 'H', '2'), p('South', 'S', 'K')],
      winner: 'East',
      steps: [
        'West leads the ♠A. North follows with the ♠5 and South with the ♠K.',
        'East has no spades and trumps with the ♥2.',
        'As soon as any trump is played, trumps are the suit that counts and spades no longer matter.',
        'Only one trump was played, and a single card wins outright. East’s ♥2 beats the ♠A and the ♠K.',
      ],
      takeaway: 'The tricky part: a lone ruff wins even though it is not the second of anything. Compare cards only within the winning suit; with one card, there is nothing to compare.',
    },
    {
      title: '4. An underruff wins the trick',
      setting: 'Hearts are trump. North and South both ruff a diamond lead.',
      plays: [p('West', 'D', 'K'), p('North', 'H', '9'), p('East', 'D', '3'), p('South', 'H', '4')],
      winner: 'South',
      steps: [
        'West leads the ♦K. North has no diamonds and ruffs with the ♥9. East follows with the ♦3.',
        'South has no diamonds either and ruffs lower, with the ♥4.',
        'Two trumps were played, so trumps count: the ♥9 and the ♥4.',
        'The second-highest of the two is the ♥4. South’s underruff takes the trick, and North’s higher ruff loses.',
      ],
      takeaway: 'In ordinary bridge the higher ruff wins. Here the lower of two ruffs wins, and a high ruff can lose the trick it was meant to win.',
    },
  ];
  const labels: Record<Seat, string> = { North: 'North', East: 'East', South: 'South', West: 'West' };
  const beltTrick: Play[] = [p('West', 'S', '7'), p('North', 'S', 'K'), p('East', 'S', '3'), p('South', 'S', 'Q')];
</script>

<div class="bh-chips howto-games" role="group" aria-label="Game">
  <button class:on={shown === SECOND_HIGHEST} aria-pressed={shown === SECOND_HIGHEST} onclick={() => (shown = SECOND_HIGHEST)}>Second highest</button>
  <button class:on={shown === BELT} aria-pressed={shown === BELT} onclick={() => (shown = BELT)}>Buy it or belt it</button>
  <button class:on={shown === BELTED} aria-pressed={shown === BELTED} onclick={() => (shown = BELTED)}>Second highest, belted</button>
</div>

{#if shown === BELTED}
<p>
  The two games together: <strong>the second-highest card wins the trick</strong>, and
  <strong>every contract ends doubled</strong>.
</p>
<div class="notice info">
  <ol class="rule-list">
    <li>Tricks are won as in Second highest.</li>
    <li>The auction is Buy it or belt it's: the last seat may not pass an undoubled bid. It doubles or bids on.</li>
    <li>Scoring is duplicate. 2♥, 2♠ or 2NT doubled, and 3♣ or 3♦ doubled, are games.</li>
  </ol>
  The robots bid Buy it or belt it's system, counting judgement points: K and Q 3, A, J, 10 and 9 1.
</div>
{:else if shown === BELT}
<div class="bh-chips howto-games" role="group" aria-label="Part">
  <button class:on={beltPart === 'rules'} aria-pressed={beltPart === 'rules'} onclick={() => (beltPart = 'rules')}>Rules</button>
  <button class:on={beltPart === 'bidding'} aria-pressed={beltPart === 'bidding'} onclick={() => (beltPart = 'bidding')}>Robots' bidding</button>
</div>
{#if beltPart === 'bidding'}
<BeltSystemNotes />
{:else}
<p>
  This is ordinary Contract Bridge, <strong>the highest card wins the trick</strong>, with one change to
  the auction: <strong>nobody may let an undoubled contract stand.</strong>
</p>

<div class="notice info">
  <strong>The last seat must buy it or belt it</strong>
  <ol class="rule-list">
    <li>When a bid is followed by two passes, the next player may not pass.</li>
    <li>They <strong>belt it</strong> (double) or <strong>buy it</strong> (bid on). Their partner, or the other side, can then bid again.</li>
    <li>A doubled contract may be redoubled, and a redoubled one may be passed. If all four pass at the start, the deal is passed out.</li>
  </ol>
  So every contract is played doubled or redoubled. Scoring is duplicate, so a doubled part score that makes can be worth a game.
</div>

<div class="section-title">An auction</div>
<p>North opens 1♥, East and South pass. West may not pass: West doubles. North, East and South pass, and North plays 1♥ doubled.</p>
<p>Had West bid 1♠ instead, North, East and South could not all pass it: the last of them would have to double or bid.</p>

<div class="section-title">A trick</div>
<div class="split example">
  <div>
    <p><em>No trump. Everyone follows suit.</em></p>
    <ol class="rule-list">
      <li>West leads the ♠7; the spades are K, Q, 7, 3.</li>
      <li>As in ordinary bridge, the highest wins: North’s ♠K.</li>
    </ol>
    <div class="notice success"><strong>North wins.</strong> Trumps and following suit work exactly as in bridge.</div>
  </div>
  <div>
    <TrickFelt trick={beltTrick} winner="North" {labels} />
  </div>
</div>
{/if}
{:else}
<p>
  This is Contract Bridge with one change: <strong>the second-highest card in the winning suit takes the
  trick</strong>, not the highest. The auction, the contracts, the vulnerability and the scoring are all
  the same as in ordinary duplicate bridge.
</p>

<div class="notice info">
  <strong>Which suit counts?</strong>
  <ol class="rule-list">
    <li>If anyone played a <strong>trump</strong>, trumps count (in a notrump contract there is no trump).</li>
    <li>Otherwise the suit that was <strong>led</strong> counts. Cards of any other suit never win.</li>
    <li>In the suit that counts, the <strong>second-highest</strong> card wins. If only one card of that suit was played, it wins outright.</li>
  </ol>
  You must still follow suit if you can, exactly as in bridge. Aces are high.
</div>

<h2>Four examples</h2>
<p class="caption">Each trick below is led by West and played clockwise: West, North, East, South. The winning card is ringed.</p>

{#each examples as ex}
  <div class="section-title">{ex.title}</div>
  <div class="split example">
    <div>
      <p><em>{ex.setting}</em></p>
      <ol class="rule-list">
        {#each ex.steps as step}<li>{step}</li>{/each}
      </ol>
      <div class="notice success"><strong>{ex.winner} wins.</strong> {ex.takeaway}</div>
    </div>
    <div>
      <TrickFelt trick={ex.plays} winner={ex.winner} {labels} />
    </div>
  </div>
{/each}
{/if}

<h2>Everyone's boards</h2>
<p>Finished boards are shared anonymously (the cards, calls, play and scores, never a name) to help improve the robots. You can turn this off in Settings.
  <a href={STATS_URL} class="stats-link" target="_blank" rel="noopener noreferrer">The results are public</a>, updated every day: how often players beat the robots, and where.</p>

<style>
  .stats-link { color: var(--accent); }
  .rule-list { margin: 6px 0 10px; padding-left: 22px; display: grid; gap: 4px; }
  .example { margin-bottom: 18px; align-items: start; }
  .howto-games { margin: 2px 0 12px; }
  /* The Wins tag hangs below the card: South's name moves clear of it. */
  .example :global(.tf-south .tf-label) { margin-top: 8px; }
</style>
