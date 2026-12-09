#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(pwd)"
REPORT_DIR="$ROOT_DIR/qa-report"
SDK_ROOT="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-/usr/local/lib/android/sdk}}"
AVD_NAME="chicken-api33"
EMULATOR_PORT=5554
BOOT_TIMEOUT_SECONDS=300
BOOT_ATTEMPTS=1
ACCELERATION="on"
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

echo "Verifying Ubuntu x86_64 Android emulator host..."
test "$(uname -m)" = "x86_64"

if [[ -e /dev/kvm ]]; then
  echo "/dev/kvm detected; enabling KVM permissions for hardware acceleration."
  sudo chmod 666 /dev/kvm
  test -r /dev/kvm && test -w /dev/kvm
  echo "KVM hardware acceleration enabled."
else
  echo "::warning::/dev/kvm is unavailable on this runner node; enabling Android Emulator TCG fallback."
  export ANDROID_I_WANT_MY_TCG=yes
  ACCELERATION="off"
  BOOT_TIMEOUT_SECONDS=900
fi

AVD_HOME="${ANDROID_AVD_HOME:-$HOME/.android/avd}"
mkdir -p "$AVD_HOME"
export ANDROID_AVD_HOME="$AVD_HOME"

# Keep avdmanager creation and emulator lookup pinned to the same explicit path.
echo "no" | "$AVDMANAGER" create avd \
  --force \
  --name "$AVD_NAME" \
  --package "system-images;android-33;google_apis;x86_64" \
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
    -no-snapshot \
    -no-audio \
    -no-boot-anim \
    -gpu swiftshader_indirect \
    -accel "$ACCELERATION" \
    -memory 1536 \
    -cores 2 \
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

# Capture diagnostics before any smoke-test assertion can terminate the script.
# These snapshots distinguish a process crash, activity finish, task switch,
# ANR, and an ADB/UI automation failure without weakening the foreground gate.
capture_ui_diagnostics() {
  local label="$1"
  echo "Capturing $label Android UI diagnostics..."
  "$ADB" -s "$SERIAL" shell date > "$REPORT_DIR/device-time-$label.txt" 2>&1 || true
  "$ADB" -s "$SERIAL" shell pidof com.cinematicaistudio.novelengine > "$REPORT_DIR/app-pid-$label.txt" 2>&1 || true
  "$ADB" -s "$SERIAL" shell dumpsys activity activities > "$REPORT_DIR/activity-$label.txt" 2>&1 || true
  "$ADB" -s "$SERIAL" shell dumpsys activity top > "$REPORT_DIR/activity-top-$label.txt" 2>&1 || true
  "$ADB" -s "$SERIAL" shell dumpsys window windows > "$REPORT_DIR/window-$label.txt" 2>&1 || true
  "$ADB" -s "$SERIAL" shell uiautomator dump "/sdcard/chicken-ui-$label.xml" > "$REPORT_DIR/uiautomator-$label.txt" 2>&1 || true
  "$ADB" -s "$SERIAL" pull "/sdcard/chicken-ui-$label.xml" "$REPORT_DIR/ui-$label.xml" >/dev/null 2>&1 || true
  "$ADB" -s "$SERIAL" exec-out screencap -p > "$REPORT_DIR/screenshot-$label.png" 2>"$REPORT_DIR/screenshot-$label.stderr" || true
  "$ADB" -s "$SERIAL" logcat -b all -d -v threadtime > "$REPORT_DIR/logcat-$label.txt" 2>&1 || true
  "$ADB" -s "$SERIAL" logcat -b crash -d -v threadtime > "$REPORT_DIR/logcat-crash-$label.txt" 2>&1 || true
}

"$ADB" -s "$SERIAL" shell settings put global window_animation_scale 0
"$ADB" -s "$SERIAL" shell settings put global transition_animation_scale 0
"$ADB" -s "$SERIAL" shell settings put global animator_duration_scale 0
"$ADB" -s "$SERIAL" shell input keyevent 82

# Run device-side instrumentation first. This includes the real SQLCipher
# open/reopen test against Android Keystore on the API 33 emulator.
(
  cd android
  bash ./gradlew --no-daemon connectedDebugAndroidTest
  # Release the Gradle daemon and its memory before launching the APK smoke test.
  bash ./gradlew --stop
)

# Connected instrumentation can leave the emulator's ADB transport unstable.
# Restart the emulator between instrumentation and UI smoke tests so the latter
# always run against a clean, fully booted device.
echo "Restarting Android emulator after instrumentation to reset ADB transport..."
cleanup_emulator
"$ADB" start-server
"$EMULATOR" \
  -avd "$AVD_NAME" \
  -port "$EMULATOR_PORT" \
  -no-window \
  -no-snapshot \
  -no-audio \
  -no-boot-anim \
  -gpu swiftshader_indirect \
  -accel "$ACCELERATION" \
  -memory 2048 \
  -cores 2 \
  >"$REPORT_DIR/emulator-ui-restart.log" 2>&1 &
EMULATOR_PID=$!

ui_boot_deadline=$((SECONDS + BOOT_TIMEOUT_SECONDS))
ui_booted=false
while (( SECONDS < ui_boot_deadline )); do
  if ! kill -0 "$EMULATOR_PID" >/dev/null 2>&1; then
    echo "::error::Emulator process exited during post-instrumentation restart."
    tail -n 160 "$REPORT_DIR/emulator-ui-restart.log" || true
    exit 1
  fi
  device_state="$("$ADB" -s "$SERIAL" get-state 2>/dev/null || true)"
  if [[ "$device_state" == "device" ]]; then
    boot_completed="$("$ADB" -s "$SERIAL" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r' || true)"
    boot_anim="$("$ADB" -s "$SERIAL" shell getprop init.svc.bootanim 2>/dev/null | tr -d '\r' || true)"
    if [[ "$boot_completed" == "1" && "$boot_anim" == "stopped" ]]; then
      ui_booted=true
      break
    fi
  fi
  sleep 2
done
if [[ "$ui_booted" != "true" ]]; then
  echo "::error::Emulator did not complete boot after instrumentation restart."
  tail -n 160 "$REPORT_DIR/emulator-ui-restart.log" || true
  exit 1
fi
echo "Android emulator rebooted and ready for UI smoke tests."

# Reinstall and relaunch the app on the clean emulator instance.
"$ADB" -s "$SERIAL" wait-for-device
boot_deadline=$((SECONDS + 180))
while (( SECONDS < boot_deadline )); do
  boot_completed="$("$ADB" -s "$SERIAL" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r' || true)"
  if [[ "$boot_completed" == "1" ]]; then
    break
  fi
  sleep 2
done
if [[ "$boot_completed" != "1" ]]; then
  echo "::error::Android did not report sys.boot_completed=1 before UI smoke testing."
  exit 1
fi

"$ADB" -s "$SERIAL" install -r android/app/build/outputs/apk/debug/app-debug.apk
"$ADB" -s "$SERIAL" shell am force-stop com.cinematicaistudio.novelengine
"$ADB" -s "$SERIAL" shell am start -n com.cinematicaistudio.novelengine/.MainActivity
sleep 20

# Always save process, foreground-task, UI, screenshot and crash-buffer evidence
# before asserting that MainActivity is still resumed.
capture_ui_diagnostics "online"
cp "$REPORT_DIR/activity-online.txt" "$REPORT_DIR/activity-online-assertion.txt" 2>/dev/null || true
if ! grep -E 'mResumedActivity|topResumedActivity' "$REPORT_DIR/activity-online.txt" | grep -q 'com.cinematicaistudio.novelengine'; then
  echo "Launcher activity did not remain in the foreground; diagnostics captured." >&2
  exit 1
fi
if ! grep -q 'package="com.cinematicaistudio.novelengine"' "$REPORT_DIR/ui-online.xml"; then
  echo "Chicken UI hierarchy was not present after launch; diagnostics captured." >&2
  exit 1
fi
test -s "$REPORT_DIR/screenshot-online.png"

# Simulate an offline device without changing runner/network settings; isolate only the emulator.
"$ADB" -s "$SERIAL" shell svc wifi disable
"$ADB" -s "$SERIAL" shell svc data disable
"$ADB" -s "$SERIAL" shell settings put global airplane_mode_on 1
"$ADB" -s "$SERIAL" shell am broadcast -a android.intent.action.AIRPLANE_MODE --ez state true >/dev/null
sleep 12

AIRPLANE_MODE="$("$ADB" -s "$SERIAL" shell settings get global airplane_mode_on | tr -d '\r')"
test "$AIRPLANE_MODE" = "1"
capture_ui_diagnostics "offline"
if ! grep -E 'mResumedActivity|topResumedActivity' "$REPORT_DIR/activity-offline.txt" | grep -q 'com.cinematicaistudio.novelengine'; then
  echo "App did not remain in the foreground while offline; diagnostics captured." >&2
  exit 1
fi
if ! grep -q 'package="com.cinematicaistudio.novelengine"' "$REPORT_DIR/ui-offline.xml"; then
  echo "Chicken UI hierarchy was not present while offline; diagnostics captured." >&2
  exit 1
fi
test -s "$REPORT_DIR/screenshot-offline.png"

cp "$REPORT_DIR/logcat-offline.txt" "$REPORT_DIR/logcat.txt"
if grep -E 'FATAL EXCEPTION|Fatal signal [0-9]+' "$REPORT_DIR/logcat.txt"; then
  echo "Fatal Android runtime crash detected; see qa-report/logcat.txt." >&2
  exit 1
fi

cat > "$REPORT_DIR/summary.md" <<'REPORT'
# Universal APK QA

- Emulator: Android API 33 / x86_64 / Google APIs (headless, Ubuntu)
- Emulator startup: use KVM hardware acceleration when /dev/kvm exists; use explicit TCG fallback with a 900-second boot timeout only when /dev/kvm is absent
- Emulator flags: -no-window -no-audio -no-boot-anim -gpu swiftshader_indirect
- APK: assembled from the tested revision and installed on the emulator
- Instrumentation: connectedDebugAndroidTest (includes SQLCipher open/reopen and encrypted-file header assertion)
- Offline: Wi-Fi/mobile data disabled and airplane mode verified
- UI: foreground activity, UI hierarchy and screenshots captured before/after offline transition
- Gemini API: not called; no Gemini/API key secret is configured in this workflow
REPORT

echo "Universal APK emulator QA completed successfully."
