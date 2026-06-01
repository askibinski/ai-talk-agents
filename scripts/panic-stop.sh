#!/usr/bin/env bash
# Stop everything start-all.sh launched. State files are deliberately left alone —
# extractions, iterations and snapshots survive so you can inspect them afterwards.
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SESSION="frankenstartup"

# Agents first, with SIGTERM so each run.sh cleanup() trap reaps its own
# inotifywait + claude children before we move on.
pkill -TERM -f "agents/.*/run.sh" 2>/dev/null || true
sleep 2

# Escalate: anything that ignored SIGTERM gets SIGKILL. panic-stop is the tool
# you reach for when the happy path already failed — leave nothing behind.
pkill -KILL -f "agents/.*/run.sh" 2>/dev/null || true

# Mop up orphans: stray watchers, lingering one-shot claude calls (every agent
# wraps them as `timeout 120s claude …`, so this never hits an interactive
# Claude Code session), and the submission server.
pkill -KILL -f "inotifywait.*$ROOT/state" 2>/dev/null || true
pkill -KILL -f "timeout 120s claude" 2>/dev/null || true
pkill -KILL -f "tsx server.ts" 2>/dev/null || true
pkill -KILL -f "tsx watch server.ts" 2>/dev/null || true

# The tmux session owns the vps + workboard panes; killing it takes them down.
# We intentionally do NOT pkill "next dev" globally — that could hit another
# Next project on the laptop. The session kill is scoped and safe.
tmux kill-session -t "$SESSION" 2>/dev/null || true

echo "Alles gestopt. State files in state/ blijven staan (geen automatische cleanup)."
echo "Schoon beginnen? rm -rf state/{inbox,extractions,iterations,critics,logs,snapshots}/* en vps/submissions.db"
