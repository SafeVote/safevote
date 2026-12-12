export const en = {
  language: "Language",
  languageName: "English",
  pageTitle: "Check your receipt · SafeVote",
  unchecked: "Lean did not check these additional signature fingerprints.",
  brand: "SafeVote",
  badge: "Offline · Test only",
  title: "Did my ballot count?",
  lead: "Check your saved receipt against the final election record. The files stay on this device.",
  election: "Confirm the election",
  source:
    "Use the two codes you saved at setup or received from a trusted source. Keep them separate from the record you’re checking.",
  pin: "Definition pin",
  code: "Election code",
  hint: "Each code has 64 characters. Use lowercase letters a–f and digits 0–9.",
  files: "Choose your files",
  receipt: "Your receipt (.json)",
  record: "Final record (.svt, .svx, .svu)",
  help: "Choose the final record once. The checker verifies it again for each receipt.",
  check: "Check my receipt",
  reset: "Clear all",
  another: "Check another receipt",
  "next.pin": "Edit the definition pin",
  "next.code": "Edit the election code",
  "next.receipt": "Choose a receipt",
  "next.record": "Choose a final record",
  "next.check": "Try again",
  cancel: "Cancel check",
  checking: "Checking the signed record and tally…",
  cancelled: "Check cancelled. You can try again.",
  selected: "Selected for the listed contests",
  "selected-empty": "Selected, with no surviving contest parts",
  "body.selected":
    "The verified final record includes this ballot revision in the count for the contests listed below.",
  "body.selected-empty":
    "The canvass selected this revision, but amendments voided all of its contest parts. This ballot contributed to no contest.",
  includedContests: "Contest identifiers:",
  checkpoint: "Verified final checkpoint ({size, number} entries):",
  counted: "Your ballot counted",
  excluded: "Recorded, but not counted",
  missing: "Tracker not found",
  invalid: "Check both codes",
  invalidReceipt: "Check the receipt file",
  invalidRecord: "Record not verified",
  mismatch: "Receipt does not match",
  unavailable: "Could not complete the check",
  "body.counted":
    "The verified record includes this ballot in the count. Your receipt does not reveal your choice.",
  "body.excluded":
    "This ballot appears in the verified record but was left out of the count. If you voted again, check your later receipt.",
  "body.missing":
    "The record passed verification, but your tracker is missing. Keep your files and ask the organizer to investigate.",
  "body.mismatch":
    "The receipt’s codes or revision do not match. Check that you chose the right election and receipt.",
  "body.invalid": "Enter both 64-character codes before checking your receipt.",
  "body.invalidReceipt":
    "Choose the original JSON receipt saved from the rehearsal. It must be 4 KB or smaller.",
  "body.invalidRecord":
    "Choose the complete signed record. The size limit is 16 MiB for .svt and .svx files and 82 MiB for .svu files. Check the election codes and try again.",
  "body.unavailable":
    "The file reader or local verifier could not finish. Try again with the original files. No ballot status can be confirmed.",
  tracker: "Tracker",
  revision: "Ballot revision <strong>{revision, number}</strong>",
  reason: "Verifier response",
  limit:
    "This checks a synthetic format 2 record. It cannot tell you whether a newer record exists.",
} as const;
