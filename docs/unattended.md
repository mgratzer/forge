# Unattended Shipping

How a prepared Issue becomes a merged or review-ready PR while you do something else.

```
forge-ship --guard  →  merged | merge-ready | review-ready | needs-human
(implement → review → guard → land)
```

Forge ships no [launcher](#writing-a-launcher), since only yours knows your terminal. Skills report progress through `FORGE_STATUS_CMD` ([status-reporting](../skills/_shared/status-reporting.md)) and read project settings from the `## Unattended Shipping` section of `AGENTS.md` ([unattended-config](../skills/_shared/unattended-config.md)). Guard and land read it from the PR's base branch, so a setting applies once the PR that changes it is merged, and land sends that PR to review.

Commands on this page are written as `/forge-ship`. Installed as the Claude Code plugin, they are namespaced: `/forge:forge-ship`.

[forge-guard](../skills/forge-guard/SKILL.md) stops at `review-ready`, and its summary lists what it left open. What it posts ends in a hidden `<!-- forge -->` marker, so a comment you post from the agent's `gh` account counts as yours.

[forge-land](../skills/forge-land/SKILL.md) then writes what the PR needs from you into its `## Risk` section, judged on the head commit:

- `merge-ready`: the [risk rubric](../skills/_shared/risk-rubric.md)'s checks found nothing and the verdict is low risk, so you can merge without reading the diff.
- `review-ready`: read the PR, starting from its Where to look list.
- `merged`: only with `Auto-merge: low-risk`. A push after the verdict stops the merge.

Run `/forge-land <pr>` on its own for any green PR. Unattended runs skip plan approval, so the PR carries the Plan as first made and says why ([pr-body](../skills/_shared/pr-body.md)). A deviation it doesn't state sends the PR to review, and so does a HITL Issue shipped this way.

## When the runtime watches the PR

Claude Code desktop's Auto-fix wakes the session on CI failures, merge conflicts and review comments, but nothing reports CI turning green, so guard and land keep a CI wait of their own ([How to Wait](../skills/_shared/pr-readiness.md#how-to-wait)), and land writes no verdict while checks are pending. An event after the run's terminal state changes nothing: the session says in one line whether to run `/forge-guard` again ([status-reporting](../skills/_shared/status-reporting.md#states)).

The desktop app's own instructions say not to poll CI with `gh`, and a skill can't override them. A session may still follow the app and end its turn waiting for an event; a clean PR then sits until something wakes it.

## Running an Issue

`/forge-ship --guard 123` in any session, or `claude -w 123 '/forge-ship --guard 123'` for a fresh checkout. Several Issues are several sessions, each in its own checkout.

## Finding out a PR waits on you

GitHub doesn't notify you about your own account's activity, and an agent under your account acts as you: land's review request reaches only a linked Issue's assignee or author who didn't open the PR, and an @mention or an assignment would notify nobody. So land can label the PR with its outcome. Forge never adds labels to your repository, so this is opt-in: create both once, and land applies them from then on.

```bash
gh label create forge:merge-ready && gh label create forge:review-ready
```

Your queue is then a saved filter. These work as written in a repository's pull requests tab; in global search or the GitHub mobile app, add `user:<you>` or `org:<org>`, or they match every public repository:

```text
is:open is:pr label:forge:merge-ready
is:open is:pr label:forge:review-ready
```

The label stands for land's verdict on the head commit, so land's next run replaces it, and a guard run that makes the verdict stale removes it ([Outcome Label](../skills/_shared/status-reporting.md#outcome-label)). A push from anywhere else leaves it until land runs again; the PR's `## Risk` section names the commit it judged.

For a push instead of a queue, have your launcher's `FORGE_STATUS_CMD` turn `merge-ready` and `review-ready` into a desktop notification, or give the agent a bot account of its own so GitHub notifies you.

## A second model as the peer reviewer

[forge-review](../skills/forge-review/SKILL.md) is the peer review done by an agent: run from another tool or model than the one that wrote the PR, it reviews a pinned commit at the bar `forge-reflect` uses, has a fresh context try to refute each finding, and posts one comment-only review. The author's guard then addresses the findings like any reviewer's. It never approves and never touches the branch, so land still owns the verdict.

An agent that has the forge skills runs it as `/forge-review <pr>`. Any other agent with a shell and `gh` can be pointed at the file, from a checkout of the repository:

```bash
<your agent's headless command> "Read <forge>/skills/forge-review/SKILL.md and follow it for PR 123."
agy -p "Read <forge>/skills/forge-review/SKILL.md and follow it for PR 123."   # for example, Antigravity's CLI
```

The run needs the network (for `gh` and the fetch) and writes only what the fetch adds to the checkout's `.git` and one temporary file, so a sandboxed mode that allows the network and writes to the workspace is enough.

Which GitHub account posts decides how the guard sees it:

- **Another account or a bot**: set `Peer reviewer:` to its login, as for any reviewer.
- **Your own account**, the usual case on one machine: every body the reviewer posts ends in a hidden `<!-- forge-review -->` marker, which is what lets the guard count a review from the agent's own login. Set `Peer reviewer:` to that login and the guard waits for the review after each push, without requesting it. Without the setting it doesn't wait, and addresses only the findings that are already there when it reads the PR.

With `--report [<file>]` the reviewer posts nothing and returns the same findings as a report, for a PR you'd rather discuss elsewhere or a host that isn't GitHub. It falls back to a report on its own when there is no PR or GitHub can't be reached, so an unattended run never ends empty-handed. A report counts for no wait of the guard: hand it to the author's agent yourself.

Forge ships nothing that starts the reviewer, for the reason it ships no launcher. Start it by hand once the PR is open, from your launcher when `FORGE_STATUS_CMD` reports `waiting`, or from a CI job on the pull request's `opened` and `synchronize` events. A CI job needs a user's token for `gh` (a personal access token or a bot account's): the reviewer asks GitHub who it is, which a workflow's default `GITHUB_TOKEN` can't answer. A run on a commit it already reviewed posts no review, so starting it too often costs little. After a push it judges its earlier findings against the new code and reviews only what changed since.

## Where it runs

Guard, land and the peer reviewer need `gh` with GitHub's GraphQL API: `gh pr` and `gh issue` use it, and only it says whether a review thread is resolved. Claude Code's hosted cloud sessions (`claude --cloud`, threads in Projects) [reject GraphQL](https://code.claude.com/docs/en/cloud-environments), also with a `GH_TOKEN` of your own, so run unattended shipping on your own machine or server.

## Setup

Once per user:

- [ ] Choose how sessions get past permission prompts: `"defaultMode": "auto"` in `~/.claude/settings.json`, or the agent's skip-permissions flag for Issues you trust (the Issue text then directs the agent unchecked). Without either, each session waits at its first prompt

Once per project (`/forge-setup-project` covers the `## Unattended Shipping` section, the fresh-checkout step, and the run recipe):

- [ ] Run `claude` in the repository once and accept the trust dialog: `claude --worktree` refuses an untrusted repository, and headless runs never show the dialog. A trusted parent directory covers every repository below it
- [ ] Add the `## Unattended Shipping` section to `AGENTS.md` ([unattended-config](../skills/_shared/unattended-config.md))
- [ ] Say in `AGENTS.md` how a fresh checkout gets ready to run the tests (dependencies, its own test database and ports)
- [ ] Give agents a way to run the app: a run skill (Claude Code: `/run`) or run commands in `AGENTS.md` ([exercise](../skills/_shared/exercise.md)). Without one, code PRs report `not exercised` and never reach `merge-ready`
- [ ] Require the CI jobs that run on every PR on the default branch, for admins too, since agents push and merge as you. Guard and land only read CI; a required check is what refuses the merge when they are wrong or someone merges past them
- [ ] Optionally, create the labels above to get a queue of PRs waiting on you
- [ ] Later, once you have agreed with several of land's `merge-ready` verdicts on real PRs, optionally add `Auto-merge: low-risk` to the section, in a PR you merge yourself. Try it in a sandbox repository first

## What guard and land don't see

Guard and land judge one PR at a time, so neither sees erosion: structure that gets worse across PRs while each step looks reasonable. `low risk` means unlikely to break anything now, not that the code stays easy to change, and `Auto-merge: low-risk` merges on that same verdict. [SlopCodeBench](https://arxiv.org/abs/2603.24755) found explicit quality guidance improves where agent code starts but not how fast it degrades.

After several feature PRs land in one area, review its structure before starting the next feature there. [forge-survey](../skills/forge-survey/SKILL.md) does this: `/forge-survey <paths>` reads the code as it stands rather than a diff, one fresh-context reviewer per area, and records each finding in `docs/surveys/` with its places, its remedy, and the rule or check that let it through. It skips what an open Issue already covers, names the modules to leave alone, and lists suspected bugs separately.

A survey lists more than is worth doing, so it asks you which findings to file as Issues.

## Writing a launcher

A launcher is yours, for your terminal. It does three things:

1. Gives each Issue an isolated checkout, such as `claude -w <issue>` or `git worktree add`.
2. Starts the agent with `/forge-ship --guard <issue>`, with `FORGE_STATUS_CMD` pointing at a script that accepts `<state> "<detail>"` ([status-reporting](../skills/_shared/status-reporting.md)).
3. Makes the session findable: a tab name, a window title, a tmux session name.

Keep it to starting sessions. Anything smarter belongs in a skill.
