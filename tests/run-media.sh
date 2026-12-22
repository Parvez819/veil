#!/bin/sh
# Builds the test app, serves it, and runs the photo and voice test.
cd "$(dirname "$0")/.." && node build.mjs --test >/dev/null || exit 1
pkill -f "http.server 8766"; sleep 1
python3 -m http.server 8766 --bind 127.0.0.1 --directory "$PWD/build-test/www" >/dev/null 2>&1 &
S=$!; sleep 2; timeout 240 node tests/media.mjs; R=$?; kill $S; exit $R
