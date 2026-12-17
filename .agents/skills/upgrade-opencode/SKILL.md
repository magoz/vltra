---
name: upgrade-opencode
description: Upgrades OpenCode for Vltra, including the shared server, API packages, plugins and embedded Rune client. Use for /upgrade-opencode, OpenCode version bumps, Rune release updates, or checking upgrade compatibility.
metadata:
  opencode/slash: 'true'
---

# Upgrade OpenCode for Vltra

An upgrade request defaults to **prepare, test, commit, push, deploy and verify**. A question
about the process is informational. Respect narrower requests:

- `/upgrade-opencode` — full upgrade to the latest stable OpenCode V2 release.
- `/upgrade-opencode 2.6.0` — full upgrade to that exact release (example version).
- `/upgrade-opencode rune [version]` — update and ship only the embedded UI against the
  currently deployed API. Leave the shared service, plugins and API pins alone.
- `/upgrade-opencode check [version]` — read-only compatibility report: current → target,
  upstream changes, patch applicability, blockers and required work. No edits or deploys.

## 1. Establish the target

1. Read `AGENTS.md`, `rune/README.md` and `patterns/OPENCODE_SURFACE.md`. Load the `opencode`
   and `infra` skills where available. On Box read `~/.box/opencode.md` (Upgrade and rollback)
   and `~/.box/vltra.md`. Keep host details, backups and secrets out of the public repo.
2. Check `git status -sb`, `git worktree list`, the running units' `WorkingDirectory` and each
   checkout's `package.json` **ship** script. Identify every deployment using this server.
   Rune may be on a preview branch or already on main. Never assume a branch, path or unit from
   its name. Preserve unrelated work. Use an isolated build directory outside served checkouts.
3. Inventory the running server version separately from `opencode --version`, the exact
   `@opencode/client` and `@opencode/protocol` dependencies and `rev` in `rune/build.sh`.
   Rune can be ahead of the server. Avoid implicit downgrades and skip already-current parts.
4. Read the upstream release notes and compare the old and new sources. Check the stable npm
   dist-tag and exact package availability against `anomalyco/opencode`'s `v<version>` tag.
   Resolve the tag to its full commit (`git rev-parse 'v<version>^{commit}'` in the verified
   upstream clone). For check mode use remote reads and scratch files only. Report missing or
   conflicting releases instead of substituting HEAD, a prerelease or a different version.

## 2. Prepare the upgrade

For a full upgrade, stage the target CLI separately; verify its exact `--version`. Keep the
installed CLI and live state intact during preparation. Follow the host runbook to stage the
matching plugin sets, Effect dependencies, fixtures, worktree tooling and host version pins.
Check their native and integration suites before cutover. Make machine config changes in the
owning repos and follow their instructions.

For each affected Vltra checkout:

1. Match `@opencode/client` and `@opencode/protocol` to the server exactly. Review Effect peers,
   overrides, the existing Effect patch and version-specific entries in `pnpm-workspace.yaml`.
   Keep one compatible Effect instance. Run `pnpm install` and review `pnpm-lock.yaml`.
2. Update `requiredVersion` in `src/lib/services/opencode/testing/opencode-server.ts`. Review
   API/event schemas, auth and pairing, proxy paths, session metadata and streaming. Keep wire
   conversions in `src/lib/services/opencode/mapping.ts`. Update affected fixtures and docs.
3. Where Rune is present, follow the next section. For a Rune-only request start there directly.

### Rebase the embedded client

- **Next Rune upgrade (v2.6.2 or later):** confirm the target includes
  [OpenCode #72181](https://github.com/anomalyco/opencode/pull/72181), then remove the four
  `RequestCredentials::SameOrigin` changes from `rune/session.patch`. Keep Vltra's HttpOnly
  pairing and the other Rune changes. Verify pairing, reload, SSE and terminal access in
  isolation, then remove this reminder and update `rune/README.md`.
- Use `OPENCODE_REPO` for the verified local upstream clone. Compare `packages/desktop` across
  releases, especially `apps/web` startup, storage, session composition, auth and the WASM bridge.
  Compare the Rust toolchain, wasm-bindgen version in `Cargo.lock` and build script requirements.
- Set `rev` in `rune/build.sh` to the resolved commit and `OPENCODE_RUNE_VERSION` to the
  corresponding release. Test `rune/session.patch` with
  `patch --dry-run --batch --forward --fuzz=0 -p1` against a fresh archive of the new
  `packages/desktop` tree. Review moved hunks even on success.
- On conflict, baseline the pristine extracted desktop tree in a scratch Git repo. Port only
  the remaining adaptations, dropping upstreamed fixes. Regenerate `rune/session.patch` with
  `git diff -U1 --no-color` relative to that desktop root. Recheck on a clean extraction.
  Never edit cached build inputs as the fix or commit generated `public/rune` assets.
- Keep the official assembled session UI. Check `rune/pane.html`, `src/app/sessions/RunePane.ts`,
  `SessionPanel.ts` and `vite.config.ts` against upstream startup, layout and asset changes.
  Recheck cookie credentials and `src/server/chat-pairing.ts` whenever the server changes,
  even if Rune is already at the target. Refresh `rune/README.md` and license notices as needed.

## 3. Prove compatibility in isolation

1. Run `pnpm format:check`, `pnpm typecheck`, `pnpm lint`, `pnpm test:unit` and
   `OPENCODE_BIN=/absolute/path/to/target/opencode pnpm test:integration`. For Rune-only,
   use the current server version. Confirm integration tests actually **ran**: a mismatched
   or missing binary can silently turn a green run into a skip.
2. In staging, run `pnpm rune:build` before `pnpm build:app` for Rune. Build each other
   affected client using its own production build instructions. Never rewrite a live `dist/`
   or `.next/` for testing.
3. Use `startOpenCodeServer` from the integration helper and a local fake provider. Assert the
   throwaway URL, pass `OPENCODE_URL` and `OPENCODE_PASSWORD` explicitly, isolate state, ports,
   origin and launcher roots, disable notifications and use the in-process launcher. Never test
   against the live service, use `Service.ensure`, or run real Watcher launches.
4. Exercise the new client's event decoder with representative tool, permission, form and
   completion events. Verify the dashboard stays connected and updates without a reconnect loop.
   Run the desktop and phone browser checks in `rune/README.md`, including pairing, first paint,
   session switches, attachments after reload, title/context, terminal and shortcuts. For any
   older iframe deployment check the web internals in `patterns/OPENCODE_SURFACE.md` too.
5. Close test browsers and stop throwaway services. Fix failures before shipping. Record the
   tested versions, previous deployment commits and rollback artifacts. Commit and push only
   the intended changes per repo policy. Verify each deployment checkout matches tested code.

## 4. Deploy and verify

- **Rune only:** run `pnpm ship` in the verified Rune deployment checkout. Skip server cutover.
- **Full:** coordinate all clients of the shared server. Check for active work and pending
  requests before downtime. An upgrade running inside OpenCode cannot rely on its own session
  surviving a restart. Arrange an independent, durable cutover with a recovery path and logs
  before stopping the host. If that is unavailable, hand off the exact remaining commands and
  report the blocker. Never interrupt unrelated runs or leave the service stopped.
- Follow the host runbook for a consistent stopped-service backup, exact CLI install, staged
  plugins, matching Mac clients and systemd start. Verify the backup before migration. Use the
  service manager, not `opencode service restart`. Ship each affected Vltra checkout with its
  verified `pnpm ship` at cutover. Avoid a window with old decoders reading new server events.
- Check service health, versions, plugin loading and passive event-stream health. Compare each
  deployed `/api/vltra/version` with its local build ID. For Rune verify the page and pane
  reference the same hashed WASM URL and that HTTPS serves the expected bytes and MIME type.
  Verify the deployed split manifest and its deferred WASM chunks against the tested build.
  Report versions, commits, checks, deployments and any pending handoff separately.

## Recovery

For a UI regression redeploy the last known-good client compatible with the running server.
For a failed server migration follow the host rollback runbook: stop the service, preserve the
failed state, restore the matching pre-upgrade backup and previous pins, then restart and verify
the coordinated set. Never open a migrated database with an older binary or overwrite live files.
If restoring would discard new session data, stop and ask the operator before restoring.
