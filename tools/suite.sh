#!/usr/bin/env bash
# Full test suite, run in parallel. Usage: tools/suite.sh [log dir=suite-out] [calibration matches=20000]
# Tests run in three groups; the calibration runs as three parts (1-2 match checks, 3-6 fixed-size checks, 7 ten
# seasons) so no part waits on another. Each job has a time limit (SUITE_LIMIT seconds, default 7200).
# engine-equiv is left out: it compares against an older copy of src/core (node test/engine-equiv.mjs <old> [N]).
# Prints one line a job and every FAIL line; exits 1 if anything failed or timed out.
cd "$(dirname "$0")/.." || exit 1
OUT=${1:-suite-out}; N=${2:-20000}; LIMIT=${SUITE_LIMIT:-7200}
mkdir -p "$OUT"
grp() { for t in "$@"; do timeout "$LIMIT" node "test/$t.mjs" > "$OUT/$t.log" 2>&1; echo "$t exit $?"; grep -E "^FAIL" "$OUT/$t.log" | head -3; done; }
cal() { timeout "$LIMIT" node test/calibrate.mjs "$1" "$2" > "$OUT/calibrate-$2.log" 2>&1; echo "calibrate $2 exit $?"; grep -E "^FAIL" "$OUT/calibrate-$2.log"; }
grp analysis assistant availability breakdown career cup fairness finance matchday commercial infra strategy exploits > "$OUT/g1.txt" 2>&1 &
grp fixed formations highlights injury invert live negotiation quick reports save season > "$OUT/g2.txt" 2>&1 &
grp manager shape shotbook tactics-custom events ui > "$OUT/g3.txt" 2>&1 &
cal "$N" 1-2 > "$OUT/c1.txt" 2>&1 &
cal 0 3-6 > "$OUT/c2.txt" 2>&1 &
cal 0 7 > "$OUT/c3.txt" 2>&1 &
wait
cat "$OUT"/g?.txt "$OUT"/c?.txt | tee "$OUT/summary.txt"
! grep -qE "exit [^0]|^FAIL" "$OUT/summary.txt"
