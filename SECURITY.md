# Security policy

## Status

SafeVote is a research prototype for synthetic elections. The [developer preview](docs/developer-preview.md) is in preparation. There are no supported releases. Fixes land on the main branch.

The Format 2 rehearsal uses public test decryption keys. Anyone with the record can recover individual choices. SafeVote has had no independent security review or approval for binding elections. See the [assurance notes](docs/assurance.md), [readiness review](docs/technical-readiness.md) and [known limits](docs/how-it-works.md#what-this-design-does-not-solve).

## Reporting a vulnerability

Keep suspected vulnerabilities private. On the repository’s **Security** tab, use **Report a vulnerability** if available. If the option is missing, ask a maintainer through an existing private channel how to submit a report. If you have no private contact, request a reporting channel without describing the problem. There is no dedicated security email address. Never post details in a public issue, pull request or discussion.

Please include the following information.

- The commit you tested, platform and affected component.
- The effect on voters or election evidence and any role or access needed.
- Steps or a synthetic record that reproduces the problem.
- For verification issues, which native or browser builds you tested and what each reported.

Never send real voter data, keys, passphrases, assignments, session links or receipts.

## In scope

- A verifier accepting a record it should reject: a changed total, an omitted or substituted ballot, a wrong final set, a forged signature or proof, or a conflicting close.
- Native and browser builds of Lean disagreeing about the same record or receipt.
- A flaw in the [Format 2 protocol](docs/spec/README.md) that breaks ballot secrecy or eligibility under the stated trust assumptions, or allows more than one ballot to count for a voter handle, including after a key change.
- The voter client leaking choices, keys or ballot openings, or showing a status the evidence does not support.
- Intake releasing a receipt before the required checks and retention, accepting an unauthorized, late or out-of-sequence ballot, recording a retry twice or allowing a new reservation after voting freezes.
- Enrollment, roster or organizer flaws that let one account enroll for another or bypass the reviewer's approval.
- A gap between a claim in the documentation and what the code does.

## Out of scope

- Documented limits such as public test decryption keys, compromised voter devices, coercion and linkable replacements. Report any unexpected exposure or stronger impact privately.
- The archived third-party code under `third_party/helios-server`, which SafeVote does not run. Report problems in it upstream.
- Findings that need a real deployment. None exists.
- Denial of service against the local rehearsal servers.

## What to expect

This is a research project without a staffed security team or a bug bounty. Reports are read and acknowledged as time allows. Please allow time for a fix before publishing details.
