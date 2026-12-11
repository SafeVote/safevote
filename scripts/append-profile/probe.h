/* Used only in a temporary copy of the generated native CLI sources. */
struct sv_probe {
    unsigned int phase;
    unsigned long long start, children;
    struct sv_probe *parent;
};
void sv_enter(struct sv_probe *, unsigned int);
void sv_leave(struct sv_probe *);
#define SV_MEASURE(n) \
    struct sv_probe sv_scope __attribute__((cleanup(sv_leave))); \
    sv_enter(&sv_scope, n)
