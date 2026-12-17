# Rune chat preview

`experiment/rune-chat` runs at `https://v2.vltra.dev` on the tailnet. It uses **real sessions**
on the same OpenCode 2.5.1 service as Vltra. Connect once per browser on this origin. Settings,
host history and push state are separate; notification delivery is off.

Vltra builds OpenCode 2.6.0's `opencode-web` (the shared desktop app compiled to WASM).
One same-origin iframe isolates its global event handlers, canvas and lifetime. `pane.html`
starts it against this origin. OpenCode owns the transcript, composer, drafts, pickers, requests,
HTTP, streaming and synchronization. Vltra owns selection, the URL, pairing and host shortcuts.

`session.patch` changes three things under `packages/desktop`:

- On a session route render the official `session_body` without the header, tab strip or sidebar.
  Keep the app's overlays, resizable side panel and bottom dock.
- Replace browser history with a bridge to `App::open`, focus and scrolling. Open the first session
  after IndexedDB hydration: upstream skips loading a draft for an already displayed session.
  `src/app/sessions/RunePane.ts` reveals the pane when `painted_session()` matches the selection.
  `i` focuses the editor; `u`, `d`, `G` scroll. Rune reports when menus or a terminal own the keys.
- Use `SameOrigin` credentials on the web client's requests so the 2.5.1 HttpOnly pairing cookie
  works through Vltra's proxy. Revisit this when updating the **server**: 2.6.0 changed pairing.

The desktop toolbar's **`>_`** toggles OpenCode's persistent terminal for the current session.
New shells start in the session directory on Box. Hide and reopen to resume; close a terminal tab
to end it. In a narrow pane Rune switches between the conversation and the Terminal view.

V2 uses Rune only, including the phone's **Open in a new tab**. It requires a browser with
WebAssembly JSPI. A failed boot or panic offers **Retry**. First load is ~45 MiB of WASM before
compression; switching sessions reuses the running client.

## Build

Use the repo's Node and pnpm versions, PowerShell 7 (`pwsh`), GNU patch and a local clone at
`../opencode` (or `OPENCODE_REPO`, absolute path) containing tag `v2.6.0`. `build.sh` extracts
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
On Box, commit first, then `pnpm ship` from `~/dev/repos/vltra-v2` to
rebuild and restart **vltra-v2**. The unit and Caddy route live in the Box repository.

## Update OpenCode

Fetch the release tag. Update `rev` in `build.sh` to its full commit ID, check the toolchain and
wasm-bindgen versions against `rust-toolchain.toml` and `Cargo.lock`, then run `pnpm rune:build`.
If the patch conflicts, rebase it on a fresh extraction of `packages/desktop` and regenerate with
`git diff -U1` from there. Review upstream changes to boot, storage, credential handling and the
session shell. Test the built client against the target server before shipping.

## Check against a throwaway service

Use `startOpenCodeServer` from `src/lib/services/opencode/testing/opencode-server.ts` with the
installed 2.5.1 binary and a local fake provider. Pass its URL and password to the Node server, set
the web origin to the test server, isolate all state paths and disable notifications. Test two
sessions with different text, the connection button, `1`/`2` switching, drafts, paste, model and
agent menus, streaming, Stop, pending requests, closing/reopening and retry. Verify the
canvas pixels or a screenshot: the title alone changes before the conversation draws. In a wide
and a narrow pane, toggle the terminal, run `pwd`, switch sessions, resume and close the tab.
