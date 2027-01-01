// The authoring conventions a machine can read: skill and role file shape, links, and the
// places where docs repeat a fact that lives in code. Run by check-skills.sh. Prints each
// problem, and nothing when healthy. A rule here replaces prose: change the rule, not a doc.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join, normalize } from "node:path";

import { PIPELINE } from "../lens/hooks/parse.ts";

const root = new URL("..", import.meta.url).pathname;
const read = (path: string): string => readFileSync(join(root, path), "utf8");
const problem = (path: string, message: string): void => console.log(`convention: ${path}: ${message}`);

// Tracked Markdown, without the copies sync-shared.sh writes into each skill
const markdown = execFileSync("git", ["ls-files", "*.md"], { cwd: root, encoding: "utf8" })
	.split("\n")
	.filter((f) => f && !/^skills\/forge-[\w-]+\/_shared\//.test(f));

// Templates inside fences carry their own headings and links
const prose = (text: string): string => text.replace(/^```[\s\S]*?^```/gm, (m) => m.replace(/[^\n]/g, ""));
const frontmatter = (text: string): Record<string, string> =>
	Object.fromEntries(
		(/^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? "")
			.split("\n")
			.map((l) => /^([\w-]+):\s*(.*)$/.exec(l))
			.filter((m) => m !== null)
			.map((m) => [m[1], m[2]]),
	);
const headings = (text: string, level: number): string[] =>
	[...prose(text).matchAll(new RegExp(`^${"#".repeat(level)} (.+)$`, "gm"))].map((m) => m[1] ?? "");
// The body of a `## ` section
const section = (text: string, title: string): string =>
	prose(text)
		.split(new RegExp(`^## ${title}$`, "m"))[1]
		?.split(/^## /m)[0] ?? "";

// --- Skills -----------------------------------------------------------------------------

// Every skill's sections, in this order; `?` marks the optional ones
const SECTIONS = ["Input", "Process", "Output Format?", "Guidelines?", "Related Skills", "Example Usage"];
// Interviews whose whole purpose is questioning the user; nothing else may opt out of model invocation
const INTERVIEWS = ["forge-setup-project", "forge-shape"];
// Skills beside the pipeline line, which the lens does not place
const BESIDE_PIPELINE = ["ship", "survey", "review"];

const skills = markdown.filter((f) => /^skills\/forge-[\w-]+\/SKILL\.md$/.test(f));
// Read as text: model.ts imports ./parse, which this Node run cannot resolve
const prSkills = [
	...(read("lens/hooks/model.ts").match(/export const PR_SKILLS = \[([^\]]*)\]/)?.[1] ?? "").matchAll(/"([^"]+)"/g),
].map((m) => m[1] ?? "");
if (prSkills.length === 0)
	problem("lens/hooks/model.ts", 'export PR_SKILLS, the skills whose Input says "PR number or URL"');
for (const path of skills) {
	const text = read(path);
	const name = basename(dirname(path));
	const meta = frontmatter(text);

	if (headings(text, 1).length !== 1) problem(path, "needs exactly one # title");

	const found = headings(text, 2);
	const allowed = SECTIONS.map((s) => s.replace("?", ""));
	for (const h of found) if (!allowed.includes(h)) problem(path, `unknown section "## ${h}"`);
	for (const s of SECTIONS) if (!s.endsWith("?") && !found.includes(s)) problem(path, `missing "## ${s}"`);
	const known = found.filter((h) => allowed.includes(h));
	if (known.join() !== allowed.filter((s) => known.includes(s)).join())
		problem(path, `sections out of order: ${known.join(", ")}`);

	const steps = [...section(text, "Process").matchAll(/^### (.*)$/gm)].map((m) => m[1] ?? "");
	steps.forEach((step, i) => {
		if (!step.startsWith(`Step ${i + 1}: `))
			problem(path, `expected "### Step ${i + 1}: <Action>", found "### ${step}"`);
	});
	if (steps.length === 0) problem(path, "Process has no steps");

	if (!section(text, "Input").includes("-- <additional context>"))
		problem(path, "Input does not describe the trailing `-- <additional context>`");

	if ((meta["disable-model-invocation"] === "true") !== INTERVIEWS.includes(name))
		problem(path, `disable-model-invocation: true belongs to ${INTERVIEWS.join(" and ")} only`);
	if (meta["allowed-tools"] !== undefined && !/^\w+(\([^)]*\))?(, \w+(\([^)]*\))?)*$/.test(meta["allowed-tools"]))
		problem(path, "allowed-tools is not comma-separated");

	for (const part of prose(text).split(/^(?=#{2,4} )/m)) {
		if (!/^#{3,4} .*\(delegate\)$/m.test(part.split("\n")[0] ?? "")) continue;
		for (const label of [/Inputs provided to (each )?sub-agent/, /Expected output/])
			if (!label.test(part)) problem(path, `"${part.split("\n")[0]}" lacks ${label}`);
	}

	const step = name.replace("forge-", "");
	if (section(text, "Input").includes("PR number or URL") && !prSkills.includes(step))
		problem(
			path,
			`Input takes a PR number, so add "${step}" to PR_SKILLS in lens/hooks/model.ts or the lens never loads that PR`,
		);
	if (!PIPELINE.includes(step) && !BESIDE_PIPELINE.includes(step))
		problem(path, "not in PIPELINE (lens/hooks/parse.ts) nor beside it (scripts/check-conventions.ts)");
	const next = PIPELINE[PIPELINE.indexOf(step) + 1];
	if (PIPELINE.includes(step) && next && !section(text, "Related Skills").includes(`forge-${next}`))
		problem(path, `Related Skills does not name the next step, forge-${next}`);
}
for (const step of PIPELINE)
	if (!skills.includes(`skills/forge-${step}/SKILL.md`))
		problem("lens/hooks/parse.ts", `PIPELINE names no skill: ${step}`);
for (const step of prSkills)
	if (!skills.includes(`skills/forge-${step}/SKILL.md`))
		problem("lens/hooks/model.ts", `PR_SKILLS names no skill: ${step}`);

for (const path of markdown.filter((f) => /\/roles\/[^/]+\.md$/.test(f))) {
	const name = frontmatter(read(path)).name ?? "";
	if (!name.startsWith("forge-") || name !== basename(path, ".md"))
		problem(path, `role name "${name}" is not the file name with a forge- prefix`);
}

// --- Links ------------------------------------------------------------------------------

// GitHub's heading anchor
const slug = (heading: string): string =>
	heading
		.toLowerCase()
		.replace(/[^\p{L}\p{N} _-]/gu, "")
		.replace(/ /g, "-");
const anchors = (path: string): string[] =>
	[...prose(read(path)).matchAll(/^#{1,6} (.+)$/gm)].map((m) => slug((m[1] ?? "").replace(/`/g, "")));

for (const path of markdown) {
	// A template's links belong to the project it is filled in for
	if (path.includes("/references/agents-md-template")) continue;
	for (const [, target = ""] of prose(read(path)).matchAll(/\]\(([^)\s]+)\)/g)) {
		if (/^[a-z]+:|^</.test(target)) continue;
		const [file = "", anchor] = target.split("#");
		const to = file ? normalize(join(dirname(path), file)) : path;
		if (!existsSync(join(root, to))) problem(path, `link to a missing file: ${target}`);
		else if (anchor && to.endsWith(".md") && !anchors(to).includes(anchor))
			problem(path, `link to a missing heading: ${target}`);
	}
}

// --- Shell snippets ---------------------------------------------------------------------

// zsh reads an unbraced revision before a colon as a modifier. Write it braced: ${NAME}:<path>.
const ZSH_REV = /\$[A-Z][A-Z0-9_]*:[A-Za-z]|<[A-Z][A-Z0-9_]*>:/g;
for (const path of markdown) {
	read(path)
		.split("\n")
		.forEach((line, i) => {
			const found = line.match(ZSH_REV);
			if (found)
				problem(
					path,
					`line ${i + 1}: brace the revision as \${NAME}:<path> (found ${found.join(", ")}); zsh reads $NAME:<letter> as a modifier`,
				);
		});
}

// bash 3.2, macOS's /bin/bash, cannot parse a here-document inside $( ) once its text holds an
// apostrophe. Feed the text on stdin instead: `gh issue create --body-file - <<'EOF'`.
const HEREDOC_IN_SUBSTITUTION = /\$\([^)]*(?<!<)<<(?!<)/;
for (const path of markdown) {
	read(path)
		.split("\n")
		.forEach((line, i) => {
			if (HEREDOC_IN_SUBSTITUTION.test(line))
				problem(
					path,
					`line ${i + 1}: a here-document inside $( ) breaks bash 3.2 when its text holds an apostrophe; pass the text on stdin (--body-file - <<'EOF')`,
				);
		});
}

// --- Pi Roam ----------------------------------------------------------------------------

// `claude plugin test` at the repository root runs every *.test.ts under it, including
// pi-roam's. Name those tests *.spec.ts so the lens runner never collects them.
for (const path of execFileSync("git", ["ls-files", "pi-roam"], { cwd: root, encoding: "utf8" })
	.split("\n")
	.filter((f) => /\.test\.tsx?$/.test(f)))
	problem(path, "pi-roam tests are *.spec.ts: claude plugin test runs every *.test.ts under the repository root");

// The Pi Roam plugin imports the lens's pure modules. A copy under pi-roam/ drifts from lens/.
const LENS_COPIES = new Set(["parse.ts", "model.ts", "demo.ts", "types.ts", "index.d.ts"]);
for (const path of execFileSync("git", ["ls-files", "pi-roam"], { cwd: root, encoding: "utf8" })
	.split("\n")
	.filter(Boolean)) {
	if (LENS_COPIES.has(basename(path)))
		problem(path, "import this from lens/; a copy under pi-roam/ drifts from the Claude Code lens");
}

// --- Workflows --------------------------------------------------------------------------

// A plain YAML scalar that holds ": " makes the whole file unreadable: GitHub then runs none
// of its jobs, and a PR shows no failing check. Write such a `run:` as a block scalar (`run: |`).
for (const path of execFileSync("git", ["ls-files", ".github/workflows"], { cwd: root, encoding: "utf8" })
	.split("\n")
	.filter(Boolean)) {
	read(path)
		.split("\n")
		.forEach((line, i) => {
			if (/^\s*(- )?run: (?![|>'"]).*: /.test(line))
				problem(path, `line ${i + 1}: a plain \`run:\` holds ": ", which GitHub cannot parse; use a block scalar`);
		});
}

// Both lenses ask gh pr view for the same --json fields. The list lives on GhPr in model.ts.
if (!/export const PR_FIELDS\s*=\s*"number,url,/.test(read("lens/hooks/model.ts")))
	problem("lens/hooks/model.ts", "export PR_FIELDS, the gh pr view --json list GhPr reads");
for (const path of ["lens/hooks/register.tsx", "pi-roam/server.ts"])
	if (/"number,url,title,headRefName/.test(read(path)))
		problem(path, "use PR_FIELDS from lens/hooks/model.ts; a second copy of the --json list drifts");

// --- Facts docs repeat ------------------------------------------------------------------

const agents = read("AGENTS.md");
for (const doc of markdown.filter((f) => /^docs\/[^/]+\.md$/.test(f) || f === "CONTEXT.md"))
	if (!agents.includes(`](${doc})`)) problem("AGENTS.md", `the Documentation table does not list ${doc}`);
if (existsSync(join(root, "CLAUDE.md"))) problem("CLAUDE.md", "AGENTS.md is the only guidance file");

const readme = read("README.md");
const COUNT = [
	"Zero",
	"One",
	"Two",
	"Three",
	"Four",
	"Five",
	"Six",
	"Seven",
	"Eight",
	"Nine",
	"Ten",
	"Eleven",
	"Twelve",
];
for (const path of skills)
	if (!readme.includes(`\`/${basename(dirname(path))}`))
		problem("README.md", `the Skills table lacks ${basename(dirname(path))}`);
const counted = /(\w+) skills\./.exec(readme)?.[1] ?? "";
if (counted !== COUNT[skills.length]) problem("README.md", `says "${counted} skills", there are ${skills.length}`);

// One Biome version: the schema in biome.json, CI, and every command a doc shows
const biome = /schemas\/([\d.]+)\//.exec(read("biome.json"))?.[1] ?? "";
for (const path of [...markdown, ".github/workflows/checks.yml"])
	for (const [, version] of read(path).matchAll(/@biomejs\/biome@([\d.]+)/g))
		if (version !== biome) problem(path, `Biome ${version}, biome.json has ${biome}`);

// One Node floor for the Pi Roam plugin: `engines` in its package.json. Its CI job runs that
// version, so the promise is tested, and AGENTS.md repeats it beside the plugin's commands.
{
	const floor = /^>=([\d.]+)$/.exec(JSON.parse(read("pi-roam/package.json")).engines?.node ?? "")?.[1] ?? "";
	if (!floor) problem("pi-roam/package.json", 'engines.node is not ">=<version>"');
	const job =
		read(".github/workflows/checks.yml")
			.split(/^ {2}pi-roam:$/m)[1]
			?.split(/^ {2}\S/m)[0] ?? "";
	const tested = /node-version: (\S+)/.exec(job)?.[1] ?? "";
	if (tested !== floor)
		problem(
			".github/workflows/checks.yml",
			`the pi-roam job runs Node ${tested || "(none)"}, pi-roam/package.json promises ${floor}; set node-version to ${floor}`,
		);
	const said = /Pi Roam plugin \(Node ([\d.]+)\+\)/.exec(agents)?.[1] ?? "";
	if (said !== floor)
		problem("AGENTS.md", `says the Pi Roam plugin needs Node ${said || "(none)"}+, pi-roam/package.json has ${floor}`);
}

// Ship's summary is where a guard run reports land. Name each of land's fields there.
const outputFence = (text: string): string => {
	const after = text.split(/^## Output Format$/m)[1] ?? "";
	return /```\w*\n([\s\S]*?)\n```/.exec(after)?.[1] ?? "";
};
const summaryFields = (text: string): string[] =>
	[...outputFence(text).matchAll(/^\*\*([^*]+):\*\*/gm)].map((m) => m[1] ?? "");
const landLine =
	outputFence(read("skills/forge-ship/SKILL.md"))
		.split("\n")
		.find((l) => l.startsWith("### Land")) ?? "";
for (const field of summaryFields(read("skills/forge-land/SKILL.md"))) {
	if (field === "PR" || field === "Result") continue;
	if (!landLine.includes(field))
		problem(
			"skills/forge-ship/SKILL.md",
			`### Land does not name forge-land's "**${field}:**"; copy that field name into the line`,
		);
}

// Pi Roam's env.exec timeout is seconds. Claude Code's process.run uses timeoutMs, so a
// copied 20_000 waits hours. Keep the value under 1000 and name it in seconds.
{
	const path = "pi-roam/server.ts";
	const text = read(path);
	if (/\bTIMEOUT_MS\b|\btimeoutMs\b/.test(text))
		problem(path, "env.exec timeout is seconds: use TIMEOUT_SECONDS, not milliseconds");
	for (const [, raw = ""] of text.matchAll(/\btimeout:\s*([0-9_]+)/g)) {
		const seconds = Number(raw.replaceAll("_", ""));
		if (seconds >= 1000)
			problem(path, `env.exec timeout is seconds, so ${raw} waits ${seconds} seconds; 20 seconds is 20, not 20_000`);
	}
}
