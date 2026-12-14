import { z } from 'zod';
import { isApprovedCommand } from '../builds/commands.js';
import { integrationHead, landOnIntegration, moveIntegration, prepareJoin } from '../builds/git.js';
import type { CodexSession } from '../codex/tool.js';
import { CODEX_TOOL_ID } from '../codex/toolNames.js';
import { DEFAULT_MAX_ACTIVE_CREATIONS } from '../config/limits.js';
import { systemPathEnv, type PathEnv } from '../config/paths.js';
import type { QuestionRequest, QuestionResult } from '../creation/types.js';
import { BriefstackError, isBriefstackError } from '../errors.js';
import { appendEvent, readEvents, runnerEvent, sessionEventsFile, type RunnerLineFields, type SessionEvent } from '../events/index.js';
import { formatError } from '../i18n/errors.js';
import type { Lang } from '../i18n/index.js';
import type { Effort } from '../models.js';
import { hideAbsolutePaths, projectEvent } from '../panel/project.js';
import { settlesWithin } from '../timeLimit.js';
import { redactSecretLines } from '../validate/secrets.js';
import { applyTask, discardTask, revertTask, type ApplyDeps } from './apply.js';
import type { TaskChecks } from './checks.js';
import { allFiles, branchHead, commitRound, createDetachedWorktree, createTaskWorktree, headOf, isTaskWorktree, removeDetachedWorktree, removeTaskWorktree, restoreToHead } from './git.js';
import { proposalDiff, type ProposalDiff } from './proposal.js';
import { checkTaskPreconditions } from './preconditions.js';
import { RATE_LIMIT_TEXT_MAX, roundPrompt, UNATTENDED_DENIED, type TaskRunner, type TaskRunnerEvent, type TaskRunnerHandle, type TaskRunnerOutcome } from './runner.js';
import { inspectProject, projectRestrictions, type ProjectInspection } from './session.js';
import { TaskApprovals, TASK_DIALOG_TIMEOUT_MS, type ApprovalRequest, type CommandFeature, type ShellAnswer } from './shell.js';
import { newTaskId, type TaskStore } from './store.js';
import { branchOf, buildBranchOf, isActiveTask, type CheckResult, type TaskCodexCall, type TaskRecord, type TaskState, type TaskValidation } from './types.js';
import path from 'node:path';
import type { ReserveProvider } from '../providers/config.js';

/**
 * A round a build runs (phase 9; decisions.md, "Phase 9: H0", 3): nobody is
 * asked anything. A shell command runs only when it is on the build's exact
 * list (`isApprovedCommand`); every other command and web request is denied
 * without a dialog and handed to `onDenied`; a question is refused by the
 * runner; the turn's end ends the round.
 */
export interface UnattendedRound {
  /** The exact commands the user approved at the build's start. */
  commands: readonly string[];
  /** The round's whole first message, written by the build. */
  prompt: string;
  /** Each command or address the round denied, as the dialog would have shown it (redacted). */
  onDenied(entry: { tool: string; text: string }): void;
  /** The reserve provider the round runs on (phase 12); absent: Claude, as always. */
  provider?: ReserveProvider;
  /** More requests the round sent to its model (phase 13), as they come: a free worker's daily counter. */
  onRequests?(count: number): void;
  /** A free worker's round (phase 13, M4): `provider` is a fixed slot, Claude Code retries less. */
  freeWorker?: boolean;
}

/** Where a build's task starts (phase 9). */
export interface BuildTaskInput {
  build: { id: string; n: number };
  /** The integration branch and its head now. */
  base: { branch: string; commit: string };
  description: string;
  round: UnattendedRound;
}

/**
 * What joining a build's card gave (phase 11): applied (`merged` when it
 * was combined onto a head that moved, with the checks run on the joined
 * commit), a textual conflict, checks failing on the joined commit, the
 * head moved again before the compare and swap, nothing new to add, a stop
 * or a cancel during the checks, or a failure of their worktree.
 */
export type BuildJoin =
  | { kind: 'applied'; merged: boolean; onto: string; task: TaskView; checks?: CheckResult[] }
  | { kind: 'conflict'; onto: string; files: string[] }
  | { kind: 'checksFailed'; onto: string; checks: CheckResult[] }
  | { kind: 'moved' }
  | { kind: 'empty'; onto: string }
  | { kind: 'aborted' }
  | { kind: 'failed'; message: string };

const firstLineOf = (text: string): string => redactSecretLines(text.trim().split(/\r?\n/, 1)[0] ?? '').trim();
const clipTo = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max - 1)}…`);

/**
 * Tasks in existing projects (BRIEF-phase-7): their start, their rounds and
 * what the user is asked during them. Each round is one runner session in
 * the task's worktree; when it ends, the server commits its changes on the
 * task's branch and runs what comes after a round (`afterRound`: the diff's
 * validations), and the task waits on its proposal page. The declared
 * checks run only from there, when the user asks (`runChecks`).
 */

export type TaskPendingKind = 'approval' | 'question';

/** A shell command or web request as the dialog shows it: never the raw command when part of it looks like a secret. */
export interface ApprovalPayload {
  kind: 'shell' | 'web';
  tool: string;
  text: string;
  redacted: boolean;
  features: CommandFeature[];
  compound: boolean;
  runsGit: boolean;
  agentType?: string;
}

export type TaskPending = { id: string; kind: 'approval'; payload: ApprovalPayload } | { id: string; kind: 'question'; payload: QuestionRequest };

/** What the API and the pages get of a task: the record, plus what only the server knows live. */
export interface TaskView extends TaskRecord {
  /** The request the user is asked now; others wait behind it. */
  pending?: TaskPending;
  /** The round's turn ended with nothing asked: a reply starts another turn, "finish" ends the round. */
  awaitingReply?: { lastMessage: string; at: string };
  cancelling?: true;
  /** Paths that were uncommitted in the project folder when the task started: not in the task. */
  uncommitted?: string[];
  /** Agents Claude Code would refuse, and imports that do not load in a task (warnings, BRIEF §3.2). */
  warnings?: { agentsWithoutTools: string[]; externalImports: { file: string; target: string }[] };
  /** How many exact commands, addresses and queries the user allowed for the rest of the task. */
  allowedForTask?: number;
  /**
   * A `delegate_to_codex` call of the running round has started and not
   * ended (phase 8): read from the round's own `tool.pre` line with no
   * `tool.post`, `tool.failure` or `tool.denied` for the same call yet.
   */
  codexWorking?: true;
}

/** One item of a task's live stream, as creations stream theirs (`flow`, `hook`, `runner` carry `events.jsonl` lines). */
export interface TaskStreamEvent {
  seq: number;
  ts: string;
  /** The round the item belongs to. */
  round: number;
  kind: 'flow' | 'hook' | 'runner' | 'status' | 'approval' | 'question' | 'denied';
  data: unknown;
}

/** What comes after a round's commit: nothing that runs project code (the declared checks wait for `runChecks`). */
export interface AfterRoundResult {
  validations: TaskValidation[];
  /** The commit the validations read. */
  head?: string;
}

export interface TaskManagerOptions {
  runner: TaskRunner;
  store: TaskStore;
  sessionsDir: string;
  /** The library and the repo, read at each start (Settings can move the library). */
  locations: () => Promise<{ libraryDir: string; repoDir: string }>;
  lang: () => Lang | Promise<Lang>;
  /** The active usage profile's name and `work` entry. */
  profile: () => Promise<{ name: string; model: string; effort: Effort }>;
  /** The creations side of the shared limit and of the folder rule. */
  creations?: { activeIds(): readonly string[]; folderHolder(dir: string): string | undefined | Promise<string | undefined> };
  /** The shared limit (config `maxActiveCreations`). Default 2. */
  maxActive?: () => number | Promise<number>;
  /** Runs after each round that ended: the validations of the diff (M5). Without it, none. */
  afterRound?: (task: TaskRecord, worktree: string) => Promise<AfterRoundResult>;
  /** The project's confirmed checks, run only by `runChecks`, when the user asks on the proposal page. Without it, none. */
  checks?: TaskChecks;
  /**
   * Read when each round starts (phase 8): what the round needs to offer
   * `delegate_to_codex`, or `undefined` when Settings leaves it off or its
   * last check did not pass. Without it, no round offers the tool.
   */
  codex?: () => Promise<Omit<CodexSession, 'outDir'> | undefined>;
  /** The open build on a project, if any (phase 9): it holds the project, so no ordinary task starts there. */
  buildOn?: (project: string) => string | undefined | Promise<string | undefined>;
  /**
   * Whether a build's loop is driving this task now (phase 9): its round,
   * its checks or its apply. The user's own actions on it (approve, discard,
   * ask for changes, run or cancel checks, answer, reply, finish) are then
   * refused (`task.heldByBuild`); a cancel is not. Only a build's task can be.
   */
  buildDrives?: (taskId: string) => boolean;
  /**
   * Phase 13, M5: before the user approves a build's task by hand, the build
   * may refuse it by throwing: a free worker's change passes the fixed filter
   * there too (review of step 47, part 3, I1).
   */
  buildApproval?: (task: TaskRecord) => Promise<void>;
  pathEnv?: PathEnv;
  now?: () => Date;
  /** How often `events.jsonl` is read. Default 300 ms. */
  pollMs?: number;
  /** A dialog not answered for this long is a deny. Default `TASK_DIALOG_TIMEOUT_MS`. */
  dialogTimeoutMs?: number;
  /** How long `shutdown()` waits for checks it ended to settle. Default 15 s, as creations. */
  shutdownTimeoutMs?: number;
}

interface Subscriber {
  listener: (event: TaskStreamEvent) => void;
  onEnd: () => void;
}

interface QueuedRequest {
  pending: TaskPending;
  resolve: (value: unknown) => void;
  timer?: NodeJS.Timeout;
}

interface Live {
  record: TaskRecord;
  approvals: TaskApprovals;
  handle?: TaskRunnerHandle;
  queue: QueuedRequest[];
  nextPending: number;
  awaitingReply?: { lastMessage: string; at: string };
  cancelling: boolean;
  uncommitted: string[];
  inspection?: ProjectInspection;
  buffer: TaskStreamEvent[];
  subscribers: Set<Subscriber>;
  sessionId?: string;
  consumed: number;
  pollTimer?: NodeJS.Timeout | undefined;
  pollChain: Promise<void>;
  writeChain: Promise<void>;
  /** Settles once the last round's end was recorded. */
  roundEnded: Promise<void>;
  /** Settles once the checks the user last asked for were recorded (or abandoned by a server stop). */
  checksDone: Promise<void>;
  /** Aborts the checks running now: a server stop ends their process tree. */
  checksAbort?: AbortController | undefined;
  /** Set while a round a build runs is at work (phase 9): nobody is asked. */
  unattended?: UnattendedRound | undefined;
}

const questionAnswerSchema = z.record(z.string(), z.string().trim().min(1));
const approvalAnswerSchema = z.enum(['once', 'task', 'deny']);

const issuesOf = (error: z.ZodError): string[] => error.issues.map((issue) => (issue.path.length > 0 ? `${issue.path.join('.')}: ${issue.message}` : issue.message));

const MAX_DESCRIPTION = 20_000;

export class TaskManager {
  private readonly live = new Map<string, Live>();
  /** Per task id, the end of the actions queued on it (`act`). */
  private readonly acting = new Map<string, Promise<void>>();
  private readonly options: TaskManagerOptions;
  private readonly now: () => Date;
  private readonly pathEnv: PathEnv;
  private starting: Promise<unknown> = Promise.resolve();
  /** Set when `shutdown()` begins: from then on nothing new starts (R1). */
  private stopping = false;

  constructor(options: TaskManagerOptions) {
    this.options = options;
    this.now = options.now ?? (() => new Date());
    this.pathEnv = options.pathEnv ?? systemPathEnv();
  }

  // ---- public API ------------------------------------------------------------------------------

  /** Tasks with a session or checks running now: they count against the shared limit. */
  activeIds(): string[] {
    return [...this.live.values()].filter((l) => isActiveTask(l.record.state)).map((l) => l.record.id);
  }

  async limit(): Promise<number> {
    return (await this.options.maxActive?.()) ?? DEFAULT_MAX_ACTIVE_CREATIONS;
  }

  /** Every task, newest first: the live ones as the server knows them, the rest from their records. */
  async list(): Promise<TaskView[]> {
    const stored = await this.options.store.list();
    return stored.map((record) => {
      const l = this.live.get(record.id);
      return l === undefined ? structuredClone(record) : this.view(l);
    });
  }

  async get(id: string): Promise<TaskView> {
    const l = this.live.get(id);
    if (l !== undefined) return this.view(l);
    const record = await this.options.store.load(id);
    if (record === undefined) throw new BriefstackError('task.notFound', { id });
    return record;
  }

  /**
   * Starts a task: the preconditions (BRIEF §3.1), the worktree from the
   * default branch's last commit, the project's definitions checked, then
   * the first round. Starts run one at a time, so the limit and the "one
   * task per project" rule cannot be passed twice at once.
   */
  start(project: string, description: string): Promise<TaskView> {
    if (this.stopping) return Promise.reject(new BriefstackError('task.stopping', {}));
    const text = description.trim();
    const run = this.starting.then(() => this.startNow(project, text));
    this.starting = run.catch(() => undefined);
    return run;
  }

  /**
   * Starts a build's task (phase 9): the same preconditions, worktree and
   * checks of the project's definitions as `start`, but the worktree starts
   * at the build's integration head, the build's own open tasks do not take
   * the project, and the first round is unattended.
   */
  startForBuild(project: string, input: BuildTaskInput): Promise<TaskView> {
    if (this.stopping) return Promise.reject(new BriefstackError('task.stopping', {}));
    const text = input.description.trim();
    const run = this.starting.then(() => this.startNow(project, text, input));
    this.starting = run.catch(() => undefined);
    return run;
  }

  /** Waits until the task's current round ended and its end is recorded (phase 9: the build waits for its rounds). */
  async roundSettled(id: string): Promise<TaskView> {
    const l = this.live.get(id);
    if (l === undefined) return this.get(id);
    await l.roundEnded;
    return this.view(l);
  }

  /** Another unattended round on a build's task: a fix round with the failing checks (phase 9). */
  async newBuildRound(id: string, changes: string, round: UnattendedRound): Promise<TaskView> {
    return this.act(id, async (record) => {
      this.refuseWhileStopping();
      if (record.build === undefined) throw new BriefstackError('task.notInBuild', { id });
      if (record.state !== 'proposal') throw new BriefstackError('task.wrongState', { id, state: record.state });
      const l = this.live.get(id) ?? this.adopt(record);
      // A command the user allowed "for the rest of the task" in a round with dialogs would run in a build's round without
      // being on its list (`TaskApprovals.decide` asks nobody about it): such a task gets no more build rounds (review of M2, I4).
      if (l.approvals.size > 0) throw new BriefstackError('build.attendedTask', { id });
      const limit = await this.limit();
      const active = [...this.activeIds(), ...(this.options.creations?.activeIds() ?? [])];
      if (active.length >= limit) throw new BriefstackError('task.limit', { limit, active });
      await this.startRound(l, changes.trim(), round);
      return this.view(l);
    });
  }

  /**
   * Runs a build's checks on the commit the round's end reviewed, right
   * after the round, on the consent the user gave at the build's start
   * (phase 9; decisions.md, "Phase 9: H0", 4). Only a build's task: any
   * other is refused (`task.notInBuild`), so an ordinary task's checks still
   * run only when the user asks on its proposal page (S8). Same runner,
   * environment, time limit and clean-up as `runChecks`. Resolves once they
   * ended and their results are recorded.
   */
  async runBuildChecks(id: string, commands: readonly string[]): Promise<TaskView> {
    const started = await this.act(id, async (record) => {
      this.refuseWhileStopping();
      if (record.build === undefined) throw new BriefstackError('task.notInBuild', { id });
      if (record.state !== 'proposal' || record.reviewed === undefined) throw new BriefstackError('task.wrongState', { id, state: record.state });
      if (commands.length === 0) return false;
      const l = this.live.get(id) ?? this.adopt(record);
      const limit = await this.limit();
      const active = [...this.activeIds(), ...(this.options.creations?.activeIds() ?? [])];
      if (active.length >= limit) throw new BriefstackError('task.limit', { limit, active });
      this.refuseWhileStopping();
      l.record.state = 'checking';
      delete l.record.checks;
      delete l.record.error;
      l.record.updatedAt = this.now().toISOString();
      await this.options.store.save(l.record);
      this.pushStatus(l);
      l.checksDone = this.checkNow(l, l.record.reviewed as string, [...commands]).catch(() => undefined);
      return true;
    });
    const l = this.live.get(id);
    if (started && l !== undefined) await l.checksDone;
    return this.get(id);
  }

  /** Whether checks run now on the task (phase 9: a build's cancel ends them). */
  checksRunning(id: string): boolean {
    return this.live.get(id)?.checksAbort !== undefined;
  }

  /** Ends the checks running now on a build's task, as a server stop does (phase 9: the build was cancelled). Nothing is recorded. */
  async abortBuildChecks(id: string): Promise<void> {
    const l = this.live.get(id);
    if (l === undefined || l.record.build === undefined) return;
    l.checksAbort?.abort();
    await settlesWithin(l.checksDone, this.options.shutdownTimeoutMs ?? 15_000);
    await this.act(id, async () => {
      if (this.stopping || l.record.state !== 'checking') return;
      const next = await this.backToProposal(l.record);
      await this.options.store.save(next);
      l.record = next;
      this.pushStatus(l);
    });
  }

  /**
   * Joins a build's card onto the integration branch (phase 11;
   * BRIEF-phase-11 §2, 9; decisions.md, "Phase 11: H0", 2 and 3), on the
   * rules the build already read. When the branch's head is still where the
   * task started, this is phase 9's apply. Otherwise the task's change is
   * combined onto the head with `merge-tree`: a textual conflict is
   * answered, not applied; else the joined commit is made, the build's
   * checks run on it in a temporary worktree (the task is `checking`
   * meanwhile, so it counts in the shared limit, and a cancel or a stop
   * ends them), and the branch moves onto that same commit only if its head
   * did not move again. Only a build's task (`task.notInBuild`); no route
   * calls it, so S8 for ordinary tasks is untouched.
   */
  async joinForBuild(id: string, commands: readonly string[]): Promise<BuildJoin> {
    const first = await this.act(id, async (record): Promise<BuildJoin | { kind: 'check'; run: Promise<CheckResult[] | undefined>; commit: string; onto: string; signal: AbortSignal }> => {
      this.refuseWhileStopping();
      const build = record.build;
      if (build === undefined) throw new BriefstackError('task.notInBuild', { id });
      if (record.state !== 'proposal' || record.reviewed === undefined) throw new BriefstackError('task.wrongState', { id, state: record.state });
      const blocking = (record.validations ?? []).filter((item) => item.level === 'error');
      if (blocking.length > 0) throw new BriefstackError('task.blocked', { id, files: blocking.map((item) => item.file) });
      const branch = buildBranchOf(build.id);
      const onto = await integrationHead(record.projectDir, branch);
      if (onto === undefined) throw new BriefstackError('build.branchMoved', { branch });
      // Where the task started: phase 9's apply, the task's own tree.
      // The head read here is the one it lands on: one that moved since is never combined unchecked (review of M2, I2).
      if (onto === record.baseCommit) {
        try {
          return { kind: 'applied', merged: false, onto, task: await this.update(await this.applyToBuild(record, onto)) };
        } catch (error) {
          if (isBriefstackError(error) && error.code === 'build.branchMoved') return { kind: 'moved' };
          throw error;
        }
      }
      const taskHead = await branchHead(record.projectDir, record.branch);
      if (taskHead !== record.reviewed) throw new BriefstackError('task.branchChanged', { id });
      if (taskHead === record.baseCommit) throw new BriefstackError('task.noChanges', { id });
      const prepared = await prepareJoin(record.projectDir, { from: record.baseCommit, onto, to: taskHead, message: this.buildCommitMessage(record) });
      if (prepared.kind === 'conflict') return { kind: 'conflict', onto, files: prepared.files };
      if (prepared.kind === 'empty') return { kind: 'empty', onto };
      if (commands.length === 0) return this.landJoin(record, prepared.commit, onto, undefined);
      const l = this.live.get(id) ?? this.adopt(record);
      const limit = await this.limit();
      const active = [...this.activeIds(), ...(this.options.creations?.activeIds() ?? [])];
      if (active.length >= limit) throw new BriefstackError('task.limit', { limit, active });
      this.refuseWhileStopping();
      l.record.state = 'checking';
      delete l.record.error;
      l.record.updatedAt = this.now().toISOString();
      await this.options.store.save(l.record);
      this.pushStatus(l);
      this.refuseWhileStopping();
      const abort = new AbortController();
      l.checksAbort = abort;
      const run = this.joinChecks(l.record, prepared.commit, commands, abort.signal).finally(() => {
        if (l.checksAbort === abort) l.checksAbort = undefined;
      });
      l.checksDone = run.then(
        () => undefined,
        () => undefined,
      );
      return { kind: 'check', run, commit: prepared.commit, onto, signal: abort.signal };
    });
    if (first.kind !== 'check') return first;
    let results: CheckResult[] | undefined;
    let failure: unknown;
    try {
      results = await first.run;
    } catch (error) {
      failure = error;
    }
    return this.act(id, async (record): Promise<BuildJoin> => {
      const l = this.live.get(id);
      // A stop leaves the task `checking`, as an abrupt stop does; a cancel's `abortBuildChecks` already put it back.
      if (this.stopping || l === undefined || record.state !== 'checking') return { kind: 'aborted' };
      const back: TaskRecord = { ...record, state: 'proposal', updatedAt: this.now().toISOString() };
      await this.options.store.save(back);
      l.record = back;
      this.pushStatus(l);
      // A cancel that came after the checks ended, while their worktree was removed, still wins: nothing lands (review of M2, I1).
      if (first.signal.aborted || (results === undefined && failure === undefined)) return { kind: 'aborted' };
      if (failure !== undefined) return { kind: 'failed', message: this.clean(isBriefstackError(failure) ? formatError(failure, await this.options.lang()) : failure instanceof Error ? failure.message : String(failure)) };
      const checks = results ?? [];
      if (checks.some((check) => check.exitCode !== 0 || check.timedOut)) return { kind: 'checksFailed', onto: first.onto, checks };
      return this.landJoin(back, first.commit, first.onto, checks);
    });
  }

  /** The joined commit onto the integration branch, with the compare and swap; the task applied, its worktree and branch gone. */
  private async landJoin(record: TaskRecord, commit: string, onto: string, checks: CheckResult[] | undefined): Promise<BuildJoin> {
    const branch = buildBranchOf(record.build?.id ?? '');
    try {
      await moveIntegration(record.projectDir, branch, commit, onto);
    } catch (error) {
      if (isBriefstackError(error) && error.code === 'build.branchMoved') return { kind: 'moved' };
      throw error;
    }
    await removeTaskWorktree(record.projectDir, this.options.store.worktreeDir(record.id), record.branch).catch(() => undefined);
    // A temporary worktree whose removal failed before (a file a check left open on Windows) goes with the card (review of M2, minor 4).
    await removeDetachedWorktree(record.projectDir, this.options.store.joinDir(record.id)).catch(() => undefined);
    const task = await this.update({ ...record, state: 'applied', applied: { commit, at: this.now().toISOString() } });
    return { kind: 'applied', merged: true, onto, task, ...(checks === undefined ? {} : { checks }) };
  }

  /** The build's checks on a joined commit, in a temporary worktree removed whatever happens; `undefined` when a stop or a cancel ended them. */
  private async joinChecks(record: TaskRecord, commit: string, commands: readonly string[], signal: AbortSignal): Promise<CheckResult[] | undefined> {
    const dir = this.options.store.joinDir(record.id);
    // A worktree a stop left behind is removed first.
    await removeDetachedWorktree(record.projectDir, dir).catch(() => undefined);
    try {
      await createDetachedWorktree(record.projectDir, dir, commit);
      // Ended while the worktree was made: nothing runs.
      if (signal.aborted) return undefined;
      const results = (await this.options.checks?.run(dir, commands, signal)) ?? [];
      return signal.aborted ? undefined : results;
    } finally {
      await removeDetachedWorktree(record.projectDir, dir).catch(() => undefined);
    }
  }

  /** The message of a build task's commit on the integration branch. */
  private buildCommitMessage(task: TaskRecord): string {
    const rounds = task.rounds.length;
    return `${clipTo(firstLineOf(task.description), 72)}\n\nApplied by briefstack from task ${task.id} of build ${task.build?.id ?? ''} (${rounds} round${rounds === 1 ? '' : 's'}).\n`;
  }

  /** The build's own discard of a card's task it drives (phase 11: the redo after a conflict). Only a build's task. */
  discardForBuild(id: string): Promise<TaskView> {
    return this.act(id, async (record) => {
      this.refuseWhileStopping();
      if (record.build === undefined) throw new BriefstackError('task.notInBuild', { id });
      const view = await this.update(await discardTask(record, await this.applyDeps()));
      await removeDetachedWorktree(record.projectDir, this.options.store.joinDir(record.id)).catch(() => undefined);
      await this.live.get(id)?.approvals.clear();
      return view;
    });
  }

  /** Answers the pending request `pendingId`. Once a server stop began, nothing is answered: the stop settled every request. */
  answer(id: string, pendingId: string, answer: unknown): TaskView {
    const l = this.find(id);
    this.refuseWhileStopping();
    this.refuseIfDriven(l.record);
    const head = l.queue[0];
    if (head === undefined || l.record.state !== 'running') throw new BriefstackError('creation.noPending', { id });
    if (head.pending.id !== pendingId) throw new BriefstackError('creation.wrongPending', { pendingId, expected: head.pending.id });
    if (head.pending.kind === 'approval') {
      const parsed = approvalAnswerSchema.safeParse(answer);
      if (!parsed.success) throw new BriefstackError('creation.invalidAnswer', { kind: 'approval', issues: issuesOf(parsed.error) });
      // A command the dialog could not show whole is never allowed: the user would allow what they did not see.
      if (head.pending.payload.redacted && parsed.data !== 'deny') {
        throw new BriefstackError('creation.invalidAnswer', { kind: 'approval', issues: ['part of it is hidden, so it can only be denied'] });
      }
      this.settle(l, parsed.data, parsed.data);
    } else {
      if (answer === 'cancel') {
        this.settle(l, { decision: 'cancel' } satisfies QuestionResult, 'cancel');
      } else {
        const parsed = questionAnswerSchema.safeParse(answer);
        if (!parsed.success) throw new BriefstackError('creation.invalidAnswer', { kind: 'question', issues: issuesOf(parsed.error) });
        this.settle(l, { decision: 'answer', answers: parsed.data } satisfies QuestionResult, parsed.data);
      }
    }
    return this.view(l);
  }

  /** The user's free-text reply to a turn that ended waiting for text. */
  reply(id: string, text: string): TaskView {
    const l = this.find(id);
    this.refuseIfDriven(l.record);
    if (l.awaitingReply === undefined || l.handle === undefined || l.record.state !== 'running') throw new BriefstackError('creation.noReply', { id });
    delete l.awaitingReply;
    l.handle.sendMessage(text);
    this.pushStatus(l);
    return this.view(l);
  }

  /** The user is done with this round: the session ends, its changes are committed and checked. */
  finishRound(id: string): TaskView {
    const l = this.find(id);
    this.refuseIfDriven(l.record);
    if (l.record.state !== 'running' || l.handle === undefined) throw new BriefstackError('task.wrongState', { id, state: l.record.state });
    l.handle.finish();
    return this.view(l);
  }

  /** Cancels the running round (the existing cancel action): the guard denies everything, the session stops. */
  cancel(id: string): TaskView {
    const l = this.find(id);
    if (l.record.state !== 'running') throw new BriefstackError('task.wrongState', { id, state: l.record.state });
    if (!l.cancelling) {
      l.cancelling = true;
      this.settleAll(l);
      l.handle?.requestCancel();
      void l.handle?.stop();
      this.pushStatus(l);
    }
    return this.view(l);
  }

  /** Streams a task's items from `fromSeq` on; `onEnd` when the stream ends. Returns the unsubscribe function. */
  subscribe(id: string, fromSeq: number, listener: (event: TaskStreamEvent) => void, onEnd: () => void = () => undefined): () => void {
    const l = this.live.get(id);
    if (l === undefined) {
      onEnd();
      return () => undefined;
    }
    for (const event of l.buffer.slice(fromSeq)) listener(event);
    const subscriber: Subscriber = { listener, onEnd };
    l.subscribers.add(subscriber);
    return () => l.subscribers.delete(subscriber);
  }

  /**
   * After a server start: tasks the last server left running are
   * interrupted (their worktree stays; the user can ask for a new round or
   * discard them). A task whose checks the user asked for were cut short
   * goes back to its proposal without results; nothing runs them again.
   */
  async recover(): Promise<number> {
    let count = 0;
    for (const record of await this.options.store.list()) {
      if (!isActiveTask(record.state) || this.live.has(record.id)) continue;
      // A build's checks on a joined commit cut short by the stop leave their temporary worktree (phase 11).
      if (record.state === 'checking' && record.build !== undefined) await removeDetachedWorktree(record.projectDir, this.options.store.joinDir(record.id)).catch(() => undefined);
      if (record.state === 'checking' && record.reviewed !== undefined) {
        await this.options.store.save(await this.backToProposal(record));
        count += 1;
        continue;
      }
      const round = record.rounds.at(-1);
      if (round !== undefined && round.finishedAt === undefined) {
        round.finishedAt = this.now().toISOString();
        round.outcome = 'interrupted';
      }
      await this.options.store.save({ ...record, state: 'interrupted', updatedAt: this.now().toISOString() });
      count += 1;
    }
    return count;
  }

  /** A proposal whose checks were cut short, as it was before them: what they left is removed, in a worktree still the task's on the reviewed commit. */
  private async backToProposal(record: TaskRecord): Promise<TaskRecord> {
    const next: TaskRecord = { ...record, state: 'proposal', updatedAt: this.now().toISOString() };
    delete next.checks;
    const worktree = this.options.store.worktreeDir(record.id);
    try {
      if (!(await isTaskWorktree(worktree, record.projectDir, record.branch))) throw new BriefstackError('task.worktreeChanged', { id: record.id });
      await restoreToHead(worktree);
      if ((await branchHead(record.projectDir, record.branch)) !== record.reviewed) throw new BriefstackError('task.branchChanged', { id: record.id });
    } catch (error) {
      next.state = 'failed';
      delete next.reviewed;
      delete next.validations;
      next.error = this.clean(isBriefstackError(error) ? formatError(error, await this.options.lang()) : error instanceof Error ? error.message : String(error));
    }
    return next;
  }

  /**
   * Stops every round (what was running is interrupted) and ends the checks
   * running now: their process tree is killed and nothing is recorded, so
   * the task is left `checking`, as after an abrupt stop, and the next
   * start's `recover()` puts it back on its proposal without results (M2).
   * The wait for the checks is bounded by `shutdownTimeoutMs`. From its
   * first line on, no task, round or checks start (R1): this stop ends only
   * what it finds, and the server answers requests until it closes.
   */
  async shutdown(): Promise<void> {
    this.stopping = true;
    const limit = this.options.shutdownTimeoutMs ?? 15_000;
    await Promise.all(
      [...this.live.values()].map(async (l) => {
        l.checksAbort?.abort();
        if (l.handle !== undefined && l.record.state === 'running') {
          this.settleAll(l);
          await l.handle.stop().catch(() => undefined);
        }
        await l.roundEnded;
        await settlesWithin(l.checksDone, limit);
      }),
    );
  }

  /**
   * Runs `action` on a task while no other action runs on it (M6: approve,
   * ask for changes, discard, revert, run the checks). The lock is the
   * task's id, taken before its record is read, so it holds also for a task
   * the server has not loaded (after `recover()`, I2). Each action reads the
   * record when its turn comes: what the one before left.
   */
  async act<T>(id: string, action: (record: TaskRecord) => Promise<T>): Promise<T> {
    const run = async (): Promise<T> => {
      const record = this.live.get(id)?.record ?? (await this.options.store.load(id));
      if (record === undefined) throw new BriefstackError('task.notFound', { id });
      return action(record);
    };
    const previous = this.acting.get(id) ?? Promise.resolve();
    const next = previous.then(run);
    const tail = next.then(
      () => undefined,
      () => undefined,
    );
    this.acting.set(id, tail);
    // The last one out leaves no entry behind.
    void tail.then(() => {
      if (this.acting.get(id) === tail) this.acting.delete(id);
    });
    return next;
  }

  /** Starts another round on the same worktree and branch (ask for changes, M6). */
  async newRound(id: string, changes: string): Promise<TaskView> {
    return this.act(id, async (record) => {
      this.refuseWhileStopping();
      this.refuseIfDriven(record);
      if (!['proposal', 'failed', 'cancelled', 'interrupted'].includes(record.state)) throw new BriefstackError('task.wrongState', { id, state: record.state });
      const l = this.live.get(id) ?? this.adopt(record);
      const limit = await this.limit();
      const active = [...this.activeIds(), ...(this.options.creations?.activeIds() ?? [])];
      if (active.length >= limit) throw new BriefstackError('task.limit', { limit, active });
      await this.startRound(l, changes.trim());
      return this.view(l);
    });
  }

  /**
   * Runs the project's confirmed checks on the commit the user reviewed,
   * only when the user asks on the proposal page after seeing the diff
   * (decisions.md, S8): they run code the session changed. The task is
   * `checking` meanwhile, which counts against the shared limit, and back on
   * its proposal with the results when they end. Returns once they started.
   * `shown` is the list the page's confirmation named: when the confirmed
   * checks are no longer exactly that list (order included), nothing runs
   * (`task.checksChanged`), so the user never runs commands they did not see.
   */
  runChecks(id: string, shown: readonly string[]): Promise<TaskView> {
    return this.act(id, async (record) => {
      this.refuseWhileStopping();
      this.refuseIfDriven(record);
      if (record.state !== 'proposal' || record.reviewed === undefined) throw new BriefstackError('task.wrongState', { id, state: record.state });
      const commands = (await this.options.checks?.commands(record)) ?? [];
      if (commands.length === 0) throw new BriefstackError('task.noChecks', { id, project: record.project });
      if (commands.length !== shown.length || commands.some((command, i) => command !== shown[i])) throw new BriefstackError('task.checksChanged', { id, project: record.project });
      const l = this.live.get(id) ?? this.adopt(record);
      const limit = await this.limit();
      const active = [...this.activeIds(), ...(this.options.creations?.activeIds() ?? [])];
      if (active.length >= limit) throw new BriefstackError('task.limit', { limit, active });
      // Read again with no await before the record changes: a stop that began while the request waited refuses it with
      // nothing changed, so the task stays on its proposal (review of step 07, M2).
      this.refuseWhileStopping();
      l.record.state = 'checking';
      delete l.record.checks;
      delete l.record.error;
      l.record.updatedAt = this.now().toISOString();
      await this.options.store.save(l.record);
      this.pushStatus(l);
      // Throws `task.stopping`, starting nothing, when a stop began during that save: left `checking`, as an abrupt stop leaves it.
      l.checksDone = this.checkNow(l, l.record.reviewed as string, commands).catch(() => undefined);
      return this.view(l);
    });
  }

  /**
   * Cancels the checks the user asked for, from the proposal page: as a
   * server stop does, the running command's process tree is ended and no
   * other command starts; nothing they did is kept (no results, partial or
   * not), and the task is back on its proposal without checks, as the next
   * start's `recover()` puts it after a stop. Only the checks: a round is
   * cancelled with `cancel()`. When they ended before the cancel reached
   * them, the task is left as they left it. The wait for them is bounded as
   * a stop's is; past it the task goes back all the same, as after a restart.
   */
  cancelChecks(id: string): Promise<TaskView> {
    return this.act(id, async (record) => {
      this.refuseWhileStopping();
      this.refuseIfDriven(record);
      const l = this.live.get(id);
      const abort = l?.checksAbort;
      if (l === undefined || abort === undefined || record.state !== 'checking' || record.reviewed === undefined) throw new BriefstackError('task.checksNotRunning', { id });
      abort.abort();
      await settlesWithin(l.checksDone, this.options.shutdownTimeoutMs ?? 15_000);
      // A stop that began meanwhile leaves the task as it leaves every task it ends: `recover()` puts it back.
      if (this.stopping || l.record.state !== 'checking') return this.view(l);
      const next = await this.backToProposal(l.record);
      await this.options.store.save(next);
      l.record = next;
      this.pushStatus(l);
      return this.view(l);
    });
  }

  /** Approve on the proposal page: one commit on the default branch (BRIEF §3.5). */
  approve(id: string): Promise<TaskView> {
    return this.act(id, async (record) => {
      this.refuseIfDriven(record);
      if (record.build !== undefined) await this.options.buildApproval?.(record);
      return this.update(record.build !== undefined ? await this.applyToBuild(record) : await applyTask(record, await this.applyDeps()));
    });
  }

  /** The build's own apply of its task to the integration branch, when its rules hold (phase 9): `approve` without the refusal of a driven task. */
  applyForBuild(id: string): Promise<TaskView> {
    return this.act(id, async (record) => this.update(await this.applyToBuild(record)));
  }

  /** A build's task the build's loop drives now cannot be acted on by the user (phase 9; review of M2). */
  private refuseIfDriven(record: TaskRecord): void {
    if (record.build !== undefined && this.options.buildDrives?.(record.id) === true) throw new BriefstackError('task.heldByBuild', { id: record.id, build: record.build.id });
  }

  /**
   * A build's task is applied to the build's integration branch, never to
   * the default branch (phase 9; BRIEF-phase-9 §4): one commit made with
   * `commit-tree` on the branch's head, moved there only if the head is
   * still the one read. The worktree and the task's branch go, as after an
   * approval. Nothing is written in the user's folder or library note.
   */
  private async applyToBuild(task: TaskRecord, onto?: string): Promise<TaskRecord> {
    const build = task.build;
    if (build === undefined) throw new BriefstackError('task.notInBuild', { id: task.id });
    if (task.state !== 'proposal') throw new BriefstackError('task.wrongState', { id: task.id, state: task.state });
    const blocking = (task.validations ?? []).filter((item) => item.level === 'error');
    if (blocking.length > 0) throw new BriefstackError('task.blocked', { id: task.id, files: blocking.map((item) => item.file) });
    const branch = buildBranchOf(build.id);
    const expected = await integrationHead(task.projectDir, branch);
    // `onto`: the head the caller read (a build's join); a head that moved since is refused, not combined.
    if (expected === undefined || (onto !== undefined && expected !== onto)) throw new BriefstackError('build.branchMoved', { branch });
    const taskHead = await branchHead(task.projectDir, task.branch);
    if (task.reviewed !== undefined && taskHead !== task.reviewed) throw new BriefstackError('task.branchChanged', { id: task.id });
    if (taskHead === undefined || taskHead === task.baseCommit) throw new BriefstackError('task.noChanges', { id: task.id });
    const message = this.buildCommitMessage(task);
    const commit = await landOnIntegration(task.projectDir, { branch, expected, from: task.baseCommit, to: taskHead, message, project: task.project, id: task.id });
    await removeTaskWorktree(task.projectDir, this.options.store.worktreeDir(task.id), task.branch).catch(() => undefined);
    return { ...task, state: 'applied', applied: { commit, at: this.now().toISOString() } };
  }

  /** Revert an applied task with one commit, after the user confirmed it. A build's task is reverted only with its build. */
  revert(id: string): Promise<TaskView> {
    return this.act(id, async (record) => {
      if (record.build !== undefined) throw new BriefstackError('task.inBuild', { id, build: record.build.id });
      return this.update(await revertTask(record, await this.applyDeps()));
    });
  }

  /** Discard: the branch and the worktree go. Nothing allowed for the task is kept. */
  discard(id: string): Promise<TaskView> {
    return this.act(id, async (record) => {
      this.refuseIfDriven(record);
      const view = await this.update(await discardTask(record, await this.applyDeps()));
      await this.live.get(id)?.approvals.clear();
      return view;
    });
  }

  /**
   * What the proposal page shows: the task and its diff (the applied
   * commit's, once applied), and for a proposal the project's confirmed
   * checks, which run only when the user asks there.
   */
  async proposal(id: string): Promise<{ task: TaskView; diff: ProposalDiff | null; checkCommands?: string[] }> {
    const task = await this.get(id);
    let diff: ProposalDiff | null = null;
    const reviewing = (task.state === 'proposal' || task.state === 'checking') && task.reviewed !== undefined;
    try {
      // A proposal shows the commit the server checked, the one the checks run on and approving applies.
      if (reviewing && task.reviewed !== undefined) diff = await proposalDiff(task.projectDir, task.baseCommit, task.reviewed);
      else if (['proposal', 'failed', 'cancelled', 'interrupted', 'checking'].includes(task.state)) diff = await proposalDiff(task.projectDir, task.baseCommit, `refs/heads/${task.branch}`);
      else if (task.applied !== undefined) diff = await proposalDiff(task.projectDir, `${task.applied.commit}^`, task.applied.commit);
    } catch {
      diff = null;
    }
    if (!reviewing) return { task, diff };
    return { task, diff, checkCommands: (await this.options.checks?.commands(task).catch(() => [])) ?? [] };
  }

  /**
   * Whether a task can start on a project now, for its page: the first
   * precondition that fails (its code and message) or where it would
   * start, with the uncommitted paths it leaves out.
   */
  async startInfo(project: string): Promise<{ ok: true; branch: string; uncommitted: string[] } | { ok: false; code: string; params: Readonly<Record<string, unknown>>; message: string }> {
    const { libraryDir, repoDir } = await this.options.locations();
    const limit = await this.limit();
    try {
      const start = await checkTaskPreconditions(
        {
          libraryDir,
          repoDir,
          pathEnv: this.pathEnv,
          tasks: () => this.options.store.list(),
          creationOn: (dir) => this.options.creations?.folderHolder(dir),
          active: async () => {
            const ids = [...this.activeIds(), ...(this.options.creations?.activeIds() ?? [])];
            return { count: ids.length, limit, ids };
          },
          ...(this.options.buildOn === undefined ? {} : { buildOn: this.options.buildOn }),
        },
        project,
      );
      return { ok: true, branch: start.branch, uncommitted: start.uncommitted };
    } catch (error) {
      if (!isBriefstackError(error)) throw error;
      return { ok: false, code: error.code, params: error.params as Readonly<Record<string, unknown>>, message: formatError(error, await this.options.lang()) };
    }
  }

  private async applyDeps(): Promise<ApplyDeps> {
    const { libraryDir } = await this.options.locations();
    return { store: this.options.store, libraryDir, now: this.now };
  }

  /** Saves a record a proposal action changed, and tells the stream. */
  async update(record: TaskRecord): Promise<TaskView> {
    record.updatedAt = this.now().toISOString();
    await this.options.store.save(record);
    const l = this.live.get(record.id);
    if (l === undefined) return record;
    l.record = record;
    this.pushStatus(l);
    if (!['proposal', 'failed', 'cancelled', 'interrupted', 'running', 'checking'].includes(record.state)) this.endStream(l);
    return this.view(l);
  }

  // ---- start and rounds ------------------------------------------------------------------------

  private async startNow(project: string, description: string, forBuild?: BuildTaskInput): Promise<TaskView> {
    this.refuseWhileStopping();
    if (description === '' || description.length > MAX_DESCRIPTION) throw new BriefstackError('web.invalidBody', { issues: [`description: 1 to ${MAX_DESCRIPTION} characters`] });
    const { libraryDir, repoDir } = await this.options.locations();
    const limit = await this.limit();
    const start = await checkTaskPreconditions(
      {
        libraryDir,
        repoDir,
        pathEnv: this.pathEnv,
        tasks: () => this.options.store.list(),
        creationOn: (dir) => this.options.creations?.folderHolder(dir),
        active: async () => {
          const ids = [...this.activeIds(), ...(this.options.creations?.activeIds() ?? [])];
          return { count: ids.length, limit, ids };
        },
        ...(this.options.buildOn === undefined ? {} : { buildOn: this.options.buildOn }),
      },
      project,
      forBuild === undefined ? undefined : { build: forBuild.build.id },
    );
    const profile = await this.options.profile();
    const id = newTaskId(this.now());
    const at = this.now().toISOString();
    const record: TaskRecord = {
      v: 1,
      id,
      project: start.slug,
      projectDir: start.dir,
      description,
      profile: profile.name,
      model: profile.model,
      effort: profile.effort,
      state: 'running',
      // A build's task starts at the build's integration branch, not at the folder's branch (phase 9).
      baseBranch: forBuild?.base.branch ?? start.branch,
      baseCommit: forBuild?.base.commit ?? start.head,
      branch: branchOf(id),
      hidden: [],
      createdAt: at,
      updatedAt: at,
      rounds: [],
      ...(forBuild === undefined ? {} : { build: { id: forBuild.build.id, n: forBuild.build.n } }),
    };
    // The last check of the shared limit and the registration happen with no await between them.
    const active = [...this.activeIds(), ...(this.options.creations?.activeIds() ?? [])];
    if (active.length >= limit) throw new BriefstackError('task.limit', { limit, active });
    const l = this.adopt(record);
    l.uncommitted = start.uncommitted;

    const worktree = this.options.store.worktreeDir(id);
    try {
      const created = await createTaskWorktree(start.dir, worktree, record.branch, record.baseCommit);
      record.hidden = created.hidden;
      const inspection = await inspectProject(worktree);
      if (inspection.unsafe.length > 0) throw new BriefstackError('task.unsafeDefinitions', { project: start.slug, items: inspection.unsafe });
      l.inspection = inspection;
      record.skills = inspection.skills;
      await this.startRound(l, undefined, forBuild?.round);
    } catch (error) {
      this.live.delete(id);
      await removeTaskWorktree(start.dir, worktree, record.branch).catch(() => undefined);
      await this.options.store.remove(id).catch(() => undefined);
      throw error;
    }
    return this.view(l);
  }

  /** The live side of a task, made from its record. */
  private adopt(record: TaskRecord): Live {
    const existing = this.live.get(record.id);
    if (existing !== undefined) return existing;
    const l: Live = {
      record,
      approvals: undefined as unknown as TaskApprovals,
      queue: [],
      nextPending: 0,
      cancelling: false,
      uncommitted: [],
      buffer: [],
      subscribers: new Set(),
      consumed: 0,
      pollChain: Promise.resolve(),
      writeChain: Promise.resolve(),
      roundEnded: Promise.resolve(),
      checksDone: Promise.resolve(),
    };
    l.approvals = new TaskApprovals(path.join(this.options.store.taskDir(record.id), 'approvals'), (request) => this.ask(l, request));
    this.live.set(record.id, l);
    return l;
  }

  private async startRound(l: Live, changes: string | undefined, unattended?: UnattendedRound): Promise<void> {
    const { record } = l;
    const n = record.rounds.length + 1;
    const worktree = this.options.store.worktreeDir(record.id);
    let inspection = l.inspection;
    if (record.rounds.length > 0) {
      // Earlier rounds (and shell commands the user allowed) may have added definitions: every file is read again.
      if (!(await isTaskWorktree(worktree, record.projectDir, record.branch))) throw new BriefstackError('task.worktreeChanged', { id: record.id });
      const now = await inspectProject(worktree, { files: await allFiles(worktree) });
      if (now.unsafe.length > 0) throw new BriefstackError('task.unsafeChanges', { id: record.id, items: now.unsafe });
      inspection = { ...now, skills: record.skills ?? l.inspection?.skills ?? now.skills };
    }
    inspection ??= await inspectProject(worktree);
    const restrictions = await projectRestrictions(record.projectDir, record.baseCommit);
    const lang = await this.options.lang();
    // Anything that goes wrong reading Settings leaves the tool out: the round runs without Codex.
    // A build's round never offers it (review of M2, I3): Codex runs commands in its own sandbox, outside the build's
    // exact list, which the brief's §2.6 says no command may do; the conservative reading of §2.4 against §2.6.
    const codex = unattended !== undefined ? undefined : await (this.options.codex?.() ?? Promise.resolve(undefined)).catch(() => undefined);
    // Read again with no await before the record changes: a stop that began while the round was prepared refuses it with
    // nothing changed, so a reviewed proposal is kept (review of step 07, M2).
    this.refuseWhileStopping();
    l.inspection = inspection;
    record.rounds.push({ n, text: changes ?? record.description, startedAt: this.now().toISOString(), ...(unattended?.provider === undefined ? {} : { provider: unattended.provider.name }) });
    record.state = 'running';
    delete record.checks;
    delete record.validations;
    delete record.reviewed;
    delete record.error;
    l.cancelling = false;
    delete l.awaitingReply;
    delete l.sessionId;
    l.consumed = 0;
    // A build's round asks nobody anything; a round the user starts later on the same task is an ordinary one.
    l.unattended = unattended;
    record.updatedAt = this.now().toISOString();
    await this.options.store.save(record);
    // Read with no await before the session starts: a stop that began during that save found no session to end, so none starts.
    // The record stays as an abrupt stop leaves it (the next start's `recover()` marks the round interrupted); a new task is removed by `startNow`.
    this.refuseWhileStopping();
    const handle = this.options.runner.start({
      taskId: record.id,
      project: record.project,
      round: n,
      prompt: unattended?.prompt ?? roundPrompt({ description: record.description, round: n, ...(changes === undefined ? {} : { changes }), lang }),
      ...(unattended === undefined ? {} : { unattended: true }),
      ...(unattended?.provider === undefined ? {} : { provider: unattended.provider }),
      ...(unattended?.provider !== undefined && unattended.freeWorker === true ? { freeWorker: true } : {}),
      worktree,
      model: record.model,
      effort: record.effort,
      sessionsDir: this.options.sessionsDir,
      skills: l.inspection.skills,
      restrictions,
      rulesFile: this.options.store.rulesFile(record.id),
      approvalsDir: path.join(this.options.store.taskDir(record.id), 'approvals'),
      approvals: l.approvals,
      ...(codex === undefined ? {} : { codex: { ...codex, outDir: path.join(this.options.store.taskDir(record.id), 'codex') } }),
      io: {
        // The runner refuses questions in a build's round; this is only a second line: nothing is ever queued for the user.
        askQuestions: (request) => (l.unattended !== undefined ? Promise.resolve<QuestionResult>({ decision: 'cancel' }) : this.request<QuestionResult>(l, { id: '', kind: 'question', payload: request })),
        emit: (event) => this.onRunnerEvent(l, event, n),
        recordCodex: (call) => this.recordCodex(l, n, call),
      },
    });
    l.handle = handle;
    // A build's turn that ended before the handle was kept still ends the round.
    if (l.unattended !== undefined && l.awaitingReply !== undefined) {
      delete l.awaitingReply;
      handle.finish();
    }
    this.pushStatus(l);
    void handle.sessionId.then(
      (sessionId) => {
        if (l.handle !== handle) return;
        l.sessionId = sessionId;
        const round = record.rounds.at(-1);
        if (round !== undefined) round.sessionId = sessionId;
        void this.options.store.save(record).catch(() => undefined);
        this.recordLine(l, { type: 'session.profile', profile: record.profile, model: record.model, effort: record.effort });
        this.pushStatus(l);
        this.schedulePoll(l);
      },
      () => undefined,
    );
    l.roundEnded = handle.done
      .catch((error: unknown): TaskRunnerOutcome => ({ kind: 'failed', error: String(error) }))
      .then((outcome) => this.onRoundDone(l, handle, outcome))
      .catch(() => undefined);
  }

  private async onRoundDone(l: Live, handle: TaskRunnerHandle, outcome: TaskRunnerOutcome): Promise<void> {
    if (l.handle !== handle) return;
    this.settleAll(l);
    await this.flush(l);
    await l.writeChain;
    if (l.pollTimer !== undefined) clearTimeout(l.pollTimer);
    l.pollTimer = undefined;
    delete l.handle;
    delete l.awaitingReply;
    delete l.unattended;
    const { record } = l;
    const last = record.rounds.at(-1);
    if (last === undefined) return;
    // The round's end is set on a copy of the round and of the record: the task in memory changes only once it is on disk.
    const round = { ...last, finishedAt: this.now().toISOString() };
    const rounds = [...record.rounds.slice(0, -1), round];
    let next: TaskRecord;
    if (l.cancelling || outcome.kind === 'stopped') {
      round.outcome = l.cancelling ? 'cancelled' : 'interrupted';
      next = { ...record, rounds, state: l.cancelling ? 'cancelled' : 'interrupted' };
    } else if (outcome.kind === 'failed') {
      round.outcome = 'failed';
      round.error = this.clean(outcome.error);
      next = { ...record, rounds, state: 'failed', error: round.error };
    } else {
      round.outcome = 'completed';
      if (outcome.summary !== undefined) round.summary = redactSecretLines(outcome.summary).slice(0, 4000);
      const checking: TaskRecord = structuredClone({ ...record, rounds, state: 'checking', updatedAt: this.now().toISOString() });
      await this.options.store.save(checking);
      l.record = checking;
      this.pushStatus(l);
      try {
        const worktree = this.options.store.worktreeDir(record.id);
        const own = () => isTaskWorktree(worktree, record.projectDir, record.branch);
        if (!(await own())) throw new BriefstackError('task.worktreeChanged', { id: record.id });
        const commit = await commitRound(worktree, `briefstack task ${record.id}, round ${round.n}`);
        if (commit !== undefined) round.commit = commit;
        const head = await branchHead(record.projectDir, record.branch);
        const after = (await this.options.afterRound?.(checking, worktree)) ?? { validations: [] };
        // The validations ran on this commit: it is what the page shows, the checks run on and approving applies.
        if (!(await own())) throw new BriefstackError('task.worktreeChanged', { id: record.id });
        if (head === undefined || (await branchHead(record.projectDir, record.branch)) !== head || (after.head !== undefined && after.head !== head)) {
          throw new BriefstackError('task.branchChanged', { id: record.id });
        }
        next = { ...checking, rounds, reviewed: head, validations: after.validations, state: 'proposal' };
      } catch (error) {
        next = { ...checking, rounds, state: 'failed', error: this.clean(isBriefstackError(error) ? formatError(error, await this.options.lang()) : error instanceof Error ? error.message : String(error)) };
      }
    }
    next.updatedAt = this.now().toISOString();
    // Saved before the task shows it (R2): the round's end and the new state are set on copies, so the view and the stream
    // show them only once they are on disk. While the task is `running` or `checking` every action refuses it, so an action
    // that sees the round's end finds it on disk too; its own save is asked after this one, and the saves of a task reach
    // the disk in the order they were asked.
    await this.options.store.save(next);
    l.record = next;
    this.pushStatus(l);
  }

  /**
   * The checks the user asked for, in the worktree on the reviewed commit:
   * before and after, the worktree must still be the task's and the branch
   * still on that commit (S4, S6); the worktree is put back to it before
   * they run and after.
   */
  private checkNow(l: Live, reviewed: string, commands: readonly string[]): Promise<void> {
    // Read where the controller is set, with no await between: a stop that began before found none to abort, so nothing starts (R1).
    this.refuseWhileStopping();
    const abort = new AbortController();
    l.checksAbort = abort;
    return this.checkWith(l, l.record, reviewed, commands, abort.signal).finally(() => {
      if (l.checksAbort === abort) l.checksAbort = undefined;
    });
  }

  private async checkWith(l: Live, record: TaskRecord, reviewed: string, commands: readonly string[], signal: AbortSignal): Promise<void> {
    const worktree = this.options.store.worktreeDir(record.id);
    const own = async () => {
      if (!(await isTaskWorktree(worktree, record.projectDir, record.branch))) throw new BriefstackError('task.worktreeChanged', { id: record.id });
    };
    const onReviewed = async () => {
      if ((await branchHead(record.projectDir, record.branch)) !== reviewed || (await headOf(worktree)) !== reviewed) throw new BriefstackError('task.branchChanged', { id: record.id });
    };
    let next: TaskRecord;
    try {
      await own();
      await onReviewed();
      // Only the reviewed commit's files: nothing a process left since the round ended.
      await restoreToHead(worktree);
      const results = (await this.options.checks?.run(worktree, commands, signal)) ?? [];
      // A server stop ended them: nothing is recorded, the next start's `recover()` cleans up and puts the task back on its proposal.
      if (signal.aborted) return;
      // The checks ran project code: the server's git cleans up only a worktree that is still the task's.
      await own();
      await restoreToHead(worktree);
      await onReviewed();
      next = { ...record, checks: results, state: 'proposal' };
    } catch (error) {
      if (signal.aborted) return;
      next = { ...record, state: 'failed', error: this.clean(isBriefstackError(error) ? formatError(error, await this.options.lang()) : error instanceof Error ? error.message : String(error)) };
      delete next.reviewed;
      delete next.checks;
      delete next.validations;
    }
    next.updatedAt = this.now().toISOString();
    // Saved before the task shows it (R2): this runs outside `act()`, and while the task is `checking` every action refuses it,
    // so an action that sees the new state finds it on disk too, and its own save comes after this one.
    await this.options.store.save(next);
    l.record = next;
    this.pushStatus(l);
  }

  /**
   * One `delegate_to_codex` call, kept in its round's record (phase 8): the
   * message without absolute paths. The runner records every call before its
   * round ends, so the round's end (made from the record) carries them.
   */
  private async recordCodex(l: Live, round: number, call: TaskCodexCall): Promise<void> {
    const target = l.record.rounds.find((item) => item.n === round);
    if (target === undefined) return;
    target.codex = [...(target.codex ?? []), { ...call, message: hideAbsolutePaths(call.message) }];
    l.record.updatedAt = this.now().toISOString();
    await this.options.store.save(l.record);
  }

  // ---- requests to the user --------------------------------------------------------------------

  private ask(l: Live, request: ApprovalRequest): Promise<ShellAnswer> {
    // A build's round (phase 9): the build's exact list decides, once per call, and no dialog opens. Web requests are never on it.
    const unattended = l.unattended;
    if (unattended !== undefined) {
      const allowed = request.kind === 'shell' && !request.display.redacted && isApprovedCommand(request.key, unattended.commands);
      if (!allowed) unattended.onDenied({ tool: request.tool, text: request.display.text });
      return Promise.resolve(allowed ? 'once' : 'deny');
    }
    const payload: ApprovalPayload = {
      kind: request.kind,
      tool: request.tool,
      text: request.display.text,
      redacted: request.display.redacted,
      features: request.display.features,
      compound: request.display.compound,
      runsGit: request.display.runsGit,
      ...(request.agentType === undefined ? {} : { agentType: request.agentType }),
    };
    return this.request<ShellAnswer>(l, { id: '', kind: 'approval', payload });
  }

  private request<T>(l: Live, pending: TaskPending): Promise<T> {
    // A session a server stop is ending asks nothing more (review of step 07, M5): its requests were settled, and new ones are not shown.
    if (this.stopping || l.cancelling || l.record.state !== 'running') return Promise.resolve((pending.kind === 'approval' ? 'deny' : { decision: 'cancel' }) as T);
    l.nextPending += 1;
    const item = { ...pending, id: `p${l.nextPending}` } as TaskPending;
    delete l.awaitingReply;
    return new Promise<T>((resolve) => {
      const queued: QueuedRequest = { pending: item, resolve: resolve as (value: unknown) => void };
      queued.timer = setTimeout(() => {
        if (l.queue[0] === queued) this.settle(l, item.kind === 'approval' ? 'deny' : { decision: 'cancel' }, 'timeout');
        else {
          l.queue = l.queue.filter((other) => other !== queued);
          queued.resolve(item.kind === 'approval' ? 'deny' : { decision: 'cancel' });
        }
      }, this.options.dialogTimeoutMs ?? TASK_DIALOG_TIMEOUT_MS);
      queued.timer.unref();
      l.queue.push(queued);
      if (l.queue.length === 1) this.activate(l);
    });
  }

  private activate(l: Live): void {
    const head = l.queue[0];
    if (head === undefined) return;
    this.push(l, { kind: head.pending.kind, data: { pendingId: head.pending.id, state: 'pending', payload: head.pending.payload } });
    this.pushStatus(l);
  }

  private settle(l: Live, result: unknown, shown: unknown): void {
    const head = l.queue.shift();
    if (head === undefined) return;
    if (head.timer !== undefined) clearTimeout(head.timer);
    this.push(l, { kind: head.pending.kind, data: { pendingId: head.pending.id, state: 'answered', answer: shown } });
    head.resolve(result);
    this.activate(l);
    if (l.queue.length === 0) this.pushStatus(l);
  }

  private settleAll(l: Live): void {
    while (l.queue.length > 0) {
      const head = l.queue[0];
      this.settle(l, head?.pending.kind === 'approval' ? 'deny' : { decision: 'cancel' }, 'cancel');
    }
  }

  // ---- stream ----------------------------------------------------------------------------------

  /** `round`: the round whose runner sent the event. */
  private onRunnerEvent(l: Live, event: TaskRunnerEvent, round?: number): void {
    if (event.kind === 'status' && event.status === 'turnEnded') {
      // In a build's round nobody replies: the turn's end ends the round (phase 9).
      if (l.unattended !== undefined && l.handle !== undefined) {
        l.handle.finish();
        return;
      }
      l.awaitingReply = { lastMessage: hideAbsolutePaths(redactSecretLines(event.message ?? '')).slice(0, 4000), at: this.now().toISOString() };
      this.pushStatus(l);
      return;
    }
    if (event.kind === 'status' && event.status === 'running') {
      delete l.awaitingReply;
      this.pushStatus(l);
      return;
    }
    if (event.kind === 'usage') {
      // Claude's tokens (phase 9, step 33): the running total of the round's session, kept with the round in memory and
      // saved with the round's end. Not saved here: a save outside the round's own order could put an older state on disk.
      // Only into the round whose session sent it, while it runs: a late result of an earlier session never lands in a new round.
      const target = l.record.rounds.at(-1);
      if (target !== undefined && target.n === round && target.finishedAt === undefined) target.claude = { ...event.usage };
      return;
    }
    if (event.kind === 'requests') {
      // Requests to the model (phase 13): kept with the round as its tokens are, and handed to the build at once, only
      // from the session of the round that runs now.
      const target = l.record.rounds.at(-1);
      if (target === undefined || target.n !== round || target.finishedAt !== undefined) return;
      target.requests = (target.requests ?? 0) + event.count;
      try {
        l.unattended?.onRequests?.(event.count);
      } catch {
        // A counter that fails never ends a round.
      }
      return;
    }
    if (event.kind === 'rateLimited') {
      // The model's rate limit (phase 13, M4): kept with the round, for the build to tell it from any other failure.
      const target = l.record.rounds.at(-1);
      if (target === undefined || target.n !== round || target.finishedAt !== undefined) return;
      // Secrets already hidden by the runner; no absolute path either, as a denial's reason (review of part 2, minor 9).
      target.rateLimited = hideAbsolutePaths(redactSecretLines(event.text)).slice(0, RATE_LIMIT_TEXT_MAX);
      return;
    }
    if (event.kind === 'denial') {
      const reason = hideAbsolutePaths(redactSecretLines(event.reason)).slice(0, 300);
      this.push(l, { kind: 'denied', data: { toolName: event.toolName, reason, at: this.now().toISOString(), ...(event.agentType === undefined ? {} : { agentType: event.agentType }) } });
      this.recordLine(l, {
        type: 'tool.denied',
        tool: event.toolName,
        // A build's denial (phase 9) is the rule the user set at its start: `policy`, as a creation's unattended policy.
        by: reason === 'The user did not allow this.' ? 'user' : reason === UNATTENDED_DENIED ? 'policy' : 'guard',
        reason,
        ...(event.agentId === undefined ? {} : { agentId: event.agentId }),
        ...(event.agentType === undefined ? {} : { agentType: event.agentType }),
        ...(event.toolUseId === undefined ? {} : { toolUseId: event.toolUseId }),
      });
    }
  }

  /** A `source: "runner"` line in the round's `events.jsonl`, once the session id is known. */
  private recordLine(l: Live, fields: RunnerLineFields): void {
    const session = l.sessionId;
    if (session === undefined) return;
    l.writeChain = l.writeChain.then(() => appendEvent(this.options.sessionsDir, runnerEvent(session, fields, this.now()))).then(
      () => undefined,
      () => undefined,
    );
  }

  private schedulePoll(l: Live): void {
    if (l.pollTimer !== undefined || l.handle === undefined) return;
    l.pollTimer = setTimeout(() => {
      l.pollTimer = undefined;
      void this.flush(l).then(() => this.schedulePoll(l));
    }, this.options.pollMs ?? 300);
    l.pollTimer.unref();
  }

  private flush(l: Live): Promise<void> {
    l.pollChain = l.pollChain.then(() => this.readNew(l)).catch(() => undefined);
    return l.pollChain;
  }

  private async readNew(l: Live): Promise<void> {
    const session = l.sessionId;
    if (session === undefined) return;
    const { events } = await readEvents(sessionEventsFile(this.options.sessionsDir, session));
    for (const event of events.slice(l.consumed) as SessionEvent[]) {
      l.consumed += 1;
      if (event.source === 'hook' || event.source === 'runner') this.push(l, { kind: event.source, data: projectEvent(event, l.consumed) });
      else this.push(l, { kind: 'flow', data: event });
    }
  }

  private push(l: Live, item: { kind: TaskStreamEvent['kind']; data: unknown }): void {
    const event: TaskStreamEvent = { seq: l.buffer.length + 1, ts: this.now().toISOString(), round: l.record.rounds.length, ...item };
    l.buffer.push(event);
    for (const subscriber of [...l.subscribers]) subscriber.listener(event);
  }

  private pushStatus(l: Live): void {
    const view = this.view(l);
    this.push(l, {
      kind: 'status',
      data: {
        state: view.state,
        ...(view.awaitingReply === undefined ? {} : { awaitingReply: view.awaitingReply }),
        ...(view.cancelling === undefined ? {} : { cancelling: true }),
        ...(l.sessionId === undefined ? {} : { sessionId: l.sessionId }),
      },
    });
  }

  private endStream(l: Live): void {
    for (const subscriber of [...l.subscribers]) subscriber.onEnd();
    l.subscribers.clear();
  }

  // ---- helpers ---------------------------------------------------------------------------------

  /** Nothing new starts once a server stop began (R1): no task, no round, no checks. */
  private refuseWhileStopping(): void {
    if (this.stopping) throw new BriefstackError('task.stopping', {});
  }

  private find(id: string): Live {
    const l = this.live.get(id);
    if (l === undefined) throw new BriefstackError('task.notFound', { id });
    return l;
  }

  private clean(text: string): string {
    return hideAbsolutePaths(redactSecretLines(text)).slice(0, 2000);
  }

  private view(l: Live): TaskView {
    const view: TaskView = structuredClone(l.record);
    const head = l.queue[0];
    if (head !== undefined && l.record.state === 'running') view.pending = structuredClone(head.pending);
    if (l.awaitingReply !== undefined && l.record.state === 'running' && head === undefined) view.awaitingReply = { ...l.awaitingReply };
    if (l.cancelling && l.record.state === 'running') view.cancelling = true;
    if (l.uncommitted.length > 0) view.uncommitted = [...l.uncommitted];
    if (l.inspection !== undefined && (l.inspection.agentsWithoutTools.length > 0 || l.inspection.externalImports.length > 0)) {
      view.warnings = { agentsWithoutTools: [...l.inspection.agentsWithoutTools], externalImports: l.inspection.externalImports.map((item) => ({ ...item })) };
    }
    if (l.approvals.size > 0) view.allowedForTask = l.approvals.size;
    // A turn that ended waits for the user: the tool returned, even if its last line is not read yet.
    if (l.record.state === 'running' && !l.cancelling && l.awaitingReply === undefined && this.codexWorking(l)) view.codexWorking = true;
    return view;
  }

  /** Whether a `delegate_to_codex` call of the current round is still open in the lines read so far (no new event: the panel's own lines). */
  private codexWorking(l: Live): boolean {
    const round = l.record.rounds.length;
    const open = new Set<string>();
    for (const event of l.buffer) {
      if (event.round !== round || (event.kind !== 'hook' && event.kind !== 'runner')) continue;
      const line = event.data as { type?: unknown; tool?: unknown; toolUseId?: unknown };
      if (typeof line.toolUseId !== 'string') continue;
      if (line.type === 'tool.pre' && line.tool === CODEX_TOOL_ID) open.add(line.toolUseId);
      else if (line.type === 'tool.post' || line.type === 'tool.failure' || line.type === 'tool.denied') open.delete(line.toolUseId);
    }
    return open.size > 0;
  }

  /** For the tests: the state of a task as the stream last said. */
  stateOf(id: string): TaskState | undefined {
    return this.live.get(id)?.record.state;
  }
}
