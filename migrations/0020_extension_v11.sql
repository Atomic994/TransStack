ALTER TABLE vocabulary ADD COLUMN translation TEXT NOT NULL DEFAULT '';
ALTER TABLE vocabulary ADD COLUMN tags TEXT NOT NULL DEFAULT '[]';
ALTER TABLE vocabulary ADD COLUMN source_site TEXT NOT NULL DEFAULT '';
ALTER TABLE vocabulary ADD COLUMN source_url TEXT NOT NULL DEFAULT '';
ALTER TABLE vocabulary ADD COLUMN origin TEXT NOT NULL DEFAULT 'web';
ALTER TABLE vocabulary ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
ALTER TABLE vocabulary ADD COLUMN deleted_at INTEGER;

CREATE INDEX vocabulary_user_sync ON vocabulary(user_id, updated_at, id);

CREATE TABLE vocabulary_sync_mutations (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL,
  vocabulary_id TEXT NOT NULL,
  action TEXT NOT NULL,
  revision INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, idempotency_key)
);
CREATE INDEX vocabulary_sync_mutations_user ON vocabulary_sync_mutations(user_id, created_at);
