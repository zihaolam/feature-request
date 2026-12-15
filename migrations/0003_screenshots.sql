-- The screenshot's key in R2 (binding SCREENSHOTS). NULL: the request has none.
ALTER TABLE feature_requests ADD COLUMN screenshot_key TEXT;

-- Signs the links to screenshots. One row: the Worker makes the key when it first needs it.
-- Delete the row to make every link that exists stop working.
CREATE TABLE asset_signing_key (
  id          INTEGER PRIMARY KEY CHECK (id = 1),
  key         TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);
