// English source catalogue for the guided developer rehearsal. Keys are stable identifiers.
// This surface is for engineers. It uses the terms of docs/glossary.md and may be precise.
export const en = {
  "title.page": "SafeVote · Local rehearsal",
  "brand.name": "SafeVote",
  "brand.workspace": "Developer rehearsal",
  "brand.badge": "Local only",
  "footer.note":
    "Synthetic election · All operator roles run on this computer. With just one voter, the final tally reveals the choice.",

  "intro.title": "See which vote counts.",
  "intro.lead":
    "Cast a ballot, replace it, then see how Lean and your browser check the result. Everything runs on this computer.",
  "link.title": "Open the private link",
  // {command} is the literal make target. Keep the <strong> span around it.
  "link.body":
    "Run <strong>{command}</strong> in the project folder and open the full link printed in the terminal. Each new rehearsal uses a fresh voting key.",
  "link.reload":
    "This page keeps no copy of the link. After a reload, open it from the terminal again.",

  "flow.label": "Rehearsal progress",
  "flow.setUp": "Set up",
  "flow.cast": "Cast",
  "flow.replace": "Replace",
  "flow.verify": "Verify",
  "flow.done": "✓",
  // Read by screen readers in place of the check mark. {name} is one of the four step names.
  "flow.complete": "{name}, done",

  // Every step says what its checks establish and where they stop.
  "proves.title": "What this step proves",
  "limits.title": "What it does not prove",

  // Shown while a step runs. Each step has two parts.
  "progress.key": "Part 1 of 2. Creating a temporary voting key in this browser…",
  "progress.election":
    "Part 2 of 2. Preparing the election keys and checking the configuration with Lean…",
  "progress.encrypt": "Part 1 of 2. Encrypting the choice and signing the ballot in your browser…",
  "progress.receipt": "Part 2 of 2. Checking the proof in Lean and verifying the signed receipt…",
  "progress.close":
    "Part 1 of 2. Closing the election, collecting witness signatures and checking the tally with Lean…",
  "progress.recount":
    "Part 2 of 2. Recounting the same record and testing a changed copy in your browser…",

  // A step can stop in three ways. Each has its own title so nobody mistakes
  // a crash for a verification result.
  "failure.check.title": "A check failed",
  "failure.check.body":
    "The browser tested what the local service returned, and the data did not pass. This is a verification result, not a crash. Do not rely on anything shown for this step.",
  "failure.silent.title": "The local service did not answer",
  "failure.refused.title": "The local service refused the request",
  "failure.crashed.title": "The local service failed",
  "failure.service.body":
    "This is not a verification result. The browser had nothing to check in this step.",
  // {command} is the literal make target.
  "failure.silent.detail":
    "Nothing answered at this address. See whether {command} is still running in its terminal. If it stopped, run it again and open the new link.",
  "failure.crashed.detail":
    "The service could not complete this step. Look at the terminal that runs {command}.",
  "failure.bug.title": "The rehearsal itself failed",
  "failure.bug.body":
    "The page’s own code threw an error. This is a bug in the rehearsal, not a verification result. No check ran to the end.",
  "failure.bug.advice":
    "The browser console has the stack trace. Start over, and report the line above if it happens again.",
  "failure.code": "Code",
  // {status} is the HTTP status and {code} the service’s own error code. Both are literal.
  "failure.code.service": "HTTP {status} · {code}",
  "failure.code.status": "HTTP {status}",
  // {name} and {message} come from the error the page threw. Both are literal.
  "failure.code.bug": "{name}: {message}",
  "failure.restart": "Start over",

  // What one failed check means. The key ends in the code shown to the reader.
  "check.reply-shape":
    "The reply does not have the shape the protocol defines for this step, so nothing in it was used.",
  "check.election-mismatch":
    "The election the service set up is not the one this page asked for: one question with three options and a voter list that holds only this tab’s key.",
  "check.receipt-position":
    "The receipt is signed correctly but names another position in the record than the next free one.",
  "check.lean-report":
    "The service did not report what the close must produce: a Lean recount for each receipt and a changed copy that Lean rejected with wrong-total.",
  "check.recount-mismatch":
    "Lean’s recount and the browser’s recount of the same record disagree, or they do not match the two ballots this page cast.",
  "check.control-mismatch":
    "The changed copy differs from the record in more than its claimed totals, so rejecting it would prove nothing.",
  "check.control-accepted":
    "The browser’s verifier accepted the copy of the record with a changed total.",
  "check.other":
    "The code is the name of the check in the browser’s verifier. Search the repository for it to read the rule.",

  // What one refusal from the local service means. The key ends in the service’s code.
  "service.unauthorized":
    "The service does not accept the link this page was opened with. It has probably been restarted. Open the link it printed last.",
  "service.busy":
    "The service is still working on an earlier request. Wait a moment and try the step again.",
  "service.cast-rejected":
    "The intake service ran its own checks on the ballot and turned it down. They cover the signature, the voter list, the proofs, the revision and the deadline.",
  "service.check-failed":
    "The local service found a problem with the election evidence. Do not rely on this result. Check the reason in the terminal.",
  "service.conflict":
    "The service holds another state than this page expects. Another tab with the same link may have started over or closed the election.",
  "service.other":
    "The code is the service’s reason. Search the repository for it to read the rule.",

  "start.eyebrow": "Step 1 of 4 · Set up",
  "start.title": "One voter, two receipts",
  "start.body":
    "You’ll vote on Sunday opening hours for a library. Try two different answers and check that only your last ballot counts.",
  "start.note":
    "Your browser creates a temporary voting key. No account, database setup or real voter information is needed.",
  "start.action": "Start rehearsal",
  "start.proves.code":
    "The election code identifies the ballot text, the voting dates, the voter list and the operator keys. The browser recomputes it from the definition the service returns, so every later check is tied to that exact election.",
  "start.proves.roll":
    "The voter list holds one key, the one this tab has just made. Only its public half leaves the browser.",
  "start.proves.guardians": "Each guardian proved that it knows its part of the election key.",
  "start.limits":
    "Who holds a voting key. The rehearsal has no sign-in, and one process plays the organizer, the intake service, the witnesses and the guardians.",

  "ballot.first": "Step 2 of 4 · First ballot",
  "ballot.replacement": "Step 3 of 4 · Replacement ballot",
  "ballot.first.body":
    "Your browser encrypts your selection and signs it with the temporary key before it goes to the local service.",
  "ballot.replacement.body":
    "The first ballot has a signed receipt. Choose again to replace it. The first receipt will still be verifiable.",
  "ballot.legend": "Choose one option",
  "ballot.missing": "Choose one option to continue.",
  "ballot.locked":
    "The options are locked. A retry sends the same encrypted ballot again, so a lost reply cannot add a second one.",
  "ballot.retry": "Retry same ballot",
  "ballot.cast": "Cast ballot",
  "ballot.castReplacement": "Cast replacement",
  "ballot.first.proves.same":
    "The service accepted exactly the encrypted ballot this browser built. The receipt carries the tracker the browser computed itself.",
  "ballot.first.proves.signed":
    "The receipt is signed with the intake key from the election definition. It names this election code and the first position in the record.",
  "ballot.first.limits": "That this ballot is counted. The close settles that.",
  "ballot.replacement.proves.same":
    "The service accepted a second encrypted ballot from the same key, as revision 2.",
  "ballot.replacement.proves.signed":
    "Its receipt is signed the same way and names the next position in the record.",
  "ballot.replacement.limits":
    "Which ballot counts, or that the first one is still in the record. The close checks both.",

  "close.eyebrow": "Step 4 of 4 · Close and verify",
  "close.title": "Both ballots were received.",
  "close.body":
    "Close the election now. A simulated clock advances to the deadline so you don’t have to wait.",
  "close.action": "Close and verify",
  "close.proves.agree":
    "The local service and your browser each recount the same record. They must agree on every number: two accepted ballots and one counted vote.",
  "close.proves.receipts":
    "The first receipt is found superseded and the second counted. The totals match your second selection.",
  "close.proves.control":
    "The check can fail. Both verifiers must reject a copy of the record in which only the winning total was changed.",
  "close.limits":
    "That the operators are independent. The witness and guardian keys all sit in one process here. Lean’s findings also reach this page through the local service. Run the Lean verifier on the downloaded files to see them first-hand.",

  "result.eyebrow": "Verified by Lean and the browser",
  "result.title": "Only your replacement counted.",
  // Column headings of the totals. Read by screen readers only.
  "result.option": "Option",
  "result.votes": "Votes",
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
    "After each ballot, the browser checks the service’s signature and matches the receipt to the encrypted ballot it sent.",
  "receipts.first": "First ballot",
  "receipts.replacement": "Replacement",
  "receipts.superseded": "Superseded",
  "receipts.counted": "Counted",
  "receipts.received": "Received",
  "receipts.tracker": "Tracker",
  "receipts.save": "Save receipt {number}",
  "receipts.keepOpen": "Keep this tab open. Reloading discards the temporary voting key.",

  "fingerprint.summary": "Election code",
  "fingerprint.body":
    "Both verifiers refuse a record that does not match this code. It covers the ballot text, the voting dates, the voter list and the operator keys.",

  "files.title": "Check the files yourself",
  "files.body": "The exact records both verifiers checked.",
  "files.original": "Download original record",
  "files.changed": "Download changed copy",
  "files.lean.summary": "Run the Lean verifier",
  "files.lean.body": "From the repository root, supply the path to each downloaded file.",
  // {code} is the verifier’s literal rejection code.
  "files.lean.expect":
    "The original record prints its totals. The changed copy prints the error {code} and exits with a failure status.",
} as const;
