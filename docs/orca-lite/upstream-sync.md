# Syncing orca-lite with upstream Orca

`origin` is the fork (`machinacanis/orca-lite`), `upstream` is the official repo (`StablyAI/orca`). `main` is the only long-lived branch and the only push target; fork work lands on `main` and is never rebased.

## Remotes

```bash
git remote -v
# origin    https://github.com/machinacanis/orca-lite.git
# upstream  https://github.com/StablyAI/orca.git
```

This clone is partial (`blob:none`) with `upstream` as the promisor, so keep that remote: missing blobs are fetched from it. If it ever has to go, move the promisor to `origin` (the fork holds the full object set): `git config remote.origin.promisor true && git config remote.origin.partialclonefilter blob:none`.

## Merge, don't rebase

The fork delta is ~30 paths: a 29-path lite layer on top of an upstream-complete tree, plus one upstream-owned react-compiler baseline correction that converges as soon as upstream edits that file. Rebasing replays those patches onto the new upstream; a merge resolves conflicts once and keeps upstream history intact. Never squash upstream commits, and never `git merge -X ours upstream/main`: that silently drops upstream changes to files both sides touched.

Expect 0–1 conflicts per round. Every restored tree (`mobile/`, `cloud/apps/`, `Casks/`, the Electron shell) matches the merge base byte for byte, so upstream edits apply cleanly. Only the 22 modified files (21 lite-layer files plus the baseline correction) can conflict, and only when upstream edits the same hunk. Do not hand-edit restored files: that turns a clean upstream change into a conflict next round.

## Procedure

1. Preflight — clean tree, fresh upstream.

   ```bash
   git switch main
   git status --porcelain          # must be empty
   git fetch --no-tags upstream
   git log --oneline --no-decorate main..upstream/main
   ```

2. Read the incoming delta, and check whether it lands on the 22 modified files.

   ```bash
   git diff --stat main...upstream/main
   git diff --name-only main...upstream/main -- mobile cloud/apps Casks cloud/packages src/main/index.ts electron.vite.config.ts

   BASE=$(git merge-base main upstream/main)
   git diff --name-status "$BASE" main --diff-filter=AM   # fork-touched files: expect conflicts here
   ```

   Anything under `mobile cloud/apps Casks cloud/packages src/main/index.ts electron.vite.config.ts` is upstream work and must merge without intervention, not a fork change.

3. Merge.

   ```bash
   git config rerere.enabled true   # one-time: reuse conflict resolutions on the next sync
   git merge --no-ff upstream/main
   ```

4. Resolve.

   - Upstream owns every path outside the lite layer. A conflict in a restored tree means the fork strayed from parity: take the upstream file (`git restore --source=upstream/main -- <path>`) and let the next assertion prove it.
   - Content conflict in a file from [fork-changes](./fork-changes.md#modified-upstream-files): keep the fork behavior, re-apply it on top of upstream's change when upstream rewrote the surrounding code.
   - `package.json`: keep `name: orca-lite`, `private`, `main`, the `orca` + `orca-lite` bins, the `lite:*` scripts, and the mandatory `build:mobile-web` step in `lite:build`.

5. Assert tree parity. This is the whole point of the restored tree and must print nothing.

   ```bash
   git diff --stat upstream/main HEAD -- mobile cloud/apps Casks cloud/packages \
     electron.vite.config.ts src/main/index.ts
   ```

   Also check that the fork's entire delta is still the lite layer plus the one baseline correction: `git diff --stat "$BASE" HEAD` should list ~30 paths (22 modified, 8 added).

6. Install and verify.

   ```bash
   pnpm install                    # lockfile may have moved
   pnpm lite:check
   pnpm lite:build
   pnpm lite:start
   ```

   Open `http://127.0.0.1:6768/web-index.html`: the client loads, the console has no `[orca-lite] shared web auth unavailable`, the provisioned identity is already paired, and a terminal runs. Confirm `out/orcad/out/mobile-web/manifest.json` exists with the buildId from `pnpm build:mobile-web`; phones fetch it over the authenticated `mobileWeb.bundle.*` RPC, not a static route.

7. Push.

   ```bash
   git push origin main
   ```

## `.github/workflows`

The workflows are **upstream-owned**, not fork-maintained. Restore every file verbatim during a sync; do not trim jobs, rewrite `needs:`, or delete files for paths this fork does not ship. `docs.yml` is the only exception: it builds the fork's docs site and stays fork-owned.

- A workflow whose runner does not exist in this repo (`xcode-27`, `blacksmith-6vcpu-macos-15`) is disabled at the GitHub level with `gh workflow disable <name>`, not edited.
- A workflow that needs release/signing/publish secrets this repo lacks is restored and disabled the same way; manual-dispatch workflows can stay enabled.
- Runner label substitutions (Blacksmith/xcode → GitHub-hosted labels) are the only permitted file edits, and only if the job is otherwise runnable.
- Validate every touched file before pushing: parse it as YAML; assert every `needs:` entry names a job in the same file (normalize a scalar string as one name); assert every `uses: ./.github/workflows/…` names a workflow that still exists. A dangling `needs:` silently skips the downstream job, and a dangling reusable-workflow call fails the run.

## Traps

| Trap                                                                                           | Symptom                                                    | Fix                                                                                                                                               |
| ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Restoring a tree makes trim-only config stale                                                  | `check:changed` or a ratchet fails on missing mobile paths | revert the changed files to upstream (tsconfigs, selector, run-lint, baselines); never re-add exclusions                                          |
| A restored file was hand-edited                                                                | next sync reports a modify/delete or content conflict      | `git restore --source=upstream/main` the file; move the fork change into the lite layer                                                           |
| Upstream rewrites the web client entry (more than one module script, different tag shape)      | shared identity silently skipped; browser asks to pair     | `injectLiteWebAuth` returns `null` by design — check `curl -sI http://127.0.0.1:6768/web-auth/state.json` and adapt the injection to the new HTML |
| Upstream changes the mobile-web build contract                                                 | `lite:build` fails before `build:orcad`                    | update `lite:build` to run the upstream `build:mobile-web` step; the bundle is mandatory                                                          |
| Upstream removes the local glibc-floor skip                                                    | local build fails the glibc floor check                    | restore the `CI === 'true'` guard in `build-orcad-prebuilds.mjs`                                                                                  |
| Upstream changes `--web-client-root`, `/web-index.html`, or the static handler's allowed paths | launcher starts, browser gets 404                          | re-check `run-orcad.mjs` arguments and `static-web-client-handler.ts` routes                                                                      |
| A workflow uses a Blacksmith/xcode runner                                                      | the job queues forever                                     | `gh workflow disable <name>`; do not edit the file                                                                                                |
| Upstream renamed `web-auth` state fields                                                       | state parses to `null`, client falls back to pairing       | update the zod schema in `src/shared/web-client/lite-web-auth.ts` and re-provision                                                                |

## Current state

As of 2026-12-08: `main` merged `upstream/main` @ `4196353` in `7e5b8b7231b9` (round 8, 213 upstream commits), and its delta to `upstream/main` is the 30-path layer — the 29-path lite layer (21 modified, 8 added) plus the react-compiler baseline correction. The parity assertion above prints nothing.

## Cadence

Sync before starting fork work that touches runtime files, and after any upstream release worth running at home. Waiting longer no longer adds modify/delete pairs — it only adds upstream edits to the 22 modified files and ordinary upstream changes that merge cleanly.
