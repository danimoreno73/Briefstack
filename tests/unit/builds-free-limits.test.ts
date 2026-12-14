import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { integrationHead } from '../../src/builds/git.js';
import { BuildManager, type BuildStartInput } from '../../src/builds/manager.js';
import { FakeBuildPlanner } from '../../src/builds/planner.js';
import { FakeCardReviewer } from '../../src/builds/reviewer.js';
import { BuildStore, buildsRoot } from '../../src/builds/store.js';
import type { PlanOutput, QueueItem } from '../../src/builds/types.js';
import type { UsageReading } from '../../src/builds/usage.js';
import type { ReserveProvider } from '../../src/providers/config.js';
import { afterRoundWith } from '../../src/tasks/afterRound.js';
import { TaskFakeRunner, type TaskFakeScript } from '../../src/tasks/fakeRunner.js';
import { TaskManager } from '../../src/tasks/manager.js';
import { addRequests, markExhausted, providerKey, recordCard, workerStates } from '../../src/workers/store.js';
import { useHermeticGit } from '../helpers.js';
import { gitIn, taskWorld, type TaskWorld } from '../taskWorld.js';

// Phase 13, M4 (BRIEF-phase-13 §2.7): a free worker's budget and its rate
// limit. A card starts on its worker only with requests left for a whole
// card; a 429 is waited out once, and the second marks the worker exhausted
// and gives the card to Claude from scratch. Over the fake planner and the
// fake task runner, with the real counters in a temp home.

useHermeticGit();

let world: TaskWorld;
let keyFile: string;
let project: string;
const KEY = ['worker', 'key', 'k'.repeat(24)].join('-');

const LOW: UsageReading = { kind: 'ok', fiveHour: 10, sevenDay: 10 };
const OVER: UsageReading = { kind: 'ok', fiveHour: 95, sevenDay: 10 };
const NOW = new Date('2026-12-13T10:00:00Z');

/**
 * On Claude a card writes the file its instruction names. On the provider it
 * first writes `FREE.md`, then answers as the instruction says: `LIMIT <n>`
 * rate-limits the first n rounds there (`LIMIT_TEXT` is the error's text).
 */
const script = (state: { providerRounds: number; onLimit?: () => void }): TaskFakeScript => (_round, prompt, context) => {
  const file = /^WRITE (\S+)$/m.exec(prompt)?.[1] ?? 'OUT.md';
  if (context?.provider === undefined) return { steps: [{ kind: 'write', file, content: `${file}\n` }, { kind: 'end', summary: 'Done.' }] };
  state.providerRounds += 1;
  const limits = Number(/^LIMIT (\d+)$/m.exec(prompt)?.[1] ?? '0');
  const text = /^LIMIT_TEXT (.+)$/m.exec(prompt)?.[1] ?? 'Rate limit exceeded: free-models-per-day';
  if (state.providerRounds <= limits) state.onLimit?.();
  if (state.providerRounds <= limits) return { steps: [{ kind: 'write', file: 'FREE.md', content: 'partial\n' }, { kind: 'rateLimit', text }] };
  return { steps: [{ kind: 'write', file, content: `${file} on the worker\n` }, { kind: 'requests', count: 3 }, { kind: 'end', summary: 'Done.' }] };
};

const card = (title: string, file: string, extra = ''): QueueItem => ({ title, instruction: `${extra}WRITE ${file}`, doneWhen: 'Done.', dependsOn: [], area: [file, 'FREE.md'], size: 'S', kind: 'simple' });
const PLAN: PlanOutput = { tasks: [card('Docs', 'docs/A.md')], commands: ['npm test'], checks: [] };

interface Setup {
  builds: BuildManager;
  tasks: TaskManager;
  runner: TaskFakeRunner;
  state: { providerRounds: number; onLimit?: () => void };
  /** The project's free-workers switch, on by default. */
  switch: { on: boolean };
}

function setup(options: { usage?: UsageReading[]; provider?: Partial<ReserveProvider> } = {}): Setup {
  const holder: { builds?: BuildManager } = {};
  const state: Setup['state'] = { providerRounds: 0 };
  const sw = { on: true };
  const runner = new TaskFakeRunner({ script: script(state) });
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
  });
  const readings = [...(options.usage ?? [])];
  const now = () => NOW;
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
    usageRetryMs: 60_000,
    slotRetryMs: 20,
    providers: async () => [{ name: 'openrouter', baseUrl: 'https://openrouter.invalid/api', model: 'free-model', keyFile, ...options.provider }],
    freeWorkers: async () => sw.on,
    countRequests: (provider, count) => void addRequests(world.home, providerKey(provider), count, now),
    workerStates: async (at) => {
      const states = await workerStates(world.home, at);
      return new Map([...states].map(([key, value]) => [key.replace(/^provider:/, ''), value]));
    },
    markExhausted: (provider, until) => markExhausted(world.home, providerKey(provider), until, now),
    recordCard: (provider, requests) => recordCard(world.home, providerKey(provider), requests, now),
    rateLimitWaitMs: 30,
    now,
    // Phase 13, M5: the quick review is on by default; here it always says apto.
    reviewer: new FakeCardReviewer(),
  });
  holder.builds = builds;
  return { builds, tasks, runner, state, switch: sw };
}

async function close(s: Setup): Promise<void> {
  await s.builds.shutdown();
  await s.tasks.shutdown();
}

const startOf = (tasks: QueueItem[], overrides: Partial<BuildStartInput> = {}): BuildStartInput => ({
  tasks,
  limit: tasks.length,
  commands: ['npm test'],
  checks: [],
  noChecks: true,
  fixRounds: 0,
  thresholds: { fiveHour: 80, week: 90 },
  slots: 1,
  workers: tasks.map(() => ({ kind: 'provider', name: 'openrouter' })),
  ...overrides,
});

async function run(s: Setup, tasks: QueueItem[], overrides: Partial<BuildStartInput> = {}) {
  const build = await s.builds.plan('garden');
  await s.builds.idle(build.id);
  await s.builds.start(build.id, startOf(tasks, overrides));
  await s.builds.idle(build.id);
  return s.builds.get(build.id);
}

const providerRounds = (s: Setup): number => s.runner.started.filter((round) => round.provider?.name === 'openrouter').length;

beforeEach(async () => {
  world = await taskWorld('builds-free-limits');
  project = await world.project('garden', { 'docs/BRIEF.md': '# Garden\n\n- Cards.\n', 'src/b.ts': 'export {};\n' });
  keyFile = path.join(world.dir, 'openrouter.key');
  await writeFile(keyFile, `${KEY}\n`, 'utf8');
});
afterEach(() => world.cleanup());

const SLOW = { timeout: 90_000 };

describe('a free worker\'s budget when a card starts', SLOW, () => {
  it('starts a card on it with the assumed 20 requests left, and gives it to Claude with 19', async () => {
    // No card measured yet: a card is assumed to need 20. 11 used of 30 leaves 19: on Claude, and nothing is measured.
    await addRequests(world.home, providerKey('openrouter'), 11, NOW);
    let s = setup({ provider: { dailyRequests: 30 } });
    try {
      const done = await run(s, [card('Docs', 'docs/A.md')]);
      expect(done.tasks[0]).toMatchObject({ state: 'applied', moved: { from: 'openrouter', reason: 'budget' } });
      expect(done.tasks[0]?.provider).toBeUndefined();
      expect(providerRounds(s)).toBe(0);
      // The project is free for the next build once this one is discarded.
      await s.builds.discard(done.id);
    } finally {
      await close(s);
    }
    // One more a day leaves 20: on the worker.
    s = setup({ provider: { dailyRequests: 31 } });
    try {
      const done = await run(s, [card('Docs', 'docs/B.md')]);
      expect(done.tasks[0]).toMatchObject({ state: 'applied', provider: 'openrouter' });
      expect(done.tasks[0]?.moved).toBeUndefined();
      expect(providerRounds(s)).toBe(1);
    } finally {
      await close(s);
    }
  });

  it('uses the measured mean of the cards it finished, with its margin, once there is one', async () => {
    await recordCard(world.home, providerKey('openrouter'), 4, () => NOW);
    await recordCard(world.home, providerKey('openrouter'), 4, () => NOW);
    // A mean of 4, raised by 1.25: 5 requests a card. 6 left is enough; with the assumed 20 it would not be.
    await addRequests(world.home, providerKey('openrouter'), 44, NOW);
    const s = setup();
    try {
      const done = await run(s, [card('Docs', 'docs/A.md')]);
      // Its round: the write, 3 more and its end.
      expect(done.tasks[0]).toMatchObject({ state: 'applied', provider: 'openrouter', freeRequests: 5 });
      // The card counts in the mean: three cards, 13 requests, ceil(13 / 3 × 1.25) = 6.
      const state = (await workerStates(world.home, NOW)).get(providerKey('openrouter'));
      expect(state).toMatchObject({ cards: 3, perCard: 6 });
    } finally {
      await close(s);
    }
  });

  it('gives no card to a free worker when its counters cannot be read', async () => {
    await writeFile(path.join(world.home, 'workers', 'usage.json'), '{ not the counters', 'utf8').catch(async () => {
      await addRequests(world.home, providerKey('openrouter'), 1, NOW);
      await writeFile(path.join(world.home, 'workers', 'usage.json'), '{ not the counters', 'utf8');
    });
    const s = setup();
    try {
      const done = await run(s, [card('Docs', 'docs/A.md')]);
      expect(done.tasks[0]).toMatchObject({ state: 'applied', moved: { from: 'openrouter', reason: 'budget' } });
      expect(providerRounds(s)).toBe(0);
    } finally {
      await close(s);
    }
  });
});

describe('a free worker\'s rate limit', SLOW, () => {
  it('the first: waits, runs the card again on the worker from its base, and the worker is not exhausted', async () => {
    const s = setup();
    try {
      const done = await run(s, [card('Docs', 'docs/A.md', 'LIMIT 1\n')]);
      expect(done.tasks[0]).toMatchObject({ state: 'applied', provider: 'openrouter', rateLimits: 1 });
      expect(done.tasks[0]?.moved).toBeUndefined();
      expect(providerRounds(s)).toBe(2);
      expect(s.runner.started.filter((round) => round.provider === undefined)).toHaveLength(0);
      // Both rounds ran as a free worker's: Claude Code's retries lowered (review of part 2, finding 3).
      expect(s.runner.started.map((round) => round.freeWorker)).toEqual([true, true]);
      expect((await workerStates(world.home, NOW)).get(providerKey('openrouter'))?.exhaustedUntil).toBeUndefined();
      // The first try's partial file was discarded with its task: the second started from the card's base.
      const head = (await integrationHead(project, done.branch)) as string;
      await expect(gitIn(project, 'show', `${head}:FREE.md`)).rejects.toThrow();
    } finally {
      await close(s);
    }
  });

  it('the second: the worker is exhausted until the next UTC day, and Claude does the card from scratch', async () => {
    const s = setup();
    try {
      const done = await run(s, [card('Docs', 'docs/A.md', 'LIMIT 2\n')]);
      expect(done.tasks[0]).toMatchObject({ state: 'applied', rateLimits: 2, moved: { from: 'openrouter', reason: 'exhausted', until: '2026-12-14T00:00:00.000Z' } });
      expect(done.tasks[0]?.provider).toBeUndefined();
      expect(providerRounds(s)).toBe(2);
      // Claude's round: its prompt is the card's, with no trace of the free worker's attempt.
      const claudeRounds = s.runner.started.filter((round) => round.provider === undefined);
      expect(claudeRounds).toHaveLength(1);
      // The free worker's files never reach the join: only Claude's.
      const head = (await integrationHead(project, done.branch)) as string;
      expect((await gitIn(project, 'show', `${head}:docs/A.md`)).trim()).toBe('docs/A.md');
      await expect(gitIn(project, 'show', `${head}:FREE.md`)).rejects.toThrow();
      expect((await workerStates(world.home, NOW)).get(providerKey('openrouter'))?.exhaustedUntil?.toISOString()).toBe('2026-12-14T00:00:00.000Z');
    } finally {
      await close(s);
    }
  });

  it('takes the reset the error gives over the UTC day', async () => {
    const reset = Date.parse('2026-12-13T10:30:00Z');
    const s = setup();
    try {
      const done = await run(s, [card('Docs', 'docs/A.md', `LIMIT 2\nLIMIT_TEXT {"error":{"code":429,"metadata":{"headers":{"X-RateLimit-Reset":"${reset}"}}}}\n`)]);
      expect(done.tasks[0]?.moved).toEqual({ from: 'openrouter', reason: 'exhausted', until: '2026-12-13T10:30:00.000Z' });
    } finally {
      await close(s);
    }
  });

  it('a worker exhausted before a restart is still exhausted after it: its next card goes to Claude', async () => {
    await markExhausted(world.home, providerKey('openrouter'), new Date('2026-12-14T00:00:00Z'), () => NOW);
    const s = setup();
    try {
      const done = await run(s, [card('Docs', 'docs/A.md')]);
      expect(done.tasks[0]).toMatchObject({ state: 'applied', moved: { from: 'openrouter', reason: 'exhausted', until: '2026-12-14T00:00:00.000Z' } });
      expect(providerRounds(s)).toBe(0);
    } finally {
      await close(s);
    }
  });

  it('with Claude over the threshold and no reserve, the moved card waits and the build pauses; it never hangs', async () => {
    const s = setup({ usage: [LOW, ...Array.from({ length: 10 }, () => OVER)] });
    try {
      const done = await run(s, [card('Docs', 'docs/A.md', 'LIMIT 2\n')]);
      expect(done.state).toBe('paused');
      expect(done.pause).toMatchObject({ reason: 'usage' });
      expect(done.tasks[0]).toMatchObject({ state: 'queued', moved: { from: 'openrouter', reason: 'exhausted' } });
      expect(done.tasks[0]?.taskId).toBeUndefined();
      expect(s.runner.started.filter((round) => round.provider === undefined)).toHaveLength(0);
    } finally {
      await close(s);
    }
  });

  it('over the threshold, a card that left a worker never goes back to it as the reserve: the build pauses (review of part 2, finding 1)', async () => {
    const s = setup({ usage: [LOW, ...Array.from({ length: 10 }, () => OVER)] });
    try {
      const done = await run(s, [card('Docs', 'docs/A.md', 'LIMIT 2\n')], { reserve: 'openrouter' });
      expect(done.state).toBe('paused');
      expect(done.pause).toMatchObject({ reason: 'usage' });
      expect(done.tasks[0]).toMatchObject({ state: 'queued', moved: { from: 'openrouter', reason: 'exhausted' } });
      // Its two rounds on the worker, none more there as the reserve, none on Claude.
      expect(providerRounds(s)).toBe(2);
      expect(s.runner.started).toHaveLength(2);
    } finally {
      await close(s);
    }
  });

  it('with the switch turned off during the wait, the card never tries the worker again: Claude does it (review of part 2, finding 2)', async () => {
    const s = setup();
    s.state.onLimit = () => {
      s.switch.on = false;
    };
    try {
      const done = await run(s, [card('Docs', 'docs/A.md', 'LIMIT 1\n')]);
      expect(done.tasks[0]).toMatchObject({ state: 'applied', rateLimits: 1 });
      expect(done.tasks[0]?.provider).toBeUndefined();
      expect(s.runner.started.map((round) => round.provider?.name ?? 'claude')).toEqual(['openrouter', 'claude']);
      // Claude's round is not a free worker's.
      expect(s.runner.started[1]?.freeWorker).toBeUndefined();
    } finally {
      await close(s);
    }
  });
});
