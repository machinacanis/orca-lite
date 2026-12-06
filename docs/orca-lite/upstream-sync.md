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

Fork work is a handful of commits that delete ~4,300 files. Rebasing replays them one by one onto the new upstream and re-resolves modify/delete conflicts per commit; a merge resolves them once and keeps upstream history intact. Never squash upstream commits, and never `git merge -X ours upstream/main`: that silently drops upstream changes to files both sides touched.

## Procedure

1. Preflight — clean tree, fresh upstream.

   ```bash
   git switch main
   git status --porcelain          # must be empty
   git fetch --no-tags upstream
   git log --oneline --no-decorate main..upstream/main
   ```

2. Read the incoming delta, and check whether it lands on paths the fork removed or changed.

   ```bash
   git diff --stat main...upstream/main
   git diff --name-only main...upstream/main -- mobile Casks cloud/apps src/main/index.ts electron.vite.config.ts

   BASE=$(git merge-base main upstream/main)
   git diff --name-only "$BASE" main --diff-filter=AM   # fork-touched files: expect conflicts here
   ```

3. Merge.

   ```bash
   git config rerere.enabled true   # one-time: reuse conflict resolutions on the next sync
   git merge --no-ff upstream/main
   ```

4. Resolve.

   - `DU`/`UD` inside a removed tree: keep the deletion — `git rm -r -- <path>`.
   - Content conflict in a file from [fork-changes](./fork-changes.md#modified-upstream-files): keep the fork behavior, re-apply it on top of upstream's change when upstream rewrote the surrounding code.
   - `package.json`: keep `name: orca-lite`, `private`, `bin`, the `lite:*` scripts, and `ORCA_LITE_SKIP_GLIBC_FLOOR=1` on `build:orcad`.

5. Re-check the removed trees. Upstream **new** files under them merge in without a conflict, so inspect instead of trusting the merge.

   ```bash
   git ls-files -- mobile Casks cloud/apps src/main/index.ts electron.vite.config.ts   # must print nothing
   ```

   If it prints paths: `git rm -r -- <path>` and include it in the merge commit.

6. Install and verify.

   ```bash
   pnpm install                    # lockfile may have moved
   pnpm lite:check
   pnpm lite:build
   pnpm lite:start
   ```

   Open `http://127.0.0.1:6768/web-index.html`: the client loads, the console has no `[orca-lite] shared web auth unavailable`, the provisioned identity is already paired, and a terminal runs.

7. Push.

   ```bash
   git push origin main
   ```

## `.github/workflows`

The workflows are **fork-maintained**, not upstream-owned. Upstream changes CI for the desktop shell, the mobile app, the cloud apps, and release channels this fork does not ship, so a plain merge keeps jobs that can only fail. This is a fixed step of every sync, done in the merge commit:

1. List each added or modified workflow's jobs and mark each as **(a)** needs a removed tree (`mobile/`, `cloud/apps/*`, `electron.vite.config.ts`, `src/main/index.ts`) or Electron packaging/signing/publishing, **(b)** needs a platform or input the fork lacks (a real WSL host, a macOS native app, release tags), or **(c)** runnable here.
2. A workflow whose jobs are all (a)/(b) is **dropped**: take the deletion, do not restore the file.
3. A mixed workflow keeps only its (c) jobs. Rebuild `needs:` so no job names a removed one, and drop removed jobs from an aggregate gate's `needs:` **and** from its per-job result checks — an empty result reads as a failure, not as "skipped".
4. Strip removed paths from kept jobs: `working-directory: mobile`, `mobile/pnpm-lock.yaml` cache keys, mobile-only steps, and `mobile` entries in oxlint globs or workspace arguments.
5. `docs.yml` is the exception: keep the fork's version.

Validate every touched file before pushing: parse it as YAML; assert every remaining `needs:` entry names a job in the same file; assert every `uses: ./.github/workflows/…` names a workflow that still exists. A dangling `needs:` silently skips the downstream job, and a dangling reusable-workflow call fails the run.

## Traps

| Trap                                                                                           | Symptom                                                      | Fix                                                                                                                                               |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Upstream adds files under a removed tree                                                       | `git ls-files -- mobile …` non-empty                         | `git rm -r` them in the merge commit                                                                                                              |
| Upstream rewrites the web client entry (more than one module script, different tag shape)      | shared identity silently skipped; browser asks to pair       | `injectLiteWebAuth` returns `null` by design — check `curl -sI http://127.0.0.1:6768/web-auth/state.json` and adapt the injection to the new HTML |
| Upstream makes the mobile web manifest mandatory again                                         | `lite:build` fails on missing `out/mobile-web/manifest.json` | restore the optional-manifest guards listed in [fork-changes](./fork-changes.md#build)                                                            |
| Upstream drops `ORCA_LITE_SKIP_GLIBC_FLOOR` from `build:orcad`                                 | local build fails the glibc floor check                      | re-apply it in `package.json`                                                                                                                     |
| Upstream changes `--web-client-root`, `/web-index.html`, or the static handler's allowed paths | launcher starts, browser gets 404                            | re-check `run-orcad.mjs` arguments and `static-web-client-handler.ts` routes                                                                      |
| `.github/workflows` gains desktop/mobile/cloud jobs                                            | fork Actions fail on trees the fork deleted                  | apply the [workflow policy](#githubworkflows): drop all-(a)/(b) files, trim mixed ones, rewire `needs:`                                           |
| Upstream renamed `web-auth` state fields                                                       | state parses to `null`, client falls back to pairing         | update the zod schema in `src/shared/web-client/lite-web-auth.ts` and re-provision                                                                |

## Current state

As of 2026-12-07: `main` (`d8164831d`) sits on upstream base `8643372bde2` and matches `upstream/main` for that round.

## Cadence

Sync before starting fork work that touches runtime files, and after any upstream release worth running at home. Waiting longer only adds modify/delete pairs to resolve — the answer to each is still "keep the tree deleted".
