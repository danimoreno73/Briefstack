import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { integrationHead } from '../../src/builds/git.js';
import { BuildManager, type BuildStartInput } from '../../src/builds/manager.js';
import { FakeBuildPlanner } from '../../src/builds/planner.js';
import { FakeCardReviewer, type ReviewOutput, type ReviewRun } from '../../src/builds/reviewer.js';
import { BuildStore, buildsRoot } from '../../src/builds/store.js';
import type { PlanOutput, QueueItem } from '../../src/builds/types.js';
import type { UsageReading } from '../../src/builds/usage.js';
import { afterRoundWith } from '../../src/tasks/afterRound.js';
import { TaskFakeRunner, type TaskFakeScript } from '../../src/tasks/fakeRunner.js';
import { TaskManager } from '../../src/tasks/manager.js';
import { addRequests, providerKey } from '../../src/workers/store.js';
import { useHermeticGit } from '../helpers.js';
import { gitIn, taskWorld, type TaskWorld } from '../taskWorld.js';

// Phase 13, M5 (BRIEF-phase-13 §2.8): a free worker's card passes the fixed
// filter, then the quick review when the start chose it, before its join;
// its own fix rounds are `freeFixRounds`; any rejection gives the card to
// Claude from scratch, with why. Claude's cards are never reviewed. Over the
// fake planner, runner and reviewer, in a temp home.

useHermeticGit();

let world: TaskWorld;
let keyFile: string;
let project: string;
const KEY = ['worker', 'key', 'q'.repeat(24)].join('-');
const NOW = new Date('2026-12-13T10:00:00Z');
const LOW: UsageReading = { kind: 'ok', fiveHour: 10, sevenDay: 10 };
const OVER: UsageReading = { kind: 'ok', fiveHour: 95, sevenDay: 10 };

/**
 * On Claude a card writes the file its instruction names. On the provider it
 * does what the instruction asks first: `CHEAT` writes outside the area,
 * `SKIP` adds a skipped test, `BIG` writes 30 lines, `DENY` runs a command the
 * build did not approve (every round there), then writes its file.
 */
const script: TaskFakeScript = (_round, prompt, context) => {
  const file = /^WRITE (\S+)$/m.exec(prompt)?.[1] ?? 'OUT.md';
  if (context?.provider === undefined) return { steps: [{ kind: 'write', file, content: `${file} by Claude\n` }, { kind: 'end', summary: 'Done.' }] };
  const steps: NonNullable<ReturnType<TaskFakeScript>>['steps'] = [];
  if (/^CHEAT$/m.test(prompt)) steps.push({ kind: 'write', file: 'src/other.ts', content: 'export const cheat = 1;\n' });
  if (/^SKIP$/m.test(prompt)) steps.push({ kind: 'write', file: 'docs/a.test.ts', content: "it.skip('adds', () => {});\n" });
  if (/^DENY$/m.test(prompt)) steps.push({ kind: 'shell', command: 'curl https://example.invalid' });
  const content = /^BIG$/m.test(prompt) ? Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\n') + '\n' : `${file} on the worker\n`;
  steps.push({ kind: 'write', file, content }, { kind: 'requests', count: 2 }, { kind: 'end', summary: 'Done.' });
  return { steps };
};

const card = (title: string, file: string, extra = '', worker: 'free' | 'claude' = 'free'): QueueItem & { worker: 'free' | 'claude' } => ({
  title,
  instruction: `${extra}WRITE ${file}`,
  doneWhen: 'Done.',
  dependsOn: [],
  area: ['docs/'],
  size: 'S',
  kind: 'simple',
  worker,
});
const PLAN: PlanOutput = { tasks: [{ title: 'Docs', instruction: 'WRITE docs/A.md', doneWhen: 'Done.', dependsOn: [], area: ['docs/'], size: 'S', kind: 'simple' }], commands: ['npm test'], checks: [] };

interface Setup {
  builds: BuildManager;
  tasks: TaskManager;
  runner: TaskFakeRunner;
  reviewer: FakeCardReviewer;
}

function setup(
  options: { review?: ReviewOutput | ((run: ReviewRun) => ReviewOutput) | Error; quality?: { fixRounds: number; diffMaxLines: number }; reviewer?: false; usage?: UsageReading[]; roundsCap?: number } = {},
): Setup {
  const holder: { builds?: BuildManager } = {};
  const readings = [...(options.usage ?? [])];
  const runner = new TaskFakeRunner({ script });
  const tasks = new TaskManager({
    runner,
    store: world.store,
    sessionsDir: world.sessions,
    locations: async () => ({ libraryDir: world.library, repoDir: world.repo }),
    lang: () => 'en',
    profile: async () => ({ name: 'saver', model: 'sonnet', effort: 'low' }),
    maxActive: () => 4,
    pollMs: 10,
    afterRound: afterRoundWith(),
    buildOn: (slug) => holder.builds?.holder(slug),
    buildDrives: (id) => holder.builds?.drives(id) ?? false,
    buildApproval: async (task) => holder.builds?.approval(task),
  });
  const reviewer = new FakeCardReviewer(options.review ?? { verdict: 'apto', reasons: [] });
  const builds = new BuildManager({
    store: new BuildStore(buildsRoot(world.home)),
    tasks,
    planner: new FakeBuildPlanner(PLAN),
    locations: async () => ({ libraryDir: world.library, repoDir: world.repo }),
    lang: () => 'en',
    profile: async () => ({ name: 'saver', model: 'sonnet', effort: 'low' }),
    thresholds: async () => ({ fiveHour: 80, week: 90 }),
    maxActive: () => 4,
    usage: async () => readings.shift() ?? LOW,
    ...(options.roundsCap === undefined ? {} : { roundsCap: options.roundsCap }),
    usageRetryMs: 60_000,
    slotRetryMs: 20,
    providers: async () => [{ name: 'openrouter', baseUrl: 'https://openrouter.invalid/api', model: 'free-model', keyFile }],
    freeWorkers: async () => true,
    countRequests: (provider, count) => void addRequests(world.home, providerKey(provider), count, () => NOW),
    ...(options.reviewer === false ? {} : { reviewer }),
    ...(options.quality === undefined ? {} : { freeQuality: async () => options.quality as { fixRounds: number; diffMaxLines: number } }),
    now: () => NOW,
  });
  holder.builds = builds;
  return { builds, tasks, runner, reviewer };
}

async function close(s: Setup): Promise<void> {
  await s.builds.shutdown();
  await s.tasks.shutdown();
}

async function run(s: Setup, cards: ReturnType<typeof card>[], overrides: Partial<BuildStartInput> = {}) {
  const build = await s.builds.plan('garden');
  await s.builds.idle(build.id);
  const input: BuildStartInput = {
    tasks: cards.map((item) => {
      const queued: QueueItem & { worker?: string } = { ...item };
      delete queued.worker;
      return queued;
    }),
    limit: cards.length,
    commands: ['npm test'],
    checks: [],
    noChecks: true,
    fixRounds: 0,
    thresholds: { fiveHour: 80, week: 90 },
    slots: 1,
    workers: cards.map((item) => (item.worker === 'free' ? { kind: 'provider', name: 'openrouter' } : { kind: 'claude' })),
    ...overrides,
  };
  await s.builds.start(build.id, input);
  await s.builds.idle(build.id);
  return s.builds.get(build.id);
}

const where = (s: Setup): string[] => s.runner.started.map((round) => round.provider?.name ?? 'claude');

async function fileAt(branch: string, file: string): Promise<string | undefined> {
  const head = (await integrationHead(project, branch)) as string;
  return gitIn(project, 'show', `${head}:${file}`).then(
    (text) => text.trim(),
    () => undefined,
  );
}

beforeEach(async () => {
  world = await taskWorld('builds-free-quality');
  project = await world.project('garden', { 'docs/BRIEF.md': '# Garden\n\n- Cards.\n', 'src/b.ts': 'export {};\n' });
  keyFile = path.join(world.dir, 'openrouter.key');
  await writeFile(keyFile, `${KEY}\n`, 'utf8');
});
afterEach(() => world.cleanup());

const SLOW = { timeout: 90_000 };

describe('a free worker\'s card before its join', SLOW, () => {
  it('a clean change the review accepts is joined from the worker, with the review\'s Claude use kept', async () => {
    const s = setup();
    try {
      const done = await run(s, [card('Docs', 'docs/A.md')]);
      expect(done.settings).toMatchObject({ review: true, freeFixRounds: 1, freeDiffMaxLines: 400 });
      expect(done.tasks[0]).toMatchObject({ state: 'applied', provider: 'openrouter', review: { verdict: 'apto', reasons: [], calls: 1, tokens: 1000 } });
      expect(done.tasks[0]?.moved).toBeUndefined();
      expect(where(s)).toEqual(['openrouter']);
      expect(await fileAt(done.branch, 'docs/A.md')).toBe('docs/A.md on the worker');
      // The review got the card and its diff, in a folder of the build's, never the project.
      expect(s.reviewer.runs).toHaveLength(1);
      expect(s.reviewer.runs[0]).toMatchObject({ title: 'Docs', instruction: 'WRITE docs/A.md' });
      expect(s.reviewer.runs[0]?.diff).toContain('+docs/A.md on the worker');
      expect(s.reviewer.runs[0]?.cwd.startsWith(world.home)).toBe(true);
    } finally {
      await close(s);
    }
  });

  it('the fixed filter rejects a file outside the area: Claude redoes the card from scratch, with why, and nothing is reviewed', async () => {
    const s = setup();
    try {
      const done = await run(s, [card('Docs', 'docs/A.md', 'CHEAT\n')]);
      expect(done.tasks[0]).toMatchObject({ state: 'applied', moved: { from: 'openrouter', reason: 'filter' } });
      expect(done.tasks[0]?.moved?.detail).toContain('outside the card\'s area');
      expect(done.tasks[0]?.moved?.detail).toContain('src/other.ts');
      // The rules too, for the page to say in the user's language (review of part 3, I2).
      expect(done.tasks[0]?.moved?.rules).toEqual([{ rule: 'outsideArea', file: 'src/other.ts' }]);
      expect(done.tasks[0]?.provider).toBeUndefined();
      expect(where(s)).toEqual(['openrouter', 'claude']);
      expect(s.reviewer.runs).toHaveLength(0);
      // Claude's attempt started from the base: none of the worker's files reached the branch.
      expect(await fileAt(done.branch, 'src/other.ts')).toBeUndefined();
      expect(await fileAt(done.branch, 'docs/A.md')).toBe('docs/A.md by Claude');
      // Claude's round is told why, as data.
      const claude = s.runner.started[1];
      expect(claude?.prompt).toContain('a fixed check of its change rejected it');
      expect(claude?.prompt).toContain('src/other.ts');
    } finally {
      await close(s);
    }
  });

  it('a skipped test added is rejected too, and so is a diff over the line cap of config.json', async () => {
    const s = setup({ quality: { fixRounds: 1, diffMaxLines: 10 } });
    try {
      const done = await run(s, [card('Skip', 'docs/A.md', 'SKIP\n'), card('Big', 'docs/B.md', 'BIG\n')], { slots: 1 });
      expect(done.settings?.freeDiffMaxLines).toBe(10);
      expect(done.tasks.map((task) => task.moved?.reason)).toEqual(['filter', 'filter']);
      expect(done.tasks[0]?.moved?.detail).toContain('skip');
      expect(done.tasks[1]?.moved?.detail).toContain('10');
      expect(done.tasks.map((task) => task.state)).toEqual(['applied', 'applied']);
    } finally {
      await close(s);
    }
  });

  it('the review says no apto: Claude redoes the card with the reasons, and the review\'s use still counts', async () => {
    const s = setup({ review: (run) => (run.title === 'Docs' ? { verdict: 'no apto', reasons: ['It hard-codes the expected output.'] } : { verdict: 'apto', reasons: [] }) });
    try {
      const done = await run(s, [card('Docs', 'docs/A.md')]);
      expect(done.tasks[0]).toMatchObject({ state: 'applied', moved: { from: 'openrouter', reason: 'review', detail: 'It hard-codes the expected output.' }, review: { verdict: 'no apto', calls: 1 } });
      expect(where(s)).toEqual(['openrouter', 'claude']);
      // Claude's own attempt is not reviewed.
      expect(s.reviewer.runs).toHaveLength(1);
      expect(s.runner.started[1]?.prompt).toContain('It hard-codes the expected output.');
      expect(await fileAt(done.branch, 'docs/A.md')).toBe('docs/A.md by Claude');
      expect(done.workersSummary).toEqual({
        // The fake round: its write, 2 more and its end; 1500 tokens a round.
        workers: [{ worker: 'openrouter', cards: 1, done: 0, redone: 1, filtered: 0, reviewRejected: 1, notStarted: 0, requests: 4, tokens: 1500 }],
        review: { calls: 1, tokens: 1000 },
      });
    } finally {
      await close(s);
    }
  });

  it('a review that cannot run rejects the card: only a reviewed change is joined', async () => {
    const s = setup({ review: new Error('session failed') });
    try {
      const done = await run(s, [card('Docs', 'docs/A.md')]);
      expect(done.tasks[0]).toMatchObject({ state: 'applied', moved: { reason: 'review', note: 'reviewError' } });
      expect(done.tasks[0]?.moved?.detail).toContain('The review could not run');
      expect(where(s)).toEqual(['openrouter', 'claude']);
      // The failed call counts, with no verdict (review of part 3, minor 1).
      expect(done.tasks[0]?.review).toEqual({ reasons: [], calls: 1, tokens: 0 });
      expect(done.workersSummary?.review).toEqual({ calls: 1, tokens: 0 });
    } finally {
      await close(s);
    }
  });

  it('with the review chosen and no reviewer set up, the card is not joined unreviewed: Claude redoes it', async () => {
    const s = setup({ reviewer: false });
    try {
      const done = await run(s, [card('Docs', 'docs/A.md')]);
      expect(done.tasks[0]).toMatchObject({ state: 'applied', moved: { reason: 'review', note: 'noReviewer' } });
      expect(where(s)).toEqual(['openrouter', 'claude']);
      expect(await fileAt(done.branch, 'docs/A.md')).toBe('docs/A.md by Claude');
    } finally {
      await close(s);
    }
  });

  // The cap of rounds at 1: the card's one round, denied, leaves it waiting with the worker's task open.
  it.each([
    ['cannot be approved by hand past the fixed filter', 'CHEAT\nDENY\n', true],
    ['the filter passes can be approved by hand', 'DENY\n', false],
  ] as const)('a free worker\'s change left waiting that %s (review of part 3, I1)', async (_name, extra, refused) => {
    {
      const s = setup({ roundsCap: 1 });
      try {
        const done = await run(s, [card('Docs', 'docs/A.md', extra)]);
        expect([done.tasks[0]?.state, done.tasks[0]?.reason]).toEqual(['waiting', 'denied']);
        const id = done.tasks[0]?.taskId as string;
        if (refused) {
          await expect(s.tasks.approve(id)).rejects.toMatchObject({ code: 'build.freeFiltered', params: { rules: [{ rule: 'outsideArea', file: 'src/other.ts' }], maxLines: 400 } });
          expect((await s.tasks.get(id)).state).toBe('proposal');
        } else {
          // The user's approval stands in for the review: a change the filter passes is applied.
          expect((await s.tasks.approve(id)).state).toBe('applied');
        }
        expect(s.reviewer.runs).toHaveLength(0);
      } finally {
        await close(s);
      }
    }
  });

  it('over the threshold with a reserve, a free card whose review is on waits for Claude: the build pauses (review of part 3, I3)', async () => {
    const s = setup({ usage: Array.from({ length: 10 }, () => OVER) });
    try {
      const done = await run(s, [card('Docs', 'docs/A.md')], { reserve: 'openrouter' });
      expect(done.state).toBe('paused');
      expect(done.pause).toMatchObject({ reason: 'usage' });
      expect(done.tasks[0]).toMatchObject({ state: 'queued' });
      expect(s.runner.started).toHaveLength(0);
      expect(s.reviewer.runs).toHaveLength(0);
    } finally {
      await close(s);
    }
  });

  it('over the threshold with a reserve and the review off, the free card goes on as approved', async () => {
    const s = setup({ usage: Array.from({ length: 10 }, () => OVER) });
    try {
      const done = await run(s, [card('Docs', 'docs/A.md')], { reserve: 'openrouter', review: false });
      expect(done.tasks[0]).toMatchObject({ state: 'applied', provider: 'openrouter' });
      expect(where(s)).toEqual(['openrouter']);
    } finally {
      await close(s);
    }
  });

  it('with the review off at the start, the filter alone stands before the join', async () => {
    const s = setup();
    try {
      const done = await run(s, [card('Docs', 'docs/A.md')], { review: false });
      expect(done.settings?.review).toBe(false);
      expect(done.tasks[0]).toMatchObject({ state: 'applied', provider: 'openrouter' });
      expect(s.reviewer.runs).toHaveLength(0);
      expect(done.workersSummary?.review).toEqual({ calls: 0, tokens: 0 });
    } finally {
      await close(s);
    }
  });

  it('Claude\'s own cards are never reviewed nor filtered, and a build without a free worker\'s card has no summary', async () => {
    const s = setup();
    try {
      const done = await run(s, [card('Docs', 'docs/A.md', 'CHEAT\n', 'claude')]);
      expect(done.tasks[0]).toMatchObject({ state: 'applied' });
      expect(done.tasks[0]?.moved).toBeUndefined();
      expect(s.reviewer.runs).toHaveLength(0);
      expect(done.workersSummary).toBeUndefined();
    } finally {
      await close(s);
    }
  });
});

describe('a free worker\'s fix rounds', SLOW, () => {
  it('gets freeFixRounds of its own (1 by default), whatever the build\'s, then Claude redoes the card', async () => {
    const s = setup();
    try {
      const done = await run(s, [card('Docs', 'docs/A.md', 'DENY\n')], { fixRounds: 2 });
      expect(done.tasks[0]).toMatchObject({ state: 'applied', moved: { from: 'openrouter', reason: 'failed' } });
      expect(done.tasks[0]?.moved?.detail).toContain('curl');
      // Its first round and one fix round on the worker, then Claude from scratch.
      expect(where(s)).toEqual(['openrouter', 'openrouter', 'claude']);
      expect(s.reviewer.runs).toHaveLength(0);
    } finally {
      await close(s);
    }
  });

  it('with freeFixRounds 0 in config.json, the first failure goes to Claude', async () => {
    const s = setup({ quality: { fixRounds: 0, diffMaxLines: 400 } });
    try {
      const done = await run(s, [card('Docs', 'docs/A.md', 'DENY\n')], { fixRounds: 2 });
      expect(done.settings?.freeFixRounds).toBe(0);
      expect(where(s)).toEqual(['openrouter', 'claude']);
      expect(done.tasks[0]).toMatchObject({ state: 'applied', moved: { reason: 'failed' } });
    } finally {
      await close(s);
    }
  });
});

describe('the summary per free worker', SLOW, () => {
  it('counts what each did, what Claude redid and why, and its requests and tokens', async () => {
    const s = setup();
    try {
      const done = await run(s, [card('Docs', 'docs/A.md'), card('Cheat', 'docs/B.md', 'CHEAT\n'), card('Mine', 'docs/C.md', '', 'claude')], { slots: 1 });
      expect(done.tasks.map((task) => task.state)).toEqual(['applied', 'applied', 'applied']);
      expect(done.workersSummary).toEqual({
        // Two rounds on the worker: 4 requests, and 5 for the one that also wrote outside its area; 1500 tokens each.
        workers: [{ worker: 'openrouter', cards: 2, done: 1, redone: 1, filtered: 1, reviewRejected: 0, notStarted: 0, requests: 9, tokens: 3000 }],
        review: { calls: 1, tokens: 1000 },
      });
    } finally {
      await close(s);
    }
  });
});
