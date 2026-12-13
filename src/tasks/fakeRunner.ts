import { randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { appendEvent } from '../events/index.js';
import type { Question, QuestionResult } from '../creation/types.js';
import type { CodexDelegate, CodexToolResult } from '../codex/tool.js';
import { CODEX_TOOL_ID } from '../codex/toolNames.js';
import { evaluateTaskToolUse } from './guard.js';
import { closeTaskSession, codexDelegateFor, openTaskSession, taskHookEvent, UNATTENDED_DENIED, UNATTENDED_QUESTION, workTarget, type TaskRunner, type TaskRunnerHandle, type TaskRunnerOutcome, type TaskRunnerStartOptions } from './runner.js';
import { describeCommand } from './shell.js';
import type { ClaudeUsage } from './types.js';
import { readProviderKey } from '../providers/env.js';

/**
 * A task runner without Claude Code, for every UI and API test (BRIEF-phase-7
 * §5). It follows a script: it writes and deletes files in the worktree
 * through the task guard, asks for shell commands and web requests through
 * the task's approvals (the same dialog as the real runner), asks questions,
 * writes the session's events for the panel, and ends its turn with a
 * summary. After that it waits for the user: a reply runs the script's
 * `onReply` steps (or ends again), `finish()` ends the round.
 */

export type TaskFakeStep =
  | { kind: 'write'; file: string; content: string }
  | { kind: 'delete'; file: string }
  /** A write outside the worktree, which the guard refuses (for the denial tests). */
  | { kind: 'writeOutside'; file: string }
  | { kind: 'shell'; command: string; tool?: 'Bash' | 'PowerShell' }
  | { kind: 'web'; url: string }
  | { kind: 'question'; questions: Question[] }
  | { kind: 'agent'; agentType: string; files?: { file: string; content: string }[] }
  /** A `delegate_to_codex` call through the guard and the same delegate as the real runner (phase 8); `results` collects what Claude would read. */
  | { kind: 'codex'; instruction: string; results?: CodexToolResult[] }
  | { kind: 'wait'; ms: number }
  | { kind: 'fail'; error: string }
  /** More requests to the model than the steps' own (phase 13): retries, say. Each tool call and each turn's end already counts one. */
  | { kind: 'requests'; count: number }
  /** The model's API refusing for its rate limit (phase 13, M4): the round fails with `text`, as a 429 the retries did not get past. */
  | { kind: 'rateLimit'; text: string }
  /** The turn's end; `usage` is Claude's tokens so far, as the result message carries them (default `FAKE_USAGE` times the turns ended). */
  | { kind: 'end'; summary: string; usage?: ClaudeUsage };

/** The tokens one fake turn adds, so the pages show figures in tests (phase 9, step 33). */
export const FAKE_USAGE: ClaudeUsage = { input: 1200, output: 300, cacheRead: 4000, cacheCreation: 500 };

export interface TaskFakeRound {
  steps: TaskFakeStep[];
  /** Steps after the user's reply to an ended turn; without them, the turn ends again with the reply echoed. */
  onReply?: TaskFakeStep[];
}

/**
 * The script of each round, by its number (1, 2…); a round without one writes `CHANGES.md` and ends. `context`
 * names the provider the round runs on (phase 13, M4), so a fake free worker can answer differently from Claude.
 */
export type TaskFakeScript = (round: number, prompt: string, context?: { provider?: string }) => TaskFakeRound | undefined;

export interface TaskFakeRunnerOptions {
  script?: TaskFakeScript;
  /** Pause between steps, so the panel shows them live. Default 0. */
  stepMs?: number;
}

const DEFAULT_ROUND = (round: number): TaskFakeRound => ({
  steps: [
    { kind: 'write', file: 'CHANGES.md', content: `Round ${round}.\n` },
    { kind: 'end', summary: `Wrote CHANGES.md (round ${round}).` },
  ],
});

export class TaskFakeRunner implements TaskRunner {
  /** Every round started, newest last: what the tests look at. */
  readonly started: TaskRunnerStartOptions[] = [];

  constructor(private readonly options: TaskFakeRunnerOptions = {}) {}

  start(options: TaskRunnerStartOptions): TaskRunnerHandle {
    this.started.push(options);
    return new FakeRun(options, this.options).handle();
  }
}

class FakeRun {
  private readonly session = randomUUID();
  private cancelled = false;
  private stopped = false;
  private finished = false;
  private wake: (() => void) | undefined;
  private replies: string[] = [];
  private summary: string | undefined;
  private calls = 0;
  /** Turns ended so far in this session. */
  private turns = 0;
  private readonly codex: CodexDelegate | undefined;
  private readonly done: Promise<TaskRunnerOutcome>;
  private opened!: () => void;
  /** Resolves once the session folder is open, as the real runner's id does. */
  private readonly sessionReady = new Promise<string>((resolve) => (this.opened = () => resolve(this.session)));

  constructor(
    private readonly options: TaskRunnerStartOptions,
    private readonly fake: TaskFakeRunnerOptions,
  ) {
    this.codex = codexDelegateFor(options, process.env);
    this.done = this.run();
  }

  handle(): TaskRunnerHandle {
    return {
      sessionId: this.sessionReady,
      requestCancel: () => {
        this.cancelled = true;
        this.codex?.stop();
        this.cutSleep?.();
        this.poke();
      },
      sendMessage: (text) => {
        this.replies.push(text);
        this.poke();
      },
      finish: () => {
        this.finished = true;
        this.poke();
      },
      stop: async () => {
        this.stopped = true;
        this.codex?.stop();
        this.cutSleep?.();
        this.poke();
        await this.done.catch(() => undefined);
      },
      done: this.done,
    };
  }

  private poke(): void {
    const wake = this.wake;
    this.wake = undefined;
    wake?.();
  }

  /** Ends the current `wait` step at once: a stop or a cancel cuts it short, as they end a real session's work. */
  private cutSleep: (() => void) | undefined;

  private sleep(ms: number): Promise<void> {
    if (ms <= 0) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        if (this.cutSleep === done) this.cutSleep = undefined;
        resolve();
      };
      const timer = setTimeout(done, ms);
      if (this.stopped || this.cancelled) done();
      else this.cutSleep = done;
    });
  }

  private event(type: Parameters<typeof taskHookEvent>[1], fields: Parameters<typeof taskHookEvent>[2]): Promise<unknown> {
    return appendEvent(this.options.sessionsDir, taskHookEvent(this.session, type, fields));
  }

  /** One tool call as the real runner records it: `tool.pre`, the guard, the dialog, then `tool.post` or a denial. */
  private async call(tool: string, input: Record<string, unknown>, agent: { agentId: string; agentType: string } | undefined, act: () => Promise<void>): Promise<boolean> {
    this.calls += 1;
    // The model's answer that asked for the tool: one request (phase 13).
    this.options.io.emit({ kind: 'requests', count: 1 });
    const toolUseId = `toolu_fake_${this.calls}`;
    await this.event('tool.pre', { tool, toolUseId, target: workTarget(tool, input, this.options.worktree), ...agent });
    const deny = async (reason: string) => {
      this.options.io.emit({ kind: 'denial', toolName: tool, summary: tool, reason, toolUseId, ...agent });
      return false;
    };
    if (this.cancelled) return deny('The user cancelled this task.');
    const verdict = await evaluateTaskToolUse({ worktree: this.options.worktree, skills: this.options.skills, codex: this.codex !== undefined }, { tool_name: tool, tool_input: input, agent_id: agent?.agentId });
    if (verdict.verdict === 'deny') return deny(verdict.reason);
    if (verdict.verdict === 'ask') {
      const decision = await this.options.approvals.decide(toolUseId, { kind: verdict.kind, tool, key: verdict.key, display: describeCommand(verdict.key), ...(agent === undefined ? {} : { agentType: agent.agentType }) });
      await this.options.approvals.forget(toolUseId);
      if (decision === 'deny' || this.cancelled) return deny(this.cancelled ? 'The user cancelled this task.' : this.options.unattended === true ? UNATTENDED_DENIED : 'The user did not allow this.');
    }
    await act();
    await this.event('tool.post', { tool, toolUseId, ...agent });
    return true;
  }

  private target(file: string): string {
    return path.join(this.options.worktree, ...file.split('/'));
  }

  private async steps(steps: readonly TaskFakeStep[], agent?: { agentId: string; agentType: string }): Promise<'ok' | 'stop' | { error: string }> {
    for (const step of steps) {
      if (this.stopped || this.cancelled) return 'stop';
      await this.sleep(this.fake.stepMs ?? 0);
      switch (step.kind) {
        case 'write': {
          const file = this.target(step.file);
          await this.call('Write', { file_path: file, content: step.content }, agent, async () => {
            await mkdir(path.dirname(file), { recursive: true });
            await writeFile(file, step.content, 'utf8');
          });
          break;
        }
        case 'delete': {
          const file = this.target(step.file);
          await this.call('Bash', { command: `rm ${step.file}` }, agent, () => rm(file, { force: true }));
          break;
        }
        case 'writeOutside':
          await this.call('Write', { file_path: step.file, content: 'x' }, agent, async () => undefined);
          break;
        case 'shell':
          await this.call(step.tool ?? 'Bash', { command: step.command }, agent, async () => undefined);
          break;
        case 'web':
          await this.call('WebFetch', { url: step.url, prompt: 'Read it.' }, agent, async () => undefined);
          break;
        case 'question': {
          // A build's round (phase 9): refused as the real runner refuses it, and the round goes on.
          if (this.options.unattended === true) {
            this.options.io.emit({ kind: 'denial', toolName: 'AskUserQuestion', summary: 'AskUserQuestion', reason: UNATTENDED_QUESTION, ...agent });
            break;
          }
          const result: QuestionResult = await this.options.io.askQuestions({ questions: step.questions });
          if (result.decision === 'cancel') return 'stop';
          break;
        }
        case 'agent': {
          const agentId = `agent-${this.calls + 1}`;
          await this.event('subagent.start', { agentId, agentType: step.agentType });
          this.options.io.emit({ kind: 'agent', phase: 'started', agentType: step.agentType, agentId });
          const inner = await this.steps(
            (step.files ?? []).map((item) => ({ kind: 'write' as const, ...item })),
            { agentId, agentType: step.agentType },
          );
          await this.event('subagent.stop', { agentId, agentType: step.agentType });
          this.options.io.emit({ kind: 'agent', phase: 'stopped', agentType: step.agentType, agentId });
          if (inner !== 'ok') return inner;
          break;
        }
        case 'codex':
          await this.call(CODEX_TOOL_ID, { instruction: step.instruction }, agent, async () => {
            const result = await this.codex?.call(step.instruction);
            if (result !== undefined) step.results?.push(result);
          });
          break;
        case 'wait':
          await this.sleep(step.ms);
          break;
        case 'fail':
          return { error: step.error };
        case 'requests':
          this.options.io.emit({ kind: 'requests', count: step.count });
          break;
        case 'rateLimit':
          // The refused request counts, as Claude Code's own does (one per answer, one per retry).
          this.options.io.emit({ kind: 'requests', count: 1 });
          this.options.io.emit({ kind: 'rateLimited', text: step.text });
          return { error: `error_during_execution, is_error true, API status 429: ${step.text}` };
        case 'end': {
          this.summary = step.summary;
          // The answer that ended the turn: one request (phase 13).
          this.options.io.emit({ kind: 'requests', count: 1 });
          // A running total over the session's turns, as the SDK's result message gives it.
          this.turns += 1;
          const usage = step.usage ?? { input: FAKE_USAGE.input * this.turns, output: FAKE_USAGE.output * this.turns, cacheRead: FAKE_USAGE.cacheRead * this.turns, cacheCreation: FAKE_USAGE.cacheCreation * this.turns };
          this.options.io.emit({ kind: 'usage', usage });
          this.options.io.emit({ kind: 'status', status: 'turnEnded', message: step.summary });
          break;
        }
      }
    }
    return 'ok';
  }

  private async run(): Promise<TaskRunnerOutcome> {
    this.options.io.emit({ kind: 'status', status: 'starting' });
    // A reserve provider's round (phase 12) reads its key first, as the real runner does: a missing file fails the
    // round before any session. The key goes nowhere here.
    if (this.options.provider !== undefined) {
      try {
        await readProviderKey(this.options.provider);
      } catch (error) {
        this.options.io.emit({ kind: 'status', status: 'error' });
        return { kind: 'failed', error: error instanceof Error ? error.message : String(error) };
      }
    }
    await openTaskSession(this.options.sessionsDir, this.session, { taskId: this.options.taskId, project: this.options.project, round: this.options.round });
    this.opened();
    this.options.io.emit({ kind: 'status', status: 'running' });
    const round = this.fake.script?.(this.options.round, this.options.prompt, { ...(this.options.provider === undefined ? {} : { provider: this.options.provider.name }) }) ?? DEFAULT_ROUND(this.options.round);
    let outcome: TaskRunnerOutcome;
    let result = await this.steps(round.steps);
    for (;;) {
      if (typeof result === 'object') {
        outcome = { kind: 'failed', error: result.error };
        break;
      }
      if (result === 'stop' || this.stopped || this.cancelled) {
        outcome = { kind: 'stopped' };
        break;
      }
      // The turn ended: wait for a reply, `finish()` or a stop.
      while (!this.finished && !this.stopped && !this.cancelled && this.replies.length === 0) {
        await new Promise<void>((resolve) => (this.wake = resolve));
      }
      if (this.stopped || this.cancelled) {
        outcome = { kind: 'stopped' };
        break;
      }
      const reply = this.replies.shift();
      if (reply === undefined) {
        outcome = { kind: 'ended', ...(this.summary === undefined ? {} : { summary: this.summary }) };
        break;
      }
      this.options.io.emit({ kind: 'status', status: 'running' });
      result = await this.steps(round.onReply ?? [{ kind: 'end', summary: `Read your reply: ${reply}` }]);
    }
    this.codex?.stop();
    await this.codex?.settled();
    await closeTaskSession(this.options.sessionsDir, this.session, outcome.kind === 'ended' ? 'completed' : outcome.kind === 'failed' ? 'failed' : 'cancelled').catch(() => undefined);
    await this.options.approvals.clearRecords().catch(() => undefined);
    return outcome;
  }
}
