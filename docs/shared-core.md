# One Lean core for casting and checking

The voter should run the definitions we prove things about. Implement each protocol rule once in Lean. Compile it for the device and exchange bounded bytes with the host. This applies to **sealing a ballot as well as recounting**, including the encodings, hashes, proofs, signature checks and log checks those operations use.

| Host | Execution path | Responsibility |
| --- | --- | --- |
| Browser | Lean-generated C compiled to WebAssembly in a dedicated worker | Provide fresh randomness, keep openings private, authorize the tracker, move bytes and show progress. Terminate the worker on cancellation or error. |
| Swift, Kotlin via JNI, Rust, Python | [Native C ABI](clients.md) by default | Manage buffers and threads. Test on each target OS and architecture. Use the same Wasm module where isolation or packaging makes it preferable. |
| Node TypeScript | Local Lean executable with a streaming reader | Pass the independent election pin and original record. The service can transport evidence but cannot supply the voter's verdict. |

The classic web build still uses TypeScript for the running format. Treat those algorithms and the existing TypeScript CBOR and log checks as migration references. Freeze new ports. Keep independent specification vectors, adversarial fixtures and differential tests after migration. Native and Wasm agreement tests compiler and adapter differences. They share protocol bugs. Independent reviewers must be able to implement the public specification without trusting either binary.

## What crosses the boundary

- **Recount.** Take the independently obtained pin, an optional private receipt and the ordered, LF-terminated public bytes. Feed the same Lean `Box.Reader` used by the CLI. Require the verified result, close, counts and receipt disposition or a refusal. A trap, malformed answer, exhausted budget or unavailable module is a failed check. Never retry through another algorithm or accept a server total. Bound memory before copying and eventually feed chunks directly from the file stream.
- **Seal.** The host gets cryptographic randomness from the platform. For `sv-box-1` it supplies fresh random scalars for encryption and proofs. The [format 2 draft](spec/README.md) instead specifies one fresh 32-byte seed per preparation with context-bound derivation in Lean. Keep the two formats distinct. Lean validates the context, choice ranges and randomness shape, builds the ciphertexts and proofs and returns the unsigned body. The device retains the openings for a possible challenge. Destroy a challenged draft and use fresh randomness before casting. Never transmit marks, seed, openings or signing keys, or put them in logs or persistent UI state.
- **Authorize.** Keep passkeys, voting credentials, signing, storage, user interaction and delivery in the platform. Sign only the tracker of the reviewed body. A retry after uncertain delivery must reuse the saved signed envelope. Intake, publication, witnesses and any ledger remain outside this core.

## Why compile ahead of time

The [Lean FFI](https://lean-lang.org/doc/reference/latest/Run-Time-Code/Foreign-Function-Interface/) exposes generated C functions with explicit ownership. Pin the compiler, matching runtime, standard library and target SDK together. The [upstream Emscripten configuration](https://github.com/leanprover/lean4/blob/v4.36.0/src/CMakeLists.txt) uses threads. [Emscripten's browser requirements](https://emscripten.org/docs/porting/pthreads.html) include cross-origin isolation for shared memory. SafeVote must also work from a local file. A single-threaded WASI reactor in a worker avoids shared memory and a server requirement. Restrict imports and expose only the operations the page needs.

We also tried the [matching Lean VIR interpreter](https://github.com/leanprover/lean-vir/releases/tag/v4.36.0). It needed a proved substitution for modular exponentiation and extra source preparation. On an Apple M5 Max, three runs per engine on the [sample election](../examples/box-1/) took 11.3–11.8 seconds in WebKit 27.2 and 13.5–14.2 seconds in Chromium 158. The existing TypeScript path took 0.93–0.94 and 1.42–1.43 seconds respectively. Native Lean took about 0.35 seconds including startup. Cases were counted, superseded and one altered total. These local measurements exclude browser download time. They justify testing direct compilation before committing to an interpreter.

## Conditions for switching the default

1. Compare exact outputs against native Lean for valid records, every receipt outcome, malformed framing, size boundaries, wrong pins, substituted ballots and altered totals. Compare deterministic unsigned bytes and challenge openings, then check the resulting signed envelope through admission and recount. Exercise failure, cancellation, repeated calls and parallel requests in Chromium and WebKit, offline and served.
2. Measure compressed download, initialization, peak memory, progress, sealing and recount latency on physical phones and larger elections. Demonstrate a bounded streaming path. Record the target, workload and regression budget before making a performance exception.
3. Audit the runtime, integer backend, worker imports, entropy and key boundary. Require a reviewed constant-time backend for secret operations on each target. Equivalence and speed tests cannot establish timing safety. Worker termination limits lifetime and cannot guarantee erasure of all copies.
4. Pin and reproduce the released artifact, verify its integrity and exercise the supported browser security policies. Switch one operation at a time, then remove the corresponding production TypeScript implementation. Keep independent conformance data. Any exception must document measured evidence, scope, owner and a condition for retirement.

The Lean kernel checks specific statements about definitions under their stated assumptions. It does not verify the compiler, Wasm runtime, host, entropy source or device. See [assurance](assurance.md) and [remaining work](open-work.md#first-priority--one-lean-core).
