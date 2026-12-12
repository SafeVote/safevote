#ifndef SAFEVOTE_H
#define SAFEVOTE_H
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define SAFEVOTE_MAX_LOG_ENTRY_BYTES_V1 65535
#define SAFEVOTE_MAX_LOG_ENTRY_RESPONSE_BYTES_V1 131582
#define SAFEVOTE_MAX_RECORDED_BYTES_V1 4194304
#define SAFEVOTE_MAX_TALLY_BYTES_V1 16777216
#define SAFEVOTE_MAX_OPEN_TALLY_BYTES_V1 85983232
#define SAFEVOTE_MAX_OPEN_TALLY_RESPONSE_BYTES_V1 16777216
#define SAFEVOTE_MAX_RECEIPT_LOOKUP_BYTES_V1 (36 + SAFEVOTE_MAX_TALLY_BYTES_V1)
#define SAFEVOTE_MAX_OPEN_RECEIPT_BYTES_V1 (36 + SAFEVOTE_MAX_OPEN_TALLY_BYTES_V1)
#define SAFEVOTE_MAX_AMENDED_RECEIPT_BYTES_V1 (36 + SAFEVOTE_MAX_TALLY_BYTES_V1)
#define SAFEVOTE_MAX_DEFINITION_BYTES_V1 16777216
#define SAFEVOTE_MAX_PENDING_BYTES_V1 33554504
#define SAFEVOTE_MAX_PENDING_PAIR_BYTES_V1 50331724
#define SAFEVOTE_MAX_PENDING_PAIR_RESPONSE_BYTES_V1 640
#define SAFEVOTE_MAX_OBSERVER_HISTORY_BYTES_V1 16785448
#define SAFEVOTE_MAX_OBSERVER_RECENCY_BYTES_V1 16785472
#define SAFEVOTE_MAX_OBSERVER_HISTORY_RESPONSE_BYTES_V1 135
#define SAFEVOTE_REVIEW_POLICY_BYTES_V1 29
#define SAFEVOTE_REVIEW_SOURCE_POLICY_BYTES_V1 4191
#define SAFEVOTE_REVIEW_SOURCE_OVERHEAD_V1 3417
#define SAFEVOTE_PIN_BYTES_V1 32

enum safevote_status_v1 {
    SAFEVOTE_RESPONSE = 0,  /* Inspect the reply for acceptance or refusal. */
    SAFEVOTE_ARGUMENT = 1,
    SAFEVOTE_TOO_LARGE = 2,
    SAFEVOTE_RUNTIME = 3,
    SAFEVOTE_ALLOCATION = 4
};

/* The v1 suffix identifies the C ABI. All operations use Format 2.
   Supply both output pointers. On status zero the caller owns exactly
   *response_len bytes and releases them with safevote_free_v1. The library
   owns a process-lifetime Lean runtime. */

/* Decode the six fields of one canonical public log entry at depth 16.
   Response: JSON with rowType, decimal-string version, critical, and lowercase
   hex id, bodyDigest and publicFieldsCbor, or "refuse <code>". */
int safevote_decode_log_entry_v1(const uint8_t *entry, size_t entry_len,
                                uint8_t **response, size_t *response_len);

/* Verify public recorded-ballot evidence using independently authenticated
   mode (0 for test, 1 for live), definition digest and election code.
   Both pins are exactly 32 bytes. Evidence is at most 4 MiB, excluding pins.
   A response is UTF-8 text without a newline or NUL:
   "recorded <trackerHex> <rootHex> <index>" or "refuse <code>".
   A response alone does not establish acceptance. */
int safevote_verify_recorded_v1(uint32_t mode,
                                const uint8_t *definition_pin, size_t definition_pin_len,
                                const uint8_t *election_code, size_t election_code_len,
                                const uint8_t *evidence, size_t evidence_len,
                                uint8_t **response, size_t *response_len);

/* Verify a public format 2 sum tally. Supply the same independently
   authenticated mode and 32-byte pins as safevote_verify_recorded_v1.
   Evidence is a single SVT1 packet, at most 16 MiB excluding both pins.
   On status zero the UTF-8 reply is one JSON object or "refuse <code>",
   without a newline or NUL. */
int safevote_verify_tally_v1(uint32_t mode,
                             const uint8_t *definition_pin, size_t definition_pin_len,
                             const uint8_t *election_code, size_t election_code_len,
                             const uint8_t *evidence, size_t evidence_len,
                             uint8_t **response, size_t *response_len);

/* Combined open tally, test elections only. Verifies both count paths and
   reports the open contests, including write-ins. Supply one SVU1 packet
   of at most 82 MiB excluding the pins. Same status and reply ownership as
   safevote_verify_tally_v1. Mode 1 returns a Lean refusal. */
int safevote_verify_open_tally_v1(uint32_t mode,
                                  const uint8_t *definition_pin, size_t definition_pin_len,
                                  const uint8_t *election_code, size_t election_code_len,
                                  const uint8_t *evidence, size_t evidence_len,
                                  uint8_t **response, size_t *response_len);

/* Test elections only. Same SVT1 input, limits, status and ownership as
   safevote_verify_tally_v1. Adds one disposition per ballot in log order
   (position, revision, tracker, counted). Mode 1 returns a Lean refusal. */
int safevote_verify_disposition_v1(uint32_t mode,
                                   const uint8_t *definition_pin, size_t definition_pin_len,
                                   const uint8_t *election_code, size_t election_code_len,
                                   const uint8_t *evidence, size_t evidence_len,
                                   uint8_t **response, size_t *response_len);

/* Private receipt lookup for a test SVT1. Keep the selector local. Input:
   32-byte tracker, u32be revision (1..256), then the SVT1 (up to 16 MiB).
   Same status and ownership as safevote_verify_tally_v1. On success the
   report covers only this receipt. Mode 1 returns a Lean refusal. */
int safevote_verify_receipt_lookup_v1(uint32_t mode,
                                      const uint8_t *definition_pin, size_t definition_pin_len,
                                      const uint8_t *election_code, size_t election_code_len,
                                      const uint8_t *evidence, size_t evidence_len,
                                      uint8_t **response, size_t *response_len);

/* Verify a private receipt against a complete test SVU1 tally. Same tracker,
   revision and response as ordinary receipt lookup, with up to 82 MiB of SVU1. */
int safevote_verify_open_receipt_v1(uint32_t mode,
                                    const uint8_t *definition_pin, size_t definition_pin_len,
                                    const uint8_t *election_code, size_t election_code_len,
                                    const uint8_t *evidence, size_t evidence_len,
                                    uint8_t **response, size_t *response_len);

/* Test mode. Input: 32-byte tracker, u32be revision (1..256), SVX1 (up to 16 MiB).
   Replay under both independent pins. Returns the exact receipt report or refusal. */
int safevote_verify_amended_receipt_v1(uint32_t mode,
                                       const uint8_t *definition_pin, size_t definition_pin_len,
                                       const uint8_t *election_code, size_t election_code_len,
                                       const uint8_t *evidence, size_t evidence_len,
                                       uint8_t **response, size_t *response_len);

/* Verify a witnessed pre-close definition timeline, or a ballot at the
   corresponding amended state. Both take one packet of at most 16 MiB,
   excluding the independently authenticated pins. Same mode, status, reply
   ownership and byte lengths as safevote_verify_tally_v1. */
int safevote_verify_definition_v1(uint32_t mode,
                                  const uint8_t *definition_pin, size_t definition_pin_len,
                                  const uint8_t *election_code, size_t election_code_len,
                                  const uint8_t *evidence, size_t evidence_len,
                                  uint8_t **response, size_t *response_len);

int safevote_verify_amended_ballot_v1(uint32_t mode,
                                      const uint8_t *definition_pin, size_t definition_pin_len,
                                      const uint8_t *election_code, size_t election_code_len,
                                      const uint8_t *evidence, size_t evidence_len,
                                      uint8_t **response, size_t *response_len);

/* Verify all admissions in one SVA1 packet of at most 16 MiB, excluding
   both pins. Same mode, status and reply ownership as safevote_verify_tally_v1.
   A successful report describes pre-close admissions, not a count. */
int safevote_verify_admissions_v1(uint32_t mode,
                                  const uint8_t *definition_pin, size_t definition_pin_len,
                                  const uint8_t *election_code, size_t election_code_len,
                                  const uint8_t *evidence, size_t evidence_len,
                                  uint8_t **response, size_t *response_len);

/* Test elections only. Compare one private saved submission with a
   witnessed history locally. Evidence is the saved size (u32), root and
   tracker (32 bytes each), SVB1 length (u32), SVB1 and SVA1 remainder.
   Both integers are big-endian. Each packet is at most 16 MiB, excluding
   the 72 bytes of framing and both independent pins. Same status and
   ownership as safevote_verify_admissions_v1. Mode 1 returns a Lean refusal.
   The JSON status (pending, exact or occupied) describes only the saved
   position in this history. Never send the private request to a server. */
int safevote_check_pending_v1(uint32_t mode,
                              const uint8_t *definition_pin, size_t definition_pin_len,
                              const uint8_t *election_code, size_t election_code_len,
                              const uint8_t *evidence, size_t evidence_len,
                              uint8_t **response, size_t *response_len);

/* Compare the same private submission against two witnessed histories.
   After the framed SVB1 above, supply a big-endian u32 length and first
   SVA1, then the second SVA1 through EOF. Each packet is nonempty and
   at most 16 MiB. The 76 framing bytes exclude both pins. Test mode only.
   The reply contains both findings and their relation, or "refuse <code>".
   Same ownership as safevote_check_pending_v1. Keep this check local. */
int safevote_check_pending_pair_v1(uint32_t mode,
                                   const uint8_t *definition_pin, size_t definition_pin_len,
                                   const uint8_t *election_code, size_t election_code_len,
                                   const uint8_t *evidence, size_t evidence_len,
                                   uint8_t **response, size_t *response_len);

/* Test elections only. Supply an independently obtained 32-byte observer
   trust code followed by SVJ1: magic, big-endian u32 attestation length,
   canonical attestation (1..8192 bytes) and SVA1 (1 byte..16 MiB).
   The two election pins are separate. Same status and reply ownership as
   safevote_check_pending_pair_v1. The reply is {"check":"authenticated"}
   or "refuse <code>". Mode 1 returns a Lean refusal. */
int safevote_verify_observer_history_v1(uint32_t mode,
                                        const uint8_t *definition_pin, size_t definition_pin_len,
                                        const uint8_t *election_code, size_t election_code_len,
                                        const uint8_t *evidence, size_t evidence_len,
                                        uint8_t **response, size_t *response_len);

/* Prefix the trusted code and SVJ1 file with three big-endian uint64 values
   in seconds (now, maximum age, future skew). Same ownership and mode rules.
   Returns {"check":"recent"}, {"check":"outside-window"} or "refuse <code>". */
int safevote_assess_observer_history_v1(uint32_t mode,
                                        const uint8_t *definition_pin, size_t definition_pin_len,
                                        const uint8_t *election_code, size_t election_code_len,
                                        const uint8_t *evidence, size_t evidence_len,
                                        uint8_t **response, size_t *response_len);

/* Verify guardian readiness and zero reports in one witnessed SVO1 packet.
   Same independent pins, mode, 16 MiB bound, status and reply ownership as
   safevote_verify_admissions_v1. A valid snapshot may have no quorum.
   The report does not establish timing or authorize opening. */
int safevote_verify_opening_v1(uint32_t mode,
                               const uint8_t *definition_pin, size_t definition_pin_len,
                               const uint8_t *election_code, size_t election_code_len,
                               const uint8_t *evidence, size_t evidence_len,
                               uint8_t **response, size_t *response_len);

/* Verify both closes and selection in one SVC1 packet of at most 16 MiB,
   excluding both pins. Same mode, status and ownership as safevote_verify_tally_v1.
   The report identifies selected ballots and surviving parts. It does not verify totals. */
int safevote_verify_amended_canvass_v1(uint32_t mode,
                                       const uint8_t *definition_pin, size_t definition_pin_len,
                                       const uint8_t *election_code, size_t election_code_len,
                                       const uint8_t *evidence, size_t evidence_len,
                                       uint8_t **response, size_t *response_len);

/* Verify a witnessed sum tally with definition amendments and both closes.
   Same independent pins, mode, 16 MiB evidence bound, status, reply format
   and ownership as safevote_verify_tally_v1. */
int safevote_verify_amended_tally_v1(uint32_t mode,
                                     const uint8_t *definition_pin, size_t definition_pin_len,
                                     const uint8_t *election_code, size_t election_code_len,
                                     const uint8_t *evidence, size_t evidence_len,
                                     uint8_t **response, size_t *response_len);

/* Verify two public SVT1 packets under the same independently authenticated
   mode and pins, then compare both closes and the full ordered entry log.
   Supply 1 through SAFEVOTE_MAX_TALLY_BYTES_V1 bytes per packet. Same status
   and ownership as safevote_verify_tally_v1. Replies are "refuse <code>" or
   "agreed <rootHex> <size>". Agreement establishes no freshness or source
   independence. */
int safevote_verify_agreement_v1(uint32_t mode,
                                 const uint8_t *definition_pin, size_t definition_pin_len,
                                 const uint8_t *election_code, size_t election_code_len,
                                 const uint8_t *left, size_t left_len,
                                 const uint8_t *right, size_t right_len,
                                 uint8_t **response, size_t *response_len);

/* Verify two public SVX1 packets under the same independently authenticated
   mode and pins, then compare both closes and the full ordered entry log.
   Supply 1 through SAFEVOTE_MAX_TALLY_BYTES_V1 bytes per packet. Same status
   and ownership as safevote_verify_tally_v1. Replies are "refuse <code>" or
   "agreed <rootHex> <size>". Agreement establishes no freshness or source
   independence. */
int safevote_verify_amended_agreement_v1(uint32_t mode,
                                 const uint8_t *definition_pin, size_t definition_pin_len,
                                 const uint8_t *election_code, size_t election_code_len,
                                 const uint8_t *left, size_t left_len,
                                 const uint8_t *right, size_t right_len,
                                 uint8_t **response, size_t *response_len);

/* Same comparison and bounds as the corresponding SVT1 and SVX1 calls.
   Success reports both copies' signed checkpoint times as JSON.
   A refusal returns no partial report. No source or freshness claim. */
int safevote_verify_agreement_report_v1(uint32_t mode,
                                 const uint8_t *definition_pin, size_t definition_pin_len,
                                 const uint8_t *election_code, size_t election_code_len,
                                 const uint8_t *left, size_t left_len,
                                 const uint8_t *right, size_t right_len,
                                 uint8_t **response, size_t *response_len);

int safevote_verify_amended_agreement_report_v1(uint32_t mode,
                                 const uint8_t *definition_pin, size_t definition_pin_len,
                                 const uint8_t *election_code, size_t election_code_len,
                                 const uint8_t *left, size_t left_len,
                                 const uint8_t *right, size_t right_len,
                                 uint8_t **response, size_t *response_len);

/* Apply an independently supplied SVR1 policy to two completed records.
   Each input is nonempty and at most SAFEVOTE_MAX_TALLY_BYTES_V1 bytes.
   Only the 4191-byte source policy allows 3417 extra bytes per signed delivery.
   Same output ownership and status as safevote_verify_recorded_v1. Inspect
   "satisfied" in the JSON reply. A valid comparison may miss the time window. */
int safevote_verify_review_v1(uint32_t mode,
                              const uint8_t *definition_pin, size_t definition_pin_len,
                              const uint8_t *election_code, size_t election_code_len,
                              const uint8_t *policy, size_t policy_len,
                              const uint8_t *left, size_t left_len,
                              const uint8_t *right, size_t right_len,
                              uint8_t **response, size_t *response_len);

/* Verify two public recordings against the same pins and compare their logs.
   Each evidence buffer must contain 1 through 4194304 bytes. Same status and
   ownership as safevote_verify_recorded_v1. Replies are "refuse <code>" or
   "consistent <earlierRootHex> <earlierSize> <laterRootHex> <laterSize>".
   Equal logs are consistent. This does not establish freshness or counting. */
int safevote_verify_extension_v1(uint32_t mode,
                                 const uint8_t *definition_pin, size_t definition_pin_len,
                                 const uint8_t *election_code, size_t election_code_len,
                                 const uint8_t *earlier, size_t earlier_len,
                                 const uint8_t *later, size_t later_len,
                                 uint8_t **response, size_t *response_len);

void safevote_free_v1(uint8_t *response);

#ifdef __cplusplus
}
#endif
#endif
