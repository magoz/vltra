# Vltra

One view of every [OpenCode](https://opencode.ai) session on a machine, built around attention:
which sessions need you (blocked on a permission or question, or finished and not yet handled),
which are working (and which look stuck), grouped by project and worktree. Open any session's
chat inline, mark it done, move to the next one.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/agents-dark.png">
  <img alt="Vltra Agents with six sessions needing attention, three working and the offline maps conversation open in Rune" src="docs/screenshots/agents-light.png">
</picture>

- **Agents**: what needs you beside the embedded [Rune chat](rune/README.md); `e` marks the
  open session done and opens the next.
- **Projects**: every project and worktree, with PR status; retire merged worktrees.
- **Stats**: charts of OpenCode's own usage data.
- **Launcher** (`⌘K`): new session, or new worktree + task with a suggested branch name.
- Web Push notifications, installable on the phone.

Vltra is an OpenCode API client. It stores nothing of its own: the "done" marker lives in the
session's OpenCode metadata (`metadata.vltra.handled`). See [`DESIGN.md`](DESIGN.md) for the full
spec and [`AGENTS.md`](AGENTS.md) for the code map.

## CLI

With Node 24 and the checkout dependencies installed, run `scripts/vltra.ts --help` or link it
into your path. This Effect CLI talks to the existing server on `127.0.0.1` (`VLTRA_PORT`, default `3940`).
Over SSH, run it on the server as an ordinary user.

```sh
mkdir -p ~/.local/bin
ln -s "$PWD/scripts/vltra.ts" ~/.local/bin/vltra
vltra status
vltra list --needs-me      # blocked, then finished; also --working, --snoozed, --done (24h)
vltra show ses_example     # pending questions or latest answer excerpt and change totals
vltra done ses_example     # mark the latest run handled; reopen reverses this
vltra reopen ses_example
vltra repos
vltra launch atlas 'Fix the login bug' --branch fix/login
vltra launches             # or pass one launch ID
vltra usage
vltra host
vltra merges
```

`launch` creates a worktree and starts an agent. Use an exact repo name or primary checkout path.
Omit `--branch` for Vltra's suggestion. A `launchID` means accepted; check `vltra launches ID`
for `ready` and its `sessionID`, or `failed`. Ready entries expire after ten minutes.

Commands emit one JSON result on stdout, or a JSON error on stderr. Exit codes: `0` success,
`1` request failed, `2` invalid arguments, `3` write outcome unknown. If a reply is lost, check
`launches` or `show` before taking further action. Never automatically repeat a write.
List responses fit a 16 KiB stream. When `nextOffset` is present, append `--offset N` to the
same command. Each page is a fresh read. Timestamps are epoch milliseconds.

## Screenshots

All screenshots use fictional projects, conversations and activity.

### Projects

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/projects-dark.png">
  <img alt="Atlas sessions, worktrees, open pull requests and cleanup options" src="docs/screenshots/projects-light.png">
</picture>

### Stats

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/stats-dark.png">
  <img alt="Thirty days of sessions, merged pull requests and prompts by project, with activity heatmaps" src="docs/screenshots/stats-light.png">
</picture>

### On the phone

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/mobile-dark.png">
  <img width="48%" alt="Agents on a phone with usage meters and session summaries" src="docs/screenshots/mobile-light.png">
</picture>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/chat-dark.png">
  <img width="48%" alt="The offline maps conversation open on a phone" src="docs/screenshots/chat-light.png">
</picture>

## Security

**There is no login.** Vltra is for one user and must only be reachable on a private network
(e.g. a Tailscale tailnet). Anyone who can reach it can read session titles, start and delete
sessions, create or remove worktrees, and sign in to OpenCode by clicking **Connect to OpenCode**
in a signed-out chat. Mutations reject cross-site requests.

## Requirements

- Node 24, pnpm 11
- OpenCode **2.6.4** running as a service on the same machine (`opencode serve --service`);
  Vltra discovers it and never starts one
- [Rune build prerequisites](rune/README.md#build) and a browser with WebAssembly (Safari 17.4+, Firefox 112+, Chrome or Edge 114+)
- `git`, and `gh` (logged in) for PR status
- HTTPS in front of it for the phone and Web Push (e.g. Caddy)

## Run

```bash
pnpm install
pnpm rune:build
pnpm build:app
VLTRA_OPENCODE_WEB_URL=http://127.0.0.1:3940 pnpm start:app
```

Pairing requires `VLTRA_OPENCODE_WEB_URL` to match the browser origin (the public HTTPS origin
behind a reverse proxy). For development, set `OPENCODE_URL` / `OPENCODE_PASSWORD` to a throwaway
service and run `VLTRA_OPENCODE_WEB_URL=http://127.0.0.1:3952 pnpm server:dev` and `pnpm client:dev`
separately after building Rune. Visit `http://127.0.0.1:3952`.

## Configure

| Variable                 | Default                           | Purpose                                                           |
| ------------------------ | --------------------------------- | ----------------------------------------------------------------- |
| `VLTRA_OPENCODE_WEB_URL` | `https://vltra.localhost`         | Vltra's public origin (it serves OpenCode's web UI from there)    |
| `VLTRA_LAUNCHER_ROOTS`   | `~/dev/repos`                     | `:`-separated launcher roots: a repo, a folder of repos, a folder |
| `VLTRA_BRANCH_MODEL`     | `opencode-go/qwen3.8-flash#none`  | Model for branch-name suggestions                                 |
| `VLTRA_USAGE_URL`        | `http://127.0.0.1:8320`           | Optional [usage](https://github.com/magoz/usage) dashboard        |
| `VLTRA_PUSH_FILE`        | `$XDG_STATE_HOME/vltra/push.json` | Web Push keys and devices                                         |
| `VLTRA_LAUNCHER`         | `opencode`                        | `watcher` to run launches in a Watcher daemon                     |

All variables: [`AGENTS.md`](AGENTS.md#configuration).

## Develop

```bash
pnpm verify   # format + typecheck + lint + test + build
```

The integration suite starts an isolated `opencode serve` 2.6.4 (skipped if the binary is
missing or another version) and never touches a live service.

### Refresh screenshots

After `pnpm rune:build`, run `pnpm screenshots` to regenerate `docs/screenshots/` in both themes.
It uses `/usr/bin/chromium` when available; otherwise install Chromium with
`pnpm exec playwright-core install chromium`. The script builds the client in a temporary directory
and opens fresh offline browser contexts. [Fixtures](scripts/screenshots/) supply all API responses,
including Rune's transcript. No Vltra or OpenCode server is needed.

## License

[MIT](LICENSE)
