#!/bin/sh
# Run one instrumented host probe against the existing candidate. A missing
# compiler must fail its own check without hiding the other host's result.
set -eu
case "$1" in
    swift)
        swiftc --version
        lean --version ;;
    kotlin)
        : "${JAVA_HOME_21_X64:?Kotlin cleanup needs JDK 21 with Linux JNI headers}"
        export JAVA_HOME="$JAVA_HOME_21_X64" PATH="$JAVA_HOME_21_X64/bin:$PATH"
        test -f "$JAVA_HOME/include/jni.h"
        test -f "$JAVA_HOME/include/linux/jni_md.h"
        "$JAVA_HOME/bin/java" -version
        kotlinc -version ;;
    *) exit 2 ;;
esac

check_pairs() {
    sha256sum --check "$RUNNER_TEMP/native-default.sha256" "$RUNNER_TEMP/native-candidate.sha256"
}
check_pairs
status=0
./scripts/check-draft-clients.sh --private-hacl "$1-cleanup" || status=$?
check_pairs
exit "$status"
