#!/bin/bash
cd "$1" || exit 2
run() {
  local out; out=$(DY_FAKE_NOW="$2" TZ="$3" node --import ./test/hermetic.mjs --import "$4" --test test/*.test.mjs 2>&1)
  local pass fail; pass=$(echo "$out" | grep -E '^ℹ pass ' | awk '{print $3}'); fail=$(echo "$out" | grep -E '^ℹ fail ' | awk '{print $3}')
  echo "$1 | fake=$2 TZ=$3 | pass=$pass fail=$fail"
  if [ "$fail" != "0" ]; then echo "$out" | grep -E '^✖' | sort -u | head -8 | cut -c1-240; fi
}
SHIM="$2"
run "real clock"          ""                          "Asia/Shanghai" "$SHIM"
run "1 Oct 00:05"         "2026-10-01T00:05:00+08:00" "Asia/Shanghai" "$SHIM"
run "7 Oct"               "2026-10-07T12:00:00+08:00" "Asia/Shanghai" "$SHIM"
run "1 Nov"               "2026-11-01T09:00:00+08:00" "Asia/Shanghai" "$SHIM"
run "31 Dec 23:58"        "2026-12-31T23:58:00+08:00" "Asia/Shanghai" "$SHIM"
run "1 Jan 2027"          "2027-01-01T00:10:00+08:00" "Asia/Shanghai" "$SHIM"
run "1 Mar 2027"          "2027-03-01T00:30:00+08:00" "Asia/Shanghai" "$SHIM"
run "7 Jul 2027"          "2027-07-07T07:07:07+08:00" "Asia/Shanghai" "$SHIM"
run "leap day 2028"       "2028-02-29T12:00:00+08:00" "Asia/Shanghai" "$SHIM"
run "UTC is yesterday"    "2026-11-30T17:30:00+00:00" "UTC" "$SHIM"
run "Los Angeles"         "2026-10-15T22:00:00-07:00" "America/Los_Angeles" "$SHIM"
echo "sweep done"
