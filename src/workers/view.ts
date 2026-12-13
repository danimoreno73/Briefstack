import { codexWorkerOf, reserveProvidersOf, type BriefstackConfig } from '../config/index.js';
import { workerLimitsOf } from '../providers/config.js';
import { ASSUMED_REQUESTS_PER_CARD, providerKey, requestsToday, utcDay, workerStates, type WorkerKey, type WorkerState } from './store.js';

/**
 * What Settings and the start page show of the free workers (phase 13, M1):
 * each reserve provider with its limits and its requests today, and Codex's
 * setting. No key and no key file path: a worker is named, never reached
 * from here.
 */

export interface ProviderWorkerView {
  kind: 'provider';
  name: string;
  model: string;
  /** The most cards it runs at once (its setting, or the default). */
  maxCards: number;
  /** Its requests a day (its setting, or OpenRouter's lowest free limit). */
  dailyRequests: number;
  /** Requests counted today (UTC): a lower bound (decisions.md, "Phase 13: H0", 12). */
  usedToday: number;
  /** What is left of today's budget, never below 0. */
  left: number;
  /** Requests a whole card needs before one starts on it (phase 13, M4): the assumed 20, or the measured mean with its margin. */
  perCard: number;
  /** The cards it finished, the mean's base (0: the assumed figure). */
  cards: number;
  /** Until when it is exhausted (phase 13, M4), ISO, when that is still ahead. */
  exhaustedUntil?: string;
}

export interface CodexWorkerView {
  kind: 'codex';
  /** As written by hand in `config.json`; off by default. */
  enabled: boolean;
  maxCards: number;
  dailyRequests?: number;
  usedToday: number;
  /** Codex runs no build's card before M3 (BRIEF-phase-13 §2.6; the plan's M3 waits for H0's real result). */
  available: false;
}

export interface WorkersView {
  /** The UTC day the counts belong to. */
  day: string;
  providers: ProviderWorkerView[];
  codex: CodexWorkerView;
}

export async function workersView(config: BriefstackConfig, home: string, now: Date): Promise<WorkersView> {
  const used = await requestsToday(home, now);
  // Phase 13, M4: exhaustion and the mean per card; counters that cannot be read show none (the build then gives no
  // card to a free worker; the page still shows the limits).
  const states = await workerStates(home, now).catch(() => new Map<WorkerKey, WorkerState>());
  const codex = codexWorkerOf(config);
  return {
    day: utcDay(now),
    providers: reserveProvidersOf(config).map((provider) => {
      const limits = workerLimitsOf(provider);
      const usedToday = used.get(providerKey(provider.name)) ?? 0;
      const state = states.get(providerKey(provider.name));
      return {
        kind: 'provider',
        name: provider.name,
        model: provider.model,
        ...limits,
        usedToday,
        left: Math.max(0, limits.dailyRequests - usedToday),
        perCard: state?.perCard ?? ASSUMED_REQUESTS_PER_CARD,
        cards: state?.cards ?? 0,
        ...(state?.exhaustedUntil === undefined ? {} : { exhaustedUntil: state.exhaustedUntil.toISOString() }),
      };
    }),
    codex: { kind: 'codex', enabled: codex.enabled, maxCards: codex.maxCards, ...(codex.dailyRequests === undefined ? {} : { dailyRequests: codex.dailyRequests }), usedToday: used.get('codex') ?? 0, available: false },
  };
}
