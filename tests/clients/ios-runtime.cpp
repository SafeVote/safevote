// Single-threaded synthetic benchmark. Use the pinned portable Lean integer
// runtime, the same ST primitives as the reactor, and no task pool or libuv.
#include <lean/lean.h>
#include <stdlib.h>
#include "runtime/object.h"

extern "C" {
void vir_set_io_initializing(uint8_t);
void lean_initialize_runtime_module() {
    static bool ready = false;
    if (ready) return;
    ready = true;
    lean::initialize_object();
    vir_set_io_initializing(1);
}
void lean_initialize() { lean_initialize_runtime_module(); }
void lean_io_mark_end_initialization() { vir_set_io_initializing(0); }
// Init.Data.Random requests entropy during module initialization. The
// synthetic ballot itself always uses the frozen fixture seed.
lean_object *lean_io_get_random_bytes(size_t length) {
    lean_object *bytes = lean_alloc_sarray(1, length, length);
    arc4random_buf(lean_sarray_cptr(bytes), length);
    return lean_io_result_mk_ok(bytes);
}
lean_object *lean_get_stderr() { __builtin_trap(); }
lean_object *lean_io_bind_task(lean_object *, lean_object *, lean_object *, uint8_t) {
    __builtin_trap();
}
}
