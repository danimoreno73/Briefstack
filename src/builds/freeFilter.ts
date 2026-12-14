import type { ProposalDiff } from '../tasks/proposal.js';
import { pathParts, sensitivePathKind } from './sensitive.js';

/**
 * The fixed filter of a free worker's card (BRIEF-phase-13 §2.8 and §4;
 * phase 13, M5): before the join, in code, without asking any model, a free
 * worker's change is rejected when it
 * - touches a file outside the card's area (for a free worker's card the
 *   area is a boundary, not a hint), or in a sensitive area
 *   (`src/builds/sensitive.ts`);
 * - removes tests (more test cases removed than added), or adds `skip`,
 *   `only`, `todo` (or `fixme`, `xit`, `fit` and their kin);
 * - adds a lint or type suppression (`eslint-disable`, `@ts-ignore`,
 *   `@ts-expect-error`, `@ts-nocheck`);
 * - touches the checks' configuration: lint, tsconfig, the test runners'
 *   configuration, CI, or `package.json` (its scripts: a manifest is also a
 *   sensitive area);
 * - changes more lines than the cap, or a file the diff cannot show (binary,
 *   a link, a submodule, too large), or more files than it lists.
 * There is no setting that turns it off. A rejected card is redone by
 * Claude from scratch, with the reason on the card.
 */

/**
 * Lines a free worker's card may change at most (added plus removed), unless
 * config.json says otherwise. A `simple` card is a small mechanical change
 * in one area (a page, the tests of a bounded function, a document): 400
 * lines holds such a change with its tests, and a change past it was not
 * simple. config.json's `freeDiffMaxLines` changes it.
 */
export const DEFAULT_FREE_DIFF_MAX_LINES = 400;
export const MAX_FREE_DIFF_LINES = 100_000;

export const FILTER_RULES = ['outsideArea', 'sensitive', 'testsRemoved', 'testsSkipped', 'suppression', 'checksConfig', 'tooLarge', 'notShown'] as const;
export type FilterRule = (typeof FILTER_RULES)[number];

/** Why the filter rejected a change: the first rule broken, and the file when there is one. */
export interface FilterRejection {
  rule: FilterRule;
  file?: string;
}

/** A test case's own line: `it(`, `test(`, `describe(` (with `.each`, `.concurrent`…) in JavaScript, `def test_` in Python. */
const TEST_CASE = /^\s*(?:(?:it|test|describe|suite|context)(?:\.[a-z]+)*\s*\(|def\s+test_|async\s+def\s+test_)/;
/** A test skipped, focused or left to do. */
const TEST_SKIP = /\b(?:it|test|describe|suite|context|bench)\s*\.\s*(?:skip|only|todo|fixme|skipIf|runIf)\s*[(.`]|\b[xf](?:it|describe|test)\s*\(|@pytest\.mark\.(?:skip|skipif|xfail)\b|\bunittest\.skip\b|@(?:Disabled|Ignore)\b/;
/** A lint or type suppression. */
const SUPPRESSION = /eslint-disable|@ts-ignore|@ts-expect-error|@ts-nocheck|biome-ignore|oxlint-disable|# *(?:noqa|type: *ignore|pylint: *disable)\b/;

/** The checks' configuration (besides CI and package.json, which the sensitive rule already names). */
const CHECKS_CONFIG_NAME = /^(?:\.eslintrc(?:\..+)?|eslint\.config\.[a-z]+|\.eslintignore|\.prettierrc(?:\..+)?|prettier\.config\.[a-z]+|\.prettierignore|biome\.jsonc?|\.oxlintrc\.json|tsconfig(?:\..+)?\.json|jsconfig(?:\..+)?\.json|(?:vitest|vite|jest|playwright|karma|cypress|mocha|ava|babel)\.config\.[a-z]+|vitest\.workspace\.[a-z]+|\.mocharc(?:\..+)?|\.babelrc(?:\..+)?|\.c8rc(?:\.json)?|\.nycrc(?:\..+)?|\.editorconfig|\.ruff\.toml|ruff\.toml|\.flake8|tox\.ini|pytest\.ini|mypy\.ini|\.pylintrc|setup\.cfg|makefile|justfile|\.pre-commit-config\.yaml)$/;

/** Whether `file` is `area`, or under it (parts compared as the sensitive rule and the overlap compare them). */
function inArea(file: string, area: readonly string[]): boolean {
  const parts = pathParts(file);
  return area.some((item) => {
    const own = pathParts(item);
    // `.` or an empty path is the whole project: every file is in it (and the sensitive rule already kept such a card on Claude).
    return own.length <= parts.length && own.every((part, i) => part === parts[i]);
  });
}

/** Whether a path is part of the checks' configuration. */
export function isChecksConfig(file: string): boolean {
  const parts = pathParts(file);
  const name = parts[parts.length - 1] ?? '';
  return CHECKS_CONFIG_NAME.test(name);
}

/** The added and removed lines of a file's hunks. */
function linesOf(file: ProposalDiff['files'][number]): { added: string[]; removed: string[] } {
  const added: string[] = [];
  const removed: string[] = [];
  for (const hunk of file.hunks) {
    for (const line of hunk.lines) {
      if (line.op === '+') added.push(line.text);
      else if (line.op === '-') removed.push(line.text);
    }
  }
  return { added, removed };
}

/**
 * Every rule a free worker's change breaks, in the order above (the first is
 * what the card shows); `[]` when the change may be joined. `area`
 * `undefined` or empty is the whole project, which only the sensitive rule
 * would have let through: it is then refused as outside any area.
 */
export function filterFreeDiff(diff: ProposalDiff, options: { area: readonly string[] | undefined; maxLines: number }): FilterRejection[] {
  const out: FilterRejection[] = [];
  const area = options.area ?? [];
  let lines = 0;
  let testsRemoved = 0;
  let testsAdded = 0;
  let removedIn: string | undefined;
  for (const file of diff.files) {
    if (area.length === 0 || !inArea(file.path, area)) out.push({ rule: 'outsideArea', file: file.path });
    if (sensitivePathKind(file.path) !== undefined) out.push({ rule: 'sensitive', file: file.path });
    if (isChecksConfig(file.path)) out.push({ rule: 'checksConfig', file: file.path });
    if (!file.shown) {
      out.push({ rule: 'notShown', file: file.path });
      continue;
    }
    const { added, removed } = linesOf(file);
    lines += added.length + removed.length;
    const lost = removed.filter((line) => TEST_CASE.test(line)).length;
    testsRemoved += lost;
    testsAdded += added.filter((line) => TEST_CASE.test(line)).length;
    if (lost > 0) removedIn ??= file.path;
    if (added.some((line) => TEST_SKIP.test(line))) out.push({ rule: 'testsSkipped', file: file.path });
    if (added.some((line) => SUPPRESSION.test(line))) out.push({ rule: 'suppression', file: file.path });
  }
  if (testsRemoved > testsAdded) out.push({ rule: 'testsRemoved', ...(removedIn === undefined ? {} : { file: removedIn }) });
  if (diff.more > 0 || lines > options.maxLines) out.push({ rule: 'tooLarge' });
  const order = (rule: FilterRule): number => FILTER_RULES.indexOf(rule);
  return out.sort((a, b) => order(a.rule) - order(b.rule));
}

/** The filter's verdict in one line, in English, for the card's detail and the redo's prompt: the rule and the file. */
export function filterText(rejection: FilterRejection, maxLines: number): string {
  const file = rejection.file === undefined ? '' : ` (${rejection.file})`;
  switch (rejection.rule) {
    case 'outsideArea':
      return `it changed a file outside the card's area${file}`;
    case 'sensitive':
      return `it changed a file in a sensitive area${file}`;
    case 'testsRemoved':
      return `it removed tests${file}`;
    case 'testsSkipped':
      return `it skipped, focused or left a test to do${file}`;
    case 'suppression':
      return `it added a lint or type suppression${file}`;
    case 'checksConfig':
      return `it changed the checks' configuration${file}`;
    case 'tooLarge':
      return `it changed more than ${maxLines} lines`;
    case 'notShown':
      return `it changed a file that cannot be read as text${file}`;
  }
}
