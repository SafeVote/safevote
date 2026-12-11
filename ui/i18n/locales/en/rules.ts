export const en = {
  heading: "Rules for this election",
  evidence:
    "Anyone with the record can check signatures, ballot proofs and the count. An official signature identifies who attested to eligibility or a decision. Future access to the record depends on the office keeping its promise.",
  unknown: "This app cannot explain this rule. Voting has stopped. {a}",
  suite: "Ballots use 4096-bit group encryption and SHA-256.",
  mode: "This is a practice election.",
  voting: "Voting opens at {a} and stops accepting new ballots at {b}.",
  manual:
    "The rehearsal uses manual opening and closing (signed interval of 10 to 20 Unix seconds).",
  guardians: "The count needs {a} of {b} guardians to decrypt totals.",
  witnesses: "Each checkpoint needs signatures from {a} of {b} witnesses.",
  canvass: "Official ballot decisions need signatures from {a} of {b} canvass members.",
  "credential-types": "Allowed signing keys, in order of preference: {a}.",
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
  "cast-as-intended": "You can challenge a draft to check its encrypted choices.",
  check: "Second-device checks have a window of zero seconds and allow zero downloads.",
  "mismatch-threshold": "The office’s review procedure starts at {a} reports of failed checks.",
  "write-in-modes": "Write-in votes are unavailable.",
  "minimum-group-size":
    "A published subtotal should cover at least {a} ballots unless there is only one group.",
  retention: "The office promises public access until {a} and archiving until {b}.",
  limits:
    "Verifier limits: {a} contests, {b} options per contest, {c} columns per ballot style, {d} roll entries, {e} bytes of write-in text.",
  preset: "The election names no policy preset.",
  plurality: "plurality",
  approval: "approval voting",
  "n-of-m": "choose from a list",
  contest:
    "Contest {a} uses {b}. Maximum marks: {c}. Seats: {d}. No rankings. Each option takes zero or one mark. Encrypted marks are summed, with no mixing group, shuffle or write-ins. The counting rule is plurality with no extra parameters or controls.",
} as const;
