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

/** The tracked files of the sample project a script makes (`sampleProject(box, '<slug>', { '<file>': … })`), when it makes one. */
const sampleFilesOf = (script: string): string[] => {
  const at = script.search(/sampleProject\(box, '[^']+', \{/);
  if (at === -1) return [];
  const body = script.slice(script.indexOf('{', at), script.indexOf('})', at));
  return [...body.matchAll(/'([^']+)':/g)].map((match) => match[1] ?? '');
};

/** Whether the script's build sends its cards off Claude: a reserve at the start, or a provider as a card's worker. */
const sendsCardsOut = (script: string): boolean => /\breserve: provider\.name\b|kind: 'provider'/.test(script);

describe('the real checks whose cards go to a free worker or to the reserve', () => {
  it('give none of those cards a sensitive area, with the sample project\'s own files', async () => {
    const names = (await readdir(REAL)).filter((name) => name.endsWith('.ts'));
    const out: string[] = [];
    for (const name of names) {
      const script = await readFile(path.join(REAL, name), 'utf8');
      if (!sendsCardsOut(script)) continue;
      out.push(name);
      const files = sampleFilesOf(script);
      const areas = areasOf(script);
      expect(areas.length, name).toBeGreaterThan(0);
      for (const area of areas) expect({ name, area, kind: cardSensitivity(area, files) }).toEqual({ name, area, kind: undefined });
    }
    // At least the reserve's check (phase 12) is read; a free workers' check joins it in M6.
    expect(out).toContain('check-build-reserve.ts');
  });

  it('would catch the area step 46 left behind', () => {
    expect(cardSensitivity(['notes/env.txt'], [])).toBe('secrets');
    expect(areasOf("const BOARD = [{ area: ['notes/env.txt'], size: 'S' }];")).toEqual([['notes/env.txt']]);
    expect(sampleFilesOf("await sampleProject(box, 'notes', { 'docs/BRIEF.md': BRIEF, 'notes/.keep': '' });")).toEqual(['docs/BRIEF.md', 'notes/.keep']);
  });
});
