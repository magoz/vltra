# Plan: React → Effect UI

Goal: Vltra's client becomes an Effect UI SPA (`effect/ui`, `effect/ui/kit`) and Next.js goes, as
o-o did (o-o ADR 0057). Vltra stays on Box: a Node systemd user unit on 127.0.0.1:3940 behind
Caddy, reading `/proc`, cgroups, git, `gh`, Docker, Watcher's socket and the loopback OpenCode. No
Cloudflare, Alchemy or move day: o-o's client half and a Node server only. Behaviour per DESIGN.md
is unchanged; this is a rebuild, not a redesign.

Delete this plan once the port ships; lasting decisions go to DESIGN.md and AGENTS.md.

## Shape

| Piece                          | Today (Next 16, React 19)                         | After                                                                      |
| ------------------------------ | ------------------------------------------------- | -------------------------------------------------------------------------- |
| Data layer `lib/` (~16k lines) | Effects run by `runVltra`                         | unchanged; the runtime is a Layer the server launches                      |
| Server                         | `next start`, `instrumentation.ts`, `shutdown.ts` | `@effect/platform-node` `HttpServer` + `HttpRouter`, `NodeRuntime.runMain` |
| 15 server actions              | `app/*-action.ts`, `VltraActionResult`            | Effect RPC at `/api/rpc`, one `RpcGroup` per feature, tagged errors        |
| Plugin routes (ocb)            | `app/api/vltra/**/route.ts`                       | same paths and JSON contracts on the router; `mutations.ts` reused         |
| Live events                    | SSE route, `use-vltra-live.ts`                    | same SSE route; a client Subscription with backoff                         |
| OpenCode proxy                 | `proxy.ts` (Next rewrite, WS upgrade)             | router fallback: streamed bodies both ways, `request.upgrade` ↔ WebSocket  |
| Static shell                   | Cache Components prerender, `vltra-live.tsx`      | Vite `index.html` + `HttpStaticServer`, SPA fallback; `/sw.js`, manifest   |
| Build id (reload on deploy)    | `.next/BUILD_ID` read at boot                     | the Vite build's id, written to `dist/` and read at boot                   |
| UI (~13k lines, 67 tsx)        | React, Base UI/shadcn, sonner, lucide, day-picker | Effect UI over `effect/ui/kit`; kit `Toasts`, `Calendar`; CSS-mask icons   |
| Stats charts                   | Recharts                                          | hand-drawn SVG (o-o `src/app/visualizations/charts/` as the reference)     |
| Chat iframe glue               | `chat-keys`, `keyboard-focus`, `chat-navigation`  | Mounts; the DOM code mostly moves as is                                    |
| Component tests (RTL, jsdom)   | 21 files                                          | Story / Scene / Play in Node; jsdom only for kit mounts                    |

## Phases

- [x] **0. Deps.** effect 4.2.1, `@effect/platform-node` 4.2.1, `@opencode/client` 2.2.6 (the
      live OpenCode's; it peers on effect 4.1.0, allowed with one instance), vitest 5. Renames only.
      Exit: typecheck, lint, format, unit (2072), integration (6, real `opencode serve` 2.2.6) and
      `next build` green. Lands on `main` as its own PR, still on Next.
- [ ] **1. Server.** The Node server beside Next in the same checkout. Done:
  - `src/server/opencode-proxy.ts`: streamed bodies both ways, no size cap, cookies, redirects and
    gzip untouched, `Origin` rewrite, a WebSocket bridge with close codes, 502 when OpenCode is
    down; tested against a fake OpenCode and a real `opencode serve` (web UI, event stream, a
    terminal opened by ticket, which goes in the query, no subprotocol).
  - `src/server/vltra-api/`: every `/api/vltra/*` route as an Effect program over a web `Request`
    (`reads.ts`, `mutations.ts`, `stats.ts`), mounted by `routes.ts`; the Next route files run the
    same programs until cutover.
  - `src/server/server.ts` (`VltraServer`: the routes over one `VltraLayer`, Vltra's own 404s under
    `/api/vltra/*`) and `src/server/main.ts` (config, build id from `dist/BUILD_ID`, SIGTERM → exit
    143 within 3 s, 2 s for open connections); `pnpm server:dev`. Tested against a real
    `opencode serve`, shutdown with an event stream open included.
  - `web-push` imported by default export: Node's ESM loader gives a CommonJS package no named
    exports (Next's bundler hid it).
  - The client build (`src/server/client-files.ts`, phase 2a): `/_app/*` (hashed, never
    `/assets/`, OpenCode's) immutable and a missing one 404; `dist/client`'s other files (`sw.js`,
    icons, `manifest.webmanifest`) `no-cache`; `index.html` for extensionless HTML requests only.
    The API, its 404s and OpenCode's paths win (`openCodePaths` in `opencode-paths.ts`).

  - `POST /api/rpc` (phase 2b, `src/server/rpc/`): Effect RPC over HTTP, JSON, one long-lived
    `RpcServer.toHttpEffect` of every group; same origin (403) and JSON (415) checked at the route;
    `rpcCall` answers an expected failure as the group's refusal with `failureMessage`'s words and a
    defect as a bare `Internal error`. `SessionRpcs` (`src/domain/SessionRpcs.ts`: MarkHandled,
    Reopen, MarkViewed, Snooze, Unsnooze, the inputs the server actions share), handlers in
    `src/server/sessions/session-rpc-handlers.server.ts` over the server actions' Effects.

  - Since: `LaunchRpcs` (DismissLaunch) and `PushRpcs` (SavePushDevice), phase 2c;
    `/api/vltra/version` reads `dist/BUILD_ID` on each ask (a deploy replaces the files before the
    restart).

  - Since (3b): `SettingsRpcs` (SaveSettings, `src/domain/SettingsRpcs.ts`,
    `src/server/settings/`), `PushRpcs` RemovePushDevice and TestPush (`PushDeviceInput` moved to
    `src/domain/PushRpcs.ts`).

  - Since (3c): `ProjectRpcs` (RetireWorktree, DeleteBranches, DeleteProject,
    `src/domain/ProjectRpcs.ts`, whose inputs the server actions and `src/lib/` now import;
    `src/server/projects/`).

  Since (phase 4 prep): the proxy dials OpenCode's WebSocket before the browser's upgrade, so a
  refused or failed dial answers 502 (it used to open, then close with 1011).

- [ ] **2. Client shell.** Done:
  - The wire contract and the pure projections the client needs moved to `src/domain/`
    (PascalCase: `Vltra.ts` was `types.ts`, `SessionState.ts` was `state.ts`, `Board.ts`,
    `Keymap.ts`, `ProjectsView.ts`, `StatsView.ts`, `Palette.ts`…), importing only `effect`; the
    Next app and the server import them as `@/domain/…`. Since: `VltraHref.ts` (was
    `app/vltra-href.ts`), `CountLine.ts`, `LinkStatus.ts` (out of `app/vltra-header.tsx`) and
    `LiveFeed.ts` (`followChange`, `reconnectDelay`, `LiveVltraSchema`).
  - **2a, foundation** (this slice): Vite 8 (`vite.config.ts`, `index.html` → `src/app/main.ts`,
    `pnpm client:dev` on 3952 proxying `/api` and OpenCode's paths with WebSockets to
    `pnpm server:dev` on 3950, `pnpm client:build` → `dist/client` + `dist/BUILD_ID`),
    `@tailwindcss/vite` (`src/app/styles.css`: `globals.css`'s tokens), Effect UI DevTools under
    `client:dev` (`VLTRA_DEVTOOLS=off` drops the overlay), the client boundary (o-o's Vite plugin
    in `platform/vite/` and an oxlint override), package imports `#domain/*`, `#queries/*`,
    `#components/*`, the web manifest shared with Next (`platform/vite/web-manifest.ts`), Vitest's
    `app` project (Node). In `src/app/`: `AppRoute` (`routes.ts`: `/` with `view`, `project`,
    `range`, `from`, `to`, `session`; `/projects` → Projects; a catch-all; `dashboardTo` keeps
    `moveTo`'s rules), the live vltra (`vltra/services/Vltra.ts`, `queries/FollowVltra.ts`: a
    `Query.StreamService` with `Query.reconnecting`, backoff and reconnect on visibility), `App.ts`
    (route, 30 s clock, the live query) and the desktop header (`components/VltraHeader.ts`,
    `HeaderConnection.ts`, `Logo.ts`). Parity: the header is pixel-identical to the Next app's at
    1440×900, light and dark, left of the host load (screenshots in `/tmp/vltra-parity/`). Checks: typecheck, lint, format,
    `test:unit` (unit + app, 2108), `test:integration` (15), `client:build` and `next build` green.
  - 2a left for the next slices: the header's usage line and host load (marked placeholders in
    `VltraHeader.ts`), each tab's body (`TabBody` placeholders in `App.ts`), the phone (bottom
    tabs, `ConnectionLine`, the layout split), handled overrides on the counts, reload on deploy
    (`dist/BUILD_ID` is written; the page does not compare yet), `vite:preloadError` reload once
    pages are lazy, o-o's `effect@4.2.1.patch` (Toast, VirtualList) once those kit pieces are used.

  - **2b, Agents on the desktop**: the pure pieces both clients share moved to `src/domain/`
    (`VltraFormat.ts`, `SnoozeTime.ts`, `ChatRoute.ts`, `AgentsCursor.ts`, `isReopenable`); o-o's
    `effect@4.2.1.patch` (`patches/`). In `src/app/`: `rpc/AppRpcClient.ts`,
    `sessions/services/Sessions.ts` (+ `testing/MemorySessions.ts`), `queries/GetSettings.ts` and
    `GetLauncherList.ts`; kit `Icon` (lucide's paths inline), `Button` (`buttonClass`), `Toast`
    (o-o's, top right) and `ToastAction`; `components/StateMarker`, `PrBadge`, `ProjectFilter`,
    `SnoozeDialog`, `ScrollIntoView`; `sessions/ChatFrame.ts` (`RunChatFrame`: one iframe,
    `showInChat`, follow chat, home closes, done tabs closed, composer focus) and
    `sessions/components/SessionPanel.ts`;
    `agents/AgentsTab.ts` and `AgentRows.ts` (fragments of the shell); `shell/` (`Shell.ts`: route,
    clock, overrides, toasts with Undo, the open session, the keys; `ShellModel`, `ShellDef`,
    `ShellState`). `App.ts` is the route, the toasts and the shell (or not found). Tests: Story,
    Scene and Play for the shell, scenes for the panel, the picker and the filter. Parity: the list,
    a hovered finished row, the dock on each section, an open chat, the snooze picker and a Done
    toast match the Next app at 1440×900, light and dark (pairs in `/tmp/vltra-parity/2b/`); left
    apart: live ages, the host load (2a's placeholder) and Next's dev indicator.
  - **2c, keys and the shell (desktop)**: the shell's two document listeners
    (`shell/ShellKeys.ts`, pure): the capture one takes the leader (`⌘G`, model `leaderAt` against
    the keys' `timeStamp`, 1.5 s; Escape cancels; its key runs as if not typing, never typed) and
    the installed app's chords (`isAppChord`, the `display-mode` media queries); the bubble one the
    keys as pressed (typing: only Escape; dialogs own theirs): Agents', `i` / `u` / `d` / `G` in the
    chat (`FocusComposer`, `ScrollChat`, `ScrollChatToEnd` over `OpenChat`, the mount's frame), `a`
    / `p` / `t` / `,`, `?` and `⌘/` (`ShortcutsDialog`, `#domain/KeyHints`), `c` and `⌘K` (the
    root's ignored launcher event), `1`–`9` from other tabs. The chat frame's mount forwards its
    keys (`sessions/ChatKeys.ts`) and holds the keyboard's focus (`KeyboardFocus.ts`); jsdom tests
    in Vitest's `app-dom` project (`*.dom.test.ts`). Reload on deploy: `index.html`'s `vltra-build`
    (the client build writes it) against `/api/vltra/version` on each live connect, at once when
    idle (`Page.busy`), else the toast with Reload and a reload when hidden. Push refresh on open,
    tapped notifications (`BrowserPush`), the failed launch's × (`LaunchRpcs`), the dock section
    across tabs (`Page.storageChanges`). Lazy: the shell and both dialogs (`Pages.ts`), o-o's
    `PreloadReload.ts`. Bundle: one 645 kB chunk (219 kB gzipped) before; after, the entry 181 kB
    (66 kB) and a shared 284 kB (97 kB) chunk, the shell 170 kB (58 kB), the dialogs 3–16 kB;
    none past Vite's 500 kB. Parity (`/tmp/vltra-parity/2c/`): the shortcuts dialog, the chat
    opened by key, by click and after `i` (the focus where the old app leaves it), the leader then a
    key from the composer, Escape twice, `reconnecting…`, light and dark; the update toast in the
    new app only (Next's dev client reloads on a server restart, so the old one cannot be shown).
  - **2d, the header's usage line and host load (desktop)**: Enter on a focused link or button is
    that control's, cursor or not (`Page.controlFocus` → `KeyContext.controlFocused`; the leader's
    Enter stays Vltra's). `HostView.ts`, `UsageView.ts` and the host fixtures moved to `src/domain/`
    (`testing/HostFixtures.ts`). `Vltra` reads `usage`, `host` and `hostUsage(range)`; the shell's
    queries `GetUsage` (every minute), `GetHost` (10 s) and `GetHostUsage` (10 s, args only while
    the panel is open, with its open count, so each open reads afresh and a close drops the answer);
    hidden until loaded, a failed read keeps the last (`AsyncResult.value`); nothing on `503`.
    `components/UsageLine.ts` (its pools' tooltips its own), `HostLoad.ts` (open, range and the
    read the shell's; its middle's `scrolled` its own) and `HostPanel.ts` (view functions: facts,
    bars, legends, the table, idle, services, the graph with spikes, the picker, the cleanup line),
    hand-drawn, on ui-kit's `Tooltip` (hoverable; the popup drawn only while open). The range in
    `vltra.host.range` (`shell/HostRangeStore.ts`: read before the shell loads, saved by
    `SaveHostRange`, other tabs' through `Page.storageChanges`); a session link pushes Agents with
    it. Tests: Plays for the line, the load and panel (the Next app's `vltra-header.test.tsx` usage
    cases and `host-load.test.tsx`), the shell's Play (header, reads while open, range, session
    link). Bundle: the shell 170 → 204 kB (69 kB gzipped). Parity (`/tmp/vltra-parity/2d/`, a fake
    `usage` dashboard on loopback, the host's states as fixture answers routed in the browser):
    the header normal, low quota, logged out, CPU overloaded, memory stalled and under 84rem; the
    Codex and a logged-out Claude pool on hover; the panel on 10M · 30M · 1H · 24H with real
    samples; light and dark. Apart: the live figures of the two servers' own samplers, and the
    popup's fade-out (it goes at once).
  - **2e, the phone (below `lg`)**: one tree per layout, `phone` in the shell's Model:
    `page/PhoneLayout.ts`'s `phoneQuery` measured in `appProps` before the first paint (no server
    render to guess from, so no desktop flash), then `HtmlSubscription.onMediaQuery`. No header:
    `HeaderConnection` with `line` (the reconnecting line) and `BottomTabs` (count, gear, `+`).
    `agents/AgentsPhone.ts` (the wordmark and the compact filter, `StateBlock`, the meters,
    Provisioning, needs-you cards with their answers, Working, Next up, the tiles over the dock's
    `SectionRows`); answers by the shell's `queryMany` `GetRunSummary` (never stale, an hour
    unwatched; `excerptText` moved to `VltraFormat.ts`). `components/UsageMeters.ts` (meters,
    `UsageSheet`, the `HostSheet` component over `HostPanel`, every group; the host sheet opens
    the header panel's query), `MeterCells.ts`. `SessionPanel`'s `ChatBar` and ⋯ sheet (Copy link:
    `Page.copyLink`, a toast), the full-screen session, `SnoozeDialog`'s `phone` sheet. Kit:
    `kit/Sheet.ts` over ui-kit's `Drawer` (Escape, scrim, swipe down and Android's back through the
    kit's `CloseWatcher`; the Next app's `use-close-on-back.ts` has no counterpart to write),
    `kit/Swipe.ts`: one `TrackSwipes` mount on the shell's root follows a finger on any
    `data-swipe-row` (left Done, right the snooze picker, 80px; the desktop row's touch swipe too),
    so rows carry attributes, not mounts. Tests: `Shell.phone.play.test.ts` (15: the layout and its
    switch, answers read once per run, blocked cards, Done, the snooze sheet, swipes, the chat bar
    and its menu, Reopen, working, next up and tiles, the meters and both sheets, the swap figure),
    `Swipe.test.ts`, the connection line. Bundle: the shell 204 → 229 kB (75 kB gzipped). Parity
    at 390×844 (`/tmp/vltra-parity/2e/`, light and dark; the answers and the quiet host routed in
    the browser): the home, the tiles open, a card swiped either way, the chat with its bar, its ⋯
    sheet, the snooze sheet, the usage sheet, the CPU sheet (real samples), `reconnecting…`, and
    the home at 412×915; all 0–47 pixels apart but the CPU sheet's live figures. Not shot: Next up
    (a blocked session always needs you there; the Play covers it).
  - Left: nothing of the tabs (Stats came in 3d). The
    launcher came in 3a / 3b, Settings in 3b, Projects in 3c. Left from 3c: the shell chunk grew by
    Projects (+93 kB); splitting the tab (or its confirmations) into a lazy chunk is open.

- [ ] **3. Pages.** One PR each, parity screenshots against the running Next app (desktop and phone,
      light and dark): Agents (desktop, phone, snooze, handled/undo) → Launcher (palette, phone) →
      Projects (list, page, retire, clean up, branches) → Settings (push, shortcuts, wake time) →
      Stats (the header's usage line, host load and panel: 2d). Exit: every DESIGN.md behaviour of the page
      holds; differences listed for the owner.
  - **3a, the launcher, desktop (done)**: `LaunchRpcs` gained `Launch`, `NewSession` and
    `SuggestBranch` (`src/domain/LaunchRpcs.ts`, the domain's own `Directory` / `Task` checks;
    handlers run the server actions' Effects), `Launches` the same in `src/app/launches/` (memory
    fake records launches, sessions, suggestions). The shell owns the launcher (`launcher` and
    `launcherOpens` in its Model, `RequestedLauncher { request }` the entry point a project page's
    New worktree… will send: `LauncherRequest.NewWorktree({ repo })`): `c`, `⌘K`, `+ New session`
    and the phone's `+` open it; `components/LauncherDialog.ts` (lazy, 12 kB) is the palette (rows
    by activity, filter, `↑`/`↓`, `j`/`k` from the list, a click highlights, the action bar) and
    the new-worktree form (task, branch suggested 600 ms after typing stops by a Subscription keyed
    by the task, editing stops it, Create asks at once without one: `LaunchWorktree`);
    `launches/Launcher.ts` holds its Schemas and Commands, so the shell provides them without the
    view. A started session opens in Agents with a toast; a launch toasts `Provisioning …` and its
    session opens once ready unless the user moved on (`launches/AwaitLaunch.ts`, `followLaunch`,
    on each live change and route). `GetLauncherList`: `persist` (the shell's
    `QueryPersistence.layerKvs`, prefix `vltra`, 7 days: the stored list shows until the read
    answers, instead of the Next app's `vltra.launcher` key), every 5 s while PR lookups are
    `unknown` else 5 min, read again on open and after a launch or session
    (`ReloadLauncherList`, `invalidates`). Tests: `Launcher.play.test.ts` (9), the RPC handler
    test (fallback branch, refusal). Parity (`/tmp/vltra-parity/3a/`, 1440×900, light and dark,
    git repos and worktrees under a temp `VLTRA_LAUNCHER_ROOTS`): the list, filtered, the
    highlight moved with its bar, the form with the fallback suggestion; 3–154 pixels apart.
  - **3b, the phone launcher and Settings (done)**: `components/LauncherPhone.ts` (view functions
    the dialog draws when `phone`, its state in `LauncherDialog`'s Model: the tapped row, the
    unfolded repositories and those showing all): the 52px header, the search (never focused;
    Enter blurs it), 60px radio rows (`data-key` per row), `foldedWorktrees` 10 then `N more ·
show`, `matchedCharacters` marks, the dock (`placeTarget`, `+ New session`, `New worktree…`
    disabled for a folder), the form (Enter a new line, Create in the dock, the task kept across
    back). Android's back: the kit `Dialog`'s own `CloseWatcher` asks to close with
    `close-watcher`; on the phone's form that returns to the list. Settings
    (`src/app/settings/`): `Settings.ts` (Schemas and Commands the shell provides: `LoadPush`,
    `TurnPushOn`, `TurnPushOff`, `SendTestPush`, `RemovePushDevice`, each reading the devices
    again; `SaveSettings`, queued, an optimistic `GetSettings.patch` so the shell's keys follow at
    once and a failure puts it back, with a toast; `MoveLegacyWakeTime`, the shell's init),
    `SettingsPage.ts` (lazy, `SettingsPageLazy`: this browser's state, the devices, the wake time
    field, the shortcuts editor; toasts through the shell, `Toasted`), `services/UserSettings.ts`
    (`SettingsRpcs`), `queries/GetNotifications.ts`. `BrowserPush` gained `status`, `turnOn` (the
    permission asked synchronously as the Command starts, inside the click), `turnOff`, `test`,
    `removeDevice` (`makeBrowserPush` over a `PushServer`, so a jsdom test drives it);
    `push/PushStatus.ts`. Recording a shortcut: a capture document listener in the page, and the
    shell's key listeners stand down (`recordingKey`, `ChangedRecording`; leaving Settings ends
    it). Kit `Input.ts` (`inputClass`), `Icon`'s `chevronDown` / `chevronUp` and `strokeWidth`.
    Tests: `Launcher.phone.play.test.ts` (7), `LauncherDialog.story.test.ts` (Android's back),
    `Settings.play.test.ts` (17: push states and changes, devices, the wake time and its failure,
    the legacy key, the shortcuts: swap, refusals, chords, Escape, resets, keys following),
    `BrowserPush.dom.test.ts` (5), the RPC handlers. Bundle: the shell 228 → 168 kB plus a shared
    67 kB chunk (`Settings`), the page 11 kB. Parity (`/tmp/vltra-parity/3b/`; git roots with 13
    o-o worktrees; push states by an init script stubbing `Notification`, `PushManager` and the
    service worker, `push-stub.js`, both servers on one VAPID key and a second device): the phone
    launcher list, folded, all worktrees, a search and the form at 390×844 (0–1 pixels); Settings
    off, on, denied, unsupported, iPhone outside the app, recording a key and a swap at 1440×900
    and 390×844, light and dark (0–102 pixels: the header's live CPU figure).
  - **3c, Projects (done)**: `src/domain/ProjectActions.ts` (the page's words and run reports:
    `busyReason`, `deleteBlocker`, `retiredText`, `cleanupReport`, `localDeletionReport`, titles;
    the Next app imports them too). `src/app/projects/`: shell fragments as Agents' are
    (`ProjectsTab.ts`, `ProjectList.ts`, `ProjectPage.ts`, `ProjectDialogs.ts`), their state in
    the shell's Model (`ProjectsModel.ts`: search, quiet fold, chips per project, Done's search and
    page, the one confirmation or menu that shows with its unticked keys and `pending`), derived
    in `ShellState.projects` (`ProjectsState.ts`), their messages in `ProjectsUpdate.ts` (spread
    into the shell's `update`), their writes `Projects.ts` (each ends in one
    `FinishedProjectWrite` toast; Clean up retires one after another then deletes the branches in
    one call) over `services/Projects.ts` (`ProjectRpcs`, a memory fake). The shell's keys:
    Projects' `j` / `k` / arrows / `/` / `Enter` (desktop), `e`, `i`, `u` / `d` / `G` beside its
    split. Shared now: `shell/OpenSessionPanel.ts` (`OpenSessionPanel`, `SessionSplit`,
    `SnoozePicker`), `shell/ShellCommands.ts` (`ShowToast`, `CloseToast`,
    `ReloadLauncherList`), kit `AlertDialog.ts` (the Next app's confirmation look), `Toast`'s
    `success`. Desktop `⋯` is ui-kit's `Menu`; the phone's menu and checklists are `Sheet`s.
    Tests: `Projects.play.test.ts` (24: the list, search, keys, page, start buttons, Now and the
    split, `e`, stages and chips, Retire with its outcomes and refusal, Retire all, Clean up with
    outcomes, refusals, test databases and old branches, only-local branches, Done, the menu and
    Delete; the phone's list, Find, page push and back, ⋯ sheet, sheets), the RPC handlers (3).
    Bundle: the shell 168 → 261 kB (80 kB gzipped; ui-kit's Menu and AlertDialog, the tab).
    Parity (`/tmp/vltra-parity/3c/`: real git roots, an origin as a local bare repo for branch
    containment, a stand-in `gh` on `PATH` answering PRs from `prs.json`, so the badges and stages
    are real): the list with the quiet fold, every stage, Clean up, only-local, Retire all,
    Retire one, the menu, Delete, a docked chat, at 1440×900 and 390×844 (the page full height),
    light and dark; 0–1 pixel rows apart, the live ages and CPU aside.
  - **3d, Stats (done)**: `src/domain/StatsFormat.ts` (was `app/stats-format.ts`, plus `twoDigits`,
    `dayText`, `monthText`), `StatsCards.ts` (`skeletonCards`, the page's order both apps' tests
    hold), `StatsPeriod.ts` gained `statsQuery`, `steppedPreset`, `StatsPeriodSchema`; the Next app
    imports them. `src/app/stats/`: `StatsTab.ts` (shell fragment: the lazy page, the shell's project
    filter in its `filter` slot (`ProjectFilter`'s new `labelled` look, `Project` and a chip), the
    docked chat, the snooze picker), `StatsPage.ts` (lazy, its own chunk; range picker and Custom
    days, status line, tiles, every card; a card past the first row draws once `NearViewport`
    answers, its skeleton body until then), `StatsCharts.ts` (`Bars`: bars over time, stacked, with
    legend and tooltip, the hours and the distributions too; `Scatter`; `ShareTable`),
    `StatsHeatmaps.ts` (weekday × hour, the year calendar; tips inside the hovered cell, kept 130px
    inside by a CSS `clamp`), `StatsTiles.ts` (`Tile`, `Sparkline`), `StatsFrames.ts` and
    `StatsSkeleton.ts` (what the shell's fallback draws: no chart code), `ChartGeometry.ts` (pure:
    Recharts' plot box, nice ticks, bands, `preserveEnd` labels by the sans-serif's widths, d3 log
    ticks, tooltip placement, sparklines, heatmap tips), `StatsMounts.ts` (`ChartPointer`: width and
    pointer; `NearViewport`: `IntersectionObserver`, 600px ahead). Reads stay HTTP `GET`s of the
    Stats routes (`services/StatsReads.ts`, the shell provides it; `StatsQueries.ts`: refetched
    every 5 minutes and when the page shows, the last answer kept; loading is "no answer for this
    query yet", so a background refetch dims nothing). The live vltra is sampled by the shell
    (`statsSample`, `OpaqueLiveVltra` in its Model): taken on entering Stats, on a range or filter
    change and on each read's answer (`Answered`), so a live event redraws no chart. Keys: `[` /
    `]` (`shorterRange` / `longerRange`), `/` the filter, `e` / `i` / `u` / `d` / `G` beside the
    split. The browser's time zone is an app prop (`appProps`). Tests: `Stats.play.test.ts` (17,
    the Next app's `stats-page.test.tsx`: numbers, weeks, the sample, lazy cards, range and keys,
    filter, failures, hours, merged PRs, GitHub failing, the calendar's merges, heatmap, calendar,
    sparkline and bar tips, the skeleton's cards, `e` beside the open session),
    `ChartGeometry.test.ts` (20). Bundle: the shell 261 → 263 kB, a shared 5 kB skeleton chunk, the
    page 45 kB (15 kB gzipped). Parity (`/tmp/vltra-parity/3d/`; a throwaway OpenCode with prompts
    that fail fast, three sessions marked done, a stand-in `gh` answering a year of merged PRs; for
    tokens, models, tools, hours and prompts by project the four Stats reads routed to the same
    fixture answers in both apps, `fx-*.json`): 1440×900 at three scroll positions, 1100×900 (two
    columns), 800×900 and 390×844 (one column, the phone), light and dark, the tips on a bar, the
    weekday × hour heatmap, the calendar and a sparkline, the skeleton (report held by an init
    script), Custom, filtered, the filter open, the calendar's merges, a docked chat, real data at
    24h, 90d and All: 0–600 pixels apart (live CPU figures, anti-aliasing of bar edges, the skeleton's
    pulse phase). Differences left: the old Done chart sometimes stacks in Recharts' first-seen
    series order (its Bars keep their registration when the series change), the new one always in
    the legend's order; the scatter's x ticks with few sessions (Recharts drew its grid at the
    dots' values, the new one at d3's log ticks); the filter popup's highlighted row (as Agents').

- [ ] **4. Side by side.** A second unit (`vltra-next`, port 3945, its own Caddy name) runs the new
      app against the live OpenCode. Handled markers live in OpenCode, so both agree. Its own push,
      settings and host-history files; its notifier off (one sender of pushes). Exit: a week of daily
      use without falling back.
  - **Prep (done, nothing installed)**: `vite.server.config.ts` builds `src/server/main.ts` into
    one ESM file for Node 24, `dist/server/main.js` (383 kB, its source map beside it; `@/` by
    tsconfig's paths, `#domain/*` by package imports; packages stay in `node_modules`).
    `pnpm server:build`, `pnpm build:app` (client + server), `pnpm start:app`. Proven against a
    throwaway OpenCode with `NODE_ENV=production`: the page, `/_app/*`, the API, the event stream,
    the OpenCode proxy (UI, API, a terminal's WebSocket by ticket), SIGTERM with a stream open
    exits 143 after 2.0 s. RSS, the same throwaway OpenCode, one dashboard open (Agents), idle:
    the new server 230 MB at boot, 235 MB after a minute, 206 MB after three; `next start` 234,
    241, 248 MB. Both keep vltra.service's `--max-old-space-size=768`. `VLTRA_NOTIFY=off` drops
    the notifier (`notifySwitch`, tests in `notifier.test.ts`). What else runs on its own in
    `VltraLayer`: the watcher (auto-marks a run the user stopped handled: two instances write the
    same value), the launch registry (at boot lists Watcher's running launches and follows them by
    reading `GET /runs/:id`: harmless twice; each instance shows only the launches it started or
    found at boot), the host sampler (its own history file by env), the shell-port checks and
    caches (reads only; `gh` and git reads doubled). Push, settings and host history are files of
    each instance's own (`VLTRA_PUSH_FILE`, `VLTRA_SETTINGS_FILE`, `VLTRA_HOST_HISTORY_FILE`).
    `deploy/vltra-next.service` (modelled on vltra.service: this worktree, 127.0.0.1:3945, since
    3944 is Caddy's own HTTP port; production, notifications off, `~/.local/state/vltra-next/`,
    Watcher launches, the same roots, the hostname a placeholder) and `deploy/README.md` (build,
    Caddy block, install, pair, stop). The proxy's refused WebSocket is now a 502 (above). Not
    done: the Projects tab's lazy chunk. Its confirmations are shell fragments typed against the
    shell's Model and messages. A lazy chunk needs them as a component with Schema props
    (`ProjectSummary`, the worktree lines) and some ten events mapped back, which is more than a
    small item.
- [ ] **5. Cutover.** `vltra.service`'s `ExecStart` to the Node server (dotfiles), notifier on,
      state files the live ones, `pnpm ship` = Vite build + server build + restart. Rollback: the
      previous commit and `pnpm ship`. Exit: the old unit gone; push and the ocb plugin work.
- [ ] **6. Cleanup.** Next, React, Base UI, shadcn, sonner, lucide, Recharts, day-picker, RTL and
      jsdom out of `package.json`; `next-dev-origins`, `instrumentation.ts`, `proxy.ts` gone;
      AGENTS.md, DESIGN.md, `patterns/` and the infra skill's Vltra notes updated.

## Decisions

| Date       | Decision                                                                                      |
| ---------- | --------------------------------------------------------------------------------------------- |
| 2026-12-07 | Runs on Box (Node systemd unit behind Caddy), not Cloudflare                                  |
| 2026-12-07 | Node 24 + pnpm for the port; the server uses Effect's platform APIs, no Bun-only code         |
| 2026-12-07 | Bun investigated after the cutover (memory, startup) as a swap of the platform Layer          |
| 2026-12-07 | o-o's layout: `src/lib`, `src/server`, `src/domain`, `src/app`; `@/` is `src/` then the root  |
| 2026-12-07 | Parity: very close to the Next app, checked by screenshots of old and new side by side        |
| 2026-12-07 | Stats: every chart rebuilt (hand-drawn SVG, no Recharts)                                      |
| 2026-12-08 | Side by side at `next.vltra.dev` (`vltra-next.service`, 127.0.0.1:3945, own cert; box repo)   |
| 2026-12-07 | Client files under `/_app/` (OpenCode owns `/assets/`); `index.html` for page paths only      |
| 2026-12-07 | The live vltra is a `Query.StreamService`; the first paint waits for the stream (no SSR seed) |
| 2026-12-07 | No web fonts: both apps use Tailwind's `font-mono` system stack (`app/layout.tsx` loads none) |
| 2026-12-07 | Browser writes are Effect RPCs at `/api/rpc`: same origin + JSON, no auth, defects redacted   |
| 2026-12-07 | Icons inline SVG with lucide's paths (not o-o's masks), for pixel parity with the Next app    |
| 2026-12-07 | Toasts read in sans as sonner's did (its `font-family` beat the Next `Toaster`'s `font-mono`) |
| 2026-12-07 | `Sessions` is provided by the shell, so its children (the panel) and tests share one          |
| 2026-12-07 | Tooltips draw their popup's content only while open (Base UI's unmount); no fade-out          |
| 2026-12-07 | The header's usage and host reads are the shell's queries; who uses the host only while open  |
| 2026-12-08 | Phone layout measured before the first paint (no server guess); one tree per layout           |
| 2026-12-08 | Swipes: one delegated `TrackSwipes` mount on the shell's root, rows marked by attributes      |
| 2026-12-08 | Settings saves are an optimistic `GetSettings` patch (no copy in a Model), queued per page    |
| 2026-12-08 | Android's back in the phone launcher is the kit `Dialog`'s `close-watcher` close request      |
| 2026-12-08 | Projects is shell fragments (as Agents): its keys step its list, so its state is the shell's  |
| 2026-12-08 | Projects' search, fold and chips outlive a tab switch (the Next app's reset on unmount)       |
| 2026-12-08 | Stats' reads stay HTTP `GET`s (the routes exist, pass the signal on, share queries in flight) |
| 2026-12-08 | Stats is a lazy page in the shell's tab; the shell samples the live vltra it draws            |
| 2026-12-08 | Stats' charts: SVG at the measured width with Recharts' geometry (ticks, bands, labels, tips) |
| 2026-12-08 | The server's production build: one Vite SSR bundle, `dist/server/main.js`, packages external  |
| 2026-12-08 | The second instance on 3945 (3944 is Caddy's HTTP port), `VLTRA_NOTIFY=off`, own state files  |

## After the port

- Bun: the same build on `@effect/platform-bun` against Node (RSS over a day, CPU per sample,
  `statfs`, child processes, Watcher's socket, `web-push`). pnpm stays: the dotfiles pnpm shim's
  scopes feed the host panel. Tests run on Node, so a switch needs its own proof of the Node APIs
  Vltra uses.

## Gains

- No Next workarounds: one route kept for `<Activity>` hidden copies, `proxyClientMaxBodySize`,
  `pnpm build` breaking the running server, the `BUILD_ID` race, Cache Components' shell.
- One client stack with o-o; Effect UI DevTools an agent can read and drive; Node tests, no jsdom.

## Risks

- Parity screenshots come from Linux's headless Chrome, which ignores macOS font smoothing:
  `antialiased` was missing from the client's CSS (only `src/app/` was scanned, not `index.html`)
  and only showed on a Mac as bolder text. Check the trial on a Mac and the phone, not only in
  the pairs.

- A flaky React test: `app/use-reload-on-deploy.test.tsx` can leave a `sonner` timer firing after
  jsdom's teardown (1 in 4 full runs, every test passing); it goes with React.

- Effect UI is unstable (`@stability unstable`): pin `effect`, read its source when the guide is
  silent, track workarounds as o-o's `docs/upstream.md` does.
- `@opencode/client` peers on effect 4.1.0: each client or effect bump re-runs the integration
  suite before landing.
- Stats' charts are the largest rebuild (about 15 Recharts charts, tooltips, heatmaps).
- The chat iframe's key and focus handling is subtle (DESIGN.md "Session panel"): port it early
  (phase 2) so later pages build on it.

## Open questions

- Phase 0 to `main` now?
