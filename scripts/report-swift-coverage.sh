#!/usr/bin/env bash
# Summarize the profile from SwiftPM's selected build, including its target triple.
set -euo pipefail

coverage_json=${1:?Pass the JSON path from swift test --show-codecov-path}
coverage_dir=$(dirname "$coverage_json")
package=$(basename "$coverage_json" .json)
product="${package}PackageTests"
profile="$coverage_dir/default.profdata"
binary="$coverage_dir/../$product.xctest/Contents/MacOS/$product"

unavailable() {
  printf 'Swift coverage report unavailable: %s\n' "$1" >&2
  exit 1
}

[[ -s "$profile" ]] || unavailable "missing or empty profile at $profile"
[[ -f "$binary" ]] || unavailable "missing test executable at $binary"

diagnostics=$(mktemp -t th-swift-coverage)
trap 'rm -f "$diagnostics"' EXIT

if ! report=$(xcrun llvm-cov report "$binary" -instr-profile "$profile" 2>"$diagnostics"); then
  head -c 4096 "$diagnostics" >&2
  unavailable "llvm-cov could not read the test executable and profile"
fi

if ! grep -Eq '^TOTAL[[:space:]]' <<< "$report"; then
  unavailable "llvm-cov output is missing the TOTAL row"
fi
grep -E '^Filename|Sources/TokenHorizon|^TOTAL[[:space:]]' <<< "$report"
