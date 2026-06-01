import { NextResponse } from "next/server";
import { promises as fs } from "node:fs";
import path from "node:path";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const STATE_DIR = path.resolve(process.cwd(), "..", "state");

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

const EMPTY_PAGE: PageState = {
  iteration: 0,
  name: "Frankenstartup",
  tagline: "Wachten op het publiek…",
  pitch: "",
  audience: "",
  product_lines: [],
  notable_features: [],
  updated_at: null,
};

async function readJSON<T>(p: string, fallback: T): Promise<T> {
  try {
    const buf = await fs.readFile(p, "utf8");
    return JSON.parse(buf) as T;
  } catch {
    return fallback;
  }
}

async function readText(p: string): Promise<string | null> {
  try {
    return await fs.readFile(p, "utf8");
  } catch {
    return null;
  }
}

async function listDir(p: string): Promise<string[]> {
  try {
    return await fs.readdir(p);
  } catch {
    return [];
  }
}

function parseJsonl(s: string) {
  return s
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      try {
        return JSON.parse(l) as { agent: string; ts: string; line: string };
      } catch {
        return null;
      }
    })
    .filter(Boolean) as { agent: string; ts: string; line: string }[];
}

function parseFrontmatter(md: string): { fm: Record<string, string>; body: string } {
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(md);
  if (!m) return { fm: {}, body: md };
  const fm: Record<string, string> = {};
  for (const line of m[1].split("\n")) {
    const i = line.indexOf(":");
    if (i > 0) {
      const k = line.slice(0, i).trim();
      const v = line
        .slice(i + 1)
        .trim()
        .replace(/^"|"$/g, "");
      fm[k] = v;
    }
  }
  return { fm, body: m[2].trim() };
}

async function loadIterationSnapshot(n: number): Promise<PageState | null> {
  const snap = await readJSON<PageState | null>(
    path.join(STATE_DIR, "snapshots", `page-state-iter-${n}.json`),
    null
  );
  if (snap) return snap;
  // Fallback: derive snapshot from iterations/{n}.md so we can render before
  // Builder (plan 04) is wired up. When Builder lands it will write JSON
  // snapshots directly and this branch becomes dead code.
  return deriveFromIteration(n);
}

async function deriveFromIteration(n: number): Promise<PageState | null> {
  const md = await readText(path.join(STATE_DIR, "iterations", `${n}.md`));
  if (!md) return null;
  const { fm, body } = parseFrontmatter(md);
  // Pull bulleted lists out of the body by header.
  const sectionMatch = (header: string) => {
    const re = new RegExp(`##\\s+${header}\\s*\\n([\\s\\S]*?)(?=\\n##\\s+|$)`, "i");
    return re.exec(body)?.[1] ?? "";
  };
  const bulletsOf = (s: string) =>
    s
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.startsWith("-") || l.startsWith("*"))
      .map((l) => l.replace(/^[-*]\s*/, "").trim())
      .filter(Boolean);
  const pitch = sectionMatch("Pitch").trim().split("\n").join(" ");
  return {
    iteration: Number(fm.iteration) || n,
    name: fm.name ?? "Frankenstartup",
    tagline: fm.tagline ?? "",
    pitch,
    audience: fm.audience ?? "",
    product_lines: bulletsOf(sectionMatch("Productlijnen")),
    notable_features: bulletsOf(sectionMatch("Bijzonderheden")),
    updated_at: fm.created_at ?? null,
  };
}

type CriticUtterance = {
  ts: string;
  kind: "intro" | "scout" | "architect" | "iteration";
  text: string;
  iteration?: number;
  subject?: string;
};

// Some critic .md files arrive with the LLM-generated frontmatter still
// glued to the body — when the agent wrapper captured the first 200 bytes
// and collapsed newlines, the JSONL ended up with strings like
// "---agent: waldorfiteration: 7ts: ...---Tja, ...". Strip a leading
// ---…--- block so the user sees the actual line. Safe for entries that
// don't start with "---" — they pass through unchanged.
function stripInlineFrontmatter(s: string): string {
  if (!s.startsWith("---")) return s;
  const close = s.indexOf("---", 3);
  if (close < 0) return s;
  return s.slice(close + 3).trim();
}

async function loadCriticTimeline(
  who: "statler" | "waldorf"
): Promise<CriticUtterance[]> {
  // Two sources, merged by ts:
  //  1) {who}-quips.jsonl: every utterance the live agent ever emitted
  //     (intros, scout/architect canned lines, mirrored iteration responses).
  //  2) critics/{n}-{who}.md: per-iteration LLM responses. If a .md exists
  //     without a matching JSONL entry, we synthesise an iteration entry from
  //     the file so nothing is dropped from the timeline.
  const items: CriticUtterance[] = [];
  const seenIterations = new Set<number>();

  const jsonlPath = path.join(STATE_DIR, "critics", `${who}-quips.jsonl`);
  const jsonlRaw = (await readText(jsonlPath)) ?? "";
  for (const line of jsonlRaw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const o = JSON.parse(trimmed) as {
        ts?: string;
        kind?: string;
        subject?: string;
        text?: string;
      };
      if (!o.ts || !o.kind || !o.text) continue;
      const kind = o.kind as CriticUtterance["kind"];
      const entry: CriticUtterance = { ts: o.ts, kind, text: stripInlineFrontmatter(o.text) };
      if (o.subject) entry.subject = o.subject;
      if (kind === "iteration") {
        const n = Number(o.subject);
        if (Number.isFinite(n)) {
          entry.iteration = n;
          seenIterations.add(n);
        }
      }
      items.push(entry);
    } catch {
      /* skip malformed line */
    }
  }

  const criticFiles = await listDir(path.join(STATE_DIR, "critics"));
  for (const f of criticFiles) {
    const m = /^(\d+)-(statler|waldorf)\.md$/.exec(f);
    if (!m || m[2] !== who) continue;
    const n = Number(m[1]);
    if (seenIterations.has(n)) continue;
    const fpath = path.join(STATE_DIR, "critics", f);
    const raw = await readText(fpath);
    if (!raw) continue;
    const { fm, body } = parseFrontmatter(raw);
    // Some critic .md files (the iteration-0 seed placeholders, early test
    // data) have no frontmatter. Use mtime as a sensible fallback so the
    // overall timeline stays chronological instead of bunching nameless
    // entries at the start of time.
    let ts = fm.ts;
    if (!ts) {
      try {
        const stat = await fs.stat(fpath);
        ts = stat.mtime.toISOString();
      } catch {
        ts = "1970-01-01T00:00:00Z";
      }
    }
    items.push({
      ts,
      kind: "iteration",
      text: body.trim().split("\n")[0]?.trim() || "…",
      iteration: n,
    });
  }

  items.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
  return items;
}

type AgentSnapshot = {
  state: "idle" | "busy";
  subject: string | null;
  last_line: string | null;
};

const IDLE: AgentSnapshot = { state: "idle", subject: null, last_line: null };

function classifyScout(lines: { line: string }[]): AgentSnapshot {
  const latest = lines[lines.length - 1];
  if (!latest) return IDLE;
  const m = /op pad naar\s+(\S+)/.exec(latest.line);
  if (m) {
    const subject = m[1].replace(/[\s…]+$/, "");
    return { state: "busy", subject, last_line: latest.line };
  }
  return { state: "idle", subject: null, last_line: latest.line };
}

function classifyArchitect(lines: { line: string }[]): AgentSnapshot {
  const latest = lines[lines.length - 1];
  if (!latest) return IDLE;
  if (/aan het samenvoegen/i.test(latest.line)) {
    // Prefer the hostname list after the em-dash:
    //   "Architect: aan het samenvoegen (iteratie 5) — jafix.com erbij …"
    const dash = /—\s*([^…]+?)\s*(?:erbij|toevoegen)/i.exec(latest.line);
    if (dash) return { state: "busy", subject: dash[1].trim(), last_line: latest.line };
    const m = /iteratie\s+(\d+)/i.exec(latest.line);
    return {
      state: "busy",
      subject: m ? `iteratie ${m[1]}` : null,
      last_line: latest.line,
    };
  }
  return { state: "idle", subject: null, last_line: latest.line };
}

function classifyBuilder(lines: { line: string }[]): AgentSnapshot {
  const latest = lines[lines.length - 1];
  if (!latest) return IDLE;
  // Builder wrapper emits "Builder: pakt iteratie N op …" before the claude
  // call and a "is klaar (iter N)" / "viel uit z'n handen" terminator after.
  const m = /pakt iteratie\s+(\d+)\s+op/i.exec(latest.line);
  if (m) return { state: "busy", subject: `iter ${m[1]}`, last_line: latest.line };
  return { state: "idle", subject: null, last_line: latest.line };
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const iterParam = searchParams.get("iter");

  const live = await readJSON<PageState>(
    path.join(STATE_DIR, "page-state.json"),
    EMPTY_PAGE
  );

  const iterationFiles = (await listDir(path.join(STATE_DIR, "iterations")))
    .filter((f) => /^\d+\.md$/.test(f))
    .map((f) => Number(f.replace(".md", "")))
    .sort((a, b) => a - b);
  const iterationCount = iterationFiles.length ? iterationFiles[iterationFiles.length - 1] : 0;

  const iterationsList: Array<{ n: number; name: string; state: "done" | "active" }> = [];
  for (const n of iterationFiles) {
    if (n === 0) continue;
    const md = await readText(path.join(STATE_DIR, "iterations", `${n}.md`));
    if (!md) continue;
    const { fm } = parseFrontmatter(md);
    iterationsList.push({ n, name: fm.name || `Iteratie ${n}`, state: "done" });
  }
  iterationsList.reverse();

  const inbox = (await listDir(path.join(STATE_DIR, "inbox"))).filter((f) =>
    f.endsWith(".url")
  );
  const extractionsDir = await listDir(path.join(STATE_DIR, "extractions"));
  const extractedIds = new Set(
    extractionsDir
      .filter((f) => /^\d+\.md$/.test(f))
      .map((f) => f.replace(".md", ""))
  );
  const unprocessed = inbox.filter((f) => !extractedIds.has(f.replace(".url", "")));
  const queueDepth = inbox.length;
  const unprocessedCount = unprocessed.length;

  // Read frontmatter for every extracted id so we can flag rejects with a red
  // × instead of the normal green check. Prefix-match on `rejected_*` so all
  // reject kinds (nsfw / duplicate / future) render the same. Cheap —
  // extractions are tiny.
  const rejectedIds = new Set<string>();
  for (const f of extractionsDir) {
    if (!/^\d+\.md$/.test(f)) continue;
    const md = await readText(path.join(STATE_DIR, "extractions", f));
    if (!md) continue;
    const { fm } = parseFrontmatter(md);
    if (String(fm.status ?? "").startsWith("rejected_")) rejectedIds.add(f.replace(".md", ""));
  }

  const statusRaw = (await readText(path.join(STATE_DIR, "status.jsonl"))) ?? "";
  const status = parseJsonl(statusRaw);
  const scout_status = status.filter((s) => s.agent === "scout");
  const architect_status = status.filter((s) => s.agent === "architect");
  const builder_status = status.filter((s) => s.agent === "builder");
  const scoutAgentNow = classifyScout(scout_status);

  const recentUrls: Array<{ url: string; id: number; state: "done" | "active" | "pending" | "rejected" }> = [];
  const ordered = inbox
    .map((f) => ({ f, id: Number(f.replace(".url", "")) }))
    .filter((x) => Number.isFinite(x.id))
    .sort((a, b) => b.id - a.id)
    .slice(0, 6);
  for (const { f, id } of ordered) {
    const u = ((await readText(path.join(STATE_DIR, "inbox", f))) ?? "").trim();
    if (!u) continue;
    const isExtracted = extractedIds.has(String(id));
    const isRejected = rejectedIds.has(String(id));
    let state: "done" | "active" | "pending" | "rejected";
    if (isRejected) {
      state = "rejected";
    } else if (isExtracted) {
      state = "done";
    } else if (scoutAgentNow.state === "busy" && scoutAgentNow.subject === u) {
      state = "active";
    } else {
      state = "pending";
    }
    recentUrls.push({ url: u, id, state });
  }

  let page: PageState = live;
  if (iterParam !== null) {
    const n = Number(iterParam);
    if (Number.isFinite(n)) {
      const snap = await loadIterationSnapshot(n);
      if (snap) page = snap;
    }
  } else if (live.iteration === 0 && iterationCount > 0) {
    // Live page-state.json hasn't been updated by Builder yet — derive the
    // current view from the latest iteration markdown so the dashboard isn't
    // stuck on the seed.
    const derived = await deriveFromIteration(iterationCount);
    if (derived) page = derived;
  }

  const statlerTimeline = await loadCriticTimeline("statler");
  const waldorfTimeline = await loadCriticTimeline("waldorf");

  const vaultUrl =
    (await readText(path.join(STATE_DIR, "vault-url.txt")))?.trim() || null;

  let audioUrl: string | null = null;
  try {
    await fs.stat(path.join(STATE_DIR, "finale-pitch.mp3"));
    audioUrl = "/api/finale-audio";
  } catch {
    // mp3 niet aanwezig — laat audioUrl null
  }

  const finalePitch =
    (await readText(path.join(STATE_DIR, "finale-pitch.txt")))?.trim() || null;

  const architectAgentNow = classifyArchitect(architect_status);
  if (architectAgentNow.state === "busy") {
    iterationsList.unshift({
      n: iterationCount + 1,
      name: architectAgentNow.subject ?? "—",
      state: "active",
    });
  }
  const builderAgentNow = classifyBuilder(builder_status);

  return NextResponse.json({
    page,
    iteration_count: iterationCount,
    iterations: iterationsList,
    queue_depth: queueDepth,
    unprocessed_count: unprocessedCount,
    recent_urls: recentUrls,
    scout_status,
    architect_status,
    builder_status,
    scout_agent: scoutAgentNow,
    architect_agent: architectAgentNow,
    builder_agent: builderAgentNow,
    statler: { timeline: statlerTimeline },
    waldorf: { timeline: waldorfTimeline },
    finale_ready: iterationCount >= 3,
    vault_url: vaultUrl,
    audio_url: audioUrl,
    finale_pitch: finalePitch,
  });
}
