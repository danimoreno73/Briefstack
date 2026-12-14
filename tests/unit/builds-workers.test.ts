import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BuildManager, type BuildStartInput } from '../../src/builds/manager.js';
import { FakeBuildPlanner } from '../../src/builds/planner.js';
import { FakeCardReviewer } from '../../src/builds/reviewer.js';
import { BuildStore, buildsRoot } from '../../src/builds/store.js';
import type { CardWorker, PlanOutput, QueueItem } from '../../src/builds/types.js';
import type { UsageReading } from '../../src/builds/usage.js';
import type { ReserveProvider } from '../../src/providers/config.js';
import { afterRoundWith } from '../../src/tasks/afterRound.js';
import { TaskFakeRunner, type TaskFakeScript } from '../../src/tasks/fakeRunner.js';
import { TaskManager } from '../../src/tasks/manager.js';
import { useHermeticGit } from '../helpers.js';
import { taskWorld, type TaskWorld } from '../taskWorld.js';

// Phase 13, M2: routing a build's cards to workers (BRIEF-phase-13 §2.5): the
// start page's proposal, the start's checks (a sensitive card stays on
// Claude, also when the API is asked otherwise), cards on their provider as a
// fixed slot, the provider's most cards at once, the project's switch, and
// the threshold. Over the fake planner and the fake task runner.

useHermeticGit();

let world: TaskWorld;
let keyFile: string;
const KEY = ['worker', 'key', 'k'.repeat(24)].join('-');

/** Each card writes the file its instruction names (`WRITE <file>`), after `WAIT <ms>` when it says so. */
const script: TaskFakeScript = (_round, prompt) => {
  const file = /^WRITE (\S+)$/m.exec(prompt)?.[1] ?? 'OUT.md';
  const wait = Number(/^WAIT (\d+)$/m.exec(prompt)?.[1] ?? '0');
  // `DENY`: a command the build did not approve, so the round is denied and a fix round follows (unless it is one).
  const deny = /^DENY$/m.test(prompt) && !prompt.includes('This is fix round');
  return {
    steps: [
      ...(wait > 0 ? [{ kind: 'wait' as const, ms: wait }] : []),
      ...(deny ? [{ kind: 'shell' as const, command: 'curl https://example.invalid' }] : []),
      { kind: 'write', file, content: `${file}\n` },
      { kind: 'end', summary: 'Done.' },
    ],
  };
};
const card = (title: string, file: string, kind: 'simple' | 'normal', wait = 0): QueueItem => ({
  title,
  instruction: `${wait > 0 ? `WAIT ${wait}\n` : ''}WRITE ${file}`,
  doneWhen: 'Done.',
  dependsOn: [],
  area: [file],
  size: 'S',
  kind,
});
const PLAN: PlanOutput = { tasks: [card('Docs', 'docs/A.md', 'simple'), card('Logic', 'src/b.ts', 'normal'), card('Deps', 'package.json', 'simple')], commands: ['npm test'], checks: [] };

const LOW: UsageReading = { kind: 'ok', fiveHour: 10, sevenDay: 10 };
const OVER: UsageReading = { kind: 'ok', fiveHour: 95, sevenDay: 10 };
const openrouter = (overrides: Partial<ReserveProvider> = {}): ReserveProvider => ({ name: 'openrouter', baseUrl: 'https://openrouter.invalid/api', model: 'free-model', keyFile, ...overrides });
const claude: CardWorker = { kind: 'claude' };
const on = (name: string): CardWorker => ({ kind: 'provider', name });

interface Setup {
  builds: BuildManager;
  tasks: TaskManager;
  runner: TaskFakeRunner;
  switch: { on: boolean };
  counted: [string, number][];
}

function setup(options: { usage?: UsageReading[]; providers?: () => ReserveProvider[]; use?: Map<string, number> } = {}): Setup {
  const holder: { builds?: BuildManager } = {};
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
  });
  const readings = [...(options.usage ?? [])];
  const state = { on: true };
  const counted: [string, number][] = [];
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
    providers: async () => (options.providers ?? (() => [openrouter()]))(),
    freeWorkers: async () => state.on,
    providerUse: async () => options.use ?? new Map(),
    countRequests: (provider, count) => counted.push([provider, count]),
    // Phase 13, M5: the quick review is on by default; here it always says apto.
    reviewer: new FakeCardReviewer(),
  });
  holder.builds = builds;
  return { builds, tasks, runner, switch: state, counted };
}

async function close(s: Setup): Promise<void> {
  await s.builds.shutdown();
  await s.tasks.shutdown();
}

const startOf = (overrides: Partial<BuildStartInput> = {}): BuildStartInput => ({
  tasks: PLAN.tasks,
  limit: PLAN.tasks.length,
  commands: ['npm test'],
  checks: [],
  noChecks: true,
  fixRounds: 0,
  thresholds: { fiveHour: 80, week: 90 },
  slots: 1,
  ...overrides,
});

/**
 * The most cards the builds' records showed at work at once, on the provider
 * `openrouter` and in all, read every few milliseconds until no build runs:
 * what the scheduler decided, whatever a worktree or a round takes.
 */
/** Waits until `check` holds, a few milliseconds apart, at most 20 seconds. */
async function waitFor(check: () => Promise<boolean>): Promise<void> {
  const end = Date.now() + 20_000;
  while (!(await check())) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function peaks(s: Setup, ids: readonly string[]): Promise<{ provider: number; all: number }> {
  let provider = 0;
  let all = 0;
  for (;;) {
    const views = await Promise.all(ids.map((id) => s.builds.get(id)));
    const running = views.flatMap((view) => view.tasks).filter((task) => task.state === 'running');
    provider = Math.max(provider, running.filter((task) => task.provider === 'openrouter').length);
    all = Math.max(all, running.length);
    if (views.every((view) => view.state !== 'running')) return { provider, all };
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}

async function planned(s: Setup): Promise<string> {
  const build = await s.builds.plan('garden');
  await s.builds.idle(build.id);
  return build.id;
}

beforeEach(async () => {
  world = await taskWorld('builds-workers');
  await world.project('garden', { 'docs/BRIEF.md': '# Garden\n\n- Cards.\n', 'package.json': '{"name":"garden"}\n', 'src/auth/login.ts': 'export {};\n', 'src/b.ts': 'export {};\n' });
  keyFile = path.join(world.dir, 'openrouter.key');
  await writeFile(keyFile, `${KEY}\n`, 'utf8');
});
afterEach(() => world.cleanup());

const SLOW = { timeout: 90_000 };

describe('the start page\'s routing', SLOW, () => {
  it('proposes a free worker for simple cards, Claude for normal and sensitive ones, and says why a card is sensitive', async () => {
    const s = setup();
    try {
      const id = await planned(s);
      const view = await s.builds.routing(id, [...PLAN.tasks, { area: ['src/'], kind: 'simple' }, { kind: 'simple' }]);
      expect(view.freeWorkers).toBe(true);
      // M4: the requests a card needs to start there (20 until a card was measured).
      expect(view.providers).toEqual([{ name: 'openrouter', model: 'free-model', maxCards: 1, dailyRequests: 50, left: 50, perCard: 20 }]);
      expect(view.cards).toEqual([
        { worker: on('openrouter') },
        { worker: claude },
        { worker: claude, sensitive: 'dependencies' },
        // A folder holding a sign-in file, and a card with no area (the whole project).
        { worker: claude, sensitive: 'signIn' },
        { worker: claude, sensitive: 'wholeProject' },
      ]);
    } finally {
      await close(s);
    }
  });

  it('with the switch off proposes Claude for everything; with no requests left, Claude too', async () => {
    const s = setup({ use: new Map([['openrouter', 45]]) });
    try {
      const id = await planned(s);
      expect((await s.builds.routing(id, PLAN.tasks)).cards[0]).toEqual({ worker: claude });
      s.switch.on = false;
      const off = await s.builds.routing(id, PLAN.tasks);
      expect(off.freeWorkers).toBe(false);
      expect(off.cards.map((item) => item.worker)).toEqual([claude, claude, claude]);
    } finally {
      await close(s);
    }
  });
});

describe('a start with workers', SLOW, () => {
  it('refuses a sensitive card on a free worker, even when the planner marked it simple and the API asks for it', async () => {
    const s = setup();
    try {
      const id = await planned(s);
      await expect(s.builds.start(id, startOf({ workers: [on('openrouter'), claude, on('openrouter')] }))).rejects.toMatchObject({
        code: 'build.invalidStart',
        params: { items: [{ key: 'workerSensitive', n: 3, sensitive: 'dependencies' }] },
      });
      // Nothing started: the build is still on its start page.
      expect((await s.builds.get(id)).state).toBe('planned');
    } finally {
      await close(s);
    }
  });

  // Review of M2, I1: editing a planned card's area does not take it out of a sensitive area.
  it('keeps the planner\'s area of a card: a sensitive card with its area edited away is still refused on a free worker', async () => {
    const s = setup();
    try {
      const id = await planned(s);
      const [docs, logic, deps] = PLAN.tasks as [QueueItem, QueueItem, QueueItem];
      const edited = { ...deps, area: ['docs/x.md'] };
      expect((await s.builds.routing(id, [docs, logic, edited]))).toMatchObject({ cards: [{}, {}, { worker: claude, sensitive: 'dependencies' }] });
      await expect(s.builds.start(id, startOf({ tasks: [docs, logic, edited], workers: [claude, claude, on('openrouter')] }))).rejects.toMatchObject({
        params: { items: [{ key: 'workerSensitive', n: 3, sensitive: 'dependencies' }] },
      });
      // Found by its instruction too, with a new title.
      await expect(s.builds.start(id, startOf({ tasks: [docs, logic, { ...edited, title: 'Other' }], workers: [claude, claude, on('openrouter')] }))).rejects.toMatchObject({
        params: { items: [{ key: 'workerSensitive', n: 3 }] },
      });
    } finally {
      await close(s);
    }
  });

  it('refuses a free worker with the switch off, Codex before M3 and a provider config.json does not have', async () => {
    const s = setup();
    try {
      const id = await planned(s);
      await expect(s.builds.start(id, startOf({ workers: [claude, claude, claude, claude] }))).rejects.toMatchObject({ params: { items: [{ key: 'workersCount' }] } });
      await expect(s.builds.start(id, startOf({ workers: [{ kind: 'codex' }, claude, claude] }))).rejects.toMatchObject({ params: { items: [{ key: 'workerUnavailable', n: 1 }] } });
      await expect(s.builds.start(id, startOf({ workers: [on('kimi'), claude, claude] }))).rejects.toMatchObject({ params: { items: [{ key: 'workerUnknown', n: 1 }] } });
      s.switch.on = false;
      await expect(s.builds.start(id, startOf({ workers: [on('openrouter'), claude, claude] }))).rejects.toMatchObject({ params: { items: [{ key: 'workerOff', n: 1 }] } });
    } finally {
      await close(s);
    }
  });

  it('runs a card on its provider as a fixed slot, below the threshold, and the others on Claude; each card keeps its worker', async () => {
    const s = setup({ usage: [LOW, LOW, LOW] });
    try {
      const id = await planned(s);
      await s.builds.start(id, startOf({ workers: [on('openrouter'), claude, claude] }));
      await s.builds.idle(id);
      const done = await s.builds.get(id);
      expect(done.state).toBe('finished');
      expect(done.settings?.freeWorkers).toBe(true);
      expect(done.tasks.map((task) => [task.state, task.worker ?? null, task.provider ?? null, task.sensitive ?? null, task.kind])).toEqual([
        ['applied', on('openrouter'), 'openrouter', null, 'simple'],
        ['applied', null, null, null, 'normal'],
        ['applied', null, null, 'dependencies', 'simple'],
      ]);
      expect(s.runner.started.map((round) => round.provider?.name ?? null)).toEqual(['openrouter', null, null]);
      expect(s.counted).toEqual([
        ['openrouter', 1],
        ['openrouter', 1],
      ]);
      expect(JSON.stringify(done)).not.toContain(KEY);
    } finally {
      await close(s);
    }
  });

  it('with no workers sent, runs every card on Claude, as in 1.4.x', async () => {
    const s = setup();
    try {
      const id = await planned(s);
      await s.builds.start(id, startOf());
      await s.builds.idle(id);
      const done = await s.builds.get(id);
      expect(done.tasks.every((task) => task.worker === undefined && task.provider === undefined)).toBe(true);
      expect(s.runner.started.map((round) => round.provider?.name ?? null)).toEqual([null, null, null]);
    } finally {
      await close(s);
    }
  });
});

describe('cards on a free worker while the build runs', SLOW, () => {
  // Long enough rounds that cards started together overlap, whatever a worktree takes to make.
  const twoSimple: PlanOutput = { tasks: [card('One', 'docs/A.md', 'simple', 1500), card('Two', 'docs/B.md', 'simple', 1500), card('Three', 'src/c.ts', 'normal', 1500)], commands: ['npm test'], checks: [] };

  it('runs at most the provider\'s cards at once (1 by default), while a Claude card runs beside them', async () => {
    const s = setup();
    try {
      const id = await planned(s);
      await s.builds.start(id, startOf({ tasks: twoSimple.tasks, limit: 3, slots: 3, workers: [on('openrouter'), on('openrouter'), claude] }));
      const seen = peaks(s, [id]);
      await s.builds.idle(id);
      const { provider, all } = await seen;
      const done = await s.builds.get(id);
      expect(done.tasks.map((task) => task.state)).toEqual(['applied', 'applied', 'applied']);
      // The two provider cards never ran together; the Claude card ran beside one of them.
      expect(provider).toBe(1);
      expect(all).toBe(2);
    } finally {
      await close(s);
    }
  });

  it('with maxCards 2 runs two at once', async () => {
    const s = setup({ providers: () => [openrouter({ maxCards: 2 })] });
    try {
      const id = await planned(s);
      await s.builds.start(id, startOf({ tasks: twoSimple.tasks.slice(0, 2), limit: 2, slots: 2, workers: [on('openrouter'), on('openrouter')] }));
      const seen = peaks(s, [id]);
      await s.builds.idle(id);
      expect((await seen).provider).toBe(2);
    } finally {
      await close(s);
    }
  });

  it('runs a card on Claude when the project\'s switch went off after the start', async () => {
    const s = setup();
    try {
      const id = await planned(s);
      await s.builds.start(id, startOf({ tasks: [card('One', 'docs/A.md', 'simple', 300), card('Two', 'docs/B.md', 'simple')], limit: 2, workers: [claude, on('openrouter')] }));
      s.switch.on = false;
      await s.builds.idle(id);
      const done = await s.builds.get(id);
      expect(done.tasks.map((task) => [task.state, task.provider ?? null])).toEqual([
        ['applied', null],
        ['applied', null],
      ]);
      expect(s.runner.started.map((round) => round.provider?.name ?? null)).toEqual([null, null]);
    } finally {
      await close(s);
    }
  });

  it('leaves a card waiting, with no session, when its provider left config.json', async () => {
    // The start reads config.json once (it has the provider); every pass after reads it without.
    let calls = 0;
    const s = setup({ providers: () => (calls++ === 0 ? [openrouter()] : []) });
    try {
      const id = await planned(s);
      await s.builds.start(id, startOf({ tasks: [card('One', 'docs/A.md', 'simple')], limit: 1, workers: [on('openrouter')] }));
      await s.builds.idle(id);
      const done = await s.builds.get(id);
      expect(done.tasks[0]).toMatchObject({ state: 'waiting', reason: 'workerMissing', detail: 'openrouter' });
      expect(s.runner.started).toHaveLength(0);
    } finally {
      await close(s);
    }
  });
});

describe('a provider\'s most cards at once over the server', SLOW, () => {
  it('holds across two builds of two projects: their cards on the same provider never overlap', async () => {
    await world.project('orchard', { 'docs/BRIEF.md': '# Orchard\n\n- Cards.\n' });
    const s = setup();
    try {
      // Both planned first, then started one right after the other, so their cards want the provider together.
      const one = await planned(s);
      const other = (await s.builds.plan('orchard')).id;
      await s.builds.idle(other);
      await s.builds.start(one, startOf({ tasks: [card('One', 'docs/A.md', 'simple', 1500)], limit: 1, workers: [on('openrouter')] }));
      await s.builds.start(other, startOf({ tasks: [card('Two', 'docs/B.md', 'simple', 1500)], limit: 1, workers: [on('openrouter')] }));
      const seen = peaks(s, [one, other]);
      await s.builds.idle(one);
      await s.builds.idle(other);
      expect((await seen).provider).toBe(1);
      expect((await s.builds.get(one)).tasks[0]?.state).toBe('applied');
      expect((await s.builds.get(other)).tasks[0]?.state).toBe('applied');
      expect(s.runner.started.map((round) => round.provider?.name)).toEqual(['openrouter', 'openrouter']);
    } finally {
      await close(s);
    }
  });
});

describe('at the usage threshold with a reserve', SLOW, () => {
  // One switch (the user's decision of 2026-12-13): with the project's free workers off there is no reserve.
  it('with the project\'s switch off, a start with a reserve is refused', async () => {
    const s = setup({ usage: [OVER, OVER] });
    s.switch.on = false;
    try {
      const id = await planned(s);
      await expect(s.builds.start(id, startOf({ tasks: [card('One', 'docs/A.md', 'normal')], limit: 1, reserve: 'openrouter' }))).rejects.toMatchObject({
        code: 'build.invalidStart',
        params: { items: [{ key: 'reserveOff' }] },
      });
      expect((await s.builds.get(id)).state).toBe('planned');
      expect(s.runner.started).toHaveLength(0);
    } finally {
      await close(s);
    }
  });

  it('with the switch turned off after the start, the build pauses at the threshold instead of going on with the reserve', async () => {
    const s = setup({ usage: [LOW, OVER] });
    try {
      const id = await planned(s);
      await s.builds.start(id, startOf({ tasks: [card('One', 'docs/A.md', 'normal', 300), card('Two', 'docs/B.md', 'normal')], limit: 2, reserve: 'openrouter' }));
      // The first card starts below the threshold, on Claude; the switch goes off while it runs.
      await waitFor(async () => (await s.builds.get(id)).tasks[0]?.state === 'running');
      s.switch.on = false;
      await s.builds.idle(id);
      const paused = await s.builds.get(id);
      expect(paused.state).toBe('paused');
      expect(paused.pause).toMatchObject({ reason: 'usage', reserveOff: true });
      expect(paused.pause?.reserveMissing).toBeUndefined();
      expect(paused.tasks.map((task) => [task.state, task.provider ?? null])).toEqual([
        ['applied', null],
        ['queued', null],
      ]);
      expect(s.runner.started.map((round) => round.provider?.name ?? null)).toEqual([null]);
    } finally {
      await close(s);
    }
  });

  it('a card at work on the reserve sends nothing more there once the switch goes off: no fix round on it, the card back in the queue', async () => {
    const s = setup({ usage: Array.from({ length: 50 }, () => OVER) });
    try {
      const id = await planned(s);
      const denied: QueueItem = { ...card('One', 'docs/A.md', 'normal', 600), instruction: 'WAIT 600\nDENY\nWRITE docs/A.md' };
      await s.builds.start(id, startOf({ tasks: [denied], limit: 1, fixRounds: 1, reserve: 'openrouter' }));
      await waitFor(async () => (await s.builds.get(id)).tasks[0]?.state === 'running');
      s.switch.on = false;
      await s.builds.idle(id);
      const paused = await s.builds.get(id);
      // Its first round ran on the reserve; its fix round did not, there or anywhere: over the threshold with the
      // switch off, the build pauses, and the card waits in the queue, from scratch.
      expect(s.runner.started.map((round) => round.provider?.name ?? null)).toEqual(['openrouter']);
      expect(paused.state).toBe('paused');
      expect(paused.pause).toMatchObject({ reason: 'usage', reserveOff: true });
      expect(paused.tasks[0]).toMatchObject({ state: 'queued' });
      expect(paused.tasks[0]?.provider).toBeUndefined();
      expect(paused.tasks[0]?.taskId).toBeUndefined();
    } finally {
      await close(s);
    }
  });

  it('with the switch on, the reserve takes the cards at the threshold, within its most cards at once', async () => {
    // Over the threshold at every reading: the second card waits for the reserve's one slot, not for Claude.
    const s = setup({ usage: Array.from({ length: 50 }, () => OVER) });
    try {
      const id = await planned(s);
      await s.builds.start(id, startOf({ tasks: [card('One', 'docs/A.md', 'normal', 1500), card('Two', 'docs/B.md', 'normal', 1500)], limit: 2, slots: 2, reserve: 'openrouter' }));
      const seen = peaks(s, [id]);
      await s.builds.idle(id);
      const done = await s.builds.get(id);
      expect(done.settings?.freeWorkers).toBe(true);
      expect(done.tasks.map((task) => [task.state, task.provider ?? null])).toEqual([
        ['applied', 'openrouter'],
        ['applied', 'openrouter'],
      ]);
      // maxCards (1 by default) holds for the reserve's cards too, the switch being on.
      expect((await seen).provider).toBe(1);
      // The reserve's rounds keep phase 12's retries: they are not a free worker's (phase 13, M4).
      expect(s.runner.started.map((round) => [round.provider?.name ?? null, round.freeWorker ?? null])).toEqual([
        ['openrouter', null],
        ['openrouter', null],
      ]);
    } finally {
      await close(s);
    }
  });

  it('a sensitive card never goes to the reserve: with only it left, the build pauses for the usage', async () => {
    const s = setup({ usage: [OVER] });
    try {
      const id = await planned(s);
      await s.builds.start(id, startOf({ tasks: [card('Deps', 'package.json', 'simple')], limit: 1, reserve: 'openrouter' }));
      await s.builds.idle(id);
      const paused = await s.builds.get(id);
      expect(paused.state).toBe('paused');
      expect(paused.pause).toMatchObject({ reason: 'usage' });
      expect(paused.tasks[0]).toMatchObject({ state: 'queued', sensitive: 'dependencies' });
      expect(s.runner.started).toHaveLength(0);
    } finally {
      await close(s);
    }
  });

  it('a normal card goes to the reserve, a sensitive one waits for Claude', async () => {
    const s = setup({ usage: [OVER, LOW] });
    try {
      const id = await planned(s);
      await s.builds.start(id, startOf({ tasks: [card('Deps', 'package.json', 'simple'), card('Logic', 'src/b.ts', 'normal')], limit: 2, slots: 2, reserve: 'openrouter' }));
      await s.builds.idle(id);
      const done = await s.builds.get(id);
      expect(done.tasks.map((task) => [task.state, task.provider ?? null])).toEqual([
        ['applied', null],
        ['applied', 'openrouter'],
      ]);
    } finally {
      await close(s);
    }
  });
});
