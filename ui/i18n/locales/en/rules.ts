export const en = {
  heading: "Rules for this election",
  evidence:
    "Anyone with the record can check signatures, ballot proofs and the count. Anyone may keep a copy of the encrypted ballots and their proofs. The public log shows which voter handles returned ballots and how often. The office holds the link between handles and names. An official signature identifies who attested to eligibility or a decision. Future access to the record depends on the office keeping its promise.",
  unavailableSecondDevice:
    "The election calls for a second device to check that your ballot is in the record. This app cannot run that check. This app cannot seal a ballot for this election. {a}",
  unavailableCheckWindow:
    "You would have {a} seconds after receipt to check a tracker, with a download limit of {b}. This app cannot provide that service. This app cannot seal a ballot for this election. {c}",
  unavailableOpenTally:
    "The election calls for officials to shuffle ballots and publish each ballot’s marks. An unusual combination of choices could be recognizable. This app cannot verify that count. This app cannot seal a ballot for this election. {e}",
  unknown: "This app cannot explain this rule. Voting has stopped. {a}",
  suite:
    "Ballots use 4096-bit group encryption and SHA-256. Someone who can break that encryption later could read the choices on ballots kept today.",
  mode: "This is a practice election.",
  voting: "Voting opens at {a} and stops accepting new ballots at {b}.",
  manual:
    "The rehearsal uses manual opening and closing (signed interval of 10 to 20 Unix seconds).",
  guardians:
    "The count needs {a} of {b} guardians to decrypt totals. That many cooperating guardians could also decrypt individual ballots.",
  witnesses: "The intake signs each checkpoint, and {a} of {b} witnesses must also sign.",
  canvass:
    "One canvass member signs a decision about a ballot. Closing the canvass and signing each count require {a} of {b} members.",
  "credential-types": "Allowed signing keys, in order of preference: {a}.",
  "webauthn-es256": "device passkey",
  "voter-hybrid": "device-held hybrid key",
  "voter-hybrid-prf": "passkey-derived hybrid key",
  "replacement-reissue":
    "Voting again requires the issuer and reviewer to approve a replacement key.",
  "replacement-last-counts": "You may vote again before close. Your last eligible ballot counts.",
  "replacement-none": "Only one ballot per voter handle can be admitted.",
  precedence: "No voting channel has declared priority over another.",
  "acceptance-auto": "An admitted ballot is eligible for counting unless the canvass rejects it.",
  "acceptance-reviewed": "A ballot needs an explicit signed acceptance before it counts.",
  "cure-deadline": "There is no declared deadline for correcting a disputed ballot.",
  "cure-deadline-at": "The deadline to correct a disputed ballot is {a}.",
  "cast-as-intended":
    "On the voter website, you can check a sealed draft before signing. Checking discards that draft. Seal a fresh ballot to vote.",
  check: "Second-device checks have a window of zero seconds and allow zero downloads.",
  "mismatch-threshold": "The office promises a review when {a} failed checks have been reported.",
  "write-in-modes": "Write-in votes are unavailable.",
  registeredWriteIns:
    "Where a contest allows registered write-ins, you can select those candidates by name on the ballot.",
  "minimum-group-size":
    "Each published group must cover at least {a} ballots unless the contest has only one group. Small groups can reveal how people voted.",
  retention: "The office promises public access until {a} and archiving until {b}.",
  limits:
    "Verifier limits: {a} contests, {b} options per contest, {c} columns per ballot style, {d} roll entries, {e} bytes of write-in text.",
  preset: "The election names no policy preset.",
  plurality: "plurality",
  approval: "approval voting",
  "n-of-m": "choose from a list",
  contest:
    "Contest {a} uses {b}. Maximum marks: {c}. Seats: {d}. No rankings. Each option takes zero or one mark. Encrypted marks are summed, with no mixing group, shuffle or write-ins. The counting rule is plurality with no extra parameters or controls.",
  contestRegistered:
    "Contest {a} uses {b}. You can select up to {c} of the names listed, including registered write-in candidates. The number of seats is {d}. Each selection adds one vote to that candidate’s total.",
  amendIntro:
    "The signed record starts at locked definition {locked}. The changes below apply to this copy. They do not establish that a service adopted a new schedule or that local law permits a change.",
  amendTitle: "Changes since the definition was locked",
  amendAt: "Signed definition {version}, log position {position} (before voting closed).",
  amendSameId:
    "Contest {contest}, option {slot} keeps identifier {id}. Its signed details changed.",
  amendChangedId: "Contest {contest}, option {slot} changed identifier from {before} to {after}.",
  amendDelta: "{field} {path} changed from {before} to {after}.",
  amendCount:
    "{contest}: this change preserves earlier marks in this contest if the ballot is otherwise counted and the style still includes it.",
  amendVoid:
    "{contest}: earlier marks in this contest are void. A later correction does not restore them.",
  amendNoEffect: "This amendment specifies no contest to preserve or void.",
  amendRule: "Rule {position} in the ordered list: locked {before}, current {after}.",
  amendMarked: "Changed since lock. {rule}",
  amendAbsent: "absent",
  amendField: "Definition field",
  amendVersion: "Version link",
  amendContestTitle: "Contest title",
  amendOptionId: "Option identifier",
  amendOptionKind: "Option type",
  amendCandidates: "Candidate identifiers for this option",
  amendEndorsements: "Endorsing party identifiers",
  amendOptionLabel: "Option label",
  amendOptions: "Contest options",
  amendContest: "Contest field",
  amendStyle: "Ballot style",
  amendPolicy: "Election policy",
  amendDeadline: "Previous voting deadline: {before}. Revised deadline: {after}.",
  unixSeconds: "{seconds} Unix seconds",
  amendCloses: "Voting deadline (Unix seconds)",
} as const;
