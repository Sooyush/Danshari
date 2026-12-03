import '@tabler/icons-webfont/dist/tabler-icons.min.css';
import './theme/tokens.css';
import './theme/app.css';

import { createApp, type ViewName } from './app';
import { initTheme } from './theme/theme';
import { foldersView } from './views/folders';
import { reviewView } from './views/review';
import { settingsView } from './views/settings';
import { startView } from './views/start';
import { summaryView } from './views/summary';

async function main(): Promise<void> {
  const api = window.danshari;
  initTheme(api);
  document.documentElement.classList.add(`platform-${api.app.platform}`);

  // Dropping a file anywhere else must not navigate the window.
  for (const t of ['dragover', 'drop']) document.addEventListener(t, (e) => e.preventDefault());

  const [session, roots, scan] = await Promise.all([
    api.session.get(),
    api.roots.list(),
    api.scan.status(),
  ]);

  const ctx = createApp(
    document.getElementById('app') as HTMLElement,
    api,
    {
      start: startView,
      folders: foldersView,
      review: reviewView,
      settings: settingsView,
      summary: summaryView,
    },
    scan,
  );

  // Start screen only on first launch; otherwise resume straight into review.
  const first: ViewName = !session.onboarded ? 'start' : roots.length === 0 ? 'folders' : 'review';
  ctx.go(first);
}

void main();
