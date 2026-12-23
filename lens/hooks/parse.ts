// Pure readers of forge's text contracts: the status line, reviewer findings,
// the ## Risk section and the Unattended Shipping config.
import type { Checks, Finding, Next, Pr, Risk, Run, Setting } from "../types/index.d.ts";

export const PIPELINE: readonly string[] = [
	"setup-project",
	"shape",
	"create-issue",
	"implement",
	"reflect",
	"address-pr-feedback",
	"guard",
	"land",
];

export const DEFAULT_ROUNDS = 3;

// The steps forge-ship and forge-ship --guard compose
export const SHIP_STEPS = ["implement", "guard", "land"];

// The pipeline step a status puts a run in; the others leave it where it is
const STATE_STEP: Record<string, string> = {
	implementing: "implement",
	waiting: "guard",
	"merge-ready": "land",
	merged: "land",
};

export const stepFor = (state: string, step: string): string => STATE_STEP[state] ?? step;

// The arguments without their trailing `-- <additional context>`, which may run to a paragraph
export const bareArgs = (args: string): string => args.replace(/(?:^|\s)--(?=\s|$)[\s\S]*$/, "").trim();

export const runLabel = (skill: string, args: string): string => `/forge-${skill} ${bareArgs(args)}`.trim();

// The pipeline step whose skill file a path or command reads: `…/forge-guard/SKILL.md` → `guard`
export function skillStep(text: string): string | null {
	const read = new Set([...text.matchAll(/forge-([\w-]+)\/SKILL\.md\b/g)].map((m) => m[1] ?? ""));
	const steps = [...read].filter((s) => PIPELINE.includes(s));
	// several at once is a ship run reading ahead, not moving into any of them
	return steps.length === 1 ? (steps[0] ?? null) : null;
}

// `forge-ship`, also `forge:forge-ship` from a plugin install → `ship`
export const skillName = (name: string): string | null => /^(?:[\w-]+:)?forge-([\w-]+)$/.exec(name)?.[1] ?? null;

export const TERMINAL = ["pushed", "review-ready", "merge-ready", "merged", "needs-human", "failed"];
// The terminal states that end a run inside its step, not past it
const STOPPED = ["needs-human", "failed"];
const STATES = ["implementing", "reviewing", "waiting", "addressing", ...TERMINAL];

// The status call a skill writes into its Bash command (status-reporting.md):
// `"$FORGE_STATUS_CMD" <state> "<detail>"` and its fallback `echo "[forge] <state>: <detail>"`.
// Read from the command, never from output, which any file or tool can fill.
export function statusCalls(command: string): { state: string; detail: string }[] {
	const echoed = [...command.matchAll(/echo "\[forge\] ([a-z-]+): ?([^"\n]*)"/g)];
	const called = [...command.matchAll(/"\$\{?FORGE_STATUS_CMD\}?" ([a-z-]+) "([^"\n]*)"/g)];
	return (echoed.length ? echoed : called)
		.map((m) => ({ state: m[1] ?? "", detail: (m[2] ?? "").trim() }))
		.filter((c) => STATES.includes(c.state));
}

// A command that may change the PR or its checks, so the lens refreshes the PR after it:
// a `gh pr` write or check, or the CI wait in pr-state.sh
export const isPrCommand = (command: string): boolean =>
	/\bgh pr (create|checks|ready|edit|merge)\b|\bpr-state\.sh ci-wait\b/.test(command);

// `/forge-ship --guard 42`, also `/forge:forge-ship …` from a plugin install
export function forgeCommand(text: string): { skill: string; args: string } | null {
	const m = /^\/(\S+)\s*([\s\S]*)$/.exec(text.trim());
	const skill = m ? skillName(m[1] ?? "") : null;
	return m && skill ? { skill, args: (m[2] ?? "").trim() } : null;
}

// A pull request link into `slug` (owner/repo) only: output may name any repository
// The last link wins: `gh pr create` prints the new PR's URL last
export function prUrl(text: string, slug: string): { number: number; url: string } | null {
	let found: { number: number; url: string } | null = null;
	for (const m of text.matchAll(/https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/g)) {
		if (slug && (m[1] ?? "").toLowerCase() === slug) found = { number: Number(m[2]), url: m[0] };
	}
	return found;
}

// A low risk verdict, judged by its first word: "not low" or "below" don't count
export const isLowRisk = (verdict: string): boolean => /^\W*low\b/i.test(verdict);

// owner/repo from a GitHub remote (https or ssh), lowercased; '' for any other host
export function repoSlug(remote: string | null): string {
	const m = /github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(remote ?? "");
	return (m?.[1] ?? "").toLowerCase();
}

// A verdict counts only for the commit it was judged on (forge-land's rule)
export const isOnHead = (risk: Risk | null, pr: Pr | null): boolean =>
	!!risk && !!pr && risk.sha !== "" && pr.headSha.startsWith(risk.sha);

// The first bare number in a skill's arguments: an Issue or PR number
export function argNumber(args: string): number | null {
	// --max-rounds is the one forge flag that takes a value
	const bare = bareArgs(args).replace(/--max-rounds[ =]\S+/g, " ");
	const m = /(?:^|\s)#?(\d+)(?:\s|$)/.exec(bare);
	return m ? Number(m[1]) : null;
}

export function round(detail: string): { round: number; max: number } | null {
	const m = /round (\d+)(?:\s*(?:\/|of)\s*(\d+))?/i.exec(detail);
	return m ? { round: Number(m[1]), max: Number(m[2] ?? 0) } : null;
}

// The steps worth a row: setup-project only until the repo is set up, or while it runs
export const pipelineFor = (step: string | null, isSetUp: boolean | null): string[] =>
	PIPELINE.filter((s) => s !== "setup-project" || s === step || isSetUp === false);

// Which pipeline step a run is in
export const currentStep = (run: Run | null): string | null => run?.phase ?? null;

// The Issue a run works on: ship and implement take one, so create-issue came before
export const issueOf = (run: Run | null): number | null =>
	run && ["ship", "implement"].includes(run.skill) ? argNumber(run.args) : null;

export type StepState = "now" | "done" | "stopped" | "composed" | "skipped" | "todo";

// ship's self-review is reflect's review flow, so a ship run past implement ran it. Guard
// runs address-pr-feedback's process only when it addresses threads, which visits it.
const isComposed = (s: string, run: Run | null): boolean =>
	s === "reflect" && run?.skill === "ship" && PIPELINE.indexOf(currentStep(run) ?? "") > PIPELINE.indexOf(s);

// What a pipeline row shows: the step the run is in or stopped in, a step this session
// ran, reflect run inside ship, one it passed over, or one still ahead
export function stepState(s: string, run: Run | null, visited: string[]): StepState {
	if (run && s === currentStep(run)) {
		if (!run.terminal) return "now";
		if (STOPPED.includes(run.terminal)) return "stopped";
	}
	if (visited.includes(s)) return "done";
	const at = PIPELINE.indexOf(s);
	if (!visited.some((v) => PIPELINE.indexOf(v) > at)) return "todo";
	return isComposed(s, run) ? "composed" : "skipped";
}

// Reviewer output: `### <file>` headers over `- [P0] <finding>` lines
export function findings(text: string): Finding[] {
	const out: Finding[] = [];
	let file = "";
	for (const line of text.split("\n")) {
		const header = /^#{2,4} (.+)$/.exec(line.trim());
		if (header) file = (header[1] ?? "").replace(/`/g, "");
		const m = /^\s*[-*] \[(P[0-2])\] (.+)$/.exec(line);
		if (m) {
			const body = (m[2] ?? "").trim();
			// the same finding arrives from the reviewer, a report and the restating answer
			out.push({ id: `${m[1]}:${file}:${body.slice(0, 80)}`, severity: m[1] ?? "P2", file, text: body, isDone: false });
		}
	}
	return out;
}

// What became of the findings: the Fixed and Deferred bullets under forge-ship's
// `### Review Findings` or forge-reflect's `### Finding Triage`. They name no single
// finding, so they account for all of them at once
export function triage(text: string): string[] {
	const start = text.search(/^#{2,4} (?:Review Findings|Finding Triage)\s*$/m);
	if (start < 0) return [];
	const rest = text.slice(start).split("\n").slice(1);
	const end = rest.findIndex((l) => /^#{1,4} /.test(l));
	return (end < 0 ? rest : rest.slice(0, end))
		.map((l) => (/^\s*[-*] (.+)$/.exec(l)?.[1] ?? "").trim())
		.filter((l) => /^(?:Fixed|Deferred|None)\b/i.test(l));
}

export function riskSection(text: string): Risk | null {
	const start = text.search(/^## Risk\s*$/m);
	if (start < 0) return null;
	const rest = text.slice(start).split("\n").slice(1);
	const end = rest.findIndex((l) => /^## /.test(l));
	const body = (end < 0 ? rest : rest.slice(0, end)).join("\n");
	const verdict = /\*\*Verdict:\*\*\s*(.+?)(?:,\s*judged on\s*`?([0-9a-f]{7,40})`?)?\s*$/m.exec(body);
	if (!verdict) return null;
	const look = body.split(/\*\*Where to look\*\*.*\n/)[1] ?? "";
	return {
		verdict: (verdict[1] ?? "").trim(),
		sha: (verdict[2] ?? "").slice(0, 10),
		bullets: [...(body.split(/\*\*Where to look\*\*/)[0] ?? "").matchAll(/^- (.+)$/gm)].map((m) => m[1] ?? ""),
		lookAt: [...(look.split(/\*\*Revert/)[0] ?? "").matchAll(/^- (.+)$/gm)].map((m) => m[1] ?? ""),
		revert: (/\*\*Revert:\*\*\s*(.+)$/m.exec(body)?.[1] ?? "").trim(),
	};
}

// forge-land and forge-ship end with `**Result:** <state> …`
export function resultLine(text: string): string {
	return (/\*\*Result:\*\*\s*(.+)$/m.exec(text)?.[1] ?? "").trim();
}

type Rollup = {
	conclusion?: string | null;
	status?: string | null;
	state?: string | null;
	name?: string;
	context?: string;
};

export function checks(rollup: Rollup[]): Checks {
	const out: Checks = { pass: 0, fail: 0, pending: 0, failing: [] };
	for (const c of rollup) {
		const verdict = (c.conclusion ?? c.state ?? "").toUpperCase();
		if (c.status && c.status !== "COMPLETED") out.pending += 1;
		else if (["SUCCESS", "NEUTRAL", "SKIPPED"].includes(verdict)) out.pass += 1;
		else if (verdict === "PENDING" || verdict === "EXPECTED" || verdict === "") out.pending += 1;
		else {
			out.fail += 1;
			out.failing.push(c.name ?? c.context ?? "?");
		}
	}
	return out;
}

const SETTINGS: Omit<Setting, "value" | "isSet">[] = [
	{ name: "Peer reviewer", fallback: "none", usedBy: "guard, land" },
	{ name: "Security-sensitive paths", fallback: "forge's risky-signal heuristics", usedBy: "guard, land" },
	{ name: "Serialized resources", fallback: "migrations, lockfiles, generated files", usedBy: "implement" },
	{ name: "Max guard rounds", fallback: String(DEFAULT_ROUNDS), usedBy: "guard" },
	{ name: "Auto-merge", fallback: "off", usedBy: "land" },
];

export function unattended(agents: string): { hasSection: boolean; hasStaleHeading: boolean; settings: Setting[] } {
	const at = agents.search(/^## Unattended Shipping\s*$/m);
	const section = at < 0 ? "" : (agents.slice(at).split(/\n## /)[0] ?? "");
	const settings = SETTINGS.map((s) => {
		const value = new RegExp(`^- ${s.name}:\\s*(.+)$`, "mi").exec(section)?.[1]?.trim() ?? "";
		return { ...s, value, isSet: value !== "" };
	});
	return { hasSection: at >= 0, hasStaleHeading: /^## Shipping\s*$/m.test(agents), settings };
}

// The step a person most likely wants after what just happened
export function nextStep(run: Run | null, pr: Pr | null, openFindings: number, risk: Risk | null): Next | null {
	if (!run) return null;
	const n = pr ? String(pr.number) : "";
	const issue = argNumber(run.args);
	switch (run.terminal) {
		case "needs-human":
			// implement stops before any PR when open work blocks the Issue
			return pr
				? { text: `/forge-address-pr-feedback ${n}`, why: "the guard stopped and needs a decision from you" }
				: {
						text: `/forge-${run.skill} ${run.args}`.trim(),
						why: "stopped before a PR: retry once what it named has landed",
					};
		case "review-ready":
			return { text: `/forge-land ${n}`.trim(), why: "green and addressed: land judges the risk" };
		case "merge-ready":
			return pr && isOnHead(risk, pr) && isLowRisk(risk?.verdict ?? "")
				? {
						text: `! gh pr merge ${n} --squash --match-head-commit ${pr.headSha}`,
						why: `land judged ${pr.headSha.slice(0, 7)} low risk; the merge holds only for that commit`,
					}
				: { text: `/forge-land ${n}`.trim(), why: "no low risk verdict on the head commit: land judges it again" };
		case "pushed":
			return { text: `/forge-guard ${n}`.trim(), why: "the PR is open: guard drives it to review-ready" };
		case "merged":
			return { text: "/forge-ship ", why: "merged: ship the next Issue" };
		case "failed":
			// the retry keeps the context runLabel leaves out
			return { text: `/forge-${run.skill} ${run.args}`.trim(), why: "the run failed: retry once the cause is fixed" };
	}
	switch (run.skill) {
		case "setup-project":
			return { text: "/forge-shape ", why: "project set up: shape the first idea" };
		case "shape":
			return { text: "/forge-create-issue ", why: "shaped: turn it into an Issue" };
		case "create-issue":
			return { text: `/forge-ship ${issue ?? ""}`.trim(), why: "Issue ready: ship implements and reviews it" };
		case "implement":
			return pr ? { text: `/forge-guard ${n}`, why: "PR open: guard reviews and drives it" } : null;
		case "address-pr-feedback":
			return openFindings > 0
				? null
				: { text: `/forge-guard ${n}`.trim(), why: "feedback addressed: guard checks CI and threads again" };
	}
	return null;
}

// The text in a tool's result, whatever its shape: Bash's stdout and stderr
// (kept when the command exits non-zero), an Agent's content blocks, a string
export function resultText(result: unknown): string {
	if (typeof result === "string") return result;
	if (!result || typeof result !== "object") return "";
	const r = result as { stdout?: unknown; stderr?: unknown; content?: unknown };
	const parts = [r.stdout, r.stderr].filter((x): x is string => typeof x === "string");
	if (Array.isArray(r.content)) {
		for (const c of r.content) if (c && typeof c === "object" && typeof c.text === "string") parts.push(c.text);
	}
	return parts.join("\n");
}

// A span of time, short: 42s, 12m, 1h05 (minutes stay exact past the hour)
export function span(ms: number): string {
	const s = Math.max(0, Math.round(ms / 1000));
	if (s < 60) return `${s}s`;
	const m = Math.floor(s / 60);
	return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}`;
}

// How long ago something happened: 42s, 12m, 1h05
export const ago = (now: number, at: number): string => span(now - at);

// When a stage came, counted from the run's start, so the rows of one run tell apart
// however long ago it ran: +0s, +12m, +1h05
export const intoRun = (start: number, at: number): string => `+${span(at - start)}`;

// Where a run came from: the Issue, plan file or description ship and implement take, the PR
// the others name, or nothing named (the branch's PR)
export type Origin =
	| { kind: "issue"; number: number }
	| { kind: "plan"; path: string }
	| { kind: "text"; text: string }
	| { kind: "pr"; number: number };

export function originOf(run: Run | null): Origin | null {
	if (!run) return null;
	const n = argNumber(run.args);
	if (!["ship", "implement"].includes(run.skill))
		return n !== null && PR_INPUT.includes(run.skill) ? { kind: "pr", number: n } : null;
	if (n !== null) return { kind: "issue", number: n };
	const url = /\/issues\/(\d+)\b/.exec(run.args)?.[1];
	if (url) return { kind: "issue", number: Number(url) };
	// the input without flags: --guard, --unattended, --max-rounds <n>
	const input = bareArgs(run.args)
		.replace(/--max-rounds[ =]\S+/g, " ")
		.replace(/(?:^|\s)--[\w-]+/g, " ")
		.trim();
	if (!input) return null;
	return /^\S+\.md$/.test(input) || /^\S*\//.test(input)
		? { kind: "plan", path: input }
		: { kind: "text", text: input };
}

// The skills whose input is a PR
const PR_INPUT = ["guard", "land", "address-pr-feedback", "review", "reflect"];

// A risk line that needs no look: its check passed or found nothing
export const isQuietRisk = (line: string): boolean => /→ ok\b|: ok$|: none$/.test(line);

// A setting's value as a sentence where the bare value reads ambiguously: Auto-merge's
// "low-risk" beside a risk verdict reads as a verdict
export function settingText(name: string, value: string): string {
	if (name === "Auto-merge" && /low-risk/i.test(value))
		return `${value}: land merges a PR it judges low risk on its head`;
	return value;
}
