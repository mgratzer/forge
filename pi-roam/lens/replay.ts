// The lens's model from a conversation's transcript. Claude Code's lens follows hooks as they fire; on Pi Roam the
// transcript is the record of the same events (a typed `/forge-…` command, a skill's file read, the status call a skill
// writes into its bash command, a reviewer's report, the final answer), so the pane replays its entries through the
// same pure transitions (`model.ts`) whenever new ones arrive. Pure: entries in, a model out.

import * as model from "../../lens/hooks/model.ts";
import * as parse from "../../lens/hooks/parse.ts";
import type { Model } from "../../lens/types/index.d.ts";

/** A text part, the one content part the lens reads. */
type TextPart = { readonly type: "text"; readonly text: string };

/** A tool call in an answer (pi-ai's `ToolCall`). */
export type ToolCallPart = {
	readonly type: "toolCall";
	readonly id: string;
	readonly name: string;
	readonly arguments: Readonly<Record<string, unknown>>;
};

/** A call a tool made while it ran (a code mode script's `tools.bash(...)`), arguments omitted past a bound. */
type NestedCall = {
	readonly name: string;
	readonly arguments?: Readonly<Record<string, unknown>>;
	readonly status: "ok" | "error" | "unfinished";
};

/** The messages of an entry the lens reads (pi-ai's, narrowed to what it uses). */
export type LensMessage =
	| {
			readonly role: "user";
			readonly content: string | readonly { readonly type: string }[];
			readonly timestamp: number;
	  }
	| {
			readonly role: "assistant";
			readonly content: readonly { readonly type: string }[];
			readonly stopReason?: string;
			readonly timestamp: number;
	  }
	| {
			readonly role: "toolResult";
			readonly toolCallId: string;
			readonly toolName: string;
			readonly content: readonly { readonly type: string }[];
			readonly isError: boolean;
			readonly nestedCalls?: { readonly calls: readonly NestedCall[] };
			readonly timestamp: number;
	  }
	| { readonly role: "system"; readonly timestamp?: number };

/** A transcript entry (Durable's `EntryRecord`, narrowed): its id, kind and the messages it adds. */
export type LensEntry = { readonly id: number; readonly kind: string; readonly model?: readonly unknown[] };

/** The PR the pane should read: the one numbered, the branch's (`number: null`), or none. */
export type PrWanted = { readonly number: number | null } | null;

/** What a replay gives the pane: the model, the PR to read, and a count that rises whenever the PR may have changed. */
export type Replayed = { readonly model: Model; readonly pr: PrWanted; readonly prBump: number };

/** What a replay carries between entries besides the model. */
type Walk = { m: Model; pr: PrWanted; prBump: number; calls: Map<string, ToolCallPart> };

/** The tools whose text holds commands: Pi Roam's bash, and a code mode script calling it. */
const COMMAND_TOOLS = new Set(["bash", "codemode"]);

/** The PR a model asks for now: a known number stays known when a later ask names none. */
function ask(w: Walk, n: number | null): void {
	w.pr = { number: n ?? w.pr?.number ?? null };
	w.prBump += 1;
	// The model knows it too: a guard or land run on the same PR continues the run before (`model.startRun`).
	w.m = model.askPr(w.m, w.pr.number);
}

/** The text of a message's text parts, joined. */
function textOf(content: string | readonly { readonly type: string }[]): string {
	if (typeof content === "string") return content;
	return content
		.filter((part): part is TextPart => part.type === "text" && typeof (part as TextPart).text === "string")
		.map((part) => part.text)
		.join("\n");
}

/** The command text of a call: bash's `command`, a script's `code`; '' for any other tool. */
export function commandOf(call: { readonly name: string; readonly arguments?: Readonly<Record<string, unknown>> }) {
	if (!COMMAND_TOOLS.has(call.name)) return "";
	const text = call.arguments?.command ?? call.arguments?.code;
	return typeof text === "string" ? text : "";
}

/** The path a read reads, '' for any other call. */
function readPath(call: { readonly name: string; readonly arguments?: Readonly<Record<string, unknown>> }): string {
	const path = call.name === "read" ? call.arguments?.path : undefined;
	return typeof path === "string" ? path : "";
}

/** An input's sender kind (`<sender kind="…" …/>`), its said text and the blocks after it. */
export function splitInput(text: string): { sender: string; said: string; blocks: string } {
	let rest = text;
	const sender = /^\s*<sender [^>]*?kind="([^"]*)"[^>]*\/>\s*/.exec(rest);
	if (sender) rest = rest.slice(sender[0].length);
	// What people said to each other since the agent last heard: context, not the input.
	rest = rest.replace(/^\s*<chat>[\s\S]*?<\/chat>\s*/, "");
	const at = rest.search(/<(?:mention|skill)\b/);
	return {
		sender: sender?.[1] ?? "",
		said: (at < 0 ? rest : rest.slice(0, at)).trim(),
		blocks: at < 0 ? "" : rest.slice(at),
	};
}

/**
 * The forge skill an input starts, and its arguments: a `/forge-…` command (typed, or a prompt template that keeps
 * the command as its first line), else a forge skill mentioned with `@` (its `<skill>` block follows the said text).
 */
export function inputSkill(said: string, blocks: string): { skill: string; args: string; typed: boolean } | null {
	const first = said.split("\n")[0] ?? "";
	const cmd = parse.forgeCommand(first);
	if (cmd) return { ...cmd, typed: true };
	const mentioned = /<skill name="([^"]+)"/.exec(blocks)?.[1];
	const skill = mentioned ? parse.skillName(mentioned) : null;
	if (!skill) return null;
	const args = said.replace(new RegExp(`@(?:[\\w-]+:)?forge-${skill}\\b`, "g"), " ").trim();
	return { skill, args, typed: false };
}

/** The forge skill whose `SKILL.md` a path reads (`…/forge-review/SKILL.md` → `review`), any forge skill. */
const skillFileOf = (path: string): string | null => /(?:^|\/)forge-([\w-]+)\/SKILL\.md$/.exec(path)?.[1] ?? null;

/** An open run, real: what a read of a skill file moves on rather than starts. */
const isOpen = (m: Model): boolean => !!m.run && !m.run.isDemo && !m.run.terminal;

function onUser(w: Walk, text: string, at: number): void {
	const { sender, said, blocks } = splitInput(text);
	// A subagent's report (a reviewer's findings), or another agent of this session writing in.
	if (sender === "subagent" || sender === "conversation") {
		w.m = model.withReviewFindings(w.m, parse.findings(said));
		return;
	}
	const started = inputSkill(said, blocks);
	if (!started) return;
	w.m = started.typed
		? model.startRun(w.m, started.skill, started.args, at)
		: model.enterSkill(w.m, started.skill, started.args, at);
	// A run of its own forgets the PR before; one continuing it (its journey's start kept) reads the same PR.
	if (w.m.run?.startedAt === at) w.pr = null;
	if (w.m.want.pr !== null || w.m.want.isBranchPr) ask(w, w.m.want.pr);
}

/** What a call says as it starts: a skill file read, the stage starts a status call reports. */
function onCall(w: Walk, call: ToolCallPart, at: number): void {
	const path = readPath(call);
	const command = commandOf(call);
	const file = path ? skillFileOf(path) : null;
	if (file && !isOpen(w.m) && parse.skillName(`forge-${file}`)) {
		// The model loaded a forge skill on its own: that starts its run, as the Skill tool does on Claude Code.
		w.m = model.enterSkill(w.m, file, "", at);
		if (w.m.want.pr !== null || w.m.want.isBranchPr) ask(w, w.m.want.pr);
	} else {
		// A ship run reading a later composed step's file (read, `cat`, or a script's read) has moved into it.
		const step = parse.skillStep(path || command);
		if (step) w.m = model.readSkill(w.m, step);
	}
	// A stage start counts at once, so a long wait shows while it runs; a terminal state only once it succeeded.
	for (const line of parse.statusCalls(command)) {
		if (!parse.TERMINAL.includes(line.state)) w.m = model.applyStatus(w.m, line.state, line.detail, at);
	}
}

/** What a call's result says: its terminal states, a PR it opened, a reviewer's findings. */
function onResult(
	w: Walk,
	call: ToolCallPart | undefined,
	result: Extract<LensMessage, { role: "toolResult" }>,
	slug: string,
) {
	const at = result.timestamp;
	const command = call ? commandOf(call) : "";
	const text = textOf(result.content);
	// A script's bash calls that failed: their terminal states didn't happen either.
	const nestedFailed = (result.nestedCalls?.calls ?? []).some((c) => c.name === "bash" && c.status !== "ok");
	if (!result.isError && !nestedFailed) {
		for (const line of parse.statusCalls(command)) {
			if (parse.TERMINAL.includes(line.state)) w.m = model.applyStatus(w.m, line.state, line.detail, at);
		}
	}
	if (/(?:^|[;&|(\n]\s*|["'`])gh pr create\b/.test(command)) {
		const url = parse.prUrl(text, slug);
		if (url && w.m.run) ask(w, url.number);
	}
	if (parse.isPrCommand(command) && w.m.run) ask(w, null);
	// A reviewer subagent's answer, read through a subagent tool or a script waiting on one.
	const name = result.toolName;
	if (name.includes("subagent") || (name === "codemode" && /subagents/.test(command))) {
		w.m = model.withReviewFindings(w.m, parse.findings(text));
	}
}

function onAnswer(w: Walk, message: Extract<LensMessage, { role: "assistant" }>, slug: string): void {
	const calls = message.content.filter((part): part is ToolCallPart => part.type === "toolCall");
	for (const call of calls) {
		w.calls.set(call.id, call);
		onCall(w, call, message.timestamp);
	}
	// A turn's answer: the message that calls no tool. It may carry a ## Risk section, a Result line, findings.
	if (calls.length === 0 && message.stopReason !== "error" && message.stopReason !== "aborted") {
		const text = textOf(message.content);
		if (!text) return;
		w.m = model.afterTurn(w.m, text, message.timestamp);
		const url = parse.prUrl(text, slug);
		if (w.m.run && url && w.pr?.number !== url.number) ask(w, url.number);
		else if (model.isLive(w.m)) w.prBump += 1;
	}
}

/** Entries no run reads: a context reset's or compaction's summary retells what happened, it doesn't happen again. */
const isRetelling = (kind: string): boolean => /compaction|reset|handoff/i.test(kind);

/**
 * The model the entries add up to, oldest first, from `base` (`model.EMPTY`). `slug` is the session's repository
 * (owner/repo, lowercased): PR links are followed only into it.
 */
export function replay(entries: readonly LensEntry[], slug: string, base: Model = model.EMPTY): Replayed {
	const w: Walk = { m: base, pr: null, prBump: 0, calls: new Map() };
	for (const entry of entries) {
		if (isRetelling(entry.kind)) continue;
		for (const raw of entry.model ?? []) {
			const message = raw as LensMessage;
			switch (message.role) {
				case "user":
					onUser(w, textOf(message.content), message.timestamp);
					break;
				case "assistant":
					onAnswer(w, message, slug);
					break;
				case "toolResult":
					onResult(w, w.calls.get(message.toolCallId), message, slug);
					break;
			}
		}
	}
	return { model: w.m, pr: w.m.run ? w.pr : null, prBump: w.prBump };
}
