// The forge lens's contract: `ForgeLens { session }`, what the lens pane asks the session's machine for. The pane reads
// the transcript itself (the session's own `AgentConversation`); only what lives on the machine comes through here:
// the repository's AGENTS.md and remote, and the PR as `gh` sees it. Data only: every facet imports it.

import {
	bool,
	int,
	lit,
	method,
	obj,
	opt,
	Server,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { LocationInput } from "@earendil-works/pi-roam/v1/harness";
import { forgePlugin } from "./plugin.ts";

/** What the lens reads of the repository a conversation works in. */
export const Project = union([
	obj({ kind: lit("none") }),
	obj({
		kind: lit("repository"),
		/** The repository's root on the machine. */
		root: str(),
		/** Its AGENTS.md, cut at 256 KB; absent when the root has none. */
		agents: opt(str()),
		/** Whether it keeps its Issues in a `plan/` folder (`plan/INDEX.md`). */
		hasPlan: bool(),
		/** The `origin` remote's URL, '' without one. */
		remote: str(),
	}),
]);

/** What the lens reads of the repository (see `Project`). */
export type Project = Static<typeof Project>;

/** What `gh pr view` answered: its JSON, no PR (none for the branch, or `gh` missing or signed out), or its words. */
export const PrRead = union([obj({ kind: lit("found"), json: str() }), obj({ kind: lit("none"), why: str() })]);

/** What `gh pr view` answered (see `PrRead`). */
export type PrRead = Static<typeof PrRead>;

/**
 * The lens's reads on a session's machine, for a person or an agent present in the session who may use the machine
 * there (Use for a person, Work for the agents): `at` is a conversation's location as typed.
 */
export const ForgeLens = forgePlugin.remote("lens", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		/** The repository holding `at`'s folder: its root, AGENTS.md, tracker and remote; none outside any. */
		project: method(obj({ at: LocationInput }), Project),
		/** PR `number` of `at`'s repository, or the PR of its current branch, as `gh pr view --json` prints it. */
		pr: method(obj({ at: LocationInput, number: opt(int({ min: 1 })) }), PrRead),
	},
});
