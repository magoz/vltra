# Rune chat preview

`experiment/rune-chat` runs at `https://v2.vltra.dev` on the tailnet. It uses **real sessions**
on the same OpenCode 2.5.1 service as Vltra. Connect once per browser on this origin. Settings,
host history and push state are separate; notification delivery is off.

The Effect UI session panel mounts one canvas. OpenCode 2.6.0's `session-view` renders the
timeline, composer, question and permission docks. `opencode-kit` parses pages and applies live
events. `src/app/sessions/RunePane.ts` owns same-origin HTTP and SSE so OpenCode's HttpOnly cookie
works without exposing credentials to the pane. Switching cancels reads, swaps the transcript and
waits for the new frame before showing the canvas. No router inside the pane.

- `i` focuses the editor. `u`, `d`, `G` scroll. Session keys work outside the editor.
- Text only, latest 80 message records. Drafts live in this tab's memory, keyed by session. An
  accepted send clears only the matching draft; an uncertain write is never retried automatically.
- **Full UI** (phone: **More → Full UI**) opens the existing chat for attachments, model selection,
  commands, mentions, older history and advanced approvals. Drafts aren't shared with it. Subagent
  requests, conditional forms and unsupported browsers use the full UI automatically.
- CPU rendering, WebAssembly JSPI required. The initial download is large (about 40 MB uncompressed);
  subsequent sessions reuse the module. Mobile keyboard behavior needs real-device testing.

## Build

Use the repo's Node and pnpm versions. Provide a local clone at `../opencode` (or `OPENCODE_REPO`,
absolute path) containing tag `v2.6.0`. `build.sh` extracts the pinned commit into `node_modules/.cache`
without modifying the clone. The Rust host is compiled there with the upstream workspace's crates
and wasm flags, the locked Rune revision and the matching fonts. Generated files stay in `public/rune`.

```sh
rustup toolchain install 1.99.1 --target wasm32-unknown-unknown
cargo +1.99.1 install wasm-bindgen-cli --version 0.2.129 --locked
pnpm install --frozen-lockfile
pnpm rune:build
pnpm build:app
```

Box has an isolated toolchain in `~/.cache/vltra-rune`. The client build without a generated pane
uses the original iframe. On Box, commit first, then `pnpm ship` from `~/dev/repos/vltra-v2` to
rebuild and restart **vltra-v2**. The unit and Caddy route live in the Box repository.

## Check against a throwaway service

Use `startOpenCodeServer` from `src/lib/services/opencode/testing/opencode-server.ts` with the
installed 2.5.1 binary and unavailable model. Pass its URL and password to the Node server, set
the web origin to the test server, isolate all state paths and disable notifications. Test two
sessions with different text, the connection button, `1`/`2` switching, drafts, rejected and
accepted sends, pending permissions and forms, closing/reopening, and Full UI → Rune. Verify the
canvas pixels or a screenshot: the title alone changes before the conversation draws.
