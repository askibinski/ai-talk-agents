#!/usr/bin/env bash
# Totale reset: tmux-session stoppen, lokale state legen, watermark weg, en
# de VPS-submissions.db opnieuw. Gebruik dit als je voor een echte schone
# run wilt beginnen — niets blijft achter behalve de pristine seed-files.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# Remote-reset is optioneel: zet VPS_HOST naar je SSH-host om óók de remote
# submissions-DB te legen. Leeg = alleen lokaal resetten.
VPS_HOST="${VPS_HOST:-}"
VPS_PATH="${VPS_PATH:-/opt/frankenstartup}"
VPS="${VPS:-}"   # publieke form-URL, alleen voor de /healthz-check na restart

echo "==> 1/4  tmux-session stoppen (als die draait)"
"$ROOT/scripts/panic-stop.sh" >/dev/null 2>&1 || true

echo "==> 2/4  lokale state legen"
"$ROOT/scripts/reset-state.sh"

echo "==> 3/4  watermark + lokale submissions.db weg"
rm -f "$ROOT/state/.vps-since"
rm -f "$ROOT/vps/submissions.db" "$ROOT/vps/submissions.db-wal" "$ROOT/vps/submissions.db-shm"

echo "==> 4/4  remote submissions-DB legen"
if [[ -z "$VPS_HOST" ]]; then
  echo "    VPS_HOST niet gezet — alleen lokaal gereset."
  echo "    Zet VPS_HOST=<jouw-ssh-host> (en evt. VPS_PATH=$VPS_PATH) om ook de remote-DB te legen."
elif ssh -o ConnectTimeout=5 "$VPS_HOST" true 2>/dev/null; then
  echo "    $VPS_HOST:$VPS_PATH"
  ssh "$VPS_HOST" "pm2 stop frankenstartup >/dev/null && \
                   rm -f $VPS_PATH/vps/submissions.db $VPS_PATH/vps/submissions.db-wal $VPS_PATH/vps/submissions.db-shm && \
                   rm -f $VPS_PATH/state/inbox/* && \
                   pm2 start frankenstartup >/dev/null"
  # Wacht tot pm2 + tsx weer healthy is voor we 'klaar' melden (alleen als VPS gezet is).
  if [[ -n "$VPS" ]]; then
    for i in 1 2 3 4 5 6 7 8; do
      if curl -fsS --max-time 2 "$VPS/healthz" >/dev/null 2>&1; then
        echo "    remote gereset, /healthz reageert."
        break
      fi
      sleep 1
    done
  fi
else
  echo "    [!] geen SSH-toegang tot $VPS_HOST — remote-DB niet geleegd."
  echo "        Handmatig: ssh $VPS_HOST 'pm2 stop frankenstartup && rm -f $VPS_PATH/vps/submissions.db* && pm2 start frankenstartup'"
fi

echo
echo "Klaar. Start opnieuw met:  ./scripts/start-all.sh"
