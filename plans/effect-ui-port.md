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
- [ ] **1. Server.** The Node server beside Next in the same checkout. Done: - `src/server/opencode-proxy.ts`: streamed bodies both ways, no size cap, cookies, redirects
      and gzip untouched, `Origin` rewrite, a WebSocket bridge with close codes, 502 when
      OpenCode is down; tested against a fake OpenCode and a real `opencode serve` (web UI, event
      stream, a terminal opened by ticket, which goes in the query, no subprotocol). - `src/server/vltra-api/`: every `/api/vltra/*` route as an Effect program over a web
      `Request` (`reads.ts`, `mutations.ts`, `stats.ts`), mounted by `routes.ts`; the Next route
      files run the same programs until cutover. - `src/server/server.ts` (`VltraServer`: the routes over one `VltraLayer`, Vltra's own 404s
      under `/api/vltra/*`) and `src/server/main.ts` (config, build id from `dist/BUILD_ID`,
      SIGTERM → exit 143 within 3 s, 2 s for open connections); `pnpm server:dev`. Tested
      against a real `opencode serve`, shutdown with an event stream open included. - `web-push` imported by default export: Node's ESM loader gives a CommonJS package no named
      exports (Next's bundler hid it).

      Left: RPC groups for the 15 server actions (with the client services that call them, phase
              2); static SPA serving (with the client build); a failed upstream WebSocket dial shows as an
              opened then closed socket (1011), not an HTTP error. The client's Vite build must not use
              `/assets/` (OpenCode's).

- [ ] **2. Client shell.** Done: the wire contract and the pure projections the client needs
      moved to `src/domain/` (14 modules, PascalCase: `Vltra.ts` was `types.ts`, `SessionState.ts`
      was `state.ts`, `Board.ts`, `Keymap.ts`, `ProjectsView.ts`, `StatsView.ts`, `Palette.ts`…),
      importing only `effect`; the Next app and the server import them as `@/domain/…`. Next:
      Vite, Tailwind v4 with `globals.css` tokens, `AppRoute` (`?view=`,
      `?session=`, `?project=`, Stats' range), the live Subscription, the layout split
      (`usePhoneLayout`), keys and leader, the chat panel (one frame, `showInChat`), toasts. Exit:
      Agents' frame renders live data with an open chat; keys reach Vltra from inside the chat.
- [ ] **3. Pages.** One PR each, parity screenshots against the running Next app (desktop and phone,
      light and dark): Agents (desktop, phone, snooze, handled/undo) → Launcher (palette, phone) →
      Projects (list, page, retire, clean up, branches) → Settings (push, shortcuts, wake time) →
      header (usage, host load) → host panel → Stats. Exit: every DESIGN.md behaviour of the page
      holds; differences listed for the owner.
- [ ] **4. Side by side.** A second unit (`vltra-next`, port 3941, its own Caddy name) runs the new
      app against the live OpenCode. Handled markers live in OpenCode, so both agree. Its own push,
      settings and host-history files; its notifier off (one sender of pushes). Exit: a week of daily
      use without falling back.
- [ ] **5. Cutover.** `vltra.service`'s `ExecStart` to the Node server (dotfiles), notifier on,
      state files the live ones, `pnpm ship` = Vite build + server build + restart. Rollback: the
      previous commit and `pnpm ship`. Exit: the old unit gone; push and the ocb plugin work.
- [ ] **6. Cleanup.** Next, React, Base UI, shadcn, sonner, lucide, Recharts, day-picker, RTL and
      jsdom out of `package.json`; `next-dev-origins`, `instrumentation.ts`, `proxy.ts` gone;
      AGENTS.md, DESIGN.md, `patterns/` and the infra skill's Vltra notes updated.

## Decisions

| Date       | Decision                                                                                     |
| ---------- | -------------------------------------------------------------------------------------------- |
| 2026-12-07 | Runs on Box (Node systemd unit behind Caddy), not Cloudflare                                 |
| 2026-12-07 | Node 24 + pnpm for the port; the server uses Effect's platform APIs, no Bun-only code        |
| 2026-12-07 | Bun investigated after the cutover (memory, startup) as a swap of the platform Layer         |
| 2026-12-07 | o-o's layout: `src/lib`, `src/server`, `src/domain`, `src/app`; `@/` is `src/` then the root |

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

- Parity bar: pixel or behaviour?
- Stats: keep every chart, or trim?
- Side-by-side host name?
- Phase 0 to `main` now?
