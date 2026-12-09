// English source catalogue for the one-phone voting desk. Keys are stable identifiers.
export const en = {
  "title.page": "{title} · SafeVote",
  "nav.label": "Voting desk",
  "nav.ballot": "Ballot",
  "nav.receipt": "Receipt",
  "nav.result": "Result",

  "kicker.ballot": "Reading Room Association",
  "kicker.evidence": "Public election evidence",

  "error.title": "Verification incomplete",
  "error.fallback": "Keep the original evidence. Check the file and try again.",
  "error.election-pin-mismatch":
    "This file belongs to a different election. Check the fingerprint you obtained separately.",
  "error.inclusion-proof-needed":
    "A proof linking the receipt to the log is missing. Ask an independent archive for a complete copy.",
  "error.invalid-inclusion-proof":
    "The proof does not lead to the signed record. Keep the receipt and try another copy.",
  "error.invalid-intake-receipt":
    "The receipt signature could not be verified. Keep the original and request a new copy.",
  "error.checkpoint-quorum": "The record lacks three valid signatures from distinct witnesses.",
  "error.result-quorum": "The result lacks three valid signatures from distinct auditors.",
  "error.invalid-tally-decryption": "The proof failed. The totals in this file cannot be verified.",
  "error.wrong-evidence": "Choose a SafeVote public file for this screen.",
  "error.wrong-history": "Choose a SafeVote closing history for this election.",
  "error.close-required": "This history needs a signed closing record.",
  "error.inconsistent-history":
    "The history disagrees with the signed records. Keep both files for the election reviewer.",
  "error.oversize": "Choose an evidence file of at most 1 MiB.",
  "error.invalid-pin": "Enter the 64 hexadecimal characters supplied for this election.",
  "error.practice-closed":
    "This practice election has ended. Start a new practice election to cast again.",
  "error.prepare-again": "Prepare and review a new ballot before casting.",

  "receipt.in-snapshot.title": "Recorded in the open log",
  "receipt.in-snapshot.description":
    "The signature is valid and the receipt matches an entry. Check again after the election closes.",
  "receipt.in-close.title": "Recorded in the closed log",
  "receipt.in-close.description":
    "The entry matches your receipt in the final signed record. If you voted again, the count audit checks which ballot counted.",
  "receipt.awaiting-publication.title": "Awaiting publication",
  "receipt.awaiting-publication.description":
    "Your receipt is signed. This copy of the log ends before your entry. Keep the receipt and obtain a newer copy.",
  "receipt.outside-close.title": "Receipt extends beyond the close",
  "receipt.outside-close.description":
    "The signed closing record ends before the position on your receipt. Keep both records for the election reviewer.",
  "receipt.slot-conflict.title": "Two records disagree",
  "receipt.slot-conflict.description":
    "The signed receipt and the log identify different submissions at the same position. Keep both for the election reviewer.",

  "progress.prepare": "Preparing your encrypted ballot…",
  "progress.challenge": "Checking the private opening…",
  "progress.cast": "Recording your practice ballot…",
  "progress.checkReceipt": "Checking your receipt…",
  "progress.readEvidence": "Reading evidence on this device…",
  "progress.checkFingerprint": "Checking the fingerprint and evidence…",
  "progress.checkEvidence": "Checking public evidence…",
  "progress.saveReceipt": "Preparing your receipt file…",
  "progress.checkAgainstClose": "Checking this receipt against the close…",
  "progress.close": "Reconciling ballots and checking the count…",
  "progress.saveHistory": "Preparing the closing history…",
  "progress.checkClosed": "Checking the closed count…",

  "ballot.question": "Open the reading room on Sundays?",
  "ballot.yes": "Yes",
  "ballot.no": "No",
  "mark.title": "Your ballot",
  "mark.description": "Try a fictional vote on this device. Nothing is sent to an election office.",
  "mark.challenged.title": "Preparation checked and discarded",
  "mark.challenged.body":
    "The encrypted choice matched your selection. Prepare a fresh ballot to cast.",
  "mark.review": "Review selection",
  "mark.replaces": "Casting again replaces your earlier practice ballot.",
  "review.title": "Review your ballot",
  "review.description": "Check your selection before casting this practice ballot.",
  "review.cast": "Cast practice ballot",
  "review.change": "Change selection",
  "review.challenge.summary": "Check and discard this preparation",
  "review.challenge.body":
    "This opens the encryption to check your choice. You’ll need to prepare a new ballot to cast.",
  "review.challenge.action": "Check this preparation",
  "closed.title": "Practice voting closed",
  "closed.description":
    "Voting has ended on this device. Go to Result to finish or check the count.",
  "closed.view": "View result",
  "closed.restart": "New practice election",
  "issued.title": "Check your signed receipt",
  "issued.description": "Your device saved a signed receipt. Check it again to confirm your entry.",
  "issued.action": "Check my signed receipt",

  "trust.title": "Identify the election",
  "trust.body":
    "Use the fingerprint you obtained separately from the election organizer. Never copy it from the file you’re checking.",
  "trust.label": "Trusted election fingerprint",
  "trust.verify": "Verify this file",

  "evidence.import.receipt": "Import receipt",
  "evidence.import.result": "Import result",
  "evidence.import.label": "Import public evidence",
  "evidence.example.receipt": "Check example receipt",
  "evidence.example.result": "Check example result",
  "evidence.current": "Check my current receipt",

  "receipt.title": "Check a receipt",
  "receipt.description": "Find a signed entry in the election log without revealing the vote.",
  "receipt.position": "Log position {position} · Positions start at zero.",
  "receipt.saveFingerprint":
    "Save the election fingerprint separately to check this receipt after closing the app.",
  "receipt.save": "Save receipt",
  "receipt.replace": "Cast a replacement",
  "receipt.addHistory": "Add closing history",
  "receipt.checkClose": "Check against this close",

  "result.title": "Election result",
  "result.description":
    "Check the witnesses’ signatures and the proof that the encrypted total was read correctly.",
  "result.count": "Witnessed count",
  "result.turnout": {
    one: "{count} effective ballot. The audit witnesses attest that replacements were handled correctly.",
    other:
      "{count} effective ballots. The audit witnesses attest that replacements were handled correctly.",
  },
  "result.simulated": "Your device simulated all witnesses for this practice count.",
  "result.finish.title": "Finish your practice count",
  "result.finish.body": "Closing ends voting on this device and creates a result you can check.",
  "result.finish.action": "Close and check result",
  "result.saveHistory": "Save closing history",
  "result.checkPractice": "Check my practice result",

  "details.label": "Election details",
  "details.title": "Election details",
  "details.election": "Election",
  "details.pending": "Awaiting identification",
  "details.practice": "On-device practice",
  "details.example": "Bundled research example",
  "details.yourPractice": "Your on-device practice",
  "details.imported": "Imported binary election",
  "details.revote": "If you vote again",
  "details.revoteRule": "Your latest authorized ballot counts",
  "details.verifier": "Verifier",
  "details.verifier.web": "Local web verifier",
  "details.verifier.lean": "Local Lean 4 verifier",
  "details.fingerprint": "Election fingerprint",
} as const;
