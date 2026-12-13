import { query as sdkQuery, type CanUseTool, type HookCallback, type Options, type PermissionResult, type Query, type SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { configFilePath, providerScrubOf, readConfig, resolveHome, type PathEnv } from '../config/index.js';
import { findClaudeExecutable } from '../creation/claudeBinary.js';
import { killProcessTree, spawnTracked, type TrackedSpawn } from '../creation/processTree.js';
import { cleanEnvironment, InputQueue, type QueryFn } from '../creation/sdkRunner.js';
import { BriefstackError, isBriefstackError } from '../errors.js';
import { appendEvent, type HookEventType } from '../events/index.js';
import { formatError } from '../i18n/errors.js';
import type { Lang } from '../i18n/index.js';
import { redactSecretLines } from '../validate/secrets.js';
import { evaluateTaskToolUse, type TaskGuardRules } from './guard.js';
import { writeTaskRulesSync } from './guardCommand.js';
import { createTaskToolsServer, type CodexDelegate } from '../codex/tool.js';
import { TASK_TOOLS_SERVER_NAME } from '../codex/toolNames.js';
import { claudeUsageOf, closeTaskSession, codexDelegateFor, openTaskSession, RATE_LIMIT_TEXT_MAX, rateLimitIn, requestsIn, taskHookEvent, UNATTENDED_DENIED, UNATTENDED_QUESTION, workTarget, type TaskRunner, type TaskRunnerHandle, type TaskRunnerOutcome, type TaskRunnerStartOptions } from './runner.js';
import { taskFlagSettings, taskTools, TASK_ENV } from './session.js';
import { FREE_WORKER_MAX_RETRIES, isAnthropicCredential, prepareProviderConfigDir, providerConfigDir, providerEnvironment, readProviderKey, scrubBlockedStart } from '../providers/env.js';
import { describeCommand, TaskApprovals, TASK_HOOK_TIMEOUT_S } from './shell.js';
import { hideSecrets, resultError, roundFailedError } from './roundFailure.js';
import { ClaudeProcessWatch } from '../creation/processWatch.js';

/**
 * The real task runner (BRIEF-phase-7 §3.2): one round of a task as an
 * Agent SDK session in the task's worktree, with the user's own Claude Code
 * and login. Explicit model and effort from the profile's `work` entry, the
 * same clean environment as a creation plus `TASK_ENV`, the closed tool
 * list, `auto` mode (never `bypassPermissions`), no background tasks, the
 * project's own `CLAUDE.md`, agents and skills from the worktree, and none
 * of its settings (the file is hidden there).
 *
 * Every tool call goes through the task guard in a `PreToolUse` callback
 * (and in the command hook Claude Code runs itself); shell commands and web
 * requests wait there for the user's decision, so no allow rule, mode or
 * classifier can skip the dialog. `canUseTool` gives the guard's answer
 * again and takes the user's answers to `AskUserQuestion`.
 */

const questionSchema = z.object({
  question: z.string().min(1),
  header: z.string().default(''),
  options: z.array(z.object({ label: z.string().min(1), description: z.string().default('') })).min(1),
  multiSelect: z.boolean().default(false),
});
const askInputSchema = z.object({ questions: z.array(questionSchema).min(1).max(4) });

const CANCELLED_MESSAGE = 'The user cancelled this task. Stop now.';
const MAX_SUMMARY = 4000;
const IDLE_AFTER_RESULT_MS = 15 * 60_000;

export interface TaskSdkRunnerDeps {
  pathEnv: PathEnv;
  lang?: Lang;
  /** Tests inject the SDK's `query`. */
  query?: QueryFn;
  /** Tests inject the lookup of the installed `claude`. */
  findExecutable?: () => string | undefined;
  /** Tests inject the process starter. */
  tracked?: () => TrackedSpawn;
  /** After a turn ends with nothing asked, how long without a reply before the round ends by itself. Default 15 minutes. */
  idleAfterResultMs?: number;
  /** The server's pid, for the command hook's "is anyone still deciding" check. Default this process. */
  serverPid?: number;
  /** Whether a reserve provider's round scrubs credentials from its commands (phase 12, step 43). Default: config.json's `providerSubprocessScrub`, on when unreadable. */
  providerScrub?: () => Promise<boolean>;
}

/** config.json's `providerSubprocessScrub`, read at a provider round's start; on when the file cannot be read. */
async function configuredProviderScrub(pathEnv: PathEnv): Promise<boolean> {
  return readConfig(configFilePath(pathEnv)).then(providerScrubOf, () => true);
}

/** The `query()` options of a task round. Exported for the tests. */
export function buildTaskQueryOptions(params: {
  options: TaskRunnerStartOptions;
  executable: string;
  env: Record<string, string | undefined>;
  hooks: NonNullable<Options['hooks']>;
  canUseTool: CanUseTool;
  abortController: AbortController;
  spawn: NonNullable<Options['spawnClaudeCodeProcess']>;
  /** Only the task's own server, when the round offers `delegate_to_codex`; none otherwise. */
  mcpServers?: NonNullable<Options['mcpServers']>;
}): Options {
  const { options } = params;
  // A reserve provider's round (phase 12; decisions.md, "Phase 12: H0", 3): auto mode needs a Claude model, so the
  // mode is `default` and every call that needs a permission reaches `canUseTool`, which answers with the task guard's
  // verdict and the build's exact list; the provider's model; no effort, which other models may not take.
  const provider = options.provider;
  return {
    cwd: options.worktree,
    // The project's CLAUDE.md, rules, agents and skills, from the worktree; its settings file is hidden there.
    settingSources: ['project'],
    pathToClaudeCodeExecutable: params.executable,
    permissionMode: provider === undefined ? 'auto' : 'default',
    model: provider === undefined ? options.model : provider.model,
    ...(provider === undefined ? { effort: options.effort } : {}),
    tools: taskTools(options.skills),
    // Only the project's own skills: Claude Code's bundled skills, built-in plugins and synced skills are hidden and refused.
    skills: [...options.skills],
    strictMcpConfig: true,
    mcpServers: params.mcpServers ?? {},
    additionalDirectories: [],
    env: params.env,
    hooks: params.hooks,
    canUseTool: params.canUseTool,
    abortController: params.abortController,
    spawnClaudeCodeProcess: params.spawn,
    settings: taskFlagSettings({ worktree: options.worktree, rulesFile: options.rulesFile, restrictions: options.restrictions }) as NonNullable<Options['settings']>,
  };
}

export class TaskSdkRunner implements TaskRunner {
  constructor(private readonly deps: TaskSdkRunnerDeps) {}

  start(options: TaskRunnerStartOptions): TaskRunnerHandle {
    return new TaskSdkRun(this.deps, options).handle();
  }
}

class TaskSdkRun {
  private claimed: string | undefined;
  private cancelled = false;
  private stopped = false;
  private afterResult = false;
  private requests = 0;
  private effortReported = false;
  private summary: string | undefined;
  /** For the reason of a round that ends with no result (phase 12, step 42). */
  private initSeen = false;
  private succeeded = false;
  private lastResultError: string | undefined;
  /** Claude Code's stderr and exit (steps 42 and 43): the SDK reads neither from a process it did not spawn. */
  private readonly process = new ClaudeProcessWatch();
  /** The provider's key, once read: taken out of every reason. */
  private secrets: string[] = [];
  /** On a reserve provider's round, whether it asked for the scrub (step 43); `undefined` on Claude. */
  private scrub: boolean | undefined;
  private readonly agents = new Map<string, string>();
  /** Tool calls the user allowed in the hook's dialog: `canUseTool` does not ask again. */
  private readonly decidedCalls = new Set<string>();
  private readonly input = new InputQueue();
  private readonly abort = new AbortController();
  private readonly tracked: TrackedSpawn;
  private readonly approvals: TaskApprovals;
  private readonly rules: TaskGuardRules;
  /** The round's Codex calls, when it offers `delegate_to_codex`. */
  private readonly codex: CodexDelegate | undefined;
  private query: Query | undefined;
  private idleTimer: NodeJS.Timeout | undefined;
  private resolveSession!: (id: string) => void;
  private rejectSession!: (error: unknown) => void;
  private readonly sessionPromise: Promise<string>;
  private readonly donePromise: Promise<TaskRunnerOutcome>;
  private eventChain: Promise<void> = Promise.resolve();
  private opened = false;
  /** The API message ids of the round's answers seen so far (phase 13). */
  private readonly requestIds = new Set<string>();

  constructor(
    private readonly deps: TaskSdkRunnerDeps,
    private readonly options: TaskRunnerStartOptions,
  ) {
    this.tracked = (deps.tracked ?? (() => spawnTracked((pid) => killProcessTree(pid))))();
    this.codex = codexDelegateFor(options, deps.pathEnv.env);
    this.rules = { worktree: options.worktree, skills: options.skills, codex: this.codex !== undefined };
    this.approvals = options.approvals;
    this.sessionPromise = new Promise<string>((resolve, reject) => {
      this.resolveSession = resolve;
      this.rejectSession = reject;
    });
    this.sessionPromise.catch(() => undefined);
    this.donePromise = this.run();
  }

  handle(): TaskRunnerHandle {
    return {
      sessionId: this.sessionPromise,
      requestCancel: () => {
        this.cancelled = true;
        this.writeRules();
        this.codex?.stop();
      },
      sendMessage: (text) => this.sendMessage(text),
      finish: () => this.close(),
      stop: () => this.stop(),
      done: this.donePromise,
    };
  }

  private writeRules(strict = false): void {
    try {
      writeTaskRulesSync(this.options.rulesFile, {
        v: 1,
        worktree: this.options.worktree,
        skills: [...this.options.skills],
        approvalsDir: this.options.approvalsDir,
        serverPid: this.deps.serverPid ?? process.pid,
        cancelled: this.cancelled,
        ...(this.claimed === undefined ? {} : { sessionIds: [this.claimed] }),
        ...(this.codex === undefined ? {} : { codex: true }),
      });
    } catch (error) {
      if (strict) throw error;
    }
  }

  private async run(): Promise<TaskRunnerOutcome> {
    try {
      // Before claude exists: the command-hook guard denies everything until its rules are there.
      this.writeRules(true);
      const executable = (this.deps.findExecutable ?? (() => findClaudeExecutable({ env: this.deps.pathEnv.env, platform: process.platform, homedir: this.deps.pathEnv.homedir })))();
      if (executable === undefined) throw new BriefstackError('creation.claudeNotFound', {});
      const home = resolveHome(this.deps.pathEnv);
      const clean = cleanEnvironment(this.deps.pathEnv.env, home);
      Object.assign(clean.env, TASK_ENV);
      // A reserve provider's round (phase 12): its key, read now, goes only into this round's environment, and the
      // user's own Anthropic credentials are named among what is not passed (names only; review of M4, 8).
      const provider = this.options.provider;
      const key = provider === undefined ? undefined : await readProviderKey(provider);
      if (key !== undefined) this.secrets = [key];
      if (provider !== undefined) this.scrub = await (this.deps.providerScrub ?? (() => configuredProviderScrub(this.deps.pathEnv)))();
      // Claude Code's own folder for a provider's round, with no sign-in: the plan's `/login` stays out of it (step 43).
      const configDir = providerConfigDir(home, this.deps.pathEnv.pathApi);
      if (provider !== undefined) await prepareProviderConfigDir(configDir);
      const env = provider === undefined || key === undefined ? clean.env : providerEnvironment(clean.env, provider, key, { scrub: this.scrub !== false, configDir, ...(this.options.freeWorker === true ? { maxRetries: FREE_WORKER_MAX_RETRIES } : {}) });
      const removed = provider === undefined ? clean.removed : [...clean.removed, ...Object.keys(clean.env).filter((name) => isAnthropicCredential(name))];
      this.options.io.emit({ kind: 'status', status: 'starting', ...(removed.length > 0 ? { message: `Not passed to Claude Code: ${removed.join(', ')}` } : {}) });

      const hooks: NonNullable<Options['hooks']> = {
        PreToolUse: [{ hooks: [this.taskGuardCallback()], timeout: TASK_HOOK_TIMEOUT_S }],
        PostToolUse: [{ hooks: [this.recordHook('tool.post')] }],
        PostToolUseFailure: [{ hooks: [this.recordHook('tool.failure')] }],
        SubagentStart: [{ hooks: [this.recordHook('subagent.start')] }],
        SubagentStop: [{ hooks: [this.recordHook('subagent.stop')] }],
        SessionEnd: [{ hooks: [this.recordHook('session.end')] }],
      };
      const queryOptions = buildTaskQueryOptions({
        options: this.options,
        executable,
        env,
        hooks,
        canUseTool: (toolName, input, extra) => this.canUseTool(toolName, input, extra.toolUseID, extra.agentID),
        abortController: this.abort,
        spawn: (spawnOptions) => this.process.watch(this.tracked.spawn(spawnOptions)),
        mcpServers: this.codex === undefined || this.options.codex === undefined ? {} : { [TASK_TOOLS_SERVER_NAME]: createTaskToolsServer(this.codex, this.options.codex) },
      });
      this.input.push({ type: 'user', message: { role: 'user', content: this.options.prompt }, parent_tool_use_id: null });
      this.query = (this.deps.query ?? (sdkQuery as QueryFn))({ prompt: this.input, options: queryOptions });
      for await (const message of this.query) {
        this.onMessage(message);
        if (this.stopped) break;
      }
      this.clearIdle();
      if (this.stopped) return { kind: 'stopped' };
      // A round whose every turn ended in an error (the API refused, say) has nothing to review: it failed, and says why.
      if (!this.cancelled && !this.succeeded && this.lastResultError !== undefined) {
        this.options.io.emit({ kind: 'status', status: 'error' });
        return { kind: 'failed', error: this.text(this.reason({ result: this.lastResultError })) };
      }
      return { kind: 'ended', ...(this.summary === undefined ? {} : { summary: this.summary }) };
    } catch (error) {
      this.clearIdle();
      this.rejectSession(error);
      if (this.stopped) return { kind: 'stopped' };
      this.options.io.emit({ kind: 'status', status: 'error' });
      // briefstack's own errors (no `claude`, an unreadable key) came before any process: their text says it all.
      if (isBriefstackError(error)) return { kind: 'failed', error: this.text(error) };
      await this.process.settled();
      const reason = this.reason({ message: error instanceof Error ? error.message : String(error), ...(this.lastResultError === undefined ? {} : { result: this.lastResultError }) });
      return { kind: 'failed', error: this.text(reason) };
    } finally {
      // A Codex call still running ends with the session, and is recorded before the round's end is.
      this.codex?.stop();
      await this.codex?.settled();
      await this.tracked.killTree().catch(() => undefined);
      await this.approvals.clearRecords().catch(() => undefined);
      await this.eventChain;
      if (this.claimed !== undefined && this.opened) {
        await closeTaskSession(this.options.sessionsDir, this.claimed, this.cancelled ? 'cancelled' : this.afterResult || this.summary !== undefined ? 'completed' : 'failed').catch(() => undefined);
      }
    }
  }

  /** Why the round failed; on a provider with the scrub on, it names the option when the scrub is what stopped Claude Code (step 43). */
  private reason(params: { message?: string; result?: string }) {
    const stderr = this.process.stderr.value();
    return roundFailedError({
      ...params,
      init: this.initSeen,
      stderr,
      secrets: this.secrets,
      ...(this.process.exit === undefined ? {} : { exit: this.process.exit }),
      ...(this.scrub === true && !this.initSeen && scrubBlockedStart(stderr) ? { scrubOption: true } : {}),
    });
  }

  private text(error: unknown): string {
    if (isBriefstackError(error)) return formatError(error, this.deps.lang ?? 'en');
    return error instanceof Error ? error.message : String(error);
  }

  private claim(id: string): void {
    if (this.claimed !== undefined) return;
    this.claimed = id;
    this.writeRules();
    this.opened = true;
    // The id goes out once the folder is open, so the manager's own lines come after `session.started`.
    this.record(() =>
      openTaskSession(this.options.sessionsDir, id, { taskId: this.options.taskId, project: this.options.project, round: this.options.round }).finally(() => this.resolveSession(id)),
    );
  }

  /** Session-folder writes, one after another, never failing the run. */
  private record(write: () => Promise<unknown>): void {
    this.eventChain = this.eventChain.then(write).then(
      () => undefined,
      () => undefined,
    );
  }

  private isOwn(sessionId: string): boolean {
    if (this.claimed === undefined) this.claim(sessionId);
    return this.claimed === sessionId;
  }

  /** The guard, the user's dialog for shell and web, the panel's `tool.pre` line and the applied effort. */
  private taskGuardCallback(): HookCallback {
    return async (hook) => {
      if (hook.hook_event_name !== 'PreToolUse') return {};
      const deny = (reason: string) => ({ hookSpecificOutput: { hookEventName: 'PreToolUse' as const, permissionDecision: 'deny' as const, permissionDecisionReason: reason } });
      if (!this.isOwn(hook.session_id)) return deny('Not this task\'s session.');
      const agentId = hook.agent_id !== undefined && hook.agent_id !== '' ? hook.agent_id : undefined;
      const agentType = hook.agent_type !== undefined && hook.agent_type !== '' ? hook.agent_type : undefined;
      const level = (hook as { effort?: { level?: unknown } }).effort?.level;
      if (!this.effortReported && typeof level === 'string' && level !== '') {
        this.effortReported = true;
        this.options.io.emit({ kind: 'effort', level, requested: this.options.effort });
      }
      const session = hook.session_id;
      this.record(() =>
        appendEvent(
          this.options.sessionsDir,
          taskHookEvent(session, 'tool.pre', { agentId, agentType, tool: hook.tool_name, toolUseId: hook.tool_use_id, target: workTarget(hook.tool_name, hook.tool_input, this.options.worktree), effort: typeof level === 'string' ? level : undefined }),
        ),
      );
      const refuse = (reason: string) => {
        this.options.io.emit({ kind: 'denial', toolName: hook.tool_name, summary: hook.tool_name, reason, ...(agentType === undefined ? {} : { agentType }), ...(agentId === undefined ? {} : { agentId }), ...(hook.tool_use_id === '' ? {} : { toolUseId: hook.tool_use_id }) });
        return deny(reason);
      };
      if (this.cancelled) return refuse(CANCELLED_MESSAGE);
      const verdict = await evaluateTaskToolUse(this.rules, { tool_name: hook.tool_name, tool_input: hook.tool_input, agent_id: agentId }, this.deps.pathEnv);
      if (verdict.verdict === 'deny') return refuse(verdict.reason);
      if (verdict.verdict === 'ask') {
        const decision = await this.whileAsking(() =>
          this.approvals.decide(hook.tool_use_id, {
            kind: verdict.kind,
            tool: hook.tool_name,
            key: verdict.key,
            display: describeCommand(verdict.key),
            ...(agentType === undefined ? {} : { agentType }),
          }),
        );
        if (decision === 'deny' || this.cancelled) return refuse(this.cancelled ? CANCELLED_MESSAGE : this.notAllowed());
        this.decidedCalls.add(hook.tool_use_id);
      }
      return { hookSpecificOutput: { hookEventName: 'PreToolUse' as const, permissionDecision: 'allow' as const, permissionDecisionReason: verdict.reason } };
    };
  }

  /** Panel lines for what happened after a call, and subagents. The approval record of a finished call is removed. */
  private recordHook(type: HookEventType): HookCallback {
    return async (hook) => {
      if (!this.isOwn(hook.session_id)) return {};
      const fields = hook as { agent_id?: string; agent_type?: string; tool_name?: string; tool_use_id?: string; reason?: string };
      if (type === 'subagent.start' && fields.agent_id !== undefined && fields.agent_type !== undefined) {
        this.agents.set(fields.agent_id, fields.agent_type);
        this.options.io.emit({ kind: 'agent', phase: 'started', agentType: fields.agent_type, agentId: fields.agent_id });
      }
      if (type === 'subagent.stop' && fields.agent_id !== undefined) {
        this.options.io.emit({ kind: 'agent', phase: 'stopped', agentType: fields.agent_type ?? this.agents.get(fields.agent_id) ?? 'agent', agentId: fields.agent_id });
      }
      if (type === 'tool.post' || type === 'tool.failure') await this.approvals.forget(fields.tool_use_id);
      const session = hook.session_id;
      this.record(() =>
        appendEvent(
          this.options.sessionsDir,
          taskHookEvent(session, type, { agentId: fields.agent_id, agentType: fields.agent_type, tool: fields.tool_name, toolUseId: fields.tool_use_id, reason: fields.reason }),
        ),
      );
      return {};
    };
  }

  private onMessage(message: SDKMessage): void {
    this.armIdle();
    // Requests to the round's model (phase 13): counted for a free worker's daily budget, a lower bound.
    const requests = requestsIn(message, this.requestIds);
    if (requests > 0) this.options.io.emit({ kind: 'requests', count: requests });
    // The model's rate limit once Claude Code's retries ran out (phase 13, M4): before the result ends the round, so the
    // round's record has it when the build reads why it failed. Its text with the provider's key and secret lines hidden.
    const limited = rateLimitIn(message);
    if (limited !== undefined) this.options.io.emit({ kind: 'rateLimited', text: hideSecrets(limited, this.secrets).slice(0, RATE_LIMIT_TEXT_MAX) });
    if (message.type === 'system' && message.subtype === 'init') {
      this.initSeen = true;
      this.isOwn(message.session_id);
      this.options.io.emit({ kind: 'status', status: 'running' });
      return;
    }
    if (message.type === 'result') {
      this.afterResult = true;
      // A turn that ended in an error (phase 12, step 42): why, kept for the round's reason and shown as the turn's end.
      const failed = resultError(message, this.secrets);
      if (failed === undefined) this.succeeded = true;
      this.lastResultError = failed;
      const last = failed === undefined && 'result' in message && typeof message.result === 'string' ? redactSecretLines(message.result.trim()).slice(0, MAX_SUMMARY) : '';
      if (last !== '') this.summary = last;
      // Claude's tokens so far (phase 9, step 33): before the turn's end, which may end a build's round.
      const usage = claudeUsageOf(message);
      if (usage !== undefined) this.options.io.emit({ kind: 'usage', usage });
      const shown = failed ?? last;
      this.options.io.emit({ kind: 'status', status: 'turnEnded', ...(shown === '' ? {} : { message: shown }) });
      this.armIdle();
    }
  }

  /** After a turn, nothing for a long time ends the round as if the user had finished it. Never while the user is asked something. */
  private armIdle(): void {
    this.clearIdle();
    if (!this.afterResult || this.stopped || this.requests > 0) return;
    this.idleTimer = setTimeout(() => this.close(), this.deps.idleAfterResultMs ?? IDLE_AFTER_RESULT_MS);
    this.idleTimer.unref();
  }

  private clearIdle(): void {
    if (this.idleTimer !== undefined) clearTimeout(this.idleTimer);
    this.idleTimer = undefined;
  }

  private async whileAsking<T>(request: () => Promise<T>): Promise<T> {
    this.requests += 1;
    this.clearIdle();
    try {
      return await request();
    } finally {
      this.requests -= 1;
      this.armIdle();
    }
  }

  private sendMessage(text: string): void {
    if (this.stopped) return;
    this.afterResult = false;
    this.clearIdle();
    this.input.push({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null });
  }

  /** The round is over: the input ends and the session closes after its turn. */
  private close(): void {
    this.clearIdle();
    this.input.close();
    try {
      this.query?.close();
    } catch {
      // Already closed.
    }
  }

  private async stop(): Promise<void> {
    this.stopped = true;
    this.codex?.stop();
    this.close();
    await this.tracked.killTree().catch(() => undefined);
    await this.donePromise.catch(() => undefined);
  }

  /** What the session reads when a command or request is denied: in a build nobody was asked (phase 9). */
  private notAllowed(): string {
    return this.options.unattended === true ? UNATTENDED_DENIED : 'The user did not allow this.';
  }

  private async canUseTool(toolName: string, input: Record<string, unknown>, toolUseId: string | undefined, agentID: string | undefined): Promise<PermissionResult> {
    if (this.cancelled) return { behavior: 'deny', message: CANCELLED_MESSAGE };
    // A build's round (phase 9): nobody can answer, so the question is refused, never asked.
    if (toolName === 'AskUserQuestion' && this.options.unattended === true) {
      // Recorded as the fake runner records it: a `tool.denied` line for the panel (review of M2, I2).
      const agentType = agentID === undefined ? undefined : this.agents.get(agentID);
      this.options.io.emit({ kind: 'denial', toolName, summary: toolName, reason: UNATTENDED_QUESTION, ...(agentType === undefined ? {} : { agentType }), ...(agentID === undefined ? {} : { agentId: agentID }), ...(toolUseId === undefined ? {} : { toolUseId }) });
      return { behavior: 'deny', message: UNATTENDED_QUESTION };
    }
    if (toolName === 'AskUserQuestion') {
      const parsed = askInputSchema.safeParse(input);
      if (!parsed.success) return { behavior: 'deny', message: 'The questions were not in the expected shape.' };
      const result = await this.whileAsking(() => this.options.io.askQuestions({ questions: parsed.data.questions }));
      if (result.decision === 'cancel') return { behavior: 'deny', message: CANCELLED_MESSAGE };
      return { behavior: 'allow', updatedInput: { ...input, answers: result.answers } };
    }
    const verdict = await evaluateTaskToolUse(this.rules, { tool_name: toolName, tool_input: input, agent_id: agentID }, this.deps.pathEnv);
    if (verdict.verdict === 'allow') return { behavior: 'allow', updatedInput: input };
    if (verdict.verdict === 'deny') return { behavior: 'deny', message: verdict.reason };
    // A shell command or web request reaches here only after the hook (a project ask rule, say): the user already decided this very call.
    if ((toolUseId !== undefined && this.decidedCalls.has(toolUseId)) || this.approvals.allowedForTask(toolName, verdict.key)) return { behavior: 'allow', updatedInput: input };
    const decision = await this.whileAsking(() =>
      this.approvals.decide(toolUseId, { kind: verdict.kind, tool: toolName, key: verdict.key, ...(agentID === undefined ? {} : { agentType: this.agents.get(agentID) ?? 'agent' }) }),
    );
    return decision === 'allow' ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: this.notAllowed() };
  }
}
