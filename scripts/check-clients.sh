#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
lib="$PWD/build"
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
compare() {
    python3 - "$client" "$@" <<'PY'
import hashlib, json, os, subprocess, sys, tempfile
from pathlib import Path
sys.path.insert(0, "tests")
from seal_fixture import BODY_SHA256, compact, synthetic_packet

client, command = sys.argv[1], sys.argv[2:]
os.environ.pop("SAFEVOTE_TEST_SEAL_FIXTURE", None)

def check(name, document, expected):
    result = subprocess.run(command, input=document, stdout=subprocess.PIPE, check=True)
    if json.loads(result.stdout) != expected:
        raise SystemExit(f"client response differs for {name}")

# Test executables only. Supply a known public fixture, never private stdin or
# real ballot data. The Node CLI remains a public evidence verifier.
if client != "typescript":
    with tempfile.TemporaryDirectory() as directory:
        fixture = Path(directory) / "synthetic-seal.json"
        def run_seal(packet):
            fixture.write_bytes(compact(packet))
            result = subprocess.run(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                    env={**os.environ, "SAFEVOTE_TEST_SEAL_FIXTURE": str(fixture)},
                                    check=True)
            return json.loads(result.stdout)

        packet = synthetic_packet()
        reply = run_seal(packet)
        body = reply["result"]["body"]
        if reply != {"version": 1, "ok": True, "result": {
                "check": "box-seal", "electionPin": packet[2][0], "body": body}} or (
                hashlib.sha256(compact(body)).hexdigest() != BODY_SHA256):
            raise SystemExit("client returned the wrong synthetic ballot")
        packet[3][3][0] = "00" * 32
        if run_seal(packet) != {"version": 1, "ok": False, "error": "invalid-randomness"}:
            raise SystemExit("client failed to reject a zero nonce")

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

box = Path("examples/box-1")
rows = [json.loads(line) for line in (box / "record.ndjson").read_bytes().splitlines()]
pin = (box / "fingerprint.txt").read_text().strip()
ticket = json.loads((box / "superseded.json").read_text())
request = ["safevote-1", "box-recount", pin, [ticket, rows]]
check("public remote recount", json.dumps(request).encode(),
      {"version": 1, "ok": True, "result": json.loads((box / "expected.json").read_text())})
rows[-1][2][0] = "2"
check("recount with wrong totals", json.dumps(request).encode(),
      {"version": 1, "ok": False, "error": "wrong-total"})

base = Path("examples/remote-v1")
receipt = json.loads((base / "remote-receipt.json").read_bytes())
pin = receipt[2][0]
_, size, root, _ = receipt[3][1]
close = hashlib.sha256(b"SafeVote/remote-1/close\0" + bytes.fromhex(pin)
                       + int(size).to_bytes(4, "big") + bytes.fromhex(root)).hexdigest()
for op, fields in [("remote-receipt", {"status": "in-close", "position": 0}),
                   ("remote-result", {"turnout": 2, "yes": 1, "no": 1})]:
    check(op, (base / (op + ".json")).read_bytes(), {"version": 1, "ok": True, "result":
          {"check": op, "electionPin": pin, "checkpoint": close, **fields}})
receipt[2][0] = "00" * 32
check("different trusted election", json.dumps(receipt).encode(),
      {"version": 1, "ok": False, "error": "election-pin-mismatch"})
PY
}
if [ "$#" -eq 0 ]; then set -- python swift rust typescript kotlin; fi
for client in "$@"; do
    case "$client" in
        python)
            PYTHONPATH=clients/python compare python3 -c 'from safevote import SafeVote
import os,pathlib,sys
lib = next(pathlib.Path("build").resolve().glob("libsafevote.*"))
api = SafeVote(lib)
fixture = os.getenv("SAFEVOTE_TEST_SEAL_FIXTURE")
sys.stdout.buffer.write(api.seal_bytes(pathlib.Path(fixture).read_bytes()) if fixture
                        else api.evaluate_bytes(sys.stdin.buffer.read()))' ;;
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
            # Homebrew installs a private JDK without registering it system-wide.
            if [ -z "${JAVA_HOME:-}" ] && [ "$(uname -s)" = Darwin ] && command -v brew >/dev/null 2>&1; then
                jdk=$(brew --prefix openjdk 2>/dev/null || true)
                if [ -n "$jdk" ] && [ -f "$jdk/libexec/openjdk.jdk/Contents/Home/include/jni.h" ]; then
                    export JAVA_HOME="$jdk/libexec/openjdk.jdk/Contents/Home"
                fi
            fi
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
            # Permit JNI only in this test process on JDKs with the native-access flag.
            if "$JAVA_HOME/bin/java" --enable-native-access=ALL-UNNAMED -version >/dev/null 2>&1; then
                compare "$JAVA_HOME/bin/java" --enable-native-access=ALL-UNNAMED "-Djava.library.path=$out" -jar "$out/test.jar"
            else
                compare "$JAVA_HOME/bin/java" "-Djava.library.path=$out" -jar "$out/test.jar"
            fi ;;
        *) echo "Unknown client $client" >&2; exit 2 ;;
    esac
    echo "Passed $client"
done
