#!/bin/sh
# Build the host library behind native/safevote.h: build/libsafevote.dylib on
# macOS or build/libsafevote.so on Linux.
#
# The host and the Lean runtime move together. Resolve the runtime relative
# to the host library, even when a client loads it from another directory.
set -eu
cd "$(dirname "$0")/.."
prefix=$(lean --print-prefix)
mkdir -p build
# Stage on the destination filesystem. Concurrent client tests must never
# see a missing or partially linked library while another build runs.
work=$(mktemp -d build/.native.XXXXXXXX)
trap 'rm -rf "$work"' EXIT

# Build only the modules initialized by the C bridge and their checked
# transitive imports. A clean build needs the root interfaces before Lean
# can inspect that closure. Keep the same object order on both platforms.
imports=scripts/check-format2-imports.lean
lake env lean --run "$imports" --native-roots >"$work/roots"
set --
while IFS= read -r name; do
  set -- "$@" "$name"
done <"$work/roots"
lake build "$@" Hash:static
lake env lean --run "$imports" --native-closure >"$work/modules"
set --
while IFS= read -r name; do
  set -- "$@" "$name:c.o.export"
done <"$work/modules"
lake build "$@"
sed 's|\.|/|g; s|^|.lake/build/ir/|; s|$|.c.o.export|' "$work/modules" >"$work/objects.rsp"

case $(uname -s) in
  Darwin)
    lib=libsafevote.dylib
    runtime=libleanshared.dylib
    # A fixed version, so the library does not record the macOS version of the
    # machine that built it. scripts/build-swift-desk.sh builds the desk app for
    # the same one.
    macos=13.0
    sdk=$(xcrun --sdk macosx --show-sdk-path)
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
    if ! MACOSX_DEPLOYMENT_TARGET=$macos "$prefix/bin/clang" -dynamiclib -o "$work/$lib" \
      "$work/safevote.o" @"$work/objects.rsp" .lake/build/lib/libsafevote_Hash.a \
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
    cp -c "$prefix/lib/lean/$runtime" "$work/$runtime"
    ;;
  Linux)
    lib=libsafevote.so
    runtime=libleanshared.so
    # The pinned runtime has no other Lean dependencies. Use the pinned
    # compiler and linker with the system's C headers unless CC is explicit.
    if [ -n "${CC:-}" ]; then
      set -- "$CC"
    else
      set -- "$prefix/bin/clang" -isystem "$prefix/include/clang" -fuse-ld=lld
    fi
    "$@" -std=c11 -O2 -fPIC -pthread -shared "-Wl,-soname,$lib" \
      "-ffile-prefix-map=$prefix=lean" "-ffile-prefix-map=$PWD=." \
      -I"$prefix/include" native/safevote.c \
      @"$work/objects.rsp" .lake/build/lib/libsafevote_Hash.a \
      -L"$prefix/lib/lean" -lleanshared \
      '-Wl,-z,origin,--enable-new-dtags,-rpath,$ORIGIN' -o "$work/$lib"
    cp "$prefix/lib/lean/$runtime" "$work/$runtime"
    ;;
  *)
    echo 'The host library build supports macOS and Linux.' >&2
    exit 1
    ;;
esac
mv -f "$work/$runtime" "build/$runtime"
mv -f "$work/$lib" "build/$lib"
