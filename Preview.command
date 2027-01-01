#!/bin/sh
# macOS shortcut for a prepared checkout. Never installs or downloads anything.
set -eu
umask 077
cd "$(dirname "$0")"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
export DINEROD_BIN="${DINEROD_BIN:-$PWD/output/bin/dinerod}"
export SV2_POOL_BIN="${SV2_POOL_BIN:-$PWD/output/bin/dinero-sv2-pool}"
if ! command -v node >/dev/null 2>&1 || ! test -x "$DINEROD_BIN" ||
   ! test -x "$SV2_POOL_BIN" || ! test -f web/pkg/dinero_web_miner_bg.wasm ||
   ! test -f node_modules/ws/package.json; then
    printf '%s\n' 'This checkout needs the local test binaries and browser build described in README.md.'
    exit 1
fi
printf '%s\n' 'Starting an isolated Dinero test chain. Press Control-C in this window to close it.'
if [ "${1:-}" = "--no-open" ]; then
    exec node scripts/lab.mjs
fi
exec node scripts/lab.mjs --open
