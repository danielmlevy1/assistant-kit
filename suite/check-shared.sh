#!/usr/bin/env bash
# Checks that this repo's copies of the suite's shared files match the master
# copies in danielmlevy1/assistant-kit (suite/). Every app's CI runs it:
#
#   curl -fsSL https://raw.githubusercontent.com/danielmlevy1/assistant-kit/main/suite/check-shared.sh -o check-shared.sh && bash check-shared.sh
#
# (Download first: piping curl into bash would pass when the download fails.)
# Add --fix to copy the masters over the local copies.
# To change a shared file: edit the master here, merge, then run --fix in each repo.
set -euo pipefail
BASE="${SUITE_SHARED_BASE:-https://raw.githubusercontent.com/danielmlevy1/assistant-kit/main/suite}"
FIX=0; [ "${1:-}" = "--fix" ] && FIX=1

# master file name | path in an app repo | required in every repo?
SHARED=(
  "LAUNCHER-INTEGRATION.md|LAUNCHER-INTEGRATION.md|yes"
  "auth-handoff.tsx|app/_components/auth-handoff.tsx|no"   # cookie-auth apps only
)

tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
fail=0
for row in "${SHARED[@]}"; do
  IFS='|' read -r master local required <<<"${row%%#*}"
  required="${required// /}"
  if [ ! -f "$local" ]; then
    if [ "$required" = "yes" ] && [ $FIX -eq 0 ]; then echo "::error file=$local::Missing. Copy it from assistant-kit suite/$master."; fail=1; continue; fi
    [ "$required" != "yes" ] && continue
  fi
  curl -fsSL "$BASE/$master" -o "$tmp/$master"
  if [ $FIX -eq 1 ]; then cp "$tmp/$master" "$local"; echo "updated $local"; continue; fi
  if diff -u "$tmp/$master" "$local" >"$tmp/diff"; then
    echo "ok  $local"
  else
    cat "$tmp/diff"
    echo "::error file=$local::This copy differs from the master in danielmlevy1/assistant-kit (suite/$master). Change the master there, then copy it here (check-shared.sh --fix)."
    fail=1
  fi
done
exit $fail
