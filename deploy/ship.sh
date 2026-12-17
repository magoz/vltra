#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

# A preview or development checkout must never rebuild or restart the live instance.
if [[ $(systemctl --user show vltra.service -p WorkingDirectory --value) != "$(pwd -P)" ]]; then
  echo 'Run pnpm ship in vltra.service’s WorkingDirectory.' >&2
  exit 1
fi

pnpm rune:build
pnpm build:app
systemctl --user restart vltra.service
