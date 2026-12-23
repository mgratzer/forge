// The lens's model from a transcript. Claude Code's lens follows hooks as they fire; here the
// transcript records the same events (a typed /forge-… command, a skill file read, a status call
// in a bash command, a reviewer's report, the answer), replayed through the same transitions.

import * as model from "../../lens/hooks/model.ts";
import * as parse from "../../lens/hooks/parse.ts";
import type { Model } from "../../lens/types/index.d.ts";

type TextPart = { readonly type: "text"; readonly text: string };

// pi-ai's message shapes, narrowed to what the lens reads
export type ToolCallPart = {
	readonly type: "toolCall";
	readonly id: string;
	readonly name: string;
	readonly arguments: Readonly<Record<string, unknown>>;
};

// A call a code mode script made, as its result records it
type NestedCall = { readonly name: string; readonly status: "ok" | "error" | "unfinished" };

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
	  };

// Durable's EntryRecord, narrowed
export type LensEntry = { readonly id: number; readonly kind: string; readonly model?: readonly unknown[] };

// The PR to read: numbered, the branch's (number: null), or none
export type PrWanted = { readonly number: number | null } | null;

// prBump rises whenever the PR may have changed
export type Replayed = { readonly model: Model; readonly pr: PrWanted; readonly prBump: number };

type Walk = { m: Model; pr: PrWanted; prBump: number; calls: Map<string, ToolCallPart> };

const COMMAND_TOOLS = new Set(["bash", "codemode"]);

// A known number stays known when a later ask names none
function ask(w: Walk, n: number | null): void {
	w.pr = { number: n ?? w.pr?.number ?? null };
	w.prBump += 1;
	// the model knows it too: a guard or land run on it continues the run before
	w.m = model.askPr(w.m, w.pr.number);
}

function textOf(content: string | readonly { readonly type: string }[]): string {
	if (typeof content === "string") return content;
	return content
		.filter((part): part is TextPart => part.type === "text" && typeof (part as TextPart).text === "string")
		.map((part) => part.text)
		.join("\n");
}

// bash's command, a script's code; '' for any other tool
export function commandOf(call: { readonly name: string; readonly arguments?: Readonly<Record<string, unknown>> }) {
	if (!COMMAND_TOOLS.has(call.name)) return "";
	const text = call.arguments?.command ?? call.arguments?.code;
	return typeof text === "string" ? text : "";
}

function readPath(call: { readonly name: string; readonly arguments?: Readonly<Record<string, unknown>> }): string {
	const path = call.name === "read" ? call.arguments?.path : undefined;
	return typeof path === "string" ? path : "";
}

// An input's sender kind, its said text and the mention blocks after it
export function splitInput(text: string): { sender: string; said: string; blocks: string } {
	let rest = text;
	const sender = /^\s*<sender [^>]*?kind="([^"]*)"[^>]*\/>\s*/.exec(rest);
	if (sender) rest = rest.slice(sender[0].length);
	// what people said to each other meanwhile: context, not the input
	rest = rest.replace(/^\s*<chat>[\s\S]*?<\/chat>\s*/, "");
	const at = rest.search(/<(?:mention|skill)\b/);
	return {
		sender: sender?.[1] ?? "",
		said: (at < 0 ? rest : rest.slice(0, at)).trim(),
		blocks: at < 0 ? "" : rest.slice(at),
	};
}

// The forge skill an input starts: a /forge-… command (typed, or a template's first line), else
// a forge skill mentioned with @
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

// …/forge-review/SKILL.md → review
const skillFileOf = (path: string): string | null => /(?:^|\/)forge-([\w-]+)\/SKILL\.md$/.exec(path)?.[1] ?? null;

const isOpen = (m: Model): boolean => !!m.run && !m.run.isDemo && !m.run.terminal;

function onUser(w: Walk, text: string, at: number): void {
	const { sender, said, blocks } = splitInput(text);
	// a subagent's report (a reviewer's findings), or another agent of this session
	if (sender === "subagent" || sender === "conversation") {
		w.m = model.withReviewFindings(w.m, parse.findings(said));
		return;
	}
	const started = inputSkill(said, blocks);
	if (!started) return;
	w.m = started.typed
		? model.startRun(w.m, started.skill, started.args, at)
		: model.enterSkill(w.m, started.skill, started.args, at);
	// a run of its own forgets the PR before; one continuing it keeps it
	if (w.m.run?.startedAt === at) w.pr = null;
	if (w.m.want.pr !== null || w.m.want.isBranchPr) ask(w, w.m.want.pr);
}

function onCall(w: Walk, call: ToolCallPart, at: number): void {
	const path = readPath(call);
	const command = commandOf(call);
	const file = path ? skillFileOf(path) : null;
	if (file && !isOpen(w.m) && parse.skillName(`forge-${file}`)) {
		// the model loaded a forge skill itself, as the Skill tool does on Claude Code
		w.m = model.enterSkill(w.m, file, "", at);
		if (w.m.want.pr !== null || w.m.want.isBranchPr) ask(w, w.m.want.pr);
	} else {
		// a ship run reading a later composed step's file has moved into it
		const step = parse.skillStep(path || command);
		if (step) w.m = model.readSkill(w.m, step);
	}
	// a stage start counts at once, so a long wait shows while it runs; a terminal state once it succeeded
	for (const line of parse.statusCalls(command)) {
		if (!parse.TERMINAL.includes(line.state)) w.m = model.applyStatus(w.m, line.state, line.detail, at);
	}
}

function onResult(
	w: Walk,
	call: ToolCallPart | undefined,
	result: Extract<LensMessage, { role: "toolResult" }>,
	slug: string,
) {
	const at = result.timestamp;
	const command = call ? commandOf(call) : "";
	const text = textOf(result.content);
	// a script's failed bash call reported no terminal state either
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
	// a reviewer subagent's answer, through a subagent tool or a script waiting on one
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
	// the turn's answer, calling no tool: a ## Risk section, a Result line, findings
	if (calls.length === 0 && message.stopReason !== "error" && message.stopReason !== "aborted") {
		const text = textOf(message.content);
		if (!text) return;
		w.m = model.afterTurn(w.m, text, message.timestamp);
		const url = parse.prUrl(text, slug);
		if (w.m.run && url && w.pr?.number !== url.number) ask(w, url.number);
		else if (model.isLive(w.m)) w.prBump += 1;
	}
}

// A compaction's or handoff's summary retells what happened; it doesn't happen again
const isRetelling = (kind: string): boolean => /compaction|reset|handoff/i.test(kind);

// The model the entries add up to, oldest first; PR links are followed only into `slug`
// (owner/repo, lowercased)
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
