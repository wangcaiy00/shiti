CREATE TABLE IF NOT EXISTS scans(
 owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 digest TEXT NOT NULL, source TEXT NOT NULL, name TEXT NOT NULL, page INTEGER NOT NULL,
 image BLOB NOT NULL, result TEXT NOT NULL, created INTEGER NOT NULL,
 PRIMARY KEY(owner,digest)
);
CREATE TABLE IF NOT EXISTS annotations(
 owner TEXT NOT NULL, id TEXT NOT NULL, fingerprint TEXT NOT NULL,
 digest TEXT NOT NULL, detail TEXT NOT NULL,
 PRIMARY KEY(owner,id), UNIQUE(owner,fingerprint),
 FOREIGN KEY(owner,id) REFERENCES mistakes(owner,id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS practice_log(
 owner TEXT NOT NULL, id TEXT NOT NULL, time INTEGER NOT NULL, action TEXT NOT NULL,
 note TEXT NOT NULL DEFAULT '',
 FOREIGN KEY(owner,id) REFERENCES mistakes(owner,id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS practice_owner ON practice_log(owner,id,time);
CREATE TRIGGER IF NOT EXISTS record_mastery AFTER UPDATE OF archived_at ON mistakes
WHEN OLD.archived_at IS NOT NEW.archived_at
BEGIN
 INSERT INTO practice_log(owner,id,time,action) VALUES(NEW.owner,NEW.id,NEW.updated_at,CASE WHEN NEW.archived_at IS NULL THEN '恢复复习' ELSE '掌握归档' END);
END;
CREATE TRIGGER IF NOT EXISTS record_edit AFTER UPDATE OF prompt ON mistakes
WHEN OLD.prompt<>NEW.prompt
BEGIN
 INSERT INTO practice_log(owner,id,time,action,note) VALUES(NEW.owner,NEW.id,NEW.updated_at,'校对前',OLD.prompt);
END;
