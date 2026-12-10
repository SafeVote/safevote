// English source catalogue for the guided developer rehearsal. Keys are stable identifiers.
// This surface is for engineers. It uses the terms of docs/glossary.md and may be precise.
export const en = {
  "title.page": "SafeVote · Local rehearsal",
  "brand.name": "SafeVote",
  "brand.workspace": "Developer rehearsal",
  "brand.badge": "Local only",
  "footer.note":
    "Synthetic election · One local process plays all signing roles. The test guardian keys are public. Use fictional choices only.",

  "intro.title": "See which vote counts.",
  "intro.lead":
    "Cast a ballot, replace it and check which one counts. Lean verifies the election record in your browser. Everything runs on this computer.",
  "link.title": "Open the private link",
  // {command} is the literal make target. Keep the <strong> span around it.
  "link.body":
    "Run <strong>{command}</strong> in the project folder and open the full link printed in the terminal.",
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

  // Keep progress visible while the local service and browser workers run.
  "progress.election": "Setting up the test election and checking the ballot…",
  "progress.cast": "Encrypting your ballot and checking its receipt…",
  "progress.replace":
    "Checking the new voting key, encrypting your replacement and checking its receipt…",
  "progress.retry": "Sending the same encrypted ballot and checking its receipt…",
  "progress.close": "Closing the election, checking both receipts and testing a changed copy…",

  // Keep cancellation, a service problem and a verifier refusal distinct.
  "failure.cancelled.title": "Ballot preparation stopped",
  "failure.cancelled.body": "The browser interrupted this step when the page left the foreground.",
  "failure.cancelled.detail":
    "Keep this tab visible and try again. If a signed ballot is waiting, retrying sends that same ballot.",
  "failure.check.title": "A check failed",
  "failure.check.body": "A verification check did not pass. Do not rely on this step’s result.",
  "failure.silent.title": "The local service did not answer",
  "failure.refused.title": "The local service refused the request",
  "failure.crashed.title": "The local service failed",
  "failure.service.body":
    "The service did not complete this request. There is no verified result for this step.",
  // {command} is the literal make target.
  "failure.silent.detail":
    "Nothing answered at this address. See whether {command} is still running in its terminal. If it stopped, run it again and open the new link.",
  "failure.crashed.detail":
    "The service could not complete this step. Look at the terminal that runs {command}.",
  "failure.bug.title": "The rehearsal itself failed",
  "failure.bug.body": "The page could not finish this step. Its result is unknown.",
  "failure.bug.advice":
    "Start over. If this happens again, report the step and error type without sharing the private link or your choices.",
  "failure.code": "Code",
  // {status} is the HTTP status and {code} the service’s own error code. Both are literal.
  "failure.code.service": "HTTP {status} · {code}",
  "failure.code.status": "HTTP {status}",
  "failure.restart": "Start over",

  // What one failed check means. The key ends in the code shown to the reader.
  "check.reply-shape":
    "The reply does not have the shape the protocol defines for this step, so nothing in it was used.",
  "check.election-mismatch":
    "The ballot does not match the library question and options this rehearsal expects.",
  "check.receipt-position":
    "The ballot appears at a different position in the record than the browser expected.",
  "check.lean-report": "The local service did not return the expected election evidence.",
  "check.recount-mismatch":
    "The final record does not match both saved trackers, their expected status and the replacement choice.",
  "check.control-mismatch":
    "The changed copy failed for an unexpected reason. The test could not confirm the intended check.",
  "check.control-accepted":
    "The browser accepted a record after one byte of the result had been changed.",
  "check.other":
    "The code is the name of the check in the browser’s verifier. Search the repository for it to read the rule.",

  // What one refusal from the local service means. The key ends in the service’s code.
  "service.unauthorized":
    "The service does not accept the link this page was opened with. It has probably been restarted. Open the link it printed last.",
  "service.busy":
    "The service is still working on an earlier request. Wait a moment and try the step again.",
  "service.cast-rejected":
    "The service refused the ballot. It checks the signature, registration, proofs and revision before recording a vote.",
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
    "Use made-up answers. The test guardian keys are public, and the tally reveals the only counted choice.",
  "start.action": "Start rehearsal",
  "start.proves.code":
    "The election code ties both ballots to the same election. The browser keeps it and the definition pin for every later check.",
  "start.proves.roll": "The voter list includes the test registration used in this tab.",
  "start.proves.guardians": "Lean checks the guardians’ proofs before the ballot is prepared.",
  "start.limits":
    "Voter identity or ballot secrecy. One local process simulates the voter’s signer, election officials, witnesses and guardians.",

  "ballot.first": "Step 2 of 4 · First ballot",
  "ballot.replacement": "Step 3 of 4 · Replacement ballot",
  "ballot.first.body":
    "Your browser encrypts your answer. The local test signer signs the encrypted ballot. Your selection and the random seed stay in this tab.",
  "ballot.replacement.body":
    "Choose again. The rehearsal will issue a new voting key for the same registration. You can still check your first receipt.",
  "ballot.blank": "Leave blank",
  "ballot.legend": "Choose one option",
  "ballot.missing": "Choose one option to continue.",
  "ballot.locked":
    "The options are locked. A retry sends the same encrypted ballot again, so a lost reply cannot add a second one.",
  "ballot.retry": "Retry same ballot",
  "ballot.cast": "Cast ballot",
  "ballot.castReplacement": "Cast replacement",
  "ballot.first.proves.same":
    "Your browser finds the exact tracker it saved when it encrypted your ballot.",
  "ballot.first.proves.signed":
    "Lean checks the signatures on the election record and verifies the ballot at its recorded position.",
  "ballot.first.limits": "That this ballot is counted. The close settles that.",
  "ballot.replacement.proves.same":
    "The browser checks the signed key change for the same registration.",
  "ballot.replacement.proves.signed":
    "The second receipt matches the replacement ballot, recorded as revision 2.",
  "ballot.replacement.limits":
    "Which ballot counts. The final check follows both trackers through the count.",

  "close.eyebrow": "Step 4 of 4 · Close and verify",
  "close.title": "Both ballots were received.",
  "close.body":
    "Close voting and check both receipts against the final count. Then see what happens when the browser changes one byte in a copy of the result.",
  "close.action": "Close and verify",
  "close.proves.agree":
    "Lean checks the signed record and the proofs behind the total in your browser.",
  "close.proves.receipts":
    "The first ballot was superseded and the second counted. The totals match your replacement.",
  "close.proves.control":
    "The browser rejects the changed copy and shows the check that caught it.",
  "close.limits":
    "That the operators are independent. One computer runs all the roles and supplies both the record and the verification code.",

  "result.eyebrow": "Verified by Lean in your browser",
  "result.title": "Only your replacement counted.",
  // Column headings of the totals. Read by screen readers only.
  "result.option": "Option",
  "result.votes": "Votes",
  "result.original.title": "Original record verified",
  "result.original.body":
    "Both trackers are in the final record. Only the replacement counts, and the total matches your second choice.",
  "result.changed.title": "Changed record rejected",
  // {code} is the verifier’s literal rejection code. Keep the <strong> span around it.
  "result.changed.body":
    "Your browser changed one byte in a copy of the result. Lean rejected that copy with <strong>{code}</strong>.",
  "result.restart": "Start another rehearsal",

  "explain.title": "What does a receipt prove?",
  "explain.body":
    "A receipt gives you a tracker for your encrypted ballot. It leaves out your choice.",
  "explain.note":
    "After the count you can check whether that ballot counted or a later one replaced it.",

  "receipts.title": "Your receipts",
  "receipts.empty":
    "After each ballot, the browser checks the signed record and looks for the tracker it saved before sending.",
  "receipts.first": "First ballot",
  "receipts.replacement": "Replacement",
  "receipts.superseded": "Superseded",
  "receipts.counted": "Counted",
  "receipts.received": "Received",
  "receipts.tracker": "Tracker",
  "receipts.save": "Save receipt {number}",
  "receipts.keepOpen":
    "Keep this tab open. Reloading ends your session and clears the receipts from this page.",

  "fingerprint.pin": "Definition pin",
  "fingerprint.summary": "Election code",
  "fingerprint.body":
    "The browser uses both values to check that the record belongs to this election. Save them if you plan to verify the files later.",

  "files.title": "Check the files yourself",
  "files.body": "Save both records to repeat the browser’s checks with the native Lean verifier.",
  "files.original": "Download original record",
  "files.changed": "Download changed copy",
  "files.lean.summary": "Run the Lean verifier",
  "files.lean.body":
    "From the repository root, use the path to the original file. Repeat with the changed copy.",
  // {code} is the verifier’s literal rejection code.
  "files.lean.expect":
    "The original prints the totals and shows which tracker counted. The changed copy prints the error {code} and exits with a failure status.",
} as const;
