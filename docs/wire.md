# Offline request contract v1

The current [Format 2 verifier](spec/README.md) and [public client bindings](clients.md) use binary records. This page describes the older JSON contract used by the Format 1 reference checker. Run `make reference-cli` to build it. The [research models](#research-models) run directly in Lean.

A single request is one UTF-8 document on stdin. Requests use JSON arrays and unescaped strings. Fixed positions make repeated object keys impossible. ASCII space, tab, carriage return and newline can separate tokens. Every string uses only ASCII letters, digits, hyphen, underscore and period. Case matters.

For a single request the maximum input size is 1,048,576 bytes, nesting depth is 12, and an individual token can contain at most 617 characters. Decimal quantities in requests use strings of ASCII digits with no leading zero unless the value is zero. Response counts are small JSON integers. Response object order and whitespace carry no meaning.

## Public remote ballot box

For `box-config`, `box-envelope` and `box-receipt`, pipe a single request into `.lake/build/bin/safevote-reference` with no command arguments. A successful receipt check verifies admission.

For a [streaming check](box-wire.md#interfaces-and-claims), run `.lake/build/bin/safevote-reference MODE PIN` with an independently obtained election fingerprint. Use `inspect` for a board before close, `aggregate` for a closed board or `recount` for a complete result. Each compact JSON row on stdin ends in LF, including the last. The 1,048,576-byte limit applies to each row before LF. The complete stream can be larger.

To check whether a return counted, use `recount-with-receipt` and send the private ticket as the first line on stdin, followed by the complete public record. Keep the ticket out of command arguments. Check the returned `receipt` field even when the recount succeeds. See the [sample commands](remote-box.md#recount-the-format-1-sample).

## Failure handling

The reference checker returns a JSON object with `version` set to 1 and `ok` set to `true` on success or `false` on refusal. A successful response carries a `result`. A refusal carries an `error` code and no partial count. The exit status is 0 for success and 1 for refusal.

The [request reader](../SafeVote/Wire/Request.lean) checks the size, nesting and tokens before parsing. The [command tests](../tests/test_reference_cli.py) cover malformed requests, resource limits and unsupported operations. See the [box record specification](box-wire.md) for the additional checks on election data.

## Research models

Run `make research-test` to exercise four models directly in Lean. The tests call the model functions with typed values. A [Python helper](../tests/research_vectors.py) supplies independent examples and expected answers for the arithmetic, context and replacement checks. These are test inputs only. Neither verifier exposes the models as commands. See the [proofs and assumptions](assurance.md#earlier-tally-and-interoperability-models) for what each check establishes.

### Tally

The [plaintext tally test](../tests/TallyModel.lean) supplies two cast ballots and one challenged ballot. Only the cast ballots contribute to the totals. The result includes every option in manifest order, even those with zero votes.

The [model](../SafeVote/Core.lean) accepts up to 1,024 records with distinct IDs for one election. A manifest has 1–32 contests, each with 1–64 options and a selection limit. Every record must answer each contest in order. An empty answer is an abstention. The host supplies the dispositions and the complete batch.

### Helios encrypted product

The [arithmetic check](../SafeVote/Helios.lean) multiplies up to 1,024 public ciphertext pairs for one selection. It checks subgroup membership and compares both components of the claimed product with the computed values. An empty list gives the identity pair. The caller remains responsible for the election context, the validity of the choices and which ballots belong in the product.

### ElectionGuard 2.1.0 context

The [context check](../SafeVote/ElectionGuard/Context.lean) verifies the standard group, the guardian count and quorum, and the parameter and base hashes. It hashes up to 65,536 manifest bytes exactly as supplied, including a trailing newline. The [reference data](../examples/eg-context.json) preserves the group and an example with five guardians and a quorum of three.

Matching hashes establish consistency with the supplied bytes. They do not authenticate the election or verify its ballots, joint key or tally. See [ElectionGuard §5.5.1](../references/protocols/electionguard-2.1.pdf) and the [research tests](../tests/ResearchModels.lean).

### Remote ballot replacement model

The [private model](../SafeVote/Remote.lean) takes up to 1,024 already-authorized submissions in oldest-first order. It rejects repeated ballot IDs and keeps the last submission for each credential. For example, if Alice submits A1, Bob submits B1 and Alice submits A2, the effective list is B1 followed by A2.

The model trusts the supplied authorization, order and completeness. Keep the link between credentials and ballots private. The [public evidence design](publication-evidence.md) explores how to check the selection without exposing that link.
