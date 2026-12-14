import type { BuildTask } from './types.js';

/**
 * The summary per free worker at the end of a build (phase 13, M5;
 * BRIEF-phase-13 §2.8), from its cards as the build keeps them. Pure: the
 * build's view computes it, so it needs no record of its own and a build
 * read after a restart gives the same.
 */

export interface WorkerSummary {
  /** The provider's name. */
  worker: string;
  /** Cards approved for it at the start. */
  cards: number;
  /** Cards it did that were applied (the filter and the review passed). */
  done: number;
  /** Cards it worked on that Claude then redid from scratch: a rate limit twice, failed checks, the filter or the review. */
  redone: number;
  /** Of those, rejected by the fixed filter. */
  filtered: number;
  /** Of those, `no apto` from the quick review. */
  reviewRejected: number;
  /** Cards it never started: no requests left for a whole card, or exhausted (they ran on Claude). */
  notStarted: number;
  /** Requests it sent for this build's cards (a lower bound). */
  requests: number;
  /** Tokens it used for them (input and output, cache not counted). */
  tokens: number;
}

export interface BuildWorkersSummary {
  workers: WorkerSummary[];
  /** The quick reviews of free workers' cards, on Claude: their calls and tokens (input and output). */
  review: { calls: number; tokens: number };
}

/** The summary of a build's free workers; `undefined` when no card was approved for one. */
export function workersSummary(tasks: readonly BuildTask[]): BuildWorkersSummary | undefined {
  const byWorker = new Map<string, WorkerSummary>();
  const review = { calls: 0, tokens: 0 };
  for (const task of tasks) {
    if (task.review !== undefined) {
      review.calls += task.review.calls;
      review.tokens += task.review.tokens;
    }
    if (task.worker?.kind !== 'provider') continue;
    const name = task.worker.name;
    const entry = byWorker.get(name) ?? { worker: name, cards: 0, done: 0, redone: 0, filtered: 0, reviewRejected: 0, notStarted: 0, requests: 0, tokens: 0 };
    entry.cards += 1;
    entry.requests += task.freeRequests ?? 0;
    entry.tokens += task.freeTokens ?? 0;
    const moved = task.moved;
    if (moved === undefined) {
      // Done there: applied on it (a card the switch sent to Claude instead is not its).
      if (task.state === 'applied' && task.provider === name) entry.done += 1;
    } else if (moved.reason === 'budget' || (moved.reason === 'exhausted' && task.rateLimits === undefined)) {
      // Moved as it started, before any request: an exhausted worker's next card has no rate limit of its own.
      entry.notStarted += 1;
    } else {
      entry.redone += 1;
      if (moved.reason === 'filter') entry.filtered += 1;
      if (moved.reason === 'review') entry.reviewRejected += 1;
    }
    byWorker.set(name, entry);
  }
  if (byWorker.size === 0 && review.calls === 0) return undefined;
  return { workers: [...byWorker.values()], review };
}
