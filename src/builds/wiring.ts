import { buildsSettingsOf, freeQualityOf, maxActiveCreationsOf, reserveProvidersOf, type PathEnv } from '../config/index.js';
import { DEFAULT_FREE_DIFF_MAX_LINES } from './freeFilter.js';
import { SdkCardReviewer, type CardReviewer } from './reviewer.js';
import type { Lang } from '../i18n/index.js';
import { PACKAGE_ROOT } from '../packageRoot.js';
import type { TaskManager } from '../tasks/manager.js';
import { activeWorkProfile } from '../tasks/wiring.js';
import { loadUsageContext } from '../usage/index.js';
import { freeWorkersOn, markExhausted, providerKey, providerRequestCounter, recordCard, requestsToday, workerStates } from '../workers/store.js';
import { configThresholds } from '../usage/warning.js';
import { BuildManager } from './manager.js';
import { SdkBuildPlanner, type BuildPlanner } from './planner.js';
import { BuildStore, buildsRoot } from './store.js';
import { buildUsageReader, type UsageReading } from './usage.js';

export interface WebBuildOptions {
  pathEnv: PathEnv;
  repoDir?: string | undefined;
  lang: Lang;
  tasks: TaskManager;
  /** The real planner by default; tests pass the fake one. */
  planner?: BuildPlanner | undefined;
  /** The plan reading before each task; the real one by default, none when `usage` is `null`. */
  usage?: (() => Promise<UsageReading>) | null | undefined;
  /** The creations side of the shared limit and of the folder rule. */
  creations?: { activeIds(): readonly string[]; folderHolder(dir: string): string | undefined | Promise<string | undefined> } | undefined;
  /** How long a card waits after a free worker's first rate limit (phase 13, M4); one minute by default, the e2e tests shorten it. */
  rateLimitWaitMs?: number | undefined;
  /** The quick review of free workers' cards (phase 13, M5): the real one by default; tests pass the fake one. */
  reviewer?: CardReviewer | undefined;
}

/** The build manager `briefstack web` gives the server: builds under `<home>/builds`, the task manager it drives, the profile and the limit read at each start. */
export async function createWebBuilds(options: WebBuildOptions): Promise<BuildManager> {
  const { pathEnv } = options;
  const repoDir = options.repoDir ?? PACKAGE_ROOT;
  const read = () => loadUsageContext(pathEnv);
  const { paths } = await read();
  const usage = options.usage === null ? undefined : (options.usage ?? buildUsageReader({ pathEnv, repoDir }));
  return new BuildManager({
    store: new BuildStore(buildsRoot(paths.home)),
    tasks: options.tasks,
    planner: options.planner ?? new SdkBuildPlanner({ pathEnv }),
    locations: async () => ({ libraryDir: (await read()).paths.libraryDir, repoDir }),
    lang: async () => (await read()).config.lang ?? options.lang,
    profile: () => activeWorkProfile(pathEnv),
    thresholds: configThresholds(pathEnv),
    maxActive: async () => maxActiveCreationsOf((await read()).config),
    // Reserve providers (phase 12): read from config.json at each use, so a change there shows at the next threshold.
    providers: async () => reserveProvidersOf((await read()).config),
    // The machine's cap on slots (phase 12), read at each pass.
    slotsCap: async () => buildsSettingsOf((await read()).config).slotsCap,
    // Free workers' daily counters in the home (phase 13, M1): written in turn, through a temp file and a rename.
    countRequests: providerRequestCounter(paths.home),
    // Phase 13, M2: the project's switch and the providers' use today, read at each use.
    freeWorkers: (project) => freeWorkersOn(paths.home, project),
    providerUse: async () => {
      const used = await requestsToday(paths.home, new Date());
      return new Map([...used].flatMap(([key, count]) => (key.startsWith('provider:') ? [[key.slice('provider:'.length), count] as const] : [])));
    },
    // Phase 13, M4: each free worker's budget and exhaustion, in the same file as its counters.
    workerStates: async (now) => {
      const states = await workerStates(paths.home, now);
      return new Map([...states].flatMap(([key, state]) => (key.startsWith('provider:') ? [[key.slice('provider:'.length), state] as const] : [])));
    },
    markExhausted: (provider, until) => markExhausted(paths.home, providerKey(provider), until),
    recordCard: (provider, requests) => recordCard(paths.home, providerKey(provider), requests),
    ...(options.rateLimitWaitMs === undefined ? {} : { rateLimitWaitMs: options.rateLimitWaitMs }),
    // Phase 13, M5: the quick review (one Claude call with no tools) and config.json's free fix rounds and diff cap.
    reviewer: options.reviewer ?? new SdkCardReviewer({ pathEnv }),
    freeQuality: async () => freeQualityOf((await read()).config, DEFAULT_FREE_DIFF_MAX_LINES),
    pathEnv,
    ...(usage === undefined ? {} : { usage }),
    ...(options.creations === undefined
      ? {}
      : { activeOthers: () => options.creations?.activeIds() ?? [], creationOn: (dir: string) => options.creations?.folderHolder(dir) }),
  });
}
