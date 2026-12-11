#include <lean/lean.h>
#include <stdio.h>
#include <stdlib.h>
#include <wasi/api.h>

/* Development-only reactor. The Lean driver constructs and checks each
   sample and returns the CSV after all timing windows have closed. */
extern lean_object *initialize_BenchmarkChoiceNames(uint8_t builtin);
extern lean_object *sv_choice_benchmark(void);
extern lean_object *sv_choice_factors(uint8_t allocations);
extern lean_object *sv_choice_sha(void);
extern void vir_set_io_initializing(uint8_t);

/* Only the disposable allocation run links --wrap=malloc. Count requests
   reaching that symbol, including Lean's constructors and byte arrays. */
static uint32_t requests;
static int allocations;
extern void *__real_malloc(size_t size);

void *__wrap_malloc(size_t size) {
    if (++requests >= (UINT32_C(1) << 31)) __builtin_trap();
    return __real_malloc(size);
}

lean_object *lean_io_mono_nanos_now(void) {
    /* In count mode the exact same batch boundaries read the cumulative
       counter. A small Nat is an immediate, so neither read allocates. */
    if (allocations) return lean_box(requests);
    __wasi_timestamp_t ns;
    if (__wasi_clock_time_get(__WASI_CLOCKID_MONOTONIC, 1, &ns)) __builtin_trap();
    return lean_uint64_to_nat(ns);
}

int start(int mode) {
    lean_object *init = initialize_BenchmarkChoiceNames(1);
    int ok = lean_io_result_is_ok(init);
    lean_dec(init);
    vir_set_io_initializing(0);
    if (!ok) return 0;
    /* Prevent an uninstrumented link from reporting zero allocations.
       Indirection keeps the test allocation from being optimized away. */
    void *(*volatile allocate)(size_t) = malloc;
    uint32_t before = requests;
    void *probe = allocate(65);
    if (!probe) return 0;
    free(probe);
    allocations = mode == 2 || mode == 3;
    if (requests - before != (uint32_t)allocations) return 0;
    lean_object *result = mode == 3 ? sv_choice_sha()
        : mode ? sv_choice_factors(allocations) : sv_choice_benchmark();
    ok = lean_io_result_is_ok(result) &&
         puts(lean_string_cstr(lean_io_result_get_value(result))) >= 0 &&
         fflush(stdout) == 0;
    lean_dec(result);
    return ok;
}
