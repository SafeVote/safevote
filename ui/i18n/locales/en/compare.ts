export const en = {
  language: "Language",
  languageName: "English",
  pageTitle: "Compare election records · SafeVote",
  "brand.name": "SafeVote",
  "brand.badge": "Offline verifier",
  "intro.title": "Compare election records",
  "intro.body":
    "Check that two copies of an election have the same signed history, from voting through the final count. Both files stay on this device.",
  "intro.scope": "Format 2 · Developer preview",
  "election.title": "Election details",
  "election.help": "Get these details from a trusted source separate from the two records.",
  "election.original":
    "If the rules changed, use the original digest and election code with the amended record format (SVX1).",
  "election.format": "Record format",
  "election.mode": "Election mode",
  "election.choose": "Choose…",
  "election.test": "Test",
  "election.live": "Live",
  "election.pin": "Definition digest",
  "election.code": "Election code",
  "election.hint": "64 hexadecimal characters",
  "election.invalid": "Enter exactly 64 characters using 0–9 and a–f.",
  "window.enable": "Check witness signing times (optional)",
  "window.help":
    "Use a clock you trust. Enter all three values in whole seconds. The verifier checks when witnesses signed each final count. It does not read your clock for this check.",
  "window.now": "Reference time (POSIX seconds since 1 January 1970, 00:00 UTC)",
  "window.maxAge": "Seconds allowed before the reference time",
  "window.futureSkew": "Seconds allowed after the reference time",
  "window.invalid": "Enter a whole number from 0 to 9007199254740991 without leading zeros.",
  "window.prompt": "Complete the election details, both files and all three time fields.",
  "window.met": "Both copies meet your time window",
  "window.missed": "Your time window was not met",
  "window.success":
    "Enough witnesses signed each final count within the time you allowed. A newer record may still exist.",
  "window.failure":
    "The records match, but at least one copy has too few witness signatures within your time window. Check the reference time and ask for a recently signed copy.",
  "window.policy":
    "Reference time {now} POSIX seconds · Allowed seconds before {age} · Allowed seconds after {skew}",
  "window.enough": "Enough witnesses signed in time",
  "window.short": "Too few witnesses signed in time",
  "window.counts": "Required {needed} · In range {signed} · Too early {early} · Too late {late}",
  "delivery.enable": "Verify signed deliveries from two sources",
  "delivery.help":
    "Choose the request you kept before contacting the two sources. It fixes their expected keys, separate challenges and the time window. Get each signed delivery from its requested source, in the same order.",
  "delivery.request": "Your two-source request (SVR1)",
  "delivery.prompt":
    "Comparison is unavailable until you provide the election details, your retained request and both signed deliveries.",
  "delivery.success":
    "Both sources signed their requested records within your window, and each final checkpoint has enough witness signatures in time. A newer record may exist.",
  "delivery.failure":
    "The records match. At least one source delivery or final witness quorum falls outside your window. Ask for fresh evidence using a new request.",
  "delivery.timely": "Source signed within your window",
  "delivery.outside": "Source signed outside your window",
  "delivery.issued": "Delivery signed",
  "delivery.key": "Verified source key (SHA-256)",
  "result.source.policy":
    "The two-source request is invalid for this comparison. Choose your original request file and check the record format.",
  "result.source.signature":
    "A delivery did not verify for the requested source, challenge and election. Check the file order and election details.",
  "result.source.wire":
    "A file could not be read as a signed delivery. Choose the original delivery from each source.",
  "result.source.time": "A signed delivery has an invalid time.",
  "result.source.role":
    "These source keys do not satisfy the required separation from each other and the election authorities.",
  "delivery.oversize":
    "A signed delivery can contain up to 16 MiB of election data plus its signature header.",
  "source.title": "Public records",
  "source.help": "Choose one file from each source. Each file can be up to 16 MiB.",
  "source.left": "First copy",
  "source.right": "Second copy",
  "source.leftLabel": "First source (optional)",
  "source.rightLabel": "Second source (optional)",
  "source.placeholder": "Where did you get this copy?",
  "source.empty": "This file is empty. Choose another file.",
  "source.oversize": "This file exceeds 16 MiB. Choose a smaller record.",
  "source.local": "Selected on this device {time, timestamp}",
  "action.compare": "Compare records",
  "action.cancel": "Cancel",
  "action.reset": "Clear all",
  "status.editing": "Choose the election details and both files to begin.",
  "status.ready": "Ready to check both copies.",
  "status.checking": "Verifying signatures and recounting both records…",
  "status.cancelled": "Comparison cancelled. No result was saved.",
  "status.agreed": "Records match",
  "status.conflict": "Signed histories differ",
  "status.incomplete": "Could not compare",
  "result.agreed":
    "Both recounts passed. The signed entries match through the final count. Witnesses can sign the same record at different times.",
  "result.caution":
    "Matching copies can still be out of date or come from the same operator. Check where each copy came from.",
  "result.incomplete":
    "The check did not finish successfully. Check the election details and files, then try again.",
  "result.timeout": "The comparison timed out. Try again on a faster device.",
  "result.read": "A selected file could not be read. Select the files again.",
  "result.unavailable":
    "The verifier could not start or finish on this device. Try a browser with WebAssembly and worker support.",
  "result.invalid-response": "The verifier returned an unreadable result. Start a new check.",
  "result.reason": "Verifier code",
  "result.conflict":
    "Both records passed separately. Keep both copies and report the difference to the election administrator.",
  "conflict.definition": "The locked election definitions differ.",
  "conflict.voting": "The records differ by the close of voting.",
  "conflict.canvass": "The records agree through voting but differ by the end of ballot review.",
  "conflict.tally": "The signed count entries differ after ballot review.",
  "report.origin": "Log origin (hex)",
  "report.throughCanvass": "After ballot review",
  "report.final": "Final count",
  "report.entries": { one: "{count} entry", other: "{count} entries" },
  "report.intake": "Intake signed",
  "report.witness": "Witness {number} signed",
  "report.root": "Record root",
  "report.details": "Signer identifiers",
  "report.time": "{time, timestamp}",
  "report.seconds": "{seconds} POSIX seconds",
  "report.note":
    "Times come from the signers’ clocks. File names, source labels and local selection times are outside the signed record.",
} as const;
