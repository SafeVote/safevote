// English source catalogue for the practice desk (ui/web/desk.tsx). Keys are
// stable identifiers. `error.<code>` is shown for the code a check or the desk
// reports, and `error.<screen>.<code>` is that code’s wording on one screen.
// The words follow docs/glossary.md and the voter site (voter.ts).
export const en = {
  "title.page": "{title} · SafeVote practice desk",
  "brand.name": "SafeVote",
  "brand.badge": "Practice only",
  "skip.main": "Skip to main content",
  "nav.label": "Practice desk",
  "nav.ballot": "Ballot",
  "nav.receipt": "Receipt",
  "nav.result": "Result",
  "footer.note": "This practice election has no official effect. Everything stays on this device.",

  "step.mark": "Step 1 of 3 · Mark your ballot",
  "step.review": "Step 2 of 3 · Review",
  "step.receipt": "Step 3 of 3 · Receipt",

  // One title for each kind of problem, so a person can tell them apart.
  "problem.file.title": "We can’t use this file",
  "problem.file.fallback":
    "This file is damaged or incomplete. Get a fresh copy and choose it again.",
  "problem.code.title": "Check the election code",
  "problem.ended.title": "This practice election has ended",
  "problem.again.title": "Try that step again",
  "problem.check.title": "The check found a problem",
  "problem.check.advice":
    "Keep the original files. Contact the election organizer to report this problem.",
  "problem.draft.title": "The draft failed its check",
  "problem.save.title": "The file was not saved",
  "problem.save.fallback": "Save it again and choose another place for the file.",
  "problem.device.title": "This device could not finish the step",

  "error.fallback":
    "Try again. If it keeps happening, use a current browser or get a fresh copy of the practice desk.",
  "error.missing-choice": "Choose one option to continue.",

  // The file is not what the person thinks it is.
  "error.oversize": "That file is too big to be a SafeVote file.",
  "error.unreadable": "This device could not read the file. Choose it again.",
  "error.wrong-evidence": "This is not a SafeVote file.",
  "error.receipt.wrong-evidence":
    "This is not a SafeVote receipt. Choose the receipt file you saved after voting.",
  "error.result.wrong-evidence":
    "This is not a SafeVote result. Choose the result file published after the count.",
  "error.voter-receipt":
    "This receipt comes from the SafeVote voting site. Open that site and choose Check a receipt.",
  "error.is-result": "This is a result file. Open it on the Result screen.",
  "error.is-receipt": "This is a receipt file. Open it on the Receipt screen.",
  "error.is-record":
    "This is an election record. Open your receipt first, then add the election record to it.",
  "error.wrong-history":
    "This is not an election record. Choose the election record saved after the count.",
  "error.history.election-pin-mismatch":
    "This election record belongs to a different election than the receipt.",
  "error.history.close-required":
    "This copy of the record is not final. Choose the election record saved after the count.",

  // The election code.
  "error.invalid-pin": "Enter the full 64-character election code from your notice.",
  "error.code-mismatch":
    "This code does not match the file. Check the code in your original notice. If it still differs, the file belongs to a different election.",

  // The practice election cannot take that step now.
  "error.practice-closed":
    "Voting is closed on this device. Start a new practice election to cast again.",
  "error.prepare-again":
    "The draft is no longer on this device. Review your ballot again to prepare a fresh one.",
  "error.operation-in-progress":
    "Your device is still finishing the last step. Wait a moment, then try again.",
  "error.no-practice-receipt":
    "There is no practice receipt on this device. Cast a practice ballot first.",
  "error.practice-missing":
    "There is no practice election on this device. Mark a practice ballot first.",

  // The check ran and the file failed it.
  "error.election-pin-mismatch":
    "This file does not match its election code. It was changed, or it belongs to a different election.",
  "error.checkpoint-quorum": "The record does not carry valid signatures from three witnesses.",
  "error.result-quorum": "The result does not carry valid signatures from three witnesses.",
  "error.invalid-intake-receipt": "The signature on this receipt is not valid for this election.",
  "error.inclusion-proof-needed":
    "The receipt is signed, but this file lacks the part that places the ballot in the record. Add the election record, or get a complete copy of the receipt.",
  "error.invalid-inclusion-proof":
    "The receipt does not lead to the signed record in this file. Try another copy of the record.",
  "error.invalid-tally-decryption":
    "The proof for the totals failed. These totals cannot be confirmed.",
  "error.invalid-turnout":
    "The totals do not fit the signed record. These totals cannot be confirmed.",
  "error.close-required":
    "This result is not signed against a closed record. These totals cannot be confirmed.",
  "error.inconsistent-history": "The election record does not match what the witnesses signed.",
  "error.opening-mismatch":
    "The draft did not match your choice. It was discarded and nothing was cast. Get a fresh copy of the practice desk before you try again.",

  "progress.setup": "Step 1 of 2. Setting up a practice election on this device…",
  "progress.prepare.second": "Step 2 of 2. Sealing your choice on this device…",
  "progress.prepare": "Sealing your choice on this device…",
  "progress.challenge": "Checking your draft…",
  "progress.cast": "Step 1 of 2. Recording your ballot…",
  "progress.cast.check": "Step 2 of 2. Checking your receipt…",
  "progress.checkReceipt": "Checking your receipt…",
  "progress.readEvidence": "Reading the file…",
  "progress.checkFile": "Checking the file on this device…",
  "progress.checkFingerprint": "Checking the election code…",
  "progress.checkEvidence": "Checking the example on this device…",
  "progress.saveReceipt": "Preparing your receipt file…",
  "progress.checkAgainstClose": "Checking your receipt against the election record…",
  "progress.close": "Step 1 of 2. Closing the practice election and counting…",
  "progress.close.check": "Step 2 of 2. Checking the result…",
  "progress.saveHistory": "Preparing the election record…",
  "progress.checkClosed": "Checking the result…",

  "ballot.election": "Reading Room Association",
  "ballot.question": "Open the reading room on Sundays?",
  "ballot.yes": "Yes",
  "ballot.no": "No",
  "mark.description":
    "This election is made up for practice. Nothing leaves this device. Choose one option, then review it before you cast.",
  "mark.challenged.title": "The draft matched your choice",
  "mark.challenged.body": "It was discarded. Review again to prepare a fresh ballot.",
  "mark.challenged.announce":
    "The draft matched your choice and was discarded. Review again to prepare a fresh ballot.",
  "mark.review": "Review ballot",
  "mark.replaces":
    "You have already cast a ballot in this practice election. Casting another replaces it.",
  "review.title": "Review your choice",
  "review.edit": "Edit",
  "review.stillHere": "Your ballot is still a draft on this device. Cast it to record your choice.",
  "review.replaces":
    "Casting this ballot replaces your earlier ballot. Only the latest accepted ballot counts.",
  "review.cast": "Cast ballot",
  "review.castReplacement": "Cast replacement",
  "review.challenge.summary": "How can I check the encryption?",
  "review.challenge.body":
    "You can open this draft on your device to check it against your choice. The draft will be discarded. You’ll need to review a fresh one to cast.",
  "review.challenge.action": "Check and discard draft",
  "closed.title": "This practice election has ended",
  "closed.description":
    "Voting is closed on this device. You can still check your receipt and the result.",
  "closed.view": "See the result",
  "closed.restart": "Start a new practice election",
  "restart.title": "Start a new practice election?",
  "restart.body":
    "This clears the current practice election from this device. Files you have saved stay where you saved them.",
  "restart.unsaved":
    "You have not saved your receipt. It cannot be shown again after you start over.",
  "restart.confirm": "Start over",
  "restart.cancel": "Keep this election",
  "issued.title": "Check your receipt again",
  "issued.description":
    "Your ballot was recorded and its signed receipt is on this device. The check of the receipt did not finish.",
  "issued.action": "Check my receipt",

  "trust.title": "Enter the election code",
  "trust.body":
    "This device has not seen the election this file names. Enter the election code from your election notice. Take it from the notice, never from the file you are checking.",
  "trust.label": "Election code",
  "trust.hint": "64 letters and numbers. Spaces and dashes are fine.",
  "trust.count": "{count} of 64 characters entered",
  "trust.verify": "Check this file",
  "trust.cancel": "Cancel",
  "trust.help.summary": "Where do I find my code?",
  "trust.help.body":
    "The code is printed on your election notice. A practice election shows its code under Election details. Copy it before you close or reload the page.",

  "evidence.import.receipt": "Choose a receipt file",
  "evidence.import.result": "Choose a result file",
  "evidence.example.receipt": "Try the example receipt",
  "evidence.example.result": "Try the example result",
  "evidence.current": "Show my practice receipt",
  "evidence.other.receipt": "Check another receipt",
  "evidence.other.result": "Check another result",

  "saved.web": "Your browser is saving {file}. Look for it in your downloads.",
  "saved.native": "Your device asks where to keep {file}. If you cancel, you can save it again.",

  "receipt.title": "Check a receipt",
  "receipt.description":
    "Your device checks a signed receipt against the election record. Your files stay on this device. A receipt never shows how you voted.",
  "receipt.received.title": "Ballot received",
  "receipt.received.description":
    "Save your signed receipt. It confirms that this practice election accepted your ballot. Check it again after the count.",
  "receipt.in-snapshot.title": "Your ballot is in the record",
  "receipt.in-snapshot.description":
    "The receipt is signed and its ballot is in the election record. The record was still open when this receipt was saved. After the count, add the election record to check again.",
  "receipt.in-close.title": "Your ballot is in the final record",
  "receipt.in-close.description":
    "The witnesses’ closing record includes the ballot on this receipt. Only each voter’s latest ballot is counted.",
  "receipt.awaiting-publication.title": "Your ballot is not in this copy of the record yet",
  "receipt.awaiting-publication.description":
    "The receipt is signed. This copy of the record ends before your ballot. Keep the receipt and check again with a newer copy.",
  "receipt.outside-close.title": "Your receipt is missing from the count",
  "receipt.outside-close.description":
    "The election accepted this ballot, but the final record ends before it appears.",
  "receipt.slot-conflict.title": "Your receipt conflicts with the count",
  "receipt.slot-conflict.description":
    "A different ballot appears in the place on your signed receipt.",
  "receipt.dispute":
    "Keep this receipt and the election record. Contact the election organizer to report this problem.",
  "receipt.position": "Ballot number {number} in the record.",
  "receipt.save": "Save receipt",
  "receipt.saveAgain": "Save receipt again",
  "receipt.unsaved":
    "This receipt stays here only until you close or reload this page. Save it to keep it.",
  "receipt.code.help":
    "To check a saved receipt later you also need the election code. A real election prints it on your notice. For this practice election, copy it now.",
  "receipt.code.copy": "Copy election code",
  "receipt.code.copied": "Election code copied.",
  "receipt.code.manual":
    "This device did not allow copying. The code is shown under Election details. Select it there and copy it.",
  "receipt.addHistory": "Add the election record",
  "receipt.addHistory.help":
    "After the count, add the election record to see whether this ballot is in the final record.",
  "receipt.checkClose": "Check against the final record",
  "receipt.next": "Next, close the practice election to see the count.",
  "receipt.next.action": "Go to the result",

  "result.title": "Check the result",
  "result.description":
    "Your device checks the witnesses’ signatures and the proof behind the totals. Your files stay on this device.",
  "result.none": "To see a result of your own, cast a practice ballot first.",
  "result.count": "The totals checked out",
  "result.table.caption": "Totals",
  "result.table.choice": "Choice",
  "result.table.votes": "Votes",
  "result.turnout": { one: "{count} ballot counted.", other: "{count} ballots counted." },
  "result.witnessed":
    "The witnesses signed that only each voter’s latest ballot is in these totals.",
  "result.simulated": "In this practice election, your device played every witness.",
  "result.checked.summary": "What was checked?",
  "result.checked.help":
    "Your device checked the witnesses’ signatures on the closing record and on the result, and the proof that the totals were read correctly from the encrypted ballots. It relies on the witnesses for which ballot from each voter was the latest.",
  "result.finish.title": "Close this practice election",
  "result.finish.body":
    "Closing ends voting on this device. Your device then counts the ballots and checks the result.",
  "result.finish.action": "Close and count",
  "result.saveHistory": "Save election record",
  "result.saveHistoryAgain": "Save election record again",
  "result.saveHistory.help":
    "The election record lets you check a saved receipt against the final record later.",
  "result.checkPractice": "Show my practice result",
  "result.next.action": "Check my receipt against the final record",

  "details.label": "Election details",
  "details.title": "Election details",
  "details.election": "Election",
  "details.pending": "Not confirmed yet",
  "details.practice": "Practice election on this device",
  "details.example": "Example election",
  "details.yourPractice": "Your practice election on this device",
  "details.imported": "Election from your file",
  "details.where": "Where it is checked",
  "details.where.value": "On this device. Nothing is sent.",
  "details.fingerprint": "Election code",
} as const;
