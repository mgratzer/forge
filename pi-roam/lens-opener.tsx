// Opens the pane beside the transcript when a run starts, once per run on this browser, so a
// pane closed during a run stays closed. Mounted wherever a session shows its side area.

import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { useHeld } from "@earendil-works/pi-roam/v1/web";
import type { SideCommandsProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useEffectEvent, useMemo } from "react";
import type { Run } from "../lens/types/index.d.ts";
import { replay } from "./lens/replay.ts";
import { useBusy, useLensEntries } from "./transcript.ts";

// An ended run found when the session opens pops up only this soon after it started
const FRESH_MS = 15 * 60_000;

const NO_READ = [] as const;

function openedBefore(key: string): boolean {
	try {
		if (localStorage.getItem(key) !== null) return true;
		localStorage.setItem(key, "1");
	} catch {
		// no storage: open it every time
	}
	return false;
}

function useRun(session: SessionId, conversation: ConversationKey): Run | null {
	const feed = useHeld(AgentConversation, { session, conversation }, NO_READ);
	const reader = feed.kind === "ready" ? feed.held.can.read : undefined;
	const entries = useLensEntries(session, conversation, reader, useBusy(session, conversation));
	return useMemo(() => (entries.kind === "ready" ? replay(entries.entries, "").model.run : null), [entries]);
}

export function LensOpener({ session, conversation, open }: SideCommandsProps<undefined>) {
	const run = useRun(session, conversation);
	const fresh = run !== null && (run.terminal === null || Date.now() - run.startedAt < FRESH_MS);
	const startedAt = fresh ? run.startedAt : undefined;
	const show = useEffectEvent(() => open(undefined, { focus: false }));
	useEffect(() => {
		if (startedAt === undefined) return;
		if (!openedBefore(`mgratzer.forge:opened:${session}:${conversation}:${startedAt}`)) show();
	}, [startedAt, session, conversation]);
	return null;
}
