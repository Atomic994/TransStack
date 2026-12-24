CREATE TABLE sync_grants (
  device TEXT PRIMARY KEY REFERENCES extension_devices(id) ON DELETE CASCADE,
  last_sync INTEGER
);
CREATE TABLE sync_index (
  revision INTEGER PRIMARY KEY AUTOINCREMENT,
  owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, record TEXT NOT NULL, deleted INTEGER NOT NULL,
  UNIQUE(owner,kind,record)
);
CREATE INDEX sync_cursor ON sync_index(owner,revision);
CREATE TABLE sync_receipts (
  owner TEXT REFERENCES users(id) ON DELETE CASCADE,
  mutation TEXT, revision INTEGER NOT NULL, PRIMARY KEY(owner,mutation)
);
INSERT INTO sync_index(owner,kind,record,deleted) SELECT user_id,'action',id,0 FROM actions;
CREATE TRIGGER sync_actions_INSERT AFTER INSERT ON actions
WHEN EXISTS (SELECT 1 FROM users WHERE id=NEW.user_id)
BEGIN
  DELETE FROM sync_index WHERE owner=NEW.user_id AND kind='action' AND record=NEW.id;
  INSERT INTO sync_index(owner,kind,record,deleted) VALUES(NEW.user_id,'action',NEW.id,0);
END;
CREATE TRIGGER sync_actions_UPDATE AFTER UPDATE ON actions
WHEN EXISTS (SELECT 1 FROM users WHERE id=NEW.user_id)
BEGIN
  DELETE FROM sync_index WHERE owner=NEW.user_id AND kind='action' AND record=NEW.id;
  INSERT INTO sync_index(owner,kind,record,deleted) VALUES(NEW.user_id,'action',NEW.id,0);
END;
CREATE TRIGGER sync_actions_DELETE AFTER DELETE ON actions
WHEN EXISTS (SELECT 1 FROM users WHERE id=OLD.user_id)
BEGIN
  DELETE FROM sync_index WHERE owner=OLD.user_id AND kind='action' AND record=OLD.id;
  INSERT INTO sync_index(owner,kind,record,deleted) VALUES(OLD.user_id,'action',OLD.id,1);
END;
INSERT INTO sync_index(owner,kind,record,deleted) SELECT user_id,'term',id,0 FROM glossary;
CREATE TRIGGER sync_glossary_INSERT AFTER INSERT ON glossary
WHEN EXISTS (SELECT 1 FROM users WHERE id=NEW.user_id)
BEGIN
  DELETE FROM sync_index WHERE owner=NEW.user_id AND kind='term' AND record=NEW.id;
  INSERT INTO sync_index(owner,kind,record,deleted) VALUES(NEW.user_id,'term',NEW.id,0);
END;
CREATE TRIGGER sync_glossary_UPDATE AFTER UPDATE ON glossary
WHEN EXISTS (SELECT 1 FROM users WHERE id=NEW.user_id)
BEGIN
  DELETE FROM sync_index WHERE owner=NEW.user_id AND kind='term' AND record=NEW.id;
  INSERT INTO sync_index(owner,kind,record,deleted) VALUES(NEW.user_id,'term',NEW.id,0);
END;
CREATE TRIGGER sync_glossary_DELETE AFTER DELETE ON glossary
WHEN EXISTS (SELECT 1 FROM users WHERE id=OLD.user_id)
BEGIN
  DELETE FROM sync_index WHERE owner=OLD.user_id AND kind='term' AND record=OLD.id;
  INSERT INTO sync_index(owner,kind,record,deleted) VALUES(OLD.user_id,'term',OLD.id,1);
END;

CREATE TABLE extension_bindings (
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  feature TEXT NOT NULL, payload TEXT NOT NULL,
  PRIMARY KEY(user_id,feature)
);
INSERT INTO sync_index(owner,kind,record,deleted)
  SELECT user_id,'language','language',0 FROM preferences
  WHERE json_extract(value,'$.targetLanguage') IS NOT NULL;
CREATE TRIGGER sync_preferences_INSERT AFTER INSERT ON preferences
WHEN json_extract(NEW.value,'$.targetLanguage') IS NOT NULL
BEGIN
  DELETE FROM sync_index WHERE owner=NEW.user_id AND kind='language' AND record='language';
  INSERT INTO sync_index(owner,kind,record,deleted) VALUES(NEW.user_id,'language','language',0);
END;
CREATE TRIGGER sync_preferences_UPDATE AFTER UPDATE ON preferences
WHEN json_extract(NEW.value,'$.targetLanguage') IS NOT NULL AND (json_extract(NEW.value,'$.sourceLanguage') IS NOT json_extract(OLD.value,'$.sourceLanguage') OR json_extract(NEW.value,'$.targetLanguage') IS NOT json_extract(OLD.value,'$.targetLanguage'))
BEGIN
  DELETE FROM sync_index WHERE owner=NEW.user_id AND kind='language' AND record='language';
  INSERT INTO sync_index(owner,kind,record,deleted) VALUES(NEW.user_id,'language','language',0);
END;
CREATE TRIGGER sync_extension_bindings_INSERT AFTER INSERT ON extension_bindings

BEGIN
  DELETE FROM sync_index WHERE owner=NEW.user_id AND kind='binding' AND record=NEW.feature;
  INSERT INTO sync_index(owner,kind,record,deleted) VALUES(NEW.user_id,'binding',NEW.feature,0);
END;
CREATE TRIGGER sync_extension_bindings_UPDATE AFTER UPDATE ON extension_bindings

BEGIN
  DELETE FROM sync_index WHERE owner=NEW.user_id AND kind='binding' AND record=NEW.feature;
  INSERT INTO sync_index(owner,kind,record,deleted) VALUES(NEW.user_id,'binding',NEW.feature,0);
END;

CREATE TABLE extension_provider_descriptions (
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE, id TEXT NOT NULL,
  payload TEXT NOT NULL, PRIMARY KEY(user_id,id)
);
CREATE TRIGGER sync_description_INSERT AFTER INSERT ON extension_provider_descriptions
WHEN EXISTS (SELECT 1 FROM users WHERE id=NEW.user_id)
BEGIN
  DELETE FROM sync_index WHERE owner=NEW.user_id AND kind='provider' AND record=NEW.id;
  INSERT INTO sync_index(owner,kind,record,deleted) VALUES(NEW.user_id,'provider',NEW.id,0);
END;
CREATE TRIGGER sync_description_UPDATE AFTER UPDATE ON extension_provider_descriptions
WHEN EXISTS (SELECT 1 FROM users WHERE id=NEW.user_id)
BEGIN
  DELETE FROM sync_index WHERE owner=NEW.user_id AND kind='provider' AND record=NEW.id;
  INSERT INTO sync_index(owner,kind,record,deleted) VALUES(NEW.user_id,'provider',NEW.id,0);
END;
CREATE TRIGGER sync_description_DELETE AFTER DELETE ON extension_provider_descriptions
WHEN EXISTS (SELECT 1 FROM users WHERE id=OLD.user_id)
BEGIN
  DELETE FROM sync_index WHERE owner=OLD.user_id AND kind='provider' AND record=OLD.id;
  INSERT INTO sync_index(owner,kind,record,deleted) VALUES(OLD.user_id,'provider',OLD.id,1);
END;
