import { describe, expect, it } from 'vitest';
import { ASSUMED_REQUESTS_PER_CARD, proposeWorkers, workerIssues } from '../../src/builds/routing.js';

// Phase 13, M2: routing cards to workers (BRIEF-phase-13 §2.5; the user's
// decision of 2026-12-12: a sensitive card stays on Claude, even by hand).

const claude = { kind: 'claude' } as const;
const on = (name: string) => ({ kind: 'provider', name }) as const;

describe('proposeWorkers', () => {
  const providers = [{ name: 'openrouter', left: 50 }];

  it('sends simple cards to a free worker and normal ones (or unmarked) to Claude', () => {
    expect(proposeWorkers([{ kind: 'simple' }, { kind: 'normal' }, {}], { freeWorkers: true, providers })).toEqual([on('openrouter'), claude, claude]);
  });

  it('keeps a sensitive card on Claude even when the planner marked it simple', () => {
    expect(proposeWorkers([{ kind: 'simple', sensitive: 'ci' }, { kind: 'simple', sensitive: 'wholeProject' }], { freeWorkers: true, providers })).toEqual([claude, claude]);
  });

  it('with the project\'s free workers off, everything goes to Claude', () => {
    expect(proposeWorkers([{ kind: 'simple' }, { kind: 'simple' }], { freeWorkers: false, providers })).toEqual([claude, claude]);
  });

  it('gives a provider only the cards its requests left today can pay for, then Claude', () => {
    expect(ASSUMED_REQUESTS_PER_CARD).toBe(20);
    // 50 left: two whole cards.
    expect(proposeWorkers([{ kind: 'simple' }, { kind: 'simple' }, { kind: 'simple' }], { freeWorkers: true, providers })).toEqual([on('openrouter'), on('openrouter'), claude]);
    expect(proposeWorkers([{ kind: 'simple' }], { freeWorkers: true, providers: [{ name: 'openrouter', left: 19 }] })).toEqual([claude]);
    expect(proposeWorkers([{ kind: 'simple' }], { freeWorkers: true, providers: [] })).toEqual([claude]);
  });

  it('counts whole cards with the measured requests a card needs, and gives an exhausted provider none (phase 13, M4)', () => {
    const three = [{ kind: 'simple' }, { kind: 'simple' }, { kind: 'simple' }] as const;
    // 18 left at 6 a card: three whole cards, where the assumed 20 would give none.
    expect(proposeWorkers(three, { freeWorkers: true, providers: [{ name: 'openrouter', left: 18, perCard: 6 }] })).toEqual([on('openrouter'), on('openrouter'), on('openrouter')]);
    expect(proposeWorkers(three, { freeWorkers: true, providers: [{ name: 'openrouter', left: 17, perCard: 6 }] })).toEqual([on('openrouter'), on('openrouter'), claude]);
    expect(proposeWorkers(three, { freeWorkers: true, providers: [{ name: 'openrouter', left: 50, exhausted: true }] })).toEqual([claude, claude, claude]);
  });

  it('spreads cards over providers, the one with most room first, then in config order', () => {
    const two = [
      { name: 'a', left: 40 },
      { name: 'b', left: 60 },
    ];
    expect(proposeWorkers([{ kind: 'simple' }, { kind: 'simple' }, { kind: 'simple' }, { kind: 'simple' }, { kind: 'simple' }, { kind: 'simple' }], { freeWorkers: true, providers: two })).toEqual([on('b'), on('a'), on('b'), on('a'), on('b'), claude]);
  });
});

describe('workerIssues', () => {
  const options = { freeWorkers: true, providers: ['openrouter'] };

  it('nothing sent is every card on Claude, as in 1.4.x', () => {
    expect(workerIssues([{ kind: 'simple' }], undefined, { freeWorkers: false, providers: [] })).toEqual([]);
  });

  it('accepts Claude anywhere and a provider on a card outside the sensitive areas', () => {
    expect(workerIssues([{ kind: 'simple' }, { kind: 'normal' }, { sensitive: 'ci' }], [on('openrouter'), on('openrouter'), claude], options)).toEqual([]);
  });

  it('refuses a sensitive card on another worker, whatever the mark and whether the switch is on or off', () => {
    expect(workerIssues([{ kind: 'simple', sensitive: 'dependencies' }], [on('openrouter')], options)).toEqual([{ key: 'workerSensitive', n: 1, sensitive: 'dependencies' }]);
    expect(workerIssues([{ sensitive: 'guard' }], [on('openrouter')], { freeWorkers: false, providers: ['openrouter'] })).toEqual([{ key: 'workerSensitive', n: 1, sensitive: 'guard' }]);
    expect(workerIssues([{ sensitive: 'realScripts' }], [{ kind: 'codex' }], options)).toEqual([{ key: 'workerSensitive', n: 1, sensitive: 'realScripts' }]);
  });

  it('refuses a free worker with the switch off, Codex before M3, an unknown provider, and a list of another length', () => {
    expect(workerIssues([{ kind: 'simple' }], [on('openrouter')], { freeWorkers: false, providers: ['openrouter'] })).toEqual([{ key: 'workerOff', n: 1 }]);
    expect(workerIssues([{ kind: 'simple' }], [{ kind: 'codex' }], options)).toEqual([{ key: 'workerUnavailable', n: 1 }]);
    expect(workerIssues([{}, { kind: 'simple' }], [claude, on('kimi')], options)).toEqual([{ key: 'workerUnknown', n: 2 }]);
    expect(workerIssues([{}, {}], [claude], options)).toEqual([{ key: 'workersCount' }]);
  });
});
