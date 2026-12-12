import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { codexWorkerOf, parseConfig, parseCodexWorker } from '../../src/config/index.js';
import { DEFAULT_WORKER_DAILY_REQUESTS, DEFAULT_WORKER_MAX_CARDS } from '../../src/config/limits.js';
import { parseReserveProviders, providerView, workerLimitsOf } from '../../src/providers/config.js';

// Phase 13, M1: free workers' settings in config.json (BRIEF-phase-13 §2.4,
// §2.7 and §2.9): per provider, the most cards at once and its requests a
// day; Codex as a worker, off by default and written by hand only.

const entry = (overrides: Record<string, unknown> = {}) => ({ name: 'openrouter', baseUrl: 'https://openrouter.ai/api', model: 'some/model:free', keyFile: path.resolve('/keys/openrouter'), ...overrides });

describe('a reserve provider as a free worker', () => {
  it('without the two fields reads as in 1.4.x, and its limits are the defaults: one card at once, 50 requests a day', () => {
    const [provider] = parseReserveProviders([entry()]) ?? [];
    expect(provider).toEqual(entry());
    expect(provider).not.toHaveProperty('maxCards');
    expect(provider).not.toHaveProperty('dailyRequests');
    expect(DEFAULT_WORKER_MAX_CARDS).toBe(1);
    expect(DEFAULT_WORKER_DAILY_REQUESTS).toBe(50);
    expect(workerLimitsOf(provider ?? {})).toEqual({ maxCards: 1, dailyRequests: 50 });
  });

  it('takes maxCards from 1 to 4 and dailyRequests from 1 up, and raising the budget is only a config change', () => {
    const [provider] = parseReserveProviders([entry({ maxCards: 2, dailyRequests: 1000 })]) ?? [];
    expect(provider).toMatchObject({ maxCards: 2, dailyRequests: 1000 });
    expect(workerLimitsOf(provider ?? {})).toEqual({ maxCards: 2, dailyRequests: 1000 });
    expect(providerView(provider as never)).toMatchObject({ maxCards: 2, dailyRequests: 1000 });
  });

  it.each([{ maxCards: 0 }, { maxCards: 5 }, { maxCards: 1.5 }, { maxCards: '1' }, { dailyRequests: 0 }, { dailyRequests: -1 }, { dailyRequests: 2.5 }, { dailyRequests: 100_001 }, { dailyRequests: '50' }])('refuses %o', (bad) => {
    expect(parseReserveProviders([entry(bad)])).toBeUndefined();
    expect(() => parseConfig(JSON.stringify({ reserveProviders: [entry(bad)] }), 'config.json')).toThrow(expect.objectContaining({ code: 'config.invalidField', params: expect.objectContaining({ field: 'reserveProviders' }) }));
  });
});

describe('Codex as a free worker of builds', () => {
  it('is off when config.json says nothing', () => {
    const config = parseConfig('{}', 'config.json');
    expect(config.codexWorker).toBeUndefined();
    expect(codexWorkerOf(config)).toEqual({ enabled: false, maxCards: 1 });
  });

  it('is on only when written so, with its own limits', () => {
    expect(codexWorkerOf(parseConfig(JSON.stringify({ codexWorker: { enabled: true } }), 'config.json'))).toEqual({ enabled: true, maxCards: 1 });
    expect(codexWorkerOf(parseConfig(JSON.stringify({ codexWorker: { enabled: true, maxCards: 2, dailyRequests: 40 } }), 'config.json'))).toEqual({ enabled: true, maxCards: 2, dailyRequests: 40 });
    expect(codexWorkerOf(parseConfig(JSON.stringify({ codexWorker: { enabled: false, maxCards: 3 } }), 'config.json'))).toEqual({ enabled: false, maxCards: 3 });
  });

  it.each([true, 'on', [], {}, { enabled: 'yes' }, { enabled: true, maxCards: 9 }, { enabled: true, dailyRequests: 0 }, { enabled: true, other: 1 }])('refuses %o as a config error', (bad) => {
    expect(parseCodexWorker(bad)).toBeUndefined();
    expect(() => parseConfig(JSON.stringify({ codexWorker: bad }), 'config.json')).toThrow(expect.objectContaining({ code: 'config.invalidField', params: expect.objectContaining({ field: 'codexWorker', expected: 'codexWorker' }) }));
  });
});
