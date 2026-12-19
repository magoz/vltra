# Vltra: one view of every OpenCode session

Status: built and in daily use (stages 1–4; the terminal view lives in the author's dotfiles).
Single user, self-hosted on one machine behind a private network.

## Problem

6–10 OpenCode agents run at once across projects and worktrees on one host. OpenCode's
built-in session list (`ctrl+x l`) knows only `idle`/`running`: it cannot show which
sessions are waiting on me, which finished while I was away, or group them by
project/worktree, and it only exists while a client is open.

## Shape

```text
Host (the machine the agents run on)
  opencode serve    127.0.0.1:<port>           (OpenCode's own service, unchanged)
        ▲ loopback HTTP, auth via @opencode/client Service.discover/headers
  vltra             127.0.0.1:<port>           (`node dist/server/main.js`, e.g. a systemd user unit)
        ▲ HTTPS reverse proxy (e.g. Caddy) on a private-network hostname
Desktop browser / phone → https://<vltra host>  (web dashboard)
Terminal (opencode)     → Vltra CLI plugin       (terminal view, not in this repo)
```

- Vltra is an OpenCode **API client**, not an OpenCode server plugin. Server plugins and
  plugin RPC are per location in 2.0.20 (`makeLocationNode` in `core/src/plugin/instance.ts`,
  `core/src/rpc.ts`), so a global aggregator does not fit there, and nothing new runs inside
  OpenCode.
- No login: one user, reachable only on a private network (e.g. a Tailscale tailnet); **never
  expose it publicly**. Mutating endpoints reject cross-site requests (`Sec-Fetch-Site`/`Origin`
  must be same-origin, JSON only, no CORS). OpenCode keeps its own auth for the proxied chat.
- Vltra only discovers the running OpenCode service; it never starts one
  (`Service.discover`, never `Service.ensure`).

## Session state

Vltra is about attention: with dozens of agents running, it shows what needs me and lets me
clear it. One row per root session; subagents fold into their parent (their pending
permissions/forms and their running state roll up; their finished runs do not).

A **run** is one OpenCode execution (`session.execution.started` → `succeeded` / `failed` /
`interrupted`); on its end OpenCode stamps `time.idle`, which identifies the run. Permissions
and forms pause a run, they do not end it.

| State | Group | Meaning | Leaves on |
|---|---|---|---|
| `blocked` | needs me | a permission or form is pending on the session or a descendant | answer / deny / cancel (never "handled") |
| `working` | | a run is active, or the latest run ended unhandled while something will wake its agent (a wait: background script, `until` watch) | the run ends; the last wait ends |
| `finished` | needs me | the latest run ended (succeeded, failed, or interrupted by `inactivity`), is not handled, and nothing will wake its agent | I mark it handled |
| `handled` | | I handled the latest run, or the session never ran | the next run starts |

Priority: blocked > working > finished > handled.

- **Handled is mine and per run** (the web calls it **Done**: a `✔ Done` button, a Done column): `metadata.vltra.handled = <time.idle of the handled run>`
  on the OpenCode session; the latest run is handled while `handled >= idle`. A new run that
  ends puts the session back in `finished` without any un-handle step. Vltra owns only the
  `vltra` key: read the session, replace `metadata.vltra`, write the whole object back
  (`PATCH session { metadata }` replaces it, and other writers such as plugins may exist).
  Writing metadata bumps `time.updated`, so Vltra orders by run times, never by `updated`.
- **Interrupts** carry a `reason` on the event only (the session row stores `interrupted`):
  `user` (any client's Stop: Vltra, ocb, web) → Vltra marks that run handled automatically;
  `inactivity` (OpenCode stopping an evicted location's runs) → `finished`, labelled "stopped
  by OpenCode"; `shutdown` → ignored (no `time.idle`, resumes after restart); `superseded` is
  declared but unused. If Vltra missed the event, it recovers the reason from `session.log`.
- **Failed** runs are `finished` with a red mark, not their own state.
- **Folder gone = handled**: a session whose folder no longer exists (a deleted `/tmp/tmp.*` scratch folder, a worktree removed after merge) is `handled` unless it is blocked or working: deleting the folder retires its sessions, so they need no marker ("folder deleted"). Vltra checks the folders itself (same machine) on every snapshot and every minute. Reopen still works (OpenCode accepts metadata writes to a gone folder since 2.2.6; 2.0.x refused them): it sets `metadata.vltra.reopened = <time.idle>` (and drops `handled`), so the run is `finished` again until Done writes `handled` (and drops `reopened`). Vltra writes one marker or none, never both.
- **Waits**: an agent that ends its run waiting on something that will wake it is not done.
  While a wait holds, an unhandled run that ended is `working` (rows carry `waits`), never
  stuck; a handled run stays handled (a wait left behind does not bring it back). Two kinds:
  - **Scripts**: a shell started in the background (`shell` with `background: true`); OpenCode
    wakes the agent when it exits. Shells naming the session (`metadata.sessionID`,
    `/api/shell` per loaded location, `shell.created` / `shell.exited` / `shell.deleted`).
  - **`until` watches** (the dotfiles plugin, `dotfiles-until`): its `waits` RPC lists every
    watch that will wake an agent (running, `wake: agent` or recurring; the family root's
    session), and its `changed` event carries a session's waits now. Vltra reads `waits` on
    every (re)connect, and every minute while connected, for the existing folders of root
    sessions that run or ended unhandled (asking loads the location, which resumes its saved
    watches: OpenCode unloading one pauses them without a `changed`), and applies `changed`.
    A watch past its next check or deadline by 2 minutes is **overdue**: the row is stuck,
    `"PR 288 CI" overdue 5m`.
  - In Agents' Working section a waiting row has a grey half-filled marker, sorts by its latest
    activity like the rest, and counts in the header: `10 working (4 waiting)`.
  - Labels: `waiting on pnpm test · 4m`, `waiting on "PR 288 CI" · 12m`, `waiting on "sync" ·
    next wake in 12m`, `waiting on 2 things · 12m`; the tooltip has each wait's next check and
    deadline.
  - **Services** are not waits: every 5 s Vltra reads the ports each running shell's process
    tree listens on (`/proc`, same machine; the pid from `/api/shell`, looked up once for shells
    whose run ended, since `shell.created` lacks it). A shell that listens (a dev server) holds
    nothing; rows carry it in `services`, cards show `serving :3000`. A tree that runs a test
    runner (Playwright, Vitest, Jest, Cypress, … in any process's arguments) is a script
    whatever it listens on: its server (Playwright's `webServer`) ends with the tests.
  - **Done** also applies to a run that only waits (`canMarkDone`: a watcher that never exits,
    a watch I no longer care about), from the card, the toolbar and `e`. It cancels
    nothing: when the wait wakes the agent, the run that ends after needs me again.
- **Stuck** is not a state: a working session shows `retrying (n×, reason)`
  (`session.retry.scheduled`), `quiet Nm` (no step/tool activity for 10+ minutes) or an overdue
  `until` watch (see Waits). Shown in
  Projects and counted, never in the needs-me list.
- **Undo / Reopen** removes the handled marker, so the session is `finished` again.
- **Snooze** (finished sessions only): `metadata.vltra.snoozed = { idle, until }`, the run it was
  set on and when it ends. Not a state: like stuck, it is computed with the clock (`isSnoozed`):
  a finished row whose latest run is the snoozed one, before `until`, leaves the needs-me list
  (Agents' list, the `need you` count) for Agents' docked **Snoozed · N**
  section (soonest first, `tomorrow 9:00` / `Thu 9:00` / `Dec 3 9:00`, Snooze (the picker again; its Undo
  restores the earlier snooze), Wake), and Projects says
  `snoozed · Thu 9:00`. It comes back by itself at `until` (no server event: the clock), or
  when a new run ends (another `idle`), like a new run ends Done; blocked and working always
  show. Done and Reopen remove it. The picker (a card's or the toolbar's Snooze, `s`):
  tomorrow, next Monday, in a week (`1`–`3`) at the wake time set in Settings (09:00 by
  default; the same on every device, the settings file; the browser sends a plain instant), or a day on the calendar
  (shadcn's, in Vltra's look) at a typed time (`HH:MM`, the wake time unless changed; today
  too, for a time ahead; until a day is clicked, the next day the time comes), capped at a year. No
  push when a snooze ends.
- OpenCode's own "viewed" (`viewed < idle` = unread in OpenCode UIs) is independent: opening a
  session's panel in Vltra still calls `POST /api/session/:id/view { idle }` to keep OpenCode's
  unread dots right, but it never changes Vltra state.
- **Rollout**: a one-off script (`pnpm vltra:import-handled`, run once at deploy, idempotent)
  marks every root session whose latest run was already viewed (`viewed >= idle`) as handled.
  It is never run automatically: after it, "viewed" means nothing to Vltra.

Vltra stores nothing itself: OpenCode's session metadata is its database. (One exception: the
Web Push key pair and the subscribed browsers, see "Notifications".)

## OpenCode surface used (verified in v2.0.20 source)

- Stream: `GET /api/event` (all locations; live only, no replay; slow consumers are dropped).
- Snapshot: `GET /api/session`, `GET /api/project`, `GET /api/permission/request`,
  `GET /api/form`, `GET /api/session/active`, `GET /api/worktree/:projectID`.
- Actions: `POST /api/session/:id/permission/:requestID/reply`, `POST /api/session/:id/view`,
  `POST /api/session/:id/form/:formID/reply`, `POST /api/session/:id/prompt`,
  `POST /api/session/:id/interrupt`.
- Events: `session.execution.{started,succeeded,failed,interrupted}`, `session.status`,
  `session.retry.scheduled`, `session.step.failed`, `session.created/deleted/renamed/moved`,
  `session.viewed`, `permission.asked/replied`, `form.created/replied/cancelled`,
  `worktree.updated`, `project.updated`.
- Questions are **forms** in V2 (`question.*` is V1-only schema).

Resync rule: subscribe to `/api/event` first, then load the snapshot, then apply buffered
events; on any disconnect, repeat. Pin OpenCode 2.0.20 and test against a real
`opencode serve` because none of this is a declared-stable API.

## Vltra API (Next route handlers)

- `GET /api/vltra` → snapshot: projects → worktrees → sessions (state, title, agent,
  model, updated, cost, pending permission/form summary, children).
- `GET /api/vltra/events` → SSE: `vltra.changed` with changed rows (clients refetch on
  reconnect).
- Actions for the web UI are server actions (typed inputs): mark handled,
  reopen, mark viewed (OpenCode's unread marker). Asks, follow-ups and Stop happen in OpenCode's
  own chat.
- The terminal plugin (runs in a remote `opencode` TUI, talks to Vltra over HTTPS) uses the GET routes for
  states (it never recomputes them) and Vltra's JSON mutation routes for handled / reopen /
  launch / dismiss (`POST /api/vltra/sessions/:id/handled`, `.../reopen`, `/api/vltra/launches`,
  `/api/vltra/launches/:id/dismiss`), same rules and same-origin check as the web's server
  actions (the plugin sends Vltra's own `Origin`). Vltra stays the only writer of
  `metadata.vltra`.
- Mutation routes (`app/api/vltra/mutations.ts`; schemas in `src/domain/Vltra.ts`, bodies
  `LaunchInput` / `OpenCheckoutInput` in `launcher.ts`): `POST`, `Content-Type: application/json`
  and same-origin, `cache-control: no-store`.
  - `/api/vltra/sessions/:id/handled` `{}` → `{ sessionID, outcome: 'handled' | 'already-handled' }`
  - `/api/vltra/sessions/:id/reopen` `{}` → `{ sessionID, outcome: 'reopened' | 'not-handled' }`
  - `/api/vltra/launches` `{ repoDir, branch, task }` → `{ launchID }` at once (progress in the
    snapshot's and `vltra.changed`'s `launches`)
  - `/api/vltra/launches/:id/dismiss` `{}` → `{ launchID }`
  - `/api/vltra/checkouts/open` `{ directory }` → `{ sessionID, created }` (latest root session
    there, else a new empty one)
  - Failures are `{ error }` with the server action's message: 400 invalid input / not a
    checkout, 403 cross-site (or no `Origin`), 404 unknown session / launch, 409 not finished /
    launch still running / OpenCode refused, 415 not JSON, 502 an OpenCode call
    failed, 503 OpenCode unreachable.
- Stats: `GET /api/vltra/stats?range=24h|7d|30d|90d|all` (or `?from=&to=` days)`&tz=&project=`
  → `StatsReport`: OpenCode's own `GET /api/experimental/session/stats` per hour / day / week
  bucket in the browser's zone, the range's totals summed from them (never a whole-range read:
  OpenCode scans every message in a range and stalls meanwhile), and the period before (the same
  number of whole days, or the 24 hours before from the hour) for the tiles' change. No Vltra
  state; settled buckets cached in memory, so a refresh reads only the last bucket or two.
  `GET /api/vltra/stats/hours` (same query) → `StatsHours`: prompts per hour for the time-of-day
  charts, or `TooLong` past 31 days and for all time.
  `GET /api/vltra/stats/projects` (same range) → `PromptsByProject`: prompts per bar, all
  projects and the three with most root sessions active in the range in Vltra's own list (an
  approximation of prompts; the Prompts chart's split). All four answer identical queries asked
  at once with one read, and stop reading when the browser goes away. The Done chart, the Done tile and
  the year calendar (sessions done per day) come from Vltra's own session list, no call.
  `GET /api/vltra/stats/github` (same range, `?project=` ignored) → `MergedPulls`: the user's
  pull requests merged in the range in any repository, and the count of the range before, from
  GitHub's search through the host's `gh` (its signed-in user); the PRs merged tile and card,
  time to merge, and the year calendar's `merges` layer. The only Stats data not OpenCode's;
  `503` with why when `gh` fails, which the page shows as a muted note.
- Notifications: `GET /api/vltra/notifications` → `PushSettings` (the VAPID public key and the
  subscribed devices, never their endpoints); the web turns a browser on or off, and tests it,
  with the server actions `savePushDevice`, `removePushDevice` and `testPush`.
- Launcher: `GET /api/vltra/launcher` → `LauncherList` (repos with worktrees, owner, PR, session
  tallies and latest root session, most recent activity first); `POST /api/vltra/launcher/branch`
  `{ task }` → `{ branch, source: 'model' | 'fallback' }` (JSON only, same-origin: a non-browser
  client sends `Origin` with Vltra's own origin). The web UI uses the server actions `launch`,
  `newSession`, `retireWorktree`, `dismissLaunch` and `suggestBranch`; launches reach clients in
  the snapshot (`launches`) and in `vltra.changed`.
- Host: `GET /api/vltra/host` → `HostSummary`: the machine's 1/5/15-minute load and cores, RAM
  in use and swap (`/proc/meminfo`), CPU and memory stall (`/proc/pressure/*`, the last minute),
  the launcher roots' disk and uptime; `memoryWaits`, OpenCode's service's (its server and the
  agents' shells; the cgroup of the pid in OpenCode's `service.json`) and Vltra's own memory stall
  over the last minute (cgroup v2 `memory.pressure`); `503` off Linux (the header shows nothing).
  `GET /api/vltra/host/usage?range=10m|30m|1h|24h` → `HostUsage`: who uses the machine, from the sampler's latest sample
  (no reading on request; `503` until the first two samples): cores in use, each kind's share
  (model check, test, browser, dev server, build, database, service, other), the root sessions'
  tracks and places without a session (each command: kind, command line, the subagent that ran
  it, cores, memory, age, its cgroup's memory stall, repo · branch), the services (OpenCode, Vltra,
  idle test databases, the rest) and the leftovers (over an hour old, no session at work where
  they run), heaviest first; and `history`, the panel graph's range (`range` absent: `10m`; another
  value: `400`) in 60 buckets of 10 s, 30 s or a minute from the sampler's points, or the day's 48
  half-hours (clock-aligned) from its minutes (cores and RAM + swap in use, whether the load
  reached the cores, whether OpenCode or Vltra stalled, up to two spikes, a sixth of the range
  apart, named by the command using the most CPU in that bucket). Only the open panel reads it, so the header's summary
  stays small.
- Merges: `GET /api/vltra/merges` → `MergesStatus` (`src/domain/Merges.ts`, "Merges" below): the
  box's merges and test runs as one list, its slots and runners, from `merge-queue`'s
  `GET /api/status`; `503` while `merge-queue` is down or unreachable (the header shows nothing).
- The sampler: every pnpm command an agent runs is its own systemd scope (the dotfiles pnpm
  shim), so a leaf cgroup is one command; commands run in OpenCode's shell tool without pnpm live in
  OpenCode's own cgroup, so it is split into its agents' process trees (each a command, by its
  processes' CPU ticks and memory) and OpenCode itself. Every 10 s Vltra reads each leaf cgroup under
  `user.slice` and `system.slice` (`cpu.stat`, `memory.current`, `memory.swap.current`,
  `memory.pressure`, the oldest process's command line and folder, a hidden folder from the
  nearest ancestor that shows one) and Docker's labels for containers (test databases by their
  checkout label), turns CPU time into cores since the last sample and keeps the latest sample, an
  hour of compact points and a day of one point per minute (averages, the largest stall, whether
  the load reached the cores, the top command) in memory, saved to Vltra's host history file
  (`$XDG_STATE_HOME/vltra/host-history.json`, `VLTRA_HOST_HISTORY_FILE`; `host-history.dev.json`
  under `next dev`; 0600; compact, ~170 KB for a full day) at most once a minute and on shutdown,
  and loaded at boot (points over an hour old, minutes over a day old dropped; the minutes Vltra
  was down stay empty; a missing or corrupt file is an empty history; an older file with only the
  hour loads, its minutes rolled up), so a restart keeps both. Who: the session that ran it
  (OpenCode sets `OPENCODE_SESSION_ID` in its shells; read from the command's environment or its
  nearest ancestor's, nothing else kept), else folder → checkout (the launcher's list) → the
  session at work there (a subagent before its parent, else the latest session there); then its
  root session, so a subagent's commands count to its parent's track.

## Clients

**Web (desktop + phone):** one full-width page with four tabs in the URL: **Agents**
(plain `/`; the old `?view=agents` and `?view=board`, from before Focus and the board merged, open
it too), **Projects** (`?view=projects`; the old `/projects` redirects), **Stats**
(`?view=stats`) and **Settings** (`?view=settings`), `a` / `p` / `t` / `,`. One page on purpose: tabs switch in place, instantly,
and Next's Cache Components never keeps a hidden copy of another page alive. Desktop: the tabs sit
in the header, which also carries the count line (`6 need you · 17 working (5 waiting, 7 subagents) · 2 stuck`;
every part only when any, so absence says zero; subagents counting those running now; it is the one part that gives way: past the room it ends in an ellipsis, the whole line in its title, so the right side never leaves the screen), the box's merges
(`Merges 3·2` between the usage line and the host's load, "Merges" below; beside it the usage line leaves under 91rem, not 84rem), a
condensed usage line from the optional [`usage`](https://github.com/magoz/usage) dashboard (`Claude 45% · Codex 96% · Go 34% left`: each
subscription's % left of its longest window (weekly, Go's monthly), red at 10% or less, details on hover), a hairline,
then the host's load: `CPU 41% · RAM 38%` (CPU = the 1-minute load over the cores), or `CPU 93% · swap 79%`
while what I use is slowed by memory (OpenCode's or Vltra's cgroup: memory pressure `some` over the last minute
at 5% or more; swap in red; one hungry job stalling the machine alone leaves it RAM; without cgroup readings,
the machine's pressure), CPU in red once the load reaches the cores. A press on it (or the mouse resting on it) opens the host panel, a non-modal dialog named for the host with the focus inside (design
"B · By session"; one figure, one place; sections 16px apart, a hairline between, none inside a block): the host's
name, `up 33 days · disk 38%` (the disk's figures on hover); CPU and memory, each a title row with its one figure
(`CPU` … `20 of 32 cores · load 65%`, the load red at the cores; `MEMORY` … `41 of 62 GB · 20 in swap`, RAM + swap in
use over RAM, the same reading as the graph's, red past RAM), one stacked bar split by kind in ink steps (the load
past the cores in red) and a one-line legend (the three largest kinds, then `+2`, all on hover); under memory's,
only while OpenCode waits on memory, `OpenCode waits on memory 7%` in red (nothing when fine); then who uses the
machine as one table, every row in the same columns under one header row (`CORES`,
`RAM` (in GB), `AGE`; the figures right-aligned without units, GB with one decimal under 10, the
exact figure on hover), heaviest first (five, then `N more`): each root session (its title opens it; no underline)
with its totals, `o-o · 3 sessions working · 4 commands (1 small)` under it and a row per command (kind, `pnpm
models:check · String-width agent`, the branch muted; cores, GB, age); the
groups using next to no CPU under a muted `IDLE` label, a row each (`invest pnpm dev`, its GB); the services, muted, under `SERVICES`, their
totals on the title row (OpenCode, Vltra, the test databases, warm on purpose); then the last 10 minutes, 30 minutes, hour or 24 hours (`10M · 30M · 1H · 24H` on the label row's right, the chosen one in ink,
kept in the browser; 10 minutes by default): CPU as 60 bars of 10 s, 30 s or a minute, or 48 clock half-hours for the day, of cores in use (a dashed line at the cores, a bar red when the load reached them,
up to two spikes named: `13:10 models:check, 21 cores`, to the second under a minute, `14:30 …` for the day, in a band of their own above the bars), each chart named in a narrow left gutter (`CPU`, `RAM`; no figures, the blocks on top have them), then memory (RAM + swap in use, a dashed line at RAM, red where OpenCode waited on memory),
times under it (start and now; the day's also its middle), `since 13:40` while less than the range was sampled (no date; the axis stays the range, the bars right-aligned; the history survives restarts, so rare); last, one narrow line for the leftovers (commands over an hour
old with no session at work there): `~5 GB to clean up`, a cell per GB, `8 leftovers`, the list on hover. The panel is at most 70% of the window tall: the bars stay on top, the hour and the cleanup line
at the foot, and only who uses the machine scrolls between them (the pointer can move into it). No connection word while live: `reconnecting…` (muted) once a reconnect lasts 3s,
`OpenCode unreachable` (red) once attempts to reach it fail. No New or `?` buttons: the launcher is `c` / `⌘K` and
Agents' `+ New session`, the keys `?` / `⌘/`. Phone: no
header; a 56px bottom tab bar `Agents 2 | Projects | Stats | gear | +` (the needs-you count in green after
Agents when any; a drawn gear for Settings; `+` in green, the launcher), plus a slim `reconnecting…` line on top
only once a reconnect lasts 3s (page loads and a woken phone stay quiet).
- **Agents = every session in one sidebar, the open one beside it** (it was two tabs: Focus, the
  needs-me list, and Agents, a kanban `Need you | Working | Done` whose split left the chat narrow;
  merged, the chat always gets the rest of the page). The sidebar (26rem, fixed) from the top:
  - A row with the project filter (`?project=`, a select with a funnel, `/` opens it, narrowing
    everything below) and `+ New session ⌘K` (the launcher; named for what it makes, so it does
    not read as "new project").
  - **Provisioning**: the launcher's launches while they set up or failed.
  - The sessions that need me, one list with no heading: blocked first (newest wait first, each
    badged `blocked`), then finished (newest first, **✔ Done**, undo toast). Rows are project,
    title, the worktree with its PR (and the issues it closes) and age, a red mark for failures;
    no asks, answer excerpts or live activity, since the chat has them (the phone's cards add the
    latest answer: there the chat is a tap away, not beside the list).
  - Docked at the foot of the sidebar, **Working · N** (stuck first, with the stuck label, then by
    latest activity; its
    header also says `N stuck` in red, so a folded section hides none), **Snoozed · N** (only
    while any) and **Done** (`last 24h · N`, Reopen on each, then "N more → Projects"). Each is a
    header with its count; at most one is open (opening one folds the other; remembered in this
    browser, none at first), its rows under its header, scrolling within 60% of the sidebar so the
    list above keeps the rest.
  The selected session is open in the rest of the page: its chat. Nothing selected: a quiet empty
  state. Handling the open session opens the next needs-me session, so triage is `e`, `e`, `e` (Superhuman's and GitHub notifications' done key).
  The list marks the open session only; `j`/`k` open the next or previous one (from the
  keyboard the focus stays in the list), stopping on the docked headers, where `Enter` folds. No drag and drop, no "handle all".
- **Projects = a list of projects and a project page** (it was a grid of cards with every
  worktree as a line: 75 projects, 290 worktrees, o-o alone 88, most of them merged or idle, so
  what mattered got lost). Projects answers, per project: what is going on, start something,
  find something I did, clean up; each has its place on the page.
  - **The list** (desktop: a 300px column; phone: a screen of its own, like the launcher's): every
    project with sessions and every repo or folder the launcher knows, newest activity first,
    "Other" (sessions outside any repository) last. A row: the name, its age, and a muted line of
    what needs you (green), what works, open PRs and what Vltra can retire, or else what there is
    (`27 done`, `5 idle worktrees`, `folder · 9 done`). Projects quiet for 30 days with nothing
    needing me or working fold into one last row, `47 quiet for 30 days · show ›`. A search
    (`Find a project`) narrows by name. The selected project is in the URL (`?project=`, the
    same param as Agents' and Stats' filter but not carried: Projects neither opens on the
    filtered project nor leaves its page as a filter on Agents or Stats; only Open in Agents and
    Enter filter Agents on purpose; without one the desktop shows the first row); its row is marked like Agents' open session.
  - **The page**: name, path and counts; **+ New session** (filled green, in the repo, as the
    launcher's), **New worktree…** (the launcher's form, the repo chosen) and `⋯` (Open in Agents,
    filtered; Delete project). **Now**: its sessions blocked, finished, working or snoozed, as
    compact rows (marker, title, age, `worktree · state`); a click opens the chat beside the page
    (phone: full screen). **Worktrees** behind four chips with counts: In progress (a session there
    not done), In review (open PR), Idle, Merged (merged or closed); the first with any opens, so
    o-o shows 4 lines, not 88. Rows: branch, `pi`, sessions, PR, age, Retire where Vltra can
    (Vltra's and Pi's worktrees alike).
    **Clean up** (only with merged or closed worktrees): `51 merged or closed.` (then, only when
    some cannot go, how many and why: `2 stay: 1 busy, 1 detached.`) and one button, `Retire
    49…`: a confirmation (a dialog; on the phone a bottom sheet) listing what Vltra can retire,
    Pi's marked `pi`, all ticked, busy ones never listed; `Retire N` retires the ticked ones and
    one toast says how it went, with each failure's reason (a checkout with uncommitted changes is
    refused and kept). It also lists the repo's old branches (no worktree, commits on GitHub),
    ticked: `51 merged or closed, 23 old branches.` and `Clean up 72…`; they go with the
    worktrees' own branches in one go, each checked on GitHub again first. **Only on this
    machine** (only when any): `14 branches only on this machine.` and `Delete 14…`, a
    confirmation listing each with its own commits (on no origin branch, not in the default
    branch), subject and age, all ticked, the warning "Their commits exist nowhere else; Git drops
    them for good after about two weeks." and `Delete N` in red. Deleted outright, never pushed.
    **Done**:
    `63 done · last 1h`, open at first, the done sessions newest first with a search, Reopen on each.
    Under the Idle or In review rows, with two or more Vltra can retire there, `Retire all N…`: the same
    ticked confirmation as Clean up (branches go only if GitHub has their commits).
  - **Delete** (the `⋯`) removes all of a project's sessions in OpenCode for good (OpenCode has no
    project delete), to clear out old projects: disabled while any session there is working or
    blocked, behind a confirmation with the count; files and branches stay.
  - On the phone a project opens as the next screen (52px header: back, the name and its worktree
    count, `⋯` opening a sheet), pushed as a history entry, so back and Android's back return to
    the list; then two 48px buttons, New session and New worktree…, and the same sections; the
    tab bar stays.
- **Phone** (below `lg`, its own layout in the same brand: mono, tokens, hairlines, 4px corners,
  green for what needs you and primary actions, red for failures and empty quotas): Agents is one
  scrolling page. On top the wordmark and a compact project filter; then the state, the one large
  thing: the count of what needs you in green at 52px (`2 need you`), or `Nothing needs you`,
  with the rest of the count line under it (`3 working · 2 subagents · 1 stuck`, filtered like
  the list); then the usage meters (a column per pool: % left, time to reset, ten square cells,
  red at 10% or less; a tap opens a sheet with every account's windows), the host's column last
  (`CPU`, its % and ten cells; while OpenCode or Vltra stall on memory the figure becomes the swap
  one in red, `79% swap`; a tap opens the host's sheet: the desktop panel with every group). The sessions that need
  me are cards: marker, project, age, title, a finished run's latest answer in two lines (the run
  summary the terminal plugin reads), the worktree and PR, then **Done** and **Snooze** (blocked
  cards have neither: the ask is in the chat). Swipe a card left for Done, right for Snooze.
  **Working** always shows, a line each with where it runs or what it waits on; with nothing
  needing me, **Next up** says which snooze wakes first; **Snoozed** and **Done** are two tiles
  whose tap shows their rows. Tapping a session opens its chat full screen under a 60px bar:
  back, the title over its state and place (`finished 12m · vltra · main · #318`), Done
  (finished; the next needs-me session opens) and a `⋯` menu (Snooze…, Reopen, open in a new
  tab, copy link). Snooze is a bottom sheet: the presets with their times (`Tomorrow · Thu
  08:00`), the calendar a step away. Android's back closes what is on top before the page moves:
  a sheet (usage, host, snooze, the chat menu), the launcher (its New worktree step returns to the list
  first, the task kept), and with no overlay left the chat (its history entry). It uses Chrome's
  `CloseWatcher` (Android 120+), no fake history entries; elsewhere back keeps its default.
- **Keyboard (Mac)**: single keys when not typing; while typing (the chat's composer, a field),
  the leader **`⌘G`** (or `⌃G`; `Ctrl+G` off the Mac) first, one map to learn (researched: web
  apps never take `⌘1`–`⌘9` / `Ctrl+1`–`Ctrl+9`, the browser's tabs, and `Ctrl+Alt` is AltGr on
  most non-US layouts; `⌘G` costs only Chrome's find next on this page, which pages may take).
  In the chat's focused Find field, `⌘G` (`Ctrl+G` off Mac) goes to the next match, with Shift
  to the previous one. Escape closes Find. `⌃G` on Mac still starts the leader.
  A session opened from the keyboard leaves the focus in the list, so triage stays on the keys
  (`3`, `e`, `j`, Enter); one opened with a click puts the caret in its composer (OpenCode
  focuses it too, and Vltra takes the focus back after a key). The keys: `1`–`9` jump to the Nth entry of Agents' sidebar as
  it shows (the headers and an open section's rows count, as `j`/`k` step; from another tab, the
  Nth session that needs you); `a` / `p` / `t` / `,` the tabs; `e` done (undo: the toast's button, no
  key), `s` snooze, `u` / `d` scroll the open chat half a page and `G` to the latest (vim's `⌃U` / `⌃D` / `G`; in its
  composer, OpenCode's own PageUp / PageDown page it too), `i` puts the caret in the chat's composer, `c` new (create, as Gmail, Superhuman, Linear, GitHub and Jira have it), `/` the project filter,
  `?` the keys. Agents: `j`/`k` open the next or previous session through the list, then the
  docked headers and the open section's rows; `e` the open one, and the next needs-me opens.
  Projects: `j`/`k` the next or previous project, `/` finds one. Esc after the leader cancels, a key that means nothing is
  swallowed (never typed), and it waits 1.5 s (OpenCode's and GitHub's timeout); no hint popup.
  Also: `Esc` closes the session, `Enter` opens (on an Agents header: folds it;
  on Projects, Agents filtered to the selected project), `↓`/`↑` move (Agents, Projects); `⌘K` (launcher) and `⌘/` (keys) work while typing too. Nothing else takes a
  browser key (`⌘D`, `⌘I`, `⌘1`–`⌘9` are the browser's). The installed app (no browser tabs, so
  nothing of the browser's to keep) adds `⌘` / `⌃` + a key as the leader then the key, typing or
  not: `⌘3` the 3rd entry, `⌘J` down, `⌘E` done, `⌃A` Agents. `⌘` leaves the editing and
  browser keys (`⌘A`, `⌘C`, `⌘P` OpenCode's palette…) and macOS keeps `⌘H`, `⌘N`, `⌘T`, `⌘W`;
  `⌃` takes every key (its text keys in the chat, `⌃A`, `⌃E`, `⌃K`…, go). A session opened with
  a chord gets the caret, to go on typing (unlike a plain key's). In a tab, none of it. No key answers asks: that happens in
  the chat. Every key above can be changed in Settings; Enter, Esc, the arrows and `1`–`9` are
  fixed.

**Settings (web, `?view=settings`):** a sidebar (on phones, a compact menu above the content)
shows one section at a time: Notifications (per device, open first), Snooze, Keyboard shortcuts
and Maintenance. Snooze's wake time and the keyboard shortcuts apply to every device.
They live in `$XDG_STATE_HOME/vltra/settings.json`
(`VLTRA_SETTINGS_FILE`; `settings.dev.json` under `next dev`; mode 0600): only the shortcuts
that differ from the defaults (action → the character for keys, the physical key for
`⌘` chords) and `wakeTime` (`HH:MM`). Missing means the defaults; an unreadable file is kept
aside (`.broken`) and the defaults start over. The page gets them with the snapshot (so the first
keys are already mine) and reads them again whenever it comes back to the front (another device
may have changed them); a change saves the whole set at once (put back, with a toast, if the save
fails). A wake time a browser kept before moved to the server on its next open.
- **Maintenance**: `Clean up N old branches…` covers every repository, including quiet projects.
  Review by repository in a dialog (phone: a sheet); untick branches to keep. The list is fixed
  when opened. Each repo checks sessions and GitHub again before deleting local branches.
  Worktrees, branches only on this machine and remote branches stay.
- **Keyboard shortcuts**: a list of actions with their keys, then the
  `⌘` chords (the leader among them). `1`–`9` cannot be an action's (they open sessions). Click a
  key, press the new one (Esc cancels); a key another action has swaps the two, and a note says
  which moved where. A chord needs ⌘ (or Ctrl) and a letter or punctuation key; the browser's
  (`⌘A C F L N P Q R T V W X Z`, `⌘P` being OpenCode's palette) are refused. Reset per action
  and Reset all. The `?` list, the buttons' hints (`Mark done (e)`) and `+ New session ⌘K`
  show the current keys.

Tap a session for its panel (next to the tab: Agents' pane, a split on Projects and Stats; full
screen on the phone): the session's chat, nothing else (no Summary tab; messages, changes, the
prompt and subagents are all in the chat):
- **The chat** → OpenCode's Rune client in one same-origin frame (`rune/README.md`). Vltra owns
  selection, history and the launcher (including `/new`). Rune owns the editable title, context,
  conversation, requests and composer. Switching sessions reuses the frame. Internal navigation
  to another root changes Vltra's selection immediately; children stay under their root. Vltra's chords work
  while typing; the terminal keeps its Ctrl keys. OpenCode's palette is `⌘P`.
- **Pairing**: anyone with access to Vltra can pair their browser with OpenCode.
  When Vltra has no browser session or OpenCode rejects its token, the pane shows
  “This browser is signed out of OpenCode.” and **Connect to OpenCode** in the centre, on desktop
  and phone. A click pairs at Vltra's configured origin, checks the cookie and reopens the selected
  chat in place. The toolbar stays. On failure: **Try again**.
  Vltra redeems the code for a token, sets its own HttpOnly cookie and translates it to Basic
  only for same-origin OpenCode API traffic. Explicit client credentials take precedence.
- **Toolbar**: state, age, project and worktree, PR, Reopen, `>_` (toggle the persistent
  session terminal) and close. On the phone: Back, state and location, Done and a menu.
- Live via SSE. Installable to the phone home screen.

**Launcher and worktrees (web; the terminal plugin uses the same Vltra routes):** a
sessionizer for agents. Everything that touches disk runs on the host; clients only call Vltra and
OpenCode.
- **Open it**: Agents' `+ New session`, `c` / `⌘K` (palette), phone **+** in the tab bar, a
  project page's **New worktree…** (repo preselected). Type to fuzzy-match repos and their worktrees, most recent
  agent activity first. The bar under the list spells out what the highlighted row starts: `↵ New
  session in <repo · branch>` and `⇧↵ New worktree in <repo>…`.
- **On the phone** it is a screen of its own (the desktop palette lists every worktree of every
  repo, o-o alone has 87, and its actions were 28px lines of text): a 52px header (back, `New
  session`), the search (`Find a repo or worktree`, not focused, so the keyboard leaves the list
  in view), then one 60px row per repo or folder in the launcher's order with what needs you
  there (green), what works and its age; right of it a 40px box: the primary branch (`main`) for
  a repo without worktrees, `folder`, or the worktree count, which unfolds the repo's worktrees
  under it (`└ branch`, age, a line with `1 working`, `1 needs you`, `merged · retire`, `pi`,
  `detached`): busy ones first (working or needing you), then by activity, ten, then `N more ·
  show`. A tap selects a row (card ground, green left edge, like the open session in Agents; the
  first at the start), and the dock at the foot acts there: `IN vltra · main`, then **+ New
  session** (filled green, the default) and **New worktree…** (disabled for a plain folder), 48px,
  half the width each, above the gesture bar and the keyboard. Typing turns the list into the
  palette's matches, flat (the repo muted above, the name with the match in green, underlined),
  the first selected. **New worktree** is a form: a large task field (focused; Enter is a new
  line), the branch marked `suggested` while it is the suggestion, a line on what happens, and
  one full-width **Create worktree** in the dock; back returns to the list.
- **New session** (`Enter`) → a new empty session in that repo or worktree, no new worktree,
  opened in Agents. The launcher never resumes the latest session (the sidebar and Projects
  do that).
- **New worktree** (`Shift+Enter`) → describe the task; Vltra suggests a conventional branch (`feat/` `fix/`
  `chore/` `docs/` + short kebab, via OpenCode `generate.text`, falling back to a slug; always
  editable) → OpenCode `worktree.create({ projectID, name })` with `name =
  branch.replaceAll('/', '--')` → `session.create` in the returned directory →
  `session.prompt(task)` → land in that session. An OpenCode server plugin may turn the create
  into a provisioned checkout (the author's `worktrees` plugin: a sibling `<repo>-<branch-slug>`
  on a named branch from origin's fresh default tip, with env/db/setup); it can take minutes, so
  the launch shows as a "provisioning…" entry until the session exists (or an error with what was
  preserved). By default these steps run in-process. With `VLTRA_LAUNCHER=watcher` they run in
  **Watcher** (the author's separate launch daemon): Vltra asks it to launch (`POST /launches` on
  its unix socket) and follows the run, so a launch survives Vltra restarts (OpenCode cancels
  `worktree.create` when its client disconnects; Vltra exits 3s after SIGTERM), drains on
  Watcher's own restarts and is recovered after a crash.
  Repos OpenCode has never opened are registered first (`location.get` with the directory).
- **List source**: `GET /api/vltra/launcher` — the sessionizer roots (`VLTRA_LAUNCHER_ROOTS`,
  default `~/dev/repos/*`) that are git repos, merged with OpenCode's projects; each repo with its
  linked worktrees (branch, directory, owner: `dotfiles` marker = Vltra/OpenCode-managed, else
  `pi`, made by other tools), sessions and states. A root that is a plain folder (no git, no repos
  in it, e.g. a scratch folder) is listed too, marked `folder`: New session only
  (its sessions land in OpenCode's global project, "Other").
- **Retire**: on a project page's worktree rows, for worktrees on a branch with nothing going on
  there (the server refuses while any session there is working or blocked; detached checkouts
  stay); confirms, then by who made it: marker-owned ones through OpenCode
  `worktree.remove({ force: false })` → `worktree-manage` retirement; Pi's (no marker, their Herdr
  workspace long closed) through `worktree-manage --unmarked`, which Vltra runs itself (plan, then
  retire with the plan's token) and which also refuses while Herdr has a workspace, pane or agent
  there, or cannot be asked. Either way database leases are released, nothing is forced (a
  checkout with uncommitted changes is refused). Then its branch is deleted when GitHub has its
  commits, else kept and the toast says why ("branch kept: 3 commits only on this machine").
  Then its test databases are removed: the Docker containers and named volumes projects keep per
  checkout, labelled with the checkout's path: the generic `dev.checkout` (containers and volumes,
  exactly the checkout, as `provision retire` removes them, so this is its backstop) and o-o's and
  yolk-sdk's `pnpm test:pg` containers (`o-o.test-pg` / `yolk.test-pg`, the checkout or a folder
  in it, until they move to `dev.checkout`), which nothing removed once the worktree was gone. Best effort: Docker
  unreachable or a removal failing never fails the retirement, the toast says so ("test database
  and volume removed", "test databases not checked: Docker unreachable"); Clean up's toast adds
  them up.
  Sessions there become "folder deleted" (handled). **Clean up** retires a project's merged and
  closed ones, Vltra's and Pi's, in one go, one after another, from a list of checkboxes (all
  ticked), and deletes the old branches with them.
- **Branches**: retiring used to keep branches, so repos piled up local branches with no
  worktree. A leftover branch is a local branch checked out in no worktree (the primary
  included) and not the default branch (origin/HEAD's, else main/master); repos without an
  `origin` have none. Cleanup skips branches used by working, snoozed and needs-you sessions.
  OpenCode gives Vltra a directory; the checkout's HEAD reflog tells which branches were in use
  from session creation through the latest answer (through now while working or blocked). Keep
  the original worktree branch too, by marker or worktree name. If the connection or a required
  history is unavailable, skip that repository. A branch is **on GitHub** when its tip is in a
  branch origin has now, or is the head of a PR for that branch or an ancestor of it (any PR
  state: GitHub keeps a PR's commits
  after its branch is deleted); else it is **only on this machine**. The list's word is only for
  display; every deletion is decided on the server at that moment: `git fetch --prune origin`
  first (a failed fetch refuses every on-GitHub deletion: stale remote refs could vouch for
  commits GitHub no longer has), the branch read again, refused when checked out anywhere or the
  default, on-GitHub ones checked again against fresh PR heads and origin's branches, only-local
  ones deleted only while their tip is still the one the confirmation showed ("changed since").
  `git branch -D` (squash merges make `-d` refuse), argv only; remote branches are never touched.
- **PR status**: Vltra looks up each worktree branch's PR with `gh` on the host (cached); the
  launcher marks `merged · retire` / `closed · retire`, Projects files them under Merged. Automatic cleanup on merge/close is a later switch.

**Terminal (a CLI plugin in the author's dotfiles, not in this repo; runs inside `ocb` on the Mac):**
- **Focus sidebar**: a Vltra section prepended above OpenCode's own sections in the session
  sidebar (`sidebar.content` slot, `prepend`; Context/MCP/LSP/todos stay below). One "Vltra"
  title with working/stuck counts, then one line per entry: launches, then blocked (oldest wait
  first, with the ask on a second line), then finished (oldest first). The current session is
  marked with a blue `▌` and reads `this session`; at most 6 session rows, then `+N more`.
  Empty → "Nothing needs you". Colours: needs-you is Vltra's green (markers and badge), failures
  red, current session blue; never OpenCode's warning or accent. No key hints in the sidebar.
  OpenCode 2.0.20 puts the sidebar on the right only (`session.sidebar: "auto"` shows it above
  120 columns, `ctrl+x b` toggles it) and it cannot take keyboard focus, so rows (and the undo
  line) are clicked, never keyed. Permissions/questions are answered natively in the session.
- Keys (global leader commands, all also in the palette; plugin option `keys` overrides them,
  since `cli.json` keybinds only accept built-in ids): `ctrl+x o` launcher, `ctrl+x h` handled
  (current session's root), `ctrl+x z` undo/reopen the last handled, `ctrl+x j` next needs-me,
  `ctrl+x f` page. (`ctrl+x n` / `ctrl+x u` are OpenCode's own session.new / session.undo.)
- **Launcher** `ctrl+x o`: the web launcher's flow in OpenCode's select dialog (repos/worktrees
  from `GET /api/vltra/launcher`, open via `checkouts/open`, new worktree with task + suggested
  branch → `POST /api/vltra/launches`; navigate into the session when ready if you have not
  moved, else a toast).
- Badge (`home.footer.status` / `prompt.footer.status`): `N need you · N working · N stuck`,
  `⚑ N need you` in green.
  Page `ctrl+x f`: needs me, then working (Projects stays on the web).
- Mac notification via `attention.notify({ when: "blurred" })` on → blocked (gaps only by
  default, as before).

**Later (not part of the redesign):** mute for sessions to ignore forever, and a "handle this batch" action per worktree. Video attachments (deferred): OpenCode forwards only images/PDF/text to the model
(`core/src/session/runner/to-llm-message.ts`) and the TUI composer only attaches images/PDF
(`tui/src/component/prompt/local-attachment.ts`; no plugin can extend it). Plan: a dotfiles
server plugin on the documented `session.prompt` hook that saves a video on the host and replaces it
with `ffmpeg` key frames (as image attachments) plus a note with the saved path; inputs via a
terminal-plugin "Attach video" command (inline, ≤20 MB) and/or Taildrop (`tailscale file get`
into `~/Taildrop`) with video paths in the prompt text resolved there.

## Merges

The box tests its repositories on self-hosted runners (box repo `ci-runner/`: the minter admits up
to its caps of full and light runs, the oldest first; the rest wait queued on GitHub), and
[`merge-queue`](https://github.com/magoz/merge-queue) merges pull requests through them, one queue
per repository. Vltra shows both as one reading in the header, never a tab, and one list in its
popover: every pull request or run once, with one state (Aha page v6, the owner's pick,
2026-12-08; the reading started as v7's option A, `M 3·2`, and the owner had the word spelled out
once it was live: `Merges 3·2`).

- **Source:** only `merge-queue`'s `GET /api/status` (`VLTRA_MERGE_QUEUE_URL`, loopback `8321`),
  read on every `GET /api/vltra/merges`; `merge-queue` reads the minter's files and GitHub. Vltra
  reads neither. `src/lib/services/merge-queue/wire.ts` copies the part of its schema Vltra reads;
  `src/lib/data/vltra/merges.ts` turns it into the list (`fromQueue`, picked in one place,
  `mergesOf`): `queue`, the box's one queue in the minter's order (a gate run names its merge's
  entry: one item; a merge with no run yet sits where its run will go; a run not listed by the
  minter yet, `unseen`, waits among the waiting; a `skipped` run, which takes no runner, shows only
  as its merge's), then the merges of `queues` that `queue` does not hold (past their gate run:
  checking, waiting for required checks, landing, deploying, deployed, failed; every merge where no
  minter runs), then `main`'s failure from `box`, whose counts draw SLOTS and RUNNERS. The priority
  classes (`order`, an item's `class`) are not read: the list keeps the queue's order.
- **Tolerant reading:** a value `merge-queue` adds never blanks the reading. What Vltra only puts
  into words or compares with values it knows is any string (a refusal it does not know in its own
  words, `NEW_REASON` → `new reason`; a gate stage it does not know read from the view's stage; a
  job state it does not know shown as finished; a run or merge state it does not know as waiting).
  Each queue entry, queue item and the latest failure is read on its own: one Vltra cannot read is
  left out, counted, and said in a quiet line (`1 item unreadable, left out`). `merge-queue` going
  unreachable and coming back, and the count of items left out changing, are logged once each, not
  every read.
- **The states:** `testing` (its jobs run on the box), `waiting for a slot` (GitHub started it, the
  box has not admitted it), `stuck` (a gate run the box has not picked up ten minutes after its
  dispatch while a slot was free, `merge-queue`'s `stalled`: in red in WAITING, with `not picked up
  by box: cancel and queue again`, a failure of the reading's), `next to merge, after #850` (queued,
  after the one it waits for, `merge-queue`'s `detail`), `starting its tests`, `checking`, `waiting
  for districts-release (pending)` (the base's other required checks, each with its state, waited
  for before the landing: merging, its meta line wrapped, never cut; `waiting for required checks`
  before their states are read), `landing`, `deploying`, `smoke-testing`, `deployed` (or `merged`
  when its deploy is not watched), `failed at <stage>` (`prepare: merge conflict`, `prepare:
  required check` (a required check red before the gate run; its cause line names it, then
  merge-queue's advice: `districts-release failed on the head › fix or re-run it, then queue it
  again`), `gate`, `required checks` (its cause line `districts-release failed on the head`, or
  merge-queue's words), `land`, `deploy`, `smoke`; `main`'s failure at its failed job, for an hour
  unless `main` tests again). A cancelled merge and a dry run are not listed. A pull request's own
  run is `pr`, a push to `main` is `main` (`after #848 merged`: its squash's `(#N)`, else the merged
  entry its cut title begins), anything else a run.
- **The reading** (desktop: the header's right, between the usage line and the host's load, a
  hairline on each side; beside it the usage line leaves under 91rem instead of 84rem): `Merges
  3·2`, the word muted (as `CPU`), what runs in ink, what waits muted, at the usage line's and the
  CPU's size; the figures red while a merge or `main` failed, a gate run is stuck (counted as
  failed, not waiting; a pull request's own failure is not the reading's) or a merge waits or is
  starting on a stopped box listener (`, box listener stopped` in its name); `Merges` alone, muted,
  when nothing runs, waits or failed; nothing in ink after a minute without a fresh read. Its name:
  `Merges: 3 running, 2 waiting, 1 failed` (`Merges: idle`; `, no fresh read for over a minute`).
  While `merge-queue` does not answer (and no read has), `Merges` alone, muted, named `Merges:
  merge-queue unreachable`; its popover says so. The form is one component (`MergesReading.ts`). At
  1440px (90rem, the width the header is laid out for) the usage line has left, so a typical count
  line (`6 need you · 17 working (5 waiting, 7 subagents) · 2 stuck`) sits centred, whole; beside
  the usage line it needs about 108rem (measured 2026-12-08: usage, Merges and CPU take 579px).
- **The popover** is a sibling of the host's (`HostLoad`, `HostPanel`, whose pieces it reuses): the
  same popup, a non-modal dialog named `Merges` (a press, the mouse resting or the keyboard's focus
  arriving opens it, the focus inside; the focus it gives back as it closes does not open it again;
  Escape, a press outside or the focus leaving closes it; at most 70% of the window, scrolling), its
  header (`Merges` at 13px semibold, beside it `o-o · prata · 5 merged this hour`: the repositories
  with something going, the merges of the hour; `idle`). Under the title, in red, a line each,
  wrapped (never cut, so no hover or focus is needed to read it): `box listener stopped 3m ago:
  merges wait` while the box's scale-set listener is stopped (since its last write), and `box left
  eat out: scale set eat-gate: not found (404 Not Found)` for each repository the listener left out,
  only while it runs (a stopped one's last list no longer holds) (the phone's sheet: atop its body).
  Top to bottom: a quiet line when the box's queue is old (`box last polled 3m ago` once the minter
  stopped, or while it should poll and has not for a minute; `box not polling` when it never did;
  not while every slot is busy, when no poll runs, nor while every slot is the listener's,
  `no-slots`) and when items were left out unread; **SLOTS** (`8 of 16 · a job each`, a bar by run,
  the largest first, the legend `o-o #850 5`), **RUNNERS** (`7 of 16 · 1 waiting for a slot`: the
  listener's classes against their budgets once `merge-queue` sends them, the legend `heavy 5/11
  (reserve 6)` (the gate reserve: normal runs take at most heavy's budget less it), `light 2/3`,
  `tail 0/2`; else the minter's full and light, `3 of 3`, the legend `full 2/2`), then under the
  column heads **SLOTS · DONE · AGE**, top to bottom (the owner's order, 2026-12-08: what merges,
  then what waits, then what ended), the groups, what is merging (testing, starting, checking,
  landing, deploying, smoke-testing, in the list's order), each a 12.5px semibold title row (`#850
  kit lows…`, `main · no zone's wall date…`; a conventional-commit prefix and a squash's `(#N)`
  dropped; linked to its pull request or run, never underlined, a hover inks it) with its jobs
  running, its jobs done of those not skipped, its age; an 11px meta line `repo · kind · state ·
  what follows` (the state in ink; a run's own workflow, `o-o · main · smoke-testing · dev-smoke ·
  after #848 merged`); its stage squares in the CPU legend's style (8px: ink running, grey done, an
  outline not started, red failed, each status in words for a screen reader). The stages are its
  workflow file's jobs, in the file's order, once `merge-queue` has read the file (`stages`): each
  stage its jobs by status (a matrix's `unit (…)` its `unit (1/3)`…, a called workflow's `<stage> /
  <job>`), a stage no job is yet an outline (a run waiting for a slot shows them all, before GitHub
  lists a job; a merge with no run yet its gate workflow's, at the base's tip), and once GitHub says
  the run `completed` (its `status`; without it, its merge past its gate run) a stage no job is did
  not run (an `if:` kept it out: folded into `+N not run`); jobs of no stage after; a stage named by
  an expression alone (`…`) takes only the jobs the named ones leave, shown by their own names.
  Without them, its jobs in GitHub's order. One name and status as one, `e2e ×2`; a matrix's `(…)`
  dropped; the skipped folded into `+3 skipped`. A failed or requeued merge's history (`history`,
  from `merge-queue`) gives a quiet line a hover or the focus on its row shows (a screen reader
  reads it all along): the last event once it failed, else how it was queued again (`queued (normal)
  again after failed at gate: run gone (404) · 12m ago`). Below, quiet 11px sections: **WAITING**
  (its count, in the queue's order; each row its title and state, its age, its stages, faint),
  **FAILED** (its count, newest first; each row its state in red, `failed at prepare: merge
  conflict`, then a line of cause) and **MERGED · LAST HOUR** (its count; three, newest first, then
  `N more`). Nothing at all: `Nothing running, waiting, failed or merged this hour`.
- **Phone:** the reading is a column of Agents' meter box, between the quotas and the CPU: `MERGES`,
  `3·2` (red after a failure; `idle`, muted; `—`, muted, while `merge-queue` does not answer), ten
  cells of the slots running a job. A tap opens the popover's body as a sheet (`Merges`, the facts
  beside it).
- **From `merge-queue` since its #20, #21, #25, #29, #32, #36 and #38:** a run's `workflow` (a push
  to `main` by a workflow named with the word `smoke`, not inside another word, is `smoke-testing`),
  its `stages`, its GitHub `status` and `conclusion`; a merge with no run yet, its gate workflow's
  `stages`; an entry's `history`; a gate run never picked up, `stalled`; the box's scale-set
  `listener` (`running`, `stopped`; while it runs, the repositories it `skipped` and why; its runs
  are the queue's as any run, a branch or title not always read: a row then says `run`); the box's
  `listener` budgets (heavy and its reserve, light, tail; the minter's `full` and `light` optional
  too) and the minter's `no-slots`; an entry's `requiredChecks` (`name`, `state`), the gate stage
  `required` and the refusal `REQUIRED_CHECK_FAILED`. Each is optional: an older entry or a run not
  read yet goes without, and a malformed one is read as absent (its item kept).
- **The contract:** `merge-queue`'s tests decode `/api/status` with a copy of `wire.ts`; a change to
  it is told to its owner, to copy it again.

## Notifications

Web Push from Vltra to every browser that turned it on (the phone's Home Screen app, desktop
browsers), so a session that needs me reaches me with no Vltra page open. OpenCode has no push of
its own (its web UI notifies only while a tab of it is open), so Vltra sends them, decided from
OpenCode's state as Vltra already projects it; no notification state of its own.

- **What**: a root session that starts needing me: **blocked** (a permission or question, its own
  or a subagent's), or a run that **finished** (a new `idle`; reopening a handled run is no news).
  Taken from consecutive snapshots of the store (`notify.ts`), so subagent asks, auto-handled
  stops and folders gone count as in Agents.
- **When**: after a grace period, checked again against the vltra of that moment: still blocked
  after 45 s; the same run still finished, not handled and not opened (`viewed < idle`) after
  2 min. Handling or opening it in front of me first means no push. What comes due within 5 s of
  the first goes out as one summary (`3 sessions need you`, opening Agents); one session goes out
  as itself (OpenCode's titles: `Permission required`, `Response ready`, `Session error`; body
  `project · title`), tagged with its id so a later one replaces it, and opens it.
- **No record of what was sent**: the notifier diffs snapshot pairs in memory (`notifier.ts`);
  the first snapshot after a start is the baseline, so a restart can miss a few seconds, never
  repeat. The push's tag dedupes on the device.
- **Vltra's push file**: `$XDG_STATE_HOME/vltra/push.json` (`VLTRA_PUSH_FILE`; `push.dev.json`
  under `next dev`), mode 0600: the VAPID key pair (made on first start) and the devices
  (endpoint, keys, label, when added). A device whose push service answers 404/410 is dropped;
  each app open re-sends the browser's subscription (a renewed one keeps working). Losing the
  file means turning each device on again.
- **Service worker** `public/sw.js`, at `/sw.js`: Vltra owns the registration; Rune's separate
  worker is excluded. Push and notification click only, no `fetch` handler (no offline, no
  caching). Every push shows a notification (Safari revokes silent ones); a tap focuses an open
  Vltra window and moves it there (`vltra.open` message, a history entry), else opens one.
- **Settings tab** (`?view=settings`): this browser's state (on, off, blocked by the browser, or
  "Home Screen app only" in iPhone Safari) with Turn on (asks from the click, as Safari requires),
  Send a test and Turn off, and every device that gets them, the others removable.
- OpenCode's own in-page notifications (its web UI in the chat iframe, while it is open and the
  page is in the background) are untouched: turn them off in its settings to avoid doubles.

## Stack and repo

Effect UI, Effect v4, Tailwind v4, Vite, Rune, oxlint + oxfmt, Vitest + `@effect/vitest`,
pnpm 11, Node 24. Next.js 16 and React 19 in root-level `app/` and `components/` are legacy.
See `AGENTS.md` + `patterns/` for conventions.

On purpose:
- **No auth** (private network, single user).
- **No database**: all state comes from OpenCode (including "seen"); vltra is stateless (its
  files hold the Web Push keys and devices, "Notifications", the user's settings, "Settings",
  and the host panel's last hour and day, "Host"; never session state).
- **Effect pinned to `4.2.1`**, overriding `@opencode/client@2.6.4`'s exact `4.1.0` peer, so
  there is one Effect runtime; each client or Effect bump re-runs the integration suite.
- **Long-lived watcher inside Node**: one watcher per process; routes and RPCs read its state
  (`patterns/LONG_LIVED_WATCHER.md`).

Effect everywhere:
- OpenCode access via `@opencode/client/effect` (typed Effects/Streams), wrapped in an
  `OpenCode` `Context.Service` + `Layer` with `Schema.TaggedError` errors.
- Watcher = one scoped Effect program: `Stream` over `/api/event`, `Schedule` backoff on
  disconnect, resync (subscribe → snapshot → apply buffered), state in a `SubscriptionRef`,
  changes fanned out through a `PubSub` that the SSE route consumes.
- Vltra state machine is a pure function (event → state), tested exhaustively.
- The Node server starts in `src/server/main.ts`. Routes and RPC handlers run Effects with
  `Schema` parsing at the boundaries.
- Tests: `@effect/vitest`, `TestClock` for backoff/timeouts, fake services via typed
  layers (no module mocking), plus an integration suite against a real throwaway
  `opencode serve`.

Cache Components (legacy Next app only):
- `cacheComponents: true`, `partialPrefetching: true`; no removed route-segment options
  (`dynamic`, `revalidate`, `fetchCache`, `dynamicParams`).
- Dashboard route shell (header, section chrome, filters) is prerendered. The live vltra
  list is request-fresh (it reads the in-process watcher), so it sits in the smallest
  `<Suspense>` boundary with a shape-matched skeleton and `await connection()`; the client
  then keeps it live from `GET /api/vltra/events`.
- `'use cache'` helpers with `cacheTag` for slow-changing OpenCode data:
  - projects and worktrees (`vltra:projects`), invalidated on `project.updated` /
    `worktree.updated`;
  - a finished run's summary for its card (`vltra:session:<id>`), invalidated when that
    session runs again.
  Server actions use `updateTag` after mutations. Whether the background watcher (started
  from `instrumentation.ts`, outside a request) may call `revalidateTag` must be verified in
  the installed Next docs (`node_modules/next/dist/docs/`); otherwise it goes through a
  tiny internal route.
- `GET /api/vltra` and the SSE route read runtime state, so they stay request-time.

Layout:
- `src/lib/services/opencode/` OpenCode client (discover, never ensure) + event stream.
- `src/lib/data/vltra/` state machine, snapshot/resync, types (Effect Schema).
- `src/app/` Effect UI dashboard, `rune/` embedded session client.
- `src/server/` Node server, API, RPCs and the OpenCode proxy.
- Terminal view: an OpenCode CLI plugin (in the author's dotfiles, auto-discovered, plain JS);
  it reads `/api/vltra` and `/api/vltra/events` and uses the JSON mutation routes. Keys:
  `ctrl+x f` page, `ctrl+x j` next needs-you. Notifications only fill gaps in OpenCode's
  built-in ones (subagent-originated needs-you).

Deployment: one long-running `node dist/server/main.js` on the same machine as OpenCode (it reads session
folders and runs `git`/`gh` there), e.g. a systemd user unit with `Restart=always`, behind an
HTTPS reverse proxy on a private network. Build with `pnpm rune:build` then `pnpm build:app`
in a separate checkout. In the service checkout `pnpm ship` builds Rune, stages client and
server together, exchanges `dist` and restarts the unit (see `rune/README.md`).

## Build order

1. Watcher + state machine + API routes, with tests against a throwaway `opencode serve`
   (state transitions, resync after disconnect).
2. Dashboard page on the desktop browser.
3. Terminal plugin in `ocb`.
4. Phone: needs a certificate the phone trusts (a publicly trusted one, e.g. Let's Encrypt via
   DNS-01, or a local CA installed on the phone).

## Open questions

- Can a background task outside a request call `revalidateTag` (see Cache Components)?
