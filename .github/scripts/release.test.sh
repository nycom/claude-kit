#!/usr/bin/env bash
# Dry run of `versions.sh release` against a throwaway repo: a local bare origin and a stub gh,
# so no tag or release reaches GitHub. Checks that <name>--v<version> tags are added beside the
# <name>-v<version> ones and that no existing tag is ever moved or deleted.
set -euo pipefail
script="$(cd "$(dirname "$0")" && pwd)/versions.sh"
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
export RUNNER_TEMP=$tmp GITHUB_REPOSITORY=test/repo GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t

# gh stub: `release view` succeeds only for a release created earlier; `release create` records it.
mkdir "$tmp/bin"
cat > "$tmp/bin/gh" <<'EOF'
#!/usr/bin/env bash
log="$RUNNER_TEMP/releases"; touch "$log"
case "$1 $2" in
  'release view') grep -qxF "$3" "$log" ;;
  'release create') echo "$3" >> "$log" ;;
  *) echo "gh stub: unexpected $*" >&2; exit 1 ;;
esac
EOF
chmod +x "$tmp/bin/gh"; export PATH="$tmp/bin:$PATH"

# The branch is pinned: with config nulled, git's built-in default may be master.
git init -q --bare -b main "$tmp/origin.git"
git clone -q "$tmp/origin.git" "$tmp/w" 2>/dev/null
cd "$tmp/w"
git symbolic-ref HEAD refs/heads/main
manifest() { mkdir -p "plugins/$1/.claude-plugin"; printf '{"name":"%s","version":"%s"}\n' "$1" "$2" > "plugins/$1/.claude-plugin/plugin.json"; }
remote() { git ls-remote origin "refs/tags/$1" | cut -f1; }
fail() { echo "FAIL: $*"; exit 1; }
release() { bash "$script" release > "$tmp/out" 2>&1 || { cat "$tmp/out"; fail "release exited non-zero"; }; }

# Released before this change: a-v1.0.0 with its release, and no a--v1.0.0.
manifest a 1.0.0; manifest b 2.0.0; git add -A; git commit -qm one
old=$(git rev-parse HEAD)
git tag a-v1.0.0
git push -q origin main refs/tags/a-v1.0.0
echo a-v1.0.0 > "$tmp/releases"
# A stray b--v2.0.0 somewhere else: it must stay where it is.
echo x > stray; git add stray; git commit -qm stray; stray=$(git rev-parse HEAD)
git tag b--v2.0.0
git push -q origin refs/tags/b--v2.0.0
git rm -q stray; echo docs > plugins/a/README.md; git add -A; git commit -qm docs; git push -q origin main

release
[ "$(remote a--v1.0.0)" = "$old" ] || fail "a--v1.0.0 not added at a-v1.0.0's commit"
[ "$(remote a-v1.0.0)" = "$old" ] || fail "a-v1.0.0 moved"
[ "$(remote b-v2.0.0)" = "$(git rev-parse HEAD)" ] || fail "b-v2.0.0 not tagged"
[ "$(remote b--v2.0.0)" = "$stray" ] || fail "existing b--v2.0.0 was moved"
grep -qxF b-v2.0.0 "$tmp/releases" || fail "b 2.0.0 not released"
[ "$(grep -c . "$tmp/releases")" = 2 ] || fail "a release was made twice or under a -- tag"

# A new version gets both tags on the same commit, and one release under the -v tag.
manifest a 1.1.0; echo 1 > plugins/a/x.js; git add -A; git commit -qm bump; git push -q origin main
release
head=$(git rev-parse HEAD)
[ "$(remote a-v1.1.0)" = "$head" ] && [ "$(remote a--v1.1.0)" = "$head" ] || fail "a 1.1.0 tags missing"
[ "$(tail -1 "$tmp/releases")" = a-v1.1.0 ] || fail "a 1.1.0 not released under a-v1.1.0"

# Run again: nothing changes.
before=$(git ls-remote --tags origin)
release
[ "$before" = "$(git ls-remote --tags origin)" ] || fail "a second run changed tags"
[ "$(grep -c . "$tmp/releases")" = 3 ] || fail "a second run made a release"

echo "release dry run: ok"
