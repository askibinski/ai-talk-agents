#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
STATE="$ROOT/state"
AGENT_DIR="$ROOT/agents/architect"
SYSTEM_PATH="$AGENT_DIR/system.md"
DEBOUNCE_S=5

mkdir -p "$STATE"/extractions "$STATE"/iterations "$STATE"/logs

if [[ ! -f "$SYSTEM_PATH" ]]; then
  echo "architect: missing $SYSTEM_PATH" >&2
  exit 1
fi

SYSTEM="$(cat "$SYSTEM_PATH")"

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
  json="$(jq -nc --arg agent architect --arg ts "$(iso_now)" --arg line "$line" \
    '{agent:$agent, ts:$ts, line:$line}')"
  printf '%s\n' "$json" >> "$STATE/status.jsonl"
}

next_iter_num() {
  local max=0
  shopt -s nullglob
  for f in "$STATE"/iterations/*.md; do
    local base
    base="$(basename "$f" .md)"
    [[ "$base" =~ ^[0-9]+$ ]] || continue
    (( base > max )) && max=$base
  done
  shopt -u nullglob
  echo $((max + 1))
}

list_unseen() {
  shopt -s nullglob
  for f in "$STATE"/extractions/*.md; do
    local id status
    id="$(basename "$f" .md)"
    # Skip if Scout hasn't dropped the scoutline sentinel yet — without it the
    # extraction file may still be mid-write and we'd feed Architect partial junk.
    [[ -f "$STATE/extractions/$id.scoutline.txt" ]] || continue
    # mtime-compare, not bare existence: ids are AUTOINCREMENT and can be reused
    # across DB resets, so a stale .seen from a prior run must not mask a fresh
    # .md from a new submission. Fail-open by design — when in doubt, reprocess.
    [[ -f "$STATE/extractions/$id.seen" && ! "$f" -nt "$STATE/extractions/$id.seen" ]] && continue
    # Red-card path: any rejected_* extraction (nsfw / duplicate / future
    # kinds) must never reach Architect. Mark seen so they don't keep waking
    # the debounce loop. Prefix-match so a new reject kind needs no edit here.
    status="$(awk -F': *' '/^status:/ {print $2; exit}' "$f" | tr -d '[:space:]')"
    if [[ "$status" == rejected_* ]]; then
      : > "$STATE/extractions/$id.seen"
      continue
    fi
    printf '%s\n' "$f"
  done
  shopt -u nullglob
}

extract_hostnames() {
  local f host
  for f in "$@"; do
    host="$(awk -F': *' '/^hostname:/ {print $2; exit}' "$f" | tr -d '[:space:]')"
    [[ -n "$host" ]] && printf '%s\n' "$host"
  done
}

mark_seen() {
  local f id
  for f in "$@"; do
    id="$(basename "$f" .md)"
    : > "$STATE/extractions/$id.seen"
  done
}

run_architect() {
  local files=("$@")
  local n out architectline prev log
  n="$(next_iter_num)"
  out="$STATE/iterations/$n.md"
  architectline="$STATE/iterations/$n.architectline.txt"
  prev="$STATE/iterations/$((n-1)).md"
  log="$STATE/logs/architect-$n.jsonl"

  local hosts
  hosts="$(extract_hostnames "${files[@]}" | paste -sd ', ' -)"
  [[ -z "$hosts" ]] && hosts="nieuwe bron"
  append_status "Architect: aan het samenvoegen (iteratie $n) — ${hosts} erbij …"

  local input
  if [[ -f "$prev" ]]; then
    input="# Vorige iteratie ($((n-1)))"$'\n\n```markdown\n'"$(cat "$prev")"$'\n```\n'
  else
    input="# Vorige iteratie: GEEN — dit is iteratie 1."$'\n'
  fi

  input+=$'\n# Nieuwe extracties\n'
  local f
  for f in "${files[@]}"; do
    input+=$'\n```markdown\n'"$(cat "$f")"$'\n```\n'
  done

  input+=$'\n---\n\nSchrijf nu twee bestanden:\n'
  input+="- ${out}"$'\n'
  input+="- ${architectline}"$'\n\n'
  input+="Volg het schema en de comedy-curve uit je system prompt strikt."

  # stdin MUST be /dev/null: this runs inside the `while ... done < <(inotifywait)`
  # loop, so without the redirect claude -p inherits the inotify FD as stdin,
  # reads the event stream as input and hangs until the timeout kills it.
  timeout 120s claude -p \
      --model sonnet \
      --append-system-prompt "$SYSTEM" \
      --max-budget-usd 1.0 \
      --output-format stream-json \
      --verbose \
      --allowed-tools "Read Write" \
      --permission-mode acceptEdits \
      "$input" < /dev/null > "$log" 2>&1 || true

  if [[ -f "$architectline" ]]; then
    local line
    line="$(head -c 280 "$architectline" | tr -d '\r\n' | sed 's/[[:space:]]*$//')"
    if [[ -n "$line" ]]; then
      append_status "$line"
      mark_seen "${files[@]}"
      return 0
    fi
  fi

  if [[ -f "$out" ]]; then
    append_status "Architect: iteratie $n geschreven maar vergat de aantekening."
    mark_seen "${files[@]}"
  else
    append_status "Architect: iteratie $n raakte verstrikt in de papierwinkel."
    # Mark seen even on total failure: plan 03 says retry is NOT automatic.
    # Without this the extraction stays unseen and every later inotify event
    # re-fires this same losing claude -p call — burning budget live on stage.
    mark_seen "${files[@]}"
  fi
}

flush_if_unseen() {
  local files=()
  while IFS= read -r f; do
    files+=("$f")
  done < <(list_unseen)
  if (( ${#files[@]} > 0 )); then
    run_architect "${files[@]}"
  fi
}

# Pre-scan: batch any extractions written while we were offline.
# `|| true` keeps a failure in one batch from killing the agent under `set -e`.
flush_if_unseen || true

echo "architect: watching $STATE/extractions (debounce ${DEBOUNCE_S}s)"

# Debounce-aware loop: only count events for *.md files (ignore .seen, .scoutline.txt, etc.)
while true; do
  if IFS= read -r -t "$DEBOUNCE_S" filename; then
    case "$filename" in
      *.md) : ;;   # got a real event, keep collecting
      *)    : ;;   # noise (seen / scoutline / etc.) — also resets timer, harmless
    esac
  else
    rc=$?
    if (( rc > 128 )); then
      flush_if_unseen || true
    else
      break  # EOF on pipe — inotifywait died
    fi
  fi
done < <(inotifywait -m -e moved_to,create --format '%f' "$STATE/extractions" 2>/dev/null)
