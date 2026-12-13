import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addRequests, ASSUMED_REQUESTS_PER_CARD, markExhausted, providerKey, recordCard, requestsPerCard, usageFile, workerStates } from '../../src/workers/store.js';
import { tempDir } from '../helpers.js';

// Phase 13, M4 (BRIEF-phase-13 §2.7): what a free worker's counters keep
// beyond the day's requests: until when it is exhausted, and the cards it
// finished with their requests, for the mean a card needs. In the home, so a
// restart keeps them.

let home: string;
let cleanup: () => Promise<void>;

beforeEach(async () => {
  ({ dir: home, cleanup } = await tempDir('workers-store-m4'));
});
afterEach(() => cleanup());

const at = (iso: string) => new Date(iso);
const OPENROUTER = providerKey('openrouter');

describe('a free worker\'s budget and exhaustion', () => {
  it('a card needs the assumed 20 until the worker finished one, then the mean with its margin', async () => {
    expect(requestsPerCard(undefined)).toBe(ASSUMED_REQUESTS_PER_CARD);
    expect(requestsPerCard({ cards: 0, cardRequests: 0 })).toBe(20);
    // 8 and 4: a mean of 6, raised by 1.25 and rounded up: 8.
    await recordCard(home, OPENROUTER, 8, () => at('2026-12-13T10:00:00Z'));
    await recordCard(home, OPENROUTER, 4, () => at('2026-12-13T11:00:00Z'));
    expect((await workerStates(home, at('2026-12-13T12:00:00Z'))).get(OPENROUTER)).toEqual({ usedToday: 0, perCard: 8, cards: 2 });
    // Never below one request.
    expect(requestsPerCard({ cards: 3, cardRequests: 0 })).toBe(1);
  });

  it('keeps the mean across days, while the day\'s requests start again', async () => {
    await addRequests(home, OPENROUTER, 30, at('2026-12-13T10:00:00Z'));
    await recordCard(home, OPENROUTER, 10, () => at('2026-12-13T10:00:00Z'));
    const next = (await workerStates(home, at('2026-12-14T08:00:00Z'))).get(OPENROUTER);
    expect(next).toMatchObject({ usedToday: 0, cards: 1, perCard: 13 });
    // A count the next day keeps the cards.
    await addRequests(home, OPENROUTER, 2, at('2026-12-14T08:00:00Z'));
    expect((await workerStates(home, at('2026-12-14T08:00:00Z'))).get(OPENROUTER)).toMatchObject({ usedToday: 2, cards: 1 });
  });

  it('is exhausted until a time, kept in the home: a restart reads it, and once past it is not', async () => {
    await markExhausted(home, OPENROUTER, at('2026-12-14T00:00:00Z'), () => at('2026-12-13T10:00:00Z'));
    const saved = JSON.parse(await readFile(usageFile(home), 'utf8')) as { workers: Record<string, { exhaustedUntil?: string }> };
    expect(saved.workers[OPENROUTER]?.exhaustedUntil).toBe('2026-12-14T00:00:00.000Z');
    // A fresh read, as after a restart.
    expect((await workerStates(home, at('2026-12-13T23:00:00Z'))).get(OPENROUTER)?.exhaustedUntil?.toISOString()).toBe('2026-12-14T00:00:00.000Z');
    expect((await workerStates(home, at('2026-12-14T00:00:01Z'))).get(OPENROUTER)?.exhaustedUntil).toBeUndefined();
  });

  it('a later mark never shortens an exhaustion still ahead; a longer one extends it', async () => {
    const now = () => at('2026-12-13T10:00:00Z');
    await markExhausted(home, OPENROUTER, at('2026-12-14T00:00:00Z'), now);
    await markExhausted(home, OPENROUTER, at('2026-12-13T11:00:00Z'), now);
    expect((await workerStates(home, now())).get(OPENROUTER)?.exhaustedUntil?.toISOString()).toBe('2026-12-14T00:00:00.000Z');
    await markExhausted(home, OPENROUTER, at('2026-12-14T06:00:00Z'), now);
    expect((await workerStates(home, now())).get(OPENROUTER)?.exhaustedUntil?.toISOString()).toBe('2026-12-14T06:00:00.000Z');
  });

  it('a count added after a mark keeps it, and the other workers\' entries', async () => {
    const now = at('2026-12-13T10:00:00Z');
    await markExhausted(home, OPENROUTER, at('2026-12-14T00:00:00Z'), () => now);
    await addRequests(home, providerKey('other'), 3, now);
    await addRequests(home, OPENROUTER, 1, now);
    const states = await workerStates(home, now);
    expect(states.get(OPENROUTER)).toMatchObject({ usedToday: 1, exhaustedUntil: at('2026-12-14T00:00:00Z') });
    expect(states.get(providerKey('other'))).toMatchObject({ usedToday: 3 });
  });

  it('counters that cannot be read are an error for the build, not "none counted"; no file is none counted', async () => {
    expect((await workerStates(home, at('2026-12-13T10:00:00Z'))).size).toBe(0);
    await mkdir(path.dirname(usageFile(home)), { recursive: true });
    await writeFile(usageFile(home), '{ not json', 'utf8');
    await expect(workerStates(home, at('2026-12-13T10:00:00Z'))).rejects.toThrow();
    await writeFile(usageFile(home), JSON.stringify({ v: 2, workers: {} }), 'utf8');
    await expect(workerStates(home, at('2026-12-13T10:00:00Z'))).rejects.toThrow();
  });
});
