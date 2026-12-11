# SafeVote in short

**How can you vote from home and still know that your vote counted?**

SafeVote is open-source software for voting from home. This page gives the idea in five steps, then answers the questions people ask first. You need no background in cryptography. To follow one voter through a sample election, read [how it works](how-it-works.md).

## The idea in five steps

1. **Your ballot is sealed before it leaves your phone.** Your phone encrypts your choices, and you sign the sealed ballot with your own voting key. The signature shows that the ballot comes from an enrolled voter. A ballot that is changed on the way fails the signature check.

2. **Every ballot proves that it is valid.** A short mathematical proof travels with the ballot. Anyone can check that the ballot holds at most one answer to each question, and the proof shows nothing about the answer. A proof that shows a statement is true and reveals nothing else is called a **zero-knowledge proof**.

3. **Ballots are counted without being opened.** The encryption has a useful property: sealed ballots can be added together, and the result is a sealed total. Picture sealed envelopes dropped into a locked box that can only report sums. This is called **homomorphic encryption**. The key that opens the totals is split among several key holders, called guardians, so that no one of them can open anything alone. They open only the totals, and each one attaches a proof that its part was done correctly.

4. **Anyone can recount the election.** The election keeps one ordered record of the sealed ballots it receives. Independent witnesses sign that record as it grows, so dropping or changing a ballot later would contradict what they signed. Everything needed to recheck the count ends up in one signed public file: the rules, the sealed ballots and the proofs. Anyone can download it and recount on their own computer, even offline.

5. **You can see that your ballot counted.** Your receipt holds a tracking code and nothing about your choice. When the results come in, you look up the code in the public file and see whether your ballot counted.

The software can be checked too. The code that seals a ballot and the code that recounts an election are written in Lean 4, a language in which programs come with mathematical proofs. The proofs state [what an accepted record tells you about the count](assurance.md), and a machine rechecks them on every change. All of the code is open source.

## Questions people ask first

**Do I have to trust the election office to count correctly?** No. The count can be redone by anyone from the public file, and a wrong total fails the check. The election office still decides who may vote. No recount can show that the voter list was right.

**Who can read my ballot?** In a real election the key that opens ballots is split among independent guardians. Opening anything takes several of them together, and their task is to open only the totals. Your own phone sees your choices, so it has to be trustworthy. The demo uses public test keys, so anyone can read its sample ballots.

**How do I know my phone sealed the answer I picked?** Today the voter page shows your answer for review before it seals the ballot. The design adds a check to run before casting: the phone opens a sealed draft, you compare it with your choice, and the draft is thrown away. An election can also declare a check on the ballot you cast, which shows you your choice and leaves you nothing you could show to anyone else. Both checks are in the draft specification and not built. [How a voter checks the sealed ballot](spec/11-cast-as-intended.md)

**Can I prove to someone else how I voted?** No, and that is on purpose. If you could, someone could pay for your vote or demand it. Your receipt holds no choice.

**Does it use a blockchain?** No. Witnesses sign the record, and people compare independent copies. Every proof is checked outright, so there is no waiting period in which someone has to raise an objection. A fingerprint of the final result could later be [published elsewhere as extra evidence](publication-evidence.md). The design does not need it.

**Does it need special hardware?** No. Checking the count is plain mathematics on an ordinary computer. Nothing in that check depends on a secure chip, so tampering with a chip cannot make a wrong total pass. Your phone may keep your voting key in its secure storage. That protects the key.

**What would a quantum computer change?**

- **It could not fake a count.** The proofs of a correct total do not depend on the mathematics a quantum computer breaks.
- **It could not forge a ballot.** Every signature combines two different kinds of mathematics, and a forger has to break both.
- **It could open old sealed ballots.** This is the open gap. The sealed ballots are public, and someone who keeps a copy could open them once the encryption is broken. They would learn how each voting credential voted. Naming the person behind a credential still needs the election office's private list. Closing this gap is [open work](open-work.md#long-term-secrecy-of-the-ballot).

**What do I still have to trust?** Your device, the election office's list of voters, and enough of the guardians for the secrecy of your ballot. You also need a copy of the election's codes from a source you trust. [What still depends on trust](how-it-works.md#what-this-design-does-not-solve)

**How does it compare with a ballot in the mail?** With mail tracking you can follow an envelope to the election office. SafeVote lets you follow your ballot through the count. [What you can check after sending your ballot](mail-in.md)

**Can I use it in a real election today?** No. SafeVote is research software in a developer preview. The demo runs one Yes/No question on one computer, with made-up voters and public test keys. [What remains](open-work.md)

## If you know the field

| Part | What SafeVote uses |
| --- | --- |
| Encryption | ElGamal with the choice in the exponent. The running software uses a group of integers. A suite on the curve P-384 is specified. [Ciphertexts](spec/06-ballot.md#63-ciphertexts) |
| Ballot proofs | Disjunctive Chaum–Pedersen proofs, made non-interactive with a hash. No trusted setup and no proving circuit. [Selection proof](spec/06-ballot.md#64-selection-proof-0-to-b-on-every-column) |
| Opening the totals | k of n guardians, set by each election. Every share comes with a Chaum–Pedersen proof. [The sum path](spec/10-tally.md#101-the-sum-path-in-full) |
| The record | A Merkle log. Witnesses cosign its checkpoints. [The log](spec/07-log.md) |
| Signatures | Hybrid: ML-DSA-65 together with ECDSA on P-384. [Signatures](spec/05-roll-credentials.md#52-signatures) |
| Verifier | One Lean 4 core, compiled to native code and to WebAssembly for the browser. [One Lean core](shared-core.md) |
| Not used | Trusted execution environments, blockchains and rollups, fully homomorphic encryption. Counting needs only addition. |
| Specified, not running | A second way to count that shuffles the ballots and then opens them, with a proof of each shuffle. [The open path](spec/10-tally.md#102-the-open-path) |

| Property | Rests on | Does not rest on |
| --- | --- | --- |
| The totals are the sum of the counted ballots | The proofs in the record and the hash function. [The argument](spec/13-trust.md#132-what-the-proof-checks-establish-without-number-theoretic-assumptions) | The guardians, the servers, any hardware, or a hard problem in the group |
| A ballot came from an enrolled credential | The hybrid signature and the voter list | Either kind of signature alone |
| Everyone checks the same record | A quorum of witnesses, and independent copies that people compare | The service that received the ballots |
| Nobody learns a voter's choice | The encryption, fewer than k guardians working together, and the voter's device | The count being checkable, which needs no secret |

The threat model names two attackers. One can break today's common key sizes. For the other, discrete logarithms and factoring are easy at every size. [What each property rests on against each](spec/13-trust.md)
