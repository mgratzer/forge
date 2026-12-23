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
import { useEffect, useEffectEvent, useMemo, useState } from "react";
import * as demo from "../lens/hooks/demo.ts";
import * as model from "../lens/hooks/model.ts";
import type { StepState } from "../lens/hooks/parse.ts";
import * as parse from "../lens/hooks/parse.ts";
import type { Config, Finding, Model, Pr, Risk } from "../lens/types/index.d.ts";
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

	return (
		<div className={styles.lens} data-forge-lens>
			<Lens
				canSend={sender !== undefined && demoModel === null}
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
			{shown.config ? <ConfigView config={shown.config} /> : null}
			{project?.error ? <ErrorLine text={project.error} /> : null}
			<div className={styles.actions}>
				{demoModel ? (
					<Button hierarchy="tertiary" density="compact" onClick={() => setDemoModel(null)}>
						{t("demoStop")}
					</Button>
				) : (
					<>
						<Button hierarchy="tertiary" density="compact" onClick={() => playDemo("")}>
							{t("demo")}
						</Button>
						<Button hierarchy="tertiary" density="compact" onClick={() => playDemo("stuck")}>
							{t("demoStuck")}
						</Button>
					</>
				)}
			</div>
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

/** How long ago, short: 12s, 4m, 2h. */
function ago(now: number, at: number): string {
	const s = Math.max(0, Math.round((now - at) / 1000));
	return s < 60 ? `${s}s` : s < 3600 ? `${Math.round(s / 60)}m` : `${Math.round(s / 3600)}h`;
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
	readonly onSend: (text: string) => void;
	readonly onToggle: (id: string) => void;
	readonly onRefresh: () => void;
};

/** What a next step sends: a forge command as typed; a shell command (`! gh pr merge …`) is the person's own to run. */
const isCommand = (text: string): boolean => text.startsWith("/");

/** The lens: run, now, next, pipeline, PR, findings, risk, timeline (Claude Code's pane, on a page). */
export function Lens({ model: m, now, canSend, prWhy, onSend, onToggle, onRefresh }: LensProps) {
	const { t } = useMessages(messages);
	const run = m.run;
	const step = parse.currentStep(run);
	const isShip = run?.skill === "ship";
	const issue = parse.issueOf(run);
	const last = model.lastState(m);
	const open = m.findings.filter((f) => !f.isDone);
	const isSetUp = m.config ? m.config.hasAgents : null;
	const next = m.next;
	return (
		<>
			<section className={styles.head}>
				{run ? (
					<>
						<Text className={styles.title}>
							{parse.runLabel(run.skill, run.args)}
							{run.isDemo ? <span className={styles.tag}>{t("demoTag")}</span> : null}
						</Text>
						<Text className={styles.muted}>
							{t("started", ago(now, run.startedAt))}
							{run.terminal ? t("ended", run.terminal) : ""}
						</Text>
					</>
				) : (
					<>
						<Text className={styles.title}>{t("noRun")}</Text>
						<Text className={styles.muted}>{t("noRunHint")}</Text>
					</>
				)}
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

			{m.pr ? (
				<PrCard onRefresh={onRefresh} pr={m.pr} />
			) : run && prWhy ? (
				<section className={styles.block}>
					<Text className={styles.label}>{t("pr")}</Text>
					<Text className={styles.muted}>{t("prNone", prWhy)}</Text>
				</section>
			) : null}

			{m.findings.length > 0 ? (
				<section className={styles.block}>
					<Text className={styles.label}>{t("findings", String(open.length), String(m.findings.length))}</Text>
					{m.triage.map((line) => (
						<Text className={styles.muted} key={`t-${line}`}>
							{line}
						</Text>
					))}
					<ul className={styles.findings}>
						{m.findings.map((f) => (
							<FindingRow finding={f} key={f.id} onToggle={onToggle} />
						))}
					</ul>
				</section>
			) : null}

			{m.risk ? <RiskCard pr={m.pr} result={m.result} risk={m.risk} /> : null}

			{m.timeline.length > 1 ? (
				<section className={styles.block}>
					<Text className={styles.label}>{t("timeline")}</Text>
					<ul className={styles.timeline}>
						{m.timeline.slice(-6).map((s, i) => (
							<li key={`${s.at}-${i}`}>
								<span className={styles.muted}>{ago(now, s.at).padStart(4)}</span>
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

function PrCard({ pr, onRefresh }: { readonly pr: Pr; readonly onRefresh: () => void }) {
	const { t } = useMessages(messages);
	const c = pr.checks;
	return (
		<section className={styles.block} data-forge-pr={pr.number}>
			<div className={styles.row}>
				<Text className={styles.label}>{t("pr")}</Text>
				{pr.isDemo ? null : (
					<Button density="compact" hierarchy="tertiary" onClick={onRefresh}>
						{t("refresh")}
					</Button>
				)}
			</div>
			{pr.isDemo ? (
				<Text>
					#{pr.number} {pr.title}
				</Text>
			) : (
				<a className={styles.link} href={pr.url} rel="noreferrer" target="_blank">
					#{pr.number} {pr.title}
				</a>
			)}
			<Text className={styles.muted}>
				{pr.branch} · {pr.state.toLowerCase()} · {pr.mergeable.toLowerCase()}
				{pr.reviewDecision ? ` · ${pr.reviewDecision.toLowerCase().replace(/_/g, " ")}` : ""}
			</Text>
			<Text>
				{t("ci")} <span className={styles.positive}>✓{c.pass}</span>{" "}
				<span className={styles.negative}>✗{c.fail}</span> <span className={styles.warning}>◌{c.pending}</span>
				{c.failing.length ? <span className={styles.muted}> {t("failing", c.failing.join(", "))}</span> : null}
			</Text>
		</section>
	);
}

function RiskCard({ risk, result, pr }: { readonly risk: Risk; readonly result: string; readonly pr: Pr | null }) {
	const { t } = useMessages(messages);
	const isLowVerdict = parse.isLowRisk(risk.verdict);
	const isCurrent = parse.isOnHead(risk, pr);
	const head = pr?.headSha ?? "";
	const isLow = isLowVerdict && isCurrent;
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
			<ul className={styles.bullets}>
				{risk.bullets.map((b) => (
					<li className={/→ ok|: ok$|: none$/.test(b) ? styles.muted : undefined} key={b}>
						<Inline text={b} />
					</li>
				))}
			</ul>
			{risk.lookAt.length > 0 ? <Text className={styles.title}>{t("whereToLook")}</Text> : null}
			<ul className={styles.bullets}>
				{risk.lookAt.map((l) => (
					<li className={styles.warning} key={l}>
						<Inline text={l} />
					</li>
				))}
			</ul>
			{risk.revert !== "" ? <Text className={styles.negative}>{t("revert", risk.revert)}</Text> : null}
		</section>
	);
}

function ConfigView({ config }: { readonly config: Config }) {
	const { t } = useMessages(messages);
	return (
		<section className={styles.block} data-forge-config>
			<Text className={styles.label}>{t("project")}</Text>
			<Text className={styles.muted}>{config.root}</Text>
			<Text className={config.hasAgents ? styles.positive : styles.negative}>
				{config.hasAgents ? `✓ ${t("agents")}` : `✗ ${t("noAgents")}`}
			</Text>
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
							{s.isSet ? s.value : t("fallback", s.fallback)}
						</dd>
					</div>
				))}
			</dl>
		</section>
	);
}
