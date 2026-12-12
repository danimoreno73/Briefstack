import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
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

const usageSchema = z.object({
  v: z.literal(1),
  workers: z.record(z.string(), z.object({ day: z.string(), requests: z.int().min(0) })),
});
type UsageFile = z.infer<typeof usageSchema>;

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
  await writeFile(temp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  await retrying(() => rename(temp, file));
}

/** The file's JSON, or `undefined` when it is missing, unreadable or not JSON. */
async function readJson(file: string): Promise<unknown> {
  try {
    return JSON.parse(await retrying(() => readFile(file, 'utf8'))) as unknown;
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

/** The counters as saved; an unreadable file reads as none (it holds only today's counts, which start again). */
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

/** Adds `count` requests to a worker's counter of today, starting it again when its day changed. Gives the count after. */
export function addRequests(home: string, key: WorkerKey, count: number, now: Date): Promise<number> {
  const file = usageFile(home);
  return serial(file, async () => {
    if (!Number.isSafeInteger(count) || count <= 0) return (await requestsToday(home, now)).get(key) ?? 0;
    const day = utcDay(now);
    const saved = await readUsage(home);
    const before = saved.workers[key];
    const requests = (before?.day === day ? before.requests : 0) + count;
    saved.workers[key] = { day, requests };
    await writeAtomic(file, saved);
    return requests;
  });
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
