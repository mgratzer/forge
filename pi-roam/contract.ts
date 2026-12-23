// What the lens pane asks the session's machine for. The pane reads the transcript itself;
// only what lives on the machine comes through here.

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

// The repository a conversation works in: none outside one
export const Project = union([
	obj({ kind: lit("none") }),
	obj({ kind: lit("repository"), root: str(), hasAgents: bool(), hasPlan: bool(), remote: str() }),
]);
export type Project = Static<typeof Project>;

// `gh pr view --json`'s output, or why there is none (no PR for the branch, gh missing or signed out)
export const PrRead = union([obj({ kind: lit("found"), json: str() }), obj({ kind: lit("none"), why: str() })]);
export type PrRead = Static<typeof PrRead>;

// For a person or an agent present in the session; `at` is a conversation's location
export const ForgeLens = forgePlugin.remote("lens", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		project: method(obj({ at: LocationInput }), Project),
		// PR `number`, or the current branch's
		pr: method(obj({ at: LocationInput, number: opt(int({ min: 1 })) }), PrRead),
	},
});
