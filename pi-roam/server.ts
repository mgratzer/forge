// `ForgeLens { session }` on the server: the lens's reads on the machine a session's conversation works on. Each call
// checks what the caller reaches on that machine at the session now (`placeReachNow`): only Use (a person) or Work
// (the agents) runs a program there, since `gh` acts with the machine owner's GitHub sign-in. Then it reaches the
// machine, places the folder, finds the repository's root with git and answers what it reads: AGENTS.md, the tracker,
// the remote, or `gh pr view`. Nothing is stored.

import {
	type Admission,
	type AdmitSelf,
	allow,
	appendedPath,
	type Caller,
	type Context,
	type Ctx,
	defineFacet,
	deny,
	type FacetHost,
	forbidden,
	invalid,
	type PiRoamPrincipal,
	type Reference,
	type SessionId,
	type Watchable,
	withCancel,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { LocationInput } from "@earendil-works/pi-roam/v1/harness";
import { callerOfPrincipal, type ExecutionEnv, givesTo, placedFolder, Things } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections, type MachineKeep, reachMachine } from "@earendil-works/pi-roam/v1/server/environments";
import { placeReachNow } from "@earendil-works/pi-roam/v1/server/files";
import { ForgeLens, type Project, type PrRead } from "./contract.ts";
import { homeTargets, installSkills, repositorySkills } from "./skills-install.ts";

/** The PR fields the lens reads (`model.ts`'s `GhPr`). */
const PR_FIELDS = "number,url,title,headRefName,headRefOid,state,mergeable,reviewDecision,statusCheckRollup,body";

/** How long one command may run. */
const TIMEOUT_MS = 20_000;

/** What a command's stdout keeps: a PR's JSON with a long body and many checks fits. */
const STDOUT_MAX = 1024 * 1024;

/** What AGENTS.md keeps. */
const AGENTS_MAX = 256 * 1024;

/** Where `gh` is looked for when the machine's PATH has none: Homebrew on Apple silicon and Intel, and Linux's. */
const GH_PATHS = ["gh", "/opt/homebrew/bin/gh", "/usr/local/bin/gh", "/usr/bin/gh"];

/** Nothing waits on a person; no pager, no colors, no update notices. */
const ENV: Record<string, string> = {
	GIT_TERMINAL_PROMPT: "0",
	GIT_OPTIONAL_LOCKS: "0",
	GH_PROMPT_DISABLED: "1",
	GH_NO_UPDATE_NOTIFIER: "1",
	NO_COLOR: "1",
	PAGER: "cat",
	GH_PAGER: "cat",
};

type Ran =
	| { readonly ok: true; readonly exitCode: number; readonly stdout: string; readonly stderr: string }
	| {
			readonly ok: false;
			readonly why: string;
	  };

/** Runs `argv` in `cwd` without a shell, its stdout kept to a bound. */
async function run(env: ExecutionEnv, argv: readonly string[], cwd: string, context: Context): Promise<Ran> {
	const cancel = withCancel(context);
	let stdout = "";
	let stderr = "";
	const result = await env.exec(
		argv,
		{
			cwd,
			timeout: TIMEOUT_MS,
			env: ENV,
			onOutput: (text, _context, info) => {
				if (info.stream === "stderr") {
					if (stderr.length < 4096) stderr += text;
					return;
				}
				stdout += text;
				if (stdout.length > STDOUT_MAX) cancel.cancel(new Error("forge: output bound reached"));
			},
		},
		cancel.context,
	);
	if (!result.ok) return { ok: false, why: result.error.message };
	return { ok: true, exitCode: result.value.exitCode, stdout, stderr: stderr.slice(0, 4096) };
}

/** The repository holding `folder`: git's top level, else none. */
async function rootOf(env: ExecutionEnv, folder: string, context: Context): Promise<string | undefined> {
	const ran = await run(env, ["git", "rev-parse", "--show-toplevel"], folder, context);
	if (!ran.ok || ran.exitCode !== 0) return undefined;
	return ran.stdout.trim() || undefined;
}

/** A file's text, cut at `max`, or none when it can't be read. */
async function textAt(env: ExecutionEnv, path: string | undefined, max: number, context: Context) {
	if (path === undefined) return undefined;
	const text = await env.readTextFile(path, context);
	return text.ok ? text.value.slice(0, max) : undefined;
}

/** What the caller reaches in the session's machine: its env and the folder placed, refused without Use or Work. */
async function reached(
	things: Reference<typeof Things>,
	keep: MachineKeep,
	session: SessionId,
	caller: Caller,
	at: LocationInput,
	context: Ctx,
): Promise<{ readonly env: ExecutionEnv; readonly folder: string }> {
	const machine: MachineId = at.machine;
	const reach = await placeReachNow(things, { workspace: session, machine }, caller, context);
	if (reach.kind === "none") throw forbidden(reach.denial.text, { message: reach.denial.message });
	if (reach.kind !== "use") throw forbidden("forge: the lens runs git and gh on the machine, which needs Use there");
	const host = await reachMachine(things, keep, session, machine, context);
	if (host === undefined) throw invalid("args", `forge: machine ${machine} can't be reached`);
	const placed = await placedFolder(host.env, at.folder, context);
	if (!placed.ok) throw invalid("args", `forge: ${at.folder}: ${placed.error.message}`);
	return { env: host.env, folder: placed.value };
}

/** Serves `ForgeLens` on `host`: for a person or an agent present in the session. */
function serveLens(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		ForgeLens,
		({ session }, principal, _admitted, self) => {
			const caller = callerOfPrincipal(principal);
			const things = self.get(Things, {});
			const keep = self.registry(MachineConnections);
			return {
				project: async ({ at }, ctx): Promise<Project> => {
					const { env, folder } = await reached(things, keep.value, session, caller, at, ctx);
					const root = await rootOf(env, folder, ctx);
					if (root === undefined) return { kind: "none" };
					const agents = await textAt(env, appendedPath(root, "AGENTS.md"), AGENTS_MAX, ctx);
					const plan = await env.exists(appendedPath(root, "plan/INDEX.md") ?? "", ctx);
					const remote = await run(env, ["git", "remote", "get-url", "origin"], root, ctx);
					return {
						kind: "repository",
						root,
						...(agents === undefined ? {} : { agents }),
						hasPlan: plan.ok && plan.value,
						remote: remote.ok && remote.exitCode === 0 ? remote.stdout.trim() : "",
					};
				},
				pr: async ({ at, number }, ctx): Promise<PrRead> => {
					const { env, folder } = await reached(things, keep.value, session, caller, at, ctx);
					const args = ["pr", "view", ...(number === undefined ? [] : [String(number)]), "--json", PR_FIELDS];
					let why = "gh is not installed on this machine";
					for (const gh of GH_PATHS) {
						const ran = await run(env, [gh, ...args], folder, ctx);
						// Not found there: the next place. Any answer of gh's own is the answer.
						if (!ran.ok) continue;
						if (ran.exitCode === 0) return { kind: "found", json: ran.stdout };
						why = ran.stderr.trim().split("\n")[0] || `gh exited ${ran.exitCode}`;
						break;
					}
					return { kind: "none", why };
				},
			};
		},
		{ admit: admitPresent },
	);
}

/** The denial of a caller not present in the session. */
const NOT_HERE: Admission<never> = deny("forge: not present in this session");

/** A present caller's admission: one value, so an unchanged one re-admits nobody. */
const PRESENT: Admission<Record<string, never>> = allow({});

/** The admission of a person or an agent present in session `session` (a row of its own in the answers, live). */
function admitPresent(
	{ session }: { readonly session: SessionId },
	principal: PiRoamPrincipal,
	self: AdmitSelf,
): Watchable<Admission<Record<string, never>>> {
	const answers = givesTo(self, session, callerOfPrincipal(principal));
	return self.derive([answers], ([given]) => (Object.hasOwn(given, session) ? PRESENT : NOT_HERE));
}

export default defineFacet((host) => {
	serveLens(host);
	// The skills and their commands, from the repository this plugin came with (`skills-install.ts`); a failure leaves
	// the lens working without them.
	void installSkills(repositorySkills(), homeTargets()).then(
		(done) => {
			if (done.kept.length > 0) console.warn(`forge: kept the person's own skills: ${done.kept.join(", ")}`);
		},
		(error: unknown) => console.warn(`forge: the skills could not be installed: ${String(error)}`),
	);
});
