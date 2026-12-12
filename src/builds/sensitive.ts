/**
 * The fixed rule of sensitive areas (BRIEF-phase-13 §2.5; the user's decision
 * of 2026-12-12): a card whose area, or a tracked file under it, falls in
 * one of these places always runs on Claude, whatever the planner's mark, and
 * the start page cannot move it to another worker. The rule is code, not a
 * model's opinion, and this module is its only list. Its patterns err on the
 * sensitive side: a false match costs a Claude card, a miss would send that
 * code to a free worker.
 *
 * A card's area is a scheduling hint, not a boundary (BRIEF-phase-11 §4): what
 * a free worker's diff really touches is checked again before the join by the
 * fixed filter of §2.8 (M5).
 */

/** Why a card is sensitive, as the page says it. */
export const SENSITIVE_KINDS = ['wholeProject', 'guard', 'signIn', 'secrets', 'ci', 'dependencies', 'realScripts', 'unlisted'] as const;
export type SensitiveKind = (typeof SENSITIVE_KINDS)[number];

/** Folders (any path part) of agent settings, hooks and permissions: the tasks' guard of a project and of its tools. */
const GUARD_FOLDERS = new Set(['.claude', '.codex', '.agents', '.husky', '.githooks', '.git']);
const GUARD_FILES = new Set(['.mcp.json']);
/**
 * A path part naming the guard, permissions, access control, a sandbox or the
 * shell commands' dialog, at the start of a word (review of M2, I2: access,
 * security, sandbox, acl, rbac, shell).
 */
const GUARD_WORD = /(?:^|[^a-z0-9])(?:guard|permission|access|security|sandbox|acl|rbac|policy|policies|shell)/;

/** A path part naming sign-in, sessions or their tokens, at the start of a word. */
const SIGN_IN_WORD = /(?:^|[^a-z0-9])(?:auth|oauth|login|logout|signin|sign-in|sign_in|signup|sign-up|sign_up|session|password|passwd|credential|token|cookie|jwt|csrf|xsrf)/;

/**
 * Secret handling: dotenv files, key and certificate files, names that say
 * secret, key or encryption, and a module named `env` (what reads or scrubs
 * the environment: review of M2, I2).
 */
const SECRET_WORD = /(?:^|[^a-z0-9])(?:secret|apikey|api-key|api_key|private-key|private_key|privatekey|keystore|vault|crypt|encrypt|decrypt|cipher|redact)/;
const ENV_MODULE = /^env(?:ironment)?(?:\.[a-z0-9]+)*$/;
const SECRET_EXTENSIONS = ['.pem', '.key', '.p12', '.pfx', '.jks', '.keystore', '.crt', '.cer', '.der', '.gpg', '.asc'];
const SECRET_FILES = new Set(['.netrc', '.pgpass', 'id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519', '.npmrc', '.pypirc', '.dockercfg', 'secrets.json', 'credentials']);

/** Continuous integration: its folders at the project's root and its files anywhere. */
const CI_ROOT_FOLDERS = new Set(['.github', '.gitlab', '.circleci', '.buildkite', '.azure-pipelines', '.woodpecker', '.forgejo', '.gitea']);
const CI_FILES = new Set(['.gitlab-ci.yml', '.travis.yml', 'azure-pipelines.yml', 'jenkinsfile', 'bitbucket-pipelines.yml', 'appveyor.yml', '.drone.yml', '.woodpecker.yml', 'cloudbuild.yaml', 'cloudbuild.yml']);

/** Dependencies: manifests and lockfiles of the common package managers (a new dependency is a sensitive change). */
const DEPENDENCY_FILES = new Set([
  'package.json',
  'package-lock.json',
  'npm-shrinkwrap.json',
  'yarn.lock',
  '.yarnrc',
  '.yarnrc.yml',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'bun.lock',
  'bun.lockb',
  'deno.json',
  'deno.jsonc',
  'deno.lock',
  'cargo.toml',
  'cargo.lock',
  'go.mod',
  'go.sum',
  'go.work',
  'pyproject.toml',
  'poetry.lock',
  'pipfile',
  'pipfile.lock',
  'uv.lock',
  'setup.py',
  'setup.cfg',
  'gemfile',
  'gemfile.lock',
  'composer.json',
  'composer.lock',
  'pom.xml',
  'build.gradle',
  'build.gradle.kts',
  'gradle.lockfile',
  'mix.exs',
  'mix.lock',
  'pubspec.yaml',
  'pubspec.lock',
]);
const DEPENDENCY_FILE_RE = /^requirements[\w.-]*\.(?:txt|in)$/;

/**
 * A path's parts as the rule compares them: `/` only, without `.` and empty
 * parts, in one Unicode form, lowercase, without the trailing dots and spaces
 * Windows drops from a name (as `areasOverlap` reads a card's area).
 */
export function pathParts(value: string): string[] {
  return value
    .trim()
    .normalize('NFC')
    .replaceAll('\\', '/')
    .toLowerCase()
    .split('/')
    .map((part) => part.replace(/[. ]+$/, ''))
    .filter((part) => part !== '' && part !== '.');
}

/** A path part with camelCase split at its words ("authService" reads "auth-service"), lowercase. */
const words = (part: string): string => part.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();

/**
 * The sensitive kind of one path relative to the project (a file or a folder),
 * or `undefined`. `original` keeps the case for camelCase words; the parts
 * compared are lowercase.
 */
export function sensitivePathKind(original: string): SensitiveKind | undefined {
  const parts = pathParts(original);
  if (parts.length === 0) return 'wholeProject';
  const cased = original
    .trim()
    .normalize('NFC')
    .replaceAll('\\', '/')
    .split('/')
    .map((part) => part.replace(/[. ]+$/, ''))
    .filter((part) => part !== '' && part !== '.')
    .map(words);
  const name = parts[parts.length - 1] ?? '';
  for (let i = 0; i + 1 < parts.length; i += 1) if (parts[i] === 'scripts' && parts[i + 1] === 'real') return 'realScripts';
  if (CI_ROOT_FOLDERS.has(parts[0] ?? '') || CI_FILES.has(name)) return 'ci';
  if (DEPENDENCY_FILES.has(name) || DEPENDENCY_FILE_RE.test(name)) return 'dependencies';
  if (parts.some((part) => GUARD_FOLDERS.has(part)) || GUARD_FILES.has(name) || cased.some((part) => GUARD_WORD.test(part))) return 'guard';
  if (name.startsWith('.env') || ENV_MODULE.test(name) || SECRET_FILES.has(name) || SECRET_EXTENSIONS.some((extension) => name.endsWith(extension)) || cased.some((part) => SECRET_WORD.test(part))) return 'secrets';
  if (cased.some((part) => SIGN_IN_WORD.test(part))) return 'signIn';
  return undefined;
}

/** Whether `file` is `area` or under it (both parts lists). */
const under = (area: readonly string[], file: readonly string[]): boolean => area.length <= file.length && area.every((part, i) => part === file[i]);

/**
 * Why a card is sensitive, or `undefined`: no area (or `.`) is the whole
 * project; otherwise the first of its paths that is sensitive itself, or that
 * holds a tracked file that is (a folder such as `src/` holding
 * `src/auth/login.ts`). `files` are the project's tracked files at the commit
 * the build starts from, relative with `/`; `undefined` when git could not
 * list them, and then any path that is not sensitive itself is `unlisted`
 * (sensitive: what is under it is unknown).
 */
export function cardSensitivity(area: readonly string[] | undefined, files: readonly string[] | undefined): SensitiveKind | undefined {
  if (area === undefined || area.length === 0) return 'wholeProject';
  const split = (files ?? []).map((file) => ({ file, parts: pathParts(file) }));
  for (const item of area) {
    const parts = pathParts(item);
    if (parts.length === 0) return 'wholeProject';
    const own = sensitivePathKind(item);
    if (own !== undefined) return own;
    if (files === undefined) return 'unlisted';
    for (const entry of split) {
      if (!under(parts, entry.parts)) continue;
      const kind = sensitivePathKind(entry.file);
      if (kind !== undefined) return kind;
    }
  }
  return undefined;
}
