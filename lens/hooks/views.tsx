import type { EngineInterface } from "claude-code";

import type { Config, Finding, Next, Pr, Risk, Run, Stage } from "../types/index.d.ts";
import {
	ago,
	currentStep,
	DEFAULT_ROUNDS,
	intoRun,
	isLowRisk,
	isOnHead,
	isQuietRisk,
	issueOf,
	originOf,
	pipelineFor,
	runLabel,
	SHIP_STEPS,
	type StepState,
	settingText,
	span,
	stepState,
	TERMINAL,
} from "./parse.ts";

type Ui = ReturnType<EngineInterface["ui"]["resolve"]>;

// A pipeline row's mark and color by its state
const STEP_MARK: Record<StepState, [string, string]> = {
	now: ["●", "claude"],
	done: ["✓", "success"],
	stopped: ["!", "error"],
	composed: ["✓", "inactive"],
	skipped: ["–", "inactive"],
	todo: ["○", "inactive"],
};

const STATE_COLOR: Record<string, string> = {
	implementing: "claude",
	reviewing: "suggestion",
	waiting: "warning",
	addressing: "warning",
	pushed: "success",
	"review-ready": "success",
	"merge-ready": "success",
	merged: "merged",
	"needs-human": "error",
	failed: "error",
};

const SEVERITY_COLOR: Record<string, string> = { P0: "error", P1: "warning", P2: "suggestion" };

type LensProps = {
	ui: Ui;
	now: number;
	run: Run | null;
	timeline: Stage[];
	// the latest status, never the run's own start entry
	last: Stage | null;
	visited: string[];
	// whether the repo has AGENTS.md; null until the config is read
	isSetUp: boolean | null;
	pr: Pr | null;
	findings: Finding[];
	triage: string[];
	risk: Risk | null;
	result: string;
	next: Next | null;
	onToggle: (id: string) => void;
	onRefresh: () => void;
};

export function Lens(p: LensProps) {
	const { Box, Text, Button, Link } = p.ui;
	const step = currentStep(p.run);
	const isShip = p.run?.skill === "ship";
	const issue = issueOf(p.run);
	const last = p.last;
	const open = p.findings.filter((f) => !f.isDone);
	const addressed = p.findings.length - open.length;
	const origin = originOf(p.run);
	const ended = p.run?.terminal ? p.timeline.at(-1)?.at : undefined;

	if (!p.run) {
		return (
			<Box flexDirection="column">
				<Text bold>No forge run yet</Text>
				<Text dimColor>Start one with /forge-… or try /forge demo</Text>
			</Box>
		);
	}
	const run = p.run;

	// The run, where it came from and its PR; where it is and what's next; the verdict and
	// the findings still open; then the flow and the timeline it went through
	return (
		<Box flexDirection="column" gap={1}>
			<Box flexDirection="column">
				<Text bold>
					{runLabel(run.skill, run.args)}
					{run.isDemo ? "  (demo)" : ""}
				</Text>
				<Text dimColor>
					started {ago(p.now, run.startedAt)} ago
					{ended !== undefined ? ` · ran ${span(ended - run.startedAt)}` : ""}
				</Text>
				{origin && origin.kind !== "pr" && (
					<Text wrap="truncate">
						<Text dimColor>from </Text>
						{origin.kind === "issue"
							? `Issue #${origin.number}`
							: origin.kind === "plan"
								? origin.path
								: `“${origin.text}”`}
					</Text>
				)}
				{p.pr && (
					<Box flexDirection="column">
						<Box flexDirection="row" justifyContent="space-between">
							{p.pr.isDemo ? (
								<Text bold>
									#{p.pr.number} {p.pr.title}
								</Text>
							) : (
								<Link href={p.pr.url} label={`#${p.pr.number} ${p.pr.title}`} />
							)}
							{!p.pr.isDemo && <Button key="refresh" label="Refresh" plain onPress={p.onRefresh} />}
						</Box>
						<Text dimColor wrap="truncate">
							{p.pr.branch} · CI <Text color="success">✓{p.pr.checks.pass}</Text>{" "}
							<Text color={p.pr.checks.fail ? "error" : undefined}>✗{p.pr.checks.fail}</Text>{" "}
							<Text color={p.pr.checks.pending ? "warning" : undefined}>◌{p.pr.checks.pending}</Text>
							{p.pr.checks.failing.length ? ` (${p.pr.checks.failing.join(", ")})` : ""} ·{" "}
							{p.pr.state === "OPEN" ? p.pr.mergeable.toLowerCase() : p.pr.state.toLowerCase()}
							{p.pr.reviewDecision ? ` · ${p.pr.reviewDecision.toLowerCase().replace(/_/g, " ")}` : ""}
						</Text>
					</Box>
				)}
			</Box>

			{last && (
				<Box flexDirection="column">
					<Text dimColor>NOW</Text>
					<Text color={STATE_COLOR[last.state] ?? "text"} bold={TERMINAL.includes(last.state)}>
						{last.state}
						<Text dimColor>{last.detail ? `  ${last.detail}` : ""}</Text>
					</Text>
				</Box>
			)}

			{p.next && (
				<Box flexDirection="column">
					<Text dimColor>NEXT</Text>
					<Text color="suggestion" bold>
						{p.next.text}
					</Text>
					<Text dimColor>{p.next.why} (Tab in an empty prompt takes it)</Text>
				</Box>
			)}

			{p.risk && <RiskCard ui={p.ui} risk={p.risk} result={p.result} pr={p.pr} />}

			{p.findings.length > 0 && (
				<Box flexDirection="column">
					<Text dimColor>
						REVIEW FINDINGS {open.length} open / {p.findings.length}
					</Text>
					{open.map((f) => (
						<Box flexDirection="row" gap={1}>
							<Button key={`f-${f.id}`} label="☐" plain onPress={() => p.onToggle(f.id)} />
							<Text color={SEVERITY_COLOR[f.severity] ?? "text"}>{f.severity}</Text>
							<Text wrap="wrap">
								{f.file ? `${f.file}: ` : ""}
								{f.text}
							</Text>
						</Box>
					))}
					{addressed > 0 && <Text dimColor>{addressed} addressed</Text>}
					{p.triage.map((line) => (
						<Text key={`t-${line}`} dimColor wrap="wrap">
							{line}
						</Text>
					))}
				</Box>
			)}

			<Box flexDirection="column">
				<Text dimColor>PIPELINE{isShip ? "   ┃ = composed by ship" : ""}</Text>
				{pipelineFor(step, p.isSetUp).map((s) => {
					const st = stepState(s, run, p.visited);
					const [mark, color] = STEP_MARK[st];
					const bar = isShip && SHIP_STEPS.includes(s) ? "┃" : " ";
					let note = st === "skipped" ? "skipped" : st === "composed" ? "in ship" : "";
					if (s === "address-pr-feedback" && st === "skipped" && p.visited.includes("guard"))
						note = "when threads come";
					if (s === "setup-project" && (st === "todo" || st === "skipped")) note = "start here";
					if (s === "shape" && st === "todo") note = "optional";
					if (s === "create-issue" && st === "done" && issue !== null) note = `#${issue}`;
					if (st === "now" && isShip && s === "implement" && last?.state === "reviewing") note = "self-review";
					if (s === "guard" && run.round > 0) note = `round ${run.round}/${run.maxRounds || DEFAULT_ROUNDS}`;
					return (
						<Text color={color}>
							{" "}
							{mark} {bar} {s.padEnd(20)}
							<Text dimColor>{note}</Text>
						</Text>
					);
				})}
			</Box>

			{p.timeline.length > 1 && (
				<Box flexDirection="column">
					<Text dimColor>TIMELINE</Text>
					{p.timeline.slice(-5).map((s) => (
						<Text wrap="truncate">
							<Text dimColor>{intoRun(run.startedAt, s.at).padStart(6)} </Text>
							<Text color={STATE_COLOR[s.state] ?? "subtle"}>{s.state.padEnd(13)}</Text>
							<Text dimColor>{s.detail}</Text>
						</Text>
					))}
				</Box>
			)}
		</Box>
	);
}

type RiskCardProps = { ui: Ui; risk: Risk; result: string; pr: Pr | null };

function RiskCard({ ui, risk, result, pr }: RiskCardProps) {
	const { Box, Text } = ui;
	const isLowVerdict = isLowRisk(risk.verdict);
	const isCurrent = isOnHead(risk, pr);
	const head = pr?.headSha ?? "";
	const isLow = isLowVerdict && isCurrent;
	return (
		<Box flexDirection="column" borderStyle="round" borderColor={isLow ? "success" : "warning"} paddingX={1}>
			<Text bold color={isLow ? "success" : "warning"}>
				{isLowVerdict ? "LOW RISK" : "NEEDS REVIEW"}
				<Text dimColor>{risk.sha ? `  judged on ${risk.sha}` : ""}</Text>
			</Text>
			{!isCurrent && (
				<Text color="warning" wrap="wrap">
					⚠ stale or unverified: the head is {head ? head.slice(0, 10) : "unknown"}, run /forge-land again
				</Text>
			)}
			{result !== "" && <Text>Result: {result}</Text>}
			{risk.lookAt.length > 0 && <Text bold>Where to look</Text>}
			{risk.lookAt.map((l) => (
				<Text color="warning" wrap="wrap">
					→ {l}
				</Text>
			))}
			{risk.bullets
				.filter((b) => !isQuietRisk(b))
				.map((b) => (
					<Text wrap="wrap">· {b}</Text>
				))}
			{risk.bullets.some(isQuietRisk) && (
				<Text dimColor>{risk.bullets.filter(isQuietRisk).length} checks with nothing to see</Text>
			)}
			{risk.revert !== "" && <Text color="error">Revert: {risk.revert}</Text>}
		</Box>
	);
}

export function ConfigView({ ui, config }: { ui: Ui; config: Config | null }) {
	const { Box, Text } = ui;
	if (!config) return <Text dimColor>Reading AGENTS.md…</Text>;
	return (
		<Box flexDirection="column" gap={1}>
			<Box flexDirection="column">
				<Text dimColor>PROJECT</Text>
				<Text>{config.root}</Text>
				<Text color={config.hasAgents ? "success" : "error"}>
					{config.hasAgents ? "✓ AGENTS.md" : "✗ no AGENTS.md: run /forge-setup-project"}
				</Text>
				<Text>
					Tracker <Text dimColor>{config.tracker}</Text>
				</Text>
			</Box>
			<Box flexDirection="column">
				<Text dimColor>UNATTENDED SHIPPING {config.hasSection ? "" : "(no section: every setting is a default)"}</Text>
				{config.hasStaleHeading && (
					<Text color="warning" wrap="wrap">
						⚠ AGENTS.md has a "## Shipping" heading: forge reads "## Unattended Shipping"
					</Text>
				)}
				{config.settings.map((s) => (
					<Box flexDirection="column">
						<Text>
							<Text bold={s.isSet}>{s.name}</Text>
							<Text dimColor> ({s.usedBy})</Text>
						</Text>
						<Text color={s.isSet ? "text" : "inactive"} wrap="wrap">
							{"  "}
							{s.isSet ? settingText(s.name, s.value) : `default: ${s.fallback}`}
						</Text>
					</Box>
				))}
			</Box>
			<Box flexDirection="column">
				<Text dimColor>ENVIRONMENT</Text>
				{config.env.map((v) => (
					<Text>
						{v.name} <Text dimColor>{v.value || "unset (status prints as [forge] lines)"}</Text>
					</Text>
				))}
			</Box>
		</Box>
	);
}

export const MAP = `forge pipeline

  setup-project      once per repo: AGENTS.md, docs, conventions
  shape              turn a rough idea into a shaped plan (optional)
  create-issue       write the Issue, AFK or HITL
  implement          code it, test it, open the PR
  reflect            self-review the changes (ship runs it for you)
  address-pr-feedback  answer review threads (guard runs it when threads come)
  guard              CI, peer review, feedback rounds until review-ready
  land               risk verdict; merge-ready, or merged when opted in

  ship               = implement + self-review
  ship --guard       = implement + review + guard + land, unattended

  review             the other side of a PR: peer-review one you didn't write, from another tool
  survey             beside the pipeline: review the codebase's design from time to time

Every skill reports <state> and <detail> at each stage change: to
FORGE_STATUS_CMD when it is set, otherwise as a [forge] <state>: <detail> line.
The forge lens reads those reports: /forge pane, /forge config, /forge demo`;
