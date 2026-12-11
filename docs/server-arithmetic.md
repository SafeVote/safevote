# Arithmetic in the Format 2 poll

**Keep ordinary GMP for bounded public verification on the measured native
host.** The poll needs no private decryption exponent to admit a ballot
or verify a count. Node handles signing keys separately. Keep
private ballot preparation and guardian arithmetic restricted to synthetic
data until the complete secret path has been reviewed on each target.

## What runs where

The [supervised poll](../scripts/dev/poll.ts) runs a Node supervisor, local
voter and organizer sites, device children and native Lean commands. SQLite
or PostgreSQL holds the primary record. The [Linux stack](../deploy/container/compose.yaml)
uses loopback HTTP and a PostgreSQL Unix socket. The [holder](../scripts/dev/holder-transport.ts)
also uses loopback. These are local rehearsals. The [developer demo](../scripts/dev/election.ts)
passes a witness callback directly to intake, bypassing the supervised
admission journal.

| Operation | Code and data reaching arithmetic | Decision |
| --- | --- | --- |
| Cast, replace a credential, replay a saved record | [Service](../remote/format2/service.ts) → [coordinator](../remote/format2/coordinator.ts) → [native commands](../remote/format2/recording.ts) propose and check the append. [Admission replay](../SafeVote/Format2/AdmissionReport.lean) checks signatures, ceremony commitments, group membership, ciphertexts and [range proofs](../SafeVote/Format2/ContestProof.lean). | Keep GMP for the public equations, including [P-384 verification](../SafeVote/Sig/Ecdsa.lean). A submitted packet can still identify its holder. Keep it out of logs. |
| Freeze, close and count | [Poll custody](../scripts/dev/poll-recording.ts) checks the frozen record. [Finalization](../remote/format2/finalize.ts) verifies both closes, aggregates selected ciphertexts, checks guardian responses and replays the signed count prefix. [SumShares](../SafeVote/Format2/SumShares.lean) verifies public factors and proofs and combines them with public interpolation weights. | Keep GMP for those public inputs. The producer stops at the recovered total, with at most 524,288 candidate comparisons per group. If results must remain embargoed, isolate that work and its timing. Ordinary recount checks supplied totals without this search. |
| Sign admissions, closing rows and counts | [Admission signer](../remote/format2/admission-signer.ts) records grants and verified results. [SigningInput](../SafeVote/Format2/SigningInput.lean) validates the statement and derives the representative. [Node crypto](../remote/format2/composite.ts) uses ML-DSA-65 and P-384, plus [SLH-DSA for record keys](../remote/format2/signing.ts). The [device child](../remote/format2/device-child.ts) keeps voter signing keys locally. | Keep private key operations out of Lean integer arithmetic. Review the actual provider, randomness, key isolation and erasure separately. Journaling controls retries and supplies no timing guarantee. |
| Count key custody | The supervised poll passes the [test authority's count callback](../remote/format2/setup.ts). The separate [test key process](../remote/format2/test-count-key-host.ts) uses an inherited pipe and [independently replays evidence](../remote/format2/count-signer-adapter.ts) before signing. | The test process shares the supervisor’s OS account. Independent production key custody remains open. |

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
  client path. [Nonce derivation](../SafeVote/Format2/Nonce.lean) reduces a
  seed-dependent hash modulo `q`. [Encryption](../SafeVote/Profile/Suite/Encryption.lean)
  raises the generator to the mark, including zero. The [proof producer](../SafeVote/Profile/Suite/Limit.lean)
  splits lists at the secret mark and computes responses with the nonce.
  Replacing exponentiation alone leaves secret-dependent work.

## Runtime evidence and backend limits

[Profile arithmetic](../SafeVote/Profile/Crypto.lean) uses `Nat.powMod` and
multiplication followed by remainder. In [Lean 4.36.0](../lean-toolchain),
[the external operation](https://github.com/leanprover/lean4/blob/611c117bfaf7b7ae1cfcf246ce6fba31e8f509e9/src/Init/Data/Nat/PowMod.lean#L37)
calls [`lean_nat_powmod`](https://github.com/leanprover/lean4/blob/611c117bfaf7b7ae1cfcf246ce6fba31e8f509e9/src/runtime/object.cpp#L1629-L1642).
With GMP, [Lean's integer backend](https://github.com/leanprover/lean4/blob/611c117bfaf7b7ae1cfcf246ce6fba31e8f509e9/src/runtime/mpz.cpp#L157-L222)
uses `mpz_powm`, `mpz_mul` and `mpz_tdiv_r` for these large operands.
On macOS arm64, disassembly of the local CLI confirmed both calls from
`lean_nat_powmod` through `mpz::powm` to `__gmpz_powm`. Check the actual
Linux image and each [native library](../scripts/build-native.sh) separately.
Static linkage can hide GMP from a shared-library listing. To repeat the
call check on the unstripped arm64 executable, run

```sh
xcrun llvm-objdump --disassemble-symbols=_lean_nat_powmod,__ZNK4lean3mpz4powmERKS0_S2_ .lake/build/bin/safevote
```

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
  targets only the 4096-bit modulus `p`. The native CLI keeps GMP. The adapter
  still converts variable-size Lean integers. Scalar arithmetic modulo `q`,
  signatures and share transport remain separate. [Paired measurements](shared-core.md#paired-backend-measurements)
  justify evaluating browser and native performance separately.

## Resource and release checks

The [voter listener](../remote/format2/voter-server.ts) defaults to eight active
requests, including work after disconnect. A [submission](../SafeVote/Format2/SubmissionWire.lean)
and its [history](../SafeVote/Format2/AdmissionWire.lean) can each reach 16 MiB.
Admission replay caps the roll at 64 and log entries at 256. The recording
adapter's 120-second timeout and 24 MiB output limit apply per invocation.
The [count stream](../remote/format2/count-stream.ts) allows 120 seconds per
exchange and [limits](../SafeVote/Format2/CountStream.lean) the closed record
and all framed row pairs to 16 MiB each. The Compose service sets no CPU or
memory quota. A request timeout does not bound peak resident memory.

Before increasing load, measure peak memory, CPU and tail latency across the
supervisor and children with simultaneous maximum-size requests, late refusals,
disconnects and retries. Set process and queue limits and verify overload
recovery. Before processing real secrets, require fixed-width operations from
input through cleanup, review generated code and memory access on each target,
and test zero, leading zeros, boundary values, allocation failures, identical
transcripts and refusals. Timing measurements complement that review.
