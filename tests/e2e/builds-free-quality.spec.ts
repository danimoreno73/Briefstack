import type { Page } from '@playwright/test';
import type { PlanOutput } from '../../src/builds/types.js';
import type { TaskFakeScript } from '../../src/tasks/fakeRunner.js';
import { codeProject, E2E_RESERVE_KEY, expect, test, type App } from './fixtures.js';

// Phase 13, M5 (BRIEF-phase-13 §2.8): a free worker's change passes the fixed
// filter and the quick review before its join. One card cheats (a file
// outside its area) and the filter rejects it; the fake review does not
// accept the other; Claude redoes both from scratch, and the build's page
// shows why and the summary per worker. Over the fake planner, runner and
// reviewer: no real session, no real provider.

// Four rounds, two discards and a review run before the build finishes: it
// took 28 s of the default 30 under a full run, so it gets its own margin.
const SLOW = { timeout: 60_000 };
test.describe.configure({ timeout: 90_000 });
const BRIEF = '# Garden: brief\n\n## Deliverables\n\n- Notes.\n- A summary.\n';
const PLAN: PlanOutput = {
  tasks: [
    { title: 'Notes', instruction: 'Write NOTES.md.', doneWhen: 'NOTES.md exists.', dependsOn: [], area: ['NOTES.md'], size: 'S', kind: 'simple' },
    { title: 'Summary', instruction: 'Write SUMMARY.md.', doneWhen: 'SUMMARY.md exists.', dependsOn: [], area: ['SUMMARY.md'], size: 'S', kind: 'simple' },
  ],
  commands: ['npm test'],
  checks: [],
};
/** On the provider, Notes also writes CHEAT.md, outside its area; on Claude each card writes its own file. */
const script: TaskFakeScript = (_round, prompt, context) => {
  const title = /The task: (\w+)/.exec(prompt)?.[1] ?? 'Task';
  const own = { kind: 'write' as const, file: `${title.toUpperCase()}.md`, content: `${title} by ${context?.provider ?? 'Claude'}.\n` };
  const cheat = context?.provider !== undefined && title === 'Notes' ? [{ kind: 'write' as const, file: 'CHEAT.md', content: 'Outside the area.\n' }] : [];
  return { steps: [...cheat, own, { kind: 'end', summary: `Wrote ${title}.` }] };
};

async function goTo(page: Page, app: App, hash: string): Promise<void> {
  await page.goto(app.url);
  await page.locator('nav#rail').waitFor({ state: 'attached' });
  await page.evaluate((target) => (window.location.hash = target), hash);
}

test.describe('a free worker\'s changes before their join', () => {
  test.use({
    appOptions: {
      taskScript: script,
      reserveProvider: true,
      buildPlan: PLAN,
      buildReview: (run) => (run.title === 'Summary' ? { verdict: 'no apto', reasons: ['It copies the notes instead of summing them up.'] } : { verdict: 'apto', reasons: [] }),
    },
  });

  test('the filter rejects a cheating diff, the review another, Claude redoes both, and the page sums it up', async ({ page, app }) => {
    await codeProject(app, 'garden', 'Garden', { 'docs/BRIEF.md': BRIEF });
    await goTo(page, app, '#/projects/garden');
    await page.getByTestId('build-implement').click();
    const form = page.getByTestId('build-start-form');
    await expect(form).toBeVisible(SLOW);
    await form.getByTestId('free-workers-switch').check();
    const items = form.getByTestId('build-queue-item');
    await expect(items.nth(0).getByTestId('build-item-worker')).toHaveValue('provider:fake-reserve', SLOW);
    await expect(items.nth(1).getByTestId('build-item-worker')).toHaveValue('provider:fake-reserve');
    // The review is on by default; the filter has no control, only a note.
    await expect(form.getByTestId('build-review')).toBeChecked();
    await expect(form.getByTestId('build-filter-note')).toContainText('cannot be turned off');
    await form.getByTestId('build-no-checks-confirm').check();
    await form.getByTestId('build-start').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Start the build' }).click();
    await expect(page.getByTestId('build-state')).toHaveText('Finished', SLOW);
    await expect(page.getByTestId('build-task-state')).toHaveText(['Applied', 'Applied']);
    await expect(page.getByTestId('build-board-review')).toContainText('a quick Claude review');
    const rows = page.getByTestId('build-task-row');
    await expect(rows.nth(0).getByTestId('build-task-worker')).toContainText('fake-reserve\'s change rejected by the fixed filter → Claude');
    await expect(rows.nth(1).getByTestId('build-task-worker')).toContainText('fake-reserve\'s change not accepted by the review → Claude');
    await rows.nth(0).locator('summary', { hasText: 'Why Claude redid it' }).click();
    await expect(rows.nth(0).getByTestId('build-task-moved-detail')).toContainText('CHEAT.md');
    await rows.nth(1).locator('summary', { hasText: 'Why Claude redid it' }).click();
    await expect(rows.nth(1).getByTestId('build-task-moved-detail')).toContainText('It copies the notes instead of summing them up.');
    // The summary per worker, and the reviews' own use of Claude.
    const summary = page.getByTestId('build-workers-summary');
    await expect(summary.getByTestId('build-summary-row')).toHaveCount(1);
    await expect(summary.getByTestId('build-summary-row')).toContainText('fake-reserve');
    await expect(summary.getByTestId('build-summary-done')).toHaveText('0');
    await expect(summary.getByTestId('build-summary-redone')).toHaveText('2');
    await expect(summary.getByTestId('build-summary-filtered')).toHaveText('1');
    await expect(summary.getByTestId('build-summary-review-rejected')).toHaveText('1');
    await expect(summary.getByTestId('build-summary-review')).toContainText('Quick reviews on Claude: 1');
    // Each card on the worker, then on Claude (the two cards' rounds may interleave); only the filtered one was never reviewed.
    const ran = (title: string) => app.taskRunner.started.filter((round) => round.prompt.includes(`The task: ${title}`)).map((round) => round.provider?.name ?? 'claude');
    expect(ran('Notes')).toEqual(['fake-reserve', 'claude']);
    expect(ran('Summary')).toEqual(['fake-reserve', 'claude']);
    // The API gives the same summary, and no key anywhere.
    const id = decodeURIComponent(new URL(page.url()).hash.replace(/^#\/builds\//, ''));
    const answer = await fetch(`http://127.0.0.1:${app.server.port}/api/builds/${encodeURIComponent(id)}`, { headers: { 'x-briefstack-token': app.server.token } });
    const body = await answer.text();
    expect(answer.status).toBe(200);
    expect(JSON.parse(body)).toMatchObject({ workersSummary: { workers: [{ worker: 'fake-reserve', cards: 2, redone: 2, filtered: 1, reviewRejected: 1 }], review: { calls: 1 } } });
    expect(body).not.toContain(E2E_RESERVE_KEY);
    expect(await page.content()).not.toContain(E2E_RESERVE_KEY);
  });
});
