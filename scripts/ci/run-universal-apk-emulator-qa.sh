#!/usr/bin/env bash
set -Eeuo pipefail

APP_ID="com.cinematicaistudio.novelengine"
ACTIVITY="$APP_ID/.MainActivity"
REPORT_DIR="qa-report"
ADB_RETRIES=3
ADB_DEFAULT_TIMEOUT=15
ADB_LONG_TIMEOUT=30
mkdir -p "$REPORT_DIR"
QA_FAILED=0

log() { printf '[qa] %s\n' "$*"; }
fail() { printf '::error::%s\n' "$*" >&2; QA_FAILED=1; }

ensure_adb_device() {
  local attempt state
  for attempt in 1 2 3; do
    state="$(timeout 5s adb get-state 2>&1 || true)"
    if [[ "$state" == "device" ]]; then return 0; fi
    log "ADB device state unavailable (attempt $attempt/$ADB_RETRIES): $state"
    timeout 8s adb reconnect offline >/dev/null 2>&1 || true
    if [[ "$attempt" -ge 2 ]]; then
      timeout 8s adb kill-server >/dev/null 2>&1 || true
      timeout 8s adb start-server >/dev/null 2>&1 || true
    fi
    sleep "$attempt"
  done
  return 1
}

adb_run() {
  local duration="$ADB_DEFAULT_TIMEOUT"
  if [[ "${1:-}" =~ ^[0-9]+$ ]]; then duration="$1"; shift; fi
  ensure_adb_device || { log "ADB reconnect failed before: adb $*"; return 125; }
  timeout "${duration}s" adb "$@"
}

record_status() {
  local name="$1" status="$2" detail="$3"
  printf '%s\t%s\t%s\n' "$name" "$status" "$detail" >> "$REPORT_DIR/diagnostic-status.tsv"
}

capture_adb() {
  local name="$1" duration="$2" output="$3"; shift 3
  local rc=0
  if adb_run "$duration" "$@" >"$output" 2>"$output.stderr"; then
    record_status "$name" "PASS" "exit=0"
  else
    rc=$?
    record_status "$name" "FAIL" "exit=$rc"
    printf '[qa] diagnostic %s failed (exit %s); continuing capture\n' "$name" "$rc" >&2
  fi
  return 0
}

capture_diagnostics() {
  local phase="$1"
  capture_adb "device-state-$phase" 10 "$REPORT_DIR/device-state-$phase.txt" get-state
  capture_adb "device-time-$phase" 15 "$REPORT_DIR/device-time-$phase.txt" shell date
  capture_adb "app-pid-$phase" 15 "$REPORT_DIR/app-pid-$phase.txt" shell pidof "$APP_ID"
  capture_adb "activity-$phase" 30 "$REPORT_DIR/activity-$phase.txt" shell dumpsys activity activities
  capture_adb "activity-top-$phase" 30 "$REPORT_DIR/activity-top-$phase.txt" shell dumpsys activity top
  capture_adb "window-$phase" 30 "$REPORT_DIR/window-$phase.txt" shell dumpsys window windows
  capture_adb "uiautomator-$phase" 30 "$REPORT_DIR/uiautomator-$phase.txt" shell uiautomator dump "/sdcard/chicken-ui-$phase.xml"
  capture_adb "ui-pull-$phase" 15 "$REPORT_DIR/ui-pull-$phase.txt" pull "/sdcard/chicken-ui-$phase.xml" "$REPORT_DIR/ui-$phase.xml"
  capture_adb "screenshot-$phase" 30 "$REPORT_DIR/screenshot-$phase.png" exec-out screencap -p
  capture_adb "logcat-$phase" 15 "$REPORT_DIR/logcat-$phase.txt" logcat -d -v threadtime
  capture_adb "crash-logcat-$phase" 15 "$REPORT_DIR/crash-logcat-$phase.txt" logcat -b crash -d -v threadtime
}

wait_for_main_activity() {
  local elapsed=0 state_file="$REPORT_DIR/activity-poll.txt"
  : > "$state_file"
  while (( elapsed < 45 )); do
    if adb_run 15 shell dumpsys activity activities > "$state_file" 2>"$state_file.stderr"; then
      if grep -E 'mResumedActivity|topResumedActivity' "$state_file" | grep -q "$APP_ID"; then
        log "MainActivity resumed after ${elapsed}s"
        return 0
      fi
    fi
    sleep 3
    elapsed=$((elapsed + 3))
  done
  capture_diagnostics "startup-timeout"
  fail "MainActivity did not reach resumed state within 45 seconds."
  return 1
}

check_app_crashes() {
  local phase="$1" pid_file="$REPORT_DIR/app-pid-$phase.txt" pid=""
  pid="$(tr -d '\r\n ' < "$pid_file" 2>/dev/null || true)"
  local log_file="$REPORT_DIR/logcat-$phase.txt"
  [[ -s "$log_file" ]] || return 0
  if [[ -n "$pid" ]] && grep -E "(^|[[:space:]])${pid}([[:space:]]|$)" "$log_file" | grep -E 'FATAL EXCEPTION|Fatal signal [0-9]+' > "$REPORT_DIR/app-crashes-$phase.txt"; then
    fail "Chicken process ($APP_ID, PID $pid) reported a fatal crash; see app-crashes-$phase.txt."
  elif grep -E "$APP_ID.*(FATAL EXCEPTION|Fatal signal [0-9]+)|(FATAL EXCEPTION|Fatal signal [0-9]+).*$APP_ID" "$log_file" > "$REPORT_DIR/app-crashes-$phase.txt"; then
    fail "Chicken package reported a fatal crash; see app-crashes-$phase.txt."
  else
    printf 'No package/PID-scoped fatal crash detected.\n' > "$REPORT_DIR/app-crashes-$phase.txt"
  fi
}

cleanup_emulator() {
  local pids pid forced=0
  log "Requesting graceful emulator shutdown"
  timeout 8s adb emu kill >/dev/null 2>&1 || true
  pids="$(pgrep -f '[e]mulator.*-avd' || true)"
  for pid in $pids; do
    for _ in $(seq 1 30); do
      kill -0 "$pid" 2>/dev/null || break
      sleep 1
    done
    if kill -0 "$pid" 2>/dev/null; then
      log "Emulator PID $pid did not exit gracefully; force terminating"
      kill "$pid" 2>/dev/null || true
      forced=1
    fi
  done
  if (( forced )); then
    sleep 2
    timeout 8s adb start-server >/dev/null 2>&1 || true
  fi
}
trap cleanup_emulator EXIT

# Instrumentation validates real SQLCipher open/reopen and encrypted-file headers.
(
  cd android
  bash ./gradlew --no-daemon connectedDebugAndroidTest
)

adb_run 30 install -r android/app/build/outputs/apk/debug/app-debug.apk
adb_run 15 shell am force-stop "$APP_ID"
adb_run 15 shell am start -n "$ACTIVITY"
wait_for_main_activity || true
capture_diagnostics "online"
if ! grep -E 'mResumedActivity|topResumedActivity' "$REPORT_DIR/activity-online.txt" | grep -q "$APP_ID"; then
  fail "Launcher activity is not resumed in online state."
fi
if ! grep -q "package=\"$APP_ID\"" "$REPORT_DIR/ui-online.xml" 2>/dev/null; then
  fail "Online UI hierarchy does not contain the Chicken package."
fi
[[ -s "$REPORT_DIR/screenshot-online.png" ]] || fail "Online screenshot is missing or empty."
check_app_crashes "online"

# Disable connectivity only inside the emulator.
adb_run 15 shell svc wifi disable
adb_run 15 shell svc data disable
adb_run 15 shell settings put global airplane_mode_on 1
adb_run 15 shell am broadcast -a android.intent.action.AIRPLANE_MODE --ez state true
sleep 5
AIRPLANE_MODE="$(adb_run 15 shell settings get global airplane_mode_on | tr -d '\r')"
[[ "$AIRPLANE_MODE" == "1" ]] || fail "Airplane mode was not enabled."
capture_diagnostics "offline"
if ! grep -E 'mResumedActivity|topResumedActivity' "$REPORT_DIR/activity-offline.txt" | grep -q "$APP_ID"; then
  fail "App did not remain resumed while offline."
fi
if ! grep -q "package=\"$APP_ID\"" "$REPORT_DIR/ui-offline.xml" 2>/dev/null; then
  fail "Offline UI hierarchy does not contain the Chicken package."
fi
[[ -s "$REPORT_DIR/screenshot-offline.png" ]] || fail "Offline screenshot is missing or empty."
check_app_crashes "offline"

cat > "$REPORT_DIR/summary.md" <<REPORT
# Universal APK QA

- Emulator: Android API 33 / x86_64 / Google APIs (headless; SwiftShader)
- ADB: bounded command timeouts, device-state checks and up to 3 reconnect attempts
- Diagnostics: each capture records an independent status and continues after failures
- Startup: MainActivity resumed-state polling with a 45-second ceiling
- Instrumentation: connectedDebugAndroidTest (SQLCipher open/reopen and encrypted-file header assertion)
- Offline: Wi-Fi/mobile data disabled and airplane mode verified
- Crash scope: Chicken package/PID only
- Gemini API: not called; no Gemini/API key secret is configured in this workflow
- Diagnostic statuses: diagnostic-status.tsv
REPORT

if (( QA_FAILED )); then
  fail "Universal APK QA failed; inspect qa-report/summary.md and diagnostic-status.tsv."
  exit 1
fi
log "Universal APK QA passed."
