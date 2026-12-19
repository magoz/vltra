<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# PROJECT KNOWLEDGE BASE

**Production:** the Effect UI client and Node server with embedded Rune (`rune/README.md`).
Build `pnpm rune:build` before `pnpm build:app`. OpenCode 2.6 uses JSON pairing. Vltra owns the
HttpOnly chat cookie (`src/server/chat-pairing.ts`); only same-origin API requests use it as
Basic auth (`chat-credentials.ts`, `opencode-proxy.ts`). The Next app's `app/*.tsx` chat, tab cleanup
and proxy notes below describe the legacy app only. Test only with an isolated server.

## OVERVIEW

Vltra is one view of every OpenCode session on one host, built around attention: which need me
(blocked on a permission/form, or finished and not yet handled), which are working (and which of
those look stuck), grouped project → worktree. It is an OpenCode **API client** (never a server
plugin), stateless (OpenCode owns all state; Vltra's only state is its handled marker,
`metadata.vltra.handled`, stored on the OpenCode session, plus files of its own: Web Push
keys and subscribed devices, the user's settings (shortcuts, snooze wake time) and the host
panel's last hour and day; never session state), private and single-user (no auth, no database: a
private network is the boundary). `DESIGN.md` is the settled spec. Stack: Next.js 16 App
Router, React 19, Effect 4, shadcn/ui (Base UI), Tailwind v4.

## WHERE TO LOOK

| Task                             | Location                                                              | Notes                                                        |
| -------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------ |
| Session states / priority        | `src/domain/SessionState.ts`, `VltraModel.ts`                         | blocked > working > finished > handled; stuck, order         |
| Wire shapes (API, SSE)           | `src/domain/Vltra.ts`                                                 | Effect Schema; the ocb plugin decodes the same types         |
| Snapshot rows / grouping         | `src/lib/data/vltra/snapshot.ts`, `links.ts`                          | Roll-up, projects → worktrees → rows, deep links             |
| Watcher, resync, backoff         | `src/lib/data/vltra/watcher.ts`, `store.ts`                           | Also interrupt reasons; `LONG_LIVED_WATCHER.md`              |
| Waits (scripts, `until` watches) | `snapshot.ts` (`waitsAndServices`), `SessionState.ts` (`waitingOn`)   | `until` contract: `mapping.ts`; DESIGN.md "Waits"            |
| Scripts vs services (ports)      | `src/lib/data/vltra/shell-ports.ts`, `src/lib/services/processes/`    | Ports a shell's tree listens on; test runners stay scripts   |
| Action Effects + inputs          | `src/lib/data/vltra/actions.ts`                                       | Handled, reopen, viewed (asks: in OpenCode's chat)           |
| Rollout script                   | `scripts/import-handled.ts`                                           | `pnpm vltra:import-handled`, one-off, never auto-run         |
| OpenCode client                  | `src/lib/services/opencode/`                                          | See `patterns/OPENCODE_SURFACE.md`                           |
| Chat proxy, chat keys            | `proxy.ts`, `app/opencode-proxy.ts`, `app/chat-keys.ts`               | Same-origin OpenCode iframe; Vltra's keys inside it          |
| Chat tab strip cleanup           | `app/chat-tabs.ts`                                                    | Done sessions leave OpenCode's tabs (its own event)          |
| Runtime (one per process)        | `src/lib/runtime/vltra-runtime.ts`                                    | `ManagedRuntime` on `globalThis`; `runVltra`                 |
| Watcher start                    | `instrumentation.ts`                                                  | Node runtime only; skipped during `next build`               |
| Shutdown (SIGTERM deadline)      | `src/lib/runtime/shutdown.ts`                                         | Saves host history; exits 3 s after; `LONG_LIVED_WATCHER.md` |
| Page / API routes / actions      | `app/`                                                                | `(vltra)/` one page, `api/vltra`, `*-action.ts`              |
| Plugin mutation routes (JSON)    | `app/api/vltra/mutations.ts`, `json-request.ts`                       | handled, reopen, launches, dismiss, checkouts/open           |
| Dashboard UI                     | `app/vltra-shell.tsx` and siblings                                    | Layout's live tree (`vltra-live.tsx`); see below             |
| Phone UI (below `lg`)            | `app/use-phone-layout.tsx`, `agents-phone.tsx`, `chat-bar.tsx`        | One tree per layout; sheets in `components/ui/sheet.tsx`     |
| Android back (close overlays)    | `components/ui/use-close-on-back.ts`                                  | `CloseWatcher`; fake in `app/testing/close-watcher.ts`       |
| Launcher UI                      | `app/launcher-dialog.tsx`, `launcher-phone.tsx`                       | Palette / phone screen; actions in `launcher-actions.ts`     |
| Agents / Projects                | `app/agents-tab.tsx`, `agents-sections.tsx`, `projects-tab.tsx`       | Rows: `agent-card.tsx`, `session-row.tsx`                    |
| Projects list / page / clean up  | `app/project-list.tsx`, `project-page.tsx`, `project-cleanup.tsx`     | List rows, the page's sections, the retire-many confirm      |
| Agents / Projects projections    | `src/domain/Board.ts`, `ProjectsView.ts`                              | Pure: live rows, needs-me list, sections, project pages      |
| Run summaries (plugin page)      | `src/lib/data/vltra/session-detail.ts`                                | Latest answer + diff totals, cached by `idle`                |
| Stats tab (data)                 | `src/lib/data/vltra/stats.ts`, `StatsPeriod.ts`, `StatsView.ts`       | OpenCode `session.stats` per bucket, summed; projections     |
| Stats tab (GitHub merged PRs)    | `src/lib/data/vltra/github-stats.ts`, `src/lib/services/github/`      | `gh api graphql` search; settled part cached                 |
| Stats tab (UI)                   | `app/stats-page.tsx`, `stats-charts.tsx`, `use-stats.ts`              | Recharts (lazy), `components/ui/chart.tsx`                   |
| Stats frames, heatmaps, skeleton | `app/stats-card.tsx`, `stats-heatmaps.tsx`, `stats-skeleton.tsx`      | No Recharts: the skeleton shows while the tab loads          |
| Notifications (what, when)       | `src/lib/data/vltra/notify.ts`, `notifier.ts`                         | Pure snapshot diff + grace recheck; forked in runtime        |
| Web Push (keys, devices, send)   | `src/lib/services/push/`, `src/lib/data/vltra/push.ts`                | `push.json` (0600), `web-push`; fake in `testing/`           |
| Settings tab, service worker     | `app/settings-page.tsx`, `use-push.ts`, `public/sw.js`                | Turn on/off, test, devices; DESIGN.md "Notifications"        |
| Settings file (every device)     | `src/lib/services/settings/`, `app/use-settings.tsx`                  | `settings.json` (0600): shortcuts, wake time                 |
| Shortcuts (keymap)               | `src/domain/Keymap.ts`, `app/shortcut-settings.tsx`                   | Actions, defaults, rebind + swap; `use-keys.ts` reads it     |
| Launcher list / open / retire    | `src/lib/data/vltra/launcher.ts`, `Checkouts.ts`                      | Pure projection + guards; `GET /api/vltra/launcher`          |
| Launches (worktree + session)    | `src/lib/data/vltra/launches.ts`, `src/lib/services/watcher/`         | Registry in store; Watcher runs them (backend), see below    |
| Branch names / palette rows      | `src/domain/Branch.ts`, `Palette.ts`                                  | `--` encoding, suggestion check, fallback, fuzzy             |
| Repos on the host (git, gh)      | `src/lib/services/repos/`                                             | Roots scan, worktrees + marker owner, cached PR status       |
| Retiring Pi worktrees            | `src/lib/services/worktrees/`                                         | `worktree-manage --unmarked` plan + retire; fake in tests    |
| Retired checkouts' test DBs      | `src/lib/data/vltra/test-databases.ts`, `src/lib/services/docker/`    | Containers + volumes by label; `docker` CLI; fake in tests   |
| Branch clean-up (leftovers)      | `src/lib/data/vltra/branch-cleanup.ts`, `Repos.branches`              | On GitHub vs only here; deletes checked on the server        |
| Subscription usage (header)      | `src/lib/services/usage/`, `src/lib/data/vltra/usage.ts`              | Reads `usage`'s `/api/usage`; one pool per provider          |
| Host load (header, phone meter)  | `src/lib/services/host*/`, `src/lib/data/vltra/host*.ts`              | Sampler, who, ranges; `host-panel.tsx`; `/host`, `/usage`    |
| Effect UI client (the port)      | `src/app/` (`App.ts`, `routes.ts`, `main.ts`), `vite.config.ts`       | Replaces the Next app; plans/effect-ui-port.md, see below    |
| Live vltra (client)              | `src/app/queries/FollowVltra.ts`, `src/domain/LiveFeed.ts`            | Stream query over `/api/vltra/events`; reconnect, backoff    |
| Browser RPCs (`/api/rpc`)        | `src/domain/SessionRpcs.ts`, `src/server/rpc/`, `src/app/rpc/`        | Same origin + JSON; handlers `*-rpc-handlers.server.ts`      |
| Agents tab (client)              | `src/app/shell/Shell.ts`, `src/app/agents/`, `src/app/sessions/`      | Overrides, toasts, keys; chat mount `sessions/RunePane.ts`   |
| Launcher (client)                | `src/app/components/LauncherDialog.ts`, `src/app/launches/`           | Shell-owned; `LaunchRpcs`; `followLaunch` opens when ready   |
| Projects tab (client)            | `src/app/projects/`, `src/domain/ProjectRpcs.ts`, `ProjectActions.ts` | Shell fragments; state in the shell's Model; `Projects.ts`   |
| Phone launcher (client)          | `src/app/components/LauncherPhone.ts`                                 | Views `LauncherDialog` draws when `phone`; its state there   |
| Settings (client)                | `src/app/settings/`, `src/app/push/`                                  | `SettingsRpcs`, `PushRpcs`; `BrowserPush`, lazy page         |
| Stats tab (client)               | `src/app/stats/` (`StatsTab.ts`, `StatsPage.ts`, `ChartGeometry.ts`)  | Lazy page; SVG charts; reads `StatsReads`; shell's sample    |
| Phone layout (client)            | `src/app/agents/AgentsPhone.ts`, `components/UsageMeters.ts`          | `phoneQuery`, `kit/Sheet.ts`, `kit/Swipe.ts`, `ChatBar`      |
| Usage line, host load (client)   | `src/app/components/UsageLine.ts`, `HostLoad.ts`, `HostPanel.ts`      | The shell's queries `GetUsage`, `GetHost`, `GetHostUsage`    |
| Merges (data)                    | `src/lib/data/vltra/merges.ts`, `src/lib/services/merge-queue/`       | `merge-queue`'s `/api/status`, one adapter (`mergesOf`)      |
| Merges (client)                  | `src/app/components/MergesIndicator.ts`, `MergesPanel.ts`             | `src/domain/Merges.ts`, `MergesView.ts`; DESIGN.md "Merges"  |
| Node server, client files        | `src/server/server.ts`, `client-files.ts`, `opencode-paths.ts`        | API, OpenCode proxy, `dist/client` (`/_app/*` immutable)     |
| Test doubles                     | `src/lib/**/testing/`                                                 | Fake OpenCode / Repos layers, throwaway `opencode serve`     |
| Conventions                      | `patterns/`                                                           | Effect, TypeScript, testing, long-lived watcher, OpenCode    |

## CONVENTIONS

- Layout as o-o's (`plans/effect-ui-port.md`): the wire contract and the pure projections both
  sides use in `src/domain/` (PascalCase files importing only `effect` and each other, relatively
  with `.ts`; their tests may use `src/lib/` fixtures), data and services in `src/lib/`,
  server-only code in `src/server/`; the Next app (`app/`, `components/`, `proxy.ts`,
  `instrumentation.ts`) stays at the root until the Effect UI client replaces it. `@/` is `src/`,
  then the root (`tsconfig.json` paths), so the Next app's `@/app/…` and `@/components/…` keep
  resolving. Named exports (Next default files excepted); kebab-case files outside `src/domain/`;
  no barrels; strict TS (no `any`, no casts).
- Data layer (`src/lib/data/**`) exports Effects and pure functions; only boundaries run them
  (`runVltra` in routes, actions, the page; the runtime in `instrumentation.ts`).
- Parse unknown input at boundaries with Effect Schema; `Schema.TaggedError` for shared errors.
- Everything OpenCode-shaped stops in `src/lib/services/opencode/mapping.ts`; the rest of Vltra sees
  only its own domain types.
- Browser mutations are server actions (`app/*-action.ts`) with typed inputs, a same-origin
  check (`app/same-origin.ts`), and `VltraActionResult` tagged results. No API routes for them.
- The terminal plugin's mutations are JSON `POST` routes (DESIGN.md "Vltra API"):
  `sessions/:id/handled`, `sessions/:id/reopen`, `launches`, `launches/:id/dismiss`,
  `checkouts/open` under `/api/vltra`. Handlers live in `app/api/vltra/mutations.ts` (route files
  only run them, so tests drive them with fake layers): `readJsonRequest` (same-origin, then JSON
  only, else 415; shared with `launcher/branch`), the actions' Effects and input Schemas, and
  `toMutationResponse` (`200` + result, else `{ error }` with `failureMessage` from
  `vltra-action-result.ts` and `failureStatus`: 400 / 403 / 404 / 409 / 502 / 503). Result
  schemas are in `src/domain/Vltra.ts`.
- Cache Components: prerendered shell, request-time data behind the smallest `<Suspense>` with
  `await connection()`. Never export `dynamic`/`revalidate`/`fetchCache`/`dynamicParams`.
- Never call `Service.ensure` (it can spawn a server); the host's service manager owns OpenCode.
- The Effect UI client (`src/app/`, plans/effect-ui-port.md) follows o-o's client conventions
  (`node_modules/.ref/o-o/src/app/AGENTS.md`): PascalCase files, relative `.ts` imports plus
  `#domain/*`, `#queries/*`, `#components/*`; past-tense messages; `<Name>NoDeps` + `<Name>` with
  `Component.provide`; kit pieces with `cn` (`src/app/kit/ClassNames.ts`). It never imports
  `src/lib/**`, `src/server/**`, `*.server.*`, Node's platform, the OpenCode client or
  `web-push` (`platform/vite/client-boundary.ts` fails the build, an oxlint override the editor).
  Its hashed files live under `/_app/` (OpenCode owns `/assets/`). Tests are Story / Scene / Play
  in Vitest's `app` project (Node); the Next app stays until the cutover.
- The client's writes are Effect RPCs (o-o's `patterns/EFFECT_RPCS.md`), not server actions: one
  `RpcGroup` per feature in `src/domain/<Feature>Rpcs.ts` (payloads, success, a `Schema.TaggedError`
  refusal), handlers in `src/server/<feature>/<feature>-rpc-handlers.server.ts` running the server
  actions' Effects through `rpcCall` (`src/server/rpc/rpc-call.ts`: refusals carry
  `failureMessage`'s words, defects answer a bare `Internal error`), the group added to `VltraRpcs`
  in `src/server/rpc/rpc-routes.ts` (`POST /api/rpc`: same origin, else 403; JSON, else 415). The
  client calls them through a feature service (`src/app/sessions/services/Sessions.ts`:
  `layerRpc` over `AppRpcClient`, a memory fake in `testing/`) that Commands capture; the shell
  provides `Sessions` (`shellLayer`), so its children and tests share one.
- The Effect UI shell (`src/app/shell/Shell.ts`) owns what the tabs share: the route, the clock,
  the optimistic overrides (`withOverrides`) with their toasts (`ShowToast` / `CloseToast` through
  ui-kit's `Toaster`, Undo through `ToastActions`), the open session (pushed from a tab with none
  open, else replaced; `Escape` goes back when it pushed) and Agents' keys (`keyMessage`). Its
  `update` helpers build a `Plan` (Model + Commands) applied once (`applied`). Writes go through
  `WriteSession` (queued per session, so an Undo runs after the write it undoes). Icons are lucide's
  paths drawn inline (`src/app/kit/Icon.ts`), button classes the Next app's (`buttonClass`).
- The client's keys (`src/app/shell/ShellKeys.ts`, pure, the user's keymap): a capture document
  listener for the leader (`leaderAt` in the Model, compared with the keys' `timeStamp`) and the
  installed app's chords, a bubble one for the rest. The chat frame's mount
  (`src/app/sessions/RunePane.ts`) replays the chat's keys on Vltra's document
  (`ChatKeys.ts`) and holds the focus of a session opened from the keyboard (`KeyboardFocus.ts`,
  module state, `trackInput` from `main.ts`); the shell acts in the chat through `OpenChat`. The
  shell loads lazily (`src/app/Pages.ts`, with the dialogs): `App.ts` never imports it. A deploy is
  noticed by `index.html`'s `vltra-build` (the client build writes it) against
  `/api/vltra/version`, read from `dist/BUILD_ID` on each ask. The header's usage line and host
  load are the shell's queries (`GetUsage` every minute, `GetHost` every 10 s, `GetHostUsage` only
  while the host panel is open, its args carrying the open count so a close drops the answer); the
  graph's range is `vltra.host.range` (`shell/HostRangeStore.ts`, read in `appProps`). Kit
  tooltips draw their popup's content only while open (as Base UI unmounted it). The phone
  (below `lg`, `src/app/page/PhoneLayout.ts`) is one tree: `appProps` measures `phoneQuery`
  before the first paint, the shell follows it (`phone` in its Model) and draws `AgentsPhone`,
  `BottomTabs`, the connection line, `SessionPanel`'s `ChatBar` and the sheets (`kit/Sheet.ts`
  over ui-kit's `Drawer`, Android's back through its `CloseWatcher`). Swipes are one
  `TrackSwipes` mount on the shell's root over rows marked with `swipeRowAttrs`; a Scene of the
  shell acknowledges it (`expectMount(TrackSwipes({}))`). The launcher is the shell's
  (`RequestedLauncher { request }`; `LauncherDialog` lazy, its Commands in
  `launches/Launcher.ts`); its list (`GetLauncherList`) persists through the shell's
  `QueryPersistence` and is read again on open and after a launch (`ReloadLauncherList`). On the
  phone the same dialog draws `components/LauncherPhone.ts`'s screens; Android's back is the kit
  `Dialog`'s `close-watcher` request (the form returns to the list). Settings
  (`settings/SettingsPage.ts`, lazy) shares the shell's `GetSettings` entry: `SaveSettings` is an
  optimistic patch of it (the shell's keys follow at once, a failure puts it back); its toasts go
  through the shell (`Toasted` → `RequestedToast`); while it records a shortcut the shell's key
  listeners stand down (`recordingKey`). Its Commands live in `settings/Settings.ts`, which the
  shell provides; push is `BrowserPush` (`makeBrowserPush`: Turn on asks for permission
  synchronously as its Command starts, inside the click). Stats (`stats/StatsTab.ts` in the
  shell, `StatsPage.ts` lazy in its own chunk, the shell's fallback its skeleton) reads the Stats
  routes over HTTP (`StatsReads`, which the shell provides; `StatsQueries.ts`), draws the live
  vltra the shell sampled (`statsSample`, taken on entering, on a range or filter change and on
  each read's answer, so live events redraw no chart) and its charts in SVG at the measured width
  with Recharts' geometry (`ChartGeometry.ts`, pure and tested); the project filter is the
  shell's, in its `filter` slot.
- Code style: no semicolons, single quotes, no trailing commas, 100 columns (oxfmt).
  `DESIGN.md` is excluded from formatting.

## DASHBOARD

- One page (`app/(vltra)/page.tsx` → `current-tab.tsx`) with four tabs in `?view=`: **Agents**
  (plain `/`, `agents-tab.tsx`; Focus and the board merged into it, so the old `?view=agents` and
  `?view=board` links still open it), **Projects** (`?view=projects`, `projects-tab.tsx`; the old `/projects` redirects in
  `next.config.ts`), **Stats** (`?view=stats`, `stats-page.tsx`, loaded with `next/dynamic`) and **Settings** (`?view=settings`, `settings-page.tsx`). Keep it one route: Cache Components keeps up to three visited routes mounted
  in hidden `<Activity>` boundaries (`MAX_BF_CACHE_ENTRIES` in Next's `bfcache-state-manager`), so
  a second route kept a hidden copy of the other page alive (with its own OpenCode iframe) and
  restored its stale state on return. The page is static; the layout's `<Suspense>` holds the live
  client tree (`vltra-live.tsx`: `await connection()`, the watcher's snapshot, then
  `VltraDashboard`), and its fallback, the skeleton (`vltra-dashboard-skeleton.tsx`, Agents' frame
  for every tab, since the prerender cannot see `?view=`), is the prerendered shell. The live tree
  holds the one `GET /api/vltra/events` stream (`use-vltra-live.ts`: reload the snapshot after
  every `initial` event, apply other changes in place, reconnect with backoff and on visibility),
  the clock and Handled's undo state.
- `VltraDashboard` wires server actions, the clock and the URL (`use-vltra-nav.ts`: the tab and
  the filter, Stats' range; `use-selected-session.ts`: `?session=`; `src/domain/VltraHref.ts` builds every
  URL) around `VltraShell` (`vltra-shell.tsx`): the tabs `Agents | Projects | Stats | Settings`
  (`vltra-header.tsx`; on the phone Settings is a drawn gear, lucide's), in
  the desktop header (the `vltra` wordmark first, `components/brand/logo.tsx`, as the title, in
  ink; then the tabs; the count line `N need you · N working (N waiting, N subagents) · N stuck`, centred, every part only when any (empty with nothing going on; `subagents`: running now, any depth; the header's one part that gives way: an ellipsis past its room, the whole line in its title, `countLineText`); on the right the usage
  line, a hairline, the host's load and, only when not live, the connection (`HeaderConnection`:
  nothing while live; after the same 3s grace as the phone, `reconnecting…` muted, or
  `OpenCode unreachable` in red once attempts fail, `linkStatus`'s `failed`); no New or `?`
  buttons: the launcher is `c` / `⌘K` and Agents' `+ New session`, the keys `?` / `⌘/`) or the phone's bottom tab bar (`BottomTabs`, 56px plus the
  safe area, which `main`'s bottom padding matches: 13px labels, the tab showing semibold in ink
  under a 2px rule, Agents followed by the needs-you count in green (unfiltered, like the count
  line; `aria-hidden`, so the tab stays named Agents), the gear, then `+` in green behind a
  hairline; no header there, only
  `ConnectionLine`: a slim `reconnecting…` line on top once a reconnect lasts 3s (muted; red when
  OpenCode is unreachable), the wait starting over when the page shows again), and each tab shows the open session itself (Agents' pane,
  Projects' and Stats' split). Every tab reads `useVltra()` (`vltra-context.tsx`: live vltra with
  overrides, clock, selection, nav). Tab links are `nav-link.tsx` (plain links; a plain click goes through
  `nav.show`).
- Phone or desktop (`use-phone-layout.tsx`, `usePhoneLayout`: `(max-width: 1023.98px)`, Tailwind's
  `lg`): the phone's Agents home, chat bar and sheets are their own components, so the client
  renders one tree, not both behind `lg:hidden` (jsdom applies no media queries, so both would
  mount, rows and listeners twice). `vltra-live.tsx` seeds it with the request's guess
  (`phone-request.ts`: `Sec-CH-UA-Mobile: ?1`, else `Mobi` in the user agent), so a phone's first
  paint and hydration already have the phone layout; the media query takes over after. Without
  `matchMedia` (jsdom, unless a test stubs it: `app/testing/phone.ts`, `stubPhone`) it is the
  desktop. Small differences stay CSS (`max-lg:` / `lg:`), and the desktop tree keeps its own
  `max-lg:` fallbacks.
- Merges (DESIGN.md "Merges"): the box's merges and test runs as one reading, never a tab, and one
  list in its popover. On the desktop header's right between the usage line and the host's load, a
  hairline on each side (beside it the usage line leaves under 91rem, not 84rem), `Merges 3·2`
  (`MergesReading.ts`, the one place its form lives) in `MergesIndicator`: a kit `Popover`,
  non-modal, opened by a press with the focus inside, by the mouse resting (`openOnHover`) or by the
  keyboard's focus arriving (the focus given back on close does not reopen it); its
  popup and header `HostLoad`'s classes; its body `MergesPanel`, a sibling of `HostPanel` built
  from its exported pieces (`TitleRow`, `StackBar`, `Legend`, `ColumnHeads`, `columns`,
  `figureCell`, `sectionLabel`, `sectionRule`, `panelLinkClass`); open state its own. On the phone
  a column of `UsageMeters` between the quotas and the CPU (`MergesMeter`; a tap opens
  `MergesSheet`, the shell's `meterSheet: 'merges'`). Session, merge and PR links are never
  underlined (the host panel's session titles, the Merges popover's items, `PrBadge`'s PR and issue
  links): a hover inks muted text. The words are `MergesView.ts`'s, pure. The shell's query
  `GetMerges` reads `GET /api/vltra/merges` every 15 s while the page shows. While `merge-queue` is
  down (the route's `503`, `MergeQueueUnreachable`) and no read has answered, the reading is
  `Merges` alone, muted, named `Merges: merge-queue unreachable` (`MergesRead`); while Vltra's own
  server is (`VltraDisconnected`), nothing. A failed read keeps the last (dimmed after a minute).
  Server: `loadMerges` (`src/lib/data/vltra/merges.ts`) over `MergeQueue`
  (`src/lib/services/merge-queue/`: `GET /api/status`, the part Vltra reads copied in `wire.ts`,
  tolerant: word fields any string, each entry and item read on its own (`readStatus`, the
  unreadable left out and counted); it logs going down and coming back, not every read;
  fake `makeFakeMergeQueue`, `liveStatus` a capture from the box, `contractStatus` with
  merge-queue's own `queue.contract.json`); Vltra reads no minter file and asks GitHub nothing
  for it. `fromQueue` lists `queue` in its order, then the merges of `queues` it does not hold;
  `mergesOf` picks it. merge-queue's tests decode `/api/status` with a copy of `wire.ts`: after a
  change to it, tell merge-queue's owner to copy it again. A run's workflow `stages` and an entry's
  `history` (both optional) draw the stage squares (`stageLegend`) and the hover note
  (`historyNote`).
- Usage line (desktop header, right side, `UsageLine`; under 84rem it leaves, so the centred count line keeps room): the subscription quotas from the `usage` dashboard
  ([magoz/usage](https://github.com/magoz/usage), `GET /api/usage` on loopback; `src/lib/services/usage/`, projected by `usage.ts` into
  `GET /api/vltra/usage`, polled by `use-usage.ts` every minute while the page shows):
  `Claude 106% 2d · Codex 184% 4d · Go 32% 5d`, each the % left of the longest window
  (weekly, Go's monthly, as `usage` shows it; model-scoped weekly limits excluded; a pool's accounts summed, 100% each), red at 10% of the pool or less,
  then the time to that window's first reset; hovering a pool shows its accounts' windows as `usage`-style bars (`UsagePoolDetail`, in `components/ui/tooltip.tsx`), the accounts by their headline (weekly) reset, soonest first, the account the proxy routes to marked `active` (first on a tie) (`usage`'s `routing`, from the proxy's sticky-fill-first pins; none when unknown). An account whose login expired (`usage`'s `login: "logged-out"`) counts in no figure: the line adds a red `(1 logged out)` and the details list it last, marked `logged out`, its last reading dimmed. Hidden until it loads; a failed load keeps the last. The shell polls once
  and shares it (`UsageContext`, `useUsageSummary`). On the phone it sits on Agents under the
  state (`usage-meters.tsx`, `UsageMeters`): one bordered box, a column per pool (tracked
  uppercase name, `161%` and `2d`, ten square cells filled by `left / capacity`, whole cells only,
  red when low); a tap opens a bottom sheet, `Usage left`: per pool the total (`/ 400%` with more
  than one account), the account count (or the one's name) and first reset, twenty cells, then a
  row per account window (the email's local part, window, ten cells, %, reset; 10% or less red;
  logged-out accounts last, dimmed, and named in red under them). Formatting is shared with the
  desktop in `src/domain/UsageView.ts` (`percentText`, `isLow`, `filledCells`, `usageAccounts`); the cells
  are `meter-cells.tsx` (`Cells`, `labelClass`).
- Host load (desktop header, after the usage line and a hairline, `HostLoad` in `host-load.tsx`;
  kept under 84rem, where two short figures still fit beside the count line): the machine
  Vltra, OpenCode and the agents share (`src/lib/services/host/`, `Host`: Linux `/proc`, the cgroup v2
  tree and `statfs` of the first launcher root; pure parsers in `proc.ts`; `makeFakeHost` in
  `testing/`), projected by `host.ts` into `GET /api/vltra/host` (`503` off Linux: nothing shows),
  polled by `use-host.ts` every 10 s while the page shows and shared (`HostContext`,
  `useHostSummary`). The line reads `CPU 41% · RAM 38%`: CPU is the 1-minute load over the cores,
  red once it reaches them (`cpuOverloaded`); the memory figure is RAM in use, or swap in red while
  what the owner uses stalls on memory (`memoryStalled`: OpenCode's or Vltra's cgroup PSI memory
  `some` avg60 ≥ 5%, `memoryStallLimit` in `src/domain/HostLimits.ts`; RAM in red without
  swap; without their cgroups, the system-wide PSI). Red never means only that the machine
  stalls: one hungry job can stall it alone.
  **Who uses it** (DESIGN.md "Host"): the dotfiles pnpm shim runs every pnpm command in a
  `systemd-run --user --scope` of its own (`app.slice/run-*.scope`), so a leaf cgroup is one
  command. The **sampler** (`host-sampler.ts`, `HostSampler`, forked in the runtime from boot like
  the notifier; at once, 1 s later, then every 10 s) reads `Host.scopes`: each leaf cgroup under
  `user.slice` / `system.slice` (6 levels, 1024 at most, 256 pids each): `cpu.stat` `usage_usec`,
  `memory.current`, `memory.swap.current`, `memory.pressure`, `cgroup.procs`; its oldest process
  with a readable `cmdline` stands for it (argv, folder: a hidden `cwd` takes its nearest
  ancestor's, never past `systemd`; start → age; the session that ran it, `OPENCODE_SESSION_ID`
  from its or its nearest ancestor's `environ`, nothing else of it kept: `parseSessionId`), its
  processes' names and Chrome count (`browserCount`). OpenCode's (and Vltra's) cgroup is split
  (`splitScope`, `agentTrees`): commands an agent runs in OpenCode's shell tool without pnpm
  (`zsh -c /tmp/loop.sh`) live in `opencode.service`, so each tree under a shell child of `opencode
serve` (or an orphan whose parent is outside the cgroup, when an agent's session is in its environment;
  OpenCode's browser's helpers stay OpenCode's) is a scope of its own
  (`<cgroup>#<root pid>`, `within: 'opencode'`; trees of wrappers only, a shell waiting on a pnpm
  scope, stay OpenCode's): command from its oldest non-wrapper (`bash loop.sh`), folder and session
  up its ancestors, CPU from per-process `stat` tick deltas (accumulated per part, so the counter
  only grows), memory from `status`; the service keeps the rest. With no session known it is its
  own group, `OpenCode shell · /tmp` (`HostGroup.label`), never Services. Synchronous reads on purpose (~15–25 ms a sample on Box against 120+ through
  the promise API), pids and representatives remembered between samples. `scopeCores`: the CPU
  delta over the interval (a cgroup new since then counts from zero; the machine's from the root
  `cpu.stat`); Docker containers (`docker-<id>.scope`) labelled through `Docker.labelled`
  (`o-o.test-pg`, `yolk.test-pg`, `alchemy.runtime`; asked when an unseen container appears, at
  most once a minute; unreachable: unlabelled). It keeps the latest sample and a `HistorySeries`:
  the last hour (360 compact `HistoryPoint`s: cores, load, memory, OpenCode's stall, the top three
  commands, cores to two decimals) and the last day (1440 `MinutePoint`s: the minute's average
  cores and memory, its largest stall, `overloaded` when its average load reached the cores, its
  top command by summed cores; nothing more), each minute rolled up (`rollMinutes`, `minuteOf`)
  by the first sample of the next. Saved to `host-history.json` (`HostHistoryFile`,
  `src/lib/services/host-history/`, 0600; `makeFakeHostHistoryFile` in `testing/`; compact JSON,
  `{ points, minutes }`, a minute a row `[at, cores, memory, stall, 0|1, command, cores]`: a full
  day ~170 KB, written in ~1–5 ms; a file with `points` only, from before the day, loads with no
  minutes and its hour is rolled up) at most once a minute when it has a new point, at the
  shutdown signal (`flushVltra`, the `flush` hook of `exitOnSignals`: synchronous, as Next's own
  handler can exit before the runtime's dispose ends) and when the runtime stops, loaded at boot
  (`recentSeries`: points of the last hour, minutes of the last day; the minutes Vltra was down
  stay empty; a missing or corrupt file, an empty history), so `pnpm ship` keeps it. `host-usage.ts` (pure): `commandText` (`pnpm <script> <args>` without pnpm's flags,
  `next-server`, `chrome`, `workerd serve`), `kindOf` (services by role or unit — `.service`,
  `session-*.scope` (Herdr) —; containers: test DB by label or postgres, alchemy → test, else
  service; the rest by `kindRules`: model check, test, build, dev server, browser, database,
  other), `scopeFolder` (a hidden folder from a `node_modules` program path or a test DB's label),
  `placeOf` (innermost launcher checkout), `attribute`: the session in its environment (at work
  when it, its root or another session there is), else `sessionIn` (sessions there: a subagent at
  work before its parent, then the latest; none at work: the latest), `hostUsage`: each command under its
  root session's track (a subagent's title on its row), places with no session as their own group,
  OpenCode / Vltra / idle test databases (an active one, ≥ 0.1 core, joins its working session) /
  other services apart, and **leftovers**: over an hour old (`leftoverAfter`) with no session at
  work there; groups and commands heaviest first by cores share + memory share (`weight`); alike
  commands in one place merged (`chrome ×4`). `GET /api/vltra/host/usage?range=10m|30m|1h|24h`
  (`loadHostUsage`: the latest sample, checkouts from `HostSampler.checkouts`, `Repos.list`
  refreshed in the background once a minute old, sessions from the store, and the graph's range as
  `HostUsage.history`; no walk on request; `503` until sampled; no `range` 10 minutes
  (`defaultHostRange`), an unknown one `400`, `hostRangeParam`). The summary carries no history: only the open panel draws it, so the
  header's 10-s poll stays small and a closed panel costs nothing. `HostHistory.ts` (pure):
  `rangeBuckets[range]` (`RangeBars`: count and size; 60 of 10 s, 30 s, a minute; `24h` 48 of
  30 minutes), `byBucket` (the samples in epoch-aligned buckets: averages, `overloaded` when the
  average load reached the cores, the bucket's top command by summed cores), `minutesByBucket`
  (the day's minutes, the current one not rolled up yet included, in clock half-hours: averages,
  `overloaded` / `stalled` when any minute was), `spikes` (≥ a quarter of the cores, a sixth of
  the range apart (10 buckets, the day's 8: 4 hours), two at most), `hostHistory(series, now,
cores, range)` (`count` and `bucket` on the answer). The panel (`host-panel.tsx`, `HostPanel`,
  design "B · By session"), in the header's kit `Popover` (a non-modal dialog named for the host:
  a press opens it with the focus inside, the mouse resting on the line too, `openOnHover`; the
  Effect UI client's `HostLoad`; `useHostUsage`: when it opens, every 10 s while open, dropped on
  close; the pointer can move in to scroll it and follow its links), at most `min(70vh, available height)` tall, a column whose
  middle alone scrolls (thin). One figure, one place: each resource figure lives only in the top
  blocks. Sections (header, CPU, memory, table, graph, cleanup) 16px apart with a hairline halfway
  (`sectionRule`), none inside a block. Pinned on top the hostname (13px semibold) and, muted on
  its right, `up 32 days · disk 72%` (`HostFacts`, `hostFacts`; the disk's figures in its `title`,
  `115 / 160 GB used`; cores and RAM are the blocks' `of 32`, `of 62 GB`); CPU and memory, each a
  title row (`TitleRow`: the label, `CPU`, `MEMORY`, 10px tracked muted; on its right the figure,
  the value in ink, the rest muted: `29 of 32 cores · load 163%`, the load red at the cores,
  `cpuFigure`; `34 of 62 GB · 13 in swap`, RAM + swap in use summed before rounding over RAM, the
  graph's reading, the value red past RAM, the swap note while any, `memoryFigure`), 6px under it
  one stacked bar (kinds largest first in the Stats ink steps, `--chart-1..5`, `barParts`; the
  empty part `bg-muted`; CPU's over the cores, the load past them red; memory's over RAM), 5px
  under it a legend on one line (`Legend`, `legendEntries`, `legendLine`: the first three kinds, a
  swatch in their tone, the kind and its figure, then muted `+2`; every kind in its `title`,
  `legendTitle`; the kinds truncate, never wrap); under memory's, only while OpenCode or Vltra
  stall, `stallNote` in red (`OpenCode waits on memory 7%`; nothing when fine); then, scrolling,
  one table: every row of the middle shares one column template (`columns`: name `minmax(0,1fr)`, then
  fixed cores, GB, age; `Figures`: right-aligned, tabular, no units, a cell blank
  without its figure; a command row's indent stays inside the name cell) under one header row
  (`ColumnHeads`: `CORES`, `RAM` (in GB), `AGE`, 10px tracked muted; sticky at
  the top of the scroll area, a hairline under it once scrolled). GB is RAM + swap (Box's swap is
  zram, in RAM), one decimal under 10 (`gigabytes`: `0.1`, `2.4`, `12`), the exact figure in the
  cell's `title` (`68 MB`). The busy groups (≥ a twentieth of a core, `isIdleGroup`; on hover five,
  then `N more`): the root session's title linked (opens it in Agents; `SessionLink`: never
  underlined, the focus ring for the keyboard) with its cores and GB, under it `o-o · 3 sessions
working · 4 commands (1 small)` across the row (`small`: under a twentieth of a core and a tenth
  of a GB, `isNoticeableCommand`, no row), a row per command (kind tag, command and subagent, the
  branch as a muted suffix that gives way first; cores, GB, age; no per-command memory wait: it
  told nothing the GB did not); a one-command group puts its place and command on its second
  line, its age in the column;
  rows at 1.5 line height, groups 10px apart (no hairlines inside the table);
  `IDLE` (the same 10px tracked muted label), a muted row per idle group (`IdleLine`: `invest pnpm
dev`, `idleText`, linked to its session, its GB); `SERVICES`, its totals in the columns on its
  label row, a muted row per service (`serviceRows`:
  OpenCode, Vltra, `Test databases ×7 · idle, kept warm`, `System services ×30 · Caddy, Tailscale,
Docker…`, cores and GB); pinned at the foot, once `usage` is read,
  the graph (`HistoryGraph`): its label (`LAST 10 MIN`, `LAST 30 MIN`, `LAST HOUR`, `LAST 24
HOURS`, the answer's range) and on its right the picker (`RangePicker`: `10M · 30M · 1H · 24H`,
  the chosen one in ink; `use-host-range.ts`, `useHostRange`: localStorage `vltra.host.range`,
  memory where storage is refused, 10 minutes by default (a first visit) and on the server, a
  stored choice kept; `useHostUsage` asks again at once on a change, keeping the last answer
  meanwhile), then `history.count` bars (64px tall: 60 of 10 s, 30 s or a minute; the day's 48
  half-hours) of cores in use on a 1.3 × cores scale, dashed line at the cores, a bar red when
  that bucket's load reached the cores (`overloaded`: tasks queued), up to two spikes labelled
  (`13:10 models:check, 21 cores`; under a minute to the second, `13:10:30`; the day's
  `14:30 models:check, 21 cores`) in a band above the bars, 12px a label (`spikeRow`), never over
  the bars or the line, each 5px beside a muted hairline (`data-spike-line`) that runs from its bar's centre up to the middle of its label's line, behind the bars (they sit on `z-[1]`) and behind the labels (on the panel's ground, `z-[2]`); no figures (the blocks on top have them): each chart named in a narrow
  left gutter, `CPU`, `RAM` (9.5px tracked muted); the memory row 28px on RAM's scale (a
  dashed line at RAM, swap in use above it; red where OpenCode or Vltra stalled), times (start,
  now; the day's also its middle, `axisMiddle`);
  always the range's axis: with less of it sampled (no saved history) the bars sit right
  with `since 13:40` by the label (no date: the day's too); last, only with leftovers, one
  narrow line (`CleanupLine`): `~5 GB to clean up` (rough: `<1 GB`, else whole GB),
  a muted cell per GB (20 at most), `8 leftovers`, the list in its `title`. Formatting in `src/domain/HostView.ts`. Phone:
  a fourth column in `UsageMeters`, `CPU`, its % and ten cells; while OpenCode or Vltra stall
  (`memoryStalled`) the figure is the swap one in red (`79% swap`; the cells stay the CPU's); a tap
  opens its own sheet (the hostname and `HostFacts`, `HostPanel` with every group, its middle scrolling within
  the sheet's 85dvh; a session link closes it).
- Every move is a history write that Next syncs into `useSearchParams` (no router navigation, no
  fetch, no remount): `nav.show` pushes an entry (Back returns), `setProject` replaces it,
  `openSession` (the launcher) pushes Agents with the session, `openProject` (the phone's Projects
  list) pushes a project's page and `closeProject` goes back when it pushed (else replaces).
  `?project=` is Agents' and Stats' filter and, on Projects, the page it shows. `moveTo` in
  `VltraHref.ts` decides it: given (a project page's Open in Agents, `Enter` on Projects), else
  kept between Agents and Stats only: Projects neither takes the filter nor leaves its page as one
  (a page picked there filtering Agents felt like a trap); Settings has none (`hasFilter`). Stats' range (`?range=` / `?from=&to=`) lives only on Stats. `a` / `p` /
  `t` / `,` pick a tab.
- **Agents** (`agents-tab.tsx`, default; Focus and the kanban board merged, so the chat always
  gets the rest of the page): a sidebar (26rem, hairline right border) and the open session.
  Sidebar, top to bottom: a row with the project filter (`project-filter.tsx` `variant="bare"`: a
  funnel in the select, no label or chip, so it reads as a filter; `?project=`, `other` = the
  global project; `/` opens it on its search; narrows everything below) and `+ New session ⌘K` (the
  launcher; desktop only, the phone has its tab bar's +); **Provisioning** (launches); the
  needs-me list without a heading (`buildAgentsList` in `Board.ts`: blocked, then finished, each
  newest first; blocked rows badged), scrolling on its own; then, docked at the foot
  (`agents-sections.tsx`, `AgentsDock`), **Working** (stuck first, then by latest activity, the age each
  row shows, newest first; rows that only wait have a grey half-filled marker; its header adds
  `N stuck` in red), **Snoozed** (only while
  any; wake time, Snooze, Wake) and **Done** (handled, active in the last 24h, newest first, then
  "N more → Projects"; Reopen). Each is a header (`▸ WORKING … 3`); at most one is open
  (`use-open-section.ts`: localStorage `vltra.agents.section`, memory where storage is refused;
  none at first), its rows under its header, the dock capped at 60% of the sidebar and the open
  rows scrolling within it. Rows (`agent-card.tsx`) are minimal: marker (red for a failed run),
  the project (`boardRow`; the global project's sessions by their directory), the `blocked`
  badge, `✔ Done` and Snooze left of the age (finished; with a mouse only on hover, the project
  name giving way; never on touch: swipe), age, title, then for worktree sessions a line with
  the worktree (`worktreeLabel`: its folder minus the repo's `<name>-` prefix) left and its PR
  plus the issues it closes right, linked (`worktreeAt` in the launcher list; none before it
  loads or for the primary checkout), flags for `retrying (n×, …)` / `quiet Nm` and "folder
  deleted", Reopen (handled, also "folder deleted"). Asks, answers and live activity are left to
  the chat. The rest of the page shows the open session (`?session=`, also one not listed)
  inline: `SessionPanel` (its chat), filling the pane. Nothing open: "Pick a session on the left",
  or "Nothing needs you" when the list is empty. Handling the open session (the row's or the chat
  toolbar's button, `e`, swipe; Agents wraps `useHandled` so all go through it) opens the next one
  in list order (`nextNeedsMe`: the one after it, else the one before), or the empty state.
  Snoozing works the same way (the picker, `snooze-dialog.tsx`, snoozes through Agents' own
  `HandledProvider`, so the next opens); DESIGN.md "Snooze". The sidebar marks the open session
  (tint and left edge); `j`/`k` open the next or previous session through the rows, the docked
  headers and the open section's rows; on a header they leave a cursor (outline) instead, which
  any change of the open session spends (`Cursor.under`), and `Enter` folds it. Phone
  (`agents-phone.tsx`, `AgentsPhone`, instead of the sidebar; one scrolling page): a 48px row
  with the wordmark (14px, ink) and the project filter (`variant="compact"`: 40px, funnel and
  name); the state (`StateBlock`, counts of the filtered sessions, `projectCounts` in `Board.ts`:
  `2 need you` with the count green at 52px, or `Nothing needs you`, then `3 working · 1 waiting
· 2 subagents · 1 stuck` from the count line's own parts, `workingDetail` / `showsWorking` in
  `vltra-header.tsx`, stuck red); the usage meters; Provisioning; `NEEDS YOU` and the needs-me
  sessions as cards (`needs-you-card.tsx`: card ground, border, 4px corners; marker, project,
  `blocked`, age; title at 15px; a finished run's latest answer in two muted lines,
  `use-run-summary.ts`: `GET /api/vltra/sessions/:id/summary?idle=`, cached per run for the
  page's life, nothing while loading or on failure, `excerptText` drops markdown; the worktree
  and PR; then, under a hairline, Done (green, check) and Snooze, half the card each, by the same
  rules as the desktop row's hover buttons; blocked cards have neither; swipe left = Done, right
  = the snooze picker, `useSwipe`); `WORKING`, always shown (marker, one-line title, age; under
  it `project · worktree`, then stuck (red) or what it waits on, services, running subagents);
  when nothing needs you, `NEXT UP` (dashed: the soonest snoozed session, `wakes at 9:00
tomorrow, then N more snoozed.`, `wakeAtText`); then Snoozed (`next: tomorrow 9:00`) and Done
  (`in the last 24 h`) as two tiles, a tap showing that section's rows under them
  (`SectionRows` from `agents-sections.tsx`, the dock's open section, `useOpenSection`). A session
  opens full screen (the pane becomes `fixed inset-0`), its back button returns to the list.
- **Projects** (`projects-tab.tsx`; pure projections in `ProjectsView.ts`): a list of projects
  and the selected one's page. A project is OpenCode's (`sessionProjects` in `Board.ts`, by
  `projectKey`) joined with the launcher's repo or folder (by project id, else directory), plus
  the launcher's repos and folders with no sessions (id: their OpenCode project, else their
  directory); `buildProjectList`: by latest activity (sessions or the launcher's), "Other" last;
  those with no activity for 30 days (`quietWindow`) and nothing needing you or working fold into
  one last row, `N quiet for 30 days · show ›`, opening in place. Rows (`project-list.tsx`): name
  (semibold), age, a muted line (`projectMeta`: `2 need you` green, `2 working`, `2 PRs` open,
  `14 to retire`, each only when any; else `folder · 9 done`, `5 idle worktrees`, `27 done`, `no
sessions yet`); each a link to `?view=projects&project=<id>`. Desktop: the list in a 300px
  column (`Find a project`, fuzzy by name over all, `fuzzyScore`; the selected row card ground and
  green left edge), the page beside it (the first row without `?project=`; a click replaces the
  entry, `setProject`; a quiet project in the URL opens the fold), an open session's chat docked
  on the right (`SessionSplit`). Phone: the list is a screen (wordmark, `Find`, 60px rows), a tap
  pushes the project's page (`openProject`; back and Android's back return, `closeProject`), the
  tab bar stays. The page (`project-page.tsx`): name (20px), `~/dev/repos/o-o · 88 worktrees · 63
done` (`homePath`), `+ New session` (filled green: `useNewSession` in the primary checkout, as
  the launcher's) and `New worktree…` (the launcher's form, repo chosen; repos only), `⋯` (a
  `components/ui/menu.tsx` menu; on the phone a sheet): Open in Agents (filtered), Delete project
  (`DeleteProjectDialog` in `delete-project.tsx`, `deleteProject` in `actions.ts`: disabled while
  `deleteBlocker` says why, "N sessions there are working or blocked" or no sessions; after a
  confirmation OpenCode removes every session Vltra files under the project, `projectKey`,
  subagents and archived ones too, for good; OpenCode has no project delete; files, worktrees and
  branches stay). Then **Now** (`nowRows`: blocked, finished, working stuck first, snoozed;
  `ProjectRow` in `session-row.tsx`: marker, one-line title, age, `place · state`, `placeOf`: the
  worktree's branch, Other's directory; a click opens the chat), `Nothing going on` when empty;
  **Worktrees** (`WorktreeLine`s: the launcher's linked worktrees, plus worktrees only sessions
  name, not the primary) behind four chips with counts, `worktreeStages`: In progress (a root
  session there not handled: working, blocked, finished, snoozed), In review (open PR), Idle,
  Merged (merged or closed); the first with any opens (`defaultStage`), the chosen one kept per
  project for the page's life. Rows: branch, `pi` / `detached`, sessions (`1 needs you` green, `1
working`, `1 snoozed`, else `N done`), the PR (`PrBadge plain`: `#7 open` linked, `#5 merged`,
  `#3 closed` red, `no PR`, `· closes #98`), age, Retire for `retirable` ones (on a branch,
  dotfiles-owned or `pi`, not in progress, nothing busy; else `kept`: busy, detached, no OpenCode
  project, not listed). **Clean up** (`project-cleanup.tsx`, only with merged or closed
  worktrees): `51 merged or closed.`, then only when some cannot go `2 stay: 1 busy, 1 detached.`
  (`keptText`), `Retire 49…` (a dialog; the phone's full-width `Clean up…`, a sheet): the
  candidates (`cleanupCandidates`: merged stage and retirable, Vltra's and Pi's; Pi's marked
  `· pi`) as checkboxes, all ticked, five then `N more`; `Retire N` retires the ticked ones one
  after another (`retireWorktree` with `keepBranch`), then deletes their branches and the ticked
  old branches in one `deleteBranches` call (one fetch), one toast for all (each failure with its
  reason, e.g. worktree-manage refusing a dirty checkout, each branch kept with why), then
  reloads the launcher's list. Old branches (`oldBranches`: the repo's leftover branches whose
  commits GitHub has, `LauncherRepo.branches`) count in it too: `16 merged or closed, 73 old
branches.`, `Clean up 89…` (`Retire N…` with worktrees only), a second checklist `Old branches`
  (name, age, subject), the button `Retire N` / `Delete N` / `Clean up N` (`cleanupVerb`).
  **Only on this machine** (`local-branches.tsx`, under Clean up, only with such branches,
  `localBranches`): `25 branches only on this machine.` and `Delete 25…` (phone: `Delete…`, a
  sheet): each branch ticked with its unique commit count, subject and age, the warning
  `lossWarning`, `Delete N` filled red (`destructiveButton`); it sends each tip
  (`deleteBranches` kind `local`). Both lists use `check-list.tsx` (`CheckList`). **Retire all**
  (`RetireAll` in `project-cleanup.tsx`, under the Idle or In review rows when two or more there
  are retirable; merged ones are Clean up's): `Retire all 5…`, the same confirmation
  (`CleanupBody` with that stage's worktrees, no old branches; `Retire 5 idle worktrees`, each
  `no PR` / `open #7`, `· pi`), branches deleted after only when GitHub has them. **Done**: `63 done · last 1h`, open at first (`hide` folds it), the handled
  sessions newest first with a title search (`matchesTitle`), 20 at a time, Reopen.
- **Stats** (`?view=stats`, `stats-page.tsx`): charts of OpenCode's own data, no Vltra state.
  Range: presets `24h · 7d · 30d · 90d · All` (default 7d, no param; `[` / `]` step) or Custom
  days (`?from=&to=`, `StatsPeriod.ts`); project filter shared with Agents (`?project=`, mapped
  to OpenCode's project id, `other` → `global`). `GET /api/vltra/stats` (`stats.ts`) reads
  `session.stats` per bucket (hours ≤ 48h, days ≤ 92, else weeks from Monday, in the browser's
  zone; tools in detail) and sums them for the totals (tools by name, models by model; active
  days and the streak from the buckets with any step, hours grouped by day, active weeks for
  ranges by the week), never the whole range (OpenCode scans every message in a range and stalls
  meanwhile; no p50, no session counts: they do not add up). The tiles' change compares the
  period before: the same number of whole days before the first day, the 24 hours before from
  the hour; buckets too. Buckets settled 10 min are cached in the runtime for 7 days (`Stats`
  service, 20000 entries, keyed by tool detail too), so a refresh reads only the last one or two;
  all time starts at OpenCode's first message, asked once per process and project (`tools:
none`). Two more reads load apart so the page never waits: `/api/vltra/stats/projects`
  (prompts by project: the three projects with most root sessions active in the range in the
  store's own list, an approximation of prompts, no OpenCode call; then their bars without tools
  and all projects' bars, the unfiltered report's; not read while filtered) and `/hours` (prompts
  per hour without tools, up to 31 days, else `TooLong`). A third, `/github` (`github-stats.ts`,
  the `GitHub` service in `src/lib/services/github/`: `gh api graphql` search `is:pr author:@me
is:merged merged:A..B`, 100 a page, halves past the search's 1000 cap), is the user's merged
  PRs in any repo, the project filter ignored; all time from OpenCode's first message
  (`Stats.firstMessage`); the period before as the report's; the range up to the start of today
  (UTC) cached in the runtime, today read every time; `gh` failing (missing, signed out) leaves a
  muted note in the tile and cards, the rest unaffected. Every route passes the request's `signal` to
  the run (`runStatsResponse`: an aborted read stops) and shares identical queries in flight
  (`shareQueries`: one computation, kept for 30 s, stopped once nobody waits). `use-stats.ts`
  refetches each every 5 minutes while shown and when the page shows again, keeping the last
  value. The page samples the live vltra and clock when a read answers or the range / filter
  changes (`useSampledLive`) and hands them to the memoised `StatsBody`: nothing under it calls
  `useVltra()`, so a live event (about one a second while agents work) redraws no chart. Cards
  past the first row draw their chart once within 600px of the visible part (`StatsCard`'s
  `placeholder`, an `IntersectionObserver` on the scrolling column; at once without one, as in
  jsdom), the skeleton's body until then. Top to bottom: 8 tiles (Done, PRs merged, prompts, steps, tool calls, tokens,
  cache reads, active days (active weeks and a `3w streak` for ranges by the week); Done: sessions done in the range with `N started` under it; PRs merged: repos under it; each with sparkline, its bar's
  date and value on hover, and change, `24×` past doubling), then cards in a grid by the page's width (1 column,
  2 from 56rem, 3 from 80rem; the tools table takes 2 of 3): Done (root sessions marked
  done by project, the same top three projects as prompts, so each keeps one ink, by their latest run's end, the `handled` marker's own time; when Done was pressed is not
  recorded), PRs merged (by repo, its own top three), prompts (by project), the year calendar (sessions done per day from the live vltra, whatever the
  range, `doneByDay` / `yearWeeks`, or with its `merges` toggle PRs merged per day, read for the calendar's own days only once picked; in a card under 36rem the last 26 weeks),
  time of day (weekday × hour heatmap, hour bars; sessions started past 31
  days), time to merge (opened → merged bins, median in the title), steps and steps per prompt, tokens by model and model share, tool calls and failure
  rate, cache hits and run outcomes over time, session length and subagents per session (bins),
  tokens × length (a dot per session, log scales), then the models, tools (calls, failed) and outcomes tables.
  Pure projections in `StatsView.ts`; session-based charts (started, outcomes, lengths,
  subagents, scatter) read the live vltra, rows carrying `tokens` (fresh tokens, no cache reads).
  The skeleton (`stats-skeleton.tsx`, also the lazy chunk's `loading`) draws the same tiles and
  cards (`skeletonCards` in `src/domain/StatsCards.ts`, held to the page's order by a test) at
  their sizes, the heatmaps empty.
  Stacks keep three series and "rest" (more grey shades are hard to tell apart); heatmaps use
  five even ink steps (`inkLevel`) and hover tips (`HeatTips`: cells' `data-tip`). No cost: OpenCode prices subscription models at $0.
- **Launcher** (DESIGN.md "Launcher and worktrees"; `launcher-dialog.tsx`, state in the shell,
  `launcher-context.tsx`): `c` and `⌘K`/`Ctrl+K` on any page (in the chat too;
  OpenCode's palette stays on `⌘P` / `⌘⇧P`, which on a session page is the same dialog as its
  `⌘K`), the phone tab bar's
  **+** (its own screen, below), and a project page's **New worktree…** (new-worktree step, repo preselected). The list
  is `GET /api/vltra/launcher` (`use-launcher-list.ts`: on mount, on open, after a launch or a
  retirement, again while PR lookups are still `unknown`, every 5 minutes; the browser's last list,
  localStorage `vltra.launcher`, shows until then, so an app just opened needs no wait; PR
  lookups cached 5 minutes, an expired one served while it refreshes): repos under
  `VLTRA_LAUNCHER_ROOTS` (plus OpenCode's project folders) with their linked worktrees, owner (the
  dotfiles marker, else `pi`; `detached` for OpenCode's own git-strategy checkouts) and PR state,
  plus roots that are plain folders (no git, no repos in them, e.g. a scratch folder: `Repos.folders`,
  entries of `kind: 'folder'`, marked `folder`, new session only, no `⇧↵`; `newSession` accepts
  them), most recent agent activity first. Type to fuzzy-filter (`Palette.ts`), `↑`/`↓` (`j`/`k` once the
  list has focus) to move. The bar under the list (`ActionBar`) shows the highlighted row's two
  actions as buttons, then `↑ ↓ move · esc close` (hovering does not move the highlight, a
  click/tap does):
  `↵ New session in <repo · branch>` (`newSession`: always a new empty session there, opened in
  Agents; no open-latest, `openCheckout` is the terminal plugin's) and `⇧↵ New worktree in <repo>…`, which
  switches to a task textarea and a branch field filled by `suggestBranch` 600ms after typing stops ("suggested";
  editing it stops the suggestions; `↵` creates, `⇧↵` is a new line in the task; Create before a
  suggestion asks for it at once and launches with it). Create calls `launch` (returns at once), closes
  the palette and toasts; the launch's session opens when it is ready if the user is still on the
  same page and mode and has not opened anything else meanwhile. Both steps' actions are shared
  hooks (`launcher-actions.ts`: `useNewSession`, `useWorktreeForm`). Phone (`launcher-phone.tsx`,
  `LauncherPhone`, chosen by `usePhoneLayout` inside the same dialog, full screen, safe areas
  padded; no keys): a 52px header (back, `New session`), the search (never auto-focused), then a
  60px row per entry in the list's order (name, then `1 needs you` green · `2 working` · age; right a
  40px box: the primary checkout's `branch`, from `git worktree list` (`RepoCheckout.branch`,
  `LauncherRepo.branch`), `folder`, or the worktree count, which unfolds them under it:
  `foldedWorktrees` in `Palette.ts`, working or needing you first, 10 then `N more · show`).
  Rows are radios: a tap selects (card ground, green left edge; the first at the start), the dock
  (`IN repo · branch`, `placeTarget`; `+ New session` filled green, `New worktree…` disabled for a
  folder) acts on it. A query lists `paletteItems` flat, the name's match marked
  (`matchedCharacters`). The New worktree form keeps the task across back (it lives in
  `LauncherPhone`; the list stays mounted, hidden, under it), Enter is a new line, Create sits in
  the dock. Android's back: the form returns to the list, the list closes (below).
- **Android's back** (`useCloseOnBack` in `components/ui/use-close-on-back.ts`): while an overlay
  is open, a `CloseWatcher` (Chrome on Android 120+) takes the system back and closes it instead
  of a history step; where the API is missing, nothing (no fake history entries). Every `Sheet`
  has it (controlled: `open`, `onOpenChange`), and the phone launcher's two steps (each its own
  watcher, since one closes once). The newest watcher gets the back, so a sheet over a chat
  closes first; the chat itself still closes by its history entry. Not on the desktop palette
  (Chrome sends `Escape` to watchers too, and the palette handles it). Tests stub it:
  `stubCloseWatcher` (`app/testing/close-watcher.ts`), `back()`.
- **Launches** (`live.launches`, from the snapshot and `vltra.changed`) show only while they have
  no session of their own (`pendingLaunches` in `Board.ts`): setting up, or failed. Once ready, a
  launch is just its session, listed like any other (working, so in Agents' Working section).
  Rows shaped like `AgentCard` (`pending-launches.tsx`: pulsing dashed marker, repo · branch, a
  ticking clock, the task as title, `provisioning…` / `starting the session…`; failures red with
  what was kept and ×): Agents' **Provisioning** above its list. The registry is in memory. Backends in `launches.ts`
  (`VLTRA_LAUNCHER`): `opencode` (default, in-process; a Vltra restart cuts a running
  `worktree.create`, which OpenCode cancels with its client) and `watcher`: the launches run in a
  **Watcher** daemon (`POST /launches` on its unix socket, watch id `manual`, no guardrails), so a
  Vltra restart (`pnpm ship`) does not cut them. Vltra follows each run (`GET /runs/:id`, every
  second, through Watcher's own restarts) and, at boot, lists and follows the ones still running.
  Watcher down: launching fails with "Watcher is not running" (503). `pnpm dev` against a
  throwaway server never sets `watcher`, so it never launches through a live Watcher.
  Ready ones stay in the registry 10 minutes (the page's auto-open, the plugin) but no longer show
  on the web.
- **Retire** (`retire-worktree.tsx`, a project page's worktree rows): disabled with "N sessions
  there are working or blocked" while busy; a confirmation listing what happens; `retireWorktree`,
  toast. `retireWorktree` (`launcher.ts`, guarded by `retireRefusal`: linked, on a branch, nothing
  busy) goes by owner: dotfiles-owned through OpenCode `worktree.remove` (its plugin runs
  `worktree-manage retire-checkout`); `pi` (no marker) through `Worktrees`
  (`src/lib/services/worktrees/`): `worktree-manage plan-checkout --unmarked` then `retire-checkout
--unmarked --expect-plan <token>` in the primary, argv only, `HERDR_*` dropped, 5 + 15 minute
  bounds, its sanitized last stderr line as the reason (`WorktreeRetireError`, 409). That path
  refuses dirty checkouts and anything Herdr still uses (workspace, pane, agent) and fails closed
  when Herdr cannot answer; it never checks OpenCode sessions, which is `retireRefusal`'s job.
  Detached checkouts are not retired (worktree-manage refuses them). Tests use
  `makeFakeWorktrees`; the service's own tests a fake `worktree-manage` on `PATH`. PR states come from `gh pr list` with GitHub's closing references (`· closes #98`).
  After the worktree goes, its branch goes too when GitHub has its commits (`branchAfterRetire`
  in `branch-cleanup.ts`), else it stays and the toast says why (`retiredText`: `Retired x;
branch kept: 3 commits only on this machine`). Then its test databases go
  (`removeTestDatabases` in `test-databases.ts`): projects keep Docker containers (and named
  volumes) per checkout, labelled with its path: the generic `dev.checkout` (`checkoutLabel`;
  Geoplan Neo, containers and volumes) or o-o's and yolk-sdk's `pnpm test:pg` labels
  `o-o.test-pg` / `yolk.test-pg` (`testDatabaseLabels`, containers, until `test:pg down`), so
  retired worktrees leaked them. Both retire paths go through `worktree-manage`; once it runs
  `provision retire` (which removes `dev.checkout`'s, exact path), this is only a backstop: drop
  the `test:pg` labels once o-o and yolk-sdk label `dev.checkout`, and `removeTestDatabases`
  itself once both have happened. `test:pg` containers whose label is the checkout's path
  (canonical or as asked) or a folder inside it are removed, and `dev.checkout` containers then
  named volumes whose label is exactly the checkout's path (a folder inside it is a nested
  checkout's) (`Docker`, `src/lib/services/docker/`: `docker ps --all --filter label=<key>` /
  `docker volume ls --filter label=<key>` with a JSON-per-line template, not `--format json`,
  whose `Labels` joins values with commas; then `docker rm --force --volumes <ids>`, `docker
volume rm <names>`, volumes untried when containers stay; argv only, 15 s / 60 s bounds, ids
  and names checked). Best effort, never failing the retirement: `TestDatabases` is `removed`
  (`test database and volume removed`), `kept` (an rm failed or timed out; counts its batch) or `unchecked`
  (`test databases not checked: Docker unreachable`), `count` the containers and `volumes` the
  volumes (absent with none); absent with none, or without a `docker` binary. Clean
  up adds them up (`removed 4 test databases and 1 volume`, each reason once). Box's `test-containers-gc` timer (box
  repo) collects what is left. Tests: `makeFakeDocker`; the service's own a fake `docker` on
  `PATH`. The result is `RetiredWorktree`.
- **Branches** (DESIGN.md "Launcher and worktrees" → Branches): a repo's leftover branches are
  its local branches checked out nowhere (`%(worktreepath)`, the primary included) and not the
  default (origin/HEAD's, else `main` / `master`); repos without `refs/remotes/origin/*` (and plain
  folders) have none (`branches` absent). **On GitHub** (`onGitHub` in `src/lib/services/repos/git.ts`):
  an origin branch contains the tip (one `git for-each-ref --merged=<each origin ref> refs/heads`),
  or a PR for that branch name has the tip as head or descends from it (one `gh pr list --state
all --limit 1000 --json headRefName,headRefOid` per repo, cached like PR status, then `git
merge-base --is-ancestor`, answers kept; a PR head never fetched here counts as no). Else only
  here, with `unique` = `git rev-list --count <tip> --not --remotes=origin <default>`; `unknown`
  while PR heads load. `Repos.branches` runs one `for-each-ref` per repo per list and keeps git's
  answers per refs state (`BranchMemo`), git runs bounded by one semaphore (8). Deleting
  (`deleteBranches`, `delete-branches-action.ts`; per branch `BranchOutcome`, refusals are
  outcomes): on-GitHub requests first `git fetch --prune origin` (60 s, no prompt; failing, every
  on-GitHub request is kept), then the branches are read again with GitHub fresh; refused when
  gone, default, checked out, not on GitHub now, or (only-local requests) when the tip differs
  from the one the confirmation showed (`deletionRefusal`); then `git branch -D -- <name>`. Never a
  remote branch. Fakes: `makeFakeRepos` (`setBranches`, `setFetchFailure`, `setDeleteFailure`).
  The ocb plugin ignores `branches` (optional, additive).
- Rows order by `activeAt` (run times), never OpenCode's `time.updated`, which handled-marker
  writes bump.
- The web says **Done** for handled: the outlined `✔ Done` button (`handled-button.tsx`, "Mark done
  (e)"), Agents' Done section, the "Done" toast, "N done · last 2h" in Projects, the `done`
  state label. Code, the stored marker (`metadata.vltra.handled`), the API and the plugin keep
  "handled".
- Handled / Undo / Reopen (`use-handled.tsx`, provided by the shell): applied at once as
  optimistic overrides (until the server's next word on that row, `withOverrides`), Handled
  raises a sonner toast with Undo (= reopen, after the handled write). No "handle all", no drag
  and drop. Phone: the needs-you cards' Done and Snooze; swipe a finished row or card left for Done,
  a card right for the snooze picker (`use-swipe.ts`, `useSwipe`, 80px, the action's label
  revealed under it); desktop rows show no `✔ Done` button on touch. Snooze / Wake go through the
  same flow
  (`snooze`, `unsnooze`: overrides `snoozed` / `awake`, a `Snoozed until …` toast with Undo, which
  wakes it, or after a resnooze restores the earlier snooze; no
  undo key). `SnoozeProvider` (`snooze-dialog.tsx`, in the shell and again
  in Agents) holds the picker: tomorrow, Monday, in a week (`1`–`3`) at the wake time
  (`use-wake-time.ts`, the settings file, Settings; pure date math in `snooze-time.ts`), or a day
  of the calendar (`components/ui/calendar.tsx`, react-day-picker) at a typed time
  (`time-field.tsx`, also Settings'; no native date or time pickers). On the phone the picker is
  a bottom sheet (`SnoozeSheet`, `components/ui/sheet.tsx`): `Snooze until` and the title, the
  presets as 52px rows with the time each resolves to (`presetText`: `Thu 08:00`, `Mon 7 Dec
08:00`), the first green, then `Pick a day and time ›` (the same calendar and time, `PickDay`)
  and Cancel. Snooze shows for finished rows only (rows beside `✔ Done`, the phone's cards and
  chat bar menu, `s` in Agents).
- Keys (`use-keys.ts`, desktop; the defaults below, each changeable in Settings (`Keymap.ts`)):
  every key works on its own when you are not typing; while typing (the chat's composer, a
  field) only `Escape` does, and the rest after the **leader** (`⌘G` / `⌃G`, `Ctrl+G` off the
  Mac). `leader-keys.ts`, `useLeaderKeys` in the shell: a document capture listener takes the
  chord, marks the next key claimed so `useKeys` runs it as if not typing, and a window listener
  swallows it after (never typed); Escape cancels; 1.5 s timeout; no hint popup; the pending key
  is module state, which `forwardChatKeys` reads to hand the chat's next key over. It takes
  Chrome's find next on the page (`⌘⇧G` stays). Ignored with modifiers and in dialogs. In the
  installed app only (`installed-app.ts`: `display-mode: standalone` or
  `window-controls-overlay`, read at each key; never in a tab), `⌘` / `⌃` + a key is the leader
  then the key, typing or not, digits too (no browser tabs there): `isAppChord` in `Keymap.ts`,
  claimed by `useLeaderKeys`, taken from the chat by `forwardChatKeys`; on the Mac `⌃` takes every
  key (macOS's `⌃` text keys in the chat go), `⌘` (`Ctrl` elsewhere) leaves the reserved ones
  (`⌘A`, `⌘P`…); `⌘K`, `⌘/`, the leader keep theirs. A session
  opened from the keyboard keeps the focus in Vltra (`keyboard-focus.ts`, `holdFocusFromKeyboard`
  in the session panel: a plain key within 1 s before, no click or `⌘` / `⌃` chord since (those
  give the caret, e.g. the app's `⌃3`), focus not in the chat; Vltra's
  auto-focus skips it and, as OpenCode focuses its composer on every session change and pulls
  the focus into the same-origin frame, the focus goes back; until a click, `i` or 10 s), so the
  next key stays Vltra's; one opened with a click gets the caret. Shell: `a` / `p` / `t` / `,`
  the tabs (`goAgents`…), `1`–`9` on Agents the Nth entry its
  sidebar shows, as `j`/`k` step (rows, the docked headers, the open section's rows; Agents
  binds it), from another tab the Nth session that needs you (unfiltered, opened in Agents), `c` the launcher (create: Gmail's, Superhuman's, Linear's; also `⌘K` /
  `Ctrl+K`, `isLauncherKey`, its own listener), `?` the tab's keys (also `⌘/`, `isHelpKey`;
  `shortcuts-dialog.tsx`, `keyHints`: the keys, then the others; no button, no hints line), `u` / `d` scroll the open chat's conversation half a page (vim's
  `⌃U` / `⌃D`; `chat-scroll.ts`, `scrollChat`: OpenCode's `session-timeline-scroll` viewport, a
  wheel event first so OpenCode takes it for the user's and stops following a streaming reply),
  `G` to the latest (`scrollChatToEnd`: OpenCode's "Jump to latest" button when shown, clicked
  with `detail: 1` so it does not focus the composer, which also follows the reply again; else
  to the end),
  `i` puts the caret in the chat's composer (`useChatKeys`;
  `chat-composer.ts`, which also focuses it once when a chat loads, on a fine pointer, unless a
  Vltra field or dialog has focus), `e` on Projects and Stats marks the open finished session
  done (`useDoneKey` in `session-panel.tsx`; Agents binds its own), `Escape` closes
  the session (the palette closes itself). `⌘1`–`⌘9`, `⌘D`, `⌘I` are the browser's: no other
  chords (`command-keys.ts`: leader, launcher, shortcuts). Agents: `j`/`k` (`↓`/`↑`) open the
  next or previous session from the open one, through the list, the docked headers (a cursor
  there; `Enter` folds) and the open section's rows; `e` done (the open session; the next
  opens when it needed me), `s` snooze, `/` filter. No key answers asks: they are answered in the chat.
  Projects (desktop): `j`/`k` (`↓`/`↑`, also in its search field) select the next or previous
  project as listed (through the quiet fold when open), `/` focuses `Find a project`, `Enter`
  opens Agents filtered to the selected project.
- The open session lives in the URL (`?session=<id>`, kept across tabs), next to the tab from
  `lg`: Agents' pane, and on Projects and Stats a split (`SessionSplit` in `session-panel.tsx`: the
  chat docks on the right, `min(52rem, 42vw)`, and the tab narrows beside it, still clickable);
  full screen below `lg`, so the phone's back button closes it (closing goes back only when Vltra
  pushed the entry on this tab).
- The session panel (`session-panel.tsx`, the same on every tab) is the session's chat alone,
  no Summary tab: an iframe of OpenCode's web UI (`row.links.web`), with full app chrome since
  upstream has no embed mode. Vltra serves OpenCode's web UI and API from its own origin
  (`proxy.ts`: OpenCode's root paths, `/api/*` but `/api/vltra/*`, to the loopback service;
  `/sw.js` stays out; `opencode-proxy.ts` gives same-origin requests the target's `Origin` so
  OpenCode honours its cookie; Next buffers every proxied body, silently cut at
  `proxyClientMaxBodySize`, `1gb` in `next.config.ts` for pasted images and files), so the chat
  is same-origin, signed in by OpenCode's pairing cookie. The Node server offers
  `GET /api/vltra/chat/pair` (browser cookie check) and same-origin `POST`
  (redeems a code for the HttpOnly cookie, `src/server/chat-pairing.ts`). `RunePane.ts` checks
  before startup; only a 401 on that check shows `SessionPanel`'s Connect button.
  Same-origin lets Vltra take the
  chat's keys (`useChatFrame` / `forwardChatKeys` in `chat-keys.ts`: a capture listener on the
  frame's window replays each key on Vltra's document unless the chat owns it: typing, its
  overlays, scroll keys, `Enter` on a control; `⌘K`, `⌘/` and the `⌘` chords are always Vltra's,
  `⌘P` OpenCode's, `⌘1`–`⌘9` / `Ctrl+1`–`Ctrl+9` kept from OpenCode's tab strip and left to
  the browser (`isBrowserTabKey`); an `Escape` that would stop the session (in the composer or
  with nothing focused, no overlay of OpenCode's open, not composing: `isStopEscape`; OpenCode's
  `prompt.stop` is `escape,ctrl+g`) never reaches it and leaves the chat instead; other `Escape`s
  go to the chat first and an unused one moves focus to Vltra, where the next closes the session). Every
  session opened leaves a tab in OpenCode's own tab strip (browser localStorage; its server knows
  nothing of tabs), so done sessions leave it (`useCloseDoneTabs` in `chat-tabs.ts`): once the chat
  loads and whenever the done set changes, Vltra sends OpenCode's internal
  `opencode:session-tabs-removed` event into the frame (made in the frame's realm: OpenCode checks
  `instanceof CustomEvent`), all done sessions but the open one; it reads the saved strip back,
  resends while tabs stay, then warns (OpenCode changed). Each browser cleans its own. Its
  slim toolbar has only what Vltra adds: state and title, where it runs (`project · worktree`, then the PR, as on its card; shrinks before the title),
  Reopen (handled), open in the terminal (`ocb://`, fine pointers only) or a new tab, close (its
  `max-lg:` back button, Snooze and `✔ Done` only show if the desktop tree renders narrow). The
  phone has its own bar (`chat-bar.tsx`, `ChatBar`, 60px): a 40px back button, the title (14px,
  semibold) over `<marker> finished 12m · project · worktree · #PR`, `Done` (green, finished
  runs; the next needs-you session opens on Agents) and a 40px `⋯` opening a sheet: Snooze…
  (finished), Reopen (done), Open in a new tab (OpenCode's page), Copy link (the session in
  Vltra), Cancel. Messages, asks, follow-ups and Stop happen in
  the chat. Being same-site, the iframe runs on Vltra's main thread: keep one chat mounted at a
  time (no hidden pages, no pools). The panel is not keyed by session: switching moves that one
  frame inside OpenCode's router (`showInChat` in `chat-navigation.ts`: `replaceState` +
  `popstate`, ~40ms) instead of a new frame starting OpenCode again (a second and more); a frame
  not loaded yet loads the URL instead. The other way, Vltra follows the chat (`useFollowChat`,
  `chatMove`): when OpenCode moves it itself (its tabs and links, the next tab after an archive),
  `?session=` follows (replaced) if Vltra lists that session (not subagents or archived ones),
  and OpenCode going home with no tab left closes the panel. Its `pushState` fires no event, so
  the frame's URL is read every 250ms. The open session leaving the list (archived with no tab
  to move to, deleted) closes the panel too after 1s (`useCloseWhenGone`); a deep link to one never on it
  keeps the panel's note.
- Mutations go through `VltraActions` (`app/vltra-actions.tsx`): the dashboard provides the server
  actions (the launcher's `launch`, `newSession`, `retireWorktree`, `dismissLaunch` and
  `suggestBranch` return `VltraActionValue`s when they carry a value), component tests provide
  recording fakes (`app/testing/dashboard-fixtures.tsx`:
  `WithVltra` for one card, `TestDashboard` for the whole dashboard with the URL in state, read
  back with `testLocation()`; `vltra-scenario.ts` is the shared vltra; `phone.ts` lays the page
  out for the phone, `stubPhone`, and answers its reads, `phoneFetch`, usage, host load and run summaries; `src/domain/testing/HostFixtures.ts` the host's).
- Opening a session's panel marks its latest run viewed in OpenCode when it is unread there
  (`viewed` missing or `< idle`; its unread dots only, never Vltra state). Only the phone's
  needs-you cards show answer excerpts: `GET /api/vltra/sessions/:id/summary?idle=` (answer
  excerpt + change totals, cached in the runtime by `(id, idle)`; see
  `patterns/LONG_LIVED_WATCHER.md`) serves them and the terminal plugin's page.
- Look: the paper-and-ink style (`app/globals.css` tokens, mono type, `attention` green and
  `destructive` red only, hairline borders, no shadows) in pure neutral greys, no warm tint (page
  `#fcfcfc` / `#131313`; dark cards `#1a1a1a`, slightly lifted); light/dark follow the system
  (`prefers-color-scheme`), no toggle. The same page colours are hard-coded in `layout.tsx`
  (`themeColor`), `index.html`, `platform/vite/web-manifest.ts` and the icons, and the tokens
  in `src/app/styles.css` too: change them together.
- PWA: `app/manifest.ts` (from `platform/vite/web-manifest.ts`, which the Vite build also writes
  as `/manifest.webmanifest`), `app/icon.svg`, `app/apple-icon.png`, `public/icon-*.png` (no offline).
  Icons are the wordmark's pixel `v` (sizes as vltra-old's): light on dark for the home screen
  (`#eeeeee` on `#131313`, 29%), rendered from `app/home-screen-icon.svg` with `rsvg-convert`;
  the favicon (`app/icon.svg`) at 42% on transparent, ink following the light/dark scheme; static
  (no status dot).
- **Settings** (`?view=settings`, `settings-page.tsx`): notifications (DESIGN.md "Notifications"),
  then Snooze's wake time (`useWakeTime`) and the keyboard shortcuts (`shortcut-settings.tsx`),
  both the same on every device (DESIGN.md "Settings"). They come from the settings file
  (`src/lib/services/settings/`, `Settings` service; `stateFilePath` / `writeStateFile` in
  `src/lib/services/state-files.ts`, shared with push): `vltra-live.tsx` seeds them with the
  snapshot, `SettingsProvider` (`use-settings.tsx`, around the shell) re-reads
  `GET /api/vltra/settings` when the page comes to the front and saves the whole set through
  `saveSettings` (`save-settings-action.ts`), optimistic, put back with a toast on failure; it
  moves a browser's old localStorage wake time to the server once. The keymap (`Keymap.ts`,
  pure): actions with defaults, keys by `event.key` (not `1`–`9`), `⌘`
  chords by `event.code` (`⌘` or `Ctrl`, not both), only overrides stored, `rebind` swaps with
  the action already on a key (keys with keys, chords with chords), reserved browser chords
  refused. `useKeys` binds actions (`down`, `done`, `goAgents`…) and `session` (`1`–`9`), plus
  the fixed Enter / Escape / arrows; `isLeaderKey`, `isLauncherKey`, `isHelpKey` and
  `forwardChatKeys` take the keymap; `keyHints` and the
  buttons' hints show it. Recording a key takes every key on the window (capture) until done or
  `Escape`.
  `use-push.ts` owns this browser's side: the service worker (`public/sw.js` at `/sw.js`, push and
  click only, never a `fetch` handler), its subscription and permission (`PushState`: on, off,
  denied, unsupported or iPhone-Safari-needs-the-Home-Screen-app). Turn on asks from the click
  (`Notification.requestPermission` before any `await`: Safari asks only within the gesture),
  subscribes with the server's VAPID key (`GET /api/vltra/notifications`) and saves the device
  (`savePushDevice`); Send a test (`testPush`); Turn off; other devices removable. The shell
  re-saves the subscription on every app open (`usePushRefresh`) and moves to a tapped
  notification's session without a reload (`useOpenFromNotification`, the worker's `vltra.open`
  message). Server: the notifier (`notifier.ts`, forked in the runtime) diffs consecutive store
  snapshots (`store.snapshots`) with `notify.ts` (blocked, or a new finished run, among rows in
  both, so the first snapshot is the baseline), rechecks each after 45 s / 2 min (still blocked;
  same run, not handled, not viewed), batches what comes due within 5 s, and broadcasts
  (`Push`, `src/lib/services/push/`). It keeps no record of what it sent.
- Deploys reload open pages (`use-reload-on-deploy.ts`): the live tree passes the build that
  rendered the page (`.next/BUILD_ID`, read once at boot: `src/lib/runtime/build-id.ts`, warmed in
  `instrumentation.ts`, since `pnpm ship` rewrites it under the running server); every time the
  event stream goes live the page asks `GET /api/vltra/version` and, on a different build,
  reloads at once when hidden or idle, else (focus in the chat iframe, a field, an open dialog)
  toasts "Vltra was updated" with Reload and reloads the next time the page is hidden.

## TESTS

- `pnpm test` runs four Vitest projects: `unit` (jsdom, colocated `*.test.ts(x)` including
  Testing Library component tests, and the anti-slop/local lint rule suites), `app` (Node:
  `src/app/**` and `src/domain/**`, Effect UI Story / Scene / Play) and `integration`
  (`*.integration.test.ts`, node). `pnpm test:unit` runs `unit`, `app` and `app-dom` (jsdom:
  `src/app/**/*.dom.test.ts`, what a Scene or Play cannot reach, the chat frame's keys and focus).
- Effect tests use `@effect/vitest`; backoff/timeouts use `TestClock`. Fake services with typed
  layers (`src/lib/services/opencode/testing/fake-opencode.ts`); `vi.mock` is a lint error.
- The integration suite starts a real, isolated `opencode serve` (v2.6.4) on a random loopback
  port: temp HOME/XDG/TMPDIR/config, rebuilt env (no provider keys), dead outbound proxy, and an
  unavailable model, so it never calls a model or touches `~/.local/share/opencode` or the live
  service. It skips with a message when the binary is missing or not 2.6.4 (`OPENCODE_BIN`).
- Never point any test at the live service (127.0.0.1:49374). Tests must pass `OPENCODE_URL` /
  `OPENCODE_PASSWORD` through the layer config and assert the connection URL.

## COMMANDS

```bash
pnpm dev               # portless run next dev (https://vltra.localhost); set OPENCODE_URL to a throwaway server
pnpm typecheck         # tsc --noEmit
pnpm lint              # oxlint, zero warnings
pnpm format:check      # oxfmt
pnpm test              # unit + app + integration (vitest)
pnpm build             # next build
pnpm server:dev        # the Node server on 3950 (NODE_ENV=development; OPENCODE_URL to a throwaway)
pnpm client:dev        # Vite on 3952, proxying /api and OpenCode's paths to server:dev
pnpm rune:build        # pinned OpenCode web client → public/rune (see rune/README.md)
pnpm client:build      # the Effect UI client → dist/client + dist/BUILD_ID (the server serves it)
pnpm server:build      # the Node server → dist/server/main.js (vite.server.config.ts; packages external)
pnpm build:app         # client:build + server:build: the new app's production build
pnpm start:app         # node dist/server/main.js (VLTRA_HOST, VLTRA_PORT; deploy/README.md)
pnpm verify            # format + typecheck + lint + test + Next, Rune and production builds
pnpm ship              # Rune + staged client/server, swap, restart and verify vltra.service
pnpm vltra:import-handled [--dry-run]  # one-off rollout: viewed root runs → handled (never auto-run)
```

A second instance (`deploy/vltra-next.service`, `deploy/README.md`) runs the built Node server
beside the live one against the same OpenCode: its own port, origin and state files
(`VLTRA_PUSH_FILE`, `VLTRA_SETTINGS_FILE`, `VLTRA_HOST_HISTORY_FILE`), `VLTRA_NOTIFY=off`. Two
instances also share, harmlessly: both watchers mark a run the user stopped handled (the same
value), and each follows the Watcher launches it started or found running at its boot (reads only).

**A checkout may be production.** `vltra.service` runs `node dist/server/main.js` from its
checkout (check `systemctl --user status vltra`). `pnpm build:app` there rewrites `dist/` under the
running server: open pages reload on the new build, but the server's code changes only with a
restart. So ship with `pnpm ship` (atomic exchange, rollback in `rune/README.md`), and keep full checks and
experiments in a separate worktree. Commit before shipping: the working tree at build time is what
goes live.

## CONFIGURATION

| Variable                            | Default                                   | Purpose                                                                                 |
| ----------------------------------- | ----------------------------------------- | --------------------------------------------------------------------------------------- |
| `OPENCODE_URL`, `OPENCODE_PASSWORD` | unset → `Service.discover`                | Explicit endpoint (tests, dev)                                                          |
| `OPENCODE_SERVICE_FILE`             | `$XDG_STATE_HOME/opencode/service.json`   | Registration file for discovery                                                         |
| `VLTRA_OPENCODE_WEB_URL`            | `https://vltra.localhost`                 | Vltra's own public origin: OpenCode web UI base for deep links (`proxy.ts`)             |
| `VLTRA_SESSION_LIMIT`               | unset → every session                     | Optional cap on sessions loaded                                                         |
| `VLTRA_LAUNCHER_ROOTS`              | `~/dev/repos`                             | Launcher roots (`:` list, `~` ok): a repo, a folder of repos, or a plain folder         |
| `VLTRA_BRANCH_MODEL`                | `opencode-go/qwen3.8-flash#none`          | Launcher branch suggestions (`generate.text` model, `#variant` ok)                      |
| `VLTRA_USAGE_URL`                   | `http://127.0.0.1:8320`                   | The optional `usage` dashboard (magoz/usage); unreachable → no usage line               |
| `VLTRA_PUSH_FILE`                   | `$XDG_STATE_HOME/vltra/push.json`         | Web Push keys + devices (`push.dev.json` under `next dev`)                              |
| `VLTRA_SETTINGS_FILE`               | `$XDG_STATE_HOME/vltra/settings.json`     | Shortcuts + snooze wake time, every device (`settings.dev.json` under `next dev`)       |
| `VLTRA_HOST_HISTORY_FILE`           | `$XDG_STATE_HOME/vltra/host-history.json` | Host panel's hour and day, kept across restarts (`host-history.dev.json` in `next dev`) |
| `VLTRA_LAUNCHER`                    | `opencode`                                | Where launches run: in-process, or `watcher` (a Watcher daemon)                         |
| `VLTRA_WATCHER_SOCKET`              | `$XDG_RUNTIME_DIR/watcher.sock`           | Watcher's API socket                                                                    |
| `VLTRA_NOTIFY`                      | `on`                                      | `off`: no notifier (a second instance beside the live one; one sender of pushes)        |
| `VLTRA_HOST`, `VLTRA_PORT`          | `127.0.0.1`, `3940`                       | The Node server's bind (`dist/server/main.js`); `next start` takes `-H` / `-p`          |
| `VLTRA_MERGE_QUEUE_URL`             | `http://127.0.0.1:8321`                   | `merge-queue`'s API (`/api/status`); down → no Merges reading                           |
