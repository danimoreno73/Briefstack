// Real diagnosis (phase 12, step 42): why a reserve provider's round fails.
// Run it where the round failed (the server's container), after the
// provider is in your config.json and its key file exists:
//
//   npx tsx scripts/real/diagnose-provider-round.ts --yes --provider <name> [--claude] [--max <n>]
//
// It reads the provider (name, base URL, models, key file path) from your
// real config.json, then works in a temp sandbox with a tiny git project and
// the real task runner (the same options, environment, guard, hooks and
// spawn as a build's round on that provider). It starts one minimal round
// ("reply with one word", no tool needed) as it is, and then, if that
// fails, the same round with one difference from the command that works by
// hand taken away at a time (docs/decisions.md, "Phase 12: a reserve round
// that fails"), stopping at the first round that works:
//   as-is, model-by-env, no-tools-skills, no-settings, no-hooks, sdk-spawn,
//   no-setting-sources, temp-home, fewer-env.
// For each it prints whether the init message came (and the model Claude
// Code reported), the result (subtype, is_error, api_error_status), the exit
// code, the round's outcome and reason, and the last lines Claude Code wrote
// to stderr, redacted and without the key.
//
// `--claude` first runs the same round on Claude (your login, sonnet, effort
// low): if it fails too, the container is the cause, not the provider.
// Without `--provider`, only that round runs. `--max <n>` caps the provider
// rounds (default: all nine).
//
// The provider rounds ask for Claude Code's credential scrub as your
// config.json's `providerSubprocessScrub` says (on unless it is false; step
// 43): on Linux the scrub needs bubblewrap, and a round that cannot start
// for it says so and names the option.
//
// Spends: up to nine short rounds on the provider, each one request or a
// few (OpenRouter's free models allow 50 requests a day), and with
// `--claude` one short round of your plan. The key is read by this script
// only to take it out of what it prints; it is never printed.

import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { query as sdkQuery, type Options, type Query, type SDKMessage, type SpawnedProcess } from '@anthropic-ai/claude-agent-sdk';
import { configFilePath, providerScrubOf, readConfig, reserveProvidersOf, systemPathEnv } from '../../src/config/index.js';
import type { QueryFn } from '../../src/creation/sdkRunner.js';
import type { ReserveProvider } from '../../src/providers/config.js';
import { readProviderKey } from '../../src/providers/env.js';
import { hideSecrets, resultError, StderrTail, stderrLines } from '../../src/tasks/roundFailure.js';
import type { TaskRunnerOutcome } from '../../src/tasks/runner.js';
import { TaskSdkRunner } from '../../src/tasks/sdkRunner.js';
import { TaskApprovals } from '../../src/tasks/shell.js';
import { requireConfirmation, sandbox, startCheck } from './common.js';
import { git } from './tasks-common.js';

requireConfirmation(
  'Phase 12 real diagnosis: one minimal round on a reserve provider, as a build runs it, then the same round with one difference taken away at a time until one works.',
  'It spends up to nine short rounds on that provider, billed to its key (OpenRouter\'s free models: 50 requests a day), and with --claude one short round of your plan.',
);

function option(name: string): string | undefined {
  const at = process.argv.indexOf(name);
  return at === -1 ? undefined : process.argv[at + 1];
}

const PROMPT = 'Reply with exactly one word: hello. Do not use any tool.';
/** How long one round may take before it is stopped. */
const ROUND_MS = 3 * 60_000;
/** What the command that works by hand did not have, and the round does not need (the scrub of credentials stays as config.json sets it). */
const EXTRA_ENV = ['CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC', 'CLAUDE_CODE_DISABLE_BUNDLED_SKILLS', 'CLAUDE_CODE_DISABLE_CRON', 'CLAUDE_CODE_DISABLE_BACKGROUND_TASKS', 'CLAUDE_CODE_DISABLE_AUTO_MEMORY', 'CLAUDE_CODE_SUBAGENT_MODEL'];

interface Variant {
  name: string;
  what: string;
  /** Changes the round's options; `tempHome` is a fresh empty folder. */
  apply(options: Options, context: { provider?: ReserveProvider; tempHome: string; onStderr: (chunk: string) => void }): Options;
}

/** A copy of `options` without `names`. */
function without(options: Options, ...names: (keyof Options)[]): Options {
  const copy: Options = { ...options };
  for (const name of names) delete copy[name];
  return copy;
}

const VARIANTS: Variant[] = [
  { name: 'as-is', what: 'the round exactly as a build runs it', apply: (options) => options },
  {
    name: 'model-by-env',
    what: 'no --model: the model in ANTHROPIC_MODEL, as by hand',
    apply: (options, { provider }) => ({ ...without(options, 'model'), env: { ...options.env, ...(provider === undefined ? {} : { ANTHROPIC_MODEL: provider.model }) } }),
  },
  {
    name: 'no-tools-skills',
    what: 'no closed list of tools and no skills (Claude Code\'s default tools; the guard still decides every call)',
    apply: (options) => without(options, 'tools', 'skills'),
  },
  {
    name: 'no-settings',
    what: 'none of the round\'s flag settings (the command-hook guard, deny rules, exclusions); the SDK hooks still guard',
    apply: (options) => without(options, 'settings'),
  },
  {
    name: 'no-hooks',
    what: 'no SDK hooks and no command hook; canUseTool and the closed tools still decide',
    apply: (options) => {
      const copy = without(options, 'hooks');
      if (typeof options.settings === 'object') {
        const settings: Record<string, unknown> = { ...(options.settings as Record<string, unknown>) };
        delete settings.hooks;
        copy.settings = settings as Options['settings'] & object;
      }
      return copy;
    },
  },
  {
    name: 'sdk-spawn',
    what: 'the SDK starts Claude Code itself (not briefstack\'s spawn)',
    apply: (options, { onStderr }) => ({ ...without(options, 'spawnClaudeCodeProcess'), stderr: onStderr }),
  },
  { name: 'no-setting-sources', what: 'settingSources [] (not even the project\'s)', apply: (options) => ({ ...options, settingSources: [] }) },
  {
    name: 'temp-home',
    what: 'an empty temporary HOME too, as by hand (since step 43 a provider round\'s Claude Code config folder is already briefstack\'s own, with no sign-in)',
    apply: (options, { tempHome }) => ({ ...options, env: { ...options.env, HOME: tempHome, ...(process.platform === 'win32' ? { USERPROFILE: tempHome } : {}) } }),
  },
  {
    name: 'fewer-env',
    what: `without ${EXTRA_ENV.join(', ')}`,
    apply: (options) => ({ ...options, env: Object.fromEntries(Object.entries(options.env ?? {}).filter(([name]) => !EXTRA_ENV.includes(name))) }),
  },
];

interface Seen {
  init?: string;
  result?: string;
  succeeded: boolean;
  exit?: string;
  stderr: StderrTail;
}

/** The SDK's query, watched: its init and result messages, and every message passed on as it came. */
function watched(q: Query, seen: Seen, secrets: readonly string[]): Query {
  const observe = (message: SDKMessage): void => {
    if (message.type === 'system' && message.subtype === 'init') {
      const init = message as unknown as { model?: unknown; permissionMode?: unknown };
      seen.init = `model ${String(init.model)}, permission mode ${String(init.permissionMode)}`;
    }
    if (message.type === 'result') {
      const failed = resultError(message, secrets);
      seen.result = failed ?? 'success, is_error false';
      if (failed === undefined) seen.succeeded = true;
    }
  };
  return new Proxy(q, {
    get(target, prop) {
      if (prop === 'next') {
        return async (...args: [] | [unknown]) => {
          const step = await target.next(...(args as []));
          if (step.done !== true) observe(step.value);
          return step;
        };
      }
      if (prop === Symbol.asyncIterator) {
        return function (this: unknown) {
          return this;
        };
      }
      const value = Reflect.get(target, prop, target) as unknown;
      return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    },
  }) as Query;
}

const check = startCheck();
let ok = true;
const rows: { name: string; works: boolean; line: string }[] = [];

try {
  const name = option('--provider');
  const withClaude = process.argv.includes('--claude');
  if (name === undefined && !withClaude) throw new Error('Give --provider <name> (one of reserveProviders in your config.json), --claude, or both.');
  const maxText = option('--max');
  const max = maxText === undefined ? VARIANTS.length : Number(maxText);
  if (!Number.isInteger(max) || max < 1 || max > VARIANTS.length) throw new Error(`--max takes a whole number from 1 to ${VARIANTS.length}.`);
  // Read before the sandbox moves BRIEFSTACK_HOME: the user's own config, read only.
  // Only with --provider: a --claude run alone needs nothing from it.
  const userConfig = name === undefined ? {} : await readConfig(configFilePath(systemPathEnv()));
  const provider = name === undefined ? undefined : reserveProvidersOf(userConfig).find((entry) => entry.name === name);
  if (name !== undefined && provider === undefined) throw new Error(`No reserve provider "${name}" in your config.json.`);
  // The provider rounds' credential scrub as your config.json sets it (step 43); the sandbox's home has no config.json.
  const scrub = providerScrubOf(userConfig);
  const secrets = provider === undefined ? [] : [await readProviderKey(provider)];
  if (provider !== undefined) {
    console.log(`Provider ${provider.name}: ${provider.baseUrl}, model ${provider.model}${provider.smallModel === undefined ? '' : `, small model ${provider.smallModel}`}, its file ${provider.keyFile}: read, and its content never printed.`);
    console.log(scrub ? 'Subprocess scrub: on (config.json\'s providerSubprocessScrub absent or true; on Linux it needs bubblewrap).' : 'Subprocess scrub: OFF (config.json sets "providerSubprocessScrub": false; every command these rounds ask for is denied anyway).');
  }

  const box = await sandbox('diagnose-round');
  check.add(() => box.cleanup());
  console.log(`Work folder: ${box.dir}`);
  const emptyHooks = path.join(box.dir, 'empty-hooks');
  await mkdir(emptyHooks, { recursive: true });
  await writeFile(path.join(box.project, 'CLAUDE.md'), '# diagnosis\n\nA tiny project for one round.\n', 'utf8');
  await writeFile(path.join(box.project, 'README.md'), '# diagnosis\n', 'utf8');
  await git(box.project, ['init', '--quiet', '-b', 'main'], emptyHooks);
  await git(box.project, ['config', 'core.autocrlf', 'false'], emptyHooks);
  await git(box.project, ['add', '-A'], emptyHooks);
  await git(box.project, ['commit', '--quiet', '--no-verify', '-m', 'A tiny project'], emptyHooks);
  const pathEnv = systemPathEnv();

  /** One round with the real runner, its options changed by `variant`. */
  const round = async (n: number, variant: Variant, on: ReserveProvider | undefined): Promise<boolean> => {
    const seen: Seen = { succeeded: false, stderr: new StderrTail() };
    const tempHome = await mkdtemp(path.join(box.dir, 'home-'));
    const query: QueryFn = (params) => {
      const changed = variant.apply({ ...(params.options as Options) }, { ...(on === undefined ? {} : { provider: on }), tempHome, onStderr: (chunk) => seen.stderr.push(chunk) });
      const spawn = changed.spawnClaudeCodeProcess;
      const options: Options =
        spawn === undefined
          ? changed
          : {
              ...changed,
              // The runner's own spawn, also read here: its stderr and its exit.
              spawnClaudeCodeProcess: (spawnOptions) => {
                const child = spawn(spawnOptions);
                (child as unknown as { stderr?: NodeJS.ReadableStream | null }).stderr?.on('data', (chunk: Buffer | string) => seen.stderr.push(chunk));
                child.on('exit', (code, signal) => {
                  seen.exit = code !== null ? String(code) : (signal ?? 'unknown');
                });
                return child as SpawnedProcess;
              },
            };
      return check.query(watched(sdkQuery({ prompt: params.prompt, options }), seen, secrets));
    };
    const id = `diag${String(n).padStart(2, '0')}-0000`;
    const taskDir = path.join(box.home, 'tasks', id);
    await mkdir(path.join(taskDir, 'approvals'), { recursive: true });
    const runner = new TaskSdkRunner({ pathEnv, lang: 'en', query, providerScrub: async () => scrub });
    let finish = (): void => undefined;
    const handle = runner.start({
      taskId: id,
      project: 'diagnosis',
      round: 1,
      prompt: PROMPT,
      worktree: box.project,
      // On Claude: a task round's auto mode wants a model that has it; sonnet at effort low is a short round.
      model: on === undefined ? 'sonnet' : on.model,
      effort: 'low',
      sessionsDir: box.sessions,
      skills: [],
      restrictions: { deny: [], ask: [] },
      rulesFile: path.join(taskDir, 'guard.json'),
      approvalsDir: path.join(taskDir, 'approvals'),
      // Nobody is asked: every shell command or web request is denied.
      approvals: new TaskApprovals(path.join(taskDir, 'approvals'), async () => 'deny'),
      unattended: true,
      ...(on === undefined ? {} : { provider: on }),
      io: {
        askQuestions: async () => ({ decision: 'cancel' }),
        // The round ends after its first turn, as a build's does.
        emit: (event) => {
          if (event.kind === 'status' && event.status === 'turnEnded') finish();
        },
      },
    });
    finish = () => handle.finish();
    const timer = setTimeout(() => void handle.stop(), ROUND_MS);
    let outcome: TaskRunnerOutcome;
    try {
      outcome = await handle.done;
    } finally {
      clearTimeout(timer);
    }
    const works = seen.init !== undefined && seen.succeeded;
    const reason = outcome.kind === 'failed' ? hideSecrets(outcome.error, secrets) : '';
    const lines = stderrLines(seen.stderr.value(), secrets);
    const exitText = seen.exit ?? (/exited with code (\d+)/.exec(reason)?.[1] ?? 'not seen');
    const summary = outcome.kind === 'ended' && outcome.summary !== undefined ? hideSecrets(outcome.summary, secrets).slice(0, 200) : undefined;
    console.log(`\n${works ? 'WORKS' : 'FAILS'}  ${n}. ${variant.name} (${on === undefined ? 'Claude' : on.name}): ${variant.what}`);
    console.log(`   init: ${seen.init ?? 'none'}`);
    console.log(`   result: ${seen.result ?? 'none'}`);
    console.log(`   exit code: ${exitText}`);
    console.log(`   outcome: ${outcome.kind}${summary === undefined ? '' : `, "${summary}"`}`);
    if (reason !== '') console.log(reason.split('\n').map((line) => `   | ${line}`).join('\n'));
    console.log(lines === undefined ? '   stderr: nothing' : `   stderr, last lines:\n${lines.split('\n').map((line) => `   > ${line}`).join('\n')}`);
    rows.push({ name: `${n}. ${variant.name} (${on === undefined ? 'Claude' : on.name})`, works, line: `init ${seen.init === undefined ? 'no' : 'yes'}, result ${seen.result ?? 'none'}, exit ${exitText}` });
    return works;
  };

  let n = 0;
  const first = VARIANTS[0] as Variant;
  if (withClaude) {
    n += 1;
    const claudeWorks = await round(n, first, undefined);
    if (!claudeWorks) ok = false;
  }
  if (provider !== undefined) {
    let found: string | undefined;
    for (const variant of VARIANTS.slice(0, max)) {
      n += 1;
      if (await round(n, variant, provider)) {
        found = variant.name;
        break;
      }
    }
    console.log(found === undefined ? `\nNo round on ${provider.name} worked in the ${max} tried.` : found === 'as-is' ? `\nThe round as a build runs it worked on ${provider.name}: nothing to take away.` : `\nThe first round that worked on ${provider.name}: ${found}. What it takes away is the difference to look at.`);
    if (found !== 'as-is') ok = false;
  }
} catch (error) {
  check.fail(error);
} finally {
  await check.close();
}
console.log('\nSummary');
for (const row of rows) console.log(`${row.works ? 'WORKS' : 'FAILS'}  ${row.name}: ${row.line}`);
process.exit(check.exitCode(ok));
