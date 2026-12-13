# briefstack — Phase 13 brief: free workers in builds

> `v1.4.0` is prepared and phase 12 is accepted. This file is the source of
> truth for phase 13. If something here conflicts with a later instruction in
> chat, follow the most conservative reading and record it in
> `docs/decisions.md`. Approved by the user on 2026-12-09, section by section,
> including working **unattended**: after H0's real result, the plan and the
> milestones go ahead without a stop for approval unless a stop condition in
> §9 is met.

## 1. What phase 13 is

The user pays only for Claude (a Pro plan). He wants builds to also use
**free workers** — Codex signed in with a free ChatGPT account, and
OpenRouter's free (`:free`) models — so that a build spends less of the
Claude plan and runs more cards at once. Claude stays the planner, the
reviewer and the one who redoes what a free worker gets wrong. Today a
reserve provider (phase 12) runs cards only once the plan reaches the usage
threshold, and Codex is off in server mode and never runs a build's card.

## 2. Decisions confirmed by the user (2026-12-09)

1. **Scope:** H0 measures Codex in the hardened container first; Codex
   without its shell in builds; free workers as fixed slots; routing by card
   size; a daily request budget per worker with a fall back to Claude; a
   free worker's failed card redone by Claude; an optional quick Claude
   review before a free worker's card joins. Out of scope: Telegram, paid
   providers, local models, Gemini.
2. **Design for OpenRouter's lowest free limit** (50 requests a day, 20 a
   minute, per OpenRouter's documentation as cited in `docs/server.md`). The
   user will buy the one-time credits that raise it to 1000 a day later,
   once everything else is done: raising it must be a `config.json` change,
   not a code change.
3. **H0 for Codex in the container (§6):** a diagnosis script run by the
   user inside the container. **Stop rule:** if Codex works there only by
   weakening the container (capabilities, namespaces, writes outside its
   volume, or a sandbox mode wider than `workspace-write`), Codex is dropped
   on the server and the user decides; the phase goes on with OpenRouter.
4. **Workers:** Claude, Codex (if H0 passes) and each `reserveProviders`
   entry. Each free worker has a **most-cards-at-once** setting, default 1.
   `buildSlotsCap` stays the machine's total.
5. **Routing:** the planner marks each card `simple` (one area, a small
   mechanical change: tests, docs, a page, a bounded function) or `normal`.
   **Sensitive areas always go to Claude**, by a fixed rule in code, not the
   model's opinion: the tasks' guard and permissions, sign-in and sessions,
   secret handling, CI, `package.json` and lockfiles (new dependencies), and
   `scripts/real/`. `simple` cards go to a free worker with budget and a free
   slot; `normal` cards go to Claude. **The start page shows each card's
   worker and the user can change any before starting** (note, 2026-12-12,
   the user's decision: any card **outside the sensitive areas**; a
   sensitive card is shown fixed on Claude with the reason and cannot be
   moved, not even by hand; decisions.md, "Phase 13: the user's decisions
   (2026-12-12)"); nothing is asked
   once the build runs. At the usage threshold, phase 12's choice stays
   (pause or reserve); with reserve, `normal` cards may also go to a free
   worker, never sensitive ones (those wait for Claude). (Note, 2026-12-13,
   the user's decision: the reserve too only with the project's free
   workers on; off, the build pauses at the threshold; decisions.md, "Phase
   13: the user's decisions (2026-12-13)".)
6. **Codex in a build** runs a card's rounds itself, without its shell
   (phase 10's measured no-shell set): it edits files in the card's
   worktree and runs no command; briefstack runs the checks after each round
   as for every card. Each card shows its worker.
7. **Daily budget and fall back:**
   - `dailyRequests` per worker in `config.json` (OpenRouter default 50);
     briefstack counts each model answer of a round as one request (an
     approximation the real check measures).
   - A card starts on a free worker only if the worker has enough requests
     left for a whole card: a configurable default at first, then the mean
     briefstack measured on earlier cards.
   - On a rate-limit error (429) mid-round: wait one minute and retry once
     (it may be the per-minute limit); on the second, the worker is
     **exhausted until its limit resets** — the reset time from the error
     when it carries one, otherwise as measured in real (not assumed).
   - **The card goes to Claude from scratch**, from the card's base; a free
     worker's partial changes are discarded. With the plan at the threshold,
     the start choice applies (pause or wait).
   - Codex: its 5-hour and weekly limits; its "limit reached" answer marks
     it exhausted until the reset it gives, or one hour if none. H0 measures
     how it says so.
   - Counters survive a restart (in briefstack's home). Settings shows each
     worker's use today and what is left; a card shows when it changed
     worker and why.
8. **Quality of a free worker's card, in order:**
   - the usual checks after each round; on failure, **one fix round** by the
     same worker (`freeFixRounds`, configurable), then **Claude redoes the
     card from scratch**;
   - **a fixed filter in code before the join**: the diff is rejected,
     without asking any model, if it touches files outside the card's area
     or in a sensitive area, deletes or skips tests (`skip`, `only`, `todo`),
     adds lint or type suppressions (`eslint-disable`, `@ts-ignore`,
     `@ts-expect-error`), touches the checks' configuration (lint,
     tsconfig, CI, `package.json` scripts), or is over a size cap; a rejected
     card is redone by Claude with the reason on the card;
   - **a quick Claude review** (on by default for free workers' cards,
     chosen on the start page): a call with no tools that gets the card's
     description and its diff and answers `apto` or `no apto` with reasons;
     `no apto` means Claude redoes the card with those reasons;
   - Claude's own cards are unchanged;
   - **a summary per worker at the end of the build**: cards done, redone by
     Claude, rejected by the filter or by the review, requests and tokens.
9. **Security and data:**
   - Each worker gets only its own credential. Codex's `auth.json` stays in
     its own folder in the home volume (owner-only, out of backups); Codex's
     rounds get no Anthropic credential and no provider key (today's
     `codexEnvironment`); Claude's and the providers' rounds never see
     `auth.json`.
   - **Codex in server mode stays off by default**; a setting written by
     hand in `config.json` turns it on, for builds only. Tasks and creations
     in server mode stay without Codex.
   - Codex runs without its shell, MCP servers or web search, and writes
     only in its card's worktree (measured in H0, checked again in real).
   - The outbound allowlist gets only the hosts H0 measures, exact names.
   - **Free workers are on or off per project, remembered, off by default**:
     a project the user does not mark sends no code to a third party. The
     start page and `docs/server.md` say where the code goes and point to
     the training settings (ChatGPT's data controls for Codex; OpenRouter's
     privacy settings for free endpoints).
   - A card's worktree holds tracked files only, so an ignored `.env` reaches
     no worker: a test proves it.

## 3. Features

- Workers in `config.json` and Settings (per-worker most-cards-at-once,
  `dailyRequests`, use today), Codex in server mode for builds (off by
  default), per-project free workers switch.
- The planner's `simple`/`normal` mark, the sensitive-area rule, the start
  page's assignment, Codex as a card's worker.
- Budgets, 429 handling, fall back to Claude, Codex's limit answer.
- `freeFixRounds`, the fixed filter, the quick review, the summary per
  worker.
- `docs/server.md` (Codex in the container, its hosts, its sign-in by device
  code, the training settings), README, `docs/api.md`, CHANGELOG
  «Unreleased».

## 4. Security

- Local mode and its security model are unchanged; Codex on Windows keeps
  phase 8's and phase 10's behaviour.
- Builds' model (exact list of commands, no dialog, integration branch,
  final apply) is unchanged whatever the worker.
- No worker gets another worker's credential; keys and `auth.json` are never
  in an API response, a log line, a page or a file of the project.
- The fixed filter runs in code before any join and cannot be turned off for
  free workers; the review is extra, not a replacement.

## 5. Verification — definition of done

- Unit tests: the worker settings and their defaults; routing (`simple`,
  `normal`, sensitive areas always to Claude whatever the mark); the
  per-project switch off by default; budget counting, the start rule, 429
  once and twice, the reset, counters across a restart; the fall back from
  scratch; Codex's limit answer; every case of the fixed filter; the review
  verdicts; the summary; credentials never crossing workers; an ignored
  `.env` absent from a card's worktree.
- e2e over the fakes: a build with fake free workers where a sensitive card
  goes to Claude, a worker runs out and its card moves to Claude, the filter
  rejects a cheating diff, and the review rejects another; the start page's
  assignment and the per-project switch.
- Build, lint, unit and e2e pass; CI green on Linux, Windows and macOS.
- **Real checks** in `scripts/real/`, prepared by Claude Code and run only by
  the user **inside the container on the server**: (a) H0's
  `diagnose-codex.ts`; (b) `check-build-free.ts`, a short build with four
  `simple` cards and one sensitive card: the sensitive card on Claude, the
  `simple` ones on OpenRouter and Codex, a worker run out on purpose (a low
  `dailyRequests`) whose card moves to Claude from scratch, the review on
  each free worker's card, no key or `auth.json` content in any output, line
  or file, the summary right, and a cap on Claude rounds (for example 3) with
  their tokens.
- Phase 13 is not done before the user runs the real checks and accepts them.

## 6. H0 — verify before designing

Record each item in `docs/decisions.md` with source, date and conclusion.

**Real, by the user (`scripts/real/diagnose-codex.ts`, prepared by Claude
Code):** inside the container, with Codex's exact no-shell arguments as
briefstack builds them, in a temporary git repo:
1. Codex starts with the read-only file system and no capabilities.
2. Its sign-in (device code) is valid, and still valid after a container
   restart.
3. The hosts it needs (from the proxy's denials, then allowed by exact name).
4. Without its shell: asked to run a command, it cannot; asked to write
   outside the repo, or inside the repo's `.git` (a hook, a filter in
   `.git/config`), it cannot.
5. What one small real card costs: time, tokens, and whatever Codex reports
   of its limits.
6. No content of `auth.json` in any output, line or repo file.
7. How Codex says a limit was reached (from its source or documentation at
   the version measured, cited; and in real if it happens).

**By code and documentation (Claude Code):**
8. How a build picks a card's runner today (phase 12's provider per card)
   and the smallest change for a worker per card, Codex included.
9. The planner's card schema and where `simple`/`normal` fits.
10. How a 429 reaches briefstack from Claude Code with OpenRouter (the
    result's fields, stderr) and from Codex (its JSON events).
11. Where per-project settings live and where daily counters can persist.
12. How to count a round's requests from the SDK's messages and from
    Codex's events.

## 7. Out of scope

Telegram; paid providers; local models; Gemini; Codex in tasks or creations
in server mode; changing the container beyond what H0 measures (done
outside briefstack with the user's server chat).

## 8. Version

At the end, **1.5.0**, with «Server changes needed» first (Codex in the
image, its folder, its hosts, its sign-in, the `config.json` settings).

## 9. Working rules

- Tag `phase-13-start` before the first change (if refused, record it and go
  on; the user creates it).
- `docs/PLAN-phase-13.md` with milestones and a Status section kept current.
- **H0's real part stops the work until the user's result arrives** (note,
  2026-12-12, the user's decision: M1 and M2 go ahead before it; M3 still
  waits for it; decisions.md, "Phase 13: the user's decisions
  (2026-12-12)"). Then
  the plan and the milestones go on without a stop for approval, unless: an
  H0 item makes a §2 decision impossible or unsafe; the work needs a change
  to the tasks' guard, S8 for ordinary tasks, phase 9's security model, or
  local mode's security; any security doubt.
- Small commits, one concern each, **gates green before each commit, commit
  by commit**, CI checked after each push, **no commit of a milestone
  before the previous one's CI is green**.
- Write and edit files only with the Write and Edit tools.
- No real Claude, Codex or provider sessions; no real key or `auth.json`
  read.
