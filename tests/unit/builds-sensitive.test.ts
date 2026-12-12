import { describe, expect, it } from 'vitest';
import { cardSensitivity, pathParts, sensitivePathKind } from '../../src/builds/sensitive.js';

// Phase 13, M2: the fixed rule of sensitive areas (BRIEF-phase-13 §2.5), in
// one place: a card there always runs on Claude, whatever the planner says.

describe('sensitivePathKind', () => {
  it.each([
    ['src/tasks/guard.ts', 'guard'],
    ['src/tasks/guardCommand.ts', 'guard'],
    ['src/permissions/rules.ts', 'guard'],
    ['.claude/settings.json', 'guard'],
    ['.claude/agents/implementer.md', 'guard'],
    ['.codex/config.toml', 'guard'],
    ['.husky/pre-commit', 'guard'],
    ['.mcp.json', 'guard'],
    ['src/server/signin.ts', 'signIn'],
    ['src/auth/login.ts', 'signIn'],
    ['src/server/sessions.ts', 'signIn'],
    ['src/authService.ts', 'signIn'],
    ['app/oauth/callback.tsx', 'signIn'],
    ['lib/jwt.ts', 'signIn'],
    ['.env', 'secrets'],
    ['.env.production', 'secrets'],
    ['config/secrets.yml', 'secrets'],
    ['certs/server.pem', 'secrets'],
    ['deploy/id_ed25519', 'secrets'],
    ['src/apiKey.ts', 'secrets'],
    ['.npmrc', 'secrets'],
    ['.github/workflows/ci.yml', 'ci'],
    ['.gitlab-ci.yml', 'ci'],
    ['Jenkinsfile', 'ci'],
    ['package.json', 'dependencies'],
    ['packages/web/package.json', 'dependencies'],
    ['package-lock.json', 'dependencies'],
    ['pnpm-lock.yaml', 'dependencies'],
    ['yarn.lock', 'dependencies'],
    ['Cargo.toml', 'dependencies'],
    ['requirements-dev.txt', 'dependencies'],
    ['scripts/real/check-build.ts', 'realScripts'],
    ['scripts/real', 'realScripts'],
    // Review of M2, I2: access control, security, the shell dialog, CSRF, encryption and the environment modules.
    ['src/server/access.ts', 'guard'],
    ['src/server/security.ts', 'guard'],
    ['src/tasks/shell.ts', 'guard'],
    ['src/sandbox/run.ts', 'guard'],
    ['lib/rbac.ts', 'guard'],
    ['src/middleware/csrf.ts', 'signIn'],
    ['src/providers/env.ts', 'secrets'],
    ['src/codex/env.ts', 'secrets'],
    ['config/environment.js', 'secrets'],
    ['src/util/encrypt.ts', 'secrets'],
    ['src/validate/redact.ts', 'secrets'],
    ['.', 'wholeProject'],
    ['', 'wholeProject'],
  ])('%s is %s', (path, kind) => {
    expect(sensitivePathKind(path)).toBe(kind);
  });

  it.each(['src/report/summary.ts', 'docs/USAGE.md', 'tests/unit/report.test.ts', 'src/ui/board.tsx', 'README.md', 'scripts/build.mjs', 'src/realtime/feed.ts'])('%s is not sensitive', (path) => {
    expect(sensitivePathKind(path)).toBeUndefined();
  });

  it('reads case, backslashes, trailing dots and a different Unicode form as the same path', () => {
    expect(sensitivePathKind('PACKAGE.JSON')).toBe('dependencies');
    expect(sensitivePathKind('.GitHub\\workflows\\ci.yml')).toBe('ci');
    expect(sensitivePathKind('scripts/real./x.ts')).toBe('realScripts');
    expect(pathParts('./src//a/')).toEqual(['src', 'a']);
  });
});

describe('cardSensitivity', () => {
  const files = ['README.md', 'package.json', 'src/report/summary.ts', 'src/auth/login.ts', 'docs/USAGE.md', 'scripts/real/check.ts', 'scripts/build.mjs'];

  it('a card without an area, or with `.`, is the whole project', () => {
    expect(cardSensitivity(undefined, files)).toBe('wholeProject');
    expect(cardSensitivity([], files)).toBe('wholeProject');
    expect(cardSensitivity(['docs/', '.'], files)).toBe('wholeProject');
  });

  it('a path of the area that is sensitive itself, also a file that does not exist yet', () => {
    expect(cardSensitivity(['docs/USAGE.md', 'src/session/new.ts'], files)).toBe('signIn');
    expect(cardSensitivity(['.github/workflows/'], files)).toBe('ci');
  });

  it('a folder that holds a sensitive tracked file', () => {
    expect(cardSensitivity(['src/'], files)).toBe('signIn');
    expect(cardSensitivity(['scripts'], files)).toBe('realScripts');
  });

  it('narrow areas away from them are not sensitive', () => {
    expect(cardSensitivity(['src/report/'], files)).toBeUndefined();
    expect(cardSensitivity(['docs/USAGE.md', 'README.md'], files)).toBeUndefined();
    expect(cardSensitivity(['scripts/build.mjs'], files)).toBeUndefined();
  });

  it('without the list of files (git could not give it) only a path that is sensitive itself says why; any other is unlisted', () => {
    expect(cardSensitivity(['docs/USAGE.md'], undefined)).toBe('unlisted');
    expect(cardSensitivity(['package.json'], undefined)).toBe('dependencies');
    expect(cardSensitivity(undefined, undefined)).toBe('wholeProject');
  });

  it('compares a folder by whole parts, without case', () => {
    expect(cardSensitivity(['SRC/Report'], files)).toBeUndefined();
    // `src/auth-ui` is not under `src/auth`, but is itself a sign-in name.
    expect(cardSensitivity(['src/auth-ui/'], files)).toBe('signIn');
    expect(cardSensitivity(['scripts/re'], files)).toBeUndefined();
  });
});
