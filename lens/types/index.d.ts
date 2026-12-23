export type Stage = { state: string; detail: string; at: number };

export type Run = {
	skill: string;
	args: string;
	startedAt: number;
	phase: string;
	round: number;
	maxRounds: number;
	terminal: string | null;
	isDemo: boolean;
	// where the first run of a PR's journey came from, kept by the runs that continue it
	// (a model stored before this field existed has none)
	origin?: Origin | null;
};

// Where a run came from: the Issue, plan file or description ship and implement take, or the PR
// the others name
export type Origin =
	| { kind: "issue"; number: number }
	| { kind: "plan"; path: string }
	| { kind: "text"; text: string }
	| { kind: "pr"; number: number };

export type Checks = { pass: number; fail: number; pending: number; failing: string[] };

export type Pr = {
	number: number;
	url: string;
	title: string;
	branch: string;
	headSha: string;
	state: string;
	mergeable: string;
	reviewDecision: string;
	checks: Checks;
	isDemo: boolean;
	fetchedAt: number;
};

export type Finding = {
	id: string;
	severity: string;
	file: string;
	text: string;
	isDone: boolean;
};

export type Risk = {
	verdict: string;
	sha: string;
	bullets: string[];
	lookAt: string[];
	revert: string;
};

export type Next = { text: string; why: string };

export type Setting = { name: string; value: string; fallback: string; usedBy: string; isSet: boolean };

export type Config = {
	root: string;
	hasAgents: boolean;
	hasSection: boolean;
	hasStaleHeading: boolean;
	tracker: string;
	settings: Setting[];
	env: { name: string; value: string }[];
};

export type Demo = { variant: string; step: number; nextAt: number };

// Work the effect loop does outside any hook: hooks only change the model
export type Want = { pr: number | null; isBranchPr: boolean; isConfig: boolean };

export type Model = {
	run: Run | null;
	timeline: Stage[];
	visited: string[];
	pr: Pr | null;
	findings: Finding[];
	// the skill's Fixed and Deferred lines, once it has said what became of the findings
	triage: string[];
	risk: Risk | null;
	result: string;
	next: Next | null;
	isBandHidden: boolean;
	// the person closed the pane: a new run doesn't open it again
	isLensClosed: boolean;
	config: Config | null;
	want: Want;
	alerts: string[];
	panes: string[];
	demo: Demo | null;
};

declare module "claude-code" {
	interface PluginState {
		forge: {
			model: Model;
			nudged: string[];
		};
	}
}
