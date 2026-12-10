LAKE ?= $(or $(wildcard $(HOME)/.elan/bin/lake),lake)
export PATH := $(HOME)/.elan/bin:$(PATH)

.PHONY: build native test proofs archive clients ui-test sig-test
build:
	"$(LAKE)" build safevote safevote-diagnostics safevote-sig

native:
	./scripts/build-native.sh

proofs: build
	"$(LAKE)" build SafeVote
	"$(LAKE)" env lean --run scripts/check-format2-imports.lean
	"$(LAKE)" env leanchecker --fresh SafeVote
	"$(LAKE)" env lean scripts/check-axioms.lean
	"$(LAKE)" env lean -R wasm/experiments wasm/experiments/BrowserSeal.lean

archive:
	python3 scripts/verify-archive.py

test: proofs native archive verify reference-test engine-test sig-test signed-ballot-test format2-operator-test
	"$(LAKE)" env lean --run tests/Suite.lean
	"$(LAKE)" env lean --run tests/PublicProof.lean
	"$(LAKE)" env lean --run tests/FixedBase.lean
	python3 tests/test_core.py CoreTests
	python3 tests/test_native_draft.py
	node tests/test_recorded.ts
	node tests/test_submission.ts
	node tests/test_recording.ts
	node tests/test_reissue.ts
	node tests/test_checkpoint_signing.ts
	node tests/test_admission_prefix.ts
	node tests/test_recording_store.ts
	node tests/test_tally.ts
	node tests/test_disposition.ts
	node tests/test_operation_report.ts
	node tests/test_sum_producer.ts
	node tests/test_close_operator.ts
	node tests/test_definition.ts
	node tests/test_amended.ts
	node tests/test_amended_close.ts
	node tests/test_amended_tally.ts
	node tests/test_mixed_amended_tally.ts
	node tests/test_amended_agreement.ts
	node tests/test_agreement_report.ts
	node tests/test_witness_quorums.ts
	node tests/test_review.ts
	python3 tests/test_reconcile.py
	python3 tests/test_private_selection.py
	"$(LAKE)" env lean --run tests/PrivateSelection.lean
	"$(LAKE)" env lean --run tests/CborRows.lean
	"$(LAKE)" env lean --run tests/Format2Suite.lean
	"$(LAKE)" env lean --run tests/Format2Nonce.lean
	"$(LAKE)" env lean --run tests/ContestRandomness.lean
	"$(LAKE)" env lean --run tests/ContestProof.lean
	"$(LAKE)" env lean --run tests/DraftBallot.lean
	"$(LAKE)" env lean --run tests/ElectionContext.lean
	"$(LAKE)" env lean --run tests/Credential.lean
	"$(LAKE)" env lean --run tests/Roll.lean
	"$(LAKE)" env lean --run tests/Admission.lean
	"$(LAKE)" env lean --run tests/Canvass.lean
	"$(LAKE)" env lean --run tests/ShakeInput.lean
	"$(LAKE)" env lean --run tests/TallyLog.lean
	"$(LAKE)" env lean --run tests/SumGroups.lean
	"$(LAKE)" env lean --run tests/SumAggregate.lean
	"$(LAKE)" env lean --run tests/Attachments.lean
	"$(LAKE)" env lean --run tests/GuardianProof.lean

# The signed fixtures do substantial 4096-bit arithmetic. Compile their
# drivers against the full test archives. Native clients only need a subset.
.PHONY: signed-ballot-test verify-canvass test-archives
test-archives:
	"$(LAKE)" build SafeVote:static Hash:static

signed-ballot-test: drivers := SignedBallot ChoiceWire AuthenticatedDraft CheckpointTimes Recency RollEvidence RollAmendment Authorities DefinitionEffects DefinitionAmendment DefinitionBallot DefinitionDiff DefinitionSelection AmendedSchedule CeremonyCommit CeremonyKeys CeremonyShare CeremonyFinal Ceremony Audit AccountScan MultiAudit RecordedViews Decision Close CloseProducer TestSetup Lifecycle CountRow SumShares TestGuardian Tally
verify-canvass: drivers := Lifecycle
signed-ballot-test verify-canvass: test-archives
	@set -eu; work=$$(mktemp -d); trap 'rm -rf "$$work"' EXIT; \
	for test in $(drivers); do \
		echo "Checking $$test with compiled Lean"; \
		"$(LAKE)" env lean -c "$$work/$$test.c" "tests/$$test.lean"; \
		"$(LAKE)" env leanc -O3 -o "$$work/$$test" "$$work/$$test.c" \
			.lake/build/lib/libsafevote_SafeVote.a .lake/build/lib/libsafevote_Hash.a; \
		"$$work/$$test"; \
	done

sig-test: build
	node tests/test_sig.ts $(SIG)

clients: poll-cli native
	./scripts/check-clients.sh
	./scripts/check-draft-clients.sh

.PHONY: draft-clients
draft-clients: native node_modules/.safevote-stamp
	./scripts/check-draft-clients.sh

ui-test: integrity-test voter-session-test organizer-session-test
	python3 scripts/bundle-ui-fixture.py --check
	node tests/test_i18n.ts
	node tests/test_video.ts

.PHONY: voter-session-test
voter-session-test: node_modules/.safevote-stamp
	node tests/test_voter_transport.ts
	node tests/test_assignment_files.ts
	node tests/test_assignment_code.ts
	node tests/test_hosted_voter_session.ts

# The historical JSON readers are only needed for reference checks.
.PHONY: archive-cli reference-cli reference-test remote-test
archive-cli:
	"$(LAKE)" build safevote-archive

reference-cli:
	"$(LAKE)" build safevote-reference

remote-test: reference-test
reference-test: build archive-cli reference-cli wasm node_modules/.safevote-stamp
	python3 tests/test_reference_cli.py
	node tests/test_seal.ts
	node tests/test_box.ts
	node tests/test_ceremony.ts
	node tests/test_evidence.ts
	node tests/test_control.ts
	node publication/test.ts
	node tests/fuzz_recount.ts --cases 300

# The engine's own tests. The shuffle's is a plain Node script. The codecs and the log of format 2
# need the build: the Lean executable and the TypeScript get the same input and must reply alike.
.PHONY: engine-test
engine-test: build node_modules/.safevote-stamp
	node tests/test_shuffle.ts
	node tests/test_cbor.ts
	node tests/test_entry.ts
	node tests/test_header.ts
	"$(LAKE)" env lean --run tests/Parts.lean
	node tests/fuzz_cbor.ts --cases 20000
	node tests/test_log.ts
	node tests/fuzz_log.ts --cases 300

# The Lean recount and the browser's recount read the same edited records and must agree.
# A longer campaign: make fuzz FUZZ="--seeds 1,2,3 --cases 5000"
# The two codecs of format 2 likewise: make fuzz FUZZ_CBOR="--seeds 1,2,3,4 --cases 500000"
.PHONY: fuzz
FUZZ ?= --seeds 1 --cases 2000
FUZZ_CBOR ?= --seeds 1 --cases 500000
fuzz: build reference-cli wasm node_modules/.safevote-stamp
	node tests/fuzz_recount.ts $(FUZZ)
	node tests/fuzz_cbor.ts $(FUZZ_CBOR)
	node tests/fuzz_log.ts $(FUZZ)

# Protocol models. spec needs Node only. spec-verify needs `npx quint veil install` in specs/ once.
.PHONY: spec spec-test spec-verify
spec: specs/node_modules/.safevote-stamp
	node specs/check.ts

spec-test: build reference-cli specs/node_modules/.safevote-stamp
	node specs/mbt/management.ts
	node specs/mbt/assignment-recovery.ts
	node specs/mbt/recording.ts
	node specs/mbt/retention.ts
	node specs/mbt/intake.ts

spec-verify: specs/node_modules/.safevote-stamp
	node specs/check.ts verify

.PHONY: hosted-install hosted-test hosted-browser-test
hosted-install: remote/organizer/node_modules/.safevote-stamp remote/federation/node_modules/.safevote-stamp deploy/node_modules/.safevote-stamp

%/node_modules/.safevote-stamp: %/package-lock.json %/package.json
	npm ci --prefix $* --ignore-scripts --no-audit --no-fund
	@touch $@

.PHONY: retention-test hosted-format2-test
retention-test: poll-cli
	node tests/test_device_gate.ts
	node tests/test_prefix_delta.ts
	node tests/test_prefix.ts
	node tests/test_retained_store.ts
	node tests/test_poll_archive.ts
	node tests/test_archive_command.ts

hosted-format2-test: poll-cli hosted-install retention-test specs/node_modules/.safevote-stamp
	node tests/test_poll_options.ts
	./deploy/test-postgres.sh deploy/postgres/test-bootstrap.ts
	./deploy/test-postgres.sh deploy/postgres/test-provision-poll.ts
	./deploy/test-postgres.sh deploy/postgres/test-poll-store.ts
	node tests/test_format2_assignments.ts
	node tests/test_approval_store.ts
	node tests/test_enrollment_claim.ts
	node tests/test_access_checkpoint.ts
	node tests/test_succession.ts
	node tests/test_recent_accounts.ts
	node tests/test_handover.ts
	node tests/test_format2_voter_server.ts
	./deploy/test-postgres.sh deploy/postgres/test-format2.ts
	./deploy/test-postgres.sh deploy/postgres/test-retention-traces.ts
	./deploy/test-postgres.sh deploy/postgres/test-transfer.ts
	./deploy/test-postgres.sh deploy/postgres/test-transfer-refusals.ts
	./deploy/test-postgres.sh deploy/postgres/test-transfer-traces.ts
	./deploy/test-postgres.sh deploy/postgres/test-format2-routes.ts

.PHONY: organizer-session-test
organizer-session-test:
	node tests/test_account_events.ts
	node tests/test_account_session.ts
	node tests/test_operation_session.ts
	node tests/test_setup_session.ts
	node tests/test_proposal_form.ts

.PHONY: hosted-format2-browser-test
hosted-format2-browser-test: organizer-session-test voter-session-test poll-cli review-web voter-web receipt dev-web hosted-install browser-install
	node tests/test_voter_retry.ts
	./deploy/test-postgres.sh deploy/postgres/test-format2-origins.ts
	./deploy/test-postgres.sh deploy/postgres/test-format2-browser.ts

.PHONY: served-test
served-test: poll-cli integrity-test remote/organizer/node_modules/.safevote-stamp
	node tests/test_served.ts

hosted-test: build reference-cli review-web hosted-install hosted-format2-test
	node tests/test_control.ts
	node tests/test_organizer.ts
	node tests/test_federation.ts
	node deploy/test-aws.ts
	./deploy/test-postgres.sh
	./deploy/test-postgres.sh deploy/postgres/test-admission.ts
	./deploy/test-postgres.sh deploy/test-ingress.ts
	./deploy/test-postgres.sh deploy/postgres/test-recovery.ts
	./deploy/test-postgres.sh specs/mbt/handoff.ts

hosted-browser-test: poll-test
	node tests/test_organizer_review.ts
	node tests/test_organizer_account.ts

.PHONY: browser-install browser-engines engines-test accessibility-test
browser-install: tests/node_modules/.safevote-stamp

# Playwright's own WebKit build, kept in the user's cache. On Linux,
# ENGINE_FLAGS=--with-deps also installs the system libraries it needs.
ENGINES ?= webkit
ENGINE_FLAGS ?=
browser-engines: browser-install
	cd tests && npx --no-install playwright-core install $(ENGINE_FLAGS) $(ENGINES)

# Exercise the voter journeys and organizer approval with a virtual passkey.
engines-test: poll-cli web review-web hosted-install browser-install
	for engine in $(ENGINES); do \
	  for journey in test_voter_retry test_dev test_organizer_review; do \
	    SV_ENGINE=$$engine node tests/$$journey.ts || exit 1; \
	  done; \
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

check: format-check lint typecheck
	node scripts/check-format2-service.ts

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
	  'make verify-admissions  Replay every ballot through rule and credential changes' \
	  'make verify-definition  Check witnessed rule changes and a recorded ballot' \
	  'make verify-tally  Recount witnessed format 2 integer elections' \
	  'make verify-canvass  Check signed closes, selection and encrypted products' \
	  'make benchmark  Time a signed Format 2 browser recount against native Lean' \
	  'make run-election  Run a local Format 2 election with two passkeys and test devices' \
	  'make package-poll           Package the local PostgreSQL poll with its Format 2 CLI' \
	  'make run-postgres-election  Run the two-site test poll with a provisioned PostgreSQL writer' \
	  'make postgres-poll-test  Rehearse the poll on a disposable PostgreSQL cluster' \
	  'make review-election  Create and approve a Format 2 test election with a passkey' \
	  'make poll-image       Build the standalone Format 2 PostgreSQL image' \
	  'make poll-image-test  Run the packaged election end to end in Docker on Linux' \
	  'make stack      Run a disposable Format 2 poll in Compose' \
	  'make wasm-dev   Run the rehearsal with Lean WebAssembly in the browser' \
	  'make wasm-test  Check browser Lean in Chromium and WebKit' \
	  'make wasm-profile  Attribute core time on a fixed public example' \
	  'make wasm-seal-benchmark  Time browser ballot preparation and proof checking' \
	  'make wasm-fixed-device  Test experimental sealing on two offline synthetic ballots' \
	  'make wasm-practice  Build the offline interactive Format 2 practice ballot' \
	  'make format2-recording-test  Record, replace and recount votes in both browsers' \
	  'make wasm-draft-device  Build the offline Format 2 private session test' \
	  'make wasm-seal-device  Build the offline ballot preparation test' \
	  'make wasm-compare  Build a standalone offline Format 2 record comparison page' \
	  'make wasm-compare-benchmark  Measure worker cancellation, retry and Wasm memory' \
	  'make wasm-tally-device  Build an offline signed format 2 test for a phone' \
	  'make wasm-device  Build a portable, offline recount test for a phone' \
	  'make wasm-recount-benchmark  Measure streaming, memory and cancellation' \
	  'make web        Build the Format 2 browser interfaces' \
	  'make served-test  Compare Format 2 service and mirror files with the local manifest' \
	  'make integrity-browser-test  Check browser enforcement on all four Format 2 interfaces' \
	  'make check      Check formatting, lint rules and strict types' \
	  'make format     Rewrite TypeScript and CSS in the project style' \
	  'make test       Replay Lean proofs and core adversarial tests' \
	  'make reference-cli   Build the Format 1 reference checker' \
	  'make reference-test  Check the Format 1 reference protocol' \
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
wasm-draft: node_modules/.safevote-stamp
	python3 wasm/build.py --fetch --draft

wasm-draft-test: wasm-draft browser-install
	SV_ENGINE=chromium node wasm/test-draft.ts
	SV_ENGINE=webkit node wasm/test-draft.ts

# CI has already built both workers. The standalone target builds them in
# sequence since their compiler scratch directory is shared.
.PHONY: format2-operator-test
format2-operator-test: poll-cli
	"$(LAKE)" build safevote-sig
	node tests/test_signing_inputs.ts
	node tests/test_device_signing_input.ts
	node tests/test_signing.ts
	node tests/test_enrollment.ts
	node tests/test_format2_device.ts
	node tests/test_pending_roll.ts
	node tests/test_proposal.ts
	node tests/test_authorities.ts
	node tests/test_authority_setup.ts
	node tests/test_election_operator.ts
	node tests/test_finalize.ts
	node tests/test_finalization_store.ts
	node tests/test_format2_service.ts
	node tests/test_setup.ts

.PHONY: format2-recording-test format2-recording-run
format2-recording-test: build wasm-draft browser-install
	python3 wasm/build.py --fetch --format2
	$(MAKE) format2-recording-run

format2-recording-run:
	SV_ENGINE=chromium node tests/test_rehearsal.ts
	SV_ENGINE=webkit node tests/test_rehearsal.ts
	node tests/generate-views.ts --fresh-empty
	SV_ENGINE=chromium node tests/generate-views.ts --fresh-recording
	SV_ENGINE=webkit node tests/generate-views.ts --fresh-recording

.PHONY: wasm-practice wasm-practice-test
wasm-practice: node_modules/.safevote-stamp build/wasm/draft.wasm
	node ui/draft/build.ts

wasm-practice-test: wasm-practice browser-install
	node ui/draft/test-session.ts
	SV_A11Y=1 SV_ENGINE=chromium node ui/draft/test-browser.ts
	SV_A11Y=1 SV_ENGINE=webkit node ui/draft/test-browser.ts

.PHONY: wasm-draft-device wasm-draft-device-test
wasm-draft-device: wasm-draft
	node wasm/draft-device.ts

wasm-draft-device-test: wasm-draft-device browser-install
	SV_ENGINE=chromium node wasm/test-draft-device.ts
	SV_ENGINE=webkit node wasm/test-draft-device.ts

.PHONY: draft-native-test
draft-native-test: native node_modules/.safevote-stamp
	python3 tests/test_native_draft.py

.PHONY: verify-agreement-report
verify-agreement-report: poll-cli
	node tests/test_agreement_report.ts
	node tests/test_witness_quorums.ts
	node tests/test_review.ts

.PHONY: verify-amended-agreement
verify-amended-agreement: poll-cli
	node tests/test_amended_agreement.ts

.PHONY: verify-amended-tally
verify-amended-tally: poll-cli
	node tests/test_amended_tally.ts
	node tests/test_mixed_amended_tally.ts

.PHONY: verify-amended-canvass
verify-amended-canvass: poll-cli
	node tests/test_amended_close.ts

.PHONY: diagnostics check-submission
diagnostics:
	"$(LAKE)" build safevote-diagnostics

check-submission: poll-cli diagnostics
	node tests/test_submission.ts
	node tests/test_recording.ts
	node tests/test_reissue.ts
	node tests/test_checkpoint_signing.ts
	node tests/test_recording_store.ts

.PHONY: verify-admissions
verify-admissions: poll-cli
	node tests/test_admission_prefix.ts
	node tests/test_amended.ts

.PHONY: verify-definition
verify-definition: poll-cli
	node tests/test_definition.ts

.PHONY: verify-tally
verify-tally: poll-cli
	node tests/test_disposition.ts
	node tests/test_tally.ts
	node tests/test_sum_producer.ts
	node tests/test_close_operator.ts

.PHONY: verify-recorded
verify-recorded: poll-cli
	node tests/test_recorded.ts

.PHONY: poll-cli package-poll
poll-cli:
	"$(LAKE)" build safevote

POLL_PACKAGE ?= $(CURDIR)/build/postgres-poll
package-poll: poll-cli review-web voter-web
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

poll-test: poll-assets browser-install
	node tests/test_file_signer.ts
	node tests/test_poll.ts

.PHONY: review-election review-web
review-web: node_modules/.safevote-stamp
	node scripts/build-organizer-review.ts

review-election: poll-cli review-web remote/organizer/node_modules/.safevote-stamp
	node scripts/dev/organizer-review.ts

.PHONY: publish-test stack stack-test
publish-test:
	node publication/test.ts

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

# The reference reactor has portable and HACL* builds. Both current Format 2
# reactors use the portable runtime.
.PHONY: wasm wasm-hacl wasm-test wasm-dev wasm-hacl-compare
# The two current reactors share arithmetic with the reference implementation.
# Keep Lean prerequisites conservative within each family. The import guard
# checks the three allowed Box modules against the actual browser entry points.
WASM_BASE := wasm/build.py wasm/host.cpp wasm/lean-layout.h lean-toolchain lakefile.toml \
	lake-manifest.json LICENSE third_party/lean4-hash/LICENSE \
	$(shell find third_party/lean4-hash -name '*.lean')
WASM_LEAN := $(shell find SafeVote -name '*.lean')
WASM_CURRENT := $(WASM_BASE) $(filter-out SafeVote/Wire% SafeVote/Box/% \
	SafeVote/Profile/Board.lean SafeVote/Profile/Wire.lean,$(WASM_LEAN)) \
	$(addprefix SafeVote/Box/,Comb.lean Joint.lean PublicProof.lean)
WASM_REFERENCE := $(WASM_BASE) $(filter-out SafeVote/Format2/%,$(WASM_LEAN)) \
	wasm/BrowserRecount.lean wasm/BrowserSeal.lean wasm/driver.c
WASM_HACL := $(WASM_REFERENCE) wasm/benchmark-hacl.c wasm/hacl-alloc.h wasm/hacl-words.h \
	wasm/test-hacl.c wasm/test-hacl-alloc.c wasm/test-hacl.ts wasm/test-hacl-alloc.ts tests/helpers.ts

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
build/wasm/draft.wasm: $(WASM_CURRENT) wasm/BrowserDraft.lean wasm/draft.c | build/wasm/format2.wasm
	python3 wasm/build.py --fetch --draft

wasm: build/wasm/safevote.wasm
build/wasm/safevote.wasm: $(WASM_REFERENCE)
	python3 wasm/build.py --fetch

# Restore a partial build if a module or notice has been removed.
HACL_OUTPUTS := $(addprefix build/wasm-hacl/,safevote.wasm HACL-LICENSE KaRaMeL-NOTICE \
	Lean-LICENSE Lean-LICENSES SafeVote-LICENSE VIR-LICENSE VIR-NOTICE lean4-hash-LICENSE)
ifneq ($(strip $(filter-out $(wildcard $(HACL_OUTPUTS)),$(HACL_OUTPUTS))),)
.PHONY: build/wasm-hacl/safevote.wasm.sha256
endif
wasm-hacl: build/wasm-hacl/safevote.wasm.sha256
build/wasm-hacl/safevote.wasm.sha256: $(WASM_HACL)
	python3 wasm/build.py --fetch --hacl-web

wasm-dev: dev

wasm-hacl-compare: wasm wasm-hacl build reference-cli browser-install node_modules/.safevote-stamp
	@set -e; for n in 2 16; do \
	  node wasm/benchmark-seal.ts --hacl-device --contests "$$n"; \
	  for engine in chromium webkit; do \
	    SV_ENGINE=$$engine node wasm/test-seal-pair.ts "$$n" "$$(cat build/wasm-hacl/safevote.wasm.sha256)"; \
	  done; \
	done

wasm-test: wasm wasm-hacl build reference-cli integrity-test browser-install
	node ui/receipt/test-session.ts
	SV_ENGINE=chromium node ui/receipt/test-browser.ts
	SV_ENGINE=webkit node ui/receipt/test-browser.ts
	node tests/test_dev_server.ts
	"$(LAKE)" env lean tests/RecountLimits.lean
	node wasm/test-browser.ts
	SV_ENGINE=webkit node wasm/test-browser.ts
	node wasm/test-browser.ts build/wasm-hacl/safevote.wasm
	SV_ENGINE=webkit node wasm/test-browser.ts build/wasm-hacl/safevote.wasm
	node tests/test_dev.ts
	SV_ENGINE=webkit node tests/test_dev.ts

# Opt-in benchmark for a single synthetic ballot. No voter site is published.
.PHONY: wasm-seal-benchmark
wasm-seal-benchmark: wasm build reference-cli browser-install node_modules/.safevote-stamp
	node wasm/benchmark-seal.ts $(SEAL_BENCH_ARGS)

.PHONY: wasm-fixed-device
wasm-fixed-device: build browser-install node_modules/.safevote-stamp
	python3 wasm/build.py --fetch --benchmark-fixed --device

.PHONY: wasm-seal-device wasm-seal-device-test
wasm-seal-device: wasm build reference-cli browser-install node_modules/.safevote-stamp
	node wasm/benchmark-seal.ts --device $(SEAL_BENCH_ARGS)

wasm-seal-device-test: wasm-seal-device
	node wasm/test-device.ts seal
	SV_ENGINE=webkit node wasm/test-device.ts seal

.PHONY: wasm-recount-benchmark
wasm-recount-benchmark: wasm build reference-cli browser-install node_modules/.safevote-stamp
	node wasm/benchmark-recount.ts $(RECOUNT_FIXTURE)

# Separate from build/web. The native verdict and fixed public inputs
# travel with the page so a phone can measure the same offline check.
.PHONY: wasm-device wasm-device-test
wasm-device: wasm build reference-cli node_modules/.safevote-stamp browser-install
	node wasm/benchmark-recount.ts --device $(RECOUNT_FIXTURE)

wasm-device-test: wasm-device
	node wasm/test-device.ts $(RECOUNT_FIXTURE)
	SV_ENGINE=webkit node wasm/test-device.ts $(RECOUNT_FIXTURE)

# Standalone public record verifier. No route in the running voter app.
.PHONY: wasm-compare wasm-compare-test wasm-compare-benchmark
wasm-compare: node_modules/.safevote-stamp
	python3 wasm/build.py --fetch --format2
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
wasm-tally-device: build node_modules/.safevote-stamp browser-install
	python3 wasm/build.py --fetch --format2
	node wasm/tally-device.ts "$(TALLY_BALLOTS)"

wasm-tally-device-test: wasm-tally-device
	SV_ENGINE=chromium node wasm/test-tally-device.ts "$(TALLY_BALLOTS)"
	SV_ENGINE=webkit node wasm/test-tally-device.ts "$(TALLY_BALLOTS)"

# Developer-only, fixed public inputs. Never installs the instrumented reactor.
.PHONY: wasm-profile
wasm-profile:
	python3 wasm/build.py --fetch --profile
