#!/usr/bin/env bash
# Reset state/ back to its pristine pre-talk seed: clear every generated file but
# keep the iteration-0 / critic-0 placeholders the repo ships with. Run this
# between runs so the workboard visibly fills from an empty start.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
STATE="$ROOT/state"

mkdir -p "$STATE"/{inbox,extractions,iterations,critics,snapshots,logs}

# rm -f swallows non-matching globs and missing files on its own — no guards needed.
rm -f "$STATE"/inbox/*
rm -f "$STATE"/extractions/*
rm -f "$STATE"/snapshots/*
rm -f "$STATE"/logs/*
rm -f "$STATE"/iterations/[1-9]*   # keep 0.md (numbering has no leading zeros)
rm -f "$STATE"/critics/[1-9]*      # keep 0-statler / 0-waldorf
rm -f "$STATE"/critics/*-quips.jsonl   # fresh quip timeline per run
rm -f "$STATE"/finale.flag "$STATE"/finale-pitch.txt "$STATE"/finale-pitch.mp3 "$STATE"/vault-url.txt

printf '{"agent":"system","ts":"%s","line":"Workboard online. Wachten op submissies."}\n' \
  "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$STATE/status.jsonl"

cat > "$STATE/page-state.json" <<'JSON'
{
  "iteration": 0,
  "name": "Frankenstartup",
  "tagline": "Wachten op het publiek…",
  "pitch": "Zodra de eerste URL binnenkomt begint Scout met verkennen.",
  "audience": "Onbekend",
  "product_lines": [],
  "notable_features": [],
  "updated_at": null
}
JSON

echo "state/ teruggezet naar pristine seed (iteratie-0 placeholders behouden)."
echo "Let op: vps/submissions.db blijft staan — verwijder die los voor een echt schone DB."
