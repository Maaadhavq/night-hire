#!/usr/bin/env bash
# Starts the night runner detached from this terminal, then follows the night here.
# A closed terminal, Ctrl-C or a restarted session stops only the following, never the night.
# On WSL something must stay attached all night, or WSL shuts down: keep this terminal open. A terminal inside an app
# that updates itself overnight closes with it (that ended the night of 22 Dec after 2 h 26 min), so on Windows start
# it as a process of its own, from PowerShell:
#   Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{CommandLine='wsl.exe -d Ubuntu --cd /home/<you>/night-hire -- bash bin/night-run.sh 6.5 --chaos 3'}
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
tail -n 40 -F "$NH/supervisor.log" "$RUNS/${NIGHT:-unknown}/night-shift.log" &
VIEW=$!
trap 'kill "$VIEW" 2>/dev/null' EXIT
# Stays (and keeps WSL up) for exactly as long as the night runs.
while pgrep -f "bin/night-shift.sh" >/dev/null; do sleep 5; done
sleep 2
