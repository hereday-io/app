#!/usr/bin/env bash
# gather_git.sh — dump one week's git activity on main in a format that's easy to summarize.
#
# Usage: gather_git.sh [repo_path] [start_date] [end_date]
#   start_date / end_date: YYYY-MM-DD, America/Chicago. The window is
#   [start_date 00:00, end_date 00:00). Defaults: the 7 days ending today at 00:00.
#
# Needs only git (no gh login). Merged PRs come from the merge commits on main.

set -euo pipefail

REPO_PATH="${1:-.}"
TZ_NAME="America/Chicago"

day_offset() { # day_offset N -> YYYY-MM-DD for today minus N days (GNU or BSD date)
  TZ="$TZ_NAME" date -d "$1 days ago" +%Y-%m-%d 2>/dev/null || TZ="$TZ_NAME" date -v-"$1"d +%Y-%m-%d
}

END_DATE="${3:-$(day_offset 0)}"
START_DATE="${2:-$(day_offset 7)}"

cd "$REPO_PATH"

if [ "$(git rev-parse --is-shallow-repository)" = "true" ]; then
  echo "ERROR: this clone is shallow, so commit stats would be wrong." >&2
  echo "Run: git fetch --depth=1000 origin main   (or clone with --filter=blob:none)" >&2
  exit 1
fi

# Use the remote main if we have it, so a stale local branch doesn't hide work.
REF="main"
git rev-parse --verify -q origin/main >/dev/null && REF="origin/main"

SINCE="$START_DATE 00:00 $TZ_NAME"
UNTIL="$END_DATE 00:00 $TZ_NAME"
RANGE=(--since="$SINCE" --until="$UNTIL")

echo "=== REPO: $(git config --get remote.origin.url || basename "$(pwd)") ($REF) ==="
echo "=== WINDOW: $START_DATE 00:00 to $END_DATE 00:00 ($TZ_NAME) ==="
echo ""

echo "=== COMMITS (no merges) ==="
git log "$REF" "${RANGE[@]}" --no-merges --date=short --pretty=format:"%h | %ad | %aN | %s"
echo ""
echo "($(git log "$REF" "${RANGE[@]}" --no-merges --oneline | wc -l | tr -d ' ') commits)"
echo ""

echo "=== MERGED PRs (from merge commits) ==="
# Merge commit subject: "Merge pull request #N from owner/branch"; body line 1 is the PR title.
git log "$REF" "${RANGE[@]}" --merges --date=short --pretty=format:"%h%x1f%ad%x1f%s%x1f%b%x1e" \
  | awk -v RS='\x1e' -F '\x1f' '
      $3 ~ /^Merge pull request #[0-9]+/ {
        match($3, /#[0-9]+/); num = substr($3, RSTART, RLENGTH)
        branch = $3; sub(/^Merge pull request #[0-9]+ from [^\/]+\//, "", branch)
        title = $4; sub(/^\n+/, "", title); sub(/\n.*/, "", title)
        if (title == "") title = branch
        hash = $1; gsub(/^\n+/, "", hash)
        n++; printf "%s | %s | %s | %s | %s\n", num, $2, hash, branch, title
      }
      END { printf "(%d merged PRs)\n", n }'
echo ""

echo "=== LAST COMMIT BEFORE THE WINDOW ==="
git log "$REF" -1 --until="$SINCE" --date=short --pretty=format:"%h | %ad | %s" || true
echo ""
echo ""

echo "=== FILES CHANGED (top 20) ==="
git log "$REF" "${RANGE[@]}" --no-merges --name-only --pretty=format: \
  | grep -v '^$' | sort | uniq -c | sort -rn | head -20 || echo "(no file changes)"
echo ""

echo "=== DIFF SIZE ==="
BASE=$(git rev-list -1 --before="$SINCE" "$REF" || true)
TIP=$(git rev-list -1 --before="$UNTIL" "$REF" || true)
if [ -n "$BASE" ] && [ -n "$TIP" ]; then
  git diff --shortstat "$BASE" "$TIP"
else
  echo "(not enough history to measure)"
fi
echo ""

echo "=== CONTRIBUTORS (names per .mailmap) ==="
git log "$REF" "${RANGE[@]}" --no-merges --pretty=format:"%aN" | sort | uniq -c | sort -rn || echo "(no contributors)"
