#!/usr/bin/env bash
# Night Hire supervisor: runs the shift unattended until the end time, restarts it after a crash or a planned kill,
# writes the morning report every hour, pushes the night's evidence to GitHub every 30 minutes, and at the end posts
# the morning report as a GitHub issue.
#
#   bin/night-shift.sh <hours> [--chaos <n>] [--mode fix|check] [--continue]
#
# --chaos n   arms n planned `kill -9`s of the running shift at random times (40 min after start to 40 min before the end),
#             each one waiting until the crew is mid-work. The plan is written to runs/<night>/chaos-plan.json.
# --continue  keep the current night (after a supervisor restart); by default a new night starts.
set -u
REPO="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO"
TSX="$REPO/node_modules/.bin/tsx"   # the project's own tsx: npx could install packages on the fly
export PATH="$HOME/.local/bin:$PATH"
NH="${NIGHT_HIRE_WORK_DIR:-$HOME/.night-hire}"   # tests point these at a scratch folder
RUNS="${NIGHT_HIRE_RUNS_DIR:-$REPO/runs}"
mkdir -p "$NH"
SUPLOG="$NH/supervisor.log"
say() { echo "[$(TZ=Asia/Kolkata date '+%F %T IST')] $*" | tee -a "$SUPLOG"; }

# Secrets: loaded into the environment, never printed.
# Tracing (bash -x) is switched off while the keys load, so they can never reach a terminal or a log.
case $- in *x*) NH_XTRACE=1; set +x ;; *) NH_XTRACE=0 ;; esac
if [[ -f "$HOME/.config/night-hire/secrets.env" ]]; then
  set -a; . "$HOME/.config/night-hire/secrets.env"; set +a
fi
export GH_TOKEN="${GITHUB_TOKEN:-}"
[[ "$NH_XTRACE" = 1 ]] && set -x

HOURS="${1:?usage: bin/night-shift.sh <hours> [--chaos n] [--mode fix|check] [--continue]}"; shift
CHAOS=0; MODE="fix"; CONTINUE=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --chaos) CHAOS="$2"; shift 2 ;;
    --mode) MODE="$2"; shift 2 ;;
    --continue) CONTINUE=1; shift ;;
    *) shift ;;
  esac
done

START=$(date +%s)
ENDS_AT=$(python3 -c "import sys; print(int($START + float(sys.argv[1]) * 3600))" "$HOURS")
[[ "$CONTINUE" = 1 ]] || rm -f "$NH/shift.json"   # a new night gets a new night id
printf '{"startedAt": %s, "endsAt": %s, "mode": "%s", "chaos": %s}\n' "$START" "$ENDS_AT" "$MODE" "$CHAOS" > "$NH/supervisor.json"
say "supervisor up: ${HOURS} h, mode ${MODE}, chaos ${CHAOS}, ends $(TZ=Asia/Kolkata date -d "@$ENDS_AT" '+%a %T IST')"

night_id() { python3 -c "import json,sys; print(json.load(open(sys.argv[1]))['nightId'])" "$NH/shift.json" 2>/dev/null; }
note() { "$TSX" src/cli.ts note "$1" "$2" >/dev/null 2>&1 || say "note failed: $1 $2"; }
remaining_hours() { python3 -c "import time,sys; print(max(0.0, (int(sys.argv[1]) - time.time()) / 3600))" "$ENDS_AT"; }

push_evidence() {
  local night ev
  night="$(night_id)" || return 0
  [[ -n "$night" ]] && [[ -d "$RUNS/$night" ]] || return 0
  ev="$NH/evidence"
  if [[ ! -d "$ev/.git" ]]; then git clone -q "$(git -C "$REPO" remote get-url origin)" "$ev" || { say "evidence clone failed"; return 0; }; fi
  git -C "$ev" fetch -q origin 2>/dev/null || true
  if git -C "$ev" rev-parse --verify -q "evidence/$night" >/dev/null; then
    git -C "$ev" checkout -q "evidence/$night"
  elif git -C "$ev" ls-remote --exit-code --heads origin "evidence/$night" >/dev/null 2>&1; then
    git -C "$ev" fetch -q origin "evidence/$night" && git -C "$ev" checkout -q -B "evidence/$night" FETCH_HEAD
  else
    # A branch of its own (no shared history with main) that holds only runs/<night>/.
    git -C "$ev" checkout -q --orphan "evidence/$night"
    git -C "$ev" rm -r -q -f --cached . >/dev/null 2>&1
    find "$ev" -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +
  fi
  mkdir -p "$ev/runs/$night"
  cp -r "$RUNS/$night/." "$ev/runs/$night/"
  git -C "$ev" add -f "runs/$night"   # -f: *.log is ignored elsewhere in the repo
  git -C "$ev" commit -q -m "evidence: $(TZ=Asia/Kolkata date '+%H:%M IST')" >/dev/null 2>&1 || return 0
  if git -C "$ev" push -q origin "evidence/$night" 2>>"$SUPLOG"; then say "evidence pushed to evidence/$night"; else say "evidence push failed"; fi
}

write_report() { "$TSX" src/cli.ts report >/dev/null 2>>"$SUPLOG" || say "report failed"; }

# Housekeeping: report every 60 min, evidence every 30 min.
housekeeping() {
  local tick=0
  while [[ "$(date +%s)" -lt "$ENDS_AT" ]]; do
    sleep 60; tick=$((tick + 1))
    [[ $((tick % 30)) -eq 0 ]] && push_evidence
    [[ $((tick % 60)) -eq 0 ]] && write_report
  done
}

# Chaos: planned kill -9s of the whole shift process group, each while the crew is mid-work.
chaos() {
  local edge night times t k=0 pgid age waited last_kill=0
  edge=$(( ${NH_CHAOS_EDGE_MIN:-40} * 60 ))
  times=$(python3 -c "import random,sys; s,e,n=int(sys.argv[1]),int(sys.argv[2]),int(sys.argv[3]); print(' '.join(str(x) for x in sorted(random.randint(s,e) for _ in range(n))) if e>s else '')" "$((START + edge))" "$((ENDS_AT - edge))" "$CHAOS")
  for _ in $(seq 1 60); do night="$(night_id)"; [[ -n "$night" ]] && [[ -d "$RUNS/$night" ]] && break; sleep 5; done
  python3 -c "import json,sys,time; t=[int(x) for x in sys.argv[2].split()]; json.dump({'armedAt': time.strftime('%Y-%m-%dT%H:%M:%S%z'), 'kills': [time.strftime('%Y-%m-%dT%H:%M:%S%z', time.localtime(x)) for x in t]}, open(sys.argv[1], 'w'), indent=1)" "$RUNS/${night:-unknown}/chaos-plan.json" "$times" 2>/dev/null || true
  say "chaos plan armed: $(for t in $times; do TZ=Asia/Kolkata date -d "@$t" '+%T'; done | tr '\n' ' ')"
  for t in $times; do
    k=$((k + 1))
    while [[ "$(date +%s)" -lt "$t" || "$(date +%s)" -lt $((last_kill + 600)) ]]; do sleep 5; done   # 10 min apart at least
    waited=0
    # Wait until a check has been in its container step for a few seconds (the night log's last line is its "3/5 plan"),
    # so the kill cuts off real work and the restart has to resume it. After round 1 the crew can be idle for a while
    # between re-checks, so this waits up to an hour, but never into the last 20 minutes.
    while [[ $waited -lt 3600 && "$(date +%s)" -lt $((ENDS_AT - 1200)) ]]; do
      night="$(night_id)"
      last="$(tail -n 1 "$RUNS/$night/night-shift.log" 2>/dev/null)"
      age=$(( $(date +%s) - $(stat -c %Y "$RUNS/$night/night-shift.log" 2>/dev/null || echo 0) ))
      [[ "$age" -ge 4 && "$age" -lt 600 && "$last" == *"  STEP  "*" 3/5 "* ]] && break
      sleep 1; waited=$((waited + 1))
    done
    pgid="$(cat "$NH/shift.pid" 2>/dev/null)"
    if [[ -n "$pgid" ]] && kill -0 "$pgid" 2>/dev/null; then
      kill -9 -- "-$pgid" 2>/dev/null
      last_kill=$(date +%s)
      say "CHAOS: planned kill -9 #$k of process group $pgid"
      note CHAOS "planned kill -9 #$k at $(TZ=Asia/Kolkata date '+%T IST') (process group $pgid; last step before the kill: ${last##*  })"
    fi
  done
}

cleanup() {
  local pgid; pgid="$(cat "$NH/shift.pid" 2>/dev/null)"
  [[ -n "$pgid" ]] && kill -TERM -- "-$pgid" 2>/dev/null
  jobs -p | xargs -r kill 2>/dev/null
}
trap 'say "supervisor stopped by a signal"; cleanup; exit 130' INT TERM

housekeeping & HK=$!
if [[ "$CHAOS" -gt 0 ]]; then chaos & CH=$!; fi

# Main loop: keep a shift running until the end time.
while [[ "$(date +%s)" -lt "$ENDS_AT" ]]; do
  H="$(remaining_hours)"
  setsid "$TSX" src/cli.ts shift --hours "$H" --mode "$MODE" >>"$NH/shift-output.log" 2>&1 &
  PID=$!
  echo "$PID" > "$NH/shift.pid"
  say "shift started (pid/pgid $PID, $(printf '%.2f' "$H") h left)"
  wait "$PID"; RC=$?
  if [[ "$(date +%s)" -lt "$ENDS_AT" ]]; then
    say "shift ended early (exit $RC); restarting in 10 s"
    note RESTART "shift process ended (exit $RC); supervisor restarts it in 10 s"
    sleep 10
  fi
done
rm -f "$NH/shift.pid"

say "shift window over: final report, evidence, morning issue"
write_report
push_evidence
NIGHT="$(night_id)"
if [[ -n "$NIGHT" ]] && [[ -f "$RUNS/$NIGHT/morning-report.md" ]] && [[ "${NH_NO_ISSUE:-0}" != 1 ]]; then
  if gh issue create --repo Maaadhavq/night-hire --title "Morning report, $(TZ=Asia/Kolkata date '+%a %d %b %Y')" \
      --body-file "$RUNS/$NIGHT/morning-report.md" >>"$SUPLOG" 2>&1; then
    say "morning report posted as a GitHub issue"
  else
    say "could not post the morning report issue"
  fi
fi
kill "$HK" ${CH:-} 2>/dev/null
say "supervisor done"
