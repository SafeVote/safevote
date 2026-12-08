#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
lake build SafeVote:static Hash:static
prefix=$(lean --print-prefix)
case $(uname -s) in
    Darwin) lib=libsafevote.dylib; set -- -dynamiclib "-Wl,-install_name,@rpath/$lib" ;;
    Linux) lib=libsafevote.so; set -- -shared "-Wl,-soname,$lib" ;;
    *) echo 'The host library build supports macOS and Linux.' >&2; exit 1 ;;
esac
mkdir -p build
"${CC:-cc}" -std=c11 -O2 -fPIC -pthread "$@" -I"$prefix/include" native/safevote.c \
    .lake/build/lib/libsafevote_SafeVote.a .lake/build/lib/libsafevote_Hash.a \
    -L"$prefix/lib/lean" -lleanshared \
    "-Wl,-rpath,$prefix/lib/lean" -o "build/$lib"
