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
	python3 tests/test_reconcile.py

clients: build native
	./scripts/check-clients.sh

ui-test: build web
	python3 scripts/bundle-ui-fixture.py --check
	node tests/test_web.ts

.PHONY: remote-test
remote-test: build
	node tests/test_box.ts
	node tests/test_ceremony.ts
	node tests/test_control.ts

.PHONY: remote-browser-test
remote-browser-test: build web
	node tests/test_remote_browser.ts

.PHONY: hosted-install hosted-test hosted-browser-test
hosted-install:
	npm ci --prefix remote/organizer --ignore-scripts --no-audit --no-fund
	npm ci --prefix remote/federation --ignore-scripts --no-audit --no-fund
	npm ci --prefix deploy --ignore-scripts --no-audit --no-fund

hosted-test: build web
	node tests/test_control.ts
	node tests/test_organizer.ts
	node tests/test_federation.ts
	node deploy/test-aws.ts
	./deploy/test-postgres.sh
	./deploy/test-postgres.sh deploy/test-ingress.ts
	./deploy/test-postgres.sh deploy/postgres/test-recovery.ts

hosted-browser-test: build web
	node tests/test_hosted_browser.ts

.PHONY: browser-install accessibility-test
browser-install:
	npm ci --prefix tests --ignore-scripts --no-audit --no-fund

accessibility-test: build web
	SV_A11Y=1 node tests/test_hosted_browser.ts
	SV_A11Y=1 node tests/test_remote_browser.ts

.PHONY: web typecheck
node_modules/.safevote-stamp: package.json package-lock.json
	npm ci --ignore-scripts --no-audit --no-fund
	@touch $@

web: node_modules/.safevote-stamp
	node scripts/build-web.ts

typecheck: node_modules/.safevote-stamp
	npm run typecheck
