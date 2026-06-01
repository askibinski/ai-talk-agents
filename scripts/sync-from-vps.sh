#!/usr/bin/env bash
# Poll je publiek-gehoste submissie-form en schrijf nieuwe URLs naar lokale
# state/inbox/ zodat de agents ze oppakken. Draait *in plaats van* de lokale
# submissie-server tijdens de talk — de form staat dan publiek op je eigen host.
#
# Deploy de form zelf: de `vps/`-map is een Node/tsx + Hono + SQLite server.
# Zet 'm op een willekeurige publieke host die twee endpoints serveert:
#   POST /submit              — het publieksformulier
#   GET  /pending?since=<id>  — nieuwe submissies sinds watermark <id>
# Elke host met Node werkt (pm2/systemd + nginx of Caddy voor TLS). Zie README
# "Deploy de form zelf".
#
# Gebruik (VPS = de base-URL van je gedeployde form, verplicht):
#   VPS=https://jouw-form.example.com ./scripts/sync-from-vps.sh
#
set -euo pipefail

VPS="${VPS:-}"
if [[ -z "$VPS" ]]; then
  echo "VPS is niet gezet. Wijs het naar je eigen gedeployde form, bv.:" >&2
  echo "  VPS=https://jouw-form.example.com ./scripts/sync-from-vps.sh" >&2
  exit 1
fi
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
INBOX="$ROOT/state/inbox"
EXTRACTIONS="$ROOT/state/extractions"
STATUS="$ROOT/state/status.jsonl"
WATERMARK="$ROOT/state/.vps-since"
INTERVAL="${INTERVAL:-2}"

mkdir -p "$INBOX" "$EXTRACTIONS"
[ -f "$WATERMARK" ] || echo 0 > "$WATERMARK"

echo "Sync $VPS → $INBOX  (elke ${INTERVAL}s, watermark $(cat "$WATERMARK"))"

cleanup() { trap - EXIT INT TERM; echo "sync gestopt"; }
trap cleanup EXIT INT TERM

iso_now() { date -u +%Y-%m-%dT%H:%M:%SZ; }

while true; do
  since=$(cat "$WATERMARK")
  rows=$(curl -fsS --max-time 5 "$VPS/pending?since=$since" 2>/dev/null || echo "[]")
  count=$(echo "$rows" | jq 'length' 2>/dev/null || echo 0)
  if [ "$count" -gt 0 ]; then
    echo "$rows" | jq -c '.[]' | while read -r row; do
      id=$(echo "$row" | jq -r '.id')
      url=$(echo "$row" | jq -r '.url')
      extraction=$(echo "$row" | jq -r '.extraction // empty')
      scoutline=$(echo "$row" | jq -r '.scoutline // empty')
      # If the VPS already classified this as NSFW it has the extraction
      # pre-baked. Drop it locally BEFORE the inbox file so Scout's inotify
      # handler sees the marker and skips fetching the URL.
      if [ -n "$extraction" ]; then
        printf '%s' "$extraction" > "$EXTRACTIONS/$id.md.tmp"
        mv "$EXTRACTIONS/$id.md.tmp" "$EXTRACTIONS/$id.md"
        if [ -n "$scoutline" ]; then
          printf '%s' "$scoutline" > "$EXTRACTIONS/$id.scoutline.txt"
          line=$(printf '%s' "$scoutline" | tr -d '\r\n' | head -c 240)
          jq -nc --arg agent scout --arg ts "$(iso_now)" --arg line "$line" \
            '{agent:$agent, ts:$ts, line:$line}' >> "$STATUS"
        fi
      fi
      tmp="$INBOX/$id.url.tmp"
      printf '%s\n' "$url" > "$tmp"
      mv "$tmp" "$INBOX/$id.url"
      echo "$id → $url${extraction:+ (NSFW reject doorgegeven)}"
      echo "$id" > "$WATERMARK"
    done
  fi
  sleep "$INTERVAL"
done
