# Token Horizon — developer entry points.
#
# `./scripts/make-app.sh` remains the ONLY supported launcher (it stamps
# THGitSHA/THBuiltAt, syncs /Applications, health-gates :8889). This Makefile
# is for fast inner-loop checks: lint, tests (incl. TSan, the `go test -race`
# analogue), and plain builds. It never launches the app.

SWIFT := swift
SWIFTLINT := swiftlint
MACOS := clients/macos
RELEASE_POLICY_TESTS := scripts/test-release.mjs scripts/test-install-release.mjs

.PHONY: lint test test-race build app bench perf-test profile profile-sample help
.PHONY: gateway-format gateway-vet-test gateway-test release-policy-test release-test
.PHONY: web-pr-test web-test web-core-test web-extended-test bench-leaderboard
.PHONY: web-contract-test web-discovery-test web-privacy-test
.PHONY: coverage coverage-test coverage-report

help:
	@echo "Targets: lint | test | test-race | build | app | bench | perf-test | profile | profile-sample"
	@echo "Checks: gateway-test | web-pr-test | web-test | release-policy-test | release-test | coverage"

lint:
	@if ! command -v $(SWIFTLINT) >/dev/null 2>&1; then \
		echo "swiftlint not found. Install with: brew install swiftlint"; exit 1; fi
	$(SWIFTLINT) lint

# Full XCTest suite (unit + budget-gated perf + integration).
test:
	cd $(MACOS) && $(SWIFT) test

gateway-format:
	test -z "$$(gofmt -l gateway/)"

gateway-vet-test:
	cd gateway && go vet ./... && go test ./...

gateway-test:
	$(MAKE) gateway-format
	$(MAKE) gateway-vet-test

# Fast PR gate: Worker/MCP contracts, primary browser flows and render budgets.
web-pr-test:
	$(MAKE) -j3 web-contract-test web-discovery-test web-privacy-test
	$(MAKE) bench-leaderboard

web-core-test:
	$(MAKE) web-contract-test
	$(MAKE) web-discovery-test
	$(MAKE) web-privacy-test

web-contract-test:
	node --test cloudflare/worker.test.mjs cloudflare/usage-history.test.mjs cloudflare/leaderboard-storage.test.mjs cloudflare/connector.test.mjs cloudflare/race-runtime.test.mjs cloudflare/browser-auth.test.mjs cloudflare/password-identity.test.mjs cloudflare/desktop-auth.test.mjs cloudflare/og-card.test.mjs cloudflare/og-avatar.test.mjs cloudflare/og-team.test.mjs cloudflare/page-metadata.test.mjs
	node --test scripts/test-usage-history.mjs
	node scripts/test-og-avatar-worker.mjs
	node scripts/build-brand-assets.mjs --check
	node scripts/test-site-seo.mjs
	node cloudflare/assets/build-og-leagues.mjs --check
	node scripts/test-og-png.mjs
	npm test --prefix mcp
	node scripts/build-mcp-ui.mjs --check
	node scripts/test-mcp-extensions-ui.mjs
	node --test scripts/test-desktop-releases.mjs
	python3 scripts/fetch-brand-logos.py --verify
	node scripts/test-connect-ui.mjs

web-discovery-test:
	node scripts/test-leaderboard-ui.mjs

web-privacy-test:
	node scripts/test-workspace-ui.mjs
	node scripts/test-team-invites-ui.mjs
	node scripts/test-share-preview-ui.mjs

# Extended interaction and presentation matrix runs on main and on demand.
web-extended-test:
	node scripts/test-team-flow-ui.mjs
	node scripts/test-team-motion-ui.mjs
	node scripts/test-profile-ui.mjs
	node scripts/test-login-ui.mjs
	node scripts/test-navigation-ui.mjs
	node scripts/test-theme-runtime.mjs
	node scripts/test-themes-ui.mjs
	node scripts/test-teams-ui.mjs
	node scripts/test-branding-ui.mjs
	node scripts/test-ui-updates.mjs

web-test:
	$(MAKE) web-core-test
	$(MAKE) web-extended-test
	$(MAKE) bench-leaderboard

bench-leaderboard:
	node scripts/bench-leaderboard.mjs

release-policy-test:
	node --test $(RELEASE_POLICY_TESTS)

release-test:
	node --test $(RELEASE_POLICY_TESTS) scripts/test-notarization.mjs \
		scripts/test-self-update-watchdog.mjs scripts/test-dmg-signing.mjs

# Thread-sanitized run — the `go test -race ./...` analogue. Slower; run
# before merging concurrency-adjacent changes (engine locks, timers, proxy).
test-race:
	cd $(MACOS) && $(SWIFT) test --sanitize=thread

build:
	cd $(MACOS) && $(SWIFT) build

# Canonical release-style build + install + relaunch (health-gated).
app:
	./scripts/make-app.sh

bench:
	./scripts/bench-models.sh

perf-test:
	./scripts/test-models-perf.sh

# Repeatable tick profiler (timing table; machine-dependent, no assertions).
profile:
	./scripts/profile-tick.sh

# Timing table + 20s `sample` hotspot profile (/tmp/th-tick-profile.txt).
profile-sample:
	./scripts/profile-tick.sh --sample

# Coverage percentages are report-only; Swift test failures still gate.
coverage:
	$(MAKE) coverage-test
	$(MAKE) coverage-report

coverage-test:
	cd $(MACOS) && $(SWIFT) test --enable-code-coverage

coverage-report:
	cd $(MACOS) && coverage_json=$$($(SWIFT) test --show-codecov-path) && \
		bash ../../scripts/report-swift-coverage.sh "$$coverage_json"

leaderboard-test:
	node --test cloudflare/worker.test.mjs
	node scripts/test-leaderboard-ui.mjs
	node scripts/test-workspace-ui.mjs

mcp-test:
	cd mcp && npm test

mcp-session:
	cd mcp && npm run session

