# Review a release and rehearse an emergency change

Suppose a narrow screen cuts off part of a ballot signing request’s digest. A reviewer wants to see what changed, which build contains the fix and whether voters can still check receipts issued before the change. This guide follows that example from a Git diff to a decision about resuming voting.

The project can record a change request, check build evidence, verify two signed reviews of a fixed proposal and sign a check of the stopped installation for independent review. The operational approval, deployment and incident procedures below are a **proposed rehearsal** for the [open release requirements](open-work.md#rigorous-change-management). SafeVote has no production promotion service.

## Record the change

To create a request, check out the candidate and make sure the working tree is clean, including untracked files. Obtain the full lowercase Git commit IDs of the approved baseline and the proposed candidate independently. Set `BASE` and `CANDIDATE` to those IDs. Check that the candidate is the commit you intend to review and inspect the request tool itself before running it.

Create a private directory outside the checkout and the release kit. Save the following example as `details.json` there. Keep the file within 64 KiB and include all six fields. These are **illustrative results**. Replace them with your actual observations and references to retained logs, including failures.

```json
{
  "rationale": "Let voters compare the entire signing request digest on narrow screens.",
  "requirements": ["Show all 64 hexadecimal digits before signing.", "Keep the request bytes unchanged."],
  "risk": "A clipped digest can hide a mismatch. The voter still needs a trusted second display.",
  "compatibility": "Only layout changes. The request encoding, election rules and stored records are unchanged.",
  "tests": ["make check passed.", "At 320 CSS pixels all digits matched the terminal. See review images A and B."],
  "recovery": "Reinstalled the prior bundle on a test copy and verified the same saved receipt. The clipping returned, so keep voting suspended on that version."
}
```

From the repository root, set `REVIEW` to that directory. Choose a new output name for each request.

```sh
git --no-replace-objects diff --stat "$BASE" "$CANDIDATE"
python3 -IB scripts/kit_change.py create "$BASE" "$CANDIDATE" \
  "$REVIEW/details.json" "$REVIEW/request.json"
```

Give a reviewer the two files and retain the printed SHA-256 separately. The reviewer checks the agreed commit IDs, inspects the full diff and reconstructs the request from a trusted checkout containing both Git objects. The check reads the named commits regardless of which one is checked out.

```sh
git --no-replace-objects diff --no-ext-diff --no-textconv --no-renames "$BASE" "$CANDIDATE"
python3 -IB scripts/kit_change.py check "$BASE" "$CANDIDATE" \
  "$REVIEW/details.json" "$REVIEW/request.json"
```

Compare the printed digest with the retained one. The [request tool](../scripts/kit_change.py) binds the supplied details to both commits and their tracked changes, including paths and file modes. A rename appears as a deletion and an addition. The tool accepts up to 10,000 changed UTF-8 paths and an 8 MiB request. Its path classifications help route review. People still need to assess the changes, reproduce test results and identify inputs outside Git, including ignored files and live configuration. A matching request alone grants no authority to deploy.

## Check the build evidence

- Follow the [contributor checks](../CONTRIBUTING.md) for the affected areas. For the example, retain before and after pictures, keyboard and narrow-screen results, and a comparison of the exact request bytes using a fixed test input. Verify a receipt from before the change against the same signed election record.
- Match the commit in the [release kit](release-kit.md) to the request. Check the inventory against an independently held digest or a named reviewer’s signature. That signature covers the inventory alone. Retain the reviewed inventory SHA-256 separately even when using a signature. The comparison step requires that digest.
- [Compare the builders’ signed attestations](release-kit.md#compare-signed-results-from-two-builders) for the same input kit and target. Retain the matching manifest digest separately from the kit digest. Investigate every difference. Keep the evidence of who controls each builder. Two runs on the same machine can detect variation without establishing independent custody.
- [Check the served files](reproducible-builds.md#check-a-running-service) against a trusted manifest. Save the origin, time, manifest digest and result. A successful check describes the web responses that observer received. Check server binaries, configuration and data migrations separately.

## Verify two reviews of the same proposal

Suppose the narrow-screen fix passes review, but a feature flag changes before installation. The Git diff might be identical. The reviewers also need to agree on the configuration that will actually run.

Prepare `$REVIEW/baseline.json` outside the checkout and the kit from independently checked evidence. Use exactly these six fields. Each digest and pin must be 64 lowercase hexadecimal characters. Replace every placeholder before running the commands.

```json
{
  "tag": "rehearsal-1",
  "definition": "<approved definition pin>",
  "election": "<approved election code>",
  "inventory_sha256": "<verified kit inventory digest>",
  "manifest_sha256": "<agreed build manifest digest>",
  "peer_manifest_sha256": "<independently obtained other platform manifest digest>",
  "configuration_sha256": "<digest of the effective configuration record>"
}
```

Set `PEER_MANIFEST` to the build report obtained independently from the other operating system. Record its SHA-256 in the reviewed baseline. The review and installation commands compare every web path and digest with the validated host release manifest for the named candidate. A missing file, a different hash or a different commit stops the command before it emits a signable review. After a discrepancy is resolved, the two builders supply fresh evidence for review.

Set `KIT` to the [complete retained kit](release-kit.md#retain-a-mirror-and-rehearse-recovery) outside the checkout. Run on the kit’s operating system and CPU architecture. Set `MANIFEST` to an exact copy of the agreed [build manifest](release-kit.md#build-and-compare-offline), for example `$REVIEW/manifest.json`. Keep this regular file outside the kit and checkout, without links. Use the original bytes, including the final newline. The inventory limit is 8 MiB and the manifest limit is 1 MiB.

The statement and verification commands compare `$KIT/inventory.json` and `$MANIFEST` with the separately retained digests. They check the kit’s files and directories, reconstruct its source commit and tree, and validate the manifest’s platform, tools and list of artifacts against that kit. The source, manifest and tag must identify the candidate. Keep the evidence stable while the commands run. A reviewer can repeat these checks without either builder’s working tree.

Save the effective configuration as `$REVIEW/effective-config` outside the checkout and kit. Include the infrastructure settings, migration versions and resolved feature flags. Keep secrets out of the file. Use a regular file with no hard links or symbolic link at the filename, from 1 byte through 1 MiB (1,048,576 bytes). Keep it stable during each check.

Obtain the expected `configuration_sha256` independently from the reviewed configuration. Both commands hash the supplied file byte for byte, including line endings, and compare it with that digest. At verification, supply the actual configuration prepared for installation. Reusing an earlier copy would only check the earlier settings. Neither the file path nor its contents appear in the signed statement.

The tag must exist locally and point to the candidate. Each examiner must obtain the expected identities and policies independently of the candidate. Use a trusted copy of the review tool and a checkout containing both commits and the tag.

Create the unsigned statement for the two roles. Use the election authority’s principal for `AUTHORITY` and the independent reviewer’s principal for `REVIEWER`.

```sh
python3 -IB scripts/kit_change.py statement "$BASE" "$CANDIDATE" \
  "$REVIEW/details.json" "$REVIEW/request.json" --baseline "$REVIEW/baseline.json" \
  --kit "$KIT" --manifest "$MANIFEST" --peer-manifest "$PEER_MANIFEST" --configuration "$REVIEW/effective-config" \
  --authority-identity "$AUTHORITY" --reviewer-identity "$REVIEWER" \
  > "$REVIEW/statement.json"
```

Both reviewers should reproduce the statement and compare its exact bytes, including the final newline. It binds the request digest, both commits, the release tag object, all six inputs and both identities. Replacing an annotated tag changes the statement even if it still points to the same commit.

For a rehearsal, use disposable keys and keep private keys outside the checkout. The tool only checks detached OpenSSH signatures. Each reviewer supplies a signature over the same statement using the role’s namespace.

| Role | OpenSSH namespace | Signature file |
| --- | --- | --- |
| Election authority | `safevote-change-authority-v1` | `authority.sig` |
| Independent reviewer | `safevote-change-reviewer-v1` | `reviewer.sig` |

Use separate, independently provisioned OpenSSH allowed-signers files for the two roles. Set `POLICY` to their directory outside the checkout and kit. Use distinct regular files without links. Use OpenSSH with `-O print-pubkey` support. Reconstruct the proposal again from the expected inputs at verification time.

```sh
python3 -IB scripts/kit_change.py verify-reviews "$BASE" "$CANDIDATE" \
  "$REVIEW/details.json" "$REVIEW/request.json" --baseline "$REVIEW/baseline.json" \
  --kit "$KIT" --manifest "$MANIFEST" --peer-manifest "$PEER_MANIFEST" --configuration "$REVIEW/effective-config" \
  --authority-identity "$AUTHORITY" --reviewer-identity "$REVIEWER" \
  --authority-allowed-signers "$POLICY/authority.allowed" --authority-signature "$REVIEW/authority.sig" \
  --reviewer-allowed-signers "$POLICY/reviewer.allowed" --reviewer-signature "$REVIEW/reviewer.sig"
```

Success prints the SHA-256 of the **review statement**. Retain it with both signatures. The [tests](../tests/test_kit_change.py) reject missing or stale evidence, changed configuration bytes, a substituted kit or manifest, a signature for the wrong role and reuse of one Ed25519 key under two names. Verification requires distinct identities, policy files and actual plain Ed25519 signing keys.

This check establishes which proposal those keys reviewed and whether the supplied evidence matches. Run the separate [builder comparison](release-kit.md#compare-signed-results-from-two-builders) to verify who signed the manifest. The `verify-reviews` command checks the supplied proposal without reading installed files. People must still check who controls the keys, whether the review is current, how the digests were obtained and whether the installed files and settings match. The tool does not verify tag signatures, authorize installation, override a release freeze or authorize resumption after an incident.

## Check installed files before activation

Use `verify-installed` when the operator has prepared the files but has **not started the service**. Keep the installation stopped and prevent changes throughout inspection and until activation. This is a static comparison. It runs no installed program and makes no deployment decision.

Set `INSTALLED` to the root of a tree containing only the files named by the agreed manifest, with their exact relative paths. The verifier belongs at `$INSTALLED/.lake/build/bin/safevote`. The native libraries, web bundles and, on macOS, the practice desk app belong under `$INSTALLED/build/`. Keep the manifest, configuration, policies, signatures and logs outside this directory. A full build tree contains additional files and will fail this check.

On Linux or macOS, set `OWNER_UID` to the expected numeric user ID from the installation policy for that host. Obtain it independently. Reading it from the files under inspection would defeat this check. The signed reviews bind file names and bytes. The expected owner and the following `safevote-posix-1` rules are **local installation requirements**.

| What the checker inspects | Required POSIX permissions |
| --- | --- |
| Installation root, every subdirectory and every file | Owned by `OWNER_UID` and readable by the owner. No group or other write bits. No set-user-ID, set-group-ID or sticky bit. |
| All directories, including the root | The owner can search the directory. |
| `safevote` and, on macOS, the `SafeVoteDesk` executable | The owner execute bit must be set. |
| Native shared libraries and Lean runtime libraries | Execute bits are optional. |
| All remaining files, including web assets and app metadata | No execute bits for anyone. |

```sh
python3 -IB scripts/kit_change.py verify-installed "$BASE" "$CANDIDATE" \
  "$REVIEW/details.json" "$REVIEW/request.json" --baseline "$REVIEW/baseline.json" \
  --kit "$KIT" --manifest "$MANIFEST" --peer-manifest "$PEER_MANIFEST" --configuration "$REVIEW/effective-config" \
  --authority-identity "$AUTHORITY" --reviewer-identity "$REVIEWER" \
  --authority-allowed-signers "$POLICY/authority.allowed" --authority-signature "$REVIEW/authority.sig" \
  --reviewer-allowed-signers "$POLICY/reviewer.allowed" --reviewer-signature "$REVIEW/reviewer.sig" \
  --installed "$INSTALLED" --owner-uid "$OWNER_UID"
```

The command repeats the review checks, including both signatures, before inspecting the installation. It hashes each regular file and rejects missing or changed bytes, extra files or directories, symbolic links, hard-linked files and special files. A mismatch stops the check without a success report. On success, save the `safevote-installed-2` JSON report alongside the independent deployment observations. It records the checked `owner_uid`, the policy name, the file count, `manifest_sha256` and `statement_sha256`.

Check the mapping from UID to account, access control lists, extended attributes, mount options and the service account’s actual access separately. Protect the directories above the installation root. The checker examines POSIX mode bits within the tree and leaves files unchanged. The report cannot show which files a process later loaded, what a browser received or whether the supplied configuration captured every active setting. After installation repeat the [served-file check](reproducible-builds.md#check-a-running-service) from an independent machine.

## Verify a signed installation observation

An examiner may need to check the installation record after the host has changed. Have the deployment operator sign a fresh inspection of the stopped files. Keep the same precautions as for `verify-installed`, including a stable tree and the effective configuration prepared for that site.

The examiner assigns a site label such as `district-a`. Use 1–64 ASCII letters, digits, dots, underscores or hyphens, starting with a letter or digit. Keep the examiner’s challenge directory on a private local filesystem under independent control, outside the checkout, kit and deployment account.

Set `OPERATOR` to a third principal with a separate OpenSSH policy for `safevote-installation-observation-v1`. Use a plain Ed25519 key distinct from both review keys. The operator and examiner each define this function using their own trusted checkout, retained evidence and independent policy files.

```sh
check_installation_observation() {
  action=$1
  shift
  python3 -IB scripts/kit_change.py "$action" "$BASE" "$CANDIDATE" \
    "$REVIEW/details.json" "$REVIEW/request.json" --baseline "$REVIEW/baseline.json" \
    --kit "$KIT" --manifest "$MANIFEST" --peer-manifest "$PEER_MANIFEST" --configuration "$REVIEW/effective-config" \
    --authority-identity "$AUTHORITY" --reviewer-identity "$REVIEWER" \
    --authority-allowed-signers "$POLICY/authority.allowed" --authority-signature "$REVIEW/authority.sig" \
    --reviewer-allowed-signers "$POLICY/reviewer.allowed" --reviewer-signature "$REVIEW/reviewer.sig" \
    --owner-uid "$OWNER_UID" --site "$SITE" \
    --operator-identity "$OPERATOR" --operator-allowed-signers "$POLICY/operator.allowed" \
    "$@"
}
```

Before inspection, the examiner creates the directory once with `mkdir -m 700 "$CHALLENGE_STORE"`. Retain the exact original `operator.allowed` file separately. The examiner stores its SHA-256 and accepts at most 64 KiB. Even a changed comment or final newline changes the digest. Keep the approved release inputs, review signatures and policies too. OpenSSH checks key validity periods against the clock at each verification, so a previously valid signature may later fail.

Issue a challenge for the agreed site, owner, operator policy and reviewed build. The command saves those expectations locally before printing a fresh 32-byte random value. Send just the challenge to the operator.

```sh
CHALLENGE=$(check_installation_observation issue-challenge --challenge-store "$CHALLENGE_STORE")
```

The operator supplies the private key file and stopped installation. This command repeats both reviews and checks the actual tree before signing. Use the challenge in the filename so a delayed reply and a new inspection have distinct files. Keep both outside the installation, checkout and kit.

```sh
check_installation_observation attest-installed --installed "$INSTALLED" --operator-key "$OPERATOR_KEY" \
  --challenge "$CHALLENGE" --observation "$REVIEW/$CHALLENGE.observation.json"
```

The examiner receives `$CHALLENGE.observation.json` and uses the original challenge. Acceptance requires the same reviewed proposal, owner, site, operator, review keys and operator policy. The examiner can complete this step offline with public keys after the installation is gone.

```sh
check_installation_observation accept-observation --challenge-store "$CHALLENGE_STORE" \
  --challenge "$CHALLENGE" --observation "$REVIEW/$CHALLENGE.observation.json"
```

Compare the printed SHA-256 with the operator’s copy. The examiner retains the issued request and the exact signed reply. Only one concurrent acceptance can create the reply file. Both acceptance and recovery check the operator signature with the same policy bytes they match against the issued request.

If the examiner lost the output, recover the digest from the original private directory. Use the original challenge and review inputs. Recovery takes no replacement observation.

```sh
check_installation_observation recover-observation --challenge-store "$CHALLENGE_STORE" \
  --challenge "$CHALLENGE"
```

Recovery rechecks the saved reply, syncs the file and directory and prints the same SHA-256. It never records another acceptance.

**If you abandon a request**, retire the original challenge before issuing a replacement. Issuing a new challenge alone leaves the original open to a delayed reply. Use the original inputs and operator policy. Retirement checks both reviews and the issued request without needing a reply from the operator.

```sh
check_installation_observation retire-challenge --challenge-store "$CHALLENGE_STORE" \
  --challenge "$CHALLENGE"
```

Acceptance and retirement compete for the same `$CHALLENGE.accepted` file. Only one can create it. Retirement prints `retired` and the challenge. Recovery reports a complete retirement as a refusal. After retirement, use a fresh challenge and a new inspection for any replacement.

If either command stops before printing its result, try recovery with the original challenge. If there is no saved reply and you want to abandon the request, run retirement. If a delayed acceptance wins, recover that result. An incomplete or damaged file blocks both operations. Preserve it for investigation. Never delete or overwrite it to retry. Protect the directory against deletion and rollback, since a stale copy can lose evidence of earlier use.

Use the following audit command only for an accepted observation. A retired challenge has an unsigned retirement marker at the same path. For an acceptance, `verify-observation` checks the signature and reconstructs the claim. It leaves the decision untouched and makes no freshness check.

```sh
check_installation_observation verify-observation --challenge "$CHALLENGE" \
  --observation "$CHALLENGE_STORE/$CHALLENGE.accepted"
```

The signature records the operator’s claim about that site. It cannot establish the physical host, time of inspection, subsequent activation or permission to resume voting.

## Recheck the accepted installation before activation

A valid inspection can outlive the files it describes. If someone replaces a binary after the examiner accepts the observation, `recover-observation` can still verify the original signed reply. Use `check-activation` to compare that reply with the installation prepared for this release.

The examiner needs read access to the **stopped** installation and the effective configuration prepared for it. Keep the challenge directory under the examiner’s control. Obtain the expected site, challenge and accepted SHA-256 from the independently retained release decision. Set `ACCEPTED_SHA256` to the digest printed by `accept-observation` and recorded with that decision. Do not derive the expected digest from the installation or the reply being checked.

```sh
check_installation_observation check-activation --challenge-store "$CHALLENGE_STORE" \
  --challenge "$CHALLENGE" --accepted-sha256 "$ACCEPTED_SHA256" --installed "$INSTALLED"
```

This repeats both review checks and the installed-file and configuration checks. It verifies the examiner’s original challenge, operator policy and saved signed reply. A pending or retired challenge, a different valid acceptance, or a mismatch in any checked input stops the command. It accepts no replacement observation and needs no private key.

Retain the `safevote-activation-check-v1` JSON report with the decision. It contains the site, accepted observation digest and current installation report. Keep the checked files and settings unchanged until activation. The report is unsigned and the check is repeatable. It does not start the service, establish that this is the latest decision, lift a freeze or authorize resumption.

## Match the installation to both builders

Use `check-release` for the final evidence review. It repeats `check-activation` and verifies the [two signed build results](release-kit.md#compare-signed-results-from-two-builders) against the inventory and manifest in the reviewed proposal. This catches a pair of matching builds that belong to a different release.

Use the shell function above and the examiner’s independently provisioned builder identities and allowed-signers files. Keep both builder policies and attestations outside the checkout and kit. Supply a different identity, policy file and plain Ed25519 signing key for each of the five roles.

```sh
check_installation_observation check-release --challenge-store "$CHALLENGE_STORE" \
  --challenge "$CHALLENGE" --accepted-sha256 "$ACCEPTED_SHA256" --installed "$INSTALLED" \
  --first-identity north@example.org --first-allowed-signers "$HOME/approvals/north" \
  --first-attestation "$HOME/north.json" \
  --second-identity south@example.org --second-allowed-signers "$HOME/approvals/south" \
  --second-attestation "$HOME/south.json" > "$REVIEW/release-check.json" &&
  shasum -a 256 "$REVIEW/release-check.json"
```

Keep the `safevote-release-check-v1` report with the signed evidence. It adds the inventory digest and both builder identities and key digests to the installation result. The report is unsigned. Recheck the original evidence before relying on it. The examiner still needs to establish who controlled the builders and keys, when the decisions were made and whether the election can open or resume.

## Audit an earlier release after replacement

Retain the SHA-256 printed above independently of the report and the deployment account. It covers the exact report bytes, including the final newline. Keep the accepted observation digest separately. You need both digests because the observation alone does not identify the builders.

After the installation is replaced, an examiner can check the historical evidence offline. Set `REPORT_SHA256` to the digest retained at the original check. Use the original configuration record, examiner directory, kit, tag, reviews and builder attestations with the independently authorized signer policies for that release. Keep the builder order unchanged.

```sh
check_installation_observation audit-release --challenge-store "$CHALLENGE_STORE" \
  --challenge "$CHALLENGE" --accepted-sha256 "$ACCEPTED_SHA256" --report-sha256 "$REPORT_SHA256" \
  --first-identity north@example.org --first-allowed-signers "$HOME/approvals/north" \
  --first-attestation "$HOME/north.json" \
  --second-identity south@example.org --second-allowed-signers "$HOME/approvals/south" \
  --second-attestation "$HOME/south.json"
```

The command verifies all five signatures and reconstructs the original report from the evidence. A replacement builder key changes the report digest even if it signs the same manifest. Success returns `safevote-release-audit-v1` with `installation_inspected` set to `false`. This confirms that the evidence matches the retained digest. It cannot establish when a check ran, what was deployed or whether a service may start. Use `check-release` on the stopped installation before any new activation.

## Proposed approval and release freeze

1. **Assign responsibilities.** Protect the release branch and tags, require signed commits and name the author, independent reviewers and deploying operator. Keep those duties separate. Include specialists for changes to cryptography, proofs or election rules.
2. **Approve an exact baseline.** Have two independent approvers sign the same decision covering the request digest, release tag and commit, inventory, target artifact hashes, election definition pin and election code. Include a digest of the effective configuration, infrastructure, feature flags and migration versions. Record recovery test results and any exceptions. Keep secrets out of the record.
3. **Check at installation.** The operator verifies both signatures against separately provisioned policy and compares every approved value with what will run. Stop on a missing approval, changed diff, configuration discrepancy or artifact mismatch. Obtain fresh review whenever the approved inputs change. Retain the deployment receipt and repeat the served-file checks.
4. **Freeze before opening.** Lock the approved software, configuration and migration versions for the voting window. Defer routine updates until after closing. This release freeze still permits voting. The election’s own frozen head permanently ends ballot intake.

Keep the request, reviews, signed decisions, manifests, test evidence and deployment observations in an append-only record outside the deployment account. Record the actor, time and preceding decision for each event. Restrict access to private operational evidence and exclude voter identities, assignment files and signing keys.

## Proposed emergency procedure

Suppose the clipping appears during voting and prevents voters from comparing the digest. The operator can suspend new work immediately. An emergency fix requires a fresh decision even if it changes only a stylesheet.

1. **Suspend and notify.** Stop new admissions and signing requests. Account for work already in flight, including replies whose delivery is uncertain. Notify the election authority, reviewers and affected users through the agreed incident channels. Record the reason, affected versions, time and next update. Keep the supervisor and temporary signing devices alive during a local exercise.
2. **Preserve the evidence.** Record both election pins, the latest witnessed size and root, exact signed history, pending and completed reservations, revocations, role assignments and any election freeze and close journal. Preserve the separately retained copies and previous witness observations. Keep the incident record separate from the affected host.
3. **Authorize a specific repair.** Open a new request against the installed baseline. Reproduce the failure, test the repair and its recovery path, and repeat the build checks. Require the election authority and an independent emergency reviewer to approve the exact change before the operator installs it under suspension. Retain their reasons and notify the original reviewers.
4. **Reconcile before resuming.** Verify history under the original pins and account for every earlier checkpoint and accepted ballot. Resolve outstanding writes using their original signed bytes. Compare the primary and retained histories byte for byte and check their freeze decisions. Check the [role checkpoint and approval journal](hosting.md#supervised-role-handover) for the same assignments and revocations. Check previously issued trackers against the witnessed history. If the election has closed, verify the completed tally and recheck earlier receipts. Any subsequent restore invalidates the comparison. Repeat it before resuming. A code rollback requires a compatible tested version. Never restore an older election state to make the code work.
5. **Record a separate decision.** Have the election authority and independent reviewer sign the comparison and decision. Resume intake only if the election is still open, the repair is verified and all state agrees. A closed election stays closed. If evidence is missing or histories conflict, stay suspended and escalate. Notify users of the decision and retain the post-installation observations.

### Local repair rehearsal

Run `make release-repair-test` for [CHANGE-05](open-work.md#change-05). At `1f645c2d`, the [HTTP rehearsal](../tests/test_release_repair.ts) ran two [scheduled district elections](../tests/repair-poll.ts) on macOS arm64 with Node 24.24.0. Each election opened at second 100 and closed at 200. After the first voter cast a ballot, the supervisor suspended voting and switched installations. The second voter could vote after reconciliation. Lean checked the final count and both receipts.

The [installation selector](../scripts/dev/repair-installation.ts) checks the native executable, recorder schema source and election configuration by digest. The baseline allowed eight simultaneous HTTP requests. The [rollback](measurements/repair-1f645c2d/rollback.json) restored a limit of four. The [forward repair](measurements/repair-1f645c2d/forward.json) raised it to twelve. Both kept the verifier and storage schema identical. The [host](../scripts/dev/repair-supervisor.ts) ran the selected executable on the signed admission history at startup and again on reopening.

| Check | Observed result |
| --- | --- |
| Release lock | At second 99 the [supervisor](../remote/format2/repair.ts) locked the baseline and refused a routine promotion. The first ballot at 150 advanced the witnessed head. |
| Suspension | The [old ports](../remote/format2/repair-ports.ts) stopped admitting calls and drained work in flight. The original voter endpoint returned HTTP 503 throughout suspension and after resumption. |
| Installation | A test authority and reviewer signed the installation decision separately. Reopening the supervisor journal with its retained head left voting suspended. |
| Disagreements | Changing the accepted submission, changing its witness note at the same position, restoring the role journals from before a revocation and changing one freeze decision each stopped reconciliation. No further checkpoint was signed. |
| Resumption | Restoring the same bytes invalidated the first comparison. Two new signatures bound the fresh comparison, both installation digests, the election and the journal head. The supervisor rechecked the evidence before releasing fresh ports. At 151 a different voter received a distinct tracker and advanced the head once. |
| Close | At 200 the count included both ballots. A further cast was refused and the history stayed fixed. A third trial closed **during** repair. The signed decision could no longer reopen intake, even after restarting with a clock reading 151. |

The [journal](../remote/format2/repair-journal.ts) retains the exact signed statements. Its owner must preserve the latest acknowledged digest separately from the databases under repair. The [stopped comparison](../remote/format2/repair-evidence.ts) replays each slot and checkpoint against the retained copy and compares the clock and freeze decision. The [role check](../scripts/dev/repair-roles.ts) reopens the approval and withdrawal journals. An unresolved reservation or a started close blocks repair. Resolve pending reservations with the recorder’s ordinary recovery procedure before proceeding.

The two linked JSON files contain synthetic public keys, the exact resumption statement, detached signatures and the witnessed heads before and after the second cast. Only the statement is signed by the repair approvers. Set `REPAIR_REPORT` to an empty output directory to retain a fresh pair. The [signature check](../remote/format2/repair-approval.ts) binds each signature to its role.

This exercise assumes one local supervisor with exclusive control of installation and service ports, ordinary SQLite custody and test signing identities. It refuses guarded stores and separately activated schedules. [CHANGE-03](open-work.md#change-03) covers enforcement at deployment, [CHANGE-04](open-work.md#change-04) covers the complete release record and [CHANGE-06](open-work.md#change-06) requires independent reconstruction.

## Test the procedure

Give an independent examiner the evidence for a normal release and an emergency repair. Ask them to reconstruct each decision through deployment, including who authorized resumption and which checkpoints survived. Repeat the exercise with a missing approval, a changed request under an old approval, an edited feature flag and a substituted artifact. Each must stop promotion. Try an older history, a fork and a lost revocation during recovery. Each must prevent resumption.

The [release model](../specs/release.qnt) explores a bounded normal installation and emergency repair with fixed authenticated roles, exact comparisons and a trustworthy retained copy. It represents installation review as one authorized action and resumption as separate decisions by the authority and emergency reviewer. The model uses markers for ballots and checkpoints. The [working poll rehearsal](#local-repair-rehearsal) still needs real signed decisions and a new intake after repair. The [local hosting exercises](hosting.md#format-2-writer-handoff) also depend on a trusted supervisor. Independent custody, enforced promotion policy and a full operational rehearsal remain open.
