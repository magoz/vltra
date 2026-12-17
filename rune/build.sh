#!/usr/bin/env bash
# Use the release's workspace dependencies, wasm flags, fonts and Rust toolchain together.
set -euo pipefail
cd "$(dirname "$0")/.."
root=$PWD
if [[ -x ${HOME}/.cache/vltra-rune/cargo/bin/cargo && -z ${CARGO_HOME:-} ]]; then
  export CARGO_HOME=$HOME/.cache/vltra-rune/cargo RUSTUP_HOME=$HOME/.cache/vltra-rune/rustup
  export PATH=$CARGO_HOME/bin:$HOME/.cache/vltra-rune:$PATH
fi
export RAYON_NUM_THREADS=${RAYON_NUM_THREADS:-3}
rev=9399e28ed575268f8fedd04d790b7c32c0352b54
repo=${OPENCODE_REPO:-$root/../opencode}
cache=$root/node_modules/.cache/vltra-rune/$rev
if [[ ! -f $cache/extracted ]]; then
  mkdir -p "$cache"
  git -C "$repo" archive "$rev" packages/desktop | tar -xf - -C "$cache"
  touch "$cache/extracted"
fi
cd "$cache/packages/desktop"
mkdir -p pane/src
cp "$root/rune/Cargo.toml" "$root/rune/Cargo.lock" pane/
cp "$root/rune/src/lib.rs" pane/src/
cargo build --locked --manifest-path pane/Cargo.toml --target wasm32-unknown-unknown -j 4
out=$root/public/rune
wasm-bindgen --target web --out-dir "$out" --out-name vltra pane/target/wasm32-unknown-unknown/debug/vltra_pane.wasm
mkdir -p "$out/fonts"
cp apps/web/fonts/{InterVariable,OpenMono-Regular,OpenMono-Bold,OpenMono-Italic}.woff2 "$out/fonts/"
git -C "$repo" show "$rev:LICENSE" > "$out/opencode-license.txt"
cp "$root/rune/rune-license.txt" "$out/"
