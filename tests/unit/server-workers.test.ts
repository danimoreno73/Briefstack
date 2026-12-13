import { readFile } from 'node:fs/promises';
import { request } from 'node:http';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startWebServer, TOKEN_HEADER, type WebServer } from '../../src/server/index.js';
import { addRequests, providerKey } from '../../src/workers/store.js';
import { tempDir, writeTree } from '../helpers.js';

// Phase 13, M1: the free workers' API (docs/api.md, "Free workers"): each
// worker's limits and use today, and a project's switch, off by default.

// Built at run time: no file in the repo holds a secret-looking value.
const KEY = ['free', 'key', 'w'.repeat(28)].join('-');
const TOKEN = 't'.repeat(43);

let dir: string;
let home: string;
let cleanup: () => Promise<void>;
let server: WebServer | undefined;

const provider = (overrides: Record<string, unknown> = {}) => ({ name: 'openrouter', baseUrl: 'https://openrouter.ai/api', model: 'some/model:free', keyFile: path.join(dir, 'keys', 'openrouter'), ...overrides });

async function open(config: Record<string, unknown>): Promise<void> {
  await writeTree(home, { 'config.json': JSON.stringify(config), 'library/projects/garden.md': '---\nstatus: created\n---\n# Garden\n' });
  server = await startWebServer({
    port: 0,
    uiDir: path.join(dir, 'ui'),
    token: TOKEN,
    pathEnv: { env: { BRIEFSTACK_HOME: home }, homedir: path.join(dir, 'user'), pathApi: path, caseInsensitive: false },
  });
}

const send = (urlPath: string, method = 'GET', body?: unknown): Promise<{ status: number; body: string }> =>
  new Promise((resolve, reject) => {
    const s = server as WebServer;
    const text = body === undefined ? undefined : JSON.stringify(body);
    const req = request(
      {
        host: '127.0.0.1',
        port: s.port,
        path: urlPath,
        method,
        headers: { host: `127.0.0.1:${s.port}`, [TOKEN_HEADER]: TOKEN, ...(method === 'GET' ? {} : { origin: `http://127.0.0.1:${s.port}`, 'content-type': 'application/json' }) },
      },
      (res) => {
        let out = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => (out += chunk));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: out }));
      },
    );
    req.on('error', reject);
    req.end(text);
  });

beforeEach(async () => {
  ({ dir, cleanup } = await tempDir('server-workers'));
  home = path.join(dir, 'home');
  await writeTree(dir, { 'ui/index.html': '<html></html>', 'keys/openrouter': KEY });
});
afterEach(async () => {
  await server?.close();
  server = undefined;
  await cleanup();
});

describe('GET /api/workers', () => {
  it('lists each provider with its limits (the defaults without the fields) and its use today, never a key or a key file', async () => {
    await open({ reserveProviders: [provider(), provider({ name: 'paid', maxCards: 2, dailyRequests: 1000 })] });
    await addRequests(home, providerKey('openrouter'), 12, new Date());
    const reply = await send('/api/workers');
    expect(reply.status).toBe(200);
    const view = JSON.parse(reply.body) as { day: string; providers: unknown[]; codex: unknown };
    expect(view.day).toBe(new Date().toISOString().slice(0, 10));
    expect(view.providers).toEqual([
      // M4: the requests a card needs there (20 with no card measured) and the cards measured.
      { kind: 'provider', name: 'openrouter', model: 'some/model:free', maxCards: 1, dailyRequests: 50, usedToday: 12, left: 38, perCard: 20, cards: 0 },
      { kind: 'provider', name: 'paid', model: 'some/model:free', maxCards: 2, dailyRequests: 1000, usedToday: 0, left: 1000, perCard: 20, cards: 0 },
    ]);
    expect(view.codex).toEqual({ kind: 'codex', enabled: false, maxCards: 1, usedToday: 0, available: false });
    expect(reply.body).not.toContain(KEY);
    expect(reply.body).not.toContain('keyFile');
    expect(reply.body).not.toContain(path.join(dir, 'keys'));
  });

  it('never shows less than nothing left, and shows Codex as written by hand, still unavailable', async () => {
    await open({ reserveProviders: [provider({ dailyRequests: 5 })], codexWorker: { enabled: true, maxCards: 2 } });
    await addRequests(home, providerKey('openrouter'), 9, new Date());
    const view = JSON.parse((await send('/api/workers')).body) as { providers: { left: number; usedToday: number }[]; codex: unknown };
    expect(view.providers[0]).toMatchObject({ usedToday: 9, left: 0 });
    expect(view.codex).toEqual({ kind: 'codex', enabled: true, maxCards: 2, usedToday: 0, available: false });
  });

  it('with no provider lists none', async () => {
    await open({});
    expect(JSON.parse((await send('/api/workers')).body)).toMatchObject({ providers: [], codex: { enabled: false } });
  });

  it('has no route that writes a worker, and Settings cannot turn Codex on as a worker', async () => {
    await open({});
    for (const method of ['PUT', 'POST', 'DELETE']) expect((await send('/api/workers', method)).status).toBe(404);
    expect((await send('/api/settings', 'PUT', { codexWorker: { enabled: true } })).status).toBe(400);
    expect(await readFile(path.join(home, 'config.json'), 'utf8')).not.toContain('codexWorker');
  });
});

describe('a project\'s free-workers switch', () => {
  it('is off by default, and on once the user says so, kept in the home', async () => {
    await open({});
    expect(JSON.parse((await send('/api/projects/garden/free-workers')).body)).toEqual({ on: false });
    const set = await send('/api/projects/garden/free-workers', 'PUT', { on: true });
    expect(set.status).toBe(200);
    expect(JSON.parse(set.body)).toEqual({ on: true });
    expect(JSON.parse((await send('/api/projects/garden/free-workers')).body)).toEqual({ on: true });
    expect(JSON.parse(await readFile(path.join(home, 'workers', 'projects', 'garden.json'), 'utf8'))).toEqual({ v: 1, freeWorkers: true });
    expect(JSON.parse((await send('/api/projects/garden/free-workers', 'PUT', { on: false })).body)).toEqual({ on: false });
  });

  it('refuses a project the library does not have, and a body that is not the switch', async () => {
    await open({});
    expect((await send('/api/projects/other/free-workers')).status).toBe(404);
    expect((await send('/api/projects/other/free-workers', 'PUT', { on: true })).status).toBe(404);
    expect((await send('/api/projects/garden/free-workers', 'PUT', { on: 'yes' })).status).toBe(400);
    expect((await send('/api/projects/garden/free-workers', 'PUT', { on: true, more: 1 })).status).toBe(400);
  });
});
