# Glossary

**Did my ballot arrive?** Look for **Ballot recorded** and save your receipt. **Did it count?** Use that receipt to [check the result](#the-count) when voting ends.

[Find a code](#four-codes-and-when-to-use-them) · [Follow your ballot](#from-assignment-to-receipt) · [Meet the organizers](#who-does-what) · [Look up technical terms](#technical-reference) · [SafeVote in short](in-short.md)

## What a voter sees

In the [library demo](how-it-works.md), you can vote again and check both receipts. The full poll also takes you through signing.

### Four codes and when to use them

Each code has 64 characters, all digits 0–9 or lowercase letters a–f. A **digest** identifies a file by its contents.

| On screen | When to use it |
| --- | --- |
| **Assignment code (SHA-256)** | Paste the code you got separately from the organizer to check your [assignment file](../ui/format2-voter/README.md). Each replacement has its own code. Keep both private. |
| **Signing request digest** | Compare all 64 characters on the voter page and signing device before approving. |
| **Definition pin** | Identifies the ballot text and rules when you check a receipt. |
| **Election code** | Identifies the election, including its voter list and keys. Two elections can ask the same question and have different codes. |

Get the last two codes from a trusted source separate from the receipt and the record you’re checking.

### From assignment to receipt

| On screen | What it means for you |
| --- | --- |
| **Open assignment file** | Your private file opens your ballot and lets you recover a saved submission. |
| **Ballot style** | Which questions and options you see and in what order. In the library poll, West shows **No** first and East shows **Yes** first. |
| **Leave blank** | Choose this to skip the question. You can review a blank answer too. |
| **Review answer** | Check your choice. You can still select **Change answer**. |
| **Seal ballot for signing** | Your browser encrypts your answer and prepares a signing request. Keep the page visible as you sign. |
| **Choose signature file and submit** | Selecting the file from your signing device sends your ballot immediately. |
| **Recording unconfirmed** | Your ballot may have arrived. Before sending, the browser saves an encrypted copy called a **pending return**. |
| **Retry the same ballot** | Resend the exact signed ballot. To return, use the same address, browser profile, assignment code and file. Keep your site data. |
| **Ballot recorded** | Your browser found your ballot in the verified, witnessed election record. |
| **Your ballot tracker** | A tracking code for this ballot. A replacement gets a new one. |
| **Save receipt** | Download a small private file with your tracker. Your choice stays off the receipt. |

## The count

Open the [offline checker](../ui/receipt/README.md). Enter the **Definition pin** and **Election code**, choose **Your receipt (.json)** and **Final record (.svt)**, then select **Check my receipt**.

| Result | What it means |
| --- | --- |
| **Your ballot counted** | This ballot contributed to the total. |
| **Recorded, but not counted** | The record includes your ballot. The tally leaves it out. If you voted again, check your later receipt. |
| **Tracker not found** | The record passed verification. It has no ballot matching your tracker. Keep your files and ask the organizer to investigate. |
| **Record not verified** | The checker couldn’t establish a result. Check both codes and try again with the complete original record. |

In the [library vote](../examples/sv2/rehearsal/), you chose **Yes** first, then **No**. The checker finds both ballots. Only **No** counts because it replaced your first vote.

## What the evidence tells you

A matching digest confirms which file you’re signing. You still rely on your device to encrypt the answer you reviewed. The checker reports what happened in the record you supplied. It can’t tell you whether there’s a newer record or explain why a ballot is missing or excluded.

A public voter handle links successive ballots. Enough guardians together can decrypt individual choices. In the demo and local poll, the test secrets are public, so anyone can decrypt ballots. **Use made-up voters and choices.**

## Who does what

| Role or term | What it means |
| --- | --- |
| **Organizer** | In the [local poll](organizer.md#voter-lists-and-invitations), two accounts share the work. The **registrar** proposes and approves the question and voter list and can replace one voting key. The **closing operator** reviews the record and closes voting. |
| **Passkey** and **account code** | A passkey signs an organizer in. The terminal uses the private account code to assign a role. A separate voting key signs ballots. |
| **Voter list** or **roll** | The [public list](spec/05-roll-credentials.md#51-the-roll) links each registration’s **voter handle** to a credential, ballot style and reporting unit. The handle stays the same when a key changes. |
| **Issuer** and **roster** | In the proposed enrollment process, the issuer checks eligibility against a private list of people called a roster. The poll uses three sample registrations without identity checks or a signed roster. |
| **Intake** and **witness** | Intake checks the signed ballot and gives it a place in the election log. A witness signs a summary of the log so far. One computer controls both roles and the temporary signing devices in the local poll. |
| **Guardian** | A participant who helps create the election key and contributes a verifiable share to decrypt the totals. |

## Technical reference

### Ideas behind the design

[SafeVote in short](in-short.md) puts these together in five steps.

| Term | Definition |
| --- | --- |
| **Sealed ballot** | A ballot your device has encrypted. It travels and is stored in that form. |
| **Zero-knowledge proof** | A proof that shows a statement is true and reveals nothing else. Each sealed ballot carries one showing that it follows the rules, such as at most one answer to a question. |
| **Homomorphic encryption** | Encryption that lets sealed values be combined without opening them. SafeVote adds sealed ballots into a sealed total. |
| **Threshold** | The number of guardians who must work together to open the totals. Fewer than that can open nothing. |

### Files, keys and identifiers

| Term | Definition |
| --- | --- |
| **Assignment file** | Contains the definition pin, election code, voter handle, public credential, witnessed history and a key to open encrypted retries. The **assignment code** is the SHA-256 digest of the exact file. |
| **Voting key** and **credential** | A [temporary device](organizer.md#key-storage-and-loss) signs the ballot header with the private voting key. The public credential lets others verify the signature. The assignment file cannot sign a ballot or restore a lost key. |
| **Signing request digest** | SHA-256 of the downloaded request file. |
| **Definition pin** (`PIN`) | SHA-256 of the original election definition. |
| **Election code** (`CODE`) | The [context chain](spec/03-context-hashing.md#32-the-context-chain) binds the definition, cryptographic settings, voter roll and guardian key ceremony to one election. |
| **Tracker** | A [digest of the ballot header’s signing input](spec/03-context-hashing.md#34-the-tracker). It identifies the encrypted ballot and revision. The signature itself is outside the digest. |
| **Saved receipt** | A JSON file with the definition pin, election code, tracker and revision. It contains no answer or signature. The checker matches a unique tracker and its signed revision in the verified record. |

### Changes to the record

| Term | Definition |
| --- | --- |
| **Revision** and **replacement** | Revisions number recorded ballots for one handle, starting at 1. In the full poll, replacing the primary voting key excludes its earlier ballot. The replacement key’s ballot has revision 2. Retrying keeps the original revision. |
| **Checkpoint** and **cosignature** | A checkpoint identifies the log by its size and a digest called the root. A cosignature is a witness’s signature on the checkpoint with a timestamp. |
| **Retained history** and **freeze** | The supervisor keeps a [separate copy](organizer.md#restart-the-voter-site-during-a-poll) of the witnessed history. A freeze stops submissions at a particular head (size and root). The supervisor records that decision in the separate copy too. |
| **Close of voting** and **close of canvass** | The first signed close fixes the ballot submission boundary. The second fixes the decisions and amendments used to [derive which ballots count](spec/08-lifecycle.md#83-the-counted-set). |
| **Public record** and **recount** | The signed `.svt` file contains the election evidence and totals. A verifier checks the evidence against the definition pin and election code and recomputes the count. |
| **Archive summary** | An unsigned reference to the exact signed result and frozen voting head. [Keep a trusted copy separately](organizer.md#check-an-archived-result-after-database-loss) for recovery with the original record and both codes. |

## Format 2 draft terms

The [draft specification](spec/README.md) covers the current poll and proposed features.

| Term | Meaning |
| --- | --- |
| **Suite** | The cryptographic parameters and methods for an election. The election code binds the suite. |
| **Hybrid signature** | A signature with components from different cryptographic schemes. All required components must verify. |
| **Reporting unit** | A place, such as a precinct or county, for which the election reports results. |
| **Tally path** | The implemented **sum** path combines encrypted selections and opens the totals. The proposed **open** path would shuffle ballots before opening them individually for tasks such as counting rankings. |
| **Draft check** or **challenge** | A [proposed check](spec/11-cast-as-intended.md#111-draft-check) that opens a sealed draft for comparison with the marks, discards it and requires fresh encryption. The current voter page offers answer review before sealing. |

## Two protocol profiles

**Format 2** (`sv2`) is the current rehearsal and default verifier. **Format 1** (`sv-box-1`) is a [historical reference](remote-box.md). It used one election fingerprint, a browser **vault** for an encrypted key backup and a signed **ticket** with a position and acceptance time. Its receipt outcomes included **superseded**, **outside-close** and **slot-conflict**. The [reference recount](remote-box.md#recount-the-format-1-sample) still checks those records.
