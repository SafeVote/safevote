#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
make legacy-web
name="SafeVote Desk"
case "${1:-macos}" in
  macos)
    make native
    app="build/$name.app"
    bin="$app/Contents/MacOS"
    resources="$app/Contents/Resources"
    frameworks="$app/Contents/Frameworks"
    plist="$app/Contents/Info.plist"
    # The oldest macOS the app runs on. scripts/build-native.sh builds the
    # library for the same one, so neither records this machine's version.
    macos=13.0
    # Start from nothing, so that no file of an earlier build stays in the app.
    rm -rf "$app"
    mkdir -p "$bin" "$resources" "$frameworks"
    # The library and the Lean runtime travel inside the app. The executable
    # looks for them in Frameworks, relative to itself, and names no folder of
    # the machine that built it.
    cp -c build/libsafevote.dylib build/libleanshared.dylib "$frameworks/"
    swiftc -parse-as-library -target "$(uname -m)-apple-macos$macos" -I native -L build -lsafevote \
      -Xlinker -rpath -Xlinker @executable_path/../Frameworks \
      clients/swift/SafeVote.swift ui/swift/VotingDesk.swift -o "$bin/SafeVoteDesk"
    platform="<key>LSMinimumSystemVersion</key><string>$macos</string>" ;;
  ios-simulator)
    app="build/ios-simulator/$name.app"
    bin="$app"; resources="$app"; plist="$app/Info.plist"
    mkdir -p "$bin"
    xcrun --sdk iphonesimulator swiftc -parse-as-library -target arm64-apple-ios16.0-simulator \
      -sdk "$(xcrun --sdk iphonesimulator --show-sdk-path)" ui/swift/VotingDesk.swift -o "$bin/SafeVoteDesk"
    platform="<key>CFBundleSupportedPlatforms</key><array><string>iPhoneSimulator</string></array><key>UIDeviceFamily</key><array><integer>1</integer><integer>2</integer></array><key>UILaunchScreen</key><dict/><key>MinimumOSVersion</key><string>16.0</string>" ;;
  *) echo "Use macos or ios-simulator." >&2; exit 2 ;;
esac
mkdir -p "$resources/web"
cp -R build/web/ui/web/. "$resources/web/"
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
