import { promises as fs } from "node:fs";
import path from "node:path";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const STATE_DIR = path.resolve(process.cwd(), "..", "state");
const MP3_PATH = path.join(STATE_DIR, "finale-pitch.mp3");

export async function GET() {
  try {
    const buf = await fs.readFile(MP3_PATH);
    // Cast Node Buffer to Uint8Array — Response accepts it as a BodyInit and
    // satisfies TypeScript without a structuredClone-style copy.
    return new Response(new Uint8Array(buf), {
      headers: {
        "Content-Type": "audio/mpeg",
        // no-store: reset-all.sh wipes the mp3; browser must refetch on next play.
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return new Response("not found", { status: 404 });
  }
}
