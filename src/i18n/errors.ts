import type {
  BriefstackError,
  ErrorCode,
  ErrorParams,
  FieldExpectation,
  ProtectedRoot,
  SettingsField,
  SkillEntryProblem,
  SkillUrlProblem,
} from '../errors.js';
import { defineCatalogue, type Lang } from './index.js';
import { formatSpecIssue } from './spec.js';
import { codeIssueTexts, startIssueFacts, uiMessages } from './ui.js';

const expectationEn: Record<FieldExpectation, string> = {
  text: 'a non-empty text',
  lang: 'one of: en, es',
  permissionPolicy: 'one of: ask, unattended',
  positiveInteger: 'a whole number from 1 up',
  percent: 'a whole number from 1 to 100',
  boolean: 'true or false',
  codexMode: 'one of: unelevated, elevated',
  codexMaxCalls: 'a whole number from 1 to 10',
  implementMinutes: 'a whole number from 5 to 120',
  implementToolCalls: 'a whole number from 20 to 1000',
  slotsCap: 'a whole number from 1 to 4',
  reserveProviders:
    'a list of up to 8 providers, each with a unique name (lowercase letters, digits and -), baseUrl (https://, nothing after the path), model, keyFile (an absolute path) and, if wanted, smallModel, note, maxCards (1 to 4) and dailyRequests (1 to 100000), and no other field',
  codexWorker: 'an object with enabled (true or false) and, if wanted, maxCards (1 to 4) and dailyRequests (1 to 100000), and no other field',
  freeFixRounds: 'a whole number from 0 to 2',
  freeDiffMaxLines: 'a whole number from 1 to 100000',
};
const expectationEs: Record<FieldExpectation, string> = {
  text: 'un texto no vacío',
  lang: 'uno de: en, es',
  permissionPolicy: 'uno de: ask, unattended',
  positiveInteger: 'un número entero desde 1',
  percent: 'un número entero de 1 a 100',
  boolean: 'true o false',
  codexMode: 'uno de: unelevated, elevated',
  codexMaxCalls: 'un número entero de 1 a 10',
  implementMinutes: 'un número entero de 5 a 120',
  implementToolCalls: 'un número entero de 20 a 1000',
  slotsCap: 'un número entero de 1 a 4',
  reserveProviders:
    'una lista de hasta 8 proveedores, cada uno con un nombre único (minúsculas, dígitos y -), baseUrl (https://, nada tras la ruta), model, keyFile (una ruta absoluta) y, si se quiere, smallModel, note, maxCards (de 1 a 4) y dailyRequests (de 1 a 100000), y ningún otro campo',
  codexWorker: 'un objeto con enabled (true o false) y, si se quiere, maxCards (de 1 a 4) y dailyRequests (de 1 a 100000), y ningún otro campo',
  freeFixRounds: 'un número entero de 0 a 2',
  freeDiffMaxLines: 'un número entero de 1 a 100000',
};

type UnsafeReason = ErrorParams['task.unsafeDefinitions']['items'][number]['reason'];
const unsafeEn: Record<UnsafeReason, string> = {
  hooks: 'declares hooks',
  mcpServers: 'declares MCP servers',
  permissionMode: 'sets a permission mode',
  foreignSkills: 'preloads skills that are not the project\'s',
  unreadable: 'cannot be read',
  settings: 'is a Claude Code settings file',
};
const unsafeEs: Record<UnsafeReason, string> = {
  hooks: 'declara hooks',
  mcpServers: 'declara servidores MCP',
  permissionMode: 'fija un modo de permisos',
  foreignSkills: 'precarga skills que no son del proyecto',
  unreadable: 'no se puede leer',
  settings: 'es un archivo de ajustes de Claude Code',
};

const rootEn: Record<ProtectedRoot, string> = {
  repo: 'the briefstack repo',
  library: 'the personal library',
  home: "briefstack's own folder (config and sessions)",
  claudeConfig: "Claude Code's settings folder",
  appData: 'the Windows AppData\\Roaming folder',
  localAppData: 'the Windows AppData\\Local folder',
};
const rootEs: Record<ProtectedRoot, string> = {
  repo: 'el repo de briefstack',
  library: 'la biblioteca personal',
  home: 'la carpeta propia de briefstack (configuración y sesiones)',
  claudeConfig: 'la carpeta de configuración de Claude Code',
  appData: 'la carpeta AppData\\Roaming de Windows',
  localAppData: 'la carpeta AppData\\Local de Windows',
};

const settingsFieldEn: Record<SettingsField, string> = {
  root: 'the file must contain a JSON object',
  permissions: '"permissions" must be an object',
  additionalDirectories: '"permissions.additionalDirectories" must be a list of paths',
};
const settingsFieldEs: Record<SettingsField, string> = {
  root: 'el archivo debe contener un objeto JSON',
  permissions: '"permissions" debe ser un objeto',
  additionalDirectories: '"permissions.additionalDirectories" debe ser una lista de rutas',
};

const skillUrlEn: Record<SkillUrlProblem, string> = {
  notHttps: 'use an https:// link.',
  notGithub: 'only github.com links are supported.',
  shape: 'use a link to a repository, a folder (…/tree/<branch>/<folder>) or a SKILL.md (…/blob/<branch>/<folder>/SKILL.md).',
  notSkillFile: 'a file link must point at a SKILL.md.',
};
const skillUrlEs: Record<SkillUrlProblem, string> = {
  notHttps: 'usa un enlace https://.',
  notGithub: 'solo se admiten enlaces de github.com.',
  shape: 'usa un enlace a un repositorio, a una carpeta (…/tree/<rama>/<carpeta>) o a un SKILL.md (…/blob/<rama>/<carpeta>/SKILL.md).',
  notSkillFile: 'un enlace a un archivo debe apuntar a un SKILL.md.',
};

const skillEntryEn: Record<SkillEntryProblem, string> = {
  symlink: 'it holds a symbolic link',
  submodule: 'it holds a git submodule',
  lfs: 'it holds a Git LFS pointer instead of a file',
  gitControl: 'it holds a .gitattributes or .gitmodules file, which would change how the library stores files',
  unsafePath: 'it holds a file name that is not safe on every system',
  caseCollision: 'two of its names differ only in upper or lower case',
  truncated: 'GitHub cut the folder listing short, so it is too large',
};
const skillEntryEs: Record<SkillEntryProblem, string> = {
  symlink: 'contiene un enlace simbólico',
  submodule: 'contiene un submódulo de git',
  lfs: 'contiene un puntero de Git LFS en lugar de un archivo',
  gitControl: 'contiene un archivo .gitattributes o .gitmodules, que cambiaría cómo guarda los archivos la biblioteca',
  unsafePath: 'contiene un nombre de archivo que no es seguro en todos los sistemas',
  caseCollision: 'dos de sus nombres solo se distinguen por mayúsculas o minúsculas',
  truncated: 'GitHub recortó el listado de la carpeta, así que es demasiado grande',
};

const bullets = (lines: readonly string[]): string => lines.map((line) => `\n  - ${line}`).join('');

type ErrorMessages = { [C in ErrorCode]: (p: ErrorParams[C]) => string };

const errors = defineCatalogue<ErrorMessages>({
  en: {
    'config.invalidJson': (p) => `Config file ${p.file} is not valid JSON: ${p.detail}`,
    'config.notAnObject': (p) => `Config file ${p.file} must contain a JSON object.`,
    'config.invalidField': (p) =>
      `Config file ${p.file}: "${p.field}" must be ${expectationEn[p.expected]}.`,
    'config.relativePath': (p) =>
      `${p.source} must be a full absolute path (on Windows, with a drive letter such as C:/) or start with ~ (got "${p.value}").`,
    'paths.overlapping': (p) =>
      `${p.from} and ${p.to} are the same folder or one is inside the other; rewrite each moved folder on its own, from its old place to its new one.`,
    'paths.targetMissing': (p) => `${p.dir} is not a folder. Move the folder there first, then rewrite its paths.`,
    'paths.homeNotMoved': (p) =>
      `BRIEFSTACK_HOME (${p.home}) still points inside ${p.from}. Set it to the folder's new place, open a new terminal, and run this again.`,
    'frontmatter.unclosed': (p) => `${p.file}: frontmatter starts with --- but is never closed.`,
    'frontmatter.invalidYaml': (p) => `${p.file}: frontmatter is not valid YAML: ${p.detail}`,
    'frontmatter.notAMapping': (p) => `${p.file}: frontmatter must be a set of key: value fields.`,
    'frontmatter.blockValue': (p) =>
      `${p.file}: "${p.field}" spans several lines; briefstack only rewrites single-line values.`,
    'spec.notFound': (p) => `Spec file not found: ${p.file}`,
    'spec.invalidJson': (p) => `Spec ${p.file} is not valid JSON: ${p.detail}`,
    'spec.invalid': (p) =>
      `Spec ${p.file} is not valid:${bullets(p.issues.map((issue) => formatSpecIssue(issue, 'en')))}`,
    'scaffold.forbiddenOutput': (p) =>
      `Refusing to create the project in ${p.outDir}: it overlaps ${rootEn[p.root]} (${p.rootPath}).`,
    'scaffold.notADirectory': (p) => `${p.outDir} exists and is not a folder.`,
    'scaffold.nonEmptyOutput': (p) =>
      `${p.outDir} is not empty. Choose another folder, or pass --allow-non-empty to add the project there.`,
    'scaffold.wouldOverwrite': (p) =>
      `Refusing to overwrite existing files in ${p.outDir}:${bullets(p.paths)}`,
    'scaffold.templateNotFound': (p) =>
      `Template "${p.template}" not found. Looked in:${bullets(p.searched)}`,
    'scaffold.templateReservedPath': (p) =>
      `Template "${p.template}" contains ${p.path}, which briefstack writes itself.`,
    'usage.profilesNotFound': (p) => `Usage profiles file not found: ${p.file}`,
    'usage.invalidProfiles': (p) => `Usage profiles file ${p.file} is not valid:${bullets(p.issues)}`,
    'usage.unknownProfile': (p) =>
      `Unknown usage profile "${p.profile}". Available: ${p.available.join(', ')}.`,
    'usage.presetExists': (p) => `A usage preset named "${p.name}" exists already. Choose another name.`,
    'usage.notABriefstackProject': (p) =>
      `${p.dir} was not created by briefstack (no .briefstack/profile.json); refusing to change it.`,
    'usage.invalidProjectProfile': (p) => `Project profile ${p.file} is not valid:${bullets(p.issues)}`,
    'validate.projectNotFound': (p) => `Project folder not found: ${p.dir}`,
    'validate.notADirectory': (p) => `${p.dir} is not a folder.`,
    'init.settingsInvalidJson': (p) =>
      `${p.file} is not valid JSON, so it was left untouched: ${p.detail}`,
    'init.settingsInvalidShape': (p) =>
      `${p.file} was left untouched: ${settingsFieldEn[p.field]}.`,
    'library.notInitialised': (p) =>
      `No personal library at ${p.dir}. Run "briefstack init" first.`,
    'library.unknownSection': (p) =>
      `Unknown library section "${p.section}". Available: ${p.available.join(', ')}.`,
    'library.invalidName': (p) =>
      `"${p.name}" is not a valid note name: use lowercase letters, digits and single hyphens.`,
    'library.nameRequired': (p) => `Section "${p.section}" needs a note name.`,
    'library.nameNotAllowed': (p) => `Section "${p.section}" is a single note; leave out the name.`,
    'library.fileNotFound': (p) => `File not found: ${p.file}`,
    'library.emptyContent': (p) => `${p.file} has no content to add.`,
    'library.secretContent': (p) =>
      `${p.file} looks like it contains a secret (line ${p.lines.join(', ')}). Nothing was written; remove it and try again.`,
    'library.noteNotFound': (p) => `No note "${p.name}" in ${p.section}.`,
    'library.invalidProjectStatus': (p) =>
      `The project status in ${p.file} is not valid:${bullets(p.issues)}`,
    'library.pathProtected': (p) =>
      `The path in ${p.file} is where briefstack made the project, and it cannot be changed here. Nothing was written. If the folder moved, edit the note in a text editor.`,
    'library.commitNotFound': (p) => `No change "${p.sha}" in the library history.`,
    'library.dirtyTree': (p) =>
      `The library in ${p.dir} has uncommitted changes. Commit or discard them before undoing a change.`,
    'library.revertConflict': (p) =>
      `Undoing ${p.sha.slice(0, 12)} clashes with later changes to:${bullets(p.files)}\nNothing was changed.`,
    'library.revertFailed': (p) => `Could not undo ${p.sha.slice(0, 12)}; nothing was changed: ${p.detail}`,
    'library.busy': (p) =>
      `Another change to the library is still running after ${Math.round(p.waitedMs / 1000)} s; nothing was written. Try again.`,
    'library.noteChanged': (p) => `${p.file} changed after the change was shown; nothing was saved. Look at it again and propose the change again.`,
    'events.invalidSession': (p) =>
      `"${p.session}" is not a valid session id (letters, digits, ".", "_" and "-" only).`,
    'events.sessionNotFound': (p) => `No creation session "${p.session}" (it has no events.jsonl).`,
    'sessions.notUnfinished': (p) => `Creation ${p.session} is not interrupted or cancelled: only an unfinished creation can be archived.`,
    'sessions.archiveUnreadable': (p) => `${p.file} in the briefstack home does not read back, so it is not overwritten. Fix or remove it.`,
    'web.invalidPort': (p) => `"${p.value}" is not a valid port (a whole number from 0 to 65535).`,
    'web.portInUse': (p) =>
      `Port ${p.port} is already in use. Run again with --port 0 to use any free port.`,
    'web.uiNotBuilt': (p) => `The web app is not built (${p.dir} is missing). Run npm run build first.`,
    'server.optionWithoutServer': (p) => `${p.option} is a server mode option: add --server, or leave it out to run on this computer only.`,
    'server.invalidListen': (p) => `"${p.value}" is not an address to listen on (an IP address, such as 127.0.0.1 or 0.0.0.0).`,
    'server.noAllowedHosts': () => 'Server mode needs --allowed-hosts: the names the browser will use, as name:port (for example your-server.your-tailnet.ts.net:8445), separated by commas.',
    'server.invalidAllowedHost': (p) => `"${p.value}" is not an allowed host: write a name and a port, such as your-server.your-tailnet.ts.net:8445, with no scheme, path or wildcard.`,
    'server.noSecretFile': () => 'Server mode needs --access-secret-file: a file that holds the access secret (at least 32 characters).',
    'server.secretUnreadable': (p) => `The access secret file ${p.file} cannot be read.`,
    'server.secretTooShort': (p) => `The access secret in ${p.file} is too short or has more than one line: it needs at least ${p.min} characters on one line.`,
    'codex.serverMode': () => 'Codex is off while briefstack runs in server mode.',
    'provider.keyUnreadable': (p) => `The key of the reserve provider "${p.name}" cannot be read from ${p.file}: the file must exist and hold the key on one line.`,
    'provider.configDirSignedIn': (p) =>
      `The folder where reserve-provider rounds keep Claude Code's configuration, ${p.dir}, holds a sign-in (.credentials.json), so a round there would not be free of your Claude credentials. Remove that file (sign out with that folder), then start the round again.`,
    'provider.configDirUnusable': (p) =>
      `The folder where reserve-provider rounds keep Claude Code's configuration, ${p.dir}, cannot be made: ${p.detail}. The round did not start; check that briefstack's home can be written.`,
    'provider.notFound': (p) => `There is no reserve provider "${p.name}" in config.json.`,
    'task.roundFailed': (p) =>
      [
        p.message === undefined ? 'Claude Code\'s session ended with no turn that succeeded.' : `Claude Code's session failed: ${p.message}`,
        p.exitCode === undefined ? '' : `Exit code: ${p.exitCode}.`,
        p.init ? '' : 'Claude Code never started the session (no init message).',
        p.result === undefined ? '' : `Its last result: ${p.result}`,
        p.stderr === undefined ? '' : `The last lines Claude Code wrote to stderr:\n${p.stderr}`,
        p.scrubOption === true
          ? 'Claude Code could not start with the credential scrub that reserve-provider rounds ask for (on Linux it needs bubblewrap, which a hardened container cannot run). On Linux, install bubblewrap where you can; or set "providerSubprocessScrub": false in config.json to run these rounds without it: the approved commands then see the provider\'s key in their environment.'
          : '',
      ]
        .filter((line) => line !== '')
        .join('\n'),
    'build.reserveUnknown': (p) => `There is no reserve provider "${p.name}" in config.json: choose another, or pause at the threshold.`,
    'server.signInFailed': () => 'That is not the access secret.',
    'server.signInLocked': (p) => `Too many wrong access secrets: signing in is locked for ${Math.ceil(p.seconds / 60)} more minutes.`,
    'server.deviceNotFound': (p) => `No signed-in device "${p.id}": it may have been signed out already.`,
    'web.invalidJson': (p) => `The request body is not valid JSON: ${p.detail}`,
    'web.invalidBody': (p) => `The request body is not valid:${bullets(p.issues)}`,
    'web.invalidQuery': (p) => `"${p.value}" is not a valid value for "${p.name}".`,
    'web.bodyTooLarge': (p) => `The request body is larger than ${p.limit} bytes.`,
    'web.unsupportedMediaType': (p) =>
      `The request body must be JSON (Content-Type: application/json), not "${p.contentType}".`,
    'creation.unavailable': () => 'Creating projects is not available in this server.',
    'creation.limit': (p) =>
      `The limit of active sessions is reached (${p.active.length} of ${p.limit}; creations and tasks count together). Finish or cancel one, or raise the limit in Settings.`,
    'creation.noSpec': (p) => `Creation ${p.id} has not shown a spec yet.`,
    'creation.claudeNotFound': () =>
      'Claude Code was not found. Install it (https://claude.com/claude-code), log in with `claude`, and start briefstack web again.',
    'creation.slashCommandMissing': (p) =>
      `Claude Code did not list /${p.command} among its commands, so the creation cannot start. Check that the briefstack repository is the working folder and has .claude/skills/${p.command}.`,
    'creation.webToolsMissing': (p) =>
      `Claude Code started without the browser tools (${p.tools}; MCP server ${p.server}: ${p.status}), so the spec approval could not reach this page. The creation was stopped before doing anything. Start briefstack web again; if it happens again, report it with this message.`,
    'creation.notFound': (p) => `No creation with id ${p.id}.`,
    'creation.noPending': (p) => `Creation ${p.id} is not waiting for an answer.`,
    'creation.wrongPending': (p) =>
      `That answer is for ${p.pendingId}, but the creation is waiting for ${p.expected}. Reload and try again.`,
    'creation.invalidAnswer': (p) => `The answer to this ${p.kind} is not valid:${bullets(p.issues)}`,
    'creation.invalidCode': (p) => `${uiMessages.en.specCodeInvalidLead} ${codeIssueTexts(p, 'en').join('; ')}.`,
    'creation.noReply': (p) => `Creation ${p.id} is not waiting for a reply.`,
    'chat.unavailable': () => 'The chat is not available in this server.',
    'chat.threadNotFound': (p) => `There is no chat ${p.id}.`,
    'chat.busy': () => 'The chat is still answering the last message. Wait for it to finish.',
    'chat.noConfirmation': (p) => `Nothing with id ${p.id} is waiting for a confirmation.`,
    'improve.unavailable': () => 'Improvements are not available in this server.',
    'improve.busy': (p) => `An improvement session is already running (${p.id}). Wait for it to finish.`,
    'improve.notFound': (p) => `There is no proposal ${p.id}.`,
    'improve.wrongState': (p) => `Proposal ${p.id} cannot do that now: it is ${p.status}.`,
    'improve.noRepo': (p) => `The briefstack repository cannot take an improvement: ${p.reason}`,
    'improve.repoReadOnly': (p) => `The briefstack folder ${p.dir} cannot be written, so it cannot take an improvement. Improvements need a clone this user can write to.`,
    'usage.repoReadOnly': (p) => `The flow agents in ${p.dir} cannot be written, so the profile was not changed. In a read-only installation (a server's container), set the profile when the image is built: briefstack usage set <profile>.`,
    'improve.notOnBranch': (p) => `The repository is on ${p.current}, not on ${p.branch}, where the proposal was prepared. Switch back to ${p.branch} and try again.`,
    'improve.uncommitted': (p) => `${p.file} has changes that are not committed in the part the proposal changes. Commit or discard them first.`,
    'improve.conflict': (p) => `${p.file} changed since the proposal was prepared, in the same lines. Ask for changes to prepare a new round.`,
    'improve.baseChanged': (p) => `${p.file} changed on ${p.branch} since the proposal was prepared, so what was checked and tested is not what would be applied. Ask for changes: the new round starts from the current ${p.branch}.`,
    'improve.staleReview': (p) => `Proposal ${p.id} was checked again since the page showed it. Reload the page, review the new round and approve that one.`,
    'improve.moved': () => 'The branch moved while the change was being applied. Nothing was changed; try again.',
    'improve.noCheck': (p) => `Proposal ${p.id} has no real check to run.`,
    'improve.checkBusy': (p) => `The real check of proposal ${p.id} is already running.`,
    'improve.suggestionNotFound': (p) => `There is no suggestion ${p.id}.`,
    'skills.invalidUrl': (p) => `${p.url} is not a link briefstack can fetch a skill from: ${skillUrlEn[p.reason]}`,
    'skills.repoNotFound': (p) => `GitHub has no public repository ${p.owner}/${p.repo}. Private repositories are not supported.`,
    'skills.refNotFound': (p) => `GitHub does not know the branch, tag or commit in "${p.ref}".`,
    'skills.pathNotFound': (p) => `The folder ${p.path === '' ? '(root)' : p.path} does not exist at that branch, tag or commit.`,
    'skills.noSkillFile': () => 'That folder has no SKILL.md at its top level, so it is not a skill.',
    'skills.rateLimited': (p) =>
      `GitHub's limit for requests without a token was reached.${p.reset === null ? ' Try again later.' : ` Try again after ${p.reset}.`}`,
    'skills.network': (p) => `The skill could not be fetched: ${p.detail}.`,
    'skills.tooLarge': (p) =>
      p.what === 'files'
        ? `The skill has ${p.actual} files; the limit is ${p.limit}.`
        : p.what === 'file'
          ? `${p.path ?? 'A file'} has ${p.actual} bytes; the limit per file is ${p.limit}.`
          : `The skill has ${p.actual} bytes in all; the limit is ${p.limit}.`,
    'skills.pathTooLong': (p) =>
      `${p.path} would be written at a path of ${p.length} characters; the limit is ${p.limit}. Nothing was written. Use a folder with a shorter path.`,
    'skills.forbiddenEntry': (p) => `The skill was refused: ${skillEntryEn[p.kind]}${p.path === '' ? '' : ` (${p.path})`}.`,
    'skills.integrity': (p) => `${p.path} did not match the commit's content, so nothing was kept. Try again.`,
    'skills.unavailable': () => 'Skills are not available in this server.',
    'skills.notFound': (p) => `There is no skill ${p.name} in the library.`,
    'skills.unreadable': (p) => `The metadata note of skill ${p.name} cannot be read. Fix it in the library or delete the skill.`,
    'skills.invalidName': (p) => `"${p.name}" cannot be a skill name: use lower-case letters, digits and hyphens, at most 64 characters.`,
    'skills.invalidTag': (p) => `"${p.tag}" is not a tag: use lower-case letters, digits and hyphens, at most 30 characters, and at most 10 tags.`,
    'skills.exists': (p) =>
      p.sameSource
        ? `Skill ${p.name} is already in the library. Use "Check for a new version" on its page.`
        : `The library already has a skill named ${p.name}, from another source. Delete it first to add this one.`,
    'skills.wrongStatus': (p) => `Skill ${p.name} is ${p.status}, so it cannot ${p.action === 'checkUpdate' ? 'look for a new version (only approved skills can)' : p.action === 'approve' ? 'be approved' : p.action === 'reject' ? 'be rejected' : p.action}.`,
    'skills.modified': (p) => `The files of skill ${p.name} changed since they were reviewed (${p.path}). Delete the skill and add it again.`,
    'skills.fileNotFound': (p) => `Skill ${p.name} has no file ${p.path}.`,
    'skills.updatePending': (p) => `A new version of skill ${p.name} already waits for approval. Approve or reject it first.`,
    'skills.noUpdate': (p) => `Skill ${p.name} has no new version waiting.`,
    'skills.notApproved': (p) => `Skill ${p.name} is ${p.status}; only approved skills can be installed.`,
    'skills.projectNotFound': (p) => `There is no project folder ${p.dir}.`,
    'skills.notAProject': (p) => `${p.dir} was not made by briefstack (it has no .briefstack/spec.json).`,
    'skills.alreadyInstalled': (p) => `Skill ${p.name} is already installed in this project.`,
    'skills.outsideProjects': (p) =>
      `${p.dir} is outside the projects folder and was not granted for this install, or it is inside a .git folder, so nothing was installed.`,
    'skills.notInSpec': (p) => `Skill ${p.name} is not among the library skills of this project's approved spec, so it was not installed.`,
    'skills.wouldOverwrite': (p) => `${p.path} already exists in the project; nothing was overwritten.`,
    'skills.installRecordInvalid': (p) => `${p.file} cannot be read. Fix or remove it, then install again.`,
    'usage.high': (p) =>
      `Plan usage is high: 5-hour window ${p.fiveHour ?? '?'}% (warning from ${p.warnFiveHour}%), week ${p.sevenDay ?? '?'}% (warning from ${p.warnWeek}%). Start anyway to go on.`,
    'task.unavailable': () => 'Tasks are not available in this server.',
    'task.notFound': (p) => `There is no task ${p.id}.`,
    'task.wrongState': (p) => `Task ${p.id} is ${p.state}; that cannot be done now.`,
    'task.projectNotFound': (p) => `There is no project "${p.project}" in the library.`,
    'task.notClaudeCode': (p) => `Project "${p.project}" is a ${p.target} project. Tasks work only on claude-code projects.`,
    'task.archived': (p) => `Project "${p.project}" is archived. Unarchive it to give it a task.`,
    'task.folderMissing': (p) => `The folder of project "${p.project}" is not there: ${p.dir}`,
    'task.folderProtected': (p) => `The folder of project "${p.project}" overlaps one of briefstack's own folders (the repo, the home, the library or the Claude Code settings): ${p.dir}`,
    'task.notFromBriefstack': (p) => `The folder of project "${p.project}" has no .briefstack/profile.json: briefstack did not create it, or it was moved. Tasks work only on projects briefstack created: ${p.dir}`,
    'task.gitMissing': () => 'Git was not found. Tasks need git 2.40 or later.',
    'task.gitTooOld': (p) => `Git ${p.version} is installed; tasks need git ${p.required} or later.`,
    'task.notGitRepo': (p) => `Project "${p.project}" is not a git repository. A task needs one with at least one commit.`,
    'task.alreadyRepo': (p) => `Project "${p.project}" is already a git repository.`,
    'task.insideOtherRepo': (p) => `The folder of project "${p.project}" is inside another git repository. A task needs the project folder to be a repository of its own.`,
    'task.noCommit': (p) => `Project "${p.project}" has no commit yet. Commit its files once, then start the task.`,
    'task.detachedHead': (p) => `Project "${p.project}" has no branch checked out (detached HEAD). Check out its default branch, then start the task.`,
    'task.projectBusy': (p) => `Project "${p.project}" already has an open task (${p.id}). Approve or discard it first.`,
    'task.creationOnFolder': (p) => `A creation is working on the folder of project "${p.project}" ("${p.holder}"). Wait until it ends.`,
    'task.limit': (p) =>
      `The limit of active sessions is reached (${p.active.length} of ${p.limit}; creations and tasks count together). Wait for one to end, or raise the limit in Settings.`,
    'task.unsafeDefinitions': (p) =>
      `Project "${p.project}" has skills, commands or agents a task cannot load safely: ${p.items.map((item) => `${item.file} (${unsafeEn[item.reason]})`).join('; ')}. Change them in the project, commit, and start the task again.`,
    'task.invalidCheck': (p) => (p.command === '' ? `The checks cannot be saved: ${p.problem}.` : `The check "${p.command}" cannot be saved: ${p.problem}.`),
    'task.notOnBranch': (p) => `Project "${p.project}" has ${p.current} checked out; the task was made from ${p.branch}. Check out ${p.branch}, then try again.`,
    'task.dirtyFolder': (p) =>
      `Project "${p.project}" has uncommitted changes${p.paths.length > 0 ? ` (${p.paths.join(', ')})` : ''}. Commit or put them aside, then try again.`,
    'task.conflict': (p) => `The change no longer applies to project "${p.project}": its default branch moved in a way that conflicts with it. Ask for changes to make a new round, or discard the task.`,
    'task.noChanges': (p) => `Task ${p.id} changes nothing in the project.`,
    'task.blocked': (p) => `Task ${p.id} cannot be approved: the server's checks of the diff refused ${p.files.join(', ')}. Ask for changes or discard it.`,
    'task.mergeDrivers': (p) => `Project "${p.project}" configures git merge drivers, which would run while the change is applied. Tasks cannot be applied there.`,
    'task.unsafeChanges': (p) =>
      `Task ${p.id} cannot start another round: its copy of the project now has files a task session cannot load safely: ${p.items.map((item) => `${item.file} (${unsafeEn[item.reason]})`).join('; ')}. Discard the task.`,
    'task.worktreeChanged': (p) => `Task ${p.id}'s copy of the project no longer points at the project's repository and the task's branch, so the server does not touch it. Discard the task.`,
    'task.branchChanged': (p) => `Task ${p.id}'s branch changed after the server checked it, so it is not the change shown. Ask for changes to check it again, or discard the task.`,
    'task.noChecks': (p) => `Project "${p.project}" has no confirmed checks. Set them on the project page first.`,
    'task.checksChanged': (p) => `Project "${p.project}"'s confirmed checks changed after the confirmation showed them, so none ran. Look at the list again and confirm it.`,
    'task.checksNotRunning': (p) => `Task ${p.id} has no checks running, so there is nothing to cancel. Only running checks can be cancelled here.`,
    'task.stopping': () => 'briefstack is stopping, so nothing new starts: no task, no round and no checks. Start it again to go on.',
    'task.buildOnProject': (p) => `Project "${p.project}" has an open build (${p.build}). Apply or discard it before starting a task.`,
    'task.inBuild': (p) => `Task ${p.id} belongs to build ${p.build}: only the whole build is reverted, from the build's page.`,
    'task.notInBuild': (p) => `Task ${p.id} is not part of a build, so a build cannot run its rounds or its checks; its checks run only when the user asks on its proposal page.`,
    'task.heldByBuild': (p) => `Build ${p.build} is working on task ${p.id} now. Wait until it leaves the task waiting, or pause or cancel the build.`,
    'build.attendedTask': (p) => `Task ${p.id} has commands the user allowed for the rest of the task, so the build runs no more rounds of it. Handle it on its own page.`,
    'build.unavailable': () => 'Builds are not available in this server.',
    'build.notFound': (p) => `Build ${p.id} does not exist.`,
    'build.wrongState': (p) => `Build ${p.id} is ${p.state}; that cannot be done now.`,
    'build.noBrief': (p) => `Project "${p.project}" has no docs/BRIEF.md to plan from. Builds plan from the project's brief.`,
    'build.projectBusy': (p) => `Project "${p.project}" already has an open build or task (${p.id}). Finish or discard it first.`,
    'build.invalidStart': (p) => `The build cannot start: ${p.issues.join('; ')}.`,
    'build.branchExists': (p) => `The branch ${p.branch} already exists in the project's repository, so the build does not start.`,
    'build.branchMoved': (p) => `The branch ${p.branch} is not as briefstack left it or as the page showed it (it changed since, or holds a commit briefstack did not make), so the server does not touch it. Reload the page.`,
    'build.branchCheckedOut': (p) => `The branch ${p.branch} is checked out in a folder of the project's repository (the project folder or another worktree), so the server does not move or delete it. Switch that folder to another branch first.`,
    'build.nothingToApply': (p) => `Build ${p.id} has nothing applied on its integration branch.`,
    'build.alreadyOnBranch': (p) => `The whole change of build ${p.id} is already on ${p.branch || 'the default branch'}: there is nothing more to apply.`,
    'build.taskRunning': (p) => `Build ${p.id} has a task at work (${p.task}). Wait for it, or cancel the build.`,
    'build.openTasks': (p) => `Build ${p.id} has tasks waiting for you (${p.tasks.join(', ')}). Approve each onto the build's branch, or discard it, before applying the build.`,
    'build.planStopped': () => 'The planner was stopped (briefstack stopped while the queue was being planned). Discard this build and plan again.',
    'build.planSession': (p) => `The planner session ended without a queue (${p.subtype}). Discard this build and plan again.`,
    'build.planNoOutput': () => 'The planner session ended without a structured answer. Discard this build and plan again.',
    'build.planSchema': (p) => `The planner's answer does not match the queue's schema: ${p.issues.join('; ')}.`,
    'build.planLaterDependency': (p) => `The planner's task ${p.n} depends on a task that is not earlier.`,
    'build.reviewFailed': (p) => `The quick review of the free worker's change gave no verdict (${p.detail}), so Claude redoes the card.`,
    'build.freeFiltered': (p) =>
      `This change was made by a free worker and the fixed filter, which cannot be turned off, rejects it, so it cannot be approved: ${p.rules.map((r) => uiMessages.en.buildFilterRule(r.rule, r.file, p.maxLines)).join(' ')} Discard it instead.`,
  },
  es: {
    'config.invalidJson': (p) =>
      `El archivo de configuración ${p.file} no es JSON válido: ${p.detail}`,
    'config.notAnObject': (p) =>
      `El archivo de configuración ${p.file} debe contener un objeto JSON.`,
    'config.invalidField': (p) =>
      `Archivo de configuración ${p.file}: "${p.field}" debe ser ${expectationEs[p.expected]}.`,
    'config.relativePath': (p) =>
      `${p.source} debe ser una ruta absoluta completa (en Windows, con letra de unidad como C:/) o empezar por ~ (se recibió "${p.value}").`,
    'paths.overlapping': (p) =>
      `${p.from} y ${p.to} son la misma carpeta o una está dentro de la otra; reescribe cada carpeta movida por separado, de su sitio antiguo al nuevo.`,
    'paths.targetMissing': (p) => `${p.dir} no es una carpeta. Mueve antes la carpeta ahí y después reescribe sus rutas.`,
    'paths.homeNotMoved': (p) =>
      `BRIEFSTACK_HOME (${p.home}) aún apunta dentro de ${p.from}. Ponle el sitio nuevo de la carpeta, abre un terminal nuevo y vuelve a ejecutar esto.`,
    'frontmatter.unclosed': (p) => `${p.file}: el frontmatter empieza con --- pero no se cierra.`,
    'frontmatter.invalidYaml': (p) => `${p.file}: el frontmatter no es YAML válido: ${p.detail}`,
    'frontmatter.notAMapping': (p) =>
      `${p.file}: el frontmatter debe ser una lista de campos clave: valor.`,
    'frontmatter.blockValue': (p) =>
      `${p.file}: "${p.field}" ocupa varias líneas; briefstack solo reescribe valores de una línea.`,
    'spec.notFound': (p) => `No se encuentra el archivo de spec: ${p.file}`,
    'spec.invalidJson': (p) => `La spec ${p.file} no es JSON válido: ${p.detail}`,
    'spec.invalid': (p) =>
      `La spec ${p.file} no es válida:${bullets(p.issues.map((issue) => formatSpecIssue(issue, 'es')))}`,
    'scaffold.forbiddenOutput': (p) =>
      `No se crea el proyecto en ${p.outDir}: se solapa con ${rootEs[p.root]} (${p.rootPath}).`,
    'scaffold.notADirectory': (p) => `${p.outDir} existe y no es una carpeta.`,
    'scaffold.nonEmptyOutput': (p) =>
      `${p.outDir} no está vacía. Elige otra carpeta o pasa --allow-non-empty para añadir el proyecto ahí.`,
    'scaffold.wouldOverwrite': (p) =>
      `No se sobrescriben archivos existentes en ${p.outDir}:${bullets(p.paths)}`,
    'scaffold.templateNotFound': (p) =>
      `No se encuentra la plantilla "${p.template}". Se buscó en:${bullets(p.searched)}`,
    'scaffold.templateReservedPath': (p) =>
      `La plantilla "${p.template}" contiene ${p.path}, que briefstack escribe por su cuenta.`,
    'usage.profilesNotFound': (p) => `No se encuentra el archivo de perfiles de uso: ${p.file}`,
    'usage.invalidProfiles': (p) =>
      `El archivo de perfiles de uso ${p.file} no es válido:${bullets(p.issues)}`,
    'usage.unknownProfile': (p) =>
      `Perfil de uso desconocido "${p.profile}". Disponibles: ${p.available.join(', ')}.`,
    'usage.presetExists': (p) => `Ya hay un preset de uso llamado "${p.name}". Elige otro nombre.`,
    'usage.notABriefstackProject': (p) =>
      `${p.dir} no lo creó briefstack (no tiene .briefstack/profile.json); no se modifica.`,
    'usage.invalidProjectProfile': (p) =>
      `El perfil del proyecto ${p.file} no es válido:${bullets(p.issues)}`,
    'validate.projectNotFound': (p) => `No se encuentra la carpeta del proyecto: ${p.dir}`,
    'validate.notADirectory': (p) => `${p.dir} no es una carpeta.`,
    'init.settingsInvalidJson': (p) =>
      `${p.file} no es JSON válido, así que no se ha tocado: ${p.detail}`,
    'init.settingsInvalidShape': (p) =>
      `${p.file} no se ha tocado: ${settingsFieldEs[p.field]}.`,
    'library.notInitialised': (p) =>
      `No hay biblioteca personal en ${p.dir}. Ejecuta antes "briefstack init".`,
    'library.unknownSection': (p) =>
      `Sección de la biblioteca desconocida "${p.section}". Disponibles: ${p.available.join(', ')}.`,
    'library.invalidName': (p) =>
      `"${p.name}" no es un nombre de nota válido: usa minúsculas, dígitos y guiones simples.`,
    'library.nameRequired': (p) => `La sección "${p.section}" necesita un nombre de nota.`,
    'library.nameNotAllowed': (p) => `La sección "${p.section}" es una sola nota; no indiques nombre.`,
    'library.fileNotFound': (p) => `No se encuentra el archivo: ${p.file}`,
    'library.emptyContent': (p) => `${p.file} no tiene contenido que añadir.`,
    'library.secretContent': (p) =>
      `${p.file} parece contener un secreto (línea ${p.lines.join(', ')}). No se ha escrito nada; quítalo y vuelve a intentarlo.`,
    'library.noteNotFound': (p) => `No hay ninguna nota "${p.name}" en ${p.section}.`,
    'library.invalidProjectStatus': (p) =>
      `El estado del proyecto en ${p.file} no es válido:${bullets(p.issues)}`,
    'library.pathProtected': (p) =>
      `El path de ${p.file} es donde briefstack creó el proyecto y no se puede cambiar aquí. No se ha escrito nada. Si la carpeta se movió, edita la nota con un editor de texto.`,
    'library.commitNotFound': (p) => `No hay ningún cambio "${p.sha}" en el historial de la biblioteca.`,
    'library.dirtyTree': (p) =>
      `La biblioteca en ${p.dir} tiene cambios sin confirmar. Confírmalos o descártalos antes de deshacer un cambio.`,
    'library.revertConflict': (p) =>
      `Deshacer ${p.sha.slice(0, 12)} choca con cambios posteriores en:${bullets(p.files)}\nNo se ha cambiado nada.`,
    'library.revertFailed': (p) => `No se ha podido deshacer ${p.sha.slice(0, 12)}; no se ha cambiado nada: ${p.detail}`,
    'library.busy': (p) =>
      `Otro cambio en la biblioteca sigue en curso tras ${Math.round(p.waitedMs / 1000)} s; no se ha escrito nada. Inténtalo de nuevo.`,
    'library.noteChanged': (p) => `${p.file} ha cambiado después de mostrar el cambio; no se ha guardado nada. Vuelve a mirarla y propón el cambio otra vez.`,
    'events.invalidSession': (p) =>
      `"${p.session}" no es un id de sesión válido (solo letras, dígitos, ".", "_" y "-").`,
    'events.sessionNotFound': (p) => `No hay ninguna sesión de creación "${p.session}" (no tiene events.jsonl).`,
    'sessions.notUnfinished': (p) => `La creación ${p.session} no está interrumpida ni cancelada: solo se puede archivar una creación sin terminar.`,
    'sessions.archiveUnreadable': (p) => `${p.file}, en la carpeta de briefstack, no se puede leer, así que no se sobrescribe. Arréglalo o bórralo.`,
    'web.invalidPort': (p) => `"${p.value}" no es un puerto válido (un número entero de 0 a 65535).`,
    'web.portInUse': (p) =>
      `El puerto ${p.port} ya está en uso. Vuelve a ejecutarlo con --port 0 para usar cualquier puerto libre.`,
    'web.uiNotBuilt': (p) => `La aplicación web no está compilada (falta ${p.dir}). Ejecuta antes npm run build.`,
    'server.optionWithoutServer': (p) => `${p.option} es una opción del modo servidor: añade --server, o quítala para usarlo solo en este equipo.`,
    'server.invalidListen': (p) => `"${p.value}" no es una dirección en la que escuchar (una dirección IP, como 127.0.0.1 o 0.0.0.0).`,
    'server.noAllowedHosts': () => 'El modo servidor necesita --allowed-hosts: los nombres que usará el navegador, como nombre:puerto (por ejemplo tu-servidor.tu-tailnet.ts.net:8445), separados por comas.',
    'server.invalidAllowedHost': (p) => `"${p.value}" no es un host permitido: escribe un nombre y un puerto, como tu-servidor.tu-tailnet.ts.net:8445, sin esquema, ruta ni comodines.`,
    'server.noSecretFile': () => 'El modo servidor necesita --access-secret-file: un fichero con el secreto de acceso (al menos 32 caracteres).',
    'server.secretUnreadable': (p) => `No se puede leer el fichero del secreto de acceso ${p.file}.`,
    'server.secretTooShort': (p) => `El secreto de acceso de ${p.file} es demasiado corto o tiene más de una línea: necesita al menos ${p.min} caracteres en una línea.`,
    'codex.serverMode': () => 'Codex está apagado mientras briefstack funciona en modo servidor.',
    'provider.keyUnreadable': (p) => `No se puede leer la clave del proveedor de reserva "${p.name}" en ${p.file}: el fichero debe existir y tener la clave en una línea.`,
    'provider.configDirSignedIn': (p) =>
      `La carpeta donde las rondas de proveedor de reserva guardan la configuración de Claude Code, ${p.dir}, tiene una sesión iniciada (.credentials.json), así que una ronda ahí no estaría libre de tus credenciales de Claude. Quita ese fichero (cierra la sesión con esa carpeta) y vuelve a empezar la ronda.`,
    'provider.configDirUnusable': (p) =>
      `No se puede crear la carpeta donde las rondas de proveedor de reserva guardan la configuración de Claude Code, ${p.dir}: ${p.detail}. La ronda no ha empezado; comprueba que se puede escribir en el home de briefstack.`,
    'provider.notFound': (p) => `No hay ningún proveedor de reserva "${p.name}" en config.json.`,
    'task.roundFailed': (p) =>
      [
        p.message === undefined ? 'La sesión de Claude Code terminó sin ningún turno que saliera bien.' : `Falló la sesión de Claude Code: ${p.message}`,
        p.exitCode === undefined ? '' : `Código de salida: ${p.exitCode}.`,
        p.init ? '' : 'Claude Code no llegó a empezar la sesión (no hubo mensaje init).',
        p.result === undefined ? '' : `Su último resultado: ${p.result}`,
        p.stderr === undefined ? '' : `Las últimas líneas que Claude Code escribió en stderr:\n${p.stderr}`,
        p.scrubOption === true
          ? 'Claude Code no pudo arrancar con la limpieza de credenciales que piden las rondas de proveedor de reserva (en Linux necesita bubblewrap, que un contenedor endurecido no puede ejecutar). En Linux, instala bubblewrap donde se pueda; o pon "providerSubprocessScrub": false en config.json para ejecutar estas rondas sin ella: los comandos aprobados verán entonces la clave del proveedor en su entorno.'
          : '',
      ]
        .filter((line) => line !== '')
        .join('\n'),
    'build.reserveUnknown': (p) => `No hay ningún proveedor de reserva "${p.name}" en config.json: elige otro, o pausa en el umbral.`,
    'server.signInFailed': () => 'Ese no es el secreto de acceso.',
    'server.signInLocked': (p) => `Demasiados secretos de acceso incorrectos: el inicio de sesión está bloqueado ${Math.ceil(p.seconds / 60)} minutos más.`,
    'server.deviceNotFound': (p) => `No hay ningún dispositivo con sesión "${p.id}": puede que ya se haya cerrado.`,
    'web.invalidJson': (p) => `El cuerpo de la petición no es JSON válido: ${p.detail}`,
    'web.invalidBody': (p) => `El cuerpo de la petición no es válido:${bullets(p.issues)}`,
    'web.invalidQuery': (p) => `"${p.value}" no es un valor válido para "${p.name}".`,
    'web.bodyTooLarge': (p) => `El cuerpo de la petición ocupa más de ${p.limit} bytes.`,
    'web.unsupportedMediaType': (p) =>
      `El cuerpo de la petición debe ser JSON (Content-Type: application/json), no "${p.contentType}".`,
    'creation.unavailable': () => 'Este servidor no permite crear proyectos.',
    'creation.limit': (p) =>
      `Se ha llegado al límite de sesiones activas (${p.active.length} de ${p.limit}; creaciones y tareas cuentan juntas). Termina o cancela una, o sube el límite en Ajustes.`,
    'creation.noSpec': (p) => `La creación ${p.id} aún no ha mostrado ninguna spec.`,
    'creation.claudeNotFound': () =>
      'No se encontró Claude Code. Instálalo (https://claude.com/claude-code), inicia sesión con `claude` y vuelve a arrancar briefstack web.',
    'creation.slashCommandMissing': (p) =>
      `Claude Code no ha listado /${p.command} entre sus comandos, así que la creación no puede empezar. Comprueba que el repositorio de briefstack es la carpeta de trabajo y tiene .claude/skills/${p.command}.`,
    'creation.webToolsMissing': (p) =>
      `Claude Code ha arrancado sin las herramientas del navegador (${p.tools}; servidor MCP ${p.server}: ${p.status}), así que la aprobación de la spec no podría llegar a esta página. La creación se ha parado antes de hacer nada. Vuelve a arrancar briefstack web; si se repite, avisa con este mensaje.`,
    'creation.notFound': (p) => `No hay ninguna creación con id ${p.id}.`,
    'creation.noPending': (p) => `La creación ${p.id} no está esperando ninguna respuesta.`,
    'creation.wrongPending': (p) =>
      `Esa respuesta es para ${p.pendingId}, pero la creación espera ${p.expected}. Recarga e inténtalo de nuevo.`,
    'creation.invalidAnswer': (p) => `La respuesta a esta petición (${p.kind}) no es válida:${bullets(p.issues)}`,
    // In Spanish from the codes, as the page says them; the English issues only for what has no code.
    'creation.invalidCode': (p) => `${uiMessages.es.specCodeInvalidLead} ${codeIssueTexts(p, 'es').join('; ')}.`,
    'creation.noReply': (p) => `La creación ${p.id} no está esperando una respuesta.`,
    'chat.unavailable': () => 'El chat no está disponible en este servidor.',
    'chat.threadNotFound': (p) => `No existe el chat ${p.id}.`,
    'chat.busy': () => 'El chat aún está respondiendo al último mensaje. Espera a que termine.',
    'chat.noConfirmation': (p) => `No hay nada con el id ${p.id} esperando confirmación.`,
    'improve.unavailable': () => 'Las mejoras no están disponibles en este servidor.',
    'improve.busy': (p) => `Ya hay una sesión de mejora en marcha (${p.id}). Espera a que termine.`,
    'improve.notFound': (p) => `No existe la propuesta ${p.id}.`,
    'improve.wrongState': (p) => `La propuesta ${p.id} no puede hacer eso ahora: está en estado ${p.status}.`,
    'improve.noRepo': (p) => `El repositorio de briefstack no puede recibir una mejora: ${p.reason}`,
    'improve.repoReadOnly': (p) => `No se puede escribir en la carpeta de briefstack ${p.dir}, así que no puede recibir una mejora. Las mejoras necesitan un clon en el que este usuario pueda escribir.`,
    'usage.repoReadOnly': (p) => `No se puede escribir en los agentes del flujo de ${p.dir}, así que el perfil no ha cambiado. En una instalación de solo lectura (el contenedor de un servidor), fija el perfil al construir la imagen: briefstack usage set <perfil>.`,
    'improve.notOnBranch': (p) => `El repositorio está en ${p.current}, no en ${p.branch}, donde se preparó la propuesta. Vuelve a ${p.branch} e inténtalo de nuevo.`,
    'improve.uncommitted': (p) => `${p.file} tiene cambios sin commit en la parte que cambia la propuesta. Haz commit o descártalos primero.`,
    'improve.conflict': (p) => `${p.file} cambió desde que se preparó la propuesta, en las mismas líneas. Pide cambios para preparar una ronda nueva.`,
    'improve.baseChanged': (p) => `${p.file} cambió en ${p.branch} desde que se preparó la propuesta, así que lo que se comprobó y probó no es lo que se aplicaría. Pide cambios: la ronda nueva parte del ${p.branch} actual.`,
    'improve.staleReview': (p) => `La propuesta ${p.id} se volvió a comprobar desde que la página la mostró. Recarga la página, revisa la ronda nueva y aprueba esa.`,
    'improve.moved': () => 'La rama se movió mientras se aplicaba el cambio. No se cambió nada; inténtalo de nuevo.',
    'improve.noCheck': (p) => `La propuesta ${p.id} no tiene comprobación real que ejecutar.`,
    'improve.checkBusy': (p) => `La comprobación real de la propuesta ${p.id} ya está en marcha.`,
    'improve.suggestionNotFound': (p) => `No existe la sugerencia ${p.id}.`,
    'skills.invalidUrl': (p) => `${p.url} no es un enlace del que briefstack pueda traer una skill: ${skillUrlEs[p.reason]}`,
    'skills.repoNotFound': (p) => `GitHub no tiene ningún repositorio público ${p.owner}/${p.repo}. Los repositorios privados no se admiten.`,
    'skills.refNotFound': (p) => `GitHub no conoce la rama, etiqueta o commit de "${p.ref}".`,
    'skills.pathNotFound': (p) => `La carpeta ${p.path === '' ? '(raíz)' : p.path} no existe en esa rama, etiqueta o commit.`,
    'skills.noSkillFile': () => 'Esa carpeta no tiene SKILL.md en su primer nivel, así que no es una skill.',
    'skills.rateLimited': (p) =>
      `Se alcanzó el límite de GitHub para peticiones sin token.${p.reset === null ? ' Inténtalo más tarde.' : ` Inténtalo después de ${p.reset}.`}`,
    'skills.network': (p) => `No se pudo traer la skill: ${p.detail}.`,
    'skills.tooLarge': (p) =>
      p.what === 'files'
        ? `La skill tiene ${p.actual} archivos; el límite es ${p.limit}.`
        : p.what === 'file'
          ? `${p.path ?? 'Un archivo'} tiene ${p.actual} bytes; el límite por archivo es ${p.limit}.`
          : `La skill tiene ${p.actual} bytes en total; el límite es ${p.limit}.`,
    'skills.pathTooLong': (p) =>
      `${p.path} se escribiría en una ruta de ${p.length} caracteres; el límite es ${p.limit}. No se ha escrito nada. Usa una carpeta con una ruta más corta.`,
    'skills.forbiddenEntry': (p) => `Se rechazó la skill: ${skillEntryEs[p.kind]}${p.path === '' ? '' : ` (${p.path})`}.`,
    'skills.integrity': (p) => `${p.path} no coincidía con el contenido del commit, así que no se guardó nada. Inténtalo de nuevo.`,
    'skills.unavailable': () => 'Las skills no están disponibles en este servidor.',
    'skills.notFound': (p) => `No hay ninguna skill ${p.name} en la biblioteca.`,
    'skills.unreadable': (p) => `No se puede leer la nota de metadatos de la skill ${p.name}. Corrígela en la biblioteca o borra la skill.`,
    'skills.invalidName': (p) => `"${p.name}" no puede ser el nombre de una skill: usa minúsculas, dígitos y guiones, como mucho 64 caracteres.`,
    'skills.invalidTag': (p) => `"${p.tag}" no es una etiqueta: usa minúsculas, dígitos y guiones, como mucho 30 caracteres y 10 etiquetas.`,
    'skills.exists': (p) =>
      p.sameSource
        ? `La skill ${p.name} ya está en la biblioteca. Usa "Buscar una versión nueva" en su página.`
        : `La biblioteca ya tiene una skill llamada ${p.name}, de otro origen. Bórrala primero para añadir esta.`,
    'skills.wrongStatus': (p) => `La skill ${p.name} está en estado ${p.status}, así que no puede ${p.action === 'checkUpdate' ? 'buscar una versión nueva (solo las aprobadas pueden)' : p.action === 'approve' ? 'aprobarse' : p.action === 'reject' ? 'rechazarse' : p.action}.`,
    'skills.modified': (p) => `Los archivos de la skill ${p.name} cambiaron desde que se revisaron (${p.path}). Borra la skill y añádela de nuevo.`,
    'skills.fileNotFound': (p) => `La skill ${p.name} no tiene ningún archivo ${p.path}.`,
    'skills.updatePending': (p) => `Ya hay una versión nueva de la skill ${p.name} esperando aprobación. Apruébala o recházala primero.`,
    'skills.noUpdate': (p) => `La skill ${p.name} no tiene ninguna versión nueva esperando.`,
    'skills.notApproved': (p) => `La skill ${p.name} está en estado ${p.status}; solo se pueden instalar las aprobadas.`,
    'skills.projectNotFound': (p) => `No existe la carpeta de proyecto ${p.dir}.`,
    'skills.notAProject': (p) => `${p.dir} no lo creó briefstack (no tiene .briefstack/spec.json).`,
    'skills.alreadyInstalled': (p) => `La skill ${p.name} ya está instalada en este proyecto.`,
    'skills.outsideProjects': (p) =>
      `${p.dir} está fuera de la carpeta de proyectos y no se concedió para esta instalación, o está dentro de una carpeta .git, así que no se instaló nada.`,
    'skills.notInSpec': (p) => `La skill ${p.name} no está entre las skills de la biblioteca de la spec aprobada de este proyecto, así que no se instaló.`,
    'skills.wouldOverwrite': (p) => `${p.path} ya existe en el proyecto; no se sobrescribió nada.`,
    'skills.installRecordInvalid': (p) => `No se puede leer ${p.file}. Corrígelo o bórralo y vuelve a instalar.`,
    'usage.high': (p) =>
      `El uso del plan está alto: ventana de 5 horas ${p.fiveHour ?? '?'} % (aviso desde ${p.warnFiveHour} %), semana ${p.sevenDay ?? '?'} % (aviso desde ${p.warnWeek} %). Empieza de todos modos para seguir.`,
    'task.unavailable': () => 'Las tareas no están disponibles en este servidor.',
    'task.notFound': (p) => `No existe la tarea ${p.id}.`,
    'task.wrongState': (p) => `La tarea ${p.id} está en estado ${p.state}; eso no se puede hacer ahora.`,
    'task.projectNotFound': (p) => `No hay ningún proyecto "${p.project}" en la biblioteca.`,
    'task.notClaudeCode': (p) => `El proyecto "${p.project}" es de tipo ${p.target}. Las tareas solo funcionan en proyectos claude-code.`,
    'task.archived': (p) => `El proyecto "${p.project}" está archivado. Desarchívalo para darle una tarea.`,
    'task.folderMissing': (p) => `La carpeta del proyecto "${p.project}" no está: ${p.dir}`,
    'task.folderProtected': (p) => `La carpeta del proyecto "${p.project}" se solapa con una carpeta propia de briefstack (el repo, el home, la biblioteca o los ajustes de Claude Code): ${p.dir}`,
    'task.notFromBriefstack': (p) => `La carpeta del proyecto "${p.project}" no tiene .briefstack/profile.json: no la creó briefstack, o se movió. Las tareas solo funcionan en proyectos creados por briefstack: ${p.dir}`,
    'task.gitMissing': () => 'No se encontró git. Las tareas necesitan git 2.40 o posterior.',
    'task.gitTooOld': (p) => `Está instalado git ${p.version}; las tareas necesitan git ${p.required} o posterior.`,
    'task.notGitRepo': (p) => `El proyecto "${p.project}" no es un repositorio git. Una tarea necesita uno con al menos un commit.`,
    'task.alreadyRepo': (p) => `El proyecto "${p.project}" ya es un repositorio git.`,
    'task.insideOtherRepo': (p) => `La carpeta del proyecto "${p.project}" está dentro de otro repositorio git. Una tarea necesita que la carpeta del proyecto sea un repositorio propio.`,
    'task.noCommit': (p) => `El proyecto "${p.project}" aún no tiene ningún commit. Haz un commit de sus archivos y luego empieza la tarea.`,
    'task.detachedHead': (p) => `El proyecto "${p.project}" no tiene ninguna rama activa (HEAD separado). Cambia a su rama principal y luego empieza la tarea.`,
    'task.projectBusy': (p) => `El proyecto "${p.project}" ya tiene una tarea abierta (${p.id}). Apruébala o descártala primero.`,
    'task.creationOnFolder': (p) => `Una creación está trabajando en la carpeta del proyecto "${p.project}" ("${p.holder}"). Espera a que termine.`,
    'task.limit': (p) =>
      `Se ha llegado al límite de sesiones activas (${p.active.length} de ${p.limit}; creaciones y tareas cuentan juntas). Espera a que termine una o sube el límite en Ajustes.`,
    'task.unsafeDefinitions': (p) =>
      `El proyecto "${p.project}" tiene skills, comandos o agentes que una tarea no puede cargar con seguridad: ${p.items.map((item) => `${item.file} (${unsafeEs[item.reason]})`).join('; ')}. Cámbialos en el proyecto, haz commit y vuelve a empezar la tarea.`,
    'task.invalidCheck': (p) => (p.command === '' ? `No se pueden guardar las comprobaciones: ${p.problem}.` : `No se puede guardar la comprobación "${p.command}": ${p.problem}.`),
    'task.notOnBranch': (p) => `El proyecto "${p.project}" tiene activa la rama ${p.current}; la tarea se hizo desde ${p.branch}. Cambia a ${p.branch} y vuelve a intentarlo.`,
    'task.dirtyFolder': (p) =>
      `El proyecto "${p.project}" tiene cambios sin commit${p.paths.length > 0 ? ` (${p.paths.join(', ')})` : ''}. Haz commit o apártalos y vuelve a intentarlo.`,
    'task.conflict': (p) => `El cambio ya no se aplica al proyecto "${p.project}": su rama principal se movió de un modo que choca con él. Pide cambios para hacer otra ronda, o descarta la tarea.`,
    'task.noChanges': (p) => `La tarea ${p.id} no cambia nada en el proyecto.`,
    'task.blocked': (p) => `La tarea ${p.id} no se puede aprobar: las comprobaciones del diff en el servidor rechazaron ${p.files.join(', ')}. Pide cambios o descártala.`,
    'task.mergeDrivers': (p) => `El proyecto "${p.project}" configura merge drivers de git, que se ejecutarían al aplicar el cambio. Ahí no se pueden aplicar tareas.`,
    'task.unsafeChanges': (p) =>
      `La tarea ${p.id} no puede empezar otra ronda: su copia del proyecto tiene ahora archivos que una sesión de tarea no puede cargar con seguridad: ${p.items.map((item) => `${item.file} (${unsafeEs[item.reason]})`).join('; ')}. Descarta la tarea.`,
    'task.worktreeChanged': (p) => `La copia del proyecto de la tarea ${p.id} ya no apunta al repositorio del proyecto ni a la rama de la tarea, así que el servidor no la toca. Descarta la tarea.`,
    'task.branchChanged': (p) => `La rama de la tarea ${p.id} cambió después de que el servidor la comprobara, así que no es el cambio que se muestra. Pide cambios para comprobarla de nuevo, o descarta la tarea.`,
    'task.noChecks': (p) => `El proyecto "${p.project}" no tiene comprobaciones confirmadas. Defínelas antes en la página del proyecto.`,
    'task.checksChanged': (p) => `Las comprobaciones confirmadas del proyecto "${p.project}" cambiaron después de que la confirmación las mostrara, así que no se ejecutó ninguna. Revisa la lista otra vez y confírmala.`,
    'task.checksNotRunning': (p) => `La tarea ${p.id} no tiene comprobaciones en curso, así que no hay nada que cancelar. Aquí solo se cancelan comprobaciones en curso.`,
    'task.stopping': () => 'briefstack se está parando, así que no empieza nada nuevo: ni tareas, ni rondas, ni comprobaciones. Arráncalo otra vez para seguir.',
    'task.buildOnProject': (p) => `El proyecto "${p.project}" tiene un build abierto (${p.build}). Aplícalo o descártalo antes de empezar una tarea.`,
    'task.inBuild': (p) => `La tarea ${p.id} es del build ${p.build}: solo se revierte el build entero, desde su página.`,
    'task.notInBuild': (p) => `La tarea ${p.id} no es de un build, así que un build no puede ejecutar sus rondas ni sus comprobaciones; sus comprobaciones solo se ejecutan cuando el usuario lo pide en su propuesta.`,
    'task.heldByBuild': (p) => `El build ${p.build} está trabajando ahora en la tarea ${p.id}. Espera a que la deje en espera, o pausa o cancela el build.`,
    'build.attendedTask': (p) => `La tarea ${p.id} tiene comandos que el usuario permitió para el resto de la tarea, así que el build no ejecuta más rondas suyas. Llévala desde su propia página.`,
    'build.unavailable': () => 'Los builds no están disponibles en este servidor.',
    'build.notFound': (p) => `El build ${p.id} no existe.`,
    'build.wrongState': (p) => `El build ${p.id} está en estado ${p.state}; eso no se puede hacer ahora.`,
    'build.noBrief': (p) => `El proyecto "${p.project}" no tiene docs/BRIEF.md desde el que planificar. Los builds se planifican desde el brief del proyecto.`,
    'build.projectBusy': (p) => `El proyecto "${p.project}" ya tiene un build o una tarea abiertos (${p.id}). Termínalo o descártalo primero.`,
    // In Spanish from the codes, as the page says them (review of step 33, B, M7); the English issues without them.
    'build.invalidStart': (p) => {
      const said = (p.items ?? []).map(startIssueFacts).flatMap((facts) => (facts === undefined ? [] : [uiMessages.es.buildStartIssue(facts)]));
      return `El build no puede empezar: ${(said.length > 0 ? said : p.issues).join('; ')}.`;
    },
    'build.branchExists': (p) => `La rama ${p.branch} ya existe en el repositorio del proyecto, así que el build no empieza.`,
    'build.branchMoved': (p) => `La rama ${p.branch} no está como la dejó briefstack o como la mostró la página (cambió desde entonces o tiene un commit que briefstack no hizo), así que el servidor no la toca. Recarga la página.`,
    'build.branchCheckedOut': (p) => `La rama ${p.branch} está sacada en una carpeta del repositorio del proyecto (la del proyecto u otro worktree), así que el servidor no la mueve ni la borra. Cambia antes esa carpeta a otra rama.`,
    'build.nothingToApply': (p) => `El build ${p.id} no tiene nada aplicado en su rama de integración.`,
    'build.alreadyOnBranch': (p) => `Todo el cambio del build ${p.id} ya está en ${p.branch || 'la rama por defecto'}: no queda nada que aplicar.`,
    'build.taskRunning': (p) => `El build ${p.id} tiene una tarea trabajando (${p.task}). Espera a que acabe o cancela el build.`,
    'build.openTasks': (p) => `El build ${p.id} tiene tareas esperándote (${p.tasks.join(', ')}). Aprueba cada una en la rama del build, o descártala, antes de aplicar el build.`,
    'build.planStopped': () => 'El planificador se detuvo (briefstack se paró mientras se planificaba la cola). Descarta este build y planifica otra vez.',
    'build.planSession': (p) => `La sesión del planificador terminó sin cola (${p.subtype}). Descarta este build y planifica otra vez.`,
    'build.planNoOutput': () => 'La sesión del planificador terminó sin respuesta estructurada. Descarta este build y planifica otra vez.',
    'build.planSchema': (p) => `La respuesta del planificador no cumple el esquema de la cola: ${p.issues.join('; ')}.`,
    'build.planLaterDependency': (p) => `La tarea ${p.n} del planificador depende de una tarea que no es anterior.`,
    'build.reviewFailed': (p) => `La revisión rápida del cambio del trabajador gratuito no dio veredicto (${p.detail}), así que Claude rehace la tarjeta.`,
    'build.freeFiltered': (p) =>
      `Este cambio lo hizo un trabajador gratuito y el filtro fijo, que no se puede apagar, lo rechaza, así que no se puede aprobar: ${p.rules.map((r) => uiMessages.es.buildFilterRule(r.rule, r.file, p.maxLines)).join(' ')} Descártalo.`,
  },
});

export function formatError(error: BriefstackError, lang: Lang): string {
  const format = errors[lang][error.code] as (p: ErrorParams[ErrorCode]) => string;
  return format(error.params);
}
