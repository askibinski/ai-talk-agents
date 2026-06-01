#!/usr/bin/env bash
# Shared logic for the two Critic agents. This file is sourced, not executed:
#   agents/critic-statler/run.sh  → SELF=statler  OTHER=waldorf
#   agents/critic-waldorf/run.sh  → SELF=waldorf  OTHER=statler
# The caller sets SELF, OTHER and HERE, then sources this file.
#
# Two directories with two thin entrypoints keep the stage story ("this pane is
# Statler, that one Waldorf"); the behaviour lives here once so the two can't drift.
set -euo pipefail

: "${SELF:?critic-common: SELF not set}"
: "${OTHER:?critic-common: OTHER not set}"
: "${HERE:?critic-common: HERE not set}"

ROOT="$(cd "$HERE/../.." && pwd)"
STATE="$ROOT/state"
SYSTEM_PATH="$HERE/system.md"
QUIPS_PATH="$HERE/quips.sh"
DISPLAY="${SELF^}"   # statler -> Statler

mkdir -p "$STATE/critics" "$STATE/logs" "$STATE/iterations" "$STATE/extractions"

if [[ ! -f "$SYSTEM_PATH" ]]; then
  echo "$SELF: missing $SYSTEM_PATH" >&2
  exit 1
fi
SYSTEM="$(cat "$SYSTEM_PATH")"

# Quips arrays (QUIPS_INTRO / QUIPS_SCOUT / QUIPS_ARCHITECT) — persona-flavoured
# canned reactions used between LLM iteration responses. Cheap and instant,
# so the audience hears something the moment a URL or iteration lands instead
# of waiting up to two minutes for a claude -p call.
if [[ ! -f "$QUIPS_PATH" ]]; then
  echo "$SELF: missing $QUIPS_PATH" >&2
  exit 1
fi
# shellcheck disable=SC1090
source "$QUIPS_PATH"

QUIPS_JSONL="$STATE/critics/$SELF-quips.jsonl"
touch "$QUIPS_JSONL"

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
  json="$(jq -nc --arg agent "$SELF" --arg ts "$(iso_now)" --arg line "$line" \
    '{agent:$agent, ts:$ts, line:$line}')"
  printf '%s\n' "$json" >> "$STATE/status.jsonl"
}

append_quip() {
  # append_quip <kind> <subject> <text>
  local kind="$1" subject="$2" text="$3"
  local json
  json="$(jq -nc \
    --arg agent "$SELF" \
    --arg ts "$(iso_now)" \
    --arg kind "$kind" \
    --arg subject "$subject" \
    --arg text "$text" \
    '{agent:$agent, ts:$ts, kind:$kind, subject:$subject, text:$text}')"
  printf '%s\n' "$json" >> "$QUIPS_JSONL"
  append_status "$DISPLAY: $text"
}

# Picks one element from a named array, avoiding the most recent quip text so
# the same line never fires twice in a row. Indirect array access via "${!ref}".
pick_quip() {
  local arr_name="$1"
  local -n arr="$arr_name"
  local n=${#arr[@]}
  (( n > 0 )) || { echo ""; return; }
  local last_text=""
  last_text="$(tail -1 "$QUIPS_JSONL" 2>/dev/null | jq -r '.text // empty' 2>/dev/null || true)"
  local pick="${arr[RANDOM % n]}"
  if [[ "$pick" == "$last_text" && n -gt 1 ]]; then
    pick="${arr[RANDOM % n]}"
  fi
  echo "$pick"
}

# Seconds since the last quip from this critic (9999 if none).
seconds_since_last_quip() {
  local last_ts
  last_ts="$(tail -1 "$QUIPS_JSONL" 2>/dev/null | jq -r '.ts // empty' 2>/dev/null || true)"
  if [[ -z "$last_ts" ]]; then
    echo 9999
    return
  fi
  local last_epoch now_epoch
  last_epoch="$(date -u -d "$last_ts" +%s 2>/dev/null || echo 0)"
  now_epoch="$(date -u +%s)"
  echo $((now_epoch - last_epoch))
}

# emit_quip <kind> <subject>
# Rate-limited: skip if a quip was already emitted in the last 8s, so a burst
# of extractions doesn't turn into a wall of one-liners.
emit_quip() {
  local kind="$1" subject="${2:-}"
  local arr_name
  case "$kind" in
    intro)     arr_name="QUIPS_INTRO" ;;
    scout)     arr_name="QUIPS_SCOUT" ;;
    architect) arr_name="QUIPS_ARCHITECT" ;;
    *) return 0 ;;
  esac
  local elapsed
  elapsed="$(seconds_since_last_quip)"
  if (( elapsed < 8 )); then
    return 0
  fi
  local text
  text="$(pick_quip "$arr_name")"
  [[ -n "$text" ]] || return 0
  append_quip "$kind" "$subject" "$text"
}

# Dedup helpers — the .md + .architectline.txt pair fires inotifywait twice
# per iteration, and pre-scan re-traverses extractions on restart. These keep
# us from doubling up.
quip_already_for() {
  local kind="$1" subject="$2"
  [[ -s "$QUIPS_JSONL" ]] || return 1
  jq -e -r --arg k "$kind" --arg s "$subject" \
    'select(.kind==$k and .subject==$s) | .ts' "$QUIPS_JSONL" \
    2>/dev/null | grep -q .
}

react_to() {
  local n="$1"
  local iter="$STATE/iterations/$n.md"
  local sentinel="$STATE/iterations/$n.architectline.txt"
  local out="$STATE/critics/$n-$SELF.md"
  local prior_other="$STATE/critics/$((n-1))-$OTHER.md"
  local prior_self="$STATE/critics/$((n-1))-$SELF.md"
  local log="$STATE/logs/$SELF-$n.jsonl"

  [[ -f "$out" ]] && return 0                   # idempotent — never overwrite
  # The architectline sidecar is Architect's "iteration fully written" signal.
  # It is absent for the iteration-0 stub, which conveniently skips it too.
  [[ -f "$iter" && -f "$sentinel" ]] || return 0

  append_status "$DISPLAY: ehm, eens even kijken (iteratie $n) …"

  # Cross-feeding is the whole point of the double act (plan 05): each critic
  # riffs on the other's previous line. When iterations land fast the other
  # critic may not have written {n-1} yet — wait briefly so we don't silently
  # collapse into a solo act. Bounded, so a permanently-missing file (e.g. the
  # other critic crashed) never wedges us; we then proceed solo.
  if (( n >= 2 )) && [[ ! -f "$prior_other" ]]; then
    local waited=0
    while [[ ! -f "$prior_other" ]] && (( waited < 30 )); do
      sleep 2
      waited=$((waited + 2))
    done
  fi

  local prompt
  prompt="# Huidige iteratie ($n)"$'\n\n```markdown\n'"$(cat "$iter")"$'\n```\n'
  if [[ -f "$prior_other" ]]; then
    prompt+=$'\n# Wat '"$OTHER"' net zei (iteratie '"$((n-1))"$')\n\n```\n'"$(cat "$prior_other")"$'\n```\n'
  fi
  if [[ -f "$prior_self" ]]; then
    prompt+=$'\n# Jouw eigen vorige uitspraak — herhaal hem NIET, varieer\n\n```\n'"$(cat "$prior_self")"$'\n```\n'
  fi
  prompt+=$'\nSchrijf nu jouw reactie met precies één Write naar: '"$out"

  # stdin MUST be /dev/null: this runs inside `inotifywait | while read`, so
  # without the redirect claude -p inherits the inotify pipe as stdin, reads
  # the event stream as input and hangs until the timeout kills it.
  timeout 120s claude -p \
      --model haiku \
      --append-system-prompt "$SYSTEM" \
      --max-budget-usd 0.2 \
      --output-format stream-json \
      --verbose \
      --allowed-tools "Write" \
      --permission-mode acceptEdits \
      "$prompt" < /dev/null > "$log" 2>&1 || true

  if [[ -f "$out" ]]; then
    local line
    # Skip a leading --- … --- block before grabbing the first non-empty line.
    # The system.md tells the LLM not to write frontmatter, but Haiku slips one
    # in often enough that we can't trust it. Without this strip, head -c 200 |
    # tr -d \r\n flattens the whole YAML+body into one garbled string that ends
    # up verbatim in status.jsonl and the quips timeline.
    line="$(awk '
      /^---[[:space:]]*$/ { fm = (fm ? 0 : 1); next }
      fm { next }
      /^[[:space:]]*$/ { next }
      { print; exit }
    ' "$out" | head -c 200 | tr -d '\r' | sed 's/[[:space:]]*$//')"
    append_status "$DISPLAY: ${line:-(mompelde iets onverstaanbaars)}"
    # Mirror the LLM line into the quip timeline so the frontend can scrub
    # through every utterance with one source of truth.
    append_quip "iteration" "$n" "${line:-…}"
  else
    append_status "$DISPLAY: ik had wel iets, ben het kwijt (iteratie $n)."
  fi
}

# Intro: only fire once per fresh state. If the JSONL is empty we know nothing
# has been said yet by this critic — fire one opener so the balkon isn't quiet.
if [[ ! -s "$QUIPS_JSONL" ]]; then
  text="$(pick_quip "QUIPS_INTRO")"
  [[ -n "$text" ]] && append_quip "intro" "" "$text" || true
fi

# Pre-scan: react to any iterations written while we were offline.
# `|| true` keeps one bad iteration from killing the agent under `set -e`.
shopt -s nullglob
for f in "$STATE"/iterations/*.md; do
  n="$(basename "$f" .md)"
  [[ "$n" =~ ^[0-9]+$ ]] || continue
  react_to "$n" || true
done
shopt -u nullglob

echo "$SELF: watching $STATE/iterations + $STATE/extractions"

# Watch both directories from one inotifywait. %w%f gives the absolute path so
# we can route events by parent dir. Earlier this was iterations-only; adding
# extractions lets critics chirp while Scout works, not just after each
# iteration lands.
inotifywait -m -e moved_to,create --format '%w%f' \
  "$STATE/iterations" "$STATE/extractions" 2>/dev/null |
while read -r fullpath; do
  filename="${fullpath##*/}"
  dirname="${fullpath%/*}"
  parent="${dirname##*/}"
  case "$parent/$filename" in
    extractions/*.md)
      id="${filename%.md}"
      [[ "$id" =~ ^[0-9]+$ ]] || continue
      quip_already_for "scout" "$id" && continue
      # Skip any rejected_* extraction (nsfw / duplicate / future kinds) —
      # server pre-writes those, Scout never fetched, and the workboard already
      # shows them with a red ✕. A snarky quip on top is just piling on a
      # non-event. Prefix-match so new reject kinds need no edit here.
      if head -20 "$fullpath" 2>/dev/null | grep -qE '^status: rejected_'; then
        continue
      fi
      emit_quip scout "$id" || true
      ;;
    iterations/*.architectline.txt)
      n="${filename%.architectline.txt}"
      [[ "$n" =~ ^[0-9]+$ ]] || continue
      quip_already_for "architect" "$n" || emit_quip architect "$n" || true
      react_to "$n" || true
      ;;
    iterations/*.md)
      n="${filename%.md}"
      [[ "$n" =~ ^[0-9]+$ ]] || continue
      quip_already_for "architect" "$n" || emit_quip architect "$n" || true
      react_to "$n" || true
      ;;
  esac
done
