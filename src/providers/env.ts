import { mkdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { BriefstackError } from '../errors.js';
import type { ReserveProvider } from './config.js';

/**
 * A reserve provider's round (phase 12; PLAN-phase-12 §1, 10; decisions.md,
 * "Phase 12: H0", 3): the round's clean environment with every Anthropic
 * credential taken out, and the provider's base URL, key and models put in.
 * The key is read from its file when the round starts and goes only into
 * that round's environment: never stored, logged, shown or returned.
 */

/** The longest key file read. A key is short; anything longer is not one. */
export const MAX_KEY_BYTES = 4096;

/**
 * What decides where Claude Code sends a request and with which credential:
 * every `ANTHROPIC_*` (keys, tokens, base URL, custom headers, model
 * aliases), the cloud provider switches and their auth skips, and the
 * long-lived sign-in tokens (code.claude.com/docs/en/authentication and
 * /env-vars). None of the user's own may reach a provider's round.
 */
export function isAnthropicCredential(name: string): boolean {
  // The user's client certificate for Anthropic is theirs too: it is not presented to a provider (review of M4, 4).
  return name.startsWith('ANTHROPIC_') || /^CLAUDE_CODE_(?:USE_|SKIP_[A-Z_]*AUTH$|OAUTH_|CLIENT_(?:CERT|KEY|KEY_PASSPHRASE)$)/.test(name);
}

/** What a provider's round sets besides the provider (phase 12, step 43). */
export interface ProviderRoundSettings {
  /** `config.json`'s `providerSubprocessScrub` (on unless turned off). */
  scrub: boolean;
  /** Claude Code's configuration folder for the round: briefstack's own, never the user's (`providerConfigDir`). */
  configDir: string;
  /** Claude Code's retries of a refused request (phase 13, M4): a free worker's round sets `FREE_WORKER_MAX_RETRIES`. */
  maxRetries?: number;
}

/**
 * Claude Code's retries of a refused API request in a free worker's round
 * (phase 13, M4; decisions.md, "Phase 13: H0", 10). Claude Code retries 10
 * times by default, each one a request against the worker's daily budget,
 * and on a rate limit each one is refused as the first was. One retry still
 * gets past a brief blip; briefstack does the rest: it waits a minute and
 * runs the card again from its base, then gives the card to Claude.
 */
export const FREE_WORKER_MAX_RETRIES = 1;

/**
 * Claude Code's configuration folder for every reserve provider's round
 * (phase 12, step 43): `<briefstack home>/providers/claude-config`, which
 * holds no sign-in. The user's own folder (`~/.claude`, or their
 * `CLAUDE_CONFIG_DIR`) keeps the Claude plan's `/login`; Claude Code keeps
 * credentials per configuration folder (code.claude.com/docs/en/
 * authentication: "Each directory has its own settings, session history,
 * and claude.ai login or API key"), so a round there cannot use, or send,
 * the plan's session, whatever the provider's address.
 */
export function providerConfigDir(home: string, pathApi: Pick<typeof path, 'join'> = path): string {
  return pathApi.join(home, 'providers', 'claude-config');
}

/** The credentials file Claude Code keeps in a configuration folder on Linux and Windows (and macOS's fallback). */
export const CREDENTIALS_FILE = '.credentials.json';

/**
 * Makes the provider rounds' configuration folder (owner-only when it is
 * new, where the system has modes; on Windows it takes the briefstack
 * home's permissions) and refuses it when it holds a sign-in file, which
 * only a `/login` run by hand with `CLAUDE_CONFIG_DIR` pointed at it can
 * leave: the round would then not be free of the user's credentials. On
 * macOS such a sign-in goes to the Keychain and is not seen here.
 */
export async function prepareProviderConfigDir(dir: string): Promise<void> {
  try {
    await mkdir(dir, { recursive: true, mode: 0o700 });
  } catch (error) {
    throw new BriefstackError('provider.configDirUnusable', { dir, detail: error instanceof Error ? error.message : String(error) });
  }
  const signedIn = await stat(path.join(dir, CREDENTIALS_FILE)).then(
    () => true,
    () => false,
  );
  if (signedIn) throw new BriefstackError('provider.configDirSignedIn', { dir });
}

/** The round's environment on `provider`, from the clean environment every round gets. */
export function providerEnvironment(clean: Readonly<Record<string, string | undefined>>, provider: ReserveProvider, key: string, settings: ProviderRoundSettings): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {};
  for (const [name, value] of Object.entries(clean)) {
    if (value === undefined || isAnthropicCredential(name)) continue;
    // A free worker's retry settings come from here only (phase 13, M4): `CLAUDE_CODE_RETRY_WATCHDOG` would keep
    // retrying a 429 past the cap, a request each time (decisions.md, "Phase 13: H0", 10). The reserve's are as before.
    if (settings.maxRetries !== undefined && (name === 'CLAUDE_CODE_MAX_RETRIES' || name === 'CLAUDE_CODE_RETRY_WATCHDOG')) continue;
    env[name] = value;
  }
  const small = provider.smallModel ?? provider.model;
  return {
    ...env,
    ANTHROPIC_BASE_URL: provider.baseUrl,
    // "Sent as the Authorization: Bearer header" (authentication precedence): what DeepSeek, Kimi and OpenRouter document.
    ANTHROPIC_AUTH_TOKEN: key,
    // Empty on purpose, not only absent: OpenRouter's Claude Code guide asks for it "explicitly empty", so that Claude
    // Code never falls back to authenticating against Anthropic (decisions.md, "Phase 12: OpenRouter").
    ANTHROPIC_API_KEY: '',
    ANTHROPIC_DEFAULT_OPUS_MODEL: provider.model,
    ANTHROPIC_DEFAULT_SONNET_MODEL: provider.model,
    ANTHROPIC_DEFAULT_FABLE_MODEL: provider.model,
    ANTHROPIC_DEFAULT_HAIKU_MODEL: small,
    // Claude Code's own folder for the round, with no sign-in in it (step 43): the plan's `/login` stays in the user's.
    CLAUDE_CONFIG_DIR: settings.configDir,
    CLAUDE_CODE_SUBAGENT_MODEL: small,
    // No telemetry, error reports or update checks towards Anthropic from a round that is not on Anthropic.
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    // Credentials out of the environment of the commands, hooks and MCP servers Claude Code starts; Claude Code keeps
    // them for its own requests (code.claude.com/docs/en/env-vars; review of M4, I1). The key is still readable in its
    // file by whatever the service user runs: the outbound allowlist and the provider's spending cap are the
    // protection (BRIEF-phase-12 §2, 3). On Linux the scrub also runs commands in their own PID namespace, which needs
    // bubblewrap, and Claude Code does not start without it; a hardened container cannot create namespaces. There the
    // user turns it off in config.json, explicitly and with a warning on the page (decisions.md, "Phase 12: the user's
    // decisions", 2026-12-05): `0`, not absent, which the documentation reads as off and which Claude Code 2.1.337
    // also needs where it would turn the scrub on by itself (under GitHub Actions).
    CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: settings.scrub ? '1' : '0',
    ...(settings.maxRetries === undefined ? {} : { CLAUDE_CODE_MAX_RETRIES: String(settings.maxRetries) }),
  };
}

/**
 * Whether what Claude Code wrote to stderr says it could not start because
 * of the scrub (bubblewrap missing or unable to make a namespace): the
 * round's reason then names the option (phase 12, step 43).
 */
export function scrubBlockedStart(stderr: string): boolean {
  return /SUBPROCESS_ENV_SCRUB|bubblewrap|\bbwrap\b/i.test(stderr);
}

/**
 * Whether a provider's key file is there and could hold a key, by its size
 * only: its content is not read. Over `MAX_KEY_BYTES` it is not a key file
 * (a round would refuse it; review of M4, 5).
 */
export async function keyFileState(keyFile: string): Promise<'present' | 'missing' | 'empty' | 'tooLarge'> {
  try {
    const info = await stat(keyFile);
    if (!info.isFile()) return 'missing';
    if (info.size === 0) return 'empty';
    return info.size > MAX_KEY_BYTES ? 'tooLarge' : 'present';
  } catch {
    return 'missing';
  }
}

/**
 * Reads a provider's key, at a round's start only: the file's text without
 * a byte-order mark and surrounding white space, on one line. Errors name
 * the provider and the file, never what it holds.
 */
export async function readProviderKey(provider: ReserveProvider): Promise<string> {
  let text: string;
  try {
    const info = await stat(provider.keyFile);
    if (!info.isFile() || info.size > MAX_KEY_BYTES) throw new Error('not a key file');
    text = await readFile(provider.keyFile, 'utf8');
  } catch {
    throw new BriefstackError('provider.keyUnreadable', { name: provider.name, file: provider.keyFile });
  }
  const key = (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).trim();
  if (key === '' || /[\r\n]/.test(key)) throw new BriefstackError('provider.keyUnreadable', { name: provider.name, file: provider.keyFile });
  return key;
}
