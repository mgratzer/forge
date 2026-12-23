// What follows a forge run outside the pane: the opener, which opens the pane beside the transcript when a run starts
// (once per run on this browser, as Claude Code's lens does: a pane the person closes stays closed for that run), and
// the header item (`SessionParts`, slot `header`, shown where the session has its own header): one line of where the
// run is (Claude Code's status line), a press opening the pane. Both read the entries the pane reads, once.

import { Button } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { useHeld } from "@earendil-works/pi-roam/v1/web";
import {
	type SessionPartProps,
	type SideCommandsProps,
	useSessionSide,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useEffectEvent, useMemo } from "react";
import * as model from "../lens/hooks/model.ts";
import type { Model } from "../lens/types/index.d.ts";
import { LensPane } from "./contract.web.ts";
import { replay } from "./lens/replay.ts";
import styles from "./lens.module.css";
import { useBusy, useLensEntries } from "./transcript.ts";

/** How long after its start an ended run still opens the pane. */
const FRESH_MS = 15 * 60_000;

/** Reads nothing: the feed's Read alone. */
const NO_READ = [] as const;

/** Whether this browser opened the pane for the run started at `at` already; marks it so. */
function openedBefore(key: string): boolean {
	try {
		if (localStorage.getItem(key) !== null) return true;
		localStorage.setItem(key, "1");
	} catch {
		// No storage: open it every time a run is found.
	}
	return false;
}

/** The lens's model of `session`'s conversation `conversation`, without the machine's reads; `null` while loading. */
function useRunModel(session: SessionId, conversation: ConversationKey): Model | null {
	const feed = useHeld(AgentConversation, { session, conversation }, NO_READ);
	const reader = feed.kind === "ready" ? feed.held.can.read : undefined;
	const busy = useBusy(session, conversation);
	const entries = useLensEntries(session, conversation, reader, busy);
	return useMemo(() => (entries.kind === "ready" ? replay(entries.entries, "").model : null), [entries]);
}

/**
 * The pane's opener (the side entry's `commands`, mounted wherever a session shows with its area): opens the pane
 * when a run starts, once per run on this browser. Draws nothing.
 */
export function LensOpener({ session, conversation, open }: SideCommandsProps<undefined>) {
	const run = useRunModel(session, conversation)?.run ?? null;
	// A run still going, or one that ended a moment ago: an old run found as the session opens doesn't pop up.
	const fresh = run !== null && (run.terminal === null || Date.now() - run.startedAt < FRESH_MS);
	const startedAt = fresh ? run?.startedAt : undefined;
	const show = useEffectEvent(() => open(undefined, { focus: false }));
	useEffect(() => {
		if (startedAt === undefined) return;
		if (openedBefore(`mgratzer.forge:opened:${session}:${conversation}:${startedAt}`)) return;
		show();
	}, [startedAt, session, conversation]);
	return null;
}

/** The header item: where the run is, in one line; a press opens the pane. */
export function LensChip({ session, conversation }: SessionPartProps) {
	const m = useRunModel(session, conversation);
	const side = useSessionSide();
	const run = m?.run ?? null;
	if (m === null || run === null) return null;
	const text = model.statusText(m) ?? "";
	return (
		<Button
			className={styles.chip}
			data-forge-chip
			density="compact"
			hierarchy="tertiary"
			onClick={() => side?.open(LensPane)}
			title={text}
		>
			{text}
		</Button>
	);
}
