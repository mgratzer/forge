// The forge skills and their `/forge-…` commands, installed on the server's machine as the plugin loads: Pi Roam reads
// skills and prompt templates only from folders on the machine (`pi.prompt`), so the plugin copies the repository's
// `skills/forge-*` into `~/.config/pi/skills/` and writes a template per skill into `~/.config/pi/prompts/`. Each load
// (a start, an apply, an update of the plugin) writes them again from the plugin's own copy of the repository, so they
// follow its version. Only what it wrote is touched: a skill folder carries `INSTALLED_BY`, a template its
// `installed-by` field; a skill or template of the same name without them is the person's own and stays as it is.

import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { pluginFile } from "@earendil-works/chord/plugins";

/** The file marking a skill folder as this plugin's copy. */
export const INSTALLED_BY = ".installed-by-mgratzer-forge";

/** The plugin's name, as a template's `installed-by` field holds it. */
const PLUGIN = "mgratzer.forge";

/** What each command takes and does, for the `/` menu (the README's table). */
const COMMANDS: Readonly<Record<string, { readonly hint: string; readonly purpose: string }>> = {
	"forge-setup-project": {
		hint: "[project root] [-- context]",
		purpose: "Set up or audit a project's context for agentic engineering",
	},
	"forge-shape": { hint: "<idea>", purpose: "Shape a vague idea into a clear plan, one question at a time" },
	"forge-create-issue": {
		hint: "<idea or problem>",
		purpose: "Plan and create Issues (GitHub, markdown, or another provider)",
	},
	"forge-implement": {
		hint: "<issue | plan file | description> [-- context]",
		purpose: "Implement from an Issue, plan file, or description, and open the PR",
	},
	"forge-reflect": {
		hint: "[pr | branch] [-- context]",
		purpose: "Self-review changes: a PR, a branch, or uncommitted work",
	},
	"forge-review": {
		hint: "[pr] [--report [file]] [-- context]",
		purpose: "Peer-review a PR you didn't write and post the findings on it",
	},
	"forge-address-pr-feedback": { hint: "[pr] [-- context]", purpose: "Address unresolved PR feedback" },
	"forge-ship": {
		hint: "<issue | plan file | description> [--guard] [-- context]",
		purpose: "Implement and review in one go; --guard continues through guard and land",
	},
	"forge-guard": {
		hint: "[pr] [--max-rounds n] [-- context]",
		purpose: "Drive an open PR to review-ready; never merges",
	},
	"forge-land": {
		hint: "[pr] [-- context]",
		purpose: "Judge a green PR's risk: merge-ready, or review-ready with where to look",
	},
	"forge-survey": { hint: "[paths] [-- context]", purpose: "Review the codebase's design and record the findings" },
};

/** Where Pi Roam reads a person's skills and prompt templates on this machine. */
export type Targets = { readonly skills: string; readonly prompts: string };

/** The home folder's, read at each install: `~/.config/pi/skills` and `~/.config/pi/prompts`. */
export function homeTargets(): Targets {
	return { skills: join(homedir(), ".config", "pi", "skills"), prompts: join(homedir(), ".config", "pi", "prompts") };
}

/** The repository's `skills/` folder: the plugin is its `pi-roam/` folder. */
export function repositorySkills(): string {
	return join(dirname(pluginFile("plugin.json")), "..", "skills");
}

/** Whether `path` can be read: missing is `false`, any other failure too. */
async function readText(path: string): Promise<string | undefined> {
	try {
		return await readFile(path, "utf8");
	} catch {
		return undefined;
	}
}

/** The names in `dir`, none when it is missing. */
async function names(dir: string): Promise<string[]> {
	try {
		return await readdir(dir);
	} catch {
		return [];
	}
}

/** A template's text: the command as its first line (what the lens reads a run's start from), then where the skill is. */
export function templateText(skill: string, file: string): string {
	const { hint, purpose } = COMMANDS[skill] ?? { hint: "[input]", purpose: `Run the ${skill} skill` };
	return `---
description: ${JSON.stringify(`forge: ${purpose}`)}
argument-hint: ${JSON.stringify(hint)}
installed-by: ${PLUGIN}
---
/${skill} $ARGUMENTS

Run the ${skill} skill with the input on the line above as its arguments. Read its file, ${file}, and follow it; its relative links resolve against its folder.
`;
}

/** What an install did: the skills and templates it wrote, and the names it left alone as the person's own. */
export type Installed = { readonly skills: string[]; readonly templates: string[]; readonly kept: string[] };

/**
 * Installs the forge skills of `source` (a repository's `skills/`) into `targets`: each `forge-*` skill copied whole
 * with its marker, its template written, and the copies and templates of skills no longer in `source` removed.
 */
export async function installSkills(source: string, targets: Targets): Promise<Installed> {
	const skills = [];
	for (const name of await names(source)) {
		if (name.startsWith("forge-") && (await readText(join(source, name, "SKILL.md"))) !== undefined)
			skills.push(name);
	}
	const done: Installed = { skills: [], templates: [], kept: [] };
	if (skills.length === 0) return done;
	await mkdir(targets.skills, { recursive: true });
	await mkdir(targets.prompts, { recursive: true });
	for (const name of skills) {
		const dest = join(targets.skills, name);
		const mine = (await readText(join(dest, INSTALLED_BY))) !== undefined;
		const taken = (await names(dest)).length > 0;
		if (taken && !mine) {
			done.kept.push(name);
			continue;
		}
		await rm(dest, { recursive: true, force: true });
		// The skill's own `_shared/` holds copies, never links: a plain copy is the whole skill.
		await cp(join(source, name), dest, { recursive: true, dereference: true });
		await writeFile(join(dest, INSTALLED_BY), `${PLUGIN}\n`);
		done.skills.push(name);
		const template = join(targets.prompts, `${name}.md`);
		const old = await readText(template);
		if (old === undefined || old.includes(`installed-by: ${PLUGIN}`)) {
			await writeFile(template, templateText(name, join(dest, "SKILL.md")));
			done.templates.push(name);
		}
	}
	// A skill the repository dropped or renamed: its copy and template go.
	for (const name of await names(targets.skills)) {
		if (skills.includes(name) || (await readText(join(targets.skills, name, INSTALLED_BY))) === undefined) continue;
		await rm(join(targets.skills, name), { recursive: true, force: true });
		const template = join(targets.prompts, `${name}.md`);
		if ((await readText(template))?.includes(`installed-by: ${PLUGIN}`)) await rm(template, { force: true });
	}
	return done;
}
