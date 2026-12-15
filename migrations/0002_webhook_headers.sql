-- Keys that encrypt the webhooks' secrets. The Worker makes the first one when it needs it,
-- and a person can rotate it from the dashboard.
CREATE TABLE encryption_keys (
  id          TEXT PRIMARY KEY,           -- key_...
  key         TEXT NOT NULL,              -- 32 random bytes, base64
  created_by  TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);

-- JSON: [{"name", "value", "secret"}]. The value of a secret header is encrypted.
ALTER TABLE webhooks ADD COLUMN headers TEXT NOT NULL DEFAULT '[]';
-- A JSON body with {{placeholders}} (src/worker/template.ts). NULL: the whole event as JSON.
ALTER TABLE webhooks ADD COLUMN body_template TEXT;
-- From here on, webhooks.secret (the signing secret) is encrypted too.
