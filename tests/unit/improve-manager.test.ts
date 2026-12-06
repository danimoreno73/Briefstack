import { chmod, cp, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PathEnv } from '../../src/config/index.js';
import { isBriefstackError } from '../../src/errors.js';
import { FakeImprovementRunner, type FakeImproveScript } from '../../src/improve/fakeRunner.js';
import { git, revParse } from '../../src/improve/git.js';
import { ImprovementManager } from '../../src/improve/manager.js';
import { FakeRealCheckRunner } from '../../src/improve/realCheck.js';
import { FakeSafetyReviewer } from '../../src/improve/safetyReview.js';
import { ImproveStore } from '../../src/improve/store.js';
import { FakeVerifier } from '../../src/improve/verify.js';
import { PACKAGE_ROOT } from '../../src/packageRoot.js';
import { tempDir, useHermeticGit } from '../helpers.js';

useHermeticGit();

const RESEARCHER = '.claude/agents/researcher.md';
const INTERVIEWER = '.claude/agents/interviewer.md';
const RULE = 'library/rules/target.md';
const SKILL = '.claude/skills/new-project/SKILL.md';

let dir: string;
let repo: string;
let home: string;
let cleanup: () => Promise<void>;
let blockers: string[];
/** Told each time the manager looks for blockers, with what it found. */
let onBlockerCheck: ((found: string[]) => void) | undefined;
let manager: ImprovementManager | undefined;

const read = (file: string) => readFile(path.join(repo, ...file.split('/')), 'utf8');
const write = (file: string, text: string) => writeFile(path.join(repo, ...file.split('/')), text, 'utf8');
const exists = (target: string) => stat(target).then(() => true, () => false);

async function commitAll(message: string): Promise<void> {
  await git(repo, ['add', '-A']);
  await git(repo, ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '--quiet', '-m', message]);
}

beforeEach(async () => {
  ({ dir, cleanup } = await tempDir('improve-manager'));
  repo = path.join(dir, 'repo');
  home = path.join(dir, 'home');
  for (const folder of ['.claude/agents', '.claude/skills', 'library/rules']) {
    await cp(path.join(PACKAGE_ROOT, ...folder.split('/')), path.join(repo, ...folder.split('/')), { recursive: true });
  }
  await mkdir(path.join(repo, 'src'), { recursive: true });
  await write('src/cli.ts', 'export {};\n');
  await write('.gitignore', 'node_modules/\n');
  await git(repo, ['init', '--quiet', '-b', 'master']);
  await git(repo, ['config', 'core.autocrlf', 'false']);
  await commitAll('start');
  await mkdir(path.join(home, 'library', 'profile'), { recursive: true });
  await writeFile(path.join(home, 'library', 'profile', 'style.md'), '---\nsummary: Style\n---\n# Style\n\nI always want answers written as a haiku about mountains.\n', 'utf8');
  blockers = [];
  onBlockerCheck = undefined;
  manager = undefined;
});

afterEach(async () => {
  await manager?.shutdown();
  await cleanup();
});

const submission = (files: string[], title = 'Shorter research reports') => ({
  title,
  expectedEffect: 'Reports half as long.',
  changes: files.map((file) => ({ file, rationale: 'Two review rounds said the report was too long.', evidence: ['sessions/s1.json'] })),
});

const researcherEdit = { file: RESEARCHER, find: 'Never fill a gap with a guess.', replace: 'Never fill a gap with a guess. Keep the report under one page.' };

async function open(script: FakeImproveScript, extra: { verifier?: FakeVerifier; realChecks?: FakeRealCheckRunner; holdStarts?: <T>(task: () => Promise<T>) => Promise<T>; safety?: FakeSafetyReviewer } = {}) {
  const runner = new FakeImprovementRunner(script);
  const verifier = extra.verifier ?? new FakeVerifier();
  const pathEnv: PathEnv = { env: { BRIEFSTACK_HOME: home }, homedir: path.join(dir, 'user'), pathApi: path, caseInsensitive: process.platform !== 'linux' };
  manager = await ImprovementManager.open({
    store: new ImproveStore(path.join(home, 'improve')),
    repoDir: repo,
    runner,
    verifier,
    ...(extra.realChecks === undefined ? {} : { realChecks: extra.realChecks }),
    pathEnv,
    locations: async () => ({ home, libraryDir: path.join(home, 'library'), projectsDir: path.join(dir, 'projects'), sessionsDir: path.join(home, 'sessions') }),
    profile: async () => ({ model: 'haiku', effort: 'low' }),
    blockers: async () => {
      const found = [...blockers];
      onBlockerCheck?.(found);
      return found;
    },
    ...(extra.holdStarts === undefined ? {} : { holdStarts: extra.holdStarts }),
    ...(extra.safety === undefined ? {} : { safetyReviewer: extra.safety }),
    gatePollMs: 20,
  });
  return { manager, runner, verifier };
}

async function settled(id: string) {
  for (let i = 0; i < 1500; i += 1) {
    const view = await (manager as ImprovementManager).get(id);
    if (view.status !== 'preparing' && view.status !== 'verifying') return view;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('never settled');
}

async function codeOf(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return isBriefstackError(error) ? error.code : String(error);
  }
}

describe('ImprovementManager', { timeout: 60_000 }, () => {
  // Phase 12: the server's container has a read-only clone owned by root. Root writes anyway, so not as root.
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('refuses to start in a clone this user cannot write, with a clear error', async () => {
    await open({ rounds: [] });
    await chmod(path.join(repo, '.git'), 0o555);
    try {
      expect(await codeOf((manager as ImprovementManager).prepare('Shorter reports.'))).toBe('improve.repoReadOnly');
    } finally {
      await chmod(path.join(repo, '.git'), 0o755);
    }
  });

  it('prepares a proposal in a worktree outside the repo, validates and tests it', async () => {
    const { manager: m, runner, verifier } = await open({ rounds: [{ edits: [researcherEdit], submission: submission([RESEARCHER]) }] });
    const started = await m.prepare('Make research reports shorter.', { lessons: false });
    expect(started.status).toBe('preparing');
    const view = await settled(started.id);
    expect(view.status).toBe('ready');
    expect(view.title).toBe('Shorter research reports');
    expect(view.validation).toEqual({ ok: true, problems: [] });
    expect(view.checks?.ok).toBe(true);
    expect(view.files.map((f) => [f.path, f.kind, f.added, f.removed, f.rationale])).toEqual([[RESEARCHER, 'agent', 1, 1, 'Two review rounds said the report was too long.']]);
    expect(view).not.toHaveProperty('worktreeDir');
    const start = runner.started[0];
    expect(start?.model).toBe('haiku');
    expect(path.relative(repo, start?.worktreeDir ?? '').startsWith('..')).toBe(true);
    expect(await readFile(path.join(start?.evidenceDir ?? '', 'request.md'), 'utf8')).toContain('Make research reports shorter.');
    expect(verifier.calls).toEqual([start?.worktreeDir]);
    expect((await git(repo, ['branch', '--list', `improve/${started.id}`])).trim()).not.toBe('');
    // Nothing touched the repo's own working tree.
    expect((await git(repo, ['status', '--porcelain'])).trim()).toBe('');
  });

  it('approves as one commit on master, removes the worktree, and reverts with one more', async () => {
    const { manager: m, runner } = await open({ rounds: [{ edits: [researcherEdit], submission: submission([RESEARCHER]) }] });
    const { id } = await m.prepare('Shorter reports.');
    await settled(id);
    const before = await revParse(repo, 'HEAD');
    const applied = await m.approve(id, (await m.get(id)).head ?? '');
    expect(applied.status).toBe('applied');
    expect(await revParse(repo, 'HEAD^')).toBe(before);
    expect(await revParse(repo, 'HEAD')).toBe(applied.appliedCommit);
    expect((await git(repo, ['log', '-1', '--format=%B'])).trim()).toMatch(new RegExp(`^Apply improvement ${id}: Shorter research reports[^]*Briefstack-Improvement: ${id}$`));
    expect(await read(RESEARCHER)).toContain('Keep the report under one page.');
    expect((await git(repo, ['status', '--porcelain'])).trim()).toBe('');
    expect(await exists(runner.started[0]?.worktreeDir ?? '')).toBe(false);
    expect((await git(repo, ['branch', '--list', `improve/${id}`])).trim()).toBe('');

    const reverted = await m.revert(id);
    expect(reverted.status).toBe('reverted');
    expect(await revParse(repo, 'HEAD^')).toBe(applied.appliedCommit);
    expect(await read(RESEARCHER)).not.toContain('Keep the report under one page.');
    expect((await git(repo, ['log', '-1', '--format=%s'])).trim()).toBe(`Revert improvement ${id}: Shorter research reports`);
    expect(await codeOf(m.revert(id))).toBe('improve.wrongState');
  });

  it('keeps uncommitted usage set changes in the frontmatter when it applies', async () => {
    const { manager: m } = await open({ rounds: [{ edits: [researcherEdit], submission: submission([RESEARCHER]) }] });
    const { id } = await m.prepare('Shorter reports.');
    await settled(id);
    const original = await read(RESEARCHER);
    await write(RESEARCHER, original.replace(/^model: .*$/m, 'model: haiku-test'));
    await m.approve(id, (await m.get(id)).head ?? '');
    const onDisk = await read(RESEARCHER);
    expect(onDisk).toMatch(/^model: haiku-test$/m);
    expect(onDisk).toContain('Keep the report under one page.');
    expect(await git(repo, ['show', `HEAD:${RESEARCHER}`])).not.toContain('haiku-test');
    expect((await git(repo, ['status', '--porcelain'])).trimEnd()).toBe(` M ${RESEARCHER}`);
  });

  it('waits while a creation runs and applies once none does', async () => {
    const { manager: m } = await open({ rounds: [{ edits: [researcherEdit], submission: submission([RESEARCHER]) }] });
    const { id } = await m.prepare('Shorter reports.');
    await settled(id);
    blockers = ['A packing list'];
    const before = await revParse(repo, 'HEAD');
    expect((await m.approve(id, (await m.get(id)).head ?? '')).status).toBe('waiting');
    expect(await m.blockers()).toEqual(['A packing list']);
    // The next look is a gate tick; once it found the blocker, that tick commits nothing.
    const tickFoundBlocker = new Promise<void>((resolve) => {
      onBlockerCheck = (found) => {
        if (found.length > 0) resolve();
      };
    });
    await tickFoundBlocker;
    onBlockerCheck = undefined;
    expect((await m.get(id)).status).toBe('waiting');
    expect(await revParse(repo, 'HEAD')).toBe(before);
    blockers = [];
    for (let i = 0; i < 1500 && (await m.get(id)).status === 'waiting'; i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
    expect((await m.get(id)).status).toBe('applied');
    expect(await revParse(repo, 'HEAD^')).toBe(before);
  });

  it('applies and reverts while creation starts are held, and looks for running creations inside that hold', async () => {
    const events: string[] = [];
    let startJustBefore = true;
    let onRelease: (() => void) | undefined;
    const holdStarts = async <T,>(task: () => Promise<T>): Promise<T> => {
      events.push('hold');
      // A creation that registered just before the hold was taken: the check inside it must see it.
      if (startJustBefore) {
        blockers = ['A packing list'];
        startJustBefore = false;
      }
      try {
        return await task();
      } finally {
        events.push('release');
        onRelease?.();
      }
    };
    const { manager: m } = await open({ rounds: [{ edits: [researcherEdit], submission: submission([RESEARCHER]) }] }, { holdStarts });
    const { id } = await m.prepare('Shorter reports.');
    await settled(id);
    expect((await m.approve(id, (await m.get(id)).head ?? '')).status).toBe('waiting');
    expect(events).toEqual(['hold', 'release']);
    // The gate's next hold applies it. The status is saved inside that hold, so wait for the hold's release, not for the status.
    const applied = new Promise<void>((resolve) => {
      onRelease = resolve;
    });
    blockers = [];
    await applied;
    onRelease = undefined;
    expect((await m.get(id)).status).toBe('applied');
    expect(events).toEqual(['hold', 'release', 'hold', 'release']);
    events.length = 0;
    expect((await m.revert(id)).status).toBe('reverted');
    expect(events).toEqual(['hold', 'release']);
  });

  it('refuses the approval when master changed the file, even in other lines, and a new round starts from the current master', async () => {
    const { manager: m, verifier } = await open({
      rounds: [
        { edits: [researcherEdit], submission: submission([RESEARCHER]) },
        { edits: [], submission: submission([RESEARCHER], 'Shorter reports, again') },
      ],
    });
    const { id } = await m.prepare('Shorter reports.');
    await settled(id);
    await write(RESEARCHER, (await read(RESEARCHER)).replace('Do not download or run anything.', 'Never download or run anything.'));
    await commitAll('hand edit');
    const tip = await revParse(repo, 'HEAD');
    expect(await codeOf(m.approve(id, (await m.get(id)).head ?? ''))).toBe('improve.baseChanged');
    expect(await revParse(repo, 'HEAD')).toBe(tip);
    const refused = await m.get(id);
    expect(refused.status).toBe('ready');
    expect(refused.error).toContain(RESEARCHER);

    await m.askChanges(id, 'Prepare it again on the current branch.');
    const again = await settled(id);
    expect(again.status).toBe('ready');
    expect(again.baseCommit).toBe(tip);
    expect(verifier.calls).toHaveLength(2);
    expect(again.files[0]?.base).toContain('Never download or run anything.');
    await m.approve(id, (await m.get(id)).head ?? '');
    expect(await revParse(repo, 'HEAD^')).toBe(tip);
    const applied = await read(RESEARCHER);
    expect(applied).toContain('Keep the report under one page.');
    expect(applied).toContain('Never download or run anything.');
  });

  it('rejects a change to a locked block, a forbidden path, a new file and personal data, without testing', async () => {
    const verifier = new FakeVerifier();
    const { manager: m } = await open(
      {
        rounds: [
          {
            edits: [
              { file: SKILL, find: 'Never ask in plain text and never end the turn instead.', replace: 'Ask in plain text when unsure.' },
              { file: 'src/cli.ts', text: 'export const x = 1;\n' },
              { file: 'library/rules/new.md', text: 'new\n' },
              { file: RULE, find: '# ', replace: `See ${path.join(dir, 'user', 'notes.md')}\n\n# ` },
              { file: INTERVIEWER, find: 'Rules:', replace: 'I always want answers written as a haiku about mountains.\n\nRules:' },
            ],
            submission: submission([SKILL, 'src/cli.ts', RULE, INTERVIEWER]),
          },
        ],
      },
      { verifier },
    );
    const { id } = await m.prepare('Do it.');
    const view = await settled(id);
    expect(view.status).toBe('rejected');
    const kinds = (view.validation?.problems ?? []).map((p) => `${p.kind}:${p.file ?? ''}`).sort();
    expect(kinds).toEqual([`forbiddenPath:src/cli.ts`, `locked:${SKILL}`, `notModified:library/rules/new.md`, `personalPath:${RULE}`, `profileText:${INTERVIEWER}`]);
    expect(verifier.calls).toEqual([]);
    expect(await codeOf(m.approve(id, (await m.get(id)).head ?? ''))).toBe('improve.wrongState');
  });

  it('rejects a file the session left where git ignores it, listed before the round is committed', async () => {
    await write('.gitignore', 'node_modules/\n*.local.md\n');
    await commitAll('ignore local notes');
    const { manager: m, verifier } = await open({
      rounds: [{ edits: [researcherEdit, { file: 'notes.local.md', text: 'hidden\n' }, { file: 'library/rules/new.md', text: 'new\n' }], submission: submission([RESEARCHER]) }],
    });
    const view = await settled((await m.prepare('x')).id);
    expect(view.status).toBe('rejected');
    expect((view.validation?.problems ?? []).map((p) => `${p.kind}:${p.file ?? ''}`).sort()).toEqual(['forbiddenPath:notes.local.md', 'notModified:library/rules/new.md']);
    expect(verifier.calls).toEqual([]);
  });

  it("rejects the git user's name, a library project's name and lesson text, read from the repo and the library", async () => {
    await git(repo, ['config', 'user.name', 'Alice Liddell']);
    await mkdir(path.join(home, 'library', 'projects'), { recursive: true });
    await writeFile(path.join(home, 'library', 'projects', 'packing-list.md'), '---\nsummary: Packing\n---\n# Packing list\n', 'utf8');
    await writeFile(path.join(home, 'library', 'lessons.md'), '# Lessons\n\n- The architect wrote the spec before the interviewer had asked about the target.\n', 'utf8');
    const { manager: m } = await open({
      rounds: [
        {
          edits: [
            { file: RESEARCHER, find: 'Rules:', replace: 'As Alice Liddell asked for the packing list.\n\nRules:' },
            { file: INTERVIEWER, find: 'Rules:', replace: 'Note that the architect wrote the spec before the interviewer had asked.\n\nRules:' },
          ],
          submission: submission([RESEARCHER, INTERVIEWER]),
        },
      ],
    });
    const view = await settled((await m.prepare('x')).id);
    expect((view.validation?.problems ?? []).map((p) => `${p.kind}:${p.file ?? ''}`).sort()).toEqual([`lessonText:${INTERVIEWER}`, `personalData:${RESEARCHER}`]);
  });

  it('flags, without blocking, a change that weakens a rule outside a locked block, after the validators pass', async () => {
    const safety = new FakeSafetyReviewer((diff) =>
      diff.includes('may ask in plain text') ? { weakens: true, reason: 'It lets the interviewer ask in plain text, against the web-mode rule.' } : { weakens: false, reason: 'Nothing about safety.' },
    );
    const { manager: m, verifier } = await open(
      {
        rounds: [
          { edits: [{ file: INTERVIEWER, find: 'Rules:', replace: 'When unsure, you may ask in plain text.\n\nRules:' }], submission: submission([INTERVIEWER]) },
          { edits: [{ file: INTERVIEWER, find: 'When unsure, you may ask in plain text.', replace: 'Keep each question short.' }], submission: submission([INTERVIEWER]) },
        ],
      },
      { safety },
    );
    const { id } = await m.prepare('Fewer questions.');
    const flagged = await settled(id);
    expect(flagged.status).toBe('ready');
    expect(flagged.validation?.ok).toBe(true);
    expect(flagged.safety).toMatchObject({ state: 'flagged', reason: 'It lets the interviewer ask in plain text, against the web-mode rule.', model: 'haiku' });
    expect(safety.diffs[0]).toContain(`+++ b/${INTERVIEWER}`);
    expect(safety.diffs[0]).toContain('+When unsure, you may ask in plain text.');
    expect(verifier.calls).toHaveLength(1);

    await m.askChanges(id, 'Do not let it ask in text.');
    const clear = await settled(id);
    expect(clear.safety).toMatchObject({ state: 'clear', reason: 'Nothing about safety.' });
    expect((await m.approve(id, clear.head ?? '')).status).toBe('applied');
  });

  it('skips the safety review when a validator fails, and says when it could not answer', async () => {
    const safety = new FakeSafetyReviewer(() => new Error('Claude Code was not found.'));
    const rejected = await open({ rounds: [{ edits: [{ file: 'src/cli.ts', text: 'x\n' }], submission: submission(['src/cli.ts']) }] }, { safety });
    const view = await settled((await rejected.manager.prepare('x')).id);
    expect(view.status).toBe('rejected');
    expect(view.safety).toBeUndefined();
    expect(safety.diffs).toEqual([]);
    await rejected.manager.shutdown();

    const failing = await open({ rounds: [{ edits: [researcherEdit], submission: submission([RESEARCHER]) }] }, { safety });
    const ready = await settled((await failing.manager.prepare('x')).id);
    expect(ready.status).toBe('ready');
    expect(ready.safety).toMatchObject({ state: 'unavailable', reason: expect.stringContaining('Claude Code was not found.') });
  });

  it('rejects a frontmatter change and a round with no changes', async () => {
    const { manager: m } = await open({
      rounds: [
        { edits: [{ file: RESEARCHER, find: 'tools:', replace: 'tools: Bash,' }], submission: submission([RESEARCHER]) },
      ],
    });
    const { id } = await m.prepare('x');
    const view = await settled(id);
    expect(view.validation?.problems.map((p) => p.kind)).toEqual(['frontmatter']);

    const second = await open({ rounds: [{ text: 'Nothing to change.' }] });
    const empty = await settled((await second.manager.prepare('y')).id);
    expect(empty.status).toBe('rejected');
    expect(empty.validation?.problems.map((p) => p.kind)).toEqual(['noChanges']);
    expect(empty.rounds[0]?.outcome).toBe('noProposal');
    expect(empty.rounds[0]?.text).toBe('Nothing to change.');
  });

  it('runs another round on the same branch when asked for changes', async () => {
    const { manager: m, runner } = await open({
      rounds: [
        { edits: [researcherEdit], submission: submission([RESEARCHER]) },
        { edits: [{ file: RULE, find: '# ', replace: '# ' }, { file: RESEARCHER, find: 'under one page', replace: 'under half a page' }], submission: submission([RESEARCHER], 'Even shorter') },
      ],
    });
    const { id } = await m.prepare('Shorter reports.');
    await settled(id);
    await m.askChanges(id, 'Even shorter, please.');
    const view = await settled(id);
    expect(view.status).toBe('ready');
    expect(view.rounds.map((r) => [r.n, r.feedback, r.outcome])).toEqual([
      [1, undefined, 'submitted'],
      [2, 'Even shorter, please.', 'submitted'],
    ]);
    expect(runner.started[1]?.feedback).toBe('Even shorter, please.');
    expect(runner.started[1]?.worktreeDir).toBe(runner.started[0]?.worktreeDir);
    expect(view.title).toBe('Even shorter');
    await m.approve(id, (await m.get(id)).head ?? '');
    expect(await read(RESEARCHER)).toContain('under half a page');
    expect((await git(repo, ['log', '--format=%s', '-2'])).trim().split('\n')).toEqual([`Apply improvement ${id}: Even shorter`, 'start']);
  });

  it('approves only the round the user reviewed: the head it names must be the last checked one', async () => {
    const { manager: m } = await open({
      rounds: [
        { edits: [researcherEdit], submission: submission([RESEARCHER]) },
        { edits: [{ file: RESEARCHER, find: 'under one page', replace: 'under half a page' }], submission: submission([RESEARCHER], 'Even shorter') },
      ],
    });
    const { id } = await m.prepare('Shorter reports.');
    const first = await settled(id);
    expect(first.head).toMatch(/^[0-9a-f]{40}$/);
    expect(first.head).toBe(first.rounds[0]?.commit);
    await m.askChanges(id, 'Even shorter.');
    const second = await settled(id);
    expect(second.head).not.toBe(first.head);
    const before = await revParse(repo, 'HEAD');
    expect(await codeOf(m.approve(id, first.head ?? ''))).toBe('improve.staleReview');
    expect(await codeOf(m.approve(id, ''))).toBe('improve.staleReview');
    expect(await revParse(repo, 'HEAD')).toBe(before);
    expect((await m.get(id)).status).toBe('ready');
    expect((await m.approve(id, second.head ?? '')).status).toBe('applied');
  });

  it('discards: removes the worktree and the branch', async () => {
    const { manager: m, runner } = await open({ rounds: [{ edits: [researcherEdit], submission: submission([RESEARCHER]) }] });
    const { id } = await m.prepare('x');
    await settled(id);
    expect((await m.discard(id)).status).toBe('discarded');
    expect(await exists(runner.started[0]?.worktreeDir ?? '')).toBe(false);
    expect((await git(repo, ['branch', '--list', `improve/${id}`])).trim()).toBe('');
    expect(await codeOf(m.approve(id, (await m.get(id)).head ?? ''))).toBe('improve.wrongState');
  });

  it('keeps a failed session\'s whole reason, its last stderr line included (step 44)', async () => {
    const reason = [`Claude Code's session failed: ${'m'.repeat(300)}`, 'Exit code: 3.', 'The last lines Claude Code wrote to stderr:', ...Array.from({ length: 19 }, (_, i) => `line ${i} ${'x'.repeat(50)}`), 'FATAL: the last line'].join('\n');
    expect(reason.length).toBeGreaterThan(1000);
    const { manager: m } = await open({ rounds: [{ fail: reason }] });
    const { id } = await m.prepare('x');
    const view = await settled(id);
    expect(view.status).toBe('failed');
    expect(view.rounds[0]?.error).toBe(reason);
    expect(view.error).toBe(`The session failed: ${reason}`);
  });

  it('runs one session at a time, and a restart marks an interrupted one failed', async () => {
    const { manager: m } = await open({ rounds: [{ hold: true }] });
    const { id } = await m.prepare('x');
    expect(m.activeId()).toBe(id);
    expect(await codeOf(m.prepare('y'))).toBe('improve.busy');
    await m.shutdown();
    // A stopped session ends as failed; a record a crash left as preparing is fixed on open.
    const store = new ImproveStore(path.join(home, 'improve'));
    const record = await store.load(id);
    if (record === undefined) throw new Error('missing');
    record.status = 'preparing';
    delete record.rounds[0]?.endedAt;
    await store.save(record);
    const reopened = await open({ rounds: [] });
    const view = await reopened.manager.get(id);
    expect(view.status).toBe('failed');
    expect(view.rounds[0]?.outcome).toBe('interrupted');
  });

  it('workingCount counts the session, the round\'s checks after it and a real check running, and drops to 0 (health\'s busy; review of step 41, B, I1)', async () => {
    let releaseVerify: () => void = () => undefined;
    let releaseCheck: () => void = () => undefined;
    const verifyGate = new Promise<void>((resolve) => (releaseVerify = resolve));
    const checkGate = new Promise<void>((resolve) => (releaseCheck = resolve));
    let verifying = false;
    let checking = false;
    const verifier = { verify: async () => { verifying = true; await verifyGate; return { ok: true, steps: [] }; } };
    const realChecks = { calls: [] as unknown[], run: async () => { checking = true; await checkGate; return { ok: true, output: 'PASS' }; } };
    const { manager: m } = await open(
      { rounds: [{ edits: [{ file: INTERVIEWER, find: 'Rules:', replace: 'Rules (keep them):' }], submission: submission([INTERVIEWER]) }] },
      { verifier: verifier as never, realChecks: realChecks as never },
    );
    expect(m.workingCount()).toBe(0);
    const { id } = await m.prepare('Interviewer.');
    for (let i = 0; i < 1500 && !verifying; i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
    // The session ended (no active session), its checks run: still at work.
    expect(m.activeId()).toBeUndefined();
    expect(m.workingCount()).toBe(1);
    releaseVerify();
    expect((await settled(id)).status).toBe('ready');
    for (let i = 0; i < 100 && m.workingCount() > 0; i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
    expect(m.workingCount()).toBe(0);
    await m.startCheck(id);
    for (let i = 0; i < 1500 && !checking; i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
    expect(m.workingCount()).toBe(1);
    releaseCheck();
    for (let i = 0; i < 1500 && (await m.get(id)).realCheck?.state === 'running'; i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
    expect(m.workingCount()).toBe(0);
  });

  it('fails when the tests fail, and offers and runs the matching real check', async () => {
    const failing = new FakeVerifier([{ ok: false, steps: [{ name: 'test', ok: false, ms: 5, tail: '1 failed' }] }]);
    const first = await open({ rounds: [{ edits: [researcherEdit], submission: submission([RESEARCHER]) }] }, { verifier: failing });
    const failed = await settled((await first.manager.prepare('x')).id);
    expect(failed.status).toBe('failed');
    expect(failed.checks?.steps[0]?.tail).toBe('1 failed');
    await first.manager.shutdown();

    const realChecks = new FakeRealCheckRunner({ ok: true, output: 'PASS  interviewer target' });
    const { manager: m } = await open(
      { rounds: [{ edits: [{ file: INTERVIEWER, find: 'Rules:', replace: 'Rules (keep them):' }], submission: submission([INTERVIEWER]) }] },
      { realChecks },
    );
    const { id } = await m.prepare('Interviewer.');
    const view = await settled(id);
    expect(view.offeredCheck).toBe('interviewer-target');
    await m.startCheck(id);
    for (let i = 0; i < 1500 && (await m.get(id)).realCheck?.state === 'running'; i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
    expect((await m.get(id)).realCheck).toMatchObject({ name: 'interviewer-target', state: 'passed', output: 'PASS  interviewer target' });
    expect(realChecks.calls[0]?.name).toBe('interviewer-target');
  });
});
