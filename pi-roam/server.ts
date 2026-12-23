// The lens's reads on the machine a session works on: the repository's root, remote and
// AGENTS.md, and `gh pr view`. Only a caller who may use the machine runs them, since `gh`
// acts with the machine owner's GitHub sign-in. Loading the facet also installs the skills.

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

// The fields model.ts's GhPr reads
const PR_FIELDS = "number,url,title,headRefName,headRefOid,state,mergeable,reviewDecision,statusCheckRollup,body";

// exec takes seconds
const TIMEOUT_SECONDS = 20;
const STDOUT_MAX = 1024 * 1024;

// Nothing waits on a person: no prompts, pagers or update notices
const ENV: Record<string, string> = {
	GIT_TERMINAL_PROMPT: "0",
	GIT_OPTIONAL_LOCKS: "0",
	GH_PROMPT_DISABLED: "1",
	GH_NO_UPDATE_NOTIFIER: "1",
	NO_COLOR: "1",
	GH_PAGER: "cat",
};

type Ran = { ok: true; exitCode: number; stdout: string; stderr: string } | { ok: false; why: string };

// Runs argv without a shell, stdout cut at STDOUT_MAX
async function run(env: ExecutionEnv, argv: string[], cwd: string, context: Context): Promise<Ran> {
	const cancel = withCancel(context);
	let stdout = "";
	let stderr = "";
	const result = await env.exec(
		argv,
		{
			cwd,
			timeout: TIMEOUT_SECONDS,
			env: ENV,
			onOutput: (text, _context, info) => {
				if (info.stream === "stderr") {
					stderr = (stderr + text).slice(0, 4096);
					return;
				}
				stdout += text;
				if (stdout.length > STDOUT_MAX) cancel.cancel(new Error("forge: output bound reached"));
			},
		},
		cancel.context,
	);
	if (!result.ok) return { ok: false, why: result.error.message };
	return { ok: true, exitCode: result.value.exitCode, stdout, stderr };
}

// The session's machine and the folder placed on it; refused without Use (a person) or Work (the agents)
async function reached(
	things: Reference<typeof Things>,
	keep: MachineKeep,
	session: SessionId,
	caller: Caller,
	at: LocationInput,
	context: Ctx,
): Promise<{ env: ExecutionEnv; folder: string }> {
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

async function exists(env: ExecutionEnv, path: string | undefined, context: Context): Promise<boolean> {
	if (path === undefined) return false;
	const found = await env.exists(path, context);
	return found.ok && found.value;
}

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
					const top = await run(env, ["git", "rev-parse", "--show-toplevel"], folder, ctx);
					const root = top.ok && top.exitCode === 0 ? top.stdout.trim() : "";
					if (!root) return { kind: "none" };
					const remote = await run(env, ["git", "remote", "get-url", "origin"], root, ctx);
					return {
						kind: "repository",
						root,
						hasAgents: await exists(env, appendedPath(root, "AGENTS.md"), ctx),
						hasPlan: await exists(env, appendedPath(root, "plan/INDEX.md"), ctx),
						remote: remote.ok && remote.exitCode === 0 ? remote.stdout.trim() : "",
					};
				},
				pr: async ({ at, number }, ctx): Promise<PrRead> => {
					const { env, folder } = await reached(things, keep.value, session, caller, at, ctx);
					const argv = [
						"gh",
						"pr",
						"view",
						...(number === undefined ? [] : [String(number)]),
						"--json",
						PR_FIELDS,
					];
					const ran = await run(env, argv, folder, ctx);
					if (!ran.ok) return { kind: "none", why: `gh could not run: ${ran.why}` };
					if (ran.exitCode === 0) return { kind: "found", json: ran.stdout };
					return { kind: "none", why: ran.stderr.trim().split("\n")[0] || `gh exited ${ran.exitCode}` };
				},
			};
		},
		{ admit: admitPresent },
	);
}

const NOT_HERE: Admission<never> = deny("forge: not present in this session");
// One value, so an unchanged admission re-admits nobody
const PRESENT: Admission<Record<string, never>> = allow({});

// A person or an agent present in the session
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
	// A failure leaves the lens working without the skills
	void installSkills(repositorySkills(), homeTargets()).then(
		(done) => {
			if (done.kept.length > 0) console.warn(`forge: kept your own skills: ${done.kept.join(", ")}`);
		},
		(error: unknown) => console.warn(`forge: the skills could not be installed: ${String(error)}`),
	);
});
