# Security policy

## Status

SafeVote is a research prototype. It runs synthetic elections with fictional voters and has no approval for binding elections. It has not had an independent security review. Known limits and open risks are listed in the [assurance notes](docs/assurance.md), the [readiness review](docs/technical-readiness.md) and the "does not solve" list in [How it works](docs/how-it-works.md#what-this-design-does-not-solve). There are no supported releases. Fixes land on the main branch.

## Reporting a vulnerability

Reports go through GitHub private vulnerability reporting on the repository. Open the **Security** tab and choose **Report a vulnerability**. There is no security email address. Do not open a public issue, pull request or discussion for a suspected vulnerability.

Include:

- the commit you tested and your platform,
- what an attacker can achieve and which role they need (voter, intake, archive, witness, guardian, registrar or network observer),
- steps or a synthetic record that reproduces the problem,
- whether one or both verifiers are affected.

Use synthetic data only. Never send a real voting key, passphrase, receipt or voter data.

## In scope

- A verifier accepting a record it should reject: a changed total, an omitted or substituted ballot, a wrong final set, a forged signature or proof, or a conflicting close.
- Native and browser builds of Lean disagreeing about the same record or receipt.
- A flaw in the [Format 2 protocol](docs/spec/README.md) that breaks ballot secrecy or eligibility under the stated trust assumptions, or allows more than one ballot to count for a voter handle, including after a key change. Reports about the [Format 1 reference checker](docs/box-wire.md) are also welcome.
- The voter client leaking choices, keys or ballot openings, or showing a status the evidence does not support.
- Intake releasing a receipt before the required checks and retention, accepting an unauthorized, late or out-of-sequence ballot, recording a retry twice or allowing a new reservation after voting freezes.
- Enrollment, roster or organizer flaws that let one account enroll for another or bypass the reviewer's approval.
- A gap between a claim in the documentation and what the code does.

## Out of scope

- Limits the project already documents, such as a compromised voter device, coercion, two colluding guardians, linkable replacements and key loss after lock. New analysis of these is still welcome as a normal issue.
- The archived third-party code under `third_party/helios-server`, which SafeVote does not run. Report problems in it upstream.
- Findings that need a real deployment. None exists.
- Denial of service against the local rehearsal servers.

## What to expect

This is a research project without a staffed security team or a bug bounty. Reports are read and acknowledged as time allows. Please allow time for a fix before publishing details.
