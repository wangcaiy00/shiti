CREATE TABLE IF NOT EXISTS mistakes (
  owner TEXT NOT NULL,
  id TEXT NOT NULL,
  source_id TEXT NOT NULL,
  source_name TEXT NOT NULL,
  subject TEXT NOT NULL,
  page_no INTEGER NOT NULL,
  prompt TEXT NOT NULL,
  picture TEXT NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  archived_at INTEGER,
  PRIMARY KEY(owner, id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS mistakes_by_owner_time ON mistakes(owner, created_at DESC, id DESC);
