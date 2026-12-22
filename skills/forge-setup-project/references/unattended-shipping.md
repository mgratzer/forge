# Prepare for Unattended Shipping

The unattended skills (`forge-guard`, `forge-land`, `forge-ship --guard`) run on defaults when `AGENTS.md` has no `## Unattended Shipping` section, `forge-implement` reports `not exercised: no way to run the app` when the project has no run recipe, and a worktree session loses its first gates to an unprepared checkout when Commands don't say how to prepare one. This step closes those gaps without inventing a value: discover in Step 2, audit an existing section in Step 3, ask and show the draft in Step 4, write in Step 5.

## Run Recipe

[exercise](../_shared/exercise.md) tries the runtime's run skill first (Claude Code: `/run`), which falls back to generic patterns per project type when the project has no skill of its own. So a recipe counts here only when the project has its own: a skill for running the app, or run commands in `AGENTS.md` or the docs it points to. A complete recipe has five parts:

| Part | Discover from |
|------|---------------|
| Start | `dev`/`start`/`serve` scripts, `Makefile`, `Procfile`, `docker-compose.yml`, the README's quick start |
| Drive | the port or URL in config, a CLI entry point, a health or readiness endpoint |
| Test credentials | seed and fixture files, `.env.example`; never a real secret |
| State | how the app gets into the states its features need: seed, fixture and factory scripts, the test suite's setup, a stand-in for a paid or external service. `none needed` when a fresh start shows every feature |
| Stop | how the start command ends (foreground process, `docker compose down`) |

Write the parts you found under Commands in `AGENTS.md`. Ask for the rest in Step 4's round of questions, and leave a `<!-- TODO: <part> -->` for what the user doesn't know. Never guess how to start the app. A project with nothing to run (a library without an entry point, docs only) needs no recipe; say so in the summary.

## Fresh-Checkout Step

`forge-implement`'s pre-flight runs the step Commands name for getting a fresh checkout ready to run the tests, so stale dependencies or a missing test database don't fail its first gates. Discover it from a `bootstrap` or `setup` script, `prepare` or `postinstall` hooks, the README's setup, and the CI steps that run before the tests. When the project needs one (dependencies to install, generated output that isn't tracked, its own test database, services or ports) and Commands name none, flag it in the Step 3 audit and ask in Step 4; leave a `<!-- TODO: fresh-checkout step -->` for what the user doesn't know.

## The Section

Offer it only when the project ships through PRs: skip it when there is no remote or the remote has no merged PRs (`gh pr list --state merged --limit 1`), and ask when the repository is new. The format and defaults are in [unattended-config](../_shared/unattended-config.md).

| Setting | Discover from | When not discoverable |
|---------|---------------|-----------------------|
| Peer reviewer | a review bot (`[bot]` suffix, not a CI bot such as `github-actions[bot]`) in the reviews of the last ~10 merged PRs: `gh pr list --state merged --limit 10 --json number --jq '.[].number'`, then `gh api repos/{owner}/{repo}/pulls/<n>/reviews --jq '.[].user.login'` for each | ask; a human reviewer is the user's call, never inferred from history |
| Security-sensitive paths | directories and files for auth, sessions, permissions, webhooks, middleware, payments, secrets, and CI workflows | leave the line out; the generic risk signals apply |
| Serialized resources | migration directories, lockfiles, generated files (`linguist-generated` in `.gitattributes`, codegen output, message catalogs) | leave the line out |
| Max guard rounds | nothing to discover | leave the line out unless the user names a number other than the default 3 |

Write globs that match tracked files today (`git ls-files ':(glob)<glob>'`). Show the user the drafted section with the discovered values filled in, so they confirm rather than type, and say that guard and land read it from a PR's base branch: it applies once merged, and the PR that adds or changes it needs a person. A value the user wants but can't give yet is a `<!-- TODO -->`, never a placeholder that looks real.

**Existing section:** audit it, don't overwrite it. Propose additions discovery found and flag globs that match no tracked file; keep every value the user wrote. A section under the old `## Shipping` heading is ignored by the unattended skills; offer to rename it to `## Unattended Shipping` and carry its lines over: `Peer reviewers` becomes the single `Peer reviewer` (ask which one when it lists several), `Exercise` moves into the run recipe under Commands, and lines the current format doesn't define (such as `Issue tracker`, `Publish`, `Extra passes`) are named to the user and dropped only on their yes.

**No CI** (no workflow or pipeline config): guard and land treat a PR without checks as passing. Say so in the summary's Agent Readiness table.

**CI that nothing enforces.** Guard and land ask whether CI passed; only a required check on the default branch stops a merge when they are wrong or weren't asked. Read both facts, and put what is missing in the summary's Agent Readiness table and next steps:

```bash
gh run list --branch <default> --limit 5 --json name,conclusion   # a name that is the file's path, failing: GitHub can't read the workflow, so no check runs
gh api "repos/{owner}/{repo}/branches/<default>" --jq .protection.required_status_checks.contexts
gh api "repos/{owner}/{repo}/rules/branches/<default>" --jq '[.[] | select(.type == "required_status_checks") | .parameters.required_status_checks[].context]'
```

With neither listing a check, name the jobs to require: those that run on every PR, since a job its `if:` skips counts as passed. Branch rules are the user's to change: give the step, never take it.

## Auto-merge

Never write an `Auto-merge` line, and leave an existing one as the user set it. In the summary's next steps, say it is a later opt-in: add `Auto-merge: low-risk` after agreeing with several of `forge-land`'s `merge-ready` verdicts on real PRs.
