# How SafeVote works, step by step

SafeVote lets you vote from your own phone and then check for yourself that your ballot was counted. This page follows one ballot from a voter's phone to the public count. Each step says what happens, what you can check yourself and what you still have to trust.

> [!IMPORTANT]
> **Research software for synthetic elections.** Everything below describes a design and a working rehearsal with fictional voters. Nothing here is approved for a binding election. The [assurance notes](assurance.md) separate what is machine-checked, what is tested and what is assumed. The [readiness review](technical-readiness.md) lists the open risks.

Terms in **bold** are defined in the [glossary](glossary.md). To see the steps run on your own computer, use `make dev` from the [README](../README.md#try-it-locally).

## The journey at a glance

```mermaid
sequenceDiagram
    autonumber
    actor Voter as Voter and phone
    participant Intake as Intake service
    participant Archive as Independent archive
    participant Witnesses as Witnesses, 3 of 4
    participant Guardians as Guardians, 2 of 3
    actor Anyone as Anyone with the record

    Note over Voter: Enter the election code from a trusted notice
    Note over Voter: Make a voting key on the device
    Voter->>Voter: Mark, encrypt and prove the ballot is valid
    Voter-->>Voter: Optional: check and discard a draft
    Voter->>Intake: Signed, encrypted ballot
    Intake->>Archive: Store an exact copy
    Archive-->>Intake: Copy confirmed
    Intake-->>Voter: Signed receipt
    Voter->>Intake: Optional replacement, the last one counts
    Note over Intake: Voting closes
    Intake->>Witnesses: Full record
    Witnesses-->>Intake: One signed close
    Intake->>Guardians: Sealed record
    Guardians-->>Intake: Shares that open only the totals
    Intake->>Anyone: Public record
    Anyone->>Anyone: Recount with Lean and with TypeScript
    Voter->>Anyone: Check the receipt against the record
```

## Twelve scenes

### 1. You start with an election code you can trust

**Claim.** A short code from the election notice tells your phone exactly which election it is talking to.

The **election code** is a 64-character value computed from the ballot text, the voting dates, the list of voting keys and the public keys of the people who run the election. Your phone recomputes it from what the voting site sends and refuses to continue if the two differ. It works like checking the serial number on an official form against the number printed in a notice you already trust. Change one candidate name or one operator and the code changes.

**What you can check yourself.** Follow a link ending in `#pin=…` from the notice, or open the voter site, choose **I have a code instead of a link** and paste the code. A mismatch blocks key entry. The sample code is in [examples/box-1/fingerprint.txt](../examples/box-1/fingerprint.txt). The calculation is in the [wire format](box-wire.md#hash-and-proof-statements).

**What it relies on.** You must get the code through a channel you trust, separately from the site and from any results file. Someone who gives you both a false notice and a false election can mislead you. The code proves which election you opened. It does not prove who should be on the voter list.

**On screen:** A paper notice with a code. The phone shows the same code. The two snap together and a ballot unfolds.

### 2. Your voting key is made on your device

**Claim.** Only you hold the key that signs your ballot, and signing in to an account is not enough to vote.

During enrollment your browser creates a fresh **voting key** for this one election. The public half goes on the **voter list**. The private half stays with you in a backup file encrypted with your passphrase. On a personal device you can also keep a copy in the browser **vault**, unlocked with a **passkey**. Think of a personal seal made at home. The election office records what its imprint looks like and never holds the seal.

**What you can check yourself.** Choose **Set up a key** on the voter site, or follow the [organizer walkthrough](organizer.md#try-the-complete-journey) with `make organizer`. The storage rules are under [key storage and loss](organizer.md#key-storage-and-loss).

**What it relies on.** The people who issue invitations must identify each eligible person once. No mathematical check can confirm that. In the signed workflow a separate reviewer signs the exact list before it is locked. A lost key can be restored only from your backup. After the list is locked there is no replacement for a lost or stolen key yet.

**On screen:** A key forms inside the phone. Its outline travels to a list of outlines. The key itself stays behind and drops into a small locked box.

### 3. Your device seals the ballot and proves it is valid

**Claim.** Your choices are encrypted before they leave your phone, with a proof that the ballot is well formed.

The phone encrypts every option on the ballot as a hidden yes or no. It attaches a proof that each contest holds exactly one selection, where **Leave blank** is its own option. The proof shows the ballot is valid without showing what it says. It is like a sealed envelope that an official can confirm holds one properly completed ballot without opening it. The service that receives the ballot has no key that could open it.

**What you can check yourself.** Read the client in [remote/client.tsx](../remote/client.tsx) and the proof statements in the [wire format](box-wire.md#hash-and-proof-statements). The [adversarial tests](../tests/test_box.ts) send ballots with altered proofs and expect rejection.

**What it relies on.** The device and the voting software see your choices as you mark them. A compromised phone or a tampered copy of the software could show one thing and encrypt another. The security of the proof system itself has not been independently reviewed.

**On screen:** Marks on a ballot fold into a sealed envelope. A stamp appears on the outside: one choice per contest. The envelope stays opaque.

### 4. You can test a draft, which destroys it

**Claim.** Before casting you can ask your device to open a sealed draft and show that it matches your choices.

On the review screen, choose **Check and discard draft**. The app opens that draft on your device, compares it with your marks and throws it away. To cast you review again and the device prepares a fresh encryption. This is a **draft check**. It works like a spot inspection: a draft that has been opened is never sent, and the device does not know in advance which draft you will inspect.

**What you can check yourself.** Use the **Test that this device recorded my choices** section on the review screen of the voter site. [Run a complete rehearsal](remote-box.md#run-a-complete-rehearsal) starts one on your computer. The [practice desk](../ui/README.md) offers the same check under **How can I check the encryption?** A draft that fails the check stops the flow with a warning. The idea comes from [Benaloh's voter-initiated auditing](../references/protocols/casting-assurance-2007.pdf).

**What it relies on.** The check runs in the same app on the same phone. It can catch a fault. It cannot catch software that lies about the result. The [design notes](remote-design.md#first-at-home-prototype-to-study) discuss independent checking as an option.

**On screen:** Two sealed envelopes. The voter taps one. It opens, matches the marks, then dissolves. A new sealed envelope takes its place.

### 5. An independent archive holds a copy before you get a receipt

**Claim.** In the hosted design, the service may confirm your ballot only after a separately run archive has an exact copy.

Your phone saves the signed, encrypted ballot before sending it. The **intake** service checks the signature, the voter list, the proof and the deadline, then reserves a position. Until the independent **archive** confirms it has read back the same bytes, you see **Receipt pending**. If the connection drops, retrying sends the identical ballot and returns the original receipt. It never becomes a second vote. This resembles a clerk who will not stamp your proof of posting until a second office has logged the same item.

**What you can check yourself.** The [recovery guide](recovery.md) describes the order of operations. `make hosted-test` exercises a lost confirmation, an interrupted upload and a retry against local PostgreSQL. The local `make dev` rehearsal stores the ballot and receipt together in one database and has no separate archive.

**What it relies on.** The archive and the intake service must be run by separate parties and must enforce this order. A ballot still pending when a failure happens has no receipt and can be lost. Keep the saved copy on your phone and retry. The hosted path has been tested on local databases and simulated storage, not on real infrastructure.

**On screen:** The envelope travels to a counter. A copy slides through a wall to a second room. A light turns green there, and only then does a receipt print.

### 6. You get a signed receipt

**Claim.** The receipt proves the service accepted your encrypted ballot. It does not show how you voted.

The **receipt** names the election, a numbered position in the record, the acceptance time and a **tracker**, which is a fingerprint of your encrypted ballot. The intake service signs it. It contains no choices and nothing that could open the ballot. It is closer to a signed proof of posting than to a copy of the ballot.

**What you can check yourself.** Choose **Save receipt** after casting and open **Receipt details**. Compare with the sample [counted receipt](../examples/box-1/counted.json). The fields are listed as `ticket` in the [wire format](box-wire.md#framing).

**What it relies on.** A receipt proves acceptance, not counting. Whether that ballot counted is settled only by the final record in scene 11. The receipt shows that a voting key was used. Someone who can connect that key to you learns that you took part.

**On screen:** A slip prints with a position number and a signature. The voter turns it over. The back is blank: no choices.

### 7. You can replace your ballot, and the last one counts

**Claim.** Until voting closes you can cast again, and only your last accepted ballot is counted.

A replacement is a new encrypted ballot signed by the same voting key with the next **revision** number. The service accepts only the immediate next revision. Every verifier later works out for itself which revision was last for each key. You get a new receipt each time. Earlier receipts still prove acceptance and will read as superseded.

**What you can check yourself.** In `make dev`, vote Yes, then No, then close. You should see two receipts and one counted vote. The rule is proved for the executable definition in Lean as `Box.replaced` in [Recount.lean](../SafeVote/Box/Recount.lean) for one step and as `Box.effective_is_last` in [Record.lean](../SafeVote/Box/Record.lean) for a whole record.

**What it relies on.** Anyone holding a usable copy of your voting key can replace your ballot, so protect the backup file and passphrase. Replacements are visible in the public record. Someone who saw an earlier tracker can tell that the same key voted again. Hiding that link is [open design work](private-replacement.md).

**On screen:** A second envelope from the same phone lands on top of the first. The first turns grey and stays in the stack. A counter still reads one voter.

### 8. Three of four witnesses sign the close

**Claim.** After the deadline, independent witnesses replay the whole record and sign one final version of it.

Each **witness** reads every accepted ballot in order and computes a single digest that commits to the full history. Three of the four must sign the same digest. That is the **close**. Any two groups of three share at least two witnesses. If at most one witness is dishonest, two different closes cannot both collect three signatures, provided honest witnesses keep their sign-once state. It resembles several notaries who each read the full ledger and sign its last line.

**What you can check yourself.** Every verifier checks the witness signatures on the close. The [operator sequence](remote-box.md#separate-operators) shows the `witness` and `seal` steps. The [evidence tests](../tests/test_evidence.ts) build two conflicting closes and show that the checker reports them.

**What it relies on.** Witnesses must be independent and must keep their signing state safe from rollback. Three witnesses can still sign a record with a ballot left out. Your receipt is the evidence against that, which is why you should keep it.

**On screen:** Four figures each read the same long scroll. Three stamp the last line. The scroll rolls shut and is sealed.

### 9. Two of three guardians open only the totals

**Claim.** The count is decrypted as a sum. No individual ballot is opened to produce the result.

The counted encrypted ballots are combined, still sealed, into one encrypted total per option. The decryption key was never held in one place. Three **guardians** each hold a share and any two can produce what is needed to open the totals. Each contribution comes with a proof that it was computed correctly for exactly those totals. Picture every sealed envelope tipped into one locked box that needs two of three keyholders, and that yields only the sums.

**What you can check yourself.** The verifiers recompute the encrypted totals from the record and check both guardians' proofs against them. One [regression test](../tests/test_box.ts) produces a correct decryption of the wrong set of ballots, and both verifiers reject it. The decryption statement is in the [wire format](box-wire.md#hash-and-proof-statements).

**What it relies on.** Any two guardians working together could decrypt individual ballots. They must be independent of each other and of the people who know which key belongs to whom. In a very small group or a unanimous result, the totals themselves reveal choices. Guardian key handling in the rehearsal uses ordinary files and is not production custody.

**On screen:** Envelopes merge into one glowing block. Two of three keyholders turn their keys. Numbers rise from the block. The envelopes never open.

### 10. Anyone can recount with two independent verifiers

**Claim.** With the election code and the **public record**, anyone can repeat the count on their own machine.

The record is one file. It holds the election definition, the voter list of public keys, every accepted encrypted ballot with its receipt data, the witnesses' close and the guardians' proofs. A verifier checks every signature and proof, works out which ballots were last, recombines them and confirms the published totals. SafeVote has two verifiers written in different languages, one in Lean 4 and one in TypeScript. The standard rehearsal (`make dev`) reports success only when they agree. In the experimental `make wasm-dev` rehearsal, the browser and service run the same Lean rules. Agreement there checks the two builds, which could share a mistake in those rules.

**What you can check yourself.** Run `make verify` to **recount** the [sample record](../examples/box-1/record.ndjson) with Lean. Run `make web`, open `build/web/remote/offline.html` and choose **Check a receipt** to recount in the browser with no network. In `make dev`, the last screen also shows both verifiers rejecting a copy of the result with a changed total.

**What it relies on.** You need the authentic election code and a verifier you obtained independently. The TypeScript verifier shares low-level code with the voter client, and both verifiers come from this project. An independent implementation and a security review are still outstanding. A correct recount shows the totals follow from the record. It does not show the voter list was right or that each device recorded what its voter intended.

**On screen:** The sealed scroll is copied to two different machines. Both run and print the same totals. A third copy with one number changed turns red on both.

### 11. You check your own receipt against the final record

**Claim.** After the close, your receipt tells you what happened to your ballot.

Give a verifier your receipt along with the record. It answers one of four ways. **Counted** means your ballot is in the totals. **Superseded** means a later ballot from the same key counted instead. The other two answers mean the record contradicts your signed receipt: your position is missing from the closed record, or a different ballot sits in your position.

**What you can check yourself.** `make verify` checks two sample receipts and prints `superseded` then `counted`. On the voter site choose **Check a receipt**. The four answers are defined in the [wire format](box-wire.md#interfaces-and-claims).

**What it relies on.** The check is only as good as the election code and the device or verifier that runs it. A **superseded** answer shows the key was used again. It does not show who used it. If you did not replace your ballot, report it.

**On screen:** The voter holds the slip against the public scroll. A line lights up at the slip's position and a tick appears: counted.

### 12. When something goes wrong, the evidence is signed

**Claim.** A dispute starts from signed records that an independent reviewer can check offline, without learning how you voted.

A receipt and a close are both signed statements. If they contradict each other, that contradiction can be shown to a reviewer who trusts neither side. The offline checker compares a receipt with one or two copies of the record and reports the finding without printing choices, trackers or filenames. It is similar to holding a stamped proof of posting when the register has no matching entry.

**What you can check yourself.** Follow [Check a disputed receipt offline](disputes.md) with the bundled samples. `node tests/test_evidence.ts` demonstrates an omitted receipt, a conflicting position and two conflicting closes.

**What it relies on.** The tool detects inconsistency. It cannot decide which record should prevail, change a count or identify who was at fault. No automatic remedy exists. A real election would need a confidential, independently run channel for receiving disputes and a decision process, neither of which this project provides. If you never received a signed receipt, a screenshot or a timeout is not signed evidence.

**On screen:** A slip and a scroll disagree. Both go under a reviewer's lamp, which shows the two signatures side by side. The choices stay hidden throughout.

## Compared with a ballot in the mail

Mail-in voting is the technical baseline this design is measured against. Practices differ between jurisdictions, so the left column lists general weaknesses of returning a paper ballot by post. The comparison draws on the [CISA mail-in voting risk assessment](https://www.cisa.gov/sites/default/files/publications/cisa-mail-in-voting-infrastructure-risk-assessment_508.pdf) and the work on [end-to-end verifiability](../references/protocols/e2e-verifiability.pdf) cited in the [master plan](../MASTER_PLAN.md#remote-internet-casting). A [longer list of weaknesses](mail-in.md) names the part of the design aimed at each.

| Weakness of a mailed ballot | What this design does about it | What remains |
| --- | --- | --- |
| **Lost or late in transit.** The voter may not learn in time that the envelope did not arrive. | The voter sees acceptance or failure while still at the phone. A signed receipt arrives once an independent archive has a copy (scene 5). A retry cannot become a second vote. | A service outage near the deadline, or a failure before the archive has the copy. A ballot still being checked at the cutoff can miss it. |
| **No confirmation that it was counted as cast.** Tracking, where offered, reports that an envelope arrived or was accepted. | The receipt is checked against the final record and answers counted or superseded (scene 11). A draft check tests the encryption against the voter's choices (scene 4). | Both checks run on the voter's device, which must be trustworthy. |
| **Signature-match rejection.** A handwriting comparison can reject a genuine ballot, sometimes after the voter can no longer fix it. | Eligibility is settled at enrollment, before voting. Each ballot carries a cryptographic signature from the enrolled voting key that anyone can verify (scenes 2 and 10). A rejected submission fails at once, while the voter can still act. | The issuer can misidentify a person. A voter who loses the key and its backup after the list is locked cannot vote through this channel. |
| **Interception and third-party handling.** The envelope passes through other hands before and after it is marked. | The ballot is encrypted and signed on the voter's device (scene 3). The receiving service cannot read it. Altering it breaks the signature. A substituted ballot contradicts the voter's receipt. | Anyone with the voter's key file and passphrase can vote or replace. A compromised device sees the choices. Pressure from someone in the room is not prevented. |
| **No way to correct after sending.** | The voter can replace the ballot until the close, and the last one counts (scene 7). | Replacements are publicly linkable to the same key. Nothing can be changed after the close. |
| **Limited public auditability of the count.** Observers depend on access to the physical process. | The complete record is one file. Anyone with the election code can recount it with two verifiers (scene 10). | The record exposes when each pseudonymous key voted and revoted. A recount cannot show that the voter list was right. |

### What this design does not solve

- **A compromised device.** The phone and the voting software see the choices. Malicious software could alter or leak them, and a faulty release could affect many voters at once. Mailed paper ballots do not share that failure mode.
- **Coercion and vote selling.** A voter can be watched or pressured at home, as with a mailed ballot. Replacement helps only if the voter gets a private moment before the close, and the replacement is visible in the record.
- **Authentic distribution of the election code.** Everything a verifier concludes is relative to the code. Getting the right code to every voter and auditor is an operational problem outside the software.
- **Key loss and theft.** After the list is locked there is no reviewed way to revoke or reissue a voting key.
- **Who is on the list.** No proof establishes that the issuer enrolled exactly the eligible people, once each.
- **Guardian collusion.** Two of the three guardians could decrypt individual ballots.
- **No paper record.** There is no voter-verifiable paper ballot to audit by hand.
- **Independent review and scale.** The protocol has had no independent security review and no measurement at election scale.

Published assessments of electronic ballot return stress several of these risks, including the [US interagency risk assessment](https://www.ic3.gov/CSA/2024/240214.pdf). Whether any jurisdiction adopts or authorizes a remote channel is a decision for election authorities and is out of scope here.

## Where to go next

| If you want to | Read |
| --- | --- |
| Run the journey yourself | [README: Try it locally](../README.md#try-it-locally) |
| Look up a term | [Glossary](glossary.md) |
| See exactly what is proved, tested or assumed | [Assurance notes](assurance.md) |
| Read the protocol and the operator steps | [Remote ballot box](remote-box.md) · [Wire format](box-wire.md) |
| Understand the design choices | [Design rationale](remote-design.md) · [Peer comparison](protocol-review.md) |
| See open risks and engineering gates | [Technical readiness](technical-readiness.md) · [Master plan](../MASTER_PLAN.md) |
