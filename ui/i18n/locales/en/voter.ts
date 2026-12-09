// English source catalogue for the at-home voter client (remote/client.tsx).
// Keys are stable identifiers. `error.<code>` keys are the wire error codes.
export const en = {
  "page.title": "SafeVote · {title}",

  "error.election-pin-mismatch":
    "The election code does not match. Check the code in your original notice. If it still differs, contact the organizer before voting.",
  "error.unknown-key":
    "This key is missing from the voter list. Check your file or ask the organizer to confirm your registration.",
  "error.outside-window":
    "The service is not accepting ballots now. Check the dates in your election notice. Keep any earlier receipt.",
  "error.revision-conflict":
    "A different ballot has already been accepted in this place. Reopen the election and check the previous receipt before trying again.",
  "error.unavailable":
    "The result is not available yet. Try after the count or open a saved election record.",
  "error.passphrase-too-short": "Use at least 12 characters for your passphrase.",
  "error.passkey-unsupported":
    "This device can’t protect a voting key with a passkey. You can still use your encrypted key file.",
  "error.passkey-cancelled": "The passkey prompt closed. Try again or use the key file.",
  "error.passkey-missing":
    "There is no saved voting key here. Use the original key file and passphrase.",
  "error.passkey-unavailable":
    "Your saved key could not be opened. Try again or use the original key file.",
  "error.passkey-mismatch":
    "That passkey does not match this voting key. Use your encrypted key file.",
  "error.invalid-receipt":
    "We couldn’t confirm this receipt. Check the election code and receipt file. Keep the original file and contact the organizer if the problem continues.",
  "error.wrong-receipt":
    "This receipt does not match the election or ballot. Keep the original receipt and check your election notice.",
  "error.bad-key": "We couldn’t open your voting key. Check the encrypted file and passphrase.",
  "error.bad-code":
    "Use the complete 64-character code in your election notice. You can paste it or choose the code file.",
  "error.invalid-draft":
    "The draft did not match your choices. It was discarded. Stop and contact the organizer before voting.",
  "error.connection":
    "We couldn’t reach the election service. Check your connection and try again.",
  "error.retry":
    "We couldn’t confirm delivery. Keep the saved ballot and retry. You won’t cast a second vote.",
  "error.local-storage":
    "This browser can’t save a return for retry. Allow site storage or use another browser before sending.",
  "error.record":
    "The election record failed a check. We can’t confirm this count. Keep your receipt and the original record and contact the organizer.",
  "error.status-expired": "Check the time on your device, then open the ballot again.",
  "error.invalid-status":
    "We can’t confirm your previous return. Keep any receipt you saved and contact the organizer.",
  "error.key-file":
    "Choose your encrypted key file. The public registration file cannot unlock your ballot.",
  "error.receipt-file": "Choose the receipt file you saved after voting.",
  "error.record-file":
    "Choose the full election record from the organizer or an independent archive.",
  "error.different-passphrases": "The passphrases differ. Enter the same passphrase twice.",
  "error.short-pass": "Enter the passphrase you used when saving your voting key.",
  "error.missing-choice": "Choose one option or select Leave blank for each contest.",
  "error.corrupt-pending":
    "We couldn’t confirm the saved return on this device. Keep your receipt and contact the organizer before voting again.",
  "error.busy": "The election service is busy. Try again in a moment.",
  "error.fallback":
    "We couldn’t complete this step. Try again. If the problem continues, contact the organizer.",

  "code.label": "Election code",
  "code.placeholder": "Paste your election code",
  "code.chooseFile": "Choose a code file",
  "code.fileLabel": "Election code file",
  "code.reading": "Reading the election code…",
  "code.length": "{count} of 64",
  "code.help.summary": "Where do I find my code?",
  "code.help.notice":
    "Use the code or link from a trusted election notice. It lets your device check that the names, options and voting dates match the election you intended to open.",
  "code.help.fingerprint":
    "The organizer may call this code a fingerprint. Get it separately from any results file you want to check.",
  "code.checking": "Checking the election code…",
  "code.checkingLink": "Checking your election link…",

  "start.title": "Find your ballot",
  "start.description": "Use the code your organizer sent you to open the right election.",
  "start.offline":
    "This local copy lets you check a saved record or create a key. Use the election website to vote.",
  "start.checkRecord": "Check an election record",
  "start.find": "Find my election",

  "unlock.step": "Unlock your ballot",
  "unlock.description":
    "Voting opens {start, datetime} and closes {stop, datetime}. Use the voting key you registered for this election.",
  "unlock.savedCheckFailed":
    "This browser couldn’t check for a saved key. Your key file will still work.",
  "unlock.confirmRemove":
    "Do you have your encrypted file and passphrase? Removing this browser’s copy cannot be undone.",
  "unlock.removed": "The saved key was removed from this browser.",
  "unlock.keyFile": "Encrypted voting key file",
  "unlock.passphrase": "Key passphrase",
  "unlock.checking": "Checking your voting key…",
  "unlock.open": "Open ballot",
  "unlock.passkeyHelp":
    "This passkey opens the voting key saved in this browser. On a shared device, use your own key file.",
  "unlock.waitingPasskey": "Waiting for your passkey…",
  "unlock.usePasskey": "Use passkey",
  "unlock.useFile": "Use a key file instead",
  "unlock.manage": "Manage this device",
  "unlock.manageHelp":
    "Removing the saved voting key clears this browser’s copy. Your passkey may remain in your password manager. You’ll need your file and passphrase to vote again.",
  "unlock.removing": "Removing the saved key…",
  "unlock.remove": "Remove saved key",
  "unlock.firstTime":
    "The first time you vote, open your key file. You can then save a copy here with a passkey.",
  "unlock.noKey.summary": "I don’t have my key",
  "unlock.noKey.help":
    "If you registered on another device, find the encrypted file and passphrase you saved. The public registration file cannot unlock a ballot. If you’ve lost your key, contact the organizer before creating another one.",
  "unlock.differentCode": "Use a different election code",

  "pending.title": "Receipt pending",
  "pending.step": "Delivery check",
  "pending.elsewhere.description":
    "An independent archive still needs to confirm it has a copy of the encrypted ballot. There is no signed receipt yet.",
  "pending.elsewhere.notice":
    "There’s no saved retry in this browser. Retry from the device you used to send your ballot, or check here again. If the wait continues, contact the organizer.",
  "pending.checking": "Checking for a signed receipt…",
  "pending.checkAgain": "Check again",

  "passkey.title": "Make it easier to return",
  "passkey.step": "Optional",
  "passkey.description":
    "A passkey lets you unlock this election’s voting key here with your usual device unlock.",
  "passkey.notice":
    "Use this only on a personal device. This browser keeps a protected copy. Keep your original file and passphrase somewhere safe in case you lose the device or clear your browser data.",
  "passkey.save": "Save with a passkey",
  "passkey.skip": "Skip for now",
  "passkey.saved": "Your voting key is protected by a passkey in this browser.",

  "mark.step": "Step 1 of 3 · Mark your ballot",
  "mark.description":
    "Choose one option for each contest. You’ll review your choices before you send them.",
  "mark.replacing":
    "Your voting key has been used to send a ballot. Sending another will replace it. If you don’t recognize that ballot, save the receipt and contact the organizer.",
  "mark.savePrevious": "Save previous receipt",
  "mark.closes": "Voting closes {stop, datetime}.",
  "mark.sealing": "Sealing your choices on this device…",
  "mark.review": "Review ballot",

  "review.title": "Review your choices",
  "review.step": "Step 2 of 3 · Review",
  "review.edit": "Edit",
  "review.editContest": "Edit {contest}",
  "review.replaces":
    "Casting this ballot replaces your earlier ballot. Only the latest accepted ballot counts.",
  "review.stillHere":
    "Your ballot is still on this device. Cast it to send your encrypted choices.",
  "review.sending": "Sending your encrypted ballot…",
  "review.castReplacement": "Cast replacement",
  "review.cast": "Cast ballot",
  "review.challenge.summary": "How can I check the encryption?",
  "review.challenge.help":
    "You can open this draft on your device to check it against your choices. The draft will be discarded. You’ll need to review a fresh one to cast.",
  "review.challenge.checking": "Checking your draft…",
  "review.challenge.action": "Check and discard draft",
  "review.challenge.failed.title": "The draft failed its check",
  "review.challenge.failed.description":
    "You have not sent this draft. Contact your organizer before trying again.",
  "review.challenge.matched":
    "The draft matched your choices and was discarded. Review again to prepare a fresh ballot.",

  "retry.confirmForget":
    "This removes the retry from this browser. It cannot cancel a ballot the service has accepted. Continue?",
  "retry.title": "Confirm your return",
  "retry.waiting.description":
    "An independent archive still needs to confirm it has a copy of your encrypted ballot. There is no signed receipt yet.",
  "retry.description":
    "Your device saved the encrypted ballot. Retrying sends the same ballot and asks for its original receipt.",
  "retry.waiting.notice":
    "Your saved ballot is still here. Retry to get your receipt. This won’t create a second vote.",
  "retry.checking": "Checking the saved ballot…",
  "retry.action": "Retry return",
  "retry.forget": "Forget saved return",

  "receipt.title": "Ballot received",
  "receipt.step": "Step 3 of 3 · Receipt",
  "receipt.description":
    "Save your signed receipt. It confirms that the service accepted this ballot. Check it again after the count to see whether your vote counted.",
  "receipt.retryLeft":
    "A retry copy remains on this device. Sending the same copy again will retrieve this receipt.",
  "receipt.accepted": "{election} · {time, timestamp}",
  "receipt.save": "Save receipt",
  "receipt.private":
    "Keep the file private. It doesn’t contain your choices, but someone with it can see whether you replaced this ballot.",
  "receipt.details.summary": "Receipt details",
  "receipt.details.help":
    "The tracker lets you identify this encrypted ballot in the public record. Keep the full signed file for verification.",
  "receipt.checkLater": "Check after the count",
  "receipt.finish": "Finish",

  "verify.title": "Check a receipt",
  "verify.description":
    "After the count, your device can check what happened to your ballot. Without a receipt you can still check the totals.",
  "verify.offline": "You’re using the offline checker. Your files stay on this device.",
  "verify.selected": "Your most recent receipt is selected.",
  "verify.clear": "Clear selected receipt",
  "verify.receipt.different": "Choose a different receipt",
  "verify.receipt.optional": "Receipt file (optional)",
  "verify.record.required": "Election record",
  "verify.record.optional": "Saved election record (optional)",
  "verify.record.offlineHelp": "Choose the full record you downloaded after the count.",
  "verify.record.onlineHelp":
    "Leave the record empty to check the published count from this website.",
  "verify.checking": "Checking each ballot and the totals on this device…",
  "verify.progress": "Checking ballot {count} on this device…",
  "verify.action": "Check result",

  "result.counted.title": "Your ballot counted",
  "result.counted.description": "This receipt matches a ballot included in the verified totals.",
  "result.superseded.title": "A later ballot replaced this one",
  "result.superseded.description":
    "The ballot on this receipt was received. A later one from the same voting key counted instead. If you didn’t replace your ballot, contact the organizer.",
  "result.outside-close.title": "Your receipt is missing from the count",
  "result.outside-close.description":
    "The service accepted this ballot, but the public record ends before it appears.",
  "result.slot-conflict.title": "Your receipt conflicts with the count",
  "result.slot-conflict.description":
    "A different ballot appears in the place on your signed receipt.",
  "result.not-requested.title": "The totals checked out",
  "result.not-requested.description":
    "The public record matches these totals. Add a signed receipt to check an individual ballot.",
  "result.problem":
    "Keep the signed receipt and election record. Contact the election organizer to report this problem. Never send your private key or passphrase.",
  "result.saveReceipt": "Save receipt",
  // The two counts inflect separately, then join as “{voters} · {ballots}”.
  "result.voters": { one: "{count} voter", other: "{count} voters" },
  "result.ballots": { one: "{count} ballot received", other: "{count} ballots received" },
  "result.turnout": "{voters} · {ballots}",
  "result.download": "Download the election record",
  "result.checked.summary": "What was checked?",
  "result.checked.help":
    "Your device checked which voting keys were registered, the signatures and encrypted ballots, and which replacements counted. It also checked the witnesses’ closing record and the proofs for the final totals.",
  "result.checked.compare": "Compare this closing code with an independent copy of the record.",
  "result.another": "Check another receipt",

  "enroll.title": "Set up a voting key",
  "enroll.description":
    "Create a fresh key only if the organizer asked you to register. Creating a key does not add you to the voter list.",
  "enroll.invitation":
    "If you received an invitation, open it to enroll. If your organizer asked for your account code, <link>get your account code</link> before making a key.",
  "enroll.newPassphrase": "New passphrase",
  "enroll.passphraseHelp":
    "Use at least 12 characters. Keep the passphrase in a password manager or somewhere separate from your key file.",
  "enroll.confirmPassphrase": "Confirm passphrase",
  "enroll.creating": "Creating your voting key on this device…",
  "enroll.create": "Create key",
  "enroll.existing.summary": "Already have a key?",
  "enroll.existing.help":
    "Use the file and passphrase you saved for this election. A new key can’t recover or replace a registered one. If you’ve lost your original, contact the organizer.",

  "backup.title": "Save both files",
  "backup.description":
    "One file is private. The other is safe to send to the person registering voters.",
  "backup.private.title": "1. Keep your voting key",
  "backup.private.help":
    "Save this encrypted file somewhere private. You’ll need it and your passphrase to vote on another device. No one here can recover a lost passphrase.",
  "backup.private.save": "Save encrypted key",
  "backup.public.title": "2. Send your public key",
  "backup.public.help":
    "Give the organizer only the public file. Wait for confirmation that you’ve been added to the election.",
  "backup.public.save": "Save public key",
  "backup.public.view": "View the public key",
  "backup.passkeyLater":
    "When you open your ballot, you can use a passkey to protect a copy in this browser.",

  "leave.unsavedFiles": "Have you saved both files? Leaving now clears this page’s copy.",
  "leave.ballot": "Leave your ballot? Your unsent choices will be cleared.",
} as const;
