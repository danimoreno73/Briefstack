import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { SLUG_RE } from '../spec/schema.js';

/**
 * Free workers' state in briefstack's home (BRIEF-phase-13 §2.7 and §2.9;
 * decisions.md, "Phase 13: H0", 11), never in a project's repository:
 *
 *   <home>/workers/usage.json            each worker's requests today
 *   <home>/workers/projects/<slug>.json  a project's free-workers switch
 *
 * Both are written through a temp file and a rename, one write at a time per
 * file in this process, so a reader never sees half a file and a restart
 * keeps what was counted.
 */

/** A worker's key in the counters: a reserve provider by name, or Codex (a provider may be named `codex`). */
export type WorkerKey = `provider:${string}` | 'codex';

export const providerKey = (name: string): WorkerKey => `provider:${name}`;

/**
 * One worker's entry: its requests on `day` (UTC), and since M4 until when
 * it is exhausted (a 429 twice, or Codex's limit answer) and the cards it
 * finished with their requests, for the mean a card needs. The last two do
 * not start again with the day.
 */
const workerEntrySchema = z.object({
  day: z.string(),
  requests: z.int().min(0),
  exhaustedUntil: z.string().optional(),
  cards: z.int().min(0).optional(),
  cardRequests: z.int().min(0).optional(),
});
type WorkerEntry = z.infer<typeof workerEntrySchema>;

const usageSchema = z.object({
  v: z.literal(1),
  workers: z.record(z.string(), workerEntrySchema),
});
type UsageFile = z.infer<typeof usageSchema>;

/**
 * Requests a card is assumed to need before a worker finished any (phase 13,
 * M2 and M4; BRIEF-phase-13 §2.7): with 50 a day, two cards. Then the mean
 * of the cards it finished replaces it.
 */
export const ASSUMED_REQUESTS_PER_CARD = 20;
/**
 * The measured mean is raised by this much: the count is a lower bound
 * (decisions.md, "Phase 13: H0", 12), so a card is started only with that
 * margin left until the real check compares the count with OpenRouter's.
 */
export const REQUESTS_MARGIN = 1.25;

/** Requests a whole card of this worker needs: the assumed figure, or the measured mean with its margin. */
export function requestsPerCard(entry: Pick<WorkerEntry, 'cards' | 'cardRequests'> | undefined): number {
  const cards = entry?.cards ?? 0;
  if (cards <= 0) return ASSUMED_REQUESTS_PER_CARD;
  return Math.max(1, Math.ceil(((entry?.cardRequests ?? 0) / cards) * REQUESTS_MARGIN));
}

/** What a build reads of one worker before a card starts on it (phase 13, M4). */
export interface WorkerState {
  /** Requests counted today (UTC). */
  usedToday: number;
  /** Until when it is exhausted, when that is still ahead. */
  exhaustedUntil?: Date;
  /** Requests a whole card needs (`requestsPerCard`). */
  perCard: number;
  /** Cards it finished, the mean's base. */
  cards: number;
}

const switchSchema = z.object({ v: z.literal(1), freeWorkers: z.boolean() });

/**
 * The day a counter belongs to: the UTC date. OpenRouter documents its free
 * models' daily count as "the current UTC day"; that it resets then is a
 * documented guess, not a measurement (decisions.md, "Phase 13: H0", 10).
 */
export const utcDay = (now: Date): string => now.toISOString().slice(0, 10);

export const workersDir = (home: string): string => path.join(home, 'workers');
export const usageFile = (home: string): string => path.join(workersDir(home), 'usage.json');

/** The switch's file of a project, or `undefined` for a name that is not a slug (it never names another path). */
export const switchFile = (home: string, slug: string): string | undefined => (SLUG_RE.test(slug) ? path.join(workersDir(home), 'projects', `${slug}.json`) : undefined);

const TRANSIENT = new Set(['EPERM', 'EACCES', 'EBUSY']);

async function retrying<T>(action: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await action();
    } catch (error) {
      if (attempt >= 40 || !TRANSIENT.has((error as NodeJS.ErrnoException).code ?? '')) throw error;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }
}

async function writeAtomic(file: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${randomBytes(3).toString('hex')}.tmp`;
  try {
    await writeFile(temp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
    await retrying(() => rename(temp, file));
  } catch (error) {
    // No temp file is left behind when the write or the rename fails for good (review of M1, minor 3).
    await rm(temp, { force: true }).catch(() => undefined);
    throw error;
  }
}

/**
 * The file's JSON, or `undefined` when it is missing or not JSON. Another
 * read error (still busy after the retries, say) throws: read as "no file", a
 * count added after it would write over every other worker's (review of M1,
 * minor 1).
 */
async function readJson(file: string): Promise<unknown> {
  let text: string;
  try {
    text = await retrying(() => readFile(file, 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/** Per file, the end of the last change asked for it in this process. */
const chains = new Map<string, Promise<unknown>>();

function serial<T>(file: string, change: () => Promise<T>): Promise<T> {
  const key = path.resolve(file);
  const run = (chains.get(key) ?? Promise.resolve()).then(change, change);
  const tail = run.then(
    () => undefined,
    () => undefined,
  );
  chains.set(key, tail);
  void tail.then(() => {
    if (chains.get(key) === tail) chains.delete(key);
  });
  return run;
}

/** The counters as saved; a file that is not the counters' JSON reads as none (it holds only today's counts, which start again). */
async function readUsage(home: string): Promise<UsageFile> {
  const parsed = usageSchema.safeParse(await readJson(usageFile(home)));
  return parsed.success ? parsed.data : { v: 1, workers: {} };
}

/** Each worker's requests today (UTC), by key; a counter of an earlier day reads as 0. */
export async function requestsToday(home: string, now: Date): Promise<Map<WorkerKey, number>> {
  const day = utcDay(now);
  const saved = await readUsage(home);
  const out = new Map<WorkerKey, number>();
  for (const [key, entry] of Object.entries(saved.workers)) if (entry.day === day) out.set(key as WorkerKey, entry.requests);
  return out;
}

/**
 * Adds `count` requests to a worker's counter of today, starting it again
 * when its day changed. Gives the count after. `now` is read when the write
 * runs, behind the ones queued before it: a count queued before midnight and
 * written after it goes to the new day, never over it (review of M1, minor 2).
 */
export function addRequests(home: string, key: WorkerKey, count: number, now: Date | (() => Date)): Promise<number> {
  const file = usageFile(home);
  return serial(file, async () => {
    const at = typeof now === 'function' ? now() : now;
    if (!Number.isSafeInteger(count) || count <= 0) return (await requestsToday(home, at)).get(key) ?? 0;
    const day = utcDay(at);
    const saved = await readUsage(home);
    const before = saved.workers[key];
    const requests = (before?.day === day ? before.requests : 0) + count;
    // What does not start again with the day (M4) is kept.
    saved.workers[key] = { ...before, day, requests };
    await writeAtomic(file, saved);
    return requests;
  });
}

/** Changes one worker's entry in turn, from the file as it is now (its requests of an earlier day read as 0). */
function changeEntry(home: string, key: WorkerKey, now: () => Date, change: (entry: WorkerEntry) => WorkerEntry): Promise<void> {
  const file = usageFile(home);
  return serial(file, async () => {
    const day = utcDay(now());
    const saved = await readUsage(home);
    const before = saved.workers[key];
    const entry: WorkerEntry = before === undefined ? { day, requests: 0 } : before.day === day ? before : { ...before, day, requests: 0 };
    saved.workers[key] = change(entry);
    await writeAtomic(file, saved);
  });
}

/**
 * Marks a worker exhausted until `until` (phase 13, M4): a 429 twice, or
 * Codex's limit answer. Kept in the home, so a restart keeps it; a later
 * time never shortens an earlier one still ahead.
 */
export function markExhausted(home: string, key: WorkerKey, until: Date, now: () => Date = () => new Date()): Promise<void> {
  return changeEntry(home, key, now, (entry) => {
    const before = entry.exhaustedUntil === undefined ? undefined : new Date(entry.exhaustedUntil);
    const keep = before !== undefined && Number.isFinite(before.getTime()) && before.getTime() > until.getTime();
    return { ...entry, exhaustedUntil: (keep ? before : until).toISOString() };
  });
}

/** Records a card the worker finished with its requests (phase 13, M4): the mean a card needs. */
export function recordCard(home: string, key: WorkerKey, requests: number, now: () => Date = () => new Date()): Promise<void> {
  if (!Number.isSafeInteger(requests) || requests < 0) return Promise.resolve();
  return changeEntry(home, key, now, (entry) => ({ ...entry, cards: (entry.cards ?? 0) + 1, cardRequests: (entry.cardRequests ?? 0) + requests }));
}

/**
 * Every worker's state now, by key: requests today, exhausted until (only
 * when still ahead) and the requests a card needs. A worker never counted is
 * absent (no requests, not exhausted, `ASSUMED_REQUESTS_PER_CARD`).
 */
export async function workerStates(home: string, now: Date): Promise<Map<WorkerKey, WorkerState>> {
  const day = utcDay(now);
  // Since M4 the budget is enforced: a counters file that is there but cannot be read as counters throws, and the
  // build then gives no card to a free worker (it might be over its budget), instead of reading it as none counted.
  const exists = await retrying(() => readFile(usageFile(home), 'utf8')).then(
    () => true,
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return false;
      throw error;
    },
  );
  const parsed = exists ? usageSchema.safeParse(await readJson(usageFile(home))) : undefined;
  if (parsed !== undefined && !parsed.success) throw new Error('The free workers\' counters file cannot be read.');
  const saved: UsageFile = parsed?.success === true ? parsed.data : { v: 1, workers: {} };
  const out = new Map<WorkerKey, WorkerState>();
  for (const [key, entry] of Object.entries(saved.workers)) {
    const until = entry.exhaustedUntil === undefined ? undefined : new Date(entry.exhaustedUntil);
    const ahead = until !== undefined && Number.isFinite(until.getTime()) && until.getTime() > now.getTime();
    out.set(key as WorkerKey, { usedToday: entry.day === day ? entry.requests : 0, perCard: requestsPerCard(entry), cards: entry.cards ?? 0, ...(ahead ? { exhaustedUntil: until } : {}) });
  }
  return out;
}

/**
 * What `briefstack web` gives builds to count a provider round's requests:
 * each count added to `<home>/workers/usage.json` in turn, the day read when
 * it is written; a write that fails is dropped (the count is a lower bound).
 * The returned promise settles once the count is on disk.
 */
export function providerRequestCounter(home: string, now: () => Date = () => new Date()): (provider: string, count: number) => Promise<void> {
  return (provider, count) => addRequests(home, providerKey(provider), count, now).then(
    () => undefined,
    () => undefined,
  );
}

/** Whether a project's free workers are on: off when the project never said so (BRIEF-phase-13 §2.9). */
export async function freeWorkersOn(home: string, slug: string): Promise<boolean> {
  const file = switchFile(home, slug);
  if (file === undefined) return false;
  const parsed = switchSchema.safeParse(await readJson(file));
  return parsed.success && parsed.data.freeWorkers;
}

/** Saves a project's free-workers switch. The caller checks that the project exists. */
export function setFreeWorkers(home: string, slug: string, on: boolean): Promise<void> {
  const file = switchFile(home, slug);
  if (file === undefined) return Promise.reject(new Error(`Not a project slug: ${slug}`));
  return serial(file, () => writeAtomic(file, { v: 1, freeWorkers: on }));
}
