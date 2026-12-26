#!/usr/bin/env bash
# Redeploy the configured household from this checkout. No credentials on the command line.
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ -x runtime/node/bin/node ]]; then
  export PATH="$PWD/runtime/node/bin:$PATH"
fi
export WRANGLER_SEND_METRICS=false
if command -v wrangler >/dev/null 2>&1; then
  exec node v2/scripts/release.mjs "$@"
fi
exec npm exec --yes --package=wrangler@4.169.1 -- node v2/scripts/release.mjs "$@"
