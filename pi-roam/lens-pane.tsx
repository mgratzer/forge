// The forge lens pane: a session's side entry over the conversation the view is bound to. It reads the transcript
// (`transcript.ts`), replays it through the lens's pure model (`lens/`), and asks the machine (`ForgeLens`) for the
// repository's AGENTS.md and the PR as `gh` sees it. What the person checks off and the demo live in the pane.

import { Button, CopyButton, Text } from "@earendil-works/elanor-react";
import { type Context, type SessionId, uuidv7, withAbortSignal } from "@earendil-works/pi-roam/v1";
import type { ConversationKey, Location } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { ErrorLine, useAction, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import type { SidePartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactNode, useEffect, useEffectEvent, useMemo, useState } from "react";
import * as demo from "../lens/hooks/demo.ts";
import * as model from "../lens/hooks/model.ts";
import type { StepState } from "../lens/hooks/parse.ts";
import * as parse from "../lens/hooks/parse.ts";
import type { Config, Finding, Model, Pr, Risk, Run } from "../lens/types/index.d.ts";
import { ForgeLens, type Project } from "./contract.ts";
import { replay } from "./lens/replay.ts";
import styles from "./lens.module.css";
import { messages } from "./messages.ts";
import { useBusy, useLensEntries } from "./transcript.ts";

/** Reads nothing: the feed's ticks alone. */
const NO_READ = [] as const;

/** A value asked of the server per key (vcs's `useLoad`, smaller): the answer for the key shown, the last one kept. */
function useLoad<T>(key: string | undefined, load: (ctx: Context) => Promise<T>) {
	const action = useAction();
	const [answer, setAnswer] = useState<{ key: string; value?: T; error?: string }>();
	const ask = useEffectEvent((signal: AbortSignal) => action.overlap((ctx) => load(withAbortSignal(signal, ctx))));
	useEffect(() => {
		if (key === undefined) return;
		const aborted = new AbortController();
		void ask(aborted.signal).then((result) => {
			if (aborted.signal.aborted) return;
			if (result.kind === "done") setAnswer({ key, value: result.value });
			else if (result.kind === "failed") setAnswer({ key, error: result.error });
		});
		return () => aborted.abort();
	}, [key]);
	return answer;
}

/** The clock the pane draws "ago" with: every few seconds. */
function useNow(ms: number): number {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), ms);
		return () => clearInterval(timer);
	}, [ms]);
	return now;
}

/** The side entry: where the conversation works, then the lens over it. */
export function LensPaneView({ session, conversation }: SidePartProps<undefined>) {
	const { t } = useMessages(messages);
	const where = useConversationLocation(session, conversation);
	switch (where.kind) {
		case "loading":
			return <Text className={styles.note}>{t("loading")}</Text>;
		case "unavailable":
			return <ErrorLine text={where.why ?? t("unknown")} />;
		case "failed":
			return <ErrorLine text={where.error} />;
		case "ready":
			return (
				<LensOver
					conversation={where.key}
					key={`${session}\n${where.key}\n${where.chosen?.machine}\n${where.chosen?.folder}`}
					location={where.chosen}
					session={session}
				/>
			);
	}
}

/** The repository's settings the lens shows (`Config`) from what the machine answered. */
function configOf(project: Project | undefined): Config | null {
	if (project === undefined || project.kind === "none") return null;
	const agents = project.agents ?? "";
	return {
		root: project.root,
		hasAgents: project.agents !== undefined,
		...parse.unattended(agents),
		tracker: project.hasPlan ? "plan" : "github",
		env: [],
	};
}

/** The lens for the conversation `conversation` of `session`, working at `location`. */
function LensOver({
	session,
	conversation,
	location,
}: {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	readonly location: Location | null;
}) {
	const { t } = useMessages(messages);
	const feed = useHeld(AgentConversation, { session, conversation }, NO_READ);
	const reader = feed.kind === "ready" ? feed.held.can.read : undefined;
	const sender = feed.kind === "ready" ? feed.held.can.send : undefined;
	const busy = useBusy(session, conversation);
	const entries = useLensEntries(session, conversation, reader, busy);
	const lensHold = useHeld(ForgeLens, { session }, NO_READ);
	const lens = lensHold.kind === "ready" ? lensHold.held.plain : undefined;
	const now = useNow(5000);
	const [refreshes, setRefreshes] = useState(0);
	const [toggled, setToggled] = useState<ReadonlySet<string>>(new Set());
	const [demoModel, setDemoModel] = useState<Model | null>(null);
	const send = useAction(feed.kind === "ready" ? feed.held : undefined);

	// The project: read as the pane opens, at each turn's end and on Refresh.
	const turns = entries.kind === "ready" ? entries.turns : 0;
	const projectKey = lens && location ? `${turns}:${refreshes}` : undefined;
	const project = useLoad(projectKey, (ctx) => lens!.project({ at: location! }, ctx));
	const config = configOf(project?.value);
	const slug = parse.repoSlug(project?.value?.kind === "repository" ? project.value.remote : null);

	const replayed = useMemo(() => (entries.kind === "ready" ? replay(entries.entries, slug) : null), [entries, slug]);
	const run = replayed?.model.run ?? null;
	// An open run's PR is read again every minute; an ended one's at each change the replay saw and on Refresh.
	const minute = run && !run.terminal ? Math.floor(now / 60_000) : 0;
	const wanted = replayed?.pr ?? null;
	const prKey =
		lens && location && wanted
			? `${wanted.number ?? "branch"}:${replayed?.prBump}:${refreshes}:${minute}:${turns}`
			: undefined;
	const pr = useLoad(prKey, (ctx) =>
		lens!.pr({ at: location!, ...(wanted?.number ? { number: wanted.number } : {}) }, ctx),
	);

	// The demo plays on its own clock, through the same transitions.
	const playing = demoModel !== null;
	useEffect(() => {
		if (!playing) return;
		const timer = setInterval(() => {
			setDemoModel((m) => (m === null || m.demo === null ? m : demo.tick(m, Date.now())));
		}, 500);
		return () => clearInterval(timer);
	}, [playing]);

	const shown = useMemo((): Model => {
		if (demoModel) return demoModel;
		let m = replayed?.model ?? model.EMPTY;
		const json = pr?.value?.kind === "found" ? pr.value.json : undefined;
		const data = json === undefined ? null : model.ghPr({ exitCode: 0, stdout: json });
		if (data && m.run) m = model.withPr(m, data, now);
		if (config) m = model.withConfig(m, config);
		for (const id of toggled) m = model.toggleFinding(m, id);
		return m;
	}, [demoModel, replayed, pr, config, toggled, now]);

	if (entries.kind === "loading" || feed.kind === "loading")
		return <Text className={styles.note}>{t("loading")}</Text>;
	if (feed.kind === "unavailable") return <ErrorLine text={feed.why ?? t("unknown")} />;
	if (feed.kind === "failed") return <ErrorLine text={feed.error} />;
	if (entries.kind === "failed") return <ErrorLine text={entries.error} />;

	const sendText = (text: string) =>
		void send.run((ctx) => sender!.submit({ parts: [text], whenBusy: "followUp", requestId: uuidv7() }, ctx));
	const refresh = () => {
		entries.refresh();
		setRefreshes((n) => n + 1);
	};
	const toggle = (id: string) =>
		setToggled((set) => {
			const next = new Set(set);
			if (next.has(id)) next.delete(id);
			else next.add(id);
			return next;
		});
	const playDemo = (variant: string) => setDemoModel(demo.start(model.EMPTY, variant, Date.now()));

	const repo = slug ? `https://github.com/${slug}` : undefined;
	const live = shown.run !== null;
	return (
		<div className={styles.lens} data-forge-lens>
			<Lens
				canSend={sender !== undefined && demoModel === null}
				issueUrl={repo && config?.tracker !== "plan" ? (n) => `${repo}/issues/${n}` : undefined}
				model={shown}
				now={now}
				onRefresh={refresh}
				onSend={sendText}
				onToggle={toggle}
				prWhy={pr?.value?.kind === "none" ? pr.value.why : pr?.error}
			/>
			<ErrorLine text={send.error} />
			{location === null ? <Text className={styles.note}>{t("nowhere")}</Text> : null}
			{project?.value?.kind === "none" ? <Text className={styles.note}>{t("notRepository")}</Text> : null}
			{shown.config ? <ProjectSettings config={shown.config} /> : null}
			{project?.error ? <ErrorLine text={project.error} /> : null}
			{demoModel ? (
				<div className={styles.actions}>
					<Button density="compact" hierarchy="tertiary" onClick={() => setDemoModel(null)}>
						{t("demoStop")}
					</Button>
				</div>
			) : live ? null : (
				<div className={styles.actions}>
					<Button density="compact" hierarchy="tertiary" onClick={() => playDemo("")}>
						{t("demo")}
					</Button>
					<Button density="compact" hierarchy="tertiary" onClick={() => playDemo("stuck")}>
						{t("demoStuck")}
					</Button>
				</div>
			)}
		</div>
	);
}

/** Text with forge's `code` spans drawn as code. */
function Inline({ text }: { readonly text: string }) {
	const parts = text.split(/`([^`]+)`/);
	return (
		<>
			{parts.map((part, i) =>
				i % 2 === 1 ? (
					// biome-ignore lint/suspicious/noArrayIndexKey: the parts of one fixed text, in order.
					<code key={i}>{part}</code>
				) : (
					part
				),
			)}
		</>
	);
}

/** A pipeline row's mark by its state. */
const STEP_MARK: Record<StepState, string> = {
	now: "●",
	done: "✓",
	stopped: "!",
	composed: "✓",
	skipped: "–",
	todo: "○",
};

/** The tone a state is drawn in. */
const STATE_TONE: Record<string, string> = {
	implementing: "active",
	reviewing: "info",
	waiting: "warning",
	addressing: "warning",
	pushed: "positive",
	"review-ready": "positive",
	"merge-ready": "positive",
	merged: "merged",
	"needs-human": "negative",
	failed: "negative",
};

const SEVERITY_TONE: Record<string, string> = { P0: "negative", P1: "warning", P2: "info" };

/** The class of a tone, `''` for none. */
const tone = (name: string | undefined): string => (name ? (styles[name] ?? "") : "");

type LensProps = {
	readonly model: Model;
	readonly now: number;
	readonly canSend: boolean;
	readonly prWhy: string | undefined;
	/** An Issue's page, where the tracker is GitHub's. */
	readonly issueUrl: ((n: number) => string) | undefined;
	readonly onSend: (text: string) => void;
	readonly onToggle: (id: string) => void;
	readonly onRefresh: () => void;
};

/** What a next step sends: a forge command as typed; a shell command (`! gh pr merge …`) is the person's own to run. */
const isCommand = (text: string): boolean => text.startsWith("/");

/** A link that opens outside the page. */
function Out({ href, children }: { readonly href: string | undefined; readonly children: ReactNode }) {
	return href ? (
		<a className={styles.link} href={href} rel="noreferrer" target="_blank">
			{children}
		</a>
	) : (
		<span>{children}</span>
	);
}

/**
 * The lens, most important first: the run, where it came from and its PR; where it is now and what comes next; the
 * risk verdict and the findings still open; then the pipeline and the timeline it went through.
 */
export function Lens({ model: m, now, canSend, prWhy, issueUrl, onSend, onToggle, onRefresh }: LensProps) {
	const { t } = useMessages(messages);
	const run = m.run;
	const last = model.lastState(m);
	const next = m.next;
	if (!run) {
		return (
			<section className={styles.head}>
				<Text className={styles.title}>{t("noRun")}</Text>
				<Text className={styles.muted}>{t("noRunHint")}</Text>
			</section>
		);
	}
	const ended = run.terminal ? m.timeline.at(-1)?.at : undefined;
	return (
		<>
			<section className={styles.head}>
				<Text className={styles.title}>
					{parse.runLabel(run.skill, run.args)}
					{run.isDemo ? <span className={styles.tag}>{t("demoTag")}</span> : null}
				</Text>
				<Text className={styles.muted}>
					{t("started", parse.ago(now, run.startedAt))}
					{ended === undefined ? "" : ` · ${t("ran", parse.span(ended - run.startedAt))}`}
				</Text>
				<Origin issueUrl={issueUrl} run={run} />
				{m.pr ? (
					<PrLine onRefresh={onRefresh} pr={m.pr} />
				) : prWhy ? (
					<Text className={styles.muted}>{t("prNone", prWhy)}</Text>
				) : null}
			</section>

			{last ? (
				<section className={styles.block}>
					<Text className={styles.label}>{t("now")}</Text>
					<Text>
						<span className={`${styles.state} ${tone(STATE_TONE[last.state])}`}>{last.state}</span>
						{last.detail ? <span className={styles.muted}> {last.detail}</span> : null}
					</Text>
				</section>
			) : null}

			{next ? (
				<section className={styles.block} data-forge-next={next.text}>
					<Text className={styles.label}>{t("next")}</Text>
					<div className={styles.next}>
						<code className={styles.command}>{next.text.replace(/^! /, "")}</code>
						{canSend && isCommand(next.text) ? (
							<Button
								density="compact"
								hierarchy="secondary"
								onClick={() => onSend(next.text.trim())}
								title={t("sendTitle")}
							>
								{t("send")}
							</Button>
						) : null}
						<CopyButton density="compact" value={next.text.replace(/^! /, "").trim()} />
					</div>
					<Text className={styles.muted}>{next.why}</Text>
				</section>
			) : null}

			{m.risk ? <RiskCard pr={m.pr} result={m.result} risk={m.risk} /> : null}

			{m.findings.length > 0 ? <Findings findings={m.findings} onToggle={onToggle} triage={m.triage} /> : null}

			<Pipeline model={m} />

			{m.timeline.length > 1 ? (
				<section className={styles.block}>
					<Text className={styles.label}>{t("timeline")}</Text>
					<ul className={styles.timeline}>
						{m.timeline.slice(-6).map((s, i) => (
							<li key={`${s.at}-${i}`}>
								<span className={styles.muted}>{parse.intoRun(run.startedAt, s.at)}</span>
								<span className={`${styles.state} ${tone(STATE_TONE[s.state])}`}>{s.state}</span>
								<span className={styles.muted}>{s.detail}</span>
							</li>
						))}
					</ul>
				</section>
			) : null}
		</>
	);
}

/** Where the run came from: its Issue, plan file or description, or the PR it was started on. */
function Origin({ run, issueUrl }: { readonly run: Run; readonly issueUrl: LensProps["issueUrl"] }) {
	const { t } = useMessages(messages);
	const origin = parse.originOf(run);
	if (origin === null) return null;
	switch (origin.kind) {
		case "issue":
			return (
				<Text data-forge-origin="issue">
					{t("from")} <Out href={issueUrl?.(origin.number)}>{t("issue", String(origin.number))}</Out>
				</Text>
			);
		case "plan":
			return (
				<Text data-forge-origin="plan">
					{t("from")} <code>{origin.path}</code>
				</Text>
			);
		case "text":
			return (
				<Text className={styles.muted} data-forge-origin="text">
					{t("from")} “{origin.text}”
				</Text>
			);
		case "pr":
			return null;
	}
}

/** The PR in two lines: its title, and the branch, CI, mergeability and review decision. */
function PrLine({ pr, onRefresh }: { readonly pr: Pr; readonly onRefresh: () => void }) {
	const { t } = useMessages(messages);
	const c = pr.checks;
	return (
		<div className={styles.pr} data-forge-pr={pr.number}>
			<div className={styles.row}>
				<Text className={styles.title}>
					<Out href={pr.isDemo ? undefined : pr.url}>
						#{pr.number} {pr.title}
					</Out>
				</Text>
				{pr.isDemo ? null : (
					<Button density="compact" hierarchy="tertiary" onClick={onRefresh}>
						{t("refresh")}
					</Button>
				)}
			</div>
			<Text className={styles.muted}>
				<code>{pr.branch}</code> · {t("ci")} <span className={styles.positive}>✓{c.pass}</span>{" "}
				<span className={c.fail ? styles.negative : undefined}>✗{c.fail}</span>{" "}
				<span className={c.pending ? styles.warning : undefined}>◌{c.pending}</span>
				{c.failing.length ? <span className={styles.negative}> ({c.failing.join(", ")})</span> : null} ·{" "}
				{pr.state === "OPEN" ? pr.mergeable.toLowerCase() : pr.state.toLowerCase()}
				{pr.reviewDecision ? ` · ${pr.reviewDecision.toLowerCase().replace(/_/g, " ")}` : ""}
			</Text>
		</div>
	);
}

/** The findings still open, each to check off; those addressed folded under their count with the skill's triage. */
function Findings({
	findings,
	triage,
	onToggle,
}: {
	readonly findings: readonly Finding[];
	readonly triage: readonly string[];
	readonly onToggle: (id: string) => void;
}) {
	const { t } = useMessages(messages);
	const open = findings.filter((f) => !f.isDone);
	const done = findings.filter((f) => f.isDone);
	return (
		<section className={styles.block}>
			<Text className={styles.label}>{t("findings", String(open.length), String(findings.length))}</Text>
			{open.length > 0 ? (
				<ul className={styles.findings}>
					{open.map((f) => (
						<FindingRow finding={f} key={f.id} onToggle={onToggle} />
					))}
				</ul>
			) : null}
			{done.length > 0 ? (
				<details className={styles.fold}>
					<summary>{t("addressed", String(done.length))}</summary>
					{triage.map((line) => (
						<Text className={styles.muted} key={`t-${line}`}>
							{line}
						</Text>
					))}
					<ul className={styles.findings}>
						{done.map((f) => (
							<FindingRow finding={f} key={f.id} onToggle={onToggle} />
						))}
					</ul>
				</details>
			) : null}
		</section>
	);
}

function FindingRow({ finding: f, onToggle }: { readonly finding: Finding; readonly onToggle: (id: string) => void }) {
	return (
		<li className={f.isDone ? styles.done : undefined}>
			<label className={styles.finding}>
				<input checked={f.isDone} onChange={() => onToggle(f.id)} type="checkbox" />
				<span className={`${styles.severity} ${tone(f.isDone ? undefined : SEVERITY_TONE[f.severity])}`}>
					{f.severity}
				</span>
				<span>
					{f.file ? <code>{f.file}</code> : null}
					{f.file ? ": " : ""}
					<Inline text={f.text} />
				</span>
			</label>
		</li>
	);
}

/** Where the run is in forge's flow: the step it is in, the ones it ran, composed by ship or skipped. */
function Pipeline({ model: m }: { readonly model: Model }) {
	const { t } = useMessages(messages);
	const run = m.run;
	const step = parse.currentStep(run);
	const isShip = run?.skill === "ship";
	const issue = parse.issueOf(run);
	const last = model.lastState(m);
	const isSetUp = m.config ? m.config.hasAgents : null;
	return (
		<section className={styles.block}>
			<Text className={styles.label}>
				{t("pipeline")}
				{isShip ? <span className={styles.muted}> {t("composedNote")}</span> : null}
			</Text>
			<ol className={styles.pipeline}>
				{parse.pipelineFor(step, isSetUp).map((s) => {
					const st = parse.stepState(s, run, m.visited);
					const bar = isShip && parse.SHIP_STEPS.includes(s) ? "┃" : " ";
					let note = st === "skipped" ? "skipped" : st === "composed" ? "in ship" : "";
					if (s === "address-pr-feedback" && st === "skipped" && m.visited.includes("guard"))
						note = "when threads come";
					if (s === "setup-project" && (st === "todo" || st === "skipped")) note = "start here";
					if (s === "shape" && st === "todo") note = "optional";
					if (s === "create-issue" && st === "done" && issue !== null) note = `#${issue}`;
					if (st === "now" && isShip && s === "implement" && last?.state === "reviewing") note = "self-review";
					if (s === "guard" && run && run.round > 0)
						note = `round ${run.round}/${run.maxRounds || parse.DEFAULT_ROUNDS}`;
					return (
						<li
							className={`${styles.step} ${styles[`step-${st}`] ?? ""}`}
							data-forge-step={s}
							data-state={st}
							key={s}
						>
							<span className={styles.mark}>{STEP_MARK[st]}</span>
							<span className={styles.bar}>{bar}</span>
							<span className={styles.stepName}>{s}</span>
							<span className={styles.muted}>{note}</span>
						</li>
					);
				})}
			</ol>
		</section>
	);
}

/**
 * The risk verdict: low risk only when judged so on the PR's head; where to look and the checks that found something,
 * the checks that passed folded under their count.
 */
function RiskCard({ risk, result, pr }: { readonly risk: Risk; readonly result: string; readonly pr: Pr | null }) {
	const { t } = useMessages(messages);
	const isLowVerdict = parse.isLowRisk(risk.verdict);
	const isCurrent = parse.isOnHead(risk, pr);
	const head = pr?.headSha ?? "";
	const isLow = isLowVerdict && isCurrent;
	const loud = risk.bullets.filter((b) => !parse.isQuietRisk(b));
	const quiet = risk.bullets.filter((b) => parse.isQuietRisk(b));
	return (
		<section
			className={`${styles.risk} ${isLow ? styles.riskLow : styles.riskReview}`}
			data-forge-risk={risk.verdict}
		>
			<Text className={styles.title}>
				{isLowVerdict ? t("lowRisk") : t("needsReview")}
				{risk.sha ? <span className={styles.muted}> {t("judgedOn", risk.sha)}</span> : null}
			</Text>
			{isCurrent ? null : (
				<Text className={styles.warning}>⚠ {t("stale", head ? head.slice(0, 10) : t("unknown"))}</Text>
			)}
			{result !== "" ? <Text>{t("result", result)}</Text> : null}
			{risk.lookAt.length > 0 ? <Text className={styles.title}>{t("whereToLook")}</Text> : null}
			<ul className={styles.bullets}>
				{risk.lookAt.map((l) => (
					<li className={styles.warning} key={l}>
						<Inline text={l} />
					</li>
				))}
			</ul>
			<ul className={styles.bullets}>
				{loud.map((b) => (
					<li key={b}>
						<Inline text={b} />
					</li>
				))}
			</ul>
			{quiet.length > 0 ? (
				<details className={styles.fold}>
					<summary>{t("checksOk", String(quiet.length))}</summary>
					<ul className={styles.bullets}>
						{quiet.map((b) => (
							<li className={styles.muted} key={b}>
								<Inline text={b} />
							</li>
						))}
					</ul>
				</details>
			) : null}
			{risk.revert !== "" ? <Text className={styles.negative}>{t("revert", risk.revert)}</Text> : null}
		</section>
	);
}

/** The project's forge settings, folded: what a run follows, not where it is. */
function ProjectSettings({ config }: { readonly config: Config }) {
	const { t } = useMessages(messages);
	return (
		<details className={`${styles.block} ${styles.fold}`} data-forge-config>
			<summary className={styles.label}>
				{t("project")}
				{config.hasAgents ? null : <span className={styles.negative}> · {t("noAgents")}</span>}
			</summary>
			<Text className={styles.muted}>{config.root}</Text>
			<Text>
				{t("tracker")}{" "}
				<span className={styles.muted}>{config.tracker === "plan" ? t("trackerPlan") : t("trackerGitHub")}</span>
			</Text>
			<Text className={styles.label}>
				{t("unattended")}
				{config.hasSection ? null : <span className={styles.muted}> ({t("noSection")})</span>}
			</Text>
			{config.hasStaleHeading ? <Text className={styles.warning}>⚠ {t("staleHeading")}</Text> : null}
			<dl className={styles.settings}>
				{config.settings.map((s) => (
					<div key={s.name}>
						<dt>
							<span className={s.isSet ? styles.title : undefined}>{s.name}</span>
							<span className={styles.muted}> ({s.usedBy})</span>
						</dt>
						<dd className={s.isSet ? undefined : styles.muted}>
							{s.isSet ? parse.settingText(s.name, s.value) : t("fallback", s.fallback)}
						</dd>
					</div>
				))}
			</dl>
		</details>
	);
}
