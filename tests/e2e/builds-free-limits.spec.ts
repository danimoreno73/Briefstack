import type { Page } from '@playwright/test';
import type { PlanOutput } from '../../src/builds/types.js';
import type { TaskFakeScript } from '../../src/tasks/fakeRunner.js';
import { codeProject, E2E_RESERVE_KEY, expect, test, type App } from './fixtures.js';

// Phase 13, M4 (BRIEF-phase-13 §2.7): a free worker that answers 429 twice
// is exhausted, and its card ends on Claude from scratch, saying so; Settings
// shows until when. Over the fake planner and runner: the fake provider's
// rounds are rate-limited by the script, never a real one.

const SLOW = { timeout: 30_000 };
const BRIEF = '# Garden: brief\n\n## Deliverables\n\n- Notes.\n';
const PLAN: PlanOutput = {
  tasks: [{ title: 'Notes', instruction: 'Write NOTES.md.', doneWhen: 'NOTES.md exists.', dependsOn: [], area: ['NOTES.md', 'FREE.md'], size: 'S', kind: 'simple' }],
  commands: ['npm test'],
  checks: [],
};
/** On the provider every round writes FREE.md and is refused for the rate limit; on Claude it writes NOTES.md. */
const limited: TaskFakeScript = (_round, _prompt, context) =>
  context?.provider === undefined
    ? { steps: [{ kind: 'write', file: 'NOTES.md', content: 'Notes.\n' }, { kind: 'end', summary: 'Wrote NOTES.md.' }] }
    : { steps: [{ kind: 'write', file: 'FREE.md', content: 'partial\n' }, { kind: 'rateLimit', text: 'Rate limit exceeded: free-models-per-day' }] };

async function goTo(page: Page, app: App, hash: string): Promise<void> {
  await page.goto(app.url);
  await page.locator('nav#rail').waitFor({ state: 'attached' });
  await page.evaluate((target) => (window.location.hash = target), hash);
}

test.describe('a free worker that answers 429 twice', () => {
  test.use({ appOptions: { taskScript: limited, reserveProvider: true, buildPlan: PLAN, rateLimitWaitMs: 200 } });

  test('is exhausted until the next UTC day, and its card ends on Claude from scratch, saying so', async ({ page, app }) => {
    await codeProject(app, 'garden', 'Garden', { 'docs/BRIEF.md': BRIEF });
    await goTo(page, app, '#/projects/garden');
    await page.getByTestId('build-implement').click();
    const form = page.getByTestId('build-start-form');
    await expect(form).toBeVisible(SLOW);
    await form.getByTestId('free-workers-switch').check();
    await expect(form.getByTestId('build-queue-item').nth(0).getByTestId('build-item-worker')).toHaveValue('provider:fake-reserve', SLOW);
    await form.getByTestId('build-no-checks-confirm').check();
    await form.getByTestId('build-start').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Start the build' }).click();
    await expect(page.getByTestId('build-state')).toHaveText('Finished', SLOW);
    await expect(page.getByTestId('build-task-state')).toHaveText(['Applied']);
    await expect(page.getByTestId('build-task-worker')).toContainText('fake-reserve exhausted until');
    await expect(page.getByTestId('build-task-worker')).toContainText('→ Claude');
    await expect(page.getByTestId('build-card').filter({ hasText: 'Notes' }).getByTestId('build-card-worker')).toContainText('fake-reserve exhausted until');
    // Twice on the provider, then once on Claude (that the provider's FREE.md never reaches the branch is the unit test's).
    const ran = app.taskRunner.started.map((round) => round.provider?.name ?? 'claude');
    expect(ran).toEqual(['fake-reserve', 'fake-reserve', 'claude']);
    const id = decodeURIComponent(new URL(page.url()).hash.replace(/^#\/builds\//, ''));
    const answer = await fetch(`http://127.0.0.1:${app.server.port}/api/builds/${encodeURIComponent(id)}`, { headers: { 'x-briefstack-token': app.server.token } });
    expect(answer.status).toBe(200);
    const view = (await answer.json()) as { tasks: { moved?: { from: string; reason: string } }[] };
    expect(view.tasks[0]?.moved).toMatchObject({ from: 'fake-reserve', reason: 'exhausted' });
    // Settings shows until when the worker is exhausted.
    await goTo(page, app, '#/settings');
    await expect(page.getByTestId('workers-card').getByTestId('worker-exhausted')).toContainText('Exhausted until', SLOW);
    expect(await page.content()).not.toContain(E2E_RESERVE_KEY);
  });
});
