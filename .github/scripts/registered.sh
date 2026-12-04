#!/usr/bin/env bash
# Fail when a mod stops registering a tool or command that people and other mods call by name.
#   registered.sh <plugin> <report.json> [kind:name ...]
# <report.json> is `claude plugin validate --json <plugin dir>` from Claude Code 2.1.333 or later.
# Each kind:name is expected on top of the table below.
set -euo pipefail

# plugin kind name. Skills, other mods and saved sessions use these names: do not rename them.
EXPECTED='
savvy-progress tool progress
savvy-progress tool step
savvy-progress command agents-info
session-band command session_data
'

# One "kind<TAB>name" line per name the report lists. Read from a 2.1.336 report:
# .contents[].modules[].uses.registers has the keys command, tool and agent (arrays of bare names)
# and unread (the mark for calls that may register other names, ignored here).
NAMES_JQ='.contents[]?.modules[]?.uses.registers? // empty
  | to_entries[] | select(.key == "command" or .key == "tool" or .key == "agent")
  | .key as $k | .value[]? | select(type == "string") | "\($k)\t\(.)"'

usage='usage: registered.sh <plugin> <report.json> [kind:name ...]'
plugin=${1:?$usage}
report=${2:?$usage}
shift 2

want=$(awk -v p="$plugin" '$1 == p { print $2 "\t" $3 }' <<<"$EXPECTED")
for extra in "$@"; do want+=$'\n'"${extra%%:*}"$'\t'"${extra#*:}"; done
want=$(sed '/^$/d' <<<"$want")
[ -n "$want" ] || { echo "$plugin: no names expected"; exit 0; }

jq -e 'type == "object"' "$report" >/dev/null 2>&1 || {
  echo "::error::$plugin: $report is not a report from claude plugin validate --json"; exit 1; }
have=$(jq -r "$NAMES_JQ" "$report")
[ -n "$have" ] || {
  echo "::error::$plugin: the report lists no registered names: the mod registers nothing, Claude Code is older than 2.1.333, or the report changed shape"; exit 1; }

fail=0
while IFS=$'\t' read -r kind name; do
  if grep -qxF -e "$kind"$'\t'"$name" <<<"$have"; then
    echo "$plugin: $kind $name"
  else
    echo "::error::$plugin no longer registers the $kind $name"; fail=1
  fi
done <<<"$want"
exit $fail
