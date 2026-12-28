<!-- The Training tab: Bidding training or Suit play, one switch apart. The
     choice is kept in the browser (shb-training-mode). -->
<script lang="ts">
  import type { Trainer } from '../trainer.svelte';
  import type { SuitTrainer } from '../suitTrainer.svelte';
  import TrainerView from './TrainerView.svelte';
  import SuitTrainerView from './SuitTrainerView.svelte';
  import { slowWait } from '../dealLibraries.svelte';

  /** `trainer` is null while its game's training deals load (REQUIREMENTS
   *  E2); `failed` once they couldn't, with `onretry` to ask again. */
  let { trainer, suit, failed = false, onretry }: {
    trainer: Trainer | null; suit: SuitTrainer; failed?: boolean; onretry?: () => void;
  } = $props();

  const KEY = 'shb-training-mode';
  const saved = (() => { try { return localStorage.getItem(KEY); } catch { return null; } })();
  let mode = $state<'bidding' | 'suit'>(saved === 'suit' ? 'suit' : 'bidding');

  const wait = slowWait();

  /** The history of the mode showing, instead of its board. */
  let history = $state(false);

  function pick(m: 'bidding' | 'suit') {
    mode = m;
    history = false;
    try { localStorage.setItem(KEY, m); } catch { /* storage off: the switch still works */ }
  }
</script>

<div class="tr-wrap">
  <div class="tr-row">
    <div class="tr-seg" role="tablist" aria-label="Training">
      <button role="tab" aria-selected={mode === 'bidding'} class:on={mode === 'bidding'} onclick={() => pick('bidding')}>Bidding</button>
      <button role="tab" aria-selected={mode === 'suit'} class:on={mode === 'suit'} onclick={() => pick('suit')}>Suit play</button>
    </div>
    <button class="tr-hist" class:on={history} aria-pressed={history} onclick={() => { history = !history; trainer?.open(null); suit.open(null); }}>
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"></path><path d="M3 3v5h5"></path><path d="M12 7v5l3 2"></path></svg>
      History
    </button>
  </div>
  <div class="tr-body">
    {#if mode === 'bidding' && !trainer}
      {#if failed}
        <div class="tr-wait" role="alert">
          <p class="caption">Couldn’t load the deals. Check the connection.</p>
          <button class="btn primary" onclick={onretry}>Try again</button>
        </div>
      {:else if wait.slow}
        <p class="tr-wait caption">Loading deals…</p>
      {/if}
    {:else if mode === 'bidding' && trainer}{#key trainer}<TrainerView {trainer} bind:history />{/key}{:else}{#key suit}<SuitTrainerView {suit} bind:history />{/key}{/if}
  </div>
</div>

<style>
  .tr-wrap { display: flex; flex-direction: column; height: 100%; min-height: 0; }
  .tr-row { display: flex; align-items: center; justify-content: center; gap: 8px; margin: 8px 10px 0; flex: none; }
  .tr-hist { display: inline-flex; align-items: center; gap: 4px; background: none; border: 1px solid var(--line-2); color: var(--dim); border-radius: 16px; padding: 4px 9px; font-size: 12.5px; font-weight: 600; }
  .tr-hist.on { border-color: var(--gold); color: var(--gold); }
  .tr-seg { display: flex; width: min(230px, 60%); border: 1px solid var(--line-2); border-radius: 20px; padding: 3px; flex: none; }
  .tr-seg button { flex: 1; background: none; border: 0; padding: 5px 0; border-radius: 16px; color: var(--dim); font-weight: 600; font-size: 13px; }
  .tr-seg button.on { background: var(--gold); color: var(--accent-ink); }
  .tr-body { flex: 1; min-height: 0; display: flex; flex-direction: column; }
  .tr-body > :global(*) { flex: 1; min-height: 0; }
  /* Training's deals still arriving (dealLibraries.svelte.ts). */
  .tr-body > .tr-wait { flex: none; display: flex; flex-direction: column; align-items: center; gap: 14px;
    margin: 120px 16px 0; text-align: center; font-size: 16px; }
</style>
