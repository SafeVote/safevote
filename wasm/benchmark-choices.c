#include <lean/lean.h>
#include <stdio.h>
#include <wasi/api.h>

/* Development-only reactor. The Lean driver constructs and checks each
   sample and returns the CSV after all timing windows have closed. */
extern lean_object *initialize_BenchmarkChoiceNames(uint8_t builtin);
extern lean_object *sv_choice_benchmark(void);
extern lean_object *sv_choice_factors(void);
extern void vir_set_io_initializing(uint8_t);

lean_object *lean_io_mono_nanos_now(void) {
    __wasi_timestamp_t ns;
    if (__wasi_clock_time_get(__WASI_CLOCKID_MONOTONIC, 1, &ns)) __builtin_trap();
    return lean_uint64_to_nat(ns);
}

int start(int factors) {
    lean_object *init = initialize_BenchmarkChoiceNames(1);
    int ok = lean_io_result_is_ok(init);
    lean_dec(init);
    vir_set_io_initializing(0);
    if (!ok) return 0;
    lean_object *result = factors ? sv_choice_factors() : sv_choice_benchmark();
    ok = lean_io_result_is_ok(result) &&
         puts(lean_string_cstr(lean_io_result_get_value(result))) >= 0 &&
         fflush(stdout) == 0;
    lean_dec(result);
    return ok;
}
