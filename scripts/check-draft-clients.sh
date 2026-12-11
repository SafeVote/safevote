#!/bin/sh
# Exercise the opt-in native draft bindings with an independently signed
# synthetic ballot. Pass fixture fields only through an anonymous pipe.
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
        swift)
            swiftc -I native -L "$lib" -lsafevote -Xlinker -rpath -Xlinker "$lib" \
                clients/swift/SafeVote.swift clients/swift/TestDraft.swift \
                tests/clients/SwiftDraftTest.swift -o "$out/swift-draft"
            exercise "$out/swift-draft" ;;
        kotlin)
            if [ -z "${JAVA_HOME:-}" ] && [ "$platform" = darwin ] && command -v brew >/dev/null 2>&1; then
                jdk=$(brew --prefix openjdk 2>/dev/null || true)
                if [ -f "$jdk/libexec/openjdk.jdk/Contents/Home/include/jni.h" ]; then
                    export JAVA_HOME="$jdk/libexec/openjdk.jdk/Contents/Home"
                fi
            fi
            : "${JAVA_HOME:?Set JAVA_HOME to a JDK with JNI headers}"
            "${CC:-cc}" -std=c11 -shared -fPIC -I native -I "$JAVA_HOME/include" \
                -I "$JAVA_HOME/include/$platform" clients/kotlin/safevote_draft_jni.c \
                -L "$lib" -lsafevote "-Wl,-rpath,$lib" -o "$out/libsafevote_draft_jni.$extension"
            kotlinc clients/kotlin/SyntheticDraft.kt tests/clients/Draft.kt -include-runtime -d "$out/draft.jar"
            if "$JAVA_HOME/bin/java" --enable-native-access=ALL-UNNAMED -version >/dev/null 2>&1; then
                exercise "$JAVA_HOME/bin/java" --enable-native-access=ALL-UNNAMED "-Djava.library.path=$out" -jar "$out/draft.jar"
            else
                exercise "$JAVA_HOME/bin/java" "-Djava.library.path=$out" -jar "$out/draft.jar"
            fi ;;
        *) echo "Unknown client $client" >&2; exit 2 ;;
    esac
    echo "Passed private test session in $client"
done
