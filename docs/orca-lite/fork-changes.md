# orca-lite fork changes

orca-lite is the intranet-deployment fork of Orca: the same runtime and web UI, packaged to run on one always-on household host and reached from browsers on the local network. The positioning and day-to-day rules live in [`AGENTS.md`](../../AGENTS.md); this file records what the fork changes against upstream, so an upstream merge can tell fork work from upstream work.

Baseline: `StablyAI/orca` @ `36957c6` (merge base of `main` and `upstream/main`). The four lite commits (`dc48369..17a0186`) change 4,331 paths, +480 / −682,493 lines; this file and `upstream-sync.md` are documentation added later.

## Removed

| Path                                           | Files | Why                                                                                                                                    |
| ---------------------------------------------- | ----: | -------------------------------------------------------------------------------------------------------------------------------------- |
| `mobile/`                                      | 4,023 | Phone client, Expo app, RPC foundation, mobile modules. Not shipped.                                                                   |
| `cloud/apps/`                                  |   283 | Hosted services: `relay` (113), `relay-edge` (79), `push` (49), `connector-wake` (25), `relay-fence-broker` (10), `relay-ingress` (7). |
| `cloud/dev/`, `cloud/docs/`, `cloud/security/` |     4 | Relay test runner and relay security evidence for the deleted apps.                                                                    |
| `Casks/`                                       |     2 | Homebrew casks for the desktop app.                                                                                                    |
| `electron.vite.config.ts`                      |     1 | Desktop build config.                                                                                                                  |
| `src/main/index.ts`                            |     1 | Electron main entry; the desktop shell is not part of the fork.                                                                        |

`cloud/packages/*` stays: `connector-contract` (CLI), `push-contract` (runtime push), and `relay-contract` (RPC relay types) are imported by the runtime; `cloud-database` and `postgres-schema` remain only for CI selection scripts.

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

### Build

- `package.json` — `name: orca-lite`, `private: true`, `bin: orca-lite`, no `main`; scripts `lite:build`, `lite:build:orcad`, `lite:start`, `lite:check`, `lite:provision`; `build:orcad` sets `ORCA_LITE_SKIP_GLIBC_FLOOR=1`.
- `config/scripts/orcad-distribution/prebuilds/build-orcad-prebuilds.mjs` — skips `verifyLinuxGlibcFloor` when `ORCA_LITE_SKIP_GLIBC_FLOOR=1`. The floor guards distributable binaries; a local build on the host that runs it does not need it.
- Mobile web bundle is optional, so a web-only build succeeds:
  - `server-bundle/build-orcad.mjs` stages `out/mobile-web` only when `out/mobile-web/manifest.json` exists;
  - `orcad-artifacts.ts`, `orcad-standalone-artifacts.ts`, `orcad-artifact-identity.ts`, and `orcad-artifact-version.mjs` include the manifest and its assets only when present.

## Modified upstream files

Every path below is a merge conflict candidate; the fork's version is authoritative for the behavior described.

| File                                                                         | Fork change                                               |
| ---------------------------------------------------------------------------- | --------------------------------------------------------- |
| `package.json`                                                               | identity, bin, lite scripts, `ORCA_LITE_SKIP_GLIBC_FLOOR` |
| `config/scripts/orcad-distribution/prebuilds/build-orcad-prebuilds.mjs`      | skip glibc floor under the env flag                       |
| `config/scripts/orcad-distribution/server-bundle/build-orcad.mjs`            | optional mobile web staging                               |
| `config/scripts/orcad-distribution/server-bundle/orcad-artifact-version.mjs` | hash only present mobile assets                           |
| `src/shared/remote-runtime/orcad-distribution/orcad-artifacts.ts`            | optional mobile manifest in artifact lists                |
| `src/shared/remote-runtime/orcad-distribution/orcad-standalone-artifacts.ts` | optional mobile manifest in standalone lists              |
| `src/main/orcad/artifact-slots/orcad-artifact-identity.ts`                   | same, when listing a build directory                      |
| `src/main/orcad/serve-startup/orcad-command-arguments.ts`                    | `--web-auth-file`                                         |
| `src/main/orcad/serve-startup/orcad-start-contract.ts`                       | `webAuthFile` option                                      |
| `src/main/orcad/host-runtime/orcad-runtime-rpc.ts`                           | default identity path + env export                        |
| `src/main/runtime/rpc/transports/websocket/static-web-client-handler.ts`     | `/web-auth/*` routes and injection                        |
| `src/main/runtime/rpc/server/runtime-rpc-state.ts`                           | comment-only removal                                      |
| `src/main/runtime/rpc/transports/websocket/ws-transport.ts`                  | comment-only removal                                      |

## Unchanged runtime surface

- `orcad` still defaults to `127.0.0.1:6768` and admits only localhost, LAN, and Tailscale peers unless `--allow-public`.
- Desktop and mobile pairing flags remain in the runtime; no client ships for them.
- `src/renderer` is the web client source and `src/main` is the runtime; the fork only changes the entry, build, and identity paths.

## Verify

```bash
pnpm lite:check
pnpm lite:build
pnpm lite:start
# open http://127.0.0.1:6768/web-index.html
```

A good run loads the client without the `shared web auth unavailable` warning, shows the provisioned identity already paired, and runs a terminal.
