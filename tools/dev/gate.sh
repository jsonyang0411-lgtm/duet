#!/bin/bash
# gate.sh <dir> <test files...>: runs the files under the hermetic loader in <dir>; exit 0 only when the run says "fail 0" AND node exited 0. Prints the summary lines.
dir="$1"; shift
cd "$dir" || exit 2
out=$(node --import ./test/hermetic.mjs --test "$@" 2>&1); code=$?
echo "$out" | grep -E '^(ℹ (tests|pass|fail|skipped))|^✖' | head -12
if [ $code -ne 0 ] || ! echo "$out" | grep -q '^ℹ fail 0$'; then echo "GATE FAILED (node exit $code)"; exit 1; fi
echo "gate ok"
