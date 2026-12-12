import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addRequests, freeWorkersOn, providerKey, providerRequestCounter, requestsToday, setFreeWorkers, switchFile, usageFile, utcDay, workersDir } from '../../src/workers/store.js';
import { tempDir } from '../helpers.js';

// Phase 13, M1: free workers' daily counters and the per-project switch, in
// briefstack's home (BRIEF-phase-13 §2.7 and §2.9; decisions.md, "Phase 13:
// H0", 11).

let home: string;
let cleanup: () => Promise<void>;

beforeEach(async () => {
  ({ dir: home, cleanup } = await tempDir('workers-store'));
});
afterEach(() => cleanup());

const at = (iso: string) => new Date(iso);

describe('daily counters', () => {
  it('count per worker, a provider apart from Codex even with the same name', async () => {
    const now = at('2026-12-12T10:00:00Z');
    expect(await addRequests(home, providerKey('openrouter'), 3, now)).toBe(3);
    expect(await addRequests(home, providerKey('openrouter'), 2, now)).toBe(5);
    await addRequests(home, providerKey('codex'), 1, now);
    await addRequests(home, 'codex', 4, now);
    const today = await requestsToday(home, now);
    expect(Object.fromEntries(today)).toEqual({ 'provider:openrouter': 5, 'provider:codex': 1, codex: 4 });
  });

  it('survive a restart: a fresh read of the home sees them', async () => {
    const now = at('2026-12-12T10:00:00Z');
    await addRequests(home, providerKey('openrouter'), 7, now);
    // Nothing is kept in memory but the write order: the file holds the count.
    const saved = JSON.parse(await readFile(usageFile(home), 'utf8')) as unknown;
    expect(saved).toEqual({ v: 1, workers: { 'provider:openrouter': { day: '2026-12-12', requests: 7 } } });
    expect((await requestsToday(home, at('2026-12-12T23:59:59Z'))).get(providerKey('openrouter'))).toBe(7);
  });

  it('start again when the UTC day changes', async () => {
    await addRequests(home, providerKey('openrouter'), 40, at('2026-12-12T23:59:00Z'));
    // 00:30 in UTC+1 is still the 12th in UTC, and the count stays.
    expect((await requestsToday(home, new Date('2026-12-13T00:30:00+01:00'))).get(providerKey('openrouter'))).toBe(40);
    const next = at('2026-12-13T00:00:01Z');
    expect((await requestsToday(home, next)).get(providerKey('openrouter'))).toBeUndefined();
    expect(await addRequests(home, providerKey('openrouter'), 2, next)).toBe(2);
    expect(utcDay(next)).toBe('2026-12-13');
  });

  it('many adds at once all count, and the file is written whole (temp file and rename)', async () => {
    const now = at('2026-12-12T10:00:00Z');
    await Promise.all(Array.from({ length: 30 }, () => addRequests(home, providerKey('openrouter'), 1, now)));
    expect((await requestsToday(home, now)).get(providerKey('openrouter'))).toBe(30);
    expect((await readdir(workersDir(home))).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });

  it('an unreadable file reads as no counts and is written over at the next add', async () => {
    await mkdir(workersDir(home), { recursive: true });
    await writeFile(usageFile(home), '{ not json', 'utf8');
    const now = at('2026-12-12T10:00:00Z');
    expect((await requestsToday(home, now)).size).toBe(0);
    expect(await addRequests(home, providerKey('openrouter'), 1, now)).toBe(1);
  });

  it('ignores a count that is not a whole number above 0', async () => {
    const now = at('2026-12-12T10:00:00Z');
    for (const bad of [0, -2, 1.5, Number.NaN]) expect(await addRequests(home, providerKey('openrouter'), bad, now)).toBe(0);
    expect((await requestsToday(home, now)).size).toBe(0);
  });

  // Review of M1, minor 1: only a missing file or one that is not JSON reads as no counts.
  it('a file it cannot read is never written over: the count fails and nothing is lost', async () => {
    await mkdir(usageFile(home), { recursive: true });
    await expect(addRequests(home, providerKey('openrouter'), 1, at('2026-12-12T10:00:00Z'))).rejects.toThrow();
    expect((await readdir(usageFile(home))).length).toBe(0);
    expect((await readdir(workersDir(home))).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });

  // Review of M1, minor 2: the day is read when the write runs, behind the ones queued before it.
  it('a count queued before midnight and written after it goes to the new day', async () => {
    let clock = at('2026-12-12T23:59:59Z');
    const first = addRequests(home, providerKey('openrouter'), 5, () => clock);
    const second = addRequests(home, providerKey('openrouter'), 1, () => clock);
    clock = at('2026-12-13T00:00:01Z');
    await Promise.all([first, second]);
    expect((await requestsToday(home, clock)).get(providerKey('openrouter'))).toBe(6);
  });

  // Review of M1, minor 5: what `briefstack web` gives builds writes the provider's counter in the home.
  it('the builds\' counter adds a provider round\'s requests to usage.json, and drops a count it cannot write', async () => {
    const now = at('2026-12-12T10:00:00Z');
    const count = providerRequestCounter(home, () => now);
    await count('openrouter', 3);
    await count('openrouter', 2);
    expect(JSON.parse(await readFile(usageFile(home), 'utf8'))).toEqual({ v: 1, workers: { 'provider:openrouter': { day: '2026-12-12', requests: 5 } } });
    const elsewhere = path.join(home, 'blocked');
    await mkdir(path.join(elsewhere, 'workers', 'usage.json'), { recursive: true });
    await expect(providerRequestCounter(elsewhere, () => now)('openrouter', 1)).resolves.toBeUndefined();
  });
});

describe('the per-project free-workers switch', () => {
  it('is off by default, and remembered once set', async () => {
    expect(await freeWorkersOn(home, 'garden')).toBe(false);
    await setFreeWorkers(home, 'garden', true);
    expect(await freeWorkersOn(home, 'garden')).toBe(true);
    expect(await freeWorkersOn(home, 'other')).toBe(false);
    await setFreeWorkers(home, 'garden', false);
    expect(await freeWorkersOn(home, 'garden')).toBe(false);
  });

  it('lives in the home, one file per project, never a path from a name that is not a slug', async () => {
    await setFreeWorkers(home, 'garden', true);
    expect(switchFile(home, 'garden')).toBe(path.join(home, 'workers', 'projects', 'garden.json'));
    expect(JSON.parse(await readFile(path.join(home, 'workers', 'projects', 'garden.json'), 'utf8'))).toEqual({ v: 1, freeWorkers: true });
    for (const bad of ['../x', 'Garden', 'a/b', '', 'a..b']) {
      expect(switchFile(home, bad)).toBeUndefined();
      expect(await freeWorkersOn(home, bad)).toBe(false);
      await expect(setFreeWorkers(home, bad, true)).rejects.toThrow();
    }
  });

  it('a file that does not read as the switch is off', async () => {
    await mkdir(path.join(home, 'workers', 'projects'), { recursive: true });
    await writeFile(path.join(home, 'workers', 'projects', 'garden.json'), '{"v":1,"freeWorkers":"yes"}', 'utf8');
    expect(await freeWorkersOn(home, 'garden')).toBe(false);
  });
});
