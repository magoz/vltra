# Rune chat

Vltra builds OpenCode 2.6.1's `opencode-web` (the shared desktop app compiled to WASM).
One same-origin iframe isolates its global event handlers, canvas and lifetime. `pane.html`
starts it against this origin. OpenCode owns the transcript, composer, drafts, pickers, requests,
HTTP, streaming and synchronization. Vltra owns selection, the URL, pairing and host shortcuts.

`session.patch` adapts `packages/desktop`:

- Keep the app's `shell` → `session_page` composition. Vltra replaces the tab strip and sidebar.
  On narrow screens keep the session switcher and use the same editable header and context ring
  in place of the location-only row. Click the title to rename, the ring for context usage.
- Route browser file drops through the app's drop zone and file picker's attachment pipeline.
  Rune hands the browser client file handles; the desktop drop handler takes local paths.
  Skip a saved transcript preview if it stripped an inline image's bytes (over 4 KiB); read the
  complete prompt from the server so the preview cannot leave a broken thumbnail on reload.
- Replace browser history with a bridge to `App::open`, focus and scrolling. Open the first session
  after IndexedDB hydration: upstream skips loading a draft for an already displayed session.
  Skip both the saved URL and `resolve_landing`'s fallback to the last visible tab during boot.
  `src/app/sessions/RunePane.ts` reveals the pane on the selected route once `painted_session()`
  is present (it returns only the active route, never a held or loading transcript).
  `/new` opens Vltra's launcher. Follow a listed root immediately, even while loading. Keep its
  descendants in the pane under that root; restore the selection for other routes.
  `i` focuses the editor; `u` and `d` scroll half the measured timeline height, `G` to the end.
  Rune reports when menus, modals (including image previews), title editing, questions or a
  terminal own the keys. A pending question takes digits and typing; Escape still leaves the chat.
  The terminal keeps Ctrl chords; use the toolbar toggle to leave it when no Command key is
  available. When a host dialog returns focus to the frame, `KeyboardFocus.ts` restores the field
  on the same route.
  While conversation Find has focus, Escape closes it and `⌘G` (`Ctrl+G` off Mac) steps to the
  next match, with Shift for the previous one. `Ctrl+G` remains the leader on Mac. Once the
  composer has focus it keeps its usual shortcuts even if the Find bar is still visible.
- Use `SameOrigin` credentials for API, events and ticket requests. Drop these hunks once the
  pinned client includes [upstream #72181](https://github.com/anomalyco/opencode/pull/72181).
- Retry a visible web terminal's dropped connection after 1, 2 and 4 seconds. Rune's terminal
  poll schedules the next wake. Each attempt gets a fresh snapshot and ticket for the same PTY;
  it never resends input or starts a shell. Ten seconds connected resets the budget. Remove the
  terminal hunks when the pinned client covers [#71218](https://github.com/anomalyco/opencode/issues/71218)
  ([upstream PR #72331](https://github.com/anomalyco/opencode/pull/72331)).

## Browser pairing

Click **Connect to OpenCode** once per browser and origin. Vltra redeems a one-time code with
`Accept: application/json` and sets its own host-only, HttpOnly, SameSite=Strict cookie
(`__Host-vltra-chat` with Secure on HTTPS). No credentials in JS storage or the frame URL.
The proxy strips cookies and uses the paired token for Basic auth on same-origin API requests,
including SSE and WebSockets. Clients such as the terminal keep their own Authorization header.
Password rotation revokes paired tokens; reopen the session and connect again. The old OpenCode
cookie is ignored. Anyone on the private network with access to Vltra can pair.

The desktop toolbar's **`>_`** toggles OpenCode's persistent terminal for the current session.
New shells start in the session directory on Box. Hide and reopen to resume; close a terminal tab
to end it. In a narrow pane Rune switches between the conversation and the Terminal view.

Vltra uses Rune, including the phone's **Open in a new tab**. It requires a browser with
WebAssembly JSPI. A failed boot or panic offers **Retry**. `warmRune` starts streaming compilation
of the main module (~38 MiB before compression) as soon as the first session list arrives on Agents
or a session link (low priority, skipped with Data Saver). Vite gives the module an immutable
content-hashed URL. `pane.html` reuses a matching compile, otherwise loads its own. Only the frame
starts the app, after pairing; switching sessions reuses the running client. The frame loads
OpenCode's `chunk-loader.js` and `split-manifest.json` alongside the main module and binds the
compiled module and its exports before startup. Review, Files and Terminal can then load on demand.

## Build

Use the repo's Node and pnpm versions, PowerShell 7 (`pwsh`), GNU patch and a local clone at
`../opencode` (or `OPENCODE_REPO`, absolute path) containing tag `v2.6.1`. `build.sh` extracts
the pinned commit into `node_modules/.cache`, applies the patch there and runs OpenCode's own
`scripts/web.ps1` to build the client and stage its assets and licenses in `public/rune`.

```sh
rustup toolchain install 1.99.1 --target wasm32-unknown-unknown
cargo +1.99.1 install wasm-bindgen-cli --version 0.2.129 --locked
pnpm install --frozen-lockfile
pnpm rune:build
pnpm build:app
```

Box has an isolated toolchain in `~/.cache/vltra-rune`. Build the pane before running the client.
On Box, commit first, then `pnpm ship` from `vltra.service`'s working directory to rebuild and
restart it. Shipping assumes an existing `dist`, `flock` and GNU `mv --exchange` on one filesystem.
Set `VLTRA_PORT` for the startup check if the unit uses a port other than 3940. A failed restart
or version check restores the old release. A successful ship prints the path to the one retained
previous `dist`. To roll back a successful ship, run
`mv --exchange --no-copy -T <previous-release> dist` and restart the same unit. Keep its origin,
settings, host history and push files. Never run two notifiers against one service.

For a coordinated server upgrade, `VLTRA_PREBUILT=/absolute/release pnpm ship` accepts a trusted
release directory with `dist/`, `COMMIT` (full HEAD), and `SHA256SUMS` relative to `dist/`.
It requires a clean checkout and verifies the staged files before the exchange. Install the matching
locked dependencies first. The preview uses `VLTRA_SHIP_PREVIEW=1` and its own `VLTRA_PORT`.

## Recover a draft from the previous web UI

Rune does not import the previous UI's unsent IndexedDB drafts. Copy those before upgrading the
server: 2.6 no longer serves that UI. Afterwards the original browser still holds the data in
DevTools → Application → IndexedDB on that origin. Session links now open Vltra. For a Rune draft
on a preview origin, reopen that preview. Sent messages and session history live on the server.

## Update OpenCode

Fetch the release tag. Update `rev` and `OPENCODE_RUNE_VERSION` in `build.sh`, check the toolchain and
wasm-bindgen versions against `rust-toolchain.toml` and `Cargo.lock`, then run `pnpm rune:build`.
If the patch conflicts, rebase it on a fresh extraction of `packages/desktop` and regenerate with
`git diff -U1` from there. Review upstream changes to boot, storage, credential handling and the
session shell. Test the built client against the target server before shipping.

## Check against a throwaway service

Use `startOpenCodeServer` from `src/lib/services/opencode/testing/opencode-server.ts` with the
installed 2.6.1 binary and a local fake provider. Pass its URL and password to the Node server, set
the web origin to the test server, isolate all state paths and disable notifications. Test two
sessions with different text, the connection button, `1`/`2` switching, drafts, paste, model and
agent menus, streaming, Stop, pending requests, closing/reopening and retry. Rename with Enter,
cancel another edit with Escape and check the context meter against a known token count. Verify the
canvas pixels or a screenshot: the title alone changes before the conversation draws. In a wide
and a narrow pane, toggle the terminal, run `pwd`, switch sessions, resume and close the tab.
With a loopback relay, reset only the terminal WebSocket. Check `echo $$` before and after,
one shell, a new ticket, and no event-stream reconnect. Drop each retry too: after three it
stops. Hide and show to recover. Hiding during backoff or exiting the shell stops retries.
Drop an image and a text file together over the timeline with the composer unfocused. Check the
drop overlay, one attachment per file, and that switching sessions keeps them in the right draft.
Send, reload and verify the image still opens. On cold load check for one large WASM request
starting before the session frame. Check the frame's `__runeBuildId` against the manifest's
`build_id`, then open the terminal and review panels and verify their chunks load successfully.
On a dashboard-only visit check that no frame starts.
Try `/new` and cancel the launcher. Check the URL, toolbar and transcript still agree. Let the
leader expire, then press it again followed by a shortcut in the composer. On a long transcript,
check half-page scrolling. Open by number during a slow boot and check `i` still gives the caret.
Leave distinct drafts in two sessions, close the pane on the first, reopen it and check both drafts.
Cancel the launcher and shortcuts dialog mid-edit in the composer and terminal; keep typing at the
same position. With a question focused, try `j` for a custom answer and `2` to choose option two.
Send two images together, open the first and step between them with the arrow keys. Escape fits a
zoomed image, then closes the viewer. The session should stay open.
Search for repeated text. Step forward and back, type `j` into the search, then press Escape.
Check that the session stays open, a running reply continues and the leader works again.
