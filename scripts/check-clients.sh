#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
lib="$PWD/build"
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
compare() {
    python3 - "$@" <<'PY'
import json, subprocess, sys
from pathlib import Path

def check(name, document, expected):
    result = subprocess.run(sys.argv[1:], input=document, stdout=subprocess.PIPE, check=True)
    if json.loads(result.stdout) != expected:
        raise SystemExit(f"client response differs for {name}")

for name in ("tally", "eg-context", "remote-last-authorized"):
    check(name, Path(f"examples/{name}.json").read_bytes(),
          json.loads(Path(f"examples/{name}.expected.json").read_bytes()))

context = json.loads(Path("examples/eg-context.json").read_bytes())
context[2][-1] = ["00"]
check("changed manifest", json.dumps(context).encode(),
      {"version": 1, "ok": False, "error": "base-hash-mismatch"})
history = json.loads(Path("examples/remote-last-authorized.json").read_bytes())
history[3].append(history[3][0])
check("replayed ballot", json.dumps(history).encode(),
      {"version": 1, "ok": False, "error": "duplicate-record"})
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
