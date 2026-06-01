import { NextResponse } from "next/server";
import { promises as fs } from "node:fs";
import path from "node:path";

const STATE_DIR = path.resolve(process.cwd(), "..", "state");

export async function POST() {
  const flag = path.join(STATE_DIR, "finale.flag");
  const tmp = `${flag}.tmp`;
  const ts = new Date().toISOString();
  try {
    await fs.mkdir(STATE_DIR, { recursive: true });
    // Atomic: write tmp then rename, so the Finale agent's watcher never sees
    // a half-written flag. The rename surfaces as a moved_to event.
    await fs.writeFile(tmp, ts + "\n", "utf8");
    await fs.rename(tmp, flag);
  } catch {
    return NextResponse.json(
      { ok: false, error: "kon finale niet starten" },
      { status: 500 },
    );
  }
  return NextResponse.json({ ok: true, triggered_at: ts });
}
