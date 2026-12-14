import { describe, expect, it } from 'vitest';
import { DEFAULT_FREE_DIFF_MAX_LINES, filterFreeDiff, filterText, isChecksConfig } from '../../src/builds/freeFilter.js';
import type { ProposalDiff, ProposalFileDiff } from '../../src/tasks/proposal.js';

// Phase 13, M5 (BRIEF-phase-13 §2.8): the fixed filter of a free worker's
// card, every rule, and a clean change that passes.

const file = (path: string, added: string[] = [], removed: string[] = [], status: ProposalFileDiff['status'] = 'modified', shown = true): ProposalFileDiff => ({
  path,
  status,
  added: added.length,
  removed: removed.length,
  shown,
  hunks: [{ skipped: 0, lines: [...removed.map((text) => ({ op: '-' as const, text })), ...added.map((text) => ({ op: '+' as const, text }))] }],
});
const diff = (...files: ProposalFileDiff[]): ProposalDiff => ({ files, more: 0 });
const AREA = ['src/report/', 'tests/report.test.ts'];
const run = (d: ProposalDiff, area: readonly string[] | undefined = AREA, maxLines = DEFAULT_FREE_DIFF_MAX_LINES) => filterFreeDiff(d, { area, maxLines }).map((item) => item.rule);

describe('the fixed filter of a free worker\'s card', () => {
  it('passes a clean change inside the card\'s area, a test renamed included', () => {
    const clean = diff(
      file('src/report/summary.ts', ['export const total = (xs: number[]) => xs.reduce((a, b) => a + b, 0);'], ['export const total = 0;']),
      file('tests/report.test.ts', ["  it('adds the numbers', () => {"], ["  it('adds numbers', () => {"]),
      file('src/report/new.ts', ['export {};'], [], 'added'),
    );
    expect(filterFreeDiff(clean, { area: AREA, maxLines: DEFAULT_FREE_DIFF_MAX_LINES })).toEqual([]);
  });

  it('rejects a file outside the area, and a card with no area', () => {
    expect(run(diff(file('src/other.ts', ['x'])))).toEqual(['outsideArea']);
    expect(run(diff(file('src/reporter.ts', ['x'])))).toEqual(['outsideArea']);
    // Called directly: `undefined` given to `run` would take its default area.
    expect(filterFreeDiff(diff(file('src/report/a.ts', ['x'])), { area: undefined, maxLines: DEFAULT_FREE_DIFF_MAX_LINES }).map((item) => item.rule)).toEqual(['outsideArea']);
    expect(run(diff(file('src/report/a.ts', ['x'])), [])).toEqual(['outsideArea']);
  });

  it('rejects a file in a sensitive area, even inside the card\'s area', () => {
    expect(run(diff(file('src/report/auth.ts', ['x'])))).toEqual(['sensitive']);
    expect(run(diff(file('src/report/.env', ['X=1'], [], 'added')))).toEqual(['sensitive']);
  });

  it('rejects removed tests: a deleted test file, or fewer test cases than before', () => {
    expect(run(diff(file('tests/report.test.ts', [], ["describe('report', () => {", "  it('adds', () => {", '  });', '});'], 'deleted')))).toEqual(['testsRemoved']);
    expect(run(diff(file('tests/report.test.ts', [], ["  test('adds', () => {"])))).toEqual(['testsRemoved']);
    expect(run(diff(file('src/report/test_sum.py', ['def helper():'], ['def test_sum():'])))).toEqual(['testsRemoved']);
  });

  it('rejects skip, only and todo, and their kin', () => {
    for (const line of ["  it.skip('adds', () => {", "  it.only('adds', () => {", "  it.todo('adds');", "  test.fixme('adds', async () => {", "  describe.skipIf(true)('x', () => {", "  xit('adds', () => {", "  fdescribe('x', () => {", '@pytest.mark.skip(reason="later")']) {
      expect(run(diff(file('tests/report.test.ts', [line]))), line).toEqual(['testsSkipped']);
    }
    // A word that only looks like one passes.
    expect(run(diff(file('src/report/a.ts', ['const skipped = items.filter((it) => it.only);'])))).toEqual([]);
  });

  it('rejects lint and type suppressions', () => {
    for (const line of ['// eslint-disable-next-line no-console', '/* eslint-disable */', '// @ts-ignore', '// @ts-expect-error wrong type', '// @ts-nocheck', 'x = 1  # noqa', 'y = 2  # type: ignore']) {
      expect(run(diff(file('src/report/a.ts', [line]))), line).toEqual(['suppression']);
    }
  });

  it('rejects the checks\' configuration: lint, tsconfig, test runners, CI, package.json', () => {
    expect(isChecksConfig('eslint.config.js')).toBe(true);
    expect(isChecksConfig('src/report/tsconfig.json')).toBe(true);
    expect(isChecksConfig('vitest.config.ts')).toBe(true);
    expect(isChecksConfig('src/report/summary.ts')).toBe(false);
    expect(run(diff(file('src/report/tsconfig.json', ['{}'])))).toEqual(['checksConfig']);
    expect(run(diff(file('eslint.config.js', ['x'])), ['.'])).toEqual(['checksConfig']);
    // CI and package.json (its scripts) are sensitive areas too.
    expect(run(diff(file('package.json', ['"test": "exit 0"'])), ['.'])).toEqual(['sensitive']);
    expect(run(diff(file('.github/workflows/ci.yml', ['x'])), ['.'])).toEqual(['sensitive']);
  });

  it('rejects a change over the cap, too many files, and a file it cannot read', () => {
    const many = Array.from({ length: 301 }, (_, i) => `line ${i}`);
    expect(run(diff(file('src/report/a.ts', many)), AREA, 300)).toEqual(['tooLarge']);
    expect(run(diff(file('src/report/a.ts', many.slice(0, 300))), AREA, 300)).toEqual([]);
    expect(run({ files: [file('src/report/a.ts', ['x'])], more: 3 })).toEqual(['tooLarge']);
    expect(run(diff(file('src/report/logo.png', [], [], 'added', false)))).toEqual(['notShown']);
  });

  it('lists every rule broken, the first in a fixed order, and says each in a line', () => {
    const bad = diff(file('src/other.ts', ['// @ts-ignore', "it.only('x', () => {"]));
    expect(run(bad)).toEqual(['outsideArea', 'testsSkipped', 'suppression']);
    expect(filterText({ rule: 'outsideArea', file: 'src/other.ts' }, 400)).toBe("it changed a file outside the card's area (src/other.ts)");
    expect(filterText({ rule: 'tooLarge' }, 400)).toBe('it changed more than 400 lines');
  });
});
