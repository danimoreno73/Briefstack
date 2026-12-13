import { readFile, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseConfig, providerScrubOf } from '../../src/config/index.js';
import { checkProvider } from '../../src/providers/check.js';
import { parseReserveProviders, providerBaseUrl, type ReserveProvider } from '../../src/providers/config.js';
import { FREE_WORKER_MAX_RETRIES, isAnthropicCredential, keyFileState, prepareProviderConfigDir, providerConfigDir, providerEnvironment, readProviderKey, scrubBlockedStart } from '../../src/providers/env.js';
import { PACKAGE_ROOT } from '../../src/packageRoot.js';
import { startWebServer, TOKEN_HEADER, type WebServer } from '../../src/server/index.js';
import { tempDir, writeTree } from '../helpers.js';

// Phase 12, M4: reserve providers (PLAN-phase-12 §1, 8 to 10).

// Built at run time: no file in the repo holds a secret-looking value.
const KEY = ['prov', 'key', 'z'.repeat(28)].join('-');
const entry = (overrides: Record<string, unknown> = {}) => ({ name: 'deepseek', baseUrl: 'https://api.deepseek.com/anthropic', model: 'deepseek-v4-pro', keyFile: path.resolve('/keys/deepseek'), ...overrides });

describe('reserve providers in config.json', () => {
  it('reads valid entries', () => {
    const parsed = parseReserveProviders([entry({ smallModel: 'deepseek-flash', note: 'Data in its own region.' }), entry({ name: 'kimi', baseUrl: 'https://api.moonshot.ai/anthropic/', model: 'kimi-k3' })]);
    expect(parsed).toEqual([
      { name: 'deepseek', baseUrl: 'https://api.deepseek.com/anthropic', model: 'deepseek-v4-pro', smallModel: 'deepseek-flash', keyFile: path.resolve('/keys/deepseek'), note: 'Data in its own region.' },
      { name: 'kimi', baseUrl: 'https://api.moonshot.ai/anthropic', model: 'kimi-k3', keyFile: path.resolve('/keys/deepseek') },
    ]);
  });

  it('takes a model name ending in Claude Code\'s [1m] marker, as DeepSeek\'s and OpenRouter\'s guides write them, and only that suffix', () => {
    expect(parseReserveProviders([entry({ model: 'deepseek-flash[1m]', smallModel: 'deepseek-flash' })])?.[0]).toMatchObject({ model: 'deepseek-flash[1m]', smallModel: 'deepseek-flash' });
    expect(parseReserveProviders([entry({ name: 'openrouter', baseUrl: 'https://openrouter.ai/api', model: 'anthropic/claude-sonnet-5[1m]', smallModel: 'anthropic/claude-haiku-5.5' })])?.[0]).toMatchObject({ model: 'anthropic/claude-sonnet-5[1m]' });
    expect(parseReserveProviders([entry({ smallModel: 'deepseek-flash[1m]' })])?.[0]?.smallModel).toBe('deepseek-flash[1m]');
    // What the server already holds stays valid.
    expect(parseReserveProviders([entry({ model: 'deepseek-flash', smallModel: 'deepseek-flash' })])).toHaveLength(1);
    for (const model of ['deepseek-flash[2m]', 'deepseek-flash[1m][1m]', '[1m]', '[1m]deepseek', 'deepseek[1m]-flash', 'deepseek-flash[1M]', 'deepseek-flash[]', 'deepseek-flash [1m]']) {
      expect(parseReserveProviders([entry({ model })]), model).toBeUndefined();
      expect(parseReserveProviders([entry({ smallModel: model })]), model).toBeUndefined();
    }
  });

  it('the example in docs/server.md is a valid config, OpenRouter first, and each provider\'s host is in its list of outbound hosts', async () => {
    const guide = await readFile(path.join(PACKAGE_ROOT, 'docs', 'server.md'), 'utf8');
    const block = /```json\r?\n(\{\r?\n {2}"reserveProviders"[\s\S]*?)\r?\n```/.exec(guide)?.[1];
    expect(block).toBeDefined();
    const config = parseConfig(block ?? '', 'server.md');
    const providers = config.reserveProviders ?? [];
    expect(providers.map((provider) => provider.name)).toEqual(['openrouter', 'deepseek', 'kimi']);
    expect(providers[0]).toMatchObject({ baseUrl: 'https://openrouter.ai/api' });
    for (const provider of providers) expect(guide, provider.name).toContain(`| \`${new URL(provider.baseUrl).hostname}\` |`);
  });

  it('refuses what could send a key elsewhere or hold one', () => {
    const bad: Record<string, unknown>[] = [
      entry({ baseUrl: 'http://api.deepseek.com/anthropic' }),
      entry({ baseUrl: 'https://user:pass@api.deepseek.com/anthropic' }),
      entry({ baseUrl: 'https://api.deepseek.com/anthropic?x=1' }),
      entry({ baseUrl: 'not a url' }),
      entry({ name: 'Deep Seek' }),
      entry({ name: '-x' }),
      entry({ keyFile: 'keys/deepseek' }),
      entry({ model: 'a b' }),
      entry({ key: KEY }),
      entry({ note: 'x'.repeat(201) }),
    ];
    for (const item of bad) expect(parseReserveProviders([item]), JSON.stringify(item)).toBeUndefined();
    expect(parseReserveProviders([entry(), entry()])).toBeUndefined();
    expect(parseReserveProviders('deepseek')).toBeUndefined();
    expect(providerBaseUrl('https://api.example.com/anthropic#frag')).toBeUndefined();
  });

  it('is a config error with the field named, and nothing when absent', () => {
    expect(() => parseConfig(JSON.stringify({ reserveProviders: [entry({ baseUrl: 'http://x' })] }), 'config.json')).toThrow(expect.objectContaining({ code: 'config.invalidField', params: expect.objectContaining({ field: 'reserveProviders' }) }));
    expect(parseConfig(JSON.stringify({ reserveProviders: [entry()] }), 'config.json').reserveProviders).toHaveLength(1);
    expect(parseConfig('{}', 'config.json').reserveProviders).toBeUndefined();
  });
});

describe('a provider round\'s environment', () => {
  const provider: ReserveProvider = { name: 'deepseek', baseUrl: 'https://api.deepseek.com/anthropic', model: 'big', keyFile: '/k' };
  const CONFIG_DIR = providerConfigDir(path.resolve('/bs-home'));

  it('keeps Claude Code\'s configuration for provider rounds in briefstack\'s home, apart from the user\'s (step 43)', () => {
    expect(CONFIG_DIR).toBe(path.join(path.resolve('/bs-home'), 'providers', 'claude-config'));
  });

  it('takes every Anthropic credential out and puts the provider\'s in', () => {
    const env = providerEnvironment(
      {
        PATH: 'p',
        HTTPS_PROXY: 'http://proxy:3128',
        ANTHROPIC_API_KEY: 'a',
        ANTHROPIC_AUTH_TOKEN: 'b',
        ANTHROPIC_BASE_URL: 'https://elsewhere.example',
        ANTHROPIC_CUSTOM_HEADERS: 'x: y',
        CLAUDE_CODE_USE_BEDROCK: '1',
        CLAUDE_CODE_SKIP_BEDROCK_AUTH: '1',
        CLAUDE_CODE_OAUTH_TOKEN: 'c',
        CLAUDE_CODE_OAUTH_REFRESH_TOKEN: 'd',
        CLAUDE_CODE_CLIENT_CERT: '/certs/me.pem',
        CLAUDE_CODE_CLIENT_KEY: '/certs/me.key',
        CLAUDE_CODE_CLIENT_KEY_PASSPHRASE: 'p',
        CLAUDE_CODE_CERT_STORE: 'system',
        CLAUDE_CODE_DISABLE_CRON: '1',
        // The user's own configuration folder, which holds their /login: never the round's (step 43).
        CLAUDE_CONFIG_DIR: '/users/me/.claude-work',
      },
      provider,
      KEY,
      { scrub: true, configDir: CONFIG_DIR },
    );
    expect(env).toEqual({
      PATH: 'p',
      HTTPS_PROXY: 'http://proxy:3128',
      // The trust store is not a credential: a proxy's own authority may be in it.
      CLAUDE_CODE_CERT_STORE: 'system',
      CLAUDE_CODE_DISABLE_CRON: '1',
      ANTHROPIC_BASE_URL: 'https://api.deepseek.com/anthropic',
      ANTHROPIC_AUTH_TOKEN: KEY,
      // Explicitly empty, never the user's value (OpenRouter's Claude Code guide).
      ANTHROPIC_API_KEY: '',
      ANTHROPIC_DEFAULT_OPUS_MODEL: 'big',
      ANTHROPIC_DEFAULT_SONNET_MODEL: 'big',
      ANTHROPIC_DEFAULT_FABLE_MODEL: 'big',
      ANTHROPIC_DEFAULT_HAIKU_MODEL: 'big',
      CLAUDE_CODE_SUBAGENT_MODEL: 'big',
      // briefstack's own folder for Claude Code's configuration, with no sign-in (step 43).
      CLAUDE_CONFIG_DIR: CONFIG_DIR,
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
      // Credentials out of the commands', hooks' and MCP servers' environment (review of M4, I1).
      CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: '1',
    });
    expect(isAnthropicCredential('CLAUDE_CODE_DISABLE_CRON')).toBe(false);
  });

  it('asks for the scrub unless config.json turns it off, and then sets it to 0, not absent (step 43)', () => {
    expect(providerEnvironment({ PATH: 'p' }, provider, KEY, { scrub: true, configDir: CONFIG_DIR }).CLAUDE_CODE_SUBPROCESS_ENV_SCRUB).toBe('1');
    const off = providerEnvironment({ PATH: 'p', CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: '1' }, provider, KEY, { scrub: false, configDir: CONFIG_DIR });
    expect(off.CLAUDE_CODE_SUBPROCESS_ENV_SCRUB).toBe('0');
    // Everything else about the key is as with the scrub on.
    expect(off.ANTHROPIC_AUTH_TOKEN).toBe(KEY);
    expect(off.ANTHROPIC_API_KEY).toBe('');
  });

  it('a free worker\'s round lowers Claude Code\'s retries and drops the server\'s retry settings; a reserve\'s keeps them (phase 13, M4)', () => {
    const server = { PATH: 'p', CLAUDE_CODE_MAX_RETRIES: '10', CLAUDE_CODE_RETRY_WATCHDOG: '1' };
    const free = providerEnvironment(server, provider, KEY, { scrub: true, configDir: CONFIG_DIR, maxRetries: FREE_WORKER_MAX_RETRIES });
    expect(FREE_WORKER_MAX_RETRIES).toBe(1);
    expect(free.CLAUDE_CODE_MAX_RETRIES).toBe('1');
    expect(free.CLAUDE_CODE_RETRY_WATCHDOG).toBeUndefined();
    expect(free.ANTHROPIC_AUTH_TOKEN).toBe(KEY);
    const reserve = providerEnvironment(server, provider, KEY, { scrub: true, configDir: CONFIG_DIR });
    expect(reserve.CLAUDE_CODE_MAX_RETRIES).toBe('10');
    expect(reserve.CLAUDE_CODE_RETRY_WATCHDOG).toBe('1');
  });

  it('reads Claude Code\'s refusal to start without bubblewrap as the scrub\'s', () => {
    expect(scrubBlockedStart('Claude Code could not start: bubblewrap is required for subprocess env scrubbing and isolation. … or set CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=0 to disable')).toBe(true);
    expect(scrubBlockedStart('bwrap: No permissions to create a new namespace')).toBe(true);
    expect(scrubBlockedStart('Error: 404 model not found')).toBe(false);
  });
});

describe('the scrub option in config.json (step 43)', () => {
  it('is on when absent, off only when false, and a boolean or a config error', () => {
    expect(providerScrubOf(parseConfig('{}', 'config.json'))).toBe(true);
    expect(providerScrubOf(parseConfig('{"providerSubprocessScrub":true}', 'config.json'))).toBe(true);
    expect(providerScrubOf(parseConfig('{"providerSubprocessScrub":false}', 'config.json'))).toBe(false);
    expect(() => parseConfig('{"providerSubprocessScrub":"no"}', 'config.json')).toThrow(expect.objectContaining({ code: 'config.invalidField', params: expect.objectContaining({ field: 'providerSubprocessScrub', expected: 'boolean' }) }));
  });
});

describe('a provider\'s key and its status check', () => {
  let dir: string;
  let cleanup: () => Promise<void>;
  beforeEach(async () => ({ dir, cleanup } = await tempDir('providers')));
  afterEach(() => cleanup());
  const provider = (keyFile: string): ReserveProvider => ({ name: 'deepseek', baseUrl: 'https://api.deepseek.invalid/anthropic', model: 'm', keyFile });

  it('makes the provider rounds\' configuration folder, and refuses it once it holds a sign-in (step 43)', async () => {
    const configDir = providerConfigDir(path.join(dir, 'home'));
    await prepareProviderConfigDir(configDir);
    await prepareProviderConfigDir(configDir);
    await writeFile(path.join(configDir, '.credentials.json'), '{}', 'utf8');
    await expect(prepareProviderConfigDir(configDir)).rejects.toMatchObject({ code: 'provider.configDirSignedIn', params: { dir: configDir } });
  });

  it('says so in its own words when the folder cannot be made, not as Claude Code failing (review of step 43, M2)', async () => {
    // A file where the briefstack home's `providers` folder should be.
    await writeFile(path.join(dir, 'providers'), 'not a folder', 'utf8');
    const configDir = providerConfigDir(dir);
    await expect(prepareProviderConfigDir(configDir)).rejects.toMatchObject({ code: 'provider.configDirUnusable', params: { dir: configDir } });
  });

  it('reads the key without a mark or line end, and refuses an empty, multi-line, large or missing file without saying what it holds', async () => {
    const file = path.join(dir, 'key');
    await writeFile(file, `${String.fromCharCode(0xfeff)}  ${KEY}\r\n`, 'utf8');
    expect(await readProviderKey(provider(file))).toBe(KEY);
    for (const text of ['', '\n', `${KEY}\n${KEY}`, 'x'.repeat(5000)]) {
      await writeFile(file, text, 'utf8');
      const error = await readProviderKey(provider(file)).catch((e: unknown) => e);
      expect(error, text.slice(0, 10)).toMatchObject({ code: 'provider.keyUnreadable', params: { name: 'deepseek', file } });
      expect(JSON.stringify(error)).not.toContain(KEY);
    }
    await expect(readProviderKey(provider(path.join(dir, 'none')))).rejects.toMatchObject({ code: 'provider.keyUnreadable' });
  });

  it('tells a present, empty or missing key file apart by its size only', async () => {
    await writeTree(dir, { full: KEY, empty: '', large: 'x'.repeat(5000) });
    expect(await keyFileState(path.join(dir, 'full'))).toBe('present');
    expect(await keyFileState(path.join(dir, 'large'))).toBe('tooLarge');
    expect(await keyFileState(path.join(dir, 'empty'))).toBe('empty');
    expect(await keyFileState(path.join(dir, 'none'))).toBe('missing');
    expect(await keyFileState(dir)).toBe('missing');
  });

  it('checks the endpoint with no credential and never reads or sends the key', async () => {
    await writeTree(dir, { key: KEY });
    const calls: { url: string; init: RequestInit | undefined }[] = [];
    const reachable = (async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return new Response('{"error":"no key"}', { status: 401 });
    }) as typeof fetch;
    const result = await checkProvider(provider(path.join(dir, 'key')), { fetch: reachable, now: () => new Date('2026-11-27T10:00:00Z') });
    expect(result).toEqual({ name: 'deepseek', keyFile: 'present', endpoint: 'reachable', status: 401, key: 'notChecked', checkedAt: '2026-11-27T10:00:00.000Z' });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('https://api.deepseek.invalid/anthropic');
    expect(calls[0]?.init?.headers).toBeUndefined();
    expect(JSON.stringify(calls)).not.toContain(KEY);
    const down = (async () => {
      throw new TypeError('fetch failed');
    }) as typeof fetch;
    expect(await checkProvider(provider(path.join(dir, 'none')), { fetch: down })).toMatchObject({ keyFile: 'missing', endpoint: 'unreachable', key: 'notChecked' });
    expect((await checkProvider(provider(path.join(dir, 'none')), { fetch: down })).status).toBeUndefined();
  });
});

interface Reply {
  status: number;
  body: string;
}

describe('the providers API', () => {
  let dir: string;
  let cleanup: () => Promise<void>;
  let server: WebServer | undefined;
  let logLines: string[];
  const TOKEN = 't'.repeat(43);
  beforeEach(async () => {
    ({ dir, cleanup } = await tempDir('providers-api'));
    await writeTree(dir, { 'ui/index.html': '<html></html>', 'keys/deepseek': KEY });
    await writeTree(path.join(dir, 'home'), { 'config.json': JSON.stringify({ reserveProviders: [entry({ keyFile: path.join(dir, 'keys', 'deepseek') })] }) });
    logLines = [];
    server = await startWebServer({
      port: 0,
      uiDir: path.join(dir, 'ui'),
      token: TOKEN,
      log: (line) => logLines.push(line),
      pathEnv: { env: { BRIEFSTACK_HOME: path.join(dir, 'home') }, homedir: path.join(dir, 'user'), pathApi: path, caseInsensitive: false },
      providerCheck: { fetch: (async () => new Response('', { status: 404 })) as typeof fetch },
    });
  });
  afterEach(async () => {
    await server?.close();
    await cleanup();
  });

  const send = (urlPath: string, method = 'GET'): Promise<Reply> =>
    new Promise((resolve, reject) => {
      const s = server as WebServer;
      const req = request(
        { host: '127.0.0.1', port: s.port, path: urlPath, method, headers: { host: `127.0.0.1:${s.port}`, [TOKEN_HEADER]: TOKEN, ...(method === 'GET' ? {} : { origin: `http://127.0.0.1:${s.port}` }) } },
        (res) => {
          let body = '';
          res.setEncoding('utf8');
          res.on('data', (chunk: string) => (body += chunk));
          res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
        },
      );
      req.on('error', reject);
      req.end();
    });

  it('lists the providers without any key, checks one, and refuses an unknown one', async () => {
    const listed = await send('/api/providers');
    expect(listed.status).toBe(200);
    expect(JSON.parse(listed.body)).toEqual({ providers: [{ name: 'deepseek', baseUrl: 'https://api.deepseek.com/anthropic', model: 'deepseek-v4-pro', keyFile: path.join(dir, 'keys', 'deepseek') }], subprocessScrub: true });
    const checked = await send('/api/providers/deepseek/check', 'POST');
    expect(JSON.parse(checked.body)).toMatchObject({ name: 'deepseek', keyFile: 'present', endpoint: 'reachable', status: 404, key: 'notChecked' });
    expect(JSON.parse((await send('/api/providers')).body).providers[0].check).toMatchObject({ endpoint: 'reachable' });
    const unknown = await send('/api/providers/other/check', 'POST');
    expect(unknown.status).toBe(404);
    expect(JSON.parse(unknown.body)).toMatchObject({ code: 'provider.notFound' });
    expect([listed.body, checked.body, unknown.body, ...logLines].join('\n')).not.toContain(KEY);
  });

  it('says when config.json turns the provider rounds\' scrub off (step 43)', async () => {
    const file = path.join(dir, 'home', 'config.json');
    const config = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
    await writeFile(file, JSON.stringify({ ...config, providerSubprocessScrub: false }), 'utf8');
    expect(JSON.parse((await send('/api/providers')).body)).toMatchObject({ subprocessScrub: false });
  });

  it('has no route that writes a provider', async () => {
    for (const method of ['PUT', 'POST', 'DELETE']) expect((await send('/api/providers', method)).status).toBe(404);
  });
});
