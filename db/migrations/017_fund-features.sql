-- Up Migration
-- Stable rows let entry creation and disabling a feature lock the same setting.
INSERT INTO settings (key, value) VALUES
  ('feature_meetings', 'true'), ('feature_charity', 'true'),
  ('feature_rent', 'true'), ('feature_telegram', 'true')
ON CONFLICT (key) DO NOTHING;

-- Down Migration
-- Keep the fund's choices across a rollback.
SELECT 1;
