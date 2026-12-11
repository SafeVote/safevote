# Arithmetic in the Format 2 poll

**Keep ordinary GMP for bounded public verification on macOS arm64
and Linux x86-64.** The poll needs no private decryption exponent to admit a ballot
or verify a count. Node handles signing keys separately. Keep
private ballot preparation and guardian arithmetic restricted to synthetic
data until the complete secret path has been reviewed on each target.

## What runs where

The [supervised poll](../scripts/dev/poll.ts) runs a Node supervisor, local
voter and organizer sites, device children and native Lean commands. SQLite
or PostgreSQL holds the primary record. The [Linux stack](../deploy/container/compose.yaml)
uses loopback HTTP and a PostgreSQL Unix socket. The [holder](../scripts/dev/holder-transport.ts)
also uses loopback. The voter site can read history and submit signed ballots.
Only the organizer site exposes the registrar’s approved replacement and the
operator’s close and count action. The supervisor owns the signer callbacks
and recovery operations. The [developer demo](../scripts/dev/election.ts)
passes a witness callback directly to intake, bypassing the supervised
admission journal.

| Operation | Code and data reaching arithmetic | Decision |
| --- | --- | --- |
| Cast, replace a credential, replay a saved record | [Service](../remote/format2/service.ts) → [coordinator](../remote/format2/coordinator.ts) → [native commands](../remote/format2/recording.ts) propose and check the append. [Admission replay](../SafeVote/Format2/AdmissionReport.lean) checks the supplied prefix, including signatures, ceremony commitments, group membership, ciphertexts and [range proofs](../SafeVote/Format2/ContestProof.lean). | Keep GMP for the public equations, including [P-384 verification](../SafeVote/Sig/Ecdsa.lean). A submitted packet can still identify its holder. Keep it out of logs. |
| Freeze, close and count | [Poll custody](../scripts/dev/poll-recording.ts) checks the frozen record. [Finalization](../remote/format2/finalize.ts) verifies both closes, aggregates selected ciphertexts, checks guardian responses and replays the signed count prefix. [SumShares](../SafeVote/Format2/SumShares.lean) verifies public factors and proofs and combines them with public interpolation weights. | Keep GMP for those public inputs. The producer stops at the recovered total, with at most 524,288 candidate comparisons per group. If results must remain embargoed, isolate that work and its timing. Ordinary recount checks supplied totals without this search. |
| Sign admissions, closing rows and counts | [Admission signer](../remote/format2/admission-signer.ts) records grants and verified results. [SigningInput](../SafeVote/Format2/SigningInput.lean) validates the statement and derives the representative. [Node crypto](../remote/format2/composite.ts) uses ML-DSA-65 and P-384, plus [SLH-DSA for record keys](../remote/format2/signing.ts). The [device child](../remote/format2/device-child.ts) keeps voter signing keys locally. | Keep private key operations out of Lean integer arithmetic. Review the actual provider, randomness, key isolation and erasure separately. Journaling controls retries and supplies no timing guarantee. |
| Count key custody | The supervised poll passes the [test authority's count callback](../remote/format2/setup.ts). The separate [test key process](../remote/format2/test-count-key-host.ts) uses an inherited pipe and [independently replays evidence](../remote/format2/count-signer-adapter.ts) before signing. | The test process shares the supervisor’s OS account. Independent production key custody remains open. |

Within one [ballot confirmation](../SafeVote/Format2/Recording.lean) or
[credential replacement](../SafeVote/Format2/Reissue.lean), Lean verifies
the old prefix and checks the candidate once. It reads back the extended
packet and verifies the new signed timeline. For an exact single-row
extension it [reuses the verified setup](../SafeVote/Format2/DefinitionTimeline.lean)
from the same request, including the guardian ceremony.
It [reuses the checked account result](../SafeVote/Format2/AdmissionAppend.lean)
with a proof of equality to full replay. Separate proposal, signer and
confirmation calls still check their own inputs.

## Paths that would need secret arithmetic

- **Guardian setup and opening.** [TestSetup](../SafeVote/Format2/TestSetup.lean)
  uses public polynomial coefficients, proof witnesses and placeholder transport
  bytes. [Rehearsal decryption](../SafeVote/Format2/TestGuardian.lean) computes
  factors with public exponents `7 + 3i` and deterministic proof witnesses.
  Anyone can decrypt these examples. [External mode](../SafeVote/Format2/SumCommand.lean)
  takes supplied factors and proofs and never falls back to the rehearsal.
  A real guardian must protect polynomial evaluation, private shares, powers
  of the aggregate, fresh proof witnesses and response arithmetic modulo `q`.
- **Share transport.** [OpenedShare](../SafeVote/Format2/OpenedShare.lean)
  checks the signed digest and the commitment equation for a scalar supplied
  by a test opener. That scalar can be zero. [RecipientFinal](../SafeVote/Format2/RecipientFinal.lean)
  also raises the generator to a supplied combined share. Neither check
  establishes decryption. The specified [hybrid HPKE transport](spec/09-guardians.md#93-share-transport)
  still needs a reviewed implementation and independent vectors.
- **Ballot generation.** The [browser](../scripts/dev/ballot.ts) and
  [terminal](../scripts/dev/holder-draft.ts) run private Wasm workers. The
  [native draft interface](../native/safevote_draft.h) is another synthetic
  client path. [Nonce derivation](../SafeVote/Format2/Nonce.lean) now
  [reduces the integer suite’s 32-byte digest](../SafeVote/Profile/Reduce256.lean)
  modulo `q` and retains the result in 32 bytes. The integer suite uses
  [fixed-width arithmetic](assurance.md#fixed-width-integer-scalars)
  for nonce sums and the honest response. In the installed Wasm draft,
  HACL* receives the encryption nonce, encoded mark and proof witness
  directly as bytes. To compute the second ciphertext component it keeps
  both factors in fixed-width word buffers and returns only the reduced
  product. The [product theorem](../SafeVote/Profile/ScalarProduct.lean)
  depends on the numerical contracts for all three operations.
  The [integer prover](../SafeVote/Format2/ProofAssembly.lean) computes
  commitments at every public position and masks in the honest response.
  The default native and portable builds decode the private exponents for
  Lean’s `Nat.powMod`. The [optional desktop library](shared-core.md#try-the-private-arithmetic-in-the-desktop-library)
  uses 64-bit HACL* for the two private scalar operations and keeps public
  verification on GMP. The [Linux comparison](https://github.com/SafeVote/safevote/actions/runs/48799092148)
  checked the linked calls and signed client session on both Ubuntu versions.
  This candidate leaves the poll CLI and default release library unchanged.
  Review compiled selection, arithmetic and cleanup on each target before
  using real keys.

## Runtime evidence and backend limits

[Profile arithmetic](../SafeVote/Profile/Crypto.lean) uses `Nat.powMod` and
multiplication followed by remainder. In [Lean 4.36.0](../lean-toolchain),
[the external operation](https://github.com/leanprover/lean4/blob/611c117bfaf7b7ae1cfcf246ce6fba31e8f509e9/src/Init/Data/Nat/PowMod.lean#L37)
calls [`lean_nat_powmod`](https://github.com/leanprover/lean4/blob/611c117bfaf7b7ae1cfcf246ce6fba31e8f509e9/src/runtime/object.cpp#L1629-L1642).
With GMP, [Lean's integer backend](https://github.com/leanprover/lean4/blob/611c117bfaf7b7ae1cfcf246ce6fba31e8f509e9/src/runtime/mpz.cpp#L157-L222)
uses `mpz_powm`, `mpz_mul` and `mpz_tdiv_r` for these large operands.
Static linkage can hide GMP from a shared-library listing. From the
repository root, check the unstripped CLI you intend to run with the
[native arithmetic script](../scripts/check-native-arithmetic.py).

```sh
python3 -IB scripts/check-native-arithmetic.py .lake/build/bin/safevote
```

The script prints the executable’s SHA-256 and traces direct calls from
`lean_nat_powmod` to `__gmpz_powm`, optionally through `lean::mpz::powm`.
It uses `xcrun llvm-objdump` on macOS arm64 and GNU `objdump` on Linux x86-64.
The local macOS check found both calls and the GMP implementation in the
executable. A Linux `@plt` result identifies an import and leaves its runtime
provider unchecked. [Parser tests](../tests/test_native_arithmetic.py) cover
both formats.

To start at the [public subgroup selector](../SafeVote/Profile/PublicProof.lean)
in the CLI, run `python3 -IB scripts/check-native-arithmetic.py --public-member`.
This also checks the branch into [`Profile.member`](../SafeVote/Profile/Crypto.lean)
and its call to `lean_nat_powmod` against the callee entry addresses.
On macOS arm64, CLI SHA-256
`f37e9c633b2898eed5579e21c3fe0d45826925b0f1dc32cbb57ccc2a9f73ae00`
branches at `0x100052498` and calls the runtime at `0x10000c3c8`.
The same selector contains the portable path. Static inspection shows
the native path is present. It cannot tell which branch ran for a given
input or establish timing safety.

For the server CLI, run
`python3 -IB scripts/check-native-arithmetic.py --public-commitments`.
The core and container jobs apply this check to the built and packaged
executables respectively. Starting at the [guardian proof challenge](../SafeVote/Format2/SumShares.lean),
it checks both calls from `PublicProof.commitments` to the selector,
the native branch to `PublicProof.product` and both of its calls to
`Profile.power`. It follows the power function through Lean to a GMP
implementation defined in the same executable. Each target address must
match its named entry. This checks one public verification path. It cannot
establish that other callers never supply secrets.

The [native client library](../scripts/build-native.sh) ships with Lean’s
shared runtime. For that file, omit the CLI-specific flags and run
`python3 -IB scripts/check-native-arithmetic.py build/libleanshared.so`
on Linux or substitute `build/libleanshared.dylib` on macOS.
Both shared runtimes from the
[pinned release](../lean-toolchain.sha256) contain direct calls through
`lean::mpz::powm` to ordinary GMP. These are the inspected files.

| Lean 4.36.0 target | SHA-256 of the shared runtime |
| --- | --- |
| Linux x86-64 | `e2c403b411497bbc325d0a26bf57ba0132271750bf6d84e32cd61a9db4777252` |
| macOS arm64 | `9fa4e429820684b59ff37740ca77744a2cd6de70e6e963ef0904760c6921aed5` |

The [relocation test](../tests/test_core.py) copies the host library and
Lean runtime into a fresh directory and starts a clean Python process.
It looks up three symbols through the host handle. `dladdr` must locate
`safevote_verify_disposition_v1` in the relocated host and both
`lean_nat_powmod` and `__gmpz_powm` in the relocated runtime. The process
then verifies the signed rehearsal record. The [Linux core job at
`14bf071`](https://github.com/SafeVote/safevote/actions/runs/48767352864/job/149922435165)
passed `test_relocated_library` on 11 December 2026. This checks symbol ownership
in that process. It cannot resolve an import in another executable or
show which calls ran during verification.

We inspected the Linux ELF file on macOS with LLVM 23.1.4. The call sites
at `0x9a913c3` and `0x9a8bcd5` lead to `__gmpz_powm` at `0x9bec0c0`.
The [core workflow](../.github/workflows/ci.yml) checks the linked CLI
and shared runtime on Linux. The [public selector check at `429aab6`](https://github.com/SafeVote/safevote/actions/runs/48761823588/job/149903591998)
also passed on the Linux CLI. If the compiler changes that path, inspect
the two functions printed by the job before updating the expected calls. The [container workflow](../.github/workflows/container.yml)
copies the packaged CLI from the poll image and checks it separately.
The [Linux checks at `66330b5`](https://github.com/SafeVote/safevote/actions/runs/48745233462/job/149847227812) passed on the CLI and shared runtime. The [poll image at `68f91ae`](https://github.com/SafeVote/safevote/actions/runs/48748556262/job/149858272014) reached `__gmpz_powm` at `0x4d62cc0` in the packaged CLI. The trace establishes
the call target. Timing and the behavior of other primitives need separate evidence.

### Public arithmetic in the packaged poll

At `17f54b06`, the Linux x86-64 poll image and the separately built CLI contained the same executable bytes. BuildKit emitted platform manifest `05f27fd513dd449b809e9de4cdeec018c01b23109a923f2ba656f0ec14d1fbe3` and image configuration `202c945ebb8750d642e1aaefc238c63b5e1d7f5ebfecd62a30b722fa82aa3dcb` for `safevote-poll:local`. The SHA-256 of its extracted CLI was `7d1b69b6a1f79851183586c168107f900ec3e87b457ea8d114a40da8ff23abc0`. Both public guardian commitment calls (at `0xc601f8` and `0xc6022d`) reached the executable’s own `__gmpz_powm` at `0x4d7adc0`. The identical CLI’s subgroup trace reached the same entry. The relocated host passed the signed-record check, including ownership of the API, Lean power and GMP functions. [Packaged poll build and trace](https://github.com/SafeVote/safevote/actions/runs/48853145121/job/150223890165) · [CLI, runtime and relocation steps](https://github.com/SafeVote/safevote/actions/runs/48853145121/job/150223890661)

On macOS arm64 at `6a9424e6`, the CLI SHA-256 was `a5c0175ba465fea4ee1be76224f4cc0f9eeb898ef264e1920a86c5b22afc15fe`. The subgroup selector and both guardian commitment calls reached the in-image GMP entry at `0x1042d4cbc`. The relocated host library (SHA-256 `23e2f1e5936bf6541ab707d53debf2cf83e978c73d3b17aa78dd56060c642274`) verified the signed record using the pinned macOS runtime above.

To qualify another public server target, build its CLI and host library. Run both CLI traces, the runtime trace, and `python3 -IB tests/test_core.py CoreTests.test_relocated_library -v` on that target. Retain the binary digests with the results and repeat the CLI traces on the executable extracted from each deployment image. These measurements cover public verification. Private client and guardian operations have separate requirements.

## Which primitives fit

- [GMP §5.7](https://gmplib.org/manual/Integer-Exponentiation.html) requires a
  positive exponent and odd modulus for `mpz_powm_sec`. Its timing and cache
  design assumes equal operand sizes, placement and initial machine state.
  The ordinary function lacks that contract. Skipping a secret zero exposes
  a branch. [GMP §8.1](https://gmplib.org/manual/Low_002dlevel-Functions.html)
  allows zero in `mpn_sec_powm` with positive base, positive odd modulus,
  fixed positive exponent width and disjoint buffers. It requires caller-managed
  scratch space. To protect secret sizes, keep limb counts fixed.
- The [pinned HACL* primitive](https://github.com/hacl-star/hacl-star/blob/f557259007db9933442dde10aa995c1b00bd3446/dist/portable-gcc-compatible/Hacl_Bignum4096_32.h)
  supports exponent zero for a reduced base and a public 256-bit exponent
  bound. Its guarantee concerns the exponent. The [Wasm adapter](../wasm/benchmark-hacl.c)
  targets only the 4096-bit modulus `p`. Its separate 4096-bit exponent path
  accepts only the public readiness cofactor `(p − 1) / q`. The
  [conversion proofs](../SafeVote/Profile/FixedWords.lean) assume the backend
  meets each numerical contract. The native CLI keeps GMP. The public power
  path and final ciphertext components still use variable-size Lean integers.
  Scalar arithmetic modulo `q`,
  signatures and share transport remain separate. [Paired measurements](shared-core.md#paired-backend-measurements)
  justify evaluating browser and native performance separately.

## Choosing arithmetic for the current server targets

[ARITH-12](open-work.md#arith-12) covers macOS arm64 and Linux x86-64 with
the integer suite. The table distinguishes mathematical width from storage.
A group element occupies 512 bytes modulo the odd 4096-bit `p`. A scalar
occupies 32 bytes in `[0,q)` on the wire, even when a rehearsal computes it
as a variable-size Lean `Nat`. The [membership check](../SafeVote/Profile/Crypto.lean)
requires a positive reduced element. The identity is 1.

| Operation and caller | Width and zero cases | Backend choice and limits |
| --- | --- | --- |
| Public [admission proofs](../SafeVote/Format2/ContestProof.lean), [readiness](../SafeVote/Format2/Readiness.lean) and [tally proofs](../SafeVote/Format2/SumShares.lean) | Public challenges and responses can be zero. Membership uses exponent `q`. The [readiness map](../SafeVote/Format2/ReadyBase.lean) uses the wider public cofactor and can try a zero base before rejecting it. | Keep ordinary GMP as the bounded native baseline. No private exponent enters these checks. Exclude the cofactor from any 256-bit adapter and a zero base from `mpn_sec_powm`. Keep embargoed producer searches isolated. |
| [Setup](../SafeVote/Format2/TestSetup.lean) and [factor generation](../SafeVote/Format2/TestGuardian.lean) | Public fixture coefficients (3, 1) and (4, 2), shares 10 and 13, and deterministic witnesses are positive. Responses modulo `q` can be zero. A general share may be zero even with a nonidentity joint key. | Keep these GMP calculations confined to public examples. Secure powers alone would leave polynomial evaluation and response arithmetic unprotected. External counting verifies supplied factors without deriving shares. |
| [Opened shares](../SafeVote/Format2/OpenedShare.lean) and [combined shares](../SafeVote/Format2/RecipientFinal.lean) | Both can pass zero to the generator power. The resulting identity must match the corresponding commitments or share key. | Synthetic inputs only. The low-level GMP and HACL* power contracts accommodate zero. The current checks decode to `Nat` and the test opener supplies no transport guarantee. |
| [Ballot encryption](../SafeVote/Format2/ContestProof.lean) on the client | [Nonce derivation](../SafeVote/Format2/Nonce.lean) uses a 32-byte seed. [Preparation](../SafeVote/Format2/ContestRandomness.lean) rejects zero column nonces, their zero final sum and zero honest blinders. Intermediate sums and the mark can be zero. The mark fits 64 bits and is encoded in 32 bytes. | Use HACL* with a fixed 256-bit exponent for power and product in the Wasm draft and optional desktop build for synthetic trials. The default native draft still converts these values to Lean integers. |
| [Selection and limit proofs](../SafeVote/Format2/ProofAssembly.lean) on the client | Each branch uses two products of powers. Simulated challenges and responses can be zero, the honest placeholder challenge is always zero, and the final scalar response can be zero. | Keep the same fixed-width draft operations. The [public joint table](../wasm/benchmark-hacl.c) indexes by public digits and cannot serve private proof construction. |
| [Signing](../remote/format2/composite.ts) and [share transport](spec/09-guardians.md#93-share-transport) | Provider signing secrets and hybrid transport keys have separate formats and validity rules. Neither is an integer-suite exponent. | Keep signing in the provider. Neither power API supplies a signature implementation or authenticated share opening. |

[Secure GMP at the integer level](https://gmplib.org/manual/Integer-Exponentiation.html)
fits only the positive exponents above. Even those can lose leading zero
limbs on conversion, violating the equal-size timing assumption.
[Low-level GMP](https://gmplib.org/manual/Low_002dlevel-Functions.html)
could handle all 256-bit scalar cases with fixed limb counts, positive
bases, separate output and caller-sized scratch. No such adapter is installed.
The pinned [32-bit](https://github.com/hacl-star/hacl-star/blob/f557259007db9933442dde10aa995c1b00bd3446/dist/portable-gcc-compatible/Hacl_Bignum4096_32.h#L314-L342)
and [64-bit](https://github.com/hacl-star/hacl-star/blob/f557259007db9933442dde10aa995c1b00bd3446/dist/portable-gcc-compatible/Hacl_Bignum4096.h#L314-L342)
HACL* functions accept reduced bases and exponents below `2^256` at this
width, including zero. Their timing guarantee concerns the exponent.
[SHARED-06](open-work.md#shared-06) still requires independent qualification
of every compiled secret path, including conversions and cleanup.

### Public verification on macOS

On an Apple M5 Max running macOS 27.2.1 at `2afcdbf7`, ordinary GMP
was faster on both public inputs. Keep it for these bounded public checks.
The [native comparison](../wasm/test-native-hacl.py) alternated the order
of four process pairs per input and word size. Other tests ran on this
host during measurement. Values are median elapsed milliseconds with the
observed range, including process startup.

| Signed rehearsal input | HACL* limb bits | Lean with GMP | Lean with HACL* |
| --- | ---: | ---: | ---: |
| Valid disposition | 64 | 421.7 (417.2–1514.6) | 675.0 (669.7–1640.4) |
| Changed final count | 64 | 360.9 (358.4–365.8) | 545.7 (541.5–549.8) |
| Valid disposition | 32 | 421.0 (418.3–1319.5) | 1038.9 (1027.7–2013.4) |
| Changed final count | 32 | 364.4 (362.9–370.3) | 814.0 (812.4–815.4) |

For the [signed example](../examples/sv2/rehearsal/record.svt), all builds
returned the same 596 bytes with exit status 0. Each HACL* build counted
112 power calls. Flipping the last bit produced the same 23-byte refusal
and exit status 1 with 82 calls. These timings cover this record and one
refusal. They give no timing guarantee for private inputs.

### Public verification on Linux

Keep ordinary GMP for bounded public verification on Linux x86-64. The
[Linux core job at `87f3b06c`](https://github.com/SafeVote/safevote/actions/runs/48838742603/job/150172660703)
ran the same two signed-fixture cases on Ubuntu 26.04.1. Four process pairs
per case and HACL* limb width alternated backend order. These are median
elapsed milliseconds including startup, with the observed range in parentheses.

| Signed rehearsal input | HACL* limb bits | Lean with GMP | Lean with HACL* |
| --- | ---: | ---: | ---: |
| Valid disposition | 64 | 466.6 (464.2–474.4) | 690.8 (687.4–692.3) |
| Changed final count | 64 | 399.1 (398.2–399.7) | 563.0 (561.3–565.6) |
| Valid disposition | 32 | 465.3 (463.5–467.4) | 915.3 (914.0–916.1) |
| Changed final count | 32 | 402.1 (397.9–407.3) | 726.3 (724.8–735.6) |

All pairs returned identical bytes and exit statuses. At each limb width
HACL* ran 112 powers for the 596-byte success and 82 for the 23-byte
refusal. Even the slowest GMP sample beat the fastest HACL* sample in
each comparison. This supports the public backend choice for these
inputs and says nothing about timing safety for private exponents.

Repeat with `make native-hacl-test NATIVE_HACL_PUBLIC_TRIALS=4`. The
[Linux job](../.github/workflows/ci.yml) requests four public pairs per
width on non-push runs.

## Resource and release checks

The [voter listener](../remote/format2/voter-server.ts) defaults to eight
active requests and a shared 32 MiB budget for ballot uploads. A 16 MiB
[submission](../SafeVote/Format2/SubmissionWire.lean) fits even after base64
and JSON encoding. The [reservation](hosting.md#voter-upload-capacity)
counts incoming body bytes only. Parsing, decoded buffers, responses and
native processes need additional memory.

A [history](../SafeVote/Format2/AdmissionWire.lean) can reach 16 MiB.
Admission replay caps the roll at 64 and log entries at 256. The recording
adapter’s 120-second timeout and 24 MiB output limit apply per invocation.
The [count stream](../remote/format2/count-stream.ts) allows 120 seconds per
exchange and [limits](../SafeVote/Format2/CountStream.lean) the closed record
and all framed row pairs to 16 MiB each.

In the [Linux poll container](../deploy/container/compose.yaml), the supervisor
and its children share a quota of 2 CPUs, 2 GiB of memory with no extra swap
allowance, and 512 processes and threads combined. PostgreSQL, provisioning
and the browser run separately. The [container tests](../tests/poll-container.ts)
inspect Docker’s configured limits. On a supported Linux host they also
[report cgroup counters](../deploy/container/README.md#poll-resource-use)
for the poll through its final tally readback, including peak memory, CPU
throttling and out-of-memory events. The [Linux rehearsal](https://github.com/SafeVote/safevote/actions/runs/48763824097/job/149910320579)
measured 292,401,152 bytes at peak for the standalone poll and 290,377,728
for Compose. CPU throttling affected four and five periods respectively.
Neither run hit a memory or task limit. These small rehearsals exclude
the database, provisioning and browser from the poll counters.

In a [desktop measurement](measurements/verifier-load.md), four concurrent
native verifiers took a median 555 ms to accept a small public tally and
551 ms to reject its signed wrong total. Budget for late refusals. The
sample measures individual verifier processes and excludes the poll,
database and queue wait. It cannot establish poll capacity.

In the [supervised poll trials](measurements/poll-load.md), four clients
sent 192 mixed requests per database. SQLite completed the batch in 21.805
seconds with a sampled peak of 607 MB across the poll tree. PostgreSQL
completed it in 31.684 seconds with a sampled peak of 895 MB including
the database. Each trial admitted one new ballot and exercised retries,
refusals and head reads. After eight interrupted uploads, an exact retry
and head read took 713 ms with SQLite and 775 ms with PostgreSQL. Neither
required another signature. The trials ran at different times on a shared host.

In the [fixed-rate trial](measurements/poll-load.md#fixed-rate-arrivals),
all 192 requests went out over eight seconds. At this rate the SQLite
poll returned three busy replies and the PostgreSQL poll returned 44.
The clients counted each refusal separately and waited for all outstanding
replies. The shared host and small election limit what these figures can
tell us about a deployed poll.

The [growing-history run](measurements/poll-load.md#distinct-ballots-and-a-growing-history)
uses a different signed ballot for every admission. Both databases passed
[sixteen sequential admissions](measurements/poll-load.md#sixteen-voters-after-append-reuse-under-linux-limits)
under Linux limits. Casts and head reads took 51.420 seconds on SQLite
and 52.233 seconds on PostgreSQL after reusing the verified append.
The [24-voter schedule](measurements/poll-load.md#independent-arrivals-on-a-growing-history)
then offered one ballot every four seconds. Of 24 attempts per store, 18
on SQLite and 17 on PostgreSQL completed a cast and matching head read
within the 96-second window. Six per store met a pending request. The
poll reported no CPU throttling during that measurement. The Node driver
spent a further 111 seconds per store checking 18 receipts in fresh Wasm
instances before retrying the remaining six ballots. This run predates
[receipt evidence reuse](measurements/poll-load.md#reusing-receipt-evidence-in-the-browser).
Keep driver checks separate from service latency when planning capacity.

In the [two-upload comparison](measurements/poll-load.md#upload-reader-comparison-under-linux-limits),
the supervisor’s peak resident memory rose by 157.4 MiB on SQLite and
134.0 MiB on PostgreSQL while the poll reserved 32 MiB of request data.
Size the service for decoding and verification as well as the wire bytes.
Repeat with the same verifier to separate the effect of the reader change.

Before increasing load, measure whole-service peak memory, CPU and tail
latency with sustained arrivals, maximum-size requests, late refusals,
disconnects and retries. Test overload recovery under the deployment limits.
Before processing real secrets, require fixed-width operations from input
through cleanup, review generated code and memory access on each target,
and test zero, leading zeros, boundary values, allocation failures, identical
transcripts and refusals. Timing measurements complement that review.
