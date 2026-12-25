CREATE TABLE IF NOT EXISTS originals(
 owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 digest TEXT NOT NULL, ext TEXT NOT NULL, content BLOB NOT NULL, PRIMARY KEY(owner,digest)
);
CREATE TABLE IF NOT EXISTS scan_files(
 owner TEXT NOT NULL, digest TEXT NOT NULL, original TEXT NOT NULL,
 PRIMARY KEY(owner,digest,original),
 FOREIGN KEY(owner,digest) REFERENCES scans(owner,digest) ON DELETE CASCADE,
 FOREIGN KEY(owner,original) REFERENCES originals(owner,digest) ON DELETE CASCADE
);
