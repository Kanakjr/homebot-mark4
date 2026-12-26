#!/bin/sh
# Runs the tests on this Mac and draws every screen into $1. Needs no iPad, key or HomeBot.
set -e; cd "$(dirname "$0")"; mkdir -p "$1"
export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer TEST_RUNNER_SHOTS="$1"
xcodegen generate -q
PY=${PY:-../../homebot/.venv/bin/python}; "$PY" fakebot.py 8397 > build/fakebot.log 2>&1 & BOT=$!; trap 'kill $BOT' EXIT
export TEST_RUNNER_FAKEBOT=http://127.0.0.1:8397
xcodebuild -project HomeBot.xcodeproj -scheme HomeBot -destination 'platform=macOS,variant=Mac Catalyst' -derivedDataPath build/mac \
  HOMEBOT_ORIGIN= HOMEBOT_TEST_KEY= MACOSX_DEPLOYMENT_TARGET=14.0 CODE_SIGN_STYLE=Manual CODE_SIGN_IDENTITY=- DEVELOPMENT_TEAM= ${ONLY:+$(printf " -only-testing:HomeBotTests/%s" $ONLY)} \
  TEST_HOST='$(BUILT_PRODUCTS_DIR)/HomeBot.app/Contents/MacOS/HomeBot' test > build/mac.log 2>&1 || true
grep -E "error:|Test Case.*(passed|failed)|\*\* TEST" build/mac.log | sort -u
