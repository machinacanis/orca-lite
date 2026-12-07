# orca-lite fork changes

orca-lite is the intranet-deployment fork of Orca: the same runtime and web UI, packaged to run on one always-on household host and reached from browsers on the local network. The positioning and day-to-day rules live in [`AGENTS.md`](../../AGENTS.md); this file records the fork's delta against upstream, so an upstream merge can tell fork work from upstream work.

Baseline: `StablyAI/orca` @ `4196353` (`upstream/main` as of 2026-12-08, the tip the round 8 sync merged; the restore itself was cut at `e6cc3af`). The tree is **upstream-complete**: every upstream path exists at upstream content. The fork's whole delta is **30 paths** at the baseline — the 29-path lite layer (21 modified files and 8 added files, including the CJK font license upstream keeps at `mobile/assets/fonts/FiraCode-OFL.txt` and the fork serves as `MapleMonoNF-CN-OFL.txt`) plus one upstream-owned baseline correction. Upstream #58984 (`902297c`) cut the react-compiler bailout in `use-row-measurement.ts` from 4 to 3 but left its own baseline at 4, and `check:changed` forces every touched file to improve, so `d751a62` corrects the baseline to 3; `4196353` still lists the file at 4, so the correction stays. That is not a test change: upstream's next edit to that file hits the same gate and corrects its 4 too, and the drift disappears; Lin accepted it. Separately, the deadline test's host-incompatible wall-clock assertion was removed upstream in `49ceb25` (#58725), so the merged suite passes 7/7. The 4,494 restored upstream files (32.99 MB: `mobile/`, `cloud/apps/*`, `cloud/packages/*`, the Electron shell, `Casks/`, workflows) are not fork work; do not edit them. `main` now carries the restored trees, so the three restore-window adaptations (temporary root-entry allowlist, the restored-tree skip in the changed-code gate, and its base probe) are gone; the delta is the 29-path lite layer plus that one baseline correction.

## Removed

Nothing. `mobile/`, `cloud/apps/*`, `cloud/dev|docs|security`, `cloud/packages/*`, the Electron shell (`src/main/index.ts`, `electron.vite.config.ts`), `Casks/`, `native/`, and the complete `tests/` tree are present. Upstream owns all of them. Never trim a restored tree, never take an upstream deletion, and never hand-edit a restored file — the zero-conflict merge depends on byte parity.

## Added

### Launcher

- `bin/orca-lite.mjs` — the `orca-lite` bin, a two-line shim over the launcher.
- `config/scripts/lite/run-orcad.mjs` — starts the built server:
  - refuses to start when `out/web/web-index.html` or the server build is missing;
  - injects `--web-client-root out/web` unless the caller passed one;
  - resolves the shared identity as `--web-auth-file` → `ORCA_LITE_WEB_AUTH_FILE` → `<ORCA_USER_DATA|~/.orca>/web-auth.json`, and exports it to the child;
  - prefers the native `out/orcad/orcad` binary, falls back to `out/orcad/orcad.js` on the current Node;
  - forwards `SIGINT`/`SIGTERM` and propagates the child's exit.

### Shared web device identity

Upstream pairs every browser separately; a household host should not need a pairing round per device. The fork exports one Orca web identity and replays it into every browser before the client boots. What that identity is depends on the origin: https and localhost get the Ed25519 device key, plain-http origins get the pairing token, because browsers expose neither `crypto.subtle` nor persistent key storage outside a secure context.

- `config/scripts/lite/provision-web-auth.mjs` (`pnpm lite:provision -- --pairing-url <url>`): one-time provisioning. Runs headless Chrome via `playwright-core`, rewrites the offer endpoint to the web URL's host, completes the normal pairing flow, then exports `{ v: 1, environment, publicKeyB64, deviceId, pkcs8B64 }` on a secure origin or `{ v: 1, environment }` on plain http, to `web-auth.json` with mode `0600`. On a secure origin it forces the Ed25519 key to be extractable, because the browser normally keeps it non-extractable; on plain http `endpoints[0].deviceToken` is the credential.
- Provision over the origin the browsers use. A secure-origin (https/localhost) pairing swaps the stored token for a `migrated:<deviceId>` sentinel, so plain-http LAN/tailnet browsers send a non-credential and the server refuses them; the script warns when it writes such a key-only state.
- `--web-auth-file <file>` — `orcad-command-arguments.ts` (parsing/usage) and `orcad-start-contract.ts` (`webAuthFile` option).
- `src/main/orcad/host-runtime/orcad-runtime-rpc.ts` — defaults the path to `<userDataPath>/web-auth.json` and exports `ORCA_LITE_WEB_AUTH_FILE` for the static handler.
- `src/main/runtime/rpc/transports/websocket/static-web-client-handler.ts`:
  - `GET /web-auth/state.json` — the parsed state, `Cache-Control: no-store`, `404` when the file is unset, fails the schema, or comes from a public source (the same source policy as the WebSocket);
  - `GET /web-auth/bootstrap.js` — the injected bootstrap;
  - `/web-index.html` — when the state parses, `injectLiteWebAuth` rewrites the client's single `<script type="module" src=…>` into `await import(bootstrap); await import(entry)`.
- `src/shared/web-client/lite-web-auth.ts` — the zod schema, the bootstrap script, and the HTML injection. The bootstrap writes the environment into `localStorage` with `endpoints[0].endpoint` rewritten to the page's own origin, so LAN, tailnet, and tunnel addresses all work from one state file; when the state carries a key and `crypto.subtle` exists it also stores the Ed25519 key in IndexedDB (`orca-web-device-keys`). On any failure it logs `[orca-lite] shared web auth unavailable` and the normal pairing UI loads.

The state file is a credential: a private key on secure origins, a device token on plain http. Keep it out of the repo, backups included, and leave its `0600` mode alone.

### CJK typography

- `src/renderer/src/assets/fonts/MapleMonoNF-CN-CJK.woff2` — the subset that keeps Chinese legible without a system CJK font; `MapleMonoNF-CN-OFL.txt` is its license.
- `src/renderer/src/assets/main.css` declares the `@font-face` with a gated `unicode-range`; `mobile-page.css` and `rich-markdown-editor.css` carry it into the phone page and the markdown editor.
- `app-font-family.ts`/`monospace-font-family.ts` (renderer, shared, and tests) and `font-suggestions.ts` put `Maple Mono NF CN` in the mono fallback chain.

### Build and docs

- `package.json` — `name: orca-lite`, `private: true`, `main: ./out/main/index.js`, `bin: { orca: ./out/cli/index.js, orca-lite: ./bin/orca-lite.mjs }` (the `orca` bin and `main` keep upstream CLI/Electron gates working), scripts `lite:build`, `lite:build:orcad`, `lite:start`, `lite:check`, `lite:provision`.
- `lite:build` = `build:mobile-web` → `build:web` → `build:orcad`. The mobile web bundle is mandatory: upstream `build-orcad.mjs` stages `out/mobile-web` and refuses a package without it, so a lite build ships the phone page or fails.
- `config/scripts/orcad-distribution/prebuilds/build-orcad-prebuilds.mjs` — runs `verifyLinuxGlibcFloor` only in CI (`CI=true`), and still honors `ORCA_LITE_SKIP_GLIBC_FLOOR=1`. The floor guards distributable binaries; a local build on the host that runs it does not need it, and the old `VAR=1` script prefix broke Windows shells.
- `docs/orca-lite/*` — this file and the upstream sync procedure; `.gitignore` unignores them with the upstream `docs/**` rule.

## Modified upstream files

Every path below is a merge conflict candidate; the fork's version is authoritative for the behavior described. Everything else is upstream content.

| File                                                                                   | Fork change                                                                     |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `package.json`                                                                         | identity, `orca` + `orca-lite` bins, `main`, lite scripts, mandatory mobile-web |
| `config/scripts/orcad-distribution/prebuilds/build-orcad-prebuilds.mjs`                | glibc floor only in CI (env flag can still skip)                                |
| `config/react-compiler-bailout-baseline.txt`                                           | one-off 4 → 3 correction for `use-row-measurement.ts` (upstream drift)          |
| `src/main/orcad/serve-startup/orcad-command-arguments.ts`                              | `--web-auth-file`                                                               |
| `src/main/orcad/serve-startup/orcad-start-contract.ts`                                 | `webAuthFile` option                                                            |
| `src/main/orcad/host-runtime/orcad-runtime-rpc.ts`                                     | default identity path + env export                                              |
| `src/main/runtime/rpc/transports/websocket/static-web-client-handler.ts`               | `/web-auth/*` routes and injection                                              |
| `src/main/runtime/rpc/transports/websocket/ws-transport.ts`                            | passes `sourceGuard` to the static handler (functional)                         |
| `src/renderer/src/components/settings/repository/project/use-project-secrets-state.ts` | two `oxlint-disable` comments                                                   |
| `src/renderer/src/app-shell/appearance/app-font-family.ts`                             | CJK mono fallback                                                               |
| `src/renderer/src/app-shell/appearance/app-font-family.test.ts`                        | CJK mono fallback assertions                                                    |
| `src/renderer/src/components/settings/appearance/fonts/font-suggestions.ts`            | CJK mono suggestion                                                             |
| `src/shared/app-lifecycle/appearance/app-font-family.ts`                               | CJK mono fallback                                                               |
| `src/shared/styles/monospace-font-family.ts`                                           | CJK mono fallback                                                               |
| `src/shared/styles/monospace-font-family.test.ts`                                      | CJK mono fallback assertions                                                    |
| `src/renderer/src/assets/main.css`                                                     | CJK `@font-face` and mono token                                                 |
| `src/renderer/src/assets/mobile-page.css`                                              | CJK font stack                                                                  |
| `src/renderer/src/assets/rich-markdown-editor.css`                                     | CJK font stack                                                                  |
| `docs/STYLEGUIDE.md`                                                                   | CJK typography rule                                                             |
| `AGENTS.md`                                                                            | fork positioning, parity assertion, workflow ownership                          |
| `.gitignore`                                                                           | unignore `docs/orca-lite/`                                                      |
| `.github/workflows/docs.yml`                                                           | fork docs site (the only fork-owned workflow)                                   |

## Unchanged runtime surface

- `orcad` still defaults to `127.0.0.1:6768` and admits only localhost, LAN, and Tailscale peers unless `--allow-public`.
- The web client and the mobile-web bundle are the shipped surface; the desktop shell and native apps are upstream parity only.
- `src/renderer` is the web client source and `src/main` is the runtime; the fork only changes the entry, build, desktop-parity files it does not touch, and identity paths.

## Verify

```bash
pnpm lite:check
pnpm lite:build
pnpm lite:start
# open http://127.0.0.1:6768/web-index.html
```

A good run loads the client without the `shared web auth unavailable` warning, shows the provisioned identity already paired, and runs a terminal. A phone gets its page from `out/orcad/out/mobile-web/manifest.json` through the authenticated `mobileWeb.bundle.*` RPC; there is no static `/mobile-web` HTTP route.
