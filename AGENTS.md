# TaskNotes - Agent Development Guide

This is an Obsidian plugin. The plugin ID is `tasknotes`.

## Build & Test

Test using Playwright/CDP against an isolated Obsidian instance: a separate `--user-data-dir` profile and test vault, never the user's normal instance. Use `e2e/obsidian.ts`, which launches an isolated instance by default and verifies the vault path. Do not enable instance reuse; concurrent sessions need separate profiles, vaults, and debug ports.

```bash
npm run e2e:setup # One-time setup
OBSIDIAN_PLUGIN_PATH="$PWD/tasknotes-e2e-vault/.obsidian/plugins/tasknotes" npm run build:test
TASKNOTES_E2E_REUSE_OBSIDIAN=0 npm run e2e -- e2e/tasknotes.spec.ts
```

After changes, rebuild and restart or reload the plugin in the isolated instance. For ad hoc testing, explicitly target your test vault with `OBSIDIAN_PLUGIN_PATH`, verify its path over CDP, and clean up only your own instance.

When reproducing a reported bug by hand, record the session if your environment can, and write a short summary: the steps with times, what happened, a control case that works, and the cause if you found it. Turn a confirmed repro into `e2e/issues/issue-<number>-<slug>.spec.ts`.

## Other Build Commands

```bash
npm test              # Run unit tests (Jest)
npm run lint          # Lint source files, including Obsidian CSS compatibility
npm run lint:directory # Lint, build and report capabilities in the production bundle
npm run typecheck     # TypeScript type checking only
npm run build         # Production build (without copying to vault)
```

For a byte comparison after building the same commit, run `npm run lint:directory:bundle -- /path/to/released/main.js` with a separate copy of the release asset. The comparison fails on a mismatch. Release note dates come from the committed `release-dates.json`. Directory CSS warnings and capability reports are advisory. The local checks cannot predict Obsidian’s exact score.

Ensure all code changes pass linting checks. Do not weaken linting rules in order to get changes to pass. 

---

When you make changes, update docs/releases/unreleased.md. If your changes are related to a GitHub issue or PR, include acknowledgement of the individual who opened the issue or submitted the PR. Do not update unreleased.md for the addition of tests; unreleased.md is user-facing. 

You may update `.ops/` files locally as you work on items, but do not commit `.ops/` files. `.ops/` is local-only working state.

## Investigating issues

Reproduce issues in an isolated Obsidian instance first. If you have a theory about the cause, test it.

Not all reported issues will require changes to the code, and not all feature requests need to be implemented; Bases are very powerful, but can be difficult to navigate. If something is not working, or is being asked for, figure out if it is--or can be--achieved through Bases first.

## Prepare a release — no publication implied

When asked to prepare a release:

1. Use a dedicated release worktree and committed source changes. Preserve unrelated dirty/untracked files and unpushed work in the canonical checkout; never reset, stash or clean them to prepare a release. Do not create a PR.
2. Follow @I18N_GUIDE.md. Translations must be current and in their target languages, not English placeholders.
3. Run ALL tests, strict lint, typecheck, translation verification, documentation checks, production build, bundle/dependency checks and the bundle-size budget. Follow the native Obsidian test procedure after verifying the intended test vault. Report unavailable/manual checks and blockers explicitly; do not weaken checks or claim unrun tests passed.
4. Verify release-note acknowledgements against the individual issue/PR threads, including relevant contributors/commenters. Do not thank callumalpass. Keep notes factual, user-facing and free of marketing copy.
5. Move released entries from unreleased.md into <VERSION NUMBER>.md, following previous releases and retaining the explanatory comments in unreleased.md. Update manifest.json, package.json, package-lock.json, versions.json, release-dates.json (the version hook records the ISO timestamp once), release-note imports/index and required documentation. Avoid automatic tagging: use `npm version --no-git-tag-version` or explicit edits, reviewing hook side effects.
6. Commit the prepared changes locally as "release <VERSION NUMBER>". Present the exact version, commit, release notes, validation results and risks. Ask the user directly in the agent conversation whether to publish, then STOP and wait.

Preparation does **not** authorize pushing, tagging, publishing, GitHub comments or issue closure. Do not use Pickle for release or closeout approvals. Keep `.ops/` local-only; linked worktrees must use the canonical collection, not create another one.

## Publish only after explicit approval

Approval applies only to the exact candidate presented above: its commit, version and notes. If any of those change, rerun checks and obtain fresh approval. Other work merging to main after the candidate was recorded does not change the candidate and does not cancel approval. Scheduled prompts, passing tests, silence and approval of an earlier release are not approval.

After approval, recheck candidate identity and repository drift. Preserve dirty work and never force-push. Create an annotated version tag at the approved commit (no `v` prefix) and push only that tag. If main has not moved, push the approved commit to main as a fast-forward. If main moved on, publish the approved commit as tagged, without the newer commits, then merge the release commit back into main with an ordinary merge commit: in `docs/releases/unreleased.md` keep entries merged since the candidate and drop the ones that shipped. Stop and ask if anything else conflicts or if main no longer contains the candidate's base. Merge back promptly, because Obsidian reads the latest version from `manifest.json` on main.

The tag workflow creates a **draft** GitHub release. Wait for success and verify its exact source commit, artifact attestations/provenance, assets, manifest version, bundle budget and approved notes before publishing it as the latest stable release. Verify publication and report the URL. Inspect uncertain outcomes before retrying any mutation; never overwrite tags or blindly retry a publication.
