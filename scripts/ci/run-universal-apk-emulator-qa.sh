#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(pwd)"
REPORT_DIR="$ROOT_DIR/qa-report"
SDK_ROOT="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-/usr/local/lib/android/sdk}}"
AVD_NAME="chicken-api33"
EMULATOR_PORT=5554
BOOT_TIMEOUT_SECONDS=180
BOOT_ATTEMPTS=2
ACCELERATION="auto"
SERIAL="emulator-${EMULATOR_PORT}"

mkdir -p "$REPORT_DIR"

SDKMANAGER="$(find "$SDK_ROOT/cmdline-tools" -type f -name sdkmanager | sort -V | tail -n 1)"
if [[ -z "$SDKMANAGER" ]]; then
  echo "::error::Android sdkmanager was not found under $SDK_ROOT/cmdline-tools."
  exit 1
fi
AVDMANAGER="$(dirname "$SDKMANAGER")/avdmanager"
EMULATOR="$SDK_ROOT/emulator/emulator"
ADB="$SDK_ROOT/platform-tools/adb"
test -x "$AVDMANAGER"
test -x "$EMULATOR"
test -x "$ADB"

echo "Verifying native Apple Silicon Android emulator host..."
test "$(uname -m)" = "arm64"
echo "Apple Silicon ARM64 host detected; Android Emulator will use native Hypervisor Framework acceleration."

AVD_HOME="${ANDROID_AVD_HOME:-$HOME/.android/avd}"
mkdir -p "$AVD_HOME"
export ANDROID_AVD_HOME="$AVD_HOME"

# Keep avdmanager creation and emulator lookup pinned to the same explicit path.
echo "no" | "$AVDMANAGER" create avd \
  --force \
  --name "$AVD_NAME" \
  --package "system-images;android-33;google_apis;arm64-v8a" \
  --device "pixel_2" \
  --path "$AVD_HOME/$AVD_NAME.avd"

test -s "$AVD_HOME/$AVD_NAME.ini"
test -d "$AVD_HOME/$AVD_NAME.avd"

cleanup_emulator() {
  "$ADB" -s "$SERIAL" emu kill >/dev/null 2>&1 || true
  if [[ -n "${EMULATOR_PID:-}" ]]; then
    kill "$EMULATOR_PID" >/dev/null 2>&1 || true
    wait "$EMULATOR_PID" >/dev/null 2>&1 || true
    unset EMULATOR_PID
  fi
  "$ADB" kill-server >/dev/null 2>&1 || true
}

booted=false
for attempt in $(seq 1 "$BOOT_ATTEMPTS"); do
  echo "Starting Android API 33 emulator (attempt $attempt/$BOOT_ATTEMPTS; CPU acceleration: $ACCELERATION; timeout ${BOOT_TIMEOUT_SECONDS}s)..."
  "$ADB" start-server
  "$EMULATOR" \
    -avd "$AVD_NAME" \
    -port "$EMULATOR_PORT" \
    -no-window \
    -no-audio \
    -no-boot-anim \
    -gpu host \
    -accel "$ACCELERATION" \
    -memory 3072 \
    -cores 4 \
    >"$REPORT_DIR/emulator-attempt-$attempt.log" 2>&1 &
  EMULATOR_PID=$!

  deadline=$((SECONDS + BOOT_TIMEOUT_SECONDS))
  while (( SECONDS < deadline )); do
    if ! kill -0 "$EMULATOR_PID" >/dev/null 2>&1; then
      echo "::warning::Emulator process exited during boot attempt $attempt."
      break
    fi

    device_state="$("$ADB" -s "$SERIAL" get-state 2>/dev/null || true)"
    if [[ "$device_state" == "device" ]]; then
      boot_completed="$("$ADB" -s "$SERIAL" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r' || true)"
      boot_anim="$("$ADB" -s "$SERIAL" shell getprop init.svc.bootanim 2>/dev/null | tr -d '\r' || true)"
      if [[ "$boot_completed" == "1" && "$boot_anim" == "stopped" ]]; then
        booted=true
        break
      fi
    fi
    sleep 2
  done

  if [[ "$booted" == "true" ]]; then
    echo "Android emulator boot completed on attempt $attempt."
    break
  fi

  echo "::warning::Emulator did not finish booting within ${BOOT_TIMEOUT_SECONDS}s on attempt $attempt."
  if grep -Eiq 'HV_UNSUPPORTED|failed to initialize HVF' "$REPORT_DIR/emulator-attempt-$attempt.log"; then
    echo "::warning::GitHub-hosted macOS does not expose HVF to this job; enabling the emulator's explicit TCG opt-in for the ARM64 retry while retaining host GPU rendering."
    export ANDROID_I_WANT_MY_TCG=yes
    ACCELERATION="off"
  fi
  cleanup_emulator
  sleep $((attempt * 10))
done

if [[ "$booted" != "true" ]]; then
  echo "::error::Android API 33 emulator failed to boot after $BOOT_ATTEMPTS attempts."
  for log in "$REPORT_DIR"/emulator-attempt-*.log; do
    [[ -f "$log" ]] || continue
    echo "===== $log (last 160 lines) ====="
    tail -n 160 "$log"
  done
  exit 1
fi

trap cleanup_emulator EXIT
"$ADB" -s "$SERIAL" shell settings put global window_animation_scale 0
"$ADB" -s "$SERIAL" shell settings put global transition_animation_scale 0
"$ADB" -s "$SERIAL" shell settings put global animator_duration_scale 0
"$ADB" -s "$SERIAL" shell input keyevent 82

# Run device-side instrumentation first. This includes the real SQLCipher
# open/reopen test against Android Keystore on the API 33 emulator.
(
  cd android
  bash ./gradlew --no-daemon connectedDebugAndroidTest
)

"$ADB" -s "$SERIAL" install -r android/app/build/outputs/apk/debug/app-debug.apk
"$ADB" -s "$SERIAL" shell am force-stop com.cinematicaistudio.novelengine
"$ADB" -s "$SERIAL" shell am start -n com.cinematicaistudio.novelengine/.MainActivity
sleep 20

"$ADB" -s "$SERIAL" shell dumpsys activity activities > "$REPORT_DIR/activity-online.txt"
if ! grep -E 'mResumedActivity|topResumedActivity' "$REPORT_DIR/activity-online.txt" | grep -q 'com.cinematicaistudio.novelengine'; then
  echo "Launcher activity did not remain in the foreground." >&2
  exit 1
fi

"$ADB" -s "$SERIAL" shell uiautomator dump /sdcard/chicken-ui-online.xml >/dev/null
"$ADB" -s "$SERIAL" pull /sdcard/chicken-ui-online.xml "$REPORT_DIR/ui-online.xml" >/dev/null
grep -q 'package="com.cinematicaistudio.novelengine"' "$REPORT_DIR/ui-online.xml"
"$ADB" -s "$SERIAL" exec-out screencap -p > "$REPORT_DIR/screenshot-online.png"
test -s "$REPORT_DIR/screenshot-online.png"

# Simulate an offline device without changing runner/network settings; isolate only the emulator.
"$ADB" -s "$SERIAL" shell svc wifi disable
"$ADB" -s "$SERIAL" shell svc data disable
"$ADB" -s "$SERIAL" shell settings put global airplane_mode_on 1
"$ADB" -s "$SERIAL" shell am broadcast -a android.intent.action.AIRPLANE_MODE --ez state true >/dev/null
sleep 12

AIRPLANE_MODE="$("$ADB" -s "$SERIAL" shell settings get global airplane_mode_on | tr -d '\r')"
test "$AIRPLANE_MODE" = "1"
"$ADB" -s "$SERIAL" shell dumpsys activity activities > "$REPORT_DIR/activity-offline.txt"
if ! grep -E 'mResumedActivity|topResumedActivity' "$REPORT_DIR/activity-offline.txt" | grep -q 'com.cinematicaistudio.novelengine'; then
  echo "App did not remain in the foreground while offline." >&2
  exit 1
fi

"$ADB" -s "$SERIAL" shell uiautomator dump /sdcard/chicken-ui-offline.xml >/dev/null
"$ADB" -s "$SERIAL" pull /sdcard/chicken-ui-offline.xml "$REPORT_DIR/ui-offline.xml" >/dev/null
grep -q 'package="com.cinematicaistudio.novelengine"' "$REPORT_DIR/ui-offline.xml"
"$ADB" -s "$SERIAL" exec-out screencap -p > "$REPORT_DIR/screenshot-offline.png"
test -s "$REPORT_DIR/screenshot-offline.png"

"$ADB" -s "$SERIAL" logcat -d -v threadtime > "$REPORT_DIR/logcat.txt"
if grep -E 'FATAL EXCEPTION|Fatal signal [0-9]+' "$REPORT_DIR/logcat.txt"; then
  echo "Fatal Android runtime crash detected; see qa-report/logcat.txt." >&2
  exit 1
fi

cat > "$REPORT_DIR/summary.md" <<'REPORT'
# Universal APK QA

- Emulator: Android API 33 / arm64-v8a / Google APIs (headless, Apple Silicon)
- Emulator startup: auto-detect Hypervisor Framework; fall back to ARM64 software CPU emulation if the hosted VM blocks HVF; host GPU rendering retained
- Emulator flags: -no-window -no-audio -no-boot-anim -gpu host
- APK: assembled from the tested revision and installed on the emulator
- Instrumentation: connectedDebugAndroidTest (includes SQLCipher open/reopen and encrypted-file header assertion)
- Offline: Wi-Fi/mobile data disabled and airplane mode verified
- UI: foreground activity, UI hierarchy and screenshots captured before/after offline transition
- Gemini API: not called; no Gemini/API key secret is configured in this workflow
REPORT

echo "Universal APK emulator QA completed successfully."
