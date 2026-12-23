#!/usr/bin/env bash
# Copies the lens's pure modules (lens/hooks/parse.ts, model.ts, demo.ts and the types) into the Pi Roam plugin as
# pi-roam/lens/, with the imports Pi Roam's build takes (`.ts` extensions), so both lenses read forge's text contracts
# with the same code. A plugin can't import them from outside its folder under Pi Roam's compiler options.
#
#   scripts/sync-lens.sh           write the copies
#   scripts/sync-lens.sh --check   write nothing; print each stale copy
set -euo pipefail
cd "$(dirname "$0")/.."

dest=pi-roam/lens

# A module's copy: a generated-file note, then the module with its imports rewritten.
copy() {
	local name=$1
	echo "// Generated from lens/hooks/$name.ts by scripts/sync-lens.sh: edit that file, then run the script."
	sed -e 's#from "\./parse"#from "./parse.ts"#' -e 's#from "\./model"#from "./model.ts"#' \
		-e 's#from "\.\./types"#from "./types.ts"#' "lens/hooks/$name.ts"
}

# The types without Claude Code's state declaration, which names Claude Code's module.
types() {
	echo "// Generated from lens/types/index.d.ts by scripts/sync-lens.sh: edit that file, then run the script."
	sed '/^declare module "claude-code"/,$d' lens/types/index.d.ts
}

status=0
for name in parse model demo types; do
	if [ "$name" = types ]; then out=$(types); else out=$(copy "$name"); fi
	if [ "${1:-}" = --check ]; then
		if [ "$out" != "$(cat "$dest/$name.ts" 2>/dev/null)" ]; then
			echo "stale: $dest/$name.ts (run scripts/sync-lens.sh)"
			status=1
		fi
	else
		printf '%s\n' "$out" >"$dest/$name.ts"
	fi
done
exit $status
