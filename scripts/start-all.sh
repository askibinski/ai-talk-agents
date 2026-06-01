#!/usr/bin/env bash
# Start the whole Frankenstartup rig in one tmux session: vps server, workboard,
# the five agents and a live event-stream pane. Idempotent — re-running while the
# session exists just tells you how to attach.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SESSION="frankenstartup"
LOCAL_SUBMIT="${LOCAL_SUBMIT:-0}"  # 1 = lokale Node-server op :8787; default = sync van VPS
VPS="${VPS:-}"                # base-URL van je eigen gedeployde form (sync-modus)

# Pre-checks — fail loud and early if a dependency is missing.
for cmd in tmux node npm claude inotifywait jq curl; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "ontbreekt: $cmd — installeer dit eerst" >&2
    [[ "$cmd" == inotifywait ]] && echo "  (sudo apt-get install -y inotify-tools)" >&2
    exit 1
  fi
done

# Print de status-banner met modus + alle adressen/commando's. Werkt zowel
# voor een verse start (modus bekend uit LOCAL_SUBMIT) als voor een
# her-aanroep terwijl de sessie al draait (modus dan afgeleid uit pane-titel
# van pane 0 — zie de `launch`-volgorde verderop).
print_info() {
  local local_submit="$1" mode form_line
  if [[ "$local_submit" == "1" ]]; then
    mode="live (5 agents, lokale form)"
    form_line="  Submissie-form: http://localhost:8787"
  else
    mode="live (5 agents, sync van $VPS)"
    form_line="  Submissie-form: $VPS"
  fi
  echo "  Modus:          $mode"
  echo "  Attach:         tmux attach -t $SESSION"
  echo "  Zoom een pane:  Ctrl+B  z   (toggle fullscreen — gebruik dit op de projector)"
  echo "  Workboard:      http://localhost:3001"
  echo "$form_line"
  echo "  Stop alles:     ./scripts/panic-stop.sh"
}

if tmux has-session -t "$SESSION" 2>/dev/null; then
  echo "Session '$SESSION' draait al."
  pane0_title="$(tmux display-message -t "$SESSION:main.0" -p '#{pane_title}' 2>/dev/null || true)"
  case "$pane0_title" in
    *lokaal*) running_local=1 ;;
    *)        running_local=0 ;;
  esac
  print_info "$running_local"
  exit 0
fi

# Remote-sync modus heeft een eigen, publiek-gehoste form nodig. De repo bevat
# bewust geen default-host — wijs VPS naar je eigen deploy (zie sync-from-vps.sh
# + README "Deploy de form zelf"), of test offline met LOCAL_SUBMIT=1.
if [[ "$LOCAL_SUBMIT" != "1" && -z "$VPS" ]]; then
  echo "VPS is niet gezet (sync-modus). Kies één van:" >&2
  echo "  VPS=https://jouw-form.example.com ./scripts/start-all.sh   # sync van je eigen form" >&2
  echo "  LOCAL_SUBMIT=1 ./scripts/start-all.sh                       # lokale form op :8787, offline" >&2
  exit 1
fi

# Source .env (ELEVENLABS_API_KEY etc) zodat tmux-panes het oppikken via env-erfenis.
# Geen .env? Geen probleem — TTS faalt stil in finale/run.sh, pitch blijft text-only.
if [[ -f "$ROOT/.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  . "$ROOT/.env"
  set +a
fi

# State layout + a seed status line so the workboard never reads an empty file.
mkdir -p "$ROOT"/state/{inbox,extractions,iterations,critics,logs,snapshots}
if [[ ! -f "$ROOT/state/status.jsonl" ]]; then
  printf '{"agent":"system","ts":"%s","line":"Session gestart."}\n' \
    "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$ROOT/state/status.jsonl"
fi

chmod +x "$ROOT"/agents/*/run.sh "$ROOT"/scripts/*.sh 2>/dev/null || true

# Detached session sized generously — without an attached client tmux assumes
# 80x24 and 9 splits fail with "no space for new pane".
tmux new-session -d -s "$SESSION" -n main -c "$ROOT" -x 230 -y 56
tmux set-option -t "$SESSION" pane-border-status top
tmux set-option -t "$SESSION" pane-border-format ' #{pane_title} '
tmux set-option -t "$SESSION" mouse on

# Split off a new pane, title it, run a command in it. After each split we
# re-tile so the window never runs out of room.
launch() {
  local title="$1" dir="$2" cmd="$3"
  tmux split-window -t "$SESSION:main" -c "$dir"
  tmux select-layout -t "$SESSION:main" tiled
  tmux select-pane  -t "$SESSION:main" -T "$title"
  tmux send-keys    -t "$SESSION:main" "$cmd" C-m
}

# Pane 0 is created with the session — wat erin draait hangt af van de modus.
if [[ "$LOCAL_SUBMIT" == "1" ]]; then
  # Offline / lokaal testen: draai de Node-server op :8787 zoals vroeger.
  tmux select-pane -t "$SESSION:main" -T "vps :8787 (lokaal)"
  tmux send-keys   -t "$SESSION:main" "cd '$ROOT/vps' && npm start" C-m
else
  # Default: URLs komen binnen via je publieke form ($VPS), sync trekt ze hierheen.
  tmux select-pane -t "$SESSION:main" -T "sync ← ${VPS#https://}"
  tmux send-keys   -t "$SESSION:main" "VPS='$VPS' ./scripts/sync-from-vps.sh" C-m
fi

launch "workboard :3001" "$ROOT/app" "npm run dev"

launch "scout"     "$ROOT" "./agents/scout/run.sh"
launch "architect" "$ROOT" "./agents/architect/run.sh"
launch "builder"   "$ROOT" "./agents/builder/run.sh"
launch "statler"   "$ROOT" "./agents/critic-statler/run.sh"
launch "waldorf"   "$ROOT" "./agents/critic-waldorf/run.sh"
launch "finale"    "$ROOT" "./agents/finale/run.sh"

launch "event-stream" "$ROOT" "tail -n 0 -f state/status.jsonl | jq -r '.line'"

tmux select-layout -t "$SESSION:main" tiled
tmux select-pane -t "$SESSION:main.0"

echo "Klaar — tmux session '$SESSION' is gestart."
print_info "$LOCAL_SUBMIT"
