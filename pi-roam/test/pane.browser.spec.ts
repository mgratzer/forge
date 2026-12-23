// Named .spec.ts, as every test here: `claude plugin test` at the repository's root runs every *.test.ts below it.
// The Forge pane on a real page: a session in a git repository, a typed `/forge-ship --guard 42` answered by the test
// model with findings and a risk verdict, the pane opened beside the transcript; then the demo. Needs a Chromium:
// `CHROMIUM_BIN="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" npm run test:browser`. Screenshots go to
// `test/screens/`.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	type FolderPath,
	idOf,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ids,
	type OpenedPage,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	within,
} from "@earendil-works/pi-roam/v1/testing";

const ANSWER = `Shipped.

### src/limiter.js
- [P1] the bucket map grows without bound
- [P2] the 429 omits Retry-After

## Risk

**Verdict:** needs review, judged on 3f9c2a1e8b

- Size: 412 counted lines → over 400

**Where to look** (needs review only)
- \`src/auth.js:31\`: does SameSite break the callback?

**Result:** review-ready`;

const SCREENS = new URL("./screens/", import.meta.url).pathname;

describe("the Forge pane", { skip: process.env.CHROMIUM_BIN === undefined }, () => {
	let page: OpenedPage;
	let folder: FolderPath;
	let home: WorkspaceId;
	let session: SessionId;
	/** A session without a run: where the pane offers the demo. */
	let quiet: SessionId;
	let pi: string;
	let copy: string;

	before(async () => {
		folder = ids.folder(await mkdtemp(join(tmpdir(), "forge-lens-")));
		execFileSync("git", ["init", "-q", folder]);
		execFileSync("git", ["-C", folder, "remote", "add", "origin", "https://github.com/acme/notes.git"]);
		// The repository as Pi Roam installs it, without the plugin's node_modules (they hold Pi Roam's built-ins, and
		// plugins never lie inside one another); a home of its own, where the plugin installs the skills.
		copy = await mkdtemp(join(tmpdir(), "forge-plugin-"));
		const source = new URL("../..", import.meta.url).pathname;
		await cp(source, join(copy, "forge"), {
			recursive: true,
			filter: (path) =>
				!/\/(node_modules|\.git|test|\.claude|forge-skills-workspace)(\/|$)/.test(path.slice(source.length - 1)),
		});
		process.env.HOME = join(copy, "home");
		await mkdir(process.env.HOME);
		page = await openPage(
			{
				plugins: [TEST_MODEL_PROVIDER, join(copy, "forge")],
				as: (server, ctx) => owner(server, ctx),
				viewport: { width: 1400, height: 1000, phone: false },
			},
			context,
		);
		const by = { kind: "person", person: page.as.person } as const;
		const t = page.server;
		home = await t.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const pi = await things.pi({}, ctx);
			return (await makeWorkspace(things, Project, { workspace: pi, name: "Notes", input: { folder }, by }, ctx))
				.workspace;
		}, context);
		const provider = await testModelProvider(t, { workspace: home, by: page.as, script: [ANSWER] }, context);
		const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
		session = await t.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const made = await makeWorkspace(
				things,
				SessionWorkspace,
				{ workspace: home, name: "Ship 42", input: { model }, by },
				ctx,
			);
			return sessionOf(made.workspace);
		}, context);
		quiet = await t.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const made = await makeWorkspace(
				things,
				SessionWorkspace,
				{ workspace: home, name: "Quiet", input: { model }, by },
				ctx,
			);
			return sessionOf(made.workspace);
		}, context);
		pi = await t.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
		// The owner types the command, as from the composer.
		await (await t.client(page.as, context)).root(async (ctx) => {
			const listed = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
			const [row] = (await until(listed.list, (list) => list.rows.length > 0, within("A's row", ctx))).rows;
			const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
			const main = (await until(agent.main, (key) => key !== null, within("A's main", ctx)))!;
			const feed = await ctx.get(AgentConversation, { session, conversation: main });
			await withTicks(feed, "send")!.submit(
				{ parts: ["/forge-ship --guard 42"], whenBusy: "steer", requestId: uuidv7() },
				ctx,
			);
		}, context);
	});

	after(async () => {
		await page?.close(context);
		await rm(folder, { recursive: true, force: true });
		await rm(copy, { recursive: true, force: true });
	});

	it("follows the run the transcript holds", async () => {
		// The session alone: the run opens the pane by itself.
		await page.open(`/w/${pi}/${home}/${session}?app=pi.coding.app`);
		const { browser } = page;
		await browser.wait(`document.querySelector("[data-forge-lens]")`);
		await browser.wait(`document.querySelector("[data-forge-risk]")`);
		await browser.screenshot(join(SCREENS, "run.png"));
		const text = await browser.text("[data-forge-lens]");
		assert.match(text, /\/forge-ship --guard 42/);
		assert.match(text, /bucket map grows without bound/);
		assert.match(text, /Needs review/);
		assert.equal(
			await browser.evaluate(`document.querySelector('[data-forge-step="implement"]').dataset.state`),
			"now",
		);
		assert.match(text, /\.git|Unattended Shipping/);
	});

	it("asks gh on the machine for the PR a guard run names", async () => {
		await (await page.server.client(page.as, context)).root(async (ctx) => {
			const listed = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
			const [row] = (await until(listed.list, (list) => list.rows.length > 0, within("A's row", ctx))).rows;
			const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
			const main = (await until(agent.main, (key) => key !== null, within("A's main", ctx)))!;
			const feed = await ctx.get(AgentConversation, { session, conversation: main });
			await withTicks(feed, "send")!.submit(
				{ parts: ["/forge-guard 1"], whenBusy: "steer", requestId: uuidv7() },
				ctx,
			);
		}, context);
		const { browser } = page;
		// acme/notes#1 is no PR this machine's gh may read: its words show, or the PR when it can.
		const lens = `document.querySelector("[data-forge-lens]").textContent`;
		await browser.wait(
			`${lens}.includes("/forge-guard 1") && (${lens}.includes("No PR yet") || ${lens}.includes("#1 "))`,
		);
		await browser.screenshot(join(SCREENS, "guard.png"));
	});

	it("installed the forge skills and their commands in the home", async () => {
		const home = join(copy, "home", ".config", "pi");
		const skills = await readdir(join(home, "skills"));
		assert.ok(skills.includes("forge-ship") && skills.includes("forge-shape"), skills.join(", "));
		assert.match(await readFile(join(home, "prompts", "forge-ship.md"), "utf8"), /\/forge-ship \$ARGUMENTS/);
	});

	it("plays the demo to merge-ready where no run is", async () => {
		await page.open(`/w/${pi}/${home}/${quiet}/-/~side/mgratzer.forge.lens?app=pi.coding.app`);
		const { browser } = page;
		await browser.wait(
			`[...document.querySelectorAll("[data-forge-lens] button")].some((b) => b.textContent === "Play demo")`,
		);
		await browser.evaluate(
			`[...document.querySelectorAll("[data-forge-lens] button")].find((b) => b.textContent === "Play demo").click()`,
		);
		await browser.wait(`document.querySelector('[data-forge-next^="! gh pr merge"]')`);
		await browser.screenshot(join(SCREENS, "demo.png"));
		const text = await browser.text("[data-forge-lens]");
		assert.match(text, /merge-ready/);
		assert.match(text, /Low risk/);
	});
});
