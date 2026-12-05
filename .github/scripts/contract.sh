#!/usr/bin/env bash
# Fail when savvy-progress's settings drift from CONTRACT.md, or the stage words in code from plugin.json.
# Tests cannot read plugin.json (the test sandbox loads code files only), so this runs in CI.
#   contract.sh [repo root]
set -euo pipefail
root=${1:-.}
pj="$root/plugins/savvy-progress/.claude-plugin/plugin.json"
code="$root/plugins/savvy-progress/hooks/register.tsx"
fail=0

# The settings block: every userConfig key with its default and options, exactly.
want=$(sed -n '/<!-- settings:savvy-progress -->/,/<!-- \/settings:savvy-progress -->/p' "$root/CONTRACT.md" | sed '1,2d;$d' | sed '$d')
have=$(jq -c '.userConfig | map_values({default} + (if .options then {options} else {} end))' "$pj")
if [ "$(jq -cS . <<<"$want")" != "$(jq -cS . <<<"$have")" ]; then
  echo "::error::savvy-progress userConfig differs from the settings block in CONTRACT.md"
  diff <(jq -S . <<<"$want") <(jq -S . <<<"$have") || true
  fail=1
fi

# DEFAULT_STAGES, used when the stages option is not a list, must equal plugin.json's default.
line=$(grep -m1 '^const DEFAULT_STAGES = \[' "$code") || { echo "::error::DEFAULT_STAGES not found in $code"; exit 1; }
stages=$(sed "s/^const DEFAULT_STAGES = //; s/'/\"/g" <<<"$line" | jq -c .)
if [ "$stages" != "$(jq -c '.userConfig.stages.default' "$pj")" ]; then
  echo "::error::DEFAULT_STAGES in register.tsx differs from the stages default in plugin.json"
  echo "code:        $stages"
  echo "plugin.json: $(jq -c '.userConfig.stages.default' "$pj")"
  fail=1
fi

[ $fail = 0 ] && echo "contract: settings and stage words match"
exit $fail
