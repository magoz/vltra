#!/usr/bin/env bash
# Use the release's workspace dependencies, wasm flags, fonts and Rust toolchain together.
set -euo pipefail
cd "$(dirname "$0")/.."
root=$PWD
if [[ -x ${HOME}/.cache/vltra-rune/cargo/bin/cargo && -z ${CARGO_HOME:-} ]]; then
  export CARGO_HOME=$HOME/.cache/vltra-rune/cargo RUSTUP_HOME=$HOME/.cache/vltra-rune/rustup
  export PATH=$CARGO_HOME/bin:$HOME/.cache/vltra-rune:$HOME/.cache/vltra-rune/powershell:$PATH
fi
export RAYON_NUM_THREADS=${RAYON_NUM_THREADS:-3}
rev=a448ad5c1c124f63b3395a2099a9f19269282247
export OPENCODE_RUNE_VERSION=2.6.4 OPENCODE_RUNE_BUILD_CHANNEL=stable
repo=${OPENCODE_REPO:-$root/../opencode}
cache=$root/node_modules/.cache/opencode-web/$rev
mkdir -p "$cache"
patch=$root/rune/session.patch
digest=$(sha256sum < "$patch")
if [[ ! -f $cache/applied || $(<"$cache/applied") != "$digest" ]]; then
  rm -f "$cache/applied"
  # Invalidate Cargo inputs even if a hunk was removed (the archive's mtimes predate the build).
  git -C "$repo" archive "$rev" packages/desktop | tar -mxf - -C "$cache"
  patch --batch --forward --fuzz=0 -p1 -d "$cache/packages/desktop" < "$patch"
  printf '%s\n' "$digest" > "$cache/applied"
fi
cd "$cache/packages/desktop"
export CARGO_BUILD_JOBS=${CARGO_BUILD_JOBS:-4}
export CARGO_PROFILE_RELEASE_LTO=false CARGO_PROFILE_RELEASE_CODEGEN_UNITS=64
out=$root/public/rune
pwsh -NoProfile -File scripts/web.ps1 -FastRelease -NoServe -Out "$out"
# Vltra owns pairing, browser history and the service worker.
rm "$out/sw.js" "$out/boot.js" "$out/index.html"
cp "$root/rune/rune-license.txt" "$root/rune/pane.html" "$out/"
