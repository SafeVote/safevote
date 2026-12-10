// English source catalogue for the organizer workspace and voter enrollment.
// Keys are stable identifiers. `error.<code>` keys match server error codes.
//
// One word for each thing, as docs/glossary.md fixes them:
//   voter list     what the organizer builds, reviews and locks
//   signed roster  the issuer’s signed file, in the signed workflow only
//   sign up        make a voter account and get its account code
//   enroll         use an invitation to put a voting key on the voter list
//   check code     the 64 characters that identify a locked election package
//   election code  what voters later get from the election team, never made here
// The words for the voting key, its file and its passphrase are those of the
// voting site in voter.ts.
import { englishBlank } from "../../blank-labels.ts";

export const en = {
  "page.title": "SafeVote · {title}",
  "page.skip": "Skip to main content",
  "page.practice": "Practice only",
  "page.footer": "Use fictional people and elections. Keep invitation links private.",
  "page.account": "Account",

  "area.workspace": "Election workspace",
  "area.enrollment": "Voter enrollment",
  "area.registration": "Voter sign-up",

  "error.invalid-roster":
    "This signed roster can’t be used. Ask the issuer to check the voter IDs, the account codes and any repeated entries, then send a new file.",
  "error.invalid-roster-signature":
    "This file wasn’t signed by the issuer this service expects. Choose the signed roster the issuer sent for this election.",
  "error.wrong-roster-scope":
    "This signed roster was made for a different election or service. Ask the issuer for one made from this election’s roster request.",
  "error.wrong-ballot-style":
    "The district or ballot in this signed roster does not match this election.",
  "error.roster-already-set": "This election already has a signed roster. It is shown here now.",
  "error.roster-required": "Import the signed roster first. Voters can be invited once it is here.",
  "error.roster-policy-required":
    "This SafeVote service isn’t set up for signed rosters, so that step can’t be done here.",
  "error.incomplete-roster":
    "Everyone on the signed roster must finish enrolling before the review.",
  "error.approval-required":
    "Choose the reviewer’s approval file for this exact voter list. If the list changed after the review, ask for a new review.",
  "error.invalid-approval":
    "The reviewer’s signature on this file could not be verified. Check that it is the approval for the review packet you sent.",
  "error.invalid-reference":
    "That account code isn’t complete. Ask the voter for their account code and paste all of it.",
  "error.invalid-window": "Choose an opening time in the future and a closing time after it.",
  "error.invalid-title":
    "Use plain English letters, numbers and punctuation in the election name. Accented letters, emoji and curly quotes can’t be used yet.",
  "error.invalid-contests":
    "Check each question. It needs its own wording and 2 to 31 different choices, in plain English letters, numbers and punctuation.",
  "error.blank-choice":
    "One of your choices reads as “Leave blank”. Take it out. Every question already lets a voter leave it blank.",
  "error.invalid-label": "That label can’t be used. Type it again, using 128 characters or fewer.",
  "error.duplicate-label": "That label or account code is already on the voter list.",
  "error.ineligible-voter":
    "This voter isn’t on the signed roster for this election, or the account doesn’t match.",
  "error.seat-unavailable":
    "This voter’s status has just changed. The voter list now shows the latest.",
  "error.invalid-invite":
    "This invitation can’t be used. It may have been used already, replaced or withdrawn. Ask your organizer for a new one.",
  "error.invite-expired":
    "This invitation has expired. Ask your organizer whether you can still get a new one.",
  "error.pending-invites":
    "Some invited voters haven’t enrolled yet. Wait for them, or withdraw the invitations that won’t be used.",
  "error.stale-revision":
    "The voter list changed while you were reviewing it. Review the latest list before you lock it.",
  "error.empty-roll":
    "Nobody has enrolled yet. At least one invited voter must finish before you can lock the voter list.",
  "error.enrollment-closed": "Enrollment has ended for this election.",
  "error.election-frozen": "The voter list for this election is already locked.",
  "error.not-frozen":
    "The voter list isn’t locked yet. The election package can be downloaded once you lock it.",
  "error.invalid-history":
    "The record of changes to this election doesn’t add up, so SafeVote stopped. Don’t rely on this election until the person who runs this SafeVote service has looked at it.",
  "error.invalid-frozen-roll":
    "The locked voter list kept for this election doesn’t match its check code, so the election package can’t be downloaded. Tell the person who runs this SafeVote service.",
  "error.invalid-bundle":
    "The election package kept for this election is damaged, so it can’t be downloaded. Tell the person who runs this SafeVote service.",
  "error.challenge-expired": "That step timed out. Try again with the same invitation.",
  "error.key-already-used":
    "This voting key has been used before and can’t be enrolled again. Open your invitation again and make a new key.",
  "error.invalid-stored-roll":
    "A voting key in the saved voter list is missing or damaged. The list cannot be locked. Tell the person who runs this SafeVote service.",
  "error.invalid-voter-key":
    "This voting key isn’t in the form SafeVote enrolls. Open your invitation again and make a new key.",
  "error.invalid-proof":
    "We couldn’t confirm that this device holds that voting key, so it wasn’t enrolled. Try again with the same invitation.",
  "error.fresh-sign-in-required":
    "Sign in again to lock the voter list. Locking needs a sign-in from the last 15 minutes. Nothing has been locked, and your voter list is unchanged.",
  "error.sign-in-required":
    "You’ve been signed out. Sign in again to carry on. Everything you typed is still here.",
  "error.already-signed-in":
    "This browser is already signed in to an account, so no new account was made. Reload this page to open it.",
  "error.passkey-step-expired":
    "That passkey step timed out before it finished. Try again. If this keeps happening, check that this browser allows cookies for this site.",
  "error.unknown-passkey":
    "No account here uses that passkey. Choose a different passkey, or create an account.",
  "error.passkey-refused":
    "We couldn’t verify what that passkey sent, so nothing was changed. Try again, or use a different passkey.",
  "error.passphrase-too-short": "Use at least 12 characters for your passphrase.",
  "error.slow-down":
    "That was a lot of requests in a short time. Wait a minute, then try again. Nothing you typed is lost.",
  "error.starting": "SafeVote is still starting. Wait a moment, then try again.",
  "error.invalid-request": "We couldn’t read what this page sent. Reload the page and try again.",
  "error.request-too-large":
    "That is more than SafeVote accepts at once. If you chose a file, check that it is the right one.",
  "error.wrong-host":
    "This page was opened at an address this SafeVote service doesn’t answer to. Open SafeVote again from the address you were given.",
  "error.wrong-origin":
    "We couldn’t confirm that this request came from this page, so it was refused. Reload the page and try again.",
  "error.request-failed":
    "Something went wrong at SafeVote’s end, not with what you entered. Wait a moment, then try again. If it keeps happening, tell the person who runs this SafeVote service.",
  "error.election-limit-reached":
    "This account has created as many elections as it is allowed, and elections can’t be deleted. Ask the person who runs this SafeVote service to raise the limit.",
  "error.invitation-limit-reached":
    "This election has used every invitation link it is allowed, counting replaced links. Ask the person who runs this SafeVote service to raise the limit.",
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
  "error.missing-key":
    "This page no longer has your voting key. Open your invitation again and make a new key.",
  "error.unmounted-field":
    "This form is no longer available. Reopen the page and check what was saved.",
  "error.no-backup": "Save your voting key file first.",
  "error.password-mismatch": "The passphrases differ. Enter the same passphrase twice.",
  "error.fallback": "We couldn’t complete that step. Please try again.",

  "form.problems": {
    one: "{count} thing needs fixing. It is marked above.",
    other: "{count} things need fixing. Each one is marked above.",
  },

  "progress.opening": "Opening SafeVote…",
  "progress.passkey": "Waiting for your passkey…",
  "progress.google": "Opening Google sign-in…",
  "progress.signingOut": "Signing out…",
  "progress.elections": "Opening your elections…",
  "progress.election": "Opening the election…",
  "progress.code": "Getting your account code…",
  "progress.creating": "Creating the election…",
  "progress.inviting": "Creating invitation {done} of {total}…",
  "progress.reissuing": "Making a new link for {label}…",
  "progress.withdrawing": "Withdrawing {label}…",
  "progress.request": "Preparing the roster request…",
  "progress.importing": "Checking the signed roster…",
  "progress.review": "Opening the review…",
  "progress.packet": "Preparing the review packet…",
  "progress.locking": "Locking the voter list…",
  "progress.package": "Preparing the election package…",
  "progress.invitation": "Opening your invitation…",
  "progress.creatingKey": "Creating your voting key on this device…",
  "progress.enrolling": "Adding you to the voter list…",

  "status.copied": "Copied.",
  "status.downloaded": "Your browser is saving {file}. Look for it in your downloads.",

  "session.signIn": "Sign in again",
  "session.signIn.lock": "Sign in and lock voter list",
  "session.google": "Sign in again with Google",
  "session.retry": "Try again",
  "open.problem.title": "This page didn’t open",
  "session.switched":
    "You signed in to a different account, so your last step was not carried out. These are this account’s elections.",

  "account.myCode": "My code",
  "account.signOut": "Sign out",

  "welcome.voter.eyebrow": "For voters",
  "welcome.voter.title": "Get your account code.",
  "welcome.voter.lead":
    "Your organizer uses this code to make sure only you can use your invitation.",
  "welcome.voter.step.signIn": "Create an account or sign in",
  "welcome.voter.step.share": "Send your account code to your organizer privately",
  "welcome.voter.step.wait": "Open the invitation they send you",
  "welcome.voter.panel.title": "Your voter account",
  "welcome.voter.panel.body":
    "Use your screen lock or security key. You’ll make a separate voting key when the invitation arrives.",
  "welcome.voter.recovery":
    "Keep access to your passkey. If you lose it, there is no account reset yet.",
  "welcome.organizer.eyebrow": "For organizers",
  "welcome.organizer.title": "Run a vote people can check.",
  "welcome.organizer.lead":
    "Set up a practice election. Voters can take part from home and check their receipt after the count.",
  "welcome.organizer.step.ballot": "Write the ballot",
  "welcome.organizer.step.invite": "Invite eligible voters",
  "welcome.organizer.step.lock": "Lock the voter list for the election team",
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
  "code.lead": "This code ties your invitation to your account, so nobody else can use it.",
  "code.copy": "Copy account code",
  "code.copied": "Copied",
  "code.blocked":
    "Copying is blocked in this browser. Select the code and copy it with your keyboard or the menu.",
  "code.note": "The code only identifies your account on this site. It can’t be used to vote.",
  "code.next.title": "What happens next",
  "code.share.issuer": "Send the code privately to the person preparing the signed roster.",
  "code.share.organizer": "Send the code to your organizer in a private message.",
  "code.next.wait": "Wait for your invitation link. It comes in a separate message.",
  "code.next.open":
    "Open the invitation and sign in with this same account. You’ll then make your voting key.",

  "state.frozen": "Voter list locked",
  "state.draft": "Enrolling",
  "state.ended": "Enrollment ended",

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
  "review.voters": "Voter list",
  "review.handles": "Check each public voter ID and its ballot style against your approved list.",
  "review.style": "Ballot style · {style}",
  "review.codes": "Election checks",
  "review.compare": "Compare all three codes with your independent copy before approving.",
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
  "list.new": "New election",
  "list.empty.title": "Plan your first election",
  "list.empty.body":
    "Start with the ballot and the voting dates. Then invite your voters, and lock the voter list before you hand the election to the people who run the count.",
  "list.create": "Create election",
  "list.row.summary": {
    one: "<line>Opens {start, datetime}</line><line>{count} voter enrolled</line>",
    other: "<line>Opens {start, datetime}</line><line>{count} voters enrolled</line>",
  },
  "list.row.open": "Open",
  "list.row.openNamed": "Open {title}",

  "ballot.opens": "Opens {when, datetime}",
  "ballot.closes": "Closes {when, datetime}",
  // Mirrors the label remote/platform.ts appends to every contest.
  // Isolated declaration emit needs the type of an imported value.
  "ballot.blank": englishBlank as typeof englishBlank,

  "editor.title": "Create an election",
  "editor.lead":
    "Set the ballot and the voting dates. You’ll check everything before the election is created.",
  "editor.name.label": "Election name",
  "editor.name.help": "Voters see this name on their invitation and on their ballot.",
  "editor.name.missing": "Enter a name for the election.",
  "editor.name.plain":
    "Use plain English letters, numbers and punctuation in the election name. Accented letters, emoji and curly quotes can’t be used yet.",
  "editor.opens.label": "Voting opens",
  "editor.opens.missing": "Enter the date and time voting opens.",
  "editor.opens.past": "Choose an opening time in the future.",
  "editor.closes.label": "Voting closes",
  "editor.closes.missing": "Enter the date and time voting closes.",
  "editor.closes.early": "Choose a closing time after the opening time.",
  "editor.timeZone": "Times are shown in {zone}. Lock the voter list before voting opens.",
  "editor.question.legend": "Question {number}",
  "editor.question.label": "Question or office",
  "editor.question.help": "For example: Should the library open on Sundays?",
  "editor.question.missing": "Enter the question or office for question {number}.",
  "editor.question.repeated":
    "Question {number} has the same wording as an earlier question. Give each question its own.",
  "editor.question.plain":
    "Use plain English letters, numbers and punctuation in question {number}. Accented letters, emoji and curly quotes can’t be used yet.",
  "editor.choices.label": "Choices, one per line",
  "editor.choices.help": "For example, Yes on the first line and No on the second.",
  "editor.choices.few": "Question {number} needs at least 2 choices, each on its own line.",
  "editor.choices.many": "Question {number} can have at most 31 choices.",
  "editor.choices.repeated":
    "Question {number} lists “{choice}” more than once. List each choice once.",
  "editor.choices.blank":
    "Take “Leave blank” out of question {number}. It is added to every question for you.",
  "editor.choices.plain":
    "Use plain English letters, numbers and punctuation in the choices for question {number}. Accented letters, emoji and curly quotes can’t be used yet.",
  "editor.choices.total":
    "This ballot has too many choices altogether. Remove a question or some choices.",
  "editor.question.remove": "Remove question {number}",
  "editor.blankNote": "Every question also lets a voter leave it blank.",
  "editor.question.add": "Add another question",
  "editor.question.limit": "An election can have up to 16 questions.",
  "editor.review": "Review election",
  "editor.check.title": "Check your election",
  "editor.fixedNote":
    "The ballot and the voting dates can’t be changed after you create the election.",
  "editor.create": "Create election",
  "editor.edit": "Edit",

  "invite.title": "Add voters",
  "invite.lines.label": "Voters to invite, one per line",
  "invite.lines.help":
    "Give each voter a label you can check against your own list, such as Member 041. Labels stay private and out of the public count.",
  "invite.code.help":
    "To make a link only one person can use, add their account code after the label, with a comma between them. Voters get their account code from the sign-up page. Without a code, whoever opens the link first can use it, so keep that for practice.",
  "invite.signUp.copy": "Copy voter sign-up link",
  "invite.signUp.copied": "Sign-up link copied",
  "invite.signUp.blocked": "Copying is blocked in this browser. The sign-up page is {url}",
  "invite.create": "Create invitations",
  "invite.created": {
    one: "{count} invitation created. Its link is in the voter list. Send it privately to that voter.",
    other:
      "{count} invitations created. Their links are in the voter list. Send each one privately to the voter it names.",
  },
  "invite.partial": {
    one: "{count} invitation was created. The lines still in the box were not.",
    other: "{count} invitations were created. The lines still in the box were not.",
  },
  "invite.problem.empty": "Enter at least one voter label.",
  "invite.problem.long": "Line {line} is too long for a label. Use 128 characters or fewer.",
  "invite.problem.noLabel":
    "Line {line} has an account code but no label. Put a label before the code.",
  "invite.problem.code":
    "Line {line}, “{label}”: the account code isn’t complete. Paste all 43 characters.",
  "invite.problem.repeated":
    "Lines {first} and {line} have the same label, “{label}”. Give each voter their own.",
  "invite.problem.repeatedCode":
    "Lines {first} and {line} have the same account code. Each voter needs their own.",
  "invite.problem.taken": "Line {line}, “{label}”, is already on the voter list.",
  "invite.problem.more": {
    one: "{count} more line has a problem.",
    other: "{count} more lines have problems.",
  },
  "invite.fail.duplicate": "“{label}” or their account code is already on the voter list.",
  "invite.fail.label":
    "“{label}” can’t be used as a label. Type it again, using 128 characters or fewer.",
  "invite.fail.code":
    "The account code for “{label}” isn’t complete. Ask the voter for their code and paste all of it.",
  "invite.fail.other": "We couldn’t create the invitation for “{label}”. Try again.",
  "invite.link.label": "Invitation link for {label}",
  "invite.link.bound":
    "Only this voter’s account can use the link. It works once and expires {expires, datetime}.",
  "invite.link.open":
    "Whoever opens the link first can use it, so send it only to this voter. It works once and expires {expires, datetime}.",
  "invite.link.copy": "Copy link",
  "invite.link.copyNamed": "Copy link for {label}",
  "invite.link.copied": "Copied",
  "invite.link.blocked":
    "Copying is blocked in this browser. The link is selected. Copy it with your keyboard or the menu.",
  "invite.link.once":
    "Links are shown only until you leave this page. If one is lost, use New link to replace it.",
  "invite.link.gone":
    "The links you made earlier aren’t shown again. If a waiting voter needs theirs, use New link to replace it.",
  "invite.copyAll": "Copy all links",
  "invite.copyAll.done": {
    one: "{count} link copied with its label.",
    other: "{count} links copied, each with its label.",
  },
  "invite.copyAll.blocked":
    "Copying is blocked in this browser. Copy each link from the voter list instead.",

  "roster.title": "Signed roster",
  "roster.scope": "District {district}\u00a0· Ballot {style}",
  "roster.who.summary": "Who does what?",
  "roster.who.organizer": "You, the organizer, set up the ballot and invite the voters.",
  "roster.who.issuer": "The issuer decides who may vote and signs the roster.",
  "roster.who.reviewer":
    "The reviewer independently checks the voter list and the ballot, and signs an approval before you lock.",
  "roster.who.team": "The election team runs voting and the count.",
  "roster.request.body":
    "Download the roster request and give it to the issuer. It tells them exactly which election, ballot and dates the roster is for.",
  "roster.request.download": "Download roster request",
  "roster.request.register":
    "Each voter gets an account code at {url} and gives it privately to the issuer.",
  "roster.file.label": "Signed roster file",
  "roster.file.help":
    "Choose the file the issuer sent back. Only one signed roster can be imported for this election, so check the district and ballot first.",
  "roster.file.missing": "Choose the signed roster file the issuer sent you.",
  "roster.import": "Import signed roster",
  "roster.verified":
    "The signed roster is imported and the issuer’s signature was verified. Each invitation works only for the account the issuer assigned to that voter ID.",
  "roster.missing.title": "Still to invite",
  "roster.invite.one": "Create invitation",
  "roster.invite.named": "Create invitation for {label}",
  "roster.invite.all": "Create all invitations",

  "seat.expired": "Expired",
  "seat.waiting": "Waiting",
  "seat.enrolled": "Enrolled",
  "seat.withdrawn": "Withdrawn",
  "seat.reissue": "New link",
  "seat.reissue.named": "New link for {label}",
  "seat.reissue.title": "Make a new link for {label}?",
  "seat.reissue.body":
    "The link you already sent stops working as soon as the new one is made. Send the new link to {label} privately.",
  "seat.reissue.yes": "Make new link",
  "seat.reissue.no": "Keep the current link",
  "seat.reissue.done": "New link ready for {label}. The old link no longer works.",
  "seat.reissue.late":
    "{label} is no longer waiting, so no new link was made. The voter list now shows the latest.",
  "seat.withdraw": "Withdraw",
  "seat.withdraw.named": "Withdraw {label}",
  "seat.withdraw.title": "Withdraw {label}?",
  "seat.withdraw.body.enrolled":
    "{label} is enrolled. Withdrawing removes their voting key from the voter list, so they can no longer vote with it.",
  "seat.withdraw.body.invited": "The invitation link you sent {label} will stop working.",
  "seat.withdraw.body.undo":
    "This cannot be undone. To let {label} vote after all, you would send a new invitation and they would make a new voting key.",
  "seat.withdraw.body.signed":
    "{label} stays on the signed roster, so you cannot lock the voter list until they enroll again.",
  "seat.withdraw.yes": "Withdraw {label}",
  "seat.withdraw.no": "Keep {label}",
  "seat.withdraw.done": "{label} was withdrawn.",

  "detail.schedule": "Voting opens {start, datetime} and closes {stop, datetime}.",
  "detail.voters.title": "Voter list",
  "detail.voters.empty": "Nobody is on the voter list yet.",
  "detail.voters.updates": "This list updates by itself as voters enroll.",
  "detail.voters.offline":
    "We can’t reach SafeVote right now, so this list may be out of date. It will update by itself when the connection returns.",
  "detail.voters.add": "Add voters",
  "detail.live.enrolled": {
    one: "{labels, list} has enrolled.",
    other: "{labels, list} have enrolled.",
  },
  "detail.ended.schedule": "Voting was due to open {start, datetime}.",
  "detail.ended.title": "Enrollment ended",
  "detail.ended.body":
    "The voter list was not locked before voting was due to open, so this election can’t be used. Create a new election with a later opening time.",
  "detail.before.title": "Before voting opens",
  "detail.next.add": "Add your voters",
  "detail.before.empty":
    "Create an invitation for each person who may vote, then send them their link.",
  "detail.next.waiting": {
    one: "Wait for {count} voter to enroll",
    other: "Wait for {count} voters to enroll",
  },
  "detail.before.invited":
    "Send each waiting voter their invitation link. Withdraw an invitation that won’t be used. You can lock the voter list once nobody is waiting.",
  "detail.next.lock": "Review and lock the voter list",
  "detail.before.ready":
    "Everyone you invited has enrolled. Check that the right people are on the list, then lock it. Locking cannot be undone.",
  "detail.before.signed.ready":
    "Everyone on the signed roster has enrolled. Send the voter list and ballot for independent review. You’ll need the reviewer’s approval to lock.",
  "detail.next.roster": "Import the signed roster",
  "detail.before.signed.roster":
    "The issuer decides who may vote. Send them the roster request, then import the signed roster they return.",
  "detail.next.invite": {
    one: "Invite {count} more person from the signed roster",
    other: "Invite {count} more people from the signed roster",
  },
  "detail.before.signed.waiting":
    "Everyone on the signed roster must enroll before the voter list can be reviewed. They still choose whether to vote.",
  "detail.before.deadline": "Lock the voter list before voting opens on {start, datetime}.",
  "detail.before.review": "Review and lock voter list",
  "detail.frozen.title": "Ready for the election team",
  "detail.frozen.body": {
    one: "The voter list is locked with {count} voter. Nobody can be added or removed now.",
    other: "The voter list is locked with {count} voters. Nobody can be added or removed now.",
  },
  "detail.frozen.steps.download":
    "Download the election package. It holds the ballot and the public half of each enrolled voter’s voting key. It holds no names and no labels.",
  "detail.frozen.download": "Download election package",
  "detail.frozen.steps.give":
    "Give the package to the election team, the people who run voting and the count.",
  "detail.frozen.steps.code":
    "Tell them this check code separately, for example by phone. It lets them confirm the package is the one you locked.",
  "detail.frozen.code.copy": "Copy check code",
  "detail.frozen.code.copied": "Copied",
  "detail.frozen.code.blocked":
    "Copying is blocked in this browser. Select the check code and copy it with your keyboard or the menu.",
  "detail.frozen.steps.team":
    "The election team sets up voting, then sends every voter the voting link and the election code.",
  "detail.frozen.note": "The check code is not the election code. Voters never need it.",
  "detail.frozen.note.reviewed":
    "The team should compare the package with the reviewer’s signed approval before they set up voting.",
  "detail.preview.title": "Ballot",

  "lock.title": "Lock the voter list?",
  "lock.lead":
    "Check the ballot and everyone who can vote. Once the list is locked, it stays locked.",
  "lock.final.title": "Locking cannot be undone",
  "lock.final.body":
    "After this, nobody can be added to the voter list, withdrawn from it or given a new voting key. The ballot and the voting dates stay exactly as shown here.",
  "lock.summary": {
    one: "You are locking the voter list for {title} with {count} voter.",
    other: "You are locking the voter list for {title} with {count} voters.",
  },
  "lock.ballot.title": "Ballot",
  "lock.enrolled.title": {
    one: "{count} voter who can vote",
    other: "{count} voters who can vote",
  },
  "lock.withdrawn": {
    one: "{count} withdrawn person is left out.",
    other: "{count} withdrawn people are left out.",
  },
  "lock.review.title": "Independent review",
  "lock.review.scope": "District {district}\u00a0· Ballot {style}\u00a0· Revision {revision}",
  "lock.review.body":
    "Download the review packet and send it privately to the reviewer. They check the issuer’s signed roster, the ballot and the voting keys, then send you an approval file. If the voter list changes, ask for a new review.",
  "lock.review.download": "Download review packet",
  "lock.approval.label": "Reviewer’s approval",
  "lock.approval.help": "Choose the approval file the reviewer sent you for this voter list.",
  "lock.approval.missing": "Choose the approval file the reviewer sent you.",
  "lock.next.title": "What happens next",
  "lock.next.download": "You download the election package.",
  "lock.next.give":
    "You give it to the election team, the people who run voting and the count, and tell them its check code separately.",
  "lock.next.team":
    "The election team sets up voting, then sends every voter the voting link and the election code.",
  "lock.agree": {
    one: "I checked the ballot and this list of {count} voter. I understand that locking cannot be undone.",
    other:
      "I checked the ballot and this list of {count} voters. I understand that locking cannot be undone.",
  },
  "lock.agree.missing":
    "Confirm that you checked the ballot and the voter list. Nothing is locked until you do.",
  "lock.confirm": "Lock voter list",
  "lock.back": "Back to voter list",
  "lock.stale": "Review the latest voter list",
  "lock.done": "The voter list for {title} is locked.",

  "join.signIn.title": "Sign in to enroll",
  "join.signIn.body":
    "This invitation works only with the account whose code you gave your organizer. Sign in to that account to continue.",
  "join.signIn.action": "Sign in with a passkey",
  "join.signIn.other":
    "Use Google to sign in? Open the sign-up page in another tab, sign in there, then come back to this tab.",
  "join.signIn.otherTab": "Open sign-in in another tab",
  "join.signIn.check": "I’ve signed in. Continue",
  "join.problem.invalid.title": "This invitation can’t be used",
  "join.problem.invalid.body":
    "It may have been used already, or your organizer replaced or withdrew it. Ask your organizer for a new invitation.",
  "join.problem.used":
    "If you already finished enrolling with this invitation, you don’t need it again. Keep your voting key file and your passphrase for when voting opens.",
  "join.problem.account":
    "This invitation also works with one account only. If you have more than one account here, sign in with the one whose code you gave your organizer.",
  "join.problem.switch": "Sign in with a different account",
  "join.problem.expired.title": "This invitation has expired",
  "join.problem.expired.body":
    "An invitation stops working after seven days, and when voting opens. Ask your organizer whether you can still get a new one.",
  "join.problem.closed.title": "Enrollment has ended",
  "join.problem.closed.body":
    "The voter list for this election can no longer change. If you expected to vote, contact your organizer.",
  "join.problem.retry": "Try the invitation again",

  "enroll.eyebrow": "Invitation to vote",
  "enroll.schedule":
    "Voting opens {start, datetime} and closes {stop, datetime}. To be on the voter list, finish these two steps by {expires, datetime}.",
  "enroll.step.key": "Step 1 of 2",
  "enroll.step.save": "Step 2 of 2",
  "enroll.key.title": "Make your voting key",
  "enroll.key.body":
    "Your voting key lets you, and only you, cast your ballot in this election. It is made on this device and locked with a passphrase you choose.",
  "enroll.pass.label": "New passphrase",
  "enroll.pass.help":
    "Use at least 12 characters. Keep the passphrase in a password manager or somewhere separate from your key file.",
  "enroll.repeat.label": "Confirm passphrase",
  "enroll.show": "Show passphrase",
  "enroll.key.create": "Create key",
  "enroll.backup.title": "Save your voting key",
  "enroll.backup.body":
    "Save this encrypted file somewhere private. You’ll need it and your passphrase to vote. No one can recover a lost file or passphrase for you.",
  "enroll.backup.private":
    "The file and your passphrase stay with you. Your organizer never sees them.",
  "enroll.backup.download": "Save encrypted key",
  "enroll.backup.saved":
    "Your browser is saving {file}. Look for it in your downloads, then keep it somewhere safe.",
  "enroll.backup.confirm": "I saved the file and can find my passphrase again.",
  "enroll.backup.unconfirmed": "Confirm that you saved the file and can find your passphrase.",
  "enroll.finish": "Finish enrollment",
  "enroll.done.title": "You’re on the voter list",
  "enroll.done.body":
    "You are enrolled to vote in {title}. You haven’t cast a ballot yet. Voting comes later, on the voting site.",
  "enroll.done.hold.title": "What you have now",
  "enroll.done.hold.file": "Your voting key file, {file}. Look for it in this device’s downloads.",
  "enroll.done.hold.pass": "Your passphrase. Only you know it.",
  "enroll.done.hold.both": "You need both to vote. Keep them safe and private.",
  "enroll.done.again": "Save the key file again",
  "enroll.done.next.title": "What happens next",
  "enroll.done.next.lock": "Your organizer locks the voter list.",
  "enroll.done.next.notice":
    "Before voting opens, you get an election notice with the voting link and the election code.",
  "enroll.done.next.vote":
    "Voting opens {start, datetime} and closes {stop, datetime}. Open the voting link, choose your voting key file and enter your passphrase.",
  "enroll.done.lost":
    "Lost the file or the passphrase? Tell your organizer straight away. They can invite you again until the voter list is locked.",
  "enroll.done.close": "You can close this page.",
} as const;
