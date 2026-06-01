#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
STATE="$ROOT/state"
AGENT_DIR="$ROOT/agents/scout"
SYSTEM_PATH="$AGENT_DIR/system.md"

mkdir -p "$STATE"/inbox "$STATE"/extractions "$STATE"/logs

if [[ ! -f "$SYSTEM_PATH" ]]; then
  echo "scout: missing $SYSTEM_PATH" >&2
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
  json="$(jq -nc --arg agent scout --arg ts "$(iso_now)" --arg line "$line" \
    '{agent:$agent, ts:$ts, line:$line}')"
  printf '%s\n' "$json" >> "$STATE/status.jsonl"
}

process_one() {
  local id="$1"
  local inbox_file="$STATE/inbox/$id.url"
  local extraction="$STATE/extractions/$id.md"
  local scoutline="$STATE/extractions/$id.scoutline.txt"
  local log="$STATE/logs/scout-$id.jsonl"

  [[ -f "$inbox_file" ]] || return 0
  # mtime-compare, not bare existence: ids are AUTOINCREMENT and can be reused
  # across DB resets, so a stale extraction from a prior run must not mask a
  # fresh inbox URL. Fail-open by design — when in doubt, reprocess.
  [[ -f "$extraction" && ! "$inbox_file" -nt "$extraction" ]] && return 0

  local url
  url="$(head -c 4096 "$inbox_file" | tr -d '\r\n')"

  if [[ -z "$url" ]]; then
    append_status "Scout: kreeg een lege envelop, gooide hem weg ($id)."
    return 0
  fi

  append_status "Scout: op pad naar $url …"

  local prompt
  prompt="URL id=${id} is ${url}.

Schrijf de extractie naar: ${extraction}
Schrijf de éénregelige scoutline naar: ${scoutline}

Volg het schema uit je system prompt strikt."

  # We deliberately don't trust claude's exit code: budget-caps and other
  # non-fatal errors fire after the work is done. Inspect what landed on disk.
  # Hard 120s ceiling — Anthropic API + WebFetch on the worst-case slow site
  # should finish well under that; anything longer means something is wedged.
  # stdin MUST be /dev/null: this runs inside `inotifywait | while read`, so
  # without the redirect claude -p inherits the inotify pipe as stdin, reads
  # the event stream as input and hangs until the timeout kills it.
  timeout 120s claude -p \
      --model haiku \
      --append-system-prompt "$SYSTEM" \
      --max-budget-usd 0.5 \
      --output-format stream-json \
      --verbose \
      --allowed-tools "WebFetch Read Write" \
      --permission-mode acceptEdits \
      "$prompt" < /dev/null > "$log" 2>&1 || true

  if [[ -f "$scoutline" ]]; then
    local line
    line="$(head -c 240 "$scoutline" | tr -d '\r\n' | sed 's/[[:space:]]*$//')"
    if [[ -n "$line" ]]; then
      append_status "$line"
      return 0
    fi
  fi

  if [[ -f "$extraction" ]]; then
    append_status "Scout: bracht waren mee van $url maar vergat zijn aantekeningen."
  else
    append_status "Scout: raakte ergens onderweg de weg kwijt ($url)."
  fi
}

# Pre-scan: process any pending inbox files we missed while offline.
# `|| true` keeps one bad item from killing the whole agent under `set -e`.
shopt -s nullglob
for f in "$STATE"/inbox/*.url; do
  id="$(basename "$f" .url)"
  process_one "$id" || true
done
shopt -u nullglob

# Live watch.
echo "scout: watching $STATE/inbox"
inotifywait -m -e moved_to,create --format '%f' "$STATE/inbox" 2>/dev/null |
while read -r filename; do
  case "$filename" in
    *.url)
      id="${filename%.url}"
      process_one "$id" || true
      ;;
  esac
done
