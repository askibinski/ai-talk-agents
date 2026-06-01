"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import { MuppetSprite } from "./MuppetSprite";

type PageState = {
  iteration: number;
  name: string;
  tagline: string;
  pitch: string;
  audience: string;
  product_lines: string[];
  notable_features: string[];
  updated_at: string | null;
};

type StatusLine = { agent: string; ts: string; line: string };

type CriticUtterance = {
  ts: string;
  kind: "intro" | "scout" | "architect" | "iteration";
  text: string;
  iteration?: number;
  subject?: string;
};

type CriticTimeline = { timeline: CriticUtterance[] };

type AgentSnapshot = {
  state: "idle" | "busy";
  subject: string | null;
  last_line: string | null;
};

type UrlItem = {
  url: string;
  id: number;
  state: "done" | "active" | "pending" | "rejected";
};

type IterationItem = {
  n: number;
  name: string;
  state: "done" | "active";
};

type WorkboardState = {
  page: PageState;
  iteration_count: number;
  iterations: IterationItem[];
  queue_depth: number;
  unprocessed_count: number;
  recent_urls: UrlItem[];
  scout_status: StatusLine[];
  architect_status: StatusLine[];
  builder_status: StatusLine[];
  scout_agent: AgentSnapshot;
  architect_agent: AgentSnapshot;
  builder_agent: AgentSnapshot;
  statler: CriticTimeline | null;
  waldorf: CriticTimeline | null;
  finale_ready: boolean;
  vault_url: string | null;
  audio_url: string | null;
};

const EMPTY: WorkboardState = {
  page: {
    iteration: 0,
    name: "Frankenstartup",
    tagline: "Wachten op het publiek…",
    pitch: "",
    audience: "",
    product_lines: [],
    notable_features: [],
    updated_at: null,
  },
  iteration_count: 0,
  iterations: [],
  queue_depth: 0,
  unprocessed_count: 0,
  recent_urls: [],
  scout_status: [],
  architect_status: [],
  builder_status: [],
  scout_agent: { state: "idle", subject: null, last_line: null },
  architect_agent: { state: "idle", subject: null, last_line: null },
  builder_agent: { state: "idle", subject: null, last_line: null },
  statler: null,
  waldorf: null,
  finale_ready: false,
  vault_url: null,
  audio_url: null,
};

function lastLine(items: StatusLine[]) {
  return items.length ? items[items.length - 1].line : "Slaapt nog.";
}

function AgentBadge({ agent }: { agent: AgentSnapshot }) {
  const busy = agent.state === "busy";
  return (
    <span className={`agent-badge agent-badge--${agent.state}`}>
      <span className="agent-badge__dot" />
      {busy ? `BEZIG${agent.subject ? " · " + agent.subject : ""}` : "IDLE"}
    </span>
  );
}

function PixelCheck({ state }: { state: "on" | "off" | "rejected" }) {
  const glyph = state === "on" ? "✓" : state === "rejected" ? "✕" : "";
  return (
    <span className={`pix-check pix-check--${state}`} aria-hidden>
      {glyph}
    </span>
  );
}

const CRITIC_MIN_DWELL_MS = 10_000;

function CriticBalloon({
  name,
  timeline,
  spriteSide,
}: {
  name: "statler" | "waldorf";
  timeline: CriticUtterance[];
  spriteSide: "left" | "right";
}) {
  const [shownIdx, setShownIdx] = useState(0);
  const [following, setFollowing] = useState(true);
  const shownAtRef = useRef<number>(Date.now());
  const seededRef = useRef<boolean>(false);

  // When new items arrive at the tail, decide whether to auto-advance.
  // Strategy: if the user is "following" (default), advance one step at a
  // time, never faster than CRITIC_MIN_DWELL_MS. If the user has scrubbed
  // back with the prev button, we stop following and freeze.
  //
  // The API polls every 1.5s and returns a fresh array each time, so this
  // effect re-runs on every poll. The setTimeout/cleanup pair restarts the
  // dwell timer each poll with the *remaining* time — once remaining hits 0
  // the next tick fires and we step forward by one.
  useEffect(() => {
    if (timeline.length === 0) return;
    if (!seededRef.current) {
      // First non-empty timeline: jump to the tail and start the dwell clock
      // so the first visible item gets its full 10s before any advance.
      setShownIdx(timeline.length - 1);
      shownAtRef.current = Date.now();
      seededRef.current = true;
      return;
    }
    if (!following) return;
    const last = timeline.length - 1;
    if (shownIdx >= last) return;
    const elapsed = Date.now() - shownAtRef.current;
    const remaining = Math.max(0, CRITIC_MIN_DWELL_MS - elapsed);
    const t = setTimeout(() => {
      setShownIdx((i) => i + 1);
      shownAtRef.current = Date.now();
    }, remaining);
    return () => clearTimeout(t);
  }, [timeline, shownIdx, following]);

  const current = timeline[shownIdx];
  const total = timeline.length;
  const atTail = shownIdx >= total - 1;

  const goPrev = () => {
    if (shownIdx <= 0) return;
    setShownIdx(shownIdx - 1);
    shownAtRef.current = Date.now();
    setFollowing(false);
  };
  const goNext = () => {
    if (shownIdx >= total - 1) return;
    const nextIdx = shownIdx + 1;
    setShownIdx(nextIdx);
    shownAtRef.current = Date.now();
    if (nextIdx === total - 1) setFollowing(true);
  };
  const goLive = () => {
    setShownIdx(total - 1);
    shownAtRef.current = Date.now();
    setFollowing(true);
  };

  const sprite = (
    <MuppetSprite name={name} size={64} title={name === "statler" ? "Statler" : "Waldorf"} />
  );
  const bodyClass =
    spriteSide === "right" ? "critic-panel__body critic-panel__body--reverse" : "critic-panel__body";

  return (
    <div className="nes-container with-title is-rounded critic-panel">
      <p className="title">{name === "statler" ? "Statler" : "Waldorf"}</p>
      <div className={bodyClass}>
        {sprite}
        <div className="nes-balloon critic-panel__balloon">
          <p style={{ margin: 0 }}>{current?.text ?? "…"}</p>
        </div>
      </div>
      <div className="critic-panel__nav">
        <button
          type="button"
          className="critic-nav-btn"
          onClick={goPrev}
          disabled={shownIdx <= 0}
          aria-label="vorige opmerking"
        >
          ◀
        </button>
        <span className="critic-nav-meta">
          {total === 0 ? "0 / 0" : `${shownIdx + 1} / ${total}`}
          {!following && total > 0 && !atTail && (
            <button type="button" className="critic-nav-live" onClick={goLive}>
              live
            </button>
          )}
        </span>
        <button
          type="button"
          className="critic-nav-btn"
          onClick={goNext}
          disabled={shownIdx >= total - 1}
          aria-label="volgende opmerking"
        >
          ▶
        </button>
      </div>
    </div>
  );
}

export default function Workboard() {
  const [state, setState] = useState<WorkboardState>(EMPTY);
  const [selectedIter, setSelectedIter] = useState<number | null>(null);
  const [triggering, setTriggering] = useState(false);
  const [activeLog, setActiveLog] = useState<StatusLine | null>(null);
  const logDialogRef = useRef<HTMLDialogElement | null>(null);
  const router = useRouter();

  useEffect(() => {
    const d = logDialogRef.current;
    if (!d) return;
    if (activeLog && !d.open) d.showModal();
    if (!activeLog && d.open) d.close();
  }, [activeLog]);

  const tick = useCallback(async () => {
    try {
      const url = selectedIter !== null ? `/api/state?iter=${selectedIter}` : "/api/state";
      const res = await fetch(url, { cache: "no-store" });
      if (res.ok) {
        const data = (await res.json()) as WorkboardState;
        setState(data);
      }
    } catch {
      /* offline → keep last known state */
    }
  }, [selectedIter]);

  useEffect(() => {
    // Recursive setTimeout, not setInterval: schedule the next poll only after
    // the current one resolves. A slow tick can't stack a second concurrent
    // fetch whose late response would flicker the UI backwards.
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const loop = async () => {
      await tick();
      if (!cancelled) timer = setTimeout(loop, 1500);
    };
    loop();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [tick]);

  async function triggerFinale() {
    setTriggering(true);
    try {
      await fetch("/api/trigger-finale", { method: "POST" });
      // Direct naar /finale — die page polls /api/state en toont
      // "Pitch wordt geschreven…" tot tekst + audio binnen zijn (~25-30s).
      // Geen wachten op het workboard waar niets zichtbaar gebeurt.
      router.push("/finale");
    } finally {
      setTriggering(false);
    }
  }

  const live = selectedIter === null;
  const iterMax = state.iteration_count;
  const sliderValue = selectedIter ?? iterMax;

  return (
    <div className="workboard">
      <div className="workboard__left">
        <section className="nes-container with-title is-rounded agent-panel">
          <p className="title">Scout</p>

          <header className="agent-panel-head">
            <div className="agent-panel-head__id">
              <MuppetSprite name="kermit" size={56} title="Kermit (Scout)" />
              <span className="agent-panel-head__name">Kermit</span>
            </div>
            <AgentBadge agent={state.scout_agent} />
            <span className="agent-meta">
              {state.queue_depth} ingestuurd
              {state.unprocessed_count > 0
                ? ` · ${state.unprocessed_count} in verwerking`
                : ""}
            </span>
          </header>

          <div className="agent-panel-split">
            <div className="agent-panel-col">
              <h4 className="agent-panel-col-title">Wachtrij</h4>
              <ul className="check-list">
                {state.recent_urls.length === 0 && (
                  <li className="check-empty">(nog geen URLs)</li>
                )}
                {state.recent_urls.map((u) => (
                  <li
                    key={u.id}
                    className={`check-row check-row--${u.state}`}
                    title={u.url}
                  >
                    <PixelCheck
                      state={
                        u.state === "rejected"
                          ? "rejected"
                          : u.state === "done"
                          ? "on"
                          : "off"
                      }
                    />
                    <span className="check-text">{u.url}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="agent-panel-col">
              <h4 className="agent-panel-col-title">Logboek</h4>
              <ul className="check-list">
                {state.scout_status.length === 0 && (
                  <li className="check-empty">(slaapt nog)</li>
                )}
                {state.scout_status
                  .slice(-12)
                  .reverse()
                  .map((s, i) => {
                    const isLatest = i === 0;
                    const checked = !(isLatest && state.scout_agent.state === "busy");
                    const isFoei = /\bFOEI\b/i.test(s.line);
                    return (
                      <li
                        key={`${s.ts}-${i}`}
                        className={`check-row check-row--clickable ${
                          isFoei
                            ? "check-row--rejected"
                            : !checked
                            ? "check-row--active"
                            : "check-row--done"
                        }`}
                        role="button"
                        tabIndex={0}
                        title="Klik voor het hele bericht"
                        onClick={() => setActiveLog(s)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            setActiveLog(s);
                          }
                        }}
                      >
                        <PixelCheck
                          state={isFoei ? "rejected" : checked ? "on" : "off"}
                        />
                        <span className="check-text">{s.line}</span>
                      </li>
                    );
                  })}
              </ul>
            </div>
          </div>
        </section>

        <section className="nes-container with-title is-rounded agent-panel">
          <p className="title">Architect</p>

          <header className="agent-panel-head">
            <div className="agent-panel-head__id">
              <MuppetSprite name="bunsen" size={56} title="Dr. Bunsen Honeydew (Architect)" />
              <span className="agent-panel-head__name">Bunsen</span>
            </div>
            <AgentBadge agent={state.architect_agent} />
            <span className="agent-meta">
              {iterMax} iteraties · {live ? "LIVE" : `kijkt naar iter ${selectedIter}`}
            </span>
          </header>

          <div className="agent-panel-split">
            <div className="agent-panel-col">
              <h4 className="agent-panel-col-title">Iteraties</h4>
              <ul className="check-list">
                {state.iterations.length === 0 && (
                  <li className="check-empty">(nog geen iteraties)</li>
                )}
                {state.iterations.map((it) => (
                  <li
                    key={`iter-${it.n}`}
                    className={`check-row check-row--${it.state}`}
                    title={`Iteratie ${it.n} — ${it.name}`}
                  >
                    <PixelCheck state={it.state === "done" ? "on" : "off"} />
                    <span className="check-text">
                      {it.n}. {it.name}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="agent-panel-col">
              <h4 className="agent-panel-col-title">Logboek</h4>
              <ul className="check-list">
                {state.architect_status.length === 0 && (
                  <li className="check-empty">(slaapt nog)</li>
                )}
                {state.architect_status
                  .slice(-12)
                  .reverse()
                  .map((s, i) => {
                    const isLatest = i === 0;
                    const checked = !(isLatest && state.architect_agent.state === "busy");
                    return (
                      <li
                        key={`${s.ts}-${i}`}
                        className={`check-row check-row--clickable ${
                          !checked ? "check-row--active" : "check-row--done"
                        }`}
                        role="button"
                        tabIndex={0}
                        title="Klik voor het hele bericht"
                        onClick={() => setActiveLog(s)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            setActiveLog(s);
                          }
                        }}
                      >
                        <PixelCheck state={checked ? "on" : "off"} />
                        <span className="check-text">{s.line}</span>
                      </li>
                    );
                  })}
              </ul>
            </div>
          </div>
        </section>
      </div>

      <div className="workboard__right">
        <section className="nes-container with-title is-dark is-rounded frank-preview">
          <p className="title">Frankenstartup</p>
          <div className="frank-preview__inner">
            <header className="frank-header frank-header--with-sprite">
              <div className="frank-header__chef" title="Swedish Chef (Builder)">
                <MuppetSprite name="chef" size={72} title="Swedish Chef (Builder)" />
                <span className="frank-header__chef-label">Chef</span>
                <AgentBadge agent={state.builder_agent} />
              </div>
              <div className="frank-header__text">
                <h2>{state.page.name || "—"}</h2>
                {state.page.tagline && <p className="frank-tagline">{state.page.tagline}</p>}
              </div>
            </header>

            {state.page.pitch && (
              <div className="frank-section">
                <h3>Pitch</h3>
                <p className="frank-body">{state.page.pitch}</p>
              </div>
            )}

            {state.page.audience && (
              <div className="frank-section">
                <h3>Doelgroep</h3>
                <p className="frank-body">{state.page.audience}</p>
              </div>
            )}

            <div className="frank-columns">
              {state.page.product_lines.length > 0 && (
                <div className="frank-section">
                  <h3>Productlijnen</h3>
                  <ul className="frank-list">
                    {state.page.product_lines.map((p, i) => (
                      <li key={i}>{p}</li>
                    ))}
                  </ul>
                </div>
              )}
              {state.page.notable_features.length > 0 && (
                <div className="frank-section">
                  <h3>Bijzonderheden</h3>
                  <ul className="frank-list">
                    {state.page.notable_features.map((f, i) => (
                      <li key={i}>{f}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </div>
        </section>

        <section className="critic-row">
          <CriticBalloon
            name="statler"
            timeline={state.statler?.timeline ?? []}
            spriteSide="left"
          />
          <CriticBalloon
            name="waldorf"
            timeline={state.waldorf?.timeline ?? []}
            spriteSide="right"
          />
        </section>
      </div>

      <footer className="workboard__footer">
        <div className="flex items-center gap-3">
          <label className="text-sm">Iteratie:</label>
          <input
            type="range"
            min={0}
            max={Math.max(iterMax, 0)}
            value={sliderValue}
            onChange={(e) => {
              const v = Number(e.target.value);
              setSelectedIter(v === iterMax ? null : v);
            }}
            style={{ width: 240 }}
          />
          <span className="text-sm">
            {sliderValue} / {iterMax} {live && "(live)"}
          </span>
          {!live && (
            <button
              type="button"
              className="nes-btn"
              onClick={() => setSelectedIter(null)}
            >
              ► Terug naar LIVE
            </button>
          )}
        </div>
        <div className="flex items-center gap-3">
          {state.vault_url && (
            <a className="nes-btn is-success" href={state.vault_url}>
              VAULT ↗
            </a>
          )}
          <button
            type="button"
            className={`nes-btn ${state.finale_ready ? "is-warning" : "is-disabled"}`}
            disabled={!state.finale_ready || triggering}
            onClick={triggerFinale}
          >
            {triggering ? "…" : "FINAL PITCH"}
          </button>
        </div>
      </footer>

      <dialog
        ref={logDialogRef}
        className="log-modal"
        onClose={() => setActiveLog(null)}
        onClick={(e) => {
          if (e.target === e.currentTarget) setActiveLog(null);
        }}
      >
        {activeLog && (
          <div className="log-modal__inner">
            <header className="log-modal__head">
              <span className="log-modal__agent">{activeLog.agent}</span>
              <time className="log-modal__ts" dateTime={activeLog.ts}>
                {new Date(activeLog.ts).toLocaleString("nl-NL")}
              </time>
            </header>
            <p className="log-modal__line">{activeLog.line}</p>
            <button
              type="button"
              className="nes-btn"
              autoFocus
              onClick={() => setActiveLog(null)}
            >
              Sluiten
            </button>
          </div>
        )}
      </dialog>
    </div>
  );
}
