// The conversation's entries as the lens reads them (`useLensEntries`): the newest `MAX_ENTRIES` read once as the pane
// opens, newest page first, then the ones after the last read, again and again while the agent works and once more as
// its turn ends. Each entry is kept slim: the text parts, the tool calls' arguments the lens reads, a result's text cut
// at a bound. Nothing is kept beyond the pane.

import type { Context, SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { type Access, useAction } from "@earendil-works/pi-roam/v1/web";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { useCallback, useEffect, useEffectEvent, useMemo, useSyncExternalStore } from "react";
import { commandOf, type LensEntry } from "./lens/replay.ts";

/** How far back the lens reads: a long forge run with its waits and rounds fits. */
const MAX_ENTRIES = 2000;

/** How often it reads new entries while the agent works. */
const BUSY_POLL_MS = 2500;

/** How often it looks while the agent is idle: another person's send starts a run it then follows. */
const IDLE_POLL_MS = 20_000;

/** What a tool result's text keeps: enough for `gh pr create`'s URL and a reviewer's findings. */
const RESULT_MAX = 64 * 1024;

/** A conversation's reader: `entries` pages of Durable's entries. */
type Reader = Access<typeof AgentConversation, "read">;

/** An entry id as `entries` takes it (Durable's brand). */
type EntryId = NonNullable<Parameters<Reader["entries"]>[0]["minEntry"]>;

/** One page's worth (the method's bound). */
const PAGE = 100;

type Part = { readonly type: string; readonly [key: string]: unknown };

/** Only text parts, each cut at `max`. */
function texts(content: unknown, max: number): string | Part[] {
	if (typeof content === "string") return content.slice(0, max);
	if (!Array.isArray(content)) return [];
	return (content as Part[])
		.filter((part) => part.type === "text" && typeof part.text === "string")
		.map((part) => ({ type: "text", text: (part.text as string).slice(0, max) }));
}

/** A tool call with only what the lens reads of it: a command, a script, a path. */
function slimCall(part: Part): Part {
	const args = (part.arguments ?? {}) as Record<string, unknown>;
	const name = String(part.name ?? "");
	const kept: Record<string, unknown> = {};
	const command = commandOf({ name, arguments: args });
	if (command) kept[name === "codemode" ? "code" : "command"] = command;
	if (typeof args.path === "string") kept.path = args.path;
	return { type: "toolCall", id: String(part.id ?? ""), name, arguments: kept };
}

/** An entry as the lens keeps it (see the file's head). */
export function slim(raw: unknown): LensEntry {
	const entry = raw as { id: number; kind: string; model?: readonly Record<string, unknown>[] };
	const model = (entry.model ?? []).flatMap((message): unknown[] => {
		switch (message.role) {
			case "user":
				return [{ role: "user", content: texts(message.content, RESULT_MAX), timestamp: message.timestamp }];
			case "assistant": {
				const content = Array.isArray(message.content) ? (message.content as Part[]) : [];
				const kept = content.flatMap((part): Part[] => {
					if (part.type === "text") return [{ type: "text", text: String(part.text ?? "") }];
					if (part.type === "toolCall") return [slimCall(part)];
					return [];
				});
				return [{ role: "assistant", content: kept, stopReason: message.stopReason, timestamp: message.timestamp }];
			}
			case "toolResult": {
				const nested = message.nestedCalls as { calls?: Part[] } | undefined;
				return [
					{
						role: "toolResult",
						toolCallId: message.toolCallId,
						toolName: message.toolName,
						content: texts(message.content, RESULT_MAX),
						isError: message.isError === true,
						nestedCalls: { calls: (nested?.calls ?? []).map((c) => ({ name: c.name, status: c.status })) },
						timestamp: message.timestamp,
					},
				];
			}
			default:
				return [];
		}
	});
	return { id: entry.id, kind: entry.kind, model };
}

/** The newest entries, up to `MAX_ENTRIES`, oldest first. */
async function newest(reader: Reader, ctx: Context): Promise<LensEntry[]> {
	const pages: LensEntry[][] = [];
	let before: number | undefined;
	let count = 0;
	for (;;) {
		const page = await reader.entries(
			{ order: "descending", limit: PAGE, ...(before === undefined ? {} : { maxEntry: before as EntryId }) },
			ctx,
		);
		const items = page.items.map(slim);
		pages.push(items);
		count += items.length;
		const oldest = items.at(-1);
		if (!page.more || oldest === undefined || oldest.id <= 1 || count >= MAX_ENTRIES) break;
		before = oldest.id - 1;
	}
	return pages.flat().reverse();
}

/** The entries after `after`, oldest first. */
async function since(reader: Reader, after: number, ctx: Context): Promise<LensEntry[]> {
	const out: LensEntry[] = [];
	let from = after + 1;
	for (;;) {
		const page = await reader.entries({ order: "ascending", limit: PAGE, minEntry: from as EntryId }, ctx);
		const items = page.items.map(slim);
		out.push(...items);
		const last = items.at(-1);
		if (!page.more || last === undefined) break;
		from = last.id + 1;
	}
	return out;
}

/** What the session's agent thing reads for the busy mark: its conversations and their runs. */
const CONVERSATIONS = ["conversations"] as const;

/** Whether `session`'s conversation `conversation` is working now. */
export function useBusy(session: SessionId, conversation: ConversationKey): boolean {
	const agent = useSessionAgent(session, CONVERSATIONS);
	const rows = agent.kind === "ready" ? agent.held.data.conversations.rows : undefined;
	return rows?.find((row) => row.conversation === conversation)?.run.kind === "busy";
}

/** The entries the lens reads: loading, failed, or the entries so far (`turns` counts the turn ends it saw). */
export type LensEntries =
	| { readonly kind: "loading" }
	| { readonly kind: "failed"; readonly error: string }
	| { readonly kind: "ready"; readonly entries: readonly LensEntry[]; readonly turns: number };

/** A conversation's entries as the page holds them once, for every part reading them (the pane and the header). */
type Store = {
	state: LensEntries;
	/** The newest entry read; 0 before the first read. */
	last: number;
	reading: boolean;
	lastRead: number;
	busy: boolean;
	turns: number;
	users: number;
	readonly listeners: Set<() => void>;
};

/** The stores by session and conversation: one read loop however many parts show the same conversation. */
const stores = new Map<string, Store>();

/** The least time between two reads the timers ask for (each part has its own timer). */
const MIN_GAP_MS = 1500;

function storeOf(key: string): Store {
	let store = stores.get(key);
	if (store === undefined) {
		store = {
			state: { kind: "loading" },
			last: 0,
			reading: false,
			lastRead: 0,
			busy: false,
			turns: 0,
			users: 0,
			listeners: new Set(),
		};
		stores.set(key, store);
	}
	return store;
}

function publish(store: Store, state: LensEntries): void {
	store.state = state;
	for (const listener of store.listeners) listener();
}

/** Reads what is new through `reader` (`overlap`: a part's action, which gives the call its context). */
async function readInto(
	store: Store,
	reader: Reader,
	overlap: ReturnType<typeof useAction>["overlap"],
	forced: boolean,
): Promise<void> {
	if (store.reading || (!forced && Date.now() - store.lastRead < MIN_GAP_MS)) return;
	store.reading = true;
	const first = store.last === 0;
	const result = await overlap((ctx) => (first ? newest(reader, ctx) : since(reader, store.last, ctx)));
	store.reading = false;
	store.lastRead = Date.now();
	if (result.kind === "failed") {
		if (first) publish(store, { kind: "failed", error: result.error });
		return;
	}
	if (result.kind !== "done") return;
	const added = result.value;
	const prev = store.state;
	if (added.length === 0 && !first && prev.kind === "ready" && prev.turns === store.turns) return;
	store.last = added.at(-1)?.id ?? store.last;
	publish(store, {
		kind: "ready",
		entries: prev.kind === "ready" && !first ? [...prev.entries, ...added] : added,
		turns: store.turns,
	});
}

/**
 * Session `session`'s conversation `conversation`'s entries through `reader`, followed (see the file's head), shared by
 * every part showing the same conversation on the page.
 */
export function useLensEntries(
	session: SessionId,
	conversation: ConversationKey,
	reader: Reader | undefined,
	busy: boolean,
): LensEntries & { refresh: () => void } {
	const action = useAction();
	const key = `${session}\n${conversation}`;
	const store = useMemo(() => storeOf(key), [key]);
	const state = useSyncExternalStore(
		useCallback(
			(listener: () => void) => {
				store.listeners.add(listener);
				return () => store.listeners.delete(listener);
			},
			[store],
		),
		() => store.state,
	);
	const read = useEffectEvent((forced: boolean) => {
		if (reader !== undefined) void readInto(store, reader, action.overlap, forced);
	});
	// The last part to leave drops what was read: the next one reads anew.
	useEffect(() => {
		store.users += 1;
		return () => {
			store.users -= 1;
			if (store.users === 0) stores.delete(key);
		};
	}, [store, key]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: a reader arriving is what starts the first read.
	useEffect(() => read(store.last === 0), [reader, store]);
	// Busy: read every few seconds. Its end: read once more, the answer is in. Idle: look now and then.
	useEffect(() => {
		if (store.busy && !busy) {
			store.turns += 1;
			read(true);
		}
		store.busy = busy;
		const timer = setInterval(() => read(false), busy ? BUSY_POLL_MS : IDLE_POLL_MS);
		return () => clearInterval(timer);
	}, [busy, store]);
	const refresh = useCallback(() => read(true), []);
	return { ...state, refresh };
}
