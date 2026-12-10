#ifndef SAFEVOTE_H
#define SAFEVOTE_H
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define SAFEVOTE_MAX_REQUEST_BYTES_V1 1048576

enum safevote_status_v1 {
    SAFEVOTE_RESPONSE = 0,  /* Inspect "ok" in the JSON response. */
    SAFEVOTE_ARGUMENT = 1,
    SAFEVOTE_TOO_LARGE = 2,
    SAFEVOTE_RUNTIME = 3,
    SAFEVOTE_ALLOCATION = 4
};

/* One bounded request. Supply both output pointers. On success the caller owns
   exactly *response_len bytes and releases them with safevote_free_v1.
   Each call is independent. The library owns a process-lifetime Lean runtime. */
int safevote_eval_v1(const uint8_t *request, size_t request_len,
                     uint8_t **response, size_t *response_len);

/* In-memory box-seal for synthetic elections. Same bounds, status and ownership
   as safevote_eval_v1. The request contains private choices and fresh random
   scalars. Never log it or send it to a service. Only the unsigned body or a
   refusal is returned. No constant-time execution or memory erasure guarantee. */
int safevote_seal_v1(const uint8_t *request, size_t request_len,
                     uint8_t **response, size_t *response_len);

void safevote_free_v1(uint8_t *response);

#ifdef __cplusplus
}
#endif
#endif
