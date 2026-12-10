#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
name="SafeVote Desk"
case "${1:-macos}" in
  macos)
    app="build/$name.app"
    bin="$app/Contents/MacOS"
    resources="$app/Contents/Resources"
    plist="$app/Contents/Info.plist"
    macos=13.0
    rm -rf "$app"
    mkdir -p "$bin" "$resources"
    swiftc -parse-as-library -target "$(uname -m)-apple-macos$macos" \
      ui/swift/VotingDesk.swift -o "$bin/SafeVoteDesk"
    platform="<key>LSMinimumSystemVersion</key><string>$macos</string>" ;;
  ios-simulator)
    app="build/ios-simulator/$name.app"
    bin="$app"; resources="$app"; plist="$app/Info.plist"
    rm -rf "$app"
    mkdir -p "$bin"
    xcrun --sdk iphonesimulator swiftc -parse-as-library -target arm64-apple-ios16.0-simulator \
      -sdk "$(xcrun --sdk iphonesimulator --show-sdk-path)" ui/swift/VotingDesk.swift -o "$bin/SafeVoteDesk"
    platform="<key>CFBundleSupportedPlatforms</key><array><string>iPhoneSimulator</string></array><key>UIDeviceFamily</key><array><integer>1</integer><integer>2</integer></array><key>UILaunchScreen</key><dict/><key>MinimumOSVersion</key><string>16.0</string>" ;;
  *) echo "Use macos or ios-simulator." >&2; exit 2 ;;
esac
make wasm-practice
mkdir -p "$resources/web"
cp build/wasm/draft.html "$resources/web/index.html"
cat >"$plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>org.safevote.practice</string>
<key>CFBundleExecutable</key><string>SafeVoteDesk</string>
<key>CFBundleName</key><string>SafeVote Desk</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>1</string>
<key>CFBundleShortVersionString</key><string>0.1</string>
$platform
</dict></plist>
EOF
codesign --force --sign - "$app"
echo "$app"
