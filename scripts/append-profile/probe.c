#define _POSIX_C_SOURCE 200809L
#include <stdio.h>
#include <stdlib.h>
#include <time.h>
#include "probe.h"
#include "names.h"

/* A single synchronous CLI request. Do not inspect any Lean value. */
#define COUNT (sizeof names / sizeof *names)
static struct sv_probe *top;
static struct {
    unsigned long long calls, inclusive, exclusive;
} samples[COUNT];

static unsigned long long now(void) {
    struct timespec ts;
    if (clock_gettime(CLOCK_MONOTONIC, &ts)) abort();
    return ts.tv_sec * 1000000000ULL + ts.tv_nsec;
}

void sv_enter(struct sv_probe *s, unsigned int phase) {
    if (phase >= COUNT) abort();
    s->phase = phase;
    s->children = 0;
    s->parent = top;
    top = s;
    s->start = now();
}

void sv_leave(struct sv_probe *s) {
    unsigned long long elapsed = now() - s->start;
    if (top != s || s->children > elapsed) abort();
    top = s->parent;
    if (top) top->children += elapsed;
    samples[s->phase].calls++;
    samples[s->phase].inclusive += elapsed;
    samples[s->phase].exclusive += elapsed - s->children;
}

__attribute__((destructor)) static void report(void) {
    if (top) abort();
    for (unsigned int i = 0; i < COUNT; ++i) {
        fprintf(stderr, "%c\"%s\":[%llu,%llu,%llu]", i ? ',' : '{', names[i],
                samples[i].calls, samples[i].inclusive, samples[i].exclusive);
    }
    fputs("}\n", stderr);
}
