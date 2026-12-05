import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import type { Options, Query, SpawnedProcess } from '@anthropic-ai/claude-agent-sdk';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SdkChatRunner } from '../../src/chat/sdkChatRunner.js';
import type { ChatRunnerEvent } from '../../src/chat/types.js';
import { spawnTracked } from '../../src/creation/processTree.js';
import { SdkRunner, type QueryFn } from '../../src/creation/sdkRunner.js';
import { PACKAGE_ROOT } from '../../src/packageRoot.js';
import { tempDir } from '../helpers.js';

// Phase 12, step 43: the creation and the chat spawn Claude Code themselves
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
