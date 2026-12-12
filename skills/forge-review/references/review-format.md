# Review Format

What `forge-review` posts, and how. The reader is the author's agent: it acts on each finding without asking, so a finding says what happens and where, not what to consider.

## The Review Marker

Everything the reviewer posts ends with the line `<!-- forge-review -->`: the review body, each finding, each reply. It is how `pr-state.sh` tells a peer review from the author's own comments when both come from one GitHub account, and how a later run finds its earlier findings. Never end a comment with `<!-- forge -->`: that marker says the author's agent answered.

## A Finding

One finding per comment, on the shortest range of lines that shows it:

````markdown
**[P1] <imperative title, at most 80 characters>**

<One paragraph: the input or state that triggers it, what happens then, and the proof: the `file:line` steps that carry it there, or the search and what it returned.>

```suggestion
<the replacement lines, only when they are the whole fix and at most 10 lines>
```

<!-- forge-review -->
````

No praise, no "consider", no second finding in the same comment. A finding from a project rule quotes the rule and names its file. An unverifiable finding ends its paragraph with `Not checked: <what would settle it>`.

## The Review Body

```markdown
**Forge review** of `<short SHA>`: <n> findings (<x> P0, <y> P1, <z> P2)
<or: **Forge review** of `<short SHA>`: no findings>

Earlier findings: <a> addressed, <b> not addressed, <c> left open   (re-review only)

Could not reopen: <url of each thread>   (only when GitHub refused, see An Earlier Finding)

**Not on a diff line**   (only when there are any)
- **[P2] <title>**: <the finding's paragraph>

Refuted inline: this runtime has no sub-agents, so one session checked its own findings.   (only then)
Reviewed by <tool and model, when the runtime names them; omit otherwise>

<!-- forge-review -->
```

## Posting

Write the review as a JSON file outside the working tree and send it in one call, so every finding arrives together and the author's agent sees one review:

```json
{
  "commit_id": "<SHA>",
  "event": "COMMENT",
  "body": "<the review body>",
  "comments": [
    {"path": "src/notes.js", "line": 42, "side": "RIGHT", "body": "<a finding>"},
    {"path": "src/store.js", "start_line": 10, "start_side": "RIGHT", "line": 14, "side": "RIGHT", "body": "<a finding on lines 10 to 14>"}
  ]
}
```

```bash
gh api "repos/{owner}/{repo}/pulls/$PR/reviews" --input "$REVIEW_FILE" --jq .html_url
```

- `event` is always `COMMENT`: the reviewer never approves or requests changes, and GitHub refuses both on a PR from the same account.
- `line` is the line's number in the file at `$SHA`, and it must lie inside a hunk of `git diff "origin/$BASE...$SHA"` (an added or a context line). A finding about something missing goes on the nearest changed line it concerns.
- `HTTP 422` means GitHub could not place a comment, and the whole review was refused. Move each finding whose line you cannot find in a hunk into the body under **Not on a diff line**, and send it once more. Refused again, stop and report GitHub's message: something else is in the way, such as a review the same account started on the PR and never submitted.

## An Earlier Finding

A `Not addressed` reply reopens its thread, since a resolved thread is not open feedback for the author's agent. One mutation does both, with the reply on stdin and `<THREAD_ID>` the finding's `id` from `prior-review`:

```bash
gh api graphql -f threadId="<THREAD_ID>" -F body=@- -f query='
mutation($threadId: ID!, $body: String!) {
  addPullRequestReviewThreadReply(input: {pullRequestReviewThreadId: $threadId, body: $body}) {
    comment { id }
  }
  unresolveReviewThread(input: {threadId: $threadId}) {
    thread { isResolved }
  }
}' <<'REPLY_EOF'
Not addressed: <what the code still does, as file:line>

<!-- forge-review -->
REPLY_EOF
```

An account without write access may post the reply and be refused the reopen. The reply stands; name the thread in the review body under `Could not reopen`, where the author's agent reads it, posting a review for that alone when the run would otherwise post none.

## A Report

The same findings in the same words, for a run that posts nothing. No markers: they mean something only on GitHub.

````markdown
# Forge review of `<short SHA>`: <n> findings (<x> P0, <y> P1, <z> P2)

<PR #<number>: <title> | branch <name> against <base>>
Not posted: <--report | no PR for this branch | GitHub's message>

## <path>

### [P1] <title> (line <n> | lines <a> to <b>)

<the finding's paragraph, and its suggestion block when it has one>
````

With no findings, the heading says `no findings` and the report ends after the `Not posted` line. A report satisfies no wait of the author's guard and opens no thread: whoever started the run hands it to the author's agent.
