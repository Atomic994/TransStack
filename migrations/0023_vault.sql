CREATE TABLE vault_grants (
  device TEXT PRIMARY KEY REFERENCES extension_devices(id) ON DELETE CASCADE,
  last_sync INTEGER
);
CREATE TABLE account_vaults (
  owner TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  envelope TEXT,
  updated_at INTEGER NOT NULL
);

CREATE TABLE vault_history (
  owner TEXT NOT NULL REFERENCES account_vaults(owner) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  envelope TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(owner,revision)
);
CREATE TRIGGER vault_archive AFTER UPDATE ON account_vaults
WHEN OLD.envelope IS NOT NULL AND NEW.envelope IS NOT NULL
BEGIN
  INSERT INTO vault_history VALUES(OLD.owner,OLD.revision,OLD.envelope,OLD.updated_at);
  DELETE FROM vault_history WHERE owner=NEW.owner AND revision<NEW.revision-10;
END;
CREATE TRIGGER vault_erase AFTER UPDATE ON account_vaults WHEN NEW.envelope IS NULL
BEGIN
  DELETE FROM vault_history WHERE owner=NEW.owner;
END;

CREATE TABLE vault_requests (
  device TEXT PRIMARY KEY REFERENCES extension_devices(id) ON DELETE CASCADE,
  proof TEXT NOT NULL UNIQUE,
  expires_at INTEGER NOT NULL
);
CREATE TRIGGER vault_request_consumed AFTER INSERT ON vault_grants
BEGIN
  DELETE FROM vault_requests WHERE device=NEW.device;
END;
