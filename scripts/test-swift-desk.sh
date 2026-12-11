#!/bin/sh
# Run after make wasm-practice in an unlocked, interactive macOS session.
# Keep the test window in front. The test hides and restores only its own app.
set -eu
cd "$(dirname "$0")/.."
test -f build/wasm/draft.html || { echo 'Run make wasm-practice first.' >&2; exit 1; }
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
app="$tmp/PracticeCheck.app"
bin="$app/Contents/MacOS"
mkdir -p "$bin" "$app/Contents/Resources/web"
cp build/wasm/draft.html "$app/Contents/Resources/web/index.html"

# Import the actual controller and its blocker without adding a bridge or
# test switches to the app. The regular application needs a real key window.
swiftc -parse-as-library -enable-testing -module-name SafeVoteDesk \
  -emit-module -emit-module-path "$tmp/SafeVoteDesk.swiftmodule" \
  -emit-library ui/swift/VotingDesk.swift -o "$bin/libSafeVoteDesk.dylib" \
  -Xlinker -install_name -Xlinker @executable_path/libSafeVoteDesk.dylib
swiftc -parse-as-library -I "$tmp" -L "$bin" -lSafeVoteDesk \
  tests/PracticeWalkthrough.swift tests/SwiftDeskTest.swift -o "$bin/PracticeCheck"
cat >"$app/Contents/Info.plist" <<'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>org.safevote.practice.check</string>
<key>CFBundleExecutable</key><string>PracticeCheck</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>1</string>
</dict></plist>
EOF
codesign --force --sign - "$app"
# open waits for termination but does not propagate the app's exit status.
open -n -W --stdout "$tmp/result" "$app"
cat "$tmp/result"
if grep -q '^No visible start screen\.' "$tmp/result"; then exit 77; fi
grep -Fxq 'Cleared review on hide, edited yes to skip, finished practice and reopened a blank ballot.' "$tmp/result"
