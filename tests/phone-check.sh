#!/bin/bash
# Runs PhoneCallTest on the connected Android and prints its pictures into the log. Used by build-apk.yml.
adb install -r -g android/app/build/outputs/apk/debug/app-debug.apk
adb install -r -g android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
adb shell am instrument -w app.veil.chat.test/androidx.test.runner.AndroidJUnitRunner | tee /tmp/result.txt
for f in $(adb shell run-as app.veil.chat ls files/shots | tr -d '\r'); do
  echo "SHOT-BEGIN $f"; adb exec-out run-as app.veil.chat cat "files/shots/$f" | base64 -w 200; echo "SHOT-END"
done
adb logcat -d -s AndroidRuntime:E Ringer:* | tail -40
grep -q "^OK (" /tmp/result.txt
