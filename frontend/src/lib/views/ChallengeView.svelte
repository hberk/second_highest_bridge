<!-- Challenge the robots: a board from the solved library, graded against
     the same deal played by an all-robot table. -->
<script lang="ts">
  import { dealIds } from '../engine/challenge';
  import { dealsState, loadDeals, slowWait } from '../dealLibraries.svelte';
  import { PLAYERS } from '../engine/auction';
  import { sameGame, type Game, type HistoryRecord } from '../game.svelte';
  import { settings } from '../settings.svelte';
  import { GAME_NAMES, SECOND_HIGHEST } from '../engine/rulesets';
  import HistoryView from './HistoryView.svelte';
  import MatchTotal from '../components/MatchTotal.svelte';
  import Scorecard from '../components/Scorecard.svelte';

  let { game, ondealt }: { game: Game; ondealt: () => void } = $props();

  // The game picked on Home: its own deals, its own match total. Its library
  // loads when this opens (REQUIREMENTS E2), usually already fetched by Home.
  const deals = $derived(dealsState('challenge', settings.game));
  $effect(() => { loadDeals('challenge', settings.game).catch(() => {}); });
  const ids = $derived(deals === 'ready' ? dealIds(settings.game) : []);
  const wait = slowWait();
  const log = $derived(game.challengeLog.filter((e) => sameGame(e, settings.game)));
  const remaining = $derived(ids.length - new Set(log.map((r) => r.deal_id)).size);
  const named = $derived(settings.game === SECOND_HIGHEST ? '' : ` · ${GAME_NAMES[settings.game]}`);
  const last = $derived(game.challenge);
  const records = $derived.by((): HistoryRecord[] => {
    if (!last) return [];
    // The board number alone is not enough: an imported LIN takes its number
    // from the file, so match the deal and skip imports.
    const deal = last.robot_record.initial_hands;
    const sameDeal = (h: HistoryRecord) =>
      PLAYERS.every((p) => JSON.stringify(h.initial_hands[p]) === JSON.stringify(deal[p]));
    const yours = game.history.findLast((h) => !h.imported && h.board_num === last.board_num && sameDeal(h))
      ?? last.your_record;
    return [...(yours ? [{ ...yours, label: 'Your board' }] : []), last.robot_record];
  });

  function deal() {
    // The board in play isn't saved half-played, so ask before dropping it.
    if (game.inProgress && !confirm('Leave the board in play? It won\'t be saved or scored, and a challenge deal goes back in the pool.')) return;
    if (game.dealChallenge()) ondealt();
  }
</script>

{#snippet dealButton(label: string)}
  {#if deals === 'ready'}
    <button class="btn primary full big" disabled={!remaining} onclick={deal}>{label}</button>
    <p class="caption hv-center">{remaining} of {ids.length} unplayed</p>
  {:else if deals === 'failed'}
    <button class="btn primary full big" onclick={() => loadDeals('challenge', settings.game).catch(() => {})}>Try again</button>
    <p class="caption hv-center" role="alert">Couldn’t load the deals. Check the connection.</p>
  {:else}
    <button class="btn primary full big" disabled>{wait.slow ? 'Loading deals…' : label}</button>
  {/if}
{/snippet}

<div class="hv">
  {#if last}
    <div class="eyebrow hv-h">Board {last.board_num}</div>
    <Scorecard result={last} />
    <MatchTotal {log} />
    {#if game.challengeId !== null && !game.boardOver}
      <p class="res-detail hv-note hv-center">A challenge board is in play at the table.</p>
    {/if}
    {@render dealButton('Deal the next board')}
  {:else}
    <section class="res-card">
      <div class="eyebrow accent">Challenge the robots{named}</div>
      <p class="res-detail">Play a solved deal, then compare with four robots on the same cards.</p>
      {#if game.challengeId !== null && !game.boardOver}
        <p class="res-detail hv-note">A challenge board is in play at the table.</p>
      {/if}
      {@render dealButton('Deal a challenge board')}
    </section>
    <MatchTotal {log} />
  {/if}

  {#if records.length}
    <div class="eyebrow hv-h" id="challenge-review">Review the deal</div>
    <HistoryView {records} analysis />
  {/if}
</div>
