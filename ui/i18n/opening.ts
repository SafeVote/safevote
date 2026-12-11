import { createI18n, type I18n } from "./index.ts";

const en = {
  brand: "SafeVote",
  badge: "Offline verifier",
  scope: "Format 2 · Developer preview",
  title: "Check opening evidence",
  lead: "See which guardians proved they held their key shares and how much of the election record was certified free of ballots.",
  election: "Election details",
  source: "Get the mode and both codes from a trusted source separate from the file.",
  mode: "Election mode",
  choose: "Choose a mode",
  test: "Test",
  live: "Live",
  pin: "Definition pin",
  code: "Election code",
  hint: "Each code has 64 characters using 0–9 and lowercase a–f.",
  file: "Opening record",
  help: "Choose the signed snapshot for this election. The file stays on this device.",
  record: "Opening evidence (.svo)",
  format: "One SVO1 file, up to 16 MiB.",
  guide: "What is a zero report?",
  meaning:
    "It confirms how many entries at the start of the record were checked and found to contain no ballots.",
  check: "Check evidence",
  reset: "Clear all",
  cancel: "Cancel check",
  checking: "Checking signatures and proofs…",
  cancelled: "Check cancelled. You can try again.",
  invalidMode: "Choose the election mode",
  "body.invalidMode": "Select Test or Live to match the election you expect.",
  invalid: "Check both codes",
  "body.invalid":
    "Enter the original definition pin and election code. Each needs 64 characters using 0–9 and lowercase a–f.",
  invalidRecord: "Check the opening file",
  "body.invalidRecord":
    "Choose a complete .svo file. It must be nonempty and no larger than 16 MiB.",
  refused: "Opening evidence could not be verified",
  "body.refused":
    "Check the mode and both codes against your trusted source. If they match, ask for a complete copy of the opening record.",
  unavailable: "The check could not finish",
  "body.unavailable":
    "Try again with the original file. If the problem continues, reopen the offline checker in a supported browser.",
  reason: "Verifier response",
  verified: "Signed snapshot verified",
  readiness: "Guardian readiness",
  guardians: "Guardian numbers",
  none: "None",
  threshold: "Guardians required",
  quorum: "Readiness quorum",
  met: "Met",
  short: "Not met",
  missing: "No verified guardian readiness proofs in this snapshot.",
  partial: "This snapshot has fewer verified readiness proofs than required.",
  reports: "Zero reports",
  absent: "No verified zero reports in this snapshot.",
  report: {
    one: "The report at position {position} confirms that the first entry contains no ballots.",
    other:
      "The report at position {position} confirms that the first {count} entries contain no ballots.",
  },
  empty: "The report at position {position} covers no entries.",
  numbering: "Log positions start at 0. Later entries may contain ballots.",
  size: "Entries in the snapshot",
  root: "Checkpoint root",
  scopeNote:
    "This check cannot tell you whether a newer snapshot exists or when the statements were made. It does not give permission to open voting.",
} as const;

// Select English explicitly so offline checks never consult site storage.
export const i18n: I18n<typeof en> = createI18n({ en }, { locale: "en" });
