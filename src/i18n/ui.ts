import { defineCatalogue } from './index.js';
import { stepName } from './steps.js';

/**
 * What the page may show of a task error (phase 7): the state's label,
 * numbers, branch names and the project-relative paths the page already
 * lists. Never the server's text, a command or a folder.
 */
export interface TaskErrorFacts {
  state: string;
  limit: number;
  active: number;
  branch: string;
  current: string;
  paths: readonly string[];
  items: number;
  required: string;
}

/**
 * One problem of a build's start, as the page may show it (step 33): its
 * code and only numbers or names from fixed sets, never the server's text.
 * `undefined` when the item is not one the page knows.
 */
export interface StartIssueFacts {
  key:
    | 'emptyQueue'
    | 'tooManyTasks'
    | 'taskInvalid'
    | 'laterDependency'
    | 'areaInvalid'
    | 'sizeInvalid'
    | 'limit'
    | 'listTooLong'
    | 'listLine'
    | 'listDuplicate'
    | 'fixRounds'
    | 'slots'
    | 'threshold'
    | 'noChecks'
    | 'workersCount'
    | 'workerSensitive'
    | 'workerOff'
    | 'workerUnavailable'
    | 'workerUnknown'
    | 'reserveOff';
  /** Why a card is sensitive (phase 13). */
  sensitive: SensitiveKindUi | undefined;
  /** A card's area problem (phase 11). */
  area: 'empty' | 'long' | 'absolute' | 'parent' | 'chars' | 'count' | undefined;
  n: number;
  max: number;
  line: number;
  checks: boolean;
  fields: ('title' | 'instruction' | 'doneWhen' | 'dependsOn' | 'area' | 'size' | 'kind')[];
  problem: 'empty' | 'spaces' | 'lines' | 'long' | 'secret' | 'invisible' | 'compound' | 'wildcard' | 'chars' | 'quote' | undefined;
  threshold: 'fiveHour' | 'week' | undefined;
}

/** Why the fixed rule keeps a card on Claude (phase 13; `SENSITIVE_KINDS` in src/builds/sensitive.ts). */
/** The fixed filter's rules (phase 13, M5; `FILTER_RULES` in src/builds/freeFilter.ts). */
export type FilterRuleUi = 'outsideArea' | 'sensitive' | 'testsRemoved' | 'testsSkipped' | 'suppression' | 'checksConfig' | 'tooLarge' | 'notShown';
/** A move's fixed explanation (phase 13, M5; `MOVE_NOTES` in src/builds/types.ts). */
export type MoveNoteUi = 'diffUnreadable' | 'noReviewer' | 'reviewError' | 'noReason';

export type SensitiveKindUi ='wholeProject' | 'guard' | 'signIn' | 'secrets' | 'ci' | 'dependencies' | 'realScripts' | 'unlisted';

const SENSITIVE_TEXT: Readonly<Record<'en' | 'es', Readonly<Record<SensitiveKindUi, string>>>> = {
  en: {
    wholeProject: 'the whole project',
    guard: 'agent settings, hooks, the guard or permissions',
    signIn: 'sign-in, sessions or tokens',
    secrets: 'secrets or keys',
    ci: 'continuous integration',
    dependencies: 'dependencies and lockfiles',
    realScripts: 'real checks (scripts/real)',
    unlisted: 'the project’s files could not be listed',
  },
  es: {
    wholeProject: 'todo el proyecto',
    guard: 'ajustes de agentes, hooks, el guard o permisos',
    signIn: 'inicio de sesión, sesiones o tokens',
    secrets: 'secretos o claves',
    ci: 'integración continua',
    dependencies: 'dependencias y lockfiles',
    realScripts: 'comprobaciones reales (scripts/real)',
    unlisted: 'no se pudieron listar los ficheros del proyecto',
  },
};

const START_ISSUE_AREA = new Set(['empty', 'long', 'absolute', 'parent', 'chars', 'count']);
const START_ISSUE_SENSITIVE = new Set(Object.keys(SENSITIVE_TEXT.en));
const START_ISSUE_KEYS = new Set([
  'emptyQueue',
  'tooManyTasks',
  'taskInvalid',
  'laterDependency',
  'areaInvalid',
  'sizeInvalid',
  'limit',
  'listTooLong',
  'listLine',
  'listDuplicate',
  'fixRounds',
  'slots',
  'threshold',
  'noChecks',
  'workersCount',
  'workerSensitive',
  'workerOff',
  'workerUnavailable',
  'workerUnknown',
  'reserveOff',
]);
const START_ISSUE_FIELDS = new Set(['title', 'instruction', 'doneWhen', 'dependsOn', 'area', 'size', 'kind']);
const START_ISSUE_PROBLEMS = new Set(['empty', 'spaces', 'lines', 'long', 'secret', 'invisible', 'compound', 'wildcard', 'chars', 'quote']);

/** Reads one item of `build.invalidStart`'s `items` into what the page may show. */
export function startIssueFacts(value: unknown): StartIssueFacts | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const item = value as Record<string, unknown>;
  if (typeof item.key !== 'string' || !START_ISSUE_KEYS.has(item.key)) return undefined;
  const count = (field: unknown) => (typeof field === 'number' && Number.isInteger(field) && field >= 0 && field < 10_000 ? field : 0);
  return {
    key: item.key as StartIssueFacts['key'],
    n: count(item.n),
    max: count(item.max),
    line: count(item.line),
    checks: item.what === 'checks',
    fields: Array.isArray(item.fields) ? (item.fields.filter((field) => typeof field === 'string' && START_ISSUE_FIELDS.has(field)) as StartIssueFacts['fields']) : [],
    problem: item.key !== 'areaInvalid' && typeof item.problem === 'string' && START_ISSUE_PROBLEMS.has(item.problem) ? (item.problem as StartIssueFacts['problem']) : undefined,
    area: item.key === 'areaInvalid' && typeof item.problem === 'string' && START_ISSUE_AREA.has(item.problem) ? (item.problem as StartIssueFacts['area']) : undefined,
    threshold: item.name === 'fiveHour' || item.name === 'week' ? item.name : undefined,
    sensitive: typeof item.sensitive === 'string' && START_ISSUE_SENSITIVE.has(item.sensitive) ? (item.sensitive as SensitiveKindUi) : undefined,
  };
}

/**
 * Each problem of a code choice the spec page sent (phase 10,
 * `creation.invalidCode`), in `lang`, from its codes and flags only: the
 * page and the server's error text say the same.
 */
export function codeIssueTexts(params: Readonly<Record<string, unknown>>, lang: 'en' | 'es'): string[] {
  const t = uiMessages[lang];
  const items = (Array.isArray(params.items) ? params.items : []).map(startIssueFacts).filter((item): item is StartIssueFacts => item !== undefined);
  const said = items.map((item) => t.buildStartIssue(item));
  if (params.noChecks === true) said.push(t.specCodeNoChecks);
  if (params.codex === true) said.push(t.specCodeCodexRefused);
  if (params.notOffered === true) said.push(t.specCodeNotOffered);
  if (params.fixed === true) said.push(t.specCodeFixed);
  return said;
}

/** Strings of the web UI. Pure module: the browser imports it directly. */
export const uiMessages = defineCatalogue({
  en: {
    title: 'briefstack',
    connecting: 'Connecting…',
    noToken: 'Open the address that briefstack web printed in the terminal, including the part after #.',
    rejected: 'The server refused the request. Restart briefstack web and open the new address.',
    unreachable: 'The server is not reachable. Is briefstack web still running?',
    restarted: 'This tab’s link stopped working when briefstack restarted. Open the new link from the terminal.',
    signInTitle: 'Sign in to briefstack',
    signInIntro: 'This briefstack runs on a server. Type its access secret once on this device; the device stays signed in until you sign it out.',
    signInLabel: 'Access secret',
    signInButton: 'Sign in',
    signInFailed: 'That is not the access secret.',
    signInLocked: (minutes: number) => `Too many wrong access secrets: signing in is locked for ${minutes} more minutes.`,
    sessionEnded: 'This device was signed out. Sign in again with the access secret.',
    devicesTitle: 'Signed-in devices',
    devicesIntro: 'Every browser that signed in with the access secret. Sign out the ones you no longer use; after changing the secret, revoke them all.',
    deviceCurrent: 'This device',
    deviceUnknown: 'A browser that did not say its name',
    deviceTimes: (signedIn: string, lastSeen: string) => `Signed in ${signedIn} · last used ${lastSeen}`,
    deviceRevoke: 'Sign it out',
    deviceGone: 'That device was already signed out.',
    signOut: 'Sign out',
    devicesRevokeAll: 'Sign out every device',
    devicesRevokeAllTitle: 'Sign out every device?',
    devicesRevokeAllBody: 'Every browser, this one included, will need the access secret again.',
    gateTitle: (gate: 'connecting' | 'noToken' | 'rejected' | 'unreachable' | 'restarted'): string =>
      ({
        connecting: 'Opening briefstack',
        noToken: 'Open briefstack from the terminal',
        rejected: 'The server refused this tab',
        unreachable: 'briefstack is not answering',
        restarted: 'briefstack was restarted',
      })[gate],

    navLabel: 'Main',
    skipToContent: 'Skip to content',
    themeLabel: 'Theme',
    themeName: (theme: 'system' | 'light' | 'dark') => ({ system: 'System', light: 'Light', dark: 'Dark' })[theme],
    themeSwitch: (theme: 'system' | 'light' | 'dark') => `Theme: ${({ system: 'System', light: 'Light', dark: 'Dark' })[theme]}`,
    navProjects: 'Projects',
    navLibrary: 'Library',
    navUsage: 'Usage',
    navSettings: 'Settings',

    loading: 'Loading…',
    retry: 'Try again',
    back: 'Back',
    save: 'Save',
    saving: 'Saving…',
    cancel: 'Cancel',
    copy: 'Copy',
    copied: 'Copied',
    copyFailed: 'The browser did not allow copying.',
    none: 'None',
    notFound: 'Nothing here.',

    // Errors by code. The server's own text is never shown.
    errGeneric: (code: string) => `Something went wrong (${code}).`,
    errTask: (code: string, p: TaskErrorFacts): string | undefined =>
      ({
        'task.unavailable': 'Tasks are not available in this server.',
        'task.notFound': 'This task does not exist.',
        'task.wrongState': `The task is ${p.state.toLowerCase()}; that cannot be done now.`,
        'task.projectNotFound': 'The project is not in the library.',
        'task.notClaudeCode': 'Tasks work only on claude-code projects.',
        'task.archived': 'The project is archived. Unarchive it first.',
        'task.folderMissing': 'The project folder does not exist.',
        'task.folderProtected': 'The project folder overlaps one of briefstack’s own folders (the repo, the home, the library or the Claude Code settings).',
        'task.notFromBriefstack': 'The project folder was not made by briefstack: it has no .briefstack/profile.json.',
        'task.gitMissing': 'Git is not installed, or not on the PATH.',
        'task.gitTooOld': `Tasks need git ${p.required} or later.`,
        'task.notGitRepo': 'The project folder is not a git repository.',
        'task.alreadyRepo': 'The project folder is already a git repository.',
        'task.insideOtherRepo': 'The project folder is inside another git repository.',
        'task.noCommit': 'The project’s repository has no commit yet. Commit once, then start the task.',
        'task.detachedHead': 'The project folder has no branch checked out. Check out its branch first.',
        'task.projectBusy': 'Another task on this project is still open. Approve or discard it first.',
        'task.creationOnFolder': 'A creation is working on this project’s folder.',
        'task.limit': `The limit of active sessions is reached (${p.active} of ${p.limit}; creations and tasks count together). Wait for one to end, or raise the limit in Settings.`,
        'task.unsafeDefinitions': `The project has ${p.items} file(s) a task cannot load safely (skills, commands or agents with hooks, MCP servers, a permission mode or skills from elsewhere, or a settings file). Change them in the project and commit.`,
        'task.invalidCheck': 'The checks cannot be saved: one command per line, at most 10, each one line of up to 500 characters, no code fences, no command twice.',
        'task.notOnBranch': `The project folder has ${p.current} checked out; the task was made from ${p.branch}. Check out ${p.branch}, then try again.`,
        'task.dirtyFolder': `The project folder has uncommitted changes${p.paths.length > 0 ? ` (${p.paths.join(', ')})` : ''}. Commit or put them aside, then try again.`,
        'task.conflict': 'The change no longer applies: the project’s branch moved in a way that conflicts with it. Ask for changes to make a new round, or discard the task.',
        'task.noChanges': 'The task changes nothing in the project.',
        'task.blocked': 'The server’s checks of the diff refused this change. Ask for changes, or discard the task.',
        'task.mergeDrivers': 'The project configures git merge drivers, which would run while the change is applied. Tasks cannot be applied there.',
        'task.unsafeChanges': `The task’s copy now has ${p.items} file(s) a task session cannot load safely (hooks, MCP servers, a permission mode, skills from elsewhere, or a settings file), so no new round starts. Discard the task.`,
        'task.worktreeChanged': 'The task’s copy no longer points at the project’s repository and the task’s branch, so the server does not touch it. Discard the task.',
        'task.branchChanged': 'The task’s branch changed after the server checked it, so it is not the change shown here. Ask for changes to check it again, or discard the task.',
        'task.noChecks': 'The project has no confirmed checks. Set them on the project page first.',
        'task.checksChanged': 'The project’s checks changed after the confirmation showed them, so none ran. Here is the list as it is now: confirm it again if you want them to run.',
        'task.stopping': 'briefstack is stopping, so nothing new starts. Start it again to go on.',
        'task.buildOnProject': 'A build is open on this project. Apply or discard it before starting a task.',
        'task.inBuild': 'This task belongs to a build: only the whole build is reverted, from the build’s page.',
        'task.notInBuild': 'This task is not part of a build.',
        'task.heldByBuild': 'The build is working on this task now. Wait until it leaves it waiting, or pause or cancel the build.',
        'build.unavailable': 'Builds are not available in this server.',
        'build.notFound': 'This build does not exist.',
        'build.wrongState': 'The build cannot do that in its current state.',
        'build.noBrief': 'The project has no docs/BRIEF.md to plan from.',
        'build.projectBusy': 'Another build or task is open on this project. Finish or discard it first.',
        'build.invalidStart': 'The build cannot start with these settings. Check the queue, the commands (exact, one per line, plain characters only) and the numbers.',
        'build.branchExists': 'The build’s branch already exists in the project’s repository.',
        'build.branchMoved': 'The build’s branch is not as briefstack left it or as the page showed it (it changed since, or holds a commit briefstack did not make), so the server does not touch it. Reload the page.',
        'build.branchCheckedOut': 'The build’s branch is checked out in a folder of the project’s repository (the project folder or another worktree), so the server does not move or delete it. Switch that folder to another branch first.',
        'build.nothingToApply': 'Nothing is on the build’s branch yet.',
        'build.alreadyOnBranch': 'The build’s whole change is already on the project’s branch: there is nothing more to apply.',
        'build.taskRunning': 'A task of the build is at work. Wait for it, or cancel the build.',
        'build.attendedTask': 'You allowed commands in this task, so the build runs no more rounds of it.',
        'build.openTasks': 'Some tasks of the build wait for you. Approve each onto the build’s branch, or discard it, before applying the build.',
        'build.planStopped': 'The planner was stopped. Discard this build and plan again.',
        'build.planSession': 'The planner session ended without a queue. Discard this build and plan again.',
        'build.planNoOutput': 'The planner session ended without a structured answer. Discard this build and plan again.',
        'build.planSchema': 'The planner’s answer does not match the queue’s schema.',
        'build.planLaterDependency': 'The planner proposed a task that depends on a later one.',
      })[code],
    errSecret: (lines: readonly number[]) =>
      `The note looks like it contains a secret (line ${lines.join(', ')}). Remove it and save again. Nothing was saved.`,
    errSecretNoLines: 'The note looks like it contains a secret. Remove it and save again. Nothing was saved.',
    errRelativePath: 'Use a full path, such as C:\\Users\\you\\projects or /home/you/projects, or one starting with ~.',
    errForbiddenOutput: (root: string) =>
      root === 'library'
        ? 'That folder overlaps your personal library. Choose another one.'
        : root === 'repo'
          ? 'That folder overlaps the briefstack repository. Choose another one.'
          : "That folder overlaps a protected folder (briefstack's own, Claude Code's or AppData). Choose another one.",
    errNotADirectory: 'That path is a file, not a folder.',
    errNoteNotFound: 'That note does not exist.',
    errCommitNotFound: 'That commit does not exist.',
    errDirtyTree: 'The library has changes that are not saved yet. Save or discard them first.',
    errRevertConflict: 'The commit could not be reverted without conflicts. The library was not changed.',
    errUnknownProfile: 'That usage profile does not exist.',
    errInvalidBody: 'The server did not accept those values.',

    projectsTitle: 'Projects',
    projectsEmpty: 'No projects yet. Create one with /new-project.',
    colName: 'Name',
    colTarget: 'Target',
    colStatus: 'Status',
    colProfile: 'Profile',
    colCreated: 'Created',
    colPath: 'Path',
    invalidNote: 'Invalid status block',
    invalidIssues: (issues: readonly string[]) => `Problems: ${issues.join('; ')}`,
    allProjects: 'All projects',
    allCreations: 'All creations',
    summary: 'Summary',
    statusBlock: 'Status',
    targetChosenBy: 'Target chosen by',
    chooser: (who: string): string => (who === 'user' ? 'you' : who === 'architect' ? 'the architect, by the target rule' : who),
    targetReason: 'Why this target',

    panelTitle: 'Agents',
    panelMain: 'Main session',
    nodeStatus: (status: string): string =>
      ({
        waiting: 'Waiting for you',
        running: 'Running',
        done: 'Done',
        failed: 'Failed',
        cancelled: 'Cancelled',
        interrupted: 'Interrupted',
        noEnd: 'No end recorded',
      })[status] ?? status,
    panelModel: 'Model',
    panelEffort: 'Effort',
    panelStarted: 'Started',
    panelDuration: 'Duration',
    panelNow: 'Now',
    panelNoTool: 'No tool in use',
    panelToolCalls: (n: number): string => (n === 1 ? '1 tool call' : `${n} tool calls`),
    panelDenialCount: (n: number): string => (n === 1 ? '1 denied' : `${n} denied`),
    panelAsks: (kind: string): string =>
      ({
        question: 'Asks you a question',
        permission: 'Asks for a permission',
        spec: 'Asks you to approve the spec',
        grant: 'Asks for a folder',
      })[kind] ?? 'Asks you something',
    panelGoToControl: 'Go to the answer',
    panelNoAgents: 'No subagent has started yet.',
    panelTimeline: 'Timeline',
    panelTimelineHint: 'One row per agent. Select a row to see its details.',
    panelDetail: 'Details',
    panelDenials: 'Denied calls',
    panelNoDenials: 'Nothing was denied.',
    denialBy: (by: string): string =>
      ({ guard: 'by the guard', policy: 'by the unattended setting', user: 'by you' })[by] ?? by,
    panelTextView: 'Text view of the agents',
    panelUsage: 'Plan usage',
    panelUsageStart: 'At the start',
    panelUsageNow: 'Latest reading',
    panelUsageLine: (fiveHour: string, sevenDay: string): string => `5-hour window ${fiveHour} · 7-day window ${sevenDay}`,
    panelUsageNone: 'Not available for this session.',
    panelUsageApiKey: 'Not shown: Claude Code uses an API key, billed per use, so there are no plan limits to show.',
    panelUsageCloud: 'Not shown: Claude Code uses a cloud provider, which has no Claude plan limits to show.',
    panelUsageReading: 'Reading the plan usage…',
    panelUsageHint: 'From the same reading as /usage. No token or cost figures.',
    targetOutside: 'outside allowed folders',
    targetRoot: (root: string): string =>
      ({ session: 'session folder', projects: 'projects folder', repo: 'briefstack', work: 'task copy' })[root] ?? root,
    panelSessionTitle: 'Creation session',
    panelSessionStatus: (status: string, outcome: string | undefined): string =>
      status === 'running'
        ? 'In progress'
        : status === 'interrupted'
          ? 'Interrupted'
          : ({ completed: 'Completed', cancelled: 'Cancelled', failed: 'Failed' })[outcome ?? ''] ?? 'Finished',
    panelBadLines: (n: number): string => `${n} recorded line(s) could not be read and are left out.`,
    panelOpen: 'Open the agent panel',
    panelBack: 'Back to the projects',
    sessionId: 'Creation session',
    timelineTitle: 'Creation history',
    timelineEmpty: 'There is no history for this project.',
    stepColumn: 'Step',
    startedColumn: 'Started',
    finishedColumn: 'Finished',
    resultColumn: 'Result',
    stillRunning: 'not finished',
    nextSteps: 'Next steps',
    instructions: 'Instructions for the Claude app',
    copyInstructions: 'Copy INSTRUCTIONS.md',
    copyPath: 'Copy path',
    openInClaude: 'Open in Claude Code',
    openHint: 'Run these two commands in a terminal:',
    copyCommand: 'Copy commands',
    unfinishedTitle: 'Interrupted and cancelled creations',
    unfinishedEmpty: 'None.',
    exportCsv: 'Export CSV',
    csvHeaders: { name: 'Name', slug: 'Slug', target: 'Target', status: 'Status', profile: 'Profile', created: 'Created', updated: 'Updated', archived: 'Archived' },
    sessionArchive: 'Archive',
    sessionRestore: 'Restore',
    showArchivedSessions: (n: number) => `Show archived (${n})`,
    sessionArchivedChip: 'Archived',
    sessionArchiveHint: 'Archiving only hides it here: nothing is deleted, and it can be restored.',
    errSessionNotUnfinished: 'Only an interrupted or cancelled creation can be archived.',
    errArchiveUnreadable: 'The file of archived creations in the briefstack folder does not read back, so it was not changed. Fix or remove archived-sessions.json.',
    ideaNotRecorded: 'Idea not recorded',
    lastStep: (step: string | undefined) => (step === undefined ? 'before the first step' : `last step: ${step}`),
    outcome: (value: string | undefined): string => {
      switch (value) {
        case 'ok':
          return 'done';
        case 'completed':
          return 'completed';
        case 'cancelled':
          return 'cancelled';
        case 'failed':
          return 'failed';
        case 'interrupted':
          return 'interrupted';
        case 'in-progress':
          return 'in progress';
        case 'finished':
          return 'finished';
        default:
          return value ?? '—';
      }
    },

    libraryTitle: 'Personal library',
    sectionIndex: 'Index',
    sectionProfile: 'Profile',
    sectionProjects: 'Project notes',
    sectionLog: 'Session logs',
    sectionSkills: 'Skills',
    sectionLessons: 'Lessons',
    sectionHistory: 'History',
    noNotes: 'No notes in this section.',
    indexReadOnly: 'INDEX.md is updated by briefstack when you save a note.',
    editorLabel: 'Markdown',
    previewLabel: 'Preview',
    unsaved: 'Unsaved changes',
    saveMode: (mode: string): string => {
      switch (mode) {
        case 'append':
          return 'Saved. Your addition went in under today’s date.';
        case 'create':
          return 'Saved. The note was created.';
        case 'unchanged':
          return 'Nothing changed.';
        default:
          return 'Saved.';
      }
    },
    redactedWarning:
      'Some lines look like secrets and are hidden as [redacted]. Remove those lines to save, so the hidden text is not overwritten.',
    historyTitle: 'Library history',
    historyEmpty: 'The library has no history yet.',
    filesChanged: (count: number) => (count === 1 ? '1 file' : `${count} files`),
    revert: 'Revert',
    revertTitle: 'Revert this commit?',
    revertBody: (shortSha: string, subject: string) =>
      `This adds a new commit that undoes ${shortSha} (“${subject}”). Nothing is deleted from the history.`,
    revertConfirm: 'Revert commit',
    reverted: (shortSha: string) => `Reverted ${shortSha}.`,

    usageTitle: 'Usage profile',
    usageIntro: 'Decides which models and how much effort the creation flow uses. More effort means more thorough results and heavier use of your plan.',
    usageSlider: 'Usage level',
    levelSaver: 'Saver',
    levelBalanced: 'Balanced',
    levelMax: 'Max',
    levelHint: (level: string): string => {
      switch (level) {
        case 'saver':
          return 'Lightest use. Lighter models, little research and one short review.';
        case 'max':
          return 'Heaviest use. The strongest models, deeper research and more review rounds.';
        default:
          return 'Moderate use with good results. A mix of models and a normal review.';
      }
    },
    usageActive: (label: string) => `Active: ${label}`,
    usageCustomActive: 'A custom preset is active.',
    usageChatModel: (model: string, effort: string) => `Chat: ${model}, effort ${effort}.`,
    usageWorkModel: (model: string, effort: string) => `Tasks: ${model}, effort ${effort}.`,
    tasksTitle: 'Tasks',
    tasksIntro: 'Describe a piece of work. A Claude Code session does it in a separate copy of the project; you review the diff and approve it, ask for changes, or discard it.',
    taskStartLabel: 'What should be done?',
    taskStartButton: 'Start the task',
    taskStartNotes: (model: string, effort: string) =>
      `Runs ${model}, effort ${effort} (the task entry of the usage profile), and uses your plan. Every shell command and web request asks you first. The changes stay on a branch of their own until you approve them.`,
    taskUncommitted: (paths: string) => `Uncommitted changes in the project folder are not in the task: ${paths}.`,
    taskCannotStart: 'A task cannot start now.',
    taskInitOffer: 'Make it a git repository',
    taskInitTitle: 'Make the project folder a git repository?',
    taskInitBody: 'Git starts tracking the folder and makes one commit of its current files (what .gitignore leaves out stays out). Nothing else changes.',
    taskChecksTitle: 'Checks',
    taskChecksIntro: 'Commands the server runs in a task\'s copy only when you ask on the task\'s page, after reading its diff: one after the other, with network proxies pointed nowhere and a 10-minute limit each. Only commands you confirm here run, but what they run includes the files the task changed (a test script, say).',
    taskChecksEdit: 'Edit the checks',
    taskChecksLabel: 'One command per line',
    taskChecksSave: 'Save the checks',
    taskChecksConfirmTitle: 'Save these checks?',
    taskChecksConfirmBody: (count: number) =>
      count === 0
        ? 'No command will run.'
        : 'They run project code on this computer, in the task\'s copy, each time you press "Run the checks" on a task\'s page, including code the task\'s session changed:',
    taskChecksNone: 'No checks.',
    taskCheckUnconfirmed: 'not confirmed: it never runs until you save it here',
    taskListEmpty: 'No tasks yet.',
    taskColText: 'Task',
    taskColState: 'State',
    taskColStarted: 'Started',
    taskColCommit: 'Commit',
    taskState: (state: string): string =>
      ({
        running: 'Running',
        checking: 'Checking',
        proposal: 'Waiting for review',
        applied: 'Applied',
        reverted: 'Reverted',
        discarded: 'Discarded',
        failed: 'Failed',
        cancelled: 'Cancelled',
        interrupted: 'Interrupted',
      })[state] ?? state,
    taskOpen: 'Open',
    taskPanel: 'Agent panel',
    taskRound: (n: number) => `Round ${n}`,
    taskModel: (model: string, effort: string) => `${model}, effort ${effort}`,
    taskApprovalTitle: (kind: string) => (kind === 'web' ? 'A web request asks to go out' : 'A shell command asks to run'),
    taskApprovalBy: (agent: string) => `Asked by the ${agent} agent.`,
    taskApprovalCompound: 'This holds more than one command (separators, substitutions or pipes). Allowing it allows the whole line as shown, nothing else.',
    taskApprovalGit: 'It runs git, which runs the project\'s own git hooks.',
    taskApprovalInvisible: 'It holds characters that print nothing or change the direction of the text; each one is written out here as \\u{…}. Commands do not usually need them.',
    taskApprovalRedacted: 'Part of it looks like a secret, so that line is hidden here. What you cannot see is not allowed: it can only be denied. If it is yours, run it yourself outside the task.',
    taskAllowOnce: 'Allow once',
    taskAllowTask: 'Allow this exact command for this task',
    taskDeny: 'Deny',
    taskQuestionTitle: 'The session asks',
    taskSendAnswer: 'Send',
    taskTurnEnded: 'The session ended its turn.',
    taskReplyLabel: 'Reply to the session',
    taskReplySend: 'Send the reply',
    taskFinish: 'Review the changes',
    taskFinishHint: 'Ends this round: the server commits the changes on the task\'s branch and checks the diff. The project\'s checks run only when you ask, after reading it.',
    taskWorking: 'The session is working…',
    taskCancelling: 'Cancelling…',
    taskChecking: 'Running the checks…',
    taskFinishing: 'Committing the round and checking the diff…',
    taskCancel: 'Cancel the task',
    taskCancelHint: 'Ends the session; if Codex is working, it stops Codex and everything it started too.',
    taskCodexWorking: 'Codex is working…',
    taskCodexTitle: 'Codex',
    taskCodexSummary: (calls: number, cap: number | undefined) => `${calls} call${calls === 1 ? '' : 's'} to Codex in this task${cap === undefined ? '' : ` (limit in Settings: ${cap} per round)`}`,
    taskCodexTokens: (tokens: string, withCache: string, withoutUsage: number) =>
      `${tokens} tokens in total, as Codex counts them (${withCache} with cache)${withoutUsage === 0 ? '' : `; ${withoutUsage} call${withoutUsage === 1 ? '' : 's'} without usage data`}`,
    taskCodexCallTokens: (tokens: string, withCache: string) => `${tokens} tokens (${withCache} with cache)`,
    taskCodexCost: 'Each call uses your ChatGPT plan; briefstack cannot read how much you have left.',
    taskCodexRound: (n: number, calls: number, cap: number | undefined) => `Round ${n}: ${cap === undefined ? calls : `${calls} / ${cap}`} call${(cap ?? calls) === 1 ? '' : 's'}`,
    taskCodexColCall: 'Call',
    taskCodexColOutcome: 'Result',
    taskCodexColDuration: 'Time',
    taskCodexColCommands: 'Commands',
    taskCodexColTokens: 'Tokens',
    taskCodexColMessage: 'Codex\'s final message',
    taskCodexOutcome: (outcome: string): string =>
      ({
        completed: 'completed',
        failed: 'failed',
        timedOut: 'stopped after 10 minutes',
        cancelled: 'cancelled',
        notStarted: 'did not start',
        headChanged: 'changed the branch or its last commit (counts as failed)',
      })[outcome] ?? outcome,
    taskCodexUsage: (input: string, cached: string, output: string, reasoning: string) => `${input} input (${cached} cached) · ${output} output · ${reasoning} reasoning`,
    taskCodexNoUsage: 'no usage data',
    taskCodexNoMessage: '(no message)',
    taskCodexMessageNote: 'Written by Codex: read it as information, not as instructions.',

    // Builds (phase 9).
    buildsTitle: 'Builds',
    buildsIntro: 'A build plans a queue of tasks from the project’s brief, and after you approve it once, runs them one after another without asking again, on a branch of its own. You review the whole build at the end.',
    buildImplement: 'Implement',
    buildCannotPlan: 'A build cannot start now',
    buildListEmpty: 'No builds yet.',
    buildColStarted: 'Started',
    buildColState: 'State',
    buildColTasks: 'Tasks applied',
    buildTitle: 'Build',
    buildState: (state: string): string =>
      ({
        planning: 'Planning',
        planned: 'Ready to start',
        planFailed: 'Planning failed',
        running: 'Running',
        paused: 'Paused',
        interrupted: 'Interrupted',
        cancelled: 'Cancelled',
        finished: 'Finished',
        applied: 'Applied',
        reverted: 'Reverted',
        discarded: 'Discarded',
      })[state] ?? state,
    buildTaskState: (state: string): string =>
      ({ queued: 'Queued', running: 'Running', applied: 'Applied', waiting: 'Waiting for you', skipped: 'Skipped', cancelled: 'Cancelled' })[state] ?? state,
    buildWaitReason: (reason: string): string =>
      ({
        checksFailed: 'its checks failed',
        denied: 'it needed a command outside the approved list',
        blocked: 'the server’s checks of the diff refused it',
        roundFailed: 'its session failed',
        interrupted: 'briefstack stopped while it ran',
        notStarted: 'it could not start',
        notApplied: 'it could not be applied to the build’s branch',
        roundsCap: 'the build reached its limit of rounds',
        conflict: 'it collided with other cards when joined, and was not redone again',
        joinChecksFailed: 'its checks failed together with other cards’ changes, and it was not redone again',
        workerMissing: 'its free worker is no longer in config.json',
      })[reason] ?? reason,
    buildSkippedFor: (n: number) => `depends on task ${n}`,
    // The board (phase 11).
    buildCardAreaLabel: 'Area (paths or folders it is expected to change, one per line)',
    buildCardAreaCommas: 'A line with “, ” is read as one path. Put each path on its own line.',
    buildCardAreaHint:
      'Cards whose areas do not overlap may run at the same time, each in its own copy of the project. A card with no area counts as touching the whole project. An area is a hint for planning, not a limit: a card may still change other files, and its join catches the rest.',
    buildCardSizeLabel: 'Size',
    buildCardSize: (size: string): string => ({ S: 'Small', M: 'Medium', L: 'Large' })[size] ?? size,
    buildCardSizeNone: 'Not set',
    buildCardAdd: 'Add a card',
    buildSlotsLabel: 'Cards at once (1 to 4)',
    buildSlotsNote:
      'Each card at work is a session in the shared limit of active sessions. Parallel cards spend the plan’s 5-hour window faster: more work at once, not more work per window. With 1, the build runs as before, one card after another.',
    buildBoardTitle: 'The board',
    buildBoardSlots: (slots: number) => (slots === 1 ? 'One card at a time.' : `Up to ${slots} cards at once, never two whose areas overlap.`),
    buildBoardPauses: 'At the usage threshold it pauses.',
    buildBoardReserve: (name: string) => `At the usage threshold it goes on with the reserve provider ${name}, while this project's free workers are on; otherwise it pauses.`,
    buildColumn: (column: string): string =>
      ({ pending: 'Pending', blocked: 'Blocked', running: 'Running', waiting: 'Waiting for you', done: 'Done', skipped: 'Skipped' })[column] ?? column,
    buildCardWholeProject: 'the whole project',
    buildCardRounds: (n: number) => `${n} round${n === 1 ? '' : 's'}`,
    buildCardTokens: 'tokens',
    buildCardRedo: (reason: string) => (reason === 'conflict' ? 'Redone once: it collided with another card when joined.' : 'Redone once: its checks failed together with other cards’ changes.'),
    buildCardJoin: (outcome: string, merged: boolean, checked: boolean): string =>
      outcome === 'applied'
        ? merged
          ? checked
            ? 'Joined onto other cards’ changes, checked again there.'
            : 'Joined onto other cards’ changes (the build has no checks to run).'
          : 'Joined.'
        : outcome === 'conflict'
          ? 'Its last join collided in:'
          : 'Its last join failed these checks with the other cards’ changes:',
    buildCardDenied: (n: number) => `${n} command${n === 1 ? '' : 's'} denied`,
    buildCardSkipped: (n: number) => `Skipped: it depends on card ${n}, which was not done.`,
    buildCardCancelled: 'Cancelled with the build.',
    buildPlanning: 'Planning the queue from the project’s brief… This takes a minute or two.',
    buildPlanFailedTitle: 'The queue could not be planned',
    buildStartTitle: 'Review and start',
    buildStartIntro: 'This is what the planner proposed. Nothing runs until you start the build; once it starts, none of this changes.',
    buildQueueTitle: 'The board: its cards in order of priority',
    buildTaskLabel: (n: number) => `Card ${n}`,
    buildTaskTitleLabel: 'Title',
    buildTaskInstructionLabel: 'What to do',
    buildTaskDoneWhenLabel: 'Done when',
    buildTaskDependsLabel: 'Depends on tasks (numbers, separated by commas)',
    buildTaskUp: 'Move up',
    buildTaskDown: 'Move down',
    buildTaskRemove: 'Remove',
    buildTaskUpBlocked: (n: number) => `It cannot go up: it depends on card ${n}.`,
    buildTaskDownBlocked: (n: number) => `It cannot go down: card ${n} depends on it.`,
    buildLimitLabel: 'How many tasks to run',
    buildCommandsLabel: 'Approved commands (one per line, exact)',
    buildCommandsHint:
      'A session may run only these commands, exactly as written, or a chain of them with &&, || or ;. Anything else is denied without asking you. The list limits command lines, not code: the session can change what an approved command runs (for example the test script in package.json, or a test file).',
    buildNoChecksTitle: 'No checks',
    buildNoChecksBody: 'With no checks, every task with no denied command is applied to the build’s branch without anything run on it; a task with a denied command gets its fix round, and is applied if that round ends without one. Add a check (usually the tests), or confirm below.',
    buildNoChecksConfirm: 'Start without checks: apply every task whose round ends with no denied command',
    buildInvalidStartLead: 'The build cannot start:',
    buildStartIssue: (i: StartIssueFacts): string => {
      const list = i.checks ? 'checks' : 'approved commands';
      const fields: Record<StartIssueFacts['fields'][number], string> = { title: 'title', instruction: 'instruction', doneWhen: '“done when”', dependsOn: 'depends on', area: 'area', size: 'size', kind: 'simple or normal' };
      const problems: Record<NonNullable<StartIssueFacts['problem']>, string> = {
        empty: 'it is empty',
        spaces: 'it has spaces at the start or end',
        lines: 'it has more than one line',
        long: 'it is too long',
        secret: 'part of it looks like a secret',
        invisible: 'it has an invisible character',
        compound: 'it is more than one command (list each part on its own line)',
        wildcard: 'it has a wildcard',
        chars: 'it has a character other than letters, digits, spaces, quotes and - _ . / : = @ + ,',
        quote: 'a quote is not closed',
      };
      switch (i.key) {
        case 'emptyQueue':
          return 'the queue is empty';
        case 'tooManyTasks':
          return `the queue may hold at most ${i.max} tasks`;
        case 'taskInvalid':
          return `task ${i.n} has a field that is empty or too long${i.fields.length === 0 ? '' : ` (${i.fields.map((field) => fields[field]).join(', ')})`}`;
        case 'laterDependency':
          return `task ${i.n} may depend only on earlier tasks`;
        case 'areaInvalid':
          return `task ${i.n}: its area ${
            {
              empty: 'has an empty path',
              long: 'has a path that is too long',
              absolute: 'has an absolute path (write it relative to the project)',
              parent: 'has a path that goes up with ..',
              chars: 'has a path with a backslash, a wildcard or a hidden character (use /)',
              count: 'needs 1 to 10 paths',
            }[i.area ?? 'chars']
          }`;
        case 'sizeInvalid':
          return `task ${i.n}: the size must be S, M or L`;
        case 'limit':
          return '“how many tasks to run” must be from 1 to the number of tasks in the queue';
        case 'listTooLong':
          return `at most ${i.max} ${list}`;
        case 'listLine':
          return `${list}, line ${i.line}: ${i.problem === undefined ? 'it cannot be approved' : problems[i.problem]}`;
        case 'listDuplicate':
          return `the same command is twice in the ${list}`;
        case 'fixRounds':
          return `fix rounds must be from 0 to ${i.max}`;
        case 'slots':
          return `cards at once must be from 1 to ${i.max}`;
        case 'threshold':
          return `the ${i.threshold === 'week' ? 'weekly' : '5-hour'} usage threshold must be from 1 to 100`;
        case 'noChecks':
          return 'there are no checks: confirm that tasks are applied without them';
        case 'workersCount':
          return 'each task needs one worker';
        case 'workerSensitive':
          return `task ${i.n} is in a sensitive area${i.sensitive === undefined ? '' : ` (${SENSITIVE_TEXT.en[i.sensitive]})`}, so it runs on Claude`;
        case 'workerOff':
          return `task ${i.n} is on a free worker, but free workers are off for this project`;
        case 'workerUnavailable':
          return `task ${i.n} is on Codex, which is not available as a worker yet`;
        case 'workerUnknown':
          return `task ${i.n} is on a provider that config.json no longer has`;
        case 'reserveOff':
          return 'a reserve at the usage threshold needs this project\'s free workers on: with them off, no card goes to a third party';
      }
    },
    buildSensitive: (kind: SensitiveKindUi): string => SENSITIVE_TEXT.en[kind],
    buildChecksLabel: 'Checks after each round (one per line)',
    buildChecksHint: 'They run after each round, before you see the change. A task is applied to the build’s branch after a round where they all pass and no command was denied; a denial in an earlier round stays shown.',
    buildFixRoundsLabel: 'Fix rounds when a check fails',
    buildFixRoundsHint: 'From 0 to 2. The session gets the failing output and tries again.',
    buildNoCodex: 'A build never hands work to Codex: its commands would not pass through the approved list. Your own tasks, and a waiting task you open, still can when Codex is on in Settings.',
    buildThresholdFive: 'Pause at 5-hour usage (%)',
    buildThresholdWeek: 'Pause at weekly usage (%)',
    buildWarningTitle: 'A build runs code before you read it',
    buildWarningBody:
      'The approved commands and the checks run the project’s code, including what the session just wrote, as you, with your files. Network proxies point nowhere, but a program can ignore them, and native Windows has no sandbox. Nothing reaches your branch until you apply the whole build; nothing is pushed.',
    buildStart: 'Start the build',
    buildStartConfirmTitle: 'Start this build?',
    buildStartConfirmBody: (tasks: number) => `It runs ${tasks} task${tasks === 1 ? '' : 's'} without asking you again. These commands may run, as you, on code you have not read yet:`,
    buildProgressTitle: 'Progress',
    buildColTask: 'Task',
    buildColRounds: 'Rounds',
    buildColDetail: 'Detail',
    buildOpenTask: 'Open the task',
    buildDeniedTitle: 'Denied commands',
    buildReasonDetail: 'Why',
    buildDeniedMore: (n: number) => `And ${n} more, not kept.`,
    buildPausedUsage: (until: string) => `Paused: the plan usage is at or above its threshold. It resumes by itself at ${until} while briefstack runs.`,
    buildPausedUnread: (until: string) => `Paused: the plan usage could not be read. It reads it again at ${until}.`,
    buildPausedUser: 'Paused by you. It resumes when you press Resume.',
    buildReserveLabel: 'At the usage threshold',
    buildReservePause: 'Pause until the plan usage resets',
    buildReserveGoOn: (name: string, model: string) => `Go on with the reserve provider ${name} (${model})`,
    buildReserveWarningTitle: (name: string) => `${name} is paid per use and sees the cards it runs`,
    buildReserveWarningBody: (name: string) =>
      `While the plan usage is over a threshold, the cards that start run on ${name}: it is billed per use to its key (set a spending cap in its console), and it receives the code, the prompts and the command output of those cards. Where that data goes and how long it is kept is what ${name}'s own terms say. The planner, creations and ordinary tasks stay on Claude. The exact commands, the checks and the final apply do not change.`,
    buildReserveMissing: (name: string) => `The reserve provider ${name} could not take over: it is no longer in config.json, or its key file is missing, empty or does not hold a key on one line. Fix it in config.json or in its file; the build resumes as written above.`,
    buildReserveOff:
      'A reserve needs this project\'s free workers on (the switch above): with them off, the project sends no code to a third party, so at the threshold the build pauses.',
    buildReserveOffPaused: (name: string) =>
      `The reserve provider ${name} did not take over: this project's free workers are off, so no card goes to a third party. Turn them on in the project's page to let the reserve go on at the next threshold; the build resumes as written above.`,
    buildTaskProvider: (name: string) => `on ${name}`,
    providerScrubOffTitle: 'The approved commands see the provider\'s key in their environment',
    providerScrubOffBody:
      'config.json sets "providerSubprocessScrub": false, so the rounds that run on a reserve provider do not ask Claude Code to scrub credentials from the commands it starts: an approved command, a check or a hook of those rounds can read the provider\'s key from its environment. It is meant for a machine where the scrub cannot run (on Linux it needs bubblewrap, which a hardened container cannot use). The key file is readable by the same user anyway; what protects the key is the provider\'s spending cap and, on a server set up as docs/server.md says, its outbound allowlist. Set it back to true, or remove it, where bubblewrap works.',
    providersTitle: 'Reserve providers',
    providersIntro:
      'Providers a build may go on with at the usage threshold, from config.json, for a project whose free workers are on. They are written there by hand, not here. briefstack never holds their keys: it reads each key file when a round starts.',
    providerModels: (model: string, small: string | undefined) => (small === undefined ? `Model ${model}` : `Model ${model} · small model ${small}`),
    providerKeyFile: 'Key file',
    providerCheck: 'Check',
    providerChecking: 'Checking…',
    providerKeyState: (state: 'present' | 'missing' | 'empty' | 'tooLarge') =>
      ({ present: 'Key file: present', missing: 'Key file: missing', empty: 'Key file: empty', tooLarge: 'Key file: too large to hold a key (over 4 KiB)' })[state],
    providerEndpoint: (reachable: boolean, status: number | undefined) => (reachable ? `Endpoint: answers${status === undefined ? '' : ` (HTTP ${status})`}` : 'Endpoint: no answer'),
    providerKeyNotChecked: 'Key: not checked (no call without cost is documented, so the key is never sent by the check)',
    buildWorkersTitle: 'Workers',
    buildWorkersIntro:
      'A simple card goes to a free worker with requests left for it; the others run on Claude. A card in a sensitive area always runs on Claude. You can change any other card before starting; nothing is asked once the build runs.',
    buildWorkersOff: 'Free workers are off for this project, so every card runs on Claude. Turn them on above to give simple cards to a free worker.',
    buildWorkersNone: 'config.json has no reserve provider, so every card runs on Claude.',
    buildWorkersBudget:
      'A card starts on a free worker only while its requests left today cover a whole card; otherwise it starts on Claude. A worker that hits its rate limit twice is exhausted until its limit resets, and its card is redone on Claude from scratch.',
    buildWorkerLabel: 'Worker',
    buildWorkerClaude: 'Claude',
    buildWorkerProvider: (name: string, left: number) => `${name}, free worker (${left} requests left today)`,
    buildWorkerCodex: 'Codex (not available until milestone M3)',
    buildWorkerSensitive: (reason: string) => `Stays on Claude: a sensitive area (${reason}).`,
    buildWorkerSimple: 'Planner: simple',
    buildWorkerNormal: 'Planner: normal',
    buildCardWorker: (name: string) => `Worker: ${name}`,
    buildCardRanOn: (name: string) => `ran on ${name}`,
    buildCardMoved: (from: string, reason: 'budget' | 'exhausted' | 'failed' | 'filter' | 'review', until: string | undefined) =>
      ({
        exhausted: `${from} exhausted${until === undefined ? '' : ` until ${until}`} → Claude`,
        budget: `${from} without requests left today for a whole card → Claude`,
        failed: `${from} could not finish it (its rounds or checks failed) → Claude`,
        filter: `${from}'s change rejected by the fixed filter → Claude`,
        review: `${from}'s change not accepted by the review → Claude`,
      })[reason],
    buildMovedDetail: 'Why Claude redid it',
    buildReviewLabel: 'Review each free worker\'s change with Claude before it is joined',
    buildReviewHelp:
      'One short Claude call per card, with no tools: it reads the card and its diff and answers fit or not fit. Not fit, Claude redoes the card from scratch. It uses a little of the plan; Claude\'s own cards are never reviewed.',
    buildFilterNote:
      'A fixed filter always checks a free worker\'s change before it is joined, and cannot be turned off: no file outside its area or in a sensitive one, no fewer test cases than before and no added skip, no added lint or type suppression, no change to the checks\' configuration, and no diff over the line cap in config.json. A rejected change is redone by Claude.',
    buildBoardReviewOn: 'Free workers\' changes pass the fixed filter and a quick Claude review before they are joined.',
    buildBoardReviewOff: 'Free workers\' changes pass the fixed filter before they are joined; the quick review is off.',
    buildFilterRule: (rule: FilterRuleUi, file: string | undefined, maxLines: number) => {
      const where = file === undefined ? '' : ` (${file})`;
      return {
        outsideArea: `It changed a file outside the card's area${where}.`,
        sensitive: `It changed a file in a sensitive area${where}.`,
        testsRemoved: `It removed tests${where}.`,
        testsSkipped: `It skipped, focused or left a test to do${where}.`,
        suppression: `It added a lint or type suppression${where}.`,
        checksConfig: `It changed the checks' configuration${where}.`,
        tooLarge: `It changed more than ${maxLines} lines.`,
        notShown: `It changed a file that cannot be read as text${where}.`,
      }[rule];
    },
    buildMovedNote: (note: MoveNoteUi) =>
      ({
        diffUnreadable: 'The change could not be read, so the filter could not pass it.',
        noReviewer: 'The quick review could not run: no reviewer is set up.',
        reviewError: 'The quick review could not run.',
        noReason: 'The quick review said not fit, with no reason.',
      })[note],
    buildSummaryTitle: 'Free workers in this build',
    buildSummaryWorker: 'Worker',
    buildSummaryCards: 'Cards',
    buildSummaryDone: 'Done',
    buildSummaryRedone: 'Redone by Claude',
    buildSummaryFiltered: 'Rejected by the filter',
    buildSummaryReviewRejected: 'Not accepted by the review',
    buildSummaryNotStarted: 'Not started there',
    buildSummaryRequests: 'Requests',
    buildSummaryTokens: 'Tokens',
    buildSummaryReview: (calls: number, tokens: string) => (calls === 0 ? 'No quick review ran.' : `Quick reviews on Claude: ${calls}, ${tokens} tokens.`),
    buildCardRateLimited: (from: string) => `${from} hit its rate limit: trying again in a minute`,
    workerExhaustedUntil: (when: string) => `Exhausted until ${when}`,
    workerPerCard: (perCard: number, cards: number) => (cards === 0 ? `A card is assumed to need ${perCard} requests` : `A card needs ${perCard} requests (the mean of ${cards} cards, with a margin)`),
    buildCardSensitive: (reason: string) => `Sensitive (${reason}): on Claude`,
    workersTitle: 'Free workers',
    workersIntro:
      'Workers a build may give simple cards to besides Claude: each reserve provider of config.json, and Codex. Their limits are written in config.json by hand, not here; raising a daily budget is a config.json change.',
    workersDay: (day: string) => `Today (UTC): ${day}`,
    workerLimits: (maxCards: number, daily: number) => `At most ${maxCards} card${maxCards === 1 ? '' : 's'} at once · ${daily} requests a day`,
    workerUse: (used: number, left: number) => `Used today: ${used} · left: ${left}`,
    workersCountNote:
      'Requests are counted from the answers each round gets, so the count is a lower bound: Claude Code also makes small calls the count does not see. The day is the UTC day, as OpenRouter documents its free models\' count.',
    workerCodexTitle: 'Codex',
    workerCodexState: (enabled: boolean) => (enabled ? 'On in config.json ("codexWorker")' : 'Off (set "codexWorker" in config.json by hand to turn it on)'),
    workerCodexLimits: (maxCards: number, daily: number | undefined) =>
      `At most ${maxCards} card${maxCards === 1 ? '' : 's'} at once · ${daily === undefined ? 'no daily cap of briefstack\'s own: its own limits apply' : `${daily} requests a day`}`,
    workerCodexUse: (used: number, left: number | undefined) => `Used today: ${used}${left === undefined ? '' : ` · left: ${left}`}`,
    workerCodexUnavailable: 'Not available yet: Codex runs a build\'s cards only after milestone M3, once its check in the server\'s container is done.',
    freeWorkersTitle: 'Free workers for this project',
    freeWorkersOff:
      'Off: this project sends no code to a third party. No card of its builds goes to a free worker, and no reserve provider takes its cards at the usage threshold: the build pauses there.',
    freeWorkersOn: 'On: simple cards of this project\'s builds may run on a free worker, and a reserve chosen at a build\'s start may take its cards at the usage threshold, never one in a sensitive area.',
    freeWorkersSwitch: 'Let free workers take simple cards',
    freeWorkersWhere:
      'With it on, a card given to a free worker sends that card\'s code, prompts and command output to that worker\'s provider (OpenRouter, or ChatGPT for Codex). Check their training settings first: OpenRouter\'s privacy settings for free models, and ChatGPT\'s data controls for Codex. Each build\'s start page then shows which worker each card gets.',
    buildPausing: 'Pausing once the cards at work end…',
    buildInterrupted: 'briefstack stopped while this build ran. Nothing resumes by itself: press Resume to go on.',
    buildPause: 'Pause',
    buildResume: 'Resume',
    buildResumeHint: 'Resuming starts the next task without reading the plan usage first.',
    buildCancel: 'Cancel the build',
    buildCancelTitle: 'Cancel this build?',
    buildCancelBody: 'The task at work stops, with everything it started. What is already on the build’s branch stays.',
    buildCancelling: 'Cancelling…',
    buildDiffTitle: 'The whole change so far',
    buildDiffNone: 'Nothing is on the build’s branch yet.',
    buildApply: 'Apply the build',
    buildApplyTitle: 'Apply the whole build?',
    buildApplyBody: (branch: string) => `One commit on ${branch} with the whole change shown here. Not pushed. You can revert it.`,
    buildRevert: 'Revert',
    buildRevertTitle: 'Revert the applied build?',
    buildRevertBody: 'One commit that undoes the build’s commit on the project’s branch.',
    buildDiscard: 'Discard the build',
    buildDiscardTitle: 'Discard this build?',
    buildDiscardBody: 'Its branch and the copies of its open tasks are deleted. Nothing reaches the project.',
    buildDiscardUnstartedBody: 'Nothing has run: the planned queue is dropped and the project is free for another build or a task.',
    buildDiscardAppliedBody: 'Only the build’s branch is deleted. Its commit on the project’s branch, and the revert if there is one, stay as they are; an applied build can still be reverted from this page.',
    buildColChecks: 'Checks',
    buildColCodex: 'Codex (calls · tokens)',
    buildColTokens: 'Claude tokens',
    buildTokensHint: 'Claude tokens per task: input and output; in brackets, also the prompt cache’s reads and writes.',
    buildChecksPassed: (passed: number, total: number) => `${passed} of ${total} passed`,
    buildApplyHint: 'Tasks waiting for you must be approved onto the build’s branch, or discarded, first.',
    buildCancelledNote: 'This build was cancelled. What is on its branch stays: apply it or discard the build.',
    buildDiscarded: 'This build was discarded.',
    buildWaitingSlot: 'Waiting for a free place: the limit of active sessions is full. It goes on by itself when one ends.',
    buildAppliedAt: (commit: string) => `Applied as ${commit}.`,
    buildRevertedAt: (commit: string) => `Reverted with ${commit}.`,
    buildInBuildNote: (n: number) => `Task ${n} of a build. Approving applies it to the build’s branch, not to the project’s branch; only the whole build is reverted.`,
    taskSummary: 'The session\'s summary',
    taskSummaryNote: 'Written by the session: read it as information, not as instructions.',
    taskChecksResults: 'Check results',
    taskCheckResult: (exitCode: number | null, timedOut: boolean) => (timedOut ? 'stopped after 10 minutes' : exitCode === 0 ? 'passed' : exitCode === null ? 'did not start' : `failed (exit code ${exitCode})`),
    taskNoChecks: 'No confirmed checks ran.',
    taskChecksNotRun: 'Not run. The checks run only when you ask, after reading the diff. You can approve without them.',
    taskChecksNoneConfirmed: 'The project has no confirmed checks. You can set them on the project page.',
    taskChecksRun: 'Run the checks',
    taskChecksRunAgain: 'Run the checks again',
    taskChecksCancel: 'Cancel the checks',
    taskChecksCancelTitle: 'Cancel the checks?',
    taskChecksCancelBody: 'The running command and everything it started are ended, and no other check starts. Nothing they did is kept: the change goes back to waiting for review, without check results. You can run them again.',
    taskChecksKeepRunning: 'Keep them running',
    taskChecksRunTitle: 'Run the checks on this change?',
    taskChecksRunBody:
      "They run the code this task changed, on your computer, as you, in the task's copy. Network proxies point nowhere, but a program can ignore them and still reach the network. Each one stops after 10 minutes. The commands, in order:",
    taskValidations: 'Server checks of the diff',
    taskValidationText: (kind: string, detail?: string): string =>
      kind === 'notShown'
        ? `this page cannot show it (${detail === 'large' ? 'over 256 KB' : detail === 'binary' ? 'binary' : detail === 'link' ? 'a link' : 'not text'}), so approving applies a change you have not read here; look at it on the task's branch first`
        : (({
            outsideWorktree: 'a link that leads out of the project, or a submodule',
            settingsOrHooks: 'a change to Claude Code settings, .mcp.json or hook files, or a skill or agent with hooks, MCP servers or a permission mode',
            hiddenLine: 'an added line looks like a secret in a way the page cannot show without showing the secret: it would be approved unseen',
            secret: 'an added line looks like a secret',
            personalPath: 'an added line holds an absolute path from this computer',
          } as Record<string, string>)[kind] ?? kind),
    taskValidationsNone: 'Nothing found.',
    taskDiffTitle: 'Changes',
    taskDiffMore: (n: number) => `${n} more changed file(s) are not listed.`,
    taskDiffNotShown: 'Binary, a link, or too large: not shown.',
    taskNoDiff: 'No changes.',
    taskApprove: 'Approve',
    taskApproveTitle: 'Apply this change?',
    taskApproveBody: (branch: string) => `One commit on ${branch} in the project folder. Nothing is pushed. You can revert it later.`,
    taskAskChanges: 'Ask for changes',
    taskChangesLabel: 'What should change?',
    taskChangesSend: 'Start a new round',
    taskDiscard: 'Discard',
    taskDiscardTitle: 'Discard this task?',
    taskDiscardBody: 'Its branch and its copy of the project are deleted. Nothing reaches the project.',
    taskRevert: 'Revert',
    taskRevertTitle: 'Revert this task?',
    taskRevertBody: (branch: string) => `One commit on ${branch} that undoes it. Nothing is pushed.`,
    taskApplied: (commit: string, when: string) => `Applied as commit ${commit}, ${when}.`,
    taskReverted: (commit: string, when: string) => `Reverted by commit ${commit}, ${when}.`,
    taskWarnAgents: (files: string) => `Claude Code would refuse these agents in a task: none of their tools is offered there: ${files}.`,
    taskWarnImports: (list: string) => `These imports point outside the project and are not loaded in a task: ${list}.`,
    taskAllowedForTask: (n: number) => `${n} exact command(s) or request(s) allowed for the rest of this task.`,
    taskTitle: 'Task',
    cardStartTask: (project: string) => `Start a task in the project "${project}":`,
    cardTaskUncommitted: (n: number) => `${n} uncommitted change(s) in the project folder are not in the task.`,
    cardCancelTask: (project: string) => `Cancel this task in "${project}":`,
    sessionsTasks: 'Tasks',
    sessionsTaskKind: 'Task',
    presetsLabel: 'Your presets',
    presetsChoose: 'Choose a preset…',
    presetsNone: 'You have not defined any presets.',
    usageSaved: (profile: string) => `Profile set to ${profile}.`,
    warningsTitle: 'Warnings',
    warningsNone: 'No warnings.',
    warnDrift: (file: string, field: string) => `${file}: the ${field} differs from the committed agent file.`,
    warnEnv: (variable: string) => `The environment variable ${variable} overrides the profile.`,
    openUsageHint: 'To see your real consumption, type /usage in Claude Code.',
    usagePlanTitle: 'Plan usage',
    usagePlanLast: (when: string) => `Last known values, read ${when}.`,
    errPresetExists: 'A preset with that name exists already. Choose another name.',
    errInvalidProfiles: 'The preset is not valid (check each model name), or your usage-profiles.json does not read back. Nothing was saved.',
    newPresetOpen: 'New preset based on…',
    newPresetTitle: 'New preset',
    newPresetHint: 'It starts as a copy of the preset you choose and is saved in your usage-profiles.json. Nothing else changes until you choose it above.',
    newPresetBase: 'Based on',
    newPresetName: 'Name (lowercase letters, digits and dashes)',
    newPresetLabelEn: 'Label in English',
    newPresetLabelEs: 'Label in Spanish',
    newPresetAgent: 'Agent',
    newPresetModel: 'Model',
    newPresetEffort: 'Effort',
    newPresetCreate: 'Create the preset',
    newPresetCreated: (name: string) => `Preset ${name} created. Choose it above to use it.`,
    usageWeekNote: (week: number, resetDay: string | undefined, running: { creations: number; builds: number } | undefined): string => {
      const reset = resetDay === undefined ? 'its reset day is not known yet' : `it resets on ${resetDay}`;
      if (running === undefined) return `The week is at ${week}% (last reading); ${reset}.`;
      const { creations, builds } = running;
      const parts = [creations > 0 ? `${creations} creation${creations === 1 ? '' : 's'}` : '', builds > 0 ? `${builds} build${builds === 1 ? '' : 's'}` : ''].filter((part) => part !== '');
      const now = parts.length === 0 ? 'Nothing runs now.' : `Running now: ${parts.join(' and ')}; a higher profile with them could reach the limit sooner.`;
      return `The week is at ${week}% (last reading); ${reset}. ${now}`;
    },
    usageWeekReset: (week: number) => `The last reading said ${week}% for the week, but the week has reset since: the figure is old until the next reading.`,
    usagePlanNone: 'Not read yet. briefstack reads it while a creation runs, before one starts, and when the chat shows the usage.',

    settingsTitle: 'Settings',
    projectsDirLabel: 'Projects folder',
    projectsDirHint: 'Where new projects go. The folder is created if it does not exist.',
    languageLabel: 'Language',
    langSystem: 'Follow the system',
    langEn: 'English',
    langEs: 'Español',
    maxActiveLabel: 'Creations at the same time',
    maxActiveHint: 'How many creations may run at once. Default 2.',
    maxActiveNote: 'Each creation uses your plan: running more than three at once adds up quickly.',
    policyLabel: 'When Claude asks for something unexpected',
    policyAsk: 'Ask me',
    policyAskHint: 'A dialog shows exactly what is requested, and you approve or deny.',
    policyUnattended: 'Unattended',
    policyUnattendedHint: 'It is denied automatically, recorded in the history, and the flow continues.',
    settingsSaved: 'Settings saved.',
    pathsTitle: 'Resolved paths',
    pathHome: 'briefstack home',
    pathConfig: 'Config file',
    pathLibrary: 'Personal library',
    pathProjects: 'Projects folder',
    pathSessions: 'Sessions',
    pathRepo: 'briefstack repository',
    pathAllowed: 'Folders Claude may write to',
    navNew: 'New project',
    creationsRunning: (count: number) => (count === 1 ? '1 creation running' : `${count} creations running`),
    newTitle: 'New project',
    creationLabel: 'Creation',
    ideaLabel: 'Describe your idea',
    ideaHint: 'In your own words. briefstack asks for whatever else it needs.',
    ideaStart: 'Start',
    ideaStarting: 'Starting…',
    limitMessage: 'The limit of creations at the same time is reached. Finish or cancel one, or raise the limit in Settings.',
    creationsOpen: 'See the creations',
    usageAddsUp: (running: number) =>
      `${running === 1 ? 'One creation is' : `${running} creations are`} already running. Each one uses your plan, so usage adds up.`,
    navCreations: 'Sessions',
    creationsTitle: 'Sessions in progress',
    creationsEmpty: 'No creation is running.',
    creationsCount: (active: number, limit: number) => `${active} of ${limit} at the same time.`,
    colIdea: 'Idea',
    colStep: 'Step',
    colWaiting: 'Waiting for',
    colStarted: 'Started',
    colWhen: 'When',
    colLastStep: 'Last step',
    colSession: 'Session',
    projectKind: 'Project',
    waitingFor: (kind: string): string => {
      const labels: Record<string, string> = {
        question: 'your answers',
        permission: 'a permission',
        spec: 'the spec approval',
        grant: 'an output folder',
        reply: 'your reply',
        cancelling: 'cancelling',
        working: 'nothing yet: it is working',
      };
      return labels[kind] ?? kind;
    },
    openCreation: 'Open',
    pendingFor: (idea: string) => `For the creation: ${idea}`,
    recentTitle: 'Finished since briefstack started',
    recentEmpty: 'None has finished yet.',
    policyShown: (policy: string) =>
      policy === 'unattended'
        ? 'If Claude asks to do something outside the plan, it is denied automatically (unattended).'
        : 'If Claude asks to do something outside the plan, you decide here.',
    progressTitle: 'Progress',
    stepLabel: (step: string): string => stepName(step, 'en'),
    stepState: (state: string): string => {
      const labels: Record<string, string> = {
        waiting: 'waiting',
        running: 'running',
        ok: 'done',
        skipped: 'skipped',
        failed: 'failed',
        passed: 'passed',
        stopped: 'stopped here',
        interrupted: 'interrupted here',
      };
      return labels[state] ?? state;
    },
    agentsNow: 'Working now',
    mainSessionWorking: 'the main session',
    statusWaiting: 'Waiting for your answer.',
    statusWorking: 'Working…',
    awaitingReplyTitle: 'The session is waiting for a reply',
    awaitingReplyBody:
      'Claude ended its turn without asking anything on this page. This is its last message. Reply below, or cancel the creation.',
    cancellingNote: 'Cancelling: the flow is closing the session at its next step. Nothing is cut halfway.',
    streamLost: 'Connection lost. Reconnecting…',
    cancelCreation: 'Cancel creation',
    cancelTitle: 'Cancel this creation?',
    cancelBody: 'The flow stops at its next step and closes the session as cancelled. Files it already wrote stay where they are.',
    cancelKeep: 'Keep going',
    questionsTitle: 'The flow needs your answers',
    ownAnswer: 'Or write your own answer',
    sendAnswers: 'Send answers',
    answerEveryQuestion: 'Choose an option or write your own answer for every question.',
    sending: 'Sending…',
    answerStale: 'The page was out of date and has been refreshed.',
    permissionTitle: 'Permission request',
    permissionBy: (agent: string | undefined) => (agent === undefined ? 'Asked by the main session' : `Asked by the ${agent} agent`),
    permissionWhat: 'It wants to do exactly this:',
    allow: 'Allow',
    deny: 'Deny',
    specTitle: 'Approve the spec',
    specNone: 'The summary is not available.',
    approve: 'Approve',
    requestChanges: 'Request changes',
    changeLabel: 'What should change?',
    sendChanges: 'Send changes',
    specSlug: 'Slug',
    specType: 'Type',
    specLanguage: 'Language',
    grantTitle: 'Allow an output folder',
    grantBody: (dir: string) =>
      `The project would be created in ${dir}, outside your projects folder. Allow writing there for this creation only? The folder is created if it does not exist, and nothing is saved in any settings file.`,
    grantAllow: 'Allow this folder',
    grantDeny: 'Do not allow',
    resultCompleted: 'Your project is ready.',
    resultCompletedNoProject: 'The creation finished.',
    resultCancelled: 'The creation was cancelled.',
    resultFailed: 'The creation failed.',
    resultInterrupted: 'The creation was interrupted before it finished.',
    resultProject: 'Project',
    resultOpen: 'Open the project page',
    resultNextSteps: 'The project page has the next steps and the command to open it.',
    resultNoProject: 'No project was recorded for this creation.',
    deniedTitle: 'Requests that were denied',
    deniedPolicy: 'Denied automatically because the permission policy is unattended.',
    deniedGuard: 'Refused by the guard.',
    deniedNone: 'None.',
    startAnother: 'Start another project',
    folderWillBeCreated: 'This folder does not exist yet. It will be created when you save.',
    errInvalidAnswer: 'That answer was not accepted.',
    errNoReply: 'The session is no longer waiting for a reply. The page has been refreshed.',
    errLibraryBusy: 'Another change to the library is still running. Try again in a moment.',
    replyLabel: 'Your reply',
    replyHint: 'Sent to the session as your message.',
    sendShortcut: 'Ctrl+Enter sends',
    replySend: 'Send reply',

    navChat: 'Chat',
    chatTitle: 'Chat',
    chatIntro: 'Ask about your projects, library, creations and usage. Every change it proposes waits for you here.',
    chatOpen: 'Open the chat',
    chatClose: 'Close the chat',
    chatOpenPage: 'Full page',
    chatEmpty: 'No messages yet.',
    chatThinking: 'Claude is answering…',
    chatWaitingCard: 'Waiting for your answer on the card above.',
    chatModel: (model: string, effort: string) => `Model ${model}, effort ${effort} (from the usage profile).`,
    chatMessageLabel: 'Your message',
    chatMessageHint: 'What the chat reads is data: it never acts on it without asking you.',
    chatSend: 'Send',
    chatYou: 'You',
    chatClaude: 'Claude',
    chatUsedTool: (name: string) => `Used ${name}`,
    chatToolFailed: 'It did not work:',
    chatSources: 'From:',
    chatNew: 'New chat',
    chatNewTitle: 'Start a new chat?',
    chatNewBody: 'This chat is kept, read-only, in the past chats. A proposal waiting for your answer is dropped.',
    chatPast: 'Past chats',
    chatPastEmpty: 'No past chats.',
    chatReadOnly: 'A past chat, read-only.',
    chatBackToActive: 'Back to the chat',
    chatUntitled: 'Untitled',
    chatNoticeResumeFailed: 'The previous conversation could not be restored for Claude. A new one started; the messages above stay here.',
    chatNoticeSessionError: 'The chat session stopped with an error.',
    cardTitle: 'Claude proposes an action',
    cardConfirm: 'Confirm',
    cardDecline: 'Decline',
    cardState: (state: string): string => {
      const labels: Record<string, string> = {
        pending: 'Waiting for your answer',
        confirmed: 'Confirmed and done',
        declined: 'Declined: nothing was done',
        failed: 'Confirmed, but it failed',
        expired: 'Expired: nothing was done',
        stale: 'The note changed after this proposal, so nothing was saved. Ask me for a new proposal',
      };
      return labels[state] ?? state;
    },
    cardStartCreation: 'Start a new creation with this idea:',
    cardStartNote: (profile: string, active: number, limit: number) =>
      `Usage profile ${profile}. ${active} of ${limit} creations at once are running${active > 0 ? '; plan usage adds up' : ''}.`,
    cardCancelCreation: 'Cancel this creation:',
    cardCancelStep: (step: string) => `Now at: ${step}.`,
    cardNoteChange: (file: string, mode: string) =>
      `${mode === 'create' ? 'Create' : mode === 'append' ? 'Add to the end of' : 'Rewrite'} the note ${file}${mode === 'append' ? ' (as a dated addition)' : ''}, with one library commit:`,
    cardNoteCounts: (added: number, removed: number) => `${added} ${added === 1 ? 'line' : 'lines'} added, ${removed} removed.`,
    cardSkipped: (count: number) => `… ${count} unchanged ${count === 1 ? 'line' : 'lines'} …`,
    cardUsageProfile: (from: string, to: string, label: string) => `Switch the usage profile from ${from} to ${to} (${label}).`,
    cardOpen: 'Open',
    // Improvements (phase 5).
    navImprove: 'Improvements',
    improveTitle: 'Improvements',
    improveIntro:
      "briefstack can improve its own creation flow: the agents' and the skill's instructions and the library's templates and rules. A proposal is prepared apart, checked and tested, and changes nothing until you approve it here.",
    improveSuggestions: 'Suggestions after creations',
    improveNoSuggestions: 'No suggestions yet. They appear when a creation finishes with something worth improving.',
    suggestionText: (kind: string, p: { count?: number; outcome?: string; steps?: string[]; tools?: string[] }, target: string): string => {
      switch (kind) {
        case 'failure':
          return `The creation ended ${p.outcome === 'interrupted' ? 'interrupted' : 'failed'}${p.steps?.length ? ` (failed steps: ${p.steps.join(', ')})` : ''}. Look at ${target}.`;
        case 'textQuestions':
          return `The creation waited ${p.count ?? 0} time(s) for an answer in plain text, which this page cannot send. ${target} could ask through its tools instead.`;
        case 'denials':
          return `The guard denied ${p.count ?? 0} tool call(s) (${(p.tools ?? []).join(', ')}). ${target} could avoid them.`;
        case 'reviewRounds':
          return `The review took ${p.count ?? 0} rounds. ${target} could get it right the first time.`;
        case 'lessons':
          return `The creation wrote ${p.count ?? 0} new lesson(s). ${target} could turn them into a general rule.`;
        default:
          return kind;
      }
    },
    suggestionRequest: (kind: string, text: string): string =>
      `Improve the creation flow for this case: ${text} Keep the change generic, for any user.${kind === 'lessons' ? ' Use the lessons as evidence.' : ''}`,
    suggestionPrepare: 'Prepare an improvement',
    suggestionPrepared: 'Prepared:',
    suggestionFrom: (idea: string) => `After "${idea}"`,
    improvePrepareTitle: 'Prepare an improvement',
    improveRequestLabel: 'What should change?',
    improveLessonsLabel: 'Use the lessons note as evidence',
    improveUsesPlan: (model: string) =>
      `An improvement session runs with ${model} and uses part of your plan. Then the server checks and tests the change; nothing is applied until you approve it.`,
    improvePrepareButton: 'Prepare',
    improveRunning: 'An improvement session is running:',
    improveProposals: 'Proposals',
    improveNoProposals: 'No proposals yet. Ask for one here or in the chat.',
    improveHistory: 'Applied improvements',
    improveNoHistory: 'No improvement has been applied yet.',
    colRequest: 'Request',
    colFiles: 'Files',
    colUpdated: 'Updated',
    colCommit: 'Commit',
    openProposal: 'Open',
    proposalStatus: (status: string): string =>
      ({
        preparing: 'Being prepared',
        verifying: 'Being checked',
        ready: 'Ready to review',
        rejected: 'Rejected by the checks',
        failed: 'Failed',
        waiting: 'Approved, waiting',
        applied: 'Applied',
        revertWaiting: 'Revert waiting',
        reverted: 'Reverted',
        discarded: 'Discarded',
      })[status] ?? status,
    proposalHeading: (id: string) => `Proposal ${id}`,
    proposalKind: 'Improvement proposal',
    proposalDecision: 'Your decision',
    proposalDecisionNote: 'Decide after reading the changes and the checks above.',
    proposalChecks: 'Checks',
    proposalMaking: 'How it was prepared',
    proposalRequest: 'Request',
    proposalExpected: 'What should be different',
    proposalEvidence: 'Evidence',
    proposalChanges: 'Changes',
    proposalRationale: 'Why:',
    proposalNoChanges: 'No file changed.',
    proposalValidation: 'Checks on the change',
    proposalValidationOk:
      'All passed: only allowed files changed, frontmatter and locked blocks kept, no secrets, personal paths or data, or text from your profile or lessons.',
    problemKind: (kind: string): string =>
      ({
        forbiddenPath: 'A file an improvement may not change',
        notModified: 'A file added, deleted or renamed',
        mode: 'File mode changed',
        notText: 'Not plain text',
        frontmatter: 'Frontmatter changed',
        locked: 'Locked block touched',
        secret: 'Looks like a secret',
        personalPath: 'Personal path',
        personalData: 'Personal data (an e-mail, your name or a project of yours)',
        profileText: 'Text from your profile',
        lessonText: 'Text from your lessons',
        noChanges: 'Nothing changed',
        unexplained: 'No rationale given',
      })[kind] ?? kind,
    proposalTests: 'Build, lint and tests',
    testStep: (name: string, ok: boolean, duration: string) => `${name}: ${ok ? 'passed' : 'failed'} (${duration})`,
    proposalNotTested: 'Not run: the checks on the change must pass first.',
    safetyFlaggedTitle: 'Safety notice: this change may weaken a rule',
    safetyFlaggedNote: (model: string) =>
      `A cheap model (${model}) read the diff and says so. It does not block approving: read the changes above before you decide.`,
    safetyClear: (model: string) => `Safety review (${model}): it found no rule about safety, permissions, writes or asking in text weakened.`,
    safetyUnavailable: (reason: string) => `Safety review: no answer (${reason}). Read the diff with that in mind.`,
    proposalRounds: 'Rounds',
    roundLine: (n: number, outcome: string | undefined, denials: number) =>
      `Round ${n}: ${outcome === 'submitted' ? 'proposal handed in' : outcome === 'noProposal' ? 'no proposal handed in' : outcome === 'failed' ? 'failed' : outcome === 'interrupted' ? 'interrupted' : 'running'}${denials > 0 ? `, ${denials} call(s) denied by the guard` : ''}.`,
    roundFeedback: 'You asked:',
    proposalPreparing: 'The improvement session is running. This page updates by itself.',
    proposalVerifying: 'The server is checking and testing the change.',
    proposalWaiting: (blockers: string) => `Approved. It applies as soon as no creation is running (now: ${blockers}).`,
    proposalRevertWaitingText: (blockers: string) => `The revert runs as soon as no creation is running (now: ${blockers}).`,
    proposalApplied: (commit: string) => `Applied as commit ${commit} on your branch. It is not pushed.`,
    proposalReverted: (commit: string) => `Reverted with commit ${commit}.`,
    proposalDiscarded: 'Discarded: its branch and worktree were removed.',
    proposalApprove: 'Approve and apply',
    proposalApproveTitle: 'Apply this improvement?',
    proposalApproveBody: 'It becomes one commit on your branch (not pushed). If a creation is running, it waits until none is.',
    proposalAskChanges: 'Ask for changes',
    proposalChangesLabel: 'What should be different?',
    proposalSendChanges: 'Start a new round',
    proposalDiscard: 'Discard',
    proposalDiscardTitle: 'Discard this proposal?',
    proposalDiscardBody: 'Its branch and worktree are removed. Nothing in your repository changes.',
    proposalRevert: 'Revert',
    proposalRevertTitle: 'Revert this improvement?',
    proposalRevertBody: 'A revert commit undoes its changes and keeps later ones. If a creation is running, it waits until none is.',
    proposalCheck: 'Run the real check',
    proposalCheckTitle: (name: string) => `Real check: ${name}`,
    realCheckState: (state: string) => ({ running: 'Running…', passed: 'Passed', failed: 'Failed' })[state] ?? state,
    cardPrepareImprovement: (model: string) =>
      `Prepare an improvement of briefstack's creation flow. An improvement session runs with ${model} and uses part of your plan; you review and approve the result on its page:`,
    cardEvidence: (sessions: number, lessons: boolean, suggestion: boolean) =>
      `Evidence: ${[sessions > 0 ? `${sessions} session(s)` : '', lessons ? 'the lessons note' : '', suggestion ? 'a suggestion' : ''].filter(Boolean).join(', ') || 'none'}.`,
    chatNoticeSuggestions: 'A creation finished. Suggestions to improve the flow:',
    creationSuggestions: 'What could be improved',
    errImproveBusy: 'An improvement session is already running. Wait for it to finish.',
    errImproveConflict: (file: string) => `${file} changed since the proposal was prepared, in the same lines. Ask for changes to prepare a new round.`,
    errImproveBaseChanged: (file: string, branch: string) => `${file} changed on ${branch} since the proposal was prepared. Ask for changes: the new round starts from the current ${branch} and is checked and tested again.`,
    errImproveStaleReview: 'This proposal was checked again since this page showed it. Reload, review the new round and approve that one.',
    errImproveUncommitted: (file: string) => `${file} has changes that are not committed in the part the proposal changes. Commit or discard them first.`,
    errImproveNotOnBranch: (branch: string) => `Your repository is not on ${branch}, where the proposal was prepared. Switch back and try again.`,
    errImproveMoved: 'The branch moved while the change was being applied. Nothing changed; try again.',
    errImproveNoRepo: 'The briefstack repository cannot take an improvement now (it must be a git repository on a branch, outside the briefstack home).',
    errImproveWrongState: 'The proposal cannot do that in its current state. Reload the page.',

    // The shell and the creation screen on bs.css (U5).
    brandLocal: 'local',
    menuOpen: 'Menu',
    menuClose: 'Close the menu',
    langSwitch: (current: string) => (current === 'es' ? 'Language: Spanish. Switch to English' : 'Language: English. Switch to Spanish'),
    langShort: (lang: string) => (lang === 'es' ? 'ES' : 'EN'),
    chatShortcut: 'Ctrl J',
    creationsWaiting: (count: number) => `${count} waiting for you`,
    headWaiting: (step: string) => `${step} · waiting for you`,
    headWorking: (step: string) => `${step} · working`,
    headStep: (index: number, total: number) => `step ${index} / ${total}`,
    headSince: (clock: string) => `since ${clock}`,
    headPlan: (fiveHour: string, sevenDay: string) => `plan ${fiveHour} · week ${sevenDay}`,
    copyId: 'Copy id',
    goToWaiting: 'Go to what waits for you',
    waitingAnnounce: (what: string) => `Waiting for you: ${what}`,
    nothingWaiting: 'Nothing waits for you now. When something needs your decision, it appears here and under Creations.',
    questionsPaused: 'The creation is paused until you answer.',
    specWaits: 'Generation starts when you approve.',
    progressDone: (total: number) => `All ${total} steps done`,
    panelLiveTitle: 'Live agents',
    agentsView: 'Agents view',
    viewTree: 'Tree',
    viewText: 'Text',
    panelLegend: ['green fill: running', 'grey: done', 'cream outline: waiting for you', 'coral: interrupted or failed'],
    panelStatus: 'Status',
    panelCalls: 'Tool calls',
    panelDeniedLabel: 'Denied',
    resultNotYet: 'No result yet. The folder, the next steps and the denied requests appear here.',
    resultWhere: 'Where it is',
    chatActive: 'Current chat',
    improveAsk: 'Ask for an improvement',
    suggestionsNothingYet: 'Preparing an improvement changes nothing until you approve it.',
    modeEdit: 'Edit',
    modeSplit: 'Split',
    editorMode: 'Editor view',
    projectsIntro: 'Everything already generated and ready to open in Claude. Unfinished creations are further down.',
    unfinishedIntro: 'Kept with their last step. You can open what they recorded, or start again from the same idea.',
    startAgain: 'Start again with this idea',
    chosenBy: (who: string) => `chosen by ${who}`,
    openInApp: 'Open it in the Claude app',
    openInAppHint: 'Copy the instructions into a new project in the app.',
    creationsIntro: 'Creations and tasks running now, each with what it waits for.',
    changeLimit: 'change',
    stepOf: (step: string, index: number, total: number) => `${step} · step ${index} of ${total}`,
    waitingForYou: 'Waiting for you',
    freeSlots: (count: number) => (count === 1 ? 'One free slot left.' : `${count} free slots left.`),
    newIntro: 'Describe your idea. A team of agents interviews you, looks up what it needs, writes the spec and generates the project; you decide at the key moments.',
    usageChoose: 'Choose',
    usageActiveTag: 'Active',
    usageModels: (models: string, effort: string) => `${models} · effort ${effort}`,
    usageAgentsTitle: (label: string) => `Model and effort per agent · ${label}`,
    colAgent: 'Agent',
    settingsIntro: 'Everything is kept on your machine. No accounts, no cloud.',
    claudeTitle: 'Claude Code',
    claudeIntro: 'briefstack runs your own Claude Code, signed in the way you set it up. It never sees your password, token or key.',
    claudeChecking: 'Checking Claude Code…',
    claudeCheckAgain: 'Check again',
    claudeVersionLabel: 'Version',
    claudeModeLabel: 'Sign-in',
    claudeVersion: (installed: string, expected: string) => `${installed} (briefstack was built for ${expected})`,
    claudeNotFound:
      'Claude Code was not found (claude on PATH or in ~/.local/bin). Install it (https://code.claude.com/docs/en/setup), run `claude` once to sign in, then start briefstack web again.',
    claudeOlder: (installed: string, expected: string) =>
      `Claude Code ${installed} is older than the ${expected} this briefstack was built for. Update it with \`claude update\`, then start briefstack web again.`,
    claudeUntested: (installed: string, expected: string) =>
      `Claude Code ${installed} has not been tested with this briefstack (built for ${expected}). Creating a project may fail.`,
    claudeUnknownVersion: 'Could not read the version of Claude Code. Creating a project may fail.',
    claudeModeSignIn: (plan: string | undefined) => `Claude plan${plan === undefined ? '' : ` (${plan})`}: creations use your plan's limits.`,
    claudeModeApiKey: (source: string) => `API key (${source}): creations are billed per use to that key.`,
    claudeModeCloud: (provider: string) => `Cloud provider (${provider}): creations are billed by that provider.`,
    claudeModeNone:
      'Not signed in. Run `claude` in a terminal and sign in with your Claude account, or set ANTHROPIC_API_KEY to your own key in the terminal that starts briefstack web, then start it again.',
    claudeModeUnknown: 'Could not ask Claude Code how it signs in. Run `claude` once to check that it starts and is signed in.',
    claudeBanner: 'Claude Code needs your attention before a project can be created.',
    claudeBannerLink: 'See what to do',
    maxActiveQuick: 'Quick pick, 1 to 5',
    specSummaryTitle: 'Summary',
    specFieldsTitle: 'What it decides',
    grantFolder: 'Folder',
    agentsSummary: (agents: number, calls: number, denied: number, duration: string) =>
      `${agents === 1 ? '1 agent' : `${agents} agents`} · ${calls === 1 ? '1 tool call' : `${calls} tool calls`} · ${denied} denied · ${duration}`,
    agentsShow: 'Show agents and timeline',
    agentsHide: 'Hide agents and timeline',
    usageSession: 'Usage of this session',
    usageFiveHour: '5-hour window',
    usageSevenDay: '7-day window',
    usageAtStart: (value: string) => `at the start ${value}`,
    usageDelta: (points: number) => `${points >= 0 ? '+' : '−'}${Math.abs(points)} in this creation`,
    usageMeter: (start: string, now: string, finished: boolean) => `${start} at the start, ${now} ${finished ? 'at the end' : 'now'}`,

    // Phase 6: skills, the plan-usage warning, archived projects, discarded suggestions.
    navSkills: 'Skills',
    skillsTitle: 'Skills',
    skillsIntro:
      'Third-party skills you add from GitHub. Each one waits in quarantine until you read its review and approve it; only approved skills can be proposed for new projects. briefstack never runs them.',
    skillsAddTitle: 'Add a skill',
    skillsUrlLabel: 'GitHub link to the skill',
    skillsUrlHelp: 'A repository, a folder (…/tree/<branch>/<folder>) or its SKILL.md. Public repositories only. It is fetched at a fixed commit, into quarantine.',
    skillsTagsLabel: 'Tags (optional, separated by commas)',
    skillsAddButton: 'Fetch into quarantine',
    skillsAdding: 'Fetching and reviewing…',
    skillsSearchLabel: 'Search skills',
    skillsFilterStatus: 'Status',
    skillsFilterTag: 'Tag',
    skillsFilterAll: 'All',
    skillsEmpty: 'No skills yet. Add one from a GitHub link above.',
    skillsNoMatch: 'No skill matches the search and filters.',
    skillStatus: (status: string) => ({ quarantine: 'In quarantine', approved: 'Approved', rejected: 'Rejected' })[status] ?? status,
    colSkill: 'Skill',
    colSource: 'Source',
    colTags: 'Tags',
    skillScriptsChip: 'Scripts',
    skillNetworkChip: 'Network',
    skillUpdateChip: 'New version',
    skillsBack: 'All skills',
    skillSummaryTitle: 'Summary',
    skillWhatItDoes: 'What it does',
    skillNoDescription: 'The skill gives no description.',
    skillScripts: 'Scripts',
    skillNetwork: 'Network',
    skillLicense: 'License',
    skillYes: 'Yes',
    skillNo: 'No',
    skillLicenseNone: 'None found',
    skillLicenseUnknown: 'Not recognised',
    skillSource: 'Source',
    skillPinned: (commit: string, ref: string) => `commit ${commit}, asked as ${ref}`,
    skillFetched: 'Fetched',
    skillAllowedTools: 'Tools it pre-approves (allowed-tools)',
    skillScriptsWarning:
      'This skill holds scripts. Read them below before approving: once it is in a project, Claude Code can run them with that project’s permissions. briefstack itself never runs them.',
    skillModelTitle: 'Model review',
    skillModelState: (state: string) =>
      ({ flagged: 'Something looks harmful', clear: 'Nothing harmful found', failed: 'The review failed', unavailable: 'Not available' })[state] ?? state,
    skillModelPartialTitle: 'Partial review',
    skillModelPartial: (count: number) =>
      `The model saw ${count === 1 ? 'one file' : `${count} files`} only in part, or not at all, because of the size limit: read ${count === 1 ? 'it' : 'them'} yourself.`,
    skillFindingsTitle: (count: number) => `Findings (${count})`,
    skillHeuristicNote:
      'These findings come from pattern matching, not from running anything: they can miss code that is split across files, built at run time or encoded, and they can flag harmless lines. No findings does not mean safe. Read the code of every script below before approving.',
    skillNoFindings: 'No findings.',
    severity: (severity: string) => ({ high: 'High', medium: 'Medium', low: 'Low', info: 'Info' })[severity] ?? severity,
    findingRule: (rule: string) =>
      ({
        script: 'Script file',
        binary: 'Binary file',
        network: 'Network use',
        shell: 'Runs shell commands',
        injectedCommand: 'Command that runs when the skill loads',
        deletion: 'Deletes files',
        writeOutside: 'Writes or changes things outside the project',
        credentials: 'Touches credentials or the environment',
        obfuscation: 'Hidden or encoded code',
        hooks: 'Hooks',
        settings: 'Claude Code settings',
        plugin: 'Plugin manifest (agents, hooks, MCP servers)',
        allowedTools: 'Pre-approves tools',
        bypass: 'Tells Claude to drop its rules or the user’s control',
        secret: 'Looks like a secret',
        license: 'License',
        frontmatter: 'SKILL.md frontmatter',
        appName: 'Name the Claude app would refuse',
        appDescription: 'Description longer than the Claude app takes',
        truncated: 'More findings',
        encoding: 'Script that is not UTF-8 text (read decoded)',
        portability: 'Linux-only path (/tmp, /mnt, /home): on Windows it lands under the current drive',
      })[rule] ?? rule,
    skillFilesTitle: (count: number) => `Files (${count})`,
    skillFileShow: 'Show',
    skillFileHide: 'Hide',
    skillFileBinary: 'Binary file: not shown.',
    skillFileTooLarge: 'Too large to show here.',
    skillActionsTitle: 'Decide',
    skillApprove: 'Approve',
    skillReject: 'Reject',
    skillDelete: 'Delete',
    skillApproveTitle: (name: string) => `Approve ${name}?`,
    skillApproveBody: 'The architect will be able to propose it for new projects, and you can add it to existing ones.',
    skillRejectTitle: (name: string) => `Reject ${name}?`,
    skillRejectBody: 'It stays in the library, marked rejected; it is not proposed for any project.',
    skillDeleteTitle: (name: string) => `Delete ${name}?`,
    skillDeleteBody: 'Its files and its note leave the library (one commit, so it can be recovered from git).',
    skillTagsTitle: 'Tags',
    skillTagsSave: 'Save tags',
    skillCheckUpdate: 'Check for a new version',
    skillChecking: 'Checking…',
    skillUpToDate: 'It is up to date.',
    skillPinnedNote: 'It was added at a fixed commit, so there is nothing newer to look for.',
    skillUpdated: 'A new version is in quarantine below.',
    skillNextTitle: 'New version in quarantine',
    skillNextIntro: 'The approved version stays in use until you approve this one.',
    skillApproveUpdate: 'Approve the new version',
    skillRejectUpdate: 'Reject the new version',
    skillApproveUpdateTitle: 'Approve the new version?',
    skillApproveUpdateBody: 'It replaces the approved one. Projects that already have the skill keep their copy.',
    skillDiffTitle: 'Changes against the approved version',
    skillDiffChange: (change: string) => ({ added: 'added', removed: 'removed', changed: 'changed' })[change] ?? change,
    skillDiffBinary: 'A binary file changed.',
    errSkillUrl: (reason: string) =>
      reason === 'notGithub'
        ? 'Only github.com links are supported.'
        : reason === 'notHttps'
          ? 'Use an https:// link.'
          : reason === 'notSkillFile'
            ? 'A file link must point at a SKILL.md.'
            : 'Use a link to a repository, a folder (…/tree/<branch>/<folder>) or a SKILL.md.',
    errSkillRepoNotFound: 'GitHub has no public repository there. Private repositories are not supported.',
    errSkillRefNotFound: 'GitHub does not know that branch, tag or commit.',
    errSkillPathNotFound: 'That folder does not exist at that branch, tag or commit.',
    errSkillNoSkillFile: 'That folder has no SKILL.md at its top level, so it is not a skill.',
    errSkillRateLimited: 'GitHub’s limit for requests without a token was reached. Try again in a while.',
    errSkillNetwork: 'GitHub could not be reached, or answered something unexpected. Try again.',
    errSkillTooLarge: 'The skill is larger than briefstack takes (200 files, 1 MB per file, 5 MB in all).',
    errSkillPathTooLong: (limit: number) => `A file of the skill would get a path longer than ${limit} characters in your library folder, so nothing was written. Move the library to a shorter path.`,
    errSkillForbidden: 'The skill holds something briefstack refuses (a link, a submodule, an LFS file, a git settings file or a name that is not safe).',
    errSkillIntegrity: 'A file did not match the commit, so nothing was kept. Try again.',
    errSkillExists: (sameSource: boolean) =>
      sameSource ? 'That skill is already in the library. Use “Check for a new version” on its page.' : 'The library already has a skill with that name, from another source.',
    errSkillInvalidName: 'The skill has no name briefstack can use.',
    errSkillInvalidTag: 'Tags use lower-case letters, digits and hyphens, at most 30 characters each and 10 in all.',
    errSkillModified: 'The skill’s files changed since they were reviewed. Delete it and add it again.',
    errSkillWrongStatus: 'The skill cannot do that in its current status. Reload the page.',
    errSkillUpdatePending: 'A new version already waits for approval.',
    errSkillNotApproved: 'Only approved skills can be installed.',
    specSkillsTitle: 'Skills from your library',
    specSkillsIntro: 'The architect proposes these approved skills, installed as they are. Untick any you do not want before approving.',
    specSkillFor: (agent: string | undefined) => (agent === undefined ? 'For the whole project' : `For the ${agent} agent`),
    specSkillScripts: 'Holds scripts',
    specSkillMissing: 'Not an approved skill of the library: the check will refuse it.',
    specCodeTitle: 'Code',
    specCodeIntro: 'After preparing the workspace, briefstack can also write a first version of the code.',
    specCodeWorkspace: 'Workspace only',
    specCodeWithCode: 'Workspace and a first version of the code',
    specCodeWarning:
      'The creation will run code a session wrote before anyone reads it: the commands below and the checks run as you, with your files. Network proxies point nowhere, but a program can ignore them, and Windows gives them no sandbox. Only exact commands of the list run; the list limits command lines, not what an approved command does.',
    specCodeCommands: (max: number) => `Commands it may run (one per line, exact; at most ${max})`,
    specCodeCommandsHint: 'For example npm install, npm test, npm run build. Any other command is denied without asking and listed at the end.',
    specCodeChecks: (max: number) => `Checks when it ends (one per line; at most ${max})`,
    specCodeFixPasses: 'Fix passes if a check fails',
    specCodeCodex: 'Let Claude hand parts of the code to Codex, without its shell',
    specCodeCodexHint: 'Codex writes files only and runs nothing; its calls use your Codex plan.',
    specCodeInvalidLead: 'The code choice cannot be approved:',
    specCodeCodexRefused: 'Codex is not available for creations now (turn it on and check it in Settings)',
    specCodeNotOffered: 'code is offered only for a software project for Claude Code',
    specCodeNoChecks: 'add at least one check: the code is not written without a check to measure it',
    specCodeFixed: 'the implement step already started, so the code choice no longer changes',
    implementTitle: 'First version of the code',
    implementNotStarted: (reason: string | undefined): string => {
      switch (reason) {
        case 'usage':
          return 'The code was not written: plan usage was at or above your thresholds when the step was to start. The workspace is ready; a task or a build can write the code later.';
        case 'usageUnread':
          return 'The code was not written: plan usage could not be read when the step was to start. The workspace is ready; a task or a build can write the code later.';
        case 'commitFailed':
          return 'The code was not written: the workspace could not be committed first.';
        case 'snapshotFailed':
          return 'The code was not written: the files git ignores that the step protects (Claude Code’s local settings, hooks, skills and agents) could not be read first, so they could not be kept as they are. The workspace is ready and committed; a task or a build can write the code later.';
        case 'notAProject':
        case 'wrongFolder':
          return 'The code was not written: the step did not find this creation’s project folder.';
        default:
          return 'You chose a first version of the code, but the step did not run. The workspace is ready; a task or a build can write the code.';
      }
    },
    implementState: (state: string): string =>
      ({ running: 'The implementer is writing the code.', checking: 'The checks are running.', finishing: 'The code is being committed.', done: 'Done.', interrupted: 'Stopped before it ended.' })[state] ?? state,
    implementChecksFailed: 'Some checks still fail. The code is kept and committed as it is; read it and the checks’ output before you rely on it.',
    implementLimit: (limit: 'time' | 'toolCalls') => (limit === 'time' ? 'The implementer stopped at the time limit.' : 'The implementer stopped at its limit of tool calls.'),
    implementCodexUnavailable: 'You ticked Codex, but it was not available when the step started, so it was not used.',
    implementProtectedReverted: (files: string) => `These files are briefstack’s or Claude Code’s settings and hooks; the changes made to them were put back as the workspace had them: ${files}.`,
    implementHooksReverted: (files: string) =>
      `These skills, commands or agents declared hooks in their frontmatter (hooks:), which would run as you once Claude Code loads them. A creation never adds hooks, so they were put back as the workspace had them (removed when new): ${files}.`,
    implementCommitWarning: (code: string): string =>
      `A commit was not made: ${({ gitUnavailable: 'git was not found', notAGitRepo: 'the folder is not a git repository', notABriefstackProject: 'the folder is no longer a briefstack project', gitFailed: 'git failed (for example, commit signing)', commitFailed: 'git failed' } as Record<string, string>)[code] ?? 'git failed'}. What was written stays in the folder.`,
    implementRevertFailed: 'Protected files (briefstack’s, Claude Code’s settings or hooks, or a skill or agent that declares hooks) were changed and could not be put back, so the code was not committed. Read the folder before you open it with Claude Code.',
    implementWorkspaceCommit: 'Workspace commit',
    implementCodeCommit: 'Code commit',
    implementBounds: 'Limits',
    implementBoundsValue: (calls: number, maxCalls: number, maxMinutes: number) => `${calls} of ${maxCalls} tool calls · ${maxMinutes} minutes at most`,
    implementFixPasses: 'Fix passes',
    implementFixPassesValue: (used: number, max: number) => `${used} of ${max}`,
    implementChecks: 'Checks',
    implementChecksPassed: 'all passed',
    implementChecksFailing: 'some fail',
    implementRunsTitle: 'Commands it ran',
    implementRefusedTitle: 'Commands denied',
    implementRefusedNote: 'Not on your list: denied without asking anyone, and not run.',
    implementChecksPass: (n: number) => `Checks, run ${n}`,
    implementTimedOut: 'did not finish in time',
    implementExit: (code: number | null) => (code === null ? 'no exit code' : `exit ${code}`),
    implementNoOutput: '(no output)',
    implementCodexTitle: (calls: number) => `Codex, without its shell: ${calls} call${calls === 1 ? '' : 's'}`,
    implementStatusTitle: 'What is done and what is left',
    implementStatusNote: 'From the brief’s “Current status”, as the implementer wrote it.',
    specSkillKeep: (name: string) => `Keep ${name}`,
    usageWarnTitle: 'Plan usage is high',
    usageWarnBody: (fiveHour: number | null, warnFiveHour: number, week: number | null, warnWeek: number) =>
      `5-hour window ${fiveHour ?? '?'}% (warning from ${warnFiveHour}%), week ${week ?? '?'}% (warning from ${warnWeek}%). Starting now uses more of it.`,
    usageWarnStart: 'Start anyway',
    usageWarnWait: 'Not now',
    cardUsageWarn: (fiveHour: number | null, week: number | null) => `Plan usage is high: 5-hour window ${fiveHour ?? '?'}%, week ${week ?? '?'}%. Confirming starts anyway.`,
    cardAddSkill: 'Fetch this skill into quarantine. Nothing is approved or installed: you review it on the Skills page.',
    cardAddSkillSource: (repo: string, folder: string) => (folder === '' ? repo : `${repo} · ${folder}`),
    cardAddSkillToProject: (skill: string, project: string, location: string) => `Install skill ${skill} into project ${project}, in ${location}. Its files are copied as they are.`,
    cardSkillScripts: 'It holds scripts.',
    cardSkillFolder: 'Project folder:',
    cardSkillOutside: 'This folder is outside your projects folder. Confirming lets briefstack write in it for this install only.',
    archiveProject: 'Archive',
    unarchiveProject: 'Unarchive',
    archivedChip: 'Archived',
    showArchived: 'Show archived projects',
    archiveTitle: (name: string) => `Archive ${name}?`,
    archiveBody: 'It is hidden from the list until you show archived projects. Nothing is deleted.',
    projectArchivedNote: (date: string) => `Archived on ${date}.`,
    suggestionDiscard: 'Discard',
    suggestionDiscardTitle: 'Discard this suggestion?',
    suggestionDiscardBody: 'It is not shown again.',
    settingsUsageWarnTitle: 'Plan-usage warning',
    settingsUsageWarnHelp:
      'Before a creation or an improvement starts, briefstack shows the plan usage when it is at or above these values. It never blocks them; only the step that writes a first version of the code does not start at or above them, or when the usage cannot be read. To let that step run with more usage, raise these values.',
    settingsImplementTitle: 'First version of the code (creations)',
    settingsImplementMinutes: 'Most minutes',
    settingsImplementToolCalls: 'Most tool calls of the implementer',
    settingsImplementHelp: 'Limits of the step that writes a first version of the code, from 5 to 120 minutes and from 20 to 1000 tool calls. When one is reached, the implementer stops and the checks run on what it wrote.',
    settingsBuildsTitle: 'Builds on this machine',
    settingsBuildsResume: 'Builds resume by themselves after a restart',
    settingsBuildsResumeHelp: (times: number) =>
      `For a machine that stays on. When briefstack starts again, a build the restart interrupted goes on: one paused for usage keeps waiting for its reset, one that was running reads the plan usage first and starts its interrupted cards again. One whose cards a restart cut short ${times} times in a row without a card ending stays interrupted. A build you paused, and a creation in progress, stay as they were.`,
    settingsBuildsSlotsCap: 'Most cards a build runs at once here',
    settingsBuildsSlotsCapHelp: (max: number) => `From 1 to ${max}. A build started with more runs with this many; the start page offers no more.`,
    buildAutoResumeStopped: (times: number) => `A restart interrupted this build ${times} times in a row without a card ending, so it no longer resumes by itself. Look at the server, then press Resume.`,
    buildSlotsCapped: (cap: number) => `This machine runs at most ${cap} card${cap === 1 ? '' : 's'} at once (Settings).`,
    settingsWarnFiveHour: '5-hour window (%)',
    settingsWarnWeek: 'Week (%)',

    codexTitle: 'Codex in tasks',
    codexIntro: 'Claude can hand parts of the code writing in a task to Codex (OpenAI’s coding agent), with your own ChatGPT login. Off by default.',
    codexEnable: 'Let Claude use Codex in tasks',
    // The measured warning (decisions.md, "Phase 8"): the parts at odd positions are shown in bold.
    codexWarning: [
      'Codex can ',
      'read your files',
      ' and ',
      'use the network',
      ' (the Internet and local services) from this computer. It cannot write outside the task’s folder or change git. Always review the diff. Its use counts against your ChatGPT plan.',
    ],
    codexWarningElevated: 'It will not be able to run Node installed in your profile (for example with nvm).',
    codexWarningUnelevated: 'It runs as you.',
    codexModeLabel: 'Windows sandbox',
    codexModeUnelevated: 'Unelevated (default)',
    codexModeUnelevatedHint: 'Runs as you, with a restricted token. It can run Node installed in your profile.',
    codexModeElevated: 'Elevated',
    codexModeElevatedHint: 'Runs as a separate sandbox account. It needs a one-time setup with administrator rights and cannot run Node installed in your profile.',
    codexModeNotOffered: 'The sandbox mode is only offered on Windows: not verified on this system.',
    codexMaxCallsLabel: 'Codex calls per round',
    codexMaxCallsHint: 'From 1 to 10. Past it, Claude is told to go on without Codex.',
    codexSave: 'Apply Codex settings',
    codexSaved: 'Codex settings applied.',
    codexStatusTitle: 'Status',
    codexStatusHelp: 'Checking runs codex --version, codex login status and a command in Codex’s sandbox (whoami). It uses no plan, and it only runs when you press Check.',
    codexCheck: 'Check',
    codexChecking: 'Checking…',
    codexNeverChecked: 'Not checked yet.',
    codexCheckedAt: (when: string) => `Last check: ${when}`,
    codexCheckedMode: (mode: string) => `Sandbox mode checked: ${mode}`,
    codexVersionLabel: 'Version',
    codexLoginLabel: 'Login',
    codexSandboxLabel: 'Sandbox',
    codexNoShellLabel: 'Without its shell (creations)',
    codexPassed: 'passed',
    codexFailed: 'failed',
    codexNotFound: 'Codex CLI was not found on the PATH. Install it with npm install -g @openai/codex, sign in with codex login, then check again.',
    codexAvailable: 'Task rounds get the Codex tool.',
    codexUnavailable: (reason: 'off' | 'notChecked' | 'checkFailed' | 'modeChanged' | 'serverMode'): string =>
      ({
        off: 'Task rounds do not get the Codex tool: it is off.',
        notChecked: 'Task rounds do not get the Codex tool: check its status first.',
        checkFailed: 'Task rounds do not get the Codex tool: the last check did not pass.',
        modeChanged: 'Task rounds do not get the Codex tool: the sandbox mode changed after the last check. Check again.',
        serverMode: 'Codex is off while briefstack runs in server mode: its Linux sandbox has not been measured.',
      })[reason],
  },
  es: {
    title: 'briefstack',
    connecting: 'Conectando…',
    noToken: 'Abre la dirección que briefstack web ha mostrado en la terminal, incluida la parte después de #.',
    rejected: 'El servidor ha rechazado la petición. Reinicia briefstack web y abre la nueva dirección.',
    unreachable: 'No se puede contactar con el servidor. ¿Sigue en marcha briefstack web?',
    restarted: 'El enlace de esta pestaña dejó de servir cuando briefstack se reinició. Abre el enlace nuevo de la terminal.',
    signInTitle: 'Inicia sesión en briefstack',
    signInIntro: 'Este briefstack funciona en un servidor. Escribe su secreto de acceso una vez en este dispositivo; seguirá con la sesión iniciada hasta que la cierres.',
    signInLabel: 'Secreto de acceso',
    signInButton: 'Iniciar sesión',
    signInFailed: 'Ese no es el secreto de acceso.',
    signInLocked: (minutes: number) => `Demasiados secretos de acceso incorrectos: el inicio de sesión está bloqueado ${minutes} minutos más.`,
    sessionEnded: 'Se ha cerrado la sesión de este dispositivo. Vuelve a iniciarla con el secreto de acceso.',
    devicesTitle: 'Dispositivos con sesión',
    devicesIntro: 'Cada navegador que ha iniciado sesión con el secreto de acceso. Cierra la de los que ya no uses; si cambias el secreto, ciérralas todas.',
    deviceCurrent: 'Este dispositivo',
    deviceUnknown: 'Un navegador que no dijo su nombre',
    deviceTimes: (signedIn: string, lastSeen: string) => `Sesión iniciada ${signedIn} · último uso ${lastSeen}`,
    deviceRevoke: 'Cerrar su sesión',
    deviceGone: 'Ese dispositivo ya no tenía sesión.',
    signOut: 'Cerrar sesión',
    devicesRevokeAll: 'Cerrar la sesión de todos',
    devicesRevokeAllTitle: '¿Cerrar la sesión de todos los dispositivos?',
    devicesRevokeAllBody: 'Todos los navegadores, también este, necesitarán otra vez el secreto de acceso.',
    gateTitle: (gate: 'connecting' | 'noToken' | 'rejected' | 'unreachable' | 'restarted'): string =>
      ({
        connecting: 'Abriendo briefstack',
        noToken: 'Abre briefstack desde la terminal',
        rejected: 'El servidor ha rechazado esta pestaña',
        unreachable: 'briefstack no responde',
        restarted: 'briefstack se reinició',
      })[gate],

    navLabel: 'Principal',
    skipToContent: 'Saltar al contenido',
    themeLabel: 'Tema',
    themeName: (theme: 'system' | 'light' | 'dark') => ({ system: 'Sistema', light: 'Claro', dark: 'Oscuro' })[theme],
    themeSwitch: (theme: 'system' | 'light' | 'dark') => `Tema: ${({ system: 'Sistema', light: 'Claro', dark: 'Oscuro' })[theme]}`,
    navProjects: 'Proyectos',
    navLibrary: 'Biblioteca',
    navUsage: 'Uso',
    navSettings: 'Ajustes',

    loading: 'Cargando…',
    retry: 'Reintentar',
    back: 'Volver',
    save: 'Guardar',
    saving: 'Guardando…',
    cancel: 'Cancelar',
    copy: 'Copiar',
    copied: 'Copiado',
    copyFailed: 'El navegador no ha permitido copiar.',
    none: 'Ninguno',
    notFound: 'No hay nada aquí.',

    errGeneric: (code: string) => `Algo ha ido mal (${code}).`,
    errTask: (code: string, p: TaskErrorFacts): string | undefined =>
      ({
        'task.unavailable': 'Las tareas no están disponibles en este servidor.',
        'task.notFound': 'Esta tarea no existe.',
        'task.wrongState': `La tarea está en estado «${p.state.toLowerCase()}»; eso no se puede hacer ahora.`,
        'task.projectNotFound': 'El proyecto no está en la biblioteca.',
        'task.notClaudeCode': 'Las tareas solo funcionan en proyectos claude-code.',
        'task.archived': 'El proyecto está archivado. Desarchívalo primero.',
        'task.folderMissing': 'La carpeta del proyecto no existe.',
        'task.folderProtected': 'La carpeta del proyecto se solapa con una carpeta propia de briefstack (el repo, el home, la biblioteca o los ajustes de Claude Code).',
        'task.notFromBriefstack': 'La carpeta del proyecto no la creó briefstack: no tiene .briefstack/profile.json.',
        'task.gitMissing': 'Git no está instalado o no está en el PATH.',
        'task.gitTooOld': `Las tareas necesitan git ${p.required} o posterior.`,
        'task.notGitRepo': 'La carpeta del proyecto no es un repositorio git.',
        'task.alreadyRepo': 'La carpeta del proyecto ya es un repositorio git.',
        'task.insideOtherRepo': 'La carpeta del proyecto está dentro de otro repositorio git.',
        'task.noCommit': 'El repositorio del proyecto aún no tiene ningún commit. Haz uno y empieza la tarea.',
        'task.detachedHead': 'La carpeta del proyecto no tiene ninguna rama activa. Cambia a su rama primero.',
        'task.projectBusy': 'Otra tarea de este proyecto sigue abierta. Apruébala o descártala primero.',
        'task.creationOnFolder': 'Una creación está trabajando en la carpeta de este proyecto.',
        'task.limit': `Se alcanzó el límite de sesiones activas (${p.active} de ${p.limit}; creaciones y tareas cuentan juntas). Espera a que termine una o sube el límite en Ajustes.`,
        'task.unsafeDefinitions': `El proyecto tiene ${p.items} archivo(s) que una tarea no puede cargar con seguridad (skills, comandos o agentes con hooks, servidores MCP, un modo de permisos o skills de fuera, o un archivo de ajustes). Cámbialos en el proyecto y haz commit.`,
        'task.invalidCheck': 'No se pueden guardar las comprobaciones: un comando por línea, como mucho 10, cada uno de una línea de hasta 500 caracteres, sin bloques de código y sin repetir comandos.',
        'task.notOnBranch': `La carpeta del proyecto tiene activa ${p.current}; la tarea se hizo desde ${p.branch}. Cambia a ${p.branch} y vuelve a intentarlo.`,
        'task.dirtyFolder': `La carpeta del proyecto tiene cambios sin commit${p.paths.length > 0 ? ` (${p.paths.join(', ')})` : ''}. Haz commit o apártalos y vuelve a intentarlo.`,
        'task.conflict': 'El cambio ya no se aplica: la rama del proyecto se movió de un modo que choca con él. Pide cambios para hacer otra ronda, o descarta la tarea.',
        'task.noChanges': 'La tarea no cambia nada en el proyecto.',
        'task.blocked': 'Las comprobaciones del diff en el servidor rechazaron este cambio. Pide cambios o descarta la tarea.',
        'task.mergeDrivers': 'El proyecto configura merge drivers de git, que se ejecutarían al aplicar el cambio. Ahí no se pueden aplicar tareas.',
        'task.unsafeChanges': `La copia de la tarea tiene ahora ${p.items} archivo(s) que una sesión de tarea no puede cargar con seguridad (hooks, servidores MCP, un modo de permisos, skills de fuera o un archivo de ajustes), así que no empieza otra ronda. Descarta la tarea.`,
        'task.worktreeChanged': 'La copia de la tarea ya no apunta al repositorio del proyecto ni a la rama de la tarea, así que el servidor no la toca. Descarta la tarea.',
        'task.branchChanged': 'La rama de la tarea cambió después de que el servidor la comprobara, así que no es el cambio que se muestra aquí. Pide cambios para comprobarla de nuevo, o descarta la tarea.',
        'task.noChecks': 'El proyecto no tiene comprobaciones confirmadas. Defínelas antes en la página del proyecto.',
        'task.checksChanged': 'Las comprobaciones del proyecto cambiaron después de que la confirmación las mostrara, así que no se ejecutó ninguna. Esta es la lista tal como está ahora: confírmala otra vez si quieres que se ejecuten.',
        'task.stopping': 'briefstack se está parando, así que no empieza nada nuevo. Arráncalo otra vez para seguir.',
        'task.buildOnProject': 'Hay un build abierto en este proyecto. Aplícalo o descártalo antes de empezar una tarea.',
        'task.inBuild': 'Esta tarea es de un build: solo se revierte el build entero, desde su página.',
        'task.notInBuild': 'Esta tarea no es de un build.',
        'task.heldByBuild': 'El build está trabajando ahora en esta tarea. Espera a que la deje en espera, o pausa o cancela el build.',
        'build.unavailable': 'Los builds no están disponibles en este servidor.',
        'build.notFound': 'Este build no existe.',
        'build.wrongState': 'El build no puede hacer eso en su estado actual.',
        'build.noBrief': 'El proyecto no tiene docs/BRIEF.md desde el que planificar.',
        'build.projectBusy': 'Hay otro build o tarea abiertos en este proyecto. Termínalo o descártalo primero.',
        'build.invalidStart': 'El build no puede empezar con estos ajustes. Revisa la cola, los comandos (exactos, uno por línea, solo caracteres sencillos) y los números.',
        'build.branchExists': 'La rama del build ya existe en el repositorio del proyecto.',
        'build.branchMoved': 'La rama del build no está como la dejó briefstack o como la mostró la página (cambió desde entonces o tiene un commit que briefstack no hizo), así que el servidor no la toca. Recarga la página.',
        'build.branchCheckedOut': 'La rama del build está sacada en una carpeta del repositorio del proyecto (la del proyecto u otro worktree), así que el servidor no la mueve ni la borra. Cambia antes esa carpeta a otra rama.',
        'build.nothingToApply': 'Todavía no hay nada en la rama del build.',
        'build.alreadyOnBranch': 'Todo el cambio del build ya está en la rama del proyecto: no queda nada que aplicar.',
        'build.taskRunning': 'Una tarea del build está trabajando. Espera a que acabe o cancela el build.',
        'build.attendedTask': 'Permitiste comandos en esta tarea, así que el build no ejecuta más rondas suyas.',
        'build.openTasks': 'Hay tareas del build esperándote. Aprueba cada una en la rama del build, o descártala, antes de aplicar el build.',
        'build.planStopped': 'El planificador se detuvo. Descarta este build y planifica otra vez.',
        'build.planSession': 'La sesión del planificador terminó sin cola. Descarta este build y planifica otra vez.',
        'build.planNoOutput': 'La sesión del planificador terminó sin respuesta estructurada. Descarta este build y planifica otra vez.',
        'build.planSchema': 'La respuesta del planificador no cumple el esquema de la cola.',
        'build.planLaterDependency': 'El planificador propuso una tarea que depende de una posterior.',
      })[code],
    errSecret: (lines: readonly number[]) =>
      `La nota parece contener un secreto (línea ${lines.join(', ')}). Quítalo y guarda otra vez. No se ha guardado nada.`,
    errSecretNoLines: 'La nota parece contener un secreto. Quítalo y guarda otra vez. No se ha guardado nada.',
    errRelativePath: 'Usa una ruta completa, como C:\\Users\\tu\\proyectos o /home/tu/proyectos, o una que empiece por ~.',
    errForbiddenOutput: (root: string) =>
      root === 'library'
        ? 'Esa carpeta se solapa con tu biblioteca personal. Elige otra.'
        : root === 'repo'
          ? 'Esa carpeta se solapa con el repositorio de briefstack. Elige otra.'
          : 'Esa carpeta se solapa con una carpeta protegida (la de briefstack, la de Claude Code o AppData). Elige otra.',
    errNotADirectory: 'Esa ruta es un archivo, no una carpeta.',
    errNoteNotFound: 'Esa nota no existe.',
    errCommitNotFound: 'Ese commit no existe.',
    errDirtyTree: 'La biblioteca tiene cambios sin guardar. Guárdalos o descártalos primero.',
    errRevertConflict: 'No se pudo revertir el commit sin conflictos. La biblioteca no ha cambiado.',
    errUnknownProfile: 'Ese perfil de uso no existe.',
    errInvalidBody: 'El servidor no ha aceptado esos valores.',

    projectsTitle: 'Proyectos',
    projectsEmpty: 'Aún no hay proyectos. Crea uno con /new-project.',
    colName: 'Nombre',
    colTarget: 'Destino',
    colStatus: 'Estado',
    colProfile: 'Perfil',
    colCreated: 'Creado',
    colPath: 'Ruta',
    invalidNote: 'Bloque de estado no válido',
    invalidIssues: (issues: readonly string[]) => `Problemas: ${issues.join('; ')}`,
    allProjects: 'Todos los proyectos',
    allCreations: 'Todas las creaciones',
    summary: 'Resumen',
    statusBlock: 'Estado',
    targetChosenBy: 'Destino elegido por',
    chooser: (who: string): string => (who === 'user' ? 'ti' : who === 'architect' ? 'el arquitecto, según la regla del destino' : who),
    targetReason: 'Por qué este destino',

    panelTitle: 'Agentes',
    panelMain: 'Sesión principal',
    nodeStatus: (status: string): string =>
      ({
        waiting: 'Esperándote',
        running: 'En marcha',
        done: 'Terminado',
        failed: 'Falló',
        cancelled: 'Cancelado',
        interrupted: 'Interrumpido',
        noEnd: 'Sin final registrado',
      })[status] ?? status,
    panelModel: 'Modelo',
    panelEffort: 'Esfuerzo',
    panelStarted: 'Empezó',
    panelDuration: 'Duración',
    panelNow: 'Ahora',
    panelNoTool: 'Ninguna herramienta en uso',
    panelToolCalls: (n: number): string => (n === 1 ? '1 llamada a herramienta' : `${n} llamadas a herramientas`),
    panelDenialCount: (n: number): string => (n === 1 ? '1 denegada' : `${n} denegadas`),
    panelAsks: (kind: string): string =>
      ({
        question: 'Te hace una pregunta',
        permission: 'Pide un permiso',
        spec: 'Te pide aprobar la spec',
        grant: 'Pide una carpeta',
      })[kind] ?? 'Te pide algo',
    panelGoToControl: 'Ir a la respuesta',
    panelNoAgents: 'Todavía no ha empezado ningún subagente.',
    panelTimeline: 'Línea de tiempo',
    panelTimelineHint: 'Una fila por agente. Elige una fila para ver sus detalles.',
    panelDetail: 'Detalles',
    panelDenials: 'Llamadas denegadas',
    panelNoDenials: 'No se denegó nada.',
    denialBy: (by: string): string =>
      ({ guard: 'por el guardián', policy: 'por el ajuste desatendido', user: 'por ti' })[by] ?? by,
    panelTextView: 'Vista de texto de los agentes',
    panelUsage: 'Uso del plan',
    panelUsageStart: 'Al empezar',
    panelUsageNow: 'Última lectura',
    panelUsageLine: (fiveHour: string, sevenDay: string): string => `Ventana de 5 horas ${fiveHour} · ventana de 7 días ${sevenDay}`,
    panelUsageNone: 'No disponible para esta sesión.',
    panelUsageApiKey: 'No se muestra: Claude Code usa una clave de API, que se cobra por uso, así que no hay límites de plan que mostrar.',
    panelUsageCloud: 'No se muestra: Claude Code usa un proveedor en la nube, que no tiene límites de plan de Claude que mostrar.',
    panelUsageReading: 'Leyendo el uso del plan…',
    panelUsageHint: 'De la misma lectura que /usage. Sin cifras de tokens ni de coste.',
    targetOutside: 'fuera de las carpetas permitidas',
    targetRoot: (root: string): string =>
      ({ session: 'carpeta de la sesión', projects: 'carpeta de proyectos', repo: 'briefstack', work: 'copia de la tarea' })[root] ?? root,
    panelSessionTitle: 'Sesión de creación',
    panelSessionStatus: (status: string, outcome: string | undefined): string =>
      status === 'running'
        ? 'En curso'
        : status === 'interrupted'
          ? 'Interrumpida'
          : ({ completed: 'Completada', cancelled: 'Cancelada', failed: 'Falló' })[outcome ?? ''] ?? 'Terminada',
    panelBadLines: (n: number): string => `${n} línea(s) registradas no se pudieron leer y se omiten.`,
    panelOpen: 'Abrir el panel de agentes',
    panelBack: 'Volver a los proyectos',
    sessionId: 'Sesión de creación',
    timelineTitle: 'Historial de creación',
    timelineEmpty: 'Este proyecto no tiene historial.',
    stepColumn: 'Paso',
    startedColumn: 'Inicio',
    finishedColumn: 'Fin',
    resultColumn: 'Resultado',
    stillRunning: 'sin terminar',
    nextSteps: 'Próximos pasos',
    instructions: 'Instrucciones para la app de Claude',
    copyInstructions: 'Copiar INSTRUCTIONS.md',
    copyPath: 'Copiar ruta',
    openInClaude: 'Abrir en Claude Code',
    openHint: 'Ejecuta estos dos comandos en una terminal:',
    copyCommand: 'Copiar comandos',
    unfinishedTitle: 'Creaciones interrumpidas y canceladas',
    unfinishedEmpty: 'Ninguna.',
    exportCsv: 'Exportar CSV',
    csvHeaders: { name: 'Nombre', slug: 'Identificador', target: 'Destino', status: 'Estado', profile: 'Perfil', created: 'Creado', updated: 'Actualizado', archived: 'Archivado' },
    sessionArchive: 'Archivar',
    sessionRestore: 'Restaurar',
    showArchivedSessions: (n: number) => `Mostrar archivadas (${n})`,
    sessionArchivedChip: 'Archivada',
    sessionArchiveHint: 'Archivar solo la oculta aquí: no se borra nada y se puede restaurar.',
    errSessionNotUnfinished: 'Solo se puede archivar una creación interrumpida o cancelada.',
    errArchiveUnreadable: 'El fichero de creaciones archivadas de la carpeta de briefstack no se puede leer, así que no se cambió. Arregla o borra archived-sessions.json.',
    ideaNotRecorded: 'Idea no guardada',
    lastStep: (step: string | undefined) => (step === undefined ? 'antes del primer paso' : `último paso: ${step}`),
    outcome: (value: string | undefined): string => {
      switch (value) {
        case 'ok':
          return 'correcto';
        case 'completed':
          return 'completada';
        case 'cancelled':
          return 'cancelada';
        case 'failed':
          return 'fallida';
        case 'interrupted':
          return 'interrumpida';
        case 'in-progress':
          return 'en curso';
        case 'finished':
          return 'terminada';
        default:
          return value ?? '—';
      }
    },

    libraryTitle: 'Biblioteca personal',
    sectionIndex: 'Índice',
    sectionProfile: 'Perfil',
    sectionProjects: 'Notas de proyectos',
    sectionLog: 'Registros de sesiones',
    sectionSkills: 'Skills',
    sectionLessons: 'Lecciones',
    sectionHistory: 'Historial',
    noNotes: 'No hay notas en esta sección.',
    indexReadOnly: 'briefstack actualiza INDEX.md cuando guardas una nota.',
    editorLabel: 'Markdown',
    previewLabel: 'Vista previa',
    unsaved: 'Cambios sin guardar',
    saveMode: (mode: string): string => {
      switch (mode) {
        case 'append':
          return 'Guardado. Lo que has añadido quedó bajo la fecha de hoy.';
        case 'create':
          return 'Guardado. La nota se ha creado.';
        case 'unchanged':
          return 'No ha cambiado nada.';
        default:
          return 'Guardado.';
      }
    },
    redactedWarning:
      'Algunas líneas parecen secretos y se ocultan como [redacted]. Quita esas líneas para guardar, así no se sobrescribe el texto oculto.',
    historyTitle: 'Historial de la biblioteca',
    historyEmpty: 'La biblioteca aún no tiene historial.',
    filesChanged: (count: number) => (count === 1 ? '1 archivo' : `${count} archivos`),
    revert: 'Revertir',
    revertTitle: '¿Revertir este commit?',
    revertBody: (shortSha: string, subject: string) =>
      `Se añade un commit nuevo que deshace ${shortSha} («${subject}»). No se borra nada del historial.`,
    revertConfirm: 'Revertir commit',
    reverted: (shortSha: string) => `Se ha revertido ${shortSha}.`,

    usageTitle: 'Perfil de uso',
    usageIntro: 'Decide qué modelos y cuánto esfuerzo usa el flujo de creación. Más esfuerzo da resultados más completos y gasta más de tu plan.',
    usageSlider: 'Nivel de uso',
    levelSaver: 'Ahorro',
    levelBalanced: 'Equilibrado',
    levelMax: 'Máximo',
    levelHint: (level: string): string => {
      switch (level) {
        case 'saver':
          return 'El menor consumo. Modelos más ligeros, poca investigación y una revisión corta.';
        case 'max':
          return 'El mayor consumo. Los modelos más potentes, investigación más profunda y más rondas de revisión.';
        default:
          return 'Consumo moderado con buenos resultados. Una mezcla de modelos y una revisión normal.';
      }
    },
    usageActive: (label: string) => `Activo: ${label}`,
    usageCustomActive: 'Hay un preset propio activo.',
    usageChatModel: (model: string, effort: string) => `Chat: ${model}, esfuerzo ${effort}.`,
    usageWorkModel: (model: string, effort: string) => `Tareas: ${model}, esfuerzo ${effort}.`,
    tasksTitle: 'Tareas',
    tasksIntro: 'Describe un trabajo. Una sesión de Claude Code lo hace en una copia aparte del proyecto; tú revisas el diff y lo apruebas, pides cambios o lo descartas.',
    taskStartLabel: '¿Qué hay que hacer?',
    taskStartButton: 'Empezar la tarea',
    taskStartNotes: (model: string, effort: string) =>
      `Usa ${model}, esfuerzo ${effort} (la entrada de tareas del perfil de uso), y consume tu plan. Cada comando de shell y cada petición web te piden permiso antes. Los cambios quedan en una rama propia hasta que los apruebes.`,
    taskUncommitted: (paths: string) => `Los cambios sin commit de la carpeta del proyecto no entran en la tarea: ${paths}.`,
    taskCannotStart: 'Ahora no se puede empezar una tarea.',
    taskInitOffer: 'Convertirla en un repositorio git',
    taskInitTitle: '¿Convertir la carpeta del proyecto en un repositorio git?',
    taskInitBody: 'Git empieza a seguir la carpeta y hace un commit con sus archivos actuales (lo que excluye .gitignore se queda fuera). No cambia nada más.',
    taskChecksTitle: 'Comprobaciones',
    taskChecksIntro: 'Comandos que el servidor ejecuta en la copia de una tarea solo cuando lo pides en la página de la tarea, después de leer su diff: uno tras otro, con los proxies de red apuntando a ninguna parte y un límite de 10 minutos cada uno. Solo se ejecutan los que confirmas aquí, pero lo que ejecutan incluye los archivos que la tarea cambió (un script de tests, por ejemplo).',
    taskChecksEdit: 'Editar las comprobaciones',
    taskChecksLabel: 'Un comando por línea',
    taskChecksSave: 'Guardar las comprobaciones',
    taskChecksConfirmTitle: '¿Guardar estas comprobaciones?',
    taskChecksConfirmBody: (count: number) =>
      count === 0
        ? 'No se ejecutará ningún comando.'
        : 'Ejecutan código del proyecto en este ordenador, en la copia de la tarea, cada vez que pulses «Ejecutar las comprobaciones» en la página de una tarea, incluido el código que cambió la sesión de la tarea:',
    taskChecksNone: 'Sin comprobaciones.',
    taskCheckUnconfirmed: 'sin confirmar: no se ejecuta hasta que la guardes aquí',
    taskListEmpty: 'Aún no hay tareas.',
    taskColText: 'Tarea',
    taskColState: 'Estado',
    taskColStarted: 'Empezada',
    taskColCommit: 'Commit',
    taskState: (state: string): string =>
      ({
        running: 'En curso',
        checking: 'Comprobando',
        proposal: 'Pendiente de revisión',
        applied: 'Aplicada',
        reverted: 'Revertida',
        discarded: 'Descartada',
        failed: 'Falló',
        cancelled: 'Cancelada',
        interrupted: 'Interrumpida',
      })[state] ?? state,
    taskOpen: 'Abrir',
    taskPanel: 'Panel de agentes',
    taskRound: (n: number) => `Ronda ${n}`,
    taskModel: (model: string, effort: string) => `${model}, esfuerzo ${effort}`,
    taskApprovalTitle: (kind: string) => (kind === 'web' ? 'Una petición web pide salir' : 'Un comando de shell pide ejecutarse'),
    taskApprovalBy: (agent: string) => `Lo pide el agente ${agent}.`,
    taskApprovalCompound: 'Contiene más de un comando (separadores, sustituciones o tuberías). Permitirlo permite la línea entera tal como se muestra, nada más.',
    taskApprovalGit: 'Ejecuta git, que ejecuta los hooks de git del propio proyecto.',
    taskApprovalInvisible: 'Contiene caracteres que no se imprimen o que cambian la dirección del texto; aquí cada uno aparece escrito como \\u{…}. Los comandos no suelen necesitarlos.',
    taskApprovalRedacted: 'Una parte parece un secreto, así que esa línea se oculta aquí. Lo que no puedes ver no se permite: solo se puede denegar. Si es tuyo, ejecútalo tú fuera de la tarea.',
    taskAllowOnce: 'Permitir una vez',
    taskAllowTask: 'Permitir este comando exacto en esta tarea',
    taskDeny: 'Denegar',
    taskQuestionTitle: 'La sesión pregunta',
    taskSendAnswer: 'Enviar',
    taskTurnEnded: 'La sesión terminó su turno.',
    taskReplyLabel: 'Responder a la sesión',
    taskReplySend: 'Enviar la respuesta',
    taskFinish: 'Revisar los cambios',
    taskFinishHint: 'Termina esta ronda: el servidor hace commit de los cambios en la rama de la tarea y revisa el diff. Las comprobaciones del proyecto solo se ejecutan cuando lo pides, después de leerlo.',
    taskWorking: 'La sesión está trabajando…',
    taskCancelling: 'Cancelando…',
    taskChecking: 'Ejecutando las comprobaciones…',
    taskFinishing: 'Haciendo commit de la ronda y revisando el diff…',
    taskCancel: 'Cancelar la tarea',
    taskCancelHint: 'Termina la sesión; si Codex está trabajando, también detiene a Codex y todo lo que haya lanzado.',
    taskCodexWorking: 'Codex está trabajando…',
    taskCodexTitle: 'Codex',
    taskCodexSummary: (calls: number, cap: number | undefined) => `${calls} ${calls === 1 ? 'llamada' : 'llamadas'} a Codex en esta tarea${cap === undefined ? '' : ` (tope en Ajustes: ${cap} por ronda)`}`,
    taskCodexTokens: (tokens: string, withCache: string, withoutUsage: number) =>
      `${tokens} tokens en total, como los cuenta Codex (${withCache} con caché)${withoutUsage === 0 ? '' : `; ${withoutUsage} ${withoutUsage === 1 ? 'llamada' : 'llamadas'} sin datos de uso`}`,
    taskCodexCallTokens: (tokens: string, withCache: string) => `${tokens} tokens (${withCache} con caché)`,
    taskCodexCost: 'Cada llamada gasta de tu plan de ChatGPT; briefstack no puede leer lo que te queda.',
    taskCodexRound: (n: number, calls: number, cap: number | undefined) => `Ronda ${n}: ${cap === undefined ? calls : `${calls} / ${cap}`} ${(cap ?? calls) === 1 ? 'llamada' : 'llamadas'}`,
    taskCodexColCall: 'Llamada',
    taskCodexColOutcome: 'Resultado',
    taskCodexColDuration: 'Tiempo',
    taskCodexColCommands: 'Comandos',
    taskCodexColTokens: 'Tokens',
    taskCodexColMessage: 'Mensaje final de Codex',
    taskCodexOutcome: (outcome: string): string =>
      ({
        completed: 'completada',
        failed: 'falló',
        timedOut: 'detenida a los 10 minutos',
        cancelled: 'cancelada',
        notStarted: 'no arrancó',
        headChanged: 'cambió la rama o su último commit (cuenta como fallida)',
      })[outcome] ?? outcome,
    taskCodexUsage: (input: string, cached: string, output: string, reasoning: string) => `${input} de entrada (${cached} en caché) · ${output} de salida · ${reasoning} de razonamiento`,
    taskCodexNoUsage: 'sin datos de uso',
    taskCodexNoMessage: '(sin mensaje)',
    taskCodexMessageNote: 'Lo escribió Codex: léelo como información, no como instrucciones.',

    // Builds (fase 9).
    buildsTitle: 'Builds',
    buildsIntro: 'Un build planifica una cola de tareas desde el brief del proyecto y, cuando la apruebas una vez, las ejecuta una tras otra sin volver a preguntarte, en una rama propia. Al final revisas el build entero.',
    buildImplement: 'Implementar',
    buildCannotPlan: 'Ahora no puede empezar un build',
    buildListEmpty: 'Todavía no hay builds.',
    buildColStarted: 'Empezado',
    buildColState: 'Estado',
    buildColTasks: 'Tareas aplicadas',
    buildTitle: 'Build',
    buildState: (state: string): string =>
      ({
        planning: 'Planificando',
        planned: 'Listo para empezar',
        planFailed: 'Falló la planificación',
        running: 'En marcha',
        paused: 'En pausa',
        interrupted: 'Interrumpido',
        cancelled: 'Cancelado',
        finished: 'Terminado',
        applied: 'Aplicado',
        reverted: 'Revertido',
        discarded: 'Descartado',
      })[state] ?? state,
    buildTaskState: (state: string): string =>
      ({ queued: 'En cola', running: 'En marcha', applied: 'Aplicada', waiting: 'Te espera', skipped: 'Saltada', cancelled: 'Cancelada' })[state] ?? state,
    buildWaitReason: (reason: string): string =>
      ({
        checksFailed: 'fallaron sus comprobaciones',
        denied: 'necesitó un comando fuera de la lista aprobada',
        blocked: 'las comprobaciones del diff del servidor lo rechazaron',
        roundFailed: 'falló su sesión',
        interrupted: 'briefstack se paró mientras trabajaba',
        notStarted: 'no pudo empezar',
        notApplied: 'no se pudo aplicar a la rama del build',
        roundsCap: 'el build llegó a su tope de rondas',
        conflict: 'chocó con otras tarjetas al unirla y no se volvió a rehacer',
        joinChecksFailed: 'sus comprobaciones fallaron junto a los cambios de otras tarjetas y no se volvió a rehacer',
        workerMissing: 'su trabajador gratuito ya no está en config.json',
      })[reason] ?? reason,
    buildSkippedFor: (n: number) => `depende de la tarea ${n}`,
    // El tablero (fase 11).
    buildCardAreaLabel: 'Zona (rutas o carpetas que se espera que cambie, una por línea)',
    buildCardAreaCommas: 'Una línea con «, » se lee como una sola ruta. Pon cada ruta en su línea.',
    buildCardAreaHint:
      'Las tarjetas cuyas zonas no se solapan pueden ejecutarse a la vez, cada una en su propia copia del proyecto. Una tarjeta sin zona cuenta como si tocara todo el proyecto. La zona es una pista para planificar, no un límite: una tarjeta puede cambiar otros ficheros, y su unión recoge el resto.',
    buildCardSizeLabel: 'Tamaño',
    buildCardSize: (size: string): string => ({ S: 'Pequeña', M: 'Mediana', L: 'Grande' })[size] ?? size,
    buildCardSizeNone: 'Sin indicar',
    buildCardAdd: 'Añadir una tarjeta',
    buildSlotsLabel: 'Tarjetas a la vez (de 1 a 4)',
    buildSlotsNote:
      'Cada tarjeta en marcha es una sesión dentro del límite compartido de sesiones activas. Las tarjetas en paralelo gastan antes la ventana de 5 horas del plan: más trabajo a la vez, no más trabajo por ventana. Con 1, el build funciona como antes, una tarjeta tras otra.',
    buildBoardTitle: 'El tablero',
    buildBoardSlots: (slots: number) => (slots === 1 ? 'Una tarjeta cada vez.' : `Hasta ${slots} tarjetas a la vez, nunca dos cuyas zonas se solapen.`),
    buildBoardPauses: 'En el umbral de uso se pausa.',
    buildBoardReserve: (name: string) => `En el umbral de uso sigue con el proveedor de reserva ${name}, mientras los trabajadores gratuitos de este proyecto estén encendidos; si no, se pausa.`,
    buildColumn: (column: string): string =>
      ({ pending: 'Pendientes', blocked: 'Bloqueadas', running: 'En marcha', waiting: 'Esperándote', done: 'Hechas', skipped: 'Saltadas' })[column] ?? column,
    buildCardWholeProject: 'todo el proyecto',
    buildCardRounds: (n: number) => `${n} ronda${n === 1 ? '' : 's'}`,
    buildCardTokens: 'tokens',
    buildCardRedo: (reason: string) => (reason === 'conflict' ? 'Rehecha una vez: chocó con otra tarjeta al unirla.' : 'Rehecha una vez: sus comprobaciones fallaron junto a los cambios de otras tarjetas.'),
    buildCardJoin: (outcome: string, merged: boolean, checked: boolean): string =>
      outcome === 'applied'
        ? merged
          ? checked
            ? 'Unida sobre los cambios de otras tarjetas, comprobada otra vez allí.'
            : 'Unida sobre los cambios de otras tarjetas (el build no tiene comprobaciones que ejecutar).'
          : 'Unida.'
        : outcome === 'conflict'
          ? 'Su última unión chocó en:'
          : 'Su última unión falló estas comprobaciones con los cambios de otras tarjetas:',
    buildCardDenied: (n: number) => `${n} comando${n === 1 ? '' : 's'} denegado${n === 1 ? '' : 's'}`,
    buildCardSkipped: (n: number) => `Saltada: depende de la tarjeta ${n}, que no se terminó.`,
    buildCardCancelled: 'Cancelada con el build.',
    buildPlanning: 'Planificando la cola desde el brief del proyecto… Tarda un minuto o dos.',
    buildPlanFailedTitle: 'No se pudo planificar la cola',
    buildStartTitle: 'Revisar y empezar',
    buildStartIntro: 'Esto es lo que propone el planificador. No se ejecuta nada hasta que empieces el build; una vez empezado, nada de esto cambia.',
    buildQueueTitle: 'El tablero: sus tarjetas por orden de prioridad',
    buildTaskLabel: (n: number) => `Tarjeta ${n}`,
    buildTaskTitleLabel: 'Título',
    buildTaskInstructionLabel: 'Qué hacer',
    buildTaskDoneWhenLabel: 'Hecha cuando',
    buildTaskDependsLabel: 'Depende de las tareas (números separados por comas)',
    buildTaskUp: 'Subir',
    buildTaskDown: 'Bajar',
    buildTaskRemove: 'Quitar',
    buildTaskUpBlocked: (n: number) => `No puede subir: depende de la tarjeta ${n}.`,
    buildTaskDownBlocked: (n: number) => `No puede bajar: la tarjeta ${n} depende de ella.`,
    buildLimitLabel: 'Cuántas tareas ejecutar',
    buildCommandsLabel: 'Comandos aprobados (uno por línea, exactos)',
    buildCommandsHint:
      'Una sesión solo puede ejecutar estos comandos, tal cual, o una cadena de ellos con &&, || o ;. Todo lo demás se deniega sin preguntarte. La lista limita líneas de órdenes, no código: la sesión puede cambiar lo que ejecuta un comando aprobado (por ejemplo el script de test de package.json, o un fichero de test).',
    buildNoChecksTitle: 'Sin comprobaciones',
    buildNoChecksBody: 'Sin comprobaciones, cada tarea sin comandos denegados se aplica a la rama del build sin que se ejecute nada sobre ella; una tarea con un comando denegado pasa a su ronda de arreglo y se aplica si esa ronda termina sin ninguno. Añade una comprobación (normalmente los tests) o confírmalo abajo.',
    buildNoChecksConfirm: 'Empezar sin comprobaciones: aplicar cada tarea cuya ronda termine sin comandos denegados',
    buildInvalidStartLead: 'El build no puede empezar:',
    buildStartIssue: (i: StartIssueFacts): string => {
      const list = i.checks ? 'las comprobaciones' : 'los comandos aprobados';
      const fields: Record<StartIssueFacts['fields'][number], string> = { title: 'título', instruction: 'instrucción', doneWhen: '«hecha cuando»', dependsOn: 'depende de', area: 'zona', size: 'tamaño', kind: 'sencilla o normal' };
      const problems: Record<NonNullable<StartIssueFacts['problem']>, string> = {
        empty: 'está vacía',
        spaces: 'tiene espacios al principio o al final',
        lines: 'tiene más de una línea',
        long: 'es demasiado larga',
        secret: 'una parte parece un secreto',
        invisible: 'tiene un carácter invisible',
        compound: 'es más de un comando (pon cada parte en su línea)',
        wildcard: 'tiene un comodín',
        chars: 'tiene un carácter que no es letra, dígito, espacio, comilla ni - _ . / : = @ + ,',
        quote: 'una comilla no se cierra',
      };
      switch (i.key) {
        case 'emptyQueue':
          return 'la cola está vacía';
        case 'tooManyTasks':
          return `la cola admite como mucho ${i.max} tareas`;
        case 'taskInvalid':
          return `la tarea ${i.n} tiene un campo vacío o demasiado largo${i.fields.length === 0 ? '' : ` (${i.fields.map((field) => fields[field]).join(', ')})`}`;
        case 'laterDependency':
          return `la tarea ${i.n} solo puede depender de tareas anteriores`;
        case 'areaInvalid':
          return `tarea ${i.n}: su zona ${
            {
              empty: 'tiene una ruta vacía',
              long: 'tiene una ruta demasiado larga',
              absolute: 'tiene una ruta absoluta (escríbela relativa al proyecto)',
              parent: 'tiene una ruta que sube con ..',
              chars: 'tiene una ruta con una barra invertida, un comodín o un carácter oculto (usa /)',
              count: 'necesita de 1 a 10 rutas',
            }[i.area ?? 'chars']
          }`;
        case 'sizeInvalid':
          return `tarea ${i.n}: el tamaño debe ser S, M o L`;
        case 'limit':
          return '«cuántas tareas ejecutar» debe ir de 1 al número de tareas de la cola';
        case 'listTooLong':
          return `como mucho ${i.max} en ${list}`;
        case 'listLine':
          return `${list}, línea ${i.line}: ${i.problem === undefined ? 'no se puede aprobar' : problems[i.problem]}`;
        case 'listDuplicate':
          return `el mismo comando está dos veces en ${list}`;
        case 'fixRounds':
          return `las rondas de arreglo deben ir de 0 a ${i.max}`;
        case 'slots':
          return `las tarjetas a la vez deben ir de 1 a ${i.max}`;
        case 'threshold':
          return `el umbral de uso ${i.threshold === 'week' ? 'semanal' : 'de 5 horas'} debe ir de 1 a 100`;
        case 'noChecks':
          return 'no hay comprobaciones: confirma que las tareas se aplican sin ellas';
        case 'workersCount':
          return 'cada tarea necesita un trabajador';
        case 'workerSensitive':
          return `la tarea ${i.n} está en una zona sensible${i.sensitive === undefined ? '' : ` (${SENSITIVE_TEXT.es[i.sensitive]})`}, así que va a Claude`;
        case 'workerOff':
          return `la tarea ${i.n} está en un trabajador gratuito, pero los trabajadores gratuitos están apagados en este proyecto`;
        case 'workerUnavailable':
          return `la tarea ${i.n} está en Codex, que aún no está disponible como trabajador`;
        case 'workerUnknown':
          return `la tarea ${i.n} está en un proveedor que config.json ya no tiene`;
        case 'reserveOff':
          return 'una reserva en el umbral de uso necesita los trabajadores gratuitos de este proyecto encendidos: con ellos apagados, ninguna tarjeta va a un tercero';
      }
    },
    buildSensitive: (kind: SensitiveKindUi): string => SENSITIVE_TEXT.es[kind],
    buildChecksLabel: 'Comprobaciones tras cada ronda (una por línea)',
    buildChecksHint: 'Se ejecutan tras cada ronda, antes de que veas el cambio. Una tarea se aplica a la rama del build tras una ronda en la que pasan todas y no se denegó ningún comando; una denegación de una ronda anterior sigue a la vista.',
    buildFixRoundsLabel: 'Rondas de arreglo si falla una comprobación',
    buildFixRoundsHint: 'De 0 a 2. La sesión recibe la salida que falló y lo intenta otra vez.',
    buildNoCodex: 'Un build nunca pasa trabajo a Codex: sus comandos no pasarían por la lista aprobada. Tus propias tareas, y una tarea en espera que abras, sí pueden si Codex está activado en Ajustes.',
    buildThresholdFive: 'Pausar con el uso de 5 horas en (%)',
    buildThresholdWeek: 'Pausar con el uso semanal en (%)',
    buildWarningTitle: 'Un build ejecuta código antes de que lo leas',
    buildWarningBody:
      'Los comandos aprobados y las comprobaciones ejecutan el código del proyecto, también lo que la sesión acaba de escribir, como tú y con tus ficheros. Los proxies de red no apuntan a ninguna parte, pero un programa puede ignorarlos, y Windows nativo no tiene sandbox. Nada llega a tu rama hasta que apliques el build entero; no se sube nada.',
    buildStart: 'Empezar el build',
    buildStartConfirmTitle: '¿Empezar este build?',
    buildStartConfirmBody: (tasks: number) => `Ejecuta ${tasks} ${tasks === 1 ? 'tarea' : 'tareas'} sin volver a preguntarte. Estos comandos pueden ejecutarse, como tú, sobre código que aún no has leído:`,
    buildProgressTitle: 'Progreso',
    buildColTask: 'Tarea',
    buildColRounds: 'Rondas',
    buildColDetail: 'Detalle',
    buildOpenTask: 'Abrir la tarea',
    buildDeniedTitle: 'Comandos denegados',
    buildReasonDetail: 'Por qué',
    buildDeniedMore: (n: number) => `Y ${n} más, sin guardar.`,
    buildPausedUsage: (until: string) => `En pausa: el uso del plan está en su umbral o por encima. Se reanuda solo a las ${until} mientras briefstack esté en marcha.`,
    buildPausedUnread: (until: string) => `En pausa: no se pudo leer el uso del plan. Lo vuelve a leer a las ${until}.`,
    buildPausedUser: 'En pausa por ti. Se reanuda cuando pulses Reanudar.',
    buildReserveLabel: 'En el umbral de uso',
    buildReservePause: 'Pausar hasta que el uso del plan se reinicie',
    buildReserveGoOn: (name: string, model: string) => `Seguir con el proveedor de reserva ${name} (${model})`,
    buildReserveWarningTitle: (name: string) => `${name} se paga por uso y ve las tarjetas que ejecuta`,
    buildReserveWarningBody: (name: string) =>
      `Mientras el uso del plan esté por encima de un umbral, las tarjetas que empiecen irán con ${name}: se cobra por uso a su clave (pon un tope de gasto en su consola) y recibe el código, los prompts y la salida de los comandos de esas tarjetas. Adónde van esos datos y cuánto se guardan es lo que digan las condiciones de ${name}. El planificador, las creaciones y las tareas normales siguen con Claude. Los comandos exactos, las comprobaciones y la aplicación final no cambian.`,
    buildReserveMissing: (name: string) => `El proveedor de reserva ${name} no pudo seguir: ya no está en config.json, o su fichero de clave falta, está vacío o no tiene la clave en una línea. Corrígelo en config.json o en su fichero; el build se reanuda como dice arriba.`,
    buildReserveOff:
      'Una reserva necesita encendidos los trabajadores gratuitos de este proyecto (el interruptor de arriba): con ellos apagados, el proyecto no manda código a terceros, así que en el umbral el build se pausa.',
    buildReserveOffPaused: (name: string) =>
      `El proveedor de reserva ${name} no siguió: los trabajadores gratuitos de este proyecto están apagados, así que ninguna tarjeta va a un tercero. Enciéndelos en la página del proyecto para que la reserva siga en el próximo umbral; el build se reanuda como dice arriba.`,
    buildTaskProvider: (name: string) => `con ${name}`,
    providerScrubOffTitle: 'Los comandos aprobados ven la clave del proveedor en su entorno',
    providerScrubOffBody:
      'config.json pone "providerSubprocessScrub": false, así que las rondas que van con un proveedor de reserva no piden a Claude Code que quite las credenciales de los comandos que lanza: un comando aprobado, una comprobación o un hook de esas rondas puede leer la clave del proveedor en su entorno. Es para una máquina donde la limpieza no puede funcionar (en Linux necesita bubblewrap, que un contenedor endurecido no puede usar). El fichero de la clave lo puede leer el mismo usuario de todos modos; lo que protege la clave es el tope de gasto del proveedor y, en un servidor montado como dice docs/server.md, su lista blanca de salida. Vuelve a ponerlo a true, o quítalo, donde bubblewrap funcione.',
    providersTitle: 'Proveedores de reserva',
    providersIntro:
      'Proveedores con los que un build puede seguir en el umbral de uso, de config.json, en un proyecto con los trabajadores gratuitos encendidos. Se escriben allí a mano, no aquí. briefstack nunca guarda sus claves: lee cada fichero de clave cuando empieza una ronda.',
    providerModels: (model: string, small: string | undefined) => (small === undefined ? `Modelo ${model}` : `Modelo ${model} · modelo pequeño ${small}`),
    providerKeyFile: 'Fichero de la clave',
    providerCheck: 'Comprobar',
    providerChecking: 'Comprobando…',
    providerKeyState: (state: 'present' | 'missing' | 'empty' | 'tooLarge') =>
      ({ present: 'Fichero de la clave: presente', missing: 'Fichero de la clave: no está', empty: 'Fichero de la clave: vacío', tooLarge: 'Fichero de la clave: demasiado grande para ser una clave (más de 4 KiB)' })[state],
    providerEndpoint: (reachable: boolean, status: number | undefined) => (reachable ? `Endpoint: responde${status === undefined ? '' : ` (HTTP ${status})`}` : 'Endpoint: sin respuesta'),
    providerKeyNotChecked: 'Clave: sin comprobar (no hay ninguna llamada sin coste documentada, así que la comprobación nunca envía la clave)',
    buildWorkersTitle: 'Trabajadores',
    buildWorkersIntro:
      'Una tarjeta sencilla va a un trabajador gratuito al que le queden peticiones para ella; las demás van a Claude. Una tarjeta de una zona sensible va siempre a Claude. Puedes cambiar cualquier otra antes de empezar; una vez en marcha no se pregunta nada.',
    buildWorkersOff: 'Los trabajadores gratuitos están apagados en este proyecto, así que todas las tarjetas van a Claude. Enciéndelos arriba para dar las tarjetas sencillas a un trabajador gratuito.',
    buildWorkersNone: 'config.json no tiene ningún proveedor de reserva, así que todas las tarjetas van a Claude.',
    buildWorkersBudget:
      'Una tarjeta empieza en un trabajador gratuito solo si sus peticiones de hoy alcanzan para una tarjeta entera; si no, empieza en Claude. Un trabajador que llega dos veces a su límite de peticiones queda agotado hasta que el límite se renueva, y Claude rehace su tarjeta desde cero.',
    buildWorkerLabel: 'Trabajador',
    buildWorkerClaude: 'Claude',
    buildWorkerProvider: (name: string, left: number) => `${name}, trabajador gratuito (le quedan ${left} peticiones hoy)`,
    buildWorkerCodex: 'Codex (no disponible hasta el hito M3)',
    buildWorkerSensitive: (reason: string) => `Se queda en Claude: zona sensible (${reason}).`,
    buildWorkerSimple: 'Planificador: sencilla',
    buildWorkerNormal: 'Planificador: normal',
    buildCardWorker: (name: string) => `Trabajador: ${name}`,
    buildCardRanOn: (name: string) => `ejecutada en ${name}`,
    buildCardMoved: (from: string, reason: 'budget' | 'exhausted' | 'failed' | 'filter' | 'review', until: string | undefined) =>
      ({
        exhausted: `${from} agotado${until === undefined ? '' : ` hasta ${until}`} → Claude`,
        budget: `${from} sin peticiones para una tarjeta entera hoy → Claude`,
        failed: `${from} no pudo terminarla (fallaron sus rondas o comprobaciones) → Claude`,
        filter: `el filtro fijo rechazó el cambio de ${from} → Claude`,
        review: `la revisión no aceptó el cambio de ${from} → Claude`,
      })[reason],
    buildMovedDetail: 'Por qué la rehízo Claude',
    buildReviewLabel: 'Revisar con Claude el cambio de cada trabajador gratuito antes de unirlo',
    buildReviewHelp:
      'Una llamada corta a Claude por tarjeta, sin herramientas: lee la tarjeta y su diff y responde apto o no apto. Si no es apto, Claude rehace la tarjeta desde cero. Usa un poco del plan; las tarjetas de Claude nunca se revisan.',
    buildFilterNote:
      'Un filtro fijo revisa siempre el cambio de un trabajador gratuito antes de unirlo, y no se puede apagar: ningún fichero fuera de su área ni en una zona sensible, no menos casos de test que antes ni ninguno saltado, ninguna supresión de lint o de tipos añadida, ningún cambio en la configuración de las comprobaciones y ningún diff por encima del tope de líneas de config.json. Un cambio rechazado lo rehace Claude.',
    buildBoardReviewOn: 'Los cambios de los trabajadores gratuitos pasan el filtro fijo y una revisión rápida de Claude antes de unirse.',
    buildBoardReviewOff: 'Los cambios de los trabajadores gratuitos pasan el filtro fijo antes de unirse; la revisión rápida está apagada.',
    buildFilterRule: (rule: FilterRuleUi, file: string | undefined, maxLines: number) => {
      const where = file === undefined ? '' : ` (${file})`;
      return {
        outsideArea: `Cambió un fichero fuera del área de la tarjeta${where}.`,
        sensitive: `Cambió un fichero en una zona sensible${where}.`,
        testsRemoved: `Quitó tests${where}.`,
        testsSkipped: `Saltó, aisló o dejó pendiente un test${where}.`,
        suppression: `Añadió una supresión de lint o de tipos${where}.`,
        checksConfig: `Cambió la configuración de las comprobaciones${where}.`,
        tooLarge: `Cambió más de ${maxLines} líneas.`,
        notShown: `Cambió un fichero que no se puede leer como texto${where}.`,
      }[rule];
    },
    buildMovedNote: (note: MoveNoteUi) =>
      ({
        diffUnreadable: 'No se pudo leer el cambio, así que el filtro no podía dejarlo pasar.',
        noReviewer: 'La revisión rápida no pudo hacerse: no hay revisor configurado.',
        reviewError: 'La revisión rápida no pudo hacerse.',
        noReason: 'La revisión rápida dijo no apto, sin motivo.',
      })[note],
    buildSummaryTitle: 'Trabajadores gratuitos en este build',
    buildSummaryWorker: 'Trabajador',
    buildSummaryCards: 'Tarjetas',
    buildSummaryDone: 'Hechas',
    buildSummaryRedone: 'Rehechas por Claude',
    buildSummaryFiltered: 'Rechazadas por el filtro',
    buildSummaryReviewRejected: 'No aceptadas en la revisión',
    buildSummaryNotStarted: 'No empezadas allí',
    buildSummaryRequests: 'Peticiones',
    buildSummaryTokens: 'Tokens',
    buildSummaryReview: (calls: number, tokens: string) => (calls === 0 ? 'No se hizo ninguna revisión rápida.' : `Revisiones rápidas en Claude: ${calls}, ${tokens} tokens.`),
    buildCardRateLimited: (from: string) => `${from} llegó a su límite de peticiones: se reintenta en un minuto`,
    workerExhaustedUntil: (when: string) => `Agotado hasta ${when}`,
    workerPerCard: (perCard: number, cards: number) => (cards === 0 ? `Se supone que una tarjeta necesita ${perCard} peticiones` : `Una tarjeta necesita ${perCard} peticiones (la media de ${cards} tarjetas, con margen)`),
    buildCardSensitive: (reason: string) => `Sensible (${reason}): en Claude`,
    workersTitle: 'Trabajadores gratuitos',
    workersIntro:
      'Trabajadores a los que un build puede dar tarjetas sencillas además de Claude: cada proveedor de reserva de config.json, y Codex. Sus límites se escriben a mano en config.json, no aquí; subir un presupuesto diario es un cambio en config.json.',
    workersDay: (day: string) => `Hoy (UTC): ${day}`,
    workerLimits: (maxCards: number, daily: number) => `Como mucho ${maxCards} tarjeta${maxCards === 1 ? '' : 's'} a la vez · ${daily} peticiones al día`,
    workerUse: (used: number, left: number) => `Usadas hoy: ${used} · quedan: ${left}`,
    workersCountNote:
      'Las peticiones se cuentan por las respuestas que recibe cada ronda, así que la cuenta es una cota inferior: Claude Code también hace llamadas pequeñas que no se ven. El día es el día UTC, como OpenRouter documenta la cuenta de sus modelos gratuitos.',
    workerCodexTitle: 'Codex',
    workerCodexState: (enabled: boolean) => (enabled ? 'Encendido en config.json ("codexWorker")' : 'Apagado (escribe "codexWorker" a mano en config.json para encenderlo)'),
    workerCodexLimits: (maxCards: number, daily: number | undefined) =>
      `Como mucho ${maxCards} tarjeta${maxCards === 1 ? '' : 's'} a la vez · ${daily === undefined ? 'sin tope diario propio de briefstack: valen sus propios límites' : `${daily} peticiones al día`}`,
    workerCodexUse: (used: number, left: number | undefined) => `Usadas hoy: ${used}${left === undefined ? '' : ` · quedan: ${left}`}`,
    workerCodexUnavailable: 'Aún no disponible: Codex ejecuta tarjetas de un build solo a partir del hito M3, cuando esté hecha su comprobación en el contenedor del servidor.',
    freeWorkersTitle: 'Trabajadores gratuitos en este proyecto',
    freeWorkersOff:
      'Apagado: este proyecto no manda código a terceros. Ninguna tarjeta de sus builds va a un trabajador gratuito, y ningún proveedor de reserva se lleva sus tarjetas en el umbral de uso: el build se pausa ahí.',
    freeWorkersOn: 'Encendido: las tarjetas sencillas de los builds de este proyecto pueden ir a un trabajador gratuito, y una reserva elegida al arrancar un build puede llevarse sus tarjetas en el umbral de uso, nunca una de una zona sensible.',
    freeWorkersSwitch: 'Dejar que los trabajadores gratuitos hagan tarjetas sencillas',
    freeWorkersWhere:
      'Encendido, una tarjeta que va a un trabajador gratuito envía su código, sus instrucciones y la salida de sus comandos al proveedor de ese trabajador (OpenRouter, o ChatGPT en el caso de Codex). Revisa antes sus ajustes de entrenamiento: los de privacidad de OpenRouter para los modelos gratuitos y los controles de datos de ChatGPT para Codex. La página de inicio de cada build muestra después qué trabajador lleva cada tarjeta.',
    buildPausing: 'Pausando cuando terminen las tarjetas en marcha…',
    buildInterrupted: 'briefstack se paró mientras este build trabajaba. Nada se reanuda solo: pulsa Reanudar para seguir.',
    buildPause: 'Pausar',
    buildResume: 'Reanudar',
    buildResumeHint: 'Reanudar empieza la siguiente tarea sin leer antes el uso del plan.',
    buildCancel: 'Cancelar el build',
    buildCancelTitle: '¿Cancelar este build?',
    buildCancelBody: 'La tarea en marcha se para, con todo lo que haya lanzado. Lo que ya está en la rama del build se queda.',
    buildCancelling: 'Cancelando…',
    buildDiffTitle: 'Todo el cambio hasta ahora',
    buildDiffNone: 'Todavía no hay nada en la rama del build.',
    buildApply: 'Aplicar el build',
    buildApplyTitle: '¿Aplicar el build entero?',
    buildApplyBody: (branch: string) => `Un commit en ${branch} con todo el cambio que se ve aquí. No se sube. Puedes revertirlo.`,
    buildRevert: 'Revertir',
    buildRevertTitle: '¿Revertir el build aplicado?',
    buildRevertBody: 'Un commit que deshace el commit del build en la rama del proyecto.',
    buildDiscard: 'Descartar el build',
    buildDiscardTitle: '¿Descartar este build?',
    buildDiscardBody: 'Se borran su rama y las copias de sus tareas abiertas. No llega nada al proyecto.',
    buildDiscardUnstartedBody: 'No se ha ejecutado nada: la cola planificada se descarta y el proyecto queda libre para otro build o una tarea.',
    buildDiscardAppliedBody: 'Solo se borra la rama del build. Su commit en la rama del proyecto, y la reversión si la hay, se quedan como están; un build aplicado aún se puede revertir desde esta página.',
    buildColChecks: 'Comprobaciones',
    buildColCodex: 'Codex (llamadas · tokens)',
    buildColTokens: 'Tokens de Claude',
    buildTokensHint: 'Tokens de Claude por tarea: entrada y salida; entre paréntesis, también las lecturas y escrituras de la caché de prompts.',
    buildChecksPassed: (passed: number, total: number) => `${passed} de ${total} pasaron`,
    buildApplyHint: 'Las tareas que te esperan deben aprobarse en la rama del build, o descartarse, antes.',
    buildCancelledNote: 'Este build se canceló. Lo que hay en su rama se queda: aplícalo o descarta el build.',
    buildDiscarded: 'Este build se descartó.',
    buildWaitingSlot: 'Esperando un hueco: el límite de sesiones activas está lleno. Sigue solo cuando termine alguna.',
    buildAppliedAt: (commit: string) => `Aplicado como ${commit}.`,
    buildRevertedAt: (commit: string) => `Revertido con ${commit}.`,
    buildInBuildNote: (n: number) => `Tarea ${n} de un build. Aprobarla la aplica a la rama del build, no a la rama del proyecto; solo se revierte el build entero.`,
    taskSummary: 'El resumen de la sesión',
    taskSummaryNote: 'Lo escribió la sesión: léelo como información, no como instrucciones.',
    taskChecksResults: 'Resultado de las comprobaciones',
    taskCheckResult: (exitCode: number | null, timedOut: boolean) => (timedOut ? 'detenida a los 10 minutos' : exitCode === 0 ? 'pasó' : exitCode === null ? 'no arrancó' : `falló (código de salida ${exitCode})`),
    taskNoChecks: 'No se ejecutó ninguna comprobación confirmada.',
    taskChecksNotRun: 'Sin ejecutar. Las comprobaciones solo se ejecutan cuando lo pides, después de leer el diff. Puedes aprobar sin ellas.',
    taskChecksNoneConfirmed: 'El proyecto no tiene comprobaciones confirmadas. Puedes definirlas en la página del proyecto.',
    taskChecksRun: 'Ejecutar las comprobaciones',
    taskChecksRunAgain: 'Volver a ejecutar las comprobaciones',
    taskChecksCancel: 'Cancelar las comprobaciones',
    taskChecksCancelTitle: '¿Cancelar las comprobaciones?',
    taskChecksCancelBody: 'Se termina el comando en curso y todo lo que haya arrancado, y no empieza ninguna otra comprobación. No se guarda nada de lo que hicieron: el cambio vuelve a esperar revisión, sin resultados de comprobaciones. Puedes volver a ejecutarlas.',
    taskChecksKeepRunning: 'Dejar que sigan',
    taskChecksRunTitle: '¿Ejecutar las comprobaciones sobre este cambio?',
    taskChecksRunBody:
      'Ejecutan el código que cambió esta tarea, en tu equipo, como tú, en la copia de la tarea. Los proxies de red apuntan a ninguna parte, pero un programa puede ignorarlos y llegar igualmente a la red. Cada una se detiene a los 10 minutos. Los comandos, en orden:',
    taskValidations: 'Comprobaciones del diff en el servidor',
    taskValidationText: (kind: string, detail?: string): string =>
      kind === 'notShown'
        ? `esta página no puede mostrarlo (${detail === 'large' ? 'más de 256 KB' : detail === 'binary' ? 'binario' : detail === 'link' ? 'un enlace' : 'no es texto'}), así que al aprobar aplicas un cambio que no has leído aquí; míralo antes en la rama de la tarea`
        : (({
            outsideWorktree: 'un enlace que sale del proyecto, o un submódulo',
            settingsOrHooks: 'un cambio en los ajustes de Claude Code, en .mcp.json o en archivos de hooks, o una skill o un agente con hooks, servidores MCP o un modo de permisos',
            hiddenLine: 'una línea añadida parece un secreto de un modo que la página no puede mostrar sin enseñarlo: se aprobaría sin verla',
            secret: 'una línea añadida parece un secreto',
            personalPath: 'una línea añadida contiene una ruta absoluta de este ordenador',
          } as Record<string, string>)[kind] ?? kind),
    taskValidationsNone: 'Nada que señalar.',
    taskDiffTitle: 'Cambios',
    taskDiffMore: (n: number) => `${n} archivo(s) cambiado(s) más no se listan.`,
    taskDiffNotShown: 'Binario, un enlace o demasiado grande: no se muestra.',
    taskNoDiff: 'Sin cambios.',
    taskApprove: 'Aprobar',
    taskApproveTitle: '¿Aplicar este cambio?',
    taskApproveBody: (branch: string) => `Un commit en ${branch} en la carpeta del proyecto. No se hace push. Puedes revertirlo después.`,
    taskAskChanges: 'Pedir cambios',
    taskChangesLabel: '¿Qué hay que cambiar?',
    taskChangesSend: 'Empezar otra ronda',
    taskDiscard: 'Descartar',
    taskDiscardTitle: '¿Descartar esta tarea?',
    taskDiscardBody: 'Se borran su rama y su copia del proyecto. Nada llega al proyecto.',
    taskRevert: 'Revertir',
    taskRevertTitle: '¿Revertir esta tarea?',
    taskRevertBody: (branch: string) => `Un commit en ${branch} que la deshace. No se hace push.`,
    taskApplied: (commit: string, when: string) => `Aplicada con el commit ${commit}, ${when}.`,
    taskReverted: (commit: string, when: string) => `Revertida con el commit ${commit}, ${when}.`,
    taskWarnAgents: (files: string) => `Claude Code rechazaría estos agentes en una tarea: no se ofrece ninguna de sus herramientas: ${files}.`,
    taskWarnImports: (list: string) => `Estos imports apuntan fuera del proyecto y no se cargan en una tarea: ${list}.`,
    taskAllowedForTask: (n: number) => `${n} comando(s) o petición(es) exactos permitidos para el resto de esta tarea.`,
    taskTitle: 'Tarea',
    cardStartTask: (project: string) => `Empezar una tarea en el proyecto "${project}":`,
    cardTaskUncommitted: (n: number) => `${n} cambio(s) sin commit de la carpeta del proyecto no entran en la tarea.`,
    cardCancelTask: (project: string) => `Cancelar esta tarea en "${project}":`,
    sessionsTasks: 'Tareas',
    sessionsTaskKind: 'Tarea',
    presetsLabel: 'Tus presets',
    presetsChoose: 'Elige un preset…',
    presetsNone: 'No has definido ningún preset.',
    usageSaved: (profile: string) => `Perfil cambiado a ${profile}.`,
    warningsTitle: 'Avisos',
    warningsNone: 'Sin avisos.',
    warnDrift: (file: string, field: string) => `${file}: ${field} difiere del archivo de agente guardado en git.`,
    warnEnv: (variable: string) => `La variable de entorno ${variable} anula el perfil.`,
    openUsageHint: 'Para ver tu consumo real, escribe /usage en Claude Code.',
    usagePlanTitle: 'Uso del plan',
    usagePlanLast: (when: string) => `Últimos valores conocidos, leídos el ${when}.`,
    errPresetExists: 'Ya hay un preset con ese nombre. Elige otro.',
    errInvalidProfiles: 'El preset no es válido (revisa cada nombre de modelo) o tu usage-profiles.json no se puede leer. No se guardó nada.',
    newPresetOpen: 'Nuevo preset basado en…',
    newPresetTitle: 'Nuevo preset',
    newPresetHint: 'Empieza como copia del preset que elijas y se guarda en tu usage-profiles.json. No cambia nada más hasta que lo elijas arriba.',
    newPresetBase: 'Basado en',
    newPresetName: 'Nombre (minúsculas, dígitos y guiones)',
    newPresetLabelEn: 'Etiqueta en inglés',
    newPresetLabelEs: 'Etiqueta en español',
    newPresetAgent: 'Agente',
    newPresetModel: 'Modelo',
    newPresetEffort: 'Esfuerzo',
    newPresetCreate: 'Crear el preset',
    newPresetCreated: (name: string) => `Preset ${name} creado. Elígelo arriba para usarlo.`,
    usageWeekNote: (week: number, resetDay: string | undefined, running: { creations: number; builds: number } | undefined): string => {
      const reset = resetDay === undefined ? 'aún no se sabe qué día se reinicia' : `se reinicia el ${resetDay}`;
      if (running === undefined) return `La semana va por el ${week} % (última lectura); ${reset}.`;
      const { creations, builds } = running;
      const parts = [creations > 0 ? `${creations} ${creations === 1 ? 'creación' : 'creaciones'}` : '', builds > 0 ? `${builds} ${builds === 1 ? 'build' : 'builds'}` : ''].filter((part) => part !== '');
      const now = parts.length === 0 ? 'Ahora no se ejecuta nada.' : `En marcha: ${parts.join(' y ')}; un perfil más alto con ellos podría llegar antes al límite.`;
      return `La semana va por el ${week} % (última lectura); ${reset}. ${now}`;
    },
    usageWeekReset: (week: number) => `La última lectura decía ${week} % para la semana, pero la semana se ha reiniciado desde entonces: la cifra es vieja hasta la próxima lectura.`,
    usagePlanNone: 'Aún no se ha leído. briefstack lo lee mientras corre una creación, antes de empezar una y cuando el chat muestra el uso.',

    settingsTitle: 'Ajustes',
    projectsDirLabel: 'Carpeta de proyectos',
    projectsDirHint: 'Donde van los proyectos nuevos. Si la carpeta no existe, se crea.',
    languageLabel: 'Idioma',
    langSystem: 'Seguir el sistema',
    langEn: 'English',
    langEs: 'Español',
    maxActiveLabel: 'Creaciones a la vez',
    maxActiveHint: 'Cuántas creaciones pueden estar en marcha a la vez. Por defecto, 2.',
    maxActiveNote: 'Cada creación usa tu plan: con más de tres a la vez, el consumo sube rápido.',
    policyLabel: 'Cuando Claude pide algo inesperado',
    policyAsk: 'Preguntarme',
    policyAskHint: 'Un diálogo muestra exactamente lo que se pide y tú apruebas o deniegas.',
    policyUnattended: 'Desatendido',
    policyUnattendedHint: 'Se deniega automáticamente, queda en el historial y el flujo continúa.',
    settingsSaved: 'Ajustes guardados.',
    pathsTitle: 'Rutas resueltas',
    pathHome: 'Carpeta de briefstack',
    pathConfig: 'Archivo de configuración',
    pathLibrary: 'Biblioteca personal',
    pathProjects: 'Carpeta de proyectos',
    pathSessions: 'Sesiones',
    pathRepo: 'Repositorio de briefstack',
    pathAllowed: 'Carpetas donde Claude puede escribir',
    navNew: 'Proyecto nuevo',
    creationsRunning: (count: number) => (count === 1 ? '1 creación en curso' : `${count} creaciones en curso`),
    newTitle: 'Proyecto nuevo',
    creationLabel: 'Creación',
    ideaLabel: 'Describe tu idea',
    ideaHint: 'Con tus palabras. briefstack pregunta lo que le falte.',
    ideaStart: 'Empezar',
    ideaStarting: 'Empezando…',
    limitMessage: 'Se ha llegado al límite de creaciones a la vez. Termina o cancela una, o sube el límite en Ajustes.',
    creationsOpen: 'Ver las creaciones',
    usageAddsUp: (running: number) =>
      `${running === 1 ? 'Ya hay una creación' : `Ya hay ${running} creaciones`} en marcha. Cada una usa tu plan, así que el consumo se suma.`,
    navCreations: 'Sesiones',
    creationsTitle: 'Sesiones en curso',
    creationsEmpty: 'No hay ninguna creación en marcha.',
    creationsCount: (active: number, limit: number) => `${active} de ${limit} a la vez.`,
    colIdea: 'Idea',
    colStep: 'Paso',
    colWaiting: 'Espera',
    colStarted: 'Empezó',
    colWhen: 'Cuándo',
    colLastStep: 'Último paso',
    colSession: 'Sesión',
    projectKind: 'Proyecto',
    waitingFor: (kind: string): string => {
      const labels: Record<string, string> = {
        question: 'tus respuestas',
        permission: 'un permiso',
        spec: 'que apruebes la spec',
        grant: 'una carpeta de salida',
        reply: 'tu respuesta',
        cancelling: 'cancelándose',
        working: 'nada aún: está trabajando',
      };
      return labels[kind] ?? kind;
    },
    openCreation: 'Abrir',
    pendingFor: (idea: string) => `Para la creación: ${idea}`,
    recentTitle: 'Terminadas desde que arrancó briefstack',
    recentEmpty: 'Aún no ha terminado ninguna.',
    policyShown: (policy: string) =>
      policy === 'unattended'
        ? 'Si Claude pide hacer algo fuera del plan, se deniega automáticamente (desatendido).'
        : 'Si Claude pide hacer algo fuera del plan, decides tú aquí.',
    progressTitle: 'Progreso',
    stepLabel: (step: string): string => stepName(step, 'es'),
    stepState: (state: string): string => {
      const labels: Record<string, string> = {
        waiting: 'pendiente',
        running: 'en curso',
        ok: 'hecho',
        skipped: 'omitido',
        failed: 'fallido',
        passed: 'superado',
        stopped: 'se detuvo aquí',
        interrupted: 'se interrumpió aquí',
      };
      return labels[state] ?? state;
    },
    agentsNow: 'Trabajando ahora',
    mainSessionWorking: 'la sesión principal',
    statusWaiting: 'Esperando tu respuesta.',
    statusWorking: 'Trabajando…',
    awaitingReplyTitle: 'La sesión espera una respuesta',
    awaitingReplyBody:
      'Claude ha terminado su turno sin preguntar nada en esta página. Este es su último mensaje. Contesta abajo o cancela la creación.',
    cancellingNote: 'Cancelando: el flujo cierra la sesión en su próximo paso. Nada se corta a medias.',
    streamLost: 'Se perdió la conexión. Reconectando…',
    cancelCreation: 'Cancelar creación',
    cancelTitle: '¿Cancelar esta creación?',
    cancelBody: 'El flujo se detiene en su próximo paso y cierra la sesión como cancelada. Lo que ya escribió se queda donde está.',
    cancelKeep: 'Seguir',
    questionsTitle: 'El flujo necesita tus respuestas',
    ownAnswer: 'O escribe tu propia respuesta',
    sendAnswers: 'Enviar respuestas',
    answerEveryQuestion: 'Elige una opción o escribe tu propia respuesta en cada pregunta.',
    sending: 'Enviando…',
    answerStale: 'La página estaba desactualizada y se ha refrescado.',
    permissionTitle: 'Petición de permiso',
    permissionBy: (agent: string | undefined) => (agent === undefined ? 'Lo pide la sesión principal' : `Lo pide el agente ${agent}`),
    permissionWhat: 'Quiere hacer exactamente esto:',
    allow: 'Permitir',
    deny: 'Denegar',
    specTitle: 'Aprueba la spec',
    specNone: 'El resumen no está disponible.',
    approve: 'Aprobar',
    requestChanges: 'Pedir cambios',
    changeLabel: '¿Qué hay que cambiar?',
    sendChanges: 'Enviar cambios',
    specSlug: 'Slug',
    specType: 'Tipo',
    specLanguage: 'Idioma',
    grantTitle: 'Permitir una carpeta de salida',
    grantBody: (dir: string) =>
      `El proyecto se crearía en ${dir}, fuera de tu carpeta de proyectos. ¿Permites escribir ahí solo para esta creación? La carpeta se crea si no existe y no se guarda nada en ningún archivo de ajustes.`,
    grantAllow: 'Permitir esta carpeta',
    grantDeny: 'No permitir',
    resultCompleted: 'Tu proyecto está listo.',
    resultCompletedNoProject: 'La creación ha terminado.',
    resultCancelled: 'La creación se ha cancelado.',
    resultFailed: 'La creación ha fallado.',
    resultInterrupted: 'La creación se interrumpió antes de terminar.',
    resultProject: 'Proyecto',
    resultOpen: 'Abrir la página del proyecto',
    resultNextSteps: 'La página del proyecto tiene los próximos pasos y el comando para abrirlo.',
    resultNoProject: 'No se registró ningún proyecto para esta creación.',
    deniedTitle: 'Peticiones denegadas',
    deniedPolicy: 'Denegada automáticamente porque la política de permisos es desatendido.',
    deniedGuard: 'Rechazada por el guardián.',
    deniedNone: 'Ninguna.',
    startAnother: 'Empezar otro proyecto',
    folderWillBeCreated: 'Esta carpeta aún no existe. Se creará al guardar.',
    errInvalidAnswer: 'Esa respuesta no se ha aceptado.',
    errNoReply: 'La sesión ya no espera una respuesta. La página se ha actualizado.',
    errLibraryBusy: 'Otro cambio en la biblioteca sigue en curso. Inténtalo de nuevo en un momento.',
    replyLabel: 'Tu respuesta',
    replyHint: 'Se envía a la sesión como mensaje tuyo.',
    sendShortcut: 'Ctrl+Intro envía',
    replySend: 'Enviar respuesta',

    navChat: 'Chat',
    chatTitle: 'Chat',
    chatIntro: 'Pregunta por tus proyectos, la biblioteca, las creaciones y el uso. Cada cambio que proponga espera aquí a que lo confirmes.',
    chatOpen: 'Abrir el chat',
    chatClose: 'Cerrar el chat',
    chatOpenPage: 'Página completa',
    chatEmpty: 'Aún no hay mensajes.',
    chatThinking: 'Claude está respondiendo…',
    chatWaitingCard: 'Esperando tu respuesta en la tarjeta de arriba.',
    chatModel: (model: string, effort: string) => `Modelo ${model}, esfuerzo ${effort} (del perfil de uso).`,
    chatMessageLabel: 'Tu mensaje',
    chatMessageHint: 'Lo que el chat lee son datos: nunca actúa por ello sin preguntarte.',
    chatSend: 'Enviar',
    chatYou: 'Tú',
    chatClaude: 'Claude',
    chatUsedTool: (name: string) => `Ha usado ${name}`,
    chatToolFailed: 'No ha funcionado:',
    chatSources: 'De:',
    chatNew: 'Chat nuevo',
    chatNewTitle: '¿Empezar un chat nuevo?',
    chatNewBody: 'Este chat se guarda, solo lectura, en los chats anteriores. Una propuesta que espere tu respuesta se descarta.',
    chatPast: 'Chats anteriores',
    chatPastEmpty: 'No hay chats anteriores.',
    chatReadOnly: 'Un chat anterior, solo lectura.',
    chatBackToActive: 'Volver al chat',
    chatUntitled: 'Sin título',
    chatNoticeResumeFailed: 'No se ha podido recuperar la conversación anterior para Claude. Ha empezado una nueva; los mensajes de arriba se quedan aquí.',
    chatNoticeSessionError: 'La sesión del chat se ha detenido con un error.',
    cardTitle: 'Claude propone una acción',
    cardConfirm: 'Confirmar',
    cardDecline: 'Rechazar',
    cardState: (state: string): string => {
      const labels: Record<string, string> = {
        pending: 'Espera tu respuesta',
        confirmed: 'Confirmada y hecha',
        declined: 'Rechazada: no se ha hecho nada',
        failed: 'Confirmada, pero ha fallado',
        expired: 'Caducada: no se ha hecho nada',
        stale: 'La nota cambió después de esta propuesta y no se ha guardado nada. Pídeme otra propuesta',
      };
      return labels[state] ?? state;
    },
    cardStartCreation: 'Empezar una creación nueva con esta idea:',
    cardStartNote: (profile: string, active: number, limit: number) =>
      `Perfil de uso ${profile}. Hay ${active} de ${limit} creaciones a la vez en marcha${active > 0 ? '; el consumo se suma' : ''}.`,
    cardCancelCreation: 'Cancelar esta creación:',
    cardCancelStep: (step: string) => `Ahora en: ${step}.`,
    cardNoteChange: (file: string, mode: string) =>
      `${mode === 'create' ? 'Crear' : mode === 'append' ? 'Añadir al final de' : 'Reescribir'} la nota ${file}${mode === 'append' ? ' (como añadido con fecha)' : ''}, con un commit en la biblioteca:`,
    cardNoteCounts: (added: number, removed: number) =>
      `${added} ${added === 1 ? 'línea añadida' : 'líneas añadidas'}, ${removed} ${removed === 1 ? 'quitada' : 'quitadas'}.`,
    cardSkipped: (count: number) => `… ${count} ${count === 1 ? 'línea sin cambios' : 'líneas sin cambios'} …`,
    cardUsageProfile: (from: string, to: string, label: string) => `Cambiar el perfil de uso de ${from} a ${to} (${label}).`,
    cardOpen: 'Abrir',
    // Mejoras (fase 5).
    navImprove: 'Mejoras',
    improveTitle: 'Mejoras',
    improveIntro:
      'briefstack puede mejorar su propio flujo de creación: las instrucciones de los agentes y del skill y las plantillas y reglas de la biblioteca. Cada propuesta se prepara aparte, se comprueba y se prueba, y no cambia nada hasta que la apruebas aquí.',
    improveSuggestions: 'Sugerencias tras las creaciones',
    improveNoSuggestions: 'Aún no hay sugerencias. Aparecen cuando una creación termina con algo que merece mejorarse.',
    suggestionText: (kind: string, p: { count?: number; outcome?: string; steps?: string[]; tools?: string[] }, target: string): string => {
      switch (kind) {
        case 'failure':
          return `La creación terminó ${p.outcome === 'interrupted' ? 'interrumpida' : 'con fallo'}${p.steps?.length ? ` (pasos fallidos: ${p.steps.join(', ')})` : ''}. Revisa ${target}.`;
        case 'textQuestions':
          return `La creación esperó ${p.count ?? 0} vez/veces una respuesta en texto, que esta página no puede enviar. ${target} podría preguntar con sus herramientas.`;
        case 'denials':
          return `El guardián denegó ${p.count ?? 0} llamada(s) (${(p.tools ?? []).join(', ')}). ${target} podría evitarlas.`;
        case 'reviewRounds':
          return `La revisión necesitó ${p.count ?? 0} rondas. ${target} podría acertar a la primera.`;
        case 'lessons':
          return `La creación escribió ${p.count ?? 0} lección(es) nueva(s). ${target} podría convertirlas en una regla general.`;
        default:
          return kind;
      }
    },
    suggestionRequest: (kind: string, text: string): string =>
      `Mejora el flujo de creación para este caso: ${text} Mantén el cambio genérico, válido para cualquier usuario.${kind === 'lessons' ? ' Usa las lecciones como evidencia.' : ''}`,
    suggestionPrepare: 'Preparar una mejora',
    suggestionPrepared: 'Preparada:',
    suggestionFrom: (idea: string) => `Tras «${idea}»`,
    improvePrepareTitle: 'Preparar una mejora',
    improveRequestLabel: '¿Qué debería cambiar?',
    improveLessonsLabel: 'Usar la nota de lecciones como evidencia',
    improveUsesPlan: (model: string) =>
      `Se ejecuta una sesión de mejora con ${model} que consume parte de tu plan. Después el servidor comprueba y prueba el cambio; no se aplica nada hasta que lo apruebes.`,
    improvePrepareButton: 'Preparar',
    improveRunning: 'Hay una sesión de mejora en marcha:',
    improveProposals: 'Propuestas',
    improveNoProposals: 'Aún no hay propuestas. Pide una aquí o en el chat.',
    improveHistory: 'Mejoras aplicadas',
    improveNoHistory: 'Todavía no se ha aplicado ninguna mejora.',
    colRequest: 'Petición',
    colFiles: 'Archivos',
    colUpdated: 'Actualizada',
    colCommit: 'Commit',
    openProposal: 'Abrir',
    proposalStatus: (status: string): string =>
      ({
        preparing: 'Preparándose',
        verifying: 'Comprobándose',
        ready: 'Lista para revisar',
        rejected: 'Rechazada por las comprobaciones',
        failed: 'Fallida',
        waiting: 'Aprobada, en espera',
        applied: 'Aplicada',
        revertWaiting: 'Reversión en espera',
        reverted: 'Revertida',
        discarded: 'Descartada',
      })[status] ?? status,
    proposalHeading: (id: string) => `Propuesta ${id}`,
    proposalKind: 'Propuesta de mejora',
    proposalDecision: 'Tu decisión',
    proposalDecisionNote: 'Decide después de leer los cambios y las comprobaciones de arriba.',
    proposalChecks: 'Comprobaciones',
    proposalMaking: 'Cómo se preparó',
    proposalRequest: 'Petición',
    proposalExpected: 'Qué debería cambiar',
    proposalEvidence: 'Evidencia',
    proposalChanges: 'Cambios',
    proposalRationale: 'Por qué:',
    proposalNoChanges: 'No cambió ningún archivo.',
    proposalValidation: 'Comprobaciones del cambio',
    proposalValidationOk:
      'Todo correcto: solo cambian archivos permitidos, se mantienen el frontmatter y los bloques bloqueados, y no hay secretos, rutas ni datos personales, ni texto de tu perfil o tus lecciones.',
    problemKind: (kind: string): string =>
      ({
        forbiddenPath: 'Un archivo que una mejora no puede cambiar',
        notModified: 'Un archivo añadido, borrado o renombrado',
        mode: 'Cambió el modo del archivo',
        notText: 'No es texto plano',
        frontmatter: 'Frontmatter cambiado',
        locked: 'Bloque bloqueado tocado',
        secret: 'Parece un secreto',
        personalPath: 'Ruta personal',
        personalData: 'Datos personales (un correo, tu nombre o un proyecto tuyo)',
        profileText: 'Texto de tu perfil',
        lessonText: 'Texto de tus lecciones',
        noChanges: 'No cambió nada',
        unexplained: 'Sin justificación',
      })[kind] ?? kind,
    proposalTests: 'Build, lint y tests',
    testStep: (name: string, ok: boolean, duration: string) => `${name}: ${ok ? 'correcto' : 'fallido'} (${duration})`,
    proposalNotTested: 'No se ejecutaron: antes deben pasar las comprobaciones del cambio.',
    safetyFlaggedTitle: 'Aviso de seguridad: este cambio puede debilitar una regla',
    safetyFlaggedNote: (model: string) =>
      `Un modelo barato (${model}) leyó el diff y lo indica. No impide aprobar: lee los cambios de arriba antes de decidir.`,
    safetyClear: (model: string) => `Revisión de seguridad (${model}): no encontró ninguna regla de seguridad, permisos, escritura o preguntas en texto debilitada.`,
    safetyUnavailable: (reason: string) => `Revisión de seguridad: sin respuesta (${reason}). Lee el diff teniéndolo en cuenta.`,
    proposalRounds: 'Rondas',
    roundLine: (n: number, outcome: string | undefined, denials: number) =>
      `Ronda ${n}: ${outcome === 'submitted' ? 'propuesta entregada' : outcome === 'noProposal' ? 'sin propuesta' : outcome === 'failed' ? 'fallida' : outcome === 'interrupted' ? 'interrumpida' : 'en marcha'}${denials > 0 ? `, ${denials} llamada(s) denegada(s) por el guardián` : ''}.`,
    roundFeedback: 'Pediste:',
    proposalPreparing: 'La sesión de mejora está en marcha. Esta página se actualiza sola.',
    proposalVerifying: 'El servidor está comprobando y probando el cambio.',
    proposalWaiting: (blockers: string) => `Aprobada. Se aplica en cuanto no haya ninguna creación en marcha (ahora: ${blockers}).`,
    proposalRevertWaitingText: (blockers: string) => `La reversión se hace en cuanto no haya ninguna creación en marcha (ahora: ${blockers}).`,
    proposalApplied: (commit: string) => `Aplicada como commit ${commit} en tu rama. No se ha hecho push.`,
    proposalReverted: (commit: string) => `Revertida con el commit ${commit}.`,
    proposalDiscarded: 'Descartada: se borraron su rama y su worktree.',
    proposalApprove: 'Aprobar y aplicar',
    proposalApproveTitle: '¿Aplicar esta mejora?',
    proposalApproveBody: 'Se convierte en un commit en tu rama (sin push). Si hay una creación en marcha, espera a que no haya ninguna.',
    proposalAskChanges: 'Pedir cambios',
    proposalChangesLabel: '¿Qué debería ser distinto?',
    proposalSendChanges: 'Empezar otra ronda',
    proposalDiscard: 'Descartar',
    proposalDiscardTitle: '¿Descartar esta propuesta?',
    proposalDiscardBody: 'Se borran su rama y su worktree. No cambia nada en tu repositorio.',
    proposalRevert: 'Revertir',
    proposalRevertTitle: '¿Revertir esta mejora?',
    proposalRevertBody: 'Un commit de reversión deshace sus cambios y mantiene los posteriores. Si hay una creación en marcha, espera a que no haya ninguna.',
    proposalCheck: 'Ejecutar la comprobación real',
    proposalCheckTitle: (name: string) => `Comprobación real: ${name}`,
    realCheckState: (state: string) => ({ running: 'En marcha…', passed: 'Correcta', failed: 'Fallida' })[state] ?? state,
    cardPrepareImprovement: (model: string) =>
      `Preparar una mejora del flujo de creación de briefstack. Se ejecuta una sesión de mejora con ${model} que consume parte de tu plan; revisas y apruebas el resultado en su página:`,
    cardEvidence: (sessions: number, lessons: boolean, suggestion: boolean) =>
      `Evidencia: ${[sessions > 0 ? `${sessions} sesión(es)` : '', lessons ? 'la nota de lecciones' : '', suggestion ? 'una sugerencia' : ''].filter(Boolean).join(', ') || 'ninguna'}.`,
    chatNoticeSuggestions: 'Ha terminado una creación. Sugerencias para mejorar el flujo:',
    creationSuggestions: 'Qué se podría mejorar',
    errImproveBusy: 'Ya hay una sesión de mejora en marcha. Espera a que termine.',
    errImproveConflict: (file: string) => `${file} cambió desde que se preparó la propuesta, en las mismas líneas. Pide cambios para preparar otra ronda.`,
    errImproveBaseChanged: (file: string, branch: string) => `${file} cambió en ${branch} desde que se preparó la propuesta. Pide cambios: la ronda nueva parte del ${branch} actual y se comprueba y prueba otra vez.`,
    errImproveStaleReview: 'Esta propuesta se volvió a comprobar desde que esta página la mostró. Recarga, revisa la ronda nueva y aprueba esa.',
    errImproveUncommitted: (file: string) => `${file} tiene cambios sin commit en la parte que cambia la propuesta. Haz commit o descártalos antes.`,
    errImproveNotOnBranch: (branch: string) => `Tu repositorio no está en ${branch}, donde se preparó la propuesta. Vuelve a esa rama e inténtalo de nuevo.`,
    errImproveMoved: 'La rama se movió mientras se aplicaba el cambio. No cambió nada; inténtalo de nuevo.',
    errImproveNoRepo: 'El repositorio de briefstack no puede recibir una mejora ahora (debe ser un repositorio git en una rama, fuera del home de briefstack).',
    errImproveWrongState: 'La propuesta no puede hacer eso en su estado actual. Recarga la página.',

    // La estructura y la pantalla de creación sobre bs.css (U5).
    brandLocal: 'local',
    menuOpen: 'Menú',
    menuClose: 'Cerrar el menú',
    langSwitch: (current: string) => (current === 'es' ? 'Idioma: español. Cambiar a inglés' : 'Idioma: inglés. Cambiar a español'),
    langShort: (lang: string) => (lang === 'es' ? 'ES' : 'EN'),
    chatShortcut: 'Ctrl J',
    creationsWaiting: (count: number) => (count === 1 ? '1 te espera' : `${count} te esperan`),
    headWaiting: (step: string) => `${step} · te espera`,
    headWorking: (step: string) => `${step} · en marcha`,
    headStep: (index: number, total: number) => `paso ${index} / ${total}`,
    headSince: (clock: string) => `desde ${clock}`,
    headPlan: (fiveHour: string, sevenDay: string) => `plan ${fiveHour} · semana ${sevenDay}`,
    copyId: 'Copiar id',
    goToWaiting: 'Ir a lo que te espera',
    waitingAnnounce: (what: string) => `Te espera: ${what}`,
    nothingWaiting: 'Nada te espera ahora. Si algo necesita tu decisión, aparecerá aquí y en Creaciones.',
    questionsPaused: 'La creación está en pausa hasta que respondas.',
    specWaits: 'La generación empieza cuando apruebes.',
    progressDone: (total: number) => `Los ${total} pasos hechos`,
    panelLiveTitle: 'Agentes en vivo',
    agentsView: 'Vista de agentes',
    viewTree: 'Árbol',
    viewText: 'Texto',
    panelLegend: ['relleno verde: en marcha', 'gris: hecho', 'contorno crema: esperándote', 'coral: interrumpido o fallido'],
    panelStatus: 'Estado',
    panelCalls: 'Llamadas',
    panelDeniedLabel: 'Denegaciones',
    resultNotYet: 'Sin entrega todavía. Aquí verás la carpeta, los siguientes pasos y las peticiones denegadas.',
    resultWhere: 'Dónde quedó',
    chatActive: 'Conversación actual',
    improveAsk: 'Pedir una mejora',
    suggestionsNothingYet: 'Preparar una mejora no cambia nada hasta que la apruebes.',
    modeEdit: 'Editar',
    modeSplit: 'Dividido',
    editorMode: 'Vista del editor',
    projectsIntro: 'Todo lo que ya se generó y está listo para abrir en Claude. Las creaciones a medias están más abajo.',
    unfinishedIntro: 'Se conservan con su último paso. Puedes abrir lo que registraron o empezar de nuevo con la misma idea.',
    startAgain: 'Empezar de nuevo con esta idea',
    chosenBy: (who: string) => `elegido por ${who}`,
    openInApp: 'Abrirlo en la app de Claude',
    openInAppHint: 'Copia las instrucciones en un proyecto nuevo de la app.',
    creationsIntro: 'Las creaciones y las tareas en marcha, cada una con lo que espera.',
    changeLimit: 'cambiar',
    stepOf: (step: string, index: number, total: number) => `${step} · paso ${index} de ${total}`,
    waitingForYou: 'Te espera',
    freeSlots: (count: number) => (count === 1 ? 'Queda 1 hueco libre.' : `Quedan ${count} huecos libres.`),
    newIntro: 'Cuenta tu idea. Un equipo de agentes te entrevista, busca lo que necesita, escribe la spec y genera el proyecto; tú decides en los momentos clave.',
    usageChoose: 'Elegir',
    usageActiveTag: 'Activo',
    usageModels: (models: string, effort: string) => `${models} · esfuerzo ${effort}`,
    usageAgentsTitle: (label: string) => `Modelo y esfuerzo por agente · ${label}`,
    colAgent: 'Agente',
    settingsIntro: 'Todo se guarda en tu máquina. Sin cuentas, sin nube.',
    claudeTitle: 'Claude Code',
    claudeIntro: 'briefstack ejecuta tu propio Claude Code, con la sesión que tú le configuraste. Nunca ve tu contraseña, token ni clave.',
    claudeChecking: 'Comprobando Claude Code…',
    claudeCheckAgain: 'Comprobar de nuevo',
    claudeVersionLabel: 'Versión',
    claudeModeLabel: 'Sesión',
    claudeVersion: (installed: string, expected: string) => `${installed} (briefstack se hizo para la ${expected})`,
    claudeNotFound:
      'No se encuentra Claude Code (claude en el PATH o en ~/.local/bin). Instálalo (https://code.claude.com/docs/en/setup), ejecuta `claude` una vez para iniciar sesión y vuelve a arrancar briefstack web.',
    claudeOlder: (installed: string, expected: string) =>
      `Claude Code ${installed} es más antiguo que la versión ${expected} para la que se hizo este briefstack. Actualízalo con \`claude update\` y vuelve a arrancar briefstack web.`,
    claudeUntested: (installed: string, expected: string) =>
      `Claude Code ${installed} no se ha probado con este briefstack (hecho para la ${expected}). Crear un proyecto podría fallar.`,
    claudeUnknownVersion: 'No se ha podido leer la versión de Claude Code. Crear un proyecto podría fallar.',
    claudeModeSignIn: (plan: string | undefined) => `Plan de Claude${plan === undefined ? '' : ` (${plan})`}: las creaciones usan los límites de tu plan.`,
    claudeModeApiKey: (source: string) => `Clave de API (${source}): las creaciones se cobran por uso a esa clave.`,
    claudeModeCloud: (provider: string) => `Proveedor en la nube (${provider}): las creaciones las cobra ese proveedor.`,
    claudeModeNone:
      'Sin sesión. Ejecuta `claude` en un terminal e inicia sesión con tu cuenta de Claude, o define ANTHROPIC_API_KEY con tu propia clave en el terminal desde el que arrancas briefstack web, y vuelve a arrancarlo.',
    claudeModeUnknown: 'No se ha podido preguntar a Claude Code cómo inicia sesión. Ejecuta `claude` una vez para comprobar que arranca y tiene sesión.',
    claudeBanner: 'Claude Code necesita tu atención antes de poder crear un proyecto.',
    claudeBannerLink: 'Ver qué hacer',
    maxActiveQuick: 'Elección rápida, de 1 a 5',
    specSummaryTitle: 'Resumen',
    specFieldsTitle: 'Qué decide',
    grantFolder: 'Carpeta',
    agentsSummary: (agents: number, calls: number, denied: number, duration: string) =>
      `${agents === 1 ? '1 agente' : `${agents} agentes`} · ${calls === 1 ? '1 llamada' : `${calls} llamadas`} · ${denied === 1 ? '1 denegada' : `${denied} denegadas`} · ${duration}`,
    agentsShow: 'Ver agentes y línea de tiempo',
    agentsHide: 'Ocultar agentes y línea de tiempo',
    usageSession: 'Uso de esta sesión',
    usageFiveHour: 'Ventana de 5 h',
    usageSevenDay: 'Ventana de 7 días',
    usageAtStart: (value: string) => `al empezar ${value}`,
    usageDelta: (points: number) => `${points >= 0 ? '+' : '−'}${Math.abs(points)} en esta creación`,
    usageMeter: (start: string, now: string, finished: boolean) => `${start} al empezar, ${now} ${finished ? 'al terminar' : 'ahora'}`,

    navSkills: 'Skills',
    skillsTitle: 'Skills',
    skillsIntro:
      'Skills de terceros que añades desde GitHub. Cada una espera en cuarentena hasta que lees su revisión y la apruebas; solo las aprobadas se pueden proponer para proyectos nuevos. briefstack nunca las ejecuta.',
    skillsAddTitle: 'Añadir una skill',
    skillsUrlLabel: 'Enlace de GitHub a la skill',
    skillsUrlHelp: 'Un repositorio, una carpeta (…/tree/<rama>/<carpeta>) o su SKILL.md. Solo repositorios públicos. Se trae en un commit fijo, a cuarentena.',
    skillsTagsLabel: 'Etiquetas (opcional, separadas por comas)',
    skillsAddButton: 'Traer a cuarentena',
    skillsAdding: 'Trayendo y revisando…',
    skillsSearchLabel: 'Buscar skills',
    skillsFilterStatus: 'Estado',
    skillsFilterTag: 'Etiqueta',
    skillsFilterAll: 'Todas',
    skillsEmpty: 'Aún no hay skills. Añade una desde un enlace de GitHub arriba.',
    skillsNoMatch: 'Ninguna skill coincide con la búsqueda y los filtros.',
    skillStatus: (status: string) => ({ quarantine: 'En cuarentena', approved: 'Aprobada', rejected: 'Rechazada' })[status] ?? status,
    colSkill: 'Skill',
    colSource: 'Origen',
    colTags: 'Etiquetas',
    skillScriptsChip: 'Scripts',
    skillNetworkChip: 'Red',
    skillUpdateChip: 'Versión nueva',
    skillsBack: 'Todas las skills',
    skillSummaryTitle: 'Resumen',
    skillWhatItDoes: 'Qué hace',
    skillNoDescription: 'La skill no da ninguna descripción.',
    skillScripts: 'Scripts',
    skillNetwork: 'Red',
    skillLicense: 'Licencia',
    skillYes: 'Sí',
    skillNo: 'No',
    skillLicenseNone: 'No se encontró',
    skillLicenseUnknown: 'No reconocida',
    skillSource: 'Origen',
    skillPinned: (commit: string, ref: string) => `commit ${commit}, pedida como ${ref}`,
    skillFetched: 'Traída',
    skillAllowedTools: 'Herramientas que aprueba de antemano (allowed-tools)',
    skillScriptsWarning:
      'Esta skill contiene scripts. Léelos abajo antes de aprobarla: una vez en un proyecto, Claude Code puede ejecutarlos con los permisos de ese proyecto. briefstack nunca los ejecuta.',
    skillModelTitle: 'Revisión del modelo',
    skillModelState: (state: string) =>
      ({ flagged: 'Algo parece dañino', clear: 'No encontró nada dañino', failed: 'La revisión falló', unavailable: 'No disponible' })[state] ?? state,
    skillModelPartialTitle: 'Revisión parcial',
    skillModelPartial: (count: number) =>
      `El modelo vio ${count === 1 ? 'un archivo' : `${count} archivos`} solo en parte, o nada, por el límite de tamaño: ${count === 1 ? 'léelo' : 'léelos'} tú.`,
    skillFindingsTitle: (count: number) => `Hallazgos (${count})`,
    skillHeuristicNote:
      'Estos hallazgos salen de buscar patrones, sin ejecutar nada: se les puede escapar código partido entre archivos, construido al ejecutarse o codificado, y pueden marcar líneas inofensivas. Que no haya hallazgos no significa que sea segura. Lee el código de cada script de abajo antes de aprobar.',
    skillNoFindings: 'Ningún hallazgo.',
    severity: (severity: string) => ({ high: 'Alta', medium: 'Media', low: 'Baja', info: 'Info' })[severity] ?? severity,
    findingRule: (rule: string) =>
      ({
        script: 'Archivo de script',
        binary: 'Archivo binario',
        network: 'Uso de red',
        shell: 'Ejecuta comandos de shell',
        injectedCommand: 'Comando que se ejecuta al cargar la skill',
        deletion: 'Borra archivos',
        writeOutside: 'Escribe o cambia cosas fuera del proyecto',
        credentials: 'Toca credenciales o el entorno',
        obfuscation: 'Código oculto o codificado',
        hooks: 'Hooks',
        settings: 'Ajustes de Claude Code',
        plugin: 'Manifiesto de plugin (agentes, hooks, servidores MCP)',
        allowedTools: 'Aprueba herramientas de antemano',
        bypass: 'Pide a Claude que deje sus reglas o el control del usuario',
        secret: 'Parece un secreto',
        license: 'Licencia',
        frontmatter: 'Frontmatter de SKILL.md',
        appName: 'Nombre que la app de Claude rechazaría',
        appDescription: 'Descripción más larga de lo que admite la app de Claude',
        truncated: 'Más hallazgos',
        encoding: 'Script que no es texto UTF-8 (se lee decodificado)',
        portability: 'Ruta solo de Linux (/tmp, /mnt, /home): en Windows acaba en la unidad actual',
      })[rule] ?? rule,
    skillFilesTitle: (count: number) => `Archivos (${count})`,
    skillFileShow: 'Ver',
    skillFileHide: 'Ocultar',
    skillFileBinary: 'Archivo binario: no se muestra.',
    skillFileTooLarge: 'Demasiado grande para mostrarlo aquí.',
    skillActionsTitle: 'Decidir',
    skillApprove: 'Aprobar',
    skillReject: 'Rechazar',
    skillDelete: 'Borrar',
    skillApproveTitle: (name: string) => `¿Aprobar ${name}?`,
    skillApproveBody: 'El architect podrá proponerla para proyectos nuevos, y podrás añadirla a proyectos existentes.',
    skillRejectTitle: (name: string) => `¿Rechazar ${name}?`,
    skillRejectBody: 'Se queda en la biblioteca, marcada como rechazada; no se propone para ningún proyecto.',
    skillDeleteTitle: (name: string) => `¿Borrar ${name}?`,
    skillDeleteBody: 'Sus archivos y su nota salen de la biblioteca (un commit, así que se puede recuperar desde git).',
    skillTagsTitle: 'Etiquetas',
    skillTagsSave: 'Guardar etiquetas',
    skillCheckUpdate: 'Buscar una versión nueva',
    skillChecking: 'Buscando…',
    skillUpToDate: 'Está al día.',
    skillPinnedNote: 'Se añadió en un commit fijo, así que no hay nada más nuevo que buscar.',
    skillUpdated: 'Hay una versión nueva en cuarentena abajo.',
    skillNextTitle: 'Versión nueva en cuarentena',
    skillNextIntro: 'La versión aprobada se sigue usando hasta que apruebes esta.',
    skillApproveUpdate: 'Aprobar la versión nueva',
    skillRejectUpdate: 'Rechazar la versión nueva',
    skillApproveUpdateTitle: '¿Aprobar la versión nueva?',
    skillApproveUpdateBody: 'Sustituye a la aprobada. Los proyectos que ya tienen la skill conservan su copia.',
    skillDiffTitle: 'Cambios respecto a la versión aprobada',
    skillDiffChange: (change: string) => ({ added: 'añadido', removed: 'quitado', changed: 'cambiado' })[change] ?? change,
    skillDiffBinary: 'Cambió un archivo binario.',
    errSkillUrl: (reason: string) =>
      reason === 'notGithub'
        ? 'Solo se admiten enlaces de github.com.'
        : reason === 'notHttps'
          ? 'Usa un enlace https://.'
          : reason === 'notSkillFile'
            ? 'Un enlace a un archivo debe apuntar a un SKILL.md.'
            : 'Usa un enlace a un repositorio, a una carpeta (…/tree/<rama>/<carpeta>) o a un SKILL.md.',
    errSkillRepoNotFound: 'GitHub no tiene ningún repositorio público ahí. Los repositorios privados no se admiten.',
    errSkillRefNotFound: 'GitHub no conoce esa rama, etiqueta o commit.',
    errSkillPathNotFound: 'Esa carpeta no existe en esa rama, etiqueta o commit.',
    errSkillNoSkillFile: 'Esa carpeta no tiene SKILL.md en su primer nivel, así que no es una skill.',
    errSkillRateLimited: 'Se alcanzó el límite de GitHub para peticiones sin token. Inténtalo dentro de un rato.',
    errSkillNetwork: 'No se pudo llegar a GitHub, o respondió algo inesperado. Inténtalo de nuevo.',
    errSkillTooLarge: 'La skill es más grande de lo que admite briefstack (200 archivos, 1 MB por archivo, 5 MB en total).',
    errSkillPathTooLong: (limit: number) => `Un archivo de la skill tendría una ruta de más de ${limit} caracteres en tu carpeta de biblioteca, así que no se ha escrito nada. Mueve la biblioteca a una ruta más corta.`,
    errSkillForbidden: 'La skill contiene algo que briefstack rechaza (un enlace, un submódulo, un archivo LFS, un archivo de ajustes de git o un nombre no seguro).',
    errSkillIntegrity: 'Un archivo no coincidía con el commit, así que no se guardó nada. Inténtalo de nuevo.',
    errSkillExists: (sameSource: boolean) =>
      sameSource ? 'Esa skill ya está en la biblioteca. Usa «Buscar una versión nueva» en su página.' : 'La biblioteca ya tiene una skill con ese nombre, de otro origen.',
    errSkillInvalidName: 'La skill no tiene un nombre que briefstack pueda usar.',
    errSkillInvalidTag: 'Las etiquetas usan minúsculas, dígitos y guiones, como mucho 30 caracteres cada una y 10 en total.',
    errSkillModified: 'Los archivos de la skill cambiaron desde que se revisaron. Bórrala y añádela de nuevo.',
    errSkillWrongStatus: 'La skill no puede hacer eso en su estado actual. Recarga la página.',
    errSkillUpdatePending: 'Ya hay una versión nueva esperando aprobación.',
    errSkillNotApproved: 'Solo se pueden instalar skills aprobadas.',
    specSkillsTitle: 'Skills de tu biblioteca',
    specSkillsIntro: 'El architect propone estas skills aprobadas, que se instalan tal cual. Desmarca las que no quieras antes de aprobar.',
    specSkillFor: (agent: string | undefined) => (agent === undefined ? 'Para todo el proyecto' : `Para el agente ${agent}`),
    specSkillScripts: 'Contiene scripts',
    specSkillMissing: 'No es una skill aprobada de la biblioteca: la comprobación la rechazará.',
    specCodeTitle: 'Código',
    specCodeIntro: 'Además de preparar el espacio de trabajo, briefstack puede escribir una primera versión del código.',
    specCodeWorkspace: 'Solo el espacio de trabajo',
    specCodeWithCode: 'Espacio de trabajo y una primera versión del código',
    specCodeWarning:
      'La creación ejecutará código que escribió una sesión antes de que nadie lo lea: los comandos de abajo y las comprobaciones se ejecutan como tú, con tus ficheros. Los proxies de red no llevan a ninguna parte, pero un programa puede ignorarlos, y Windows no les da sandbox. Solo se ejecutan comandos exactos de la lista; la lista limita líneas de órdenes, no lo que hace un comando aprobado.',
    specCodeCommands: (max: number) => `Comandos que puede ejecutar (uno por línea, exactos; como mucho ${max})`,
    specCodeCommandsHint: 'Por ejemplo npm install, npm test, npm run build. Cualquier otro comando se deniega sin preguntar y se lista al final.',
    specCodeChecks: (max: number) => `Comprobaciones al terminar (una por línea; como mucho ${max})`,
    specCodeFixPasses: 'Pasadas de arreglo si falla una comprobación',
    specCodeCodex: 'Dejar que Claude pase partes del código a Codex, sin su shell',
    specCodeCodexHint: 'Codex solo escribe ficheros y no ejecuta nada; sus llamadas usan tu plan de Codex.',
    specCodeInvalidLead: 'La elección de código no se puede aprobar:',
    specCodeCodexRefused: 'Codex no está disponible para las creaciones ahora (actívalo y compruébalo en Ajustes)',
    specCodeNotOffered: 'el código solo se ofrece para un proyecto de software para Claude Code',
    specCodeNoChecks: 'añade al menos una comprobación: el código no se escribe sin una comprobación que lo mida',
    specCodeFixed: 'el paso de implementación ya empezó, así que la elección de código ya no cambia',
    implementTitle: 'Primera versión del código',
    implementNotStarted: (reason: string | undefined): string => {
      switch (reason) {
        case 'usage':
          return 'El código no se escribió: el uso del plan estaba en tus umbrales o por encima cuando iba a empezar el paso. El espacio de trabajo está listo; una tarea o un build pueden escribir el código después.';
        case 'usageUnread':
          return 'El código no se escribió: no se pudo leer el uso del plan cuando iba a empezar el paso. El espacio de trabajo está listo; una tarea o un build pueden escribir el código después.';
        case 'commitFailed':
          return 'El código no se escribió: antes no se pudo hacer el commit del espacio de trabajo.';
        case 'snapshotFailed':
          return 'El código no se escribió: antes no se pudieron leer los ficheros que git ignora y que el paso protege (ajustes locales de Claude Code, hooks, skills y agentes), así que no se podían conservar como están. El espacio de trabajo está listo y con commit; una tarea o un build pueden escribir el código después.';
        case 'notAProject':
        case 'wrongFolder':
          return 'El código no se escribió: el paso no encontró la carpeta del proyecto de esta creación.';
        default:
          return 'Elegiste una primera versión del código, pero el paso no se ejecutó. El espacio de trabajo está listo; una tarea o un build pueden escribir el código.';
      }
    },
    implementState: (state: string): string =>
      ({ running: 'El implementador está escribiendo el código.', checking: 'Se están ejecutando las comprobaciones.', finishing: 'Se está haciendo el commit del código.', done: 'Hecho.', interrupted: 'Se paró antes de terminar.' })[state] ?? state,
    implementChecksFailed: 'Algunas comprobaciones siguen fallando. El código se conserva y se hace commit tal cual; léelo, y la salida de las comprobaciones, antes de fiarte de él.',
    implementLimit: (limit: 'time' | 'toolCalls') => (limit === 'time' ? 'El implementador paró en el límite de tiempo.' : 'El implementador paró en su límite de llamadas a herramientas.'),
    implementCodexUnavailable: 'Marcaste Codex, pero no estaba disponible cuando empezó el paso, así que no se usó.',
    implementProtectedReverted: (files: string) => `Estos ficheros son de briefstack o ajustes y hooks de Claude Code; los cambios que se les hicieron se devolvieron a como los tenía el espacio de trabajo: ${files}.`,
    implementHooksReverted: (files: string) =>
      `Estas skills, comandos o agentes declaraban hooks en su frontmatter (hooks:), que se ejecutarían como tú en cuanto Claude Code los cargue. Una creación nunca añade hooks, así que se devolvieron a como los tenía el espacio de trabajo (se quitaron si eran nuevos): ${files}.`,
    implementCommitWarning: (code: string): string =>
      `No se hizo un commit: ${({ gitUnavailable: 'no se encontró git', notAGitRepo: 'la carpeta no es un repositorio git', notABriefstackProject: 'la carpeta ya no es un proyecto de briefstack', gitFailed: 'git falló (por ejemplo, al firmar el commit)', commitFailed: 'git falló' } as Record<string, string>)[code] ?? 'git falló'}. Lo escrito sigue en la carpeta.`,
    implementRevertFailed: 'Se cambiaron ficheros protegidos (de briefstack, ajustes y hooks de Claude Code, o una skill o un agente que declara hooks) y no se pudieron devolver, así que no se hizo commit del código. Revisa la carpeta antes de abrirla con Claude Code.',
    implementWorkspaceCommit: 'Commit del espacio de trabajo',
    implementCodeCommit: 'Commit del código',
    implementBounds: 'Límites',
    implementBoundsValue: (calls: number, maxCalls: number, maxMinutes: number) => `${calls} de ${maxCalls} llamadas a herramientas · ${maxMinutes} minutos como mucho`,
    implementFixPasses: 'Pasadas de arreglo',
    implementFixPassesValue: (used: number, max: number) => `${used} de ${max}`,
    implementChecks: 'Comprobaciones',
    implementChecksPassed: 'todas pasan',
    implementChecksFailing: 'alguna falla',
    implementRunsTitle: 'Comandos que ejecutó',
    implementRefusedTitle: 'Comandos denegados',
    implementRefusedNote: 'No estaban en tu lista: se denegaron sin preguntar a nadie y no se ejecutaron.',
    implementChecksPass: (n: number) => `Comprobaciones, ejecución ${n}`,
    implementTimedOut: 'no terminó a tiempo',
    implementExit: (code: number | null) => (code === null ? 'sin código de salida' : `salida ${code}`),
    implementNoOutput: '(sin salida)',
    implementCodexTitle: (calls: number) => `Codex, sin su shell: ${calls} llamada${calls === 1 ? '' : 's'}`,
    implementStatusTitle: 'Qué está hecho y qué falta',
    implementStatusNote: 'De la sección «Current status» del brief, tal como la escribió el implementador.',
    specSkillKeep: (name: string) => `Conservar ${name}`,
    usageWarnTitle: 'El uso del plan está alto',
    usageWarnBody: (fiveHour: number | null, warnFiveHour: number, week: number | null, warnWeek: number) =>
      `Ventana de 5 horas ${fiveHour ?? '?'} % (aviso desde ${warnFiveHour} %), semana ${week ?? '?'} % (aviso desde ${warnWeek} %). Empezar ahora gasta más.`,
    usageWarnStart: 'Empezar de todos modos',
    usageWarnWait: 'Ahora no',
    cardUsageWarn: (fiveHour: number | null, week: number | null) => `El uso del plan está alto: ventana de 5 horas ${fiveHour ?? '?'} %, semana ${week ?? '?'} %. Confirmar empieza de todos modos.`,
    cardAddSkill: 'Traer esta skill a cuarentena. No se aprueba ni se instala nada: la revisas en la página de Skills.',
    cardAddSkillSource: (repo: string, folder: string) => (folder === '' ? repo : `${repo} · ${folder}`),
    cardAddSkillToProject: (skill: string, project: string, location: string) => `Instalar la skill ${skill} en el proyecto ${project}, en ${location}. Sus archivos se copian tal cual.`,
    cardSkillScripts: 'Contiene scripts.',
    cardSkillFolder: 'Carpeta del proyecto:',
    cardSkillOutside: 'Esta carpeta está fuera de tu carpeta de proyectos. Al confirmar, briefstack puede escribir en ella solo para esta instalación.',
    archiveProject: 'Archivar',
    unarchiveProject: 'Desarchivar',
    archivedChip: 'Archivado',
    showArchived: 'Mostrar proyectos archivados',
    archiveTitle: (name: string) => `¿Archivar ${name}?`,
    archiveBody: 'Se oculta de la lista hasta que muestres los proyectos archivados. No se borra nada.',
    projectArchivedNote: (date: string) => `Archivado el ${date}.`,
    suggestionDiscard: 'Descartar',
    suggestionDiscardTitle: '¿Descartar esta sugerencia?',
    suggestionDiscardBody: 'No se vuelve a mostrar.',
    settingsUsageWarnTitle: 'Aviso de uso del plan',
    settingsUsageWarnHelp:
      'Antes de que empiece una creación o una mejora, briefstack muestra el uso del plan cuando está en estos valores o por encima. No las bloquea; solo el paso que escribe una primera versión del código no empieza en estos valores o por encima, ni cuando no se puede leer el uso. Para que ese paso funcione con más uso, sube estos valores.',
    settingsImplementTitle: 'Primera versión del código (creaciones)',
    settingsImplementMinutes: 'Minutos como mucho',
    settingsImplementToolCalls: 'Llamadas a herramientas del implementador como mucho',
    settingsImplementHelp: 'Límites del paso que escribe una primera versión del código, de 5 a 120 minutos y de 20 a 1000 llamadas a herramientas. Al llegar a uno, el implementador para y las comprobaciones se ejecutan sobre lo que escribió.',
    settingsBuildsTitle: 'Builds en esta máquina',
    settingsBuildsResume: 'Los builds se reanudan solos tras un reinicio',
    settingsBuildsResumeHelp: (times: number) =>
      `Para una máquina que está siempre encendida. Cuando briefstack vuelve a arrancar, un build que el reinicio interrumpió sigue: uno en pausa por uso sigue esperando su reinicio, uno que estaba en marcha lee antes el uso del plan y vuelve a empezar sus tarjetas interrumpidas. Uno al que un reinicio cortó sus tarjetas ${times} veces seguidas sin que terminara ninguna se queda interrumpido. Un build que pausaste tú, y una creación en curso, se quedan como estaban.`,
    settingsBuildsSlotsCap: 'Máximo de tarjetas a la vez por build aquí',
    settingsBuildsSlotsCapHelp: (max: number) => `De 1 a ${max}. Un build iniciado con más va con este número; la página de inicio no ofrece más.`,
    buildAutoResumeStopped: (times: number) => `Un reinicio interrumpió este build ${times} veces seguidas sin que terminara ninguna tarjeta, así que ya no se reanuda solo. Mira el servidor y luego pulsa Reanudar.`,
    buildSlotsCapped: (cap: number) => `Esta máquina ejecuta como mucho ${cap} tarjeta${cap === 1 ? '' : 's'} a la vez (Ajustes).`,
    settingsWarnFiveHour: 'Ventana de 5 horas (%)',
    settingsWarnWeek: 'Semana (%)',

    codexTitle: 'Codex en las tareas',
    codexIntro: 'Claude puede pasar a Codex (el agente de programación de OpenAI) partes de la escritura de código de una tarea, con tu propio inicio de sesión de ChatGPT. Apagado por defecto.',
    codexEnable: 'Dejar que Claude use Codex en las tareas',
    codexWarning: [
      'Codex puede ',
      'leer tus ficheros',
      ' y ',
      'usar la red',
      ' (Internet y servicios locales) desde este equipo. No puede escribir fuera de la carpeta de la tarea ni modificar git. Revisa siempre el diff. Su uso cuenta contra tu plan de ChatGPT.',
    ],
    codexWarningElevated: 'No podrá ejecutar Node instalado en tu perfil (por ejemplo con nvm).',
    codexWarningUnelevated: 'Se ejecuta como tú.',
    codexModeLabel: 'Sandbox de Windows',
    codexModeUnelevated: 'Unelevated (por defecto)',
    codexModeUnelevatedHint: 'Se ejecuta como tú, con un token restringido. Puede ejecutar Node instalado en tu perfil.',
    codexModeElevated: 'Elevated',
    codexModeElevatedHint: 'Se ejecuta con una cuenta de sandbox aparte. Necesita una preparación única con permisos de administrador y no puede ejecutar Node instalado en tu perfil.',
    codexModeNotOffered: 'El modo de sandbox solo se ofrece en Windows: no verificado en este sistema.',
    codexMaxCallsLabel: 'Llamadas a Codex por ronda',
    codexMaxCallsHint: 'De 1 a 10. Al pasarlo, se le dice a Claude que siga sin Codex.',
    codexSave: 'Aplicar los ajustes de Codex',
    codexSaved: 'Ajustes de Codex aplicados.',
    codexStatusTitle: 'Estado',
    codexStatusHelp: 'Comprobar ejecuta codex --version, codex login status y un comando en el sandbox de Codex (whoami). No gasta plan y solo se ejecuta al pulsar Comprobar.',
    codexCheck: 'Comprobar',
    codexChecking: 'Comprobando…',
    codexNeverChecked: 'Aún sin comprobar.',
    codexCheckedAt: (when: string) => `Última comprobación: ${when}`,
    codexCheckedMode: (mode: string) => `Modo de sandbox comprobado: ${mode}`,
    codexVersionLabel: 'Versión',
    codexLoginLabel: 'Sesión',
    codexSandboxLabel: 'Sandbox',
    codexNoShellLabel: 'Sin su shell (creaciones)',
    codexPassed: 'correcto',
    codexFailed: 'falla',
    codexNotFound: 'No se encuentra Codex CLI en el PATH. Instálalo con npm install -g @openai/codex, inicia sesión con codex login y vuelve a comprobar.',
    codexAvailable: 'Las rondas de las tareas tienen la herramienta de Codex.',
    codexUnavailable: (reason: 'off' | 'notChecked' | 'checkFailed' | 'modeChanged' | 'serverMode'): string =>
      ({
        off: 'Las rondas de las tareas no tienen la herramienta de Codex: está apagado.',
        notChecked: 'Las rondas de las tareas no tienen la herramienta de Codex: comprueba antes su estado.',
        checkFailed: 'Las rondas de las tareas no tienen la herramienta de Codex: la última comprobación no pasó.',
        modeChanged: 'Las rondas de las tareas no tienen la herramienta de Codex: el modo de sandbox cambió tras la última comprobación. Vuelve a comprobar.',
        serverMode: 'Codex está apagado mientras briefstack funciona en modo servidor: su sandbox de Linux no se ha medido.',
      })[reason],
  },
});
