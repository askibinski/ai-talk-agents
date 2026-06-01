CREATE TABLE IF NOT EXISTS submissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  url TEXT NOT NULL,
  hostname TEXT NOT NULL,
  ts TEXT NOT NULL,
  source_ip TEXT,
  inbox_written INTEGER DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_submissions_hostname_ts ON submissions(hostname, ts);

CREATE TABLE IF NOT EXISTS safety_cache (
  hostname TEXT PRIMARY KEY,
  verdict TEXT NOT NULL,
  ts TEXT NOT NULL
);
