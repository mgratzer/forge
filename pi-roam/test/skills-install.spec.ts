// Installing the repository's skills and their commands into a person's Pi folders: copied with a marker, a template per
// skill, written again over its own copies, never over the person's own, and removed when the repository drops one.

import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { INSTALLED_BY, installSkills, type Targets } from "../skills-install.ts";

let root: string;
let source: string;
let targets: Targets;

async function skill(name: string, body = "body"): Promise<void> {
	await mkdir(join(source, name, "_shared"), { recursive: true });
	const description = '"End-to-end implementation and self-review: implements from an Issue. Asks the user."';
	await writeFile(join(source, name, "SKILL.md"), `---\nname: ${name}\ndescription: ${description}\n---\n${body}\n`);
	await writeFile(join(source, name, "_shared", "rubric.md"), "rubric\n");
}

beforeEach(async () => {
	root = await mkdtemp(join(tmpdir(), "forge-install-"));
	source = join(root, "repo", "skills");
	targets = { skills: join(root, "home", "skills"), prompts: join(root, "home", "prompts") };
	await skill("forge-ship");
	await skill("forge-guard");
	await mkdir(join(source, "_shared"), { recursive: true });
});

afterEach(async () => {
	await rm(root, { recursive: true, force: true });
});

describe("installSkills", () => {
	it("copies each forge skill whole, marked, with a template keeping the command as its first line", async () => {
		const done = await installSkills(source, targets);
		assert.deepEqual(done.skills.sort(), ["forge-guard", "forge-ship"]);
		assert.deepEqual((await readdir(targets.skills)).sort(), ["forge-guard", "forge-ship"]);
		assert.equal(await readFile(join(targets.skills, "forge-ship", "_shared", "rubric.md"), "utf8"), "rubric\n");
		assert.equal(await readFile(join(targets.skills, "forge-ship", INSTALLED_BY), "utf8"), "mgratzer.forge\n");
		const template = await readFile(join(targets.prompts, "forge-ship.md"), "utf8");
		// the description's first clause, from the skill's own frontmatter
		assert.match(template, /^---\ndescription: "forge: End-to-end implementation and self-review"\n/);
		assert.match(template, /\nargument-hint: "<issue \| plan file \| description> \[--guard\] \[-- context\]"\n/);
		assert.match(template, /\n---\n\/forge-ship \$ARGUMENTS\n/);
		assert.ok(template.includes(join(targets.skills, "forge-ship", "SKILL.md")));
	});

	it("writes its own copies again, with the repository's newer text", async () => {
		await installSkills(source, targets);
		await skill("forge-ship", "newer");
		await installSkills(source, targets);
		assert.match(await readFile(join(targets.skills, "forge-ship", "SKILL.md"), "utf8"), /newer/);
	});

	it("leaves the person's own skill and template of a name alone", async () => {
		await mkdir(join(targets.skills, "forge-ship"), { recursive: true });
		await writeFile(join(targets.skills, "forge-ship", "SKILL.md"), "mine\n");
		await mkdir(targets.prompts, { recursive: true });
		await writeFile(join(targets.prompts, "forge-guard.md"), "my template\n");
		const done = await installSkills(source, targets);
		assert.deepEqual(done.kept, ["forge-ship"]);
		assert.equal(await readFile(join(targets.skills, "forge-ship", "SKILL.md"), "utf8"), "mine\n");
		assert.equal(await readFile(join(targets.prompts, "forge-guard.md"), "utf8"), "my template\n");
		assert.deepEqual(done.templates, []);
	});

	it("removes its copy and template of a skill the repository dropped", async () => {
		await installSkills(source, targets);
		await rm(join(source, "forge-guard"), { recursive: true });
		await installSkills(source, targets);
		assert.deepEqual(await readdir(targets.skills), ["forge-ship"]);
		assert.deepEqual(await readdir(targets.prompts), ["forge-ship.md"]);
	});

	it("installs nothing from a folder without forge skills", async () => {
		const done = await installSkills(join(root, "nowhere"), targets);
		assert.deepEqual(done, { skills: [], templates: [], kept: [] });
	});
});
