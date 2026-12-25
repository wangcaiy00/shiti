-- A digest can be reused for several papers. Keep page order distinct from
-- the account's immutable image cache, including on cache hits.
CREATE TABLE IF NOT EXISTS scan_pages(
 owner TEXT NOT NULL, source TEXT NOT NULL, page INTEGER NOT NULL,
 mode TEXT NOT NULL, digest TEXT NOT NULL,
 PRIMARY KEY(owner,source,page,mode),
 FOREIGN KEY(owner,digest) REFERENCES scans(owner,digest) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS scan_pairs(
 owner TEXT NOT NULL, first TEXT NOT NULL, second TEXT NOT NULL, mode TEXT NOT NULL,
 revision TEXT NOT NULL, result TEXT NOT NULL,
 PRIMARY KEY(owner,first,second,mode),
 FOREIGN KEY(owner,first) REFERENCES scans(owner,digest) ON DELETE CASCADE,
 FOREIGN KEY(owner,second) REFERENCES scans(owner,digest) ON DELETE CASCADE
);
