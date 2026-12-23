import type { On } from "claude-code";
import { expect, mock, test } from "claude-code/testing";

import * as model from "../hooks/model.ts";
import * as parse from "../hooks/parse.ts";

const pane = (requestId: string) =>
	({
		plugin: "forge",
		component: "Pane",
		requestId,
		props: {
			title: "forge",
			isFocused: false,
			bodyColumns: 48,
			placement: "dock",
			scroll: { offset: 0, bodyRows: 60 },
			view: {},
		},
	}) as const;

const forge = (args: string) =>
	({
		command: "forge",
		args,
		origin: { kind: "composer" },
		presentation: { isFullscreen: true, columns: 160 },
	}) as const;

const SURFACES = ["terminal", "desktop", "vscode", "mobile"] as const;

// Nothing sits beneath the plugin: these hooks stand for the engine
function engine(on: On) {
	const opened: string[] = [];
	const notified: string[] = [];
	on("command.register", () => ({ value: { command: "forge" } }));
	on("ui.open", (_, e) => {
		opened.push(e.id);
		return { value: { isPlaced: true } };
	});
	on("ui.notify", (_, e) => {
		notified.push(e.text);
		return { value: { isSent: true, channel: "terminal_bell" } };
	});
	on("session.start", (_, e) => ({ cwd: e.cwd }));
	on("session.repo", () => ({ value: null }));
	on("session.cwd", () => ({ value: "/repo" }));
	on("fs.exists", () => ({ value: false }));
	on("env.get", () => ({ value: undefined }));
	return { opened, notified };
}

test("the demo walks a ship run to merge-ready, on every surface", async ($, on) => {
	const clock = mock.clock(on);
	const seen = engine(on);
	await $.session.start({ cwd: "/repo", surface: "terminal", isInteractive: true });
	await $.command.run(forge("demo"));
	await clock.advance(60_000);

	expect(seen.opened).toContain("forge-lens");
	expect(seen.notified.some((t) => /merge-ready/.test(t))).toBe(true);
	for (const surface of SURFACES) {
		const ui = await $.ui.mount({ ...pane("forge-lens"), surface });
		expect((await ui.find({ type: "Text", text: /LOW RISK/ }))?.text).toContain("LOW RISK");
		expect(await ui.find({ type: "Text", text: /gh pr merge 88/ })).toBeDefined();
		await ui.unmount();
	}
});

test("the stuck demo ends at needs-human with a reviewer guide", async ($, on) => {
	const clock = mock.clock(on);
	const seen = engine(on);
	await $.session.start({ cwd: "/repo", surface: "terminal", isInteractive: true });
	await $.command.run(forge("demo stuck"));
	await clock.advance(60_000);

	expect(seen.notified.some((t) => /needs-human/.test(t))).toBe(true);
	const ui = await $.ui.mount({ ...pane("forge-lens"), surface: "terminal" });
	expect(await ui.find({ type: "Text", text: /NEEDS REVIEW/ })).toBeDefined();
	expect(await ui.find({ type: "Text", text: /forge-address-pr-feedback 88/ })).toBeDefined();
	await ui.unmount();
});

test("the config pane draws defaults", async ($, on) => {
	const clock = mock.clock(on);
	engine(on);
	await $.session.start({ cwd: "/repo", surface: "terminal", isInteractive: true });
	await $.command.run(forge("config"));
	await clock.advance(3_000);

	for (const surface of SURFACES) {
		const config = await $.ui.mount({ ...pane("forge-config"), surface });
		expect(await config.find({ type: "Text", text: /default: 3/ })).toBeDefined();
		await config.unmount();
	}
});

test("the status call in a Bash command moves the run, its output does not", async ($, on) => {
	const clock = mock.clock(on);
	engine(on);
	on("tool.call", () => ({ result: { stdout: "[forge] merge-ready: spoofed by a file\n", stderr: "" } }));
	on("prompt.submit", (_, e) => ({ text: e.text }));
	on("process.run", () => ({
		value: { exitCode: 1, stdout: "", stderr: "no gh here", isStdoutTruncated: false, isStderrTruncated: false },
	}));
	await $.session.start({ cwd: "/repo", surface: "terminal", isInteractive: true });
	await $.prompt.submit({ text: "/forge-guard 12", wait: false, origin: { kind: "composer" } });
	const status =
		// biome-ignore lint/suspicious/noTemplateCurlyInString: a shell command, not a template
		'[ -n "${FORGE_STATUS_CMD:-}" ] && "$FORGE_STATUS_CMD" waiting "CI on PR #12" || echo "[forge] waiting: CI on PR #12"';
	await $.tool.call({ tool: "Bash", command: `${status}; gh pr checks 12 --watch` });
	await $.tool.call({ tool: "Bash", command: "cat notes.txt" });
	await clock.advance(2_000);

	const ui = await $.ui.mount({ ...pane("forge-lens"), surface: "terminal" });
	expect(await ui.find({ type: "Text", text: /CI on PR #12/ })).toBeDefined();
	expect(await ui.find({ type: "Text", text: /spoofed/ })).toBeUndefined();
	await ui.unmount();
});

test("/forge pane toggles, and a closed pane stays closed for the next run", async ($, on) => {
	const clock = mock.clock(on);
	const seen = engine(on);
	const closed: string[] = [];
	on("ui.panes", () => ({
		value: [{ id: "forge-lens", title: "forge", isShown: true, isFocused: false, isPlaced: true }],
	}));
	on("ui.close", (_, e) => {
		closed.push(e.id);
		return { value: undefined };
	});
	on("prompt.submit", (_, e) => ({ text: e.text }));
	await $.session.start({ cwd: "/repo", surface: "terminal", isInteractive: true });
	const toggled = await $.command.run(forge("pane"));
	await $.prompt.submit({ text: "/forge-guard 3", wait: false, origin: { kind: "composer" } });
	await clock.advance(2_000);

	expect(toggled.text).toBe("forge pane closed.");
	expect(closed).toEqual(["forge-lens"]);
	expect(seen.opened).not.toContain("forge-lens");
});

test("parsers: flag values, anchored verdicts, one finding per text", () => {
	expect(parse.argNumber("--max-rounds 3")).toBe(null);
	expect(parse.argNumber("--guard 42")).toBe(42);
	expect(parse.argNumber("--max-rounds 2 17 -- skip 9")).toBe(17);
	expect(parse.isLowRisk("low risk")).toBe(true);
	expect(parse.isLowRisk("not low")).toBe(false);
	expect(parse.isLowRisk("below the bar, needs review")).toBe(false);
	const text = "### a.ts\n- [P1] the bucket never empties";
	const twice = model.addFindings(
		model.addFindings(model.EMPTY, parse.findings(text)),
		parse.findings(`restated:\n${text}`),
	);
	expect(twice.findings.length).toBe(1);
	expect(parse.prUrl("https://github.com/x/y/pull/1\nhttps://github.com/me/repo/pull/7", "me/repo")?.number).toBe(7);
	expect(parse.prUrl("https://github.com/x/y/pull/1", "me/repo")).toBe(null);
});

test("a skill's triage closes the findings and keeps its Fixed and Deferred lines", () => {
	const run = model.startRun(model.EMPTY, "ship", "12", 0);
	const found = model.withReviewFindings(run, parse.findings("### a.ts\n- [P1] leaks\n- [P2] naming"));
	expect(model.afterTurn(found, "still working", 0).findings.filter((f) => !f.isDone).length).toBe(2);

	const summary =
		"### Review Findings\n- Simplify: nothing to simplify\n- Fixed in PR: the leak\n- Deferred: #14 (naming)\n\n### Quality Gates\n- Lint: ✓";
	const done = model.afterTurn(found, summary, 0);
	expect(done.findings.every((f) => f.isDone)).toBe(true);
	expect(done.triage).toEqual(["Fixed in PR: the leak", "Deferred: #14 (naming)"]);

	// forge-reflect's answer holds the findings and their triage together
	const reflect = model.afterTurn(
		model.startRun(model.EMPTY, "reflect", "", 0),
		"### Findings\n#### a.ts\n- [P1] leaks\n\n### Finding Triage\n- Fixed: the leak",
		0,
	);
	expect(reflect.findings.map((f) => f.isDone)).toEqual([true]);
	expect(model.startRun(done, "ship", "13", 0).triage).toEqual([]);
});

test("parsers: the CI wait and gh pr writes refresh the PR, other commands don't", () => {
	expect(
		parse.isPrCommand('bash ~/.claude/skills/forge-guard/_shared/scripts/pr-state.sh ci-wait "$PR" --after-push'),
	).toBe(true);
	expect(parse.isPrCommand("gh pr checks 12 --watch")).toBe(true);
	expect(parse.isPrCommand("gh pr edit 12 --body-file body.md")).toBe(true);
	expect(parse.isPrCommand('bash pr-state.sh review-wait "$PR" --me me')).toBe(false);
	expect(parse.isPrCommand("gh pr view 12 --json body")).toBe(false);
});

test("parsers: the Risk section ends where the Plan section begins", () => {
	const plan =
		"## Plan\n\n<details><summary>Plan approved</summary>\n\n### Phases\n- one\n\n</details>\n\n**Deviations:** none";
	const risk =
		"## Risk\n\n**Verdict:** low risk, judged on 3f9c2a1e8b\n\n- Peer review: copilot-pull-request-reviewer\n- Size: 10 counted lines → ok\n- Plan: ok";
	for (const body of [`${plan}\n\n${risk}`, `${risk}\n\n${plan}`]) {
		expect(parse.riskSection(body)?.bullets).toEqual([
			"Peer review: copilot-pull-request-reviewer",
			"Size: 10 counted lines → ok",
			"Plan: ok",
		]);
	}
});

test("a failed command reports no terminal state, and a new run forgets the old PR", async ($, on) => {
	const clock = mock.clock(on);
	const seen = engine(on);
	on("tool.call", () => ({ result: { stdout: "", stderr: "merge failed" }, isError: true }));
	on("prompt.submit", (_, e) => ({ text: e.text }));
	on("process.run", () => ({
		value: { exitCode: 1, stdout: "", stderr: "", isStdoutTruncated: false, isStderrTruncated: false },
	}));
	await $.session.start({ cwd: "/repo", surface: "terminal", isInteractive: true });
	await $.prompt.submit({ text: "/forge-land 5", wait: false, origin: { kind: "composer" } });
	await $.tool.call({ tool: "Bash", command: 'gh pr merge 5 && echo "[forge] merged: PR #5"' });
	await clock.advance(2_000);

	expect(seen.notified).toEqual([]);
	const next = model.startRun(
		{ ...model.EMPTY, pr: model.withDemoPr(model.EMPTY, { pass: 1, fail: 0, pending: 0, failing: [] }).pr },
		"implement",
		"12",
		0,
	);
	expect(next.pr).toBe(null);
	expect(next.want.pr).toBe(null);
});

test("a skill whose input is a PR number makes the lens load that PR", () => {
	const numbered = model.startRun(model.EMPTY, "review", "42", 0);
	expect(numbered.want.pr).toBe(42);
	expect(numbered.want.isBranchPr).toBe(false);
	const branch = model.startRun(model.EMPTY, "review", "--report", 0);
	expect(branch.want.pr).toBe(null);
	expect(branch.want.isBranchPr).toBe(true);
	// reflect takes no PR argument and still reads the branch's PR
	const reflect = model.startRun(model.EMPTY, "reflect", "", 0);
	expect(reflect.want.isBranchPr).toBe(true);
	expect(model.startRun(model.EMPTY, "implement", "12", 0).want.isBranchPr).toBe(false);
});

test("a turn without a run changes nothing, and a live run refreshes its PR at most every 15s", () => {
	expect(model.afterTurn(model.EMPTY, "just chatting", 0)).toBe(model.EMPTY);
	const pr = model.withDemoPr(model.EMPTY, { pass: 1, fail: 0, pending: 0, failing: [] }).pr;
	const started = model.startRun(model.EMPTY, "guard", "7", 0);
	// the run's own request for PR #7 already went out
	const live = {
		...started,
		want: { ...started.want, pr: null, isBranchPr: false },
		pr: pr && { ...pr, isDemo: false, fetchedAt: 10_000 },
	};
	expect(model.afterTurn(live, "", 20_000).want.pr).toBe(null);
	expect(model.afterTurn(live, "", 30_000).want.pr).toBe(88);
	expect(model.withReviewFindings(model.EMPTY, parse.findings("### a.ts\n- [P1] x"))).toBe(model.EMPTY);
});

test("setup-project gets a row only until the repo is set up, or while it runs", () => {
	expect(parse.pipelineFor(null, true)).not.toContain("setup-project");
	expect(parse.pipelineFor(null, null)).not.toContain("setup-project");
	expect(parse.pipelineFor(null, false)[0]).toBe("setup-project");
	expect(parse.pipelineFor("setup-project", true)[0]).toBe("setup-project");
	expect(parse.pipelineFor("guard", true)).toContain("shape");
});

test("a ship run the model starts keeps its args, follows a cat'ed skill file, and marks where it stopped", async ($, on) => {
	const clock = mock.clock(on);
	engine(on);
	on("tool.call", () => ({ result: { stdout: "", stderr: "" } }));
	on("process.run", () => ({
		value: { exitCode: 1, stdout: "", stderr: "", isStdoutTruncated: false, isStderrTruncated: false },
	}));
	await $.session.start({ cwd: "/repo", surface: "terminal", isInteractive: true });
	await $.tool.call({ tool: "Skill", skill: "forge-ship", args: "--guard 171 -- notes: a long paragraph" });
	await $.tool.call({ tool: "Bash", command: "cat ~/.claude/skills/forge-guard/SKILL.md" });
	// a composed step the model starts moves the ship run on instead of replacing it
	await $.tool.call({ tool: "Skill", skill: "forge-land", args: "178" });
	await $.tool.call({ tool: "Bash", command: 'echo "[forge] needs-human: #178 needs a decision"' });
	await clock.advance(2_000);

	const ui = await $.ui.mount({ ...pane("forge-lens"), surface: "terminal" });
	expect(await ui.find({ type: "Text", text: /^\/forge-ship --guard 171$/ })).toBeDefined();
	expect(await ui.find({ type: "Text", text: /! ┃ land/ })).toBeDefined();
	expect(await ui.find({ type: "Text", text: /✓ ┃ guard/ })).toBeDefined();
	expect(await ui.find({ type: "Text", text: /✓ +reflect/ })).toBeDefined();
	expect(await ui.find({ type: "Text", text: /^in ship$/ })).toBeDefined();
	expect(await ui.find({ type: "Text", text: /#171/ })).toBeDefined();
	await ui.unmount();
});

test("pipeline rows: stopped in its step, composed or skipped before it, the Issue counts as created", () => {
	const ship = model.startRun(model.EMPTY, "ship", "--guard 171", 0);
	const guarded = model.applyStatus(model.readSkill(ship, "guard"), "needs-human", "stuck", 1);
	const at = (s: string) => parse.stepState(s, guarded.run, guarded.visited);
	expect(["create-issue", "implement", "reflect", "address-pr-feedback", "guard", "land"].map(at)).toEqual([
		"done",
		"done",
		"composed",
		"skipped",
		"stopped",
		"todo",
	]);
	// guard addressing threads runs the feedback process, so that step reads done
	const addressed = model.applyStatus(guarded, "addressing", "round 1/3", 2);
	expect(parse.stepState("address-pr-feedback", addressed.run, addressed.visited)).toBe("done");
	// outside ship, a reflect nobody ran before guard is skipped
	const alone = model.applyStatus(model.startRun(model.EMPTY, "guard", "178", 0), "waiting", "CI", 1);
	expect(parse.stepState("reflect", alone.run, alone.visited)).toBe("skipped");
	// a later ship still in implement hasn't run its self-review, whatever the session visited before
	const after = model.startRun(alone, "ship", "--guard 180", 3);
	expect(parse.stepState("reflect", after.run, after.visited)).not.toBe("composed");
	// after a merge the next move is the next Issue, not a self-review of merged work
	const merged = model.applyStatus(model.startRun(model.EMPTY, "land", "5", 0), "merged", "PR #5", 1);
	expect(parse.nextStep(merged.run, null, 0, null)?.text).toBe("/forge-ship ");
	expect(parse.runLabel("ship", "--guard 171 -- notes -- more")).toBe("/forge-ship --guard 171");
	expect(parse.runLabel("ship", "-- notes")).toBe("/forge-ship");
	expect(parse.skillStep("cat a/forge-guard/SKILL.md")).toBe("guard");
	expect(parse.skillStep("cat _shared/roles/forge-reviewer.md")).toBe(null);
	// an open run's PR refreshes every minute, an ended run's every 5 while it is open
	const pr = model.withDemoPr(model.EMPTY, { pass: 1, fail: 0, pending: 0, failing: [] }).pr;
	const ended = { ...guarded, pr: pr && { ...pr, isDemo: false, fetchedAt: 0 } };
	expect(model.isPrDue({ ...ended, run: ship.run }, 61_000)).toBe(true);
	expect(model.isPrDue(ended, 61_000)).toBe(false);
	expect(model.isPrDue(ended, 301_000)).toBe(true);
	expect(model.isPrDue({ ...ended, pr: ended.pr && { ...ended.pr, state: "MERGED" } }, 301_000)).toBe(false);
	// a land run only cites guard's file; skill.prompt after the start keeps the args
	const land = model.startRun(model.EMPTY, "land", "178", 0);
	expect(model.readSkill(land, "guard")).toBe(land);
	expect(model.enterSkill(land, "land", "", 1)).toBe(land);
	expect(parse.argNumber("-- see 12")).toBe(null);
	// implement stopped on open work has no PR to address yet
	const blocked = model.applyStatus(
		model.startRun(model.EMPTY, "implement", "--unattended 87", 0),
		"needs-human",
		"#85 open",
		1,
	);
	expect(parse.nextStep(blocked.run, null, 0, null)).toEqual({
		text: "/forge-implement --unattended 87",
		why: "stopped before a PR: retry once what it named has landed",
	});
});

test("a run's step: land's own wait, a citation behind the run, and a read of several skill files", () => {
	const land = model.startRun(model.EMPTY, "land", "88", 0);
	expect(model.applyStatus(land, "waiting", "CI", 1).run?.phase).toBe("land");

	const ship = model.setPhase(model.startRun(model.EMPTY, "ship", "--guard 88", 0), "land");
	expect(model.readSkill(ship, "guard").run?.phase).toBe("land");
	const early = model.startRun(model.EMPTY, "ship", "--guard 88", 0);
	expect(model.readSkill(early, "guard").run?.phase).toBe("guard");

	expect(parse.skillStep("cat ~/s/forge-guard/SKILL.md; cat ~/s/forge-land/SKILL.md")).toBe(null);
	expect(parse.skillStep("cat ~/s/forge-guard/SKILL.md ~/s/forge-guard/SKILL.md")).toBe("guard");
	expect(parse.skillStep("cat ~/s/forge-ship/SKILL.md ~/s/forge-guard/SKILL.md")).toBe("guard");
});

test("times: a stage counts from its run's start, a span keeps its minutes past the hour", () => {
	const start = 1_000_000;
	expect(parse.intoRun(start, start)).toBe("+0s");
	expect(parse.intoRun(start, start + 42_000)).toBe("+42s");
	expect(parse.intoRun(start, start + 12 * 60_000)).toBe("+12m");
	expect(parse.intoRun(start, start + 65 * 60_000)).toBe("+1h05");
	expect(parse.ago(start + 2 * 3_600_000, start)).toBe("2h00");
});

test("overview: where a run came from, the risk lines worth a look, a setting as a sentence", () => {
	const run = (skill: string, args: string) => model.startRun(model.EMPTY, skill, args, 0).run;
	expect(parse.originOf(run("ship", "--guard 42"))).toEqual({ kind: "issue", number: 42 });
	expect(parse.originOf(run("implement", "https://github.com/a/b/issues/7"))).toEqual({ kind: "issue", number: 7 });
	expect(parse.originOf(run("ship", "plan/limits.md -- keep it small"))).toEqual({
		kind: "plan",
		path: "plan/limits.md",
	});
	expect(parse.originOf(run("ship", "--guard add a rate limit"))).toEqual({ kind: "text", text: "add a rate limit" });
	expect(parse.originOf(run("land", "88"))).toEqual({ kind: "pr", number: 88 });
	expect(parse.originOf(run("guard", ""))).toBe(null);
	expect(parse.isQuietRisk("Size: 118 counted lines → ok")).toBe(true);
	expect(parse.isQuietRisk("Deployment: none")).toBe(true);
	expect(parse.isQuietRisk("Size: 412 counted lines → over 400")).toBe(false);
	expect(parse.settingText("Auto-merge", "low-risk")).toContain("land merges");
	expect(parse.settingText("Max guard rounds", "3")).toBe("3");
});

const GH_PR: model.GhPr = {
	number: 88,
	url: "https://github.com/acme/notes/pull/88",
	title: "feat: limits",
	headRefName: "feat/42-limits",
	headRefOid: "3f9c2a1e8b",
	state: "OPEN",
	mergeable: "MERGEABLE",
	reviewDecision: "",
	statusCheckRollup: [],
	body: "",
};

test("land on the PR a ship run opened continues its journey; a run on another PR starts over", () => {
	let m = model.startRun(model.EMPTY, "ship", "--guard 42", 0);
	m = model.applyStatus(m, "implementing", "Issue #42", 1);
	m = model.withPr(m, { ...GH_PR, number: 88 }, 2);
	m = model.applyStatus(m, "review-ready", "needs review", 3);
	const land = model.startRun(m, "land", "88", 10);
	expect(land.run?.skill).toBe("land");
	expect(land.run?.startedAt).toBe(0);
	expect(parse.originOf(land.run)).toEqual({ kind: "issue", number: 42 });
	expect(land.pr?.number).toBe(88);
	expect(land.timeline.map((s) => s.state)).toEqual(["start", "implementing", "review-ready", "start"]);
	expect(land.visited).toContain("implement");
	// the branch's PR, unnamed, is the same journey too
	expect(model.startRun(m, "guard", "", 10).run?.startedAt).toBe(0);
	const other = model.startRun(m, "land", "91", 10);
	expect(other.run?.startedAt).toBe(10);
	expect(other.pr).toBe(null);
});
