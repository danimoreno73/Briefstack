import { EventEmitter } from 'node:events';
import { readFile, readdir, stat } from 'node:fs/promises';
import { PassThrough } from 'node:stream';
import path from 'node:path';
import type { HookCallback, Options, Query, SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { TrackedSpawn } from '../../src/creation/processTree.js';
import type { QuestionRequest, QuestionResult } from '../../src/creation/types.js';
import { claudeTokens, claudeUsageOf, rateLimitIn, requestsIn, UNATTENDED_DENIED, UNATTENDED_QUESTION, type TaskRunnerEvent, type TaskRunnerStartOptions } from '../../src/tasks/runner.js';
import { TaskSdkRunner } from '../../src/tasks/sdkRunner.js';
import { TaskApprovals, type ApprovalRequest, type ShellAnswer } from '../../src/tasks/shell.js';
import { tempDir, writeTree } from '../helpers.js';
import type { ReserveProvider } from '../../src/providers/config.js';

const SESSION = '7a1b2c3d-0000-4a5b-9c8d-123456789abc';

class FakeQuery {
  readonly messages: SDKMessage[] = [];
  closed = false;
  private waiting: ((result: IteratorResult<SDKMessage, void>) => void) | undefined;

  push(message: Record<string, unknown>): void {
    const item = message as unknown as SDKMessage;
    if (this.waiting !== undefined) {
      const resolve = this.waiting;
      this.waiting = undefined;
      resolve({ value: item, done: false });
    } else this.messages.push(item);
  }

  close(): void {
    this.closed = true;
    if (this.waiting !== undefined) {
      const resolve = this.waiting;
      this.waiting = undefined;
      resolve({ value: undefined, done: true });
    }
  }

  [Symbol.asyncIterator](): AsyncIterator<SDKMessage, void> {
    return {
      next: () => {
        const item = this.messages.shift();
        if (item !== undefined) return Promise.resolve({ value: item, done: false });
        if (this.closed) return Promise.resolve({ value: undefined, done: true });
        return new Promise((resolve) => {
          this.waiting = resolve;
        });
      },
    };
  }
}

const noTree = (): TrackedSpawn => ({ spawn: () => { throw new Error('not used'); }, killTree: async () => undefined }) as unknown as TrackedSpawn;

let dir: string;
let worktree: string;
let cleanup: () => Promise<void>;
let fake: FakeQuery;
let options: Options | undefined;
let events: TaskRunnerEvent[];
let asked: ApprovalRequest[];
let answers: ShellAnswer[];
let questions: QuestionRequest[];

beforeEach(async () => {
  ({ dir, cleanup } = await tempDir('tasks-sdk'));
  worktree = path.join(dir, 'home', 'tasks', 'abc123-0f0f', 'work');
  await writeTree(worktree, { 'a.txt': 'a\n' });
  fake = new FakeQuery();
  options = undefined;
  events = [];
  asked = [];
  answers = [];
  questions = [];
});

afterEach(() => cleanup());

// The user's own credentials, as the server's environment may hold them (built at run time: nothing secret-looking in the repo).
const USER_TOKEN = ['user', 'token', 'x'.repeat(20)].join('-');
/** The user's own Claude Code configuration folder, with their /login (step 43). */
const USER_CONFIG_DIR = path.join(path.resolve('/users-own'), '.claude-work');

function start(skills: string[] = [], unattended = false, provider?: ReserveProvider, deps: { query?: (options: Options) => Query; tracked?: () => TrackedSpawn; providerScrub?: () => Promise<boolean> } = {}) {
  const runner = new TaskSdkRunner({
    pathEnv: {
      env: { PATH: 'x', ANTHROPIC_MODEL: 'opus', CLAUDE_CODE_ENTRYPOINT: 'cli', CLAUDE_CODE_SYNC_SKILLS: '1', ANTHROPIC_AUTH_TOKEN: USER_TOKEN, CLAUDE_CODE_OAUTH_TOKEN: USER_TOKEN, HTTPS_PROXY: 'http://proxy.invalid:3128', CLAUDE_CONFIG_DIR: USER_CONFIG_DIR },
      homedir: dir,
      pathApi: path,
      caseInsensitive: process.platform !== 'linux',
    },
    query: (params) => {
      options = params.options;
      return deps.query?.(params.options as Options) ?? (fake as unknown as Query);
    },
    findExecutable: () => '/bin/claude',
    tracked: deps.tracked ?? noTree,
    ...(deps.providerScrub === undefined ? {} : { providerScrub: deps.providerScrub }),
  });
  const approvalsDir = path.join(dir, 'home', 'tasks', 'abc123-0f0f', 'approvals');
  const start: TaskRunnerStartOptions = {
    taskId: 'abc123-0f0f',
    project: 'garden',
    round: 1,
    prompt: 'Do the task.',
    worktree,
    model: 'sonnet',
    effort: 'low',
    sessionsDir: path.join(dir, 'home', 'sessions'),
    skills,
    restrictions: { deny: ['Read(./.env)'], ask: [] },
    rulesFile: path.join(dir, 'home', 'tasks', 'abc123-0f0f', 'guard.json'),
    approvalsDir,
    approvals: new TaskApprovals(approvalsDir, async (request) => {
      asked.push(request);
      return answers.shift() ?? 'deny';
    }),
    ...(unattended ? { unattended: true as const } : {}),
    ...(provider === undefined ? {} : { provider }),
    io: {
      askQuestions: async (request): Promise<QuestionResult> => {
        questions.push(request);
        return { decision: 'answer', answers: { 'Which?': 'A' } };
      },
      emit: (event) => events.push(event),
    },
  };
  return { handle: runner.start(start), start };
}

const until = async (check: () => boolean, what: string): Promise<void> => {
  for (let i = 0; i < 300; i += 1) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out waiting for ${what}`);
};

const hook = (event: string): HookCallback => {
  const matcher = (options?.hooks as Record<string, { hooks: HookCallback[] }[]>)[event]?.[0];
  return matcher?.hooks[0] as HookCallback;
};
const pre = (tool_name: string, tool_input: Record<string, unknown>, tool_use_id = 'toolu_1', extra: Record<string, unknown> = {}) =>
  hook('PreToolUse')({ hook_event_name: 'PreToolUse', session_id: SESSION, transcript_path: '', cwd: worktree, tool_name, tool_input, tool_use_id, ...extra } as never, tool_use_id, { signal: new AbortController().signal });
const decisionOf = (output: unknown) => (output as { hookSpecificOutput?: { permissionDecision?: string } }).hookSpecificOutput?.permissionDecision;

describe('TaskSdkRunner: the session it starts', () => {
  it('runs in the worktree in auto mode with the work model, the closed tools, the project\'s skills and the task\'s settings', async () => {
    const { handle } = start(['deploy']);
    await until(() => options !== undefined, 'query');
    expect(options).toMatchObject({
      cwd: worktree,
      settingSources: ['project'],
      permissionMode: 'auto',
      model: 'sonnet',
      effort: 'low',
      skills: ['deploy'],
      strictMcpConfig: true,
      mcpServers: {},
      additionalDirectories: [],
      pathToClaudeCodeExecutable: '/bin/claude',
    });
    expect(options?.permissionMode).not.toBe('bypassPermissions');
    expect(options?.tools).toContain('Skill');
    expect(options?.tools).not.toContain('CronCreate');
    const settings = options?.settings as unknown as Record<string, unknown>;
    expect(settings).toMatchObject({ disableBundledSkills: true, disableSkillShellExecution: true, permissions: { deny: ['Read(./.env)'] } });
    expect(settings.disableAllHooks).toBeUndefined();
    expect(options?.env).toMatchObject({ CLAUDE_CODE_DISABLE_BUNDLED_SKILLS: '1', CLAUDE_CODE_DISABLE_CRON: '1', CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1', CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' });
    expect(options?.env?.ANTHROPIC_MODEL).toBeUndefined();
    expect(options?.env?.CLAUDE_CODE_SYNC_SKILLS).toBeUndefined();
    expect((options?.hooks?.PreToolUse?.[0] as { timeout?: number }).timeout).toBe(3600);
    // The command-hook guard's rules are written before claude starts.
    const rules = JSON.parse(await readFile(path.join(dir, 'home', 'tasks', 'abc123-0f0f', 'guard.json'), 'utf8')) as Record<string, unknown>;
    expect(rules).toMatchObject({ v: 1, worktree, skills: ['deploy'], serverPid: process.pid, cancelled: false });
    fake.close();
    await handle.done;
  });

  // Phase 12, M4: a reserve provider's round.
  it('on a reserve provider: its base URL, its key from its file and its models, no Anthropic credential, mode default, no effort', async () => {
    const key = ['prov', 'key', 'k'.repeat(24)].join('-');
    const keyFile = path.join(dir, 'provider.key');
    await writeTree(dir, { 'provider.key': `${key}\n` });
    const provider: ReserveProvider = { name: 'deepseek', baseUrl: 'https://api.deepseek.invalid/anthropic', model: 'big-model', smallModel: 'small-model', keyFile };
    const { handle } = start([], true, provider);
    await until(() => options !== undefined, 'query');
    expect(options).toMatchObject({ permissionMode: 'default', model: 'big-model' });
    expect(options?.effort).toBeUndefined();
    expect(options?.env).toMatchObject({
      ANTHROPIC_BASE_URL: 'https://api.deepseek.invalid/anthropic',
      ANTHROPIC_AUTH_TOKEN: key,
      // Set and empty in the options the SDK gets (OpenRouter's guide); the pinned SDK passes `env` on as given.
      ANTHROPIC_API_KEY: '',
      ANTHROPIC_DEFAULT_OPUS_MODEL: 'big-model',
      ANTHROPIC_DEFAULT_SONNET_MODEL: 'big-model',
      ANTHROPIC_DEFAULT_FABLE_MODEL: 'big-model',
      ANTHROPIC_DEFAULT_HAIKU_MODEL: 'small-model',
      CLAUDE_CODE_SUBAGENT_MODEL: 'small-model',
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
      CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: '1',
      HTTPS_PROXY: 'http://proxy.invalid:3128',
      CLAUDE_CODE_DISABLE_CRON: '1',
    });
    expect(options?.env?.CLAUDE_CODE_OAUTH_TOKEN).toBeUndefined();
    expect(JSON.stringify(options?.env)).not.toContain(USER_TOKEN);
    // Claude Code's configuration in briefstack's own folder, made before the round, never the user's (step 43).
    const configDir = path.join(dir, '.briefstack', 'providers', 'claude-config');
    expect(options?.env?.CLAUDE_CONFIG_DIR).toBe(configDir);
    expect((await stat(configDir)).isDirectory()).toBe(true);
    // The key is in no event the round emitted; the user's credentials are named (never their values) as not passed.
    expect(JSON.stringify(events)).not.toContain(key);
    expect(JSON.stringify(events)).not.toContain(USER_TOKEN);
    const starting = events.find((event) => event.kind === 'status' && event.status === 'starting');
    expect(starting).toMatchObject({ message: expect.stringContaining('ANTHROPIC_AUTH_TOKEN') });
    expect(starting).toMatchObject({ message: expect.stringContaining('CLAUDE_CODE_OAUTH_TOKEN') });
    fake.close();
    await handle.done;
  });

  it('on Claude: the user\'s own credentials pass as before, and no provider variable is set', async () => {
    const { handle } = start([], true);
    await until(() => options !== undefined, 'query');
    expect(options).toMatchObject({ permissionMode: 'auto', model: 'sonnet', effort: 'low' });
    expect(options?.env).toMatchObject({ ANTHROPIC_AUTH_TOKEN: USER_TOKEN, CLAUDE_CODE_OAUTH_TOKEN: USER_TOKEN });
    expect(options?.env?.ANTHROPIC_BASE_URL).toBeUndefined();
    expect(options?.env?.ANTHROPIC_DEFAULT_OPUS_MODEL).toBeUndefined();
    // The user's own Claude Code configuration folder, as always (step 43 changes only provider rounds; review, M6).
    expect(options?.env?.CLAUDE_CONFIG_DIR).toBe(USER_CONFIG_DIR);
    fake.close();
    await handle.done;
  });

  it('on a reserve provider whose configuration folder holds a sign-in: the round fails before any session, naming the folder (step 43)', async () => {
    const keyFile = path.join(dir, 'provider.key');
    await writeTree(dir, { 'provider.key': `${['prov', 'key', 'q'.repeat(24)].join('-')}\n`, '.briefstack/providers/claude-config/.credentials.json': '{}' });
    const provider: ReserveProvider = { name: 'deepseek', baseUrl: 'https://api.deepseek.invalid/anthropic', model: 'm', keyFile };
    const { handle } = start([], true, provider);
    const outcome = await handle.done;
    expect(outcome.kind).toBe('failed');
    expect(outcome.kind === 'failed' ? outcome.error : '').toContain(path.join(dir, '.briefstack', 'providers', 'claude-config'));
    expect(outcome.kind === 'failed' ? outcome.error : '').toContain('.credentials.json');
    expect(options).toBeUndefined();
  });

  it('on a reserve provider whose key file is missing: the round fails before any session, naming the file', async () => {
    const provider: ReserveProvider = { name: 'kimi', baseUrl: 'https://api.kimi.invalid/anthropic', model: 'm', keyFile: path.join(dir, 'none.key') };
    const { handle } = start([], true, provider);
    const outcome = await handle.done;
    expect(outcome).toMatchObject({ kind: 'failed' });
    expect(options).toBeUndefined();
  });

  it('offers no Skill tool to a project without skills', async () => {
    const { handle } = start([]);
    await until(() => options !== undefined, 'query');
    expect(options?.tools).not.toContain('Skill');
    expect(options?.skills).toEqual([]);
    fake.close();
    await handle.done;
  });
});

describe('TaskSdkRunner: tool calls', () => {
  it('denies outside the worktree, allows inside, and asks for a shell command with a record for the command hook', async () => {
    const { handle } = start();
    await until(() => options !== undefined, 'query');
    fake.push({ type: 'system', subtype: 'init', session_id: SESSION, tools: [] });
    expect(await handle.sessionId).toBe(SESSION);

    expect(decisionOf(await pre('Read', { file_path: path.join(dir, 'home', 'tasks', 'abc123-0f0f', 'guard.json') }))).toBe('deny');
    expect(events.find((event) => event.kind === 'denial')).toMatchObject({ toolName: 'Read' });
    expect(decisionOf(await pre('Write', { file_path: path.join(worktree, 'b.txt'), content: 'b' }))).toBe('allow');

    answers.push('once');
    expect(decisionOf(await pre('Bash', { command: 'npm test' }, 'toolu_7'))).toBe('allow');
    expect(asked[0]).toMatchObject({ kind: 'shell', tool: 'Bash', key: 'npm test', display: { text: 'npm test' } });
    const approvals = path.join(dir, 'home', 'tasks', 'abc123-0f0f', 'approvals');
    expect(await readdir(approvals)).toEqual(['toolu_7.json']);
    // canUseTool after the hook (a project ask rule): no second dialog for the same call.
    const allowed = await options?.canUseTool?.('Bash', { command: 'npm test' }, { signal: new AbortController().signal, toolUseID: 'toolu_7' } as never);
    expect(allowed).toMatchObject({ behavior: 'allow' });
    expect(asked).toHaveLength(1);
    // The call ran: its record goes.
    await hook('PostToolUse')({ hook_event_name: 'PostToolUse', session_id: SESSION, transcript_path: '', cwd: worktree, tool_name: 'Bash', tool_input: {}, tool_response: {}, tool_use_id: 'toolu_7' } as never, 'toolu_7', { signal: new AbortController().signal });
    expect(await readdir(approvals)).toEqual([]);

    answers.push('deny');
    expect(decisionOf(await pre('Bash', { command: 'rm -rf /' }, 'toolu_8'))).toBe('deny');
    expect(decisionOf(await pre('Skill', { skill: 'loop' }, 'toolu_9'))).toBe('deny');

    fake.close();
    await handle.done;
    const lines = await readFile(path.join(dir, 'home', 'sessions', SESSION, 'events.jsonl'), 'utf8');
    expect(lines).toContain('"type":"session.started"');
    expect(lines).toContain('"root":"work","path":"b.txt"');
    expect(lines).not.toContain('npm test');
    expect(lines).not.toContain('rm -rf');
  });

  it('passes questions to the user, ends its turn with the summary, and ends the round on finish', async () => {
    const { handle } = start();
    await until(() => options !== undefined, 'query');
    fake.push({ type: 'system', subtype: 'init', session_id: SESSION, tools: [] });
    const answered = await options?.canUseTool?.('AskUserQuestion', { questions: [{ question: 'Which?', header: 'W', options: [{ label: 'A', description: '' }], multiSelect: false }] }, { signal: new AbortController().signal } as never);
    expect(answered).toMatchObject({ behavior: 'allow', updatedInput: { answers: { 'Which?': 'A' } } });
    expect(questions).toHaveLength(1);
    fake.push({ type: 'result', subtype: 'success', result: 'Changed a.txt.', session_id: SESSION });
    await until(() => events.some((event) => event.kind === 'status' && event.status === 'turnEnded'), 'the turn');
    handle.finish();
    expect(await handle.done).toEqual({ kind: 'ended', summary: 'Changed a.txt.' });
    const lines = await readFile(path.join(dir, 'home', 'sessions', SESSION, 'events.jsonl'), 'utf8');
    expect(lines.trim().split('\n').at(-1)).toContain('"type":"session.finished","outcome":"completed"');
  });

  it('reports Claude\'s tokens from each result message before the turn\'s end, summed over modelUsage (phase 9, step 33)', async () => {
    const { handle } = start();
    await until(() => options !== undefined, 'query');
    fake.push({ type: 'system', subtype: 'init', session_id: SESSION, tools: [] });
    fake.push({
      type: 'result',
      subtype: 'success',
      result: 'Done.',
      session_id: SESSION,
      usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 1, cache_creation_input_tokens: 1 },
      modelUsage: {
        'claude-a': { inputTokens: 100, outputTokens: 20, cacheReadInputTokens: 300, cacheCreationInputTokens: 40, webSearchRequests: 0, costUSD: 0, contextWindow: 0, maxOutputTokens: 0 },
        'claude-b': { inputTokens: 5, outputTokens: 2, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, webSearchRequests: 0, costUSD: 0, contextWindow: 0, maxOutputTokens: 0 },
      },
    });
    await until(() => events.some((event) => event.kind === 'status' && event.status === 'turnEnded'), 'the turn');
    const usage = events.findIndex((event) => event.kind === 'usage');
    const ended = events.findIndex((event) => event.kind === 'status' && event.status === 'turnEnded');
    expect(usage).toBeGreaterThanOrEqual(0);
    expect(usage).toBeLessThan(ended);
    expect(events[usage]).toEqual({ kind: 'usage', usage: { input: 105, output: 22, cacheRead: 300, cacheCreation: 40 } });
    handle.finish();
    await handle.done;
  });

  // Phase 13, M1 (decisions.md, "Phase 13: H0", 12): a round's requests, a lower bound.
  it('reports one request per answer (one API message id, however many messages stream it) and one per api_retry', async () => {
    const { handle } = start();
    await until(() => options !== undefined, 'query');
    fake.push({ type: 'system', subtype: 'init', session_id: SESSION, tools: [] });
    const answer = (id: string, parent: string | null = null) => ({ type: 'assistant', session_id: SESSION, parent_tool_use_id: parent, uuid: `u-${id}-${Math.random()}`, message: { id, content: [] } });
    fake.push(answer('msg_1'));
    fake.push(answer('msg_1'));
    fake.push({ type: 'system', subtype: 'api_retry', attempt: 1, max_retries: 10, retry_delay_ms: 500, error_status: 429, error: 'rate_limit', session_id: SESSION });
    fake.push(answer('msg_2'));
    // A subagent's answer is a request too.
    fake.push(answer('msg_3', 'toolu_9'));
    fake.push({ type: 'result', subtype: 'success', result: 'Done.', session_id: SESSION });
    await until(() => events.some((event) => event.kind === 'status' && event.status === 'turnEnded'), 'the turn');
    const requests = events.filter((event): event is Extract<TaskRunnerEvent, { kind: 'requests' }> => event.kind === 'requests');
    expect(requests.reduce((sum, event) => sum + event.count, 0)).toBe(4);
    handle.finish();
    await handle.done;
  });

  // Phase 13, M4: the 429 that Claude Code's retries did not get past reaches the manager as `rateLimited`.
  it('reports a 429 once its retries ran out, as rateLimited with its text and the provider\'s key hidden', async () => {
    const key = ['prov', 'key', 'r'.repeat(24)].join('-');
    await writeTree(dir, { 'limited.key': `${key}\n` });
    const provider: ReserveProvider = { name: 'openrouter', baseUrl: 'https://openrouter.invalid/api', model: 'm', keyFile: path.join(dir, 'limited.key') };
    const { handle } = start([], true, provider);
    await until(() => options !== undefined, 'query');
    fake.push({ type: 'system', subtype: 'init', session_id: SESSION, tools: [] });
    fake.push({ type: 'result', subtype: 'error_during_execution', is_error: true, api_error_status: 429, errors: [`Rate limit exceeded: free-models-per-day (key ${key})`], session_id: SESSION });
    await until(() => events.some((event) => event.kind === 'rateLimited'), 'the rate limit');
    const limited = events.filter((event): event is Extract<TaskRunnerEvent, { kind: 'rateLimited' }> => event.kind === 'rateLimited');
    expect(limited).toHaveLength(1);
    expect(limited[0]?.text).toContain('Rate limit exceeded: free-models-per-day');
    expect(limited[0]?.text).not.toContain(key);
    handle.finish();
    await handle.done;
  });

  it('requestsIn: new ids and retries count, a repeated id and other messages do not', () => {
    const seen = new Set<string>();
    expect(requestsIn({ type: 'assistant', message: { id: 'a' } }, seen)).toBe(1);
    expect(requestsIn({ type: 'assistant', message: { id: 'a' } }, seen)).toBe(0);
    expect(requestsIn({ type: 'assistant', message: { id: 'b' } }, seen)).toBe(1);
    expect(requestsIn({ type: 'system', subtype: 'api_retry' }, seen)).toBe(1);
    expect(requestsIn({ type: 'system', subtype: 'init' }, seen)).toBe(0);
    expect(requestsIn({ type: 'result' }, seen)).toBe(0);
    expect(requestsIn({ type: 'user' }, seen)).toBe(0);
    expect(requestsIn(null, seen)).toBe(0);
    // An answer without an id (a synthetic error) counts once by its uuid.
    expect(requestsIn({ type: 'assistant', uuid: 'x', message: {} }, seen)).toBe(1);
    expect(requestsIn({ type: 'assistant', uuid: 'x', message: {} }, seen)).toBe(0);
  });

  it('rateLimitIn: a result with API status 429 or an assistant message with a rate_limit error, nothing else (phase 13, M4)', () => {
    expect(rateLimitIn({ type: 'result', api_error_status: 429, errors: ['Rate limit exceeded: free-models-per-day', 7] })).toBe('Rate limit exceeded: free-models-per-day');
    expect(rateLimitIn({ type: 'result', api_error_status: 429, result: 'API Error: 429 too many' })).toBe('API Error: 429 too many');
    expect(rateLimitIn({ type: 'result', api_error_status: 429 })).toBe('429');
    expect(rateLimitIn({ type: 'assistant', error: 'rate_limit', message: { content: [{ type: 'text', text: 'API Error: 429 slow down' }, { type: 'tool_use' }] } })).toBe('API Error: 429 slow down');
    expect(rateLimitIn({ type: 'assistant', error: 'rate_limit', message: { content: [] } })).toBe('rate_limit');
    // Other statuses and errors are not a rate limit.
    expect(rateLimitIn({ type: 'result', api_error_status: 500, errors: ['overloaded'] })).toBeUndefined();
    expect(rateLimitIn({ type: 'assistant', error: 'server_error', message: { content: [] } })).toBeUndefined();
    expect(rateLimitIn({ type: 'result', subtype: 'success' })).toBeUndefined();
    expect(rateLimitIn(null)).toBeUndefined();
    expect(rateLimitIn('429')).toBeUndefined();
  });

  it('claudeUsageOf: modelUsage first, the main loop\'s usage without it, nothing from a message without counts', () => {
    expect(claudeUsageOf({ usage: { input_tokens: 10, output_tokens: 3, cache_read_input_tokens: 7, cache_creation_input_tokens: 2 } })).toEqual({ input: 10, output: 3, cacheRead: 7, cacheCreation: 2 });
    expect(claudeUsageOf({ usage: { input_tokens: 10, output_tokens: 3 } })).toEqual({ input: 10, output: 3, cacheRead: 0, cacheCreation: 0 });
    expect(claudeUsageOf({ modelUsage: {}, usage: { input_tokens: 4, output_tokens: 1 } })).toEqual({ input: 4, output: 1, cacheRead: 0, cacheCreation: 0 });
    expect(claudeUsageOf({ modelUsage: { m: { inputTokens: 'x', outputTokens: 1 } } })).toBeUndefined();
    // A malformed modelUsage falls back to usage.
    expect(claudeUsageOf({ modelUsage: { m: { inputTokens: 'x', outputTokens: 1 } }, usage: { input_tokens: 2, output_tokens: 1 } })).toEqual({ input: 2, output: 1, cacheRead: 0, cacheCreation: 0 });
    expect(claudeUsageOf({ usage: { input_tokens: -1, output_tokens: 1 } })).toBeUndefined();
    expect(claudeUsageOf({ type: 'result' })).toBeUndefined();
    expect(claudeUsageOf(null)).toBeUndefined();
    expect(claudeTokens({ input: 10, output: 3, cacheRead: 7, cacheCreation: 2 })).toEqual({ noCache: 13, withCache: 22 });
  });

  it('in a build\'s round (phase 9): a question is refused, never asked, and a denial says nobody was asked', async () => {
    const { handle } = start([], true);
    await until(() => options !== undefined, 'query');
    fake.push({ type: 'system', subtype: 'init', session_id: SESSION, tools: [] });
    await handle.sessionId;
    const refused = await options?.canUseTool?.('AskUserQuestion', { questions: [{ question: 'Which?', header: 'W', options: [{ label: 'A', description: '' }], multiSelect: false }] }, { signal: new AbortController().signal } as never);
    expect(refused).toEqual({ behavior: 'deny', message: UNATTENDED_QUESTION });
    expect(questions).toHaveLength(0);
    expect(events.find((event) => event.kind === 'denial')).toMatchObject({ toolName: 'AskUserQuestion', reason: UNATTENDED_QUESTION });
    // The decision is the manager's (here: deny); the session reads the build's text, not "the user did not allow".
    const denied = await pre('Bash', { command: 'curl https://example.com' }, 'toolu_3');
    expect(decisionOf(denied)).toBe('deny');
    expect((denied as { hookSpecificOutput?: { permissionDecisionReason?: string } }).hookSpecificOutput?.permissionDecisionReason).toBe(UNATTENDED_DENIED);
    const viaCanUse = await options?.canUseTool?.('Bash', { command: 'curl https://example.com' }, { signal: new AbortController().signal, toolUseID: 'toolu_4' } as never);
    expect(viaCanUse).toEqual({ behavior: 'deny', message: UNATTENDED_DENIED });
    // Not unattended: the permission mode, tools and settings are the task's, the same as any round.
    expect(options?.permissionMode).toBe('auto');
    fake.close();
    await handle.done;
  });

  it('denies everything once cancelled, and ends as stopped', async () => {
    const { handle } = start();
    await until(() => options !== undefined, 'query');
    fake.push({ type: 'system', subtype: 'init', session_id: SESSION, tools: [] });
    await handle.sessionId;
    handle.requestCancel();
    expect(decisionOf(await pre('Read', { file_path: path.join(worktree, 'a.txt') }))).toBe('deny');
    const rules = JSON.parse(await readFile(path.join(dir, 'home', 'tasks', 'abc123-0f0f', 'guard.json'), 'utf8')) as Record<string, unknown>;
    expect(rules).toMatchObject({ cancelled: true, sessionIds: [SESSION] });
    await handle.stop();
    expect(await handle.done).toEqual({ kind: 'stopped' });
  });
});

// Phase 12, step 42: a round that ends with no result says why.
describe('TaskSdkRunner: why a round failed', () => {
  const providerWithKey = async (): Promise<{ key: string; provider: ReserveProvider }> => {
    const key = ['prov', 'key', 'z'.repeat(24)].join('-');
    await writeTree(dir, { 'provider.key': `${key}\n` });
    return { key, provider: { name: 'openrouter', baseUrl: 'https://openrouter.invalid/api', model: 'free-model', keyFile: path.join(dir, 'provider.key') } };
  };

  /** A process Claude Code could be: stderr, an exit, and nothing else. */
  const fakeChild = () => {
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), killed: false, exitCode: null as number | null, kill: () => true });
    return child;
  };

  it('a process that exits before its init: the SDK\'s message, the exit code, the last lines of stderr, and never the key', async () => {
    const { key, provider } = await providerWithKey();
    const child = fakeChild();
    const tracked = (): TrackedSpawn => ({ spawn: () => child as never, killTree: async () => undefined });
    // What the SDK does with a process that fails at its start: spawn it, see it exit, throw.
    const failing = (sdkOptions: Options): Query =>
      ({
        [Symbol.asyncIterator]() {
          return this;
        },
        async next() {
          sdkOptions.spawnClaudeCodeProcess?.({ command: '/bin/claude', args: [], cwd: worktree, env: {}, signal: new AbortController().signal });
          child.stderr.write('[claude-code:unrecognized_model] free-model\n');
          child.stderr.write(`Request failed with Authorization: Bearer ${key}\n`);
          child.stderr.write('Error: 404 page not found at https://openrouter.invalid/api/v1/something\n');
          child.stderr.end();
          child.exitCode = 1;
          child.emit('exit', 1, null);
          throw new Error('Claude Code process exited with code 1');
        },
        close: () => undefined,
      }) as unknown as Query;
    const { handle } = start([], true, provider, { query: failing, tracked });
    const outcome = await handle.done;
    expect(outcome.kind).toBe('failed');
    const error = outcome.kind === 'failed' ? outcome.error : '';
    expect(error).toContain('Claude Code process exited with code 1');
    expect(error).toContain('Exit code: 1.');
    expect(error).toContain('no init message');
    expect(error).toContain('[claude-code:unrecognized_model] free-model');
    expect(error).toContain('404 page not found');
    expect(error).not.toContain(key);
    expect(JSON.stringify(events)).not.toContain(key);
    // Nothing about the scrub: that is not what stopped it.
    expect(error).not.toContain('providerSubprocessScrub');
  });

  // Phase 12, step 43: the server's container cannot run bubblewrap, which the scrub needs on Linux.
  const refusedByScrub = (child: ReturnType<typeof fakeChild>) => (sdkOptions: Options): Query =>
    ({
      [Symbol.asyncIterator]() {
        return this;
      },
      async next() {
        sdkOptions.spawnClaudeCodeProcess?.({ command: '/bin/claude', args: [], cwd: worktree, env: {}, signal: new AbortController().signal });
        child.stderr.write('Claude Code could not start: bubblewrap is required for subprocess env scrubbing and isolation. Install with: sudo apt-get install -y bubblewrap, set sandbox.bwrapPath in managed settings, or set CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=0 to disable (loses subprocess isolation).\n');
        child.stderr.end();
        child.exitCode = 1;
        child.emit('exit', 1, null);
        throw new Error('Claude Code process exited with code 1');
      },
      close: () => undefined,
    }) as unknown as Query;

  it('with the scrub on, a Claude Code that cannot start without bubblewrap: the reason names config.json\'s option', async () => {
    const { key, provider } = await providerWithKey();
    const child = fakeChild();
    const { handle } = start([], true, provider, { query: refusedByScrub(child), tracked: () => ({ spawn: () => child as never, killTree: async () => undefined }) });
    const outcome = await handle.done;
    const error = outcome.kind === 'failed' ? outcome.error : '';
    expect(options?.env?.CLAUDE_CODE_SUBPROCESS_ENV_SCRUB).toBe('1');
    expect(error).toContain('bubblewrap is required');
    expect(error).toContain('"providerSubprocessScrub": false');
    expect(error).toContain('see the provider\'s key in their environment');
    expect(error).not.toContain(key);
  });

  it('with config.json\'s scrub off: the round sets it to 0 and its reason does not point at the option again', async () => {
    const { provider } = await providerWithKey();
    // The runner reads the option from config.json in briefstack's home, at the round's start.
    await writeTree(path.join(dir, '.briefstack'), { 'config.json': JSON.stringify({ providerSubprocessScrub: false }) });
    const child = fakeChild();
    const { handle } = start([], true, provider, { query: refusedByScrub(child), tracked: () => ({ spawn: () => child as never, killTree: async () => undefined }) });
    const error = await handle.done.then((outcome) => (outcome.kind === 'failed' ? outcome.error : ''));
    expect(options?.env?.CLAUDE_CODE_SUBPROCESS_ENV_SCRUB).toBe('0');
    expect(error).not.toContain('providerSubprocessScrub');
  });

  it('on Claude, the scrub option changes nothing and is not read', async () => {
    await writeTree(path.join(dir, '.briefstack'), { 'config.json': JSON.stringify({ providerSubprocessScrub: false }) });
    let read = 0;
    const { handle } = start([], true, undefined, {
      providerScrub: async () => {
        read += 1;
        return false;
      },
    });
    await until(() => options !== undefined, 'query');
    expect(options?.env?.CLAUDE_CODE_SUBPROCESS_ENV_SCRUB).toBeUndefined();
    expect(read).toBe(0);
    fake.close();
    await handle.done;
  });

  it('on a provider, the injected setting is what the round uses', async () => {
    const { provider } = await providerWithKey();
    let read = 0;
    const { handle } = start([], true, provider, {
      providerScrub: async () => {
        read += 1;
        return false;
      },
    });
    await until(() => options !== undefined, 'query');
    expect(read).toBe(1);
    expect(options?.env?.CLAUDE_CODE_SUBPROCESS_ENV_SCRUB).toBe('0');
    fake.close();
    await handle.done;
  });

  it('a session whose every turn ended in an error: failed, with the result\'s status and errors, the key taken out', async () => {
    const { key, provider } = await providerWithKey();
    const { handle } = start([], true, provider);
    await until(() => options !== undefined, 'query');
    fake.push({ type: 'system', subtype: 'init', session_id: SESSION, tools: [] });
    fake.push({ type: 'result', subtype: 'success', is_error: true, api_error_status: 404, result: `No endpoints found for free-model (sent with ${key})`, session_id: SESSION });
    await until(() => events.some((event) => event.kind === 'status' && event.status === 'turnEnded'), 'the turn\'s end');
    const ended = events.find((event) => event.kind === 'status' && event.status === 'turnEnded');
    expect(ended).toMatchObject({ message: expect.stringContaining('API status 404') });
    fake.close();
    const outcome = await handle.done;
    expect(outcome.kind).toBe('failed');
    const error = outcome.kind === 'failed' ? outcome.error : '';
    expect(error).toContain('no turn that succeeded');
    expect(error).toContain('success, is_error true, API status 404: No endpoints found for free-model');
    expect(error).not.toContain('no init message');
    expect(error).not.toContain(key);
    expect(JSON.stringify(events)).not.toContain(key);
  });

  it('an error and then a turn that succeeds: the round ends as before, with its summary', async () => {
    const { handle } = start([], true);
    await until(() => options !== undefined, 'query');
    fake.push({ type: 'system', subtype: 'init', session_id: SESSION, tools: [] });
    fake.push({ type: 'result', subtype: 'error_during_execution', is_error: true, errors: ['overloaded'], session_id: SESSION });
    fake.push({ type: 'result', subtype: 'success', is_error: false, result: 'Done.', session_id: SESSION });
    await until(() => events.filter((event) => event.kind === 'status' && event.status === 'turnEnded').length === 2, 'two turns');
    fake.close();
    expect(await handle.done).toEqual({ kind: 'ended', summary: 'Done.' });
  });
});
