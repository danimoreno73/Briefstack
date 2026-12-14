import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DEFAULT_CODEX_MAX_CALLS, DEFAULT_CODEX_MODE, isCodexMaxCalls, isCodexSandboxMode, type CodexSandboxMode } from '../codex/limits.js';
import { MAX_FREE_DIFF_LINES } from '../builds/freeFilter.js';
import { BriefstackError, type FieldExpectation } from '../errors.js';
import { isLang, type Lang } from '../i18n/index.js';
import {
  DEFAULT_IMPLEMENT_MINUTES,
  DEFAULT_IMPLEMENT_TOOL_CALLS,
  DEFAULT_MAX_ACTIVE_CREATIONS,
  DEFAULT_USAGE_WARN_FIVE_HOUR,
  DEFAULT_USAGE_WARN_WEEK,
  DEFAULT_WORKER_MAX_CARDS,
  isImplementMinutes,
  isImplementToolCalls,
  isWorkerDailyRequests,
  isWorkerMaxCards,
  MAX_BUILD_SLOTS,
} from './limits.js';

export { MAX_BUILD_SLOTS } from './limits.js';
import { toAbsolute, type PathEnv } from './paths.js';
import { parseReserveProviders, type ReserveProvider } from '../providers/config.js';

/**
 * What a web creation does with a permission request: ask the user in the
 * browser, or deny it and record the denial (unattended runs).
 */
export const PERMISSION_POLICIES = ['ask', 'unattended'] as const;
export type PermissionPolicy = (typeof PERMISSION_POLICIES)[number];
export const DEFAULT_PERMISSION_POLICY: PermissionPolicy = 'ask';

export function isPermissionPolicy(value: unknown): value is PermissionPolicy {
  return typeof value === 'string' && (PERMISSION_POLICIES as readonly string[]).includes(value);
}

export { DEFAULT_MAX_ACTIVE_CREATIONS, DEFAULT_USAGE_WARN_FIVE_HOUR, DEFAULT_USAGE_WARN_WEEK, MANY_CREATIONS_NOTE_ABOVE } from './limits.js';


/** Contents of `<briefstack home>/config.json`. Every field is optional. */
export interface BriefstackConfig {
  activeProfile?: string;
  libraryDir?: string;
  projectsDir?: string;
  lang?: Lang;
  /** Absent means `ask`. */
  permissionPolicy?: PermissionPolicy;
  /** A whole number from 1 up; absent means `DEFAULT_MAX_ACTIVE_CREATIONS`. */
  maxActiveCreations?: number;
  /** Percent of the 5-hour window above which a start shows a warning; absent means the default. */
  usageWarnFiveHour?: number;
  /** Percent of the week above which a start shows a warning; absent means the default. */
  usageWarnWeek?: number;
  /** Whether task sessions may get `delegate_to_codex` (phase 8); absent means off. */
  codexEnabled?: boolean;
  /** Codex's Windows sandbox mode; absent means `DEFAULT_CODEX_MODE`. */
  codexMode?: CodexSandboxMode;
  /** Codex calls per task round, 1 to 10; absent means `DEFAULT_CODEX_MAX_CALLS`. */
  codexMaxCalls?: number;
  /** The implement step's minutes (phase 10), 5 to 120; absent means the default. */
  implementMaxMinutes?: number;
  /** The implementer's tool calls (phase 10), 20 to 1000; absent means the default. */
  implementMaxToolCalls?: number;
  /** Reserve providers a build may go on with at the usage threshold (phase 12); written by hand, never by the page. */
  reserveProviders?: ReserveProvider[];
  /**
   * Whether a reserve provider's round asks Claude Code to scrub credentials from the environment of the commands it
   * starts (phase 12, step 43); absent means on. Off, the approved commands see the provider's key in their
   * environment: for a machine where the scrub cannot run (on Linux it needs bubblewrap). Written by hand, never by
   * the page, which shows it.
   */
  providerSubprocessScrub?: boolean;
  /** Builds a restart interrupted resume by themselves at the next start (phase 12); absent means off. */
  buildsAutoResume?: boolean;
  /** The most cards a build runs at once on this machine, 1 to 4 (phase 12); absent means 4, the build's own maximum. */
  buildSlotsCap?: number;
  /**
   * Codex as a free worker of builds (phase 13): off when absent. Written by
   * hand only, in local and server mode: no page or API writes it. Nothing
   * runs Codex on a build's card before M3 (BRIEF-phase-13 §2.9).
   */
  codexWorker?: CodexWorkerConfig;
  /**
   * Fix rounds a free worker gets on its card after a failed check (phase
   * 13, M5), 0 to 2; absent means 1. Then Claude redoes the card from
   * scratch. Written by hand.
   */
  freeFixRounds?: number;
  /**
   * The most changed lines (added and removed) a free worker's diff may have
   * before the fixed filter rejects it (phase 13, M5), 1 to 100000; absent
   * means `DEFAULT_FREE_DIFF_MAX_LINES`. Written by hand.
   */
  freeDiffMaxLines?: number;
}

/** A free worker's fix rounds before Claude redoes its card (phase 13, M5; BRIEF-phase-13 §2.8: one). */
export const DEFAULT_FREE_FIX_ROUNDS = 1;
export const MAX_FREE_FIX_ROUNDS = 2;

export function isFreeFixRounds(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= MAX_FREE_FIX_ROUNDS;
}

/** The free workers' quality settings (phase 13, M5), with their defaults. */
export function freeQualityOf(config: BriefstackConfig, defaultMaxLines: number): { fixRounds: number; diffMaxLines: number } {
  return { fixRounds: config.freeFixRounds ?? DEFAULT_FREE_FIX_ROUNDS, diffMaxLines: config.freeDiffMaxLines ?? defaultMaxLines };
}

/** `codexWorker` in `config.json` (phase 13). */
export interface CodexWorkerConfig {
  enabled: boolean;
  /** The most cards at once, 1 to 4; `DEFAULT_WORKER_MAX_CARDS` when absent. */
  maxCards?: number;
  /** A cap on its requests a day; none when absent (its own 5-hour and weekly limits are what it answers with). */
  dailyRequests?: number;
}

const CODEX_WORKER_FIELDS = new Set(['enabled', 'maxCards', 'dailyRequests']);

/** The `codexWorker` field, or `undefined` when it is not a valid one: an object with only its fields, `enabled` a boolean. */
export function parseCodexWorker(value: unknown): CodexWorkerConfig | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  if (Object.keys(raw).some((key) => !CODEX_WORKER_FIELDS.has(key))) return undefined;
  if (typeof raw.enabled !== 'boolean') return undefined;
  if (raw.maxCards !== undefined && !isWorkerMaxCards(raw.maxCards)) return undefined;
  if (raw.dailyRequests !== undefined && !isWorkerDailyRequests(raw.dailyRequests)) return undefined;
  return {
    enabled: raw.enabled,
    ...(raw.maxCards === undefined ? {} : { maxCards: raw.maxCards }),
    ...(raw.dailyRequests === undefined ? {} : { dailyRequests: raw.dailyRequests }),
  };
}

/** Codex as a free worker, with the defaults: off, one card at once, no daily cap of briefstack's own. */
export function codexWorkerOf(config: BriefstackConfig): { enabled: boolean; maxCards: number; dailyRequests?: number } {
  const worker = config.codexWorker;
  return {
    enabled: worker?.enabled === true,
    maxCards: worker?.maxCards ?? DEFAULT_WORKER_MAX_CARDS,
    ...(worker?.dailyRequests === undefined ? {} : { dailyRequests: worker.dailyRequests }),
  };
}


export function isSlotsCap(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= MAX_BUILD_SLOTS;
}

/** The builds' settings of a server (phase 12): auto-resume (off by default) and the cap on slots (4 by default). */
export function buildsSettingsOf(config: BriefstackConfig): { autoResume: boolean; slotsCap: number } {
  return { autoResume: config.buildsAutoResume === true, slotsCap: config.buildSlotsCap ?? MAX_BUILD_SLOTS };
}

/** The configured reserve providers; none when the config sets none. */
export function reserveProvidersOf(config: BriefstackConfig): ReserveProvider[] {
  return config.reserveProviders ?? [];
}

/** Whether reserve-provider rounds scrub credentials from their commands' environment (phase 12, step 43): on unless the config turns it off. */
export function providerScrubOf(config: BriefstackConfig): boolean {
  return config.providerSubprocessScrub !== false;
}

/** The implement step's bounds, with the defaults (30 minutes, 150 tool calls). */
export function implementBoundsOf(config: BriefstackConfig): { maxMinutes: number; maxToolCalls: number } {
  return { maxMinutes: config.implementMaxMinutes ?? DEFAULT_IMPLEMENT_MINUTES, maxToolCalls: config.implementMaxToolCalls ?? DEFAULT_IMPLEMENT_TOOL_CALLS };
}

/** The config's Codex settings, with the defaults (off, `unelevated`, 5 calls per round). */
export function codexSettingsOf(config: BriefstackConfig): { enabled: boolean; mode: CodexSandboxMode; maxCalls: number } {
  return { enabled: config.codexEnabled === true, mode: config.codexMode ?? DEFAULT_CODEX_MODE, maxCalls: config.codexMaxCalls ?? DEFAULT_CODEX_MAX_CALLS };
}

/** The thresholds of the plan-usage warning. */
export function usageWarningOf(config: BriefstackConfig): { fiveHour: number; week: number } {
  return { fiveHour: config.usageWarnFiveHour ?? DEFAULT_USAGE_WARN_FIVE_HOUR, week: config.usageWarnWeek ?? DEFAULT_USAGE_WARN_WEEK };
}

export function isPercent(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= 100;
}

/** The config's permission policy, `ask` when it sets none. */
export function permissionPolicyOf(config: BriefstackConfig): PermissionPolicy {
  return config.permissionPolicy ?? DEFAULT_PERMISSION_POLICY;
}

/** The config's limit of active creations, the default when it sets none. */
export function maxActiveCreationsOf(config: BriefstackConfig): number {
  return config.maxActiveCreations ?? DEFAULT_MAX_ACTIVE_CREATIONS;
}

export function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

export interface ResolvedPaths {
  /** `BRIEFSTACK_HOME`, or `~/.briefstack`. */
  home: string;
  configFile: string;
  /** User usage presets, merged over the base ones by name. */
  userProfilesFile: string;
  sessionsDir: string;
  /** `BRIEFSTACK_LIBRARY` > config `libraryDir` > `<home>/library`. */
  libraryDir: string;
  /** Config `projectsDir` > `~/briefstack-projects`. */
  projectsDir: string;
}

const CONFIG_FILE = 'config.json';

function absoluteOrThrow(value: string, source: string, pathEnv: PathEnv): string {
  const resolved = toAbsolute(value, pathEnv);
  if (resolved === undefined) {
    throw new BriefstackError('config.relativePath', { source, value });
  }
  return resolved;
}

function nonEmpty(value: string | undefined): string | undefined {
  return value !== undefined && value.trim() !== '' ? value : undefined;
}

/** Briefstack's own folder. Needed before the config can be read. */
export function resolveHome(pathEnv: PathEnv): string {
  const fromEnv = nonEmpty(pathEnv.env.BRIEFSTACK_HOME);
  if (fromEnv !== undefined) return absoluteOrThrow(fromEnv, 'BRIEFSTACK_HOME', pathEnv);
  return pathEnv.pathApi.join(pathEnv.homedir, '.briefstack');
}

export function configFilePath(pathEnv: PathEnv): string {
  return pathEnv.pathApi.join(resolveHome(pathEnv), CONFIG_FILE);
}

export function resolvePaths(config: BriefstackConfig, pathEnv: PathEnv): ResolvedPaths {
  const { pathApi } = pathEnv;
  const home = resolveHome(pathEnv);

  const libraryFromEnv = nonEmpty(pathEnv.env.BRIEFSTACK_LIBRARY);
  const libraryDir =
    libraryFromEnv !== undefined
      ? absoluteOrThrow(libraryFromEnv, 'BRIEFSTACK_LIBRARY', pathEnv)
      : config.libraryDir !== undefined
        ? absoluteOrThrow(config.libraryDir, 'libraryDir', pathEnv)
        : pathApi.join(home, 'library');

  const projectsDir =
    config.projectsDir !== undefined
      ? absoluteOrThrow(config.projectsDir, 'projectsDir', pathEnv)
      : pathApi.join(pathEnv.homedir, 'briefstack-projects');

  return {
    home,
    configFile: pathApi.join(home, CONFIG_FILE),
    userProfilesFile: pathApi.join(home, 'usage-profiles.json'),
    sessionsDir: pathApi.join(home, 'sessions'),
    libraryDir,
    projectsDir,
  };
}

function parseObject(text: string, file: string): Record<string, unknown> {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new BriefstackError(
      'config.invalidJson',
      { file, detail: error instanceof Error ? error.message : String(error) },
      { cause: error },
    );
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new BriefstackError('config.notAnObject', { file });
  }
  return raw as Record<string, unknown>;
}

/** Validates known fields. Unknown fields are ignored here and kept on write. */
export function parseConfig(text: string, file: string): BriefstackConfig {
  const raw = parseObject(text, file);
  const config: BriefstackConfig = {};

  const invalid = (field: string, expected: FieldExpectation): never => {
    throw new BriefstackError('config.invalidField', { file, field, expected });
  };
  const readText = (field: 'activeProfile' | 'libraryDir' | 'projectsDir'): void => {
    const value = raw[field];
    if (value === undefined) return;
    if (typeof value !== 'string' || value.trim() === '') invalid(field, 'text');
    config[field] = value as string;
  };

  readText('activeProfile');
  readText('libraryDir');
  readText('projectsDir');
  if (raw.lang !== undefined) {
    if (!isLang(raw.lang)) invalid('lang', 'lang');
    config.lang = raw.lang as Lang;
  }
  if (raw.permissionPolicy !== undefined) {
    if (!isPermissionPolicy(raw.permissionPolicy)) invalid('permissionPolicy', 'permissionPolicy');
    config.permissionPolicy = raw.permissionPolicy as PermissionPolicy;
  }
  if (raw.maxActiveCreations !== undefined) {
    if (!isPositiveInteger(raw.maxActiveCreations)) invalid('maxActiveCreations', 'positiveInteger');
    config.maxActiveCreations = raw.maxActiveCreations as number;
  }
  for (const field of ['usageWarnFiveHour', 'usageWarnWeek'] as const) {
    if (raw[field] === undefined) continue;
    if (!isPercent(raw[field])) invalid(field, 'percent');
    config[field] = raw[field] as number;
  }
  if (raw.codexEnabled !== undefined) {
    if (typeof raw.codexEnabled !== 'boolean') invalid('codexEnabled', 'boolean');
    config.codexEnabled = raw.codexEnabled as boolean;
  }
  if (raw.codexMode !== undefined) {
    if (!isCodexSandboxMode(raw.codexMode)) invalid('codexMode', 'codexMode');
    config.codexMode = raw.codexMode as CodexSandboxMode;
  }
  if (raw.codexMaxCalls !== undefined) {
    if (!isCodexMaxCalls(raw.codexMaxCalls)) invalid('codexMaxCalls', 'codexMaxCalls');
    config.codexMaxCalls = raw.codexMaxCalls as number;
  }
  if (raw.implementMaxMinutes !== undefined) {
    if (!isImplementMinutes(raw.implementMaxMinutes)) invalid('implementMaxMinutes', 'implementMinutes');
    config.implementMaxMinutes = raw.implementMaxMinutes as number;
  }
  if (raw.implementMaxToolCalls !== undefined) {
    if (!isImplementToolCalls(raw.implementMaxToolCalls)) invalid('implementMaxToolCalls', 'implementToolCalls');
    config.implementMaxToolCalls = raw.implementMaxToolCalls as number;
  }
  if (raw.reserveProviders !== undefined) {
    const providers = parseReserveProviders(raw.reserveProviders);
    if (providers === undefined) return invalid('reserveProviders', 'reserveProviders');
    config.reserveProviders = providers;
  }
  if (raw.providerSubprocessScrub !== undefined) {
    if (typeof raw.providerSubprocessScrub !== 'boolean') invalid('providerSubprocessScrub', 'boolean');
    config.providerSubprocessScrub = raw.providerSubprocessScrub as boolean;
  }
  if (raw.buildsAutoResume !== undefined) {
    if (typeof raw.buildsAutoResume !== 'boolean') invalid('buildsAutoResume', 'boolean');
    config.buildsAutoResume = raw.buildsAutoResume as boolean;
  }
  if (raw.buildSlotsCap !== undefined) {
    if (!isSlotsCap(raw.buildSlotsCap)) invalid('buildSlotsCap', 'slotsCap');
    config.buildSlotsCap = raw.buildSlotsCap as number;
  }
  if (raw.codexWorker !== undefined) {
    const worker = parseCodexWorker(raw.codexWorker);
    if (worker === undefined) return invalid('codexWorker', 'codexWorker');
    config.codexWorker = worker;
  }
  if (raw.freeFixRounds !== undefined) {
    if (!isFreeFixRounds(raw.freeFixRounds)) invalid('freeFixRounds', 'freeFixRounds');
    config.freeFixRounds = raw.freeFixRounds as number;
  }
  if (raw.freeDiffMaxLines !== undefined) {
    const lines = raw.freeDiffMaxLines;
    if (typeof lines !== 'number' || !Number.isSafeInteger(lines) || lines < 1 || lines > MAX_FREE_DIFF_LINES) invalid('freeDiffMaxLines', 'freeDiffMaxLines');
    config.freeDiffMaxLines = lines as number;
  }
  return config;
}

async function readTextIfExists(file: string): Promise<string | undefined> {
  try {
    return await readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

/** A missing file is an empty config. */
export async function readConfig(file: string): Promise<BriefstackConfig> {
  const text = await readTextIfExists(file);
  return text === undefined ? {} : parseConfig(text, file);
}

/**
 * Merges `patch` into the file, keeping unknown fields. A field set to
 * `undefined` in the patch is removed. Writes through a temp file + rename.
 */
export async function updateConfig(
  file: string,
  patch: { [K in keyof BriefstackConfig]?: BriefstackConfig[K] | undefined },
): Promise<BriefstackConfig> {
  const text = await readTextIfExists(file);
  const raw = text === undefined ? {} : parseObject(text, file);
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) delete raw[key];
    else raw[key] = value;
  }
  const output = `${JSON.stringify(raw, null, 2)}\n`;
  const config = parseConfig(output, file);

  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  await writeFile(temp, output, 'utf8');
  await renameRetrying(temp, file);
  return config;
}

/**
 * On Windows a rename over a file another request is reading fails for a
 * moment (EPERM, EBUSY, EACCES); it is tried again a few times (phase 10:
 * the Settings page reads the config from several requests at once).
 */
async function renameRetrying(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await rename(from, to);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (attempt >= 9 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) throw error;
      await new Promise((resolve) => setTimeout(resolve, 25 * (attempt + 1)));
    }
  }
}
