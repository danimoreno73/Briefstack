import { describe, expect, it } from 'vitest';
import { CODEX_DEFAULT_RESET_MS, codexLimit, codexTryAgainAt, MAX_RESET_AHEAD_MS, nextUtcDay, providerResetAfter, resetInText } from '../../src/workers/limits.js';

// Phase 13, M4 (BRIEF-phase-13 §2.7; decisions.md, "Phase 13: H0", 7 and
// 10): when a free worker's limit resets. Times in the server's own zone are
// built with the local Date constructors, so the tests hold in any zone.

const NOW = new Date(2026, 11, 13, 14, 0, 0);

describe('a reserve provider\'s reset', () => {
  it('is the next UTC midnight when the error carries none: a documented guess', () => {
    const now = new Date(Date.UTC(2026, 11, 13, 23, 59, 30));
    expect(nextUtcDay(now).toISOString()).toBe('2026-12-14T00:00:00.000Z');
    expect(providerResetAfter('API Error: 429 {"error":{"code":429,"message":"Rate limit exceeded"}}', now)).toEqual({ until: new Date('2026-12-14T00:00:00.000Z'), fromError: false });
  });

  it('takes the reset the error carries over the UTC day: X-RateLimit-Reset in ms or s, or resets_at', () => {
    const now = new Date(Date.UTC(2026, 11, 13, 10, 0, 0));
    const at = Date.UTC(2026, 11, 13, 12, 30, 0);
    expect(resetInText(`429 Rate limit exceeded: free-models-per-day. "X-RateLimit-Reset":"${at}"`, now)?.getTime()).toBe(at);
    expect(resetInText(`x-ratelimit-reset: ${at / 1000}`, now)?.getTime()).toBe(at);
    expect(resetInText('{"resets_at":"2026-12-13T12:30:00Z"}', now)?.getTime()).toBe(at);
    expect(resetInText(`resetsAt=${at}`, now)?.getTime()).toBe(at);
    expect(providerResetAfter(`X-RateLimit-Reset: ${at}`, now)).toEqual({ until: new Date(at), fromError: true });
  });

  it('does not believe a reset in the past or more than eight days ahead', () => {
    const now = new Date(Date.UTC(2026, 11, 13, 10, 0, 0));
    expect(resetInText(`X-RateLimit-Reset: ${Date.UTC(2026, 11, 13, 9, 0, 0)}`, now)).toBeUndefined();
    expect(resetInText(`X-RateLimit-Reset: ${now.getTime() + MAX_RESET_AHEAD_MS + 60_000}`, now)).toBeUndefined();
    expect(providerResetAfter(`X-RateLimit-Reset: ${Date.UTC(2026, 11, 13, 9, 0, 0)}`, now).fromError).toBe(false);
  });
});

describe('Codex\'s limit answer', () => {
  it('recognises the usage limit, with a typographic or a straight apostrophe, and the 429s it gave up on', () => {
    expect(codexLimit('You’ve hit your usage limit. Upgrade to Plus to continue using Codex (https://chatgpt.com/explore/plus), or try again later.', NOW)?.kind).toBe('usage');
    expect(codexLimit("You've hit your usage limit. or try again later.", NOW)?.kind).toBe('usage');
    expect(codexLimit('exceeded retry limit, last status: 429 Too Many Requests', NOW)?.kind).toBe('rateLimit');
    expect(codexLimit('unexpected status 429: {"detail":"slow down"}', NOW)?.kind).toBe('rateLimit');
    expect(codexLimit('unexpected status 500: oops', NOW)).toBeUndefined();
    expect(codexLimit('stream disconnected before completion', NOW)).toBeUndefined();
  });

  it('reads "try again at 3:05 PM." as today in the server\'s zone, and a time already past as tomorrow\'s', () => {
    expect(codexTryAgainAt('You’ve hit your usage limit. Upgrade to Plus …, or try again at 3:05 PM.', NOW)).toEqual(new Date(2026, 11, 13, 15, 5));
    expect(codexTryAgainAt('… or try again at 12:10 AM.', NOW)).toEqual(new Date(2026, 11, 14, 0, 10));
    expect(codexTryAgainAt('… or try again at 9:00 AM.', NOW)).toEqual(new Date(2026, 11, 14, 9, 0));
  });

  it('reads "try again at Dec 15th, 2026 3:05 PM." with its date', () => {
    expect(codexTryAgainAt('… or try again at Dec 15th, 2026 3:05 PM.', NOW)).toEqual(new Date(2026, 11, 15, 15, 5));
    expect(codexTryAgainAt('… or try again at Dec 1st, 2026 3:05 PM.', NOW)).toBeUndefined();
    expect(codexTryAgainAt('… or try again at Foo 15th, 2026 3:05 PM.', NOW)).toBeUndefined();
    expect(codexTryAgainAt('… or try again at 13:05 PM.', NOW)).toBeUndefined();
  });

  it('marks it until the time it gives, else one hour', () => {
    expect(codexLimit('You’ve hit your usage limit. … or try again at 3:05 PM.', NOW)).toEqual({ kind: 'usage', until: new Date(2026, 11, 13, 15, 5), fromText: true });
    expect(codexLimit('You’ve hit your usage limit. … or try again later.', NOW)).toEqual({ kind: 'usage', until: new Date(NOW.getTime() + CODEX_DEFAULT_RESET_MS), fromText: false });
    expect(codexLimit('exceeded retry limit, last status: 429', NOW)).toEqual({ kind: 'rateLimit', until: new Date(NOW.getTime() + 60 * 60_000), fromText: false });
  });
});
