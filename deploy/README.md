# Vltra (next): the Effect UI build beside the live one

Phase 4 of `plans/effect-ui-port.md`: the new server (`dist/server/main.js`) runs as a second
user unit, `vltra-next.service`, beside `vltra.service`, against the same live OpenCode. Both
see the same sessions and handled markers (they live in OpenCode). The new instance has its own
port (3945), origin, push, settings and host-history files, and sends no notifications
(`VLTRA_NOTIFY=off`): the live instance keeps notifying.

Nothing here is installed by a build. Every step below is the owner's.

## What two instances share, and what they do not

- **OpenCode**: both write handled and snooze markers on your clicks, as two browsers would.
  Each watcher marks a run you stopped as handled; both may write the same value, which is
  harmless.
- **Watcher launches**: a launch shows in the instance that started it. At boot each instance
  also lists the launches still running in Watcher. Following one only reads Watcher
  (`GET /runs/:id`), so two followers do nothing twice.
- **State files**: separate (`~/.local/state/vltra-next/`). Shortcuts and the snooze wake time
  start from defaults unless you copy `~/.local/state/vltra/settings.json` once (step 3).
  Devices that turn on notifications in the new instance are saved in its own push file and get
  nothing while it runs with `VLTRA_NOTIFY=off`. Keep notifications on in the live instance.
- **Host panel**: each instance samples the host itself and keeps its own hour and day.
- **GitHub and git**: each instance caches its own `gh pr list` and merged-PR reads, so `gh` is
  called up to twice as often.

## 1. Build

From this worktree (`~/dev/repos/vltra-feat-effect-ui`), on the commit you want live:

```bash
pnpm install
pnpm rune:build       # see rune/README.md for prerequisites
pnpm build:app        # dist/client (the page) + dist/server/main.js (the server)
```

`pnpm start:app` runs the same server in the foreground (`VLTRA_PORT`, `OPENCODE_URL` and the
other variables as in AGENTS.md "Configuration"). A rebuild replaces `dist/`; restart the unit
after it. Open pages notice the new build and reload.

## 2. Pick the hostname

Replace `REPLACE-ME.example` in `deploy/vltra-next.service` (`VLTRA_OPENCODE_WEB_URL`) with the
name you choose, and `REPLACE-ME` in `VLTRA_LAUNCHER_ROOTS` with `vltra.service`'s own roots
(`systemctl --user cat vltra`); both are host-specific, so this public repo keeps placeholders.
Install a filled-in copy rather than editing this file. Then add the site to the host's Caddy configuration beside the live one, with its
DNS record and the Caddy test's list of sites (the host's runbook, "Add a permanent site"):

```caddyfile
REPLACE-ME.example {
	import <the certificate snippet the other sites use>
	reverse_proxy 127.0.0.1:3945 {
		# Hold requests through the server's restart instead of 502.
		lb_try_duration 5s
		# A reload keeps proxied OpenCode WebSockets open instead of cutting them.
		stream_close_delay 5m
	}
}
```

Validate the configuration and reload Caddy as the runbook says.

## 3. Install and start

```bash
mkdir -p ~/.local/state/vltra-next
cp ~/.local/state/vltra/settings.json ~/.local/state/vltra-next/   # optional: same shortcuts
cp <the filled-in copy> ~/.config/systemd/user/vltra-next.service
systemctl --user daemon-reload
systemctl --user enable --now vltra-next
systemctl --user status vltra-next; journalctl --user -u vltra-next -n 50
curl -s http://127.0.0.1:3945/api/vltra | jq .connection
```

## 4. Pair each browser

At `VLTRA_OPENCODE_WEB_URL`, open a session and click **Connect to OpenCode**. If that fails,
choose **Try again**. To pair separately, open the link printed by:

```bash
opencode pair --url https://REPLACE-ME.example
```

## Stop or remove

```bash
systemctl --user stop vltra-next                 # stop it (exits 143 within 3 s)
systemctl --user disable --now vltra-next        # and keep it from starting at login
rm ~/.config/systemd/user/vltra-next.service && systemctl --user daemon-reload
```

Then remove the Caddy block, the DNS record and the `stable` entry. The state in
`~/.local/state/vltra-next/` is the new instance's alone; delete it when you no longer need it.
