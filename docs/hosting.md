# Hosting SafeVote for remote elections

**Proposed cloud deployment.** For a hosted rehearsal, use separate AWS accounts for administration, ballot intake and evidence custody. Run stateless Lean verification workers on ECS Fargate in multiple availability zones. Use a regional ballot writer per election, a separate PostgreSQL authority to fence that writer, an independently administered immutable archive, and separate witness and guardian operators. Only a frozen public election definition and pseudonymous roll cross from administration to casting. An identity provider outage after enrollment should leave casting and verification available.

**Current Format 2 rehearsal.** The [PostgreSQL store](../deploy/postgres/format2.ts) shares the [recording coordinator](../remote/format2/coordinator.ts) and [close journal](spec/tally-wire.md#resume-a-frozen-election) with SQLite. Run `make hosted-format2-test` with a local PostgreSQL server toolchain. The test uses a disposable, socket-only cluster. It exercises signed intake and reissue, process exits, rollback, competing writers, tenant separation, freeze and a zero-turnout count across reconnects. The [browser rehearsal](../deploy/postgres/test-format2-browser.ts) also records a populated election in PostgreSQL. The developer page uses a loopback session and simulated signers. After shutdown a new connection replays the signed close and tally without keys. Native Lean verifies that the second receipt counted and the first was superseded. The two-site poll accepts signed returns at a separate voter origin. The organizer site can authorize credential changes and closing through two distinct Better Auth accounts.

The supervised poll writes witnessed histories to [a separate SQLite file](organizer.md#restart-the-voter-site-during-a-poll) for both database backends. The [retention adapter](../remote/format2/retained-store.ts) checks history before signing and waits for the saved copy before acknowledging a vote. If saving a witnessed history fails after the primary commits, retry the identical signed bytes. The service checks the stored receipt against the current history. Keep `prefix.sqlite` separate from assignments and keys. It also holds a freeze marker after closing and, for scheduled polls, a [separate record of the highest observed second](#retaining-the-clock).

A new retention database stores the opening packet literally. For each later observation the [storage codec](../remote/format2/prefix-delta.ts) copies at most 32 spans from the prior packet and stores the intervening bytes. When matching would exceed the work limit, it stores a literal. The [reader](../remote/format2/prefix.ts) reconstructs the exact bytes and calls Lean to check every link on reopen. Older manual polls keep their existing encoding. A scheduled poll requires a clock record from creation. Both formats cap reconstructed histories at 16 MiB and aggregate stored history payloads at 64 MiB. Metadata, SQLite pages and journals require additional space. Reaching the cap stops acknowledgement. Preserve both databases and suspend the poll for review if retention cannot catch up. Never prune a row to free space.

The freeze marker and its required-presence flag commit together. The marker records the size, root and exact packet digest. It blocks further retained extensions even when the primary has been restored to an open snapshot with identical ballots. A supervised restart can finish a missing marker from a verified frozen primary. An offline export requires both existing freeze records.

Install the [current PostgreSQL schema and grants](../deploy/postgres/README.md) under a dedicated owner. Give each writer a separate login and connection pool on one writable primary. Row policies use `session_user`. Do not switch roles on a shared connection or reuse login names while records remain. The service still needs an independently administered role directory, independent signer custody, a trustworthy clock and independent rollback detection. The synthetic setup keeps public guardian secrets.

**Format 1 storage tests.** The storage adapters support regression tests only. The [SQLite tests](../tests/test_box.ts) and [PostgreSQL tests](../deploy/test-ingress.ts) call the storage APIs directly. To run a synthetic election use the [Format 2 poll](organizer.md#run-a-complete-format-2-test-election). The [PostgreSQL adapter](../deploy/postgres/intake.ts) supports reservations, scoped lookups, independent signed archives, retries, freeze and recovery. The [live recovery rehearsal](recovery.md) adds independent retained-prefix observations, three-of-four witness signatures and a controlled change of writer during voting. Disposable PostgreSQL tests cover a real row-lock race at the deadline and competing promotion attempts. [AWS KMS and S3 adapters](../deploy/aws.ts) have offline contract tests. No cloud account, infrastructure, public endpoint, managed database or live identity provider is provisioned by this work. Use synthetic rolls and ballots.

## Format 2 poll host

The [interactive PostgreSQL poll](organizer.md#run-the-poll-with-postgresql) connects the two loopback sites to a dedicated writer. The [owner setup](../deploy/postgres/provision-poll.ts) is a separate process. Each physical writer connection checks the login, active row security and restricted grants. The [browser test](../deploy/postgres/test-poll.ts) runs with the SQLite ballot adapter absent, then reopens the final record under the same writer login with all signing operations disabled. It compares the resulting bytes to the independently checked download. The disposable cluster trusts local test logins. It does not test production database authentication or cross-machine failover.

### When voting opens and closes

For a [scheduled test poll](spec/04-definition-policy.md#test-poll-schedules), the signed definition sets the opening and closing times. A ballot or key replacement may reserve a place **at opening and strictly before closing**. PostgreSQL checks its own clock under the election lock before proposal verification and again when reserving the place. A request that waits for the lock past closing is too late. Manual rehearsals skip the clock checks.

If a reply is lost, **retry the identical signed request**. An existing reservation can finish after closing. A completed request returns its original receipt even after voting freezes. To freeze a scheduled poll, wait for the database clock to reach closing and finish any outstanding reservation. Closing time alone does not freeze the record or start the count.

The [database](../deploy/postgres/README.md#what-the-clock-protects) remembers the greatest time it has observed, including on refused new attempts. If the clock moves backward, new reservations must wait until it catches up. Once it commits a reading at or after closing, setting its clock back cannot reopen voting. The service trusts the database clock and its operator. Lean verifies the decision for the supplied reading but cannot establish the actual time. The signed publication and archive deadlines do not schedule storage or deletion.

### Retaining the clock

A refused request can change the highest observed second (`high`) without adding a ballot. Suppose a writer sees the closing time and rejects a new request. A [backup taken just before that request](../tests/retained-window.ts) can have the same signed history and freeze status. Used alone, it could allow a new reservation if the clock moves back. For a scheduled poll, the supervisor keeps a second copy of `high` in `prefix.sqlite`, bound to the definition pin and election code.

1. The [retention adapter](../remote/format2/retained-store.ts) locks the primary election first. Before each transaction’s work, including reads and exact retries, the two saved values must match.
2. When the value advances, the [SQLite](../remote/format2/store.ts) or [PostgreSQL](../deploy/postgres/format2.ts) adapter commits the new second in `prefix.sqlite` **before the primary commits**. This includes ordinary policy refusals. If saving the clock value fails, the primary transaction rolls back.
3. An [interruption between commits](../tests/test_clock_interruption.ts) can leave the retained value ahead. Restoring either database can also leave one value behind. The next supervised check stops on any difference, even if the witnessed bytes match. Preserve both stores and suspend signing. There is no automatic clock repair.

This order differs from saving witnessed history and the freeze marker, which follow the primary commit. A missing freeze marker can be completed only after the clock check passes. Direct SQL calls and unwrapped storage adapters do not maintain the second copy. Don’t mix them with supervised writes. Both clock records reflect the same time source and can be lost or rolled back together.

## Format 2 writer handoff

A trusted supervisor can change the writer login for one test election on a reachable PostgreSQL primary. The [ordinary handoff](../deploy/postgres/test-transfer.ts) and the [guarded count handoff](#guarded-count-handoff) have different starting conditions. The interactive poll and Compose stack keep their original login. Changing the organizer who can close the poll is a [separate operation](#supervised-role-handover).

### Ordinary elections

`transferWriter` accepts only elections provisioned in ordinary mode.

Use the [current schema and writer grants](../deploy/postgres/README.md#install-a-fresh-test-database). The handoff requires the schedule columns and clock checks as well as the writer lock. A trusted supervisor calls [`transferWriter`](../deploy/postgres/transfer.ts) with the owner pool, definition pin, election code, two separately granted writer logins and the retained history store. Lean verifies the retained history under both pins. With the source election locked, the latest history must match the retained size, root and exact signed bytes. Even a valid earlier history is insufficient.

The owner checks the signed voting interval and retained freeze status against the locked primary. For a scheduled poll, the retained `high` must also equal the source value exactly. A missing or stale clock blocks transfer even when every signed byte matches. One transaction copies the interval and highest observed time, then moves the history, pending and completed reservations, and any frozen head and close journal. The successor inherits the previous cutoff even if the last request was refused. The source keeps its election row without the history, preventing the old login from provisioning or receiving that election again. The destination must never have held that pin pair. Other elections and logins keep their own state. A pending ballot must finish before freeze. A completed election stays frozen and the new login can replay the tally from the transferred journal without calling a signer.

Stop admitting new work and drain outstanding requests before a planned transfer. Keep the retained copy and both logins’ grants stable throughout. Move signing authority separately. The database cannot recall earlier reads or stop a signature already in progress. If the commit outcome is uncertain, check which login now holds the election and compare its history, freeze status and scheduled clock value with the retained copy before resuming.

Run these tests as an ordinary user with the [PostgreSQL server tools](development.md#check-the-postgresql-path) installed.

```sh
make poll-cli hosted-install
./deploy/test-postgres.sh deploy/postgres/test-transfer.ts
./deploy/test-postgres.sh deploy/postgres/test-transfer-refusals.ts
./deploy/test-postgres.sh deploy/postgres/test-window.ts
```

### Guarded count handoff

Can a successor finish a count without signing the first two contests again? The [PostgreSQL rehearsal](../deploy/postgres/test-frozen-handoff.ts) covers one case. Voting is frozen, the [guarded recorder](recovery.md#guarded-restarts) and its signer have confirmed exactly two of three rows, and the close ledger still holds them separately at serial 16. No ballot reservation or signing grant may be outstanding. The primary has the five completed stages through guardian verification.

Stop both writers. The supervisor calls [`transferFrozenCount`](../remote/format2/frozen-transfer.ts) with the original stores and an owner connection to the [same primary](../deploy/postgres/transfer.ts). It checks the frozen history, any scheduled cutoff, the signed close and both count rows. It fences the old writer at the signer and reservation authority, records one decision, assigns the original close ledger and election rows to the successor, then advances the original signer to generation 1. Reservation custody activates the successor last. Voting stays closed.

If a reply is lost, keep both writers stopped and repeat the same handoff with the same successor. The test drops a reply after each of eight commits. It checks that the signer refuses the former writer’s delayed request and verifies the final tally after the successor signs only the third row. Run it with the prerequisites above.

```sh
./deploy/test-postgres.sh deploy/postgres/test-frozen-handoff.ts
```

Protect the [transfer decision and signer checkpoint](spec/frozen-count-handoff.md) independently. The supervisor must authenticate both writers, keep grants stable and rule out other writable copies. A restored cluster can share the original database identity. Neither handoff recovers a lost primary or detects a coordinated rollback of all trusted copies. The local test shares a host and cannot establish independent key custody.

### Losing the primary database

Run `./deploy/test-postgres.sh deploy/postgres/test-primary-loss.ts` in a checkout with the prerequisites above. The [exercise](../deploy/postgres/test-primary-loss.ts) creates disposable databases and drops the primary at two points.

| When the primary disappears | Evidence that survives | What must stay paused |
| --- | --- | --- |
| After a voter has reserved a place, before the witness signs | The retained history ends at the last acknowledged change. It looks identical whether the next place is empty or reserved. | Opening a successor for new ballots would risk giving the same place to a different submission. |
| After the freeze is retained, before the first close signature | The exact frozen history and its marker survive. A restored copy at the same head with voting still open fails the check. | The freeze cannot produce a signed tally. Keep voting closed and recover the authorized closing process separately. |

**Keep admissions paused after a database restore.** The [separate clock check](#retaining-the-clock) detects a lost cutoff observation when the other copy survives. Even a matching clock and history cannot establish whether a reservation was pending. The retained file cannot rebuild the primary, its pending work or the close journal. If both copies are lost or restored to the same older state, this mechanism cannot recover the latest observation or detect that rollback.

The tests check that recovery refuses missing and stale state without calling a signer. The [recovery model](../specs/primary-loss.qnt) asks what evidence a future successor would need. An independent authority must stop the former writer and its signers, establish the latest history and freeze state, and attest the exact reservation or its absence. Today the supervisor can transfer a writer only on a reachable primary.

### Compare stopped copies

When recovery stops, keep the writer and signing devices offline. Work with stable copies of the current schema. The comparison reads the opening you saved at approval and the two histories. It makes no repairs. Keep the definition pin and election code separately so you can check them against the organizer’s approved values.

From the checkout run `make poll-cli`. Set `REVIEW` to the original review directory under `build/reviews`, `DEFINITION` to the approved definition digest and `ELECTION` to the election code. Both codes are 64 lowercase hexadecimal characters. For the SQLite rehearsal run

```sh
node scripts/dev/compare-poll.ts "$DEFINITION" "$ELECTION" "$REVIEW/admissions.sva" \
  "$REVIEW/private/test.sqlite" "$REVIEW/private/prefix.sqlite"
```

SQLite files must be cleanly closed regular files. The [reader](../remote/format2/stopped-sqlite.ts) refuses symlinks and pending journal, WAL or shared-memory files. Preserve all sidecars if the database needs recovery. Never delete them to make inspection pass.

For a local PostgreSQL poll, stop all application writers and keep the database available. Run `make hosted-install`, then use the original `SV_POLL_SOCKET`, `SV_POLL_DATABASE` and `SV_POLL_USER` settings. The [reader](../deploy/postgres/compare-poll.ts) requires the original tenant login with its checked grants or the same table access with execution grants revoked. It reads a repeatable, read-only transaction.

```sh
node deploy/postgres/compare-poll.ts "$DEFINITION" "$ELECTION" \
  "$REVIEW/admissions.sva" "$REVIEW/private/prefix.sqlite"
```

A successful comparison prints one JSON object and exits with status 0, including when the copies differ. A failed comparison exits with status 1 and prints no report. For example, a scheduled poll with an outstanding reservation can show

```json
{"history":"identical","clock":"equal","freeze":"equal","pending":true,"stages":[],"authority":"unknown"}
```

| Field | How to interpret it |
| --- | --- |
| `history` | `identical` means equal bytes. `primary-ahead` or `retained-ahead` means Lean verified the shorter history as a prefix. `different` includes different signed packets with equal roots. |
| `clock` | Compares the highest stored seconds, or reports `manual` for an unscheduled poll. |
| `freeze` | `equal` reports agreement on the flag. `primary-only` and `retained-only` identify a missing marker. |
| `pending` and `stages` | The primary shows a pending slot or saved close stages. The tool checks their structure and leaves signing requests and replies unread. |
| `authority` | Always `unknown`. Independent evidence of the latest reservation, signer state and retirement of the old writer is still required. |

[SQLite](../tests/test_recovery_snapshot.ts) and [PostgreSQL](../deploy/postgres/test-recovery-snapshot.ts) reproduce a backup taken just before a reservation in the same second. The backup has the same signed history, clock and freeze flag, yet lacks the pending slot. Even `pending: false` cannot establish that no signer received a request. Lean checks the original opening, latest signed history and prefix relationship. The tool checks the shape of intermediate primary rows without replaying every intermediate body. It cannot establish that the two snapshots were taken at one instant.

## Format 2 service roles

For a supervised test election, open the [primary store](../deploy/postgres/format2.ts) under the tenant login with both trusted pins. Open the [retained history](../remote/format2/prefix.ts) separately with those pins. Wrap the primary with [`withRetention`](../remote/format2/retained-store.ts) as the [poll host](../scripts/dev/poll.ts) does. Pass the wrapped store and the intake witness to [`electionService`](../remote/format2/service.ts). Run [the voter server](../remote/format2/voter-server.ts) with only the voter port. It listens on loopback and checks the exact host and origin. A voter can fetch the public history and submit a signed ballot without a login. Lean checks eligibility from the pinned history and signed submission. The voter service has no account lookup or signing endpoint.

On the organizer origin, wrap the result of [`bindLifecycle`](../remote/organizer/lifecycle.ts) with [`management`](../remote/organizer/management.ts). Supply its `grant` function to `startOrganizer` through the `format2` setting. Stop routing new work to a retiring binding and await `drain()` before closing its stores. Configure the exact issuer, both pins, approved proposal labels and two distinct private account codes through a trusted channel. Supply the verified head reader, one fixed amendment and replacement credential, plus the two scoped service operations. The [role directory](../remote/organizer/assignments.ts) binds each reference to its own action. The [bridge](../remote/organizer/format2.ts) checks the signed-in account through Better Auth, requires a sign-in within 15 minutes and applies account and network limits. The [transport](../remote/format2/routes.ts) receives a single operation bound to the approved amendment or closing policy. It cannot choose the keys, credential or guardian mode. Never resolve a tenant, role or signing key from submitted JSON.

| Authorized role | POST path | Host supplies | Reply |
| --- | --- | --- | --- |
| Voter | `/api/head` | Current public history | Size, root and SVA1 history |
| Voter | `/api/cast` | Witness for the submitted signed SVB1 | Witnessed SVA1 history |
| Registrar | `/manage/api/replace` | One approved replacement operation | Witnessed SVA1 history |
| Operator | `/manage/api/finish` | Close and count operation for the configured guardian policy | Witnessed SVT1 tally and replayed totals |

On the assigned dashboard, `GET /manage/operation` returns a single review snapshot or `operation: null`. Both roles see the question, pins, record size and root. Only the registrar sees the public handle and new credential digest. Lean checks the configured amendment and its effect before the host offers it. A replacement POST must carry `If-Match: "<handle>.<credential digest>"` with the exact lowercase hex values. The host rejects a missing or different pair. Never send an account reference or private key.

The [dashboard session](../remote/organizer/logic/operation.ts) separates review from confirmation, checks the account before and after writes and drops confirmation on tab changes. A stale record requires fresh review. An uncertain reply allows an explicit retry of the same operation. The [Lean report](spec/tally-wire.md#check-the-organizers-approved-record) checks the final record against the approved head before the host returns the counts. On a supervised restart, the [coordinator](../remote/format2/coordinator.ts) rechecks the completed replacement against the witnessed history. The [organizer](../remote/organizer/lifecycle.ts) restores the original reviewed head for retries, even after later ballots. Losing the supervisor also loses the temporary signing devices.

Send compact JSON with `definition` and `election` as lowercase hexadecimal pins. All writes require `head` with `size` and `root`. Only casting also carries `submission`, in canonical base64. Binary replies are base64. Retry an uncertain write with identical bytes. The recovery port stays internal. These routes have no signing, enrollment or database-selection endpoint.

Run `make hosted-format2-test` for the [loopback role tests](../deploy/postgres/test-format2-routes.ts). These test the underlying routes directly with synthetic identities. The organizer mounts both administrative paths under `/manage`. Run `make hosted-format2-browser-test` for the browser flows. In the [two-origin rehearsal](../tests/format2-origins.ts), separate browser profiles register two virtual passkeys at the organizer site. A voter on a different hostname sends requests without cookies. The test checks wrong roles, a stale head, a changed election code, removal of the assignments and exact retries. The registrar creates the synthetic election on the dashboard. The host supplies temporary devices and role assignments. Each voter key is generated by a separate temporary [signer](../remote/format2/device-child.ts). The host can still ask it to sign. The [standalone voter page](../ui/format2-voter/README.md) imports an independently supplied test assignment. It has no signing endpoint. Its encrypted retry is scoped to this browser origin and credential. The test drops the first recording response after commit, reloads, checks byte-for-byte replay and uses the offline receipt checker after closing. The test uses the registrar and operator screens, changes the record while closing is under review and requires a fresh confirmation. It checks the displayed totals and downloaded record against a native replay. Without a binding the controls stay hidden. The [build check](../scripts/check-format2-service.ts) checks the service and the synthetic signing adapters against separate import lists. The hosted routes cannot import a key holder. Neither path can import legacy runtime modules or test oracles.

### Supervised role handover

The [local poll terminal](organizer.md#hand-over-a-withdrawn-role) permits one successor per role after explicit withdrawal. Neither original account nor any previous holder can take over either role. Withdrawing a successor ends that role for the poll. Better Auth checks the account on each protected dashboard request. The terminal cannot independently verify the person’s identity. Verify the incoming holder and code through a separate trusted channel.

The registration page and **My code** request `GET /manage/account-code`. Only this exact authenticated request triggers `onReference`. Automatic dashboard checks on `GET /manage/reference` return the same code without adding the account to the [recent account list](../remote/organizer/recent-accounts.ts). At code entry and confirmation, the host requires a code request during this run and a sign-in within the past 15 minutes.

The [approval journal](../remote/organizer/approval-store.ts) and [local checkpoint](../remote/organizer/access-checkpoint.ts) preserve the original election ID, organizer origin, both original account references, approved definition pin, voter list digest, election code, signed replacement request and replacement credential. A handover changes who can act under that approval. It leaves the approval and voter credentials intact.

The [supervisor](../scripts/dev/poll.ts) writes the checkpoint first, then the journal. Each write compares the exact prior role state before applying the change, so a competing update based on stale state cannot overwrite a newer decision. The two commits are separate. A mismatch after interruption or rollback blocks access. The host checks both copies when resolving grants and before starting work through retained callbacks. Every role change advances the serial number and invalidates earlier grants for both roles. After assignment the host drains work already started and reopens the poll automatically.

Both SQLite files share a host even when PostgreSQL records ballots. After supervisor loss, restoring both files together can conceal a rollback. There is no independent remote authority yet. A deployment needs an authenticated, current checkpoint outside the host’s failure domain and a way to verify the successor independently.

### Review before enrollment

The organizer service can display a pending Format 2 election to one assigned account. The [host](../remote/organizer/review.ts) supplies a stable election ID, the trusted account reference and the public snapshot from [Lean review](spec/submission-wire.md#review-and-sign-a-test-election). The portal serves the Format 2 workspace. Voter enrollment runs outside the portal. Keep the registration reference private. The browser cannot assign its own role.

- Before a proposal exists, the assigned creator sees `canPropose: true` on `GET /manage/review`. A recent session can submit `POST /manage/propose` with exactly `title`, `question` and three ordered `styles`. The [proposal coordinator](../remote/format2/proposal.ts) supplies fresh handles and keys. Concurrent identical requests share one preparation. Changing an existing proposal returns 409. Creation never implies approval.
- An authenticated `GET /manage/review` returns the title, question, three public handles and styles, the definition pin, roll head digest, election code and approval status. An unassigned account sees `review: null`.
- `POST /manage/approve` takes exactly `definition`, `roll` and `code`. The assigned account must have signed in within 15 minutes. The portal checks origin, request size and rate limits. A stale digest returns 409. Repeating an exact approval is safe after a lost response.
- The private [SQLite journal](../remote/organizer/approval-store.ts) binds a stable ID to one account and three digests. A restart with changed values fails. The [enrollment host](../scripts/dev/organizer-review.ts) claims the approved election and its challenge once, before sending requests to the devices. Repeating an approval cannot reopen a used claim. The portal gets no voter signing capability.

The [two-origin test](../tests/format2-origins.ts) stops the portal and reopens its databases before enrollment. The same coordinator and signer processes remain alive throughout. A trusted host still supplies the display fields, resolves the account and retains the pending proposal. A user needs an independent source to check the three digests. The journal assumes trusted local storage and cannot detect rollback or recover lost keys. The ordinary local rehearsal explicitly approves its own synthetic inputs.

### Authority custody

The [setup coordinator](../remote/format2/setup.ts) accepts the [proposed election and assignments](spec/submission-wire.md#review-and-sign-a-test-election), verified voter enrollment and thirteen public authority keys with scoped signing operations. The [test host](../remote/format2/authorities.ts) creates separate keys for the issuer, reviewer, two guardians, election authority, intake and witness roles. Setup snapshots the public bytes and callbacks before awaiting any result. It checks the requested statement type and stops requesting signatures on refusal. Before any component signs, the [Lean command](spec/submission-wire.md#prepare-component-signatures) checks the message against the expected role and scope and returns the exact component inputs. Lean verifies the returned signatures against the signed definition. The [checkpoint coordinator](../remote/format2/checkpoint-ports.ts) passes the intake and each witness only their own prepared input.

A separate key does not establish independent control. All rehearsal authorities still run on one host. Deployments need independent approval of the source data, authenticated communication with each signer, durable records of past decisions and a way to refuse conflicting signatures after a restart. The test guardian exponents remain public.

## Boundaries and deployment

This proposed architecture combines the Format 2 organizer with lessons from the Format 1 storage rehearsal. The diagram describes a deployment target. The Format 1 tests exercise the storage and recovery components directly.

```text
Organizer and registrar                           Isolated election operators
  manage origin -> authenticated administration -> review and freeze manifest + public keys
  separate identity store and private roll              |                 |
                                                approved public inputs   | independent fingerprint
                                                       v                 v
Voter device -> vote origin -> verifier tasks -> PostgreSQL writer    Witnesses compare archives
   |              |              Lean gate          |     ^               | 3 of 4 sign one close
   |           static UI                         reserved |               v
   |                                           envelopes | receipt   Guardians validate aggregate
   |                                                 v   |               | 2 of 3 release proofs
   |                                          archive worker             v
   |                                       KMS signing + retained S3 -> recount and final record
   |                                                                     |
   +------------ independent verifier and public archive <---------------+
```

| Boundary | Service and permissions |
| --- | --- |
| Public site and voter app | Serve versioned static assets through CloudFront and a private origin. Route same-origin voting API requests to an HTTPS load balancer with caching disabled. Pin the release for the election and provide an independent offline verifier. No analytics, cross-site assets or support widgets on the voting origin. Protect DNS, TLS issuance and origin changes with separate approval. |
| Organizer | Run the [Format 2 dashboard and identity gateway](../remote/organizer/) behind a separate origin with host-only cookies and a distinct passkey relying party. Set the organizer’s `trustedProxies` option to the number of proxies in front of it so rate limits count real client addresses. Use short-lived sign-in sessions and step-up approval for eligibility changes, release and emergency operations. An authenticated organizer has only the election permissions granted by the domain. Keep identity records, invite state and the private enrollment mapping here. |
| Intake | Allow only the specific verified pin configured for the route. Bound the complete request before parsing. Check that the key is on the roll and that the voter signature is valid before starting Lean, so a caller outside the roll cannot spend proof checks. Then verify possession, signed ciphertexts and contest proofs in Lean before reserving a slot. A replayed return that an enrolled key really signed still costs one Lean check each time. Closing that needs a lookup by voter and revision for the intake login. The intake login can verify the pinned configuration, reserve a slot and look up the latest submission for a specific public modulus. It gets no signing permissions. Never forward organizer sessions, provider tokens, email, invite secrets or a device identifier into the voting plane. |
| Writer authority | Use a separate PostgreSQL deployment, independent administration and dedicated logins per service. Check the binding and retained root on online operations. Preserve every version and row digest, one in-flight signed return, and expiring status nonces across ballot writer changes. [Setup and recovery](recovery.md) |
| Archive worker | Read only the next committed reservation, recheck it, request the pinned receipt signature and persist the canonical signed row to a separate archive account. Read it back before confirming. Protect the worker as a signing authority. KMS alone cannot distinguish an authorized message from a fabricated one. |
| Custodians and observers | Compare independently retained evidence and resolve missing or conflicting receipts before endorsing a close. Keep every witness's one-close state and each guardian's polynomial, transport key and share in separately controlled custody. A hosting administrator must never be able to reach a signing or decryption quorum. |
| Publication | Give the publisher read access only to verified final artifacts. Offer a public mirror, an independently controlled mirror and an offline download. Never expose the internal intake archive as a public website. Publication failures cannot change the ballot count. |

Use separate private subnets, least-privilege task roles, tightly allowlisted egress and isolated credentials per service. Keep application permissions out of the task execution role that pulls code. Only the identity service needs outbound provider connectivity. Use restricted database and KMS endpoints, with explicit controls over any external managed database connection. [AWS task IAM roles](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/task-iam-roles.html)

### Why these compute and storage choices

- **ECS Fargate** gives each task an isolated virtual environment. Use distinct tasks for the public verifier, reservation service and signer. A shared sidecar has the same task boundary. Prewarm capacity, cap concurrency and run full-record recounts as isolated batch jobs with a memory budget measured against turnout. The current native executable must be built and tested on the target Linux architecture. [Fargate isolation](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/fargate-security-considerations.html)
- **Lambda** is suitable for bounded administration, delivery of invitations and retryable notifications once their state is external. Keep a concurrency budget separate from casting. A scheduling signal may wake a worker. Only committed database rows define work and order. Full recounts and long-running exports need independent duration, memory and streaming controls. [Lambda limits](https://docs.aws.amazon.com/lambda/latest/dg/gettingstarted-limits.html)
- **Dedicated microVMs** become useful if review requires separate guest kernels for untrusted verification jobs. Firecracker relies on KVM and a host security boundary. A self-managed fleet adds kernel patching, jailer configuration, image provenance, scheduling and incident-response responsibilities. Require a demonstrated isolation or capacity need before taking on that work. [Firecracker architecture](https://firecracker-microvm.github.io/) · [Production host guidance](https://github.com/firecracker-microvm/firecracker/blob/main/docs/prod-host-setup.md)
- **RDS for PostgreSQL Multi-AZ DB cluster** is the first AWS intake candidate. It has one writer and two readers in three zones with semisynchronous replication. A regional failover may interrupt requests. Use the writer for reservations, retries, status and close. A reader's view can lag. Keep a separate archive because a coordinated rollback, deletion or regional outage can affect the entire cluster. [RDS replication and failover](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/multi-az-db-clusters-concepts.html)
- **Neon Postgres** is a strong candidate for the organizer data store and a second intake test target. The current SQLite administration schema needs an explicit port. Use separate projects, roles and credentials for identity and casting. Disable scale-to-zero through the voting and dispute windows, constrain connection counts, and rehearse compute restarts. Neon's pooled endpoint uses transaction pooling. Preserve the authenticated database login for each role, avoid session-local state and use direct connections for migrations. Disable copying live data into development branches. Test recovery into a fenced environment and compare every retained version before any cutover. Validate network isolation, region, restore window, operator access, support and recovery times on the actual service tier. [Pooling](https://neon.com/docs/connect/connection-pooling) · [Scale to zero](https://neon.com/docs/introduction/scale-to-zero) · [Storage architecture](https://neon.com/docs/introduction/architecture-overview)

## The receipt contract

The [Format 2 poll](#format-2-service-roles) returns a witnessed SVA1 history. The browser verifies the recording before offering a receipt with the two pins, tracker and revision. Use the [offline checker](../ui/receipt/README.md) with the final SVT1 record to check whether that ballot counted.

If delivery is uncertain, retry the exact signed submission. Both [SQLite](../tests/test_recording_store.ts) and [PostgreSQL](../deploy/postgres/test-format2.ts) run the [same retry checks](../tests/recording-retries.ts). After restarting either store, an exact retry returns the original recording without another witness signature, even after a freeze. Changing the signature or an encrypted ballot part prevents a match, even when the tracker stays the same.

### Format 1 storage regression

The [Format 1 wire profile](box-wire.md) and offline proofs stay unchanged. The PostgreSQL adapter returns a pending state between reservation and independent retention.

1. Provision the pin, sorted roll, start and stop from authenticated public inputs. Archive the exact election configuration and roll independently **before opening**. The adapter validates the public configuration through Lean and recomputes the roll digest. Preserve each original signature and exact canonical byte sequence.
2. Snapshot the request and check its size, shape and voter signature. Run `preflight` in autocommit mode. It checks enrollment, any stored return, the window, monotonic clock, capacity and next revision. A fresh candidate goes to Lean after the lock is released. Only on success call `reserve` in a second fenced statement that repeats every mutable check. Both statements use the same packet bytes. PostgreSQL locks the pin's poll row. A byte-identical retry sees the same reservation, even after close. A changed packet at the same revision or a revision gap fails. Check the database clock **after** acquiring the lock. The first preflight, reservation or freeze that reads it at the cutoff stores a latch in the poll row, and the database then reserves nothing more, even if its clock steps back. The eligibility window includes the start and excludes the stop. The committed reservation establishes slot and time. Network arrival alone gives no admission guarantee. Never reserve from a stale replica or hold the lock across a KMS or S3 call. [PostgreSQL row locks](https://www.postgresql.org/docs/current/explicit-locking.html) · [Clock functions](https://www.postgresql.org/docs/current/functions-datetime.html)
3. A committed envelope doubles as a durable work item. The signer consumes only the next unretained slot for each pin. It verifies the signed envelope independently and calls the KMS adapter with the exact 32-byte receipt message. Use a pinned RSA-2048 signing key ARN and `RSASSA_PSS_SHA_256` with `MessageType=RAW`. The wire contract hashes that message during signing. Using `DIGEST` would skip that hash. [AWS Sign API](https://docs.aws.amazon.com/kms/latest/APIReference/API_Sign.html) · [PSS salt and hash](https://docs.aws.amazon.com/kms/latest/developerguide/asymmetric-key-specs.html) · [Transactional outbox](https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/transactional-outbox.html)
4. Persist the first proposed signed row in the independent authority. Write the exact `["cast",packet,ticket]` row with a terminal LF to `PIN/slots/0000000000` and subsequent zero-padded keys. Use versioning, Object Lock, a reviewed retention deadline, an expected bucket owner, a SHA-256 checksum and conditional creation. A competing signer can generate a different valid PSS salt. Both workers must adopt the **same retained bytes**. A retry after a lost response retrieves the existing row. The worker validates the ticket in Lean and stores its immutable version ID, row hash and exact receipt. A conflicting row stops progress.
5. Commit the verified version and row hash in the authority before confirming in the primary. Return a signed receipt only after both contiguous prefixes agree. If the outcome is uncertain, retry the exact signed envelope. A pending reservation needs no re-encryption or new revision. A receipt confirms intake. The final recount determines inclusion.
6. After cutoff, drain **all** committed reservations, including those awaiting signatures when the window ended. Freeze blocks with pending rows. Rebuild from independently retained bytes, compare each version and checksum and reject any extra next slot. Lean must accept the reconstructed board. Require independent witness comparisons, then the ordinary close and threshold ceremony. Preserve the immutable final file and matching digest. A partial archive, unsettled conflict or missing quorum cannot produce a completed result.

Use a versioned **general purpose** S3 bucket with Object Lock. The archive adapter requires compliance mode and checks effective retention. That operation can prevent deletion even by the account owner. Use dedicated test infrastructure with an explicitly approved retention policy before considering live integration. Deny destructive object operations, uncontrolled object versions, nonconditional writes and changes to retention or encryption keys. Protect the decryption key for as long as the data must be readable. A locked version can still be obscured by a delete marker. Treat ambiguous absence, an unexpected version or an unreadable checksum as failure. [Object Lock semantics](https://docs.aws.amazon.com/AmazonS3/latest/userguide/object-lock.html) · [Conditional writes](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html) · [PUT](https://docs.aws.amazon.com/AmazonS3/latest/API/API_PutObject.html) · [GET](https://docs.aws.amazon.com/AmazonS3/latest/API/API_GetObject.html) · [List versions](https://docs.aws.amazon.com/AmazonS3/latest/API/API_ListObjectVersions.html)

## Operations, recovery and release tests

| Failure | Observable response and acceptance test |
| --- | --- |
| Duplicate delivery or lost response | Retry the original envelope. Two concurrent copies must yield one slot and the same retained ticket. A different envelope at the same revision must conflict. |
| Database failover or stale restore | Fence the old writer, revoke its application credentials and stop signing. Rebuild the exact retained prefix from independent configuration, roll, signed high-water evidence and archived rows. Compare Lean's digest and all object versions. Never promote a shorter or contradictory history. The Format 1 adapter can reconstruct the board without a database. Its [handoff rehearsal](recovery.md#change-writers-while-voting-is-open) requires a reachable source, a separate live authority and three independent witnesses. A lost source or authority still needs infrastructure-level recovery and review. |
| Archive or signer unavailable | Show pending. Apply backpressure and alert on oldest pending age and count. No signed success can escape until the archive returns. A primary lost before independent retention can lose pending submissions. Preserve the device retry and a separate dispute channel. |
| Lost region or split primary | Deny simultaneous writers. Rehearse cross-region recovery with an independently controlled archive outside the writer's failure domain. A secondary copy made asynchronously can lag. If zero acknowledged loss under a region failure is required, require retention outside that region before acknowledgment and test the added latency. |
| Rollback, time skew or late surge | Reject backward clock movement, monitor external time independently and exercise a lock wait crossing the cutoff. Fail closed on an unresolved time discrepancy. Verify that voting remains available when the organizer or identity provider is offline. |
| One operator unavailable | Repeat with every guardian pair and three witnesses. Test one-close lock rollback and a fabricated conflicting receipt. A host able to reset independent operators' state breaks the trust assumptions. |

**Capacity gate.** For each jurisdiction measure eligible voters, participation, replacements and the fraction returning in the busiest interval. Required admissions per second equal expected returns in that interval divided by its seconds. Measure envelope verification CPU, p50/p95/p99 time to a retained receipt, oldest pending age, database lock wait, signer throttles, archive latency, independent recount time and recovery time. Repeat at peak and twice peak with one zone unavailable. The reference worker retains one slot at a time per pin. Its throughput is bounded by the complete verification, signing and archive round trip. Before increasing concurrency, test parallel independent uploads with a strictly contiguous acknowledgment barrier. Splitting one election into multiple pins changes the evidence and requires an explicit verified reconciliation design.

**Data handling.** Keep voter identity and key mappings, provider tokens, recovery files, vault secrets, encrypted envelopes, complete receipts and network identifiers out of application logs, URLs, traces and crash reports. Limit edge telemetry to aggregate metrics and short-lived abuse controls. Segregate operator audit events and export tamper-evident records of configuration changes, privileged access, releases, role grants and emergency actions. Public transcripts still expose timing and revision links. Release requires an independent privacy review, especially for small cohorts.

**Build and change control.** Build a pinned Lean compiler, vendored hashes and application dependencies in isolated CI. Require kernel replay, reproducible artifacts, SBOMs, signed images and digest-pinned deployment. Verify signatures before admission to the deployment environment. Separate signers from deployers and require two approvals for a candidate release, election pin, enrollment freeze or failover. Rehearse with synthetic evidence, then freeze assets and migrations for the voting window. Roll back code only to a tested version compatible with the same pin and data. Never roll back an accepted ballot history. [ECR image signatures](https://docs.aws.amazon.com/AmazonECR/latest/userguide/image-signing.html)

## Reproduce without a cloud account

For the current poll, run [the Format 2 PostgreSQL checks](development.md#check-the-postgresql-path). The commands below exercise the historical storage adapters.

Run the Format 1 storage tests from the repository root as a non-root user. Build the test-only Lean verifier with `make reference-cli`. The tests require Node with SQLite, the pinned Lean toolchain, and PostgreSQL server binaries including `initdb` and `pg_ctl`. Each PostgreSQL test creates an isolated temporary cluster with a private Unix socket, no TCP listener and disposable roles. The test harness never takes a database URL. The reference run used PostgreSQL 17.12 and pg 8.23.1.

```sh
make reference-cli
node deploy/test-aws.ts
npm ci --prefix deploy --ignore-scripts --no-audit --no-fund
PG_BINDIR="$(pg_config --bindir)" ./deploy/test-postgres.sh
PG_BINDIR="$(pg_config --bindir)" ./deploy/test-postgres.sh deploy/test-ingress.ts
PG_BINDIR="$(pg_config --bindir)" ./deploy/test-postgres.sh deploy/postgres/test-recovery.ts
```

The [database roles in the rehearsal](recovery.md#database-roles-in-the-rehearsal) separate intake, archival and closing. A dedicated owner installs [the schema](../deploy/postgres/001_intake.sql) in a fresh test database. Application roles must be distinct login principals with no role inheritance or DDL rights. Grant schema usage and only the relevant functions using the [role grant template](../deploy/postgres/grants.sql) and [integration test](../deploy/postgres/test.ts). The database checks `session_user` against each pin. Do not multiplex roles behind a common database login. The intake adapter must check proofs before SQL admission. A compromised admission role can poison pending work, which the independent worker must reject and escalate. The adapter accepts a node-postgres pool per role, a signing callback and a retained object store. The SQL schema assumes owner-controlled provisioning and authenticated service roles. It never stores the identity-to-key mapping. [PostgreSQL function security](https://www.postgresql.org/docs/current/sql-createfunction.html)

The [PostgreSQL storage test](../deploy/test-ingress.ts) opens two `openHostedBox({trust,intake,gate})` instances with separate intake pools and a shared writer authority. Startup checks the Lean fingerprint, deployed roll digest, election window and writer binding. A pending replacement suppresses the earlier ticket until the new one is retained. During disagreement between writer and authority the adapter withholds receipts. An exact retry after repair returns the retained ticket.

Two calls to `consumeStatus` race with the same timestamp and nonce. Only one may succeed. The authority preserves spent nonces across writer changes. This check covers replay protection only. Direct lookup trusts its caller and does not authenticate a voter. Keep the registration mapping private even after encrypted records are released.

The [archive test](../deploy/postgres/test.ts) calls `drainArchive` directly. By default it attempts at most 16 rows and checks a 30-second budget between rows. Cancellation waits for the current packet. Set database and AWS call timeouts independently. On idle, wait before polling again. On a row or time limit, reschedule promptly. A conflicting archive is an incident. A network interruption calls for bounded backoff and retry at the same slot. Never skip a failed slot to clear a backlog.

The [AWS adapters](../deploy/aws.ts) accept injected AWS SDK v3 aggregate KMS and S3 clients. Give the signer `kms:GetPublicKey` and `kms:Sign` on just the pinned intake key. The archive identity needs scoped conditional writes with retention and reads with retention and checksum metadata. Restrict `s3:ListBucket` and `s3:ListBucketVersions` to the dedicated prefix. A 404 must be distinguishable from denied access and a version hidden by a delete marker. Set retention at provisioning and keep the deadline fixed across restarts. For customer-managed encryption at rest, provision the matching restricted data-key permissions separately. The close reader needs only the read and history checks. Test their bucket, IAM, key policy, retention, service quotas and failure behavior against isolated synthetic infrastructure before switching to a managed provider. The SQLite regression tests need no cloud credentials.

## Format 1 operator and storage tests

The tests call operator and storage functions directly with synthetic records. They cannot establish independent key custody.

| Regression test | What it checks |
| --- | --- |
| [Operator ceremony](../tests/test_ceremony.ts) | Separate role files, encrypted guardian deliveries, witness signatures, threshold tally and offline replay of the published record. |
| [PostgreSQL storage](../deploy/postgres/test.ts) | Restricted database roles, archive retention, freeze and recovery of the board without a live ballot database. |
| [Live writer handoff](../deploy/postgres/test-recovery.ts) | A separate authority fences the original writer. Competing replacements cannot both take over. Witnesses check that the retained prefix survives the change. |

For a **completed freeze**, `recoverBoard` requires the independently retained freeze summary, authenticated configuration, roll and signed archive. The summary binds the election fingerprint, number of admissions, turnout, proposed close and SHA-256 of the exact board bytes. Recovery rejects an unexpected next slot and requires Lean’s replay to match the summary before installing a file. A summary from an untrusted database backup cannot authenticate itself. The proposed close still requires a witness quorum. The [live handoff rehearsal](recovery.md) checks recovery before freeze.

## Future publication boundary

After closing, a reviewer can [publish and verify a Format 2 result locally](../publication/README.md). The command checks the signed record against independently held identifiers and the retained review summary before deriving a 32-byte anchor. The rehearsal supports a file log and a static directory. Keep the full evidence and receipts in independent custody.

A future external publisher would need only the anchor. Keep network credentials, confirmation rules, transaction retries and reorganization handling outside the poll. A publication outage must leave the verified tally and voter receipts intact.
