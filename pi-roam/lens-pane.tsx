// The lens pane: the session's transcript replayed through the shared lens modules, with the
// repository and the PR read on the session's machine. Checked-off findings and the demo live
// only in the pane.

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
import * as parse from "../lens/hooks/parse.ts";
import type { Finding, Model, Pr, Risk, Run } from "../lens/types/index.d.ts";
import { ForgeLens } from "./contract.ts";
import { replay } from "./lens/replay.ts";
import styles from "./lens.module.css";
import { messages } from "./messages.ts";
import { useBusy, useLensEntries } from "./transcript.ts";

const NO_READ = [] as const;

// The server's answer for `key`, asked again when the key changes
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

function useNow(ms: number): number {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), ms);
		return () => clearInterval(timer);
	}, [ms]);
	return now;
}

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

	// The repository: read as the pane opens, at each turn's end and on Refresh
	const turns = entries.kind === "ready" ? entries.turns : 0;
	const project = useLoad(lens && location ? `${turns}:${refreshes}` : undefined, (ctx) =>
		lens!.project({ at: location! }, ctx),
	);
	const repo = project?.value?.kind === "repository" ? project.value : undefined;
	const slug = parse.repoSlug(repo?.remote ?? null);

	const replayed = useMemo(() => (entries.kind === "ready" ? replay(entries.entries, slug) : null), [entries, slug]);
	const run = replayed?.model.run ?? null;
	// An open run's PR is read again every minute; an ended one's when the replay asks again and on Refresh
	const minute = run && !run.terminal ? Math.floor(now / 60_000) : 0;
	const wanted = replayed?.pr ?? null;
	const prKey =
		lens && location && wanted
			? `${wanted.number ?? "branch"}:${replayed?.prBump}:${refreshes}:${minute}:${turns}`
			: undefined;
	const pr = useLoad(prKey, (ctx) =>
		lens!.pr({ at: location!, ...(wanted?.number ? { number: wanted.number } : {}) }, ctx),
	);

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
		for (const id of toggled) m = model.toggleFinding(m, id);
		return m;
	}, [demoModel, replayed, pr, toggled, now]);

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
			if (!next.delete(id)) next.add(id);
			return next;
		});
	const github = slug ? `https://github.com/${slug}` : undefined;

	return (
		<div className={styles.lens} data-forge-lens>
			<Lens
				canSend={sender !== undefined && !playing}
				isSetUp={repo ? repo.hasAgents : null}
				issueUrl={github && !repo?.hasPlan ? (n) => `${github}/issues/${n}` : undefined}
				model={shown}
				now={now}
				onRefresh={refresh}
				onSend={sendText}
				onToggle={toggle}
				prWhy={pr?.value?.kind === "none" ? pr.value.why : pr?.error}
			/>
			<ErrorLine text={send.error} />
			<ErrorLine text={project?.error} />
			{location === null ? <Text className={styles.note}>{t("nowhere")}</Text> : null}
			{project?.value?.kind === "none" ? <Text className={styles.note}>{t("notRepository")}</Text> : null}
			{playing || shown.run === null ? (
				<div className={styles.actions}>
					<Button
						density="compact"
						hierarchy="tertiary"
						onClick={() => setDemoModel(playing ? null : demo.start(model.EMPTY, "", Date.now()))}
					>
						{playing ? t("demoStop") : t("demo")}
					</Button>
				</div>
			) : null}
		</div>
	);
}

// Forge's `code` spans drawn as code
function Inline({ text }: { readonly text: string }) {
	return text.split(/`([^`]+)`/).map((part, i) =>
		// biome-ignore lint/suspicious/noArrayIndexKey: the parts of one fixed text, in order
		i % 2 === 1 ? <code key={i}>{part}</code> : part,
	);
}

function Out({ href, children }: { readonly href: string | undefined; readonly children: ReactNode }) {
	return href ? (
		<a className={styles.link} href={href} rel="noreferrer" target="_blank">
			{children}
		</a>
	) : (
		<span>{children}</span>
	);
}

const STEP_MARK: Record<parse.StepState, string> = {
	now: "●",
	done: "✓",
	stopped: "!",
	composed: "✓",
	skipped: "–",
	todo: "○",
};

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

const tone = (name: string | undefined): string => (name ? (styles[name] ?? "") : "");

type LensProps = {
	readonly model: Model;
	readonly now: number;
	readonly canSend: boolean;
	// whether the repo has AGENTS.md; null until it is read
	readonly isSetUp: boolean | null;
	readonly prWhy: string | undefined;
	// an Issue's page, where the tracker is GitHub's
	readonly issueUrl: ((n: number) => string) | undefined;
	readonly onSend: (text: string) => void;
	readonly onToggle: (id: string) => void;
	readonly onRefresh: () => void;
};

// The run, where it came from and its PR; where it is and what's next; the verdict and the
// findings still open; then the flow and the timeline it went through
export function Lens(p: LensProps) {
	const { t } = useMessages(messages);
	const { model: m, now } = p;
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
	// a shell command (`! gh pr merge …`) is the person's own to run
	const sendable = next?.text.startsWith("/");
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
				<Origin issueUrl={p.issueUrl} run={run} />
				{m.pr ? (
					<PrLine onRefresh={p.onRefresh} pr={m.pr} />
				) : p.prWhy ? (
					<Text className={styles.muted}>{t("prNone", p.prWhy)}</Text>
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
						{p.canSend && sendable ? (
							<Button
								density="compact"
								hierarchy="secondary"
								onClick={() => p.onSend(next.text.trim())}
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

			{m.findings.length > 0 ? <Findings findings={m.findings} onToggle={p.onToggle} triage={m.triage} /> : null}

			<Pipeline isSetUp={p.isSetUp} model={m} />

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

function Origin({ run, issueUrl }: { readonly run: Run; readonly issueUrl: LensProps["issueUrl"] }) {
	const { t } = useMessages(messages);
	const origin = parse.originOf(run);
	if (origin === null || origin.kind === "pr") return null;
	return (
		<Text className={origin.kind === "text" ? styles.muted : undefined} data-forge-origin={origin.kind}>
			{t("from")}{" "}
			{origin.kind === "issue" ? (
				<Out href={issueUrl?.(origin.number)}>{t("issue", String(origin.number))}</Out>
			) : origin.kind === "plan" ? (
				<code>{origin.path}</code>
			) : (
				`“${origin.text}”`
			)}
		</Text>
	);
}

// Title, then branch, CI, mergeability and review decision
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

// The open findings to check off; the addressed ones folded with the skill's triage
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
	const rows = (list: readonly Finding[]) => (
		<ul className={styles.findings}>
			{list.map((f) => (
				<li className={f.isDone ? styles.done : undefined} key={f.id}>
					<label className={styles.finding}>
						<input checked={f.isDone} onChange={() => onToggle(f.id)} type="checkbox" />
						<span className={`${styles.severity} ${tone(f.isDone ? undefined : SEVERITY_TONE[f.severity])}`}>
							{f.severity}
						</span>
						<span>
							{f.file ? (
								<>
									<code>{f.file}</code>:{" "}
								</>
							) : null}
							<Inline text={f.text} />
						</span>
					</label>
				</li>
			))}
		</ul>
	);
	return (
		<section className={styles.block}>
			<Text className={styles.label}>{t("findings", String(open.length), String(findings.length))}</Text>
			{open.length > 0 ? rows(open) : null}
			{done.length > 0 ? (
				<details className={styles.fold}>
					<summary>{t("addressed", String(done.length))}</summary>
					{triage.map((line) => (
						<Text className={styles.muted} key={line}>
							{line}
						</Text>
					))}
					{rows(done)}
				</details>
			) : null}
		</section>
	);
}

function Pipeline({ model: m, isSetUp }: { readonly model: Model; readonly isSetUp: boolean | null }) {
	const { t } = useMessages(messages);
	const run = m.run;
	const isShip = run?.skill === "ship";
	const issue = parse.issueOf(run);
	const last = model.lastState(m);
	return (
		<section className={styles.block}>
			<Text className={styles.label}>
				{t("pipeline")}
				{isShip ? <span className={styles.muted}> {t("composedNote")}</span> : null}
			</Text>
			<ol className={styles.pipeline}>
				{parse.pipelineFor(parse.currentStep(run), isSetUp).map((s) => {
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
							<span>{STEP_MARK[st]}</span>
							<span>{bar}</span>
							<span>{s}</span>
							<span className={styles.muted}>{note}</span>
						</li>
					);
				})}
			</ol>
		</section>
	);
}

// Low risk only when judged so on the PR's head; where to look, and the checks behind the
// verdict folded, those that found something first
function RiskCard({ risk, result, pr }: { readonly risk: Risk; readonly result: string; readonly pr: Pr | null }) {
	const { t } = useMessages(messages);
	const isLowVerdict = parse.isLowRisk(risk.verdict);
	const isCurrent = parse.isOnHead(risk, pr);
	const head = pr?.headSha ?? "";
	const loud = risk.bullets.filter((b) => !parse.isQuietRisk(b));
	const quiet = risk.bullets.filter(parse.isQuietRisk);
	return (
		<section
			className={`${styles.risk} ${isLowVerdict && isCurrent ? styles.riskLow : styles.riskReview}`}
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
			{risk.bullets.length > 0 ? (
				<details className={styles.fold}>
					<summary>{t("why", String(loud.length), String(risk.bullets.length))}</summary>
					<ul className={styles.bullets}>
						{[...loud, ...quiet].map((b) => (
							<li className={parse.isQuietRisk(b) ? styles.muted : undefined} key={b}>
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
