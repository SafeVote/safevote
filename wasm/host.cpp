#include <lean/lean.h>
#include <wasi/api.h>

// Single-threaded WASI reactor. The browser worker controls its lifetime.
// There is no native stack/heartbeat monitor or asynchronous Lean runtime.
namespace lean {
void reset_heartbeat() {}
void save_stack_info(bool) {}
void initialize_object();
}

extern "C" {
void vir_set_io_initializing(uint8_t);

void lean_initialize_runtime_module() {
    static bool ready;
    if (ready) return;
    ready = true;
    lean::initialize_object();
    vir_set_io_initializing(1);
}

void lean_initialize() { lean_initialize_runtime_module(); }

lean_object *lean_io_get_random_bytes(size_t length) {
    lean_object *bytes = lean_alloc_sarray(1, length, length);
    if (__wasi_random_get(lean_sarray_cptr(bytes), length)) __builtin_trap();
    return lean_io_result_mk_ok(bytes);
}

// Neither verifier nor sealer needs these facilities. Fail closed on any
// unexpected call. A trap invalidates the whole worker.
void *__cxa_allocate_exception(size_t) { __builtin_trap(); }
void __cxa_throw(void *, void *, void (*)(void *)) { __builtin_trap(); }
lean_object *lean_get_stderr() { __builtin_trap(); }
lean_object *lean_io_bind_task(lean_object *, lean_object *, lean_object *, uint8_t) {
    __builtin_trap();
}
}
