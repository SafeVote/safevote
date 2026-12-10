// English source catalogue for the at-home voter client (remote/client.tsx,
// remote/client/ and the page frame in remote/index.html).
// Keys are stable identifiers. `error.<code>` keys are the wire error codes.
import { englishBlank } from "../../blank-labels.ts";

export const en = {
  "page.title": "SafeVote · {title}",

  // The page frame around every screen.
  "frame.skip": "Skip to main content",
  "frame.badge": "Practice only",
  "frame.practice": "Use fictional details only. This practice election has no official effect.",
  "frame.organize": "Organize an election ↗",
  "nav.label": "Voter tasks",
  "nav.vote": "Vote",
  "nav.verify": "Check a receipt",
  "nav.enroll": "Set up a key",
  "intro.title": "Vote from home. <em>See that it counted.</em>",
  "intro.lead":
    "Make your choices in private. Save a receipt to check your ballot after the election.",

  // What a drawing beside a message means, for a reader who cannot see it.
  "icon.notice": "Note",
  "icon.warning": "Warning",
  "icon.done": "Confirmed",
  "icon.problem": "Problem",

  // The five steps of voting. `steps.caption` is read as part of each heading.
  "steps.label": "Voting steps",
  "steps.caption": "Step {number} of {total}",
  "steps.open": "Open",
  "steps.unlock": "Unlock",
  "steps.mark": "Mark",
  "steps.review": "Review",
  "steps.receipt": "Receipt",
  "steps.done": "Step {number}, {name}: done",
  "steps.current": "Step {number}, {name}: this step",
  "steps.ahead": "Step {number}, {name}: not started",

  "guide.title": "How your vote is protected",
  "guide.secure.title": "Secure",
  "guide.secure.text":
    "The server never sees how you voted. Your device seals your choices before it sends them, and no single person holds the key to the count.",
  "guide.verifiable.title": "Verifiable",
  "guide.verifiable.text":
    "After the count, you can use your receipt to check that your ballot was counted. Anyone can recount the election and catch a changed result.",
  "guide.proven.title": "Proven",
  "guide.proven.text":
    "The counting rules are proven with mathematics. A machine checks the proof again every time the software is built.",
  "guide.open.title": "Open source",
  "guide.open.text":
    "Nothing about how your vote is handled is hidden. Every line of the software is open to inspection.",
  "guide.more": "How it works, step by step ↗",
  "guide.trust.summary": "What still depends on trust?",
  "guide.trust.device":
    "Use a device you trust. It sees your choices as you mark them. The organizer decides who can vote. Separate people oversee the count, and two of the three people holding parts of the election key could work together to read individual ballots.",
  "guide.trust.record":
    "The public record shows when a voting key was used and whether it was used again. Someone who connects that key to you can see that activity. Very small groups or unanimous results can also reveal choices.",

  "problems.title": { one: "There is a problem", other: "There are {count} problems" },

  "error.election-pin-mismatch":
    "The election code does not match. Check the code in your original notice. If it still differs, contact the organizer before voting.",
  "error.unknown-key":
    "This voting key is not on the voter list for this election. Check that you chose the right key file, or ask the organizer to confirm your registration.",
  "error.outside-window":
    "The service is not accepting ballots now. Check the dates in your election notice. Keep any earlier receipt.",
  "error.revision-conflict":
    "A different ballot from this voting key has already been received. Open the election again to see it before you send another.",
  "error.unavailable":
    "The result is not available yet. Try again after the count, or use a saved election record.",
  "error.passphrase-too-short": "Use at least 12 characters for your passphrase.",
  "error.passkey-unsupported":
    "This device can’t protect a voting key with a passkey. You can still use your key file.",
  "error.passkey-cancelled": "The passkey prompt closed. Try again or use the key file.",
  "error.passkey-missing": "There is no saved voting key here. Use your key file and passphrase.",
  "error.passkey-unavailable":
    "Your saved key could not be opened. Try again or use your key file.",
  "error.passkey-mismatch": "That passkey does not match this voting key. Use your key file.",
  "error.invalid-receipt":
    "We couldn’t confirm this receipt. Check the election code and receipt file. Keep the original file and contact the organizer if the problem continues.",
  "error.wrong-receipt":
    "This receipt does not match the election or ballot. Keep the original receipt and check your election notice.",
  "error.bad-key":
    "We couldn’t open your voting key. Check that you chose the right file and typed the passphrase correctly.",
  "error.bad-code":
    "Use the complete 64-character code in your election notice. You can paste it or choose the code file.",
  "error.invalid-draft":
    "The draft did not match your choices. It was discarded. Stop and contact the organizer before voting.",
  "error.connection":
    "We couldn’t reach the election service. Check your connection and try again.",
  "error.retry":
    "We couldn’t confirm that your ballot arrived. It is saved on this device. Send it again. This cannot create a second vote.",
  "error.local-storage":
    "This browser can’t keep a copy of your ballot to send again. Allow site storage or use another browser before you vote.",
  "error.record":
    "The election record failed a check. We can’t confirm this count. Keep your receipt and the original record and contact the organizer.",
  "error.status-expired":
    "The request to check your ballot expired. Check the date and time on your device, then try again.",
  "error.invalid-randomness":
    "This device couldn’t safely encrypt your ballot. Nothing was sent. Try another browser or device.",
  "error.invalid-status-proof":
    "The election service couldn’t verify the request to check your ballot. Try again. If this keeps happening, contact the organizer.",
  "error.invalid-status":
    "We couldn’t confirm the ballot this voting key sent before. Keep any receipt you saved and contact the organizer.",
  "error.key-file":
    "Choose your voting key file, the one you kept. The public key file you sent to the organizer cannot unlock your ballot.",
  "error.receipt-file": "Choose the receipt file you saved after voting.",
  "error.record-file":
    "Choose the full election record from the organizer or an independent archive.",
  "error.different-passphrases": "The passphrases differ. Enter the same passphrase twice.",
  "error.short-pass": "Enter the passphrase for your voting key.",
  "error.missing-choice": "Choose one option, or choose Leave blank.",
  "error.corrupt-pending":
    "We couldn’t confirm the ballot saved on this device. Keep any receipt you have and contact the organizer before voting again.",
  "error.busy": "The election service is busy. Try again in a moment.",
  "error.fallback":
    "We couldn’t complete this step. Try again. If the problem continues, contact the organizer.",

  "code.label": "Election code",
  "code.hint": "Type or paste the 64 characters from your notice. They appear in groups of four.",
  "code.chooseFile": "Choose a code file",
  "code.fileLabel": "Election code file",
  "code.reading": "Reading the election code…",
  "code.length": "{count} of 64 characters",
  "code.help.summary": "Where do I find my code?",
  "code.help.notice":
    "Use the code or link from a trusted election notice. It lets your device check that the names, options and voting dates match the election you intended to open.",
  "code.help.fingerprint":
    "Some notices call it the election fingerprint. Always take it from your notice, never from a results file someone sends you.",
  "code.checking": "Checking the election code…",
  "code.checkingLink": "Checking your election link…",

  "secret.show": "Show",
  "secret.hide": "Hide",
  "secret.showLabel": "Show passphrase",
  "secret.hideLabel": "Hide passphrase",

  "start.title": "Find your ballot",
  "start.description": "Open the link in your election notice. It takes you to your ballot.",
  "start.codeInstead": "I have a code instead of a link",
  "start.offline":
    "This copy on your device can check a saved election record or set up a key. To vote, use the election website.",
  "start.checkRecord": "Check an election record",
  "start.find": "Find my election",

  // Step 1. The voter confirms the election and learns whether voting is open.
  "open.loading.title": "Opening your election",
  "open.loading.description": "Your device is checking the link from your notice.",
  "open.confirm": "Check that this is the election named in your notice.",
  "open.status": "Voting is open. It closes {stop, datetime}.",
  "open.continue": "Continue",
  "open.different": "This is not my election",
  "open.code.summary": "Compare the election code",
  "open.code.help":
    "Your device checked this election against the code below. It should be the same as the code in your notice.",
  "open.early.title": "Voting has not opened yet",
  "open.early.description": "Voting opens {start, datetime}. It closes {stop, datetime}.",
  "open.early.help":
    "Come back to this page when voting opens. Keep your election notice until then.",
  "open.early.again": "Check again",
  "open.early.still": "Voting has still not opened.",
  "open.closed.title": "Voting has closed",
  "open.closed.description": "Voting closed {stop, datetime}. Ballots can no longer be sent.",
  "open.closed.help":
    "If you sent a ballot, you can check it after the count. Your voting key can also get your receipt again.",
  "open.closed.check": "Check a receipt",
  "open.closed.receipt": "Get my receipt again",
  "open.failed.title": "We couldn’t open this election",
  "open.failed.mismatch":
    "This link does not match the election on this website. Use the link or the code in your original notice. If it still differs, contact the organizer before voting.",
  "open.failed.other":
    "The election service did not answer as expected. Try again. If the problem continues, contact the organizer.",
  "open.failed.again": "Try again",
  "open.failed.code": "Enter a code instead",

  // Step 2.
  "unlock.title": "Unlock your ballot",
  "unlock.description": "Use the voting key you registered for this election.",
  "unlock.savedCheckFailed":
    "This browser couldn’t check for a saved key. Your key file will still work.",
  "unlock.remove.title": "Remove the saved key from this browser?",
  "unlock.remove.body":
    "You will need your key file and passphrase to vote again. Make sure you still have them. This cannot be undone.",
  "unlock.remove.keep": "Keep the saved key",
  "unlock.remove.confirm": "Remove the saved key",
  "unlock.removed": "The saved key was removed from this browser.",
  "unlock.keyFile": "Your voting key file",
  "unlock.keyFile.hint": "The file you kept when you set up your voting key.",
  "unlock.passphrase": "Passphrase for your voting key",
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
    "If you registered on another device, find the key file and passphrase you saved there. The public key file you sent to the organizer cannot unlock a ballot. If you’ve lost your key, contact the organizer before creating another one.",
  "unlock.back": "Go back",

  // After voting has closed, the voting key still fetches the receipt.
  "recover.title": "Get your receipt again",
  "recover.description":
    "Use your voting key. If the service holds a ballot from it, you get the receipt.",
  "recover.open": "Get my receipt",
  "recover.none.title": "No ballot from this voting key",
  "recover.none.description":
    "The election service holds no ballot from this voting key for this election. Voting has closed.",
  "recover.none.back": "Back to the election",

  "pending.title": "Receipt pending",
  "pending.elsewhere.description":
    "Your ballot arrived. An independent archive is still confirming its copy, so your receipt is not ready yet.",
  "pending.elsewhere.notice":
    "This device has no saved copy of that ballot. Check again here in a minute, or use the device you sent it from. If the wait continues, contact the organizer.",
  "pending.checking": "Checking for your signed receipt…",
  "pending.checkAgain": "Check again",
  "pending.still": "The receipt is still not ready.",

  "passkey.title": "Make it easier to return",
  "passkey.description":
    "This step is optional. A passkey lets you unlock this election’s voting key here with your usual device unlock.",
  "passkey.notice":
    "Use this only on a personal device. This browser keeps a protected copy. Keep your original file and passphrase somewhere safe in case you lose the device or clear your browser data.",
  "passkey.save": "Save with a passkey",
  "passkey.skip": "Skip for now",
  "passkey.saved": "Your voting key is protected by a passkey in this browser.",
  // The names a phone or password manager lists the passkey under. `code` is
  // the first eight characters of the election code, which tell elections apart.
  "passkey.service": "SafeVote · Voting key",
  "passkey.account": "Voting key {code}",

  // The last choice of every contest. A voter who chooses it sends no vote for
  // that contest. `error.missing-choice` and `mark.skipped` name it in the
  // same words.
  // Isolated declaration emit needs the type of an imported value.
  "ballot.blank": englishBlank as typeof englishBlank,

  // Step 3.
  "mark.title": "Mark your ballot",
  "mark.description":
    "Choose one option for each contest. You will review your choices before you send them.",
  "mark.replacing":
    "This voting key has already sent a ballot. If you cast a new ballot, it replaces the earlier one.",
  "mark.closes": "Voting closes {stop, datetime}.",
  "mark.sealing": "Sealing your choices so only the count can read them…",
  "mark.review": "Review ballot",
  "mark.skipped": "{contest}: choose one option, or choose Leave blank.",

  // Step 4.
  "review.title": "Review your choices",
  "review.description": "Nothing has been sent yet. Check each choice.",
  "review.edit": "Edit",
  "review.editContest": "Edit {contest}",
  "review.replaces":
    "Casting this ballot replaces your earlier ballot. Only the latest accepted ballot counts.",
  "review.stillHere": "Your ballot is still on this device. Cast it to send your sealed choices.",
  "review.sending": "Sending your sealed ballot…",
  "review.castReplacement": "Cast replacement",
  "review.cast": "Cast ballot",
  "review.back": "Back to ballot",
  "review.challenge.summary": "Test that this device recorded my choices",
  "review.challenge.help":
    "Your device can open this sealed draft and compare it with your choices. The draft is then discarded, and you review a fresh one before you cast.",
  "review.challenge.checking": "Checking your draft…",
  "review.challenge.action": "Check and discard draft",
  "review.challenge.failed.title": "The draft failed its check",
  "review.challenge.failed.description": "Nothing was sent.",
  "review.challenge.failed.report":
    "Tell the organizer the name of the election, the time and the device you used.",
  "review.challenge.failed.again": "Start again",
  "review.challenge.matched":
    "The draft matched your choices and was discarded. Review again to prepare a fresh ballot.",

  "sending.title": "Sending your ballot",
  "sending.description": "Keep this page open. This can take a moment.",

  // A ballot that was saved for sending and has no receipt yet.
  "retry.title": "We are not sure your ballot arrived",
  "retry.description":
    "Your sealed ballot is saved on this device. Send it again to get your receipt. This cannot create a second vote.",
  "retry.refused.title": "This ballot was not accepted",
  "retry.refused.description":
    "The election service did not accept the sealed ballot saved on this device.",
  "retry.cause.retry":
    "We couldn’t reach the election service, or its answer did not arrive. Check your connection.",
  "retry.cause.invalid-receipt":
    "The answer from the election service failed a check on this device. If this happens again, contact the organizer.",
  "retry.cause.wrong-receipt":
    "The answer from the election service was for a different ballot. If this happens again, contact the organizer.",
  "retry.cause.outside-window":
    "The election service is not accepting ballots now. Check the voting dates in your election notice.",
  "retry.cause.closed":
    "Voting closed {stop, datetime}. If you sent a ballot before then, the service still holds it.",
  "retry.cause.revision-conflict":
    "The election service already holds a different ballot from this voting key. Delete this saved ballot, then unlock your ballot again to see the one the service holds.",
  "retry.cause.busy": "The election service is busy. Send your ballot again in a moment.",
  "retry.cause.other":
    "The election service did not confirm your ballot. If this happens again, contact the organizer.",
  "retry.waiting.description":
    "Your ballot arrived. An independent archive is still confirming its copy, so your receipt is not ready yet.",
  "retry.waiting.notice":
    "Your sealed ballot is still saved on this device. Check again in a minute to get your receipt. This cannot create a second vote.",
  "retry.action": "Send again",
  "retry.forget": "Delete the saved ballot from this device",
  "retry.forget.title": "Delete the saved ballot?",
  "retry.forget.body":
    "This removes the saved ballot from this device. It cannot cancel a ballot the service has already accepted.",
  "retry.forget.keep": "Keep the saved ballot",
  "retry.forget.confirm": "Delete the saved ballot",
  "retry.forgotten": "The saved ballot was deleted from this device.",
  "damaged.title": "The saved ballot cannot be read",
  "damaged.description":
    "This device kept a ballot to send again, but the saved copy is damaged. It cannot be sent.",

  // Step 5.
  "receipt.title": "Ballot received",
  "receipt.description":
    "Save your signed receipt now. After the count, use it to check that your ballot was counted.",
  "receipt.returning":
    "This voting key has already sent a ballot. If you did not send it, save the receipt and contact the organizer.",
  "receipt.retryLeft":
    "A copy of this ballot is still saved on this device. Sending the same copy again only gets this receipt again.",
  "receipt.accepted": "The election service received your ballot on {time, timestamp}.",
  "receipt.save": "Save receipt",
  "receipt.saveAgain": "Save again",
  "receipt.saved":
    "Saved as {file}. Look in your Downloads folder. If it is not there, save it again.",
  // A file name without its ending: lower-case letters, digits and dashes only.
  "receipt.file": "safevote-receipt-{election}-{date}",
  "receipt.private":
    "Keep the file private. It doesn’t contain your choices, but someone with it can see whether you replaced this ballot.",
  "receipt.again":
    "If you lose the file, open your ballot again with your voting key to get this receipt again.",
  "receipt.details.summary": "Receipt details",
  "receipt.details.help":
    "This tracker is how your sealed ballot appears in the public record. It doesn’t show your choices. Keep the whole receipt file to check it later.",
  "receipt.replace": "A new ballot from this voting key replaces this one.",
  "receipt.markNew": "Mark a new ballot",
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
  "verify.record.summary": "Use a saved election record",
  "verify.record.optional": "Saved election record",
  "verify.record.offlineHelp": "Choose the full record you downloaded after the count.",
  "verify.record.onlineHelp": "Leave this empty to check the count published on this website.",
  "verify.cancel": "Stop checking",
  "verify.checking": "Checking each ballot and the totals on this device…",
  "verify.progress": "Checking ballot {count} on this device…",
  "verify.action": "Check result",
  "verify.beforeClose":
    "The result is not published yet. Voting closes {stop, datetime}. Check again after the count.",
  "verify.afterClose":
    "Voting closed {stop, datetime}, but the result is not published yet. Check again later, or use a saved election record.",

  "result.counted.title": "Your ballot counted",
  "result.counted.description": "This receipt matches a ballot included in the verified totals.",
  "result.superseded.title": "A later ballot replaced this one",
  "result.superseded.description":
    "The ballot on this receipt was received. A later one from the same voting key counted instead. If you didn’t replace your ballot, contact the organizer.",
  "result.outside-close.title": "Your receipt is missing from the count",
  "result.outside-close.description":
    "Your ballot was received, but it is not in the published record. This should not happen. Report it to the organizer.",
  "result.slot-conflict.title": "Your receipt conflicts with the count",
  "result.slot-conflict.description":
    "A different ballot appears in the place on your signed receipt.",
  "result.not-requested.title": "The totals match the public record",
  "result.not-requested.description":
    "Your device recounted the record and got the same totals. Add a signed receipt to check one ballot.",
  "result.problem":
    "Keep the signed receipt and election record. Contact the election organizer to report this problem. Never send your private key or passphrase.",
  "result.saveReceipt": "Save receipt",
  "result.voters": { one: "{count} voter counted.", other: "{count} voters counted." },
  "result.ballots": {
    one: "{count} ballot was received.",
    other: "{count} ballots were received.",
  },
  "result.latest": "Only the latest ballot from each voting key is counted.",
  "result.choice": "Choice",
  "result.votes": "Votes",
  "result.download": "Download the election record",
  // A file name without its ending: lower-case letters, digits and dashes only.
  "result.file": "safevote-record",
  "result.checked.summary": "What was checked?",
  "result.checked.help":
    "Your device checked which voting keys were registered, the signatures and sealed ballots, and which ballot from each key counted. It also checked that independent witnesses signed the final record, and that the totals match the ballots.",
  "result.checked.compare":
    "You can also compare this closing code with the one in an independent copy of the record.",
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
  "backup.saved": "Saved as {file}. Look in your Downloads folder.",
  // File names without their ending: lower-case letters, digits and dashes only.
  "backup.private.file": "safevote-voting-key",
  "backup.public.file": "safevote-public-key",
  "backup.passkeyLater":
    "When you open your ballot, you can use a passkey to protect a copy in this browser.",

  // Asked before the voter leaves something that would be lost.
  "leave.files.title": "Have you saved both files?",
  "leave.files.body":
    "Leaving clears this page’s copy of your new voting key. A key that is not saved is lost.",
  "leave.files.stay": "Stay and save them",
  "leave.files.leave": "Leave this page",
  "leave.receipt.title": "You have not saved your receipt",
  "leave.receipt.body":
    "Your receipt shows that the service accepted your ballot. Save it before you leave this page.",
  "leave.receipt.stay": "Go back and save it",
  "leave.receipt.leave": "Leave without saving",
  "leave.ballot.title": "Leave your ballot?",
  "leave.ballot.body": "Your choices have not been sent. Leaving clears them from this page.",
  "leave.ballot.stay": "Stay on my ballot",
  "leave.ballot.leave": "Leave and clear my choices",
} as const;
