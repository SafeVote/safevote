LAKE ?= $(or $(wildcard $(HOME)/.elan/bin/lake),lake)
export PATH := $(HOME)/.elan/bin:$(PATH)

.PHONY: build native test proofs archive clients ui-test sig-test
build:
	"$(LAKE)" build safevote safevote-diagnostics safevote-sig

native:
	./scripts/build-native.sh

.PHONY: verifier-inventory
verifier-inventory: build
	python3 -IB scripts/kit_verifier.py . | diff -u scripts/kit_verifier_modules.txt -

# Separate proof package. Application builds never resolve Mathlib.
.PHONY: curve-proof-cache curve-proof
curve-proof-cache:
	cmp lean-toolchain proofs/p384/lean-toolchain
	cd proofs/p384 && "$(LAKE)" exe cache get \
		Mathlib.AlgebraicGeometry.EllipticCurve.Affine.Point Mathlib.Algebra.Field.ZMod \
		Mathlib.FieldTheory.Finite.Basic Mathlib.NumberTheory.LucasLehmer \
		Mathlib.Tactic.FieldSimp Mathlib.Tactic.Ring Mathlib.Tactic.LinearCombination

curve-proof:
	cmp lean-toolchain proofs/p384/lean-toolchain
	cd proofs/p384 && "$(LAKE)" build CurveProof
	cd proofs/p384 && "$(LAKE)" env lean -DwarningAsError=true Check.lean
	cd proofs/p384 && "$(LAKE)" env leanchecker --fresh CurveProof

proofs: build
	"$(LAKE)" build SafeVote
	"$(LAKE)" env lean --run scripts/check-format2-imports.lean
	"$(LAKE)" env leanchecker --fresh SafeVote
	"$(LAKE)" env lean scripts/check-axioms.lean
	"$(LAKE)" env lean -DwarningAsError=true tests/ReviewedChallenge.lean
	"$(LAKE)" env lean -DwarningAsError=true tests/ChallengeCount.lean
	"$(LAKE)" env lean -DwarningAsError=true tests/ShuffleOpening.lean
	"$(LAKE)" env lean -DwarningAsError=true tests/ShufflePermutation.lean

.PHONY: independent-kernel
independent-kernel:
	"$(LAKE)" build SafeVote
	LAKE="$(LAKE)" python3 -B scripts/check-independent-kernel.py

archive:
	python3 scripts/verify-archive.py

.PHONY: curve-rows-test
curve-rows-test: node_modules/.safevote-stamp
	node tests/test_curve_signed_rows.ts
	"$(LAKE)" build test-curve-rows
	"$(LAKE)" env lean -DwarningAsError=true --run tests/CurveDefinition.lean
	"$(LAKE)" env lean -DwarningAsError=true --run tests/CurveCeremonyShare.lean
	.lake/build/bin/test-curve-rows

.PHONY: curve-parts-test
curve-parts-test: node_modules/.safevote-stamp
	"$(LAKE)" build test-curve-review
	node tests/generate-curve-parts.ts --check
	"$(LAKE)" env lean -DwarningAsError=true --run tests/CurveParts.lean
	"$(LAKE)" env lean -DwarningAsError=true --run tests/CurveSeal.lean
	node tests/test_curve_review.ts
	node tests/test_curve_native.ts
	node tests/test_curve_terminal.ts

.PHONY: curve-review
curve-review: node_modules/.safevote-stamp
	"$(LAKE)" build test-curve-review
	node ui/curve-review/app.ts $(or $(BALLOT),demo)

.PHONY: wire-vectors
wire-vectors:
	"$(LAKE)" build test-wire-vectors
	python3 -IB scripts/check-wire-vectors.py

.PHONY: private-receipt-test
private-receipt-test: build
	"$(LAKE)" build test-private-receipt
	node tests/test_receipt_privacy.ts
	node tests/test_private_receipt.ts

.PHONY: channel-proof-test
channel-proof-test:
	"$(LAKE)" build test-channel-proof test-channel-positions
	node tests/generate-channel-inventories.ts | cmp - tests/fixtures/channel-inventories.txt
	node tests/generate-channel-inventories.ts --catalogue | cmp - tests/fixtures/channel-catalogue.txt
	node tests/generate-private-evidence.ts | cmp - tests/fixtures/private-evidence.txt
	node tests/generate-private-evidence.ts --channels | cmp - tests/fixtures/private-channel-evidence.txt
	node tests/generate-private-evidence.ts --catalogue | cmp - tests/fixtures/private-catalogue.txt
	.lake/build/bin/test-channel-positions
	node tests/replay_channel_proof.ts
	node tests/test_channel_proof.ts

.PHONY: hidden-selection-test
hidden-selection-test:
	"$(LAKE)" build test-hidden-selection
	"$(LAKE)" env lean -DwarningAsError=true --run tests/HiddenSchedules.lean
	"$(LAKE)" env lean -DwarningAsError=true --run tests/HiddenOr.lean
	node tests/test_hidden_selection.ts --replay
	node tests/test_hidden_selection.ts

.PHONY: device-inclusion-test
device-inclusion-test: build node_modules/.safevote-stamp
	"$(LAKE)" env lean -DwarningAsError=true --run tests/FetchBudget.lean
	node tests/test_device_inclusion.ts
	node tests/test_device_store.ts
	node tests/test_check_device.ts
	node tests/test_device_service.ts
	node tests/test_wire_inclusion.ts

.PHONY: shared-opening-test
shared-opening-test:
	"$(LAKE)" build SafeVote.Shared.Sound SafeVote.Shared.Unique SafeVote.Shared.Complaint
	"$(LAKE)" env lean -DwarningAsError=true --run tests/SharedCheck.lean
	"$(LAKE)" env lean -DwarningAsError=true --run tests/SharedComplaint.lean

test: verifier-inventory proofs wire-vectors hidden-selection-test channel-proof-test private-receipt-test curve-rows-test curve-parts-test curve-shuffle-test curve-write-in-test shared-opening-test channel-cli device-inclusion-test native archive verify verify-exchange research-test publication-test engine-test sig-test signed-ballot-test mix-file-test county-history-test county-packet-test shuffle-transport-test indexed-roll-test verify-ceremony-stream-test format2-operator-test
	"$(LAKE)" env lean --run tests/Suite.lean
	"$(LAKE)" env lean --run tests/PublicProof.lean
	"$(LAKE)" env lean --run tests/FixedBase.lean
	python3 tests/test_core.py CoreTests
	python3 tests/test_native_draft.py
	python3 -IB tests/test_native_clear.py
	python3 -B clients/python/test_draft_cleanup.py
	node tests/test_recorded.ts
	node tests/test_submission.ts
	node tests/test_recording.ts
	node tests/test_recording_stream.ts
	node tests/test_recording_attempt.ts
	node --unhandled-rejections=strict tests/test_prepared_proposal.ts
	node tests/test_pending.ts
	node tests/test_reissue.ts
	node tests/test_checkpoint_signing.ts
	node tests/test_checkpoint_roster.ts
	node tests/test_admission_prefix.ts
	node tests/test_affidavit_commit.ts
	node tests/test_opening.ts
	node tests/test_opening_client.ts
	node tests/test_recording_store.ts
	node tests/recording-resigned.ts
	node tests/test_tally.ts
	node tests/test_rule_minimum.ts
	node tests/test_rule_mark_limit.ts
	node tests/test_registered_tally.ts
	node tests/test_rule_matrix.ts --blank-column 143 148
	node tests/test_rule_quorums.ts
	node tests/test_rule_guardians.ts 33 37
	node tests/test_rule_joined.ts --review
	node tests/test_rule_styles.ts disjoint identical-populated
	node tests/test_disposition.ts
	node tests/test_dispute_report.ts
	python3 tests/test_dispute_terminal.py
	node tests/test_dispute_sources.ts
	python3 tests/test_dispute_sources_terminal.py
	node tests/format2-receipt-cases.ts
	node tests/test_operation_report.ts
	node tests/test_sum_producer.ts
	node tests/test_close_operator.ts
	node tests/test_count_prefix.ts
	node tests/test_count_stream.ts
	node tests/test_count_stream_host.ts
	node tests/test_count_session.ts
	node tests/benchmark_count_scale.ts --smoke
	node tests/test_definition.ts
	node tests/test_chapter_four_amendments.ts
	node tests/test_unknown_handle.ts
	node tests/test_vote_for_two.ts
	LAKE="$(LAKE)" node tests/test_rule_registry.ts
	"$(LAKE)" env lean -DwarningAsError=true --run tests/RegisteredDefinition.lean
	LAKE="$(LAKE)" node tests/test_policy_preset.ts
	LAKE="$(LAKE)" node tests/test_preset_definition.ts
	LAKE="$(LAKE)" node tests/test_preset_tally.ts
	node tests/test_amended.ts
	node tests/test_amended_close.ts
	node tests/test_cure_amendment.ts
	node tests/test_canvass_rules.ts
	node tests/test_amended_tally.ts
	node tests/test_amended_count_producer.ts
	node tests/test_report_suffix.ts
	node tests/test_report_readback.ts
	node tests/test_mixed_amended_tally.ts
	node tests/test_amended_dispute.ts
	node tests/test_amended_agreement.ts
	node tests/test_agreement_report.ts
	node tests/test_held_close.ts
	node tests/test_wire_replays.ts
	node tests/test_witness_quorums.ts
	node tests/test_wire_undeclared_witness.ts
	node tests/test_chapter_seven_tiles.ts
	node tests/chapter-five.ts
	node tests/test_timed_protocol.ts
	node tests/test_review.ts
	node tests/test_review_acquisition.ts
	python3 tests/test_reconcile.py
	python3 tests/test_private_selection.py
	"$(LAKE)" env lean --run tests/PrivateSelection.lean
	"$(LAKE)" env lean --run tests/CborRows.lean
	"$(LAKE)" env lean --run tests/Format2Suite.lean
	"$(LAKE)" env lean --run tests/Reduce256.lean
	"$(LAKE)" env lean --run tests/Scalar256.lean
	"$(LAKE)" env lean --run tests/ScalarSelect.lean
	"$(LAKE)" env lean --run tests/SimulationScan.lean
	"$(LAKE)" env lean --run tests/Format2Nonce.lean
	"$(LAKE)" env lean -DwarningAsError=true --run tests/ChapterThree.lean
	"$(LAKE)" env lean -DwarningAsError=true --run tests/DerivationAnswers.lean
	"$(LAKE)" env lean --run tests/ContestRandomness.lean
	"$(LAKE)" env lean --run tests/ContestProof.lean
	"$(LAKE)" env lean --run tests/DraftBallot.lean
	"$(LAKE)" env lean --run tests/ElectionContext.lean
	"$(LAKE)" env lean --run tests/Credential.lean
	"$(LAKE)" build SafeVote.Format2.WebAuthnEnrollment
	"$(LAKE)" env lean --run tests/WebAuthnPreview.lean
	"$(LAKE)" exe test-webauthn-enrollment tests/fixtures/webauthn-enrollment.txt
	"$(LAKE)" env lean --run tests/Roll.lean
	"$(LAKE)" env lean --run tests/Admission.lean
	"$(LAKE)" env lean --run tests/Canvass.lean
	"$(LAKE)" env lean --run tests/CanvassIndex.lean
	"$(LAKE)" env lean --run tests/ShakeInput.lean
	"$(LAKE)" env lean --run tests/TallyLog.lean
	"$(LAKE)" env lean --run tests/SumGroups.lean
	"$(LAKE)" env lean --run tests/MixUnits.lean
	"$(LAKE)" env lean --run tests/OpenCrossCheck.lean
	"$(LAKE)" env lean --run tests/SumAggregate.lean
	"$(LAKE)" env lean --run tests/Attachments.lean
	"$(LAKE)" env lean --run tests/GuardianProof.lean

# The signed fixtures do substantial 4096-bit arithmetic. Compile their
# drivers against the full test archives. Native clients only need a subset.
.PHONY: signed-ballot-test verify-canvass shuffle-transport-test test-archives
test-archives:
	"$(LAKE)" build SafeVote:static Hash:static

signed-ballot-test: drivers := SignedBallot ChoiceName ChoiceWire AuthenticatedDraft CheckpointPart CheckpointTimes Recency RollEvidence RollAmendment Authorities DefinitionEffects DefinitionAmendment DefinitionBallot DefinitionDiff DefinitionSelection AmendedSchedule CeremonyCommit CeremonyKeys CeremonyPairs CeremonyShare OpenedShare CeremonyFinal Ceremony CeremonyThree CeremonyFour CeremonyFive GuardianSubsets RecipientShares Audit AccountScan MultiAudit RecordedViews Decision Close ZeroReport Readiness ReadinessRow OpenRow OpeningEvidence WitnessedOpening CloseProducer TestSetup Lifecycle CountRow SumShares TestGuardian Tally PendingRecovery WitnessedSelection
signed-ballot-test: drivers += OpenPlaintext OpenTotals WitnessedReports OpenDistricts OpenTallyWire Receipt AdmissionReceipt
signed-ballot-test: drivers += ChapterSix ChapterTen
signed-ballot-test: drivers += CountyAccounts CountyHistory CountySumInput CountyMixInput
signed-ballot-test: drivers += CheckReport WitnessedMix BallotsRow OpenCountRow AuthenticatedCountRows DefinitionSuites ShuffleCommitments ShuffleTranscript ShuffleProduct ShuffleMembership ShuffleParallel ShuffleLarge ShuffleFile MixOutput MixReplay MixWitness MixReports
verify-canvass: drivers := Lifecycle
shuffle-transport-test: drivers := ShuffleTransport
shuffle-transport-test: driver_args := --county
signed-ballot-test verify-canvass shuffle-transport-test: test-archives
	@set -eu; work=$$(mktemp -d); trap 'rm -rf "$$work"' EXIT; \
	for test in $(drivers); do \
		echo "Checking $$test with compiled Lean"; \
		if [ "$$test" = WitnessedSelection ]; then \
			"$(LAKE)" build test-witnessed-selection; \
			.lake/build/bin/test-witnessed-selection $(driver_args); \
			continue; \
		fi; \
		"$(LAKE)" env lean -c "$$work/$$test.c" "tests/$$test.lean"; \
		"$(LAKE)" env leanc -O3 -o "$$work/$$test" "$$work/$$test.c" \
			.lake/build/lib/libsafevote_SafeVote.a .lake/build/lib/libsafevote_Hash.a; \
		"$$work/$$test" $(driver_args); \
	done

.PHONY: mix-file-test
mix-file-test: test-archives
	"$(LAKE)" build safevote-mix-test
	@set -eu; work=$$(mktemp -d); trap 'rm -rf "$$work"' EXIT; \
	node tests/mix-packet.ts "$$work"; \
	"$(LAKE)" env lean -c "$$work/check.c" tests/MixPacket.lean; \
	"$(LAKE)" env leanc -O3 -o "$$work/check" "$$work/check.c" \
		.lake/build/lib/libsafevote_SafeVote.a .lake/build/lib/libsafevote_Hash.a; \
	"$$work/check" "$$work"; \
	pin=$$(cat "$$work/pin.hex"); code=$$(cat "$$work/code.hex"); \
	verify() { .lake/build/bin/safevote-mix-test "$$@" < "$$work/record.svu2" > "$$work/events"; }; \
	verify "$$pin" "$$code"; cmp "$$work/events.json" "$$work/events"; \
	for bad in "$$pin" "$$code"; do \
		if verify "$$bad" "$$bad"; then echo "accepted mismatched election pins"; exit 1; else test $$? -eq 1; fi; \
		test ! -s "$$work/events"; \
	done

# The county drivers are offline test tools. Only the explicit full run
# generates 48,898 fresh hybrid credentials and sealed ballots.
.PHONY: county-history-drivers county-history-test
county-history-drivers: test-archives
	@set -eu; mkdir -p build/county; \
	for name in CountySeal CountyReplay; do \
		"$(LAKE)" env lean -DwarningAsError=true -c "build/county/$$name.c" "tests/$$name.lean"; \
		"$(LAKE)" env leanc -O3 -o "build/county/$$name" "build/county/$$name.c" \
			.lake/build/lib/libsafevote_SafeVote.a .lake/build/lib/libsafevote_Hash.a; \
	done

county-history-test: county-history-drivers
	"$(LAKE)" build test-county-files
	node tests/test_county_writer.ts
	@set -eu; work=$$(mktemp -d); trap 'rm -rf "$$work"' EXIT; \
	for n in 2 65; do \
		if [ "$$n" = 65 ]; then \
			node tests/generate-views.ts --county-files 65 "$$work/65"; \
			test ! -e "$$work/65/record.svu2"; \
			.lake/build/bin/test-county-files "$$work/65"; \
		else \
			node tests/generate-views.ts --county-history "$$n" "$$work/$$n"; \
		fi; \
		build/county/CountyReplay "$$work/$$n" "$$n"; \
		node tests/check-county-history.ts "$$work/$$n" "$$n"; \
	done

.PHONY: county-packet-test
county-packet-test: county-history-drivers
	"$(LAKE)" build safevote-mix-test test-county-files
	@set -eu; work=$$(mktemp -d); trap 'rm -rf "$$work"' EXIT; \
	"$(LAKE)" env lean -DwarningAsError=true -c "$$work/check.c" tests/CountyPacket.lean; \
	"$(LAKE)" env leanc -O3 -o "$$work/check" "$$work/check.c" \
		.lake/build/lib/libsafevote_SafeVote.a .lake/build/lib/libsafevote_Hash.a; \
	for caseName in 2 65 aligned; do \
		d="$$work/$$caseName"; \
		if [ "$$caseName" = aligned ]; then \
			node tests/generate-views.ts --county-aligned 65 "$$d"; \
			"$$work/check" "$$d" 65 --aligned; \
			node tests/test_county_files.ts "$$d"; \
		else \
			node tests/generate-views.ts --county-packet "$$caseName" "$$d"; \
			"$$work/check" "$$d" "$$caseName"; \
		fi; \
		.lake/build/bin/safevote-mix-test --county "$$(cat "$$d/pin.hex")" "$$(cat "$$d/code.hex")" \
			< "$$d/record.svu2" > "$$work/verified"; \
		cmp "$$d/events.json" "$$work/verified"; \
	done

.PHONY: curve-write-in-driver curve-write-in-test
curve-write-in-driver: test-archives
	mkdir -p build/curve
	"$(LAKE)" env lean -DwarningAsError=true -c build/curve/CurveWriteIn.c tests/CurveWriteIn.lean
	"$(LAKE)" env leanc -O3 -o build/curve/CurveWriteIn build/curve/CurveWriteIn.c \
		.lake/build/lib/libsafevote_SafeVote.a .lake/build/lib/libsafevote_Hash.a

curve-write-in-test: curve-write-in-driver
	build/curve/CurveWriteIn

.PHONY: curve-shuffle-driver curve-shuffle-test
curve-shuffle-driver: test-archives
	mkdir -p build/shuffle
	"$(LAKE)" env lean -DwarningAsError=true -c build/shuffle/CurveShuffle.c tests/CurveShuffle.lean
	"$(LAKE)" env leanc -O3 -o build/shuffle/CurveShuffle build/shuffle/CurveShuffle.c \
		.lake/build/lib/libsafevote_SafeVote.a .lake/build/lib/libsafevote_Hash.a

curve-shuffle-test: node_modules/.safevote-stamp curve-shuffle-driver
	"$(LAKE)" env lean -DwarningAsError=true --run tests/P384Hash.lean
	"$(LAKE)" env lean -DwarningAsError=true --run tests/CurveShuffleProof.lean
	node tests/p384-shuffle-group.ts
	@set -eu; work=$$(mktemp -d); trap 'rm -rf "$$work"' EXIT; \
		node tests/curve-shuffle-vector.ts "$$work"; \
		cmp docs/measurements/curve-shuffle/manifest.json "$$work/manifest.json"; \
		build/shuffle/CurveShuffle "$$work" 858f422fe79d813d06beca25a2d3188e97ac91399db84f202f40fe0e4ba96b45

.PHONY: shuffle-scale-driver
shuffle-scale-driver: test-archives
	mkdir -p build/shuffle
	"$(LAKE)" env lean -DwarningAsError=true -c build/shuffle/ShuffleScale.c tests/ShuffleScale.lean
	"$(LAKE)" env leanc -O3 -o build/shuffle/ShuffleScale build/shuffle/ShuffleScale.c \
		.lake/build/lib/libsafevote_SafeVote.a .lake/build/lib/libsafevote_Hash.a

# Rebuild the first one-column integer proof larger than the inline byte cap.
# Keep this slower independent prover outside the everyday signed-ballot suite.
.PHONY: shuffle-955-test
shuffle-955-test: test-archives
	@set -eu; work=$$(mktemp -d); trap 'rm -rf "$$work"' EXIT; \
	node tests/large-shuffle-vector.ts "$$work"; \
	"$(LAKE)" env lean -c "$$work/check.c" tests/LargeShuffleVector.lean; \
	"$(LAKE)" env leanc -O3 -o "$$work/check" "$$work/check.c" \
		.lake/build/lib/libsafevote_SafeVote.a .lake/build/lib/libsafevote_Hash.a; \
	for trial in honest changed wrong-root truncated; do \
		"$$work/check" "$$work" "$$trial"; \
	done

.PHONY: indexed-roll-test
indexed-roll-test: test-archives
	@set -eu; work=$$(mktemp -d); trap 'rm -rf "$$work"' EXIT; \
	"$(LAKE)" env lean -c "$$work/IndexedRoll.c" tests/IndexedRoll.lean; \
	"$(LAKE)" env leanc -O3 -o "$$work/IndexedRoll" "$$work/IndexedRoll.c" \
		.lake/build/lib/libsafevote_SafeVote.a .lake/build/lib/libsafevote_Hash.a; \
	for policy in none last-counts reissue; do \
		node tests/generate-views.ts --scan-policy "$$policy" > "$$work/history"; \
		"$$work/IndexedRoll" "$$policy" "$$work/history"; \
	done

.PHONY: verify-ceremony-stream-test
verify-ceremony-stream-test: build test-archives
	@set -eu; work=$$(mktemp -d); trap 'rm -rf "$$work"' EXIT; \
	"$(LAKE)" env lean -DwarningAsError=true -c "$$work/reference.c" tests/CeremonyStreamReference.lean; \
	"$(LAKE)" env leanc -O3 -o "$$work/reference" "$$work/reference.c" \
		.lake/build/lib/libsafevote_SafeVote.a .lake/build/lib/libsafevote_Hash.a; \
	node tests/test_ceremony_stream.ts "$$work/reference"

sig-test: build
	"$(LAKE)" env lean -DwarningAsError=true --run tests/Der.lean
	node tests/test_sig.ts $(SIG)

clients: poll-cli native
	./scripts/check-clients.sh
	./scripts/check-draft-clients.sh

.PHONY: draft-clients native-private-hacl draft-clients-hacl
native-private-hacl:
	./scripts/build-native.sh --private-hacl

draft-clients-hacl: native-private-hacl node_modules/.safevote-stamp
	./scripts/check-draft-clients.sh --private-hacl

draft-clients: native node_modules/.safevote-stamp
	./scripts/check-draft-clients.sh

ui-test: integrity-test voter-session-test organizer-session-test
	node tests/test_i18n.ts
	node tests/test_video.ts

.PHONY: voter-session-test
voter-session-test: node_modules/.safevote-stamp
	node tests/test_retry_buffers.ts
	node tests/test_voter_transport.ts
	node tests/test_assignment_files.ts
	node tests/test_assignment_code.ts
	node tests/test_assignment_identity.ts
	node tests/test_voting_passkey.ts
	node tests/test_hosted_voter_session.ts

.PHONY: research-test
research-test:
	"$(LAKE)" build SafeVote.Core SafeVote.Helios SafeVote.ElectionGuard.Context SafeVote.Remote SafeVote.JsonDecode
	"$(LAKE)" env lean --run tests/TallyModel.lean
	"$(LAKE)" env lean --run tests/ResearchModels.lean

# The engine's own tests. The shuffle's is a plain Node script. The codecs and the log of format 2
# need the build: the Lean executable and the TypeScript get the same input and must reply alike.
.PHONY: engine-test
engine-test: build node_modules/.safevote-stamp
	node tests/test_platform_grant.ts
	node tests/test_platform_commands.ts
	node tests/test_witnessed_platform.ts
	node tests/test_witnessed_platform.ts --final
	node tests/test_platform_claim.ts
	node tests/test_platform_replacement.ts
	node tests/test_shuffle.ts
	node tests/test_shuffle_vectors.ts
	node tests/test_shuffle_seeded.ts
	node tests/test_cbor.ts
	node tests/test_entry.ts
	node tests/test_header.ts
	"$(LAKE)" build SafeVote.Format2.WriteInOpening
	"$(LAKE)" env lean --run tests/Parts.lean
	"$(LAKE)" env lean --run tests/WriteInOpening.lean
	node tests/fuzz_cbor.ts --cases 20000
	"$(LAKE)" build SafeVote.Log.Exchange
	"$(LAKE)" env lean -DwarningAsError=true --run tests/C2SPExchange.lean
	node tests/test_log.ts
	node tests/test_log_stream.ts
	LAKE="$(LAKE)" node tests/test_intake_replies.ts
	node tests/fuzz_log.ts --cases 300

# Compare signed Format 2 outcomes on native Lean and browser Wasm.
# A longer campaign: make fuzz FUZZ="--seeds 1,2,3 --cases 5000"
# Compare the Lean codec with the test oracle: make fuzz FUZZ_CBOR="--seeds 1,2,3,4 --cases 500000"
.PHONY: fuzz
FUZZ ?= --seeds 1 --cases 2000
FUZZ_CBOR ?= --seeds 1 --cases 500000
fuzz: build build/wasm/format2.wasm node_modules/.safevote-stamp
	node tests/fuzz_format2.ts $(FUZZ)
	node tests/format2-receipt-cases.ts
	node tests/test_receipt_privacy.ts
	node tests/fuzz_cbor.ts $(FUZZ_CBOR)
	node tests/fuzz_log.ts $(FUZZ)

# Protocol models. spec needs Node only. spec-verify needs `npx quint veil install` in specs/ once.
.PHONY: spec spec-test spec-verify guardian-replay
spec: specs/node_modules/.safevote-stamp
	node specs/check.ts

guardian-replay: test-archives specs/node_modules/.safevote-stamp
	@set -eu; work=$$(mktemp -d); trap 'rm -rf "$$work"' EXIT; \
	"$(LAKE)" env lean -c "$$work/replay.c" tests/GuardianExchangeReplay.lean; \
	"$(LAKE)" env leanc -O3 -o "$$work/replay" "$$work/replay.c" \
		.lake/build/lib/libsafevote_SafeVote.a .lake/build/lib/libsafevote_Hash.a; \
	node specs/mbt/guardian-exchange.ts "$$work/replay"

spec-test: build guardian-replay specs/node_modules/.safevote-stamp
	"$(LAKE)" build SafeVote.Format2.AdmissionWindow
	LAKE="$(LAKE)" node specs/mbt/admission-window.ts
	node specs/mbt/clock-retention.ts
	node specs/mbt/clock-repair.ts
	node specs/mbt/intake-format2.ts
	node tests/test_revision_rival.ts
	node tests/test_revision_rival_crash.ts
	node specs/mbt/reservation-journal.ts
	node specs/mbt/displacement-handoff.ts
	node specs/mbt/displacement-cases.ts
	node specs/mbt/append-ack.ts
	node specs/mbt/guarded-freeze.ts
	node specs/mbt/voter-signing.ts
	python3 -IB specs/mbt/device-grants.py
	node specs/mbt/close-binding.ts
	node specs/mbt/guarded-close.ts
	node specs/mbt/signer-provisioning.ts
	node specs/mbt/voting-signer.ts
	node specs/mbt/checkpoint-signer.ts
	node specs/mbt/admission-signer.ts
	node specs/mbt/guarded-canvass.ts
	node specs/mbt/guarded-tally.ts
	node specs/mbt/management.ts
	node tests/test_observer_authorization.ts --model
	node tests/test_observer_authorization.ts --pause-model
	node specs/mbt/roster-approval.ts
	node specs/mbt/roster-recovery.ts
	node specs/mbt/roster-binding.ts
	node specs/mbt/assignment-recovery.ts
	node specs/mbt/access-withdrawal.ts
	node specs/mbt/recording.ts
	node specs/mbt/retention.ts

spec-verify: specs/node_modules/.safevote-stamp
	node specs/check.ts verify

.PHONY: hosted-install hosted-test hosted-browser-test
hosted-install: remote/organizer/node_modules/.safevote-stamp remote/federation/node_modules/.safevote-stamp deploy/node_modules/.safevote-stamp

%/node_modules/.safevote-stamp: %/package-lock.json %/package.json
	npm ci --prefix $* --ignore-scripts --no-audit --no-fund
	@touch $@

.PHONY: publication-test
publication-test: poll-cli
	"$(LAKE)" build safevote-tiled-log
	node publication/test.ts
	node tests/test_tiled_log.ts
	node tests/test_checkpoint_witness.ts

.PHONY: retention-test hosted-format2-test
.PHONY: release-repair-test
release-repair-test: poll-cli
	node tests/test_repair_approval.ts
	node tests/test_repair_ports.ts
	node tests/test_repair_journal.ts
	node tests/test_repair_roles.ts
	node tests/test_repair_poll.ts
	node tests/test_repair_evidence.ts
	node tests/test_repair_installation.ts
	node tests/test_repair_lifecycle.ts
	node tests/test_release_repair.ts

retention-test: release-repair-test
	node tests/test_device_gate.ts
	node tests/test_prefix_delta.ts
	node tests/test_prefix.ts
	node tests/test_prefix_capacity.ts
	node tests/test_prefix_clock.ts
	node tests/test_clock_interruption.ts
	node tests/retained-window.ts
	node tests/test_recovery_snapshot.ts
	node tests/test_compare_poll.ts
	node tests/test_export_history.ts
	node tests/test_observer_history.ts
	node tests/test_observer_authorization.ts
	python3 -IB tests/test_observer_register.py
	python3 -IB tests/test_observer_pause.py
	node tests/test_reservation_custody.ts
	node tests/test_sqlite_custody.ts
	node tests/test_close_binding.ts
	node tests/test_close_binding_crash.ts
	node tests/test_custody_identity.ts
	node tests/test_custody_restart.ts
	node tests/test_displacement.ts
	node tests/test_displacement_reservation.ts
	node tests/test_displacement_window.ts
	node tests/test_custody_crash.ts
	node tests/test_custody_dispatch.ts
	node tests/test_recover_clock.ts
	node tests/test_repair_clock_command.ts
	node tests/test_recover_ack.ts
	node tests/test_acknowledge_recording.ts
	node tests/test_custody_window.ts
	node tests/test_poll_recording.ts
	node tests/test_freeze_custody.ts
	node tests/test_guarded_freeze.ts
	node tests/test_close_custody.ts
	node tests/test_sqlite_close_custody.ts
	node tests/test_voting_close.ts
	node tests/test_voting_signer.ts
	node tests/test_signer_provisioning.ts
	node tests/test_signer_provisioning_crash.ts
	node tests/test_provisioned_close.ts
	node tests/test_canvass_signer.ts
	node tests/test_witness_store.ts
	node tests/test_witness_signer.ts
	node tests/test_admission_signer.ts
	node tests/test_admission_restart.ts
	node tests/test_poll_witness.ts
	node tests/test_opening_witness.ts
	node tests/test_close_dispatch.ts
	node tests/test_recorder_signature_crash.ts
	node tests/test_recorder_close_race.ts
	node tests/test_guarded_canvass.ts
	node tests/test_count_recovery.ts
	node tests/test_guarded_replay.ts
	node tests/test_count_crash.ts
	node tests/test_count_key.ts
	node tests/test_count_key_enrollment.ts
	node tests/test_voting_key_enrollment.ts
	node tests/test_count_signer_pipe.ts
	node tests/benchmark_count_signer.ts 1
	node tests/test_count_signer_store.ts
	node tests/test_key_verifier.ts
	node tests/test_count_signer_recorder.ts
	node tests/test_count_signer_crash.ts
	node tests/test_frozen_decision.ts
	node tests/test_frozen_count_custody.ts
	node tests/test_frozen_evidence.ts
	node tests/test_frozen_transfer.ts
	node tests/test_recorder_close.ts
	node tests/test_retained_store.ts
	node tests/test_poll_archive.ts
	node tests/test_poll_retention.ts
	node tests/test_archive_command.ts

hosted-format2-test: open-election-cli hosted-install retention-test specs/node_modules/.safevote-stamp
	node tests/test_poll_options.ts
	node tests/test_roster_command.ts
	node tests/test_provision_modules.ts
	./deploy/test-postgres.sh deploy/postgres/test-bootstrap.ts
	./deploy/test-postgres.sh deploy/postgres/test-provision-poll.ts
	./deploy/test-postgres.sh deploy/postgres/test-poll-store.ts
	./deploy/test-postgres.sh tests/test_guarded_replay.ts
	node tests/test_format2_assignments.ts
	node tests/test_approval_store.ts
	node tests/test_enrollment_claim.ts
	node tests/test_access_checkpoint.ts
	node tests/test_registrar_withdrawal.ts
	node tests/test_succession.ts
	node tests/test_recent_accounts.ts
	node tests/test_handover.ts
	node tests/test_format2_voter_server.ts
	node tests/test_wire_intake.ts
	node tests/test_wire_service.ts
	node tests/test_open_wire_service.ts
	./deploy/test-postgres.sh tests/test_open_store.ts
	node tests/test_platform_service.ts
	node tests/test_platform_lifecycle.ts
	./deploy/test-postgres.sh deploy/postgres/test-format2.ts
	./deploy/test-postgres.sh deploy/postgres/test-window.ts
	./deploy/test-postgres.sh deploy/postgres/test-displacement-window.ts
	./deploy/test-postgres.sh deploy/postgres/test-displacement-cases.ts
	./deploy/test-postgres.sh deploy/postgres/test-displacement-handoff.ts
	./deploy/test-postgres.sh deploy/postgres/test-intake-format2.ts
	./deploy/test-postgres.sh deploy/postgres/test-revision-rival.ts
	./deploy/test-postgres.sh deploy/postgres/test-revision-rival-crash.ts
	./deploy/test-postgres.sh deploy/postgres/test-retained-window.ts
	./deploy/test-postgres.sh deploy/postgres/test-recovery-snapshot.ts
	./deploy/test-postgres.sh deploy/postgres/test-custody.ts
	./deploy/test-postgres.sh deploy/postgres/test-custody-dispatch.ts
	./deploy/test-postgres.sh deploy/postgres/test-recover-clock.ts
	./deploy/test-postgres.sh tests/test_schedule_install.ts
	./deploy/test-postgres.sh tests/test_repair_clock_command.ts
	./deploy/test-postgres.sh deploy/postgres/test-recover-ack.ts
	./deploy/test-postgres.sh tests/test_acknowledge_recording.ts
	./deploy/test-postgres.sh deploy/postgres/test-custody-restart.ts
	./deploy/test-postgres.sh deploy/postgres/test-guarded-freeze.ts
	./deploy/test-postgres.sh deploy/postgres/test-recorder-close.ts
	./deploy/test-postgres.sh deploy/postgres/test-voting-signer.ts
	./deploy/test-postgres.sh deploy/postgres/test-guarded-canvass.ts
	./deploy/test-postgres.sh deploy/postgres/test-count-recovery.ts
	./deploy/test-postgres.sh deploy/postgres/test-count-signer.ts
	./deploy/test-postgres.sh deploy/postgres/test-frozen-handoff.ts
	./deploy/test-postgres.sh deploy/postgres/test-retained-count.ts
	./deploy/test-postgres.sh deploy/postgres/test-retention-traces.ts
	./deploy/test-postgres.sh deploy/postgres/test-transfer.ts
	./deploy/test-postgres.sh deploy/postgres/test-transfer-refusals.ts
	./deploy/test-postgres.sh deploy/postgres/test-transfer-traces.ts
	./deploy/test-postgres.sh deploy/postgres/test-primary-loss.ts
	./deploy/test-postgres.sh deploy/postgres/test-format2-routes.ts

.PHONY: organizer-session-test
organizer-session-test:
	node tests/test_account_events.ts
	node tests/test_account_session.ts
	node tests/test_operation_session.ts
	node tests/test_open_count_session.ts
	node tests/test_setup_session.ts
	node tests/test_proposal_form.ts

.PHONY: hosted-format2-browser-test hosted-voter-browser-test hosted-postgres-browser-test
hosted-format2-browser-test: hosted-voter-browser-test hosted-postgres-browser-test
hosted-voter-browser-test hosted-postgres-browser-test: organizer-session-test voter-session-test poll-cli review-web voter-web receipt dev-web hosted-install browser-install

# The same local voter journeys also run in each engine selected by engines-test.
HOSTED_VOTER_JOURNEYS := test_voter_retry test_concurrent_cast test_voter_office_check test_voter_hours
hosted-voter-browser-test:
	for journey in $(HOSTED_VOTER_JOURNEYS); do SV_A11Y=1 node tests/$$journey.ts || exit 1; done

hosted-postgres-browser-test:
	./deploy/test-postgres.sh deploy/postgres/test-format2-origins.ts
	./deploy/test-postgres.sh deploy/postgres/test-format2-browser.ts

.PHONY: served-test
served-test: poll-cli integrity-test remote/organizer/node_modules/.safevote-stamp
	node tests/test_served.ts

hosted-test: build review-web hosted-install hosted-format2-test
	node tests/test_identity_startup.ts
	node tests/test_organizer.ts
	node tests/test_federation.ts

hosted-browser-test: poll-test open-election-cli build/fixture-openssl
	node tests/test_organizer_review.ts
	node tests/test_organizer_account.ts
	node tests/test_schedule_install.ts --operator-page
	node tests/test_schedule_setup.ts
	node tests/test_open_count_page.ts
	node tests/test_open_setup_page.ts
	node tests/test_run_open_election.ts

.PHONY: browser-install browser-engines engines-test accessibility-test
browser-install: tests/node_modules/.safevote-stamp

# Playwright's own WebKit build, kept in the user's cache. On Linux,
# ENGINE_FLAGS=--with-deps also installs the system libraries it needs.
ENGINES ?= webkit
ENGINE_FLAGS ?=
browser-engines: browser-install
	cd tests && npx --no-install playwright-core install $(ENGINE_FLAGS) $(ENGINES)

# Exercise the voter journeys and organizer approval with a virtual passkey.
engines-test: open-election-cli web review-web hosted-install browser-install build/fixture-openssl
	for engine in $(ENGINES); do \
	  for journey in $(HOSTED_VOTER_JOURNEYS) test_dev test_organizer_review test_organizer_account test_schedule_setup test_open_count_page test_open_setup_page test_run_open_election; do \
	    SV_ENGINE=$$engine node tests/$$journey.ts || exit 1; \
	  done; \
	  SV_ENGINE=$$engine node tests/test_schedule_install.ts --operator-page || exit 1; \
	done

accessibility-test: poll-cli web hosted-install browser-install
	SV_A11Y=1 node ui/receipt/test-browser.ts
	SV_A11Y=1 node tests/test_organizer_account.ts
	SV_A11Y=1 node tests/format2-origins.ts
	SV_A11Y=1 node tests/test_dev.ts

# Every component and screen as a story. `make screens` serves them while you edit.
# `make screens-test` builds them, checks each one and writes its pictures to build/screens/.
# With AGAINST=<the folder of an earlier run> it also writes build/screens/changes.html,
# which shows each changed picture beside the one it replaced.
.PHONY: screens-install screens screens-build screens-test
screens-install: ui/storybook/node_modules/.safevote-stamp

screens: node_modules/.safevote-stamp screens-install
	cd ui/storybook && npx --no-install storybook dev -c config --host 127.0.0.1 -p 6006 \
	  --ci --disable-telemetry --no-version-updates

screens-build: node_modules/.safevote-stamp screens-install
	cd ui/storybook && npx --no-install storybook build -c config -o ../../build/storybook \
	  --quiet --disable-telemetry

screens-test: screens-build browser-install
	node tests/screens.ts build/storybook build/screens $(if $(AGAINST),--against $(AGAINST))

# The explainer film, in video/. `make video-preview` plays it and redraws as you edit.
# `make video` renders build/video/safevote.mp4 with any sound files in video/audio/ mixed in.
# `make video-sound` generates the narration and the music with Runway. It needs
# RUNWAYML_API_SECRET, in the environment or in .env.
# It needs ffmpeg and a Chromium-family browser: the one CHROMIUM names, or else an installed
# Chrome, Brave, Chromium or Edge. Pass options to the renderer with
# VIDEO, for example VIDEO="--shot sealed" or VIDEO="--at 12,40.5" for stills.
.PHONY: video video-preview video-stills video-script video-sound video-web
VIDEO ?=
video-preview: node_modules/.safevote-stamp
	node video/preview.ts

video: node_modules/.safevote-stamp browser-install
	node video/render.ts $(VIDEO)

.PHONY: video-score video-scored video-score-test
video-score: node_modules/.safevote-stamp
	node video/score.ts

video-score-test: video-score
	node tests/test_video.ts
	node tests/test_video_narration.ts

video-scored: video-score browser-install
	node video/render.ts --score

video-stills: node_modules/.safevote-stamp browser-install
	node video/render.ts --stills $(VIDEO)

video-script: node_modules/.safevote-stamp
	node video/script.ts

video-sound: node_modules/.safevote-stamp
	node video/sound.ts $(VIDEO)

# A copy of the rendered film small enough to upload to GitHub, which shows it in the README.
video-web:
	ffmpeg -hide_banner -loglevel error -y -i build/video/safevote.mp4 -c:v libx264 -preset slow \
	  -crf 23 -pix_fmt yuv420p -c:a aac -b:a 128k -movflags +faststart build/video/safevote-web.mp4

.PHONY: web typecheck
node_modules/.safevote-stamp: package.json package-lock.json
	npm ci --ignore-scripts --no-audit --no-fund
	@touch $@

web: node_modules/.safevote-stamp dev-cores
	node scripts/build-current-web.ts

typecheck: node_modules/.safevote-stamp hosted-install browser-install screens-install
	node scripts/check-source.ts
	npm run typecheck

# A page that a service sends names the SHA-256 of each script and stylesheet, and
# a browser refuses a file that does not match. integrity-test checks the built
# Format 2 pages, and served-test runs it too. integrity-browser-test opens them in a
# browser and changes one byte: Chromium, or WebKit with SV_ENGINE=webkit.
.PHONY: integrity-test integrity-browser-test
integrity-test: web
	node tests/test_integrity.ts
	node tests/test_wasm_inputs.ts

integrity-browser-test: integrity-test browser-install
	node tests/test_integrity_browser.ts

# Reproducible builds: docs/reproducible-builds.md. manifest builds everything
# this platform ships and writes build/manifest.json: the commit, the tools and
# the SHA-256 of every shipped file. reproduce builds the commit twice from
# nothing, in two folders and two environments, and fails if one file differs.
# reproduce-test checks the tool that writes and compares manifests, and that
# everything a build takes from outside is still pinned. It needs Node only, and
# ui-test runs it too.
.PHONY: manifest reproduce reproduce-test kit-test
kit-test:
	python3 -IB -m unittest discover -s tests -p 'test_kit_*.py'

manifest: poll-cli web native
	$(if $(filter Darwin,$(shell uname -s)),./scripts/build-swift-desk.sh)
	node scripts/manifest.ts write build/manifest.json $(if $(COMMIT),--commit "$(COMMIT)")

reproduce:
	./scripts/reproduce.sh

reproduce-test:
	node tests/test_manifest.ts
	node tests/test_pins.ts

# Lake links the verifier for the macOS version in MACOSX_DEPLOYMENT_TARGET when
# the environment has one, so the same commit would build to other bytes. No
# build here takes that version from the environment. The host library and the
# desk app name theirs in their build scripts.
unexport MACOSX_DEPLOYMENT_TARGET

ui-test: reproduce-test

# One gate for every TypeScript change: formatting, type-aware lint and strict types.
.PHONY: format format-check lint check
format: node_modules/.safevote-stamp
	npm run format

format-check: node_modules/.safevote-stamp
	npm run format:check

lint: node_modules/.safevote-stamp hosted-install browser-install screens-install
	npm run lint

# Verify the retained summaries against the same expectations as fresh elections.
.PHONY: rule-evidence
rule-evidence: node_modules/.safevote-stamp
	node tests/test_rule_matrix.ts --reconcile docs/measurements/rule-combinations-1530983e/results.jsonl
	node tests/test_rule_matrix.ts --blank-column --reconcile docs/measurements/rule-blank-column/results.jsonl
	node tests/test_rule_quorums.ts --reconcile docs/measurements/rule-quorums/results.jsonl
	node tests/test_rule_guardians.ts --reconcile docs/measurements/rule-guardians/results.jsonl
	node tests/test_rule_guardians.ts --ceiling --reconcile docs/measurements/rule-guardians/ceiling.jsonl
	node tests/test_rule_styles.ts --reconcile docs/measurements/rule-styles/results.jsonl
	node tests/test_rule_capacity.ts --reconcile docs/measurements/rule-capacity/results.jsonl
	node tests/test_rule_joined.ts --reconcile docs/measurements/rule-joined/results.jsonl
	node tests/test_rule_joined.ts --review --reconcile docs/measurements/rule-joined/review.jsonl

check: format-check lint typecheck rule-evidence
	python3 -IB deploy/container/test_image_contents.py
	python3 -IB scripts/check-open-work.py
	python3 -IB tests/test_open_work.py
	python3 -IB tests/test_kit_action_workflows.py
	python3 -IB tests/test_signature_campaign.py
	python3 -IB scripts/check-signature-campaign.py docs/measurements/signatures-e6bbf3f6/campaign.txt
	python3 -IB tests/test_wire_vectors.py
	python3 -IB scripts/check-wire-coverage.py
	python3 -IB tests/test_wire_coverage.py
	python3 -IB tests/test_nist_catalog.py
	node tests/test_poll_resources.ts
	node tests/test_compare_poll_uploads.ts
	node tests/test_measure_poll.ts
	python3 -IB tests/test_android_device.py
	python3 -IB tests/test_android_draft_object.py
	python3 -IB tests/test_android_gradle.py
	python3 -IB tests/test_android_jdk.py
	python3 -IB tests/test_android_ndk.py
	python3 -IB tests/test_android_maven.py
	python3 -IB tests/test_android_jni.py
	python3 -IB tests/test_append_profile.py
	python3 -IB tests/test_android_sdk.py
	python3 -IB tests/test_native_arithmetic.py
	python3 -IB tests/test_ios_draft_benchmark.py
	python3 -IB tests/test_ios_draft_routing.py
	python3 -IB tests/test_desktop_draft_routing.py
	python3 -IB tests/test_linux_draft_routing.py
	python3 -IB tests/test_wasm_link_map.py
	python3 -IB tests/test_hacl_extraction.py
	python3 -IB tests/test_draft_routing.py
	python3 -IB tests/test_browser_code.py
	node scripts/check-format2-service.ts
	node tests/test_provision_modules.ts

.PHONY: help doctor dev verify
help:
	@printf '%s\n' 'make doctor     Check local prerequisites' \
	  'make dev        Start a temporary election on this computer' \
	  'make receipt    Build the standalone format 2 receipt checker' \
	  'make verify     Check both Format 2 receipts and the tally in Lean, offline' \
	  'make verify-recorded  Replay the signed format 2 ballot fixture' \
	  'make comparison-examples  Write synthetic public records and paired files for offline checks' \
	  'make verify-agreement-report   Inspect both sources’ signed checkpoint times' \
	  'make verify-amended-agreement  Compare two complete amended election histories' \
	  'make verify-amended-tally    Recount signed totals after definition changes' \
	  'make verify-amended-canvass  Check both closes and final ballot selection after amendments' \
	  'make check-submission  Check a signed format 2 candidate against a witnessed history' \
	  'make verify-opening     Check guardian readiness and signed zero reports' \
	  'make verify-admissions  Replay every ballot through rule and credential changes' \
	  'make verify-definition  Check witnessed rule changes and a recorded ballot' \
	  'make verify-exchange  Check NIST pre-election and results examples' \
	  'make verify-tally  Recount witnessed format 2 integer elections' \
	  'make verify-canvass  Check signed closes, selection and encrypted products' \
	  'make benchmark  Time a signed Format 2 browser recount against native Lean' \
	  'make run-election  Run a local Format 2 election with two passkeys and test devices' \
	  'make run-election-with-voter  Pair a separate voter terminal for enrollment and voting' \
	  'make run-election-with-signed-roster  Require a registrar signature for enrollment' \
	  'make run-election-with-roster  Check a supplied list of three voters before enrollment' \
	  'make package-poll           Package the local PostgreSQL poll with its Format 2 CLI' \
	  'make run-postgres-election  Run the two-site test poll with a provisioned PostgreSQL writer' \
	  'make postgres-poll-test  Rehearse the poll on a disposable PostgreSQL cluster' \
	  'make review-election  Create and approve a Format 2 test election with a passkey' \
	  'make review-open-count  Review the signed open count with an organizer passkey' \
	  'make finalize-open-count  Confirm and sign the local write-in count' \
	  'make poll-image       Build the standalone Format 2 PostgreSQL image' \
	  'make poll-image-test  Run the packaged election end to end in Docker on Linux' \
	  'make stack      Run a disposable Format 2 poll in Compose' \
	  'make wasm-dev   Run the rehearsal with Lean WebAssembly in the browser' \
	  'make wasm-test  Check browser Lean in Chromium and WebKit' \
	  'make wasm-profile-receipt  Profile the installed HACL* receipt verifier' \
	  'make wasm-profile  Profile a signed Format 2 tally' \
	  'make wasm-hacl  Compare the HACL* and portable Format 2 modules' \
	  'make native-private-hacl  Build the optional private HACL* client library from pinned local inputs' \
	  'make draft-clients-hacl   Exercise all four native bindings against that library' \
	  'make native-hacl-test  Check 32-bit and 64-bit HACL* against native Lean' \
	  'make android-apk  Build and inspect the offline practice APK with the local Android SDK' \
	  'make android-unsigned-apk  Assemble and inspect the unsigned Android release before signing' \
	  'make wasm-practice  Build the offline interactive Format 2 practice ballot' \
	  'make format2-recording-test  Record, replace and recount votes in both browsers' \
	  'make wasm-draft-device-pair  Compare HACL* and portable drafts offline on a phone' \
	  'make wasm-draft-device  Build the offline Format 2 private session test' \
	  'make wasm-opening opening-examples  Check signed opening evidence offline' \
	  'make wasm-compare  Build a standalone offline Format 2 record comparison page' \
	  'make wasm-compare-benchmark  Measure worker cancellation, retry and Wasm memory' \
	  'make wasm-tally-device  Build an offline signed format 2 test for a phone' \
	  'make web        Build the Format 2 browser interfaces' \
	  'make served-test  Compare Format 2 service and mirror files with the local manifest' \
	  'make integrity-browser-test  Check browser enforcement on all four Format 2 interfaces' \
	  'make check      Check formatting, lint rules and strict types' \
	  'make format     Rewrite TypeScript and CSS in the project style' \
	  'make test       Replay Lean proofs and core adversarial tests' \
	  'make spec-test  Replay current protocol models against local stores' \
	  'make spec       Check the protocol models: types, scenarios and simulation' \
	  'make fuzz       Compare the Lean and browser recounts on edited records' \
	  'make ui-test    Check Format 2 voter sessions and browser assets' \
	  'make reproduce  Build this commit twice from nothing and compare every shipped file' \
	  'make screens    Browse every component and screen as a story' \
	  'make screens-test  Check every story and take its pictures' \
	  'make video-preview  Play the explainer film and redraw it as you edit' \
	  'make video      Render the explainer film to build/video/safevote.mp4'

doctor:
	@LAKE="$(LAKE)" ./scripts/doctor.sh

dev: doctor poll-cli dev-web
	node scripts/dev/server.ts

.PHONY: comparison-examples
comparison-examples: build
	node scripts/comparison-examples.ts

.PHONY: wasm-draft wasm-draft-test
wasm-draft: build/wasm/draft.wasm node_modules/.safevote-stamp

.PHONY: independent-challenge-test
independent-challenge-test: wasm-draft
	node tests/test_challenge_packet.ts
	node tests/test_challenge_checker.ts
	node tests/test_draft_challenge.ts

wasm-draft-test: independent-challenge-test browser-install
	node tests/test_draft_host.ts
	node tests/test_draft_memory.ts
	SV_ENGINE=chromium node wasm/test-draft.ts
	SV_ENGINE=webkit node wasm/test-draft.ts

# CI has already built both workers. The standalone target builds them in
# sequence since their compiler scratch directory is shared.
.PHONY: format2-operator-test
format2-operator-test: poll-cli
	"$(LAKE)" build safevote-sig test-open-draft
	"$(LAKE)" env lean --run tests/ObserverTime.lean
	"$(LAKE)" env lean --run tests/ObserverContinuity.lean
	node tests/test_observer_native.ts
	node tests/test_observer_approval.ts
	node tests/test_observer_recency.ts
	node tests/test_receipt_sources.ts
	node tests/test_signing_inputs.ts
	node tests/test_device_signing_input.ts
	node tests/test_signing.ts
	node tests/test_enrollment.ts
	node tests/test_external_enrollment.ts
	node tests/test_approved_roster.ts
	node tests/test_enrollment_files.ts
	node tests/test_device_envelope.ts
	node tests/test_device_unlock.ts
	node tests/test_device_vault.ts
	node tests/test_format2_device.ts
	node tests/test_voter_device.ts
	node tests/test_pending_roll.ts
	node tests/test_roster.ts
	node tests/test_roster_approval_cli.ts
	node tests/test_roster_grant.ts
	node tests/test_roster_crash.ts
	node tests/test_roster_authority.ts
	node tests/test_roster_enrollment.ts
	node tests/test_enrollment_round.ts
	node tests/test_proposal.ts
	node tests/test_authorities.ts
	node tests/test_authority_setup.ts
	node tests/test_election_operator.ts
	node tests/test_finalize.ts
	node tests/test_finalization_store.ts
	node tests/test_format2_service.ts
	node tests/test_clock_command.ts
	node tests/test_schedule_review.ts
	node tests/test_schedule_draft.ts
	node tests/test_schedule_install.ts
	node tests/recording-window.ts
	node tests/test_setup.ts
	node tests/test_open_setup.ts
	"$(LAKE)" env lean -DwarningAsError=true --run tests/TestShuffle.lean
	node tests/test_open_cast.ts
	node tests/test_open_store.ts

.PHONY: format2-recording-test format2-recording-run
format2-recording-test: build wasm browser-install
	$(MAKE) format2-recording-run

format2-recording-run:
	SV_ENGINE=chromium node tests/test_rehearsal.ts
	SV_ENGINE=webkit node tests/test_rehearsal.ts
	node tests/generate-views.ts --fresh-empty
	SV_ENGINE=chromium SV_MARKS=ynn node tests/generate-views.ts --fresh-recording
	SV_ENGINE=webkit SV_MARKS=nyb node tests/generate-views.ts --fresh-recording
	SV_ENGINE=chromium SV_MARKS=byn node tests/generate-views.ts --fresh-recording
	SV_ENGINE=webkit SV_MARKS=ybb node tests/generate-views.ts --fresh-recording

# Hold the last two ballots fixed while varying the superseded ballot.
MARK_PAIRS := yy yn yb ny nn nb by bn bb
RECORDING_GROUPS := $(addprefix recording-,$(MARK_PAIRS))
.PHONY: recording-matrix $(RECORDING_GROUPS)
recording-matrix: $(RECORDING_GROUPS)
$(RECORDING_GROUPS): build wasm browser-install
	@set -e; for first in y n b; do \
	  marks=$${first}$(patsubst recording-%,%,$@); \
	  echo "Checking $$marks"; \
	  SV_MARKS=$$marks node tests/generate-views.ts --fresh-recording; \
	done

# Acquisition is separate from Gradle. A stale or partial repository must
# fail verification, never be repaired in place during a build.
GRADLE ?= gradle
.PHONY: android-deps android-apk android-unsigned-apk android-sdk-check android-gradle-check android-jdk-check
android-gradle-check:
	python3 -IB scripts/android_gradle.py "$${SAFEVOTE_ANDROID_GRADLE_ZIP:?Supply the retained Gradle ZIP}" "$(GRADLE)"

ifneq ($(origin SAFEVOTE_ANDROID_GRADLE_ZIP),undefined)
android-apk android-unsigned-apk: android-gradle-check
endif

android-jdk-check:
	python3 -IB scripts/android_jdk.py verify "$${SAFEVOTE_ANDROID_JDK_SHA256:?Supply the approved Android JDK inventory digest}"

ifneq ($(origin SAFEVOTE_ANDROID_JDK_SHA256),undefined)
android-apk android-unsigned-apk: android-jdk-check
endif

android-sdk-check:
	python3 -IB scripts/android_sdk.py verify "$${SAFEVOTE_ANDROID_SDK_SHA256:?Supply the approved Android SDK inventory digest}"

ifneq ($(origin SAFEVOTE_ANDROID_SDK_SHA256),undefined)
android-apk android-unsigned-apk: android-sdk-check
endif

android-deps:
	@if test -e build/android-maven || test -L build/android-maven; then \
	  python3 -IB scripts/android_maven.py verify build/android-maven; \
	else \
	  python3 -IB scripts/android_maven.py fetch build/android-maven; \
	fi

android-apk: android-deps
	@set -eu; tools="$${ANDROID_HOME:?Set ANDROID_HOME to an Android SDK with API 35}/build-tools/35.0.0"; \
	test -x "$$tools/aapt2" && test -x "$$tools/apksigner" || { echo "Install Android build-tools 35.0.0" >&2; exit 1; }; \
	"$(GRADLE)" -p ui/kotlin --offline --no-daemon --no-build-cache --no-configuration-cache \
	  -Pandroid.builder.sdkDownload=false "-Pandroid.aapt2FromMavenOverride=$$tools/aapt2" assembleDebug; \
	set -- ui/kotlin/build/outputs/apk/debug/*.apk; test "$$#" -eq 1; \
	"$$tools/apksigner" verify "$$1"; python3 tests/check_android.py "$$1" "$$tools/aapt2"

android-unsigned-apk: android-deps
	@set -eu; tools="$${ANDROID_HOME:?Set ANDROID_HOME to an Android SDK with API 35}/build-tools/35.0.0"; \
	test -x "$$tools/aapt2" || { echo "Install Android build-tools 35.0.0" >&2; exit 1; }; \
	"$(GRADLE)" -p ui/kotlin --offline --no-daemon --max-workers=2 --no-build-cache --no-configuration-cache \
	  -Pandroid.builder.sdkDownload=false "-Pandroid.aapt2FromMavenOverride=$$tools/aapt2" assembleRelease; \
	set -- ui/kotlin/build/outputs/apk/release/*.apk; test "$$#" -eq 1; \
	python3 -IB tests/check_android.py --unsigned "$$1" "$$tools/aapt2"

.PHONY: wasm-practice wasm-practice-test
wasm-practice: node_modules/.safevote-stamp build/wasm/draft.wasm
	node ui/draft/build.ts

wasm-practice-test: wasm-practice browser-install
	node ui/draft/test-session.ts
	SV_A11Y=1 SV_ENGINE=chromium node ui/draft/test-browser.ts
	SV_A11Y=1 SV_ENGINE=webkit node ui/draft/test-browser.ts

.PHONY: wasm-draft-device-pair wasm-draft-device-pair-test
wasm-draft-device-pair: wasm-draft
	python3 -B wasm/build.py --fetch --draft-device-pair

wasm-draft-device-pair-test: wasm-draft-device-pair browser-install
	node wasm/test-check-draft-pairs.ts
	SV_ENGINE=chromium node wasm/test-draft-device.ts --paired
	SV_ENGINE=webkit node wasm/test-draft-device.ts --paired

.PHONY: wasm-draft-device wasm-draft-device-test
wasm-draft-device: wasm-draft
	node wasm/draft-device.ts

wasm-draft-device-test: wasm-draft-device browser-install
	SV_ENGINE=chromium node wasm/test-draft-device.ts
	SV_ENGINE=webkit node wasm/test-draft-device.ts
	SV_ENGINE=chromium node wasm/test-draft-retained-memory.ts
	SV_ENGINE=webkit node wasm/test-draft-retained-memory.ts

.PHONY: draft-native-test
draft-native-test: native node_modules/.safevote-stamp
	python3 tests/test_native_draft.py
	python3 -IB tests/test_native_clear.py
	python3 -B clients/python/test_draft_cleanup.py

.PHONY: verify-agreement-report
verify-agreement-report: poll-cli
	node tests/test_agreement_report.ts
	node tests/test_held_close.ts
	node tests/test_witness_quorums.ts
	node tests/test_review.ts
	node tests/test_review_acquisition.ts

.PHONY: verify-amended-agreement
verify-amended-agreement: poll-cli
	node tests/test_amended_agreement.ts

.PHONY: verify-amended-tally
verify-amended-tally: poll-cli
	node tests/test_amended_tally.ts
	node tests/test_amended_count_producer.ts
	node tests/test_mixed_amended_tally.ts
	node tests/test_amended_dispute.ts

.PHONY: channel-cli verify-amended-canvass
channel-cli:
	"$(LAKE)" build safevote-channels

verify-amended-canvass: poll-cli channel-cli
	node tests/test_amended_close.ts
	node tests/test_cure_amendment.ts
	node tests/test_canvass_rules.ts

.PHONY: diagnostics check-submission
diagnostics:
	"$(LAKE)" build safevote-diagnostics

check-submission: poll-cli diagnostics
	node tests/test_submission.ts
	node tests/test_recording.ts
	node tests/test_recording_stream.ts
	node tests/test_recording_attempt.ts
	node --unhandled-rejections=strict tests/test_prepared_proposal.ts
	node tests/test_pending.ts
	node tests/test_reissue.ts
	node tests/test_checkpoint_signing.ts
	node tests/test_checkpoint_roster.ts
	node tests/test_recording_store.ts
	node tests/recording-resigned.ts

.PHONY: verify-opening
verify-opening: poll-cli
	node tests/test_opening.ts
	node tests/test_opening_client.ts

.PHONY: verify-admissions
verify-admissions: poll-cli
	node tests/test_admission_prefix.ts
	node tests/test_affidavit_commit.ts
	node tests/test_amended.ts

.PHONY: verify-definition
verify-definition: poll-cli
	node tests/test_definition.ts
	node tests/test_chapter_four_amendments.ts
	node tests/test_unknown_handle.ts
	node tests/test_vote_for_two.ts
	LAKE="$(LAKE)" node tests/test_rule_registry.ts
	"$(LAKE)" env lean -DwarningAsError=true --run tests/RegisteredDefinition.lean
	LAKE="$(LAKE)" node tests/test_policy_preset.ts
	LAKE="$(LAKE)" node tests/test_preset_definition.ts
	LAKE="$(LAKE)" node tests/test_preset_tally.ts

.PHONY: verify-exchange
verify-exchange: poll-cli
	python3 -IB tests/test_nist_catalog.py
	node tests/test_results_export.ts
	node tests/test_witnessed_results_export.ts
	node tests/test_record_exports.ts
	node tests/test_open_exports.ts
	node tests/test_open_tally.ts
	node tests/test_open_count_draft.ts
	node tests/test_open_sum.ts
	node tests/test_open_operator.ts
	node tests/test_open_count_archive.ts
	node tests/test_open_count_job.ts
	node tests/test_wire_open_counts.ts
	node tests/test_open_signed_rows.ts

.PHONY: verify-tally
verify-tally: poll-cli
	node tests/test_disposition.ts
	node tests/test_dispute_report.ts
	python3 tests/test_dispute_terminal.py
	node tests/test_dispute_sources.ts
	python3 tests/test_dispute_sources_terminal.py
	node tests/test_tally.ts
	node tests/test_rule_minimum.ts
	node tests/test_rule_mark_limit.ts
	node tests/test_registered_tally.ts
	node tests/test_rule_matrix.ts --blank-column 143 148
	node tests/test_rule_quorums.ts
	node tests/test_rule_guardians.ts 33 37
	node tests/test_rule_joined.ts --review
	node tests/test_rule_styles.ts disjoint identical-populated
	node tests/test_sum_producer.ts
	node tests/test_close_operator.ts
	node tests/test_count_prefix.ts
	node tests/test_count_stream.ts
	node tests/test_count_stream_host.ts
	node tests/test_count_session.ts
	node tests/benchmark_count_scale.ts --smoke

.PHONY: verify-recorded
verify-recorded: poll-cli
	node tests/test_recorded.ts

.PHONY: poll-cli package-poll
poll-cli:
	"$(LAKE)" build safevote

POLL_PACKAGE ?= $(CURDIR)/build/postgres-poll
package-poll: poll-cli review-web dev-cores
	node scripts/package-poll.ts "$(POLL_PACKAGE)"

verify: poll-cli
	node scripts/verify-example.ts

.PHONY: poll-assets run-election poll-test provision-postgres-poll run-postgres-election postgres-poll-test
poll-assets: poll-cli review-web voter-web receipt remote/organizer/node_modules/.safevote-stamp

provision-postgres-poll: deploy/node_modules/.safevote-stamp
	node deploy/postgres/provision-poll.ts

run-postgres-election: poll-assets deploy/node_modules/.safevote-stamp
	node scripts/dev/organizer-review.ts --vote --postgres

postgres-poll-test: poll-assets deploy/node_modules/.safevote-stamp browser-install
	./deploy/test-postgres.sh deploy/postgres/test-poll.ts

run-election: poll-assets
	node scripts/dev/organizer-review.ts --vote

.PHONY: run-election-with-roster run-election-with-signed-roster
run-election-with-signed-roster: poll-assets
	node scripts/dev/organizer-review.ts --vote --signed-roster

run-election-with-roster: poll-assets
	node scripts/dev/organizer-review.ts --vote --roster

.PHONY: run-election-with-voter pair-identities
pair-identities:
	node scripts/dev/holder-identities.ts

run-election-with-voter: poll-assets
	node scripts/dev/holder-identities.ts
	node scripts/dev/organizer-review.ts --vote --paired-second

.PHONY: holder-test
.PHONY: holder-platform-test
holder-platform-test: poll-cli voter-web receipt node_modules/.safevote-stamp browser-install
	node tests/test_platform_device.ts
	node tests/test_witnessed_platform.ts --fresh
	node tests/test_platform_election.ts
	node tests/test_platform_election.ts --voter-page
	node tests/test_platform_draft.ts
	"$(LAKE)" exe test-webauthn-enrollment
	node tests/generate-webauthn-ballot.ts --enrollment | node tests/test_platform_grant.ts --fresh

holder-test: poll-cli dev-cores node_modules/.safevote-stamp
	node tests/test_holder_identity.ts
	node tests/test_holder_channel.ts
	node tests/test_holder_activation.ts
	node tests/test_holder_delivery.ts
	node tests/test_paired_voter.ts
	node tests/test_holder_session.ts
	node tests/test_holder_transport.ts
	node tests/test_holder_retry.ts
	node tests/test_holder_verify.ts
	node tests/test_device_location.ts
	node tests/test_guarded_envelope.ts
	node tests/test_restart_grant.ts
	node tests/test_restart_approval.ts
	node tests/test_device_resume.ts
	node tests/test_voter_resume.ts
	node tests/test_holder_recovery.ts
	node tests/test_holder_fork.ts
	node tests/test_observer_delivery.ts
	node tests/test_custodian_terminal.ts
	node tests/test_guarded_journey.ts
	node tests/test_holder_draft.ts
	node tests/test_holder_refresh.ts
	node tests/test_connected_signing.ts

poll-test: poll-assets browser-install holder-test
	node tests/test_file_signer.ts
	node tests/test_poll.ts
	node tests/test_poll.ts --platform
	node tests/test_poll.ts --external-second
	node tests/test_poll.ts --paired-second

.PHONY: review-election review-open-election open-election-cli run-open-election review-web review-open-count finalize-open-count
finalize-open-count: poll-cli review-web remote/organizer/node_modules/.safevote-stamp build/fixture-openssl
	node tests/run-open-count.ts

review-open-count: poll-cli review-web remote/organizer/node_modules/.safevote-stamp
	node scripts/dev/review-open-count.ts $$(cat examples/sv2/exchange/open-pins.txt) examples/sv2/exchange/open.svu

review-web: node_modules/.safevote-stamp
	node scripts/build-organizer-review.ts

review-election: poll-cli review-web remote/organizer/node_modules/.safevote-stamp
	node scripts/dev/organizer-review.ts

open-election-cli: poll-cli
	"$(LAKE)" build test-open-draft

run-open-election: open-election-cli review-web receipt remote/organizer/node_modules/.safevote-stamp
	node scripts/dev/organizer-review.ts --run-open-election

review-open-election: poll-cli review-web remote/organizer/node_modules/.safevote-stamp
	node scripts/dev/organizer-review.ts --allow-open-tally

.PHONY: stack stack-test

# Linux host networking keeps both sites bound to the local loopback interface.
# The test runner independently checks the results with its own native and Wasm builds.
.PHONY: poll-image poll-image-test
poll-image:
	docker build --target poll -f deploy/container/Dockerfile -t safevote-poll:local .

poll-image-test: poll-image poll-cli receipt browser-install deploy/node_modules/.safevote-stamp
	./deploy/test-postgres.sh deploy/postgres/test-poll.ts --container

# Docker Compose runs the same poll against its own isolated PostgreSQL service.
stack:
	./deploy/container/stack.sh

stack-test: poll-cli receipt browser-install
	./deploy/container/stack.sh --test

.PHONY: benchmark dev-test
TALLY_SIZES ?= 4
benchmark: build build/wasm/format2.wasm browser-install node_modules/.safevote-stamp
	node wasm/benchmark-tally.ts $(TALLY_SIZES)

dev-test: poll-cli dev-web browser-install
	node tests/test_dev_session.ts
	node tests/test_dev_server.ts
	node tests/test_dev.ts

# The public verifier and private ballot preparation run as separate Lean
# modules. Each build follows the imports of its own entry point.
.PHONY: wasm wasm-hacl wasm-hacl-pairs wasm-test wasm-dev
WASM_BASE := wasm/build.py wasm/host.cpp wasm/lean-layout.h lean-toolchain lakefile.toml \
	lake-manifest.json LICENSE third_party/lean4-hash/LICENSE \
	$(shell find third_party/lean4-hash -name '*.lean')
WASM_LEAN := $(shell find SafeVote -name '*.lean')
WASM_CURRENT := $(WASM_BASE) $(WASM_LEAN) wasm/benchmark-hacl.c wasm/hacl-words.h wasm/hacl-alloc.h wasm/hacl-scratch.h

.PHONY: receipt receipt-test
receipt: node_modules/.safevote-stamp build/wasm/format2.wasm
	node ui/receipt/build.ts
receipt-test: receipt browser-install
	node ui/receipt/test-session.ts
	SV_ENGINE=chromium node ui/receipt/test-browser.ts
	SV_ENGINE=webkit node ui/receipt/test-browser.ts

.PHONY: voter-web
voter-web: node_modules/.safevote-stamp dev-cores
	node scripts/build-voter.ts

.PHONY: dev-web dev-cores
dev-web: node_modules/.safevote-stamp dev-cores
	node scripts/build-dev.ts

# The two reactors share a compiler cache. Keep their builds sequential.
dev-cores: build/wasm/draft.wasm
build/wasm/format2.wasm: $(WASM_CURRENT) wasm/BrowserFormat2.lean wasm/format2.c
	python3 wasm/build.py --fetch --format2
build/wasm/draft.wasm: $(WASM_CURRENT) wasm/check-draft-routing.py wasm/BrowserDraft.lean wasm/draft.c | build/wasm/format2.wasm
	python3 wasm/build.py --fetch --draft

wasm: dev-cores node_modules/.safevote-stamp

# Compare temporary native builds without replacing the client library or CLI.
.PHONY: native-hacl-test
NATIVE_HACL_PUBLIC_TRIALS ?= 1
native-hacl-test:
	python3 -B wasm/test-native-hacl.py --fetch --bits 32 --public-trials "$(NATIVE_HACL_PUBLIC_TRIALS)"
	python3 -B wasm/test-native-hacl.py --fetch --bits 64 --public-trials "$(NATIVE_HACL_PUBLIC_TRIALS)"

.PHONY: wasm-hacl-retirement-test
wasm-hacl-retirement-test: node_modules/.safevote-stamp browser-install
	python3 -B wasm/build.py --fetch --test-hacl-alloc

# Compare the installed HACL* workers with temporary portable Lean builds.
# The portable binaries stay outside the shipped asset directories.
wasm-hacl: wasm build browser-install
	python3 wasm/build.py --fetch --hacl-web

wasm-hacl-pairs: wasm build browser-install
	python3 wasm/build.py --fetch --measure-hacl-pairs

wasm-dev: dev

.PHONY: cure-deadline-test
cure-deadline-test: wasm-draft build
	node tests/test_cure_deadline.ts

wasm-test: wasm build integrity-test browser-install independent-challenge-test cure-deadline-test
	node wasm/test-open-tally.ts
	node tests/test_draft_host.ts
	node tests/test_draft_memory.ts
	node tests/fuzz_format2.ts --cases 300
	node ui/receipt/test-session.ts
	node tests/test_dev_server.ts
	@set -e; for engine in chromium webkit; do \
	  SV_ENGINE=$$engine node wasm/test-cross-abi.ts; \
	  SV_ENGINE=$$engine node wasm/test-platform-final.ts; \
	  SV_ENGINE=$$engine node wasm/test-open-browser.ts; \
	  SV_ENGINE=$$engine node wasm/test-open-receipt.ts; \
	  SV_ENGINE=$$engine node wasm/test-format2.ts; \
	  SV_ENGINE=$$engine node wasm/test-observer.ts; \
	  SV_ENGINE=$$engine node wasm/test-draft.ts; \
	  SV_ENGINE=$$engine node ui/receipt/test-browser.ts; \
	  SV_ENGINE=$$engine node tests/test_dev.ts; \
	done

# Standalone public record verifier. No route in the running voter app.
.PHONY: wasm-opening wasm-opening-test opening-examples
opening-examples:
	node scripts/opening-examples.ts

wasm-opening: build/wasm/format2.wasm node_modules/.safevote-stamp
	node ui/opening/build.ts

wasm-opening-test: wasm-opening browser-install
	node ui/opening/test-session.ts
	SV_A11Y=1 SV_ENGINE=chromium node ui/opening/test-browser.ts
	SV_A11Y=1 SV_ENGINE=webkit node ui/opening/test-browser.ts

.PHONY: wasm-compare wasm-compare-test wasm-compare-benchmark
wasm-compare: build/wasm/format2.wasm node_modules/.safevote-stamp
	node ui/compare/build.ts

wasm-compare-test: wasm-compare browser-install
	node ui/compare/test-session.ts
	SV_ENGINE=chromium node ui/compare/test-browser.ts
	SV_ENGINE=webkit node ui/compare/test-browser.ts

COMPARE_TRIALS ?= 1
wasm-compare-benchmark: wasm-compare browser-install
	SV_ENGINE=chromium node ui/compare/benchmark.ts "$(COMPARE_TRIALS)"
	SV_ENGINE=webkit node ui/compare/benchmark.ts "$(COMPARE_TRIALS)"

# Signed, synthetic SVT1 evidence. This page is never installed in build/web.
TALLY_BALLOTS ?= 4
.PHONY: wasm-tally-device wasm-tally-device-test
wasm-tally-device: build build/wasm/format2.wasm node_modules/.safevote-stamp browser-install
	node wasm/tally-device.ts "$(TALLY_BALLOTS)"

wasm-tally-device-test: wasm-tally-device
	SV_ENGINE=chromium node wasm/test-tally-device.ts "$(TALLY_BALLOTS)"
	SV_ENGINE=webkit node wasm/test-tally-device.ts "$(TALLY_BALLOTS)"

# Link the unmodified release reactor and retain its map for local sampling.
.PHONY: wasm-profile-receipt
wasm-profile-receipt: poll-cli node_modules/.safevote-stamp
	python3 -IB wasm/build.py --fetch --format2 --keep-link-map
	python3 -IB wasm/profile-receipt.py

# Developer-only, fixed public inputs. Never installs the instrumented reactor.
.PHONY: wasm-profile
wasm-profile: build node_modules/.safevote-stamp
	python3 wasm/build.py --fetch --profile-tally

# Only needed when regenerating the fixed signed test records.
OPENSSL_PREFIX ?= $(firstword $(wildcard /opt/homebrew/opt/openssl@3 /usr/local/opt/openssl@3))
build/fixture-openssl: tests/sig/fixture-openssl.c
	mkdir -p build
	$(CC) -O2 -Wall -Wextra -Werror $(if $(OPENSSL_PREFIX),-I"$(OPENSSL_PREFIX)/include" -L"$(OPENSSL_PREFIX)/lib") $< -lcrypto -o $@

# Use the installed draft module to replay the seeded disclosure. Keep the
# native vector generator and ordinary draft checks independent of each other.
.PHONY: seeded-challenge-test
seeded-challenge-test: wasm-draft build/fixture-openssl build
	node tests/test_challenge_checker.ts --fixed-vectors

.PHONY: seeded-vectors
seeded-vectors: build build/fixture-openssl county-history-drivers
	"$(LAKE)" build test-wire-vectors test-county-files
	node tests/chapter-five.ts --fixed-vectors
	node tests/test_seeded_vectors.ts
	node tests/test_seeded_tally.ts
	node tests/test_seeded_ballots.ts
	OPENSSL="$(if $(OPENSSL_PREFIX),$(OPENSSL_PREFIX)/bin/openssl,openssl)" node tests/test_seeded_platform.ts
	node tests/test_seeded_lifecycle.ts
	node tests/test_definition.ts --fixed-vectors
	node tests/test_registered_tally.ts --fixed-vectors
	node tests/test_seeded_write_in.ts
	node tests/test_open_count_signer.ts
	node tests/test_open_sum_operator.ts
	node tests/test_open_close.ts
	node tests/test_seeded_districts.ts
	node tests/test_seeded_mixed_units.ts
	OPENSSL="$(if $(OPENSSL_PREFIX),$(OPENSSL_PREFIX)/bin/openssl,openssl)" node tests/test_wire_undeclared_witness.ts --fixed-vectors
	$(MAKE) signed-ballot-test drivers="CheckReport ChapterTen" driver_args=--fixed-vectors
	node tests/test_device_inclusion.ts --fixed-vectors
	node tests/test_timed_protocol.ts --fixed-vectors
	node tests/test_held_close.ts --fixed-vectors
	node tests/test_seeded_open_faults.ts
	node tests/test_witnessed_results_export.ts --fixed-vectors
	node tests/test_record_exports.ts --fixed-vectors
	node tests/test_open_exports.ts --fixed-vectors
	node tests/test_seeded_county.ts
