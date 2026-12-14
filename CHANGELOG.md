# Changelog

## Unreleased

**Server changes needed so far: two, for a server whose builds use a
reserve provider.** First, **turn on the free-workers switch of each project
that should keep using it** (its page, "Free workers for this project", or
`PUT /api/projects/<slug>/free-workers` with `{"on": true}`). With the
switch off, which is the default, a project now sends no code to a third
party: a build start that asks for a reserve is refused, and a build
already started with one pauses at the threshold instead of going on with
it. Second, **a reserve now runs at most its `maxCards` cards at once**, 1
by default, over every build of the server: to keep several cards on it at
once, write `maxCards` (up to 4) in its `reserveProviders` entry. Nothing else: the
dependency update below changes only `package-lock.json` (no range in
`package.json`, no direct production dependency, start option, environment
variable, host or Claude Code version changed; the Agent SDK stays 0.3.286,
Claude Code 2.1.286); the image's `npm ci` picks the new lockfile.

- **Dependencies:** `npm audit fix` (without `--force`) closes the 12
  vulnerable packages `npm audit` reported (1 critical, 11 moderate). At run time, the
  Agent SDK's MCP SDK now gets `cross-spawn` 7.1.2, `hono` 4.13.26 and
  `@hono/node-server` 2.1.11 (briefstack itself imports none of them); in
  development, eslint 10.17.0, typescript-eslint 8.75.0 and `minimatch`
  11.0.12. `npm audit` now finds no vulnerability.
- **Free workers, settings and counters** (phase 13, M1; nothing runs on a
  free worker yet but phase 12's reserve at the threshold):
  - Each `reserveProviders` entry may set `maxCards` (the most cards it runs
    at once as a free worker, 1 to 4, default 1) and `dailyRequests` (its
    requests a day, default 50, OpenRouter's lowest free limit). Both are
    optional. Raising a budget is a `config.json` change. (Since the one
    switch below, `maxCards` also bounds a reserve's cards at the
    threshold.)
  - `codexWorker` (`{ "enabled": true }`, with optional `maxCards` and
    `dailyRequests`) is Codex as a builds' worker: off unless written by hand,
    in local and in server mode. Codex runs no build's card before M3, and
    the page says so.
  - Each round counts the requests it sends to its model (one per answer,
    subagents' included, one per retry: a lower bound) and keeps them; a
    round on a provider adds them to that provider's counter of the UTC day
    in `<home>/workers/usage.json`, which survives a restart.
  - Settings has a "Free workers" card: each worker's limits, its use today
    and what is left, never a key. A project's page has its free-workers
    switch, off by default and kept in `<home>/workers/projects/`, never in
    the project's repository.
  - API: `GET /api/workers`, `GET`/`PUT /api/projects/:slug/free-workers`
    (docs/api.md, "Free workers").
- **Routing a build's cards to workers** (phase 13, M2):
  - The planner marks each card `simple` (a small mechanical change in one
    area) or `normal`; a card without a mark is `normal`.
  - A fixed rule in code keeps cards in sensitive areas on Claude, whatever
    the mark: no area, agent settings, hooks and the guard or permissions,
    sign-in and sessions, secrets, CI, dependency manifests and lockfiles,
    and `scripts/real/`, also a folder that holds such a file. The start page
    shows such a card fixed on Claude with the reason, and the server
    refuses a start that moves it.
  - The start page has a "Workers" section: the project's switch, and each
    card's worker. With the switch on, a simple card goes to a free worker
    with requests left for it; the user can change any card outside the
    sensitive areas. With it off, every card runs on Claude and the page
    says why. Codex is listed as not available until M3.
  - While the build runs, a card on a provider runs there as a fixed slot,
    within that provider's `maxCards` and the machine's `buildSlotsCap`.
    At the threshold, phase 12's choice holds; each card shows its worker,
    and where it ran when that was elsewhere.
  - **Changed from 1.4.x: a reserve at the threshold never takes a card in a
    sensitive area** (and since the one switch below, a reserve needs the
    project's free workers on): such a card, and a card without an area (the whole project), waits for
    Claude, and when only such cards could start the build pauses for the
    usage until its reset. Cards the planner gives an area (every build
    planned since phase 11) are routed as before.
  - A free worker's daily budget, its 429 and the fall back to Claude came
    with M4 (below).
- **Free workers' budgets and rate limits** (phase 13, M4):
  - A card starts on its free worker only while the worker's requests left
    today cover a whole card (20 assumed, then the measured mean of its
    cards with a margin); otherwise it starts on Claude and says so
    ("<worker> without requests left today for a whole card → Claude").
  - A free worker's rounds ask Claude Code for one retry
    (`CLAUDE_CODE_MAX_RETRIES=1`) and drop the server's retry settings.
  - A 429 the retries do not get past: the first time the card waits a
    minute and runs again on the worker from its base; the second time the
    worker is exhausted until its limit resets (a time in the error, or else
    the next UTC day, a documented guess) and Claude redoes the card from
    scratch ("<worker> exhausted until … → Claude"). The exhaustion survives
    a restart; Settings shows it, and the requests a card needs.
  - Codex's limit message is read by a tested function only; Codex runs no
    card before M3.
- **The quality of a free worker's card** (phase 13, M5; no server change):
  - After failed checks the worker gets `freeFixRounds` fix rounds (in
    `config.json`, 0 to 2, default 1); still failing, or any other failed
    round, Claude redoes the card from scratch and the card says why.
  - **A fixed filter in code, which no setting turns off**, reads the
    worker's diff before the join and rejects it when it changes a file
    outside the card's area or in a sensitive area, removes tests or skips
    or focuses one, adds a lint or type suppression, touches the checks'
    configuration (lint, tsconfig, the test runners', CI, `package.json`),
    or changes more than `freeDiffMaxLines` lines (`config.json`, default
    400). Claude then redoes the card, with the rule on it.
  - **A quick Claude review**, on by default and chosen on the start page:
    one call with no tools reads the card and its diff and answers `apto`
    or `no apto` with reasons; `no apto`, or a review that cannot run, has
    Claude redo the card with those reasons. Its calls and tokens count in
    the summary. Over the threshold with a reserve, a free card whose review
    is on waits for Claude, as a sensitive card does (with the review off it
    goes on).
  - A free worker's change left waiting for the user still passes the
    filter when approved by hand: one it rejects is refused
    (`409 build.freeFiltered`).
  - The build's page and `GET /api/builds/:id` (`workersSummary`) show, per
    free worker, its cards done, redone by Claude, rejected by the filter or
    the review, never started, its requests and tokens.
  - Claude's cards and phase 12's reserve at the threshold are unchanged.
- **One switch for a project's code** (the user's decision of 2026-12-13;
  **changed from 1.4.x**): a project's free-workers switch now also gates
  phase 12's reserve. With it off (the default) the start page offers no
  reserve and says why, the server refuses a start with one (`400
  build.invalidStart`, item `reserveOff`), and a build started before with
  a reserve pauses at the threshold as one without a reserve does; its page
  says the switch was off (`pause.reserveOff`). A card already at work on a
  provider when the switch goes off runs no fix round nor redo there: it
  goes back to the queue, for Claude from scratch (or a pause at the
  threshold). With the switch on, a reserve takes cards at the threshold as
  in 1.4.x, but at most its provider's `maxCards` at once (1 by default;
  before, as many as the build's slots). The real check
  `check-build-reserve.ts` turns its sample project's switch on through the
  API, and says so.

## 1.4.1 — 2026-12-09

**Server changes needed: none.** No start option, environment variable,
required host, dependency or Claude Code version changed, and briefstack
itself behaves as in 1.4.0: server mode still turns Codex off. Only to run
the new diagnosis below on a server: Codex CLI 0.167.0 (the version it was
read against) installed in the image and pinned to it; device-code sign-in
allowed in ChatGPT's security settings and "Improve the model for
everyone" turned off in its data controls; Codex signed in once with
ChatGPT (`codex login --device-auth`), its `~/.codex` in the home volume,
owner-only (`auth.json` mode 600) and left out of the volume's backups;
and the hosts Codex needs allowed by exact name in the container's
outbound proxy. Nothing else in the container changes.

**Upgrading from 1.4.0:** nothing to do. No agent, library file, setting or
dependency changed.

Phase 13 starts ([brief](docs/BRIEF-phase-13.md),
[plan](docs/PLAN-phase-13.md)): free workers for a build, Codex and free
models on simple cards. This version holds only its first step, H0:

- **What code and documentation settle**, without any real call: how Codex
  0.167.0 says a usage limit was reached, how a card's runner and the
  planner's mark can carry a worker, what a 429 looks like from Claude Code
  and from Codex, where per-project settings and daily counters can live,
  and how requests can be counted ([`docs/decisions.md`](docs/decisions.md),
  "Phase 13: H0").
- **`scripts/real/diagnose-codex.ts`**, a real diagnosis to run on the
  server, prepared and not run: Codex inside the hardened container with
  briefstack's exact no-shell call, in a temp git repository, with a
  verdict (PASS, FAIL or NOT CONTROLLED) for its start, a small card, no
  shell, writes outside the repository and in `.git`, secrets and network.
  It asks for `--yes`, spends at most 4 `codex exec` calls (fewer with
  `--max-calls`) of the ChatGPT account's Codex usage and no Claude
  session, and makes none with a sign-in other than ChatGPT's. Whether
  Codex may run a build's cards on the server depends on its result.

## 1.4.0 — 2026-12-06

**Server changes needed.** None on a computer running briefstack locally.
On a server:

- **A server on `phase-12-done` (`80c21e4`) that already has
  `"providerSubprocessScrub": false`, or no reserve provider: none.** From
  there to 1.4.0 only improvements, the skill review and docs changed.
- **A server already running an earlier commit of phase 12** (`fb43616` or
  later): no new start option, environment variable or required host, and
  the same Claude Code version (no dependency changed); add the scrub's
  option below if it has a reserve provider.
- **A new server, or one that ran 1.3.0** (which has no server mode): set
  it up as [docs/server.md](docs/server.md) says. Start options:
  `--server --listen <address> --allowed-hosts <name:port,...>
  --access-secret-file <path>` (an access secret file of at least 32
  characters), reached through HTTPS (Tailscale's), as the session cookie
  is `Secure`. Environment: `BRIEFSTACK_HOME` on the home volume,
  `DISABLE_AUTOUPDATER=1` and `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`;
  `CLAUDE_CODE_OAUTH_TOKEN` only if you sign in with `setup-token`.
  Outbound hosts, exact: `api.anthropic.com` always, `platform.claude.com`
  with a subscription sign-in, `claude.ai` and `claude.com` while signing
  in, `registry.npmjs.org` when a build's commands install (server.md §2
  has the rest). Claude Code: the same major and minor version as the
  pinned Agent SDK's `claudeCodeVersion`, unchanged since 1.3.0.
- **With a reserve provider:** its host in the container's outbound
  allowlist (`openrouter.ai`, `api.deepseek.com` or `api.moonshot.ai`) and
  its entry in `config.json` (server.md §7). **Where bubblewrap cannot
  run (on Linux, as in a hardened container, which cannot create its
  namespaces), also `"providerSubprocessScrub": false` in
  `config.json`**: otherwise Claude Code refuses to start the provider's
  rounds; with it, their approved commands see the provider's key
  (server.md §7). Provider rounds keep Claude Code's folder in
  `<briefstack home>/providers/claude-config`, in the home volume: treat
  it as you treat the key file.
- `GET /api/health` carries `busy`: a script that updates the server can
  wait for `0` before restarting it (server.md §3).

**Upgrading from 1.3.0:** nothing to do. No agent, library file or
dependency changed; the new `config.json` settings (`reserveProviders`,
`providerSubprocessScrub`, `buildsAutoResume`, `buildSlotsCap`) are
optional, and absent they keep 1.3.0's behaviour.

What phase 12 adds ([brief](docs/history/BRIEF-phase-12.md),
[plan](docs/history/PLAN-phase-12.md); decisions in
[`docs/decisions.md`](docs/decisions.md), "Phase 12" and "Decisiones sin
Dani (fase 12)"). Phase 12 was accepted on its real checks, run inside a
hardened container on a home server ("Phase 12: accepted"): the server
access check (`scripts/real/check-server-access.ts`, no model), inside the
container and through the tailnet's HTTPS name; and the reserve build
check (`scripts/real/check-build-reserve.ts`) with OpenRouter and a free
model, the scrub off: two cards ran on the provider and were applied to
the build's branch, no Claude session, the key in no answer, line or
file. Among what was not seen in real, only in tests: the access check on
the accepted commit (it ran on `fb43616`, before `busy` in
`/api/health`), the sign-in attempt limit, the pages on a real phone, the
build planner and a real usage reading at the threshold (also with a
`setup-token` token), a provider's fix round or redo, a missing key file,
auto-resume after a real restart and the cap on slots, the final apply of
a build that ran on a provider, creations, the chat, tasks and
improvements in server mode, DeepSeek, Kimi, paid models and a `[1m]`
model name, and a provider round with the scrub on, on any system.

- **Server mode.** `briefstack web --server --listen <address>
  --allowed-hosts <name:port,...> --access-secret-file <path>` runs it on a
  machine that stays on, inside a container, reached through Tailscale's
  HTTPS. Local mode is unchanged without `--server` (its three options are
  then a usage error). Server mode prints no token and no secret, accepts
  only the loopback names and the configured ones (with an `https://`
  origin), and turns Codex off. Guide, compose example and outbound hosts:
  [docs/server.md](docs/server.md).
- **Device sessions.** Each device signs in once with the access secret (at
  least 32 characters, read from a file at start, kept as a digest, never
  logged) and gets the cookie `__Host-briefstack-session` (`HttpOnly`,
  `Secure`, `SameSite=Strict`, 400 days). Five wrong secrets in 15 minutes
  lock sign-in for 15 minutes. Settings lists the signed-in devices; signing
  one out, or all, ends their open pages at once. Sessions survive a
  restart (digests only, in `<briefstack home>/server/sessions.json`, owner-only).
- **The pages on a phone.** The build's progress table becomes one card per
  task under 720 px; e2e at 390×844 for the board, the build page, the
  sign-in and the devices.
- **Reserve providers.** `reserveProviders` in `config.json` (written by
  hand: name, `https://` base URL, models, an absolute key file path; never
  a key). Settings shows them with a status check that sends no key. A
  build's start page chooses, at the usage threshold, to pause (as before)
  or go on with a provider: the cards that start while the plan is over the
  threshold run on it, each keeping its provider for all its rounds, its
  redo included; a missing key file pauses with `pause.reserveMissing`. A
  provider's round gets the key only in its own environment, with Anthropic
  credentials taken out and `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1`, runs in
  permission mode `default` under the same guard and list of commands, and
  each card shows its provider next to its tokens. The round also sets
  `ANTHROPIC_API_KEY` to empty, as OpenRouter's Claude Code guide asks, and
  model names may end in Claude Code's `[1m]` marker; server.md's examples
  are OpenRouter with a free model that supports tool calling (OpenRouter's
  documented limits; an intermediary: it and the model's provider both see
  the cards; an Anthropic model as the paid alternative), DeepSeek and
  Kimi.
- **Builds on a machine that stays on.** `buildsAutoResume` (Settings, off
  by default): a build a restart interrupted resumes by itself at the next
  start once the server listens (a pause for usage keeps its timer; a pause
  you asked, even while cards were still at work, stays; three restarts in
  a row that cut its cards short, without a card ending, leave it
  interrupted, saying so). A round a server stop cut short no longer counts
  against the build's cap of rounds. `buildSlotsCap` (1 to 4,
  default 4): the most cards a build runs at once on this machine, read at
  each pass; the start page offers no more.
- **`GET /api/health` says how much work is under way**: `busy`, one for
  each creation not finished, task round or checks running, build planning
  or running, improvement at work (its session, its checks, a real check),
  and the chat while it answers; `0` when a restart cuts nothing but the
  short git steps of an apply or a revert. Open without a session in server mode, so a
  server that updates itself can wait for `0`
  ([docs/server.md](docs/server.md), §3).
- **A failed round says why.** A task's or a build card's round that ends
  with no result keeps the SDK's message, the exit code, whether Claude
  Code started the session, its last error result and the last lines it
  wrote to stderr (redacted, never a provider's key); the build page shows
  it under the card's wait and the task page as its error. A round whose
  every turn ended in an error now fails instead of ending with nothing.
- **Provider rounds where bubblewrap cannot run.** On Linux, Claude Code's
  credential scrub (`CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1`, which a provider's
  round sets) needs bubblewrap, and Claude Code does not start without it;
  a hardened container cannot create bubblewrap's namespaces, which is why
  the server's provider rounds failed. `"providerSubprocessScrub": false` in
  `config.json` (written by hand; absent means on, as before) runs them with
  the scrub off: the approved commands of those rounds then see the
  provider's key in their environment, and Settings and the build's start
  page say so. With the scrub on, a round it keeps from starting says how
  to turn it off ([docs/server.md](docs/server.md), §7).
- **Provider rounds without the Claude plan's sign-in.** A reserve
  provider's round runs Claude Code with its own configuration folder,
  `<briefstack home>/providers/claude-config`, which holds no sign-in: the
  plan's `/login` is not in the round, whatever the provider's address. A
  sign-in file found there stops the round (`provider.configDirSignedIn`;
  on Linux and Windows, not a macOS Keychain entry).
- **Creations, the chat, improvements and the model reviews read Claude
  Code's stderr**, as task rounds do: a Claude Code that wrote much there
  could block them, and their failures now say the exit code and its last
  lines (redacted). A proposal and a skill's review keep the whole reason.
- A build already cancelled is no longer shown as still cancelling for the
  moment its cancel's mark is cleared.
- `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` now reaches briefstack's
  sessions when set. With the app folder read-only, `usage set` and
  improvements fail with a clear error (`usage.repoReadOnly`,
  `improve.repoReadOnly`).

## 1.3.0 — 2026-11-26

What phase 11 adds ([brief](docs/history/BRIEF-phase-11.md),
[plan](docs/history/PLAN-phase-11.md); decisions in
[`docs/decisions.md`](docs/decisions.md), "Phase 11"). Phase 11 was
accepted on its real check (`scripts/real/check-build-parallel.ts`,
"Phase 11: accepted"), through the API: two cards at once, one conflict
redone and joined, the checks run again on a joined commit. Among what
was not seen in real, only in tests: the board's page itself, overlapping
areas kept apart, one card at a time with a moved head, a second
conflict, checks that fail only on the joined tree, pauses, cancels and
restarts with several cards, a full shared limit, more than two cards at
once, macOS and Linux.

- **The build's board.** The planner proposes cards with an area (the
  paths or folders each is expected to change) and a size. Before the
  start you edit a card's text, dependencies, area (one path per line) and
  size, add or remove cards, reorder them (a card never goes above one it
  depends on, and the page says so), and choose how many run at once (1 to
  4; the page offers 2, the API's default is 1). While it runs, the
  build's page shows the cards in columns: pending, blocked, running,
  waiting, done, skipped (with why: the card it depends on, or the build's
  cancel). A build planned with 1.2.0 has no areas, and a card without one
  counts as the whole project, so its cards run one at a time.
- **Cards in parallel.** Cards whose dependencies are done and whose areas
  do not overlap run at the same time, each in its own worktree, each a
  session in the shared limit. **Parallel cards spend the plan's 5-hour
  window faster** (more work at once, not more work per window). A card is
  joined to the build's branch when its rounds pass, one join at a time;
  one joined onto other cards' changes runs the build's checks again on
  the joined tree first (when the build has checks). A card that collides
  is redone once on top of what was joined; a second failure leaves it
  waiting for you. Over the usage threshold no card starts and the build
  pauses once the running ones end; cancel ends every running card.
- With one card at a time a build runs as in 1.2.0, but a task joined onto
  a branch that moved (you approved a waiting task meanwhile) is now
  checked again on the joined tree (when the build has checks), and may be
  redone once.
- A restart leaves every running card waiting; resuming a build with more
  than one card at a time starts them again on the build's branch.
- Git: a task's branch is deleted with `update-ref -d` (no rewrite of
  `.git/config`), and a configuration read that failed while another git
  wrote it is tried again.

## 1.2.0 — 2026-11-25

**Upgrading from 1.1.0:**

- To let a creation hand code to Codex, run Codex's check again in
  Settings: a check saved by 1.1.0 has no no-shell part, so creations do
  not offer Codex until it passes once more. Tasks are not affected.
- The new `implementer` agent ships with the Balanced profile's model and
  effort. If your active profile is another one, choose it again on the
  Usage page (or `npx briefstack usage set <profile>`) so the
  implementer gets your profile's `work` model and effort.

What phase 10 adds ([brief](docs/history/BRIEF-phase-10.md), [plan](docs/history/PLAN-phase-10.md);
decisions in [`docs/decisions.md`](docs/decisions.md), "Phase 10"). Phase 10
was accepted on its real check (`scripts/real/check-creation-code.ts`,
"Phase 10: accepted"); a command off the list being refused was not seen
in real, only in tests.

### A first version of the code in a creation

- At the spec checkpoint of the web app, a `software` project for Claude
  Code may get "workspace and a first version of the code" (the default
  stays "workspace only"), with the exact commands the step may run, the
  checks to run at the end (at least one) and the fix passes (0 to 2).
- A new step, `implement`, after validate-review: the workspace is
  committed first; an `implementer` agent with no shell writes the code
  inside the project folder and runs only the listed commands, through
  briefstack (anything else is denied without asking anyone and listed);
  the checks run, a failure gets a fix pass, and the code is committed
  apart. Checks that still fail leave the code with a warning, never a
  failed creation. Protected files (briefstack's, Claude Code's settings
  and hooks, `.mcp.json`) changed by anyone are put back first, and so are
  skills, commands and agents that declare hooks in their frontmatter, as
  a task refuses them; the result screen lists them with the reason. A
  protected file, or a definition with hooks, that git ignored when the
  step started goes back as it was and stays out of the code commit even
  if its ignore line was removed (briefstack adds it to the repository's
  own `.git/info/exclude`); other ignored files are not watched. When
  those ignored files cannot be read first, the step does not run and the
  screen says why.
- Bounds in Settings: the step's minutes (default 30) and the
  implementer's tool calls (default 150). The plan usage is read before
  the step; at or above the warning thresholds, or unread, it does not
  start.
- The creation page and the result screen show the step: the two
  commits, the commands run and denied, each run of the checks, Codex's
  calls and tokens, and the brief's "Current status" (what is left).
- The terminal `/new-project` flow is unchanged.

### Codex without its shell

- Measured first (8 real calls): with `--disable shell_tool` and the rest
  of what could run commands off (the user's `config.toml` ignored, web
  search off), Codex 0.167.0 ran no command, wrote nothing outside the
  folder and read no text file.
- A creation may tick Codex (off by default) when Codex is on and its
  check passed; the check gains a no-model no-shell part. Codex is used
  only at the version checked, with the calls-per-round limit for the
  whole step. Tasks keep Codex with its shell as before.

## 1.1.0 — 2026-11-22

**Upgrading from 1.0.0:**

- Usage profiles have a `work` entry (the model and effort of a task's
  session). Every preset needs it, user presets included, so a
  `usage-profiles.json` of your own from 1.0.0 no longer loads until you
  add `work` to each preset (the error names the missing field; no
  default is filled in).
- Tasks and builds need git 2.40 or later.

What phases 7, 8 and 9 add. The briefs are in [`docs/history/`](docs/history/)
([phase 7](docs/history/BRIEF-phase-7.md), [phase 8](docs/history/BRIEF-phase-8.md),
[phase 9](docs/history/BRIEF-phase-9.md)); the decisions are in
[`docs/decisions.md`](docs/decisions.md).

### Tasks in existing projects (phase 7)

- A task on a `claude-code` project briefstack created: Claude works in a
  separate copy (a git worktree on its own branch), never in the user's
  folder.
- Every shell command and web request asks first, in a dialog with the
  exact command: once, for the rest of the task, or deny.
- The session loads the project's `CLAUDE.md`, agents and skills; the
  project's hooks never run.
- The result is a diff to review, with validations (files outside the
  copy, settings or hooks, hidden lines, secrets, personal paths); approve
  applies it as one commit on the project's branch, ask for changes runs
  another round on the same branch, revert undoes an approved one,
  discard drops it. Nothing is pushed.
- Tasks start from the project's page or from the chat, with a card to
  confirm.
- Usage profiles have a `work` entry (the model and effort of a task's
  session); see "Upgrading from 1.0.0" above.
- The project's declared checks run only after a click and a
  confirmation on the proposal page.
- Tasks share the active-sessions limit with creations, one per project
  at a time.

### Codex in tasks (phase 8)

- Off by default. With the Settings switch on and the status check
  passed, a task's Claude session may hand code writing to the user's own
  Codex CLI (`delegate_to_codex`), inside the task's copy; Claude reviews
  its work, and the diff, the checks and the approval stay the control.
- The proposal page shows each Codex call, its duration, what it ran and
  its tokens as Codex counts them; cancelling a task ends Codex's whole
  process tree.
- Codex's sandbox on Windows was measured: it can read outside the copy
  and reach 127.0.0.1 and the Internet; the README and Settings say so.

### Builds (phase 9)

- "Implement" on a project with a `docs/BRIEF.md`: a planner session with
  no tools proposes a queue of tasks, commands and checks; the user edits
  and approves it once, with the exact commands a round may run, the
  checks, fix rounds and usage thresholds.
- The queue runs unattended on an integration branch: commands off the
  list are denied without a dialog and recorded, checks run after each
  round, a failing task gets fix rounds and then waits for the user, its
  dependents are skipped. A build's own rounds never offer Codex (its
  commands would not pass through the list; this replaces the brief's
  "only through phase 8's switch"); a waiting task the user opens and runs
  as an ordinary task still can.
- Pause and resume, a pause by plan usage that resumes by itself at the
  reset, cancel, and a restart that leaves a build interrupted.
- The build's page: progress, Claude's tokens per task, the whole change,
  and apply (one commit on the project's branch), revert and discard.
  Discarding an applied build deletes only its branch; it can still be
  reverted.
- Safety: the integration branch is never moved or removed while a folder
  has it checked out; a start with no checks needs an explicit
  confirmation; the start page says that the list limits command lines,
  not what an approved command runs. Tasks and builds need git 2.40 or
  later.

### Projects and Usage pages (phase 9, step 33)

- Archive and restore an interrupted or cancelled creation.
- Export the projects list as CSV, with no paths.
- A note on the week's plan window: its figure, its reset day and what
  runs now.
- "New preset based on…": a user preset made from another one on the
  Usage page.

## 1.0.0 — 2026-10-25

First public release. briefstack was built in phases; the brief and plan of
each are in [`docs/history/`](docs/history/) and the decisions in
[`docs/decisions.md`](docs/decisions.md).

### Creator and library (phase 1)

- The `/new-project` flow in Claude Code: a main session and five agents
  (interviewer, researcher, architect, generator, reviewer) that turn an
  idea into a spec the user approves, then a project folder for Claude
  Code or the Claude app.
- The `briefstack` CLI: `init`, `library`, `paths`, `spec check`,
  `scaffold`, `validate`, `usage`, `commit`, `event`.
- Base templates (software, learning or management, generic), base skills
  and the rule that picks the target.
- The personal library: Markdown notes, kept as a git repository, with a
  secret check on every write.
- Usage profiles (saver, balanced, max) for each agent's model and effort.

### Local web app (phase 2)

- `briefstack web`: a server on 127.0.0.1 with a launch token, running
  creations through the Agent SDK with the user's own Claude Code.
- A guard on every session: writes only inside the projects folder, the
  session folder and folders granted for one creation; permission
  requests asked to the user or denied in unattended mode.
- Projects, sessions, the library editor with its history, settings.

### Live agent panel (phase 3)

- A live view of every agent of a creation: status, tool in use, model
  and effort, timeline, denied calls, and plan usage at the start and now.

### Chat and several creations (phase 4)

- A global chat about projects, the library, creations and usage, with no
  file or shell tools; every change it proposes is a card to confirm.
- Several creations at the same time, with a limit set in Settings.

### Self-improvement (phase 5)

- Proposals to improve the creation flow's own agents, skill and
  templates, prepared in a separate worktree, checked, tested and safety
  reviewed, applied as one commit only after approval, and revertible.
- Suggestions after a creation, from what went wrong in it.

### Interface (UI pass)

- A new design in light and dark themes, at desktop and phone widths, in
  English and Spanish.

### Skills library (phase 6)

- Third-party skills from public GitHub links: pinned to a commit,
  fetched into quarantine, reviewed by static checks and a short model
  review, never executed; installed into projects only when approved, and
  checked against their hashes.
- A plan-usage warning before expensive actions, archived projects, and
  discarded suggestions.

### Release

- briefstack runs with whatever the user set up for their own Claude
  Code: a Claude plan, their own API key, or a cloud provider. The web
  app and the CLI say which one is in use, and what to do when Claude
  Code is missing, too old or not signed in. Plan usage is shown only
  with a plan.
- `npm install` builds the app, so `npx briefstack` works from a clone.
- Dependencies updated for the security advisories `npm audit` reported:
  markdown-it 15.0.3, and body-parser 2.4.0 and fast-uri 3.1.9 through the
  Agent SDK.
- The CI runs on Linux, Windows and macOS.
- README, license (MIT), security policy, contributing guide and this
  changelog.
