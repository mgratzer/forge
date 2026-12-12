---
name: forge-reflect
description: Self-review current changes (a PR, branch diff, or uncommitted work) with a fresh-context review and asks the user to fix or defer each finding (no unattended mode). Use when the user or an orchestrating agent asks for forge-reflect or a forge self-review before committing, pushing, or requesting peer review.
---

# Reflect on Changes

Self-review current changes before committing, pushing, or requesting peer review.

## Input

No primary argument required: automatically detects what to review. Optional: `-- <additional context>` for review focus guidance.

## Process

### Step 1: Identify Changes

Detect the review scope by checking, in order:

**1. PR for current branch:**
```bash
gh pr view --json number,title,url 2>/dev/null
```
If a PR exists, note its number and URL for the report.

**2. Branch diff vs default branch:**
```bash
DEFAULT_BRANCH=$(git symbolic-ref refs/remotes/origin/HEAD 2>/dev/null | sed 's@^refs/remotes/origin/@@')
CURRENT_BRANCH=$(git branch --show-current)
```
If on a branch different from default with commits ahead, use `$DEFAULT_BRANCH...HEAD`.

**3. Uncommitted changes (staged + unstaged):**
```bash
git diff --name-only          # unstaged
git diff --name-only --cached # staged
```
If there are uncommitted changes, review those.

**Use the first scope that has changes.** If nothing to review, tell the user.

Collect the full diff and changed file list for the detected scope:

```bash
# PR or branch diff
git fetch origin
DEFAULT_BRANCH=$(git symbolic-ref refs/remotes/origin/HEAD | sed 's@^refs/remotes/origin/@@')
git diff origin/$DEFAULT_BRANCH...HEAD
git diff --name-only origin/$DEFAULT_BRANCH...HEAD

# Uncommitted changes (staged + unstaged combined)
git diff HEAD
git diff --name-only HEAD
```

### Step 2: Review Changes (delegate)

Follow the [review-delegation](_shared/review-delegation.md) process: it picks the review shape and aggregates the findings.

**Inputs provided to sub-agent:** what review-delegation's *Inputs Required* lists.
**Expected output:** Deduplicated findings grouped by file with severity tags (P0/P1/P2), each with its proof.

### Step 3: Run Quality Gates

Run the project's lint, format, type check, and test commands (and coverage where configured). Fix issues and commit fixes.

### Step 4: Triage Findings

First rerun each finding's proof, per [Acting on a Finding](_shared/review-rubric.md#acting-on-a-finding). Then present each Finding that is left to the user via AskUserQuestion with its proof and your recommendation, and let them decide whether to **fix now** or **defer**. Bias toward fix now:
- **Fix now**: default for in-scope findings and small follow-up work (e.g., missing tests, stale docs, duplicated lines, modest refactors that fit the current change)
- **Defer**: only when the Finding is truly out of scope, materially expands the PR, or needs separate design/review (e.g., a cross-cutting refactor, a new feature, a separate migration strategy)

Then:
- **Fix now:** apply the fix, rerun the finding's proof, and commit once it no longer shows the failure
- **Deferred items:** create an Issue in the project's Issue tracker (see [issue-operations](_shared/issue-operations.md)) with context and proposed solution

### Step 5: Report

Report the findings (Step 2), quality gate results (Step 3), and triage outcomes (Step 4) in the summary format below.

## Output Format

```text
## Reflection Summary

**Scope:** <PR #N | branch <name> vs <default> | uncommitted changes>

### Findings
#### <file>
- [P0/P1/P2] <finding>
  Proof: <how it was reproduced and what that showed> (or `Unproven: <what would settle it>`)

### Finding Triage
- Fixed: <what was addressed>, proof rerun: <what it shows now>
- Dropped: <finding>, proof rerun: <what it showed instead> (omit when none)
- Deferred #<num>: <title>
- (or: None identified)

### Quality Gates
- Lint: ✓/✗
- Format: ✓/✗
- Types: ✓/✗
- Tests: ✓/✗
```

## Related Skills

**Peer review:** `forge-review`, run from another tool or model, reviews the open PR at the same bar and posts its findings there.
**After review:** Use `forge-address-pr-feedback` to address reviewer feedback.

## Example Usage

```
/forge-reflect
/forge-reflect -- pay extra attention to migration safety and missing regression tests
```
