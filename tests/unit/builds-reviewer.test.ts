import path from 'node:path';
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import type { PathEnv } from '../../src/config/index.js';
import { describe, expect, it } from 'vitest';
import { buildReviewOptions, FakeCardReviewer, MAX_REVIEW_DIFF, REVIEW_JSON_SCHEMA, reviewPrompt, SdkCardReviewer, type ReviewRun } from '../../src/builds/reviewer.js';
import { STRUCTURED_OUTPUT_TOOL } from '../../src/builds/planner.js';
import type { QueryFn } from '../../src/creation/sdkRunner.js';
import { tempDir } from '../helpers.js';

/** A home in the test's temp folder, never the user's. */
const pathEnvIn = (dir: string): PathEnv => ({ env: {}, homedir: dir, pathApi: path, caseInsensitive: process.platform !== 'linux' });

// Phase 13, M5 (BRIEF-phase-13 §2.8): the quick Claude review of a free
// worker's card, a session with no tools that answers apto or no apto.

const INPUT = { title: 'Totals', instruction: 'Add a total to the report.', doneWhen: 'The report shows the total.', diff: '--- a/src/report.ts\n+++ b/src/report.ts\n+export const total = 1;\n', lang: 'en' as const };

const runIn = (cwd: string, signal = new AbortController().signal): ReviewRun => ({ ...INPUT, model: 'sonnet', effort: 'low', cwd, signal });

/** A fake SDK query that answers with one result message, and keeps the options it was given. */
function fakeQuery(result: Record<string, unknown>, seen: { options?: unknown; prompt?: unknown }): QueryFn {
  return ((params: { prompt: unknown; options: unknown }) => {
    seen.options = params.options;
    seen.prompt = params.prompt;
    const messages = [{ type: 'result', ...result }] as unknown as SDKMessage[];
    const iterator = (async function* () {
      for (const message of messages) yield message;
    })();
    return Object.assign(iterator, { close: () => undefined });
  }) as unknown as QueryFn;
}

describe('the quick review of a free worker\'s card', () => {
  it('asks with the task and the diff as data between tagged markers, and cuts a long diff', () => {
    const prompt = reviewPrompt(INPUT, 'tag');
    expect(prompt).toContain('"verdict" is "apto"');
    expect(prompt).toContain('=== tag task ===');
    expect(prompt).toContain('Title: Totals');
    expect(prompt).toContain('=== tag change ===\n--- a/src/report.ts');
    expect(prompt.indexOf('=== tag end of change ===')).toBeGreaterThan(prompt.indexOf('+export const total = 1;'));
    const long = reviewPrompt({ ...INPUT, diff: 'x'.repeat(MAX_REVIEW_DIFF + 10) }, 'tag');
    expect(long).toContain('[the rest of the diff was cut]');
    expect(reviewPrompt({ ...INPUT, lang: 'es' }, 'tag')).toContain('Write the reasons in Spanish.');
  });

  it('runs with no tool, no MCP server and no settings, only the structured output', async () => {
    const options = buildReviewOptions({ run: runIn('x'), executable: 'claude', env: {}, abortController: new AbortController() });
    expect(options.tools).toEqual([]);
    expect(options.settingSources).toEqual([]);
    expect(options.mcpServers).toEqual({});
    expect(options.strictMcpConfig).toBe(true);
    expect(options.permissionMode).toBe('default');
    expect(options.outputFormat).toEqual({ type: 'json_schema', schema: REVIEW_JSON_SCHEMA });
    const allow = await options.canUseTool?.(STRUCTURED_OUTPUT_TOOL, {}, { signal: new AbortController().signal } as never);
    const deny = await options.canUseTool?.('Bash', { command: 'ls' }, { signal: new AbortController().signal } as never);
    expect(allow).toMatchObject({ behavior: 'allow' });
    expect(deny).toMatchObject({ behavior: 'deny' });
  });

  it('gives its verdict, its reasons and the tokens it used', async () => {
    const { dir, cleanup } = await tempDir('review');
    try {
      const seen: { options?: unknown } = {};
      const reviewer = new SdkCardReviewer({
        pathEnv: pathEnvIn(dir),
        findExecutable: () => 'claude',
        query: fakeQuery({ subtype: 'success', is_error: false, structured_output: { verdict: 'no apto', reasons: ['It special-cases the test input.'] }, modelUsage: { m: { inputTokens: 800, outputTokens: 60, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } } }, seen),
      });
      const answer = await reviewer.review(runIn(dir));
      expect(answer).toEqual({ verdict: 'no apto', reasons: ['It special-cases the test input.'], usage: { input: 800, output: 60, cacheRead: 0, cacheCreation: 0 } });
      // Apto too.
      const ok = new SdkCardReviewer({ pathEnv: pathEnvIn(dir), findExecutable: () => 'claude', query: fakeQuery({ subtype: 'success', structured_output: { verdict: 'apto', reasons: [] } }, {}) });
      expect((await ok.review(runIn(dir))).verdict).toBe('apto');
    } finally {
      await cleanup();
    }
  });

  it('fails without a valid verdict, or when the session failed: a review that cannot say apto is not one', async () => {
    const { dir, cleanup } = await tempDir('review');
    try {
      const make = (result: Record<string, unknown>) => new SdkCardReviewer({ pathEnv: pathEnvIn(dir), findExecutable: () => 'claude', query: fakeQuery(result, {}) });
      await expect(make({ subtype: 'success', structured_output: { verdict: 'maybe', reasons: [] } }).review(runIn(dir))).rejects.toMatchObject({ code: 'build.reviewFailed' });
      await expect(make({ subtype: 'error_max_turns', is_error: true }).review(runIn(dir))).rejects.toMatchObject({ code: 'build.reviewFailed' });
    } finally {
      await cleanup();
    }
  });

  it('has a fake for the tests that answers what it is told', async () => {
    const fake = new FakeCardReviewer((run) => (run.diff.includes('REJECT') ? { verdict: 'no apto', reasons: ['Rejected.'] } : { verdict: 'apto', reasons: [] }));
    expect((await fake.review(runIn('x'))).verdict).toBe('apto');
    expect((await fake.review({ ...runIn('x'), diff: 'REJECT' })).reasons).toEqual(['Rejected.']);
    expect(fake.runs).toHaveLength(2);
  });
});
