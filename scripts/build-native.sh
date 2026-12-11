#!/bin/sh
# Build the host library behind native/safevote.h: build/libsafevote.dylib on
# macOS or build/libsafevote.so on Linux. --private-hacl instead places a
# test-only 64-bit scalar candidate and its runtime in build/native-hacl/.
# Supply the pinned HACL archive locally or add --fetch to download it.
#
# The host and the Lean runtime move together. Resolve the runtime relative
# to the host library, even when a client loads it from another directory.
set -eu
cd "$(dirname "$0")/.."
destination=build
fetch=
diagnose=
if [ "${1:-}" = --diagnose-linux ]; then
  shift
  [ "$(uname -s)" = Linux ] && [ -z "${CC:-}" ] || {
    echo "Linux diagnostics require the pinned Linux compiler" >&2
    exit 2
  }
  diagnose=1
elif [ "${1:-}" = --private-hacl ]; then
  shift
  destination=build/native-hacl
  if [ -L "$destination" ]; then
    echo "Refusing a symlink for the native candidate directory" >&2
    exit 1
  fi
  if [ "${1:-}" = --fetch ]; then fetch=--fetch; shift; fi
fi
if [ "$#" -ne 0 ]; then
  echo "Usage: $0 [--private-hacl [--fetch] | --diagnose-linux]" >&2
  exit 2
fi
prefix=$(lean --print-prefix)
mkdir -p "$destination"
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

compile_bridge() {
  "$@" -std=c11 -O2 -fPIC -pthread -c native/safevote.c -o "$work/safevote.o"
  if [ "$destination" != build ]; then
    python3 -IB wasm/native_hacl.py "$work" "$fetch" "$@" -O2 -fPIC -pthread
  fi
}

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
    MACOSX_DEPLOYMENT_TARGET=$macos compile_bridge "$prefix/bin/clang" \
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
    # The bridge needs system headers (including pthread.h) that Lean omits.
    if [ -n "${CC:-}" ]; then
      set -- "$CC"
    else
      set -- "$prefix/bin/clang" -isystem "$prefix/include/clang"
    fi
    compile_bridge "$@" \
      "-ffile-prefix-map=$prefix=lean" "-ffile-prefix-map=$PWD=." \
      -I"$prefix/include"
    # Use the pinned startup objects and glibc link inputs, as in Lean's
    # script/prepare-llvm-linux.sh. Otherwise a runner update can change
    # the shared object even when the compiler and linker stay the same.
    set -- "${CC:-$prefix/bin/clang}" -pthread -shared "-Wl,-soname,$lib" "$work/safevote.o" \
      @"$work/objects.rsp" .lake/build/lib/libsafevote_Hash.a \
      -L"$prefix/lib/lean" -lleanshared
    if [ -z "${CC:-}" ]; then
      set -- "$@" -fuse-ld=lld --sysroot "$prefix" -L "$prefix/lib" -L "$prefix/lib/glibc" \
        -lc -lc_nonshared -Wl,--as-needed -l:ld.so -Wl,--no-as-needed -lpthread_nonshared
    fi
    set -- "$@" '-Wl,-z,origin,--enable-new-dtags,-rpath,$ORIGIN' -o "$work/$lib"
    "$@"
    # On demand, keep the exact bridge object and the ordered inputs from
    # this link. The compiler's -### prints its driver choices without linking.
    if [ -n "$diagnose" ]; then
      report=build/linux-link
      mkdir "$report"
      cp "$work/safevote.o" "$work/$lib" "$report/"
      "$@" -### 2>"$report/driver.txt"
      {
        (cd "$report" && sha256sum safevote.o)
        xargs sha256sum <"$work/objects.rsp"
        sha256sum .lake/build/lib/libsafevote_Hash.a
        (cd "$prefix" && sha256sum lib/lean/libleanshared.so)
      } >"$report/inputs.txt"
      readelf -W -S -d -V "$work/$lib" >"$report/elf.txt"
    fi
    cp "$prefix/lib/lean/$runtime" "$work/$runtime"
    ;;
  *)
    echo 'The host library build supports macOS and Linux.' >&2
    exit 1
    ;;
esac
if [ "$destination" != build ]; then
  mv -f "$work/HACL-LICENSE" "$work/KaRaMeL-NOTICE" "$destination/"
fi
mv -f "$work/$runtime" "$destination/$runtime"
mv -f "$work/$lib" "$destination/$lib"
