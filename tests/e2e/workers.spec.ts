import type { Page } from '@playwright/test';
import { addRequests, providerKey } from '../../src/workers/store.js';
import { clickNav, codeProject, E2E_RESERVE_KEY, expect, test, type App } from './fixtures.js';

// Phase 13, M1: free workers in Settings (limits and use today, read-only)
// and a project's free-workers switch, off by default, over the fakes.

const SLOW = { timeout: 30_000 };
const BRIEF = '# Garden: brief\n\n## Deliverables\n\n- Notes.\n';

async function goTo(page: Page, app: App, hash: string): Promise<void> {
  await page.goto(app.url);
  await page.locator('nav#rail').waitFor({ state: 'attached' });
  await page.evaluate((target) => (window.location.hash = target), hash);
}

test.describe('free workers', () => {
  test.use({ appOptions: { reserveProvider: true } });

  test('Settings shows each worker with its limits and its use today, Codex not available yet, and no key', async ({ page, app }) => {
    await addRequests(app.home, providerKey('fake-reserve'), 12, new Date());
    await page.goto(app.url);
    await clickNav(page, 'Settings');
    const card = page.getByTestId('workers-card');
    await expect(card.getByTestId('worker')).toHaveCount(1);
    await expect(card.getByTestId('worker')).toContainText('fake-reserve');
    await expect(card.getByTestId('worker-limits')).toHaveText('At most 1 card at once · 50 requests a day');
    await expect(card.getByTestId('worker-use')).toHaveText('Used today: 12 · left: 38');
    await expect(card.getByTestId('worker-codex')).toContainText('Off (set "codexWorker" in config.json by hand to turn it on)');
    await expect(card.getByTestId('worker-codex-use')).toHaveText('Used today: 0');
    await expect(card.getByTestId('worker-codex-unavailable')).toContainText('Not available yet');
    expect(await page.content()).not.toContain(E2E_RESERVE_KEY);
  });

  test('a project\'s switch is off by default, says where the code would go, and is remembered', async ({ page, app }) => {
    await codeProject(app, 'garden', 'Garden', { 'docs/BRIEF.md': BRIEF });
    await goTo(page, app, '#/projects/garden');
    const box = page.getByTestId('free-workers');
    await expect(box.getByTestId('free-workers-switch')).not.toBeChecked(SLOW);
    await expect(box.getByTestId('free-workers-state')).toContainText('no card of this project\'s builds is given to a free worker');
    await expect(box.getByTestId('free-workers-state')).toContainText('Only a reserve provider you choose at a build\'s start');
    await expect(box).toContainText('OpenRouter\'s privacy settings for free models');
    await box.getByTestId('free-workers-switch').check();
    await expect(box.getByTestId('free-workers-state')).toContainText('simple cards of this project\'s builds may run on a free worker');
    await page.reload();
    await expect(page.getByTestId('free-workers-switch')).toBeChecked(SLOW);
  });
});
