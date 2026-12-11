#ifndef SAFEVOTE_DRAFT_H
#define SAFEVOTE_DRAFT_H
#include "safevote.h"

#ifdef __cplusplus
extern "C" {
#endif

/* Synthetic, offline Format 2 elections only. Never log the seed or choices.
   The caller supplies fresh randomness and is responsible for its own buffers.
   The bridge clears its private input copies and draft replies when it has
   exclusive ownership at release. It cannot clear shared Lean values, other
   runtime copies or caller buffers. No guarantee of constant-time execution
   or complete memory erasure. */
typedef struct safevote_draft_v1 safevote_draft_v1;

#define SAFEVOTE_DRAFT_SEED_BYTES_V1 32
#define SAFEVOTE_DRAFT_MAX_CREDENTIAL_BYTES_V1 1048576
#define SAFEVOTE_DRAFT_MAX_CHOICES_BYTES_V1 163840
#define SAFEVOTE_DRAFT_MAX_SIGNATURE_BYTES_V1 3405

/* All inputs are borrowed for the call. Use two independently authenticated
   32-byte pins, a 32-byte voter handle and one pre-close SVA1 packet (16 MiB
   maximum). On SAFEVOTE_RESPONSE inspect the binary reply, including logical
   refusals, then pass the original pointer to safevote_free_v1 in the same
   library exactly once. That call clears the reply before freeing it.
   No NUL terminator.
   Logical refusals for all calls are UTF-8 "refuse <code>".

   Present verifies the account and returns the available ballot as UTF-8
   JSON. No choices, seed or session are needed. Both review calls recheck inputs. */
int safevote_draft_present_v1(const uint8_t *definition_pin, size_t definition_pin_len,
                              const uint8_t *election_code, size_t election_code_len,
                              const uint8_t *handle, size_t handle_len,
                              const uint8_t *credential, size_t credential_len,
                              const uint8_t *evidence, size_t evidence_len,
                              uint8_t **response, size_t *response_len);

/* Replay both SVA1 packets (up to 16 MiB each) under the same pins and
   credential. Return the next presentation only for a consistent extension
   or an unchanged history. This does not establish freshness. Same output
   ownership as present. No session is created. */
int safevote_draft_refresh_v1(const uint8_t *definition_pin, size_t definition_pin_len,
                              const uint8_t *election_code, size_t election_code_len,
                              const uint8_t *handle, size_t handle_len,
                              const uint8_t *credential, size_t credential_len,
                              const uint8_t *evidence, size_t evidence_len,
                              const uint8_t *next_evidence, size_t next_evidence_len,
                              uint8_t **response, size_t *response_len);

/* Explicit credential change for the same handle. Require a strictly
   longer witnessed history and a different authorized public credential
   body (at most 1 MiB). The two evidence packets have independent 16 MiB
   limits. Same presentation and ownership as refresh. Never transfers
   marks, keys or a pending review. */
int safevote_draft_reissue_v1(const uint8_t *definition_pin, size_t definition_pin_len,
                              const uint8_t *election_code, size_t election_code_len,
                              const uint8_t *handle, size_t handle_len,
                              const uint8_t *credential, size_t credential_len,
                              const uint8_t *evidence, size_t evidence_len,
                              const uint8_t *next_evidence, size_t next_evidence_len,
                              const uint8_t *replacement, size_t replacement_len,
                              uint8_t **response, size_t *response_len);

/* A successful review also sets *draft to an owned opaque handle. All other
   begin or select outcomes leave *draft NULL. Supply distinct output slots.
   Review replies are "SVP1" + 32 tracker bytes + the exact signing input. */
int safevote_draft_begin_v1(const uint8_t *definition_pin, size_t definition_pin_len,
                            const uint8_t *election_code, size_t election_code_len,
                            const uint8_t *handle, size_t handle_len,
                            const uint8_t *credential, size_t credential_len,
                            const uint8_t *seed, size_t seed_len,
                            const uint8_t *choices, size_t choices_len,
                            const uint8_t *evidence, size_t evidence_len,
                            safevote_draft_v1 **draft,
                            uint8_t **response, size_t *response_len);

/* Same ownership, bounds and review result as begin. Replace the canonical
   choice packet with the compact UTF-8 JSON array from docs/spec/private-choices.md:
   ["sv2/select/1","<lowercase SHA-256 hex of exact presentation bytes>",rows].
   Supply one [contestId, [selectedOptionId,...]] row per displayed contest
   in display order. Keep these bytes private, even when the call fails. */
int safevote_draft_select_v1(const uint8_t *definition_pin, size_t definition_pin_len,
                            const uint8_t *election_code, size_t election_code_len,
                            const uint8_t *handle, size_t handle_len,
                            const uint8_t *credential, size_t credential_len,
                            const uint8_t *seed, size_t seed_len,
                            const uint8_t *selection, size_t selection_len,
                            const uint8_t *evidence, size_t evidence_len,
                            safevote_draft_v1 **draft,
                            uint8_t **response, size_t *response_len);

/* Finish and cancel may race on a shared handle. Only one can consume it.
   Even a failed signature, changed prefix or malformed finish consumes the
   review. Supply the current authenticated pins and SVA1 evidence again.
   Success yields a candidate for submission, never an admission receipt.
   An "SVB1" reply contains length-prefixed entry, header and credential,
   then a part count and that many length-prefixed parts (all numbers u32
   big-endian). A successful cancellation returns UTF-8 "cancelled". */
int safevote_draft_finish_v1(safevote_draft_v1 *draft,
                             const uint8_t *definition_pin, size_t definition_pin_len,
                             const uint8_t *election_code, size_t election_code_len,
                             const uint8_t *evidence, size_t evidence_len,
                             const uint8_t *signature, size_t signature_len,
                             uint8_t **response, size_t *response_len);

int safevote_draft_cancel_v1(safevote_draft_v1 *draft,
                             uint8_t **response, size_t *response_len);

/* Release exactly once, including after completion or cancellation, and
   only after all calls using this handle have returned. NULL is harmless. */
void safevote_draft_free_v1(safevote_draft_v1 *draft);

#ifdef __cplusplus
}
#endif
#endif
