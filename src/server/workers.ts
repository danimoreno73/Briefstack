import { z } from 'zod';
import { configFilePath, readConfig, resolvePaths, type PathEnv } from '../config/index.js';
import { BriefstackError } from '../errors.js';
import { noteRelativePath, toNative } from '../library/layout.js';
import { readTextIfExists } from '../library/notes.js';
import { SLUG_RE } from '../spec/schema.js';
import { freeWorkersOn, setFreeWorkers } from '../workers/store.js';
import { workersView } from '../workers/view.js';
import { readJsonBody, sendJson } from './http.js';
import type { RouteTable } from './router.js';

/**
 * Free workers (phase 13, M1; docs/api.md, "Free workers"): each worker's
 * limits and use today, read-only (its settings are `config.json`'s, written
 * by hand), and a project's free-workers switch, off by default and kept in
 * briefstack's home. No answer carries a key or a key file's path.
 */

const switchBody = z.strictObject({ on: z.boolean() });

export function workerRoutes(context: { pathEnv: PathEnv; now?: () => Date }): RouteTable {
  const now = context.now ?? (() => new Date());
  const load = async () => {
    const config = await readConfig(configFilePath(context.pathEnv));
    return { config, paths: resolvePaths(config, context.pathEnv) };
  };
  /** The project's slug, refused unless the library has its note. */
  const project = async (slug: string, libraryDir: string): Promise<string> => {
    if (!SLUG_RE.test(slug) || (await readTextIfExists(toNative(libraryDir, noteRelativePath('projects', slug)))) === undefined) {
      throw new BriefstackError('task.projectNotFound', { project: slug });
    }
    return slug;
  };
  return [
    [
      'GET /api/workers',
      async (_req, res) => {
        const { config, paths } = await load();
        sendJson(res, 200, await workersView(config, paths.home, now()));
      },
    ],
    [
      'GET /api/projects/:slug/free-workers',
      async (_req, res, params) => {
        const { paths } = await load();
        const slug = await project(params.slug ?? '', paths.libraryDir);
        sendJson(res, 200, { on: await freeWorkersOn(paths.home, slug) });
      },
    ],
    [
      'PUT /api/projects/:slug/free-workers',
      async (req, res, params) => {
        const { on } = await readJsonBody(req, switchBody);
        const { paths } = await load();
        const slug = await project(params.slug ?? '', paths.libraryDir);
        await setFreeWorkers(paths.home, slug, on);
        sendJson(res, 200, { on: await freeWorkersOn(paths.home, slug) });
      },
    ],
  ];
}
