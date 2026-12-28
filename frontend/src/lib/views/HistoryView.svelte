<!-- Hand history: pick a board, review the auction, step through the play
     card by card, with double dummy values and the cards that lost tricks
     (`analysis`). Renders any record of the history shape, which is how
     challenge mode shows your board and the robots' side by side. -->
<script lang="ts">
  import { STRAINS, STRAIN_SYMBOLS, SUIT_NAMES, SUIT_SYMBOLS, cardKey as key, parseCard, sameCard, type Card, type Seat } from '../engine/card';
  import { PARTNERSHIP, PLAYERS, type Contract, type Play } from '../engine/auction';
  import type { HistoryRecord } from '../game.svelte';
  import AuctionGrid from '../components/AuctionGrid.svelte';
  import TrickFelt from '../components/TrickFelt.svelte';
  import SeatBox from '../components/SeatBox.svelte';
  import Strain from '../components/Strain.svelte';
  import { MAX_LIN_BYTES, fromLinFile, toLin, toLinFile } from '../lin';
  import { MAX_SAVED_BOARDS } from '../saves';
  import { NO_WASM_REPLAY, NO_WASM_TABLE, hasWebAssembly } from '../support';
  import { DdAnalysis } from '../dd/analysis.svelte';
  import { DdTable, dealKey, parOf } from '../dd/table.svelte';
  import DdTricks from '../components/DdTricks.svelte';
  import { trickTaken, winningSoFar } from '../trickText';
  import { parBy, signed, rankText } from '../components/format';
  import { bestCard, boardNsBy, firstSplit, lineOn, lineRecord, nextSeat, rejoinsBoard, type HeldLine } from '../dd/line';

  /** `onimport` adds the boards it hasn't already got and says how many.
   *  `analysis` shows double dummy values on the replayer (History and Challenge). */
  let { records, onimport, analysis = false }:
    { records: HistoryRecord[]; onimport?: (boards: HistoryRecord[]) => number; analysis?: boolean } = $props();

  // ── LIN in and out ──────────────────────────────────────────────────────────
  let linText = $state('');
  let linError = $state('');
  let linNote = $state('');
  let copied = $state(false);

  function download(name: string, text: string): void {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  async function copy(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
      setTimeout(() => (copied = false), 1500);
    } catch {
      // Clipboard blocked: the text is still selectable in the box.
    }
  }

  function importLin(text: string): void {
    linError = '';
    linNote = '';
    try {
      const boards = fromLinFile(text).map((b) => ({ ...b, label: `Imported #${b.board_num}`, imported: true }));
      const added = onimport?.(boards) ?? 0;
      const total = records.length + added;
      linNote = `Imported ${added} board${added === 1 ? '' : 's'}.`;
      if (added < boards.length) linNote += ` ${boards.length - added} already imported, skipped.`;
      if (total > MAX_SAVED_BOARDS) {
        linNote += ` This device keeps ${MAX_SAVED_BOARDS} boards, so the oldest imported ones won't be kept after a reload; your own boards are kept first.`;
      }
      linText = '';
      selected = null;
    } catch (e) {
      linError = (e as Error).message;
    }
  }

  async function importFile(e: Event & { currentTarget: HTMLInputElement }): Promise<void> {
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (file && file.size > MAX_LIN_BYTES) {
      linNote = '';
      linError = `The file is ${file.size.toLocaleString()} bytes; at most ${MAX_LIN_BYTES.toLocaleString()} are read`;
    } else if (file) importLin(await file.text());
  }

  // Newest first.
  const options = $derived([...records.keys()].reverse());
  let selected = $state<number | null>(null);
  const sel = $derived(selected !== null && selected < records.length ? selected : records.length - 1);
  const hb = $derived(records[sel]);
  const lin = $derived(hb ? toLin(hb) : '');
  let step = $state(0);
  $effect(() => {
    sel; // a different board starts from the opening lead
    step = 0;
    lineOf = null;
    autoOf = null;
  });

  // ── Try another line ────────────────────────────────────────────────────────
  // Tap a card the board didn't play and the replay leaves the board: from
  // there you play every hand (or let double dummy play), with each card's
  // value as you go. `line` holds every card from the opening lead.
  // A line belongs to the board it left: on another board (the picker, the
  // arrows, Challenge's two boards) it is simply not there, from the first
  // render, before any effect has run; so is Best to the end.
  let lineOf = $state.raw<HeldLine | null>(null);   // raw: rec is compared by identity
  const line = $derived(lineOn(lineOf, hb));
  /** The decision where the line left the board. */
  let lineFrom = $state(0);
  /** Double dummy plays both sides to the end. */
  let autoOf = $state.raw<HistoryRecord | null>(null);
  const auto = $derived(!!line && autoOf === hb);
  const setAuto = (on: boolean) => { autoOf = on ? hb : null; };
  const lr = $derived(line && hb ? lineRecord(hb, line) : null);
  /** The record being replayed: the line when there is one, else the board. */
  const cur = $derived(lr ?? hb);

  /** 'X' or 'XX' after the contract, as in 3♦X; nothing when undoubled. */
  const dbl = (d: string) => (d === 'None' ? '' : d);
  /** The auction in one line, passes left out: the folded auction's title. */
  const auctionLine = (calls: [Seat, string][]) => calls.map(([, call]) => call)
    .filter((call) => call !== 'Pass')
    .map((call) => (/^[1-7]/.test(call) ? `${call[0]}${STRAIN_SYMBOLS[call.slice(1) as keyof typeof STRAIN_SYMBOLS]}` : call))
    .join(' ');

  /** Points to N/S, the human's side, as the table shows them. */
  const nsPoints = (h: HistoryRecord) =>
    !h.result ? 0 : h.result.winner === 'N/S' ? h.result.points : -h.result.points;

  function label(h: HistoryRecord): string {
    const prefix = h.label || `Board ${h.board_num}`;
    if (h.passed_out || !h.contract || !h.result) return `${prefix} · passed out`;
    const c = h.contract;
    return `${prefix} · ${c.level}${STRAIN_SYMBOLS[c.strain]}${dbl(c.doubled)} ${c.declarer} · ${signed(nsPoints(h))}`;
  }

  /** Two boards of one deal (the challenge review): a switch, not a list. */
  const pair = $derived(!onimport && records.length === 2);
  const VUL: Record<string, string> = { None: 'Nobody vulnerable', 'N/S': 'N/S vulnerable', 'E/W': 'E/W vulnerable', Both: 'Both vulnerable' };

  const role = (c: Contract, s: Seat) =>
    c.declarer === s ? 'Declarer' : c.dummy === s ? 'Dummy' : 'Defender';

  const flat = $derived(cur ? cur.tricks_log.flatMap((t) =>
    t.plays.map(([p, card]) => ({ p, card }))) : []);
  const total = $derived(flat.length);

  const view = $derived.by(() => {
    if (!hb?.contract) return null;
    const remaining = Object.fromEntries(
      PLAYERS.map((p) => [p, [...hb.initial_hands[p]]])) as Record<Seat, Card[]>;
    for (const { p, card } of flat.slice(0, step)) {
      const i = remaining[p].findIndex((c) => sameCard(c, card));
      if (i >= 0) remaining[p].splice(i, 1);
    }
    let trickNum = step < total || (line && step < 52) ? Math.floor(step / 4) + 1 : 13;
    let trick: Play[] = flat.slice(Math.floor(step / 4) * 4, step).map(({ p, card }) => [p, card]);
    const justCompleted = step > 0 && step % 4 === 0;
    let winner: Seat | null = null;
    if (justCompleted && step / 4 - 1 < cur.tricks_log.length) {
      const t = cur.tricks_log[step / 4 - 1];
      trick = t.plays;
      trickNum = t.trick_num;
      winner = t.winner;
    }
    const tally = { 'N/S': 0, 'E/W': 0 };
    for (const t of cur.tricks_log.slice(0, Math.floor(step / 4))) tally[PARTNERSHIP[t.winner]]++;
    // A claimed board ends on the claim: the tricks it gave each side.
    if (!line && step >= total && hb.tricks_log.length < 13) Object.assign(tally, hb.tricks_taken);
    return { remaining, trickNum, trick, winner, tally };
  });

  // ── Double dummy ────────────────────────────────────────────────────────────
  // One analysis per board, kept while this view is open so switching boards
  // (Your board / Robots' board) and back doesn't solve again. Only the board
  // shown runs: leaving it stops its worker (freeing the solver's memory) and
  // returning picks up where it stopped, keeping every decision already in.
  const ddCache = new Map<string, DdAnalysis>();
  const ddKey = (r: HistoryRecord) =>
    JSON.stringify([r.initial_hands, r.contract, r.tricks_log.map((t) => [t.leader, t.plays])]);
  let dd = $state<DdAnalysis | null>(null);
  $effect(() => {
    dd = null;
    // A board claimed before the opening lead has no play to analyse.
    if (!analysis || !hb?.contract || hb.passed_out || !hb.tricks_log.length) return;
    const key = ddKey(hb);
    let a = ddCache.get(key);
    if (!a) ddCache.set(key, (a = new DdAnalysis(hb)));
    dd = a;
    a.start();
    return () => a.stop();
  });
  // The deal's tricks in each strain and its par: stored for challenge deals,
  // otherwise solved on a tap (one deal at a time) and kept on the device.
  const tables = new Map<string, DdTable>();
  const table = $derived.by(() => {
    if (!hb) return null;
    const k = (hb.ruleset ?? '') + '|' + dealKey(hb.initial_hands);
    let t = tables.get(k);
    if (!t) tables.set(k, (t = new DdTable(hb.initial_hands, hb.ruleset ?? null)));
    return t;
  });
  const par = $derived(table?.done ? parOf(table.tricks, hb.vulnerability, hb.ruleset ?? null) : null);
  function solveTable(): void {
    for (const t of tables.values()) if (t !== table) t.stop();
    table?.start();
  }
  $effect(() => () => { for (const t of tables.values()) t.stop(); });

  // The line's double dummy: one decision at a time (the one after its last
  // card), every value kept by the cards before it, so stepping back and
  // trying a third card reuses what is known.
  const lineValues = new Map<string, Record<string, number>>();
  // Keyed by the board's deal and game too: two boards can start alike, and a
  // Belt board's values are not a second highest one's.
  const prefixKey = (plays: Play[], i: number) => (hb?.ruleset ?? '') + '|' + (hb ? dealKey(hb.initial_hands) : '') + '|'
    + (hb?.contract?.strain ?? '') + (hb?.contract?.declarer ?? '') + '|' + JSON.stringify(plays.slice(0, i).map(([, c]) => key(c)));
  let lineDd = $state<DdAnalysis | null>(null);
  $effect(() => {
    lineDd = null;
    if (!line || !lr || !dd) return;
    const plays = line;
    const seed: Record<number, Record<string, number>> = {};
    for (let i = 0; i <= plays.length; i++) {
      const known = i <= lineFrom ? dd.values[i] : lineValues.get(prefixKey(plays, i));
      if (known) seed[i] = known;
    }
    const a = new DdAnalysis(lr, { next: true, seed });
    lineDd = a;
    a.start();
    return () => a.stop();
  });
  $effect(() => {
    const a = lineDd, plays = line;
    if (!a || !plays) return;
    const v = a.values[plays.length];
    if (v) lineValues.set(prefixKey(plays, plays.length), v);
  });
  const lineSeat = $derived(line && hb ? nextSeat(hb, line) : null);
  /** The line's decision at this step: its seat, values and marks. */
  const lineAt = $derived.by(() => {
    if (!line || !lineDd || !hb) return null;
    const seat = step < line.length ? line[step][0] : lineSeat;
    if (!seat) return null;
    return { seat, values: lineDd.values[step] ?? null, marks: lineDd.marks(step), played: step < line.length ? key(line[step][1]) : null };
  });

  /** Play `k` for the seat to play at this step: on the board's own card the
   *  replay steps on; any other card starts (or redirects) the line there. */
  function pick(k: string): void {
    if (!hb) return;
    const seat = line ? lineAt?.seat : flat[step]?.p;
    if (!seat) return;
    const base = line ?? flat.map(({ p, card }) => [p, card] as Play);
    if (base[step] && key(base[step][1]) === k) {
      step++;
      return;
    }
    // The board's own card where the line left it (or before): back to the board.
    if (line && rejoinsBoard(hb, lineFrom, step, k)) {
      lineOf = null;
      autoOf = null;
      step++;
      return;
    }
    if (!line || step < lineFrom) lineFrom = step;
    lineOf = { rec: hb, plays: [...base.slice(0, step), [seat, parseCard(k)]] };
    step++;
  }

  function leaveLine(): void {
    step = Math.min(lineFrom, total);
    lineOf = null;
    autoOf = null;
  }

  /** The board's card at decision `i`, if the line still matches the board
   *  up to there (double dummy prefers it among equal cards). */
  const boardCard = (i: number) => {
    const b = hb?.tricks_log.flatMap((t) => t.plays)[i];
    return b ? key(b[1]) : null;
  };

  // Best to the end: each value as it arrives plays the best card.
  $effect(() => {
    if (!auto || !line || !lineAt?.values || step !== line.length) return;
    pick(bestCard(lineAt.values, lineAt.seat, boardCard(step)));
  });
  $effect(() => { if (line && line.length >= 52) autoOf = null; });

  /** The seat to play next at this step, with its marks (null while pending). */
  const toPlay = $derived(line ? (lineAt ? { seat: lineAt.seat, marks: lineAt.marks, played: lineAt.played } : null)
    : dd && step < total ? { seat: flat[step].p, marks: dd.marks(step), played: dd.played(step) } : null);
  // The board's own last trick, also while a line is shown.
  const firstTrick = $derived(hb ? Math.ceil(hb.tricks_log.reduce((n, t) => n + t.plays.length, 0) / 4) : 0);
  const losses = $derived(dd ? dd.losses : []);

  const labels = $derived(hb?.contract
    ? Object.fromEntries(PLAYERS.map((p) => [p, `${p} · ${role(hb.contract!, p).toLowerCase()}`])) as Record<Seat, string>
    : null);
  const trickLine = $derived(!view || !view.trick.length || !hb?.contract ? ''
    : view.winner ? trickTaken(view.trick, hb.contract.trump, view.winner, view.trickNum, 'South', hb.ruleset ?? null)
      : winningSoFar(view.trick, hb.contract.trump, 'South', hb.ruleset ?? null));

  // On a phone West and East get a third of the width, too narrow for marks
  // under the cards: the side to play gets the wider column.
  let roomy = $state(false);
  $effect(() => {
    const mq = window.matchMedia('(min-width: 720px)');
    roomy = mq.matches;
    const on = (e: MediaQueryListEvent) => (roomy = e.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  });
  const sideToPlay = $derived(!roomy && (toPlay?.seat === 'West' || toPlay?.seat === 'East'));

  function boxProps(seat: Seat) {
    if (!toPlay || toPlay.seat !== seat) return {};
    return { marks: toPlay.marks, played: toPlay.played, wide: sideToPlay, onpick: pick };
  }

  function cardOf(plays: Play[], p: Seat) {
    return plays.find(([s]) => s === p)?.[1];
  }
</script>

{#snippet card(x: Card)}<span style:color="var(--suit-{x.suit.toLowerCase()}-lt)">{rankText(x.rank)}<span aria-hidden="true">{SUIT_SYMBOLS[x.suit]}</span><span class="sr-only"> of {SUIT_NAMES[x.suit]}</span></span>{/snippet}

{#snippet ddTable()}
  {#if table}
    <section class="res-card hv-tricks" aria-live="polite">
      {#if par}
        <div class="hv-par">Par {#if par.strain}<Strain level={par.level} strain={par.strain} />{par.doubled === 'None' ? '' : par.doubled} {parBy(par, table.tricks)}{:else}pass{/if} <b>{signed(par.score)}</b></div>
      {/if}
      {#if Object.keys(table.tricks).length}
        <DdTricks tricks={table.tricks} seats={['North', 'South', 'East', 'West']} {par}
          contract={hb && !hb.passed_out ? hb.contract : null} />
      {/if}
      {#if table.error}
        <p class="caption"><span class="dd-error">Double dummy: {table.error}</span> <button class="chip-btn" onclick={solveTable}>Try again</button></p>
      {:else if table.running}
        <p class="caption">Working out tricks… {Object.keys(table.tricks).length} of 5 strains</p>
      {:else if !table.done}
        <button class="chip-btn" onclick={solveTable}>Show tricks and par · up to a minute</button>
      {:else}
        <p class="caption">Tricks double dummy by declarer{#if par?.strain}; par is bold{/if}{#if hb?.contract && !hb.passed_out}{par?.strain ? ',' : ';'} the contract played is boxed{/if}.</p>
      {/if}
    </section>
  {/if}
{/snippet}

<div class="hv">
{#if !records.length}
  <section class="res-card">
    <div class="res-verdict">No boards yet</div>
    <p class="res-detail">Every board you finish is kept here, on this device, to replay card by card{onimport ? ', or import boards from a .lin file below' : ''}.</p>
  </section>
{:else}
  {#if pair}
    <div class="hv-seg" role="group" aria-label="Board">
      {#each records as r, i}
        <button class="hv-seg-btn" aria-pressed={sel === i} onclick={() => (selected = i)}>
          <span>{r.label || `Board ${r.board_num}`}</span>
          <span class="hv-seg-sub">{r.contract && !r.passed_out ? `${r.contract.level}${STRAIN_SYMBOLS[r.contract.strain]}${dbl(r.contract.doubled)} ${r.contract.declarer} · ${signed(nsPoints(r))}` : 'passed out'}</span>
        </button>
      {/each}
    </div>
  {:else}
    <div class="hv-picker">
      <button class="icon-btn" aria-label="Older board" disabled={sel <= 0} onclick={() => (selected = sel - 1)}>‹</button>
      <select class="hv-select" aria-label="Board" value={sel} onchange={(e) => (selected = Number(e.currentTarget.value))}>
        {#each options as i}<option value={i}>{label(records[i])}</option>{/each}
      </select>
      <button class="icon-btn" aria-label="Newer board" disabled={sel >= records.length - 1} onclick={() => (selected = sel + 1)}>›</button>
    </div>
  {/if}

  {#if hb.passed_out || !hb.contract || !hb.result || !view}
    <section class="res-card">
      <div class="eyebrow">Board {hb.board_num} · {hb.dealer} deals · {VUL[hb.vulnerability]}</div>
      <div class="res-verdict">Passed out</div>
      <p class="res-detail">All four players passed: no contract, and no score on this board.</p>
    </section>
    {@render ddTable()}
    <div class="eyebrow hv-h">Auction</div>
    <AuctionGrid dealer={hb.dealer} calls={hb.auction_calls} alerts={hb.bid_alerts} />
  {:else}
    {@const c = hb.contract}
    {@const r = hb.result}
    {@const ns = nsPoints(hb)}
    <section class="res-card hv-summary">
      <div class="eyebrow">Board {hb.board_num} · {hb.dealer} deals · {VUL[hb.vulnerability]}</div>
      <div class="hv-summary-row">
        <div>
          <div class="res-contract"><Strain level={c.level} strain={c.strain} />{dbl(c.doubled)} <span class="dim">by {c.declarer}</span></div>
          <div class="res-verdict" class:made={r.made} class:down={!r.made}>{r.made ? (r.overtricks ? `Made, +${r.overtricks}` : 'Made') : `Down ${r.undertricks}`}</div>
        </div>
        <div class="hv-points">
          <div class="res-points" class:plus={ns > 0} class:minus={ns < 0}>{signed(ns)}</div>
          <div class="res-to">to N/S</div>
        </div>
      </div>
      <p class="res-detail">{r.detail}. Tricks: N/S {hb.tricks_taken['N/S']}, E/W {hb.tricks_taken['E/W']}; {c.declarer} needed {c.tricks_needed}.</p>
      <!-- Not yet asked for: the tricks-and-par button waits in the result
           card, so the deal starts higher up; once asked, it has its card. -->
      {#if table && !table.done && !hasWebAssembly()}
        <p class="caption"><span class="dd-error">{NO_WASM_TABLE}</span></p>
      {:else if table && !table.done && !table.running && !table.error}
        <button class="chip-btn hv-par-btn" onclick={solveTable}>Show tricks and par · up to a minute</button>
      {/if}
    </section>
    {#if table && (table.done || table.running || table.error)}{@render ddTable()}{/if}

    <!-- The auction folds to one line, so the deal is near the top; a tap opens the grid. -->
    <details class="hv-auction">
      <summary><span class="eyebrow">Auction</span> <span class="hv-auction-line">{auctionLine(hb.auction_calls)}</span></summary>
      <AuctionGrid dealer={hb.dealer} calls={hb.auction_calls} alerts={hb.bid_alerts} />
    </details>

    <div class="eyebrow hv-h">Play</div>
    {#if line && lr && dd}
      {@const bp = hb.tricks_log.flatMap((t) => t.plays)[lineFrom]}
      {@const lp = line[lineFrom]}
      {@const bm = dd.marks(lineFrom)}
      {@const last = line[line.length - 1]}
      {@const lm = lineDd?.marks(line.length - 1)}
      <section class="res-card hv-line">
        <div class="hv-line-head">
          <span class="eyebrow">Your line</span>
          <button class="chip-btn" onclick={leaveLine}>Back to the board</button>
        </div>
        <p class="hv-line-what">Trick {Math.floor(lineFrom / 4) + 1}: {lp[0]} plays {@render card(lp[1])}{#if bp}{' '}instead of {@render card(bp[1])}{/if}</p>
        <div class="hv-line-vs">
          <div class="hv-line-col"><span class="dim">Board</span>{#if bm && bp && bm[key(bp[1])]}<span class="dd-mark dd-{bm[key(bp[1])].tone}">{bm[key(bp[1])].text}</span>{/if}</div>
          <div class="hv-line-col"><span class="dim">Your line</span>{#if lm && lm[key(last[1])]}<span class="dd-mark dd-{lm[key(last[1])].tone}">{lm[key(last[1])].text}</span>{:else}<span class="dd-dim">…</span>{/if}</div>
        </div>
        <p class="caption">Double dummy from there on: both sides play perfectly.</p>
      </section>
    {/if}
    {#snippet ddStatus()}
    {#if dd}
      <div class="hv-dd" aria-live="polite">
        {#if !hasWebAssembly()}
          <span class="dd-error">{NO_WASM_REPLAY}</span>
        {:else if dd.error}
          <span class="dd-error">Double dummy: {dd.error}</span>
          {#if dd.canRetry}<button class="chip-btn" onclick={() => dd?.retry()}>Try again</button>{/if}
        {:else}
          {@const before = dd.doneFrom - 1 === 1 ? '1' : `1–${dd.doneFrom - 1}`}
          <!-- Tricks 1-2 are solved in the background (dd/early.svelte.ts)
               from when the board ended; the rest as the board is shown. -->
          <span>Double dummy: {dd.doneFrom > firstTrick ? (dd.running || dd.earlyRunning ? 'starting…' : 'not analysed yet') : dd.doneFrom === firstTrick ? `trick ${firstTrick}` : `tricks ${dd.doneFrom}–${firstTrick}`}{#if dd.doneFrom > 1 && dd.doneFrom <= firstTrick && (dd.running || dd.earlyRunning)}<span class="dd-dim">&nbsp;· {before} solving…</span>{/if}</span>
          {#if dd.doneFrom > 1 && !dd.running && !dd.earlyRunning}
            <button class="chip-btn" onclick={() => dd?.retryEarly()}>Try again</button>
          {/if}
        {/if}
      </div>
      <div class="hv-legend">
        <span><span class="dd-mark dd-down">−1</span> down 1</span>
        <span><span class="dd-mark dd-even">=</span> makes</span>
        <span><span class="dd-mark dd-over">+2</span> 2 over</span>
        <span><span class="hd-played">Underlined</span> played</span>
      </div>
    {/if}
    {/snippet}

    <div class="hv-seat"><SeatBox seat="North" role={role(c, 'North')} hand={view.remaining.North} {...boxProps('North')} /></div>
    <div class="hv-compass" class:west-wide={sideToPlay && toPlay?.seat === 'West'} class:east-wide={sideToPlay && toPlay?.seat === 'East'}>
      <SeatBox seat="West" role={role(c, 'West')} hand={view.remaining.West} {...boxProps('West')} />
      <TrickFelt trick={view.trick} winner={view.winner} labels={labels!} />
      <SeatBox seat="East" role={role(c, 'East')} hand={view.remaining.East} {...boxProps('East')} />
    </div>
    <p class="trick-line">{trickLine}</p>

    <div class="hv-seat"><SeatBox seat="South" role={role(c, 'South')} hand={view.remaining.South} {...boxProps('South')} /></div>

    <div class="hv-controls">
      <button class="icon-btn" aria-label="Back one trick" disabled={step === 0} onclick={() => (step = Math.max(0, (Math.ceil(step / 4) - 1) * 4))}>⏮</button>
      <button class="icon-btn" aria-label="Back one card" disabled={step === 0} onclick={() => (step = Math.max(0, step - 1))}>◀</button>
      <div class="hv-step">
        <div class="hv-step-main">{step === 0 ? 'Opening lead' : step >= total && !line ? (hb.tricks_log.length < 13 ? 'Claimed' : 'Played out') : step >= 52 ? 'Played out' : `Trick ${view.trickNum}`}</div>
        <div class="hv-step-sub">N/S {view.tally['N/S']} · E/W {view.tally['E/W']}</div>
      </div>
      <button class="icon-btn" aria-label="Next card" disabled={step >= total} onclick={() => (step = Math.min(total, step + 1))}>▶</button>
      <button class="icon-btn" aria-label="Next trick" disabled={step >= total} onclick={() => (step = Math.min(total, (Math.floor(step / 4) + 1) * 4))}>⏭</button>
    </div>
    {#if line && step === line.length && line.length < 52}
      <div class="hv-line-actions">
        {#if auto}
          <button class="chip-btn" onclick={() => setAuto(false)}>Stop</button>
          <span class="dd-dim">Playing best cards…</span>
        {:else if lineAt?.values}
          <button class="chip-btn" onclick={() => lineAt?.values && pick(bestCard(lineAt.values, lineAt.seat, boardCard(step)))}>Best card</button>
          <button class="chip-btn" onclick={() => setAuto(true)}>Best to the end</button>
        {:else}
          <span class="dd-dim">Working out {lineAt?.seat}'s cards…</span>
        {/if}
      </div>
    {:else if !line && toPlay?.marks}
      <p class="caption hv-try">Tap any card to try it instead.</p>
    {/if}

    <!-- The double dummy status and the key to its marks, under the deal. -->
    {@render ddStatus()}

    {#if line && lr}
      {@const from = Math.floor(lineFrom / 4)}
      {@const done = lr.tricks_log.filter((t) => t.plays.length === 4).length}
      {@const split = firstSplit(hb, lr)}
      {#if done > from}
        {@const bn = boardNsBy(hb, done)}
        <div class="dd-losses">
          <div class="eyebrow hv-h">Board and your line</div>
          {#if split}<p class="caption">They part at trick {split}: {PARTNERSHIP[lr.tricks_log[split - 1].winner]} win it in your line.</p>{/if}
          <table class="log-table hv-line-table">
            <thead><tr><th>#</th><th>Board</th><th>Your line</th></tr></thead>
            <tbody>
              {#each lr.tricks_log.slice(from, done) as t (t.trick_num)}
                {@const b = hb.tricks_log[t.trick_num - 1]}
                <tr class:hv-line-diff={b && PARTNERSHIP[b.winner] !== PARTNERSHIP[t.winner]}>
                  <td>{t.trick_num}</td>
                  <td>{#if b}{b.winner} {@render card(b.winning_card)}{:else}—{/if}</td>
                  <td>{t.winner} {@render card(t.winning_card)}</td>
                </tr>
              {/each}
            </tbody>
            <tfoot><tr><td></td><td>N/S {bn.ns}{#if bn.claimed} <span class="dim">claimed</span>{/if}</td><td>N/S {lr.tricks_taken['N/S']}</td></tr></tfoot>
          </table>
        </div>
      {/if}
    {:else if dd && !dd.error && dd.doneFrom <= firstTrick}
      <div class="dd-losses">
        <div class="eyebrow hv-h">Where tricks were lost</div>
        {#if losses.length}
          <ul>
            {#each losses as l (l.i)}
              {@const m = dd.marks(l.i)}
              <li>
                <button class="dd-loss" class:dd-loss-here={step === l.i} onclick={() => (step = l.i)}>
                  <span class="dd-loss-trick">Trick {Math.floor(l.i / 4) + 1}</span>
                  <span>{l.seat} ({role(c, l.seat).toLowerCase()}) played {@render card(l.card)}, giving away {l.cost} trick{l.cost === 1 ? '' : 's'}</span>
                  {#if m}<span class="dd-loss-swing"><span class="dd-mark dd-{m[l.best[0]].tone}">{m[l.best[0]].text}</span> → <span class="dd-mark dd-{m[key(l.card)].tone}">{m[key(l.card)].text}</span></span>{/if}
                  <span class="dd-dim">Best: {#each l.best as b, k}{k ? ', ' : ''}{@render card(parseCard(b))}{/each}</span>
                </button>
              </li>
            {/each}
          </ul>
        {:else}
          <p class="caption">No card cost a trick{dd.doneFrom > 1 ? ` from trick ${dd.doneFrom} on` : ''}.</p>
        {/if}
        {#if dd.doneFrom > 1}
          <p class="caption">{dd.doneFrom === 2 ? 'Trick 1' : `Tricks 1–${dd.doneFrom - 1}`} {dd.running || dd.earlyRunning ? 'still solving.' : 'not solved yet.'}</p>
        {/if}
      </div>
    {/if}

    <details class="hv-more">
      <summary>Trick by trick</summary>
      <div class="table-scroll">
        <table class="log-table">
          <thead><tr><th>#</th><th>Lead</th><th>W</th><th>N</th><th>E</th><th>S</th></tr></thead>
          <tbody>
            {#each hb.tricks_log as t}
              <tr>
                <td>{t.trick_num}</td><td>{t.leader[0]}</td>
                {#each ['West', 'North', 'East', 'South'] as const as p}
                  {@const x = cardOf(t.plays, p)}
                  <td class:hv-won={p === t.winner}>{#if x}{@render card(x)}{:else}—{/if}</td>
                {/each}
              </tr>
            {/each}
          </tbody>
        </table>
        <p class="caption">The ringed card won the trick.</p>
      </div>
    </details>
  {/if}

  <details class="hv-more">
    <summary>LIN record</summary>
    <div class="lin-box">
      <textarea rows="4" readonly spellcheck="false" value={lin}></textarea>
      <div class="lin-actions">
        <button class="btn" onclick={() => copy(lin)}>{copied ? 'Copied ✓' : 'Copy'}</button>
        <button class="btn" onclick={() => download(`board-${hb.board_num}.lin`, toLinFile([hb]))}>Download .lin</button>
      </div>
      <p class="caption">BBO's format. BBO's own hand viewer plays by ordinary rules, so it would show these tricks going to the wrong hands.</p>
    </div>
  </details>
{/if}

{#if onimport}
  <details class="hv-more">
    <summary>Import and export</summary>
    <div class="lin-box">
      {#if records.length}
        <button class="btn" onclick={() => download('second-highest-session.lin', toLinFile(records))}>Download all boards (.lin)</button>
      {/if}
      <p class="caption">Paste LIN text or open a .lin file. Each board is replayed under second-highest rules, or Belt’s if it was saved from Belt; one played under ordinary rules will usually be refused, because its tricks go to different hands.</p>
      <textarea rows="4" spellcheck="false" maxlength={MAX_LIN_BYTES} placeholder="pn|...|md|3SAKQ...|sv|o|mb|1S|..." bind:value={linText}></textarea>
      <div class="lin-actions">
        <button class="btn" disabled={!linText.trim()} onclick={() => importLin(linText)}>Import</button>
        <label class="btn">Open .lin file<input class="sr-only" type="file" accept=".lin,.txt,text/plain" onchange={importFile} /></label>
      </div>
      {#if linError}<div class="notice error">Not imported: {linError}</div>{/if}
      {#if linNote}<div class="notice success">{linNote}</div>{/if}
    </div>
  </details>
{/if}
</div>
