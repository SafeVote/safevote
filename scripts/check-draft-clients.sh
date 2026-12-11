#!/bin/sh
# Exercise the opt-in native draft bindings with an independently signed
# synthetic ballot. Pass fixture fields only through an anonymous pipe.
# Use swift-cleanup and kotlin-cleanup to observe host buffers before free.
set -eu
cd "$(dirname "$0")/.."
lib="$PWD/build"
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT

exercise() {
    node tests/clients/draft-packet.ts | "$@"
}
case $(uname -s) in
    Darwin) platform=darwin; extension=dylib ;;
    Linux) platform=linux; extension=so ;;
    *) exit 1 ;;
esac
if [ "${1:-}" = --private-hacl ]; then
    shift
    lib="$lib/native-hacl"
    unset LD_LIBRARY_PATH LD_PRELOAD DYLD_LIBRARY_PATH DYLD_FALLBACK_LIBRARY_PATH DYLD_INSERT_LIBRARIES
    for file in "$lib/libsafevote.$extension" "$lib/libleanshared.$extension"; do
        if [ -L "$lib" ] || [ -L "$file" ] || [ ! -f "$file" ]; then
            echo "Build the private HACL* candidate with scripts/build-native.sh --private-hacl" >&2
            exit 1
        fi
    done
    # The ordinary library passes the same signed vectors. Catch accidental
    # substitution here. Actual call routing needs separate binary inspection.
    nm "$lib/libsafevote.$extension" >"$out/symbols"
    if ! grep -Eq ' t _?Hacl_Bignum4096_mod_exp_consttime_precomp$' "$out/symbols" ||
       grep -Eq ' _?sv_hacl_powmod$' "$out/symbols"; then
        echo "Expected the private-only 64-bit HACL* candidate" >&2
        exit 1
    fi
fi
if [ "$#" -eq 0 ]; then set -- python rust swift kotlin; fi
for client in "$@"; do
    case "$client" in
        python)
            PYTHONPATH=clients/python exercise python3 tests/clients/draft.py "$lib/libsafevote.$extension" ;;
        rust)
            rustc --edition=2024 tests/clients/draft.rs -L "native=$lib" \
                -C "link-arg=-Wl,-rpath,$lib" -o "$out/rust-draft"
            exercise "$out/rust-draft" ;;
        swift-cleanup)
            # Instrument just this executable's C bridge, not the Lean library.
            compile_probe() {
                "${CC:-cc}" -std=c11 -O2 -I "$out" -I native -I "$(lean --print-prefix)/include" \
                    -c tests/clients/swift-cleanup.c -o "$out/observer.o"
                swiftc -O -I native -D CHECK_SWIFT_CLEANUP -import-objc-header tests/clients/swift-cleanup.h \
                    -L "$lib" -lsafevote -lleanshared -Xlinker -rpath -Xlinker "$lib" \
                    clients/swift/SafeVote.swift clients/swift/TestDraft.swift \
                    tests/clients/SwiftDraftTest.swift "$out/observer.o" -o "$out/swift-cleanup"
            }
            compile_probe
            exercise "$out/swift-cleanup"
            # Clear the reply header alone in a disposable copy.
            sed 's/clear_bytes(header, sizeof \*header + header->length);/clear_bytes(header, sizeof *header);/' \
                native/safevote.c >"$out/safevote.c"
            compile_probe
            status=0
            exercise "$out/swift-cleanup" || status=$?
            [ "$status" -eq 87 ] || { echo "Expected Swift short wipe refusal" >&2; exit 1; }
            rm -f "$out/safevote.c" ;;
        swift)
            swiftc -I native -L "$lib" -lsafevote -Xlinker -rpath -Xlinker "$lib" \
                clients/swift/SafeVote.swift clients/swift/TestDraft.swift \
                tests/clients/SwiftDraftTest.swift -o "$out/swift-draft"
            exercise "$out/swift-draft" ;;
        kotlin|kotlin-cleanup)
            if [ -z "${JAVA_HOME:-}" ] && [ "$platform" = darwin ] && command -v brew >/dev/null 2>&1; then
                jdk=$(brew --prefix openjdk 2>/dev/null || true)
                if [ -f "$jdk/libexec/openjdk.jdk/Contents/Home/include/jni.h" ]; then
                    export JAVA_HOME="$jdk/libexec/openjdk.jdk/Contents/Home"
                fi
            fi
            : "${JAVA_HOME:?Set JAVA_HOME to a JDK with JNI headers}"
            compile_jni() {
                "${CC:-cc}" -std=c11 -shared -fPIC -I native -I "$JAVA_HOME/include" \
                    -I "$JAVA_HOME/include/$platform" "$@" -L "$lib" -lsafevote \
                    "-Wl,-rpath,$lib" -o "$out/libsafevote_draft_jni.$extension"
            }
            run_jvm() {
                if "$JAVA_HOME/bin/java" --enable-native-access=ALL-UNNAMED -version >/dev/null 2>&1; then
                    set -- --enable-native-access=ALL-UNNAMED
                fi
                "$JAVA_HOME/bin/java" "$@" "-Djava.library.path=$out" -jar "$out/draft.jar"
            }
            if [ "$client" = kotlin-cleanup ]; then
                kotlinc clients/kotlin/SyntheticDraft.kt tests/clients/JniCleanup.kt -include-runtime -d "$out/draft.jar"
                compile_jni -O2 -I clients/kotlin tests/clients/jni-cleanup.c
                node tests/clients/draft-benchmark.ts | run_jvm
                # Arithmetic still works if the JNI copy is only half cleared.
                # Require the observer to detect that exact fault before free.
                sed 's/j < inputs\[i\]\.len;/j < inputs[i].len \/ 2;/' \
                    clients/kotlin/safevote_draft_jni.c >"$out/safevote_draft_jni.c"
                compile_jni -O2 -I "$out" tests/clients/jni-cleanup.c
                status=0
                node tests/clients/draft-benchmark.ts | run_jvm || status=$?
                [ "$status" -eq 87 ] || { echo "Expected JNI short wipe refusal" >&2; exit 1; }
            else
                compile_jni clients/kotlin/safevote_draft_jni.c
                kotlinc clients/kotlin/SyntheticDraft.kt tests/clients/Draft.kt -include-runtime -d "$out/draft.jar"
                exercise run_jvm
            fi ;;
        *) echo "Unknown client $client" >&2; exit 2 ;;
    esac
    echo "Passed private test session in $client"
done
