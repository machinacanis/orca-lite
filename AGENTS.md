# What this repo is

**orca-lite** is the intranet-deployment fork of Orca: the same agent runtime and web UI, packaged to run on **one household-grade host** — a mini PC, NAS, or home server that stays on — and reached from browsers on the local network.

- **Product surface**: headless `orcad` + the browser client and its mobile-web bundle. `pnpm lite:build` writes `out/mobile-web`, `out/web` and `out/orcad`; `pnpm lite:start` serves them. The browser client is `http://<host>:6768/web-index.html`; the phone bundle goes to paired phones over the authenticated `mobileWeb.bundle.*` RPC (there is no static `/mobile-web` HTTP route).
- **Deployment target**: a single host on a LAN. Assume modest CPU/RAM, no GPU, no public ingress, no cloud account, no orchestrator.
- **One host, one identity**: `pnpm lite:provision` exports one shared web identity to `~/.orca/web-auth.json` — the Ed25519 device key on https/localhost, the pairing token on plain http — which the server injects before the client boots so every browser in the house reuses it. Per-browser pairing is the fallback, not the normal path.
- **Upstream-complete tree**: every upstream tree is present — `mobile/`, `cloud/apps/*`, `cloud/packages/*`, the Electron shell (`src/main/index.ts`, `electron.vite.config.ts`), `Casks/`, `native/`, `tests/`. The fork is upstream content plus a 29-path lite layer (launcher, shared web identity, CJK typography, `package.json` identity/scripts, fork docs). Never trim a restored tree or take an upstream deletion; the desktop shell and native mobile apps are source parity, not shipped here. Parity assertion: `git diff --stat upstream/main HEAD -- mobile cloud/apps Casks cloud/packages electron.vite.config.ts src/main/index.ts` must print nothing.
- **Workflows**: `.github/workflows` is upstream-owned; every file is restored verbatim except `docs.yml`, which belongs to the fork. Disable an unrunnable workflow in GitHub settings instead of editing the file; Blacksmith/xcode label substitutions are the only permitted edits.
- **Network posture**: `orcad` binds loopback by default and admits only localhost, LAN, and Tailscale peers unless `--allow-public`. The home deployment binds `0.0.0.0` with `--refuse-public`; the credential route and the WebSocket refuse public sources. Intranet access is the supported case; never make the public internet, a relay, or a hosted service a requirement.

# Never steal focus

- Run tests and agent-launched apps with `ORCA_BACKGROUND_LAUNCH=1`. Never show, focus or activate windows on the user's desktop; use CDP screenshots of hidden renderers.

# Checks

- **Gate**: `pnpm check:changed` runs format, lint, typecheck, the tests that import your changes, and the ratchets your paths select, and prints only failures. Run it once when you are done editing (and again after a rebase or fix), then push. A pass is cached, so don't rerun it "to be sure", and don't also run `pnpm tc`, `pnpm lint`, or the full suite. Never `--no-verify`.
- **While iterating**: run only what you touched: `pnpm test <file.test.ts> --maxWorkers=2`, `pnpm tc:node|tc:web|tc:cli`, `pnpm exec oxlint <files>`, `pnpm exec oxfmt --write <files>`. Transitive tests and the full suite are CI's job ([details](.github/CONTRIBUTING.md#targeting-local-tests)).
- Run checks in the foreground with `timeout 900`. Don't background them and poll with `sleep`.
- Stacked PRs: `ORCA_CODE_QUALITY_BASE=<ref>` or `--base=<ref>`; `--base=HEAD` covers only uncommitted edits.
- CI: `gh pr checks --watch` or `gh run watch <id> --compact --exit-status` (no polling). Read failures with `gh run view <id> --log-failed`; for long logs, filter with `grep -nE "error|FAIL|✗"` instead of tailing.
- **Lite build/run**: `pnpm lite:build` then `pnpm lite:start`; `pnpm lite:check` syntax-checks the lite scripts; `pnpm lite:provision -- --pairing-url <url>` writes the shared web identity; `pnpm dev:web` is the browser-client dev server.

# Repo Rules

- Ensure main is always releasable
- Never break the CI. If it's broken, merge fixes.
- **Tests are the exception.** Prove a change by running it (browser client via CDP screenshot, CLI, script), not by committing a test. Commit one only for logic where a silent regression is costly: parsers/codecs/round-trips, security boundaries (escaping, path traversal, auth, crypto), persistence/migrations/data loss, concurrency or state-machine invariants, cross-platform paths. It must call real code with minimal mocks, hardcode its expectations, and fail if the fix is reverted; prefer one invariant over many examples. Never test UI behavior ("button does X"), wiring/IPC glue, mock calls, copy, constants, or timing. Critical user flows are proven by driving the browser client against a lite build, not by unit tests; the Electron golden journeys (`tests/e2e/golden-journeys`) are upstream-only and do not run here. Delete low-value tests you touch instead of updating them. Perf contracts: `*.performance.test.*` only ([rules](./docs/agents-md-refs/test-antipatterns.md#perf-contracts)); more in [anti-patterns](./docs/agents-md-refs/test-antipatterns.md).
- **Upstream sync**: `origin` is the fork, `upstream` is `StablyAI/orca`; before merging upstream read [`docs/orca-lite/upstream-sync.md`](./docs/orca-lite/upstream-sync.md) and [`docs/orca-lite/fork-changes.md`](./docs/orca-lite/fork-changes.md).

# Design System

All UI work — layout, color, typography, spacing, component selection, UX behavior — must follow [`docs/STYLEGUIDE.md`](./docs/STYLEGUIDE.md). Use the tokens defined in `src/renderer/src/assets/main.css` (the canonical source) and the shadcn primitives in `src/renderer/src/components/ui/`. Don't invent new color values, font sizes, or shadow tiers when a documented one already covers the role. The browser client is built from `src/renderer`, so these tokens are the shipped look.

# Web Client UI Validation

- The desktop shell exists for upstream parity but is not the shipped surface; validate the browser client (desktop viewport and mobile-web), never a desktop window. Do not use computer-use for Orca UI validation.
- Production shape: `pnpm lite:build && pnpm lite:start`, then open `http://127.0.0.1:6768/web-index.html` in a real browser. For a LAN check, start `orcad` with `--bind <LAN IP>` or `--bind 0.0.0.0` — an explicit operator choice, not a default.
- Dev shape: `pnpm dev:web` (Vite on 127.0.0.1).
- Rendered UI checks need an explicit, reproducible viewport and state; screenshot presentational components without a server with `pnpm fixtures:shot <id>` ([fixtures](docs/agents-md-refs/component-fixtures.md)).
- Screenshots/GIFs: seeded data, fixtures or mockups only; never real data.

# Deployment & Ops

- One instance per data directory (`ORCA_USER_DATA`, default `~/.orca`); the instance lock forbids two `orcad` processes sharing it.
- Run as the user's service, not root; keep the data directory and `web-auth.json` across upgrades so browsers stay paired.
- Upgrade = rebuild (`pnpm lite:build`), restart the service, same data directory.
- The data directory is the backup: profile, state, and the shared web identity live there.

# Code Style

## Reuse Before Reimplementing

Before writing new logic at any scale extend or generalize it instead of building a parallel version.

## Avoid Comments

- Only use when code does not describe
- BE CONCISE. 1 LINE if possible (why not how)

## File and Module Naming

Never use vague names like `helpers`, `utils`, `common`, `misc`, or `shared-stuff` for files, folders, or modules. They carry zero info and tend to become dumping grounds. Name files after what they _actually_ contain — prefer the concrete domain concept (e.g. `tab-group-state.ts`, `terminal-orphan-cleanup.ts`) over the generic role (`tabs-helpers.ts`, `terminal-utils.ts`). If you find yourself reaching for `helpers`, the file probably has more than one responsibility and should be split, or there's a better name hiding in the code that describes what the functions operate on.

# First Class Citizens

Every change must consider these areas:

1. Cross-Platform Support (mac/linux/windows)
   - The host is whatever the household owns; guard platform-specific behavior at runtime and use platform-aware paths, shells, and process wrappers. Before changing platform-specific code, processes, shells, shortcuts, paths, or native modules, read [`docs/agents-md-refs/cross-platform-support.md`](./docs/agents-md-refs/cross-platform-support.md).
2. Single-host resources
   - One modest machine serves every browser in the house: keep idle CPU, timers, memory, and disk writes small; no cluster, queue, or multi-node assumptions.
3. Remote hosts
   - Features should work on the host itself and on remote hosts it connects to.
4. Folder Workspaces
   - Don't assume every workspace is a git worktree.

# Footguns

## Git / GitHub

If changing code around `git`, `gh`, source-control, or review behavior read [`docs/agents-md-refs/git-workflow.md`](./docs/agents-md-refs/git-workflow.md).
