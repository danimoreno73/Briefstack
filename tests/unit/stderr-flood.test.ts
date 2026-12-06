import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import type { Options, Query, SpawnedProcess } from '@anthropic-ai/claude-agent-sdk';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SdkChatRunner } from '../../src/chat/sdkChatRunner.js';
import type { ChatRunnerEvent } from '../../src/chat/types.js';
import { spawnTracked } from '../../src/creation/processTree.js';
import { SdkRunner, type QueryFn } from '../../src/creation/sdkRunner.js';
import { BriefstackError } from '../../src/errors.js';
import { formatError } from '../../src/i18n/errors.js';
import { SdkSafetyReviewer } from '../../src/improve/safetyReview.js';
import { SdkImprovementRunner } from '../../src/improve/sdkRunner.js';
import { PACKAGE_ROOT } from '../../src/packageRoot.js';
import { tempDir } from '../helpers.js';

// Phase 12, steps 43 and 44: the creation, the chat, an improvement and a
// tool-free review (the safety notice, the skill review) spawn Claude Code themselves
// (`spawnClaudeCodeProcess`), and the SDK reads stderr only from a process it
// spawned. A Claude Code that writes more to stderr than the pipe holds then
// blocks for ever, and its failure says nothing. Here a real process plays
// that Claude Code: it writes 2 MB to stderr, then a last line, and exits 3.
// Without the stderr read it never exits: the fake SDK gives up after a while
// and says so, and the tests fail.

const FLOOD = [
  "const line = 'x'.repeat(1023) + '\\n';",
  'for (let i = 0; i < 2048; i += 1) process.stderr.write(line);',
  "process.stderr.write('FATAL: the last line Claude Code wrote\\n');",
  'process.exitCode = 3;',
].join('\n');
const BLOCKED = 'the process was still running: its stderr pipe was never read';
const GIVE_UP_MS = 15_000;

/** The SDK's query as it behaves with a Claude Code that fails at its start: spawn it, wait for its exit, throw. */
function flooding(options: Options): Query {
  return {
    [Symbol.asyncIterator]() {
      return this;
    },
    async next() {
      const child = options.spawnClaudeCodeProcess?.({ command: process.execPath, args: ['-e', FLOOD], cwd: PACKAGE_ROOT, env: { ...process.env }, signal: new AbortController().signal }) as SpawnedProcess;
      const exited = await new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(false), GIVE_UP_MS);
        child.on('exit', () => {
          clearTimeout(timer);
          resolve(true);
        });
      });
      throw new Error(exited ? 'Claude Code process exited with code 3' : BLOCKED);
    },
    close: () => undefined,
  } as unknown as Query;
}

/** A Claude Code that starts (a short real process), then briefstack's own error: `first` is what the SDK's first step gives or throws. */
function startedThen(options: Options, first: () => IteratorResult<unknown>): Query {
  return {
    [Symbol.asyncIterator]() {
      return this;
    },
    async next() {
      const child = options.spawnClaudeCodeProcess?.({ command: process.execPath, args: ['-e', "process.stderr.write('noise\\n')"], cwd: PACKAGE_ROOT, env: { ...process.env }, signal: new AbortController().signal }) as SpawnedProcess;
      await new Promise<void>((resolve) => child.on('exit', () => resolve()));
      return first();
    },
    close: () => undefined,
  } as unknown as Query;
}

/** A Claude Code still alive (a real process that waits) when the SDK reports a failure: `spawned` says when it runs. */
function aliveThenThrow(options: Options, spawned: () => void): Query {
  return {
    [Symbol.asyncIterator]() {
      return this;
    },
    async next() {
      options.spawnClaudeCodeProcess?.({ command: process.execPath, args: ['-e', "process.stderr.write('noise\\n'); setTimeout(() => undefined, 20000)"], cwd: PACKAGE_ROOT, env: { ...process.env }, signal: new AbortController().signal });
      spawned();
      throw new Error('Claude Code process failed');
    },
    close: () => undefined,
  } as unknown as Query;
}

/** A Claude Code that starts (a short real process), then waits for the session's abort and throws as the SDK does. */
function startedThenAborted(options: Options): Query {
  return {
    [Symbol.asyncIterator]() {
      return this;
    },
    async next() {
      const child = options.spawnClaudeCodeProcess?.({ command: process.execPath, args: ['-e', "process.stderr.write('noise\\n')"], cwd: PACKAGE_ROOT, env: { ...process.env }, signal: new AbortController().signal }) as SpawnedProcess;
      await new Promise<void>((resolve) => child.on('exit', () => resolve()));
      const signal = options.abortController?.signal;
      if (signal !== undefined && !signal.aborted) await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));
      throw new Error('Claude Code operation aborted');
    },
    close: () => undefined,
  } as unknown as Query;
}

describe('a Claude Code that floods stderr and fails (step 43)', { timeout: 60_000 }, () => {
  let dir: string;
  let cleanup: () => Promise<void>;
  beforeEach(async () => ({ dir, cleanup } = await tempDir('stderr-flood')));
  afterEach(() => cleanup());

  it('a creation reads its stderr: the process exits, and the failure says the exit code and the last line', async () => {
    const projectsDir = path.join(dir, 'projects');
    await mkdir(projectsDir, { recursive: true });
    const runner = new SdkRunner({
      repoDir: PACKAGE_ROOT,
      pathEnv: { env: { PATH: process.env.PATH ?? '', BRIEFSTACK_HOME: path.join(dir, 'home') }, homedir: path.join(dir, 'user'), pathApi: path, caseInsensitive: process.platform !== 'linux' },
      locations: async () => ({ projectsDir, libraryDir: path.join(dir, 'library') }),
      findExecutable: () => process.execPath,
      tracked: () => spawnTracked(),
      query: ((params) => flooding(params.options as Options)) satisfies QueryFn,
    });
    const handle = runner.start({
      creationId: 'c1',
      idea: 'A garden planner',
      profile: { name: 'balanced', sessionModel: 'sonnet', effort: 'medium' },
      sessionsDir: path.join(dir, 'home', 'sessions'),
      policy: 'ask',
      io: {
        askQuestions: async () => ({ decision: 'cancel' }),
        requestPermission: async () => 'deny',
        approveSpec: async () => ({ decision: 'cancel' }),
        grantDirectory: async () => false,
        claimFolder: () => ({ ok: true }),
        folderHeldByOther: () => undefined,
        emit: () => undefined,
      },
    } as never);
    const outcome = await handle.done;
    expect(outcome.kind).toBe('failed');
    const error = outcome.kind === 'failed' ? outcome.error : '';
    expect(error).not.toContain(BLOCKED);
    expect(error).toContain('Claude Code process exited with code 3');
    expect(error).toContain('Exit code: 3.');
    expect(error).toContain('no init message');
    expect(error).toContain('FATAL: the last line Claude Code wrote');
  });

  it('the chat reads its stderr: the process exits, and the error says the exit code and the last line', async () => {
    const events: ChatRunnerEvent[] = [];
    const runner = new SdkChatRunner({
      pathEnv: { env: { PATH: process.env.PATH ?? '', BRIEFSTACK_HOME: path.join(dir, 'home') }, homedir: path.join(dir, 'user'), pathApi: path, caseInsensitive: process.platform !== 'linux' },
      findExecutable: () => process.execPath,
      tracked: () => spawnTracked(),
      query: ((params) => flooding(params.options as Options)) satisfies QueryFn,
    });
    const session = runner.start({ model: 'haiku', effort: 'low', execute: async () => ({ content: [] }), emit: (event) => events.push(event) });
    await session.done;
    const error = events.find((event) => event.kind === 'error');
    const message = error?.kind === 'error' ? error.message : '';
    expect(message).not.toContain(BLOCKED);
    expect(message).toContain('Exit code: 3.');
    expect(message).toContain('FATAL: the last line Claude Code wrote');
  });

  it('a creation\'s own error, once Claude Code started, is said as it was (review of step 43, M1)', async () => {
    const projectsDir = path.join(dir, 'projects');
    await mkdir(projectsDir, { recursive: true });
    const runner = new SdkRunner({
      repoDir: PACKAGE_ROOT,
      pathEnv: { env: { PATH: process.env.PATH ?? '', BRIEFSTACK_HOME: path.join(dir, 'home') }, homedir: path.join(dir, 'user'), pathApi: path, caseInsensitive: process.platform !== 'linux' },
      locations: async () => ({ projectsDir, libraryDir: path.join(dir, 'library') }),
      findExecutable: () => process.execPath,
      tracked: () => spawnTracked(),
      query: ((params) =>
        startedThen(params.options as Options, () => {
          throw new BriefstackError('creation.slashCommandMissing', { command: '/new-project' });
        })) satisfies QueryFn,
    });
    const handle = runner.start({
      creationId: 'c1',
      idea: 'A garden planner',
      profile: { name: 'balanced', sessionModel: 'sonnet', effort: 'medium' },
      sessionsDir: path.join(dir, 'home', 'sessions'),
      policy: 'ask',
      io: {
        askQuestions: async () => ({ decision: 'cancel' }),
        requestPermission: async () => 'deny',
        approveSpec: async () => ({ decision: 'cancel' }),
        grantDirectory: async () => false,
        claimFolder: () => ({ ok: true }),
        folderHeldByOther: () => undefined,
        emit: () => undefined,
      },
    } as never);
    const outcome = await handle.done;
    const expected = formatError(new BriefstackError('creation.slashCommandMissing', { command: '/new-project' }), 'en');
    expect(outcome).toEqual({ kind: 'failed', error: expected });
  });

  it('the chat\'s refusal of an offered tool, once Claude Code started, is said as it was (review of step 43, M1)', async () => {
    const events: ChatRunnerEvent[] = [];
    const runner = new SdkChatRunner({
      pathEnv: { env: { PATH: process.env.PATH ?? '', BRIEFSTACK_HOME: path.join(dir, 'home') }, homedir: path.join(dir, 'user'), pathApi: path, caseInsensitive: process.platform !== 'linux' },
      findExecutable: () => process.execPath,
      tracked: () => spawnTracked(),
      query: ((params) => startedThen(params.options as Options, () => ({ done: false, value: { type: 'system', subtype: 'init', tools: ['Bash'], session_id: 's1' } }))) satisfies QueryFn,
    });
    const session = runner.start({ model: 'haiku', effort: 'low', execute: async () => ({ content: [] }), emit: (event) => events.push(event) });
    await session.done;
    expect(events).toContainEqual({ kind: 'error', message: 'The chat session was offered tools it must not have: Bash' });
  });

  it('an improvement reads its stderr: the process exits, and the failure says the exit code and the last line (step 44)', async () => {
    const runner = new SdkImprovementRunner({
      pathEnv: { env: { PATH: process.env.PATH ?? '', BRIEFSTACK_HOME: path.join(dir, 'home') }, homedir: path.join(dir, 'user'), pathApi: path, caseInsensitive: process.platform !== 'linux' },
      findExecutable: () => process.execPath,
      tracked: () => spawnTracked(),
      query: (params) => flooding(params.options as Options),
    });
    const outcome = await runner.start({
      proposalId: 'p1',
      round: 1,
      worktreeDir: path.join(dir, 'wt'),
      evidenceDir: path.join(dir, 'evidence'),
      rulesFile: path.join(dir, 'p1', 'guard.json'),
      request: 'Ask fewer questions.',
      model: 'sonnet',
      emit: () => undefined,
    }).done;
    expect(outcome.kind).toBe('failed');
    const error = outcome.kind === 'failed' ? outcome.error : '';
    expect(error).not.toContain(BLOCKED);
    expect(error).toContain('Claude Code process exited with code 3');
    expect(error).toContain('Exit code: 3.');
    expect(error).toContain('no init message');
    expect(error).toContain('FATAL: the last line Claude Code wrote');
  });

  it('an improvement\'s refusal of an offered tool, once Claude Code started, is said as it was (step 44)', async () => {
    const runner = new SdkImprovementRunner({
      pathEnv: { env: { PATH: process.env.PATH ?? '', BRIEFSTACK_HOME: path.join(dir, 'home') }, homedir: path.join(dir, 'user'), pathApi: path, caseInsensitive: process.platform !== 'linux' },
      findExecutable: () => process.execPath,
      tracked: () => spawnTracked(),
      query: (params) => startedThen(params.options as Options, () => ({ done: false, value: { type: 'system', subtype: 'init', tools: ['WebFetch'], session_id: 's1' } })),
    });
    const outcome = await runner.start({
      proposalId: 'p1',
      round: 1,
      worktreeDir: path.join(dir, 'wt'),
      evidenceDir: path.join(dir, 'evidence'),
      rulesFile: path.join(dir, 'p1', 'guard.json'),
      request: 'Ask fewer questions.',
      model: 'sonnet',
      emit: () => undefined,
    }).done;
    expect(outcome).toEqual({ kind: 'failed', error: 'The improvement session was offered tools it must not have: WebFetch' });
  });

  it('a tool-free review (the safety notice, the skill review) reads its stderr: its error says the exit code and the last line (step 44)', async () => {
    const reviewer = new SdkSafetyReviewer({
      pathEnv: { env: { PATH: process.env.PATH ?? '', BRIEFSTACK_HOME: path.join(dir, 'home') }, homedir: path.join(dir, 'user'), pathApi: path, caseInsensitive: process.platform !== 'linux' },
      findExecutable: () => process.execPath,
      tracked: () => spawnTracked(),
      query: (params) => flooding(params.options as Options),
    });
    const error = await reviewer.review('--- a/x\n+++ b/x\n@@\n+y').then(
      () => new Error('the review answered'),
      (thrown: unknown) => thrown as Error,
    );
    expect(error.message).not.toContain(BLOCKED);
    expect(error.message).toContain('Exit code: 3.');
    expect(error.message).toContain('no init message');
    expect(error.message).toContain('FATAL: the last line Claude Code wrote');
  });

  it('a tool-free review\'s own time limit, once Claude Code started, is said as it was (review of step 44, M3)', async () => {
    const reviewer = new SdkSafetyReviewer({
      pathEnv: { env: { PATH: process.env.PATH ?? '', BRIEFSTACK_HOME: path.join(dir, 'home') }, homedir: path.join(dir, 'user'), pathApi: path, caseInsensitive: process.platform !== 'linux' },
      findExecutable: () => process.execPath,
      tracked: () => spawnTracked(),
      timeoutMs: 300,
      query: (params) => startedThenAborted(params.options as Options),
    });
    await expect(reviewer.review('diff')).rejects.toThrow(/^Claude Code operation aborted$/);
  });

  it('an improvement whose Claude Code is not found says so as it was (review of step 44, M3)', async () => {
    const runner = new SdkImprovementRunner({
      pathEnv: { env: { PATH: process.env.PATH ?? '', BRIEFSTACK_HOME: path.join(dir, 'home') }, homedir: path.join(dir, 'user'), pathApi: path, caseInsensitive: process.platform !== 'linux' },
      findExecutable: () => undefined,
      tracked: () => spawnTracked(),
    });
    const outcome = await runner.start({
      proposalId: 'p1',
      round: 1,
      worktreeDir: path.join(dir, 'wt'),
      evidenceDir: path.join(dir, 'evidence'),
      rulesFile: path.join(dir, 'p1', 'guard.json'),
      request: 'Ask fewer questions.',
      model: 'sonnet',
      emit: () => undefined,
    }).done;
    expect(outcome).toEqual({ kind: 'failed', error: 'Claude Code was not found.' });
  });

  it('an improvement stopped while its failed process\'s stderr settles is stopped, not failed (review of step 44, M2)', async () => {
    let spawned!: () => void;
    const running = new Promise<void>((resolve) => (spawned = resolve));
    const runner = new SdkImprovementRunner({
      pathEnv: { env: { PATH: process.env.PATH ?? '', BRIEFSTACK_HOME: path.join(dir, 'home') }, homedir: path.join(dir, 'user'), pathApi: path, caseInsensitive: process.platform !== 'linux' },
      findExecutable: () => process.execPath,
      tracked: () => spawnTracked(),
      query: (params) => aliveThenThrow(params.options as Options, spawned),
    });
    const handle = runner.start({
      proposalId: 'p1',
      round: 1,
      worktreeDir: path.join(dir, 'wt'),
      evidenceDir: path.join(dir, 'evidence'),
      rulesFile: path.join(dir, 'p1', 'guard.json'),
      request: 'Ask fewer questions.',
      model: 'sonnet',
      emit: () => undefined,
    });
    await running;
    // The process is still alive, so the runner waits up to 1 s for its stderr: stop inside that wait.
    await new Promise((resolve) => setTimeout(resolve, 200));
    await handle.stop();
    expect(await handle.done).toEqual({ kind: 'stopped' });
  });

  it('a tool-free review\'s refusal of offered tools, once Claude Code started, is said as it was (step 44)', async () => {
    const reviewer = new SdkSafetyReviewer({
      pathEnv: { env: { PATH: process.env.PATH ?? '', BRIEFSTACK_HOME: path.join(dir, 'home') }, homedir: path.join(dir, 'user'), pathApi: path, caseInsensitive: process.platform !== 'linux' },
      findExecutable: () => process.execPath,
      tracked: () => spawnTracked(),
      query: (params) => startedThen(params.options as Options, () => ({ done: false, value: { type: 'system', subtype: 'init', tools: ['Bash'], session_id: 's1' } })),
    });
    await expect(reviewer.review('diff')).rejects.toThrow(/^The review was offered tools: Bash$/);
  });

  it('the chat\'s own refusals are said as they were', async () => {
    const events: ChatRunnerEvent[] = [];
    const runner = new SdkChatRunner({
      pathEnv: { env: { PATH: process.env.PATH ?? '', BRIEFSTACK_HOME: path.join(dir, 'home') }, homedir: path.join(dir, 'user'), pathApi: path, caseInsensitive: process.platform !== 'linux' },
      findExecutable: () => undefined,
      tracked: () => spawnTracked(),
    });
    const session = runner.start({ model: 'haiku', effort: 'low', execute: async () => ({ content: [] }), emit: (event) => events.push(event) });
    await session.done;
    expect(events).toContainEqual({ kind: 'error', message: 'Claude Code was not found.' });
  });
});
