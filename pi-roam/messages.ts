// The pane's own words. The lens's words about a run (a next step's why, a pipeline note) come
// from the shared modules in English, so the pane is English too.

import { forgePlugin } from "./plugin.ts";

export const messages = forgePlugin.messages({
	en: {
		title: "Forge",
		loading: "Reading the conversation…",
		nowhere: "This conversation works nowhere yet: the lens reads the repository it works in.",
		notRepository: "Not in a git repository.",
		unknown: "unknown",
		noRun: "No forge run yet",
		noRunHint: "Start one with /forge-ship <issue> (or any /forge-… command), or play the demo.",
		demo: "Play demo",
		demoStop: "Stop demo",
		demoTag: "demo",
		started: (a: string) => `started ${a} ago`,
		ran: (a: string) => `ran ${a}`,
		from: "From",
		issue: (a: string) => `Issue #${a}`,
		prNone: (a: string) => `No PR yet: ${a}`,
		refresh: "Refresh",
		ci: "CI",
		now: "Now",
		next: "Next",
		send: "Send",
		sendTitle: "Send this to the agent",
		lowRisk: "Low risk",
		needsReview: "Needs review",
		judgedOn: (a: string) => `judged on ${a}`,
		stale: (a: string) => `Stale or unverified: the head is ${a}. Run /forge-land again.`,
		result: (a: string) => `Result: ${a}`,
		whereToLook: "Where to look",
		why: (a: string, b: string) => `Why: ${a} of ${b} checks found something`,
		revert: (a: string) => `Revert: ${a}`,
		findings: (a: string, b: string) => `Review findings · ${a} open of ${b}`,
		addressed: (a: string) => `${a} addressed`,
		pipeline: "Pipeline",
		composedNote: "┃ composed by ship",
		timeline: "Timeline",
	},
});
