import type { SpawnedProcess } from '@anthropic-ai/claude-agent-sdk';
import { StderrTail } from '../tasks/roundFailure.js';

/** After the SDK reports a failure, how long the last lines of stderr may take to arrive. */
export const STDERR_SETTLE_MS = 1000;

/**
 * Watches a Claude Code process that briefstack spawned itself (phase 12,
 * steps 42 and 43): keeps the end of what it writes to stderr and how it
 * exited. The SDK reads stderr only from a process it spawns itself; with
 * `spawnClaudeCodeProcess` nobody would, so a Claude Code that writes more
 * than the pipe holds would block, and its errors would not say why.
 * Reading it here drains the pipe; nothing else about the process changes.
 */
export class ClaudeProcessWatch {
  readonly stderr = new StderrTail();
  exit: { code: number | null; signal: string | null } | undefined;
  /** Whether a process was watched at all: an error before any is not Claude Code's. */
  started = false;
  private closed: Promise<void> = Promise.resolve();

  /** Starts reading `child`'s stderr and noting its exit; returns `child` as it was. */
  watch(child: SpawnedProcess): SpawnedProcess {
    this.started = true;
    const stderr = (child as unknown as { stderr?: NodeJS.ReadableStream | null }).stderr;
    if (stderr !== undefined && stderr !== null) {
      stderr.on('data', (chunk: Buffer | string) => this.stderr.push(chunk));
      stderr.on('error', () => undefined);
      this.closed = new Promise((resolve) => {
        stderr.once('end', () => resolve());
        stderr.once('close', () => resolve());
      });
    }
    // A test's stand-in may be a bare object with a pid only.
    if (typeof child.on === 'function') {
      child.on('exit', (code, signal) => {
        this.exit = { code, signal };
      });
    }
    return child;
  }

  /** Waits for stderr to end, at most `ms`: the SDK may report the failure before the last lines arrive. */
  async settled(ms = STDERR_SETTLE_MS): Promise<void> {
    await Promise.race([this.closed, new Promise((resolve) => setTimeout(resolve, ms).unref())]);
  }
}
