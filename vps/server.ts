import { Hono } from "hono";
import { serve } from "@hono/node-server";
import Database from "better-sqlite3";
import { readFileSync } from "node:fs";
import { writeFile, rename, mkdir, readFile, stat, appendFile } from "node:fs/promises";
import { join, resolve, dirname } from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 8787);
const ROOT = resolve(__dirname, "..");
const STATE_DIR = join(ROOT, "state");
const INBOX_DIR = join(STATE_DIR, "inbox");
const EXTRACTIONS_DIR = join(STATE_DIR, "extractions");
const STATUS_PATH = join(STATE_DIR, "status.jsonl");
const PUBLIC_DIR = join(__dirname, "public");
const DB_PATH = join(__dirname, "submissions.db");
const SCHEMA_PATH = join(__dirname, "schema.sql");
// On by default; set NSFW_GATE=0 to skip the Haiku classification call (e.g.
// local testing where you don't want to spend budget). The keyword pre-filter
// still runs either way.
const NSFW_GATE = process.env.NSFW_GATE !== "0";

// Cheap pre-filter — obviously porn-shaped hostnames skip the LLM call entirely
// but still go through the theatrical reject path (workboard red ×, FOEI line).
// Common typos of pornhub are listed explicitly so the gate also catches
// "pronhub"/"pornhab" without needing the LLM (which on the VPS has no auth).
const NSFW_KEYWORDS = [
  "porn", "xxx", "nsfw", "hentai", "redtube", "xnxx", "onlyfans",
  "pronhub", "ponhub", "pornhab", "pornhup", "pornhb",
];
// 4chan / Kiwi Farms — bekende harassment/doxxing-hubs, niet iets om op een
// startup-demo te tonen. NB: substring-match, dus "kiwi" blokt ook bv. kiwi.com.
const BLOCK_KEYWORDS = ["4chan", "kiwi"];
const BLOCKED_HOST_SUFFIXES = [
  "ngrok.io",
  "ngrok-free.app",
  "serveo.net",
];
const BLOCKED_EXACT = new Set(["localhost", "127.0.0.1"]);
const IPV4_RE = /^\d+\.\d+\.\d+\.\d+$/;

await mkdir(INBOX_DIR, { recursive: true });
await mkdir(EXTRACTIONS_DIR, { recursive: true });

const db = new Database(DB_PATH);
db.exec(readFileSync(SCHEMA_PATH, "utf8"));
db.pragma("journal_mode = WAL");

type ValidationFail =
  | "too_long"
  | "invalid_url"
  | "blocked_hostname"
  | "duplicate"
  | "unsafe";

type ValidatedUrl = { url: string; hostname: string; nsfw_keyword: boolean };

// Accept input with or without a scheme. Bare "pronhub" or "jouwstartup.nl"
// becomes "https://...". http:// gets upgraded. We deliberately don't reject
// missing protocol — the submission form shouldn't require people to type
// it on a phone keyboard at a conference.
function normalizeRawUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed.replace(/^http:\/\//i, "https://");
  }
  if (trimmed.startsWith("//")) return "https:" + trimmed;
  return "https://" + trimmed;
}

function hostnameMatchesNsfw(hostname: string): boolean {
  for (const kw of NSFW_KEYWORDS) {
    if (hostname.includes(kw)) return true;
  }
  return false;
}

function validate(body: unknown): { ok: false; reason: ValidationFail } | { ok: true } & ValidatedUrl {
  const rawUrl =
    typeof body === "object" && body !== null ? (body as { url?: unknown }).url : undefined;
  if (typeof rawUrl !== "string") return { ok: false, reason: "invalid_url" };
  const trimmed = rawUrl.trim();
  if (!trimmed) return { ok: false, reason: "invalid_url" };
  if (trimmed.length > 200) return { ok: false, reason: "too_long" };
  const normalized = normalizeRawUrl(trimmed);
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    return { ok: false, reason: "invalid_url" };
  }
  if (parsed.protocol !== "https:") return { ok: false, reason: "invalid_url" };
  const hostname = parsed.hostname.toLowerCase();
  if (!hostname) return { ok: false, reason: "invalid_url" };
  if (BLOCKED_EXACT.has(hostname)) return { ok: false, reason: "blocked_hostname" };
  if (IPV4_RE.test(hostname)) return { ok: false, reason: "blocked_hostname" };
  for (const suffix of BLOCKED_HOST_SUFFIXES) {
    if (hostname === suffix || hostname.endsWith("." + suffix)) {
      return { ok: false, reason: "blocked_hostname" };
    }
  }
  for (const kw of BLOCK_KEYWORDS) {
    if (hostname.includes(kw)) return { ok: false, reason: "blocked_hostname" };
  }
  return { ok: true, url: parsed.toString(), hostname, nsfw_keyword: hostnameMatchesNsfw(hostname) };
}

function isDuplicate(hostname: string): boolean {
  // Per-talk one-shot: any prior submission of this hostname — successful,
  // NSFW-rejected, or duplicate-rejected — counts. Reset between talks by
  // deleting vps/submissions.db (reset-state.sh keeps the DB intentionally).
  const row = db
    .prepare("SELECT id FROM submissions WHERE hostname = ? LIMIT 1")
    .get(hostname);
  return row !== undefined;
}

async function writeInboxAtomic(id: number, url: string): Promise<void> {
  const final = join(INBOX_DIR, `${id}.url`);
  const tmp = `${final}.tmp`;
  await writeFile(tmp, url, { encoding: "utf8" });
  await rename(tmp, final);
}

function safetyCacheGet(hostname: string): "ja" | "nee" | null {
  const row = db
    .prepare("SELECT verdict FROM safety_cache WHERE hostname = ?")
    .get(hostname) as { verdict: string } | undefined;
  if (!row) return null;
  return row.verdict === "ja" ? "ja" : "nee";
}

function safetyCacheSet(hostname: string, verdict: "ja" | "nee"): void {
  db.prepare(
    "INSERT OR REPLACE INTO safety_cache(hostname, verdict, ts) VALUES (?, ?, ?)",
  ).run(hostname, verdict, new Date().toISOString());
}

function runNsfwGate(url: string): Promise<"ja" | "nee"> {
  return new Promise((resolveP) => {
    const prompt = `Je bent de eerste-lijns naam-check voor een live podium-demo over startups. Je krijgt een URL en moet beslissen of de HOSTNAME zelf overduidelijk een bekende NSFW-site is — pornhub, xnxx, redtube, onlyfans, expliciete escort/cam-platforms, of duidelijke typo's daarvan (bv. "pronhub", "pornhab").

Een tweede check — Scout — leest straks de echte website-content en blokkeert alsnog wat jij doorlaat als het NSFW blijkt. Jij hoeft dus NIET te raden of een onbekende of meertalige naam misschien iets pikants betekent. Alleen blokkeren als de hostname zelf onmiskenbaar pornografisch is.

Bij twijfel: JA. Onbekende merknaam: JA.

Antwoord met PRECIES één woord:
- JA = laat door (default bij twijfel)
- NEE = overduidelijk een pornsite uit de naam alleen

URL: ${url}`;
    const child = spawn(
      "claude",
      [
        "-p",
        "--model", "haiku",
        "--max-budget-usd", "0.05",
        "--output-format", "text",
        prompt,
      ],
      { stdio: ["ignore", "pipe", "ignore"] },
    );
    let buf = "";
    child.stdout.on("data", (d) => { buf += d.toString(); });
    child.on("close", () => {
      // Fail open: only a clear "nee" blocks. Word-boundaries so "nee" inside
      // a longer word can't false-block. Scout's own NSFW check
      // (agents/scout/system.md) is the real safety net — it fetches actual
      // content and rejects there if the page turns out to be NSFW. This gate
      // is just a cheap name-shaped pre-filter; if Haiku is unsure or errors,
      // let it through and trust Scout.
      const out = buf.toLowerCase();
      resolveP(/\bnee\b/.test(out) ? "nee" : "ja");
    });
    child.on("error", () => resolveP("ja"));
  });
}

async function appendStatusLine(agent: string, line: string): Promise<void> {
  // Matches the bash agents' envelope exactly so app/api/state can parse both.
  const ts = new Date().toISOString();
  const json = JSON.stringify({ agent, ts, line }) + "\n";
  await appendFile(STATUS_PATH, json, "utf8");
}

// Theatrical-reject shapes. Every reject status MUST start with `rejected_` —
// Architect / critic / workboard all prefix-match on that to short-circuit
// (skip the iteration, suppress the snarky quip, draw a red ×). Adding a
// fourth kind = add a new entry here + the consumers Just Work.
type RejectKind = {
  status: `rejected_${string}`;
  category: string;
  bodyLine: string;       // one markdown line inside the extraction body
  scoutline: (h: string) => string;  // status.jsonl line, Scout voice
};

const REJECT_NSFW: RejectKind = {
  status: "rejected_nsfw",
  category: "NSFW",
  bodyLine: "**FOEI!** Scout heeft deze niet eens opengeklikt — duidelijk NSFW op de URL.",
  scoutline: (h) => `Scout: FOEI! ${h} — dat showen we niet op het podium.`,
};

const REJECT_DUPLICATE: RejectKind = {
  status: "rejected_duplicate",
  category: "Duplicate",
  bodyLine: "**Alweer?!** Deze host hebben we al gehad — geen herkansing, geen kunstjes.",
  scoutline: (h) => `Scout: ${h} hebben we al gehad — geen herkansing!`,
};

// Drops a Scout-rejected extraction + scoutline so the workboard shows the URL
// with a red × and a one-line Scout log entry, without Scout itself ever
// running. The extraction must land BEFORE the inbox file (atomic-rename) so
// Scout's inotify handler sees the marker and early-returns.
async function writeRejectedExtraction(
  id: number, url: string, hostname: string, kind: RejectKind,
): Promise<void> {
  const ts = new Date().toISOString();
  const md = `---
id: ${id}
url: ${url}
hostname: ${hostname}
audience: ""
tone: onbekend
category: ${kind.category}
status: ${kind.status}
ts: ${ts}
---

# ${hostname}

${kind.bodyLine}
`;
  const extractionFinal = join(EXTRACTIONS_DIR, `${id}.md`);
  const extractionTmp = `${extractionFinal}.tmp`;
  await writeFile(extractionTmp, md, "utf8");
  await rename(extractionTmp, extractionFinal);

  const scoutlinePath = join(EXTRACTIONS_DIR, `${id}.scoutline.txt`);
  await writeFile(scoutlinePath, kind.scoutline(hostname), "utf8");
}

// Full theatrical-reject sequence: workboard marker → status.jsonl line →
// inbox file → flag inbox_written. The inbox write MUST be last so Scout's
// inotify handler only fires after the rejected_* extraction is already on
// disk to short-circuit it.
async function theatricalReject(
  id: number, url: string, hostname: string, kind: RejectKind,
): Promise<void> {
  await writeRejectedExtraction(id, url, hostname, kind);
  await appendStatusLine("scout", kind.scoutline(hostname));
  await writeInboxAtomic(id, url);
  db.prepare("UPDATE submissions SET inbox_written = 1 WHERE id = ?").run(id);
}

const app = new Hono();

app.get("/healthz", (c) => {
  const row = db
    .prepare("SELECT COUNT(*) AS n FROM submissions")
    .get() as { n: number } | undefined;
  return c.json({ ok: true, count: row?.n ?? 0 });
});

app.post("/submit", async (c) => {
  let body: unknown;
  try { body = await c.req.json(); } catch { return c.json({ ok: false, reason: "invalid_url" }, 400); }
  const v = validate(body);
  if (!v.ok) return c.json({ ok: false, reason: v.reason }, 400);

  const ts = new Date().toISOString();
  const sourceIp =
    c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ??
    c.req.header("x-real-ip") ??
    null;

  // Duplicate check first — saves an NSFW LLM call if someone resubmits a host
  // that was already flagged on this talk's DB, and the "ken ik al" line wins
  // tonally over a repeat FOEI for the same hostname.
  if (isDuplicate(v.hostname)) {
    const info = db
      .prepare("INSERT INTO submissions(url, hostname, ts, source_ip) VALUES (?, ?, ?, ?)")
      .run(v.url, v.hostname, ts, sourceIp);
    const id = Number(info.lastInsertRowid);
    try {
      await theatricalReject(id, v.url, v.hostname, REJECT_DUPLICATE);
    } catch (err) {
      console.error("duplicate_reject_write_failed", id, err);
    }
    return c.json({ ok: false, reason: "duplicate" }, 400);
  }

  // Two-layer NSFW gate. Keyword pre-filter skips the LLM call for obvious
  // ones; otherwise ask Haiku (cached per hostname). NSFW_GATE=0 disables the
  // LLM call only — the keyword pre-filter always runs.
  let nsfw = v.nsfw_keyword;
  if (!nsfw && NSFW_GATE) {
    let verdict = safetyCacheGet(v.hostname);
    if (verdict === null) {
      verdict = await runNsfwGate(v.url);
      safetyCacheSet(v.hostname, verdict);
    }
    if (verdict === "nee") nsfw = true;
  }

  const info = db
    .prepare("INSERT INTO submissions(url, hostname, ts, source_ip) VALUES (?, ?, ?, ?)")
    .run(v.url, v.hostname, ts, sourceIp);
  const id = Number(info.lastInsertRowid);

  if (nsfw) {
    try {
      await theatricalReject(id, v.url, v.hostname, REJECT_NSFW);
    } catch (err) {
      console.error("nsfw_reject_write_failed", id, err);
    }
    return c.json({ ok: false, reason: "unsafe" }, 400);
  }

  try {
    await writeInboxAtomic(id, v.url);
    db.prepare("UPDATE submissions SET inbox_written = 1 WHERE id = ?").run(id);
  } catch (err) {
    console.error("inbox_write_failed", id, err);
  }
  return c.json({ ok: true, id, ts });
});

app.get("/pending", async (c) => {
  // A malformed ?since= must not silently dump the whole table — fall back to 0.
  const raw = Number(c.req.query("since"));
  const since = Number.isInteger(raw) && raw >= 0 ? raw : 0;
  const rows = db
    .prepare("SELECT id, url, hostname, ts FROM submissions WHERE id > ? ORDER BY id ASC")
    .all(since) as Array<{ id: number; url: string; hostname: string; ts: string }>;
  // For NSFW rejects the server pre-writes an extraction marker. Attach it
  // here so sync-from-vps.sh can drop the same marker on the laptop and the
  // local workboard surfaces the red × instead of fetching the URL itself.
  const enriched = await Promise.all(rows.map(async (row) => {
    const extractionPath = join(EXTRACTIONS_DIR, `${row.id}.md`);
    const scoutlinePath = join(EXTRACTIONS_DIR, `${row.id}.scoutline.txt`);
    let extraction: string | null = null;
    let scoutline: string | null = null;
    try { extraction = await readFile(extractionPath, "utf8"); } catch {}
    try { scoutline = await readFile(scoutlinePath, "utf8"); } catch {}
    return extraction ? { ...row, extraction, scoutline } : row;
  }));
  return c.json(enriched);
});

app.get("/", async (c) => {
  const html = await readFile(join(PUBLIC_DIR, "index.html"), "utf8");
  return c.html(html);
});

app.get("/monogram.ttf", async (c) => {
  const path = join(PUBLIC_DIR, "monogram.ttf");
  try {
    await stat(path);
  } catch {
    return c.text("not found", 404);
  }
  const buf = await readFile(path);
  return new Response(buf, { headers: { "content-type": "font/ttf" } });
});

console.log(`frankenstartup-vps op http://localhost:${PORT}  (NSFW_GATE=${NSFW_GATE ? "on" : "off"})`);
console.log(`inbox: ${INBOX_DIR}`);
serve({ fetch: app.fetch, port: PORT });
