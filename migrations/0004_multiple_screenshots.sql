-- A request can have more than one screenshot. JSON: the keys in R2, in order.
ALTER TABLE feature_requests ADD COLUMN screenshot_keys TEXT NOT NULL DEFAULT '[]';
UPDATE feature_requests SET screenshot_keys = json_array(screenshot_key) WHERE screenshot_key IS NOT NULL;
ALTER TABLE feature_requests DROP COLUMN screenshot_key;
