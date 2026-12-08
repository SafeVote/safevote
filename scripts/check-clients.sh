#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
lib="$PWD/build"
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
compare() {
    "$@" < examples/tally.json > "$out/result.json"
    python3 - "$out/result.json" <<'PY'
import json, sys
from pathlib import Path
expected = json.loads(Path("examples/tally.expected.json").read_bytes())
if json.loads(Path(sys.argv[1]).read_bytes()) != expected:
    raise SystemExit("client result differs from the shared tally vector")
PY
}
if [ "$#" -eq 0 ]; then set -- python swift rust typescript kotlin; fi
for client in "$@"; do
    case "$client" in
        python)
            PYTHONPATH=clients/python compare python3 -c 'from safevote import SafeVote
import pathlib,sys
lib = next(pathlib.Path("build").resolve().glob("libsafevote.*"))
sys.stdout.buffer.write(SafeVote(lib).evaluate_bytes(sys.stdin.buffer.read()))' ;;
        swift)
            swiftc -I native -L "$lib" -lsafevote -Xlinker -rpath -Xlinker "$lib" \
                clients/swift/SafeVote.swift tests/clients/main.swift -o "$out/swift"
            compare "$out/swift" ;;
        rust)
            rustc --edition=2024 tests/clients/main.rs -L "native=$lib" \
                -C "link-arg=-Wl,-rpath,$lib" -o "$out/rust"
            compare "$out/rust" ;;
        typescript)
            compare node tests/clients/main.ts "$PWD/.lake/build/bin/safevote" ;;
        kotlin)
            : "${JAVA_HOME:?Set JAVA_HOME to a JDK with JNI headers}"
            case $(uname -s) in
                Darwin) platform=darwin; extension=dylib ;;
                Linux) platform=linux; extension=so ;;
                *) exit 1 ;;
            esac
            "${CC:-cc}" -std=c11 -shared -fPIC -I native -I "$JAVA_HOME/include" \
                -I "$JAVA_HOME/include/$platform" clients/kotlin/safevote_jni.c \
                -L "$lib" -lsafevote "-Wl,-rpath,$lib" -o "$out/libsafevote_jni.$extension"
            kotlinc clients/kotlin/SafeVote.kt tests/clients/Main.kt -include-runtime -d "$out/test.jar"
            compare "$JAVA_HOME/bin/java" "-Djava.library.path=$out" -jar "$out/test.jar" ;;
        *) echo "Unknown client $client" >&2; exit 2 ;;
    esac
    echo "Passed $client"
done
