import { StringDecoder } from 'node:string_decoder';
import { BriefstackError } from '../errors.js';
import { redactSecretLines } from '../validate/secrets.js';

/**
 * Why a task's round ended with no result (phase 12, step 42): the SDK's
 * message, the exit code, whether Claude Code started the session, its last
 * error result and the last lines it wrote to stderr. The SDK reads stderr
 * only when it spawns Claude Code itself; a round spawns it through
 * `spawnClaudeCodeProcess` (to end its whole process tree), so the runner
 * keeps the tail itself, which also drains the pipe.
 *
 * Every text is cut to a size the task's record and the build's card can
 * hold, the provider's key is taken out wherever it appears, and lines that
 * look like a secret are redacted, as everywhere else.
 */

/** How much of stderr is kept while the session runs. */
export const STDERR_KEEP_CHARS = 16_000;
/** The lines of stderr a reason keeps, at most, and their length together. */
export const STDERR_LINES = 20;
export const STDERR_MAX_CHARS = 1200;
const LINE_MAX_CHARS = 300;
const MESSAGE_MAX_CHARS = 300;
const RESULT_MAX_CHARS = 400;
const HIDDEN = '[redacted]';

/** The end of what a process wrote to stderr, kept as it arrives. */
export class StderrTail {
  private text = '';
  private cut = false;
  private readonly decoder = new StringDecoder('utf8');

  push(chunk: Buffer | string): void {
    this.text += typeof chunk === 'string' ? chunk : this.decoder.write(chunk);
    if (this.text.length > 2 * STDERR_KEEP_CHARS) {
      this.text = this.text.slice(-STDERR_KEEP_CHARS);
      this.cut = true;
    }
  }

  /** What was kept. Once cut, the first line is dropped: it may start in the middle of a secret. */
  value(): string {
    if (!this.cut) return this.text;
    const newline = this.text.indexOf('\n');
    return newline === -1 ? '' : this.text.slice(newline + 1);
  }
}

/** `text` with each of `secrets` replaced, then every line that looks like a secret redacted. */
export function hideSecrets(text: string, secrets: readonly string[]): string {
  let out = text;
  for (const secret of secrets) if (secret.length >= 4) out = out.split(secret).join(HIDDEN);
  return redactSecretLines(out);
}

const cutTo = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max)}…` : text);

/** The last non-empty lines of `text`, secrets hidden, each and all of them cut; `undefined` when there are none. */
export function stderrLines(text: string, secrets: readonly string[]): string | undefined {
  const lines = hideSecrets(text, secrets)
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.trim() !== '')
    .map((line) => cutTo(line, LINE_MAX_CHARS));
  let kept = lines.slice(-STDERR_LINES);
  while (kept.length > 1 && kept.join('\n').length > STDERR_MAX_CHARS) kept = kept.slice(1);
  const joined = kept.join('\n');
  if (joined === '') return undefined;
  return joined.length > STDERR_MAX_CHARS ? joined.slice(-STDERR_MAX_CHARS) : joined;
}

/**
 * A result message that is not a success, in one line: its subtype, the API's
 * status and its errors (or its text). `undefined` for a successful result.
 */
export function resultError(message: unknown, secrets: readonly string[]): string | undefined {
  if (typeof message !== 'object' || message === null) return undefined;
  const fields = message as { subtype?: unknown; is_error?: unknown; api_error_status?: unknown; errors?: unknown; result?: unknown };
  // The SDK always names the subtype; a result without one is read as a success unless it says it is an error.
  if (fields.is_error !== true && (fields.subtype === undefined || fields.subtype === 'success')) return undefined;
  const parts = [`${typeof fields.subtype === 'string' ? fields.subtype : 'unknown'}, is_error ${fields.is_error === true ? 'true' : 'false'}`];
  if (typeof fields.api_error_status === 'number') parts.push(`API status ${fields.api_error_status}`);
  const errors = Array.isArray(fields.errors) ? fields.errors.filter((item): item is string => typeof item === 'string' && item.trim() !== '') : [];
  const text = errors.length > 0 ? errors.join(' | ') : typeof fields.result === 'string' ? fields.result : '';
  const line = `${parts.join(', ')}${text.trim() === '' ? '' : `: ${text.trim().replace(/\s*\r?\n\s*/g, ' ')}`}`;
  return cutTo(hideSecrets(line, secrets), RESULT_MAX_CHARS);
}

/** The round's reason, as an error the runner formats in the user's language. */
export function roundFailedError(params: {
  /** The SDK's error message; absent when the session ran and no turn succeeded. */
  message?: string;
  exit?: { code: number | null; signal: string | null };
  init: boolean;
  result?: string;
  stderr: string;
  secrets: readonly string[];
  /** A provider's round that the credential scrub kept from starting: the reason names config.json's option (step 43). */
  scrubOption?: boolean;
}): BriefstackError<'task.roundFailed'> {
  const exitCode = params.exit === undefined ? undefined : params.exit.code !== null ? String(params.exit.code) : params.exit.signal ?? undefined;
  const stderr = stderrLines(params.stderr, params.secrets);
  return new BriefstackError('task.roundFailed', {
    ...(params.message === undefined ? {} : { message: cutTo(hideSecrets(params.message.trim(), params.secrets), MESSAGE_MAX_CHARS) }),
    ...(exitCode === undefined ? {} : { exitCode }),
    init: params.init,
    ...(params.result === undefined ? {} : { result: params.result }),
    ...(stderr === undefined ? {} : { stderr }),
    ...(params.scrubOption === true ? { scrubOption: true } : {}),
  });
}
