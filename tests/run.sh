#!/bin/bash
# Builds the test version, serves it and runs one browser suite: tests/run.sh profiles
cd "$(dirname "$0")/.."
pkill -f "http.server 8766"; pkill chrome; sleep 1
node build.mjs --test >/dev/null || exit 1
python3 -m http.server 8766 --bind 127.0.0.1 --directory "$PWD/build-test/www" >/dev/null 2>&1 & S=$!
sleep 2; timeout "${T:-400}" node "tests/$1.mjs"; R=$?
kill $S; exit $R
