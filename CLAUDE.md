# Frankenstartup — build state & operating manual

Live multi-agent demo for a 30-min talk (28 May 2026, NL, technical founders).
Audience scans a QR, submits their startup URL; five local Claude agents merge
all URLs into an increasingly absurd "Frankenstartup" shown on a pixel-art
workboard. **The system is the lesson** — the audience watches real agents pick
up files, react to each other, and build something together.

- **Spec**: `PLAN.md` (the why + architecture).
- **This file**: how it actually works now + the bugs found while building it.

## Build status

Plans 01–07 are **built and verified end-to-end, local-first**. A `/simplify`
pass has been done. The whole pipeline runs:

```
submit → Scout → Architect → Builder → Statler & Waldorf → Finale
          (workboard renders all of it live)
```

The form-deploy is wired (deploy the `vps/` form to your own public host — see
README "Deploy de form zelf"); ElevenLabs TTS is wired (`agents/finale/run.sh`
calls `eleven_multilingual_v2` after the pitch text lands, surfaces `audio_url`
via `/api/state` → PLAY PITCH button). Both gracefully degrade: missing
`ELEVENLABS_API_KEY` → no mp3, no button, no errors.

## How to run

```bash
VPS=https://your-form ./scripts/start-all.sh   # live sync (or LOCAL_SUBMIT=1 for offline); 9 panes
./scripts/panic-stop.sh     # stop everything (state files survive)
./scripts/reset-state.sh    # state/ back to pristine seed (between runs)
```

- Workboard: `http://localhost:3001` · Submission form: your `$VPS` (or `http://localhost:8787` with `LOCAL_SUBMIT=1`)
- tmux: `Ctrl+B z` zooms a pane fullscreen — use this on the projector.
- Iteration slider: scrub back through every Builder generation of the live run.

## Architecture in practice

**The file system is the message bus.** No queues, no DB between agents. Each
agent is a `bash` wrapper running a `while`-loop on `inotifywait`; on a new file
it fires one short-lived `claude -p` call and writes its output back to `state/`.
Crashes self-heal on the next inotify event or on restart (pre-scan).

```
state/inbox/{id}.url            submission server writes (atomic tmp+rename)
state/extractions/{id}.md       Scout — + {id}.scoutline.txt sidecar
state/extractions/{id}.seen     Architect marks an extraction consumed
state/iterations/{n}.md         Architect (immutable) — + {n}.architectline.txt
state/snapshots/page-state-iter-{n}.json   Builder (immutable)
state/page-state.json           Builder — live, latest iteration only
state/critics/{n}-{statler,waldorf}.md     Critics
state/status.jsonl              every agent appends in-character heartbeats
state/logs/{agent}-{id}.jsonl   raw claude -p stream-json per call
state/finale.flag               workboard writes; Finale consumes + deletes
state/finale-pitch.txt, vault-url.txt      Finale output
state/finale-pitch.mp3          Finale TTS output (only if ELEVENLABS_API_KEY set)
```

Agent dirs: `agents/{scout,architect,builder,critic-statler,critic-waldorf,finale}/`
each has `run.sh` + `system.md`. The two critics share logic via
`agents/critic-common.sh` (two thin entrypoints set `SELF`/`OTHER` and source it).

The workboard (`app/`, Next.js on **port 3001**, pinned in `app/package.json`)
polls `app/app/api/state/route.ts` every 1.5s — it reads the `state/` files
directly. `route.ts` falls back to deriving from iteration markdown if a Builder
snapshot is missing.

## Conventions (follow these when editing agents)

- **Always pass `--model`** on every `claude -p` — without it the CLI defaults to
  Opus (one Scout call cost $0.51 and blew the budget before WebFetch ran). Default
  is `--model haiku`; Architect alone runs `--model sonnet` because naming the
  Frankenstartup needs real creative blending (Haiku just concatenates source
  names with a hyphen). Don't promote the other agents to Sonnet without a reason.
- **Every `claude -p` has `timeout 90-120s`** and **`< /dev/null`** (see Gotchas).
- **Wrappers trust disk-state, not claude's exit code** — budget caps and other
  non-fatal errors exit non-zero *after* the work is done. Check the output file
  exists; only then call it success.
- **Status lines**: agents don't write `status.jsonl` themselves (Write would
  clobber it). They write a one-line sidecar (`{id}.scoutline.txt`,
  `{n}.architectline.txt`) and the wrapper appends a JSON envelope via `jq`.
- **Atomic writes**: write `X.tmp` then `mv` to `X`.
- **Immutability**: `iterations/{n}.md` and `snapshots/` are never overwritten —
  the workboard's iteration slider depends on it (scrub back through every Builder generation).
- Agent `cleanup()` trap: `trap - EXIT INT TERM` first, then `pkill -P $$`.
- Costs: Scout ~$0.07, Architect ~$0.50 (Sonnet 4.6, was $0.06 on Haiku), Builder
  ~$0.03, each Critic ~$0.06, Finale ~$0.06. A full ~10-iteration talk ≈ $10–14.
  Budget cap ~€40.

## Gotchas (hard-won — do not re-introduce)

1. **`claude -p` inside `inotifywait | while read` inherits the inotify pipe as
   stdin**, reads the event stream as input, and hangs until timeout. Every
   `claude -p` call MUST have `< /dev/null`. Manifested 100% on Finale (watches
   the busy `state/`); intermittent elsewhere.
2. **`set -e` + `(( i++ ))`**: when `i` is 0, `i++` evaluates to 0 → exit status
   1 → script dies. Use `i=$((i + 1))`.
3. **`kill 0` in a signal trap recurses into a segfault** (it signals the shell,
   re-entering the trap). The `cleanup()` disarms the trap before killing.
4. **`--json-schema` does NOT populate `.structured_output`** when
   `--append-system-prompt` is set — the model returns the JSON as a ```json
   fenced block in `.result`. Builder parses both paths (see `builder/run.sh`).
5. **Tab is an IFS-*whitespace* char** — `IFS=$'\t' read` collapses consecutive
   tabs, so empty middle fields shift everything. Join such records on
   US (``, non-whitespace) instead.
6. **Id reuse across runs** — sqlite AUTOINCREMENT can re-hand an id that
   already has leftover `state/extractions/{id}.{md,seen}` from a previous
   run (DB wiped but `state/` survived, or `state/` partially scrubbed by
   hand). Scout and Architect therefore **mtime-compare** their consumed
   marker against the source instead of bare-existence checking (Scout:
   `extraction` vs `inbox_file`; Architect: `.seen` vs `.md`). A stale
   marker older than a fresh source is treated as not-yet-consumed and
   reprocessed. Do NOT regress this to `[[ -f … ]] && continue`/`return 0` —
   the failure mode is a silent skip on a live submission, the worst thing
   that can happen during the talk.
7. `claude -p` uses the owner's existing Claude Code subscription auth — no API
   key is configured anywhere. Calls cost real subscription budget.

## Component notes

- **`vps/server.ts`** — Node (tsx) + Hono + `better-sqlite3`. `POST /submit` accepts
  bare hostnames (auto-prepends `https://`), validates (blocklist, 200-char cap,
  per-talk one-shot dedupe by hostname), inserts, writes `state/inbox/{id}.url`.
  NSFW gate is **on by default** (set `NSFW_GATE=0` to skip the Haiku call —
  keyword pre-filter still runs). Both rejects (`rejected_nsfw`, `rejected_duplicate`)
  are theatrical, sharing the `theatricalReject()` helper: server pre-writes the
  extraction + Scout status line so the workboard shows a red × and Scout never
  fetches the URL. Dedupe runs **before** the NSFW gate — saves a Haiku call on
  resubmits and prefers "ken ik al" over a repeat FOEI tonally. **Per-talk one-shot
  is by hostname, no time window**: any prior `submissions` row with the same
  hostname (regardless of outcome) counts. Reset between talks by deleting
  `vps/submissions.db` (intentionally NOT wiped by `reset-state.sh`). All four
  reject consumers (Architect, critic-common, workboard `route.ts`, sync) prefix-
  match `rejected_*` so a new reject kind is one entry in `RejectKind` and the
  rest follows. The `inbox_written = 1` flag is set last in the reject path so
  Scout's inotify event always finds the marker extraction already on disk.
- **`agents/finale/run.sh`** — after writing `finale-pitch.txt` and `vault-url.txt`,
  calls ElevenLabs `eleven_multilingual_v2` (best-effort, `timeout 15s`, atomic
  tmp+mv). Reads `ELEVENLABS_API_KEY` + optional `ELEVENLABS_VOICE_ID` from env
  (sourced from `.env` by `start-all.sh`). Failures are silent — status-line
  notes "audio niet gelukt" and pitch text still works. The Finale agent does
  NOT use the sidecar status-line pattern; it has its own `append_status()`
  helper that appends directly to `status.jsonl` (line 31). Don't add a sidecar
  there.
