/* Linked only into the native benchmark. All three wrappers forward
   the original arguments and result, preserving Lean ownership. */
#include <lean/lean.h>
#include <sys/resource.h>
#include <stdlib.h>

static uint64_t decoded, bound, verified;

uint64_t sv_scan_metric(uint32_t field) {
    switch (field) {
    case 0: decoded = bound = verified = 0; return 0;
    case 1: return decoded;
    case 2: return bound;
    case 3: {
        struct rusage usage;
        if (getrusage(RUSAGE_SELF, &usage)) abort();
#ifdef __APPLE__
        return (uint64_t)usage.ru_maxrss;
#elif defined(__linux__)
        return (uint64_t)usage.ru_maxrss * 1024;
#else
#error "Unknown ru_maxrss unit"
#endif
    }
    case 4: return verified;
    default: abort();
    }
}

#define CORE(name) lp_safevote_SafeVote_Format2_##name
typedef lean_object *Obj;
extern Obj CORE(LogEntry_decode)(Obj, Obj);
extern Obj CORE(BallotHeader_bind)(uint64_t, Obj, Obj, Obj);
extern Obj CORE(SignedBallot_verifyBound___redArg)(Obj, Obj, Obj, Obj, Obj);

Obj count_decode(Obj limits, Obj bytes) {
    ++decoded;
    return CORE(LogEntry_decode)(limits, bytes);
}

Obj count_bind(uint64_t version, Obj election, Obj entry, Obj body) {
    ++bound;
    return CORE(BallotHeader_bind)(version, election, entry, body);
}

Obj count_verified(Obj snapshot, Obj policy, Obj budget, Obj evidence, Obj header) {
    ++verified;
    return CORE(SignedBallot_verifyBound___redArg)(snapshot, policy, budget, evidence, header);
}
