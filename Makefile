LAKE ?= $(or $(wildcard $(HOME)/.elan/bin/lake),lake)
export PATH := $(HOME)/.elan/bin:$(PATH)

.PHONY: build native demo test proofs archive clients ui-test
build:
	"$(LAKE)" build

native: build
	./scripts/build-native.sh

demo: build
	.lake/build/bin/safevote < examples/tally.json

proofs: build
	"$(LAKE)" env leanchecker SafeVote
	"$(LAKE)" env leanchecker Hash.Sha256

archive:
	python3 scripts/verify-archive.py

test: proofs native archive remote-test
	python3 tests/test_core.py
	python3 tests/test_remote_profile.py

clients: build native
	./scripts/check-clients.sh

ui-test: build
	python3 scripts/bundle-ui-fixture.py --check
	node tests/test_web.cjs

.PHONY: remote-test
remote-test: build
	node tests/test_box.mjs
	node tests/test_ceremony.mjs

.PHONY: remote-browser-test
remote-browser-test: build
	node tests/test_remote_browser.mjs
