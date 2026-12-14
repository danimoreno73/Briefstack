# briefstack — Phase 13 plan: free workers in builds

Plan for [BRIEF-phase-13.md](BRIEF-phase-13.md). H0 is in
[decisions.md](decisions.md), "Phase 13: H0", with sources and dates; the
milestones follow from it. Work happens on `main`, from `4cef400` (`v1.4.0`).
The tag `phase-13-start` is the user's to create, on `4cef400`: the session
creates no tag. Small commits, one concern each; build, lint, unit and e2e
tests green before each commit; CI checked after each push and green on
Linux, Windows and macOS before the next milestone's first commit.

**H0's real part stops the work** (the brief's §9): the user runs
`scripts/real/diagnose-codex.ts` inside the server's container, and M3 does
not start before that result is in decisions.md. M1 and M2 go ahead before
it, by the user's decision of 2026-12-12 (decisions.md, "Phase 13: the
user's decisions (2026-12-12)"): neither runs Codex. After the result, the
milestones go on unattended unless a stop condition of the brief's §9 is
met. Every choice
made without the user goes in decisions.md, "Decisiones sin Dani (fase 13)".

## 0. Status

Updated 2026-12-14 (step 47: one switch for the reserve too, by the user's
decision of 2026-12-13; M4 and M5 done before H0's real result; M3 and M6
wait for it).

| # | Milestone | State |
|---|---|---|
| H0 | Verify before designing (BRIEF §6): points 7 to 12 by code and documentation; points 1 to 6 (and 7 in real, if a limit is reached) by the user inside the container | code and documentation done (step 45: `f4cf787`, review fixes `2bed5de`), decisions.md "Phase 13: H0"; `scripts/real/diagnose-codex.ts` prepared (step 45: `190583f`, `d0c9a6e`), in 1.4.1, **not run**; waiting for the user's run |
| M1 | Workers in `config.json` and Settings; Codex in server mode for builds (off by default); the per-project free-workers switch (off by default); the daily counters | done in step 46 (`841473a`, `13158b2`, `2a99baa`, `74a1939`, and its docs), before H0's real result by the user's decision; nothing runs on a free worker in M1 but phase 12's reserve |
| M2 | Routing: the planner's `simple`/`normal` mark, the sensitive-area rule in code, the start page's assignment, each card's worker | done in step 46 (`9fc2449`, `c4da8f4`, `830930a`, `13f16f1`, and its docs), before H0's real result by the user's decision. The budget, the 429 and the fall back came with M4 |
| M3 | Codex as a card's worker, without its shell (**only if H0's real result allows it**; otherwise dropped on the server and the user decides, the brief's §2.3) | not started; **waits for H0's real result** |
| One switch | The project's free-workers switch also gates phase 12's reserve (the user's decision of 2026-12-13) | done in step 47 |
| M4 | Budgets, 429 handling, the fall back to Claude from scratch, Codex's limit answer | done in step 47, before H0's real result by the user's decision (Codex's limit only as a tested function; the reset of OpenRouter's day is a documented guess for M6's real check to measure) |
| M5 | Quality: `freeFixRounds`, the fixed filter, the quick Claude review, the summary per worker | done in step 47, before H0's real result by the user's decision (the filter has no setting; the review is on by default; the reserve at the threshold is unchanged) |
| M6 | Docs (`docs/server.md`, README, `docs/api.md`, CHANGELOG) and the real check `check-build-free.ts`, prepared, not run | not started |
| Real | The real checks, run by the user inside the container | not started |
| Accepted | The user's acceptance; version 1.5.0 | not started |

## 1. What H0 already settles (code and documentation)

Each point is in decisions.md, "Phase 13: H0", with its source.

1. **A card's runner is one seam.** A build already picks a runner per card:
   phase 12's `provider` goes from the build (`launch` → `runCard` →
   `attempt`) through `UnattendedRound` to `TaskRunnerStartOptions`, and the
   SDK runner turns it into the provider's environment. A worker per card is
   that field generalised (Claude, a reserve provider or Codex), chosen per
   card from the approved assignment instead of per pass from the usage
   gate. Codex needs its own `TaskRunner` (a `codex exec` per round, without
   its shell), behind the same interface.
2. **The planner's mark fits next to `size`.** `queueItemSchema` gets an
   optional `kind` (`simple` | `normal`), required in `plannerOutputSchema`
   as `area` and `size` are, optional when read back (old builds read as
   `normal`). The sensitive-area rule reads `area` in code; the planner's
   mark never overrides it.
3. **Per-project switch and counters live in briefstack's home**, as the
   checks the user confirmed per project do (`<home>/checks/<slug>.json`):
   nothing in the project's repository, written atomically (temp file and
   rename, as `build.json`).
4. **A 429 reaches briefstack after Claude Code's own retries**, and Codex's
   limit only as a message: details in decisions.md. M4 reads both.
5. **Codex without its shell cannot read files** (phase 10's H0): a Codex
   card's instruction must carry what it needs of the files it edits. M3
   designs that, bounded, and measured first in H0's real call (point 2's
   edit of an existing file).
6. **`/tmp` and `$TMPDIR` are writable roots of Codex's `workspace-write`
   on Linux by default.** H0's real point 4 measures it with briefstack's
   exact arguments and, if a write there passes, the same call with them
   excluded; M3 adds the exclusion if it closes it. **If it does not, M3
   stops**: Codex is not used on the server until the user decides (the
   brief's §2.3 and §2.9).
7. **Codex's Linux sandbox in the hardened container is not verified.**
   If H0's real point 1 or 2 shows it starts only with the container
   weakened, or with a sandbox wider than `workspace-write`, that is the
   brief's §2.3 stop: Codex is dropped on the server, the phase goes on
   with OpenRouter.
8. **A free worker's request count from the SDK's messages is a lower
   bound** (Claude Code's small-model and auxiliary calls also go to the
   provider): M4 keeps a margin, and the real check compares it with
   OpenRouter's own count.

## 2. Milestones

Detailed when H0's real result is in, from the brief's §2 to §5. Each one
ends with its tests (the brief's §5) and a review before the next one.

### M1 — Workers, settings and counters
Worker settings in `config.json` (per-worker most-cards-at-once, default 1;
`dailyRequests`, OpenRouter default 50; raising it is a `config.json`
change), Codex for builds in server mode written by hand (off by default),
the per-project switch (remembered, off by default), counters that survive a
restart, Settings showing use today and what is left.

### M2 — Routing and the start page
The planner's `simple`/`normal` mark; the sensitive-area rule in code (the
tasks' guard and permissions, sign-in and sessions, secret handling, CI,
`package.json` and lockfiles, `scripts/real/`); `simple` cards to a free
worker with budget and a free slot, the rest to Claude; the start page shows
and lets the user change each card's worker, except that a sensitive card
stays fixed on Claude with its reason (the user's decision of 2026-12-12);
at the threshold, phase 12's choice, with sensitive cards waiting for
Claude.

### M3 — Codex as a card's worker (conditional)
Only if H0's real result shows Codex works in the container without
weakening it. Rounds with phase 10's no-shell set, in the card's worktree,
checks by briefstack after each round, the card showing its worker.

### M4 — Budgets and the fall back
Request counting per round, the start rule (a default, then the measured
mean), a 429: wait a minute and retry once, then exhausted until the reset;
the card to Claude from the card's base, the free worker's changes
discarded; Codex's limit answer.

### M5 — Quality of a free worker's card
`freeFixRounds`, the fixed filter before the join (cannot be turned off for
free workers), the quick review with no tools (on by default), the summary
per worker at the end of the build.

### M6 — Docs and the real check
`docs/server.md` (Codex in the container, its hosts, its device-code
sign-in, the training settings), README, `docs/api.md`, CHANGELOG
"Unreleased"; `scripts/real/check-build-free.ts` (the brief's §5 (b)),
prepared, not run.
