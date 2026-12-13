import path from 'node:path';
import type { Page } from '@playwright/test';
import { updateConfig } from '../../src/config/index.js';
import type { PlanOutput } from '../../src/builds/types.js';
import type { TaskFakeScript } from '../../src/tasks/fakeRunner.js';
import { clickNav, codeProject, E2E_RESERVE_KEY, expect, test, type App } from './fixtures.js';

// Phase 12, M4: a build that goes on with a reserve provider at the usage
// threshold (BRIEF-phase-12 §5), over the fake planner and the fake task
// runner, which reads the fake provider's key file as the real runner does
// and sends it nowhere. Settings lists the provider, read-only.

const SLOW = { timeout: 30_000 };
const BRIEF = '# Garden: brief\n\n## Deliverables\n\n- Notes.\n- A summary.\n';
const byTitle: TaskFakeScript = (_round, prompt) => {
  const title = /The task: (\w+)/.exec(prompt)?.[1] ?? 'Task';
  return { steps: [{ kind: 'write', file: `${title.toUpperCase()}.md`, content: `${title}.\n` }, { kind: 'end', summary: `Wrote ${title}.` }] };
};

async function goTo(page: Page, app: App, hash: string): Promise<void> {
  await page.goto(app.url);
  await page.locator('nav#rail').waitFor({ state: 'attached' });
  await page.evaluate((target) => (window.location.hash = target), hash);
}

// Each card with its area, as the planner gives them since phase 11: a card without one is the whole project, which
// the sensitive-area rule (phase 13, M2) never gives to a reserve.
const PLAN: PlanOutput = {
  tasks: [
    { title: 'Notes', instruction: 'Write NOTES.md.', doneWhen: 'NOTES.md exists.', dependsOn: [], area: ['NOTES.md'], size: 'S' },
    { title: 'Summary', instruction: 'Write SUMMARY.md from the notes.', doneWhen: 'SUMMARY.md exists.', dependsOn: [1], area: ['SUMMARY.md'], size: 'S' },
  ],
  commands: ['npm test'],
  checks: [],
};

test.describe('a build with a reserve provider', () => {
  // The first reading is over the 5-hour threshold, the second below it: Notes runs on the reserve, Summary on Claude.
  test.use({ appOptions: { taskScript: byTitle, reserveProvider: true, buildPlan: PLAN, buildUsage: [{ kind: 'ok', fiveHour: 95, sevenDay: 10 }, { kind: 'ok', fiveHour: 20, sevenDay: 10 }] } });

  test('the start page warns, the build goes on with the reserve at the threshold, and each card shows its provider', async ({ page, app }) => {
    await codeProject(app, 'garden', 'Garden', { 'docs/BRIEF.md': BRIEF });
    await goTo(page, app, '#/projects/garden');
    await page.getByTestId('build-implement').click();
    await expect(page.getByTestId('build-start-form')).toBeVisible(SLOW);
    await page.getByTestId('build-no-checks-confirm').check();
    await expect(page.getByTestId('build-reserve')).toHaveValue('');
    await expect(page.getByTestId('build-reserve-warning')).toHaveCount(0);
    // One switch (phase 13): the reserve is offered once the project's free workers are on.
    await expect(page.getByTestId('build-reserve')).toBeDisabled(SLOW);
    await page.getByTestId('free-workers-switch').check();
    await expect(page.getByTestId('build-reserve')).toBeEnabled(SLOW);
    await page.getByTestId('build-reserve').selectOption('fake-reserve');
    await expect(page.getByTestId('build-reserve-warning')).toContainText('is billed per use to its key');
    await expect(page.getByTestId('build-reserve-warning')).toContainText('it receives the code, the prompts and the command output');
    // The scrub is on by default: no warning about it (step 43).
    await expect(page.getByTestId('build-reserve-scrub-off')).toHaveCount(0);
    await page.getByTestId('build-start').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Start the build' }).click();
    await expect(page.getByTestId('build-state')).toHaveText('Finished', SLOW);
    await expect(page.getByTestId('build-task-state')).toHaveText(['Applied', 'Applied']);
    const rows = page.getByTestId('build-task-row');
    await expect(rows.nth(0).getByTestId('build-task-provider')).toHaveText('on fake-reserve');
    await expect(rows.nth(1).getByTestId('build-task-provider')).toHaveCount(0);
    expect(await page.content()).not.toContain(E2E_RESERVE_KEY);
    await expect(page.getByTestId('build-board-reserve')).toHaveText('At the usage threshold it goes on with the reserve provider fake-reserve, while this project\'s free workers are on; otherwise it pauses.');
    // The build's API answer holds the provider's name, never its key (review of M4, I3).
    const id = decodeURIComponent(new URL(page.url()).hash.replace(/^#\/builds\//, ''));
    const answer = await fetch(`http://127.0.0.1:${app.server.port}/api/builds/${encodeURIComponent(id)}`, { headers: { 'x-briefstack-token': app.server.token } });
    const body = await answer.text();
    expect(answer.status).toBe(200);
    expect(body).toContain('"reserve":"fake-reserve"');
    expect(body).not.toContain(E2E_RESERVE_KEY);
    const rounds = app.taskRunner.started.map((round) => round.provider?.name ?? 'claude');
    expect(rounds).toEqual(['fake-reserve', 'claude']);
  });

  test('Settings lists the provider without its key and checks it on a click', async ({ page, app }) => {
    await page.goto(app.url);
    await clickNav(page, 'Settings');
    const card = page.getByTestId('providers-card');
    await expect(card.getByTestId('provider')).toHaveCount(1);
    await expect(card).toContainText('fake-reserve');
    await expect(card).toContainText('https://reserve.e2e.invalid/anthropic');
    await expect(card.getByTestId('provider-check')).toHaveCount(0);
    await card.getByTestId('provider-check-button').click();
    // The fixtures' fake endpoint answers 404 without a key; the key file is there; the key is not checked.
    await expect(card.getByTestId('provider-key-file')).toHaveText('Key file: present', SLOW);
    await expect(card.getByTestId('provider-endpoint')).toHaveText('Endpoint: answers (HTTP 404)');
    await expect(card).toContainText('Key: not checked');
    expect(await page.content()).not.toContain(E2E_RESERVE_KEY);
    // With the scrub on (the default) there is no warning about it.
    await expect(page.getByTestId('provider-scrub-off')).toHaveCount(0);
  });

  // Phase 12, step 43: config.json turns the provider rounds' credential scrub off; Settings and the start page say so.
  test('with the scrub off in config.json, Settings and the start page warn that the commands see the key', async ({ page, app }) => {
    await updateConfig(path.join(app.home, 'config.json'), { providerSubprocessScrub: false });
    await page.goto(app.url);
    await clickNav(page, 'Settings');
    await expect(page.getByTestId('provider-scrub-off')).toContainText('The approved commands see the provider\'s key in their environment');
    await expect(page.getByTestId('provider-scrub-off')).toContainText('"providerSubprocessScrub": false');
    await codeProject(app, 'garden', 'Garden', { 'docs/BRIEF.md': BRIEF });
    await goTo(page, app, '#/projects/garden');
    await page.getByTestId('build-implement').click();
    await expect(page.getByTestId('build-start-form')).toBeVisible(SLOW);
    await expect(page.getByTestId('build-reserve-scrub-off')).toHaveCount(0);
    await page.getByTestId('free-workers-switch').check();
    await expect(page.getByTestId('build-reserve')).toBeEnabled(SLOW);
    await page.getByTestId('build-reserve').selectOption('fake-reserve');
    await expect(page.getByTestId('build-reserve-scrub-off')).toContainText('can read the provider\'s key from its environment');
    expect(await page.content()).not.toContain(E2E_RESERVE_KEY);
  });
});

// Phase 13, one switch (the user's decision of 2026-12-13): with the project's free workers off there is no reserve.
test.describe('a reserve with the project\'s free workers off', () => {
  test.use({ appOptions: { taskScript: byTitle, reserveProvider: true, buildPlan: PLAN } });

  test('the start page does not offer it and says why, and the server refuses it', async ({ page, app }) => {
    await codeProject(app, 'garden', 'Garden', { 'docs/BRIEF.md': BRIEF });
    await goTo(page, app, '#/projects/garden');
    await page.getByTestId('build-implement').click();
    const form = page.getByTestId('build-start-form');
    await expect(form).toBeVisible(SLOW);
    await expect(form.getByTestId('build-workers-off')).toBeVisible(SLOW);
    await expect(form.getByTestId('build-reserve')).toBeDisabled();
    await expect(form.getByTestId('build-reserve')).toHaveValue('');
    await expect(form.getByTestId('build-reserve-off-note')).toContainText('the project sends no code to a third party, so at the threshold the build pauses');
    await expect(form.getByTestId('build-reserve-warning')).toHaveCount(0);
    const id = decodeURIComponent(new URL(page.url()).hash.replace(/^#\/builds\//, ''));
    const answer = await fetch(`http://127.0.0.1:${app.server.port}/api/builds/${encodeURIComponent(id)}/start`, {
      method: 'POST',
      headers: { 'x-briefstack-token': app.server.token, 'content-type': 'application/json', origin: `http://127.0.0.1:${app.server.port}` },
      body: JSON.stringify({ tasks: PLAN.tasks, limit: 2, commands: ['npm test'], checks: [], noChecks: true, fixRounds: 0, thresholds: { fiveHour: 80, week: 90 }, confirm: true, reserve: 'fake-reserve' }),
    });
    expect(answer.status).toBe(400);
    expect(await answer.json()).toMatchObject({ code: 'build.invalidStart', params: { items: [{ key: 'reserveOff' }] } });
    // Turned on, the reserve is offered again.
    await form.getByTestId('free-workers-switch').check();
    await expect(form.getByTestId('build-reserve')).toBeEnabled(SLOW);
    await expect(form.getByTestId('build-reserve-off-note')).toHaveCount(0);
    // Chosen, then the switch turned off again: the choice is dropped, so the start sends no reserve.
    await form.getByTestId('build-reserve').selectOption('fake-reserve');
    await form.getByTestId('free-workers-switch').uncheck();
    await expect(form.getByTestId('build-reserve')).toBeDisabled(SLOW);
    await expect(form.getByTestId('build-reserve')).toHaveValue('');
    await expect(form.getByTestId('build-reserve-warning')).toHaveCount(0);
  });
});

// Notes takes a few seconds, so the switch can be turned off while it runs on the reserve.
const slowNotes: TaskFakeScript = (round, prompt) => {
  const steps = byTitle(round, prompt)?.steps ?? [];
  return { steps: prompt.includes('The task: Notes') ? [{ kind: 'wait', ms: 4000 }, ...steps] : steps };
};

test.describe('a reserve whose project\'s free workers go off during the build', () => {
  // Every reading is over the 5-hour threshold: Notes starts on the reserve; at Summary's threshold the switch is off.
  const over = { kind: 'ok' as const, fiveHour: 95, sevenDay: 10 };
  test.use({ appOptions: { taskScript: slowNotes, reserveProvider: true, buildPlan: PLAN, buildUsage: [over, over, over, over, over, over] } });

  test('the build pauses at the next threshold and its page says the switch was off', async ({ page, app }) => {
    await codeProject(app, 'garden', 'Garden', { 'docs/BRIEF.md': BRIEF });
    await goTo(page, app, '#/projects/garden');
    await page.getByTestId('build-implement').click();
    await expect(page.getByTestId('build-start-form')).toBeVisible(SLOW);
    await page.getByTestId('build-no-checks-confirm').check();
    await page.getByTestId('free-workers-switch').check();
    await expect(page.getByTestId('build-reserve')).toBeEnabled(SLOW);
    await page.getByTestId('build-reserve').selectOption('fake-reserve');
    await page.getByTestId('build-start').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Start the build' }).click();
    await expect(page.getByTestId('build-task-state').first()).toHaveText('Running', SLOW);
    const off = await fetch(`http://127.0.0.1:${app.server.port}/api/projects/garden/free-workers`, {
      method: 'PUT',
      headers: { 'x-briefstack-token': app.server.token, 'content-type': 'application/json', origin: `http://127.0.0.1:${app.server.port}` },
      body: JSON.stringify({ on: false }),
    });
    expect(off.status).toBe(200);
    await expect(page.getByTestId('build-state')).toHaveText('Paused', SLOW);
    await expect(page.getByTestId('build-reserve-off')).toContainText('fake-reserve', SLOW);
    await expect(page.getByTestId('build-task-state')).toHaveText(['Applied', 'Queued']);
    expect(app.taskRunner.started.map((round) => round.provider?.name ?? 'claude')).toEqual(['fake-reserve']);
  });
});

test('without reserve providers, the start page offers no choice and Settings no card', async ({ page, app }) => {
  await codeProject(app, 'garden', 'Garden', { 'docs/BRIEF.md': BRIEF });
  await goTo(page, app, '#/projects/garden');
  await page.getByTestId('build-implement').click();
  await expect(page.getByTestId('build-start-form')).toBeVisible(SLOW);
  await expect(page.getByTestId('build-threshold-week')).toBeVisible();
  await expect(page.getByTestId('build-reserve')).toHaveCount(0);
  await clickNav(page, 'Settings');
  await expect(page.getByTestId('claude-card')).toBeVisible();
  await expect(page.getByTestId('providers-card')).toHaveCount(0);
});
