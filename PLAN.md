# Frankenstartup — Live Multi-Agent Demo voor BWise AI Talk

## Context

Albert geeft 28 mei 2026 een talk van 30 min in zijn startup-gebouw, in het Nederlands, voor technische founders. Onderwerp: AI agents en wat ze betekenen voor hun werk. Het probleem met "agents-praatjes" is dat ze abstract blijven; deze demo lost dat op door **een werkend multi-agent systeem zichtbaar te laten draaien achter hem tijdens de hele talk**.

Het experiment: bij aanvang scant het publiek een QR-code en stuurt de URL van hun eigen startup in. Vijf lokale Claude Code agents — Scout, Architect, Builder, Statler en Waldorf — werken samen om een steeds absurder "Frankenstartup" te maken die alle ingestuurde URL's samensmelt. De agents communiceren via files, statussen verschijnen op een pixel-art NES-style dashboard op het projectiescherm, en in de laatste 2 minuten pitcht de Frankenstartup zichzelf via een gegenereerde TTS-stem, terwijl Builder de bijbehorende landing page naar een echte subdomain deployt.

**Waarom dit werkt**: het systeem *is* de les. Het publiek ziet geen magie, ze zien vijf agents die taken oppakken, files schrijven, op elkaar reageren, en samen iets opbouwen — precies wat een "agent" eigenlijk is.

## Local-first build (20 mei 2026 → talk-dag)

Eerste pass is volledig lokaal — geen VPS, geen ElevenLabs, geen rsync. De submissie-API draait als Node-server (tsx) op `localhost:8787` met dezelfde code die later naar de Linode wordt gedeployd. Phone-testing kan via ngrok als dat nodig is. Pas wanneer de end-to-end demo lokaal werkt (Scout → Architect → Builder → Critics → FINAL PITCH knop schrijft pitch + dummy vault URL) komen ElevenLabs en de subdomain-deploy erbij als losse uitbreidingen van plan 06.

## Architectuur op één pagina

```
┌─────────────────────────────────────────────────────────────────┐
│  Publiek scant QR  →  formulier op VPS (Linode)                 │
│                       ↓                                          │
│                       SQLite: submissions(id, url, ts, status)  │
└─────────────────────────────────────┬───────────────────────────┘
                                       │ GET /pending?since=…
                                       ▼
┌─────────────── LOKAAL (Albert's laptop) ───────────────────────┐
│                                                                 │
│  agents/                                                        │
│    scout/run.sh          ── polls VPS, fires `claude -p` per URL│
│    architect/run.sh      ── watches extractions/, fires per new │
│    builder/run.sh        ── watches iterations/, fires per new  │
│    critic-statler/run.sh ── watches iterations/, fires per new  │
│    critic-waldorf/run.sh ── watches iterations/, fires per new  │
│    finale/run.sh         ── triggered by button op dashboard    │
│                                                                 │
│  state/   ← file system IS de message bus                       │
│    inbox/{id}.url                                               │
│    extractions/{id}.md                                          │
│    iterations/{n}.md                  (immutable, genummerd)    │
│    page-state.json                    (Builder schrijft)        │
│    critics/{n}-statler.md, {n}-waldorf.md                       │
│    status.jsonl                       (alle agents heartbeat)   │
│    logs/{agent}-{id}.jsonl            (raw stream-json)         │
│                                                                 │
│  app/  (Next.js, npm run dev, NES.css + monogram)               │
│    polls /api/state elke 1.5s → rendert dashboard               │
└─────────────────────────────────────┬───────────────────────────┘
                                       │ rsync (finale)
                                       ▼
                       https://frankenstartup.<albert-domein>.nl
```

**Architectuur-principe**: agents zijn *one-shot* `claude -p` aanroepen, gewrapped in bash polling loops. Geen langlevende sessies. Crashes herstellen automatisch op de volgende tick. Elke aanroep krijgt verse context en is begroot met `--max-budget-usd`.

## Componenten

### 1. VPS submissie-API (Linode)

Eenvoudige Node/Bun + SQLite. Twee endpoints:

- `POST /submit` body=`{url}` → valideert (https-only, blocklist, lengte), insert in DB
- `GET /pending?since=<id>` → JSON array van nieuwe submissions
- `GET /` → statische HTML pagina met QR-target: formulier + één textfield + submit-knop, ook NES.css gestyled zodat het past

URL allow-list:
- Moet beginnen met `https://`
- Hostname niet in blocklist (porn-keywords, ngrok/serveo subdomains, IP literals)
- Max 200 chars
- Optionele extra gate: `claude -p "Is deze URL veilig om live op een podium te tonen? Antwoord enkel JA of NEE: $URL"` (~3s, ~€0.001 per call). Resultaat caching in DB.

**Pre-seed**: vóór de talk handmatig 3 URLs insteken (Albert's portfolio, het gebouw's site, anthropic.com) zodat het scherm nooit leeg is.

### 2. Lokale agents

Elke agent = directory met `run.sh` (bash wrapper) + `system.md` (system prompt, in het Nederlands) + eventueel een `skill.md`.

#### Scout — `agents/scout/`

- **Trigger**: cron-stijl, elke 5s `curl $API/pending?since=$CURSOR`
- **Per URL**: spawnt `claude -p` met instructie "bezoek deze URL (probeer `/llms.txt`, anders `WebFetch`), haal target audience, toon, productcategorie, en 3 kenmerkende zinnen op, schrijf naar `state/extractions/{id}.md` met frontmatter `status: done`"
- **Persona**: een nieuwsgierige verkenner die "waren meeneemt uit verre dorpen". Status-line in karakter: *"Scout: bracht waren mee van acme.nl — ze verkopen B2B-omarmingen."*
- **Tools**: WebFetch, Read, Write — alles andere uit
- **Budget**: `--max-budget-usd 0.5` per invocation

#### Architect — `agents/architect/`

- **Trigger**: inotifywait op `state/extractions/`, fires bij nieuwe extraction
- **Input**: laatste iteratie `iterations/{n-1}.md` + alle nieuwe extracties sinds laatste run
- **Output**: `iterations/{n}.md` (genummerd, immutable) — bevat:
  - `name:` Frankenstartup naam (evolueert)
  - `tagline:`
  - `pitch:` 2-3 zinnen
  - `audience:` doelgroep
  - `product_lines:` lijst
  - `notable_features:` lijst (steeds absurder)
- **Persona**: pragmatisch, droog, lichtjes overweldigd. *"Architect: iteratie 7 klaar. Hebben nu B2B-omarmingen én tandartsverzekeringen samengevoegd. Heet 'Hugentist'."*

#### Builder — `agents/builder/`

- **Trigger**: inotifywait op `state/iterations/`
- **Output**: `state/page-state.json` (overschrijft) — JSON met de velden die de Next.js page rendert. **Schrijft GEEN React-source**, alleen state.
- **Optionele extra outputs**: `state/page-state-iter-{n}.json` snapshots per iteratie (voor replay-scrub)
- **Persona**: enthousiast maar overprikkeld. *"Builder: nieuwe landing page klaar. Heb 'Hugentist' in vier verschillende fonts gezet, kon niet kiezen."*

#### Critics — Statler & Waldorf

Twee aparte agents (`agents/critic-statler/`, `agents/critic-waldorf/`) met identieke wrapper maar verschillende system prompts.

- **Trigger**: beide reageren op nieuwe `iterations/{n}.md`
- **Input per call**:
  - De huidige iteratie
  - De *vorige* uitspraak van de andere criticus (`critics/{n-1}-<other>.md`)
- **Output**: één à twee zinnen, max 150 tekens, in `critics/{n}-statler.md` / `critics/{n}-waldorf.md`
- **Persona**: Statler = chagrijnig-bezorgd, klaagt over de inhoud. Waldorf = chagrijnig-vrolijk, vindt het juist hilarisch slecht. Ze riffen op elkaar.
- **Voorbeeld**:
  - Statler: *"Een platform voor B2B-tandartsen die ook bloemen verkopen? In mijn tijd noemden we dit een failliete onderneming."*
  - Waldorf: *"In jouw tijd? Wat dacht je van vorige week — toen je dezelfde grap maakte over die crypto-piano-app!"*

**Cruciaal**: zonder cross-feeding (elk ziet de vorige line van de ander) zijn het twee solo commentators. Mét cross-feeding zijn het Statler & Waldorf. Niet skippen.

#### Finale — `agents/finale/`

- **Trigger**: Albert klikt op "FINAL PITCH" knop op het dashboard (POST naar `/api/trigger-finale` → schrijft `state/finale.flag`)
- **Stappen**:
  1. Lees `iterations/<latest>.md`
  2. Genereer een 20-sec Nederlandse pitch (max 60 woorden) — schrijf naar `state/finale-pitch.txt`
  3. Call ElevenLabs API met de pitch + een Nederlandse stem → `state/finale-pitch.mp3`
  4. Builder draait nog één keer met "final polish" flag → `dist/` build van de landing page
  5. `rsync` `dist/` naar `frankenstartup.<albert-domein>.nl`
  6. Dashboard speelt `finale-pitch.mp3` af + toont "vault QR" met link naar de live URL
- **Budget**: `--max-budget-usd 2`

### 3. Visual dashboard — `app/`

Next.js 15 (app router) + Tailwind + NES.css + monogram font. **Eén pagina**, vier kwadranten, NES.css `nes-container` rond elk.

```
┌──────────────────────┬────────────────────────────────────┐
│ SCOUT                │                                     │
│ Queue: [3 URLs]      │   FRANKENSTARTUP                    │
│ ─────────────        │   ─────────────                     │
│ Laatste: acme.nl     │   <name>                            │
│ "Bracht waren mee…"  │   <tagline>                         │
│                      │                                     │
├──────────────────────┤   <pitch>                           │
│ ARCHITECT            │                                     │
│ Iteratie: 7          │   Product lines:                    │
│ "B2B-omarmingen +    │   • …                               │
│  tandartsen → 'Hugen-│   • …                               │
│  tist'"              │                                     │
│                      │   [iteratie-slider: 1..7]           │
│                      │                                     │
│                      ├────────────────────────────────────┤
│                      │ STATLER  │ WALDORF                  │
│                      │ "In mijn │ "Vorige week zei je      │
│                      │  tijd…"  │  hetzelfde over die      │
│                      │          │  crypto-piano-app!"      │
└──────────────────────┴────────────────────────────────────┘
                                  [FINAL PITCH] [VAULT QR]
```

**Implementatie**:
- Server: `app/api/state/route.ts` leest alle state-files, returnt JSON
- Client: `useEffect` + `setInterval(fetch, 1500)`, geen websockets nodig
- NES.css components: `nes-container`, `nes-container is-rounded`, `nes-balloon` voor Statler/Waldorf
- Monogram font via `@font-face` (download `.ttf` van datagoblin.itch.io, host lokaal)
- **Geen emojis** (user request)
- Iteratie-slider voor replay-scrub: range input over 1..N, laadt `page-state-iter-{n}.json`
- "FINAL PITCH" knop: disabled tot iteratie >= 3, POST naar `/api/trigger-finale`
- Vault QR: render via `qrcode` npm package pointing naar live subdomain

**Geen HMR tijdens demo**: builder schrijft enkel naar `state/*.json`, niet naar app source. Page polls.

## Stack & dependencies

- Lokaal: bash, `inotify-tools`, `jq`, `curl`, `claude` (CLI)
- App: Next.js 15, Tailwind 4, `nes.css`, `qrcode`, optionally `framer-motion` voor subtiele transitions
- VPS: Bun + SQLite + Hono (of Node + Express, naar smaak), Caddy of nginx voor TLS
- ElevenLabs API key in `.env` lokaal
- Subdomain `frankenstartup.<domein>.nl` met SSH-deploy key + rsync target

## Bestanden om te maken (relatief aan de project-root)

```
.
├── vps/
│   ├── server.ts                # Bun server: POST /submit, GET /pending
│   ├── public/index.html        # NES.css formulier
│   └── submissions.db
├── agents/
│   ├── scout/{run.sh,system.md}
│   ├── architect/{run.sh,system.md}
│   ├── builder/{run.sh,system.md}
│   ├── critic-statler/{run.sh,system.md}
│   ├── critic-waldorf/{run.sh,system.md}
│   └── finale/{run.sh,system.md,pitch-eleven.sh}
├── state/                       # leeg, agents schrijven hier
├── app/                         # Next.js
│   ├── app/page.tsx             # 4-kwadranten layout
│   ├── app/api/state/route.ts
│   ├── app/api/trigger-finale/route.ts
│   ├── public/monogram.ttf
│   └── package.json
├── scripts/
│   ├── start-all.sh             # opent tmux met 5 panes, 1 per agent
│   ├── panic-stop.sh            # pkill alle run.sh
│   ├── seed-urls.sh             # injecteert 3 seed-URLs in VPS
│   └── dry-run.sh               # gebruikt replay/ in plaats van VPS
└── replay/                      # pre-recorded extracties voor fallback
```

## Build-volgorde (7 dagen, ~3-4u/dag)

Dag 1 — **Skelet**:
- VPS server + formulier deployed met TLS
- Submissie eindpunt werkt vanaf telefoon
- Pre-seed script

Dag 2 — **Scout + state**:
- `state/` layout opzetten
- Scout `run.sh` + system prompt
- Eindresultaat: 1 URL → `extractions/{id}.md`

Dag 3 — **Architect + Builder (data-only)**:
- Architect schrijft `iterations/{n}.md`
- Builder schrijft `page-state.json`
- Test: 3 URLs in → iteratie 1, 2, 3 + page-state.json correct gevormd

Dag 4 — **Visual app**:
- Next.js + NES.css + monogram
- 4 kwadranten renderen vanuit `state/`
- Polling werkt, geen HMR-flikker

Dag 5 — **Critics + ping-pong**:
- Beide critics met cross-feeding
- NES.css balloon-components voor speech bubbles
- Iteratie-slider in app voor replay

Dag 6 — **Finale**:
- ElevenLabs integratie (test eerst standalone)
- rsync deploy naar subdomain (DNS vooraf instellen)
- "FINAL PITCH" knop bedraad
- Vault QR genereert

Dag 7 — **Dry-run + buffer**:
- 2x volledige dry-run met 5-10 mock URLs in een tempo dat de talk simuleert
- Panic stop testen
- Replay-fallback testen door VPS uit te zetten
- Buffer voor wat onvermijdelijk stuk is

## Verificatie / dry-run

End-to-end test:
1. `./scripts/start-all.sh` — tmux session met 5 panes opent
2. Submit URL via telefoon op QR → verschijnt binnen 10s in Scout pane
3. `cat state/extractions/<id>.md` — bevat extraction
4. Architect fired automatisch → `state/iterations/1.md` bestaat
5. Builder fired → `state/page-state.json` updated
6. Critics fired → `state/critics/1-statler.md` + `1-waldorf.md`
7. Visual app op localhost:3000 toont alles binnen 2s
8. Submit 4 meer URLs → iteraties 2-5 verschijnen, critics riffen op elkaar
9. Klik "FINAL PITCH" → `finale-pitch.mp3` speelt af, vault QR verschijnt, subdomain is live
10. Replay-slider werkt — scrub naar iteratie 2 → page-state laadt iter-2 snapshot

Fallback-test:
- VPS uitzetten → Scout switcht automatisch naar `replay/` directory na 30s, demo loopt door

Panic-test:
- `./scripts/panic-stop.sh` — alle agents stoppen, app blijft staan, geen errors op screen

## Risk register

| Risk | Mitigatie |
|---|---|
| Geen submissies | 3 pre-seeds bij talk-start |
| NSFW / troll URL | Allow-list + blocklist + optionele LLM-gate at submit |
| Internet down | `replay/` directory fallback in elke `run.sh` |
| Claude API down | Hetzelfde — replay mode |
| Budget runaway | `--max-budget-usd` per invocation, ~€40 max totaal |
| HMR-flikker | Builder schrijft state, niet source. App polls. |
| Race condition op file writes | Schrijf naar `.tmp`, dan `mv` (atomic rename) |
| ElevenLabs traag | Pre-genereer een "backup" pitch tijdens iteratie 3, vervang als finale draait |
| Subdomain DNS fail | Test 24u van tevoren; have static fallback page klaar |
| Terminal-chaos op laptop | Tmux layout met labels, panic-stop hotkey |
| Critic herhaalt zichzelf | System prompt: "noem nooit eerder genoemde grappen letterlijk; bouw verder op je eigen vorige line" |
| Iteratie-slider toont fouten | Snapshots zijn immutable; alleen lezen, nooit overschrijven |

## "Dag van" runbook

T-60 min:
- Laptop, HDMI, audio uit speakers getest
- VPS bereikbaar vanaf eigen telefoon
- `./scripts/start-all.sh` draait
- Submit één test-URL → verschijnt op dashboard
- `./scripts/seed-urls.sh` ladder klaar (niet uitvoeren tot T-1 min)

T-5 min:
- Run seed-urls (vult dashboard met 3 iteraties zodat scherm leeft)
- Dashboard op projector, QR groot zichtbaar

T-0 (talk begint):
- Eerste sheet = de QR. "Scan dit, plak je URL, dan zien we wat er gebeurt."

T+15 min:
- Onderbreek talk: punt naar dashboard, leg architectuur uit (Scout/Architect/Builder/Critics + file system). 2-3 min.
- Open één terminal-pane vanuit tmux op projector als bewijs dat het echt is.

T+27 min:
- Klik "FINAL PITCH" — TTS-pitch speelt af, vault QR verschijnt
- "Hier is jullie Frankenstartup, op het echte internet. Je hebt zojuist gezien wat agents zijn."

T+30:
- Vragen.

## Critical files to focus on

- `agents/scout/system.md` — bepaalt de kwaliteit van alle downstream output
- `agents/architect/system.md` — bepaalt de comedy curve (te serieus → niet grappig; te wild → onleesbaar)
- `agents/critic-{statler,waldorf}/system.md` — comedy backbone, cross-feeding is essentieel
- `app/app/page.tsx` — moet betrouwbaar pollen en niet flikkeren
- `agents/finale/run.sh` — single point of failure voor de climax, hardcode geen secrets
- `scripts/start-all.sh` — moet idempotent zijn (kun je twee keer draaien zonder problemen)

## What I'm explicitly NOT doing

- Geen CEO Twitter persona / fake LinkedIn (scope creep)
- Geen domeinregistratie via API (subdomain rsync geeft 90% van de impact, 10% van het risico)
- Geen Sora/Veo video (te traag/flaky in week 1, audio-pitch is sterker en betrouwbaarder)
- Geen websockets (polling 1.5s is ruim snel zat voor dit publiek)
- Geen sprite animaties (NES.css + monogram doet het werk, user wil geen emojis)
- Geen RAG/vector DB (file system is de message bus)
