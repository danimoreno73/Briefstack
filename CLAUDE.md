# briefstack

Local tool that turns an idea into a ready-to-use Claude project and learns from
each one.

## Current state

Phases 7 to 12 are done (tags `phase-7-done` … `phase-12-done`): tasks
in existing projects; Codex in tasks (off by default); builds (from a
project's brief, briefstack plans a queue of tasks and runs it unattended
on an integration branch; the user applies the whole build at the end);
a creation that can also write a first version of the code (web app,
`software` projects for Claude Code, chosen at the spec checkpoint), with
an `implementer` agent that has no shell, the exact commands the user
approved, checks and fix passes, two commits, and Codex without its shell
when ticked; the build's board, whose cards (area and size) run in
parallel in their own worktrees and are joined one at a time, with the
checks run again on a joined tree and one redo; and a server mode
(`briefstack web --server`, in a hardened container reached through
Tailscale, with an access secret and device sessions) with reserve
providers that let a build go on past the usage threshold
(`docs/server.md`; `providerSubprocessScrub` where bubblewrap cannot
run). Their briefs and plans are in `docs/history/` (phase 8 has a brief
with what changed and no plan); their decisions are in
`docs/decisions.md`, "Phase 7" to "Phase 12" (the closes: "Phase 7: M9
accepted, phase closed", "Phase 8: closed", "Phase 9: accepted", "Phase
10: accepted", "Phase 11: accepted", "Phase 12: accepted"). What they
leave open is in `docs/IDEAS.md` §7 to §12.

Phase 13 is under way: free workers for a build (Codex and free models on
simple cards). Its brief and plan are `docs/BRIEF-phase-13.md` and
`docs/PLAN-phase-13.md` (the plan's Status section says where it is); its
decisions are in `docs/decisions.md`, "Phase 13: H0", "Phase 13: the
user's decisions (2026-12-12)" and "Decisiones sin Dani (fase 13)". H0's
code and documentation part is done; its real run
(`scripts/real/diagnose-codex.ts`, Codex in the server's container) is
prepared and is the user's to run. By the user's decision of 2026-12-12,
M1 and M2 go ahead before that result (they run no Codex); M3 and the
milestones after it do not start before the result is in
`docs/decisions.md`. A sensitive card stays on Claude and cannot be moved
by hand.

`v1.0.0` to `v1.3.0` are published and `v1.4.0` and `v1.4.1` are tagged
(the release of `v1.4.1` is the user's to make). The living
backlog is `docs/IDEAS.md`. The briefs and plans of phases 1–12, the UI
pass, the release and backlogs 1 and 2 are in `docs/history/` (tags
`phase-1-done` … `phase-12-done`, `ui-done`, `v1.0.0`, `backlog-1-done`,
`backlog-2-done`); open them only when needed. Contributors' rules are
also in `CONTRIBUTING.md`.

## Commands

- `npm run build` — type-check and build
- `npm test` — run vitest
- `npm run lint` — lint
- `npm run briefstack -- <command>` — run the CLI from source

A task is not done until build, tests and lint pass. Run them; do not assume.

CI runs on GitHub (Linux, Windows and macOS). After every push, check it with `gh run list` and
`gh run watch` (if `gh` is not available, say so and read the public API,
`https://api.github.com/repos/danimoreno73/Briefstack/actions/runs`). A
milestone is not done while CI is red; local Windows runs do not stand in for it.

## Layout

- `src/` — the `briefstack` CLI and its library code
- `library/` — base library shipped with the repo (templates, skills, rules, usage profiles)
- `.claude/skills/new-project/` — the entry-point skill
- `.claude/agents/` — the five flow agents and the implement step's `implementer`
- `tests/` — unit tests and fixture specs
- `docs/` — reference (web API, events, design, decisions) and the backlog
  (`IDEAS.md`); `docs/history/` — past briefs, plans and the UI audit

## Rules

- Cross-platform: native Windows, macOS, Linux. Use `node:path` and `node:os`;
  never build paths by string concatenation; no POSIX-only shell commands in code.
- No absolute paths from this machine in code, tests, templates or docs.
  In versioned documents, write this machine's paths with `<home>` or
  `<user>`, also when recording incidents.
- The personal library lives outside the repo. Never commit it, never read a
  user's real one in tests; use a temp directory.
- No secrets anywhere. No Anthropic API key, no `--bare`.
- `model` and `effort` in `.claude/agents/*.md` are written only by
  `briefstack usage set`. Do not edit them by hand.
- Deterministic work (creating folders, validating, rewriting frontmatter) is
  code with tests, not prompt instructions.
- Only launch agents in folders this tool created.
- Code and docs in English. User-facing strings in English and Spanish, all in
  `src/i18n/`.

## How to work

- Plan first and wait for approval before writing code.
- Small commits, one concern each.
- Write and edit files with the Write and Edit tools, never through shell
  heredocs, echo or inline scripts that embed the file's text.
- When the brief is ambiguous or contradicts itself, ask.
- If a Claude Code behaviour matters to the design, check the official docs
  instead of assuming, and note what you verified in `docs/decisions.md`.
