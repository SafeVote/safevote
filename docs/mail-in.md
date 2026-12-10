# What SafeVote does about the weaknesses of a mailed ballot

A ballot returned by mail is the baseline SafeVote is measured against. This page lists weaknesses of a paper ballot in the post and names the part of SafeVote's design that is aimed at each one.

Practices differ between jurisdictions, so the first column lists general weaknesses. It draws on the [CISA mail-in voting risk assessment](https://www.cisa.gov/sites/default/files/publications/cisa-mail-in-voting-infrastructure-risk-assessment_508.pdf). The last column says whether that part of the design runs in today's rehearsal or is planned, and where to look. What the design leaves open is listed in [how it works](how-it-works.md#what-this-design-does-not-solve) and in the [open work](open-work.md).

## The paper can be used by whoever holds it

| Weakness of a mailed ballot | What the design does about it | State |
| --- | --- | --- |
| **A ballot sent to the wrong place.** A paper ballot mailed to an old or empty address, or taken from a mailbox, can be marked and returned by whoever has it. | Nothing that can be voted is sent out. A ballot counts only when it is signed by a voting key on the locked voter list, and each key is made on its voter's own device during enrollment. | The local rehearsal uses temporary test devices. [Voting key design](how-it-works.md#2-your-voting-key-is-made-on-your-device) |
| **Collection in bulk.** Someone who gathers envelopes from many voters can hold them back, open them or change them. | There is no envelope to gather. Casting takes the voter's own key, and the ballot is sealed and signed before it leaves the device. The service that receives it cannot read it, and a change breaks the signature. | Runs in the rehearsal. [Your device seals the ballot](how-it-works.md#3-your-device-seals-the-ballot-and-proves-it-is-valid) |
| **Ballots in other people's names.** A signature on an envelope is forged by hand and judged by eye. | One ballot counts for each voting key. A key gets on the list only through an enrollment that the issuer approves and an independent reviewer signs. The locked list is part of the public record, so every key that could vote can be counted and questioned. | The legacy registrar tests cover signed rosters. [Format 2 still needs independent eligibility checks](organizer.md#voter-lists-and-invitations). |

## The voter cannot follow the ballot

| Weakness of a mailed ballot | What the design does about it | State |
| --- | --- | --- |
| **Lost or late in transit.** The voter may not learn in time that the envelope did not arrive. | The voter sees acceptance or failure while still at the phone, and gets a signed receipt once an independent archive holds a copy. A retry cannot become a second vote. | Runs in the rehearsal. [An independent archive holds a copy](how-it-works.md#5-an-independent-archive-holds-a-copy-before-you-get-a-receipt) |
| **Arrived is not counted.** Tracking, where offered, reports that an envelope arrived or was accepted. | After the close the voter checks the receipt against the public record, which answers whether the ballot was counted. Before casting, a draft check tests that the device sealed the voter's own choices. | Runs in the rehearsal. [You check your own receipt](how-it-works.md#11-you-check-your-own-receipt-against-the-final-record) |
| **Rejected on a handwriting match.** A comparison of handwriting can reject a genuine ballot, sometimes after the voter can no longer fix it. | Eligibility is settled at enrollment, before voting. The signature on a ballot is checked by a computer, the same way for every voter, and a refusal shows at once, while the voter can still act. | Runs in the rehearsal. [Anyone can recount](how-it-works.md#10-anyone-can-recount-the-election-offline) |

## The count is hard to check

| Weakness of a mailed ballot | What the design does about it | State |
| --- | --- | --- |
| **The count is watched, not rechecked.** Observers depend on access to the rooms where envelopes are opened and ballots are counted. | The whole election is one public file. Anyone with the election code can recount it with the Lean verifier on a computer or in the browser, and a changed total is refused. The counting rules are proven in Lean 4. | Runs in the rehearsal. [Proofs and limits](assurance.md) |
| **Counting can run for days.** Envelopes are opened, matched and tallied after the polls close. | There is nothing to open by hand. The sealed ballots are added up while still sealed, two of three guardians open only the totals, and a computer checks the whole record. | Runs in the rehearsal. Speed on a large record is not measured yet. [Benchmark](benchmark.md) |
| **A suspicious batch is hard to find and hard to set apart.** Once envelopes are opened, a ballot cannot be traced back to how it arrived. | Every accepted ballot stays sealed and tied to one enrolled key in the record, so a disputed group of ballots can be named exactly without opening any of them. Because the choices are sealed, the intake can also keep how each ballot arrived, such as the network address, the time and the device, without learning a vote. Auditors can then look for many ballots that arrived the same way. | The tie to a key runs in the rehearsal. The record of arrivals is planned. [Open work](open-work.md#intake-and-services) |
