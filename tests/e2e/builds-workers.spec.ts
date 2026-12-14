import type { Page } from '@playwright/test';
import type { PlanOutput } from '../../src/builds/types.js';
import type { TaskFakeScript } from '../../src/tasks/fakeRunner.js';
import { codeProject, E2E_RESERVE_KEY, expect, test, type App } from './fixtures.js';

// Phase 13, M2: the start page's assignment of workers (BRIEF-phase-13
// §2.5), a sensitive card fixed on Claude with its reason, and a build with
// the fake provider as a fixed slot, over the fake planner and runner.

const SLOW = { timeout: 30_000 };
const BRIEF = '# Garden: brief\n\n## Deliverables\n\n- Notes.\n- Dependencies.\n- Logic.\n';
const PLAN: PlanOutput = {
  tasks: [
    { title: 'Notes', instruction: 'Write NOTES.md.', doneWhen: 'NOTES.md exists.', dependsOn: [], area: ['NOTES.md'], size: 'S', kind: 'simple' },
    { title: 'Deps', instruction: 'Add a dependency.', doneWhen: 'It is listed.', dependsOn: [], area: ['package.json'], size: 'S', kind: 'simple' },
    { title: 'Logic', instruction: 'Write LOGIC.md.', doneWhen: 'It exists.', dependsOn: [], area: ['LOGIC.md'], size: 'M', kind: 'normal' },
  ],
  commands: ['npm test'],
  checks: [],
};
// Each card writes <TITLE>.md, inside its area: M5's fixed filter turns a free
// worker's change outside its area back to Claude.
const byTitle: TaskFakeScript = (_round, prompt) => {
  const title = /The task: (\w+)/.exec(prompt)?.[1] ?? 'Task';
  return { steps: [{ kind: 'write', file: `${title.toUpperCase()}.md`, content: `${title}.\n` }, { kind: 'end', summary: `Wrote ${title}.` }] };
};

async function goTo(page: Page, app: App, hash: string): Promise<void> {
  await page.goto(app.url);
  await page.locator('nav#rail').waitFor({ state: 'attached' });
  await page.evaluate((target) => (window.location.hash = target), hash);
}

test.describe('a build with free workers', () => {
  test.use({ appOptions: { taskScript: byTitle, reserveProvider: true, buildPlan: PLAN } });

  test('the start page routes simple cards to the free worker once the switch is on, keeps the sensitive one on Claude, and the build runs it there', async ({ page, app }) => {
    await codeProject(app, 'garden', 'Garden', { 'docs/BRIEF.md': BRIEF, 'package.json': '{"name":"garden"}\n' });
    await goTo(page, app, '#/projects/garden');
    await page.getByTestId('build-implement').click();
    const form = page.getByTestId('build-start-form');
    await expect(form).toBeVisible(SLOW);
    const items = form.getByTestId('build-queue-item');
    // Off by default: every card on Claude, and the page says why.
    await expect(form.getByTestId('build-workers-off')).toContainText('every card runs on Claude', SLOW);
    await expect(items.nth(0).getByTestId('build-item-worker')).toHaveValue('claude');
    await expect(items.nth(0).getByTestId('build-item-worker')).toBeDisabled();
    await expect(items.nth(0).getByTestId('build-item-kind')).toHaveText('Planner: simple');
    // On: the simple card goes to the free worker; the sensitive one stays, fixed, with its reason; the normal one on Claude.
    await form.getByTestId('free-workers-switch').check();
    await expect(form.getByTestId('build-workers-off')).toHaveCount(0, SLOW);
    await expect(items.nth(0).getByTestId('build-item-worker')).toHaveValue('provider:fake-reserve', SLOW);
    await expect(items.nth(1).getByTestId('build-item-worker')).toHaveValue('claude');
    await expect(items.nth(1).getByTestId('build-item-worker')).toBeDisabled();
    await expect(items.nth(1).getByTestId('build-item-sensitive')).toHaveText('Stays on Claude: a sensitive area (dependencies and lockfiles).');
    await expect(items.nth(2).getByTestId('build-item-worker')).toHaveValue('claude');
    await expect(items.nth(2).getByTestId('build-item-worker')).toBeEnabled();
    // Codex is listed and not available before M3.
    await expect(items.nth(2).locator('option[value="codex"]')).toHaveAttribute('disabled', '');
    await expect(items.nth(2).locator('option[value="codex"]')).toHaveText('Codex (not available until milestone M3)');
    // M4: the budget and the rate limit hold while the build runs.
    await expect(form.getByTestId('build-workers-budget')).toContainText('only while its requests left today cover a whole card');
    // A normal card outside the sensitive areas may be moved by hand.
    await items.nth(2).getByTestId('build-item-worker').selectOption('provider:fake-reserve');
    await expect(items.nth(2).getByTestId('build-item-worker')).toHaveValue('provider:fake-reserve');
    await form.getByTestId('build-no-checks-confirm').check();
    await form.getByTestId('build-start').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Start the build' }).click();
    await expect(page.getByTestId('build-state')).toHaveText('Finished', SLOW);
    await expect(page.getByTestId('build-task-state')).toHaveText(['Applied', 'Applied', 'Applied']);
    await expect(page.getByTestId('build-task-worker')).toHaveText([' · Worker: fake-reserve', ' · Worker: Claude', ' · Worker: fake-reserve']);
    const cards = page.getByTestId('build-card');
    await expect(cards.filter({ hasText: 'Notes' }).getByTestId('build-card-worker')).toHaveText('Worker: fake-reserve');
    await expect(cards.filter({ hasText: 'Logic' }).getByTestId('build-card-worker')).toHaveText('Worker: fake-reserve');
    await expect(cards.filter({ hasText: 'Deps' }).getByTestId('build-card-worker')).toHaveText('Sensitive (dependencies and lockfiles): on Claude');
    // The fake provider ran Notes and Logic, as a fixed slot (no usage reading in this run); Deps ran on Claude.
    const ran = (title: string) => app.taskRunner.started.filter((round) => round.prompt.includes(`The task: ${title}`)).map((round) => round.provider?.name ?? 'claude');
    expect(ran('Notes')).toEqual(['fake-reserve']);
    expect(ran('Logic')).toEqual(['fake-reserve']);
    expect(ran('Deps')).toEqual(['claude']);
    expect(await page.content()).not.toContain(E2E_RESERVE_KEY);
  });

  test('the server refuses a sensitive card sent to the free worker, whatever the page sent', async ({ page, app }) => {
    await codeProject(app, 'garden', 'Garden', { 'docs/BRIEF.md': BRIEF, 'package.json': '{"name":"garden"}\n' });
    await goTo(page, app, '#/projects/garden');
    await page.getByTestId('free-workers-switch').check();
    await expect(page.getByTestId('free-workers-switch')).toBeChecked(SLOW);
    await page.getByTestId('build-implement').click();
    await expect(page.getByTestId('build-start-form')).toBeVisible(SLOW);
    const id = decodeURIComponent(new URL(page.url()).hash.replace(/^#\/builds\//, ''));
    const answer = await fetch(`http://127.0.0.1:${app.server.port}/api/builds/${encodeURIComponent(id)}/start`, {
      method: 'POST',
      headers: { 'x-briefstack-token': app.server.token, 'content-type': 'application/json', origin: `http://127.0.0.1:${app.server.port}` },
      body: JSON.stringify({
        tasks: PLAN.tasks,
        limit: 3,
        commands: ['npm test'],
        checks: [],
        noChecks: true,
        fixRounds: 0,
        thresholds: { fiveHour: 80, week: 90 },
        confirm: true,
        workers: [{ kind: 'provider', name: 'fake-reserve' }, { kind: 'provider', name: 'fake-reserve' }, { kind: 'claude' }],
      }),
    });
    expect(answer.status).toBe(400);
    expect(await answer.json()).toMatchObject({ code: 'build.invalidStart', params: { items: [{ key: 'workerSensitive', n: 2, sensitive: 'dependencies' }] } });
  });
});
