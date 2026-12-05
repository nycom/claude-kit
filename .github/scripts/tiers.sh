#!/usr/bin/env bash
# Fail when a savvy-flow agent's model or effort differs from the panel's tier table (TIER_MODEL in
# savvy-progress), or a tier and its agents/savvy-<tier>.md do not come in pairs.
#   tiers.sh [repo root]
set -euo pipefail
root=${1:-.}
code="$root/plugins/savvy-progress/hooks/register.tsx"
agents="$root/plugins/savvy-flow/agents"

# "tier<TAB>model<TAB>effort", lower-case, from the lines `  tier: 'Model · effort',` of TIER_MODEL.
block=$(sed -n '/^const TIER_MODEL: Record<string, string> = {$/,/^}$/p' "$code" | sed '1d;$d')
table=$(sed -nE "s/^  ([a-z]+): '([^ ]+) · ([^']+)',$/\1\t\2\t\3/p" <<<"$block" | tr '[:upper:]' '[:lower:]')
[ -n "$table" ] || { echo "::error::TIER_MODEL not found in $code"; exit 1; }
# Every entry must parse: a line in another form would otherwise go unchecked.
[ "$(grep -c . <<<"$block")" = "$(grep -c . <<<"$table")" ] || {
  echo "::error::TIER_MODEL has a line not in the form \`  tier: 'Model · effort',\`"; exit 1; }
# The tier enum the tools offer (TIERS) and the table name the same tiers.
tiers=$(grep -m1 '^const TIERS: readonly string\[\] = \[' "$code" | grep -oE "'[a-z]+'" | tr -d "'" | sort)
[ "$tiers" = "$(cut -f1 <<<"$table" | sort)" ] || {
  echo "::error::TIERS ($(echo $tiers)) and TIER_MODEL ($(cut -f1 <<<"$table" | sort | xargs)) name different tiers"; exit 1; }

# A frontmatter field of an agent file: the first `key: value` line between the --- fences.
field() { awk -v k="$2" '/^---$/ { n++; next } n == 1 && $1 == k":" { print $2; exit }' "$1"; }

fail=0
while IFS=$'\t' read -r tier model effort; do
  f="$agents/savvy-$tier.md"
  if [ ! -f "$f" ]; then echo "::error::tier $tier has no agents/savvy-$tier.md"; fail=1; continue; fi
  got="$(field "$f" model) $(field "$f" effort)"
  if [ "$got" = "$model $effort" ]; then echo "savvy-$tier: $got"
  else echo "::error::savvy-$tier.md says '$got', TIER_MODEL says '$model $effort'"; fail=1; fi
done <<<"$table"
for f in "$agents"/savvy-*.md; do
  tier=$(basename "$f" .md); tier=${tier#savvy-}
  cut -f1 <<<"$table" | grep -qxF "$tier" || { echo "::error::$(basename "$f") has no TIER_MODEL entry"; fail=1; }
done
exit $fail
