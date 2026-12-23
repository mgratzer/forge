// The conversation's entries the lens replays: the newest MAX_ENTRIES once, then the new ones
// while the agent works and once more as its turn ends. Each is kept slim: text parts, the
// arguments the lens reads, results cut at RESULT_MAX. One store per conversation on the page,
// shared by the pane and the opener.

import type { Context, SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { type Access, useAction } from "@earendil-works/pi-roam/v1/web";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { useCallback, useEffect, useEffectEvent, useMemo, useSyncExternalStore } from "react";
import { commandOf, type LensEntry } from "./lens/replay.ts";

// A long forge run with its waits and rounds fits
const MAX_ENTRIES = 2000;

const BUSY_POLL_MS = 2500;

// Idle, it still looks now and then: another person's send can start a run
const IDLE_POLL_MS = 20_000;

// Enough for gh pr create's URL and a reviewer's findings
const RESULT_MAX = 64 * 1024;

type Reader = Access<typeof AgentConversation, "read">;

type EntryId = NonNullable<Parameters<Reader["entries"]>[0]["minEntry"]>;

// The most `entries` answers at once
const PAGE = 100;

type Part = { readonly type: string; readonly [key: string]: unknown };

function texts(content: unknown, max: number): string | Part[] {
	if (typeof content === "string") return content.slice(0, max);
	if (!Array.isArray(content)) return [];
	return (content as Part[])
		.filter((part) => part.type === "text" && typeof part.text === "string")
		.map((part) => ({ type: "text", text: (part.text as string).slice(0, max) }));
}

function slimCall(part: Part): Part {
	const args = (part.arguments ?? {}) as Record<string, unknown>;
	const name = String(part.name ?? "");
	const kept: Record<string, unknown> = {};
	const command = commandOf({ name, arguments: args });
	if (command) kept[name === "codemode" ? "code" : "command"] = command;
	if (typeof args.path === "string") kept.path = args.path;
	return { type: "toolCall", id: String(part.id ?? ""), name, arguments: kept };
}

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

// The newest entries, oldest first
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

const CONVERSATIONS = ["conversations"] as const;

export function useBusy(session: SessionId, conversation: ConversationKey): boolean {
	const agent = useSessionAgent(session, CONVERSATIONS);
	const rows = agent.kind === "ready" ? agent.held.data.conversations.rows : undefined;
	return rows?.find((row) => row.conversation === conversation)?.run.kind === "busy";
}

// `turns` counts the turn ends seen: what re-reads the repository and the PR
export type LensEntries =
	| { readonly kind: "loading" }
	| { readonly kind: "failed"; readonly error: string }
	| { readonly kind: "ready"; readonly entries: readonly LensEntry[]; readonly turns: number };

type Store = {
	state: LensEntries;
	// the newest entry read; 0 before the first read
	last: number;
	reading: boolean;
	lastRead: number;
	busy: boolean;
	turns: number;
	users: number;
	readonly listeners: Set<() => void>;
};

const stores = new Map<string, Store>();

// Each part has its own timer: their reads come no closer than this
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
	// the last part to leave drops what was read
	useEffect(() => {
		store.users += 1;
		return () => {
			store.users -= 1;
			if (store.users === 0) stores.delete(key);
		};
	}, [store, key]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: a reader arriving starts the first read
	useEffect(() => read(store.last === 0), [reader, store]);
	// busy: read every few seconds; its end: once more, for the answer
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
