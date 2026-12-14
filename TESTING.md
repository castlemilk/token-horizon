# TESTING.md — Token Horizon validation stack

How to validate changes locally. Start with `task --list`; the standard gates are:

| Command | What it runs | When |
|---|---|---|
| `task validate` | Swift lint, full XCTest suite and Go gateway checks | Before every PR |
| `task lint` | SwiftLint, errors fail / warnings burn down | After touching Swift |
| `task test` | Full XCTest suite (~2 min, run serially) | Before merging |
| `task test-catalog` | Fast catalog/discovery slice | Iterating on models/pricing |
| `task test-perf` | Budget-gated Models-pipeline guard | Touching pipeline/views |
| `task test-integration` | Loopback Ollama proxy round-trips | Touching telemetry proxy |
| `task test-race` | Thread-sanitized suite (slow) | Concurrency-adjacent changes |
| `make web-pr-test` | Worker/MCP contracts, core Playwright flows and render budgets | PR feedback |
| `task web-test` | PR checks plus extended browser scenarios | Main, manual CI and reviewing affected browser flows |
| `task release-test` | Native release policy, installer and transport fixtures | Touching packaging or updates |
| `make coverage` | Instrumented Swift tests followed by the coverage summary | Collecting native coverage |
| `task bench-leaderboard` | Dashboard render/chart/search/explorer budgets | Touching `docs/leaderboard.html` |
| `task models-refresh` | Regenerate `docs/data/models.json` from the app pipeline | Catalog export changes |
| `task smoke` | Live checklist vs the running app | After `make-app.sh` relaunch |
| `task doctor` | Toolchain + env check | New machine / weird failures |

CI and Task delegate to the Makefile for native, gateway, web and release policy checks.
Run `npm ci` and `npm ci --prefix cloudflare --ignore-scripts` before either web profile.
The PR browser gate covers dashboard and model discovery, workspace isolation, invite routing,
private report sharing, desktop/connector consent, and the MCP UI. Three independent lanes
run in parallel on PRs, then the render budgets run on their own. Main and manual CI run the
full browser suite serially.
Swift runs once per CI run: plainly on PRs, and instrumented for report-only coverage on main
and manual CI. CI reports a missing or unreadable profile as unavailable. Failures in the
instrumented suite fail the job.

## Layers

- **Lint** (`.swiftlint.yml`, CI step 1): `swiftlint lint` exits non-zero on
  errors only. Warnings are burn-down — do not add new ones (check
  `swiftlint lint` output for your files). Legacy god files are capped at
  warning level until split; error thresholds sit just above current maxima
  to forbid new growth.
- **Unit** (`clients/macos/Tests/TokenHorizonPerfTests/Unit/`): pure-logic suites. Rules:
  no network, no `$HOME`, no shared-singleton mutation — use pure functions,
  fixtures, or UUID-scoped temp state. New parsers/fetchers must factor the
  logic into a pure static (see `parseModelsDev` / `parseOpenRouterModels` /
  `scrapeDeepSeekPricing`) with fixture-driven tests.
- **Fixtures** (`clients/macos/Tests/.../Fixtures/`, wired via `Package.swift` resources,
  loaded with `Bundle.module.url(forResource:subdirectory: "Fixtures")`):
  `catalog-7300.json` (perf), `models-dev-sample.json` + `openrouter-sample.json`
  (ingestion shapes). Keep fixtures small and shaped like the real APIs.
- **Integration** (`clients/macos/Tests/.../Integration/`): loopback-only round-trips
  (Ollama proxy). Live provider calls are forbidden — instead test the
  parse/merge functions with fixtures, and validate live behavior with
  `task smoke` against your own running app.
- **Perf** (`clients/macos/Tests/.../Perf/`): budget-gated suites; a `REGRESSION` failure
  means the pipeline got slower (see AGENTS.md performance budgets). Run
  `./scripts/test-models-perf.sh` to run the two Models suites and enforce all three measured budgets. Missing measurements fail the command. Use `./scripts/bench-models.sh` to print XCTest measurements without the additional report checks.
- **Smoke** (`task smoke`, implemented task-natively in `Taskfile.yml`): the AGENTS.md checklist
  as code — build-stamp identity (`/health` commit vs `git rev-parse`),
  `/stats`, `/trends`, `/limits`, `/models`, `/models/catalog`, `/discovery/status`, and the MCP
  `tools/list` round-trip. First failure mode is always "stale binary":
  rebuild, don't debug data.

## Focused regression checks

Navigation and team refresh regressions are part of the normal `swift test`
gate. For focused iteration, run:

```bash
swift test --package-path clients/macos --filter 'DashboardNavigationPreferencesTests|SettingsNavigationPreferencesTests|TeamStoreRefreshTests|TeamStoreTests|LeaderboardSyncTests'
node --test cloudflare/worker.test.mjs
```

Claude/Codex profile discovery, quota identity, isolated launch plans, and
Ghostty window associations have hermetic regressions (no real login or terminal
actions):

```bash
swift test --package-path clients/macos --filter 'ManagedCLIProfileTests|ManagedTerminalSessionTests|CLIProfileLaunchTests|GhosttyAutomationTests|CLIAccountManagerTests|CodexAccountDiscoveryTests|CLIAccountRenderingTests|ClaudeAccountTrackingTests|ClaudeProfileIdentityTests'
```

Navigation persistence tests use temporary settings directories and check that
pin changes preserve sharing preferences and cloud credentials. Team refresh
integration tests use isolated URLSession transports to hold an old response,
queue forced refreshes, and verify fresh membership, ETag revalidation and
offline recovery. The worker suite checks that repeated authorized machine
publishes preserve the server-owned identity and joined team.

## Concurrency rules for the stack itself

- Never overlap two `swift build` / `swift test` invocations (shared
  `.build` dir): overlapping runs corrupt artifacts and produce phantom
  test failures that vanish on a clean serial rebuild.
- If results look impossible, `task clean` and re-run once, serially.
- Tests must pass serially as run by `swift test` / CI; do not rely on
  execution order (singletons: prefer pure functions or unique ids).

## CI

`.github/workflows/ci.yml` runs `swiftlint lint` then `swift test` on
`macos-15` for pushes to `main` and PRs. Releases stay tag-driven
(`release.yml` builds via `scripts/make-app.sh`, the ONLY supported launcher).
