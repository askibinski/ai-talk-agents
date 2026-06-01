"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";

type State = {
  page: { name: string };
  finale_pitch: string | null;
  audio_url: string | null;
};

const EMPTY: State = {
  page: { name: "Frankenstartup" },
  finale_pitch: null,
  audio_url: null,
};

export default function FinalePage() {
  const [state, setState] = useState<State>(EMPTY);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    const tick = async () => {
      try {
        const res = await fetch("/api/state", { cache: "no-store" });
        if (res.ok && !cancelled) {
          const data = await res.json();
          setState({
            page: { name: data.page?.name ?? "Frankenstartup" },
            finale_pitch: data.finale_pitch ?? null,
            audio_url: data.audio_url ?? null,
          });
        }
      } catch {
        /* offline — keep last */
      }
    };
    tick();
    // Poll while we wait for the pitch/audio to land. Once both arrive we still
    // poll lightly so a reset-all blanks the page cleanly.
    const id = setInterval(tick, 1500);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, []);

  const ready = state.finale_pitch !== null;

  return (
    <main className="finale-screen">
      <div className="finale-screen__inner">
        <h1 className="finale-screen__title">{state.page.name}</h1>

        <div className="finale-screen__pitch">
          {ready ? state.finale_pitch : "Pitch wordt geschreven…"}
        </div>

        <div className="finale-screen__row">
          {state.audio_url && (
            <>
              <audio ref={audioRef} src={state.audio_url} preload="auto" />
              <button
                type="button"
                className="nes-btn is-warning finale-screen__play"
                onClick={() => audioRef.current?.play()}
              >
                ▶ PLAY
              </button>
            </>
          )}
          <Link href="/" className="nes-btn finale-screen__back">
            ← workboard
          </Link>
        </div>
      </div>
    </main>
  );
}
