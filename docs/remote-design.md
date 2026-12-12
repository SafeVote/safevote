# Designing verifiable remote voting from home

**Your mail ballot arrived. How would you know if it counted?**

Imagine you made a mistake on your ballot and asked for a replacement. You have a delivery confirmation for each envelope. You want to know which one counted, and you want to be able to ask without telling anyone how you voted.

SafeVote aims to make voting from home safer than sending a ballot by mail. **Each sealed ballot gets its own tracking code. Your choice stays off the receipt.** When voting closes, anyone can use the signed election record to check which ballots counted and how they add up. You can look up both tracking codes in that same record.

There’s a tension here. Election officials need to know who may vote and whether someone has already voted. If they publish a list connecting names to ballots, they put voters’ privacy at risk. SafeVote’s research asks how much of the count we can make public while protecting the person behind each ballot.

## What you can try today

For the idea in five steps, read [SafeVote in short](in-short.md).

[Follow one voter through the library vote](how-it-works.md). The voter gets a replacement key and votes again. You can [check both receipts offline](how-it-works.md#try-both-receipts-yourself) using the [saved election](../examples/sv2/rehearsal/). Both tracking codes appear in the record. Only the second ballot contributes to the total.

For a guided run, [try the demo](../README.md#try-it-locally). To see how the work is divided, [run the complete poll](organizer.md#run-a-complete-format-2-test-election). One organizer approves the question and registrations. A different account closes voting.

### If you need to check again

**Did the connection drop?** On the [voter page](../ui/format2-voter/README.md#if-you-lose-your-connection), choose **Check the record**. The browser requests the signed history using only the public election codes and looks for your saved ballot locally. If the history ends just before your expected position, **Retry the same ballot** resends the original without a new signature.

**Does your saved ballot need review?** If another entry occupies the expected position, the browser also checks the signed history for your tracker, ballot number and current voting credential. Follow the [review screen instructions](../ui/format2-voter/README.md#if-your-saved-ballot-needs-review) to keep the saved ballot and ask the organizer for help.

**Is your tracking code missing?** Keep the receipt and record for [review with the organizer](disputes.md). The [offline checker](../ui/receipt/README.md) distinguishes a missing ballot in a verified record from a record it couldn’t verify. In the second case, the ballot’s status is unknown.

### What the checks establish

| Your question | Evidence you can check |
| --- | --- |
| Did the poll record my ballot? | Before offering a receipt, your browser verifies the witnesses’ signatures and matches your exact signed ballot at its expected position. |
| Did it count? | The checker applies the election’s rules to that history. In the example, the key change rules out the first ballot even though its recording is still visible. |
| Can someone else check the total? | Anyone with the signed record and the two opening codes can repeat the count. They don’t need your receipt or your signing key. |

## Assumptions and limits

**Your device and your assignment.** A code from a trusted source lets the voter page detect a changed assignment file. Someone who replaces both the file and the code can pass that check. The [signing device](../scripts/dev/file-signer.ts) and voter page display fingerprints so you can check that they have the same request. Matching fingerprints cannot tell you whether the browser encrypted the answer you intended. Someone watching you vote at home can still put you under pressure.

**Your identity and privacy.** The rehearsal runs the services and temporary signing devices on one computer. It uses example registrations and public test decryption keys, so anyone can read the ballots. Use made-up choices. Even with private keys, the public record links successive ballots through the same voter identifier, called a *handle*. A key change preserves that link.

**The record you receive.** The checker relies on the definition pin and election code you saved independently at setup. It can check the record you give it. It cannot tell whether someone withheld a newer copy. The [recording service](../remote/format2/retained-store.ts) keeps a second verified history before acknowledging a ballot. The supervisor also [records where voting stopped](organizer.md#restart-the-voter-site-during-a-poll). Both copies normally share one machine. Losing it can destroy both copies, and restoring both to an earlier point can hide missing votes.

## Research goals and protocol choices

To compare this design fairly with [voting by mail](mail-in.md), ask what happens when something goes wrong. How can you recover a lost signing key, replace a ballot privately or challenge a missing vote? A real election needs trusted enrollment and delivery, lasting voter control of the key, independent publication and a remedy for errors. See [publication assumptions and open questions](publication-evidence.md) and [what the current implementation checks](assurance.md).

SafeVote uses its own protocol for voting from home. Its current record, called Format 2, has its own encodings and verification rules. ElectionGuard 2.1.0 is the first candidate for tallying encrypted ballots in contests where voters select options. The following projects address different parts of the problem.

## What each candidate contributes

### ElectionGuard — can anyone check the tally?

ElectionGuard specifies public checks for election parameters, guardian keys, encrypted selections, cast and challenged ballots, aggregation and decryption. Its designers discuss a Helios-style internet ceremony separately. The specification excludes ranked-choice voting. See the [design, §§3.1–3.7 and 5](../references/protocols/electionguard-2.1.pdf) and the [designers’ paper, §§2 and 3.4](../references/protocols/electionguard-2024.pdf).

**What “ElectionGuard compatible” will mean.** An independent verifier for the supported version must accept an unmodified ElectionGuard record and reproduce its tally. SafeVote must separately show that the encrypted ballots in that tally are *exactly* the ballots authorized under the remote voting rules. Both checks must refer to the same authenticated election, joint key, contests and ciphertexts. Two records can each pass verification and still describe different ballots.

Implement the version’s checks independently and preserve its byte encodings, cryptographic domains and ballot dispositions wherever compatibility is claimed. In particular, never open a privately replaced ballot as a challenged ballot. If the remote protocol cannot meet the [original record and accounting requirements, §3.7](../references/protocols/electionguard-2.1.pdf), give it a distinct format and limit the compatibility claim to the checks that match.

### Helios — how can you check what your device did?

Helios lets voters audit a prepared ballot or cast it and gives them a tracker. Its authors identify coercion and trust in the voter’s computer as limits for high-stakes internet elections. SafeVote keeps the Helios arithmetic check and historical test vectors. Rebuilding its web server would leave those questions open. See the [original paper](../references/helios/adida-2008.pdf) and the [authors’ FAQ](https://vote.heliosvoting.org/faq).

### Belenios — which ballot survives a replacement?

Belenios separates credential issuance from tally decryption. Its auditor derives the effective vote after replacement. Its shuffle preserves the ballot structure needed for rankings. A [machine-checked privacy analysis](../references/protocols/belenios-checked-proofs.pdf) of the version it studied depends on registrar honesty.

Use the [written specification, §§2–3, 4.17 and 4.19](../references/protocols/belenios.pdf) to evaluate eligibility, one effective vote and ranked ballots. The project’s [reuse decision](protocol-review.md) excludes importing the AGPL implementation or translating it into Lean.

## First at-home prototype to study

**Who can connect your name to your ballot?** One design gives a separate organization the job of checking your eligibility and issuing a credential for this election. The rules for replacing a vote assume one credential per eligible voter. The issuer must show how that holds even when a voter loses a key and needs another one.

Compare that design with Estonia’s signed-envelope approach, in which officials reconcile replacements and separate personal signatures before counting. Document who could link a voter to a ciphertext under each approach, what collusion would reveal, and which independent evidence would expose excess credentials or an omitted envelope. Publishing a table linking identity, credential and tracker would defeat the separation. [Belenios credential model](../references/protocols/belenios.pdf) · [Estonian count procedure](https://www.valimised.ee/en/internet-voting/more-about-i-voting/introduction-i-voting)

**Can you do it all on one phone?** The goal is to let you mark, review, cast and check a ballot on one phone. The [offline practice ballot](../ui/README.md) currently stops after marking and review. The file handoff in the complete test poll exercises a separate signer. Today a voter can already take the signed record and receipt to a [separately obtained checker](../ui/receipt/README.md). That check covers the result, while an independent check of the encrypted choice remains a design goal. Estonia’s [second-device procedure](https://www.valimised.ee/en/internet-voting/more-about-i-voting/principles-checking-i-vote-smart-device) is one precedent.

**How can you check the encrypted choice?** On the voter website, the [draft check](spec/11-cast-as-intended.md#111-draft-check) lets you decide after sealing whether to sign or to test that draft. A fresh worker repeats the encryption on your device. You compare the verified answer with your choice. The checked draft is discarded and voting requires fresh encryption. A same-phone check still relies on the software displaying the result. [Benaloh on voter-initiated auditing](../references/protocols/casting-assurance-2007.pdf)

## The voter’s path and the evidence it needs

These questions guide the next round of research. Each needs an answer a voter can use and evidence an independent examiner can check.

| Your question | What a proposed system must demonstrate |
| --- | --- |
| What happens if I lose my voting key? | The election authority checks eligibility against the relevant roll. Compare remotely issued, election-specific credentials with split issuance under an explicit registrar/trustee collusion model. Recovery must invalidate or reconcile an old credential without creating a second effective vote. Keep civil identity and recovery records away from the public tally. Document the private information each role could link. [NIST remote identity proofing](https://pages.nist.gov/800-63-4/sp800-63a.html) · [Belenios security analysis](../references/protocols/belenios-checked-proofs.pdf) |
| Did my device seal the choice I made? | The voter reviews an accessible ballot. Compare cast-or-challenge with an independently delivered digital verification path. Estonia’s separate verifier illustrates how a second device can check the encrypted choice. A check displayed by the same compromised client has the same trust problem as the original display. Make independent checking optional in the ordinary one-phone journey. Test recovery without a polling visit, camera, printer or returned paper. [Estonian verification procedure](https://www.valimised.ee/en/internet-voting/more-about-i-voting/principles-checking-i-vote-smart-device) · [NIST usability and accessibility handbook](https://www.nist.gov/publications/handbook-vvsg-20-usability-and-accessibility-test-strategies) |
| If I vote again, which ballot counts? | Specify what counts as acceptance, the close time, authenticated order and the rule for replacement. An interrupted retry must never become two votes. The early replacement model uses the last authorized submission per credential. Format 2 [derives the last countable ballot per handle](spec/08-lifecycle.md#83-the-counted-set) after applying key changes and decisions. Other jurisdictional policies need their own specification. Document how authorities can demonstrate the final set without publishing voter identities, credentials or replacement histories. [Belenios specification, §§3.4–3.5](../references/protocols/belenios.pdf) |
| What can I do if my ballot is missing? | The voter uses a choice-hiding tracker against an independently authenticated final record. Distinguish submitted, accepted, superseded and included. Specify how to detect omission or conflicting snapshots and how a voter can obtain a remedy without disclosing their choices or acquiring saleable proof of a vote. An inclusion check alone establishes neither intent nor freedom from coercion. Evaluate verification uptake, common failure messages, abandonment and successful recovery with voters using assistive technology. [End-to-end verifiability](../references/protocols/e2e-verifiability.pdf) · [Internet voting feasibility study](../references/protocols/future-of-voting.pdf) |
| Can someone check the result independently? | Independent auditors check eligibility and final-set evidence, ballot proofs, the encrypted aggregate, quorum decryption and then the jurisdiction’s counting rule. Closed-list allocation can consume verified list totals. For a single transferable vote (STV) count, auditors also need evidence for each transfer and a separate privacy analysis. [ElectionGuard design](../references/protocols/electionguard-2.1.pdf) · [Spanish and Irish examples](../MASTER_PLAN.md#public-election-design-targets) |

## From design to a verifier

1. **Check the public evidence.** The [Format 2 specification](spec/README.md) defines the record and election lifecycle. Run `make verify` to check the signed example and both receipt outcomes.

   Run `make research-test` to explore [two related models](../tests/ResearchModels.lean) directly in Lean. The ElectionGuard context check recomputes the hashes for the supplied parameters and exact manifest bytes. The private replacement model selects the last authorized submission per credential in a supplied sequence. Keep the link between credentials and submissions private. [Model assumptions](development.md#research-models) · [Proof claims](assurance.md#what-lean-checks)
2. **Test the design with voters.** Compare at least two ways to enroll, check a choice, confirm that a ballot was included and recover access from home. Write down trust in the issuer, casting and checking devices, ordering authority and trustees. For each property, identify the evidence a voter or independent auditor actually obtains. Run accessible, paperless walkthroughs covering ordinary casting, a lost device, interrupted submission and a missing ballot. Record which failures a single voter can recover from and which need an election-wide remedy.
3. **Show how the checks fit together.** Publish a versioned evidence specification for independent review, including corruption thresholds, ballot secrecy, receipt transferability, close and revote semantics, and the binding from the accepted remote set to the encrypted tally. Develop public synthetic vectors with a separately written verifier. Compare a valid record and records with an omitted, unauthorized, replayed or substituted ballot. Progress to a jurisdictional evaluation once the review, usability evidence and independent end-to-end checks address that channel.
4. **Keep the executable and proofs together.** Decoders accept bounded bytes. Pure Lean definitions validate those inputs, produce narrowly named results and carry proofs against their stated predicates. Cryptographic assumptions, the authenticity of external evidence and human behavior have distinct obligations. Use the native C byte interface for Swift, Kotlin/JNI, Rust and Python and the local executable for Node TypeScript. Require identical success and failure vectors. Test a linked iOS and Android runtime on their own targets before promising device support. Compile [the same Lean sealing and verification code](shared-core.md) to browser WebAssembly. Exercise the same vectors and test ownership at each boundary. Transport and publication stay outside the first core. [Lean FFI](https://lean-lang.org/doc/reference/latest/Run-Time-Code/Foreign-Function-Interface/) · [SafeVote client interfaces](clients.md)
