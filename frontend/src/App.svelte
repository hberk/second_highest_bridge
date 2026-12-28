<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { Game, type HistoryRecord } from './lib/game.svelte';
  import { Trainer } from './lib/trainer.svelte';
  import { BELT, SECOND_HIGHEST, type Ruleset } from './lib/engine/rulesets';
  import { dealsState, loadDeals, prefetchDeals } from './lib/dealLibraries.svelte';
  import { settings } from './lib/settings.svelte';
  import HomeView from './lib/views/HomeView.svelte';
  import TableView from './lib/views/TableView.svelte';
  import TrainingView from './lib/views/TrainingView.svelte';
  import { SuitTrainer } from './lib/suitTrainer.svelte';
  import DesktopTableView from './lib/views/DesktopTableView.svelte';
  import DeskHeader from './lib/components/DeskHeader.svelte';
  import { viewport } from './lib/viewport.svelte';
  import ChallengeView from './lib/views/ChallengeView.svelte';
  import HistoryView from './lib/views/HistoryView.svelte';
  import HowToPlayView from './lib/views/HowToPlayView.svelte';
  import TopBar from './lib/components/TopBar.svelte';
  import TabStrip from './lib/components/TabStrip.svelte';
  import Sheet from './lib/components/Sheet.svelte';
  import SettingsPanel from './lib/components/SettingsPanel.svelte';
  import RemoteView from './lib/views/RemoteView.svelte';
  import { RemoteTable } from './lib/table/remote.svelte';
  import { TABLE_ID_RE, restingAt } from './lib/table/protocol';
  import { shareBoard } from './lib/share';
  import { playedShare, suitShare, trainingShare } from './lib/shareRecord';
  import { early } from './lib/dd/early.svelte';

  type Screen = 'home' | 'table' | 'training' | 'challenge' | 'history' | 'howto' | 'remote';
  const SCREENS: Screen[] = ['home', 'table', 'training', 'challenge', 'history', 'howto'];
  const TITLES: Record<string, string> = {
    challenge: 'Challenge the robots', history: 'Hand history', howto: 'How to play',
  };
  /** The visitor count on Cloudflare (server/cf/src/visits.ts): one beacon
   *  per page load, with where the visitor came from. No cookies, and nothing
   *  is sent during play. `npm run site` sets VITE_VISITS; local dev and the
   *  tests never send it. */
  if (import.meta.env.VITE_VISITS === '1') {
    try { navigator.sendBeacon('/visit', document.referrer); } catch { /* never in the way */ }
  }

  const game = new Game(undefined, undefined, undefined, settings.game);
  /** Bidding training, one a game, each with its own deals and log, built
   *  once its game's deals are here: they load when the page is up, for the
   *  game picked on Home, or when Training opens (REQUIREMENTS E2). Second
   *  highest, belted's Suit play is second highest's (the trick rule is the
   *  same, and the auction plays no part). */
  let trainers = $state.raw<Partial<Record<Ruleset, Trainer>>>({});
  const trainerFor = (g: Ruleset): Trainer | null => trainers[g] ?? null;
  function openTraining(g: Ruleset): void {
    loadDeals('training', g).then(() => {
      if (trainers[g]) return;
      const t = new Trainer(undefined, undefined, g);
      if (SHARING) {
        t.onRecap = (recap, board) => {
          if (settings.shareResults) {
            shareBoard(shareStorage, trainingShare(board.dealId, board.boardNum, board.calls,
              { score: recap.score, par: recap.par.score, robotScore: recap.robotScore }, t.ruleset));
          }
        };
      }
      trainers = { ...trainers, [g]: t };
    }, () => { /* the Training screen says so, with Try again */ });
  }
  const suit = new SuitTrainer();
  /** Buy it or belt it's Suit play: its own puzzles (the highest card wins) and save. */
  const beltSuit = new SuitTrainer(undefined, undefined, BELT);

  /** Finished boards, shared anonymously once each is over (share.ts,
   *  docs/SHARED_BOARDS.md): only on the live site (`npm run site` sets
   *  VITE_SHARE), and only while Share results is on. Never during play. */
  const SHARING = import.meta.env.VITE_SHARE === '1';
  const shareStorage = (() => { try { return localStorage; } catch { return null; } })();
  // Tricks 1-2 of History's double dummy are solved in the background from
  // the moment a board ends (dd/early.svelte.ts), and boards left half done
  // carry on.
  early.resume(game.history);
  game.onBoardDone = (record) => early.add(record);
  if (SHARING) {
    game.onBoardDone = (record, graded) => {
      early.add(record);
      if (settings.shareResults && !record.imported) shareBoard(shareStorage, playedShare(record, graded));
    };
    for (const s of [suit, beltSuit]) {
      s.onFinish = (play) => {
        if (settings.shareResults) shareBoard(shareStorage, suitShare(play.puzzle.id, play.west, play.tricks, play.kept, s.ruleset));
      };
    }
  }

  // The screen follows the address (#table, #history, ...), so the browser's
  // back button and the phone's back swipe move between screens. A table is
  // #/t/<id>: the link friends are sent.
  const tableFromHash = (): string | null => {
    const m = /^#\/t\/(.+)$/.exec(location.hash);
    return m && TABLE_ID_RE.test(m[1]) ? m[1] : null;
  };
  const fromHash = (): Screen => {
    if (tableFromHash()) return 'remote';
    const s = location.hash.slice(1) as Screen;
    return SCREENS.includes(s) ? s : 'home';
  };
  let screen = $state<Screen>(fromHash());
  let tableId = $state<string | null>(tableFromHash());
  let settingsOpen = $state(false);
  let creating = $state(false);
  let createError = $state<string | null>(null);

  /** The table open now; closed when you leave it. */
  let remote = $state.raw<RemoteTable | null>(null);
  $effect(() => {
    const id = screen === 'remote' ? tableId : null;
    if (!id) return;
    const t = untrack(() => new RemoteTable(id, {
      storage: (() => { try { return localStorage; } catch { return null; } })(),
      // Finished boards go into Hand history, like solo boards.
      onfinished: (record) => {
        game.importBoards([record]);
        early.add(record);
      },
    }));
    remote = t;
    return () => {
      t.dispose();
      remote = null;
    };
  });

  function onHash(): void {
    screen = fromHash();
    tableId = tableFromHash();
  }

  async function playWithFriends(): Promise<void> {
    if (creating) return;
    creating = true;
    createError = null;
    try {
      // The table plays the game picked on Home, for good (BT10).
      const res = await fetch(settings.game === SECOND_HIGHEST ? 'tables' : `tables?game=${settings.game}`, { method: 'POST' });
      // Cloudflare answers a spent Worker allowance with its own page, not JSON.
      const body = await res.json().catch(() => ({})) as { id?: string; error?: string };
      const resting = body.error === 'resting' || (!body.error && res.status === 429);
      if (resting) throw new Error(`The table server is resting until ${restingAt(Date.now())}. Solo play still works.`);
      if (!res.ok || !body.id) throw new Error(body.error ?? 'The table server said no.');
      location.hash = `/t/${body.id}`;
    } catch (e) {
      createError = e instanceof Error ? e.message : 'Could not reach the table server.';
    } finally {
      creating = false;
    }
  }

  function go(s: Screen): void {
    if (s === screen) return;
    screen = s;
    // A sandboxed frame may refuse history changes; the screen changes anyway.
    try {
      if (s === 'home') history.pushState(null, '', location.pathname + location.search);
      else location.hash = s;
    } catch { /* no back-button support here */ }
    window.scrollTo(0, 0);
  }

  /** Play the game picked on Home. A board of the other game is put away
   *  for a new one under the picked rules; your own board carries on. */
  function play(): void {
    if (game.ruleset !== settings.game) game.newBoard();
    go('table');
  }

  /** From a finished challenge board to the review of both boards. */
  async function review(): Promise<void> {
    go('challenge');
    await tick();
    document.getElementById('challenge-review')?.scrollIntoView();
  }

  $effect(() => {
    settings.applyDeck();
    settings.save();
  });
  // The game picked on Home: its Challenge and Training deals fetched the
  // moment the page is up, and its Training built as they come, so opening
  // either finds them here; Training opened sooner (or for another game)
  // asks for its own.
  $effect(() => {
    const g = settings.game;
    untrack(() => {
      prefetchDeals(g);
      openTraining(g);
    });
  });
  $effect(() => {
    if (screen === 'training') {
      const g = settings.game;
      untrack(() => openTraining(g));
    }
  });
  // The next solo board is dealt under the game picked on Home.
  $effect(() => {
    const picked = settings.game;
    untrack(() => { game.nextRuleset = picked; });
  });
  // Reacts to the setting only; switching it on mid-trick plays a card that
  // is already forced.
  $effect(() => {
    const on = settings.autoPlay;
    untrack(() => {
      game.autoPlayForced = on;
      if (on) game.resumeAutoPlay();
    });
  });
</script>

<svelte:window onpopstate={onHash} onhashchange={onHash} />

{#snippet section()}
  {#if screen === 'training'}
    <TrainingView trainer={trainerFor(settings.game)} suit={settings.game === BELT ? beltSuit : suit}
      failed={dealsState('training', settings.game) === 'failed'} onretry={() => openTraining(settings.game)} />
  {:else if screen === 'challenge'}
    <ChallengeView {game} ondealt={() => go('table')} />
  {:else if screen === 'howto'}
    <HowToPlayView />
  {:else}
    <HistoryView records={game.history} analysis onimport={(boards: HistoryRecord[]) => game.importBoards(boards)} />
  {/if}
{/snippet}

{#if screen === 'home'}
  <HomeView {game} onplay={play} ontraining={() => go('training')} onchallenge={() => go('challenge')}
    onhowto={() => go('howto')} onhistory={() => go('history')} onsettings={() => (settingsOpen = true)}
    onfriends={playWithFriends} shareNotice={SHARING && settings.shareResults && !settings.shareNoticeSeen}
    onsharenoticed={() => (settings.shareNoticeSeen = true)} />
  {#if createError}<div class="notice error rt-create-error" role="alert">{createError}</div>{/if}
{:else if screen === 'remote'}
  {#if remote}<RemoteView table={remote} onhome={() => go('home')} onsettings={() => (settingsOpen = true)} />{/if}
{:else if viewport.wide}
  <!-- A wide screen: the header with every section a tab away, and the
       desktop table with everything on screen. -->
  <div class="dk-app">
    <DeskHeader {screen} {game} onnav={go} />
    {#if screen === 'table'}
      <DesktopTableView {game} onreview={review} />
    {:else}
      <main class="page dk-page">{@render section()}</main>
    {/if}
  </div>
{:else if screen === 'table'}
  <div class="tabbed-table">
    <TabStrip {screen} {game} onnav={go} />
    <div class="tabbed"><TableView {game} onsettings={() => (settingsOpen = true)} onreview={review} /></div>
  </div>
{:else if screen === 'training'}
  <div class="tabbed-table">
    <TabStrip {screen} {game} onnav={go} />
    <div class="tabbed"><TrainingView trainer={trainerFor(settings.game)} suit={settings.game === BELT ? beltSuit : suit}
      failed={dealsState('training', settings.game) === 'failed'} onretry={() => openTraining(settings.game)} /></div>
  </div>
{:else if screen !== 'howto'}
  <div class="screen">
    <TabStrip {screen} {game} onnav={go} />
    <main class="page">{@render section()}</main>
  </div>
{:else}
  <div class="screen">
    <TopBar title={TITLES[screen]} onback={() => go('home')} />
    <main class="page">{@render section()}</main>
  </div>
{/if}

<Sheet open={settingsOpen} title="Settings" onclose={() => (settingsOpen = false)}>
  <SettingsPanel {game} />
</Sheet>
