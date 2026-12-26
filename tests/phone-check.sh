#!/bin/bash
# Runs PhoneCallTest on the connected Android and prints its pictures into the log. Used by build-apk.yml.
adb install -r -g android/app/build/outputs/apk/debug/app-debug.apk
adb install -r -g android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
: > /tmp/result.txt; bad=0
for n in 1 2 3; do
  adb logcat -c
  adb shell am instrument -w app.veil.chat.test/androidx.test.runner.AndroidJUnitRunner | tee /tmp/one.txt
  grep -q "^OK (" /tmp/one.txt && continue
  bad=1; echo "ROUND $n WENT WRONG"
  adb logcat -d -b main,system,crash | grep -aE "app\\.veil\\.chat|chromium|libc +:|DEBUG +:|AndroidRuntime|ActivityManager: (Kill|Process|ANR|Force)|lowmemory|lmkd" | grep -avE "SHOT|GrantPerm" | tail -70 | cut -c1-260
done
for f in $(adb shell run-as app.veil.chat ls files/shots | tr -d '\r'); do
  echo "SHOT-BEGIN $f"; adb exec-out run-as app.veil.chat cat "files/shots/$f" | base64 -w 200; echo "SHOT-END"
done
exit $bad
