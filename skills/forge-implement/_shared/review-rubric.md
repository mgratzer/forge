# Review Rubric

## Severity Levels

| Severity | Definition | Action | Examples |
|----------|-----------|--------|----------|
| **P0** | Production-breaking, data loss, security vulnerability | Must fix before merge | SQL/command/XSS injection, unhandled null on critical path, data corruption, auth bypass, secrets in code, SSRF, insecure deserialization |
| **P1** | Real foot guns: will cause bugs or confusion in practice | Should fix before merge | Race condition, missing error handling on external call, wrong enum value persisted, a module or sequence copied from one that exists, a constant, bound or rule restated elsewhere with nothing holding the copies together |
| **P2** | Real improvements: non-urgent but worth doing | Usually fix now; create issue only if truly out of scope or materially larger | A few duplicated lines, a field or export nothing reads, a test seam, a Change outline view the diff contradicts, missing test for error branch, unclear naming that hides intent |
| **P3** | Marginal value: technically imperfect but harmless | Skip: do not flag | Minor naming preference, slightly verbose code, hypothetical future concern |

## Unattended Triage

With no one to ask, apply the Action column as written: fix every in-scope P0–P2 finding now, defer a P1 or P2 that is truly out of scope or materially larger to an Issue, and drop P3.

## What NOT to Flag

- **Naming preferences**: unless the name is actively misleading
- **Style-only diffs**: formatting, import order, whitespace (leave to linters)
- **Hypothetical edge cases**: "what if this list has a million items" without evidence it will
- **Speculative scaling concerns**: premature optimization suggestions
- **Alternative implementations**: "you could also do this with X" when the current approach works, unless X already exists in this codebase and the diff restates it
- **Missing tests for trivial code**: getters, simple mappings, framework boilerplate
- **TODOs for unrelated improvements**: stay within the PR's scope
- **Tiny follow-up issues**: prefer fixing small in-scope problems in the current PR instead of creating issue-tracker friction

## Proof

A finding is a claim until it is reproduced. Reproduce each one before reporting it, and report the proof with it, so whoever acts on it can check it without redoing the review:

| The finding says | Proof |
|------------------|-------|
| The code misbehaves (a bug, a security hole, a regression) | The command, test or script you ran, what it printed, and what the acceptance criterion, a project convention or the surrounding code requires instead. Where the code can't or must not be run: a trace, as the concrete input or state, the `file:line` steps that carry it to the wrong result, and the result required instead |
| Something already exists, is restated, or is never called or read | The search you ran and what it returned: the sibling's `file:line`, or no caller |
| Something is missing or stale (a test, a doc, an acceptance criterion) | What should cover it, quoted, and the search or run that shows nothing does |

A reproduction leaves the working tree as it found it. A scratch test or script may sit in the tree while it runs, where the project's runner needs it there, and is removed after: `git status --porcelain` reads the same before and after the review. When the attempt shows the code is right, there is no finding. A P0 or P1 you could not reproduce is still reported, with `Unproven: <what would settle it>` in place of the proof; a P2 without proof is dropped.

## Acting on a Finding

A proof is checked before it is acted on, and again after. A skill with its own refutation pass has done the first check.

- **Before triage**, rerun each proof yourself: its command or its search, or its trace followed step by step. When it shows the code doing what is required, the finding is refuted: drop it, whatever its severity. When it settles nothing (the command can't run here, the output is unclear), drop a P2 and mark a P0 or P1 `Unproven`.
- **After a fix**, rerun the same command or search and report what it shows now. A fix whose proof still fails is not a fix. Where the project tests that area, the reproduction becomes the regression test.

## Calibration

A short review with few findings is the **right** answer for a well-written PR: do not manufacture findings.

Before flagging, ask: **"Will this actually cause a real problem?"** If the answer is "probably not" or "only in theory," skip it.
