#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

# A preview or development checkout must never rebuild or restart the live instance.
unit=vltra.service
if [[ ${VLTRA_SHIP_PREVIEW:-} == 1 ]]; then
  unit=vltra-v2.service
  : "${VLTRA_PORT:?Set the preview port}"
fi
if [[ $(systemctl --user show "$unit" -p WorkingDirectory --value) != "$(pwd -P)" ]]; then
  echo "Run pnpm ship in $unit’s WorkingDirectory." >&2
  exit 1
fi

# The running server reads the client and BUILD_ID from disk on every request.
# Serialize the shared Rune build and exchange the entire release in one rename.
gitdir=$(git rev-parse --absolute-git-dir)
exec 9>"$gitdir/vltra-ship.lock"
flock -n 9 || { echo 'Another ship is running.' >&2; exit 1; }
stage=$(mktemp -d "$gitdir/vltra-release.XXXXXXXX")
trap 'rm -rf -- "$stage"' EXIT
if [[ -n ${VLTRA_PREBUILT:-} ]]; then
  # Ship the tested bytes during coordinated downtime, without rebuilding Rust on the host.
  [[ -z $(git status --porcelain) && $(<"$VLTRA_PREBUILT/COMMIT") == "$(git rev-parse HEAD)" ]]
  cp -a "$VLTRA_PREBUILT/dist/." "$stage/"
  (cd "$stage" && sha256sum --quiet -c "$VLTRA_PREBUILT/SHA256SUMS")
else
  pnpm rune:build
  pnpm client:build --outDir "$stage/client"
  pnpm server:build --outDir "$stage/server"
fi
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
if ! systemctl --user restart "$unit" || ! ready; then
  echo 'Startup failed; restoring previous release.' >&2
  mv --exchange --no-copy -T "$stage" dist
  trap 'rm -rf -- "$stage"' EXIT
  systemctl --user restart "$unit"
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
