// English source catalogue for the organizer workspace and voter enrollment.
// Keys are stable identifiers. `error.<code>` keys match server error codes.
export const en = {
  "area.enrollment": "Voter enrollment",
  "area.registration": "Voter registration",

  "error.invalid-file": "Choose the requested JSON file and try again.",
  "error.invalid-roster":
    "Ask the issuer to check voter IDs, account matches and duplicate entries.",
  "error.invalid-roster-signature": "This file wasn’t signed by the expected roster issuer.",
  "error.wrong-roster-scope": "This roster belongs to a different election, policy or service.",
  "error.wrong-ballot-style": "The district or ballot style does not match this election.",
  "error.roster-already-set": "This election already has a signed list. Refresh to see it.",
  "error.incomplete-roster": "Everyone on the signed list must finish enrollment before review.",
  "error.approval-required":
    "Choose the reviewer’s approval for this exact list. Request a new review if the list changed.",
  "error.invalid-approval": "The independent reviewer’s signature could not be verified.",
  "error.invalid-reference": "Ask the voter for their account code and paste the entire code.",
  "error.invalid-window": "Choose a future opening time and a later closing time.",
  "error.invalid-title":
    "Use a short election title with simple English letters, numbers and punctuation.",
  "error.invalid-contests":
    "Each question needs a distinct title and 2 to 31 different choices. Use simple English text and leave out the automatic blank option.",
  "error.invalid-label": "Choose a short, unique label for this voter.",
  "error.duplicate-label": "That label is already on your roster. Check the existing invitation.",
  "error.invalid-invite":
    "This link has been used or withdrawn. Ask the organizer if you need a new one.",
  "error.invite-expired": "This invitation has expired. Ask the organizer for a new link.",
  "error.pending-invites":
    "Wait for the remaining voters to enroll or withdraw their unused invitations.",
  "error.stale-revision":
    "The roster changed. Go back and review the latest list before locking it.",
  "error.empty-roll": "At least one invited voter must finish setting up a key.",
  "error.enrollment-closed": "The enrollment period has ended.",
  "error.challenge-expired": "Your setup timed out. Try again with the original invitation.",
  "error.fresh-sign-in-required":
    "Sign out and sign in again to confirm this sensitive action. Your roster has been saved.",
  "error.sign-in-required": "Your session has ended. Reload the page to sign in.",
  "error.passphrase-too-short": "Use at least 12 characters. A few unrelated words work well.",
  "error.slow-down": "Please wait a minute before trying again.",
  "error.no-passkeys": "Open this page in a current browser that supports passkeys.",
  "error.cancelled": "Your passkey prompt was cancelled. You can try again.",
  "error.no-backup": "Save your voting key before enrolling.",
  "error.password-mismatch": "The passphrases differ. Enter the same one twice.",
  "error.fallback": "We couldn’t complete that step. Please try again or return to your elections.",

  "progress.opening": "Opening SafeVote…",
  "progress.creatingKey": "Creating a key on this device…",

  "account.myCode": "My code",
  "account.signOut": "Sign out",

  "welcome.voter.eyebrow": "For voters",
  "welcome.voter.title": "Get your account code.",
  "welcome.voter.lead":
    "Your election team uses this code to make sure only your account can open the invitation.",
  "welcome.voter.step.signIn": "Sign in or create an account",
  "welcome.voter.step.share": "Share your code privately",
  "welcome.voter.step.wait": "Wait for your invitation",
  "welcome.voter.panel.title": "Your voter account",
  "welcome.voter.panel.body":
    "Use your screen lock or security key. You’ll make a separate voting key when the invitation arrives.",
  "welcome.organizer.eyebrow": "For organizers",
  "welcome.organizer.title": "Run a vote people can check.",
  "welcome.organizer.lead":
    "Set up a practice election. Voters can take part from home and check their receipt after the count.",
  "welcome.organizer.step.ballot": "Write the ballot",
  "welcome.organizer.step.invite": "Invite eligible voters",
  "welcome.organizer.step.lock": "Lock the list for the election team",
  "welcome.organizer.panel.title": "Your election workspace",
  "welcome.organizer.panel.body":
    "Use your device’s screen lock or a security key. Your organizer account stays separate from voting.",
  "welcome.createAccount": "Create account with a passkey",
  "welcome.signIn": "Sign in with a passkey",
  "welcome.google": "Continue with Google",
  "welcome.recovery":
    "Keep access to your passkey. If you lose it, this workspace has no account reset yet.",

  "nav.allElections": "All elections",
  "nav.backToElections": "Back to elections",

  "code.title": "Your account code",
  "code.share.issuer":
    "Share this code privately with the person preparing the signed voter list. It lets the election team check your account when you enroll.",
  "code.share.organizer":
    "Share this code privately with the organizer. It lets the election team check your account when you enroll.",
  "code.copy": "Copy account code",
  "code.copied": "Copied",
  "code.note":
    "This code identifies your account here. A separate invitation and voting key are still required.",

  "state.frozen": "Roster locked",
  "state.draft": "Enrolling",

  "list.title": "Your elections",
  "list.new": "New election",
  "list.empty.title": "Plan your first election",
  "list.empty.body":
    "Start with the ballot and voting dates. You’ll add voters before you hand the election over to the people running the count.",
  "list.create": "Create election",
  "list.row.summary": "Opens {start, datetime} · {enrolled} enrolled",
  "list.row.open": "Open",

  "ballot.opens": "Opens {when, datetime}",
  "ballot.closes": "Closes {when, datetime}",
  // Mirrors the label remote/protocol.ts appends to every contest.
  "ballot.blank": "Leave blank",

  "editor.title": "Create an election",
  "editor.lead":
    "Set the ballot and the voting window. You can review everything before you start inviting people.",
  "editor.name.label": "Election name",
  "editor.name.placeholder": "Cedar County practice election",
  "editor.opens.label": "Voting opens",
  "editor.closes.label": "Voting closes",
  "editor.timeZone": "Times are shown in {zone}. Lock the voter list before voting opens.",
  "editor.question.legend": "Choose one",
  "editor.question.label": "Question or office",
  "editor.question.placeholder": "Should the library open on Sundays?",
  "editor.choices.label": "Choices, one per line",
  "editor.choices.placeholder": "Yes\nNo",
  "editor.question.remove": "Remove question",
  "editor.blankNote": "Every question also lets a voter leave it blank.",
  "editor.question.add": "Add another question",
  "editor.review": "Review election",
  "editor.fixedNote": "This ballot and schedule will be fixed once you create the election.",
  "editor.create": "Create election",
  "editor.edit": "Edit",

  "invite.ready.title": "Invitation ready",
  "invite.ready.bound":
    "Only the selected account can use this link. It expires {expires, datetime}.",
  "invite.ready.open":
    "Send this private link directly to the intended voter. Anyone who gets it first can use it. It expires {expires, datetime}.",
  "invite.link.label": "One-time invitation",
  "invite.link.copy": "Copy link",
  "invite.link.copied": "Copied",
  "invite.link.manual": "Select and copy the link",
  "invite.link.once": "This is the only time we show the link. If it’s lost, issue a new one.",
  "invite.label.label": "Voter label",
  "invite.label.placeholder": "For example, Member 042",
  "invite.label.help":
    "Use a unique reference you can check against your list. It stays out of the public count.",
  "invite.code.label": "Voter’s account code · optional on this device",
  "invite.code.help":
    "Send the sign-up link first. Ask the voter to share their account code privately. Leave this empty only for a practice link that anyone can use.",
  "invite.signUp.copy": "Copy voter sign-up link",
  "invite.signUp.copied": "Sign-up link copied",
  "invite.create": "Create invitation",
  "invite.refresh": "Refresh list",

  "roster.scope": "District {district} · Ballot {style}",
  "roster.request.body":
    "Give the request to the person who checks eligibility. They’ll use the ballot and dates to prepare a signed voter list.",
  "roster.request.download": "Download roster request",
  "roster.request.register":
    "Voters can get an account code at {url}. Share it privately with the person preparing the list.",
  "roster.file.label": "Signed voter list",
  "roster.file.help":
    "You can use one signed list for this election. Check the district and ballot before importing.",
  "roster.import": "Import signed list",
  "roster.verified":
    "The issuer’s signature was verified. Only the account assigned to each voter ID can use its invitation.",
  "roster.missing.title": "Still to invite",

  "seat.expired": "Expired",
  "seat.waiting": "Waiting",
  "seat.enrolled": "Enrolled",
  "seat.withdrawn": "Withdrawn",
  "seat.reissue": "New link",
  "seat.reissue.confirm": "Cancel the old invitation and create a new one?",
  "seat.withdraw": "Withdraw",
  "seat.withdraw.confirm.signed":
    "Withdraw the current invitation or key for {label}? They must enroll again before you can lock the list.",
  "seat.withdraw.confirm.open":
    "Withdraw the current invitation or key for {label}? It will stop working.",

  "detail.voters.title": "Voter list",
  "detail.ended.title": "Enrollment ended",
  "detail.ended.body":
    "This list was never locked. Create a new election with a later opening time.",
  "detail.before.title": "Before voting opens",
  "detail.before.signed.ready":
    "Send the list and ballot for independent review. You’ll need the reviewer’s approval to finish.",
  "detail.before.signed.waiting":
    "Every person on the signed list must finish setting up their key. They can still choose whether to vote.",
  "detail.before.invited":
    "Wait for outstanding invitations or withdraw them before locking the list.",
  "detail.before.ready":
    "Confirm that the right people are enrolled. Locking the list ends registration.",
  "detail.before.empty": "Invite at least one person and let them finish enrollment.",
  "detail.before.review": "Review and lock list",
  "detail.frozen.title": "Ready for the election team",
  "detail.frozen.body":
    "The roster is locked. Give the team the downloaded ballot and public keys. Confirm this code with them separately.",
  "detail.frozen.download": "Download election package",
  "detail.frozen.note.reviewed":
    "The team should compare the package with the reviewer’s signed approval before setup. The team must still set up the election and distribute the voting link. This code only checks the package.",
  "detail.frozen.note":
    "The team must still set up the election and distribute the voting link. This code only checks the package.",
  "detail.preview.title": "Ballot preview",

  "lock.title": "Lock the voter list?",
  "lock.lead":
    "You won’t be able to change the roster after this step. Check the ballot and everyone who can vote.",
  "lock.enrolled.title": "Enrolled voters",
  "lock.review.title": "Independent review",
  "lock.review.scope": "District {district} · Ballot {style} · Revision {revision}",
  "lock.review.body":
    "Send this file privately to the reviewer. They’ll check the issuer’s list and the exact ballot and keys. If enrollment changes, request a new review.",
  "lock.review.download": "Download review packet",
  "lock.approval.label": "Reviewer’s approval",
  "lock.confirm": "Lock voter list",
  "lock.back": "Back to roster",

  "join.signIn.title": "Sign in to enroll",
  "join.signIn.body":
    "Use the account whose code you gave the election team. You’ll need both that account and this invitation.",
  "join.signIn.action": "Sign in with a passkey",
  "join.signIn.otherTab": "Open sign-in in another tab",
  "join.signIn.check": "Check sign-in",

  "enroll.eyebrow": "Invitation to vote",
  "enroll.schedule": "Voting opens {start, datetime}. Set up your key by {expires, datetime}.",
  "enroll.done.title": "You’re on the voter list",
  "enroll.done.body":
    "Keep your key and passphrase. The election team will provide the voting link and election code before voting opens. You haven’t cast a ballot yet.",
  "enroll.key.title": "Make your voting key",
  "enroll.key.body":
    "Choose a long passphrase and save the encrypted file. You’ll need both when voting opens. After that you can use a passkey on supported devices.",
  "enroll.pass.label": "Passphrase, at least 12 characters",
  "enroll.repeat.label": "Repeat passphrase",
  "enroll.key.create": "Create voting key",
  "enroll.backup.title": "Keep a recovery copy",
  "enroll.backup.body":
    "Save this file somewhere private. Keep the passphrase separately. The organizer receives only your public key and proof you hold it.",
  "enroll.backup.download": "Download encrypted key",
  "enroll.backup.confirm": "I saved the file and can retrieve my passphrase.",
  "enroll.finish": "Finish enrollment",
} as const;
