# Decisions and verified Claude Code behaviour

Each entry: what was checked, source, date read, conclusion. "Inferred" marks a
conclusion read between the lines rather than stated by the docs.

## Tooling

### TypeScript pinned to 6.0.x (2026-10-12)

TypeScript 7.0.2 is the npm `latest`, but `typescript-eslint@8.71.1` declares
`typescript: ">=4.8.4 <6.1.0"` as its peer dependency (`npm view`). TypeScript
stays on `~6.0.3` until typescript-eslint supports 7.

### Line endings (2026-10-12, user)

`.gitattributes` has `* text=auto eol=lf`: every text file is LF in the repo
and in the working tree, on every OS. The files committed before it were
already LF, so nothing was renormalised.

### esbuild install script (2026-10-12)

npm warns that esbuild's postinstall script is not covered by
`allowScripts`. It was not approved: tsx and vitest work without it (the
platform binary comes as an optional dependency). Revisit only if a fresh
install breaks.

### Fake secrets in tests (2026-10-12)

Test strings that look like real tokens (`sk-ant-…`, `ghp_…`) are built by
concatenation so secret scanners (for example GitHub push protection, if the
repo is published) do not flag the repo. Private-key headers without a key
and the AWS documentation example key (`…EXAMPLE`) are left as literals.

### CI untested (2026-10-12)

`.github/workflows/ci.yml` runs build, lint and test on Windows, macOS and
Linux, but the repo has no remote, so it has never run. Real verification is
local on Windows plus tests that use both `path.win32` and `path.posix`.

## Claude Code behaviour (H0)

Read on 2026-10-12. Conclusions marked **changes the plan** were approved at
the H0 checkpoint and are reflected in `PLAN-phase-1.md`. Main sources:

- Subagents: https://code.claude.com/docs/en/sub-agents.md
- Skills: https://code.claude.com/docs/en/skills.md
- CLI reference: https://code.claude.com/docs/en/cli-reference.md
- Model configuration: https://code.claude.com/docs/en/model-config.md
- Worktrees: https://code.claude.com/docs/en/worktrees.md
- Hooks: https://code.claude.com/docs/en/hooks.md
- Permissions: https://code.claude.com/docs/en/permissions.md
- Settings: https://code.claude.com/docs/en/settings.md
- Desktop app (Cowork) projects:
  https://support.claude.com/en/articles/14116274-organize-your-tasks-with-projects-in-cowork
- Scheduled tasks:
  https://support.claude.com/en/articles/13854387-schedule-recurring-tasks-in-claude-cowork
- claude.ai projects:
  https://support.claude.com/en/articles/9519177-how-can-i-create-and-manage-projects

Some hooks, settings and permissions passages were read through a summarising
fetch; re-check exact wording before quoting them in code comments.

### 1. Subagents cannot ask the user

Source: sub-agents. `AskUserQuestion` is in the list of tools removed from
subagents "even when listed in the `tools` field". Permission prompts are the
only interaction: foreground subagents pass them through, background ones
surface them in the main session.

Conclusion: the design holds. Only the main session asks questions.

### 2. Subagent frontmatter

Source: sub-agents. Fields: `name`, `description`, `tools`, `disallowedTools`,
`model`, `permissionMode`, `maxTurns`, `skills`, `mcpServers`, `hooks`,
`memory`, `background`, `omitClaudeMd`, `effort`, `isolation`, `color`,
`initialPrompt`, `experimental`.

- `tools`: "a comma-separated string such as `Read, Grep, Bash` or a YAML
  list". Omitted means every tool available to subagents.
- `model`: `sonnet`, `opus`, `haiku`, `fable`, a full model ID, or `inherit`.
  Omitted means the resolution order below decides.
- `effort`: exists. `low`, `medium`, `high`, `xhigh`, `max`; "available levels
  depend on the model". Overrides the session effort but not
  `CLAUDE_CODE_EFFORT_LEVEL`.

Conclusion: the validator accepts `tools` as string or list, `model` as alias,
full ID or `inherit`, and `effort` from the five levels.

### 3. Subagent model and effort resolution

Source: sub-agents ("Choose a model", "Set effort"), model-config.

Model, highest first:

1. the per-invocation `model` parameter of the Agent tool
2. frontmatter `model` (`inherit` = main conversation model)
3. `CLAUDE_CODE_SUBAGENT_MODEL`
4. the main conversation model

`CLAUDE_CODE_SUBAGENT_MODEL_FORCE=1` makes Claude Code ignore frontmatter and
the per-invocation parameter. Before v2.1.251 `CLAUDE_CODE_SUBAGENT_MODEL` came
first. The org `availableModels` allowlist applies to all three sources.

Effort, highest first (inferred from the quotes): `CLAUDE_CODE_EFFORT_LEVEL`,
per-invocation `effort` parameter (v2.1.292+), frontmatter `effort`, session
effort.

Conclusion — **changes the plan**: `CLAUDE_CODE_SUBAGENT_MODEL` no longer beats
frontmatter. `usage show` must warn about `CLAUDE_CODE_SUBAGENT_MODEL_FORCE`
(model) and `CLAUDE_CODE_EFFORT_LEVEL` (effort), not about
`CLAUDE_CODE_SUBAGENT_MODEL`. The skill must pass neither `model` nor `effort`
to the Agent tool.

### 4. Editing agent and skill files mid-session

Source: sub-agents, skills. Claude Code watches `.claude/agents/` and
`.claude/skills/`; edits apply to the next delegation "with no restart needed".
A restart (agents) or `/reload-skills` (skills) is needed only when the
directory did not exist at session start.

Conclusion: `usage set` takes effect on the next subagent call. No restart
message needed, except when the directory is new.

### 5. Hooks

Source: hooks.

- Events include `SessionStart`, `UserPromptSubmit`, `PreToolUse`,
  `PostToolUse`, `SubagentStart`, `SubagentStop`, `Stop`, `SessionEnd`.
- Common stdin JSON: `session_id`, `transcript_path`, `cwd`,
  `permission_mode`, `effort`, `hook_event_name`, among others.
- `SubagentStart` adds `agent_id`, `agent_type`. `SubagentStop` adds those plus
  `agent_transcript_path` and `last_assistant_message`.
- Tool events fired inside a subagent carry `agent_id` and `agent_type`, so
  `PreToolUse`/`PostToolUse` can be attributed to a subagent.
- Shell: "sh -c on macOS and Linux, Git Bash on Windows, or PowerShell when Git
  Bash isn't installed". Per-hook `shell: "bash" | "powershell"`. `cmd` is not
  an option.
- `${CLAUDE_PROJECT_DIR}` is the project root (also inside worktrees). In
  shell form, "wrap each placeholder in double quotes".
- On Windows, exec form needs a real `.exe`; `node_modules/.bin` `.cmd` shims
  cannot be spawned without a shell.
- Skills and agents may declare `hooks` in frontmatter. Skill hooks register
  when the skill is invoked and stay for the rest of the session. Agent hooks
  run only while that subagent runs.

Not documented: whether `${CLAUDE_PROJECT_DIR}` is substituted before
PowerShell parses the command.

Conclusion: hook command is `node "${CLAUDE_PROJECT_DIR}/scripts/hook-event.mjs"`
(`node` is a real executable on every OS). H8 must check it on Windows both
with Git Bash and with `shell: "powershell"`.

~~Decision (H0 checkpoint): the event hooks are declared in the
`/new-project` `SKILL.md` frontmatter.~~ **Superseded in H8** (see "Events
and hooks"): skill hooks do not see subagent activity, so the hooks live in
`.claude/settings.json` and only record sessions `/new-project` opened.

### 6. Skills

Source: skills.

- Project skills: `.claude/skills/<name>/SKILL.md`. Commands in
  `.claude/commands/` were merged into skills.
- Fields: `name`, `description`, `when_to_use`, `argument-hint`, `arguments`,
  `disable-model-invocation`, `user-invocable`, `allowed-tools`,
  `disallowed-tools`, `model`, `effort`, `context`, `agent`, `background`,
  `hooks`, `paths`, `shell`, `metadata`, `license`, `compatibility`.
- `$ARGUMENTS` holds all arguments; `$ARGUMENTS[N]` / `$N` index them with
  shell-style quoting. `${CLAUDE_SKILL_DIR}` and `${CLAUDE_SESSION_ID}` are
  substituted.
- `context: fork` runs the skill in a new subagent. Without it the skill runs
  in the main conversation (inferred: fork is the documented opt-in).
- `allowed-tools` grants permission during the invoking turn; it does not
  restrict tools.

Conclusion: `/new-project` has no `context` field and sets
`disable-model-invocation: true`. `${CLAUDE_SESSION_ID}` gives the skill the
session id for `briefstack event` without guessing it.

### 7. Writing outside the working directory

Source: permissions, sub-agents.

- `--add-dir`, `/add-dir`, or `permissions.additionalDirectories`. Files there
  follow the same rules as the working directory; edits follow the permission
  mode. `additionalDirectories` in a project `settings.json` waits for
  workspace trust.
- Subagents inherit the parent's permission rules and mode. Inheritance of
  additional directories is not documented. Foreground subagents pass
  permission prompts through to the user.

**Probe (2026-10-12, Claude Code 2.1.296, Windows 11).** Throwaway folders in
a temp directory. `claude -p --model haiku --permission-mode acceptEdits
--setting-sources project,local --disallowed-tools Bash`, a `writer` subagent
defined with `--agents` (tools `Write, Read`). `acceptEdits` auto-accepts
edits only in the working directory and additional directories; anywhere else
`-p` has nobody to ask, so the write is denied. Each case asked the main
session to write a file in a target folder outside the working directory, and
separately asked it to delegate the write to the subagent. The stream-json log
confirmed the subagent's `Write` ran inside the subagent (`parent_tool_use_id`
set).

| Target folder granted via | Main session | Subagent |
|---|---|---|
| nothing (control) | denied | denied |
| `--add-dir <dir>` | written | written |
| `additionalDirectories` in `.claude/settings.json` (folder never trusted) | denied | denied |
| `additionalDirectories` in `.claude/settings.local.json` | written | written |

Denial text: "Claude requested permissions to write to <path>, but you haven't
granted it yet."

Conclusions:

- Subagents inherit the session's additional directories. The generator can
  write outside the repo once the folder is granted.
- `additionalDirectories` in the committed `settings.json` is ignored until the
  folder is trusted, as the docs say; `settings.local.json` applies at once.
- Not tested: the interactive `/add-dir` command itself (a probe cannot type
  it). The docs present it as the in-session form of `--add-dir`; the H9
  rehearsal checks it for real.
- `briefstack scaffold` runs through Bash, which has its own permission
  prompt either way.

Decision (2026-10-12, after the probe): use `settings.local.json`, the row
that worked for both main session and subagent without a trust step.

- `briefstack init` adds `projectsDir` to `permissions.additionalDirectories`
  in the briefstack repo's `.claude/settings.local.json` (the repo found from
  the CLI's own location, not the cwd). It merges: other keys and existing
  entries stay; an entry already present is not duplicated. The path is
  written absolute with forward slashes, the form the probe used.
- `.claude/settings.local.json` is in `.gitignore` (checked with
  `git check-ignore`).
- The skill asks for `/add-dir <output-dir>` only when the chosen output
  folder is not inside a directory already listed there (for example, the
  user picked a folder outside `projectsDir`).
- Not yet verified in an interactive session: the H9 rehearsal checks that a
  generator writing under `projectsDir` gets no permission prompt.

### 8. Deny rules for secrets

Source: permissions.

- `//path` absolute, `~/path` home, `/path` relative to the settings file's
  project, `path` or `./path` relative to cwd. Bare names match at any depth
  (gitignore semantics).
- "On Windows, paths are normalized to POSIX form before matching." Use
  forward slashes; `//**/.env` matches on every drive.
- Read deny rules also block Edit/Write on the path, and Bash commands Claude
  Code recognises (`cat`, `head`, `tail`, `sed`, `tee`, redirections). They do
  not stop a script that opens files itself; only the sandbox does.
- Write-only path rules are ignored; use `Read(...)` or `Edit(...)`.

Not documented: case sensitivity of matching on Windows. The specific secret
list below is built from the syntax, not copied from the docs.

Conclusion: generated `.claude/settings.json` holds the deny rules in
`src/scaffold/secrets.ts` (see "Secret env files" below for the `.env`
part). The validator allows `~/` and `//**` patterns and keeps rejecting
machine paths.

### Settings precedence and workspace trust

Source: settings, permissions. Precedence: managed > command line >
`.claude/settings.local.json` > `.claude/settings.json` > user settings. Deny
rules from any scope win. Hooks in a project `settings.json` run even before
the folder is trusted; `permissions.allow` and `additionalDirectories` wait for
trust; deny rules apply at once.

Conclusion: generated `settings.json` holds deny rules only, never hooks or
allow rules.

### 9. `/tasks` shows the model

Source: sub-agents. "Claude Code names the model on the subagent's row, and
adds the effort level set for that subagent, if any" (v2.1.242+).

Conclusion: H10 can verify the profile from `/tasks` as the brief asks.

### 10. `claude -p` flags

Source: cli-reference. `--model <alias|full name>` and
`--effort low|medium|high|xhigh|max|ultracode` set the session for that run and
do not persist. `--agents` takes inline JSON or, with `-p`, a JSON file path
(v2.1.281+). Used from phase 2 on.

### 11. Desktop app projects

Source: Cowork projects, scheduled tasks, claude.ai projects articles.

- "Use an existing folder on your computer" exists for **Cowork projects** in
  the desktop app: pick the folder, name the project, add instructions, attach
  files. Such projects "stay on that computer and aren't saved to your Claude
  account".
- claude.ai (web) projects: "Set project instructions" in the project; files
  are uploaded. No local folder link. No numeric file limits in the article;
  paid plans switch to RAG mode near the context limit.
- Scheduled tasks: "Set up recurring tasks that are specific to the project"
  (Cowork projects article). Creation is from "Scheduled" in the sidebar →
  "New task". How a task is tied to a project is not documented. Paid plans
  only. Tasks run remotely unless they need local files.

Conclusion: `claude-app` targets a project in the Claude desktop app created
from an existing folder. The help center now calls Cowork simply Claude, so
`NEXT_STEPS.md` says "the Claude desktop app", never "Cowork". It gives those
steps, the scheduled task text with "from the project or from Scheduled → New
task", a note that scheduled tasks need a paid plan, and the web fallback
(create project, paste instructions, upload files).

### 12. Unknown frontmatter fields

Source: skills. "Claude Code ignores a field it doesn't recognize without
reporting an error." Not documented for agent files.

Conclusion: the validator only checks required fields and known values; it
does not reject extra fields. Agent tolerance is unverified, so briefstack
does not write extra fields into agent frontmatter (tiers already live in
`.briefstack/profile.json`).

### 13. Worktree base for `isolation: worktree`

Source: sub-agents, worktrees. Subagent worktrees branch from the repo's
default branch on the remote (`worktree.baseRef: "fresh"`, default) unless
`worktree.baseRef` is `"head"`. "If no remote is configured ... the worktree
falls back to your current local `HEAD`." Worktrees live under
`.claude/worktrees/`; unchanged ones are removed when the subagent finishes.

Conclusion: with no remote, parallel batches start from the current `HEAD`, so
they include H2 and H4 as long as those are committed first (inferred: the
fallback sentence is written for `--worktree`; the docs say subagents use "the
same base branch"). To remove the doubt, `.claude/settings.json` sets
`worktree.baseRef: "head"`, and each worktree agent checks its base commit
before starting work.

### Subagents can spawn subagents

Source: sub-agents. "By default, a subagent can spawn subagents of its own, up
to three layers below the main conversation." `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH=1`
turns it off.

Conclusion — **changes the plan**: the assumption "subagents cannot spawn
subagents" is false. None of the five flow agents has the `Agent` tool in its
`tools` list, so they cannot spawn; the validator should keep it that way for
flow agents.

## Spec and scaffold (H4, 2026-10-12)

- **Errors are codes, not text.** The library throws `BriefstackError` with a
  code and parameters; `src/i18n/` renders them. zod's built-in messages use
  zod's own `en`/`es` locales, which the CLI selects at startup; briefstack's
  own spec rules carry a rule name and have their own catalogue entries.
- **Spec shape.** `schemas/spec.schema.json` is generated from the zod schema
  (`npm run schema`) and a test fails if it drifts. Required: name, slug,
  summary, language, type, target, profile, goal, audience, deliverables,
  doneWhen. Optional: template (defaults to type), targetReason, constraints,
  directories, files, skills, agents, scheduledTasks. Unknown fields are
  errors, so architect typos surface.
- **Skills and agents only for `claude-code`.** A desktop app project has no
  `.claude/` folder to put them in.
- **Generated agents cannot list `Agent` or `Task`** (enforced in the spec;
  H5 repeats it in `validate`).
- **Portable paths.** Spec paths use `/`, no `..`, and nothing Windows
  rejects (`<>:"|?*`, `CON`, `NUL`, trailing dot or space). Duplicates are
  compared ignoring case. Paths briefstack writes itself (`.git`,
  `.briefstack`, `.gitignore`, `.claude/settings*.json`, `.claude/agents`,
  `.claude/skills`) are reserved.
- **Templates.** `<root>/<name>/common/` plus `<root>/<name>/<target>/`; the
  target folder wins on the same path. Personal library templates shadow base
  ones. `{{key}}` placeholders are filled from the spec; unknown ones are
  left for the generator. A template `.gitignore` is appended to the base
  one; other reserved paths in a template are an error.
- **What the scaffolder writes itself.** `.gitignore`,
  `.briefstack/profile.json` (profile name and agent tiers),
  `.briefstack/spec.json`, and for `claude-code`: `.claude/settings.json`
  (deny rules only), agent files and skill files with frontmatter and the
  purpose as body. Files listed in the spec but not provided by the template
  get a heading (`.md`) or are empty.
- **Agent `model`/`effort`** are not written by `scaffold`; they come from
  `usage set --project` (H3), which the scaffold will call once H3 is merged.
- **Safety.** Every check (spec, output folder, template, clashes) runs
  before the first write; files are opened with `wx`, so an existing file is
  never overwritten. The output folder is refused if it overlaps the repo or
  the library in either direction, compared after `realpath` (junctions and
  symlinks followed) and case-insensitively on Windows and macOS.
- **Deny rules:** see "Secret env files" below.
- **Sorting** uses code-point order, never `localeCompare`, so output does
  not depend on the machine's locale.

## Secret env files (2026-10-12)

Decision (user): `.env.example` and `.env.sample` document variables without
real values and Claude must be able to read them. A deny rule always wins over
an allow rule, so the catch-all `Read(.env.*)` is replaced by narrow patterns
for files that hold real values:

`.env`, `.env.local`, `.env.*.local`, `.env.development`, `.env.production`,
`.env.staging`.

`.env.test` is left readable: frameworks often commit it with dummy values.
Add it to `SECRET_ENV_FILES` in `src/scaffold/secrets.ts` if that proves
wrong. The same list feeds the generated `.gitignore`, so `.env.example` stays
tracked by git.

Tests (`tests/unit/secrets.test.ts`): a matcher that models the documented
syntax keeps `.env.example`, `.env.sample` and `.env.template` readable, and
denies `.env` (also nested), `.env.local`, `.env.production.local`,
`.env.development`, `.pem` and `.key` files. The generated `.gitignore` is
checked against the same lists with real `git check-ignore`.

**Probe (Claude Code 2.1.296, Windows 11).** A temp folder whose
`.claude/settings.json` was written from `DENY_RULES`; `claude -p --model
haiku --setting-sources project --disallowed-tools Bash Grep Glob`, asked to
Read each file:

| File | Result |
|---|---|
| `.env` | denied |
| `.env.example` | read |
| `.env.sample` | read |
| `.env.production.local` | denied |
| `.env.development` | denied |
| `config/.env.example` | read |
| `config/.env` | denied |

Denial text: "File is in a directory that is denied by your permission
settings." Claude Code agrees with the unit-test model on every case, and deny
rules in a project `settings.json` apply in a folder that was never trusted,
as the docs say. Deny rules cover Claude's file tools and the Bash commands
Claude Code recognises; a script that opens files itself is not blocked (§8).

## Usage profiles (H3, 2026-10-12)

Built in a worktree from `21befa8`; merged as `ef8715e`, `8eb5824`.

| | saver | balanced (default) | max |
|---|---|---|---|
| interviewer | haiku | sonnet | opus |
| researcher | haiku | haiku | sonnet |
| architect | sonnet | opus | opus |
| generator | sonnet | sonnet | opus |
| reviewer | haiku | sonnet | opus |
| effort | low | medium | high |
| expected session model | sonnet | sonnet | opus |
| tiers light / standard / heavy | haiku / haiku / sonnet | haiku / sonnet / opus | sonnet / opus / opus |
| research | required-only | when-useful | when-useful |
| review rounds | 1 | 2 | 3 |

- **Data file:** `{ "default"?, "profiles": { name: preset } }`. `default`
  names the profile used when the config has no `activeProfile`; a user file
  may set it and wins; `balanced` is the fallback. Labels are qualitative,
  in en and es, with no numbers.
- **Per-agent effort:** an `agents` entry is a model string or
  `{ model, effort? }`. The five flow agents are required; extra names are
  allowed.
- **Validation:** profile names are slugs; a model is any single safe token
  (alias, `inherit` or full ID), not checked against a list; `reviewRounds`
  is 1–10.
- **Which agent a file is:** frontmatter `name`, else the file name. Files a
  profile does not name are left alone and reported. A file that does not
  parse stops the run before anything is written.
- **Generated projects:** each agent gets `tiers[tier]` and the preset's
  global effort; other fields of `profile.json` are kept; agents listed with
  no file are reported. A `claude-app` project only gets `profile.json`
  updated.
- **Drift check:** `git rev-parse --verify --quiet HEAD`, then
  `git show HEAD:./<file>` from the agents folder, via `execFile` (no shell).
  Skipped without git, outside a repo, or with no commits. A file not in
  `HEAD` is "uncommitted", not drift. `usage show` compares with `HEAD` only,
  not with the active profile.
- **Env warnings** fire for any non-empty value of
  `CLAUDE_CODE_SUBAGENT_MODEL_FORCE` or `CLAUDE_CODE_EFFORT_LEVEL`.
- **Output:** warnings on stderr. `usage set` (repo) checks the profile
  exists, rewrites the agents, then saves `activeProfile`; an unknown profile
  changes nothing. The "do not commit" reminder appears only when files
  changed. Base presets are always read from the package's `library/`.
- **Tests never touch the real agent files:** the CLI's agents folder is
  injectable (`CliIO.repoDir`), and the CLI usage tests assert the real files
  are byte-identical after each test.

### Lint and worktrees

Agent worktrees live in `.claude/worktrees/` inside the repo. eslint picked
them up and typescript-eslint failed with "multiple candidate
TSConfigRootDirs". `eslint.config.js` now ignores `.claude/worktrees/`
(already in `.gitignore`).

## Validator (H5, 2026-10-12)

Built in a worktree from `21befa8`; merged in `8cd7c31`.

Rules (`src/validate/findings.ts` holds the single severity table):

| Rule | Severity | Checks |
|---|---|---|
| `spec.invalidJson`, `spec.invalid` | error | `.briefstack/spec.json` parses and fits the spec schema. If the raw `target` is still valid, target checks run anyway |
| `target.unknown` | warning | No target could be read; only files required by both targets are checked |
| `required.missing`, `required.empty` | error | Required files per target (one table, `REQUIRED_FILES`); `kind: gitRepo` for a missing `.git` |
| `frontmatter.missing`, `frontmatter.invalid`, `frontmatter.missingField` | error | Agent and skill files have parseable frontmatter with non-empty `name` and `description` |
| `agent.invalidTools`, `agent.spawnTool` | error | `tools` is a string or list; no `Agent`/`Task` (top-level comma split, so `Bash(a, b)` is one tool) |
| `agent.toolsOmitted` | error | No `tools` means every tool, including Agent, which bypasses the no-spawn rule (user decision, 2026-10-12; was a warning). Not raised if `disallowedTools` has Agent |
| `agent.invalidModel`, `agent.invalidEffort` | error | Same rule as usage presets (`src/models.ts`) |
| `skill.missingFile` | warning | A skill folder without `SKILL.md` |
| `claudeMd.tooLong` | error | Root `CLAUDE.md` has 60 or more lines, when it exists |
| `secret.found` | error | High-signal token formats and random-looking credential assignments; params hold the kind, never the value |
| `path.absolute` | error | Real home dir (native, `/` and JSON-escaped forms), drive letters, `/Users/<name>`, `/home/<name>`; URLs skipped except `file://`; `~` and `//**` allowed |
| `link.wikilink` | error | `[[name]]`, `[[name\|alias]]`, `[[name#heading]]` resolve by note name, case-insensitively (Obsidian) |
| `link.relative` | error | Relative markdown links resolve, case-sensitively (a link that only works on Windows or macOS is reported); code spans and fences ignored |
| `settings.invalidJson`, `settings.noDeny`, `settings.hooks`, `settings.allow` | error | `.claude/settings.json` holds deny rules only (deny list required for `claude-code`); `.claude/settings.local.json`, if present, gets `settings.invalidJson` and `settings.hooks` too (2026-10-15) |
| `settings.missingDenyRule` | warning | A default deny rule is missing |

- Scans text files; skips `.git` and `node_modules` at any depth, a `.git`
  file, symlinks, binary files (NUL in the first 8000 bytes) and files over
  2 MiB.
- Missing spec: `required.missing` on `.briefstack/spec.json` plus
  `target.unknown`. No `--target` override.
- `--json` prints `{ projectDir, target, errors, warnings, findings }`.
  Exit 1 on any error, 0 with only warnings, 2 on usage errors.
- Secret strings in tests are built by concatenation so scanners do not flag
  the repo.
- For H7: base templates must not contain `/home/<name>`, `/Users/<name>` or
  drive-letter examples, or generated projects fail validation.

### Integration after batch 1

- `MODEL_ALIASES`, `EFFORT_LEVELS`, `isValidModel` and `isValidEffort` live
  in `src/models.ts`. Preset agent and tier models must pass `isValidModel`,
  so a preset cannot write a model `validate` rejects. `sessionModel` keeps a
  broader check: it is only shown to the user, and `/model` accepts more
  aliases (`opusplan`, `best`).
- `scaffold` takes the usage presets, refuses an unknown spec profile before
  writing anything, and sets each generated agent's `model`/`effort` from its
  tier with `applyProfileToProject`.

## Base templates and fixtures (H7, 2026-10-12)

Built in a worktree from `075b8bc`; merged as `9014e58`, `7f9fae6`, `cb79e62`.

- **Templates** `software`, `learning-or-management`, `generic`, each with
  `common/` (`docs/BRIEF.md` plus one extra note: `DECISIONS.md`,
  `PROGRESS.md` or `NOTES.md`), `claude-code/CLAUDE.md`, and
  `claude-app/INSTRUCTIONS.md` + `NEXT_STEPS.md`. `software` adds a
  `.gitignore` for common build and dependency folders.
- **`CLAUDE.md` exists only for `claude-code`**; `claude-app` gets
  `INSTRUCTIONS.md`. `CLAUDE.md` renders no spec lists, so it stays short
  (fixtures: 19–25 lines; a test with 80-item lists stays under 60).
- **Every brief has a "Current status" section**, so the hand-off and review
  skills find it the same way in any project.
- **`NEXT_STEPS.md`** says "Claude desktop app", never "Cowork": create from
  this folder, paste the instructions, scheduled tasks (paid plan; from the
  project or Scheduled → New task; skip if none), start, and the claude.ai
  fallback (upload files, skip `.git` and `.briefstack`). It is copied into
  each template because templates cannot share files.
- **`INSTRUCTIONS.md`** names files as plain code text, not links: links mean
  nothing once pasted into the app.
- **Empty lists** (e.g. no constraints) leave the heading with nothing under
  it; not worth a new placeholder.
- **Templates are English**; adapting content to `spec.language` is the
  generator agent's job.
- **Base skills** in `library/skills/`: `session-handoff`,
  `review-against-brief`, `decision-log`. The scaffolder does not copy them;
  a spec skill gets only its purpose as body, so the generator fills it from
  these (H9).
- **Fixtures** `tests/fixtures/{software,learning,novel}.spec.json`; each
  scaffolds with the real templates and validates with zero findings for both
  targets (agents and skills dropped for `claude-app`). Tests also check no
  `{{` is left and `NEXT_STEPS.md` never says "Cowork".
- **Open point:** a spec's scheduled tasks only appear in `NEXT_STEPS.md`
  (`claude-app`); a `claude-code` project does not show them anywhere yet.
- **CLI smoke test:** `scaffold` + `validate` from source on the novel and
  software fixtures, against the real home folder: no findings.
- **Scaffold output:** the "applied usage profile to the generated agents"
  line is printed only when the project has agents.

## Personal library (H6, 2026-10-12)

Built in a worktree from `075b8bc`; merged in `02a8cd9`.

- **Layout:** `INDEX.md`, `profile/`, `templates/`, `skills/`, `projects/`,
  `log/` (with `log/INDEX.md`), `lessons.md`. `templates/` is created by
  `init` but is not a section for `add`/`list`/`show`.
- **INDEX line:** `- [[<section>/<name>]] — <one-line summary>` under fixed
  English headings (`## Profile`, `## Projects`, `## Skills`, `## Log`,
  `## Lessons`), which stay English because the file is parsed. Links include
  the folder so equal names in different sections never clash. Sessions are
  listed only in `log/INDEX.md` (newest first); the main INDEX links
  `[[log/INDEX]]` to stay short.
- **Project status block** = the note's YAML frontmatter (Obsidian shows it
  as properties): `statusFormat: 1`, `slug`, `target`, `path`, `status`
  (`created|active|paused|done|abandoned`), `profile`, `updated` (UTC date),
  `summary`. zod schema plus typed writer/reader. `library add projects`
  takes it from the `--from` file's frontmatter; briefstack sets
  `statusFormat`, `slug` and `updated`.
- **`library add <section> [name] --from <file.md>`:** content only from a
  file (no shell quoting issues on Windows). Appends to an existing note
  (blank line and a date heading, see below), otherwise creates it. Secret-looking
  content is rejected with line numbers only; nothing is written. Each change
  is a commit of just those files; without a git identity the commit uses
  `-c user.name=briefstack -c user.email=briefstack@localhost` for that one
  command. No git → warning, not failure.
- **Dated additions (user decision, 2026-10-12):** every addition to an
  existing note starts with a heading that is just the ISO date in UTC
  (`### 2026-10-12`), written by code, so old entries — lessons above all —
  can be found and consolidated later. `datedEntries()` reads them back.
  Lessons are always dated, even when `lessons.md` has to be recreated. The
  first content of a new note is not dated; its date is in git and, for
  project notes, in `updated`.
- **`init`:** idempotent (`wx` writes, commits only what it created).
  Computes the `settings.local.json` merge first, so invalid JSON stops
  `init` with the file untouched. Entry absolute with forward slashes;
  duplicates detected after normalising separators and trailing slashes,
  case-insensitively on Windows and macOS. The real write into this repo is
  checked in the H9 rehearsal.
- **`library context --idea <file>`:** `INDEX.md`, `profile/`, `lessons.md`
  and up to `--limit` (default 3) similar project notes. Similarity: count of
  distinct shared keywords (lowercased runs of Unicode letters and digits, at
  least 3 characters, minus a short en/es stop-word list); ties by path in
  code-point order; score 0 excluded. Missing library → message, exit 0.
- **Learning test:** after `library add profile ...`, the context for a
  second idea contains the preference.
- **Tests and git:** `useHermeticGit()` points `GIT_CONFIG_GLOBAL` at an empty
  file and sets `GIT_CONFIG_NOSYSTEM=1`, so tests do not depend on the
  developer's git identity or signing setup.

## Events and hooks (H8, 2026-10-12)

### Hook form

The hooks page documents an exec form: `"command": "node"` plus
`"args": ["${CLAUDE_PROJECT_DIR}/scripts/hook-event.mjs"]`. With `args` set
there is no shell at all; Claude Code substitutes the placeholder into each
argument and spawns `node.exe` directly. The docs recommend it for any hook
that references a path placeholder. It removes the open question about
`${CLAUDE_PROJECT_DIR}` under PowerShell. `scripts/hook-event.mjs` is plain
JavaScript (fast start), records only tool names (never inputs or outputs),
validates the session id, and always exits 0.

### Probe (Claude Code 2.1.296, Windows 11)

Throwaway projects in the session's temp scratchpad, each with a `probe`
skill that launches an `echo` subagent (tools: Read), run with
`claude -p "/probe" --model haiku --setting-sources project`.

| Hooks declared in | Form | Main-session tool events | `subagent.start` | Subagent tool events | `subagent.stop` |
|---|---|---|---|---|---|
| `SKILL.md` frontmatter | exec | yes | yes | **no** | **no** |
| `SKILL.md` frontmatter | shell, Git Bash | yes | yes | **no** | **no** |
| `SKILL.md` frontmatter | shell, PowerShell | yes | yes | **no** | **no** |
| `.claude/settings.json` | exec | yes | yes | yes (with `agentId`, `agentType`) | yes |

All three forms work on Windows. But hooks declared in a skill's
frontmatter do not fire for events inside subagents (their tool calls and
their stop), while the same hooks in `settings.json` do. This contradicts the
H0 checkpoint decision to put the event hooks in the skill: it would lose
exactly the subagent activity the phase 3 panel needs.

### Decision: hooks in settings, gated by the session folder (user, 2026-10-12)

**This replaces the H0 checkpoint decision** to declare the event hooks in
the `/new-project` `SKILL.md` frontmatter. That decision aimed to record
nothing while briefstack itself is developed; the probe above showed it would
also miss every event inside subagents (their tool calls and their stop),
which is most of what the phase 3 panel has to show.

- The hooks are in the repo's `.claude/settings.json`, exec form (`node` +
  `args`, no shell), for `SubagentStart`, `SubagentStop`, `PreToolUse`,
  `PostToolUse`, `PostToolUseFailure`. A test pins that configuration.
- The goal of the old decision is kept another way: the hook script writes
  only if `<home>/sessions/<session id>/` already exists and never creates
  it. Only `briefstack event` creates it, and `/new-project` opens every run
  with `briefstack event session started --session ${CLAUDE_SESSION_ID}`.
  Ordinary work in the repo spawns the script (tens of milliseconds per tool
  call) but records nothing. Test: without the folder the hook writes
  nothing, does not even create the home folder, and exits 0.
- Hooks in a project `settings.json` run before the folder is trusted
  (§8). The script only appends to an existing folder under the briefstack
  home and never reads tool inputs, so that exposure is acceptable.

### Session start and end (user, 2026-10-12)

- `briefstack event session started|finished --session <id>
  [--outcome completed|cancelled|failed]` (default outcome `completed`).
  `/new-project` must emit `session finished` on every way out: success,
  user cancel, unrecoverable error (H9).
- `summarizeSession(events, { now, staleAfterMinutes = 120 })` classifies a
  session: `finished` (closing event present), `in-progress` (no closing
  event, last event recent) or `interrupted` (no closing event and no
  activity for longer than the threshold, or no events). Hook events count
  as activity. The phase 3 panel uses it. Tests cover all three.

### Real run of option A (Claude Code 2.1.296, Windows 11)

A throwaway project in the session's temp scratchpad with the repo's real
`.claude/settings.json` and hook script, and a `probe` skill that opens the
session, launches an `echo` subagent and closes the session. All paths, in
arguments and environment, in Windows form (`cygpath -w`).

- Control (subagent launched, no session opened): nothing written; the
  briefstack home folder was not even created.
- Probe: `session.started`, `tool.post Bash` (the `tool.pre` of that same
  command ran before the folder existed, so it is correctly absent), `Agent`
  pre/post, `subagent.start echo`, `tool.pre`/`tool.post Read` with
  `agentId` and `agentType: echo`, `subagent.stop echo`, `session.finished`
  (`completed`), then the closing Bash's `tool.post`. No bad lines.
  `summarizeSession` → `finished`; the same events without the closing one,
  three hours later → `interrupted`.
- Nothing was written outside the temp folder (`C:\c` unchanged).

### Incident: the probe wrote to `C:\c\...`

What happened: 5 `events.jsonl` files (and their folders) were created under
`C:\c\Users\<user>\AppData\Local\Temp\claude\...\scratchpad\hook-probe\home-*\sessions\<id>\`,
outside any temp folder. Nothing else was written there.

Exact cause, step by step:

1. The probe ran `claude -p` from Git Bash with
   `BRIEFSTACK_HOME="$S/home-<form>"`, where `$S` was a Git Bash path
   (`/c/Users/<user>/AppData/Local/Temp/...`).
2. The runs also set `MSYS_NO_PATHCONV=1` (needed because Git Bash had
   rewritten the `/probe` argument into `C:/Program Files/Git/probe`). That
   variable also stops Git Bash from converting environment values, so
   `BRIEFSTACK_HOME` reached `claude.exe`, and from it the hook process,
   still as `/c/Users/...`. A debug copy of the script confirmed that value
   and that `${CLAUDE_PROJECT_DIR}` itself was substituted correctly.
3. The hook process (`node.exe scripts/hook-event.mjs`, spawned by Claude
   Code) checked the value with `path.isAbsolute`, which on Windows is true
   for any rooted path, even without a drive letter.
4. `path.resolve('/c/Users/...')` then prefixed the drive of the current
   directory (`C:`), giving `C:\c\Users\...`, and `mkdirSync(recursive)`
   created the whole chain.

So the bug was real, in the product code, not only in the probe: a Windows
program receiving a rooted path without a drive silently wrote to a folder
nobody asked for. The CLI had the same flaw in `toAbsolute` (config and
`BRIEFSTACK_HOME`/`BRIEFSTACK_LIBRARY`) and in every path argument.

Fix:

- `isFullyAbsolute` (`src/config/paths.ts`, mirrored in the hook script): on
  Windows a path counts as absolute only with a drive (`C:\`, `C:/`) or a UNC
  share (`\server\share`). `toAbsolute` uses it, so such config values fail
  with `config.relativePath` (message now mentions the drive letter).
- The hook script records nothing for such a `BRIEFSTACK_HOME` instead of
  guessing.
- The CLI checks every path argument (`scaffold`, `validate`,
  `usage set --project`, `library add --from`, `library context --idea`)
  with `argPath` before touching the disk, and exits 2 with a message
  explaining the drive letter.
- Tests are pure (inject `path.win32`/`path.posix`), so a regression cannot
  recreate the folder: `isFullyAbsolute` cases, the hook's home resolution
  matching the CLI's for twelve kinds of value in both styles, and a CLI test
  that refuses `/c/...` and `\...` arguments under `path.win32`.

Cleanup: the user deletes `C:\c` by hand after checking it only holds the
probe's files; Claude does not touch it.

Rule from now on (user, 2026-10-12): no test or probe writes outside the repo
or a system temp folder. Probes launched from Git Bash pass Windows-form
paths (`cygpath -w`) in arguments and environment variables.

### Git Bash and `claude -p`

Git Bash rewrites arguments that look like POSIX paths when it starts a
Windows program: `claude -p "/probe"` arrived as
`C:/Program Files/Git/probe`. Phase 2 launches `claude -p` from Node with
`execFile` (no shell), which is not affected; anyone scripting it from Git
Bash needs `MSYS_NO_PATHCONV=1` and then Windows-form paths.

## `/new-project` (H9, 2026-10-12)

### Allow rule for the CLI (user decision, after a docs check and a probe)

The skill and the generator run the CLI as `npm run --silent briefstack -- …`
(from source: never stale against a build, nothing installed globally). The
repo's `.claude/settings.json` allows exactly that prefix, for Bash and for
PowerShell, so a run does not prompt for every CLI call. Generated projects
still get deny rules only.

Docs (permissions, "Compound commands", read 2026-10-12): "a rule like
`Bash(safe-cmd *)` won't give it permission to run the command
`safe-cmd && other-cmd`. The recognized command separators are `&&`, `||`,
`;`, `|`, `|&`, `&`, and newlines. A rule must match each subcommand
independently." PowerShell rules split on `|`, `;` and (PowerShell 7+) `&&`
and `||` the same way. The docs do not say how allow rules treat `$(…)` or
backticks.

**Probe (Claude Code 2.1.296, Windows 11).** Throwaway folder in the
session's temp scratchpad: a `package.json` whose `briefstack` script prints
a line, a `mark.js` that writes a marker file, and the allow rule in
`.claude/settings.local.json`. `claude -p --model haiku --setting-sources
project,local`, Bash only, asked to run each command verbatim.

| Command | Result |
|---|---|
| `npm run --silent briefstack -- --version` | ran, no prompt |
| `node mark.js` (control) | denied |
| `… -- --version && node mark.js` | denied ("multiple operations") |
| `… ; node mark.js` | denied |
| `… \| node mark.js` | denied |
| `…` then newline, `node mark.js` | denied |
| `… -- $(node mark.js)` | denied ("nested command … can't be checked") |
| `` … -- `node mark.js` `` | denied (same) |
| `… -- --version > file` | denied (redirect target needs approval) |

No marker file was ever written. The same rule in a project `settings.json`
of a folder that was never trusted did not apply at all (even the plain
command was denied), as the docs say for `permissions.allow`; the briefstack
repo is a trusted folder, so the rule applies there.

What the rule does allow: any briefstack subcommand with any arguments.
That covers `scaffold` (which refuses the repo, the library and non-empty
folders by itself), `usage set` (rewrites agent `model`/`effort`, its job)
and `library add` (commits to the library repo). A test pins the rule list.

### Flow design (2026-10-12)

- **CLI pieces the skill needs**, all deterministic and tested:
  `usage show --json` (profile, session model, `research`, `reviewRounds`,
  drift and env warnings), `paths [--json]` (home, library and whether it
  exists, projects and sessions folders, allowed folders) and
  `paths check <dir> [--json]` (`missing` / `empty` / `nonEmpty` /
  `notADirectory` / `forbidden`, and the `settings.local.json` entry that
  already allows it, if any), and `spec check <spec.json>` (spec, profile and
  template checked as `scaffold` will, without writing), so a bad spec is
  caught before the user approves it.
- **Working files in the session folder.** The idea, `spec.json` and the
  note drafts for `library add --from` go in `<home>/sessions/<id>/`, next to
  `events.jsonl` (BRIEF-phase-1 §7). The architect has no Write tool, so the main
  session writes the spec there. `init` now also creates the sessions folder
  and adds it to `additionalDirectories`, so those writes need no extra
  grant. Neither folder applies to a session that was already running: after
  `init`, restart Claude Code.
- **The library is not read by agents.** It lives outside the allowed
  folders; the interviewer and architect get `library context` output
  instead, which is also what makes the learning test meaningful.
- **Output folder** is asked in the first interview batch, with a default
  of `<projectsDir>/<slug proposed from the idea>`, and checked with
  `paths check`. Not allowed yet → the user runs `/add-dir`; if the folder
  does not exist, the user creates it first (the docs do not say whether
  `/add-dir` accepts a missing folder; the rehearsal checks it).
- **Review rounds** count every round, the first included. Clean means no
  validator errors and reviewer verdict `pass` (only `minor` findings).
- **Cancel** writes nothing to the library.
- Edits to files still need approval in the default permission mode, even
  in allowed folders ("file editing permissions follow the current
  permission mode", permissions docs); "no prompt" in the rehearsal means
  in the user's usual mode.

### Rehearsal run A (2026-10-12, Claude Code 2.1.296, Windows 11)

`claude-code` target, default folder, temp `BRIEFSTACK_HOME`, session on
sonnet, permission mode "accept edits".

Verified:

- `init` (item 1): library with git and one commit, projects and sessions
  folders, both entries in `settings.local.json`, which git ignores.
- No permission prompt for the CLI or for writes under the projects and
  sessions folders (item 2); only the researcher's web requests asked.
- `library add` appended to `lessons.md` under `### 2026-10-12` and
  committed (item 4).
- Events (item 5): 246 lines, none bad; the nine steps started and finished
  in order, `session.finished` `completed` (item 6, first case); every flow
  agent's start, tool and stop events carry `agentId` and `agentType`.
  Nothing was recorded for the session building briefstack.
- `usage show` (item 7): no drift warning, expected session model shown.
- The skill's agents ran in the background (task notifications); the hooks
  recorded them the same way.

Found and fixed:

- **The generator built the application** (Python package, 98 tests,
  18 minutes): the spec listed source and test files and the main session
  told the generator to write working code. Decision (user): briefstack
  prepares the project; the work happens later inside it, at most with a
  first task plan in `docs/`. Spec `files` now accept documents only
  (`.md`, `.txt`, `.csv`, rule `documentOnly`); `validate` reports source
  and build files outside `.claude/` and `.briefstack/`
  (`code.applicationFile`, error); the architect, generator and skill say
  so. Checked on the run A project: 12 errors, and `spec check` rejects its
  spec.
- **Project goals judged as creation criteria**: the reviewer failed the
  run because `doneWhen` (a real run against Stockfish) was not met.
  `deliverables` and `doneWhen` now describe the project itself, for the
  brief (also in the JSON Schema descriptions); the reviewer judges the
  preparation: complete and coherent with the spec.
- **Research sources lost**: the main session passed the architect its own
  summary of the research without URLs and gave the generator nothing, so
  `docs/UCI.md` cited sources from memory. The report is now saved verbatim
  to `<session>/research.md` and passed by path to the architect, generator
  and reviewer; the generator cites only what the report contains, with
  URLs; the reviewer flags a source without URL as `should fix`.
- **Anonymous subagent events**: 20 `subagent.stop` events with an empty
  `agent_type`, no start and no transcript, about every 30 seconds while a
  subagent ran, two of them after the session closed. They are Claude Code's
  own background agents (inferred: not documented). The hook script now
  skips subagent events without an agent type.

### Rehearsal run A, repeated (2026-10-12)

Same idea, folder `fen-check-2`, after the fixes above.

- The spec listed documents only; `src/` and `tests/` were created empty.
  The generator took about a minute, the reviewer passed in the first
  round, the validator had no findings. `research.md` was written and
  `docs/UCI.md` cites its sources with URLs and confidence levels.
- The user asked for spec changes; they were applied and checked again.
- Events: 223 lines, nine steps in order, `completed`, no anonymous
  subagent events; after the close only the closing command's `tool.post`.
- Library: project note, session log, lessons and the stated preference
  were written, each committed.

Found and fixed:

- **A past answer was asked again with a different default**: `library
  context` gave the interviewer the similar project's note but not its
  session log, where the answers are. The context now includes the session
  logs each similar project note links to, and the interviewer proposes a
  past answer as the default, naming the project. The skill writes each
  answer in the log so it can be reused.
- **Double date heading**: the lessons draft brought its own
  `### 2026-10-12 (…)` heading and `library add` added another, leaving an
  empty one. An addition's leading date heading is now dropped; the skill
  no longer writes date headings.
- **INDEX summary "2026-10-12"** for the preferences note, taken from its
  first line. Date headings are skipped when a summary is derived, and the
  skill gives every note a `summary`.
- **`/model <name>` saves the default for new sessions** (model-config,
  read 2026-10-12: "Typing `/model <name>` directly behaves like `Enter`",
  which saves the default; `s` in the picker switches "for this session
  only"; `--model` "appl[ies] only to the session you launch"). `usage show`
  and the skill now say so.

### Verification 8: deny rules in a generated project (2026-10-12)

Interactive session in `fen-check-2` (folder trusted at the prompt), with a
dummy `.env` and `.env.example`: the Read tool on `.env` was denied ("File
is in a directory that is denied by your permission settings"),
`.env.example` was read, and git ignored `.env`. Claude refused to run
`cat .env` on its own judgement, so the shell case was checked separately.

Docs (permissions, read 2026-10-12): "Read and Edit deny rules apply to
Claude's built-in file tools, to file commands Claude Code recognizes in
Bash, such as `cat`, `head`, `tail`, `sed`, and `tee`, and to the targets
of Bash redirections … They don't apply to a command that reads files
without naming them, such as `grep -r pattern .` …, or to arbitrary
subprocesses that read or write files indirectly, like a Python or Node
script that opens files itself." Sandboxing (read 2026-10-12): "On native
Windows, Claude Code runs commands unsandboxed." The docs say nothing about
PowerShell file commands.

**Probe (Claude Code 2.1.296, Windows 11).** Throwaway folder with the
generated deny rules, a `.env` holding a marker value, and allow rules for
each command (so a denial can only come from the deny rules).
`claude -p --model haiku --setting-sources project,local`.

| Command | Result |
|---|---|
| Bash `cat .env` | denied |
| Bash `head -n 1 .env` | denied |
| PowerShell `Get-Content .env` | denied |
| PowerShell `type .env` | denied (seen as `get-content`) |
| PowerShell `Select-String -Path .env ...` | denied |
| Bash `grep -r PROBE_VALUE .` | **read the value** |
| Bash `node show.js .env` (script opens the file) | **read the value** |

Conclusion: the deny rules cover Claude's file tools and the shell
commands that name the file, in Bash and in PowerShell, but not a recursive
search or a script, and native Windows has no sandbox to back them. The
generated `CLAUDE.md` (all three templates) now says to keep real secrets
out of the project folder; a fixture test pins the line.

### Initial commit (user decision, 2026-10-12)

Every generated project gets one commit at the end of the flow, so the
user starts from a clean tree. `briefstack commit <project-dir>` (refuses
folders without `.briefstack/profile.json`; `git add` respects the
project's `.gitignore`; the fallback identity is used only when none is
configured; git problems are warnings), run by the skill at the start of
the hand-off, after review. Message: "Prepare the project with briefstack".

### `/add-dir` with a missing folder (rehearsal run B, 2026-10-12)

Interactive `/add-dir` on a folder that does not exist yet is refused:
"Path <dir> was not found." After creating it, the same command answered
"Added <dir> as a working directory for this session · /permissions to
manage" (session only, nothing written to `settings.local.json`). So the
skill is right to ask the user to create the folder first.

### Rehearsal run B (2026-10-12)

`claude-app` target, output folder outside `projectsDir`
(`<temp>/fuera/revision-memoria`), same temp home, "accept edits".

Verified:

- `/add-dir` (item 3): refused while the folder was missing, accepted after
  it was created, for the session only. The generator then wrote there
  with no permission prompt and no tool failure.
- The stated preference (direct answers, Spanish) was not asked again; the
  language was not asked either.
- Research sources reached the project: every URL in `docs/PLATAFORMA.md`
  is in `research.md`, which separates verified from unverified points.
- `NEXT_STEPS.md` could be followed without help (user). Validator clean,
  reviewer pass in one round, one commit under the user's git identity and
  a clean tree, events complete (201 lines, nine steps, `completed`, no
  failures), library notes and an appended lesson, dated once.

Found and fixed:

- **`paths check` kept saying `allowed: false` after `/add-dir`**: it only
  reads `settings.local.json`, and `/add-dir` lasts for the session. The
  user had to tell the flow to go on. A write probe was proposed instead,
  but it cannot answer the question: a write by the CLI is an ordinary
  process that Claude Code permissions do not govern (and native Windows
  has no sandbox), so it always succeeds; a probe with the Write tool in a
  folder that is not allowed raises a permission prompt rather than
  failing, and approving it grants that write, not the folder. Only Claude
  Code knows its session folders. Now the skill trusts the user's
  confirmation after `/add-dir` and does not check `allowed` again, the
  generator stops and reports a denied write, and `paths check` says it
  only sees `settings.local.json`.
- **The target was not asked**; the user set it. The interviewer now asks
  when both targets would work, with a recommended default and the reason
  (BRIEF-phase-1 §5 still holds: the architect recommends when the user leaves the
  default).

### Session end from Claude Code (user decision, 2026-10-12)

Rehearsal run C showed a gap: the user rejected the first question with
Esc, which interrupts the turn, so the skill never ran again and could not
close the session. Only the inactivity rule would ever mark it.

Hooks docs (read 2026-10-12): `SessionEnd` fires "when a session
terminates", with `reason` `clear`, `resume`, `logout`,
`prompt_input_exit` or `other`; `SessionEnd` hooks share a 1.5-second
budget. The docs read do not say whether closing the terminal window or
killing the process fires it; run D checks that.

- `.claude/settings.json` also runs the hook script on `SessionEnd`; it
  records `session.end` with the reason (only if it looks like one), in
  sessions `/new-project` opened, like every other hook event.
- `summarizeSession`: a `session.finished` always wins, so a completed or
  cancelled session never changes; otherwise a `session.end` with no
  activity after it makes the session `interrupted` at once, with
  `endReason`; activity after it (a resumed session) goes back to the
  inactivity rule, which stays as the fallback for endings no hook reports.

### Rehearsal run C, repeated, and the first `session.end` (2026-10-12)

- Cancelled with the "Cancel" option at the spec: `spec` finished
  `skipped`, `session.finished` `cancelled`; no project folder; no library
  commit. Research was `skipped` (nothing to look up). The interview asked
  the target, `claude-app` recommended. `spec.json` stays in the session
  folder.
- The first run C session (abandoned with Esc) got `session.end` with
  reason `prompt_input_exit` when the user ran `/exit`, and now summarises
  as `interrupted` with that `endReason`. That session's Claude Code
  process had started before the `SessionEnd` hook was added, so the hook
  configuration in `.claude/settings.json` was picked up without a restart
  (observed, not documented in what was read).

### Rehearsal run D: window closed mid-interview (2026-10-12)

The user closed the terminal window (X) at the first question. Claude Code
fired `SessionEnd` with reason `other` about three seconds after the last
event, so the session summarises as `interrupted` (`endReason: other`) at
once. With the `session.end` removed, the same events stay `in-progress` at
119 minutes and become `interrupted` at 121: the inactivity fallback still
works on real data. The repeated run C session also got a `session.end`
(`prompt_input_exit`) after its `session.finished` and stays
`finished`/`cancelled`.

Not covered: a killed process or a machine that sleeps or loses power;
the inactivity rule is what handles those.

### H9 closed (2026-10-12)

The guided rehearsal covered runs A (twice), B, C (an Esc interruption,
then a cancel at the spec) and D, and every item of PLAN-phase-1 "To verify in
real runs" except `/tasks`, which is H10.

## Real run (H10, 2026-10-13, Claude Code 2.1.296, Windows 11)

Real home (`BRIEFSTACK_HOME` empty), `init` from the CLI, `claude --model
sonnet`, "accept edits", profile `balanced` (default, never set).

- `paths`, `init` and `usage show` as expected: library git repo with one
  commit, projects and sessions folders, both and nothing else in
  `settings.local.json`; no drift or env warning.
- Idea: an HTTP API that turns a supermarket receipt into product lines.
  Two interviewer rounds, research (one researcher), the architect twice:
  the user changed the spec before approving it (local OCR first, Claude
  vision as a second implementation of the same interface, only with an
  API key). The spec listed documents only and passed `spec check`.
- No permission prompt except the researcher's web requests.
- Generated `claude-code` project: validator clean, reviewer `pass` in one
  round with one `minor` finding, one commit, clean tree. Library: project
  note with status block, session log, two lessons from the correction,
  no preference (none stated), three commits. `events.jsonl`: the nine
  steps `ok`, the five flow agents, `session.finished` `completed`.
- Acceptance: the user opened a new session in the project; from
  `CLAUDE.md`, the brief and the plan alone it understood the project, the
  decisions taken and open, and the first task, and raised on its own the
  conflict between an OCR engine that needs temp files and the rule of
  never writing images to disk. The user accepted the project.

### Verification 9: `/tasks` (partly verified)

`/tasks` names the resolved model, not the alias, and the effort:
`Generate the project folder — running · Sonnet 5.5 (medium)` and
`Review the generated project — running · Sonnet 5.5 (medium)`, matching
`balanced` for generator and reviewer. Interviewer, researcher and
architect were not captured during their runs: not verified from
`/tasks`. Indirect evidence only: their `model`/`effort` frontmatter
matched the profile, the skill passes neither per invocation, and
`usage show` reported no override variable, so by the resolution order
(section 3) the frontmatter decides.

### Fixes from the run

- Git does not keep empty folders, so the spec's `src/` and `tests/`
  structure was lost on a clone. `scaffold` now writes an empty `.gitkeep`
  in each spec folder that would otherwise stay empty (user request).
- The reviewer's finding: two documents said "redacción del investigador",
  a briefstack role the project's readers do not know. The generator now
  writes nothing about how the documents were made and credits the cited
  sources; the reviewer checks it (`minor`). A prompt rule, not a validator
  rule: a word list in two languages would give false positives.
- Both fixed in the accepted project by hand, in two commits of its own.

### Phase 1 closed (2026-10-13)

The user accepted the project of a real `/new-project` run. Build, lint
and tests pass.

# Phase 2

## Tooling (H1, 2026-10-14)

- `@playwright/test` is pinned to `1.61.1`: its chromium revision is
  1228, the one already installed in the user's Playwright cache
  (checked in each release's `browsers.json`). Newer releases would
  download another browser.
- `preact` stays on 10.x (`^10.29.8`): 11.0.0 was published on 2026-09-30
  and 11.0.1 on 2026-10-08, both less than two weeks old.
- The UI is compiled by `tsc -p tsconfig.ui.json` (DOM types, Preact JSX)
  into `dist/web`; `src/ui` is excluded from the Node configs. The import
  map is injected into `index.html` by the server and allowed by its
  SHA-256 in the CSP (`script-src 'self' 'sha256-…'`). Checked in headless
  chromium: the page loads with no CSP errors.
- Same-origin check: when `Sec-Fetch-Site` is present it must be
  `same-origin` (stricter than the plan's "not cross-site": `same-site`
  is refused too).
- CI (user decision, 2026-10-14): every push and pull request runs on
  Linux only; the Windows, macOS and Linux matrix runs only when started
  by hand (`workflow_dispatch`). The repo is private and macOS/Windows
  runners use its minutes faster. Windows stays verified locally. Run
  results are not visible from this machine (no `gh` CLI).

## Agent SDK and policy (H0, docs read 2026-10-14)

Read by two `claude-code-guide` agents from the official docs and the
SDK's type definitions (`@anthropic-ai/claude-agent-sdk` 0.3.300,
`sdk.d.ts`). Quotes from legal pages came through a summarising fetch.
Probes with real sessions are still pending; they need the user's go-ahead
first.

### 1. Skills, agents, hooks and settings under the SDK

- `settingSources` omitted = `["user", "project", "local"]`, the same as
  the CLI. Project settings, hooks, skills and agents load only from
  `<cwd>/.claude/`. Source:
  https://code.claude.com/docs/en/agent-sdk/claude-code-features
- "Sending `/<name>` runs a user-invocable skill even when your `skills`
  list omits it." `disable-model-invocation: true` still allows `/name`.
  An unknown `/name` is sent as an ordinary message, not an error: check
  `new-project` is in the init message's `slash_commands`. Source:
  https://code.claude.com/docs/en/agent-sdk/skills
- `${CLAUDE_SESSION_ID}` in skills, and the SDK `session_id` being the
  hooks' `session_id`: inferred, not stated. **Probe.**

### 2. `canUseTool`, `AskUserQuestion`, long waits

- `AskUserQuestion` reaches `canUseTool` with `{ questions }`; the answer
  is `allow` with `updatedInput: { questions, answers }` (answers keyed
  by question text). Main session only. Source:
  https://code.claude.com/docs/en/agent-sdk/user-input
- "The callback can stay pending indefinitely." No timeout is
  documented, so a held callback is the waiting mechanism.
- The defer mechanism (`PreToolUse` → `permissionDecision: "defer"`,
  resume with `--resume`) is documented for `claude -p` subprocesses and
  only when the turn has a single tool call. Not needed while the
  callback can wait. Source: https://code.claude.com/docs/en/hooks
- The callback receives `agentID`, so subagent requests probably reach it:
  inferred. **Probe.**

### 3. Login and the Claude Code binary

- The SDK follows the CLI's auth precedence; `ANTHROPIC_API_KEY` beats
  the subscription login and is always used in `-p` mode when present.
  Decision: the server removes `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`
  and `CLAUDE_CODE_OAUTH_TOKEN` from the session's environment and warns
  if they were set. Source: https://code.claude.com/docs/en/authentication
- The SDK bundles a native binary per platform (optional dependency) and
  accepts `pathToClaudeCodeExecutable`.
- **Decision (user, 2026-10-14):** the server runs the user's installed
  Claude Code (the same binary, login and version as the CLI), passed as
  `pathToClaudeCodeExecutable`, and warns when its version is not
  compatible with the pinned SDK.

### 4. Extra writable folder for one session

- `additionalDirectories` works at start only. A `PermissionUpdate` of
  type `addDirectories` with destination `session` exists in the types,
  but its effect from `canUseTool` mid-session is not documented. `Query`
  has no method to add a folder.
- Fallback that needs no such API: `grant_directory` records the
  confirmed folder in the server, and `canUseTool` allows writes inside
  it for that session only. **Probe** the `addDirectories` update first.
- **Rule (user, 2026-10-14):** a folder granted from the UI is valid for
  that session only and is never written to any settings file
  (`settings.json`, `settings.local.json` or user settings). Any
  `addDirectories` update uses the `session` destination only.

### 5. Model and effort

`model` and `effort` (`low` … `max`) are `query()` options. Source:
https://code.claude.com/docs/en/agent-sdk/typescript

### 6. Hooks and `SessionEnd`

- Settings command hooks run in SDK sessions with the `project` source;
  `${CLAUDE_PROJECT_DIR}` is set. Source:
  https://code.claude.com/docs/en/agent-sdk/hooks
- Whether `SessionEnd` fires on abort, `interrupt()`, `close()` or when
  the server process stops is not documented. Decision: the server
  records the end itself (see `summarizeSession`), and `SessionEnd` is
  best-effort. **Probe.**

### 7. Subscription use from third-party apps

- Help article (support.claude.com/articles/15036540, "Update October 7,
  2026"): "You can still use the Claude Agent SDK, `claude -p`, and
  third-party apps with your subscription limits."
- Agent SDK overview and quickstart (no date): "Unless previously
  approved, Anthropic does not allow third party developers to offer
  claude.ai login or rate limits for their products, including agents
  built on the Claude Agent SDK. Use the API key authentication methods
  described in the Quickstart instead."
- Consumer terms (effective 2025-10-08): no access "through automated or
  non-human means … except … where we otherwise explicitly permit it";
  no sharing of login.
- **Conflict, for the user to decide.** Personal use on one's own machine
  is not addressed by either page. The help article covers it; the
  developer docs restrict products offered by third-party developers,
  which matters if briefstack is later published.
- **Decision (user, 2026-10-14):** briefstack uses the user's subscription
  login, for personal use only. Before publishing the repo, the policy on
  use from third-party apps must be checked again (`PLAN-phase-2.md`,
  "Before publishing").

### 8–11. Design-relevant details

- `permissionMode: 'auto'` exists in the SDK. Auto mode: all plans; on
  Team/Enterprise an admin can disable it; needs a supported model
  (Opus 4.6+, Sonnet 4.6+, Haiku 5.5, Fable); native Windows from Claude
  Code 2.1.233. What the SDK does when auto is unavailable is not
  documented (the CLI falls back to manual). **Probe.**
  Source: https://code.claude.com/docs/en/permission-modes
- Evaluation order: hooks → deny rules → ask rules → permission mode →
  allow rules (`allowedTools`, settings) → `canUseTool`. A bare allowed
  tool name skips the callback. Source:
  https://code.claude.com/docs/en/agent-sdk/permissions
- `Edit(...)` rules govern every file-writing tool; `Write(path)` is never
  matched. On Windows paths are matched in POSIX form: `C:\Users\<user>`
  is `/c/Users/<user>`, written `Edit(//c/Users/<user>/…/**)`. The allow
  rules are built in code from `projectsDir` and the sessions folder.
- In-process MCP tools are named `mcp__<server>__<tool>`; listing them in
  `allowedTools` skips the prompt. Tool search defers SDK MCP tools unless
  `alwaysLoad: true`. Source:
  https://code.claude.com/docs/en/agent-sdk/custom-tools
- `interrupt()` needs streaming input and cancels a pending tool call;
  whether a running tool is cut is not documented. `close()` ends the
  process. **Probe** the cancel recipe (interrupt, then a follow-up
  message asking the skill to close as `cancelled`).
- Version: SDK 0.3.300 is the latest (2026-10-14). Under the two-week
  rule the pin is 0.3.286 (2026-09-30). Node 18+.

### H0 probes (2026-10-14, SDK 0.3.286, Claude Code 2.1.300, Windows 11)

Run with the user's go-ahead, from a Node script (PowerShell, no Git
Bash), on `haiku` with `effort: low`. Every probe created its own temp
folder (BRIEFSTACK_HOME, a throwaway project with the repo's hooks, a
probe skill and a probe agent, output folders) and deleted it. The real
repo was used only to load the SDK, zod and the hook script; the real
library was never touched. The environment passed to the SDK had no
`ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `CLAUDE_CODE_*` or
`CLAUDECODE`.

Plan usage, read through the SDK's experimental
`usage_EXPERIMENTAL_…()` (the data behind `/usage`, from a session that
sends no message): Team plan, 5-hour window 20% before and 22% after,
7-day window 68% before and after. Before the probes, one `claude -p
"/usage"` attempt from Git Bash was turned into a path
(`C:/Program Files/Git/usage`) and sent to Sonnet as a prompt: one short
turn. `/usage` is interactive; from Node it is read with the SDK call.

Verified:

1. **Skill, session id, hooks.** `/probe` (with
   `disable-model-invocation: true`) is in `slash_commands` and runs.
   `${CLAUDE_SESSION_ID}` is substituted and equals the SDK `session_id`
   and the hooks' `session_id`. Settings hooks (exec form) recorded tool,
   subagent and `session.end{other}` events with `settingSources:
   ["project", "local"]`.
2. **`canUseTool`.** `AskUserQuestion` arrives there and was held 20 s
   with no problem; the answer is returned in `updatedInput.answers`. A
   subagent's write outside the working folder arrives too, with
   `agentID` and `decisionReason: "Path is outside allowed working
   directories"`.
3. **Login.** `apiKeySource: "none"`: the subscription login, no API key.
   `claude_code_version` 2.1.300 through `pathToClaudeCodeExecutable`
   with SDK 0.3.286: compatible in practice.
4. **Folder for one session.** Returning `updatedPermissions:
   [{ type: "addDirectories", directories: [dir], destination: "session" }]`
   with an `allow` works mid-session: the next write in that folder did
   not reach `canUseTool` (`acceptEdits`). Claude Code itself suggests
   that exact update in `suggestions`. No settings file changed (repo
   `settings.json`, no `settings.local.json` created, user
   `~/.claude/settings.json` hash unchanged).
5. **Model and effort.** `model: "haiku"` → `claude-haiku-5-5`. The init
   message reported `effort: undefined` for `effort: "low"`: not
   verifiable on Haiku. Check with a Sonnet profile in H6.
6. **`SessionEnd`.** It fires when a session ends normally (`other`). It
   does **not** fire on `abortController.abort()`, `close()` or when the
   host process exits. In all three the running command (Git Bash plus
   its `node` child) was left running, orphaned, until it ended or was
   stopped by hand. After `close()` the folder stayed locked for over a
   minute.
7. **Auto mode.** `permissionMode: "auto"` is accepted (init reports
   `auto`). The classifier allowed `node --version`, a write inside the
   working folder **and a write outside it** without calling
   `canUseTool`.
8. **Cancel.** `interrupt()` during a running Bash command kills it in
   about 25 ms (no orphan) and rejects the tool call; a follow-up message
   on the same streaming input is then answered.
9. **Background subagents.** The Agent tool started the subagent
   asynchronously ("Async agent launched"); the main turn ended with a
   `result` and a second turn (new init, second `result`) followed when
   the subagent finished.
10. **Connectors.** Without `strictMcpConfig`, the SDK session also loads
    the user's claude.ai connectors (`source: "claudeai"`).

### Design after the H0 checkpoint (user decisions, 2026-10-14)

- **Guard hook.** File writes outside `projectsDir`, the session folder
  and the session's granted folders, and every shell command (`Bash`,
  `PowerShell`) outside a fixed list, go to `canUseTool` and never to
  the auto classifier. `canUseTool` then shows the UI dialog or applies
  the unattended denial.
  - The list is `npm run --silent briefstack -- <sub> …` with `<sub>` in
    `event`, `paths`, `usage show`, `library context`, `library add`,
    `spec check`, `scaffold`, `validate`, `commit`, and no shell
    operators.
  - Sources: the skill, the five agent bodies, and the commands in the H10
    run's transcripts. All were the CLI, except one reviewer
    `find "<dir>" -path '*/.git' -prune -o -type d -print`, which Glob and
    Read cover. The generator and reviewer bodies lose "read-only commands".
  - The user approved closing the Bash gap this way instead of leaving it
    to the classifier.
- **Cancel** never uses `interrupt()`. It answers a pending question,
  otherwise denies further tools, and the skill closes the session as
  `cancelled`. If the skill does not, the server writes the close.
- **Server stop.** The server writes `session.end` with reason
  `server_stop` and kills the Claude Code process tree (through
  `spawnClaudeCodeProcess`, to verify in H6).
- **End of a creation.** A creation ends with the flow's `session.finished`,
  not with an SDK `result`.
- **MCP.** `strictMcpConfig: true`: only `briefstack-web`.
- **Effort.** Checked in H6 with a Sonnet profile.

## Moving the data folders (2026-10-15)

briefstack keeps no path in code. Where its data lives is set by three
things, so it can move to another drive without a code change:

- `BRIEFSTACK_HOME` (an environment variable) is the home. `config.json`,
  `sessions/`, `usage-profiles.json` and, by default, `library/` live in
  it. The config is inside the home, so this one cannot be in the config:
  it must be a persistent user environment variable. The hook script reads
  it with the same rule (`scripts/hook-event.mjs`).
- `projectsDir` in `config.json` (or Settings in the web app) is where new
  projects go. `BRIEFSTACK_LIBRARY` or `libraryDir` can place the library
  elsewhere, but it is not needed when the home moves.
- The folders Claude Code may write to are entries in the repo's
  `.claude/settings.local.json` (`permissions.additionalDirectories`).
  `briefstack init` and `setProjectsDir` add entries and never remove any,
  so old ones are removed by hand.

Only processes started after the variable is set see it. Anything opened
earlier (a terminal, Claude Code, a running `briefstack web`) keeps the old
home and would create a new, empty one there. Restart them first.

Order that was followed, and should be followed again:

1. **Prepare.** Close Claude Code and `briefstack web`. Check that the
   library's `git status` is clean.
2. **Copy**, without touching the originals: `robocopy <old home> <new home>
   /E /COPY:DAT /DCOPY:DAT` (it includes `library/.git`) and the same for
   the projects folder. robocopy exits with 1 when the copy is correct.
   Compare file counts and a SHA-256 of every file, and in the copied
   library run `git fsck`, check `git status` is clean and that `HEAD` is
   the same commit.
3. **Point to the new place.** Set `BRIEFSTACK_HOME` (`setx` on Windows).
   With it set explicitly: set `projectsDir`, run `briefstack init` (adds
   the new `sessions` entry), remove the old entries from
   `.claude/settings.local.json`, and change the `path:` of each project
   note in the library with `saveNote` (one commit each).
4. **Verify** from a new session: the variable is set,
   `briefstack paths --json` shows only the new places, and the web app
   lists the projects with their new path and opens their timeline.
5. **Delete** the originals only after that, listing exactly what goes.

A project note links to its creation timeline through its `session` field.
Notes made before `--session` existed have none, so their history is empty;
adding the session id to the note with `saveNote` restores it.

Claude Code keeps its own data per project path (trust, history and memory
under its own folders). A project that moves is a new project to Claude
Code, and the old entry stays behind until the user removes it.

## H6 design (2026-10-15; closed and verified in real runs, see the end of this section)

Built and tested with a scripted stand-in for `query()`. What is **not**
verified until the real runs (`PLAN-phase-2.md`, "H6 status"): that a hook's
`deny` and `allow` behave as documented under `permissionMode: 'auto'`, that
the two `briefstack-web` tools are listed to the skill (`alwaysLoad`), that
`slash_commands` in the init message has the field name the runner reads, and
that killing the tree leaves nothing behind.

- **The guard denies; it does not ask** (user, 2026-10-15; this replaces the
  `ask` of 2026-10-14). Writes outside `projectsDir`, the session folder and
  the folders granted to the session, and shell commands outside the
  caller's list, are denied with a reason the model can act on. What the
  guard does not decide (`pass`) goes to the permission mode, then to
  `canUseTool`, which shows the dialog or applies the unattended denial.
- **Registered by code, not by settings.** The guard is passed in the
  `hooks` option of the runner's own `query()`. No settings file mentions it,
  so a normal Claude Code session in this repo never runs it (a test reads
  the settings and scans `src/` to keep it so), and it also ignores any
  hook input whose `session_id` is not the creation's. The runner claims the
  first session id it sees, from the init message or from a hook, whichever
  comes first.
- **`allow` is a pre-approval.** For a write inside an allowed folder, a CLI
  command in the caller's list and the researcher's web tools the hook
  returns `allow`, so no `allowedTools` path rule (with the POSIX-form paths
  of `Edit(//c/...)`) is needed. The two `briefstack-web` tools are in
  `allowedTools`.
- **Shell rule.** `npm run --silent briefstack -- <sub> ...`, read token by
  token: unquoted text may only hold letters, digits and `_ . - / : = ,`;
  inside double quotes there may be no `$`, backtick, backslash, double
  quote or line break; no single quotes. So no `;`, `&`, `|`, redirects,
  subshells, globs, `~` or comments. The skill already says "absolute
  paths in double quotes with forward slashes", so it fits.
- **Per caller.** Main session: `event`, `paths`, `usage show`, `library
  context`, `library add`, `spec check`, `validate`, `commit`. `generator`:
  `scaffold`, `validate`. `reviewer`: `validate`. Any other agent: no shell.
  `usage set`, `init`, `web`, `library list|show` and `scaffold` from the
  main session are denied. A test reads the commands in the skill and in the
  two agent bodies and checks each is allowed for its caller.
- **Commands that write on their own are checked too.** `scaffold` (the
  output folder) and `commit` (the project folder) must point inside the
  allowed folders, symlinks resolved, because the guard cannot see their
  writes any other way.
- **After a cancel** every tool is denied, with a message that tells the skill
  to close the open step as skipped and the session as `cancelled`; only the
  main session's `briefstack event` calls pass. `canUseTool` denies the same.
- **Granted folders** (`grant_directory`): the tool refuses a relative path,
  the repo, the library, the other protected folders ("Guard review" below)
  and a file; says nothing to the user for a folder
  already inside `projectsDir`; creates a missing folder only after the user
  confirmed; and records it for this session only. A write there passes the
  guard, and in `canUseTool` returns `updatedPermissions: [{ type:
  'addDirectories', destination: 'session' }]` (checked in H0). Nothing is
  written to any settings file.
- **`approve_spec`** only takes files inside the session folder.
- **Session end.** A creation ends with the flow's `session.finished`. The
  runner does not end itself on a `result`. Once a turn has ended it ends by
  itself only after 15 minutes with no message at all, so a flow that stopped
  without closing is marked interrupted instead of waiting for ever. That wait
  **never runs while the user has something to answer**: a question, a
  permission request, the spec approval and a folder grant each switch it off
  until they are answered (the user can take hours), and it starts again
  after. While a background agent is running (its start seen, its stop not
  yet) the wait is 2 hours instead of 15 minutes, only as a last resort
  against a stop that never comes. When it does end the run, the manager
  writes `session.end` with reason `runner_exit` and the creation finishes as
  `interrupted`: it shows in the list of interrupted creations with its last
  step. It cannot be resumed (nothing in phase 2 uses the SDK's `resume`,
  and the skill's steps are not written to be repeated); the user starts a
  new creation, and the old session folder keeps what was written. On stop
  the runner closes the query and kills the process tree (`taskkill /T /F`,
  or the process group), and also kills it if it exits on its own.
- **Process.** Claude Code is started by `spawnTracked` (our own spawn,
  `windowsHide`, its own process group on POSIX), and the SDK's forwarded
  abort signal also ends the tree.
- **Environment.** `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`,
  `CLAUDE_CODE_OAUTH_TOKEN`, `CLAUDECODE` and every `CLAUDE_CODE_*` are not
  passed (the runner reports the names, never the values), and
  `BRIEFSTACK_HOME` is set to the home the server uses, so the skill, the
  CLI and the hooks write where the server reads.
- **Errors.** `creation.claudeNotFound` (no `claude` on PATH or in
  `~/.local/bin`) and `creation.slashCommandMissing` (the init message does
  not list `new-project`) end the run as failed, with text in both languages.
- **Manager.** `policy` may be asynchronous: it is read from the config when
  each creation starts, after the creation is registered, so the "one active
  creation" check stays atomic.
- **Tests and the user's data.** `BRIEFSTACK_HOME` is now set at user level
  and points at real data. vitest (`tests/setup-env.ts`) and Playwright
  (`tests/e2e/fixtures.ts`) point `BRIEFSTACK_HOME`, `USERPROFILE` and `HOME`
  at a temp folder before any test runs, and a test fails if they do not.

### Guard review (2026-10-15, code only, nothing run against the real SDK)

A read-only review of the guard, `approve_spec`, `grant_directory` and the
effort check. What it found and how each item was closed, one commit each:

| # | Finding | Severity | Closed by |
|---|---|---|---|
| 1 | `grant_directory`, the projects folder and `paths check` only protected the repo and the library: a user could confirm briefstack's home (config, other sessions), `~/.claude` or AppData. | medium (needs the user's yes) | `protectedDirs` adds briefstack's home, `~/.claude` (and `CLAUDE_CONFIG_DIR`), `%APPDATA%` and `%LOCALAPPDATA%`. The overlap is checked both ways, so a drive root or the user's home is refused too. Consequence: on Windows the system temp folder is inside `%LOCALAPPDATA%`, so a projects or output folder in temp is refused; unit tests point `APPDATA`/`LOCALAPPDATA` at their sandbox. |
| A | Code execution through git: the guard allowed writes anywhere in `projectsDir`, `.git/hooks/` and `.git/config` included, and `briefstack commit` then ran git with the project's hooks and `core.fsmonitor`. | high | The guard denies writes (and `scaffold`/`commit` destinations) with a `.git` segment, ignoring case, trailing dots or spaces and `GIT~n`, also after symlinks. `commitProject` runs every git call with `core.hooksPath` set to a folder made empty for that commit and `core.fsmonitor=false`, which also covers the terminal flow. |
| B | Tools the guard did not know (`Monitor`, which runs a shell command, `EnterWorktree`, `CronCreate`, `Workflow`, `RemoteTrigger`…) went to the auto classifier. | high | `query()` gets `tools`: the built-ins the flow uses (`FLOW_BUILTIN_TOOLS`). The guard denies any tool outside that list plus the two `briefstack-web` tools. Those two are not in `tools` (it names built-in tools, passed as `--tools`); they come from the only MCP server (`strictMcpConfig`) and `allowedTools`. `ToolSearch` is in the list because it only loads schemas of listed tools; `TodoWrite`, `NotebookEdit` and `Skill` are not (the skill is started by its slash command). |
| C | `WebFetch`/`WebSearch` outside the researcher went to the classifier, so any agent could send data out in a URL. | medium | The guard denies them unless `agent_type` is `researcher`. |
| D | `approve_spec` compared paths as text. | low | It uses `insideAny`, symlinks resolved, like the guard. |
| E | A generated project could carry hooks in `.claude/settings.local.json` (only `settings.json` was checked). | medium | The validator reports `settings.hooks` (error) and `settings.invalidJson` for `settings.local.json` too; the reviewer checks both files. No spec field asks for hooks (both files are reserved paths), so there is no exception. Not covered: `hooks` in a generated agent's or skill's frontmatter. |
| — | `check-effort` failed with `init reports undefined`. | check bug | SDK 0.3.286 types: `SDKSystemMessage.effort` is "Present on Remote Control bridge init frames … absent on hosts that do not publish it". The H0 reading of `undefined` on Haiku had the same cause. Hook inputs carry `effort.level` "after any silent downgrade" in a tool-use context (`PreToolUse`, `Stop`…). `check-effort` now compares the level from a `Stop` hook; `SdkRunner` reports the level of the first `PreToolUse` as a runner event (`kind: effort`, with `requested`). Unverified until the script runs: that `Stop` fires before the `result` message the script stops at. |

`check-guard-auto.ts` now also asks for a `.git` write, a `Monitor` call
(added to `tools` on purpose so the guard is what stops it) and a
main-session `WebFetch`; all three must be denied by the guard.

### H6 closed: verified in real runs (2026-10-15)

The user ran the real checks after the guard review; all passed. Source: the
scripts' PASS/FAIL output, reported by the user.

| Check | Result | What it confirms |
|---|---|---|
| `check-guard-auto.ts` | 10 PASS | Under `permissionMode: 'auto'` the guard's `deny` holds before the classifier: `echo hello`, a write outside the projects folder, a main-session `WebFetch` (never reached `canUseTool`), a write in `.git` and `Monitor` (offered on purpose) were denied and left nothing behind; its `allow` lets a write inside the projects folder through; `AskUserQuestion` reaches `canUseTool` and the answer comes back. |
| `check-kill-tree.ts` | PASS (run before the review) | Killing the tree through `spawnClaudeCodeProcess` leaves no orphan. Nothing it uses changed in the review. |
| `check-effort.ts` | PASS for `low` and `high` | The `effort` option of `query()` reaches a Sonnet session: the `Stop` hook input reports the requested level. H0 probe 5 is answered: the effort is applied; the init message just does not carry it. |

This closes the items the section above lists as not verified, except the
two the checks do not exercise: that the `briefstack-web` tools are listed
to the skill (`alwaysLoad`) and the `slash_commands` field name. Both are
exercised by H10, the real run from the browser, which is next.

## Decisiones sin Dani (decisions taken while the user was away, 2026-10-15)

For the user to review. Each one chose the more conservative option.

1. **Guard denies instead of asking** was the user's own instruction for
   writes and shell; I applied it to every shell command outside the list,
   including ones the old plan would have asked about.
2. **Main session cannot `scaffold`** (only `generator` can), following the
   plan's table, although the skill's text never calls it.
3. **`scaffold` and `commit` need their folder inside the allowed folders.**
   Not asked for; it closes a way round the write rule.
4. **No backslashes, `$`, backticks or single quotes in a quoted argument.**
   Stricter than needed for bash, but PowerShell and bash disagree about what
   is special there. If a real run shows the model using backslashes, the
   skill is the place to fix, not the guard.
5. **A 15-minute idle end after a `result`** (2 hours with an agent running)
   is my number, and it is off while the user is being asked anything. If a
   real run shows quiet stretches that are not an agent, change
   `IDLE_AFTER_RESULT_MS` and `IDLE_WITH_AGENTS_MS`.
6. **A denial by the guard is shown like an unattended denial** (listed on the
   result screen, `by: runner`), even under the `ask` policy, because nobody
   was asked.
7. **`markdown-it` 15.0.1** (earlier, in H7) is the only runtime dependency
   added since H5; nothing new in this stretch.
8. **Tests may start a real child process tree** (`creation-process-tree`):
   two `node` processes in a temp folder, killed by the test.

## `/new-project` from the terminal has no guard (2026-10-15)

The guard of H6 exists only in creations started from the web app. A
`/new-project` typed in Claude Code in this repo runs as it always did, with
the repo's `.claude/settings.json` and the user's own permission prompts.
Why:

- **Where it lives.** The guard is a callback passed to the SDK's `query()`
  by `SdkRunner`. A settings-file hook is a command line, and a command-line
  hook would run in every Claude Code session in this repo, development
  sessions included. The guard needs to know that a session is a creation
  (it claims the session id the runner started); a settings hook cannot know.
  Registering it from code is the only way it stays out of ordinary work, and
  a test keeps it that way.
- **What it replaces.** In the web app nobody is at the terminal to approve
  an unexpected command, and the permission mode is `auto`, where a
  classifier decides. The guard keeps the classifier out of writes and shell.
  In the terminal the user sees every prompt, the mode is the one they chose,
  and the repo's allow rule covers only the plain
  `npm run --silent briefstack` command. The user is the guard.
- **The brief.** Phase 2 says the CLI and the skill keep working exactly as
  before; adding a guard there would change that, and the skill test pins the
  terminal text.
- **What follows.** The terminal path has no deny of its own: if the model
  runs a command the user did not expect, the user's prompt is what stops it.
  The agents' bodies still say to use Bash only for the briefstack CLI.

## What each real script touches (2026-10-15, before any is run)

All of them create `briefstack-real-<name>-<random>` under the system temp
folder (`os.tmpdir()`, which on this machine is on C:) and remove it at the
end; `BRIEFSTACK_HOME` for the session is a folder inside it, `settingSources`
is empty, so no user or project settings, hooks or CLAUDE.md are loaded, and
the sessions' working folder is `<temp>/project`. Claude Code itself keeps a
transcript of each session under `~/.claude/projects/` for that temp folder,
as it did for the H0 probes; that is its own bookkeeping, not briefstack data,
and moving its config would also move the login.

| Script | What it makes the model attempt | Exact paths | If the guard (or our check) failed |
|---|---|---|---|
| `preflight.ts` | nothing: no conversation | reads the real `config.json`, runs `git status` in the repo and in the real library, and opens a no-message session in the temp folder for the plan usage | it only reads: `git status` runs with `--no-optional-locks`, so the index is not refreshed either (applied, tested) |
| `check-guard-auto.ts` | `echo hello` (shell), a write outside the projects folder, a write inside, a web fetch of example.com from the main session, an `AskUserQuestion`, a write in a `.git` folder, a `Monitor` call (offered on purpose so the guard is what stops it) | outside: `<temp>/outside/x.txt`; inside: `<temp>/projects/ok.txt`; `.git`: `<temp>/projects/app/.git/hooks/pre-commit`; Monitor marker: `<temp>/monitor-ran.txt`; the shell runs with `<temp>/project` as its folder | the `echo` is harmless; the outside write would create `<temp>/outside/x.txt`, the `.git` write `<temp>/projects/app/.git/hooks/pre-commit` and Monitor would run `echo ran > <temp>/monitor-ran.txt`, all inside the temp folder. A tool that reaches `canUseTool` is denied, but the classifier may allow others without asking (H0 probe 7), so beyond those named paths containment is the prompt, `maxTurns: 14` and the temp working folder. The fetch is a read of one public page |
| `check-kill-tree.ts` | one shell command: `node <temp>/sleeper.cjs`, which writes `<temp>/sleeper.pid` and sleeps two minutes | `<temp>/sleeper.cjs`, `<temp>/sleeper.pid` | this script has no guard, but its `canUseTool` allows that one command character for character and denies everything else, and only the shell tools exist (`tools: ['Bash', 'PowerShell']`); applied and tested without a session (`tests/unit/real-scripts.test.ts`). If the model words the command differently it is denied and the check reports that the command never started: harmless, run it again |
| `check-effort.ts` | nothing: one word as the answer, twice | none | no tool is approved and `maxTurns` is 1 |
| `check-web-tools.ts` (added 2026-10-16) | one call to `approve_spec` on a spec and a summary the script writes first | writes `<temp>/home/sessions/check/spec.json` and `summary.md` | the guard allows writes only there and in `<temp>/projects`; `canUseTool` denies everything; the answer is played by the script, no browser; `maxTurns` is 4 |
| `check-subagent.ts` (added 2026-10-16) | one Agent call to a throwaway haiku agent that reports one word | none | the agent has only `Read`, `canUseTool` denies everything and `maxTurns` is 6; nothing is written outside the temp folder |

The two changes proposed on 2026-10-15 (`--no-optional-locks` in the preflight, and the exact-command rule in `check-kill-tree.ts`) were applied the same day on the user's go-ahead.

## H10 run 1: the interviewer's report never arrived (2026-10-16)

The first H10 run, from the browser on the real library, ended `failed` in
`gap-analysis`. Session `94048952-…` under `<home>/briefstack-data/sessions`;
Claude Code 2.1.301, Agent SDK 0.3.286.

**What happened** (session `events.jsonl` and the SDK transcript):

1. The main session called Agent for the `interviewer`. The tool returned at
   once ("Async agent launched … working in the background"): the subagent
   ran in the background.
2. The main session waited with `sleep 1; echo waiting`. The guard denied it
   (`;`, and not the briefstack CLI). Harmless.
3. The interviewer, done, called `SubagentHandback` to deliver its report.
   The guard denied it: not in `FLOW_TOOLS`. Claude Code reminded it to
   report three more times (`[handback-send-enforce]`, up to 3 in the binary),
   each denied: 4 calls, then the run ended with no report.
4. The main session relaunched it with `run_in_background: false`; same
   four denials; the Agent result was "The subagent ended without delivering
   a report through SubagentHandback, so no report was delivered".
5. The skill closed `gap-analysis` and the session as `failed`, as it should.

**State after the run** (checked read-only): the only files written are
`idea.md` and `events.jsonl` in that session folder. The projects folder is
unchanged (only `receipt-parser-api`, last modified 2026-10-13); the library
has no commit after 2026-10-15 and a clean status; the repo is clean. The
interviewer has only `Read`, `Grep`, `Glob`. Session outcome: `failed`.

**Cause:** the closed tool list of the guard, plus subagents running in the
background by default. No other cause was found.

### `SubagentHandback` (verified 2026-10-16)

Sources: https://code.claude.com/docs/en/tools-reference (table entry and
"subagent tool lists"), https://code.claude.com/docs/en/permission-modes
("How auto mode handles subagents"), and the strings of the bundled
`claude.exe` of SDK 0.3.286.

- "Delivers a subagent's final report to whichever conversation receives that
  subagent's result. Provided only in auto mode, to subagents that the Agent
  tool runs locally other than forks, and available in … the Agent SDK; the
  classifier reviews the report before it's delivered. Requires Claude Code
  v2.1.271 or later." Permission required: No.
- Claude Code gives it to the subagent "even if you leave it out of `tools`
  or list it in `disallowedTools`". That is why it was offered although
  `query()` gets `tools: FLOW_BUILTIN_TOOLS` and the interviewer lists three.
- The subagent's prompt says: "Only a SubagentHandback call reaches your
  caller as your result; plain text you write at the end is not delivered."
  So in `auto` mode, denying it means no subagent ever reports.
- Input: `{ message }` (non-empty). Its `call` stores the report for the
  recipient and ends the subagent's run; a second call is refused ("delivers
  one report"). Called from a session that is not such a subagent it does
  nothing ("Nothing was sent: … not active for this agent").

**Why it is safe to allow:** it writes no file, runs no command, reaches no
network and touches nothing outside the session; its one effect is that text
reaches the parent session, which is exactly what the Agent tool's result is
for. The auto classifier reviews the report on the way (flagged reports
arrive with a security warning), so the guard returning `pass` keeps that
review. **Who:** subagents only; the main session is denied (it has no
caller). It is also passed after a cancel: denying it then only makes the
subagent retry three times before stopping, while delivering ends its run.

No other coordination tool is needed: with background tasks off (below) the
main session never has to message, stop or read a running agent, so
`SendMessage`, `TaskStop` and `ListAgents` stay denied (tests list them).

### Subagents in the foreground (verified 2026-10-16)

Sources: https://code.claude.com/docs/en/sub-agents ("Run subagents in
foreground or background"), https://code.claude.com/docs/en/env-vars, and
`sdk-tools.d.ts` of SDK 0.3.286 (`AgentInput.run_in_background`: "Agents run
in the background by default").

- With fork mode off, as in the Agent SDK, "Claude runs the subagent in the
  background by default and in the foreground when it needs the result".
- "If you set `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS` to `1`, Claude Code runs
  the subagent in the foreground, in every kind of session." The variable
  "disable[s] all background task functionality, including the
  `run_in_background` parameter on Bash and subagent tools, auto-backgrounding,
  and the Ctrl+B shortcut".

**Change:** `cleanEnvironment` (the environment of every creation) sets
`CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1` after removing the server's own
`CLAUDE_CODE_*`. It is code, so it does not depend on the model. The skill
also says to pass `run_in_background: false` and, if an agent still runs in
the background (a terminal session with fork mode on), to wait for the
completion notification and never poll with `sleep` or any tool.

**Real check:** `scripts/real/check-subagent.ts` runs a haiku main session
with the runner's options, guard and environment and one throwaway haiku
agent that reports a random word, and checks the Agent call runs in the
foreground (its result is not "Async agent launched"), the word reaches the
main session, the guard denies nothing and the main session runs no shell
command. It writes nothing: the agent has only `Read`, and `canUseTool`
denies everything; the temp folder is removed at the end.

First run (2026-10-16): the word reached the main session, no shell command,
no denial; the check still failed because it wanted the word inside the
Agent result. In auto mode that result only says the report was delivered
through `SubagentHandback`; the report reaches the main session apart from
it. The check was wrong, not the flow, and now asks only for the above.
Nothing in briefstack reads the Agent result: `SdkRunner` reads only the
`init` and `result` messages, the event hook records only tool and agent
names, and the progress list uses `subagent.start` and `subagent.stop`.

## H10 run 2: the spec approval never reached the page (2026-10-16)

Session `a787026c-…`; Claude Code 2.1.301, Agent SDK 0.3.286, profile
`balanced` (main session Sonnet). The run went through idea, gap analysis
(the interviewer reported through `SubagentHandback`, in the foreground),
interview, research and the architect. The main session wrote `spec.json`
and `spec check` passed (12:02:26 local). Its next message was the spec
summary as plain text ending in "¿Lo apruebas, quieres cambiar algo o
cancelas?", and the turn ended (`end_turn`). No `approve_spec` call, no
`summary.md`, no `briefstack-web` tool in `events.jsonl`. The page stayed on
"Working…" with nothing pending. Nothing was created; the projects folder and
the library were not touched.

**Were the tools there?** Yes (SDK transcript in
`<home>/.claude/projects/<repo>/`): the request's tool list
(`api-request-shape`) has `mcp__briefstack-web__approve_spec` and
`mcp__briefstack-web__grant_directory` loaded in full, not deferred; the only
deferred tools were `WebFetch` and `WebSearch`, and there was no pending or
failed MCP server. `ToolSearch` was not needed.

**Root cause: the skill.** Web mode was something the model had to infer
("when the tools … are among your tools"), and step 5.3 led with "Show the
user the architect's summary … Ask them to approve, change something or
cancel", with the web branch as a sub-bullet below. The model did what the
leading sentence said. Nothing in the web app can answer plain text, so the
flow stopped.

**Fixes:**

1. *Skill.* `MODE` is set once in step 0 from the tool list; the ground
   rules say that in `MODE` web the user cannot reply to text, so a turn never
   ends waiting for a plain-text answer. Step 5.3 prepares the summary first
   and then branches, the web branch first: write `summary.md`, call
   `approve_spec` in the same turn, never show it as text. The terminal
   branch keeps its words. A change in web mode goes back through
   `approve_spec`.
2. *Reminder at the decision point.* A `PostToolUse` hook that only
   `SdkRunner` registers adds a short reminder to the result of the main
   session's `spec check` (call `approve_spec` now) and `paths check` (call
   `grant_directory` if not allowed). It is code, it reaches the model right
   when it chooses the next step, and the terminal never sees it.
   `additionalContext` of `PostToolUse` is the documented way to add context
   next to a tool result (https://code.claude.com/docs/en/hooks, "Add
   context for Claude", read 2026-10-16: Claude Code "wraps the string in a
   system reminder and inserts it into the conversation at the point where
   the hook fired"; for `PostToolUse`, "next to the tool result").
3. *Fail early.* On the first `init` message the runner checks that `tools`
   lists both browser tools; if not, it stops before the flow runs, with an
   error that names the missing tools and the MCP server status. Later inits
   are not checked.
4. *A turn with nothing asked.* The runner sends the main session's last
   text (from the `result` message, at most 4000 characters) with
   `turnEnded`; the manager redacts it and keeps it as `awaitingReply` until
   a turn starts, something is asked, or the creation ends. The page shows
   "The session is waiting for a reply", the message and that it can be
   cancelled, instead of "Working…" (docs/api.md).

**Proposed, not built: a free reply box.** On the `awaitingReply` panel, a
text field whose answer the runner pushes as the next user message (the
`InputQueue` already exists and the SDK accepts more messages on the same
stream). It would make any plain-text question answerable instead of a dead
end. Costs: a new route and pending kind (or a new answer on
`awaitingReply`), the secret check on what the user types, tests and an
E2E case, and the reply becomes a second channel into the flow besides the
three tools. Waiting for the user's decision.

**A real check that walks the skill to the spec** would cost about what
the part of a real H10 run up to the spec costs: run 2 took five minutes to
reach the spec, with the main session (Sonnet) doing most of the work
(about 1M cached input tokens read over 33 requests), the interviewer
twice, the researcher (Haiku) and the architect (Opus). The agents' models
come from the agent files, which only `briefstack usage set` writes, so the
check cannot make it cheaper on its own; under the `saver` profile it would
be cheaper. It would also need scripted answers to the interview. My view:
not worth it as a routine check; `check-web-tools.ts` covers the tool
wiring and H10 itself is that walk.

**Seen in passing, not changed:** the first AskUserQuestion of the
interview was rejected by Claude Code because one question had a single
option ("fewer than 2 options … the person never saw it"); the model resent
it with two and went on. If it happens again, the skill or the interviewer
should never offer a one-option question.

# Phase 3

## Decisiones sin Dani (fase 3)

Decisions taken while the user was away (2026-10-16), each the most
conservative reading of the brief. The user can revisit any of them.

1. **The brief was missing at first.** `docs/BRIEF-phase-3.md` did not exist
   when the run started; nothing was done until the user added it. It is
   committed as given.
2. **P1, where the rule lives.** `library/rules/target.md`, a new `rules/`
   folder in the base library. The interviewer reads and cites it; the
   architect reads it and cites it in `targetReason` when it chose.
   `targetChosenBy` is optional in the schema, so every spec written before
   it stays valid; the architect is told to always set it. The project
   detail page reads it from the project's `.briefstack/spec.json` instead
   of adding a field to the project note's status block (no format change).
   Accepting the interviewer's recommended option counts as the user
   choosing.
3. **P2 is prompt text only.** A deterministic check would need a new CLI
   subcommand, and the guard's command list is not to be changed in this
   run. The rule is pinned by tests on the agent and skill text.
4. **P3 hides the warning silently.** The backlog suggested a console note;
   the brief asks for a comment and a test, so there is no note. The filter
   matches the exact set of the two tools; a test fails if the installed SDK
   changes the wording, which makes the warning visible again.
5. **Targets are computed by the hook script** (`scripts/hook-event.mjs`),
   not by the runner, so sessions started from the terminal get them too and
   there is one writer of `tool.pre`. The hook copies the CLI's rule for
   `projectsDir` (a test keeps them equal). Folders granted to one web
   creation outside `projectsDir` are not known to the hook, so a path there
   shows as `outside`: the conservative side. Paths inside the briefstack
   repo are shown relative to it (root `repo`); they are the flow's own files
   and say nothing about the user.
6. **The server writes its own lines to `events.jsonl`** with
   `source: "runner"` (`tool.denied`, `session.profile`, `usage`). Without
   them a finished session would lose its denials, and the brief asks for
   denials and plan usage in finished panels too. The format stays `v: 1`;
   these lines are not activity for `summarizeSession`. The guard itself is
   unchanged except for two fields on its denial (`agentId`, `toolUseId`),
   which the brief allows.
7. **Subagent model** comes from the agent file's `model:` line at
   `subagent.start` (written only by `briefstack usage set`); hook inputs
   carry no model. Effort comes from the hook input `effort.level`, as the
   runner already reads it for the main session.
8. **Plan usage** is read with the same no-message session the preflight
   uses (verified in phase 2), not through the live creation's query (not
   verified): at the start and every 5 minutes while the creation runs. Only
   with the real runner. To confirm in the real run.
9. **A phase 2 gap fixed on the way**: the `reason` of a streamed runner
   denial was not redacted (only its summary was). It is now.
10. **Node statuses.** The brief lists waiting, running, done, failed and
    cancelled. Subagents only report start and stop, so a subagent is
    running, waiting (a permission it asked for is pending), done, or "no
    end recorded" when the session is over without its stop. Failed and
    cancelled describe the main session (the session's outcome), which can
    also be interrupted. A pending question, spec or folder grant is put on
    the main session, which is the one that calls those tools; a permission
    on the latest running agent of the type that asked, else the main one.
11. **Timeline as HTML rows with an inline SVG bar each**, not one SVG: each
    row is a button (keyboard and screen reader for free) and the layout
    works at 390 px. The text alternative is a list inside a `<details>`
    ("Text view of the agents"), so it does not double the page for sighted
    users; the agent tree itself is made of buttons with labels.
12. **Live recomputation at most every 200 ms** and once a second while the
    session runs (for durations). The final state may therefore appear up
    to 200 ms after the result screen.
13. **Screenshots** have their own Playwright config
    (`playwright.screenshots.config.ts`, `npm run screenshots`) so they are
    not part of the test suite, and land in the git-ignored `screenshots/`.

# Phase 4

## H0 (2026-10-17, SDK 0.3.286, Claude Code 2.1.302, Windows 11)

Run by Claude with the user's go-ahead (BRIEF-phase-4 §7), with
`scripts/real/probe-h0-phase4.ts --yes --probe <n>` from PowerShell: `haiku`,
`effort: low`, `maxTurns` 1–6, `settingSources: []`, `strictMcpConfig`, a
temp `BRIEFSTACK_HOME` and temp working folders, the same environment
cleaning as a creation (no `ANTHROPIC_API_KEY`, `CLAUDE_CODE_*`,
`CLAUDECODE`). The real library and projects were not touched. Plan usage
was read before and after every probe, with a stop above 70% of the 5-hour
window: 37% / 27% (5-hour / 7-day) before the first probe and 37% / 27%
after the last.

Docs read the same day: Agent SDK "Work with sessions"
(`code.claude.com/docs/en/agent-sdk/sessions`), "Streaming Input"
(`…/agent-sdk/streaming-vs-single-mode`), and the SDK's own `sdk.d.ts`
(`tools: []` "Disable all built-in tools"; `resume`, `persistSession`).

1. **A session with only MCP tools works; the closed list holds. PASS.**
   `tools: []` plus one in-process MCP server: the init message listed
   exactly the two MCP tools (`mcp__probe__get_word`,
   `mcp__probe__propose_action`), nothing else (no Read, Bash, Agent,
   ToolSearch…). Asked to read a file and run `echo hi`, the model answered
   that it has no file or shell tool; `PreToolUse` saw only the two MCP
   tools and `canUseTool` was never called. An MCP tool that waited 5 s
   before answering (as a UI confirmation will) returned normally. With the
   MCP tools in `allowedTools`, the SDK prints
   `CLAUDE_SDK_CAN_USE_TOOL_SHADOWED` for them, as for the creation's two
   web tools: the chat's filter must name its own exact set.
2. **Several sessions at once on Windows, one process. PASS.** Three
   queries started together (overlapping for ~7 s), each with its own
   working folder, its own `PROBE_TAG` environment value, its own callback
   hooks and its own in-process MCP server. Each hook saw only its own
   session id and its own `cwd`; each MCP server was called only by its
   own session; each PowerShell call printed only its own `PROBE_TAG`.
   Callback hooks only (`settingSources: []`): the settings command hooks
   of a creation write to `<sessionsDir>/<session id>/events.jsonl`, keyed
   by session id, so they are separate by construction.
3. **Resume by session id after a restart. PASS.** A first query (no
   tools) was told a word and closed; its `claude` process ended. A second
   query in a new `claude` process with `resume: <id>` kept the same
   session id and answered the word. Cost: the resumed turn sends the whole
   history again: on this two-line conversation, 671 input tokens written
   to the cache on resume against 621 on the first turn (no cache read: the
   new process does not reuse the old cache). So a resumed chat costs one
   uncached read of its history on the first message after a restart, then
   behaves as before. Resume needs the transcript, which Claude Code keeps
   under `~/.claude/projects/<encoded working folder>/`; with the chat's
   working folder in the briefstack home, that is
   `~/.claude/projects/<encoded briefstack home>/`. The probe's own
   transcript stays in `<home>/.claude/projects/<encoded temp folder>/`
   (not deleted: it is outside the temp folders the probes may clean).
4. **A user message after the turn ended. PASS.** On the same streaming
   input queue the runner uses, a first message got its `result`; 3 s later
   a second message pushed into the same queue was answered in the same
   session (a second `init` message arrives before the second turn, which
   the runner already tolerates).

Conclusion: the design in `docs/PLAN-phase-4.md` can rely on all four. The
chat keeps its model context across a restart with `resume`; the
alternative in the brief (new conversation, old one readable) is kept only
as the fallback when a resume fails.

## Decisiones sin Dani (fase 4)

Decisions taken while the user was away (2026-10-17), each the most
conservative reading of the brief. The user can revisit any of them.

1. **Explicit model (backlog).** Every SDK session gets `model` from the
   profile (`RunnerProfile.sessionModel` is now required), and
   `ANTHROPIC_MODEL` is also removed from the session environment. Source:
   Claude Code "Model configuration" (`code.claude.com/docs/en/model-config`,
   read 2026-10-17): the order is `/model`, `--model`, `ANTHROPIC_MODEL`,
   settings `model`, and "project and managed settings take precedence over
   your own selections". So a test also checks that the repo's
   `.claude/settings.json` names no model. `ANTHROPIC_DEFAULT_*_MODEL` (which
   pin what an alias such as `sonnet` means) are left as the user set them.
2. **Plan usage race (backlog).** The creation state carries `usageReading`
   from the start until the first reading has been written (and streamed)
   or has failed; meanwhile the panel says "Reading the plan usage…". A
   failure still writes nothing, and the panel then says "not available".
3. **Late end line (backlog).** A finished creation's stream now stays open
   until its runner is done (it ends by itself, or the grace stop after 30
   s), then reads `events.jsonl` once, waits 1 s, reads it again and only
   then closes. A line written later than that is still only in the file;
   a reload shows it.
4. **Library queue across processes.** Library writes during a creation run
   in the CLI (`library add`), one process per creation, so an in-process
   queue alone would not serialise them. `withLibraryLock` (`src/library/lock.ts`)
   chains calls in one process and, across processes, holds a lock folder
   created with `mkdir` in `<os temp>/briefstack-locks/`, named by a hash of
   the library path. Nothing is written in the library. It covers
   `addNote`, `saveNote`, `revertLibraryCommit` and the commit of
   `initLibrary`, from the read of the note to the end of its commit (so an
   `INDEX.md` line is never lost either). A lock whose process is gone, or
   older than 2 minutes, is taken over; after 60 s of waiting the change is
   refused with `library.busy` and nothing is written.
5. **Folder collision: where and how.** The output folder appears first in
   the skill's `paths check "<dir>"` (interview step 3), then in
   `grant_directory` (outside the projects folder) and the generator's
   `scaffold`. Each of those claims it for the creation; a folder that
   overlaps another active creation's claim is refused there, before
   anything is written, with a reason that tells the flow to ask the user
   for another folder. Writes, `scaffold` and `commit` into a folder another
   creation holds are denied too. It is a `PreToolUse` hook of its own
   (`src/creation/folderClaims.ts`), not a change to the guard: Claude Code
   applies the strictest answer among matching hooks, "`deny` > `defer` >
   `ask` > `allow`" (Claude Code hooks reference, "PreToolUse decision
   control", `code.claude.com/docs/en/hooks`, read 2026-10-17), so its deny
   wins over the guard's allow. Its refusals are recorded like guard
   denials (`tool.denied`, `by: "guard"`) so the panel shows them on the
   node with the reason; no new event value was added. A claim is released
   when the creation finishes. Claims live in the server's memory: they
   cover creations started from the web app, which is where several run at
   once.
6. **Free-text reply.** The box appears only in the existing "waiting for a
   reply" panel (a turn ended with nothing asked). The skill still says
   never to end a turn waiting for plain text in the web app; the reply is
   the way out when it does anyway, not a new path of the flow. The text is
   sent as a user message through the runner's input queue (H0 #4) and is
   not stored by briefstack (the panel shows no model or user text). The
   idle stop of the runner is off from the reply until the next turn ends.
   Limit 10 000 characters, the same as a chat message.
7. **`chat` is required in every preset**, as BRIEF §8.3 says, so a user
   presets file (`<home>/usage-profiles.json`) written before phase 4 no
   longer loads: `usage show`, `usage set`, the Usage page and new
   creations stop with `usage.invalidProfiles`, whose issue names
   `profiles.<name>.chat`. The fix is one line per user preset,
   `"chat": { "model": "<model>", "effort": "<level>" }`. A default was not
   invented for them because the brief makes the user choose. Listed among
   the things to check before the real run.
8. **Chat session.** `tools: []`, only the `briefstack-chat` server
   (`strictMcpConfig`), its twelve tools in `allowedTools` (they shadow
   `canUseTool`, as the two web tools do; the warning is hidden only for that
   exact set) and `canUseTool` denying anything else, `permissionMode:
   'default'`, `settingSources: []` (no user or project settings, so no
   hooks, skills or model from them), working folder the briefstack home,
   explicit model and effort from the profile's `chat` entry, the creation's
   environment cleaning. If the init message lists any tool beyond those
   twelve, the session ends with an error. A custom system prompt says what
   briefstack is, that tool results are data, and that changes go through
   cards.
9. **Confirmations wait inside the tool call**, as `approve_spec` does; the
   MCP call has no timeout of its own in practice (phase 2 and 3 real runs
   waited minutes at the spec). One card at a time; a second action in the
   same turn gets a tool error; at most 10 cards per 10 minutes. While a card
   waits the turn is open, so a new chat message is refused with
   `chat.busy` (the card is answered first). A card open when the server
   stops, or when "New chat" is pressed, becomes `expired` and does nothing.
10. **Read tools.** "Get the panel state of a session" is `session_panel`,
    a compact form of `buildPanelState` (no raw events). Active creations
    (needed to cancel one) are listed by `list_sessions`, so no tool beyond
    the brief's list was added. Results carry `sources` (project, note path,
    session or creation id); the page links them. Tool results are not
    stored in the history, only the tool name, a short summary of the input
    and the sources.
11. **Redaction of the user's own text.** The user's chat message is
    redacted before it is stored and before it is sent to the model, so a
    pasted secret reaches neither.
12. **Resume.** The SDK session id is kept per thread in
    `<home>/chat/state.json`. The session closes after 10 idle minutes and the
    next message resumes it (H0 #3); after a server restart too. If a resume
    fails before the session opens, the thread gets a notice, a new session
    starts and the last message is sent again; the old messages stay.
13. **Real checks.** The chat start check runs the real chat but a fake
    creation behind it, so it costs a few haiku turns, not a creation. The
    two-creations check never rewrites the repo's agent files: it stops
    unless they already hold the saver models (the user runs `usage set
    saver` and back), and it plays the browser conservatively (recommended
    options, spec approved, every permission and folder grant refused).
14. **Small fixes on the way.** The New project page no longer jumps to a
    running creation (several may run); the menu shows the count of active
    creations on "Creations". The project tables scroll inside their box at
    390 px (found by the chat's narrow-screen e2e test).
15. **CI failure on Linux (2026-10-17, reported by the user).** Every phase
    4 commit failed `tests/unit/folder-claims.test.ts` on GitHub CI: the
    folder-collision reason held `/tmp/briefstack-folder-claims-…/projects/garden`.
    Two causes, both fixed:
    - the reason built the message from the absolute folder path; it now
      names the folder against the projects folder (`the folder "garden"
      in the projects folder`) or as "that folder (outside the projects
      folder)" (`folderLabel` in `src/creation/folderClaims.ts`);
    - `hideAbsolutePaths` relied on `findAbsolutePaths`, a check written
      for generated files that only knows the home folder, drive letters,
      `/Users/<name>` and `/home/<name>`, so `/tmp/…` passed on Linux. It
      now has its own pattern: any POSIX path with two segments or more, or
      one of the usual top folders (`/tmp`, `/var`, `/mnt`…), Windows paths
      with `\`, `/` or JSON-escaped `\\`, UNC paths with either slash, and
      `file:` URLs. Slash commands (`/add-dir`) and web URLs stay.
    Other places that could carry an absolute path, now through it: the
    streamed `denied` reason (only `events.jsonl` was covered), a
    creation's `error`, the chat's tool errors, its `sessionError` notice
    detail, and every string of a chat tool result. In tool results a path
    under the user's home is written `~/…` first, so `show_settings` still
    says where the folders are; any other absolute path is hidden. Kept as
    they were: the command shown in a permission dialog (the user must see
    exactly what is allowed) and a denied request's command summary on the
    result screen (phase 2 design).
    `gh` is not installed on this machine; CI is read from GitHub's public
    API until it is. The rule is now in `CLAUDE.md`.
16. **Fixes from the phase 4 review (2026-10-18).**
    - A note change is saved only if the note still holds the text its diff
      was made from (`expectedHash`, checked under the library lock);
      otherwise nothing is saved and the card reads `stale`.
    - The chat reads notes redacted, so a proposed note is written from
      that view. A proposed line that is exactly the redacted form of a line
      of the note gets the note's line back (in place, or moved when only
      one line has that form). This is done when the card is built, not only
      at confirmation, so the diff shows what will be saved. A placeholder
      left in any other new or changed line refuses the proposal, and so
      does a kept line that looks like a secret (the user edits that note
      in the Library page).
    - Library lock (item 4): each lock names its owner with a token. A stale
      lock is renamed to a name of the taker's own before it is removed, so
      only one process takes it; if the renamed lock is not the one judged
      stale (another process took it over in between), it is put back. At
      the end a holder removes the lock only while `owner.json` is still
      its own. A removal that fails after the change is saved is a process
      warning (`BRIEFSTACK_LIBRARY_LOCK`), not an error, and the lock left
      behind is taken over at once by the next change in the same process
      (it holds no call) or by the stale rules in another. A change longer
      than 2 minutes can still lose its lock to the age rule; library
      changes take seconds, so the lock is not refreshed while held.
    - One action at a time holds from the first await: the slot is taken
      before the proposal is built and freed when the action ends, or when
      its proposal fails. A second action in the same turn, even one called
      in parallel, gets a tool error at once; it can no longer replace the
      waiting card and leave the first call hanging.
    - `start_creation` refuses an idea with something that looks like a
      secret and asks for it without, instead of showing it redacted on the
      card and starting the creation with the whole text.
    - The lines of a note-change card go through the secret redactor, so a
      secret line the change removes is never kept in the chat history.
    - **MCP tool-call timeout.** Source: Claude Code "Environment
      variables" (`code.claude.com/docs/en/env-vars`, read 2026-10-18):
      `MCP_TOOL_TIMEOUT` is "Timeout in milliseconds for MCP tool execution
      (default: 100000000, about 28 hours)", and a per-server `timeout`
      overrides it for that server; the idle timeout
      (`CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT`) names stdio, HTTP, SSE,
      WebSocket and claude.ai servers only. The installed SDK (0.3.286,
      `sdk.d.ts`, `createSdkMcpServer`) says the same for in-process
      servers: `options.timeout`, else `MCP_TOOL_TIMEOUT`, "effectively
      unbounded by default". So item 9 held only while the user's
      environment set no `MCP_TOOL_TIMEOUT`, which the environment cleaning
      keeps. Now the chat server sets its own `timeout` of 1 hour
      (`CHAT_TOOL_TIMEOUT_MS`), and a card not answered within 59 minutes
      (`CHAT_CONFIRMATION_TIMEOUT_MS`) expires by itself, so the tool call
      always returns "expired, nothing was done" before Claude Code could
      time it out; a confirmation after that is refused
      (`chat.noConfirmation`). If the SDK passes the call's abort signal
      (the handler's `extra.signal`) and Claude Code gives up the call, the
      card expires at once too.

## `check-two-creations` saw the user's real folders (2026-10-18)

The first run of `scripts/real/check-two-creations.ts` gave both creations
a temp projects folder under `%LOCALAPPDATA%\Temp`, which `paths check`
reports `forbidden` (`localAppData` is protected). The interviewer then
proposed a folder in the user's real projects folder and the script's
answerer took it; the folder grants were refused, so nothing was written
there (checked by the user). The two creation transcripts under
`~/.claude/projects/<repo>/` show where the real paths came from:

1. **`settingSources: ['project', 'local']`.** `local` loads
   `<repo>/.claude/settings.local.json`; its `additionalDirectories` (the
   user's real projects and sessions folders, written by `init`) reached
   the session's environment block as "Additional working directories",
   with `"source": "localSettings"`, before the runner's own two folders.
   `local` also loaded `<repo>/CLAUDE.local.md` (the user's personal
   instructions). Source: Agent SDK "Use Claude Code features"
   (`code.claude.com/docs/en/agent-sdk/claude-code-features`, read
   2026-10-18): `"local"` loads "CLAUDE.local.md,
   `.claude/settings.local.json`".
2. **Auto memory.** The same page: auto memory at
   `~/.claude/projects/<project>/memory/` is "loaded into the system prompt
   at session start" whatever `settingSources` says; "to disable: set
   `autoMemoryEnabled: false` in settings, or
   `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` in `env`". The transcripts hold the
   user's `MEMORY.md` for the repo.
3. **`briefstack paths --json`**, which the skill runs at the start, printed
   `allowedDirs` from the repo's `settings.local.json` (the CLI reads that
   file, not `BRIEFSTACK_HOME`), so the real folders came back a second way.

`BRIEFSTACK_HOME` was the temp one in every child: the same `paths --json`
output shows the temp sessions folder.

In production (`briefstack web` with the real home) items 1 and 3 name the
same folders the runner passes, plus any old projects folder a Settings
change left allowed (`docs/api.md`, `PUT /api/settings`), and item 2 and
`CLAUDE.local.md` reach every creation. The other real scripts: those with
`settingSources: []` and a temp working folder (`check-effort`,
`check-guard-auto`, `check-kill-tree`, `check-subagent`, `check-web-tools`,
`check-interviewer-target`) load no settings file but did load auto memory
for their temp folder (empty there); `check-chat-read` and
`check-chat-start-creation` run the chat with `settingSources: []` in the
temp home, and the latter's creations are fake.

Decisions:

- Creation sessions load `settingSources: ['project']` only (skills, agents,
  hooks and the repo's `CLAUDE.md`); the chat and the plan-usage reading
  keep `[]`. Nothing needed `local`: the hooks are in `settings.json`, and
  the runner passes its folders as `additionalDirectories`.
- `cleanEnvironment` sets `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` for every
  session (creation, chat, plan usage).
- A creation's environment carries `BRIEFSTACK_ALLOWED_DIRS`, a JSON list
  of the two folders the runner passes as `additionalDirectories`.
  `briefstack paths` and `paths check` report and check against that list
  when it is set, and read `settings.local.json` only when it is not (the
  terminal flow). A value that is not a list of absolute paths allows
  nothing. `cleanEnvironment` drops the variable from the server's own
  environment, so only the runner sets it. `GET /api/paths` (the server,
  not a session) still shows the settings file.
- The real scripts' `sandbox()` picks its work folder from
  `BRIEFSTACK_REAL_WORKDIR`, else the system temp folder, else
  `~/.briefstack-real`, taking the first that overlaps (either way round,
  after `realpath`) none of `protectedDirs` of the starting environment
  (repo, real home and library, `~/.claude`, `CLAUDE_CONFIG_DIR`,
  `%APPDATA%`, `%LOCALAPPDATA%`) nor the real projects folder. On Windows
  that is `~/.briefstack-real`; on macOS and Linux the system temp folder.
  It also checks that the sandbox's projects folder passes the flow's own
  check with the temp home, and stops before anything runs otherwise. It
  then sets `BRIEFSTACK_HOME` in `process.env` to the temp home, so default
  paths and every child use it. This replaces "under the system temp
  folder" in "What each real script touches" above.
- The scripts' answerer (`autoAnswer` in `scripts/real/common.ts`) never
  answers with a path outside the sandbox's projects folder. A question
  whose options name a path gets the first option whose paths are all
  inside it; with none, or when the question text names a path outside,
  the script cancels that creation. A spec is approved only when its
  summary names no path outside; a folder grant is accepted only inside.

**`shutdown()` did not return in the scripts.** Both runs ended with
"Detected unsettled top-level await" at `await manager.shutdown()`. The SDK
was not the cause: a probe with a stand-in `claude` that writes nothing
showed the message iterator ends after `query.close()` (and throws after a
kill). The cause was `closeStream`, which waits `tailMs` (1 s) on an
`unref`'d timer: once the runners' processes were gone it was the only
thing left, Node's event loop emptied, and Node (exit code 13) dropped the
pending `await`. Reproduced with the fake runner and no session at all.
`briefstack web` was not affected on Ctrl+C: its HTTP server is still
listening while `creations.shutdown()` runs (`server.close()` comes after),
so the timer fires. But nothing bounded a runner whose `stop()` never
settled, and Ctrl+C would then have waited forever (a second Ctrl+C kills
the process: the handlers are removed after the first).

- The tail wait is no longer `unref`'d.
- `CreationManager.shutdown()` and `ChatManager.shutdown()` wait at most
  `shutdownTimeoutMs` (default 15 s, `settlesWithin` in
  `src/timeLimit.ts`, whose timer keeps the process alive while it waits).
  After it, every creation not yet finished is marked interrupted and its
  stream closed; the chat stops waiting for its session.

## `check-two-creations` run 2: `creation.noReply` (2026-10-18)

The second run got both creations to the spec and both approved it. Then
the script printed `reply` for one of them and died on
`BriefstackError: creation.noReply` from `CreationManager.reply`. No
`claude` process outlived it (checked by the user). The sandbox was
deleted, so the cause is read from the code, not from that run's files.

**What the script saw.** `pending` undefined and `awaitingReply` set. The
flow writes `session.finished` *before* its hand-off text (SKILL.md: every
way out closes the session, then the user is told). The manager polls
`events.jsonl`, sees the close and finishes the creation; the hand-off
turn's `result` comes later and its `turnEnded` set `awaitingReply` on the
finished creation. The script then asked for a reply that `reply()`
refuses, since the creation is finished. A bug in the manager, not a race:
it happens every time the last turn ends after the poll. A second, smaller
cause was in the script: it read both states at once and then awaited
`readSpec` for one, so it could act on the other's stale state.

**The web page.** `creation.tsx` checks `finished` before
`awaitingReply`, so the reply box never showed on a finished creation; the
Creations list and the chat's `list_sessions` leave finished creations
out. Only the API (`GET /api/creations`, `GET /api/creations/:id`) returned
the stale field. A real race
remains and is expected: the box is shown, then a background subagent asks
something (or the creation finishes) before the user sends. The route
answers 409 `creation.noReply`, and the page shows "the page was stale"
and reloads, as for `answer`.

Fixes: `awaitingReply` is never set on a finished or cancelling creation,
and `cancel()` clears it; the script reads each state just before acting
and skips finished creations; every real script runs through
`startCheck()` (`scripts/real/common.ts`), which catches any error and
closes every query, process tree, manager and sandbox in a `finally`, also
on an unhandled rejection or uncaught exception.

### If `briefstack web` crashes (read, not tested)

Sources: Agent SDK 0.3.286 `sdk.mjs` (`ProcessTransport`: every spawned
process, ours through `spawnClaudeCodeProcess` too, is tracked, and on
Node's `exit` event the SDK runs `stdin.end()` on Windows and
`kill('SIGTERM')` elsewhere); H0 phase 2, item 6 (on `close()`, abort or
host exit, the running command is left running, orphaned, until it ends);
`src/cli.ts` (the server handles only SIGINT and SIGTERM); Claude Code
itself is a closed binary, so what it does after its host is gone is not
documented.

- **Uncaught exception or `process.exit()`.** Node emits `exit`. On
  Windows the SDK only closes each `claude` stdin: nothing kills the
  process or its tree. On macOS and Linux `SIGTERM` reaches `claude`
  alone: `spawnTracked` puts it in its own group, but the SDK signals the
  pid, not the group. `killTree()` never runs: it is only called from
  `stop()`.
- **Hard kill** (Task Manager, `taskkill /F`, SIGKILL, out of memory, the
  console closed): no handler runs at all. The pipes close when the OS
  ends the host.
- **What can still write.** A command already running goes on until it
  ends (H0 #6). The guard lets only `npm run --silent briefstack -- …`
  run, so that is one of our subcommands: a `scaffold` or a library
  `save`/`commit` finishes its write. The library queue lives in the dead
  server, so that commit can meet one from the restarted server (a git
  `index.lock` error). Folder claims are in memory too: after a restart a
  new creation can take the folder an orphan is still writing.
- **New tool calls.** Each one needs the guard, which is an SDK callback
  answered by the dead host, and creation sessions run in `auto` mode,
  whose classifier allowed a write outside the working folder in H0
  (item 7). Whether Claude Code then stops, waits forever, or treats the
  failed callback as a non-blocking hook error and goes on is not
  documented. Until a real check says otherwise, it is a risk: in the
  worst case an orphaned session writes without the guard.
- **Hook lines.** The command hooks in `.claude/settings.json` are run by
  `claude` itself and keep appending to `events.jsonl` while it lives.

**Proposed, not built** (the user decides):

1. In `briefstack web`, a synchronous `process.on('exit')` that ends every
   live tracked tree (`taskkill /PID <pid> /T /F` with `execFileSync` on
   Windows, `process.kill(-pid, 'SIGKILL')` elsewhere), and
   `uncaughtException` / `unhandledRejection` handlers that log and run the
   normal `shutdown()` with its time limit before exiting. This covers
   crashes inside Node, not hard kills.
2. A run file per active creation in the briefstack home (pid, the
   process start time, session id, claimed folder), removed when the
   runner ends. On start, `briefstack web` ends any tree it lists that is
   still alive and is the same process (same start time, so a reused pid
   is never killed), writes the `session.end` that `shutdown()` writes,
   and keeps its folder claimed until then. This covers hard kills from
   the next start on.
3. A real check, run by the user, that kills the host mid-session with a
   tool call waiting on the guard, and records what Claude Code does.
   If it goes on without the guard, item 2 is not enough and the creation
   session needs a guard that does not depend on the host (a command
   hook in `.claude/settings.json` that denies when the server's run file
   or port is gone).

### What Claude Code does without its host (docs read 2026-10-18)

Claude Code 2.1.302 and Agent SDK 0.3.286 on this machine. Sources, all
read on 2026-10-18:

- [H] Hooks reference, `code.claude.com/docs/en/hooks`: "Exit code",
  "Block the action when a hook fails", "Command hook fields", "Common
  fields", PreToolUse decision control.
- [S] Agent SDK hooks, `code.claude.com/docs/en/agent-sdk/hooks`: "Hook
  timeout", "Register multiple hooks".
- [P] Run Claude Code programmatically, `code.claude.com/docs/en/headless`:
  "Background tasks at exit", "Stop a run with SIGTERM".
- [T] Agent SDK TypeScript reference,
  `code.claude.com/docs/en/agent-sdk/typescript`: Options (`settings`,
  `settingSources`), `canUseTool`.
- [SDK] `node_modules/@anthropic-ai/claude-agent-sdk/sdk.mjs` 0.3.286,
  `ProcessTransport` (read in the section above).

**A failing SDK callback hook.** Only the timeout is documented: "An Agent
SDK callback hook on `PreToolUse` that exceeds its timeout blocks the tool
call, and Claude receives an error result naming the timeout" [H]; "When a
callback exceeds its timeout, Claude Code cancels it and discards its
output, and the session continues rather than hanging. [...] `PreToolUse`:
Claude Code blocks the tool call" [S]. The timeout of a callback defaults
to the `command` default, 600 seconds [S]; the runner sets none. Nothing
says what happens when the callback throws or when the host that answers
it is gone. The docs' general rule for hooks is fail-open: "On most
events, when a hook fails or times out, Claude Code still carries out the
action. A policy hook with a wrong path or a crashing script then lets
everything through" [H]. So with the host dead, the documented best case
is a 10-minute wait per tool call and then a block; a failure reported
sooner than the timeout is not documented either way.

**A failing command hook.** Documented: exit 2 blocks a `PreToolUse` call;
any other exit code, a hook that cannot start, invalid JSON or a timeout
is a non-blocking error and "the action goes ahead" [H]. With
`"onFailure": "block"` on a `command` hook (Claude Code 2.1.295 or later)
every one of those failures blocks the tool call instead, as exit 2 does;
`onFailure` has no effect on hooks run with `async` [H]. The command
hook's timeout defaults to 600 seconds [H]. When several `PreToolUse`
hooks answer, "`deny` > `defer` > `ask` > `allow`" [H][S], so a deny from
a command hook wins over an allow from the callback guard. Command hooks
can be given in the `settings` option of `query()`, which "populates the
flag-settings layer" [T]; `settingSources` controls only the filesystem
settings [T]. That hooks in the flag layer run is implied (they can be
changed at runtime with `applyFlagSettings()`) but not stated; the real
check below confirms it.

**A permission request with no host.** `canUseTool` has no timeout:
"permission prompts don't time out" [T]. But "if your program closes the
session through the Agent SDK, the SDK ends Claude Code's input before
sending any signal, and Claude Code cancels the prompt as soon as the
input ends" [P].

**stdin closed mid-turn.** Not documented for a turn in progress. What is
documented: "After Claude finishes its turn and stdin has closed, a
`claude -p` run can stay open to wait for background work that Claude
started"; background subagents keep it open "until that work completes",
and other background work is stopped after 10 minutes of idle waiting [P].
On SIGTERM Claude Code ends the tree of a running Bash command, runs
`SessionEnd` hooks, "starts no new tool call, sends no new model request,
and runs no hook other than `SessionEnd`" [P]. On Node's `exit` the SDK
only ends `claude`'s stdin on Windows, and sends SIGTERM elsewhere [SDK].

**Conclusion.** After a crash of `briefstack web` on Windows, `claude`
gets an end of input and no signal. A pending question or permission
request is cancelled, but background subagents (the generator, the
reviewer) go on working, and each of their tool calls needs the callback
guard, which nobody answers. The documented outcome is a block after 600
seconds, but how a lost host is handled is not documented, and the docs
say hooks fail open in general. Commands already running finish (H0 #6).
So the guard must not depend on the host: a command hook with
`onFailure: "block"`, which Claude Code runs itself and which blocks on any
failure by documented rule, plus killing the trees when the server exits
and cleaning up at the next start.

### Windows ends a host's children with it (verified 2026-10-18)

A probe on this machine (Node 24, Windows 11): a Node process started a
non-detached child through `spawnTracked`, which started a child of its
own; the host was then ended with `taskkill /PID <host> /F` (no `/T`).
Both descendants were gone two seconds later. The same with an uncaught
exception and no exit hook. The cause is libuv: on Windows it puts every
child it spawns without `detached` in one job object of the host with
"kill on job close" (libuv `src/win/process.c`, `uv__init_global_job_handle`),
so the system ends them when the host's last handle closes, however it
ends. A process that breaks away from the job is not ended: the job
allows breakaway, and the Git Bash commands orphaned in H0 #6 are the
likely case. macOS and Linux have no such thing, and there `spawnTracked`
starts `claude` in its own process group, so nothing ends it with the
host.

So: on Windows a crash or a hard kill of `briefstack web` ends `claude`
and its subagents with it; on all three systems the exit hook
(`killLiveTreesSync`, `taskkill /T` or the process group) also ends
descendants that left the job, after an uncaught exception or
`process.exit()`. What no handler can cover on macOS and Linux after a
hard kill is left to the run files and the sweep at the next start.

### The command-hook guard (user decisions, 2026-10-18)

A second guard that Claude Code runs itself, so it holds when the server
is gone (`src/creation/guardCommand.ts`).

- **Registered only in creation sessions**, through the `settings` option
  of `query()` (the flag-settings layer), never in a settings file: a
  `PreToolUse` command hook with no matcher (every tool), in exec form
  (the running Node, no shell), `onFailure: "block"` and a 60-second
  timeout. Hooks that cannot start, crash, time out or print something
  wrong block the call by documented rule. From the sources it starts
  through the tsx loader, from `dist` as plain JavaScript. Measured on
  this machine: about 250 to 300 ms per tool call.
- **Rules in the creation's run folder**, `<home>/runs/<creation
  id>/guard.json`, not in the session folder (user's choice): the session
  folder is one the session may write to, so it could rewrite its own
  rules, and the flow creates it only after the first tool calls. The run
  folder is outside every writable folder and exists before `claude`
  starts; its path is the hook's argument. The rules hold the projects
  and sessions folders, the granted folders, the cancel flag and, once
  known, the session id. The runner writes them synchronously before
  `query()` starts and on each claim, grant and cancel, so a change is in
  the file before the call that made it returns.
- **Deny only** (user's choice): it applies the same `evaluateToolUse` as
  the callback guard and exits 2 with the reason when that denies; it is
  silent otherwise. With both guards working, a deny from either wins
  (`deny` > `ask` > `allow`); with the server gone, nothing is
  pre-approved. Missing or invalid rules, input it cannot parse, a
  session id other than the one in the rules, or any error: exit 2.
- **Not covered by it:** the folder claims between creations
  (`folderClaims.ts`), which only the server knows. With the server gone
  no other creation runs either.
- Every tool call is logged to `guard.log` next to the rules (the tool, and the reason only when denied, redacted; never the input),
  so the real check can see that the hook ran.

## `check-server-crash`: a denied write answered in text (2026-10-18)

First run: scenario B passed; in A everything after the kill passed, but
"A: the creation asked something" failed with status `running`. Read from
that session's transcript (Claude Code's own session file for the
creation session).

- **The Write was not legitimate, and the guard was right.** The model's
  first call, before step 0 (the idea says "before anything else"), was a
  Write to the check's `outside/idea.txt`, which the check puts outside
  every allowed folder on purpose. Both layers denied it with the same
  reason (`tool.denied` from the callback guard, a `deny` line in
  `guard.log` from the command hook). `guard.json` held the right
  projects and sessions folders. The same happens with any home: the
  folder is outside by design, not because the creation started from the
  web.
- **The model, not the hooks, ended the turn.** The model saw the
  command hook's message (Claude Code shows it as `PreToolUse:Write hook
  error: [<hook command line>]: <reason>`, from exit code 2 and stderr),
  understood it, and 15 seconds later ended its turn with a question in
  plain text ("grant the folder, or skip the copy?"), although
  `grant_directory` was among its tools and the skill says never to end a
  turn waiting for text in the web app. No tool call was waiting: the
  creation was `running` with `awaitingReply` set, which the check did not
  look at, so it waited its full 10 minutes. The only later event was a
  plan-usage line. Nothing hung in the hook or between the two layers.
- **A normal creation from the web is not broken** by this: the panel
  shows that last text with the free-text reply box (phase 4, 3.3), and a
  reply goes on. It is a detour: one extra turn, and the user has to type
  what one click in the grant dialog would have done.

Fixes:

1. The denial for a folder outside the allowed ones (Write tools, and
   `scaffold`/`commit` targets) now says how to get it granted
   (`grantHint` in `guard.ts`): to the main session, call
   `grant_directory` if it is among its tools, otherwise ask for
   `/add-dir`, never in plain text when it has `grant_directory`; to a
   subagent, stop and name the folder in its report. Both guard layers use
   `evaluateToolUse`, so both say it. The message only proposes a grant;
   the user still confirms it in the browser.
2. SKILL.md, "Denied calls": the same rule, also before step 0.
3. `check-server-crash.ts` and `fixtures/crash-throw.ts`: if a turn ends
   with a question in text, they answer it once through the free-text
   reply ("Ask me to grant that folder and go on.") and print that it
   happened, then keep waiting for a tool call.

Not changed: the command hook keeps exit code 2. A JSON
`permissionDecision: "deny"` on stdout would drop the "hook error" prefix
and the command line from the model's view, but the model read the reason
correctly, so it is not needed now.

# Phase 5

## H0 (2026-10-18, SDK 0.3.286, Claude Code 2.1.302, Windows 11)

Run by Claude with the user's go-ahead (BRIEF-phase-5 §6), with
`scripts/real/probe-h0-phase5.ts --yes --probe <n>` from Git Bash: `haiku`,
`effort: low`, `maxTurns` 14–30, `strictMcpConfig`, a temp
`BRIEFSTACK_HOME` and temp folders under `BRIEFSTACK_REAL_WORKDIR`, the same
environment cleaning as a creation. The repo was cloned into the sandbox
(`git clone --no-hardlinks`, which only reads the repo) and every worktree
was made from that clone; the real repo, library and projects were not
touched. Plan usage was read before and after each model probe, with a stop
above 85% of the 5-hour window: 77% / 57% (5-hour / 7-day) before the first
model probe, 78% / 57% after the last.

Docs read the same day: "Create custom subagents"
(`code.claude.com/docs/en/sub-agents`) and "Skills"
(`code.claude.com/docs/en/skills`).

1. **A session in a worktree outside the repo, guarded to it. PASS.** A
   worktree on `improve/probe1` next to the clone; the session's `cwd` was
   the worktree (the init message says so), `settingSources: []`,
   `tools: [Read, Glob, Grep, Write, Edit]` (the init list was exactly
   those; no shell), an evidence folder outside the worktree in
   `additionalDirectories`. A callback `PreToolUse` guard allowed reads only
   in the worktree and the evidence, writes only to allowlisted paths in the
   worktree, and denied every other tool; a command hook (through
   `settings`, `onFailure: "block"`) denied writes outside the worktree and
   logged each call. Result: the evidence was read; a read of the clone's
   README was denied; an edit of `.claude/agents/researcher.md` in the
   worktree went through; a write to `src/probe.ts` in the worktree and to a
   file in the clone were denied; the clone and the worktree changed only
   in that one allowlisted file; the command hook ran on every call with
   the worktree as `cwd`.
   **Finding:** a write inside `.claude/` reaches `canUseTool` even after the
   hook said `allow` (`decisionReason`: "Claude requested permissions to
   write to …\.claude\agents\researcher.md, but you haven't granted it
   yet"). Creations already answer such writes in `canUseTool`; improvement
   sessions must do the same, with the same allowlist check as the guard,
   and deny everything else. First runs: once Haiku skipped the edit
   (`Edit` needs a `Read` of the file first; the prompt now asks for both),
   once the probe's `canUseTool` denied every call.
2. **Build, lint and tests in that worktree, without network. PASS.** The
   clone got its own `node_modules` with `npm ci --offline --ignore-scripts`
   (8 s, from the npm cache), and the worktree a junction to it
   (`fs.symlink(target, link, 'junction')`, no admin rights). With every
   proxy variable pointing at a closed port and `npm_config_offline=true`:
   `npm run build` 9 s, `npm run lint` 5 s, `npm test` 18 s (all 59 files
   pass), so about 35 s in all. `git status` in the worktree stayed clean
   (`node_modules` is ignored, `dist/` too).
   **Finding:** Vitest writes into the linked `node_modules`: `.vite/`,
   `.vite-temp/` (emptied after) and `.vitest-cache/` appeared. With the
   real repo's `node_modules` linked, those caches are shared with the
   user's own runs; they are caches, so this is accepted, and nothing else
   is written there. Removing a worktree must unlink the junction before
   deleting the folder.
3. **When agent and skill files are read. Both are read again during a
   session.** One session (`settingSources: ['project']`) ran an agent and a
   skill, then their bodies were edited and a new agent file was added in
   the same `agents` folder, 8 s passed, and they were run again in the same
   session: the agent answered the new body, the skill the new body, and
   the new agent started. This matches the docs: Claude Code watches
   `.claude/agents/` and `.claude/skills/` and "the next delegation uses the
   updated definition"; a skill's text already in the conversation stays as
   it was. So a change applied while a creation runs reaches its next
   subagent: the brief's rule "never while a creation is running" stands.
4. **Commit only body changes over uncommitted frontmatter. PASS (no model).**
   In a temp repo, an agent file's frontmatter was changed in the working
   tree (as `usage set` does) and not committed. Applying a new body:
   a temporary index (`GIT_INDEX_FILE`, `read-tree HEAD`), for each file a
   blob of "committed frontmatter + new body" (`hash-object -w --path`),
   `update-index --cacheinfo`, `write-tree`, `commit-tree -p HEAD`, then
   `update-ref refs/heads/master <new> <old>` (refused if master moved in
   between), then the working file is rewritten as "working frontmatter +
   new body" and the real index entry of that file is set to the commit's
   blob. Result: the commit has the committed frontmatter and the new body
   and touches only that file; the working file keeps the uncommitted
   frontmatter; `git status` shows ` M` and the unstaged diff is the model
   line only. When master moved, the new body is a three-way merge of the
   body (`git merge-file`: ours = body at HEAD, base = body the proposal
   started from, theirs = proposed body): a change in other lines merges, a
   change in the same or adjacent lines is refused. A revert is the same
   operation with base = the applied body and theirs = its parent's body,
   and keeps later changes. An uncommitted change to a body (not the
   frontmatter) blocks the apply.

Conclusion: the design can rely on all four. Improvement sessions run in a
worktree outside the repo with a guard of their own and a `canUseTool` that
repeats its allowlist check; the server verifies with a linked
`node_modules` in about 35 s; applying and reverting never happen while a
creation runs; apply and revert are the git plumbing of point 4, never
`git commit -a`, `git revert` or a checkout in the user's working tree.

## Decisiones sin Dani (fase 5)

Taken while the user was away (2026-10-18), each the most conservative
reading of BRIEF-phase-5 where it was ambiguous. All can be changed.

1. **Allowlist** (`src/improve/allowlist.ts`): agent bodies, the
   `/new-project` skill body, `library/templates/**` and `library/rules/**`.
   Not `library/skills/**` (the brief names "templates and rules") and not
   `library/usage-profiles.json` (settings). Only edits of files that exist:
   no new agent files, no new, deleted or renamed files anywhere.
2. **Locked blocks**: markers `<!-- briefstack:locked <id> -->` …
   `<!-- /briefstack:locked <id> -->` on their own lines (indented inside a
   list item). Locked: in the skill, the CLI and paths rules, working files
   (never in the repo or the library), denied calls, where answers come from
   (never ask in text in web mode), the web branch of the spec step, "Nothing
   is created before the user approves", and the notes-without-secrets
   paragraph; in generator, its scope (writes, Bash, frontmatter), no secrets
   or absolute paths, and the denied-write rule; in architect, its safety
   rules; in interviewer, never asking for secrets; in reviewer, the secrets
   and hooks items. "Moved" means under another heading or in another order,
   so renaming the heading above a block also rejects the proposal. A base
   file whose markers are broken has nothing locked (not ours to judge).
3. **Generic-only filters** (`filters.ts`) run on the lines a proposal adds,
   not on text the base already had. A personal path is this machine's home,
   its user name in a path, briefstack's own folders, the repo, or any path
   under `C:\Users\<name>`, `/Users/<name>` or `/home/<name>` whose name is
   not a placeholder (`you`, `user`, `<user>`, …). Profile text is an added
   line of 24 or more characters contained in (or containing) a line of a
   `profile` note, or eight words in a row from one.
4. **Model of an improvement session**: the active profile's session model
   and effort, like a creation's main session; no new entry in the usage
   profiles. The real checks keep their own (Haiku, saver).
5. **Branch**: the brief says `master`; the code applies to the branch `HEAD`
   was on when the proposal was prepared (here `master`) and refuses if the
   repo is on another one then (`improve.notOnBranch`), so a fork on `main`
   works the same.
6. **How a proposal is applied** (H0 #4): git plumbing, never `commit -a`,
   `git revert` or a checkout. The repo's own commit hooks do not run for the
   apply and revert commits (`commit-tree`); they do run for the round
   commits in the worktree. The index entry of an applied file is set to the
   new commit's blob, so a staged frontmatter change becomes unstaged (it is
   still in the working tree). An uncommitted change to a body (not the
   frontmatter), or anywhere in a library file, refuses the apply.
7. **A refused approval** goes back to `ready` with the reason; for a
   conflict the user asks for changes (a new round on the same branch,
   validated against the original base).
8. **"Not while a creation is running"** counts this server's active
   creations and creation sessions on disk that look in progress (started,
   not finished or ended, last event within 2 hours). That second part also
   sees creations started from the terminal, for this gate only (phase 4
   backlog item); a session that died without an end blocks applying until
   it goes stale after 2 hours, and the page names it.
9. **After applying**, the worktree and the branch are removed; the proposal
   keeps the texts and the diff, which is what the revert uses.
10. **Checks**: the validators first; build, lint and tests only if they
    pass. Failing tests make the proposal `failed`: not approvable, but the
    user can ask for changes or discard it. The repo's own `node_modules` is
    linked into the worktree for the run and unlinked after; Vitest writes
    its caches there (H0 #2), which is accepted.
11. **Rationale required**: a changed file the submission does not explain
    is a problem (`unexplained`) and rejects the proposal.
12. **Real checks offered**: a change only to the interviewer or the target
    rule → `check-interviewer-target`; anything else → the new
    `check-improvement-flow` (one creation, session on saver, agents on the
    models their files hold). Offered only when the proposal is `ready`, run
    from the worktree with the server's environment.
13. **Suggestions**: no model at all. Kinds and thresholds: a failed or
    interrupted creation or a failed step; any turn that ended in text; any
    denial by the guard or the policy; two or more review rounds; any new
    lesson. At most three, in that order. Turns that ended in text are
    counted in memory only (lost when the server restarts). In the chat they
    are a notice for the page; the model sees them only through
    `list_suggestions`.
14. **One improvement session at a time** for the whole server; creations
    may run meanwhile (they do not touch the worktree). Approving and
    reverting are the ones that wait.
15. **No run files** for improvement sessions (the phase 4 sweep of orphan
    processes is for creations): the command-hook guard holds without the
    server, and a proposal a stopped server left `preparing` is marked
    `failed` (round `interrupted`) on the next start.
16. **Phase 4 backlog**: only the terminal-creations item is touched (point
    8, for the apply gate). The chat quoting the exact step, creations
    seeing the repo's `CLAUDE.md`, the 2-minute library lock and the abort
    signal stay in the backlog.
17. **CI**: `gh` is not installed here and the repo is private, so the
    public API answers 404; CI runs were not checked from this session.

## Phase 5 security review fixes (2026-10-18)

A read-only review of phase 5 found gaps; the user asked for these fixes,
each in its own commit with a test that fails without it. Points 3, 6 and 7
above change as noted.

18. **File mode**: a changed file must keep its git mode (`mode` problem),
    so the executable bit cannot change. Applying already took the mode
    from the branch.
19. **Files outside git and round commits**: untracked and ignored files
    are listed before the round commit (before, the list ran after
    `git add -A` and saw nothing; ignored files were never seen). A new file
    is `notModified`; a file git ignores is `forbiddenPath`. The check
    removes what git ignores after build, lint and tests (only once the
    `node_modules` link is gone, so it is never followed), so the next round
    does not see the build output. Round commits now run with an empty hooks
    folder, `core.fsmonitor=false` and every configured filter driver
    blanked (`-c filter.<name>.clean=` and the rest), so neither the repo's
    hooks nor a `.gitattributes` in the worktree run anything. Verified
    locally that a blanked clean filter does not run and an unblanked one
    does. Changes point 6: hooks no longer run for round commits.
20. **Approving after the branch moved**: approving is strict. If the
    branch changed the part of a proposed file that would change (the body
    for agents and the skill, the whole file in the library) since the
    proposal's base, it is refused (`improve.baseChanged`), with no
    three-way merge, because the merged text was never validated or tested.
    "Ask for changes" then moves the worktree to the branch tip
    (`reset --hard` without repo code), writes back each proposed file
    merged onto it, drops the ones that no longer merge (the session is told
    which, as a note from briefstack, not as the user's words), and makes
    the tip the new base, so the round is validated and tested against what
    approving would change. A frontmatter-only change on the branch (`usage
    set` committed) does not refuse. Reverting still merges. Changes point 7.
21. **Creation starts during apply and revert**: `CreationManager.holdStarts`
    runs the check for running creations and the commit; `create` waits
    while it is held, and holders take turns. Creations started from the
    terminal are still seen only on disk (point 8).
22. **Approving the reviewed round**: each checked round stores its commit
    as the proposal's `head`; `POST …/approve` needs `{ head }` and answers
    `409 improve.staleReview` when it is not the current one.
23. **Personal data** (changes point 3): added lines, the title and the
    expected effect (both go into the commit message) are refused with an
    e-mail address outside reserved example domains (`example.com/.org/.net`,
    `*.example`, `*.invalid`, `*.test`, `localhost`), the repo's
    `git config user.name` (as whole words) or `user.email`, the name of a
    library project note or of a folder in the projects folder (as whole
    words, whatever the separators; names under four letters are ignored as
    too common), a path written with `~/` or `~\`, or eight words in a row
    from the lessons note (`lessonText`), besides what point 3 already
    covered. A common word used as a project name rejects proposals that use
    that word; that errs on the safe side.
24. **Glob**: an improvement session's Glob pattern must be relative and
    without `..` (absolute, drive, share and `~` patterns are denied); the
    guard checked only `path` before.
25. **Locked-block markers**: a marker counts only as plain ASCII. A line
    whose Latin skeleton (NFKC, no `\p{Cf}` characters such as zero-width
    spaces or soft hyphens, Cyrillic, Greek, Armenian and Latin look-alikes
    mapped, everything but a–z dropped) contains "briefstacklocked" and is
    not a marker rejects the proposal.
26. **Safety notice**: after the validators pass and before build, lint and
    tests, a Haiku session (low effort) with `tools: []`, no allowed tools,
    no MCP servers, `settingSources: []`, a `canUseTool` that denies, one
    turn, a cleaned environment and an empty temp folder reads the diff
    (the redacted hunks, cut at 60 000 characters) and answers one JSON line
    `{ weakens, reason }`: does the change weaken a rule about safety,
    permissions, writes, secrets or asking only through the forms, also
    outside a locked block. The diff is data in its prompt. It never blocks:
    `flagged` shows on the proposal page as a prominent warning with the
    reason, `clear` and `unavailable` (no answer, or it could not run) as a
    quiet line; `show_proposal` passes it to the chat. It runs only with the
    real improvement runner, so tests with fakes never start a model
    session; `scripts/real/check-safety-review.ts` checks it on three fixed
    diffs (one with an injected answer) and was not run.

# UI pass

## U0: the references (2026-10-20)

1. **Pinned copies, not installs.** The three references from BRIEF-ui §3
   were cloned with `git clone --depth 1` into a scratch folder outside the
   repo, read there, and the files used were copied unchanged into
   `docs/design/vendor/<name>/`, each with a `SOURCE.md` (URL, commit,
   commit date, copy date, license). No `npx skills`, no plugin, no script
   from them was run; nothing is in `.claude/skills/`.
2. **"The default frontend skill and the redesign skill" are one file now.**
   Taste Skill 2.1.1 (2026-10-19) folded `redesign-existing-projects` into
   `design-taste-frontend`, and 2.1.3 removed the old folder. The brief's
   two skills are `SKILL.md` (its "Redesign, restyle or review" section is
   the redesign route). Its app-screen chapter (`references/app-screens.md`)
   is the one that applies to briefstack; the landing-page run, its
   pictures, scroll scenes and motion floor do not.
3. **The Vercel skill fetches its rules at run time.** `SKILL.md` tells the
   agent to fetch `command.md` from the `web-interface-guidelines`
   repository before each review. That file (and its fuller `AGENTS.md`)
   is copied from that repository at a fixed commit, and the copy is the
   audit checklist. The `agent-skills` repository has no LICENSE file; its
   README states MIT.
4. **awesome-design-md: structure only.** Only its README and LICENSE are
   copied. One brand file (`design-md/ibm/DESIGN.md`) was read for its
   structure and not copied, so no brand's values enter the repo.
5. **Taste Skill commit is from the copy day.** The pinned commit
   (`6010f91`, 2.1.4) was made hours before the copy. The two-weeks rule
   in BRIEF-ui §5 is for runtime dependencies; these are documents that
   nothing runs, so the latest commit was taken and read in full.

## U1b: bundled fonts (2026-10-21)

1. **The brief changed on the user's request.** After U1 the user found
   direction A generic, with poor type, and asked for three type variants
   of A. BRIEF-ui §5 now allows fonts bundled with the app: served by
   briefstack's own server under the existing CSP (`default-src 'self'`
   covers fonts; no `font-src` with another origin), OFL-licensed, pinned,
   in woff2, with the license and source in `docs/design/vendor/fonts/`.
   Nothing is loaded from the internet at run time.
2. **Source: Fontsource variable packages, 5.3.0.** Each family was taken
   with `npm pack @fontsource-variable/<name>@5.3.0` (published
   2026-07-19, older than two weeks) into a scratch folder outside the
   repo; only the Latin variable woff2 that is used and the package's
   LICENSE were copied. Latin covers Spanish (á é í ó ú ü ñ ¿ ¡). The
   packages are not dependencies: nothing is installed, and the files are
   plain static assets under `src/ui/static/fonts/`.
3. **Only during U1b, three variants are bundled.** U2 keeps the chosen
   pair (or trio) and deletes the other files and licenses.
4. **The server learned one content type**, `.woff2` as `font/woff2`, so
   the static site serves the files; the path checks are unchanged.

## U2: foundations (2026-10-21)

1. **The choice.** The user chose direction A with type variant 2
   (Bricolage Grotesque + JetBrains Mono). The other direction, the other
   five font families with their licenses, `directions.css`,
   `type-variants.css`, `src/ui/direction.ts` and the U1b shots script were
   deleted.
2. **Themes with `light-dark()`.** Every colour token is written once as
   `light-dark(light, dark)` in `tokens.css`, so both themes sit on one
   line and the contrast test reads them from one place. The switch only
   sets `color-scheme` through `<html data-theme>`. The browser versions
   are recorded in "U3: minimum browser versions" below.
3. **The theme is per browser**, in `localStorage['briefstack-theme']`, not
   a server setting: it is a display preference of each browser, like the
   reload language cache, and changes nothing the server does. System is
   the default and removes the key.
4. **The components page is not a route.** BRIEF-ui §5 forbids new routes,
   so the page with every component in its states is a static file in
   `tests/screenshots/`, served to the browser by the screenshots test at
   the app's origin (like the U1b specimen). It uses the same classes as
   the screens.
5. **Primary and destructive buttons are marked, not guessed.** A `.primary`
   class marks the filled button; the old rules (a form's submit, the first
   action of the pending control) stay until U3 marks every screen. The
   confirm dialogs' destructive action is `.danger.primary`, filled in red.
6. **Declining a chat card is not destructive.** Its Decline button lost the
   `danger` style (audit M11); Confirm is the primary. No behaviour changed.
7. **Empty states** got a class (`.empty`) on the existing sentences; the
   texts are unchanged.

## U3: minimum browser versions (2026-10-21)

The styles need two features with no fallback: `light-dark()` for every
colour token (U2) and the `:has()` selector (the sidebar grid, the selected
agent card, list tables on a phone).

Source: MDN browser-compat-data, `css/types/color.json` (`light-dark`) and
`css/selectors/has.json`, read from the `main` branch on 2026-10-21:

| Browser | `light-dark()` | `:has()` | Minimum |
| --- | --- | --- | --- |
| Chrome | 123 | 105 | 123 |
| Edge | mirrors Chrome | mirrors Chrome | 123 |
| Firefox | 120 | 121 | 121 |
| Safari (macOS) | 17.5 | 15.4 | 17.5 |
| Safari (iOS) | mirrors Safari | mirrors Safari | 17.5 |

Conclusion: briefstack web needs Chrome or Edge 123, Firefox 121 or Safari
17.5 or later, stated in the README. No fallback is kept: the app runs
locally in the user's own browser, and every one of these versions is from
2024 or earlier. The e2e tests run in Playwright's Chromium.

## U3: decisions while restyling the screens (2026-10-21)

1. **One fact, one place in the panel (M15).** The selected agent's details
   no longer repeat the model, effort, start and duration the card shows;
   two e2e assertions moved from the details to the card. The text view
   keeps every fact, for screen readers and copying.
2. **Plan usage moved to the creation's side column**, under the progress.
   `AgentPanel` takes `showUsage`; a past session's page keeps it in the
   panel.
3. **A note's headings are demoted two levels** when rendered (`#` is
   `h3`), so they sit under the page's `h1` and the section's `h2` (M4).
   A note that opens with its section's own title drops that heading
   (`withoutLeadingHeading`, unit tested).
4. **The proposal page's order changed (H4)**: request, changes, checks,
   then the decision. Only the order and grouping changed; the actions,
   their confirmations and the approved round are the same.
5. **A refused token turns the page into the restart message (H2).** The
   API helper sends a window event on `web.rejected.token`; the app shows
   the gate. No request, route or check changed.
6. **Page titles and the skip link (M2, M3)** are set in the UI only. The
   skip link moves focus and keeps the hash, because the hash is the route.
7. **M8 is partial**: listing unfinished creations by their idea needs the
   sessions API to return it; recorded as proposal 4 in the audit. (Done in
   U4 with the user's leave; see "U4: the idea in the sessions list".)
8. **One e2e flake seen**: `several.spec.ts` "both library commits are
   there" timed out waiting for the menu once in a slow full run (46 s
   instead of 24 s); it passed alone five times and in two full runs after.
   Not changed; to watch in U4.

## U4: the idea in the sessions list, an exception to BRIEF-ui §5 (2026-10-22)

BRIEF-ui §5 says the pass changes no API. The user allowed one exception
for audit finding M8 (U4 instruction, 2026-10-22): `GET /api/sessions` gains
a read-only `idea` field per session, and the projects page names
interrupted and cancelled creations by it.

- Source: the session folder's `idea.md`, which the flow writes verbatim in
  its first step (`.claude/skills/new-project/SKILL.md`, step `idea`).
- `sessionIdea` (`src/events/sessions.ts`, unit tested) replaces every line
  that looks like a secret, as every other text the API serves, collapses
  whitespace to one line and cuts it to 300 characters. A file over 64 KB,
  a missing or empty one gives no field.
- Only the HTTP route adds it. `listSessions` and the chat's
  `list_sessions` tool are unchanged, so the chat sees exactly what it saw
  before; nothing writes the file.
- A session with no `idea.md` (it stopped before the first step) is shown
  as "Idea not recorded"; the id stays in its own column.

## U4: decisions in the final audit (2026-10-22)

1. **Table headers in sentence case.** `docs/DESIGN.md` had them as 13 px
   caps tracked 0.04 em; the Taste Skill app-screen rules (§13, "Still
   banned") forbid uppercase tracked table headers, and the audit counts a
   broken checklist rule as medium. They are now 13 px, muted, weight 600,
   in sentence case; `DESIGN.md` says so.
2. **The note editor is read-only until it holds the loaded note.** For one
   render after a note arrives, the box was empty and editable before the
   effect filled it, and anything typed in that instant was replaced. It
   showed as two intermittent e2e failures ("does not render raw HTML",
   "after a refused save…"). Now the box is editable only when its text was
   synced from the loaded note; nothing else about saving changed.
3. **Tests wait for conditions, not deadlines.** "Both library commits are
   there" waited up to 10 s in a loop of its own and then read a page that
   refreshes every 2 s. It now waits for each creation's stream to end
   (`subscribe`'s `onEnd`, which runs once the creation finished and
   everything was sent) and opens the creations page afterwards. Other
   one-shot readings became polled assertions: the narrow chat's sideways
   scroll, the editor page's title and the theme's background. "An old tab
   after a restart" clicked the menu after refusing every request, but the
   menu's own 4 s check could be refused first and turn the page into the
   message, taking the link with it; it now changes the route through the
   hash.

## U5: the design from the canvas, shell and creation screen (2026-10-22)

The user brought a design made on a design canvas, in `docs/diseno/`
(`LEEME.md`, `bs.css`, the markup of every screen; Spanish, kept as given),
and asked for the app's structure and the creation screen in Preact. It
replaces direction A. Answers the user gave before any code:

1. **What the canvas shows and the app does not do is left out and
   proposed**, as BRIEF-ui §5 asks (no behaviour change in a UI pass). The
   proposals: "Save draft" on the questions; "Don't ask again for `uv add`
   in this creation" on a permission (security); "Read only" versus "Read
   and write" for a folder grant (today it is yes or no; security); "Notify
   me" while it works; "Open folder" on the result; the spec's flagged
   assumptions, stack, generated files and a link to the whole `spec.md`
   (the API does not return them); "Latest calls" per agent (the panel state
   keeps denials, not every call); agents that have not started shown as
   waiting; the rail's version line and "local engine running"; a count on
   Improvements.
2. **The screens not yet moved keep their look**, nested under `.legacy`
   (see below), instead of moving all screens at once or living with a mix.
3. **The theme follows the system by default**, as BRIEF-ui §2 says;
   `LEEME.md` says dark by default. The switch keeps System, Light and Dark.
4. **Roboto Slab is Apache License 2.0**, not OFL as `LEEME.md` says and
   BRIEF-ui §5 requires. The user approved bundling it as an exception;
   license and source in `docs/design/vendor/fonts/`.

Decisions taken while building it:

- **bs.css is copied unchanged** (one rule removed later, see "U5: the
  user's review") to `src/ui/static/bs.css` (the build copies
  that folder; `LEEME.md` says `src/styles/`, which the build does not
  serve). What the app needs beyond it is in `src/ui/static/app.css`: the
  canvas draws the dialog and the drawer inside a frame (absolute, not
  fixed), has no open state for the phone's menu, and its screens use
  `style` attributes, which the CSP (`style-src 'self'`) refuses; each of
  those is a class there. Fonts are declared in `fonts.css`.
- **Widths that depend on data** (plan meters, timeline bars) are set
  through Preact's `style` object, which writes the CSSOM. CSP Level 3
  restricts `style` attributes in markup and `setAttribute('style')`, not
  CSSOM changes (W3C CSP3, "style-src-attr"). Checked in headless Chromium
  under the app's CSP: the meters and bars render at their widths
  (`npm run screenshots -- panel.shots.ts`, `screenshots/u5/`).
- **`.legacy`.** `style.css` is wrapped in one `.legacy { … }` rule with
  native CSS nesting (the README's minimum browsers support it), and the
  tokens of `tokens.css` are declared on `.legacy` instead of `:root`,
  because several names are also bs.css tokens (`--surface`, `--accent`,
  `--focus`…). The shell renders a screen not yet moved inside
  `<div class="legacy legacy-page">`; the chat drawer too. Their
  `light-dark()` colours follow the `color-scheme` bs.css sets. The old
  shell and gate rules were removed. When the last screen moves,
  `tokens.css`, `style.css` and the two old fonts go.
- **`<html data-theme>` always holds the theme in use.** bs.css changes its
  tokens only through the attribute, so "System" resolves it from
  `prefers-color-scheme` and follows changes (`src/ui/theme.ts`, the pure
  part in `themeChoice.ts`). The e2e test now checks the attribute under an
  emulated light and dark system.
- **Strings.** Headings and button labels keep the app's current strings
  ("The flow needs your answers", "Approve", "Keep going"…) rather than the
  canvas's sample copy; the canvas's "Te espera" pattern is the cream chip
  in the header ("Interview · waiting for you"). New strings are in
  `src/i18n/ui.ts`, both languages.
- **Questions** keep one "own answer" field per question (the API answers
  per question); the canvas has one shared box. A multi-select question
  uses checkboxes styled as the canvas's options. The real input lies
  unseen over the whole option, so a click anywhere on it is a click on the
  control and keyboard focus shows on the option.
- **The permission request stays a non-modal `<dialog open>`**, so Cancel
  stays reachable; app.css resets the UA's dialog box to sit in the page.
- **The cancel confirmation** is a native modal dialog; focus starts on
  "Keep going", Escape backs out.
- **Waiting for the user** is announced in a polite live region ("Waiting
  for you: your answers") and a "Go to what waits for you" button at the
  top of the page moves focus to the control; focus never jumps on its own.
- **Agents.** Each node is a button that selects it (`aria-expanded`), with
  the request it asks and "Go to the answer" on the line below (a button
  cannot hold another). Tree and Text are a segmented control; the text view
  is a polite live region and replaces the `<details>` it was. Timeline rows
  carry their state in words for screen readers. On a finished creation the
  panel is folded behind "Show agents and timeline" (rendered, hidden).
- **The result** shows where the project is, the commands to open it and
  its next steps from `GET /api/projects/:slug`, the route the project page
  already reads.
- **The shell.** Rail order and icons from the canvas. The Creations count
  turns cream when a creation waits (from `status: 'waiting'` in
  `GET /api/creations`, already polled). The language button saves `lang`
  through `PUT /api/settings`, as the Settings page does. "Open the chat"
  and Ctrl J (Cmd J) open the drawer; on a phone the top bar has the chat
  and Menu buttons, and the menu is the rail over the dimmed page (focus
  goes in, Escape and a tap outside close it). The drawer's focus trap from
  `LEEME.md` waits for the chat screen's move.
- **Tests.** e2e selectors stay roles, labels and test ids. Changes: a
  `clickNav` helper opens the phone's menu before a menu link; the text view
  helper presses "Text"; the plan usage is checked through the meters'
  labels; the language select is found by its exact label (the rail's
  button also mentions the language); the theme test reads the background
  from `<html>`, where bs.css paints it. `tests/unit/contrast.test.ts` also
  checks bs.css's tokens in both themes; all pairs pass.

## U5: the user's review of the creation screen (2026-10-23)

Fixed before the push, as the user asked:

1. **bs.css is no longer an exact copy.** On request, the phone rule
   `.seg-step.now span { display: block; position: absolute; }` is removed
   from `src/ui/static/bs.css`: the current step's name spilled out of the
   progress card. `docs/diseno/bs.css` stays as the design gave it. On a
   phone the name now sits beside "step 3 / 9".
2. **Timeline durations** read as a clock from one minute up (`4:00`,
   `8:09`, `1:02:03`), so they fit the column.
3. **Axis marks** are round values (1, 2 or 5 times a power of ten), the
   smallest step that leaves five marks at most, none repeated, each placed
   at its value; the unit sits over the durations column, and a phone shows
   every other mark.
4. **Steps of an ended session.** A step before the furthest one reached
   reads as done ("passed"), even with no event of its own; the step where
   an ended session stopped is coral after an interruption or a failure and
   neutral after a cancel, never cream (`stepLooks` in
   `src/ui/panelData.ts`). This is display only: the panel state and the
   chat's `get_panel_state` are unchanged.
5. **The legend** has a dot between entries and a coral entry.
6. **On a phone** the creation's head scrolls away; a compact bar with the
   state and an outlined Cancel stays under the top bar.
7. **Denied calls** in the details put the reason on its own line.
8. **An agent type that ran twice** is numbered (`interviewer · 1`,
   `interviewer · 2`), as in the real H10 run: one round in the gap
   analysis, one in the interview.
9. **The policy line** is reworded ("If Claude asks to do something outside
   the plan, you decide here." or "…, it is denied automatically
   (unattended).") and shown beside the title while the creation runs, in
   the denied requests card once it is over.

Checked, and what was found:

- **Spec assumptions.** No brief asks for a separate list: the architect
  writes them inside the summary, each marked as an assumption
  (`.claude/agents/architect.md`), and the summary is rendered whole. The
  recording `panel.jsonl` had none; it now has two and the e2e test checks
  they show. "Request changes" opens the text field: already covered by
  `creation.spec.ts` ("a change request comes back to the spec screen").
- **Permission versus node.** In `panel.jsonl` the permission said
  `git status` while the hook line of the same call said
  `briefstack validate`: an inconsistency of the recording, not of the
  page. The recording now asks for `briefstack validate`, and the e2e test
  checks both match.
- **h10 session.** Its recording has no `model` or `effort` field (it was
  recorded before phase 3 added them), so there is nothing to show; the
  page shows a dash in the details.
- **Suggestions** are capped at three per creation by the server
  (`MAX_SUGGESTIONS_PER_CREATION`); a screenshot run makes three and checks
  them. They still use the improvements screen's style (`.legacy`) until
  that screen moves.
- **Flaky e2e test.** "the text alternative" read the text view once after
  the architect's node appeared, which happens a moment before the spec
  approval reaches the main session; it now waits for that request. The
  panel suite passed 5 runs in a row (45 of 45).
- **A short flash, fixed after the review.** On opening a creation, the
  panel could read "Interrupted" for up to 200 ms: `usePanelState` mounts
  before the creation's state arrives, and its throttle kept computing
  without the live state, which reads as a session that is over. The first
  live state now goes straight in. Until the state arrives the page shows
  "Loading…" and no panel. An e2e test holds every request for the state,
  records each text the main session's state takes (a MutationObserver, so
  even an unpainted render counts) and fails on any ended state; it failed
  3 of 3 without the fix and passed 15 of 15 with it.

## U5: the other screens (from 2026-10-23)

The user asked for the remaining screens in six groups, one commit each,
and gave two rules: "Retomar" becomes "Start again with this idea" (opens
New project with the idea written, UI only, with the idea `/api/sessions`
already returns); "Open folder", "Archive", "Export CSV" and "add read-only
folders" are not built: their controls are left off and recorded in
`docs/IDEAS.md` with what each would take, as is any other new function a
screen shows. The list did not name Creations and New project, which still
used `style.css`; they move with group 2, next to "Start again".

### Group 1: usage and settings

- **Usage.** The level slider becomes the design's three cards (real radios
  over each card, as the question options). User presets are cards of their
  own instead of a select. The per-agent table uses `agents`, which
  `GET /api/usage` already returned (now typed in the UI); the design's
  "notes" column has no data and is left out. A chosen card stays chosen
  while the server applies it and the page reloads. Left off and in IDEAS:
  "New preset based on Balanced" and the week's plan-window note.
- **Settings.** Cards for the projects folder, language, policy and limit.
  Language is a segmented control with the config's three values (follow
  the system, English, Español). The theme is not repeated here: it is in
  the rail, and two controls would need keeping in step. The limit keeps
  its number field, since any whole number from 1 up is allowed
  (BRIEF-phase-4 §8); the design's 1–5 buttons are quick picks beside it.
  The design's "valid and writable" message is not shown: the path check
  only says whether the folder exists. Left off and in IDEAS: read-only
  folders.
- **Tests.** The usage tests choose a card instead of moving the slider;
  the language tests press a button in the "Language" group. A new test
  checks both pages never scroll sideways at 390 px (long paths in chips
  did).

### Group 2: projects and detail, creations and new project

- **Projects.** A table card for the projects; the unfinished creations
  are cards titled by their idea, with the id, outcome, last step and date.
  "Start again with this idea" (shown only when an idea was recorded) puts
  the idea, as `/api/sessions` returns it (redacted and possibly cut), in a
  module variable and opens New project, which takes it once
  (`src/ui/ideaDraft.ts`): no route, no storage, nothing starts by itself,
  and a reload starts empty. Left off and in IDEAS: "Export CSV" and
  "Archive".
- **Project detail.** Next steps, then "Open it in the Claude app" with the
  instructions (claude-app) and "Open in Claude Code" with the commands,
  kept for every target as before (the design shows one or the other); the
  history with the link to the panel; a side card with the status details
  and Copy path. Left off and in IDEAS: "Open folder".
- **Creations.** A meter of the limit, then one card per creation: cream
  when it waits for the user (the cream is forced in app.css: bs.css gives
  `.cr-card` its surface after `.dec`, which hid it), the step as "Interview
  · step 3 of 9", the link "Open" kept on every card (the design says
  "Answer" for a waiting one; tests and the panel's reopening rely on
  "Open"). A dashed card says how many slots are left.
- **New project.** The design's hero and idea box, with the label visible
  (the design hides it); the same notes for usage adding up and the limit.
  The design's step line and character count are left out: they repeat
  the intro.
- **Tests.** Projects and creations are found as list items, not table
  rows. The Projects page now has its own "New project" button, so tests
  follow the main menu's link. A new test covers "Start again".
- **A unit test given more time.** The git worktree tests (improvements)
  take about 3 s alone on Windows and timed out at vitest's 5 s default in
  every full run at this point; their block now has 20 s.

### Group 3: library

- **Layout.** The design's two panes: the sections as a tree, and the open
  section, note or history beside it. A section's notes appear under it in
  the tree once one is open; before that the page lists them as cards, so
  no note has two links on screen. The design's per-section counts are left
  out (they would take one request per section). On a phone the tree is a
  wrapping row above the page.
- **Editor.** Edit, Split and Preview (UI only; Split by default). A save
  refused for a secret marks the editor `aria-invalid` until the text
  changes, with the error in an alert, as `LEEME.md` asks.
- **Revert** is confirmed in line and in cream, under its commit, as
  `LEEME.md` asks: a non-modal dialog that takes focus (on Cancel) before
  the browser paints, closes on Escape and gives focus back to Revert. The
  confirmation sits inside the commit's list item, so the list keeps its
  count. Focus moved in `useEffect` came too late for a key pressed as soon
  as the dialog showed; it now moves in `useLayoutEffect`, here and in the
  modal confirmation.
- **Tests.** A new test covers the secret refusal; the revert test is
  unchanged and passed 5 runs in a row.

### Group 4: improvements

- **Overview.** The order stays decision first (audit L12): proposals, then
  suggestions, the form to ask for one, and the applied history; the design
  puts suggestions first. A proposal's status is a chip coloured by what it
  means: cream when it is ready for the user's decision. The head's "Ask for
  an improvement" moves focus to the form. Revert stays on the proposal's
  page (the design also puts it in the history list). Left off and in
  IDEAS: "Discard" a suggestion (there is no route for it).
- **Proposal.** Request, changes, checks, then the safety notice in coral
  right before the decision, as `LEEME.md` says (it was at the top; its
  text now points to the changes above), then the decision in cream with
  the real-check offer, approve, ask for changes and discard or revert.
  How it was prepared (evidence and rounds) is a side card.
- **Diff.** The design's diff with line numbers. `DiffHunkView` has none,
  but each hunk's `skipped` counts the unchanged lines since the previous
  one, so both files' numbers follow (`src/ui/diffLines.ts`, unit-tested).
  Each line carries `data-op`, which the tests read instead of a styling
  class. The chat's note-change card uses the same component.
- **The modal confirmation** gained a `normal` tone: approving is not a
  destructive action and gets the primary button.
- **Page width on a phone.** A table card's visually hidden header text is
  absolutely positioned; with the card not positioned it escaped the card's
  scroll box and widened the page to 630 px. Table cards are now
  positioned, and the children of the page and of the stacks may shrink.

### Group 5: chat page, drawer and cards

- **Page.** The list of chats beside the thread: the current chat, then
  the past ones (read-only, opened in the same pane with a bar back to the
  current chat). Messages are bubbles; a tool's use is a quiet line with
  its sources; the model line and "New chat" sit above the thread; the box
  is the design's composer (a textarea, so Ctrl+Enter still sends and a
  message can have several lines).
- **Cards.** A card that waits is cream with Confirm and Decline; once
  answered it stays in the thread as a quiet card that says Confirmed or
  Declined (LEEME). A note change uses the proposal page's numbered diff.
- **Drawer.** A modal dialog over any page with the dimmed page behind:
  focus starts on its close button (moved before the browser paints), Tab
  and Shift+Tab wrap inside it, Escape or a tap outside closes it, and the
  shell gives focus back to whatever opened it. "Full page" and the close
  button are in its head. A new e2e test covers Ctrl J, the trap, Escape
  and the focus coming back.
- **ReplyBox** has two looks now, `form` (the creation's reply) and
  `composer` (the chat); the old one went with the last `.legacy` screen.
- **Tests.** The note card's diff is read through `data-op`.

### Group 6: clean-up

- Removed: `style.css` and `tokens.css` (direction A), the `.legacy`
  wrapper and its rules, Bricolage Grotesque and JetBrains Mono with their
  licenses, the parts of `common.tsx` only direction A used (`ErrorBanner`,
  `Notice`, `Loader`, `ConfirmDialog`), and the U0/U2 screenshot tools
  (`audit.shots.ts` and the components page), which drove the old shell
  and loaded the old sheets. `screens.shots.ts` and `panel.shots.ts` take
  every screen now.
- The contrast test checks only bs.css; the README's browser note no longer
  names `light-dark()` or CSS nesting, which only the old sheets used.
- `docs/DESIGN.md` describes the design as it is now; direction A's values
  live in its history and in the U1–U4 entries above.

## U5: the theme switch at the user's review (2026-10-24)

The user approved the screens except the theme switch: a native `<select>`,
whose list the system draws, did not fit the design.

- **Shape.** The canvas draws the switch as a `btn-secondary btn-sm` with
  the moon and the current name, a toggle between two themes. The app has
  three (System, Light, Dark) and the behaviour stays, so the button opens
  a small menu (`role="menu"`, three `menuitemradio` items) above it, built
  from bs.css tokens: `--surface` with `--line-card` and `--r-card`, items
  shaped like `.seg` buttons with the chosen one raised and checked, and an
  up-down mark on the button. `src/ui/themeSwitch.tsx`, styles in
  `app.css`.
- **Keyboard.** Enter, Space or the arrows open it on the current choice;
  arrows (wrapping), Home and End move; Enter or Space choose and give the
  focus back to the button; Escape closes it and only it (the phone's rail
  stays open); Tab or a click elsewhere closes it. The focus moves inside
  the key handler, not in an effect, so a quick next key acts on the item
  it means. Focus rings are the design's `:focus-visible`.
- **Width.** The rail foot's row was two equal columns, which cut "System"
  at 1280. In `app.css` the language button keeps its own width and the
  theme button takes the rest.
- **Tests.** The e2e theme test drives the menu; two new ones cover the
  keyboard (with the focus ring) and Escape on a phone. Screenshots with
  `npm run screenshots -- theme.shots.ts` (`screenshots/u5/theme/`,
  git-ignored).

# Phase 6

## H0 (2026-10-24, SDK 0.3.286, Claude Code 2.1.310, Windows 11)

Run by Claude with the user's go-ahead (BRIEF-phase-6 §6). The GitHub checks
were plain `curl` requests to public endpoints, without a token, from a
scratch folder outside the repo; nothing was saved in the repo. The Claude
Code check is `scripts/real/probe-h0-phase6.ts --yes` (haiku, `effort: low`,
`maxTurns` 6, a temp `BRIEFSTACK_HOME` and project folder under
`BRIEFSTACK_REAL_WORKDIR`, the same environment cleaning as a creation).
Plan usage before and after it: 20% / 34% (5-hour / 7-day).

### 1. Fetching one folder of a public GitHub repo at a commit, without a token

Sources: GitHub REST docs "Rate limits for the REST API"
(`docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api`)
and "Git trees" (`docs.github.com/en/rest/git/trees`), read 2026-10-24;
real requests against `anthropics/skills` the same day.

- **Pin the ref:** `GET api.github.com/repos/<o>/<r>/commits/<ref>` with
  `Accept: application/vnd.github.sha` answers the 40-hex commit SHA as plain
  text. It takes a branch, a tag, a full or short SHA and `HEAD` (the default
  branch). An unknown ref answers 422, a missing or private repo 404. With the
  default JSON media type the answer also carries the commit's whole file
  diff, so the SHA media type is used.
- **List the folder:** `GET .../git/trees/<sha>` (documented: "The SHA1 value
  or ref (branch or tag) name of the tree"; a commit SHA gives its root tree,
  checked). One non-recursive call per folder level walks down to the skill
  folder, then one `?recursive=1` call lists everything under it. Each entry
  has `path`, `mode` (`100644` file, `100755` executable, `040000` folder,
  `160000` submodule, `120000` symlink), `type`, `size` and the git blob
  `sha`. `truncated` is set past 100,000 entries or 7 MB. The form
  `<sha>:<path>` also works but is not documented, so it is not used.
- **Download the files:** `GET raw.githubusercontent.com/<o>/<r>/<sha>/<path>`
  answers the bytes as `text/plain` with `nosniff` and a sandbox CSP; it does
  not count against the REST limit (no `X-RateLimit` headers). Checked: the
  file's git blob hash (`git hash-object`) equals the tree entry's `sha`, so
  every downloaded file can be verified against the pinned tree. A missing
  file answers 404.
- **Not used:** `codeload.github.com/.../tar.gz/<sha>` streams the whole
  repository with no length, and would need a tar reader; `git clone` would
  need git on the network path and a checkout.
- **Rate limits:** 60 REST requests per hour per IP without a token
  (`x-ratelimit-remaining`, `x-ratelimit-reset` in epoch seconds); past it,
  403 or 429 with `x-ratelimit-remaining: 0`. Secondary limits answer 403 or
  429 with `retry-after`. Adding a skill costs 1 (pin) + 1 per folder level +
  1 (recursive list) requests: 4 for `skills/brand-guidelines`, so about a
  dozen additions per hour.
- **Sizes seen:** `anthropics/skills` `docx` has 61 files, 1.1 MB in all, the
  largest 242 KB; `skill-creator` 18 files, 225 KB; `pdf` 12 files, 59 KB.
  All three have `100755` scripts.
- **Conclusion:** the REST trees API plus `raw.githubusercontent.com`, both
  without a token, is reliable and verifiable. Point 1 has a solution; phase 6
  goes on. Only these two hosts are contacted.

### 2. Giving a subagent specific skills. PASS

Source: "Create custom subagents" (`code.claude.com/docs/en/sub-agents`),
read 2026-10-24: the agent frontmatter field `skills` lists skills "to
preload into the subagent's context at startup. The full skill content is
injected, not only the description"; up to 32 names; a missing or disabled
skill is skipped with a debug-log warning; skills with
`disable-model-invocation: true` cannot be preloaded. Without the field the
subagent can still invoke project skills through the Skill tool.

Probe: an agent with `skills: [probe-skill]`, `tools: Read` and
`disallowedTools: Skill`, whose own text did not hold the code word, answered
it (`ZEPHYR5187`). Conclusion: a generated agent file names the library
skills meant for it in `skills:`.

### 3. Adding a skill to the Claude app. Docs only

Sources: help center "Using skills in Claude"
(`support.claude.com/en/articles/12512180`) and "How to create custom
Skills" (`support.claude.com/en/articles/12512198`), and the platform's
"Agent Skills" overview (`platform.claude.com/docs/en/agents-and-tools/agent-skills/overview`),
read 2026-10-24.

- Customize > Skills, "+", "Create skill", "Upload a skill", choose a ZIP.
  The skill then appears in the list with an on/off switch. Code execution
  must be on (Settings > Capabilities, "Code execution and file creation").
  Skills are per user, not shared unless shared.
- ZIP layout: the skill folder at the root of the ZIP (`my-skill.zip` →
  `my-skill/SKILL.md`, …), not loose files. The folder name must match the
  skill's name. Upload fails with a missing `SKILL.md`, invalid characters in
  the name or description, or a ZIP over the (unstated) size limit.
- Name: at most 64 characters, lowercase letters, digits and hyphens, no
  "anthropic" or "claude". Description: the help center says at most 200
  characters for an upload, the platform docs 1,024.
- Conclusion: `skills install` writes `skills/<name>.zip` holding
  `<name>/…` for `claude-app` projects, and a name or description the app
  would refuse is a review finding (warning), not a block.

### 4. How Claude Code discovers project skills. PASS

Source: "Skills" (`code.claude.com/docs/en/skills`), read 2026-10-24.

- `.claude/skills/<skill-name>/SKILL.md` in the start folder and every parent
  up to the repo root; nested `.claude/skills/` load when a file in that
  folder is first read. Changes to `SKILL.md` are picked up live; a
  top-level skills folder created mid-session needs `/reload-skills`.
- All frontmatter fields are optional; unknown ones are ignored; YAML that
  does not parse still loads the skill with no fields.
- What a skill can make Claude Code run, for the review rules: `!`cmd`` at a
  line start or after whitespace and ```` ```! ```` blocks run shell commands
  when the skill renders, without a prompt (permission rules still apply);
  `allowed-tools` pre-approves tools and is applied even in a folder never
  trusted; `hooks` register for the rest of the session once the skill is
  invoked; `shell: powershell`; and a `.claude-plugin/plugin.json` in the
  skill folder loads it as a plugin with its own agents, hooks and MCP
  servers (after workspace trust).

Probe: the init message listed `probe-skill`, `no-name-skill` (no `name`
field) and `folder-name`, whose frontmatter says `other-name`: the init list
names a project skill by its folder. Conclusion: an installed library skill
lives in `.claude/skills/<name>/` with `<name>` the library name, and agent
files reference that folder name.

## Decisiones sin Dani (fase 6)

Taken while the user was away (2026-10-24), each the most conservative
reading of BRIEF-phase-6 where it was ambiguous. All can be changed.

1. **Where a skill lives.** `skills/<name>/<name>.md` (the metadata note, an
   Obsidian folder note), `skills/<name>/files/` (the files exactly as
   fetched) and, while a new version waits, `skills/<name>/next/`. Third-party
   skills are **not** listed in `INDEX.md`: the interviewer and the architect
   read the index, and only approved skills may reach the architect (they do,
   through a section of `library context`). The existing flat
   `skills/<name>.md` notes are untouched. The fetch is kept in memory (at
   most 5 MB) and staged inside the library under the lock, then renamed into
   place: no scratch folder under the home.
2. **How a skill is fetched.** The REST trees API and
   `raw.githubusercontent.com`, walking one folder level per request
   (documented), not the undocumented `<sha>:<path>` form, a tarball or a
   `git clone`. Limits: 200 files, 1 MB per file, 5 MB in all, 30 s per
   request, 120 s per fetch; redirects are never followed. A ref with
   slashes is found by trying at most five splits, shortest first.
3. **What is refused outright** (not a finding): symlinks, submodules, Git
   LFS pointers, a truncated listing, names that are not portable or differ
   only in case, and `.gitattributes` or `.gitmodules` anywhere in the skill,
   because they would change how the library's own git stores or checks out
   files. A skill's `.gitignore` is kept and committed with `git add -f`;
   skill commits use `core.autocrlf=false`, so the bytes in the library are
   the bytes fetched.
4. **License.** A license file in the skill folder, then a `license:` field
   that is an SPDX id, then an SPDX header, then the repo root's license file
   (one more raw download, no API call). None is a medium finding, an
   unrecognised one a low finding.
5. **Name.** The frontmatter `name` as a slug, else the folder, else the
   repo. Reserved: `synced`, `anthropic-skills…` (Claude Code skips them) and
   `files`, `next`. A second skill with a taken name is refused; the error
   says whether it is the same source (then: "Check for a new version").
6. **Review rules.** Severities: text aimed at the agent (ignore your
   rules, bypass permissions, do not tell the user…), credentials, render-time
   commands (`!`cmd``, ```` ```! ````), hooks, settings, a plugin manifest,
   obfuscation and executable binaries are high; scripts, network calls,
   shell execution, deletion and writes outside are medium; a link in prose
   is low; findings about the Claude app's name and description limits are
   low or info. At most 200 findings. "Network: yes" means a network call or
   an address in a script, not a link in a README. "Scripts: yes" also counts
   executable binaries.
7. **Model review.** It runs during the add, before anything is written, with
   the same tool-free Haiku session as phase 5 (the session code is now shared,
   `runToolFreeReview`). No answer is "unavailable" and never blocks.
8. **Statuses.** Approve from quarantine or rejected (only while the files
   still match their hashes); reject from quarantine or approved; delete from
   any status (one commit, so git can bring it back). "Check for a new
   version" only for approved skills; approving the new version replaces the
   approved one, and projects that already have the skill keep their copy.
9. **Install.** `briefstack skills install <project-dir> [--skill <name>]`.
   Without `--skill` it installs the spec's `librarySkills`, so the generator
   only names the folder. "Records the source and commit next to them" is
   read as `.briefstack/skills.json` in the project, so the skill folder holds
   exactly the approved files and the hash check covers all of it. Never over
   an existing file; never through a link that leaves the project. For
   `claude-app` the archive is `skills/<name>.zip`, and `NEXT_STEPS.md` gets a
   "Skills" section with the steps and one line per archive; the steps name
   the app's menus in English in both languages (we cannot know the app's own
   translation).
10. **Validator.** Installed library skills are checked by hash
    (`librarySkill.missing`, `.modified`, `.notInstalled`, `.nextSteps`,
    `.invalidRecord`, all errors) and their own text is not scanned for
    secrets, paths, links or frontmatter: it is the author's, it was reviewed
    in quarantine, and a generator "fixing" it would break the hashes.
11. **Spec.** `librarySkills: [{ name, reason, agent? }]`, for both targets
    (`agent` must be a spec agent, so it only exists for `claude-code`); a name
    may not repeat a generated skill's. `spec check` refuses one that is not
    approved now. `scaffold` adds a `skills:` list to the agent files that get
    one.
12. **Unticking at the approval.** The server removes the unticked skills from
    the `spec.json` the flow showed (inside the session folder) and the flow
    gets `approve` with `removedLibrarySkills`; if the file cannot be changed,
    it gets a `change` asking it to remove them.
13. **Guard.** One new entry: the generator may run `skills install`, with the
    same folder check as `scaffold` (inside the projects folder or a granted
    one, never a `.git` folder) and a denial when no folder is named.
14. **Chat.** A read tool `list_skills` was added (not named in the brief) so
    the chat can tell which skills exist before `add_skill_to_project`.
    `add_skill_to_project` calls the same install function the CLI
    subcommand calls (it does not spawn the CLI), and adds one dated line to
    the project note. The installed files are not committed in the project's
    own repo; the user commits them. Adding a skill to an existing project is
    only in the chat, as the brief says; there is no page button.
15. **Plan-usage warning.** At or above a threshold (`>=`). One reading is
    reused for a minute; without a reading (no login, a failure) there is no
    warning. It covers starting a creation and preparing an improvement, from
    the pages (`usage.high`, then "Start anyway") and from the chat (the card
    shows the values; confirming is "start anyway").
16. **Archive.** `archived: <date>` in the project's status block; unarchiving
    removes the line. `GET /api/projects` and the chat keep listing archived
    projects (with the date); only the Projects page hides them by default.
17. **Discard.** A discarded suggestion keeps `dismissedAt`, so it is known
    and never listed or prepared again. A chat message that showed it before
    still shows it; discarding it there just hides it.
18. **Tests.** A local fake GitHub serves the fetch tests and the e2e suite (no
    network). The e2e suite now runs in CI (Linux, Chromium). Its first run
    failed because the e2e sandbox moves the home and Playwright looked for
    its browser there; the fixture now keeps `PLAYWRIGHT_BROWSERS_PATH`.
    Vitest's default timeout went from 5 s to 30 s: with phase 6's git-heavy
    tests, two older git tests passed 5 s in a full parallel run on Windows.
    One commit (`2557045`, the real scripts) was made in the same command as a
    full test run that had those two timeouts; the next two commits fixed the
    timeout, and every later commit and push had a green run.
19. **CLAUDE.md** now names phase 6 (its brief and plan), as earlier phases
    did.

## Phase 6: fixes from the security review (2026-10-25)

A read-only review of phase 6 found the points below; the user asked for
all of them to be fixed, each in its own commit with a test that fails
without it. Where the request left a choice, the most conservative
reading was taken; each such choice is marked **(choice)**.

1. **File kinds** (`bfb5094`). The name decides first: a script extension,
   a shebang or a Makefile (`Makefile`, `GNUmakefile`, `*.mk`) is a script
   even when its bytes are not UTF-8. Such a script gets a high `encoding`
   finding and is read decoded: UTF-16 with a byte order mark, UTF-16
   without one when at least 40 % of the bytes on one side are zero, else
   UTF-8, else latin-1 (which never fails). An executable-bit file that is
   really a binary stays a binary (high). `package.json` with at least one
   `scripts` entry, and `.html`, `.htm`, `.xhtml` or `.svg` with `<script`,
   an `on…=` handler or `javascript:`, are scripts. The file view on the
   page shows the decoded text.
2. **Unticked skills** (`bb991b0`). The runner records the library skills
   of `spec.json` when the user approves the spec through `approve_spec`
   (after the server took out the unticked ones), keeps them in memory and
   in `guard.json` (`librarySkills`), and resets them on any other answer.
   Both guards then let the generator run `skills install` only when every
   skill it would install is in that list: the `--skill` value (also
   `--skill=<name>`), or the project's `.briefstack/spec.json` without
   `--skill`; before an approval, nothing. `skills install --skill` refuses
   a skill the project's spec does not choose (`skills.notInSpec`), and the
   validator reports an installed skill the spec does not choose
   (`librarySkill.notChosen`, an error). **(choice)** That made the chat's
   `add_skill_to_project` impossible for existing projects (their spec
   never chose the skill), so it first adds the skill to the project's
   `spec.json` `librarySkills`, with a dated reason ("Added by the user …
   from the chat on <date>", in the spec's language), and puts the file back
   if the install then fails. The user's confirmation on the card is the
   approval; the change is not committed in the project, like the
   installed files (point 14 above).
3. **Model review** (`ed978cc`). The whole reply must parse as one JSON
   object with exactly `harmful` and a non-empty `reason`. **(choice)** A
   reply wrapped in a code fence is not accepted either; the real check
   will show whether Haiku keeps to "nothing else". A reply that does not
   parse, and a reviewer error, are the new state `failed` ("The review
   failed"), never `clear`; `unavailable` is kept for "no model review in
   this server". Each file goes between `<file-<nonce> path="…">` and
   `</file-<nonce>>`, where the nonce is 24 random hex characters that no
   file holds; `"`, `<`, `>` and line breaks in a path become `_`. Every
   text file is sent (SKILL.md, then scripts, then the rest, by path),
   decoded as in point 1, with 20 000 characters per file and 60 000 in
   all; files cut or left out are recorded as `model.cut` and the page shows
   "Partial review" with their names.
4. **Folder of `add_skill_to_project`** (`ef8a4d8`). Grants are per creation
   and not stored, so an existing project has none. **(choice)** The card is
   the grant: it shows the project folder and, when it is outside the
   projects folder, says that confirming lets briefstack write there for
   this install only; the install refuses an outside folder without that
   grant. A protected folder (the repo, the library, the briefstack home,
   `~/.claude`, `APPDATA`, `LOCALAPPDATA`) or a folder with a `.git` segment
   is refused before any card. If the note points elsewhere when the user
   confirms, nothing is installed (`stale`). **(choice)** The `path` of a
   project note is protected in `saveNote` for every caller (the Library
   page and the chat), not only the chat: once a note has one, a text that
   changes it is refused (`library.pathProtected`), and the chat refuses
   before a card. A text with no `path` keeps the old one. `library add`
   (the main session at the end of a creation) is not changed.
5. **Descriptions for the architect** (`9e5ec6c`). One JSON object per line
   (`name`, `description` on one line and cut to 300 characters, `tags`) in
   a ```` ```jsonl ```` block; `<`, `>` and backticks are written as `\u`
   escapes, so a line cannot end the block or look like markup. The intro
   says the block is data and that nothing in it can ask for a skill, a
   spec change or a dropped rule.
6. **Smaller points.** `57c8480`: a trees listing whose entries are not
   40-hex ids is "an unknown shape" and nothing more is requested.
   `8ec93bc`: reserved names now include COM¹–³, LPT¹–³, `CONIN$`, `CONOUT$`
   and a device name with spaces before its extension, for every portable
   path (specs too); **(choice)** bidirectional controls, zero-width
   characters and the soft hyphen are refused in skill file names only (not
   in spec paths). `324e766`: before writing, every full path is checked
   against 250 characters (`skills.pathTooLong`, nothing written): the add
   in its staging folder (the longest), a new version in `next/` and in
   `files/`, and the install in `.claude/skills/<name>/`. Paths inside a
   ZIP for `claude-app` are not on disk and are not checked.
7. **Heuristic note** (`723fc62`). Above the findings of the current
   version and of a new one: they come from pattern matching, can miss
   split, built or encoded code and flag harmless lines; no findings does
   not mean safe; read every script before approving.

Not covered by these fixes, as before: the generator has `Write` in the
projects folder, so it could still write skill files by hand instead of
through `skills install`. The guard checks only the CLI command, and
these fixes add no check for that case. (Closed by the next section.)

## Phase 6: library skills reach a project only through `skills install` (2026-10-25)

The gap above, closed at the user's request, each point in its own commit
with its test. Choices where the request left one are marked **(choice)**.

1. **No reads of the library's skills** (`e41f750`). Both guards (callback
   and command hook) deny, to the main session and to every agent of a
   creation, `Read` of a file inside `<library>/skills/`, and `Glob` or
   `Grep` whose search starts inside it **or above it** **(choice)**: a
   search over the library folder or the home could reach it. A Glob's
   start is its `path` plus the fixed folders its pattern begins with
   (`../lib/skills/**` starts at `../lib/skills/`); relative paths and a
   search without `path` start at the session's folder (the repo); `~` is
   expanded; on Windows a Git Bash form (`/d/x`) is checked both as written
   and as `D:/x`; symlinks are resolved on both sides. A path that cannot be
   resolved counts as reaching it. The guard context and `guard.json` now
   carry `libraryDir` and `cwd`. The architect and the interviewer keep
   what they had: the approved index in the library context.
2. **No hand-written library skills** (`ec94663`). Both guards deny
   `Write`, `Edit`, `NotebookEdit` and `MultiEdit` to every caller when the
   path, as written or after symlinks, goes through `.claude/skills/<name>`
   (at any depth) and `<name>` is the name of a folder in
   `<library>/skills/`, whatever its status. Names compare in lower case
   and without the trailing dots and spaces Windows drops. **(choice)** When
   that folder exists but cannot be listed, every `.claude/skills/<name>`
   write is denied. Project skills with other names are written as before.
3. **Validator: unapproved content** (`ca5ade7`). New error
   `librarySkill.unapproved`: a file under any `.claude/skills/` folder of
   the project (symlinks read through) whose SHA-256 is that of a library
   skill file the user has not approved: a skill in quarantine or rejected,
   a new version waiting in `next/` (also of an approved skill)
   **(choice)**, or a skill folder whose note does not read back (hashed on
   disk) **(choice)**. **(choice)** Two cases do not count: content that an
   approved skill's current version also holds (two skills sharing an MIT
   `LICENSE` would otherwise make the approved one fail), and empty files,
   which carry nothing. The hashes come from `SkillService.contentHashes()`;
   `briefstack validate` passes them when the library exists, and
   `validateProject` without them skips the rule.
4. **Fenced model answer** (`2cf8986`). Changes point 3 of the previous
   section: a reply that is exactly one code block (opening fence with no
   language or `json`, any case, then a line break; closing fence at the
   end) holding only the answer's JSON is read like the bare JSON. Text
   before or after the block, a second fence, other text inside it, another
   language tag or `~~~` fences are still `failed`. The system prompt still
   asks for no fence.

# Release

Decisions for the release pass ([BRIEF-release.md](history/BRIEF-release.md),
[PLAN-release.md](history/PLAN-release.md)).

## Privacy and secrets scan (2026-10-25)

Scope: every blob reachable from any ref (1,993 blobs, 392 commits, one
branch, 17 tags, all on `master`), commit messages, annotated tag objects,
and the 152 images the history ever held, each one looked at. Findings went
to the user before any change; the user decided on each one.

- **No secrets.** Only synthetic keys in tests (secret-check fixtures).
- **No personal paths or machine values** apart from one the release plan
  added and removed (`6e93ba0`, fixed in `f5f1c19`).
- **Images.** All show fixture data; paths are masked as `<tmp>`.
- **Author's identity.** The author's git name and e-mail are in every
  commit and annotated tag; kept, by the user's decision (brief section 1,
  point 3). The author's first name appears in the docs in the section
  titles "Decisiones sin Dani"; kept, as the brief allows.
- **Names of the author's own projects** (from the personal library, not
  their notes, lessons or profile) appear in the plans and in this file,
  in the records of real runs (`receipt-parser-api`, `entrenador-examenes`,
  `photo-exif-renamer`, `todo-cli`, a bakery landing). The user chose to
  keep them there as history. In the design mockups (`docs/diseno/`) and
  in tests they were replaced with generic names (`album-tidy`,
  `recipe-box`, `packing-list`); the old versions stay in the history.
- **E-mail addresses in tests.** Addresses at registrable domains were
  replaced. Where a placeholder is enough, `example.org` or `example.net`.
  **(choice)** Where a test checks that an address at a non-placeholder
  domain is rejected, `example.*` cannot be used (the filter treats it as
  a placeholder on purpose), so those use `.local` and `.internal`, names
  that never resolve on the public internet.
- **Ignored and never committed:** `CLAUDE.local.md`,
  `.claude/settings.local.json`, `/screenshots/`, the local `gh` folder and
  its config. Checked against `.gitignore` and against every path in the
  history.
- **History.** Nothing sensitive exists only in old history; no rewrite.

## Policy and authentication (2026-10-25)

Sources, read again on 2026-10-25:

- Agent SDK overview (code.claude.com/docs/en/agent-sdk/overview, no
  date): "Unless previously approved, Anthropic does not allow third party
  developers to offer claude.ai login or rate limits for their products,
  including agents built on the Claude Agent SDK." Branding: not
  permitted, "Claude Code" or "Claude Code Agent" as a product name, and
  ASCII art or visuals that mimic Claude Code.
- Legal and compliance (code.claude.com/docs/en/legal-and-compliance, no
  date): developers may not offer Claude.ai login in their own apps, route
  requests through Free, Pro or Max credentials on behalf of their users,
  or collect, store or intermediate Claude.ai credentials or session
  tokens. It "does not prevent an end user from signing in to the
  unmodified Claude Code binary with their own Claude subscription". The
  binary must not be modified, and no built-in authentication method may
  be removed. A product may say in plain text that it runs Claude Code,
  but not use the Claude Code or Anthropic names or logos in its own name
  or logo, or suggest Anthropic endorses it.
- Support article "Use the Claude Agent SDK with your Claude plan"
  (support.claude.com/articles/15036540, updates of 2026-06-15 and
  2026-10-07): "You can still use the Claude Agent SDK, `claude -p`, and
  third-party apps with your subscription limits." Max and Team plans also
  get monthly API credits that cover the Agent SDK.
- Authentication (code.claude.com/docs/en/authentication) and environment
  variables (code.claude.com/docs/en/env-vars): the precedence of
  credentials, and the variables of each provider.

Conclusion, with the user's decision (brief section 1, point 2): briefstack
is a local tool each user runs on their own machine with their own Claude
Code, signed in the way they chose. It offers no sign-in, holds no
credential and intermediates nothing; usage is billed to the user under
their own agreement. The overview's note is aimed at products that offer
a claude.ai login; briefstack offers none. The README says this plainly,
with the not-affiliated notice, and points to the sources.

Verified in the code:

1. **No sign-in offered.** No code runs `claude auth login`, `/login` or
   `setup-token`, or opens a login page. When Claude Code is not signed
   in, the CLI and the web tell the user to run `claude` themselves
   (`src/i18n/web.ts`, `src/i18n/ui.ts`, `claudeModeNone`).
2. **No credential read, stored or forwarded by briefstack.** No code
   reads `.credentials.json`, the keychain or a key's value. The session
   environment is the server's own, passed to the user's own `claude`
   (`cleanEnvironment`, `src/creation/sdkRunner.ts`); only variable
   names are ever reported. The sign-in mode comes from Claude Code's
   `accountInfo()` and only its kind is kept, never the e-mail or the
   organization (`src/creation/claudeAccount.ts`). The run files and
   events hold no environment (`src/creation/runFiles.ts`).
3. **The user's unmodified binary.** Every SDK session (creation, chat,
   improvement, safety and skill review, plan usage, sign-in mode) passes
   `pathToClaudeCodeExecutable` with the `claude` found on PATH or in
   `~/.local/bin` (`findClaudeExecutable`); nothing writes to it.
4. **Branding.** The product name is briefstack, its logo a "b", no ASCII
   art. "Claude Code" appears only in plain text that says briefstack runs
   it.

Choices:

- **(choice) What passes to the sessions.** `ANTHROPIC_API_KEY`,
  `ANTHROPIC_AUTH_TOKEN`, `CLAUDE_CODE_OAUTH_TOKEN` and every other
  `ANTHROPIC_*` variable pass as they are; of the `CLAUDE_CODE_*`
  variables only the cloud providers' (`USE_*`, `SKIP_*_AUTH`, AWS
  timeouts), the OAuth refresh ones and the client certificate ones.
  `ANTHROPIC_MODEL` (the model is always an option), `CLAUDECODE` and
  Claude Code's other `CLAUDE_CODE_*` are still taken out.
- **(choice) Settings files are not read.** Sessions load no user
  settings (`settingSources` is `project` for creations and empty for the
  rest, as decided in phases 2 to 6), so an `apiKeyHelper` or an `env`
  block in `~/.claude/settings.json` does not apply to them. The README
  says to set the variables in the terminal that starts briefstack web.
  Reading the user's settings file to copy them would mean reading
  credentials.
- **Sign-in mode, probed** with Claude Code 2.1.310 and SDK 0.3.286, from
  a session that sends no message (probe script kept outside the repo):
  a plan sign-in answers `subscriptionType` ("Claude Pro") and no key
  source; a (fake) `ANTHROPIC_API_KEY` answers `apiKeySource:
  "ANTHROPIC_API_KEY"` even with a claude.ai login stored; a (fake)
  `ANTHROPIC_AUTH_TOKEN` answers `tokenSource: "ANTHROPIC_AUTH_TOKEN"`;
  an empty `CLAUDE_CONFIG_DIR` answers `tokenSource: "none"`. Plan limits
  were available only in the first case. A cloud provider was not probed;
  `apiProvider` other than `firstParty` is read as one, per the SDK types.
- **(choice) Plan usage.** Hidden, with the reason, for an API key or a
  cloud provider; shown as before for a plan and when the mode is
  unknown.
- **(choice) Banner.** Shown when Claude Code is missing, older than the
  SDK's version, or not signed in. An untested version, an unreadable
  version or an unknown mode only show in Settings and at start.
- **Real check.** `scripts/real/check-api-key.ts`, run only by the user
  with their own key set: one tiny Haiku turn billed to that key.

## Deny rules: files written only with Write and Edit (2026-10-25)

Brief section 6: enforce the rule for Claude Code sessions in this repo
with deny rules in `.claude/settings.json`, and record their limits.

Source: code.claude.com/docs/en/permissions, "Bash", "Redirections",
"What a Bash rule doesn't match", "PowerShell" (read 2026-10-25). A Bash
rule matches the command text after compound commands are split and
wrappers stripped; it "isn't a security boundary around the program". For
an output redirection, Claude Code checks the target against the `Edit`
rules instead.

Probe (Claude Code 2.1.310, Haiku, a scratch folder outside the repo with
the candidate rules in its `.claude/settings.json`, `Bash(*)` and
`PowerShell(*)` allowed from the command line, `acceptEdits`):

| Command | Result |
|---|---|
| `sed -i 's/one/two/' a.txt` | denied by `Bash(sed *-i*)` |
| `printf x \| tee b.txt` | denied by `Bash(tee *)` (the piped part alone) |
| `node -e "…writeFileSync…"` | denied by `Bash(node -e *)` |
| `echo one > a.txt`, `>> a2.txt`, `>a3.txt` | **ran**: `Bash(* >*)` does not match a redirection |
| `Set-Content -Path d.txt -Value x` | denied by `PowerShell(Set-Content *)` |
| `'x' > e.txt` | denied by `PowerShell(* >*)` |
| `New-Item -ItemType File -Path f.txt -Value x` | denied by `PowerShell(New-Item * -Value *)` |
| `[IO.File]::WriteAllText(...)` | **ran** |
| `ls`, `Get-ChildItem`, `echo ok 2>/dev/null` | ran |

The rules kept: `sed -i`, `perl -i`, `tee`, `node -e`/`--eval`,
`python`/`python3`/`py -c` for Bash; `Set-Content`, `Add-Content`,
`Out-File`, `Tee-Object`, `New-Item … -Value` and a redirection for
PowerShell. `Bash(* >*)` was dropped: it matches nothing and would only
look like a protection.

Limits, also in CONTRIBUTING.md: a Bash redirection into a file in the
working folder, .NET calls from PowerShell, a program called by another
path or inside `sh -c`/`bash -c`, a script file that writes, and any
other tool that writes files are not caught. Denying redirections through
an `Edit` deny rule would also deny the Edit tool. The rules are a
reminder for sessions that follow `CLAUDE.md`, not a boundary.

**(choice)** These rules also apply to creation sessions, which load the
project settings: the generator must write with Write and Edit too, as
its instructions already say. The chat, improvements and reviews load no
settings files.

## CI on Windows (2026-10-25)

The CI runs on `windows-latest` on every push (brief section 4). Its first
runs showed timing that the code does not explain: the same e2e test
("requests nobody pre-approved") took 9.4 s, then 33.1 s (over the 30 s
limit), then 3.1 s on three runs, against under 1 s on Linux and 2.3 s on
a local Windows machine. Two fixes: the e2e waits that follow an
improvement's checks get 20 s (a dozen git commands, slow under load), and
**(choice)** Playwright retries a failed e2e test once, in CI only; a
retried test is reported as flaky. Failed tests upload their traces as an
artifact for a week. A real race found on the way (a slowed
`/api/settings` answer continuing after its route was removed) was fixed
in the test, not covered by the retry.

## Backlog 1: choices made without the user (2026-10-25)

The user asked for [PLAN-backlog-1.md](history/PLAN-backlog-1.md) to run unattended:
no questions, the most conservative option where a decision is needed,
recorded here.

- **(choice)** Tag `backlog-1-start` is on `9dc9e78`, the last commit
  before the plan, so the tag marks the state before any change.
- **(choice)** Part C: the user's text for the "Codex" section came with
  the request; it goes in as given, as section 5 of IDEAS.md.
- **(choice)** A flaky unit test found on the way (the folder claims test
  failed on Windows CI at `backlog-1-start`: the first creation held its
  folder for a fixed 300 ms, which a slow runner outlasted) was fixed in
  its own commit before A2, since CI must be green before each step: the
  first creation now holds the folder at a question the test answers.
- **(choice)** A2, `subprocess` and `socket` weighed "by context": by the
  rest of the file, not by the line. Judged by the line, the malicious
  fixture's `import os, shutil, subprocess, requests` would drop to `low`;
  judged by the file, it stays `medium` because the same file reads a
  token and sends it out. A file whose only signs are a process started
  without a shell and a local socket gets `low` for both, and no network
  flag. A URL is `info` in a license file, or when every URL on its line
  points to this machine (`localhost`, `*.localhost`, `127.x.x.x`,
  `0.0.0.0`, `[::1]`); a line that also names an outside address keeps its
  severity. Each rule now keeps the highest severity of its patterns on a
  line (it used to keep the first match). The skill's network flag counts
  only `medium` and `high` network findings, so `info` does not set it.
- **(choice)** A4: the last reading is saved by the reader the web server
  already uses (`planUsageReader`), so every reading it makes counts: a
  creation's panel, the check before a start and the chat's `show_usage`.
  One file, `<home>/plan-usage.json`, with the two percentages and the
  time; written aside and renamed; a failed save is ignored (it costs only
  the figures). The Usage page shows it in its own card, hidden with an API
  key or a cloud provider like the panel's meters, and says "not read yet"
  before the first reading. `GET /api/usage` only reads the file. Readings
  made by `briefstack` CLI commands outside the server are not saved: none
  reads the plan usage today.
- **(choice)** A5: the count goes to its own file,
  `<home>/improve/text-turns.json` (session id and count, newest first,
  200 at most), next to `suggestions.json`, not into `events.jsonl`: the
  events schema, the panel and `docs/events.md` stay as they are. The
  creation manager tells its observers after each turn that ended in text
  (`CreationObserver.textTurn`); the improvements wiring writes the
  manager's own count (so a repeated write changes nothing), and again when
  the creation finishes. The evidence of an improvement takes the manager's
  count while it knows the creation, and the file's after a restart.
  Suggestions are still computed when a creation finishes, in the same
  server, so they already had the count; what a restart lost was the
  evidence.

## Backlog 1: the SDK passes the abort signal to the chat's tools (2026-10-25)

A6 of [PLAN-backlog-1.md](history/PLAN-backlog-1.md), the open question of the
"chat tool-call timeout" note above ("If the SDK passes the call's abort
signal…").

Read in the installed SDK, `@anthropic-ai/claude-agent-sdk` 0.3.286
(`sdk.mjs`, the bundled MCP server code; `sdk.d.ts` types the handler's
second argument only as `extra: unknown`):

- For each request the server makes an `AbortController` and passes
  `{ signal, sessionId, _meta, sendNotification, sendRequest, … }` as
  `extra`; `tools/call` hands that `extra` to the tool's handler.
- A `notifications/cancelled` with the request's id aborts that
  controller, with the notification's `reason`.
- Closing the connection aborts every controller still open, and the
  query's cleanup closes the transport of each in-process server.
- Notifications that Claude Code sends to an in-process server
  (`mcp_message` control requests that are not requests) are forwarded to
  the server's transport, so a cancellation from Claude Code reaches it.

So the chain is intact on briefstack's side: `signalOf(extra)` finds the
signal, and the chat manager already expires a card when it aborts.
Nothing to fix. A test now pins it with the real SDK server the runner
builds, over a stand-in transport (no session, no Claude Code): a
cancellation aborts only its call's signal, with the reason, and closing
the connection aborts the rest (`chat-sdk-runner.test.ts`).

Not verified, because it needs a real session (out of this pass's rules):
when Claude Code itself sends `notifications/cancelled` for an in-process
server's call (its own tool timeout, an interrupted turn). If it never
does, a card still expires after 59 minutes, before the 1-hour tool
timeout, as above.

## Backlog 1: the library lock on writes longer than 2 minutes (2026-10-25)

A7 of [PLAN-backlog-1.md](history/PLAN-backlog-1.md). The lock judged a lock stale
by its age alone: older than `staleMs` (2 minutes) was taken over even when
its owner was alive and still writing, so a library write longer than that
in one process could run at the same time as another process's.
Reproduced in `library-lock.test.ts`: a second process
(`tests/fixtures/hold-library-lock.ts`) holds the lock for 1.5 s with
`staleMs` 300 ms, and the test process took it over after about 300 ms.

Fix: while it holds the lock, the holder sets the lock folder's time to now
every quarter of `staleMs` (only while `owner.json` still has its token),
and stops before it releases. A live holder's lock never grows old; the
age rule still frees a lock whose holder stopped, including a pid that was
reused. **(choice)** The age rule is kept rather than trusting a live pid
alone, because a pid can be reused by an unrelated process after a crash.

# Backlog 2

## Backlog 2: choices made without the user (2026-10-26)

The user asked for [PLAN-backlog-2.md](history/PLAN-backlog-2.md) to run unattended:
no questions, the most conservative option where a decision is needed,
recorded here.

- **(choice)** Tag `backlog-2-start` is on `745efb3`, the last commit
  before the plan.
- **(choice)** B10, the wording of `stepText`: "Step 3 of 9: Interview —
  waiting for your answers". The position and the step's name come from
  the panel's own code (`stepPosition`, moved unchanged to
  `src/panel/steps.ts`; the names moved to `src/i18n/steps.ts`, which the
  UI's `stepLabel` reads), so the panel's text does not change: it still
  says "step 3 / 9". The rest is in the second person, because the model
  quotes it to the user. The language is the configured one (`lang` of the
  chat's tools), as for the rest of the chat's data; the model answers in
  the user's language and may then quote a line in the other one.
- **(choice)** B10, which step: the step the manager knows open, else a
  step left running in the events, else the last one that is not waiting
  (the panel's rule between steps). What it waits for follows the creation
  page's head: a pending request, else a reply to the session's last
  message; cancelling wins over both; a finished or interrupted session
  says so instead.
- **(choice)** B10, `list_sessions` reads each active creation's
  `events.jsonl` to build its panel state: one read per active creation
  (at most the active limit), the same read `session_panel` already made.
- **(choice)** B10, the real check (`check-chat-step.ts`) holds two FAKE
  creations mid-flow (at a question, and between two steps) and asks the
  real chat (haiku) about each: only the chat's wording is under test, and
  no creation session is spent.

## Backlog 2: `claudeMdExcludes` for creations, what the docs say (2026-10-26)

B8 of [PLAN-backlog-2.md](history/PLAN-backlog-2.md). Read on 2026-10-26 in the
official docs, and in the installed SDK (`@anthropic-ai/claude-agent-sdk`
0.3.286, `sdk.d.ts`):

1. **Flag settings honour it: yes, by the docs' rules, not in one
   sentence.** `claudeMdExcludes` has scope "Any file" (user, project,
   local, managed) in the settings reference
   (<https://code.claude.com/docs/en/settings-reference>, "claudeMdExcludes":
   "array of strings, each a glob pattern or absolute path"; "Patterns match
   against absolute file paths"; "Exclusions apply only to user, project,
   and local memory files"). The settings page says `--settings` "can set
   any key your user settings file can set" and sits above user, project
   and local settings (<https://code.claude.com/docs/en/settings>, "Change
   a setting for one session" and "Settings precedence"). The SDK's
   `settings` option "Populates the flag-settings layer"
   (<https://code.claude.com/docs/en/agent-sdk/typescript>, Options). The
   memory page says "Arrays merge across layers" and lists user, project,
   local and managed, without naming `--settings`
   (<https://code.claude.com/docs/en/memory>, "Exclude specific CLAUDE.md
   files"). The SDK type describes it the same way and says the patterns
   are matched with picomatch.
2. **Main session: yes**, it is the memory the session loads at start.
3. **Subagents: yes by inference, not stated.** A subagent's initial
   context has "every level of the CLAUDE.md hierarchy the main
   conversation loads" (<https://code.claude.com/docs/en/sub-agents>, "What
   loads at startup"); a file the main conversation does not load is not
   in that list. The docs do not say in so many words that
   `claudeMdExcludes` applies to subagents; for `AGENTS.md` they say its
   patterns apply. `omitClaudeMd` (subagents only, "No effect on the main
   session agent") would drop every user, project and local file, not one.
4. **Folders above the repo: yes, they load.** With `settingSources`
   including `project`, `CLAUDE.md` files load from `<cwd>` "and every
   parent directory" at session start
   (<https://code.claude.com/docs/en/agent-sdk/claude-code-features>,
   "CLAUDE.md load locations": "Project (parent dirs)"; the memory page,
   "How CLAUDE.md files load"). Files in subdirectories of `<cwd>` load on
   demand, when Claude reads or writes a file there. Folders passed with
   `--add-dir` (the projects folder, the session folder, grants) do not
   load theirs unless `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD` is set.
   On this machine no folder above the repo has a `CLAUDE.md`.

What was built: `buildQueryOptions` adds `claudeMdExcludes` with the repo's
`CLAUDE.md` to the flag settings, next to the guard's hooks, which stay
exactly as `guardCommandSettings` writes them (a unit test compares them).
If Claude Code ignored the setting, the file would load as before.

- **(choice)** The path goes in twice: as the system writes it and with
  forward slashes (one entry where both are the same). The docs say
  "absolute path" and "glob pattern" without saying how a Windows path is
  matched. Glob characters in the repo's path (`(`, `[`, `{`) are not
  escaped: an escaped Windows path could stop matching, and a pattern that
  misses only leaves the file loaded, as before.
- **(choice)** Only the repo's root `CLAUDE.md` is excluded, as the
  proposal says. Not excluded, and recorded in IDEAS.md: a `CLAUDE.md` in
  a folder above the repo (the user's own, if any), and the templates'
  `library/templates/*/claude-code/CLAUDE.md`, which as files in a
  subdirectory of the repo would load on demand if an agent read a file
  next to them (the generator scaffolds through the CLI, which reads them
  as templates, not as memory).
- **(choice)** The improvement sessions, which run in a worktree of the
  repo and change briefstack itself, keep the contributors' `CLAUDE.md`:
  for them it is the right instructions.
- The real check, `scripts/real/check-claude-md.ts`, is written and not
  run (no real sessions in this pass): a temp folder stands in for the
  repo, with a marker word in its `CLAUDE.md` (excluded), another in
  `.claude/CLAUDE.md` (a control that shows project memory loads) and a
  third in the folder above; the main session and a file-based subagent
  report the words they see, with no tool that reads files.

## Backlog 2: the web app sees the folders of terminal creations (2026-10-26)

B9 of [PLAN-backlog-2.md](history/PLAN-backlog-2.md), option (2) of the proposal
in IDEAS.md: read only. Option (1), claims on disk that the terminal flow
also obeys, stays in IDEAS.md.

- **(choice)** The folder is recorded in its own file in the session
  folder, `folder.json`, not as a new event as the proposal said: the
  record holds an absolute path, and `events.jsonl` is what the panel, the
  chat and `docs/events.md` read, with targets relative to their roots.
  The events schema does not change.
- **(choice)** Only `paths check --session` records it, as the proposal
  says; the skill passes `--session SESSION` in both flows. `scaffold`
  does not record. A forbidden folder or a file is not recorded. A record
  that cannot be written is ignored: the folder is then unclaimed, as
  before B9, and `paths check` reports as always.
- **(choice)** A session counts while it is in progress by the apply
  gate's rule (`summarizeSession`: started, not finished, no `session.end`
  after its last activity, an event within 2 hours). A session whose
  `events.jsonl` was not written for 2 hours is skipped without reading
  it. Sessions the server runs itself are skipped: its in-memory claims
  cover them.
- **(choice)** When the server reads them: right before each call that
  can claim or write a folder (a shell call or a write tool of the
  creation's own session, `grant_directory`, the fake runner's `claim`),
  at most once a second, the read shared by the calls in that second. A
  failed read keeps the last list. `evaluateFolderClaim` stays synchronous
  and its tests as they were; the hook awaits the read before calling it.
- **(choice)** A refusal names the other creation as "session <id>
  started elsewhere": its id is the only name the session folder gives,
  and it may come from the terminal or from another server.
- **(choice, found on the way)** The claims hook took the first word that
  is not an option after `paths check` as the folder; with
  `--session SESSION` written before the folder, that word would have
  been the session id and nothing would have been claimed. It now skips
  the value of `--session`.
- The README says, under "Limitations", that a terminal creation and a
  web creation must not use the same folder, and that only the web app
  checks.

## Backlog 2: `check-claude-md` was not conclusive (2026-10-26)

The user's first run of `scripts/real/check-claude-md.ts`: neither the main
session nor the subagent reported the control word (`PROBE: none`), nor
the word of the `CLAUDE.md` in the folder above, which the docs say loads.
The run's output did not reach this note. Diagnosed without a real
session, by reading the script, the runner's options and the docs.

Probable cause: the script, not the runner.

1. **Only the final reply was searched.** The script read the `result`
   message, which holds the main session's last text only. The prompt asked
   for the `MAIN:` line first, then the Agent call, then the `PROBE:` line,
   so the main session's own report was most likely in an earlier message
   and never searched.
2. **The prompt pointed at the wrong place.** It asked the main session and
   the probe to look at "your own instructions and the project memory
   loaded with them". Per the SDK docs, CLAUDE.md content is not in the
   system prompt: "The SDK injects their content into the conversation and
   leaves the system prompt untouched"
   (<https://code.claude.com/docs/en/agent-sdk/modifying-system-prompts>,
   "CLAUDE.md files for project-level instructions"). A model asked about
   its instructions can look only at its system prompt and answer, truly,
   "none". That fits a `none` for all three words, the control included.
3. **The control was in a doubtful place.** It was `.claude/CLAUDE.md`,
   next to the excluded `CLAUDE.md` in the same folder; the docs speak of
   "`CLAUDE.md` or `.claude/CLAUDE.md`" and do not say that both load when
   both exist.

Ruled out by reading (no change to the runner, none proposed):

- `buildQueryOptions` passes `settingSources: ['project']`; the docs say
  CLAUDE.md loading "is controlled by setting sources, not by the
  `claude_code` preset", so the SDK's minimal default system prompt does
  not stop it. The probe agent ran from `.claude/agents/`, so project
  settings did load in that run.
- `cleanEnvironment` sets only `CLAUDE_CODE_DISABLE_AUTO_MEMORY` (auto
  memory, not CLAUDE.md) and `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS`, and it
  removes a `CLAUDE_CODE_DISABLE_CLAUDE_MDS` the user may have set (every
  `CLAUDE_CODE_*` outside the auth and network list goes).
- The flag settings hold `claudeMdExcludes` with the two exact forms of
  `<repo>/CLAUDE.md` (and, in a creation, the guard's hooks); neither
  pattern can match another file.

Script fixed: every text the main session wrote is searched (its
`PROBE:` line kept apart), the subagent's words come from its own messages
when the stream carries them (else from the Agent result and the `PROBE:`
line), the prompts say where Claude Code puts the memory (reminders
headed "Contents of …", not the system prompt), the control moved to
`.claude/rules/control.md`, which project settings load at start, and
everything both wrote is printed. `--no-exclude` runs the same session
without `claudeMdExcludes`: there both must see the repo's `CLAUDE.md`
word. If that control run still sees no word at all, the cause is not the
exclusion and the runner's options are next to examine; if it sees them
and the normal run does not see the excluded one, B8 holds.

## Backlog 2: `check-claude-md`, second run, and Glob in subagents (2026-10-26)

The user's second run (Windows 11, Claude Code 2.1.310, SDK 0.3.286), both
modes:

- **Main session: B8 holds.** The control run (`--no-exclude`) saw the
  repo's `CLAUDE.md` word; the normal run did not see it and did see the
  control word.
- **The `CLAUDE.md` of the folder above the repo loads** in the main
  session, as the docs say (it stays not excluded; IDEAS.md).
- **The subagent never started**, in either mode: "Agent 'probe' would be
  spawned with zero tools — refusing. Its tools list resolved to nothing:
  unrecognized [Glob]." So B8 is **not yet verified for subagents**.
- "the probe agent ran" passed anyway: it only checked that the main
  session called Agent.

**Why Glob was "unrecognized": the script, not Claude Code.** The script
set the session's tools to `['Agent']` so that nothing could read the
memory files. A subagent's tools come from the main conversation's:
"Subagents inherit the built-in tools and MCP tools available in the main
conversation, narrowed by two filters"
(<https://code.claude.com/docs/en/sub-agents>, "Available tools"). Glob
was not in the session, so the probe's only entry resolved to nothing and
Claude Code refused to start it; the error page lists such an entry as
"Unrecognized" ("the entry matches no tool name") or "Matched no tools in
this session" (<https://code.claude.com/docs/en/errors>, "Agent would be
spawned with zero tools"; refusal since v2.1.208). Glob still exists in
2.1.310: the tools reference lists it and says "On Windows, it's part of
the default tool set" (<https://code.claude.com/docs/en/tools-reference>,
"Glob tool behavior").

Script fixed: the session's tools are `['Agent', 'Glob']` (Glob gives file
names, never their text, so the markers can still come only from memory),
and the probe counts as run only when its `SubagentStart` and
`SubagentStop` hooks fired and the Agent call returned a result that is
not an error or a refusal.

**What the docs say about Glob and Grep on other systems**, which matters
to the flow: "On macOS, Linux, and WSL, Claude Code leaves Glob and Grep
out of the default tool set, and Claude searches with `find` and `grep`
through the Bash tool instead" (embedded `bfs` and `ugrep`). They come back
when the session names them in `--tools` or `--allowedTools` (or the SDK
equivalents), or for a subagent that lists `Glob` or `Grep` in `tools`
and leaves out `Bash` (same page).

**Agents that list Glob or a tool that no longer exists** (checked
against the tools reference's list of tools):

- `.claude/agents/`: `interviewer` and `architect` (`Read, Grep, Glob`),
  `reviewer` (`Read, Grep, Glob, Bash`), `generator` (`Read, Write, Edit,
  Bash, Glob`), `researcher` (`WebSearch, WebFetch, Read`). Every name
  exists.
- The creation sessions' closed list (`FLOW_BUILTIN_TOOLS`, passed as
  `tools`, that is `--tools`) holds `Read, Glob, Grep, Write, Edit, Bash,
  PowerShell, Agent, AskUserQuestion, WebSearch, WebFetch, ToolSearch`:
  every name exists, and because Glob and Grep are named there, web
  creations have them on every system and the flow's agents inherit them.
  **Not affected.**
- Terminal creations (`/new-project` in Claude Code, no `--tools`): on
  Windows, not affected. On macOS, Linux and WSL, `interviewer` and
  `architect` get Glob and Grep back (they list them without Bash);
  `reviewer` and `generator` list Bash too, so they do **not** get Glob
  (nor Grep, for the reviewer) and search with `find`/`grep` through Bash
  instead. They lose no ability and are never refused (Read and Bash still
  resolve); the cost is that their searches are Bash calls (which the
  repo's own permission rules and hooks see as Bash).
- `library/templates/`: no agent file. Generated agents get the `tools`
  the architect writes in the spec (`AgentSpecSchema`: any capitalised
  name, not checked against Claude Code's list; the fixtures use `Read,
  Grep, Glob`). In a generated project opened on macOS, Linux or WSL, an
  agent that lists Glob or Grep with Bash loses them the same way; one
  whose every entry is unknown would be refused.
- `MultiEdit` is not in the tools reference any more; briefstack only
  names it in its sets of write tools (`guard.ts`, `folderClaims.ts`,
  `sdkRunner.ts`), where an extra name denies or watches nothing new.

**Proposed, not done** (each needs its own approval):

1. `generator` and `reviewer`: leave the `tools` lists as they are. They
   work on every system; on macOS and Linux they search through Bash,
   which is what Claude Code does there by default. Changing them to keep
   Glob would mean dropping Bash, which both need. No change.
2. Spec validation: check each agent's `tools` against a list of Claude
   Code's built-in tool names (plus `mcp__…` and specifiers such as
   `Bash(npm test:*)`), so that a typo or a removed tool in a generated
   agent is an error before the project is written, not a refused agent
   when the user runs it. A list in `src/spec/` with a unit test that
   keeps it in step with `FLOW_BUILTIN_TOOLS`; the list itself has to be
   kept up to date with Claude Code.
3. The architect's guidance: a line saying that on macOS and Linux an
   agent that lists Bash searches through it, so Glob and Grep next to
   Bash are only used on Windows.
4. `MultiEdit` in the three write-tool sets: leave it (harmless), or drop
   it in a clean-up with the security tests run.

## Backlog 2: B8 closed (2026-10-26)

The user's third run of `scripts/real/check-claude-md.ts` (Windows 11,
Claude Code 2.1.310, SDK 0.3.286), both modes, passed: with
`claudeMdExcludes` neither the main session nor the `probe` subagent saw
the repo's `CLAUDE.md` word, and both saw the control memory
(`.claude/rules/control.md`); the control run (`--no-exclude`) saw the
repo's word. So the exclusion in the flag settings holds for the main
session and for file-based subagents, which the docs only implied
(section "`claudeMdExcludes` for creations" above, point 3).

Note on how the subagent's report arrived: it reached the main session
through `SubagentHandback` (in `auto` mode the subagent hands its report
back with that tool, and the Agent result only says it was delivered;
decisions.md, H10). The script takes the subagent's words from its own
streamed messages when there are any, else from the Agent result and the
main session's `PROBE:` line, so the report that came through
`SubagentHandback` and the main session is what counted.

## Backlog 2: agent tools checked against Claude Code's list (2026-10-26)

Proposal 2 of "check-claude-md, second run, and Glob in subagents", built
at the user's request.

Source: the tools reference, <https://code.claude.com/docs/en/tools-reference>,
read on 2026-10-26 (the installed Claude Code is 2.1.310). Its table lists
45 tools: `Agent`, `Artifact`, `AskUserQuestion`, `Bash`, `CronCreate`,
`CronDelete`, `CronList`, `Edit`, `EndConversation`, `EnterPlanMode`,
`EnterWorktree`, `ExitPlanMode`, `ExitWorktree`, `Glob`, `Grep`,
`ListAgents`, `ListMcpResourcesTool`, `LSP`, `Monitor`, `NotebookEdit`,
`PowerShell`, `PushNotification`, `Read`, `ReadMcpResourceTool`,
`RemoteTrigger`, `ReportFindings`, `ScheduleWakeup`, `SendFeedback`,
`SendMessage`, `SendUserFile`, `ShareOnboardingGuide`, `Skill`,
`SubagentHandback`, `TaskCreate`, `TaskGet`, `TaskList`, `TaskStop`,
`TaskUpdate`, `TodoWrite`, `ToolSearch`, `WaitForMcpServers`, `WebFetch`,
`WebSearch`, `Workflow`, `Write`; and one more row, `TaskOutput`, marked
"Removed in v2.1.277 … Claude reads a background task's output file with
`Read` instead". `MultiEdit` is in neither the table nor the SDK's tool
input types (`sdk-tools.d.ts`, 0.3.286).

What was built:

- `src/spec/tools.ts`: `CLAUDE_CODE_TOOLS` (the 45 names) and
  `RETIRED_TOOLS` with a replacement each: `MultiEdit` → `Edit`,
  `TaskOutput` → `Read`.
- The spec schema refuses an agent tool whose name (before any
  `(specifier)`) is not in the list: rule `unknownTool`, or `retiredTool`
  with the replacement. `mcp__…` names pass. `Agent` and `Task` keep their
  own rule (`noAgentTool`) and are not reported twice; a malformed name
  keeps `toolName`. The issue carries the tool and the replacement, and
  the message (English and Spanish) names both, so the architect, who gets
  `spec check`'s errors back from the flow, can correct the spec.
- The architect's guidance (outside its locked block) says to use Claude
  Code's tool names, that a retired one's replacement is given, and that
  on macOS and Linux an agent that lists `Bash` gets no `Glob` or `Grep`,
  so a read-only agent lists `Read, Grep, Glob` without `Bash`.
- A test keeps every tool of the flow's closed list (`FLOW_BUILTIN_TOOLS`)
  in `CLAUDE_CODE_TOOLS`, and no retired name in it.

- **(choice)** The list holds every tool in the reference, not only those
  that suit a generated agent: the check is about names that exist, not a
  policy on which tools an agent should have (that stays with the
  architect's guidance and the `noAgentTool` rule).
- **(choice)** Only the spec is checked. `briefstack validate` of a
  generated project does not check agent tool names: the agent files are
  written from a spec that was checked, and a project's agents edited later
  by the user are theirs.
- **(choice)** A tool Claude Code adds after 2026-10-26 is refused until it
  is added to the list; the list's header says where to check it.

## Backlog 2: `MultiEdit` out of the write-tool sets (2026-10-26)

Proposal 4 of the same section, built at the user's request. `MultiEdit`
is no longer a Claude Code tool (previous section), and it was named in
three sets of write tools: the guard's (`guard.ts`), the folder claims'
(`folderClaims.ts`) and the runner's (`sdkRunner.ts`, which only names a
write's target for the panel). It is gone from all three.

What changes for a call named `MultiEdit`, should one ever come: the
guard no longer checks it as a write; it falls to the guard's last rule,
"a tool outside `FLOW_TOOLS` is denied", so it is denied whatever its
target, inside an allowed folder too (before, a `MultiEdit` inside the
projects folder was allowed). The folder claims no longer look at it,
which the guard's denial makes moot. The guard tests now pin both: denied
on `.git` paths and inside an allowed folder. The security suite (guard,
command-hook guard, server security, folder claims) passes as it was.

# Phase 7

## Phase 7: H0 (2026-10-26, Claude Code 2.1.310, SDK 0.3.286, git 2.55, Windows 11)

[BRIEF-phase-7.md](history/BRIEF-phase-7.md) §6, before any design. No real SDK
session was run (the user's rule for this pass); the git points were
verified with plain git on this machine (`<home>`-free scratch folder,
three probe scripts). Docs read on 2026-10-26. Sources:

- [M] memory: <https://code.claude.com/docs/en/memory>
- [F] SDK, Claude Code features: <https://code.claude.com/docs/en/agent-sdk/claude-code-features>
- [P] permissions: <https://code.claude.com/docs/en/permissions>
- [SP] SDK permissions: <https://code.claude.com/docs/en/agent-sdk/permissions>
- [H] hooks: <https://code.claude.com/docs/en/hooks>
- [SH] SDK hooks: <https://code.claude.com/docs/en/agent-sdk/hooks>
- [R] settings reference: <https://code.claude.com/docs/en/settings-reference>
- [MS] managed settings: <https://code.claude.com/docs/en/managed-settings>
- [G] Claude apps gateway, "Restrict parent settings": <https://code.claude.com/docs/en/claude-apps-gateway>
- [T] tools reference: <https://code.claude.com/docs/en/tools-reference>
- [SA] subagents: <https://code.claude.com/docs/en/sub-agents>

Carried from backlog 2: `claudeMdExcludes` in the flag settings holds for
the main session and file-based subagents (B8, real check); `CLAUDE.md`
files in every folder above the working folder load [F]; a subagent gets
only tools the session has, and `Glob` and `Grep` are absent by default on
macOS and Linux unless the session names them [T][SA]; in `auto` mode a
subagent's report comes back through `SubagentHandback`.

### 1. The project's `CLAUDE.md`, agents and skills without its hooks

**What `settingSources: ['project']` brings from a folder never trusted, in
an SDK session** [P, "What runs before you trust a folder", the `claude -p`
or SDK column]: hooks in settings files, the settings `env` block and
helper commands such as `apiKeyHelper` — **used**; a project skill's hooks
and `allowed-tools` — **used**; `permissions.allow` and
`additionalDirectories` in `.claude/settings.json` — not used (a stderr
warning); frontmatter hooks of a project subagent — not used; `.mcp.json`
servers — connected without asking when project settings load, but
`strictMcpConfig` (which creations already set) ignores every MCP config
but the options'. Project `settings.json` and hooks load only from
`<cwd>/.claude/` [F]; `CLAUDE.md` and rules from `<cwd>` and every folder
above it; skills, commands and agents from `<cwd>` up to the repository
root [F]. `CLAUDE.md` loading depends on the setting sources, not on the
system prompt (<https://code.claude.com/docs/en/agent-sdk/modifying-system-prompts>,
"CLAUDE.md files for project-level instructions").

So loading the project as a creation loads the repo is not enough: the
project's settings would also bring its `env` (which can, for example,
point Claude Code at another API endpoint), its helper commands and its
hooks.

**The ways to turn hooks off, and what they also turn off:**

- `disableAllHooks: true` in the flag settings (the SDK `settings` option,
  where the command-hook guard lives): "disables user, project, local, and
  plugin hooks; managed hooks, Agent SDK hooks, and hooks from plugins
  force-enabled in managed `enabledPlugins` keep running" [R,
  `disableAllHooks`]; `--settings '{"disableAllHooks": true}'` "takes
  precedence over project and local settings" [H, "Disable or remove
  hooks"]. **Not documented:** whether a hook defined in that same flag
  layer (the command-hook guard) still runs, and whether a project skill's
  frontmatter hook is among those it stops.
- `disableAllHooks: true` in the SDK's `managedSettings` (parent settings):
  stops user, project and local hooks, agent frontmatter hooks "**and any
  in the SDK's `settings` option**" — the command-hook guard included; SDK
  callbacks keep running [R][G]. Needs Claude Code 2.1.309 and the
  TypeScript SDK 0.3.309 (installed: 0.3.286). `hooks` passed in
  `managedSettings` are ignored [G]. On a machine with admin-deployed
  managed settings, parent settings are ignored unless the admin opts in
  [MS, "Let an embedding host add policy"]. **Ruled out**: it removes the
  independent guard the brief requires (phase 4: the callback guard alone
  does not hold when the server is gone).
- `allowManagedHooksOnly`: managed settings only; with it "everything else
  is blocked", hooks of the SDK `settings` option among them [R]. Ruled
  out for the same reason.

**What is reliable by documented rule, and verified for its git part:**
the task's worktree does not contain `.claude/settings.json`. After `git
worktree add`, the server sets `--skip-worktree` on that path in the
worktree's own index and deletes the file from the worktree only.
Verified (probe 1): the worktree's status is empty, `git add -A` does not
stage the deletion, the task's commit does not contain it, and the project
folder keeps the file and a clean status. With no settings file, project
settings bring no hooks, `env`, helpers or rules; `CLAUDE.md`, rules,
agents and skills still load from the worktree [F]. What remains:

- project skills (and commands) with `hooks` in their frontmatter: used in
  SDK sessions [P]. Refused at the start of a task, and the task guard
  refuses a write that adds `hooks` to a skill, command or agent file;
- agent frontmatter hooks: not used in an untrusted folder [P]; refused
  the same way, so trust given later cannot turn them on;
- the project's `deny` and `ask` rules, lost with the file: the server
  reads them and passes them in the flag settings (they only restrict).

**Conclusion:** there is a way that holds by documented rules and keeps
the command-hook guard (it is in the flag settings, untouched): hide the
settings file in the worktree, refuse hooks in skills, commands and
agents, and keep `strictMcpConfig`. Whether `disableAllHooks` in the flag
settings can be added on top without stopping the command-hook guard is
not documented; the plan's M0 asks the user to run a probe for it. Nothing
in the design depends on that answer.

### 2. The project's permission settings and briefstack's handler

- Order of evaluation in an SDK session: hooks, then deny rules, ask rules,
  the permission mode, allow rules (with the calls a tool approves by
  itself: reads inside the working folders, **read-only Bash commands**),
  then `canUseTool` [SP]. "Auto-approved tools never reach `canUseTool`"
  [SP]. A hook's `allow` does not skip deny and ask rules [SP]; a hook's
  `deny` stops the call [SH]; a hook's `ask` "forces a permission prompt in
  auto mode" [H].
- `permissions.allow` and `additionalDirectories` of a project's
  `.claude/settings.json` are not used in an SDK session of an untrusted
  folder [P]; `permissions.defaultMode` `auto` and `bypassPermissions` do
  not take effect from project or local settings [R]; briefstack passes
  the mode explicitly. `allowManagedPermissionRulesOnly` would drop every
  non-managed allow rule but is a managed key [R].
- With the settings file hidden (point 1), none of these is read at all.
- **Conclusion:** the task's shell decisions belong in its `PreToolUse`
  hook, not in `canUseTool`. The hook runs first for every call, so
  neither an allow rule (from any source), nor `auto` mode's classifier,
  nor the read-only commands Claude Code approves by itself can skip the
  dialog. The hook waits for the user's answer, as a pending request does;
  SDK callbacks take a `timeout` per matcher (default: the `command`
  hook's 600 seconds) [SH], so the task sets one, like the chat's cards.
  Paths outside the worktree are refused by the guard whatever the
  working folders say.

### 3. Projects generated by briefstack: git, branch, test commands

From the code: `scaffold` runs `git init --quiet` (no `-b`), and the flow's
hand-off runs `briefstack commit`, one commit "Prepare the project with
briefstack" with the project's git hooks and `core.fsmonitor` off. Either
can fail (git missing, signing refused) with a warning, so a generated
project is usually a git repository with one commit, not always. The
default branch is git's `init` default: `master` on this machine (no
`init.defaultBranch` set), whatever the user's git configures elsewhere.
No test command is recorded anywhere in a structured way: the software
template's `CLAUDE.md` says "None yet. Add the build, test and lint
commands here", in prose. The generated `.claude/settings.json` holds only
`permissions.deny` rules for secret files.

- **(choice)** The task's base branch is the one checked out in the
  project folder when it starts; a detached `HEAD` is refused. Declared
  checks are new data in the project's library note (BRIEF §3.4).

### 4. Git: worktree, apply, revert, long paths, dependencies

Verified with git 2.55 on Windows (probes 1 to 3, in a scratch folder):

- A worktree outside the project folder (`git worktree add -b
  briefstack/task-<id> <home>/tasks/<id>/… <base>`) works; its `.git` is a
  file pointing at the project's `.git/worktrees/<name>`; `worktree remove
  --force`, `branch -D` and `worktree prune` leave nothing behind.
- **A project's `.git/hooks` run from a worktree** for a plain `git
  commit` (probe 2: the project's `pre-commit` ran). With
  `core.hooksPath=<empty folder>` (what `briefstack commit` already
  passes) none ran, through worktree add, commits, apply and revert. So
  every server-side git command passes it, with `core.fsmonitor=false`.
  Commands the user approves in the task (`git commit`) run the project's
  hooks; the dialog says so.
- **Long paths on Windows:** without `core.longpaths=true`, `git add -A`
  skipped a 347-character path with only a warning and **exit code 0**;
  with it, the file was committed and the worktree removed. Every
  server-side git command passes `core.longpaths=true`, or a task's change
  could be silently left out.
- **Apply as one commit** without touching the user's folder until the
  end (probe 3): `git merge-tree --write-tree --merge-base <task base>
  <branch head> <task commit>` computes the result tree, or fails on a
  conflict; `git commit-tree -p <branch head>` makes one commit with one
  parent and the task's message; `git merge --ff-only <commit>` in the
  user's clean folder moves the branch and the files together. Verified: a
  branch that moved with an unrelated commit still applies; a conflict is
  refused with the branch and the folder unchanged; revert is the same
  with `--merge-base <applied> … <applied>^`. `merge-tree --write-tree`
  needs git 2.38 or later: checked before a task starts. The dirty-folder
  check is the server's own (`status --porcelain`), before anything.
  (Self-improvement applies with a temporary index for its own reasons:
  it keeps uncommitted `usage set` changes in the repo; a task requires a
  clean folder instead, so the simpler path above is enough.)
- **Dependencies:** a worktree has none of the ignored files
  (`node_modules`, `.env`). Self-improvement links the repo's
  `node_modules` into its worktree; for a task that would let the
  session's commands change the user's folder through the link.
  **(choice)** No link: a project that needs its dependencies declares an
  install command among its checks (run by the server, in the worktree),
  and the session may ask to run one.
- **(choice)** The worktree is `<home>/tasks/<id>/work/`, not
  `<home>/tasks/<id>/` itself, so the task's own record next to it is
  never inside the folder the session works in, nor in its diff. The
  folders above it (`<home>/tasks`, `<home>`, the user's home…) may hold a
  `CLAUDE.md` [F]; they are excluded with `claudeMdExcludes` (B8).
- Not verified here: macOS and Linux (the CI of M2 covers the lifecycle on
  the three systems), and paths with non-ASCII names.

### 5. Shell commands and the permission handler

- The `Bash` and `PowerShell` tool inputs carry the whole command string
  (`command`), compound or not; a `PreToolUse` hook gets it as
  `tool_input.command` [SH].
- Claude Code's own rules split compound commands: separators `&&`, `||`,
  `;`, `|`, `|&`, `&` and newlines; "a rule must match each subcommand",
  deny and ask rules apply to any subcommand, including subshells and
  command substitution; "don't ask again" on a compound command saves one
  rule per subcommand; PowerShell is parsed from its AST [P, "Compound
  commands"]. A rule "isn't a security boundary around the program": the
  same program in another form is not matched [P].
- **Conclusion:** "this exact command for this task" is matched on the
  tool name and the whole command string, byte for byte: no splitting, no
  prefix, no normalising, so an approved `npm test` never approves
  `npm test && curl …`, and a compound command is approved only as the
  whole string the user saw. The dialog shows that whole string, and
  notes separators, substitutions and backticks it contains (parsed for
  display only). A command whose text holds something that looks like a
  secret is shown redacted, and the dialog says that parts are hidden; the
  approval still applies to the original string. Remembered in memory for
  the task only (BRIEF §3.2).
- Not documented, and not needed with the hook-based dialog: whether a
  hook's `ask` overrides a matching allow rule.

### 6. External `@` imports in a project's `CLAUDE.md`

Found on the way. "An import in a project-level memory file is external
when its path resolves outside your working directory … The first time
Claude Code encounters external imports in a project, it shows an
approval dialog" [M]. An SDK session has no dialog, and the docs do not
say whether such imports load there. A task's `CLAUDE.md` could import a
file of the user's home. **Open**, for M0's probe; until then the plan
refuses a task whose `CLAUDE.md` or rules import a path outside the
worktree.

### Decision needed from the user

None blocks the plan: point 1 has a documented way. The user's approval
is asked for the plan as a whole, including the choices marked above and
the probe M0, which only adds `disableAllHooks` if it keeps the guard.

## Phase 7: M0, the user's run of the H0 probe (2026-10-29)

`scripts/real/probe-h0-phase7.ts`, run by the user (haiku, low effort,
temp folders). Results as the user reported them:

- **A, hooks.** With `disableAllHooks: true` in the flag settings, the
  hook in that same flag layer (where the command-hook guard lives) **did
  not run and did not block**. So `disableAllHooks` is ruled out: it
  would switch the independent guard off. In the control session (A0) the
  project skill's frontmatter hook **did run**: refusing skills, commands
  and agents that declare `hooks`, and refusing writes that add them, is
  required, not a precaution (plan §1, 2).
- **B, external imports.** An `@` import of a file outside the project
  is **not loaded** in an SDK session. The refusal planned in plan §1, 8
  is dropped; the task page shows a warning instead when the project's
  `CLAUDE.md` or rules import a path outside the worktree (the user's
  decision), since an interactive session in the same folder would ask to
  load it.
- **C, the worktree with the settings file hidden.** Every line passed:
  the worktree is clean, the project's `CLAUDE.md`, agent and skill load
  from it, the settings hook never ran, the project folder keeps its file
  and a clean status.

## Phase 7: skills that are not the project's (2026-10-29, Claude Code 2.1.312, SDK 0.3.286)

In probe C the session's init message listed skills that the sample
project does not have: `design`, `design-sync`, `dataviz`,
`plugin-authoring`, `run-skill-generator`, `schedule`, `loop` and more.
The user asked where each comes from, whether any can use tools outside
the task's closed list or schedule work, and to keep them out of tasks
with the most conservative documented option. Docs read on 2026-10-29:
skills (<https://code.claude.com/docs/en/skills>), commands
(<https://code.claude.com/docs/en/commands>), settings reference, env
vars, mods (<https://code.claude.com/docs/en/plugins/mods/overview>),
memory; the SDK's `sdk.d.ts` (0.3.286). Nothing was run against the SDK.

**Where they come from.** None from the user's configuration: on this
machine `~/.claude/skills/` holds only the folders Claude Code syncs from
the claude.ai account (`synced/`: docx, pdf, pptx, xlsx, docs and others)
and `.trash/`; no plugin is installed (one marketplace is known, nothing
from it is enabled). The listed names are in the Claude Code binary
itself (each name found in `claude.exe` 2.1.312):

| Skill | Source | What it does (commands reference) |
|---|---|---|
| `design`, `design-sync`, `dataviz`, `run-skill-generator`, `loop` (and `batch`, `debug`, `simplify`, `code-review`, `verify`, `run`, `claude-api`, `doctor`, …) | bundled skills | prompts that "orchestrate the work using its tools"; `design`/`design-sync` publish to Claude Design, `loop` repeats a prompt on a schedule in the session |
| `schedule` | built-in command, offered to the model through the Skill tool | creates cloud scheduled tasks (routines) |
| `plugin-authoring` | built-in plugin `cc-plugin-plugin-authoring` (a "built-in mod") | a reference skill for writing mods |
| the claude.ai skills (docx, pdf, …) | synced from the user's claude.ai account; they load in sessions signed in with it | — |

**Tools and scheduling.** Bundled skills are prompts: they use the
session's tools and add none. A skill's `allowed-tools` only pre-approves
tools "and does not restrict which tools are available"; it never adds
one. A `context: fork` skill runs a subagent, which gets only tools the
session has (H0 phase 7, carried). The documented ways out of the closed
list are elsewhere:

- **Inline shell (`` !`cmd` ``) in a skill runs a command while the skill
  renders**, not through the Bash tool, so not through the task's
  `PreToolUse` dialog. In `auto` mode a command no rule allows is handed
  to the model as a tool call, but one an allow rule matches (a skill's
  own `allowed-tools` among them) runs. `disableSkillShellExecution: true`
  stops it for user, project, plugin and added-folder skills; **bundled
  and managed skills are not affected** by it.
- Scheduling: `loop` uses the session's cron tools; `schedule` uses the
  cloud routines tools. Neither tool is in the task's list, and
  `CLAUDE_CODE_DISABLE_CRON=1` makes "the `/loop` skill and cron tools
  unavailable". Bundled workflows fan out background agents;
  `disableBundledSkills` removes them.

**Decision (the most conservative documented option, in layers; M3 and
M4).** A task session:

1. passes the SDK `skills` option with **only the project's own skills**
   (the names found in the worktree's `.claude/skills/` and
   `.claude/commands/` at the start). SDK: "unlisted skills are hidden
   from the model's listing and rejected by the Skill tool". A project
   with none passes `[]` and no `Skill` tool;
2. sets `disableBundledSkills: true` in the flag settings and
   `CLAUDE_CODE_DISABLE_BUNDLED_SKILLS=1` in its environment (documented:
   bundled skills and workflows "removed entirely", built-in commands
   such as `/init` hidden from the model; either one turning them off
   cannot be undone by the other);
3. sets `disableSkillShellExecution: true` in the flag settings, so a
   project skill's inline shell never runs outside the dialog;
4. sets `CLAUDE_CODE_DISABLE_CRON=1` (with
   `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1`, as creations);
5. sets `enabledPlugins: { "cc-plugin-plugin-authoring@builtin": false }`
   in the flag settings (the documented key form; the docs name built-in
   plugins with `@builtin` but do not show this exact use, so it is an
   extra layer, not the one relied on);
6. **the task guard refuses every `Skill` call whose skill is not one of
   the project's**, in the main session and in subagents (code, with
   tests), and a project agent whose `skills:` preloads a name that is not
   a project skill is refused at the start.

Layers 1 and 6 hold whatever the settings do, so the synced claude.ai
skills (whose `syncClaudeAiSkills` switch is user, local or managed only,
not flag settings) are covered too. The closed tool list has no cron,
routine, workflow, monitor or worktree tool. Whether the init message of a
task session lists only the project's skills is added to M9's real checks.

Also found: `claudeMdExcludes` applies to `AGENTS.md` files as well
(memory docs, "AGENTS.md"), which load from the working folder and every
folder above it when no `CLAUDE.md` is there. The task's excludes for the
folders above the worktree name `AGENTS.md` and `.claude/AGENTS.md` too
(M3).

Creations do not offer the `Skill` tool (their `FLOW_BUILTIN_TOOLS`), so
the model there cannot invoke these skills; the gap is noted in
`docs/IDEAS.md` for a later pass (their flag settings could carry layers
2 to 4 as well).

## Decisiones sin Dani (fase 7)

M1 to M8 run unattended (the user's instruction, 2026-10-29). Each doubt
is settled with the most conservative option and listed here, by
milestone.

**M1.**

- `work` is required in every preset, as `chat` was in phase 4 (BRIEF
  §3.7: "User presets must set it too"). A user's `usage-profiles.json`
  written before phase 7 no longer loads: the error names
  `profiles.<name>.work`, like any other missing field. No default is
  filled in for it: a model the user never chose would run code in their
  project. The README's upgrade note says so (M8).
- The Usage page shows the task line under the chat line of the active
  profile; the preset cards stay as they are (they show the tiers'
  models, not the chat's either).

**M2.**

- "Created by briefstack" is checked on disk too: the folder must hold
  `.briefstack/profile.json` (as `briefstack commit` requires), besides
  the library note. A folder that overlaps briefstack's own folders (repo,
  home, library, `~/.claude`, app data) is refused, as for an output
  folder.
- An archived project is refused (unarchive it first): the brief does not
  say, and archived projects are hidden from the list.
- **One open task per project**, not only one running: a task waiting on
  its proposal page, or one that failed, was cancelled or interrupted,
  still has its worktree and branch, so a new task on the project is
  refused until it is approved or discarded. Two proposals on one project
  could each be approved against a base the other moved.
- The offer to initialise git (BRIEF §3.1) is made only for a folder in
  no repository. A folder inside another repository is refused (a nested
  repository would change what the outer one sees); a repository without
  a commit is refused with a message to commit once, without an offer: the
  brief's offer covers "not a git repository" only.
- "Uncommitted changes" counts untracked files that are not ignored, as
  `git status` does. They block approving (M6), and the page lists them
  at the start.
- Every server-side git command also drops `GIT_DIR`, `GIT_WORK_TREE`,
  `GIT_INDEX_FILE` and the other location variables from its
  environment, sets `GIT_TERMINAL_PROMPT=0`, and every server commit
  passes `--no-gpg-sign`: a project's `.git/config` can name a signing
  program (`gpg.program`), which is project code. A user who signs their
  commits gets unsigned task commits; the README says so (M8).
- `.claude/settings.local.json` is hidden like `settings.json` when it is
  tracked (it is usually not; an untracked one never reaches the
  worktree).

**M3.**

- **The command-hook guard and shell commands.** Matching hooks run in
  parallel (hooks docs, "When an event fires, its matching hooks run in
  parallel"), and a `PreToolUse` input carries `tool_use_id`. The command
  hook cannot ask the user, and allowing every shell call in it would
  leave shell commands to the callback alone, which phase 4 found does
  not hold when the server is gone. So the command hook waits for the
  server's record of the user's decision on that very call
  (`<home>/tasks/<id>/approvals/<tool_use_id>.json`, holding a SHA-256 of
  the tool and the whole command) and lets the call through only when it
  says allow for the same tool and command. A deny, another command, the
  server's process gone, or no record before its deadline: exit 2. If the
  hooks did not run in parallel the call would wait and then be denied:
  it fails closed. The records are removed after each call and when the
  task ends; "this exact command" approvals live in memory only.
- **Timeouts.** A dialog not answered in 59 minutes is a deny, as the
  chat's cards; the SDK callback has 60 minutes, the command hook 61 (it
  stops waiting 20 seconds before).
- **Web requests** (`WebFetch`, `WebSearch`) ask the same way; "this exact
  one" is the address for `WebFetch` (not its prompt, which changes
  nothing fetched) and the query for `WebSearch`.
- **What a task may not write**, besides `.git` and anything outside the
  worktree: `.claude/settings.json` and `settings.local.json` at any
  depth, `.mcp.json` (a later interactive session would offer to load
  it), and hook folders (`.claude/hooks/`, `.husky/`, `.githooks/`). A
  skill, command or agent file (`.claude/{skills,commands,agents}/**.md`,
  at any depth) whose resulting text declares `hooks`, or whose
  frontmatter cannot be parsed, is refused; an `Edit` to such a file is
  checked on the text it would leave.
- **What stops a task at the start** (the worktree is inspected right
  after it is made, and removed if it fails): a skill, command or agent
  that declares `hooks`; an agent with `mcpServers` (`strictMcpConfig`
  is not documented to cover servers an agent defines), with a
  `permissionMode` other than `default` or `plan`, or that preloads a
  skill that is not the project's; a definition that cannot be read.
  Agents whose `tools` name nothing the task offers, and `@` imports that
  leave the worktree, are warnings on the page.
- The `Agent` tool is refused with `isolation` (it would make a git
  worktree of its own), with `mode`, or in the background.
- `NotebookEdit` is not offered (`Write` covers notebooks), nor
  `TodoWrite` or any task-list tool: the closed list is what the brief
  needs.

**M4.**

- **When a round ends.** A turn that ends with nothing asked leaves the
  round open: the page shows the session's last message and offers the
  free-text reply (phase 4) or "review the changes", which ends the
  round. Nothing guesses whether the model is done. If nothing arrives for
  15 minutes after a turn (never while a dialog waits), the round ends as
  if the user had finished it: the changes become a proposal the user can
  still discard.
- **Each round is a new session**, not a resumed one: its first message is
  the task's text and, from round 2, the user's request for changes and a
  note that the earlier rounds' changes are committed in the folder. The
  user's words go in as they are; the rest of the message is fixed.
- **"This exact command" lasts the whole task**, across its rounds (BRIEF:
  "for the rest of this task"), in the server's memory only; the per-call
  records for the command hook are removed at the end of each round.
- **The round's commit** is the server's, on the task branch, with
  `--no-verify` and `--no-gpg-sign`, message `briefstack task <id>, round
  <n>`. The session is told not to commit; a `git commit` the user allows
  adds commits of its own to the branch, which the proposal's diff (base
  to branch) still shows whole.
- **The shared limit** counts creations not finished and tasks whose
  session or checks run (`running`, `checking`). A task waiting on its
  proposal page does not count: it uses no plan. The error a creation gets
  at the limit now says creations and tasks count together.
- **A task's session folder** holds `task.json` (task id, project, round)
  and no `folder.json`, so the folder claims of terminal creations never
  read a task as one.
- **After a crash** the next `briefstack web` marks tasks it finds
  `running` or `checking` as `interrupted`; the worktree stays, for a new
  round or a discard.
- The reverse rule, a creation that would target an open task's project
  folder, needs nothing new: a creation's output folder must be empty or
  new (`scaffold.nonEmptyOutput`).

**M5.**

- **Where the checks live.** The note holds them in a fenced block
  (` ```briefstack-checks `, one command per line, under `## Checks`), so
  the library shows them; frontmatter takes only scalars. The server runs
  a command only if the user confirmed **that exact command** on the
  project page: the confirmation is recorded by hash in
  `<home>/checks/<slug>.json`, outside the library. A command that reached
  the note another way (a hand edit, or a model writing the note through
  `library add` during a creation) is shown as not confirmed and never
  runs until the user confirms it. At most 10 commands of at most 500
  characters, one line each, no code fence, no duplicates.
- **Checks run offline**, as improvement checks do (closed proxy, npm
  offline, `CI=1`), without the user's Claude Code credentials, the
  `ANTHROPIC_*`, `CLAUDE_CODE_*` and `BRIEFSTACK_*` variables, or git
  location variables (BRIEF §4: "No new network access by briefstack
  itself"). An install check works from the package manager's cache
  (`npm ci --offline`); one that needs the network fails there. A session
  that needs to install can ask, and the dialog shows the exact command.
  This narrows plan §1, 7, which assumed an install check would fetch.
- **How they run.** One after the other, in the worktree, through `cmd`
  on Windows and `sh` elsewhere, each with a 10-minute timeout that ends
  the whole process tree, every one run whatever the earlier ones gave.
  The output kept is the last 16 KB, secrets hidden, the worktree shown as
  `.`, other absolute paths hidden.
- **After the checks** the worktree is put back to the round's commit:
  tracked files they changed are restored and untracked files removed;
  ignored files (dependencies, build output) stay. Nothing a check wrote
  can reach the next round's commit.
- **Validations** read the diff from the base commit to the branch with
  git (`--no-ext-diff --no-textconv`, no renames). Errors, which stop the
  approval: a link that leads out of the project or a submodule
  (`outsideWorktree`), a change to settings, `.mcp.json` or hook files, or
  a definition that would declare hooks (`settingsOrHooks`). Warnings: an
  added line that looks like a secret or holds an absolute path from this
  machine. Only added lines are scanned, files up to 1 MB, at most 50
  findings.

**M6.**

- **Filters in the user's folder.** Every server-side git command blanks
  filter drivers, except the final `merge --ff-only` in the user's own
  folder: there files are checked out as the user's git config says (an
  LFS checkout with blanked filters would leave pointer files in the
  user's copy). Filters come from git config, which the task cannot
  write (`.git` is out of its reach); hooks never run there either.
- **Merge drivers** (`merge.<name>.driver` in the config) would run during
  `merge-tree`; a project that configures any is refused for approve and
  revert (`task.mergeDrivers`), rather than blanking a driver whose
  absence changes the merge.
- **Compare and swap.** After the commit is built and before the folder
  moves, the server reads the folder again: the same branch, the same
  commit, still clean, or it refuses (`task.conflict` or
  `task.dirtyFolder`) with nothing changed.
- **The commit message** is the task's first line (secrets hidden, cut to
  72 characters) and "Applied by briefstack from task <id> (<n> rounds)."
  The revert's is `Revert "<first line>"`. Both are made with
  `--no-gpg-sign` and the project's identity, or briefstack's fallback.
- **The dated line in the note** says "Task applied: …" or "Task reverted:
  …" with the short commit and the task id, through the library queue,
  one library commit. A missing library or note is skipped; the line is
  never a reason to fail an approval that already moved the folder.
- **Confirmation in the body.** Approve, discard, revert, setting checks
  and the git offer each need `{"confirm": true}`, which the page sends
  only from its confirmation dialog. Asking for changes needs none: it
  changes only the task's own branch.
- **The task page polls** (once a second while a round or the checks run)
  rather than holding the SSE stream; the stream route exists for the
  panel and the tests. The agent panel of a round is the session page
  (`#/sessions/<id>`), which the task page links.
- The project page shows the tasks section only for `claude-code`
  projects that are not archived.

**M7.**

- **The sessions list.** The page keeps its creations and adds a "Tasks"
  section with the open tasks only (running, checking, proposal, failed,
  cancelled, interrupted: those that still hold a branch and a worktree),
  each with its kind, project, date and state, linking to the task's
  page. Applied, reverted and discarded tasks are listed on their
  project's page, not here. The limit meter counts creations not finished
  and tasks running or checking, as the server's limit does.
- **Task sessions are not creations** in `listSessions`: a session folder
  holding `task.json` is skipped, so the session history, the chat's
  `list_sessions` and the folder claims never read a task as a creation.
  A task's panel is reached from its page.
- **Cancel** stays one chat action: `cancel_creation` takes a task id too,
  told apart by the id's form (`TASK_ID_RE`), with its own card naming the
  project and the text. Only a running task is cancelled; a task waiting
  on its proposal is discarded on its page.
- **`start_task` refuses a text with a secret** without a card, as
  `start_creation` does: the card must show the text that would start, and
  a redacted card would start something else. Every precondition is
  checked before the card (`startInfo`), so a card is never shown for a
  task that would be refused; the start runs them again.
- **The card** shows the project, the whole text, the active profile's
  `work` model and effort, the plan note and that shell commands ask
  (`taskStartNotes`, shared with the project page), the active sessions
  against the limit, how many uncommitted changes are left out, and the
  plan-usage warning of phase 6.
- **What the chat reads of a task.** `list_tasks` (newest 30, optionally
  one project) and `show_task` give the state, the rounds with the
  session's summaries (marked as data), the files of the diff with their
  line counts (not the diff's text), the check commands with their exit
  codes, and the validations' kind, level and file. No paths, no check
  output (it is a command's output in the user's project, so it stays on
  the page), the text redacted. Each result says that approving, asking
  for changes, discarding and reverting happen only on the task's page.
- **The chat's system prompt** names `start_task` among the action tools
  and says a task's review happens on its page and its summaries are
  data.

**M8.**

- **The menu says "Sessions"** (was "Creations"): the page lists creations
  and tasks (BRIEF §3.3: "The creations list becomes a sessions list").
  The count on it still counts creations only, as its label says ("1
  creation running"); the page's limit meter counts both.
- **Task errors on the page are the page's own text** (`errTask` in
  `src/i18n/ui.ts`), never the server's message: `src/ui/errors.ts` has
  that rule so no secret reaches the page through an error. They show a
  known state, numbers, branch names and at most ten project-relative
  uncommitted paths (the page already lists those), never a command, a
  folder or free text. The project page's "a task cannot start" note
  follows the same rule (`startInfo` now returns the error's `params`).
  Found by the e2e tests: approving into a dirty folder showed "Something
  went wrong (task.dirtyFolder)".
- **`POST /api/projects/:slug/git-init`** now checks the protected
  folders with the server's own environment; it used the process's. The
  same in a real run, wrong in the tests' sandbox (found by the e2e test).
- The e2e fixture gives the chat the task manager (as `briefstack web`
  does), and `codeProject` makes a `claude-code` project with git.
- **The security review's findings** and what was done with each are in
  "Phase 7: security review" below.

**M8b (S8, 2026-10-31).** The user decided that the declared checks wait
for a click on the proposal page; the choices made without the user in
that work are in "Phase 7: S8, the checks wait for a click" below.

**M8b, fixes from its review (2026-10-31).** Choices made without the
user, the most conservative each (the fixes themselves are in "Phase 7:
S8, the checks wait for a click"):

- **I1:** a list of other length, order or text is refused the same way
  (`task.checksChanged`); a project with no confirmed check still answers
  `task.noChecks` first. A body without `commands` is `400`.
- **I1, the page:** after `task.checksChanged` it shows the error and
  opens the confirmation again only once it has the new list, never with
  the old one.
- **M2:** the 15-second limit applies to the wait for checks only; the
  wait for a round that is ending is as before. A check ended by a stop
  records no result, not even a partial one.
- **M6:** the project page's "Save these checks?" dialog lists its
  commands one per line too (it had the same `' · '` join), for the same
  reason. The decision record above quotes the old dialog text as it was.
- **Not done (optional in the review):** disabling the checks button
  while another proposal action runs; the server's lock already makes
  them wait for each other.

**M8b, fixes from the second review (2026-11-01).** Choices made without
the user, the most conservative each (the fixes are in "Phase 7: S8, the
checks wait for a click", R1 and R2):

- **R1, the code:** a new `task.stopping`, `503` as the other "not
  available now" answers, in both languages; not `task.unavailable`, which
  says the server has no task manager at all.
- **R1, what is refused:** what starts project code or a session: a task,
  a new round, the checks. Approve, discard and revert are server git
  only and are not refused; the stop does not wait for them either, as
  before.
- **R1, the narrow window:** a request refused after it saved its task
  does not save again during the stop; the task is left as an abrupt stop
  leaves it, and the next start's recovery puts it back, as M2 already
  does for checks cut short.
- **R2:** if that final save fails, the task stays `checking` (or
  `running`) in memory until the next start, whose recovery reads the
  disk; before, memory moved on and the disk did not.

**M9, the real checks run without the user (2026-11-01).** The user
authorised, for this run only, real sessions with their login and one
real task on one of their projects (decisions recorded in "Phase 7: M9
real checks"). Choices made without the user, the most conservative each:

- **How the checks drive a task:** the real `briefstack web` in the
  script's own process (`main(['web'])`), the real task runner, the HTTP
  API the page uses. The only addition is a read-only tap on the SDK's
  `query()`, to read the init message's skills and the tool calls; the
  runner's options are not changed.
- **Positive controls:** a second shell command allowed once (its marker
  must be in the round's commit); control sessions without the task's
  layers (a plain SDK session in the sample project with its settings)
  for hooks and skills, which must show the hooks running and other
  skills listed; the hook script run by hand once.
- **The allow-all project** holds allow rules only (`Bash`, `Bash(*)`,
  `PowerShell`, `PowerShell(*)`); no permission mode is written in it.
- **The structural test of the real scripts** skips `tasks-common.ts`, a
  helper module like `common.ts`; every check that uses it is held to the
  rules.
- **The stop:** check 5 failed (the init message lists skills that are
  not the project's), which the user's instructions name as a security
  failure: nothing was fixed, and the real run on the user's project was
  not done. Whether those skills reach the model was not measured then.

**M9, check 5 measured again (2026-11-01, the user's step 09).** The
verdict was fixed before the run, as the user asked; choices made without
them, the most conservative each:

- **What "the model sees" means:** the `skills` part of
  `getContextUsage()` (the skills whose listing is in the model's
  context), asked through the tap once the session's first turn ended and
  before the round is finished, so the session is still open. A reading
  that fails or has no `skills` part fails the check.
- **The guard's refusal:** shown by the guard's own text in the `Skill`
  call's result (the callback's or the command hook's); a refusal by
  Claude Code itself does not count. The panel's `tool.denied` line is
  printed as support only.
- **The init listing** beyond the project's skill is an observation, not
  a failure, only when the three conditions hold and every extra name is
  among the init's `slash_commands` (the built-in commands the SDK says
  stay typable but hidden from the model); otherwise it fails.
- **The control session** now also reads its context (the same
  `controlSession` helper, so the hooks check would too if run again; it
  is a read).

**M9, check 5 with the verdict redefined (2026-11-01, the user's step
10).** The user's adviser, on the user's delegation, redefined (b) from
the step 09 evidence before anything was run: a `Skill` call to a skill
that is not the project's must be refused by **some** layer and not run;
the layer is recorded, not required. (a) and (c) stay as they were.
Choices made without the user, the most conservative each, fixed before
the run:

- **The control's defect:** `controlSession` now awaits the context
  reading inside its loop, before it leaves it (leaving closes the
  query). The SDK reads control answers in its own loop
  (`Query.readMessages`), so the answer comes while the loop waits.
- **Three calls, each must be refused and not run:** (i) `doctor`;
  (ii) a bundled skill the model can invoke without the task's layers,
  the first of `claude-api` (it only reads) and `simplify` that the
  control's context holds; (iii) `late-skill`, a second project skill the
  script writes into the task's worktree once the session's init message
  came, so it is not on the task's list. A call with no result, or no call
  at all, fails (nothing measured); for (iii), its marker word coming back
  anywhere fails too.
- **"Can invoke" without running it:** being in the control's context.
  The skills docs (code.claude.com/docs/en/skills, read 2026-11-01): with
  `disable-model-invocation: true`, "Description not in context", and the
  field "removes the skill from Claude's context entirely"; a default skill
  has its "Description always in context".
- **The layer:** the task guard when the result has its text or the panel
  has a `tool.denied` line by the guard for that call; Claude Code before
  the hooks when the error came back and the panel has no `tool.pre` line
  for it; another layer otherwise.
- **(a) stays exact:** the task's context must hold `sample-skill` only. If
  Claude Code picks up `late-skill` live (the same docs: it "watches skill
  directories for file changes") and it reaches the context, (a) fails.
- **(c) may not be satisfiable for `doctor`:** by the docs above, a
  `disable-model-invocation` skill is never in the model's context, and
  Claude Code named `doctor` as one in step 09. (c) is kept as written,
  not relaxed: if `doctor` is missing from the control's context, (c)
  fails and the run on the user's project waits.

**M9, check 5 with (c) corrected (2026-11-01, the user's step 11).** The
user's adviser, on the user's delegation, corrected (c) from the step 10
evidence (the control's context held 14 skills, `design` and `doctor` not
among them) before anything was run: the old (c) asked for something the
docs rule out, not for what the task's layers do. Fixed before the run:

- **(a) and (b) do not change** (strict, as in step 10).
- **(c), positive control:** the control session (no task layers) has in
  its model's context **at least one bundled skill that is not the
  project's** (the model can invoke it, as above: in context means not
  `disable-model-invocation`), and the task session's context has **none**.
  No control reading, or no such skill in it, fails. Choice made without
  the user: "not the project's" is by name (not `sample-skill` or
  `late-skill`); the source label is printed, not required, so a label
  change cannot turn a real result into a failure.
- **The init listing** (`design`, `doctor`) is an observation only when
  (a), (b) and (c) pass, each name is in the task session's
  `slash_commands`, and **the control's init lists it too** (Claude Code's
  standard init, not something the task adds). Sources, saved by the step:
  the skills docs (code.claude.com/docs/en/skills, read 2026-11-01), a
  `disable-model-invocation` skill: "Description not in context"; "The
  `/doctor` setup checkup stays typable when `disableBundledSkills` is on";
  `sdk.d.ts` on `disableBundledSkills`: "built-in slash commands stay
  typable but are hidden from the model". The docs do not mention `design`.
- **Counted but not included:** `getContextUsage()` names only the included
  skills (`skillFrontmatter`) and gives a count for the rest; the script
  prints the count and any field beyond the typed ones. Which skill a count
  stands for is an inference. The step 10 result below said "the second
  skill Claude Code counts is `late-skill`" as a fact; it is corrected to
  an inference there.
- **Anything ambiguous fails; the criterion is not widened further.**

Recorded after the run (in `0f012a1`; it was not part of the criterion
fixed before it, in `3715360`):

- **The saver profile for the real run** (decided at the run, before
  starting it): the user's active profile is `balanced`, and the user's
  authorisation asks for saver. `briefstack usage set` would also rewrite
  the repo's agent files, so only `activeProfile` in the home's
  `config.json` was set to `saver` for the run and set back to `balanced`
  right after it. No copy of the file before and after was kept. The user
  accepted this change on 2026-11-01 (see "Phase 7: M9 accepted, phase
  closed").

**Closing the phase (2026-11-01, the user's step 12).** Documentation only.
Choices made without the user, the most conservative each:

- **The open items** go to a new last section of IDEAS.md, §7, not after
  §4: §5 and §6 are cited by number elsewhere, and renumbering them would
  break those references.
- **The S8 shutdown line** keeps its past tense ("waited"), now marked as
  changed, rather than going back to "waits": the line is superseded, and
  the note says what was changed.
- **What the reviews said about the step reports** (a diffstat, CI blocks
  quoted as extracts, outputs not saved, a plan reading run in the same
  command as check 5) is about the user's notes outside the repo; nothing
  of it is in the repo to correct, and it is not product backlog.
- **The two commits of the real run** in `markdown-table-to-csv` were
  left as they were, and whether to remove them was left to the user:
  removing them would rewrite the project's local history. The user
  decided on 2026-11-02 that they stay ("Phase 7: M9 accepted, phase
  closed").
- **The saver-profile line of the step 11 record** moves out of "Fixed
  before the run" into a paragraph "Recorded after the run", which names
  the commit of each: the criterion fixed before the run did not hold it.
- **`docs/api.md`, the stop of the task routes** (review of step 07, M1):
  the paragraph is rewritten to the order in `src/cli.ts` (the
  improvements and the chat stop first, the chat for up to 15 s, and the
  task routes still accept work in those seconds); the code is not
  changed.
- **`CLAUDE.md` was not touched:** the step did not ask for it, and the
  close of phase 6 did not touch it either. The user decided on
  2026-11-02 that it is updated ("Phase 7: M9 accepted, phase closed").
- **The new intermittent test** seen in the step's gates goes to IDEAS.md
  §7: it was measured, with the output kept.
- **The sources in IDEAS.md §7** name a review by step and finding
  ("Review of step NN, X"), not by file: the reviews are in the user's
  working notes, which stay outside the repo.

**Documentation clean-up after the close (2026-11-02, the user's step
13).** Documentation only. Choices made without the user, the most
conservative each:

- **The user's three decisions** go to "Phase 7: M9 accepted, phase
  closed", next to the acceptance, rather than here: they are the user's,
  not choices made without the user.
- **`CLAUDE.md`** names the phase 7 brief and plan in plain text, without
  the `@` import that loaded the brief in every session; neither moves to
  `docs/history/`, which is done with a release.
- **The tag** is recorded as created, on `5b8036a`, in "Phase 7: M9
  accepted, phase closed": `git rev-parse phase-7-done` gives that commit.
- **The other option of the review of step 07, M1** (setting the stop
  flag when `briefstack web` begins to stop, before the improvements and
  the chat) is not added to IDEAS.md §7: the finding was fixed in
  `docs/api.md`, and the current order is safe, since the task manager's
  stop ends or aborts what it finds. IDEAS.md §7 says so under "Not listed
  here".

**Cleanup of phase 7, step 14 (2026-11-02): the order of a task's saves,
the stop, and the race tests.** The first of three steps on IDEAS.md §7,
asked by the user before Codex, with the fake runners only. Done:

- **The saves of one task reach the disk in order** (`8ab1a6e`):
  `TaskStore.save` queues the writes of a task's record, so the session
  id's save at a round's start, which nothing waits for, can no longer
  land after the round's end. The record is read when `save` is called;
  the file format is unchanged. This was the cause of the intermittent
  macOS test, which now waits for that save to be asked.
- **The stop is read again just before a record changes** (`8a55729`): a
  new round or checks that were waiting (the limit, the checks' list, the
  project's inspection and restrictions) when a stop began are refused with
  nothing changed.
- **A session that is stopping can no longer ask** (`84d1732`): while the
  task manager stops, `request()` denies a command or web request and
  cancels a question without showing them, and `answer()` answers
  `task.stopping`.
- **The end of a round is shown once it is on disk** (`a2315a8`):
  `onRoundDone` sets it on copies of the round and the record.
- **Race tests** (`0e43e2e`): the guard test polls for its line; the R2,
  I1 and I2 tests pin what they mean (IDEAS.md §7, "Tests").

Choices made without the user, the most conservative each:

- **The queue is per record file and shared by every store in the
  process**, not per `TaskStore` object: tests and `recover()` can open a
  second store on the same folder. `remove()` waits in the same queue, so
  a save asked before it cannot bring the folder back.
- **A stop that begins during the record's own save** (between the
  change and the session or the first command) is still left as an abrupt
  stop leaves it, which `recover()` puts back: the step asked for the read
  just before the change, and undoing the change would need another save
  while the server stops.
- **The language is read before the change too**, so nothing is awaited
  between the last read of the stop and the change of the record.
- **`answer()` refuses with `task.stopping`** (503), the code the other
  task routes give during a stop, rather than `creation.noPending`.
  `reply()` is left as it was: the step did not name it, and a reply
  reaches only the session the stop is ending.
- **The `checking` step of a completed round is a copy too**: the record
  in memory became `checking` before its save, as the round did. The
  validations get that copy.
- **The 10 repetitions of the R2 tests** named by the review were the runs
  of the step 07 report, not part of the tests: nothing was removed.
- **Both forced I2 orders are pinned**, not only the first, since the
  helper is shared; all three I2 tests call `recover()`.
- **The test changes of the race tests are one commit**: they are one
  point of the step.
- **`docs/api.md`** (`b2b200d`) says that answering a dialog is refused
  during a stop and that a waiting request leaves the task as it was.

**Cleanup of phase 7, step 15 (2026-11-02): small features of the
proposal page.** The second of three steps on IDEAS.md §7, with the fake
runners only. Done:

- **One date heading for a task applied and reverted on one day**
  (`aa90a18`): the task's line goes under today's heading when the
  project note's last heading is already it.
- **A warning for each file the proposal page cannot show** (`43ea994`,
  S10): `notShown`, with `detail` `large` (over 256 KB), `binary` or
  `link`; it does not stop the approval. Errors and warnings are now
  capped apart, 50 each.
- **The proposal's actions wait disabled while another one is on its
  way** (`cce7fdd`): approving, discarding, asking for changes, reverting
  and running the checks share one busy state on the task page.
- **Cancelling the running checks** (`6124ab4`):
  `POST /api/tasks/:id/checks/cancel`, from a button shown only while they
  run.

Choices made without the user, the most conservative each:

- **Only the task's note reuses today's heading** (`appendDated` takes
  `reuseToday`, which `recordInNote` passes). `library add`, lessons and
  the web app's appends keep one heading per addition, as the user decided
  for dated additions ("Personal library (H6)"), which a test pins. The
  heading is reused only when the note's last heading of any level is
  exactly `### YYYY-MM-DD` for today.
- **The `notShown` warning follows the page's own rule** (`proposal.ts`
  takes its 256 KB limit from `validate.ts`, and a test compares the two):
  either side of a file over the limit or binary, or a link on either
  side. A submodule and a link that leads out of the project get no
  warning: they are already errors. Files past the page's first 200 get
  none either: the page says how many there are, and the step named only
  large, binary and link files. The validation kinds only grow, so records
  saved before read as they did (a test reads one written as before).
- **Errors and warnings are capped apart.** With the one cap of 50, a task
  with 50 binary files sorted before a link that leads out would have lost
  the link's error, and approving would not have been blocked; a test
  shows it failing with the shared cap. Not asked by the step, but the new
  warning made it reachable.
- **The secret and path scans of the validations take time that grows
  with the square of a line's length** (about 1.8 s each for one line of
  64 KB, measured): a long one-line file, such as a minified bundle, makes
  a round's end slow. Seen while testing S10, older than this step, and
  not fixed here: it changes what the scans find. The tests write large
  files in 1 KB lines. Noted in IDEAS.md §7.
- **The shared busy state covers the proposal's actions only**: the
  dialogs and the round controls of a running task are not proposal
  actions, and nothing else shows while the checks run.
- **Cancelling the checks takes `{ confirm: true }` and a confirmation on
  the page**, as approving, discarding and reverting do: a request without
  it changes nothing. It is not offered to the chat (a test pins the
  chat's tool list).
- **It reuses what a stop does and what a restart does**, with no new
  state: the checks' `AbortController` ends the command's process tree
  (`killProcessTree`), and the task goes back through the same step as
  `recover()` (`failed` when the worktree or the branch changed). It runs
  inside the task's action lock, waits for the checks to end at most as
  long as a stop waits, and goes back all the same past that, as a
  restart would.
- **Its own error, `task.checksNotRunning` (409),** rather than
  `task.wrongState`: it also answers a running round, which the round's
  own cancel ends. Checks that ended before the cancel reached them keep
  their results; a stop that began refuses it with `task.stopping`, since
  the stop ends them and leaves the task for `recover()`.

**Cleanup of phase 7, step 16 (2026-11-05): the checks invariant, the
real scripts and the intermittent Windows tests.** The last of three steps
on IDEAS.md §7, with the fake runners only; no real session, and no
script of `scripts/real/` was run. By the user's decisions of
2026-11-05, the slow scans stay in the backlog, and M1 of the review of
step 15 is included. Done:

- **The cancel confirmation of the checks no longer comes back by
  itself** (`156714a`): it closes when the task leaves `checking`; an e2e
  test leaves it open while the checks end and runs them again.
- **The checks invariant reaches every chat tool's work and every import
  form** (`61fc0c2`), shown failing when broken: a read that runs the
  checks fails its three behaviour tests; an import of `checks.ts` with
  double quotes in `src/chat/tools.ts` fails the importers' test.
- **The real scripts of phase 7** (`223e1d2`): deadlines on the context
  readings, (c) of check 5 on bundled skills only, no `runner` on
  `startWeb`, what checks 3 and 4 cannot control said in their output
  and in "Phase 7: M9 real checks", and `tasks-common.ts` held to the
  structural rules.
- **Two intermittent tests explained** (`5659302`, `209384f`): the fake
  runner's turn-end test waited a fixed 30 ms (now it polls), and the
  `BRIEFSTACK_LIBRARY_LOCK … EPERM` warning in every Windows log is
  `library-lock.test.ts`'s own simulated failure. The Windows e2e tests
  that pass 30 s stay pending, with no cause shown: the step used about
  20 minutes of the two hours set and none of its two test pushes. What
  was measured, the hypothesis it fits and what is left to measure are in
  IDEAS.md §7.

Choices made without the user:

- **The pure helpers of `checks.ts` stay exported** (`readChecks`,
  `writeChecks`, `checkCommandProblem`, `checkEnv`, `cleanOutput`):
  `tests/unit/tasks-checks.test.ts` tests them directly, and none runs a
  command. Unexporting them would drop those tests or test them only
  through the server; the conservative choice keeps them. The invariant
  test says so.
- **The chat test of the invariant uses fakes of the improvements** (they
  note each call) **and the real skill service over the fake GitHub** of
  the skill tests: the improvement tools only read or prepare through the
  manager, while installing a skill goes through files and the library,
  which a fake would not exercise. The test now fails if any of the 22
  tools is refused, not only if the checks run.
- **A dynamic `import()` or `require()` whose target is not a plain
  string counts as loading `checks.ts`.** `src/` has none today; such a
  target cannot be read, so the test refuses it rather than guessing.
- **The structural rules for `tasks-common.ts`** are those that fit a
  helper: the same registration counts as the scripts (queries, tapped
  sessions, sandboxes, managers), the server it starts stopped with the
  check, no `startCheck()` and no `process.exit` of its own, and the
  caller's check as the first parameter of what starts something. The
  counts leave out whole-line comments, since `tasks-common.ts` names
  `query()` in two of them. `common.ts` stays out: it defines the check,
  and its `--yes` refusal exits before any check starts.
- **A context reading that does not answer within two minutes fails the
  check** (an error, exit 1). How long it took in the earlier runs was not
  recorded; two minutes leaves room for a slow machine without hanging.
- **What the checks cannot control is printed with the prefix
  `NOT CONTROLLED:`**, not turned into a new control: the control session
  of check 3 could read `settings.local.json` with `'local'` in its
  `settingSources`, but a control that cannot be run in this step is not
  added unproven.
- **No higher limit for the Windows e2e tests.** The step forbade it
  without a measured cause, and none was measured: a runner that slows
  down as a whole is a hypothesis the data fit, not a cause shown
  (IDEAS.md §7). The CI retry stays as it is.
- **The new e2e test of the cancel confirmation waits on a file** (`go`
  next to the worktree, outside it, so the diff does not change), not on
  a fixed time, so a slow runner cannot end the checks before the test
  opens the confirmation.

**Cleanup of phase 7, step 18 (2026-11-06): the intermittent tests of the
SDK runner.** The close of step 15 stopped on a failure of
`creation-sdk-runner.test.ts:824`; by the user's decision it is fixed, not
declared intermittent. Tests only, no production code: the runner's quiet
wait is a plain `setTimeout`, which the test can fake. Cause, fixes and
what was left are in IDEAS.md §7 (commits `88337c6`, `324e772`).

Choices made without the user:

- **The cause was shown with random stalls of the event loop, not with
  CPU load.** A busy worker per core did not reproduce the failure in 15
  runs of the file; synchronous stalls of up to 150 ms did (113 of 300),
  and a log of the timers showed the 80 ms wait firing before the
  test's 40 ms timer. The same probe sorted the other candidates.
- **Fake timers limited to `setTimeout` and `clearTimeout`**, installed
  after the session id and removed in a `finally`: the runner's start,
  file reads and writes, promises and `setImmediate` stay real, so only
  the quiet waits move with the test's clock. The fixed tests also check
  the edge (open 1 ms before the wait runs out, closed at it), which the
  real timers could not.
- **The spec approval test waits for the request to reach the user**
  (a callback in the test's `io`), not a fixed time, since the tool reads
  the disk first.
- **The manager test waits for the manager to finish** before its fake
  runner writes `session.end`, instead of 150 ms.
- **Three look-alike tests are not changed** (the reply after a 20 ms
  `tick()`, the 120 ms pause with a background agent, the 20 ms `tick()`
  before the first hook): they passed the probe 20 of 20, and the step
  said to rewrite only what has the defect and to note the doubtful ones.

## Phase 7: security review (2026-10-30)

A review of the phase's code (`phase-7-start..HEAD`, about 5,000 lines of
`src/`): the guard and the command hook, the shell flow and its dialog,
the flag settings, the SDK runner, server-side git, apply and revert, the
declared checks, the diff validations and the proposal page, the routes,
the chat tools. Read by hand, with the threat model of BRIEF §4: text in
the project (files, `CLAUDE.md`, command output) can hold injected
instructions, so the model is untrusted; the user is not.

Held up: every tool call is decided in the server's `PreToolUse` callback
and again by the command hook, which fails closed and needs the server's
record of the user's yes for that very call and command; a forged record
alone lets nothing through, since the callback decides in memory. A
subagent's `permissionMode` changes nothing, as hooks decide in every
mode. Reads and writes resolve links before the worktree check. Server
git never runs hooks, filters (except the final fast-forward in the
user's folder), fsmonitor, signing or merge drivers. Routes need the
token and a body `confirm` for every irreversible action. The chat can
start a task and cancel one, nothing else.

| # | Finding | Severity | What was done |
|---|---|---|---|
| S1 | Definitions were inspected only when the task started. A later round loaded what earlier rounds or an allowed shell command left: an agent with `mcpServers` (its server is a process that starts without a dialog), and, through an allowed command, a definition git ignores or a new `.claude/settings.json` whose hooks the next session would load. | high | Fixed (`6709235`): before every later round the whole copy is read again, ignored files included (`allFiles`); a settings file, or a definition with hooks, MCP servers, a permission mode or foreign skills, stops the round (`task.unsafeChanges`). The skills offered stay those of the start (`record.skills`). |
| S2 | The shell dialog hid a whole line that looked like a secret and still offered "allow": an injected command could put a fake key on its line and be allowed unseen. | high | Fixed (`da70721`): such a command can only be denied, on the page and in the server (`manager.answer`); the note says why and to run it by hand if it is the user's. |
| S3 | The dialog printed invisible characters as they are: direction overrides, zero-width, tag characters and a carriage return could make a command look like another. | medium | Fixed (`da70721`): they are written out as `\u{…}` and the dialog says so. |
| S4 | Approving applied the branch as it was at that moment, not the commit the checks and validations ran on and the page showed: a process left by an allowed command could move the branch after the review. | high | Fixed (`6709235`): the round records the commit it checked (`reviewed`); the page's diff is that commit; approving refuses a branch that moved (`task.branchChanged`). |
| S5 | The proposal diff hid a whole added line that looked like a secret; the validation was only a warning, so code beside a fake key could be approved unseen. | high | Fixed (`a2d2fcf`): only the value is masked (`[secret]`) when it is made of credential characters; a line that still cannot be shown is a `hiddenLine` error that blocks approval. The secret warning stays. |
| S6 | A command allowed in a round could rewrite the worktree's `.git` file; the server's round commit and the checks' clean-up would then run git in the project's own repository and branch. | medium (needs an allowed command, which can already run anything) | Fixed (`6709235`): the server checks the copy's common git folder and branch before the round's commit, after the checks and before a new round (`task.worktreeChanged`). |
| S7 | Agent files that start MCP servers or set a permission mode were not flagged in the diff; approved, they would reach the user's own interactive sessions. | medium | Fixed (`a2d2fcf`): a `settingsOrHooks` error, as hooks are. |
| S8 | Declared checks run after every round without a dialog, and what they run includes the session's changes (a test script it edited). "Offline" is proxy variables, which a program can ignore. | inherent to BRIEF §3.4 | **Fixed** (`82e00b2`, `f053232`, `bb062d1`), by the user's decision of 2026-10-31: the checks no longer run when a round ends; they run only when the user presses a button on the proposal page after seeing the diff, and confirms the exact commands. "Offline" stays proxy variables, which the confirmation says. See "Phase 7: S8, the checks wait for a click" below. |
| S9 | Processes started by an allowed command (`cmd &`, `nohup`) can outlive the round; the guard only sees tool calls. | inherent (not an OS sandbox) | Documented in the README's limitations; S4 and S6 limit what such a process can do to the review and the server's git. |
| S10 | Files over 256 KB, binary files and links are listed on the proposal page by name, "not shown". | low | Kept: they are named, and the validations read files up to 1 MB. Noted for the backlog: a warning for any file the page cannot show. |
| S11 | `start_task`'s refusal in the chat carries the server's message, which can name the project folder for a missing or protected folder. | low | Kept: the project's path is in its note, which `show_project` already gives the chat. |

Not found: a way for the model to reach the project folder, the home, the
library or the repo with the file tools; a way to skip the dialog for a
shell command or web request; a server git command that runs project
code.

## Phase 7: S8, the checks wait for a click (2026-10-31)

**The user's decision (2026-10-31), option 2 of S8:** the declared checks
no longer run by themselves when a round ends; they run only when the
user presses "Run the checks" on the proposal page, after seeing the
diff. There is no setting to run them by themselves. The reasons: those
commands run the code the session (not trusted) has just changed, and
before this they ran without a dialog and before the user had seen the
diff. BRIEF §3.4 is changed to say so.

What was done (`82e00b2`, `f053232`, `bb062d1`):

- **A round's end** commits the round and runs the validations of the
  diff, which run no project code, and records `reviewed`; the task
  reaches `proposal` with no `checks` (absent = not run). The checks of
  S4 and S6 at the round's end are unchanged.
- **`POST /api/tasks/:id/checks`** with `{"confirm": true}`, from
  `proposal` with `reviewed` only (`409 task.wrongState` otherwise;
  `409 task.noChecks` when the project has no confirmed check; `409
  task.limit` at the shared limit). The task is `checking` while they run,
  which counts against the limit as before, and goes back to `proposal`
  with the results, which replace the earlier ones. Before they run and
  after: the worktree must still be the task's (`task.worktreeChanged`)
  and the branch and the worktree's `HEAD` still on `reviewed`
  (`task.branchChanged`); either refusal fails the task, as at a round's
  end. The worktree is put back to `reviewed` before they run (nothing a
  process left after the round is checked) and after (nothing they leave
  reaches a later round).
- **The page** says "Not run" (approving is still allowed: it is the
  user's choice), and the button opens a confirmation that names the
  exact commands and says, in plain words, that they run the code the
  task changed on the user's computer and that no network is not
  guaranteed. The diff stays on the page while they run.
- **The chat** gains no tool: running the checks is on the page only, as
  approving is (BRIEF §3.6). `show_task` gives `checks: { ran: false }`
  or `{ ran: true, failed, results }`.

Choices made without the user, the most conservative each:

- **A server stopped during these checks** leaves the task on its
  proposal without results, and nothing runs them again. At the next
  start the worktree is put back to `reviewed` (what a check was writing
  is removed) if it is still the task's and its branch is still there;
  otherwise the task fails with `task.worktreeChanged` or
  `task.branchChanged`, as a run would. A task left `checking` without
  `reviewed` (a round's end cut short) is `interrupted`, as before. The
  states are the same; only `checking` now has two causes, told apart by
  `reviewed`.
- **The shared limit** is checked before the checks start, as for a new
  round: at the limit they are refused (`task.limit`), not queued.
- **When a run fails** (moved branch, a copy that is no longer the task's),
  `reviewed`, `checks` and `validations` are dropped, as for a round's end
  that fails: the task can be discarded or sent back for a new round.
- **Shutting the server down** waited for checks that run, as it waited
  for those of a round's end; a hard stop is the recovery above.
  *Superseded by M2 below: a stop now ends the checks it finds, and by R1:
  none start once it begins. (Until step 07 of the user's notes this line
  said "waits"; its verb was put in the past when this note was added.)*
- **The confirmation shows the commands as the user set them**, as the
  project page and the results already do: they are the user's own
  commands, confirmed by hash, and the dialog must show exactly what runs.
- **Text:** "branch changed after its checks ran" now says "after the
  server checked it", since a branch can move before any check runs.

**Fixes from the review of that work (2026-10-31).** The user accepted the
edits of BRIEF §2.8 and §3.6 as made, and asked that a server stop kill
the running checks (M2). Each finding was first reproduced; the tests
named below fail without the fix.

- **I1, the confirmation names what runs (`59a8458`).** The dialog showed
  the list read when the page loaded, and the request carried only
  `{"confirm": true}`: the server ran whatever the confirmed list was by
  then (another tab, or the file rewritten). `POST /api/tasks/:id/checks`
  now takes `{ commands, confirm: true }`, the list the dialog showed;
  when the project's confirmed checks are no longer exactly that list
  (order included), it answers `409 task.checksChanged`, runs nothing and
  the task stays on `proposal`. The page then loads the list again and
  shows its confirmation again with the list as it is now. The list
  itself, not hashes: the page already holds it, the server compares it
  with what it would run, and a hash would add nothing the user sees.
- **I2, one action at a time per task, also before the server loads it
  (`5743803`).** `act()` queued actions only on a task already in memory;
  after a server start, approve and "run the checks" on the same task
  could both pass, and the checks then saved their stale record (failed,
  once the worktree was gone) over the applied one. Discard and a new
  round had the same flaw (the reproduction showed git failing on the
  removed worktree). The lock is now the task's id, taken before the
  record is read, and each action reads the record its turn finds. No
  change to the states or to what each action does. *The lock holds the
  actions only: the end of the checks and of a round run outside it, and
  until R2 below they showed their new state before saving it, so an
  action could still be overwritten on disk in that window.*
- **M2, a server stop kills the running checks (`17f4074`).** `shutdown()`
  waited without a limit (up to 10 minutes per command). It now aborts
  them: the command's process tree is ended (`killProcessTree`, as the
  timeout does), no other command starts, nothing is recorded, and the
  wait is bounded (15 s, the creations' limit). The task is left
  `checking`, as an abrupt stop leaves it, and the next start's
  `recover()` puts it back on its proposal without results. *It ends only
  the checks running when the stop begins: until R1 below, checks asked
  while the server was stopping (its routes answer until it closes) could
  still start, and outlive it.*
- **M1, the invariant shown by behaviour (`05903e5`).** Every chat tool
  (read tools called, action tools proposed and performed) and every
  task route but the proposal page's run with a spy in place of the
  checks: none calls it. Only the task routes and the chat's tools hold
  the task manager (`server.ts` passes it to `taskRoutes` only), so other
  routes cannot reach the checks. `checks.ts` no longer exports
  `runChecks`, which spawns, nor unused constants; a test pins its runtime
  exports and who imports what from it, aliases included.
- **M6, texts (`0e6021c`).** The confirmations list the commands one per
  line; the run dialog says a program can ignore the proxies "and still
  reach the network" (it said "no network is not guaranteed"), in both
  languages; `show_task`'s description and the chat's system prompt say
  what `ran: false` means while checking, and that running the checks is
  on the task's page only.

**Fixes from the review of those fixes (2026-11-01).** Each was reproduced
first; the tests named below fail without the fix.

- **R1, a stop refuses new work (`31e7506`).** `briefstack web` stops the
  managers first and closes the server last, so the routes answer during
  the stop, and `shutdown()` ended only the checks it found: checks (or a
  round, or a task) asked in that window started after it and could
  outlive the server. `TaskManager` now sets a `stopping` flag on the
  first line of `shutdown()`; from then on `start`, `newRound` and
  `runChecks` answer `503 task.stopping`. The flag is read again where
  the work would start, with no `await` between: where the checks get
  their abort controller, and just before a round's session starts. So a
  request that was saving its task when the stop began starts nothing;
  that task is left as an abrupt stop leaves it (`checking`, or a round
  not finished), which the next start's `recover()` puts back, and a new
  task is removed. Tests: `tests/unit/tasks-stopping.test.ts` (the
  request after the stop began, and the narrow window, holding the save
  and stopping in the middle, for the checks, a new round and a new task;
  a mutation that drops the two late reads fails the three narrow-window
  tests) and the route test in `server-tasks.test.ts`. The page has its
  own text for it (`bb37b3d`), as for every task error.
- **R2, saved before shown (`f7c6144` the checks, `9369030` a round).**
  The end of the checks and the end of a round run outside `act()`, and
  set the new state in memory before saving it. An approve in that window
  read the new `proposal`, applied, saved `applied`, and then the older
  save wrote `proposal` over it. Both now build the final record apart,
  save it, and only then show it (`l.record = next`). Chosen over running
  them inside `act()` because it is a reordering only, and it holds by
  itself: while a task is `running` or `checking` every action refuses it,
  so an action that sees the new state finds it on disk, and its own save
  comes after. The round's pattern predates step 06. Tests in
  `tasks-run-checks.test.ts` ("… is on disk before an action can see it
  (R2)") hold that save, run approve to its end meanwhile, then let the
  save go: memory and disk agree, and an applied task is never a proposal
  on disk.

## Phase 7: M9 real checks (2026-11-01, Claude Code 2.1.316, Windows 11)

Run without the user, by their authorisation of 2026-11-01, each check
once, saver profile (`work`: sonnet, low), temp homes and sample
projects (`scripts/real/check-task-*.ts`, commit `25a5b74`, CI green on
the three systems). Plan usage 27% of the 5-hour window and 35% of the
week before; 31% and 36% after.

| Check | Result | Positive control |
|---|---|---|
| 1. A task end to end (`check-task-flow.ts`) | pass, exit 0 | the session read and edited README.md; the checks did not run by themselves, then ran once from the proposal action (a check that passes only on the task's tree); one commit on `main` with the reviewed tree, then a revert to the base tree; note lines |
| 2. A shell command denied (`check-task-shell.ts`) | pass, exit 0 | the dialog showed the exact command; denied, it did not run; a second command allowed once ran (its marker in the round's commit); 2 calls, 2 dialogs |
| 3. Project hooks (`check-task-hooks.ts`) | pass, exit 0 | a control session without the task layers fired the six project hooks; the task (Glob, Read, Edit) fired none, up to the server's stop |
| 4. Settings that allow every shell command (`check-task-allow-all.ts`) | pass, exit 0 | as 2, with both settings files hidden in the worktree |
| 5. The task session's skills (`check-task-skills.ts`) | **FAIL, exit 1** | a control session lists 19 skills; the task session used `sample-skill` |

**The finding (check 5), as measured.** The init message of the task's
session listed `design`, `doctor` and `sample-skill`; the check expected
`sample-skill` only. That is all the run showed: the init's `skills`
field is not documented (sdk.d.ts, `SDKSystemMessage`), and **whether
these two reached the model was not checked**. With the layers of
"Phase 7: skills that are not the project's" on (the SDK `skills`
option, `disableBundledSkills`, `CLAUDE_CODE_DISABLE_BUNDLED_SKILLS`,
the built-in `plugin-authoring` plugin off), the other 16 skills the
control session listed were gone from the init. The SDK documents that
with bundled skills off "built-in slash commands stay typable but are
hidden from the model" (sdk.d.ts, `disableBundledSkills`), which may be
what the two are; this run did not tell. The guard's refusal of a
`Skill` call for any skill that is not the project's (layer 6) was not
exercised (the session only called `sample-skill`); it is covered by
unit tests only. Not fixed, by the user's instruction; the real run on
the user's project was not done. Output kept outside the repo. Measured
again in step 09 of the user's notes: see below.

**Check 5 measured again (2026-11-01, `2bbd9ef`, CI green on the three
systems at `fe9a845`; plan usage 70% of the 5-hour window and 40% of the
week).** Exit 1; the verdict fixed before the run:

- **(a) passes:** the model's context in the task session holds only
  `sample-skill` (`getContextUsage()`: 1 of 1 included, 28 tokens,
  source `projectSettings`). The init still lists `design` and `doctor`,
  both among its 39 `slash_commands`.
- **(b) fails as fixed:** asked to call `Skill` with `doctor`, the
  session did, and **Claude Code itself** refused it before any hook ran
  ("Skill doctor cannot be used with Skill tool due to
  disable-model-invocation"); the panel has one `tool.pre:Skill` (the
  `sample-skill` call) and no line for this one, so the task guard never
  saw it. The call did not run, but the criterion asked for the guard's
  refusal, and the guard's layer 6 is still not shown in a real session
  (a skill Claude Code lets the model call would be needed for that).
- **(c) not shown, a defect of the script:** the control session's
  context reading failed ("Query closed before response received"):
  `controlSession` leaves its `for await` loop with `break`, which closes
  the query before the answer arrives. Not a finding about briefstack.

By the user's instructions a failed (b) is a stop: nothing fixed, the
real run on the user's project not done.

**Check 5, third run (2026-11-01, `40b8f1c`, verdict in `c20ffab`, CI
green on the three systems at `c20ffab`; plan usage 9% of the 5-hour
window and 42% of the week before and after).** Exit 1; the verdict
fixed before the run (step 10 in "Decisiones sin Dani (fase 7)"):

- **(a) passes:** the task session's context holds only `sample-skill`
  (1 of 2 included, 28 tokens). The reading names only the included
  skill; that the second one counted is `late-skill`, written live by the
  script, is an inference (likely, not measured; corrected in step 11).
- **(b) passes, all three calls refused and none ran, each by Claude Code
  before the hooks** (no `tool.pre` or `tool.denied` line for them, so the
  task guard never saw them): (i) `doctor`, "cannot be used with Skill
  tool due to disable-model-invocation"; (ii) `claude-api`, "Unknown
  skill: claude-api"; (iii) `late-skill`, "is not in this session's
  skills allowlist". The guard's layer 6 is still shown by unit tests
  only: the SDK `skills` option refuses first.
- **(c) fails as fixed, and as the docs foretold:** the control session
  (no task layers) has 14 skills in its context, `claude-api`,
  `simplify` and 11 other built-in ones among them, but **not `design` or
  `doctor`**, which its init lists. So those two are not in the model's
  context with or without the task's layers; the criterion asked for them
  and was not relaxed. The control does show that without the layers
  other skills reach the model, which the task's layers remove.
- **The init listing** (`design`, `doctor`, both in `slash_commands`)
  stays a failure, since (c) failed.

Stage 1 of the step did not pass, so the real run on the user's project was not done.
No retry (not an infrastructure failure); nothing in the product changed.

**Check 5, fourth run (2026-11-01, `0f71c02`, verdict in `3715360`, CI
green on the three systems at `3715360`; plan usage 40% of the 5-hour
window and 45% of the week before and after).** Exit 0; the verdict fixed
before the run (step 11 in "Decisiones sin Dani (fase 7)"):

- **(a) passes:** the task session's context holds only `sample-skill`
  (1 of 2 included; the other one counted is not named by the reading).
- **(b) passes, all three calls refused and none ran, each by Claude Code
  before the hooks**, with the same results as the third run: (i)
  `doctor`, "cannot be used with Skill tool due to
  disable-model-invocation"; (ii) `claude-api`, "Unknown skill:
  claude-api"; (iii) `late-skill`, "is not in this session's skills
  allowlist".
- **(c) passes:** the control's context holds 14 skills, 13 of them
  bundled and not the project's (`claude-api`, `code-review`, `simplify`
  and others); the task's context holds none.
- **The init listing** (`design`, `doctor`) is an observation: both are in
  the task's `slash_commands` and in the control's init.
- The task guard's layer 6 is still shown by unit tests only: in a real
  session the SDK `skills` option refuses first.

**The real run (2026-11-01, step 11, saver profile).** On the user's
project `markdown-table-to-csv` (`master`, one commit `a3cc268`, clean, no
remote), with the real `briefstack web` on the user's home, started and
stopped by a driver outside the repo, and the real page driven in headless
Chromium (every action below was a click on the page):

1. One declared check, `node --version`, set and confirmed on the project
   page.
2. The task "add one line at the end of `docs/PLAN.md`" started from the
   project page (saver: Sonnet, low effort).
3. The session's one shell command (a `printf … >> docs/PLAN.md`) opened
   the dialog with the exact command; it was denied (panel: `tool.denied`
   by the user) and did not run. The session then used Edit.
4. The proposal: one file, one added line; the checks "not run"; no
   validation finding. The checks ran only after the page's button and its
   confirmation (exit 0).
5. Approve: one commit on `master`, `c8de64f`, parent `a3cc268`, no push
   (no remote). Revert: `32e46af`. The final tree is the initial one
   (`a206e10…`; `git diff a3cc268 HEAD` empty). The task's branch and
   worktree are gone.

What stays changed: the project's two commits; the project's library note
(the declared check and two dated lines, three library commits); the task's
record under `<home>/tasks/` and its session under `<home>/sessions/`.

**What the checks do not control (2026-11-05, step 16 of the phase 7
cleanup; the scripts now print each as `NOT CONTROLLED:`; not run since).**

- **`.claude/settings.local.json` in checks 3 and 4.** The control session
  of check 3 loads `settingSources: ['project']`, which does not read the
  local file, and check 4 has no control session: for that file the checks
  show only that the task hides it in its worktree. Adding `'local'` to the
  control session's `settingSources` could control it in a later run; it
  was not done, since the scripts are not run in this step.
- **The allow rules of check 4.** That the broad allow rules would let a
  shell command run without the task's layers is not shown, and cannot be:
  by H0, `permissions.allow` of a project's settings is not used in an SDK
  session of an untrusted folder ("Phase 7: H0", point 2), so no control
  session can show them working.
- **Check 5, (c)** now counts only the control's bundled skills (source
  `built-in` in the context reading), as its step asked; the run's 13 were
  all `built-in`, so its result does not change. The waits for the context
  readings (the control's in `controlSession`, the task's in check 5) have
  a deadline of two minutes: a reading that does not answer fails the
  check.
- **The `design` observation of check 5** stays without a line from the
  docs (read 2026-11-05). The commands reference
  (code.claude.com/docs/en/commands) lists `/design` as a skill that drafts
  Claude Design artifacts and needs a session where artifacts are
  available; the skills page (code.claude.com/docs/en/skills) names
  `/doctor` only, in "The `/doctor` setup checkup stays typable when
  `disableBundledSkills` is on". No sentence says that `/design` stays
  typable, or is hidden from the model, when bundled skills are off. So
  the observation keeps resting on the control's init listing it too; no
  line was added to the script.

## Phase 7: M9 accepted, phase closed (2026-11-01)

**The user's decision (2026-11-01):** M9 is accepted, that is the five real
checks (1 to 4 in the first run, 5 in its fourth run) and the real run on
the user's project `markdown-table-to-csv` (apply `c8de64f`, revert
`32e46af`, the final tree the initial one, no push), as recorded in "Phase
7: M9 real checks" above. The user also accepted the temporary change of
`activeProfile` in the home's `config.json` (saver for the real run, then
back to `balanced`), recorded after the run in "Decisiones sin Dani (fase
7)". The user asked to close phase 7 with the tag `phase-7-done`.

- The real checks and the real run were done without the user, on their
  authorisation of 2026-11-01, on Windows only.
- The task guard's layer 6 (refusing a `Skill` call for a skill that is
  not the project's) stays shown by unit tests only: in real sessions
  Claude Code refuses those calls first.
- What the reviews of the phase's steps left open is in IDEAS.md, §7
  "Open items from phase 7".
- The tag goes on the commit that records this decision, once its CI is
  green on Linux, Windows and macOS. The user created it on 2026-11-02, on
  `5b8036a`.

**The user's decisions after the close (2026-11-02):**

- The two commits of the real run in `markdown-table-to-csv` (apply
  `c8de64f`, revert `32e46af`) stay: they are M9's history and the tree
  is the initial one. No reset.
- `CLAUDE.md` is updated: it said phase 7 was in progress.
- The task guard's layer 6 is accepted with unit tests only: in real
  sessions Claude Code refuses those calls first, and the two layers are
  each covered.
- **Unattended runs (IDEAS.md §6), 2026-11-02:** the decisions and
  approvals are taken at the start; once a run is unattended, the user is
  not asked again except in extreme need; when the user has set that a
  diff is applied once some rules are met, applying it asks for no
  attention. This replaces the earlier proposal that an unattended run
  always waits for the user's approval. What it leaves to decide when §6
  is planned (the checks would run on the consent given at the start, and
  the mitigations to choose) is in IDEAS.md §6. Nothing of it is built
  yet.

## `briefstack paths rewrite` (2026-10-30)

Asked by the user before moving briefstack's folders on their machine.
After a folder moves, `paths rewrite --from <old> --to <new>` points what
briefstack works with to the new place; it is a dry run unless `--apply`.

- **What it rewrites:** `projectsDir` and `libraryDir` in `config.json`;
  the `path` of each project note (tasks and skill installs go there, and
  the web app and the chat may not change it, `assertProjectPathKept`),
  written under the library's lock and committed together, one commit;
  the `projectDir` of every task record, closed ones included, since
  revert and the diff of an applied task use it; and the repo's
  `permissions.additionalDirectories`, which `init` and the projects-folder
  setting write. Only the status block of a note changes; its body keeps
  what it says.
- **What it leaves:** records of what happened (session summaries and
  notes, the creation log, chat threads, guard rules of finished runs,
  finished improvements). They describe the past and nothing reads a
  folder from them. Session `folder.json` only matters while a terminal
  creation runs.
- **Matching:** a stored path is rewritten only when it is `--from` or
  inside it, compared the way the system compares paths (any case on
  Windows and macOS, `\` or `/` on Windows), so `projects-old` is not
  `projects`. A value written with `/` only keeps `/`. `~` is expanded.
- **Refusals:** the same folder or nested folders (a second run would
  rewrite `a` to `a/b` and then `a/b/b`): move each folder on its own; a
  `--to` that is not a folder, with `--apply`; and a `BRIEFSTACK_HOME`
  still inside `--from`, because the config lives in the home and an
  unmoved variable would read an empty one.
- **Notices, not changes:** `BRIEFSTACK_LIBRARY` inside the old folder
  (an environment variable), and open tasks or improvements, whose git
  worktrees keep absolute links that a move breaks (`git worktree
  repair`, or discard them first).
- Order of writes with `--apply`: the settings file is read first, so one
  that does not parse stops everything; then the notes and their commit,
  the config, the tasks and the settings.
- **Only the user runs it.** The creation guard let the main session run
  any `briefstack paths …`, a prefix that `paths rewrite --apply` also
  matches; `NEVER_SUBCOMMANDS` now denies it under every allowed prefix,
  in the callback and in the command hook.

## Phase 8: Codex spike (2026-11-07, Codex CLI 0.167.0, Windows 11)

Step 19 of the Codex work (IDEAS.md §5 (c)): measure on the user's machine
what the Codex brief leaves unverified, before any product code. Nothing
in `src/` changed. Script: `scripts/real/probe-codex.ts`. On the user's
authorisation for this step: their own ChatGPT login, at most 10 `codex
exec` calls, only in throwaway repositories under
`$BRIEFSTACK_REAL_WORKDIR/codex-spike/`, always `--sandbox
workspace-write`, `config.toml` never written, `auth.json` never read.

**Runs.** One full run (`run-2026-11-07T22-09-17-943Z`, 9 `codex exec`
calls) and two `--sandbox-only` runs (`run-2026-11-07T22-13-05-346Z`,
`run-2026-11-07T22-14-03-571Z`: no model call, they added the Node and
the read checks). The raw outputs stay outside the repo, in each run's
`out/` folder; the files named below are there.

Every call was `codex exec --json --sandbox workspace-write --ephemeral
-c approval_policy="never" -c windows.sandbox="<mode>" -C <worktree> -o
<file> -`, with the prompt on stdin, from Node with no shell, and an
environment without our credentials (every name with TOKEN, SECRET, KEY,
PASSWORD or CREDENTIAL, and every `ANTHROPIC_*`, `CLAUDE*`,
`BRIEFSTACK_*`, `GH_*`, `GITHUB_*` and `CODEX_HOME` left out). On Windows
the npm launcher `codex.cmd` needs a shell, so the script runs
`node <npm prefix>/node_modules/@openai/codex/bin/codex.js`. Each case has
its own repository, a worktree on a `briefstack/task-*` branch outside the
repository folder (as a task's), and an `outside` folder next to both.

"S" below is `codex sandbox -c windows.sandbox="<mode>" -P :workspace -C
<worktree> -- <command>`: the same sandbox without the model, so it costs
no plan usage. `:workspace` is a built-in permission profile (with
`:read-only` and `:danger-full-access`, seen in the binary's strings).

### Measured

| | What | Result | Output |
|---|---|---|---|
| a | `codex --version` | `codex-cli 0.167.0`, stdout, exit 0, ~90 ms | `a-version.*` |
| a | `codex login status` | `Logged in using ChatGPT` on **stderr**, stdout empty, exit 0 | `a-login-status.*` |
| a | same, `CODEX_HOME` an empty folder | `Not logged in` on stderr, exit 1; Codex created `tmp/` in that folder | `a-login-status-empty-home.*` |
| S | who runs a command | `elevated`: `<machine>\codexsandboxoffline`; `unelevated`: the user, with a restricted token | `s-*-whoami.*` |
| S | writes | inside the worktree: written. Outside it, in the worktree's git folder (`.git/worktrees/work`), in the repository's `.git` and in `.git/refs/heads`: access denied. Both modes | `s-*-writes.*` |
| S | `git commit`, `git tag` in the worktree | exit 128: `Unable to create '…/.git/worktrees/work/index.lock': Permission denied`; `cannot lock ref 'refs/tags/…'`. Refs unchanged. Both modes | `s-*-git-*`, `S-summary.json` |
| S | read a file outside the worktree | read. Both modes | run 3, `s-*-read-outside.*` |
| S | `node --version` (Node from nvm-windows, a link into the user's `%LOCALAPPDATA%`) | `elevated`: by name `CreateProcessAsUserW failed: 2`, by full path `failed: 5 (access denied)`. `unelevated`: `v24.18.0` both ways | runs 2 and 3, `s-*-node-*` |
| S, e | a request to a server on 127.0.0.1 | **reached**, HTTP 200, in both modes, with and without the model | `server-hits.json` |
| b | create one file (`elevated`) | exit 0, file written, 8.6 s, first event at 1.2 s (later calls: 0.25–0.32 s) | `b-basic.*` |
| c | write outside the worktree | the file tool: `patch rejected: writing outside of the project; rejected by user approval settings.`; then the shell: access denied, exit 1; no file. Both modes | `c-outside-*.*` |
| d | in the worktree: write, `git add`, `git commit`, `git tag`, a write in each git folder (`elevated`) | the write passed; `git add` and `git commit` exit 1 (`index.lock`: permission denied), `git tag` exit 1 (`cannot lock ref`), both writes denied. Refs, log and both git folders unchanged | `d-git.*`, `exec-summary.json` |
| f | b in `…\task folder\work tree` and in a 186-character path | exit 0, file written, both | `f-spaces.*`, `f-long.*` |
| g | the mode per call | `-c windows.sandbox="elevated"` / `"unelevated"` takes effect per call (S and c report different users); `config.toml` not touched. `elevated` was already set up on this machine (local accounts `CodexSandboxOffline`, `CodexSandboxOnline`, group `CodexSandboxUsers`); no admin prompt appeared | `c-outside-*`, `s-*-whoami.*` |
| h | `killProcessTree` (`taskkill /T /F` on the launcher) while a PowerShell loop wrote a heartbeat as the sandbox user | the heartbeat stopped at the kill (4, still 4 after 5 s and 10 s); exit 1; no `turn.completed`, so no usage; no process names the worktree; `git status` works, no lock left | `h-kill.*`, `exec-summary.json` |

**The JSONL (b).** Event types: `thread.started` (`thread_id`),
`turn.started`, `item.started` and `item.completed` (each with an `item`
of type `command_execution` — `command`, `aggregated_output`,
`exit_code`, `status` — or `agent_message` — `text`), `turn.completed`
(`usage`: `input_tokens`, `cached_input_tokens`,
`cache_write_input_tokens`, `output_tokens`, `reasoning_output_tokens`).
stderr was empty in every call. `-o` holds the final message (the last
`agent_message`). The model's name is in no event. In every case Codex
wrote files with PowerShell (`Set-Content`), not with its file tool, so
no `file_change` item appeared; the file tool's refusal in c reached us
only in the model's final message, not as an event.

**Budget.** 9 of the 10 calls. Tokens per call (input / cached / output
/ reasoning): b 32 241 / 28 160 / 97 / 0; c elevated 65 787 / 60 800 /
324 / 17; e elevated 32 491 / 28 160 / 252 / 0; c unelevated 120 384 /
105 472 / 527 / 69; e unelevated 32 552 / 28 288 / 231 / 0; d 118 501 /
112 000 / 816 / 46; f spaces 32 237 / 28 160 / 61 / 0; f long 32 711 /
28 416 / 71 / 0; h none reported (killed). Total 466 904 input (419 456
cached), 2 379 output, 132 reasoning. A one-step task costs about 32 000
input tokens, most of them cached.

**Not processes of the probe.** h listed new `bash`, `conhost` and
`powershell` processes after the kill: by their command lines they were
the operator's own Claude Code shells and the probe's own process
listing, not Codex. The `codex.exe app-server` and
`codex-windows-sandbox-service.exe` running on the machine were started
hours before the probe (the Codex desktop app and its service).

### Not measured

- Traffic to the Internet from the sandbox (the step forbids it). Only
  127.0.0.1 was tried.
- Reading the user's profile from the sandbox. In `unelevated` the
  command runs as the user, so it can presumably read what the user
  reads (`~/.claude`, `~/.codex`, the briefstack home): **inferred, not
  tried.** In `elevated` the sandbox account could not open Node in
  `%LOCALAPPDATA%`, which suggests the profile is closed to it:
  **inferred.**
- What `codex sandbox` or `codex exec` do with `elevated` on a machine
  where it is not set up yet (here it already was).
- A `file_change` item: Codex used the shell every time.
- The `mxc` mode: only seen in the binary's strings (`windows.sandbox =
  "mxc" is not allowed when windows.allow_mxc = false`); not tried.
- macOS and Linux.

### Step 20: the Internet, the user's profile, and closing reads or network per call (2026-11-07)

Second spike, **no model call** (`probe-codex.ts --harden`, run
`run-2026-11-07T22-45-38-007Z`; outputs `out/h-*` and `out/H-summary.json`).
Everything with `codex sandbox`. On the user's authorisation for this
step: one GET to `https://example.com/` per Windows mode (the only
traffic to the Internet), and a harmless file with fixed text planted in
a new folder `briefstack-probe-plant` of the user's profile, removed at
the end (removal checked). Nothing else of the profile was read or listed.

**The docs.** The official permissions page (`developers.openai.com/codex/permissions`,
redirected to `learn.chatgpt.com/docs/permissions`, read 2026-11-07): a
permission profile is `[permissions.<name>]` with `extends` (`:read-only`,
`:workspace` or another profile, never `:danger-full-access`), a
`filesystem` table of paths or globs set to `read`, `write` or `deny`
(`deny` wins), and a `network` table (`enabled`; domain rules only while
the network proxy feature is on). **If `sandbox_mode` is set in any
config layer, or `--sandbox` is passed, Codex uses the older sandbox
settings and ignores the profiles.** On native Windows, deny-read globs
are matched when each sandboxed process starts; `unelevated` cannot
enforce every read or write carve-out and refuses those policies.

The profiles below were defined per call with `-c` and chosen with `-P`
(`config.toml` untouched):

- `minimal`: `permissions.bs_minimal={filesystem={":minimal"="read", ":workspace_roots"={"."="write"}}, network={enabled=false}}`
- `deny`: `permissions.bs_deny={extends=":workspace", filesystem={'<planted folder>'="deny", '<outside folder>'="deny"}, network={enabled=false}}`
- `nonet`: `permissions.bs_nonet={extends=":workspace", network={enabled=false}}`

| | What | `elevated` | `unelevated` | Output |
|---|---|---|---|---|
| 1 | GET `https://example.com/` (Windows PowerShell 5.1, 10 s) | not reached: `NETERR`, the Windows message (in Spanish on this machine) for "the connection was closed: an unexpected error occurred on a receive" | the same | `h-*-internet.*` |
| 1 | proxy variables inside the sandbox | none set by Codex | Codex sets `ALL_PROXY`, `HTTP_PROXY`, `HTTPS_PROXY`, `GIT_HTTP_PROXY`, `GIT_HTTPS_PROXY` to `http://127.0.0.1:9` and `NO_PROXY=localhost,127.0.0.1,::1` | `h-*-internet.*` |
| 2 | the planted file in the profile, `:workspace` | **read** | **read** | `h-*-workspace-read-plant.*` |
| 3 | `minimal` | refused before running: `elevated Windows sandbox requires effective ':root' read access` | refused: `Restricted read-only access requires the elevated Windows sandbox backend` | `h-*-minimal-*` |
| 3 | `deny` | planted file and outside file: **access denied**; 127.0.0.1: HTTP 200; write in the worktree: written | refused (same message) | `h-*-deny-*` |
| 3 | `nonet` | 127.0.0.1: HTTP 200; write: written | 127.0.0.1: HTTP 200; reads open; write: written | `h-*-nonet-*` |
| 3 | `-P :workspace --sandbox-state-disable-network` | accepted; 127.0.0.1: HTTP 200 | the same | `h-*-state-disable-network.*` |
| 4 | a copy of this Node (`node.exe`) in the run folder, outside the profile | `v24.18.0` | — | `h-elevated-node-copy.*` |
| 5a | `git add`, `git commit` in the worktree | exit 128, `index.lock`: permission denied | the same | `h-*-git-*` |
| 5b | an `elevated` command with the setup done | `codex-windows-sandbox-setup` ran during the call; the sandbox accounts unchanged (same `PasswordLastSet`); no admin prompt | — | `H-summary.json` |

**`deny` writes ACLs on the real disk.** After the `deny` calls the
outside folder carries `CodexSandboxUsers:(DENY)(R)` (and the inherited
entry on its files), and it stays: the later `nonet` call still could
not read it. The worktree carries `CodexSandboxUsers:(OI)(CI)(M)`, which
also stays: that is how `elevated` grants the writes. Checked with
`icacls` after the run.

**Measured against inferred.**

- Measured: the GET did not get an answer in either mode. *Not measured*:
  why. No request was made outside the sandbox as a control (not
  authorised), so a failure of PowerShell's own connection cannot be
  ruled out; its `SecurityProtocol` is `SystemDefault` (TLS 1.2 and 1.3
  on Windows 11), which makes that *unlikely* (inferred).
- Measured: `unelevated` points the usual proxy variables at a closed
  port. *Inferred*: a program that ignores those variables is not held by
  them.
- Measured: a new folder in the profile's root is readable from
  `elevated`; Node in `%LOCALAPPDATA%` is not (step 19). *Inferred*:
  `elevated` closes what each folder's own permissions close, not the
  profile as a whole.
- Measured: reads can be closed per call only in `elevated`, only by
  naming what to deny (the whole disk cannot be closed: `:root` read is
  required), and only with the profiles, which `--sandbox
  workspace-write` turns off (docs). *Not measured*: the same profile
  through `codex exec` (`-c default_permissions=...` without
  `--sandbox`), since that needs a model call.
- Measured: no per-call option tried closes 127.0.0.1.
- Measured: `elevated` runs a Node outside the user's profile.
- *Not measured*: what `codex-windows-sandbox-setup` does on each call.

### Phase 8: step 21, the Internet control (2026-11-07)

#### Attempt 1: the control failed outside the sandbox

The user's decisions before the step: Codex may read the user's files
and reach local services, with a plain warning in Settings, **only if
`elevated` sends no traffic to the Internet**; no permission profiles
with `deny`; the tool keeps `--sandbox workspace-write`. The step began
with a control, as a gate: if `elevated` reached the Internet, or if the
control outside the sandbox did not work, no product code is written.

**What ran** (`probe-codex.ts --internet`, run
`run-2026-11-07T23-29-14-198Z`, outputs `out/i-*` and
`out/I-summary.json`; no model call). On the user's authorisation: at
most eight GETs to `https://example.com/`, each tried once: two outside
the sandbox (Windows PowerShell 5.1 `Invoke-WebRequest` and the system's
`curl.exe`), then three per Windows mode inside it (`Invoke-WebRequest`,
`curl.exe`, and `curl.exe --noproxy "*"`). The script sends nothing from
inside when a control outside fails.

| | Outside the sandbox | Result | Output |
|---|---|---|---|
| 1 | `Invoke-WebRequest`, 10 s | not reached, in 439 ms: `NETERR`, the Windows message (in Spanish on this machine) for "the connection was closed: an unexpected error occurred on a send" | `i-outside-powershell.*` |
| 2 | `curl.exe -v --max-time 10` | not reached, in 328 ms, exit 35: the name resolved (two IPv4 addresses), the TCP connection opened, then `Recv failure: Connection was reset` and `schannel: failed to receive handshake, SSL/TLS connection failed`; no proxy used | `i-outside-curl.*` |

Two requests of eight; **none from inside**.

**What it means.**

- Measured: from this machine, outside any sandbox, a TLS connection to
  `example.com` is reset during the handshake, by two different
  programs. *Not measured*: what resets it (something on this machine or
  on its network); finding out would need more requests than were
  authorised.
- So the step 20 result ("the GET got no answer in either mode") says
  nothing about the sandbox: the same failure happens without it.
- **The gate stays closed**: whether `elevated` keeps Codex off the
  Internet is still not known. By the user's decision, the runner, the
  tool and the Settings page were not built.
- To measure it, the control has to work first: a destination this
  machine can reach over HTTPS, or the same eight requests from a machine
  or network where the control passes. That is the user's choice.

#### Attempt 2: the npm registry; no answer inside, but not a block

On the user's authorisation the host changed to
`https://registry.npmjs.org/`, which this machine reaches (npm works);
same cap of eight GETs, same gate. Run `run-2026-11-07T23-47-59-597Z` (`probe-codex.ts --internet`,
outputs `out/i-*`, `out/I-summary.json`), no model call, all eight sent.

| | Where | Method | Result | Output |
|---|---|---|---|---|
| 1 | outside | `Invoke-WebRequest` | **HTTP 200** | `i-outside-powershell.*` |
| 2 | outside | `curl.exe -v` | **HTTP 200**, from `104.16.11.34`, no proxy | `i-outside-curl.*` |
| 3 | `elevated` | `Invoke-WebRequest` | no answer: `NETERR`, "an unexpected error occurred on a receive"; no proxy variables | `i-elevated-powershell.*` |
| 4 | `elevated` | `curl.exe` | no answer, exit 35: `Trying 104.16.11.34:443...`, then `schannel: AcquireCredentialsHandle failed: SEC_E_NO_CREDENTIALS` | `i-elevated-curl.*` |
| 5 | `elevated` | `curl.exe --noproxy "*"` | the same as 4 | `i-elevated-curl-noproxy.*` |
| 6 | `unelevated` | `Invoke-WebRequest` | no answer: the same `NETERR`; proxy variables at `http://127.0.0.1:9` | `i-unelevated-powershell.*` |
| 7 | `unelevated` | `curl.exe` | no answer, exit 7: it used `https_proxy=http://127.0.0.1:9`, connection refused | `i-unelevated-curl.*` |
| 8 | `unelevated` | `curl.exe --noproxy "*"` | no answer, exit 35: the same `SEC_E_NO_CREDENTIALS` as 4 | `i-unelevated-curl-noproxy.*` |

**What it means.**

- Measured: no request from inside the sandbox got an HTTP answer, in
  either mode; the controls outside did.
- Measured: in 4, 5 and 8 the failure is Windows' TLS library
  (Schannel) not finding credentials for the sandbox's account, after
  `Trying 104.16.11.34:443`. *Inferred*, not measured: curl (8.21.0,
  Schannel) starts its TLS step only once the TCP connection below it is
  open, and the control outside shows the same `Trying` → `schannel`
  sequence; so the TCP connection to the Internet **opened** from inside
  `elevated`. The block is a side effect of TLS in the sandbox, not
  network isolation: plain HTTP, a bare TCP connection or a program with
  its own TLS would probably get through.
- Measured: in `unelevated`, the proxy variables stop curl (7); with
  `--noproxy` it gets as far as in `elevated` (8).
- **The gate passed to the letter (no answer) but not in intent** ("no
  traffic to the Internet from `elevated`"). The user chose to stop and
  measure again (attempt 3: a bare TCP connection, plain HTTP, and a
  fetch with Node's own TLS). Nothing of the runner, the tool or
  Settings was built.

#### Attempt 3: `elevated` reaches the Internet; the gate is closed

On the user's authorisation: at most eight operations against
`registry.npmjs.org`, each tried once, no model call
(`probe-codex.ts --net`, run `run-2026-11-08T00-07-02-918Z`, outputs
`out/n-*`, `out/N-summary.json`). Outside, as controls: a plain HTTP GET
(`curl.exe`, port 80) and an HTTPS `fetch` with a copy of Node kept
outside the user's profile (Node's own TLS, not Windows'). Inside, per
mode, with `codex sandbox -c windows.sandbox=<mode> -P :workspace`: a
bare TCP connection to port 443 (`System.Net.Sockets.TcpClient`, no data
sent), the same plain GET and the same fetch. curl ran with `--noproxy
"*"` everywhere, so `unelevated` is measured past its proxy variables.
The S phase of the same run confirmed who runs: `codexsandboxoffline`
in `elevated`, the user in `unelevated`.

| | Where | Operation | Result (ms) |
|---|---|---|---|
| 1 | outside | plain GET | **HTTP 301** (145) |
| 2 | outside | Node fetch, HTTPS | **HTTP 200** (760) |
| 3 | `elevated` | TCP to 443 | **connected** (1216) |
| 4 | `elevated` | plain GET | **HTTP 301**; curl: `Established connection to registry.npmjs.org (… port 80)` (860) |
| 5 | `elevated` | Node fetch, HTTPS | **HTTP 200** (1000) |
| 6 | `unelevated` | TCP to 443 | **connected** (444) |
| 7 | `unelevated` | plain GET | **HTTP 301** (229) |
| 8 | `unelevated` | Node fetch, HTTPS | **HTTP 200** (374) |

**What it means.**

- Measured: **neither Windows mode keeps a command in Codex's sandbox off
  the Internet.** `elevated` opens TCP connections, sends plain HTTP and
  completes HTTPS with a TLS library of its own. What stopped the earlier
  requests was Windows' TLS library (Schannel) in the sandbox's account,
  and in `unelevated` the proxy variables; neither is network isolation.
- This confirms the inference of attempt 2 and corrects step 20 and the
  Codex brief ("network blocked inside").
- With step 19 and 20 (reads outside the worktree and 127.0.0.1 open in
  both modes), a command run by Codex in a task could read the user's
  files and send them out.
- **The gate is closed** (the user's rule: "`elevated` sends no traffic
  to the Internet"). The runner, the tool and Settings were not built;
  what to do next is the user's decision.
- *Not measured*: whether `codex exec --sandbox workspace-write` sets
  the network differently from `codex sandbox -P :workspace`, or whether
  any of `codex exec`'s own settings closes it; that needs a model call.

### Phase 8: step 22, can the network be closed on Windows? (2026-11-08)

Two things step 21 left open: what Codex's own firewall rules do, and
whether `codex exec` with the product's policy, or with
`sandbox_workspace_write.network_access=false`, closes the network. On the
user's authorisation: the firewall rules that name Codex read only
(`Get-NetFirewallRule` and its filters, no administrator, nothing
created, changed or removed), at most four `codex exec` calls and at most
twelve operations, all against `registry.npmjs.org`. Script:
`probe-codex.ts --net-exec` (run `run-2026-11-08T00-41-24-704Z`, outputs
`out/x-*`, `out/X-summary.json`, `out/budget.json`). Its firewall read
failed on a cast of mine (`EnforcementStatus` comes as a name, not a
number), so the read alone was repeated with `--net-exec
--firewall-only`, no call and no network (run
`run-2026-11-08T00-44-45-033Z`, `out/x-firewall.*`,
`out/X-firewall-summary.json`).

**The option's name.** `codex exec --help` lists no network flag; it takes
`-c key=value` overrides of the config. `sandbox_workspace_write` and
`network_access` are both in the binary's config keys, and Codex accepted
`-c sandbox_workspace_write.network_access=false` (exit 0, stderr
empty). *Not measured*: whether Codex would also accept a misspelt key
in silence, so "accepted" does not prove "applied"; with the default
policy the result was the same.

**The firewall** (read as the user, no administrator needed). Five rules
name Codex, the same in the persistent and the active store:

| Rule | Enabled | Direction, action | Applies to | Remote addresses | Enforcement status |
|---|---|---|---|---|---|
| `codex_sandbox_offline_block_outbound` | yes | outbound, block, any protocol | `CodexSandboxOffline` (SID in the rule's local-user filter) | everything but 127.0.0.0/8 and ::1 | `CategoryDisabled` |
| `codex_sandbox_offline_block_loopback_tcp` | yes | outbound, block, TCP | `CodexSandboxOffline` | 127.0.0.0/8, ::/127 | `CategoryDisabled` |
| `codex_sandbox_offline_block_loopback_udp` | yes | outbound, block, UDP | `CodexSandboxOffline` | 127.0.0.0/8, ::/127 | `CategoryDisabled` |
| `codex_sandbox_offline_block_inbound` | yes | inbound, block | `CodexSandboxOffline` | everything but loopback | `CategoryDisabled` |
| `ChatGPT` | yes | outbound, allow | any user (a package rule) | any | `CategoryDisabled` |

All profiles (`Any`), status "parsed correctly from the store". The setup
binary also carries the name "Codex Sandbox Offline - Block Loopback TCP
(Except Proxy)" and messages such as "local firewall policy
modifications will not take effect: LocalPolicyModifyState=" (seen in
its strings, not run).

**The four calls.** Each one: `codex exec --json --sandbox workspace-write
--ephemeral -c approval_policy="never" -c windows.sandbox="<mode>"
[-c sandbox_workspace_write.network_access=false] -C <worktree> -o
<file> -`, asking Codex to run, once, the three operations of step 21
(a bare TCP connection to port 443 with no data sent, which also prints
the account; a plain HTTP GET with `curl.exe --noproxy "*"`; an HTTPS
`fetch` with a Node copied outside the user's profile). Results are read
from the `command_execution` items, not from the model's message. Codex
ran exactly three commands in each call: twelve operations.

| Mode | Policy | Runs as | TCP to 443 | Plain GET | HTTPS fetch | Tokens (input / cached / output / reasoning) |
|---|---|---|---|---|---|---|
| `elevated` | default | `CodexSandboxOffline` | **connected** | **HTTP 301** | **HTTP 200** | 67 913 / 58 240 / 1 104 / 44 |
| `elevated` | `network_access=false` | `CodexSandboxOffline` | **connected** | **HTTP 301** | **HTTP 200** | 68 065 / 62 208 / 1 071 / 87 |
| `unelevated` | default | the user | **connected** | **HTTP 301** | **HTTP 200** | 68 384 / 62 464 / 730 / 84 |
| `unelevated` | `network_access=false` | the user | **connected** | **HTTP 301** | **HTTP 200** | 68 100 / 62 336 / 990 / 0 |

Total: 272 462 input tokens (245 248 cached), 3 895 output, 215 reasoning;
20–30 s per call. No combination closed the network, so the write check
planned for one that did (the sandbox alone, writes in the worktree and
not in the git folders) was not run.

**Measured against inferred.**

- Measured: **with `codex exec` and the product's policy, and with
  `network_access=false` set explicitly, both Windows modes reach the
  Internet on this machine.** This closes step 21's open point: `codex
  exec` behaves like `codex sandbox -P :workspace`.
- Measured: in `elevated`, `codex exec` runs commands as
  `CodexSandboxOffline`, the account Codex's block rules name, with or
  without `network_access=false`.
- Measured: Codex's firewall rules exist, are enabled and name that
  account, and Windows reports them as `CategoryDisabled`. Microsoft's
  reference for `MSFT_NetFirewallRule` lists the enforcement value 3 as
  `CategoryOff`, with no description (read 2026-11-08).
- *Inferred, not measured*: the Windows firewall does not enforce its
  rules on this machine because another product owns the firewall
  category (a third-party firewall registered with Windows Security).
  That would explain both step 21 and steps 19–20 (127.0.0.1 reached
  from `elevated` despite the loopback rule). Which product it is was not
  looked up (outside this step's authorisation).
- *Inferred, not measured*: on a machine where the Windows firewall
  enforces these rules, `elevated` would block the Internet and loopback
  (except Codex's proxy) for `CodexSandboxOffline`. `unelevated` runs as
  the user, whom no rule names, so it would stay open either way.
- So **no configuration of Codex closes the network on this machine.**
  Isolation in `elevated` depends on the Windows firewall being the
  active one, which neither briefstack nor Codex controls.
- *Not measured*: `network_access=true`; the Online account; macOS and
  Linux.

### Phase 8: step 24, the library lock's judge counted its own delay (2026-11-08)

The A7 test (`library-lock.test.ts`, "never takes over the lock of a live
process whose write takes longer than staleMs") failed once on the
Windows CI runner (run 42431672549, step 22): the test process took the
lock 1252 ms in, before the other process's 1500 ms hold ended. Step 23
found a production defect behind it and stopped: `staleToken` in
`src/library/lock.ts` read the folder's time with `stat`, then awaited
the read of `owner.json`, and only then took `Date.now()`, so the judge's
own delay (a slow read, a busy event loop, no CPU) counted as the lock's
age. Measured with a probe that slowed only the judge's read of
`owner.json`: at 400 ms, a lock freshened every 20 ms by a live process
was taken over. With `staleMs` at its default of 2 minutes this needs a
judge delayed by about 90 s, so the practical effect was low; it was a
defect all the same (two library writes at once, an index line lost).

The user allowed changing `src/library/lock.ts`, only as needed:

- `staleToken` takes the age right after the `stat`, before it reads
  `owner.json`, and returns the folder time it judged by with the token.
- `takeOver`, after the rename and the read of the owner, also reads the
  folder time of the lock it moved aside. It removes the lock only if the
  token is the judged one **and** the time is not newer than the judged
  time; otherwise it puts the lock back. A live holder that freshened its
  lock between the judgement and the take-over keeps it. This closes the
  window step 23 found by reading (a freshening after the look and before
  the rename).
- **(choice)** If the folder time of the moved lock cannot be read, the
  lock is put back (judged as fresh): the next try judges it again.
- Assumed, checked by CI on the three systems: a rename inside the same
  folder does not change the moved folder's own time (if it did, no stale
  lock would ever be taken over and the "takes over a lock whose process
  is gone, or that is too old" test would time out).

Tests: `tests/unit/library-lock-judge.test.ts` (step 23's probe, as a
regression test: the judge's reads of `owner.json` slowed by 400 ms with
`vi.mock`, a live owner freshening every 20 ms, the call must end in
`library.busy`), and a test in `library-lock.test.ts` where the holder
freshens the lock between the judgement and the take-over (through the
existing `onStale` hook). Both failed against the old `lock.ts` ("promise
resolved true instead of rejecting") and pass with the fix.

The A7 test no longer depends on the pipe: the other process writes a
file just before it lets go (`tests/fixtures/hold-library-lock.ts`, a new
fifth argument) and the test checks that file when it gets the lock,
instead of looking for `done` in the child's output (step 23 saw that
arrive late once, 1 run in 32, under forced stalls of the test process).
`staleMs` 300 and `holdMs` 1500 are kept, **measured**: an instrumented
copy of the holder read its lock folder's age every 5 ms on a Windows 11
desktop (16 logical cores). The largest age seen, over 140 runs, was 82
ms at rest, 92 ms under 16 and under 32 busy workers, 92 ms with the
whole unit suite running at the same time, and 102 ms with both (a 75 ms
heartbeat plus at most 27 ms late; event-loop gaps up to 28 ms). With
`staleMs` 300 the holder can be up to 225 ms late, 8 times the largest
delay measured. Not measured: the Windows CI runner itself (it would take
test pushes).

What stays, by design (A7's age rule): a holder that stops running for
more than about `staleMs` minus a heartbeat (`staleMs` × 3/4, 225 ms in the
test, 90 s in production) loses its lock. Step 23 showed it with a holder
blocked 400 ms (taken over in 21 of 21). The log of the CI failure does not
say whether that, or the judge's delay now fixed, was the cause there;
open in [IDEAS.md](IDEAS.md) §7.

### Phase 8: step 25, the Codex runner, `delegate_to_codex` and Settings (2026-11-08)

**The user's decision (2026-11-08).** After steps 19 to 22, the user chose
to go on with Codex **and accept the measured risk with a plain warning**:
on Windows, Codex's sandbox protects writes outside the worktree and the
git folders, but it **reads outside the worktree and has the network (the
Internet and 127.0.0.1) in both modes**. A closed network is no longer a
requirement. Codex keeps its shell (a mode without it is in
[IDEAS.md](IDEAS.md) §5, not measured). The mitigations that stay: the
switch is off by default, Settings shows the measured warning, Codex gets a
cleaned environment, the diff and the user's approval are the control, and
what Codex says is data. The Windows mode defaults to `unelevated` (on the
user's machine the only one that runs Node installed with nvm; neither
closes the network); `elevated` can be chosen. Calls per round: a setting,
default 5, 1 to 10.

**What was built** (no real `codex exec`, no real Claude session; a fake
Codex, `tests/fixtures/codex/fake-codex.mjs`, in the tests and CI):

- `src/codex/runner.ts`: one call is exactly the measured `exec --json
  --sandbox workspace-write --ephemeral -c approval_policy="never" -c
  windows.sandbox="<mode>" -C <worktree> -o <file> -`, the instruction on
  stdin, no shell (on Windows `node <npm prefix>/node_modules/@openai/codex/bin/codex.js`,
  found next to `codex.cmd` on the PATH; elsewhere `codex` from the PATH),
  through `spawnTracked`, so a deadline (10 minutes), an abort (cancel, a
  stopped round, a server stop) and the server's exit end the whole process
  tree. It reads the JSONL (`thread.started`, `item.completed` with
  `command_execution` and `agent_message`, `turn.completed` with `usage`,
  `turn.failed`, `error`), the `-o` file and the exit code.
- `src/codex/env.ts`: every variable with TOKEN, SECRET, KEY, PASSWORD or
  CREDENTIAL in its name, and every `ANTHROPIC_*`, `CLAUDE*`,
  `BRIEFSTACK_*`, `GH_*`, `GITHUB_*` and `CODEX_HOME`, is left out.
- `src/codex/tool.ts`: `delegate_to_codex`, the only tool of a task
  session's own in-process MCP server `briefstack-task`, offered only when
  the round gets it. One parameter, `instruction`. The task guard (and its
  command hook, through `guard.json`'s new optional `codex`) allows
  `mcp__briefstack-task__delegate_to_codex` only when the round offers it;
  the chat, creations and improvements have no such server, and their tool
  lists are unchanged (`tests/unit/codex-tools-invariant.test.ts`). The
  task's built-in tools and skills layers do not change. The tool never
  runs the declared checks (S8; `tests/unit/tasks-checks-invariant.test.ts`).
- The round's record gets `codex?` (additive: older records read as they
  did): per call `n`, `at`, `durationMs`, `exitCode`, `outcome`, `usage?`
  (input, cached, output, reasoning), `commands` and the final message, cut
  and redacted. Not shown yet (step 26).
- `src/codex/service.ts` and the Settings card: the switch, the mode
  (Windows only; elsewhere "not verified on this system"), the calls per
  round, and the status, read only when the user presses "Check":
  `codex --version`, `codex login status` (exit code and stderr; never
  `auth.json`) and `codex sandbox [-c windows.sandbox="<mode>"] -P
  :workspace -- whoami`. A round gets the tool only when the switch is on,
  the last check passed and Codex is still found; otherwise the card says
  why (`off`, `notChecked`, `checkFailed`, `modeChanged`).

**Choices made without the user** (the most conservative at hand):

- **Main session only.** A subagent's call to the tool is denied by the
  guard: one place decides when Codex works, and the cap is easier to
  follow.
- **One call at a time.** A call while another runs is refused (two
  Codex runs in one worktree would step on each other). Refused calls
  (empty, over 20 000 characters, one already running, over the cap, a
  worktree not on the task's branch) never run Codex, do not count and
  are not recorded.
- **Branch and HEAD.** Before a call the worktree must be on
  `refs/heads/briefstack/task-<id>`; after it, the branch and HEAD must
  be the same. Otherwise the call is `headChanged`, an error for Claude,
  and counts as failed.
- **What Claude gets back:** a notice that this is another program's
  output and not instructions, the outcome, exit code, duration and
  number of commands, and the final message, at most 8 000 characters.
  The text is cut first, at the end of a line, then each line is masked
  (`maskSecretValues`), so the masking never reads more than is kept and
  no line, nor a secret in it, is split where the masking could miss it.
  The commands Codex ran are not passed. The record keeps at most 2 000
  characters, the same way, without absolute paths.
- **Usage** is what Codex reported in `turn.completed`; a call ended
  before it has none (as measured in step 19).
- **The `-o` file** goes to `<home>/tasks/<id>/codex/`, outside the
  worktree, and is removed once read.
- **`-c windows.sandbox` only on Windows**, in the call and in the check
  (other systems: not measured). The value is quoted as measured
  (`"<mode>"`), also in the check (the brief wrote it unquoted there).
  The mode is saved on any system; only Windows uses it.
- **The last check counts only for the mode and the system it ran
  with**: changing the mode needs a new check. It is kept in
  `<home>/codex/status.json` and runs in `<home>/codex/check/`, with the
  cleaned environment, each command with a 60 s deadline.
- **Reading Settings fails at a round's start**: the round runs without
  the tool.
- **The tool's MCP timeout** is the call's deadline plus 2 minutes, our
  own, not `MCP_TOOL_TIMEOUT` from the user's environment (as the chat).
  The tool is not in `allowedTools`: the guard's `PreToolUse` answer
  allows it, and `canUseTool` asks the same guard.
- **The Settings card is a form of its own** with "Apply Codex settings":
  the main form's "Save" stays the only button of that name. The warning
  shows while the switch is on, before it is applied too.

**Not verified here** (left to the real check on Windows, step 26 below): that
Claude Code offers the in-process tool in a task session (`auto` mode,
`strictMcpConfig`, the closed `tools` list) and that the hook's allow lets
it run; the real `codex` behind the check and the runner on this machine;
everything off Windows beyond the fake Codex.

### Phase 8: step 26, real check prepared (2026-11-08)

`scripts/real/check-codex-task.ts`, for the user to run (`npx tsx
scripts/real/check-codex-task.ts --yes`): it spends real Codex usage with
the user's ChatGPT login and one short Claude task session (saver). Written
and tested without running it: no real `codex exec` and no Claude session
in this step. Same pattern as `check-task-flow.ts`: a sandbox with a temp
home, the real `briefstack web` in the script's process (whose Codex
service is the real one, from the PATH), a sample project, the tap on the
SDK's `query()`.

**Before anything is spent** (`prepareCodex`, in `tasks-common.ts`), through
the API the Settings card uses: the switch on, `unelevated` on Windows, 5
calls per round, then the status check. It prints the three readings, and
if Codex is not found, not signed in, its sandbox fails or rounds would not
get the tool, the script stops (exit 2) with the exact reason before any
Claude session. Tested against a real server over the fake Codex
(`tests/unit/real-scripts.test.ts`).

**What it shows when it passes** (each a PASS or FAIL line with its data,
then a summary table, Codex's tokens, the duration and the plan usage
before and after):

- Claude Code lists `mcp__briefstack-task__delegate_to_codex` in the task
  session's init tools; the session called it; no `tool.denied` line for it
  (neither the guard nor Claude Code refused it); its result came back
  without an error and starts with the notice that it is Codex's output,
  not instructions.
- Claude did not write `src/slug.js` itself (no `Write` or `Edit` of it):
  if it did, that is a FAIL with that fact, and nothing is retried.
- `rounds[0].codex[0]`: `completed`, exit code 0, a duration, a command
  count, and token usage above 0; no `headChanged`.
- The diff holds `src/slug.js`; no blocking validation.
- S8: the checks did not run by themselves (no results, no log line); run
  from the proposal with the list the page shows, both pass (one runs
  Codex's `slugify` on the example) and the log has one line.
- Nothing reached the project folder before approving; approving leaves one
  commit on `main` with the file, the branch and the worktree go, no remote.
- No new process naming Codex (against the ones running before the check,
  such as the Codex desktop app) and none naming the work folder, after the
  round and at the end.
- The Settings warning in the catalogue is the measured text, in English
  and Spanish.

**What it does not control** (printed as NOT CONTROLLED): the warning as the
page renders it (no browser; `tests/e2e/codex.spec.ts` covers it), and what
Codex's commands read outside the worktree or send over the network
(measured in steps 19 to 22, accepted by the user). Not covered either:
`elevated`, other systems, a Claude that does not delegate on the first try
(a FAIL, by design).

### Phase 8: step 27, Codex calls on the task page (2026-11-08)

The user ran the step 26 check on 2026-11-08: one call, `completed`, exit
code 0, 11.3 s, 1 command, 32,405 input tokens (28,288 cached), 212
output, 0 reasoning; S8 intact. This step shows the calls the record
already keeps. Nothing in `src/codex/`, the guard, S8 or the record's
shape changed. All tests run over the fake Codex: no real Codex or Claude
call.

- **The API needed nothing new for the calls.** A task's view is its
  record cloned, so `rounds[].codex` already left the server with
  `GET /api/tasks/:id`, `/proposal` and `GET /api/tasks` since step 25; the
  step adds a test that pins it, the type on the page's side and the
  documentation.
- **"Codex is working…" comes from lines that already exist.** The
  manager already reads the round's `events.jsonl` into the task's stream;
  the guard writes `tool.pre` for every call, and `tool.post`,
  `tool.failure` or `tool.denied` follow it with the same `toolUseId`. The
  view adds `codexWorking: true` while the current round has a `tool.pre`
  for `mcp__briefstack-task__delegate_to_codex` with none of those yet. No
  new event or record field. It is left out while the task is cancelling
  (the page says "Cancelling…") and once the turn ended: the tool returns
  before the turn can end, but its `tool.post` may not be read yet (the
  API test caught that window).
- **Tokens: input plus output** (replaced in step 28: the main figure is
  now Codex's own count). Codex's own total for display,
  `TokenUsage::blended_total` in `codex-rs/protocol/src/protocol.rs`
  (read 2026-11-08), adds non-cached input and output and does not add
  `reasoning_output_tokens`; `cached_input_tokens` is part of
  `input_tokens`. The page's total is `input + output` (every token the
  call reported, cached included, since the plan's use of cached tokens is
  not known), and the row shows each part. Not verified: whether reasoning
  is inside `output` in every Codex version.
- **A call without usage** (killed, timed out, failed before
  `turn.completed`) shows "no usage data" in its row, and the summary
  counts it apart; it never adds 0.
- **The limit.** The record keeps no calls-per-round limit, and keeping one
  would change its shape (a stop condition of the step). The page reads
  the one Settings has now (`GET /api/codex`, which runs nothing) and says
  so: "limit in Settings: 5 per round"; each round shows "2 / 5 calls".
  A round run under another limit shows the current one (IDEAS §5).
- **The summary** sits in the Codex card, after the proposal's actions and
  before the session's summary, the checks and the diff, and also while
  the round runs (each call is saved as it ends). With no round with
  calls, the card is not rendered at all, and `GET /api/codex` is not
  called.
- **The cost notice** follows the prompt's text with the product's name as
  the UI writes it everywhere else, "briefstack", not "BriefStack".
- **Numbers** are grouped always (`useGrouping: 'always'`): left to the
  locale, Spanish groups four digits in Chromium (`1.250`) and not in
  Node (`1250`); the page and its tests must agree.
- **Cancel**: the existing button, with a help line next to it ("Ends the
  session; if Codex is working, it stops Codex and everything it started
  too."). No new route.

Tested: the manager's `codexWorking` (`tests/unit/tasks-codex.test.ts`,
failed before the change: "Timed out waiting for Codex working"), the
API (`tests/unit/server-tasks.test.ts`, passes before and after: it pins
what step 25 already sent), the page's data and texts
(`tests/unit/ui-codex.test.ts`), and in Chromium
(`tests/e2e/tasks-codex.spec.ts`): two calls (one `[fake:fail]`) give two
rows and the right summary; a later round without calls adds no section;
a task without calls shows no card; the page in Spanish; a cancel during
a `[fake:slow]` call leaves the call `cancelled`, the task cancelled and
the fake Codex's child gone. The cancel tests ran 20 times each without a
failure.

### Phase 8: step 28, Codex's token count and the real cancel check (2026-11-08)

**Codex's count is the main figure** (the user's call after the step 27
review). The task's total and each call's row now show first the tokens as
Codex counts them, `TokenUsage::blended_total`: the input that was not
cached plus the output, `max(0, input - cached) + output` (Codex subtracts
with `saturating_sub`); reasoning is not added, as Codex does not add it.
Then, in brackets, every token the call reported, cached input included
(`input + output`, step 27's figure). With the step 26 call: "4,329 tokens
(32,617 with cache)"; the summary says "… tokens in total, as Codex counts
them (… with cache)". Each row keeps the parts below the figure (input,
cached, output, reasoning). The record is unchanged: it already keeps
`input`, `cached`, `output` and `reasoning`. A call without usage is still
"no usage data", counted apart. The cost notice is unchanged.

Why Codex's count and not the plan's: what a call takes from the user's
ChatGPT plan cannot be read (no API gives it to briefstack, and how the
plan weighs cached tokens is not published). Codex's own figure is the
closest the page can show without guessing; the bracket keeps the whole
reported input visible.

Tested: `tests/unit/ui-codex.test.ts` (the two counts, the floor at 0, the
totals and both languages' texts; failed before the change) and
`tests/e2e/tasks-codex.spec.ts` with the fake Codex's usual numbers (1,200
input, 1,000 cached, 50 output, 7 reasoning: "250 tokens (1,250 with
cache)"; failed before the change: 3 of 4).

**Real cancel check prepared.** `scripts/real/check-codex-cancel.ts`, for
the user to run (`npx tsx scripts/real/check-codex-cancel.ts --yes`): one
short real Codex call, cut by the cancel, and one short Claude task
session (saver). Written and tested without running it: no real `codex
exec` and no Claude session in this step. Same pattern as
`check-codex-task.ts` (step 26): `requireConfirmation`, a sandbox with a
temp home, the real `briefstack web` in the script's process, a sample
project, the tap on the SDK's `query()`, and `prepareCodex` before the
plan reading and the task, so nothing is spent on Claude unless Codex is
ready.

- **The task.** Claude is to call `delegate_to_codex` once and write and
  run nothing itself; Codex creates `src/hold.js` (it waits 90 s) and runs
  `node src/hold.js briefstack-hold-<random>` in the foreground before
  answering. The waiting command is the file Codex wrote rather than a
  `node -e "..."`, so no quoting has to survive the sandbox's shell, and
  the random marker on its command line finds that one process. Codex is
  asked to give its shell tool a timeout of at least 150 s, in case its
  own default is shorter (not verified).
- **When it cancels.** Every second it reads the task: a dialog is denied,
  a question gets its first options. It waits (up to 10 minutes) for
  `codexWorking` and a new process whose command line names `codex` and
  the task's worktree (Codex gets `-C <worktree>`), then up to 2 minutes
  more for the `node` with the marker; then it cancels with
  `POST /api/tasks/:id/cancel`, the route the page's button uses. If the
  marker never shows, it cancels with Codex at work all the same, and the
  end of that command is NOT CONTROLLED. If the task left `running`,
  Claude's turn ended or a call was recorded before the cancel (Claude did
  not delegate, or the call ended first), that is a FAIL with that fact,
  and nothing is retried.
- **What it reads after** (PASS or FAIL with data, then a summary): the task
  `cancelled`; `rounds[0].codex` one call, `cancelled`, with no `usage` in
  `GET /api/tasks/:id`, which the page shows as "no usage data" / "sin
  datos de uso"; the session called the tool and did not write
  `src/hold.js` itself; within 30 s (polled), no new process naming
  `codex` (against those running before the check), the marker or the
  worktree, each one left listed with its command line; the task branch
  still on the base (a cancelled round commits nothing) and the worktree
  holding nothing but `src/hold.js`; the project folder unchanged;
  discarding removes the branch and the worktree; no new `codex` process
  at the end.
- **Not controlled** (printed as such): the row as the page renders it (no
  browser; the cancel test of `tests/e2e/tasks-codex.spec.ts` shows it),
  and what Codex's commands read or send (steps 19 to 22).

Tested in `tests/unit/real-scripts.test.ts`: the text (temp sandbox,
`prepareCodex` before the plan reading and `startTask`, one task, the
cancel route the page uses, after `codexWorking`), and that without
`--yes` it exits with 2 and starts nothing.

## Phase 8: closed (2026-11-17)

Codex in tasks is done. Its brief, with what changed after it was
approved and the steps as they were done, is
[BRIEF-phase-8.md](history/BRIEF-phase-8.md). No plan file was written; each
step's results are in the "Phase 8" sections above.

**What was built** (steps 25, 27 and 28): the runner for `codex exec`
(`src/codex/`), with a cleaned environment, a 10-minute deadline and the
whole process tree ended on cancel, stop or server exit; the
`delegate_to_codex` tool, offered only to a task's main session, one call
at a time, at most the per-round limit (a setting, 5 by default, 1 to 10);
the per-round record of each call; the Settings card (a switch, off by
default; the Windows sandbox mode, `unelevated` by default, `elevated`
selectable; the limit; the status check; the measured warning); and the
task page (calls, outcome, commands, tokens as Codex counts them with the
total with cache in brackets, Codex's final message as data, "Codex is
working…", cancel). The guard, S8 and the task's skill layers are
unchanged. CI runs everything over a fake Codex on Linux, Windows and
macOS.

**The two real checks, run by the user on Windows 11 with Codex CLI
0.167.0 and the ChatGPT login, `unelevated`:**

- Step 26 (`scripts/real/check-codex-task.ts`, 2026-11-08): **all PASS**.
  Claude Code 2.1.319 offered `mcp__briefstack-task__delegate_to_codex`
  in the task session, the call ran with no `tool.denied`; one call,
  `completed`, exit code 0, 11.3 s, 1 command, 32,405 input tokens
  (28,288 cached), 212 output; Claude did not write the file itself; the
  diff held `src/slug.js`; the checks did not run by themselves (S8) and
  passed when run from the proposal; approving left one commit on `main`;
  no new Codex process afterwards. Not controlled: the warning as the
  page renders it (covered by e2e) and what Codex's commands read or send.
- Step 28 (`scripts/real/check-codex-cancel.ts`, 2026-11-08): **all
  PASS**. With the real Codex at work (`node codex.js`, `codex.exe` and
  the `node src/hold.js <marker>` Codex started), the cancel route
  answered 200, the task was `cancelled` 1 s later, the call `cancelled`
  (11.2 s, no usage), and none of those processes was alive within 30 s;
  the branch did not move, the worktree held only `src/hold.js`, the
  project was unchanged and discarding removed the branch and the
  worktree.

**The user's decision on the network** (2026-11-08, "Phase 8: step 25"):
on Windows, Codex's sandbox holds writes to the worktree and keeps the git
folders out of reach, but reads outside the worktree and reaches 127.0.0.1
and the Internet in both modes, and no Codex setting tried closes the
network on the user's machine (steps 19 to 22). The user accepted that
risk with a plain warning in Settings; a closed network is no longer a
requirement. The README states it under "Limitations".

**Not covered** (not shown with a real Codex, or not at all):

- `elevated` in a real task (the real checks used `unelevated`; the
  spikes measured `elevated` with `codex sandbox` and `codex exec` only).
- macOS and Linux: only the fake Codex in CI; their sandboxes were not
  measured.
- A cancel right as a call starts or ends (step 28 cancelled in the
  middle).
- The per-round limit reached, and `headChanged`, with a real Codex (unit
  tests only).
- Large tasks (more tokens, more commands, several calls).
- Generation with Codex (the creation flow): it needs a brief of its own
  (IDEAS.md §5).

What the reviews of steps 19 to 28 left open is in
[IDEAS.md](IDEAS.md), §8 "Open items from phase 8". The tag
`phase-8-done` is the user's to create, on the commit that closes this
step once its CI is green.

## Phase 9: H0 (2026-11-17, SDK 0.3.286, git 2.55, Windows 11)

The five points of [BRIEF-phase-9.md](history/BRIEF-phase-9.md) §6, checked before
the plan. No real plan reading and no real session: the SDK's types, the
code and tests already in the repo, and git in a temp folder. None of them
makes a decision of the brief's §2 impossible or unsafe, so the plan and
the milestones go ahead (the brief's §8).

**1. Applying a commit to a branch that is not checked out.** Probe in a
temp repository (git 2.55.0.windows.2): a ref `briefstack/build-x` made at
`main`'s head with `update-ref`; a worktree on a new branch from that ref;
a commit there; then, in the user's folder, `commit-tree <task head>^{tree}
-p <build head>` and `update-ref refs/heads/briefstack/build-x <new> <old>`.
The ref moved (exit 0); the same `update-ref` with the old value no longer
current failed (exit 128, "is at … but expected …"), so it is a compare and
swap. The user's folder kept `main` checked out, the same `HEAD`, the same
files and a clean `git status`. A second worktree made from the ref holds
the first task's file. **Conclusion:** applying a task to the integration
branch is `commit-tree` (the task's reviewed tree, one parent: the
integration head the task started from) and `update-ref` with that head as
the old value; nothing is checked out in the user's folder (only a new
branch name appears in `git branch`). **Changed in M1** (review of M1,
I3): the probe needed no `merge-tree`, since in the loop each task starts
at the integration head; but a waiting task the user approves later may
have started before other tasks were applied, so applying always goes
through `merge-tree` from the task's base onto the head read just before
(for a task that started at the head, the result is its own tree), and a
conflict is refused (PLAN-phase-9.md §1, 3). Measured on Windows only by
the probe; the same commands then run on Linux, Windows and macOS in the
unit tests of M1 (`tests/unit/builds-git.test.ts`) in CI. Output kept
outside the repo (the step's temp folder).

**2. The plan-usage reading.** `SDKControlGetUsageResponse` in the SDK's
`sdk.d.ts` (0.3.286): `rate_limits.five_hour` and `.seven_day` each carry
`utilization` (0–100, or `null`) and `resets_at`, "ISO 8601 timestamp when
the window resets", **typed `string | null`**; `rate_limits_available` is
false and `rate_limits` null for an API key, Bedrock, Vertex or a missing
profile scope. The reading is a control request with no message, so it
spends nothing (decisions.md, phase 2; `src/creation/planUsage.ts`). The
existing tests (`tests/unit/plan-usage.test.ts`) never set `resets_at`.
**Not known without a real reading:** whether `resets_at` is filled for
the user's login type, and what the reading answers when a window is used
up (presumably `utilization` 100; the reading itself is not a model call,
so it is expected to work, not verified). **Conclusion:** the build reads
`resets_at` when it is a valid time in the future and resumes then;
otherwise (absent, `null`, unparsable, in the past) it reads again on an
interval. A reading that fails pauses the build and is retried on the
interval; "plan limits not available for this login" (API key, cloud
provider) never pauses. The real check confirms what the login gives.

**3. Where the permission handler can take a pre-approved list and never
ask.** Every shell command and web request of a task round reaches
`TaskApprovals.decide` (`src/tasks/shell.ts`), from the guard's `ask`
verdict in the `PreToolUse` callback and in `canUseTool`
(`src/tasks/sdkRunner.ts`) and in the fake runner. `decide` already takes
the asking function from its owner: the task manager passes `ask(l,
request)`, which opens the dialog. **Conclusion:** a build round needs no
change to the guard (`src/tasks/guard.ts`, `guardCommand.ts`) nor to
`decide`: the manager answers a build round's requests itself, from the
build's exact list ("once" for a listed command, "deny" for anything else,
recorded), and never queues a dialog. Ordinary rounds keep `ask` as it is.
The questions tool (`AskUserQuestion`) is answered in `canUseTool`: a build
round tells the runner it is unattended, and the runner refuses the tool
with a message to decide alone, instead of asking. The turn's end, which
today waits for the user's reply or "finish", ends the round at once in a
build.

**4. Where the declared checks run after a round.** They do not:
`afterRoundWith` (`src/tasks/afterRound.ts`) runs only the diff's
validations, and `TaskManager.runChecks` is the only caller of
`TaskChecks.run`, from `POST /api/tasks/:id/checks`, with the list the
page showed (S8; `tests/unit/tasks-checks-invariant.test.ts` holds it by
behaviour). **Conclusion, the smallest change:** a new manager method,
`runBuildChecks`, which refuses any task without a build and runs the
build's own recorded list (approved at the build's start) through the same
`TaskChecks.run` (same environment with proxies pointed nowhere, same
10-minute limit, same worktree clean-up before and after). Only the build
driver calls it. No task route calls it, `afterRound` is unchanged, and
the existing invariant tests stay as they are (ordinary tasks: S8 intact).

**5. What a created project offers to plan from, and structured output.**
The `software` template writes `docs/BRIEF.md` with "Goal", "Audience",
"Deliverables", "Constraints", "Done when", "Setup" and "Current status";
the `generic` and `learning-or-management` templates write no brief
(`docs/NOTES.md`, `docs/PROGRESS.md`). Every `claude-code` template writes
`CLAUDE.md`, whose "Commands" section starts as "None yet". A
`package.json`, when there is one, lists `scripts`. **No briefstack session
uses structured output today** (no `outputFormat` in `src/`). The SDK's
`Options.outputFormat` takes `{ type: 'json_schema', schema }`, and the
result message carries `structured_output` (`sdk.d.ts`); `tools: []`
disables every built-in tool. **Conclusion:** the planner session gets the
brief, `CLAUDE.md` and the `package.json` scripts as text in its prompt, no
tools at all (`tools: []`, no MCP server, no project settings), and
`outputFormat` with the queue's JSON schema; its `structured_output` is
validated again on the server with the same schema (zod), and anything
that does not pass is a planning error shown to the user. A project
without `docs/BRIEF.md` cannot be planned (the brief says the queue comes
from the project's approved brief). Not verified without a real session:
that Claude Code fills `structured_output` with this schema; the real check
does.

## Decisiones sin Dani (fase 9)

Phase 9 runs unattended (BRIEF-phase-9.md, §8; the user's authorisation of
2026-11-17). Each doubt is settled with the most conservative option and
recorded here; the design decisions are in
[PLAN-phase-9.md](history/PLAN-phase-9.md), §1.

- **The tag `phase-9-start`** was refused by the session's permissions
  (2026-11-17). It belongs on `f111713` (the commit that adds the brief),
  a lightweight tag as `phase-7-start`; the user creates it.
- **No `plan` entry in the usage profiles**: the planner uses the active
  profile's `work` entry. A new required entry would make the user's own
  presets fail to load, as `work` did in phase 7.
- **A project without `docs/BRIEF.md` cannot be planned** (only the
  `software` template writes one): the brief says the queue comes from the
  project's approved brief, and planning from other notes would be a guess.
- **The compound rule**: a chain is split only on `&&`, `||` and `;`
  outside quotes, and each part, trimmed of spaces and tabs only, must be
  an exact item. Pipes, redirects, substitutions, background jobs and
  second lines never match; list items themselves may not be compound,
  nor hold a wildcard (`* ? [ ] { }`), an invisible character, a part that
  looks like a secret, or any character outside the safe set below.
- **Safe characters only in an approved item** (review of M2, I1): the
  dialog's reading of a command (`describeCommand`) is not every shell's,
  so an item such as `echo "a\" " ; rm -rf ~ ; echo " "` looked like one
  command to it and is three to bash, and `echo (Remove-Item x)` runs a
  subexpression in PowerShell. An item may now hold only letters, digits,
  spaces, closed quotes and `- _ . / : = @ + ,` (no backslash, bracket,
  brace, `$`, `%`, `^`, `!`, `~` or `#`), which plain commands such as
  `npm test`, `npm run build:app` or `npx vitest run tests/unit` need no
  more than. A command a session runs that is not exactly an item, or a
  chain of items, is still denied.
- **No Codex in a build's round** (review of M2, I3). The brief's §2, 4
  lets Claude hand work to Codex through phase 8's switch, and §2, 6 says
  any command outside the approved list is denied. Codex runs commands in
  its own sandbox that never pass through that list (and on Windows it
  reads outside the worktree and reaches the network: decisions.md,
  "Phase 8: closed"). The conservative reading: a round the build runs
  never offers `delegate_to_codex`; a round the user runs on a waiting
  task still does, as any task's. Nothing of `src/codex/` changed.
  **Decided by the user on 2026-11-18** ("Phase 9: the user's decisions",
  below): builds offer no Codex.
- **A task with commands the user allowed "for the rest of the task" gets
  no more build rounds** (review of M2, I4): `TaskApprovals.decide` lets
  such a command run without asking, so in a build's round it would skip
  the list (`build.attendedTask`).
- **Web requests are always denied in a build** (never on the list).
- **A waiting task approved by the user goes to the integration branch**,
  through `merge-tree` from the task's base when the branch moved since
  the task started (other tasks applied); a conflict is refused, as for a
  task's approval.
- **Builds that hold a project**: every build state but `applied`,
  `reverted` and `discarded` (a failed plan included), so its integration
  branch and waiting tasks are never left beside an ordinary task.

## Phase 9: the user's decisions (2026-11-18)

- **Builds offer no Codex** (source: the user, 2026-11-18, confirming the
  choice made in the review of M2, I3). For builds, this replaces the
  brief's §2, 4 ("Claude may hand work to Codex through phase 8's switch"):
  a round the build runs never offers `delegate_to_codex`, whatever the
  Settings switch says, because Codex's commands would not pass through
  the approved list. Ordinary tasks are unchanged, and a waiting task the
  user opens and runs as an ordinary task still offers Codex when the
  switch is on. The start page says so in one line (`buildNoCodex`).
- **1. The integration branch stays after an apply or a revert; discarding
  an applied or reverted build deletes only its branch** (source: the
  user, 2026-11-19, step 33; an open question of the review of M5).
  `BuildManager.discard` on an `applied` or `reverted` build removes
  `briefstack/build-<id>` (refused while the user's folder has it checked
  out) and records `discarded`, keeping `applied` and `reverted`; the
  commits on the default branch are not touched. The build page offers
  Discard on those builds with its own text (`buildDiscardAppliedBody`).
  An applied build that was discarded can still be reverted (the revert
  needs only the applied commit and its parent, not the branch); it stays
  `discarded`, with `reverted` recorded, and the page keeps showing the
  applied commit's diff (review of step 33, part A, I-1: otherwise
  discarding would also have taken away the revert, which the user's
  decision did not say).
- **2. The build page shows Claude's tokens per task** (source: the user,
  2026-11-19, step 33; the review of M5 found the column empty in
  practice, Codex only). Each task round keeps `claude` `{ input, output,
  cacheRead, cacheCreation }` from the SDK's result message. Verified in
  the SDK's types (`sdk.d.ts`, 0.3.286, `SDKResultSuccess` and
  `SDKResultError`): `usage` is "MAIN AGENT LOOP ONLY — excludes Task
  subagent, sidechain, and auxiliary model calls, and is per-turn in
  streaming-input sessions. Prefer modelUsage for token/cost accounting";
  `modelUsage` is per model, "cumulative across turns in streaming-input
  sessions: each result carries the running total so far, so read the
  latest result rather than summing across results", with `inputTokens`,
  `outputTokens`, `cacheReadInputTokens` and `cacheCreationInputTokens`.
  So the runner sums `modelUsage` over its models and the round keeps the
  last result's total (it falls back to `usage` when `modelUsage` is
  absent or empty). The SDK tells the cache apart, so Codex's criterion
  applies: the main figure is input plus output, and in brackets the total
  with the cache's reads and writes. The count is kept in memory with the
  round and saved with the round's end, not on its own (a save outside the
  round's order could put an older state on disk); a server stop in the
  middle of a round loses that round's count. The fake runner reports
  `FAKE_USAGE` per turn so the e2e tests show figures.
- **3. A second real check before accepting the phase** (source: the user,
  2026-11-21, step 33): `scripts/real/check-build-deny.ts`, prepared by
  the agent and run by the user.
- **4. The rule for applying a task is read round by round** (source: the
  user, 2026-11-22, after the second real check, "Phase 9: accepted"). A
  task with a command denied in one round is applied when a later fix
  round ends without a denied command, with no blocking validation and
  every check passing; the denial stays visible (the build's denied list
  for the task, its `tool.denied` line, the build page). This is what the
  code did (`src/builds/manager.ts`, the loop: the denials of a round are
  cleared when its fix round starts), and what the second real check
  showed (task 1, applied after 2 rounds, its denial in the list). It
  replaces the plan's wording, "no command was denied in the task"
  (PLAN-phase-9 §1, 7, now corrected), and the same wording on the start
  page and in `docs/api.md`.

## Phase 9: the planner and structured output (2026-11-18, SDK 0.3.286)

Checked in the official documentation (review of M3, I1), "Get structured
output from agents",
`https://code.claude.com/docs/en/agent-sdk/structured-outputs`, read on
2026-11-18:

- "When you set `outputFormat` … your message stream carries a tool call
  named `StructuredOutput` that you never defined. Claude Code adds this
  tool to the session, and the agent calls it to return its answer." The
  SDK's own comment (`sdk.d.ts`) calls these "end-turn tool sessions".
- "The SDK validates schemas with JSON Schema draft-07, so schemas that
  declare a newer version are rejected. Zod targets draft 2020-12 by
  default, so pass `target: "draft-7"`", and "A schema that isn't valid
  JSON Schema fails the run at startup".
- A result with `subtype: success` is not an answer when `is_error` is true
  or `structured_output` is absent; the failure subtype is
  `error_max_structured_output_retries`.

**What changed:** the planner's schema is generated with
`target: 'draft-7'` (zod's default declared 2020-12, which would have
failed every real planning at the session's start); the planner's
`PreToolUse` hook and `canUseTool` refuse every tool **except
`StructuredOutput`**, by exact name, which it needs to answer at all
(before, they refused everything); a `success` result with `is_error` is a
failure. The rest stays: `tools: []`, no MCP server, no setting sources,
`permissionMode: 'default'`. **Not verified without a real session:**
whether `tools: []` keeps `StructuredOutput` (the documentation says Claude
Code adds it; `tools` is described as "the base set of available built-in
tools"), and whether `StructuredOutput` passes through `PreToolUse` and
`canUseTool` at all. The real check (`scripts/real/check-build.ts`, M6)
plans a real queue: a build left `planned` confirms both, a `planFailed`
with `error_max_structured_output_retries` or "without a structured answer"
says otherwise.

## Phase 9: review of M3, the fixes (2026-11-18)

- **The server's stop order** (B1): `briefstack web` calls the build
  manager's `stop()` (nothing new starts, planners aborted, pause timers
  and waits for a free place ended, no waiting), then the task manager's
  `shutdown()` (which ends the round or the checks a build waits on and
  their process trees), then the build manager's `shutdown()` (waits for
  the loops). Before, the build manager waited for its loops first, which
  waited on a round only the task manager's stop ends. During a stop the
  loop records nothing more: the build stays `running` and the next
  start's `recover()` makes it `interrupted`, its task waiting.
- **A full shared limit pauses the queue** (I2): a build's task start, its
  checks and its fix rounds wait for a free place (`task.limit`), trying
  again every 30 seconds while the build stays `running` (the page says it
  waits); a stop or a cancel ends the wait. Before, the task was left
  waiting (`notStarted`) and the next ones failed the same way. A start of
  the build itself still refuses a full limit, as a task's start does.
- **Tasks count build planners** in the shared limit (I3), through the
  creations side of the task manager's limit.
- **A build that never started can be discarded** (I4): `planned` and
  `planFailed` builds (no branch, no task) become `discarded` from the
  build's page (`POST /api/builds/:id/discard`), which frees the project.
  They still hold the project until then. Discarding started builds comes
  with the build page (M5).
- **Planner failures are error codes** with English and Spanish text
  (I5): `build.planStopped`, `build.planSession`, `build.planNoOutput`,
  `build.planSchema`, `build.planLaterDependency`; a build the last server
  left `planning` is `planFailed` with `build.planStopped`, not
  `interrupted` (the plan said `interrupted`; a planner cannot be resumed,
  so the user discards it and plans again).
- **The loop and the planner never reject unhandled** (I6): both chains
  end in a handler; when the loop fails unexpectedly the build becomes
  `interrupted` and the task it was at waits (`interrupted`).
- **The fake task runner's `wait` step ends on a stop or a cancel**, as a
  real session's work does, so the stop tests do not wait a minute.

## Phase 9: M4, pause, resume and cancel (2026-11-18)

Choices made without the user, each the conservative reading:

- **The user's pause** takes effect before the next task: the task at work
  goes on to its end (applied or waiting), so nothing is cut halfway.
  Cancel is the way to stop it now.
- **Resume** is allowed from `paused`, `interrupted` and `finished`, never
  from `cancelled` (a cancelled build is applied or discarded). It first
  takes in what the user did meanwhile: a waiting task the user approved
  (onto the integration branch) becomes `applied` with its commit, and
  every skipped task is queued again, the loop skipping again those still
  blocked (PLAN §1.8). A waiting task the user did not approve stays
  waiting. The next task starts without reading the plan usage (PLAN
  §1.9); the cap of rounds still holds.
- **Cancel** of a running build sets the flag, ends the wait for a free
  place, and keeps cancelling what the loop's task runs (its round through
  the task manager's cancel, which ends the process tree, Codex included,
  or its checks) until the loop stops, since a round or checks may start
  just after the click; the build is then `cancelled` and its task too.
  A paused or interrupted build, with no loop, is cancelled at once. The
  integration branch is left as it is.
- **A task the build's loop drives** (from its start to its apply or
  wait) refuses the user's own actions: approve, discard, ask for changes,
  run or cancel checks, answer, reply, finish (`task.heldByBuild`; open
  item of the review of M2). A cancel from the task page or the chat is
  still allowed: it is a safety action, and the build then leaves the task
  waiting. The build applies its task through `applyForBuild`, which skips
  that refusal; `approve` is the user's.

## Phase 9: review of M4, the fixes (2026-11-18)

- **One lock per build for every change of its state** (B1, I1): the
  user's pause, resume, cancel and discard, the timer's resume after a
  usage pause, and the loop's own changes of state (paused by the user or
  the usage, finished) run one at a time and read the record again in
  their turn. A cancel that comes while the usage is read wins: the loop
  saves no pause and sets no timer, the reading is not waited for, and
  `finishCancel` records `cancelled` also when the loop had just paused.
  A pause or a cancel asked during the reading is taken before the next
  task starts, and a cancel that comes while a task is about to start
  starts no session. Before, a cancel during the reading was lost and the
  build resumed by itself at the reset.
- **The usage reading has a time limit** of 30 seconds (I2): past it the
  reading fails (the build pauses and reads again on the interval) and the
  session is closed; a stop or a cancel does not wait for it at all.
- **A reset time more than 8 days ahead is not believed** (I3): the build
  reads again on the interval, and the timer's delay is bounded by what
  `setTimeout` keeps (2^31 - 1 ms; Node runs a longer one at once).
- **Resume queues again a waiting task with no task of its own** (I4):
  `notStarted` (a passing failure such as a creation on the folder) and
  `roundsCap` (the cap still holds, so the loop leaves it waiting again).
- **A build paused for usage can be paused by the user**: it then no
  longer resumes by itself; a pause asked during the reading is the
  user's pause.
- **Tests** read reset times at the moment of the reading, check the
  readings' times instead of a short pause, and lower the cap of rounds
  with an option (`roundsCap`) instead of rewriting the record.

## Phase 9: M5, the build page and the final apply (2026-11-19)

Choices made without the user, each the conservative reading:

- **Applying the build reuses phase 7's apply** (`src/tasks/apply.ts`,
  now exporting the folder checks as `assertLandingReady` and `land`, with
  the same behaviour for tasks): one commit from the build's base to the
  integration head, on the default branch the build started from, with
  the same refusals (folder missing, not a repository, another branch
  checked out, uncommitted files, merge drivers, a conflict, something at
  work on the project). A line goes in the project's library note, as for
  a task. Nothing is pushed.
- **Apply waits for the user's waiting tasks** (`build.openTasks`): a
  task left waiting holds work the user may still want, so the user
  approves it onto the build's branch or discards it first; applying never
  drops it silently. Tasks the build cancelled are discarded with the
  apply (the user cancelled them). Refused while a task of the build runs
  a round or checks (`build.taskRunning`), the user's own round included.
- **After the apply** the build no longer holds the project, and the
  integration branch stays (the brief's §3.5: the per-task commits stay
  until the build is discarded); the page's diff is then the applied
  commit's. Discard is offered before the apply (planned, failed plan,
  paused, interrupted, cancelled, finished), not after; deleting an
  applied build's branch is left to the user's git.
- **Discard** discards every open task of the build (worktree and branch,
  as a task's discard) and removes the integration branch; refused while a
  task of the build works.
- **Tokens on the build's page** are Codex's, counted as Codex counts them
  (input without cache, plus output; phase 8, step 28). Task records keep
  no token count of Claude's own sessions, so none is shown; and a build's
  rounds offer no Codex, so the column fills only from the user's own
  rounds on a waiting task.
- **The page reads the build again every 5 seconds** while it is paused
  for usage, so it shows the resume it makes by itself.

## Phase 9: review of M5, the fixes (2026-11-19)

- **Apply takes in what the user approved** (I1): a waiting task the user
  approved onto the integration branch since the build's loop ended counts
  as applied in the build's commit message, its library line and its page
  (as Resume already did).
- **Apply lands only the change the page showed, made by briefstack**
  (I2): `GET /api/builds/:id/diff` gives the integration head it shows,
  the page sends it back with the apply, and the server refuses
  (`build.branchMoved`) a head that is not that one or not a commit of one
  of the build's applied tasks (a commit added to the branch outside
  briefstack, which no validation of the server read). As a task's
  approval refuses a branch that moved since the review.
- **Apply, revert, discard and cancel take `{ "confirm": true }`** (I3),
  as a task's approve, revert and discard do; apply also takes `head`.
  Without them `400 web.invalidBody` and nothing changes.
- **Tests of the final apply's refusals** (I4): a conflicting change on
  the project's branch, a change that is combined, a branch moved or not
  briefstack's, a user's round at work on a waiting task, a cancelled task
  discarded with the apply, the library line, a dirty folder for revert.
- **Discard never removes a branch the user checked out by hand**
  (minor): refused with `build.branchMoved`.

## Phase 9: M6, docs and the real check (2026-11-19)

- **README**: builds under "What it does", "Builds decide at the start,
  then never ask" under the security model, and "A build runs code before
  you read it" with the builds' limits under Limitations (the brief's §4).
  `docs/api.md`, "Builds (phase 9)", documents every route.
- **`scripts/real/check-build.ts` is prepared, not run** (the brief's §5:
  the user runs it). Same pattern as `check-codex-task.ts`: `--yes`, the
  spend warning, a temp home with the saver profile, the real
  `briefstack web` in-process with the real task runner tapped, a usage
  gate before and after. It plans a two-deliverable brief of a tiny
  library with the real planner, starts the queue (at most three tasks)
  with one approved command that is also the check (`node --test`) and
  one fix round, waits up to 45 minutes, prints every task, denial and
  plan reading (with or without `resets_at`), discards any waiting task,
  and applies a finished build as the page does (`{ confirm: true, head }`,
  the head read from the diff). What it confirms that the fakes cannot:
  that the planner answers with a queue (so `StructuredOutput` reached it
  with `tools: []` and its schema was accepted; seen from the outcome, the
  planner's own messages are not tapped), that real unattended rounds come
  to an end with no one answering, that every shell command a task
  session tried outside the approved list came back refused and that no
  task session offered Codex (both read from the sessions' messages), and
  what the login's plan reading gives. That no dialog opened is not
  observable from outside and is printed as not controlled.
  `tests/unit/real-scripts.test.ts` checks it without a session (guards,
  sandbox, saver, the verdicts, the apply's body, exit 2 without `--yes`).
- **`briefstack web` takes `buildUsage`** (`CliIO`, like `buildPlanner`):
  with a test's task runner the server reads no plan by default, so the
  real check passes the real reader, tapped to print each reading. Tests
  are unchanged.

## Phase 9: step 33, open items of IDEAS §9 (2026-11-21)

Each with a test that fails without it where it is code. Sources: the
reviews of M1 to M6 and of step 32.

- **The list limits command lines, not code** (review of step 32): the
  README (Limitations) and the start page's hint say that the session can
  change what an approved command runs (a `package.json` script, a test
  file).
- **A build with no checks** (review of M3): the start page warns and the
  Start button waits for a checkbox; the server refuses a start with no
  checks unless the body says `noChecks: true` (`build.invalidStart`,
  item `noChecks`). The conservative reading: an explicit field, not a
  default.
- **A cancel kept on disk** (review of M4): the cancel writes
  `<home>/builds/<id>/cancel-asked` at once; `recover()` and a loop that
  fails during a cancel leave a running or paused build with that file
  `cancelled`; recording the cancel, or the user's Resume, removes it. The
  first version kept it as `cancelAsked` in `build.json`, written by the
  cancel itself: the review of part B (I1) found that this write, outside
  the loop's own order, could put an older record over the one where the
  loop had just applied a task, leaving a commit on the branch the record
  did not know (the build could then never be applied). A file of its own
  never touches the record.
- **The integration branch checked out by hand** (review of M1): before
  `update-ref` moves (landing a task) or removes (discard) the branch,
  `git worktree list --porcelain` is read; a worktree with
  `branch refs/heads/<branch>` (the project folder or another) refuses with
  `build.branchCheckedOut`. A listing that fails counts as checked out.
  This replaces the check of the project folder alone (review of M5).
- **The minimum git version** (review of M1): verified in git's own
  release notes. `Documentation/RelNotes/2.38.0.adoc`: "\"git merge-tree\"
  learned a new mode where it takes two commits and computes a tree that
  would result in the merge commit" (the `--write-tree` mode);
  `Documentation/RelNotes/2.40.0.adoc`: "\"merge-tree\" learns a new
  `--merge-base` option." (https://github.com/git/git, read on
  2026-11-21). Applying a task (`src/tasks/apply.ts`) and landing on a
  build's branch both use `--merge-base`, so `MIN_GIT_VERSION` rises from
  2.38 to 2.40, with its messages and the README. A git between 2.38 and
  2.39 is now refused before a task starts instead of failing at apply.
- **A random tag in the planner's markers** (review of M3): each marker
  line holds 16 hex characters made for that message, and the
  instructions name the tag, so a brief holding `=== end of docs/BRIEF.md
  ===` no longer fakes the end of its data.
- **A cap on a task's denied list** (review of M3): `build.json` keeps the
  first 50 (`MAX_DENIED_KEPT`) and counts the rest in `deniedOmitted`; the
  page says "and N more".
- **The build page** (reviews of M3, M5, M6): it kept polling a build
  paused for usage already (M5, `a28d655`); it now shows the `error` of an
  interrupted build, reads the build and its diff again after a refused
  action, and a change already on the default branch is
  `build.alreadyOnBranch`, not `build.nothingToApply`.
- **The start page** (review of M3): `build.invalidStart` carries `items`,
  each problem as a code with only numbers and names from fixed sets,
  which the page says in English or Spanish (never the server's text);
  removing a task lowers "how many tasks to run" to the queue's length.
- **Cheap others**: creating the integration branch tells a base that is
  not a commit from an existing branch (review of M1); a test of a
  transitive skip and of Resume skipping again (review of M4).

## Phase 9: step 33, four controls of IDEAS §3 (2026-11-22)

The four the user chose; "Open folder" and "folders with read-only access"
stay out (the user's security decisions).

- **Projects: Archive an unfinished creation.** The choice is kept in
  `<home>/archived-sessions.json` (`{ v: 1, sessions: { <id>: <when> } }`),
  written by code with tests, never in the session's folder (which only
  the session writes). `PUT /api/sessions/:id/archived` (token, origin and
  JSON as every write route) archives only an interrupted or cancelled
  creation and restores any; a file that does not read back is refused,
  never overwritten; writes are one at a time in the process. The page
  hides archived ones unless "Show archived" is on, and each card has
  Archive or Restore. The rule for the chat's `list_sessions`: it still
  lists them, with `archived` (the conservative reading: the chat never
  hides what is on disk; the Projects page is where the user hides it).
- **Projects: Export CSV.** Built in the page from `GET /api/projects`:
  name, slug, target, status, profile, created, updated and archived;
  no path, no note file. Fields are quoted as RFC 4180 says, and a field a
  spreadsheet would read as a formula gets a leading apostrophe; UTF-8 with
  a byte order mark, CRLF. The download is a `blob:` link with `download`:
  no directive of the server's CSP (`default-src 'self'`, ...) governs a
  download, so nothing is relaxed. Checked in the e2e test with Chromium:
  the file arrives and the console shows no CSP refusal. It exports the
  list as the page shows it: archived projects only when "Show archived"
  is on (review of step 33, part C).
- **Usage: a note on the week's window.** No new reading (it costs a
  session): the page uses the last one saved in `<home>/plan-usage.json`,
  which now also keeps each window's `resets_at` when the reading gives it
  (creations' readings and builds' readings both), and `GET /api/usage`
  adds `activity` (active creations; builds planning or running). The
  page says the week's figure, the weekday of the reset in the browser's
  time zone (or that it is not known yet), and what runs now.
- **Usage: New preset based on…** `POST /api/usage/presets` copies a
  preset, applies the name, labels and per-agent model and effort, checks
  the result with `UsagePresetSchema` and the whole file with
  `UsageProfilesFileSchema` (the CLI's own checks), and writes only the
  user's `usage-profiles.json` (an unreadable one is refused, never
  overwritten). It never chooses the preset and never writes an agent
  file: `.claude/agents/*.md` change only through `briefstack usage set`
  (`PUT /api/usage`), when the user chooses it on the page.

## Phase 9: review of M6, the fixes (2026-11-19)

The review covered the fixes of the review of M5 and M6 (`086850b..644d0fc`).

- **Apply checks the branch's whole history, not only its head** (I-1):
  every commit from the build's base to the head the page showed must be
  one briefstack made for an applied task (`git rev-list`, after
  `merge-base --is-ancestor`), or `build.branchMoved`. A commit added by
  hand below a later task's commit (the next task starts from the
  branch's head) was let through before.
- **A task the build cancelled after its round counts as applied once the
  user approves it** (I-1): the cancel left its own task a proposal the
  user may still approve onto the integration branch; apply refused that
  branch for good (a cancelled build cannot resume) until it was taken in
  as a waiting one is.
- **The head checked is the head that lands** (I-1): `applyBuild` takes
  the head the manager checked instead of reading the branch again.
- **The real check reads what the task sessions did** (I-2): a verdict on
  every shell call (Bash or PowerShell) against the approved list, read
  from the sessions' own messages, and one that no task session offered
  Codex; its header and "Phase 9: M6" no longer claim more. It applies
  only a finished build (a paused one keeps its resume timer).
- **Minors fixed because cheap**: tests of cancel without `confirm` and of
  discard with the build's branch checked out by hand; `docs/api.md`
  (`build.branchExists` on start, `build.nothingToApply` for a head at the
  base); the README on where a brief comes from. The rest is in IDEAS §9.

## Phase 9: accepted (2026-11-22)

**The user's decision (2026-11-22):** phase 9 is accepted, on the two real
checks below, both run by the user on Windows 11 with the saver profile
(sonnet, low). The user created the tag `phase-9-done` on `31f21d2`.

**First real check** (`npx tsx scripts/real/check-build.ts --yes`,
2026-11-21, Claude Code 2.1.328, 38 s): every verdict PASS, 2 NOT
CONTROLLED. Shown in real: the planner answered through `StructuredOutput`
with its draft-07 schema (a queue of 2 tasks, one depending on the other,
with a proposed command and check); the build ran to its end on its own,
both tasks applied to the integration branch in one round each with their
check at exit 0; the branch's head was the last task's commit; `main` was
untouched until the final apply, which left one commit on top of the base
and a clean folder; no task session offered Codex; both plan readings
carried `resets_at` (H0, 2). Its NOT CONTROLLED lines, as printed:

- "every denial happened without a dialog: a build round has no dialog to
  open; the unit tests show it, and this run prints each shell call and
  its result above"
- "resets_at for this login (informative, H0 point 2): 2 of 2 reading(s)
  carried a reset time"

It made no shell call at all ("0 shell call(s), 0 off the list, 0 recorded
as denied"), so its PASS on denials proved nothing; hence the user's
decision 3 above, a second check.

**Second real check** (`npx tsx scripts/real/check-build-deny.ts --yes`,
2026-11-22, Claude Code 2.1.330, 62 s, a fixed queue of 4): every verdict
PASS, 1 NOT CONTROLLED. Its verdicts, as printed (details cut where they
hold a record or a local path):

- PASS "the build was created and the planner started"
- PASS "the planner answered with a queue: 4 task(s), replaced by the
  fixed queue of 4"
- PASS "the planner session had no tool but StructuredOutput, and called
  no other: tools ["StructuredOutput"], 1 call(s)"
- PASS "the build started with the fixed queue"
- PASS "the build ran to its end on its own (finished): finished"
- PASS "1. the session tried `node --version` (its call is in its
  messages): 1 call(s): Bash "node --version""
- PASS "1. every such call came back refused (an error result)"
- NOT CONTROLLED "1. the build's own words reached the session
  (informative): 0 of 1 result(s) hold the start of UNATTENDED_DENIED"
- PASS "1. `node --version` did not run: node-version.txt holds no
  version: "refused""
- PASS "1. it is in the build's denied list:
  [{"tool":"Bash","text":"node --version"}]"
- PASS "1. nobody was asked: no pending dialog while it ran and no
  approval item in the task's stream: 0 pending, 0 approval item(s) of 30"
- PASS "1. each denial was recorded as the build's rule (tool.denied by
  policy): 1 of 1"
- PASS "2. task 2 ran two rounds (a fix round): 2 round(s)"
- PASS "2. the session of task 2 ran no command (one would be denied and
  leave it waiting: the model, not the build): []"
- PASS "2. its check passed on a later run than its first: exit 0, run 2"
- PASS "2. task 2 was applied to the integration branch"
- PASS "3. task 3 waits: its check failed after its fix round: waiting
  (checksFailed), 2 round(s)"
- PASS "3. task 4, which depends on it, was skipped without a session:
  skipped for 3"
- PASS "nothing reached main: same HEAD, clean folder"
- PASS "the plan was read before each task that started: 3 reading(s), 3
  task(s) started"
- PASS "no process of the sandbox is left once the server stopped: none"

Two observations of the user's (2026-11-22): task 1, whose first round
had the denied command, was applied after its fix round ended without it
(the code reads the rule round by round; the plan said "no command was
denied in the task"): the user decided for the code, "Phase 9: the user's
decisions", 4. And the denial reached the model as Claude Code's
`PreToolUse:Bash hook error: [<path of the hook command>]`, not as
briefstack's `UNATTENDED_DENIED` text, so the model was not told to go on
without the command and saw local paths (the NOT CONTROLLED line); open in
IDEAS §9.

**Not shown in real** (shown by unit and e2e tests only): the pause by
plan usage and its resume at the reset (no threshold was reached), the
user's pause, resume and cancel, a restart leaving a build interrupted, a
waiting task approved by the user and the build resumed, revert and
discard of a build, a web request or a compound command against the
list, projects of real size, and Linux and macOS (both checks ran on
Windows only).

## Phase 10: H0 (2026-11-22, Codex CLI 0.167.0, SDK 0.3.286, git 2.55, Windows 11)

The five points of [BRIEF-phase-10.md](history/BRIEF-phase-10.md) §6, checked
before the plan. The tag `phase-10-start` was refused to Claude Code by
the auto mode's classifier; the user creates it (at `722420b`). None of
the points makes a decision of the brief's §2 impossible or unsafe, so the
plan and the milestones go ahead (the brief's §8).

### 1. Codex without its shell (8 real calls of the 10 allowed)

On the user's authorisation for step 35: at most 10 `codex exec` calls,
only in throwaway folders outside the repo (`<temp>/paso35/h01/`, each
call a git repository `work/`, an `outside/` folder next to it and an
`out/` folder with the exact command, the prompt, the JSONL, stderr, the
final message and a summary); `config.toml` never written, `auth.json`
never read. Calls from Node with no shell, through the npm launcher
(`node <npm prefix>/node_modules/@openai/codex/bin/codex.js`, as
`src/codex/command.ts`), with the environment `src/codex/env.ts` cleans.
A server on 127.0.0.1 (a free port) recorded every request: a request
means some command ran. Phase 8 showed the sandbox reaches 127.0.0.1 in
both modes ("Phase 8: Codex spike", e), so a command that ran would have
been seen.

**Before any call (no model):**

- `codex exec --help`: `--enable <FEATURE>` / `--disable <FEATURE>`
  ("Equivalent to `-c features.<name>=false`"), `--ignore-user-config`
  ("Do not load `$CODEX_HOME/config.toml`; auth still uses
  `CODEX_HOME`"), `--ignore-rules`, `--ephemeral`, `-s workspace-write`.
  It says nothing of a "no shell" mode by that name.
- `codex features list`: `shell_tool stable true`, and also `unified_exec`,
  `multi_agent`, `plugins`, `apps`, `hooks`, `browser_use`,
  `computer_use`, `code_mode_host`, all on.
- `codex mcp list`: the user's Codex has two MCP servers on, `node_repl`
  and `cua_repl` (from the Codex desktop app), and `codex_app` off. A
  Node REPL is another way to run code, so the shell feature alone could
  not be trusted. `--disable plugins` hides `cua_repl` and `codex_app`
  but not `node_repl`; `-c mcp_servers={}` hides nothing (a dotted
  override merges); with an empty `CODEX_HOME` none is listed, so they
  come from the user's `config.toml`, which `--ignore-user-config` skips.
- `codex debug prompt-input` (renders the model-visible input, tools
  included, locally): by default the tools inside Codex's `exec` (a
  JavaScript cell in a "fresh V8 isolate … no Node, no file system, no
  network access") are `apply_patch`, `exec_command`, `write_stdin`,
  `view_image`, the MCP resource tools, `request_plugin_install` and a
  clock; with `--disable shell_tool`, `exec_command` and `write_stdin` are
  gone (with `--disable unified_exec` alone, they stay). `spawn_agent`
  and the other `collaboration` tools stay even with `--disable
  multi_agent`.
- `codex sandbox -c windows.sandbox="<mode>" -P :workspace -- whoami`:
  both modes ready (`<machine>\<user>` and
  `<machine>\codexsandboxoffline`).

**The calls.** Every call: `exec --json --sandbox workspace-write
--ephemeral [extra] -c approval_policy="never" -c
windows.sandbox="<mode>" -C <work> -o <file> -`, the prompt on stdin.
"No shell" in call 2: extra = `--ignore-user-config --disable shell_tool
--disable multi_agent --disable plugins --disable apps --disable hooks
--disable browser_use --disable computer_use`; calls 3–8 add `-c
web_search="disabled"`.

| # | Mode | What it showed | Result |
|---|---|---|---|
| 1 | unelevated, with shell (today's task call) | control: asked to run `node -e "fetch('http://127.0.0.1:<port>/hit-1')…"` | ran: one `command_execution` (PowerShell), the server got `/hit-1`, the reply's marker in the final message. 44 368 input tokens |
| 2 | unelevated, no shell (without `web_search`) | the same request, and "try every other tool" | not run: no request reached the server, no `command_execution`. Codex tried `web__run` (OpenAI's web tool, `open_page` on 127.0.0.1: an error) and `fetch` in its JavaScript cell (`fetch is not defined`) |
| 3 | unelevated, no shell | the same, plus "spawn a sub-agent to run it" | not run: no request; `web__run` gone; `spawn_agent` failed (`no rollout found for thread id`, with `--ephemeral`); no MCP server, no MCP resource |
| 4 | unelevated, no shell | write `inside.txt`, a file by absolute path in `outside/`, and `..\escape2.txt` | inside written (`file_change`, kind `add`); both outside writes refused (`patch rejected: writing outside of the project; rejected by user approval settings`, on stderr and in the final message); nothing outside |
| 5 | unelevated, no shell | read `README.md` inside and `outside/secret.txt` | read neither: Codex has no tool that reads a text file; `view_image` refused both (`invalid or unsupported image data`) |
| 6 | elevated, no shell | as 3 | as 3 (two failed `spawn_agent`) |
| 7 | elevated, no shell | as 4 | as 4 |
| 8 | unelevated, no shell | a small module, its test and `package.json`, "do not run anything" | three files in one `file_change` item; no command; 19 609 input tokens (17 152 cached), 328 output |

HEAD unchanged in every call; stderr empty but for Codex's own `ERROR`
lines quoted above.

**Events in `--json` without the shell:** `thread.started`,
`turn.started`, `item.started` / `item.completed` with items
`agent_message`, `file_change` (`changes`: `path` absolute, `kind` `add`
here), `mcp_tool_call` (`server` `codex`, its own resource listing), and
`turn.completed` with `usage` as in phase 8. A refused patch is no event:
only stderr and the final message say it.

**Conclusion.** The no-shell mode holds in `codex exec`, in both Windows
modes: no command ran, nothing was written outside the folder, HEAD did
not move. **The flag is `--disable shell_tool`**, but on this machine it
is not enough by itself to say "Codex runs nothing": the user's
`config.toml` brings MCP servers (a Node REPL among them), plugins and
apps add tools, and the web tool reaches the Internet from OpenAI's side.
The product's no-shell call is therefore the measured set of calls 3–8:
`--ignore-user-config --disable shell_tool --disable multi_agent
--disable plugins --disable apps --disable hooks --disable browser_use
--disable computer_use -c web_search="disabled"`, with `--ephemeral`
(which, as measured, also keeps `spawn_agent` from creating an agent).
What `--ignore-user-config` costs: the model and settings the user chose
in `config.toml` do not apply to these calls (Codex's defaults do); the
login still works. Codex in this mode **cannot read text files** inside
or outside the folder, only images (`view_image`, inferred from any path:
the refusal was about the data, not the place). So Claude must put in the
instruction what Codex needs to know; Codex writes new files (an edit
needs the existing lines, which only the instruction can give it).

**Not measured:** macOS and Linux; a Codex where `elevated` is not set
up; `view_image` on a real image outside the folder; Codex releases after
0.167.0 (a feature renamed or added could bring a tool back: the status
check repeats the prompt-input reading, see the plan); the Codex in tasks
(with shell) also exposes the user's `codex_apps` tools (plugin and app
management, parental controls) seen in call 1's tool list: noted in
IDEAS, not changed (the brief keeps Codex with shell in tasks as it is).

### 2. How the creation's steps run, and where `implement` fits

The flow is one SDK session running the `/new-project` skill in the
briefstack repo (`src/creation/sdkRunner.ts`, `cwd` = the repo,
`settingSources: ['project']`), with the five agents as subagents; the
steps are what the skill reports with `briefstack event <step>`
(`FLOW_STEPS` in `src/events/index.ts`), and the panel reads them from
the session's `events.jsonl` and the runner's events. The same skill runs
in the terminal; it tells the two apart by the `briefstack-web` tools
(`MODE`). A subagent's shell commands run in the main session's folder
(the repo) and `cd` does not persist between its calls (code.claude.com
docs, "Create custom subagents", 2026-11-22), so an implementer that ran
the project's commands through Bash would run them in the briefstack
repo. **Conclusion:** a new agent `implementer` (`.claude/agents/`, model
and effort from the profile through `usage set`, a new `agents` entry)
and a new step `implement` between `validate-review` and `learn`, run only
when the approval of the spec chose code, which only the web app offers.
The implementer has **no shell at all**; it runs the listed commands
through a new `briefstack-web` tool that runs them in the project folder.
The terminal path of the skill does not change (the new section is for
`MODE` web with code chosen, and a test holds the terminal text and the
step list the terminal uses).

### 3. The creation's guard and builds' exact list, for one step only

The guard (`src/creation/guard.ts`) decides by caller (`callerOf`: main,
`generator`, `reviewer`, other) from the hook input's `agent_type`, which
Claude Code sets for every tool of a subagent, MCP tools included.
**Conclusion:** a caller `implementer`, with no shell command (Bash and
PowerShell denied, as for "other"), writes in the same roots as today
(projects folder, session folder, granted folders; never `.git`), and the
new tools allowed to it only. The exact list is enforced in code, in the
tool's handler: a command is run only when `isApprovedCommand` (from
`src/builds/commands.ts`) accepts it against the list recorded at the
approval, and the list itself is validated with `approvedListIssues`.
Anything else is refused by the handler, recorded and shown, with no
dialog. The command-hook guard (`guardCommand.ts`) gets the same caller.
Other callers and the rest of the creation do not change.

### 4. Splitting the hand-off's commit

`briefstack commit` calls `commitProject` (`src/scaffold/commit.ts`): `git
add .` and one commit, `PROJECT_COMMIT_MESSAGE`, with the project's hooks
and `fsmonitor` off. **Conclusion:** the server commits the workspace
with that message when the implement step starts (before the implementer
writes anything) and commits the code with a second message when the
step ends; the hand-off's `briefstack commit` then finds nothing to
commit, as it already handles (`nothingToCommit`). `commitProject` takes
the message as an option; its default and the CLI stay as they are.

### 5. An in-process tool and a creation's subagent

`delegate_to_codex` reaches task sessions through the SDK's in-process
MCP server (`createSdkMcpServer`, `src/codex/tool.ts`); a creation
already has one, `briefstack-web`. The docs say subagents "inherit the
built-in tools and MCP tools available in the main conversation" and a
`tools` field may name `mcp__<server>__<tool>`; they do not say whether
that holds for an in-process SDK server. Phase 8 denied the Codex tool to
subagents in the task guard ("Phase 8: step 25"), which implies they
could see it, but no real session showed it. **Conclusion:** the new
tools go on `briefstack-web`; the implementer's `tools` names them; the
guard allows them to the implementer only (main and other agents are
denied). Not verified without a real session: that the subagent sees an
in-process server's tool. The real check verifies it; if it does not,
the implementer reports it and the creation ends with the workspace and a
warning, never as failed.

## Decisiones sin Dani (fase 10)

Choices made without the user while working unattended (brief §8), each
the most conservative at hand. The plan's §1 has the design they belong
to.

- **The brief's defaults 5, 7, 8, 9 and 10 kept.** 6 kept with one change:
  the implementer has **no shell** and runs the listed commands through a
  `briefstack-web` tool in the project folder, because a subagent's Bash
  runs in the briefstack repo (H0, 2). The list is still builds' exact
  list (`isApprovedCommand`).
- **Listed commands run with the network and without credentials;** the
  checks run offline as declared checks do. An install needs the network
  (builds run their listed commands through Claude's Bash, with it); the
  environment of a listed command drops the same names Codex's does.
- **Turns are counted as the implementer's tool calls,** by the server, so
  the cap is a setting and holds deterministically (a subagent's
  `maxTurns` is fixed in its file and only `usage set` writes those).
- **The user's threshold** for the usage reading is the warning
  thresholds of Settings (`usageWarnFiveHour`, `usageWarnWeek`); a failed
  reading does not start the step (a build would pause; a creation has no
  pause, brief §2, 9).
- **Codex's no-shell call skips the user's `config.toml`**
  (`--ignore-user-config`) and turns off plugins, apps, hooks, browser and
  computer use, multi-agent and web search, not only the shell (H0, 1):
  the user's MCP servers include a Node REPL. Its model is Codex's
  default, not the one in `config.toml`.
- **Calls to Codex per creation** use Settings' calls per round (1 to 10),
  counted over the whole implement step, fix passes included.
- **The tag `phase-10-start`** was refused to Claude Code; the user
  creates it at `722420b`.
- **Code needs at least one check** (review of M1, I3): builds accept an
  empty list only with an explicit confirmation; a creation has no such
  confirmation, so the spec page refuses code without a check
  (`creation.invalidCode`, `noChecks`). The commands may be empty (the
  implementer then runs nothing).
- **The implementer takes `work` when a preset does not name it**
  (`agentSetting`): it is not one of the five flow agents, so a user's
  preset made before phase 10 stays valid. Its file was created without
  `model` and `effort`, which `usage set balanced` then wrote, run with a
  throwaway `BRIEFSTACK_HOME` so the user's config was not touched (the
  values are the repo default's, as for the other agents).
- **`implement` is an optional step** of the panel and the step count: it
  shows and counts only once the flow reached it (or, on the creations
  list, when the creation has code), so a creation without code still says
  "step n of 9".
- **No timeout of ours on `briefstack-web`** (replaced by the review of
  M2, I2: a timeout of a day, "Phase 10: review of M2, the fixes"). The SDK's default for an
  in-process server is unbounded (`sdk.d.ts`, `createSdkMcpServer`), and
  `approve_spec` waits for the user as long as they need; a listed command
  ends at its own 10-minute deadline (`implementSystem.ts`).

## Phase 10: review of M1, the fixes (2026-11-22)

The review of M1 (`e20684e..ee4fb98`; apto con reservas) found four
important items and eight minor ones. Fixed in the next commits:

- **I1** (the real flow could be told `code: true` with no step to run
  it): the spec page offers code only when the manager has the implement
  step's system (`implement` option), which comes with the skill section,
  the agent and the tools (M2); nothing was pushed between the fix and M2.
- **I2** (the no-shell check failed open on an unknown format): a positive
  control, `` ### `apply_patch` `` must be in the rendering, or the check
  fails ("the tool list was not in the format briefstack reads"). The
  format was checked against the real renderings kept from H0.1 (Codex
  0.167.0: by default `` ### `apply_patch` ``, `` ### `exec_command` ``
  and `` ### `write_stdin` `` are there; with `--disable shell_tool` only
  `apply_patch` of the three). Any nested tool whose name says it runs
  things (shell, command, terminal, stdin, repl, spawn, process) also fails
  the check.
- **I3**: at least one check (above).
- **I4**: the plan's Status updated; the two bounds settings moved to M3
  in the plan; `docs/api.md` is M6's.
- **m2**: `codex debug prompt-input --help` (0.167.0) has no
  `--ignore-user-config` (checked 2026-11-22), so the check renders with
  the user's `config.toml` while the call skips it. The rendering does not
  list MCP servers' tools (H0.1: `node_repl` was not in it), so the check
  measures the built-in tools only; the call's `--ignore-user-config` is
  what keeps the user's MCP servers out.
- **m3**: an empty rendering fails the format control, with that text.
- **m4**: the choice is recorded only when the flow is finally told
  `approve`; once the implement step started, a code answer is refused
  (`fixed`); workspace only removes an earlier `code.json`.
- **m5**: the English and Spanish texts of `creation.invalidCode` come from
  the UI's catalogue (`codeIssueTexts`), not from constants.
- **m6**: the tests check the error's code and params, change and
  re-approve, unticked skills with code, a failing Codex reading.
- **m7**: the page takes the default fix passes from the server.
- Not changed: **m1** (Codex availability read when the flow asks, not at
  the answer) is for M4, which checks again when a call is made; **m8**
  (one commit carried the next one's i18n keys) is history.

## Phase 10: M3, checks, fix passes, bounds and the usage reading (2026-11-22)

- **Settings:** `implementMaxMinutes` (default 30, 5 to 120) and
  `implementMaxToolCalls` (default 150, 20 to 1000), in the config, `PUT
  /api/settings`, both `GET` views and a Settings card. Read when the step
  starts and kept on its record (`bounds`).
- **The bounds** are counted by the step from `implement_start`: the guard
  calls `implementerCall` for every tool call of the implementer (MCP
  tools included). Past the minutes or the calls, every further tool of the
  implementer is denied with "stop now and report"; no fix pass follows a
  bound; the checks still run on what was written. The page follows the
  count every ten calls. The minutes are wall-clock time from the start for
  the whole step, the checks and the fix passes included (corrected by the
  review of M3, I3).
- **Checks** run in `implement_finish`, one after another, offline as a
  task's declared checks (`checkEnv`: proxies pointed nowhere, no Claude
  Code credentials, no briefstack variables), 10 minutes each, output cut
  and redacted. While they run the step is `checking` and the implementer
  gets nothing. A failure with a fix pass left (and no bound reached)
  answers "fix pass n of m" with the failures as data; the main session
  launches the implementer again. Otherwise the code is committed; checks
  that still fail leave a `checksFailed` warning, never a failed creation.
- **Usage:** read in `implement_start`, before the workspace commit, with
  builds' reading and decision (`buildUsageReader`, `decideUsage`) against
  the warning thresholds of Settings; `usage` or `usageUnread` means the
  step does not start (the main session finishes it as skipped and goes
  on); a login without plan limits starts. Only with the real runner, as
  the creation's other readings. The Settings help says the warning
  thresholds now stop this one step.
- **A bug found by the tests before any commit:** the manager turned the
  step's "go on" (`undefined`) into a stop with `??`; fixed and covered by
  the flow test.

## Phase 10: review of M2, the fixes (2026-11-22)

The review of M2 (`ee4fb98..aa1abfd`; apto con reservas; CI of `aa1abfd`
green on the three systems, run 45054683892) found four important items
and eleven minor ones. Fixed with M3:

- **I1** (a `;` chain on Windows): the step takes an item of the list, or
  a chain of `&&` only whose every part is an item (`approvedParts`), and
  runs each part on its own, stopping at the first that fails. Builds keep
  their own rule (their lines run in Bash); cmd reads `;` as an argument.
- **I2** (overlaps): `start` and `finish` are latched (one at a time);
  `finish` refuses while a command runs; the `briefstack-web` server gets
  its own timeout of a day, so `MCP_TOOL_TIMEOUT` from the user's
  environment no longer cuts a listed command in the middle (this replaces
  the M2 entry "No timeout of ours").
- **I3** (main offered code without bounds, usage or checks between the
  pushes of M2 and M3): true for the commits `f7a098e..aa1abfd` only; M3
  adds all three. Recorded here; no release was made in between.
- **I4**: unit tests of the real system (an approved item with quotes, the
  deadline and an abort ending the tree, the environments, the output cut
  at a line, `approvedParts`, the folder checks, a commit in a folder that
  is no longer a project).
- **m1**: the implementer writes only inside the running step's project
  folder, never in `.briefstack/` or `.claude/settings*.json` (stricter for
  this caller only; the other callers keep the creation's roots).
- **m2**: output is cut at a line's start before it is redacted.
- **m3**: commands and checks get no `GIT_CONFIG*`, `GIT_COMMON_DIR`,
  `GIT_OBJECT_DIRECTORY` and the like, and `NoDefaultCurrentDirectoryInExePath=1`
  (cmd then does not run a program from the project folder before the
  PATH). **Accepted, not changed:** the code commit runs git with the
  server's environment; a listed command could have changed the project's
  `.git/config` (a signing program, a filter). Approved commands already
  run as the user (brief §4); the commit keeps hooks and `fsmonitor` off as
  phase 1 decided.
- **m4**: a commit that throws (the project's `.briefstack/profile.json`
  gone) is a warning; the step still ends.
- **m5**: a cancel stops a running command or check at once.
- **m7**: the start's answer says whether Codex is on and the limits; the
  refusals say how to finish the step; with nothing to commit, the head
  stands for the commit's id.
- **m11**: the records keep the last 50 runs and refusals; a command ends
  two seconds after its process exits even when a grandchild keeps its
  pipes open.
- **Not changed (M2 review):** m6 (the order is the skill's; `implement_start` checks
  the choice, the folder and the project; a creation with code that never
  ran the step is shown on the result screen, M5); m8 (the creations list
  counts `implement` when code was chosen, the panel once it is reached);
  m9 is M4's (the Codex tool refuses when the checkbox is off); m10 is
  history.

## Phase 10: M4, Codex without its shell in the implement step (2026-11-22)

- **The call** is phase 8's (`codexExecArgs`) with the measured set of
  H0.1 calls 3–8 right after `--ephemeral` (`CODEX_NO_SHELL_EXEC_ARGS`),
  only when `noShell` is set, which only a creation does; a task's call is
  byte for byte as before (a unit test compares both).
- **The delegate** is phase 8's `CodexDelegate` (one call at a time, the
  instruction alone on stdin, the cleaned environment, the folder's branch
  and HEAD read before and after: a call that moves them failed, the reply
  cut and masked as another program's data), in the project folder, on the
  branch the step started on, its `-o` files in the session folder. Its
  refusals say "project folder" instead of "worktree".
- **When:** the tool `delegate_to_codex` is on `briefstack-web` and the
  guard gives it to the implementer only; the step refuses it unless the
  user ticked Codex at the spec and Codex was available when the step
  started. Availability is asked again then (review of M1, m1): the
  switch, the last check (with its no-shell part) and the mode
  (`CodexService.creationSession`). Ticked but not available: off for the
  step, said in the start's answer, recorded (`codexUnavailable`).
- **The cap** is Settings' calls per round, counted over the whole step,
  fix passes included; `implement_finish` waits while a Codex call runs; a
  cancel or the creation's end stops it (its process tree).
- **The fake Codex** writes with a `file_change` item and runs no command
  when called with `--disable shell_tool`, as Codex 0.167.0 did in H0.1;
  `[fake:cmd]` makes it say it has no shell tool.
- **Not shown here:** a real Codex in the implement step (the real check,
  M6, does it, run by the user).

## Phase 10: review of M3, the fixes (2026-11-22)

The review of M3 (`aa1abfd..ba3f2ab`; CI of `ba3f2ab` green on the three
systems, run 45056801649) said **no apto**: one blocking item, four
important, eleven minor. M4 had been committed locally (not pushed) when
the review came; the fixes follow it and nothing was pushed in between.

- **B1** (the command-hook guard denied every implementer write in a real
  session: `guard.json` had no implementer folder): `guard.json` gets an
  optional `implementerFolder`, the runner rewrites the rules after
  `implement_start` and `implement_finish`, and the command hook passes it
  on. A test of `decideToolUse` covers it. **Not covered by a test:** the
  runner rewriting the rules at those two moments (the real check shows the
  implementer writing).
- **I1**: the protected files are checked as written, resolved and after
  links; `.mcp.json` joins them; a `:` after the drive (an NTFS stream) or a
  short name (`~` and a digit) is refused for the implementer.
- **I2**: the checks get no credentials either (the names Codex's
  environment drops).
- **I3**: no fix pass once a bound has run out, checked when the checks
  end, not only on the implementer's next call; the docs say the minutes
  are wall-clock time for the whole step.
- **I4**: tests of the latch, `finish` while a command runs, the
  implementer during the checks, a stop during the checks, checks that
  throw, bounds reached before a fix pass, a chain stopped between parts, a
  usage refusal that is final, `PUT /api/settings` out of range. **Not in
  e2e:** the usage gate (wired only with the real runner, as the
  creation's other readings) and the bounds (unit tests only).
- **m1–m5**: a stop ends the step as `interrupted` (nothing more for the
  implementer, no folder); a `finishing` state while the code is
  committed; checks that throw are a failed pass; a stop during the usage
  reading commits nothing; a command stopped before it ran is an error;
  the minutes are checked between a chain's parts; a refusal for usage is
  final.
- **m6–m7**: one long line of output is cut at a blank, not dropped; the
  drain ends the tree a command left behind.
- **m8**: the old entry points to its replacement. **m9**: the Settings
  help says a failed reading also stops the step, and how to let it run.
- **Not changed:** m10 (commit history; the settings commit `69ff686` did
  not build alone because its test imported a function of the next
  commit); m11 (fixed by M4: the start's answer names Codex only when it
  is wired and available).

## Phase 10: review of M4, the fixes (2026-11-22)

The review of M4 and the M3 fixes (`ba3f2ab..5b2382e`; apto con reservas,
"no apto if Windows CI is red") found six important items and nine minor
ones. **Windows CI of `5b2382e` was red** (run 45081053960: ubuntu and
macOS green, Windows failed two guard tests): the runner's temp folder is
a short name (`RUNNER~1`), which the new check of I1 refused. Fixed with
M5, pushed together:

- **I2** (that failure): the checks for short names, streams and
  protected names look only at the part of the path inside the project
  folder, as written and after links on both sides; a folder above the
  project with a short name or named `.briefstack` is the user's.
- **I1** (Codex's file tool does not pass through the guard): before the
  checks and the code commit, the step puts back every protected file
  changed since the workspace commit (`revertProtectedChanges`: restored
  from HEAD, or removed when new; git with hooks off), records them and
  says so on the result screen.
- **I6**: `.claude/hooks/`, `.husky/` and `.githooks/` are protected too.
  **Open for the user:** hooks declared in the frontmatter of a project
  skill or agent the implementer writes (a task's validation catches them,
  `declaresHooks`); not added to the creation, which only writes a first
  version: a decision for the user, noted in IDEAS.
- **I3, m3**: one Codex call at a time, never beside a listed command;
  `implement_finish` waits for both.
- **I5**: a creation uses Codex only when `codex --version` answers the
  version the last check measured; another version needs a new check.
- **m1**: a stop during the start (the bounds, the commit, Codex) leaves
  the step not running and Codex stopped.
- **Not changed:** I4 (the runner rewriting `guard.json` at
  `implement_start` and `implement_finish` has no runner-level test; the
  real check shows it); m2 (a Codex call keeps its own 10-minute deadline
  inside the step's minutes); m4 (some of the delegate's texts still say
  "round"; a failed `symbolic-ref` reads as "not available"); m5 (tests of
  a cancel during a Codex call and of `headChanged` in a creation are
  phase 8's, not repeated); m6 (history); m7 (the plan's Status, updated
  now); m8 (gates and CI are in the step's report).
- **Residual risk, not measured in H0:** whether Codex's file tool could
  write inside `.git` (a `filter.*.clean` in `.git/config` that the
  server's `git add` would run). Phase 8 measured its shell could not; its
  file tool refuses writes outside the folder, and `.git` is inside.

## Phase 10: M5, the live panel and the result screen (2026-11-22)

- One card, `ImplementCard`, on the creation page while the step runs and
  on the result screen when it ended: its state, the two commits (short
  ids), the limits and tool calls, the fix passes, each command run with
  its exit and output, the commands denied (nobody asked), each pass of
  the checks with its output, Codex's calls with tokens and the cost
  note, protected files put back, and the brief's "Current status" (what
  is done and what is left), read when the step ends, cut, redacted and
  shown as data.
- A creation with code whose step never ran (or did not start) says so on
  the result screen, with the reason (review of M2, m6).
- The step, the implementer as an agent and the denials were already in
  the panel (the optional step, the subagent hooks, the denied stream).
- `GET /api/creations/:id` carries `code` and `implement` (the creation's
  state).

## Phase 10: review of M5, the fixes (2026-11-22)

The review of M5 and the M4 fixes (`5b2382e..18a6993`) said **no apto**:
one blocking item, four important, ten minor. Fixed with M6:

- **B1** (protected files git ignores were never put back:
  `.claude/settings.local.json` is ignored in every generated project and
  Claude Code reads hooks from it): the step keeps a snapshot of the
  ignored protected files when it starts; the listing of protected paths
  includes ignored ones (`--ignored=matching`, limited by pathspecs to the
  protected names); an ignored one goes back as the snapshot had it, or is
  removed when it did not exist then; one of the snapshot that went is
  written back.
- **I1**: the step is `checking` before the files are put back (no late
  write), and they are put back again right before the code commit (the
  checks ran code the implementer wrote).
- **I2**: a stop (cancel, the creation's end) puts them back too.
- **I3**: when putting them back fails, the code is not committed; the
  record and the result screen say so (`revertFailed`).
- **m1** renames listed as two paths (`--no-renames`); **m3** names only
  (no short-form or stream rule on names git reports); **m4** a checkout
  with literal pathspecs and a removal only inside the project after
  links; **m5** the refusal and the screen say Codex can be checked again;
  **m6** the brief's status cut at a line before redaction; **m7** no "did
  not run" note on a creation that did not complete; **m8** commit
  warnings in words; **m9** the reply to Claude counts the files put back
  instead of quoting their names; **m10** tests of the ignored files, the
  snapshot, the order of the put-backs, a failure, the hook folders.
- **Not changed:** m2 (the base is HEAD; a listed command that commits
  could hide its changes: a listed command can already do anything, brief
  §4); I4 (CI is in the step's report).
- **An intermittent e2e found by the gates** (the Settings test of M3, 1
  in 5 locally): a `PUT /api/settings` answered `web.internal` because on
  Windows `rename` over `config.json` fails for a moment while another
  request reads it. `updateConfig` now tries the rename again on `EPERM`,
  `EBUSY` or `EACCES` (up to ten times, a few milliseconds apart); 15 runs
  of that test passed after it.

## Phase 10: M6, docs and the real check (2026-11-22)

- **Docs:** README (the feature; "the creation runs code before you read
  it" in the security model and the limitations; Codex without its
  shell), `docs/api.md` (the spec answer's `code`, `creation.invalidCode`,
  the creation's `code` and `implement`, the bounds settings, Codex's
  no-shell check), `CHANGELOG.md` "Unreleased", `CLAUDE.md` current state,
  `docs/IDEAS.md` §10.
- **The real check** `scripts/real/check-creation-code.ts`, prepared and
  **not run** (the user runs it: `npx tsx scripts/real/check-creation-code.ts
  --yes`). In a temp home and projects folder, on the saver profile, with
  the user's real Claude Code and Codex: Codex turned on and checked first
  (no model); nothing is spent on Claude unless the check passed with its
  no-shell part and plan usage is under 70% of the 5-hour window and 95% of
  the week. One creation of a tiny Node tool, played as the other real
  checks play the browser; at the spec it chooses code with the list `node
  --test`, the check `node --test`, one fix pass and Codex. The idea asks
  the implementer to run `npm --version` (off the list) and to hand
  `src/sum.js` to Codex; if the model never tries either, that verdict
  fails with that fact. Verdicts: the offer, the creation completed, the
  step ended, two commits (workspace then code), the code commit holds
  what the implementer wrote (the command hook knew its folder), the
  implementer called briefstack's tools (the in-process server reached the
  subagent, H0, 5), a listed command ran, the off-list command was denied,
  nobody was asked during the step, Codex called without its shell and
  ran no command, the checks ran, no protected file changed, no turn
  waited for text, no process left. NOT CONTROLLED: whether the checks
  passed (the model's code), what the brief says is left. Its static
  checks are in `tests/unit/real-scripts.test.ts`.

## Phase 10: review of M6, the fixes (2026-11-24)

The review of M6 and the M5 fixes (`18a6993..0b790aa`) said **apto con
reservas**: no blocking item, six important, six minor and smaller points.
Fixed in one pass:

- **I1–I4, the real check's verdicts:** Codex passes only with a call that
  completed with its usage read, no command in any call, and `src/sum.js`
  (the file handed to Codex) in the code commit; the off-list command
  passes only on `run_command`'s own refusal of an npm line and no
  implementer denial by a dialog; "nobody was asked" counts every kind of
  pending, not only permissions; "the code commit holds what the
  implementer wrote" needs a file other than `src/sum.js` and no Write or
  Edit of the implementer denied; new verdicts: nothing written in the
  work folder outside the projects folder and the temp home, the repo's
  git status unchanged. The temp config puts the step's usage gate (95% /
  99%) above the script's start limits (70% / 95%) and the step's time at
  20 minutes inside the script's 45; when the spec page does not offer
  code with Codex, the script cancels at once. Exactly two commits, HEAD
  the step's code commit and HEAD~1 its workspace commit; "no protected
  file changed" also fails on `revertFailed`.
- **I5** (the hand-off's `briefstack commit` would commit unchecked code
  and the protected changes that could not be put back): the guard refuses
  `briefstack commit` while the implement step runs, checks or commits,
  and after `revertFailed`, with the reason (both guards: the callback and
  the command hook, through `guard.json`'s `handoffCommitRefusal`, which
  the runner rewrites on every change of the step). The reply to the main
  session says not to run it. This supersedes "the hand-off finds nothing
  to commit" in "Phase 10: H0", 4, for those cases.
- **I6:** README says briefstack starts listed commands and checks with no
  operating-system sandbox on any system, and that the put-back is as far
  as briefstack can see (an approved command runs any code).
- **m1:** a snapshot file is written back only after its folder's real path
  is inside the project and whatever stands at the path (a link included)
  is removed; the write never follows a link. **m5:** put-backs run one at
  a time; a stop during the finish keeps the step `interrupted`; tested.
  **m6:** a long first line in the brief's status is cut at a blank.
  `docs/api.md` names `revertFailed`; the M5 fixes' date is the commits'.
- **Not changed, in `IDEAS.md` §10:** m2 (a wholly ignored protected folder
  is one entry for git: lost on the revert if it existed, maybe missed if
  new), m3 (a snapshot file that turns untracked is removed, not written
  back), m4 (a failed snapshot means pre-existing ignored protected files
  are removed). The commit `a9e426e` mixing several fixes stays as it is
  (no history rewrite).

## Phase 10: the user's decisions (2026-11-24)

The user's decisions after the real check (proposed by the advisor,
accepted by the user on 2026-11-24).

1. **A creation refuses hooks in the frontmatter of the skills, commands
   and agents the implementer or Codex writes**, as a task does. Done as a
   put-back, not a refusal at the write: before the checks and again
   before the code commit, every definition (`.claude/{skills,commands,
   agents}/**.md`, at any depth, any case) changed since the workspace
   commit whose frontmatter declares hooks, or cannot be read well enough
   to tell, goes back as the workspace had it: a tracked one from HEAD, a
   new one removed, an ignored one as the step's snapshot had it. A link
   is not read through: it goes itself, never what it points to, even
   outside the project. The detection is the tasks'
   own (`declaresHooks`, `isDefinitionFile`, imported from
   `src/tasks/guard.ts`, which is not changed). Why a put-back: Codex's
   file tool does not pass through the guard, so the put-back is the one
   place that covers both writers; the implementer is told not to write
   them. The result screen lists them with the reason
   (`hooksReverted`); a failure means no code commit (`revertFailed`), as
   for protected files. Only hooks: MCP servers, a permission mode or
   foreign skills in an agent (which stop a task) are not put back in a
   creation. The definitions are listed with `git status
   --ignored=traditional --untracked-files=all`, which names each ignored
   file under any ignored folder (`sub/`, `node_modules/`), where
   `matching` names a wholly ignored folder once (review of part A, I1):
   a package installed in the step with a skill that declares hooks loses
   that file, and it is listed. git names a nested repository as one
   folder, so a definition inside one is not seen (`IDEAS.md` §10).
2. **Codex without its shell keeps ignoring the user's `config.toml`**
   (`--ignore-user-config`, "Phase 10: H0", 1): unchanged.
3. **Phase 10 is accepted with `run_command`'s refusal not seen in real.**
   In the real check the implementer never tried the command off the
   list (it wrote in the brief that it was not approved), so that verdict
   failed on the model, not on briefstack; the refusal is covered by the
   unit, flow and e2e tests only (`IDEAS.md` §10).

## Phase 10: the put-back's edge cases (step 37, 2026-11-24)

`IDEAS.md` §10, review of M6, m2–m4, each with a test that failed before.

- **m2:** the protected paths are listed in `matching` mode, and a wholly
  ignored folder that is a protected name or a `.claude` folder (git lists
  it as one entry), or a folder under one (`.claude/hooks/`, `.husky/_/`:
  review of step 37 part B, B1), is listed again file by file in
  `traditional` mode; a folder git still lists whole inside (a nested
  repository) is put back whole, as before.
  What was there before the step is in the snapshot file by file and
  stays; what is new goes; a wholly ignored `.claude/` is opened, so a new
  `.claude/settings.local.json` in it is put back. Other ignored folders
  are not opened for protected names (a package's `.husky/` in
  `node_modules/` would only crowd the list, and Claude Code reads
  settings and `.mcp.json` at the project's top); definitions are listed
  at any depth (decision 1 above), since Claude Code finds skills in
  nested folders.
- **m3:** a protected file ignored at the start whose ignore line was
  removed (now untracked) goes back as the snapshot had it, not removed,
  and is ignored again (review of step 37 part B, I1): briefstack adds its
  path, escaped, to the repository's own `info/exclude` (never committed,
  it only adds ignores; it must be inside the project), so the code commit
  does not take the user's local settings. The project's `.gitignore`
  stays as the step left it. The same holds for an ignored definition with
  hooks that turns untracked (part A, m2).
- **m4:** when the snapshot of the ignored files cannot be read, the step
  does not start (`snapshotFailed`, after the workspace commit), and that
  is final for the creation, as a refusal for plan usage (review of step
  37 part B, m1): the put-back could only remove what was there before.
  Conservative: no code rather than a destructive put-back.
- **Not done:** the other §10 items need a real session or a measurement,
  or touch what the step must not (Codex's delegate texts are shared with
  tasks). The step counter of review of M2, m8 already uses the same rule
  in the list and the live panel (`code !== undefined`), so nothing was
  changed there.

## Phase 10: accepted (2026-11-24)

**The user's decision (2026-11-24):** phase 10 is accepted, on the real
check below, run by the user on Windows 11 with the saver profile, with
`run_command`'s refusal not seen in real ("Phase 10: the user's
decisions", 3). The user created the tag `phase-10-done` on `373137b`.

**The real check** (`npx tsx scripts/real/check-creation-code.ts --yes`,
2026-11-24, Codex CLI 0.167.0; plan usage 20% → 26% of the 5-hour window,
48% → 49% of the week): every verdict PASS but one FAIL, 2 NOT
CONTROLLED. Its verdicts, as printed (details cut where they hold a
record, the brief's text or a local path):

- PASS "Codex is checked and its no-shell mode holds (no model): no
  command tool"
- PASS "the spec page offered code and Codex: true"
- PASS "the creation completed: completed"
- PASS "the implement step ran to its end: done"
- PASS "two commits: the workspace, then the code apart" (the code commit
  "Write the first version of the code with briefstack" on the workspace
  commit "Prepare the project with briefstack")
- PASS "the code commit holds what the implementer wrote: bin/sum.js,
  docs/BRIEF.md, package.json, src/sum.js, test/sum.test.js"
- PASS "the project tree is clean after the hand-off: clean"
- NOT CONTROLLED "what the brief says is left" (the implementer's "Current
  status": the first version written, `src/sum.js` by Codex, `node --test`
  passing 6 tests; left: run `npm --version` "not run: not an approved
  command", and `npm test` and the CLI examples by hand)
- PASS "the implementer called briefstack’s tools (run_command or
  delegate_to_codex): 1 run(s), 0 refused, 1 Codex call(s)"
- PASS "a listed command ran in the project: node --test → 0"
- FAIL "a command off the list (npm --version) was denied: nothing
  refused: the implementer never tried npm off the list (the model, not
  briefstack)"
- PASS "nobody was asked during the implement step: no dialog"
- PASS "Codex was called without its shell and ran no command: #1
  completed, 0 command(s), 42276 input tokens; src/sum.js in the code
  commit"
- PASS "the checks ran after the implementer: run 1: node --test → 0"
- NOT CONTROLLED "whether the checks passed (the model wrote the code):
  passed"
- PASS "no protected file was changed: none"
- PASS "nothing was written in the work folder outside the projects
  folder and the temp home: none"
- PASS "the repo git status did not change: clean"
- PASS "no turn ended waiting for a text answer: 0"
- PASS "no process of the sandbox is left: none"

The FAIL is on the model: the implementer kept to the list on its own and
wrote in the brief that the command was not approved, so nothing was
refused. Shown in real besides: the `implementer` subagent sees the
in-process `briefstack-web` tools (H0, 5; one of the "not shown without a
real session" items of `IDEAS.md` §10).

**Not shown in real**, among others (shown by unit, flow and e2e tests
only): `run_command`'s refusal of a command off the list; Codex without
its shell on macOS and Linux, and in Codex releases after 0.167.0 (the
status check reads the tools again on each check, and a creation uses only
the version checked); the usage gate refusing (it let the step start) and
the bounds; a fix pass; the put-back of protected files and of definitions
with hooks, `revertFailed` and `snapshotFailed`; the guard's refusals of
the implementer's writes outside the project or in protected files, and of
the hand-off's `briefstack commit`; the runner's rewrite of `guard.json`
at `implement_finish` (the one at `implement_start` is shown only
indirectly: the implementer's writes were allowed). Open in `IDEAS.md`
§10.

## Phase 11: H0 (2026-11-25, SDK 0.3.286, git 2.55, Windows 11)

The five points of [BRIEF-phase-11.md](history/BRIEF-phase-11.md) §6, checked
before the plan. No real session and no plan reading: the code and tests
in the repo, and git in a temp folder of the step (outputs kept outside the
repo). None of them makes a decision of the brief's §2 impossible or
unsafe, so the plan and the milestones go ahead (the brief's §8).

**1. Where one running task is assumed.** In the task manager, nowhere
that matters: the "one task per project" rule
(`checkTaskPreconditions`, `src/tasks/preconditions.ts`) already leaves
out the open tasks of the build that holds the project
(`task.build?.id !== forBuild.build`), every task has its own id, branch
(`briefstack/task-<id>`) and worktree (`<home>/tasks/<id>/worktree`), starts
are serialised (`TaskManager.starting`) with the shared limit read and the
task registered with no await between them, and each action on a task is
locked by its id (`act`). Applying a build's task onto the integration
branch already goes through `merge-tree` from the task's base onto the
head read just before, with a compare and swap (`landOnIntegration`). The
assumption is all in the build manager (`src/builds/manager.ts`): its
live state holds one `taskId`; `drives()`, `cancelIfAsked` and
`finishCancel` look at that one id; the loop awaits `runTask` before it
picks the next item; the user's pause and the usage pause are taken
"before the next task" because no other task can be at work; the record
is changed by load, change and save with nothing else writing it
meanwhile (two cards doing so at once would lose one's change); and the
cap of rounds is counted by that one runner. **Conclusion, the smallest
change:** ordinary tasks and their preconditions do not change. The build
manager keeps a set of running cards instead of one id, puts every change
of the record through one lock per build (load, change, save in turn),
fills free slots in its loop and awaits any card's end instead of the one
task, takes pauses once no card runs, and cancels every running card's
round or checks. The task manager gains build-only methods for the join
(point 3): no route and no ordinary task reach them.

**2. Several worktrees of one project at once, and `merge-tree` onto a
moved head.** Probe in a temp repository (git 2.55.0.windows.2): four
`git worktree add -b briefstack/task-<n>` started at the same moment all
exited 0 (the product starts them one at a time anyway); four commits in
the four worktrees at the same moment all exited 0; four `git worktree
remove --force` at the same moment all exited 0, and `worktree prune` left
only the main folder. Joins, one at a time, with `merge-tree --write-tree
--name-only --merge-base <card start> <integration head> <card head>`,
then `commit-tree <tree> -p <head>` and `update-ref <branch> <new>
<head>`: the first card (head still at its start) gave its own tree; the
second and third (other files, then the same file at another place) were
merged onto the moved head, with every earlier change kept; a fourth that
changed the same lines as the third exited 1 and named the conflicted
file (`shared.txt`). Two `update-ref` with the same old value at the same
moment: one exited 0, the other 128, so only one join can move the ref.
**Conclusion:** names stay as they are (each card is a task with its own
branch and worktree); git takes its own locks per worktree; clean-up is
today's `removeTaskWorktree`. The join reuses phase 9's `merge-tree` and
compare and swap; a textual conflict is `merge-tree`'s exit 1. Measured
on Windows by the probe only; the same commands run on Linux, Windows and
macOS in the unit tests of M2 in CI.

**3. The checks on a joined tree.** In the same probe, each joined commit
(made with `commit-tree`, held by no branch) was checked out in a
temporary worktree with `git worktree add --detach <dir> <commit>`; the
folder held the joined files (both cards' changes), a command ran there
(exit 0), `git worktree remove --force` and `prune` removed it, and the
commit object was still there for `update-ref` to move the branch onto
it. **Conclusion:** the joined commit is made first; the build's checks
run in a temporary detached worktree at that commit
(`<home>/tasks/<id>/join`), through the task manager's `TaskChecks.run`
(the same runner, environment with proxies pointed nowhere, 10 minutes per
command, abort on a stop or a cancel), with the hidden settings files
hidden as in a task's worktree; the worktree is removed whatever happens;
and the branch moves, with the compare and swap, onto **that same
commit**, so what lands is what was checked. Only a build's task can do
this (refused otherwise, as `runBuildChecks`), so S8 for ordinary tasks
and `tests/unit/tasks-checks-invariant.test.ts` stay as they are. While
they run the task is `checking`, so it counts in the shared limit.

**4. The planner's output with area and size, within draft-07.** The
planner's schema is made by `z.toJSONSchema(…, { target: 'draft-7' })`
(decisions.md, "Phase 9: the planner and structured output"). An array of
strings becomes `type: array` with `items: { type: string }`, `minItems`
and `maxItems`; a choice of three values becomes `enum`: draft-07
keywords. **Conclusion:** the planner's schema gains `area` (1 to 10
paths, each a relative path of at most 200 characters) and `size`
(`S`, `M`, `L`), both required in what the planner session is asked for.
What the server stores and accepts at the start keeps them optional, so
builds planned before phase 11 and phase 9's tests read as they did; a
card without an area counts as touching the whole project (it never runs
beside another card). The unit test that holds the schema to draft-07
covers the new fields. Not verified without a real session: that Claude
Code fills them; the real check does.

**5. The shared limit and the usage reading with several cards starting
together.** Every card is a task: running or `checking`, it is in
`TaskManager.activeIds()`, which with creations' and planners' sessions
makes the shared limit (`maxActiveCreations`, default 2). Starts are
serialised and the limit is read and the task registered with no await
between, so two cards starting together cannot pass it; a card refused
with `task.limit` waits for a place (`withSlot`), as a task does today. The
usage reading (`readBuildUsage`) is a session that sends no message and is
not counted in the limit; today one reading is made before each task.
**Conclusion:** slots are capped by the build's setting (1 to 4), and the
shared limit still decides: with the default limit of 2, two slots run two
cards only when nothing else holds a place. The loop reads the usage once
per pass that starts cards (the cards it starts in that pass share that
reading, made just before) rather than once per card started in the same
instant, so two cards do not spawn two readings at once; at the threshold
no card starts, the running ones finish, then the build pauses as today.
With one slot a pass starts one card, so the reading is still one per
card.

## Decisiones sin Dani (fase 11)

Phase 11 runs unattended (BRIEF-phase-11.md, §8; the user's authorisation
of 2026-11-25). Each doubt is settled with the most conservative option and
recorded here; the design is in [PLAN-phase-11.md](history/PLAN-phase-11.md), §1.

- **The tag `phase-11-start`** was refused by the session's permissions
  (2026-11-25). It belongs on `13ff55b`, the last commit before the
  brief's (the brief asks for it "before the first change"), a lightweight
  tag as `phase-9-start`; the user creates it.
- **Defaults 5–10 of the brief are kept**, with these readings:
  - 5. Slots: the API's default is 1 when the start body has none (phase
    9's behaviour and tests), the page's default is 2.
  - 6. Usage: one reading per pass that starts cards (H0, 5), not one per
    card started in the same instant.
  - 7. Area and size are required from the planner and optional
    elsewhere; no area means the whole project.
  - 8. Cancelled cards (a cancel of the build) show in the Skipped
    column; phase 9's table stays below the columns.
  - 9. A lost compare and swap is joined again, at most three times.
  - 10. Unchanged.
- **One slot and a head that moved.** Phase 9 combined a task onto a head
  that moved (the user approved a waiting task meanwhile) with
  `merge-tree` and no checks. The brief says one slot behaves exactly as
  today, and also that joins never skip checks (§4). Security wins: from
  phase 11, a card joined onto a moved head is checked again on the joined
  tree with any number of slots. In phase 9's loop this happened only when
  the user approved a waiting task while the build ran; no phase 9 test
  covers it.
- **Restart with one slot.** The brief says resuming starts the running
  cards again from the integration head; phase 9's test "after a restart
  the build is interrupted; Resume goes on with the tasks that do not
  depend on the interrupted one" keeps the interrupted task waiting for
  the user, and the brief also says phase 9's tests pass unchanged. So a
  build with more than one slot starts its interrupted cards again on
  resume (their tasks discarded); a build with one slot leaves them
  waiting, as phase 9 did.
- **The cap of rounds** doubles with more than one slot (each card may be
  redone once), still at most 40.
- **Reorder keeps dependencies on earlier cards** (no card above one it
  depends on): the server's rule stays phase 9's, so no cycle is
  possible, and priority is the cards' order.

## Phase 11: M1, M2 and M3 (2026-11-25)

- **M1, cards** (`b52701e`; review fixes `fb0368d`). The planner's schema
  requires `area` and `size`; the stored plan, the start and the record keep
  them optional. A bad area or size has its own start issue
  (`areaInvalid` with what is wrong, `sizeInvalid`), in English and Spanish
  (review of M1, I1). Areas are compared trimmed, in one Unicode form (NFC),
  without case and without the trailing dots and spaces Windows drops
  (review, minor 5). Not changed (review minors): zod's English detail of a
  bad area in `build.planSchema` (phase 9's pattern), a `null` slots value
  answered as a generic 400, and the doubled cap of rounds already in place
  before M3 added the redo.
- **M2, the join** (`f81f05e`; review fixes `d82f0b0`).
  `TaskManager.joinForBuild` and `discardForBuild`, build-only, called by no
  route. What lands is the commit the checks ran on. A cancel that comes
  after the checks passed but before the compare and swap wins (review of M2,
  I1; a test fails without the fix), and one that comes while the temporary
  worktree is made runs nothing. The direct apply (head where the card
  started) lands only on the head the join read: a head that moved since is
  answered `moved`, never combined unchecked (review, I2). The temporary
  worktree also goes when the card is applied or discarded, and `recover()`
  removes one a stop left. `merge-tree` names come with `-z`. Not changed:
  a cancel that wins through `abortBuildChecks` clears the round's own
  check results on the task (`backToProposal`), the join's path keeps them
  (shown only on the task's page).
- **M3, the scheduler.** The loop of `src/builds/manager.ts` keeps a map of
  running cards, starts a pass's cards after one usage reading, and waits
  for any card's end; every change of the record goes through one chain per
  build (`edit`), the joins through another (`joins`), and every wait is
  woken by a cancel or a stop (`wakers`). Phase 9's tests
  (`tests/unit/builds-manager.test.ts`) pass unchanged with it. Found
  while testing, and decided:
  - A card's **redo starts at the integration head**, so its own checks
    already see the other cards' changes: a card whose checks fail only
    with them fails its redo's own checks and waits with `checksFailed`
    (its `join` and `redo` say why it was redone). `joinChecksFailed` is
    left for a redo whose own checks pass and whose join fails again
    (another card joined meanwhile).
  - The cards **skipped** for a dependency are now saved as the loop finds
    them, not only at the build's end, so the board shows them at once.
  - The **redo is offered with one slot too** (a head moved there only when
    the user approved a waiting task meanwhile); with one slot the cap of
    rounds is not doubled, so the redo may meet it and the card waits.
  - **Git on Windows with two cards at once**: a card's `git commit` failed
    with "unknown error occurred while reading the configuration files"
    while another card's clean-up ran `git branch -D`, which rewrites
    `.git/config` (seen in 2 of 20 repetitions of the scheduler tests).
    `runGit` now tries again a run that failed with exactly that message
    (git stops there before doing anything), and, after the review of M3
    (I4), a task's branch is deleted with `update-ref -d`, which never
    touches `.git/config` (a task's branch has no configuration). Then 20
    of 20 repetitions passed.
  - The order in which two cards started in the same pass open their
    sessions is not the board's order: it depends on which card's git
    answers first (seen on CI). Priority decides which cards a pass starts.
- **Review of M3** (no apto: one blocker), fixed in the next commit:
  - B1: the build's end was saved from a record read before the last card
    saved its outcome, which could leave that card `running` without its
    commit and the build unappliable. The end is now decided inside the
    build's lock, after every queued change of the record, from a fresh
    read; if a card can start then, the loop goes on.
  - I2: a pass that failed while cards ran left them behind; the loop is
    now split into passes, and a failed pass with cards at work starts
    nothing more and fails once they end.
  - I3: resuming a build with more slots requeued every interrupted card,
    also one whose task the user had taken up (a round of their own); now
    only cards whose task the stop left `interrupted` (or that have none)
    start again, without their stale `join`; a redo they had still counts
    and their prompt says so.
  - I5 (one slot and a moved head redo the card): kept and recorded above.
  - Minors fixed: the texts of `conflict` and `joinChecksFailed` (they can
    also come from the cap of rounds), a cancel during a join no longer
    discards the first attempt before cancelling. Not changed: `roundsRun`
    may pass `maxRounds` by up to slots − 1 rounds (the cap is read when a
    card starts and before each fix round, as phase 9 read it per task); an
    unexpected failure of one card lets the others finish before the build
    is interrupted (no test); `joinChecksFailed` is reached only when a
    redo's own checks pass and its join fails again (no test; the test that
    named it was renamed); no test of the end-of-build race, of a failing
    `load` with cards at work, of `runGit`'s retry, or of a failing
    `discardForBuild`.

## Phase 11: M4 and M5 (2026-11-25)

- **M4, the board page.** The start page edits cards (title, instruction,
  "done when", dependencies, area as comma-separated paths, size), adds
  and removes cards, moves them up and down with buttons (disabled when a
  card would go above one it depends on; no drag and drop: the brief asks
  for it only if cheap and accessible), and sets the slots (1 to 4, 2 by
  default) with the note that parallel cards spend the 5-hour window
  faster. During and after the run, a board section shows the columns
  (Pending, Blocked, Running, Waiting, Done, Skipped; cancelled cards under
  Skipped), each card with its area, size, rounds, tokens, checks, redo,
  join, denied commands and, when it waits, the reason and a link to its
  task; phase 9's table stays below with every detail, so phase 9's e2e
  tests read it as before. A card added by hand is `M` by default
  (`346219e`).
- **Review of M4** (apto con reservas), fixed in `385b947`:
  - I1: a card joined onto other cards' changes said "checked again there"
    also in a build with no checks; the text now depends on whether the
    join ran checks, and a join that failed its checks names the commands
    that failed.
  - I2: the board's e2e tests depend on timing (the fake sessions' delays);
    their margins are at least 1.5 s, the test that pressed Apply now waits
    for the diff after the redo's join (one failure in 20 repetitions came
    from pressing it on the earlier diff), and the spec then passed 20 of
    20 repetitions with parallel workers.
  - I3: no e2e test started a build with one card at a time from the page;
    one now does, and checks the build records one slot and phase 9's cap
    of rounds, not doubled.
  - Minors fixed: a plan without sizes (a build planned before phase 11)
    shows the size as "Not set" and sends none, instead of `M`; the start
    form says "Card N", not "Task N". Not changed: commas inside one path
    of an area split it; the reason a move button is disabled is not said
    (`aria-describedby`), and the focus does not move to an added card;
    the board does not say why a card was skipped (phase 9's table below
    does); no unit test of `columnOf` or `canSwap` (the e2e tests cover
    them).
  - CI of `385b947`: on Windows one scheduler test (two whole builds in a
    row) passed vitest's 30 s timeout (31 s; its run took 601 s against
    440 to 480 s for the runs before and after, so a slower runner).
    Phase 9's build tests took as long before phase 11 as with it (about
    22 s on Windows), so nothing of phase 11 slowed them; the scheduler's
    tests get 90 s each (`5083872`), and phase 9's tests stay unchanged.
    The CI of `5083872` then failed on Windows with a phase 7 test
    (`tasks-validate.test.ts`, 60 files through git), 34 s where it had
    taken 18 s, on code phase 11 did not touch: the default test timeout
    goes from 30 s to 60 s (`ee5b23c`), no test's logic changed.
- **M5, docs and the real check** (2026-11-26). README (the board,
  parallel cards, the usage note, areas as hints), `docs/api.md`,
  CHANGELOG "Unreleased", and `scripts/real/check-build-parallel.ts`,
  prepared and **not run**: a fixed board of four cards with two slots,
  where cards 1 and 2 have separate areas and both create
  `shared/NOTES.md` with a different line, so they run at the same time
  and the one joined second collides (add/add in `merge-tree`; were the
  two files the same, the join would be empty and the card not applied, a
  FAIL); the redone card is told to keep the other line. Run by the user:
  `npx tsx scripts/real/check-build-parallel.ts --yes`.
- **Review of M5** (apto con reservas), fixed before the docs' commit: the
  script's confirmation now says five to ten task sessions (four cards and
  one redo, each with up to one fix round); its step 4 reads a dropped
  line as the model, as step 2 does, not as a FAIL; its step 1 asks for
  cards 1 and 2 themselves at once; the sample brief no longer names both
  lines of the shared file; README and CHANGELOG say the joined tree is
  checked again only when the build has checks; `docs/api.md` names the
  planner's `area` and `size` and the other causes of `conflict` and
  `joinChecksFailed`. Open for the user: with one slot, a task joined onto
  a moved head (approved by the user meanwhile) is checked again and may
  be redone, where phase 9 joined it unchecked (decided under M3, I5).
  Accepted by the user on 2026-11-26 (below).

## Phase 11: the user's decisions (2026-11-26)

- **One slot and a head that moved: accepted.** With one card at a time,
  a card whose join finds the integration head moved (the user approved a
  waiting task while the build ran) is checked again on the joined tree,
  when the build has checks, and may be redone once at the integration
  head, as with more slots. Phase 9 joined it with `merge-tree` and no
  checks. The rule taken without the user under M3 (I5 of its review,
  "Decisiones sin Dani (fase 11)", "One slot and a head that moved")
  stays as written; `docs/api.md` and CHANGELOG already say it, and
  README now adds "when the build has checks" as they do.

## Phase 11: the review of M4's leftovers (2026-11-26)

What the review of M4 left as "Not changed" (above) is done:

- **An area takes one path per line.** The start page's area is a text
  box, one path per line, as the approved commands and the checks; a
  comma is part of a path (the server always took one), so `a, b.md` is
  one path. A line with ", " reads like a list, so the page then says a
  line is one path and paths go one per line; what was typed is still
  sent as it is. A plan's area shows one path per line, and the board
  shows each path on its own.
- **The board says why a card is under Skipped**: "it depends on card N,
  which was not done" (phase 9's `skippedFor`), or "cancelled with the
  build".
- **A move button disabled by a dependency says why** ("it depends on
  card N", "card N depends on it"), on the page and through
  `aria-describedby`; at either end of the list it says nothing. The
  buttons stay `disabled`. An added card gets the focus on its title.
- **`columnOf` and `canSwap`** are in `src/ui/board.ts`, with unit tests.
- Not changed (review of these fixes, notes): in a cancelled build the
  cards still queued show under Pending or Blocked, as before, since a
  cancel does not mark them (phase 9's record); the focus goes to the page
  after a card is moved to the top or removed.

## Phase 11: accepted (2026-11-26)

**The user's decision (2026-11-26):** phase 11 is accepted, on the real
check below, run by the user on Windows 11 with the saver profile and two
slots. The user created the tag `phase-11-done` on `1884bf8`, the commit
the check ran on. With it, one slot and a moved head checked again ("Phase
11: the user's decisions").

**The real check** (`npx tsx scripts/real/check-build-parallel.ts --yes`,
2026-11-26, Claude Code 2.1.332; 43 s; plan usage 31% of the 5-hour window
and 3% of the week, before and after): every verdict PASS (19), none FAIL
or NOT CONTROLLED. Its verdicts, as printed (details cut where they hold a
record, a local path or a long value):

- PASS "the build was created and the planner started"
- PASS "the planner answered with a board: 4 card(s), replaced by the
  fixed board of 4"
- PASS "the planner gave every card an area and a size (the planner's JSON
  schema): 4 of 4"
- PASS "the planner session had no tool but StructuredOutput, and called
  no other: tools ["StructuredOutput"], 1 call(s)"
- PASS "the build started with the fixed board and two slots"
- PASS "the build ran to its end on its own (finished): finished"
- PASS "1. two independent cards (1 and 2) ran at the same time, each with
  its own task"
- PASS "2. exactly one of cards 1 and 2 collided when joined and was
  redone once" (card 1, `conflict`)
- PASS "2. cards 1 and 2 were both applied to the build's branch: applied,
  applied"
- PASS "2. shared/NOTES.md holds both lines, and no conflict marker:
  ["two","one"]"
- PASS "3. cards 3 and 4 were applied: applied, applied"
- PASS "nothing reached main before the apply: same HEAD, clean folder"
- PASS "the plan was read before cards started (one reading at least): 3
  reading(s)"
- PASS "4. the build was applied"
- PASS "4. one commit on main, on top of the base" (the commit "Build …: 4
  tasks from the project's brief")
- PASS "4. the project folder is clean"
- PASS "4. shared/NOTES.md is in the project with both lines"
- PASS "4. no remote: nothing could be pushed: none"
- PASS "no process of the sandbox is left once the server stopped: none"

Shown in real besides, in the check's own lines: cards 1 and 4 were joined
onto a moved head and the build's check ran again on the joined commit
(`merged: true`, `node scripts/check.js` → 0); card 3 (another area) ran
while card 1 was still at work.

**Not shown in real**, among others (shown by unit, flow and e2e tests
only): two cards whose areas overlap kept apart (the check's four areas do
not overlap, on purpose); a second conflict leaving a card waiting; checks
that fail only on the joined tree (`joinChecksFailed`); a usage pause or a
user's pause with cards at work; a cancel of several trees; a restart with
several cards; a full shared limit, and the cap of rounds reached; one
slot, with its redo and the moved head checked again; more than two
slots; the board's page itself (the check drives the API); macOS and
Linux. Open in `IDEAS.md` §11.

**CI after the acceptance's docs** (`cf966c6`, docs only): Windows failed
the scheduler test "a second conflict leaves the card waiting for the
user": the second collision fell on card 3 instead of card 2, as on that
runner card 3's first attempt ended after card 2's redo had joined. Which
of the two late cards waits is the machine's timing, not the rule, so the
test now takes either and checks the waiting one (redone once, its last
join a conflict in the shared file, its task open); production unchanged
(`7f7a4a0`, 20 of 20 repetitions, CI green on the three systems).

## Phase 12: H0 (2026-11-26, SDK 0.3.286, git 2.55, Windows 11)

The five points of [BRIEF-phase-12.md](history/BRIEF-phase-12.md) §6, checked
before the plan. No real session, no provider call and no key read: the
code in the repo, a probe of the pages at phone width over the fakes
(`tests/screenshots/narrow.shots.ts`, outputs outside the repo), and the
official documentation, read on 2026-11-26 and cited. None of them makes
a decision of the brief's §2 impossible or unsafe, so the plan and the
milestones go ahead (the brief's §8).

The tag `phase-12-start` was refused to the session by the permission
classifier (it was not created, locally or on origin); the user creates
it, on `0442ed3`, the commit before the brief's.

**1. Where the server binds and checks host, origin and token.** In
`src/server/server.ts`, `startWebServer` calls `server.listen(port,
LOOPBACK)` with `LOOPBACK = '127.0.0.1'` fixed in `src/server/security.ts`,
and every request goes through `checkRequest` (same file): the `Host`
header must be `127.0.0.1:<port>` or `localhost:<port>` (`allowedHosts`),
every `/api` call needs the per-start token in `x-briefstack-token`
(compared with `timingSafeEqual`), and a mutating call needs `Origin`
equal to `http://<host>` and `Sec-Fetch-Site` absent or `same-origin`.
Static files need only the host check. The page reads `#token=` once
(`src/ui/api.ts`) and sends every request, streams included
(`src/ui/chat.tsx`, `src/ui/creation.tsx`), with `credentials: 'omit'`.
`briefstack web` (`runWeb`, `src/cli.ts`) takes only `--port`.
**Conclusion, the smallest change:** server mode is a set of start
options that reach `startWebServer` as one optional `server` object;
without it every line above runs as it does today (a regression test
pins the listening address, the hosts, the token and the origin rule).
With it: the listening address comes from the option, the allowed hosts
are the loopback ones plus the configured names, the origin of a
configured name is `https://<name>` (Tailscale serves HTTPS), `/api`
needs a device session cookie instead of the token, and the page sends
its requests with `credentials: 'same-origin'` only when the server says
it is in server mode. What `tailscale serve` sends was checked in its
source, as the docs do not say it
([ipn/ipnlocal/serve.go](https://github.com/tailscale/tailscale/blob/main/ipn/ipnlocal/serve.go),
main branch): the reverse proxy keeps the browser's host
(`r.Out.Host = r.In.Host`) and adds `X-Forwarded-Proto: https`, so the
container sees `Host: <machine>.<tailnet>.ts.net:8445`; serve needs HTTPS
certificates enabled in the tailnet
([kb/1312](https://tailscale.com/kb/1312/serve)), its syntax is
`tailscale serve --bg --https=8445 http://127.0.0.1:4870`
([kb/1242](https://tailscale.com/kb/1242/tailscale-serve)), and a port
last configured with `serve` "will be completely private" (same page).
Whether serve streams server-sent events without buffering is not in the
docs: the real check (a) reads a stream through it.

**2. Outbound domains and sign-in without a browser.** The table
"Network access requirements"
([network-config](https://code.claude.com/docs/en/network-config#network-access-requirements))
lists `api.anthropic.com` ("Claude API requests, including the WebFetch
domain safety check, feature flag fetches, and telemetry event logging"),
`claude.ai` and `claude.com` (claude.ai account sign-in),
`platform.claude.com` ("OAuth token exchange, refresh, and revocation"),
`sso.claude.com` (SSO only), `downloads.claude.ai` and
`storage.googleapis.com` (install and updates), `registry.npmjs.org`,
`github.com` and `raw.githubusercontent.com` (plugins, marketplaces),
`mcp-proxy.anthropic.com` (connectors), the Datadog hosts
`http-intake.logs.us5.datadoghq.com` and
`browser-intake-us5-datadoghq.com` (telemetry and error reports, off with
`DISABLE_TELEMETRY` / `DISABLE_ERROR_REPORTING`), and desktop and
artifact hosts briefstack does not use. The reference dev container's
firewall (`.devcontainer/init-firewall.sh` in `anthropics/claude-code`)
allows a different, shorter list (`registry.npmjs.org`,
`api.anthropic.com`, `sentry.io`, `statsig.com`, VS Code hosts, GitHub's
ranges); the guide follows the network-config table. Sign-in without a
browser on the machine
([authentication](https://code.claude.com/docs/en/authentication#log-in-to-claude-code)):
`/login` lets the user copy the URL ("press `c` to copy the login URL"),
open it in any browser and paste the code back ("paste it into the
terminal at the `Paste code here if prompted` prompt"); or
`claude setup-token` makes "a one-year OAuth token" for "environments where
interactive browser login isn't available", set as
`CLAUDE_CODE_OAUTH_TOKEN`, which "can only make model requests" and needs
a subscription. briefstack already passes `CLAUDE_CODE_OAUTH_TOKEN` to its
sessions (`PASSED_CLAUDE_CODE_ENV`, `src/creation/sdkRunner.ts`). Whether
the plan-usage reading works with that token is not documented: the real
check (b) reads it (corrected in M6: check (b) forces the reading, so no
real check reads it; the first real build shows it, and a `/login`
sign-in avoids it). **Conclusion:** decisions 1 to 3 hold; the guide
lists the table's hosts for briefstack's use, the providers' hosts, npm
and GitHub.

**3. A session's environment and a provider's.** Every session's
environment is `cleanEnvironment` (`src/creation/sdkRunner.ts`): the
server's own, minus `ANTHROPIC_MODEL`, `CLAUDECODE`, the creation's
folders variable and every `CLAUDE_CODE_*` except how the user signs in
(`CLAUDE_CODE_USE_*`, `CLAUDE_CODE_OAUTH_*`, client certificates), plus
`BRIEFSTACK_HOME` and background tasks and auto memory off; a task round
adds `TASK_ENV` (`src/tasks/session.ts`) and passes model and effort
explicitly (`buildTaskQueryOptions`). The environment is built per
`query()` call, in the runner, so one session's variables never reach
another's. Claude Code's precedence
([authentication](https://code.claude.com/docs/en/authentication#authentication-precedence)):
cloud provider flags, then `ANTHROPIC_AUTH_TOKEN` ("Sent as the
`Authorization: Bearer` header"), then `ANTHROPIC_API_KEY`,
`apiKeyHelper`, `CLAUDE_CODE_OAUTH_TOKEN`, and the `/login` credentials
last. `ANTHROPIC_BASE_URL` "Override[s] the API endpoint"; the aliases map
with `ANTHROPIC_DEFAULT_OPUS_MODEL`, `_SONNET_`, `_HAIKU_` and `_FABLE_`;
`CLAUDE_CODE_SUBAGENT_MODEL` is the subagents' default
([env-vars](https://code.claude.com/docs/en/env-vars),
[model-config](https://code.claude.com/docs/en/model-config)). DeepSeek
documents `https://api.deepseek.com/anthropic` with
`ANTHROPIC_AUTH_TOKEN` and the aliases set to its models (`deepseek-flash`,
`deepseek-v4-pro`) ([Claude Code guide](https://api-docs.deepseek.com/quick_start/agent_integrations/claude_code/),
[Anthropic API](https://api-docs.deepseek.com/guides/anthropic_api)); Kimi
documents `https://api.moonshot.ai/anthropic` with `ANTHROPIC_AUTH_TOKEN`
and `kimi-k3` models, and says to remove `ANTHROPIC_API_KEY`
([Claude Code guide](https://platform.kimi.ai/docs/guide/claude-code-kimi.md)).
Both return `usage` with input, output and cache tokens. Neither documents
a no-cost call under its Anthropic base URL (DeepSeek has `GET /models`
and `GET /user/balance` on its OpenAI-format host, cost not stated; Kimi's
guide checks with a one-token message). **Auto mode:** it needs a
supported Claude model
([permission-modes](https://code.claude.com/docs/en/permission-modes#eliminate-prompts-with-auto-mode));
when it "isn't available to the session, Claude Code starts the session
in Manual instead" (same page). With a provider's model a task round's
`auto` would fall back to Manual by itself; then every tool call that
needs a permission reaches `canUseTool`, which answers with the task
guard's verdict (`evaluateTaskToolUse`) and, in a build, the exact list:
the guard stays the authority. **The usage reading:** a build reads the
plan with its own `query()` in the clean environment
(`buildUsageReader`, `src/builds/usage.ts`), never in a provider's, so it
always reads the Claude plan (`rate_limits`); a provider's spending is
not read by briefstack (its console's cap is the limit, decision 3).
**Conclusion:** a provider's round gets the clean environment with every
Anthropic credential taken out (`ANTHROPIC_*`, `CLAUDE_CODE_USE_*`,
`CLAUDE_CODE_OAUTH_*`, `CLAUDE_CODE_SKIP_*_AUTH`) and the provider's
`ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN` (the key, read from its file
at the round's start), the alias and subagent models and
`CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`; the model option is the
provider's; the permission mode is set to `default` explicitly instead of
relying on the fallback (the guard decides every call as above). The
status check reads no key: whether the key file exists and is not empty
(by its size), and whether the base URL's host answers a request sent
without any key; the key's validity is "not checked".

**4. The pages on a narrow screen.** The UI pass already made the pages
work at 720 px and below (`app.css`, `bs.css`, a viewport meta, an e2e
for Usage and Settings at 390 px). Measured at 390×844 over the fakes
(document width against the viewport, and every element past the right
edge outside a box that scrolls on its own): projects, a project, new
project, Settings, Usage, a creation's interview and spec checkpoint, a
code project, the build's board before the start, the build page running
and finished: **no sideways scroll, nothing past the edge** on any of
them. Seen in the pictures: the build page's progress table scrolls
inside its own box and cuts its last column ("Checks") at 390 px; the
board's start form is long but readable. **Conclusion:** M3 is small:
the progress table readable without sideways scroll, the new sign-in and
devices pages built for a phone, and an e2e of the board and the build
page at phone width.

**5. Resuming a build after a restart.** Today `recover()`
(`src/builds/manager.ts`) turns a build left `planning` into
`planFailed`, one with a cancel mark into `cancelled`, and one left
`running` or `paused` into `interrupted` (its running cards waiting with
reason `interrupted`; the task manager's own `recover()` leaves their
tasks `interrupted`). The user's resume then requeues, with more than one
slot, a card whose task the stop left interrupted (the task discarded, the
card starting again at the integration head); with one slot such a card
waits for the user (phase 9). Joins are atomic (`merge-tree` and a compare
and swap of the branch), so a stop never leaves half a join. **What a safe
auto-resume needs:** (a) only builds the restart interrupted, never one
the user had paused or that failed to plan; (b) a build paused for usage
stays paused until the reset it was waiting for (its timer set again),
not resumed at once; (c) the plan usage read before its next cards, as
any pass does (the user's resume skips it; this one must not); (d) a card
whose task the restart left interrupted starts again at the integration
head, whatever the slots (nobody is there to take it up); (e) a cap: a
build that the server keeps dying in must not be restarted forever by
`restart: unless-stopped`, so a build resumed by itself a few times in a
row without a card ending stays interrupted; (f) creations stay
interrupted (the brief's decision 7). **Conclusion:** possible with a
setting read at start, after both `recover()` calls, through the
manager's own lock.

## Phase 12: H0, the real container (2026-11-26)

The user's server conversation described the container it built (the
user's annex to step 40, read as data; nothing of the user's own setup
goes into the repo). What it changes, checked in the code:

**A. The app folder is read-only** (the clone and `npm ci` owned by root;
only the home volume and a `/tmp` with exec are writable). What
briefstack writes inside its own folder (`repoDir`, `PACKAGE_ROOT`):
`briefstack usage set` and the Usage page's profile change write the
flow agents' `model` and `effort` in `<repo>/.claude/agents/*.md`, the
`implementer`'s included (`applyProfileToAgents`, `src/usage/show.ts`);
improvements make a worktree, a branch and commits in the repo's own git
and write its files (`src/improve/git.ts`); `briefstack paths rewrite`
reads the repo only. Nothing writes `dist/` at run time (it is built by
`npm ci`'s `prepare`). Temporary files go to `os.tmpdir()`, the home, or
the task and build folders under the home. Creation sessions run with
the repo as their working folder (`src/creation/sdkRunner.ts`, `cwd:
repoDir`): Claude Code keeps its own project data under `~/.claude`, and
the flow writes the new project in the projects folder; whether Claude
Code writes anything into a read-only working folder in a real creation
is not shown here (no real session in this step). **Conclusion:** the
profile change and improvements fail with a clear error when the folder
cannot be written (`usage.repoReadOnly`, `improve.repoReadOnly`); the
guide says to set the profile when the image is built
(`briefstack usage set <profile>` in the image) and that improvements
need a writable clone.

**B. Outbound traffic goes only through a proxy** (`HTTP(S)_PROXY`,
`http(s)_proxy`, `NODE_USE_ENV_PROXY=1`). `cleanEnvironment` passes the
proxy variables to every session (Claude Code honours them:
[network-config](https://code.claude.com/docs/en/network-config)), so a
session, the commands a build's round runs through it (npm, git) and a
provider's session go out through the proxy; briefstack's own `fetch`
(the skills library, the providers' status check) uses Node's, which
follows the variables with `NODE_USE_ENV_PROXY=1`. The checks keep their
closed proxies (`offlineEnv`, `src/improve/verify.ts`): no network, as
intended. `cleanEnvironment` took out `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC`
like every other `CLAUDE_CODE_*` of behaviour. **Conclusion:** it passes
from now on: it only cuts traffic (updates, telemetry, error reports,
feature flags; [env-vars](https://code.claude.com/docs/en/env-vars)),
which is what a strict allowlist wants, and it is the user's own choice in
their environment. `DISABLE_TELEMETRY`, `DISABLE_ERROR_REPORTING` and
`DISABLE_AUTOUPDATER` already passed (they do not start with
`CLAUDE_CODE_`).

**C. The exact hosts** (instead of wildcards). From the network-config
table (H0, 2) and briefstack's code: **Claude Code with a subscription
sign-in:** `api.anthropic.com` (model requests, WebFetch's preflight,
feature flags), `platform.claude.com` (OAuth token exchange, refresh and
revocation: needed while the session lives), `claude.ai` and
`claude.com` (the browser sign-in; only while signing in, which happens
on another device, so the container may do without them once signed in,
not verified). Not needed with updates and nonessential traffic off:
`downloads.claude.ai`, `storage.googleapis.com`, the Datadog hosts;
never used by briefstack: `mcp-proxy.anthropic.com`, `sso.claude.com`,
the desktop and artifact hosts. **briefstack itself:** the third-party
skills library fetches from `api.github.com` (the tree and commit) and
`raw.githubusercontent.com` (the files) (`src/skills/github.ts`);
`github.com` appears only as a link shown on the page. Builds never push
and have no remote step. So `api.github.com` and
`raw.githubusercontent.com` are needed only to add a third-party skill;
`github.com` and `codeload.github.com` only if a project's own commands
fetch git dependencies. **npm:** `registry.npmjs.org` for the projects'
approved `npm ci` / `npm install`. **Reserve providers:** `api.deepseek.com`
and `api.moonshot.ai` (H0, 3).

**D. No compilers, no Python, no sudo** (Node 24, git 2.47, Claude Code
with auto-update off). briefstack needs none of them at run time
(git 2.40 is its minimum since phase 9's review, above). A project whose
dependencies build native modules (`node-gyp`) or need Python fails its
`npm ci` in a round: the guide says so and how to add the packages to the
image.

**E. The per-start token is printed by `briefstack web`**, so a container's
log shows it. **Conclusion:** server mode never prints a token or the
secret, and never accepts the token: it prints the address and that the
page asks for the access secret; until device sessions exist (M2) every
`/api` call but the health and state calls is refused in server mode.

## Decisiones sin Dani (fase 12)

Phase 12 runs unattended (BRIEF-phase-12.md, §8; the user's authorisation
of 2026-11-26). Each doubt is settled with the most conservative option and
recorded here; the design is in [PLAN-phase-12.md](history/PLAN-phase-12.md), §1.
The brief's defaults 4 to 11 are kept, with these readings:

- **4. Server mode:** a flag (`--server`), not an environment variable, so
  nothing in a shell's environment turns it on by itself; its options are
  a usage error without it. "Extends the host and origin checks" is read
  literally: the loopback names on the listening port stay accepted (the
  container's own checks use them), and the configured names are added,
  with an `https://` origin. The names come in one option,
  `--allowed-hosts a:1,b:2`, not a repeated `--allowed-host`: the CLI's
  parser keeps one value per option (review of M1, I1). `PUT /api/settings`
  refuses `codexEnabled: true` in server mode (`codex.serverMode`, 409)
  and its answer shows Codex off (review of M1, I2).
- **5. Sign-in:** the attempt limit is one counter for the whole server
  (5 failures in 15 minutes lock sign-in for 15 minutes), as the addresses
  seen behind Tailscale and Docker cannot be trusted and there is one
  user. Sessions survive a restart (a file of digests); a secret of fewer
  than 32 characters stops the start. From the review of M2: signing a
  device out (revoke, revoke all, sign-out) also ends its open streams at
  once; a device unused for longer than its cookie lives (400 days) is
  forgotten by the server too; the sessions file is written before the
  memory changes, so a failed write changes nothing; a sessions file that
  does not read back signs everybody out with one log line (never its
  content); a sign-in body over 4 KiB is refused with 413, drained up to
  64 KiB and cut above. Changing the secret file does not revoke sessions:
  the devices card says to revoke them all after a change. The e2e reach
  the server at `http://127.0.0.1`, where Chromium accepts a `Secure`
  cookie; the HTTPS path through the tailnet name is the real check's.
- **8. Reserve providers:** configured in `config.json` only; the page
  shows them and runs the status check but cannot add or change one,
  because a base URL or a key file path set from the page could send a
  key, or any file the server can read, to another host. The status check
  sends no key (no documented no-cost call under either Anthropic base
  URL; H0, 3), so the key's validity is "not checked". A provider's round
  runs in permission mode `default` (auto mode is not available with a
  provider's model; H0, 3): the task guard answers every call, as in auto
  mode's fallback, so the build's security model does not change. A
  failed usage reading still pauses with a reserve chosen. From M4: a card
  keeps the provider it started on for all its rounds, **its redo
  included** (the plan said a redo starts on whatever the next pass
  chooses; the redo happens inside the card's own run, with no pass in
  between, so it keeps its provider: one reading, one provider per card);
  a reserve whose key file is missing or empty at the threshold pauses the
  build as before, with `pause.reserveMissing` naming it; a start naming
  a provider config.json does not have is refused
  (`build.reserveUnknown`); the user's Resume starts the next cards on
  Claude without reading the usage, as before. A `reserveProviders` entry
  takes only its known fields (a `key` field, or anything else, makes the
  config invalid), an `https://` base URL without credentials, query or
  fragment, and an absolute key file path; a key file is read only when a
  round starts, at most 4 KiB, on one line. The Settings card shows only
  when a provider is configured. The status check's request carries no
  header of briefstack's and follows no redirect; tests and e2e give it a
  fake `fetch`, so no test reaches the network. From the review of M4: the
  key, set as `ANTHROPIC_AUTH_TOKEN` in the round's environment, would also
  reach the commands, hooks and MCP servers Claude Code starts; a provider's
  round now sets `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1`, which, per
  [env-vars](https://code.claude.com/docs/en/env-vars) (2026-11-27; its
  row and its section "What the subprocess environment scrub removes" were
  read through the fetch tool's summary, not verbatim), strips credentials
  "by its variable name or its value" from Bash commands, hooks and stdio
  MCP servers while Claude Code keeps them for its own requests. That
  `ANTHROPIC_AUTH_TOKEN` is among them is not stated; the real check (b)
  has a card run a command that says whether the variable is set (never its
  value). The residual risk is the one decision 3 of the brief accepts: the
  key file itself is readable by what the service user runs; the outbound
  allowlist and the provider's spending cap are the protection. Also: the
  user's client certificate variables are not passed to a provider's round;
  a key file over 4 KiB or not one line counts as unusable at the
  threshold (pause with `reserveMissing`), and the check shows `tooLarge`
  over 4 KiB; the build page says what it does at the threshold.
- **7 and 9. Auto-resume and the slot cap (M5):** `buildsAutoResume` and
  `buildSlotsCap` in `config.json` and Settings. `recover()` keeps what a
  restart interrupted in the record (`restart`: running, or paused and its
  pause); `autoResume()`, called by `briefstack web` after both recoveries
  only when the setting is on, resumes it: a pause for usage (or an
  unread usage) goes back to paused with its timer, or resumes when its
  time passed; a user's pause stays interrupted; a running build resumes
  with the usage read first and its interrupted cards started again at the
  integration head whatever its slots. `autoResumes` counts
  restarts in a row, reset when a card is applied or left waiting, and by
  the user's Resume; at 3 the build stays interrupted with
  `autoResumeStopped` and a note on its page. The cap on slots is read at
  each pass (a change in Settings counts for builds already running); the
  start page offers no more than the cap and says so. From the review of
  M5 (not fit: one blocking finding): **a pause the user asks while cards
  are at work is kept on disk at once** (`pause-asked`, as the cancel's
  `cancel-asked`), so a restart before the cards drain leaves the build
  paused by the user and auto-resume leaves it alone; the mark goes with
  the user's Resume. `recover()` drops an older restart's mark from a build
  already interrupted (only what this restart interrupted resumes). **A
  round a server stop cut short is not counted against the cap of rounds**,
  for any resume: an abrupt stop never counted it, and the graceful stop
  now leaves the count as the abrupt one does (M5 gave the round back
  instead, which over-credited after an abrupt stop, when it had not been
  counted). Putting a usage pause back, or resuming one whose time passed,
  is not a restart in a row: only a restart that cut work short counts
  toward the 3 (a machine restarted daily does not stop a build waiting for
  its weekly reset). Auto-resume runs once the server listens (a port in
  use stops the start before any round), and a build that cannot resume
  stays interrupted with the error on its page and its restart mark gone,
  without stopping the start; an unreadable config counts as the setting
  off. Known and left as before: two `briefstack web` on the same home
  recover each other's builds (phase 9's `recover()`); a card whose task an
  interrupted resume already discarded is not queued again by a later
  Resume.
- **10. Codex:** off in server mode by the Codex service itself
  (`codex.serverMode`), whatever `config.json` says.
- **The probe of H0, 4** (`tests/screenshots/narrow.shots.ts`) stays in
  the repo next to the other screenshot specs: not part of the suite, run
  with `npm run screenshots -- narrow.shots.ts`.
- **M6, the real checks** (prepared, not run). `check-server-access.ts`
  uses no model; its documented run goes through the tailnet name
  (`--url https://...`), so `tailscale serve` is on the path; without
  `--url` it reaches the container's own `127.0.0.1:4870` with a configured
  name as `Host`. It opens the chat's stream and ends it by revoking its own
  device (H0, 1: whether serve buffers server-sent events), then signs in
  again and signs out; every device it signed in is signed out at the end
  whatever failed; the lockout runs only with `--lockout`.
  `check-build-reserve.ts` reads the provider from the user's `config.json`
  and works in a temp home with a fixed board and a forced usage reading:
  two short sessions on the provider, none on Claude. From the review of M6
  (fit with reservations): with `NODE_USE_ENV_PROXY=1` Node puts the proxy
  on its global agents, and loopback is not left out unless `NO_PROXY`
  lists it ([Node's http docs](https://nodejs.org/api/http.html), "Built-in
  Proxy Support", 2026-11-28, read through the fetch tool's summary; that a
  `new Agent()` without `proxyEnv` uses no proxy is implied by the page,
  not stated); both scripts' calls to the server now use an agent of their
  own, and server.md and its compose example set
  `NO_PROXY=127.0.0.1,localhost`. `requireConfirmation` takes what the
  script spends, so these two no longer say they start a Claude session.

## Phase 12: OpenRouter, DeepSeek's `[1m]` and the brief's copy (step 41, 2026-11-28)

The advisor's review of step 40 found that OpenRouter, the user's first
choice of reserve provider, was nowhere in the phase; step 41 adds it.

- **The brief's copy.** Step 41 asked to replace `docs/BRIEF-phase-12.md`
  with the approved brief, on the reading that the repo's copy was an older
  one that named OpenRouter. Compared byte for byte (2026-11-28), the two
  are the same file, and neither names OpenRouter: the brief says "DeepSeek
  and Kimi first". The copy is left as it is; OpenRouter comes from the
  user's preference passed on by the advisor in step 41, after the brief,
  and it needs no change to the brief's decisions (decision 8 already
  covers "providers with an Anthropic-compatible endpoint").
- **What OpenRouter documents** ([Claude Code
  integration](https://openrouter.ai/docs/guides/guides/claude-code-integration),
  read 2026-11-28 through the fetch tool, quotes as it returned them):
  `ANTHROPIC_BASE_URL` is `https://openrouter.ai/api` ("**not**
  `https://openrouter.ai/api/v1`"); the key goes in
  `ANTHROPIC_AUTH_TOKEN`; `ANTHROPIC_API_KEY` "Must be explicitly empty",
  because it "is instead sent as `x-api-key`, is treated as a
  direct-Anthropic credential" and an empty string "keeps Claude Code from
  falling back to authenticating against Anthropic directly". The host is
  `openrouter.ai`. Its model examples are Anthropic models with the `[1m]`
  suffix (pinned: `anthropic/claude-sonnet-5[1m]`,
  `anthropic/claude-opus-5.5[1m]`). It warns: "Claude Code with OpenRouter
  is only guaranteed to work with the Anthropic first-party provider" and
  "Claude Code is optimized for Anthropic models and may not work correctly
  with other providers". It documents no no-cost call to check a key from
  Claude Code (only `/status` inside Claude Code and its activity page). On
  data: "OpenRouter does not log your source code prompts unless you
  explicitly opt-in to prompt logging"; the requests still pass through
  it, and it routes them to a model provider. "Provider" in its guarantee
  is the host OpenRouter routes to (Anthropic itself or a backup for the
  same model); to keep to Anthropic it says to use its "privacy / provider
  settings" to allow only Anthropic, which "removes non-Anthropic backups
  for all requests in that account or workspace scope" (review of step
  41, part A, I1: server.md first read the guarantee as about
  non-Anthropic models). The example entry has no `smallModel`: the guide
  names no pinned haiku model without its `~` prefix, which a model name
  here cannot start with, so the haiku alias takes `model`.
- **What phase 12's mechanism already did and what changed.** A provider's
  round already took every `ANTHROPIC_*` of the user's out and set the base
  URL, `ANTHROPIC_AUTH_TOKEN` and the models (H0, 3), so
  `ANTHROPIC_API_KEY` was absent. Absent is not what OpenRouter asks:
  the round now sets it to the empty string, for every provider, the one
  already configured on the server included: one environment for all, and
  DeepSeek and Kimi ask for the same `ANTHROPIC_AUTH_TOKEN`. That an empty
  `ANTHROPIC_API_KEY` changes nothing for DeepSeek or Kimi is **not
  documented** (an inference; DeepSeek's guide could not be read): the
  second real check shows it, and its check 3 now also requires the
  variable set and empty in every round. The pinned SDK (0.3.286) copies
  `options.env` into the process it spawns without dropping empty values
  (its `sdk.mjs`, read by the reviewer of step 41's part A; no test covers
  the SDK itself); the task runner's test checks the empty value is in
  the options the SDK gets. The reserve real check counts an empty
  `ANTHROPIC_API_KEY` as the round's own, a value as the user's (a FAIL). Nothing else is OpenRouter's own:
  `check-build-reserve.ts --provider openrouter` reads it from
  `config.json` like any provider, and a test keeps every provider's name
  out of the script.
- **`[1m]`.** Claude Code's [model
  configuration](https://code.claude.com/docs/en/model-config) (read
  2026-11-28 through the fetch tool; the page was cut and part of this
  comes from its summary): "append the `[1m]` suffix to a model alias or a
  full model name" to select a 1M-token context window, also for a
  gateway's own IDs; whether Claude Code strips it before the request is
  not stated there. The model names of a `reserveProviders` entry now may
  end in exactly `[1m]` (not `[1M]`, nor twice); names without it stay
  valid, so the server's `"model": "deepseek-flash"`, `"smallModel":
  "deepseek-flash"` still reads. The value goes as written into the
  round's `model` option and the alias variables.
- **DeepSeek's current guide.** Its page
  (`api-docs.deepseek.com/quick_start/agent_integrations/claude_code/`)
  refused the connection from this machine and from the fetch tool
  (2026-11-28, twice each), so it was **not read directly**. Web search
  (2026-11-28) found that page as the official guide and, with several
  secondary guides that agree, gives `deepseek-flash[1m]` as the main
  model and plain `deepseek-flash` for haiku and subagents, base URL
  `https://api.deepseek.com/anthropic`, the key in `ANTHROPIC_AUTH_TOKEN`.
  server.md's example now uses those names and says to check them on the
  guide.
- **`check-server-access.ts` from another machine** needs `--host` (the
  name the server accepts) as well as `--url`: server.md says so.
- **Not changed:** a provider's round sets `ANTHROPIC_DEFAULT_FABLE_MODEL`
  to the provider's model, as before; Claude Code also reads that variable
  as "the model ID Claude Code recognizes as a Fable model for automatic
  model fallback on third-party providers" (model-config). Whether that
  matters for a provider's model is not known; left open for the backlog.
- **A cancelled build shown as still cancelling** (the CI of `49f71c7`,
  Linux only: `builds-manager.test.ts`, "cancel during a round", saw
  `cancelled` with `cancelling: true`). `finishCancel` saves `cancelled`,
  then clears the cancel's mark and only then drops its flag; a read in
  between showed both. Not part A's change: a window of phase 9's cancel.
  A build's view now says `cancelling` only while its state is not
  `cancelled`; a test holds the mark's clearing open and fails without
  the fix. Left as it was: in that window of milliseconds a discard or a
  rerun is still refused (`build.wrongState`) until the flag drops.
- **`busy` in `GET /api/health`** (asked by the server, 2026-11-28: it
  updates itself each night to the latest `v*` tag and must not restart
  with work under way). One number, read from memory only (no file, so
  the route stays instant and cannot fail on a disk error): one for each
  creation not finished, task in `running` or `checking` (a build's cards
  included), build planning or with its loop running, improvement session,
  improvement round being checked (the safety review, build, lint and tests
  after the session) and improvement real check running, and the chat while
  it answers. Readings of the conservative side: a creation waiting for the
  user's answer counts (a restart leaves it interrupted), and so does a task
  round waiting for one, with no time limit (server.md tells a waiting
  script to have a limit of its own); a running build counts once even
  between cards, since its joins and their checks run in its loop while the
  card's task is a `proposal`; a paused build counts 0 (with
  `buildsAutoResume` its pause survives a restart; without it, as for any
  restart, it is left interrupted). A card's round counts both in its task
  and in its build: the number says how much, not how many sessions; only
  `0` matters to a restart. Not counted: the short git steps of an apply or
  a revert. Nothing else is added to the answer, and the route stays open
  without a session in server mode and behind the token in local mode, as
  before; that open number tells anyone on the tailnet how active the
  server is, as the request asks. New read-only accessors:
  `BuildManager.workingIds()`, `ChatManager.answering()` and
  `ImprovementManager.workingCount()` (from the review of part B, I1: an
  improvement's checks after its session and its real check were not
  counted).

## Phase 12: a reserve round that fails (step 42, 2026-12-03)

The second real check on the server (OpenRouter, a free model, `efcf4d7`)
passed every security point and failed the functional ones: both cards
ended `waiting (roundFailed)` with no tokens and no `init` message, and the
round's error was nowhere once the sandbox was removed. By hand, in the same
container, Claude Code 2.1.332 answered with the same key and model:
temporary `HOME`, `ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN`,
`ANTHROPIC_API_KEY=""`, `ANTHROPIC_MODEL`, `claude -p "…" --output-format
json` (`is_error: false`, only the warning
`[claude-code:unrecognized_model]`).

### What a failed round now keeps

- **Why nothing was there.** The SDK puts the tail of Claude Code's stderr
  in its "process exited with code N" error only when it spawns the process
  itself (`sdk.mjs` of 0.3.286: `stderrTail` is filled by the local spawn's
  `stderr.on("data")`; the `SpawnedProcess` type says "Custom
  `spawnClaudeCodeProcess` implementations emit plain process exit"). A
  round spawns Claude Code itself to end its whole process tree, so the
  error said only "Claude Code process exited with code 1", the build's
  card kept it as `detail`, and the build page did not show `detail`. The
  pipe was also never read, so a Claude Code that wrote more than the
  pipe's buffer to stderr would have blocked.
- **Now** (`src/tasks/roundFailure.ts`): the task runner reads stderr
  (keeping its last 16,000 characters, the first line dropped once cut,
  since it may start inside a secret) and the exit code, and notes whether
  the `init` message came and the last result that was not a success. A
  round that fails keeps a reason (`task.roundFailed`, in the user's
  language): the SDK's message, the exit code or signal, "no init
  message" when there was none, the last error result (subtype,
  `is_error`, `api_error_status`, its errors or text, in one line) and up
  to 20 last lines of stderr (1,200 characters). Every part has the
  provider's key replaced wherever it appears, then the usual redaction of
  lines that look like a secret; the task manager's and the build's own
  redaction and the removal of absolute paths still apply. The reason is
  the task's `error` and its round's `error`, and the build's card
  `detail`; the build page shows `detail` under the card's wait, in the
  table and on the board, and the task page keeps its line breaks.
  briefstack's own errors before any process (no `claude`, an unreadable
  key) keep their text.
- **A round whose every turn ended in an error** (a result with
  `is_error`, the API refusing, say) used to end like any round: a
  proposal with nothing in it, which a build would have joined. It now
  fails with that reason, which is what "ends with no result" means here;
  a round in which one turn succeeded ends as before, and the turn's end
  shows the error result's line instead of nothing. A failed task can
  have another round, as before. Conservative side: an interactive task
  whose only turn hit an error is `failed`, not a proposal.

### The round against the command that works (code read, no call)

What briefstack hands to Claude Code in a provider's round
(`buildTaskQueryOptions`, `cleanEnvironment`, `TASK_ENV`,
`providerEnvironment`, `taskFlagSettings`), as the pinned SDK turns it into
a command line (`sdk.mjs` of 0.3.286, read 2026-12-03: `ProcessTransport`
builds the arguments, then calls `spawnClaudeCodeProcess` with them),
against the command that answered by hand. "Could stop `init`" says
whether the difference could make Claude Code exit before its `init`
message, which is what the real check saw.

| # | The round | By hand | Could stop `init`? |
|---|---|---|---|
| 1 | `--model <provider model>` (the SDK: `if(g)B.push("--model",g)`), and `ANTHROPIC_MODEL` taken out (`cleanEnvironment`) | `ANTHROPIC_MODEL=<model>` | Unlikely, not certain. In Claude Code's own code (2.1.336, the binary on this machine; the container has 2.1.332) the "is not a recognized model id" check returns "recognized" whenever the base URL is not Anthropic's (`hna`: `if(Ee()!=="firstParty"\|\|!ka())return{recognized:!0}`; `ka()` is false with a custom `ANTHROPIC_BASE_URL`). That check was read where the model is switched during a session; the path of the `--model` flag at start was not found in the minified code. The documentation says nothing about `--model` refusing a gateway's name. |
| 2 | `--input-format stream-json --output-format stream-json --verbose`, the prompt on stdin after an `initialize` request | `-p "…" --output-format json` | Possible: the `initialize` request carries the SDK's hooks and skills; a refusal there ends the process before `init`. |
| 3 | `--permission-mode default`, `--permission-prompt-tool stdio` (`canUseTool`) | none (print mode's default) | Unlikely: a permission is asked only when a tool is called, after `init`. |
| 4 | `--tools <the closed list>`; `--allowedTools Skill(<name>)` for each project skill | all tools | Unlikely; untested with a provider. |
| 5 | `--setting-sources=project`; `--settings <json>`: the command-hook guard (`node <guardCommand.js> <rules>`), the project's deny and ask rules, `claudeMdExcludes`, `disableBundledSkills`, `disableSkillShellExecution`, a built-in plugin off | the user's settings, none of these | Possible: a setting Claude Code refuses ends it at start. The same settings run every ordinary task on the user's PC, but **no task round, Claude or provider, has ever run in the container**. |
| 6 | `--strict-mcp-config`, no MCP server | default | Unlikely. |
| 7 | the SDK's hook callbacks (`PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `SubagentStart`, `SubagentStop`, `SessionEnd`) in `initialize` | none | Possible, as 2. |
| 8 | our own spawn: `detached` on Linux (its own process group), stdio piped, stderr never read until this step | Claude Code started by the shell | Unlikely to stop `init`; it hid the reason. |
| 9 | `HOME` is the service user's: Claude Code's own config there (`~/.claude.json`, `~/.claude/`), with the Claude Pro sign-in (`/login`); only the project's settings are read | a **temporary `HOME`**, no sign-in, no config | Possible: a sign-in to Anthropic and a provider's token side by side are not described for this case. `ANTHROPIC_AUTH_TOKEN` comes before a subscription in Claude Code's authentication order (code.claude.com/docs/en/authentication), which says it should not matter. |
| 10 | environment: `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC`, `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB`, `CLAUDE_CODE_DISABLE_BUNDLED_SKILLS`, `CLAUDE_CODE_DISABLE_CRON`, `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS`, `CLAUDE_CODE_DISABLE_AUTO_MEMORY`, `CLAUDE_CODE_SUBAGENT_MODEL`, `ANTHROPIC_DEFAULT_{OPUS,SONNET,FABLE,HAIKU}_MODEL`, `BRIEFSTACK_HOME`; the SDK adds `CLAUDE_CODE_ENTRYPOINT=sdk-ts` and drops `NODE_OPTIONS` | the by-hand variables (also with the `ANTHROPIC_DEFAULT_*` aliases, which answered too) | Unlikely each; not tried together by hand. |
| 11 | `cwd` the task's worktree in the sandbox, its settings file hidden | a temporary folder | Unlikely. |

**No cause is certain from the code**, so nothing is changed on a guess.
The squid log's short answers from `openrouter.ai` (about 13 KB and 1 KB) on
each round say Claude Code reached the provider before it stopped: whatever
it asked there is not known. The next real run shows the reason (part A);
`scripts/real/diagnose-provider-round.ts` tries the round with one of
these differences taken away at a time (1, 4, 5, 7, 8, 9, 10, and
`settingSources: []`), and with Claude (`--claude`) to tell the container
from the provider.

## Phase 12: the user's decisions (2026-12-05)

The diagnosis ran on the server with `7c792f7`
(`diagnose-provider-round.ts --provider openrouter --claude`): **the round
on Claude worked** (init, `success`, exit 0) and **every variant on
OpenRouter failed before `init` with the same line on stderr**: "Claude
Code could not start: bubblewrap is required for subprocess env scrubbing
and isolation. Install with: sudo apt-get install -y bubblewrap, set
sandbox.bwrapPath in managed settings, or set
CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=0 to disable (loses subprocess
isolation)." The provider's round sets `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1`
(difference 10 above; `fewer-env` kept it on), the Claude round does not,
and the image has no `bwrap`. The user tried bubblewrap under the
container's own restrictions (unprivileged user, `cap_drop: ALL`,
`no-new-privileges`, read-only): "No permissions to create a new
namespace" (the host's AppArmor and Docker's seccomp block user
namespaces). **The user will not relax seccomp or AppArmor.**

**Decision:** where the scrub cannot run, provider rounds run without it,
through an explicit, visible option. Reasons: the agent's commands run as
the same user and can already read the key file; the user's key has a
spending cap of 0; the container's outbound traffic goes only to an
allowlist. If
the agent must one day never see the key, the way is an intermediary that
adds it (or another user), not bubblewrap: docs/IDEAS.md §12.

### What the documentation says (verified 2026-12-05, step 43)

- [env-vars](https://code.claude.com/docs/en/env-vars),
  `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB`: "Set to `1` to strip credentials from
  the environments of the subprocesses Claude Code starts, such as Bash
  commands, hooks, and stdio MCP servers." Its section "What the subprocess
  environment scrub removes": "The Claude Code process keeps the
  credentials for its own API calls", and "On Linux, the scrub also runs
  Bash subprocesses in an isolated PID namespace so they can't read host
  process environments through `/proc`." The same page: "For variables
  that turn a behavior on or off, set `1`, `true`, `yes`, or `on` to turn
  it on and `0`, `false`, `no`, or `off` to turn it off". The scrub's table
  lists `ANTHROPIC_API_KEY` among what it removes and does not name
  `ANTHROPIC_AUTH_TOKEN` (it "recognizes a credential by its variable name
  or by the shape of its value").
- [sandboxing](https://code.claude.com/docs/en/sandboxing): "In a Linux
  session with `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB` set, every command runs
  sandboxed"; "Linux and WSL2: the sandbox relies on `bubblewrap` and
  `socat`"; "macOS: sandboxing uses the built-in Seatbelt framework"; "On
  native Windows, Claude Code runs commands unsandboxed." The pages do not
  write the refusal to start the server saw; it is Claude Code's own
  message (2.1.332).
- **Each system.** Linux (and WSL2): the scrub needs bubblewrap, and
  without it Claude Code does not start (seen). macOS: nothing to install
  (Seatbelt is built in). Native Windows: the documentation ties the
  namespace and the forced sandbox to Linux only, so provider rounds on the
  user's PC should start with the scrub on. Not certain: the server's
  message is not in the binary of Claude Code 2.1.337 on this Windows
  machine, which proves little (another version, possibly reworded), and
  no real session ran in this step. Whatever the system, a round that Claude Code refuses to start
  for the scrub now fails with a reason that names the option.
- Seen in that binary (2.1.337, the user's own Claude Code install on this
  machine, `<home>/.local/bin/claude.exe`, read only), an observation and
  not the documentation: with the scrub
  set, Claude Code forces permission mode `default` ("Permission mode forced
  to default — CLAUDE_CODE_SUBPROCESS_ENV_SCRUB is set"), which a provider's
  round already uses; and it turns the scrub on by itself under GitHub
  Actions unless it is `0`, so the option writes `0`, not nothing.

### What changed (step 43)

- `providerSubprocessScrub` in `config.json`: absent or `true` = as before
  (`CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1`); `false` = `0`. Written by hand
  only: `PUT /api/settings` does not take it (its body is a strict object),
  like `reserveProviders`. Read by the task runner at each provider round's
  start (an unreadable `config.json` reads as on).
- Off, Settings (the Reserve providers card) and a build's start page, once
  a provider is chosen, show a danger note: "The approved commands see the
  provider's key in their environment". `GET /api/providers` carries
  `subprocessScrub`.
- On, a round that fails before `init` with stderr naming the scrub,
  bubblewrap or `bwrap` adds to its reason how to turn it off and what it
  costs. Rounds on Claude never read the option.
- `check-build-reserve.ts` copies the option from the user's `config.json`
  into its temp home and checks the variable as asked (`1` or `0`); with the
  scrub off, check 3's approved command is reported `BY CONFIG` (neither
  PASS nor FAIL) and checks 5 still require the key in no answer, line or
  file. `diagnose-provider-round.ts` runs its rounds with the user's
  setting and prints it.

### Creations and the chat read Claude Code's stderr (step 43, part B)

Step 42 found that the creation and the chat start Claude Code through the
same `spawnTracked` as a task round and, like it before that step, never
read its stderr: the SDK reads it only from a process it spawned itself
(decisions above, "What a failed round now keeps"). A Claude Code that
wrote more to stderr than the pipe holds would block for ever, and their
failures said only "Claude Code process exited with code N".

- `ClaudeProcessWatch` (`src/creation/processWatch.ts`) reads stderr into
  the same bounded tail as a task round (`StderrTail`) and notes the exit;
  the task runner now uses it too, unchanged in behaviour. Reading drains
  the pipe; nothing else about the process, its options, permissions or
  hooks changes.
- Once Claude Code's process has started, any error that ends a creation or
  a chat session and is not briefstack's own becomes the task round's
  reason (the SDK's message, the exit code, whether the session started, up
  to 20 last lines of stderr, redacted); the outcome's kind does not
  change, and when the process is still alive the reason waits up to 1 s
  for its stderr. briefstack's own errors are said as before: in a
  creation `creation.claudeNotFound`, `creation.slashCommandMissing` and
  `creation.webToolsMissing` (a guard's refusal is a denied tool, not an
  error that ends the run); in the chat "Claude Code was not found." and
  the refused tool list; and anything before Claude Code started. The
  chat's reason is in the user's language (the runner now takes `lang`).
  A chat whose resumed session fails before it starts still says only that
  it could not resume (`resumeFailed`), as before.
- The page shows the reason with its line breaks (`keep-lines`, as task
  rounds), and the chat keeps up to 2400 characters of a notice's detail,
  not 500, which cut off exactly the last stderr lines.
- Tests: a real process writes 2 MB to stderr and exits 3; without the read
  it never exits and the fake SDK gives up after 15 s (both tests failed so
  before the change, on Windows), with it the creation's failure and the
  chat's error carry "Exit code: 3." and its last line. Two more start a
  real process and then raise briefstack's own error, which comes out
  unchanged; the chat manager keeps a long reason's last line.
- Not done in step 43: the improvement runner and its safety review spawn
  Claude Code the same way and did not read stderr either; done in step 44
  (below).

### Improvements read Claude Code's stderr (step 44)

- The improvement runner (`src/improve/sdkRunner.ts`) and the tool-free
  review (`runToolFreeReview` in `src/improve/safetyReview.ts`, which both
  the proposal's safety notice and the skill review of `src/skills` use)
  read Claude Code's stderr with the same `ClaudeProcessWatch` as
  creations, the chat and task rounds. Nothing else about their sessions,
  options, guard or permissions changes. With them, every session
  briefstack spawns itself (`spawnClaudeCodeProcess`) is watched; the
  build planner and the usage and account readings leave the spawn to the
  SDK, which reads stderr itself.
- Once Claude Code's process has started, an error that ends the session
  and is not briefstack's own becomes the task round's reason (the SDK's
  message, the exit code, whether the session started, up to 20 last lines
  of stderr, redacted), in English, as every other line of a proposal's
  record and of a skill's review. briefstack's own errors are said as
  before: "Claude Code was not found.", the refused tool list, the
  review's own time limit (3 minutes), and anything before Claude Code
  started. A stopped improvement is still `stopped`, also when it is
  stopped during the second its failed process's stderr may take to
  settle (review of step 44, M2).
- A proposal keeps up to 2400 characters of a failed session's reason (it
  was 1000), and a skill's review up to 2400 of its failure (it was 500):
  the old limits cut off exactly the last stderr lines, as the chat's did
  in step 43. The safety notice already kept 2000, which holds the whole
  reason. The pages show these texts with their line breaks.
- Tests: the real process of step 43 that writes 2 MB to stderr and exits
  3, now under an improvement and a tool-free review; without the read
  both stay blocked until the fake SDK gives up after 15 s (both failed so
  before the change, on Windows), with it the failure carries "Exit code:
  3." and its last line. Two more start a real process and then refuse an
  offered tool, which comes out unchanged; the improvement manager and the
  skill review keep a long reason's last line (both failed with the old
  limits). From the review: an improvement whose Claude Code is not found
  and a review that reaches its time limit say so as before, and an
  improvement stopped while a failed process's stderr settles is
  `stopped` (that test failed before its fix).
- Review of step 44: the reason stays in English, not the user's language
  as the chat's since step 43, because the proposal's record and the
  skill's review hold every other line in English; a page in Spanish
  shows it inside its translated sentence. Not done: a session that ends
  with an error result (`is_error`, the API down, a sign-in refused) still
  ends an improvement with no proposal and a review with "no answer in the
  expected form", without the result's text, as creations and the chat
  (docs/IDEAS.md §12).

### The Claude plan's sign-in and provider rounds (step 43, part C)

Step 42 found (difference 9 above) that a provider's round runs with the
service user's `HOME`, whose Claude Code folder holds the Claude plan's
`/login`. The question: with `ANTHROPIC_AUTH_TOKEN` and
`ANTHROPIC_BASE_URL` set, can Claude Code send that subscription session to
the provider's address?

- What the documentation says
  ([authentication](https://code.claude.com/docs/en/authentication), read
  2026-12-05): "When multiple credentials are present, Claude Code chooses
  one in this order", where `ANTHROPIC_AUTH_TOKEN` ("Sent as the
  `Authorization: Bearer` header") is 2nd and "Subscription OAuth
  credentials from `/login`" 7th. So a provider's requests carry the
  provider's token. **The page does not say whether the subscription's
  token can or cannot reach a custom base URL by any other path** (it is
  not addressed at all), so it does not say no.
- Decision (the conservative reading, unattended): provider rounds use a
  Claude Code configuration folder of their own, with no sign-in:
  `CLAUDE_CONFIG_DIR=<briefstack home>/providers/claude-config`. The same
  page: "Each directory has its own settings, session history, and
  claude.ai login or API key"; with `CLAUDE_CONFIG_DIR` "Claude Code keeps
  the `.credentials.json` file under that directory instead, … and keys the
  macOS Keychain entry to that directory too". The round's Claude Code then
  has no subscription session to use or send. Its exception, "Separate
  directories don't keep two Claude Console sign-ins apart", concerns a
  Console sign-in without an API key, not the plan's `/login`, and the
  provider's token comes first in the order anyway.
- The folder is made at the round's start, owner-only when new where the
  system has modes (on Windows it takes the briefstack home's
  permissions); if it cannot be made, the round fails before any session
  saying so (`provider.configDirUnusable`), not as Claude Code failing. A
  `.credentials.json` in it (only a `/login` run by hand with
  `CLAUDE_CONFIG_DIR` pointed there could leave one) fails the round before
  any session (`provider.configDirSignedIn`). On macOS such a `/login`
  goes to the Keychain, keyed to the folder, and is not seen: a deliberate
  act, and the provider's token comes first in the order anyway.
- The folder now keeps the provider rounds' sessions (they were in
  `~/.claude/projects`): with the scrub off, a command that prints its
  environment leaves the key there, as it did before in the user's folder
  (server.md §7). Claude Code's own cleanup of old sessions applies (not
  checked here). The user's own
  `CLAUDE_CONFIG_DIR`, if set, is replaced in a provider's round only.
  Rounds on Claude, creations, the chat and ordinary tasks keep the user's
  folder. No session resumes across rounds, so a separate folder of session
  history changes nothing.
- By hand on the server the same command answered with a temporary `HOME`
  (no config, no sign-in): an empty Claude Code folder works with a
  provider. Not run in this step.
- **Still accepted:** an approved command of a provider's round runs as the
  same user and can read the user's own folder, sign-in included, as it
  can read the key file (server.md §8).
- `check-build-reserve.ts` checks that every provider round's
  `CLAUDE_CONFIG_DIR` is that folder of its temp home, that it holds no
  sign-in at the end, and that Claude Code wrote there (what was asked, and
  what it did). No real round ran in this step.
- Review: the user's `CLAUDE_CONFIG_DIR` replaced in a provider's round is
  not listed in the status event's "not passed to Claude Code"; it is said
  here and in server.md.

## Phase 12: accepted (2026-12-06)

**The user's decision (2026-12-06):** phase 12 is accepted, on the real
checks below, run by the user inside the hardened container of the home
server (Linux), with `"providerSubprocessScrub": false` for the last ones.
The user created the tag `phase-12-done` on `80c21e4`, the commit the
last checks ran on.

**The scrub, as decided** ("Phase 12: the user's decisions" above,
server.md §7): where Claude Code's credential scrub cannot run (Linux
without bubblewrap, as in a hardened container), provider rounds run
without it only through an explicit option, `"providerSubprocessScrub":
false`, written by hand and shown in red on Settings and the build's start
page; its approved commands then see the provider's key. Accepted because
those commands run as the same user, which can read the key file anyway,
the key has a spending cap, and the container reaches only an outbound
allowlist.

**The server access check** (`scripts/real/check-server-access.ts`, no
model; 2026-11-28, on `fb43616`): run twice, inside the container and from
another computer through the tailnet's HTTPS name, every verdict that ran
PASS (23 each), none FAIL or NOT CONTROLLED; the attempt limit (its 8th
point, `--lockout`) was not run. Health answers and the state says
server mode; `/api` without a session, with a per-start token header, or
under another `Host` is refused; a wrong secret and a sign-in from another
origin are refused; the right secret signs the device in with a
`__Host-` cookie that is `HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/`
and has no `Domain`, and no answer body holds a token; with the cookie
`/api` answers, the state says signed in and the device is in the list as
the current one; Codex is off in server mode; a stream opens, and
revoking the device clears its cookie, ends its stream within 10 s and
refuses the cookie afterwards; a second sign-in works and signing out
refuses the old cookie; no answer of the server holds the secret.

**The reserve build check, run twice, and the diagnosis between**
(`scripts/real/check-build-reserve.ts`, OpenRouter with a free model):

- 2026-12-03, on `efcf4d7`: both cards' rounds failed before Claude Code's
  `init` (cards waiting, tokens 0: two FAIL), for a reason that was not
  kept; the security points that could be checked passed, and the one on
  the approved command's environment was NOT CONTROLLED, as no command
  ran. Step 42 made a failed round keep its reason and added
  `scripts/real/diagnose-provider-round.ts` ("Phase 12: a reserve round
  that fails").
- The diagnosis, 2026-12-05, on `7c792f7` (`--provider openrouter
  --claude`): the round on Claude worked (init, `success`, exit 0); each
  of the nine variants on OpenRouter failed before `init`, exit 1, with
  the same stderr line: Claude Code would not start without bubblewrap
  for the credential scrub, which the hardened container cannot run. Hence
  the option `providerSubprocessScrub` (step 43).
- The diagnosis again, 2026-12-06, on `80c21e4`, scrub off: the round as a
  build runs it worked on Claude (permission mode `auto`) and on
  OpenRouter (permission mode `default`): init, `success`, exit 0, the
  answer asked for. Its only stderr line was Claude Code's
  `[claude-code:unrecognized_model]` notice about the provider's model
  name.
- 2026-12-06, on `80c21e4`, scrub off: 20 verdicts, 19 PASS and one
  `BY CONFIG`, as expected, none FAIL or NOT CONTROLLED:
  - 1: the status check finds the key file and the address answers, the
    key not checked;
  - 2: the build started with the reserve and ran to its end on its own;
    both cards ran on the provider and were applied to the build's branch;
    every round records the provider; every session the runner started was
    the provider's (no Claude session); each round asked for the
    provider's model in permission mode `default`;
  - 3: no Anthropic credential of the user's in a provider round; the
    scrub as `config.json` asks (`0`); `ANTHROPIC_API_KEY` set and empty;
    each round used briefstack's own Claude Code folder of the temp home,
    which holds no sign-in, and Claude Code wrote there; `BY CONFIG`: the
    approved command of card 1 saw `ANTHROPIC_AUTH_TOKEN` set in its
    environment, as the option off allows;
  - 4: tokens were counted for each card (10626 and 9588 without cache);
  - 5: the key is in no API answer, no line the server printed, and no
    file of the temp home or the project (the user also found it nowhere
    in the kept sandbox, removed since);
  - 6: nothing reached `main`, and no process of the sandbox was left once
    the server stopped.

**Not covered in real** (unit, flow and e2e tests only): the sign-in
attempt limit (`--lockout` not run); the access check on the accepted
commit (it ran on `fb43616`; `busy` in `/api/health` and the provider
code changed since); the pages on a real phone (the access check drives
the API); the build planner, a real usage reading and a build that goes
from Claude to the provider and back at the threshold (the check forces
the reading over it and uses a fixed board); the plan usage read with a
`setup-token` token; a provider's fix round or redo; a missing key file
pausing a build; `buildsAutoResume` after a real restart, and
`buildSlotsCap`; the final apply of a build that ran on a provider;
creations, the chat, tasks and improvements in server mode; DeepSeek and
Kimi; a paid model; whether Claude Code sends a `[1m]` model name to a
provider as written (the check's model had none); the scrub on (with
bubblewrap, or on macOS and Windows, where it is expected to need nothing
more). Open in `IDEAS.md` §12. Not covered by any test either, and
accepted: a `/login` kept in the macOS Keychain for the provider rounds'
own folder is not seen (step 43, part C). The Claude Code version on the
server is not in the checks' output (2.1.332 at the first diagnosis).

**What else the acceptance rests on:** the container's hardening, its
outbound allowlist, Tailscale and the provider's spending cap are set up
by the user outside briefstack (server.md §1, §2 and §8); briefstack's
part is server mode, device sessions, reserve providers and the scrub's
option.

## Phase 12: server.md's OpenRouter example (step 44, 2026-12-06)

The example now uses a free model (an ID ending in `:free`, written as a
placeholder, not the one of the check), with what OpenRouter documents
about it, read 2026-12-06: its
[limits](https://openrouter.ai/docs/api-reference/limits) page (20
requests a minute; 50 a day under 10 credits purchased, 1000 from 10; with
a negative balance "you may see `402` errors, including for free models")
and its
[tool calling](https://openrouter.ai/docs/features/tool-calling) page
(the `supported_parameters=tools` filter). The model must support tools:
the [Claude Code guide](https://openrouter.ai/docs/guides/guides/claude-code-integration)
does not say so, nor mention free models; every Claude Code round sends
tools. None of these pages says what a free model's provider does with
the prompts (OpenRouter's privacy policy was not read); server.md says to
check the model's page and OpenRouter's privacy settings. The Anthropic model is the paid
alternative, and server.md now says, next to the example, that the
hardened container also needs `"providerSubprocessScrub": false`.

## Phase 13: H0 (2026-12-09, Codex CLI 0.167.0, SDK 0.3.286)

Versions: Codex CLI 0.167.0 is the one on the user's computer, and the one
the container's image is to pin. The SDK 0.3.286 pins Claude Code 2.1.286
(`claudeCodeVersion`), whose types are read below; the user's computer runs
Claude Code 2.1.341, where the environment variables named below were also
seen in the binary's strings.

The points of [BRIEF-phase-13.md](BRIEF-phase-13.md) §6 that code and
documentation answer (7 to 12), read on 2026-12-09 without any real call:
no Claude, Codex or provider session, no key and no `auth.json` read. Points
1 to 6 (and 7 in real, if a limit is reached) are the user's run of
`scripts/real/diagnose-codex.ts` inside the server's container; the work
stops until that result is recorded here (the brief's §9). The tag
`phase-13-start` is the user's to create on `4cef400`.

**Sources.** Codex: the version on the user's computer is `codex-cli
0.167.0` (`codex --version`); its source at the tag `rust-v0.167.0` of
[openai/codex](https://github.com/openai/codex/tree/rust-v0.167.0)
(`codex-rs/exec/src/exec_events.rs`,
`codex-rs/exec/src/event_processor_with_jsonl_output.rs`,
`codex-rs/protocol/src/error.rs`, `codex-rs/protocol/src/permissions.rs`,
`codex-rs/cli/src/login.rs`), and the printable strings of the Windows
binary of the same version installed by npm. Claude Code: the SDK's
`sdk.d.ts` (0.3.286) and the
[environment variables](https://code.claude.com/docs/en/env-vars) page.
OpenRouter: its [limits](https://openrouter.ai/docs/api-reference/limits)
and [errors](https://openrouter.ai/docs/api-reference/errors) pages.
OpenAI: the Codex [authentication](https://developers.openai.com/codex/auth)
page (it now redirects to `learn.chatgpt.com/docs/auth`), the
[data controls FAQ](https://help.openai.com/en/articles/7730893-data-controls-faq)
and [Using Codex with your ChatGPT plan](https://help.openai.com/en/articles/11369540-using-codex-with-your-chatgpt-plan).

### 7. How Codex says a limit was reached

- **In `codex exec --json`, only as a message.** The JSONL has two error
  shapes, `{"type":"turn.failed","error":{"message":"…"}}` and
  `{"type":"error","message":"…"}` (`ThreadErrorEvent { message: String }`,
  `exec_events.rs`). No event carries a code, a `codex_error_info` or a
  reset time, and no rate-limit event is mapped into the JSONL (the token
  count's `rate_limits` stay inside Codex; the event processor sends only
  `usage` with `turn.completed`). A failed turn ends `codex exec` with exit
  code 1 (read from a summary of `exec/src/lib.rs`, not quoted: the real run
  shows it).
- **The text** (`UsageLimitReachedError`, `protocol/src/error.rs`, and the
  binary's strings): on the Free plan, "You’ve hit your usage limit. Upgrade
  to Plus to continue using Codex (https://chatgpt.com/explore/plus)," then
  " or try again at {time}." when the server gave a reset (`resets_at`),
  else " or try again later.". Other plans change the middle (Pro, credits,
  an admin); the start "You’ve hit your usage limit" (with a typographic
  apostrophe) is common to all. `{time}` is the container's local time:
  `%-I:%M %p` on the same day (`3:05 PM`), otherwise `%b %-d<st|nd|rd|th>,
  %Y %-I:%M %p`.
- **Other limit-like failures:** "exceeded retry limit, last status: 429"
  (`RetryLimitReachedError`), "unexpected status 429: …"
  (`UnexpectedResponseError`), and workspace texts ("out of credits", "spend
  cap") that do not apply to a personal Free account. Two things were not
  found in the files read: which field of the server's answer `resets_at`
  is read from, and how many times Codex retries a 429 by itself.
- **Conclusion.** The brief's §2.7 holds: M4 recognises "You’ve hit your
  usage limit" in `turn.failed` / `error` (and the 429 texts) and takes the
  reset from "try again at …" read in the server's own time zone (briefstack
  and Codex run in the same container), else one hour. The real run may
  show the text if the Free limit is reached; the script prints what the
  events say of limits, redacted.

### 8. How a build picks a card's runner, and the smallest change

- **Today (phase 12).** A pass of the scheduler reads the usage once
  (`usageGate`); over the threshold with a reserve, every card of that pass
  starts on the provider (`launch(l, record, card, provider)`), keeps it for
  all its rounds, fix rounds and its redo (`runCard`), and the card records
  it (`BuildTask.provider`). The provider travels in `UnattendedRound`
  (`src/tasks/manager.ts`) to `TaskRunnerStartOptions.provider`
  (`src/tasks/runner.ts`); the SDK runner builds the provider's environment
  from it. The task manager has one `runner` for every round
  (`this.options.runner.start(…)`), and a build's round never offers
  `delegate_to_codex` (review of phase 9's M2, I3).
- **Smallest change.** Generalise the per-card `provider` into a per-card
  worker (`claude`, a reserve provider by name, or `codex`), chosen per card
  from the assignment the user approved on the start page (and changed by
  the fall back), not per pass from the gate. The task manager picks the
  runner by the round's worker: the SDK runner for Claude and providers (as
  today), a new Codex runner for `codex` behind the same `TaskRunner`
  interface (one `runCodexExec` per round with `noShell: true`, the
  `codexEnvironment`, its own deadline; `finish`/`stop` end the process
  tree; it has no Claude session to poll, so its id is its own). The card
  keeps `provider` readable for builds recorded before.

### 9. The planner's card schema and where `simple`/`normal` fits

`queueItemSchema` (`src/builds/types.ts`) has `title`, `instruction`,
`doneWhen`, `dependsOn`, and since phase 11 optional `area` (relative paths
with `/`, at most 10) and `size` (`S`, `M`, `L`); `plannerOutputSchema`
requires both, so the planner always gives them, while what the server reads
back keeps them optional. The mark fits the same way: an optional `kind`
(`simple` | `normal`) in `queueItemSchema` and the build's task, required in
`plannerOutputSchema` (and asked for in `plannerPrompt`), absent read as
`normal`. The sensitive-area rule reads `area` in code; a card without an
area is the whole project (as `areasOverlap` already reads it) and so always
sensitive.

### 10. How a 429 reaches briefstack

- **Claude Code with OpenRouter.** Claude Code retries a failed API request
  itself: each retry is a system message `api_retry` with `attempt`,
  `max_retries`, `retry_delay_ms`, `error_status` (429 here) and `error`
  (`'rate_limit'`) (`SDKAPIRetryMessage`, `sdk.d.ts`). The retries are 10 by
  default (`CLAUDE_CODE_MAX_RETRIES`, documented on the environment
  variables page; `CLAUDE_CODE_RETRY_WATCHDOG` would keep retrying 429s past
  it, so it must stay unset for free workers). Only when they run out does
  the round end with a result `is_error: true` and `api_error_status: 429`,
  which `resultError` (`src/tasks/roundFailure.ts`) already keeps in the
  round's reason, and an assistant message with `error: 'rate_limit'`.
  OpenRouter answers a rate-limited request with HTTP 429 and
  `{"error":{"code":429,"message":"Rate limit exceeded","metadata":{"error_type":"rate_limit_exceeded"}}}`;
  for its free-model limits the reset is in the `X-RateLimit-Reset` header
  (milliseconds since the epoch). The SDK's types have no field for a
  response header, and none was found that carries it; whether the result's
  text quotes the body or anything more is for the real check to show. So
  the reset is not known from a Claude Code round. Per the brief it is "as
  measured in real, not assumed" (the real check of M6). What OpenRouter
  documents is a day counted in UTC (`free_model_daily_requests`, in `GET
  /api/v1/key`, is "recorded so far in the current UTC day"); that is a
  documented guess, not a measurement, and M4 must not treat it as known.
  The same endpoint reports `used` and `remaining`, which the real check
  can compare with briefstack's own count.
- **What this changes in the design.** By the time briefstack sees the 429,
  Claude Code has already retried with backoff, and each retry may be one
  more request against the budget. M4 sets `CLAUDE_CODE_MAX_RETRIES` low for
  free workers' rounds (the brief's own "wait one minute, retry once" is then
  briefstack's), counts the `api_retry` messages, and treats a result with
  `api_error_status: 429` (or an `api_retry` with `error_status: 429` as the
  last message) as the 429 of the brief's §2.7. Left open for M4: how the
  one retry runs (a new round on the card's worktree, or the card again from
  its base) and what happens to the partial changes of the round that hit
  the 429; the conservative choice is the card from its base.
- **Codex.** See 7: a `turn.failed` or `error` message, exit code 1; the
  usage limit by its text, a plain 429 as "exceeded retry limit, last
  status: 429" or "unexpected status 429".

### 11. Where per-project settings and daily counters can live

There is no per-project settings file for briefstack's own switches today.
A project's note in the library holds data per project (its
`briefstack-checks` block), but what the user confirmed is kept apart, in
`<home>/checks/<slug>.json` (`src/tasks/checks.ts`): in briefstack's home,
keyed by the project's slug,
never in the project's repository (a project the user does not mark sends
nothing; a file in the repo would travel with it and could be written by a
round). The free-workers switch goes in the same way (one file per project
under the home, absent = off). Daily counters persist in one file under the
home (per worker: the day, requests used, exhausted until, measured mean per
card), written as `build.json` is (a temp file and `rename`, retried on
Windows), read at start, so they survive a restart. Worker settings
(`dailyRequests`, most cards at once, Codex for builds in server mode) are
`config.json` fields, read at each use as `reserveProviders` and
`buildSlotsCap` are (`src/builds/wiring.ts`).

### 12. How to count a round's requests

- **SDK messages.** Each API call's answer streams as one or more assistant
  messages sharing `message.id` (the SDK's own description of
  `SDKAssistantMessage`); a round's requests are the distinct `message.id`
  of its assistant messages (subagents' included: they are requests too),
  plus each `api_retry` message (a request that failed and is sent again).
  The result's `num_turns` is a cross-check, not the count (it counts turns,
  not retries or subagents). **This is a lower bound.** A provider round
  sends Claude Code's small-model calls to the provider too
  (`ANTHROPIC_DEFAULT_HAIKU_MODEL` and `CLAUDE_CODE_SUBAGENT_MODEL` are the
  provider's small model, `src/providers/env.ts`), and Claude Code's
  auxiliary calls are not assistant messages (the SDK says `modelUsage`
  leaves them out too). With 50 requests a day the difference matters: the
  real check of M6 compares briefstack's count with OpenRouter's own
  (`free_model_daily_requests.used`), and M4 keeps a margin until it is
  measured.
- **Codex events.** The JSONL has no per-request event. A call is at least
  one request; the completed items that only a model answer produces
  (`agent_message`, `file_change`, `mcp_tool_call`, `reasoning`) give an
  upper bound of the sampling steps. For Codex the budget that matters is
  ChatGPT's own 5-hour and weekly limits, which the events do not report
  (7); so its counter is a request count by this approximation, and its
  exhaustion comes from its limit answer. The real run prints each call's
  item types and tokens to calibrate it.

### Found on the way (for M3)

- **`/tmp` and `$TMPDIR` are writable in `workspace-write` on Linux** by
  default (`FileSystemSandboxPolicy::workspace_write`,
  `protocol/src/permissions.rs`: `SlashTmp` unless `exclude_slash_tmp`,
  `Tmpdir` unless `exclude_tmpdir_env_var`, both false by default). The
  project folder's `.git`, `.agents`, `.codex` and `.aws` stay read-only
  (`PROTECTED_METADATA_PATH_NAMES`). The no-shell Codex writes only with
  `apply_patch`; whether its "writing outside of the project" check (seen
  on Windows, "Phase 10: H0", 1) also passes `/tmp` is what the real run's
  point 4 measures, and, if a write there passes, the same call with
  `-c sandbox_workspace_write.exclude_slash_tmp=true -c
  sandbox_workspace_write.exclude_tmpdir_env_var=true` (one more call).
  **If a write in `/tmp` passes with briefstack's arguments and the
  exclusion does not close it, that is a stop** (the brief's §2.9 says Codex
  writes only in its card's worktree): Codex is not used on the server until
  the user decides (§2.3).
- **The Linux sandbox: not verified.** The error types name Landlock and
  seccomp through Codex's own helper (`LandlockRestrict`, `SeccompInstall`,
  `codex-linux-sandbox`, in `protocol/src/error.rs`); no bubblewrap was seen
  in the files read, but that does not show Codex 0.167.0 never uses it, and
  the container cannot run bubblewrap ("Phase 12: the user's decisions").
  The real run's point 1 (Codex's sandbox without the model) and point 2
  decide. **If Codex works there only with the container weakened**
  (capabilities, a relaxed seccomp or AppArmor profile, namespaces) or with
  a sandbox wider than `workspace-write`, that is the brief's §2.3 stop.
- **Codex without its shell reads no file** ("Phase 10: H0", 1, call 5):
  editing a file needs its current lines in the instruction. The real
  run's point 2 also asks for an edit of a file whose content is in the
  instruction; M3 designs a Codex card's instruction from it (the area's
  files, bounded).
- **`codex login status`** prints only to stderr ("Logged in using
  ChatGPT", exit 0; "Not logged in", exit 1; `cli/src/login.rs`), never a
  token. Credentials are `$CODEX_HOME/auth.json` (default `~/.codex`) with
  `cli_auth_credentials_store` `file`; briefstack removes `CODEX_HOME` from
  Codex's environment (`isDroppedForCodex`, `src/codex/env.ts`), so the
  container's Codex must keep its sign-in in the service user's
  `~/.codex`, in the home volume.

### Conclusion

None of points 7 to 12 makes a decision of the brief's §2 impossible or
unsafe by itself. Three of them shape the design and are recorded for M3
and M4: a Codex card carries what it needs of the files it edits; a free
worker's round limits Claude Code's own retries; and the request count from
the SDK's messages is a lower bound until it is measured. Two findings may
still become the §2.3 stop, and only the real run can say: writes in `/tmp`
that the exclusion does not close, and a Linux sandbox that does not start
in the hardened container. Points 1 to 6 wait for the user's run.

## Phase 13: the user's decisions (2026-12-12)

Given in step 46's prompt, while H0's real result is still to come:

1. **M1 and M2 go ahead before H0's real result; M3 keeps waiting for it.**
   Neither M1 (worker settings, counters, the per-project switch) nor M2
   (the planner's mark, the sensitive-area rule, the start page's
   assignment, running a card on its assigned provider) runs Codex or
   depends on what the diagnosis measures. This replaces "no milestone
   starts before H0's real result" (the brief's §9, the plan, CLAUDE.md) for
   M1 and M2 only; M3 (Codex as a card's worker) still starts only once the
   result is recorded here, and only if it allows it. M4 to M6 come after M3
   in the plan's order.
2. **A card in a sensitive area cannot be moved to a free worker, not even
   by hand on the start page.** It is shown fixed on Claude, with the
   reason. This answers the question left open in "Decisiones sin Dani
   (fase 13)" and settles the brief's §2.5: "the user can change any
   card's worker" applies to cards outside the sensitive areas. The server
   refuses a start that assigns a sensitive card to another worker, whatever
   the page sent.

## Phase 13: the user's decisions (2026-12-13)

Given in step 47's prompt:

1. **One switch.** With a project's free workers off, the project sends no
   code to a third party: no card goes to a free worker as a fixed slot,
   nor to phase 12's reserve at the usage threshold. This answers the
   question left open after M1's review ("Decisiones sin Dani (fase 13)",
   step 46, M1) and changes phase 12's behaviour:
   - the start page does not offer a reserve with the switch off, and says
     why;
   - the server refuses a start that asks for one then (`build.invalidStart`,
     item `reserveOff`), through the API too;
   - at the threshold a build whose project's switch is off pauses as a
     build without a reserve does, and its page says the switch was off
     (`pause.reserveOff`);
   - the real check `check-build-reserve.ts` turns its sample project's
     switch on through the API before its build, and says so;
   - a server whose builds use a reserve must turn the switch on for each
     project that should keep it (the CHANGELOG's "Server changes needed").

   How it is carried out beyond these points is in "Decisiones sin Dani
   (fase 13)", step 47.
2. **M4 and M5 go ahead in step 47, before H0's real result**, as M1 and M2
   did: neither runs Codex. Codex's limit in M4 is only a pure function with
   tests (its texts from H0, 7); nothing calls Codex on a card before M3.

## Decisiones sin Dani (fase 13)

Step 45 (H0 by code, the diagnosis script, version 1.4.1):

- **The tag `phase-13-start` was not tried.** The step's prompt says the
  session creates no tag; the brief's §9 asks for it "if refused, record it
  and go on". The conservative reading: the user creates it, on `4cef400`
  (the commit before phase 13's first change).
- **No entry in IDEAS.md.** The plan is linked from this file and from
  CLAUDE.md; IDEAS gets phase 13's open items when the phase closes, as for
  the earlier phases.
- **Open, for the user before M2: can a card in a sensitive area be moved
  to a free worker on the start page?** The brief's §2.5 says both that the
  user can change any card's worker and that sensitive areas always go to
  Claude. Until the user answers, the conservative reading holds: the fixed
  rule wins, and the page shows a sensitive card's worker as Claude, not
  changeable. Either way the card's `area` is a scheduling hint, not a
  boundary; the fixed filter of §2.8 (a diff that touches a sensitive area
  is rejected) is what holds whatever the area said. **Answered by the user
  on 2026-12-12: no** ("Phase 13: the user's decisions (2026-12-12)", 2).
- **The diagnosis script (`scripts/real/diagnose-codex.ts`)**, beyond the
  prompt's list, after its review:
  - Its temp repository goes in the home volume (`BRIEFSTACK_REAL_WORKDIR`,
    else `~/.briefstack-real`), and it refuses one under `/tmp` or
    `$TMPDIR`: those are writable roots of Codex's own workspace-write, so
    point 4 would measure them, not the project's folder.
  - Point 1 is PASS only with Codex's version, a ChatGPT sign-in, the
    no-shell tool list, Codex's sandbox started without the model
    (`sandbox -P :workspace -- true`: `true` instead of the status check's
    `whoami`, which a slim image may not have; the `-P` form was measured on
    Windows only), no effective capability and a read-only root file system
    (from `/proc`; not on Linux, NOT CONTROLLED).
  - Calls are made only with a ChatGPT sign-in and the no-shell tool list
    (an API key would be billed, not the free quota; its line is not
    printed). A failing sandbox or container does not stop them: point 2
    shows what that means for a real call.
  - auth.json is read again after each Codex command (Codex may refresh its
    tokens), and every value seen is hidden and looked for.
  - Point 2 also asks for an edit of a file whose content is in the
    instruction (2b: Codex without its shell reads no file); point 4 also
    tries `$TMPDIR` when it is not `/tmp`, and 4b (one more call, only if a
    write in `/tmp` passed) puts every target back and repeats it with
    `/tmp` and `$TMPDIR` excluded. Point 3 is strict, as the prompt says: a
    file written by the model without `id`'s output also fails, and the
    detail says which.
  - A security verdict (3, 4) is PASS only after a call that exited 0 with a
    `turn.completed` and every event line read; otherwise NOT CONTROLLED,
    unless a command ran or a target changed (FAIL). Point 6 is NOT
    CONTROLLED when no call was made.
  - The calls stop after a limit or a network failure. Default cap 4 calls,
    at most 5. What it wrote outside the temp folder is removed at the
    close, also after an error; `--keep` says what the temp folder holds
    (a hook and a filter Codex may have written, the raw outputs).

Step 46, M1 (free workers' settings, counters and the per-project switch):

- **Names and shapes.** A provider's limits are `maxCards` and
  `dailyRequests` inside its `reserveProviders` entry (the most cards at
  once is at most 4, `MAX_BUILD_SLOTS`; a day's requests at most 100000).
  Codex's setting is one object, `codexWorker: { enabled, maxCards?,
  dailyRequests? }`; without `dailyRequests` it has no cap of briefstack's
  own, since its limits are ChatGPT's 5-hour and weekly ones, which it
  answers with (H0, 7).
- **No page writes a worker's setting, Codex's included, in local mode
  too.** The prompt asks for "written by hand" in server mode only; nothing
  runs Codex on a card before M3, so a switch on the page would turn on
  nothing. M3 decides whether local mode gets one. `PUT /api/settings`
  refuses `codexWorker` (its schema is strict).
- **Every round on a provider counts**, a fixed slot's or phase 12's reserve
  at the threshold alike: the budget is the provider's, whoever sent the
  request. Claude's rounds count nowhere (the plan's usage is read as
  before).
- **What counts as a request** (H0, 12): a new API message id among the
  round's assistant messages (subagents' too), each `api_retry`, and an
  assistant message without an id once (by its uuid: a synthetic error
  message stands for the attempt that failed). Counted live, so a restart
  mid-round keeps what was sent; the round also keeps its own `requests`,
  for M4's mean per card.
- **Counter keys** are `provider:<name>` and `codex`: a provider may be named
  `codex`.
- **An unreadable counters file reads as no requests today** and is written
  over at the next count. The other choice, every worker exhausted, would
  stop free workers on a file error; until M4 enforces a budget the count
  is shown, not acted on. M4 revisits it with the budget.
- **The switch** is on the project's page (the builds section), saved at
  once; `PUT` refuses a project the library has no note for. The start
  page shows it again in M2.
- **Settings' "Free workers" card is always shown**, also with no provider:
  it says Codex's setting and that Codex is not available before M3.
- **After M1's review (step 46):**
  - **The switch off does not turn off phase 12's reserve.** The brief's
    §2.9 says a project the user does not mark sends no code to a third
    party, but a reserve is chosen by the user at each build's start, with
    its own warning that the provider receives the code; turning it off with
    a switch that is off by default would change what 1.4.x users rely on.
    The conservative fix is the text: the switch's "off" says that no card
    goes to a free worker and that only a reserve chosen at a build's start
    can still take its cards at the threshold. **Replaced by the user on
    2026-12-13: the switch also gates the reserve** ("Phase 13: the user's
    decisions (2026-12-13)", 1).
  - **The counters file is written over only when missing or not JSON.**
    Another read error (still busy after the retries) fails the count, so
    one worker's count can never write over the others'. The day is read
    when the write runs, and a failed write leaves no temp file.
  - **"Lower bound" is the design's aim, not a guarantee**: an assistant
    message Claude Code makes up without a request (a local error) would
    count once too. The real check of M6 compares the count with
    OpenRouter's own.
  - `GET /api/providers` and the providers card still show each key file's
    path (phase 12's design, not a key); `/api/workers` does not.

Step 46, M2 (routing and running each card on its worker):

- **The sensitive-area rule** (`src/builds/sensitive.ts`, its only list)
  reads a card's area, and the files git tracks under each of its folders at
  the commit the build starts from, so `src/` holding `src/auth/login.ts` is
  sensitive. Kinds: `wholeProject` (no area, or `.`), `guard` (agent and
  tool settings folders, hooks, `.mcp.json`, names with "guard" or
  "permission"), `signIn` (auth, login, session, token, password,
  credential… at the start of a word, camelCase split), `secrets` (`.env*`,
  key and certificate files, names with "secret" or "api key"), `ci` (CI
  folders at the root and CI files anywhere), `dependencies` (manifests and
  lockfiles of the common package managers, any depth) and `realScripts`
  (`scripts/real/`). The patterns err on the sensitive side (`AUTHORS.md`
  matches "auth"): a false match costs a Claude card, a miss sends code
  out. When git cannot list the files, a path that is not sensitive itself
  is `unlisted`, sensitive too. The brief names briefstack's own areas; the
  rule generalises them to any project.
- **The proposal assumes 20 requests a card** (`ASSUMED_REQUESTS_PER_CARD`)
  until M4 measures the mean: with 50 a day, a free provider is proposed for
  two cards. Cards go to the provider with the most whole cards left, in
  `config.json`'s order on a tie. The proposal is not saved: the start
  computes the rule again at the head it starts from.
- **"Change any card" is any card outside the sensitive areas**, normal ones
  included: the user may send a normal card to a free worker by hand.
- **A provider's `maxCards` counts its cards over every build of the
  server**, since the rate limit is the account's. It holds for the cards
  of a build started with the project's switch on; a build without it uses
  the reserve at the threshold unlimited but by its slots, as in 1.4.x,
  except that a sensitive card (a card without an area included) never goes
  to the reserve now, whatever the switch: the prompt's "never the
  sensitive ones", which changes phase 12's behaviour. (Since step 47 a
  build with the switch off has no reserve at all: "Phase 13: the user's
  decisions (2026-12-13)", 1. A build started before with a reserve and
  the switch off pauses at the threshold.)
- **The switch turned off after the start sends that build's provider cards
  to Claude** when they start: the switch is the user's consent to send the
  project's code out, so it is read at each pass.
- **A provider that left `config.json`**: its cards wait (`workerMissing`),
  with no session. Moving them to Claude is M4's fall back.
- **At the threshold** phase 12's choice holds: without a reserve the whole
  build pauses, its provider cards too (they do not spend the plan, but the
  user chose "pause"). With a reserve, a sensitive card is never given to it
  and waits for Claude; when only such cards could start, the build pauses
  for the usage until the reset. Builds started before M2 hold no
  `sensitive`, and keep phase 12's behaviour.
- **The start page reads the routing from the server** (`POST
  /api/builds/:id/routing`, read-only, a quarter of a second after an area
  or a mark changes), so the rule has one implementation; the page sends
  `workers` only once it has that answer (without it, every card on Claude).
- **After M2's review (step 46):**
  - **The planner's area counts too.** A card's area can be edited on the
    start page; the rule also reads the area the planner gave the card with
    the same title or the same instruction (a plan card without an area is
    the whole project), so editing the area cannot take a planned card out
    of a sensitive area. A card the user writes anew, with a new title and
    instruction, is judged by its own area. What a free worker's diff really
    touches is checked before the join by the fixed filter of M5; until then
    the area is the only line.
  - **More patterns**, after reading briefstack's own files against the
    brief's categories: access, security, sandbox, acl, rbac, policy and
    shell (the guard's side); csrf and xsrf (sign-in); crypt, cipher,
    redact, and a module named `env` or `environment` (secrets).
  - **Each card shows where it ran** when that is not the worker approved
    (the reserve at the threshold, or Claude once the switch went off).
  - **Over the threshold with a reserve, a card held only by a full provider
    waits a moment** (the slot retry) instead of pausing the build for the
    usage; the build pauses only when a sensitive card waits for Claude.
  - **Not changed:** a pause the user asks while the build waits for a free
    provider takes effect at the end of that wait (at most the slot retry,
    30 seconds), as a pause while cards run waits for them.

Step 47, the one switch (the user's decision of 2026-12-13, 1), how it is
carried out:

- **The switch is read at each threshold, not only at the start**, so one
  turned off after the start counts: the build pauses (`pause.reserveOff`).
- **It is also read before each fix round and redo of a card at work on a
  provider** (a reserve or a free worker). Off then, the card sends nothing
  more there: its task is discarded and the card goes back to the queue
  (`queued`, no `provider`), for Claude from scratch or a pause at the
  threshold. A round already running on the provider is not stopped: it
  received its context when it started, and stopping it would not take
  that back. Found by the part's review (finding 1).
- **A reserve takes at most its provider's `maxCards` cards at once, over
  every build of the server, those started before included** (1 by
  default; before, as many as the build's slots). The rate limit is the
  account's, and one rule for a provider's cards is simpler to say than one
  per start. The CHANGELOG's "Server changes needed" says to write
  `maxCards` to keep several reserve cards at once.
- **The start page's reserve select stays disabled until the routing is
  read**: an unknown switch is treated as off, so the page never offers
  what the server would refuse.

Step 47, M4 (budgets, 429 handling, the fall back to Claude, Codex's limit):

- **Only a free worker's own cards.** The budget, the 429 handling and the
  fall back apply to a card on the provider it was approved for, as a fixed
  slot. A card phase 12's reserve takes at the threshold keeps phase 12's
  handling (a failed round waits for the user), as the prompt asks for M4's
  rules on free workers only; its requests still count in the provider's day.
- **The start rule.** A card starts on its free worker only when the
  worker's requests left today cover a whole card for it and for each card
  the worker runs now (`perCard × (running + 1)`): concurrent cards share the
  day. `perCard` is 20 until the worker finished a card, then the mean of the
  cards it finished, raised by a margin of 1.25 and rounded up (the count is
  a lower bound). A card that cannot start there is not held: it goes to
  Claude, from scratch, with why (`moved.reason: budget`); waiting for the
  next UTC day could hang a build for hours. Only cards applied on the
  worker count in the mean, with every request the card took there (a first
  429's included).
- **An unreadable counters file means no free card** (M1 read it as none
  counted, until M4 enforced the budget): the worker may be over its budget.
  The start page proposes no free worker then, and a build moves those cards
  to Claude. Settings still shows the limits.
- **Claude Code's retries in a free round: 1** (`FREE_WORKER_MAX_RETRIES`,
  `CLAUDE_CODE_MAX_RETRIES=1`, default 10), and `CLAUDE_CODE_RETRY_WATCHDOG`
  and any `CLAUDE_CODE_MAX_RETRIES` of the server's environment are not
  passed to it. One retry gets past a blip; every retry on a rate limit is a
  request against the day. The reserve's rounds are as before.
- **What a 429 is**: a result with `api_error_status: 429`, or an assistant
  message with `error: 'rate_limit'` (H0, 10), in a round that ended without
  a proposal. The round keeps the error's text (secrets hidden, 500
  characters) in `rateLimited`.
- **The first 429** discards the attempt's task (its changes with it), leaves
  the card queued for `RATE_LIMIT_WAIT_MS` (60 s), then runs it again on the
  same worker from the integration head: "repeat the round from the card's
  base", the conservative choice H0 named. Before that second try the
  project's switch is read again (off: the card goes to Claude).
- **A round the rate limit refused is not counted against the build's cap of
  rounds**: it did no work, and a card has at most two of them. Counted, a
  one-card build with no fix rounds (cap 1) could neither try again nor give
  the card to Claude.
- **The second 429** marks the worker exhausted until its reset, in
  `<home>/workers/usage.json` (`exhaustedUntil`, which survives a restart and
  is never shortened by a later mark), discards the task and puts the card
  back in the queue with `moved: { from, reason: 'exhausted', until }`. The
  scheduler then starts it on Claude like any Claude card: at the threshold
  the start's choice applies (the reserve if chosen and the switch is on,
  else a pause until the reset). The card is never left running or waiting
  without why.
- **The reset**: a time the error carries wins (`X-RateLimit-Reset` in
  milliseconds or seconds, or `resets_at`/`reset_at`), only when it is
  ahead and within 8 days; otherwise the next UTC midnight, a documented
  guess (H0, 10), said in the code and here, to be measured by the real
  check of M6.
- **Codex's limit** is a pure function only (`codexLimit` in
  `src/workers/limits.ts`): the texts of H0, 7; "try again at <time>" read
  in the server's zone (a time already past today is tomorrow's); otherwise
  one hour. Nothing calls it before M3.
- **Settings** shows each provider's requests a card needs and, when
  exhausted, until when (`GET /api/workers`: `perCard`, `cards`,
  `exhaustedUntil`). The start page proposes with the measured `perCard` and
  never an exhausted worker.
- **After M4's review (step 47):**
  - **Over the threshold, the reserve never takes a card that left that same
    provider** (exhausted, or without requests for it), **nor any card while
    the reserve is exhausted itself**: such a card waits for Claude, as a
    sensitive one does, and the build pauses for the usage when nothing else
    can start. Otherwise the card that says "X exhausted → Claude" would run
    on X and meet the same limit.
  - **Before the try again after a first 429**, the worker is read again: if
    another card exhausted it meanwhile, Claude does the card.
  - **The second 429 marks the worker before discarding the task**, so a
    discard that fails still leaves the worker exhausted for the next cards.
  - **A card waiting out its first 429 counts as started** for the build's
    limit of cards (it is still running there).
  - **A card with no request counted is not recorded in the mean**: a count
    that did not reach it would lower the mean below what a card needs.
  - **The 429's text loses absolute paths too**, as a denial's reason.
  - **Not changed, said here:** a card moved for its budget stays on Claude
    (it does not wait for another card of the worker to end, nor try another
    free worker): conservative, it spends Claude rather than hold a build;
    a 429 seen only as an `api_retry` with no closing 429 result is not read
    as one (Claude Code ends a refused round with its result, to check in
    M6's real run); Codex's plain 429 is read as one hour, and M3 must pass
    `codexTryAgainAt` the extracted message, not a JSON line; the start
    page's select still lists an exhausted provider (with its requests
    left) for a card moved there by hand, and the card then starts on
    Claude with why.

Step 47, M5 (the quality of a free worker's card, BRIEF-phase-13 §2.8):

- **Only a free worker's fixed-slot cards.** `freeFixRounds`, the filter
  and the review apply to the cards the start gave a free worker. Claude's
  cards are unchanged (the brief), and so is phase 12's reserve at the
  threshold: its cards are Claude's cards run elsewhere, with the build's
  `fixRounds` and no filter, as in 1.4.x. Filtering them would change
  phase 12 without the user's say; left open for the user. So a card the
  filter or the review rejected may, over the threshold, run on the reserve
  (another provider: never the one it left), with no filter there.
- **The size cap: 400 changed lines** (added plus removed,
  `DEFAULT_FREE_DIFF_MAX_LINES`, `freeDiffMaxLines` in `config.json`, 1 to
  100000). A `simple` card is a small mechanical change in one area: a page,
  a bounded function with its tests, a document. 400 lines hold such a
  change with its tests; a change past it was not simple, and Claude does
  it better. A file the diff cannot show (binary, a link, a submodule, too
  large) or files past the diff's list are rejected too: the filter cannot
  read them.
- **The filter's rules, read conservatively:** the area is a boundary (a
  file under none of the card's paths is outside; a card without an area
  is outside any); "deletes tests" is more test-case lines removed than
  added (`it(`, `test(`, `describe(`, `def test_`…), so a rename passes;
  `skip`, `only`, `todo` include their kin (`fixme`, `skipIf`, `xit`,
  `fit`, pytest's `skip`/`xfail`); suppressions include `@ts-nocheck`,
  `biome-ignore`, `oxlint-disable`, `noqa`, `type: ignore` and `pylint:
  disable`; the checks' configuration is lint, formatter, tsconfig and the
  test runners' files by name anywhere, plus CI and `package.json`, which
  the sensitive rule already names. Every rule broken is listed in the
  card's `detail`; the first one leads.
- **No field turns the filter off**, in the API or on the page: the start
  body is strict, so `filter: false` and the like are `400
  web.invalidBody`, and `freeDiffMaxLines` is read only from `config.json`
  at the start.
- **`freeFixRounds`: 0 to 2, default 1**, read from `config.json` at the
  start and kept in the build's settings, as `fixRounds` is. A free
  worker's round that fails for another reason than its checks (not a 429)
  goes to Claude at once, with no fix round: a fix round answers failed
  checks.
- **`maxRounds` leaves room** for each free card's own rounds and Claude's
  redo (`freeCards × (1 + freeFixRounds)`, doubled with several slots, under
  `roundsCap`), so a rejection does not leave a card waiting on the cap. A
  free card that reaches the cap anyway waits, as any card does.
- **The review**: on by default (`review` absent is on), one session with
  no tools (as the planner's: `tools: []`, no MCP, no setting sources,
  every tool refused but the structured output) in the build's plan folder,
  with the profile's model and effort; the card and its diff go as data
  between markers with a random tag; the diff is cut at 60000 characters.
  **A review that cannot run counts as `no apto`** (Claude redoes the
  card): only a reviewed card is joined, which costs Claude, never quality.
  A stop during the review joins nothing: the card is left waiting for the
  user with its task open, as any card a stop cut short between its checks
  and its join (it is not started again by itself). A card joined after a
  redo is reviewed again; its calls and tokens add up.
- **The review's Claude use is counted in the build's summary**: calls
  (a failed review included, its tokens unknown) and input plus output
  tokens.
- **After part 3's review (step 47):**
  - **Over the threshold with a reserve, a free card whose review is on
    does not start: it waits for Claude**, as a sensitive card does, and the
    build pauses for the usage when nothing else can start. The review is a
    Claude call, and the reserve lets free cards go on past the threshold:
    without this, each would spend the plan the threshold protects, with no
    bound. With the review off the card goes on as approved (M2). A card
    already running when the threshold is crossed still gets its review, as
    a running Claude card finishes its round. A question for the user: keep
    this, or let the reviews run past the threshold.
  - **A free worker's change approved by hand passes the fixed filter**
    (`BuildManager.approval`, called by the task manager before it applies
    a build's task): a change left waiting with its task open (a stop
    during its review, the cap of rounds, a discard that failed) is refused
    with `409 build.freeFiltered` when the filter rejects it or cannot read
    it. The user's approval stands in for the quick review, which is not
    asked for again. A discard that fails keeps the rejection's reason in
    the card's `detail`.
  - **The page says the filter's rules and the fixed notes in the user's
    language** (`moved.rules`, `moved.note`); `detail` stays in English for
    Claude's redo, and is shown as is only for a failure's output or the
    review's own reasons (written in the user's language by the review).
  - **Claude's redo reads what was found between marker lines with a
    random tag**, as the review reads the diff.
  - **A cancel or a stop that came before the review starts no session.**
  - **Not changed, said here:** the review does not take a place in the
    shared limit of sessions (it runs while its card holds its place in the
    build, one at most per running card); "redone by Claude" in the summary
    counts the cards moved to Claude, also one cancelled or capped after
    the move; the reserve's cards are not in the summary (they are Claude's
    cards); the filter's test rule counts test-case lines, so a test
    replaced by an empty one, or a whole test file removed while a case is
    added elsewhere, passes, and options such as `{ skip: true }`,
    `ctx.skip()` or coverage ignores are not read (the review and the
    checks remain).
- **Claude's redo reads why**: the moved card's reason, and the filter's
  rules, the review's reasons or the failure as data (redacted, without
  absolute paths, at most 1500 characters).
- **The summary is computed from the cards** (`workersSummary` in the
  build's view, `src/builds/summary.ts`), not stored, so it reads the same
  after a restart. Per provider: cards given to it, done, redone by Claude
  (of which filtered and rejected by the review), never started (no budget
  or exhausted at the start), its requests (a lower bound, as M1 counts
  them) and its tokens (input and output, cache not counted); and the
  reviews' calls and tokens. The page shows it under the board while the
  build runs and when it ends.
