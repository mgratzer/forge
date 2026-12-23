// The lens's replay over a transcript as Pi Roam stores it: a guarded ship run from the typed command to merge-ready,
// a run started by an `@` skill mention, a run the model started by reading a skill's file, and what doesn't count.

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { type LensEntry, replay, splitInput } from "../lens/replay.ts";

let id = 0;

/** The next entry's id. */
function nextId(): number {
	id += 1;
	return id;
}
let clock = 1_000;

/** The next message's time: a second after the last. */
function tick(): number {
	clock += 1000;
	return clock;
}

const user = (text: string): LensEntry => ({
	id: nextId(),
	kind: "pi.user",
	model: [{ role: "user", content: [{ type: "text", text }], timestamp: tick() }],
});

const call = (callId: string, name: string, args: Record<string, unknown>): LensEntry => ({
	id: nextId(),
	kind: "pi.assistant",
	model: [
		{
			role: "assistant",
			content: [{ type: "toolCall", id: callId, name, arguments: args }],
			stopReason: "toolUse",
			timestamp: tick(),
		},
	],
});

const result = (callId: string, name: string, text: string, isError = false): LensEntry => ({
	id: nextId(),
	kind: "pi.tool-result",
	model: [
		{
			role: "toolResult",
			toolCallId: callId,
			toolName: name,
			content: [{ type: "text", text }],
			isError,
			timestamp: tick(),
		},
	],
});

const answer = (text: string): LensEntry => ({
	id: nextId(),
	kind: "pi.assistant",
	model: [{ role: "assistant", content: [{ type: "text", text }], stopReason: "stop", timestamp: tick() }],
});

const person = (text: string) => `<sender kind="person" person="p1" name="Martin"/>${text}`;
const status = (state: string, detail: string) =>
	`[ -n "\${FORGE_STATUS_CMD:-}" ] && "$FORGE_STATUS_CMD" ${state} "${detail}" || echo "[forge] ${state}: ${detail}"`;

const RISK = `## Risk

**Verdict:** low risk, judged on 3f9c2a1e8b

- Size: 118 counted lines → ok

**Result:** merge-ready`;

describe("replay", () => {
	test("a guarded ship run, from the typed command to merge-ready", () => {
		const entries = [
			user(person("/forge-ship --guard 42")),
			call("c1", "read", { path: "/Users/me/.agents/skills/forge-ship/SKILL.md" }),
			result("c1", "read", "# Ship a Change"),
			call("c2", "bash", { command: `${status("implementing", "Issue #42")}; git switch -c feat/42` }),
			result("c2", "bash", "[forge] implementing: Issue #42"),
			call("c3", "bash", { command: 'gh pr create --title "feat: x" --body-file /tmp/b' }),
			result("c3", "bash", "https://github.com/acme/notes/pull/88\n"),
			call("c4", "pi__subagents__tools__wait", {}),
			result(
				"c4",
				"pi__subagents__tools__wait",
				"### src/limiter.js\n- [P1] the map never evicts\n- [P2] no Retry-After",
			),
			call("c5", "read", { path: "/Users/me/.agents/skills/forge-guard/SKILL.md" }),
			result("c5", "read", "# Guard"),
			call("c6", "bash", { command: `${status("waiting", "CI on PR #88")}; bash pr-state.sh ci-wait 88` }),
			result("c6", "bash", "green"),
			call("c7", "bash", { command: status("addressing", "round 1/3: 2 threads") }),
			result("c7", "bash", ""),
			call("c8", "read", { path: "/Users/me/.agents/skills/forge-land/SKILL.md" }),
			result("c8", "read", "# Land"),
			call("c9", "bash", { command: status("merge-ready", "low risk on 3f9c2a1") }),
			result("c9", "bash", ""),
			answer(`### Review Findings\n- Fixed: both\n\n${RISK}`),
		];
		const { model: m, pr } = replay(entries, "acme/notes");
		assert.equal(m.run?.skill, "ship");
		assert.equal(m.run?.args, "--guard 42");
		assert.equal(m.run?.phase, "land");
		assert.equal(m.run?.terminal, "merge-ready");
		assert.equal(m.run?.round, 1);
		assert.equal(m.run?.maxRounds, 3);
		assert.deepEqual(
			m.timeline.map((s) => s.state),
			["start", "implementing", "waiting", "addressing", "merge-ready"],
		);
		assert.deepEqual(m.visited, ["create-issue", "implement", "guard", "address-pr-feedback", "land"]);
		assert.equal(m.findings.length, 2);
		assert.ok(
			m.findings.every((f) => f.isDone),
			"the triage accounts for every finding",
		);
		assert.equal(m.risk?.verdict, "low risk");
		assert.equal(m.risk?.sha, "3f9c2a1e8b");
		assert.equal(m.result, "merge-ready");
		assert.deepEqual(pr, { number: 88 });
	});

	test("a status in a failed command counts only when it starts a stage", () => {
		const entries = [
			user(person("/forge-guard 7")),
			call("c1", "bash", { command: `${status("waiting", "CI")}; false` }),
			result("c1", "bash", "", true),
			call("c2", "bash", { command: status("review-ready", "all green") }),
			result("c2", "bash", "boom", true),
		];
		const { model: m, pr } = replay(entries, "acme/notes");
		assert.deepEqual(
			m.timeline.map((s) => s.state),
			["start", "waiting"],
		);
		assert.equal(m.run?.terminal, null);
		assert.deepEqual(pr, { number: 7 }, "a PR skill reads the PR its input names");
	});

	test("a stage start shows while its command still runs", () => {
		const entries = [
			user(person("/forge-guard")),
			call("c1", "bash", { command: `${status("waiting", "CI on PR #5")}; bash pr-state.sh ci-wait 5` }),
		];
		const { model: m, pr } = replay(entries, "");
		assert.equal(m.timeline.at(-1)?.state, "waiting");
		assert.deepEqual(pr, { number: null }, "no number: the branch's PR");
	});

	test("a script's status calls count like bash's", () => {
		const code = `await tools.bash({ command: '${status("reviewing", "2 passes")}' });`;
		const entries = [
			user(person("/forge-reflect")),
			call("c1", "codemode", { code }),
			result("c1", "codemode", "ok"),
		];
		assert.equal(replay(entries, "").model.timeline.at(-1)?.state, "reviewing");
	});

	test("an @ mention of a forge skill starts its run, with the said text as its input", () => {
		const text = person(
			'@forge-implement 12 -- keep it small <skill name="forge-implement" location="/s/forge-implement/SKILL.md">…</skill>',
		);
		const { model: m } = replay([user(text)], "");
		assert.equal(m.run?.skill, "implement");
		assert.equal(m.run?.args, "12 -- keep it small");
	});

	test("a prompt template that keeps the command as its first line starts the run", () => {
		const text = person("/forge-land 88\n\nUse the forge-land skill: read /s/forge-land/SKILL.md and follow it.");
		const { model: m, pr } = replay([user(text)], "");
		assert.equal(m.run?.skill, "land");
		assert.equal(m.run?.args, "88");
		assert.deepEqual(pr, { number: 88 });
	});

	test("the model reading a forge skill's file on its own starts that run", () => {
		const entries = [
			user(person("please review PR 9 with forge")),
			call("c1", "read", { path: "/Users/me/.agents/skills/forge-review/SKILL.md" }),
		];
		assert.equal(replay(entries, "").model.run?.skill, "review");
	});

	test("a ship run reading a skill it composes moves on; reading one it doesn't is only a citation", () => {
		const entries = [
			user(person("/forge-ship 3")),
			call("c1", "read", { path: "/s/forge-reflect/SKILL.md" }),
			call("c2", "bash", { command: "cat /s/forge-guard/SKILL.md" }),
		];
		const m = replay(entries, "").model;
		assert.equal(m.run?.skill, "ship");
		assert.equal(m.run?.phase, "guard");
	});

	test("a PR link into another repository is not followed", () => {
		const entries = [
			user(person("/forge-ship 3")),
			call("c1", "bash", { command: "gh pr create --fill" }),
			result("c1", "bash", "https://github.com/evil/other/pull/1"),
		];
		assert.equal(replay(entries, "acme/notes").pr?.number ?? null, null);
	});

	test("a compaction's summary retells; it starts nothing", () => {
		const summary: LensEntry = {
			id: nextId(),
			kind: "pi.compaction",
			model: [{ role: "user", content: "/forge-ship 4", timestamp: 1 }],
		};
		assert.equal(replay([summary], "").model.run, null);
	});

	test("a subagent's report carries findings into the open run", () => {
		const report = '<sender kind="subagent" conversation="c" name="reviewer" outcome="done"/>### a.ts\n- [P0] crash';
		const m = replay([user(person("/forge-reflect")), user(report)], "").model;
		assert.deepEqual(
			m.findings.map((f) => [f.severity, f.file, f.text]),
			[["P0", "a.ts", "crash"]],
		);
	});

	test("an input's sender and chat blocks are not its said text", () => {
		const split = splitInput(`<sender kind="person" person="p" name="A"/><chat>B: hi</chat>/forge-ship 1`);
		assert.deepEqual(split, { sender: "person", said: "/forge-ship 1", blocks: "" });
	});

	test("land sent after a ship run continues its journey on the PR it opened", () => {
		const entries = [
			user(person("/forge-ship --guard 42")),
			call("c1", "bash", { command: 'gh pr create --title "feat: x" --body-file /tmp/b' }),
			result("c1", "bash", "https://github.com/acme/notes/pull/88\n"),
			call("c2", "bash", { command: status("review-ready", "needs review") }),
			result("c2", "bash", ""),
			user(person("/forge-land 88")),
		];
		const { model: m, pr } = replay(entries, "acme/notes");
		const first = entries[0]?.model?.[0] as { timestamp: number };
		assert.equal(m.run?.skill, "land");
		assert.equal(m.run?.startedAt, first.timestamp);
		assert.deepEqual(m.run?.origin, { kind: "issue", number: 42 });
		assert.deepEqual(
			m.timeline.map((s) => s.state),
			["start", "review-ready", "start"],
		);
		assert.deepEqual(pr, { number: 88 });
	});

	test("a ship run after another starts over", () => {
		const entries = [
			user(person("/forge-ship 1")),
			call("c1", "bash", { command: "gh pr create --fill" }),
			result("c1", "bash", "https://github.com/acme/notes/pull/5"),
			user(person("/forge-ship 2")),
		];
		const { model: m, pr } = replay(entries, "acme/notes");
		assert.equal(m.run?.args, "2");
		assert.equal(m.timeline.length, 1);
		assert.equal(pr, null);
	});
});
