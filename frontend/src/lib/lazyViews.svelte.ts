// The screens past Home and the solo table, each its own script (REQUIREMENTS
// E2, U13): the first page carries Home and the table only, and the rest
// come once it is up, or the moment one is opened. `views` holds each one
// loaded; a failed download is forgotten, so asking again tries again.
import type ChallengeView from './views/ChallengeView.svelte';
import type DesktopTableView from './views/DesktopTableView.svelte';
import type HistoryView from './views/HistoryView.svelte';
import type HowToPlayView from './views/HowToPlayView.svelte';
import type RemoteView from './views/RemoteView.svelte';
import type TrainingView from './views/TrainingView.svelte';

interface Views {
  training: typeof TrainingView;
  challenge: typeof ChallengeView;
  history: typeof HistoryView;
  howto: typeof HowToPlayView;
  remote: typeof RemoteView;
  desktop: typeof DesktopTableView;
}
export type ViewName = keyof Views;

const IMPORTS: { [K in ViewName]: () => Promise<{ default: Views[K] }> } = {
  training: () => import('./views/TrainingView.svelte'),
  challenge: () => import('./views/ChallengeView.svelte'),
  history: () => import('./views/HistoryView.svelte'),
  howto: () => import('./views/HowToPlayView.svelte'),
  remote: () => import('./views/RemoteView.svelte'),
  desktop: () => import('./views/DesktopTableView.svelte'),
};

export const views: Partial<Views> & { failed: Partial<Record<ViewName, boolean>> } = $state({ failed: {} });
const pending = new Set<ViewName>();

export function wantView(name: ViewName): void {
  if (views[name] || pending.has(name)) return;
  pending.add(name);
  views.failed[name] = false;
  IMPORTS[name]().then((m) => {
    (views as Partial<Views>)[name] = m.default as never;
  }, () => {
    views.failed[name] = true;
  }).finally(() => pending.delete(name));
}

/** Every screen, once the page is idle: the phone's first page stays light,
 *  and the next screen opened is already here. */
export function prefetchViews(): void {
  const run = () => (Object.keys(IMPORTS) as ViewName[]).forEach(wantView);
  const idle = (globalThis as { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => void }).requestIdleCallback;
  if (idle) idle(run, { timeout: 3000 }); else setTimeout(run, 1000);
}
