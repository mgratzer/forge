#!/usr/bin/env bash
# Structural checks for the skills. Prints each problem and
# exits 1 when there is one; prints nothing and exits 0 when healthy.
set -uo pipefail
cd "$(dirname "$0")/.."

problems=$(
	# Every skill bundles an exact copy of the shared files it refers to,
	# every reference names a file, and every shared file is used
	scripts/sync-shared.sh --check

	# Installers drop a symlink that leaves the skill and still report success
	find skills -type l | sed 's/^/symlink: /'

	# No sibling-relative links: agents resolve .. from the install path. From a
	# skill's subdirectory (references/), ../_shared/ is the skill's own copy.
	grep -rn "\.\./_shared" skills/_shared/ skills/forge-*/*.md
	find skills/forge-* -mindepth 2 -name '*.md' -exec grep -Hn "\.\./\.\./_shared" {} +

	# A shared file is read from <skill>/_shared/, where ../forge-*/ doesn't exist
	grep -rn "\.\./forge-" skills/_shared/

	# The PR-state script parses, passes shellcheck where installed,
	# and reads its fixtures as expected (the test needs jq)
	for f in skills/_shared/scripts/*.sh; do bash -n "$f" 2>&1; done
	command -v shellcheck >/dev/null && shellcheck -S warning skills/_shared/scripts/*.sh scripts/test-pr-state.sh
	bash scripts/test-pr-state.sh

	# The Pi Roam plugin's lens modules are copies of lens/hooks/
	scripts/sync-lens.sh --check

	# Each format the lens parses still parses from the file that defines it (needs Node 22.6+)
	node --experimental-strip-types --no-warnings scripts/check-lens-contract.ts 2>&1

	# Skill and role shape, links, and the facts docs repeat from code (the rules are the script)
	node --experimental-strip-types --no-warnings scripts/check-conventions.ts 2>&1

	# Frontmatter `name` matches the directory, or installers skip the skill
	for f in skills/forge-*/SKILL.md; do
		dir=$(basename "$(dirname "$f")")
		grep -q "^name: ${dir}\$" "$f" || echo "$f: name is not ${dir}"
	done

	# Markdown written by hand uses no em dashes (text forge writes for people has none either)
	git grep -n '—' -- ':(glob)*.md' ':(glob)skills/**/*.md' ':(glob)docs/**/*.md' | sed 's/^/em dash: /'

	# A description with ": " must be quoted; installers parse YAML strictly
	grep -nE '^description: [^"'"'"'].*: ' skills/*/SKILL.md skills/_shared/roles/*.md
)

[ -z "$problems" ] && exit 0
echo "$problems"
exit 1
