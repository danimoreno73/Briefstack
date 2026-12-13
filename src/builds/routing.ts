import type { StartIssue } from './commands.js';
import type { SensitiveKind } from './sensitive.js';
import type { CardKind, CardWorker } from './types.js';
import { ASSUMED_REQUESTS_PER_CARD } from '../workers/store.js';

/**
 * Routing a build's cards to workers (BRIEF-phase-13 §2.5; phase 13, M2):
 * what the start page proposes, and what a start may approve. Pure: the
 * caller reads the project's switch, the providers and their use today.
 *
 * - A card in a sensitive area runs on Claude, always: the fixed rule wins
 *   over the planner's mark and over the user (the user's decision of
 *   2026-12-12).
 * - With the project's free workers off, every card runs on Claude.
 * - A `simple` card goes to a provider with requests left for a whole card,
 *   the one with the most left first; the rest go to Claude.
 * - Codex runs no card before M3.
 */

/**
 * Requests a card is assumed to need before a worker finished one (phase 13,
 * M2): kept with the counters since M4, which replaces it with the measured
 * mean (BRIEF-phase-13 §2.7); with 50 a day it gives a free provider two
 * cards.
 */
export { ASSUMED_REQUESTS_PER_CARD } from '../workers/store.js';

/**
 * A reserve provider as routing sees it: its name, its requests left today,
 * and (M4) the requests a whole card needs and whether it is exhausted now.
 */
export interface ProviderOffer {
  name: string;
  left: number;
  perCard?: number;
  exhausted?: boolean;
}

export interface CardToRoute {
  kind?: CardKind | undefined;
  sensitive?: SensitiveKind | undefined;
}

/** The worker the start page proposes for each card, in order. */
export function proposeWorkers(cards: readonly CardToRoute[], options: { freeWorkers: boolean; providers: readonly ProviderOffer[] }): CardWorker[] {
  // How many whole cards each provider can still take today.
  const room = new Map(options.providers.map((provider) => [provider.name, provider.exhausted === true ? 0 : Math.max(0, Math.floor(provider.left / Math.max(1, provider.perCard ?? ASSUMED_REQUESTS_PER_CARD)))]));
  return cards.map((card): CardWorker => {
    if (!options.freeWorkers || card.sensitive !== undefined || card.kind !== 'simple') return { kind: 'claude' };
    let best: string | undefined;
    for (const provider of options.providers) {
      const left = room.get(provider.name) ?? 0;
      if (left > 0 && (best === undefined || left > (room.get(best) ?? 0))) best = provider.name;
    }
    if (best === undefined) return { kind: 'claude' };
    room.set(best, (room.get(best) ?? 0) - 1);
    return { kind: 'provider', name: best };
  });
}

/**
 * The problems of the workers a start sends (phase 13, M2), each a code the
 * page translates. `workers` absent means every card on Claude, as in 1.4.x.
 */
export function workerIssues(cards: readonly CardToRoute[], workers: readonly CardWorker[] | undefined, options: { freeWorkers: boolean; providers: readonly string[] }): StartIssue[] {
  if (workers === undefined) return [];
  if (workers.length !== cards.length) return [{ key: 'workersCount' }];
  const issues: StartIssue[] = [];
  workers.forEach((worker, i) => {
    if (worker.kind === 'claude') return;
    const n = i + 1;
    const sensitive = cards[i]?.sensitive;
    if (sensitive !== undefined) issues.push({ key: 'workerSensitive', n, sensitive });
    else if (!options.freeWorkers) issues.push({ key: 'workerOff', n });
    else if (worker.kind === 'codex') issues.push({ key: 'workerUnavailable', n });
    else if (!options.providers.includes(worker.name)) issues.push({ key: 'workerUnknown', n });
  });
  return issues;
}
