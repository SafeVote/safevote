// English source catalogue for the guided developer rehearsal. Keys are stable identifiers.
export const en = {
  "intro.title": "See which vote counts.",
  "intro.lead":
    "Cast a ballot, replace it, then see how Lean and your browser check the result. Everything runs on this computer.",
  "link.title": "Open the private link",
  // {command} is the literal make target. Keep the <strong> span around it.
  "link.body":
    "Run <strong>{command}</strong> in the project folder and open the full link printed in the terminal. Each new rehearsal uses a fresh voting key.",

  "flow.label": "Rehearsal progress",
  "flow.setUp": "Set up",
  "flow.cast": "Cast",
  "flow.replace": "Replace",
  "flow.verify": "Verify",
  "flow.done": "✓",

  "error.request-failed":
    "The local service could not complete this step. Check the terminal and retry. Reopen its private link to start over.",
  "error.fallback":
    "This step could not be verified. Don’t rely on this result. Retry or reopen the private link to start over.",

  "progress.key": "Creating a temporary voting key in this browser…",
  "progress.election": "Preparing the election keys and checking the configuration with Lean…",
  "progress.encrypt": "Encrypting the choice and signing the return in your browser…",
  "progress.receipt": "Checking the proof in Lean and verifying the signed receipt…",
  "progress.close":
    "Closing the election, collecting witness signatures and checking the tally with Lean…",
  "progress.recount": "Recounting the same record and testing a changed copy in your browser…",

  "start.eyebrow": "Cedar County · Practice election",
  "start.title": "One voter, two receipts",
  "start.body":
    "You’ll vote on Sunday opening hours for a library. Try two different answers and check that only your last ballot counts.",
  "start.note":
    "Your browser creates a temporary voting key. No account, database setup or real voter information is needed.",
  "start.action": "Start rehearsal",

  "ballot.first": "First ballot",
  "ballot.replacement": "Replacement ballot",
  "ballot.first.body":
    "Your browser encrypts your selection before sending it to the local service.",
  "ballot.replacement.body":
    "The first ballot has a signed receipt. Choose again to replace it. The first receipt will still be verifiable.",
  "ballot.legend": "Choose one option",
  "ballot.retry": "Retry same ballot",
  "ballot.cast": "Cast ballot",
  "ballot.castReplacement": "Cast replacement",

  "close.eyebrow": "Ready to count",
  "close.title": "Both ballots were received.",
  "close.body":
    "Close the election now. A simulated clock advances to the deadline so you don’t have to wait.",
  "close.checks":
    "Lean and the browser will check both receipts, recount the election and test a copy with the winning option changed.",
  "close.action": "Close and verify",

  "result.eyebrow": "Verified by Lean and the browser",
  "result.title": "Only your replacement counted.",
  "result.original.title": "Original record verified",
  "result.original.body":
    "Both checks found two accepted ballots and one counted vote. The result matches your second selection.",
  "result.changed.title": "Changed total rejected",
  // {code} is the verifier’s literal rejection code. Keep the <strong> span around it.
  "result.changed.body":
    "A separate copy moved the vote to “{choice}”. The turnout still matched. Lean and your browser both reported <strong>{code}</strong>.",
  "result.restart": "Start another rehearsal",

  "explain.title": "What does a receipt prove?",
  "explain.body":
    "It shows the election service accepted a specific encrypted ballot. It leaves out the choice.",
  "explain.note":
    "After the count you can check whether that ballot counted or a later one replaced it.",

  "receipts.title": "Your receipts",
  "receipts.empty":
    "After each ballot, the browser checks the service’s signature and matches the receipt to the encrypted return.",
  "receipts.first": "First ballot",
  "receipts.replacement": "Replacement",
  "receipts.superseded": "Superseded",
  "receipts.counted": "Counted",
  "receipts.received": "Received",
  "receipts.save": "Save receipt {number}",
  "receipts.keepOpen": "Keep this tab open. Reloading discards the temporary voting key.",

  "fingerprint.summary": "Election fingerprint",
  "fingerprint.body":
    "The same code identifies the ballot, public keys and eligible roll in both verifiers.",

  "files.title": "Check the files yourself",
  "files.body": "Each download contains the exact record checked by both verifiers.",
  "files.original": "Download original record",
  "files.changed": "Download changed copy",
  "files.lean.summary": "Run the Lean verifier",
  "files.lean.body": "From the repository root, supply the path to each downloaded file.",
} as const;
