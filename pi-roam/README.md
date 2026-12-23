# Forge

forge for Pi Roam: the forge skills and their `/forge-…` commands, installed with the plugin, and the lens, a session
pane that follows a forge run (`/forge-ship`, `/forge-guard`, `/forge-land`, …) from the text the skills already print.
It is the Pi Roam counterpart of forge's Claude Code plugin, in the same repository: the skills are the same files.

## Install

Pi Roam 1.10 or a later 1.x (tried on 1.10.0). On the machine your Pi runs on, while it runs:

```sh
pi-roam plugin install git:github.com/mgratzer/forge
```

Or on the Plugins page: **Add plugin**, then `https://github.com/mgratzer/forge`. Pi Roam shows what it found and asks
before it installs; it clones the repository and loads this folder, which the root `package.json` lists in
`chord.plugins`. Add `--pi <name>` when your Pi isn't the default one. A plugin runs with the rights of your Pi, and
this one writes the skills and commands into your home folder (below): look at its code first.

The address follows `main`. Update and remove with the same address:

```sh
pi-roam plugin update git:github.com/mgratzer/forge
pi-roam plugin remove git:github.com/mgratzer/forge
```

Removing leaves the skills and commands it wrote: delete the `forge-*` folders in `~/.config/pi/skills/` and the
`forge-*.md` templates in `~/.config/pi/prompts/`.

## What it adds

- **The skills.** Each time the plugin loads (start, apply, update) it copies the repository's `skills/forge-*` into
  `~/.config/pi/skills/`, where Pi Roam offers your skills, so they follow the plugin's version. A copy carries
  `.installed-by-mgratzer-forge`; a skill of the same name without it is yours and stays as it is.
- **The `/forge-…` commands.** A prompt template per skill in `~/.config/pi/prompts/`, so `/forge-ship 42` works as in
  Claude Code. Each keeps the command as its first line and names the skill's file by full path, since
  `forge-setup-project` and `forge-shape` are offered to the model only when mentioned. Templates it writes say
  `installed-by: mgratzer.forge`; others are yours.
- **The Forge pane**, in the "+" menu of a session's area. It opens by itself when a run starts, once per run. It
  shows the run, where it came from (the Issue, plan file or description) and its PR; where it is now and what to run
  next (with Send); the risk verdict and where to look; the findings still open; the pipeline and a timeline. A guard
  or land run on the same PR continues the run before. With no run, **Play demo** replays a guarded ship run without
  touching GitHub.

Not carried over from Claude Code: the status line, the prompt suggestion (Send stands for it), notifications, the
one-time AGENTS.md toast and `/forge config`.

## How it reads a run

Claude Code's lens follows hooks; on Pi Roam the transcript is the record of the same events, so the pane reads the
conversation's entries (the newest 2000 as it opens, then the new ones every few seconds while the agent works) and
replays them (`lens/replay.ts`) through the Claude Code lens's own pure modules, imported from the repository's
`lens/hooks/` (`parse.ts`, `model.ts`, `demo.ts`) and `lens/types/index.d.ts`: Pi Roam's build inlines a file of the
same repository, so one change reaches both lenses.

| Claude Code event | Pi Roam entry |
| --- | --- |
| `prompt.submit` of `/forge-x args` | an input whose said text starts with `/forge-x` (typed, or a template's first line) |
| the Skill tool, `skill.prompt` | an `@forge-x` skill mention; a `read` of `…/forge-x/SKILL.md` while no run is open |
| a Read or `cat` of a composed skill's file | the same, by `read`, `bash` or a code mode script |
| the status call in a Bash command | the same in `bash`'s `command` or a script's `code`; a stage start counts at once, a terminal state once the call succeeded |
| `gh pr create`'s URL | the same, only into the session's repository (its `origin`) |
| an Agent result, a delivered report | a subagent tool's result, a script waiting on one, an input from a subagent |
| `turn.complete` | an answer calling no tool: its `## Risk`, `**Result:**`, findings and triage |

The PR, AGENTS.md and the remote come from the session's machine through `ForgeLens { session }` on the server: git
and `gh pr view` run there, for a caller with Use on the machine (the agents' Work), so nothing runs for a viewer.

## Develop

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
# the pane on a real page (headless Chrome), screenshots in test/screens/
CHROMIUM_BIN="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" npm run test:browser
```

Run from a checkout: `pi-roam plugin install ~/path/to/forge` (the repository's folder, not this one: the root's
`package.json` names it), then `pi-roam apply` after an edit. Remove the git source first: two sources can't both
claim `mgratzer.forge`.
