CREATE TABLE IF NOT EXISTS notices (
  hash TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  reporter_hash TEXT NOT NULL,    -- 최초 등록자 익명 IP 해시
  created_at INTEGER NOT NULL     -- Unix seconds
);

CREATE TABLE IF NOT EXISTS votes (
  hash TEXT NOT NULL,
  voter_hash TEXT NOT NULL,       -- SHA-256(salt:ip) 익명 해시 (24시간 후 자동 삭제)
  created_at INTEGER NOT NULL,    -- Unix seconds
  PRIMARY KEY (hash, voter_hash)
);

CREATE TABLE IF NOT EXISTS translation_locks (
  hash TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL     -- Unix seconds
);

CREATE TABLE IF NOT EXISTS daily_usage (
  day TEXT PRIMARY KEY,           -- UTC YYYY-MM-DD
  count INTEGER NOT NULL          -- 실제 번역 완료 건수
);

CREATE INDEX IF NOT EXISTS idx_notices_created_at ON notices(created_at);
CREATE INDEX IF NOT EXISTS idx_votes_voter_hash ON votes(voter_hash);
CREATE INDEX IF NOT EXISTS idx_votes_created_at ON votes(created_at);
