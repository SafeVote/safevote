#!/bin/sh
# Build the host library behind native/safevote.h: build/libsafevote.dylib on
# macOS or build/libsafevote.so on Linux.
#
# On macOS the library names no folder of the machine that built it. It looks
# for the Lean runtime in the folder it was loaded from, and the build puts a
# copy of that runtime beside it, so the two files can be moved together or
# copied into an application. On Linux the library still names the folder of the
# Lean toolchain. docs/reproducible-builds.md says what is open there.
set -eu
cd "$(dirname "$0")/.."
lake build SafeVote:static Hash:static
prefix=$(lean --print-prefix)
mkdir -p build

case $(uname -s) in
  Darwin)
    lib=libsafevote.dylib
    runtime=libleanshared.dylib
    work=$(mktemp -d)
    trap 'rm -rf "$work"' EXIT
    # A fixed version, so the library does not record the macOS version of the
    # machine that built it. scripts/build-swift-desk.sh builds the desk app for
    # the same one.
    macos=13.0
    sdk=$(xcrun --sdk macosx --show-sdk-path)
    rm -f "build/$lib" "build/$runtime"
    # The compiler and the linker are the ones inside the Lean toolchain that
    # lean-toolchain pins. Lake builds the verifier with them too. That compiler
    # brings no C library headers, so those come from the macOS SDK.
    # lean.h writes its own path into the checks it compiles in. The
    # -ffile-prefix-map options replace each folder of this machine in such a path.
    MACOSX_DEPLOYMENT_TARGET=$macos "$prefix/bin/clang" -std=c11 -O2 -fPIC -pthread \
      -c native/safevote.c -o "$work/safevote.o" \
      -I "$prefix/include" -isystem "$prefix/include/clang" -isysroot "$sdk" \
      "-ffile-prefix-map=$prefix=lean" "-ffile-prefix-map=$sdk=sdk" "-ffile-prefix-map=$PWD=."
    # Linked as Lake links the verifier: with the toolchain's linker, against the
    # toolchain's own list of system library symbols. @loader_path is the folder
    # the library is loaded from.
    if ! MACOSX_DEPLOYMENT_TARGET=$macos "$prefix/bin/clang" -dynamiclib -o "build/$lib" \
      "$work/safevote.o" .lake/build/lib/libsafevote_SafeVote.a .lake/build/lib/libsafevote_Hash.a \
      -L "$prefix/lib/lean" -lleanshared --sysroot "$prefix" -L "$prefix/lib/libc" -fuse-ld=lld \
      "-Wl,-install_name,@rpath/$lib" -Wl,-rpath,@loader_path 2>"$work/link.log"; then
      cat "$work/link.log" >&2
      exit 1
    fi
    # Lake compiles each Lean module for the macOS version of this machine, so
    # the linker reports every module as newer than the fixed version above.
    # Lake avoids the same report by linking its own programs for version 99.0.
    # Only those lines are dropped. Any other message from the linker is shown.
    grep -v 'which is newer than target minimum of' "$work/link.log" >&2 || true
    # -c copies without using more disk space where the file system can.
    cp -c "$prefix/lib/lean/$runtime" "build/$runtime"
    ;;
  Linux)
    # Unchanged: the system compiler, and a run-path that names the folder of
    # the Lean toolchain on this machine.
    lib=libsafevote.so
    "${CC:-cc}" -std=c11 -O2 -fPIC -pthread -shared "-Wl,-soname,$lib" -I"$prefix/include" native/safevote.c \
      .lake/build/lib/libsafevote_SafeVote.a .lake/build/lib/libsafevote_Hash.a \
      -L"$prefix/lib/lean" -lleanshared \
      "-Wl,-rpath,$prefix/lib/lean" -o "build/$lib"
    ;;
  *)
    echo 'The host library build supports macOS and Linux.' >&2
    exit 1
    ;;
esac
