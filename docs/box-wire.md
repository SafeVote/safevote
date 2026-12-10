# Format 1 reference for public returns and recounts

**Historical format.** This page describes the line-oriented `sv-box-1` protocol. The [current Format 2 verifier](spec/tally-wire.md) reads binary records and requires a definition pin and election code. Its [saved receipts](disputes.md) are different from the signed tickets below.

Build the historical checker with `make reference-cli`. Use the [offline recount instructions](remote-box.md#recount-the-format-1-sample) to verify the [sample record](../examples/box-1/record.ndjson). For a new test election, follow the [Format 2 walkthrough](organizer.md#run-a-complete-format-2-test-election). Implementations include the [Lean protocol](../SafeVote/Box/Protocol.lean), [Lean recount](../SafeVote/Box/Recount.lean) and [reference checker](../remote/recount.ts).

## Framing

Use arrays and strings in the [v1 alphabet](wire.md). All decimal quantities are canonical unsigned 32-bit strings. All hex is lowercase. Let J be compact UTF-8 JSON with no whitespace or escapes. Encode each record row as J followed by LF, including the last. The checks reject blank rows, trailing records and partial final lines. Each row is at most 1,048,576 bytes before LF. The reader also bounds nesting and token sizes. File length is independent of the per-row cap. The verifier retains the enrolled keys and one effective ciphertext vector per participating key. It does not retain all revisions.

```text
["sv-box-1",config]
["key",voter]                            repeated once per eligible public key
["cast",envelope,ticket]                 zero or more in acceptance order
["close",[[witnessIndex,signature],...]]
["tally",[[guardianIndex,factors],[guardianIndex,factors]],totals]

config = [epoch,title,contests,start,stop,eligible,rollHash,guardians,intake,witnesses]
contest = [title,[optionTitle,...]]
guardian = [[A,proof],[L,proof],transport]
envelope = [body,voterSignature]
body = [voter,revision,[[bits,sumProof],...]]
bit = [[pad,data],zeroProof,oneProof]
proof = [challenge,response]
ticket = [pin,slot,time,tracker,intakeSignature]
factor = [partialDecryption,proof]
```

A title is hex encoding of 1–308 printable ASCII bytes without leading or trailing spaces. Contest titles are unique. Option titles within a contest are distinct and exclude the reserved final option `Leave blank`. Append that implicit option to every contest before constructing the vectors. Flatten all tally columns in manifest order. Roll keys are strictly ascending. Require a nonempty roll. Exclude all authority keys. Witness indices on the wire run from 0 through 3. Guardian coordinates run from 1 through 3. All slot, contest and column indices start at zero.

Use the repository's [standard group](../examples/eg-context.json). Arithmetic on group elements is modulo p, exponents are modulo q and g is the generator. A group element occupies two consecutive 256-byte hex chunks inside an array. A scalar occupies 32 bytes. A proof requires both scalars below q. RSA public moduli and signatures occupy 256 bytes each. Use exponent 65537 and RSA-PSS SHA-256 with MGF1-SHA256 and a 32-byte salt. Sign the indicated digest as the message. Epochs, pins and digests occupy 32 bytes.

## Hash and proof statements

Use `H(label, fields...)` for SHA-256 over UTF-8 `SafeVote/box-1/`, the ASCII label, a zero byte and the concatenated fields. Hash inputs use raw bytes for hex, fixed 512-byte big-endian group elements, four-byte big-endian unsigned integers and J where specified. Reduce challenges modulo q. The pin is `H("config", J(config))`. The initial roll state is `H("roll")`. Fold `H("key", previous, voter)` over the sorted list. Verify both the count and final state before admitting rows.

**Key generation.** Guardian i samples a degree-one polynomial with coefficients a and b. The public commitments are A = g^a and L = g^b. For each coefficient x at index j in 0,1 and commitment X, draw fresh w, compute c = `H("knowledge", epoch, i, j, X, g^w)` modulo q and v = w − cx. Verify by reconstructing g^v X^c. Require distinct nonidentity commitments in the subgroup and nonidentity products K = ∏A and S = ∏L. Guardian i's verification key is Yᵢ = K S^i and must be nonidentity.

Send evaluation a + bj privately to recipient j. The reference exchange uses RSA-OAEP SHA-256 with a separate transport key and label `H("exchange", J(peers), i, j)`. The pinned guardian list determines `peers`, an ordered three-object array with keys `i,epoch,commitments,transport` in that order and numeric index i. Recipient j checks g^evaluation = A L^j for every sender, sums the evaluations modulo q and confirms g^share = Yⱼ. Operators must authenticate the same announcements and discard or securely sequester setup material. There is no complaint-resolution round. A mismatch halts the exercise.

**Marking.** For contest i, context U concatenates the pin, voter modulus, revision and i. Use the [shared binary proof](../SafeVote/Profile/Crypto.lean) with election key K and bit context `H("selection", U, j)` for option j. Both components of each ciphertext must be subgroup elements. Every individual pad must be nonidentity.

For an encrypted bit (a,b) = (g^r,K^r g^m), reconstruct Rₜ = g^vₜ a^cₜ and Tₜ = K^vₜ (b/g^t)^cₜ for t in 0,1. Add the two branch challenges modulo q. Require the sum to equal SHA-256 reduced modulo q over the following ordered bytes.

```text
UTF8("SafeVote/remote-1/bit") || 0x00 || bitContext || K || a || b || R₀ || T₀ || R₁ || T₁
```

The literal `SafeVote/remote-1/bit` remains part of the `sv-box-1` transcript. Changing it would invalidate existing proofs.

The branch for t ≠ m uses simulated scalars. For the genuine branch choose fresh w, use (g^w,K^w) as its commitments, subtract the simulated challenge from the total challenge and respond with w − c·r. The [shared bit primitive](../SafeVote/Profile/Crypto.lean) defines this one inherited hash domain.

Let (A,B) be the product of all ciphertexts in this contest. Prove equality of discrete logs for (g,A) and (K,B/g) using their summed nonce. Hash `H("one", U, H("vector", J(bits)), g^w, K^w)`. The verifier substitutes g^v A^c and K^v (B/g)^c for the last two elements. All real and simulated proofs, nonces, witnesses and credentials require fresh cryptographic randomness.

**Admission.** The voter signs the tracker `H("cast", pin, J(body))`. Intake signs M = `H("accepted", pin, slot, time, tracker)`. Check both signatures, enrollment, the full ordered contest vector and every proof. Enforce the half-open time window and nondecreasing times. Each credential begins at revision 1. Only the immediate successor is admissible. Exact retries produce no new row. Replace the current map value for that credential. A later gap, repeat or reorder invalidates the record.

**Close.** Start the chain at `H("start", pin)`. Fold `H("link", previous, M)` over the zero-based consecutive slots. The terminal digest D is `H("close", pin, admissionCount, chain)`. Verify three or four distinct witness signatures on D. The digest commits to signed statements, independent of the random PSS salt. Count one ciphertext vector per map entry and multiply by column. The empty product is (1,1).

**Decryption.** For column j and aggregate (A,B), guardian i releases F = A^share and proves equality of logs for (g,Yᵢ) and (A,F). Use challenge `H("share", D, i, j, Yᵢ, A, B, F, g^w, A^w)` and response w − c·share. Verify against g^v Yᵢ^c and A^v F^c. Check exactly two complete, distinct guardian vectors. For indices i and k the weight for i is k/(k−i) modulo q. For each count n require B = g^n Fᵢ^weightᵢ Fₖ^weightₖ and 0 ≤ n ≤ turnout. Each contest's counts must sum to turnout. No individual ballot decryption is needed.

## Private status request

The retired Format 1 listener accepted a private status request outside the public transcript. Its compact JSON body was `[voter,second,nonce,signature]`. The voter signed `H("status", pin, voter, second, nonce)` with the same signature scheme as admission. The digest used the 256-byte voter modulus, a four-byte big-endian Unix timestamp and a fresh 32-byte nonce. The request encoded the time as canonical decimal seconds and the nonce as 64 lowercase hex characters. The verifier rejected a timestamp more than 90 seconds from its clock.

Neither the request nor the reply belongs in a public archive. A confirmed envelope and ticket are independently verifiable. Only a final recount can establish inclusion.

## Interfaces and claims

The [reference executable](../ReferenceMain.lean) at `.lake/build/bin/safevote-reference` takes a mode and independently obtained pin, reading rows from stdin. `inspect` ends immediately before the close, `aggregate` ends immediately after that close, and `recount` requires a complete result. For a private check, use `recount-with-receipt PIN`. Send a single compact ticket followed by LF, then the unmodified public record, all through stdin. The first line has the same byte bound and strict parser as a row. It stays outside the board hash. The CLI rejects receipts passed as command-line arguments. Keep the ticket out of shell history and process listings by using stdin. A valid count can have a disputed receipt. Check the returned `receipt` field explicitly.

| Value | Meaning |
| --- | --- |
| `counted` | The signed ticket matches its slot and that tracker survived filtering. |
| `superseded` | The ticket matches, and a later authenticated revision counted. |
| `outside-close` | The signed slot lies beyond the witnessed record. Preserve evidence. |
| `slot-conflict` | A different signed statement occupies that slot. Preserve evidence. |
| `not-requested` | No receipt was submitted. |

For individual checks, run [`safevote-reference`](wire.md) without arguments and send `["safevote-1",operation,[pin,config],body]` with `box-config` and an empty array, `box-envelope` and an envelope, or `box-receipt` and a ticket. These validate isolated artifacts. Membership, revision continuity, completeness relative to the signed close and the resulting totals require a recount. The [public host bindings](clients.md) support Format 2 only.

The local `safevote-reference private-box` command supports synthetic `box-seal`, `box-check-body` and `box-challenge` requests. The command reads a bounded, canonical request from stdin. Keep this data out of command arguments, files, logs and network requests. The [test vectors](../tests/Seal.lean) use predictable draws solely for comparison. [CLI tests](../tests/test_seal.ts) cover rejected requests and discarded openings.
