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
trap 'rm -rf -- "$stage"' EXIT
pnpm client:build --outDir "$stage/client"
pnpm server:build --outDir "$stage/server"
[[ -s $stage/BUILD_ID && -s $stage/client/index.html && -s $stage/server/main.js ]]
# From the exchange until health is known the stage may be the only working copy.
trap - EXIT
mv --exchange --no-copy -T "$stage" dist
ready() {
  local version
  version=$(curl -fsS --max-time 3 --retry 5 --retry-connrefused --retry-max-time 15 \
    "http://127.0.0.1:${VLTRA_PORT:-3940}/api/vltra/version") || return 1
  [[ $version == "{\"build\":\"$(<dist/BUILD_ID)\"}" ]]
}
if ! systemctl --user restart vltra.service || ! ready; then
  echo 'Startup failed; restoring previous release.' >&2
  mv --exchange --no-copy -T "$stage" dist
  trap 'rm -rf -- "$stage"' EXIT
  systemctl --user restart vltra.service
  exit 1
fi
previous=$gitdir/vltra-previous
if [[ -d $previous ]]; then
  mv --exchange --no-copy -T "$stage" "$previous"
  rm -rf -- "$stage"
else
  mv -T "$stage" "$previous"
fi
echo "Previous release: $previous"
