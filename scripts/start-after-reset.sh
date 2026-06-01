#!/usr/bin/env bash
# Trap-na-reset: na `./scripts/reset-state.sh` staat de workboard leeg maar
# blijven de submissions in vps/submissions.db én op de VPS staan. Dit script
# zet de sync-watermark terug op 0 zodat sync-from-vps alle eerdere URLs
# opnieuw in state/inbox/ schrijft — Scout pakt ze automatisch op en de hele
# pipeline draait vanaf nul met dezelfde input.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
STATE="$ROOT/state"
SESSION="frankenstartup"

mkdir -p "$STATE"
echo 0 > "$STATE/.vps-since"
echo "Watermark state/.vps-since teruggezet op 0."

if tmux has-session -t "$SESSION" 2>/dev/null; then
  echo "tmux-session '$SESSION' draait — sync-pane pakt binnen ~2s alle submissions opnieuw op."
  echo "Kijk mee in de event-stream pane voor 'id → url' regels."
else
  echo "tmux-session draait niet — start 'm met:  ./scripts/start-all.sh"
fi
