#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
STATE="$ROOT/state"
AGENT_DIR="$ROOT/agents/builder"
SYSTEM_PATH="$AGENT_DIR/system.md"
SCHEMA_PATH="$AGENT_DIR/schema.json"

mkdir -p "$STATE"/iterations "$STATE"/snapshots "$STATE"/logs

for p in "$SYSTEM_PATH" "$SCHEMA_PATH"; do
  if [[ ! -f "$p" ]]; then
    echo "builder: missing $p" >&2
    exit 1
  fi
done

SYSTEM="$(cat "$SYSTEM_PATH")"
SCHEMA="$(cat "$SCHEMA_PATH")"

# Reap child processes (inotifywait) on exit/signal. Disarm the trap first so
# the kill doesn't re-enter this handler — `kill 0` would signal ourselves and
# recurse into a segfault.
cleanup() {
  trap - EXIT INT TERM
  pkill -P $$ 2>/dev/null || true
}
trap cleanup EXIT INT TERM

iso_now() { date -u +%Y-%m-%dT%H:%M:%SZ; }

append_status() {
  local line="$1"
  local json
  json="$(jq -nc --arg agent builder --arg ts "$(iso_now)" --arg line "$line" \
    '{agent:$agent, ts:$ts, line:$line}')"
  printf '%s\n' "$json" >> "$STATE/status.jsonl"
}

latest_iter_num() {
  local max=-1
  shopt -s nullglob
  for f in "$STATE"/iterations/*.md; do
    local base
    base="$(basename "$f" .md)"
    [[ "$base" =~ ^[0-9]+$ ]] || continue
    (( base > max )) && max=$base
  done
  shopt -u nullglob
  echo "$max"
}

build_one() {
  local n="$1"
  local iter_file="$STATE/iterations/$n.md"
  local sentinel="$STATE/iterations/$n.architectline.txt"
  local snap="$STATE/snapshots/page-state-iter-$n.json"
  local live="$STATE/page-state.json"
  local log="$STATE/logs/builder-$n.jsonl"

  # The architectline sidecar is Architect's "iteration fully written" signal.
  # Without it the .md may still be mid-write — skip; the sidecar event re-triggers us.
  [[ -f "$iter_file" && -f "$sentinel" ]] || return 0
  # Idempotent: a finished snapshot is immutable, never rebuild it.
  [[ -f "$snap" ]] && return 0

  append_status "Builder: pakt iteratie $n op …"

  local prompt
  prompt="Hier is de iteratie-markdown:"$'\n\n```markdown\n'"$(cat "$iter_file")"$'\n```\n\n'
  prompt+="Lever het page-state object volgens je schema."

  local raw
  raw="$(printf '%s' "$prompt" | timeout 120s claude -p \
      --model haiku \
      --append-system-prompt "$SYSTEM" \
      --json-schema "$SCHEMA" \
      --output-format json \
      --max-budget-usd 0.3 \
      --allowed-tools "Read" \
      --permission-mode acceptEdits \
      2> "$log")" || true

  # Keep the full envelope for post-mortem if anything below fails.
  printf '%s\n' "$raw" >> "$log"

  # The schema-shaped object lands in .structured_output when the structured-output
  # path fires, but with an --append-system-prompt the model instead emits it as
  # fenced JSON in .result. Try the clean path first, then strip a ```json fence.
  local page
  page="$(printf '%s' "$raw" | jq -ce '.structured_output // empty' 2>/dev/null || true)"
  if [[ -z "$page" ]]; then
    page="$(printf '%s' "$raw" | jq -r '.result // empty' 2>/dev/null \
      | sed '/^[[:space:]]*```/d' \
      | jq -ce '.' 2>/dev/null || true)"
  fi

  if [[ -z "$page" || "$page" == "null" ]]; then
    append_status "Builder: iteratie $n viel uit z'n handen — geen geldige page-state."
    return 0
  fi

  # The model can't know the real wall-clock time; stamp it ourselves.
  page="$(printf '%s' "$page" | jq -c --arg ts "$(iso_now)" '.updated_at = $ts')"

  # Atomic snapshot write (immutable once placed).
  printf '%s\n' "$page" > "$snap.tmp" && mv "$snap.tmp" "$snap"

  # Atomic live write — only if this really is the newest iteration, so a slow
  # Builder job for an old iteration never clobbers a fresher page-state.json.
  if [[ "$n" == "$(latest_iter_num)" ]]; then
    printf '%s\n' "$page" > "$live.tmp" && mv "$live.tmp" "$live"
  fi

  local name
  name="$(printf '%s' "$page" | jq -r '.name')"
  append_status "Builder: page-state voor '$name' is klaar (iter $n)."
}

# Pre-scan: build any iterations written while we were offline.
# `|| true` keeps one bad iteration from killing the agent under `set -e`.
shopt -s nullglob
for f in "$STATE"/iterations/*.md; do
  n="$(basename "$f" .md)"
  [[ "$n" =~ ^[0-9]+$ ]] || continue
  build_one "$n" || true
done
shopt -u nullglob

echo "builder: watching $STATE/iterations"

# Watch. Trigger on either the iteration .md or its architectline sentinel —
# build_one only proceeds once both exist, so whichever lands second wins.
inotifywait -m -e moved_to,create --format '%f' "$STATE/iterations" 2>/dev/null |
while read -r filename; do
  case "$filename" in
    *.architectline.txt)
      n="${filename%.architectline.txt}"
      [[ "$n" =~ ^[0-9]+$ ]] && build_one "$n" || true
      ;;
    *.md)
      n="${filename%.md}"
      [[ "$n" =~ ^[0-9]+$ ]] && build_one "$n" || true
      ;;
  esac
done
