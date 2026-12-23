# Forge

Forge is a collection of agent skills that define a structured development workflow with pluggable issue tracking, following the [Agent Skills](https://agentskills.io) standard. The skills are Markdown prompts, plus one bash script they share for reading PR state, with no build system. The repository root is also a Claude Code plugin that adds the lens (`lens/`), an optional TypeScript view over the text the skills print; see [Lens](docs/lens.md). `pi-roam/` is the Pi Roam plugin: the same lens as a session pane, and the skills and their `/forge-…` commands installed into Pi Roam's folders as it loads; the root `package.json` lists it for Pi Roam's `git:github.com/mgratzer/forge` install, which follows `main`. The skills never depend on the lens, and launchers and worktree setup stay the user's.

## Commands

```bash
scripts/check-skills.sh                            # skill and doc conventions, the lens contract (Node 22.6+), the PR-state script's tests (jq); prints nothing when healthy
npx @biomejs/biome@2.6.2 check --write .           # lint and format the lens (the version in biome.json)
claude plugin validate . && claude plugin test .   # plugin manifests and lens tests
(cd pi-roam && npm ci --ignore-scripts && npm run check && npm test)   # the Pi Roam plugin (Node 26.15.1+)
```

Shared modules are edited only in `skills/_shared/`. `scripts/sync-shared.sh` copies into each skill the ones it refers to, and `scripts/check-skills.sh` fails when a copy drifts. Both plugins run the lens's pure modules (`lens/hooks/parse.ts`, `model.ts`, `demo.ts`, `lens/types/index.d.ts`): `pi-roam/` imports them, so their imports carry the `.ts` extension, they import nothing from Claude Code, and a change to them passes both plugins' checks.

## Documentation

| Document | Purpose |
|----------|---------|
| [Testing](docs/testing.md) | Exercising a skill change in a sandbox, per-skill scenarios |
| [Unattended Shipping](docs/unattended.md) | Guard loop, launchers, project setup |
| [Lens](docs/lens.md) | The lens's views and the text formats it reads |
