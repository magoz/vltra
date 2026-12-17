#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

# A preview or development checkout must never rebuild or restart the live instance.
if [[ $(systemctl --user show vltra.service -p WorkingDirectory --value) != "$(pwd -P)" ]]; then
  echo 'Run pnpm ship in vltra.service’s WorkingDirectory.' >&2
  exit 1
fi

# The running server reads the client and BUILD_ID from disk on every request.
# Serialize the shared Rune build and exchange the entire release in one rename.
gitdir=$(git rev-parse --absolute-git-dir)
exec 9>"$gitdir/vltra-ship.lock"
flock -n 9 || { echo 'Another ship is running.' >&2; exit 1; }
pnpm rune:build
stage=$(mktemp -d "$gitdir/vltra-release.XXXXXXXX")
pnpm client:build --outDir "$stage/client"
pnpm server:build --outDir "$stage/server"
[[ -s $stage/BUILD_ID && -s $stage/client/index.html && -s $stage/server/main.js ]]
echo "Previous release after exchange: $stage"
mv --exchange --no-copy -T "$stage" dist
if ! systemctl --user restart vltra.service; then
  mv --exchange --no-copy -T "$stage" dist
  systemctl --user restart vltra.service
  exit 1
fi
