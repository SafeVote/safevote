export const en = {
  officeEnable: "Check independent evidence before signing",
  officeEnableHelp:
    "For a connected rehearsal, have the election office and its independent reviewer available on a separate, authenticated channel.",
  officeTitle: "Confirm the current observer approval",
  officeHelp:
    "Ask the office and its reviewer to confirm the current fingerprint for this election now. Enter it here and choose the separately supplied files. If they disagree, cannot confirm it or have withdrawn it, stop.",
  officeFingerprint: "Current approval fingerprint (64 lowercase hexadecimal characters)",
  officeHandout: "Signed office approval (.json)",
  officeHistory: "Independent observer checkpoint (.svj)",
  officeTime: "The rehearsal operator confirms that this device’s clock is synchronized.",
  officeCheck: "Check this evidence",
  officeStop: "Stop — approval withdrawn or unavailable",
  officeRenew: "The verified history or approval changed. Review the ballot again before signing.",
  officeStopped:
    "Signing is paused. Obtain a current approval and checkpoint through the independent channel and check the clock before starting again.",
  language: "Language",
  languageName: "English",
  pageTitle: "SafeVote · Test ballot",
  brand: "SafeVote",
  badge: "Test only",
  "invitation.site": "On this computer, open the SafeVote practice ballot at {site}",
  "invitation.open":
    "Choose {language}. Get your private assignment file from the organizer and your 64-character code separately through a trusted channel. Paste it into “{code}”, then choose “{assignment}”.",
  "invitation.sign":
    "Keep the page visible while you sign. Approve only if the entire SHA-256 digest on the signing device matches the one on the page. Keep your file and code private for retries.",
  "phase.start": "Open your test ballot",
  "phase.busy": "Working on your ballot…",
  "phase.choose": "Mark your ballot",
  "phase.review": "Check your answer",
  "phase.sealed": "Your ballot is sealed",
  "phase.checked": "Your draft passed the check",
  "phase.draft-mismatch": "Your draft failed the check",
  "phase.sign": "Sign and submit",
  "phase.retry": "Recording unconfirmed",
  "phase.conflict": "Your saved ballot needs review",
  "phase.recorded": "Ballot recorded",
  "phase.mismatch": "We couldn’t verify this assignment",
  "phase.error": "We couldn’t finish this step",
  start:
    "Paste the code you received from the organizer through a separate, trusted channel. Then choose your private assignment file.",
  code: "Assignment code (SHA-256)",
  codeHelp: "Use exactly 64 characters, only digits 0–9 and lowercase letters a–f.",
  mismatch:
    "The code is missing or doesn’t match the file. Paste all 64 characters and choose the original file again. If that fails, contact the organizer.",
  again: "Try again",
  assignment: "Open assignment file",
  private: "Keep this file private. Never select a signing key here.",
  warning: "Practice only. This election uses public test secrets. Your vote is not private.",
  choose: "Select one answer or choose “Leave blank”.",
  blank: "Leave blank",
  review: "Review answer",
  answer: "Your answer",
  edit: "Change answer",
  prepare: "Seal ballot for signing",
  before:
    "Check the question and your answer. Once your ballot is sealed, you can check the draft or continue to signing.",
  "draft.tracker": "Tracker for this draft",
  "draft.deadline":
    "Choose within two minutes. If the draft expires, reopen your assignment to start again.",
  "draft.proceedHelp": "Keep this ballot sealed and continue to signing.",
  "draft.proceed": "Continue to signing",
  "draft.checkHelp":
    "You can open this draft on your device to check which answer it contains. Opening it discards the draft. To vote afterward, you’ll seal a fresh ballot.",
  "draft.check": "Check this draft",
  "draft.checkedAnswer": "Answer verified in this draft",
  "draft.checkedHelp":
    "Your device rebuilt the encrypted ballot and matched it to this draft. The draft has been discarded. Review your answer to seal a fresh ballot for voting.",
  "draft.reviewAgain": "Review for a fresh ballot",
  "draft.mismatchHelp":
    "Your device could not reproduce the sealed draft. It has been discarded. Keep its tracker and contact the election organizer before trying again.",
  visible:
    "Keep this page visible while you sign. Switching tabs or hiding the page can clear your ballot.",
  requestStep: "1. Sign on your other device",
  handoff:
    "Take the request file to your separate test signer. Sign it there, then bring the signature file back here.",
  request: "Download signing request",
  digest: "Compare this SHA-256 digest with the signer before approving",
  signatureStep: "2. Submit your signed ballot",
  submits:
    "Choosing the signature file immediately sends your ballot. Keep your private key on the signing device.",
  signature: "Choose signature file and submit",
  passkeySign: "Sign with voting passkey",
  passkeyHelp:
    "Confirm with your voting passkey to sign and send this ballot. Keep this page open until you see the result.",
  passkeyCancel: "Cancel signing and start over",
  waiting: "Keep this page open and visible while SafeVote checks your ballot.",
  retry: "Retry the same ballot",
  checkRecording: "Check the record",
  outsideWindow:
    "The voting service says it’s outside voting hours. Check the schedule with your organizer.",
  uncertain: "Your ballot may have arrived. Check the signed record without sending it again.",
  "check.pending":
    "The record we checked ends just before your ballot’s expected position. You can retry the same signed ballot.",
  "check.occupied":
    "A different entry appears where your ballot was expected. Keep your saved ballot and contact the organizer for help.",
  "check.unavailable":
    "We couldn’t finish this check. Keep this page open and try again. If it keeps happening, contact the organizer.",
  stay: "To come back later, keep this browser’s site data and reopen the same assignment with its code.",
  "compare-history": "Compare another record (optional)",
  compareHelp:
    "Choose a witnessed voting history (.sva) you obtained separately. This comparison runs on your device and sends nothing.",
  observerOnlyOptions: "Check a signed copy from an observer",
  observerOnlyHelp:
    "You can check your saved ballot against this file without contacting the voting service. A successful check opens a review and keeps your ballot saved.",
  observerOnlyHeading: "What the observer’s copy shows",
  observerOptions: "Compare an observer’s signed record",
  observerHelp:
    "Get the observer code through a trusted channel separate from the file. Paste the code first, then choose the signed file.",
  "phase.notice": "Review the election office’s approval",
  "phase.observer-file": "Choose the signed record",
  "observer-notice": "Open the approval file (.json)",
  noticeHelp:
    "Have an approval file instead? Ask the election office for its current fingerprint through a trusted channel separate from the file. If you can’t confirm it, pause here. Otherwise, paste the fingerprint and open the file.",
  noticeFingerprint: "Approval file fingerprint (SHA-256)",
  noticeUnavailable:
    "We couldn’t verify this approval. Confirm the current fingerprint with the election office, then paste it and choose the matching file.",
  noticeIdentity: "Approved observer",
  noticeSource: "Record source",
  noticeRevision: "Approval revision",
  noticeTrust:
    "Check the observer and revision. If the observer’s key has changed, pause until the election office confirms the new observer code.",
  noticeApprove: "Use this code for one check",
  noticeRemember: "Check once and save the fingerprint",
  noticeAdvance: "Check once and update the saved fingerprint",
  noticeRememberHelp:
    "After a successful check, this browser can remember the approval to spot older or conflicting files. Other people using this browser may see that you checked it. Always ask the office for the current fingerprint.",
  noticeNext:
    "This is the next revision after the one saved here. Check the new details before updating it.",
  noticeSame:
    "This matches the approval saved in this browser. Confirm with the office that it’s still current.",
  noticeSaved: "This browser has saved the approval fingerprint.",
  "notice.older":
    "This approval is older than the one saved here. Stop and check with the election office.",
  "notice.conflict":
    "This approval conflicts with the one saved here. Keep both files and contact the election office.",
  "notice.gap":
    "At least one revision is missing after the approval saved here. Ask the election office to check the sequence.",
  "notice.storage":
    "The saved approval changed or couldn’t be checked. Reopen the approval with the current fingerprint before trying again.",
  noticeSettings: "Saved office approvals on this browser",
  noticeForgetHelp:
    "Forgetting all approvals for this site removes your protection against older or conflicting approvals. It keeps your saved ballot. Never forget approvals to dismiss a warning.",
  noticeForget: "Forget all office approvals for this site",
  "forget.done": "Office approvals forgotten. Your saved ballot was left alone.",
  "forget.failed": "We couldn’t confirm that the approvals were removed.",
  noticeCancel: "Cancel and go back",
  observerCode: "Observer code",
  "compare-observer": "Choose the observer’s file (.svj)",
  observerPrivacy: "This check stays on your device. Keep your ballot and tracker private.",
  observerUnavailable:
    "We couldn’t verify this record. Confirm the current observer code with the election office and check that you chose the right file.",
  observerVerified: "The observer’s signature matches the observer code you chose.",
  "observer.recent": "Recent.",
  "observer.outside-window": "Outside the time window.",
  observerWindow:
    "We checked when the observer collected this copy and when enough witnesses signed it. Both times must fall between 24 hours before and 5 minutes after the check, according to this device’s clock.",
  observerLimits:
    "This check can’t tell you whether the observer is independent or whether this is the latest record. It doesn’t authorize another vote.",
  compareUnavailable: "We couldn’t compare that file. Check the file and try again.",
  compareKept: "The previous comparison is still shown.",
  compareFirst: "From the voting service",
  compareSecond: "From your file",
  checkpointOptions: "Identify these records for a private review",
  checkpointHelp:
    "Save just the size and root of each record. The first is from the voting service and the second is from your file. A reviewer can use these references to locate the records.",
  checkpointPrivacy:
    "Keep the file private. The references may reveal when you voted. The file stays in Downloads after you clear this screen.",
  checkpointSave: "Save checkpoint references",
  forkOptions: "Keep both records",
  forkKeep:
    "Save the voting service’s record before closing this page. Keep it with the file you chose and note where each came from.",
  forkPrivacy:
    "Keep these files private. They contain voting records and may identify your ballot.",
  forkSave: "Save the first record",
  "original.pending": "This record ends just before your ballot’s expected position.",
  "original.occupied": "A different entry appears where your ballot was expected.",
  "conflict.exact":
    "Your signed ballot appears at the expected position. This check doesn’t issue a receipt or tell you whether your vote counted.",
  "conflict.unresolved": "This record doesn’t confirm what happened to your saved ballot.",
  "compared.same": "Both records have the same entries.",
  "compared.first-shorter": "The second record adds entries after the end of the first.",
  "compared.second-shorter": "The first record adds entries after the end of the second.",
  "compared.fork": "The signed records disagree.",
  difference: "First difference at position",
  compareLimits: "Check where each record came from and when it was issued.",
  zeroBased: "Positions start at zero.",
  "conflict.seen":
    "Your tracker appears in the record, but the signed entry at the expected position doesn’t match your saved ballot.",
  "conflict.changed":
    "This record lists a different voting credential for you. Your saved ballot was signed with an earlier credential.",
  "conflict.displaced":
    "In this record, a different ballot has already used your ballot number. Your saved ballot can never be accepted as this record grows.",
  conflictHelp:
    "Contact the organizer and tell them what this screen says. Don’t send your private files.",
  conflictKeep: "Keep this browser’s site data. Clearing it can erase your saved ballot.",
  conflictClose: "Close and keep my saved ballot",
  recorded:
    "SafeVote found your ballot in the verified election record. You can check whether it counted after the results are available.",
  tracker: "Your ballot tracker",
  save: "Keep this receipt private. Use it with the offline checker after the results are available.",
  download: "Save receipt",
  evidence: "Keep evidence for a dispute",
  evidenceHelp:
    "If your ballot is missing, a reviewer can compare this witnessed copy with the final record. Saving it also shows your ballot’s position on this screen.",
  evidencePrivacy:
    "Keeping this copy may link you to your ballot. The public test keys can reveal your choice. The file stays in Downloads after you clear this screen.",
  evidenceSave: "Save witnessed record",
  evidencePosition: "Your ballot’s position in the record",
  evidenceKeep: "Keep this number with the file and your receipt. Positions start at zero.",
  error:
    "Recording hasn’t been confirmed. Check your files and ask the organizer for help if you already submitted a ballot.",
  reset: "Start over",
  done: "Finish and clear this screen",
} as const;
