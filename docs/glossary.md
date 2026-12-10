# Glossary

Plain definitions of the words used across SafeVote. The first three sections describe the older hosted workflow in [How SafeVote works, step by step](how-it-works.md). The [Format 2 terms](#format-2-draft-terms) cover the current rehearsal and verifier.

## What a voter sees

| Term | Meaning |
| --- | --- |
| **Election code** | A 64-character value that identifies one exact election: its ballot text, voting dates, voter list and operator keys. Voters get it from a trusted notice. Verifiers refuse a record that does not match it. Only in Format 1 do **fingerprint** and **pin** refer to this same value. Format 2 uses a separate definition pin. [How it is computed](box-wire.md#hash-and-proof-statements) |
| **Voting key** | A signing key made on the voter's device for one election. The public half goes on the voter list. The private half signs each encrypted ballot and never leaves the voter's control. It is separate from any account sign-in. [Format 2 test devices](organizer.md#key-storage-and-loss) |
| **Passkey** | A sign-in credential kept by a phone, computer or password manager and unlocked with the device's usual screen lock. SafeVote uses passkeys in two places: to sign in to an organizer or registration account, and optionally to unlock a saved voting key. A passkey is never the voting key. |
| **Vault** | An optional encrypted copy of the voting key kept in the browser on a personal device and unlocked with a passkey. The original key file and passphrase remain the backup. [Implementation](../remote/vault.ts) |
| **Draft check** | An optional test before casting. The device opens a sealed draft, compares it with the voter's choices and discards it. Casting then uses a fresh encryption. The research literature and some older documents call this a **challenge**. |
| **Receipt** | A small file signed by the intake service. It names the election, a position in the record, the acceptance time and a tracker. It proves the service accepted that encrypted ballot. It contains no choices. Some technical documents call it a **ticket**. |
| **Tracker** | A fingerprint (hash) of one signed encrypted ballot. It appears on the receipt and in the public record so the two can be matched. It reveals nothing about the choices. |
| **Revision** and **replacement** | Each ballot from a voting key carries a revision number starting at 1. A replacement is the next revision from the same key. The last accepted revision counts and earlier ones are **superseded**. |
| **Pending** | A ballot the service has received but not yet confirmed with a signed receipt. Keep the saved copy and check again. |

## Who does what

| Term | Meaning |
| --- | --- |
| **Voter list**, **roll** and **roster** | The **voter list** is the set of eligible participants. The **roll** is its public form inside the election record: a sorted list of voting-key public halves with no names. The **roster** is the private signed list of eligible people that an issuer gives the organizer before enrollment. [Current enrollment limits](organizer.md#voter-lists-and-invitations) |
| **Organizer**, **issuer** and **reviewer** | The organizer sets up the ballot and invites voters. The issuer decides who is eligible and signs the roster. An independent reviewer signs the exact list and ballot before they are locked. |
| **Intake** | The service that receives encrypted ballots. It checks the signature, voter list, proof, revision and deadline, assigns a position and signs the receipt. It holds no key that can read a ballot. |
| **Archive** | A separately run store that keeps an exact copy of every accepted encrypted ballot. In the hosted design, intake releases a receipt only after the archive confirms its copy. [Recovery](recovery.md) |
| **Witness** | One of four independent parties that replay the full record after the deadline and sign its final digest. Three must agree. |
| **Guardian** | One of three independent parties that each hold a share of the decryption key. Any two can open the encrypted totals. Two together could also open individual ballots, so they must be independent. |

## The count

| Term | Meaning |
| --- | --- |
| **Close** | The moment the record is finished, and the signed statement that fixes it: at least three witness signatures over one digest of every accepted ballot in order. |
| **Public record** | One file containing the election definition, the roll, every accepted encrypted ballot with its receipt data, the close and the guardians' decryption proofs and totals. [Format](box-wire.md) · [Sample](../examples/box-1/record.ndjson) |
| **Recount** | Running a verifier over the public record to check every signature and proof, work out which ballots were last and confirm the totals. One Lean implementation runs natively and in the browser. |
| **Counted**, **superseded**, **outside-close**, **slot-conflict** | The four answers when a receipt is checked against a closed record: the ballot is in the totals; a later ballot from the same key counted; the receipt's position is beyond the closed record; a different ballot occupies the receipt's position. The last two are disputes. [Disputes](disputes.md) |

## Two protocol profiles

| Term | Meaning |
| --- | --- |
| **Public ballot box** (`sv-box-1`, "the box") | The original profile used by the legacy hosted service. Replacement is publicly checkable: anyone can recompute which revision counted for each key. The cost is that revisions and timing for each pseudonymous key are public. [Remote ballot box](remote-box.md) |
| **Format 2** (`sv2`) | The developer rehearsal, local test elections and default `safevote` verifier implement the integer sum path of the [draft specification](spec/README.md). [Sample election and receipts](../examples/sv2/rehearsal/) |

## Format 2 draft terms

| Term | Meaning |
| --- | --- |
| **Definition pin** (`PIN`) | The SHA-256 digest of the exact election definition. It identifies the rules and ballot text. |
| **Election code** (`CODE`) | A [separate digest](spec/03-context-hashing.md#32-the-context-chain) that also binds the voter roll and guardian ceremony. Obtain both 64-character values independently of the record. |
| **Saved receipt** | A file containing the definition pin, election code, tracker and revision. The [offline checker](../ui/receipt/README.md) uses the signed record to determine whether that ballot was recorded and counted. |
| **Suite** | The named set of cryptographic parameters an election uses: the mathematical group, the sizes of its values, the hash and the related methods. One election uses one suite, and its name is part of the election code. |
| **Voter handle** | A random name for one row of the voter list, kept steady even if the voting key is replaced. Ballots are counted per handle, so a lost or stolen key can be changed without changing who the voter is. |
| **Reporting unit** | A place results are reported for, such as a precinct, a county or a state. A voter's list row names their reporting unit. |
| **Tally path** | How a contest is counted. The **sum** path adds the sealed ballots and opens only the totals. The **open** path shuffles the counted ballots so no one can tell whose is whose, then opens each one; it is what makes write-ins, ranked contests and a paper copy possible. |
| **Checkpoint** and **cosignature** | A **checkpoint** is a short signed statement of the record's size and contents at a moment. A **cosignature** is a witness's countersignature on a checkpoint, with an independent timestamp. The rehearsal verifies a witnessed recording before offering the saved receipt. |
| **Hybrid signature** | A signature made of parts from different kinds of mathematics, all of which must check. It stays sound as long as any one kind stays sound, so it holds even if one kind is later weakened. |
