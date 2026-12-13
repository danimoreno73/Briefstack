# briefstack on a server

briefstack normally runs on your own computer: `briefstack web` listens on
127.0.0.1 and prints an address with a token that changes at every start.
Server mode lets it run on a machine of yours that stays on (a home server),
inside a container, reached from your computer and your phone through
[Tailscale](https://tailscale.com/), so builds go on day and night with your
computer off. Builds can also go on with a **reserve provider** when the Claude
plan's usage runs low.

This guide says what the container needs, which hosts it must reach, how to
start briefstack in server mode, which files it uses, an example compose file,
and what each credential risks and how to revoke it. briefstack does not ship
your environment: the image, the firewall or proxy, Tailscale and the keys are
yours to set up.

Sources and dates of what is said about Claude Code are in
[decisions.md](decisions.md), "Phase 12: H0" and "Phase 12: H0, the real
container".

## 1. What the container needs

- **Node.js 24** or later, **git 2.40** or later, and **Claude Code** with the
  same major and minor version as the pinned Agent SDK's `claudeCodeVersion`
  (Settings and `briefstack web`'s start say whether yours fits). Turn Claude
  Code's own updates off (`DISABLE_AUTOUPDATER=1`): the image decides the
  version.
- **briefstack**: a clone of this repository with `npm ci` (which also builds
  it). It may live in a folder the container cannot write (for example
  `/opt/briefstack`, owned by root); see §6.
- **A home volume** for the service user: `BRIEFSTACK_HOME` (the briefstack
  folder), the projects folder, `~/.claude` (Claude Code's sign-in and its
  project data) and npm's cache. Everything briefstack writes at run time is
  there or in the system's temp folder.
- **A non-root user**, all capabilities dropped, `no-new-privileges`, no Docker
  socket, memory and CPU limits: briefstack needs none of what they take away.
- **Sign Claude Code in once, without a browser in the container**
  ([authentication](https://code.claude.com/docs/en/authentication#log-in-to-claude-code)):
  either run `claude` in the container, type `/login`, press `c` to copy the
  sign-in address, open it in a browser on another device and paste the code
  back; or run `claude setup-token` on a machine with a browser and give the
  container the one-year token it prints as `CLAUDE_CODE_OAUTH_TOKEN`
  (briefstack passes that variable to its sessions). Builds read the Claude
  plan's usage; whether that reading works with a `setup-token` token is not
  documented, and neither real check below reads it (a reading costs a
  session). The first build shows it: a reading that fails pauses the build
  ("the plan usage could not be read") and tries again later; a `/login`
  sign-in avoids the question.
- **No compilers, no Python?** Fine for briefstack. A project whose
  dependencies build native modules (`node-gyp`) or need Python fails its
  `npm ci` in a build round. To build such projects, add the packages to the
  image (on Debian or Ubuntu: `apt-get install -y build-essential python3`) and
  rebuild it.

## 2. Outbound hosts

Give the container exact host names, not wildcards. From Claude Code's
[network access requirements](https://code.claude.com/docs/en/network-config#network-access-requirements)
and briefstack's own code:

| Host | Why | When |
|---|---|---|
| `api.anthropic.com` | Claude's API: every session, WebFetch's safety check, feature flags | always |
| `platform.claude.com` | OAuth token exchange, refresh and revocation | always, with a subscription sign-in |
| `claude.ai`, `claude.com` | the browser sign-in | only while signing in (the browser is on another device) |
| `registry.npmjs.org` | the projects' approved `npm ci` / `npm install` | when a build's commands install |
| `api.github.com`, `raw.githubusercontent.com` | the third-party skills library | only to add a skill from GitHub |
| `github.com`, `codeload.github.com` | git dependencies of a project | only if a project's own commands fetch them |
| `openrouter.ai` | the OpenRouter reserve provider | only if configured |
| `api.deepseek.com` | the DeepSeek reserve provider | only if configured |
| `api.moonshot.ai` | the Kimi reserve provider | only if configured |

Not needed with Claude Code's updates and nonessential traffic off
(`DISABLE_AUTOUPDATER=1`, `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`, which
briefstack passes to its sessions): `downloads.claude.ai`,
`storage.googleapis.com`, and the Datadog hosts. Never used by briefstack:
`mcp-proxy.anthropic.com`, `sso.claude.com`, and the desktop and artifact
hosts. Builds never push: no GitHub write access is needed.

**Through a proxy.** If the container goes out only through an HTTP proxy,
set `HTTPS_PROXY`, `HTTP_PROXY` (and their lowercase forms) and
`NODE_USE_ENV_PROXY=1`. briefstack passes the proxy variables to Claude Code
sessions, so the sessions, the commands a build round runs and a reserve
provider's sessions go out through it; briefstack's own requests (the skills
library, a provider's status check) follow it with `NODE_USE_ENV_PROXY=1`. A
build's checks run with their proxies pointed nowhere, on purpose: no network.
Node does not leave loopback out of the proxy by itself: set
`NO_PROXY=127.0.0.1,localhost` (and `no_proxy`) so that whatever calls the
server inside the container reaches it directly. The real checks do not
depend on it: their calls to the server use an agent of their own, which
never goes through the proxy.

## 3. Starting briefstack in server mode

```sh
briefstack web --port 4870 --server \
  --listen 0.0.0.0 \
  --allowed-hosts <your-server>.<your-tailnet>.ts.net:<port> \
  --access-secret-file /home/<user>/secrets/briefstack-access
```

- `--server` turns server mode on. Without it, briefstack runs exactly as on
  your computer (127.0.0.1, a token per start), and the three options below
  are a usage error.
- `--listen <address>`: an IP address; `0.0.0.0` inside a container (the host
  publishes the port on its own 127.0.0.1 only, §5). Default `127.0.0.1`.
- `--allowed-hosts <name:port,...>`: the names the browser will use, with the
  port it uses, separated by commas: with `tailscale serve --https=8445`,
  `<your-server>.<your-tailnet>.ts.net:8445`. No scheme, path or wildcard. The
  page must be opened at one of these names over HTTPS (Tailscale serves HTTPS);
  any other `Host` is refused. The loopback names on the listening port stay
  accepted, for checks run inside the container.
- `--access-secret-file <path>`: a file holding the access secret, at least 32
  characters on one line. Make one with, for example,
  `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))" > secret`
  and `chmod 600 secret`. The secret is read once at start and kept only as a
  digest; it is never taken from the command line, the environment or the
  page, and never logged. A file readable by other users prints a warning.

At start, server mode prints a warning with the address and the names, then
the address to open. It prints **no token and no secret**, so the container's
log holds neither. Codex is off in server mode.

**Signing in.** Open `https://<your-server>.<your-tailnet>.ts.net:<port>/` on
each device and type the access secret once. The device gets a session cookie
(`HttpOnly`, `Secure`, `SameSite=Strict`) that lasts 400 days from that
sign-in (it is not renewed by use): then sign in again. A device unused for
400 days is also forgotten by the server. After 5 wrong secrets in 15 minutes, signing in is locked for
15 minutes for everybody, the right secret included. Settings lists the
signed-in devices: sign one out, or sign out every device.

**Before restarting or updating it.** `GET /api/health` answers without a
session: `{ "ok": true, "version": "...", "busy": <n> }`. `busy` counts the
work under way now: creations not finished, task rounds and checks
running (a build's cards included), builds planning or running,
improvements at work, the chat while it answers ([api.md](api.md), "GET
/api/health"). A restart cuts what it counts: a script that restarts or
updates the container can wait until `busy` is `0`, for example from the
host with `curl -s http://127.0.0.1:4870/api/health`. A build paused for
usage counts `0`, and with `buildsAutoResume` it keeps its timer across
the restart. Some things count for long: a running build until it pauses
or ends (hours), and a creation or a task round left waiting for your
answer until you answer or cancel it. A script that waits for `0` should
have a limit of its own. Anyone who reaches the server can read `busy`
(it needs no session): it tells how active briefstack is, nothing more.

## 4. Files and settings

Everything below is under `BRIEFSTACK_HOME` (`~/.briefstack` by default).

- `config.json`: briefstack's settings. The ones for a server:
  - `buildsAutoResume` (`true` or `false`, default `false`; also in Settings):
    a build that a restart of the server interrupted resumes by itself when
    the server starts again (one paused for usage keeps waiting for its reset;
    one that kept dying is left interrupted after 3 starts in a row without a
    card ending). A creation in progress is still left interrupted.
  - `buildSlotsCap` (1 to 4, default 4; also in Settings): the most cards a
    build may run at once on this machine, whatever its start page asked.
  - `reserveProviders`: §7. Written by hand only; the page shows it and never
    changes it.
- `server/sessions.json`: the signed-in devices, as digests of their session
  tokens (never the tokens), with a label, the sign-in time and the last use.
  Owner-only (`0600`). The server keeps the list in memory: to sign every
  device out, use **Sign out every device** in Settings (deleting the file
  counts only after a restart).
- `tasks/`, `builds/`, `sessions/`, `library/`: as on a computer.

## 5. An example compose file

This publishes the port only on the host's 127.0.0.1; `tailscale serve`, on
the host, brings it to your tailnet over HTTPS. Adapt the names, the paths and
the image to yours.

```yaml
services:
  briefstack:
    image: <your-image-with-node-git-claude-code-and-briefstack>
    user: "1000:1000"
    command:
      - node
      - /opt/briefstack/dist/cli.js
      - web
      - --port
      - "4870"
      - --server
      - --listen
      - 0.0.0.0
      - --allowed-hosts
      - <your-server>.<your-tailnet>.ts.net:<port>
      - --access-secret-file
      - /home/briefstack/secrets/briefstack-access
    environment:
      HOME: /home/briefstack
      BRIEFSTACK_HOME: /home/briefstack/.briefstack
      DISABLE_AUTOUPDATER: "1"
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1"
      # With an outbound proxy:
      # HTTPS_PROXY: http://<proxy>:<port>
      # HTTP_PROXY: http://<proxy>:<port>
      # NODE_USE_ENV_PROXY: "1"
      # NO_PROXY: 127.0.0.1,localhost
    ports:
      - "127.0.0.1:4870:4870"
    volumes:
      - briefstack-home:/home/briefstack
    read_only: true
    tmpfs:
      - /tmp:exec,size=2g
    cap_drop: [ALL]
    security_opt: ["no-new-privileges:true"]
    mem_limit: 6g
    cpus: 4
    pids_limit: 2048
    restart: unless-stopped

volumes:
  briefstack-home:
```

On the host: `tailscale serve --bg --https=<port> http://127.0.0.1:4870`. Do
not use Tailscale Funnel: nothing should be open to the Internet.

A new named volume mounted at `/home/briefstack` takes the owner of that
folder in the image: create it in the image owned by the service user
(`1000:1000` here), or the service user cannot write its home.

## 6. A read-only app folder

When the briefstack folder cannot be written (the image's clone owned by
root):

- **The usage profile** cannot be changed from the page or with
  `briefstack usage set`: both write the flow agents' files in that folder, and
  give a clear error. Choose the profile when the image is built
  (`briefstack usage set <profile>` in the image's build). The profile the
  image chose is recorded in the home's `config.json` only if the home exists
  at build time; otherwise the page shows the agents' own settings.
- **Improvements** (which change briefstack's own files) need a writable
  clone, and give a clear error otherwise.
- Creations, tasks and builds are unaffected: they write the home and the
  projects folder.

## 7. Reserve providers

A build can go on with an Anthropic-compatible provider when the Claude plan's
usage is over the build's threshold. Configure them in `config.json`. The
model names below are **examples**: take the current ones from each
provider's guide.

```json
{
  "reserveProviders": [
    {
      "name": "openrouter",
      "baseUrl": "https://openrouter.ai/api",
      "model": "some-vendor/some-model:free",
      "keyFile": "/home/briefstack/secrets/openrouter.key",
      "note": "A free model (rate-limited); an intermediary: OpenRouter and the model's provider see the cards."
    },
    {
      "name": "deepseek",
      "baseUrl": "https://api.deepseek.com/anthropic",
      "model": "deepseek-flash[1m]",
      "smallModel": "deepseek-flash",
      "keyFile": "/home/briefstack/secrets/deepseek.key",
      "note": "Billed per use; data handled under DeepSeek's terms."
    },
    {
      "name": "kimi",
      "baseUrl": "https://api.moonshot.ai/anthropic",
      "model": "kimi-k3",
      "keyFile": "/home/briefstack/secrets/kimi.key"
    }
  ]
}
```

**In the hardened container of this guide, a reserve provider also needs
`"providerSubprocessScrub": false` in the same `config.json`**: without
bubblewrap Claude Code does not start a provider's round otherwise, and
with it off the round's approved commands see the key ("The credential
scrub and a hardened container", below).

**The OpenRouter entry above uses a free model** (a model ID ending in
`:free`). Pick one on
[openrouter.ai/models?supported_parameters=tools](https://openrouter.ai/models?supported_parameters=tools):
it must support tool calling, as every round of Claude Code uses tools
(OpenRouter's [tool calling](https://openrouter.ai/docs/features/tool-calling)
page: "You can find models that support tool calling by filtering on
openrouter.ai/models?supported_parameters=tools"). What OpenRouter's
pages say, read 2026-12-06, the first three from its
[limits](https://openrouter.ai/docs/api-reference/limits) page:

- "If you're using a free model variant (with an ID ending in `:free`),
  the following limits apply": 20 requests per minute, and 50 requests per
  day with less than 10 credits purchased (all time), 1000 a day with at
  least 10. A round of Claude Code makes a request for each of the
  model's turns, so 50 a day can run out within a few cards (not measured
  here).
- "If your account has a negative credit balance, you may see `402`
  errors, including for free models."
- "On free variants, purchase at least 10 credits to raise your daily
  limit, or switch to the paid variant of the model, which has no
  platform-level request cap."
- OpenRouter's [Claude Code guide](https://openrouter.ai/docs/guides/guides/claude-code-integration)
  does not mention free models, and warns that "Claude Code is optimized
  for Anthropic models and may not work correctly with other providers":
  a free model may fail a card where Claude would not, and that card then
  waits for you.

Two notes of ours: Claude Code may print an `unrecognized_model` notice
on stderr for a model name it does not know (seen with one free model,
whose round went on); and a free model is not a free provider: these
pages do not say what the model's provider does with the prompts, so
check the model's page and OpenRouter's privacy settings before sending a
project's code there.

**The paid alternative** is an Anthropic model through OpenRouter, billed
per use: for example `"model": "anthropic/claude-sonnet-5[1m]"`, with
OpenRouter's privacy and provider settings allowing only Anthropic (below).
Set the key's spending cap in OpenRouter's console either way (`0` while
you use only free models).

- `name`: lowercase letters, digits and `-`, unique. `baseUrl`: `https://`
  only. `model`: the model a round uses (and the opus, sonnet and fable
  aliases); `smallModel`: the haiku alias and subagents (default `model`). A
  model name may end in `[1m]`, Claude Code's marker for a 1M-token context
  window, as the providers' guides write them.
  `keyFile`: an absolute path to a file holding the key on one line. No other
  field: a `key` field makes the config invalid, on purpose.
- The model names and base URLs come from each provider's Claude Code guide
  ([OpenRouter](https://openrouter.ai/docs/guides/guides/claude-code-integration),
  [DeepSeek](https://api-docs.deepseek.com/quick_start/agent_integrations/claude_code/),
  [Kimi](https://platform.kimi.ai/docs/guide/claude-code-kimi.md)); check them
  there, they change. A provider's round gets the base URL, the key as
  `ANTHROPIC_AUTH_TOKEN` and `ANTHROPIC_API_KEY` set to empty (OpenRouter's
  guide asks for it explicitly empty, so Claude Code never falls back to
  Anthropic), whatever the provider.
- **OpenRouter is an intermediary.** Your cards' code, prompts and command
  output go to OpenRouter and from there to the model's provider: two
  parties see them, not one. OpenRouter's own guide warns that "Claude Code
  is optimized for Anthropic models and may not work correctly with other
  providers": a non-Anthropic model behind it may fail where Claude would
  not. Even with an Anthropic model, OpenRouter may route a request to
  another host of that model (its backups), and its guide says Claude Code
  through OpenRouter "is only guaranteed to work with the Anthropic
  first-party provider": in OpenRouter's privacy and provider settings,
  allow only Anthropic, which, as the guide says, "removes non-Anthropic
  backups for all requests in that account or workspace scope".
- briefstack never holds a key: it reads the key file when a round on that
  provider starts and puts the key only in that round's environment, with
  every Anthropic credential taken out. The page and the API show the
  provider's name, address, models and key file path, never the key.
- A provider's round runs Claude Code with a configuration folder of its
  own, `<briefstack home>/providers/claude-config` (`CLAUDE_CONFIG_DIR`),
  which holds no sign-in: your Claude plan's `/login` stays in `~/.claude`,
  out of the round's reach as a credential. Do not run `/login` with
  `CLAUDE_CONFIG_DIR` pointed at that folder: a round finding a sign-in
  file (`.credentials.json`) there refuses to start, saying so (on Linux and
  Windows; on macOS a sign-in kept in the Keychain is not seen). The folder
  also keeps the provider rounds' sessions (the cards' code, the commands'
  output); with `providerSubprocessScrub: false`, a command that prints its
  environment leaves the key in them: treat the folder as you treat the key
  file.
- Settings lists the providers with a **Check** button: whether the key file
  exists and is not empty (by its size; it is not read) and whether the
  address answers a request sent without any key. The key itself is "not
  checked": none of these providers documents a call without cost under
  its Anthropic-compatible address.
- On a build's start page, "At the usage threshold" chooses **pause** (the
  default) or **go on with a provider**. While the plan is over a threshold,
  the cards that start run on the provider; below it, on Claude again. A card
  keeps its provider for all its rounds. A failed usage reading still pauses. A
  provider whose key file is missing at that moment pauses the build, saying so.
  The planner, creations and ordinary tasks always use Claude.
- **Since phase 13 a reserve needs the project's free-workers switch on**
  (its page, "Free workers for this project"; off by default). With it off
  the project sends no code to a third party: the start page offers no
  reserve, the server refuses one, and a build whose switch went off pauses
  at the threshold instead; a card already on the provider then runs no
  fix round nor redo there and goes back to the queue, for Claude. A
  provider takes at most its `maxCards` cards at once (1 by default), over
  every build.
- A provider's round runs in Claude Code's `default` permission mode (auto
  mode needs a Claude model): briefstack's task guard and the build's exact
  list of commands decide every call, as always. The build's page shows which
  provider each card ran on, next to its tokens.
- **A provider may be paid per use, and sees the code, the prompts and the
  command output of the cards it runs.** Set a spending cap in its console.

### The credential scrub and a hardened container

A provider's round asks Claude Code to take credentials out of the
environment of the commands, hooks and MCP servers it starts
(`CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1`): the key is then in Claude Code's own
requests but not in an approved command's environment. **On Linux the scrub
also runs those commands in their own PID namespace**
([env-vars](https://code.claude.com/docs/en/env-vars), "What the subprocess
environment scrub removes"), which needs `bubblewrap`, and without it
Claude Code does not start: "Claude Code could not start: bubblewrap is
required for subprocess env scrubbing and isolation". A hardened container
(an unprivileged user, `cap_drop: ALL`, `no-new-privileges`, Docker's
seccomp profile and the host's AppArmor) cannot create the namespaces
bubblewrap needs ("No permissions to create a new namespace"), and relaxing
seccomp or AppArmor for it would weaken the container more than the scrub
protects. The documentation ties the namespace to Linux only; on macOS and
native Windows the scrub is expected to need nothing more (not tried: no
real provider round has run there).

There, turn it off in `config.json`, by hand (the page shows it and never
writes it):

```json
{ "providerSubprocessScrub": false }
```

- Absent or `true`: as before. A round that Claude Code refuses to start
  for the scrub fails, and its reason (on the build page) names this option.
- `false`: the provider's rounds set `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=0`.
  **An approved command, a check or a hook of those rounds can read the
  provider's key from its environment.** Settings (Reserve providers) and the
  build's start page, once a provider is chosen, say so in a warning. Rounds
  on Claude, creations and ordinary tasks are not affected.
- Why it is accepted on the server: the commands run as the same user,
  which can read the key file anyway; the key has a spending cap (set it to
  what you can lose; `0` on a free model); the container reaches only the
  outbound allowlist. If the agent must never see the key, the way is an
  intermediary that adds it to the requests (or another user holding it),
  not bubblewrap (docs/IDEAS.md §12).
- A command of such a round could also write `"providerSubprocessScrub":
  false` into `config.json` for the rounds after it: the same user can
  write that file, as it can read the key file. Settings shows the setting
  as it is at each load.
- `scripts/real/check-build-reserve.ts` follows the option: with it off,
  its check 3 reports the key in the approved command's environment as
  `BY CONFIG`, neither a pass nor a failure, and the other key checks (no
  answer, line or file holds it) still apply.

## 8. Credentials: what each risks and how to revoke it

Inside the container, the sessions briefstack starts can read what the service
user can read; the outbound allowlist and the providers' spending caps are the
protection, not the file layout.

| Credential | Where | What it allows | Revoke |
|---|---|---|---|
| Claude Code sign-in (`/login`) | `~/.claude` in the home volume (provider rounds use their own folder without it; their approved commands, as the same user, can still read it) | model requests on your Claude plan, as your account | claude.ai, Settings, sign out of the session or of all devices; then sign in again in the container |
| `CLAUDE_CODE_OAUTH_TOKEN` (`setup-token`) | the container's environment | model requests on your plan for a year | claude.ai, Settings, revoke the token |
| A reserve provider's key | its key file | paid requests to that provider, up to its cap | the provider's console: delete the key; make a new one and replace the file |
| The access secret | its file | signing a new device in to briefstack | replace the file's content, restart, then **Sign out every device** in Settings (changing the secret does not end existing sessions) |
| A device session | the browser's cookie | using briefstack from that browser | Settings, Signed-in devices: sign it out (its open pages stop at once) |
| Tailscale | the host | reaching the host's published port | the Tailscale admin console |

## 9. Checking it for real

Two checks, prepared in `scripts/real/` and run by you after the server is
up: the reserve build **inside the container**; the access check inside the
container and, through the tailnet name, from another machine:

- `npx tsx scripts/real/check-server-access.ts --yes ...` signs in, checks the
  cookie, the refusals and the devices, opens a stream and ends it by
  revoking its own device, and signs out. It uses no model. It always needs
  `--host <your-server>.<your-tailnet>.ts.net:<port>` (the name the server
  accepts) and `--secret-file`. From another machine of your tailnet, give
  `--url https://<your-server>.<your-tailnet>.ts.net:<port>` **as well as**
  `--host`, so the requests go through `tailscale serve` as a phone's do;
  without `--url` it calls `http://127.0.0.1:4870`, which reaches the
  server only inside the container or on the host (the port it publishes
  on its own 127.0.0.1).
- `npx tsx scripts/real/check-build-reserve.ts --yes ...` runs a short build in
  a temp home whose cards go on with a reserve provider at a forced threshold.
  It spends a little of that provider's credit and no Claude session.
  Each card that waits prints why; `--keep` leaves its sandbox folder in
  place to look at.
- `npx tsx scripts/real/diagnose-provider-round.ts --yes --provider <name>`,
  when a provider's round fails: one minimal round as a build runs it, then
  the same round with one difference from a plain `claude -p` taken away at
  a time, until one works. `--claude` first runs the round on Claude, to
  tell the container from the provider. It spends up to nine short rounds
  of the provider and, with `--claude`, one of your plan.

Each script's header says what it needs, what it checks and what it spends.
