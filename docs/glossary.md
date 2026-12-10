# Glossary

These terms describe the [Format 2 test election](how-it-works.md) unless marked otherwise. **Use fictional voters and choices only.** The rehearsal publishes the guardian secrets, so anyone can decrypt the ballots.

## What a voter sees

### Four codes and when to use them

Each value has 64 lowercase hexadecimal digits. The first two identify files. The last two identify the election for the offline check.

| Term | Meaning |
| --- | --- |
| **Assignment code** | The SHA-256 digest of one exact [private assignment file](../ui/format2-voter/README.md). Get the code separately from a trusted source and paste it before choosing the file. Each replacement assignment has its own code. Keep both private. |
| **Signing request digest** | The SHA-256 digest of the request you download after sealing a ballot. Compare the whole value on the voter page with the one shown by the signer before approving. |
| **Definition pin** (`PIN`) | The SHA-256 digest of the original election definition, including the ballot text and rules. For the offline check, get this and the election code independently of the receipt and record. |
| **Election code** (`CODE`) | A [second value](spec/03-context-hashing.md#32-the-context-chain) that binds the definition, cryptographic settings, voter roll and guardian key ceremony to one election. |

### From assignment to receipt

| Term | Meaning |
| --- | --- |
| **Assignment file** | A private file with both election values, a voter handle, public credential, witnessed history and a key for opening saved retries. |
| **Voting key** and **credential** | A temporary [test device](organizer.md#key-storage-and-loss) holds the private voting key and signs the ballot header. The public credential lets others check the signature. |
| **Ballot style** | Which contests and options a voter sees and in what order. In the poll, West shows No first and East shows Yes first. **Leave blank** is an explicit choice. |
| **Pending return** | The browser saves the signed submission in encrypted form before sending it. If recording is unconfirmed, **Retry the same ballot** resends those exact bytes. Reopen the original assignment at the same address in the same browser profile. |
| **Recorded** | The browser found the ballot in a verified, witnessed history. |
| **Tracker** | A [digest of the ballot header’s signing input](spec/03-context-hashing.md#34-the-tracker). It identifies the encrypted ballot and revision. The signature itself is outside the digest. |
| **Saved receipt** | A small JSON file containing the definition pin, election code, tracker and revision. It contains no answer or signature. Keep it private. The [offline checker](../ui/receipt/README.md) needs the signed final record to check it. |

## Who does what

| Term | Meaning |
| --- | --- |
| **Organizer**, **registrar** and **closing operator** | Two organizer accounts run the local poll. The registrar proposes and approves the question and voter list and can replace one key. A different account reviews the record and closes voting. |
| **Passkey** and **account code** | A passkey signs an organizer into an account. The private account code identifies that account to the terminal for role assignment. Signing a ballot requires the separate voting key. |
| **Voter list** or **roll** | The [public registration list](spec/05-roll-credentials.md#51-the-roll) links each handle to a credential, ballot style and reporting unit. The poll has three fictional registrations. |
| **Voter handle** | A public identifier that stays with one registration when its key changes. |
| **Intake** and **witness** | Intake checks a signed return and assigns its place in the log. A witness cosigns a checkpoint covering the log so far. |
| **Guardian** | A participant in the election key ceremony who contributes a verifiable share to open encrypted totals. |
| **Issuer** and **roster** | In the proposed enrollment design an issuer establishes eligibility using a private roster of people. |

## The count

| Term | Meaning |
| --- | --- |
| **Revision** and **replacement** | Revisions number the recorded ballots for one handle, starting at 1. In this poll, replacing the primary voting key excludes its earlier ballot. A new ballot from the replacement key has revision 2. A retry keeps the original revision. |
| **Checkpoint** and **cosignature** | A checkpoint identifies the log by its size and a digest called the root. A cosignature is a witness’s signature on the checkpoint with a timestamp. |
| **Retained history** and **freeze** | The supervisor saves a [separate copy](organizer.md#restart-the-voter-site-during-a-poll) of the witnessed history. A freeze stops new submissions at a particular head (size and root). The supervisor also records that decision in the separate copy. |
| **Close of voting** and **close of canvass** | The first signed close fixes the ballot submission boundary. The second fixes the decisions and amendments used to [derive which ballots count](spec/08-lifecycle.md#83-the-counted-set). |
| **Public record** and **recount** | The signed `.svt` file contains the evidence for the election and its totals. A verifier checks that evidence against both election values and recomputes the count. [Sample record and receipts](../examples/sv2/rehearsal/) |
| **Counted**, **recorded but not counted**, **tracker not found** | The verified record includes the ballot in the count, includes it only in the history, or has no matching tracker. |
| **Archive summary** | A [separately retained reference](organizer.md#check-an-archived-result-after-database-loss) to the exact signed result and frozen voting head. Use it with the original record and trusted election values for recovery. |

## What the evidence tells you

**Files and keys.** A matching digest confirms which file you have. It cannot tell you which answer was encrypted. The assignment file can unlock a saved retry, but it cannot sign a ballot or restore a lost signing key.

**People and privacy.** The [local poll](organizer.md#voter-lists-and-invitations) puts intake, witnesses and temporary signing devices under one host’s control. It neither imports an independently signed roster nor checks real identities or eligibility. A public handle links ballots across revisions. Enough guardians acting together could decrypt individual ballots.

**Recording and counting.** A ballot can appear in the history and still be excluded from the count. The checker reports its status in the supplied record. It cannot explain an exclusion or omission. If verification fails, no ballot status is established. An archive summary has no signature of its own, so the reviewer must keep a trusted copy separately.

## Format 2 draft terms

The [draft specification](spec/README.md) describes more than the current test election implements.

| Term | Meaning |
| --- | --- |
| **Suite** | The cryptographic parameters and methods for an election. The election code binds the suite. |
| **Hybrid signature** | A signature with components from different cryptographic schemes. All required components must verify. |
| **Reporting unit** | A place, such as a precinct or county, for which the election reports results. |
| **Tally path** | The implemented **sum** path combines encrypted selections and opens the totals. The proposed **open** path would shuffle ballots before opening them individually for tasks such as counting rankings. |
| **Draft check** or **challenge** | A [proposed check](spec/11-cast-as-intended.md#111-draft-check) that opens a sealed draft for comparison with the marks, discards it and requires fresh encryption. The current voter page offers answer review before sealing. |

## Two protocol profiles

**Format 2** (`sv2`) is the current rehearsal and default verifier. **Format 1** (`sv-box-1`) is a [historical reference](remote-box.md). It used one election fingerprint, a browser **vault** for an encrypted key backup and a signed **ticket** with a position and acceptance time. Its receipt outcomes included **superseded**, **outside-close** and **slot-conflict**. The [reference recount](remote-box.md#recount-the-format-1-sample) still checks those records.
