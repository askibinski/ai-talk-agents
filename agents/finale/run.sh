#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
STATE="$ROOT/state"
AGENT_DIR="$ROOT/agents/finale"
SYSTEM_PATH="$AGENT_DIR/system.md"

# Endscreen URL — opent de fullscreen "/finale" pagina op het workboard.
# Tijdens de talk haalt de speaker hem vol via de VAULT-knop op het workboard.
VAULT_URL="http://localhost:3001/finale"

mkdir -p "$STATE/iterations" "$STATE/logs"

if [[ ! -f "$SYSTEM_PATH" ]]; then
  echo "finale: missing $SYSTEM_PATH" >&2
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
  json="$(jq -nc --arg agent finale --arg ts "$(iso_now)" --arg line "$line" \
    '{agent:$agent, ts:$ts, line:$line}')"
  printf '%s\n' "$json" >> "$STATE/status.jsonl"
}

latest_iter_num() {
  local max=0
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

handle_finale() {
  local n
  n="$(latest_iter_num)"
  if [[ "$n" == "0" ]]; then
    append_status "Finale: er is nog niets om te pitchen."
    return 0
  fi

  local iter="$STATE/iterations/$n.md"
  local pitch="$STATE/finale-pitch.txt"
  local vault="$STATE/vault-url.txt"

  append_status "Finale: pitch schrijven voor iteratie $n …"

  # Drop any prior pitch so the post-call existence check below is meaningful.
  rm -f "$pitch"

  local prompt
  prompt="Hier is de laatste iteratie van de Frankenstartup (iteratie $n):"$'\n\n```markdown\n'"$(cat "$iter")"$'\n```\n\n'
  prompt+="Schrijf de pitch volgens je system prompt met precies één Write naar: $pitch"

  # The finale is the climax of the talk — a single hung claude -p call must not
  # sink it. A real pitch finishes in ~25s; anything past 90s is a wedged
  # connection. Retry once. This is failure recovery, not the "re-click for a
  # different pitch" behaviour the plan keeps for Albert (that still works).
  local attempt
  for attempt in 1 2; do
    local log="$STATE/logs/finale-$(date +%s)-poging$attempt.jsonl"
    # stdin MUST be /dev/null: this runs inside `inotifywait | while read`, so
    # without the redirect claude -p inherits the inotify pipe as stdin, reads
    # the event stream as input and hangs until the timeout kills it.
    timeout 90s claude -p \
        --model haiku \
        --append-system-prompt "$SYSTEM" \
        --max-budget-usd 0.5 \
        --output-format stream-json \
        --verbose \
        --allowed-tools "Read Write" \
        --permission-mode acceptEdits \
        "$prompt" < /dev/null > "$log" 2>&1 || true
    [[ -s "$pitch" ]] && break
    if (( attempt == 1 )); then
      append_status "Finale: eerste poging liep vast, ik probeer het nog één keer …"
    fi
  done

  if [[ ! -s "$pitch" ]]; then
    append_status "Finale: kon de pitch niet vinden in m'n hoofd (iteratie $n)."
    return 0
  fi

  printf '%s\n' "$VAULT_URL" > "$vault.tmp" && mv "$vault.tmp" "$vault"
  append_status "Finale: pitch klaar voor iteratie $n. Vault open."

  # TTS — best-effort, gracieus degraderend. Zonder API-key blijft de pitch
  # text-only en verschijnt er geen PLAY-knop in de UI; daar is finale OK mee.
  if [[ -n "${ELEVENLABS_API_KEY:-}" ]]; then
    local voice="${ELEVENLABS_VOICE_ID:-ErXwobaYiN019PkySvjV}"   # Antoni, multilingual_v2
    local mp3="$STATE/finale-pitch.mp3"
    local mp3_tmp="$mp3.tmp"
    local pitch_text
    pitch_text="$(cat "$pitch")"
    # voice_settings: defaults gekozen om "enthousiast" te klinken i.p.v. monotoon.
    # stability laag → meer dynamisch bereik; style hoog → versterkt natuurlijke
    # expressie van de stem. Tweak per podium-akoestiek via env vars.
    local stab="${ELEVENLABS_STABILITY:-0.35}"
    local sim="${ELEVENLABS_SIMILARITY:-0.75}"
    local style="${ELEVENLABS_STYLE:-0.65}"
    if timeout 15s curl -fsS -X POST \
         "https://api.elevenlabs.io/v1/text-to-speech/$voice" \
         -H "xi-api-key: $ELEVENLABS_API_KEY" \
         -H "Content-Type: application/json" \
         -d "$(jq -nc --arg t "$pitch_text" \
                --argjson stab "$stab" --argjson sim "$sim" --argjson style "$style" \
                '{text:$t, model_id:"eleven_multilingual_v2",
                  voice_settings:{stability:$stab, similarity_boost:$sim,
                                  style:$style, use_speaker_boost:true}}')" \
         -o "$mp3_tmp" 2>/dev/null \
       && [[ -s "$mp3_tmp" ]]; then
      mv "$mp3_tmp" "$mp3"
      append_status "Finale: audio klaar."
    else
      rm -f "$mp3_tmp"
      append_status "Finale: audio niet gelukt (pitch is wel klaar)."
    fi
  fi
}

# Pre-scan: a flag left behind while we were offline gets handled at startup.
if [[ -f "$STATE/finale.flag" ]]; then
  handle_finale
  rm -f "$STATE/finale.flag"
fi

echo "finale: watching $STATE for finale.flag"

# The workboard's /api/trigger-finale route writes finale.flag atomically
# (tmp+rename) → a moved_to event. create/modify stay watched too, so a manual
# `touch` of the flag can trigger the finale just as well.
#
# Debounce: a finale takes ~50-90s and events buffer in the inotify pipe
# meanwhile. Without this an accidental double-click runs the whole finale
# twice back-to-back (double cost, confusing on stage). A deliberate re-click
# well after one finishes still regenerates the pitch.
last_finale_done=0
inotifywait -m -e create,modify,moved_to --format '%f' "$STATE" 2>/dev/null |
while read -r filename; do
  if [[ "$filename" == "finale.flag" ]]; then
    rm -f "$STATE/finale.flag"   # consume the signal
    if (( $(date +%s) - last_finale_done < 15 )); then
      continue                   # ignore a re-fire right after a finale ran
    fi
    handle_finale
    last_finale_done="$(date +%s)"
  fi
done
