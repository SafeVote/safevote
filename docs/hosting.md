# Hosting SafeVote for remote elections

**Proposed cloud deployment.** For a hosted rehearsal, use separate AWS accounts for administration, ballot intake and evidence custody. Run stateless Lean verification workers on ECS Fargate in multiple availability zones. Use a regional ballot writer per election, a separate PostgreSQL authority to fence that writer, an independently administered immutable archive, and separate witness and guardian operators. Only a frozen public election definition and pseudonymous roll cross from administration to casting. An identity provider outage after enrollment should leave casting and verification available.

**Current Format 2 rehearsal.** The [PostgreSQL store](../deploy/postgres/format2.ts) shares the [recording coordinator](../remote/format2/coordinator.ts) and [close journal](spec/tally-wire.md#resume-a-frozen-election) with SQLite. Run `make hosted-format2-test` with a local PostgreSQL server toolchain. The test uses a disposable, socket-only cluster. It exercises signed intake and reissue, process exits, rollback, competing writers, tenant separation, freeze and a zero-turnout count across reconnects. The [browser rehearsal](../deploy/postgres/test-format2-browser.ts) also records a populated election in PostgreSQL. The developer page uses a loopback session and simulated signers. After shutdown a new connection replays the signed close and tally without keys. Native Lean verifies that the second receipt counted and the first was superseded. The two-site poll accepts signed returns at a separate voter origin. The organizer site can authorize credential changes and closing through two distinct Better Auth accounts.

**Keep the private poll directory.** With either SQLite or PostgreSQL as the primary, the [supervisor](../scripts/dev/poll-recording.ts) uses guarded custody. It keeps three recorder journals and one signer file per admission under `build/reviews/<id>/private/`. As closing proceeds, preserve the four close and count signer files and their matching checkpoints there too.

| File | What survives a voter-site restart |
| --- | --- |
| `prefix.sqlite` | Witnessed history, the freeze marker after closing and the [highest observed second](#retaining-the-clock) for scheduled polls |
| `reservation.sqlite` | The authorized writer, pending request and signer checkpoint, saved witness note and history digests, freeze progress and binding to the close ledger. [Version 6 required](recovery.md#guarded-restarts). |
| `admission-<position>-signer.sqlite` | The signing time, key grants and verified signatures for a ballot or key replacement at that log position. |
| `close.sqlite` | The verified replies and acknowledgements used to resume closing and counting. The host first creates it after freeze. |
| `voting-signer.sqlite` | The pending voting-close operation or its saved, verified signature. |
| `voting-checkpoint.sqlite` | The signer identity and state required for [safe recovery](recovery.md#voting-signature-rehearsal). |
| `canvass-signer.sqlite` | The pending canvass operation or its verified signature for the acknowledged voting row. |
| `canvass-checkpoint.sqlite` | The canvass signer’s identity and latest state. |
| `close-witness-signer.sqlite` | The signing time, pending operation and verified signatures for the note covering both closes. |
| `close-witness-checkpoint.sqlite` | The identity and latest state of the signer for that note. |
| `count-witness-signer.sqlite` | The signing time, pending operation and verified signatures for the note covering the count. |
| `count-witness-checkpoint.sqlite` | The identity and latest state of the signer for the final note. |

The primary pins the reservation journal’s identity. Matching signed histories alone cannot rule out a pending request. The [retention adapter](../remote/format2/retained-store.ts) checks history before signing and waits for the saved copy before acknowledging a vote. A [voter-site restart](organizer.md#restart-the-voter-site-during-a-poll) reuses existing files. Stop if a required file is missing or the copies disagree. Never seed a replacement from the primary. This rehearsal keeps the files and signing devices on one host, so they can still fail together.

**If a recording stops mid-write**, keep the original writer and stores. Check where the write stopped.

- **The same reservation is pending in both stores.** The [admission signer](recovery.md#resume-an-admission-signature) rechecks saved signatures before resuming at the same timestamp. An unresolved key operation or a mismatch with the journal stops signing.
- **The primary committed the entry but the journal still shows it as pending.** Keep voting stopped. Use the [explicit acknowledgment procedure](recovery.md#acknowledge-one-committed-recording) only with the matching saved note and histories. Never promote another writer to resolve the mismatch.

A new retention database stores the opening packet literally. For each later observation the [storage codec](../remote/format2/prefix-delta.ts) copies at most 32 spans from the prior packet and stores the intervening bytes. When matching would exceed the work limit, it stores a literal. The [reader](../remote/format2/prefix.ts) reconstructs the exact bytes and calls Lean to check every link on reopen. Older manual polls keep their existing encoding. A scheduled poll requires a clock record from creation. Both formats cap reconstructed histories at 16 MiB and aggregate stored history payloads at 64 MiB. Metadata, SQLite pages and journals require additional space. Reaching the cap stops acknowledgement. Preserve the primary and all journals and suspend the poll for review if retention cannot catch up. Never prune a row to free space.

The freeze marker and its required-presence flag commit together. The marker records the size, root and exact packet digest. It blocks further retained extensions even when the primary has been restored to an open snapshot with identical ballots. If the primary froze before the retained marker committed, retry the exact freeze under the original journal’s outstanding intent. A read alone leaves that interruption unresolved. Replay requires both existing markers and acknowledged custody.

Install the [current PostgreSQL schema and grants](../deploy/postgres/README.md) under a dedicated owner. Give each writer a separate login and connection pool on one writable primary. Row policies use `session_user`. Do not switch roles on a shared connection or reuse login names while records remain. The service still needs an independently administered role directory, independent signer custody, a trustworthy clock and independent rollback detection. The synthetic setup keeps public guardian secrets.

Use fictional rolls and ballots. The rehearsal provisions no cloud account, public endpoint, managed database or live identity provider.

## Format 2 poll host

The [interactive PostgreSQL poll](organizer.md#run-the-poll-with-postgresql) connects the two loopback sites to a dedicated writer. The [owner setup](../deploy/postgres/provision-poll.ts) is a separate process. Each physical writer connection checks the login, active row security, read access to five tables and [exactly eight function grants](../deploy/postgres/README.md#install-a-fresh-test-database). Ordinary freeze and save permissions fail the check. The [browser test](../deploy/postgres/test-poll.ts) runs with the SQLite ballot adapter absent, then reopens the final record under the same writer login with all signing operations disabled. It compares the resulting bytes to the independently checked download. The disposable cluster trusts local test logins. It does not test production database authentication or cross-machine failover.

The [Linux Compose poll](../deploy/container/README.md#what-runs) gives the supervisor and its children a shared quota of 2 CPUs, 2 GiB of memory with no extra swap allowance, and 512 processes and threads combined. The browser, PostgreSQL and the owner provisioner run outside this quota. The standalone image test applies the same limits. On Linux, `make poll-image-test` and `make stack-test` [inspect the running poll container](../tests/poll-container.ts) after organizer startup. [Both Linux runs](https://github.com/SafeVote/safevote/actions/runs/48763824097/job/149910320579) confirmed the limits. [Poll counters](../deploy/container/README.md#poll-resource-use) measured peak memory under 293 MB for each three-ballot rehearsal. Measure the whole service under sustained arrivals before estimating turnout capacity.

To [replay a completed PostgreSQL poll](../deploy/postgres/README.md#replay-a-completed-supervised-poll), stop the host, keep the database available and use the original writer settings. Supply both independently saved pins and the path to `prefix.sqlite`. Replay finds the other two private files beside it. It checks the frozen history, clock, original authorities and all seven acknowledged close stages without signing. The [Compose launcher](../deploy/container/README.md) deletes its temporary files and volumes on exit. Save the public record before quitting.

### When voting opens and closes

For a [scheduled test poll](spec/04-definition-policy.md#test-poll-schedules), the signed definition sets the opening and closing times. A ballot or key replacement may reserve a place **at opening and strictly before closing**. PostgreSQL checks its own clock under the election lock before proposal verification and again when reserving the place. A request that waits for the lock past closing is too late. Manual rehearsals skip the clock checks.

If a reply is lost, **retry the identical signed request before freeze**. An existing reservation can finish after the deadline. A completed request returns its original witnessed result. To freeze a scheduled poll, wait for the database clock to reach closing and finish any outstanding reservation. Once the reservation journal records freeze intent, the supervised poll stops all intake, including exact retries. Closing time alone does not freeze the record or start the count.

The [database](../deploy/postgres/README.md#what-the-clock-protects) remembers the greatest time it has observed, including on refused new attempts. If the clock moves backward, new reservations must wait until it catches up. Once it commits a reading at or after closing, setting its clock back cannot reopen voting. The service trusts the database clock and its operator. Lean verifies the decision for the supplied reading but cannot establish the actual time. The signed publication and archive deadlines do not schedule storage or deletion.

### Retaining the clock

A refused request can change the highest observed second (`high`) without adding a ballot. Suppose a writer sees the closing time and rejects a new request. A [backup taken just before that request](../tests/retained-window.ts) can have the same signed history and freeze status. Used alone, it could allow a new reservation if the clock moves back. For a scheduled poll, the supervisor keeps a second copy of `high` in `prefix.sqlite`, bound to the definition pin and election code.

1. The [retention adapter](../remote/format2/retained-store.ts) locks the primary election first. Before each transaction’s work, including reads and exact retries, the two saved values must match.
2. When the value advances, the [SQLite](../remote/format2/store.ts) or [PostgreSQL](../deploy/postgres/format2.ts) adapter commits the new second in `prefix.sqlite` **before the primary commits**. This includes ordinary policy refusals. If saving the clock value fails, the primary transaction rolls back.
3. An [interruption between commits](../tests/test_clock_interruption.ts) can leave the retained value ahead. Restoring either database can also leave one value behind. The next supervised check stops on any difference, even if the witnessed bytes match. Preserve both stores and suspend signing. For one interrupted write, an operator can [review and repair the clock](#repair-an-interrupted-clock-write) with the original writer.

The reservation journal also saves the verified note before the primary commits the entry. The full witnessed history and freeze marker reach `prefix.sqlite` after their respective primary commits. A freeze retry also has to pass the clock check. Direct SQL calls and unwrapped storage adapters do not maintain the second copy. Don’t mix them with supervised writes. Both clock records reflect the same time source and can be lost or rolled back together.

## Format 2 writer handoff

The interactive poll and Compose stack keep their original writer login. Two separate, lower-level rehearsals can change a login on a reachable PostgreSQL primary. The [ordinary handoff](../deploy/postgres/test-transfer.ts) refuses supervised polls. The [guarded count handoff](#guarded-count-handoff) requires a separately provisioned count signer and a partially signed count. Changing the organizer who can close the poll is a [separate operation](#supervised-role-handover).

### Ordinary elections

`transferWriter` accepts only elections provisioned in ordinary mode.

The [test fixture](../deploy/postgres/transfer-fixture.ts) uses the lower-level grants that include ordinary freeze and save. The handoff requires the schedule columns and clock checks as well as the writer lock. A trusted supervisor calls [`transferWriter`](../deploy/postgres/transfer.ts) with the owner pool, definition pin, election code, two separately granted writer logins and the retained history store. Lean verifies the retained history under both pins. With the source election locked, the latest history must match the retained size, root and exact signed bytes. Even a valid earlier history is insufficient.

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

A successor can finish a [guarded count](recovery.md#guarded-restarts) without signing completed contests again. Voting must be frozen. Stop after the signer confirms at least one contest row and before it grants the next signing request. At least one contest must remain unsigned. The [handoff limits](spec/frozen-count-handoff.md#where-can-the-count-stop) allow up to 256 contests.

Stop both writers and signer dispatch. The supervisor calls [`transferFrozenCount`](../remote/format2/frozen-transfer.ts) with the original stores and an owner connection to the [same primary](../deploy/postgres/transfer.ts). It checks the frozen history, any scheduled cutoff, the signed close and every confirmed count row. An outstanding ballot reservation or signing grant blocks the move. It fences the old writer at the signer and reservation authority, records one decision, assigns the original close ledger and election rows to the successor, then advances the original signer to generation 1. Reservation custody activates the successor last. Voting stays closed.

If a reply is lost, keep both writers stopped and repeat the same handoff with the same successor. Resume counting at the first unsigned contest only after the supervisor confirms activation.

The [PostgreSQL rehearsal](../deploy/postgres/test-frozen-handoff.ts) drops a reply after each of eight commits with two of three contest rows confirmed. It also moves a district election after one of two rows and checks that the final tally counts the replacement ballot. Run both cases with the prerequisites above.

```sh
./deploy/test-postgres.sh deploy/postgres/test-frozen-handoff.ts
```

Protect the [transfer decision and signer checkpoint](spec/frozen-count-handoff.md) independently. The supervisor must authenticate both writers, keep grants stable and rule out other writable copies. A restored cluster can share the original database identity. Neither handoff recovers a lost primary or detects a coordinated rollback of all trusted copies. The local test shares a host and cannot establish independent key custody.

### Losing the primary database

**Stop signing and keep admissions paused.** Neither a signed history nor the three custody files can replace the primary. Keep all surviving evidence, isolate the old writer and investigate any disagreement before resuming. Restoring every copy to the same earlier point can defeat the checks.

Run `./deploy/test-postgres.sh deploy/postgres/test-primary-loss.ts` with the prerequisites above. The [exercise](../deploy/postgres/test-primary-loss.ts) drops disposable databases. Its first two cases use an ordinary store to show the limits of a retained history on its own.

| When the primary disappears | What the test establishes |
| --- | --- |
| After a reservation, before the witness signs | The retained history looks the same with or without the pending request. Reassigning the place could displace that request. |
| After the freeze is retained, before the first close signature | A restored copy with the same ballots and no freeze marker fails. The frozen history alone cannot produce a signed tally. |
| During a guarded close and count | A stopped backup containing every acknowledged stage can resume with the original journals. An absent database or a backup missing one acknowledged stage stops before another signature, even at the same frozen head. |

The guarded case interrupts after each of seven independently retained replies, before PostgreSQL records the corresponding stage. These are the voting and canvass signatures, close witness, guardian response, two contest rows and count witness. The two contest rows become one PostgreSQL batch. Each exact restore reuses the retained reply. The final two-contest tally verifies with zero ballots. The test does not cover losing a signature before retention or authorizing a new writer on another primary.

The [SQLite supervisor test](../tests/test_poll_recording.ts) and [PostgreSQL custody test](../deploy/postgres/test-custody.ts) also exercise a same-second backup missing a reservation. The separate reservation journal catches the mismatch even when the clock and witnessed history match. The [recovery model](../specs/primary-loss.qnt) describes what a successor would need to establish independently, including that the previous writer and signers have stopped.

### Export a retained voting history

A custodian can give a reviewer the signed voting history without handing over the database. The [export command](../scripts/export-history.ts) runs offline from the checkout. It needs the definition digest and election code obtained at approval, the original opening file and the retained journal. By default it inspects a stopped copy. It works for either poll backend. It needs no primary database, signing key, voter assignment or receipt.

Stop writers to the copy and keep the journal and any sidecars intact. Use the original `admissions.sva` as `OPENING` and the separately held `prefix.sqlite` as `RETAINED`. Put the output in a new private directory on a filesystem with hard links.

```sh
make poll-cli
OUT=$(mktemp -d)
node scripts/export-history.ts "$DEFINITION" "$ELECTION" "$OPENING" "$RETAINED" "$OUT/history.sva"
```

The [read-only replay](../remote/format2/prefix.ts) checks the exact first packet, including its witness note, against the approved opening. Lean authenticates the opening and each extension. The command writes the last verified SVA1 packet to a new owner-only file. It refuses a changed opening, an invalid chain, pending SQLite sidecars or an existing output. Keep the original journal for investigation if a check fails.

**Collect a copy during voting.** An observer can also collect a history at agreed intervals while the poll continues. On the machine holding the live journal, use the active `prefix.sqlite` with its original sidecars. Keep the approved opening and pins separate from the journal. Use a new private output directory for each collection.

```sh
OUT=$(mktemp -d)
node scripts/export-history.ts --live "$DEFINITION" "$ELECTION" "$OPENING" "$RETAINED" "$OUT/history.sva"
```

This mode opens SQLite read-only under its normal locking rules. It checks only committed entries. If a writer commits during replay, collection stops and the observer can try again. The observer never needs a voter’s tracker. Use the default stopped-copy check for a backup or investigation, even if an unexpected sidecar prevents export.

Keep a record of where and when you obtained this copy. You can authenticate its origin for the recipient using the procedure below. Independent corroboration requires separate custody. A copy from the same operator can still be useful for rehearsing the exchange.

### Authenticate an observer’s copy

A voter investigating an interrupted submission can [compare another record](../ui/format2-voter/README.md#compare-another-record) on their device. Give them a [signed observer bundle](spec/observer-history.md) privately and an **observer code through a separate trusted channel**. The observer needs no tracker, voter identity or saved ballot.

**Set up trust before collecting files.** The people running the [commands](../scripts/observer_history.py) need a trusted checkout, `make poll-cli`, Python 3.9 or later and [OpenSSH signing support](release-kit.md). Agree on the definition pin, election code, observer identity and source label independently of the files. The source names the collection point. Use a dedicated Ed25519 key. Set `PUBLIC_KEY` to a separately authenticated OpenSSH public key file and `POLICY` to your own allowed-signers file. In this example policy entry, replace `PUBLIC_KEY_BASE64` with the base64 field from that public key.

```text
observer@example.test namespaces="safevote-observer-history-v1" ssh-ed25519 PUBLIC_KEY_BASE64
```

```sh
OBSERVER=observer@example.test
SOURCE=west-archive
python3 -IB scripts/observer_history.py code "$OBSERVER" "$SOURCE" "$PUBLIC_KEY"
```

The 64 lowercase hex digits identify that observer, source and public key. Give voters the code in advance, for example on a printed sheet distributed at approval. A person who can replace both the bundle and its code could substitute another signing key. Confirm a changed key or source through the trusted channel before using a new code.

**Prepare a voter notice.** The office can issue a signed approval file so voters can review the observer, source and revision before selecting a record. Start with the approved public key and both election identifiers. Use a new output name in a private directory.

```sh
python3 -IB scripts/observer_history.py notice "$DEFINITION" "$ELECTION" "$OBSERVER" "$SOURCE" \
  "$PUBLIC_KEY" "$OUT/observer-notice.json"
```

[Check this draft](observer-notices.md#check-the-copy-you-will-distribute) against a signed sample, then [sign and distribute the approval](observer-notices.md#approve-a-revision-for-distribution). Give voters the exact `handout.json` produced by `distribute`. The browser requires the office’s current approval fingerprint through a separate trusted channel. Confirm the current revision before giving it out. Stop during a pause or unconfirmed key change. The [voter instructions](../ui/format2-voter/README.md#use-an-election-office-notice) explain both checks.

**Sign and bundle the history.** After [exporting the history](#export-a-retained-voting-history), the observer sets `COLLECTED_AT` to the UTC time they obtained that copy, for example `2026-04-03T08:09:10Z`. Only the observer needs the private key file `KEY`.

```sh
python3 -IB scripts/observer_history.py sign "$DEFINITION" "$ELECTION" "$OBSERVER" "$SOURCE" \
  "$POLICY" "$OUT/history.sva" "$COLLECTED_AT" "$KEY" "$OUT/observer.json"
python3 -IB scripts/observer_history.py bundle "$DEFINITION" "$ELECTION" "$OBSERVER" "$SOURCE" \
  "$POLICY" "$OUT/history.sva" "$OUT/observer.json" "$OUT/observer.svj"
```

The bundle command checks the witnessed history in Lean and the observer signature against the local policy. It packages the exact signed statement and history together. Send only `observer.svj` to the voter. When comparison is available, choose **Compare an observer’s signed record** on the voter page or `observer` in the voter terminal. Enter the separately obtained code, then select the bundle. Browser users can also [review a notice](../ui/format2-voter/README.md#use-an-election-office-notice). If verification fails, keep the saved ballot. Recheck the code through the independent trusted channel and ask the observer to confirm the file.

**Check the signed times.** The voter page and terminal [assess recency](spec/observer-history.md#check-recency) against the device clock. Both the collection time and a quorum of witness times must fall between 24 hours ago and five minutes ahead. A new export can still contain an older checkpoint. If the times fall outside that window, check the device clock and ask for a recent copy. Keep the original for comparison, especially if its entries disagree with the service.

**Verify a separate pair of files.** A reviewer who receives `history.sva` and `observer.json` in `IN` can check them against their own pins, identity, source and policy. Use `verify` to extract just the checked history for a raw-file comparison. Keep the statement with the original history as evidence of its source.

```sh
CHECKED=$(mktemp -d)
python3 -IB scripts/observer_history.py verify "$DEFINITION" "$ELECTION" "$OBSERVER" "$SOURCE" \
  "$POLICY" "$IN/history.sva" "$IN/observer.json" "$CHECKED/history.sva"
```

Each file-writing command requires a new output name in a private directory. The signature binds the observer and source, both election identifiers, test mode, claimed collection time, checkpoint size and root, byte count and SHA-256 of the complete file. Even a recent bundle cannot establish that the observer saw the latest record, who controls the archive, whether voting has closed or which ballots counted.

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
| `pending` and `stages` | The primary shows a pending slot or saved close stages. By default the tool checks their structure and leaves signing requests and replies unread. |
| `authority` | Always `unknown`. Independent evidence of the latest reservation, signer state and retirement of the old writer is still required. |

[SQLite](../tests/test_recovery_snapshot.ts) and [PostgreSQL](../deploy/postgres/test-recovery-snapshot.ts) reproduce a backup taken just before a reservation in the same second. The backup has the same signed history, clock and freeze flag, yet lacks the pending slot. Even `pending: false` cannot establish that no signer received a request. Lean checks the original opening, latest signed history and prefix relationship. The tool checks the shape of intermediate primary rows without replaying every intermediate body. It cannot establish that the two snapshots were taken at one instant.

#### Review a clock discrepancy

Save the terminal’s **Reservation journal ID** separately when the poll
starts. It identifies the original journal. An older copy can have the
same ID, so retain independent evidence of the latest witnessed history
and any outstanding signing work as well.

For a scheduled poll, append `--clock-review` to either comparison above.
The [read-only check](../scripts/compare-poll.ts) requires identical signed
history, both copies open, no pending primary slot or closing stages and a
retained clock strictly ahead. Otherwise it exits 1 without a report.
It adds one field to the ordinary result, for example
`"clockReview":{"primaryHigh":150,"retainedHigh":200}`. The values are the
highest UTC seconds already observed by the two stores. Keep the report
private. Run the separate reservation check below if a request is pending.

This review leaves `authority` at `unknown`. It cannot establish that the
reservation journal is current, that all work is settled or that the
writer may resume.

#### Repair an interrupted clock write

Use this only for a scheduled rehearsal where the retained clock advanced
and the original primary transaction failed. **Keep voting and signing
stopped throughout.** A matching backup can omit a same-second reservation.
If you cannot independently account for the original writer, latest signed
history, reservation journal and signing work, leave the poll stopped.

1. Preserve the original stores, including any SQLite sidecars. Stop all
   writers and let the database finish its normal recovery before using
   the command. The SQLite files must be cleanly closed in the original
   private directory. Never delete journal files to pass the check.
2. [Review the gap](#review-a-clock-discrepancy) on stopped copies. Set
   `PRIMARY_HIGH` and `RETAINED_HIGH` to the reported decimal seconds.
   Confirm the writer is active, no request or signer is outstanding and
   closing has never started. This procedure cannot change writers.
   Repair and restart also check for signing files ahead of the journal.
   If one survives a restore, preserve it and investigate the missing
   history before proceeding.
3. Use the original approved opening and pins. Set `RESERVATION_ID` to
   the value retained separately at startup. Set `HISTORY_SHA256` to the
   independently confirmed digest of the exact latest witnessed SVA1
   file, including its signed note. Both are 64 lowercase hex characters.
   A digest computed from the files being repaired cannot establish
   freshness. An observer can [retain a signed copy](#export-a-retained-voting-history)
   before an interruption.
4. With the original poll still stopped, choose the command for its storage.
   For PostgreSQL use the original tenant settings and guarded writer login.

```sh
OPENING="$REVIEW/admissions.sva"
PREFIX="$REVIEW/private/prefix.sqlite"

# SQLite
node scripts/dev/repair-clock.ts "$DEFINITION" "$ELECTION" "$OPENING" "$PREFIX" \
  "$RESERVATION_ID" "$HISTORY_SHA256" "$PRIMARY_HIGH" "$RETAINED_HIGH" --confirm

# PostgreSQL
node deploy/postgres/repair-clock.ts "$DEFINITION" "$ELECTION" "$OPENING" "$PREFIX" \
  "$RESERVATION_ID" "$HISTORY_SHA256" "$PRIMARY_HIGH" "$RETAINED_HIGH" --confirm
```

For a poll with one [activated closing extension](spec/schedule-amendments.md#activating-the-extension-in-a-stopped-rehearsal), use the size and SHA-256 of the exact installation SVA1 that the operator independently retained at activation. Keep the original opening, authority ID and separately confirmed latest history digest. On the stopped original stores, the following command checks the primary activation marker and reconstructs the full retained chain before reporting the two clock readings. Select the same backend for both commands.

```sh
REPAIR=scripts/dev/repair-clock.ts     # SQLite
# REPAIR=deploy/postgres/repair-clock.ts
node "$REPAIR" "$DEFINITION" "$ELECTION" "$OPENING" "$PREFIX" \
  "$RESERVATION_ID" "$HISTORY_SHA256" --activation "$INSTALL_SIZE" "$INSTALL_SHA256" --review
node "$REPAIR" "$DEFINITION" "$ELECTION" "$OPENING" "$PREFIX" \
  "$RESERVATION_ID" "$HISTORY_SHA256" --activation "$INSTALL_SIZE" "$INSTALL_SHA256" \
  "$PRIMARY_HIGH" "$RETAINED_HIGH" --confirm
```

Review accepts only a retained-ahead gap. After a lost confirmation reply, repeat the original confirmation with the same activation pin and reviewed readings. It checks both clock floors, the installation and every committed reservation, including its original witnessed note. The [two-store process-death test](../tests/schedule-clock-recovery.ts) runs this sequence after a ballot admitted under the extended hours.

The [repair](../remote/format2/recover-clock.ts) locks the original
primary, compares the full history chain and replays each committed ballot
or credential replacement with its witness note through Lean. It checks
the reservation count, latest acknowledgment and journal identity.
The normal recorder samples time under the lock. That observation must
reach the retained value. The reviewed numbers cannot set the clock.
The retained store advances first, followed by the primary. The operation
never requests a signature, creates a reservation or reopens service.

After success on an unamended history, run the ordinary comparison again. The clocks should agree.
If the reply was lost, rerun with the original arguments. Equal clocks
at or above the reviewed retained value trigger a read-only check of the
result. If only the retained clock advanced again, repeat the review
before another attempt. Exit code 2 means invalid arguments. Exit code 1
leaves the outcome unconfirmed. Keep the poll stopped until the operator
can establish current custody and all normal restart checks pass.

The [Quint model](../specs/README.md#repairing-a-stopped-clock) covers
separate writes, changed evidence, stale approvals and lost replies.
The [SQLite replay](../specs/mbt/clock-repair.ts) stops a process after
each commit. The [packaged tests](../tests/test_repair_clock_command.ts)
exercise the two command paths, including the restricted PostgreSQL writer.

#### Check a pending reservation

If you have a separate, stopped copy of the original reservation journal, append `--reservation "$REVIEW/private/reservation.sqlite"` to either command. Keep this file private, with no extra hard links or SQLite sidecars. Use this check before a writer handoff, while the journal still has a pending request and both histories have the same open tip. The command checks the approved opening, pins, writer and journal identity. It refuses if the copies do not meet those conditions. For a primary already one entry ahead, use the ordinary comparison above.

The extra `reservation` object can show a missing slot even when the histories and clocks agree.

```json
{"primary":"missing","checkpoint":"intake-granted","winner":false,"fenced":true}
```

* `primary` compares the slot position, request bytes and replacement credential with the journal. It reports `exact`, `different` or `missing`. Lean checks the journal’s proposal and any selected witness note against the verified history. The report omits all request and signature bytes.
* `checkpoint` describes the [last signing step](../specs/README.md#signing-a-supervised-admission) recorded in this journal. It may show `none`, `provisioned`, `time-fixed`, `intake-granted`, `intake-saved`, `witness-granted` or `both-saved`. **Stop at either grant.** The key may already have run. The reservation journal alone cannot establish whether the signer file agrees.
* `winner` says whether the journal has selected a verified note. `fenced` records whether this copy blocks that writer from issuing new requests. Neither field establishes the current writer’s authority.

If the journal records a signing step, you can also check a stopped copy of the signer file. After `--reservation JOURNAL`, append `--signer "$REVIEW/private/admission-9-signer.sqlite"`, replacing `9` with the zero-based pending position. Use a private file with no sidecars or extra hard links. The command reads public keys from the approved opening, checks the signer identity and checkpoint digest, and uses Lean to verify saved signatures at their original time. It compares a complete note with any winner already selected by the journal. No signing keys are required.

The new `reservation.signer` field reports `missing` for an absent file and `different` for a different checkpoint or signed request. A matching copy reports `unresolved` if a grant lacks a saved reply and `matching` otherwise. Matching only describes the reported step. For example, `provisioned` has no signatures yet. A malformed file, invalid signature or absent journal checkpoint stops the comparison without a report.

If a custodian kept the complete signed checkpoint note separately, append `--witness NOTE` after `--reservation JOURNAL` and any `--signer SIGNER`. Supply the unmodified note bytes in a regular file up to 1 MiB. The poll supervisor does not archive this extra copy by default. Lean must confirm the exact pending ballot or credential change as one witnessed extension of the approved history. A bad signature or a note for another request stops the comparison.

The [private crash rehearsal](../tests/test_revision_rival_crash.ts) gives a [separate holder](../scripts/admission-witness-custody.ts) the approved opening, pins, exact checkpoint text and signing time in advance. The holder verifies both public replies with Lean and saves `admission.note` in its own private folder before the signer saves the witness reply. It never replaces a different note. If delivery fails or the signer stops at that point, even a verified copy supplied to `--witness` cannot clear the unresolved grant or authorize another signature. The rehearsal uses separate folders in one process on one host. Independent operation and protection from a shared failure still need separate arrangements.

If the custodian saved the full [signed history](spec/admission-wire.md), keep that original file. Use `--witness-history HISTORY` in place of `--witness NOTE`. Supply the SVA1 packet for the checkpoint immediately after the pending request, up to 16 MiB. The comparison reads its embedded note and requires Lean to reconstruct every byte of the supplied history, including all voter and credential attachments. An earlier or later checkpoint cannot substitute for this one. The command leaves the file untouched and prints no note or ballot bytes.

The `reservation.witness` field compares the verified note with the journal’s winner, or with a complete note reconstructed from a matching signer copy when the journal has no winner. It reports `same` or `different` for the original bytes. Different signatures can attest the same extension. If neither local note is available the field reads `verified`. A separately held note cannot settle an unresolved grant, establish when the host received a reply or replace a missing local record.

Even an exact match cannot establish that the copies are current or that another writer has stopped. Keep signing paused and follow the [admission recovery rules](recovery.md#resume-an-admission-signature). The report still says `"authority":"unknown"`.

## Format 2 service roles

For a supervised test election, call [`openPollRecording`](../scripts/dev/poll-recording.ts) with the private directory, both trusted pins, approved opening, configured backend and restart flag. Pass the original `votingKeyDigest`, `canvassKeyDigest` and `checkpointKeys` from [setup](../remote/format2/setup.ts) as the last three arguments. The supervisor checks the intake and witness keys against the signed opening and binds the primary to the writer and reservation journal before attaching [retention](../remote/format2/retained-store.ts).

The [poll host](../scripts/dev/poll.ts) freezes the reviewed head before calling `finish(head, { voting, canvass, count })`. The supervisor uses the pinned checkpoint keys for admission, close and count notes. Use the `store` and `witness` returned together by `openPollRecording` for pending recovery, key replacement and ballot intake through [`electionService`](../remote/format2/service.ts). Run [the voter server](../remote/format2/voter-server.ts) with only the voter port. It listens on loopback and checks the exact host and origin. A voter can fetch the public history and submit a signed ballot without a login. The supervisor keeps the recovery port private. Lean checks eligibility from the pinned history and signed submission. The voter service has no account lookup or signing endpoint.

On the organizer origin, wrap the result of [`bindLifecycle`](../remote/organizer/lifecycle.ts) with [`management`](../remote/organizer/management.ts). Supply its `grant` function to `startOrganizer` through the `format2` setting. Stop routing new work to a retiring binding and await `drain()` before closing its stores. Configure the exact issuer, both pins, approved proposal labels and two distinct private account codes through a trusted channel. Supply the verified head reader, one fixed amendment and replacement credential, plus the two scoped service operations. The [role directory](../remote/organizer/assignments.ts) binds each reference to its own action. The [bridge](../remote/organizer/format2.ts) checks the signed-in account through Better Auth, requires a sign-in within 15 minutes and applies account and network limits. The [transport](../remote/format2/routes.ts) receives a single operation bound to the approved amendment or closing policy. It cannot choose the keys, credential or guardian mode. Never resolve a tenant, role or signing key from submitted JSON.

| Authorized role | POST path | Host supplies | Reply |
| --- | --- | --- | --- |
| Voter | `/api/head` | Current public history | Size, root and SVA1 history |
| Voter | `/api/cast` | Witness for the submitted signed SVB1 | Witnessed SVA1 history |
| Registrar | `/manage/api/replace` | One approved replacement operation | Witnessed SVA1 history |
| Operator | `/manage/api/finish` | Close and count operation for the configured guardian policy | Witnessed SVT1 tally and replayed totals |

On the assigned dashboard, `GET /manage/operation` returns a single review snapshot or `operation: null`. Both roles see the question, pins, record size and root. The registrar also sees the public voter ID, the replacement credential digest and the effect on earlier ballots. Confirmation must include `If-Match: "<handle>.<credential digest>.<effect>"`. The first two values are lowercase hex. A missing or changed value gives HTTP 409 `stale-review`. The supervised poll uses `void-earlier` for a prepared replacement. The [platform rehearsal](spec/wire-service-matrix.md#fresh-platform-election) uses `keep-earlier` and requests signatures after the registrar confirms. Never send an account reference or private key.

The [dashboard session](../remote/organizer/logic/operation.ts) separates review from confirmation, checks the account before and after writes and drops confirmation on tab changes. A stale record requires fresh review. An uncertain reply allows an explicit retry of the same operation. The [Lean report](spec/tally-wire.md#check-the-organizers-approved-record) checks the final record against the approved head before the host returns the counts. On a supervised restart, the [coordinator](../remote/format2/coordinator.ts) rechecks the completed replacement against the witnessed history. Before freeze, the [organizer](../remote/organizer/lifecycle.ts) can restore the original reviewed head for an exact retry, even after later ballots. Frozen recovery can confirm that replacement without reopening intake. Losing the supervisor also loses the temporary signing devices.

Send compact JSON with `definition` and `election` as lowercase hexadecimal pins. All writes require `head` with `size` and `root`. Only casting also carries `submission`, in canonical base64. Binary replies are base64. Retry an uncertain write with identical bytes. The recovery port stays internal. These routes have no signing, enrollment or database-selection endpoint.

Run `make hosted-format2-test` for the [loopback role tests](../deploy/postgres/test-format2-routes.ts). These test the underlying routes directly with synthetic identities. The organizer mounts both administrative paths under `/manage`. Run `make hosted-format2-browser-test` for the browser flows. In the [two-origin rehearsal](../tests/format2-origins.ts), separate browser profiles register two virtual passkeys at the organizer site. A voter on a different hostname sends requests without cookies. The test checks wrong roles, a stale head, a changed election code, removal of the assignments and exact retries. The registrar creates the synthetic election on the dashboard. The host supplies temporary devices and role assignments. Each voter key is generated by a separate temporary [signer](../remote/format2/device-child.ts). The host can still ask it to sign. The [standalone voter page](../ui/format2-voter/README.md) imports an independently supplied test assignment. It has no signing endpoint. Its encrypted retry is scoped to this browser origin and credential. The test drops the first recording response after commit, reloads, checks byte-for-byte replay and uses the offline receipt checker after closing. The test uses the registrar and operator screens, changes the record while closing is under review and requires a fresh confirmation. It checks the displayed totals and downloaded record against a native replay. Without a binding the controls stay hidden. The [build check](../scripts/check-format2-service.ts) checks the service and the synthetic signing adapters against separate import lists. The hosted routes cannot import a key holder. Neither path can import legacy runtime modules or test oracles.

### Voter upload capacity

Each [voter listener](../remote/format2/voter-server.ts) has two limits. `maxActive` defaults to eight requests across all routes. `maxActiveBodyBytes` defaults to 32 MiB across concurrent `POST /api/cast` bodies and accepts an integer from 1 byte to 1 GiB. Organizer requests and the supervisor’s internal recovery operations run outside this budget.

Before reading a ballot, the listener reserves the declared JSON body length. For a chunked upload without a declared length it reserves the [route maximum](../remote/format2/routes.ts) of 22,370,136 bytes, enough for a 16 MiB ballot in base64 plus 512 bytes of framing. The listener waits for both the operation and the HTTP response to end before releasing the reservation. Disconnecting while a ballot is being recorded does not free that capacity early. History requests have a 512-byte body limit. They and static assets can still use spare request slots when the upload budget is full.

If either limit would be exceeded, the listener replies `503 busy` with `Retry-After: 1`. Wait before trying again and reuse the exact signed ballot. Run `node tests/test_format2_voter_server.ts` for the [HTTP checks](../tests/test_format2_voter_server.ts), including simultaneous uploads, disconnects and release after refusal. The budget counts incoming body bytes. For sizing, see [native arithmetic checks](server-arithmetic.md#runtime-evidence-and-backend-limits) and [measured verifier load](measurements/verifier-load.md).

### Supervised role handover

The [local poll terminal](organizer.md#hand-over-a-withdrawn-role) permits one successor per role after explicit withdrawal. Neither original account nor any previous holder can take over either role. Withdrawing a successor ends that role for the poll. Better Auth checks the account on each protected dashboard request. The terminal cannot independently verify the person’s identity. Verify the incoming holder and code through a separate trusted channel.

The registration page and **My code** request `GET /manage/account-code`. Only this exact authenticated request triggers `onReference`. Automatic dashboard checks on `GET /manage/reference` return the same code without adding the account to the [recent account list](../remote/organizer/recent-accounts.ts). At code entry and confirmation, the host requires a code request during this run and a sign-in within the past 15 minutes.

The [approval journal](../remote/organizer/approval-store.ts) and [local checkpoint](../remote/organizer/access-checkpoint.ts) preserve the original election ID, organizer origin, both original account references, approved definition pin, voter list digest, election code, signed replacement request and replacement credential. A handover changes who can act under that approval. It leaves the approval and voter credentials intact.

The [supervisor](../scripts/dev/poll.ts) commits each change in three steps. It records the full assignment digest in [withdrawal.sqlite](../remote/organizer/access-withdrawal.ts), updates the access checkpoint and then updates the approval journal. Each change checks its starting state. Earlier grants for both roles expire when the serial advances. The supervisor checks the current assignment when resolving a grant and again before work starts through a retained callback. After assignment the host drains work already started and reopens the poll automatically.

On handover and supervised restart, the [role store](../scripts/dev/poll-roles.ts) retains the original authority ID and the last observed assignments after callbacks drain. It reopens all three files and checks that the new state can follow that observation before installing grants. Restoring all three files to an earlier consistent snapshot fails this check. The observation lives in the supervisor process.

The [withdrawal tests](../tests/test_registrar_withdrawal.ts) interrupt the process before and after each commit. If a write is interrupted, a mismatch blocks further access. Restoring the journal and checkpoint together still leaves the withdrawal in force while the third file is current. The [model](../specs/README.md#what-if-both-role-files-roll-back) covers a successor for each role and each successor’s retirement.

Retain the **Role checkpoint ID** separately. The ID identifies the authority. It cannot tell a new copy from an older backup of the same file. All three SQLite files share a host even when PostgreSQL records ballots. After process loss, restoring all three together can conceal a withdrawal. A deployment needs separate custody of the latest decision, serialized access during handover and independent verification of each successor.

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

The diagram shows a deployment target. The rehearsal runs the roles on one host. Independent signer custody and a managed archive remain deployment work.

```text
Organizer and registrar                           Isolated election operators
  manage origin -> authenticated administration -> review and freeze manifest + public keys
  separate identity store and private roll              |                 |
                                                approved public inputs   | independent pins
                                                       v                 v
Voter device -> vote origin -> verifier tasks -> PostgreSQL writer    Witnesses compare archives
   |              |              Lean gate          |     ^               | cosign checkpoints
   |           static UI                         reserved |               v
   |                                           requests  | history   Guardians validate aggregate
   |                                                 v   |               | release shares and proofs
   |                                          archive worker             v
   |                                       Signers + retained record -> recount and final record
   |                                                                     |
   +------------ independent verifier and public archive <---------------+
```

| Boundary | Service and permissions |
| --- | --- |
| Public site and voter app | Serve versioned static assets through CloudFront and a private origin. Route same-origin voting API requests to an HTTPS load balancer with caching disabled. Pin the release for the election and provide an independent offline verifier. No analytics, cross-site assets or support widgets on the voting origin. Protect DNS, TLS issuance and origin changes with separate approval. |
| Organizer | Run the [Format 2 dashboard and identity gateway](../remote/organizer/) behind a separate origin with host-only cookies and a distinct passkey relying party. Set the organizer’s `trustedProxies` option to the number of proxies in front of it so rate limits count real client addresses. Use short-lived sign-in sessions and step-up approval for eligibility changes, release and emergency operations. An authenticated organizer has only the election permissions granted by the domain. Keep identity records, invite state and the private enrollment mapping here. |
| Intake | Bind each route to the expected definition pin and election code. Bound the request before parsing. Verify the signed submission under the current rules in Lean, then check the head and clock again under lock before reserving a position. Keep organizer sessions, provider tokens, email, invite secrets and device identifiers out of voting requests. |
| Writer authority | Keep a separately administered [reservation journal](recovery.md#independent-reservation-journal). Check the writer, pins, head and exact pending bytes before signing. Fence old writers before changing authority. |
| Signers and archive | Authenticate signing requests and preserve the first verified result. Retain each witnessed history independently and check it before releasing a successful response. Signing keys alone cannot establish that a request is authorized. |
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

If delivery is uncertain, retry the exact signed submission before freeze intent. After intent the supervised service refuses intake retries. Check the witnessed evidence and final record instead.

The lower-level ordinary stores in [SQLite](../tests/test_recording_store.ts) and [PostgreSQL](../deploy/postgres/test-format2.ts) run the [same retry checks](../tests/recording-retries.ts). After restarting either store, an exact retry returns the original recording without another witness signature, even after a freeze. Changing the signature or an encrypted ballot part prevents a match, even when the tracker stays the same.

## Operations, recovery and release tests

| Failure | Observable response and acceptance test |
| --- | --- |
| Duplicate delivery or lost response | Before freeze intent, retry the exact signed submission. Two concurrent copies must yield one position and the same witnessed recording. A different submission at the same revision must conflict. |
| Database failover or stale restore | Fence the old writer, revoke its application credentials and stop signing. [Compare stopped copies](#compare-stopped-copies) and reconcile outstanding reservations independently. A shorter or contradictory history blocks progress. The [handoff rehearsals](#format-2-writer-handoff) require a reachable primary and cannot promote a backup. |
| Archive or signer unavailable | Show pending. Apply backpressure and alert on oldest pending age and count. Withhold confirmation until retention succeeds. A primary lost before independent retention can lose pending submissions. Preserve the device retry and a separate dispute channel. |
| Lost region or split primary | Deny simultaneous writers. Rehearse cross-region recovery with an independently controlled archive outside the writer's failure domain. A secondary copy made asynchronously can lag. If zero acknowledged loss under a region failure is required, require retention outside that region before acknowledgment and test the added latency. |
| Rollback, time skew or late surge | Reject backward clock movement, monitor external time independently and exercise a lock wait crossing the cutoff. Fail closed on an unresolved time discrepancy. Verify that voting remains available when the organizer or identity provider is offline. |
| One operator unavailable | Test each permitted guardian and witness quorum. Exercise rollback of signer state and contradictory witnessed histories. A host able to reset independent operators' state breaks the trust assumptions. |

**Capacity gate.** For each jurisdiction measure eligible voters, participation, replacements and the fraction returning in the busiest interval. Required admissions per second equal expected returns in that interval divided by its seconds. Measure submission verification CPU, p50/p95/p99 time to a retained receipt, oldest pending age, database lock wait, signer throttles, archive latency, independent recount time and recovery time. Repeat at peak and twice peak with one zone unavailable. Measure the full verification, signing and retention round trip for each election. Before increasing concurrency, test parallel independent uploads with a strictly contiguous acknowledgment barrier. Splitting one election into multiple pins changes the evidence and requires an explicit verified reconciliation design.

**Data handling.** Keep voter identity and key mappings, provider tokens, recovery files, retry keys, signed submissions, complete receipts and network identifiers out of application logs, URLs, traces and crash reports. Limit edge telemetry to aggregate metrics and short-lived abuse controls. Segregate operator audit events and export tamper-evident records of configuration changes, privileged access, releases, role grants and emergency actions. Public transcripts still expose timing and revision links. Release requires an independent privacy review, especially for small cohorts.

**Build and change control.** Build a pinned Lean compiler, vendored hashes and application dependencies in isolated CI. Require kernel replay, reproducible artifacts, SBOMs, signed images and digest-pinned deployment. Verify signatures before admission to the deployment environment. Separate signers from deployers and require two approvals for a candidate release, election pin, enrollment freeze or failover. Rehearse with synthetic evidence, then freeze assets and migrations for the voting window. Roll back code only to a tested version compatible with the same pin and data. Never roll back an accepted ballot history. [ECR image signatures](https://docs.aws.amazon.com/AmazonECR/latest/userguide/image-signing.html)

## Reproduce without a cloud account

Run the [PostgreSQL checks](development.md#check-the-postgresql-path) as an ordinary user with Node, the pinned Lean toolchain and PostgreSQL server tools. Set `PG_BINDIR` to the directory containing `initdb` and `pg_ctl` if `pg_config` cannot find them.

```sh
make hosted-format2-test
```

The [test harness](../deploy/test-postgres.sh) creates disposable clusters on private Unix sockets. The [writer handoff](#format-2-writer-handoff), [primary loss](#losing-the-primary-database) and [custody tests](recovery.md#independent-reservation-journal) exercise different failure boundaries. None establishes recovery of a missing primary from a receipt or signed history alone.

## Future publication boundary

After closing, a reviewer can [publish and verify a Format 2 result locally](../publication/README.md). The command checks the signed record against independently held identifiers and the retained review summary before deriving a 32-byte anchor. The rehearsal supports a file log and a static directory. Keep the full evidence and receipts in independent custody.

A future external publisher would need only the anchor. Keep network credentials, confirmation rules, transaction retries and reorganization handling outside the poll. A publication outage must leave the verified tally and voter receipts intact.
