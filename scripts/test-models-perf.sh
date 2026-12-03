#!/bin/bash
# Check the Models tab's focused XCTest suites and their measured budgets.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
log=$(mktemp "${TMPDIR:-/tmp}/token-horizon-models-perf.XXXXXX")
trap 'rm -f "$log"' EXIT

swift test "$@" --package-path "$root/clients/macos" \
    --filter 'ModelsPipelinePerfTests|ScopeCountsCachingTests' 2>&1 | tee "$log"
python3 "$root/scripts/check-models-perf.py" "$log"
