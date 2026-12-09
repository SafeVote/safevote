# Assurance and election scope

The original plaintext tally starts with an externally supplied manifest and a bounded batch of records. It validates a single ballot style containing one or more approval contests. Each record represents a final assessment by the host. A challenge is a terminal disposition in this input model. The code neither runs a voter challenge ceremony nor assigns that disposition itself.

## What Lean checks

| Property | Checked declaration |
| --- | --- |
| Every bounded batch satisfying the stated manifest, ID and ballot predicates is accepted with its original records. | `checkBatch_accepts` |
| An accepted answer identifies a declared contest, includes only distinct declared options and respects its selection cap. The entire answer sequence covers every contest exactly once in manifest order. | `accepted_answer`, `answersFit_contests`, `Manifest.Valid` |
| Every declared option has an output entry. A cast record adds exactly one to each selected option and zero to the others. A challenged record contributes zero. | `reported_count`, `cast_adds_selection`, `challenged_excluded` |
| Reordering records preserves each option count. Counts on concatenated lists equal the sum of their counts. Each option count is bounded by cast turnout. | `votes_permutation`, `votes_append`, `votes_le_cast` |
| Reported challenged turnout equals the number of records with that disposition. Cast plus challenged equals the input length. | `reported_challenged`, `accounted_records` |
| Accepting an encrypted product implies that both claimed components equal the modular products of the input components. Acceptance also enforces the numerical subgroup and size checks. | `Helios.checked_product_exact`, `Helios.checkProduct_iff` |
| Multiplying two modular encodings with the same base represents the sum of their exponents. | `Helios.encoded_sum` |
| ElectionGuard context acceptance is equivalent to matching the supported version and group, valid guardian and resource bounds, and both recomputed digests over the supplied bytes. | `ElectionGuard.checkContext_iff` |
| The public-keyed ElectionGuard hash computes the inner and outer RFC 2104 hashes with the bit-level SHA-256 specification for every 32-byte key and input. | `ElectionGuard.electionHash_spec`, `Hash.Sha256.sha256_spec` |
| For an accepted remote model input, checkHistory preserves the supplied sequence. Exactly the last submission per represented credential survives, in its original relative order. | `Remote.checked_submissions`, `Remote.mem_effective_iff`, `Remote.effective_sublist`, `Remote.credentials_unique`, `Remote.credentials_preserved` |

The default build checks the proofs. `make proofs` also replays all project declarations using Lean's kernel. The formal statements apply to the functions called by the executable. The compiler, runtime, parser, byte encoding, C bridge and platform toolchains remain in the implementation trust base. The fixed Helios group parameters are inherited from the pinned implementation. The arithmetic lemmas establish no computational secrecy or proof-system soundness result. Native conformance tests exercise the byte and platform boundaries. [Tally proofs](../SafeVote/Proofs.lean) · [Encrypted arithmetic](../SafeVote/Helios.lean) · [Integration tests](../tests/test_core.py)

The proof target runs the `SafeVote` and `Hash.Sha256` namespaces in separate checker processes. During the readiness review, the original combined invocation exited with signal 11 during module import on an existing macOS arm64 build. Both namespaces passed individually on that build, and the combined invocation also passed on a clean build of the same source. The cause of the combined-checker crash is undetermined.

The hash proof ends at a human transcription of FIPS 180-4. `make proofs` replays the nine vendored SHA-256 modules under the project toolchain. Known-answer tests include the external five-guardian parameter hash and Python standard-library HMAC over raw manifests up to the supported limit. Context success identifies consistent data even if the entire input was fabricated. The remote model treats credentials as opaque test handles and assumes authorization, a complete log and its order. An issuer creating extra credentials or a host hiding a final submission lies outside its guarantee. [SHA-256 provenance](../third_party/README.md#sha-256-used-by-the-executable) · [Wire and trust boundaries](wire.md#electionguard-210-context)

## Public remote ballot box

[The public profile](remote-box.md) adds executable checks at a different boundary from the private binary prototype. The checker authenticates a supplied fingerprint, validates an ordered public roll and verifies each signed encrypted one-of-N ballot. It derives the final set, verifies the witness signatures and checks two partial decryption proofs per column against the product it computed. [Protocol](../SafeVote/Box/Protocol.lean) · [Recount](../SafeVote/Box/Recount.lean) · [Wire format](box-wire.md)

| Lean declaration | Scope |
| --- | --- |
| `Box.replaced` | A successful update requires the immediate next revision, replaces the entry for this voter and preserves every other key's entry. |
| `Box.total_accounting` | If the contest sums check passes, the sum across all columns is the number of contests times effective turnout. Each blank has its own column. |
| `Box.checked_recount` | Successful pair verification implies distinct guardian indices, both share checks on this board's computed aggregate, all checked column equations, all contest sums and total accounting. |

These are statements about the executable definitions. There is no proof of the full implementation from parser to UI, of proof-system soundness, ballot secrecy, endpoint integrity, registration completeness or recovery. A signer quorum can endorse an incomplete board. Check each saved receipt independently. In particular, a verified count with a slot conflict is a disputed receipt. The active voter map and its revision links are public. A registrar can link its own mapping to the public log. Two compromised guardians could decrypt individual ballots. One honest witness shared between any two signing quorums prevents conflicting closes only if it preserves its one-close state. Three of four gives that intersection when at most one witness is dishonest.

[Service tests](../tests/test_box.ts) check concurrent returns, restart, deadline, empty turnout, valid and invalid thresholds, conflicting and missing receipts, and a valid decryption of the wrong final set. [Separate operator tests](../tests/test_ceremony.ts) use fresh roles, encrypted evaluations, a 2,048-key abstaining roll, HTTPS and a missing database. The independent browser recount shares JavaScript primitives with the voter client. It is a second implementation relative to Lean. Independent authorship, a security evaluation and election-scale measurements remain outstanding.

## What the hosted service tests establish

The following checks run outside Lean. They add no formal claim about WebAuthn, identity proofing, cryptographic secrecy, database durability or managed infrastructure.

- [Administration tests](../tests/test_control.ts) exercise issuer and subject isolation, stale review, one-use enrollment, key possession, withdrawal and a verified ceremony handoff. [HTTP tests](../tests/test_organizer.ts) check origin, route, cookie and HTTPS restrictions. The owner can still select the wrong roster. A private history requires independent checkpoints to detect rollback.
- [Virtual authenticator tests](../tests/test_hosted_browser.ts) exercise account and invitation binding, encrypted backup, PRF unlock, local corruption, fallback and removal. The browser origin and platform remain trusted. [Federation tests](../tests/test_federation.ts) use synthetic sandbox tokens. No provider identity establishes an elector's eligibility.
- [Admission tests](../deploy/test-ingress.ts) race a signed status request across two listeners against the same PostgreSQL writer. Exactly one succeeds. [Database tests](../deploy/postgres/test.ts) exercise privilege separation, deadline lock waits, conflicting revisions, interrupted retention, a missing row, recovery without database access, digest comparison and verified local release. A signed receipt is issued only after readback in the tested hosted path. Independent custody, actual IAM and retention settings, operational time, disaster recovery while voting and performance at peak load remain unverified.
- The [AWS contract tests](../deploy/test-aws.ts) use doubles. The [final commitment](../deploy/commitment.ts) hashes the very bytes supplied to Lean and binds the election pin and proposed close. A later third-party anchor can corroborate that digest. It cannot establish eligibility, completeness or availability.

## Threat model and evidence

| Host action or threat | Consequence and outstanding obligation |
| --- | --- |
| Host changes a manifest or reuses an election ID | Wire equality checks the supplied label. A deployment needs authenticated immutable election parameters and cryptographic binding of records to that exact manifest. |
| Host omits, adds, replays or relabels records | The proof counts the given input. Record-ID uniqueness is batch-local. Eligibility, one effective vote per voter, inclusion, and cast-versus-challenged evidence need an authenticated intake protocol. |
| Host splits an election into precinct batches | Additivity is a mathematical property of counts. A canvass also needs common contest definitions, disjoint and complete batches, and validated roll-up evidence. The v1 interface provides no certified batch merge. |
| A voting device observes or alters plaintext | The reference tally sees individual choices. Cast-as-intended verification, secrecy against corrupt devices or trustees, coercion resistance, logging controls and accessibility require explicit design and evaluation. |
| A submitted ciphertext has a valid group element but encodes an invalid choice | The product operation checks public arithmetic for one selection. A complete verifier must check the election/key context, ballot inclusion, per-selection and contest-limit proofs, trustee proofs and the resulting plaintext tally. |
| A trustee loses a key, or multiple trustees collude | Select a threshold and corruption model, prove the protocol properties under it, and test recovery ceremonies and availability. The IACR documented a key-loss incident in an actual Helios election. [IACR account](../references/helios/election-update-2025.html) |
| Election authorities need evidence independent of software | A local recomputation cannot establish voter intent or chain of custody. An independently checkable election record or a voter-verifiable paper record with an appropriate audit must be designed into the overall system. |

A separate verifier should be able to check the full election transcript against a written cryptographic specification and shared test vectors. The existing public-product check is one arithmetic step in that work. The new remote profile exercises digital return in a separate service. The following public-election references are background. Active software tasks are maintained in the master plan. [Remote channel scope and first acceptance example](../MASTER_PLAN.md#remote-internet-casting)

## Public-election rules

Count totals have a narrower meaning than a legal result. V1 permits abstention and rejects malformed input batches. It expects previously adjudicated records. Raw overvotes, write-ins, provisional and cured ballots, voter-specific district styles, revoting and tie resolution require explicit rules. Ranked-choice transfers, proportional seat allocation and multi-round outcomes need different counting specifications. Selecting a rule, setting its jurisdictional parameters and proving its accounting properties are independent of the client language.

For a US target, establish the state's authority for electronic return by the intended voters and document the boundary of the system submitted for evaluation. VVSG 2.0 §14.2-E requires isolation from external networks. The EAC's cryptographic E2E process evaluates voter intent, recording, publicly verifiable tabulation and receipt disputes. The private witness check in SafeVote leaves public verification of ballot replacement open. Federal use also requires a permanent paper record with manual audit capacity. The West Virginia study traces the separate question of how a county could count and recount a remotely returned ballot. [VVSG 2.0, §14.2-E](https://www.eac.gov/sites/default/files/TestingCertification/Voluntary_Voting_System_Guidelines_Version_2_0.pdf#page=241) · [EAC protocol evaluation](https://www.eac.gov/voting-equipment/end-end-e2e-protocol-evaluation-process) · [HAVA §301](https://uscode.house.gov/us/usc/t52/s21081/) · [Federal deployment case](us-federal-election.md)

For an EU target, identify the Member State, level of election, permitted voting channel, electoral law and evaluation authority. The European Commission services' compendium surveys practices. The Council of Europe's CM/Rec(2017)5 provides standards for e-voting, including independent evaluation. They are separate institutional sources. No jurisdiction-specific conformity or certification assessment has been performed for SafeVote. [Commission compendium](../references/standards/ec-compendium.pdf) · [Council of Europe recommendation](https://search.coe.int/cm?i=0900001680726f6f)

## Remote binary research profile

Lean's `winner_iff`, `winners_one_per_handle` and `represented_handles` establish that precisely the greatest submitted authorization for each represented handle survives, given unique handle/number pairs. `checked_private_aggregate` ties success of the complete private audit to the exact count and re-randomized product. `checked_aggregate_iff` also checks the range of the re-randomizer. `in_close_iff` identifies the exact slot, opening path, commitment match and phase required by the receipt classifier. `checked_prefix` ties a successful history check to the two roots and the terminal-close rule. Kernel replay covers these declarations. The RSA-PSS implementation, binary proofs, Merkle paths and aggregate decryption are executable checks tested with independently produced Python and OpenSSL evidence. Their cryptographic security and the privacy of the full protocol require separate review. [Formal definitions](../SafeVote/Profile/Audit.lean) · [Public log](../SafeVote/Profile/Board.lean) · [Cross-implementation tests](../tests/test_remote_profile.py)

The public result verifies decryption and three distinct witness signatures on the closed count. It relies on the witnesses for private filtering. A test constructs a correctly decrypted and signed result over a superseded ballot. Public signature and decryption checks accept that result while private reconciliation rejects it. Independently controlled auditors, a pinned election configuration, honest issuance, secure randomness and key custody are material assumptions. The practice arithmetic handles secrets using ordinary big integers and provides no timing or erasure guarantee. An optional challenge opens only a discarded preparation.

## Next offline milestone

Evaluate the one-phone ceremony, the independent private-auditor assumption and the costs of publicly proving filtering. Threshold key generation and decryption and independent election-specific review remain prerequisites for a public-election profile. The SafeVote binary transcript has its own encoding. The separate ElectionGuard 2.1 context check retains its original scope. [Profile design](remote-profile.md) · [Master plan](../MASTER_PLAN.md)
