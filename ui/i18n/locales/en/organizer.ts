// English source catalogue for the organizer dashboard and account sign-up.
// The stable welcome.voter.* identifiers belong to the /register page.
// Keep dynamic review states and error codes in sync with the portal.

export const en = {
  "page.title": "SafeVote · {title}",
  "page.skip": "Skip to main content",
  "page.practice": "Practice only",
  "page.footer": "Use fictional people and elections. Keep account codes private.",
  "page.account": "Account",

  "area.workspace": "Election workspace",
  "area.registration": "Organizer sign-up",

  "error.fresh-sign-in-required":
    "Sign in again to continue. This step requires a sign-in within the last 15 minutes.",
  "error.sign-in-required": "You’ve been signed out. Sign in again to continue.",
  "error.already-signed-in":
    "This browser is already signed in to an account, so no new account was made. Reload this page to open it.",
  "error.passkey-step-expired":
    "That passkey step timed out before it finished. Try again. If this keeps happening, check that this browser allows cookies for this site.",
  "error.unknown-passkey":
    "No account here uses that passkey. Choose a different passkey, or create an account.",
  "error.passkey-refused":
    "We couldn’t verify what that passkey sent, so nothing was changed. Try again, or use a different passkey.",
  "error.slow-down": "Too many requests arrived at once. Wait a minute, then try again.",
  "error.starting": "SafeVote is still starting. Wait a moment, then try again.",
  "error.invalid-request": "We couldn’t read what this page sent. Reload the page and try again.",
  "error.request-too-large": "This request is too large. Check the details and try again.",
  "error.wrong-host":
    "This page was opened at an address this SafeVote service doesn’t answer to. Open SafeVote again from the address you were given.",
  "error.wrong-origin":
    "We couldn’t confirm that this request came from this page, so it was refused. Reload the page and try again.",
  "error.request-failed":
    "Something went wrong at SafeVote’s end, not with what you entered. Wait a moment, then try again. If it keeps happening, tell the person who runs this SafeVote service.",
  "error.not-found": "We couldn’t find that election in this account.",
  "error.no-passkeys": "Open this page in a current browser that supports passkeys.",
  "error.cancelled":
    "The passkey prompt closed before you were signed in. Try again. If you have no passkey for this site yet, create an account.",
  "error.cancelled-create":
    "The passkey prompt closed before your account was created. You can try again.",
  "error.connection": "We couldn’t reach SafeVote. Check your connection and try again.",
  "error.failed": "SafeVote couldn’t complete this step. Check what changed before trying again.",
  "error.invalid-response":
    "SafeVote sent an unexpected reply. Reload this page to check what was saved.",
  "error.invalid-redirect":
    "The Google sign-in address wasn’t recognized. SafeVote kept you on this page. Try signing in with a passkey.",
  "error.google-sign-in-failed": "Google sign-in didn’t finish. Try again or use a passkey.",
  "error.unmounted-field":
    "This form is no longer available. Reopen the page and check what was saved.",
  "error.fallback": "We couldn’t complete that step. Please try again.",

  "form.problems": {
    one: "{count} thing needs fixing. It is marked above.",
    other: "{count} things need fixing. Each one is marked above.",
  },

  "progress.opening": "Opening SafeVote…",
  "progress.passkey": "Waiting for your passkey…",
  "progress.google": "Opening Google sign-in…",
  "progress.signingOut": "Signing out…",
  "progress.elections": "Opening the dashboard…",
  "progress.code": "Getting your account code…",

  "status.copied": "Copied.",

  "session.signIn": "Sign in again",
  "session.google": "Sign in again with Google",
  "session.retry": "Try again",

  "open.problem.title": "This page didn’t open",

  "account.myCode": "My code",
  "account.signOut": "Sign out",

  "welcome.voter.eyebrow": "For organizers",
  "welcome.voter.title": "Get your account code.",
  "welcome.voter.lead": "Use your account code to take on a role in the practice election.",
  "welcome.voter.step.signIn": "Create an account or sign in",
  "welcome.voter.step.share": "Copy your private account code",
  "welcome.voter.step.wait": "Paste it into the rehearsal terminal when asked",
  "welcome.voter.panel.title": "Your organizer account",
  "welcome.voter.panel.body":
    "Your passkey lets you sign in with your screen lock or a security key.",
  "welcome.voter.recovery":
    "Keep access to your passkey. If you lose it, there is no account reset yet.",
  "welcome.organizer.eyebrow": "For organizers",
  "welcome.organizer.title": "Run a vote people can check.",
  "welcome.organizer.lead":
    "One organizer sets up the ballot and can replace a voting key. A second organizer closes voting and checks the count.",
  "welcome.organizer.step.ballot": "Sign in with your assigned account",
  "welcome.organizer.step.invite": "Review the details on your dashboard",
  "welcome.organizer.step.lock": "Confirm your action when the details match",
  "welcome.organizer.panel.title": "Your election workspace",
  "welcome.organizer.panel.body":
    "Use your device’s screen lock or a security key. Your organizer account stays separate from voting.",
  "welcome.createAccount": "Create account with a passkey",
  "welcome.signIn": "Sign in with a passkey",
  "welcome.google": "Continue with Google",
  "welcome.recovery":
    "Keep access to your passkey. If you lose it, this workspace has no account reset yet.",

  "nav.allElections": "All elections",

  "code.title": "Your account code",
  "code.lead": "The rehearsal terminal uses this code to assign a role to your account.",
  "code.copy": "Copy account code",
  "code.copied": "Copied",
  "code.blocked":
    "Copying is blocked in this browser. Select the code and copy it with your keyboard or the menu.",
  "code.note": "The code only identifies your account on this site. It can’t be used to vote.",
  "code.next.title": "What happens next",
  "code.share.organizer":
    "Paste the code into the rehearsal terminal when it asks for this account.",
  "code.next.wait": "Stay signed in here. Use a separate browser profile for the second account.",
  "code.next.open": "When the terminal shows the dashboard address, open it in this same profile.",

  "proposal.eyebrow": "Practice election",
  "proposal.heading": "Set up an election",
  "proposal.lead":
    "Prepare the ballot for three fictional voters. You’ll review the details before you approve.",
  "proposal.title": "Election title",
  "proposal.question": "Yes or no question",
  "proposal.answers": "Voters can choose Yes, No or leave the question blank.",
  "proposal.styles": "Ballot styles",
  "proposal.voter": "Voter {number}",
  "proposal.west": "West · No first",
  "proposal.east": "East · Yes first",
  "proposal.timing": "Election timing",
  "proposal.countMethod": "Counting method",
  "proposal.openTally": "Shuffle and open ballots for counting",
  "proposal.openHelp":
    "The authorities shuffle the encrypted ballots, then open each one to count the votes. This test uses manual timing and hybrid voting keys.",
  "proposal.invalidTally":
    "Choose an available counting method. An open count uses manual timing and hybrid voting keys.",
  "proposal.votingKeys": "Voting keys",
  "proposal.allowMixed": "Allow a voting passkey in this test election",
  "proposal.mixedHelp":
    "Voters start with hybrid voting keys. This rule also permits a passkey for {site} after a registrar approves a device change. Voting with that passkey is available only in the separate test client. Organizer sign-in stays the same.",
  "proposal.invalidBallotProfile":
    "Refresh the form to check which voting keys this election allows.",
  "proposal.scheduled": "Set voting and retention times (UTC)",
  "proposal.manual": "Manual timing. No opening, closing or retention dates will be set.",
  "proposal.timeGuide":
    "Enter all four times in UTC. Voting must open before it closes. Keep public records at least until voting closes and keep the archive at least as long as the public records.",
  "proposal.opens": "Voting opens (UTC)",
  "proposal.closes": "Voting closes (UTC)",
  "proposal.publicUntil": "Keep public records until (UTC)",
  "proposal.archiveUntil": "Keep the archive until (UTC)",
  "proposal.timeFormat": "Use YYYY-MM-DDTHH:MM:SSZ, for example 2030-01-01T09:00:00Z.",
  "proposal.invalidTime": "Enter a valid UTC date and time, including seconds and the final Z.",
  "proposal.invalidTitle":
    "Enter an election title of up to 256 UTF-8 bytes without control characters.",
  "proposal.invalidQuestion":
    "Enter a question of up to 256 UTF-8 bytes without control characters.",
  "proposal.invalidStyle": "Choose East or West for this voter.",
  "proposal.preparing": "Preparing the election for review…",
  "proposal.submit": "Review election and voter list",

  "review.proposalFailed":
    "We couldn’t confirm the proposal. Reload the review to see what was saved.",
  "review.unassigned": "No election is assigned to this account yet.",
  "review.heading": "Election review",
  "review.manual": "Manual timing",
  "review.noSchedule": "No opening, closing or retention dates are set for this election.",
  "review.mixedVoting": "Voting passkeys allowed in this test election",
  "review.schedule": "Voting and retention times (UTC)",
  "review.opens": "Voting opens",
  "review.closes": "Voting closes",
  "review.publicUntil": "Keep public records until",
  "review.archiveUntil": "Keep the archive until",
  "review.openTally": "Open count",
  "review.openHelp":
    "This election requires the authorities to shuffle the encrypted ballots before opening each ballot to count the votes.",
  "review.approveOpen": "Approve the open count and voter list",
  "review.openApproved": "Open count and voter list approved",
  "review.approveSchedule": "Approve election, schedule and voter list",
  "review.scheduleApproved": "Election, schedule and voter list approved",
  "review.voters": "Voter list",
  "review.handles": "Check each public voter ID and its ballot style against your approved list.",
  "review.style": "Ballot style · {style}",
  "review.codes": "Election checks",
  "review.compare":
    "Compare all three codes with the ones in the rehearsal terminal before approving.",
  "review.definition": "Election definition",
  "review.roll": "Voter list",
  "review.code": "Election code",
  "review.approve": "Approve election and voter list",
  "review.approving": "Saving approval…",
  "review.approved": "Election and voter list approved",
  "review.unavailable": "The election review couldn’t load. Try again to see your assignment.",

  "error.stale-review":
    "The election or voter list changed. Review the latest version before approving.",
  "error.review-forbidden":
    "This account can’t approve that review. Check which account is signed in.",

  "review.signin": "Sign in again to review the election and voter list.",
  "review.unconfirmed": "We couldn’t confirm approval. Reload the review to check what was saved.",
  "review.reload": "Reload review",

  "list.title": "Your elections",

  "operation.replace": "Voting key replacement",
  "operation.finish": "Election close and count",
  "operation.review.replace": "Replace a voter’s key",
  "operation.review.finish": "Close voting and count ballots",
  "operation.confirm.replace": "Confirm key replacement",
  "operation.confirm.finish": "Confirm the close and count",
  "operation.effect.keep-earlier":
    "The old key will stop working. An eligible ballot already cast with it stays eligible after the key change.",
  "operation.effect.void-earlier":
    "The old key will stop working. Earlier ballots from this voter will no longer count. The voter must vote again with the replacement key.",
  "operation.effect.finish":
    "Closing permanently stops new ballots and key replacements. SafeVote will count the eligible ballots in the record shown here.",
  "operation.check": "Compare these details with your independent copy before continuing.",
  "operation.definition": "Election definition",
  "operation.code": "Election code",
  "operation.target": "Voter’s public ID",
  "operation.replacement": "New voting key digest",
  "operation.size": "Entries in the reviewed record",
  "operation.root": "Root of the reviewed record",
  "operation.proceed.replace": "Review key replacement",
  "operation.proceed.finish": "Review close and count",
  "operation.submit.replace": "Replace voting key",
  "operation.submit.finish": "Close voting and count",
  "operation.cancel": "Cancel",
  "operation.working": "Waiting for confirmation…",
  "operation.progress": "Keep this page open while SafeVote checks the result.",
  "operation.still-open": "Too early to close voting",
  "operation.closeLater":
    "SafeVote declined the close and count. At or after the scheduled closing time, refresh the assignment and review the latest record before trying again.",
  "operation.outside-window": "Voting key replacement declined",
  "operation.votingHours":
    "Keys can only be replaced while voting is open. If voting has not started yet, refresh the assignment when it opens and review the latest record.",
  "operation.stale": "Review out of date",
  "operation.changed":
    "The election or record has changed. Refresh and review the latest details before deciding again.",
  "operation.forbidden": "This action is unavailable",
  "operation.account": "Check that you’re signed in to the assigned account, then refresh.",
  "operation.refresh": "Refresh assignment",
  "operation.uncertain": "Result unconfirmed",
  "operation.uncertainHelp":
    "The action may already have taken effect. Retry the same request to check its result. The election and reviewed record will stay the same.",
  "operation.retry": "Retry the same request",
  "operation.done.replace": "Voting key replaced",
  "operation.done.finish": "Voting closed and ballots counted",
  "operation.next.keep-earlier":
    "The voter can use the new key. They do not need to vote again to keep an eligible ballot. Save the updated election record for verification.",
  "operation.next.void-earlier":
    "Ask the voter to vote again using the replacement key. Save the updated election record for verification.",
  "operation.next.finish":
    "Save the final record so others can verify the count. A blank ballot counts toward turnout without adding a Yes or No vote.",
  "operation.counted": "Ballots counted",
  "operation.yes": "Yes",
  "operation.no": "No",
  "operation.download.replace": "Download updated election record",
  "operation.download.finish": "Download final election record",

  "openCount.pendingTitle": "Finalize the election count",
  "openCount.pendingIntro":
    "Review the election and its count file before you ask the election authorities to sign.",
  "openCount.review": "Review count file",
  "openCount.compare":
    "Compare these codes with your own copy. If they match, ask the election authorities to sign the count and witness the final record.",
  "openCount.inputDigest": "Count input file (SHA-256)",
  "openCount.confirm": "Confirm and request signatures",
  "openCount.waiting": "Waiting for the signed record…",
  "openCount.stale": "The count assignment has changed. Reload to see the current assignment.",
  "openCount.uncertain":
    "The signing request could not be confirmed. Reload to check whether a signed record is available.",
  "openCount.refresh": "Reload count status",
  "openCount.title": "Verified election count",
  "openCount.order":
    "The signed election definition gives the column order for each contest. Use it to match each total to a ballot option or a write-in space.",
  "openCount.contest": "Contest",
  "openCount.column": "Column {number}",
  "openCount.writeIns": "Write-in votes",
  "openCount.name": "Name",
  "openCount.votes": "Votes",
  "openCount.noWriteIns": "No write-in votes were reported.",
  "openCount.empty": "The record lists no contests.",
  "openCount.digest": "Record SHA-256",
  "openCount.download": "Download signed election record",
} as const;
