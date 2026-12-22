#!/usr/bin/env bash
# Starts the night runner detached from this terminal, then follows the night here.
# A closed terminal, Ctrl-C or a restarted session stops only the following, never the night.
# Keep this terminal open all night anyway: while it is attached, WSL stays up.
#
#   bin/night-run.sh <hours> [night-shift.sh options, e.g. --chaos 3 --mode check]
set -u
REPO="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO"
NH="${NIGHT_HIRE_WORK_DIR:-$HOME/.night-hire}"
RUNS="${NIGHT_HIRE_RUNS_DIR:-$REPO/runs}"
mkdir -p "$NH"

if pgrep -f "bin/night-shift.sh" >/dev/null; then
  echo "A night is already running: following it."
else
  setsid nohup bin/night-shift.sh "$@" >"$NH/supervisor-stdout.log" 2>&1 </dev/null &
  echo "Night started (supervisor pid $!). Following it; Ctrl-C stops only this view."
fi

# Wait for the shift to name the night, then follow the supervisor's notes and the night log together.
for _ in $(seq 1 60); do
  NIGHT="$(python3 -c "import json,sys; print(json.load(open(sys.argv[1]))['nightId'])" "$NH/shift.json" 2>/dev/null)"
  [[ -n "$NIGHT" ]] && [[ -f "$RUNS/$NIGHT/night-shift.log" ]] && break
  sleep 2
done
exec tail -n 40 -F "$NH/supervisor.log" "$RUNS/${NIGHT:-unknown}/night-shift.log"
