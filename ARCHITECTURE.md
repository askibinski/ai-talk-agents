# Frankenstartup — Architecture

```mermaid
flowchart LR
    A[Publiek<br/>scant QR] --> SUB[Submission]
    SUB --> BUS[(state/ files<br/>= message bus)]

    BUS <-->|1. URL| SCOUT[Scout]
    BUS <-->|2. extraction| ARCH[Architect]
    BUS <-->|3. iteration| BUILD[Builder]
    BUS <-->|iteration| CRIT[Statler &<br/>Waldorf]

    BUS --> WB[Workboard]
    WB -.FINAL PITCH.-> FIN[Finale<br/>+ ElevenLabs TTS]
    FIN <--> BUS

    classDef io fill:#fff,stroke:#222,stroke-width:2px,color:#000
    classDef agent fill:#ffe27a,stroke:#222,stroke-width:2px,color:#000
    classDef bus fill:#cfe8ff,stroke:#0a4d8c,stroke-width:2px,color:#000
    classDef ui fill:#c6f0c6,stroke:#1a6b1a,stroke-width:2px,color:#000

    class A io
    class SUB,WB ui
    class SCOUT,ARCH,BUILD,CRIT,FIN agent
    class BUS bus
```

## Het idee in één zin

**Het filesystem is de message bus.** Vijf bash-loops kijken met `inotifywait`
naar `state/`, vuren één `claude -p --model haiku` af op nieuwe files, en
schrijven hun output terug. Geen queues, geen DB, geen orchestrator — agents
praten alleen met de bus, nooit direct met elkaar. Het publiek ziet realtime
hoe ze elkaar triggeren.
