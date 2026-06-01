#!/usr/bin/env bash
# Nuclear-light: pipeline volledig opnieuw, maar mét behoud van de submissions.
# Wist alle afgeleide state (extractions, iteraties, critics, snapshots, logs,
# finale-output) en zet de VPS-sync-watermark terug op 0, zodat sync-from-vps
# alle eerder ingeleverde URLs opnieuw in state/inbox/ schrijft en de agents
# de hele Frankenstartup vanaf nul herbouwen met dezelfde input.
#
# Wat blijft staan: vps/submissions.db (lokaal én op VPS) en de seed-files
# iteration-0 / critic-0. Zie reset-all.sh als je óók de DB wil legen.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
STATE="$ROOT/state"

echo "==> 1/3  tmux-session stoppen (als die draait)"
"$ROOT/scripts/panic-stop.sh" >/dev/null 2>&1 || true

echo "==> 2/3  afgeleide state wissen (submissions blijven staan)"
mkdir -p "$STATE"/{inbox,extractions,iterations,critics,snapshots,logs}
rm -f "$STATE"/inbox/*
rm -f "$STATE"/extractions/*
rm -f "$STATE"/snapshots/*
rm -f "$STATE"/logs/*
rm -f "$STATE"/iterations/[1-9]*       # iteration-0 placeholder behouden
rm -f "$STATE"/critics/[1-9]*          # critic-0 placeholders behouden
rm -f "$STATE"/critics/*-quips.jsonl
rm -f "$STATE"/finale.flag "$STATE"/finale-pitch.txt "$STATE"/finale-pitch.mp3 "$STATE"/vault-url.txt

printf '{"agent":"system","ts":"%s","line":"Pipeline gereset. Submissies worden opnieuw afgespeeld."}\n' \
  "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$STATE/status.jsonl"

cat > "$STATE/page-state.json" <<'JSON'
{
  "iteration": 0,
  "name": "Frankenstartup",
  "tagline": "Pipeline herstart — submissies komen er weer aan…",
  "pitch": "Sync trekt zo de bestaande URLs terug binnen en Scout begint opnieuw.",
  "audience": "Onbekend",
  "product_lines": [],
  "notable_features": [],
  "updated_at": null
}
JSON

echo "==> 3/3  VPS-sync watermark terug op 0 (alle submissies opnieuw ophalen)"
echo 0 > "$STATE/.vps-since"

echo
echo "Klaar. submissions.db is intact, afgeleide state is gewist."
echo "Start opnieuw met:  ./scripts/start-all.sh"
echo "  → sync trekt alle eerdere URLs uit je publieke form terug in state/inbox/"
echo "  → agents pre-scannen en bouwen de hele Frankenstartup vanaf nul opnieuw"
