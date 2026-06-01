# Frankenstartup — live multi-agent demo

Live multi-agent demo voor een AI-agents talk (NL, technische founders). Vijf
lokale Claude-agents — Scout, Architect, Builder en de critici Statler & Waldorf
— smelten URLs die het publiek inscant via een QR-code samen tot één steeds
absurder "Frankenstartup", live getekend op een pixel-art workboard. **Het
systeem is de les**: het publiek ziet echte agents files oppakken, op elkaar
reageren en samen iets bouwen.

Voor de architectuur en het *waarom*: zie `PLAN.md` en `CLAUDE.md`. De slides
van de talk: [`slides_ai_agents_talk_mei_2026_bwise.pdf`](slides_ai_agents_talk_mei_2026_bwise.pdf).

> ⚠️ **Demo-code, geen productie.** Dit is showcase-/talk-code, bewust simpel
> gehouden om het idee te laten zien — niet bedoeld om as-is in productie te
> draaien. De agents hebben geen auth of rate-limiting, prompts en timings zijn
> op een live demo afgestemd, en de `claude -p` calls kosten echt
> abonnement-budget. Fork en speel ermee; hergebruik met die nuance in gedachten
> (MIT, zie [`LICENSE`](LICENSE)).

---

## 1. Setup

### Dependencies

```bash
which node npm tmux inotifywait jq curl claude
```

- **node** ≥ 20 (22.x getest) + **npm** — submissie-server + workboard
- **tmux** — alle panes op één scherm
- **inotifywait** — file-events (pakket `inotify-tools`)
- **jq** — JSON in bash
- **claude** — Claude Code CLI (gebruikt je bestaande abonnement-auth, geen API-key nodig)

### Installeren

```bash
cd app && npm install && cd ..
cd vps && npm install && cd ..
```

### Optioneel — ElevenLabs TTS voor de finale-pitch

```bash
cp .env.example .env
# zet ELEVENLABS_API_KEY (en optioneel ELEVENLABS_VOICE_ID) in .env
```

Zonder API-key blijft de pitch tekst-only. Met key verschijnt na de FINAL PITCH
klik een ▶ PLAY-knop zodra de mp3 binnen is. Default voice = Antoni
(multilingual_v2, klinkt goed in het Nederlands). `.env` is gitignored.

### De submissie-form zelf hosten (alleen voor een live run met publiek)

De `vps/`-map is de submissie-server (Node/tsx + Hono + SQLite). Voor een live
run met publiek deploy je die naar een eigen publieke host — elke server met
Node werkt:

```bash
# rsync de vps/-map naar je host; draai 'm met pm2 achter nginx of Caddy (TLS)
rsync -avz vps/ <jouw-host>:/opt/frankenstartup/vps/
ssh <jouw-host> 'cd /opt/frankenstartup/vps && npm install \
  && pm2 start npm --name frankenstartup -- start'
```

De host moet `POST /submit` (formulier) en `GET /pending?since=<id>` (sync)
serveren. Wijs `start-all.sh` er daarna naar met `VPS=https://jouw-host`. Geen
publieke host nodig? Sla dit over en gebruik `LOCAL_SUBMIT=1` — de form draait
dan lokaal op `:8787`.

---

## 2. Draaien

```bash
# A) live met je eigen publieke form (publiek dient in via de QR-URL):
VPS=https://jouw-host ./scripts/start-all.sh

# B) offline / lokaal testen (form op localhost:8787, geen publieke host nodig):
LOCAL_SUBMIT=1 ./scripts/start-all.sh
```

Dit opent een tmux-sessie `frankenstartup` met 9 panes:
- Sync van je form → lokale `state/inbox/` (of de lokale form bij `LOCAL_SUBMIT=1`)
- Workboard (`http://localhost:3001`)
- Scout, Architect, Builder, Statler, Waldorf, Finale
- Event-stream

| Flag | Effect |
|---|---|
| `VPS=https://jouw-host` | **Verplicht** in sync-modus: base-URL van je gedeployde form. |
| `LOCAL_SUBMIT=1` | Lokale Node-form op `:8787` i.p.v. sync. Voor offline testen. |

**Op de projector**: open `http://localhost:3001` fullscreen. `Ctrl+B z` zoomt
een individuele tmux-pane.

**Iteratie-slider**: op het workboard kun je met de slider terugscrubben door
elke Builder-generatie van de live run — handig om te laten zien hoe de
Frankenstartup per iteratie evolueerde.

---

## 3. URLs erin krijgen — het formulier

Je form-URL (`$VPS`, of `http://localhost:8787` bij `LOCAL_SUBMIT=1`) opent een
eenvoudig formulier. Eén URL per submit, onder water een `POST /submit`.
Validatieregels:

- moet beginnen met `https://`
- max 200 tekens
- per talk telt elke hostname één keer — een herhaalde inzending wordt afgewezen
- een paar bekende domeinen staan op een blocklist (zie `vps/server.ts`)

Publiek scant de QR, typt z'n URL, en ziet z'n startup verschijnen op het
workboard. Scout pakt elke URL op zodra die in `state/inbox/` landt.

---

## 4. Resetten tussen runs

```bash
./scripts/reset-state.sh             # wis afgeleide state, hou seed-placeholders
./scripts/reset-all.sh               # + leeg de submissions-DB (lokaal; remote via VPS_HOST)
./scripts/reset-keep-submissions.sh  # wis afgeleide state, hou submissions (sync haalt ze opnieuw op)
```

`reset-state.sh` is genoeg tussen oefenruns. `reset-all.sh` voor een echt
schone lei. Tussen talks: verwijder `vps/submissions.db` zodat de per-talk
dedupe-per-hostname reset.

---

## 5. Panic stop

```bash
./scripts/panic-stop.sh
```

Killt alles netjes. `state/` blijft staan zodat je achteraf kunt kijken wat er
gebeurd is.

---

## 6. Als er iets misgaat

1. **Een agent crasht**: hij self-healt op de volgende inotify-event. Niets doen.
2. **Geen iteraties meer**: check de Scout-pane in tmux — meestal een
   API-budget-fout.
3. **Workboard wit**: refresh de browser. State staat op disk, niets is weg.
4. **Formulier weigert URLs**: check protocol (`https://` verplicht) of blocklist.
5. **Volledig vastgelopen**: `panic-stop.sh` + opnieuw `start-all.sh`. State
   blijft intact, agents pakken op waar ze stopten.

Diep duiken kan altijd in `state/logs/{agent}-{id}.jsonl` — de ruwe `claude -p`
stream-output per call.

---

## Licentie

MIT — zie [`LICENSE`](LICENSE). Bekijk, fork en hergebruik vrij (met de
demo-disclaimer hierboven in gedachten).
