import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { cardSensitivity } from '../../src/builds/sensitive.js';
import { PACKAGE_ROOT } from '../../src/packageRoot.js';

// Review of step 46, finding 1: a real check whose cards must go to a free
// worker or to the reserve cannot give one of them a sensitive area, or the
// card stays on Claude and the check fails for the wrong reason. Read
// statically: the scripts are never run by the tests.

const REAL = path.join(PACKAGE_ROOT, 'scripts', 'real');

/** The string literals of a `[ … ]` list in a script. */
const literals = (list: string): string[] => [...list.matchAll(/'([^'\\]*)'|"([^"\\]*)"/g)].map((match) => match[1] ?? match[2] ?? '');

/** Every card area a script writes (`area: [ … ]`). */
const areasOf = (script: string): string[][] => [...script.matchAll(/\barea: \[([^\]]*)\]/g)].map((match) => literals(match[1] ?? ''));

/** The files `sampleProject` (scripts/real/tasks-common.ts) adds to every sample project, besides the script's own. */
const SAMPLE_PROJECT_FILES = ['CLAUDE.md', 'README.md', '.briefstack/profile.json', '.gitignore'];

/**
 * The tracked files of the sample project a script makes
 * (`sampleProject(box, '<slug>', { '<file>': … })`), with the ones
 * `sampleProject` adds; `undefined` when the call cannot be read so, which
 * the test refuses rather than check folders against no files.
 */
const sampleFilesOf = (script: string): string[] | undefined => {
  const at = script.search(/sampleProject\(box, '[^']+', \{/);
  if (at === -1) return undefined;
  const body = script.slice(script.indexOf('{', at), script.indexOf('})', at));
  const own = [...body.matchAll(/'([^']+)':/g)].map((match) => match[1] ?? '');
  return own.length === 0 ? undefined : [...SAMPLE_PROJECT_FILES, ...own];
};

/**
 * Whether the script's build sends its cards off Claude: a reserve at the
 * start, or a provider or Codex as a card's worker. A heuristic over the
 * script's text: a script that sends cards out another way is not seen, so
 * a new real check of free workers (M6) is named in the list below.
 */
const sendsCardsOut = (script: string): boolean => /\breserve: provider\.name\b|kind: '(?:provider|codex)'/.test(script);

/** The real checks known to send cards off Claude: each must be found by `sendsCardsOut`. */
const KNOWN = ['check-build-reserve.ts'];

describe('the real checks whose cards go to a free worker or to the reserve', () => {
  it('give none of those cards a sensitive area, with the sample project\'s own files', async () => {
    const names = (await readdir(REAL)).filter((name) => name.endsWith('.ts'));
    const out: string[] = [];
    for (const name of names) {
      const script = await readFile(path.join(REAL, name), 'utf8');
      if (!sendsCardsOut(script)) continue;
      out.push(name);
      const files = sampleFilesOf(script);
      expect(files, `${name}: its sampleProject call cannot be read`).toBeDefined();
      const areas = areasOf(script);
      expect(areas.length, name).toBeGreaterThan(0);
      // Every `area:` of the script is read as a list: one written another way would be missed.
      expect(areas.length, `${name}: an area not written as a list`).toBe([...script.matchAll(/\barea:/g)].length);
      for (const area of areas) expect({ name, area, kind: cardSensitivity(area, files) }).toEqual({ name, area, kind: undefined });
    }
    for (const known of KNOWN) expect(out).toContain(known);
  });

  it('would catch the area step 46 left behind, and reads what it checks', () => {
    expect(cardSensitivity(['notes/env.txt'], [])).toBe('secrets');
    expect(areasOf("const BOARD = [{ area: ['notes/env.txt'], size: 'S' }];")).toEqual([['notes/env.txt']]);
    expect(sampleFilesOf("await sampleProject(box, 'notes', { 'docs/BRIEF.md': BRIEF, 'notes/.keep': '' });")).toEqual([...SAMPLE_PROJECT_FILES, 'docs/BRIEF.md', 'notes/.keep']);
    expect(sampleFilesOf('await sampleProject(box, SLUG, FILES);')).toBeUndefined();
    expect(sendsCardsOut("tasks: [{ worker: { kind: 'codex' } }]")).toBe(true);
    expect(sendsCardsOut("tasks: [{ worker: { kind: 'claude' } }]")).toBe(false);
  });
});
