/* Run in a fresh native process so both scalar entry points compete to
   initialize the shared HACL* context. All vectors come from test-hacl.c. */
#include <pthread.h>
#include <sched.h>
#include <stdatomic.h>
#include <stdlib.h>

extern void lean_initialize_thread(void);
extern void lean_finalize_thread(void);
extern int hacl_bytes_edge(unsigned i);

enum { workers = 8, first_product = 46 };
static atomic_uint ready;
struct trial { unsigned index; int passed; };

static void *run_pair(void *arg) {
    struct trial *test = arg;
    unsigned i = test->index;
    lean_initialize_thread();
    atomic_fetch_add(&ready, 1);
    while (atomic_load(&ready) < workers) sched_yield();

    /* Odd workers start with a product, even workers with a single power. */
    int first = hacl_bytes_edge(i % 2 ? first_product + i : i);
    int second = hacl_bytes_edge(i % 2 ? i : first_product + i);
    test->passed = first && second;
    lean_finalize_thread();
    return NULL;
}

int hacl_thread_edges(void) {
    pthread_t threads[workers];
    struct trial trials[workers];
    for (unsigned i = 0; i < workers; ++i) {
        trials[i].index = i;
        if (pthread_create(&threads[i], NULL, run_pair, &trials[i])) _Exit(2);
    }
    int passed = 1;
    for (unsigned i = 0; i < workers; ++i) {
        /* Never run the adapter's exit cleanup while a worker may use it. */
        if (pthread_join(threads[i], NULL)) _Exit(2);
        if (!trials[i].passed) passed = 0;
    }
    return passed ? 0 : 1;
}
