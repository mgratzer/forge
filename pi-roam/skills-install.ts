// Pi Roam reads skills and prompt templates only from folders on the machine, so each load of
// the plugin copies the repository's skills/forge-* into ~/.config/pi/skills/ and writes a
// /forge-… template per skill into ~/.config/pi/prompts/. It touches only what it wrote: a skill
// folder holding INSTALLED_BY, a template with `installed-by: mgratzer.forge`.

import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { pluginFile } from "@earendil-works/chord/plugins";

export const INSTALLED_BY = ".installed-by-mgratzer-forge";
const MARK = "installed-by: mgratzer.forge";

// What each command takes, for the / menu
const HINTS: Record<string, string> = {
	"forge-setup-project": "[project root]",
	"forge-shape": "<idea>",
	"forge-create-issue": "<idea or problem>",
	"forge-implement": "<issue | plan file | description>",
	"forge-reflect": "[pr]",
	"forge-review": "[pr] [--report [file]]",
	"forge-address-pr-feedback": "[pr]",
	"forge-ship": "<issue | plan file | description> [--guard]",
	"forge-guard": "[pr] [--max-rounds n]",
	"forge-land": "[pr]",
	"forge-survey": "[paths]",
};

export type Targets = { skills: string; prompts: string };

export const homeTargets = (): Targets => ({
	skills: join(homedir(), ".config", "pi", "skills"),
	prompts: join(homedir(), ".config", "pi", "prompts"),
});

// The plugin is the repository's pi-roam/ folder
export const repositorySkills = (): string => join(dirname(pluginFile("plugin.json")), "..", "skills");

const readText = (path: string): Promise<string | undefined> => readFile(path, "utf8").catch(() => undefined);
const names = (dir: string): Promise<string[]> => readdir(dir).catch(() => []);

// A skill's frontmatter description up to its first clause: what the / menu shows
export function summaryOf(skillMd: string): string {
	const raw = /^description:\s*(.+)$/m.exec(skillMd)?.[1]?.trim() ?? "";
	const text = raw.startsWith('"') ? (JSON.parse(raw) as string) : raw;
	return text.split(/: |\. /)[0]?.replace(/\.$/, "") ?? "";
}

// The command as its first line, which the lens reads a run's start from; the skill's file by
// full path, since forge-shape and forge-setup-project are offered only when mentioned
export function templateText(skill: string, file: string, summary: string): string {
	return `---
description: ${JSON.stringify(`forge: ${summary}`)}
argument-hint: ${JSON.stringify(`${HINTS[skill] ?? "[input]"} [-- context]`)}
${MARK}
---
/${skill} $ARGUMENTS

Run the ${skill} skill with the input on the line above as its arguments. Read its file, ${file}, and follow it; its relative links resolve against its folder.
`;
}

export type Installed = { skills: string[]; templates: string[]; kept: string[] };

// Copies each forge skill of `source` with its template, and removes the copies and templates of
// skills `source` no longer has
export async function installSkills(source: string, targets: Targets): Promise<Installed> {
	const done: Installed = { skills: [], templates: [], kept: [] };
	const skills: { name: string; md: string }[] = [];
	for (const name of await names(source)) {
		const md = name.startsWith("forge-") ? await readText(join(source, name, "SKILL.md")) : undefined;
		if (md !== undefined) skills.push({ name, md });
	}
	if (skills.length === 0) return done;
	await mkdir(targets.skills, { recursive: true });
	await mkdir(targets.prompts, { recursive: true });
	for (const { name, md } of skills) {
		const dest = join(targets.skills, name);
		const mine = (await readText(join(dest, INSTALLED_BY))) !== undefined;
		if (!mine && (await names(dest)).length > 0) {
			done.kept.push(name);
			continue;
		}
		await rm(dest, { recursive: true, force: true });
		await cp(join(source, name), dest, { recursive: true, dereference: true });
		await writeFile(join(dest, INSTALLED_BY), "mgratzer.forge\n");
		done.skills.push(name);
		const template = join(targets.prompts, `${name}.md`);
		const old = await readText(template);
		if (old === undefined || old.includes(MARK)) {
			await writeFile(template, templateText(name, join(dest, "SKILL.md"), summaryOf(md)));
			done.templates.push(name);
		}
	}
	for (const name of await names(targets.skills)) {
		if (skills.some((s) => s.name === name)) continue;
		if ((await readText(join(targets.skills, name, INSTALLED_BY))) === undefined) continue;
		await rm(join(targets.skills, name), { recursive: true, force: true });
		const template = join(targets.prompts, `${name}.md`);
		if ((await readText(template))?.includes(MARK)) await rm(template, { force: true });
	}
	return done;
}
