# Technical review for a U.S. federal election rehearsal

**Discussion objective.** Show how a voter at home could return a secret ballot, correct it and check the count. Agree with election administrators, accessibility specialists, security reviewers and operators on evidence that would justify progressing beyond synthetic exercises. The reference case is a county administering a U.S. House contest alongside other local contests. Use a complete, fictional county ballot for planning. Today's shared-style ballot supports only a subset.

**Current decision.** SafeVote can demonstrate enrollment through recount with fictional voters. Keep it out of binding elections. After the [shared Lean client milestone](shared-core.md), the next reconciliation task is to [connect private cross-channel decisions to a verifiable encrypted tally](private-replacement.md) without exposing replacement history. Rehearse independent custody, loss of infrastructure and recovery with operators. This review covers engineering, operations and evidence. Jurisdictional authorization is a separate workstream.

## Show the voter and the auditor the same election

| Demonstration | What the participant can establish | Dependency to challenge |
| --- | --- | --- |
| [Sign up and enroll](organizer.md#signed-roster-rehearsal) | The signed workflow checks a district and style export. One matching account can enroll a key using a one-use invitation. An independent reviewer signs the exact release package. | A registrar must establish identity, eligibility and uniqueness across records. Two identifiers could refer to the same person. A stolen key after lock needs a recovery ceremony. |
| [Open the ballot](screenshots/voter-mobile.png) | An election code from a trusted notice commits to the ballot, time window, public roll and operators. A mismatch blocks key entry. The voter can use the original backup on another device. | A sender who supplies both a false notice and a false election can mislead voters. Establish who authenticates the notice and client release. |
| Mark, review and challenge | The client can open and discard a draft to check its encryption against the choices. The cast version uses fresh randomness. | A compromised client can alter what it displays or retain secrets. Same-phone use is the default. Offer an independently obtained verifier without requiring a second device. |
| Interrupt a return | The device keeps the signed encrypted packet. Hosted intake returns pending until an independent archive has the signed row. Retry yields one slot and the original ticket. | The deployed signer and archive must enforce this order. The ticket alone does not prove a particular storage provider retained bytes. Pending work can still be lost before retention. |
| Count and challenge a receipt | Three of four witnesses endorse one close. Two of three guardians provide verifiable decryption shares. Lean and the browser recompute the tally. Check an earlier receipt, the replacement and a deliberately conflicting receipt. | A quorum can endorse an incomplete history. Two guardians can collude to decrypt. The current public record reveals linked revisions and timing. A disputed receipt needs independent handling. |
| [Compare two archives](disputes.md) | The offline checker distinguishes invalid evidence, a superseded receipt, an omitted slot and conflicting authenticated closes, even when totals match. | Trusted custody, a confidential support path and a decision process are still necessary. |
| [Adjudicate competing returns](reconciliation.md) | A separate private Lean checker handles credential rotation, five channels and provisional reviews under a fixed policy. | It assumes complete authenticated inputs. Public verification of how those decisions affect the encrypted tally remains open. |
| [Switch writers during voting](recovery.md) | A surviving authority and a protected archive preserve the confirmed prefix and outstanding signed row. A fenced source can hand off to one new writer. Each witness checks its earlier prefix before closing. | This rehearsal needs a reachable source and an independent authority. Test partitions, unavailable operators and lost authority state under real custody. |
| Lose the frozen database | Reconstruct the board with the freeze summary, authenticated public files and retained archive. A changed digest, wrong count or missing object blocks output. | Witnesses must still attest to the close. A frozen election cannot reopen through handoff. |

Use the [operator sequence](remote-box.md#separate-operators), [hosted topology and permissions](hosting.md) and [testable proof boundaries](assurance.md#public-remote-ballot-box). A successful cryptographic recount of a supplied record does not attest to complete enrollment or a trustworthy device.

## Who could connect identity and choices?

| Role | Data visible by design | What must stay separate |
| --- | --- | --- |
| Login provider | Account authentication and time | Voting key, ballot, receipt and election record requests |
| Registrar | Account reference, private roster label, enrollment timing and temporary public-key mapping | Marks, opening randomness, signing secrets, voting service logs, decryption shares |
| Voter device | Account interaction during enrollment, key material during use, marks, local retry and receipt | No analytics or support scripts. A support worker must never request the key file, passphrase or marked screen. |
| Intake and archive | Election public key list, signed ciphertexts, times, revisions and receipts. Infrastructure can observe network metadata. | No identity table, OAuth cookie, provider token or access to decryption shares. Separate service operators and restrict logs. |
| Public observer | Pseudonymous roll, participation, replacement links, aggregate counts and proofs | Keep identity mapping, disputes, invitations and operational logs private. Review small-cohort and unanimous-result disclosure. |

The registrar can correlate a retained key mapping with the public record. Deleting the live mapping during freeze cannot remove earlier backups, access logs or an operator's copy. Two guardians with access to ciphertexts could decrypt individual returns. The design review must consider collusion between roles and the lifetime of the retained data.

## Engineering gates and acceptance exercises

These are proposed project gates. They do not describe a certification or an observed level of field performance.

| Responsible team | Evidence to bring to the next rehearsal | Stop condition |
| --- | --- | --- |
| Election administration | Run signed import and review against an independent registrar’s synthetic export. Reconcile its private account assignments, correction history and frozen digest with the reviewer’s copy. Exercise two accounts for one person, a missing voter, a revoked registration and a stolen key before and after lock. | Any active duplicate, unjustified exclusion, unreviewed change, wrong style or silent recovery overwrite. |
| Ballot and counting | Represent a county's entire entitled ballot, languages, explicit blanks, multi-selection contests, write-ins and adjudication. Provide a versioned test deck and an independent expected tally. Reject unsupported rules before opening. | A contest can be silently dropped, translated inconsistently, incorrectly attributed or counted under the wrong rule. |
| Cross-channel reconciliation | Use independent inventories of remote, mail, in-person, provisional and backup returns. Prove complete coverage and correct selection into the encrypted tally without revealing the private adjudication record. Test revocation and key rotation concurrently with a return. | More than one effective vote per eligible person, a valid prior vote lost without a recorded disposition, or public disclosure of the identity link. |
| Security and cryptography | Review protocol composition and substitution attacks, guardian compromise, coercion and private revision filtering. Replace variable-time secret arithmetic and file custody. Test independently controlled keys, backup, destruction and anti-rollback controls. | Shared control can reach a quorum, an unreviewed secret operation ships, or the release leaks a forbidden link or selection. |
| Infrastructure and recovery | Operate checkpoints and writer fencing across independent failure domains. Exercise an unreachable source, authority rollback, lost signer, region isolation and a deadline partition. Reconcile a voter-held receipt for a deliberately omitted slot. Require byte-identical recovery of every acknowledged return. | A shorter history can resume, two writers can acknowledge conflicting slots, or loss of a return goes undetected. |
| Service engineering | Extend the [small local benchmark](benchmark.md) to measure encrypted ballots at the county's forecast peak and twice peak with a zone unavailable. Record sustained rate, p95/p99 time to receipt, oldest pending age, CPU, memory, object reads, queue drain, recovery and recount times. Set acceptable deadlines with the operator before running. | Unbounded backlog, missed capacity or recovery objective, or successful responses issued without retention. The current sequential archive worker is an explicit bottleneck. |
| Accessibility and voter support | Test screen readers, keyboard, switch control, zoom, limited bandwidth, password-manager variations, a shared phone and a lost device. Include people using the relevant languages. Measure independent completion, confusion between pending and counted, unintended replacements and recovery. | A participant must reveal a choice, visit a site, return paper or rely on a second device for the ordinary path. Resolve critical barriers before expansion. |
| Auditors and incident team | Give independent observers the authenticated pin, signed software release, complete evidence and separate receipt intake. Reproduce totals without the operator. Preserve contradictory records, rehearse escalation and correction, and publish a versioned disposition without exposing voters. | An observer cannot distinguish unavailable evidence, an invalid count, a superseded ticket and a conflicting ticket, or staff overwrite original evidence. |

## Decisions to request from a pilot partner

1. Which authenticated roster export, ballot styles, language versions, channel-precedence rules and correction events must the system consume? Obtain synthetic examples with independently expected dispositions.
2. Which organizations can operate the registrar, release approvers, archive, witnesses, guardians and independent receipt desk without common access to a quorum?
3. What is the busiest plausible return interval, how long can a pending state last, and what should a voter see and do during a service outage at the deadline?
4. What evidence may be disclosed publicly, what stays in private custody, and how will observers detect omissions while protecting participation and replacement privacy?

Record answers as fixtures, executable checks and measured thresholds in the [master plan](../MASTER_PLAN.md#next-agent-task). Until then, distinguish local regression results, provider contract tests and independently witnessed operational evidence.
