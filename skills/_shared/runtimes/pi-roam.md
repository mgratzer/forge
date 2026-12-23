# Pi Roam

What the waits in [How to Wait](../pr-readiness.md#how-to-wait) look like on Pi Roam. The rules there hold unchanged; this only names what the runtime does.

- **Background waits.** A subagent runs the wait: report the stage from your own shell call first (`"$FORGE_STATUS_CMD" waiting "CI"` or its `echo` fallback), then start one with `pi__subagents__tools__spawn`, without `wait`, its task the exact wait command (by absolute path, with the `--until` a timed-out call printed) and to answer with its stdout. End the turn saying what it waits for: the subagent's answer arrives as its report and wakes the session. Stop it with `pi__subagents__tools__stop` when a push or a terminal state ends the wait.
- **Blocking waits.** Without subagent tools, run the wait in the foreground: `bash` has no timeout unless the call gives one, so give none.
- **No watcher.** Nothing wakes the session on CI failures, conflicts or review comments: only a wait carries the run on.
